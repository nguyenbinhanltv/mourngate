import { Ev } from '../core/events';
import { Anim, DamageType, EnemyState, EnemyType, Life, Status, Tier } from '../core/ids';
import { angleDelta, clamp01, dist2, yawOf } from '../core/math';
import { stepAffixes } from './affixes';
import { CANTOR } from './bosses/cantor';
import { escort, heroDistance } from './bosses/parts';
import { WRIGHT } from './bosses/wright';
import { damageEnemy, pushHero } from './combat';
import { attackPhase, enter, moveBody, paceOf, playOnce, spawnEnemy, walkCycle, wish } from './enemies';
import { cancelHazards, freeHazard } from './hazards';
import type { Vec2 } from './nav';
import { BOSS, BOSS_AI, COMBAT, ENEMIES, WRIGHT_AI, type BossAi } from './tuning';
import { clearWax } from './wax';
import { ATTACK_SLOTS, type World } from './world';

/**
 * The stage of the great enemies: entrance, phases, rage, stagger, walking, the loop of chains (BossAi.patterns) with a rest
 * after each, and the fall. What an attack does is up to the script of the one who fights (sim/bosses). Rules that keep every
 * fight fair: a warning is final for BossAi.fairWarning seconds before it goes off, and chained attacks each bring their own.
 *
 * EnemyPool.state carries the body (Chase = walking, Windup, Active, Recover, Stun, Cutscene = untouchable);
 * BossFight carries the script.
 */
export const BossMode = { None: 0, Intro: 1, Fight: 2, Change: 3, Enrage: 4 } as const;

/** What acting leaves for the stage to draw: the attack clip, the gait, or nothing because the script has ended the attack. */
export const Act = { Clip: 0, Gait: 1, Done: 2 } as const;

/** The moves of one great enemy. i = his index, k = attack index in ENEMIES. */
export interface BossScript {
  readonly ai: BossAi;
  /** True when he has to face the hero before k starts. */
  aimed(k: number): boolean;
  /** May a chain start with k? Its cooldown is over already. */
  ready?(w: World, i: number, k: number): boolean;
  /** At `d` metres from the hero: k, a substitute, or -1 to keep walking. */
  reach(w: World, i: number, k: number, d: number): number;
  /** Spawns the warnings. */
  begin(w: World, i: number, k: number): void;
  /** Every step of the wind-up. `turning`: he still follows the hero, and his warnings may move with him. */
  track(w: World, i: number, k: number, turning: boolean): void;
  /** The strike. Returns its active time and moves `blow` off his feet. It may end the attack at once with `holdSelf`. */
  release(w: World, i: number, k: number, blow: Vec2): number;
  /** Every step of the active time. Returns an Act. */
  act(w: World, i: number, k: number, dt: number): number;
  /** Every step he lives, whatever he does, and every step of his corpse. */
  tick?(w: World, i: number, dt: number): void;
  /** His chain is over, by its end, a stun, a change of phase or his death. May be called when nothing is left to take away. */
  drop?(w: World, i: number): void;
  /** True while his affixes have to wait. */
  quiet?(w: World, i: number): boolean;
}
/** Getters, because of the circle of imports: whoever loads a script first gets here before that script exists. */
export const SCRIPTS: Readonly<Record<number, BossScript>> = {
  get [EnemyType.Boss]() { return CANTOR; },
  get [EnemyType.Wright]() { return WRIGHT; },
};

export interface BossFight {
  /** BossMode. */
  mode: number;
  /** Arena: the boss never leaves it. */
  homeX: number;
  homeZ: number;
  arena: number;
  /** Running chain (index into BossAi.patterns[phase]) or -1, the attack inside it, and the chain before. */
  chain: number;
  step: number;
  lastChain: number;
  /** Seconds of rest left, and seconds spent walking up for the next attack. */
  rest: number;
  walk: number;
  /** Seconds in the last phase; 1 once berserk. */
  lastPhaseT: number;
  enraged: number;
  /** Rings, cinders or blows still to come, seconds to the next one, and direction and turn of the opening in the rings. */
  left: number;
  nextT: number;
  gapYaw: number;
  gapTurn: number;
  /** 1 once the running charge has hit the hero, or the running scene has shown its high point. */
  mark: number;
  /** Nails of the web in the order they fell: how many, where, and seconds since they landed, below 0 while falling. */
  nails: number;
  readonly nailX: Float32Array;
  readonly nailZ: Float32Array;
  readonly nailT: Float32Array;
  /** Seconds until all of them are gone into the floor, -1 while they stand. */
  nailEnd: number;
  /** He has torn out that many, the first ones first. */
  torn: number;
  /** Where he turns while he runs along the cords: at nail n, or as near to it as he gets. */
  readonly stopX: Float32Array;
  readonly stopZ: Float32Array;
  /** Web. */
  web: number;
  /** One bit per taut cord: cord n runs from nail n to the next, the last one back to nail 0. */
  taut: number;
  /** 1 while the cords are red and will hold him at the pull. */
  bound: number;
}
/** Cords between the nails: none; all slack and harmless; the taut ones red, the others slack; the taut ones alone, and he runs along them. */
export const Web = { None: 0, Slack: 1, Red: 2, Walked: 3 } as const;
/** Nails in one web at most. */
export const NAILS = 5;

