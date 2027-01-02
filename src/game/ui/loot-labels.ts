import type { LevelDef, StationKind } from '@/contracts/level';
import { BellState, ContractKind, LootKind, Rarity } from '../core/ids';
import { clamp01, damp } from '../core/math';
import { shapeOf, toneOf, type Print } from '../core/pad-print';
import type { MouseButton } from '../core/keys';
import type { IsoCam } from '../render/types';
import { canOpenLid } from '../sim/contracts';
import { CONTRACT, HERO } from '../sim/tuning';
import { basinWaits } from '../sim/wisps';
import type { World } from '../sim/world';
import { shownName } from '../systems/item-gen';
import { STANDING_BELL } from './bell-words';
import { formatNumber } from './combat-text';
import { CONTRACT_WORDS, NAIL_WORDS } from './contract-words';
import type { Cursor } from './cursor';
import { FONT, getIcon, makeCanvas, type Ctx } from './icons';
import { loadItemFile } from './item-files';
import type { Look } from './look';
import type { Overlay } from './nameplates';

/** Label colours per Rarity, the same as --rarity-* in theme.css. */
export const RARITY_COLORS = ['#e9e1de', '#88aebe', '#dfda80', '#d08a4a', '#7fccb8'] as const;
export const STATION_NAMES: Readonly<Record<StationKind, string>> = {
  smith: 'Ash Anvil', stash: 'Reliquary', waypoint: 'Crossroads', exit: 'The Way Out', shrine: 'Shrine', chest: 'Sealed Chest', basin: 'Still Basin',
};

const ROWS = 48;
/** Units of 1 % of the screen height. ref: hud.md loot-labels. */
const PLATE = 2.4;
const PITCH = 2.7;
const MAX_WIDTH = 44;
/** What the bar at the bottom covers with globes, round buttons and buffs: from the centre line to a side, and its upper edge on a screen 100 units high. */
export const BAR_ROOM = { half: 41, top: 81 } as const;
/** And the line that tells a new hero a key (ui/lead.ts), while it is up. */
export const LEAD_ROOM = { half: 13, top: 74.5 } as const;
/** What the wide banner covers: from the centre line to a side, and its lower edge. */
const BANNER_ROOM = { half: 31, bottom: 25.5 } as const;
/** Seconds after touchdown until the label starts, and its fade. ref: combat.md loot_timing. */
const DELAY = 0.11;
const FADE = 0.034;
const STATION_NEAR = 5.5;
/** Metres over the floor: the name of the basin leaves its water free. The card with the choice hangs on top of it. */
export const BASIN_LABEL = 2.2;
const NOTHING: LevelDef['stations'] = [];
const STATION_REACH = 2.6;
/** The coffin of a contract: metres above the floor and units above that, so that its two lines leave the lid and the nails free. */
const LID_LABEL = { y: 1.1, raise: 2.2 } as const;
/** Rows after the stations and the bells: its name, and below it the nails that hold. */
const LID_ROWS = 2;

const _p = { x: 0, y: 0, visible: false };

/**
 * Names of things on the ground. They stack upwards without overlapping, and over the bar at the bottom instead of behind
 * it; the pointer test runs on the drawn plates, and the thing whose name is hovered goes to the Cursor, where the input
 * layer finds it for a click.
 */
export class LootLabels {
  /** Alt: gold and filtered items too. */
  showAll = false;
  /** The wide banner is up: names of places keep off its words, or the first one stands behind `The ringers ask` in every level. */
  banner = false;
  /** The line over the bar is up. */
  lead = false;
  /** Row -> thing: loot index, or -2 - station index (the standing bells and the coffin of a contract follow the stations), or -1 free. */
  private readonly owner = new Int16Array(ROWS).fill(-1);
  /** What the row shows: kind and uid or amount of a drop, 1 for a station within reach, the nails that hold. */
  private readonly key = new Float64Array(ROWS);
  private readonly seen = new Uint8Array(ROWS);
  private readonly width = new Float32Array(ROWS);
  private readonly alpha = new Float32Array(ROWS);
  private readonly lift = new Float32Array(ROWS);
  private readonly want = new Float32Array(ROWS);
  private readonly cx = new Float32Array(ROWS);
  private readonly cy = new Float32Array(ROWS);
  /** Lowest centre a plate may have. */
  private readonly low = new Float32Array(ROWS);
  private readonly depth = new Float32Array(ROWS);
  private readonly order = new Uint8Array(ROWS);
  private sheet: Ctx = makeCanvas(1, 1);
  private rowH = 1;
  private stations = 0;
  private bellCount = 0;

