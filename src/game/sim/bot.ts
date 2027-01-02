import type { GameApi } from '../api';
import { CAP } from '../core/constants';
import { BellRule, ClassId, ContractKind, ContractState, EnemyState, HazardKind, HazardShape, Life, LootKind, Rarity, Slot, Tier } from '../core/ids';
import { angleDelta, dist2, yawOf } from '../core/math';
import type { Item, Profile } from '../systems/items';
import { canEquip } from '../systems/profile';
import { SKILL_TREES, freeSkillPoints } from '../systems/skill-tree';
import { attackScore, compareItem, toughnessScore } from '../systems/stats-compute';
import { canRing, isStronger, packOnItsWay, worthApart } from './bells';
import { candlesStand } from './candles';
import { canPay, lifePrice } from './combat';
import { ChestState, Encounter, GroupState, groupAwake } from './director';
import { pointInHazard } from './hazards';
import { LmbMode } from './hero';
import { findPath, isOpen, lineOfSight, nearestOpen, queryEnemies, walkLine } from './nav';
import { BOT, CONTRACT, HERO, NAV, SKILLS } from './tuning';
import { inSoft } from './wax';
import { basinWaits } from './wisps';
import { CANDLE_PLACES, CONTRACT_GROUP, type HeroInput, type World } from './world';

/** What the bot needs of the game to look after its gear. A Game fits. Without it, it plays with what it wears. */
export type BotKit = Pick<GameApi, 'profile' | 'equip' | 'salvageAll' | 'allocateSkill'>;
/** Fills `out` completely. Call it once before every fixed step. */
export type Bot = (w: World, out: HeroInput) => void;

/**
 * Plays the game through the same input a player has: walks, fights, dodges, loots, drinks and dresses. With `heeds` false it
 * rings bells but fights as if none held: the measure of what a rule gives for nothing. With `takes` false it does nothing for
 * the contract of the ringers: the measure of whether one is kept by itself. With `gives` true he sets his grave lights on the
 * water of the basin instead of leading them to the last chest.
 */
export function createBot(kit: BotKit | null = null, heeds = true, takes = true, gives = false): Bot {
  const mind = new Mind(kit, heeds, takes, gives);
  return (w, out) => mind.drive(w, out);
}

const Goal = { None: 0, Loot: 1, Station: 2, Group: 3, Beacon: 4, Point: 5, Bell: 6, Contract: 7, Candle: 8 } as const;
/** Paths may end this far from their goal and still count as leading there. */
const ARRIVES = 2.5;
/** Points for the core skill, the ultimate and the basic skill first, then down the tree. */
const FIRST_NODES = ['core', 'ultimate', 'basic'] as const;

const near = new Int16Array(64);
const stand = { x: 0, z: 0 };
/** Places around the grave, radians from the one straight behind it; the last one where nothing else will do. */
const BEHIND = [0, 0.5, -0.5, 1, -1, 1.4, -1.4, 1.8, -1.8, 2.3, -2.3, 2.8, -2.8, Math.PI] as const;
const bit = (slot: number): number => 1 << slot;

class Mind {
  private world: World | null = null;
  /** Decisions that hold until the next one. */
  private moveX = 0;
  private moveZ = 0;
  private held = 0;
  private foe = -1;
  /** Bell Across the Water: `foe` stands far enough from the marked one that a blow on him tolls. */
  private crosses = false;
  /** Bell of the Dead: `foe` is the one to loose them on. */
  private looses = false;

  private goal: number = Goal.None;
  private goalAt = -1;
  private goalX = 0;
  private goalZ = 0;
  /** Step at which the goal is looked at again, and decisions left to reach it: time spent fighting does not count. */
  private planAt = 0;
  private tries = 0;

  private readonly path = new Float32Array(96);
  private pathLen = 0;
  private pathAt = 0;
  private pathX = 0;
  private pathZ = 0;
  private repathAt = 0;

  /** Goals not worth another try: drops until they are gone, used stations for good, out of reach until a gate moves. */
  private readonly badLoot = new Uint8Array(CAP.loot);
  private readonly usedStations = new Uint8Array(64);
  private readonly farStations = new Uint8Array(64);
  private readonly farGroups = new Uint8Array(256);
  private readonly badBells = new Uint8Array(8);
  private badContract = false;
  /** Sim seconds at which it stops waiting for the Hauler at his grave, 0 = he stands in it or sleeps. */
  private leadsUntil = 0;
  private openGates = -1;

  private kiteUntil = 0;
  private kiteAgainAt = 0;
  private lastX = 0;
  private lastZ = 0;
  /** Decisions in a row that did not move the hero although it wanted to walk. */
  private stuck = 0;
  /** Pot on its way out of a place that only pots close off, or -1. */
  private pot = -1;

  private tidyAt = 0;
  private seenUid = 0;

  constructor(private readonly kit: BotKit | null, private readonly heeds: boolean, private readonly takes: boolean, private readonly gives: boolean) {}

  drive(w: World, out: HeroInput): void {
    if (w !== this.world) this.enter(w);
    out.pressed = 0;
    out.interact = out.clickMove = out.stand = out.hoverLid = false;
    out.hoverEnemy = out.hoverLoot = out.hoverStation = out.hoverBell = -1;
    const h = w.hero;
    if (h.dead) {
      this.rest();
      this.foe = -1;
      this.goal = Goal.None;
    } else if (w.tick % BOT.thinkEvery === 0) this.think(w, out);
    out.moveX = this.moveX;
    out.moveZ = this.moveZ;
    out.held = this.held;
    if (this.foe >= 0 && w.enemies.life[this.foe] === Life.Alive) {
      out.hoverEnemy = this.foe;
      out.aimX = w.enemies.x[this.foe]!;
      out.aimZ = w.enemies.z[this.foe]!;
    } else {
      out.aimX = h.x + (this.moveX || this.moveZ ? this.moveX : Math.sin(h.yaw)) * 3;
      out.aimZ = h.z + (this.moveX || this.moveZ ? this.moveZ : Math.cos(h.yaw)) * 3;
    }
  }

