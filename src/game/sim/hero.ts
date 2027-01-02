import { CAP } from '../core/constants';
import { Ev, HitFlag } from '../core/events';
import { Anim, BuffId, ClassId, DamageType, HazardKind, HazardShape, HeroState, Life, Light, LootKind, ProjectileKind, Slot, SLOT_COUNT, Status } from '../core/ids';
import { clamp01, damp, dist2, lerp, turnTowards, yawOf } from '../core/math';
import { SetId } from '../systems/item-sets';
import { LegendaryPower } from '../systems/items-powers';
import { SkillMod } from '../systems/skill-tree';
import { bellCooldown, bellHearsCore, bellHearsStep, bellHearsVow, canRing, deafen, ringBell, ringNearest } from './bells';
import { breakAlong, breakInWedge } from './breakables';
import {
  applyStatus, areaScale, attackSpeed, canPay, damageHero, endBuff, fanOf, feedback, gainResource, giveBarrier, giveLife, grantBuff, hasMod, hasPower,
  lifePrice, nailReady, pushTaken, refill, setBlow, shardsOf, skillCost, starFlight, strikeCircle, strikeEnemy, strikeWedge, swingConnects, typedRoll, typedWeapon, wears,
} from './combat';
import { canOpenLid, openLid } from './contracts';
import { candleCooldown, keeps } from './candles';
import { riseFrom } from './fallen';
import { freeHazard, hazardSpec, spawnHazard } from './hazards';
import { aimsAtBreakable, leanTo } from './help';
import { powerSource } from './ledger';
import { pickup, wanted } from './loot';
import { castCircle, findPath, isOpen, lineOfSight, moveCircle, queryEnemies, syncBreakables, walkLine, type Vec2 } from './nav';
import { freeProjectile, PIERCE_ALL, projectileSpec, spawnProjectile } from './projectiles';
import { sightTo } from './sight';
import { AI, BELL, CANDLES, COMBAT, ENEMIES, FROST, HELP, HERO, LEAP, LEGENDARY, MODS, NAIL, RANK, runningStep, SETS, SKILLS, type SkillDef, type SkillStep, type Weight } from './tuning';
import { waxHears, waxPace } from './wax';
import { basinWaits } from './wisps';
import { HIT_WORDS, type HeroInput, type HeroSim, type World } from './world';

/**
 * The hero: intent (buttons, clicks, buffered presses), the attack and evade state machine, movement, and what every
 * skill of both classes does when it lets go. HeroSim.stateT runs in skill time: seconds times attack speed.
 */

/** What the held left button does: decided on the press, kept until it is released. */
export const LmbMode = { None: 0, Walk: 1, Attack: 2, Fetch: 3 } as const;
/** Ev.SkillDenied reasons. Unlearned: he woke without this skill and it has not come back yet. */
export const Denied = { No: 0, Resource: 1, Cooldown: 2, Unlearned: 3 } as const;

const EPS = 1e-6;
/** Metres his step forward adds to the reach of the Last Nail. */
const NAIL_STEP_IN = 0.6;
const DEG = Math.PI / 180;
/** Skills that repeat while their button is held, in order of priority. */
const HELD_SLOTS = [Slot.Ultimate, Slot.Tactical, Slot.Guard, Slot.Core] as const;

const near = new Int16Array(CAP.enemies);
const caught = new Int16Array(CAP.enemies);
const swingMask = new Uint32Array(HIT_WORDS);
const route = new Float32Array(256);
const at: Vec2 = { x: 0, z: 0 };
/** Where the hero wants to go this step: unit direction (or shorter for a tilted stick) and the distance left, if known. */
const want = { x: 0, z: 0, left: Infinity };

const LEVEL_OF: Readonly<Record<Weight, number>> = { light: 0, medium: 1, heavy: 2 };
const skillOf = (h: HeroSim, slot: number): SkillDef => SKILLS[h.classId]![slot]!;
const stepOf = (h: HeroSim): SkillStep => runningStep(h)!;
const held = (input: HeroInput, slot: number): boolean => (input.held & (1 << slot)) !== 0;
const enemyAlive = (w: World, i: number): boolean => i >= 0 && w.enemies.life[i] === Life.Alive;
const steering = (input: HeroInput): boolean => input.moveX * input.moveX + input.moveZ * input.moveZ > 0.01;

// --------------------------------------------------------------------------------------------- charges and cooldowns

function maxCharges(w: World, slot: number): number {
  if (slot === Slot.Evade) return w.stats.evadeCharges;
  if (slot === Slot.Potion) return w.stats.potionMax;
  const def = skillOf(w.hero, slot);
  if (def.cooldown <= 0) return 0;
  return Math.max(1, def.charges) + (slot === Slot.Tactical && wears(w, SetId.keep) ? SETS.keep.charges : 0);
}

function startCooldown(w: World, slot: number): void {
  const usual = slot === Slot.Evade ? w.stats.evadeCooldown : skillOf(w.hero, slot).cooldown * (1 - w.stats.cooldownReduction);
  const seconds = Math.min(usual * candleCooldown(w, slot === Slot.Evade), bellCooldown(w, slot));
  w.hero.cooldown[slot] = seconds;
  w.hero.cooldownMax[slot] = seconds;
}

function useCharge(w: World, slot: number): void {
  const h = w.hero;
  if (h.chargesMax[slot] === 0 || w.debug.noCooldown) return;
  h.charges[slot] = h.charges[slot]! - 1;
  if (h.cooldown[slot]! <= 0) startCooldown(w, slot);
}

/** Fills charges and follows changes of the maximum (gear, skill points). More room that comes with clothes is empty: it would refill with every change of them. */
function stepCharges(w: World, dt: number): void {
  const h = w.hero;
  const quick = wears(w, SetId.washings) && h.buffs[BuffId.Aegis]! > 0 ? SETS.washings.pace : 1;
  for (let slot = 0; slot < SLOT_COUNT; slot++) {
    const max = maxCharges(w, slot);
    const before = h.chargesMax[slot]!;
    if (max !== before) {
      const empty = slot === Slot.Potion || slot === Slot.Tactical;
      h.charges[slot] = max > before && !empty ? h.charges[slot]! + max - before : Math.min(h.charges[slot]!, max);
      h.chargesMax[slot] = max;
      if (slot === Slot.Tactical && h.charges[slot]! < max && h.cooldown[slot]! <= 0) startCooldown(w, slot);
    }
    if (h.cooldown[slot]! > 0) h.cooldown[slot] = Math.max(0, h.cooldown[slot]! - dt * (slot === Slot.Guard || slot === Slot.Potion ? 1 : quick));
    // Potions only come back from loot; their cooldown just spaces them out.
    if (slot === Slot.Potion || h.cooldown[slot]! > 0 || h.charges[slot]! >= max) continue;
    h.charges[slot] = h.charges[slot]! + 1;
    if (h.charges[slot]! < max) startCooldown(w, slot);
  }
}

/** Why a skill cannot be used now. A cooldown that ends within `grace` seconds does not count. */
function denial(w: World, slot: number, grace: number): number {
  const h = w.hero;
  if (!(h.skills & (1 << slot))) return Denied.Unlearned;
  if (w.debug.noCooldown) return Denied.No;
  if (h.chargesMax[slot]! > 0 && h.charges[slot] === 0 && h.cooldown[slot]! > grace) return Denied.Cooldown;
  return canPay(w, slot) ? Denied.No : Denied.Resource;
}

/** Fresh hero for a new level: full life and charges, everything else at rest. */
export function resetHero(w: World): void {
  const h = w.hero;
  h.hp = w.stats.maxHp;
  h.barrier = 0;
  h.resource = w.stats.maxResource * HERO.startResource;
  h.answerT = 0;
  h.cooldown.fill(0);
  h.cooldownMax.fill(0);
  h.cordT = 0;
  for (let slot = 0; slot < SLOT_COUNT; slot++) h.charges[slot] = h.chargesMax[slot] = maxCharges(w, slot);
}

/**
 * Another class in the middle of a run. What was spent stays spent: potions, charges, running cooldowns, and the given
 * shares of life and resource. w.stats must be those of the new class.
 */
export function changeClass(w: World, classId: number, life: number, resource: number): void {
  const h = w.hero;
  if (h.y > 0) {
    h.x = h.aimX;
    h.z = h.aimZ;
  }
  if (h.state === HeroState.Attack) leaveAttack(h);
  h.tolls = 0;
  // The combos of the classes differ in length.
  h.combo = h.comboT = h.bufferSlot = 0;
  h.classId = classId;
  h.hp = w.stats.maxHp * clamp01(life);
  h.resource = w.stats.maxResource * clamp01(resource);
  for (let slot = 0; slot < SLOT_COUNT; slot++) {
    const max = maxCharges(w, slot);
    const rested = slot !== Slot.Potion && h.cooldown[slot] === 0;
    h.charges[slot] = rested ? max : Math.min(h.charges[slot]!, max);
    h.chargesMax[slot] = max;
  }
}

// ------------------------------------------------------------------------------------------------------------- intent

/**
 * Uses a skill as soon as the hero is free: now, or within COMBAT.inputBuffer seconds. False (and Ev.SkillDenied) when it
 * is on cooldown or too expensive.
 */
export function requestSkill(w: World, slot: number): boolean {
  const h = w.hero;
  if (h.dead) return false;
  if (slot === Slot.Potion) return drinkPotion(w);
  const reason = denial(w, slot, COMBAT.inputBuffer);
  if (reason !== Denied.No) {
    w.events.push(Ev.SkillDenied, slot, 0, h.x, h.z, 0, 0, reason);
    return false;
  }
  h.bufferSlot = slot + 1;
  h.bufferT = COMBAT.inputBuffer;
  h.walkDue = 0;
  return true;
}

function drinkPotion(w: World): boolean {
  const h = w.hero;
  if (h.charges[Slot.Potion] === 0 || h.cooldown[Slot.Potion]! > 0 || h.hp >= w.stats.maxHp) {
    w.events.push(Ev.SkillDenied, Slot.Potion, 0, h.x, h.z, 0, 0, Denied.Cooldown);
    return false;
  }
  if (!w.debug.noCooldown) h.charges[Slot.Potion] = h.charges[Slot.Potion]! - 1;
  h.cooldown[Slot.Potion] = h.cooldownMax[Slot.Potion] = HERO.potionCooldown;
  h.potionT = HERO.potionTime;
  w.run.potions++;
  w.events.push(Ev.Potion, 0, 0, h.x, h.z, 0, 0, w.stats.maxHp * w.stats.potionHeal);
  return true;
}

