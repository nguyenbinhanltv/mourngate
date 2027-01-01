import { Ev, HitFlag } from '../core/events';
import { LOOKS } from '../core/looks';
import { clamp01 } from '../core/math';
import { ENEMIES } from '../sim/tuning';
import type { IsoCam } from '../render/types';
import type { World } from '../sim/world';
import { FONT, makeCanvas, type Ctx } from './icons';
import { TOP, type Overlay } from './nameplates';

/** Below 10k digits with a comma, then 32.6k, 130k, 6,215k, 28.1M. */
export function formatNumber(v: number): string {
  const n = Math.max(0, Math.round(v));
  if (n < 10_000) return withComma(n);
  if (n < 99_950) return `${(n / 1000).toFixed(1)}k`;
  if (n < 9_999_500) return `${withComma(Math.round(n / 1000))}k`;
  return `${(n / 1e6).toFixed(1)}M`;
}
const withComma = (n: number): string => (n < 1000 ? String(n) : `${Math.floor(n / 1000)},${String(n % 1000).padStart(3, '0')}`);

const CAP_TEXT = 60;
const MAX_LEN = 8;
const CHARS = '0123456789,.kM';
/** Row in the glyph atlas. */
const Tint = { White: 0, Crit: 1, Overpower: 2, Blocked: 3 } as const;
const TINTS = ['#f6ede4', '#ece673', '#96dccd', '#9aa5a6'] as const;

/** Settled digit height, hold and fade per class: small, large. ref: number-size-*, number-life-*. */
const DIGIT_VH = [1.9, 3.1] as const;
const HOLD = [0.42, 0.667] as const;
const FADE = [0.25, 0.26] as const;
/** Scale over time, ref number-pop, number-pop-small: slams in, undershoots, settles; the small class 1.6 times as fast. */
const POP_T = [
  [0, 0.033, 0.067, 0.1, 0.117, 0.133, 0.15],
  [0, 0.033, 0.05, 0.067, 0.083, 0.1, 0.117, 0.133, 0.167, 0.2, 0.23],
] as const;
const POP_S = [
  [1.9, 1.45, 0.89, 0.9, 0.95, 0.98, 1],
  [1.84, 1.74, 1.57, 1.41, 1.22, 1.07, 0.99, 0.91, 0.91, 1.06, 1],
] as const;

export function popScale(size: number, t: number): number {
  const ts = POP_T[size]!;
  const ss = POP_S[size]!;
  for (let i = 1; i < ts.length; i++) {
    if (t < ts[i]!) return ss[i - 1]! + ((ss[i]! - ss[i - 1]!) * (t - ts[i - 1]!)) / (ts[i]! - ts[i - 1]!);
  }
  return 1;
}
export const textLife = (size: number): number => HOLD[size]! + FADE[size]!;

/** Hits on one target closer together than this become one number; damage over time gathers longer. */
const MERGE = 0.085;
const MERGE_DOT = 0.4;
/** A hit this much above the running average is important and gets the large size. */
const BIG = 1.9;

/**
 * Places by a head that a number tries one after the other, on a spiral round a point above it, in % of the screen height:
 * the first that is free is taken. Further out a number would belong to the wrong enemy.
 */
const PLACES = Array.from({ length: 40 }, (_, k) => {
  const r = Math.sqrt((k + 1) / 40);
  return [Math.sin(k * 2.39996) * r * 8.2, -2.2 + Math.cos(k * 2.39996) * r * 5] as const;
});
/** Numbers of somebody taller start here, metres: on the chest of a great enemy, whose head is often above the picture. */
const CHEST = 3.8;
/** Air round a number, % of the screen height. */
const AIR = 0.25;
/** A small number of which more than this share would be covered is not shown: nobody could read it, and it hides another. */
const CROWDED = 0.3;

const _p = { x: 0, y: 0, visible: false };

/** What a number is drawn on. Without a size it has no edge to keep clear of. */
type Canvas = Pick<Overlay, 'ctx' | 'dpr' | 'u' | 'touch'> & Partial<Pick<Overlay, 'width' | 'bars'>>;