  private enter(w: World): void {
    this.world = w;
    this.rest();
    this.foe = -1;
    this.goal = Goal.None;
    this.planAt = this.repathAt = this.kiteUntil = this.kiteAgainAt = this.tidyAt = this.stuck = 0;
    this.badLoot.fill(0);
    this.usedStations.fill(0);
    this.badBells.fill(0);
    this.badContract = false;
    this.leadsUntil = 0;
    this.openGates = this.pot = -1;
    this.pathLen = 0;
  }

  private rest(): void {
    this.moveX = this.moveZ = this.held = 0;
  }

  private think(w: World, out: HeroInput): void {
    const h = w.hero;
    this.noteProgress(w);
    this.foe = pickFoe(w, this.foe);
    const rule = this.foe >= 0 ? this.rule(w) : -1;
    const other = rule === BellRule.Far ? across(w) : rule === BellRule.Dead && letsGo(w) ? strongest(w) : -1;
    this.crosses = rule === BellRule.Far && other >= 0;
    this.looses = rule === BellRule.Dead && other >= 0;
    if (other >= 0) this.foe = other;
    if (this.takes && this.foe >= 0) this.foe = spare(w, this.foe);
    if (h.hp < w.stats.maxHp * BOT.drinkAt && h.potionT <= 0 && h.charges[Slot.Potion]! > 0 && h.cooldown[Slot.Potion]! <= 0) out.pressed |= bit(Slot.Potion);
    const blow = blowAt(w, h.x, h.z);
    if (this.foe >= 0 && blow === Infinity && this.runsToBell(w)) this.toGoal(w, out);
    else if (blow === Infinity && this.leads(w, out)) this.held = 0;
    else if (this.foe >= 0) this.fight(w, out, blow);
    else if (blow < Infinity || inEncounter(w)) this.dodge(w, out, blow);
    else this.explore(w, out);
    this.lastX = h.x;
    this.lastZ = h.z;
  }

  /** Counts decisions without ground gained; a hero who swings or rests is not stuck. */
  private noteProgress(w: World): void {
    const wanted = (this.moveX !== 0 || this.moveZ !== 0) && this.held === 0;
    const gained = Math.sqrt(dist2(w.hero.x, w.hero.z, this.lastX, this.lastZ));
    this.stuck = wanted && gained < HERO.moveSpeed * 0.15 * (BOT.thinkEvery / 60) ? this.stuck + 1 : 0;
  }

  // ---------------------------------------------------------------------------------------------------------- fight

  /** The rule it plays for, or -1. */
  private rule(w: World): number {
    return this.heeds ? w.bells.rule : -1;
  }

  private fight(w: World, out: HeroInput, blow: number): void {
    const h = w.hero;
    const e = w.enemies;
    const foe = this.foe;
    const gap = Math.sqrt(dist2(h.x, h.z, e.x[foe]!, e.z[foe]!)) - e.radius[foe]!;
    const sees = lineOfSight(w.nav, h.x, h.z, e.x[foe]!, e.z[foe]!);
    if (blow === Infinity && !sees) {
      this.held = 0;
      this.walkTo(w, e.x[foe]!, e.z[foe]!, out);
      return;
    }
    const crowd = queryEnemies(w, h.x, h.z, BOT.pinnedIn, near);
    chooseStep(w, foe, blow < Infinity || crowd >= BOT.pinned);
    const wayOut = step.r / HERO.moveSpeed;
    if (blow < wayOut + BOT.swing) {
      this.leave(w, out, blow);
      return;
    }
    if (crowd >= BOT.pinned && h.hp < w.stats.maxHp * BOT.guardAt && step.r > 0 && ready(w, Slot.Evade) && !ready(w, Slot.Guard)) {
      this.leave(w, out, 0);
      return;
    }
    if (blow === Infinity && gap < BOT.bell.into && this.rule(w) === BellRule.Step && ready(w, Slot.Evade)) {
      this.evadeInto(w, foe, out);
      return;
    }
    if (this.rule(w) === BellRule.Vow && h.freeCoreT <= 0 && ready(w, Slot.Swap)) out.pressed |= bit(Slot.Swap);
    if (this.fetchGlobe(w, out)) return;
    if (this.backOff(w, gap)) return;
    const basic = SKILLS[h.classId]![Slot.Basic]!.range * BOT.engage;
    const reach = this.crosses || this.looses ? longArm(w) : basic;
    if (this.crosses && blow === Infinity && gap > reach + BOT.bell.dash && ready(w, Slot.Evade)) {
      this.evadeInto(w, foe, out);
      return;
    }
    if (gap > reach) {
      this.held = 0;
      if (gap > BOT.strides[2]) this.walkTo(w, e.x[foe]!, e.z[foe]!, out);
      else this.go(step.x, step.z);
      return;
    }
    this.moveX = this.moveZ = 0;
    if (gap > basic || this.looses) {
      this.held = bit(Slot.Core);
      return;
    }
    this.held = this.arsenal(w, foe, gap, blow);
    if (h.lmb !== LmbMode.Attack) out.pressed |= bit(Slot.Basic);
    if (blow === Infinity && ready(w, Slot.Swap) && gap < SKILLS[h.classId]![Slot.Swap]!.radius && (isBig(w, foe) || crowd >= BOT.tacticalCrowd)) out.pressed |= bit(Slot.Swap);
  }

