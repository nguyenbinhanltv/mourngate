// Measures the rules, timings and budgets of the finished game against the "sim-test" and "manual" targets of
// docs/reference-manifest.json. Most of it runs in node: the real sim, bot, camera, effects and levels, loaded through vite.
// Frame times and pictures come from the running game in a browser, which waits for its turn in scripts/slot.mjs.
// node scripts/parity/rules.mjs [--all] [--gl] [--full] [--only id,id] [--json artifacts/parity/rules.json]
//                               [--selfcheck] [--pictures <dir>]
//   --all        also prints the details that pass
//   --gl         pictures and frame times with the WebGL 2 backend
//   --full       60 s of stress and 10 x 10 s of play, as the targets ask, about 5 minutes; without it both are shorter
//   --selfcheck  breaks the game in memory, one value at a time, and proves that the targets notice
//   --pictures   keeps the picture behind evade-visual, to judge it by eye
// Prints a table and writes the same as JSON. Exits 1 when a target or a detail is missed or cannot be measured, or the page reports an error.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { createServer } from 'vite';
import { launch, watch } from '../browser.mjs';

const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1] : d);
const all = args.includes('--all');
const full = args.includes('--full');
const only = opt('only', '').split(',').filter(Boolean);
const photos = opt('pictures', '');
/** Prebundled packages of the two servers here: apart from those of a dev server that runs at the same time. */
const CACHE = 'node_modules/.vite/rules';

const targets = new Map();
(function collect(node) {
  if (node === null || typeof node !== 'object') return;
  if (['sim-test', 'manual'].includes(node.acceptance?.type)) targets.set(node.id, node);
  Object.values(node).forEach(collect);
})(JSON.parse(readFileSync('docs/reference-manifest.json', 'utf8')));
const goal = (id) => targets.get(id).target;

const W = 1280;
const H = 720;
const DT = 1 / 60;
const MS = 1000 / 60;
const DEG = Math.PI / 180;
const round = (v) => Math.round(v * 1000) / 1000;
const mean = (l) => l.reduce((a, b) => a + b, 0) / l.length;
const quantile = (l, q) => [...l].sort((a, b) => a - b)[Math.min(l.length - 1, Math.floor(l.length * q))];
const median = (l) => quantile(l, 0.5);
/** The value of a list that is farthest from the middle of the accepted range: one bad case must not hide behind good ones. */
const worst = (id, l) => {
  const { min, max } = targets.get(id).acceptance;
  const mid = (min + max) / 2;
  return l.reduce((a, b) => (Math.abs(b - mid) > Math.abs(a - mid) ? b : a));
};
const spread = (l) => Math.max(...l) - Math.min(...l);
const worst2 = (mid, l) => l.reduce((a, b) => (Math.abs(b - mid) > Math.abs(a - mid) ? b : a));

// ------------------------------------------------------------------------------------------------------- the game in node

const SOURCES = {
  '/tests/sim-arena.ts': ['arena', 'dummy', 'input', 'press', 'run', 'bit'],
  '/tests/sim-play.ts': ['Play'],
  '/src/game/core/ids.ts': ['Slot', 'Tier', 'Life', 'Affix', 'EnemyType', 'EnemyState', 'HeroState', 'HazardKind', 'HazardShape', 'ProjectileKind', 'Rarity', 'ENEMY_ASSET', 'DamageType'],
  '/src/game/core/events.ts': ['Ev'],
  '/src/game/core/loop.ts': ['Loop'],
  '/src/game/core/constants.ts': ['CELL', 'CAP'],
  '/src/game/sim/tuning.ts': ['HERO', 'LEAP', 'COMBAT', 'SKILLS', 'ENEMIES', 'BOSS', 'BOSS_AI', 'AFFIX', 'LOOT', 'TIER_SCALE'],
  '/src/game/sim/create.ts': ['createWorld'],
  '/src/game/sim/bot.ts': ['createBot'],
  '/src/game/sim/combat.ts': ['damageEnemy', 'damageHero'],
  '/src/game/sim/director.ts': ['Encounter', 'findSpot'],
  '/src/game/sim/enemies.ts': ['spawnEnemy', 'bodyScale'],
  '/src/game/sim/hazards.ts': ['hazardSpec', 'spawnHazard', 'pointInHazard'],
  '/src/game/sim/hero.ts': ['placeHero', 'resetHero'],
  '/src/game/sim/loot.ts': ['dropLoot', 'dropGold', 'dropGlobe', 'dropItem'],
  '/src/game/sim/nav.ts': ['createNav', 'isOpen', 'lineOfSight', 'nearestOpen'],
  '/src/game/sim/projectiles.ts': ['projectileSpec', 'spawnProjectile'],
  '/src/game/sim/step.ts': ['stepWorld'],
  '/src/game/systems/item-gen.ts': ['generateItem'],
  '/src/game/systems/skill-tree.ts': ['allocateSkill'],
  '/src/game/systems/stats-compute.ts': ['computeStats'],
  '/src/game/systems/profile.ts': ['createProfile'],
  '/src/game/systems/stats.ts': ['createStats'],
  '/src/game/systems/levels/mourngate.ts': ['buildMourngate'],
  '/src/game/systems/dungeon-gen.ts': ['generateDungeon'],
  '/src/game/render/camera.ts': ['CAMERA', 'IsoCamera'],
  '/src/game/render/character-loader.ts': ['buildStandIn', 'HERO_ASSET'],
  '/src/game/render/actors.ts': ['createActors'],
  '/src/game/render/kit-loader.ts': ['createKit'],
  '/src/game/render/level-view.ts': ['createLevelView'],
  '/src/game/render/loot-view.ts': ['LootView'],
  '/src/game/render/stage.ts': ['MOODS'],
  '/src/game/render/telegraphs.ts': ['createTelegraphs'],
  '/src/game/render/uniforms.ts': ['U'],
  '/src/game/ui/combat-text.ts': ['CombatText', 'formatNumber'],
  '/src/game/vfx/system.ts': ['createVfx'],
  '/src/game/views.ts': ['Views'],
  '/src/game/audio/engine.ts': ['createAudio'],
  '/src/game/audio/cues.ts': ['CUES'],
  '/scripts/asset-manifest.ts': ['CHARACTERS', 'ASSETS_DIR', 'readGlb', 'measureBounds', 'readAccessor', 'worldMatrices', 'checkCharacter'],
  '/src/contracts/kit.ts': ['KIT'],
};
let m;
async function loadGame(vite) {
  m = {};
  for (const [file, names] of Object.entries(SOURCES)) {
    const module = await vite.ssrLoadModule(file);
    for (const n of names) {
      if (!(n in module)) throw new Error(`${file} has no export ${n}`);
      m[n] = module[n];
    }
  }
}

/** Results shared by several targets, worked out once. The self-check empties it after every change to the game. */
const memo = new Map();
const once = (key, make) => {
  if (!memo.has(key)) memo.set(key, make());
  return memo.get(key);
};

/** What the views need of the renderer when nobody looks: layers to hang things in, a camera and lights that do nothing. */
function fakeStage() {
  const { Group } = m.three;
  const cam = new m.IsoCamera();
  cam.setSize(W, H);
  const nothing = () => undefined;
  return {
    cam, layers: { ground: new Group(), props: new Group(), actors: new Group(), fx: new Group() },
    lights: { setStatic: nothing, flash: nothing, update: nothing }, setMood: nothing, setHurt: nothing, setDeath: nothing, setVeil: nothing, render: nothing,
  };
}

/**
 * A world on screen, without the screen: the real loop, sim, camera direction, actors and effects. Sounds, HUD and weather
 * are left out, decals are written down. `fps` is the frame rate of the imagined display.
 */
function show(w, { inp = m.input(), fps = 120, still = true } = {}) {
  const stage = fakeStage();
  const decals = [];
  const quiet = { update() {}, onEvents() {}, sync() {}, setVeil() {}, cursor: { hoverEnemy: -1 } };
  const vfx = m.createVfx(stage, { decal: (kind, x, z, yaw, size, life) => decals.push({ kind, life }) });
  const enemies = m.ENEMY_ASSET.map((id) => m.buildStandIn(id));
  const actors = m.createActors(stage, { enemies, heroes: m.HERO_ASSET.map((id) => m.buildStandIn(id)), weapons: new Map(), gear: m.HERO_ASSET.map(() => null), dispose() {} });
  const views = new m.Views(stage, null, null, actors, decals, quiet, vfx, quiet, quiet, quiet);
  decals.update = () => undefined;
  // The hint of a shake would hide what the camera does by itself.
  if (still) stage.cam.setShakeScale(0);
  stage.cam.snap(w.hero.x, w.hero.z);
  const out = { w, inp, stage, vfx, actors, decals, cam: stage.cam, t: 0, speed: 1 };
  /** One frame of a world that somebody else steps. */
  out.look = (dt, alpha = 1) => views.frame(w, alpha, dt, out.speed, false);
  const loop = new m.Loop({
    step(dt) {
      m.stepWorld(w, inp, dt);
      inp.pressed = 0;
      inp.interact = false;
    },
    frame(alpha, dt) {
      out.look(dt, alpha);
      w.events.clear();
    },
    timeScale: () => out.speed,
  });
  /** Draws `seconds` of frames; stops when `each` returns true and tells whether it did. */
  out.play = (seconds, each) => {
    for (let k = Math.round(seconds * fps); k > 0; k--) {
      loop.advance(1 / fps);
      out.t += 1 / fps;
      if (each?.(out)) return true;
    }
    return false;
  };
  out.dispose = () => { vfx.dispose(); actors.dispose(); };
  return out;
}

/** Enough of a canvas for the glyph atlas of the damage numbers. */
function fakeCanvas() {
  const canvas = { width: 1, height: 1, style: {} };
  const ctx = new Proxy({ canvas, measureText: () => ({ width: 10 }) }, { get: (o, k) => o[k] ?? (() => undefined), set: (o, k, v) => { o[k] = v; return true; } });
  canvas.getContext = () => ctx;
  return canvas;
}

const spot = { x: 0, y: 0, visible: false };
const project = (cam, x, y, z) => { cam.worldToScreen(x, y, z, spot); return { x: spot.x, y: spot.y }; };
/** Where the middle of the picture meets the ground, and how far away that is. */
function lookPoint(cam) {
  const { position } = cam.camera;
  const d = cam.camera.getWorldDirection(new m.three.Vector3());
  const t = -position.y / d.y;
  return { x: position.x + d.x * t, z: position.z + d.z * t, distance: t };
}
/** Steps from pressing a key to the first event that `match` accepts, in ms. The step that reads the key is the start. */
const delay = (log, match) => ((log.find(match)?.step ?? NaN) - 1) * MS;
const EIGHT = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => ({ x: Math.sin((k * Math.PI) / 4), z: Math.cos((k * Math.PI) / 4) }));

/**
 * One function per target. It returns
 *   value  what is compared with the range of the target; `min` and `max` only where the manifest names none
 *   must   other conditions of the target's own check, [name, target, value, tolerance]: they decide it as well
 *   also   further numbers of the target, same form: reported and counted, like the details of hud.mjs
 *   note   how it was measured
 */
const RULES = {};

// ---------------------------------------------------------------------------------------------------------------- camera

const freshCam = () => { const { cam } = fakeStage(); cam.snap(0, 0); return cam; };
/** Vertical and sideways movement of the look point on screen after one shake, % of the screen height, 250 per second. */
const shaken = (level) => once(`shake ${level}`, () => {
  const cam = freshCam();
  const { x, z } = lookPoint(cam);
  const rest = project(cam, x, 0, z);
  const dt = 1 / 250;
  const log = [];
  cam.shake(level);
  for (let t = dt; t < 1.5; t += dt) {
    cam.update(0, 0, 0, 0, dt);
    const p = project(cam, x, 0, z);
    log.push({ t, y: ((p.y - rest.y) / H) * 100, x: ((p.x - rest.x) / H) * 100 });
  }
  const peak = (l, k) => Math.max(...l.map((s) => Math.abs(s[k])));
  // Crossings count only while there is a movement to see.
  const cross = [];
  for (let k = 1; k < log.length; k++) {
    const a = log[k - 1];
    const b = log[k];
    if (a.y * b.y < 0 && peak(log.slice(k), 'y') > 0.01) cross.push(a.t + (dt * a.y) / (a.y - b.y));
  }
  return {
    vertical: peak(log, 'y'), side: peak(log, 'x'), after: (s) => peak(log.filter((p) => p.t > s), 'y'),
    hertz: cross.length > 1 ? (cross.length - 1) / 2 / (cross.at(-1) - cross[0]) : 0,
  };
});
/** Largest distance on screen between the feet and where they stand at rest, px. */
function drift(s, seconds, rest) {
  let far = 0;
  s.play(seconds, () => {
    const p = project(s.cam, s.actors.hero.x, 0, s.actors.hero.z);
    far = Math.max(far, Math.hypot(p.x - rest.x, p.y - rest.y));
  });
  return far;
}
const atRest = (cam) => project(cam, 0, 0, 0);

Object.assign(RULES, {
  'cam-fov': () => ({ value: freshCam().camera.fov, note: 'camera of the game at 1280x720' }),
  'cam-distance-default': () => ({ value: lookPoint(freshCam()).distance, note: 'camera to the point where the middle of the picture meets the ground' }),
  'cam-look-offset': () => ({ value: lookPoint(freshCam()).z, note: 'same point, measured from the feet' }),
  'cam-lookahead'() {
    const far = EIGHT.map(({ x, z }) => {
      const s = show(m.arena(), { inp: m.input({ moveX: x, moveZ: z }), fps: 144 });
      const d = drift(s, 1, atRest(s.cam));
      s.dispose();
      return d;
    });
    return { value: Math.max(...far), note: 'feet as drawn, 1 s of running in 8 directions at 144 frames per second' };
  },
  'cam-follow-rigid'() {
    const s = show(m.arena(), { fps: 144 });
    const rest = atRest(s.cam);
    s.inp.pressed = m.bit(m.Slot.Evade);
    const evade = drift(s, 0.6, rest);
    Object.assign(s.inp, { moveX: 0, moveZ: -1 });
    const start = drift(s, 0.6, rest);
    s.inp.moveZ = 0;
    const stop = drift(s, 0.6, rest);
    s.dispose();
    return { value: Math.max(evade, start, stop), note: `evade ${round(evade)} px, run start ${round(start)} px, stop ${round(stop)} px` };
  },
  'cam-leap-catchup'() {
    const s = show(m.arena());
    s.play(0.2);
    const from = s.cam.camera.position.x;
    m.placeHero(s.w, 5, 0, 0);
    let time = NaN;
    let over = 0;
    s.t = 0;
    s.play(1, () => {
      const left = from + 5 - s.cam.camera.position.x;
      if (Number.isNaN(time) && Math.abs(left) <= 0.1) time = s.t;
      over = Math.max(over, project(s.cam, 5, 0, 0).x - W / 2 < 0 ? ((W / 2 - project(s.cam, 5, 0, 0).x) / H) * 100 : 0);
    });
    s.dispose();
    return { value: time, must: [['overshoot, % of height', 0, over, 0.2]], note: 'hero put 5 m aside; frame on which the camera is within 0.1 m' };
  },
  'cam-jump-y'() {
    const s = show(m.arena());
    const log = [];
    let top = 0;
    s.inp.pressed = m.bit(m.Slot.Ultimate);
    s.play(1.2, () => { log.push(s.cam.camera.position.y); top = Math.max(top, s.w.hero.y); });
    s.dispose();
    const far = Math.hypot(s.w.hero.x, s.w.hero.z);
    return { value: top > 1 ? spread(log) : NaN, note: `leap of the ultimate, shake switched off: the hero rises ${round(top)} m and lands ${round(far)} m away` };
  },
  'cam-yaw-fixed'() {
    const { yaw, roll } = once('horde', horde).camera;
    return { value: spread(yaw) + spread(roll), note: 'every frame of the horde runs with shake, elites and deaths' };
  },
  'zoom-arena-step'() {
    const w = m.arena();
    const s = show(w);
    const normal = lookPoint(s.cam).distance;
    m.dummy(w, 6, 0, { tier: m.Tier.Elite, type: m.EnemyType.Hauler });
    s.play(3);
    const factor = lookPoint(s.cam).distance / normal;
    s.dispose();
    return { value: factor, note: 'living elite 6 m away, after 3 s' };
  },
  'zoom-boss-out-time'() {
    const { out } = once('boss zoom', bossZoom);
    return { value: worst('zoom-boss-out-time', out), note: `boss rush, from the step in which the boss appears; five moments between two looks of Views.frameShot: ${out.map(round).join(', ')} s` };
  },
  'zoom-boss-in-time': () => ({ value: once('boss zoom', bossZoom).back, note: 'same fight: from the death event' }),
  'shake-l1': () => ({ value: shaken(1).vertical, must: [['after 0.15 s', 0, shaken(1).after(0.15), 0.03]], note: 'look point on screen, 250 frames per second' }),
  'shake-l2': () => ({ value: shaken(2).vertical, must: [['after 0.35 s', 0, shaken(2).after(0.35), 0.05]], note: 'same' }),
  'shake-l3': () => ({ value: shaken(3).vertical, must: [['after 0.7 s', 0, shaken(3).after(0.7), 0.1]], note: 'same' }),
  'shake-l4': () => ({ value: shaken(4).vertical, note: 'same' }),
  'shake-frequency': () => ({
    value: worst('shake-frequency', [2, 3, 4].map((l) => shaken(l).hertz)),
    note: `levels 2, 3, 4: ${[2, 3, 4].map((l) => round(shaken(l).hertz)).join(', ')} Hz; level 1 is a single pulse (${round(shaken(1).hertz)} Hz)`,
  }),
  'shake-axis': () => ({ value: Math.max(...[1, 2, 3, 4].map((l) => shaken(l).side / shaken(l).vertical)), note: 'largest of the four levels' }),
  'cam-footprint'() {
    const cam = freshCam();
    const at = (px, py) => { const p = { x: 0, z: 0 }; cam.screenToGround(px, py, p); return p; };
    const ahead = -at(W / 2, 0).z;
    const behind = at(W / 2, H).z;
    const width = (py) => at(W, py).x - at(0, py).x;
    const t = goal('cam-footprint');
    return {
      value: ahead + behind, note: 'screenToGround of the real camera',
      also: [['ahead', t.ahead, ahead, t.ahead * 0.05], ['behind', t.behind, behind, t.behind * 0.05], ['widthTop', t.widthTop, width(0), t.widthTop * 0.05],
        ['widthMiddle', t.widthMiddle, width(H / 2), t.widthMiddle * 0.05], ['widthBottom', t.widthBottom, width(H), t.widthBottom * 0.05]],
    };
  },
});