/** Turns button edges into orders. */
export function readInput(w: World, input: HeroInput): void {
  const h = w.hero;
  if (h.dead) return;
  // Evade comes last among the skills: pressed together with another one, it wins the buffer.
  for (let slot: number = Slot.Core; slot < SLOT_COUNT; slot++) if (input.pressed & (1 << slot)) requestSkill(w, slot);
  if (w.help.potions && h.hp < w.stats.maxHp * HELP.drinkBelow && h.charges[Slot.Potion]! > 0 && h.cooldown[Slot.Potion]! <= 0) drinkPotion(w);
  if (input.pressed & (1 << Slot.Basic)) pressLeft(w, input);
  else if (!held(input, Slot.Basic) && h.lmb === LmbMode.Walk) h.lmb = LmbMode.None;
  // What one press keeps on outlives whatever took the order away: a walk to a thing, the hero's own death.
  else if (input.stays && inPlace(input) && h.lmb === LmbMode.None) h.lmb = LmbMode.Attack;
  if (h.lmb === LmbMode.Walk) {
    h.walkX = input.aimX;
    h.walkZ = input.aimZ;
    h.walkDue = 1;
  }
  if (input.interact) interact(w);
}

function pressLeft(w: World, input: HeroInput): void {
  const h = w.hero;
  h.targetEnemy = h.targetLoot = h.targetStation = h.targetBell = -1;
  h.targetLid = 0;
  h.walkDue = 0;
  h.lmb = LmbMode.Attack;
  if (inPlace(input)) requestSkill(w, Slot.Basic);
  else if (enemyAlive(w, input.hoverEnemy)) h.targetEnemy = input.hoverEnemy;
  else if (input.hoverLoot >= 0 && w.loot.active[input.hoverLoot]) {
    h.targetLoot = input.hoverLoot;
    h.lmb = LmbMode.Fetch;
  } else if (input.hoverStation >= 0 && input.hoverStation < w.level.stations.length) {
    h.targetStation = input.hoverStation;
    h.lmb = LmbMode.Fetch;
  } else if (canRing(w, input.hoverBell)) {
    h.targetBell = input.hoverBell;
    h.lmb = LmbMode.Fetch;
  } else if (input.hoverLid && canOpenLid(w)) {
    h.targetLid = 1;
    h.lmb = LmbMode.Fetch;
  } else h.lmb = LmbMode.Walk;
  h.repathT = 0;
}

/** Interact key: the closest station in reach, else the closest item, else a globe or a flask that is needed, else a standing bell, else the nailed coffin. */
function interact(w: World): void {
  const h = w.hero;
  const l = w.loot;
  let best = HERO.stationReach * HERO.stationReach;
  const { stations } = w.level;
  for (let i = 0; i < stations.length; i++) {
    // Without lights to set down it is a basin like any other, and what lies beside it can be picked up.
    if (stations[i]!.kind === 'basin' && !basinWaits(w)) continue;
    const d = dist2(h.x, h.z, stations[i]!.x, stations[i]!.z);
    if (d > best) continue;
    best = d;
    h.atStation = i;
  }
  if (h.atStation >= 0) return;
  let drop = -1;
  let isItem = false;
  let falling = false;
  best = HERO.pickupRadius * HERO.pickupRadius;
  for (let i = 0; i < l.cap; i++) {
    if (!l.active[i] || l.hidden[i]) continue;
    const item = l.kind[i] === LootKind.Item;
    const d = dist2(h.x, h.z, l.x[i]!, l.z[i]!);
    if (l.t[i]! < l.arc[i]!) {
      falling ||= item && d < BELL.fallsNear * BELL.fallsNear;
      continue;
    }
    if (d > HERO.pickupRadius * HERO.pickupRadius || (isItem && !item) || (isItem === item && d > best) || !wanted(w, l.kind[i]!)) continue;
    best = d;
    isItem = item;
    drop = i;
  }
  // Whoever taps for a thing that has not come down yet means neither the bell nor the lid.
  if (drop < 0 ? falling : pickup(w, drop)) deafen(w);
  else if (drop < 0) {
    ringNearest(w);
    if (w.time >= w.bells.deafUntil && lidInReach(w)) openLid(w);
    // Neither bells nor coffins stand in the practice yard.
    w.yard.due = w.yard.open;
  }
}

/** True when the hero stands beside the coffin of a contract that may be opened now. */
function lidInReach(w: World): boolean {
  if (!canOpenLid(w)) return false;
  const { x, z } = w.level.contract!;
  return dist2(w.hero.x, w.hero.z, x, z) <= HERO.stationReach * HERO.stationReach;
}

// ------------------------------------------------------------------------------------------------------------- timers

/** Buffs, cooldowns, regeneration and other clocks that do not depend on what the hero is doing. */
export function stepHeroTimers(w: World, dt: number): void {
  const h = w.hero;
  const s = w.stats;
  if (h.flash > 0) h.flash = Math.max(0, h.flash - COMBAT.flashDecay * dt);
  if (h.decoyT > 0) h.decoyT = Math.max(0, h.decoyT - dt);
  if (h.dead) return;
  stepCharges(w, dt);
  if (h.poise > 0) h.poise -= dt;
  if (h.lastRitesCd > 0) h.lastRitesCd -= dt;
  if (h.freeCoreT > 0) h.freeCoreT -= dt;
  if (h.answerT > 0) h.answerT -= dt;
  if (h.cordT > 0) h.cordT = Math.max(0, h.cordT - dt);
  if (h.killStreakT > 0) {
    h.killStreakT -= dt;
    if (h.killStreakT <= 0) h.killStreak = 0;
  }
  if (h.barrierT > 0) {
    h.barrierT -= dt;
    if (h.barrierT <= 0) h.barrier = 0;
  }
  for (let id = 0; id < h.buffs.length; id++) {
    if (h.buffs[id]! <= 0) continue;
    if (h.buffs[id]! > dt) h.buffs[id] = h.buffs[id]! - dt;
    else {
      endBuff(w, id);
      if (id === BuffId.Aegis) wardEnds(w);
    }
  }
  if (h.hp > s.maxHp) h.hp = s.maxHp;
  giveLife(w, s.hpRegen * dt);
  h.resource = Math.min(s.maxResource, h.resource + s.resourceRegen * dt);
  if (h.potionT > 0) {
    giveLife(w, (s.maxHp * s.potionHeal * Math.min(dt, h.potionT)) / HERO.potionTime);
    h.potionT -= dt;
  }
}

/** Burning and poison on the hero. */
function stepAilments(w: World, dt: number): void {
  const h = w.hero;
  if (h.buffs[BuffId.Burning]! <= 0) h.burnDps = 0;
  if (h.buffs[BuffId.Poisoned]! <= 0) h.poisonDps = 0;
  if (h.burnDps + h.poisonDps <= 0) return;
  h.dotT -= dt;
  if (h.dotT > EPS) return;
  h.dotT += HERO.dotTick;
  if (h.burnDps > 0) damageHero(w, h.burnDps * HERO.dotTick, -1, HitFlag.Dot, DamageType.Fire, h.burnBy);
  if (h.poisonDps > 0) damageHero(w, h.poisonDps * HERO.dotTick, -1, HitFlag.Dot, DamageType.Poison, h.poisonBy);
}

// ------------------------------------------------------------------------------------------------------ state machine

/** One combat step of the hero: running action, new orders, movement, animation. */
export function stepHero(w: World, input: HeroInput, dt: number): void {
  const h = w.hero;
  ringTolls(w, dt);
  if (h.dead) {
    h.stateT += dt;
    h.animT = clamp01(h.stateT / HERO.fallTime);
    return;
  }
  if (h.iframes > 0) h.iframes = Math.max(0, h.iframes - dt);
  if (h.repathT > 0) h.repathT -= dt;
  if (h.comboT > 0 && !(h.state === HeroState.Attack && h.slot === Slot.Basic)) {
    h.comboT -= dt;
    if (h.comboT <= 0) h.combo = 0;
  }
  stepAilments(w, dt);
  if (h.dead) return;
  h.crowd = hasPower(w, LegendaryPower.hollowCrown) ? Math.min(LEGENDARY.hollowCrown.max, queryEnemies(w, h.x, h.z, LEGENDARY.hollowCrown.radius, near)) : 0;
  steerStorm(w, input);

  if (h.state === HeroState.Attack) advanceAttack(w, input, dt);
  else if (h.state === HeroState.Evade) advanceEvade(w, dt);
  else if (h.state === HeroState.Stagger) {
    h.stateT += dt;
    if (h.stateT >= h.stateDur - EPS) toIdle(h);
  }
  giveOrders(w, input);
  if (h.bufferSlot > 0) {
    h.bufferT -= dt;
    if (h.bufferT <= EPS) h.bufferSlot = 0;
  }
  if (h.state !== HeroState.Evade && h.y === 0) walk(w, input, dt);
  buildStride(w, dt);
  animate(h, dt);
}

function toIdle(h: HeroSim): void {
  h.state = HeroState.Idle;
  h.stateT = 0;
  h.stateDur = 0;
  h.slot = -1;
  h.fired = 0;
  h.nail = h.leans = -1;
  h.y = 0;
}

/** True when the hero may start `slot` in this step; -1 asks whether walking may interrupt. */
function isFree(h: HeroSim, slot: number): boolean {
  if (h.state === HeroState.Idle || h.state === HeroState.Move) return true;
  if (h.state !== HeroState.Attack) return false;
  const def = skillOf(h, h.slot);
  const step = stepOf(h);
  const recovery = h.stateT - (h.stateDur - step.recover);
  if (slot === Slot.Evade) return def.evadeCancelsWindup || (h.fired > 0 && recovery >= -EPS);
  // The same skill waits for the full swing: that is its cadence.
  return h.fired > 0 && slot !== h.slot && recovery >= def.cancelAt * step.recover - EPS;
}

/** Leaves the running attack. A Basic swing that connected its hit frame moves the combo on, a cancelled one and the Last Nail do not. */
function leaveAttack(h: HeroSim): void {
  if (h.state === HeroState.Attack && h.slot === Slot.Basic && h.fired > 0 && h.nail < 0) {
    h.combo = (h.combo + 1) % skillOf(h, Slot.Basic).steps.length;
    h.comboT = COMBAT.comboReset;
  }
  toIdle(h);
}

