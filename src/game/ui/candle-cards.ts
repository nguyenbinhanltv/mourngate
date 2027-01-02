import { clamp, clamp01, smoothstep } from '../core/math';
import type { IsoCam } from '../render/types';
import { candlesStand } from '../sim/candles';
import { CANDLES } from '../sim/tuning';
import { CANDLE_PLACES, type World } from '../sim/world';
import { CANDLE_WORDS } from './candle-words';
import { FONT, makeCanvas, type Ctx } from './icons';
import type { Overlay } from './nameplates';

/** Units of 1 % of the screen height. */
const CARD = { h: 8.6, pad: 1.1, least: 20 } as const;
/** The card hangs over the flame, and over the head of the hero who stands by it, metres. */
const OVER = 2;
/** Room that a card keeps to the edges of the screen. */
const EDGE = 1;
/** Half the width of a message at the top. */
const MESSAGE = 31;
const GIVES = '#f0ebdc';
const ASKS = '#dd9a82';
const NAME = '#f6d99a';
const _p = { x: 0, y: 0, visible: false };

/** What each candle gives and asks for, over its flame: read from where he stands, before he goes to one. */
export class CandleCards {
  private readonly sheets: Ctx[] = Array.from({ length: CANDLE_PLACES }, () => makeCanvas(1, 1));
  private readonly shown = new Int8Array(CANDLE_PLACES).fill(-1);
  private readonly widths = new Float32Array(CANDLE_PLACES);

  /** Another size of the screen or of the letters: everything is written again. */
  clear(): void { this.shown.fill(-1); }

  /** `taken`: units at the top of the screen where a message stands. */
  draw(o: Overlay, w: World, cam: IsoCam, taken: number): void {
    if (!candlesStand(w)) return;
    const c = w.candles;
    const { ctx, u } = o;
    const h = Math.ceil(CARD.h * u);
    const on = smoothstep(0.15, CANDLES.rise, c.t);
    for (let k = 0; k < CANDLE_PLACES; k++) {
      if (this.shown[k] !== c.offer[k]) this.write(k, c.offer[k]!, u);
      cam.worldToScreen(c.x[k]!, OVER, c.z[k]!, _p);
      if (!_p.visible) continue;
      const wide = this.widths[k]!;
      const x = Math.round(clamp(_p.x * o.dpr - wide / 2, EDGE * u, o.width - wide - EDGE * u));
      const under = Math.abs(x + wide / 2 - o.width / 2) < MESSAGE * u + wide / 2 ? taken : 0;
      const y = Math.round(Math.max((EDGE + under) * u, _p.y * o.dpr - h));
      const held = c.by === k ? clamp01(c.held) : 0;
      ctx.globalAlpha = on;
      ctx.fillStyle = 'rgba(8,7,6,0.8)';
      ctx.fillRect(x, y, wide, h);
      if (held > 0) {
        ctx.fillStyle = 'rgba(226,166,78,0.34)';
        ctx.fillRect(x, y, Math.round(wide * held), h);
      }
      ctx.strokeStyle = held > 0 ? '#f3cf86' : 'rgba(190,150,86,0.6)';
      ctx.lineWidth = Math.max(1, 0.12 * u);
      ctx.strokeRect(x + 0.5, y + 0.5, wide - 1, h - 1);
      ctx.drawImage(this.sheets[k]!.canvas, 0, 0, wide, h, x, y, wide, h);
      o.touch(x - 1, y - 1, wide + 2, h + 2);
    }
    ctx.globalAlpha = 1;
  }

  private write(k: number, light: number, u: number): void {
    this.shown[k] = light;
    const { name, gives, asks } = CANDLE_WORDS[light]!;
    const big = `${2.25 * u}px ${FONT.title}`;
    const small = `${1.85 * u}px ${FONT.body}`;
    const probe = this.sheets[k]!;
    probe.font = big;
    let room = Math.max(CARD.least * u, probe.measureText(name).width);
    probe.font = small;
    const sign = 1.7 * u;
    room = Math.max(room, sign + probe.measureText(gives).width, sign + probe.measureText(asks).width);
    const wide = Math.ceil(room + 2 * CARD.pad * u);
    const c = (this.sheets[k] = makeCanvas(wide, Math.ceil(CARD.h * u)));
    this.widths[k] = wide;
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
    const line = (mark: string, text: string, color: string, y: number): void => {
      c.fillStyle = color;
      c.fillText(mark, CARD.pad * u, y * u);
      c.fillText(text, CARD.pad * u + sign, y * u);
    };
    // A sign of its own in front of each, so that colour alone never tells them apart.
    line('+', gives, GIVES, 5.05);
    line('−', asks, ASKS, 7.5);
  }
}
