import { Ev, HitFlag } from '../../core/events';
import { DamageType, EnemyState, EnemyType, HazardKind, HazardShape, Life, Tier } from '../../core/ids';
import { dist2, yawOf } from '../../core/math';
import { Act, clearWeb, endChain, Web, type BossFight, type BossScript } from '../boss';
import { breakAlong } from '../breakables';
import { damageEnemy, damageHero } from '../combat';
import { blameFor, blowDamage, wish } from '../enemies';
import { freeHazard, pointInHazard, spawnHazard } from '../hazards';
import { castCircle, syncBreakables, walkLine, type Vec2 } from '../nav';
import { COMBAT, ENEMIES, HAZARD, WRIGHT_AI, type EnemyAttack } from '../tuning';
import type { World } from '../world';
import { burnGround, holdSelf, warning } from './parts';

/**
 * Wystan, the Blind Coffinwright. He nails down the steps of the hero and pulls the cord between the nails: the hero lays out
 * the danger himself. What keeps it fair beside the rules of the stage: a band is red only while there is a short way out
 * (fairWeb), one pull or one seal hits once, and a hero who walks round him winds the cord round him.
 */
const DEF = ENEMIES[EnemyType.Wright]!;
const indexOf = (id: string): number => DEF.attacks.findIndex((a) => a.id === id);
const Move = {
  Nail: indexOf('nail'), Cord: indexOf('cord'), Maul: indexOf('maul'), Lidfall: indexOf('lidfall'), Seal: indexOf('seal'), Walkcord: indexOf('walkcord'),
} as const;
const { nail: NAIL, cord: CORD, bind: BIND, seal: SEAL, leg: LEG } = WRIGHT_AI;
/** Half width of the band along a cord. */
const HALF = DEF.attacks[Move.Cord]!.radius;

/** This close to a place is there, metres. */
const NEAR = 1e-3;

const at: Vec2 = { x: 0, z: 0 };

export const WRIGHT: BossScript = {
  ai: WRIGHT_AI,
  aimed: (k) => k === Move.Maul || k === Move.Lidfall,

  reach(w, _i, k, d) {
    const f = w.director.boss;
    const next = (k === Move.Cord || k === Move.Walkcord) && f.nails < 2 ? Move.Lidfall : k;
    // He listens: nails, cord and wax reach everywhere, so he takes no step from the first nail to the pull.
    if (d <= DEF.attacks[next]!.range) return next;
    return f.walk < WRIGHT_AI.approach ? -1 : Move.Nail;
  },

  begin(w, i, k) {
    const f = w.director.boss;
    const atk = DEF.attacks[k]!;
    if (k === Move.Nail) {
      if (f.nailEnd >= 0) clearWeb(f);
    } else if (k === Move.Cord) f.web = Web.Slack;
    else if (k === Move.Maul) {
      const s = warning(w, i, atk, HazardShape.Cone, atk.radius);
      s.r2 = (atk.arcDeg * Math.PI) / 360;
      spawnHazard(w, s);
    } else if (k === Move.Lidfall) {
      const s = warning(w, i, atk, HazardShape.Rect, atk.p.length!);
      s.r2 = atk.radius;
      spawnHazard(w, s);
      // He lies under it for a while: nothing cuts that short.
      endChain(w, i);
    } else if (k === Move.Seal) markSeals(w, i, atk);
    else layLanes(w, i, atk);
  },

  track(w, i, k, turning) {
    const e = w.enemies;
    const f = w.director.boss;
    if (k === Move.Cord) {
      if (f.web === Web.Slack && e.stateT[i]! >= DEF.attacks[k]!.windup - CORD.red) redden(w, i);
    } else if (k === Move.Walkcord) face(w, i, 0, 1);
    else if (turning && (k === Move.Maul || k === Move.Lidfall)) turnMark(w, i, DEF.attacks[k]!.hazard);
  },

  release(w, i, k, blow) {
    const e = w.enemies;
    const f = w.director.boss;
    const atk = DEF.attacks[k]!;
    if (k === Move.Nail) throwNail(w, i, atk);
    else if (k === Move.Cord) pull(w, i, atk);
    else if (k === Move.Seal) pour(w, i, atk);
    else if (k === Move.Lidfall) {
      blow.x += (Math.sin(e.yaw[i]!) * atk.p.length!) / 2;
      blow.z += (Math.cos(e.yaw[i]!) * atk.p.length!) / 2;
    } else if (k === Move.Walkcord) {
      f.left = LEG.hits;
      f.nextT = 0;
      // More than his way can take: he ends it himself.
      return f.nails * ((2 * f.arena) / LEG.speed + LEG.turn);
    }
    return atk.active;
  },

  act: (w, i, k, dt) => (k === Move.Walkcord ? walkCord(w, i, DEF.attacks[k]!, dt) : Act.Clip),

  tick(w, _i, dt) {
    const f = w.director.boss;
    for (let n = 0; n < f.nails; n++) f.nailT[n] = f.nailT[n]! + dt;
    if (f.nailEnd < 0) return;
    f.nailEnd -= dt;
    if (f.nailEnd <= 0) clearWeb(f);
  },

  drop(w, i) {
    const f = w.director.boss;
    const h = w.hazards;
    f.web = f.taut = f.bound = 0;
    // The lanes he did not get to.
    for (let a = 0; a < h.cap; a++) if (h.active[a] && h.owner[a] === i && h.kind[a] === HazardKind.Cord) freeHazard(w, a);
    // A nail in the air comes down before they all sink.
    if (f.nails > 0 && f.nailEnd < 0) f.nailEnd = NAIL.sink + Math.max(0, -f.nailT[f.nails - 1]!);
  },

  /** No affix while he reels, pulls or runs: the web alone asks enough. */
  quiet(w, i) {
    const e = w.enemies;
    return (e.attack[i] === Move.Cord || e.attack[i] === Move.Walkcord) && (e.state[i] === EnemyState.Windup || e.state[i] === EnemyState.Active);
  },
};