export const createBossFight = (): BossFight => ({
  mode: BossMode.None, homeX: 0, homeZ: 0, arena: 0, chain: -1, step: 0, lastChain: -1, rest: 0, walk: 0, lastPhaseT: 0, enraged: 0,
  left: 0, nextT: 0, gapYaw: 0, gapTurn: 0, mark: 0,
  nails: 0, nailX: new Float32Array(NAILS), nailZ: new Float32Array(NAILS), nailT: new Float32Array(NAILS), nailEnd: -1,
  torn: 0, stopX: new Float32Array(NAILS), stopZ: new Float32Array(NAILS), web: Web.None, taut: 0, bound: 0,
});

/** BossAi.patterns with attack indices in place of ids. */
const chainsOf = (type: number, ai: BossAi): readonly (readonly (readonly number[])[])[] =>
  ai.patterns.map((phase) => phase.map((chain) => chain.map((id) => ENEMIES[type]!.attacks.findIndex((a) => a.id === id))));
const CHAINS: Readonly<Record<number, ReturnType<typeof chainsOf>>> = {
  [EnemyType.Boss]: chainsOf(EnemyType.Boss, BOSS_AI), [EnemyType.Wright]: chainsOf(EnemyType.Wright, WRIGHT_AI),
};
const LAST_PHASE = BOSS.phases.length - 1;

const scriptOf = (w: World, i: number): BossScript => SCRIPTS[w.enemies.type[i]!]!;
const blow: Vec2 = { x: 0, z: 0 };

// ------------------------------------------------------------------------------------------------------ life of a fight

/** Lets a great enemy rise at a point. Returns its enemy index, or -1. */
export function startBoss(w: World, x: number, z: number, arena: number, affix: number, type: number = EnemyType.Boss): number {
  const i = spawnEnemy(w, type, x, z, Tier.Boss, affix, -1, false);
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
  clearWeb(f);
  w.boss = i;
  e.yaw[i] = e.pyaw[i] = yawOf(w.hero.x - x, w.hero.z - z);
  scene(w, i, BossMode.Intro, BOSS.introSeconds, Anim.Spawn);
  e.y[i] = -scriptOf(w, i).ai.riseDepth;
  return i;
}

