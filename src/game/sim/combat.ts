import { CAP } from '../core/constants';
import { Ev, HitFlag } from '../core/events';
import { Affix, Anim, BuffId, ClassId, DamageType, EnemyState, EnemyType, HeroState, Life, Light, Reaction, Slot, Status, Tier } from '../core/ids';
import { clamp, clamp01 } from '../core/math';
import { SetId } from '../systems/item-sets';
import { LegendaryPower } from '../systems/items-powers';
import { SkillMod } from '../systems/skill-tree';
import { DungeonAffix } from '../systems/tiers';
import { bellHearsBlow, bellHearsDeath } from './bells';
import { candlesHearDeath, keeps } from './candles';
import { contractHearsDeath, firstFall, xpShare } from './contracts';
import { fallHere } from './fallen';
import { cancelHazards, inStorm, insideWedge, spawnBurst } from './hazards';
import { blameAlso, Cause, powerSource, skillSource, Source } from './ledger';
import { dropHeirloom, dropLoot } from './loot';
import { lineOfSight, queryEnemies } from './nav';
import { isDecided } from './night';
import { AFFIX, ANSWER, BOSS, BUFF, CANDLES, COMBAT, DUNGEON, ENEMIES, HERO, LEGENDARY, MODS, NAIL, RANK, REACTION, SETS, SKILLS, STATUS, TIER_SCALE, type SkillDef } from './tuning';
import { waxHears, waxHearsDeath } from './wax';
import { REACTION_COUNT, type HeroSim, type World } from './world';

/**
 * Damage in both directions, statuses, reactions and everything a kill sets off. Secondary explosions never hit at
 * once: they become short-fused hazards (spawnBurst), so a chain reaction spreads over steps and cannot recurse.
 */

const HEAVY = 2;
const near = new Int16Array(CAP.enemies);

export const hasMod = (w: World, slot: number, bit: number): boolean => (w.stats.skillMods[slot]! & bit) !== 0;
export const hasPower = (w: World, bit: number): boolean => (w.stats.powers & bit) !== 0;
/** True when the set (SetId) is whole. */
export const wears = (w: World, set: number): boolean => w.stats.set === set;
const hasDungeonAffix = (w: World, bit: number): boolean => (w.tier.affixes & bit) !== 0;
export const areaScale = (w: World): number => w.stats.areaSize;
/** Shards of one cast of a basic skill that shoots, and the radians between two of them. */
export const shardsOf = (w: World, def: SkillDef, last: boolean): number => (last ? def.p.lastShots! : def.p.shots!) + (hasMod(w, Slot.Basic, SkillMod.splitShards) ? MODS.splitShards.shots : 0);
export const fanOf = (w: World, def: SkillDef): number => ((hasMod(w, Slot.Basic, SkillMod.splitShards) ? MODS.splitShards.spreadDeg : def.arcDeg) * Math.PI) / 180;
/** Metres that a star flies when the aim is `a` metres away. It bursts just behind the cursor: at full range the burst would miss every enemy it was aimed at. */
export const starFlight = (def: SkillDef, a: number): number => clamp(a + def.p.past!, def.p.nearest!, def.range);

// ------------------------------------------------------------------------------------------------------- hero rolls

/** Result of the last roll: amount before anything the target adds, and HitFlag bits. */
export const rolled = { amount: 0, flags: 0 };

export const attackSpeed = (w: World): number => w.stats.attackSpeed * (1 + (w.hero.buffs[BuffId.Haste]! > 0 ? MODS.swiftRite.speed : 0));

function damageBonus(w: World): number {
  const h = w.hero;
  let bonus = 1;
  if (h.buffs[BuffId.Requiem]! > 0) bonus += BUFF.requiemDamage;
  if (h.buffs[BuffId.Fervour]! > 0) bonus += BUFF.fervourDamage;
  if (h.buffs[BuffId.Shrine]! > 0) bonus += BUFF.shrineDamage;
  return (bonus + h.stride * LEGENDARY.pilgrimStride.max) * (keeps(w, Light.Smith) ? CANDLES.smith.strike : 1);
}

/** Average weapon hit: the yardstick for damage over time and for caps. */
export const weaponDamage = (w: World): number => ((w.stats.damageMin + w.stats.damageMax) / 2) * damageBonus(w);

/** The same with the hero's bonus to `dtype`: for damage that is not rolled as a hit. */
export const typedWeapon = (w: World, dtype: number): number => weaponDamage(w) * (1 + w.stats.typeDamage[dtype]!);

/** Rolls one hit of `coef` weapon damage into `rolled`. The damage type defaults to the skill's own; `overpowers` = no luck needed. */
export function rollHit(w: World, coef: number, slot: number, dtype?: number, overpowers = false): typeof rolled {
  const s = w.stats;
  const h = w.hero;
  const type = dtype ?? SKILLS[h.classId]![slot]?.dtype ?? DamageType.Physical;
  let amount = w.rng.range(s.damageMin, s.damageMax) * coef;
  amount *= (1 + RANK.damage * (s.skillRank[slot]! - 1)) * (1 + s.typeDamage[type]!) * damageBonus(w);
  let flags = 0;
  // Both dice are always thrown, so a changed chance never shifts the rest of the random sequence.
  const crit = w.rng.next() < s.critChance + h.crowd * LEGENDARY.hollowCrown.crit + (keeps(w, Light.Glassblower) ? CANDLES.glassblower.crit : 0);
  const overpower = w.rng.next() < s.overpowerChance || overpowers;
  if (crit) {
    amount *= 1 + s.critDamage;
    flags |= HitFlag.Crit;
  }
  if (overpower) {
    amount *= 1 + s.overpowerDamage + COMBAT.overpowerFromBarrier * clamp01(h.barrier / s.maxHp);
    flags |= HitFlag.Overpower;
  }
  rolled.amount = amount;
  rolled.flags = flags;
  return rolled;
}