/** Moves the mark at his feet with him while he still turns. */
function turnMark(w: World, i: number, kind: number): void {
  const h = w.hazards;
  for (let a = 0; a < h.cap; a++) {
    if (!h.active[a] || h.owner[a] !== i || h.fired[a] || h.kind[a] !== kind) continue;
    h.x[a] = w.enemies.x[i]!;
    h.z[a] = w.enemies.z[i]!;
    h.yaw[a] = w.enemies.yaw[i]!;
  }
}

/** (x, z), or the closest point to it at most `most` metres from the middle of the arena, into `at`. */
function inside(f: BossFight, x: number, z: number, most: number): void {
  const d = Math.sqrt(dist2(x, z, f.homeX, f.homeZ));
  const share = d > most ? most / d : 1;
  at.x = f.homeX + (x - f.homeX) * share;
  at.z = f.homeZ + (z - f.homeZ) * share;
}

// --------------------------------------------------------------------------------------------------- the nails

/** Throws a nail at the place where the hero stands now. */
function throwNail(w: World, i: number, atk: EnemyAttack): void {
  const f = w.director.boss;
  inside(f, w.hero.x, w.hero.z, f.arena - NAIL.inset);
  const s = warning(w, i, atk, HazardShape.Circle, atk.radius);
  s.x = at.x;
  s.z = at.z;
  s.windup = NAIL.fuse;
  s.weight = 1;
  spawnHazard(w, s);
  for (let n = 0; n < f.nails; n++) if (dist2(f.nailX[n]!, f.nailZ[n]!, at.x, at.z) < NAIL.near * NAIL.near) return;
  f.nailX[f.nails] = at.x;
  f.nailZ[f.nails] = at.z;
  f.nailT[f.nails] = -NAIL.fuse;
  f.nails++;
}

/** Cords of the web: from nail to nail in the order they fell, and from three nails on back to the first. */
export const cordCount = (f: BossFight): number => (f.nails < 3 ? Math.max(0, f.nails - 1) : f.nails);

/** A point seen from cord n: metres along it from its first nail, metres beside it, and the length of the cord. */
const seen = { along: 0, beside: 0, long: 0 };
function measure(f: BossFight, n: number, x: number, z: number): void {
  const m = (n + 1) % f.nails;
  const dx = f.nailX[m]! - f.nailX[n]!;
  const dz = f.nailZ[m]! - f.nailZ[n]!;
  const ox = x - f.nailX[n]!;
  const oz = z - f.nailZ[n]!;
  seen.long = Math.sqrt(dx * dx + dz * dz);
  seen.along = (ox * dx + oz * dz) / seen.long;
  seen.beside = Math.abs(ox * dz - oz * dx) / seen.long;
}
function cordDistance(f: BossFight, n: number, x: number, z: number): number {
  measure(f, n, x, z);
  const past = Math.max(0, -seen.along, seen.along - seen.long);
  return Math.sqrt(past * past + seen.beside * seen.beside);
}

