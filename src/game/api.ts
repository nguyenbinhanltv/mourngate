import type { KeyMap } from './core/keys';
import type { Print, PrintChoice } from './core/pad-print';
import type { World } from './sim/world';
import type { CraftCost } from './systems/crafting';
import type { EquipSlotT, Item, Profile } from './systems/items';
import type { Mark } from './systems/mark';
import type { HeroStats } from './systems/stats';

export type PanelId = 'character' | 'skills' | 'paragon' | 'smith' | 'stash' | 'waypoint' | 'settings' | 'pause' | 'death' | 'title' | 'help';

export type RunKind = 'campaign' | 'dungeon' | 'bossrush' | 'waves';
/** Where he can go. The practice yard is no road: nothing there is written down, so records and saves know only RunKind. */
export type Place = RunKind | 'yard';
export interface RunOptions {
  kind: Place;
  /** Difficulty tier index into systems/tiers.ts. */
  tier: number;
  seed?: number;
  /** Day of a daily descent, YYYY-MM-DD in local time. It decides seed, afflictions and records; `seed` is ignored. */
  daily?: string;
}

/** Where a run stands in the end: what did the work, and what ended it. Amounts are life actually taken. */
export interface RunDetail {
  /** Largest first, at most eight. `source` = id of a skill, legendary power, reaction or ailment; `name` is ready to show. */
  damage: { source: string; name: string; amount: number }[];
  /** All damage of the run, also of sources too small for the list. */
  dealt: number;
  /** `source` and `name` are empty when nothing was hit. */
  bestHit: { source: string; name: string; amount: number };
  taken: number;
  eliteKills: number;
  potions: number;
  deaths: number;
  /** What struck the hero down last, ready to show; null when nothing did. */
  killer: { name: string; attack: string } | null;
  /** The contract of the ringers, null where there was none. */
  contract: { name: string; kept: boolean } | null;
  /** Candles he kept in a vigil. */
  candles: number;
  /** Grave lights led to the last chest of an undervault, or set on the water; null where he had none. */
  lights: { home: number; set: number } | null;
}

/** One finished run in the history of the profile. */
export interface RunRecord {
  /** YYYY-MM-DD in local time. */
  day: string;
  kind: RunKind;
  tier: number;
  classId: number;
  victory: boolean;
  time: number;
  kills: number;
  wave: number;
  bestHit: number;
  daily: boolean;
}
export const HISTORY_SIZE = 20;
export interface RunSummary {
  kind: RunKind;
  victory: boolean;
  time: number;
  kills: number;
  gold: number;
  items: number;
  wave: number;
  unlockedTier: number;
  tier: number;
  /** Who won it. He may have changed since. */
  classId: number;
  detail: RunDetail;
  /** The same kind of run on the same tier before this one: best time of a win (0 = none) and best wave. `record` = this run beat it. */
  before: { time: number; wave: number };
  record: boolean;
  daily: string | null;
  /** Ash that his own body keeps there for the next run, 0 = it holds none or he did not fall. */
  waits: number;
}

/** The descent of today on one tier. Start it with `startRun({ kind: 'dungeon', tier, daily: day })`. */
export interface DailyDescent {
  /** YYYY-MM-DD in local time. */
  day: string;
  seed: number;
  /** Bits; `dungeonAffixesOf(afflictions)` of systems/tiers.ts names them. */
  afflictions: number;
  /** Best time today in seconds, 0 = not cleared yet. */
  best: number;
  /** What the first clear of the day brings, null once it has been paid. */
  reward: { ash: number; sigils: number } | null;
}

/** Where an item lives. */
export type ItemRef = { where: 'inventory' | 'stash'; index: number } | { where: 'equipped'; index: EquipSlotT };

