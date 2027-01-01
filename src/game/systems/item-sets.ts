import { Rarity, Slot, type SkillSlot } from '../core/ids';
import { SETS as NUMBERS, SKILLS } from '../sim/tuning';
import { EquipSlot, type Item } from './items';

/**
 * Sets: a helm, an armour and a piece of jewellery that tell one story. Worn together they change how one skill works.
 * A piece is known by its base and counts from rare upwards, so a set needs no data of its own in a save, and the smith
 * can still put a relic into every part of it. Every helm and every armour belongs to one set at most: only one set can be whole.
 */
export const SetId = { toll: 0, keep: 1, nails: 2, tallow: 3, washings: 4, drowned: 5 } as const;
export type SetKey = keyof typeof SetId;

export interface SetDef {
  id: SetKey;
  name: string;
  /** Base ids: helm, armour, jewellery. */
  pieces: readonly [string, string, string];
  /** Skill it changes: lends the picture. */
  slot: SkillSlot;
  /** What it does for a class. */
  text: (classId: number) => string;
}

const pct = (v: number): string => `${Math.round(v * 100)}%`;
const skill = (classId: number, slot: SkillSlot): string => SKILLS[classId]![slot]!.name;
/** 2 -> "twice", 3 -> "three times". */
const times = (n: number): string => ['', 'once', 'twice', 'three times', 'four times'][n] ?? `${n} times`;
const N = NUMBERS;

/** SETS[i] belongs to SetId i. */
export const SETS: readonly SetDef[] = [
  {
    id: 'toll', name: "The Ringer's Toll", pieces: ['greathelm', 'cuirass_bell', 'amulet_bell'], slot: Slot.Basic,
    text: (c) => `Every third blow of ${skill(c, Slot.Basic)} is a heavy one: +${pct(N.toll.bonus)} damage and ${times(N.toll.stagger)} the stagger.`,
  },
  {
    id: 'keep', name: "The Gaoler's Keep", pieces: ['coif', 'hauberk', 'amulet_key'], slot: Slot.Tactical,
    text: (c) => `${skill(c, Slot.Tactical)} holds ${N.keep.charges + 1} charges.`,
  },
  {
    id: 'nails', name: "The King's Nails", pieces: ['crown_nails', 'plate_penitent', 'ring_nail'], slot: Slot.Basic,
    text: () => `The Last Nail is ready at ${times(N.nails.below)} the life, and every elite it ends makes all your skills ready again.`,
  },
  {
    id: 'tallow', name: 'The Tallow Mass', pieces: ['mask_wax', 'robe_mourner', 'amulet_wax'], slot: Slot.Core,
    text: (c) => `${skill(c, Slot.Core)} burns life for what you lack: up to ${pct(N.tallow.life)} of your maximum life a cast, and never your last ${pct(N.tallow.least)}.`,
  },
  {
    id: 'washings', name: 'The Nine Washings', pieces: ['hood_votive', 'rags_saint', 'amulet_reliquary'], slot: Slot.Guard,
    text: (c) => `While ${skill(c, Slot.Guard)} holds, your other skills recover ${times(N.washings.pace)} as fast.`,
  },
  {
    id: 'drowned', name: 'The Drowned Choir', pieces: ['sallet', 'mantle_frost', 'ring_signet'], slot: Slot.Evade,
    text: (c) => `Evading through a blow gives the charge back, and ${skill(c, Slot.Core)} costs nothing for ${N.drowned.free} seconds.`,
  },
];

const BY_BASE: ReadonlyMap<string, number> = new Map(SETS.flatMap((s, i) => s.pieces.map((base) => [base, i] as const)));

/** Set an item counts for, or -1. */
export const setOf = (it: Pick<Item, 'base' | 'rarity'>): number => (it.rarity >= Rarity.Rare ? (BY_BASE.get(it.base) ?? -1) : -1);

/** Pieces of set `id` among what is worn. */
export function piecesWorn(gear: readonly (Item | null)[], id: number): number {
  let n = 0;
  for (let s = 0; s < gear.length; s++) {
    const it = gear[s];
    if (it && setOf(it) === id) n++;
  }
  return n;
}

/** The set that is whole or lacks one piece, or -1: what a hero may want to hear about. */
export function nearestSet(gear: readonly (Item | null)[]): number {
  for (let id = 0; id < SETS.length; id++) if (piecesWorn(gear, id) >= SETS[id]!.pieces.length - 1) return id;
  return -1;
}

/** The set that is whole, or -1. */
export function wholeSet(gear: readonly (Item | null)[]): number {
  const helm = gear[EquipSlot.Helm];
  const id = helm ? setOf(helm) : -1;
  return id >= 0 && piecesWorn(gear, id) === SETS[id]!.pieces.length ? id : -1;
}