/** Pooled damage numbers. They never move by themselves: anchored in the world, drawn from a glyph atlas. */
export class CombatText {
  private readonly live = new Uint8Array(CAP_TEXT);
  private readonly size = new Uint8Array(CAP_TEXT);
  private readonly tint = new Uint8Array(CAP_TEXT);
  private readonly dot = new Uint8Array(CAP_TEXT);
  private readonly target = new Int16Array(CAP_TEXT);
  private readonly t = new Float32Array(CAP_TEXT);
  private readonly value = new Float64Array(CAP_TEXT);
  private readonly x = new Float32Array(CAP_TEXT);
  private readonly y = new Float32Array(CAP_TEXT);
  private readonly z = new Float32Array(CAP_TEXT);
  private readonly ox = new Float32Array(CAP_TEXT);
  private readonly oy = new Float32Array(CAP_TEXT);
  /** This frame: where its head is in device pixels (NaN behind the camera), and half its settled width. */
  private readonly headX = new Float32Array(CAP_TEXT);
  private readonly headY = new Float32Array(CAP_TEXT);
  private readonly half = new Float32Array(CAP_TEXT);
  private readonly fresh = new Uint8Array(CAP_TEXT);
  private readonly len = new Uint8Array(CAP_TEXT);
  private readonly text = new Uint8Array(CAP_TEXT * MAX_LEN);
  private serial = 0;
  private scale = 1;
  private average = 0;
  /** One atlas per size class: 4 tints in rows, glyphs in cells. */
  private readonly atlas: Ctx[] = [makeCanvas(1, 1), makeCanvas(1, 1)];
  private readonly advance = [new Float32Array(CHARS.length), new Float32Array(CHARS.length)];
  private readonly cell = new Float32Array(2);

  /** `u` = device pixels per 1 % of the screen height, `scale` = size the player asked for. Paints the digits anew. */
  resize(u: number, scale = 1): void {
    this.scale = scale;
    for (let s = 0; s < 2; s++) {
      // Digits are 0.7 em tall in the body face.
      const font = (DIGIT_VH[s]! / 0.7) * u * scale;
      const cell = Math.ceil(font * 1.25);
      const a = (this.atlas[s] = makeCanvas(cell * CHARS.length, cell * TINTS.length));
      this.cell[s] = cell;
      a.font = `${font}px ${FONT.body}`;
      a.textBaseline = 'alphabetic';
      a.textAlign = 'center';
      for (let c = 0; c < CHARS.length; c++) {
        const ch = CHARS[c]!;
        this.advance[s]![c] = a.measureText(ch).width;
        for (let k = 0; k < TINTS.length; k++) {
          const cx = (c + 0.5) * cell;
          const cy = (k + 0.76) * cell;
          a.shadowColor = 'rgba(8,8,10,0.85)';
          a.shadowBlur = font * 0.09;
          a.shadowOffsetY = font * 0.035;
          a.fillStyle = TINTS[k]!;
          a.fillText(ch, cx, cy);
          a.shadowBlur = font * 0.03;
          a.fillText(ch, cx, cy);
          a.shadowColor = 'transparent';
          a.shadowOffsetY = 0;
          a.fillText(ch, cx, cy);
        }
      }
    }
  }

  onEvents(w: World): void {
    const q = w.events;
    for (let i = 0; i < q.count; i++) {
      const e = q.items[i]!;
      if (e.type !== Ev.EnemyHit || e.v < 0.5) continue;
      const def = ENEMIES[w.enemies.type[e.a]!];
      const tall = (def ? def.height : 1.8) * (w.enemies.scale[e.a] || 1);
      const top = LOOKS.apart ? Math.min(tall, CHEST) : tall;
      this.add(e.a, e.x, top, e.z, e.v, e.flags);
    }
  }