/** True when a body of radius `pad` touches a red band: the same ground as the marks of showCords. */
export function inCord(f: BossFight, x: number, z: number, pad: number): boolean {
  for (let n = 0; f.taut >> n !== 0; n++) {
    if (!(f.taut & (1 << n))) continue;
    measure(f, n, x, z);
    if (seen.along >= -pad && seen.along <= seen.long + pad && seen.beside <= HALF + pad) return true;
  }
  return false;
}

/** True when the closed loop of the cords runs round a point, also when it does so twice. */
export function insideWeb(f: BossFight, x: number, z: number): boolean {
  let turns = 0;
  for (let n = 0; n < f.nails; n++) {
    const m = (n + 1) % f.nails;
    const ax = f.nailX[n]! - x;
    const az = f.nailZ[n]! - z;
    const bx = f.nailX[m]! - x;
    const bz = f.nailZ[m]! - z;
    const side = ax * bz - bx * az;
    if (az <= 0 && bz > 0 && side > 0) turns++;
    else if (az > 0 && bz <= 0 && side < 0) turns--;
  }
  return turns !== 0;
}

// ----------------------------------------------------------------------------------------------------- the cord

/** Decides which cords are pulled tight: all of them, but while the hero has no short way out the one closest to him stays slack. */
export function fairWeb(w: World, i: number): void {
  const f = w.director.boss;
  const h = w.hero;
  const cords = cordCount(f);
  f.taut = (1 << cords) - 1;
  while (f.taut !== 0 && !wayOut(w, i)) {
    let closest = Infinity;
    let slack = 0;
    for (let n = 0; n < cords; n++) {
      const d = f.taut & (1 << n) ? cordDistance(f, n, h.x, h.z) : Infinity;
      if (d >= closest) continue;
      closest = d;
      slack = n;
    }
    f.taut &= ~(1 << slack);
  }
}

/** True when the hero is out of danger where he stands, or after a few straight steps. */
function wayOut(w: World, i: number): boolean {
  const f = w.director.boss;
  const h = w.hero;
  if (outOfDanger(w, h.x, h.z)) return true;
  for (let k = 0; k < CORD.directions; k++) {
    const a = (k / CORD.directions) * Math.PI * 2;
    const ux = Math.sin(a);
    const uz = Math.cos(a);
    for (let n = 0; n < CORD.strides.length; n++) {
      const x = h.x + ux * CORD.strides[n]!;
      const z = h.z + uz * CORD.strides[n]!;
      if (dist2(x, z, f.homeX, f.homeZ) > f.arena * f.arena || !passes(w, i, ux, uz, CORD.strides[n]!) || !outOfDanger(w, x, z)) continue;
      if (walkLine(w.nav, h.x, h.z, x, z, h.radius - 0.02)) return true;
    }
  }
  return false;
}

/** True when his body does not stand in the way of the hero. */
function passes(w: World, i: number, ux: number, uz: number, length: number): boolean {
  const h = w.hero;
  const ox = w.enemies.x[i]! - h.x;
  const oz = w.enemies.z[i]! - h.z;
  const t = Math.min(length, ox * ux + oz * uz);
  const reach = w.enemies.radius[i]! + h.radius;
  return t <= 0 || dist2(ox, oz, ux * t, uz * t) >= reach * reach;
}

function outOfDanger(w: World, x: number, z: number): boolean {
  const h = w.hazards;
  const pad = HAZARD.heroPad + CORD.spare;
  if (inCord(w.director.boss, x, z, pad)) return false;
  for (let a = 0; a < h.cap; a++) if (h.active[a] && h.team[a] === 1 && pointInHazard(w, a, x, z, pad)) return false;
  return true;
}

/** From now on nothing about the web changes until the pull. */
function redden(w: World, i: number): void {
  const e = w.enemies;
  const f = w.director.boss;
  fairWeb(w, i);
  f.web = Web.Red;
  f.bound = caught(f, e.x[i]!, e.z[i]!) ? 1 : 0;
  showCords(w, i, DEF.attacks[Move.Cord]!);
}

/** True when the pull will hold a body that stands at a point. */
function caught(f: BossFight, x: number, z: number): boolean {
  const cords = cordCount(f);
  for (let n = 0; n < cords; n++) if (f.taut & (1 << n) && cordDistance(f, n, x, z) <= BIND.reach) return true;
  return cords > 2 && f.taut === (1 << cords) - 1 && insideWeb(f, x, z);
}

