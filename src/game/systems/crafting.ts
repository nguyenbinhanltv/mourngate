import type { ItemRef } from '../api';
import { Rarity } from '../core/ids';
import type { Rng } from '../core/rng';
import { LEVEL_SCALE } from '../sim/tuning';
import { ANY_CLASS, baseOf, magicName, rollAffix } from './item-gen';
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

export const canPay = (p: Profile, c: CraftCost): boolean => p.gold >= c.gold && p.ash >= c.ash && p.sigils >= c.sigils;
const pay = (p: Profile, c: CraftCost): void => {
  p.gold -= c.gold;
  p.ash -= c.ash;
  p.sigils -= c.sigils;
};

export function salvageYield(it: Item): { ash: number; sigils: number } {
  let spent = 0;
  for (let n = 0; n < it.upgraded; n++) spent += cost(it, CRAFT.upgrade, n + 1, 0).ash;
  return { ash: Math.round(CRAFT.salvageAsh[it.rarity] * ashScale(it.ilvl) + spent * CRAFT.upgradeRefund), sigils: CRAFT.salvageSigils[it.rarity] };
}

export function salvageItem(p: Profile, index: number): boolean {
  const it = p.inventory[index];
  if (!it || it.locked) return false;
  const gain = salvageYield(it);
  p.ash += gain.ash;
  p.sigils += gain.sigils;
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
