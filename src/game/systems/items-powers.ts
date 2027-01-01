import { ClassId, EnemyType, type ClassIdT } from '../core/ids';
import { LEGENDARY } from '../sim/tuning';
import { EquipSlot, type EquipSlotT } from './items';

/** Bit masks for HeroStats.powers. The bit index is what Item.power stores, so the order is part of save games. */
export const LegendaryPower = {
  cinderWake: 1 << 0,
  tollingBlow: 1 << 1,
  bloodCandle: 1 << 2,
  shackledSaint: 1 << 3,
  hollowCrown: 1 << 4,
  graveEcho: 1 << 5,
  lastRites: 1 << 6,
  brokenVow: 1 << 7,
  winterHeart: 1 << 8,
  pilgrimStride: 1 << 9,
  lastMeasure: 1 << 10,
} as const;
export type LegendaryPowerId = keyof typeof LegendaryPower;

export interface PowerDef {
  id: LegendaryPowerId;
  /** Shown as the heading of the power line. */
  name: string;
  /** Leads the item name: "Ashtrodden Greathelm". */
  title: string;
  text: string;
  slots: readonly EquipSlotT[];
  /** Class that has no use for it: never generated for that class. */
  notFor?: ClassIdT;
  /** Great enemy who alone leaves it (EnemyType). Nobody else drops it, but its relic fits like any other. */
  from?: number;
}

const pct = (v: number): string => `${Math.round(v * 100)}%`;
const { Weapon, Helm, Armor, Ring, Amulet } = EquipSlot;
const L = LEGENDARY;

/** POWERS[i] belongs to bit i. */
export const POWERS: readonly PowerDef[] = [
  {
    id: 'cinderWake', name: 'Cinder Wake', title: 'Ashtrodden', slots: [Armor, Ring, Amulet],
    text: `Evade leaves a trail of fire for ${L.cinderWake.seconds} seconds that deals ${pct(L.cinderWake.coef / L.cinderWake.tick)} weapon damage per second.`,
  },
  {
    id: 'tollingBlow', name: 'Tolling Blow', title: 'Knellbound', slots: [Weapon, Amulet],
    text: `Every ${L.tollingBlow.every}th basic or core hit tolls a bell: a ${L.tollingBlow.radius} m shock for ${pct(L.tollingBlow.coef)} weapon damage.`,
  },
  {
    id: 'bloodCandle', name: 'Blood Candle', title: 'Tallow-Fed', slots: [Helm, Armor, Ring],
    text: `Kills heal ${pct(L.bloodCandle.heal)} of your maximum life.`,
  },
  {
    id: 'shackledSaint', name: 'Shackled Saint', title: 'Gaolbroken', slots: [Weapon, Ring, Amulet],
    text: `Gallows Chains and Winter's Grasp seize ${L.shackledSaint.targets} more enemies for ${pct(L.shackledSaint.coef)} weapon damage.`,
  },
  {
    id: 'hollowCrown', name: 'Hollow Crown', title: 'Thronebereft', slots: [Helm, Ring],
    text: `Gain +${pct(L.hollowCrown.crit)} critical strike chance per nearby enemy, up to +${pct(L.hollowCrown.crit * L.hollowCrown.max)}.`,
  },
  {
    id: 'graveEcho', name: 'Grave Echo', title: 'Gravesung', slots: [Weapon, Armor, Amulet],
    text: `Slain enemies explode for ${pct(L.graveEcho.life)} of their maximum life.`,
  },
  {
    id: 'lastRites', name: 'Last Rites', title: 'Unburied', slots: [Helm, Armor, Amulet],
    text: `Falling below ${pct(L.lastRites.below)} life grants a barrier of ${pct(L.lastRites.barrier)} maximum life, once every ${L.lastRites.cooldown} seconds.`,
  },
  {
    id: 'brokenVow', name: 'Broken Vow', title: 'Oathsundered', slots: [Weapon, Ring, Amulet],
    text: `Swapping your vow makes your core skill cost nothing for ${L.brokenVow.seconds} seconds.`,
  },
  {
    id: 'winterHeart', name: 'Winter Heart', title: 'Rimehearted', slots: [Weapon, Helm, Amulet], notFor: ClassId.Penitent,
    text: `Frozen enemies shatter when slain, dealing up to ${pct(L.winterHeart.life)} of their maximum life to everything around them.`,
  },
  {
    id: 'pilgrimStride', name: "Pilgrim's Stride", title: 'Waywearied', slots: [Armor, Ring],
    text: `Moving builds up to +${pct(L.pilgrimStride.max)} damage over ${L.pilgrimStride.ramp} seconds; standing still lets it fade.`,
  },
  {
    id: 'lastMeasure', name: 'The Last Measure', title: 'Measured', slots: [Weapon, Armor, Amulet], from: EnemyType.Wright,
    text: `Evade leaves a nail where you stood. Your next core skill within ${L.lastMeasure.seconds} seconds draws the cord between you: ${pct(L.lastMeasure.coef)} weapon damage to everyone on it, and they are held for ${L.lastMeasure.hold} seconds.`,
  },
];

/** Indices into POWERS that fit a slot for a class, or for any class (-1). */
export const powersFor = (slot: EquipSlotT, classId: number): number[] => POWERS.flatMap((p, i) => (p.slots.includes(slot) && p.notFor !== classId ? [i] : []));
/** The same without those that only one great enemy leaves: what any legendary item may drop with. */
export const commonPowers = (slot: EquipSlotT, classId: number): number[] => powersFor(slot, classId).filter((i) => POWERS[i]!.from === undefined);
