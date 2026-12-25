import type { ItemRef } from '../api';
import { Rarity, type RarityT } from '../core/ids';
import type { Rng } from '../core/rng';
import { LEVEL_SCALE } from '../sim/tuning';
import { ANY_CLASS, baseOf, legendaryName, magicName, rollAffix } from './item-gen';
import { powersFor } from './items-powers';
import type { Item, Profile } from './items';
import { itemAt } from './profile';

export interface CraftCost {
  gold: number;
  ash: number;
  sigils: number;
}

export const CRAFT = {
  maxUpgrade: 5,
  /** Ash and sigils from salvage per rarity; ash grows with item level. */
  salvageAsh: [1, 2, 5, 12, 20],
  salvageSigils: [0, 0, 0, 1, 2],
  ashPerLevel: 0.03,
  /** Share of the ash spent on upgrades that comes back. */
  upgradeRefund: 0.5,
  reroll: { gold: 90, ash: 4 },
  /** Cost of the first upgrade; the n-th costs n times as much. */
  upgrade: { gold: 70, ash: 3 },
  /** The last two upgrades also take sigils. */
  sigilsFromUpgrade: 4,
  /** Setting a relic into an item. More sigils than salvage gives back, or a rare item would be worth more broken than whole. */
  enshrine: { gold: 260, ash: 10, sigils: 2 },
  rarityCost: [0.6, 0.8, 1, 1.6, 2],
} as const;

/** Prices follow the size of gold piles. */
const goldScale = (ilvl: number): number => LEVEL_SCALE.goldGrowth ** (ilvl - 1);
const ashScale = (ilvl: number): number => 1 + CRAFT.ashPerLevel * (ilvl - 1);

const cost = (it: Item, base: { gold: number; ash: number }, step: number, sigils: number): CraftCost => {
  const f = CRAFT.rarityCost[it.rarity] * step;
  return { gold: Math.round(base.gold * f * goldScale(it.ilvl)), ash: Math.max(1, Math.round(base.ash * f * ashScale(it.ilvl))), sigils };
};
export const rerollCost = (it: Item): CraftCost => cost(it, CRAFT.reroll, 1, 0);
/** Cost of the next upgrade. */
export const upgradeCost = (it: Item): CraftCost =>
  cost(it, CRAFT.upgrade, it.upgraded + 1, Math.max(0, it.upgraded + 2 - CRAFT.sigilsFromUpgrade));

/** What the tempers of an item cost at a rarity. Salvage gives a share of this ash back. */
const tempers = (it: Item, rarity: RarityT): { gold: number; ash: number } => {
  const sum = { gold: 0, ash: 0 };
  for (let n = 1; n <= it.upgraded; n++) {
    const c = cost({ ...it, rarity }, CRAFT.upgrade, n, 0);
    sum.gold += c.gold;
    sum.ash += c.ash;
  }
  return sum;
};
/**
 * Cost of setting a relic into an item. A rare item becomes legendary: what its tempers would have cost more by then is due
 * now, so that neither the order of the work nor a later salvage makes a difference.
 */
export function enshrineCost(it: Item): CraftCost {
  const price = cost(it, CRAFT.enshrine, 1, CRAFT.enshrine.sigils);
  const [due, paid] = [tempers(it, Rarity.Legendary), tempers(it, it.rarity)];
  return { ...price, gold: price.gold + due.gold - paid.gold, ash: price.ash + due.ash - paid.ash };
}

export const canPay = (p: Profile, c: CraftCost): boolean => p.gold >= c.gold && p.ash >= c.ash && p.sigils >= c.sigils;
const pay = (p: Profile, c: CraftCost): void => {
  p.gold -= c.gold;
  p.ash -= c.ash;
  p.sigils -= c.sigils;
};

export function salvageYield(it: Item): { ash: number; sigils: number } {
  const spent = tempers(it, it.rarity).ash;
  return { ash: Math.round(CRAFT.salvageAsh[it.rarity] * ashScale(it.ilvl) + spent * CRAFT.upgradeRefund), sigils: CRAFT.salvageSigils[it.rarity] };
}

export const hasRelic = (p: Profile, power: number): boolean => power >= 0 && (p.relics & (1 << power)) !== 0;

/** Breaks an item down. The power of a legendary or unique item stays with the smith as a relic. */
export function salvageItem(p: Profile, index: number): boolean {
  const it = p.inventory[index];
  if (!it || it.locked) return false;
  const gain = salvageYield(it);
  p.ash += gain.ash;
  p.sigils += gain.sigils;
  if (it.power >= 0) p.relics |= 1 << it.power;
  p.inventory[index] = null;
  return true;
}

/** Salvages every unlocked inventory item up to and including a rarity; returns the count. */
export function salvageAll(p: Profile, maxRarity: number): number {
  let count = 0;
  for (let i = 0; i < p.inventory.length; i++) {
    const it = p.inventory[i];
    if (it && it.rarity <= maxRarity && salvageItem(p, i)) count++;
  }
  return count;
}

/** One affix per item may be rerolled, again and again; uniques keep their identity. */
export function canReroll(it: Item, affixIndex: number): boolean {
  if (it.rarity === Rarity.Unique || !it.affixes[affixIndex]) return false;
  return it.affixes.every((a, i) => i === affixIndex || !a.rerolled);
}

export function rerollAffix(p: Profile, ref: ItemRef, affixIndex: number, rng: Rng): boolean {
  const it = itemAt(p, ref);
  if (!it || !canReroll(it, affixIndex)) return false;
  const price = rerollCost(it);
  if (!canPay(p, price)) return false;
  pay(p, price);
  const base = baseOf(it.base)!;
  const next = rollAffix(rng, it, base.classId === ANY_CLASS ? p.classId : base.classId, affixIndex);
  next.rerolled = true;
  it.affixes[affixIndex] = next;
  if (it.rarity === Rarity.Magic) it.name = magicName(it);
  return true;
}

export function upgradeItem(p: Profile, ref: ItemRef): boolean {
  const it = itemAt(p, ref);
  if (!it || it.upgraded >= CRAFT.maxUpgrade) return false;
  const price = upgradeCost(it);
  if (!canPay(p, price)) return false;
  pay(p, price);
  it.upgraded++;
  return true;
}

/** Powers a relic can give to this item: the ones it could have dropped with. Only rare and legendary items take a relic. */
export function relicsFor(it: Item, classId: number): number[] {
  if (it.rarity !== Rarity.Rare && it.rarity !== Rarity.Legendary) return [];
  const own = baseOf(it.base)!.classId;
  return powersFor(it.slot, own === ANY_CLASS ? classId : own);
}

export const canEnshrine = (p: Profile, it: Item, power: number): boolean =>
  hasRelic(p, power) && it.power !== power && relicsFor(it, p.classId).includes(power);

/** Sets a relic into an item. The relic stays with the smith, a rare item becomes legendary, a power that was there is gone. */
export function enshrine(p: Profile, ref: ItemRef, power: number): boolean {
  const it = itemAt(p, ref);
  if (!it || !canEnshrine(p, it, power)) return false;
  const price = enshrineCost(it);
  if (!canPay(p, price)) return false;
  pay(p, price);
  it.power = power;
  it.rarity = Rarity.Legendary;
  it.name = legendaryName(it.base, power);
  return true;
}