/** A boss rush from the silence before the boss to his fall, as the camera sees it. */
function bossZoom() {
  const out = [];
  let back = 0;
  for (let k = 0; k < 5; k++) {
    const p = new m.Play({ kind: 'bossrush' });
    const s = show(p.w);
    p.w.debug.god = true;
    const normal = lookPoint(s.cam).distance;
    const factor = () => lookPoint(s.cam).distance / normal;
    const wait = (limit, done) => { s.t = 0; return s.play(limit, done) ? s.t : NaN; };
    // A short pause of the game shifts the camera direction, which looks four times a second, against the fight.
    s.speed = 0;
    s.play(k * 0.05);
    s.speed = 1;
    wait(20, () => s.w.boss >= 0);
    out.push(wait(3, () => factor() >= 1 + 0.5 * 0.95));
    s.play(6);
    const { enemies, boss } = s.w;
    enemies.hp[boss] = 1;
    enemies.phase[boss] = 2;
    enemies.state[boss] = m.EnemyState.Chase;
    m.damageEnemy(s.w, boss, 1e9, 0, 0, 0, 1, 0);
    back = Math.max(back, wait(8, () => factor() <= 1.02));
    s.dispose();
  }
  return { out, back };
}

/**
 * The bot in the wave mode, the horde of this game: what is on screen, how fast it dies, what the camera does. The first
 * minute only warms up, the next two count.
 */
function horde() {
  const runs = [];
  const camera = { yaw: [], roll: [] };
  for (const classId of [0, 1]) for (const seed of [1, 2]) {
    const p = new m.Play({ kind: 'waves', classId, seed });
    const { w } = p;
    const s = show(w, { still: false });
    const e = new m.three.Euler();
    const seen = [];
    let kills = 0;
    for (let k = 0; k < 180 / DT; k++) {
      p.step(() => s.look(DT));
      e.setFromQuaternion(s.cam.camera.quaternion, 'YXZ');
      camera.yaw.push(e.y / DEG);
      camera.roll.push(e.z / DEG);
      if (k < 60 / DT) kills = w.run.kills;
      else seen.push(inView(s, m.Life.Alive));
    }
    s.dispose();
    runs.push({ classId, seen, decals: s.decals, perMinute: (w.run.kills - kills) / 2, wave: w.director.wave, over: w.director.over });
  }
  return { runs, camera };
}
/** Enemies in one state of life whose middle is on the screen. */
function inView({ w, cam }, life) {
  const e = w.enemies;
  let n = 0;
  for (let i = 0; i < e.cap; i++) {
    if (e.life[i] !== life) continue;
    const p = project(cam, e.x[i], life === m.Life.Alive ? 0.8 : 0.1, e.z[i]);
    if (p.x >= 0 && p.x <= W && p.y >= 0 && p.y <= H) n++;
  }
  return n;
}

// ---------------------------------------------------------------------------------------------------------------- combat

const hitBy = (e) => e.type === m.Ev.EnemyHit;
const castOf = (slot) => (e) => e.type === m.Ev.SkillCast && e.a === slot;
/** An arena with a patient husk two metres in front of the hero. */
const duel = (o = {}, foe = {}) => { const w = m.arena(o); const i = m.dummy(w, 0, o.classId === 1 ? 4 : 1.8, foe); return { w, i }; };
const gaps = (log) => log.slice(1).map((e, k) => (e.step - log[k].step) * MS);
/** One press towards the enemy, without walking to him. */
const key = (slot, patch) => m.press(slot, { aimZ: 3, stand: true, ...patch });
/** A key held for some seconds; `each` runs after every step. */
const held = (w, slot, seconds, each) => m.run(w, key(slot, { held: m.bit(slot) }), seconds / DT, each);

/**
 * Longest standstill, ms, in a fight with every weight of blow: basics, cores, chains, ward and ultimate against a hauler
 * and husks, and the boss striking at a hero who cannot die. `clock` is an area with an endless fuse: it stops when the
 * world does. `foe` is the longest stop of the struck hauler's own clock, from his first wound on.
 */
function standstill() {
  let hero = 0;
  let foe = 0;
  const byWeight = {};
  for (const slot of [m.Slot.Basic, m.Slot.Core, m.Slot.Tactical, m.Slot.Ultimate]) {
    const { w, i } = duel({ ai: true }, { type: m.EnemyType.Hauler });
    const e = w.enemies;
    Object.assign(w.debug, { god: true, noCooldown: true });
    const fuse = m.hazardSpec(m.HazardKind.SlamRed, m.HazardShape.Circle, 1, 15, 15, 1);
    const clock = m.spawnHazard(w, Object.assign(fuse, { windup: 1e4 }));
    let t = 0;
    let foeT = 0;
    let state = 0;
    let stop = 0;
    let foeStop = 0;
    let longest = 0;
    held(w, slot, 6, () => {
      w.hero.resource = w.stats.maxResource;
      stop = w.hazards.t[clock] === t ? stop + MS : 0;
      t = w.hazards.t[clock];
      foeStop = e.stateT[i] === foeT && e.state[i] === state && e.hp[i] < e.maxHp[i] ? foeStop + MS : 0;
      foeT = e.stateT[i];
      state = e.state[i];
      longest = Math.max(longest, stop);
      foe = Math.max(foe, foeStop);
    });
    byWeight[slot] = longest;
    hero = Math.max(hero, longest);
  }
  const p = new m.Play({ kind: 'bossrush' });
  p.w.debug.god = true;
  let boss = 0;
  let stop = 0;
  let before = [];
  p.until(() => {
    const { w } = p;
    if (w.boss < 0) return false;
    // During the fight the boss and the hero are never both at rest: both standing still is a frozen world. The place of the
    // hero counts as well, because his clock rests while he walks, and a boss who is struck hard stops for two steps of his own.
    const now = [w.enemies.stateT[w.boss], w.hero.stateT, w.hero.x, w.hero.z];
    stop = now.every((v, k) => v === before[k]) ? stop + MS : 0;
    before = now;
    boss = Math.max(boss, stop);
    return false;
  }, 60);
  return { hero: Math.max(hero, boss), foe, byWeight, boss };
}

/** One damage number on a fake canvas: a frame per 1/240 s with the scale it is drawn at and where its middle is, % of the height. */
function number(amount, big) {
  const dt = 1 / 240;
  const cam = freshCam();
  const text = new m.CombatText();
  const u = H / 100;
  text.resize(u);
  // The first hit sets the average, the second is large only when it stands out from it.
  if (big) text.add(1, 50, 0, 50, amount / 4, 0);
  text.add(0, 0, 1.6, 0, amount, 0);
  const log = [];
  for (let t = 0; t < 1.5; t += dt) {
    const drawn = [];
    const ctx = { globalAlpha: 1, drawImage: (...a) => drawn.push({ x: a[5] + a[7] / 2, y: a[6] + a[8] / 2, size: a[8] }) };
    text.draw({ ctx, dpr: 1, u, touch() {} }, cam, dt);
    if (drawn.length) log.push({ t: t * 1000, size: drawn[0].size, x: (drawn[0].x + drawn.at(-1).x) / 2 / u, y: drawn[0].y / u });
  }
  const settled = log.at(-1).size;
  return { log: log.map((f) => ({ ...f, scale: f.size / settled })), life: log.length * dt * 1000 };
}
const popped = (big) => once(`number ${big}`, () => number(200, big));
function pop(big, [dipFrom, dipTo], restFrom, tolerance) {
  const { log } = popped(big);
  const dip = Math.min(...log.filter((f) => f.t >= dipFrom && f.t <= dipTo).map((f) => f.scale));
  const off = Math.max(...log.filter((f) => f.t >= restFrom).map((f) => Math.abs(f.scale - 1)));
  return {
    value: log[0].scale, note: 'drawn on a recording canvas, size against the settled size',
    must: [[`lowest scale in ${dipFrom}-${dipTo} ms`, 0.85, dip, 0.0999], [`off its size after ${restFrom} ms`, 0, off, tolerance]],
  };
}

Object.assign(RULES, {
  'basic-windup'() {
    const { w } = duel();
    return { value: delay(m.run(w, key(m.Slot.Basic), 30), hitBy), note: 'steps from the key to the hit' };
  },
  'basic-cadence'() {
    const { w } = duel();
    const log = held(w, m.Slot.Basic, 10).filter((e) => e.type === m.Ev.SkillImpact && e.a === m.Slot.Basic);
    return { value: mean(gaps(log)), note: `${log.length} hits in 10 s, Penitent` };
  },
  'basic-finisher'() {
    const { w } = duel();
    for (let k = 0; k < 2; k++) m.run(w, key(m.Slot.Basic), 34);
    const log = m.run(w, key(m.Slot.Basic), 60);
    const t = goal('basic-finisher');
    const cast = log.find(castOf(m.Slot.Basic));
    return { value: cast?.b === 2 ? delay(log, hitBy) : NaN, note: `third press after two finished swings; the target asks for ${t.windup} ms` };
  },
  'core-windup'() {
    const { w } = duel();
    let spent = NaN;
    const log = m.run(w, key(m.Slot.Core), 40, (k) => { if (Number.isNaN(spent) && w.hero.resource < w.stats.maxResource) spent = (k - 1) * MS; });
    const { min, max } = targets.get('core-windup').acceptance;
    return { value: delay(log, hitBy), must: [['resource spent, ms', (min + max) / 2, spent, (max - min) / 2]], note: 'steps from the key to the hit and to the first drop of the resource' };
  },
  'core-cadence'() {
    const { w } = duel();
    const log = held(w, m.Slot.Core, 10, () => { w.hero.resource = w.stats.maxResource; }).filter(castOf(m.Slot.Core));
    return { value: mean(gaps(log)), note: `${log.length} casts in 10 s, resource refilled in every step` };
  },
  'leap-timeline'() {
    const { w } = duel();
    const height = [0];
    let end = NaN;
    const log = m.run(w, key(m.Slot.Ultimate, { moveX: 1 }), 90, (k) => {
      height.push(w.hero.y);
      if (Number.isNaN(end) && w.hero.state !== m.HeroState.Attack) end = (k - 1) * MS;
    });
    const top = Math.max(...height);
    const at = (k) => (k - 1) * MS;
    const t = goal('leap-timeline');
    const { tolerance } = targets.get('leap-timeline');
    return {
      value: delay(log, hitBy), note: 'steps from the key to the first toll; height of the body over the ground anchor; free = a held run key moves the hero again',
      must: [
        ['lift-off, ms', t.liftoff, at(height.findIndex((y) => y > 0)), tolerance], ['top of the rise, ms', t.riseEnd, at(height.findIndex((y) => y > top - 0.005)), tolerance],
        ['dive, ms', t.diveStart, at(height.findLastIndex((y) => y > top - 0.005)), tolerance], ['free again, ms', t.end, end, tolerance],
      ],
    };
  },
  'hitstop-global'() {
    const s = once('standstill', standstill);
    return { value: s.hero, note: `world clock and hero; basic ${round(s.byWeight[0])}, core ${round(s.byWeight[1])}, ultimate ${round(s.byWeight[4])}, boss ${round(s.boss)} ms, which is the step of the blow itself` };
  },
  'hitstop-target': () => ({ value: once('standstill', standstill).foe, note: 'longest stop of the clock of the struck hauler, while the hero and the world go on' }),
  'number-pop': () => pop(true, [80, 170], 240, 0.02),
  'number-pop-small': () => pop(false, [50, 110], 150, 0.03),
  'number-life-small': () => ({ value: popped(false).life, note: 'frames on which it is drawn, 240 per second' }),
  'number-life-large': () => ({ value: popped(true).life, note: 'same' }),
  'number-motion'() {
    const far = [false, true].map((big) => { const l = popped(big).log.filter((f) => f.t >= 240); return Math.max(...l.map((f) => Math.hypot(f.x - l[0].x, f.y - l[0].y))); });
    return { value: Math.max(...far), note: 'middle of the number from 240 ms to its end, small and large' };
  },
  'number-format'() {
    const wrong = Object.entries(goal('number-format')).filter(([n, text]) => m.formatNumber(Number(n)) !== text);
    return { value: wrong.length, min: 0, max: 0, note: wrong.length ? wrong.map(([n]) => `${n}: ${m.formatNumber(Number(n))}`).join(', ') : 'strings that differ, of 5' };
  },
});

/**
 * The bot against the boss in his own arena, with a hero who cannot die: every warning on the ground, every burning patch.
 * Life is taken from the boss so that each phase lasts 45 s.
 */
function bossFight() {
  const out = { warnings: {}, crack: [], patchLife: [], patchSize: [], most: 0, safe: 1 };
  // A hero with a sword stands too close for chains and charges, so the one who keeps his distance fights as well.
  for (const classId of [0, 1]) watchBoss(new m.Play({ kind: 'bossrush', seed: 3, classId }), out);
  return out;
}
function watchBoss(p, out) {
  const { w } = p;
  const { hazards: h, enemies: e } = w;
  const { x: ax, z: az, arenaRadius } = w.level.boss;
  const stage = fakeStage();
  const ground = m.createTelegraphs(stage);
  const soil = stage.layers.fx.getObjectByName('burning ground');
  w.debug.god = true;
  const seen = new Map();
  const patches = new Map();
  const shapeOf = (i) => `${h.x[i]} ${h.z[i]} ${h.yaw[i]} ${h.r[i]} ${h.r2[i]}`;
  let start = NaN;
  p.until(() => w.boss >= 0 && e.state[w.boss] !== m.EnemyState.Cutscene, 30);
  const watch = () => {
    ground.update(w, DT);
    for (let k = 0; k < w.events.count; k++) {
      const { type, a, b } = w.events.items[k];
      // A warning that was called off leaves its row to the next one, which may be a bell or a skill of the hero.
      if (type === m.Ev.HazardSpawn) seen.delete(a);
      if (type === m.Ev.HazardSpawn && h.owner[a] === w.boss) seen.set(a, { since: w.time, shape: shapeOf(a), attack: m.ENEMIES[m.EnemyType.Boss].attacks[e.attack[w.boss]].id });
      else if (type === m.Ev.HazardFire && seen.has(a)) {
        const { since, attack } = seen.get(a);
        if (b === m.HazardKind.FirePatch) out.crack.push(w.time - since);
        else (out.warnings[attack] ??= []).push(w.time - since);
        seen.delete(a);
      }
    }
    for (const [a, s] of seen) {
      const now = shapeOf(a);
      if (now !== s.shape) Object.assign(s, { shape: now, since: w.time });
    }
    // The patches as they are drawn: place, size, and the strength that the fade takes away.
    const { aSpot, aSize, aState } = soil.geometry.attributes;
    for (let k = 0; k < (soil.visible ? soil.count : 0); k++) {
      // Only the fire of enemies has tone 0; frost and embers of the hero share the mesh.
      if (aSpot.getW(k) !== 0) continue;
      const id = `${aSpot.getX(k)} ${aSpot.getY(k)}`;
      if (!patches.has(id)) { patches.set(id, { since: w.time, faded: false }); out.patchSize.push(aSize.getX(k) * 2); }
      const patch = patches.get(id);
      if (!patch.faded && aState.getZ(k) < 1) { patch.faded = true; out.patchLife.push(w.time - patch.since); }
    }
    const burning = [];
    for (let i = 0; i < h.cap; i++) if (h.active[i] && h.kind[i] === m.HazardKind.FirePatch && h.team[i] === 1) burning.push(i);
    if (burning.length > out.most) out.most = burning.length;
    if (burning.length && w.tick % 15 === 0) {
      let free = 0;
      let count = 0;
      for (let x = -arenaRadius; x < arenaRadius; x += 0.5) for (let z = -arenaRadius; z < arenaRadius; z += 0.5) {
        if (Math.hypot(x, z) > arenaRadius) continue;
        count++;
        if (!burning.some((i) => m.pointInHazard(w, i, ax + x, az + z, 0))) free++;
      }
      out.safe = Math.min(out.safe, free / count);
    }
  };
  for (const share of [0.9, 0.6, 0.3]) {
    start = w.time;
    p.until(() => {
      if (w.boss >= 0) e.hp[w.boss] = e.maxHp[w.boss] * share;
      return w.time - start > 45;
    }, 60, watch);
  }
  ground.dispose();
}

const eliteRings = () => once('elite rings', () => [m.EnemyType.Votary, m.EnemyType.Hauler, m.EnemyType.Oathbound].map(eliteRing));

