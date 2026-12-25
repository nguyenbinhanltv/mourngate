import type { LevelDef } from '@/contracts/level';
import { Ev } from '../core/events';
import { BellEnd, BellRule, BellState, BuffId, DamageType, EnemyState, EnemyType, Life, Slot, Tier } from '../core/ids';
import { clamp, dist2 } from '../core/math';
import { LegendaryPower } from '../systems/items-powers';
import { rollAffixes } from './affixes';
import { endBuff, grantBuff, hasPower } from './combat';
import { bossUp, groupAwake } from './director';
import { bodyHp, freeEnemy, spawnEnemy } from './enemies';
import { spawnBurst } from './hazards';
import { Source } from './ledger';
import { dropLoot } from './loot';
import { lineOfSight } from './nav';
import { BELL, DIRECTOR, HERO } from './tuning';
import { BELL_MARKS, type BellSim, type World } from './world';

/**
 * Standing bells (docs/standing-bells.md). Whoever rings one wakes a pack around it, and for BELL.seconds something he
 * does makes it toll. The rules live in small hooks that combat.ts and hero.ts call where that something happens; a toll
 * is a short-fused burst like every other secondary explosion, so it cannot recurse. stepBells runs the rest: marks,
 * ranks, pay and the end. World.bells is the truth, the buff only shows it.
 */

/** EnemyPool.group of the pack: it hunts at once, counts for no gate and wakes nobody. */
export const BELL_GROUP = -2;
const EPS = 1e-6;

export function createBells(level: LevelDef): BellSim {
  const f32 = (): Float32Array => new Float32Array(BELL_MARKS);
  return {
    state: new Uint8Array(level.bells?.length ?? 0), at: -1, rule: -1, left: 0, far: -1,
    t: 0, rank: 0, pack: 0, place: 0,
    marks: 0, opened: 0, markX: f32(), markZ: f32(), markT: f32(), markType: new Uint8Array(BELL_MARKS), markTier: new Uint8Array(BELL_MARKS),
    credit: 0, tolls: 0, farT: 0, struck: 0, gift: 0, fades: 0, paid: 0, fellX: 0, fellZ: 0,
  };
}

// ------------------------------------------------------------------------------------------------------------ ringing

/** True while bell i waits for its stroke. A great enemy lets none ring. */
export const canRing = (w: World, i: number): boolean => w.bells.state[i] === BellState.Unrung && !w.hero.dead && !bossUp(w.director);

/** The hero strikes bell i, if it still waits. Its dead are marked in this step's stepBells. */
export function ringBell(w: World, i: number): void {
  if (!canRing(w, i)) return;
  const b = w.bells;
  const { x, z, rule } = w.level.bells![i]!;
  if (b.at >= 0) endRule(w, BellEnd.OtherBell);
  b.state[i] = BellState.Called;
  b.at = i;
  b.t = b.rank = b.place = b.paid = 0;
  w.events.push(Ev.BellRung, i, rule, x, z, 0, 0, BELL.delay);
}

/** Interact key: strikes the closest bell in reach that still waits. */
export function ringNearest(w: World): void {
  const { bells } = w.level;
  if (!bells) return;
  let nearest = -1;
  let best = HERO.stationReach * HERO.stationReach;
  for (let i = 0; i < bells.length; i++) {
    const d = dist2(w.hero.x, w.hero.z, bells[i]!.x, bells[i]!.z);
    if (d > best || !canRing(w, i)) continue;
    best = d;
    nearest = i;
  }
  if (nearest >= 0) ringBell(w, nearest);
}

// --------------------------------------------------------------------------------------------------------------- step

