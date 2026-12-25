import { TAU } from '../core/constants';
import { Ev, HitFlag } from '../core/events';
import { Anim, DamageType, EnemyState, EnemyType, HazardKind, HazardShape, Life, Status, Tier } from '../core/ids';
import { angleDelta, clamp01, dist2, yawOf } from '../core/math';
import { stepAffixes } from './affixes';
import { breakAlong } from './breakables';
import { damageEnemy, damageHero, pushHero } from './combat';
import { findSpot } from './director';
import { attackPhase, blameFor, blowDamage, enter, moveBody, paceOf, playOnce, spawnEnemy, walkCycle, wish } from './enemies';
import { cancelHazards, freeHazard, hazardSpec, spawnHazard } from './hazards';
import { blame, Cause } from './ledger';
import { castCircle, syncBreakables, type Vec2 } from './nav';
import { BOSS, BOSS_AI, COMBAT, ENEMIES, type EnemyAttack } from './tuning';
import { ATTACK_SLOTS, type World } from './world';

/**
 * Osmund, the Drowned Cantor. The fight is a loop of chains (BOSS_AI.patterns) with a rest after each. Rules that keep it
 * fair: a warning is final for BOSS_AI.fairWarning seconds before it goes off, chained attacks each bring their own
 * warning, the bell has a safe ring under it and an opening in every wave, and the cinders always leave lanes.
 *
 * EnemyPool.state carries the body (Chase = walking, Windup, Active, Recover, Stun, Cutscene = untouchable);
 * BossFight carries the script.
 */
export const BossMode = { None: 0, Intro: 1, Fight: 2, Change: 3, Enrage: 4 } as const;

export interface BossFight {
  /** BossMode. */
  mode: number;
  /** Arena: the boss never leaves it. */
  homeX: number;
  homeZ: number;
  arena: number;
  /** Running chain (index into BOSS_AI.patterns[phase]) or -1, the attack inside it, and the chain before. */
  chain: number;
  step: number;
  lastChain: number;
  /** Seconds of rest left, and seconds spent walking up for the next attack. */
  rest: number;
  walk: number;
  /** Seconds in the last phase; 1 once berserk. */
  lastPhaseT: number;
  enraged: number;
  /** Rings or cinders still to come, seconds to the next one, and direction and turn of the opening in the rings. */
  left: number;
  nextT: number;
  gapYaw: number;
  gapTurn: number;
  /** 1 once the running charge has hit the hero, or the running scene has shown its high point. */
  mark: number;
}

export const createBossFight = (): BossFight => ({
  mode: BossMode.None, homeX: 0, homeZ: 0, arena: 0, chain: -1, step: 0, lastChain: -1, rest: 0, walk: 0, lastPhaseT: 0, enraged: 0,
  left: 0, nextT: 0, gapYaw: 0, gapTurn: 0, mark: 0,
});

const DEF = ENEMIES[EnemyType.Boss]!;
const indexOf = (id: string): number => DEF.attacks.findIndex((a) => a.id === id);
const Move = {
  Sweep: indexOf('sweep'), BellSlam: indexOf('bellslam'), ChainLine: indexOf('chainline'), Toll: indexOf('toll'),
  Mourners: indexOf('mourners'), CinderRain: indexOf('cinderrain'), Charge: indexOf('charge'),
} as const;
const PATTERNS: readonly (readonly (readonly number[])[])[] = BOSS_AI.patterns.map((phase) => phase.map((chain) => chain.map(indexOf)));
const LAST_PHASE = BOSS.phases.length - 1;
const RAD = Math.PI / 180;

const at: Vec2 = { x: 0, z: 0 };

// ------------------------------------------------------------------------------------------------------ life of a fight

/** Lets the boss rise at a point. Returns its enemy index, or -1. */
export function startBoss(w: World, x: number, z: number, arena: number, affix: number): number {
  const i = spawnEnemy(w, EnemyType.Boss, x, z, Tier.Boss, affix, -1, false);
  if (i < 0) return -1;
  const e = w.enemies;
  const f = w.director.boss;
  f.homeX = x;
  f.homeZ = z;
  f.arena = arena;
  f.chain = f.lastChain = -1;
  f.step = 0;
  f.rest = 0;
  f.lastPhaseT = 0;
  f.enraged = 0;
  f.left = 0;
  w.boss = i;
  e.yaw[i] = e.pyaw[i] = yawOf(w.hero.x - x, w.hero.z - z);
  scene(w, i, BossMode.Intro, BOSS.introSeconds, Anim.Spawn);
  e.y[i] = -BOSS_AI.riseDepth;
  return i;
}