/** What every affix that marks the ground does to a hero who stands still: warning time, size and distance of each area. */
function eliteGround() {
  const out = {};
  for (const name of ['Frozen', 'Explosive', 'Plagued', 'Stormcaller']) {
    const w = m.arena({ ai: true, seed: 5 });
    w.debug.god = true;
    m.dummy(w, 0, 7, { type: m.EnemyType.Votary, tier: m.Tier.Elite, affix: m.Affix[name] });
    const log = m.run(w, m.input(), 16 / DT).filter((e) => e.b !== m.HazardKind.MortarRed);
    out[name] = log.filter((e) => e.type === m.Ev.HazardSpawn).flatMap((e) => {
      const fire = log.find((f) => f.type === m.Ev.HazardFire && f.a === e.a && f.step > e.step);
      return fire ? [{ seconds: (fire.step - e.step) * DT, size: fire.v * 2, under: Math.hypot(e.x, e.z) < 0.5 }] : [];
    });
  }
  return out;
}
const elites = () => once('elites', eliteGround);
/** An elite of one kind whom the hero does not leave: its ring to the eruption and to the wound, s, and how far it lies from the feet and its diameter, m. */
function eliteRing(type) {
  const w = m.arena({ ai: true });
  const e = w.enemies;
  const i = m.dummy(w, 0, 1.8, { type, tier: m.Tier.Elite });
  const { attacks } = m.ENEMIES[type];
  const inp = m.input();
  const out = { name: m.ENEMIES[type].id, eruption: NaN, wound: NaN, off: 0, size: NaN };
  let born = NaN;
  for (let k = 0; k < 10 / DT && Number.isNaN(out.eruption); k++) {
    attacks.forEach((a, n) => { if (a.id !== 'ring') e.attackCds[(i * e.attackCds.length) / e.cap + n] = 9; });
    const [dx, dz] = [e.x[i] - w.hero.x, e.z[i] - w.hero.z];
    const near = Math.hypot(dx, dz) < 1.8;
    Object.assign(inp, { stand: near, moveX: near ? 0 : dx, moveZ: near ? 0 : dz });
    for (const ev of m.run(w, inp, 1)) {
      const ring = ev.b === m.HazardKind.RingRed;
      if (ev.type === m.Ev.HazardSpawn && ring) { born = k; out.size = ev.w * 2; }
      if (ev.type === m.Ev.HazardFire && ring) out.eruption = (k - born) * DT;
      if (ev.type === m.Ev.HeroHit) out.wound = (k - born) * DT;
    }
    for (let h = 0; h < w.hazards.cap; h++) if (w.hazards.active[h] && w.hazards.kind[h] === m.HazardKind.RingRed) out.off = Math.max(out.off, Math.hypot(w.hazards.x[h] - e.x[i], w.hazards.z[h] - e.z[i]));
  }
  return out;
}

/** Kills a husk with each swing of the combo and follows the body: seconds until it lies still, and until it is gone. */
function deaths() {
  const out = [];
  for (let swing = 0; swing < 3; swing++) {
    const { w, i } = duel();
    const e = w.enemies;
    for (let k = 0; k < swing; k++) m.run(w, key(m.Slot.Basic), 34);
    e.hp[i] = 1;
    let died = NaN;
    let still = NaN;
    let gone = NaN;
    let thrown = false;
    m.run(w, key(m.Slot.Basic), 20 / DT, (k) => {
      if (e.life[i] === m.Life.Dying && Number.isNaN(died)) died = k;
      if (Number.isNaN(died) || !Number.isNaN(gone)) return;
      if (e.life[i] === m.Life.Free) { gone = (k - died) * DT; return; }
      if (e.y[i] > 0.05) thrown = true;
      const speed = Math.hypot(e.x[i] - e.px[i], e.z[i] - e.pz[i]) / DT;
      if (speed >= 0.1) still = NaN;
      else if (Number.isNaN(still) && k > died) still = (k - died) * MS;
    });
    out.push({ still, gone, thrown });
  }
  return out;
}

Object.assign(RULES, {
  'telegraph-boss'() {
    const { warnings, crack } = once('boss fight', bossFight);
    const least = Object.entries(warnings).map(([id, l]) => [id, Math.min(...l)]);
    return {
      value: worst('telegraph-boss', least.map(([, t]) => t)),
      note: `last change of the shape to the blow, all phases: ${least.map(([id, t]) => `${id} ${round(t)}`).join(', ')} s. The crack a slam leaves burns after ${round(Math.min(...crack))} s, inside the circle that warned of the slam`,
    };
  },
  'fire-patch-life'() {
    const { patchLife } = once('boss fight', bossFight);
    return { value: worst('fire-patch-life', patchLife), note: `${patchLife.length} cracks as the telegraph view draws them, until their strength drops` };
  },
  'fire-patch-size'() {
    const { patchSize, most, safe } = once('boss fight', bossFight);
    return {
      value: worst('fire-patch-size', patchSize), note: `drawn diameter; at most ${most} at once, at least ${Math.round(safe * 100)} % of the arena free`,
      must: [['patches beyond three', 0, Math.max(0, most - 3), 0], ['share of the arena missing to 55 %', 0, Math.max(0, 0.55 - safe), 0]],
    };
  },
  'telegraph-elite-bomb'() {
    const w = m.arena();
    const i = m.dummy(w, 0, 6, { tier: m.Tier.Elite, affix: m.Affix.Explosive });
    m.damageEnemy(w, i, 1e9, 0, 0, 0, 1, 0);
    const log = m.run(w, m.input(), 4 / DT);
    const at = (type) => log.find((e) => e.type === type && e.b === m.HazardKind.VolatileOrb)?.step ?? NaN;
    return { value: (at(m.Ev.HazardFire) - at(m.Ev.HazardSpawn)) * DT, note: 'elite with the Volatile affix killed 6 m away' };
  },
  'telegraph-circle-size'() {
    const sizes = [...Object.entries(elites()).map(([name, l]) => [name, Math.max(...l.map((a) => a.size))]), ...eliteRings().map((r) => [`${r.name}'s ring`, r.size])];
    return { value: worst('telegraph-circle-size', sizes.map(([, d]) => d)), note: `areas of elites: ${sizes.map(([n, d]) => `${n} ${round(d)}`).join(', ')} m` };
  },
  'telegraph-elite-ring'() {
    const rings = eliteRings();
    const { min, max } = targets.get('telegraph-elite-ring').acceptance;
    const mid = (min + max) / 2;
    return {
      value: worst('telegraph-elite-ring', rings.map((r) => r.eruption)),
      must: rings.flatMap((r) => [[`${r.name}: ring to wound, s`, mid, r.wound, (max - min) / 2], [`${r.name}: ring off its feet, m`, 0, r.off, 0.05]]),
      note: `the hero stays beside an elite of each kind; spawn of the ring to the eruption: ${rings.map((r) => `${r.name} ${round(r.eruption)}`).join(', ')} s`,
    };
  },
  'death-fall'() {
    const bodies = once('deaths', deaths).filter((d) => !d.thrown);
    return { value: worst('death-fall', bodies.map((d) => d.still)), note: `husks killed by swing 1 to 3, bodies that leave the ground excluded: ${bodies.map((d) => Math.round(d.still)).join(', ')} ms` };
  },
  'corpse-life': () => ({ value: Math.min(...once('deaths', deaths).map((d) => d.gone)), note: 'death to the free slot, with room in the pool' }),
  'decal-life'() {
    const lives = new Map(once('horde', horde).runs.flatMap((r) => r.decals).map((d) => [`${d.kind} ${round(d.life)}`, d.life]));
    return { value: worst('decal-life', [...lives.values()]), note: `every mark of the horde runs: ${[...lives.keys()].sort().join(', ')} s` };
  },
  'enemy-density'() {
    const { runs } = once('horde', horde);
    const seen = runs.flatMap((r) => r.seen);
    return {
      value: mean(seen), note: `wave mode, fresh heroes, 2 min from the second minute on, 2 seeds per class: ${runs.map((r) => round(mean(r.seen))).join(', ')}; `
        + `${round(mean(seen.filter((n) => n > 0)))} while anything lives, peak ${Math.max(...seen)} (reference ${goal('enemy-density').peak})`,
    };
  },
  'kill-rate'() {
    const { runs } = once('horde', horde);
    const of = (classId) => runs.filter((r) => r.classId === classId).map((r) => r.perMinute);
    return { value: mean(runs.map((r) => r.perMinute)), note: `same runs, rests between the waves included: Penitent ${of(0).join(' and ')}, Rimebinder ${of(1).join(' and ')}, up to wave ${Math.max(...runs.map((r) => r.wave))}` };
  },
});

// ------------------------------------------------------------------------------------------------------------- mechanics

/** A hero who runs, stops, or evades: position after every step. */
function track(w, inp, steps) {
  const log = [{ x: w.hero.x, z: w.hero.z, v: 0 }];
  m.run(w, inp, steps, () => { const a = log.at(-1); log.push({ x: w.hero.x, z: w.hero.z, v: Math.hypot(w.hero.x - a.x, w.hero.z - a.z) / DT }); });
  return log;
}
const runSpeed = () => { const w = m.arena(); return Math.max(...track(w, m.input({ moveX: 1 }), 60).map((s) => s.v)); };
const evade = () => once('evade', () => {
  const log = track(m.arena(), m.press(m.Slot.Evade, { aimX: 5, aimZ: 0 }), 45);
  const moved = log.map((s, k) => [k, s.v]).filter(([, v]) => v > 1e-3).map(([k]) => k);
  return { ms: (moved.at(-1) - moved[0] + 1) * MS, distance: Math.hypot(log.at(-1).x, log.at(-1).z), peak: Math.max(...log.map((s) => s.v)) };
});
/** Seconds between two casts of a held skill against an enemy that never dies. */
function cooldown(slot, classId = 0) {
  const { w } = duel({ classId });
  const casts = held(w, slot, 60, null).filter(castOf(slot));
  return casts.length > 1 ? (casts[1].step - casts[0].step) * DT : NaN;
}
/**
 * Swing with `first`, press `then` some steps after its blow: the step in which `then` starts, counted from the blow.
 * `then` is off its cooldown and paid for. `age` is how long the swing had run by then, without frozen steps.
 */
function chain(first, then, after) {
  const { w } = duel();
  let hit = NaN;
  let start = NaN;
  let age = 0;
  const inp = key(first);
  for (let k = 1; k < 120; k++) {
    const log = m.run(w, inp, 1);
    if (Number.isNaN(hit) && log.some((e) => e.type === m.Ev.SkillImpact && e.a === first)) hit = k;
    if (log.some(castOf(then))) { start = k; break; }
    age = w.hero.stateT;
    w.hero.resource = w.stats.maxResource;
    if (k + 1 === hit + after) inp.pressed = m.bit(then);
  }
  return { at: start - hit, age: age + DT };
}
/** First step after the blow in which `then` may start, and the share of the recovery that has passed by the hero's own clock. */
function cancelPoint(first, then) {
  let at = 1;
  while (at < 60 && chain(first, then, at).at !== at) at++;
  const { windup, active, recover } = m.SKILLS[0][first].steps[0];
  return { at, share: (chain(first, then, at).age - windup - active) / recover };
}
/** Seconds from the wind-up event of an enemy attack to its blow, shot or eruption. */
function windupOf(type, id, distance, tier = m.Tier.Normal) {
  const def = m.ENEMIES[type];
  const attack = def.attacks.findIndex((a) => a.id === id);
  const w = m.arena({ ai: true, seed: 11 });
  w.debug.god = true;
  const e = w.enemies;
  const i = m.dummy(w, 0, distance, { type, tier });
  const { others = def.attacks.map((_, k) => k).filter((k) => k !== attack) } = {};
  const row = e.attackCds.length / e.cap;
  const log = m.run(w, m.input(), 15 / DT, () => { for (const k of others) e.attackCds[i * row + k] = 9; });
  const from = log.find((ev) => ev.type === m.Ev.EnemyAttack && ev.a === i && ev.b === attack);
  const to = from && log.find((ev) => ev.step > from.step && ((ev.type === m.Ev.EnemyImpact && ev.a === i) || ev.type === m.Ev.ProjectileSpawn || ev.type === m.Ev.HazardFire));
  return to ? (to.step - from.step) * MS : NaN;
}
/** Speed of everything that flies during `log` steps, by kind, for one team. */
function flights(w, inp, seconds, team) {
  const p = w.projectiles;
  const speeds = {};
  m.run(w, inp, seconds / DT, () => {
    for (let i = 0; i < p.cap; i++) {
      if (!p.active[i] || p.team[i] !== team) continue;
      const v = Math.hypot(p.x[i] - p.px[i], p.z[i] - p.pz[i]) / DT;
      // The first and the last step of a flight are cut short.
      if (v > 0) (speeds[p.kind[i]] ??= []).push(v);
    }
  });
  return Object.fromEntries(Object.entries(speeds).map(([kind, l]) => [kind, median(l)]));
}
const kindName = (kind) => Object.entries(m.ProjectileKind).find(([, v]) => v === Number(kind))[0];

/** Life share at which the boss changes to each phase while his life falls by 0.05 % per step and nobody touches him. */
function phaseShares() {
  const p = new m.Play({ kind: 'bossrush' });
  const { w } = p;
  const { enemies: e } = w;
  w.debug.god = true;
  p.until(() => w.boss >= 0 && e.state[w.boss] === m.EnemyState.Chase, 30);
  const { boss } = w;
  const { length: phases } = m.BOSS.phases;
  const out = [];
  for (let life = 0.7, k = 0; out.length < phases - 1 && k < 60 / DT; k++) {
    // The change itself holds the fight for a moment; life falls on when he walks again.
    if (e.state[boss] !== m.EnemyState.Cutscene) life -= 0.0005;
    e.hp[boss] = e.maxHp[boss] * life;
    const before = e.phase[boss];
    m.run(w, m.input(), 1);
    if (e.phase[boss] !== before) out.push(life * 100);
  }
  return out;
}

/**
 * The boss fight at the end of the campaign, played by both classes with several seeds. One seed says little: with the
 * same tuning the fight lasts from 70 to 145 s, by what the hero has found on the way, and any change anywhere in the
 * game deals these cards anew. So the median of a class is judged. `full`: seconds until the stagger bar is first full.
 */
function campaign() {
  return [0, 1].map((classId) => {
    const runs = [1, 2, 3, 4, 5, 6, 7].map((seed) => {
      const p = new m.Play({ kind: 'campaign', classId, seed });
      const { w } = p;
      let full = Infinity;
      let seconds = 0;
      const won = p.until(() => w.director.encounter === m.Encounter.Fallen, 600, () => {
        if (w.boss < 0 || w.enemies.state[w.boss] === m.EnemyState.Cutscene) return;
        seconds += DT;
        for (let k = 0; k < w.events.count; k++) if (w.events.items[k].type === m.Ev.BossStagger) full = Math.min(full, seconds);
      });
      return { seconds: won ? seconds : NaN, full, level: p.profile.level };
    });
    const all = runs.map((r) => r.seconds);
    return { seconds: all.every(Number.isFinite) ? median(all) : NaN, from: Math.min(...all), to: Math.max(...all), full: median(runs.map((r) => r.full)), level: median(runs.map((r) => r.level)) };
  });
}