export function stepBells(w: World, dt: number): void {
  const b = w.bells;
  if (b.at < 0 && b.pack === 0 && b.opened === b.marks) return;
  b.pack = countPack(w);
  if (bossUp(w.director) || (b.at >= 0 && w.hero.dead)) {
    if (b.at >= 0) endRule(w, w.hero.dead ? BellEnd.HeroFell : BellEnd.Silenced);
    sinkPack(w);
    return;
  }
  // The step of the stroke only marks: the full warning starts with the next one.
  if (b.at >= 0 && b.rank === 0) {
    markRank(w);
    return;
  }
  openMarks(w, dt);
  if (b.at < 0) return;
  b.t += dt;
  if (b.state[b.at] === BellState.Held) hold(w, dt);
  else if (b.t >= BELL.delay - EPS) beginRule(w);
}

/** True while marked bodies have not climbed out yet. */
export const packOnItsWay = (w: World): boolean => w.bells.at >= 0 && w.bells.opened < w.bells.marks;

function countPack(w: World): number {
  const e = w.enemies;
  let n = 0;
  for (let i = 0; i < e.cap; i++) if (e.life[i] === Life.Alive && e.group[i] === BELL_GROUP) n++;
  return n;
}

/** The pack goes back into the ground: no death, no loot. */
function sinkPack(w: World): void {
  const b = w.bells;
  const e = w.enemies;
  for (let i = 0; i < e.cap; i++) if (e.life[i] === Life.Alive && e.group[i] === BELL_GROUP) freeEnemy(w, i);
  b.pack = b.marks = b.opened = 0;
}

function beginRule(w: World): void {
  const b = w.bells;
  const h = w.hero;
  b.state[b.at] = BellState.Held;
  b.rule = w.level.bells![b.at]!.rule;
  b.left = BELL.seconds;
  b.fades = FADES;
  b.credit = BELL.dead.perSecond;
  b.tolls = BELL.dead.perRinging;
  b.farT = b.struck = 0;
  grantBuff(w, BuffId.BellDead + b.rule, BELL.seconds);
  // What is cooling already does not have to wait longer than the next one will.
  for (let slot = 0; slot < h.cooldown.length; slot++) {
    const most = bellCooldown(w, slot);
    h.cooldown[slot] = Math.min(h.cooldown[slot]!, most);
    h.cooldownMax[slot] = Math.min(h.cooldownMax[slot]!, most);
  }
}
/** The last seconds of a rule that are announced. */
const FADES = 3;

function hold(w: World, dt: number): void {
  const b = w.bells;
  const h = w.hero;
  b.left -= dt;
  b.credit = Math.min(BELL.dead.perSecond, b.credit + BELL.dead.perSecond * dt);
  if (b.opened === b.marks) {
    if (b.rank < BELL.ranks.length) {
      if (b.pack <= BELL.thinned || b.t >= BELL.delay + BELL.secondAfter - EPS) markRank(w);
    } else if (b.pack === 0 && !b.paid) pay(w);
  }
  if (b.rule === BellRule.Far) tollFar(w, dt);
  if (b.fades > 0 && b.left <= b.fades + EPS) w.events.push(Ev.BellFade, b.at, b.rule, h.x, h.z, 0, 0, b.fades--);
  if (b.left <= EPS) endRule(w, BellEnd.RanOut);
  // Kept level with the truth, so that both end in the same step.
  else h.buffs[BuffId.BellDead + b.rule] = b.left;
}

/** The bell is silent for the rest of the run. Whoever found no room among the living until now stays below: his mark is long gone. */
function endRule(w: World, why: number): void {
  const b = w.bells;
  const bell = b.at;
  const { rule } = w.level.bells![bell]!;
  b.state[bell] = BellState.Spent;
  b.at = b.rule = b.far = -1;
  b.left = 0;
  b.marks = b.opened;
  endBuff(w, BuffId.BellDead + rule);
  w.events.push(Ev.BellOver, bell, rule, w.hero.x, w.hero.z, 0, 0, why);
}