  /** Wayfarer's Bell: every landing tolls, so the best place for one is beside the enemy. Across the water it is the quickest way. */
  private evadeInto(w: World, foe: number, out: HeroInput): void {
    const h = w.hero;
    const dx = w.enemies.x[foe]! - h.x;
    const dz = w.enemies.z[foe]! - h.z;
    const d = Math.max(0.01, Math.hypot(dx, dz));
    this.held = 0;
    this.go(dx / d, dz / d);
    out.pressed |= bit(Slot.Evade);
  }

  /** Everything worth casting now, as held slots: the sim starts the strongest one that is ready. */
  private arsenal(w: World, foe: number, gap: number, blow: number): number {
    const h = w.hero;
    const e = w.enemies;
    let held = bit(Slot.Basic);
    if (affords(w) && !(this.rule(w) === BellRule.Dead && savesUp(w))) held |= bit(Slot.Core);
    if (blow < Infinity) return held;
    const big = isBig(w, foe);
    const around = queryEnemies(w, h.x, h.z, BOT.crowdRadius, near);
    if (ready(w, Slot.Guard) && gap < BOT.crowdRadius && (h.hp < w.stats.maxHp * BOT.guardAt || around >= BOT.ultimateCrowd || big)) held |= bit(Slot.Guard);
    const bunch = queryEnemies(w, e.x[foe]!, e.z[foe]!, BOT.crowdRadius, near);
    if (ready(w, Slot.Tactical) && (big || bunch >= BOT.tacticalCrowd)) held |= bit(Slot.Tactical);
    if (ready(w, Slot.Ultimate) && (big || bunch >= BOT.ultimateCrowd)) held |= bit(Slot.Ultimate);
    return held;
  }

  /** The ranged class makes room between volleys. */
  private backOff(w: World, gap: number): boolean {
    if (w.hero.classId !== ClassId.Rimebinder) return false;
    if (w.tick >= this.kiteUntil) {
      if (gap > BOT.kiteFrom || w.tick < this.kiteAgainAt || step.r === 0) return false;
      this.kiteUntil = w.tick + BOT.kite * 60;
      this.kiteAgainAt = w.tick + BOT.kiteEvery * 60;
    }
    this.held = 0;
    this.go(step.x, step.z);
    return true;
  }

  private fetchGlobe(w: World, out: HeroInput): boolean {
    const h = w.hero;
    if (h.hp >= w.stats.maxHp * BOT.globeAt) return false;
    const i = closestDrop(w, this.badLoot, BOT.sight / 2, true);
    if (i < 0) return false;
    this.held = 0;
    this.walkTo(w, w.loot.x[i]!, w.loot.z[i]!, out);
    return true;
  }

  /** No enemy to strike, but something is about to land, or the boss is not to be touched. */
  private dodge(w: World, out: HeroInput, blow: number): void {
    chooseStep(w, -1, blow < Infinity);
    this.leave(w, out, blow);
  }

  private leave(w: World, out: HeroInput, blow: number): void {
    this.held = 0;
    this.go(step.x, step.z);
    if (blow < BOT.evadeLate && step.r > 0 && ready(w, Slot.Evade)) out.pressed |= bit(Slot.Evade);
  }

  // -------------------------------------------------------------------------------------------------------- explore

  private explore(w: World, out: HeroInput): void {
    this.rest();
    if (w.tick >= this.tidyAt) {
      this.tidyAt = w.tick + 60;
      if (this.kit) this.tidy(w, this.kit);
    }
    if (packOnItsWay(w)) return;
    if (w.tick >= this.planAt || !this.goalHolds(w)) this.plan(w);
    if (this.goal === Goal.None) return;
    if (--this.tries < 0 || this.stuck * BOT.thinkEvery > 180) {
      this.giveUp();
      return;
    }
    this.toGoal(w, out);
  }

  /** One Toll: whoever strikes down the pack beside the bell first has too few left for it. So he runs through them, and rings. */
  private runsToBell(w: World): boolean {
    if (!this.tolls(w)) return false;
    if (this.goal !== Goal.Bell && w.tick >= this.planAt) {
      this.planAt = w.tick + BOT.planEvery * 60;
      this.toBell(w, BOT.bell.near);
    }
    return this.goal === Goal.Bell && canRing(w, this.goalAt) && w.hero.hp > w.stats.maxHp * BOT.contract.run && this.tries-- > 0;
  }

  /** An Open Grave: whoever strikes him down on the way only has to do it again. So he stands behind the grave, and lets him come. */
  private leads(w: World, out: HeroInput): boolean {
    const def = w.level.contract;
    const c = w.contract;
    if (!this.takes || def?.kind !== ContractKind.Grave || c.state !== ContractState.Running || this.foe < 0 || this.foe !== c.who[0] || c.down[0]) return false;
    const off = Math.sqrt(dist2(c.x[0]!, c.z[0]!, def.x, def.z));
    if (off < CONTRACT.grave.reach - BOT.contract.inside) {
      this.leadsUntil = 0;
      return false;
    }
    if (this.leadsUntil === 0) this.leadsUntil = w.time + BOT.contract.leads;
    if (w.time > this.leadsUntil) return false;
    const from = yawOf(def.x - c.x[0]!, def.z - c.z[0]!);
    // Where he walks to in a straight line: round the coffin there is seldom room for a body of his width.
    for (const turn of BEHIND) {
      stand.x = def.x + Math.sin(from + turn) * BOT.contract.beyond;
      stand.z = def.z + Math.cos(from + turn) * BOT.contract.beyond;
      if (isOpen(w.nav, stand.x, stand.z, NAV.radii[1]) && walkLine(w.nav, c.x[0]!, c.z[0]!, stand.x, stand.z, w.enemies.radius[this.foe]!)) break;
    }
    nearestOpen(w.nav, stand.x, stand.z, w.hero.radius, stand);
    if (dist2(w.hero.x, w.hero.z, stand.x, stand.z) < 0.5 * 0.5) this.moveX = this.moveZ = 0;
    else this.walkTo(w, stand.x, stand.z, out);
    return true;
  }