  add(target: number, x: number, y: number, z: number, amount: number, flags: number): void {
    const dot = flags & HitFlag.Dot ? 1 : 0;
    const tint = flags & HitFlag.Overpower ? Tint.Overpower : flags & HitFlag.Crit ? Tint.Crit : flags & HitFlag.Blocked ? Tint.Blocked : Tint.White;
    let big = flags & HitFlag.Overpower || (!dot && this.average > 0 && amount > this.average * BIG) ? 1 : 0;
    if (!dot) this.average = this.average === 0 ? amount : this.average + (amount - this.average) * 0.08;
    const window = dot ? MERGE_DOT : MERGE;
    let slot = -1;
    let oldest = -1;
    for (let i = 0; i < CAP_TEXT; i++) {
      if (!this.live[i]) {
        if (slot < 0) slot = i;
        continue;
      }
      if (this.target[i] === target && this.dot[i] === dot && this.tint[i] === tint && this.t[i]! < window) {
        this.value[i]! += amount;
        if (!dot && this.value[i]! > this.average * BIG) big = 1;
        // Grown large it needs a larger place. It is still slamming in, so nobody sees it jump.
        if (big > this.size[i]!) this.fresh[i] = this.size[i] = 1;
        this.write(i);
        return;
      }
      if (oldest < 0 || this.t[i]! / textLife(this.size[i]!) > this.t[oldest]! / textLife(this.size[oldest]!)) oldest = i;
    }
    if (slot < 0) slot = oldest;
    // Low-discrepancy scatter around the head, so that a pack overlaps loosely but never lands on one spot.
    const n = ++this.serial;
    this.live[slot] = 1;
    this.t[slot] = 0;
    this.target[slot] = target;
    this.tint[slot] = tint;
    this.size[slot] = big;
    this.dot[slot] = dot;
    this.value[slot] = amount;
    this.x[slot] = x;
    this.y[slot] = y;
    this.z[slot] = z;
    this.ox[slot] = (((n * 0.618034) % 1) - 0.5) * 7;
    this.oy[slot] = 0.8 - ((n * 0.754878) % 1) * 4.6;
    this.fresh[slot] = 1;
    this.write(slot);
  }

  /** Share of number `i`, placed at cx, cy, that lies under or over the others. */
  private covered(i: number, cx: number, cy: number, room: number): number {
    const w = this.half[i]! + AIR * room;
    const h = (DIGIT_VH[this.size[i]!]! / 2 + AIR) * room;
    let sum = 0;
    for (let j = 0; j < CAP_TEXT; j++) {
      if (j === i || !this.live[j] || this.fresh[j] || Number.isNaN(this.headX[j]!)) continue;
      const pass = this.size[j]!;
      // One that is nearly gone is in nobody's way.
      if (this.t[j]! > HOLD[pass]! + FADE[pass]! * 0.5) continue;
      const dx = Math.abs(cx - this.headX[j]! - this.ox[j]! * room);
      const dy = Math.abs(cy - this.headY[j]! - this.oy[j]! * room);
      const wide = Math.min(w + this.half[j]! - dx, 2 * w);
      const high = Math.min(h + (DIGIT_VH[pass]! / 2) * room - dy, 2 * h);
      if (wide > 0 && high > 0) sum += (wide * high) / (4 * w * h);
    }
    return sum;
  }

  /** Share of it that lies on life bars. */
  private onBars(i: number, cx: number, cy: number, room: number, bars: readonly number[]): number {
    const w = this.half[i]! + AIR * room;
    const h = (DIGIT_VH[this.size[i]!]! / 2 + AIR) * room;
    let sum = 0;
    for (let k = 0; k < bars.length; k += 4) {
      const wide = Math.min(cx + w, bars[k]! + bars[k + 2]!) - Math.max(cx - w, bars[k]!);
      const high = Math.min(cy + h, bars[k + 1]! + bars[k + 3]!) - Math.max(cy - h, bars[k + 1]!);
      if (wide > 0 && high > 0) sum += (wide * high) / (4 * w * h);
    }
    return sum;
  }

