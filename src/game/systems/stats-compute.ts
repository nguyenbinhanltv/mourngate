import { ClassId, DamageType, Slot } from '../core/ids';
import { COMBAT, LEVEL_SCALE, RANK } from '../sim/tuning';
import { AFFIXES, GEN, affixOf, baseOf } from './item-gen';
import { EQUIP_SLOT_COUNT, EquipSlot, type Item, type ItemAffix, type Profile, type StatId } from './items';
import { wholeSet } from './item-sets';
import { applyParagon } from './paragon';
import { SkillMod, applySkills } from './skill-tree';
import { createStats, type HeroStats } from './stats';
import { monsterLevel } from './tiers';

export const LEVEL_CAP = 50;

export type StatTotals = Record<StatId, number>;
export const createTotals = (): StatTotals => Object.fromEntries(AFFIXES.map((a) => [a.stat, 0])) as StatTotals;

/** What a hero has before gear. Growth constants are shared with items so that neither side falls behind. */
const HERO_BASE = {
  [ClassId.Penitent]: { hp: 300, damage: 8, armorPerLevel: 4, critChance: 0.05, regen: 2, resourceRegen: 3 },
  [ClassId.Rimebinder]: { hp: 220, damage: 6, armorPerLevel: 1.6, critChance: 0.06, regen: 1.2, resourceRegen: 4 },
} as const;
const COMMON = {
  /** Weapon damage spread around the average. */
  spread: 0.14,
  critDamage: 0.5, vulnerableDamage: 0.2, overpowerChance: 0.03, overpowerDamage: 0.5,
  maxResource: 100, potionMax: 4, potionHeal: 0.35, evadeCharges: 2, evadeCooldown: 3.5,
  /** Resistance uses the armour curve with the same constant. */
  resistK: COMBAT.armourK,
} as const;
const CAPS = {
  attackSpeed: 1.8, critChance: 0.75, moveSpeed: 1.35, cooldownReduction: 0.4, armor: 0.85, resist: 0.7, areaSize: 1.6,
  potionMax: 8, evadeCooldown: 1.4,
} as const;
/** Each smith upgrade raises the implicit and every affix. */
export const UPGRADE_BONUS = 0.05;

const upgradeFactor = (it: Item): number => 1 + UPGRADE_BONUS * it.upgraded;
/** Implicit and affix values as they count, upgrades included. */
export const implicitOf = (it: Item): number => it.implicit * upgradeFactor(it);
export const affixTotal = (it: Item, a: ItemAffix): number => (affixOf(a.stat)?.growth === 'fixed' ? a.value : a.value * upgradeFactor(it));

const totals = createTotals();
const cap = (v: number, max: number): number => (v > max ? max : v);
/** Armour curve: rating against a level. */
const mitigation = (rating: number, level: number, k: number): number => rating / (rating + k * level);

/** Full pipeline: base(class, level) + gear + tree + paragon. Writes `out` in place and allocates nothing. */
export function computeStats(p: Profile, out: HeroStats): void {
  const classId = p.classId;
  const level = p.level;
  const base = HERO_BASE[classId as ClassKey];
  for (let i = 0; i < AFFIXES.length; i++) totals[AFFIXES[i]!.stat] = 0;

  const gear = p.equipped[classId]!;
  let weapon = 0;
  let powers = 0;
  for (let s = 0; s < EQUIP_SLOT_COUNT; s++) {
    const it = gear[s];
    if (!it) continue;
    const implicit = implicitOf(it);
    if (it.slot === EquipSlot.Weapon) weapon = implicit;
    else totals[it.slot === EquipSlot.Helm || it.slot === EquipSlot.Armor ? 'armor' : 'resist'] += implicit;
    const trait = baseOf(it.base)?.trait;
    if (trait) totals[trait.stat] += trait.value;
    for (let i = 0; i < it.affixes.length; i++) {
      const a = it.affixes[i]!;
      totals[a.stat] += affixTotal(it, a);
    }
    if (it.power >= 0) powers |= 1 << it.power;
  }
  applySkills(p.skills[classId]!, classId, level, out, totals);
  applyParagon(p.paragon[classId]!, classId, level, totals);

  const average = (base.damage * GEN.damageGrowth ** (level - 1) + weapon + totals.damageFlat) * (1 + totals.damagePct);
  const lifeScale = GEN.lifeGrowth ** (level - 1);
  const enemyLevel = monsterLevel(level, p.tier);
  out.level = level;
  out.powers = powers;
  out.set = wholeSet(gear);
  out.damageMin = average * (1 - COMMON.spread);
  out.damageMax = average * (1 + COMMON.spread);
  out.maxHp = Math.round((base.hp * lifeScale + totals.maxHp) * (1 + totals.hpPct));
  out.hpRegen = base.regen * lifeScale + totals.hpRegen;
  out.maxResource = COMMON.maxResource + totals.maxResource;
  out.resourceRegen = base.resourceRegen;
  out.resourceGain = 1 + totals.resourceGain;
  out.attackSpeed = cap(1 + totals.attackSpeed, CAPS.attackSpeed);
  out.critChance = cap(base.critChance + totals.critChance, CAPS.critChance);
  out.critDamage = COMMON.critDamage + totals.critDamage;
  out.vulnerableDamage = COMMON.vulnerableDamage + totals.vulnerableDamage;
  out.overpowerChance = COMMON.overpowerChance;
  out.overpowerDamage = COMMON.overpowerDamage + totals.overpowerDamage;
  out.typeDamage[DamageType.Physical] = totals.physicalDamage;
  out.typeDamage[DamageType.Holy] = totals.holyDamage;
  out.typeDamage[DamageType.Fire] = totals.fireDamage;
  out.typeDamage[DamageType.Frost] = totals.frostDamage;
  out.typeDamage[DamageType.Shadow] = totals.shadowDamage;
  out.typeDamage[DamageType.Bleed] = totals.bleedDamage;
  out.moveSpeed = cap(1 + totals.moveSpeed, CAPS.moveSpeed);
  out.cooldownReduction = cap(totals.cooldownReduction, CAPS.cooldownReduction);
  out.armor = Math.round(base.armorPerLevel * level + totals.armor);
  out.damageReduction = cap(mitigation(out.armor, enemyLevel, COMBAT.armourK), CAPS.armor);
  out.resist = cap(mitigation(totals.resist, enemyLevel, COMMON.resistK), CAPS.resist);
  out.lifeOnHit = totals.lifeOnHit;
  out.lifeOnKill = totals.lifeOnKill;
  out.barrierPower = 1 + totals.barrierPower;
  out.areaSize = cap(1 + totals.areaSize, CAPS.areaSize);
  out.thorns = totals.thorns;
  out.magicFind = totals.magicFind;
  out.goldFind = totals.goldFind;
  out.potionMax = cap(COMMON.potionMax + totals.potionMax, CAPS.potionMax);
  out.potionHeal = COMMON.potionHeal;
  out.evadeCharges = COMMON.evadeCharges + (out.skillMods[Slot.Evade]! & SkillMod.extraCharge ? 1 : 0);
  const recharge = COMMON.evadeCooldown * (1 - totals.evadeCooldown) * (1 - RANK.evade * (out.skillRank[Slot.Evade]! - 1));
  out.evadeCooldown = recharge < CAPS.evadeCooldown ? CAPS.evadeCooldown : recharge;
  out.staggerPower = 1 + totals.staggerPower;
  out.written++;
}
type ClassKey = keyof typeof HERO_BASE;