/** Untouchable for a while: intro, change of phase, berserk roar. */
function scene(w: World, i: number, mode: number, seconds: number, anim: number): void {
  const e = w.enemies;
  const f = w.director.boss;
  f.mode = mode;
  f.mark = 0;
  f.left = 0;
  enter(e, i, EnemyState.Cutscene, seconds);
  playOnce(e, i, anim);
}

export function stepBoss(w: World, i: number, dt: number): void {
  const e = w.enemies;
  const f = w.director.boss;
  e.stateT[i] = e.stateT[i]! + dt;
  if (f.mode !== BossMode.Fight) {
    stepScene(w, i);
    return;
  }
  if (nextPhaseReached(w, i)) {
    changePhase(w, i);
    return;
  }
  if (e.state[i] === EnemyState.Stun) {
    stunned(w, i, dt);
    return;
  }
  if (e.phase[i] === LAST_PHASE && !f.enraged) {
    f.lastPhaseT += dt;
    if (f.lastPhaseT >= BOSS_AI.enrageAfter && e.state[i] === EnemyState.Chase) {
      f.enraged = 1;
      scene(w, i, BossMode.Enrage, BOSS_AI.enrageRoar, Anim.Roar);
      w.events.push(Ev.BossPhase, i, LAST_PHASE, e.x[i]!, e.z[i]!, 0, 0, 1);
      return;
    }
  }
  switch (e.state[i]) {
    case EnemyState.Windup:
      windUp(w, i);
      break;
    case EnemyState.Active:
      act(w, i, dt);
      break;
    case EnemyState.Recover:
      wish.turn = 0;
      if (e.stateT[i]! >= e.stateDur[i]!) nextStep(w, i);
      break;
    default:
      walk(w, i, dt);
  }
  if (e.affix[i] !== 0) stepAffixes(w, i, dt);
  moveBody(w, i, dt);
  stayInside(w, i);
  if (e.state[i] === EnemyState.Chase) walkCycle(w, i, dt);
  else if (e.state[i] !== EnemyState.Stun) attackPhase(e, i, DEF);
}

const nextPhaseReached = (w: World, i: number): boolean => {
  const e = w.enemies;
  const phase = e.phase[i]!;
  // A stagger window is the hero's: the change waits for its end.
  return phase < LAST_PHASE && e.state[i] !== EnemyState.Stun && e.hp[i]! <= e.maxHp[i]! * BOSS.phases[phase + 1]!;
};

function changePhase(w: World, i: number): void {
  const e = w.enemies;
  const f = w.director.boss;
  const phase = e.phase[i]! + 1;
  e.phase[i] = phase;
  f.chain = f.lastChain = -1;
  f.lastPhaseT = 0;
  clearGround(w);
  e.attackCds.fill(0, i * ATTACK_SLOTS, (i + 1) * ATTACK_SLOTS);
  scene(w, i, BossMode.Change, BOSS_AI.changeSeconds, Anim.Roar);
  const h = w.hero;
  if (dist2(e.x[i]!, e.z[i]!, h.x, h.z) < BOSS_AI.changeReach * BOSS_AI.changeReach) pushHero(w, h.x - e.x[i]!, h.z - e.z[i]!, BOSS_AI.changePush);
  w.events.push(Ev.BossPhase, i, phase, e.x[i]!, e.z[i]!);
  w.events.push(Ev.Shake, 0, 0, e.x[i]!, e.z[i]!, 0, 0, COMBAT.trauma.epic);
}

/** Takes every enemy area and missile off the field. */
function clearGround(w: World): void {
  const h = w.hazards;
  for (let k = 0; k < h.cap; k++) if (h.active[k] && h.team[k] === 1) freeHazard(w, k);
}

function stepScene(w: World, i: number): void {
  const e = w.enemies;
  const f = w.director.boss;
  // Hits do not hurt during a scene, but a status may still arrive: it does not count either. The stagger bar just rests.
  e.state[i] = EnemyState.Cutscene;
  e.stun[i] = e.freeze[i] = 0;
  e.status[i] = e.status[i]! & ~(Status.Staggered | Status.Stun);
  const t = clamp01(e.stateT[i]! / e.stateDur[i]!);
  if (f.mode === BossMode.Intro) {
    const rise = clamp01(t / BOSS_AI.riseShare);
    e.y[i] = -BOSS_AI.riseDepth * (1 - rise) * (1 - rise);
    if (rise < 1) e.animT[i] = rise;
    else {
      if (!f.mark) highPoint(w, i);
      e.anim[i] = Anim.Roar;
      e.animT[i] = (t - BOSS_AI.riseShare) / (1 - BOSS_AI.riseShare);
    }
  } else {
    e.anim[i] = Anim.Roar;
    e.animT[i] = t;
    if (!f.mark && t >= 0.4) {
      highPoint(w, i);
      if (f.mode === BossMode.Change) escort(w, BOSS_AI.husks[e.phase[i]!]!, BOSS_AI.votaries[e.phase[i]!]!);
    }
  }
  if (t < 1) return;
  e.y[i] = 0;
  f.mode = BossMode.Fight;
  f.rest = 0;
  enter(e, i, EnemyState.Chase, 0);
}

