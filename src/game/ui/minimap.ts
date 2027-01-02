import { CellType, type ContractDef, type LevelDef, type StationKind } from '@/contracts/level';
import type { GameApi } from '../api';
import { CELL, TAU } from '../core/constants';
import { BellState, ContractState, EnemyType, FallenState, Life, Tier } from '../core/ids';
import { clamp01, lerp } from '../core/math';
import { shapeOf, toneOf } from '../core/pad-print';
import { contractMark } from '../sim/contracts';
import { ChestState, Encounter, Objective } from '../sim/director';
import { gateOpen } from '../sim/nav';
import { CONTRACT_GROUP, type World } from '../sim/world';
import { TIERS } from '../systems/tiers';
import { BELL_RGB, STANDING_BELL } from './bell-words';
import { BOSS_WORDS, type BossWords } from './boss-words';
import { CANDLE_WORDS, CANDLES_HELD } from './candle-words';
import { CONTRACT_MARK, CONTRACT_ROWS, CONTRACT_WORDS, contractRows, RINGERS_ASK } from './contract-words';
import { css, fbm, FONT, iconCanvas, makeCanvas, noise2, paintGlyph, paintLit, type Ctx, type Rgb } from './icons';
import type { Look } from './look';
import { STATION_NAMES } from './loot-labels';
import type { Frame } from './nameplates';
import { wispLine } from './wisp-words';

/** Units of 1 % of the screen height. ref: hud.md minimap. */
const MAP = { w: 26.5, h: 19.4 } as const;
/** Metres across the small map. */
const SPAN = 46;
/** `head` and `foot` are kept free for the name of the level and the legend. */
const BIG = { w: 112, h: 78, head: 7, foot: 8 } as const;
/** Cells the hero sees around him; walls stop the sight. */
const SIGHT = 19;
/** Pixels of the explored mask per cell, and how far a seen cell uncovers its surroundings, in cells. */
const MASK = 2;
const UNCOVER = 1.7;
const RATE = 1 / 30;
const ICON_SIZE = 2.7;
/** The mark of the contract, in sizes of an icon, and how far above its place. */
const MARK = { size: 1.25, over: 0.6 } as const;

const STATION_ICON: Readonly<Record<StationKind, string>> = { smith: 'smith', stash: 'stash', waypoint: 'waypoint', exit: 'exit', shrine: 'shrine', chest: 'chest', basin: 'basin' };
type LegendRow = readonly (readonly [icon: string, name: string])[];
const LEGEND: readonly LegendRow[] = [
  [['elite', 'Champion'], ['boss', 'Great Enemy'], ['gate', 'Sealed Gate'], ['bell', STANDING_BELL], ['contract', CONTRACT_MARK], ['fallen', 'Your Headstone']],
  (['smith', 'stash', 'waypoint', 'shrine', 'basin', 'chest', 'exit'] as const).map((k) => [STATION_ICON[k], STATION_NAMES[k]]),
];

/** Two lines under the large map: who may be there, and the places. A bell, a contract and his own stone (`fallen`) only where there is one. */
export const legendOf = (l: LevelDef, fallen = false): readonly LegendRow[] =>
  LEGEND.map((row) => row.filter(([icon]) => (icon !== 'bell' || l.bells?.length) && (icon !== 'contract' || l.contract) && (icon !== 'fallen' || fallen)));

/** Map in the corner and its large copy. North (-z) is up. Ground appears where the hero has been. */
export class Minimap {
  readonly el = document.createElement('div');
  readonly big = document.createElement('div');
  private readonly small: Ctx = makeCanvas(1, 1);
  private readonly large: Ctx = makeCanvas(1, 1);
  private readonly work: Ctx = makeCanvas(1, 1);
  private readonly workBig: Ctx = makeCanvas(1, 1);
  private paper: HTMLCanvasElement | null = null;
  private paperBig: HTMLCanvasElement | null = null;
  private words: HTMLCanvasElement | null = null;
  /** The legend names his headstone. */
  private named = false;
  /** Enemies worth a mark. */
  private marks: Readonly<Record<string, HTMLCanvasElement>> = {};
  /** A standing bell in the light of its rule, by BellRule. */
  private bells: readonly HTMLCanvasElement[] = [];
  private level: LevelDef | null = null;
  /** Whole level drawn once, `ink` pixels per cell, and the explored cells as alpha. */
  private drawn: HTMLCanvasElement | null = null;
  private ink = 1;
  private mask: Ctx = makeCanvas(1, 1);
  private seen = new Uint8Array(0);
  private stamp = new Uint16Array(0);
  private queue = new Int32Array(0);
  private turn = 0;
  private lastCell = -1;
  private wait = 0;
  private u = 7.2;
  private open = false;
  private arrow: HTMLCanvasElement | null = null;
  private readonly at = { x: 0, z: 0 };