  constructor(private readonly look: Look) {}

  /** The key beside a station may be another one: everything is written again. */
  relabel(): void { this.owner.fill(-1); }

  resize(u: number): void {
    this.rowH = Math.ceil(PLATE * u);
    this.sheet = makeCanvas(Math.ceil(MAX_WIDTH * u), this.rowH * ROWS);
    this.owner.fill(-1);
  }

  clear(): void {
    this.owner.fill(-1);
  }

  draw(o: Overlay, w: World, cam: IsoCam, cursor: Cursor, dt: number): void {
    const l = w.loot;
    this.seen.fill(0);
    if (l.used > 0) for (let i = 0; i < l.cap; i++) {
      if (!l.active[i] || l.magnet[i] || l.t[i]! < l.arc[i]! + DELAY) continue;
      const kind = l.kind[i]!;
      if (kind === LootKind.HealthGlobe || ((kind === LootKind.Gold || l.hidden[i]) && !this.showAll)) continue;
      this.claim(o, w, cam, i, l.x[i]!, 0.25, l.z[i]!, kind * 1e10 + (kind === LootKind.Item ? l.item[i]! : l.amount[i]!), 1.2);
    }
    // Nothing before the door opens in the night, so nothing there has a name.
    const s = w.director.night ? NOTHING : w.level.stations;
    this.stations = s.length;
    const h = w.hero;
    for (let k = 0; k < s.length; k++) {
      if (s[k]!.kind === 'basin' && !basinWaits(w)) continue;
      const d2 = (s[k]!.x - h.x) ** 2 + (s[k]!.z - h.z) ** 2;
      const near = d2 < STATION_NEAR * STATION_NEAR;
      if (near || cursor.hoverStation === k) this.claim(o, w, cam, -2 - k, s[k]!.x, s[k]!.kind === 'basin' ? BASIN_LABEL : 1.6, s[k]!.z, d2 < STATION_REACH * STATION_REACH ? 1 : 0, 2);
    }
    this.bells(o, w, cam, cursor);
    this.lid(o, w, cam, cursor);
    let n = 0;
    for (let r = 0; r < ROWS; r++) {
      if (this.owner[r] === -1) continue;
      if (!this.seen[r]) {
        this.owner[r] = -1;
        continue;
      }
      // Nearest to the camera first; world depth keeps the order steady while the camera moves.
      let at = n++;
      while (at > 0 && this.depth[this.order[at - 1]!]! < this.depth[r]!) {
        this.order[at] = this.order[at - 1]!;
        at--;
      }
      this.order[at] = r;
    }
    this.keepOffBar(o, n);
    this.stack(n, PITCH * o.u);
    this.paint(o, n, cursor, dt);
  }

  /** Only those that still wait to be rung. */
  private bells(o: Overlay, w: World, cam: IsoCam, cursor: Cursor): void {
    const { bells, stations } = w.level;
    this.bellCount = bells?.length ?? 0;
    if (!bells) return;
    for (let k = 0; k < bells.length; k++) {
      if (w.bells.state[k] !== BellState.Unrung) continue;
      const b = bells[k]!;
      const d2 = (b.x - w.hero.x) ** 2 + (b.z - w.hero.z) ** 2;
      if (d2 < STATION_NEAR * STATION_NEAR || cursor.hoverBell === k) this.claim(o, w, cam, -2 - stations.length - k, b.x, 1, b.z, d2 < HERO.stationReach * HERO.stationReach ? 1 : 0, 1.2);
    }
  }

