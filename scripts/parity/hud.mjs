// Compares the HUD and the panels with every "dom-metric" target of docs/reference-manifest.json.
// node scripts/parity/hud.mjs [--all] [--gl] [--json artifacts/parity/hud.json]   (--all also prints the details that pass)
// One page load of the real game. The 3D loop is stopped and the script brings its own clock, so nothing depends on the
// speed of the machine. Pictures are measured on the pixels of the HUD's canvases, the rest on the document.
// Prints a table and writes the same as JSON. Exits 1 when a target or a detail is missed or cannot be measured, or the page reports an error.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { createServer } from 'vite';
import { launch, watch } from '../browser.mjs';

if (!process.env.IN_SLOT) {
  const r = spawnSync(process.execPath, ['scripts/slot.mjs', 'chromium', '1', '--max', '120', '--tied', '--', process.execPath, ...process.argv.slice(1)], { stdio: 'inherit', env: { ...process.env, IN_SLOT: '1' } });
  process.exit(r.status ?? 1);
}
const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1] : d);

const targets = [];
(function collect(node) {
  if (node === null || typeof node !== 'object') return;
  if (node.acceptance?.type === 'dom-metric') targets.push(node);
  Object.values(node).forEach(collect);
})(JSON.parse(readFileSync('docs/reference-manifest.json', 'utf8')));

/** Runs before the game: remembers every font that a canvas writes with, and what was written last. */
function spy() {
  const fonts = new Map();
  const words = [];
  for (const name of ['fillText', 'strokeText']) {
    const draw = CanvasRenderingContext2D.prototype[name];
    CanvasRenderingContext2D.prototype[name] = function (text, ...rest) {
      fonts.set(`${this.font}|${text}`, { font: this.font, text: String(text), scale: this.getTransform().d });
      words.push(String(text));
      return draw.call(this, text, ...rest);
    };
  }
  window.__ink = { fonts, words };
}

