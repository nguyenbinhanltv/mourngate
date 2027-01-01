import type { ContractDef, LevelDef } from '@/contracts/level';
import { Ev } from '../core/events';
import { BellState, ContractBeat, ContractEnd, ContractKind, ContractState, EnemyType, Life, Purse, Tier } from '../core/ids';
import { dist2 } from '../core/math';
import { bossUp, GroupState, noticed } from './director';
import { freeEnemy, spawnEnemy } from './enemies';
import { BELL, CONTRACT, DIRECTOR } from './tuning';
import { CONTRACT_GROUP, type ContractSim, type World } from './world';

/**
 * Contracts of the ringers (docs/contracts.md): the one optional task of an undervault. Nobody accepts it, doing it is
 * taking it. stepContract looks once a step, after the bells, whether it is kept, lost or has moved on; the rest are
 * questions that kill(), the hero and the views ask. The ringers pay out of the last chest, so that nobody is better off going
 * home early.
 */

const BODIES = 3;
/** Between the seeds of two bodies: no two look alike. */
const GOLDEN_SHARE = 0.618034;
const EPS = 1e-6;
/** ContractSim.down: he lies; the rope has pulled him up already and he waits for a free row. */
const FALLEN = 1;
const PULLED = 2;

export function createContract(level: LevelDef): ContractSim {
  const f32 = (): Float32Array => new Float32Array(BODIES);
  const first = level.contract?.seed ?? 0;
  return {
    state: ContractState.Open, count: 0, clock: 0, clockMax: 0, awake: 0, bodies: 0,
    who: new Int16Array(BODIES).fill(-1), down: new Uint8Array(BODIES), x: f32(), z: f32(),
    paid: 0, last: 0, owedSigils: 0, owedAsh: 0, owedBursts: 0, buried: 0, seeds: f32().map((_, k) => (first + k * GOLDEN_SHARE) % 1),
  };
}

// --------------------------------------------------------------------------------------------------------------- step

export function stepContract(w: World, dt: number): void {
  const def = w.level.contract;
  if (!def || over(w)) return;
  if (isKept(w, def)) keep(w, def);
  else if (w.contract.awake && w.hero.dead) heroFell(w, def);
  else if (bossUp(w.director)) lose(w, def, ContractEnd.GreatEnemy);
  else if (def.kind === ContractKind.Toll) stepToll(w, def);
  else if (def.kind === ContractKind.Lid) stepLid(w, def);
  else if (def.kind === ContractKind.Rope) stepRope(w, def, dt);
  else stepGrave(w, def, dt);
}

const over = (w: World): boolean => w.contract.state >= ContractState.Kept;

function isKept(w: World, def: ContractDef): boolean {
  const c = w.contract;
  if (def.kind === ContractKind.Toll) return c.count >= CONTRACT.toll.goal;
  if (def.kind === ContractKind.Grave && !lies(c, def)) return false;
  for (let k = 0; k < c.bodies; k++) if (!c.down[k]) return false;
  return c.bodies > 0;
}

/** What he gets for it waits in the last chest. */
function keep(w: World, def: ContractDef): void {
  const c = w.contract;
  const { ash, perTier, sigils, rich, richFrom } = CONTRACT.purse;
  const purse = purseNow(w);
  const toll = def.kind === ContractKind.Toll;
  const x = toll ? w.hero.x : c.x[c.last]!;
  const z = toll ? w.hero.z : c.z[c.last]!;
  c.owedSigils = (w.tier.index >= richFrom ? rich : sigils)[purse]!;
  c.owedAsh = ash[purse]! + perTier[purse]! * w.tier.index;
  // Nobody of rank has to fall for that one.
  c.owedBursts = toll ? 1 : 0;
  sink(w);
  c.state = ContractState.Kept;
  w.events.push(Ev.Contract, def.kind, c.state, x, z, 0, 0, purse);
}

/** The named one shuts his lid for good. The others only sink, and sleep at their place again: that is one more rise. */
function heroFell(w: World, def: ContractDef): void {
  if (def.kind === ContractKind.Lid) {
    lose(w, def, ContractEnd.HeroFell);
    return;
  }
  sink(w);
  w.contract.count++;
  turnTo(w, def, ContractState.Open, def.x, def.z);
}

