import { clamp } from '../core/math';
import type { Rng } from '../core/rng';
import { DUNGEON, LEVEL_SCALE } from '../sim/tuning';
import type { World } from '../sim/world';
import type { Profile } from './items';

export interface TierDef {
  id: string;
  name: string;
  text: string;
  /** Multipliers over Pilgrim at the same hero level. */
  hp: number;
  damage: number;
  xp: number;
  loot: number;
  /** Item and monster levels above the hero. */
  levels: number;
  /** Dungeon affixes rolled for a generated dungeon. */
  affixes: number;
}

/** Killing a boss on a tier unlocks the next one. Only `name` and `text` are ever shown. */
export const TIERS: readonly TierDef[] = [
  { id: 'pilgrim', name: 'Pilgrim', text: 'The road as the old maps describe it.', hp: 1, damage: 1, xp: 1, loot: 1, levels: 0, affixes: 1 },
  { id: 'penance', name: 'Confession', text: 'The dead remember your name.', hp: 1.8, damage: 1.35, xp: 1.4, loot: 1.3, levels: 4, affixes: 2 },
  { id: 'torment1', name: 'Contrition', text: 'The bells no longer stop.', hp: 2.75, damage: 1.9, xp: 1.9, loot: 1.7, levels: 9, affixes: 2 },
  { id: 'torment2', name: 'Mortification', text: 'No candle stays lit for long.', hp: 4.8, damage: 2.6, xp: 2.5, loot: 2.2, levels: 14, affixes: 3 },
  { id: 'torment3', name: 'Martyrdom', text: 'What drowned has learned to walk.', hp: 8.4, damage: 3.6, xp: 3.2, loot: 2.8, levels: 19, affixes: 3 },
  { id: 'torment4', name: 'Perdition', text: 'Nobody has come back to describe it.', hp: 14, damage: 5, xp: 4, loot: 3.5, levels: 25, affixes: 4 },
];
export const TIER_COUNT = TIERS.length;

const tierAt = (index: number): TierDef => TIERS[clamp(Math.floor(index), 0, TIERS.length - 1)]!;

/** Level of monsters and of the items they drop. */
export const monsterLevel = (heroLevel: number, tier: number): number => heroLevel + tierAt(tier).levels;

export const isTierUnlocked = (p: Profile, tier: number): boolean => tier >= 0 && tier < TIERS.length && tier <= p.tierUnlocked;

/** Call after a boss kill on `tier`. True when that opened a new tier. */
export function unlockNextTier(p: Profile, tier: number): boolean {
  if (tier !== p.tierUnlocked || tier >= TIERS.length - 1) return false;
  p.tierUnlocked = tier + 1;
  return true;
}

/** Bits of World.tier.affixes. */
export const DungeonAffix = {
  coldFloors: 1 << 0,
  volatileDead: 1 << 1,
  huntingStorm: 1 << 2,
  thinVeil: 1 << 3,
  famine: 1 << 4,
  heavyTithe: 1 << 5,
  swiftDead: 1 << 6,
  ironRanks: 1 << 7,
  bloodPrice: 1 << 8,
  longShadow: 1 << 9,
  swollenRanks: 1 << 10,
  whettedBlades: 1 << 11,
} as const;
export type DungeonAffixId = keyof typeof DungeonAffix;

export interface DungeonAffixDef {
  id: DungeonAffixId;
  bit: number;
  name: string;
  text: string;
  /** Added to the tier's loot and xp multipliers, as a share. */
  reward: number;
  /** Already folded into World.tier by applyDifficulty; the other effects are numbers in tuning DUNGEON. */
  hp: number;
  damage: number;
}

const pct = (v: number): string => `${Math.round(v * 100)}%`;
const D = DUNGEON;
const dungeonAffix = (id: DungeonAffixId, name: string, reward: number, text: string, hp = 1, damage = 1): DungeonAffixDef => ({
  id, bit: DungeonAffix[id], name, reward, text, hp, damage,
});

