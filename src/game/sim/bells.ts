import type { LevelDef } from '@/contracts/level';
import { Ev } from '../core/events';
import { BellEnd, BellRule, BellState, BuffId, DamageType, EnemyType, Life, Slot, Tier } from '../core/ids';
import { clamp01, dist2, lerp, yawOf } from '../core/math';
import { LegendaryPower } from '../systems/items-powers';
import { rollAffixes } from './affixes';
import { endBuff, grantBuff, hasPower } from './combat';
import { bossUp } from './director';
import { bodyHp, freeEnemy, spawnEnemy } from './enemies';
import { insideWedge, spawnBurst } from './hazards';
import { Source } from './ledger';
import { dropLoot } from './loot';
import { lineOfSight } from './nav';
import { starFlies } from './projectiles';
import { BELL, DIRECTOR, HERO, SKILLS } from './tuning';
import { BELL_MARKS, type BellSim, type HeroInput, type World } from './world';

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
    state: new Uint8Array(level.bells?.length ?? 0), at: -1, rule: -1, left: 0, far: -1, farWorth: 0, gathered: 0,
    t: 0, rank: 0, pack: 0, place: 0,
    marks: 0, opened: 0, markX: f32(), markZ: f32(), markT: f32(), markType: new Uint8Array(BELL_MARKS), markTier: new Uint8Array(BELL_MARKS),
    carrier: 0, carried: 0, prey: -1, looseT: 0, farT: 0, struck: -1, apart: 0, struckBy: 0, markedBy: 0, again: 0, againT: 0, gift: 0, fades: 0, paid: 0, deafUntil: 0, deafMost: 0, fellX: 0, fellZ: 0,
  };
}

// ------------------------------------------------------------------------------------------------------------ ringing

/** True while bell i waits for its stroke. A great enemy lets none ring. */
export const canRing = (w: World, i: number): boolean => w.bells.state[i] === BellState.Unrung && !w.hero.dead && !bossUp(w.director);

/** He has just picked something up: for a moment the interact key rings no bell. */
export function deafen(w: World): void {
  w.bells.deafUntil = w.time + BELL.afterLoot;
  w.bells.deafMost = w.time + BELL.tapping;
}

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

/**
 * Interact key: strikes the closest bell in reach that still waits. Not while he is picking things up: whoever goes on tapping
 * has not seen yet that nothing is left. After a while he has, and means the bell.
 */