Object.assign(RULES, {
  'run-speed'() {
    const s = show(m.arena(), { inp: m.input({ moveX: 1 }), fps: 60 });
    s.play(1);
    const { x } = s.actors.hero;
    const before = project(s.cam, x, 0, 0).x;
    s.play(0.25);
    const px = (before - project(s.cam, x, 0, 0).x) / 0.25;
    s.dispose();
    return { value: px, note: `ground under the feet moving across the screen; ${round(runSpeed())} m/s, the target names ${goal('run-speed')}` };
  },
  'run-start-stop'() {
    const w = m.arena();
    const top = runSpeed();
    const start = track(w, m.input({ moveX: 1 }), 40).findIndex((s) => s.v >= top * 0.95);
    const stop = track(w, m.input(), 40).findIndex((s, k) => k > 0 && s.v <= top * 0.05);
    return { value: (start - 1) * MS, must: [['stop, ms', 75, (stop - 1) * MS, 42]], note: `from the step that reads the key; standing still again after ${round((stop - 1) * MS)} ms` };
  },
  'evade-time': () => ({ value: evade().ms, note: 'steps in which the hero moves, from rest' }),
  'evade-distance': () => ({ value: evade().distance, note: 'free ground, from rest' }),
  'evade-speed-ratio': () => ({ value: evade().peak / runSpeed(), note: `fastest step ${round(evade().peak)} m/s against ${round(runSpeed())} m/s` }),
  'evade-iframes'() {
    let k = 1;
    for (; k < 40; k++) {
      const w = m.arena();
      m.run(w, m.press(m.Slot.Evade), k);
      const { hp } = w.hero;
      m.damageHero(w, 10, -1, 0);
      if (w.hero.hp < hp) break;
    }
    return { value: (k - 1) * MS, note: 'a blow per age of the evade, one step apart: age of the first that takes life' };
  },
  'evade-charges'() {
    const w = m.arena();
    const slot = m.Slot.Evade;
    const { charges, chargesMax } = w.hero;
    const base = chargesMax[slot];
    m.run(w, m.press(slot), 1);
    let steps = 1;
    while (charges[slot] < base && steps < 1200) { m.run(w, m.input(), 1); steps++; }
    const veteran = { ...m.createProfile(), level: 50 };
    for (const id of ['basic', 'bleedEdge', 'swiftRite', 'scarTissue', 'core', 'core', 'kindling', 'evade', 'extraCharge']) m.allocateSkill(veteran, id);
    const stats = m.createStats();
    m.computeStats(veteran, stats);
    const more = m.arena({ stats }).hero.chargesMax[slot];
    const t = goal('evade-charges');
    return { value: (steps - 1) * DT, also: [['charges', t.charges, base, 0], ['charges with the upgrade', t.maxCharges, more, 0]], note: 'one charge used, steps until it is back' };
  },
  'skill-chain-cancel'() {
    const { Basic, Core, Tactical } = m.Slot;
    const basic = cancelPoint(Basic, Core);
    const core = cancelPoint(Core, Tactical);
    const early = chain(Basic, Core, basic.at - 1).at;
    return {
      value: worst2(0.5, [basic.share, core.share]), min: 0.4, max: 0.6,
      must: [['steps until a press one tick early starts', basic.at, early, 0]],
      note: `first step that branches: basic ${basic.at} steps after the hit (${round(basic.share)} of the recovery), core ${core.at} (${round(core.share)}). The game buffers every press, so one tick early starts at the point itself, not before`,
    };
  },
  'input-buffer'() {
    const { Basic, Core } = m.Slot;
    const { at } = cancelPoint(Basic, Core);
    let early = 0;
    while (early < 40 && chain(Basic, Core, at - early - 1).at === at) early++;
    return { value: early * MS, note: 'core pressed ever earlier during a basic swing: longest lead that still starts at the cancel point' };
  },
  'resource-economy'() {
    const { w } = duel();
    const casts = held(w, m.Slot.Core, 6).filter(castOf(m.Slot.Core)).length;
    const max = w.stats.maxResource;
    const swing = duel().w;
    swing.hero.resource = 0;
    const gains = [];
    let before = 0;
    held(swing, m.Slot.Basic, 1.7, () => { if (swing.hero.resource > before) gains.push(((swing.hero.resource - before) / max) * 100); before = swing.hero.resource; });
    const t = goal('resource-economy');
    return {
      value: casts, note: 'core held from a full globe until it is refused; gains per hit of the first combo',
      also: [['corePct', t.corePct, 100 / casts, 5], ['basicPct', t.basicPct, gains[0], 5], ['finisherPct', t.finisherPct, gains[2], 5]],
    };
  },
  'tactical-skill'() {
    const { w, i } = duel();
    const log = m.run(w, key(m.Slot.Tactical), 40);
    const t = goal('tactical-skill');
    const stun = w.enemies.stun[i] + (40 - (log.find(hitBy)?.step ?? NaN)) * DT;
    return {
      value: cooldown(m.Slot.Tactical), note: `Penitent, cast to cast; Rimebinder ${round(cooldown(m.Slot.Tactical, 1))} s`,
      also: [['stun, s', t.stun, stun, t.stun * 0.1], ['windup, s', t.windup, delay(log, hitBy) / 1000, t.windup * 0.1]],
    };
  },
  'ultimate-cooldown': () => ({ value: cooldown(m.Slot.Ultimate), note: `Penitent, cast to cast; Rimebinder ${round(cooldown(m.Slot.Ultimate, 1))} s` }),
  'potion'() {
    const w = m.arena();
    const { maxHp } = w.stats;
    w.hero.hp = maxHp * 0.3;
    const charges = w.hero.charges[m.Slot.Potion];
    m.run(w, m.press(m.Slot.Potion), 3 / DT);
    return { value: (w.hero.hp / maxHp - 0.3) * 100, also: [['charges', goal('potion').charges, charges, 0]], note: 'life 3 s after the press, no regeneration' };
  },
  'enemy-windups'() {
    const t = goal('enemy-windups');
    const E = m.EnemyType;
    const cases = [
      ['husk', E.Husk, 'claw', 2], ['votaryBolt', E.Votary, 'bolt', 7], ['oathboundStab', E.Oathbound, 'stab', 1.5], ['oathboundThrow', E.Oathbound, 'spear', 6],
      ['haulerSlam', E.Hauler, 'slam', 2.5], ['elite', E.Hauler, 'ring', 2.2, m.Tier.Elite],
    ].map(([name, ...a]) => [name, t[name], windupOf(...a), t[name] * 0.1 + MS]);
    return {
      value: cases.filter(([, want, got, by]) => !(Math.abs(got - want) <= by)).length, min: 0, max: 0, also: cases,
      note: 'attacks off by more than 10 % and one step, of 6; wind-up event to blow, shot or eruption; the elite is a hauler with his ring',
    };
  },
  'projectile-speed-enemy'() {
    const out = {};
    for (const [type, attack] of [[m.EnemyType.Votary, 'bolt'], [m.EnemyType.Oathbound, 'spear']]) {
      const w = m.arena({ ai: true });
      w.debug.god = true;
      m.dummy(w, 0, 8, { type });
      Object.assign(out, flights(w, m.input(), 8, 1));
      if (!Object.keys(out).length) throw new Error(`nobody shot a ${attack}`);
    }
    return { value: worst('projectile-speed-enemy', Object.values(out)), note: `in flight: ${Object.entries(out).map(([k, v]) => `${kindName(k)} ${round(v)}`).join(', ')} m/s` };
  },
  'projectile-speed-hero'() {
    const { w } = duel({ classId: 1 });
    const out = flights(w, key(m.Slot.Basic, { held: m.bit(m.Slot.Basic) }), 3, 0);
    const orb = flights(duel({ classId: 1 }).w, key(m.Slot.Core), 2, 0);
    return { value: Math.min(...Object.values(out)), note: `in flight: ${Object.entries(out).map(([k, v]) => `${kindName(k)} ${round(v)}`).join(', ')} m/s; left out as a deliberate slow orb: ${round(Object.values(orb)[0])} m/s` };
  },
  'boss-phases'() {
    const got = once('phases', phaseShares);
    const want = goal('boss-phases').slice(1);
    // Life falls by 0.05 % per step, so the first step at or below a mark lies at most that far under it.
    const off = want.map((mark, k) => (got[k] > mark ? got[k] - mark : Math.max(0, mark - got[k] - 0.05)));
    return { value: got.length < want.length ? NaN : Math.max(...off), min: 0, max: 0.001, note: `distance to the marks in %; life at the change ${got.map((v) => v.toFixed(2)).join(' and ')} %, lowered by 0.05 % per step` };
  },
  'boss-stagger'() {
    const p = new m.Play({ kind: 'bossrush' });
    const { w } = p;
    const { enemies: e } = w;
    w.debug.god = true;
    p.until(() => w.boss >= 0 && e.state[w.boss] === m.EnemyState.Chase, 30);
    const { boss } = w;
    let from = NaN;
    e.stagger[boss] = 0.999;
    e.hp[boss] = e.maxHp[boss];
    p.until(() => !Number.isNaN(from), 20, () => { for (let k = 0; k < w.events.count; k++) if (w.events.items[k].type === m.Ev.BossStagger) from = w.time; });
    p.until(() => { e.hp[boss] = e.maxHp[boss]; return e.state[boss] !== m.EnemyState.Stun; }, 20);
    return { value: w.time - from, note: `event to the end of the stun. The target also names ${goal('boss-stagger').fillSeconds} s to fill the bar, without a tolerance: in the campaign fight of the bot it is full after ${once('campaign', campaign).map((r) => Math.round(r.full)).join(' and ')} s (median of 7 seeds per class)` };
  },
  'boss-solo-duration'() {
    const runs = once('campaign', campaign);
    const of = ({ seconds, from, to }) => `${Math.round(seconds)} s (${Math.round(from)} to ${Math.round(to)})`;
    return { value: worst('boss-solo-duration', runs.map((r) => r.seconds)), note: `end of the campaign, reached at level ${runs.map((r) => r.level).join(' and ')}, median of 7 seeds: Penitent ${of(runs[0])}, Rimebinder ${of(runs[1])}` };
  },
});

// ------------------------------------------------------------------------------------------------------------------ loot

/** Launch times, s, and landing distances, m, of what one enemy of `tier` drops in the open. */
function shower(tier, seed) {
  const w = m.arena({ seed });
  m.dropLoot(w, 0, -8, tier, 0);
  const first = w.events.items.slice(0, w.events.count).filter((e) => e.type === m.Ev.LootDrop).map((e) => ({ ...e, step: 0 }));
  w.events.clear();
  const log = [...first, ...m.run(w, m.input(), 2.5 / DT).filter((e) => e.type === m.Ev.LootDrop)];
  return { gaps: log.slice(1).map((e, k) => (e.step - log[k].step) * MS), far: log.map((e) => Math.hypot(e.x, e.z + 8)) };
}
const showers = () => once('showers', () => Object.fromEntries(['Normal', 'Champion', 'Elite', 'Boss'].map((tier) => [tier, Array.from({ length: 30 }, (_, seed) => shower(m.Tier[tier], seed + 1))])));

/** One legendary on the ground, drawn at 240 frames per second: when it lands, and the width of its beam over time. */
const beam = () => once('beam', () => {
  const w = m.arena();
  const stage = fakeStage();
  stage.cam.snap(0, 0);
  const view = new m.LootView(stage);
  const { geometry } = stage.layers.fx.getObjectByName('loot beams');
  const i = m.dropItem(w, 0, -4, m.generateItem(w.rng, 10, m.Rarity.Legendary, undefined, 0, 0));
  const log = [];
  let landed = NaN;
  for (let k = 0; k < 90; k++) {
    m.stepWorld(w, m.input(), DT);
    w.events.clear();
    if (Number.isNaN(landed) && w.loot.t[i] >= w.loot.arc[i]) landed = (k + 1) * DT;
    for (let alpha = 0.25; alpha <= 1; alpha += 0.25) {
      view.sync(w, alpha, DT / 4, 0, 0);
      if (geometry.instanceCount) log.push({ t: (k + alpha) * DT, width: geometry.attributes.iB.getW(0) });
    }
  }
  view.dispose();
  return { landed, from: log[0]?.t ?? NaN, log };
});

/** Greatest distance, in steps of 5 cm, at which something on the ground still reaches the hero. */
function reach(put, taken) {
  for (let d = 5; d > 0; d -= 0.05) {
    const w = m.arena();
    w.hero.hp = w.stats.maxHp * 0.5;
    const i = put(w);
    w.loot.x[i] = d;
    w.loot.z[i] = 0;
    w.loot.t[i] = 1;
    if (taken(w, i)) return d;
  }
  return NaN;
}
const pulled = (w, i) => { m.run(w, m.input(), 2); return w.loot.magnet[i] === 1 || !w.loot.active[i]; };
/** An item is clicked from afar: how close the hero has come when he takes it. */
function clicked() {
  const w = m.arena();
  const i = m.dropItem(w, 0, 0, m.generateItem(w.rng, 10, m.Rarity.Rare, undefined, 0, 0));
  Object.assign(w.loot, { x: w.loot.x.fill(5, i, i + 1), z: w.loot.z.fill(0, i, i + 1), t: w.loot.t.fill(1, i, i + 1) });
  let before = NaN;
  let at = NaN;
  m.run(w, m.press(m.Slot.Basic, { hoverLoot: i, aimX: 5, aimZ: 0 }), 90, () => { if (!w.loot.active[i] && Number.isNaN(at)) at = before; before = 5 - w.hero.x; });
  return at;
}

Object.assign(RULES, {
  'loot-flight'() {
    const { landed, from } = beam();
    const t = goal('loot-flight');
    return { value: from, also: [['flight, s', t.flight, landed, 0.04], ['settle, s', t.settle, from - landed, 0.04]], note: 'a legendary drop drawn by the real loot view: first frame with a beam' };
  },
  'loot-spacing'() {
    const l = [...showers().Boss, ...showers().Elite].flatMap((s) => s.gaps);
    return { value: mean(l), note: `${l.length} launches from 30 bosses and 30 elites` };
  },
  'loot-distance'() {
    const by = Object.entries(showers()).map(([tier, l]) => [tier, l.flatMap((s) => s.far)]);
    return { value: mean(by.flatMap(([, l]) => l)), note: `30 kills per tier in the open: ${by.map(([tier, l]) => `${tier} ${round(mean(l))}`).join(', ')} m, farthest ${round(Math.max(...by.flatMap(([, l]) => l)))} m` };
  },
  'loot-beam-growth'() {
    const { from, log } = beam();
    const peak = log.reduce((a, b) => (b.width > a.width ? b : a));
    const at400 = log.find((f) => f.t - from >= 0.4 - 1e-6).width;
    const steady = log.findLast((f) => Math.abs(f.width - at400) > 0.02 * at400).t - from;
    const t = goal('loot-beam-growth');
    return { value: at400 / peak.width, also: [['peak, ms', t.peakMs, (peak.t - from) * 1000, 40], ['steady, ms', t.steadyMs, steady * 1000, 40]], note: 'width of the beam as it is drawn' };
  },
  'loot-pickup-range'() {
    const t = goal('loot-pickup-range');
    const drop = (make) => (w) => { make(w); return w.loot.active.indexOf(1); };
    return {
      value: reach(drop((w) => m.dropGold(w, 0, 0, 10)), pulled), note: 'farthest gold, in steps of 5 cm, that starts to fly to a hero who stands still; the item is clicked from 5 m',
      also: [['globe, m', t.globe, reach(drop((w) => m.dropGlobe(w, 0, 0)), pulled), 0.4], ['item, m', t.item, clicked(), 0.4]],
    };
  },
});

// ----------------------------------------------------------------------------------------------------------------- world

const places = () => once('places', () => ({ campaign: m.buildMourngate(), dungeons: [1, 2, 3].map((seed) => m.generateDungeon(seed, 0)) }));
const cellOf = (l, x, z) => Math.floor((z - l.originZ) / m.CELL) * l.w + Math.floor((x - l.originX) / m.CELL);
const moodAt = (l, x, z) => l.zones[l.zone[cellOf(l, x, z)]]?.mood;
/** Distance from each warm fixture of the crypt to the nearest other one. */
function lightGaps(level) {
  const warm = level.lights.filter((f) => f.kind !== 'moonshaft' && f.kind !== 'crystal' && moodAt(level, f.x, f.z) === 'crypt');
  return warm.map((a) => Math.min(...warm.filter((b) => b !== a).map((b) => Math.hypot(a.x - b.x, a.z - b.z))));
}
/** Straight walls of a level, pieces that continue each other joined: direction 0..180 deg and length. */
function straightWalls(level) {
  const rows = new Map();
  for (const p of level.props) {
    const piece = m.KIT[p.piece];
    if (!p.piece.startsWith('wall_') || !piece || piece.size[0] < 2) continue;
    const yaw = p.rotY ?? 0;
    const deg = ((((yaw / DEG) % 180) + 180) % 180);
    const along = p.x * Math.cos(yaw) - p.z * Math.sin(yaw);
    const across = p.x * Math.sin(yaw) + p.z * Math.cos(yaw);
    const sign = Math.round(yaw / DEG) % 360 >= 180 ? -1 : 1;
    const id = `${Math.round(deg)} ${Math.round(across * sign * 2)}`;
    if (!rows.has(id)) rows.set(id, []);
    rows.get(id).push({ deg, from: along * sign - piece.size[0] / 2, to: along * sign + piece.size[0] / 2 });
  }
  const walls = [];
  for (const row of rows.values()) {
    row.sort((a, b) => a.from - b.from);
    let run = null;
    for (const p of row) {
      if (run && p.from - run.to < 0.75) run.to = Math.max(run.to, p.to);
      else walls.push(run = { ...p });
    }
  }
  return walls.map((r) => ({ deg: r.deg, length: r.to - r.from }));
}
/** Largest share of the walls longer than 6 m whose directions fall into one window of 10 deg. */
function sameDirection(level) {
  const long = straightWalls(level).filter((r) => r.length >= 6);
  const near = (a, b) => { const d = Math.abs(a - b) % 180; return Math.min(d, 180 - d); };
  return Math.max(...long.map((a) => long.filter((b) => near(a.deg + 5, b.deg) <= 5).length)) / long.length;
}
const GRID = 0.25;
/** Is the ground at a point of the 25 cm grid solid? Asked of the navigation once per point. */
function solidGrid(nav) {
  const seen = new Map();
  return (ix, iz) => {
    const id = ix * 65536 + iz;
    if (!seen.has(id)) seen.set(id, !m.isOpen(nav, ix * GRID, iz * GRID, 0.05));
    return seen.get(id);
  };
}
/** Diameter of the largest circle without anything solid, its middle within 9 m of the spawn group and in its sight. */
function clearing(nav, solid, group) {
  const cx = Math.round(group.x / GRID);
  const cz = Math.round(group.z / GRID);
  const near = 9 / GRID;
  // No circle above 16 m is needed: the target asks for 9.
  const far = near + 8 / GRID;
  const edge = [];
  for (let x = cx - far; x <= cx + far; x++) for (let z = cz - far; z <= cz + far; z++) {
    if (solid(x, z) && (!solid(x - 1, z) || !solid(x + 1, z) || !solid(x, z - 1) || !solid(x, z + 1))) edge.push(x, z);
  }
  let best = 0;
  for (let x = cx - near; x <= cx + near; x += 2) for (let z = cz - near; z <= cz + near; z += 2) {
    if (Math.hypot(x - cx, z - cz) > near || solid(x, z)) continue;
    let r = (8 / GRID) ** 2;
    for (let k = 0; k < edge.length && r > best; k += 2) r = Math.min(r, (edge[k] - x) ** 2 + (edge[k + 1] - z) ** 2);
    if (r > best && m.lineOfSight(nav, group.x, group.z, x * GRID, z * GRID)) best = r;
  }
  return Math.sqrt(best) * GRID * 2;
}

/** The fade of a real wall piece while the hero walks behind it, 240 frames per second. */
function wallFade() {
  const level = places().campaign;
  const stage = fakeStage();
  const view = m.createLevelView(stage, level, standIns());
  const world = { level, nav: m.createNav(level), breakables: { count: level.breakables.length, alive: new Uint8Array(m.CAP.breakables).fill(1) }, director: { chest: { state: 0, x: 0, z: 0 } } };
  const wall = level.props.find((p) => p.piece === 'wall_4' && (p.rotY ?? 0) === 0);
  const stand = (z) => { m.U.hero.value.set(wall.x, 0, z); stage.cam.snap(wall.x, z); stage.cam.camera.updateMatrixWorld(true); };
  const hidden = () => {
    let most = 0;
    stage.layers.props.traverse((o) => {
      if (!o.isMesh || !o.visible || !o.name.endsWith(':occluder')) return;
      const { iA, iC } = o.geometry.attributes;
      for (let k = 0; k < o.geometry.instanceCount; k++) if (Math.hypot(iA.getX(k) - wall.x, iA.getZ(k) - wall.z) < 0.05) most = Math.max(most, iC.getZ(k));
    });
    return most;
  };
  stand(wall.z + 6);
  for (let k = 0; k < 60; k++) view.update(world, DT);
  const before = hidden();
  stand(wall.z - 1.5);
  let t = 0;
  while (hidden() < 0.95 && t < 2) { view.update(world, 1 / 240); t += 1 / 240; }
  view.dispose();
  return before === 0 ? t : NaN;
}

/** Height of a body in its rest pose: the file if there is one, else the stand-in that the game draws. */
function bodyHeight(id) {
  const file = join(m.ASSETS_DIR, 'characters', id, `${id}.glb`);
  if (existsSync(file)) {
    const box = m.measureBounds(m.readGlb(readFileSync(file)));
    return { height: box.max.y - box.min.y, file: true };
  }
  const box = new m.three.Box3();
  const { root, meshes } = m.buildStandIn(id);
  root.updateMatrixWorld(true);
  for (const mesh of meshes) { mesh.geometry.computeBoundingBox(); box.union(mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld)); }
  return { height: box.max.y - box.min.y, file: false };
}