/** Everything below runs in the page. Lengths are in vh, x from the centre line. */
async function setup() {
  const [events, ids, tuning, enemies, loot, items, rng, toasts, labels, view, levels] = await Promise.all([
    'core/events', 'core/ids', 'sim/tuning', 'sim/enemies', 'sim/loot', 'systems/item-gen', 'core/rng', 'ui/toasts', 'ui/loot-labels', 'render/loot-view', 'systems/stats-compute',
  ].map((m) => import(`/src/game/${m}.ts`)));
  const { Ev } = events;
  const { BuffId, EnemyState, EnemyType, Rarity, Slot, Tier } = ids;
  const game = window.__game;
  const { hud, stage } = game.views;
  const w = game.world;
  const h = w.hero;
  const e = w.enemies;
  const { cam } = stage;
  stage.renderer.setAnimationLoop(null);
  game.setSettings({ damageNumbers: true });
  const FRAME = 1 / 60;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const frame = (n = 1, dt = FRAME) => {
    for (let i = 0; i < n; i++) {
      hud.onEvents(w);
      hud.sync(w, cam, dt);
      w.events.clear();
    }
  };
  /** Frames until `done`, as milliseconds; NaN when it never happens. */
  const until = (done, seconds = 9, dt = FRAME) => {
    for (let i = 1; i <= seconds / dt; i++) {
      frame(1, dt);
      if (done()) return i * dt * 1000;
    }
    return NaN;
  };
  const one = (css) => {
    const el = document.querySelector(css);
    if (!el) throw new Error(`no ${css}`);
    return el;
  };
  const u = () => innerHeight / 100;
  const box = (css) => (typeof css === 'string' ? one(css) : css).getBoundingClientRect();
  const X = (px) => (px - innerWidth / 2) / u();
  const Y = (px) => px / u();
  const px = (x) => innerWidth / 2 + x * u();

  const sheet = new OffscreenCanvas(1, 1);
  const ink = sheet.getContext('2d', { willReadFrequently: true });
  /** All canvases of the HUD (or those of `css`) on top of each other over black: RGBA of a rectangle in pixels. */
  const grab = (x, y, width, height, css = '.hud canvas') => {
    x = Math.round(x);
    y = Math.round(y);
    sheet.width = Math.max(1, Math.round(width));
    sheet.height = Math.max(1, Math.round(height));
    for (const c of document.querySelectorAll(css)) {
      if (c.closest('[hidden]') || !c.checkVisibility()) continue;
      const r = c.getBoundingClientRect();
      ink.drawImage(c, r.x - x, r.y - y, r.width, r.height);
    }
    return ink.getImageData(0, 0, sheet.width, sheet.height);
  };
  const luma = (d, p) => (d[p] * 0.2126 + d[p + 1] * 0.7152 + d[p + 2] * 0.0722) * (d[p + 3] / 255);
  /** Runs of pixels that fit in a row (or a column) of `length` pixels: [start, end) in pixels. */
  const runs = (x, y, length, fits, css, down = false) => {
    const { data } = grab(x, y, down ? 1 : length, down ? length : 1, css);
    const out = [];
    let from = -1;
    for (let i = 0; i <= length; i++) {
      const on = i < length && fits(data, i * 4);
      if (on && from < 0) from = i;
      if (!on && from >= 0) { out.push([Math.round(down ? y : x) + from, Math.round(down ? y : x) + i]); from = -1; }
    }
    return out;
  };
  const solid = (d, p) => d[p + 3] > 250;
  const mean = (list) => list.reduce((s, v) => s + v, 0) / list.length;
  const gaps = (list) => mean(list.slice(1).map((v, i) => v[0] - list[i][0])) / u();

  // ---- the stage: far from the camp, nobody around
  const clear = () => {
    for (let i = 0; i < e.cap; i++) e.life[i] = 0;
    w.boss = -1;
    frame(2);
  };
  const smith = w.level.stations.find((s) => s.kind === 'smith');
  const stand = (x, z) => {
    window.__sim.placeHero(w, x, z, 0);
    cam.snap(x, z);
    cam.update(x, z, 0, 0, 0);
    frame(20);
  };
  const far = w.level.spawns.map((s) => [s.x, s.z]).sort((a, b) => Math.hypot(b[0] - smith.x, b[1] - smith.z) - Math.hypot(a[0] - smith.x, a[1] - smith.z))[0];
  const foe = (type, tier, life, dx = 0, dz = -3) => {
    const i = enemies.spawnEnemy(w, type, h.x + dx, h.z + dz, tier, 0, -1, false);
    e.state[i] = EnemyState.Chase;
    e.hp[i] = e.maxHp[i] * life;
    return i;
  };
  const skill = (slot, cooldown, max, charges, chargesMax = 1) => {
    h.cooldown[slot] = cooldown;
    h.cooldownMax[slot] = max;
    h.charges[slot] = charges;
    h.chargesMax[slot] = chargesMax;
  };
  const reset = () => {
    clear();
    for (let s = 0; s <= Slot.Potion; s++) skill(s, 0, 1, 1);
    skill(Slot.Potion, 0, 1, 4, 4);
    h.buffs.fill(0);
    h.hp = w.stats.maxHp;
    h.barrier = 0;
    h.resource = w.stats.maxResource;
    frame(120);
  };
  const slotX = (i) => (i - 2.5) * 5.83;
  /** Mean colour of one of the six squares. */
  const tile = (i) => {
    const { data } = grab(px(slotX(i) - 2), 90.95 * u(), 4 * u(), 4.2 * u());
    const c = [0, 0, 0];
    for (let p = 0; p < data.length; p += 4) for (let k = 0; k < 3; k++) c[k] += data[p + k] / (data.length / 4);
    return { l: c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722, s: (Math.max(...c) - Math.min(...c)) / Math.max(1, ...c) };
  };
  const glass = (cx) => {
    const r = grab(px(cx) - 9 * u(), 91.85 * u(), 18 * u(), 1, '.hud-globe').data;
    // The liquid is opaque, the ring outside of it only thin strokes.
    const mid = Math.round(9 * u());
    let a = mid;
    let b = mid;
    while (a > 0 && r[(a - 1) * 4 + 3] > 250) a--;
    while (b < 18 * u() && r[(b + 1) * 4 + 3] > 250) b++;
    return (b - a + 1) / u();
  };
  /** Height of the bright line on the liquid, vh. */
  const surface = (cx) => {
    const { data, width, height } = grab(px(cx) - 0.8 * u(), 85.5 * u(), 1.6 * u(), 12.7 * u(), '.hud-globe');
    let best = 0;
    let at = 0;
    for (let y = 0; y < height; y++) {
      let sum = 0;
      for (let x = 0; x < width; x++) sum += luma(data, (y * width + x) * 4);
      if (sum > best) { best = sum; at = y; }
    }
    return 85.5 + at / u();
  };
  const cap = (font) => {
    ink.font = font;
    return ink.measureText('H').actualBoundingBoxAscent;
  };
  const styleFont = (el) => { const s = getComputedStyle(el); return `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`; };
  /** Longest CSS animation of a card, seconds. */
  const animated = (el) => Math.max(...el.getAnimations({ subtree: true }).map((a) => a.effect.getComputedTiming().endTime / 1000));
  const card = (kind, push) => {
    push();
    frame(2);
    const el = one(`.hud-card-${kind}`);
    const life = until(() => !el.isConnected, 9, 1 / 30) / 1000;
    push();
    frame(2);
    const shown = { el, life, end: animated(el), rect: el.getBoundingClientRect() };
    for (const a of el.getAnimations({ subtree: true })) a.finish();
    return shown;
  };
  const over = (r, x0, y0, x1, y1) => r.width > 0 && r.height > 0 && r.left < x1 * innerWidth && r.right > x0 * innerWidth && r.top < y1 * innerHeight && r.bottom > y0 * innerHeight;
  const click = async (css, type = 'click') => {
    const el = typeof css === 'string' ? one(css) : css;
    el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
    await wait(80);
  };
  const panel = async (id) => { game.openPanel(id); await wait(260); };
  const hexDiff = (a, b) => Math.max(...[1, 3, 5].map((i) => Math.abs(parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16))));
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
  Object.assign(window, { P: {
    Ev, ids, BuffId, EnemyState, EnemyType, Rarity, Slot, Tier, tuning, loot, xpForLevel: levels.xpForLevel, items, rng, toasts, labels, view, game, hud, w, h, e, cam, FRAME, wait, frame, until, one, u, box, X, Y, px, grab, luma, runs,
    solid, mean, gaps, clear, smith, stand, far, foe, skill, reset, slotX, tile, glass, surface, cap, styleFont, card, over, click, panel, hexDiff, rows, measure,
  } });
  stand(...far);
  await wait(200);
  frame(2);
  reset();
}