/** One throw of the weapon dice with the hero's bonus to `dtype`, for explosions that are not hits of a skill. */
export const typedRoll = (w: World, dtype: number): number => w.rng.range(w.stats.damageMin, w.stats.damageMax) * (1 + w.stats.typeDamage[dtype]!) * damageBonus(w);

/** Everything a skill hit carries besides its direction. One shared record, filled by setBlow right before use. */
export interface Blow {
  slot: number;
  coef: number;
  dtype: number;
  /** 0..3 like COMBAT.trauma. */
  weight: number;
  knock: number;
  /** Share of the skill's stagger value. */
  stagger: number;
  /** Status bit for what survives, with seconds and power as in applyStatus. */
  status: number;
  time: number;
  power: number;
  /** Extra damage share against chilled or frozen targets, and against targets below MODS.finalVerse.below life. */
  versusCold: number;
  versusWeak: number;
  /** Always overpowers a bleeding enemy. */
  tears: boolean;
  /** Takes all that is left, at least. */
  ends: boolean;
  /** Source of the damage, or -1 = the skill in `slot`. */
  source: number;
  /** World.tick at which whatever strikes here was cast, 0 = just now: the blows of one wave, orb or volley share it. */
  cast: number;
}
const blow: Blow = { slot: 0, coef: 0, dtype: 0, weight: 0, knock: 0, stagger: 1, status: 0, time: 0, power: 0, versusCold: 0, versusWeak: 0, tears: false, ends: false, source: -1, cast: 0 };

export function setBlow(slot: number, coef: number, dtype: number, weight: number, knock: number): Blow {
  blow.slot = slot;
  blow.coef = coef;
  blow.dtype = dtype;
  blow.weight = weight;
  blow.knock = knock;
  blow.stagger = 1;
  blow.status = 0;
  blow.time = 0;
  blow.power = 0;
  blow.versusCold = 0;
  blow.versusWeak = 0;
  blow.tears = false;
  blow.ends = false;
  blow.source = -1;
  blow.cast = 0;
  return blow;
}

/** True for everything that the attack strikes with which he answers: blade, wave, shards and star share one cast. */
const answers = (w: World, b: Blow): boolean => (b.slot === Slot.Basic || b.slot === Slot.Core) && (b.cast || w.tick) === w.hero.answerCast;

/** One skill hit on one enemy: roll, modifiers, stagger, damage, reactions, status. (dx, dz) is the unit push direction. */
export function strikeEnemy(w: World, i: number, b: Blow, dx: number, dz: number): void {
  const e = w.enemies;
  if (e.life[i] !== Life.Alive) return;
  const s = w.stats;
  const answer = answers(w, b);
  const roll = rollHit(w, b.coef, b.slot, b.dtype, answer || (b.tears && e.bleed[i]! > 0));
  let amount = roll.amount;
  let flags = roll.flags | (b.weight >= HEAVY ? HitFlag.Heavy : 0);
  const crit = (flags & HitFlag.Crit) !== 0;
  const frozen = e.freeze[i]! > 0;
  if (frozen && hasMod(w, Slot.Tactical, SkillMod.brittle) && w.hero.classId === ClassId.Rimebinder) {
    amount *= 1 + MODS.brittle.bonus;
    if (crit) amount *= (1 + s.critDamage + MODS.brittle.critDamage) / (1 + s.critDamage);
  }
  if (b.versusCold > 0 && (frozen || e.chill[i]! > 0)) amount *= 1 + b.versusCold;
  if (b.versusWeak > 0 && e.hp[i]! < e.maxHp[i]! * MODS.finalVerse.below) amount *= 1 + b.versusWeak;
  if (b.ends) amount = Math.max(amount, e.hp[i]! + e.shield[i]!);
  let stagger = SKILLS[w.hero.classId]![b.slot]?.stagger ?? 0;
  if (b.slot === Slot.Basic && b.weight >= HEAVY && wears(w, SetId.toll)) stagger *= SETS.toll.stagger;
  if (answer) stagger *= ANSWER.stagger;
  if (addStagger(w, i, stagger * b.stagger * s.staggerPower)) flags |= HitFlag.Stagger;

  const x = e.x[i]!;
  const z = e.z[i]!;
  // Before it strikes: whoever falls to this blow comes after it.
  bellHearsBlow(w, i, b.slot, b.cast || w.tick);
  react(w, i, amount, b.dtype, flags);
  const source = b.source < 0 ? skillSource(w.hero.classId, b.slot) : b.source;
  damageEnemy(w, i, amount, b.dtype, flags, dx, dz, b.knock, source);
  if (s.lifeOnHit > 0) giveLife(w, s.lifeOnHit);
  if (crit && b.slot === Slot.Core && w.hero.classId === ClassId.Penitent && hasMod(w, Slot.Core, SkillMod.critDetonate)) {
    spawnBurst(w, x, z, MODS.critDetonate.radius, typedRoll(w, DamageType.Fire) * MODS.critDetonate.coef, DamageType.Fire, REACTION.delay, REACTION.knock, source);
  }
  if (e.life[i] !== Life.Alive) return;
  e.pause[i] = Math.max(e.pause[i]!, stopOf(b.weight));
  if (b.status !== 0) applyStatus(w, i, b.status, b.time, b.power);
  if (b.weight >= 1) flinch(w, i);
}

/** Strikes every enemy whose body touches the circle and that stands in sight of its centre. Returns the number of hits. */
export function strikeCircle(w: World, x: number, z: number, r: number, b: Blow, mask: Uint32Array | null = null): number {
  return strikeWedge(w, x, z, 0, r, Math.PI, b, mask);
}