  constructor(parent: HTMLElement, private readonly look: Look) {
    this.el.className = 'hud-map';
    this.el.append(this.small.canvas);
    this.big.className = 'hud-bigmap';
    this.big.hidden = true;
    this.big.append(this.large.canvas);
    parent.append(this.el, this.big);
  }

  resize(u: number): void {
    this.u = u;
    for (const c of [this.small, this.work]) {
      c.canvas.width = Math.round(MAP.w * u);
      c.canvas.height = Math.round(MAP.h * u);
    }
    for (const c of [this.large, this.workBig]) {
      c.canvas.width = Math.round(BIG.w * u);
      c.canvas.height = Math.round(BIG.h * u);
    }
    this.paper = paintParchment(this.small.canvas.width, this.small.canvas.height, u, 3);
    // Painted now, while the game loads: at the first look on the map it would cost four frames.
    this.paperBig = paintParchment(this.large.canvas.width, this.large.canvas.height, u, 9);
    this.words = null;
    const a = makeCanvas(3 * u, 3 * u, true);
    a.shadowColor = 'rgba(0,0,0,0.9)';
    a.shadowBlur = 0.4 * u;
    paintGlyph(a, 'hero', 0.45 * u, 0.45 * u, 2.1 * u, [255, 255, 250], [206, 208, 200], null, 7);
    this.arrow = a.canvas;
    if (this.bells.length === 0) this.bells = BELL_RGB.map(paintBell);
    this.recolor();
    this.wait = RATE;
    this.lastCell = -1;
  }

  /** The colours of danger were changed. */
  recolor(): void {
    this.marks = { elite: this.look.mapMark('elite'), boss: this.look.mapMark('boss') };
    this.words = null;
  }

  setLevel(level: LevelDef): void {
    if (level === this.level) return;
    this.level = level;
    const n = level.w * level.h;
    this.seen = new Uint8Array(n);
    this.stamp = new Uint16Array(n);
    this.queue = new Int32Array(n);
    this.turn = 0;
    this.lastCell = -1;
    this.ink = Math.max(2, Math.min(6, Math.floor(3072 / Math.max(level.w, level.h))));
    this.drawn = drawLevel(level, this.ink);
    this.words = null;
    // Drawn at once, behind the loading screen: the first look at a mark paints it.
    this.wait = RATE;
    this.mask = makeCanvas(level.w * MASK, level.h * MASK);
    this.mask.scale(MASK, MASK);
    this.mask.fillStyle = '#fff';
  }

  toggle(open = !this.open): void {
    if (open === this.open) return;
    this.open = open;
    this.big.hidden = !open;
    this.wait = RATE;
  }
  get isOpen(): boolean {
    return this.open;
  }

  update(w: World, dt: number, alpha: number): void {
    this.setLevel(w.level);
    this.wait += dt;
    if (this.wait < RATE) return;
    this.wait %= RATE;
    const h = w.hero;
    const hx = lerp(h.px, h.x, alpha);
    const hz = lerp(h.pz, h.z, alpha);
    this.explore(w, hx, hz);
    if (!this.paper) return;
    const scale = this.small.canvas.width / SPAN;
    this.render(this.small, this.work, this.paper, w, hx, hz, h.yaw, hx, hz, scale, ICON_SIZE, 0);
    if (!this.open || !this.paperBig) return;
    const l = w.level;
    const fit = Math.min((this.large.canvas.width - 6 * this.u) / (l.w * CELL), ((BIG.h - BIG.head - BIG.foot) * this.u) / (l.h * CELL));
    this.render(this.large, this.workBig, this.paperBig, w, hx, hz, h.yaw, l.originX + (l.w * CELL) / 2, l.originZ + (l.h * CELL) / 2, fit, ICON_SIZE * 1.15, ((BIG.head - BIG.foot) / 2) * this.u);
    const lies = w.fallen.state === FallenState.Lies;
    if (lies !== this.named) this.words = null;
    this.named = lies;
    this.words ??= this.legend(l);
    this.large.drawImage(this.words, 0, 0);
  }

