// Compares the pictures of the game with every "screenshot-metric" target of docs/reference-manifest.json.
// node scripts/parity/screen.mjs [--all] [--gl] [--only zones,dangers] [--json artifacts/parity/screen.json] [--pictures <dir>] [--eval js]
//   --all       also prints the details that pass
//   --only      runs these parts (PARTS below) and judges only what they measure
//               (a miss counts only when the whole run has it too: worldLook alone finds about 105 motes, after the other parts 70)
//   --pictures  keeps the measured pictures as JPEG, to look at a miss
//   --eval      runs in the page before anything is measured (P = helpers, P.stage, P.w ...): break the game in memory and
//               see whether the check notices
// One page load of the real game. The 3D loop is stopped and the script brings its own clock and random numbers, so nothing
// depends on the speed of the machine. Pictures are the pixels of the 3D canvas at 1280x720, without the HUD.
// Prints a table and writes the same as JSON. Exits 1 when a target or a detail is missed or cannot be measured, or the page reports an error.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createServer } from 'vite';
import { launch, watch } from '../browser.mjs';
import { measure as statistics, pool } from '../histogram.mjs';

const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1] : d);
const PARTS = ['loading', 'camera', 'labs', 'zones', 'depths', 'fixtures', 'blows', 'dangers', 'interfaceLook', 'lootLook', 'worldLook', 'fight', 'panelLook', 'floorLook'];
const only = opt('only')?.split(',') ?? (args.includes('--only') ? [''] : undefined);
const unknown = only?.filter((name) => !PARTS.includes(name)) ?? [];
if (unknown.length) {
  console.error(`--only: there is no part "${unknown.join('", "')}". Parts: ${PARTS.join(', ')}`);
  process.exit(64);
}
if (!process.env.IN_SLOT) {
  const r = spawnSync(process.execPath, ['scripts/slot.mjs', 'chromium', '1', '--max', '170', '--tied', '--', process.execPath, ...process.argv.slice(1)], { stdio: 'inherit', env: { ...process.env, IN_SLOT: '1' } });
  process.exit(r.status ?? 1);
}
const wanted = (part) => !only || only.includes(part.name);

const manifest = JSON.parse(readFileSync('docs/reference-manifest.json', 'utf8'));
const targets = [];
(function collect(node) {
  if (node === null || typeof node !== 'object') return;
  if (node.acceptance?.type === 'screenshot-metric') targets.push(node);
  Object.values(node).forEach(collect);
})(manifest);