function giveOrders(w: World, input: HeroInput): void {
  const h = w.hero;
  if (h.bufferSlot > 0) {
    const slot = h.bufferSlot - 1;
    if (isFree(h, slot) && denial(w, slot, 0) === Denied.No) {
      h.bufferSlot = 0;
      if (slot === Slot.Evade) startEvade(w, input);
      else startAttack(w, slot, input);
      return;
    }
  }
  for (let k = 0; k < HELD_SLOTS.length; k++) {
    const slot = HELD_SLOTS[k]!;
    if (!held(input, slot) || !isFree(h, slot) || denial(w, slot, 0) !== Denied.No) continue;
    startAttack(w, slot, input);
    return;
  }
  const rests = h.lmb === LmbMode.Attack && waits(w, input);
  if (h.lmb === LmbMode.Attack && !rests) pursue(w, input);
  // Walking cuts the tail of an attack, unless more blows are on the way.
  const walks = steering(input) || h.walkDue === 1;
  if (h.state === HeroState.Attack && walks && (rests || h.lmb !== LmbMode.Attack) && h.bufferSlot === 0 && isFree(h, -1)) leaveAttack(h);
}

/** The basic skill strikes from where the hero stands, towards the aim; else the left button also walks. */
const inPlace = (input: HeroInput): boolean => input.stand || !input.clickMove;

/**
 * A basic skill that one press keeps on rests while its blow would meet nobody the player sees: a blow nails the hero to
 * the spot, and whoever holds a button down lets go of it to walk.
 */
function waits(w: World, input: HeroInput): boolean {
  const h = w.hero;
  if (!input.stays || !inPlace(input) || h.targetEnemy >= 0) return false;
  const e = w.enemies;
  const def = skillOf(h, Slot.Basic);
  const ax = input.aimX - h.x;
  const az = input.aimZ - h.z;
  const a = Math.hypot(ax, az);
  const ux = a > 0.05 ? ax / a : Math.sin(h.yaw);
  const uz = a > 0.05 ? az / a : Math.cos(h.yaw);
  const n = queryEnemies(w, h.x, h.z, def.range, near);
  for (let k = 0; k < n; k++) {
    const i = near[k]!;
    const dx = e.x[i]! - h.x;
    const dz = e.z[i]! - h.z;
    const ahead = dx * ux + dz * uz;
    const d = Math.hypot(dx, dz);
    const meets = i === input.hoverEnemy || (def.shape === 'shot'
      ? ahead > 0 && Math.abs(dx * uz - dz * ux) < e.radius[i]! + HERO.besideAim
      : ahead > d * Math.cos((def.arcDeg / 2) * DEG));
    if (meets && d < sightTo(dx, dz, w.view) && lineOfSight(w.nav, h.x, h.z, e.x[i]!, e.z[i]!)) return false;
  }
  return !w.help.aim || leanTo(w, def, input.aimX, input.aimZ, input.stand ? 0 : def.steps[h.combo]!.lunge) < 0;
}

/** Left button on an enemy or in place: walk into range, strike, go on while it is held. */
function pursue(w: World, input: HeroInput): void {
  const h = w.hero;
  const e = w.enemies;
  const pressed = held(input, Slot.Basic);
  if (steering(input) && h.targetEnemy >= 0) h.targetEnemy = -1;
  if (h.targetEnemy >= 0 && !enemyAlive(w, h.targetEnemy)) h.targetEnemy = -1;
  if (h.targetEnemy < 0) {
    if (!pressed) {
      h.lmb = LmbMode.None;
      return;
    }
    if (!inPlace(input) && !steering(input)) {
      h.targetEnemy = nextVictim(w, input);
      // Nobody left: the held button leads the hero again. One that is not held leads nowhere.
      if (h.targetEnemy < 0) {
        h.lmb = input.stays ? LmbMode.None : LmbMode.Walk;
        return;
      }
    }
  }
  if (!isFree(h, Slot.Basic)) return;
  const i = h.targetEnemy;
  if (i >= 0 && !(input.stand && pressed)) {
    const reach = engageReach(h, e.radius[i]!);
    if (dist2(h.x, h.z, e.x[i]!, e.z[i]!) > reach * reach || !lineOfSight(w.nav, h.x, h.z, e.x[i]!, e.z[i]!)) return;
  }
  startAttack(w, Slot.Basic, input);
}

/** How close the hero goes to a body of this radius before he strikes it. */
function engageReach(h: HeroSim, radius: number): number {
  const def = skillOf(h, Slot.Basic);
  return def.range * (def.shape === 'shot' ? HERO.engage.shot : HERO.engage.arc) + radius;
}

/** Whom the next basic attack would end: the clicked victim and nobody else, or without one the closest to the line of the aim. */
function nailVictim(w: World, input: HeroInput): number {
  const h = w.hero;
  const e = w.enemies;
  const inReach = (i: number): boolean => {
    const reach = engageReach(h, e.radius[i]!) + NAIL_STEP_IN;
    return dist2(h.x, h.z, e.x[i]!, e.z[i]!) <= reach * reach && lineOfSight(w.nav, h.x, h.z, e.x[i]!, e.z[i]!);
  };
  if (enemyAlive(w, h.targetEnemy)) return nailReady(w, h.targetEnemy) && inReach(h.targetEnemy) ? h.targetEnemy : -1;
  const ax = input.aimX - h.x;
  const az = input.aimZ - h.z;
  const a = Math.hypot(ax, az);
  const ux = a > 0.05 ? ax / a : Math.sin(h.yaw);
  const uz = a > 0.05 ? az / a : Math.cos(h.yaw);
  const n = queryEnemies(w, h.x, h.z, engageReach(h, 0) + NAIL_STEP_IN, near);
  let best = -1;
  let bestCos = Math.cos(NAIL.cone * DEG);
  for (let k = 0; k < n; k++) {
    const i = near[k]!;
    if (!nailReady(w, i)) continue;
    const dx = e.x[i]! - h.x;
    const dz = e.z[i]! - h.z;
    const cos = (dx * ux + dz * uz) / Math.max(0.05, Math.hypot(dx, dz));
    if (cos < bestCos || !inReach(i)) continue;
    bestCos = cos;
    best = i;
  }
  return best;
}
/** The enemy under the cursor, else the one closest to the cursor within easy reach. */
function nextVictim(w: World, input: HeroInput): number {
  if (enemyAlive(w, input.hoverEnemy)) return input.hoverEnemy;
  const h = w.hero;
  const e = w.enemies;
  const n = queryEnemies(w, h.x, h.z, skillOf(h, Slot.Basic).range + HERO.chainReach, near);
  let best = -1;
  let bestD = Infinity;
  for (let k = 0; k < n; k++) {
    const i = near[k]!;
    const d = dist2(input.aimX, input.aimZ, e.x[i]!, e.z[i]!);
    if (d >= bestD || !lineOfSight(w.nav, h.x, h.z, e.x[i]!, e.z[i]!)) continue;
    bestD = d;
    best = i;
  }
  return best;
}

// ------------------------------------------------------------------------------------------------------------ attacks

function startAttack(w: World, slot: number, input: HeroInput): void {
  const h = w.hero;
  const def = skillOf(h, slot);
  leaveAttack(h);
  h.state = HeroState.Attack;
  h.slot = slot;
  if (slot === Slot.Basic) h.nail = nailVictim(w, input);
  const nails = h.nail >= 0;
  const step = stepOf(h);
  h.stateDur = step.windup + step.active + step.recover;
  if (def.moveWhile === 0) h.pathLen = 0;
  aim(w, input, step.lunge);
  h.dirX = h.aimX - h.x;
  h.dirZ = h.aimZ - h.z;
  const d = Math.hypot(h.dirX, h.dirZ);
  h.dirX = d > 0.05 ? h.dirX / d : Math.sin(h.yaw);
  h.dirZ = d > 0.05 ? h.dirZ / d : Math.cos(h.yaw);
  if (nails) h.iframes = Math.max(h.iframes, (step.windup + step.active) / attackSpeed(w) + NAIL.grace);
  w.events.push(Ev.SkillCast, slot, nails ? NAIL.step : slot === Slot.Basic ? h.combo : 0, h.x, h.z, h.dirX, h.dirZ, step.windup / attackSpeed(w));
}

/** Aim point: the victim of the Last Nail, the clicked victim for Basic, else the enemy under the cursor, else the cursor, or who stands near it when the player wants that help. `lunge`: metres he still goes forward. */
function aim(w: World, input: HeroInput, lunge: number): void {
  const h = w.hero;
  const def = skillOf(h, h.slot);
  const aimed = def.shape === 'shot' || def.shape === 'arc';
  let i = -1;
  if (h.nail >= 0) i = enemyAlive(w, h.nail) ? h.nail : -1;
  else if (h.slot === Slot.Basic && enemyAlive(w, h.targetEnemy)) i = h.targetEnemy;
  else if (aimed && enemyAlive(w, input.hoverEnemy)) i = input.hoverEnemy;
  else if (aimed && w.help.aim) {
    const ahead = input.stand ? 0 : lunge;
    // Whoever he has begun to turn to remains the one, or the blow would waver between two and meet neither.
    if (!enemyAlive(w, h.leans)) h.leans = aimsAtBreakable(w, def, input.aimX, input.aimZ, ahead) ? -1 : leanTo(w, def, input.aimX, input.aimZ, ahead);
    i = h.leans;
  }
  h.aimX = i >= 0 ? w.enemies.x[i]! : input.aimX;
  h.aimZ = i >= 0 ? w.enemies.z[i]! : input.aimZ;
}

function advanceAttack(w: World, input: HeroInput, dt: number): void {
  const h = w.hero;
  const def = skillOf(h, h.slot);
  const step = stepOf(h);
  const go = dt * attackSpeed(w);
  h.stateT += go;
  if (h.slot === Slot.Ultimate && h.classId === ClassId.Penitent) leap(w, def, step, go, dt);
  if (h.fired === 0) {
    if (def.steer) {
      aim(w, input, step.lunge * (1 - (h.stateT - go) / step.windup));
      if (dist2(h.x, h.z, h.aimX, h.aimZ) > 0.0025) h.yaw = turnTowards(h.yaw, yawOf(h.aimX - h.x, h.aimZ - h.z), HERO.attackTurnRate * dt);
    }
    if (step.lunge > 0 && !input.stand) lunge(w, (step.lunge * go) / step.windup);
    if (h.stateT >= step.windup - EPS) {
      h.fired = 1;
      release(w, input, def, step);
    }
  }
  if (h.stateT >= h.stateDur - EPS) leaveAttack(h);
}