/** All of the pack fell while the rule holds: a champion's loot where the last one lies. */
function pay(w: World): void {
  const b = w.bells;
  b.paid = 1;
  dropLoot(w, b.fellX, b.fellZ, Tier.Champion, w.stats.magicFind);
  w.events.push(Ev.BellPaid, b.at, b.rule, b.fellX, b.fellZ);
}

// ----------------------------------------------------------------------------------------------------------- the pack

/** Marks the places of the next rank. */
function markRank(w: World): void {
  const b = w.bells;
  const rank = BELL.ranks[b.rank]!;
  b.rank++;
  b.marks = b.opened = 0;
  const extra = Math.floor(w.tier.index / BELL.tiersPerHusk);
  for (let k = 0; k < rank.length; k++) mark(w, rank[k]!.type, rank[k]!.tier);
  for (let k = 0; k < extra; k++) mark(w, EnemyType.Husk, Tier.Normal);
}

function mark(w: World, type: number, tier: number): void {
  const b = w.bells;
  const { places } = w.level.bells![b.at]!;
  const k = b.marks;
  if (k === BELL_MARKS) return;
  const p = nextPlace(w, places);
  b.marks++;
  b.markX[k] = places[p * 2]!;
  b.markZ[k] = places[p * 2 + 1]!;
  b.markT[k] = BELL.delay + k * BELL.bodyGap;
  b.markType[k] = type;
  b.markTier[k] = tier;
  w.events.push(Ev.BellRise, b.at, type, b.markX[k], b.markZ[k], 0, 0, b.markT[k], tier);
}

/** The next place in turn that is far enough from the hero, or the farthest one. */
function nextPlace(w: World, places: readonly number[]): number {
  const b = w.bells;
  const n = places.length / 2;
  let far = 0;
  let farD = -1;
  for (let k = 0; k < n && farD < BELL.markFrom * BELL.markFrom; k++) {
    const p = (b.place + k) % n;
    const d = dist2(w.hero.x, w.hero.z, places[p * 2]!, places[p * 2 + 1]!);
    if (d <= farD) continue;
    farD = d;
    far = p;
  }
  b.place = far + 1;
  return far;
}

/** Whoever is due climbs out, as long as there is room among the living. */
function openMarks(w: World, dt: number): void {
  const b = w.bells;
  for (let k = b.opened; k < b.marks; k++) b.markT[k] = b.markT[k]! - dt;
  while (b.opened < b.marks && b.markT[b.opened]! <= EPS && w.enemies.alive < DIRECTOR.maxAlive && climb(w, b.opened)) {
    b.opened++;
    b.pack++;
  }
}

function climb(w: World, k: number): boolean {
  const b = w.bells;
  const h = w.hero;
  let at = k;
  // Nobody comes up under his feet: that body takes the mark farthest from him.
  if (dist2(h.x, h.z, b.markX[k]!, b.markZ[k]!) < BELL.riseFrom * BELL.riseFrom) {
    for (let m = 0; m < b.marks; m++) if (dist2(h.x, h.z, b.markX[m]!, b.markZ[m]!) > dist2(h.x, h.z, b.markX[at]!, b.markZ[at]!)) at = m;
  }
  const tier = b.markTier[k]!;
  return spawnEnemy(w, b.markType[k]!, b.markX[at]!, b.markZ[at]!, tier, rollAffixes(w.rng, tier, w.tier.index), BELL_GROUP, true) >= 0;
}

// ---------------------------------------------------------------------------------------------------------- the rules

/** Life of a common husk here: what the amounts of the tolls count in. */
const unit = (w: World): number => bodyHp(EnemyType.Husk, Tier.Normal) * w.tier.hp;

interface Toll { readonly radius: number; readonly delay: number; readonly knock: number }
const toll = (w: World, x: number, z: number, t: Toll, amount: number, source: number): number =>
  spawnBurst(w, x, z, t.radius, amount * unit(w), DamageType.Holy, t.delay, t.knock, source);

