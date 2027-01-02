import type { ItemRef, RunKind } from '../api';
import { ClassId, Rarity } from '../core/ids';
import { ANY_CLASS, baseOf, plainItem } from './item-gen';
import { EQUIP_SLOT_COUNT, INVENTORY_SIZE, STASH_SIZE, type EquipSlotT, type Item, type Profile, type RunBest } from './items';
import { PARAGON_LEVEL } from './paragon';
import { LEVEL_CAP, itemPower, xpForLevel } from './stats-compute';
import { FULL, UNSEEN } from './strength';
import { TIER_COUNT, unlockNextTier } from './tiers';

/** Bump together with a new entry in save.ts MIGRATIONS. */
export const PROFILE_VERSION = 3;
export const CLASS_COUNT = Object.keys(ClassId).length;

/**
 * Weapon, helm and armour each class starts with: what he wears in the picture of the class choice, so that the hero who
 * steps into the crypt is the one the player chose, and the first helm or chest that drops is a change that he sees.
 */
export const STARTER: Readonly<Record<number, readonly [weapon: string, helm: string, armor: string]>> = {
  [ClassId.Penitent]: ['greatsword', 'greathelm', 'plate_penitent'],
  [ClassId.Rimebinder]: ['staff_rime', 'hood_votive', 'robe_mourner'],
};

const emptySlots = (n: number): (Item | null)[] => new Array<Item | null>(n).fill(null);

export const RUN_KINDS: readonly RunKind[] = ['campaign', 'dungeon', 'bossrush', 'waves'];
const createBests = (): Profile['bests'] =>
  Object.fromEntries(RUN_KINDS.map((kind) => [kind, Array.from({ length: TIER_COUNT }, (): RunBest => ({ time: 0, wave: 0 }))])) as Profile['bests'];

export function createProfile(name = 'Pilgrim'): Profile {
  const p: Profile = {
    version: PROFILE_VERSION, name, classId: ClassId.Penitent, level: 1, xp: 0, gold: 0, ash: 0, sigils: 0, relics: 0, nextUid: 1,
    inventory: emptySlots(INVENTORY_SIZE), stash: emptySlots(STASH_SIZE),
    equipped: [], skills: [], paragon: [], paragonPoints: 0,
    tier: 0, tierUnlocked: 0, bestWave: 0, bestBossRush: 0, lootFilter: Rarity.Common,
    settings: {
      master: 0.8, sfx: 0.9, music: 0.6, ambience: 0.7, muted: false, shake: 1, quality: 'auto', wasd: true, damageNumbers: true,
      numberScale: 1, warnings: 'ember', flashes: 1, keys: {}, mouse: {}, pad: {}, padPrint: 'auto', attackStays: false, namesStay: false, blood: true,
      gameSpeed: 1, damageTaken: 1, selfPotion: false, aimLeans: false, count: true,
    },
    bests: createBests(), history: [], daily: [], fallen: {}, strength: FULL, visits: 0,
  };
  for (let c = 0; c < CLASS_COUNT; c++) {
    const gear = emptySlots(EQUIP_SLOT_COUNT);
    for (const id of STARTER[c]!) {
      const it = plainItem(id, 1, p.nextUid++);
      gear[it.slot] = it;
    }
    p.equipped.push(gear);
    p.skills.push({});
    p.paragon.push([]);
  }
  return p;
}
/** Somebody who has never been here: the night comes first, and then he wakes without most of his skills. Everywhere else a profile is that of a whole hero. */
export const newcomer = (): Profile => ({ ...createProfile(), strength: UNSEEN });

export function canEquip(classId: number, it: Item): boolean {
  const b = baseOf(it.base);
  return b !== null && (b.classId === ANY_CLASS || b.classId === classId);
}

const listOf = (p: Profile, ref: ItemRef): (Item | null)[] =>
  ref.where === 'inventory' ? p.inventory : ref.where === 'stash' ? p.stash : p.equipped[p.classId]!;
