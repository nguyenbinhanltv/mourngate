import type { RunOptions, RunSummary } from './api';
import { Ev } from './core/events';
import { BuffId, EnemyType, LootKind, Rarity, Slot, Tier } from './core/ids';
import { grantBuff } from './sim/combat';
import { ChestState } from './sim/director';
import { dropGold, dropLoot, layDown } from './sim/loot';
import type { World } from './sim/world';
import type { Profile } from './systems/items';
import { addItem, gainXp, recordBossKill } from './systems/profile';
import { Toast } from './ui/toasts';

/** What a frame changed for the player, as bits. */
export const Changed = { None: 0, Profile: 1, Stats: 2 } as const;

const SHRINE_SECONDS = 30;
/** Seconds from the end of a run to its summary: time for the fall, or to gather the last drops. */
const AFTER_DEATH = 2.6;
const AFTER_CHEST = 7;

/**
 * Turns what happened in the sim into progress: experience, gold, items, stations, records and the end of a run. The
 * sim never sees the profile, and the views never see these rules.
 */
export class RunRules {
  items = 0;
  unlockedTier = -1;
  /** Stations that can be used once and are spent. */
  readonly spent: Uint8Array;
  private gold = 0;
  private xp = 0;
  private endT = 0;

  constructor(readonly w: World, private readonly p: Profile, readonly opts: RunOptions) {
    this.spent = new Uint8Array(w.level.stations.length);
    this.refreshBag();
  }

  refreshBag(): void {
    let room = 0;
    for (const it of this.p.inventory) if (!it) room++;
    this.w.bagRoom = room;
    this.w.bagFull = room === 0;
    this.w.lootFilter = this.p.lootFilter;
  }

  /** Once per frame after the sim steps and before the views read the events. */
  settle(): number {
    const { w, p } = this;
    let changed: number = Changed.None;
    const q = w.events;
    // Events pushed below belong to this frame too, but are not read again here.
    const n = q.count;
    for (let i = 0; i < n; i++) {
      const e = q.items[i]!;
      if (e.type === Ev.LootPickup) changed |= this.take(e.b, e.w, e.v);
      else if (e.type === Ev.EnemyDeath && e.w === Tier.Boss && e.b === EnemyType.Boss) {
        if (recordBossKill(p, this.opts.tier)) this.unlockedTier = this.opts.tier + 1;
        changed |= Changed.Stats;
      }
    }
    if (w.run.gold > this.gold) {
      p.gold += Math.round(w.run.gold) - Math.round(this.gold);
      this.gold = w.run.gold;
      changed |= Changed.Profile;
    }
    if (w.run.xp > this.xp) {
      const levels = gainXp(p, w.run.xp - this.xp);
      this.xp = w.run.xp;
      changed |= levels > 0 ? Changed.Stats : Changed.Profile;
      if (levels > 0) q.push(Ev.LevelUp, p.level, 0, w.hero.x, w.hero.z);
    }
    return changed;
  }

  private take(rarity: number, kind: number, value: number): number {
    const { w, p } = this;
    if (kind === LootKind.Material) {
      if (rarity >= Rarity.Legendary) p.sigils += value;
      else p.ash += value;
      return Changed.Profile;
    }
    if (kind !== LootKind.Item) return Changed.None;
    const item = w.lootItems.get(value);
    if (!item) return Changed.None;
    // The HUD reads the item from the map when it shows the pickup: it is dropped from there at the end of the frame.
    this.picked.push(value);
    if (!addItem(p, item)) {
      // The sim counts the free slots, so this should not happen; an item is too dear to be lost if it does.
      layDown(w, item);
      return Changed.None;
    }
    this.items++;
    this.refreshBag();
    if (w.bagFull) w.events.push(Ev.Toast, Toast.BagFull);
    return Changed.Profile;
  }
  private readonly picked: number[] = [];

  /** After the views have read the events. */
  sweep(): void {
    for (const uid of this.picked) this.w.lootItems.delete(uid);
    this.picked.length = 0;
  }

  /** Opens a chest or lights a shrine. False when it is spent. */
  useStation(i: number): boolean {
    const { w } = this;
    const s = w.level.stations[i]!;
    if (this.spent[i]) return false;
    this.spent[i] = 1;
    if (s.kind === 'chest') {
      dropLoot(w, s.x, s.z, Tier.Elite, w.stats.magicFind + 0.4);
      dropGold(w, s.x, s.z, 40, 3);
      w.events.push(Ev.Toast, Toast.ChestOpened, 0, s.x, s.z);
    } else if (s.kind === 'shrine') {
      grantBuff(w, BuffId.Shrine, SHRINE_SECONDS);
      w.hero.hp = w.stats.maxHp;
      w.hero.charges[Slot.Potion] = w.hero.chargesMax[Slot.Potion]!;
      w.events.push(Ev.Toast, Toast.ShrineBlessed, 0, s.x, s.z);
    }
    return true;
  }

  /** The finished run, once it is over; null while it goes on. `leaving` = the hero walks through the exit. */
  ending(dt: number, leaving: boolean): RunSummary | null {
    const { w, p } = this;
    const d = w.director;
    const { kind } = this.opts;
    if (d.over) {
      this.endT += dt;
      if (this.endT < AFTER_DEATH) return null;
      if (kind !== 'waves') return this.summary(false);
      const record = d.wave > p.bestWave;
      p.bestWave = Math.max(p.bestWave, d.wave);
      return this.summary(record);
    }
    if (!d.victory) return null;
    if (kind === 'bossrush' && d.chest.state === ChestState.Open && d.chest.left <= 0) this.endT += dt;
    if (!leaving && this.endT < AFTER_CHEST) return null;
    if (kind === 'bossrush') p.bestBossRush = p.bestBossRush > 0 ? Math.min(p.bestBossRush, w.run.time - this.endT) : w.run.time - this.endT;
    return this.summary(true);
  }

  private summary(victory: boolean): RunSummary {
    const { w } = this;
    return {
      kind: this.opts.kind, victory, time: w.run.time, kills: w.run.kills, gold: Math.round(w.run.gold), items: this.items, wave: w.director.wave,
      unlockedTier: this.unlockedTier, tier: this.opts.tier, daily: this.opts.daily ?? null, before: { time: 0, wave: 0 }, record: false,
      detail: {
        damage: [], bestHit: { source: '', name: '', amount: w.run.maxHit }, taken: 0, eliteKills: w.run.eliteKills, potions: 0, deaths: w.run.deaths, killer: null,
      },
    };
  }
}