function highPoint(w: World, i: number): void {
  w.director.boss.mark = 1;
  w.events.push(Ev.Shake, 0, 0, w.enemies.x[i]!, w.enemies.z[i]!, 0, 0, COMBAT.trauma.boss);
}

function escort(w: World, husks: number, votaries: number): void {
  for (let n = 0; n < husks + votaries; n++) {
    const type = n < husks ? EnemyType.Husk : EnemyType.Votary;
    if (escortSpot(w, ENEMIES[type]!.radius)) spawnEnemy(w, type, at.x, at.z, Tier.Normal, 0, -1, true);
  }
}

/** Free ground near the hero, inside the arena and not under the robe of the boss, into `at`. */
function escortSpot(w: World, r: number): boolean {
  const h = w.hero;
  const f = w.director.boss;
  const body = w.enemies.radius[w.boss]! + r;
  for (let tries = 0; tries < ESCORT_TRIES; tries++) {
    if (!findSpot(w, h.x, h.z, BOSS_AI.escortFrom, BOSS_AI.escortTo, r, at)) return false;
    if (dist2(at.x, at.z, f.homeX, f.homeZ) <= f.arena * f.arena && dist2(at.x, at.z, w.enemies.x[w.boss]!, w.enemies.z[w.boss]!) > body * body) return true;
  }
  return false;
}
const ESCORT_TRIES = 6;

function stunned(w: World, i: number, dt: number): void {
  const e = w.enemies;
  const f = w.director.boss;
  f.chain = -1;
  f.left = 0;
  wish.turn = 0;
  e.anim[i] = Anim.Stun;
  e.animT[i] = e.animT[i]! + dt;
  if (e.stun[i]! <= 0) {
    enter(e, i, EnemyState.Chase, 0);
    f.rest = BOSS_AI.rest[e.phase[i]!]! * 0.5;
  }
  moveBody(w, i, dt);
  stayInside(w, i);
}

function stayInside(w: World, i: number): void {
  const e = w.enemies;
  const f = w.director.boss;
  const dx = e.x[i]! - f.homeX;
  const dz = e.z[i]! - f.homeZ;
  const d = Math.sqrt(dx * dx + dz * dz);
  const most = f.arena - e.radius[i]!;
  if (d <= most) return;
  e.x[i] = f.homeX + (dx / d) * most;
  e.z[i] = f.homeZ + (dz / d) * most;
}

// ------------------------------------------------------------------------------------------------------- the script

const heroDistance = (w: World, i: number): number => Math.sqrt(dist2(w.enemies.x[i]!, w.enemies.z[i]!, w.hero.x, w.hero.z));
const pace = (w: World, i: number): number => paceOf(w, i, DEF) * BOSS.phaseSpeed[w.enemies.phase[i]!]! * (w.director.boss.enraged ? BOSS_AI.enragePace : 1);

/** Between attacks: follows the hero, rests, then starts the next attack as soon as it is in reach and faces him. */
function walk(w: World, i: number, dt: number): void {
  const e = w.enemies;
  const f = w.director.boss;
  const h = w.hero;
  const d = heroDistance(w, i);
  const facing = yawOf(h.x - e.x[i]!, h.z - e.z[i]!);
  wish.yaw = facing;
  if (d > DEF.keepMax) {
    const v = pace(w, i);
    wish.vx = Math.sin(facing) * v;
    wish.vz = Math.cos(facing) * v;
  }
  if (h.dead) return;
  f.rest -= dt;
  if (f.rest > 0) return;
  if (f.chain < 0) chooseChain(w, i);
  f.walk += dt;
  const k = reachable(w, i, PATTERNS[e.phase[i]!]![f.chain]![f.step]!, d);
  if (k < 0) return;
  const aimed = k !== Move.Toll && k !== Move.Mourners && k !== Move.CinderRain;
  if (aimed && Math.abs(angleDelta(e.yaw[i]!, facing)) > BOSS_AI.facing) return;
  begin(w, i, k);
}

