import { EnemyState, Life } from '../core/ids';
import type { IsoCam } from '../render/types';
import type { World } from '../sim/world';
import { basinWaits } from '../sim/wisps';
import { hangCard, seat, type Taken, writeCard } from './candle-cards';
import type { Ctx } from './icons';
import { BASIN_LABEL } from './loot-labels';
import type { Overlay } from './nameplates';
import { basinChoice } from './wisp-words';

/** From so far away he reads it, metres: farther off it would reach into the tracker at the side of the screen. And its distance to the middle of the name of the basin under it, units. */
const NEAR = 4;
/** Nobody reads while somebody strikes at him: with an enemy this near to him the card stays away, metres. */
const FOE = 9;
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

  draw(o: Overlay, w: World, cam: IsoCam, taken: Taken): void {
    if (!basinWaits(w)) return;
    const basin = w.level.stations.find((s) => s.kind === 'basin');
    if (!basin || (basin.x - w.hero.x) ** 2 + (basin.z - w.hero.z) ** 2 > NEAR * NEAR || fights(w)) return;
    if (!this.sheet || this.shown !== w.wisps.count) {
      this.shown = w.wisps.count;
      const { title, set, lead } = basinChoice(w);
      this.sheet = writeCard(title, [{ mark: set[0], text: set[1], color: SET }, { mark: lead[0], text: lead[1], color: LEAD }], o.u);
    }
    cam.worldToScreen(basin.x, BASIN_LABEL, basin.z, _p);
    if (!_p.visible) return;
    const { u } = o;
    const { x, y } = seat(_p.x * o.dpr, _p.y * o.dpr - LABEL * u, this.sheet.canvas.width, o.width, u, taken);
    hangCard(o, this.sheet, x, y, 0);
  }
}

function fights({ enemies: e, hero: h }: World): boolean {
  for (let i = 0; i < e.cap; i++) if (e.life[i] === Life.Alive && e.state[i] !== EnemyState.Idle && (e.x[i]! - h.x) ** 2 + (e.z[i]! - h.z) ** 2 < FOE * FOE) return true;
  return false;
}