  /** While it can be opened: what it is worth to wait stands on it. */
  private lid(o: Overlay, w: World, cam: IsoCam, cursor: Cursor): void {
    if (!canOpenLid(w)) return;
    const { x, z } = w.level.contract!;
    const d2 = (x - w.hero.x) ** 2 + (z - w.hero.z) ** 2;
    if (d2 > STATION_NEAR * STATION_NEAR && !cursor.hoverLid) return;
    const id = -2 - this.stations - this.bellCount;
    const { y, raise } = LID_LABEL;
    this.claim(o, w, cam, id, x, y, z, d2 < HERO.stationReach * HERO.stationReach ? 1 : 0, raise);
    // A hair nearer to the camera, so that the stack keeps it below the name.
    this.claim(o, w, cam, id - 1, x, y, z + 1e-3, CONTRACT.lid.nails - w.contract.count, raise);
  }

  /** Finds or makes the row of a thing and projects it. */
  private claim(o: Overlay, w: World, cam: IsoCam, id: number, x: number, y: number, z: number, key: number, raise: number): void {
    cam.worldToScreen(x, y, z, _p);
    if (!_p.visible || (id <= -2 && this.banner && Math.abs(_p.x * o.dpr - o.width / 2) < BANNER_ROOM.half * o.u && _p.y * o.dpr < (BANNER_ROOM.bottom + raise) * o.u)) return;
    let row = -1;
    for (let r = 0; r < ROWS; r++) {
      if (this.owner[r] === id) {
        row = r;
        break;
      }
      if (row < 0 && this.owner[r] === -1) row = r;
    }
    if (row < 0) return;
    if (this.owner[row] !== id || this.key[row] !== key) {
      if (this.owner[row] !== id) {
        this.alpha[row] = 0;
        this.lift[row] = NaN;
      }
      this.owner[row] = id;
      this.key[row] = key;
      this.write(row, w, id, key, o.u);
    }
    this.seen[row] = 1;
    this.cx[row] = _p.x * o.dpr;
    this.cy[row] = _p.y * o.dpr - raise * o.u;
    this.depth[row] = z;
  }

  private write(row: number, w: World, id: number, key: number, u: number): void {
    const c = this.sheet;
    const h = this.rowH;
    const top = row * h;
    c.clearRect(0, top, c.canvas.width, h);
    let text: string;
    let color: string;
    let star = false;
    let pen = 0.55 * u;
    c.textBaseline = 'alphabetic';
    c.textAlign = 'left';
    if (id <= -2) {
      const place = -2 - id;
      const station = w.level.stations[place];
      const lid = place - this.stations - this.bellCount;
      text = station ? STATION_NAMES[station.kind] : lid < 0 ? STANDING_BELL : lid === 0 ? CONTRACT_WORDS[ContractKind.Lid]!.title : NAIL_WORDS[key]!;
      color = lid > 0 ? '#e2c48c' : '#f0ebdc';
      const cap = this.look.cap('interact');
      if (key > 0 && lid <= 0 && cap) {
        const wide = cap.length < 2 || shapeOf(cap) ? 1.9 : capWidth(cap);
        drawCap(this.look)(c, cap, pen + (wide / 2) * u, top + h / 2, wide * u, 1.95 * u, u);
        pen += (wide + 0.6) * u;
      }
    } else {
      const l = w.loot;
      const rarity = l.rarity[id]!;
      const kind = l.kind[id]!;
      color = RARITY_COLORS[rarity] ?? RARITY_COLORS[0];
      if (kind === LootKind.Item) {
        const item = w.lootItems.get(l.item[id]!);
        text = item ? shownName(item) : 'Relic';
        star = rarity >= Rarity.Legendary;
      } else if (kind === LootKind.Gold) {
        text = `${formatNumber(l.amount[id]!)} Gold`;
        color = '#d9c98d';
      } else if (kind === LootKind.Material) text = rarity >= Rarity.Legendary ? `Grave Sigil (${l.amount[id]!})` : `Ash (${l.amount[id]!})`;
      else text = 'Tear Vial';
    }
    c.font = `${2.05 * u}px ${FONT.body}`;
    c.fillStyle = color;
    c.shadowColor = 'rgba(0,0,0,0.9)';
    c.shadowBlur = u * 0.2;
    c.shadowOffsetY = u * 0.08;
    const room = c.canvas.width - pen - 3 * u;
    let shown = text;
    while (c.measureText(shown).width > room && shown.length > 4) shown = `${shown.slice(0, -2).trimEnd()}…`;
    c.fillText(shown, pen, top + h * 0.74);
    pen += c.measureText(shown).width;
    c.shadowColor = 'transparent';
    c.shadowOffsetY = 0;
    if (star) {
      starMark(c, pen + 1.35 * u, top + h * 0.5, 0.95 * u, color);
      pen += 2.3 * u;
    }
    this.width[row] = Math.ceil(pen + 0.55 * u);
  }