async function bottomBar() {
  const { Ev, BuffId, Slot, w, h, frame, box, X, Y, px, grab, runs, solid, mean, gaps, stand, far, smith, skill, reset, slotX, tile, glass, surface, u, measure, game } = P;
  const life = '.hud-globe-life';
  const other = '.hud-globe-resource';
  const middle = (r) => [X(r.left + r.width / 2), Y(r.top + r.height / 2)];

  await measure('hud-anchor', () => (box(life).left + box(life).width / 2 + box(other).left + box(other).width / 2) / 2);
  for (const [id, css, cx, cy, d] of [['hud-globe-health', life, -32.5, 91.8, 12.3], ['hud-globe-resource', other, 32.3, 91.9, 12.2]]) {
    await measure(id, () => {
      const [x, y] = middle(box(css));
      const size = glass(cx);
      return [size, [['cx', cx, x, 0.55], ['cy', cy, y, 0.55], ['d', d, size, 0.55]]];
    });
  }
  /** Milliseconds until a level is where it will rest. */
  const settles = (level) => {
    const seen = [];
    for (let i = 0; i < 12; i++) { frame(); seen.push(level()); }
    frame(180);
    const rest = level();
    const at = seen.findIndex((y) => Math.abs(y - rest) < 0.35);
    if (at < 0) throw new Error(`rests at ${rest.toFixed(1)} vh, seen ${seen.map((y) => y.toFixed(1)).join(' ')}`);
    return (at + 1) * (1000 / 60);
  };
  /** Upper edge of what is red in the globe; the band of lost life above it is olive. */
  const redTop = () => {
    const width = Math.round(1.6 * u());
    const { data, height } = grab(px(-32.5) - width / 2, 85.7 * u(), width, 12.3 * u(), '.hud-globe');
    for (let y = 0; y < height; y++) {
      let red = 0;
      for (let p = y * width * 4; p < (y + 1) * width * 4; p += 4) red += data[p] - data[p + 1];
      if (red / width > 34) return 85.7 + y / u();
    }
    return NaN;
  };
  await measure('hud-health-loss', () => {
    frame(30);
    h.hp = w.stats.maxHp * 0.6;
    return settles(redTop);
  });
  await measure('hud-resource-spend', () => {
    reset();
    h.resource = w.stats.maxResource * 0.6;
    return settles(() => surface(32.3));
  });
  reset();

  await measure('hud-slots', () => {
    const found = runs(px(-20), 93.1 * u(), 40 * u(), solid, '.hud-bar:last-of-type').filter(([a, b]) => b - a > 3 * u());
    const col = runs(px(slotX(2)), 89.6 * u(), 7 * u(), solid, '.hud-bar:last-of-type', true)[0];
    return [gaps(found), [
      ['count', 6, found.length, 0], ['w', 5.14, mean(found.map(([a, b]) => (b - a) / u())), 0.1], ['h', 5, (col[1] - col[0]) / u(), 0.1],
      ['cy', 93.1, (col[0] + col[1]) / 2 / u(), 0.1], ...[-14.6, -8.75, -2.9, 2.9, 8.75, 14.6].map((c, i) => [`x${i + 1}`, c, X((found[i][0] + found[i][1]) / 2), 0.1]),
    ]];
  });
  await measure('hud-keycaps', () => {
    const { data } = grab(px(slotX(0)) - 0.75 * u(), 97.1 * u(), 1.5 * u(), 1.5 * u());
    const all = [];
    for (let p = 0; p < data.length; p += 4) all.push([data[p], data[p + 1], data[p + 2]]);
    const lum = ([r, g, b]) => [r, g, b].map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    const l = all.map(lum).sort((a, b) => a - b);
    const face = l[Math.floor(l.length * 0.7)];
    const glyph = l[Math.floor(l.length * 0.03)];
    return (face + 0.05) / (glyph + 0.05);
  });

  const ready = tile(4).l;
  await measure('hud-slot-press', () => {
    w.events.push(Ev.SkillCast, Slot.Basic);
    frame();
    const pressed = tile(4).l;
    let n = 1;
    while (n < 30 && tile(4).l < ready * 0.97) { frame(); n++; }
    return [(1 - pressed / ready) * 100, [['frames', 5, n, 1]]];
  });
  // Every square that can cool down, of both classes: light and dark pictures must behave alike.
  const squares = [[0, Slot.Tactical], [1, Slot.Guard], [2, Slot.Ultimate], [3, Slot.Swap], [5, Slot.Core]];
  const lumas = [];
  const both = async (id, target, tolerance, f) => measure(id, () => {
    const mine = h.classId;
    const extra = [];
    for (const c of [0, 1]) {
      h.classId = c;
      frame(60);
      for (const [i, slot] of squares) extra.push([`class ${c}, square ${i + 1}`, target, f(i, slot), tolerance]);
    }
    h.classId = mine;
    frame(60);
    return [mean(extra.map((r) => r[2])), extra, lumas.join(' ')];
  });
  await both('hud-cooldown', 0.38, 0.07, (i, slot) => {
    const full = tile(i).l;
    skill(slot, 19.6, 39.2, 0);
    window.__ink.words.length = 0;
    frame();
    const text = window.__ink.words.find((t) => /^\d+$/.test(t));
    if (text !== '20') throw new Error(`19.6 s left are written as ${text}`);
    const value = tile(i).l / full;
    skill(slot, 0, 39.2, 1);
    frame(60);
    return value;
  });
  await both('hud-ready-flash', 1.5, 0.25, (i, slot) => {
    skill(slot, 1, 39.2, 0);
    frame();
    skill(slot, 0, 39.2, 1);
    const seen = [];
    for (let k = 0; k < 60; k++) { frame(); seen.push(tile(i).l); }
    lumas.push(Math.round(seen[59]));
    const rest = seen[59];
    const at = (ms) => Math.round((ms / 1000) * 60) - 1;
    if (Math.max(...seen.slice(at(800)).map((v) => Math.abs(v / rest - 1))) > 0.03) throw new Error('not back to normal by 800 ms');
    return Math.max(...seen.slice(at(100), at(400) + 1)) / rest;
  });
  await measure('hud-charges', () => {
    const full = tile(0).l;
    skill(Slot.Tactical, 4, 9, 1, 2);
    frame();
    const value = tile(0).l / full;
    skill(Slot.Tactical, 0, 9, 1, 1);
    frame(60);
    return value;
  });
  await measure('hud-safe-zone', () => {
    const fight = [0, 1, 2, 3, 4, 5].map((i) => tile(i).l);
    stand(smith.x + 1, smith.z + 2);
    const camp = [0, 1, 2, 3, 4, 5].map((i) => tile(i));
    stand(...far);
    const back = [0, 1, 2, 3, 4, 5].map((i) => tile(i).l);
    if (back.some((v, i) => Math.abs(v / fight[i] - 1) > 0.02)) throw new Error('the icons stay grey outside the camp');
    return [mean(camp.map((c, i) => c.l / fight[i])), [['saturation', 0, Math.max(...camp.map((c) => c.s)), 0.08]]];
  });

  await measure('hud-xp', () => {
    game.profile.xp = Math.round(P.xpForLevel(game.profile.level) * 0.6);
    frame(200);
    const col = runs(px(-10), 86.6 * u(), 2.6 * u(), solid, '.hud-bar:last-of-type', true)[0];
    const [from, to] = runs(px(-20), ((col[0] + col[1]) / 2), 40 * u(), solid, '.hud-bar:last-of-type').at(-1);
    return [(col[1] - col[0]) / u(), [['left', -15.8, X(from), 0.2], ['right', 17.4, X(from + (to - from) / 0.6), 0.2], ['cy', 88.7, (col[0] + col[1]) / 2 / u(), 0.2]]];
  });
  await measure('hud-level', () => {
    const at = (y, len, down) => runs(down ? px(-17.7) : px(-21), y * u(), len * u(), (d, p) => d[p + 3] > 120, '.hud-bar:last-of-type', down)[0];
    const row = at(88.1, 5, false);
    const col = at(85, 6, true);
    return [(row[1] - row[0]) / u(), [['cx', -17.7, X((row[0] + row[1]) / 2), 0.3], ['cy', 88.1, (col[0] + col[1]) / 2 / u(), 0.3], ['d', 3.9, (col[1] - col[0]) / u(), 0.3]]];
  });
  await measure('hud-buffs', () => {
    for (const [i, id] of [BuffId.Requiem, BuffId.Aegis, BuffId.Fervour, BuffId.Haste].entries()) { h.buffs[id] = 8 + i; h.buffsMax[id] = 20; }
    frame(2);
    const found = runs(px(-19), 83.2 * u(), 30 * u(), solid, '.hud-bar:last-of-type');
    const col = runs(px(-15.6), 80 * u(), 6 * u(), solid, '.hud-bar:last-of-type', true)[0];
    h.buffs.fill(0);
    frame(2);
    return [gaps(found), [['count', 4, found.length, 0], ['left', -17.4, X(found[0][0]), 0.15], ['size', 3.6, mean(found.map(([a, b]) => (b - a) / u())), 0.15], ['cy', 83.2, (col[0] + col[1]) / 2 / u(), 0.15]]];
  });
  await measure('hud-round-buttons', () => {
    const want = { potion: [-26.9, 84.6], left: [-25.8, 96.4], evade: [26.7, 84.6], portal: [25.4, 96.4] };
    const off = Object.values(want).map(([x, y]) => {
      const fits = (d, p) => d[p + 3] > 200;
      const row = runs(px(x - 3), y * u(), 6 * u(), fits, '.hud-bar:last-of-type').sort((a, b) => b[1] - b[0] - (a[1] - a[0]))[0];
      const col = runs(px(x), (y - 3) * u(), Math.min(6, 100 - y + 3) * u(), fits, '.hud-bar:last-of-type', true).sort((a, b) => b[1] - b[0] - (a[1] - a[0]))[0];
      return Math.hypot(X((row[0] + row[1]) / 2) - x, (col[0] + col[1]) / 2 / u() - y);
    });
    return Math.max(...off);
  });
}

