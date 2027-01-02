import { Ev } from '../core/events';
import { Encounter } from './director';
import { WISPS } from './tuning';
import type { WispSim, World } from './world';

/**
 * The grave lights of an undervault (docs/grave-lights.md). Every pack he lays to rest leaves a light that goes with him. One
 * goes out whenever his life falls low. Before the gate of the great enemy stands a basin: there he may set them on the water,
 * and he who waits behind the gate is weaker for it; or he carries them past him to the last chest, which gives more for each.
 */

export const createWisps = (): WispSim => ({ count: 0, set: 0, home: 0, lost: 0, low: 0, x: 0, z: 0 });

/** A member of a pack has fallen here: the light of the pack rises where the last of them lay. */
export function wispsHearDeath(w: World, i: number): void {
  if (w.enemies.group[i]! < 0) return;
  w.wisps.x = w.enemies.x[i]!;
  w.wisps.z = w.enemies.z[i]!;
}

/** The last of a pack is gone. Once the lights are on the water, or he has all he can lead, no more of them come. */
export function raiseWisp(w: World): void {
  const s = w.wisps;
  if (s.set > 0 || s.count >= WISPS.most) return;
  s.count++;
  w.events.push(Ev.WispRises, s.count, 0, s.x, s.z);
}

/** One goes out each time his life falls below the mark, and not again before he has recovered. */
export function stepWisps(w: World): void {
  const s = w.wisps;
  const life = w.hero.hp / w.stats.maxHp;
  if (life > WISPS.well) s.low = 0;
  if (life >= WISPS.low || s.low) return;
  s.low = 1;
  // Those that are on their way into the chest are home.
  if (s.count === 0 || s.home > 0) return;
  s.count--;
  s.lost++;
  w.events.push(Ev.WispOut, s.count, 0, w.hero.x, w.hero.z);
}

/** True while the basin would take them: he leads at least one, and the great enemy has not risen. */
export const basinWaits = (w: World): boolean => w.wisps.count > 0 && w.wisps.set === 0 && !w.director.victory && w.director.encounter === Encounter.Waiting;

/** He sets all of them on the water, for good: whatever becomes of him, the great enemy stays as weak as that. */
export function setWisps(w: World, x: number, z: number): boolean {
  if (!basinWaits(w)) return false;
  const s = w.wisps;
  s.set = s.count;
  s.count = 0;
  w.events.push(Ev.WispsSet, s.set, 0, x, z);
  return true;
}

/** Share of his life that is left to the great enemy behind the gate, with so many lights on the water. */
export const basinShare = (lights: number): number => 1 - WISPS.weaker * lights;

/** The last chest opens: so often more it throws. They go into it one by one, `wispHome` each. */
export const leadHome = (w: World): number => (w.wisps.home = w.wisps.count) * WISPS.gifts;
export function wispHome(w: World, x: number, z: number): void {
  const s = w.wisps;
  if (s.count === 0) return;
  s.count--;
  w.events.push(Ev.WispHome, s.count, 0, x, z);
}
