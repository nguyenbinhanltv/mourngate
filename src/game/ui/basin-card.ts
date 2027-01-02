import { clamp } from '../core/math';
import type { IsoCam } from '../render/types';
import type { World } from '../sim/world';
import { basinWaits } from '../sim/wisps';
import { CARD, EDGE, hangCard, MESSAGE, writeCard } from './candle-cards';
import type { Ctx } from './icons';
import { BASIN_LABEL } from './loot-labels';
import type { Overlay } from './nameplates';
import { basinChoice } from './wisp-words';

/** From so far away he reads it, metres: farther off it would reach into the tracker at the side of the screen. And its distance to the middle of the name of the basin under it, units. */
const NEAR = 4;
const LABEL = 1.7;
const SET = '#d3c6f6';
const LEAD = '#f0ebdc';
const _p = { x: 0, y: 0, visible: false };

/** The choice at the basin of an undervault: what his grave lights are worth on the water, and what at the end of the way. */
export class BasinCard {
  private sheet: Ctx | null = null;
  private shown = 0;

  /** Another size of the screen or of the letters: it is written again. */
  clear(): void { this.shown = 0; }

  /** `taken`: units at the top of the screen where a message stands. */
  draw(o: Overlay, w: World, cam: IsoCam, taken: number): void {
    if (!basinWaits(w)) return;
    const basin = w.level.stations.find((s) => s.kind === 'basin');
    if (!basin || (basin.x - w.hero.x) ** 2 + (basin.z - w.hero.z) ** 2 > NEAR * NEAR) return;
    if (!this.sheet || this.shown !== w.wisps.count) {
      this.shown = w.wisps.count;
      const { title, set, lead } = basinChoice(w);
      this.sheet = writeCard(title, [{ mark: set[0], text: set[1], color: SET }, { mark: lead[0], text: lead[1], color: LEAD }], o.u);
    }
    cam.worldToScreen(basin.x, BASIN_LABEL, basin.z, _p);
    if (!_p.visible) return;
    const { u } = o;
    const wide = this.sheet.canvas.width;
    const x = Math.round(clamp(_p.x * o.dpr - wide / 2, EDGE * u, o.width - wide - EDGE * u));
    const under = Math.abs(x + wide / 2 - o.width / 2) < MESSAGE * u + wide / 2 ? taken : 0;
    hangCard(o, this.sheet, x, Math.round(Math.max((EDGE + under) * u, _p.y * o.dpr - (CARD.h + LABEL) * u)), 0);
  }
}