/** Steps forward but not into anybody: stops when the bodies almost touch. */
function lunge(w: World, distance: number): void {
  const h = w.hero;
  const e = w.enemies;
  const ux = Math.sin(h.yaw);
  const uz = Math.cos(h.yaw);
  const n = queryEnemies(w, h.x, h.z, h.radius + HERO.contactGap + distance, near);
  for (let k = 0; k < n; k++) {
    const i = near[k]!;
    const dx = e.x[i]! - h.x;
    const dz = e.z[i]! - h.z;
    const along = dx * ux + dz * uz;
    const side = dx * uz - dz * ux;
    const contact = h.radius + e.radius[i]! + HERO.contactGap;
    if (along <= 0 || Math.abs(side) >= contact) continue;
    distance = Math.min(distance, Math.max(0, along - Math.sqrt(contact * contact - side * side)));
  }
  if (distance <= 0) return;
  moveCircle(w.nav, h.x, h.z, ux * distance, uz * distance, h.radius, at);
  h.x = at.x;
  h.z = at.z;
}

/** The hit frame: pays, starts the cooldown and lets the skill go. Cancelled before this, a skill costs nothing. */
function release(w: World, input: HeroInput, def: SkillDef, step: SkillStep): void {
  const h = w.hero;
  const slot = h.slot;
  if (!w.debug.noCooldown) {
    // A blow on the way to the hit frame may have taken the life that was to be burned: then the resource alone pays.
    h.hp -= Math.max(0, lifePrice(w, slot));
    h.resource = Math.max(0, h.resource - skillCost(w, slot));
  }
  if (slot === Slot.Core) {
    bellHearsCore(w);
    drawCord(w);
  }
  useCharge(w, slot);
  if (def.steer) {
    h.dirX = Math.sin(h.yaw);
    h.dirZ = Math.cos(h.yaw);
  }
  // The Last Nail needs no more force: the answer waits for the next blow.
  if (h.answerT > 0 && h.nail < 0 && (slot === Slot.Basic || slot === Slot.Core)) {
    h.answerT = 0;
    h.answerCast = w.tick;
    w.events.push(Ev.Answer, slot, 1, h.x, h.z, h.dirX, h.dirZ);
  }
  if (h.nail >= 0) driveNail(w, def, step);
  else if (h.classId === ClassId.Penitent) {
    if (slot === Slot.Basic) penance(w, def, step);
    else if (slot === Slot.Core) cinderCleave(w, def, step);
    else if (slot === Slot.Tactical) gallowsChains(w, def, step);
    else if (slot === Slot.Ultimate) requiemBegins(w, def);
  } else if (slot === Slot.Basic) rimeShards(w, def, step);
  else if (slot === Slot.Core) hollowStar(w, def, step);
  else if (slot === Slot.Tactical) wintersGrasp(w, def, step);
  else if (slot === Slot.Ultimate) starlessWinter(w, def, step);
  if (slot === Slot.Guard) raiseWard(w, def, step);
  else if (slot === Slot.Swap) swapStance(w, def, step);
  // A single click is answered with a single blow.
  if (slot === Slot.Basic && h.lmb === LmbMode.Attack && !held(input, Slot.Basic)) {
    h.lmb = LmbMode.None;
    h.targetEnemy = -1;
  }
}

/** The Last Measure: whoever stands between the hero and the nail of his evade is on the cord. */
function drawCord(w: World): void {
  const h = w.hero;
  if (h.cordT <= 0) return;
  h.cordT = 0;
  const cord = LEGENDARY.lastMeasure;
  const dx = h.x - h.nailX;
  const dz = h.z - h.nailZ;
  const long = Math.hypot(dx, dz);
  // Too far away or behind a wall the cord has come off: nothing may be cut through stone.
  if (long < cord.half || long > cord.reach || !lineOfSight(w.nav, h.nailX, h.nailZ, h.x, h.z)) return;
  const s = hazardSpec(HazardKind.Cord, HazardShape.Rect, 0, h.nailX, h.nailZ, long);
  s.yaw = yawOf(dx, dz);
  s.r2 = cord.half;
  s.windup = cord.delay;
  s.damage = typedRoll(w, DamageType.Physical) * cord.coef;
  s.dtype = DamageType.Physical;
  s.knock = cord.knock;
  s.status = Status.Stun;
  s.statusTime = cord.hold;
  s.by = powerSource(LegendaryPower.lastMeasure);
  spawnHazard(w, s);
}

const impactEvent = (w: World, variant: number, x: number, z: number, r: number, hits: number): void => {
  const h = w.hero;
  w.events.push(Ev.SkillImpact, h.slot, variant, x, z, h.dirX, h.dirZ, r, hits);
};

/** The Last Nail lands: its victim ends, whoever stands beside him takes a plain heavy hit. A victim who died or fled on the way leaves only that. */
function driveNail(w: World, def: SkillDef, step: SkillStep): void {
  const h = w.hero;
  const e = w.enemies;
  const i = h.nail;
  const reach = engageReach(h, e.radius[i]!) + NAIL.slack;
  const met = enemyAlive(w, i) && dist2(h.x, h.z, e.x[i]!, e.z[i]!) <= reach * reach;
  const x = met ? e.x[i]! : h.aimX;
  const z = met ? e.z[i]! : h.aimZ;
  const b = setBlow(Slot.Basic, step.coef, def.dtype, LEVEL_OF[step.weight], step.knock);
  swingMask.fill(0);
  let hits = 0;
  if (met) {
    swingMask[i >> 5] = 1 << (i & 31);
    b.ends = true;
    strikeEnemy(w, i, b, h.dirX, h.dirZ);
    b.ends = false;
    hits = 1;
    giveLife(w, w.stats.maxHp * NAIL.heal);
    if (wears(w, SetId.nails)) for (let slot = 0; slot < SLOT_COUNT; slot++) if (slot !== Slot.Potion) refill(h, slot, h.chargesMax[slot]!);
  }
  hits += strikeCircle(w, x, z, NAIL.radius, b, swingMask);
  impactEvent(w, NAIL.step, x, z, NAIL.radius, hits);
  if (hits === 0) return;
  gainResource(w, def.gain * NAIL.gain);
  feedback(w, LEVEL_OF[step.weight], x, z, step.shake);
  swingConnects(w, Slot.Basic, x, z);
}

/** The last blow of the basic combo with The Ringer's Toll. */
const tolls = (w: World, last: boolean): boolean => last && wears(w, SetId.toll);

// ---------------------------------------------------------------------------------------------------- Penitent skills

function penance(w: World, def: SkillDef, step: SkillStep): void {
  const h = w.hero;
  const last = h.combo === def.steps.length - 1;
  const range = last ? def.p.lastRange! : def.range;
  const half = ((last ? def.p.lastArc! : def.arcDeg) / 2) * DEG;
  const weight = tolls(w, last) ? 'heavy' : step.weight;
  const b = setBlow(Slot.Basic, step.coef * (tolls(w, last) ? 1 + SETS.toll.bonus : 1), def.dtype, LEVEL_OF[weight], step.knock);
  if (hasMod(w, Slot.Basic, SkillMod.bleedEdge)) {
    b.status = Status.Bleed;
    b.time = MODS.bleedEdge.seconds;
    b.power = (typedWeapon(w, DamageType.Bleed) * MODS.bleedEdge.coef) / MODS.bleedEdge.seconds;
    b.tears = last;
  }
  const hits = strikeWedge(w, h.x, h.z, h.yaw, range, half, b);
  breakInWedge(w, h.x, h.z, h.yaw, range, half);
  impactEvent(w, h.combo, h.x, h.z, range, hits);
  if (hits > 0) {
    gainResource(w, last ? def.p.lastGain! : def.gain);
    feedback(w, LEVEL_OF[weight], h.x + h.dirX * range * 0.6, h.z + h.dirZ * range * 0.6, step.shake);
    swingConnects(w, Slot.Basic, h.x + h.dirX * range * 0.6, h.z + h.dirZ * range * 0.6);
  }
  if (last && hasMod(w, Slot.Basic, SkillMod.thirdHitWave)) {
    const wave = MODS.thirdHitWave;
    const s = projectileSpec(ProjectileKind.HolyLance, 0, h.x, h.z, h.dirX, h.dirZ, wave.speed, wave.halfWidth, wave.coef);
    s.slot = Slot.Basic;
    s.dtype = DamageType.Holy;
    s.life = wave.length / wave.speed;
    s.pierce = PIERCE_ALL;
    spawnProjectile(w, s);
  }
}

/** The blade hits at once, then its fire runs out to the full range; nobody is hit by both. */
function cinderCleave(w: World, def: SkillDef, step: SkillStep): void {
  const h = w.hero;
  const half = (def.arcDeg / 2) * DEG;
  const blade = def.radius * areaScale(w);
  const reach = def.range * areaScale(w);
  const burn = typedWeapon(w, DamageType.Fire) * def.p.burnCoef!;
  const b = setBlow(Slot.Core, step.coef, def.dtype, LEVEL_OF[step.weight], step.knock);
  b.status = Status.Burn;
  b.time = def.p.burnSeconds!;
  b.power = burn;
  swingMask.fill(0);
  const hits = strikeWedge(w, h.x, h.z, h.yaw, blade, half, b, swingMask);
  impactEvent(w, 0, h.x, h.z, blade, hits);
  if (hits > 0) {
    feedback(w, LEVEL_OF[step.weight], h.x + h.dirX * blade * 0.6, h.z + h.dirZ * blade * 0.6, step.shake);
    swingConnects(w, Slot.Core, h.x + h.dirX * blade * 0.6, h.z + h.dirZ * blade * 0.6);
  }
  const first = fireWave(w, def, step, 1, 0, blade, reach, half, burn, hits > 0 ? 0 : LEVEL_OF[step.weight]);
  if (first >= 0) w.hazards.hits.set(swingMask, first * HIT_WORDS);
  if (hasMod(w, Slot.Core, SkillMod.twinWave)) fireWave(w, def, step, MODS.twinWave.coef, MODS.twinWave.delay, blade, reach, half, burn, 1);
  if (hasMod(w, Slot.Core, SkillMod.emberground)) {
    const ember = MODS.emberground;
    const s = hazardSpec(HazardKind.FirePatch, HazardShape.Cone, 0, h.x, h.z, reach);
    s.yaw = h.yaw;
    s.r2 = half;
    s.windup = def.p.waveTime!;
    s.dur = ember.seconds;
    s.tickEvery = ember.tick;
    s.damage = ember.coef;
    s.dtype = def.dtype;
    s.slot = Slot.Core;
    spawnHazard(w, s);
  }
}

