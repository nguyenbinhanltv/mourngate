import { ClassId, Rarity, type RarityT } from '../core/ids';
import type { Rng } from '../core/rng';
import { EquipSlot, type EquipSlotT, type Item, type ItemAffix, type StatId } from './items';
import { commonPowers, POWERS } from './items-powers';

export { POWERS };

/** Item strength over item level. Damage and life grow like monsters do; armour and resist are linear like COMBAT.armourK. */
export const GEN = {
  damageGrowth: 1.075,
  lifeGrowth: 1.055,
  /** Percent affixes gain this share of their base range per item level. */
  percentPerLevel: 0.022,
  /** Implicit spread around the base value, and the bonus per rarity. */
  implicitSpread: 0.05,
  implicitRarity: [1, 1.04, 1.08, 1.14, 1.18],
  affixCount: [[0, 1], [1, 2], [3, 4], [4, 4], [5, 5]],
  /** Uniques never roll low. */
  uniqueRollFloor: 0.55,
  slotWeights: [24, 20, 20, 20, 16],
  /** Drop weight per rarity at luck 0 and what one point of luck adds to it, as a share of the base weight. */
  rarityWeights: [48, 34, 14, 2.6, 0.5],
  rarityLuck: [0, 0.1, 0.6, 1, 1],
} as const;

/** Any class may wear it. */
export const ANY_CLASS = -1;

export interface BaseDef {
  /** Equal to the icon name. */
  id: string;
  name: string;
  slot: EquipSlotT;
  classId: number;
  /** Implicit at item level 1: hit damage, armour or resist. */
  implicit: number;
  /** Fixed extra of the base, independent of item level. */
  trait: { stat: StatId; value: number };
}

const { Weapon, Helm, Armor, Ring, Amulet } = EquipSlot;
const base = (id: string, name: string, slot: EquipSlotT, implicit: number, stat: StatId, value: number, classId: number = ANY_CLASS): BaseDef => ({
  id, name, slot, classId, implicit, trait: { stat, value },
});

export const BASES: readonly BaseDef[] = [
  base('greatsword', 'Grave Greatsword', Weapon, 13.4, 'critDamage', 0.1, ClassId.Penitent),
  base('flail_censer', 'Censer Flail', Weapon, 12.6, 'fireDamage', 0.08, ClassId.Penitent),
  base('warhammer', 'Knell Maul', Weapon, 14, 'staggerPower', 0.12, ClassId.Penitent),
  base('falchion', 'Gallows Falchion', Weapon, 12.2, 'attackSpeed', 0.06, ClassId.Penitent),
  base('staff_rime', 'Rime Staff', Weapon, 12, 'frostDamage', 0.08, ClassId.Rimebinder),
  base('orb_umbral', 'Umbral Orb', Weapon, 11.6, 'resourceGain', 0.08, ClassId.Rimebinder),
  base('scythe_choir', 'Choir Scythe', Weapon, 12.8, 'areaSize', 0.05, ClassId.Rimebinder),
  base('mace_nail', 'Nail Mace', Weapon, 12.9, 'vulnerableDamage', 0.08),

  base('greathelm', 'Banded Greathelm', Helm, 7, 'hpPct', 0.02),
  base('hood_votive', 'Votive Hood', Helm, 5.2, 'cooldownReduction', 0.03),
  base('crown_nails', 'Crown of Nails', Helm, 5.6, 'critChance', 0.02),
  base('mask_wax', 'Wax Death-Mask', Helm, 5.4, 'magicFind', 0.08),
  base('sallet', "Weeper's Sallet", Helm, 6.6, 'barrierPower', 0.06),
  base('coif', 'Mail Coif', Helm, 6.2, 'resourceGain', 0.04),

  base('plate_penitent', 'Penitent Plate', Armor, 13, 'hpPct', 0.03),
  base('robe_mourner', "Mourner's Robe", Armor, 9, 'cooldownReduction', 0.03),
  base('hauberk', 'Rusted Hauberk', Armor, 11.4, 'moveSpeed', 0.02),
  base('cuirass_bell', 'Bell Cuirass', Armor, 12.4, 'staggerPower', 0.08),
  base('mantle_frost', 'Frost Mantle', Armor, 9.6, 'barrierPower', 0.08),
  base('rags_saint', "Saint's Rags", Armor, 8.4, 'evadeCooldown', 0.08),

  base('ring_iron', 'Iron Band', Ring, 4, 'physicalDamage', 0.05),
  base('ring_signet', 'Drowned Signet', Ring, 4, 'goldFind', 0.1),
  base('ring_bone', 'Knucklebone Ring', Ring, 4, 'critChance', 0.015),
  base('ring_ember', 'Ember Loop', Ring, 4, 'fireDamage', 0.06),
  base('ring_frost', 'Icicle Ring', Ring, 4, 'frostDamage', 0.06),
  base('ring_nail', 'Bent-Nail Ring', Ring, 4, 'attackSpeed', 0.03),

  base('amulet_bell', 'Bell Pendant', Amulet, 6, 'staggerPower', 0.08),
  base('amulet_tooth', 'Tooth Charm', Amulet, 6, 'critDamage', 0.08),
  base('amulet_reliquary', 'Reliquary Locket', Amulet, 6, 'barrierPower', 0.08),
  base('amulet_wax', 'Votive Wax Seal', Amulet, 6, 'magicFind', 0.08),
  base('amulet_star', 'Star Pendant', Amulet, 6, 'shadowDamage', 0.08),
  base('amulet_key', "Gaoler's Key", Amulet, 6, 'moveSpeed', 0.03),
];