/**
 * Strikes a wedge of half angle `half` around yaw. Enemies whose bit is set in `mask` are skipped and new ones added, so
 * several areas can share one swing.
 */
export function strikeWedge(w: World, x: number, z: number, yaw: number, r: number, half: number, b: Blow, mask: Uint32Array | null = null): number {
  waxHears(w, x, z, yaw, r, half, b.dtype, false);
  const e = w.enemies;
  const n = queryEnemies(w, x, z, r, near);
  let hits = 0;
  for (let k = 0; k < n; k++) {
    const i = near[k]!;
    if (e.life[i] !== Life.Alive) continue;
    const bit = 1 << (i & 31);
    if (mask && mask[i >> 5]! & bit) continue;
    const dx = e.x[i]! - x;
    const dz = e.z[i]! - z;
    const d = Math.sqrt(dx * dx + dz * dz);
    if (!insideWedge(dx, dz, d, yaw, half, e.radius[i]!) || !lineOfSight(w.nav, x, z, e.x[i]!, e.z[i]!)) continue;
    if (mask) mask[i >> 5] = mask[i >> 5]! | bit;
    strikeEnemy(w, i, b, d > 1e-4 ? dx / d : Math.sin(yaw), d > 1e-4 ? dz / d : Math.cos(yaw));
    hits++;
  }
  return hits;
}

/** How long a blow holds the enemy it struck. Everyone else, the hero included, moves on. */
const stopOf = (weight: number): number => (weight >= 3 ? COMBAT.hitstop.boss : weight === 2 ? COMBAT.hitstop.heavy : weight === 1 ? COMBAT.hitstop.medium : COMBAT.hitstop.light);

/** Reports hitstop and shake of a swing that connected: once per swing, however many enemies it hit. `level` replaces the shake of the weight. */
export function feedback(w: World, weight: number, x: number, z: number, level?: number): void {
  const stop = stopOf(weight);
  const shake = level ?? (weight >= 3 ? COMBAT.trauma.boss : weight === 2 ? COMBAT.trauma.heavy : weight === 1 ? COMBAT.trauma.medium : COMBAT.trauma.light);
  if (stop > 0) w.events.push(Ev.Hitstop, 0, 0, x, z, 0, 0, stop * 1000);
  if (shake > 0) w.events.push(Ev.Shake, 0, 0, x, z, 0, 0, shake);
}

/** A Basic or Core attack found a target: every fifth one tolls the bell. */
export function swingConnects(w: World, slot: number, x: number, z: number): void {
  if (!hasPower(w, LegendaryPower.tollingBlow) || (slot !== Slot.Basic && slot !== Slot.Core)) return;
  const h = w.hero;
  const toll = LEGENDARY.tollingBlow;
  if (++h.bellCount < toll.every) return;
  h.bellCount = 0;
  spawnBurst(w, x, z, toll.radius, typedRoll(w, DamageType.Holy) * toll.coef, DamageType.Holy, REACTION.delay, REACTION.knock, powerSource(LegendaryPower.tollingBlow));
}

// ------------------------------------------------------------------------------------------------- damage to enemies

/**
 * Takes `amount` from enemy i: vulnerability, boss stagger, shield, knockback, death. (dx, dz) is a unit direction, knock
 * m/s before mass. `source` = who gets the credit (sim/ledger.ts); a death that nobody earned has none and is not counted.
 * Returns the life lost.
 */
export function damageEnemy(w: World, i: number, amount: number, dtype: number, flags: number, dx: number, dz: number, knock: number, source: number = Source.None): number {
  const e = w.enemies;
  if (e.life[i] !== Life.Alive || e.state[i] === EnemyState.Cutscene || !(amount > 0)) return 0;
  const dot = (flags & HitFlag.Dot) !== 0;
  if (e.vulnerable[i]! > 0) {
    amount *= 1 + (dot ? STATUS.vulnerableBonus : w.stats.vulnerableDamage);
    flags |= HitFlag.Vulnerable;
  }
  if (e.status[i]! & Status.Staggered) amount *= BOSS.staggerVulnerable;
  if (hasDungeonAffix(w, DungeonAffix.ironRanks) && e.tier[i]! < Tier.Elite && nearElite(w, i)) amount *= DUNGEON.ironRanks.taken;

  const absorbed = Math.min(e.shield[i]!, amount);
  e.shield[i] = e.shield[i]! - absorbed;
  // A practice puppet never runs out: all of the blow counts, and none of it stays.
  const endless = e.type[i] === EnemyType.Puppet;
  const taken = endless ? amount - absorbed : Math.min(amount - absorbed, e.hp[i]!);
  if (taken <= 0) flags |= HitFlag.Blocked;
  const over = amount - absorbed - taken;
  if (!endless) e.hp[i] = e.hp[i]! - taken;
  const killed = e.hp[i]! <= 0;
  if (killed) flags |= HitFlag.Kill;
  if (!dot) e.flash[i] = 1;
  if (knock !== 0) push(w, i, dx, dz, killed ? knock * KILL_KNOCK : knock);
  if (source !== Source.None) credit(w, source, taken, dot);
  w.events.push(Ev.EnemyHit, i, dtype, e.x[i]!, e.z[i]!, dx, dz, amount, 0, flags);
  if (killed) kill(w, i, dx, dz, clamp01(over / e.maxHp[i]!), dtype, flags, source);
  return taken;
}
function credit(w: World, source: number, taken: number, dot: boolean): void {
  const { run } = w;
  run.damage += taken;
  run.bySource[source] = run.bySource[source]! + taken;
  // A tick of fire is not a hit.
  if (dot || taken <= run.maxHit) return;
  run.maxHit = taken;
  run.maxHitBy = source;
}
/** Bodies fly a little farther than the living stagger. */
const KILL_KNOCK = 1.6;

