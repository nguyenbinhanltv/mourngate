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

/**
 * What struck the hero: an attack of a type (type * ATTACK_SLOTS + attack), an elite affix, a dungeon affix (both + bit index)
 * or burning ground. The attacks have room for 16 types; a code never leaves the run, so all of this may move.
 */
export const Cause = { Attack: 0, Affix: 128, Dungeon: 144, Crack: 176 } as const;
export const attackCause = (type: number, attack: number): number => Cause.Attack + type * ATTACK_SLOTS + attack;

/** A code from the lowest bit up: cause, type, tier, seed, mark. It stays below bit 31, so it is positive in an Int32Array. */
const CAUSE_BITS = 8;
const TYPE_MASK = 15;
const TIER_AT = CAUSE_BITS + 4;
const SEED_AT = TIER_AT + 2;
/** The type that means the place itself. */
const NOBODY = TYPE_MASK;
/** Tells a code from 0, which blames nobody and nothing. */
const MARK = 1 << 30;

/** Packs a cause and the enemy behind it (-1 = the place itself). The enemy may be gone when the code is read. */
export function blame(w: World, enemy: number, cause: number): number {
  const e = w.enemies;
  if (enemy < 0) return MARK | cause | (NOBODY << CAUSE_BITS);
  return MARK | cause | (e.type[enemy]! << CAUSE_BITS) | (e.tier[enemy]! << TIER_AT) | (Math.floor(e.seed[enemy]! * 0xffff) << SEED_AT);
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
  const type = (code >> CAUSE_BITS) & TYPE_MASK;
  // Half a step up, so that rounding cannot fall into the seed below.
  return { cause: code & ((1 << CAUSE_BITS) - 1), type: type === NOBODY ? -1 : type, tier: (code >> TIER_AT) & 3, seed: (((code >> SEED_AT) & 0xffff) + 0.5) / 0xffff };
}