/** The bands only warn: all of them together are one blow, and the pull strikes it. */
function showCords(w: World, i: number, atk: EnemyAttack): void {
  const f = w.director.boss;
  for (let n = 0; n < f.nails; n++) {
    if (!(f.taut & (1 << n))) continue;
    const m = (n + 1) % f.nails;
    const dx = f.nailX[m]! - f.nailX[n]!;
    const dz = f.nailZ[m]! - f.nailZ[n]!;
    const s = warning(w, i, atk, HazardShape.Rect, Math.sqrt(dx * dx + dz * dz));
    s.x = f.nailX[n]!;
    s.z = f.nailZ[n]!;
    s.yaw = yawOf(dx, dz);
    s.r2 = HALF;
    s.windup = atk.windup - w.enemies.stateT[i]!;
    s.damage = s.weight = 0;
    spawnHazard(w, s);
  }
}

function pull(w: World, i: number, atk: EnemyAttack): void {
  const e = w.enemies;
  const f = w.director.boss;
  const h = w.hero;
  if (inCord(f, h.x, h.z, HAZARD.heroPad)) damageHero(w, blowDamage(w, i, atk.damage), i, HitFlag.Heavy, DamageType.Physical, blameFor(w, i));
  for (let k = 0; k < e.cap; k++) {
    if (e.life[k] !== Life.Alive || e.tier[k] !== Tier.Normal || !inCord(f, e.x[k]!, e.z[k]!, e.radius[k]!)) continue;
    damageEnemy(w, k, e.hp[k]! + e.shield[k]!, DamageType.Physical, 0, 0, 0, 0);
  }
  f.web = f.taut = 0;
  if (!f.bound) return;
  f.bound = 0;
  holdSelf(w, i, BIND.seconds, BIND.stagger);
  w.events.push(Ev.BossBound, i, 0, e.x[i]!, e.z[i]!, 0, 0, BIND.seconds);
}

// ------------------------------------------------------------------------------------------------------ the wax

function markSeals(w: World, i: number, atk: EnemyAttack): void {
  const f = w.director.boss;
  for (let n = 0; n < f.nails; n++) {
    const s = warning(w, i, atk, HazardShape.Circle, atk.radius);
    s.x = f.nailX[n]!;
    s.z = f.nailZ[n]!;
    s.damage = s.weight = 0;
    spawnHazard(w, s);
  }
}

/** One hit, however many seals the hero stands in, and then the wax burns: once where nails stand close together. */
function pour(w: World, i: number, atk: EnemyAttack): void {
  const f = w.director.boss;
  const h = w.hero;
  const reach = atk.radius + HAZARD.heroPad;
  for (let n = 0; n < f.nails; n++) {
    if (dist2(f.nailX[n]!, f.nailZ[n]!, h.x, h.z) > reach * reach) continue;
    damageHero(w, blowDamage(w, i, atk.damage), i, 0, DamageType.Fire, blameFor(w, i));
    break;
  }
  for (let n = 0; n < f.nails; n++) if (!burnsNear(w, f.nailX[n]!, f.nailZ[n]!)) burnGround(w, i, f.nailX[n]!, f.nailZ[n]!, atk.radius, SEAL, blameFor(w, i));
}

function burnsNear(w: World, x: number, z: number): boolean {
  const h = w.hazards;
  for (let a = 0; a < h.cap; a++) {
    if (h.active[a] && h.team[a] === 1 && h.kind[a] === HazardKind.FirePatch && dist2(h.x[a]!, h.z[a]!, x, z) < SEAL.apart * SEAL.apart) return true;
  }
  return false;
}

// ------------------------------------------------------------------------------------------- his way along the cords

/** Direction and length of the way from (x, z) to stop n. A way of no length keeps the direction before it. */
const leg = { ux: 0, uz: 0, long: 0 };
function measureLeg(f: BossFight, n: number, x: number, z: number): void {
  const dx = f.stopX[n]! - x;
  const dz = f.stopZ[n]! - z;
  leg.long = Math.sqrt(dx * dx + dz * dz);
  if (leg.long < NEAR) return;
  leg.ux = dx / leg.long;
  leg.uz = dz / leg.long;
}