  /** Flood fill over open cells within sight; walls next to them show up too. */
  private explore(w: World, x: number, z: number): void {
    const l = w.level;
    const cx = Math.floor((x - l.originX) / CELL);
    const cz = Math.floor((z - l.originZ) / CELL);
    const start = cz * l.w + cx;
    if (start === this.lastCell || cx < 0 || cz < 0 || cx >= l.w || cz >= l.h) return;
    this.lastCell = start;
    if (++this.turn > 65000) {
      this.stamp.fill(0);
      this.turn = 1;
    }
    const { stamp, queue, turn, mask } = this;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    stamp[start] = turn;
    mask.beginPath();
    while (head < tail) {
      const at = queue[head++]!;
      const ax = at % l.w;
      const az = (at / l.w) | 0;
      if (!this.seen[at]) {
        this.seen[at] = 1;
        mask.moveTo(ax + 0.5 + UNCOVER, az + 0.5);
        mask.arc(ax + 0.5, az + 0.5, UNCOVER, 0, TAU);
      }
      const type = l.cells[at]!;
      if (at !== start && (type === CellType.Wall || type === CellType.Void)) continue;
      for (let k = 0; k < 4; k++) {
        const nx = ax + (k === 0 ? 1 : k === 1 ? -1 : 0);
        const nz = az + (k === 2 ? 1 : k === 3 ? -1 : 0);
        if (nx < 0 || nz < 0 || nx >= l.w || nz >= l.h) continue;
        const to = nz * l.w + nx;
        if (stamp[to] === turn || (nx - cx) ** 2 + (nz - cz) ** 2 > SIGHT * SIGHT) continue;
        stamp[to] = turn;
        queue[tail++] = to;
      }
    }
    mask.fill();
  }

  private known(l: LevelDef, x: number, z: number): boolean {
    const cx = Math.floor((x - l.originX) / CELL);
    const cz = Math.floor((z - l.originZ) / CELL);
    return cx >= 0 && cz >= 0 && cx < l.w && cz < l.h && this.seen[cz * l.w + cx] === 1;
  }

  /** `mx, mz` is the world point at the middle of the picture, `scale` pixels per metre. */
  private render(c: Ctx, work: Ctx, paper: HTMLCanvasElement, w: World, hx: number, hz: number, yaw: number, mx: number, mz: number, scale: number, icon: number, shift: number): void {
    const l = w.level;
    const W = c.canvas.width;
    const H = c.canvas.height;
    const ox = W / 2 - (mx - l.originX) * scale;
    const oz = H / 2 + shift - (mz - l.originZ) * scale;
    const lw = l.w * CELL * scale;
    const lh = l.h * CELL * scale;
    work.globalCompositeOperation = 'copy';
    work.imageSmoothingQuality = 'high';
    work.drawImage(this.drawn!, ox, oz, lw, lh);
    work.globalCompositeOperation = 'destination-in';
    work.drawImage(this.mask.canvas, ox, oz, lw, lh);
    c.globalCompositeOperation = 'copy';
    c.drawImage(paper, 0, 0);
    // The scorched border stays free of ink.
    const rim = Math.round(0.6 * this.u);
    c.globalCompositeOperation = 'source-atop';
    c.drawImage(work.canvas, rim, rim, W - rim * 2, H - rim * 2, rim, rim, W - rim * 2, H - rim * 2);
    c.globalCompositeOperation = 'source-over';
    const u = this.u;
    const size = icon * u;
    const put = (mark: string | HTMLCanvasElement, x: number, z: number, k: number, hug: boolean): void => {
      let px = ox + (x - l.originX) * scale;
      let py = oz + (z - l.originZ) * scale;
      const edge = size * 0.55;
      const out = px < edge || py < edge || px > W - edge || py > H - edge;
      if (out && !hug) return;
      px = Math.max(edge, Math.min(W - edge, px));
      py = Math.max(edge, Math.min(H - edge, py));
      const s = size * k;
      c.drawImage(typeof mark === 'string' ? this.marks[mark] ?? iconCanvas(mark) : mark, px - s / 2, py - s / 2, s, s);
    };
    const { bells } = l;
    if (bells) for (let i = 0; i < bells.length; i++) {
      const b = bells[i]!;
      if (!this.known(l, b.x, b.z)) continue;
      c.globalAlpha = w.bells.state[i] === BellState.Spent ? 0.4 : 1;
      put(this.bells[b.rule]!, b.x, b.z, 1, false);
      c.globalAlpha = 1;
    }
    for (let i = 0; i < l.stations.length; i++) {
      const s = l.stations[i]!;
      if (this.known(l, s.x, s.z)) put(STATION_ICON[s.kind], s.x, s.z, 0.92, false);
    }
    for (let i = 0; i < l.gates.length; i++) {
      const g = l.gates[i]!;
      if (!gateOpen(w.nav, i) && this.known(l, g.x, g.z)) put('gate', g.x, g.z, 0.8, false);
    }
    // He knows where he fell, so the mark hugs the border when that is far away.
    if (w.fallen.state === FallenState.Lies) put('fallen', w.fallen.x, w.fallen.z, 1, true);
    const e = w.enemies;
    for (let i = 0; i < e.cap; i++) {
      if (e.life[i] !== Life.Alive || e.tier[i]! < Tier.Elite || e.type[i] === EnemyType.Puppet || !this.known(l, e.x[i]!, e.z[i]!)) continue;
      // The one who climbed out of his coffin has the mark of the contract.
      if (e.group[i] === CONTRACT_GROUP) continue;
      const boss = e.tier[i] === Tier.Boss;
      put(boss ? 'boss' : 'elite', e.x[i]!, e.z[i]!, boss ? 1.25 : 1, boss);
    }
    // Known from the first second. It stands over its place, so that a bell can still be seen below it.
    if (contractMark(w, this.at)) put('contract', this.at.x, this.at.z - (size * MARK.over) / scale, MARK.size, true);
    const a = this.arrow!;
    c.save();
    c.translate(ox + (hx - l.originX) * scale, oz + (hz - l.originZ) * scale);
    // Yaw 0 looks along +z, which is down on the map; the arrow is drawn pointing up.
    c.rotate(Math.PI - yaw);
    c.drawImage(a, -a.width / 2, -a.height / 2);
    c.restore();
  }

