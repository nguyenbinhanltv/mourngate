import { Ev } from '../core/events';
import { LootKind, Rarity, Slot, Tier, type RarityT } from '../core/ids';
import { TAU } from '../core/constants';
import { dist2 } from '../core/math';
import { generateItem, rollRarity } from '../systems/item-gen';
import type { Item } from '../systems/items';
import { monsterLevel } from '../systems/tiers';
import { giveLife } from './combat';
import { isOpen, nearestOpen, walkLine, type Vec2 } from './nav';
import { HERO, LEVEL_SCALE, LOOT } from './tuning';
import type { World } from './world';

/**
 * Drops: gold, globes, potions and materials fly to a hero who comes near; items wait for a click or a walk over them.
 * A picked-up item stays in World.lootItems until the game layer has moved it into the inventory.
 */

const spot: Vec2 = { x: 0, z: 0 };
const from: Vec2 = { x: 0, z: 0 };

/** Everything a dead enemy of `tier` leaves behind. `luck` = the hero's magic find. */
export function dropLoot(w: World, x: number, z: number, tier: number, luck: number): void {
  const table = LOOT.tier[tier]!;
  const { rng } = w;
  const level = monsterLevel(w.stats.level, w.tier.index);
  let order = 0;
  if (rng.chance(table.gold)) {
    for (let k = 0; k < table.piles; k++) dropGold(w, x, z, rng.range(table.goldMin, table.goldMax), order++);
  }
  if (rng.chance(table.item)) {
    const itemLuck = luck + table.luck + w.tier.loot - 1;
    for (let k = 0; k < table.items; k++) {
      const rarity = Math.max(rollRarity(rng, itemLuck), k === 0 ? table.floor : 0) as RarityT;
      dropItem(w, x, z, generateItem(rng, level, rarity, undefined, 0, w.hero.classId), order++);
    }
  }
  if (rng.chance(table.material)) {
    const sigils = tier === Tier.Boss && rng.chance(LOOT.sigil);
    addDrop(w, LootKind.Material, sigils ? Rarity.Legendary : Rarity.Common, x, z, rng.int(LOOT.materialMin, LOOT.materialMax), 0, order++);
  }
  if (rng.chance(table.globe)) dropGlobe(w, x, z, order++);
  if (rng.chance(table.potion)) dropPotion(w, x, z, order);
}

/** `base` is the amount at level 1 without gold find. `order` delays the launch within one source. */
export function dropGold(w: World, x: number, z: number, base: number, order = 0): void {
  const level = monsterLevel(w.stats.level, w.tier.index);
  const amount = base * LEVEL_SCALE.goldGrowth ** (level - 1) * (1 + w.stats.goldFind) * w.tier.loot;
  addDrop(w, LootKind.Gold, Rarity.Common, x, z, Math.max(1, Math.round(amount)), 0, order);
}

export function dropGlobe(w: World, x: number, z: number, order = 0): void {
  addDrop(w, LootKind.HealthGlobe, Rarity.Common, x, z, LOOT.globeHeal, 0, order);
}

export function dropPotion(w: World, x: number, z: number, order = 0): void {
  addDrop(w, LootKind.Potion, Rarity.Common, x, z, LOOT.potionRefill, 0, order);
}

/** Puts an item on the ground and gives it a uid that is unique within this world. Returns the drop index or -1. */
export function dropItem(w: World, x: number, z: number, item: Item, order = 0): number {
  const uid = w.nextItemUid;
  const i = addDrop(w, LootKind.Item, item.rarity, x, z, 1, uid, order);
  if (i < 0) return -1;
  w.nextItemUid++;
  item.uid = uid;
  w.lootItems.set(uid, item);
  w.loot.hidden[i] = item.rarity < w.lootFilter ? 1 : 0;
  return i;
}

function addDrop(w: World, kind: number, rarity: number, x: number, z: number, amount: number, uid: number, order: number): number {
  const l = w.loot;
  let i = 0;
  while (i < l.cap && l.active[i]) i++;
  if (i === l.cap) {
    // Items matter more than coins: a full ground pays its oldest gold out to the hero.
    i = kind === LootKind.Item ? oldestGold(w) : -1;
    if (!pickup(w, i)) return -1;
  }
  findSpot(w, x, z);
  l.active[i] = 1;
  l.used++;
  l.kind[i] = kind;
  l.rarity[i] = rarity;
  l.x[i] = spot.x;
  l.z[i] = spot.z;
  l.fromX[i] = x;
  l.fromZ[i] = z;
  l.t[i] = -order * LOOT.stagger;
  l.arc[i] = LOOT.arc;
  l.amount[i] = amount;
  l.item[i] = uid;
  l.magnet[i] = 0;
  l.hidden[i] = 0;
  if (order === 0) launch(w, i);
  return i;
}