export interface GameSettings {
  master: number; sfx: number; music: number; ambience: number; muted: boolean;
  shake: number; quality: 'auto' | 'low' | 'medium' | 'high'; wasd: boolean; damageNumbers: boolean;
  /** Size of the damage numbers, 0.7 to 1.6. */
  numberScale: number;
  /** Colours of ground warnings: the red of the game, or a blue and yellow set that reads without telling red from green. */
  warnings: 'ember' | 'clear';
  /** Strength of white flashes, bursts of bloom and lightning, 0.15 to 1. */
  flashes: number;
  /** Actions on other keys than the game's own. */
  keys: KeyMap;
  /** The same for the buttons of the mouse. */
  mouse: KeyMap;
  /** And for those of the gamepad. */
  pad: KeyMap;
  /** What is printed on his gamepad; `auto` asks the browser. */
  padPrint: PrintChoice;
  /** False: ash and wax fly and stay on the ground instead of blood. */
  blood: boolean;
  /** One press starts the basic skill or shows the names of loot and the next one ends it, for whoever cannot hold a key down. */
  attackStays: boolean; namesStay: boolean;
  /** Help of his own choice (`help.ts`): the speed of the game, 0.7 to 1, and the share of every blow that reaches the hero, 0.4 to 1. */
  gameSpeed: number; damageTaken: number;
  /** A potion drinks itself when life runs low; a blow that would meet nobody turns to the foe nearest to the aim. */
  selfPotion: boolean; aimLeans: boolean;
  /** He may be counted (count.ts). */
  count: boolean;
}

/**
 * Everything the UI may read or ask for. The UI re-renders through `subscribe` (version bumps on any change of profile,
 * panel or run state, never per frame); per-frame values go through ui/hud.ts reading World directly.
 */
export interface GameApi {
  readonly version: number;
  subscribe(cb: () => void): () => void;
  readonly profile: Profile;
  /** He plays with the gamepad at the moment: whoever shows a key shows its button then. */
  readonly onPad: boolean;
  /** What is printed on the buttons of his gamepad. */
  readonly print: Print;
  readonly stats: HeroStats;
  readonly world: World | null;
  readonly panel: PanelId | null;
  readonly run: RunOptions | null;
  readonly summary: RunSummary | null;
  /** The time of a friend on a daily descent, out of the link that opened the page. */
  readonly mark: Mark | null;
  readonly loading: number;
  readonly backend: 'webgpu' | 'webgl2' | 'pending';
  /** Frames a second over the last seconds of play. */
  readonly fps: number;

  openPanel(id: PanelId | null): void;
  togglePanel(id: PanelId): void;

  /** Every item command returns false when it is not possible and plays the matching UI sound otherwise. */
  equip(index: number): boolean;
  unequip(slot: EquipSlotT): boolean;
  drop(index: number): boolean;
  sort(): void;
  toggleLock(ref: ItemRef): void;
  toStash(index: number): boolean;
  fromStash(index: number): boolean;

  salvage(index: number): boolean;
  /** Salvages every unlocked inventory item up to and including this rarity; returns the count. */
  salvageAll(maxRarity: number): number;
  rerollCost(item: Item): CraftCost;
  reroll(ref: ItemRef, affixIndex: number): boolean;
  upgradeCost(item: Item): CraftCost;
  upgrade(ref: ItemRef): boolean;
  enshrineCost(item: Item): CraftCost;
  /** Sets a relic of the smith (index into POWERS) into a rare or legendary item. */
  enshrine(ref: ItemRef, power: number): boolean;
  setLootFilter(minRarity: number): void;

  allocateSkill(nodeId: string): boolean;
  refundSkill(nodeId: string): boolean;
  resetSkills(): void;
  allocateParagon(cell: number): boolean;
  resetParagon(): void;

  selectClass(classId: number): void;
  /** A new hero who does not want to wait for his skills gets them all at once. */
  takeStrength(): void;
  startRun(opts: RunOptions): Promise<void>;
  /** Today's descent on a tier, the same for everyone that day. Only reads: call it while rendering. */
  daily(tier: number): DailyDescent;
  respawn(): void;
  /** Somebody new does not want the night before his campaign: it goes dark, and he wakes. */
  skipNight(): void;
  leaveRun(): void;
  /** In the practice yard: begins a new trial, and hangs seven puppets or one when `seven` is given. */
  beginTrial(seven?: boolean): void;
  setSettings(patch: Partial<GameSettings>): void;
  resetSave(): void;
  /** Ends the run and goes on from the title with these heroes instead of the present ones. The settings stay. */
  loadSave(profile: Profile): void;

  playUi(cue: string): void;
}