/** DUNGEON_AFFIXES[i] belongs to bit i. */
export const DUNGEON_AFFIXES: readonly DungeonAffixDef[] = [
  dungeonAffix('coldFloors', 'Cold Floors', 0.1, `Every ${D.coldFloors.every} seconds frost gathers under your feet, then bursts and chills you for ${D.coldFloors.chill} seconds.`),
  dungeonAffix('volatileDead', 'Bursting Dead', 0.12, `Slain enemies have a ${pct(D.volatileDead.chance)} chance to burst after ${D.volatileDead.windup} seconds.`),
  dungeonAffix('huntingStorm', 'Hunting Storm', 0.14, `Lightning strikes where you are heading every ${D.huntingStorm.every} seconds.`),
  dungeonAffix('thinVeil', 'Thin Veil', 0.12, `${pct(D.thinVeil.chance)} of the slain climb out again as Husks.`),
  dungeonAffix('famine', 'Famine', 0.1, `All healing is reduced by ${pct(1 - D.famine.healing)}.`),
  dungeonAffix('heavyTithe', 'Heavy Tithe', 0.08, `Skills cost ${pct(D.heavyTithe.cost - 1)} more.`),
  dungeonAffix('swiftDead', 'Swift Dead', 0.12, `Enemies move ${pct(D.swiftDead.speed - 1)} and strike ${pct(D.swiftDead.attack - 1)} faster.`),
  dungeonAffix('ironRanks', 'Iron Ranks', 0.1, `Enemies within ${D.ironRanks.radius} m of a living elite take ${pct(1 - D.ironRanks.taken)} less damage.`),
  dungeonAffix('bloodPrice', 'Blood Price', 0.12, `Enemy blows bleed for ${pct(D.bloodPrice.share)} of their damage over ${D.bloodPrice.seconds} seconds.`),
  dungeonAffix('longShadow', 'Long Shadow', 0.1, `Enemy missiles fly ${pct(D.longShadow.speed - 1)} faster and come with ${D.longShadow.count} more.`),
  dungeonAffix('swollenRanks', 'Swollen Ranks', 0.1, `Enemies have ${pct(D.swollenRanks.hp - 1)} more life.`, D.swollenRanks.hp),
  dungeonAffix('whettedBlades', 'Whetted Blades', 0.12, `Enemies deal ${pct(D.whettedBlades.damage - 1)} more damage.`, 1, D.whettedBlades.damage),
];

export const dungeonAffixesOf = (bits: number): DungeonAffixDef[] => DUNGEON_AFFIXES.filter((a) => bits & a.bit);

/** Rolls as many different affixes as the tier asks for. */
export function rollDungeonAffixes(rng: Rng, tier: number): number {
  let bits = 0;
  for (let left = tierAt(tier).affixes; left > 0; left--) bits |= rng.pick(DUNGEON_AFFIXES.filter((a) => !(bits & a.bit))).bit;
  return bits;
}

export const levelHp = (level: number): number => LEVEL_SCALE.hpGrowth ** (level - 1) * (1 + LEVEL_SCALE.hpLinear * (level - 1));
export const levelDamage = (level: number): number => LEVEL_SCALE.damageGrowth ** (level - 1);
export const levelXp = (level: number): number => LEVEL_SCALE.xpGrowth ** (level - 1);

/**
 * Fills World.tier for a run: monster strength at the hero's level, times the tier, times the dungeon affixes. This is
 * the only place where monsters scale; enemy tables in tuning stay at level 1 values.
 */
export function applyDifficulty(out: World['tier'], tier: number, heroLevel: number, affixes: number): void {
  const t = tierAt(tier);
  out.index = TIERS.indexOf(t);
  out.hp = levelHp(heroLevel) * t.hp;
  out.damage = levelDamage(heroLevel) * t.damage;
  out.xp = levelXp(heroLevel) * t.xp;
  out.loot = t.loot;
  out.affixes = affixes;
  for (const a of DUNGEON_AFFIXES) {
    if (!(affixes & a.bit)) continue;
    out.hp *= a.hp;
    out.damage *= a.damage;
    out.xp *= 1 + a.reward;
    out.loot *= 1 + a.reward;
  }
}