/** Share of a push that moves enemy i: heavy and high-tier bodies resist. */
export const pushTaken = (w: World, i: number): number => STATUS.knockTaken[w.enemies.tier[i]!]! / ENEMIES[w.enemies.type[i]!]!.mass;

function push(w: World, i: number, dx: number, dz: number, speed: number): void {
  const v = speed * pushTaken(w, i);
  w.enemies.kx[i] = w.enemies.kx[i]! + dx * v;
  w.enemies.kz[i] = w.enemies.kz[i]! + dz * v;
}

function nearElite(w: World, i: number): boolean {
  const e = w.enemies;
  const r2 = DUNGEON.ironRanks.radius * DUNGEON.ironRanks.radius;
  for (let k = 0; k < e.cap; k++) {
    if (e.life[k] !== Life.Alive || e.tier[k] !== Tier.Elite) continue;
    const dx = e.x[k]! - e.x[i]!;
    const dz = e.z[k]! - e.z[i]!;
    if (dx * dx + dz * dz <= r2) return true;
  }
  return false;
}

function flinch(w: World, i: number): void {
  const e = w.enemies;
  const seconds = ENEMIES[e.type[i]!]!.flinch;
  const state = e.state[i];
  if (seconds <= 0 || e.tier[i]! >= Tier.Elite || state === EnemyState.Spawn || state === EnemyState.Stun) return;
  interrupt(w, i);
  e.state[i] = EnemyState.Hit;
  e.stateT[i] = 0;
  e.stateDur[i] = seconds;
  e.anim[i] = Anim.Hit;
  e.animT[i] = 0;
}

/** Takes back the telegraph of the attack enemy i is winding up. Areas from its affixes stay. */
function interrupt(w: World, i: number): void {
  const e = w.enemies;
  if (e.state[i] !== EnemyState.Windup) return;
  const kind = ENEMIES[e.type[i]!]!.attacks[e.attack[i]!]!.hazard;
  if (kind >= 0) cancelHazards(w, i, kind);
}

export function kill(w: World, i: number, dx: number, dz: number, overkill: number, dtype: number, flags: number, source: number): void {
  const e = w.enemies;
  const x = e.x[i]!;
  const z = e.z[i]!;
  const type = e.type[i]!;
  const tier = e.tier[i]!;
  const wasFrozen = e.freeze[i]! > 0;
  e.life[i] = Life.Dying;
  e.alive--;
  e.state[i] = EnemyState.Dying;
  e.stateT[i] = 0;
  e.stateDur[i] = COMBAT.corpseTime;
  e.deathT[i] = 0;
  e.anim[i] = e.seed[i]! < 0.5 ? Anim.Death : Anim.Death2;
  e.animT[i] = 0;
  clearStatuses(w, i);
  cancelHazards(w, i);
  w.events.push(Ev.EnemyDeath, i, type, x, z, dx, dz, overkill, tier, flags);
  waxHearsDeath(w, i, dtype);

  const run = w.run;
  run.kills++;
  if (tier >= Tier.Elite) run.eliteKills++;
  // Nothing of the night may be left in the morning.
  if (!w.director.night && firstFall(w, i)) {
    run.xp += ENEMIES[type]!.xp * TIER_SCALE[tier]!.xp * w.tier.xp * xpShare(w, i);
    dropLoot(w, x, z, tier, w.stats.magicFind + (keeps(w, Light.Almoner) ? CANDLES.almoner.find : 0));
    if (tier === Tier.Boss) dropHeirloom(w, x, z, type);
  }
  rewardKill(w, i, x, z, wasFrozen);
  bellHearsDeath(w, i, source);
  contractHearsDeath(w, i);
  candlesHearDeath(w, i);
}

function rewardKill(w: World, i: number, x: number, z: number, wasFrozen: boolean): void {
  const h = w.hero;
  const s = w.stats;
  h.killStreak++;
  h.killStreakT = HERO.killStreakTime;
  if (s.lifeOnKill > 0) giveLife(w, s.lifeOnKill);
  if (hasPower(w, LegendaryPower.bloodCandle)) giveLife(w, s.maxHp * LEGENDARY.bloodCandle.heal);
  if (hasPower(w, LegendaryPower.graveEcho)) {
    const echo = LEGENDARY.graveEcho;
    spawnBurst(w, x, z, echo.radius, w.enemies.maxHp[i]! * echo.life, DamageType.Shadow, REACTION.delay * 2, REACTION.knock, powerSource(LegendaryPower.graveEcho));
  }
  if (wasFrozen && hasPower(w, LegendaryPower.winterHeart)) {
    const heart = LEGENDARY.winterHeart;
    spawnBurst(w, x, z, heart.radius, Math.min(w.enemies.maxHp[i]! * heart.life, weaponDamage(w) * heart.cap), DamageType.Frost, REACTION.delay, REACTION.knock, powerSource(LegendaryPower.winterHeart));
  }
  if (h.classId === ClassId.Penitent) {
    if (hasMod(w, Slot.Basic, SkillMod.swiftRite)) grantBuff(w, BuffId.Haste, MODS.swiftRite.seconds);
    if (hasMod(w, Slot.Ultimate, SkillMod.finalVerse) && h.cooldown[Slot.Ultimate]! > 0 && h.verseCut < MODS.finalVerse.cutMax) {
      const cut = Math.min(MODS.finalVerse.cut, MODS.finalVerse.cutMax - h.verseCut);
      h.verseCut += cut;
      h.cooldown[Slot.Ultimate] = Math.max(0, h.cooldown[Slot.Ultimate]! - cut);
    }
  } else if (hasMod(w, Slot.Ultimate, SkillMod.devour) && inStorm(w, x, z, w.enemies.radius[i]!)) {
    giveLife(w, s.maxHp * MODS.devour.killHeal);
  }
}