  private keepOffBar(o: Overlay, n: number): void {
    for (let a = 0; a < n; a++) {
      const r = this.order[a]!;
      const aside = Math.abs(this.cx[r]! - o.width / 2) - this.width[r]! / 2;
      const { top } = this.lead && aside < LEAD_ROOM.half * o.u ? LEAD_ROOM : BAR_ROOM;
      this.low[r] = aside < BAR_ROOM.half * o.u ? o.height - (100 - top) * o.u - this.rowH / 2 : Infinity;
    }
  }

  /** Places every plate at its spot or, where another one is, on top of that one. */
  private stack(n: number, pitch: number): void {
    for (let a = 0; a < n; a++) {
      const r = this.order[a]!;
      let y = Math.min(this.cy[r]!, this.low[r]!);
      for (let guard = 0; guard < n; guard++) {
        let moved = false;
        for (let b = 0; b < a; b++) {
          const q = this.order[b]!;
          const gap = Math.abs(this.cx[q]! - this.cx[r]!) - (this.width[q]! + this.width[r]!) / 2;
          const other = this.cy[q]! + this.want[q]!;
          if (gap < pitch * 0.12 && Math.abs(other - y) < pitch - 0.01) {
            y = other - pitch;
            moved = true;
          }
        }
        if (!moved) break;
      }
      this.want[r] = y - this.cy[r]!;
    }
  }

  private paint(o: Overlay, n: number, cursor: Cursor, dt: number): void {
    const { ctx, dpr } = o;
    const h = this.rowH;
    const mx = cursor.x * dpr;
    const my = cursor.y * dpr;
    let hover = -1;
    for (let a = n - 1; a >= 0; a--) {
      const r = this.order[a]!;
      const lift = Number.isNaN(this.lift[r]!) ? this.want[r]! : damp(this.lift[r]!, this.want[r]!, 22, dt);
      // The glide lags behind a walking hero; the bar does not wait for it.
      this.lift[r] = Math.min(lift, this.low[r]! - this.cy[r]!);
      this.alpha[r] = clamp01(this.alpha[r]! + dt / FADE);
      const w = this.width[r]!;
      const x = this.cx[r]! - w / 2;
      const y = this.cy[r]! + this.lift[r]! - h / 2;
      if (cursor.inside && hover < 0 && mx >= x && mx <= x + w && my >= y && my <= y + h) hover = r;
    }
    for (let a = 0; a < n; a++) {
      const r = this.order[a]!;
      const w = this.width[r]!;
      const x = Math.round(this.cx[r]! - w / 2);
      const y = Math.round(this.cy[r]! + this.lift[r]! - h / 2);
      ctx.globalAlpha = this.alpha[r]!;
      const hot = r === hover;
      ctx.fillStyle = hot ? '#ce7b4a' : 'rgba(6,7,8,0.6)';
      ctx.fillRect(x, y, w, h);
      if (hot) {
        ctx.fillStyle = 'rgba(255,226,190,0.55)';
        ctx.fillRect(x, y, w, Math.max(1, dpr));
        ctx.fillRect(x, y + h - Math.max(1, dpr), w, Math.max(1, dpr));
      }
      ctx.drawImage(this.sheet.canvas, 0, r * h, w, h, x, y, w, h);
      if (hot) {
        // A second pass lifts the text towards white on the bright plate.
        ctx.globalCompositeOperation = 'lighter';
        ctx.drawImage(this.sheet.canvas, 0, r * h, w, h, x, y, w, h);
        ctx.globalCompositeOperation = 'source-over';
      }
      o.touch(x, y, w, h);
    }
    ctx.globalAlpha = 1;
    const id = hover < 0 ? -1 : this.owner[hover]!;
    cursor.hoverLoot = id >= 0 ? id : -1;
    const place = -2 - id;
    cursor.hoverStation = place >= 0 && place < this.stations ? place : -1;
    const after = place - this.stations;
    cursor.hoverBell = after >= 0 && after < this.bellCount ? after : -1;
    const lid = after - this.bellCount;
    cursor.hoverLid = lid >= 0 && lid < LID_ROWS;
  }

