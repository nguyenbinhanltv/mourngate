import { TAU } from '../core/constants';
import { Affix, DamageType, EnemyState, EnemyType, HazardKind, HazardShape, Life, Status, Tier } from '../core/ids';
import { dist2, yawOf } from '../core/math';
import type { Rng } from '../core/rng';
import { DungeonAffix } from '../systems/tiers';
import { blowDamage, spawnEnemy } from './enemies';
import { freeHazard, hazardSpec, spawnHazard } from './hazards';
import { blame, Cause } from './ledger';
import { addWall, lineOfSight, nearestOpen, removeWall, wallStands, type Vec2 } from './nav';
import { AFFIX, AFFIX_RULES, DUNGEON, NAV } from './tuning';
import { AFFIX_SLOTS, type EnemyPool, type World } from './world';

/**
 * Powers of champions and elites, and the dungeon affixes that act on the ground. Every one of them warns with a hazard
 * wind-up. Hazards of an affix are `keep`: they go off even when their owner flinches or dies.
 */

export const AFFIX_BITS = [
  Affix.Frozen, Affix.Explosive, Affix.Vampiric, Affix.Waller, Affix.Hasted, Affix.Shielded, Affix.Plagued, Affix.Stormcaller,
] as const;
// The bits are computed, so the compiler cannot tell the rows of AFFIX apart: name them once.
type Row<K extends string> = Readonly<Record<K, number>>;
const FROSTBOUND = AFFIX[Affix.Frozen] as Row<'every' | 'windup' | 'radius' | 'count' | 'freeze' | 'damage'>;
const VOLATILE = AFFIX[Affix.Explosive] as Row<'every' | 'windup' | 'radius' | 'count' | 'damage'>;
const WALLER = AFFIX[Affix.Waller] as Row<'every' | 'windup' | 'duration' | 'width'>;
const WARDED = AFFIX[Affix.Shielded] as Row<'every' | 'shield' | 'duration'>;
const BLIGHTED = AFFIX[Affix.Plagued] as Row<'every' | 'windup' | 'radius' | 'duration' | 'dps'>;
const STORMCALLED = AFFIX[Affix.Stormcaller] as Row<'every' | 'windup' | 'radius' | 'count' | 'damage'>;
/** Movement and attack speed of a Hasted enemy. */
export const FRENZIED = AFFIX[Affix.Hasted] as Row<'speed' | 'attack'>;
/** Seconds between two casts, by affix bit index. 0 = always on. */
const PERIOD = [FROSTBOUND.every, VOLATILE.every, 0, WALLER.every, 0, WARDED.every, BLIGHTED.every, STORMCALLED.every] as const;
const SHIELD_SLOT = AFFIX_BITS.indexOf(Affix.Shielded);

const causeOf = (bit: number): number => Cause.Affix + Math.log2(bit);
const causeOfDungeon = (bit: number): number => Cause.Dungeon + Math.log2(bit);

const at: Vec2 = { x: 0, z: 0 };

/** Different affix bits for an enemy of `tier`. */
export function rollAffixes(rng: Rng, tier: number, difficulty: number): number {
  let left = AFFIX_RULES.count[tier]! + (tier === Tier.Elite && difficulty >= AFFIX_RULES.extraFrom ? 1 : 0);
  let bits = 0;
  while (left > 0) {
    const bit = rng.pick(AFFIX_BITS);
    if (bits & bit) continue;
    bits |= bit;
    left--;
  }
  return bits;
}

/** Sets the first cast times of a new enemy. */
export function primeAffixes(w: World, i: number): void {
  const e = w.enemies;
  if (e.affix[i] === 0) return;
  for (let k = 0; k < AFFIX_BITS.length; k++) {
    if (e.affix[i]! & AFFIX_BITS[k]!) e.affixCds[i * AFFIX_SLOTS + k] = PERIOD[k]! * w.rng.range(AFFIX_RULES.firstMin, AFFIX_RULES.firstMax);
  }
}

export function stepAffixes(w: World, i: number, dt: number): void {
  const e = w.enemies;
  for (let k = 0; k < AFFIX_BITS.length; k++) {
    if (!(e.affix[i]! & AFFIX_BITS[k]!) || PERIOD[k] === 0) continue;
    const slot = i * AFFIX_SLOTS + k;
    const before = e.affixCds[slot]!;
    e.affixCds[slot] = before - dt;
    if (k === SHIELD_SLOT) {
      const fades = WARDED.every - WARDED.duration;
      if (before > fades && e.affixCds[slot]! <= fades) e.shield[i] = 0;
    }
    if (e.affixCds[slot]! > 0 || !canCast(w, i)) continue;
    e.affixCds[slot] = PERIOD[k]!;
    cast(w, i, AFFIX_BITS[k]!);
  }
}