// --------------------------------------------------------------------------------------------- statuses and reactions

/**
 * Gives enemy i a status (one Status bit) for `seconds`. `power`: Chill = build-up towards a freeze, Burn and Bleed =
 * damage per second, otherwise unused. What an elite or a boss resists of a freeze or stun fills its stagger bar.
 */
export function applyStatus(w: World, i: number, status: number, seconds: number, power: number): void {
  const e = w.enemies;
  if (e.life[i] !== Life.Alive || !(seconds > 0)) return;
  const tier = e.tier[i]!;
  switch (status) {
    case Status.Chill:
      e.chill[i] = Math.max(e.chill[i]!, seconds);
      if (e.freeze[i]! > 0) break;
      e.frost[i] = e.frost[i]! + power * STATUS.frostTaken[tier]!;
      if (e.frost[i]! >= STATUS.chillToFreeze) hold(w, i, Status.Frozen, STATUS.freezeSeconds);
      break;
    case Status.Frozen:
    case Status.Stun:
      hold(w, i, status, seconds);
      break;
    case Status.Burn:
      if (e.burn[i]! <= 0) e.burnT[i] = STATUS.burnTick;
      e.burn[i] = Math.max(e.burn[i]!, seconds);
      e.burnDps[i] = Math.max(e.burnDps[i]!, power);
      break;
    case Status.Bleed: {
      // A new wound adds to what is still owed instead of replacing it.
      if (e.bleed[i]! <= 0) e.bleedT[i] = STATUS.bleedTick;
      const owed = e.bleed[i]! * e.bleedDps[i]! + seconds * power;
      e.bleed[i] = Math.max(e.bleed[i]!, seconds);
      e.bleedDps[i] = owed / e.bleed[i]!;
      break;
    }
    case Status.Vulnerable:
      e.vulnerable[i] = Math.max(e.vulnerable[i]!, seconds);
      break;
  }
  mirrorStatus(w, i);
}

/** Freeze or stun, shortened by tier. */
function hold(w: World, i: number, status: number, seconds: number): void {
  const e = w.enemies;
  const kept = STATUS.control[e.tier[i]!]!;
  if (status === Status.Frozen) e.frost[i] = 0;
  if (kept < 1) addStagger(w, i, (1 - kept) * seconds * STATUS.controlToStagger);
  if (kept <= 0) return;
  if (status === Status.Frozen) e.freeze[i] = Math.max(e.freeze[i]!, seconds * kept);
  else e.stun[i] = Math.max(e.stun[i]!, seconds * kept);
  helpless(w, i);
}

/** Puts an enemy into the Stun state for as long as its freeze or stun lasts; the wind-up it was in is lost. */
function helpless(w: World, i: number): void {
  const e = w.enemies;
  const seconds = Math.max(e.freeze[i]!, e.stun[i]!);
  if (e.state[i] !== EnemyState.Stun) {
    interrupt(w, i);
    e.stateT[i] = 0;
    // A frozen body keeps the pose it was caught in.
    if (e.freeze[i]! <= 0) {
      e.anim[i] = Anim.Stun;
      e.animT[i] = 0;
    }
  }
  e.state[i] = EnemyState.Stun;
  e.stateDur[i] = e.stateT[i]! + seconds;
}

/** True when the Last Nail would end enemy i now. */
export function nailReady(w: World, i: number): boolean {
  const e = w.enemies;
  if (e.life[i] !== Life.Alive || e.tier[i] !== Tier.Elite || e.state[i] === EnemyState.Spawn) return false;
  const below = e.status[i]! & Status.Staggered ? NAIL.belowOpen : NAIL.below;
  return e.hp[i]! < e.maxHp[i]! * below * (wears(w, SetId.nails) ? SETS.nails.below : 1) * (keeps(w, Light.Hangman) ? CANDLES.hangman.below : 1);
}

/** Fills the stagger bar of elites and bosses. True when this filled it: the enemy is open now. */
function addStagger(w: World, i: number, amount: number): boolean {
  const e = w.enemies;
  const tier = e.tier[i]!;
  if (tier < Tier.Elite || amount <= 0 || e.life[i] !== Life.Alive || e.state[i] === EnemyState.Cutscene || e.status[i]! & Status.Staggered) return false;
  const boss = tier === Tier.Boss;
  e.stagger[i] = e.stagger[i]! + (boss ? amount / BOSS.staggerPerBar : amount);
  if (e.stagger[i]! < 1) return false;
  const seconds = boss ? BOSS.staggerSeconds : STATUS.staggerSeconds;
  e.stagger[i] = 1;
  e.stun[i] = Math.max(e.stun[i]!, seconds);
  e.vulnerable[i] = Math.max(e.vulnerable[i]!, seconds);
  e.status[i] = e.status[i]! | Status.Staggered;
  helpless(w, i);
  mirrorStatus(w, i);
  if (boss) w.events.push(Ev.BossStagger, i, 0, e.x[i]!, e.z[i]!, 0, 0, seconds);
  return true;
}

