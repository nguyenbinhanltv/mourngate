import { Ev } from '../core/events';
import { Light, LootKind, Rarity, Slot, Tier, type RarityT } from '../core/ids';
import { TAU } from '../core/constants';
import { dist2 } from '../core/math';
import { bearing, generateItem, POWERS, rollRarity } from '../systems/item-gen';
import type { Item } from '../systems/items';
import { monsterLevel } from '../systems/tiers';
import { deafen } from './bells';
import { keeps } from './candles';
import { giveLife } from './combat';
import { isOpen, nearestOpen, walkLine, type Vec2 } from './nav';
import { CANDLES, HERO, LEVEL_SCALE, LOOT } from './tuning';
import type { World } from './world';

/**
 * Drops: gold, globes, potions and materials fly to a hero who comes near; items wait for a click or a walk over them.
 * A picked-up item stays in World.lootItems until the game layer has moved it into the inventory.
 */

const spot: Vec2 = { x: 0, z: 0 };
const from: Vec2 = { x: 0, z: 0 };

/** What goes first when the ground is full. An item in sight adds its rarity to Item. */
const Worth = { Globe: 0, Potion: 1, Hidden: 2, Gold: 3, Material: 4, Item: 5 } as const;

function worthOf(kind: number, rarity: number, hidden: boolean): number {
  if (kind === LootKind.Item) return hidden ? Worth.Hidden : Worth.Item + rarity;
  if (kind === LootKind.HealthGlobe) return Worth.Globe;
  if (kind === LootKind.Potion) return Worth.Potion;
  return kind === LootKind.Gold ? Worth.Gold : Worth.Material;
}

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
    dropMaterial(w, x, z, sigils, rng.int(LOOT.materialMin, LOOT.materialMax), order++);
  }
  if (rng.chance(table.globe)) dropGlobe(w, x, z, order++);
  if (rng.chance(table.potion)) dropPotion(w, x, z, order);
}

/** What a great enemy leaves of his own: the power that nobody else carries. */
export function dropHeirloom(w: World, x: number, z: number, type: number): void {
  const power = POWERS.findIndex((p) => p.from === type);
  if (power >= 0 && w.rng.chance(LOOT.heirloom)) dropItem(w, x, z, bearing(w.rng, monsterLevel(w.stats.level, w.tier.index), power, w.hero.classId));
}

/** `base` is the amount at level 1 without gold find. `order` delays the launch within one source. */
export function dropGold(w: World, x: number, z: number, base: number, order = 0): void {
  const level = monsterLevel(w.stats.level, w.tier.index);
  const amount = base * LEVEL_SCALE.goldGrowth ** (level - 1) * (1 + w.stats.goldFind) * w.tier.loot * (keeps(w, Light.Almoner) ? CANDLES.almoner.gold : 1);
  addDrop(w, LootKind.Gold, Rarity.Common, x, z, Math.max(1, Math.round(amount)), 0, order);
}

export function dropGlobe(w: World, x: number, z: number, order = 0): void {
  addDrop(w, LootKind.HealthGlobe, Rarity.Common, x, z, LOOT.globeHeal, 0, order);
}

export function dropPotion(w: World, x: number, z: number, order = 0): void {
  addDrop(w, LootKind.Potion, Rarity.Common, x, z, LOOT.potionRefill, 0, order);
}

/** Ash, or sigils. */
export function dropMaterial(w: World, x: number, z: number, sigils: boolean, amount: number, order = 0): void {
  addDrop(w, LootKind.Material, sigils ? Rarity.Legendary : Rarity.Common, x, z, amount, 0, order);
}

/** Puts an item on the ground and gives it a uid that is unique within this world. Returns the drop index or -1. */
export function dropItem(w: World, x: number, z: number, item: Item, order = 0): number {
  const uid = w.nextItemUid;
  const i = addDrop(w, LootKind.Item, item.rarity, x, z, 1, uid, order);
  if (i < 0) return -1;
  w.nextItemUid++;
  item.uid = uid;
  w.lootItems.set(uid, item);
  return i;
}

/** The player puts an item down: it does not jump back into the bag of a hero who stays next to it. Drop index or -1. */
export function layDown(w: World, item: Item): number {
  const i = dropItem(w, w.hero.x, w.hero.z, item);
  if (i >= 0) w.loot.laid[i] = 1;
  return i;
}

function addDrop(w: World, kind: number, rarity: number, x: number, z: number, amount: number, uid: number, order: number): number {
  const l = w.loot;
  const hidden = kind === LootKind.Item && rarity < w.lootFilter;
  let i = 0;
  while (i < l.cap && l.active[i]) i++;
  if (i === l.cap) {
    i = clearSlot(w, worthOf(kind, rarity, hidden));
    if (i < 0) return -1;
  }
  findSpot(w, x, z, kind === LootKind.Item ? LOOT.heroGap : 0);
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
  l.hidden[i] = hidden ? 1 : 0;
  l.laid[i] = 0;
  if (order === 0) launch(w, i);
  return i;
}

const launch = (w: World, i: number): void => {
  const l = w.loot;
  w.events.push(Ev.LootDrop, i, l.rarity[i]!, l.x[i]!, l.z[i]!, 0, 0, l.amount[i]!, l.kind[i]!);
};