  /** True while the count of One Toll has not begun. */
  private tolls(w: World): boolean {
    return this.takes && w.level.contract?.kind === ContractKind.Toll && w.contract.state === ContractState.Open;
  }

  private toGoal(w: World, out: HeroInput): void {
    this.rest();
    const opens = this.goal === Goal.Bell || this.goal === Goal.Contract;
    // The basin is wider than any other station.
    const wide = this.goal === Goal.Station && w.level.stations[this.goalAt]!.kind === 'basin';
    const reach = opens || wide ? BOT.bell.reach : 1.2;
    const arrived = dist2(w.hero.x, w.hero.z, this.goalX, this.goalZ) < reach * reach;
    if (opens && arrived) {
      out.interact = w.time >= w.bells.deafUntil;
      return;
    }
    if (this.goal === Goal.Station && arrived) {
      out.interact = true;
      this.usedStations[this.goalAt] = 1;
      this.goal = Goal.None;
      return;
    }
    if (this.goal === Goal.Point && arrived) return;
    // He stands still by a candle until it is his.
    if (this.goal === Goal.Candle && w.candles.by === this.goalAt) return;
    if (this.pot >= 0) this.toPot(w, out);
    else this.walkTo(w, this.goalX, this.goalZ, out);
  }

  private toPot(w: World, out: HeroInput): void {
    const b = w.breakables;
    const x = b.x[this.pot]!;
    const z = b.z[this.pot]!;
    if (!b.alive[this.pot]) this.pot = -1;
    else if (dist2(w.hero.x, w.hero.z, x, z) < (BOT.potReach + 0.4) ** 2) this.breakThrough(w, out);
    else this.walkTo(w, x, z, out);
  }

  private goalHolds(w: World): boolean {
    if (this.goal === Goal.Loot) return w.loot.active[this.goalAt] === 1;
    if (this.goal === Goal.Group) return w.director.groupState[this.goalAt] !== GroupState.Dead;
    if (this.goal === Goal.Beacon) return w.director.beacons.lit[this.goalAt] === 0;
    if (this.goal === Goal.Bell) return canRing(w, this.goalAt);
    if (this.goal === Goal.Contract) return w.contract.state === ContractState.Open;
    if (this.goal === Goal.Candle) return candlesStand(w);
    return this.goal !== Goal.None;
  }

  private giveUp(): void {
    if (this.goal === Goal.Loot) this.badLoot[this.goalAt] = 1;
    else if (this.goal === Goal.Station) this.usedStations[this.goalAt] = 1;
    else if (this.goal === Goal.Group) this.farGroups[this.goalAt] = 1;
    else if (this.goal === Goal.Bell) this.badBells[this.goalAt] = 1;
    else if (this.goal === Goal.Contract) this.badContract = true;
    this.goal = Goal.None;
    this.stuck = 0;
  }

  /** Next thing to do: drops, a shrine in need, a bell close by, the contract, packs, other bells, chests, braziers, the boss, the reward and the way out. */
  private plan(w: World): void {
    const d = w.director;
    this.planAt = w.tick + BOT.planEvery * 60;
    let gates = 0;
    for (let g = 0; g < d.gateOpen.length; g++) gates += d.gateOpen[g]!;
    if (gates !== this.openGates) {
      this.openGates = gates;
      this.farGroups.fill(0);
      this.farStations.fill(0);
      this.badContract = false;
    }
    if (this.toCandle(w) || this.toDrop(w)) return;
    if (w.hero.charges[Slot.Potion]! <= BOT.shrineAt && this.toStation(w, 'shrine')) return;
    // The way to it may lead past a bell and away again: whoever has set out for it goes on.
    if (this.goal === Goal.Contract && this.toContract(w, true)) return;
    if (this.toBell(w, BOT.bell.near) || this.toContract(w, false)) return;
    if (this.goal === Goal.Group && this.goalHolds(w)) return this.aimForGroup(w, this.goalAt);
    if (this.toGroup(w) || this.toBell(w, Infinity) || this.toContract(w, true) || this.toStation(w, 'chest')) return;
    for (let k = 0; k < d.beacons.count; k++) if (!d.beacons.lit[k]) return this.aimFor(w, Goal.Beacon, k, d.beacons.x[k]!, d.beacons.z[k]!);
    const { boss } = w.level;
    if (d.victory) {
      if (d.chest.state === ChestState.Closed) return this.aimFor(w, Goal.Point, 0, d.chest.x, d.chest.z);
      if (this.toStation(w, 'exit')) return;
    } else if (boss) {
      if (this.gives && basinWaits(w) && this.toStation(w, 'basin')) return;
      return this.aimFor(w, Goal.Point, 1, boss.x, boss.z);
    }
    this.goal = Goal.None;
    // Nothing left to do and still not won: packs given up earlier deserve another try.
    this.openGates = -1;
  }

  /** One of the three, another place every time: he has no taste. */
  private toCandle(w: World): boolean {
    if (!this.takes || !candlesStand(w)) return false;
    const k = w.candles.taken % CANDLE_PLACES;
    this.aimFor(w, Goal.Candle, k, w.candles.x[k]!, w.candles.z[k]!);
    return true;
  }

  private aimFor(w: World, goal: number, at: number, x: number, z: number): void {
    if (goal !== this.goal || at !== this.goalAt) this.tries = ((BOT.patience + Math.sqrt(dist2(w.hero.x, w.hero.z, x, z))) * 60) / BOT.thinkEvery;
    this.goal = goal;
    this.goalAt = at;
    this.goalX = x;
    this.goalZ = z;
  }