export const itemAt = (p: Profile, ref: ItemRef): Item | null => listOf(p, ref)[ref.index] ?? null;

/** Puts a new item into the first free inventory slot under a fresh uid. False when the inventory is full. */
export function addItem(p: Profile, it: Item): boolean {
  const free = p.inventory.indexOf(null);
  if (free < 0) return false;
  it.uid = p.nextUid++;
  it.isNew = true;
  p.inventory[free] = it;
  return true;
}

/** Takes an item out of the inventory for good (drop on the ground). Locked items stay. */
export function takeItem(p: Profile, index: number): Item | null {
  const it = p.inventory[index];
  if (!it || it.locked) return null;
  p.inventory[index] = null;
  return it;
}

/** Wears an inventory item; what was worn goes to the same inventory slot. */
export function equipItem(p: Profile, index: number): boolean {
  const it = p.inventory[index];
  if (!it || !canEquip(p.classId, it)) return false;
  const gear = p.equipped[p.classId]!;
  p.inventory[index] = gear[it.slot] ?? null;
  gear[it.slot] = it;
  it.isNew = false;
  return true;
}

export function unequipItem(p: Profile, slot: EquipSlotT): boolean {
  return move(p.equipped[p.classId]!, slot, p.inventory);
}
export const moveToStash = (p: Profile, index: number): boolean => move(p.inventory, index, p.stash);
export const moveFromStash = (p: Profile, index: number): boolean => move(p.stash, index, p.inventory);

function move(from: (Item | null)[], index: number, to: (Item | null)[]): boolean {
  const it = from[index];
  const free = to.indexOf(null);
  if (!it || free < 0) return false;
  to[free] = it;
  from[index] = null;
  it.isNew = false;
  return true;
}

export function toggleLock(p: Profile, ref: ItemRef): boolean {
  const it = itemAt(p, ref);
  if (!it) return false;
  it.locked = !it.locked;
  return true;
}

/** Best rarity first, then by slot and power. Empty slots end up last. */
export function sortItems(list: (Item | null)[]): void {
  list.sort((a, b) => {
    if (!a || !b) return a ? -1 : b ? 1 : 0;
    return b.rarity - a.rarity || a.slot - b.slot || itemPower(b) - itemPower(a) || a.uid - b.uid;
  });
}

export function setLootFilter(p: Profile, minRarity: number): void {
  p.lootFilter = Math.min(Math.max(Math.floor(minRarity), Rarity.Common), Rarity.Legendary);
}
/** Items below the filter stay on the ground without a label. */
export const passesFilter = (p: Profile, rarity: number): boolean => rarity >= p.lootFilter;

export function selectClass(p: Profile, classId: number): boolean {
  if (!Number.isInteger(classId) || classId < 0 || classId >= CLASS_COUNT || classId === p.classId) return false;
  p.classId = classId;
  return true;
}

/**
 * Adds experience and returns the levels gained. From PARAGON_LEVEL on every level also earns a paragon point; at the
 * cap each further bar earns one, reported as 0 levels.
 */
export function gainXp(p: Profile, amount: number): number {
  if (!(amount > 0) || !Number.isFinite(amount)) return 0;
  p.xp += amount;
  let gained = 0;
  for (let need = xpForLevel(p.level); p.xp >= need; need = xpForLevel(p.level)) {
    p.xp -= need;
    if (p.level < LEVEL_CAP) {
      p.level++;
      gained++;
    }
    if (p.level >= PARAGON_LEVEL) p.paragonPoints++;
  }
  return gained;
}

/** Rewards of a boss kill. True when it unlocked the next difficulty tier. */
export function recordBossKill(p: Profile, tier: number): boolean {
  if (p.level >= PARAGON_LEVEL) p.paragonPoints++;
  return unlockNextTier(p, tier);
}