async function enemyBars() {
  const { Ev, EnemyState, EnemyType, Tier, tuning, w, e, cam, frame, until, one, X, px, runs, clear, foe, u, measure } = P;
  const red = (d, p) => d[p] > 60 && d[p] > 2.4 * d[p + 1] && d[p] > 2.4 * d[p + 2];
  const top = '.hud-top';

  const boss = foe(EnemyType.Boss, Tier.Boss, 1);
  await measure('hud-boss-timing', () => {
    e.state[boss] = EnemyState.Chase;
    w.boss = boss;
    const inMs = until(() => !one(top).hidden && getComputedStyle(one(top)).opacity === '1', 2);
    frame(4);
    w.boss = -1;
    e.life[boss] = 0;
    const outMs = until(() => one(top).hidden, 3);
    e.life[boss] = 1;
    w.boss = boss;
    frame(4);
    return [inMs, [['outMs', 500, outMs, 100]]];
  });
  await measure('hud-boss-bar', () => {
    const [from, to] = [(r) => r[0][0], (r) => r.at(-1)[1]].map((f) => f(runs(px(-28), 4.7 * u(), 56 * u(), red, top)));
    // Beside the marks, the bell and the rails.
    const col = runs(px(-19), 3 * u(), 2.7 * u(), red, top, true)[0];
    const all = runs(px(0), 0, 11 * u(), (d, p) => d[p + 3] > 60, top, true).at(-1)[1];
    return [(to - from) / u(), [['cx', 0, X((from + to) / 2), 0.2], ['top', 3.75, col[0] / u(), 0.2], ['h', 1.3, (col[1] - col[0]) / u(), 0.2], ['bottom of the block', 8.6, all / u(), 0.3]]];
  });
  await measure('hud-boss-marks', () => {
    // Above the fill only the marks are red.
    const found = runs(px(-22.9), 3.3 * u(), 45.8 * u(), red, top).map(([a, b]) => ((X((a + b) / 2) + 22.9) / 45.8) * 100);
    const want = tuning.BOSS.phases.slice(1).map((v) => v * 100).sort((a, b) => a - b);
    if (found.length !== want.length) throw new Error(`${found.length} marks for ${want.length} phases`);
    return Math.max(...found.map((v, i) => Math.abs(v - want[i])));
  });
  await measure('hud-boss-stagger', () => {
    e.stagger[boss] = 0.5;
    frame(2);
    const lit = (d, p) => d[p] > 90 && d[p + 1] > 86;
    const found = runs(px(-22), 6 * u(), 44 * u(), lit, top);
    const col = runs(px(-6), 5 * u(), 1.45 * u(), lit, top, true)[0];
    return [Math.abs(-X(found[0][0]) - X(found.at(-1)[1])), [['top', 5.8, col[0] / u(), 0.1], ['h', 0.42, (col[1] - col[0]) / u(), 0.1]]];
  });

  clear();
  await measure('hud-target-bar', () => {
    const i = foe(EnemyType.Hauler, Tier.Elite, 0.5);
    w.events.push(Ev.EnemyHit, i, 0, e.x[i], e.z[i]);
    frame(3);
    const [from, to] = runs(px(-20), 3.55 * u(), 40 * u(), (d, p) => d[p + 3] > 225, top)[0];
    const col = runs(px(-14.9), 2.9 * u(), 3 * u(), (d, p) => d[p + 3] > 225, top, true)[0];
    return [(to - from) / u(), [['cx', 0, X((from + to) / 2), 0.2], ['top', 3.3, col[0] / u(), 0.2], ['h', 1.95, (col[1] - col[0]) / u(), 0.2]]];
  });

  /** Where the bar of an enemy lies: its frame is the only #050607 around it. */
  const barOf = (i) => {
    const p = {};
    cam.worldToScreen(e.x[i], tuning.ENEMIES[e.type[i]].height * e.scale[i] + e.y[i], e.z[i], p);
    const edge = (d, q) => d[q + 3] === 255 && d[q] === 5 && d[q + 1] === 6 && d[q + 2] === 7;
    for (let y = p.y - 3 * u(); y < p.y + u(); y++) {
      const [r] = runs(p.x - 8 * u(), y, 16 * u(), edge, '.hud-overlay').filter(([a, b]) => b - a > 3 * u());
      if (r) return { left: r[0], right: r[1], y: Math.round(y), column: runs(r[0], y - 1, 3 * u(), edge, '.hud-overlay', true)[0] };
    }
    throw new Error('no bar over the enemy');
  };
  clear();
  const husk = foe(EnemyType.Husk, Tier.Normal, 0.5);
  await measure('hud-world-bars', () => {
    frame(20);
    const b = barOf(husk);
    const rim = 2 * Math.max(1, Math.round(u() * 0.13));
    return [(b.right - b.left - rim) / u(), [['h', 0.8, (b.column[1] - b.column[0] - rim) / u(), 0.15]]];
  });
  await measure('hud-enemy-trail', () => {
    e.hp[husk] = e.maxHp[husk];
    e.hp[husk] -= 1e-3 * e.maxHp[husk];
    w.events.push(Ev.EnemyHit, husk, 0, e.x[husk], e.z[husk]);
    frame(30);
    const b = barOf(husk);
    e.hp[husk] = e.maxHp[husk] * 0.35;
    w.events.push(Ev.EnemyHit, husk, 0, e.x[husk], e.z[husk]);
    const tail = () => {
      const world = runs(b.left, b.y + 0.5 * u(), b.right - b.left, (d, p) => d[p] === 0x5b && d[p + 1] === 0x0d && d[p + 2] === 0x0a, '.hud-overlay');
      const upper = runs(px(-15.3), 4.3 * u(), 30.6 * u(), (d, p) => d[p] === 0x3d && d[p + 1] === 0x04 && d[p + 2] === 0x08, top);
      return [...world, ...upper].length;
    };
    frame();
    if (!tail()) throw new Error('the hit leaves no tail');
    return until(() => tail() === 0, 2) + 1000 / 60;
  });
  clear();
}

