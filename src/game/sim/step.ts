import { Life } from '../core/ids';
import { FULL } from '../systems/strength';
import { stepBells } from './bells';
import { stepBreakables } from './breakables';
import { stepStatuses } from './combat';
import { stepContract } from './contracts';
import { stepDirector } from './director';
import { stepEnemies } from './enemies';
import { stepFallen } from './fallen';
import { stepHazards } from './hazards';
import { readInput, stepHero, stepHeroTimers } from './hero';
import { stepLoot } from './loot';
import { stepProjectiles } from './projectiles';
import { stepWaking } from './waking';
import { stepWax } from './wax';
import type { HeroInput, World } from './world';
import { stepYard } from './yard';

/** Advances the world by one fixed step. */
export function stepWorld(w: World, input: HeroInput, dt: number): void {
  keepPrevious(w);
  w.time += dt;
  w.tick++;
  w.run.time += dt;
  readInput(w, input);
  stepHeroTimers(w, dt);
  stepHero(w, input, dt);
  stepEnemies(w, dt);
  stepProjectiles(w, dt);
  stepHazards(w, dt);
  stepWax(w, dt);
  stepLoot(w, dt);
  stepBreakables(w, dt);
  stepDirector(w, dt);
  // What the bell takes does not come back in the same night.
  if (w.hero.skills !== FULL && !w.director.night) stepWaking(w, dt);
  stepBells(w, input, dt);
  stepContract(w, dt);
  stepFallen(w);
  stepStatuses(w, dt);
  stepYard(w);
}

/** Behind the title of a run that has not begun: bodies breathe, and nothing else happens. */
export function idleWorld(w: World, dt: number): void {
  w.time += dt;
  w.tick++;
}

/** Views interpolate between the previous and the current transform. */
function keepPrevious(w: World): void {
  const h = w.hero;
  h.px = h.x;
  h.pz = h.z;
  h.py = h.y;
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