function canCast(w: World, i: number): boolean {
  const e = w.enemies;
  const h = w.hero;
  if (h.dead || e.state[i] === EnemyState.Spawn) return false;
  return dist2(e.x[i]!, e.z[i]!, h.x, h.z) < AFFIX_RULES.range * AFFIX_RULES.range && lineOfSight(w.nav, e.x[i]!, e.z[i]!, h.x, h.z);
}

function cast(w: World, i: number, bit: number): void {
  const e = w.enemies;
  const h = w.hero;
  if (bit === Affix.Shielded) e.shield[i] = e.maxHp[i]! * WARDED.shield;
  else if (bit === Affix.Waller) raiseWall(w, i);
  else if (bit === Affix.Frozen) {
    const a = FROSTBOUND;
    for (let n = 0; n < a.count; n++) {
      scatter(w, n);
      ground(w, i, causeOf(Affix.Frozen), HazardKind.FrostBomb, a.radius, a.windup, a.damage, DamageType.Frost, Status.Frozen, a.freeze);
    }
  } else if (bit === Affix.Explosive) {
    const a = VOLATILE;
    for (let n = 0; n < a.count; n++) {
      scatter(w, n);
      ground(w, i, causeOf(Affix.Explosive), HazardKind.VolatileOrb, a.radius, a.windup, a.damage, DamageType.Fire, 0, 0);
    }
  } else if (bit === Affix.Plagued) {
    const a = BLIGHTED;
    const s = hazardSpec(HazardKind.PoisonPool, HazardShape.Circle, 1, h.x, h.z, a.radius);
    s.windup = a.windup;
    s.dur = a.duration;
    s.tickEvery = AFFIX_RULES.poisonTick;
    s.damage = blowDamage(w, i, a.dps * AFFIX_RULES.poisonTick);
    s.dtype = DamageType.Poison;
    s.owner = i;
    s.by = blame(w, i, causeOf(Affix.Plagued));
    s.keep = true;
    spawnHazard(w, s);
  } else if (bit === Affix.Stormcaller) {
    const a = STORMCALLED;
    for (let n = 0; n < a.count; n++) {
      scatter(w, n);
      ground(w, i, causeOf(Affix.Stormcaller), HazardKind.LightningMark, a.radius, a.windup + n * AFFIX_RULES.stormGap, a.damage, DamageType.Shadow, 0, 0);
    }
  }
}

/** Target of the n-th area of a cast: the first under the hero, the others around him. */
function scatter(w: World, n: number): void {
  at.x = w.hero.x;
  at.z = w.hero.z;
  if (n === 0) return;
  const a = w.rng.range(0, TAU);
  const d = w.rng.range(AFFIX_RULES.scatterMin, AFFIX_RULES.scatterMax);
  at.x += Math.sin(a) * d;
  at.z += Math.cos(a) * d;
}

function ground(w: World, owner: number, cause: number, kind: number, r: number, windup: number, damage: number, dtype: number, status: number, statusTime: number): void {
  const s = hazardSpec(kind, HazardShape.Circle, 1, at.x, at.z, r);
  s.windup = windup;
  s.damage = blowDamage(w, owner, damage);
  s.dtype = dtype;
  // The row of a corpse may soon belong to somebody else.
  s.owner = w.enemies.life[owner] === Life.Alive ? owner : -1;
  s.by = blame(w, owner, cause);
  s.keep = true;
  s.weight = 1;
  s.status = status;
  s.statusTime = statusTime;
  spawnHazard(w, s);
}

/** A wall behind the hero, across the line from the caster: behind the place where he will be when it stands, or a running hero slips past. */
function raiseWall(w: World, i: number): void {
  const a = WALLER;
  const h = w.hero;
  const yaw = yawOf(h.x - w.enemies.x[i]!, h.z - w.enemies.z[i]!);
  const along = yaw + Math.PI / 2;
  const cx = h.x + h.vx * a.windup + Math.sin(yaw) * AFFIX_RULES.wallBehind;
  const cz = h.z + h.vz * a.windup + Math.cos(yaw) * AFFIX_RULES.wallBehind;
  const s = hazardSpec(HazardKind.WardWall, HazardShape.Rect, 1, cx - Math.sin(along) * (a.width / 2), cz - Math.cos(along) * (a.width / 2), a.width);
  s.r2 = AFFIX_RULES.wallDepth;
  s.yaw = along;
  s.windup = a.windup;
  s.dur = a.duration;
  s.owner = i;
  s.keep = true;
  spawnHazard(w, s);
}

/** Hazard index behind each temporary wall of the nav grid, -1 = none. */
export const createWalls = (): Int16Array => new Int16Array(NAV.walls).fill(-1);