function fireWave(w: World, def: SkillDef, step: SkillStep, share: number, delay: number, from: number, to: number, half: number, burn: number, weight: number): number {
  const h = w.hero;
  const s = hazardSpec(HazardKind.FirePatch, HazardShape.Cone, 0, h.x, h.z, from);
  s.yaw = h.yaw;
  s.r2 = half;
  s.windup = delay;
  s.dur = def.p.waveTime!;
  s.grow = (to - from) / def.p.waveTime!;
  s.damage = step.coef * share;
  s.dtype = def.dtype;
  s.slot = Slot.Core;
  s.knock = step.knock * share;
  s.weight = weight;
  s.status = Status.Burn;
  s.statusTime = def.p.burnSeconds!;
  s.statusPower = burn;
  return spawnHazard(w, s);
}

/** The cursor, but no farther than the skill reaches and never behind a wall. Result in `at`. */
function groundTarget(w: World, range: number): void {
  const h = w.hero;
  const dx = h.aimX - h.x;
  const dz = h.aimZ - h.z;
  const d = Math.hypot(dx, dz);
  let far = Math.min(d, range);
  while (far > 0 && !lineOfSight(w.nav, h.x, h.z, h.x + (dx / d) * far, h.z + (dz / d) * far)) far -= SIGHT_STEP;
  at.x = far > 0 ? h.x + (dx / d) * far : h.x;
  at.z = far > 0 ? h.z + (dz / d) * far : h.z;
}
const SIGHT_STEP = 0.4;

/** Chains burst from the ground, stun, and drag everyone to one place. */
function gallowsChains(w: World, def: SkillDef, step: SkillStep): void {
  const h = w.hero;
  const drag = hasMod(w, Slot.Tactical, SkillMod.drag);
  const r = def.radius * areaScale(w) * (1 + (hasMod(w, Slot.Tactical, SkillMod.widerNoose) ? MODS.widerNoose.radius : 0));
  groundTarget(w, def.range);
  const x = at.x;
  const z = at.z;
  // They seize their victims one by one and leave no field, so nothing else tells the floor of them.
  waxHears(w, x, z, 0, r, Math.PI, def.dtype, false);
  const n = catchAround(w, x, z, r);
  const total = hasPower(w, LegendaryPower.shackledSaint) ? catchMore(w, x, z, n) : n;
  const gatherX = drag ? h.x + h.dirX * def.p.feet! : x;
  const gatherZ = drag ? h.z + h.dirZ * def.p.feet! : z;
  const pull = drag ? MODS.drag.pull : def.p.pull!;
  for (let k = 0; k < total; k++) {
    const i = caught[k]!;
    bind(w, i, x, z, k < n, def, step, Status.Stun, def.p.stun! + (drag ? MODS.drag.stun : 0));
    applyStatus(w, i, Status.Vulnerable, def.p.vulnerable! + (drag ? MODS.drag.vulnerable : 0), 0);
    haul(w, i, gatherX, gatherZ, pull, def.p.stop!);
  }
  if (hasMod(w, Slot.Tactical, SkillMod.echo)) {
    const s = hazardSpec(HazardKind.HeroPillar, HazardShape.Circle, 0, x, z, r);
    s.windup = MODS.echo.delay;
    s.damage = step.coef * MODS.echo.coef;
    s.dtype = def.dtype;
    s.slot = Slot.Tactical;
    s.weight = LEVEL_OF.medium;
    s.status = Status.Vulnerable;
    s.statusTime = def.p.vulnerable!;
    spawnHazard(w, s);
  }
  settleGround(w, def, step, x, z, r, total);
}

/** Lists the enemies in a circle and in sight of its centre in `caught`. */
function catchAround(w: World, x: number, z: number, r: number): number {
  const found = queryEnemies(w, x, z, r, near);
  let n = 0;
  for (let k = 0; k < found; k++) if (lineOfSight(w.nav, x, z, w.enemies.x[near[k]!]!, w.enemies.z[near[k]!]!)) caught[n++] = near[k]!;
  return n;
}

/** Shackled Saint: adds the closest enemies the skill itself missed. Returns the new length of `caught`. */
function catchMore(w: World, x: number, z: number, n: number): number {
  const { targets, radius } = LEGENDARY.shackledSaint;
  const e = w.enemies;
  const found = queryEnemies(w, x, z, radius, near);
  const limit = Math.min(n + targets, caught.length);
  while (n < limit) {
    let best = -1;
    let bestD = Infinity;
    for (let k = 0; k < found; k++) {
      const i = near[k]!;
      const d = dist2(x, z, e.x[i]!, e.z[i]!);
      if (d >= bestD || isCaught(i, n) || !lineOfSight(w.nav, x, z, e.x[i]!, e.z[i]!)) continue;
      best = i;
      bestD = d;
    }
    if (best < 0) break;
    caught[n++] = best;
  }
  return n;
}

function isCaught(i: number, n: number): boolean {
  for (let k = 0; k < n; k++) if (caught[k] === i) return true;
  return false;
}

/** Strikes one enemy that was seized: `reached` by the skill itself, or by the Shackled Saint. */
function bind(w: World, i: number, x: number, z: number, reached: boolean, def: SkillDef, step: SkillStep, status: number, seconds: number): void {
  const b = setBlow(Slot.Tactical, reached ? step.coef : LEGENDARY.shackledSaint.coef, def.dtype, LEVEL_OF[step.weight], step.knock);
  if (!reached) b.source = powerSource(LegendaryPower.shackledSaint);
  b.status = status;
  b.time = seconds;
  const dx = w.enemies.x[i]! - x;
  const dz = w.enemies.z[i]! - z;
  const d = Math.hypot(dx, dz);
  strikeEnemy(w, i, b, d > 1e-4 ? dx / d : 0, d > 1e-4 ? dz / d : 1);
}

/** Gives an enemy the push that carries it `share` of the way to a point: the push decays, so v = distance * decay. */
function haul(w: World, i: number, x: number, z: number, share: number, stop: number): void {
  const e = w.enemies;
  if (e.life[i] !== Life.Alive) return;
  const dx = x - e.x[i]!;
  const dz = z - e.z[i]!;
  const d = Math.hypot(dx, dz);
  const taken = pushTaken(w, i);
  if (d <= stop || taken <= 0) return;
  const v = ((d - stop) * share * COMBAT.knockDecay * taken) / d;
  e.kx[i] = dx * v;
  e.kz[i] = dz * v;
  e.status[i] = e.status[i]! | Status.Pulled;
}

/** What both ground skills do after their hits: event, resource, feedback, broken urns. */
function settleGround(w: World, def: SkillDef, step: SkillStep, x: number, z: number, r: number, hits: number): void {
  impactEvent(w, 0, x, z, r, hits);
  breakInWedge(w, x, z, 0, r, Math.PI);
  if (hits === 0) return;
  gainResource(w, def.gain);
  feedback(w, LEVEL_OF[step.weight], x, z, step.shake);
}

/** Height of the hero over the ground, `seconds` of skill time (HeroSim.stateT) after he began Requiem: up, over the crowd, down. */
export function leapHeight(seconds: number): number {
  const { liftOff, top, dive, height } = LEAP;
  const impact = SKILLS[ClassId.Penitent]![Slot.Ultimate]!.steps[0]!.windup;
  if (seconds <= liftOff || seconds >= impact) return 0;
  const share = seconds < top ? (top - seconds) / (top - liftOff) : seconds > dive ? (seconds - dive) / (impact - dive) : 0;
  return height * (1 - share * share);
}

/** Requiem until it comes down: the hero crouches, takes off and travels to where he aimed. Only his body is in the air, (x, z) stays its place on the ground. */
function leap(w: World, def: SkillDef, step: SkillStep, go: number, dt: number): void {
  const h = w.hero;
  if (h.fired > 0) return;
  h.yaw = turnTowards(h.yaw, yawOf(h.dirX, h.dirZ), HERO.attackTurnRate * dt);
  if (h.stateT < LEAP.liftOff) return;
  if (h.stateT - go < LEAP.liftOff) {
    landingSpot(w, def.range);
    h.aimX = at.x;
    h.aimZ = at.z;
    h.leapX = h.x;
    h.leapZ = h.z;
    h.vx = h.vz = h.kx = h.kz = 0;
    // Nothing on the ground reaches him until he is back on it.
    h.iframes = Math.max(h.iframes, (step.windup - h.stateT) / attackSpeed(w));
  }
  const share = clamp01((h.stateT - LEAP.liftOff) / (step.windup - LEAP.liftOff));
  h.x = lerp(h.leapX, h.aimX, share);
  h.z = lerp(h.leapZ, h.aimZ, share);
  h.y = leapHeight(h.stateT);
}

/**
 * Where a leap towards the aim comes down, into `at`: at most `range` away and on ground the hero can walk to. He clears
 * whatever he can see over, but no wall, gate or raised wall, and he does not land inside a heavy body.
 */
function landingSpot(w: World, range: number): void {
  const h = w.hero;
  const { nav } = w;
  const d = Math.hypot(h.aimX - h.x, h.aimZ - h.z);
  const ux = d > 1e-4 ? (h.aimX - h.x) / d : 0;
  const uz = d > 1e-4 ? (h.aimZ - h.z) / d : 0;
  // Urns and crates do not count: the impact breaks them.
  const level = castCircle(nav, h.x, h.z, ux, uz, Math.min(d, range), h.radius, true);
  let far = level;
  for (let r = Math.min(d, range); r > level + SIGHT_STEP; r -= SIGHT_STEP) {
    const x = h.x + ux * r;
    const z = h.z + uz * r;
    if (!isOpen(nav, x, z, h.radius) || !lineOfSight(nav, h.x, h.z, x, z)) continue;
    const end = (findPath(nav, h.x, h.z, x, z, route) - 1) * 2;
    if (end >= 0 && dist2(route[end]!, route[end + 1]!, x, z) < 1e-4) far = r;
    break;
  }
  const clear = shortOfHeavies(w, ux, uz, far);
  if (clear < far) far = Math.min(clear, level);
  at.x = h.x + ux * far;
  at.z = h.z + uz * far;
}

/** Shortens a way that would end inside a heavy body, so that it ends in front of it. */
function shortOfHeavies(w: World, ux: number, uz: number, far: number): number {
  const h = w.hero;
  const e = w.enemies;
  const n = queryEnemies(w, h.x + ux * far, h.z + uz * far, h.radius + HERO.contactGap, near);
  let clear = far;
  for (let k = 0; k < n; k++) {
    const i = near[k]!;
    if (ENEMIES[e.type[i]!]!.mass < AI.heavyMass) continue;
    const along = (e.x[i]! - h.x) * ux + (e.z[i]! - h.z) * uz;
    const side = (e.x[i]! - h.x) * uz - (e.z[i]! - h.z) * ux;
    const contact = h.radius + e.radius[i]! + HERO.contactGap;
    clear = Math.min(clear, Math.max(0, along - Math.sqrt(Math.max(0, contact * contact - side * side))));
  }
  return clear;
}

