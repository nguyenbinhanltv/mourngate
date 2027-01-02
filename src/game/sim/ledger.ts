import { SLOT_COUNT } from '../core/ids';
import { ATTACK_SLOTS, type World } from './world';

/**
 * Who did what to whom, as plain numbers that fit into the pools: the Source of every point of damage to enemies, and a
 * blame code for everything that strikes the hero. run-detail.ts turns both into names.
 */

/** 0..15 are the skills: class * SLOT_COUNT + slot. Reaction, Power and Bell are followed by a Reaction id, the index of a legendary power and a BellRule. Candle: the dead of the Gravedigger. */
export const Source = { Burn: 16, Bleed: 17, Reaction: 18, Thorns: 22, Power: 23, Bell: 34, Candle: 38, None: 255 } as const;
export const SOURCE_COUNT = 40;
export const skillSource = (classId: number, slot: number): number => classId * SLOT_COUNT + slot;
/** `bit` = one LegendaryPower. */
export const powerSource = (bit: number): number => Source.Power + 31 - Math.clz32(bit);

/** What struck the hero: an attack of a type (type * ATTACK_SLOTS + attack), an elite affix, a dungeon affix (both + bit index) or burning ground. */
export const Cause = { Attack: 0, Affix: 48, Dungeon: 64, Crack: 96 } as const;
export const attackCause = (type: number, attack: number): number => Cause.Attack + type * ATTACK_SLOTS + attack;

const CAUSE_BITS = 7;
const NOBODY = 7;
/** Tells a code from 0, which blames nobody and nothing. */
const MARK = 1 << 28;

/** Packs a cause and the enemy behind it (-1 = the place itself). The enemy may be gone when the code is read. */
export function blame(w: World, enemy: number, cause: number): number {
  const e = w.enemies;
  if (enemy < 0) return MARK | cause | (NOBODY << CAUSE_BITS);
  return MARK | cause | (e.type[enemy]! << CAUSE_BITS) | (e.tier[enemy]! << 10) | (Math.floor(e.seed[enemy]! * 0xffff) << 12);
}
/** The same enemy, something else he did. */
export const blameAlso = (code: number, cause: number): number => (code === 0 ? 0 : (code & ~((1 << CAUSE_BITS) - 1)) | cause);

export interface Culprit {
  cause: number;
  /** EnemyType or -1. */
  type: number;
  tier: number;
  /** EnemyPool.seed, as far as names need it. */
  seed: number;
}
export function culpritOf(code: number): Culprit | null {
  if (code === 0) return null;
  const type = (code >> CAUSE_BITS) & 7;
  // Half a step up, so that rounding cannot fall into the seed below.
  return { cause: code & ((1 << CAUSE_BITS) - 1), type: type === NOBODY ? -1 : type, tier: (code >> 10) & 3, seed: (((code >> 12) & 0xffff) + 0.5) / 0xffff };
}