/** The longest cooldown the running rule leaves a slot. */
export function bellCooldown(w: World, slot: number): number {
  const { rule } = w.bells;
  if (rule === BellRule.Vow && slot === Slot.Swap) return BELL.vow.cooldown;
  return rule === BellRule.Step && slot === Slot.Evade ? BELL.step.cooldown : Infinity;
}

/** Enemy i fell to `source`. Bell of the Dead: every kill tolls; whoever that toll kills tolls once more, quieter. */
export function bellHearsDeath(w: World, i: number, source: number): void {
  const b = w.bells;
  const e = w.enemies;
  if (e.group[i] === BELL_GROUP) {
    b.fellX = e.x[i]!;
    b.fellZ = e.z[i]!;
  }
  if (b.rule !== BellRule.Dead || b.credit < 1 || b.tolls === 0 || source === Source.BellEcho || source === Source.None) return;
  const { dead } = BELL;
  const again = source === Source.Bell + BellRule.Dead;
  const amount = clamp((e.maxHp[i]! * dead.share) / unit(w), dead.least, dead.most) * (again ? dead.echo : 1);
  if (toll(w, e.x[i]!, e.z[i]!, dead, amount, again ? Source.BellEcho : Source.Bell + BellRule.Dead) < 0) return;
  b.credit--;
  b.tolls--;
}

/** The hero changed his vow. Bell of Vows: it tolls around him, and the next core skill is free. */
export function bellHearsVow(w: World): void {
  if (w.bells.rule !== BellRule.Vow) return;
  const h = w.hero;
  h.freeCoreT = Math.max(h.freeCoreT, BELL.vow.freeCore);
  w.bells.gift = 1;
  toll(w, h.x, h.z, BELL.vow, BELL.vow.amount, Source.Bell + BellRule.Vow);
}

/** A core skill was paid for. The gift of the Bell of Vows is one of them, that of a broken vow is all of them for a while. */
export function bellHearsCore(w: World): void {
  if (w.bells.gift === 0) return;
  w.bells.gift = 0;
  if (!hasPower(w, LegendaryPower.brokenVow)) w.hero.freeCoreT = 0;
}

/** An evade ended. Wayfarer's Bell: it tolls around the hero. */
export function bellHearsStep(w: World): void {
  if (w.bells.rule === BellRule.Step) toll(w, w.hero.x, w.hero.z, BELL.step, BELL.step.amount, Source.Bell + BellRule.Step);
}

/** Bell Across the Water: a direct blow of this step tolls on the farthest enemy. */
function tollFar(w: World, dt: number): void {
  const b = w.bells;
  const { far } = BELL;
  if (b.farT > 0) b.farT -= dt;
  b.far = farthestFoe(w);
  if (b.struck && b.farT <= EPS && b.far >= 0) {
    const x = w.enemies.x[b.far]!;
    const z = w.enemies.z[b.far]!;
    if (toll(w, x, z, far, far.amount + far.perMetre * Math.sqrt(dist2(w.hero.x, w.hero.z, x, z)), Source.Bell + BellRule.Far) >= 0) b.farT = far.every;
  }
  b.struck = 0;
}

/** The farthest enemy that is awake and in sight, within reach of the bell, or -1. */
function farthestFoe(w: World): number {
  const h = w.hero;
  const e = w.enemies;
  let best = -1;
  let bestD = BELL.far.from * BELL.far.from;
  for (let i = 0; i < e.cap; i++) {
    if (e.life[i] !== Life.Alive || e.state[i] === EnemyState.Spawn || !groupAwake(w, e.group[i]!)) continue;
    const d = dist2(h.x, h.z, e.x[i]!, e.z[i]!);
    if (d <= bestD || d > BELL.far.to * BELL.far.to || !lineOfSight(w.nav, h.x, h.z, e.x[i]!, e.z[i]!)) continue;
    bestD = d;
    best = i;
  }
  return best;
}