function requiemBegins(w: World, def: SkillDef): void {
  const h = w.hero;
  h.verseCut = 0;
  h.tolls = 0;
  h.tollT = 0;
  h.tollX = h.x;
  h.tollZ = h.z;
  grantBuff(w, BuffId.Requiem, def.p.empower!);
  if (hasMod(w, Slot.Ultimate, SkillMod.sanctuary)) {
    const holy = MODS.sanctuary;
    const s = hazardSpec(HazardKind.HeroSanctuary, HazardShape.Circle, 0, h.x, h.z, holy.radius * areaScale(w));
    s.dur = holy.seconds;
    s.tickEvery = holy.tick;
    s.dtype = def.dtype;
    s.slot = Slot.Ultimate;
    spawnHazard(w, s);
  }
  toll(w, def, 0);
  // He may stand where an urn was a moment ago.
  syncBreakables(w);
}

/** The later tolls ring by themselves where Requiem came down, whatever the hero does meanwhile. */
function ringTolls(w: World, dt: number): void {
  const h = w.hero;
  if (h.tolls === 0) return;
  const def = skillOf(h, Slot.Ultimate);
  h.tollT += dt;
  const { tolls } = h;
  if (h.tollT >= (tolls === 1 ? def.p.pulse1! : tolls === 2 ? def.p.pulse2! : MODS.fourthPulse.delay) - EPS) toll(w, def, tolls);
}

/** Toll k of Requiem, counted from 0. */
function toll(w: World, def: SkillDef, k: number): void {
  const h = w.hero;
  const step = def.steps[0]!;
  const last = k >= def.p.pulses! - (hasMod(w, Slot.Ultimate, SkillMod.fourthPulse) ? 0 : 1);
  const extra = k >= def.p.pulses!;
  const r = (k === 0 ? def.p.r0! : k === 1 ? def.p.r1! : k === 2 ? def.p.r2! : MODS.fourthPulse.radius) * areaScale(w);
  const b = setBlow(Slot.Ultimate, extra ? MODS.fourthPulse.coef : step.coef, def.dtype, LEVEL_OF[step.weight], step.knock);
  b.status = Status.Vulnerable;
  b.time = def.p.vulnerable!;
  if (last && hasMod(w, Slot.Ultimate, SkillMod.finalVerse)) b.versusWeak = MODS.finalVerse.bonus;
  const hits = strikeCircle(w, h.tollX, h.tollZ, r, b);
  breakInWedge(w, h.tollX, h.tollZ, 0, r, Math.PI);
  w.events.push(Ev.SkillImpact, Slot.Ultimate, k, h.tollX, h.tollZ, h.dirX, h.dirZ, r, hits);
  if (hits > 0) feedback(w, LEVEL_OF[step.weight], h.tollX, h.tollZ, step.shake);
  h.tolls = last ? 0 : k + 1;
}

// -------------------------------------------------------------------------------------------------- Rimebinder skills

function rimeShards(w: World, def: SkillDef, step: SkillStep): void {
  const h = w.hero;
  const last = h.combo === def.steps.length - 1;
  const shots = shardsOf(w, def, last);
  const fan = fanOf(w, def);
  const coef = step.coef * (hasMod(w, Slot.Basic, SkillMod.splitShards) ? MODS.splitShards.share : 1) * (tolls(w, last) ? 1 + SETS.toll.bonus : 1);
  for (let k = 0; k < shots; k++) {
    const yaw = h.yaw + (k - (shots - 1) / 2) * fan;
    const s = projectileSpec(def.p.projectile!, 0, h.x, h.z, Math.sin(yaw), Math.cos(yaw), def.p.speed!, def.radius, coef);
    s.slot = Slot.Basic;
    s.dtype = def.dtype;
    s.life = def.range / def.p.speed!;
    s.pierce = hasMod(w, Slot.Basic, SkillMod.pierce) ? MODS.pierce.targets : 0;
    s.gain = def.gain / shots;
    s.knock = step.knock;
    // One swing, one shake: only the middle shard carries the weight.
    s.weight = k === shots >> 1 ? LEVEL_OF[tolls(w, last) ? 'heavy' : step.weight] : 0;
    spawnProjectile(w, s);
  }
}

function hollowStar(w: World, def: SkillDef, step: SkillStep): void {
  castStar(w, def, step, 1, 0);
  if (hasMod(w, Slot.Core, SkillMod.twinStar)) castStar(w, def, step, MODS.twinStar.coef, MODS.twinStar.spreadDeg * DEG);
}

function castStar(w: World, def: SkillDef, step: SkillStep, share: number, turn: number): void {
  const h = w.hero;
  const yaw = h.yaw + turn;
  const s = projectileSpec(def.p.projectile!, 0, h.x, h.z, Math.sin(yaw), Math.cos(yaw), def.p.speed!, def.radius * areaScale(w), step.coef * share);
  s.slot = Slot.Core;
  s.dtype = def.dtype;
  s.life = starFlight(def, Math.hypot(h.aimX - h.x, h.aimZ - h.z)) / def.p.speed!;
  s.pierce = PIERCE_ALL;
  s.tickEvery = def.p.tick!;
  s.knock = step.knock;
  spawnProjectile(w, s);
}

/** Everyone in the circle freezes solid, and the ground stays cold. */
function wintersGrasp(w: World, def: SkillDef, step: SkillStep): void {
  const r = def.radius * areaScale(w) * (1 + (hasMod(w, Slot.Tactical, SkillMod.widerGrasp) ? MODS.widerGrasp.radius : 0));
  groundTarget(w, def.range);
  const x = at.x;
  const z = at.z;
  const n = catchAround(w, x, z, r);
  const total = hasPower(w, LegendaryPower.shackledSaint) ? catchMore(w, x, z, n) : n;
  for (let k = 0; k < total; k++) {
    const i = caught[k]!;
    bind(w, i, x, z, k < n, def, step, Status.Frozen, def.p.freeze!);
    applyStatus(w, i, Status.Vulnerable, def.p.vulnerable!, 0);
  }
  let s = hazardSpec(HazardKind.HeroFrostField, HazardShape.Circle, 0, x, z, r);
  s.dur = def.p.field!;
  s.tickEvery = def.p.fieldTick!;
  s.dtype = def.dtype;
  s.slot = Slot.Tactical;
  s.status = Status.Chill;
  s.statusTime = def.p.fieldChill!;
  s.statusPower = FROST.field;
  spawnHazard(w, s);
  if (hasMod(w, Slot.Tactical, SkillMod.secondFrost)) {
    s = hazardSpec(HazardKind.HeroPillar, HazardShape.Circle, 0, x, z, r);
    s.windup = MODS.secondFrost.delay;
    s.damage = step.coef * MODS.secondFrost.coef;
    s.dtype = def.dtype;
    s.slot = Slot.Tactical;
    s.weight = LEVEL_OF.medium;
    s.status = Status.Frozen;
    s.statusTime = MODS.secondFrost.freeze;
    spawnHazard(w, s);
  }
  settleGround(w, def, step, x, z, r, total);
}

function starlessWinter(w: World, def: SkillDef, step: SkillStep): void {
  groundTarget(w, def.range);
  const r = def.radius * areaScale(w);
  const s = hazardSpec(HazardKind.HeroFrostField, HazardShape.Circle, 0, at.x, at.z, r);
  s.dur = def.p.duration! + (hasMod(w, Slot.Ultimate, SkillMod.longWinter) ? MODS.longWinter.seconds : 0);
  s.tickEvery = def.p.tick!;
  s.damage = step.coef;
  s.dtype = def.dtype;
  s.slot = Slot.Ultimate;
  s.status = Status.Chill;
  s.statusTime = def.p.chill!;
  s.statusPower = hasMod(w, Slot.Ultimate, SkillMod.blackIce) ? FROST.blackIce : FROST.storm;
  grantBuff(w, BuffId.Requiem, def.p.empower!);
  impactEvent(w, 0, at.x, at.z, r, 0);
  spawnHazard(w, s);
}

/** Starless Winter drifts after the cursor. */
function steerStorm(w: World, input: HeroInput): void {
  const z = w.hazards;
  if (z.used === 0 || w.hero.classId !== ClassId.Rimebinder) return;
  const speed = skillOf(w.hero, Slot.Ultimate).p.follow!;
  for (let i = 0; i < z.cap; i++) {
    if (!z.active[i] || z.kind[i] !== HazardKind.HeroFrostField || z.slot[i] !== Slot.Ultimate) continue;
    const dx = input.aimX - z.x[i]!;
    const dz = input.aimZ - z.z[i]!;
    const d = Math.hypot(dx, dz);
    // Slows down over the last bit instead of trembling around the cursor.
    const v = d > 1e-4 ? (speed * clamp01(d)) / d : 0;
    z.vx[i] = dx * v;
    z.vz[i] = dz * v;
  }
}

// ------------------------------------------------------------------------------------------------ skills both classes have

/** Reliquary Ward and Shroud of Frost: a pulse that throws everybody back, then a barrier. */
function raiseWard(w: World, def: SkillDef, step: SkillStep): void {
  const h = w.hero;
  const penitent = h.classId === ClassId.Penitent;
  const r = def.radius * areaScale(w);
  const b = setBlow(Slot.Guard, step.coef, def.dtype, LEVEL_OF[step.weight], step.knock);
  if (!penitent) {
    b.status = Status.Chill;
    b.time = def.p.chill!;
    b.power = FROST.shroud;
  }
  const hits = strikeCircle(w, h.x, h.z, r, b);
  let share = def.p.barrier! * (1 + RANK.barrier * (w.stats.skillRank[Slot.Guard]! - 1));
  if (penitent && hasMod(w, Slot.Guard, SkillMod.bulwark)) share *= 1 + MODS.bulwark.barrier;
  giveBarrier(w, w.stats.maxHp * share * w.stats.barrierPower, def.p.duration!);
  grantBuff(w, BuffId.Aegis, def.p.duration!);
  if (penitent && hasMod(w, Slot.Guard, SkillMod.cleansing)) {
    endBuff(w, BuffId.Chilled);
    endBuff(w, BuffId.Burning);
    endBuff(w, BuffId.Poisoned);
    giveLife(w, w.stats.maxHp * MODS.cleansing.heal);
  }
  if (!penitent && hasMod(w, Slot.Guard, SkillMod.iceArmor)) grantBuff(w, BuffId.Fortified, def.p.duration!);
  impactEvent(w, 0, h.x, h.z, r, hits);
  breakInWedge(w, h.x, h.z, 0, r, Math.PI);
}