  /** Plates on screen in the last frame, for tests. */
  get count(): number {
    let n = 0;
    for (let r = 0; r < ROWS; r++) if (this.owner[r] !== -1) n++;
    return n;
  }
}

function starMark(c: Ctx, x: number, y: number, r: number, color: string): void {
  c.fillStyle = '#0a0908';
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = color;
  c.beginPath();
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const q = i % 2 ? r * 0.36 : r * (i % 4 ? 0.7 : 0.98);
    c.lineTo(x + Math.sin(a) * q, y - Math.cos(a) * q);
  }
  c.fill();
}

/** Room a cap needs for what stands on it, in units of the HUD. */
export const capWidth = (text: string): number => (text.length < 2 || shapeOf(text) ? 1.95 : Math.min(4.4, 0.4 + 1.05 * text.length));
/** What he has in his hands: keys are grey and square, buttons dark and round, as on the page of controls. */
export const drawCap = (look: Look): typeof drawKeycap => (look.onPad ? (c, label, x, y, w, h, u) => drawPadcap(c, label, x, y, w, h, u, look.print) : drawKeycap);

function drawPadcap(c: Ctx, label: string, x: number, y: number, w: number, h: number, u: number, print: Print): void {
  c.save();
  c.shadowColor = 'rgba(0,0,0,0.8)';
  c.shadowBlur = 0.3 * u;
  c.fillStyle = '#1c2122';
  c.beginPath();
  c.roundRect(x - w / 2, y - h / 2, w, h, h / 2);
  c.fill();
  c.shadowColor = 'transparent';
  c.strokeStyle = '#6a7678';
  c.lineWidth = Math.max(0.75, 0.12 * u);
  c.stroke();
  const tone = toneOf(label, print) ?? '#d6d0c5';
  const shape = shapeOf(label);
  if (shape) {
    const k = (1.3 * u) / 24;
    c.translate(x - 12 * k, y - 12 * k);
    c.scale(k, k);
    c.strokeStyle = tone;
    c.lineWidth = 3.4;
    c.lineJoin = 'round';
    c.stroke(new Path2D(shape));
  } else {
    c.fillStyle = tone;
    c.font = `bold ${(label.length < 2 ? 1.7 : 1.45) * u}px ${FONT.body}`;
    c.textAlign = 'center';
    c.textBaseline = 'alphabetic';
    c.fillText(label, x, y + (label.length < 2 ? 0.58 : 0.5) * u, w - 0.7 * u);
  }
  c.restore();
}