/** Elemental reactions of a hit. Runs before the damage, because a kill wipes the statuses it looks for. */
function react(w: World, i: number, amount: number, dtype: number, flags: number): void {
  const e = w.enemies;
  if (flags & HitFlag.Heavy && e.freeze[i]! > 0 && ready(w, i, Reaction.Shatter)) {
    e.freeze[i] = 0;
    e.frost[i] = 0;
    trigger(w, i, Reaction.Shatter, REACTION.shatter.radius, amount * REACTION.shatter.share, DamageType.Frost);
  }
  if (dtype === DamageType.Fire && e.chill[i]! > 0 && ready(w, i, Reaction.Thermal)) {
    e.chill[i] = 0;
    e.frost[i] = 0;
    trigger(w, i, Reaction.Thermal, REACTION.thermal.radius, amount * REACTION.thermal.share, DamageType.Fire);
  }
  if (flags & HitFlag.Overpower && e.bleed[i]! > 0 && ready(w, i, Reaction.Hemorrhage)) {
    const owed = e.bleed[i]! * e.bleedDps[i]!;
    e.bleed[i] = 0;
    e.bleedDps[i] = 0;
    trigger(w, i, Reaction.Hemorrhage, REACTION.hemorrhage.radius, owed * REACTION.hemorrhage.rest, DamageType.Bleed);
  }
  if (flags & HitFlag.Crit && e.burn[i]! > 0 && e.vulnerable[i]! > 0 && ready(w, i, Reaction.Detonate)) {
    e.burn[i] = 0;
    e.burnDps[i] = 0;
    trigger(w, i, Reaction.Detonate, REACTION.detonate.radius, amount * REACTION.detonate.share, DamageType.Fire);
  }
  mirrorStatus(w, i);
}

const ready = (w: World, i: number, id: number): boolean => w.enemies.reactCd[i * REACTION_COUNT + id]! <= 0;

function trigger(w: World, i: number, id: number, radius: number, amount: number, dtype: number): void {
  const e = w.enemies;
  e.reactCd[i * REACTION_COUNT + id] = REACTION.cooldown;
  w.events.push(Ev.Reaction, i, id, e.x[i]!, e.z[i]!, 0, 0, radius, amount);
  spawnBurst(w, e.x[i]!, e.z[i]!, radius, amount, dtype, REACTION.delay, REACTION.knock, Source.Reaction + id);
}

/** EnemyPool.status is what the views see; the timers are the truth. */
function mirrorStatus(w: World, i: number): void {
  const e = w.enemies;
  let bits = e.status[i]! & (Status.Pulled | Status.Staggered);
  if (e.chill[i]! > 0) bits |= Status.Chill;
  if (e.freeze[i]! > 0) bits |= Status.Frozen;
  if (e.burn[i]! > 0) bits |= Status.Burn;
  if (e.bleed[i]! > 0) bits |= Status.Bleed;
  if (e.vulnerable[i]! > 0) bits |= Status.Vulnerable;
  if (e.stun[i]! > 0) bits |= Status.Stun;
  else bits &= ~Status.Staggered;
  if (e.shield[i]! > 0) bits |= Status.Warded;
  e.status[i] = bits;
}

function clearStatuses(w: World, i: number): void {
  const e = w.enemies;
  e.chill[i] = e.frost[i] = e.freeze[i] = e.burn[i] = e.burnDps[i] = e.bleed[i] = e.bleedDps[i] = 0;
  e.vulnerable[i] = e.stun[i] = e.shield[i] = e.stagger[i] = e.status[i] = 0;
  e.reactCd.fill(0, i * REACTION_COUNT, (i + 1) * REACTION_COUNT);
}

const PULLED_BELOW = 1;

/** Runs status timers and damage over time of every living enemy, once per step after everything else. */
export function stepStatuses(w: World, dt: number): void {
  const e = w.enemies;
  if (e.used === 0) return;
  for (let i = 0; i < e.cap; i++) {
    if (e.life[i] === Life.Free) continue;
    if (e.flash[i]! > 0) e.flash[i] = Math.max(0, e.flash[i]! - COMBAT.flashDecay * dt);
    if (e.life[i] !== Life.Alive) continue;
    for (let k = i * REACTION_COUNT; k < (i + 1) * REACTION_COUNT; k++) if (e.reactCd[k]! > 0) e.reactCd[k] = e.reactCd[k]! - dt;
    if (e.chill[i]! > 0) e.chill[i] = Math.max(0, e.chill[i]! - dt);
    else if (e.frost[i]! > 0) e.frost[i] = Math.max(0, e.frost[i]! - STATUS.frostDecay * dt);
    if (e.freeze[i]! > 0) e.freeze[i] = Math.max(0, e.freeze[i]! - dt);
    if (e.vulnerable[i]! > 0) e.vulnerable[i] = Math.max(0, e.vulnerable[i]! - dt);
    if (e.stun[i]! > 0) {
      e.stun[i] = Math.max(0, e.stun[i]! - dt);
      // The bar empties while the enemy is open, and is ready to fill again when it closes.
      if (e.status[i]! & Status.Staggered) e.stagger[i] = clamp01(e.stun[i]! / (e.tier[i] === Tier.Boss ? BOSS.staggerSeconds : STATUS.staggerSeconds));
    }
    if (e.status[i]! & Status.Pulled && Math.hypot(e.kx[i]!, e.kz[i]!) < PULLED_BELOW) e.status[i] = e.status[i]! & ~Status.Pulled;
    if (e.burn[i]! > 0) {
      e.burn[i] = Math.max(0, e.burn[i]! - dt);
      e.burnT[i] = e.burnT[i]! - dt;
      if (e.burnT[i]! <= 1e-6) {
        e.burnT[i] = e.burnT[i]! + STATUS.burnTick;
        damageEnemy(w, i, e.burnDps[i]! * STATUS.burnTick, DamageType.Fire, HitFlag.Dot, 0, 0, 0, Source.Burn);
      }
      if (e.burn[i] === 0) e.burnDps[i] = 0;
    }
    if (e.bleed[i]! > 0 && e.life[i] === Life.Alive) {
      e.bleed[i] = Math.max(0, e.bleed[i]! - dt);
      e.bleedT[i] = e.bleedT[i]! - dt;
      if (e.bleedT[i]! <= 1e-6) {
        e.bleedT[i] = e.bleedT[i]! + STATUS.bleedTick;
        damageEnemy(w, i, e.bleedDps[i]! * STATUS.bleedTick, DamageType.Bleed, HitFlag.Dot, 0, 0, 0, Source.Bleed);
      }
      if (e.bleed[i] === 0) e.bleedDps[i] = 0;
    }
    if (e.life[i] === Life.Alive) mirrorStatus(w, i);
  }
}