/** Experience from level `l` to `l + 1`. At the cap the same amount buys one paragon point. */
export function xpForLevel(l: number): number {
  const level = Math.min(Math.max(1, Math.floor(l)), LEVEL_CAP);
  return Math.round((XP.base + XP.linear * (level - 1)) * XP.growth ** (level - 1) / 10) * 10;
}
/** Kills are worth `growth` more per level too, so `linear` alone decides how much longer each level takes. */
const XP = { base: 180, linear: 95, growth: LEVEL_SCALE.xpGrowth } as const;

/** One number for "how good is this drop", roughly 30 at level 1 and 900 at the end. */
export function itemPower(it: Item): number {
  let rolls = 0;
  for (let i = 0; i < it.affixes.length; i++) rolls += it.affixes[i]!.roll;
  const quality = it.affixes.length > 0 ? rolls / it.affixes.length : 0;
  return Math.round((ITEM_POWER.base + ITEM_POWER.perLevel * it.ilvl) * ITEM_POWER.rarity[it.rarity] * (1 + ITEM_POWER.quality * quality) * upgradeFactor(it));
}
const ITEM_POWER = { base: 20, perLevel: 7.2, rarity: [1, 1.06, 1.14, 1.24, 1.3], quality: 0.06 } as const;

/** Share of fights in which the sheet assumes the target is Vulnerable. */
const VULNERABLE_UPTIME = 0.35;
/** Damage per second of a coefficient 1 hit at the hero's own attack rate, all averages included. */
export function attackScore(s: HeroStats, classId: number): number {
  const main = MAIN_TYPES[classId]!;
  let type = 0;
  for (let i = 0; i < main.length; i++) type += s.typeDamage[main[i]!]! / main.length;
  const average = (s.damageMin + s.damageMax) / 2;
  return Math.round(
    average * s.attackSpeed * (1 + s.critChance * s.critDamage) * (1 + type) * (1 + VULNERABLE_UPTIME * s.vulnerableDamage) * (1 + s.overpowerChance * s.overpowerDamage),
  );
}
const MAIN_TYPES: Readonly<Record<number, readonly number[]>> = {
  [ClassId.Penitent]: [DamageType.Physical, DamageType.Fire],
  [ClassId.Rimebinder]: [DamageType.Frost],
};

/** Raw damage the hero survives: life behind armour, half of it also behind resistance. */
export const toughnessScore = (s: HeroStats): number => Math.round(s.maxHp / (1 - s.damageReduction) / (1 - s.resist / 2));

export interface Comparison { attack: number; toughness: number }
const before = createStats();
const after = createStats();
/** Change of both scores if `item` replaced what is worn in its slot by the active class. */
export function compareItem(p: Profile, item: Item): Comparison {
  const gear = p.equipped[p.classId]!;
  const worn = gear[item.slot] ?? null;
  computeStats(p, before);
  gear[item.slot] = item;
  computeStats(p, after);
  gear[item.slot] = worn;
  return {
    attack: attackScore(after, p.classId) - attackScore(before, p.classId),
    toughness: toughnessScore(after) - toughnessScore(before),
  };
}