const launch = (w: World, i: number): void => {
  const l = w.loot;
  w.events.push(Ev.LootDrop, i, l.rarity[i]!, l.x[i]!, l.z[i]!, 0, 0, l.amount[i]!, l.kind[i]!);
};

function oldestGold(w: World): number {
  const l = w.loot;
  let best = -1;
  for (let i = 0; i < l.cap; i++) if (l.active[i] && l.kind[i] === LootKind.Gold && l.t[i]! >= l.arc[i]! && (best < 0 || l.t[i]! > l.t[best]!)) best = i;
  return best;
}

/** Spiral search around the source for open floor that no other drop has taken. Result in `spot`. */
function findSpot(w: World, x: number, z: number): void {
  // Something may die half inside a prop: search from the closest place one can stand.
  if (!isOpen(w.nav, x, z, LOOT.clearance) && nearestOpen(w.nav, x, z, LOOT.clearance, from)) {
    x = from.x;
    z = from.z;
  }
  const turn = w.rng.next() * TAU;
  for (let r: number = LOOT.ringFrom; r <= LOOT.ringTo; r += LOOT.ringStep) {
    const count = Math.floor((TAU * r) / (LOOT.spacing * 1.1));
    for (let k = 0; k < count; k++) {
      const a = turn + (k / count) * TAU;
      const px = x + Math.sin(a) * r;
      const pz = z + Math.cos(a) * r;
      if (taken(w, px, pz) || !walkLine(w.nav, x, z, px, pz, LOOT.clearance)) continue;
      spot.x = px;
      spot.z = pz;
      return;
    }
  }
  spot.x = x;
  spot.z = z;
}

function taken(w: World, x: number, z: number): boolean {
  const l = w.loot;
  for (let i = 0; i < l.cap; i++) if (l.active[i] && dist2(l.x[i]!, l.z[i]!, x, z) < LOOT.spacing * LOOT.spacing) return true;
  return false;
}

/** Gives drop i to the hero. False when it is still in the air, does not exist or the bag is full. */
export function pickup(w: World, i: number): boolean {
  const l = w.loot;
  const h = w.hero;
  if (i < 0 || i >= l.cap || !l.active[i] || l.t[i]! < l.arc[i]! || h.dead) return false;
  const kind = l.kind[i]!;
  const amount = l.amount[i]!;
  if (kind === LootKind.Item && w.bagFull) return false;
  if (kind === LootKind.Gold) w.run.gold += amount;
  else if (kind === LootKind.HealthGlobe) giveLife(w, w.stats.maxHp * amount);
  else if (kind === LootKind.Potion) h.charges[Slot.Potion] = Math.min(h.chargesMax[Slot.Potion]!, h.charges[Slot.Potion]! + LOOT.potionRefill);
  l.active[i] = 0;
  l.used--;
  // For items v is the uid in World.lootItems: the slot may already be reused when the event is read.
  w.events.push(Ev.LootPickup, i, l.rarity[i]!, l.x[i]!, l.z[i]!, 0, 0, kind === LootKind.Item ? l.item[i]! : amount, kind);
  return true;
}

/** Flies drops to their landing spot, pulls coins and globes to the hero and picks up what he walks over. */
export function stepLoot(w: World, dt: number): void {
  const l = w.loot;
  if (l.used === 0) return;
  const h = w.hero;
  for (let i = 0; i < l.cap; i++) {
    if (!l.active[i]) continue;
    const before = l.t[i]!;
    l.t[i] = before + dt;
    if (before < 0 && l.t[i]! >= 0) launch(w, i);
    if (l.t[i]! < l.arc[i]! || h.dead) continue;
    const dx = h.x - l.x[i]!;
    const dz = h.z - l.z[i]!;
    const d = Math.sqrt(dx * dx + dz * dz);
    if (l.kind[i] === LootKind.Item) {
      if (d < HERO.walkPickup && !l.hidden[i] && l.t[i]! > l.arc[i]! + LOOT.settle) pickup(w, i);
      continue;
    }
    if (!l.magnet[i]) {
      if (!wanted(w, l.kind[i]!) || d > (l.kind[i] === LootKind.HealthGlobe ? HERO.globeMagnet : HERO.goldMagnet)) continue;
      l.magnet[i] = 1;
    }
    const go = LOOT.magnetSpeed * dt;
    if (d <= LOOT.catchRadius + go) {
      pickup(w, i);
      continue;
    }
    l.x[i] = l.x[i]! + (dx / d) * go;
    l.z[i] = l.z[i]! + (dz / d) * go;
  }
}

/** Globes and potions stay on the ground while they would be wasted. */
function wanted(w: World, kind: number): boolean {
  if (kind === LootKind.HealthGlobe) return w.hero.hp < w.stats.maxHp;
  if (kind === LootKind.Potion) return w.hero.charges[Slot.Potion]! < w.hero.chargesMax[Slot.Potion]!;
  return true;
}