// ------------------------------------------------------------------------------------------------------------- hero

/** Gives the hero a buff or renews it. */
export function grantBuff(w: World, id: number, seconds: number): void {
  const h = w.hero;
  if (h.dead || seconds <= h.buffs[id]!) return;
  h.buffs[id] = seconds;
  h.buffsMax[id] = seconds;
  w.events.push(Ev.Buff, id, 1, h.x, h.z, 0, 0, seconds);
}

export function endBuff(w: World, id: number): void {
  const h = w.hero;
  if (h.buffs[id]! <= 0) return;
  h.buffs[id] = 0;
  w.events.push(Ev.Buff, id, 0, h.x, h.z);
}

/** Chilled, Burning or Poisoned. `dps` is final damage per second before armour, `by` its blame code. */
export function debuffHero(w: World, id: number, seconds: number, dps: number, by = 0): void {
  const h = w.hero;
  if (h.dead || h.iframes > 0) return;
  if (h.burnDps === 0 && h.poisonDps === 0) h.dotT = HERO.dotTick;
  if (id === BuffId.Burning && dps > h.burnDps) {
    h.burnDps = dps;
    h.burnBy = by;
  } else if (id === BuffId.Poisoned && dps > h.poisonDps) {
    h.poisonDps = dps;
    h.poisonBy = by;
  }
  grantBuff(w, id, seconds);
}

/** Interrupts the hero for `seconds`. Poise keeps heavy blows from chaining; the ultimate cannot be interrupted. */
export function holdHero(w: World, seconds: number): void {
  const h = w.hero;
  if (h.dead || h.iframes > 0 || h.poise > 0 || h.state === HeroState.Evade || (h.state === HeroState.Attack && h.slot === Slot.Ultimate)) return;
  h.state = HeroState.Stagger;
  h.stateT = 0;
  h.stateDur = seconds;
  h.slot = -1;
  h.fired = 0;
  h.anim = Anim.Hit;
  h.animT = 0;
  h.pathLen = 0;
  h.poise = seconds + HERO.poise;
}

/** Shoves the hero along (dx, dz), any length. */
export function pushHero(w: World, dx: number, dz: number, speed: number): void {
  const h = w.hero;
  if (h.iframes > 0 || h.dead) return;
  const d = Math.sqrt(dx * dx + dz * dz);
  if (d < 1e-4) return;
  h.kx += (dx / d) * speed;
  h.kz += (dz / d) * speed;
}

export function giveLife(w: World, amount: number): void {
  const h = w.hero;
  if (h.dead) return;
  const share = (hasDungeonAffix(w, DungeonAffix.famine) ? DUNGEON.famine.healing : 1) * (keeps(w, Light.Sexton) ? CANDLES.sexton.healing : 1);
  h.hp = Math.min(w.stats.maxHp, h.hp + amount * share);
}

export function giveBarrier(w: World, amount: number, seconds: number): void {
  const h = w.hero;
  h.barrier = Math.min(w.stats.maxHp, Math.max(h.barrier, amount * (keeps(w, Light.Glassblower) ? CANDLES.glassblower.barrier : 1)));
  h.barrierT = Math.max(h.barrierT, seconds);
}

export function gainResource(w: World, amount: number): void {
  w.hero.resource = clamp(w.hero.resource + amount * w.stats.resourceGain, 0, w.stats.maxResource);
}

/** Resource price of a skill right now. */
export function skillCost(w: World, slot: number): number {
  const cost = SKILLS[w.hero.classId]![slot]?.cost ?? 0;
  if (slot === Slot.Core && w.hero.freeCoreT > 0) return 0;
  return hasDungeonAffix(w, DungeonAffix.heavyTithe) ? cost * DUNGEON.heavyTithe.cost : cost;
}

/**
 * Life that pays for what the resource lacks of the price of a skill: 0 = nothing is lacking, -1 = it cannot be paid. Only
 * The Tallow Mass burns life, and only for the core skill.
 */
export function lifePrice(w: World, slot: number): number {
  const h = w.hero;
  const cost = skillCost(w, slot);
  if (cost <= h.resource) return 0;
  if (slot !== Slot.Core || !wears(w, SetId.tallow)) return -1;
  const { maxHp } = w.stats;
  const life = maxHp * SETS.tallow.life * (1 - h.resource / cost);
  return h.hp - life >= maxHp * SETS.tallow.least ? life : -1;
}
export const canPay = (w: World, slot: number): boolean => lifePrice(w, slot) >= 0;

/** Share of damage that gets through ward and shroud. */
function guarded(w: World): number {
  const h = w.hero;
  if (h.buffs[BuffId.Aegis]! <= 0) return 1;
  const kept = 1 - SKILLS[h.classId]![Slot.Guard]!.p.reduction!;
  return h.classId === ClassId.Rimebinder && hasMod(w, Slot.Guard, SkillMod.iceArmor) ? kept * (1 - MODS.iceArmor.reduction) : kept;
}

/**
 * An enemy hit of `amount` (tier and difficulty included, armour not). HitFlag.Heavy staggers, HitFlag.Dot marks damage
 * over time. `attacker` is an enemy index or -1, `by` the blame code of the blow. Returns the damage dealt to barrier and
 * life, or -1 when evaded.
 */
