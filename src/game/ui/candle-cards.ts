import { clamp, clamp01, lerp, smoothstep } from '../core/math';
import type { IsoCam } from '../render/types';
import { candlesStand } from '../sim/candles';
import { CANDLES } from '../sim/tuning';
import { CANDLE_PLACES, type World } from '../sim/world';
import { CANDLE_WORDS } from './candle-words';
import { FONT, makeCanvas, type Ctx } from './icons';
import type { Overlay } from './nameplates';

/** Units of 1 % of the screen height. */
export const CARD = { h: 8.6, pad: 1.1, least: 20 } as const;
/** The card hangs over the flame, and over the head of the hero who stands by it, metres. */
const OVER = 2;
/** Room that a card keeps to the edges of the screen. */
const EDGE = 1;
/** Half the width of a message at the top. */
const MESSAGE = 31;
/** Map and tracker at the right: how wide they are, and between which heights their column ends. */
const COLUMN = { wide: 35, end: 42, past: 52 } as const;
/** The card of the HUD at the side (.hud-card-side): share of the screen to its left, its width and its height on the screen. */
const SIDE = { left: 0.095, wide: 45, top: 47, bottom: 70 } as const;
const GIVES = '#f0ebdc';
const ASKS = '#dd9a82';
const NAME = '#f6d99a';
const _p = { x: 0, y: 0, visible: false };

/** What each candle gives and asks for, over its flame: read from where he stands, before he goes to one. */
export class CandleCards {
  private readonly sheets: Ctx[] = Array.from({ length: CANDLE_PLACES }, () => makeCanvas(1, 1));
  private readonly shown = new Int8Array(CANDLE_PLACES).fill(-1);
  /** Where each hangs in this frame; `off`: how far from its flame, -1 = not at all. */
  private readonly spots = Array.from({ length: CANDLE_PLACES }, (_, k) => ({ k, x: 0, y: 0, wide: 0, off: -1 }));

  /** Another size of the screen or of the letters: everything is written again. */
  clear(): void { this.shown.fill(-1); }

  draw(o: Overlay, w: World, cam: IsoCam, taken: Taken): void {
    if (!candlesStand(w)) return;
    const c = w.candles;
    const { ctx, u } = o;
    const on = smoothstep(0.15, CANDLES.rise, c.t);
    for (let k = 0; k < CANDLE_PLACES; k++) {
      if (this.shown[k] !== c.offer[k]) this.write(k, c.offer[k]!, u);
      const spot = this.spots.find((s) => s.k === k)!;
      spot.off = -1;
      cam.worldToScreen(c.x[k]!, OVER, c.z[k]!, _p);
      if (!_p.visible) continue;
      spot.wide = this.sheets[k]!.canvas.width;
      const { x, y } = seat(_p.x * o.dpr, _p.y * o.dpr, spot.wide, o.width, u, taken);
      Object.assign(spot, { x, y, off: Math.abs(x + spot.wide / 2 - _p.x * o.dpr) });
    }
    apart(this.spots, u);
    ctx.globalAlpha = on;
    for (const { k, x, y, off } of this.spots) if (off >= 0) hangCard(o, this.sheets[k]!, x, y, c.by === k ? clamp01(c.held) : 0);
    ctx.globalAlpha = 1;
  }

  private write(k: number, light: number, u: number): void {
    this.shown[k] = light;
    const { name, gives, asks } = CANDLE_WORDS[light]!;
    // A sign of its own in front of each, so that colour alone never tells them apart.
    this.sheets[k] = writeCard(name, [{ mark: '+', text: gives, color: GIVES }, { mark: '−', text: asks, color: ASKS }], u);
  }
}

