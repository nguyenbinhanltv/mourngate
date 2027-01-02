import type { GameSettings, RunKind, RunRecord } from '../api';
import type { RarityT } from '../core/ids';
import type { Fallen } from '../sim/fallen';
import type { DailyBest } from './daily';

/** Item data shapes. Generation lives in item-gen.ts, stat maths in stats-compute.ts. */
export const EquipSlot = { Weapon: 0, Helm: 1, Armor: 2, Ring: 3, Amulet: 4 } as const;
export type EquipSlotT = (typeof EquipSlot)[keyof typeof EquipSlot];
export const EQUIP_SLOT_COUNT = 5;
export const EQUIP_SLOT_NAMES = ['Weapon', 'Helm', 'Armor', 'Ring', 'Amulet'] as const;

/** Stats an affix can roll. Percent stats are stored as fractions (0.12 = 12 %). */
export type StatId =
  | 'damageFlat' | 'damagePct' | 'attackSpeed' | 'critChance' | 'critDamage' | 'vulnerableDamage' | 'overpowerDamage'
  | 'holyDamage' | 'fireDamage' | 'frostDamage' | 'physicalDamage' | 'bleedDamage'
  | 'maxHp' | 'hpPct' | 'hpRegen' | 'armor' | 'resist' | 'lifeOnHit' | 'lifeOnKill' | 'barrierPower' | 'thorns'
  | 'maxResource' | 'resourceGain' | 'cooldownReduction' | 'moveSpeed' | 'areaSize' | 'magicFind' | 'goldFind'
  | 'potionMax' | 'evadeCooldown' | 'staggerPower' | 'shadowDamage';

export interface ItemAffix {
  stat: StatId;
  value: number;
  /** 0..1 position inside the roll range, for the tooltip's roll quality. */
  roll: number;
  /** Set when rerolled at the smith: only this affix may be rerolled again. */
  rerolled?: boolean;
}

export interface Item {
  uid: number;
  slot: EquipSlotT;
  rarity: RarityT;
  /** Base id, picks icon and mesh: systems/item-gen.ts BASES. */
  base: string;
  name: string;
  ilvl: number;
  /** Weapon: average hit damage; armour pieces: armour; jewellery: resist. */
  implicit: number;
  affixes: ItemAffix[];
  /** Bit index of the legendary power, or -1. */
  power: number;
  upgraded: number;
  locked?: boolean;
  isNew?: boolean;
}

export interface RunBest {
  time: number;
  wave: number;
}

export interface Profile {
  version: number;
  name: string;
  classId: number;
  level: number;
  xp: number;
  gold: number;
  /** Crafting materials. */
  ash: number;
  sigils: number;
  /** Relics the smith keeps: bit i = POWERS[i]. A salvaged legendary leaves its power here for good. */
  relics: number;
  nextUid: number;
  inventory: (Item | null)[];
  stash: (Item | null)[];
  /** Per class: equipment, so swapping class keeps both builds. */
  equipped: (Item | null)[][];
  /** Per class: node id -> rank. */
  skills: Record<string, number>[];
  /** Per class: unlocked paragon cell ids. */
  paragon: number[][];
  paragonPoints: number;
  tier: number;
  tierUnlocked: number;
  /** Longest vigil and fastest trial on any tier. */
  bestWave: number;
  bestBossRush: number;
  /** Per RunKind and tier: the fastest win in seconds (0 = none) and the highest wave. */
  bests: Record<RunKind, RunBest[]>;
  lootFilter: number;
  settings: GameSettings;
  /** Finished runs, newest first, at most HISTORY_SIZE. */
  history: RunRecord[];
  /** Daily descents that were cleared, newest first. */
  daily: DailyBest[];
  /** The hero's own dead in the places where a fall ends the run, until he comes back to them. */
  fallen: Partial<Record<RunKind, Fallen>>;
  /** Which skills he has, one bit per SkillSlot, and 0 before the first night (strength.ts). */
  strength: number;
  /** Visits that were counted here, and 2 for all after the first (count.ts). It never leaves this browser. */
  visits: number;
}
export const INVENTORY_SIZE = 33;
export const STASH_SIZE = 50;
