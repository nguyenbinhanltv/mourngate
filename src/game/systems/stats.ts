import { SLOT_COUNT } from '../core/ids';

/** Everything combat reads about the hero. Filled by computeStats (systems/stats-compute.ts). Multipliers are 1-based. */
export interface HeroStats {
  level: number;
  maxHp: number;
  hpRegen: number;
  maxResource: number;
  resourceRegen: number;
  /** Weapon damage range before skill coefficient. */
  damageMin: number;
  damageMax: number;
  attackSpeed: number;
  critChance: number;
  critDamage: number;
  vulnerableDamage: number;
  overpowerChance: number;
  overpowerDamage: number;
  /** Additive % per DamageType, 0.2 = +20 %. */
  typeDamage: Float32Array;
  moveSpeed: number;
  cooldownReduction: number;
  resourceGain: number;
  armor: number;
  /** Fraction of damage removed by armour at the current tier, 0..0.85. */
  damageReduction: number;
  resist: number;
  lifeOnHit: number;
  lifeOnKill: number;
  barrierPower: number;
  areaSize: number;
  thorns: number;
  magicFind: number;
  goldFind: number;
  potionMax: number;
  potionHeal: number;
  evadeCharges: number;
  evadeCooldown: number;
  staggerPower: number;
  /** Rank 1..5 per slot and the unlocked modifier bits per slot (systems/skill-tree.ts). */
  skillRank: Uint8Array;
  skillMods: Uint32Array;
  /** LegendaryPower bits (systems/items.ts). */
  powers: number;
  /** SetId of the set that is whole (systems/item-sets.ts), or -1. */
  set: number;
  /** How often computeStats has written here: whoever asks in every step whether anything is new reads one number. */
  written: number;
}

export function createStats(): HeroStats {
  return {
    level: 1, maxHp: 300, hpRegen: 2, maxResource: 100, resourceRegen: 3, damageMin: 18, damageMax: 24, attackSpeed: 1,
    critChance: 0.08, critDamage: 0.5, vulnerableDamage: 0.2, overpowerChance: 0.03, overpowerDamage: 0.5,
    typeDamage: new Float32Array(8), moveSpeed: 1, cooldownReduction: 0, resourceGain: 1, armor: 0, damageReduction: 0, resist: 0,
    lifeOnHit: 0, lifeOnKill: 0, barrierPower: 1, areaSize: 1, thorns: 0, magicFind: 0, goldFind: 0,
    potionMax: 4, potionHeal: 0.35, evadeCharges: 2, evadeCooldown: 3.5, staggerPower: 1,
    skillRank: new Uint8Array(SLOT_COUNT).fill(1), skillMods: new Uint32Array(SLOT_COUNT), powers: 0, set: -1, written: 0,
  };
}
