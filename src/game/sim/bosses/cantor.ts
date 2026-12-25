import { TAU } from '../../core/constants';
import { Ev, HitFlag } from '../../core/events';
import { DamageType, EnemyType, HazardKind, HazardShape } from '../../core/ids';
import { angleDelta, dist2, yawOf } from '../../core/math';
import { Act, type BossScript } from '../boss';
import { breakAlong } from '../breakables';
import { damageHero } from '../combat';
import { blameFor, blowDamage } from '../enemies';
import { hazardSpec, spawnHazard } from '../hazards';
import { blame, Cause } from '../ledger';
import { syncBreakables, type Vec2 } from '../nav';
import { BOSS, BOSS_AI, COMBAT, ENEMIES, type EnemyAttack } from '../tuning';
import { ATTACK_SLOTS, type World } from '../world';
import { chargeLength, escort, holdSelf, warning } from './parts';

/**
 * Osmund, the Drowned Cantor. What keeps him fair beside the rules of the stage: the bell has a safe ring under it and an
 * opening in every wave, and the cinders always leave lanes.
 */
const DEF = ENEMIES[EnemyType.Boss]!;
const indexOf = (id: string): number => DEF.attacks.findIndex((a) => a.id === id);
const Move = {
  Sweep: indexOf('sweep'), BellSlam: indexOf('bellslam'), ChainLine: indexOf('chainline'), Toll: indexOf('toll'),
  Mourners: indexOf('mourners'), CinderRain: indexOf('cinderrain'), Charge: indexOf('charge'),
} as const;
const LAST_PHASE = BOSS.phases.length - 1;
const RAD = Math.PI / 180;

const at: Vec2 = { x: 0, z: 0 };

export const CANTOR: BossScript = {
  ai: BOSS_AI,
  aimed: (k) => k !== Move.Toll && k !== Move.Mourners && k !== Move.CinderRain,
  ready: (w, _i, k) => k !== Move.Mourners || w.enemies.alive - 1 <= BOSS_AI.escortMax,

  reach(w, i, k, d) {
    const atk = DEF.attacks[k]!;
    if (d < atk.minRange) return Move.Sweep;
    if (d <= atk.range) return k;
    if (w.director.boss.walk < BOSS_AI.approach) return -1;
    return w.enemies.phase[i]! >= DEF.attacks[Move.Charge]!.phase && w.enemies.attackCds[i * ATTACK_SLOTS + Move.Charge]! <= 0 ? Move.Charge : Move.ChainLine;
  },

  begin(w, i, k) {
    const atk = DEF.attacks[k]!;
    if (k === Move.Sweep) {
      const s = warning(w, i, atk, HazardShape.Cone, atk.radius);
      s.r2 = (atk.arcDeg * RAD) / 2;
      spawnHazard(w, s);
    } else if (k === Move.BellSlam) spawnHazard(w, warning(w, i, atk, HazardShape.Circle, atk.radius));
    else if (k === Move.ChainLine) {
      const lines = lineCount(w, i, atk);
      for (let n = 0; n < lines; n++) {
        const s = warning(w, i, atk, HazardShape.Rect, atk.p.length!);
        s.r2 = atk.radius;
        spawnHazard(w, s);
      }
    } else if (k === Move.Charge) {
      const s = warning(w, i, atk, HazardShape.Rect, atk.p.length!);
      s.r2 = atk.radius;
      // Only the body hurts, the line is the warning.
      s.damage = 0;
      s.weight = 0;
      spawnHazard(w, s);
    } else if (k === Move.Toll) startToll(w, i, atk);
    placeWarnings(w, i, atk, k);
  },

  track(w, i, k, turning) {
    const atk = DEF.attacks[k]!;
    if (turning) placeWarnings(w, i, atk, k);
    if (k === Move.Toll) emitRings(w, i, atk, w.enemies.stateT[i]!);
  },

  release(w, i, k, blow) {
    const e = w.enemies;
    const f = w.director.boss;
    const atk = DEF.attacks[k]!;
    if (k === Move.BellSlam) {
      blow.x += Math.sin(e.yaw[i]!) * atk.p.ahead!;
      blow.z += Math.cos(e.yaw[i]!) * atk.p.ahead!;
      if (e.phase[i]! > 0) leaveCrack(w, i, blow.x, blow.z);
    } else if (k === Move.Mourners) escort(w, BOSS_AI, atk.p.husks!, atk.p.votaries!);
    else if (k === Move.CinderRain) {
      f.left = atk.p.drops!;
      f.nextT = 0;
    } else if (k === Move.Charge) return atk.active * (chargeLength(w, i, atk) / atk.p.length!);
    return atk.active;
  },

  act(w, i, k, dt) {
    const atk = DEF.attacks[k]!;
    if (k === Move.Toll) emitRings(w, i, atk, atk.windup + w.enemies.stateT[i]!);
    else if (k === Move.CinderRain) emitCinders(w, i, atk, dt);
    else if (k === Move.Charge && !rush(w, i, atk, dt)) return Act.Done;
    return Act.Clip;
  },
};