/** A mouse with the button lit that is meant; those under the thumb have a number. */
export function paintMouse(c: Ctx, x: number, y: number, button: MouseButton, d: number): void {
  const w = 1.95 * d;
  const h = 2.0 * d;
  const l = x - w / 2;
  const t = y - h / 2;
  c.save();
  c.shadowColor = 'rgba(0,0,0,0.85)';
  c.shadowBlur = 0.35 * d;
  c.fillStyle = '#2a2c2c';
  c.beginPath();
  c.roundRect(l - 0.1 * d, t - 0.1 * d, w + 0.2 * d, h + 0.2 * d, 0.45 * d);
  c.fill();
  c.shadowColor = 'transparent';
  const g = c.createLinearGradient(0, t, 0, t + h);
  g.addColorStop(0, '#8b8880');
  g.addColorStop(1, '#55534e');
  c.fillStyle = g;
  c.beginPath();
  c.roundRect(l, t, w, h, 0.38 * d);
  c.fill();
  const bw = w * 0.36;
  const lit = c.createLinearGradient(0, t, 0, t + h * 0.62);
  lit.addColorStop(0, '#f4cf4d');
  lit.addColorStop(1, '#c8951f');
  c.fillStyle = lit;
  if (button === 'back' || button === 'forward') {
    c.beginPath();
    c.roundRect(l, t, w, h, 0.38 * d);
    c.fill();
    c.fillStyle = '#1b1814';
    c.font = `bold ${1.8 * d}px ${FONT.body}`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(button === 'back' ? '4' : '5', x, y + 0.08 * d);
    c.restore();
    return;
  }
  c.beginPath();
  if (button === 'left') c.roundRect(l, t, bw, h * 0.62, [0.38 * d, 0, 0, 0.1 * d]);
  if (button === 'right') c.roundRect(l + w - bw, t, bw, h * 0.62, [0, 0.38 * d, 0.1 * d, 0]);
  c.fill();
  c.fillStyle = button === 'middle' ? lit : '#2e2d2a';
  c.beginPath();
  c.roundRect(x - 0.17 * d, t + 0.16 * d, 0.34 * d, h * 0.42, 0.15 * d);
  c.fill();
  c.fillStyle = 'rgba(20,20,18,0.7)';
  c.fillRect(l, t + h * 0.62, w, Math.max(1, 0.1 * d));
  c.restore();
}

/** Grey cap with a dark bold letter, centred on x, y. */
export function drawKeycap(c: Ctx, label: string, x: number, y: number, w: number, h: number, u: number): void {
  const l = x - w / 2;
  const t = y - h / 2;
  const r = 0.3 * u;
  c.save();
  c.shadowColor = 'rgba(0,0,0,0.8)';
  c.shadowBlur = 0.3 * u;
  c.fillStyle = '#26282a';
  c.beginPath();
  c.roundRect(l - 0.1 * u, t - 0.1 * u, w + 0.2 * u, h + 0.25 * u, r);
  c.fill();
  c.shadowColor = 'transparent';
  const g = c.createLinearGradient(0, t, 0, t + h);
  g.addColorStop(0, '#aaa79d');
  g.addColorStop(0.18, '#918f87');
  g.addColorStop(0.8, '#827f77');
  g.addColorStop(1, '#605d57');
  c.fillStyle = g;
  c.beginPath();
  c.roundRect(l, t, w, h, r * 0.85);
  c.fill();
  c.strokeStyle = 'rgba(226,222,208,0.55)';
  c.lineWidth = Math.max(0.75, 0.09 * u);
  c.beginPath();
  c.roundRect(l + 0.14 * u, t + 0.12 * u, w - 0.28 * u, h - 0.3 * u, r * 0.6);
  c.stroke();
  c.fillStyle = '#1b1713';
  c.font = `bold ${1.75 * u}px ${FONT.body}`;
  c.textAlign = 'center';
  c.textBaseline = 'alphabetic';
  c.fillText(label, x, y + 0.6 * u, w - 0.4 * u);
  c.restore();
}

// ================================================================ recent pickups

const CELLS = 4;
const CELL_LIFE = 5.7;
const SLOT_ICON = ['weapon', 'helm', 'armor', 'ring', 'amulet'] as const;