/**
 * Frees a slot of the full pool for a drop of `worth`: the oldest landed one of least worth goes, and gold and materials
 * are paid out to the hero. Common and magic items in sight make way for anything, rarer ones only for a better item.
 */
function clearSlot(w: World, worth: number): number {
  const l = w.loot;
  let least = Math.max(worth - 1, Worth.Item + Rarity.Magic);
  let best = -1;
  for (let i = 0; i < l.cap; i++) {
    if (l.t[i]! < l.arc[i]!) continue;
    const v = worthOf(l.kind[i]!, l.rarity[i]!, l.hidden[i] === 1);
    if (v > least || (v === least && best >= 0 && l.t[i]! <= l.t[best]!)) continue;
    best = i;
    least = v;
  }
  if (best < 0) return -1;
  if (least === Worth.Gold || least === Worth.Material) return pickup(w, best) ? best : -1;
  discard(w, best);
  return best;
}

function discard(w: World, i: number): void {
  const l = w.loot;
  l.active[i] = 0;
  l.used--;
  if (l.kind[i] === LootKind.Item) w.lootItems.delete(l.item[i]!);
  if (w.hero.targetLoot === i) w.hero.targetLoot = -1;
}

/**
 * Looks for open floor around the source that no other drop has taken: on a ring of random size first, then farther out
 * and farther in by turns, never closer than `heroGap` to the hero. Result in `spot`.
 */
function findSpot(w: World, x: number, z: number, heroGap: number): void {
  // Something may die half inside a prop: search from the closest place one can stand.
  if (!isOpen(w.nav, x, z, LOOT.clearance) && nearestOpen(w.nav, x, z, LOOT.clearance, from)) {
    x = from.x;
    z = from.z;
  }
  const turn = w.rng.next() * TAU;
  const usual = w.rng.range(LOOT.ringFrom, LOOT.ringUntil);
  for (let n = 0; n < SEARCH_RINGS; n++) {
    const r = usual + (n & 1 ? (n + 1) / 2 : -n / 2) * LOOT.ringStep;
    if (r < LOOT.ringMin || r > LOOT.ringTo) continue;
    const count = Math.floor((TAU * r) / (LOOT.spacing * 1.1));
    for (let k = 0; k < count; k++) {
      const a = turn + (k / count) * TAU;
      const px = x + Math.sin(a) * r;
      const pz = z + Math.cos(a) * r;
      if (dist2(px, pz, w.hero.x, w.hero.z) < heroGap * heroGap) continue;
      if (taken(w, px, pz) || !walkLine(w.nav, x, z, px, pz, LOOT.clearance)) continue;
      spot.x = px;
      spot.z = pz;
      return;
    }
  }
  spot.x = x;
  spot.z = z;
}
/** Enough turns to reach the innermost and the outermost ring from any start. */
const SEARCH_RINGS = 2 * Math.ceil((LOOT.ringTo - LOOT.ringMin) / LOOT.ringStep) + 1;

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
  if (kind === LootKind.Item) {
    if (w.bagFull || w.bagRoom <= 0) return false;
    // Counted here: several items may be taken before the game layer looks at the bag again.
    w.bagRoom--;
  } else if (kind === LootKind.Gold) w.run.gold += amount;
  else if (kind === LootKind.HealthGlobe) giveLife(w, w.stats.maxHp * amount);
  else if (kind === LootKind.Potion) h.charges[Slot.Potion] = Math.min(h.chargesMax[Slot.Potion]!, h.charges[Slot.Potion]! + LOOT.potionRefill);
  l.active[i] = 0;
  l.used--;
  // For items v is the uid in World.lootItems: the slot may already be reused when the event is read.
  w.events.push(Ev.LootPickup, i, l.rarity[i]!, l.x[i]!, l.z[i]!, 0, 0, kind === LootKind.Item ? l.item[i]! : amount, kind);
  return true;
}

/** Flies drops to their landing spot, pulls coins and globes to the hero, picks up what he walks over and clears old leftovers. */
export function stepLoot(w: World, dt: number): void {
  const l = w.loot;
  if (l.used === 0) return;
  const h = w.hero;
  for (let i = 0; i < l.cap; i++) {
    if (!l.active[i]) continue;
    const before = l.t[i]!;
    l.t[i] = before + dt;
    if (before < 0 && l.t[i]! >= 0) launch(w, i);
    if (l.t[i]! < l.arc[i]!) continue;
    if (l.t[i]! > LOOT.fadeAfter && worthOf(l.kind[i]!, l.rarity[i]!, l.hidden[i] === 1) <= Worth.Hidden) {
      discard(w, i);
      continue;
    }
    if (h.dead) continue;
    const dx = h.x - l.x[i]!;
    const dz = h.z - l.z[i]!;
    const d = Math.sqrt(dx * dx + dz * dz);
    if (l.kind[i] === LootKind.Item) {
      if (d >= HERO.walkPickup) l.laid[i] = 0;
      else if (!l.hidden[i] && !l.laid[i] && l.t[i]! > l.arc[i]! + LOOT.settle && pickup(w, i)) deafen(w);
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
export function wanted(w: World, kind: number): boolean {
  if (kind === LootKind.HealthGlobe) return w.hero.hp < w.stats.maxHp;
  if (kind === LootKind.Potion) return w.hero.charges[Slot.Potion]! < w.hero.chargesMax[Slot.Potion]!;
  return true;
}