const BASE_BY_ID: ReadonlyMap<string, BaseDef> = new Map(BASES.map((b) => [b.id, b]));
export const baseOf = (id: string): BaseDef | null => BASE_BY_ID.get(id) ?? null;

/** How an affix range grows with item level. */
type Growth = 'damage' | 'life' | 'rating' | 'percent' | 'fixed';

export interface AffixDef {
  stat: StatId;
  growth: Growth;
  /** Roll range at item level 1. */
  min: number;
  max: number;
  /** Chance weight per EquipSlot, 0 = never. */
  weights: readonly [number, number, number, number, number];
  /** Class the stat is useless for, or ANY_CLASS. */
  notFor: number;
  label: string;
}

const affix = (stat: StatId, label: string, growth: Growth, min: number, max: number, weights: AffixDef['weights'], notFor: number = ANY_CLASS): AffixDef => ({
  stat, label, growth, min, max, weights, notFor,
});

export const AFFIXES: readonly AffixDef[] = [
  affix('damageFlat', 'Weapon Damage', 'damage', 1.2, 2.4, [10, 0, 0, 6, 0]),
  affix('damagePct', 'Damage', 'percent', 0.035, 0.075, [12, 0, 0, 10, 10]),
  affix('attackSpeed', 'Attack Speed', 'percent', 0.018, 0.036, [7, 0, 0, 6, 3]),
  affix('critChance', 'Critical Strike Chance', 'percent', 0.012, 0.024, [6, 5, 0, 8, 5]),
  affix('critDamage', 'Critical Strike Damage', 'percent', 0.06, 0.12, [8, 0, 0, 8, 6]),
  affix('vulnerableDamage', 'Damage to Exposed', 'percent', 0.05, 0.1, [7, 0, 0, 6, 4]),
  affix('overpowerDamage', 'Full-Force Damage', 'percent', 0.1, 0.2, [5, 0, 0, 4, 4]),
  affix('physicalDamage', 'Physical Damage', 'percent', 0.035, 0.07, [5, 0, 0, 3, 4], ClassId.Rimebinder),
  affix('holyDamage', 'Holy Damage', 'percent', 0.035, 0.07, [5, 0, 0, 3, 4], ClassId.Rimebinder),
  affix('fireDamage', 'Fire Damage', 'percent', 0.035, 0.07, [6, 0, 0, 4, 5], ClassId.Rimebinder),
  affix('bleedDamage', 'Bleed Damage', 'percent', 0.07, 0.14, [4, 0, 0, 3, 3], ClassId.Rimebinder),
  affix('frostDamage', 'Frost Damage', 'percent', 0.03, 0.06, [7, 0, 0, 4, 6], ClassId.Penitent),
  affix('shadowDamage', 'Shadow Damage', 'percent', 0.035, 0.07, [5, 0, 0, 3, 5]),
  affix('maxHp', 'Maximum Life', 'life', 16, 30, [0, 10, 10, 6, 6]),
  affix('hpPct', 'Life', 'percent', 0.02, 0.04, [0, 6, 7, 0, 5]),
  affix('hpRegen', 'Life per Second', 'life', 0.6, 1.4, [0, 5, 5, 3, 3]),
  affix('armor', 'Armour', 'rating', 2, 4, [0, 8, 10, 0, 0]),
  affix('resist', 'Resistance', 'rating', 1.5, 3, [0, 6, 8, 7, 5]),
  affix('lifeOnHit', 'Life per Hit', 'life', 0.6, 1.2, [5, 0, 0, 5, 0]),
  affix('lifeOnKill', 'Life per Kill', 'life', 2, 5, [4, 5, 3, 5, 4]),
  affix('barrierPower', 'Barrier Strength', 'percent', 0.05, 0.1, [0, 6, 7, 0, 5]),
  affix('thorns', 'Thorns', 'damage', 1, 2.2, [0, 3, 6, 0, 0]),
  affix('maxResource', 'Maximum Resource', 'fixed', 5, 12, [0, 5, 0, 6, 6]),
  affix('resourceGain', 'Resource Generation', 'percent', 0.04, 0.08, [4, 5, 0, 6, 5]),
  affix('cooldownReduction', 'Cooldown Reduction', 'percent', 0.015, 0.03, [0, 7, 0, 4, 6]),
  affix('moveSpeed', 'Movement Speed', 'percent', 0.015, 0.03, [0, 0, 5, 0, 6]),
  affix('areaSize', 'Area Size', 'percent', 0.02, 0.05, [5, 0, 0, 0, 6]),
  affix('magicFind', 'Magic Find', 'percent', 0.05, 0.1, [0, 4, 0, 6, 5]),
  affix('goldFind', 'Gold Find', 'percent', 0.08, 0.16, [0, 3, 3, 5, 5]),
  affix('potionMax', 'Potion Charge', 'fixed', 1, 1, [0, 0, 4, 0, 0]),
  affix('evadeCooldown', 'Evade Cooldown Reduction', 'percent', 0.03, 0.06, [0, 0, 6, 0, 4]),
  affix('staggerPower', 'Stagger Power', 'percent', 0.06, 0.12, [6, 0, 0, 3, 0]),
];

