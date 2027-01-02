import type { LevelDef } from '@/contracts/level';
import { Ev } from '../core/events';
import { Slot, SLOT_COUNT } from '../core/ids';
import { FULL } from '../systems/strength';
import { skillCost } from './combat';
import { GroupState } from './director';
import { layFallen } from './fallen';
import { WAKE } from './tuning';
import type { World } from './world';

/**
 * A new hero wakes with few of his skills, and the packs on his way bring the others back, one after the other. Nothing of
 * it lies on the ground: a thing can be missed, and nobody reads in a fight. A pack wakes, and the skill it asks for flies
 * to him (LevelDef.embers, docs/first-ten-minutes.md). He may walk as he likes: whatever pack he meets first, the skills
 * come in the order of the level.
 */
export interface WakingState {
  /** Per LevelDef.embers: the spawn group where its flame stands. */
  readonly flames: Uint8Array;
  /** Per spawn group: the skills it brings, one bit each. */
  readonly brings: Uint8Array;
  /** Skills whose pack has woken, one bit each, and per SkillSlot that pack. */
  due: number;
  readonly from: Uint8Array;
  /** SkillSlot on its way to him or -1, where it set out, and its seconds so far. */
  slot: number;
  x: number;
  z: number;
  t: number;
  /** World.time from which the next one may set out. */
  freeAt: number;
}

export function createWaking({ embers = [], spawns }: LevelDef): WakingState {
  const brings = new Uint8Array(spawns.length);
  const groupOf = (id: string): number => spawns.findIndex((g) => g.id === id);
  for (const { slot, groups } of embers) for (const id of groups) brings[groupOf(id)]! |= 1 << slot;
  return { flames: Uint8Array.from(embers, (e) => groupOf(e.groups[0]!)), brings, due: 0, from: new Uint8Array(SLOT_COUNT), slot: -1, x: 0, z: 0, t: 0, freeAt: 0 };
}

/** Before a campaign begins: he has the skills of `strength`, and while he lacks some the beginning is softer. `first`: he has done nothing yet. */
export function wake(w: World, strength: number, first: boolean): void {
  w.hero.skills = strength;
  if (strength === FULL) return;
  ease(w);
  const { waking, spawns } = w.level;
  if (!waking) return;
  const g = spawns.findIndex((s) => s.id === waking.group);
  w.director.groupSize[g] = Math.min(w.director.groupSize[g]!, waking.bodies);
  if (first) layFallen(w, { x: waking.x, z: waking.z, yaw: waking.yaw, classId: w.hero.classId, wave: 0, ash: 0 });
}
/** He is not told. */
const ease = (w: World): void => void (w.director.enemyDamage = w.hero.skills & (1 << Slot.Tactical) ? 1 : WAKE.blows);

/** After the director, and only while he lacks something. */
export function stepWaking(w: World, dt: number): void {
  const s = w.waking;
  const h = w.hero;
  const { groupState, groupSize } = w.director;
  for (let g = 0; g < groupState.length; g++) {
    // A pack that fell in the step in which it woke has woken too. One without bodies was never there.
    if (groupState[g]! < GroupState.Awake || groupSize[g] === 0) continue;
    const fresh = s.brings[g]! & ~h.skills & ~s.due;
    if (fresh === 0) continue;
    s.due |= fresh;
    for (let slot = 0; slot < SLOT_COUNT; slot++) if (fresh & (1 << slot)) s.from[slot] = g;
  }
  // It waits until he has risen.
  if (h.dead) return;
  if (s.slot >= 0) {
    s.t += dt;
    if (s.t >= WAKE.flight) arrive(w);
    return;
  }
  if (s.due === 0 || w.time < s.freeAt) return;
  for (const { slot } of w.level.embers!) {
    if (!(s.due & (1 << slot))) continue;
    const from = w.level.spawns[s.from[slot]!]!;
    s.slot = slot;
    s.x = from.x;
    s.z = from.z;
    s.t = 0;
    w.events.push(Ev.SkillBack, slot, 0, s.x, s.z, 0, 0, WAKE.flight);
    return;
  }
}

/** It is his again, and he can use it at once: the pack that asks for it stands before him. */
function arrive(w: World): void {
  const s = w.waking;
  const h = w.hero;
  const { slot } = s;
  h.skills |= 1 << slot;
  ease(w);
  h.charges[slot] = h.chargesMax[slot]!;
  h.cooldown[slot] = 0;
  h.resource = Math.max(h.resource, Math.min(w.stats.maxResource, skillCost(w, slot)));
  s.due &= ~(1 << slot);
  s.slot = -1;
  s.freeAt = w.time + WAKE.gap;
}

/** Everything at once, for whoever does not want to wait. */
export function giveAll(w: World): void {
  w.hero.skills = FULL;
  ease(w);
  w.waking.due = 0;
  w.waking.slot = -1;
}