  /** Name of the level and the legend, painted once per level and size. */
  private legend(l: LevelDef): HTMLCanvasElement {
    const u = this.u;
    const W = this.large.canvas.width;
    const c = makeCanvas(W, this.large.canvas.height);
    c.textAlign = 'center';
    c.textBaseline = 'alphabetic';
    c.shadowColor = 'rgba(0,0,0,0.9)';
    c.shadowBlur = 0.4 * u;
    c.fillStyle = '#e4dcc8';
    c.font = `${3.3 * u}px ${FONT.title}`;
    c.fillText(l.name.toUpperCase(), W / 2, 5.4 * u);
    c.font = `${1.8 * u}px ${FONT.body}`;
    c.textAlign = 'left';
    c.fillStyle = '#b3ab98';
    legendOf(l, this.named).forEach((row, i) => {
      const y = c.canvas.height - (5.6 - i * 2.8) * u;
      const widths = row.map(([, name]) => 2.5 * u + c.measureText(name).width);
      let x = (W - widths.reduce((a, b) => a + b, (row.length - 1) * 2.4 * u)) / 2;
      row.forEach(([icon, name], k) => {
        c.drawImage(this.marks[icon] ?? iconCanvas(icon), x, y - 1.6 * u, 2.2 * u, 2.2 * u);
        c.fillText(name, x + 2.5 * u, y);
        x += widths[k]! + 2.4 * u;
      });
    });
    return c.canvas;
  }

  /** Share of the walkable ground already seen. */
  get explored(): number {
    if (!this.level) return 0;
    let open = 0;
    let known = 0;
    for (let i = 0; i < this.seen.length; i++) if (this.level.cells[i] === CellType.Floor) {
      open++;
      known += this.seen[i]!;
    }
    return open ? known / open : 0;
  }
}

/**
 * Pen drawing of a level: walked ground in brown wash, an ink line where it ends, hatching outside of it.
 * The cell grid is blurred and cut at half height, which turns its steps into smooth shores.
 */