async function sidePanel() {
  const { w, frame, one, box, Y, u, mean, measure } = P;
  const s = w.director;
  const old = { objective: s.objective, breather: s.breather, wave: s.wave };
  await measure('hud-minimap', () => {
    const r = box('.hud-map');
    return [r.width / u(), [['h', 19.4, r.height / u(), 0.4], ['top', 4.4, Y(r.top), 0.4], ['right', 2.4, (innerWidth - r.right) / u(), 0.4]]];
  });
  /** The lines of text an element shows, without its padding. */
  const inked = (el) => {
    if (!el.checkVisibility() || !el.textContent) return [];
    const range = document.createRange();
    range.selectNodeContents(el);
    return [...range.getClientRects()].filter((r) => r.width > 1);
  };
  await measure('hud-zone-line', () => {
    const [r] = inked(one('.hud-zone'));
    return [Y(r.bottom), [['cy', 1.9, Y(r.top + r.height / 2), 0.2], ['font', 1.95, parseFloat(getComputedStyle(one('.hud-zone')).fontSize) / u(), 0.2]]];
  });
  await measure('hud-tier-row', () => { const r = box('.hud-tier'); return [Y(r.top + r.height / 2), [['h', 3.3, r.height / u(), 0.4]]]; });
  s.objective = 3;
  s.breather = 74;
  s.wave = 4;
  P.game.profile.bestWave ||= 7;
  frame(40);
  await P.wait(1300);
  await measure('hud-tracker', () => {
    const rights = [...document.querySelectorAll('.hud-goal, .hud-row')].map((el) => Math.max(...inked(el).map((r) => r.right))).filter(Number.isFinite);
    if (rights.length < 2) throw new Error(`${rights.length} lines in the tracker`);
    return [(Math.max(...rights) - Math.min(...rights)) / u(), [['right', 4.6, (innerWidth - mean(rights)) / u(), 0.4], ['top', 31, Y(inked(one('.hud-goal'))[0].top), 0.8]]];
  });
  await measure('hud-event-timer', () => { const r = box('.hud-timer'); return [r.width / u(), [['h', 2.4, r.height / u(), 0.4]], one('.hud-timer b').textContent]; });
  Object.assign(s, old);
  frame(40);
}