function lose(w: World, def: ContractDef, why: number): void {
  const { x, z } = def.kind === ContractKind.Toll ? w.hero : def;
  sink(w);
  w.contract.state = ContractState.Lost;
  w.events.push(Ev.Contract, def.kind, ContractState.Lost, x, z, 0, 0, why);
}

function turnTo(w: World, def: ContractDef, state: number, x: number, z: number): void {
  w.contract.state = state;
  w.events.push(Ev.Contract, def.kind, state, x, z);
}

// ---------------------------------------------------------------------------------------------------------- One Toll

/** Runs while a bell is called or holds. A second bell takes over within its stroke, so the count goes on. */
function stepToll(w: World, def: ContractDef): void {
  const c = w.contract;
  const h = w.hero;
  if (w.bells.at >= 0) {
    const { x, z } = w.level.bells![w.bells.at]!;
    if (c.state === ContractState.Open) turnTo(w, def, ContractState.Running, x, z);
    return;
  }
  // Asked while open as well: a hero who falls in the very step of the stroke silences the bell before it was seen to run.
  if (nextBell(w, def) < 0) {
    lose(w, def, ContractEnd.NoBell);
    return;
  }
  const dead = c.count;
  c.count = 0;
  if (c.state !== ContractState.Running) return;
  w.events.push(Ev.ContractBeat, ContractBeat.Silent, 0, h.x, h.z, 0, 0, dead);
  turnTo(w, def, ContractState.Open, h.x, h.z);
}

/** The bell the ringers mean while it waits for its stroke, then the closest other one that does, or -1. */
function nextBell(w: World, def: ContractDef): number {
  const { state } = w.bells;
  if (state[def.bell] === BellState.Unrung) return def.bell;
  let next = -1;
  let best = Infinity;
  for (let i = 0; i < state.length; i++) {
    const { x, z } = w.level.bells![i]!;
    const d = dist2(w.hero.x, w.hero.z, x, z);
    if (state[i] !== BellState.Unrung || d >= best) continue;
    best = d;
    next = i;
  }
  return next;
}

// --------------------------------------------------------------------------------------------------------- the bodies

/**
 * Body k climbs out at (x, z), or stands there asleep. It keeps its own seed, so it is the same man however often he comes.
 * `strength`: share of the usual life of his type. False when the pool is full.
 */
function place(w: World, k: number, type: number, tier: number, gifts: number, x: number, z: number, strength: number, ambush: boolean): boolean {
  const c = w.contract;
  const e = w.enemies;
  const i = spawnEnemy(w, type, x, z, tier, gifts, CONTRACT_GROUP, ambush);
  if (i < 0) return false;
  e.seed[i] = c.seeds[k]!;
  e.maxHp[i] = e.maxHp[i]! * strength;
  e.hp[i] = e.maxHp[i]!;
  // In a full pool it is the row of a corpse, and that may have been one of the other two.
  for (let other = 0; other < BODIES; other++) if (c.who[other] === i) c.who[other] = -1;
  c.who[k] = i;
  c.down[k] = 0;
  c.x[k] = e.x[i]!;
  c.z[k] = e.z[i]!;
  return true;
}

/** Notes where they stand. The row of a corpse may belong to somebody else by now. */
function follow(w: World): void {
  const c = w.contract;
  const e = w.enemies;
  for (let k = 0; k < c.bodies; k++) {
    const i = c.who[k]!;
    if (i < 0) continue;
    if (c.down[k]) {
      if (!isCorpse(w, k)) c.who[k] = -1;
      continue;
    }
    c.x[k] = e.x[i]!;
    c.z[k] = e.z[i]!;
  }
}

function isCorpse(w: World, k: number): boolean {
  const e = w.enemies;
  const i = w.contract.who[k]!;
  return i >= 0 && e.life[i] === Life.Dying && e.group[i] === CONTRACT_GROUP && e.seed[i] === w.contract.seeds[k];
}

/** Whoever still stands goes back into the ground: no death, no loot. */
function sink(w: World): void {
  const c = w.contract;
  for (let k = 0; k < c.bodies; k++) if (!c.down[k]) freeEnemy(w, c.who[k]!);
  c.who.fill(-1);
  c.down.fill(0);
  c.bodies = c.awake = c.clock = c.clockMax = 0;
}