/** The words over the bar (.hud-card-speech): half their width and from where to where they reach down, in units of the screen. */
const SPEECH = { half: 17, top: 71.5, bottom: 80 } as const;
/** What the HUD shows right now where cards hang: units at the top that a message takes, whether its card at the side is up, and whether somebody speaks over the bar. */
export interface Taken { top: number; side: boolean; speech: boolean }
const _at = { x: 0, y: 0 };
/** Where a card hangs whose foot belongs over (px, py), in pixels of the canvas: as near as the edges of the screen and the HUD let it. Beside map and tracker it slides, so that it does not jump while he walks. */
export function seat(px: number, py: number, wide: number, width: number, u: number, taken: Taken): { x: number; y: number } {
  let y = py - CARD.h * u;
  const column = lerp(COLUMN.wide, EDGE, smoothstep(COLUMN.end, COLUMN.past, y / u));
  const x = clamp(px - wide / 2, EDGE * u, Math.max(EDGE * u, width - wide - column * u));
  if (taken.side && x < SIDE.left * width + SIDE.wide * u && y < SIDE.bottom * u) y = Math.min(y, (SIDE.top - CARD.h) * u);
  const off = Math.abs(x + wide / 2 - width / 2) - wide / 2;
  if (taken.speech && off < SPEECH.half * u && y < SPEECH.bottom * u) y = Math.min(y, (SPEECH.top - CARD.h) * u);
  const under = off < MESSAGE * u ? taken.top : 0;
  _at.x = Math.round(x);
  _at.y = Math.round(Math.max((EDGE + under) * u, y));
  return _at;
}

/** Two cards that the edge has pushed together: the one that is farther from its flame goes under the other. Sorts `spots`. */
export function apart(spots: { x: number; y: number; wide: number; off: number }[], u: number): void {
  const pitch = (CARD.h + 0.6) * u;
  spots.sort((a, b) => a.off - b.off);
  for (let i = 1; i < spots.length; i++) {
    const a = spots[i]!;
    // The one above may be found last, so as often as there are others.
    for (let n = 0; n < i; n++) for (let j = 0; j < i; j++) {
      const b = spots[j]!;
      if (b.off >= 0 && a.off >= 0 && a.x < b.x + b.wide && b.x < a.x + a.wide && Math.abs(a.y - b.y) < pitch) a.y = Math.round(b.y + pitch);
    }
  }
}

/** One of the two lines of a card, and what stands in front of it. */
export interface CardRow { mark: string; text: string; color: string }

/** A card that hangs in the world: a name and two lines under it. */
export function writeCard(name: string, rows: readonly [CardRow, CardRow], u: number): Ctx {
  const big = `${2.25 * u}px ${FONT.title}`;
  const small = `${1.85 * u}px ${FONT.body}`;
  const probe = makeCanvas(1, 1);
  probe.font = big;
  let room = Math.max(CARD.least * u, probe.measureText(name).width);
  probe.font = small;
  const sign = Math.max(1.7 * u, ...rows.map((r) => probe.measureText(r.mark).width + 0.9 * u));
  for (const r of rows) room = Math.max(room, sign + probe.measureText(r.text).width);
  const wide = Math.ceil(room + 2 * CARD.pad * u);
  const c = makeCanvas(wide, Math.ceil(CARD.h * u));
  c.textBaseline = 'alphabetic';
  c.shadowColor = 'rgba(0,0,0,0.9)';
  c.shadowBlur = 0.25 * u;
  c.shadowOffsetY = 0.08 * u;
  c.textAlign = 'center';
  c.font = big;
  c.fillStyle = NAME;
  c.fillText(name, wide / 2, 2.5 * u);
  c.textAlign = 'left';
  c.font = small;
  rows.forEach(({ mark, text, color }, k) => {
    c.fillStyle = color;
    c.fillText(mark, CARD.pad * u, LINES[k]! * u);
    c.fillText(text, CARD.pad * u + sign, LINES[k]! * u);
  });
  return c;
}
/** Feet of the two lines, units from the upper edge. */
const LINES = [5.05, 7.5] as const;

/** Puts a card on the screen. `held`: how much of it is filled, 0..1. */
export function hangCard(o: Overlay, sheet: Ctx, x: number, y: number, held: number): void {
  const { ctx, u } = o;
  const { width: wide, height: h } = sheet.canvas;
  ctx.fillStyle = 'rgba(8,7,6,0.8)';
  ctx.fillRect(x, y, wide, h);
  if (held > 0) {
    ctx.fillStyle = 'rgba(226,166,78,0.34)';
    ctx.fillRect(x, y, Math.round(wide * held), h);
  }
  ctx.strokeStyle = held > 0 ? '#f3cf86' : 'rgba(190,150,86,0.6)';
  ctx.lineWidth = Math.max(1, 0.12 * u);
  ctx.strokeRect(x + 0.5, y + 0.5, wide - 1, h - 1);
  ctx.drawImage(sheet.canvas, x, y);
  o.touch(x - 1, y - 1, wide + 2, h + 2);
}