const lineCount = (w: World, i: number, atk: EnemyAttack): number => atk.p.lines! + (w.enemies.phase[i] === LAST_PHASE ? BOSS_AI.extraLines : 0);

/** Moves the warnings of the running attack with the body while it still turns. */
function placeWarnings(w: World, i: number, atk: EnemyAttack, k: number): void {
  if (k !== Move.Sweep && k !== Move.BellSlam && k !== Move.ChainLine && k !== Move.Charge) return;
  const e = w.enemies;
  const h = w.hazards;
  const x = e.x[i]!;
  const z = e.z[i]!;
  const yaw = e.yaw[i]!;
  const lines = k === Move.ChainLine ? lineCount(w, i, atk) : 1;
  let n = 0;
  for (let a = 0; a < h.cap; a++) {
    if (!h.active[a] || h.owner[a] !== i || h.fired[a] || h.keep[a] || h.kind[a] !== atk.hazard) continue;
    const ahead = k === Move.BellSlam ? atk.p.ahead! : 0;
    h.x[a] = x + Math.sin(yaw) * ahead;
    h.z[a] = z + Math.cos(yaw) * ahead;
    h.yaw[a] = k === Move.ChainLine ? yaw + (n - (lines - 1) / 2) * atk.p.fanDeg! * RAD : yaw;
    if (k === Move.Charge) h.r[a] = chargeLength(w, i, atk) + e.radius[i]!;
    n++;
  }
}

// ------------------------------------------------------------------------------------------------------- the bell tolls

function startToll(w: World, i: number, atk: EnemyAttack): void {
  const e = w.enemies;
  const f = w.director.boss;
  f.gapYaw = yawOf(w.hero.x - e.x[i]!, w.hero.z - e.z[i]!) + w.rng.range(-0.5, 0.5);
  // Towards the middle of the arena: next to the wall an opening could otherwise turn out of reach.
  const middle = yawOf(f.homeX - e.x[i]!, f.homeZ - e.z[i]!);
  f.gapTurn = (angleDelta(f.gapYaw, middle) < 0 ? -1 : 1) * BOSS_AI.tollTurnDeg * RAD;
  f.left = atk.p.rings! - 1;
  f.nextT = atk.windup + atk.p.gap! - BOSS_AI.fairWarning;
  tollRing(w, i, atk, atk.windup);
}

/** Later rings of a toll appear one warning ahead of their beat, each with its opening turned a little further. */
function emitRings(w: World, i: number, atk: EnemyAttack, t: number): void {
  const f = w.director.boss;
  if (f.left <= 0 || t < f.nextT) return;
  f.left--;
  f.nextT += atk.p.gap!;
  f.gapYaw += f.gapTurn;
  tollRing(w, i, atk, BOSS_AI.fairWarning);
}

function tollRing(w: World, i: number, atk: EnemyAttack, windup: number): void {
  const from = BOSS_AI.tollFrom;
  const s = warning(w, i, atk, HazardShape.Ring, from + atk.p.width!);
  s.r2 = from;
  s.windup = windup;
  s.grow = atk.p.speed!;
  s.dur = (atk.radius - from - atk.p.width!) / atk.p.speed!;
  s.yaw = w.director.boss.gapYaw;
  s.gap = BOSS_AI.tollGapDeg * RAD;
  spawnHazard(w, s);
}

// --------------------------------------------------------------------------------------------------- fire on the ground