/** Which body of the contract enemy i is, or -1. */
function bodyOf(w: World, i: number): number {
  const c = w.contract;
  if (w.enemies.group[i] !== CONTRACT_GROUP) return -1;
  for (let k = 0; k < c.bodies; k++) if (c.who[k] === i) return k;
  return -1;
}

// ---------------------------------------------------------------------------------------------------- The Nailed Lid

/** A nail falls for every so many packs laid to rest, until the lid is open. */
function stepLid(w: World, def: ContractDef): void {
  const c = w.contract;
  if (c.bodies > 0) {
    follow(w);
    return;
  }
  const { groupState } = w.director;
  c.buried = 0;
  for (let g = 0; g < groupState.length; g++) if (groupState[g] === GroupState.Dead) c.buried++;
  while (c.count < CONTRACT.lid.nails && c.buried >= def.every * (c.count + 1)) {
    c.count++;
    w.events.push(Ev.ContractBeat, ContractBeat.Nail, c.count, def.x, def.z, 0, 0, Math.max(0, packsToNail(w)));
  }
}

/** True while the coffin waits. A great enemy lets nobody else rise. */
export const canOpenLid = (w: World): boolean =>
  w.level.contract?.kind === ContractKind.Lid && w.contract.state === ContractState.Open && !w.hero.dead && !bossUp(w.director);

/** The named one climbs out in front of his coffin, or behind it when the hero stands there. Without a free row the lid stays shut. */
export function openLid(w: World): void {
  if (!canOpenLid(w)) return;
  const c = w.contract;
  const def = w.level.contract!;
  const { life, perNail, gifts, size, out } = CONTRACT.lid;
  const dx = Math.sin(def.rotY) * out;
  const dz = Math.cos(def.rotY) * out;
  const side = dist2(w.hero.x, w.hero.z, def.x + dx, def.z + dz) < BELL.riseFrom * BELL.riseFrom ? -1 : 1;
  let bits = 0;
  for (let k = 0; k < gifts[c.count]!; k++) bits |= def.gifts[k]!;
  const strength = life[w.tier.index]! * (1 + perNail * c.count);
  if (!place(w, 0, EnemyType.Oathbound, Tier.Elite, bits, def.x + dx * side, def.z + dz * side, strength, true)) return;
  const he = c.who[0]!;
  w.enemies.scale[he] = w.enemies.scale[he]! * (1 + size * c.count);
  c.bodies = c.awake = 1;
  turnTo(w, def, ContractState.Running, def.x, def.z);
}

// ------------------------------------------------------------------------------------------------ Three on One Rope

/** By body: two soldiers in front and a votary behind them. */
const ROPED = [EnemyType.Oathbound, EnemyType.Oathbound, EnemyType.Votary] as const;

/** They come and go with the hero like any pack that sleeps. Awake they are never forgotten. */
function stepRope(w: World, def: ContractDef, dt: number): void {
  const c = w.contract;
  const far = Math.sqrt(dist2(w.hero.x, w.hero.z, def.x, def.z));
  if (c.bodies === 0) {
    if (!w.hero.dead && far < CONTRACT.rope.place && w.enemies.alive + BODIES <= DIRECTOR.maxAlive) tieUp(w, def);
    return;
  }
  follow(w);
  if (!c.awake) {
    if (far > DIRECTOR.forgetAt) sink(w);
    if (!noticed(w, def.x, def.z, CONTRACT.rope.trigger, far)) return;
    c.awake = 1;
  }
  if (c.state === ContractState.Open) turnTo(w, def, ContractState.Running, def.x, def.z);
  stepClock(w, dt);
}

/** Puts all three to sleep at the corners of a triangle, or none of them. */
function tieUp(w: World, def: ContractDef): void {
  const c = w.contract;
  const { side } = CONTRACT.rope;
  const sin = Math.sin(def.rotY);
  const cos = Math.cos(def.rotY);
  for (let k = 0; k < BODIES; k++) {
    const across = k === 2 ? 0 : (k - 0.5) * side;
    const along = (k === 2 ? -1 : 0.5) * side * Math.sqrt(1 / 3);
    if (!placeRoped(w, k, def.x + cos * across + sin * along, def.z - sin * across + cos * along, false)) {
      sink(w);
      return;
    }
    c.bodies = k + 1;
  }
}