const AFFIX_BY_STAT: ReadonlyMap<StatId, AffixDef> = new Map(AFFIXES.map((a) => [a.stat, a]));
export const affixOf = (stat: StatId): AffixDef | null => AFFIX_BY_STAT.get(stat) ?? null;

export interface UniqueDef {
  name: string;
  base: string;
  /** Index into POWERS. */
  power: number;
  stats: readonly StatId[];
  lore: string;
}
const powerIndex = (id: (typeof POWERS)[number]['id']): number => POWERS.findIndex((p) => p.id === id);

/** One unique per base, so base + rarity identify it. */
export const UNIQUES: readonly UniqueDef[] = [
  {
    name: 'The Unrung Hour', base: 'warhammer', power: powerIndex('tollingBlow'),
    stats: ['damageFlat', 'damagePct', 'fireDamage', 'critDamage', 'staggerPower'],
    lore: 'Cast for a belfry that burned the night before. It has been looking for a bell ever since.',
  },
  {
    name: 'Marrow of the Long Night', base: 'staff_rime', power: powerIndex('winterHeart'),
    stats: ['damageFlat', 'frostDamage', 'critChance', 'vulnerableDamage', 'areaSize'],
    lore: 'The river gave back one bone that winter. Nobody asked whose.',
  },
  {
    name: 'Nine-Nail Coronet', base: 'crown_nails', power: powerIndex('hollowCrown'),
    stats: ['critChance', 'cooldownReduction', 'maxHp', 'resourceGain', 'lifeOnKill'],
    lore: 'Eight for the king who would not kneel. The ninth is always yours.',
  },
  {
    name: 'Shroud of the Nameless Saint', base: 'rags_saint', power: powerIndex('lastRites'),
    stats: ['maxHp', 'hpPct', 'barrierPower', 'evadeCooldown', 'resist'],
    lore: 'They washed it nine times. The shape of him stayed.',
  },
  {
    name: "The Widow's Last Coal", base: 'ring_ember', power: powerIndex('cinderWake'),
    stats: ['damagePct', 'attackSpeed', 'critDamage', 'lifeOnHit', 'maxResource'],
    lore: 'She kept one ember of the house, and wore it until it learned her name.',
  },
  {
    name: 'Throat of the Cantor', base: 'amulet_bell', power: powerIndex('graveEcho'),
    stats: ['damagePct', 'critChance', 'cooldownReduction', 'areaSize', 'moveSpeed'],
    lore: 'Hold it to your ear and the drowned choir breathes in.',
  },
];