  private toDrop(w: World): boolean {
    const { loot } = w;
    for (let i = 0; i < loot.cap; i++) if (!loot.active[i]) this.badLoot[i] = 0;
    for (;;) {
      const i = closestDrop(w, this.badLoot, BOT.lootSight, false);
      // The way to a drop may lead out of its sight for a while: whoever has set out for it goes on.
      if (i < 0) return this.goal === Goal.Loot && this.goalHolds(w) && !this.badLoot[this.goalAt];
      const chosen = this.goal === Goal.Loot && this.goalAt === i;
      if (chosen || this.reaches(w, loot.x[i]!, loot.z[i]!)) {
        this.aimFor(w, Goal.Loot, i, loot.x[i]!, loot.z[i]!);
        return true;
      }
      this.badLoot[i] = 1;
    }
  }

  /** A pack is met where its closest member stands, or where it will climb out. */
  private aimForGroup(w: World, g: number): void {
    const e = w.enemies;
    const h = w.hero;
    let best = Infinity;
    let { x, z } = w.level.spawns[g]!;
    for (let i = 0; i < e.cap; i++) {
      if (e.life[i] !== Life.Alive || e.group[i] !== g) continue;
      const d = dist2(h.x, h.z, e.x[i]!, e.z[i]!);
      if (d >= best) continue;
      best = d;
      x = e.x[i]!;
      z = e.z[i]!;
    }
    this.aimFor(w, Goal.Group, g, x, z);
  }

  private toGroup(w: World): boolean {
    const { spawns } = w.level;
    const h = w.hero;
    for (;;) {
      let best = -1;
      let bestD = Infinity;
      for (let g = 0; g < spawns.length; g++) {
        if (this.farGroups[g] || w.director.groupState[g] === GroupState.Dead) continue;
        const d = dist2(h.x, h.z, spawns[g]!.x, spawns[g]!.z);
        if (d >= bestD) continue;
        bestD = d;
        best = g;
      }
      if (best < 0) return false;
      this.aimForGroup(w, best);
      if (this.reaches(w, this.goalX, this.goalZ)) return true;
      this.farGroups[best] = 1;
      this.goal = Goal.None;
    }
  }

  /** A bell that still waits, rung in good health and only when its pack comes alone. For One Toll the more the better. */
  private toBell(w: World, within: number): boolean {
    const { bells } = w.level;
    const h = w.hero;
    if (!bells || w.bells.at >= 0 || h.hp < w.stats.maxHp * BOT.bell.life) return false;
    const toll = this.tolls(w);
    for (let i = 0; i < bells.length; i++) {
      const { x, z } = bells[i]!;
      // The way to a bell may lead away from it first: whoever has set out for it goes on.
      const near = (this.goal === Goal.Bell && this.goalAt === i) || dist2(h.x, h.z, x, z) <= within * within;
      if (this.badBells[i] || !canRing(w, i) || !near || (!toll && packNear(w, x, z, BOT.bell.clear))) continue;
      if ((this.goal === Goal.Bell && this.goalAt === i) || this.reaches(w, x, z)) {
        this.aimFor(w, Goal.Bell, i, x, z);
        return true;
      }
    }
    return false;
  }

  /** The coffin once enough nails are gone, the rope once nobody hunts nearby. `last`: the great enemy is all that is left. */
  private toContract(w: World, last: boolean): boolean {
    const def = w.level.contract;
    if (!def || !this.takes || this.badContract || w.contract.state !== ContractState.Open || def.kind === ContractKind.Toll) return false;
    if (w.hero.hp < w.stats.maxHp * BOT.contract.life) return false;
    const { nails, alone } = BOT.contract;
    const { x, z } = def.from ?? def;
    const due = def.kind === ContractKind.Lid ? w.contract.count >= nails[w.tier.index]! : !packNear(w, x, z, alone);
    if (!due && !last) return false;
    if (this.goal !== Goal.Contract && !this.reaches(w, x, z)) {
      this.badContract = true;
      return false;
    }
    this.aimFor(w, Goal.Contract, 0, x, z);
    return true;
  }

  private toStation(w: World, kind: string): boolean {
    const { stations } = w.level;
    const h = w.hero;
    for (;;) {
      let best = -1;
      let bestD = Infinity;
      for (let i = 0; i < stations.length; i++) {
        if (stations[i]!.kind !== kind || this.usedStations[i] || this.farStations[i]) continue;
        const d = dist2(h.x, h.z, stations[i]!.x, stations[i]!.z);
        if (d >= bestD) continue;
        bestD = d;
        best = i;
      }
      if (best < 0) return false;
      const { x, z } = stations[best]!;
      if ((this.goal === Goal.Station && this.goalAt === best) || this.reaches(w, x, z)) {
        this.aimFor(w, Goal.Station, best, x, z);
        return true;
      }
      this.farStations[best] = 1;
    }
  }

  // ----------------------------------------------------------------------------------------------------------- walk

  private go(x: number, z: number): void {
    this.moveX = x;
    this.moveZ = z;
  }

  private search(w: World, x: number, z: number): void {
    this.pathLen = findPath(w.nav, w.hero.x, w.hero.z, x, z, this.path, w.hero.radius);
    this.pathAt = 0;
    this.pathX = x;
    this.pathZ = z;
    this.repathAt = w.tick + 60;
  }

  /** True when a path leads there, or up to pots that can be broken. */
  private reaches(w: World, x: number, z: number): boolean {
    this.search(w, x, z);
    if (this.pathLen === 0) return false;
    const endX = this.path[(this.pathLen - 1) * 2]!;
    const endZ = this.path[(this.pathLen - 1) * 2 + 1]!;
    return dist2(endX, endZ, x, z) < ARRIVES * ARRIVES || potNear(w, endX, endZ) >= 0;
  }