/** No nail and no cord: the start of a fight, and its end when the hero falls. */
export function clearWeb(f: BossFight): void {
  f.nails = f.torn = f.web = f.taut = f.bound = 0;
  f.nailEnd = -1;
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
  const script = scriptOf(w, i);
  e.stateT[i] = e.stateT[i]! + dt;
  script.tick?.(w, i, dt);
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
    if (f.lastPhaseT >= script.ai.enrageAfter && e.state[i] === EnemyState.Chase) {
      f.enraged = 1;
      scene(w, i, BossMode.Enrage, script.ai.enrageRoar, Anim.Roar);
      w.events.push(Ev.BossPhase, i, LAST_PHASE, e.x[i]!, e.z[i]!, 0, 0, 1);
      return;
    }
  }
  let show: number = Act.Clip;
  switch (e.state[i]) {
    case EnemyState.Windup:
      windUp(w, i);
      break;
    case EnemyState.Active:
      show = act(w, i, dt);
      break;
    case EnemyState.Recover:
      wish.turn = 0;
      if (e.stateT[i]! >= e.stateDur[i]!) nextStep(w, i);
      break;
    default:
      walk(w, i, dt);
  }
  if (e.affix[i] !== 0 && !script.quiet?.(w, i)) stepAffixes(w, i, dt);
  moveBody(w, i, dt);
  stayInside(w, i);
  if (e.state[i] === EnemyState.Chase || show === Act.Gait) walkCycle(w, i, dt);
  else if (e.state[i] !== EnemyState.Stun) attackPhase(e, i, ENEMIES[e.type[i]!]!);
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
  const script = scriptOf(w, i);
  const phase = e.phase[i]! + 1;
  e.phase[i] = phase;
  f.chain = f.lastChain = -1;
  f.lastPhaseT = 0;
  script.drop?.(w, i);
  clearGround(w);
  e.attackCds.fill(0, i * ATTACK_SLOTS, (i + 1) * ATTACK_SLOTS);
  scene(w, i, BossMode.Change, script.ai.changeSeconds, Anim.Roar);
  const h = w.hero;
  if (dist2(e.x[i]!, e.z[i]!, h.x, h.z) < script.ai.changeReach * script.ai.changeReach) pushHero(w, h.x - e.x[i]!, h.z - e.z[i]!, script.ai.changePush);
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
  const { ai } = scriptOf(w, i);
  // Hits do not hurt during a scene, but a status may still arrive: it does not count either. The stagger bar just rests.
  e.state[i] = EnemyState.Cutscene;
  e.stun[i] = e.freeze[i] = 0;
  e.status[i] = e.status[i]! & ~(Status.Staggered | Status.Stun);
  const t = clamp01(e.stateT[i]! / e.stateDur[i]!);
  if (f.mode === BossMode.Intro) {
    const rise = clamp01(t / ai.riseShare);
    e.y[i] = -ai.riseDepth * (1 - rise) * (1 - rise);
    if (rise < 1) e.animT[i] = rise;
    else {
      if (!f.mark) highPoint(w, i);
      e.anim[i] = Anim.Roar;
      e.animT[i] = (t - ai.riseShare) / (1 - ai.riseShare);
    }
  } else {
    e.anim[i] = Anim.Roar;
    e.animT[i] = t;
    if (!f.mark && t >= 0.4) {
      highPoint(w, i);
      if (f.mode === BossMode.Change) escort(w, ai, ai.husks[e.phase[i]!]!, ai.votaries[e.phase[i]!]!);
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

function stunned(w: World, i: number, dt: number): void {
  const e = w.enemies;
  const f = w.director.boss;
  const script = scriptOf(w, i);
  if (f.chain >= 0) script.drop?.(w, i);
  f.chain = -1;
  f.left = 0;
  wish.turn = 0;
  e.anim[i] = Anim.Stun;
  e.animT[i] = e.animT[i]! + dt;
  if (e.stun[i]! <= 0) {
    enter(e, i, EnemyState.Chase, 0);
    f.rest = script.ai.rest[e.phase[i]!]! * 0.5;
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

// ------------------------------------------------------------------------------------------- between and through attacks

const pace = (w: World, i: number): number =>
  paceOf(w, i, ENEMIES[w.enemies.type[i]!]!) * BOSS.phaseSpeed[w.enemies.phase[i]!]! * (w.director.boss.enraged ? scriptOf(w, i).ai.enragePace : 1);

/** Between attacks: follows the hero, rests, then starts the next attack as soon as it is in reach and faces him. */
function walk(w: World, i: number, dt: number): void {
  const e = w.enemies;
  const f = w.director.boss;
  const h = w.hero;
  const script = scriptOf(w, i);
  const d = heroDistance(w, i);
  const facing = yawOf(h.x - e.x[i]!, h.z - e.z[i]!);
  wish.yaw = facing;
  if (d > ENEMIES[e.type[i]!]!.keepMax) {
    const v = pace(w, i);
    wish.vx = Math.sin(facing) * v;
    wish.vz = Math.cos(facing) * v;
  }
  if (h.dead) return;
  f.rest -= dt;
  if (f.rest > 0) return;
  if (f.chain < 0) chooseChain(w, i);
  f.walk += dt;
  const k = script.reach(w, i, CHAINS[e.type[i]!]![e.phase[i]!]![f.chain]![f.step]!, d);
  if (k < 0) return;
  if (script.aimed(k) && Math.abs(angleDelta(e.yaw[i]!, facing)) > script.ai.facing) return;
  begin(w, i, k);
}

/** Picks the next chain: the signature one when a phase opens, then any but the last whose first attack is ready. */
function chooseChain(w: World, i: number): void {
  const e = w.enemies;
  const f = w.director.boss;
  const chains = CHAINS[e.type[i]!]![e.phase[i]!]!;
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
  return scriptOf(w, i).ready?.(w, i, first) ?? true;
}

/** The attack that begins now is the last one of its chain, whatever was to follow. */
export function endChain(w: World, i: number): void {
  const f = w.director.boss;
  if (f.chain >= 0) f.step = CHAINS[w.enemies.type[i]!]![w.enemies.phase[i]!]![f.chain]!.length - 1;
}

function nextStep(w: World, i: number): void {
  const e = w.enemies;
  const f = w.director.boss;
  enter(e, i, EnemyState.Chase, 0);
  f.walk = 0;
  f.step++;
  if (f.chain >= 0 && f.step < CHAINS[e.type[i]!]![e.phase[i]!]![f.chain]!.length) return;
  const script = scriptOf(w, i);
  script.drop?.(w, i);
  f.chain = -1;
  f.rest = script.ai.rest[e.phase[i]!]! * (f.enraged ? script.ai.enrageRest : 1);
}

function begin(w: World, i: number, k: number): void {
  const e = w.enemies;
  const f = w.director.boss;
  const type = e.type[i]!;
  const atk = ENEMIES[type]!.attacks[k]!;
  enter(e, i, EnemyState.Windup, atk.windup);
  playOnce(e, i, atk.anim);
  // He plants himself: a body that slid on would leave its own warning behind.
  e.vx[i] = e.vz[i] = 0;
  e.attack[i] = k;
  e.attackCds[i * ATTACK_SLOTS + k] = atk.cooldown;
  f.mark = 0;
  f.left = 0;
  scriptOf(w, i).begin(w, i, k);
  w.events.push(Ev.EnemyAttack, i, k, e.x[i]!, e.z[i]!, Math.sin(e.yaw[i]!), Math.cos(e.yaw[i]!), atk.windup, type);
}

function windUp(w: World, i: number): void {
  const e = w.enemies;
  const type = e.type[i]!;
  const k = e.attack[i]!;
  const atk = ENEMIES[type]!.attacks[k]!;
  const script = scriptOf(w, i);
  const turning = e.stateT[i]! < atk.windup - script.ai.fairWarning;
  if (turning) wish.yaw = yawOf(w.hero.x - e.x[i]!, w.hero.z - e.z[i]!);
  else wish.turn = 0;
  script.track(w, i, k, turning);
  if (e.stateT[i]! < e.stateDur[i]!) return;

  blow.x = e.x[i]!;
  blow.z = e.z[i]!;
  const active = script.release(w, i, k, blow);
  if (e.state[i] === EnemyState.Windup) enter(e, i, EnemyState.Active, active);
  w.events.push(Ev.EnemyImpact, i, k, blow.x, blow.z, Math.sin(e.yaw[i]!), Math.cos(e.yaw[i]!), atk.radius, type);
  if (atk.weight !== 'light') w.events.push(Ev.Shake, 0, 0, blow.x, blow.z, 0, 0, atk.weight === 'boss' ? COMBAT.trauma.boss : COMBAT.trauma.heavy);
}

/** One step of the active time. Returns what to draw. */
function act(w: World, i: number, dt: number): number {
  const e = w.enemies;
  const f = w.director.boss;
  const type = e.type[i]!;
  const k = e.attack[i]!;
  const script = scriptOf(w, i);
  wish.turn = 0;
  const show = script.act(w, i, k, dt);
  if (show === Act.Done || e.stateT[i]! < e.stateDur[i]!) return show;
  const chained = f.chain >= 0 && f.step + 1 < CHAINS[type]![e.phase[i]!]![f.chain]!.length;
  enter(e, i, EnemyState.Recover, ENEMIES[type]!.attacks[k]!.recover * (chained ? script.ai.chainRecover : 1));
  return show;
}

// ----------------------------------------------------------------------------------------------------------- death

/** Runs on the boss corpse every step: the field clears, the escort falls with its master, the hall shakes. `before` = its deathT one step ago. */
export function stepBossDeath(w: World, i: number, before: number): void {
  const e = w.enemies;
  const script = scriptOf(w, i);
  script.tick?.(w, i, e.deathT[i]! - before);
  if (before === 0) {
    e.anim[i] = Anim.Death;
    script.drop?.(w, i);
    clearGround(w);
    cancelHazards(w, i);
    for (let k = 0; k < e.cap; k++) if (e.life[k] === Life.Alive) damageEnemy(w, k, e.maxHp[k]! + e.shield[k]!, DamageType.Holy, 0, 0, 0, 0);
    // Or the candles among them would rise once more when he has won.
    clearWax(w);
  }
  for (let k = 0; k < script.ai.deathShakes.length; k++) {
    const when = script.ai.deathShakes[k]!;
    if (when >= before && when < e.deathT[i]!) w.events.push(Ev.Shake, 0, 0, e.x[i]!, e.z[i]!, 0, 0, COMBAT.trauma.epic);
  }
}
