import { Ev } from '../core/events';
import { BuffId, FallenState, LootKind, Rarity } from '../core/ids';
import { dist2 } from '../core/math';
import { giveBarrier, grantBuff } from './combat';
import { isOpen, nearestOpen } from './nav';
import { FALLEN, HERO } from './tuning';
import type { FallenSim, World } from './world';

/**
 * The hero's own dead. Where he falls a body of ash stays behind, and whoever goes back to it is not the same man for a
 * few seconds. It never takes anything from him: the gate says that nothing he carries is lost, and that stays true.
 * Where he rises again it lends him its strength. In the vigil and the trial, where a fall ends the run, it waits for the
 * next one and holds ash; run-rules.ts keeps it in the save until then. There is only ever one body per place.
 */

/** What is left of an earlier run. */
export interface Fallen {
  x: number;
  z: number;
  yaw: number;
  classId: number;
  /** The wave or round on which he fell, 1-based. */
  wave: number;
  ash: number;
}

export const createFallen = (): FallenSim => ({ state: FallenState.None, x: 0, z: 0, yaw: 0, classId: 0, wave: 0, ash: 0 });

/** In the step of his death. Until he rises he lies there himself. */
export function fallHere(w: World): void {
  const { x, z, yaw, classId } = w.hero;
  put(w, FallenState.Falling, { x, z, yaw, classId, wave: 0, ash: 0 });
}

export function riseFrom(w: World): void {
  if (w.fallen.state === FallenState.Falling) w.fallen.state = FallenState.Lies;
}

/** Before a run begins: the body of the last one. */
export const layFallen = (w: World, was: Fallen): void => put(w, FallenState.Lies, was);

/** On ground where he can be reached: a leap ends over a pit as well, and another ring has its pillars elsewhere. */
function put(w: World, state: number, was: Fallen): void {
  const f = w.fallen;
  Object.assign(f, was);
  f.state = state;
  if (!isOpen(w.nav, was.x, was.z, HERO.radius)) nearestOpen(w.nav, was.x, was.z, HERO.radius, f);
}

export function stepFallen(w: World): void {
  const f = w.fallen;
  const h = w.hero;
  if (f.state !== FallenState.Lies || h.dead || h.y > 0 || dist2(h.x, h.z, f.x, f.z) > FALLEN.reach ** 2) return;
  f.state = FallenState.None;
  w.events.push(Ev.Fallen, f.classId, f.wave, f.x, f.z, 0, 0, f.ash);
  if (f.wave > 0) {
    // No strength from an earlier run: times and waves are compared with each other.
    if (f.ash > 0) w.events.push(Ev.LootPickup, 0, Rarity.Common, f.x, f.z, 0, 0, f.ash, LootKind.Material);
    return;
  }
  giveBarrier(w, w.stats.maxHp * FALLEN.barrier * w.stats.barrierPower, FALLEN.barrierSeconds);
  grantBuff(w, BuffId.Shrine, FALLEN.blessing);
}