/** One lane per leg, all at once. Each goes off when he sets out on it, and stays until he is through. */
function layLanes(w: World, i: number, atk: EnemyAttack): void {
  const e = w.enemies;
  const f = w.director.boss;
  const r = e.radius[i]!;
  let x = e.x[i]!;
  let z = e.z[i]!;
  let fuse = atk.windup;
  leg.ux = Math.sin(e.yaw[i]!);
  leg.uz = Math.cos(e.yaw[i]!);
  for (let n = 0; n < f.nails; n++) {
    inside(f, f.nailX[n]!, f.nailZ[n]!, f.arena - r);
    f.stopX[n] = at.x;
    f.stopZ[n] = at.z;
    measureLeg(f, n, x, z);
    // As near as his body gets to the nail. Decided here once for all: he runs what the lanes say.
    const long = leg.long < NEAR ? 0 : castCircle(w.nav, x, z, leg.ux, leg.uz, leg.long, r, true);
    f.stopX[n] = x + leg.ux * long;
    f.stopZ[n] = z + leg.uz * long;
    const s = warning(w, i, atk, HazardShape.Rect, long + r);
    s.x = x;
    s.z = z;
    s.yaw = yawOf(leg.ux, leg.uz);
    s.r2 = atk.radius;
    s.windup = fuse;
    s.dur = long / LEG.speed;
    // Only the body hurts, the lane is the warning.
    s.damage = s.weight = 0;
    spawnHazard(w, s);
    fuse += s.dur + LEG.turn;
    x = f.stopX[n]!;
    z = f.stopZ[n]!;
  }
  f.web = Web.Walked;
  f.taut = (1 << (f.nails - 1)) - 1;
}

/** A pillar he grazes may push him aside, but nobody is struck beside the lane that was shown. */
function inLane(w: World, i: number, x: number, z: number): boolean {
  const h = w.hazards;
  for (let a = 0; a < h.cap; a++) if (h.active[a] && h.fired[a] && h.owner[a] === i && h.kind[a] === HazardKind.Cord && pointInHazard(w, a, x, z, HAZARD.heroPad)) return true;
  return false;
}

/** Turns him towards stop n, `rate` times as fast as he turns in walking. */
function face(w: World, i: number, n: number, rate: number): void {
  measureLeg(w.director.boss, n, w.enemies.x[i]!, w.enemies.z[i]!);
  if (leg.long >= NEAR) wish.yaw = yawOf(leg.ux, leg.uz);
  wish.turn = rate;
}

/** One step of his way: runs to the next nail, tears it out and turns, and falls to his knees at the last. */
function walkCord(w: World, i: number, atk: EnemyAttack, dt: number): number {
  const e = w.enemies;
  const f = w.director.boss;
  const h = w.hero;
  const r = e.radius[i]!;
  // Half a turn fits into the pause at a nail.
  face(w, i, f.torn, Math.PI / (LEG.turn * DEF.turnRate));
  // What a turn or a leg leaves of a step goes into the next one, or he would fall behind the lanes.
  f.nextT -= dt;
  if (f.nextT >= 0) return Act.Gait;
  const time = Math.min(dt, -f.nextT);
  const step = Math.min(LEG.speed * time, leg.long);
  const x = e.x[i]!;
  const z = e.z[i]!;
  breakAlong(w, x, z, x + leg.ux * (step + r), z + leg.uz * (step + r), r);
  syncBreakables(w);
  e.x[i] = x + leg.ux * step;
  e.z[i] = z + leg.uz * step;
  const reach = r + h.radius;
  if (!f.mark && f.left > 0 && dist2(e.x[i]!, e.z[i]!, h.x, h.z) <= reach * reach && inLane(w, i, h.x, h.z) && damageHero(w, blowDamage(w, i, atk.damage), i, HitFlag.Heavy, DamageType.Physical, blameFor(w, i)) >= 0) {
    f.mark = 1;
    f.left--;
  }
  if (leg.long - step > NEAR) return Act.Gait;

  f.torn++;
  // The cord he has come along goes with its second nail.
  f.taut &= -1 << (f.torn - 1);
  f.mark = 0;
  f.nextT = LEG.turn - (time - step / LEG.speed);
  if (f.torn < f.nails) return Act.Gait;
  w.events.push(Ev.Shake, 0, 0, e.x[i]!, e.z[i]!, 0, 0, COMBAT.trauma.heavy);
  holdSelf(w, i, LEG.knees, 0);
  return Act.Done;
}