/** Runs before the game: the same random numbers in every run. */
function seed() {
  let s = 20251;
  Math.random = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Everything below runs in the page. Pixels are those of a 1280x720 picture. */
async function setup({ hudMask, ranges }) {
  const [three, tsl, events, ids, tuning, enemies, nav, combat, hazards, loot, items, rng, moods, bot] = await Promise.all([
    '/@parity/three', '/@parity/tsl', ...['core/events', 'core/ids', 'sim/tuning', 'sim/enemies', 'sim/nav', 'sim/combat', 'sim/hazards', 'sim/loot', 'systems/item-gen', 'core/rng', 'render/stage', 'sim/bot'].map((m) => `/src/game/${m}.ts`),
  ].map((m) => import(m)));
  const { U } = await import('/src/game/render/uniforms.ts');
  const { setGround } = await import('/src/game/render/ground-field.ts');
  const { MOODS } = moods;
  const { EnemyState, EnemyType, Tier } = ids;
  const game = window.__game;
  const { views } = game;
  const { stage, vfx, hud } = views;
  const { renderer, scene, cam, layers } = stage;
  const w = game.world;
  const h = w.hero;
  const e = w.enemies;
  const { level } = w;
  renderer.setAnimationLoop(null);
  stage.autoResolution = false;
  stage.setQuality(stage.quality);
  game.setSettings({ damageNumbers: true });
  // Loading took a different time on every run: full minutes on the clock of the pictures, fresh random numbers.
  stage.render(60 - (U.time.value % 60));
  U.windShift.value.set(0, 0);
  w.time = 0;
  w.rng = new rng.Rng(7);
  w.debug.god = true;
  // The boss waits until the check asks for him.
  w.director.breather = Infinity;

  // ---- pictures
  // Frames are cheap without the GPU: views run every frame, and only a picture that is measured is drawn.
  const draw = stage.render.bind(stage);
  let owed = 0;
  stage.render = (dt) => {
    owed += dt;
    U.time.value += dt;
  };
  const sheet = new OffscreenCanvas(1280, 720);
  const ink = sheet.getContext('2d', { willReadFrequently: true });
  const render = () => {
    // Scene, glow and occlusion are drawn again only in a new frame of the renderer.
    renderer.updateFrame(owed);
    draw(owed);
    owed = 0;
  };
  const shot = () => {
    render();
    sheet.width = renderer.domElement.width;
    sheet.height = renderer.domElement.height;
    ink.drawImage(renderer.domElement, 0, 0);
    return ink.getImageData(0, 0, sheet.width, sheet.height);
  };
  const photos = [];
  const keep = (name, image) => {
    photos.push({ name, image });
    return image;
  };

  // ---- numbers
  const luma = (d, p) => d[p] * 0.2126 + d[p + 1] * 0.7152 + d[p + 2] * 0.0722;
  const linear = (v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  const sat = (d, p) => {
    const hi = Math.max(d[p], d[p + 1], d[p + 2]);
    return hi ? (hi - Math.min(d[p], d[p + 1], d[p + 2])) / hi : 0;
  };
  const hue = ([r, g, b]) => {
    const hi = Math.max(r, g, b);
    const d = hi - Math.min(r, g, b);
    return d === 0 ? 0 : (60 * (hi === r ? (g - b) / d : hi === g ? 2 + (b - r) / d : 4 + (r - g) / d) + 360) % 360;
  };
  const mean = (list) => list.reduce((s, v) => s + v, 0) / list.length;
  const quantile = (list, q) => {
    if (list.length === 0) return NaN;
    const s = Float64Array.from(list).sort();
    const at = q * (s.length - 1);
    return s[Math.floor(at)] + (s[Math.ceil(at)] - s[Math.floor(at)]) * (at % 1);
  };
  const median = (list) => quantile(list, 0.5);
  /** Value of f(data, byte offset, x, y) for the pixels of a rectangle that pass `fits(x, y, index)`. */
  const pick = (image, [x0, y0, x1, y1], f = luma, fits = null) => {
    const out = [];
    for (let y = Math.max(0, Math.round(y0)); y < Math.min(image.height, y1); y++) {
      for (let x = Math.max(0, Math.round(x0)); x < Math.min(image.width, x1); x++) {
        const i = y * image.width + x;
        if (!fits || fits(x, y, i)) out.push(f(image.data, i * 4, x, y));
      }
    }
    return out;
  };
  const colour = (image, rect, fits) => [0, 1, 2].map((k) => mean(pick(image, rect, (d, p) => d[p + k], fits)));
  const ALL = [0, 0, 1280, 720];
  const inHud = (x, y) => hudMask.some((r) => x >= r[0] && x < r[2] && y >= r[1] && y < r[3]);
  const off = (v, id) => { const [lo, hi] = ranges[id]; return v < lo ? lo - v : v > hi ? v - hi : -Math.min(v - lo, hi - v); };
  /** The entry of [[name, value], ...] that is farthest out of the range of a target, or closest to leaving it. */
  const worst = (id, list) => list.reduce((a, b) => (off(b[1], id) > off(a[1], id) || Number.isNaN(b[1]) ? b : a));
  const listed = (list, digits = 2) => list.map(([n, v]) => `${n} ${v.toFixed(digits)}`).join(', ');
  const short = (list, digits = 0) => list.map((v) => v.toFixed(digits)).join(' ');
  /** Brightness after a Gaussian blur of `sigma` pixels; the picture ends at its edges instead of fading out. */
  const soft = (image, sigma) => {
    const a = new OffscreenCanvas(image.width, image.height);
    a.getContext('2d').putImageData(image, 0, 0);
    const b = new OffscreenCanvas(image.width, image.height).getContext('2d', { willReadFrequently: true });
    b.filter = `blur(${sigma}px)`;
    b.drawImage(a, 0, 0);
    const { data } = b.getImageData(0, 0, image.width, image.height);
    const out = new Float32Array(image.width * image.height);
    // The canvas hands out colours that are not multiplied with their coverage any more.
    for (let i = 0; i < out.length; i++) out[i] = luma(data, i * 4);
    return out;
  };

  // ---- what covers a pixel
  const heroRoots = layers.actors.children.filter((o) => { let skinned = false; o.traverse((c) => { skinned ||= c.isSkinnedMesh === true; }); return skinned; });
  const hiding = (objects, f) => {
    const was = objects.map((o) => o.visible);
    for (const o of objects) o.visible = false;
    try { return f(); } finally { objects.forEach((o, i) => { o.visible = was[i]; }); }
  };
  /** 1 for every pixel where `show` (names of layers) draws something: only there a black and a white background look the same. */
  const cover = (show, without = []) => hiding([...Object.entries(layers).filter(([n]) => !show.includes(n)).map(([, g]) => g), ...without], () => {
    const { value } = U.voidColor;
    const was = value.clone();
    value.setScalar(0);
    const dark = shot();
    value.setScalar(1);
    const light = shot();
    value.copy(was);
    const out = new Uint8Array(dark.width * dark.height);
    for (let i = 0; i < out.length; i++) out[i] = luma(light.data, i * 4) - luma(dark.data, i * 4) < 40 ? 1 : 0;
    return out;
  });
  /** Bounding box of the marked pixels; single stray ones do not count. */
  const extent = (mask, width = 1280) => {
    const height = mask.length / width;
    const cols = new Uint32Array(width);
    const rows = new Uint32Array(height);
    for (let i = 0; i < mask.length; i++) if (mask[i]) { cols[i % width]++; rows[Math.floor(i / width)]++; }
    const ends = (list) => { const on = [...list.keys()].filter((i) => list[i] > 1); return [on[0] ?? NaN, (on.at(-1) ?? NaN) + 1]; };
    const [x0, x1] = ends(cols);
    const [y0, y1] = ends(rows);
    return [x0, y0, x1, y1];
  };

  // ---- places
  const cellAt = (x, z) => {
    const cx = Math.floor((x - level.originX) * 2);
    const cz = Math.floor((z - level.originZ) * 2);
    return cx < 0 || cz < 0 || cx >= level.w || cz >= level.h ? -1 : cz * level.w + cx;
  };
  const floorAt = (x, z) => level.cells[cellAt(x, z)] === 1;
  const moodAt = (x, z) => level.zones[level.zone[cellAt(x, z)]]?.mood;
  /** Where the zone has its fights. */
  const fights = { snow: [], crypt: [], boss: [] };
  for (const s of level.spawns) fights[moodAt(s.x, s.z)].push([s.x, s.z]);
  const { boss } = level;
  const arena = [[0, 0], [0, 0.55], [-0.5, 0.2], [0.5, 0.2], [0, -0.45]].map(([x, z]) => [boss.x + x * boss.arenaRadius, boss.z + z * boss.arenaRadius]);

  const shafts = level.lights.filter((l) => l.kind === 'moonshaft');
  const awayFromShafts = (x, z, r) => shafts.every((l) => Math.hypot(l.x - x, l.z - z) > r);
  /** n points at equal distances along a line through `points`. */
  const path = (points, n) => {
    const legs = points.slice(1).map((p, i) => Math.hypot(p[0] - points[i][0], p[1] - points[i][1]));
    const total = legs.reduce((a, v) => a + v, 0);
    return Array.from({ length: n }, (_, k) => {
      let d = (total * k) / (n - 1);
      let i = 0;
      while (i < legs.length - 1 && d > legs[i]) d -= legs[i++];
      const t = Math.min(1, d / legs[i]);
      return [0, 1].map((c) => points[i][c] + (points[i + 1][c] - points[i][c]) * t);
    });
  };

  const clear = () => {
    for (let i = 0; i < e.cap; i++) if (e.life[i]) enemies.freeEnemy(w, i);
    // 3 = dead: no group comes on its own.
    w.director.groupState.fill(3);
    w.events.clear();
    vfx.clear();
  };
  /** Frames of the views alone: the world stands still. */
  const still = (n = 1, dt = 1 / 30) => {
    for (let i = 0; i < n; i++) {
      views.frame(w, 1, dt, 1, false);
      w.events.clear();
    }
  };
  /** Frames of the whole game. */
  const play = (n = 1, dt = 1 / 60) => { for (let i = 0; i < n; i++) game.advance(dt); };
  /** Puts the hero somewhere and waits until fixtures, walls in the way and the camera have settled. */
  const visit = (x, z, { wake = 0, yaw = 0 } = {}) => {
    clear();
    const at = { x, z };
    nav.nearestOpen(w.nav, x, z, h.radius, at);
    window.__sim.placeHero(w, at.x, at.z, yaw);
    game.frozen = true;
    if (wake) {
      w.director.groupState.fill(0);
      w.director.groupNext.fill(0);
      play(wake, 1 / 30);
    }
    still(1, 0.26);
    cam.snap(h.x, h.z);
    stage.setMood(moodAt(h.x, h.z), 0);
    still(12);
    // Old fixture lights go out in the first step, the new ones come up in the next ones.
    for (let i = 0; i < 3; i++) { still(10); render(); }
  };
  const foe = (type, dx, dz, { tier = Tier.Normal, yaw = 0, hp = 1 } = {}) => {
    const i = enemies.spawnEnemy(w, type, h.x + dx, h.z + dz, tier, 0, -1, false);
    e.state[i] = EnemyState.Chase;
    e.yaw[i] = e.pyaw[i] = yaw;
    e.maxHp[i] *= hp;
    e.hp[i] = e.maxHp[i];
    return i;
  };
  const project = (x, y, z) => {
    const out = { x: 0, y: 0, visible: false };
    cam.worldToScreen(x, y, z, out);
    return out;
  };

  // ---- test floor: far away from the level, nothing but the lights that travel with the hero
  const FAR = 500;
  const paint = (material, v) => { material.color.setRGB(v, v, v); return material; };
  /** Same brightness from everywhere, no light, no fog. `glow` also feeds the bloom. */
  const flat = (v, glow = false) => {
    const m = paint(new three.MeshBasicNodeMaterial(), v);
    m.fog = false;
    if (glow) m.mrtNode = tsl.mrt({ normal: tsl.vec4(0), emissive: tsl.vec4(v, v, v, 1) });
    return m;
  };
  const stone = (v) => { const m = paint(new three.MeshStandardNodeMaterial(), v); m.roughness = 0.9; return m; };
  const floor = (material) => new three.Mesh(new three.PlaneGeometry(90, 90).rotateX(-Math.PI / 2), material);
  /** Runs f on the test floor. `show` names layers of the game that stay visible. */
  const lab = async (mood, objects, f, show = []) => {
    const hidden = Object.entries(layers).filter(([n]) => !show.includes(n)).map(([, g]) => g);
    const group = new three.Group();
    group.position.set(FAR, 0, FAR);
    group.add(...objects);
    scene.add(group);
    for (const g of hidden) g.visible = false;
    stage.setMood(mood, 0);
    U.hero.value.set(FAR, 0, FAR);
    cam.setFraming(1);
    cam.snap(FAR, FAR);
    // The level ends long before the test floor: without this, nothing could lie on it.
    const ground = setGround(null);
    try {
      return await f(group);
    } finally {
      setGround(ground);
      group.removeFromParent();
      group.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
      for (const g of hidden) g.visible = true;
      cam.snap(h.x, h.z);
    }
  };
  /** Applies a mood again after its numbers changed. */
  const remood = (mood) => { stage.setMood(mood === 'boss' ? 'snow' : 'boss', 0); stage.setMood(mood, 0); };

  const base64 = (blob) => new Promise((done) => { const r = new FileReader(); r.onload = () => done(r.result.slice(r.result.indexOf(',') + 1)); r.readAsDataURL(blob); });
  const rows = [];
  /** `extra` lists other values of the same target that the manifest gives: [name, target, measured, tolerance]. */
  const measure = async (id, f) => {
    try {
      const result = await f();
      const [value, extra = [], note = ''] = Array.isArray(result) ? result : [result];
      rows.push({ id, value, extra, note });
    } catch (err) {
      rows.push({ id, value: NaN, extra: [], note: String(err.message ?? err) });
    }
  };
  /** Detail with an allowed range instead of a target. */
  const within = (name, value, lo, hi) => [name, (lo + hi) / 2, value, (hi - lo) / 2];

  Object.assign(window, { P: {
    three, tsl, ids, tuning, events, enemies, nav, combat, hazards, loot, items, rng, bot, MOODS, U, game, views, stage, vfx, hud, scene, cam, layers, w, h, e, level, boss,
    render, shot, photos, keep, luma, linear, sat, hue, mean, quantile, median, pick, colour, ALL, inHud, worst, listed, short, soft, heroRoots, hiding, cover, extent,
    cellAt, floorAt, moodAt, shafts, awayFromShafts, path, fights, arena, clear, still, play, visit, foe, project, FAR, flat, stone, floor, lab, remood, base64, rows, measure, within,
  } });
}

/** Whatever can appear in a run is compiled and uploaded behind the loading screen: a tour of the level creates nothing new. */
async function loading() {
  const { game, stage, views, level, w, h, ids, hazards, visit, clear, still, shot, foe } = P;
  const { renderer } = stage;
  const count = () => ({ pipelines: renderer._pipelines.caches.size, geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures });
  const late = P.late = [];
  let before = null;
  const step = (name, act) => {
    act();
    shot();
    const now = count();
    // The pictures of a weapon that nobody carries come later on purpose, one per frame (render/late.ts). A pipeline or a model never does.
    const meant = (k) => k === 'textures' && name.startsWith('the weapon ');
    if (before) for (const k in now) if (now[k] > before[k] && !meant(k)) late.push(`${name}: ${now[k] - before[k]} ${k}`);
    before = now;
  };
  step('the start', () => still(2));
  for (const s of level.stations) step(`the ${s.kind} at ${Math.round(s.x)}, ${Math.round(s.z)}`, () => visit(s.x + 1, s.z + 2));
  for (const [i, s] of level.spawns.entries()) if (i % 3 === 0) step(`the fight at ${Math.round(s.x)}, ${Math.round(s.z)}`, () => visit(s.x, s.z));
  step('one of every enemy', () => { for (const [k, type] of Object.values(ids.EnemyType).entries()) foe(type, k - 2, -2, { tier: k % 2 ? ids.Tier.Elite : ids.Tier.Normal }); still(2); });
  w.boss = -1;
  step('one of every danger', () => {
    for (const shape of Object.values(ids.HazardShape)) hazards.spawnHazard(w, hazards.hazardSpec(ids.HazardKind.SlamRed, shape, 1, h.x, h.z, 2));
    hazards.spawnHazard(w, hazards.hazardSpec(ids.HazardKind.FirePatch, ids.HazardShape.Circle, 1, h.x, h.z, 2));
    still(2);
  });
  step('marks on the ground', () => { for (const kind of ['scorch', 'blood', 'frost', 'crack', 'wax', 'ash']) views.decals.add(kind, h.x, h.z, 0, 1, 1); still(2); });
  clear();
  for (const base of views.assets.weapons.keys()) step(`the weapon ${base}`, () => { views.actors.setEquipment(base, null, null); still(1); });
  const own = h.classId;
  for (const classId of Object.values(ids.ClassId)) step(`class ${classId}`, () => { h.classId = classId; still(2); });
  h.classId = own;
  // Back into his own clothes: everything after this measures him in what he wears in the game.
  views.wear(game.profile.equipped[game.profile.classId]);
  views.decals.clear();
}

async function camera() {
  const { three, cam, h, w, level, boss, ids, median, project, visit, still, clear, foe, measure, heroRoots, fights } = P;
  /** Height of the standing hero, sole to crest, without the weapon: the highest vertex of his posed body, median over four seconds. */
  const heroHeight = () => median(Array.from({ length: 8 }, () => { still(15); return heroTop(); }));
  const heroTop = () => {
    const v = new three.Vector3();
    let top = Infinity;
    for (const root of heroRoots) root.traverse((o) => {
      if (!o.isSkinnedMesh || !o.visible || !root.visible) return;
      // Only what is drawn: the places for helm and chest, and the shell with them, have vertices to spare.
      const { index, drawRange: { start, count }, attributes } = o.geometry;
      for (const i of index ? new Set(index.array.subarray(start, Math.min(index.count, start + count))) : Array(attributes.position.count).keys()) {
        o.getVertexPosition(i, v).applyMatrix4(o.matrixWorld);
        top = Math.min(top, project(v.x, v.y, v.z).y);
      }
    });
    return ((project(h.x, 0, h.z).y - top) / 720) * 100;
  };
  visit(...fights.snow[1]);
  await measure('cam-pitch', () => {
    const points = Array.from({ length: 360 }, (_, i) => project(h.x + 4 * Math.cos((i * Math.PI) / 180), 0, h.z + 4 * Math.sin((i * Math.PI) / 180)));
    const span = (k) => Math.max(...points.map((p) => p[k])) - Math.min(...points.map((p) => p[k]));
    return [span('y') / span('x'), [], '360 points of the circle through the camera of the game'];
  });
  await measure('hero-height-screen', () => [heroHeight(), [], 'posed vertices of the idle hero through the camera']);
  await measure('hero-feet-y', () => [(project(h.x, 0, h.z).y / 720) * 100, [], 'ground under the hero through the camera']);
  await measure('hero-feet-x', () => [(project(h.x, 0, h.z).x / 1280) * 100, [], 'ground under the hero through the camera']);
  await measure('zoom-town', () => {
    const smith = level.stations.find((s) => s.kind === 'smith');
    visit(smith.x - 1, smith.z + 2.5);
    return [heroHeight(), [['feet y', 51, (project(h.x, 0, h.z).y / 720) * 100, 2]], 'next to the smith; the game chose the distance; the 51 % for the feet comes from the description of the target, medium confidence'];
  });
  await measure('zoom-boss', () => {
    visit(boss.x, boss.z + 6);
    w.boss = foe(ids.EnemyType.Boss, 0, -5, { tier: ids.Tier.Boss });
    still(1, 0.26);
    cam.snap(h.x, h.z);
    const value = heroHeight();
    w.boss = -1;
    clear();
    return [value, [], 'in the arena with a living boss; the game chose the distance'];
  });
}

/** Tone curve, glow and hero light on the test floor. */
async function labs() {
  const { three, cam, FAR, project, lab, flat, stone, floor, shot, keep, pick, ALL, mean, luma, measure, worst, listed, short } = P;
  await measure('grade-tonemapping', async () => {
    const seen = [];
    for (const mood of ['snow', 'crypt', 'boss']) seen.push([mood, await lab(mood, [floor(flat(0.18))], () => mean(pick(shot(), [620, 340, 660, 380])))]);
    return [worst('grade-tonemapping', seen)[1], [], `centre of an unlit plane: ${listed(seen, 1)}`];
  });
  await measure('grade-bloom-halo', async () => {
    const profile = (inner, outer) => lab('snow', [floor(flat(0.0275))], (group) => {
      const metre = project(FAR + 0.5, 0, FAR).x - project(FAR - 0.5, 0, FAR).x;
      const disc = new three.Mesh(new three.RingGeometry(inner / metre, outer / metre, 96), flat(4, true));
      disc.material.depthTest = false;
      disc.renderOrder = 9;
      disc.quaternion.copy(cam.camera.quaternion);
      group.add(disc);
      const c = project(FAR, 0, FAR);
      const image = keep(`lab-bloom-${inner}`, shot());
      const at = (d) => mean(pick(image, ALL, luma, (x, y) => Math.abs(Math.hypot(x + 0.5 - c.x, y + 0.5 - c.y) - outer - d) < 0.5));
      return [8, 16, 24, 32, 48].map(at);
    });
    // The reference glow was read around a portal ring with a core 22 px wide; a full disc of that size holds twice the light.
    const ring = await profile(58, 80);
    const disc = await profile(0, 80);
    return [ring[2], [['8 px', 115, ring[0], 20], ['48 px', 45, ring[4], 10]], `core as in the reference, a ring of 58 to 80 px: ${short(ring)} at 8 16 24 32 48 px; a full disc of 80 px: ${short(disc)}`];
  });
  await measure('crypt-hero-light', async () => {
    // Means, not medians: one luma step at the dark end is already 6 % of the ratio.
    const beside = (image, r) => mean([-1, 1].flatMap((s) => { const p = project(FAR + s * r, 0, FAR); return pick(image, [p.x - 6, p.y - 25, p.x + 6, p.y + 25]); }));
    const seen = [];
    for (const [mood, albedo] of [['crypt', 0.17], ['snow', 0.55], ['boss', 0.14]]) {
      seen.push(await lab(mood, [floor(stone(albedo))], () => { const image = shot(); return [mood, beside(image, 1) / beside(image, 8.8), beside(image, 1), beside(image, 8.8)]; }));
    }
    return [seen[0][1], [], `matt floor of albedo 0.17: luma ${short(seen[0].slice(2), 1)} at 1 and 8.8 m (same test with the snow and boss light: ${listed(seen.slice(1))})`];
  });
}

/** Every place where a zone has a fight, with its enemies standing there: the counterpart of the reference frames. */
async function zones() {
  const { scene, layers, MOODS, h, fights, arena, visit, still, cover, hiding, shot, keep, remood, pick, colour, luma, linear, sat, hue, median, mean, quantile, soft, inHud, ALL, worst, listed, short, measure } = P;
  const minusB = (d, p) => d[p] - d[p + 2];
  const besideHero = (x) => Math.abs(x - 640) > 62;
  const sides = (image, f) => [...pick(image, [0, 280, 96, 440], f), ...pick(image, [1184, 280, 1280, 440], f)];
  /** High-pass contrast of a rectangle: RMS / mean. */
  const contrast = (image, blurred, rect) => Math.sqrt(mean(pick(image, rect, (d, p) => (luma(d, p) - blurred[p / 4]) ** 2))) / mean(pick(image, rect));
  const haze = (image) => { const blurred = soft(image, 6); return [contrast(image, blurred, [0, 0, 440, 80]), contrast(image, blurred, [0, 240, 440, 320])]; };
  const facts = (name) => {
    const image = keep(name, shot());
    return {
      name,
      white: mean(pick(image, ALL, (d, p) => (luma(d, p) > 200 ? 100 : 0), (x, y) => !inHud(x, y))),
      centre: median(pick(image, [440, 225, 840, 445], luma, besideHero)), side: median(sides(image)), corner: median(pick(image, [1088, 640, 1280, 720])),
      warm: median(pick(image, [440, 225, 840, 445], minusB, besideHero)), cool: median(sides(image, minusB)),
      haze: haze(image), bare: haze(hiding([layers.props, layers.actors, layers.fx], shot)),
    };
  };
  const seen = { snow: [], crypt: [], boss: [] };
  for (const mood of ['snow', 'crypt']) for (const [i, [x, z]] of fights[mood].entries()) {
    visit(x, z, { wake: 30 });
    seen[mood].push(facts(`${mood}-${i}`));
  }
  for (const [i, [x, z]] of arena.entries()) {
    visit(x, z);
    const calm = facts(`calm-${i}`);
    const { image } = P.photos.at(-1);
    const dark = quantile(pick(image, ALL, luma, (px, y) => !inHud(px, y)), 0.25);
    calm.shadow = colour(image, ALL, (px, y, k) => !inHud(px, y) && luma(image.data, k * 4) <= dark);
    seen.boss.push(calm);
  }
  await measure('boss-hues', () => {
    const c = [0, 1, 2].map((k) => median(seen.boss.map((v) => v.shadow[k])));
    return [hue(c), [], `mean colour of the darkest quarter in ${seen.boss.length} pictures of the empty arena: ${short(c)}`];
  });
  const over = (mood, k) => median(seen[mood].map((v) => v[k]));

  await measure('grade-highlight-cap', () => {
    const all = Object.values(seen).flat();
    const top = all.reduce((a, b) => (b.white > a.white ? b : a));
    return [top.white, [], `brightest of ${all.length} pictures: ${top.name}; medians ${listed(Object.keys(seen).map((m) => [m, over(m, 'white')]))}`];
  });
  await measure('grade-top-haze', () => {
    const ratio = (mood, k) => median(seen[mood].map((v) => v[k][0])) / median(seen[mood].map((v) => v[k][1]));
    const all = Object.keys(seen).map((m) => [m, ratio(m, 'haze')]);
    return [worst('grade-top-haze', all)[1], [], `farthest zone of ${listed(all)}; the ground alone, without props: ${listed(Object.keys(seen).map((m) => [m, ratio(m, 'bare')]))}`];
  });
  for (const [mood, k] of [['snow', 'side'], ['crypt', 'side'], ['boss', 'corner']]) {
    await measure(`${mood}-vignette`, () => [over(mood, k) / over(mood, 'centre'), [], `medians of ${seen[mood].length} pictures: ${k} ${over(mood, k).toFixed(0)}, around the hero ${over(mood, 'centre').toFixed(0)}`]);
  }
  await measure('snow-warm-cool', () => {
    const [warm, cool] = ['warm', 'cool'].map((k) => mean(seen.snow.map((v) => v[k])));
    return [warm - cool, [], `medians of R - B, mean of ${seen.snow.length} pictures: ${warm.toFixed(1)} around the hero, ${cool.toFixed(1)} at the sides`];
  });

  // The hero alone, turned four ways, at the distance of a normal fight.
  const hero = [];
  for (const [mood, list] of [['snow', fights.snow], ['crypt', fights.crypt], ['boss', arena]]) {
    const values = [];
    for (const [x, z] of list) for (let k = 0; k < 4; k++) {
      if (k === 0) visit(x, z);
      h.yaw = h.pyaw = (k * Math.PI) / 2;
      still(2);
      values.push(quantile(pick(shot(), [616, 258, 664, 342], luma, (px, y) => ((px + 0.5 - 640) / 24) ** 2 + ((y + 0.5 - 300) / 42) ** 2 <= 1), 0.9));
    }
    hero.push([mood, median(values)]);
  }
  await measure('grade-hero-highlight', () => [worst('grade-hero-highlight', hero)[1], [], `darkest zone, median over places and four directions: ${listed(hero, 0)}`]);

  const shadows = [];
  const glows = [];
  const light = scene.getObjectByName('hero light');
  for (const [x, z] of fights.snow) {
    visit(x, z);
    const near = [480, 200, 800, 470];
    const lit = shot();
    const { intensity } = light.shadow;
    light.shadow.intensity = 0;
    const open = shot();
    light.shadow.intensity = intensity;
    const { heroI } = MOODS.snow;
    MOODS.snow.heroI = 0;
    remood('snow');
    const none = shot();
    MOODS.snow.heroI = heroI;
    remood('snow');
    const body = cover(['actors']);
    const bright = (image, k) => linear(luma(image.data, k * 4));
    /** Share of the hero light that a pixel loses. */
    const lost = (k) => (bright(open, k) - bright(lit, k)) / (bright(open, k) - bright(none, k));
    // Clean snow in the light of the hero, not trodden earth: without the shadow it would be bright and nearly without colour.
    const snow = (px, y, k) => !body[k] && sat(open.data, k * 4) < 0.16 && luma(open.data, k * 4) > 110 && luma(open.data, k * 4) - luma(none.data, k * 4) > 12;
    // Where no shadow falls on clean snow the deepest loss is noise.
    const core = Math.max(0.4, 0.9 * quantile(pick(open, near, (d, p) => lost(p / 4), snow), 0.99));
    const inCore = (px, y, k) => snow(px, y, k) && lost(k) >= core;
    const dark = pick(lit, near, luma, inCore);
    if (dark.length > 150) shadows.push([median(dark), median(pick(open, near, luma, inCore))]);
    // Snow alone: flames may glow.
    hiding([layers.props, layers.actors, layers.fx], () => {
      const on = shot().data;
      const { bloom } = MOODS.snow;
      MOODS.snow.bloom = 0;
      remood('snow');
      const none = shot().data;
      MOODS.snow.bloom = bloom;
      remood('snow');
      glows.push(on.reduce((a, v, p) => Math.max(a, Math.abs(v - none[p])), 0));
    });
  }
  await measure('grade-hero-shadow', () => [median(shadows.map((v) => v[0])), [], `umbra on clean snow at ${shadows.length} places: ${short(shadows.map((v) => v[0]))}; the same pixels without the shadow ${short(shadows.map((v) => v[1]))}`]);
  await measure('grade-bloom-snow-neutral', () => [Math.max(...glows), [], `terrain without props and flames at ${glows.length} places: ${short(glows)}`]);
}

/** Empty depth beside the level, and the light of the hero while he walks. */
async function depths() {
  const { cam, h, w, level, boss, cellAt, moodAt, floorAt, awayFromShafts, path, nav, visit, still, cover, shot, keep, project, pick, luma, median, mean, measure } = P;
  const at = { x: 0, z: 0 };
  visit(...P.fights.snow[1]);
  const grid = [];
  for (let y = 20; y < 720; y += 40) for (let x = 20; x < 1280; x += 40) { cam.screenToGround(x, y, at); grid.push([at.x - h.x, at.z - h.z, y]); }
  const cell = (x, z) => { const c = cellAt(x, z); return c < 0 ? 0 : level.cells[c]; };
  for (const [mood, bottom] of [['snow', 720], ['crypt', 360], ['boss', 240]]) {
    await measure(`${mood}-fog`, () => {
      const seen = [];
      // 0 = nothing at all behind the walls, 4 = the drop of a cliff or chasm.
      for (const kind of [0, 4]) {
        const views = [];
        for (let z = level.originZ; z < level.originZ + level.h / 2; z += 1.5) for (let x = level.originX; x < level.originX + level.w / 2; x += 1.5) {
          if (floorAt(x, z) && moodAt(x, z) === mood && (mood !== 'boss' || Math.hypot(x - boss.x, z - boss.z) < boss.arenaRadius) && nav.isOpen(w.nav, x, z, 0.6)) views.push([grid.filter(([dx, dz, y]) => y < bottom && cell(x + dx, z + dz) === kind).length, x, z]);
        }
        const spots = [];
        for (const v of views.sort((a, b) => b[0] - a[0])) if (v[0] > 20 && spots.length < 2 && spots.every((s) => Math.hypot(s[1] - v[1], s[2] - v[2]) > 6)) spots.push(v);
        for (const [, x, z] of spots) {
          visit(x, z);
          const image = keep(`depth-${mood}-${kind}-${spots.length}`, shot());
          const solid = cover(['ground', 'props', 'actors']);
          const empty = pick(image, [0, 0, 1280, bottom], luma, (px, y, k) => !solid[k]);
          if (empty.length > 4000) seen.push([`${kind ? 'drop' : 'outside'} at ${x.toFixed(0)},${z.toFixed(0)}`, median(empty)]);
        }
      }
      return [median(seen.map((v) => v[1])), [], `pixels without any surface${bottom < 720 ? `, y < ${bottom}` : ''}: ${P.listed(seen, 0)}`];
    });
  }

  /** Brightness of open floor at both sides of the hero, r metres away. */
  const beside = (image, r) => {
    const out = [];
    for (const s of [-1, 1]) for (let dz = -0.8; dz <= 0.81; dz += 0.2) {
      const x = h.x + s * r;
      const z = h.z + dz;
      // Nothing stands there or in front of it, and no shaft lights it.
      if (![0, 0.8, 1.6, 2.4].every((k) => floorAt(x, z + k)) || !nav.isOpen(w.nav, x, z, 0.35) || !nav.isOpen(w.nav, x, z + 0.8, 0.35) || !awayFromShafts(x, z, 3.5)) continue;
      const p = project(x, 0, z);
      out.push(mean(pick(image, [p.x - 3, p.y - 3, p.x + 3, p.y + 3])));
    }
    return out;
  };
  const ratio = (spots) => {
    const near = [], far = [];
    for (const [x, z] of spots) {
      window.__sim.placeHero(w, x, z, 0);
      cam.snap(x, z);
      still(3);
      const image = shot();
      near.push(...beside(image, 1));
      far.push(...beside(image, 8.8));
    }
    return [median(near) / median(far), [], `${spots.length} frames along a walk: luma ${median(near).toFixed(0)} at 1 m, ${median(far).toFixed(0)} at 8.8 m (${near.length} and ${far.length} samples)`];
  };
  await measure('snow-hero-light', () => {
    visit(-26, 41);
    return ratio(path([[-26, 41], [-25, 38], [-19, 33], [-7, 28.5], [-3, 22], [20, 22], [24, 22]], 60));
  });
  await measure('boss-hero-light', () => {
    visit(boss.x, boss.z + 7);
    return ratio(Array.from({ length: 60 }, (_, i) => [boss.x + Math.sin(i * 2.4) * (4 + (i % 5)), boss.z + Math.cos(i * 2.4) * (4 + (i % 5))]));
  });
}

/** Torches, shafts and pools of light in the crypt. */
async function fixtures() {
  const { cam, U, stage, level, layers, MOODS, shafts, moodAt, floorAt, visit, still, remood, render, cover, hiding, shot, keep, project, pick, colour, ALL, luma, linear, hue, median, mean, short, measure, within } = P;
  const inCrypt = (l) => moodAt(l.x, l.z) === 'crypt';
  const lights = (kind) => level.lights.filter((l) => l.kind === kind && inCrypt(l));
  await measure('crypt-torch', () => {
    const seen = [];
    for (const l of lights('torch')) {
      visit(l.x, l.z + 1);
      const image = shot();
      const p = project(l.x, l.y, l.z);
      const flame = pick(image, [p.x - 14, p.y - 25, p.x + 14, p.y + 25]);
      if (p.y < 90 || Math.max(...flame) < 215) continue;
      const cold = hiding([layers.fx], shot);
      // A strong flash with a range of 1 m marks the stone within 1 m.
      stage.lights.flash(l.x, l.y, l.z, 0xffffff, 400, 1, 0.1);
      P.stage.render(0.03);
      const probe = hiding([layers.fx], shot);
      P.stage.render(0.5);
      const near = (x, y, k) => luma(probe.data, k * 4) - luma(cold.data, k * 4) > 6 && luma(image.data, k * 4) - luma(cold.data, k * 4) < 40;
      const area = [p.x - 110, p.y - 110, p.x + 110, p.y + 110];
      const c = colour(image, area, near);
      const stones = pick(image, area, luma, near);
      if (stones.length < 1500) continue;
      seen.push({ l: median(stones), hue: hue(c), sat: (Math.max(...c) - Math.min(...c)) / Math.max(...c) });
      if (seen.length % 5 === 1) { for (let k = 0; k < 921600; k++) if (near(0, 0, k)) image.data[k * 4 + 2] = 255; keep(`torch-${seen.length}`, image); }
    }
    const mid = (k) => median(seen.map((s) => s[k]));
    return [mid('l'), [within('hue', mid('hue'), 22, 32), within('saturation', mid('sat'), 0.45, 0.7)], `stone within 1 m, median of ${seen.length} torches: ${short(seen.map((s) => s.l))}; hues ${short(seen.map((s) => s.hue))}`];
  });
  await measure('crypt-shaft', () => {
    const seen = shafts.filter(inCrypt).map((l) => {
      visit(l.x, l.z + 4.5);
      const stands = cover(['props', 'actors']);
      const g = { x: 0, z: 0 };
      // All fixture light wanders a little: five moments of eight seconds.
      return mean(Array.from({ length: 5 }, () => { still(48); return median(pick(shot(), ALL, luma, (x, y, k) => !stands[k] && cam.screenToGround(x, y, g) && Math.hypot(g.x - l.x, g.z - l.z) < 1.2)); }));
    });
    return [median(seen), [], `floor within 1.2 m of the axis of ${seen.length} shafts, hero 4.5 m away: ${short(seen)}`];
  });
  await measure('crypt-pool-falloff', () => {
    const { heroI } = MOODS.crypt;
    MOODS.crypt.heroI = 0;
    try {
      const seen = lights('brazier').map((l) => {
        visit(l.x, l.z);
        U.hero.value.set(l.x, 0, l.z);
        cam.snap(l.x, l.z);
        remood('crypt');
        render();
        const bare = hiding([layers.props, layers.actors, layers.fx], shot);
        const at = (r) => median(Array.from({ length: 48 }, (_, i) => [l.x + r * Math.sin((i * Math.PI) / 24), l.z + r * Math.cos((i * Math.PI) / 24)]).filter(([x, z]) => floorAt(x, z)).map(([x, z]) => { const p = project(x, 0, z); return linear(mean(pick(bare, [p.x - 4, p.y - 4, p.x + 4, p.y + 4]))); }));
        const line = [0.2, 0.5, 1.5, 2.5, 3.6].map(at);
        return line.map((v) => (v / Math.max(...line)) * 100);
      });
      return [median(seen.map((v) => v[3])), [], `floor around ${seen.length} braziers, hero light off, % of the peak at 1.5, 2.5, 3.6 m: ${seen.map((v) => short(v.slice(2))).join(' | ')}`];
    } finally {
      MOODS.crypt.heroI = heroI;
      remood('crypt');
    }
  });
}

/** One blow and its number. */
async function blows() {
  const { game, w, e, ids, events, tuning, enemies, combat, layers, heroRoots, fights, visit, still, play, foe, hiding, cover, extent, shot, keep, project, pick, luma, sat, median, quantile, worst, listed, measure, within } = P;
  const { Slot, EnemyType, DamageType } = ids;
  const { HitFlag, Ev } = events;

  const overlay = document.querySelector('.hud-overlay');
  const text = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  text.canvas.width = 220;
  text.canvas.height = 120;
  const whole = [0, 0, 220, 120];
  /** A hit by the rules of the game, seen when its number has settled: digit height in % of the screen, colour of the glyph cores. */
  const number = (amount, flags) => {
    const i = foe(EnemyType.Husk, 0, -3, { hp: 1e6 });
    combat.damageEnemy(w, i, amount, DamageType.Physical, flags, 0, 1, 0);
    const p = project(e.x[i], tuning.ENEMIES[EnemyType.Husk].height * e.scale[i], e.z[i]);
    still(1, 1 / 60);
    // The number stays without its owner, the bar over him does not.
    enemies.freeEnemy(w, i);
    still(17, 1 / 60);
    text.clearRect(0, 0, 220, 120);
    text.drawImage(overlay, 110 - p.x, 60 - p.y);
    const image = text.getImageData(...whole);
    const strength = pick(image, whole, (d, q) => (Math.min(d[q], d[q + 1]) * d[q + 3]) / 255);
    const top = Math.max(...strength);
    if (top < 60) throw new Error('no number over the enemy');
    const rows = Array.from({ length: 120 }, (_, y) => strength.slice(y * 220, (y + 1) * 220).filter((v) => v > top / 2).length);
    const limit = Math.max(3, Math.max(...rows) / 4);
    const on = [...rows.keys()].filter((y) => rows[y] >= limit);
    const bright = quantile(strength.filter((v) => v > top / 2), 0.75);
    const core = [0, 1, 2].map((c) => median(pick(image, whole, (d, q) => d[q + c], (x, y, k) => strength[k] >= bright)));
    still(60);
    return { height: ((on.at(-1) - on[0] + 1) / 720) * 100, core };
  };
  visit(...fights.snow[1]);
  const seen = {};
  await measure('number-size-small', () => { seen.normal = number(86, 0); return [seen.normal.height, [], 'rows of the digits above half brightness, 0.3 s after an ordinary hit']; });
  await measure('number-size-large', () => { seen.crit = number(868, HitFlag.Crit); return [seen.crit.height, [], 'a hit ten times as large']; });
  await measure('number-colours', () => {
    seen.heavy = number(868, HitFlag.Overpower);
    const list = Object.entries({ normal: [0xf1, 0xe8, 0xdf], crit: [0xe7, 0xe2, 0x70], heavy: [0x96, 0xd8, 0xca] }).map(([k, want]) => [k, Math.max(...want.map((v, c) => Math.abs(v - seen[k].core[c])))]);
    return [worst('number-colours', list)[1], [], `farthest of ${listed(list, 0)}`];
  });

  await measure('hit-flash', () => {
    visit(...fights.crypt[0]);
    const i = foe(EnemyType.Husk, 1.7, 0.2, { yaw: -Math.PI / 2, hp: 1e6 });
    still(1);
    const body = cover(['actors'], heroRoots);
    const [x0, y0, x1, y1] = extent(body);
    const target = [x0 - 12, y0 - 12, x1 + 12, y1 + 12];
    const nearWhite = (d, p) => (luma(d, p) >= 200 && sat(d, p) <= 0.4 ? 1 : 0);
    const area = (image) => pick(image, target, nearWhite).reduce((a, v) => a + v, 0);
    let contact = false;
    const { push } = w.events;
    w.events.push = function (type, ...rest) { contact ||= type === Ev.EnemyHit; return push.call(this, type, ...rest); };
    let swing = true;
    game.autopilot = (_, out) => {
      const pressed = swing ? 1 << Slot.Basic : 0;
      Object.assign(out, { moveX: 0, moveZ: 0, aimX: e.x[i], aimZ: e.z[i], held: pressed, pressed, clickMove: false, stand: true, hoverEnemy: -1, hoverLoot: -1, hoverStation: -1, interact: false });
    };
    // The spark and the flash on the body are this target. The ribbon of the swing sweeps through the same box, lives by a target of
    // its own (weapon-sweep) and is white on purpose: counted apart, and together as a detail, so that neither grows unseen.
    const ribbon = layers.fx.getObjectByName('weapon trail');
    if (!ribbon) throw new Error('there is no ribbon to hide');
    const lasts = (list) => { const peak = Math.max(...list); return list.findLastIndex((v) => v > peak * 0.1) + 1; };
    const frames = [];
    const sums = [];
    const whites = [];
    try {
      for (let k = 0; k < 5; k++) {
        swing = true;
        contact = false;
        const before = area(shot());
        for (let n = 0; n < 120 && !contact; n++) play(1);
        if (!contact) throw new Error('the basic attack does not hit');
        swing = false;
        const list = [];
        const sum = [];
        let white = 0;
        for (let n = 0; n < 14; n++) {
          const image = shot();
          if (k === 0 && n < 3) keep(`hit-${n}`, image);
          sum.push(Math.max(0, area(image) - before));
          list.push(Math.max(0, hiding([ribbon], () => area(shot())) - before));
          if (n < 3) { const mask = cover(['actors'], heroRoots); const on = pick(image, target, nearWhite, (x, y, q) => mask[q]); white = Math.max(white, on.reduce((a, v) => a + v, 0) / on.length); }
          play(1);
        }
        frames.push(lasts(list));
        sums.push(lasts(sum));
        whites.push(white);
        play(40);
      }
    } finally {
      game.autopilot = null;
      delete w.events.push;
    }
    return [median(frames), [within('white share of the body', median(whites), 0, 0.5), within('with the ribbon of the swing', median(sums), 2, 9)], `frames of ${frames.length} basic attacks, contact = 1: ${frames.join(' ')}, with the ribbon ${sums.join(' ')}; near-white = luma from 200, S up to 0.4; the manifest wants a local spark and a dark body: white share ${P.short(whites, 2)}`];
  });
}

/** Warnings, burning ground, and the effects of the hero. */
async function dangers() {
  const { scene, stage, layers, w, h, ids, tuning, hazards, vfx, boss, fights, FAR, cam, visit, clear, play, lab, stone, floor, shot, keep, pick, ALL, luma, sat, median, mean, quantile, worst, listed, short, measure, within } = P;
  const { HazardKind, HazardShape } = ids;
  /** Distance of every pixel from the middle of a circle on the ground, in radii. */
  const field = (x, z, radius) => {
    const out = new Float32Array(1280 * 720).fill(9);
    const g = { x: 0, z: 0 };
    for (let k = 0; k < out.length; k++) if (cam.screenToGround((k % 1280) + 0.5, Math.floor(k / 1280) + 0.5, g)) out[k] = Math.hypot(g.x - x, g.z - z) / radius;
    return out;
  };
  /** 180 rays through the rim: its brightest pixel, and its width at half the red that it adds to the fill. */
  const rays = (image, base, at, radius) => {
    const steps = 48;
    const added = Array.from({ length: 180 }, () => new Float32Array(steps).fill(NaN));
    const bright = new Float32Array(180);
    const p = { x: 0, y: 0, visible: false };
    for (let a = 0; a < 180; a++) for (let s = 0; s < steps; s++) {
      const d = radius * (0.76 + s * 0.0075);
      cam.worldToScreen(at[0] + d * Math.sin((a * Math.PI) / 90), 0, at[1] + d * Math.cos((a * Math.PI) / 90), p);
      const k = (Math.floor(p.y) * 1280 + Math.floor(p.x)) * 4;
      if (!p.visible || p.x < 0 || p.y < 0 || p.x >= 1280 || p.y >= 720) continue;
      added[a][s] = image.data[k] - base.data[k];
      bright[a] = Math.max(bright[a], luma(image.data, k));
    }
    const line = Array.from({ length: steps }, (_, s) => mean(added.map((v) => v[s]).filter((v) => !Number.isNaN(v))));
    const top = line.indexOf(Math.max(...line));
    const half = (line[top] + Math.max(0, median(line.slice(0, 12)))) / 2;
    let [i, o] = [top, top];
    while (i > 0 && line[i] > half) i--;
    while (o < steps - 1 && line[o] > half) o++;
    return { core: median(bright), high: quantile(bright, 0.9), width: (o - i) * 0.75, line };
  };
  /** The slam of the boss, with its warning time, off to the side of the hero. */
  const slam = (name, [px, pz], dx, dz) => {
    const radius = 3.6;
    visit(px, pz);
    const [x, z] = [h.x + dx, h.z + dz];
    const base = shot();
    const spec = hazards.hazardSpec(HazardKind.SlamRed, HazardShape.Circle, 1, x, z, radius);
    spec.windup = 1.15;
    hazards.spawnHazard(w, spec);
    const wind = [], after = [];
    for (let n = 1; n < 90 && after.length < 15; n++) {
      play(1);
      if (w.hazards.used === 0) after.push(shot());
      else if (n % 14 === 0) wind.push(shot());
    }
    keep(`slam-${name}-wind`, wind[2]);
    keep(`slam-${name}-fire`, after[3]);
    return { name, base, wind, after, r: field(x, z, radius), rim: rays(wind[2], base, [x, z], radius) };
  };
  const dark = slam('arena', [boss.x + 1, boss.z + 7.5], -4.6, -1.2);
  const snow = slam('snow', fights.snow[1], 4.4, 1.5);

  await measure('telegraph-area-jump', () => {
    const share = (image, f) => mean(pick(image, ALL, f, (x, y, k) => dark.r[k] <= 1));
    const lava = (d, p) => (d[p] > 90 && d[p] - d[p + 2] > 45 && d[p] - d[p + 1] > 25 ? 100 : 0);
    // The fill that telegraph-colour asks for (R + 45 to 75) is lava-coloured itself on a dark floor: before the blast only what is hotter counts.
    const hotter = (d, p) => (lava(d, p) && d[p] - dark.base.data[p] > 75 ? 100 : 0);
    const seen = dark.after.map((i) => share(i, lava));
    return [Math.max(...seen), [within('before', median(dark.wind.map((i) => share(i, hotter))), 1, 8)], `boss slam on the arena floor, frames after it goes off: ${short(seen)}; warning with its fill (which telegraph-colour wants, and which is lava-coloured on this floor) ${short(dark.wind.map((i) => share(i, lava)))}, without ${short(dark.wind.map((i) => share(i, hotter)))}`];
  });
  const rims = [dark, snow].map((s) => ({ name: s.name, ...s.rim }));
  await measure('telegraph-colour', () => {
    const fill = [0, 1, 2].map((c) => median(pick(snow.wind[2], ALL, (d, p) => d[p + c] - snow.base.data[p + c], (x, y, k) => snow.r[k] < 0.5)));
    return [worst('telegraph-colour', rims.map((v) => [v.name, v.core]))[1], [within('fill R on snow', fill[0], 45, 75), within('fill G on snow', fill[1], -12, 12), within('fill B on snow', fill[2], -12, 12)],
      `brightest pixel on 180 rays, 60 % through the warning, median: ${listed(rims.map((v) => [v.name, v.core]), 0)}; upper tenth ${listed(rims.map((v) => [v.name, v.high]), 0)}`];
  });
  await measure('telegraph-rim-width', () => [rims[0].width, [], `red added on the arena floor, mean of 180 rays; on snow ${rims[1].width.toFixed(1)}`]);

  await measure('lethal-fire-colour', () => {
    visit(boss.x + 1, boss.z + 7.5);
    const { crack } = tuning.BOSS_AI;
    const [x, z] = [h.x - 4.6, h.z - 1.2];
    const spec = hazards.hazardSpec(HazardKind.FirePatch, HazardShape.Circle, 1, x, z, crack.radius);
    spec.windup = crack.windup;
    spec.dur = crack.seconds;
    spec.tickEvery = crack.tick;
    const i = hazards.spawnHazard(w, spec);
    play(110);
    const image = keep('fire', shot());
    const r = field(x, z, crack.radius);
    const inside = (px, y, k) => r[k] < 0.9;
    const l = pick(image, ALL, luma, inside);
    const [lo, hi, hot] = [0.25, 0.75, 0.9].map((q) => quantile(l, q));
    const band = (a, b) => (px, y, k) => inside(px, y, k) && luma(image.data, k * 4) >= a && luma(image.data, k * 4) <= b;
    const value = mean(pick(image, ALL, sat, band(lo, hi)));
    w.hazards.dur[i] = 0;
    play(3);
    clear();
    return [value, [], `cracks of the boss, 1.5 s old: middle half ${short(P.colour(image, ALL, band(lo, hi)))}, hottest tenth ${short(P.colour(image, ALL, band(hot, 255)))}`];
  });

  await measure('vfx-family-separation', async () => {
    const seen = [];
    const ring = scene.getObjectByName('footring');
    const others = [...layers.fx.children.filter((o) => /^(weather|telegraphs|fixtures|loot)/.test(o.name)), ring];
    const own = Object.values(tuning.SKILLS).flatMap((list) => list.filter(Boolean).map((d) => [d.id, d.shape === 'arc' ? d.range : d.radius || 1]));
    await lab('crypt', [floor(stone(0.17))], () => P.hiding(others, () => {
      for (const [id, radius] of [...own, ['hitspark', 0.6], ['critburst', 0.6]]) {
        vfx.clear();
        const base = shot().data;
        vfx.play(id, { x: FAR, y: 0, z: FAR, yaw: 0, radius, power: 1, variant: 0, tx: FAR, ty: 0, tz: FAR + 3 });
        let peak = null;
        for (let n = 1; n <= 16; n++) {
          vfx.update(w, 1 / 15);
          ring.visible = false;
          stage.render(1 / 15);
          const image = shot();
          const { data } = image;
          let light = 0, count = 0, colour = 0;
          for (let p = 0; p < data.length; p += 4) {
            const more = Math.max(data[p] - base[p], data[p + 1] - base[p + 1], data[p + 2] - base[p + 2]);
            if (more <= 24) continue;
            light += more;
            count++;
            colour += sat(data, p);
          }
          if (count && (!peak || light > peak.light)) peak = { light, value: colour / count, image };
        }
        if (!peak) throw new Error(`${id} shows nothing`);
        seen.push([id, peak.value]);
      }
      vfx.clear();
    }), ['fx']);
    return [worst('vfx-family-separation', seen)[1], [], `most colourful of ${listed(seen)}`];
  });
}

/** Colours of the HUD, read from its canvases, and the warning of low life in the 3D picture. */
async function interfaceLook() {
  const { w, h, ids, boss, fights, visit, clear, still, foe, shot, keep, luma, mean, pick, colour, ALL, worst, short, measure, within } = P;
  const u = 7.2;
  const px = (x) => 640 + x * u;
  const board = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  /** The visible canvases of `css` in a rectangle given in pixels, on top of each other. */
  const grab = (x, y, width, height, css) => {
    board.canvas.width = Math.round(width);
    board.canvas.height = Math.round(height);
    for (const c of document.querySelectorAll(css)) {
      if (!c.checkVisibility()) continue;
      const r = c.getBoundingClientRect();
      board.drawImage(c, r.x - Math.round(x), r.y - Math.round(y), r.width, r.height);
    }
    return board.getImageData(0, 0, board.canvas.width, board.canvas.height);
  };
  const whole = (image) => [0, 0, image.width, image.height];
  const opaque = (image) => (x, y, k) => image.data[k * 4 + 3] > 250;
  const full = () => { h.hp = w.stats.maxHp; h.barrier = 0; h.resource = w.stats.maxResource; h.buffs.fill(0); h.cooldown.fill(0); still(60); };
  visit(...fights.crypt[0]);
  full();
  await measure('hud-globe-colours', () => {
    const image = grab(px(-32.5) - 50, 91.85 * u - 50, 100, 100, '.hud-globe-life');
    const r = 6 * u;
    const c = colour(image, whole(image), (x, y) => Math.hypot(x + 0.5 - 50, y + 0.5 - 50) < r && y + 0.5 < 50 - r / 3);
    return [Math.max(...[0x7a, 0x14, 0x1c].map((v, k) => Math.abs(v - c[k]))), [], `mean of the top third of the glass: ${short(c)}`];
  });
  await measure('hud-globe-surface', () => {
    h.hp = w.stats.maxHp * 0.5;
    still(120);
    const image = grab(px(-32.5) - 6, 85.8 * u, 12, 12 * u, '.hud-globe-life');
    const lines = Array.from({ length: image.height }, (_, y) => mean(pick(image, [0, y, 12, y + 1])));
    const mid = Math.round(image.height / 2);
    const at = lines.reduce((a, v, i) => (Math.abs(i - mid) < 2 * u && v > lines[a] ? i : a), mid);
    const fill = mean(lines.slice(at + 4, at + 14));
    full();
    return [lines[at] - fill, [], `line ${lines[at].toFixed(0)}, fill below it ${fill.toFixed(0)}`];
  });
  await measure('hud-slot-look', () => {
    const gaps = [-2, -1, 0, 1, 2].map((i) => { const image = grab(px(i * 5.83) - 0.28 * u, 90.8 * u, 0.56 * u, 4.6 * u, '.hud-bar'); return mean(pick(image, whole(image))); });
    return [mean(gaps), [], `five gaps: ${short(gaps)}`];
  });
  await measure('hud-ornaments', () => {
    const seen = [-25.7, 17.4].map((x) => {
      const image = grab(px(x), 88.5 * u, 8.2 * u, 7.2 * u, '.hud-bar');
      const c = colour(image, whole(image), opaque(image));
      return [mean(pick(image, whole(image), luma, opaque(image))), (Math.max(...c) - Math.min(...c)) / Math.max(...c)];
    });
    return [worst('hud-ornaments', seen.map((v) => ['', v[0]]))[1], seen.map((v, i) => within(`saturation, ${i ? 'right' : 'left'}`, v[1], 0, 0.2)), `solid pixels, left and right: ${short(seen.map((v) => v[0]))}`];
  });
  await measure('hud-low-health', () => {
    const border = (x, y) => x < 128 || x >= 1152 || y < 72 || y >= 648;
    const red = (image) => mean(pick(image, ALL, (d, p) => d[p] - (d[p + 1] + d[p + 2]) / 2, border));
    /** Two seconds, eight pictures each. */
    const at = (share) => { h.hp = w.stats.maxHp * share; still(15); return Array.from({ length: 16 }, () => { const v = red(shot()); still(1, 1 / 8); return v; }); };
    const seen = [['crypt', fights.crypt[0]], ['snow', fights.snow[1]]].map(([name, place]) => {
      full();
      visit(...place);
      const normal = mean(at(1));
      const above = mean(at(0.37)) - normal;
      const low = at(0.2).map((v) => v - normal);
      keep(`low-life-${name}`, shot());
      const m = mean(low);
      return { name, m, above, hz: low.slice(1).filter((v, i) => v > m !== low[i] > m).length / 2 / (15 / 8) };
    });
    full();
    return [worst('hud-low-health', seen.map((v) => [v.name, v.m]))[1], [within('at 37 % life', Math.max(...seen.map((v) => Math.abs(v.above))), 0, 1.5), ['pulse, Hz', 1, seen[0].hz, 0.3]], `R above the mean of G and B, against full life, mean of two pulses: ${seen.map((v) => `${v.name} ${v.m.toFixed(1)}`).join(', ')}`];
  });
  await measure('hud-boss-bar-look', () => {
    visit(boss.x, boss.z + 6);
    w.boss = foe(ids.EnemyType.Boss, 0, -5, { tier: ids.Tier.Boss });
    still(60);
    const image = grab(px(-22), 3.85 * u, 44 * u, 1.1 * u, '.hud-top');
    const red = pick(image, whole(image), luma, (x, y, k) => image.data[k * 4] > 60 && image.data[k * 4] > 2 * image.data[k * 4 + 1]);
    w.boss = -1;
    clear();
    still(30);
    return [mean(red), [], `full bar, ${((red.length / image.width / image.height) * 100).toFixed(0)} % of it is fill`];
  });
}

/** A legendary drop on the crypt floor. */
async function lootLook() {
  const { scene, w, h, ids, loot, items, rng, fights, visit, play, hiding, shot, keep, project, pick, colour, luma, hue, mean, median, short, measure, within } = P;
  visit(fights.crypt[0][0], fights.crypt[0][1] + 1);
  loot.dropItem(w, h.x + 2.4, h.z - 0.6, items.generateItem(new rng.Rng(5), 30, ids.Rarity.Legendary, 1, 991, h.classId));
  const i = w.loot.active.indexOf(1);
  const at = () => project(w.loot.x[i], 0, w.loot.z[i]);
  const beams = scene.getObjectByName('loot beams');
  await measure('loot-landing-flash', () => {
    // The item, its beam and its sparks are bright by themselves: only pixels that the flash lights up count.
    const flares = scene.getObjectByName('loot flares');
    const seen = [];
    for (let n = 0; n < 60 && seen.length < 24; n++) {
      play(1);
      if (w.loot.t[i] < w.loot.arc[i]) continue;
      const image = hiding([beams], shot);
      const without = hiding([beams, flares], shot).data;
      const p = at();
      const lit = pick(image, [p.x - 16, p.y - 16, p.x + 16, p.y + 12], luma, (x, y, k) => luma(image.data, k * 4) - luma(without, k * 4) > 30);
      seen.push(Math.max(0, ...lit));
      if (seen.length === 8) keep('loot-flash', image);
    }
    return [Math.max(...seen), [], `brightest pixel that owes at least 30 luma to the flash, frames after the landing: ${short(seen)}`];
  });
  play(90);
  // The beam flickers: eight moments of two seconds.
  const beam = Array.from({ length: 8 }, (_, n) => {
    play(15);
    const lit = shot();
    if (n === 0) keep('loot-beam', lit);
    const dark = hiding([beams], shot);
    const p = at();
    const base = Math.round(p.y);
    // What it adds, row by row from the top of the picture: position of its core, brightness, width at half of it.
    const rows = Array.from({ length: base }, (_, y) => {
      const line = pick(lit, [p.x - 60, y, p.x + 100, y + 1], (d, q) => luma(d, q) - luma(dark.data, q));
      const smooth = line.map((v, x) => (v + (line[x - 1] ?? v) + (line[x + 1] ?? v)) / 3);
      const top = Math.max(...smooth);
      const x = smooth.indexOf(top);
      let [a, b] = [x, x];
      while (a > 0 && line[a] > top / 2) a--;
      while (b < line.length - 1 && line[b] > top / 2) b++;
      return { x: Math.round(p.x - 60) + x, top, width: b - a - 1 };
    });
    const first = rows.findIndex((r, y) => r.top > 8 && rows.slice(y, y + 5).every((n) => n.top > 8));
    if (first < 0) return { height: NaN, width: NaN, core: [NaN, NaN, NaN] };
    const mid = Math.round((first + base) / 2);
    const third = rows.map((r, y) => [r.x, y]).slice(Math.round(base - (base - first) / 3), base - 4);
    return { height: base - first, width: mean(rows.slice(mid - 12, mid + 12).map((r) => r.width)), core: [0, 1, 2].map((k) => median(third.flatMap(([x, y]) => pick(lit, [x - 1, y, x + 2, y + 1], (d, q) => d[q + k])))) };
  });
  const share = (k) => (median(beam.map((v) => v[k])) / 720) * 100;
  await measure('loot-beam-height', () => [share('height'), [], 'rows in which the beam adds more than 8 luma, median of eight moments']);
  await measure('loot-beam-width', () => [share('width'), [], `24 rows at half height, eight moments: ${short(beam.map((v) => v.width), 1)} px`]);
  await measure('loot-beam-colour', () => {
    const c = [0, 1, 2].map((k) => median(beam.map((v) => v.core[k])));
    return [c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722, [within('hue', hue(c), 24, 40)], `core three pixels wide, median of eight moments: ${short(c)}`];
  });
  // Out of the way of the next pictures.
  w.loot.active[i] = 0;
  w.loot.used = 0;
}

/** Silhouettes, dust, the ring under the hero. */
async function worldLook() {
  const { scene, stage, cam, layers, h, ids, boss, fights, arena, path, awayFromShafts, floorAt, visit, clear, still, foe, lab, stone, floor, heroRoots, hiding, cover, extent, shot, keep, pick, inHud, luma, median, mean, worst, listed, short, measure, within, FAR } = P;
  await measure('world-occluder-share', () => {
    const crypt = [...path([[0, 4], [0, -38]], 14), ...path([[-14, -21], [14, -21]], 7), ...path([[-18, -23], [-18, -38]], 4)];
    const walk = [...crypt, ...arena];
    const { camera } = cam;
    const seen = walk.map(([x, z]) => {
      visit(x, z);
      const image = shot();
      // Only props that stand at least 2 m in front of the hero.
      const { far } = camera;
      camera.far = Math.hypot(camera.position.x - h.x, camera.position.y, camera.position.z - h.z) - 2;
      camera.updateProjectionMatrix();
      const front = cover(['props']);
      camera.far = far;
      camera.updateProjectionMatrix();
      const black = (d, p) => (luma(d, p) < 12 ? 100 : 0);
      return [mean(pick(image, [0, 360, 1280, 720], black, (px, y) => !inHud(px, y))), mean(pick(image, [384, 216, 896, 504], (d, p) => front[p / 4] && black(d, p)))];
    });
    const shares = seen.map((v) => v[0]);
    return [mean(shares), [within('centre 40 x 40 %', mean(seen.map((v) => v[1])), 0, 1)], `mean of ${walk.length} stops of a walk; crypt alone ${mean(shares.slice(0, crypt.length)).toFixed(1)}, arena alone ${mean(shares.slice(crypt.length)).toFixed(1)}; worst centre ${Math.max(...seen.map((v) => v[1])).toFixed(0)} %`];
  });
  await measure('world-motes', () => {
    /** Groups of at most 4 x 4 pixels that are brighter than usual at one moment of a second with a still camera. */
    const count = ([x, z]) => {
      visit(x, z);
      const list = hiding([layers.actors], () => Array.from({ length: 11 }, () => { still(3); return shot().data; }));
      const moving = new Uint8Array(1280 * 720);
      const v = new Float32Array(11);
      for (let k = 0; k < moving.length; k++) {
        for (let f = 0; f < 11; f++) v[f] = luma(list[f], k * 4);
        const now = v[5];
        moving[k] = now - v.sort()[5] > 12 ? 1 : 0;
      }
      let specks = 0;
      const open = [];
      for (let k = 0; k < moving.length; k++) {
        if (!moving[k]) continue;
        let [x0, y0, x1, y1] = [1280, 720, 0, 0];
        open.push(k);
        moving[k] = 0;
        while (open.length) {
          const c = open.pop();
          const cx = c % 1280;
          const cy = Math.floor(c / 1280);
          x0 = Math.min(x0, cx);
          x1 = Math.max(x1, cx);
          y0 = Math.min(y0, cy);
          y1 = Math.max(y1, cy);
          for (const n of [c - 1, c + 1, c - 1281, c - 1280, c - 1279, c + 1279, c + 1280, c + 1281]) if (moving[n]) { moving[n] = 0; open.push(n); }
        }
        if (Math.max(x1 - x0, y1 - y0) < 4) specks++;
      }
      return specks;
    };
    const crypt = fights.crypt.map(count);
    const calm = arena.map(count);
    return [mean(crypt), [within('arena', mean(calm), 40, 100)], `crypt ${short(crypt)}; arena ${short(calm)}; sparks of the fires count too`];
  });
  /** Mean brightness of a body divided by that of the floor under and around it, seen without the body. */
  const contrast = (mask, image, empty, blocked) => {
    const [x0, y0, x1, y1] = extent(mask);
    const m = 0.4 * (y1 - y0);
    const box = [x0 - m, y0 - m / 2, x1 + m, y1 + m / 2];
    return mean(pick(image, box, luma, (x, y, k) => mask[k])) / mean(pick(empty, box, luma, (x, y, k) => !blocked[k]));
  };
  await measure('world-silhouette-enemy', () => {
    const { EnemyType } = ids;
    const sides = [...fights.snow, ...fights.crypt].flatMap(([x, z]) => [[x, z, -2.3], [x, z, 2.3]]).filter(([x, z, dx]) => floorAt(x + dx, z) && awayFromShafts(x + dx, z, 5));
    const seen = { Husk: [], Votary: [], Oathbound: [], Hauler: [] };
    const view = ([x, z, dx], types) => {
      visit(x, z);
      const blocked = cover(['props']);
      const empty = hiding([layers.actors], shot);
      return types.map((type) => {
        foe(EnemyType[type], dx, 0, { yaw: Math.sign(-dx) * 1.2 });
        still(2);
        const image = shot();
        if (!seen[type]?.length) keep(`body-${type}`, image);
        const value = contrast(cover(['actors'], heroRoots), image, empty, blocked);
        clear();
        return value;
      });
    };
    const types = Object.keys(seen);
    for (const s of sides) view(s, types).forEach((v, i) => seen[types[i]].push(v));
    const giant = view([boss.x + 4, boss.z + 6, -5.5], ['Boss'])[0];
    const list = types.map((t) => [t, mean(seen[t])]);
    return [worst('world-silhouette-enemy', list)[1], [], `brightest type of ${listed(list)}, mean of ${sides.length} places on snow and in the crypt beside the hero, away from shafts; the boss ${giant.toFixed(2)}`];
  });
  await measure('world-silhouette-hero', () => {
    const seen = [['crypt', fights.crypt], ['arena', arena]].map(([name, list]) => [name, median(list.map(([x, z]) => {
      visit(x, z);
      const image = shot();
      return contrast(cover(['actors']), image, hiding([layers.actors], shot), cover(['props']));
    }))]);
    return [worst('world-silhouette-hero', seen)[1], [], `darker one of ${listed(seen)} (medians over places)`];
  });
  await measure('world-foot-ring', () => {
    const ring = scene.getObjectByName('footring');
    return lab('crypt', [floor(stone(0.17))], () => hiding(layers.fx.children.filter((o) => o !== ring), () => {
      ring.position.set(FAR, 0, FAR);
      const most = new Float32Array(1280 * 720);
      // The arcs are broken and turn: eight seconds show the whole circle.
      for (let n = 0; n < 12; n++) {
        stage.render(0.7);
        const base = hiding([ring], shot).data;
        const { data } = shot();
        for (let k = 0; k < most.length; k++) most[k] = Math.max(most[k], luma(data, k * 4) - luma(base, k * 4));
      }
      const top = most.reduce((a, v) => Math.max(a, v), 0);
      const width = (share) => { const [x0, , x1] = extent(most.map((v) => (v > top * share ? 1 : 0))); return x1 - x0; };
      return [width(0.5), [], `light of the arcs on a dark floor above half of its peak; the faint outer arc reaches ${width(0.1)} px`];
    }), ['fx']);
  });
}

/** The real fight, played by the bot of the game. */
async function fight() {
  const { game, bot, w, e, ids, boss, heroRoots, visit, play, shot, keep, cover, extent, median, short, measure } = P;
  visit(boss.x, boss.z + boss.arenaRadius * 0.45);
  w.director.breather = 0;
  game.frozen = false;
  for (let i = 0; i < 1200 && !(w.boss >= 0 && e.state[w.boss] !== ids.EnemyState.Cutscene); i++) play(1);
  game.autopilot = bot.createBot(null);
  const widths = [];
  for (let k = 0; k < 14 && w.boss >= 0; k++) {
    play(75, 1 / 30);
    if (w.boss < 0) break;
    keep(`boss-${k}`, shot());
    // Alone, without helpers or corpses.
    if (e.used > 1) continue;
    const [x0, , x1] = extent(cover(['actors'], heroRoots));
    widths.push(((x1 - x0) / 1280) * 100);
  }
  game.autopilot = null;
  game.frozen = true;
  await measure('world-boss-size', () => [median(widths), [], `silhouette in ${widths.length} pictures of a fight of the bot: ${short(widths)}`]);
}

/** Floor tiles, on a picture of 1920x1080. */
async function floorLook() {
  const { layers, fights, visit, hiding, cover, shot, soft, luma, mean, median, measure } = P;
  await measure('world-floor-variation', () => {
    const [width, height] = [240, 180];
    const seen = [];
    for (const [x, z] of fights.crypt) {
      visit(x, z);
      const image = hiding([layers.actors, layers.fx], shot);
      const blurred = soft(image, 45);
      const stands = cover(['props']);
      const ground = cover(['ground']);
      for (let y0 = 120; y0 + height <= 900; y0 += height / 2) for (let x0 = 120; x0 + width <= image.width - 120; x0 += width / 2) {
        const v = [];
        let light = 0;
        for (let y = y0; y < y0 + height; y++) for (let k = y * image.width + x0; k < y * image.width + x0 + width; k++) {
          if (stands[k] || !ground[k]) continue;
          light += blurred[k];
          v.push(luma(image.data, k * 4) / Math.max(1, blurred[k]));
        }
        // Lit floor and nothing else.
        if (v.length < width * height * 0.96 || light / v.length < 18) continue;
        const m = mean(v);
        seen.push(Math.sqrt(mean(v.map((a) => (a - m) ** 2))) / m);
      }
    }
    return [median(seen), [], `median of ${seen.length} crops of 240x180 px of lit crypt floor, from ${Math.min(...seen).toFixed(2)} to ${Math.max(...seen).toFixed(2)}`];
  });
}

/** Brightness of an empty panel, as the browser puts it on the screen. */
async function panelLook(page) {
  await page.evaluate(() => P.game.openPanel('character'));
  const dock = page.locator('.dock.character');
  await dock.waitFor({ timeout: 5000 });
  const style = await page.addStyleTag({ content: '.dock.character > * { visibility: hidden !important; }' });
  const png = await dock.screenshot({ animations: 'disabled' });
  await style.evaluate((o) => o.remove());
  await page.evaluate(async (data) => {
    const { measure, pick, mean, colour, short } = P;
    await measure('hud-panel-colours', async () => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
      const c = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
      c.drawImage(bitmap, 0, 0);
      const image = c.getImageData(0, 0, bitmap.width, bitmap.height);
      const inner = [image.width * 0.08, image.height * 0.08, image.width * 0.92, image.height * 0.92];
      return [mean(pick(image, inner)), [], `character panel with its content hidden: ${short(colour(image, inner))}`];
    });
  }, png.toString('base64'));
  await page.evaluate(() => P.game.openPanel(null));
}

/** Rows for the brightness, colour and detail of whole pictures: medians over the pictures of a zone, by scripts/histogram.mjs. */
function lookRows(looks) {
  const rows = [];
  const add = (id, value, note, extra = []) => rows.push({ id, value, extra, note });
  const taken = ([, look]) => !only || looks[look].length > 0;
  for (const [zone, look, what] of [['snow', 'snow', 'places with enemies'], ['crypt', 'crypt', 'places with enemies'], ['boss', 'boss', 'moments of a fight of the bot']].filter(taken)) {
    const s = pool(looks[look]);
    const note = `median of ${looks[look].length} ${what}`;
    for (const k of ['mean', 'p5', 'p25', 'p50', 'p75', 'p95', 'p99']) add(`${zone}-luma-${k}`, s[k], note);
    const { flatShare } = targets.find((t) => t.id === `${zone}-detail`).target;
    add(`${zone}-detail`, s.detail, note, [['flat share', flatShare / 2, s.flat, flatShare / 2]]);
    if (zone !== 'boss') add(zone === 'snow' ? 'snow-hues' : 'crypt-mid-hue', s.midHue, note);
    if (zone === 'crypt') add('crypt-black-share', s.below16 * 100, note);
    add(`${zone}-saturation`, s.satMean, note, zone === 'boss' && looks.calm.length ? [['empty arena', 0.17, pool(looks.calm).satMean, 0.06]] : []);
  }
  if (!taken([null, 'calm'])) return rows;
  const calm = pool(looks.calm);
  for (const k of ['p50', 'p95']) add(`boss-calm-luma-${k}`, calm[k], `median of ${looks.calm.length} places in the empty arena`);
  return rows;
}

// ---- the run
function round(v) { return Math.round(v * 1000) / 1000; }
function print(result) {
  const line = (id, want, got, pass, note) => console.log(`${id.padEnd(24)} ${want.padEnd(16)} ${got.padEnd(9)} ${pass.padEnd(5)} ${note}`);
  line('target', 'accepted', 'measured', '', '');
  for (const r of result) {
    const range = r.min === undefined ? `<= ${r.max}` : r.max === undefined ? `>= ${r.min}` : `${r.min} .. ${r.max}`;
    line(r.id, range, r.measured === null ? '-' : String(r.measured), r.pass ? 'pass' : 'FAIL', r.note);
    for (const d of r.details) if (!d.pass || args.includes('--all')) line(`  ${d.name}`, `${d.target} +/- ${d.tolerance}`, String(d.measured), d.pass ? 'pass' : 'FAIL', '');
  }
}

const server = await createServer({
  server: { port: 0, hmr: false, watch: null }, logLevel: 'error',
  // Its own cache: the plugin below would make other servers of this folder build theirs again.
  cacheDir: 'node_modules/.vite/parity', optimizeDeps: { entries: ['index.html'] },
  // The page needs the copy of three that the game uses: Vite resolves the names the same way in both.
  plugins: [{ name: 'parity', resolveId: (id) => (id.startsWith('/@parity/') ? id : null), load: (id) => ({ '/@parity/three': "export * from 'three/webgpu'", '/@parity/tsl': "export * from 'three/tsl'" })[id] ?? null }],
});
await server.listen();
const { port } = server.httpServer.address();
const browser = await launch();
let failed = 1;
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const problems = watch(page);
  await page.addInitScript(seed);
  await page.goto(`http://localhost:${port}/?test=1${args.includes('--gl') ? '&gl=1' : ''}`, { waitUntil: 'load' });
  await page.waitForFunction('window.__game && window.__game.loading >= 1 && window.__game.panel === "title"', null, { timeout: 90000 });
  await page.evaluate(() => __game.openPanel(null));
  await page.evaluate(seed);
  const ranges = Object.fromEntries(targets.map((t) => [t.id, [t.acceptance.min ?? -1e9, t.acceptance.max ?? 1e9]]));
  // Great enemies and weapons that the start did not wait for.
  await page.evaluate(() => __game.views.actors.prefetch());
  await page.evaluate(setup, { hudMask: manifest.meta.hudMask.rects, ranges });
  if (opt('eval')) await page.evaluate(`(async () => { ${opt('eval')} })()`);
  for (const part of [loading, camera, labs, zones, depths, fixtures, blows, dangers, interfaceLook, lootLook, worldLook, fight]) if (wanted(part)) await page.evaluate(part);
  if (await page.evaluate(() => P.stage.lost)) throw new Error('The GPU device was lost during the run: the pictures after that are empty. Nothing is judged; run it again.');
  if (wanted(panelLook)) await panelLook(page);
  if (wanted(floorLook)) {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(300);
    await page.evaluate(floorLook);
  }

  // ---- luminance statistics of the zone pictures, with the program that also judged the reference
  const looks = { snow: [], crypt: [], calm: [], boss: [] };
  const names = await page.evaluate(() => P.photos.map((p) => p.name));
  const dir = opt('pictures');
  if (dir) mkdirSync(dir, { recursive: true });
  for (const [i, name] of names.entries()) {
    const look = looks[name.split('-')[0]];
    if (look) {
      const [w, h, px] = await page.evaluate(async (i) => { const { image } = P.photos[i]; return [image.width, image.height, await P.base64(new Blob([image.data]))]; }, i);
      look.push(statistics({ w, h, ch: 4, px: Buffer.from(px, 'base64') }, 'hud'));
    }
    if (dir) {
      const jpg = await page.evaluate(async (i) => {
        const { image } = P.photos[i];
        const c = new OffscreenCanvas(image.width, image.height);
        c.getContext('2d').putImageData(image, 0, 0);
        return P.base64(await c.convertToBlob({ type: 'image/jpeg', quality: 0.9 }));
      }, i);
      writeFileSync(join(dir, `${name}.jpg`), Buffer.from(jpg, 'base64'));
    }
  }

  for (const text of await page.evaluate(() => P.late ?? [])) problems.push({ kind: 'created in play', text });
  const rows = [...await page.evaluate(() => P.rows), ...lookRows(looks)];
  const result = targets.filter((t) => !only || rows.some((r) => r.id === t.id)).map((t) => {
    const { check, min = -Infinity, max = Infinity } = t.acceptance;
    const row = rows.find((r) => r.id === t.id) ?? { value: NaN, extra: [], note: 'not measured' };
    const measured = Number.isFinite(row.value) ? round(row.value) : null;
    const details = row.extra.map(([name, target, value, tolerance]) => ({ name, target: round(target), measured: round(value), tolerance: round(tolerance), pass: Math.abs(value - target) <= tolerance + Math.min(0.005, tolerance * 0.02) }));
    return { id: t.id, target: t.target, min: t.acceptance.min, max: t.acceptance.max, measured, pass: measured !== null && measured >= min && measured <= max, details, note: row.note, check };
  });
  print(result);
  const misses = result.filter((r) => !r.pass);
  const off = result.flatMap((r) => r.details.filter((d) => !d.pass));
  const backend = await page.evaluate(() => __game.backend);
  console.log(`\n${backend}: ${result.length - misses.length} of ${result.length} targets pass, ${off.length} of ${result.flatMap((r) => r.details).length} details are outside their tolerance.`);
  for (const p of problems) console.log(`[${p.kind}] ${p.text}`);
  const file = opt('json', 'artifacts/parity/screen.json');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ size: '1280x720', backend, targets: result.length, passed: result.length - misses.length, problems, result }, null, 2)}\n`);
  failed = misses.length || off.length || problems.some((p) => p.kind !== 'warning') ? 1 : 0;
} finally {
  await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 3000))]);
  await Promise.race([server.close(), new Promise((r) => setTimeout(r, 2000))]);
}
process.exit(failed);
