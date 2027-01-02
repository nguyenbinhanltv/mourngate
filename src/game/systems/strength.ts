import { Slot } from '../core/ids';

/**
 * Which of his skills the hero has: one bit per SkillSlot. Nearly always all of them. Only a new hero wakes with few, and
 * the packs on his way give the others back (sim/waking.ts). The mask belongs to the save and not to one class: both
 * classes have the same slots, so whoever changes keeps what has come back.
 */
export const FULL = 0xff;
/** What nobody can take from him: to strike, to step aside, to drink. */
export const WAKING = (1 << Slot.Basic) | (1 << Slot.Evade) | (1 << Slot.Potion);

/**
 * The mask out of a save. Every save from before it has none, and whoever played before must never miss a skill, so
 * everything that cannot be meant counts as all of them. `played`: the same save knows a level or a run.
 */
export function readStrength(v: unknown, played: boolean): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > FULL || (v === 0 && played)) return FULL;
  return v | WAKING;
}