async function messages() {
  const { Ev, EnemyType, Tier, toasts, w, frame, until, one, box, X, Y, u, card, cap, styleFont, over, clear, foe, measure } = P;
  const { Toast } = toasts;
  const toast = (id, b = 0) => () => w.events.push(Ev.Toast, id, b, 0, 0, 0, 0, 4798, 1240);
  /** The card must have faded before it is taken away, and must not stand around invisible for long. */
  const timed = (c) => { if (c.end > c.life + 0.05 || c.end < c.life - 0.3) throw new Error(`faded at ${c.end.toFixed(2)} s, gone at ${c.life.toFixed(2)} s`); return c.life; };
  frame(400, 1 / 30);
  let c = card('side', toast(Toast.EliteSlain));
  const side = c;
  await measure('hud-toast', () => {
    if (over(side.rect, 0.4, 0, 0.6, 1)) throw new Error('covers the central 20 % of the screen');
    return [(side.rect.left / innerWidth) * 100, [['top', 48, Y(side.rect.top), 1], ['w', 45, side.rect.width / u(), 1], ['title cap', 1.67, cap(styleFont(one('.hud-card-side .hud-card-title'))) / u(), 0.1], ['kicker cap', 1.15, cap(styleFont(one('.hud-card-side .hud-card-kicker'))) / u(), 0.1]]];
  });
  await measure('hud-toast-timing', () => timed(side));
  frame(400, 1 / 30);
  await measure('hud-zone-reveal', () => {
    c = card('zone', () => { w.events.push(Ev.ZoneEnter, 0); w.events.push(Ev.ZoneEnter, 1); });
    return [timed(c), [['cy', 55.5, Y(c.rect.top + c.rect.height / 2), 1], ['cap', 1.4, cap(styleFont(one('.hud-card-zone .hud-card-title'))) / u(), 0.15]]];
  });
  await measure('hud-top-message', () => {
    c = card('line', toast(Toast.Ambush));
    return [timed(c), [['top', 11.4, Y(c.rect.top), 1], ['w', 49.4, c.rect.width / u(), 1]]];
  });
  frame(400, 1 / 30);
  await measure('hud-big-banner', () => {
    c = card('big', toast(Toast.WaveCleared, 4));
    timed(c);
    return [cap(styleFont(one('.hud-card-big .hud-card-title'))) / u(), [['w', 74.6, c.rect.width / u(), 1], ['life', 5.5, c.life, 0.5], ['bottom of the medal', 21, Y(box('.hud-card-big .hud-card-medal').bottom), 1]]];
  });
  frame(400, 1 / 30);
  await measure('hud-centre-popup', () => {
    const i = foe(EnemyType.Boss, Tier.Boss, 1);
    c = card('boss', () => { w.boss = -1; frame(); w.boss = i; });
    timed(c);
    const buffs = 81.4;
    if (Y(c.rect.bottom) > buffs) throw new Error('covers the buff row');
    return [Y(c.rect.bottom), [['w', 47.6, c.rect.width / u(), 1]]];
  });
  await measure('hud-subtitle', () => {
    c = card('speech', () => w.events.push(Ev.BossPhase, w.boss, 1));
    timed(c);
    const plate = box('.hud-card-speech .hud-card-title');
    const name = box('.hud-card-speech .hud-card-kicker');
    return [Y(plate.bottom), [['cx', 0, X(plate.left + plate.width / 2), 0.4], ['line', 77.1, Y(plate.top + plate.height / 2), 0.4], ['plate', 3.5, plate.height / u(), 0.4], ['name', 74, Y(name.top + name.height / 2), 0.6]]];
  });
  clear();
  // Messages at the top wait for each other: the one of the boss phase has to go first.
  frame(400, 1 / 30);
  await measure('hud-level-up', () => {
    c = card('level', () => w.events.push(Ev.LevelUp, 38));
    timed(c);
    const r = box('.hud-card-level .hud-card-title');
    return [Y(r.top + r.height / 2), [['cap', 1.8, cap(styleFont(one('.hud-card-level .hud-card-title'))) / u(), 0.1], ['life', 3.5, c.life, 0.5]]];
  });
  await measure('hud-log', () => {
    for (let k = 0; k < 9; k++) w.events.push(Ev.LevelUp, 30 + k);
    w.events.push(Ev.LootPickup, 0, 0, 0, 0, 0, 0, 120, P.ids.LootKind.Gold);
    w.events.push(Ev.LootPickup, 0, 0, 0, 0, 0, 0, 80, P.ids.LootKind.Gold);
    frame(2);
    const lines = [...document.querySelectorAll('.hud-log p')].filter((p) => p.checkVisibility());
    if (lines.length !== 6) throw new Error(`${lines.length} lines`);
    if (lines.at(-1).textContent !== '+200 gold') throw new Error(`coins read "${lines.at(-1).textContent}"`);
    const r = box('.hud-log');
    const s = getComputedStyle(one('.hud-log'));
    return [(r.right / innerWidth) * 100, [['left', 1.2, (r.left / innerWidth) * 100, 0.2], ['bottom', 6, 100 - Y(r.bottom), 0.2], ['font', 1.8, parseFloat(s.fontSize) / u(), 0.2], ['line', 2.14, parseFloat(s.lineHeight) / u(), 0.2]]];
  });
  await measure('loot-tray', () => {
    const { Gold } = P.ids.LootKind;
    frame(600, 1 / 30);
    w.events.push(Ev.LootPickup, 0, 0, 0, 0, 0, 0, 40, Gold);
    frame(60);
    w.events.push(Ev.LootPickup, 0, 0, 0, 0, 0, 0, 60, Gold);
    frame();
    const cells = [...document.querySelectorAll('.hud-pick')].filter((el) => el.checkVisibility());
    if (cells.length !== 1 || cells[0].textContent !== '100') throw new Error('the same find does not count up');
    for (const a of cells[0].getAnimations()) a.finish();
    const r = cells[0].getBoundingClientRect();
    const [num] = cells[0].getElementsByTagName('b');
    // Pixels of a number outside its cell, for sums that a run really brings.
    const out = Math.max(...[1240, 9940, 32600, 130000].map((sum, k, all) => {
      w.events.push(Ev.LootPickup, 0, 0, 0, 0, 0, 0, sum - (all[k - 1] ?? 100), Gold);
      frame();
      const n = num.getBoundingClientRect();
      return Math.max(0, r.left - n.left, n.right - r.right, r.top - n.top, n.bottom - r.bottom - 0.4 * u());
    }));
    const life = until(() => !cells[0].checkVisibility(), 8, 1 / 30) / 1000;
    return [life, [['cell', 3.9, r.width / u(), 0.1], ['cy', 71.4, Y(r.top + r.height / 2), 0.3], ['left', -39, X(r.left), 0.3], ['number outside of its cell, px', 0, out, 0]]];
  });
  await measure('hud-clear-centre', () => {
    frame(300, 1 / 30);
    const found = [...document.querySelectorAll('.hud > *, .hud-side > *')].filter((el) => !el.matches('.hud-overlay, .hud-card, .hud-side') && el.checkVisibility({ opacityProperty: true }) && over(el.getBoundingClientRect(), 0.25, 0.25, 0.75, 0.75));
    return [found.length, [], found.map((el) => el.className).join(' ')];
  });
}