/** The bot against a pack of twelve husks: bodies on screen three seconds after the last one fell. */
function packFight() {
  const w = m.arena({ ai: true, seed: 4 });
  w.debug.god = true;
  const s = show(w);
  const bot = m.createBot();
  for (let k = 0; k < 12; k++) m.spawnEnemy(w, m.EnemyType.Husk, Math.sin(k * 2.4) * (2 + k * 0.3), -7 + Math.cos(k * 2.4) * (2 + k * 0.3), m.Tier.Normal, 0, -1, false);
  const inp = m.input();
  let quiet = 0;
  let seconds = 0;
  for (let k = 0; k < 90 / DT && quiet < 3 / DT; k++) {
    if (w.enemies.alive > 0) { bot(w, inp); seconds += DT; } else quiet++;
    m.stepWorld(w, w.enemies.alive > 0 ? inp : m.input(), DT);
    s.look(DT);
    w.events.clear();
  }
  const n = w.enemies.alive === 0 ? inView(s, m.Life.Dying) : NaN;
  s.dispose();
  return { n, seconds };
}

const standIns = () => once('kit', () => m.createKit(new Map()));
/** Size of a kit piece as the game shows it: from the kit file when it is there, else the stand-in. x, y, z in metres. */
function pieceSize(id) {
  const glb = once(`kit file ${m.KIT[id].file}`, () => {
    const file = join(m.ASSETS_DIR, 'env', `${m.KIT[id].file}.glb`);
    return existsSync(file) ? m.readGlb(readFileSync(file)) : null;
  });
  const node = glb?.json.nodes.findIndex((n) => n.name === id) ?? -1;
  const { min, max } = node >= 0 ? m.measureBounds(glb, node) : standIns().get(id);
  return { size: [max.x - min.x, max.y - min.y, max.z - min.z], from: node >= 0 ? 'file' : 'stand-in', glb, node };
}
/** Triangles of a piece, 9 numbers each, in piece space. */
function pieceTriangles(id) {
  const { glb, node } = pieceSize(id);
  const out = [];
  const add = (count, corner, at) => { for (let k = 0; k < count; k++) out.push(...at(corner(k))); };
  if (node < 0) {
    for (const { geometry } of standIns().get(id).parts) {
      const { index, attributes: { position: p } } = geometry;
      add(index?.count ?? p.count, (k) => (index ? index.getX(k) : k), (i) => [p.getX(i), p.getY(i), p.getZ(i)]);
    }
    return out;
  }
  const { json } = glb;
  const world = m.worldMatrices(json);
  const home = world[node].clone().invert();
  const v = new m.three.Vector3();
  const visit = (at) => {
    const n = json.nodes[at];
    for (const { attributes, indices } of n.mesh === undefined ? [] : json.meshes[n.mesh].primitives) {
      const p = m.readAccessor(glb, attributes.POSITION);
      const index = indices === undefined ? null : m.readAccessor(glb, indices);
      add(index?.length ?? p.length / 3, (k) => (index ? index[k] : k), (i) => v.fromArray(p, i * 3).applyMatrix4(world[at]).applyMatrix4(home).toArray());
    }
    n.children?.forEach(visit);
  };
  visit(node);
  return out;
}
/** Side of a whole stone in a floor module: every stone is a piece of the mesh that hangs together, and many are cut or broken. */
function stoneSize(id, turned) {
  const corners = pieceTriangles(id);
  const count = corners.length / 3;
  const group = Array.from({ length: count }, (_, i) => i);
  const root = (i) => { while (group[i] !== i) i = group[i] = group[group[i]]; return i; };
  const tie = (a, b) => { group[root(a)] = root(b); };
  const at = new Map();
  for (let i = 0; i < count; i++) {
    const place = `${Math.round(corners[i * 3] * 4000)} ${Math.round(corners[i * 3 + 1] * 4000)} ${Math.round(corners[i * 3 + 2] * 4000)}`;
    if (at.has(place)) tie(i, at.get(place)); else at.set(place, i);
    if (i % 3) tie(i, i - 1);
  }
  const stones = new Map();
  for (let i = 0; i < count; i++) {
    const [x, , z] = corners.slice(i * 3, i * 3 + 3);
    const [u, v] = turned ? [(x + z) * Math.SQRT1_2, (x - z) * Math.SQRT1_2] : [x, z];
    const stone = root(i);
    const b = stones.get(stone) ?? stones.set(stone, [u, u, v, v]).get(stone);
    b[0] = Math.min(b[0], u); b[1] = Math.max(b[1], u); b[2] = Math.min(b[2], v); b[3] = Math.max(b[3], v);
  }
  const square = [...stones.values()].map((b) => [b[1] - b[0], b[3] - b[2]]).filter(([a, b]) => a > 0.15 && a < 1.5 && Math.abs(a - b) < 0.12 * a);
  return square.length ? quantile(square.map(([a, b]) => (a + b) / 2), 0.9) : NaN;
}
/** The floors of the crypt: which stone sizes a screen shows at every spawn group and station, and which rooms have a rug. */
function cryptFloors() {
  const { campaign: level } = places();
  const stage = fakeStage();
  const view = m.createLevelView(stage, level, standIns());
  const laid = [];
  for (const layer of Object.values(stage.layers)) layer.traverse((o) => {
    const kind = /floor_(tile|slab|border|medallion|tomb)/.exec(o.name)?.[1];
    if (!kind || !o.isMesh) return;
    const { iA } = o.geometry.attributes;
    for (let k = 0; k < o.geometry.instanceCount; k++) laid.push({ scale: kind === 'tomb' ? 'medallion' : kind, x: iA.getX(k), z: iA.getZ(k) });
  });
  view.dispose();
  const nav = m.createNav(level);
  const spots = [...level.spawns.map((g) => [g.id, g.x, g.z]), ...level.stations.map((o) => [o.kind, o.x, o.z])].filter(([, x, z]) => moodAt(level, x, z) === 'crypt');
  const rugs = level.props.filter((p) => p.piece.startsWith('rug'));
  // A station has a tall body of its own, and nobody sees out of it: look from where the hero stands next to it.
  const eye = { x: 0, z: 0 };
  return spots.map(([name, x, z]) => {
    if (!m.nearestOpen(nav, x, z, m.HERO.radius, eye)) throw new Error(`no free ground at ${name}`);
    stage.cam.snap(x, z);
    stage.cam.camera.updateMatrixWorld(true);
    const seen = laid.filter((f) => { const p = project(stage.cam, f.x, 0, f.z); return p.x > 0 && p.x < W && p.y > 0 && p.y < H; });
    return { name, scales: new Set(seen.map((f) => f.scale)).size, rug: rugs.some((r) => Math.hypot(r.x - x, r.z - z) < 12 && m.lineOfSight(nav, eye.x, eye.z, r.x, r.z)) };
  });
}

Object.assign(RULES, {
  'world-floor-scales'() {
    const spots = cryptFloors();
    const t = goal('world-floor-scales');
    const side = (id, axis) => pieceSize(id).size[axis];
    const bare = spots.filter((o) => !o.rug).map((o) => o.name);
    const sizes = [
      ['tile', t.tile, stoneSize('floor_tile_a', false)], ['slab', t.slab, stoneSize('floor_slab_a', true)], ['border', t.border, side('floor_border', 2)], ['medallion', t.medallion, side('floor_medallion', 0)],
      ['tomb width', t.tomb[0], side('floor_tomb', 0)], ['tomb length', t.tomb[1], side('floor_tomb', 2)], ['round rug', t.rug, side('rug_round', 0)], ['runner', t.runner, side('rug_runner', 0)],
    ];
    return {
      value: Math.min(...spots.map((o) => o.scales)), min: 3, max: 4, must: [['spots in a crypt room without a rug', 0, bare.length, 0]], also: sizes.map(([name, want, v]) => [name, want, v, want * 0.1]),
      note: `judged on the level itself: fewest of the four stone sizes on one screen, at ${spots.length} spawn groups and stations of the crypt; no rug in sight within 12 m: ${bare.join(', ') || 'none'}. Floors are drawn from the ${pieceSize('floor_tile_a').from}, rugs from the ${pieceSize('rug_round').from}`,
    };
  },
  'world-portal'() {
    const { size: [width, height], from } = pieceSize('portal_frame');
    return { value: height, also: [['width', goal('world-portal').width, width, 0.3]], note: `the arch of every exit, ${from}; the vfx preset "portal" of 2.9 x 3.9 m is never played by the game` };
  },
  'world-occluder-fade': () => ({ value: wallFade(), note: 'a 4 m wall of the campaign in the real level view: the hero steps behind it, until 5 % are left; the lowest metre stays' }),
  'world-light-spacing'() {
    const gaps = lightGaps(places().campaign);
    return { value: median(gaps), note: `campaign, ${gaps.length} braziers, torches and candle groups of its crypt rooms; generated dungeons ${places().dungeons.map((l) => round(median(lightGaps(l)))).join(', ')} m` };
  },
  'world-wall-variety'() {
    const { campaign: level, dungeons } = places();
    return { value: sameDirection(level), note: `campaign, straight walls of 6 m and more, ${straightWalls(level).filter((r) => r.length >= 6).length} of them; generated dungeons ${dungeons.map((l) => round(sameDirection(l))).join(', ')}` };
  },
  'world-enemy-heights'() {
    const t = goal('world-enemy-heights');
    const ids = ['husk', 'votary', 'oathbound', 'hauler'];
    const h = Object.fromEntries(ids.map((id) => [id, bodyHeight(id)]));
    const { campaign: level } = places();
    const elites = level.spawns.flatMap((g) => g.members).filter((o) => o.tier === m.Tier.Elite).map((o) => h[m.ENEMY_ASSET[o.type]].height * m.bodyScale(o.type, o.tier));
    return {
      value: h.husk.height / 2.05, note: `husk ${round(h.husk.height)} m; bounding boxes with hoods and candles; from files: ${ids.filter((id) => h[id].file).join(', ')}, stand-ins: ${ids.filter((id) => !h[id].file).join(', ') || 'none'}; elites of the campaign ${[...new Set(elites.map(round))].join(', ')} m`,
      also: [...ids.map((id) => [id, t[id], h[id].height, t[id] * 0.05]), ['elite', t.elite, mean(elites), t.elite * 0.05]],
    };
  },
  'world-arena'() {
    const { campaign: level } = places();
    const nav = m.createNav(level);
    const { x, z } = level.boss;
    const r = m.HERO.radius;
    const free = EIGHT.concat(EIGHT.map((d) => ({ x: d.x * Math.cos(0.4) - d.z * Math.sin(0.4), z: d.x * Math.sin(0.4) + d.z * Math.cos(0.4) }))).map((d) => {
      let far = 0;
      while (far < 40 && m.isOpen(nav, x + d.x * far, z + d.z * far, r)) far += 0.05;
      return far + r;
    });
    return { value: 2 * median(free), note: `campaign, free ground from the middle in 16 directions, up to the edge of the hero's body; ${round(2 * Math.min(...free))} to ${round(2 * Math.max(...free))} m` };
  },
  'world-fight-space'() {
    const { campaign, dungeons } = places();
    const rooms = [campaign, ...dungeons].flatMap((level, k) => {
      const nav = m.createNav(level);
      const solid = solidGrid(nav);
      return level.spawns.map((g) => ({ name: `${k ? `dungeon ${k}` : 'campaign'} ${g.id}`, size: clearing(nav, solid, g) }));
    }).sort((a, b) => a.size - b.size);
    return { value: rooms[0].size, note: `around every spawn group, props included; smallest: ${rooms.slice(0, 4).map((r) => `${r.name} ${round(r.size)}`).join(', ')} m` };
  },
  'world-corpses'() {
    const { n, seconds } = once('pack', packFight);
    return { value: n, note: `12 husks, killed by the bot in ${round(seconds)} s` };
  },
});

// ----------------------------------------------------------------------------------------------------- budgets and files

/** The load of the stress scene without a picture: 40 enemies, 20 missiles, 20 burning areas around the bot. ms per step. */
function stepTimes() {
  const w = m.createWorld({ ...places().campaign, spawns: [], boss: null }, Object.assign(m.createStats(), { maxHp: 1e6, damageMin: 12, damageMax: 18, critChance: 0.2 }), 11);
  m.resetHero(w);
  w.debug.god = true;
  const bot = m.createBot();
  const inp = m.input();
  const at = { x: 0, z: 0 };
  const { hero, enemies, projectiles, hazards } = w;
  const types = [m.EnemyType.Husk, m.EnemyType.Husk, m.EnemyType.Oathbound, m.EnemyType.Votary, m.EnemyType.Hauler];
  const times = [];
  for (let k = 0; k < 9000; k++) {
    while (enemies.alive < 40 && m.findSpot(w, hero.x, hero.z, 4, 14, 1, at)) m.spawnEnemy(w, types[k % types.length], at.x, at.z, m.Tier.Normal, 0, -1, false);
    while (projectiles.used < 20) {
      const a = w.rng.range(0, 6.28);
      if (m.spawnProjectile(w, m.projectileSpec(m.ProjectileKind.BoneSpear, 1, hero.x + Math.sin(a) * 9, hero.z + Math.cos(a) * 9, -Math.sin(a), -Math.cos(a), 7, 0.25, 5)) < 0) break;
    }
    while (hazards.used < 20) {
      const s = m.hazardSpec(m.HazardKind.FirePatch, m.HazardShape.Circle, 1, hero.x + w.rng.range(-8, 8), hero.z + w.rng.range(-8, 8), 1.6);
      if (m.spawnHazard(w, Object.assign(s, { windup: 0.9, dur: 2, damage: 4 })) < 0) break;
    }
    bot(w, inp);
    const from = performance.now();
    m.stepWorld(w, inp, DT);
    // The first steps run before the compiler has seen the code.
    if (k >= 3000) times.push(performance.now() - from);
    w.events.clear();
  }
  return times;
}

/** Asks every pool for twice what it holds and compares the length of every array before and after. */
function poolGrowth() {
  const w = m.arena({ ai: true });
  const pools = { enemies: w.enemies, projectiles: w.projectiles, hazards: w.hazards, loot: w.loot, breakables: w.breakables };
  const sizes = () => Object.entries(pools).flatMap(([name, pool]) => Object.entries(pool).filter(([, v]) => ArrayBuffer.isView(v)).map(([k, v]) => [`${name}.${k}`, v.length])).concat([['events', w.events.items.length]]);
  const before = new Map(sizes());
  const asked = (n, make) => { let got = 0; for (let k = 0; k < n * 2; k++) if (make(k) >= 0) got++; return got; };
  const got = {
    enemies: asked(m.CAP.enemies, (k) => m.spawnEnemy(w, m.EnemyType.Husk, (k % 30) - 15, -10, m.Tier.Normal, 0, -1, false)),
    projectiles: asked(m.CAP.projectiles, () => m.spawnProjectile(w, m.projectileSpec(m.ProjectileKind.BoneSpear, 1, 0, 9, 0, 1, 7, 0.25, 5))),
    hazards: asked(m.CAP.hazards, (k) => m.spawnHazard(w, m.hazardSpec(m.HazardKind.FirePatch, m.HazardShape.Circle, 1, k % 9, 9, 1))),
    loot: asked(m.CAP.loot, () => m.dropItem(w, 0, 9, m.generateItem(w.rng, 5, m.Rarity.Common, undefined, 0, 0))),
  };
  for (let k = 0; k < m.CAP.events * 2; k++) w.events.push(m.Ev.Footstep, 0);
  m.run(w, m.input(), 30);
  const grown = sizes().filter(([k, n]) => before.get(k) !== n);
  return { grown, got, full: Object.entries(got).every(([k, n]) => n >= m.CAP[k] - 1) };
}

/** Seconds of an Ogg Opus file: the last page carries the number of samples at 48 kHz. */
const opusSeconds = (bytes) => { const b = Buffer.from(bytes); return Number(b.readBigUInt64LE(b.lastIndexOf('OggS') + 6)) / 48000; };

/**
 * The real sound engine with the real manifest and files on a context that only writes down what it is told to play.
 * Twenty husks are hit within 100 ms, forty times over with a pause in between; the hits come unevenly, so that the
 * shortest gap shows. `cue` is the name, `at` and `end` are seconds, `buffer` the variant.
 */
async function hitSounds() {
  const played = [];
  const param = () => new Proxy({ value: 0 }, { get: (o, k) => o[k] ?? (() => undefined) });
  const node = (extra) => {
    const parts = {};
    return new Proxy({ connect: (to) => to, disconnect: () => undefined, ...extra }, { get: (o, k) => (k in o ? o[k] : (parts[k] ??= param())) });
  };
  const decode = async (bytes) => ({ duration: opusSeconds(bytes), length: Math.round(opusSeconds(bytes) * 48000), sampleRate: 48000, numberOfChannels: 1, getChannelData: () => new Float32Array(1) });
  const source = () => {
    const note = {};
    return node({
      loop: false,
      start(at) { played.push(Object.assign(note, { at, buffer: this.buffer, rate: this.playbackRate.value, end: this.loop ? Infinity : at + this.buffer.duration / this.playbackRate.value })); },
      stop(t = 0) { note.end = Math.min(note.end, t); },
    });
  };
  const context = new Proxy({ currentTime: 1, sampleRate: 48000, state: 'running', destination: {}, createBufferSource: source }, { get: (o, k) => (k in o ? o[k] : () => node()) });
  const root = join(m.ASSETS_DIR, 'audio/');
  const saved = { fetch: globalThis.fetch, OfflineAudioContext: globalThis.OfflineAudioContext };
  Object.assign(globalThis, {
    OfflineAudioContext: class { decodeAudioData(bytes) { return decode(bytes); } },
    fetch: async (file) => ({ ok: true, arrayBuffer: async () => new Uint8Array(readFileSync(file)).buffer }),
  });
  const audio = m.createAudio({ context: () => context, base: root, manifest: JSON.parse(readFileSync(join(root, 'audio-manifest.json'), 'utf8')) });
  audio.unlock();
  const w = m.arena();
  const foes = Array.from({ length: 20 }, (_, k) => m.dummy(w, Math.sin(k) * 2, Math.cos(k) * 2));
  w.events.clear();
  const strike = () => {
    for (const i of foes) {
      context.currentTime += w.rng.range(0.002, 0.008);
      w.events.push(m.Ev.EnemyHit, i, m.DamageType.Physical, w.enemies.x[i], w.enemies.z[i], 0, 1, 20, 0, 0);
      audio.onEvents(w, w.hero);
      w.events.clear();
    }
  };
  // The first hits load the sounds, the ones after a pause are heard.
  strike();
  const pause = () => new Promise((r) => setTimeout(r, 40));
  const { buffers } = audio.bank;
  for (let k = 0, before = -1; k < 100 && buffers.filter(Boolean).length > before; k++) {
    before = buffers.filter(Boolean).length;
    for (let i = 0; i < 5; i++) await pause();
  }
  played.length = 0;
  for (let k = 0; k < 40; k++) {
    context.currentTime += 5;
    strike();
  }
  for (const p of played) p.cue = m.CUES[buffers.findIndex((list) => list?.includes(p.buffer))]?.id;
  const heard = played.filter((p) => p.end !== Infinity).map((p) => ({ ...p }));
  audio.dispose();
  // What is still on its way must not meet the real fetch.
  await pause();
  Object.assign(globalThis, saved);
  return heard;
}