function drawLevel(l: LevelDef, ink: number): HTMLCanvasElement {
  const { w, h } = l;
  const soft = new Float32Array(w * h);
  const low = new Float32Array(w * h);
  const at = (x: number, z: number): number => {
    const t = l.cells[Math.max(0, Math.min(h - 1, z)) * w + Math.max(0, Math.min(w - 1, x))]!;
    return t === CellType.Floor || t === CellType.Low ? 1 : 0;
  };
  const pit = (x: number, z: number): number => {
    const t = l.cells[Math.max(0, Math.min(h - 1, z)) * w + Math.max(0, Math.min(w - 1, x))]!;
    return t === CellType.Pit ? 1 : 0;
  };
  for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) {
    let sum = 0;
    let deep = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const k = (i ? 1 : 2) * (j ? 1 : 2);
      sum += at(x + i, z + j) * k;
      deep += pit(x + i, z + j) * k;
    }
    soft[z * w + x] = sum / 16;
    low[z * w + x] = deep / 16;
  }
  const W = w * ink;
  const H = h * ink;
  const c = makeCanvas(W, H, true);
  const img = c.createImageData(W, H);
  const d = img.data;
  const sample = (f: Float32Array, x: number, y: number): number => {
    const xi = Math.max(0, Math.min(w - 2, Math.floor(x)));
    const yi = Math.max(0, Math.min(h - 2, Math.floor(y)));
    const fx = clamp01(x - xi);
    const fy = clamp01(y - yi);
    const p = yi * w + xi;
    return lerp(lerp(f[p]!, f[p + 1]!, fx), lerp(f[p + w]!, f[p + w + 1]!, fx), fy);
  };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const cx = (x + 0.5) / ink - 0.5;
    const cy = (y + 0.5) / ink - 0.5;
    const f = sample(soft, cx, cy) + (noise2(cx * 1.7, cy * 1.7) - 0.5) * 0.1;
    const water = sample(low, cx, cy);
    if (f < 0.04 && water < 0.3) continue;
    const p = (y * W + x) * 4;
    const tone = 0.84 + 0.32 * fbm(cx * 0.22, cy * 0.22, 3);
    if (f > 0.5) {
      const rim = clamp01((0.86 - f) * 2.6);
      const line = clamp01(1 - Math.abs(f - 0.56) * 13);
      d[p] = (80 - rim * 14) * tone + line * 96;
      d[p + 1] = (72 - rim * 14) * tone + line * 88;
      d[p + 2] = (60 - rim * 12) * tone + line * 70;
      d[p + 3] = 235;
    } else if (water > 0.3) {
      const wave = Math.sin(cy * 2.1 + Math.sin(cx * 0.9) * 0.8) > 0.72 ? 26 : 0;
      d[p] = 18 + wave;
      d[p + 1] = 26 + wave;
      d[p + 2] = 28 + wave;
      d[p + 3] = 200;
    } else {
      const hatch = Math.abs((((x + y) / ink) * 1.25) % 1.6) < 0.34 ? 1 : 0;
      d[p] = 124;
      d[p + 1] = 112;
      d[p + 2] = 88;
      d[p + 3] = hatch * clamp01((f - 0.04) * 3.2) * 150;
    }
  }
  c.putImageData(img, 0, 0);
  return c.canvas;
}

function paintBell(light: Rgb): HTMLCanvasElement {
  const c = makeCanvas(96, 96, true);
  paintLit(c, 'bell', light);
  return c.canvas;
}

/** Dark, stained vellum with a torn, scorched edge. */
function paintParchment(w: number, h: number, u: number, seed: number): HTMLCanvasElement {
  const c = makeCanvas(w, h, true);
  const img = c.createImageData(c.canvas.width, c.canvas.height);
  const d = img.data;
  const W = c.canvas.width;
  const H = c.canvas.height;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const ex = Math.min(x, W - 1 - x) / u;
    const ey = Math.min(y, H - 1 - y) / u;
    const torn = Math.min(ex, ey) - noise2(x / u * 1.5 + seed, y / u * 1.5) * 0.36;
    if (torn < 0) continue;
    const p = (y * W + x) * 4;
    const stain = fbm(x / u * 0.28 + seed * 3, y / u * 0.28, 4);
    const fibre = noise2(x / u * 4 + 9, y / u * 1.1 + seed);
    const burn = Math.exp(-torn * 1.5);
    const v = 0.6 + stain * 0.62 + (fibre - 0.5) * 0.12;
    d[p] = 26 * v + burn * 40;
    d[p + 1] = 23.5 * v + burn * 24;
    d[p + 2] = 19 * v + burn * 9;
    d[p + 3] = 228 + burn * 20;
  }
  c.putImageData(img, 0, 0);
  c.strokeStyle = css([92, 66, 34], 0.35);
  c.lineWidth = Math.max(1, 0.1 * u);
  c.strokeRect(0.62 * u, 0.62 * u, W - 1.24 * u, H - 1.24 * u);
  return c.canvas;
}

