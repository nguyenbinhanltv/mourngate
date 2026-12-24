import type { World } from './sim/world';
import type { CraftCost } from './systems/crafting';
import type { EquipSlotT, Item, Profile } from './systems/items';
import type { HeroStats } from './systems/stats';

export type PanelId = 'character' | 'skills' | 'paragon' | 'smith' | 'stash' | 'waypoint' | 'settings' | 'pause' | 'death' | 'title' | 'help';

export type RunKind = 'campaign' | 'dungeon' | 'bossrush' | 'waves';
export interface RunOptions {
  kind: RunKind;
  /** Difficulty tier index into systems/tiers.ts. */
  tier: number;
  seed?: number;
}
export interface RunSummary {
  kind: RunKind;
  victory: boolean;
  time: number;
  kills: number;
  gold: number;
  items: number;
  wave: number;
  unlockedTier: number;
}

/** Where an item lives. */
export type ItemRef = { where: 'inventory' | 'stash'; index: number } | { where: 'equipped'; index: EquipSlotT };

export interface GameSettings {
  master: number; sfx: number; music: number; ambience: number; muted: boolean;
  shake: number; quality: 'auto' | 'low' | 'medium' | 'high'; wasd: boolean; damageNumbers: boolean;
}

/**
 * Everything the UI may read or ask for. The UI re-renders through `subscribe` (version bumps on any change of profile,
 * panel or run state, never per frame); per-frame values go through ui/hud.ts reading World directly.
 */
export interface GameApi {
  readonly version: number;
  subscribe(cb: () => void): () => void;
  readonly profile: Profile;
  readonly stats: HeroStats;
  readonly world: World | null;
  readonly panel: PanelId | null;
  readonly run: RunOptions | null;
  readonly summary: RunSummary | null;
  readonly loading: number;
  readonly backend: 'webgpu' | 'webgl2' | 'pending';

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
  setLootFilter(minRarity: number): void;

  allocateSkill(nodeId: string): boolean;
  refundSkill(nodeId: string): boolean;
  resetSkills(): void;
  allocateParagon(cell: number): boolean;
  resetParagon(): void;

  selectClass(classId: number): void;
  startRun(opts: RunOptions): Promise<void>;
  respawn(): void;
  leaveRun(): void;
  setSettings(patch: Partial<GameSettings>): void;
  resetSave(): void;

  playUi(cue: string): void;
}