async function groundLoot() {
  const { Rarity, loot, items, rng, labels, view, hud, w, h, frame, u, hexDiff, clear, FRAME, measure } = P;
  const l = w.loot;
  const drop = (k, x, z, rarity) => loot.dropItem(w, x, z, items.generateItem(new rng.Rng(20 + k), 30, rarity, k % 5, 900 + k, h.classId));
  const none = () => { for (let i = 0; i < l.cap; i++) l.active[i] = 0; w.lootItems.clear(); frame(2); };
  const label = (i) => { const row = hud.labels.owner.indexOf(i); return row < 0 ? 0 : hud.labels.alpha[row]; };
  clear();
  none();
  await measure('loot-label-time', () => {
    const i = drop(0, h.x + 1, h.z, Rarity.Rare);
    l.t[i] = 0;
    let beam = NaN;
    for (let n = 0; n < 240; n++) {
      l.t[i] += FRAME;
      frame();
      if (Number.isNaN(beam) && l.t[i] >= view.BEAM_START) beam = l.t[i] - FRAME;
      if (label(i) >= 1) return [(l.t[i] - beam) * 1000];
    }
    throw new Error('no label');
  });
  none();
  await measure('loot-label-geometry', () => {
    for (let k = 0; k < 10; k++) {
      const x = h.x - 1 + (k % 4) * 0.5;
      const z = h.z - 1 + Math.floor(k / 4) * 0.4;
      const i = drop(k, x, z, k % 5);
      // A heap, not wherever the throw takes them: only labels in each other's way show the pitch.
      l.x[i] = x;
      l.z[i] = z;
      l.t[i] = 5;
    }
    frame(90);
    const t = hud.labels;
    const plates = [];
    t.owner.forEach((o, r) => { if (o >= 0) plates.push([t.cx[r] - t.width[r] / 2, t.cy[r] + t.lift[r] - t.rowH / 2, t.width[r], t.rowH]); });
    if (plates.length !== 10) throw new Error(`${plates.length} labels for 10 items`);
    let pairs = 0;
    plates.forEach((a, i) => plates.slice(i + 1).forEach((b) => { if (a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] - 0.5 && b[1] < a[1] + a[3] - 0.5) pairs++; }));
    const pitch = Math.min(...plates.flatMap((a, i) => plates.slice(i + 1).filter((b) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2]).map((b) => Math.abs(a[1] - b[1]))));
    return [pairs, [['plate', 2.4, t.rowH / u(), 0.15], ['pitch', 2.7, pitch / u(), 0.15]]];
  });
  none();
  await measure('loot-rarity-colours', () => {
    const want = ['#e9e1de', '#88aebe', '#dfda80', '#d08a4a', '#7fccb8'];
    const css = getComputedStyle(document.documentElement);
    return Math.max(...want.flatMap((c, i) => [hexDiff(c, labels.RARITY_COLORS[i]), hexDiff(c, css.getPropertyValue(`--rarity-${i}`).trim())]));
  });
}

async function panels() {
  const { game, box, one, u, wait, click, panel, h, measure, items, rng } = P;
  game.profile.inventory[0] ??= items.generateItem(new rng.Rng(4), 20, 2, 0, 77, h.classId);
  const x = P.cam.x;
  await panel('character');
  await measure('hud-panel', () => {
    const r = box('.dock');
    if (P.cam.x !== x) throw new Error('the camera moved');
    return [(r.width / innerWidth) * 100, [['w', 63.5, r.width / u(), 1], ['h', 100, r.height / u(), 1], ['right', 0.7, (innerWidth - r.right) / u(), 1]]];
  });
  await measure('hud-inventory-grid', () => {
    const cells = [...document.querySelectorAll('.grid-inventory .cell')].map((c) => c.getBoundingClientRect());
    const [a, b] = cells;
    const cols = cells.filter((c) => Math.abs(c.top - a.top) < 2).length;
    return [a.width / a.height, [['cols', 11, cols, 0], ['rows', 3, cells.length / cols, 0], ['w', 4.8, a.width / u(), 0.15], ['h', 7.2, a.height / u(), 0.15], ['pitch x', 5.1, (b.left - a.left) / u(), 0.15], ['pitch y', 7.5, (cells[cols].top - a.top) / u(), 0.15]]];
  });
  await measure('hud-tooltip', async () => {
    one('.grid-inventory .cell').dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
    await wait(200);
    return box('.card').width / u();
  });
  await panel('settings');
  await measure('hud-choice-dialog', async () => {
    await click([...document.querySelectorAll('.form-in .btn')].at(-1));
    const r = box('.dialog.confirm');
    await click('.dialog.confirm .btn');
    if (document.querySelector('.dialog.confirm')) throw new Error('"Keep it" does not close the dialog');
    await panel('pause');
    return [r.width / u(), [['pause menu', 47.8, box('.dialog.menu').width / u(), 1], ['centre', 0, P.X(r.left + r.width / 2), 0.2]]];
  });
  await panel('skills');
  await measure('hud-skill-tree', () => {
    const size = (kind) => one(`.node.${kind}`).getBoundingClientRect().width;
    return [size('mod') / size('hub'), [['upgrade / hub', 0.4, size('passive') / size('hub'), 0.05]]];
  });
  await panel(null);
}