// ================================================================ right column

interface Goal { title: string; line: string }
/** The goal of a level with a great enemy is in boss-words.ts. */
const GOALS: Readonly<Record<number, Goal>> = {
  [Objective.Courtyard]: { title: 'Quiet the Restless', line: 'Packs laid to rest' },
  [Objective.LightTheWay]: { title: 'Light the Way', line: 'Braziers rekindled' },
  [Objective.Waves]: { title: 'Keep the Vigil', line: 'Wave' },
  [Objective.BossRush]: { title: 'The Unending Encore', line: 'Great enemies silenced' },
};
const ROWS = 3;
/** Number on the bell of the difficulty row, by tier: the two easy ones have none. */
const RANKS = ['', '', 'I', 'II', 'III', 'IV'];

/** A line of the tracker: what to do, and how far it is. */
class Row {
  readonly el = document.createElement('div');
  private readonly text = span('');
  private readonly num = document.createElement('b');
  private a = '';
  private b = '';

  constructor() {
    this.el.className = 'hud-row';
    this.el.append(this.text, this.num);
    this.el.hidden = true;
  }
  set(text: string, num: string): void {
    if (this.a !== text) {
      this.text.textContent = this.a = text;
      this.el.hidden = text === '';
    }
    if (this.b !== num) this.num.textContent = this.b = num;
  }
}

/** A bar that runs dry with m:ss inside. */
class ClockBar {
  readonly el = document.createElement('div');
  private readonly fill = document.createElement('i');
  private readonly text = document.createElement('b');
  private step = 0;

  constructor() {
    this.el.className = 'hud-timer';
    this.el.hidden = true;
    this.el.append(this.fill, this.text);
  }
  /** Seconds left of `max`; nothing left hides it. */
  show(left: number, max: number): void {
    const step = Math.ceil(Math.max(0, left) * 10);
    if (step === this.step) return;
    if (this.step === 0 || step === 0) this.el.hidden = step === 0;
    this.step = step;
    if (step === 0) return;
    this.fill.style.transform = `scaleX(${(left / max).toFixed(3)})`;
    const t = Math.ceil(left);
    const text = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
    if (this.text.textContent !== text) this.text.textContent = text;
  }
}

/** Seconds the entry of a contract stays when it is over. */
const CONTRACT_REST = 4;

/** What the ringers ask, under the goal of the level. */
class ContractEntry {
  readonly el = document.createElement('div');
  private readonly title = span('hud-goal');
  private readonly rows = Array.from({ length: CONTRACT_ROWS }, () => new Row());
  private readonly clock = new ClockBar();
  private count = 0;
  private rest = CONTRACT_REST;

  constructor() {
    this.el.className = 'hud-contract';
    this.el.hidden = true;
    const ask = span('hud-ask');
    ask.textContent = RINGERS_ASK;
    this.el.append(ask, this.title, ...this.rows.map((r) => r.el), this.clock.el);
  }

  /** A new level. */
  enter(def: ContractDef | undefined): void {
    this.el.hidden = !def;
    this.count = 0;
    this.rest = CONTRACT_REST;
    if (def) this.title.textContent = CONTRACT_WORDS[def.kind]!.title;
  }

  /** Every `dt` seconds, a few times a second. */
  update(w: World, dt: number): void {
    const c = w.contract;
    if (!w.level.contract || this.rest <= 0) return;
    if (c.state >= ContractState.Kept && (this.rest -= dt) <= 0) {
      this.el.hidden = true;
      return;
    }
    const rows = contractRows(w);
    this.rows.forEach((row, i) => row.set(rows[i]?.[0] ?? '', rows[i]?.[1] ?? ''));
    if (c.count === this.count) return;
    this.count = c.count;
    // Two names for one animation: the other name starts it again without a second layout.
    this.el.classList.toggle('is-odd', c.count % 2 === 1);
    this.el.classList.add('is-new');
  }

  tick(w: World): void {
    this.clock.show(w.contract.clock, w.contract.clockMax);
  }
}