  private walkTo(w: World, x: number, z: number, out: HeroInput): void {
    const h = w.hero;
    if (this.pathLen === 0 || w.tick >= this.repathAt || dist2(x, z, this.pathX, this.pathZ) > 0.6 * 0.6) this.search(w, x, z);
    const { path } = this;
    while (this.pathAt < this.pathLen - 1 && dist2(h.x, h.z, path[this.pathAt * 2]!, path[this.pathAt * 2 + 1]!) < 0.35 * 0.35) this.pathAt++;
    const dx = this.pathLen > 0 ? path[this.pathAt * 2]! - h.x : 0;
    const dz = this.pathLen > 0 ? path[this.pathAt * 2 + 1]! - h.z : 0;
    const d = Math.hypot(dx, dz);
    this.go(d > 0.05 ? dx / d : 0, d > 0.05 ? dz / d : 0);
    const blocked = this.pathAt === this.pathLen - 1 && d < 0.4 && dist2(h.x, h.z, x, z) > ARRIVES * ARRIVES;
    if (blocked || this.stuck > 6) this.breakThrough(w, out);
  }

  /** Strikes the closest pot aside, or whatever stands ahead. */
  private breakThrough(w: World, out: HeroInput): void {
    const h = w.hero;
    const b = w.breakables;
    const pot = potNear(w, h.x, h.z);
    if (pot < 0) this.pot = this.reachablePot(w);
    else {
      const d = Math.max(0.01, Math.sqrt(dist2(h.x, h.z, b.x[pot]!, b.z[pot]!)));
      this.go((b.x[pot]! - h.x) / d, (b.z[pot]! - h.z) / d);
    }
    out.pressed |= bit(Slot.Basic);
    this.repathAt = 0;
  }

  /** The closest unbroken pot that can be walked up to, or -1. */
  private reachablePot(w: World): number {
    const b = w.breakables;
    const h = w.hero;
    let tried = 0;
    for (;;) {
      let best = -1;
      let bestD = Infinity;
      for (let i = 0; i < b.count; i++) {
        if (!b.alive[i]) continue;
        const d = dist2(h.x, h.z, b.x[i]!, b.z[i]!);
        if (d <= tried || d >= bestD) continue;
        bestD = d;
        best = i;
      }
      if (best < 0) return -1;
      tried = bestD;
      this.search(w, b.x[best]!, b.z[best]!);
      const end = (this.pathLen - 1) * 2;
      if (this.pathLen > 0 && dist2(this.path[end]!, this.path[end + 1]!, b.x[best]!, b.z[best]!) < BOT.potReach * BOT.potReach) return best;
    }
  }

  // ----------------------------------------------------------------------------------------------------------- gear

  /** Between fights: spends skill points, puts on what is better and melts the rest down when the bag is full. */
  private tidy(w: World, kit: BotKit): void {
    const p = kit.profile;
    while (freeSkillPoints(p) > 0 && learn(p, kit));
    if (p.nextUid !== this.seenUid) {
      const attack = attackScore(w.stats, p.classId);
      const toughness = toughnessScore(w.stats);
      for (let i = 0; i < p.inventory.length; i++) {
        const it = p.inventory[i];
        if (it && it.uid >= this.seenUid && canEquip(p.classId, it) && isBetter(p, it, attack, toughness)) kit.equip(i);
      }
      this.seenUid = p.nextUid;
    }
    if (w.bagFull) kit.salvageAll(Rarity.Unique);
  }
}

function learn(p: Profile, kit: BotKit): boolean {
  for (const id of FIRST_NODES) if (kit.allocateSkill(id)) return true;
  for (const node of SKILL_TREES[p.classId]!) if (kit.allocateSkill(node.id)) return true;
  return false;
}

function isBetter(p: Profile, it: Item, attack: number, toughness: number): boolean {
  const c = compareItem(p, it);
  return c.attack / attack + (BOT.toughness * c.toughness) / toughness > 0.005;
}

/** True while a spawn group that is not dead has its middle within `r` metres of (x, z). */
function packNear(w: World, x: number, z: number, r: number): boolean {
  const { spawns } = w.level;
  for (let g = 0; g < spawns.length; g++) if (w.director.groupState[g] !== GroupState.Dead && dist2(x, z, spawns[g]!.x, spawns[g]!.z) < r * r) return true;
  return false;
}

const inEncounter = (w: World): boolean => w.director.encounter === Encounter.Silence || w.director.encounter === Encounter.Fight;
const isBig = (w: World, i: number): boolean => w.enemies.tier[i]! >= Tier.Elite;
const has = (w: World, slot: number): boolean => (w.hero.skills & bit(slot)) !== 0;
const ready = (w: World, slot: number): boolean => has(w, slot) && (w.hero.charges[slot]! > 0 || w.hero.cooldown[slot]! <= 0);

/** The closest enemy that is awake and can be hurt. Keeps the current one unless another is clearly closer. */
function pickFoe(w: World, current: number): number {
  const h = w.hero;
  const e = w.enemies;
  if (e.alive === 0) return -1;
  const everywhere = inEncounter(w) || w.level.spawns.length === 0;
  let best = -1;
  let bestScore = everywhere ? Infinity : BOT.sight;
  for (let i = 0; i < e.cap; i++) {
    if (e.life[i] !== Life.Alive || e.state[i] === EnemyState.Spawn || e.state[i] === EnemyState.Cutscene || !groupAwake(w, e.group[i]!)) continue;
    let score = Math.sqrt(dist2(h.x, h.z, e.x[i]!, e.z[i]!)) - e.radius[i]! - (i === current ? 1.5 : 0);
    if (score >= bestScore) continue;
    if (!lineOfSight(w.nav, h.x, h.z, e.x[i]!, e.z[i]!)) score += BOT.sight / 2;
    if (score >= bestScore) continue;
    bestScore = score;
    best = i;
  }
  return best;
}