/** Makes WardWall hazards solid while they stand. */
export function stepWalls(w: World): void {
  const h = w.hazards;
  const { walls } = w.director;
  for (let k = 0; k < walls.length; k++) {
    const at = walls[k]!;
    if (at < 0) continue;
    if (h.active[at] && h.kind[at] === HazardKind.WardWall && h.fired[at]) {
      if (wallStands(w.nav, k)) continue;
      // It left a body no room and gave way.
      freeHazard(w, at);
    }
    removeWall(w.nav, k);
    walls[k] = -1;
  }
  if (h.used === 0) return;
  for (let i = 0; i < h.cap; i++) {
    if (!h.active[i] || h.kind[i] !== HazardKind.WardWall || !h.fired[i] || walls.includes(i)) continue;
    const half = h.r[i]! / 2;
    const id = addWall(w.nav, h.x[i]! + Math.sin(h.yaw[i]!) * half, h.z[i]! + Math.cos(h.yaw[i]!) * half, h.yaw[i]!, h.r2[i]!, half);
    if (id >= 0) walls[id] = i;
  }
}

/** First step of a corpse: death bombs, and whether it will rise again. */
export function onEnemyDeath(w: World, i: number): void {
  const e = w.enemies;
  at.x = e.x[i]!;
  at.z = e.z[i]!;
  if (e.affix[i]! & Affix.Explosive) {
    const a = VOLATILE;
    ground(w, i, causeOf(Affix.Explosive), HazardKind.VolatileOrb, a.radius, a.windup, a.damage, DamageType.Fire, 0, 0);
  }
  e.ai3[i] = 0;
  if (e.type[i] === EnemyType.Boss || e.tier[i] !== Tier.Normal) return;
  const { affixes } = w.tier;
  if (affixes & DungeonAffix.volatileDead && w.rng.chance(DUNGEON.volatileDead.chance)) {
    const a = DUNGEON.volatileDead;
    ground(w, i, causeOfDungeon(DungeonAffix.volatileDead), HazardKind.VolatileOrb, a.radius, a.windup, a.damage, DamageType.Fire, 0, 0);
  }
  if (affixes & DungeonAffix.thinVeil && e.phase[i] !== RISEN && w.rng.chance(DUNGEON.thinVeil.chance)) e.ai3[i] = 1;
}
/** EnemyPool.phase of a husk that already came back once. */
const RISEN = 1;

/** Thin Veil: the marked corpse climbs out again as a weaker husk. */
export function stepRising(w: World, i: number): void {
  const e = w.enemies;
  if (e.ai3[i] === 0 || e.deathT[i]! < DUNGEON.thinVeil.delay) return;
  e.ai3[i] = 0;
  const n = spawnEnemy(w, EnemyType.Husk, e.x[i]!, e.z[i]!, Tier.Normal, 0, -1, true);
  if (n < 0) return;
  e.phase[n] = RISEN;
  e.hp[n] = e.maxHp[n] = e.maxHp[n]! * DUNGEON.thinVeil.life;
}

/** Dungeon affixes that strike at the hero on their own while anything hunts him. */
export function stepDungeonAffixes(w: World, dt: number): void {
  const { affixes, damage } = w.tier;
  if (!(affixes & (DungeonAffix.coldFloors | DungeonAffix.huntingStorm)) || w.hero.dead || !hunted(w.enemies)) return;
  const d = w.director;
  const h = w.hero;
  if (affixes & DungeonAffix.coldFloors && (d.frostT -= dt) <= 0) {
    const a = DUNGEON.coldFloors;
    d.frostT = a.every;
    const s = hazardSpec(HazardKind.FrostBomb, HazardShape.Circle, 1, h.x, h.z, a.radius);
    s.windup = a.windup;
    s.damage = a.damage * damage;
    s.dtype = DamageType.Frost;
    s.status = Status.Chill;
    s.statusTime = a.chill;
    s.weight = 1;
    s.by = blame(w, -1, causeOfDungeon(DungeonAffix.coldFloors));
    spawnHazard(w, s);
  }
  if (affixes & DungeonAffix.huntingStorm && (d.stormT -= dt) <= 0) {
    const a = DUNGEON.huntingStorm;
    d.stormT = a.every;
    at.x = h.x + h.vx * a.lead;
    at.z = h.z + h.vz * a.lead;
    nearestOpen(w.nav, at.x, at.z, h.radius, at);
    const s = hazardSpec(HazardKind.LightningMark, HazardShape.Circle, 1, at.x, at.z, a.radius);
    s.windup = a.windup;
    s.damage = a.damage * damage;
    s.dtype = DamageType.Shadow;
    s.weight = 1;
    s.by = blame(w, -1, causeOfDungeon(DungeonAffix.huntingStorm));
    spawnHazard(w, s);
  }
}

function hunted(e: EnemyPool): boolean {
  if (e.alive === 0) return false;
  for (let i = 0; i < e.cap; i++) if (e.life[i] === Life.Alive && e.state[i] !== EnemyState.Idle && e.state[i] !== EnemyState.Spawn) return true;
  return false;
}