  /** Gives a new number its place for life: numbers never move, so it is chosen once. */
  private settle(i: number, o: Canvas, room: number): void {
    this.fresh[i] = 0;
    const [hx, hy] = [this.headX[i]!, this.headY[i]!];
    if (Number.isNaN(hx)) return;
    const tall = (DIGIT_VH[this.size[i]!]! / 2 + AIR) * room;
    let best = Infinity;
    let crowd = 0;
    // The scattered place from `add` is the first try: where there is room, nothing changes.
    let [x, y] = [this.ox[i]!, this.oy[i]!];
    for (let k = -1; k < PLACES.length && best > 0; k++) {
      const [px, py] = k < 0 ? [this.ox[i]!, this.oy[i]!] : PLACES[k]!;
      const cx = hx + px * room;
      // Under the bar of the great enemy, and under the edge of the picture. It rises by 0.35 in its life.
      const bar = o.width && Math.abs(cx - o.width / 2) < TOP.half * o.u + this.half[i]! ? TOP.h * o.u : 0;
      const cy = o.width ? Math.max(hy + py * room, bar + tall + 0.35 * room) : hy + py * room;
      const others = this.covered(i, cx, cy, room);
      const share = others + (o.bars ? this.onBars(i, cx, cy, room, o.bars) : 0);
      if (share >= best) continue;
      best = share;
      crowd = others;
      x = px;
      y = (cy - hy) / room;
    }
    if (crowd > CROWDED && !this.size[i] && this.tint[i] !== Tint.Crit) this.live[i] = 0;
    this.ox[i] = x;
    this.oy[i] = y;
  }

  private write(i: number): void {
    const s = formatNumber(this.value[i]!);
    const n = Math.min(MAX_LEN, s.length);
    this.len[i] = n;
    for (let c = 0; c < n; c++) this.text[i * MAX_LEN + c] = CHARS.indexOf(s[c]!);
  }

  draw(o: Canvas, cam: Pick<IsoCam, 'worldToScreen'>, dt: number): void {
    // Larger numbers need more room around the head.
    const room = o.u * this.scale;
    for (let i = 0; i < CAP_TEXT; i++) {
      if (!this.live[i]) continue;
      cam.worldToScreen(this.x[i]!, this.y[i]!, this.z[i]!, _p);
      this.headX[i] = _p.x * o.dpr;
      this.headY[i] = _p.y * o.dpr;
      if (!_p.visible) this.headX[i] = NaN;
      const adv = this.advance[this.size[i]!]!;
      let width = 0;
      for (let c = 0; c < this.len[i]!; c++) width += adv[this.text[i * MAX_LEN + c]!]!;
      this.half[i] = width / 2;
    }
    // Large ones choose first.
    if (LOOKS.apart) for (let pass = 1; pass >= 0; pass--) for (let i = 0; i < CAP_TEXT; i++) if (this.live[i] && this.fresh[i] && this.size[i] === pass) this.settle(i, o, room);
    // Large numbers last, on top.
    for (let pass = 0; pass < 2; pass++) for (let i = 0; i < CAP_TEXT; i++) {
      if (!this.live[i] || this.size[i] !== pass) continue;
      const t = this.t[i]!;
      const life = textLife(pass);
      if (t >= life) {
        this.live[i] = 0;
        continue;
      }
      this.t[i] = t + dt;
      if (Number.isNaN(this.headX[i]!)) continue;
      const atlas = this.atlas[pass]!;
      const adv = this.advance[pass]!;
      const cell = this.cell[pass]!;
      const n = this.len[i]!;
      const at = i * MAX_LEN;
      const width = this.half[i]! * 2;
      const s = popScale(pass, t);
      const cx = this.headX[i]! + this.ox[i]! * room;
      const cy = this.headY[i]! + (this.oy[i]! - 0.35 * (t / life)) * room;
      const ctx = o.ctx;
      ctx.globalAlpha = t < HOLD[pass]! ? 1 : Math.pow(1 - clamp01((t - HOLD[pass]!) / FADE[pass]!), 1.25);
      let pen = cx - (width * s) / 2;
      const top = cy - cell * 0.5 * s;
      for (let c = 0; c < n; c++) {
        const g = this.text[at + c]!;
        const a = adv[g]!;
        ctx.drawImage(atlas.canvas, g * cell, this.tint[i]! * cell, cell, cell, pen + (a - cell) * 0.5 * s, top, cell * s, cell * s);
        pen += a * s;
      }
      o.touch(cx - (width * s) / 2 - cell * s, top, width * s + cell * 2 * s, cell * s);
    }
    o.ctx.globalAlpha = 1;
  }

  /** Live numbers, for tests and budgets. */
  get count(): number {
    let n = 0;
    for (let i = 0; i < CAP_TEXT; i++) n += this.live[i]!;
    return n;
  }
  clear(): void {
    this.live.fill(0);
    this.average = 0;
  }
}