const walk = (dir) => (existsSync(dir) ? readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && !e.name.startsWith('.')).map((e) => join(e.parentPath, e.name)) : []);

Object.assign(RULES, {
  'perf-sim-step'() {
    const times = once('steps', stepTimes);
    return { value: quantile(times, 0.95), note: `${times.length} steps of 40 enemies, 20 missiles and 20 areas with the bot: median ${round(median(times))}, p99 ${round(quantile(times, 0.99))}, worst ${round(Math.max(...times))} ms` };
  },
  'perf-pools-fixed'() {
    const { grown, got, full } = poolGrowth();
    return { value: grown.length, must: [['pools that did not fill up', 0, full ? 0 : 1, 0]], note: `arrays that changed their length; slots handed out for twice the capacity: ${Object.entries(got).map(([k, n]) => `${k} ${n} of ${m.CAP[k]}`).join(', ')}` };
  },
  'perf-no-glsl'() {
    const hits = walk('src').filter((f) => /\.(ts|tsx|css|glsl)$/.test(f)).flatMap((f) => readFileSync(f, 'utf8').split('\n').filter((l) => /ShaderMaterial|onBeforeCompile/.test(l)).map(() => relative('.', f)));
    return { value: hits.length, note: hits.length ? `in ${[...new Set(hits)].join(', ')}` : 'lines in src that match' };
  },
  async 'perf-audio-voices'() {
    const heard = await hitSounds();
    const cues = [...new Set(heard.map((p) => p.cue))].map((id) => {
      const list = heard.filter((p) => p.cue === id);
      const { maxConcurrent } = m.CUES.find((c) => c.id === id);
      return {
        id, voices: Math.max(...list.map((p) => list.filter((q) => q.at <= p.at && q.end > p.at).length)), maxConcurrent, pitch: Math.max(...list.map((p) => Math.abs(p.rate - 1))),
        twice: list.filter((p, k) => k > 0 && p.buffer === list[k - 1].buffer).length, gap: Math.min(...list.slice(1).map((p, k) => (p.at - list[k].at) * 1000)),
      };
    });
    const hit = cues.find((c) => c.id === 'impact.flesh');
    const t = goal('perf-audio-voices');
    return {
      value: Math.max(...cues.map((c) => c.voices)), note: `real engine, manifest and file lengths on a recording context: ${cues.map((c) => `${c.id} ${c.voices} of ${c.maxConcurrent} voices`).join(', ')}`,
      must: [['cues above their limit', 0, cues.filter((c) => c.voices > c.maxConcurrent).length, 0], ['same variant twice in a row', 0, cues.reduce((n, c) => n + c.twice, 0), 0]],
      also: [['voices of a light hit', t.hitLightVoices, hit.voices, 0], ['gap of light hits, ms', t.cooldownMs, hit.gap, 1], ['pitch change of light hits', t.pitchJitter, hit.pitch, 0.002]],
    };
  },
  'asset-character-contract'() {
    const problems = [];
    const standIns = [];
    for (const id of m.CHARACTERS) {
      const file = join(m.ASSETS_DIR, 'characters', id, `${id}.glb`);
      if (!existsSync(file)) { standIns.push(id); continue; }
      const events = JSON.parse(readFileSync(join(dirname(file), 'anim-events.json'), 'utf8'));
      const { problems: p, warnings } = m.checkCharacter(id, m.readGlb(readFileSync(file)), events);
      problems.push(...[...p, ...warnings.filter((t) => /^(feet|rest pose)/.test(t))].map((t) => `${id}: ${t}`));
    }
    return { value: problems.length, note: `${problems.join('; ') || 'every file passes'}${standIns.length ? `. No file yet, the game draws a stand-in that the tests hold to the same contract: ${standIns.join(', ')}` : ''}` };
  },
  'asset-licence-lock'() {
    const root = m.ASSETS_DIR;
    const own = join(root, 'manifest.json');
    const entries = new Map((existsSync(own) ? JSON.parse(readFileSync(own, 'utf8')).assets : []).map((a) => [a.path, a]));
    const files = walk(root).map((f) => relative(root, f)).filter((f) => f !== 'manifest.json' && f !== 'studio-lock.json');
    const bad = files.filter((f) => !entries.has(f) || entries.get(f).licence === 'user-private');
    const kinds = new Map();
    for (const f of bad) kinds.set(f.split('/')[0], (kinds.get(f.split('/')[0]) ?? 0) + 1);
    return { value: bad.length, note: `${existsSync(own) ? '' : 'public/assets/manifest.json does not exist; '}${[...kinds].map(([k, n]) => `${k} ${n}`).join(', ') || 'none'} of ${files.length} files` };
  },
});

// -------------------------------------------------------------------------------------------------------------- grading

/** Deviation in % of the ambient light of a zone from its target, in the linear colour channel that is farthest off. */
function ambient(id, zone, share) {
  const { color, intensity } = goal(id);
  const mood = m.MOODS[zone];
  const want = new m.three.Color(color).multiplyScalar(intensity);
  const have = mood.sky.clone().multiplyScalar(mood.hemiI).add(mood.key.clone().multiplyScalar(mood.keyI * share));
  const off = ['r', 'g', 'b'].map((c) => (have[c] / want[c] - 1) * 100);
  return {
    value: Math.max(...off.map(Math.abs)), min: 0, max: parseFloat(targets.get(id).tolerance),
    note: `recipe #${mood.sky.getHexString()} x ${mood.hemiI}${share ? ` with the dusk directional #${mood.key.getHexString()} x ${mood.keyI}` : ''} against ${color} x ${intensity}: linear red, green, blue ${off.map((v) => `${v > 0 ? '+' : ''}${v.toFixed(0)} %`).join(', ')}. Not counted: ${share ? '' : `key light ${mood.keyI}, `}front fill ${mood.fillI}, which the target does not know`,
  };
}
Object.assign(RULES, {
  'grade-bloom'() {
    const zones = Object.entries(m.MOODS).map(([zone, mood]) => [zone, mood.bloom]);
    const [, radius, threshold] = readFileSync('src/game/render/stage.ts', 'utf8').match(/= bloom\(\w+, [\d.]+, ([\d.]+), ([\d.]+)\)/) ?? [];
    const t = goal('grade-bloom');
    return { value: worst('grade-bloom', zones.map(([, v]) => v)), also: [['radius', t.radius, Number(radius), 0], ['threshold', t.threshold, Number(threshold), 0]], note: `value that the stage puts into the uniform: ${zones.map((z) => z.join(' ')).join(', ')}` };
  },
  // Only the snow target allows a part of the ambient light to come from a direction.
  'snow-hemisphere': () => ambient('snow-hemisphere', 'snow', 1),
  'crypt-hemisphere': () => ambient('crypt-hemisphere', 'crypt', 0),
  'boss-hemisphere': () => ambient('boss-hemisphere', 'boss', 0),
});

// ------------------------------------------------------------------------------------------------------------- pictures

/**
 * Runs in the page, on the real game with its loop stopped. Every frame is drawn twice, with and without the layer under
 * test, so what differs is that layer alone. Returns bare numbers; the rules below judge them.
 */
async function pictures({ keep }) {
  const [ids, events, tuning, hazards, director] = await Promise.all(['core/ids', 'core/events', 'sim/tuning', 'sim/hazards', 'sim/director'].map((f) => import(`/src/game/${f}.ts`)));
  const { Slot, HazardKind, HazardShape, HeroState } = ids;
  const { Ev } = events;
  const game = window.__game;
  const { world: w, views } = game;
  const { hero: h, level } = w;
  const { stage, vfx, weather } = views;
  const { renderer, cam, layers } = stage;
  const FRAME = 1 / 60;
  renderer.setAnimationLoop(null);
  stage.autoResolution = false;
  w.debug.god = true;
  // Nobody else on the stage.
  w.director.groupState.fill(director.GroupState.Dead);
  const draw = stage.render.bind(stage);
  const paint = (dt) => {
    // Scene, glow and occlusion are drawn again only in a new frame of the renderer.
    renderer.updateFrame(dt);
    draw(dt);
  };
  stage.render = paint;
  const ink = new OffscreenCanvas(1280, 720).getContext('2d', { willReadFrequently: true });
  const grab = () => {
    ink.drawImage(renderer.domElement, 0, 0, 1280, 720);
    return ink.getImageData(0, 0, 1280, 720).data;
  };
  const without = (objects) => {
    const was = objects.map((o) => o.visible);
    objects.forEach((o) => { o.visible = false; });
    paint(0);
    const image = grab();
    objects.forEach((o, k) => { o.visible = was[k]; });
    return image;
  };

  const intent = { moveX: 0, moveZ: 0, pressed: 0 };
  let aim = [0, 1];
  game.autopilot = (_, i) => {
    Object.assign(i, { ...intent, held: 0, stand: true, clickMove: false, aimX: h.x + aim[0] * 6, aimZ: h.z + aim[1] * 6 });
    intent.pressed = 0;
  };
  const press = (slot) => { h.resource = w.stats.maxResource; h.cooldown.fill(0); intent.pressed = 1 << slot; };
  const heard = [];
  const listen = vfx.onEvents.bind(vfx);
  vfx.onEvents = (world) => {
    for (let k = 0; k < world.events.count; k++) heard.push({ ...world.events.items[k] });
    listen(world);
  };
  const go = (x, z, seconds = 1) => {
    window.__sim.placeHero(w, x, z, 0);
    cam.snap(h.x, h.z);
    stage.setMood(level.zones[level.zone[Math.floor((z - level.originZ) * 2) * level.w + Math.floor((x - level.originX) * 2)]].mood, 0);
    vfx.clear();
    for (let k = 0; k < seconds * 30; k++) game.advance(1 / 30);
  };
  // Flames, shafts of light and the ring under the hero belong to the scene; what comes on top of them is the effect.
  vfx.clear();
  const scenery = new Set(layers.fx.children.filter((o) => o !== vfx.particles.object));
  const effects = () => layers.fx.children.filter((o) => !scenery.has(o));
  /** Frame 0 is the scene before, `act` happens before frame 1. `each` gets the frame, both pictures and its events. */
  const film = (seconds, act, each, hide = effects) => {
    for (let k = 0; k <= seconds * 60; k++) {
      if (k === 1) act();
      heard.length = 0;
      game.advance(FRAME);
      const image = grab();
      each(k, image, without(hide()), heard);
    }
  };
  const light = (a, b, p) => (a[p] - b[p]) * 0.2126 + (a[p + 1] - b[p + 1]) * 0.7152 + (a[p + 2] - b[p + 2]) * 0.0722;
  const count = (a, b, least) => { let n = 0; for (let p = 0; p < a.length; p += 4) if (light(a, b, p) > least) n++; return n; };
  const spot = { x: 0, y: 0, visible: false };
  const pixel = (x, y, z) => { cam.worldToScreen(x, y, z, spot); return spot.x < 0 || spot.y < 0 || spot.x >= 1280 || spot.y >= 720 ? -1 : (Math.floor(spot.y) * 1280 + Math.floor(spot.x)) * 4; };
  /** Mean light that the layer adds on rings around a point of the ground, every 10 cm. */
  const rings = (a, b, x, z, reach, from = -Math.PI, to = Math.PI) => Array.from({ length: Math.round(reach * 10) }, (_, k) => {
    let sum = 0;
    let n = 0;
    for (let turn = from; turn < to; turn += 0.05) {
      const p = pixel(x + Math.sin(turn) * (k + 0.5) / 10, 0.05, z + Math.cos(turn) * (k + 0.5) / 10);
      if (p >= 0) { sum += Math.max(0, light(a, b, p)); n++; }
    }
    return n ? sum / n : 0;
  });
  /** Pieces of at least `least` pixels that hang together among those that differ by more than 12 in one channel. */
  const figures = (a, b, least, by = 12) => {
    const open = new Uint8Array(1280 * 720);
    for (let k = 0; k < open.length; k++) open[k] = Math.max(Math.abs(a[k * 4] - b[k * 4]), Math.abs(a[k * 4 + 1] - b[k * 4 + 1]), Math.abs(a[k * 4 + 2] - b[k * 4 + 2])) > by ? 1 : 0;
    const sizes = [];
    const stack = [];
    for (let k = 0; k < open.length; k++) {
      if (!open[k]) continue;
      let size = 0;
      open[k] = 0;
      stack.push(k);
      while (stack.length) {
        const at = stack.pop();
        size++;
        for (const next of [at - 1, at + 1, at - 1280, at + 1280]) if (open[next]) { open[next] = 0; stack.push(next); }
      }
      if (size >= least) sizes.push(size);
    }
    return sizes;
  };
  /** Seconds from frame `from` until a curve stays below `share` of its peak, NaN when it never does. */
  const fall = (curve, share, from) => {
    const top = Math.max(...curve);
    const last = curve.findLastIndex((v) => v >= top * share);
    return last < curve.length - 1 ? (last + 1 - from) * FRAME : NaN;
  };
  const out = {};

  // ---- snow, on the way in
  const flakes = layers.fx.getObjectByName('weather snow');
  const spawn = level.heroSpawn;
  go(spawn.x, spawn.z, 2);
  out.flakes = [0, 1, 2, 3, 4].map(() => {
    for (let k = 0; k < 30; k++) game.advance(1 / 30);
    paint(0);
    const image = grab();
    return figures(image, without([flakes]), 1, 4).length;
  });
  out.flakesAlive = flakes.geometry.instanceCount;
  for (const kind of ['snow', 'ash', 'embers', 'dust', 'rain']) weather.set(kind, 0);

  const { x, z } = level.spawns.find((g) => g.id === 'altar');
  go(x, z, 2);

  // Rings alone, without the sparks, dust and fire that fly with them.
  const ringMesh = vfx.particles.object.getObjectByName('fx:rings');
  const ringsOnly = () => [ringMesh];
  // ---- the ring of the core hit, around the hero
  aim = [1, 0];
  {
    let hit = NaN;
    let radius = 0;
    let early = 0;
    const crest = [];
    film(1.6, () => press(Slot.Core), (k, a, b, log) => {
      if (log.some((e) => e.type === Ev.SkillImpact && e.a === Slot.Core)) hit = k;
      const ring = rings(a, b, h.x, h.z, 8);
      crest.push(k === 0 ? 0 : Math.max(...ring));
      if (k < hit || Number.isNaN(hit)) early = Math.max(early, crest.at(-1));
      // Against the light of the same frame: how bright the first one is depends on where in a step it falls.
      else if (crest.at(-1) > 0.1 * Math.max(...crest)) radius = Math.max(radius, ring.findLastIndex((v) => v > 0.25 * crest.at(-1)) / 10 + 0.1);
    }, ringsOnly);
    out.core = { radius, life: fall(crest, 0.1, hit), peak: Math.max(...crest), early };
  }
  // ---- the area ring of evade strikes, broken guards and staggers, at the reach of a strike
  {
    const crest = [];
    let radius = 0;
    film(0.7, () => vfx.play('impactring', { x: x - 3.4, z, radius: 1.85 }), (k, a, b) => {
      const ring = rings(a, b, x - 3.4, z, 3);
      crest.push(Math.max(...ring));
      if (k > 0) radius = Math.max(radius, ring.findLastIndex((v) => v > 0.25 * Math.max(...crest)) / 10 + 0.1);
    }, ringsOnly);
    out.ring = { life: fall(crest, 0.1, 1), radius };
  }
  // ---- eruption of the boss slam, without fire that stays
  {
    const lit = [];
    let hit = NaN;
    film(2.2, () => hazards.spawnHazard(w, Object.assign(hazards.hazardSpec(HazardKind.SlamRed, HazardShape.Circle, 1, x + 1.5, z + 1, 4.4), { windup: 0.3, damage: 1 })), (k, a, b, log) => {
      if (log.some((e) => e.type === Ev.HazardFire)) hit = k;
      lit.push(count(a, b, 12));
    });
    const bright = lit.map((v) => Math.max(0, v - lit[0]));
    out.eruption = { life: fall(bright, 0.05, hit), bright: fall(bright, 0.8, hit) };
  }
  // ---- the last pillars of light of the ultimate
  {
    const { p, radius } = tuning.SKILLS[0][Slot.Ultimate];
    const tolls = [];
    const frames = [];
    const turns = Array.from({ length: 240 }, (_, k) => (k / 240) * Math.PI * 2);
    // A leap on the spot, so that the column stays where it is measured.
    aim = [0, 0];
    film(3.2, () => press(Slot.Ultimate), (k, a, b, log) => {
      for (const e of log) if (e.type === Ev.SkillImpact && e.a === Slot.Ultimate) tolls.push(k);
      // Brightness of the column from 1.5 to 5 m above the ring where the outer pillars stand.
      frames.push(turns.map((turn) => {
        let sum = 0;
        let n = 0;
        for (let y = 1.5; y <= 5; y += 0.25) {
          const at = pixel(h.x + Math.sin(turn) * 0.72 * radius, y, h.z + Math.cos(turn) * 0.72 * radius);
          if (at >= 0) { sum += light(a, b, at); n++; }
        }
        return n > 10 ? sum / n : 0;
      }));
    });
    aim = [1, 0];
    const last = tolls[p.pulses - 1];
    const strike = frames.slice(last, last + 6).map((f) => Math.max(...f));
    const best = frames[last + strike.indexOf(Math.max(...strike))];
    const turn = best.indexOf(Math.max(...best));
    const core = frames.map((f, k) => (k < last - 2 ? 0 : f[turn]));
    const top = Math.max(...core);
    out.pillar = { bright: core.filter((v) => v > 0.8 * top).length * FRAME, later: core[Math.min(core.length - 1, last + 36)] / top, top };
  }
  // ---- blood of a kill: the pixels that the cloud changes most at its peak, so that drops flying away do not count
  {
    const maps = [];
    film(0.8, () => vfx.play('bloodburst', { x: x - 3, y: 1, z, dx: 1, dz: 0, power: 1 }), (_, a, b) => {
      const at = pixel(x - 3, 1, z) / 4;
      const map = new Uint16Array(300 * 300);
      for (let k = 0; k < map.length; k++) {
        const p = (at + (Math.floor(k / 300) - 150) * 1280 + (k % 300) - 150) * 4;
        map[k] = Math.abs(a[p] - b[p]) + Math.abs(a[p + 1] - b[p + 1]) + Math.abs(a[p + 2] - b[p + 2]);
      }
      maps.push(map);
    });
    const sums = maps.map((map) => map.reduce((sum, v) => sum + v, 0));
    const peak = sums.indexOf(Math.max(...sums));
    const most = maps[peak].toSorted().at(-90);
    const cloud = maps.map((map) => map.reduce((sum, v, k) => (maps[peak][k] > most / 2 ? sum + v : sum), 0));
    out.blood = { life: fall(cloud, 0.1, 1), peak };
  }
  // ---- the trail of a swing, drawn behind the real weapon
  {
    const trail = layers.fx.getObjectByName('weapon trail');
    const { windup, active } = tuning.SKILLS[0][Slot.Basic].steps[0];
    const lit = [];
    let end = NaN;
    let radius = 0;
    film(1.2, () => press(Slot.Basic), (k, a, b) => {
      if (Number.isNaN(end) && h.state === HeroState.Attack && h.stateT >= windup + active) end = k;
      let sum = 0;
      for (let p = 0; p < a.length; p += 4) sum += Math.max(0, light(a, b, p));
      lit.push(sum);
      const { position } = trail.geometry.attributes;
      if (!trail.geometry.instanceCount) return;
      // The bright edge lies at 95 % of the ribbon, which begins at the guard of the weapon.
      const edge = [position.getX(0) + (position.getX(2) - position.getX(0)) * 0.95 - h.x, position.getZ(0) + (position.getZ(2) - position.getZ(0)) * 0.95 - h.z];
      radius = Math.max(radius, Math.hypot(...edge));
    }, () => [trail]);
    out.trail = { life: fall(lit, 0.1, end), radius };
  }
  // ---- half way through an evade
  {
    go(x - 4, z);
    intent.moveX = 1;
    for (let k = 0; k < 20; k++) game.advance(FRAME);
    press(Slot.Evade);
    for (let k = 0; k < 10; k++) game.advance(FRAME);
    const image = grab();
    if (keep) {
      const blob = await ink.canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
      out.photo = await new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result.split(',')[1]); f.readAsDataURL(blob); });
    }
    const bare = without([layers.actors, ...effects()]);
    const body = without(effects());
    // Cloth and shadow fall into pieces of their own; a copy of the hero would be about as large as he is.
    const sizes = figures(image, bare, 400);
    out.evade = { evading: h.state === HeroState.Evade, figures: sizes.filter((n) => n > 0.35 * Math.max(...sizes)).length, effects: figures(image, body, 12).reduce((sum, n) => sum + n, 0) };
    intent.moveX = 0;
  }
  // ---- guard while running
  {
    aim = [1, 0];
    go(x - 5, z);
    intent.moveX = 1;
    for (let k = 0; k < 30; k++) game.advance(FRAME);
    let slowest = Infinity;
    let first = NaN;
    let before = 0;
    let cooldown = 0;
    film(0.7, () => press(Slot.Guard), (k, a, b) => {
      const near = rings(a, b, h.x, h.z, 2.2).reduce((m, v) => m + v, 0);
      if (k === 0) before = near;
      cooldown = Math.max(cooldown, h.cooldown[Slot.Guard]);
      if (k > 0 && Number.isNaN(first) && near > before + 22) first = k;
      slowest = Math.min(slowest, Math.hypot(h.vx, h.vz));
    });
    out.guard = { delay: ((first - 1) * 1000) / 60, slowest, cooldown };
    intent.moveX = 0;
  }
  return out;
}