/** Zone name and clock, minimap, difficulty and objectives. */
export class SidePanel {
  readonly map: Minimap;
  private readonly zone = span('hud-zone');
  private readonly clock = span('hud-clock');
  private readonly tierName = span('hud-tier-name');
  private readonly emblem = makeCanvas(1, 1);
  private readonly title = span('hud-goal');
  private readonly rows = Array.from({ length: ROWS }, () => new Row());
  private readonly tracker = document.createElement('div');
  /** Breather between two waves. */
  private readonly timer = new ClockBar();
  private readonly contract = new ContractEntry();
  /** The candles he keeps through a vigil or the grave lights he leads through an undervault, and what is written there of them. */
  private readonly kept = document.createElement('div');
  private keptShown = '';
  private readonly column = document.createElement('div');
  private zoneShown = '';
  private tierShown = -1;
  private goalShown = -2;
  private foeShown: BossWords['goal'] | null = null;
  private minute = -1;
  private clockT = 0;
  private wait = 0;
  private breather = 0;
  private level: LevelDef | null = null;
  private d = 7.2;

  private readonly cap = span('hud-cap');

  constructor(parent: HTMLElement, private readonly api: GameApi, private readonly look: Look) {
    this.column.className = 'hud-side';
    const head = document.createElement('div');
    head.className = 'hud-zoneline';
    this.relabel();
    head.append(this.zone, this.cap, this.clock);
    this.column.append(head);
    this.map = new Minimap(this.column, look);
    // The large map belongs to the whole screen, not to the column.
    parent.append(this.map.big);
    const tier = document.createElement('div');
    tier.className = 'hud-tier';
    tier.append(this.tierName, this.emblem.canvas);
    this.tracker.className = 'hud-tracker';
    this.kept.className = 'hud-kept';
    this.kept.hidden = true;
    this.tracker.append(this.title, ...this.rows.map((r) => r.el), this.timer.el, this.kept, this.contract.el);
    this.column.append(tier, this.tracker);
    parent.append(this.column);
  }

  /** The large map may be on another key. */
  relabel(): void {
    const key = this.look.cap('map');
    const shape = this.look.onPad ? shapeOf(key) : undefined;
    this.cap.textContent = key;
    if (shape) {
      const sign = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      sign.setAttribute('viewBox', '0 0 24 24');
      line.setAttribute('d', shape);
      sign.append(line);
      this.cap.replaceChildren(sign);
    }
    this.cap.style.color = (this.look.onPad && toneOf(key, this.look.print)) || '';
    this.cap.hidden = !key;
    this.cap.classList.toggle('on-pad', this.look.onPad);
  }

  resize(f: Frame): void {
    this.d = f.d;
    this.map.resize(f.d);
    this.tierShown = -1;
  }

  update(w: World, dt: number, alpha: number): void {
    this.map.update(w, dt, alpha);
    if (w.level !== this.level) {
      this.level = w.level;
      this.contract.enter(w.level.contract);
      this.wait = 0;
    }
    // Text changes a few times a minute: four looks per second are enough.
    this.wait -= dt;
    this.breatherTick(w);
    this.showKept(w);
    this.contract.tick(w);
    if (this.wait > 0) return;
    this.wait = 0.25;
    this.tick();
    const zone = w.level.zones[w.zone]?.name ?? w.level.name;
    if (zone !== this.zoneShown) this.zone.textContent = this.zoneShown = zone;
    if (w.tier.index !== this.tierShown) this.showTier(w.tier.index);
    this.showGoal(w);
    this.contract.update(w, 0.25);
  }

  private tick(): void {
    this.clockT -= 0.25;
    if (this.clockT > 0) return;
    this.clockT = 5;
    const now = new Date();
    const m = now.getHours() * 60 + now.getMinutes();
    if (m === this.minute) return;
    this.minute = m;
    this.clock.textContent = now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  }

  private showTier(index: number): void {
    this.tierShown = index;
    const t = TIERS[index] ?? TIERS[0]!;
    this.tierName.textContent = t.name;
    paintEmblem(this.emblem, RANKS[index] ?? '', this.d);
  }