export function damageHero(w: World, amount: number, attacker: number, flags: number, dtype: number = DamageType.Physical, by = 0): number {
  const h = w.hero;
  if (h.dead) return -1;
  if (h.iframes > 0) {
    if (amount > 0 && !(flags & HitFlag.Dot)) slipThrough(w);
    return -1;
  }
  if (w.debug.god || !(amount > 0) || (w.director.night && isDecided(w.director.night))) return 0;
  const s = w.stats;
  const e = w.enemies;
  const dot = (flags & HitFlag.Dot) !== 0;
  let taken = amount * (1 - s.damageReduction) * guarded(w);
  if (dtype !== DamageType.Physical) taken *= 1 - s.resist;
  taken *= w.help.damage;

  const absorbed = Math.min(h.barrier, taken);
  h.barrier -= absorbed;
  w.run.taken += Math.min(h.hp, taken - absorbed);
  h.hp -= taken - absorbed;
  if (absorbed >= taken) flags |= HitFlag.Blocked;
  const known = attacker >= 0 && e.life[attacker] === Life.Alive;
  let dx = 0;
  let dz = 0;
  if (known) {
    dx = h.x - e.x[attacker]!;
    dz = h.z - e.z[attacker]!;
    const d = Math.hypot(dx, dz);
    dx = d > 1e-4 ? dx / d : 0;
    dz = d > 1e-4 ? dz / d : 0;
  }
  if (!dot) h.flash = 1;
  w.events.push(Ev.HeroHit, attacker, dtype, h.x, h.z, dx, dz, taken, absorbed, flags);

  if (h.hp <= 0) {
    w.run.killer = by;
    die(w);
    return taken;
  }
  const rites = LEGENDARY.lastRites;
  if (hasPower(w, LegendaryPower.lastRites) && h.lastRitesCd <= 0 && h.hp < s.maxHp * rites.below) {
    h.lastRitesCd = rites.cooldown;
    giveBarrier(w, s.maxHp * rites.barrier * s.barrierPower, BUFF.wardBarrierSeconds);
  }
  if (dot) return taken;
  if (hasDungeonAffix(w, DungeonAffix.bloodPrice)) debuffHero(w, BuffId.Burning, DUNGEON.bloodPrice.seconds, (amount * DUNGEON.bloodPrice.share) / DUNGEON.bloodPrice.seconds, blameAlso(by, BLOOD_PRICE));
  if (flags & HitFlag.Heavy) {
    pushHero(w, dx, dz, HERO.knock);
    holdHero(w, HERO.staggerTime);
  }
  if (known) answer(w, attacker, taken, dx, dz);
  return taken;
}

/** The first blow that goes through an evade may be answered. With The Drowned Choir it also gives the charge back and makes the core skill free for a while. */
function slipThrough(w: World): void {
  const h = w.hero;
  if (h.state !== HeroState.Evade || h.slipped) return;
  h.slipped = 1;
  h.answerT = ANSWER.seconds;
  w.events.push(Ev.Answer, -1, 0, h.x, h.z, h.dirX, h.dirZ, ANSWER.seconds);
  if (!wears(w, SetId.drowned)) return;
  h.freeCoreT = Math.max(h.freeCoreT, SETS.drowned.free);
  refill(h, Slot.Evade, 1);
}

/** Gives charges back at once. A full skill does not recover any further. */
export function refill(h: HeroSim, slot: number, charges: number): void {
  const max = h.chargesMax[slot]!;
  h.charges[slot] = Math.min(max, h.charges[slot]! + charges);
  if (h.charges[slot] === max) h.cooldown[slot] = 0;
}

const BLOOD_PRICE = Cause.Dungeon + Math.log2(DungeonAffix.bloodPrice);

/** What a landed blow does to the enemy that struck it: vampirism, thorns, the thorned ward. */
function answer(w: World, attacker: number, taken: number, dx: number, dz: number): void {
  const e = w.enemies;
  const h = w.hero;
  if (e.affix[attacker]! & Affix.Vampiric) e.hp[attacker] = Math.min(e.maxHp[attacker]!, e.hp[attacker]! + taken * AFFIX[Affix.Vampiric]!.heal!);
  const { thorns } = w.stats;
  const warded = h.classId === ClassId.Penitent && h.buffs[BuffId.Aegis]! > 0 && hasMod(w, Slot.Guard, SkillMod.thornedWard);
  const ward = warded ? typedWeapon(w, DamageType.Holy) * MODS.thornedWard.coef : 0;
  // One blow, so the larger half takes the credit.
  if (thorns + ward > 0) damageEnemy(w, attacker, thorns + ward, DamageType.Holy, 0, -dx, -dz, 0, ward > thorns ? skillSource(h.classId, Slot.Guard) : Source.Thorns);
}

export function die(w: World): void {
  const h = w.hero;
  h.hp = 0;
  h.barrier = 0;
  h.dead = 1;
  h.state = HeroState.Dead;
  h.stateT = 0;
  h.stateDur = HERO.respawnTime;
  h.slot = -1;
  h.anim = Anim.Death;
  h.animT = 0;
  h.vx = h.vz = h.kx = h.kz = 0;
  h.pathLen = h.walkDue = 0;
  h.bufferSlot = 0;
  h.targetEnemy = h.targetLoot = h.targetStation = h.targetBell = -1;
  h.targetLid = 0;
  h.burnDps = h.poisonDps = h.potionT = 0;
  h.killStreak = 0;
  for (let id = 0; id < h.buffs.length; id++) endBuff(w, id);
  w.run.deaths++;
  fallHere(w);
  w.events.push(Ev.HeroDeath, 0, 0, h.x, h.z);
}