/** Every text of the HUD at 1280x720: what the canvases wrote since the last layout, and all elements, shown or not. */
async function typeScale() {
  const { cap, styleFont, measure } = P;
  await measure('hud-type-scale', () => {
    const list = [...window.__ink.fonts.values()].filter((f) => !/Gill Sans/.test(f.font)).map((f) => ({ cap: cap(f.font) * f.scale, text: f.text }));
    for (const el of document.querySelectorAll('.hud *')) {
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (own) list.push({ cap: cap(styleFont(el)), text: `${el.className} ${el.textContent.slice(0, 24)}` });
    }
    list.sort((a, b) => a.cap - b.cap);
    return [list[0].cap, [], `${list.length} texts, smallest: ${[...new Set(list.map((t) => t.text))].slice(0, 3).join(' | ')}`];
  });
}

/** Brings everything on screen that writes text: bars with traits, cards, numbers, the large map. */
async function texts() {
  const { Ev, EnemyType, Tier, toasts, ids, loot, items, rng, hud, w, h, e, frame, foe } = P;
  const { Toast } = toasts;
  const i = foe(EnemyType.Oathbound, Tier.Elite, 0.6);
  e.affix[i] = ids.Affix.Frozen | ids.Affix.Shielded;
  e.seed[i] += 0.01;
  w.events.push(Ev.EnemyHit, i, 0, e.x[i], e.z[i], 0, 0, 1240);
  loot.dropItem(w, h.x + 1, h.z, items.generateItem(new rng.Rng(3), 30, 3, 1, 990, h.classId));
  hud.setLabels(true);
  hud.toggleMap(true);
  frame(60);
  hud.toggleMap(false);
  h.buffs[ids.BuffId.Fervour] = 8;
  h.buffsMax[ids.BuffId.Fervour] = 9;
  h.killStreak = 12;
  h.cooldown[ids.Slot.Ultimate] = 12;
  h.cooldownMax[ids.Slot.Ultimate] = 30;
  h.charges[ids.Slot.Ultimate] = 0;
  w.tier.index = 3;
  for (const id of Object.values(Toast)) w.events.push(Ev.Toast, id, 4, 0, 0, 0, 0, 4798, 1240);
  w.events.push(Ev.LevelUp, 38);
  w.events.push(Ev.ZoneEnter, 1);
  w.events.push(Ev.SkillDenied, ids.Slot.Core, 0, 0, 0, 0, 0, 1);
  frame(40);
  const b = foe(EnemyType.Boss, Tier.Boss, 0.6);
  w.boss = b;
  w.events.push(Ev.BossPhase, b, 2);
  frame(2);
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

const server = await createServer({ server: { port: 0, hmr: false, watch: null }, logLevel: 'error' });
await server.listen();
const { port } = server.httpServer.address();
const browser = await launch();
let failed = 1;
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const problems = watch(page);
  await page.addInitScript(spy);
  await page.goto(`http://localhost:${port}/?test=1${args.includes('--gl') ? '&gl=1' : ''}`, { waitUntil: 'load' });
  await page.waitForFunction('window.__game && window.__game.loading >= 1 && window.__game.panel === "title"', null, { timeout: 60000 });
  await page.evaluate(() => __game.openPanel(null));
  await page.evaluate(setup);
  for (const part of [bottomBar, enemyBars, sidePanel, messages, groundLoot, panels]) await page.evaluate(part);

  const width = () => page.evaluate(() => P.box('.hud-globe-life').width);
  const small = await width();
  const resize = async (w, h) => { await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(260); await page.evaluate(() => P.frame(3)); };
  await resize(1920, 1080);
  const scale = (await width()) / small;
  await page.evaluate((v) => P.rows.push({ id: 'hud-scale', value: v, extra: [], note: '' }), scale);
  // A new layout writes every text again, now without those of the title.
  await page.evaluate(() => window.__ink.fonts.clear());
  await resize(1280, 720);
  await page.evaluate(texts);
  await page.evaluate(typeScale);
  const rows = await page.evaluate(() => P.rows);

  const result = targets.map((t) => {
    const { check, min = -Infinity, max = Infinity } = t.acceptance;
    const row = rows.find((r) => r.id === t.id) ?? { value: NaN, extra: [], note: 'not measured' };
    const measured = Number.isFinite(row.value) ? row.value : null;
    const details = row.extra.map(([name, target, value, tolerance]) => ({ name, target, measured: round(value), tolerance, pass: Math.abs(value - target) <= tolerance + Math.min(0.005, tolerance * 0.02) }));
    return { id: t.id, target: t.target, min: t.acceptance.min, max: t.acceptance.max, measured: measured === null ? null : round(measured), pass: measured !== null && measured >= min - 1e-6 && measured <= max + 1e-6, details, note: row.note, check };
  });
  print(result);
  const misses = result.filter((r) => !r.pass);
  const off = result.flatMap((r) => r.details.filter((d) => !d.pass));
  const backend = await page.evaluate(() => __game.backend);
  console.log(`\n${backend}: ${result.length - misses.length} of ${result.length} targets pass, ${off.length} of ${result.flatMap((r) => r.details).length} details are outside their tolerance.`);
  for (const p of problems) console.log(`[${p.kind}] ${p.text}`);
  const file = opt('json', 'artifacts/parity/hud.json');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ size: '1280x720', backend, targets: result.length, passed: result.length - misses.length, problems, result }, null, 2)}\n`);
  // A warning about somebody's model says nothing about the HUD; an error does.
  failed = misses.length || off.length || problems.some((p) => p.kind !== 'warning') ? 1 : 0;
} finally {
  await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 3000))]);
  await Promise.race([server.close(), new Promise((r) => setTimeout(r, 2000))]);
}
process.exit(failed);