  private showGoal(w: World): void {
    const s = w.director;
    const foe = BOSS_WORDS[w.level.boss?.type ?? EnemyType.Boss]!.goal;
    if (s.objective !== this.goalShown || foe !== this.foeShown) {
      this.goalShown = s.objective;
      this.foeShown = foe;
      this.title.textContent = (s.objective === Objective.Boss ? foe.title : GOALS[s.objective]?.title) ?? (s.victory ? 'The Bells Are Yours' : '');
      this.tracker.classList.remove('is-new');
      // Reading the size restarts the animation of the new entry.
      void this.tracker.offsetWidth;
      this.tracker.classList.add('is-new');
    }
    const goal = GOALS[s.objective];
    let n = 0;
    if (s.objective === Objective.Boss) this.rows[n++]!.set(s.encounter >= Encounter.Silence ? foe.fight : foe.way, '');
    else if (goal) {
      const waves = s.objective === Objective.Waves;
      this.rows[n++]!.set(goal.line, waves ? String(s.wave) : `${s.progress[s.objective]!}/${s.goal[s.objective]!}`);
      if (waves && s.breather <= 0) this.rows[n++]!.set('Still walking', String(w.enemies.alive + waiting(s.waveLeft)));
      if (waves && this.api.profile.bestWave > 0) this.rows[n++]!.set('Longest vigil', String(this.api.profile.bestWave));
    }
    if (s.chest.state === ChestState.Closed) this.rows[n++]!.set('Open the sealed chest', '');
    for (; n < ROWS; n++) this.rows[n]!.set('', '');
  }

  /** Whose candles he has taken on, in that order; in an undervault how many lights go with him. */
  private showKept(w: World): void {
    const { taken, order } = w.candles;
    const lights = wispLine(w.wisps);
    const key = taken > 0 ? String(taken) : lights;
    if (key === this.keptShown) return;
    this.keptShown = key;
    this.kept.hidden = key === '';
    this.kept.classList.toggle('is-lights', lights !== '');
    this.kept.replaceChildren(...(lights ? [span('', lights)] : Array.from(order.subarray(0, taken), (light) => span('', CANDLE_WORDS[light]!.name))));
    if (lights) this.kept.removeAttribute('aria-label');
    else this.kept.setAttribute('aria-label', CANDLES_HELD);
  }

  private breatherTick(w: World): void {
    const s = w.director;
    const left = s.objective === Objective.Waves ? s.breather : 0;
    // It is longest when it begins.
    this.breather = left > 0 ? Math.max(left, this.breather) : 0;
    this.timer.show(left, this.breather);
  }
}

function waiting(left: Int16Array): number {
  let n = 0;
  for (let i = 0; i < left.length; i++) n += left[i]!;
  return n;
}

function span(className: string, text = ''): HTMLSpanElement {
  const s = document.createElement('span');
  s.className = className;
  s.textContent = text;
  return s;
}

/** Red bell with the numeral of the tier: the only strong colour in that corner. */
function paintEmblem(c: Ctx, numeral: string, d: number): void {
  const w = 3.7 * d;
  const h = 3.4 * d;
  c.canvas.width = Math.round(w);
  c.canvas.height = Math.round(h);
  c.translate(w / 2, 0);
  c.lineJoin = 'round';
  c.beginPath();
  c.moveTo(-0.35 * d, 0.35 * d);
  c.bezierCurveTo(-1.35 * d, 0.55 * d, -0.95 * d, 1.75 * d, -1.65 * d, 2.35 * d);
  c.lineTo(-1.7 * d, 2.72 * d);
  c.lineTo(1.7 * d, 2.72 * d);
  c.lineTo(1.65 * d, 2.35 * d);
  c.bezierCurveTo(0.95 * d, 1.75 * d, 1.35 * d, 0.55 * d, 0.35 * d, 0.35 * d);
  c.lineTo(0.3 * d, 0.08 * d);
  c.lineTo(-0.3 * d, 0.08 * d);
  c.closePath();
  c.moveTo(0.42 * d, 2.95 * d);
  c.arc(0, 2.95 * d, 0.42 * d, 0, TAU);
  c.strokeStyle = '#150203';
  c.lineWidth = 0.5 * d;
  c.stroke();
  const g = c.createLinearGradient(-d, 0, d, h);
  g.addColorStop(0, '#f0202a');
  g.addColorStop(0.5, '#c10c15');
  g.addColorStop(1, '#6e050a');
  c.fillStyle = g;
  c.fill();
  c.fillStyle = 'rgba(20,0,2,0.55)';
  c.fillRect(-1.32 * d, 2.18 * d, 2.64 * d, 0.14 * d);
  if (!numeral) return;
  c.font = `bold ${1.65 * d}px ${FONT.body}`;
  c.textAlign = 'center';
  c.textBaseline = 'alphabetic';
  c.strokeStyle = '#240305';
  c.lineWidth = 0.4 * d;
  c.strokeText(numeral, 0, 1.95 * d);
  c.fillStyle = '#f6e9dc';
  c.fillText(numeral, 0, 1.95 * d);
}