const placeRoped = (w: World, k: number, x: number, z: number, ambush: boolean): boolean =>
  place(w, k, ROPED[k]!, Tier.Champion, w.level.contract!.gifts[k]!, x, z, CONTRACT.rope.life[w.tier.index]!, ambush);

/** The first who falls starts it. When it has run out, everybody who lies comes up again. */
function stepClock(w: World, dt: number): void {
  const c = w.contract;
  if (c.clock > 0) {
    c.clock -= dt;
    if (c.clock <= EPS) pull(w);
  } else if (countDown(c, FALLEN) > 0) {
    c.clock = c.clockMax = CONTRACT.rope.clock[w.tier.index]!;
    w.events.push(Ev.ContractBeat, ContractBeat.Fall, c.count, c.x[c.last]!, c.z[c.last]!, 0, 0, c.clockMax);
  }
  for (let k = 0; k < c.bodies; k++) if (c.down[k] === PULLED) raise(w, k);
}

function pull(w: World): void {
  const c = w.contract;
  const lying = countDown(c, FALLEN);
  for (let k = 0; k < c.bodies; k++) if (c.down[k]) c.down[k] = PULLED;
  c.clock = c.clockMax = 0;
  c.count++;
  w.events.push(Ev.ContractBeat, ContractBeat.Rise, c.count, c.x[c.last]!, c.z[c.last]!, 0, 0, lying);
}

function countDown(c: ContractSim, how: number): number {
  let n = 0;
  for (let k = 0; k < c.bodies; k++) if (c.down[k] === how) n++;
  return n;
}

/** He climbs out where he fell, out of the row of his own corpse if nobody has taken it. Without a free row he waits for the next step. */
function raise(w: World, k: number): void {
  const c = w.contract;
  const e = w.enemies;
  if (isCorpse(w, k)) freeEnemy(w, c.who[k]!);
  c.who[k] = -1;
  const grave = w.level.contract!.kind === ContractKind.Grave;
  if (!(grave ? placeHauler(w, c.x[k]!, c.z[k]!, true) : placeRoped(w, k, c.x[k]!, c.z[k]!, true))) return;
  e.hp[c.who[k]!] = e.maxHp[c.who[k]!]! * (grave ? CONTRACT.grave : CONTRACT.rope).rise;
}

// ----------------------------------------------------------------------------------------------------- An Open Grave

/** True while he is where he can be laid to rest, on his feet or not. */
export function inGrave(w: World): boolean {
  const def = w.level.contract;
  return def?.kind === ContractKind.Grave && w.contract.bodies > 0 && lies(w.contract, def);
}
const lies = (c: ContractSim, def: ContractDef): boolean => dist2(c.x[0]!, c.z[0]!, def.x, def.z) <= CONTRACT.grave.reach * CONTRACT.grave.reach;

/** He comes and goes with the hero like the three on the rope, and awake he is never forgotten either. */
function stepGrave(w: World, def: ContractDef, dt: number): void {
  const c = w.contract;
  const from = def.from!;
  const { place: near, trigger, rises, clock } = CONTRACT.grave;
  const far = Math.sqrt(dist2(w.hero.x, w.hero.z, from.x, from.z));
  if (c.bodies === 0) {
    if (!w.hero.dead && far < near && w.enemies.alive < DIRECTOR.maxAlive && placeHauler(w, from.x, from.z, false)) c.bodies = 1;
    return;
  }
  follow(w);
  if (!c.awake) {
    if (far > DIRECTOR.forgetAt) sink(w);
    if (!noticed(w, from.x, from.z, trigger, far)) return;
    c.awake = 1;
  }
  if (c.state === ContractState.Open) turnTo(w, def, ContractState.Running, from.x, from.z);
  if (c.clock > 0) {
    c.clock -= dt;
    if (c.clock <= EPS) pull(w);
  } else if (c.down[0] === FALLEN) {
    if (c.count >= rises) {
      lose(w, def, ContractEnd.Astray);
      return;
    }
    c.clock = c.clockMax = clock;
    w.events.push(Ev.ContractBeat, ContractBeat.Fall, c.count, c.x[0]!, c.z[0]!, 0, 0, clock);
  }
  if (c.down[0] === PULLED) raise(w, 0);
}