/** Flavour line and identity of a unique item, or null for everything else. */
export const uniqueOf = (it: Item): UniqueDef | null => (it.rarity === Rarity.Unique ? (UNIQUES.find((u) => u.base === it.base) ?? null) : null);

const PREFIX: Readonly<Record<StatId, string>> = {
  damageFlat: 'Whetted', damagePct: 'Wrathful', attackSpeed: 'Restless', critChance: 'Keen-Eyed', critDamage: 'Merciless',
  vulnerableDamage: 'Opening', overpowerDamage: 'Swollen', holyDamage: 'Consecrated', fireDamage: 'Smouldering', frostDamage: 'Rimed',
  physicalDamage: 'Brutish', bleedDamage: 'Weeping', shadowDamage: 'Lightless', maxHp: 'Hale', hpPct: 'Stout', hpRegen: 'Mending', armor: 'Riveted',
  resist: 'Salted', lifeOnHit: 'Leeching', lifeOnKill: 'Carrion', barrierPower: 'Warded', thorns: 'Barbed', maxResource: 'Brimming',
  resourceGain: 'Fervent', cooldownReduction: 'Patient', moveSpeed: 'Fleet', areaSize: 'Sprawling', magicFind: 'Covetous',
  goldFind: 'Gilded', potionMax: "Barber's", evadeCooldown: 'Skittish', staggerPower: 'Staggering',
};
const SUFFIX: Readonly<Record<StatId, string>> = {
  damageFlat: 'the Grindstone', damagePct: 'Ruin', attackSpeed: 'Haste', critChance: 'the Raven', critDamage: 'Butchery',
  vulnerableDamage: 'Old Wounds', overpowerDamage: 'Excess', holyDamage: 'the Vigil', fireDamage: 'the Pyre', frostDamage: 'Deep Winter',
  physicalDamage: 'the Cudgel', bleedDamage: 'the Red Thread', shadowDamage: 'the Undercroft', maxHp: 'the Ox', hpPct: 'Endurance', hpRegen: 'the Infirmary', armor: 'the Gatehouse',
  resist: 'Salt', lifeOnHit: 'the Chalice', lifeOnKill: 'the Wake', barrierPower: 'the Reliquary', thorns: 'Briars', maxResource: 'the Well',
  resourceGain: 'Zeal', cooldownReduction: 'the Hourglass', moveSpeed: 'the Road', areaSize: 'Echoes', magicFind: 'the Gravedigger',
  goldFind: 'the Tithe', potionMax: 'the Apothecary', evadeCooldown: 'the Hare', staggerPower: 'the Knell',
};
const RARE_FIRST = [
  'Ash', 'Bier', 'Crow', 'Dirge', 'Dusk', 'Famine', 'Gall', 'Grief', 'Hollow', 'Marrow', 'Mire', 'Pall', 'Rook', 'Rust', 'Sorrow', 'Tallow', 'Thorn', 'Vesper', 'Widow', 'Wormwood',
] as const;
const RARE_SECOND: readonly (readonly string[])[] = [
  ['Bane', 'Cleaver', 'Edict', 'Harrow', 'Knell', 'Reckoning', 'Sermon', 'Verdict'],
  ['Brow', 'Cowl', 'Gaze', 'Halo', 'Vigil', 'Visage', 'Watch', 'Whisper'],
  ['Carapace', 'Hide', 'Husk', 'Mantle', 'Pelt', 'Shroud', 'Vestment', 'Ward'],
  ['Band', 'Clasp', 'Coil', 'Grasp', 'Knot', 'Loop', 'Oath', 'Promise'],
  ['Beads', 'Charm', 'Heart', 'Locket', 'Omen', 'Lament', 'Token', 'Tongue'],
];