/** Picks the next chain: the signature one when a phase opens, then any but the last whose first attack is ready. */
function chooseChain(w: World, i: number): void {
  const e = w.enemies;
  const f = w.director.boss;
  const chains = PATTERNS[e.phase[i]!]!;
  let pick = 0;
  if (f.lastChain >= 0) {
    let n = 0;
    for (let c = 0; c < chains.length; c++) {
      // Reservoir pick: every ready chain is equally likely.
      if (c !== f.lastChain && chainReady(w, i, chains[c]!) && w.rng.next() * ++n < 1) pick = c;
    }
    if (n === 0) pick = (f.lastChain + 1) % chains.length;
  }
  f.chain = pick;
  f.lastChain = pick;
  f.step = 0;
  f.walk = 0;
}

function chainReady(w: World, i: number, chain: readonly number[]): boolean {
  const first = chain[0]!;
  if (w.enemies.attackCds[i * ATTACK_SLOTS + first]! > 0) return false;
  return first !== Move.Mourners || w.enemies.alive - 1 <= BOSS_AI.escortMax;
}

/** The planned attack, a substitute when the hero is too close or stays too far away for it, or -1 to keep walking. */
function reachable(w: World, i: number, k: number, d: number): number {
  const atk = DEF.attacks[k]!;
  if (d < atk.minRange) return Move.Sweep;
  if (d <= atk.range) return k;
  if (w.director.boss.walk < BOSS_AI.approach) return -1;
  return w.enemies.phase[i]! >= DEF.attacks[Move.Charge]!.phase && w.enemies.attackCds[i * ATTACK_SLOTS + Move.Charge]! <= 0 ? Move.Charge : Move.ChainLine;
}

function nextStep(w: World, i: number): void {
  const e = w.enemies;
  const f = w.director.boss;
  enter(e, i, EnemyState.Chase, 0);
  f.walk = 0;
  f.step++;
  if (f.chain >= 0 && f.step < PATTERNS[e.phase[i]!]![f.chain]!.length) return;
  f.chain = -1;
  f.rest = BOSS_AI.rest[e.phase[i]!]! * (f.enraged ? BOSS_AI.enrageRest : 1);
}

// --------------------------------------------------------------------------------------------------------- attacks

function begin(w: World, i: number, k: number): void {
  const e = w.enemies;
  const f = w.director.boss;
  const atk = DEF.attacks[k]!;
  enter(e, i, EnemyState.Windup, atk.windup);
  playOnce(e, i, atk.anim);
  // He plants his arms: a body that slid on would leave its own warning behind.
  e.vx[i] = e.vz[i] = 0;
  e.attack[i] = k;
  e.attackCds[i * ATTACK_SLOTS + k] = atk.cooldown;
  f.mark = 0;
  f.left = 0;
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
  } else if (k === Move.Toll) {
    f.gapYaw = yawOf(w.hero.x - e.x[i]!, w.hero.z - e.z[i]!) + w.rng.range(-0.5, 0.5);
    // Towards the middle of the arena: next to the wall an opening could otherwise turn out of reach.
    const middle = yawOf(f.homeX - e.x[i]!, f.homeZ - e.z[i]!);
    f.gapTurn = (angleDelta(f.gapYaw, middle) < 0 ? -1 : 1) * BOSS_AI.tollTurnDeg * RAD;
    f.left = atk.p.rings! - 1;
    f.nextT = atk.windup + atk.p.gap! - BOSS_AI.fairWarning;
    tollRing(w, i, atk, atk.windup);
  }
  placeWarnings(w, i, atk, k);
  w.events.push(Ev.EnemyAttack, i, k, e.x[i]!, e.z[i]!, Math.sin(e.yaw[i]!), Math.cos(e.yaw[i]!), atk.windup, EnemyType.Boss);
}

const lineCount = (w: World, i: number, atk: EnemyAttack): number => atk.p.lines! + (w.enemies.phase[i] === LAST_PHASE ? BOSS_AI.extraLines : 0);

function warning(w: World, i: number, atk: EnemyAttack, shape: number, r: number): ReturnType<typeof hazardSpec> {
  const s = hazardSpec(atk.hazard, shape, 1, w.enemies.x[i]!, w.enemies.z[i]!, r);
  s.yaw = w.enemies.yaw[i]!;
  s.windup = atk.windup;
  s.damage = blowDamage(w, i, atk.damage);
  s.owner = i;
  s.by = blameFor(w, i);
  s.weight = atk.weight === 'boss' ? 3 : 2;
  return s;
}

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