/** Runs in the page before `pictures`, for the self-check: ways to spoil the targets of BROKEN_PICTURES. */
async function breakPictures() {
  const [{ SKILLS }, { buildStandIn }] = await Promise.all(['sim/tuning', 'render/character-loader'].map((f) => import(`/src/game/${f}.ts`)));
  const { world: w, views: { vfx, stage: { layers } } } = window.__game;
  // Less snow than asked for, effects at a third of their speed, rings half as wide again, a guard that comes late.
  Object.defineProperty(layers.fx.getObjectByName('weather snow').geometry, 'instanceCount', { get: () => 100, set() {} });
  const update = vfx.update.bind(vfx);
  vfx.update = (world, dt) => update(world, dt / 3);
  const ring = vfx.particles.ring.bind(vfx.particles);
  vfx.particles.ring = (spec, x, y, z, radius, life, yaw) => ring(spec, x, y, z, radius * 1.5, life, yaw);
  SKILLS[0][3].steps[0].windup = 0.3;
  // A second figure beside the evade.
  const twin = buildStandIn('penitent').root;
  const { x, z } = w.level.spawns.find((g) => g.id === 'altar');
  twin.position.set(x - 1, 0, z + 2.4);
  layers.actors.add(twin);
}

// ---------------------------------------------------------------------------------------------------------- frame times

/** Runs in the page, before anything is played: writes down every render pipeline that is built from now on. */
function watchPipelines() {
  const { device } = window.__game.views.stage.renderer.backend;
  window.__built = [];
  for (const name of ['createRenderPipeline', 'createRenderPipelineAsync']) {
    const build = device[name].bind(device);
    device[name] = (o) => { window.__built.push({ name: (o.label || 'unnamed').replace(/^renderPipeline_|_\d+$/g, ''), at: window.__game.world.run.time }); return build(o); };
  }
}

/**
 * Runs in the page: 40 enemies, 20 missiles, 12 effects and 60 living decals at full resolution. First in the game's own loop for
 * the frame rate, then frame after frame without waiting for the display: each one ends when the GPU has finished it.
 */
async function stress({ seconds, quality }) {
  const game = window.__game;
  const { world: w, views } = game;
  const { stage, vfx, decals } = views;
  const { renderer } = stage;
  const { PRESETS, sim } = window.__sim;
  const [{ spawnEnemy }, { findSpot }, { EnemyType }, { CAP }, { U }] = await Promise.all(['sim/enemies', 'sim/director', 'core/ids', 'core/constants', 'render/uniforms'].map((f) => import(`/src/game/${f}.ts`)));
  const at = { x: 0, z: 0 };
  const { device } = renderer.backend;
  stage.setQuality(quality);
  // The game may lower its resolution to keep up; the budget is meant for the full one.
  stage.autoResolution = false;
  w.debug.god = true;
  const stamps = [];
  const costs = [];
  const cpu = [];
  const calls = [];
  const load = { enemies: 0, missiles: 0, effects: 0 };
  let n = 0;
  // 60 living marks, those of the effects included, in a ring that has been through a fight: every slot has been used.
  const MARKS = 60;
  const marks = () => { let living = 0; for (let k = 0; k < CAP.decals; k++) if (U.time.value - decals.clock.getZ(k) < decals.clock.getW(k)) living++; return living; };
  const mark = decals.add.bind(decals);
  let stains = 0;
  const stain = (life) => { stains++; mark('blood', w.hero.x + Math.sin(stains * 2.4) * (stains % 7), w.hero.z + Math.cos(stains * 2.4) * (stains % 7), stains, 1.2, life); };
  for (let k = 0; k < CAP.decals; k++) stain(0);
  for (let k = 1; k <= MARKS; k++) stain((14 * k) / MARKS);
  decals.add = (...a) => { if (marks() < MARKS) mark(...a); };
  const populate = () => {
    while (w.enemies.alive < 40 && findSpot(w, w.hero.x, w.hero.z, 4, 9, 0.5, at)) spawnEnemy(w, w.enemies.alive % 5 ? EnemyType.Husk : EnemyType.Votary, at.x, at.z, 0, 0, -1, false);
    sim.missiles(w, 20);
    for (let k = 0; k < 4 && vfx.active < 12; k++) vfx.play(PRESETS[(n * 5 + k * 7) % PRESETS.length].id, { x: w.hero.x + Math.sin(n + k) * 4, z: w.hero.z + Math.cos(n + k) * 4, radius: 2.4 });
    while (marks() < MARKS) stain(14);
  };
  const WARM_UP = 90;
  await new Promise((done) => renderer.setAnimationLoop((now) => {
    populate();
    game.tick();
    if (n === WARM_UP) window.__built?.splice(0);
    if (n++ >= WARM_UP) {
      stamps.push(now);
      calls.push(renderer.info.render.drawCalls);
      load.enemies += w.enemies.alive;
      load.missiles += w.projectiles.used;
      load.effects += vfx.active;
    }
    if (now - stamps[0] > seconds * 1000) { renderer.setAnimationLoop(null); done(); }
  }));
  await device?.queue.onSubmittedWorkDone();
  for (const from = performance.now(); device && performance.now() - from < seconds * 500; n++) {
    const start = performance.now();
    populate();
    renderer.updateFrame(1 / 60);
    game.advance(1 / 60);
    cpu.push(performance.now() - start);
    await device.queue.onSubmittedWorkDone();
    costs.push(performance.now() - start);
  }
  for (const k of Object.keys(load)) load[k] /= stamps.length;
  return { fps: ((stamps.length - 1) * 1000) / (stamps.at(-1) - stamps[0]), costs, cpu, calls, load, size: [renderer.domElement.width, renderer.domElement.height], built: window.__built?.splice(0) };
}

/** Runs in the page: builds the same floor ten times and lets the bot play on it for `seconds` each time. */
async function resets({ seconds }) {
  const game = window.__game;
  const { stage } = game.views;
  const read = () => { const { geometries, textures, programs, memoryMb } = stage.info(); return { geometries, textures, programs, memoryMb }; };
  const wait = (n) => new Promise((done) => { let k = 0; stage.renderer.setAnimationLoop(() => { game.tick(); if (++k >= n) { stage.renderer.setAnimationLoop(null); done(); } }); });
  const after = [];
  const built = [];
  if (!game.autopilot) window.__cmd.toggleBot();
  for (let k = 0; k < 10; k++) {
    game.last = performance.now();
    await game.startRun({ kind: 'dungeon', tier: 0, seed: 101 });
    game.world.debug.god = true;
    await wait(10);
    after.push(read());
    window.__built?.splice(0);
    await wait(seconds * 60);
    built.push(...(window.__built?.splice(0) ?? []));
  }
  return { after, built, kills: game.world.run.kills };
}

/** What the page measured, by target. `d` holds the results of the functions above. */
const PICTURE_RULES = {
  'evade-visual': (d) => ({
    value: d.evade.evading ? d.evade.figures : NaN, min: 1, max: 1,
    note: `figures in a picture taken 167 ms into an evade. Judged by eye on the build of 2026-12-25 (--pictures keeps it): one hero, his torn cloth streams out behind him, no copies; dust only where he left (${d.evade.effects} px of effects)`,
  }),
  'defensive-skill': (d) => ({
    value: d.guard.delay, also: [['cooldown, s', goal('defensive-skill').cooldown, d.guard.cooldown, 4]], must: [['frames without movement', 0, d.guard.slowest > 0 ? 0 : 1, 0]],
    note: `running, then the guard key: first frame that shows more light around the hero; slowest frame ${round(d.guard.slowest)} m/s`,
  }),
  'weapon-sweep': (d) => ({ value: d.trail.life, also: [['radius', goal('weapon-sweep').radius, d.trail.radius, 0.2]], note: 'first swing: end of the active window until the light of the trail is below 10 % of its peak; radius of the bright edge' }),
  'impact-ring-life': (d) => ({ value: d.ring.life, note: `the area ring that the game draws for evade strikes, broken guards and staggers. The ring of the core hit lasts ${round(d.core.life)} s` }),
  'impact-ring-size': (d) => ({
    value: d.core.radius * 2, must: [['ring light before the blow', 0, d.core.early, 1], ['too faint to see', 0, d.core.peak > 20 ? 0 : 1, 0]],
    note: `ring of the core hit alone, without the wave of fire that runs on from it: widest circle with a quarter of the light of its crest, while it can be seen (peak ${round(d.core.peak)} of 255). The area ring of the other hits is ${round(d.ring.radius * 2)} m wide at a hit radius of 1.85 m`,
  }),
  'eruption-life': (d) => ({ value: d.eruption.life, also: [['bright, s', goal('eruption-life').bright, d.eruption.bright, 0.1]], note: 'boss slam of 4.4 m on the floor of the altar room: lit pixels from the damage event on; bright = above 80 % of the peak area' }),
  'light-pillar': (d) => ({ value: d.pillar.bright, must: [['light left after 0.6 s', 0, d.pillar.later, 0.05]], note: 'an outer pillar of the last toll of Requiem, brightness between 1.5 and 5 m of height' }),
  'blood-burst': (d) => ({ value: d.blood.life, must: [['frame of the peak', 2, d.blood.peak, 1]], note: 'burst of a killed husk: the pixels of the cloud, until they differ by less than 10 % of the peak' }),
  'world-snowfall': (d) => ({ value: median(d.flakes), note: `flakes that change a pixel, five moments at the start of the campaign: ${d.flakes.join(', ')}; ${d.flakesAlive} alive in a box around the hero` }),
};
const load = (d) => `${round(d.load.enemies)} enemies, ${round(d.load.missiles)} missiles, ${round(d.load.effects)} effects, 60 living decals, HUD on, ${d.size.join('x')}`;
const STRESS_RULES = {
  'perf-fps-load': (d) => ({ value: d.fps, note: `${d.seconds} s, ${load(d)}, quality high, resolution fixed; load of the machine ${d.busy}` }),
  'perf-frame-p95': (d) => ({
    value: d.costs.length ? quantile(d.costs, 0.95) : NaN,
    note: d.costs.length ? `${d.costs.length} frames one after the other, from the first step until the GPU has finished; median ${round(median(d.costs))} (${round(median(d.cpu))} of it on the CPU), p99 ${round(quantile(d.costs, 0.99))}, worst ${round(Math.max(...d.costs))} ms; load of the machine ${d.busy}` : 'WebGL2 does not tell when the GPU has finished',
  }),
  'perf-draw-calls': (d) => ({ value: quantile(d.calls, 0.95), note: `p95 of a frame with its shadow and post passes; median ${median(d.calls)}, most ${Math.max(...d.calls)}` }),
};
const RESET_RULES = {
  'perf-memory-growth': ({ resets: d }) => {
    const [second, last] = [d.after[1], d.after.at(-1)];
    const grown = ['geometries', 'textures', 'programs'].map((k) => [k, last[k] - second[k]]);
    let rises = 0;
    let row = 0;
    d.after.forEach((v, k) => { row = k > 0 && v.memoryMb > d.after[k - 1].memoryMb + 0.001 ? row + 1 : 0; rises = Math.max(rises, row); });
    return {
      value: grown.reduce((a, [, n]) => (Math.abs(n) > Math.abs(a) ? n : a), 0), must: [['three rises of the bytes in a row', 0, rises >= 3 ? 1 : 0, 0]],
      note: `the same dungeon 10 times, the bot plays ${d.seconds} s each: ${grown.map(([k, n]) => `${k} ${n >= 0 ? '+' : ''}${n}`).join(', ')}, ${round(second.memoryMb)} to ${round(last.memoryMb)} MB from reset 2 to 10`,
    };
  },
  'perf-pipelines-combat': ({ resets: d, stress: s }) => {
    if (!s.built) return { value: NaN, note: 'only WebGPU tells when it builds a pipeline' };
    const built = [...s.built, ...d.built];
    const names = [...new Set(built.map((b) => b.name))].map((name) => { const same = built.filter((b) => b.name === name); return `${same.length} x ${name} (first after ${round(Math.min(...same.map((b) => b.at)))} s)`; });
    return { value: built.length, note: `${s.seconds} s of the stress scene and ${d.seconds * 10} s of the bot in a dungeon, ten times the same one${names.length ? `: ${names.join(', ')}` : ''}` };
  },
};
const FALLBACK_RULES = { 'perf-webgl2-fallback': (d) => ({ value: d.fps, note: `${d.seconds} s, ${load(d)}, quality medium, forced WebGL2; load of the machine ${d.busy}` }) };
const IN_PAGE = [PICTURE_RULES, STRESS_RULES, RESET_RULES, FALLBACK_RULES].flatMap((r) => Object.keys(r));