const growthAt = (growth: Growth, ilvl: number): number => {
  switch (growth) {
    case 'damage': return GEN.damageGrowth ** (ilvl - 1);
    case 'life': return GEN.lifeGrowth ** (ilvl - 1);
    case 'rating': return ilvl;
    case 'percent': return 1 + GEN.percentPerLevel * (ilvl - 1);
    case 'fixed': return 1;
  }
};

/** Percent affixes keep one decimal of a percent; small flat values one decimal; the rest are whole numbers. */
const roundAffix = (growth: Growth, v: number): number =>
  growth === 'percent' ? Math.round(v * 1000) / 1000 : growth === 'fixed' || v >= 10 ? Math.round(v) : Math.max(0.1, Math.round(v * 10) / 10);

/** Value of an affix at a roll of 0..1. */
export const affixValueAt = (def: AffixDef, ilvl: number, roll: number): number =>
  roundAffix(def.growth, (def.min + (def.max - def.min) * roll) * growthAt(def.growth, ilvl));

const IMPLICIT_GROWTH: readonly Growth[] = ['damage', 'rating', 'rating', 'rating', 'rating'];
const implicitAt = (b: BaseDef, ilvl: number, rarity: RarityT, spread: number): number => {
  const v = b.implicit * growthAt(IMPLICIT_GROWTH[b.slot]!, ilvl) * GEN.implicitRarity[rarity] * (1 + spread * GEN.implicitSpread);
  return Math.max(1, Math.round(v));
};

/** True when the stat may roll on this item next to what is already there. */
const fits = (def: AffixDef, it: Pick<Item, 'slot' | 'affixes'>, classId: number, skip: number): boolean =>
  def.weights[it.slot] > 0 && (classId === ANY_CLASS || def.notFor !== classId) && !it.affixes.some((a, i) => i !== skip && a.stat === def.stat);

/**
 * Rolls one affix that is not on the item yet. `replaceIndex` names an affix that is about to be replaced: its stat may
 * come back with a new value.
 */
export function rollAffix(rng: Rng, it: Pick<Item, 'slot' | 'ilvl' | 'affixes' | 'base'>, classId: number, replaceIndex = -1): ItemAffix {
  const weights = AFFIXES.map((def) => (fits(def, it, classId, replaceIndex) ? def.weights[it.slot] : 0));
  const def = AFFIXES[rng.weighted(weights)]!;
  const roll = rng.next();
  return { stat: def.stat, value: affixValueAt(def, it.ilvl, roll), roll };
}

/** Magic items are named after their affixes, so a reroll renames them. */
export function magicName(it: Pick<Item, 'base' | 'affixes'>): string {
  const name = baseOf(it.base)!.name;
  const [first, second] = it.affixes;
  return second ? `${PREFIX[first!.stat]} ${name} of ${SUFFIX[second.stat]}` : `${PREFIX[first!.stat]} ${name}`;
}

/** Legendary items are named after their power. */
export const legendaryName = (base: string, power: number): string => `${POWERS[power]!.title} ${baseOf(base)!.name}`;

/** Name to show: a save keeps the name an item dropped with, and the words of the tables may have changed since. */
export function shownName(it: Item): string {
  switch (it.rarity) {
    case Rarity.Common: return baseOf(it.base)?.name ?? it.name;
    case Rarity.Magic: return it.affixes.length > 0 ? magicName(it) : it.name;
    case Rarity.Rare: return it.name;
    case Rarity.Legendary: return it.power >= 0 ? legendaryName(it.base, it.power) : it.name;
    default: return uniqueOf(it)?.name ?? it.name;
  }
}

function itemName(rng: Rng, b: BaseDef, it: Item): string {
  switch (it.rarity) {
    case Rarity.Common: return b.name;
    case Rarity.Magic: return magicName(it);
    case Rarity.Rare: return `${rng.pick(RARE_FIRST)} ${rng.pick(RARE_SECOND[b.slot]!)}`;
    default: return legendaryName(it.base, it.power);
  }
}

