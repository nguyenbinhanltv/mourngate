import { Ev, HitFlag } from '../core/events';
import { clamp01 } from '../core/math';
import { ENEMIES } from '../sim/tuning';
import type { IsoCam } from '../render/types';
import type { World } from '../sim/world';
import { FONT, makeCanvas, type Ctx } from './icons';
import type { Overlay } from './nameplates';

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

const _p = { x: 0, y: 0, visible: false };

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
      const top = (def ? def.height : 1.8) * (w.enemies.scale[e.a] || 1);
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
        this.size[i] = Math.max(this.size[i]!, big);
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
    this.write(slot);
  }

  private write(i: number): void {
    const s = formatNumber(this.value[i]!);
    const n = Math.min(MAX_LEN, s.length);
    this.len[i] = n;
    for (let c = 0; c < n; c++) this.text[i * MAX_LEN + c] = CHARS.indexOf(s[c]!);
  }

  draw(o: Pick<Overlay, 'ctx' | 'dpr' | 'u' | 'touch'>, cam: Pick<IsoCam, 'worldToScreen'>, dt: number): void {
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
      cam.worldToScreen(this.x[i]!, this.y[i]!, this.z[i]!, _p);
      if (!_p.visible) continue;
      const atlas = this.atlas[pass]!;
      const adv = this.advance[pass]!;
      const cell = this.cell[pass]!;
      const n = this.len[i]!;
      const at = i * MAX_LEN;
      let width = 0;
      for (let c = 0; c < n; c++) width += adv[this.text[at + c]!]!;
      const s = popScale(pass, t);
      // Larger numbers need more room around the head.
      const room = o.u * this.scale;
      const cx = _p.x * o.dpr + this.ox[i]! * room;
      const cy = _p.y * o.dpr + (this.oy[i]! - 0.35 * (t / life)) * room;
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