export function ringNearest(w: World): void {
  const { bells } = w.level;
  if (!bells) return;
  if (w.time < w.bells.deafUntil - EPS) {
    w.bells.deafUntil = Math.min(w.bells.deafMost, w.time + BELL.afterLoot);
    return;
  }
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

export function stepBells(w: World, input: HeroInput, dt: number): void {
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
  if (b.state[b.at] === BellState.Held) hold(w, input, dt);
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
  b.farT = b.again = b.againT = 0;
  // Whatever he threw before belongs to no rule.
  b.carrier = w.tick;
  b.struck = -1;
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

function hold(w: World, input: HeroInput, dt: number): void {
  const b = w.bells;
  const h = w.hero;
  b.left -= dt;
  if (b.rule === BellRule.Dead) stepDead(w, dt);
  if (b.opened === b.marks) {
    if (b.rank < BELL.ranks.length) {
      if (b.pack <= BELL.thinned || b.t >= BELL.delay + BELL.secondAfter - EPS) markRank(w);
    } else if (b.pack === 0 && !b.paid) pay(w);
  }
  if (b.rule === BellRule.Far) stepFar(w, input, dt);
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
  // The dead he has already let go still arrive.
  if (why === BellEnd.RanOut && b.carried > 0) loose(w);
  b.state[bell] = BellState.Spent;
  b.at = b.rule = b.far = -1;
  b.left = b.farWorth = b.gathered = b.carried = 0;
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

/** Enemy i fell to `source`. Bell of the Dead: he is one more to loose, whoever felled him; only their own toll gathers none, or it would refill itself. */
export function bellHearsDeath(w: World, i: number, source: number): void {
  const b = w.bells;
  const e = w.enemies;
  if (e.group[i] === BELL_GROUP) {
    b.fellX = e.x[i]!;
    b.fellZ = e.z[i]!;
  }
  if (b.rule === BellRule.Dead && source !== Source.Bell + BellRule.Dead) b.gathered = Math.min(BELL.dead.most, b.gathered + 1);
}

/** What a toll is worth that looses so many of the dead, in lives of a husk. */
export const deadWorth = (dead: number): number => BELL.dead.amount * (dead / BELL.dead.most) ** BELL.dead.growth;

/** Bell of the Dead: the first blow of a core skill takes with it all he has gathered, and the others of that cast look for somebody stronger. */
function hearCore(w: World, i: number, cast: number): void {
  const b = w.bells;
  if (cast === b.carrier) {
    if (b.carried > 0 && isStronger(w, i, b.prey)) b.prey = i;
  } else if (cast > b.carrier && b.carried === 0) {
    b.carrier = cast;
    b.carried = b.gathered;
    b.gathered = 0;
    b.prey = i;
    b.looseT = BELL.dead.wait;
  }
}

/** By tier, then by the life that is left. */
export function isStronger(w: World, i: number, than: number): boolean {
  const e = w.enemies;
  return e.life[than] !== Life.Alive || e.tier[i]! > e.tier[than]! || (e.tier[i] === e.tier[than] && e.hp[i]! > e.hp[than]!);
}

/** They fall once the wave has run out or the star has burst: until then the cast may still find somebody stronger. */
function stepDead(w: World, dt: number): void {
  const b = w.bells;
  if (b.carried === 0) return;
  b.looseT -= dt;
  if (b.looseT <= EPS && !starFlies(w, b.carrier)) loose(w);
}

/** All the dead of one cast fall on the strongest it has struck. If that one has fallen as well, they come back to him. */
function loose(w: World): void {
  const b = w.bells;
  const { enemies: e } = w;
  const { carried } = b;
  b.carried = 0;
  const rang = e.life[b.prey] === Life.Alive ? toll(w, e.x[b.prey]!, e.z[b.prey]!, BELL.dead, deadWorth(carried), Source.Bell + BellRule.Dead) : -1;
  if (rang < 0) b.gathered = Math.min(BELL.dead.most, b.gathered + carried);
  else w.hazards.toll[rang] = carried;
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

/** Share of its strongest toll that Bell Across the Water gives for two blows so many metres apart: nothing for less than `from`. */
export function worthApart(metres: number): number {
  const { from, full, least } = BELL.far;
  return metres < from ? 0 : lerp(least, 1, clamp01((metres - from) / (full - from)));
}

/** A direct blow is about to land on enemy i. `slot` and `cast` as in Blow. */
export function bellHearsBlow(w: World, i: number, slot: number, cast: number): void {
  const { rule } = w.bells;
  if (rule === BellRule.Far) hearAcross(w, i, cast);
  else if (rule === BellRule.Dead && slot === Slot.Core) hearCore(w, i, cast);
}

/** Bell Across the Water: stepFar answers all blows that land in one step together. */
function hearAcross(w: World, i: number, cast: number): void {
  const b = w.bells;
  if (i === b.far) {
    b.again = 1;
    b.markedBy = cast;
    return;
  }
  // One cast is one blow, however long it flies: an orb through both ends of the pack has not crossed over.
  if (b.far >= 0 && cast === b.markedBy) return;
  // A wide blow lies as far away as the closest it strikes: closest to the marked foe, or to the hero while nobody is marked.
  const { hero: h, enemies: e } = w;
  const apart = Math.sqrt(b.far < 0 ? dist2(h.x, h.z, e.x[i]!, e.z[i]!) : dist2(e.x[b.far]!, e.z[b.far]!, e.x[i]!, e.z[i]!));
  if (b.struck >= 0 && apart >= b.apart) return;
  b.struck = i;
  b.apart = apart;
  b.struckBy = cast;
}

/** Bell Across the Water: a blow on somebody else tolls on the foe he struck last, and marks the new one. */
function stepFar(w: World, input: HeroInput, dt: number): void {
  const b = w.bells;
  const e = w.enemies;
  b.farT = Math.max(0, b.farT - dt);
  b.againT = Math.max(0, b.againT - dt);
  if (b.far >= 0 && e.life[b.far] !== Life.Alive) b.far = -1;
  // A blow that strikes the marked one as well is no way across, and neither is what comes right after it: the end of a volley, a tick.
  else if (b.again) b.againT = BELL.far.sameBlow;
  if (b.struck >= 0 && b.againT <= EPS) {
    if (b.far >= 0) tollFar(w);
    b.far = e.life[b.struck] === Life.Alive ? b.struck : -1;
    b.markedBy = b.struckBy;
  }
  b.struck = -1;
  b.again = 0;
  b.farWorth = b.far < 0 ? 0 : worthApart(nextApart(w, input));
}

function tollFar(w: World): void {
  const b = w.bells;
  const { far } = BELL;
  const worth = worthApart(b.apart);
  if (worth === 0 || b.farT > EPS) return;
  const rang = toll(w, w.enemies.x[b.far]!, w.enemies.z[b.far]!, far, far.amount * worth, Source.Bell + BellRule.Far);
  if (rang < 0) return;
  w.hazards.toll[rang] = Math.round(worth * 100);
  b.farT = far.every;
}

const apartFrom = (w: World, x: number, z: number): number => Math.sqrt(dist2(x, z, w.enemies.x[w.bells.far]!, w.enemies.z[w.bells.far]!));

/** True for everybody on whom a blow would toll now, because he stands far enough from the marked foe. */
export const crossesOver = (w: World, i: number): boolean => w.bells.far >= 0 && w.enemies.life[i] === Life.Alive && apartFrom(w, w.enemies.x[i]!, w.enemies.z[i]!) >= BELL.far.from;

/** Metres from the marked foe to whom the basic skill would strike now, by the enemy under the cursor or by the cursor. 0: the marked one as well, or nobody. */
function nextApart(w: World, input: HeroInput): number {
  const { hero: h, enemies: e } = w;
  const { hoverEnemy: over } = input;
  const seen = over >= 0 && e.life[over] === Life.Alive;
  const x = seen ? e.x[over]! : input.aimX;
  const z = seen ? e.z[over]! : input.aimZ;
  const { shape, range } = SKILLS[h.classId]![Slot.Basic]!;
  const way = Math.max(EPS, Math.sqrt(dist2(h.x, h.z, x, z)));
  if (shape === 'shot') {
    const i = firstInLine(w, x, z, seen ? Math.max(range, way) : range);
    return i < 0 ? 0 : apartFrom(w, e.x[i]!, e.z[i]!);
  }
  // Whom he has under the cursor out of reach, he walks up to before he strikes.
  if (seen && way > range + e.radius[over]!) return apartFrom(w, x, z);
  const near = nearestCut(w, x, z);
  if (near < Infinity) return near;
  const reach = Math.min(1, range / way);
  return apartFrom(w, lerp(h.x, x, reach), lerp(h.z, z, reach));
}

/** The first body in the way of a shot from the hero towards (x, z), or -1. He may aim at another one and still strike this one. */
function firstInLine(w: World, x: number, z: number, range: number): number {
  const { hero: h, enemies: e } = w;
  const { radius } = SKILLS[h.classId]![Slot.Basic]!;
  const d = Math.max(EPS, Math.sqrt(dist2(h.x, h.z, x, z)));
  const ux = (x - h.x) / d;
  const uz = (z - h.z) / d;
  let first = -1;
  let way = range;
  for (let i = 0; i < e.cap; i++) {
    if (e.life[i] !== Life.Alive) continue;
    const dx = e.x[i]! - h.x;
    const dz = e.z[i]! - h.z;
    const along = dx * ux + dz * uz;
    if (along < 0 || along > way || Math.abs(dx * uz - dz * ux) > e.radius[i]! + radius) continue;
    first = i;
    way = along;
  }
  return first >= 0 && lineOfSight(w.nav, h.x, h.z, e.x[first]!, e.z[first]!) ? first : -1;
}

/** Metres from the marked foe to the closest of all whom one cut towards (x, z) strikes, Infinity when it strikes nobody. */
function nearestCut(w: World, x: number, z: number): number {
  const { hero: h, enemies: e } = w;
  const { range, arcDeg } = SKILLS[h.classId]![Slot.Basic]!;
  const yaw = yawOf(x - h.x, z - h.z);
  let near = Infinity;
  for (let i = 0; i < e.cap; i++) {
    if (e.life[i] !== Life.Alive) continue;
    const dx = e.x[i]! - h.x;
    const dz = e.z[i]! - h.z;
    const d = Math.hypot(dx, dz);
    if (d <= range + e.radius[i]! && insideWedge(dx, dz, d, yaw, (arcDeg * Math.PI) / 360, e.radius[i]!)) near = Math.min(near, apartFrom(w, e.x[i]!, e.z[i]!));
  }
  return near;
}