/** Drops cinders one after the other; two that burn at the same time never close the lane between them. */
function emitCinders(w: World, i: number, atk: EnemyAttack, dt: number): void {
  const f = w.director.boss;
  f.nextT -= dt;
  if (f.left <= 0 || f.nextT > 0) return;
  f.nextT += atk.active / atk.p.drops!;
  f.left--;
  if (!(f.left % BOSS_AI.rainAimed === 0 && laneFree(w, i, atk, w.hero.x, w.hero.z)) && !scatterCinder(w, i, atk)) return;
  const s = warning(w, i, atk, HazardShape.Circle, atk.radius);
  s.x = at.x;
  s.z = at.z;
  s.windup = atk.p.fuse!;
  s.dtype = DamageType.Fire;
  spawnHazard(w, s);
}

function scatterCinder(w: World, i: number, atk: EnemyAttack): boolean {
  for (let tries = 0; tries < CINDER_TRIES; tries++) {
    const a = w.rng.range(0, TAU);
    const d = Math.sqrt(w.rng.next()) * atk.p.spread!;
    if (laneFree(w, i, atk, w.hero.x + Math.sin(a) * d, w.hero.z + Math.cos(a) * d)) return true;
  }
  return false;
}
const CINDER_TRIES = 14;

/** True when a cinder at (x, z), copied to `at`, keeps the lane to every other one still burning. */
function laneFree(w: World, i: number, atk: EnemyAttack, x: number, z: number): boolean {
  const h = w.hazards;
  const gap = atk.radius * 2 + BOSS_AI.rainLane;
  at.x = x;
  at.z = z;
  for (let a = 0; a < h.cap; a++) {
    if (h.active[a] && h.owner[a] === i && h.kind[a] === atk.hazard && dist2(h.x[a]!, h.z[a]!, x, z) < gap * gap) return false;
  }
  return true;
}

/** Burning ground where the bell came down. */
function leaveCrack(w: World, i: number, x: number, z: number): void {
  const h = w.hazards;
  const crack = BOSS_AI.crack;
  let n = 0;
  for (let a = 0; a < h.cap; a++) if (h.active[a] && h.kind[a] === HazardKind.FirePatch && h.team[a] === 1) n++;
  if (n >= crack.max) return;
  const s = hazardSpec(HazardKind.FirePatch, HazardShape.Circle, 1, x, z, crack.radius);
  s.windup = crack.windup;
  s.dur = crack.seconds;
  s.tickEvery = crack.tick;
  s.damage = blowDamage(w, i, crack.dps * crack.tick);
  s.dtype = DamageType.Fire;
  s.owner = i;
  s.by = blame(w, i, Cause.Crack);
  s.keep = true;
  spawnHazard(w, s);
}

// ----------------------------------------------------------------------------------------------------------- the charge

/** One step of the charge. False when it ended in the wall: he knocked himself out. */
function rush(w: World, i: number, atk: EnemyAttack, dt: number): boolean {
  const e = w.enemies;
  const f = w.director.boss;
  const h = w.hero;
  const r = e.radius[i]!;
  const ux = Math.sin(e.yaw[i]!);
  const uz = Math.cos(e.yaw[i]!);
  const step = (atk.p.length! / atk.active) * dt;
  const x = e.x[i]!;
  const z = e.z[i]!;
  breakAlong(w, x, z, x + ux * (step + r), z + uz * (step + r), r);
  syncBreakables(w);
  const free = Math.min(step, chargeLength(w, i, atk));
  e.x[i] = x + ux * free;
  e.z[i] = z + uz * free;
  const reach = r + h.radius;
  if (!f.mark && dist2(e.x[i]!, e.z[i]!, h.x, h.z) <= reach * reach && damageHero(w, blowDamage(w, i, atk.damage), i, HitFlag.Heavy, DamageType.Physical, blameFor(w, i)) >= 0) f.mark = 1;
  if (chargeLength(w, i, atk) >= step * 0.5) return true;

  w.events.push(Ev.Shake, 0, 0, e.x[i]!, e.z[i]!, 0, 0, COMBAT.trauma.boss);
  holdSelf(w, i, BOSS_AI.crashStun, BOSS_AI.crashStagger);
  return false;
}