function pickBase(rng: Rng, slot: EquipSlotT, classId: number): BaseDef {
  return rng.pick(BASES.filter((b) => b.slot === slot && (classId === ANY_CLASS || b.classId === ANY_CLASS || b.classId === classId)));
}

function pickUnique(rng: Rng, slot: EquipSlotT | undefined, classId: number): UniqueDef {
  const options = UNIQUES.filter((u) => {
    const b = baseOf(u.base)!;
    return (slot === undefined || b.slot === slot) && (classId === ANY_CLASS || b.classId === ANY_CLASS || b.classId === classId);
  });
  return rng.pick(options);
}

/**
 * Creates one item. `slot` undefined = any slot. `classId` keeps weapons and damage types useful for one class;
 * ANY_CLASS mixes both. The same rng state always gives the same item.
 */
export function generateItem(rng: Rng, ilvl: number, rarity: RarityT, slot: EquipSlotT | undefined, uid: number, classId: number = ANY_CLASS): Item {
  const level = Math.max(1, Math.floor(ilvl));
  const unique = rarity === Rarity.Unique ? pickUnique(rng, slot, classId) : null;
  const b = unique ? baseOf(unique.base)! : pickBase(rng, slot ?? (rng.weighted(GEN.slotWeights) as EquipSlotT), classId);
  const it: Item = {
    uid, slot: b.slot, rarity, base: b.id, name: '', ilvl: level, implicit: implicitAt(b, level, rarity, rng.range(-1, 1)), affixes: [], power: -1, upgraded: 0,
  };
  if (unique) {
    it.name = unique.name;
    it.power = unique.power;
    for (const stat of unique.stats) {
      const roll = rng.range(GEN.uniqueRollFloor, 1);
      it.affixes.push({ stat, value: affixValueAt(affixOf(stat)!, level, roll), roll });
    }
    return it;
  }
  const affixClass = b.classId === ANY_CLASS ? classId : b.classId;
  const [lo, hi] = GEN.affixCount[rarity];
  const count = rng.int(lo, hi);
  for (let i = 0; i < count; i++) it.affixes.push(rollAffix(rng, it, affixClass));
  if (rarity === Rarity.Legendary) it.power = rng.pick(commonPowers(b.slot, affixClass));
  it.name = itemName(rng, b, it);
  return it;
}

/** A legendary item that bears this power: what a great enemy leaves of his own. */
export function bearing(rng: Rng, ilvl: number, power: number, classId: number): Item {
  const it = generateItem(rng, ilvl, Rarity.Legendary, rng.pick(POWERS[power]!.slots), 0, classId);
  it.power = power;
  it.name = legendaryName(it.base, power);
  return it;
}

/** A plain item without affixes, for starting gear. */
export function plainItem(baseId: string, ilvl: number, uid: number): Item {
  const b = baseOf(baseId);
  if (!b) throw new Error(`Unknown item base ${baseId}`);
  return {
    uid, slot: b.slot, rarity: Rarity.Common, base: b.id, name: b.name, ilvl, implicit: implicitAt(b, ilvl, Rarity.Common, 0), affixes: [], power: -1, upgraded: 0,
  };
}

/** `luck` 0 = plain drop; +1 roughly doubles legendary and unique chances. Magic find and tier loot both add to it. */
export function rollRarity(rng: Rng, luck: number): RarityT {
  const l = Math.max(0, luck);
  for (let i = 0; i < rarityScratch.length; i++) rarityScratch[i] = GEN.rarityWeights[i]! * (1 + GEN.rarityLuck[i]! * l);
  return rng.weighted(rarityScratch) as RarityT;
}
const rarityScratch: number[] = [0, 0, 0, 0, 0];

const isPercent = (stat: StatId): boolean => affixOf(stat)?.growth === 'percent';

/** "+12.5% Fire Damage", "+34 Maximum Life". */
export function statText(stat: StatId, value: number): string {
  const label = affixOf(stat)?.label ?? stat;
  if (isPercent(stat)) return `+${Math.round(value * 1000) / 10}% ${label}`;
  return `+${value >= 10 ? Math.round(value).toLocaleString('en-US') : Math.round(value * 10) / 10} ${label}`;
}