const placeHauler = (w: World, x: number, z: number, ambush: boolean): boolean =>
  place(w, 0, EnemyType.Hauler, Tier.Champion, 0, x, z, CONTRACT.grave.life[w.tier.index]!, ambush);

// ------------------------------------------------------------------------------------------------- asked by the sim

/** Share of its usual damage a blow of enemy i does. */
export function blowShare(w: World, i: number): number {
  const kind = w.enemies.group[i] === CONTRACT_GROUP ? w.level.contract?.kind : undefined;
  return kind === ContractKind.Rope ? CONTRACT.rope.blow[w.tier.index]! : kind === ContractKind.Grave ? CONTRACT.grave.blow[w.tier.index]! : 1;
}

/** Share of his usual speed enemy i walks with. */
export const paceShare = (w: World, i: number): number =>
  w.enemies.group[i] === CONTRACT_GROUP && w.level.contract?.kind === ContractKind.Grave ? CONTRACT.grave.pace : 1;

/** Share of its usual experience enemy i gives. */
export const xpShare = (w: World, i: number): number =>
  w.enemies.group[i] === CONTRACT_GROUP && w.level.contract?.kind === ContractKind.Lid ? 1 + CONTRACT.lid.xp * w.contract.count : 1;

/** False for a body that has fallen before and got up: no experience and no loot for it a second time. */
export function firstFall(w: World, i: number): boolean {
  const k = bodyOf(w, i);
  return k < 0 || (w.contract.paid & (1 << k)) === 0;
}

/** Enemy i fell, by any hand. */
export function contractHearsDeath(w: World, i: number): void {
  const c = w.contract;
  if (!w.level.contract || over(w)) return;
  if (w.level.contract.kind === ContractKind.Toll) {
    if (w.bells.at >= 0) c.count++;
    return;
  }
  const k = bodyOf(w, i);
  if (k < 0) return;
  c.down[k] = FALLEN;
  c.awake = 1;
  c.paid |= 1 << k;
  c.last = k;
  c.x[k] = w.enemies.x[i]!;
  c.z[k] = w.enemies.z[i]!;
}

// ------------------------------------------------------------------------------------------------- asked by the views

/** The Purse he would get now. */
export function purseNow(w: World): number {
  const { count } = w.contract;
  const kind = w.level.contract?.kind;
  if (kind === ContractKind.Rope || kind === ContractKind.Grave) return count === 0 ? Purse.Full : Purse.Thin;
  if (kind !== ContractKind.Lid) return Purse.Full;
  return count === 0 ? Purse.Thin : count < CONTRACT.lid.nails ? Purse.Full : Purse.Heavy;
}

/** Packs to the next nail, 0 = all are out. */
export function packsToNail(w: World): number {
  const { count, buried } = w.contract;
  const def = w.level.contract;
  return def?.kind !== ContractKind.Lid || count >= CONTRACT.lid.nails ? 0 : def.every * (count + 1) - buried;
}

/** Where the mark of the map stands, or false. */
export function contractMark(w: World, out: { x: number; z: number }): boolean {
  const c = w.contract;
  const def = w.level.contract;
  if (!def || over(w)) return false;
  if (def.kind === ContractKind.Grave) {
    // First where he stands, then where he has to go.
    const { x, z } = c.awake ? def : def.from!;
    out.x = x;
    out.z = z;
    return true;
  }
  if (def.kind !== ContractKind.Toll) {
    // Whoever hunts carries it himself: the first who stands.
    let k = c.awake ? 0 : c.bodies;
    while (k < c.bodies && c.down[k]) k++;
    out.x = k < c.bodies ? c.x[k]! : def.x;
    out.z = k < c.bodies ? c.z[k]! : def.z;
    return true;
  }
  const next = nextBell(w, def);
  if (next < 0) return false;
  out.x = w.level.bells![next]!.x;
  out.z = w.level.bells![next]!.z;
  return true;
}
