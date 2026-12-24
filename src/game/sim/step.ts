import { Life } from '../core/ids';
import { stepBreakables } from './breakables';
import { stepStatuses } from './combat';
import { stepDirector } from './director';
import { stepEnemies } from './enemies';
import { stepHazards } from './hazards';
import { readInput, stepHero, stepHeroTimers } from './hero';
import { stepLoot } from './loot';
import { stepProjectiles } from './projectiles';
import type { HeroInput, World } from './world';

/** Less than this is rounding left over from subtracting fixed steps, not another frozen step. */
const HITSTOP_REST = 1e-3;

/** Advances the world by one fixed step. */
export function stepWorld(w: World, input: HeroInput, dt: number): void {
  keepPrevious(w);
  w.time += dt;
  w.tick++;
  w.run.time += dt;
  readInput(w, input);
  stepHeroTimers(w, dt);
  if (w.hitstop > 0) {
    // Bodies, missiles, telegraphs and ailments hold still; loot in the air does not.
    w.hitstop = w.hitstop - dt > HITSTOP_REST ? w.hitstop - dt : 0;
    stepLoot(w, dt);
    return;
  }
  stepHero(w, input, dt);
  stepEnemies(w, dt);
  stepProjectiles(w, dt);
  stepHazards(w, dt);
  stepLoot(w, dt);
  stepBreakables(w, dt);
  stepDirector(w, dt);
  stepStatuses(w, dt);
}

/** Behind the title of a run that has not begun: bodies breathe, and nothing else happens. */
export function idleWorld(w: World, dt: number): void {
  w.time += dt;
  w.tick++;
}

/** Views interpolate between the previous and the current transform; a frozen step makes both the same. */
function keepPrevious(w: World): void {
  const h = w.hero;
  h.px = h.x;
  h.pz = h.z;
  h.pyaw = h.yaw;
  const e = w.enemies;
  if (e.used > 0) {
    for (let i = 0; i < e.cap; i++) {
      if (e.life[i] === Life.Free) continue;
      e.px[i] = e.x[i]!;
      e.pz[i] = e.z[i]!;
      e.pyaw[i] = e.yaw[i]!;
    }
  }
  const p = w.projectiles;
  if (p.used > 0) {
    for (let i = 0; i < p.cap; i++) {
      if (!p.active[i]) continue;
      p.px[i] = p.x[i]!;
      p.pz[i] = p.z[i]!;
      p.py[i] = p.y[i]!;
    }
  }
}