/** Free run ahead: to a wall, or to the edge of the arena. */
function chargeLength(w: World, i: number, atk: EnemyAttack): number {
  const e = w.enemies;
  const f = w.director.boss;
  const ux = Math.sin(e.yaw[i]!);
  const uz = Math.cos(e.yaw[i]!);
  const ox = e.x[i]! - f.homeX;
  const oz = e.z[i]! - f.homeZ;
  const b = ox * ux + oz * uz;
  const most = f.arena - e.radius[i]!;
  const edge = -b + Math.sqrt(Math.max(0, b * b - (ox * ox + oz * oz - most * most)));
  return castCircle(w.nav, e.x[i]!, e.z[i]!, ux, uz, Math.min(atk.p.length!, Math.max(0, edge)), e.radius[i]!, true);
}

function windUp(w: World, i: number): void {
  const e = w.enemies;
  const f = w.director.boss;
  const k = e.attack[i]!;
  const atk = DEF.attacks[k]!;
  if (e.stateT[i]! < atk.windup - BOSS_AI.fairWarning) {
    wish.yaw = yawOf(w.hero.x - e.x[i]!, w.hero.z - e.z[i]!);
    placeWarnings(w, i, atk, k);
  } else wish.turn = 0;
  if (k === Move.Toll) emitRings(w, i, atk, e.stateT[i]!);
  if (e.stateT[i]! < e.stateDur[i]!) return;

  let active = atk.active;
  let x = e.x[i]!;
  let z = e.z[i]!;
  if (k === Move.BellSlam) {
    x += Math.sin(e.yaw[i]!) * atk.p.ahead!;
    z += Math.cos(e.yaw[i]!) * atk.p.ahead!;
    if (e.phase[i]! > 0) leaveCrack(w, i, x, z);
  } else if (k === Move.Mourners) escort(w, atk.p.husks!, atk.p.votaries!);
  else if (k === Move.CinderRain) {
    f.left = atk.p.drops!;
    f.nextT = 0;
  } else if (k === Move.Charge) active *= chargeLength(w, i, atk) / atk.p.length!;
  enter(e, i, EnemyState.Active, active);
  w.events.push(Ev.EnemyImpact, i, k, x, z, Math.sin(e.yaw[i]!), Math.cos(e.yaw[i]!), atk.radius, EnemyType.Boss);
  w.events.push(Ev.Shake, 0, 0, x, z, 0, 0, atk.weight === 'boss' ? COMBAT.trauma.boss : COMBAT.trauma.heavy);
}

function act(w: World, i: number, dt: number): void {
  const e = w.enemies;
  const k = e.attack[i]!;
  const atk = DEF.attacks[k]!;
  const f = w.director.boss;
  wish.turn = 0;
  if (k === Move.Toll) emitRings(w, i, atk, atk.windup + e.stateT[i]!);
  else if (k === Move.CinderRain) emitCinders(w, i, atk, dt);
  else if (k === Move.Charge && !rush(w, i, atk, dt)) return;
  if (e.stateT[i]! < e.stateDur[i]!) return;
  const chained = f.chain >= 0 && f.step + 1 < PATTERNS[e.phase[i]!]![f.chain]!.length;
  enter(e, i, EnemyState.Recover, atk.recover * (chained ? BOSS_AI.chainRecover : 1));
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

/** One step of the charge. False when it ended in the wall: the boss knocked itself out. */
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
  e.stagger[i] = Math.min(1, e.stagger[i]! + BOSS_AI.crashStagger);
  e.stun[i] = Math.max(e.stun[i]!, BOSS_AI.crashStun);
  enter(e, i, EnemyState.Stun, BOSS_AI.crashStun);
  playOnce(e, i, Anim.Stun);
  return false;
}

// ----------------------------------------------------------------------------------------------------------- death

/** Runs on the boss corpse every step: the field clears, the escort falls with its cantor, the hall shakes. `before` = its deathT one step ago. */
export function stepBossDeath(w: World, i: number, before: number): void {
  const e = w.enemies;
  if (before === 0) {
    e.anim[i] = Anim.Death;
    clearGround(w);
    cancelHazards(w, i);
    for (let k = 0; k < e.cap; k++) if (e.life[k] === Life.Alive) damageEnemy(w, k, e.maxHp[k]! + e.shield[k]!, DamageType.Holy, 0, 0, 0, 0);
  }
  for (let k = 0; k < BOSS_AI.deathShakes.length; k++) {
    const when = BOSS_AI.deathShakes[k]!;
    if (when >= before && when < e.deathT[i]!) w.events.push(Ev.Shake, 0, 0, e.x[i]!, e.z[i]!, 0, 0, COMBAT.trauma.epic);
  }
}