/** Breaking Shroud: the end of the shroud is an explosion of its own. */
function wardEnds(w: World): void {
  const h = w.hero;
  if (h.classId !== ClassId.Rimebinder || !hasMod(w, Slot.Guard, SkillMod.frostNova)) return;
  const nova = MODS.frostNova;
  const r = nova.radius * areaScale(w);
  const b = setBlow(Slot.Guard, nova.coef, DamageType.Frost, LEVEL_OF.medium, skillOf(h, Slot.Guard).steps[0]!.knock);
  b.status = Status.Frozen;
  b.time = nova.freeze;
  const hits = strikeCircle(w, h.x, h.z, r, b);
  w.events.push(Ev.SkillImpact, Slot.Guard, 1, h.x, h.z, h.dirX, h.dirZ, r, hits);
  if (hits > 0) feedback(w, LEVEL_OF.medium, h.x, h.z);
}

/**
 * Change of Vow and Umbral Veil: the other weapon, a short shock in the element of the other vow, and a few seconds of
 * strength. Cold for the Penitent's fire, fire for the Rimebinder's cold: either way Thermal follows.
 */
function swapStance(w: World, def: SkillDef, step: SkillStep): void {
  const h = w.hero;
  h.stance = 1 - h.stance;
  const r = def.radius * areaScale(w);
  const b = setBlow(Slot.Swap, step.coef, def.dtype, LEVEL_OF[step.weight], step.knock);
  if (def.p.chill) {
    b.status = Status.Chill;
    b.time = def.p.chill;
  }
  const hits = strikeCircle(w, h.x, h.z, r, b);
  grantBuff(w, BuffId.Fervour, def.p.empower!);
  if (hasPower(w, LegendaryPower.brokenVow)) h.freeCoreT = LEGENDARY.brokenVow.seconds;
  impactEvent(w, h.stance, h.x, h.z, r, hits);
  bellHearsVow(w);
}

// -------------------------------------------------------------------------------------------------------------- evade

/** Where the hero is after share t of the evade, 0..1: speeds up, runs, eases out. Trapezoid of speed, integrated. */
function evadeCurve(t: number): number {
  const a = HERO.evadeIn;
  const b = HERO.evadeOut;
  const area = 1 - (a + b) / 2;
  if (t >= 1) return 1;
  if (t < a) return (t * t) / (2 * a) / area;
  if (t <= 1 - b) return (t - a / 2) / area;
  const rest = 1 - t;
  return 1 - (rest * rest) / (2 * b) / area;
}

function startEvade(w: World, input: HeroInput): void {
  const h = w.hero;
  let dx = steering(input) ? input.moveX : input.aimX - h.x;
  let dz = steering(input) ? input.moveZ : input.aimZ - h.z;
  const d = Math.hypot(dx, dz);
  dx = d > 0.05 ? dx / d : Math.sin(h.yaw);
  dz = d > 0.05 ? dz / d : Math.cos(h.yaw);
  leaveAttack(h);
  h.state = HeroState.Evade;
  h.stateDur = HERO.evadeTime;
  h.dirX = dx;
  h.dirZ = dz;
  h.yaw = yawOf(dx, dz);
  // Never shorter than what is left of the protection after a respawn.
  h.iframes = Math.max(h.iframes, HERO.evadeIframes);
  h.kx = h.kz = 0;
  h.pathLen = 0;
  h.targetEnemy = h.targetLoot = h.targetStation = h.targetBell = -1;
  h.targetLid = 0;
  h.evadeHits.fill(0);
  h.trailLead = 0;
  h.slipped = 0;
  useCharge(w, Slot.Evade);
  w.events.push(Ev.Evade, 0, 0, h.x, h.z, dx, dz, HERO.evadeTime);
  if (hasPower(w, LegendaryPower.lastMeasure)) {
    h.nailX = h.x;
    h.nailZ = h.z;
    h.cordT = LEGENDARY.lastMeasure.seconds;
    // Without harm: the nail is only driven in. Its event is what is heard and seen.
    spawnHazard(w, hazardSpec(HazardKind.CoffinNail, HazardShape.Circle, 0, h.x, h.z, LEGENDARY.lastMeasure.half));
  }
  if (h.classId !== ClassId.Rimebinder) return;
  if (hasMod(w, Slot.Evade, SkillMod.frostStep)) {
    const step = MODS.frostStep;
    const b = setBlow(Slot.Evade, step.coef, DamageType.Frost, 0, 0);
    b.status = Status.Chill;
    b.time = step.chill;
    b.power = FROST.step;
    const r = step.radius * areaScale(w);
    const hits = strikeCircle(w, h.x, h.z, r, b);
    w.events.push(Ev.SkillImpact, Slot.Evade, 0, h.x, h.z, dx, dz, r, hits);
  }
  if (hasMod(w, Slot.Evade, SkillMod.decoy)) {
    h.decoyX = h.x;
    h.decoyZ = h.z;
    h.decoyT = MODS.decoy.seconds;
  }
}

/** Runs through enemies but never through walls. */
function advanceEvade(w: World, dt: number): void {
  const h = w.hero;
  const before = clamp01(h.stateT / h.stateDur);
  h.stateT += dt;
  const now = h.stateT >= h.stateDur - EPS ? 1 : h.stateT / h.stateDur;
  const go = (evadeCurve(now) - evadeCurve(before)) * HERO.evadeDistance;
  breakAlong(w, h.x, h.z, h.x + h.dirX * go, h.z + h.dirZ * go, h.radius);
  moveCircle(w.nav, h.x, h.z, h.dirX * go, h.dirZ * go, h.radius, at);
  h.vx = (at.x - h.x) / dt;
  h.vz = (at.z - h.z) / dt;
  h.x = at.x;
  h.z = at.z;
  trail(w, before, now);
  if (h.classId === ClassId.Penitent && hasMod(w, Slot.Evade, SkillMod.phaseStrike)) phaseStrike(w);
  if (now < 1) return;
  toIdle(h);
  // Rolls out into a run instead of a stop.
  const v = Math.hypot(h.vx, h.vz);
  const cap = v > HERO.moveSpeed ? HERO.moveSpeed / v : 1;
  h.vx *= cap;
  h.vz *= cap;
  bellHearsStep(w);
}

function phaseStrike(w: World): void {
  const h = w.hero;
  const b = setBlow(Slot.Evade, MODS.phaseStrike.coef, DamageType.Holy, LEVEL_OF.light, 0);
  const hits = strikeCircle(w, h.x, h.z, MODS.phaseStrike.radius, b, h.evadeHits);
  if (hits > 0) w.events.push(Ev.SkillImpact, Slot.Evade, 1, h.x, h.z, h.dirX, h.dirZ, MODS.phaseStrike.radius, hits);
}

/**
 * Fire behind an evade (Ember Trail, Cinder Wake): patches at even distances that overlap, but burn an enemy as one. Both
 * together last as long as the longer one and deal the damage of both.
 */
function trail(w: World, before: number, now: number): void {
  const h = w.hero;
  const ember = h.classId === ClassId.Penitent && hasMod(w, Slot.Evade, SkillMod.emberTrail);
  const wake = hasPower(w, LegendaryPower.cinderWake);
  if (!ember && !wake) return;
  const a = Math.floor(evadeCurve(before) * TRAIL_PATCHES + 0.5);
  const b = Math.floor(evadeCurve(now) * TRAIL_PATCHES + 0.5);
  if (a === b) return;
  const s = hazardSpec(HazardKind.FirePatch, HazardShape.Circle, 0, h.x, h.z, Math.max(ember ? MODS.emberTrail.radius : 0, wake ? LEGENDARY.cinderWake.radius : 0));
  s.dur = Math.max(ember ? MODS.emberTrail.seconds : 0, wake ? LEGENDARY.cinderWake.seconds : 0);
  s.tickEvery = ember ? MODS.emberTrail.tick : LEGENDARY.cinderWake.tick;
  const embers = ember ? burnTotal(MODS.emberTrail) : 0;
  const cinders = wake ? burnTotal(LEGENDARY.cinderWake) : 0;
  s.damage = ((embers + cinders) * s.tickEvery) / s.dur;
  // One fire, so the larger half takes the credit.
  if (cinders > embers) s.by = powerSource(LegendaryPower.cinderWake);
  s.dtype = DamageType.Fire;
  s.slot = Slot.Evade;
  const i = spawnHazard(w, s);
  if (i < 0) return;
  if (h.trailLead === 0) h.trailLead = i + 1;
  w.hazards.lead[i] = h.trailLead;
}
const burnTotal = (p: { seconds: number; tick: number; coef: number }): number => (p.coef * p.seconds) / p.tick;
const TRAIL_PATCHES = 4;

// ----------------------------------------------------------------------------------------------------------- movement

/** Walks: chooses the direction, accelerates towards it, slides along walls and eases out of bodies. */
function walk(w: World, input: HeroInput, dt: number): void {
  const h = w.hero;
  want.x = 0;
  want.z = 0;
  want.left = Infinity;
  let pace = HERO.moveSpeed * w.stats.moveSpeed * (keeps(w, Light.Ferrywoman) ? CANDLES.ferrywoman.pace : 1);
  if (h.state === HeroState.Stagger) pace = 0;
  else {
    chooseWay(w, input);
    if (h.state === HeroState.Attack) pace *= skillOf(h, h.slot).moveWhile;
  }
  pace *= waxPace(w, h.x, h.z, h.buffs[BuffId.Chilled]! > 0 ? 1 - HERO.chilledSlow : 1);
  if (h.buffs[BuffId.Aegis]! > 0 && h.classId === ClassId.Penitent && hasMod(w, Slot.Guard, SkillMod.cleansing)) pace *= 1 + MODS.cleansing.move;
  h.moveX = want.x;
  h.moveZ = want.z;
  // Brakes in time to stop on the goal.
  const speed = Math.min(pace, Math.sqrt(2 * HERO.accel * want.left));
  const ax = want.x * speed - h.vx;
  const az = want.z * speed - h.vz;
  const a = Math.hypot(ax, az);
  const share = a > HERO.accel * dt ? (HERO.accel * dt) / a : 1;
  h.vx += ax * share;
  h.vz += az * share;
  const wants = speed > 0 && (want.x !== 0 || want.z !== 0);
  if (wants && h.state !== HeroState.Attack) h.yaw = turnTowards(h.yaw, yawOf(want.x, want.z), HERO.turnRate * dt);

  const x = h.x;
  const z = h.z;
  const blocked = moveCircle(w.nav, x, z, (h.vx + h.kx) * dt, (h.vz + h.kz) * dt, h.radius, at);
  h.x = at.x;
  h.z = at.z;
  if (blocked) {
    // Keep only the speed the wall allowed.
    h.vx = (at.x - x) / dt - h.kx;
    h.vz = (at.z - z) / dt - h.kz;
    const v = Math.hypot(h.vx, h.vz);
    if (v > pace) {
      h.vx *= pace / v;
      h.vz *= pace / v;
    }
  }
  h.kx = damp(h.kx, 0, COMBAT.knockDecay, dt);
  h.kz = damp(h.kz, 0, COMBAT.knockDecay, dt);
  easeOut(w, dt);
  h.moving = wants ? 1 : 0;
  if (h.state === HeroState.Idle || h.state === HeroState.Move) h.state = wants ? HeroState.Move : HeroState.Idle;
  giveUpWhenStuck(h, x, z, pace, dt);
  footsteps(w, x, z, pace);
}

