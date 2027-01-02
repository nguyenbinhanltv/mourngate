import type { LevelDef } from '@/contracts/level';
import type { RunKind } from '@/game/api';
import { FIXED_DT } from '@/game/core/constants';
import { Rng } from '@/game/core/rng';
import { Changed, RunRules } from '@/game/run-rules';
import { createBot, type Bot, type BotKit } from '@/game/sim/bot';
import { createWorld } from '@/game/sim/create';
import { createDirector } from '@/game/sim/director';
import { resetHero, respawnHero } from '@/game/sim/hero';
import { stepWorld } from '@/game/sim/step';
import { createInput, type HeroInput, type World } from '@/game/sim/world';
import { salvageAll } from '@/game/systems/crafting';
import { generateDungeon } from '@/game/systems/dungeon-gen';
import type { Profile } from '@/game/systems/items';
import { buildArena } from '@/game/systems/levels/arena';
import { buildMourngate } from '@/game/systems/levels/mourngate';
import { createProfile, equipItem } from '@/game/systems/profile';
import { allocateSkill } from '@/game/systems/skill-tree';
import { computeStats } from '@/game/systems/stats-compute';
import { createStats } from '@/game/systems/stats';
import { applyDifficulty, rollDungeonAffixes } from '@/game/systems/tiers';

export interface PlayOptions {
  kind?: RunKind;
  classId?: number;
  tier?: number;
  seed?: number;
  /** A hero with history; a fresh one at level 1 by default. */
  profile?: Profile;
  /** False: the bot fights as if no bell held. */
  heeds?: boolean;
  /** False: the bot does nothing for the contract. */
  takes?: boolean;
  /** True: the bot sets his grave lights on the water before he goes to the great enemy. */
  gives?: boolean;
  /** ContractKind to place instead of the drawn one, -1 = none. */
  contract?: number;
  /** False: an undervault without its wax works. */
  wax?: boolean;
  /** Changes the level before the world is made from it. */
  prepare?: (level: LevelDef) => void;
  /** Puts somebody else's hands between the bot and the keys. */
  hands?: (bot: Bot) => Bot;
}

/** The game without a screen: builds a run like Game.build, lets the bot play it and applies the rules between the steps. */
export class Play {
  readonly profile: Profile;
  readonly level: LevelDef;
  readonly w: World;
  readonly rules: RunRules;
  readonly input: HeroInput = createInput();
  /** The great enemy is dead and the hero has walked out. */
  gone = false;
  private readonly stats = createStats();
  private readonly bot: Bot;
  private readonly tier: number;

  constructor({ kind = 'campaign', classId = 0, tier = 0, seed = 1, profile = createProfile(), heeds = true, takes = true, gives = false, contract, wax, prepare, hands = (bot) => bot }: PlayOptions = {}) {
    this.profile = profile;
    this.tier = tier;
    profile.classId = classId;
    this.level = levelOf(kind, seed, tier, contract, wax);
    prepare?.(this.level);
    computeStats(profile, this.stats);
    const w = (this.w = createWorld(this.level, this.stats, seed));
    if (kind !== 'campaign') w.director = createDirector(this.level, kind);
    w.hero.classId = classId;
    applyDifficulty(w.tier, tier, profile.level, kind === 'dungeon' ? rollDungeonAffixes(new Rng(seed), tier) : 0);
    resetHero(w);
    this.rules = new RunRules(w, profile, { kind, tier });
    const kit: BotKit = {
      profile,
      equip: (index) => this.command(equipItem(profile, index)),
      allocateSkill: (id) => this.command(allocateSkill(profile, id)),
      salvageAll: (rarity) => {
        const n = salvageAll(profile, rarity);
        this.command(n > 0);
        return n;
      },
    };
    this.bot = hands(createBot(kit, heeds, takes, gives));
  }

  /** One frame of one fixed step. `watch` sees the events of the step before they are cleared. */
  step(watch?: (w: World) => void): void {
    const { w } = this;
    this.bot(w, this.input);
    stepWorld(w, this.input, FIXED_DT);
    const changed = this.rules.settle();
    if (changed & Changed.Stats) this.refresh();
    if (w.hero.atStation >= 0) {
      const { kind } = this.level.stations[w.hero.atStation]!;
      if (kind === 'chest' || kind === 'shrine' || kind === 'basin') this.rules.useStation(w.hero.atStation);
      else if (kind === 'exit') this.gone = w.director.victory > 0;
      w.hero.atStation = -1;
    }
    watch?.(w);
    this.rules.sweep();
    w.events.clear();
    if (w.hero.dead) respawnHero(w);
  }

  /** Steps until `done` or until `limit` sim seconds have passed; false when it ran out of time. */
  until(done: (w: World) => boolean, limit: number, watch?: (w: World) => void): boolean {
    for (let s = 0; s < limit / FIXED_DT; s++) {
      this.step(watch);
      if (done(this.w)) return true;
    }
    return false;
  }

  private command(ok: boolean): boolean {
    if (ok) this.refresh();
    return ok;
  }
  private refresh(): void {
    computeStats(this.profile, this.stats);
    applyDifficulty(this.w.tier, this.tier, this.profile.level, this.w.tier.affixes);
    this.w.hero.hp = Math.min(this.w.hero.hp, this.stats.maxHp);
    this.rules.refreshBag();
  }
}

function levelOf(kind: RunKind, seed: number, tier: number, contract?: number, wax?: boolean): LevelDef {
  if (kind === 'campaign') return buildMourngate();
  if (kind === 'dungeon') return generateDungeon(seed, tier, contract, wax);
  return kind === 'bossrush' ? buildArena('boss', { boss: true, seed }) : buildArena(seed % 2 ? 'snow' : 'crypt', { seed });
}