interface Cell { el: HTMLElement; img: HTMLImageElement; num: HTMLElement; key: number; count: number; left: number; at: number }

/** Pictures that beat the drawn icon in a cell this small. The black sigil does not: it drowns in the colour of its rarity. */
const TRAY_FILES = { gold: 'gold_pile', ash: 'ash_pile' } as const;
/** Pixels, enough for a cell at 1440p on a dense screen. */
const TRAY_PICTURE = 112;

/** A cell has room for four signs; the exact sum stands in the message log. */
export function trayCount(n: number): string {
  if (n < 1000) return String(n);
  if (n < 9950) return `${(n / 1000).toFixed(1)}k`;
  return n < 999_500 ? `${Math.round(n / 1000)}k` : `${Math.round(n / 1e6)}M`;
}

/** What was just picked up. The same kind counts up in place. */
export class PickupTray {
  private readonly cells: Cell[] = [];
  private readonly pictures = new Map<string, string>();

  constructor(parent: HTMLElement) {
    for (const [icon, file] of Object.entries(TRAY_FILES)) {
      void loadItemFile(file, TRAY_PICTURE).then((c) => c && this.pictures.set(icon, c.toDataURL()));
    }
    for (let i = 0; i < CELLS; i++) {
      const el = document.createElement('div');
      el.className = 'hud-pick';
      el.hidden = true;
      const img = document.createElement('img');
      img.alt = '';
      const num = document.createElement('b');
      el.append(img, num);
      parent.append(el);
      this.cells.push({ el, img, num, key: -1, count: 0, left: 0, at: -1 });
    }
  }

  add(w: World, rarity: number, kind: number, value: number): void {
    if (kind === LootKind.HealthGlobe || kind === LootKind.Potion) return;
    const item = kind === LootKind.Item ? w.lootItems.get(value) : undefined;
    const icon = kind === LootKind.Gold ? 'gold' : kind === LootKind.Material ? (rarity >= Rarity.Legendary ? 'sigil' : 'ash') : item ? SLOT_ICON[item.slot]! : 'satchel';
    const key = kind * 64 + (item ? item.slot : 0) * 8 + rarity;
    const n = kind === LootKind.Item ? 1 : Math.round(value);
    let cell: Cell | null = null;
    for (const c of this.cells) {
      if (c.left > 0 && c.key === key) {
        c.count += n;
        c.left = CELL_LIFE;
        this.write(c);
        return;
      }
      if (!cell || c.left < cell.left) cell = c;
    }
    const c = cell!;
    c.key = key;
    c.count = n;
    c.left = CELL_LIFE;
    c.img.src = this.pictures.get(icon) ?? getIcon(icon);
    c.el.dataset.rarity = String(kind === LootKind.Gold ? 0 : rarity);
    c.at = -1;
    c.el.hidden = true;
    this.write(c);
    this.arrange();
  }

  private write(c: Cell): void {
    const text = c.count > 1 ? trayCount(c.count) : '';
    c.num.textContent = text;
    c.num.className = text.length > 3 ? 'is-long' : '';
  }

  /** Cells close ranks from the left, oldest first. */
  private arrange(): void {
    for (const c of this.cells) {
      if (c.left <= 0) continue;
      let at = 0;
      for (const o of this.cells) if (o !== c && o.left > 0 && (o.at >= 0 ? c.at < 0 || o.at < c.at : false)) at++;
      if (at === c.at) continue;
      c.at = at;
      c.el.style.setProperty('--at', String(at));
      c.el.hidden = false;
    }
  }

  update(dt: number): void {
    let gone = false;
    for (const c of this.cells) {
      if (c.left <= 0 || (c.left -= dt) > 0) continue;
      c.left = 0;
      c.at = -1;
      c.el.hidden = true;
      gone = true;
    }
    if (gone) this.arrange();
  }

  clear(): void {
    for (const c of this.cells) {
      c.left = 0;
      c.at = -1;
      c.el.hidden = true;
    }
  }
}