/** Three on One Rope: leaves one who is nearly down for the closest who is still well, so that all three fall together. */
function spare(w: World, foe: number): number {
  const e = w.enemies;
  const { who, down, bodies, clock } = w.contract;
  if (bodies < 2 || clock > 0 || e.group[foe] !== CONTRACT_GROUP || e.hp[foe]! >= e.maxHp[foe]! * BOT.contract.spare) return foe;
  let next = foe;
  let bestD = Infinity;
  for (let k = 0; k < bodies; k++) {
    const i = who[k]!;
    if (down[k] || e.state[i] === EnemyState.Spawn || e.hp[i]! <= e.maxHp[i]! * BOT.contract.strike) continue;
    const d = dist2(w.hero.x, w.hero.z, e.x[i]!, e.z[i]!);
    if (d >= bestD) continue;
    bestD = d;
    next = i;
  }
  return next;
}

/** Bell of the Dead: it has gathered enough of them and sees nobody climb out who might be worthier, or the bell is about to fall silent; and it can pay for the core skill. */
function letsGo(w: World): boolean {
  const { gathered, left } = w.bells;
  if (!affords(w)) return false;
  return left < BOT.bell.last ? gathered > 0 : gathered >= BOT.bell.enough && !packOnItsWay(w);
}

/** Bell of the Dead: its core skill would let go of too few. Not when so few are left alive that they can never be enough, and not while it has next to nothing to lose. */
function savesUp(w: World): boolean {
  const { gathered } = w.bells;
  return gathered > BOT.bell.spare && (gathered + w.enemies.alive > BOT.bell.enough || packOnItsWay(w));
}

/** The strongest enemy its core skill reaches after a few steps, by tier and then by life, or -1. */
function strongest(w: World): number {
  const h = w.hero;
  const e = w.enemies;
  const reach = longArm(w) + BOT.bell.pull;
  let best = -1;
  for (let i = 0; i < e.cap; i++) {
    if (e.life[i] !== Life.Alive || e.state[i] === EnemyState.Spawn || !groupAwake(w, e.group[i]!)) continue;
    if (best >= 0 && !isStronger(w, i, best)) continue;
    if (Math.sqrt(dist2(h.x, h.z, e.x[i]!, e.z[i]!)) - e.radius[i]! <= reach && lineOfSight(w.nav, h.x, h.z, e.x[i]!, e.z[i]!)) best = i;
  }
  return best;
}

/** Bell Across the Water: whom to strike so that it tolls on the marked one: far enough from him, and not too far to walk. Or -1. */
function across(w: World): number {
  const h = w.hero;
  const e = w.enemies;
  const { far: marked } = w.bells;
  if (marked < 0) return -1;
  const reach = longArm(w);
  let best = -1;
  let bestScore = 0;
  for (let i = 0; i < e.cap; i++) {
    if (e.life[i] !== Life.Alive || e.state[i] === EnemyState.Spawn || !groupAwake(w, e.group[i]!)) continue;
    const worth = worthApart(Math.sqrt(dist2(e.x[marked]!, e.z[marked]!, e.x[i]!, e.z[i]!)));
    const score = worth * BOT.bell.pull - Math.max(0, Math.sqrt(dist2(h.x, h.z, e.x[i]!, e.z[i]!)) - e.radius[i]! - reach);
    if (worth === 0 || score <= bestScore || !lineOfSight(w.nav, h.x, h.z, e.x[i]!, e.z[i]!)) continue;
    bestScore = score;
    best = i;
  }
  return best;
}

/** It can pay for a core skill, and has life to spare if life pays for it. */
const affords = (w: World): boolean => has(w, Slot.Core) && canPay(w, Slot.Core) && (lifePrice(w, Slot.Core) === 0 || w.hero.hp > w.stats.maxHp * BOT.burnsAbove);

/** How far it strikes without a step when a bell asks for distance: with the core skill, when it can pay for one. */
function longArm(w: World): number {
  const def = SKILLS[w.hero.classId]!;
  const basic = def[Slot.Basic]!.range * BOT.engage;
  return affords(w) ? Math.max(basic, def[Slot.Core]!.range * BOT.bell.wave) : basic;
}

/** Closest unbroken pot within striking distance of a point, or -1. */
function potNear(w: World, x: number, z: number): number {
  const b = w.breakables;
  let best = -1;
  let bestD = ARRIVES * ARRIVES;
  for (let i = 0; i < b.count; i++) {
    if (!b.alive[i]) continue;
    const d = dist2(x, z, b.x[i]!, b.z[i]!);
    if (d >= bestD) continue;
    bestD = d;
    best = i;
  }
  return best;
}

/** Closest drop worth the way: anything that is not hidden and would not be left lying: the bag has room, the hero is hurt, a flask is empty. */
function closestDrop(w: World, bad: Uint8Array, sight: number, globesOnly: boolean): number {
  const l = w.loot;
  const h = w.hero;
  if (l.used === 0) return -1;
  let best = -1;
  let bestD = sight * sight;
  for (let i = 0; i < l.cap; i++) {
    if (!l.active[i] || l.hidden[i] || bad[i] || l.t[i]! < l.arc[i]!) continue;
    const kind = l.kind[i]!;
    if (globesOnly && kind !== LootKind.HealthGlobe) continue;
    if (kind === LootKind.HealthGlobe && h.hp >= w.stats.maxHp * 0.95) continue;
    if (kind === LootKind.Potion && h.charges[Slot.Potion]! >= h.chargesMax[Slot.Potion]!) continue;
    if (kind === LootKind.Item && w.bagFull) continue;
    const d = dist2(h.x, h.z, l.x[i]!, l.z[i]!);
    if (d >= bestD) continue;
    bestD = d;
    best = i;
  }
  return best;
}