/** Direction from stick, then from the running order (follow the cursor, chase, fetch, walk the path). */
function chooseWay(w: World, input: HeroInput): void {
  const h = w.hero;
  if (steering(input)) {
    const m = Math.hypot(input.moveX, input.moveZ);
    want.x = m > 1 ? input.moveX / m : input.moveX;
    want.z = m > 1 ? input.moveZ / m : input.moveZ;
    h.pathLen = h.walkDue = 0;
    h.targetLoot = h.targetStation = h.targetBell = -1;
    h.targetLid = 0;
    if (h.lmb !== LmbMode.Attack) h.lmb = LmbMode.None;
    return;
  }
  if (h.state === HeroState.Attack && skillOf(h, h.slot).moveWhile === 0) return;
  if (h.walkDue) {
    if (goTo(w, h.walkX, h.walkZ)) h.walkDue = 0;
  } else if (h.lmb === LmbMode.Attack) {
    if (h.targetEnemy < 0 || h.state === HeroState.Attack) return;
    goTo(w, w.enemies.x[h.targetEnemy]!, w.enemies.z[h.targetEnemy]!);
  } else if (h.lmb === LmbMode.Fetch) fetch(w);
  followPath(w);
}

/**
 * Keeps the path pointed at a moving goal. A clear way is updated every step, a search only every HERO.repathEvery: false
 * while the next one has to wait.
 */
function goTo(w: World, x: number, z: number): boolean {
  const h = w.hero;
  if (walkLine(w.nav, h.x, h.z, x, z, h.radius)) {
    h.path[0] = x;
    h.path[1] = z;
    h.pathLen = 1;
    h.pathAt = 0;
    return true;
  }
  if (h.repathT > 0) return false;
  h.repathT = HERO.repathEvery;
  h.pathLen = findPath(w.nav, h.x, h.z, x, z, h.path);
  h.pathAt = 0;
  return true;
}

/** Walks to clicked loot, a clicked station, bell or coffin and takes, opens or rings it. */
function fetch(w: World): void {
  const h = w.hero;
  const l = w.loot;
  if (h.targetLoot >= 0) {
    const i = h.targetLoot;
    const inReach = dist2(h.x, h.z, l.x[i]!, l.z[i]!) <= HERO.pickupRadius * HERO.pickupRadius;
    if (l.active[i] && !(inReach && l.t[i]! >= l.arc[i]!)) {
      goTo(w, l.x[i]!, l.z[i]!);
      return;
    }
    pickup(w, i);
    h.targetLoot = -1;
  } else if (h.targetStation >= 0) {
    const s = w.level.stations[h.targetStation]!;
    if (dist2(h.x, h.z, s.x, s.z) > HERO.stationReach * HERO.stationReach) {
      goTo(w, s.x, s.z);
      return;
    }
    h.atStation = h.targetStation;
    h.targetStation = -1;
  } else if (h.targetBell >= 0) {
    const s = w.level.bells![h.targetBell]!;
    if (dist2(h.x, h.z, s.x, s.z) > HERO.stationReach * HERO.stationReach) {
      goTo(w, s.x, s.z);
      return;
    }
    ringBell(w, h.targetBell);
    h.targetBell = -1;
  } else if (h.targetLid) {
    // Lost while he was on his way, there is nothing left to walk to.
    if (canOpenLid(w) && !lidInReach(w)) {
      goTo(w, w.level.contract!.x, w.level.contract!.z);
      return;
    }
    openLid(w);
    h.targetLid = 0;
  }
  h.lmb = LmbMode.None;
  h.pathLen = 0;
}

function followPath(w: World): void {
  const h = w.hero;
  if (h.pathLen === 0) return;
  // Cuts to the next corner as soon as the way there is clear.
  while (h.pathAt + 1 < h.pathLen && walkLine(w.nav, h.x, h.z, h.path[h.pathAt * 2 + 2]!, h.path[h.pathAt * 2 + 3]!, h.radius)) h.pathAt++;
  const last = h.pathAt === h.pathLen - 1;
  const dx = h.path[h.pathAt * 2]! - h.x;
  const dz = h.path[h.pathAt * 2 + 1]! - h.z;
  const d = Math.hypot(dx, dz);
  if (d <= HERO.arrive) {
    if (last) h.pathLen = 0;
    else h.pathAt++;
    return;
  }
  want.x = dx / d;
  want.z = dz / d;
  if (last) want.left = d;
}

/** Overlapping bodies part slowly, so the hero can wade through light enemies; heavy ones push him themselves (enemies.ts). */
function easeOut(w: World, dt: number): void {
  const h = w.hero;
  const e = w.enemies;
  if (h.iframes > 0) return;
  const n = queryEnemies(w, h.x, h.z, h.radius, near);
  let px = 0;
  let pz = 0;
  for (let k = 0; k < n; k++) {
    const i = near[k]!;
    const dx = h.x - e.x[i]!;
    const dz = h.z - e.z[i]!;
    const d = Math.hypot(dx, dz);
    if (d < 1e-4) continue;
    const overlap = h.radius + e.radius[i]! - d;
    const out = ENEMIES[e.type[i]!]!.mass >= AI.heavyMass ? overlap : Math.min(overlap, HERO.pushOut * dt);
    px += (dx / d) * out;
    pz += (dz / d) * out;
  }
  if (px === 0 && pz === 0) return;
  moveCircle(w.nav, h.x, h.z, px, pz, h.radius, at);
  h.x = at.x;
  h.z = at.z;
}

function giveUpWhenStuck(h: HeroSim, x: number, z: number, pace: number, dt: number): void {
  const gained = Math.hypot(h.x - x, h.z - z);
  if (h.pathLen === 0 || h.moving === 0 || h.state === HeroState.Attack || gained > pace * dt * STUCK_SHARE) {
    h.stuckT = 0;
    return;
  }
  h.stuckT += dt;
  if (h.stuckT < HERO.stuckTime) return;
  h.stuckT = 0;
  h.pathLen = 0;
  if (h.lmb === LmbMode.Fetch) {
    h.targetLoot = h.targetStation = h.targetBell = -1;
    h.targetLid = 0;
    h.lmb = LmbMode.None;
  }
}
const STUCK_SHARE = 0.15;

function footsteps(w: World, x: number, z: number, pace: number): void {
  const h = w.hero;
  if (h.state !== HeroState.Move) {
    h.footDist = 0;
    return;
  }
  const gone = Math.hypot(h.x - x, h.z - z);
  h.footDist += gone;
  if (h.footDist < HERO.footstep) return;
  h.footDist -= HERO.footstep;
  h.foot = 1 - h.foot;
  w.events.push(Ev.Footstep, h.foot, 0, h.x, h.z, Math.sin(h.yaw), Math.cos(h.yaw), pace);
}

/** Pilgrim's Stride: moving fills it, standing drains it. */
function buildStride(w: World, dt: number): void {
  const h = w.hero;
  const p = LEGENDARY.pilgrimStride;
  if (!hasPower(w, LegendaryPower.pilgrimStride)) h.stride = 0;
  else h.stride = clamp01(h.stride + (h.moving || h.state === HeroState.Evade ? dt : -dt * p.decay) / p.ramp);
}

function animate(h: HeroSim, dt: number): void {
  if (h.state === HeroState.Attack) {
    h.anim = stepOf(h).anim;
    h.animT = clamp01(h.stateT / h.stateDur);
  } else if (h.state === HeroState.Evade || h.state === HeroState.Stagger) {
    h.anim = h.state === HeroState.Evade ? Anim.Evade : Anim.Hit;
    h.animT = clamp01(h.stateT / h.stateDur);
  } else {
    const speed = Math.hypot(h.vx, h.vz) / HERO.moveSpeed;
    const anim = !h.moving ? Anim.Idle : speed < HERO.walkBelow ? Anim.Walk : Anim.Run;
    if (h.anim !== anim) h.animT = 0;
    h.anim = anim;
    h.animT += dt * (anim === Anim.Run ? speed : 1);
  }
}

// ----------------------------------------------------------------------------------------------------------- respawn

/** Brings a dead hero back at World.respawn. False while he is alive or still falling. */
export function respawnHero(w: World): boolean {
  const h = w.hero;
  if (!h.dead || h.stateT < HERO.respawnTime) return false;
  h.dead = 0;
  riseFrom(w);
  toIdle(h);
  placeHero(w, w.respawn.x, w.respawn.z, w.respawn.yaw);
  h.hp = w.stats.maxHp;
  h.iframes = HERO.respawnIframes;
  h.lmb = LmbMode.None;
  h.combo = 0;
  h.stride = 0;
  h.answerT = 0;
  h.charges[Slot.Potion] = h.chargesMax[Slot.Potion]!;
  // Nothing that killed him may still be waiting where he stands up.
  for (let i = 0; i < w.hazards.cap; i++) if (w.hazards.active[i] && w.hazards.team[i] === 1) freeHazard(w, i);
  for (let i = 0; i < w.projectiles.cap; i++) if (w.projectiles.active[i] && w.projectiles.team[i] === 1) freeProjectile(w, i);
  w.events.push(Ev.HeroRespawn, 0, 0, h.x, h.z);
  return true;
}

/** Puts the hero somewhere without a trace of movement: level start, respawn, waypoint. */
export function placeHero(w: World, x: number, z: number, yaw: number): void {
  const h = w.hero;
  h.x = h.px = x;
  h.z = h.pz = z;
  h.y = h.py = 0;
  h.yaw = h.pyaw = yaw;
  h.vx = h.vz = h.kx = h.kz = 0;
  h.pathLen = h.walkDue = 0;
  h.moving = 0;
  h.cordT = 0;
  h.aimX = x + Math.sin(yaw);
  h.aimZ = z + Math.cos(yaw);
  h.dirX = Math.sin(yaw);
  h.dirZ = Math.cos(yaw);
}
