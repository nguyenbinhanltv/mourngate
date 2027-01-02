import { HISTORY_SIZE, type RunKind, type RunOptions, type RunRecord, type RunSummary } from './api';
import { Ev } from './core/events';
import { BuffId, LootKind, Rarity, Slot, Tier } from './core/ids';
import { grantBuff } from './sim/combat';
import { ChestState } from './sim/director';
import { layFallen } from './sim/fallen';
import { dropGold, dropLoot, layDown } from './sim/loot';
import { FALLEN } from './sim/tuning';
import { wake } from './sim/waking';
import { setWisps } from './sim/wisps';
import type { World } from './sim/world';
import { clearDaily, dailyBest, dailyReward } from './systems/daily';
import type { Profile, RunBest } from './systems/items';
import { addItem, gainXp, recordBossKill } from './systems/profile';
import { WAKING } from './systems/strength';
import { runDetail } from './run-detail';
import { Toast } from './ui/toasts';

/** What a frame changed for the player, as bits. */
export const Changed = { None: 0, Profile: 1, Stats: 2 } as const;

/** The day of the player as YYYY-MM-DD: his own midnight counts, not that of Greenwich. */
export function localDay(now = new Date()): string {
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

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
  /** Run time of the victory, -1 before it; what is left to loot afterwards does not count. */
  private wonAt = -1;
  /** The road under which this run is written down, or null: the practice yard leaves no trace. */
  private readonly road: RunKind | null;
  /** Best of the same kind of run before this one. */
  private readonly before: RunBest;
  /** The line of this run in the history. */
  private line: RunRecord | null = null;
  /** Class of the last kill, -1 before the first. The title may show the hero of the next run when this one is written down. */
  private foughtAs = -1;

  constructor(readonly w: World, private readonly p: Profile, readonly opts: RunOptions) {
    this.spent = new Uint8Array(w.level.stations.length);
    const { kind, tier, daily } = opts;
    this.road = kind === 'yard' ? null : kind;
    this.before = daily ? { time: dailyBest(p, daily, tier), wave: 0 } : this.road ? { ...p.bests[this.road][tier]! } : { time: 0, wave: 0 };
    this.refreshBag();
    // Somebody new has the night before him, and this is the world that he will wake in.
    if (kind === 'campaign') wake(w, p.strength || WAKING, p.level === 1 && p.xp === 0);
    const was = this.road && p.fallen[this.road];
    if (!was) return;
    layFallen(w, was);
    w.events.push(Ev.Toast, Toast.FallenWaits, was.wave, w.hero.x, w.hero.z);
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
      else if (e.type === Ev.HeroDeath) changed |= this.fell();
      else if (e.type === Ev.Fallen) {
        if (this.road) delete p.fallen[this.road];
        changed |= Changed.Profile;
      }
      else if (e.type === Ev.EnemyDeath) {
        this.foughtAs = w.hero.classId;
        if (e.w !== Tier.Boss) continue;
        if (recordBossKill(p, this.opts.tier)) this.unlockedTier = this.opts.tier + 1;
        changed |= Changed.Stats;
      }
    }
    if (w.hero.skills !== p.strength) {
      p.strength = w.hero.skills;
      changed |= Changed.Profile;
    }
    if (w.director.victory && this.wonAt < 0) {
      this.win();
      changed |= Changed.Profile;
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

  private win(): void {
    const { w, p } = this;
    const { daily, tier } = this.opts;
    this.wonAt = w.run.time;
    if (!daily || !clearDaily(p, daily, tier, this.wonAt)) return;
    // Paid already: the events only show it.
    const { ash, sigils } = dailyReward(tier);
    w.events.push(Ev.LootPickup, 0, Rarity.Common, w.hero.x, w.hero.z, 0, 0, ash, LootKind.Material);
    w.events.push(Ev.LootPickup, 0, Rarity.Legendary, w.hero.x, w.hero.z, 0, 0, sigils, LootKind.Material);
  }

  /** Where a fall ends the run the body waits for the next one. What an older one still held it holds too. */
  private fell(): number {
    const { w, p, road } = this;
    const { wave } = w.director;
    if (road !== 'waves' && road !== 'bossrush') return Changed.None;
    const { x, z, yaw, classId } = w.fallen;
    this.waits = Math.max(p.fallen[road]?.ash ?? 0, Math.min(FALLEN.ash, wave));
    p.fallen[road] = { x, z, yaw, classId, wave: Math.max(1, wave), ash: this.waits };
    return Changed.Profile;
  }
  /** Ash that his body keeps for the next run. */
  private waits = 0;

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
    if (s.kind === 'basin') return setWisps(w, s.x, s.z);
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
    const d = this.w.director;
    if (d.over) {
      this.endT += dt;
      return this.endT < AFTER_DEATH ? null : this.summary();
    }
    if (!d.victory) return null;
    if (this.opts.kind === 'bossrush' && d.chest.state === ChestState.Open && d.chest.left <= 0) this.endT += dt;
    return leaving || this.endT >= AFTER_CHEST ? this.summary() : null;
  }

  private get time(): number {
    return this.wonAt < 0 ? this.w.run.time : this.wonAt;
  }
  private get record(): boolean {
    const { before, time } = this;
    const { victory, wave } = this.w.director;
    return this.opts.kind === 'waves' ? wave > before.wave : victory > 0 && (before.time === 0 || time < before.time);
  }

  /** The hero turns to another run or closes the page. A run without a kill leaves no trace. */
  leave(): void {
    if (this.road && this.w.run.kills > 0) this.note(this.road);
  }

  /** Writes the run into history and bests. When it goes on afterwards, the next call brings its own line up to date. */
  private note(kind: RunKind): void {
    const { w, p, record } = this;
    const { tier, daily } = this.opts;
    const { wave, victory } = w.director;
    const line: RunRecord = {
      day: daily ?? localDay(), kind, tier, classId: this.fighter, victory: victory > 0, time: this.time, kills: w.run.kills, wave, bestHit: w.run.maxHit, daily: daily !== undefined,
    };
    if (this.line) Object.assign(this.line, line);
    else {
      this.line = line;
      p.history.unshift(line);
      p.history.length = Math.min(p.history.length, HISTORY_SIZE);
    }
    // The best of a day is kept with its reward.
    if (!record || daily) return;
    if (kind === 'waves') p.bestWave = Math.max(p.bestWave, wave);
    else if (kind === 'bossrush') p.bestBossRush = p.bestBossRush > 0 ? Math.min(p.bestBossRush, line.time) : line.time;
    p.bests[kind][tier] = { time: kind === 'waves' ? 0 : line.time, wave };
  }

  private get fighter(): number {
    return this.foughtAs < 0 ? this.w.hero.classId : this.foughtAs;
  }

  /** Only a road comes to an end: nobody wins or falls in the yard. */
  private summary(): RunSummary | null {
    const { w, record, road: kind } = this;
    if (!kind) return null;
    const { tier, daily = null } = this.opts;
    this.note(kind);
    return {
      kind, tier, daily, classId: this.fighter, victory: kind === 'waves' ? record : w.director.victory > 0, time: this.time, kills: w.run.kills, gold: Math.round(w.run.gold), items: this.items,
      wave: w.director.wave, unlockedTier: this.unlockedTier, detail: runDetail(w), before: this.before, record, waits: this.waits,
    };
  }
}