// ------------------------------------------------------------------------------------------------------------- dodging

/** Seconds until (x, z) is hit by a warning the bot has had time to see: 0 inside a burning area, Infinity when it is safe. */
function blowAt(w: World, x: number, z: number): number {
  const h = w.hazards;
  let soon = Infinity;
  if (h.used === 0) return soon;
  for (let i = 0; i < h.cap; i++) {
    if (!h.active[i] || h.team[i] !== 1 || h.kind[i] === HazardKind.WardWall || (!h.fired[i] && h.t[i]! < BOT.reaction)) continue;
    const left = Math.max(0, h.windup[i]! - h.t[i]!);
    if (left >= soon) continue;
    if (h.shape[i] === HazardShape.Ring) soon = Math.min(soon, left + waveAt(w, i, x, z));
    else if (pointInHazard(w, i, x, z, BOT.margin)) soon = left;
  }
  return soon;
}

/** Seconds a spreading ring needs to (x, z): it hits everything ahead of it except behind its opening. */
function waveAt(w: World, i: number, x: number, z: number): number {
  const h = w.hazards;
  const dx = x - h.x[i]!;
  const dz = z - h.z[i]!;
  const d = Math.hypot(dx, dz);
  if (d < h.r2[i]! - BOT.margin) return Infinity;
  const inside = h.gap[i]! - Math.abs(angleDelta(h.yaw[i]!, yawOf(dx, dz)));
  if (inside > 0 && d * Math.sin(Math.min(inside, 1.5)) > BOT.margin) return Infinity;
  return Math.max(0, d - h.r[i]! - BOT.margin) / Math.max(1, h.grow[i]!);
}

/** True when a warning goes off on the way just as the hero passes. */
function crossesBlow(w: World, ux: number, uz: number, r: number): boolean {
  for (let s = 0.6; s < r; s += 0.6) if (Math.abs(blowAt(w, w.hero.x + ux * s, w.hero.z + uz * s) - s / HERO.moveSpeed) < 0.12) return true;
  return false;
}

/** Enemy missiles that will pass through (x, z) within the next second. */
function missilesAt(w: World, x: number, z: number): number {
  const p = w.projectiles;
  let n = 0;
  if (p.used === 0) return n;
  for (let i = 0; i < p.cap; i++) {
    if (!p.active[i] || p.team[i] !== 1) continue;
    const speed = Math.hypot(p.vx[i]!, p.vz[i]!);
    if (speed < 0.1) continue;
    const dx = x - p.x[i]!;
    const dz = z - p.z[i]!;
    const along = (dx * p.vx[i]! + dz * p.vz[i]!) / speed;
    const side = Math.abs(dx * p.vz[i]! - dz * p.vx[i]!) / speed;
    if (along > 0 && along < speed && side < p.radius[i]! + w.hero.radius + 0.1) n++;
  }
  return n;
}

/** The step chosen last: direction and length, 0 = stay. */
const step = { x: 0, z: 0, r: 0 };

/**
 * Tries standing still and straight steps in every direction, and keeps the cheapest: out of warnings, in reach of the
 * enemy, with elbow room, away from the rim of the arena. `hurried` also tries the length of an evade.
 */
function chooseStep(w: World, foe: number, hurried: boolean): void {
  const h = w.hero;
  const e = w.enemies;
  const c = BOT.cost;
  const def = SKILLS[h.classId]![Slot.Basic]!;
  const crowd = queryEnemies(w, h.x, h.z, BOT.strides[3] + 4, near);
  const room = BOT.room[h.classId]!;
  const far = def.range * BOT.engage;
  const arena = inEncounter(w) ? w.level.boss : null;
  let best = Infinity;
  step.x = step.z = step.r = 0;
  for (let k = -1; k < BOT.directions; k++) {
    const a = (k / BOT.directions) * Math.PI * 2;
    const ux = k < 0 ? 0 : Math.sin(a);
    const uz = k < 0 ? 0 : Math.cos(a);
    for (let s = 0; s < BOT.strides.length; s++) {
      const r = k < 0 ? 0 : hurried && s === 2 ? HERO.evadeDistance : BOT.strides[s]!;
      const x = h.x + ux * r;
      const z = h.z + uz * r;
      let cost = r * c.walk;
      if (arena) cost += c.rim * Math.max(0, Math.sqrt(dist2(x, z, arena.x, arena.z)) - arena.arenaRadius + BOT.rim) ** 2;
      for (let n = 0; n < crowd; n++) {
        const i = near[n]!;
        const lost = room + e.radius[i]! + h.radius - Math.sqrt(dist2(x, z, e.x[i]!, e.z[i]!));
        if (lost > 0) cost += c.crowd * lost * lost;
      }
      if (foe >= 0) cost += c.reach * Math.max(0, Math.sqrt(dist2(x, z, e.x[foe]!, e.z[foe]!)) - e.radius[foe]! - far);
      if (cost >= best) continue;
      cost += c.missile * missilesAt(w, x, z);
      const blow = blowAt(w, x, z);
      if (cost < best && inSoft(w, x, z)) cost += c.warm;
      if (blow < Infinity) cost += c.blow - Math.min(blow, 2) * c.soon + (blow < r / HERO.moveSpeed ? c.late : 0);
      if (cost < best && crossesBlow(w, ux, uz, r)) cost += c.crossing;
      if (cost < best && (r === 0 || walkLine(w.nav, h.x, h.z, x, z, h.radius - 0.02))) {
        best = cost;
        step.x = ux;
        step.z = uz;
        step.r = r;
      }
      if (k < 0) break;
    }
  }
}