/** Opens the game once per backend and size that is needed. Writes the results for `ids` to `file`. Runs inside the queue. */
async function measureInBrowser(ids, file) {
  const wants = (rules) => Object.keys(rules).some((id) => ids.includes(id));
  const results = {};
  const broken = {};
  const problems = [];
  let backend = '';
  const server = await createServer({ cacheDir: `${CACHE}/page`, optimizeDeps: { entries: ['index.html'] }, server: { port: 0, hmr: false, watch: null }, logLevel: 'error' });
  await server.listen();
  const { port } = server.httpServer.address();
  const browser = await launch();
  const busy = () => loadavg()[0].toFixed(0);
  /** A rule that throws or a page that breaks is a miss of its targets with the reason, not of the whole run. */
  const judge = (rules, data, into = results) => {
    for (const [id, rule] of Object.entries(rules)) if (ids.includes(id)) into[id] = attempt(() => rule(data));
  };
  const visit = async (query, viewport, rules, work) => {
    const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
    try {
      problems.push(watch(page));
      await page.goto(`http://localhost:${port}/?test=1${query}`, { waitUntil: 'load' });
      await page.waitForFunction('window.__game && window.__game.loading >= 1 && window.__game.panel === "title"', null, { timeout: 60000 });
      await page.evaluate(() => window.__game.openPanel(null));
      // Enemies and weapons that the start did not wait for.
      await page.evaluate(() => window.__game.views.actors.prefetch());
      backend ||= await page.evaluate(() => window.__game.views.stage.backend);
      await work(page);
    } catch (e) {
      for (const id of rules.flatMap((r) => Object.keys(r))) if (ids.includes(id)) results[id] ??= { value: NaN, note: `the page failed: ${e.message.split('\n')[0]}` };
    } finally {
      // The queue ends a job that takes too long: what is done by then counts.
      writeFileSync(file, JSON.stringify({ backend, results, broken, problems: problems.flat() }));
      await page.close();
    }
  };
  const gl = args.includes('--gl') ? '&gl=1' : '';
  try {
    if (wants(PICTURE_RULES)) {
      await visit(gl, { width: W, height: H }, [PICTURE_RULES], async (page) => {
        const d = await page.evaluate(pictures, { keep: Boolean(photos) });
        if (photos) { mkdirSync(photos, { recursive: true }); writeFileSync(join(photos, 'evade.jpg'), Buffer.from(d.photo, 'base64')); }
        judge(PICTURE_RULES, d);
      });
      if (args.includes('--selfcheck')) {
        await visit(gl, { width: W, height: H }, [], async (page) => {
          await page.evaluate(breakPictures);
          judge(PICTURE_RULES, await page.evaluate(pictures, { keep: false }), broken);
        });
      }
    }
    if (wants(STRESS_RULES) || wants(RESET_RULES)) {
      await visit(gl, { width: 1920, height: 1080 }, [STRESS_RULES, RESET_RULES], async (page) => {
        if (!gl) await page.evaluate(watchPipelines);
        const seconds = full ? 60 : 8;
        const d = { ...await page.evaluate(stress, { seconds, quality: 'high' }), seconds, busy: busy() };
        judge(STRESS_RULES, d);
        if (!wants(RESET_RULES)) return;
        await page.setViewportSize({ width: W, height: H });
        const play = full ? 10 : 2;
        judge(RESET_RULES, { stress: d, resets: { ...await page.evaluate(resets, { seconds: play }), seconds: play } });
      });
    }
    if (wants(FALLBACK_RULES)) {
      await visit('&gl=1', { width: 1920, height: 1080 }, [FALLBACK_RULES], async (page) => {
        const seconds = full ? 30 : 6;
        judge(FALLBACK_RULES, { ...await page.evaluate(stress, { seconds, quality: 'medium' }), seconds, busy: busy() });
      });
    }
  } finally {
    await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 3000))]);
    await Promise.race([server.close(), new Promise((r) => setTimeout(r, 2000))]);
  }
}

// -------------------------------------------------------------------------------------------------------------- report

function attempt(rule) {
  try { return rule(); } catch (e) { return { value: NaN, note: `could not be measured: ${e.message}` }; }
}
/** The line of a target: what was measured against its limits, and the other numbers of the target as details. */
function judged(id, r) {
  const { acceptance } = targets.get(id);
  const { min = r.min, max = r.max, check } = acceptance;
  const fits = (value, lo, hi) => Number.isFinite(value) && (lo === undefined || value >= lo - 1e-6) && (hi === undefined || value <= hi + 1e-6);
  /** A little room for rounding, but never enough to widen a small tolerance. */
  const room = (tolerance) => tolerance + Math.min(0.005, tolerance * 0.02);
  const detail = ([name, target, measured, tolerance]) => ({ name, target, measured: round(measured), tolerance: round(tolerance), pass: fits(measured, target - room(tolerance), target + room(tolerance)) });
  const must = (r.must ?? []).map(detail);
  return {
    id, target: goal(id), min, max, measured: Number.isFinite(r.value) ? round(r.value) : null,
    // A condition that the check itself names decides as much as the value.
    pass: fits(r.value, min, max) && must.every((o) => o.pass), details: [...must, ...(r.also ?? []).map(detail)], note: r.note, check,
  };
}
const range = ({ min, max }) => (min === undefined ? (max === undefined ? 'no limits' : `<= ${max}`) : max === undefined ? `>= ${min}` : `${min} .. ${max}`);
const line = (id, want, got, pass, note) => console.log(`${id.padEnd(24)} ${want.padEnd(16)} ${String(got).padEnd(9)} ${pass.padEnd(5)} ${note}`);

async function openGame() {
  const vite = await createServer({ configFile: 'vite.config.ts', logLevel: 'error', cacheDir: `${CACHE}/node`, optimizeDeps: { noDiscovery: true, include: [] }, server: { middlewareMode: true, hmr: false, watch: null }, appType: 'custom' });
  // The combat text measures its words on a canvas.
  globalThis.document ??= { createElement: () => fakeCanvas(), getElementById: () => null };
  await loadGame(vite);
  m.three = await import('three/webgpu');
  return vite;
}
const measureInNode = async (id) => { try { return await RULES[id](); } catch (e) { return { value: NaN, note: `could not be measured: ${e.message}` }; } };
/** The browser waits for its turn on this machine, so it is a process of its own. */
function askBrowser(ids) {
  if (!ids.length) return { backend: '', results: {}, broken: {}, problems: [] };
  const file = join('artifacts/parity', `rules-${process.pid}.json`);
  mkdirSync(dirname(file), { recursive: true });
  try {
    spawnSync(process.execPath, ['scripts/slot.mjs', 'chromium', '1', '--max', full ? '290' : '170', '--tied', '--', process.execPath, ...process.argv.slice(1), '--in-page', ids.join(), file], { stdio: 'inherit', env: { ...process.env, IN_SLOT: '1' } });
    return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { backend: '', results: {}, broken: {}, problems: [{ kind: 'browser', text: 'ended without a result' }] };
  } finally {
    rmSync(file, { force: true });
  }
}

// ----------------------------------------------------------------------------------------------------------- self-check

/** Changes one value of the running game and returns what puts it back. */
const set = (o, key, value) => { const was = o[key]; o[key] = value; return () => { o[key] = was; }; };
const both = (...undo) => () => undo.forEach((f) => f());
/** Replaces a function of the game that the rules call. */
const wrap = (name, make) => set(m, name, make(m[name]));

/** Ways to break the game in memory: the targets that must notice, what goes wrong, and the change. */
const SABOTAGE = [
  ['leap-timeline', 'late landing', () => set(m.SKILLS[0][4].steps[0], 'windup', 0.7)],
  ['leap-timeline', 'hero stays down until late', () => set(m.LEAP, 'liftOff', 0.2)],
  ['leap-timeline', 'long landing', () => set(m.SKILLS[0][4].steps[0], 'recover', 0.7)],
  ['cam-jump-y', 'ultimate on the spot', () => set(m.LEAP, 'height', 0)],
  ['cam-fov', 'wider lens', () => set(m.CAMERA, 'fovDeg', 45)],
  ['cam-distance-default cam-footprint', 'camera 3 m farther', () => set(m.CAMERA, 'distance', 19)],
  ['cam-look-offset', 'hero below the middle', () => set(m.CAMERA, 'lookBack', 1.5)],
  ['cam-leap-catchup', 'slow pan after a blink', () => set(m.CAMERA, 'panTime', 0.6)],
  ['zoom-arena-step', 'elites frame like a boss', () => set(m.CAMERA.framing, 'elite', 1.5)],
  ['zoom-boss-out-time', 'camera dawdles', () => set(m.CAMERA, 'framingOut', 3.5)],
  ['zoom-boss-in-time', 'camera snaps back in', () => set(m.CAMERA, 'framingIn', 9)],
  ['shake-l1 shake-l2 shake-l3 shake-l4', 'twice the shake', () => both(...[1, 2, 3, 4].map((k) => set(m.CAMERA.shakeAmp, k, m.CAMERA.shakeAmp[k] * 2)))],
  ['shake-frequency', 'nervous shake', () => both(...[2, 3, 4].map((k) => set(m.CAMERA.shakeHz, k, 14)))],
  ['shake-axis', 'sideways shake', () => set(m.CAMERA, 'shakeSide', 0.6)],
  ['basic-windup', 'slow first swing', () => set(m.SKILLS[0][0].steps[0], 'windup', 0.3)],
  ['basic-cadence', 'long recoveries', () => both(...m.SKILLS[0][0].steps.map((o) => set(o, 'recover', 0.8)))],
  ['basic-finisher', 'slow finisher', () => set(m.SKILLS[0][0].steps[2], 'windup', 0.5)],
  ['core-windup core-cadence', 'slow core skill', () => set(m.SKILLS[0][1].steps[0], 'windup', 0.6)],
  ['skill-chain-cancel', 'late cancel', () => set(m.SKILLS[0][1], 'cancelAt', 0.9)],
  ['input-buffer', 'short memory for keys', () => set(m.COMBAT, 'inputBuffer', 0.05)],
  ['resource-economy', 'cheap core skill', () => set(m.SKILLS[0][1], 'cost', 8)],
  ['tactical-skill', 'chains every second', () => set(m.SKILLS[0][2], 'cooldown', 1)],
  ['ultimate-cooldown', 'ultimate every 10 s', () => set(m.SKILLS[0][4], 'cooldown', 10)],
  ['hitstop-global', 'all stands still for 50 ms every two seconds', () => {
    const { step } = m.Play.prototype;
    let n = 0;
    return set(m.Play.prototype, 'step', function (watch) { if (n++ % 120 > 2) step.call(this, watch); });
  }],
  ['hitstop-target', 'long freeze', () => set(m.COMBAT.hitstop, 'heavy', 0.2)],
  ['corpse-life world-corpses', 'bodies vanish', () => set(m.COMBAT, 'corpseTime', 0.5)],
  ['run-speed', 'fast hero', () => set(m.HERO, 'moveSpeed', 9)],
  ['run-start-stop', 'hero on ice', () => set(m.HERO, 'accel', 20)],
  ['evade-distance evade-speed-ratio', 'long evade', () => set(m.HERO, 'evadeDistance', 6)],
  ['evade-time', 'slow evade', () => set(m.HERO, 'evadeTime', 0.6)],
  ['evade-iframes', 'evade without protection', () => set(m.HERO, 'evadeIframes', 0.05)],
  ['enemy-windups', 'a husk strikes without warning', () => set(m.ENEMIES[0].attacks[0], 'windup', 0.1)],
  ['telegraph-boss', 'boss warns for half a second', () => set(m.BOSS_AI, 'fairWarning', 0.5)],
  ['telegraph-elite-bomb', 'short fuse', () => set(m.AFFIX[m.Affix.Explosive], 'windup', 1)],
  ['telegraph-elite-ring', 'hasty ring', () => set(m.ENEMIES[m.EnemyType.Hauler].attacks.at(-1), 'windup', 0.4)],
  ['telegraph-elite-ring', 'no elite knows it', () => set(m.ENEMIES[m.EnemyType.Votary].attacks.at(-1), 'tier', 3)],
  ['boss-phases', 'second phase too early', () => set(m.BOSS.phases, 1, 0.8)],
  ['boss-stagger', 'boss lies down for 12 s', () => set(m.BOSS, 'staggerSeconds', 12)],
  ['boss-solo-duration', 'boss with half his life', () => set(m.ENEMIES[m.EnemyType.Boss], 'hp', m.ENEMIES[m.EnemyType.Boss].hp / 2)],
  ['loot-flight', 'slow flight', () => set(m.LOOT, 'arc', 0.8)],
  ['loot-spacing', 'everything at once', () => set(m.LOOT, 'stagger', 0.01)],
  ['loot-pickup-range', 'gold from across the room', () => set(m.HERO, 'goldMagnet', 5)],
  ['world-light-spacing', 'three of four lights out', () => wrap('buildMourngate', (make) => () => { const l = make(); return { ...l, lights: l.lights.filter((_, k) => k % 4 === 0) }; })],
  ['world-arena', 'boss in a small ring', () => wrap('isOpen', (open) => (nav, x, z, r) => open(nav, x, z, r + 2))],
  ['world-floor-scales', 'stones 30 % too large', () => wrap('measureBounds', (measure) => (glb, node) => { const b = measure(glb, node); b.max.multiplyScalar(1.3); return b; })],
  ['grade-bloom', 'glowing snow', () => set(m.MOODS.snow, 'bloom', 0.4)],
  ['boss-hemisphere', 'bright arena', () => set(m.MOODS.boss, 'hemiI', 1)],
  ['perf-sim-step', 'every tenth step takes 5 ms', () => wrap('stepWorld', (step) => { let n = 0; return (...a) => { step(...a); if (++n % 10 === 0) { const t = performance.now(); while (performance.now() - t < 5); } }; })],
  ['perf-pools-fixed', 'a pool that grows', () => wrap('spawnProjectile', (spawn) => (w, spec) => { const k = spawn(w, spec); if (k < 0) w.projectiles.x = new Float32Array(w.projectiles.x.length + 1); return k; })],
];

/** What `breakPictures` spoils. */
const BROKEN_PICTURES = {
  'world-snowfall': 'a third of the snow', 'impact-ring-life': 'effects in slow motion', 'impact-ring-size': 'rings half as wide again', 'blood-burst': 'effects in slow motion',
  'evade-visual': 'a second figure', 'defensive-skill': 'a guard that comes late',
};

/** Prints one line of the self-check. True when a target that passes in the real game also passes in the broken one. */
function unnoticed(id, what, before, after) {
  const caught = !after.pass || after.details.some((d, k) => !d.pass && before.details[k]?.pass);
  const word = !before.pass ? 'misses already' : caught ? 'caught' : 'NOT CAUGHT';
  line(id, what.slice(0, 16), before.measured ?? '-', String(after.measured ?? '-').slice(0, 5), `${word}: ${what}`);
  return before.pass && !caught;
}

/** Runs every sabotage. A target that passes in the real game has to miss in the broken one. */
async function selfCheck() {
  let blind = 0;
  line('target', 'game made wrong', 'before', 'after', '');
  for (const [list, what, change] of SABOTAGE) {
    const ids = list.split(' ').filter((id) => !only.length || only.includes(id));
    if (!ids.length) continue;
    const before = {};
    for (const id of ids) before[id] = judged(id, await measureInNode(id));
    const shared = new Map(memo);
    memo.clear();
    const undo = change();
    try {
      for (const id of ids) {
        const after = judged(id, await measureInNode(id));
        if (unnoticed(id, what, before[id], after)) blind++;
      }
    } finally {
      undo();
      memo.clear();
      for (const [k, v] of shared) memo.set(k, v);
    }
  }
  const { results, broken } = askBrowser(Object.keys(BROKEN_PICTURES).filter((id) => !only.length || only.includes(id)));
  for (const [id, what] of Object.entries(BROKEN_PICTURES)) {
    if (only.length && !only.includes(id)) continue;
    // A page that broke down proves nothing.
    if (!results[id] || !broken[id]) { console.log(`${id}: the browser gave no answer`); blind++; }
    else if (unnoticed(id, what, judged(id, results[id]), judged(id, broken[id]))) blind++;
  }
  console.log(blind ? `\n${blind} broken values went unnoticed.` : '\nEvery broken value was noticed.');
  return blind;
}

if (args.includes('--in-page')) {
  const [ids, file] = args.slice(args.indexOf('--in-page') + 1);
  await measureInBrowser(ids.split(','), file);
  process.exit(0);
}
// A typing error must not look like a clean result.
const unknown = only.filter((id) => !targets.has(id));
if (unknown.length) {
  console.error(`no such target: ${unknown.join(', ')}`);
  process.exit(64);
}
const vite = await openGame();
if (args.includes('--selfcheck')) {
  const blind = await selfCheck();
  await vite.close();
  process.exit(blind ? 1 : 0);
}
const ids = [...targets.keys()].filter((id) => !only.length || only.includes(id));
const found = {};
for (const id of ids) if (id in RULES) found[id] = await measureInNode(id);
await vite.close();
// The long run is two jobs, so that others get their turn in between.
const long = [...Object.keys(STRESS_RULES), ...Object.keys(RESET_RULES)];
const jobs = full ? [long, IN_PAGE.filter((id) => !long.includes(id))] : [IN_PAGE];
const problems = [];
let backend = '';
for (const job of jobs) {
  const answer = askBrowser(ids.filter((id) => job.includes(id)));
  Object.assign(found, answer.results);
  // Every page reports the same faults of the assets.
  for (const p of answer.problems) if (!problems.some((o) => o.text === p.text)) problems.push(p);
  backend ||= answer.backend;
}
const result = ids.map((id) => judged(id, found[id] ?? { value: NaN, note: IN_PAGE.includes(id) ? 'the browser ended before it came to this' : 'nothing measures this target' }));

line('target', 'accepted', 'measured', '', '');
for (const r of result) {
  line(r.id, range(r), r.measured ?? '-', r.pass ? 'ok' : 'MISS', r.note);
  for (const d of r.details) if (all || !d.pass) line(`  ${d.name}`, `${d.target} +/- ${d.tolerance}`, d.measured, d.pass ? 'ok' : 'MISS', '');
}
const details = result.flatMap((r) => r.details);
console.log(`\n${backend || 'node'}: ${result.filter((r) => r.pass).length} of ${result.length} targets pass, ${details.filter((d) => !d.pass).length} of ${details.length} details are outside their tolerance.`);
for (const p of problems) console.log(`[${p.kind}] ${p.text}`);
const file = opt('json', 'artifacts/parity/rules.json');
mkdirSync(dirname(file), { recursive: true });
writeFileSync(file, `${JSON.stringify({ size: `${W}x${H}`, backend, targets: result.length, passed: result.filter((r) => r.pass).length, problems, result }, null, 1)}\n`);
// A warning about somebody's model says nothing about the rules; an error does.
process.exit(result.every((r) => r.pass) && details.every((d) => d.pass) && problems.every((p) => p.kind === 'warning') ? 0 : 1);
