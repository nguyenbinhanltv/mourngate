import { CAP, TAU } from '../core/constants';
import { Ev, HitFlag } from '../core/events';
import { Affix, Anim, DamageType, EnemyState, EnemyType, HazardKind, HazardShape, Life, Light, Tier } from '../core/ids';
import { angleDelta, clamp, clamp01, dist2, turnTowards, yawOf } from '../core/math';
import { DungeonAffix } from '../systems/tiers';
import { FRENZIED, onEnemyDeath, primeAffixes, stepAffixes, stepRising } from './affixes';
import { stepBoss, stepBossDeath } from './boss';
import { breakAlong } from './breakables';
import { keeps } from './candles';
import { damageHero } from './combat';
import { blowShare, paceShare } from './contracts';
import { groupAwake, noteDeath, wakeGroup } from './director';
import { cancelHazards, hazardSpec, insideWedge, spawnHazard } from './hazards';
import { attackCause, blame } from './ledger';
import { castCircle, hashEnemy, isOpen, lineOfSight, moveCircle, nearestOpen, queryEnemies, rebuildHash, sampleFlow, syncBreakables, updateFlow, walkLine, type Vec2 } from './nav';
import { projectileSpec, spawnProjectile } from './projectiles';
import { inSight, roomFor } from './sight';
import { AI, CANDLES, COMBAT, DUNGEON, ELITE_RING, ENEMIES, HAZARD, MODS, NAV, SIGHT, STATUS, TIER_SCALE, WAX, type EnemyAttack, type EnemyDef } from './tuning';
import { AFFIX_SLOTS, ATTACK_SLOTS, REACTION_COUNT, type EnemyPool, type World } from './world';
import { inSoft, pour, tallowFalls, waxPace } from './wax';
import { stepPuppet } from './yard';

/**
 * Enemy minds and bodies. One enemy is one row of EnemyPool; its EnemyState drives everything here, but combat.ts may
 * overwrite the state at any time (Hit, Stun, Dying), so no handler may rely on having seen the previous step.
 *
 * ai0: seconds to the next decision. ai1: melee = place around the hero + 1, ranged = side to strafe to.
 * ai2: ranged = seconds left of a retreat, or until the next one. ai2, ai3: velocity of a leap; ai3: 1 once a blow or a charge has hit,
 * and before a mortar falls 1 once its aim has let go.
 */

/** Metres covered by one loop of the walk and run clips, idle loops per second, and the speed where running starts. */
export interface Loco {
  walk: number;
  run: number;
  idle: number;
  runFrom: number;
}
/** Editable: the views overwrite these with values measured from the real clips. */
export const LOCO: Record<number, Loco> = {
  [EnemyType.Husk]: { walk: 1.25, run: 2.5, idle: 0.5, runFrom: 2 },
  [EnemyType.Votary]: { walk: 1.4, run: 2.6, idle: 0.35, runFrom: 2.6 },
  [EnemyType.Hauler]: { walk: 1.9, run: 3.4, idle: 0.3, runFrom: 3 },
  [EnemyType.Oathbound]: { walk: 1.5, run: 2.8, idle: 0.4, runFrom: 2.4 },
  [EnemyType.Boss]: { walk: 4.5, run: 7, idle: 0.25, runFrom: 5.5 },
  [EnemyType.Wright]: { walk: 3, run: 6, idle: 0.31, runFrom: 5.5 },
  [EnemyType.Puppet]: { walk: 1, run: 1, idle: 1, runFrom: 1 },
  [EnemyType.Taperling]: { walk: 1, run: 2, idle: 0.6, runFrom: 2 },
  [EnemyType.Clot]: { walk: 1.7, run: 3, idle: 0.3, runFrom: 3 },
};

interface Tokens {
  readonly times: Float64Array;
  next: number;
}
/** What the pack shares: attack tokens and the places around the hero. */
export interface Pack {
  /** World times at which the last granted melee blows land, and the last granted missiles leave. */
  readonly strikes: Tokens;
  readonly casts: Tokens;
  /** Enemy index per place or -1: AI.innerSlots places to strike from, then AI.outerSlots to wait at. */
  readonly slotOwner: Int16Array;
  /** 0 when a wall is in the way. */
  readonly slotOpen: Uint8Array;
}
const SLOTS = AI.innerSlots + AI.outerSlots;
const createTokens = (): Tokens => ({ times: new Float64Array(16).fill(-1e9), next: 0 });
export const createPack = (): Pack => ({
  strikes: createTokens(), casts: createTokens(), slotOwner: new Int16Array(SLOTS).fill(-1), slotOpen: new Uint8Array(SLOTS).fill(1),
});

const near = new Int16Array(CAP.enemies);
const at: Vec2 = { x: 0, z: 0 };
/** Whom the current unit is after: the hero, or the decoy he left behind. `turn` = angle to it, known while deciding. */
const prey = { x: 0, z: 0, vx: 0, vz: 0, d: 0, turn: 0 };
/** What the current unit wants to do with its body this step. Written by the state handlers, consumed by moveBody. */
export const wish = { vx: 0, vz: 0, yaw: 0, turn: 1, shove: 1 };

// ---------------------------------------------------------------------------------------------------------- spawning

const CLEARED = [
  'status', 'vx', 'vz', 'kx', 'kz', 'y', 'shield', 'stagger', 'attack', 'attackCd', 'animT', 'flash', 'deathT', 'chill', 'freeze', 'burn',
  'burnDps', 'bleed', 'bleedDps', 'vulnerable', 'stun', 'ai0', 'ai1', 'ai2', 'ai3', 'phase', 'frost', 'burnT', 'bleedT', 'gait', 'stateT', 'stateDur',
  'pause', 'held', 'pressed',
] as const satisfies readonly (keyof EnemyPool)[];

/** Size of a type on a tier, and its life at level 1. */
export const bodyScale = (type: number, tier: number): number => TIER_SCALE[tier]!.scale * (tier === Tier.Elite ? ENEMIES[type]!.elite.scale : 1);
export const bodyHp = (type: number, tier: number): number => ENEMIES[type]!.hp * TIER_SCALE[tier]!.hp * (tier === Tier.Elite ? ENEMIES[type]!.elite.hp : 1);

/**
 * Puts an enemy into the world and returns its index, or -1 when the pool is full. `ambush`: it climbs out of the ground
 * and hunts at once; otherwise members of a sleeping group stand idle until the group wakes.
 */
export function spawnEnemy(w: World, type: number, x: number, z: number, tier: number, affix: number, group: number, ambush: boolean): number {
  const e = w.enemies;
  const i = takeSlot(w);
  if (i < 0) return -1;
  const def = ENEMIES[type]!;
  const scale = bodyScale(type, tier);
  for (let k = 0; k < CLEARED.length; k++) e[CLEARED[k]!][i] = 0;
  e.reactCd.fill(0, i * REACTION_COUNT, (i + 1) * REACTION_COUNT);
  e.attackCds.fill(0, i * ATTACK_SLOTS, (i + 1) * ATTACK_SLOTS);
  e.affixCds.fill(0, i * AFFIX_SLOTS, (i + 1) * AFFIX_SLOTS);

  const radius = def.radius * scale;
  at.x = x;
  at.z = z;
  if (!isOpen(w.nav, x, z, radius)) nearestOpen(w.nav, x, z, radius, at);
  e.used++;
  e.alive++;
  e.life[i] = Life.Alive;
  e.type[i] = type;
  e.tier[i] = tier;
  e.affix[i] = affix;
  e.group[i] = group;
  e.x[i] = e.px[i] = at.x;
  e.z[i] = e.pz[i] = at.z;
  e.seed[i] = w.rng.next();
  e.radius[i] = radius;
  e.scale[i] = scale;
  e.maxHp[i] = e.hp[i] = bodyHp(type, tier) * w.tier.hp * w.director.enemyHp;
  e.yaw[i] = ambush ? yawOf(w.hero.x - at.x, w.hero.z - at.z) : e.seed[i]! * TAU;
  e.pyaw[i] = e.yaw[i]!;
  if (ambush) {
    enter(e, i, EnemyState.Spawn, AI.spawnSeconds);
    e.anim[i] = Anim.Spawn;
    e.y[i] = -AI.spawnDepth * scale;
  } else {
    enter(e, i, EnemyState.Idle, 0);
    e.anim[i] = Anim.Idle;
    e.animT[i] = e.seed[i]!;
  }
  primeAffixes(w, i);
  hashEnemy(w, i);
  w.events.push(Ev.EnemySpawn, i, type, at.x, at.z, Math.sin(e.yaw[i]!), Math.cos(e.yaw[i]!), e.stateDur[i], tier);
  return i;
}

/** A free row, or the oldest corpse's. */
function takeSlot(w: World): number {
  const e = w.enemies;
  let oldest = -1;
  for (let i = 0; i < e.cap; i++) {
    if (e.life[i] === Life.Free) return i;
    if (e.life[i] === Life.Dying && e.deathT[i]! > AI.corpseMin && (oldest < 0 || e.deathT[i]! > e.deathT[oldest]!)) oldest = i;
  }
  if (oldest >= 0) freeEnemy(w, oldest);
  return oldest;
}

/** Takes an enemy or a corpse out of the world without a death. */
export function freeEnemy(w: World, i: number): void {
  const e = w.enemies;
  if (e.life[i] === Life.Free) return;
  if (e.life[i] === Life.Alive) {
    e.alive--;
    cancelHazards(w, i);
  }
  e.life[i] = Life.Free;
  e.used--;
}

// ------------------------------------------------------------------------------------------------------------ step

export function stepEnemies(w: World, dt: number): void {
  const e = w.enemies;
  const hero = w.hero;
  rebuildHash(w);
  if (!hero.dead) updateFlow(w.nav, hero.x, hero.z);
  if (e.used === 0) return;
  stepPack(w);
  for (let i = 0; i < e.cap; i++) {
    if (e.life[i] === Life.Free) continue;
    if (e.life[i] === Life.Dying) stepCorpse(w, i, dt);
    else if (!holdStill(e, i, dt) && !w.debug.freezeAi) {
      wish.vx = 0;
      wish.vz = 0;
      wish.yaw = e.yaw[i]!;
      wish.turn = 1;
      wish.shove = 1;
      coolDown(e, i, dt);
      if (e.type[i] === EnemyType.Puppet) stepPuppet(w, i, dt);
      else if (e.tier[i] === Tier.Boss) stepBoss(w, i, dt);
      else stepUnit(w, i, dt);
    }
  }
}

/** Hitstop: true while a blow holds this enemy. */
function holdStill(e: EnemyPool, i: number, dt: number): boolean {
  const held = e.pause[i]! > 0;
  if (held) e.pause[i] = e.pause[i]! - dt > PAUSE_REST ? e.pause[i]! - dt : 0;
  e.held[i] = held ? 1 : 0;
  return held;
}
/** Less than this is rounding left over from subtracting fixed steps, not another step. */
const PAUSE_REST = 1e-3;

function coolDown(e: EnemyPool, i: number, dt: number): void {
  if (e.attackCd[i]! > 0) e.attackCd[i] = e.attackCd[i]! - dt;
  for (let k = i * ATTACK_SLOTS; k < (i + 1) * ATTACK_SLOTS; k++) if (e.attackCds[k]! > 0) e.attackCds[k] = e.attackCds[k]! - dt;
  e.ai0[i] = e.ai0[i]! - dt;
}

export function enter(e: EnemyPool, i: number, state: number, seconds: number): void {
  e.state[i] = state;
  e.stateT[i] = 0;
  e.stateDur[i] = seconds;
}

/** Starts a clip that plays once. */
export function playOnce(e: EnemyPool, i: number, anim: number): void {
  e.anim[i] = anim;
  e.animT[i] = 0;
}

const SMALL = NAV.radii[0] - 0.06;

function stepUnit(w: World, i: number, dt: number): void {
  const e = w.enemies;
  const def = ENEMIES[e.type[i]!]!;
  // A hit from outside: sleepers wake with their whole group.
  if (e.hp[i]! < e.maxHp[i]!) wakeGroup(w, e.group[i]!);
  findPrey(w, i);
  e.pressed[i] = prey.d <= ELITE_RING.range ? e.pressed[i]! + dt : 0;
  e.stateT[i] = e.stateT[i]! + dt;

  switch (e.state[i]) {
    case EnemyState.Spawn:
      climbOut(w, i);
      return;
    case EnemyState.Stun:
      settle(e, i, dt);
      if (e.freeze[i]! <= 0 && e.stun[i]! <= 0) hunt(e, i);
      // Frozen bodies hold their pose.
      else if (e.freeze[i]! <= 0) {
        e.anim[i] = Anim.Stun;
        e.animT[i] = e.animT[i]! + dt;
      }
      wish.shove = 0.3;
      moveBody(w, i, dt);
      return;
    case EnemyState.Hit:
      settle(e, i, dt);
      e.animT[i] = clamp01(e.stateT[i]! / e.stateDur[i]!);
      if (e.stateT[i]! >= e.stateDur[i]!) hunt(e, i);
      moveBody(w, i, dt);
      return;
    case EnemyState.Windup:
      windUp(w, i, def, dt);
      break;
    case EnemyState.Active:
      act(w, i, def, dt);
      break;
    case EnemyState.Recover:
      wish.shove = 0.4;
      if (e.stateT[i]! >= e.stateDur[i]!) hunt(e, i);
      break;
    case EnemyState.Idle:
      if (w.hero.dead || !groupAwake(w, e.group[i]!)) e.stateT[i] = 0;
      else if (e.stateT[i]! >= e.seed[i]! * AI.noticeSeconds) hunt(e, i);
      break;
    default:
      if (w.hero.dead) enter(e, i, EnemyState.Idle, 0);
      else {
        const thinks = e.ai0[i]! <= 0;
        if (thinks) e.ai0[i] = AI.think * w.rng.range(0.75, 1.25);
        if (thinks && e.state[i] !== EnemyState.Flee && decide(w, i, def)) windUp(w, i, def, dt);
        else if (def.keepMin > 0) keepDistance(w, i, def, dt);
        else closeIn(w, i, def, thinks);
      }
  }
  if (e.affix[i] !== 0 && e.state[i] !== EnemyState.Idle) stepAffixes(w, i, dt);
  moveBody(w, i, dt);
  if (isAttacking(e.state[i]!)) attackPhase(e, i, def);
  else walkCycle(w, i, dt);
}

const isAttacking = (state: number): boolean => state === EnemyState.Windup || state === EnemyState.Active || state === EnemyState.Recover;

function hunt(e: EnemyPool, i: number): void {
  enter(e, i, EnemyState.Chase, 0);
}

function climbOut(w: World, i: number): void {
  const e = w.enemies;
  const t = clamp01(e.stateT[i]! / e.stateDur[i]!);
  e.animT[i] = t;
  e.y[i] = -AI.spawnDepth * e.scale[i]! * (1 - t) * (1 - t);
  // Still half in the ground: nothing drags it along.
  e.kx[i] = 0;
  e.kz[i] = 0;
  if (t < 1) return;
  e.y[i] = 0;
  hunt(e, i);
}

/** Falls back to the ground after an interrupted leap. */
function settle(e: EnemyPool, i: number, dt: number): void {
  if (e.y[i] !== 0) e.y[i] = e.y[i]! > 0 ? Math.max(0, e.y[i]! - AI.gravity * 0.4 * dt) : 0;
}

function findPrey(w: World, i: number): void {
  const h = w.hero;
  const e = w.enemies;
  const decoy = h.decoyT > 0 && dist2(e.x[i]!, e.z[i]!, h.decoyX, h.decoyZ) < MODS.decoy.radius * MODS.decoy.radius;
  prey.x = decoy ? h.decoyX : h.x;
  prey.z = decoy ? h.decoyZ : h.z;
  prey.vx = decoy ? 0 : h.vx;
  prey.vz = decoy ? 0 : h.vz;
  prey.d = Math.sqrt(dist2(e.x[i]!, e.z[i]!, prey.x, prey.z));
}

const has = (w: World, i: number, affix: number): boolean => (w.enemies.affix[i]! & affix) !== 0;
const swift = (w: World): boolean => (w.tier.affixes & DungeonAffix.swiftDead) !== 0;

/** Walking speed right now, m/s. */
export function paceOf(w: World, i: number, def: EnemyDef): number {
  const e = w.enemies;
  let v = def.speed * (1 + (e.seed[i]! * 2 - 1) * AI.speedSpread) * paceShare(w, i);
  const chilled = e.chill[i]! > 0 ? 1 - STATUS.chillSlow : 1;
  // A great enemy wades through it.
  v *= e.tier[i] === Tier.Boss ? chilled : waxPace(w, e.x[i]!, e.z[i]!, chilled);
  if (has(w, i, Affix.Hasted)) v *= FRENZIED.speed;
  if (swift(w)) v *= DUNGEON.swiftDead.speed;
  if (keeps(w, Light.Ferrywoman)) v *= CANDLES.ferrywoman.theirs;
  return v;
}

/** Attack speed right now, 1 = the times in the attack table. */
function attackRate(w: World, i: number): number {
  let rate = 1;
  if (w.enemies.chill[i]! > 0) rate *= 1 - STATUS.chillSlow * AI.chillAttack;
  if (has(w, i, Affix.Hasted)) rate *= FRENZIED.attack;
  if (swift(w)) rate *= DUNGEON.swiftDead.attack;
  return rate;
}

/** Final damage of an enemy blow before the hero's armour. */
export const blowDamage = (w: World, i: number, amount: number): number => amount * TIER_SCALE[w.enemies.tier[i]!]!.damage * w.tier.damage * w.director.enemyDamage * blowShare(w, i);

// ------------------------------------------------------------------------------------------------- choosing attacks

const Style = { Melee: 0, Leap: 1, Shot: 2, Mortar: 3, Slam: 4, Sweep: 5, Charge: 6, Ring: 7 } as const;

function styleOf(atk: EnemyAttack): number {
  if (atk.p.projectile !== undefined) return Style.Shot;
  if (atk.p.leap !== undefined) return Style.Leap;
  if (atk.hazard === HazardKind.MortarRed) return Style.Mortar;
  if (atk.hazard === HazardKind.SlamRed) return Style.Slam;
  if (atk.hazard === HazardKind.ConeRed) return Style.Sweep;
  if (atk.hazard === HazardKind.RingRed) return Style.Ring;
  if (atk.hazard === HazardKind.LineRed) return Style.Charge;
  return Style.Melee;
}

/** Picks an attack that is possible from here. True when one was started. */
function decide(w: World, i: number, def: EnemyDef): boolean {
  const e = w.enemies;
  // A blow that begins where the player cannot see it is not a fair one.
  if (e.attackCd[i]! > 0 || inSight(w, i) < 0) return false;
  prey.turn = Math.abs(angleDelta(e.yaw[i]!, yawOf(prey.x - e.x[i]!, prey.z - e.z[i]!)));
  // Too close for comfort: room first, mostly.
  if (def.keepMin > 0 && prey.d < def.keepMin * AI.panicShare && e.ai2[i]! <= 0 && w.rng.chance(AI.panicChance)) return false;
  let sum = 0;
  for (let k = 0; k < def.attacks.length; k++) if (possible(w, i, def, k)) sum += def.attacks[k]!.chance;
  if (sum === 0) return false;
  // Small chances leave room for doing nothing, so a whole pack does not leap at once.
  let roll = w.rng.next() * (sum >= 1 ? sum : 1 / AI.rareShare);
  for (let k = 0; k < def.attacks.length; k++) {
    if (!possible(w, i, def, k)) continue;
    roll -= def.attacks[k]!.chance;
    if (roll >= 0) continue;
    beginAttack(w, i, def, k);
    return true;
  }
  return false;
}

function possible(w: World, i: number, def: EnemyDef, k: number): boolean {
  const e = w.enemies;
  const atk = def.attacks[k]!;
  if (e.attackCds[i * ATTACK_SLOTS + k]! > 0 || prey.d < atk.minRange || e.tier[i]! < atk.tier) return false;
  const style = styleOf(atk);
  // He is faster out of a wide sweep than it falls, but not through wax.
  if (style === Style.Sweep && inSoft(w, prey.x, prey.z)) return false;
  if (style === Style.Ring) return e.pressed[i]! >= atk.p.patience! && lineOfSight(w.nav, e.x[i]!, e.z[i]!, prey.x, prey.z);
  const x = e.x[i]!;
  const z = e.z[i]!;
  // It must be able to turn all the way before the aim locks.
  if (prey.turn > def.turnRate * atk.windup * AI.trackShare) return false;
  const landing = w.time + (atk.windup + (style === Style.Leap ? atk.active : 0)) / attackRate(w, i);
  if (style === Style.Shot || style === Style.Mortar) {
    return prey.d <= Math.min(atk.range, AI.castRange) && tokenFree(w.director.pack.casts, landing, AI.casts) && lineOfSight(w.nav, x, z, prey.x, prey.z);
  }
  // A bigger body has longer arms, but it does not leap or charge farther.
  const travels = style === Style.Leap || style === Style.Charge;
  if (prey.d > (travels ? atk.range : atk.range * e.scale[i]!)) return false;
  if (style === Style.Charge) return castCircle(w.nav, x, z, (prey.x - x) / prey.d, (prey.z - z) / prey.d, prey.d, e.radius[i]!, true) >= prey.d - e.radius[i]!;
  if (def.mass < AI.heavyMass && !tokenFree(w.director.pack.strikes, landing, AI.strikes)) return false;
  return style === Style.Leap ? walkLine(w.nav, x, z, prey.x, prey.z, SMALL) : lineOfSight(w.nav, x, z, prey.x, prey.z);
}

function tokenFree(tokens: Tokens, time: number, most: number): boolean {
  let n = 0;
  for (let k = 0; k < tokens.times.length; k++) if (Math.abs(tokens.times[k]! - time) < AI.strikeWindow) n++;
  return n < most;
}

function takeToken(tokens: Tokens, time: number): void {
  tokens.times[tokens.next] = time;
  tokens.next = (tokens.next + 1) % tokens.times.length;
}

// ------------------------------------------------------------------------------------------------ carrying them out

function beginAttack(w: World, i: number, def: EnemyDef, k: number): void {
  const e = w.enemies;
  const atk = def.attacks[k]!;
  const style = styleOf(atk);
  // The ring is a fair warning at any pace.
  const windup = style === Style.Ring ? atk.windup : atk.windup / attackRate(w, i);
  enter(e, i, EnemyState.Windup, windup);
  playOnce(e, i, atk.anim);
  e.attack[i] = k;
  e.ai3[i] = 0;
  aimAtPrey(e, i, style === Style.Shot ? prey.d / atk.p.speed! : 0);
  if (style === Style.Shot || style === Style.Mortar) takeToken(w.director.pack.casts, w.time + windup);
  else if (def.mass < AI.heavyMass) takeToken(w.director.pack.strikes, w.time + windup + (style === Style.Leap ? atk.active / attackRate(w, i) : 0));
  if (atk.hazard >= 0) telegraph(w, i, atk, style, windup);
  w.events.push(Ev.EnemyAttack, i, k, e.x[i]!, e.z[i]!, Math.sin(e.yaw[i]!), Math.cos(e.yaw[i]!), windup, e.type[i]);
}

/** Aims at where the prey will be when a missile that flies `seconds` arrives. */
function aimAtPrey(e: EnemyPool, i: number, seconds: number): void {
  e.aimX[i] = prey.x + prey.vx * seconds * AI.shotLead;
  e.aimZ[i] = prey.z + prey.vz * seconds * AI.shotLead;
}

function telegraph(w: World, i: number, atk: EnemyAttack, style: number, windup: number): void {
  const e = w.enemies;
  const size = e.scale[i]!;
  const s = hazardSpec(atk.hazard, HazardShape.Circle, 1, e.x[i]!, e.z[i]!, atk.radius);
  s.yaw = e.yaw[i]!;
  s.windup = windup;
  s.owner = i;
  s.weight = atk.weight === 'heavy' ? 2 : 1;
  // A charge hurts where the body is, its line is only the warning.
  s.damage = style === Style.Charge ? 0 : blowDamage(w, i, atk.damage);
  s.by = blameFor(w, i);
  if (style === Style.Sweep) {
    s.shape = HazardShape.Cone;
    s.r = atk.radius * size;
    s.r2 = (atk.arcDeg * Math.PI) / 360;
  } else if (style === Style.Charge) {
    s.shape = HazardShape.Rect;
    s.r2 = atk.radius * size;
    s.weight = 0;
  } else if (style === Style.Slam) s.r = atk.radius * size;
  else if (style === Style.Ring) {
    s.r = atk.radius * size;
    s.knock = atk.p.knock!;
  } else s.dtype = DamageType.Fire;
  const h = spawnHazard(w, s);
  if (h >= 0) placeTelegraph(w, i, h, atk, style);
}

/** Keeps the warning in front of the body, or under the target of a mortar. */
function placeTelegraph(w: World, i: number, h: number, atk: EnemyAttack, style: number): void {
  const e = w.enemies;
  const { hazards } = w;
  const yaw = e.yaw[i]!;
  const ahead = style === Style.Slam ? atk.p.ahead! * e.scale[i]! : 0;
  hazards.x[h] = style === Style.Mortar ? e.aimX[i]! : e.x[i]! + Math.sin(yaw) * ahead;
  hazards.z[h] = style === Style.Mortar ? e.aimZ[i]! : e.z[i]! + Math.cos(yaw) * ahead;
  hazards.yaw[h] = yaw;
  if (style === Style.Charge) hazards.r[h] = chargeLength(w, i, atk) + e.radius[i]!;
}

const chargeLength = (w: World, i: number, atk: EnemyAttack): number =>
  castCircle(w.nav, w.enemies.x[i]!, w.enemies.z[i]!, Math.sin(w.enemies.yaw[i]!), Math.cos(w.enemies.yaw[i]!), atk.p.length!, w.enemies.radius[i]!, true);

function windUp(w: World, i: number, def: EnemyDef, dt: number): void {
  const e = w.enemies;
  const atk = def.attacks[e.attack[i]!]!;
  const style = styleOf(atk);
  wish.shove = 0.4;
  // Nobody wades out of a circle that follows him until it is nearly there: it stays where he was when the wax took hold of his feet.
  if (style === Style.Mortar && inSoft(w, prey.x, prey.z)) e.ai3[i] = 1;
  if (e.stateT[i]! < e.stateDur[i]! * AI.trackShare) {
    if (e.ai3[i] === 0) aimAtPrey(e, i, style === Style.Shot ? prey.d / atk.p.speed! : 0);
    wish.yaw = yawOf(e.aimX[i]! - e.x[i]!, e.aimZ[i]! - e.z[i]!);
    if (atk.hazard >= 0) {
      const h = ownTelegraph(w, i, atk.hazard);
      if (h >= 0) placeTelegraph(w, i, h, atk, style);
    }
    const contact = w.hero.radius + e.radius[i]! + AI.slotGap * 0.5;
    if (style === Style.Melee && prey.d > contact) {
      wish.vx = ((prey.x - e.x[i]!) / prey.d) * AI.lungeSpeed;
      wish.vz = ((prey.z - e.z[i]!) / prey.d) * AI.lungeSpeed;
    }
  } else wish.turn = 0;
  if (e.stateT[i]! >= e.stateDur[i]!) strike(w, i, atk, style, dt);
}

function ownTelegraph(w: World, i: number, kind: number): number {
  const { hazards } = w;
  for (let h = 0; h < hazards.cap; h++) if (hazards.active[h] && hazards.owner[h] === i && hazards.kind[h] === kind && !hazards.fired[h] && !hazards.keep[h]) return h;
  return -1;
}

/** The wind-up is over: missiles leave, leaps and charges start, blows begin to land. */
function strike(w: World, i: number, atk: EnemyAttack, style: number, dt: number): void {
  const e = w.enemies;
  const k = e.attack[i]!;
  const rate = attackRate(w, i);
  const yaw = e.yaw[i]!;
  let active = atk.active / rate;
  e.ai2[i] = 0;
  e.ai3[i] = 0;
  e.attackCds[i * ATTACK_SLOTS + k] = (atk.cooldown / rate) * (1 + (w.rng.next() * 2 - 1) * AI.cooldownSpread);
  e.attackCd[i] = active + atk.recover / rate + AI.attackGap;
  let x = e.x[i]!;
  let z = e.z[i]!;
  if (style === Style.Shot) shoot(w, i, atk);
  else if (style === Style.Leap) {
    const dx = e.aimX[i]! - x;
    const dz = e.aimZ[i]! - z;
    const d = Math.sqrt(dx * dx + dz * dz);
    const v = d > 1e-4 ? Math.min(d, atk.p.leap!) / d / active : 0;
    e.ai2[i] = dx * v;
    e.ai3[i] = dz * v;
  } else if (style === Style.Charge) {
    // Runs exactly the length that was announced.
    active *= Math.max(chargeLength(w, i, atk) / atk.p.length!, dt / active);
  } else if (style === Style.Mortar) {
    x = e.aimX[i]!;
    z = e.aimZ[i]!;
    if (e.type[i] === EnemyType.Votary) tallowFalls(w, x, z);
  } else if (style === Style.Slam) {
    x += Math.sin(yaw) * atk.p.ahead! * e.scale[i]!;
    z += Math.cos(yaw) * atk.p.ahead! * e.scale[i]!;
    w.events.push(Ev.Shake, 0, 0, x, z, 0, 0, COMBAT.trauma.heavy);
    if (e.type[i] === EnemyType.Clot) pour(w, x, z, WAX.slump.r, WAX.slump.seconds);
  }
  enter(e, i, EnemyState.Active, active);
  // A leap lands at its end.
  if (style !== Style.Leap) impact(w, i, atk, x, z);
}

function impact(w: World, i: number, atk: EnemyAttack, x: number, z: number): void {
  const e = w.enemies;
  w.events.push(Ev.EnemyImpact, i, e.attack[i]!, x, z, Math.sin(e.yaw[i]!), Math.cos(e.yaw[i]!), atk.radius * e.scale[i]!, e.type[i]);
}

function shoot(w: World, i: number, atk: EnemyAttack): void {
  const e = w.enemies;
  const longShadow = (w.tier.affixes & DungeonAffix.longShadow) !== 0;
  const count = atk.p.count! + (longShadow ? DUNGEON.longShadow.count : 0);
  const speed = atk.p.speed! * (longShadow ? DUNGEON.longShadow.speed : 1);
  const yaw = yawOf(e.aimX[i]! - e.x[i]!, e.aimZ[i]! - e.z[i]!);
  for (let n = 0; n < count; n++) {
    const a = yaw + ((n - (count - 1) / 2) * AI.shotFanDeg * Math.PI) / 180;
    const s = projectileSpec(atk.p.projectile!, 1, e.x[i]!, e.z[i]!, Math.sin(a), Math.cos(a), speed, AI.shotRadius, blowDamage(w, i, atk.damage));
    s.life = AI.shotLife;
    s.owner = i;
    s.by = blameFor(w, i);
    s.y = ENEMIES[e.type[i]!]!.height * 0.68 * e.scale[i]!;
    s.dtype = e.type[i] === EnemyType.Votary ? DamageType.Fire : DamageType.Physical;
    spawnProjectile(w, s);
  }
}

/** Active frames: blows look for the hero, leaps and charges move the body. */
function act(w: World, i: number, def: EnemyDef, dt: number): void {
  const e = w.enemies;
  const atk = def.attacks[e.attack[i]!]!;
  const style = styleOf(atk);
  wish.turn = 0;
  wish.shove = 0.2;
  const done = e.stateT[i]! >= e.stateDur[i]!;
  if (style === Style.Melee) {
    if (e.ai3[i] === 0 && inReach(w, i, atk) && hurtHero(w, i, atk)) e.ai3[i] = 1;
  } else if (style === Style.Leap) {
    const t = clamp01(e.stateT[i]! / e.stateDur[i]!);
    moveCircle(w.nav, e.x[i]!, e.z[i]!, e.ai2[i]! * dt, e.ai3[i]! * dt, Math.min(e.radius[i]!, SMALL), at);
    e.x[i] = at.x;
    e.z[i] = at.z;
    e.y[i] = done ? 0 : Math.sin(t * Math.PI) * AI.leapHeight;
    if (done) {
      const r = atk.radius * e.scale[i]! + HAZARD.heroPad;
      impact(w, i, atk, at.x, at.z);
      if (dist2(at.x, at.z, w.hero.x, w.hero.z) <= r * r) hurtHero(w, i, atk);
    }
  } else if (style === Style.Charge && !rush(w, i, atk, dt)) return;
  if (done) enter(e, i, EnemyState.Recover, atk.recover / attackRate(w, i));
}

function inReach(w: World, i: number, atk: EnemyAttack): boolean {
  const e = w.enemies;
  const dx = w.hero.x - e.x[i]!;
  const dz = w.hero.z - e.z[i]!;
  const d = Math.sqrt(dx * dx + dz * dz);
  return d <= atk.radius * e.scale[i]! + HAZARD.heroPad && insideWedge(dx, dz, d, e.yaw[i]!, (atk.arcDeg * Math.PI) / 360, HAZARD.heroPad);
}

/** False when the hero evaded: the blow may still land in a later active frame. */
function hurtHero(w: World, i: number, atk: EnemyAttack): boolean {
  return damageHero(w, blowDamage(w, i, atk.damage), i, atk.weight === 'light' ? 0 : HitFlag.Heavy, DamageType.Physical, blameFor(w, i)) >= 0;
}

/** Blame code of the attack enemy i is carrying out. */
export const blameFor = (w: World, i: number): number => blame(w, i, attackCause(w.enemies.type[i]!, w.enemies.attack[i]!));

/** One step of a charge. False when it ended against a wall and left the unit stunned. */
function rush(w: World, i: number, atk: EnemyAttack, dt: number): boolean {
  const e = w.enemies;
  const ux = Math.sin(e.yaw[i]!);
  const uz = Math.cos(e.yaw[i]!);
  const go = (atk.p.length! / atk.active) * attackRate(w, i) * dt;
  const ahead = go + e.radius[i]!;
  const x = e.x[i]!;
  const z = e.z[i]!;
  breakAlong(w, x, z, x + ux * ahead, z + uz * ahead, e.radius[i]!);
  syncBreakables(w);
  const free = castCircle(w.nav, x, z, ux, uz, go, e.radius[i]!);
  e.x[i] = x + ux * free;
  e.z[i] = z + uz * free;
  const reach = e.radius[i]! + w.hero.radius;
  if (e.ai3[i] === 0 && dist2(e.x[i]!, e.z[i]!, w.hero.x, w.hero.z) <= reach * reach && hurtHero(w, i, atk)) e.ai3[i] = 1;
  // Look past the end of the run: a wall right there stops the body just the same.
  if (castCircle(w.nav, e.x[i]!, e.z[i]!, ux, uz, go, e.radius[i]!) >= go * 0.5) return true;
  w.events.push(Ev.Shake, 0, 0, e.x[i]!, e.z[i]!, 0, 0, COMBAT.trauma.heavy);
  e.stun[i] = Math.max(e.stun[i]!, AI.crashStun);
  enter(e, i, EnemyState.Stun, AI.crashStun);
  playOnce(e, i, Anim.Stun);
  return false;
}

/** Progress of the running attack clip over wind-up, active frames and recovery. */
export function attackPhase(e: EnemyPool, i: number, def: EnemyDef): void {
  const atk = def.attacks[e.attack[i]!]!;
  const state = e.state[i];
  const part = e.stateDur[i]! > 0 ? clamp01(e.stateT[i]! / e.stateDur[i]!) : 1;
  const done = state === EnemyState.Windup ? atk.windup * part : state === EnemyState.Active ? atk.windup + atk.active * part : atk.windup + atk.active + atk.recover * part;
  e.anim[i] = atk.anim;
  e.animT[i] = done / (atk.windup + atk.active + atk.recover);
}

// ------------------------------------------------------------------------------------------------- places and paths

/** Frees the places of the dead and the distant, and checks a few places per step for walls. */
function stepPack(w: World): void {
  const { pack } = w.director;
  const e = w.enemies;
  const hero = w.hero;
  const far = (AI.slotRange + 2) * (AI.slotRange + 2);
  for (let s = 0; s < SLOTS; s++) {
    const i = pack.slotOwner[s]!;
    if (i >= 0 && (e.life[i] !== Life.Alive || e.ai1[i] === 0 || dist2(e.x[i]!, e.z[i]!, hero.x, hero.z) > far)) pack.slotOwner[s] = -1;
    if ((s + w.tick) % 4 !== 0) continue;
    const a = slotYaw(s, w.time);
    const r = s < AI.innerSlots ? hero.radius + SMALL + AI.slotGap : AI.outerRing;
    pack.slotOpen[s] = walkLine(w.nav, hero.x, hero.z, hero.x + Math.sin(a) * r, hero.z + Math.cos(a) * r, SMALL) ? 1 : 0;
  }
}

function slotYaw(s: number, time: number): number {
  if (s < AI.innerSlots) return (s * TAU) / AI.innerSlots;
  return ((s - AI.innerSlots + 0.5) * TAU) / AI.outerSlots + Math.sin(time * AI.swayRate) * AI.sway + Math.sin(time + s * 1.7) * AI.swayOwn;
}

/** Gives unit i the free place closest to where it stands, striking places first. Returns the place or -1. */
function claimSlot(w: World, i: number, bearing: number): number {
  const { pack } = w.director;
  const e = w.enemies;
  const held = e.ai1[i]! - 1;
  const wide = e.radius[i]! > AI.wideBody;
  let best = -1;
  let bestCost = Infinity;
  for (let s = 0; s < SLOTS; s++) {
    const inner = s < AI.innerSlots;
    if (!pack.slotOpen[s] || !slotFree(pack, s, i)) continue;
    if (wide && inner && (!slotFree(pack, (s + 1) % AI.innerSlots, i) || !slotFree(pack, (s + AI.innerSlots - 1) % AI.innerSlots, i))) continue;
    // The place it already has wins ties, or neighbours would swap back and forth.
    const cost = Math.abs(angleDelta(bearing, slotYaw(s, w.time))) + (inner ? 0 : TAU) - (s === held ? 0.4 : 0);
    if (cost < bestCost) {
      bestCost = cost;
      best = s;
    }
  }
  for (let s = 0; s < SLOTS; s++) if (pack.slotOwner[s] === i) pack.slotOwner[s] = -1;
  if (best >= 0) {
    pack.slotOwner[best] = i;
    if (wide && best < AI.innerSlots) {
      pack.slotOwner[(best + 1) % AI.innerSlots] = i;
      pack.slotOwner[(best + AI.innerSlots - 1) % AI.innerSlots] = i;
    }
  }
  e.ai1[i] = best + 1;
  return best;
}

const slotFree = (pack: Pack, s: number, i: number): boolean => pack.slotOwner[s]! < 0 || pack.slotOwner[s] === i;

/** Melee: runs up along the flow field, then takes a place in the ring around the hero. */
function closeIn(w: World, i: number, def: EnemyDef, thinks: boolean): void {
  const e = w.enemies;
  const x = e.x[i]!;
  const z = e.z[i]!;
  const pace = paceOf(w, i, def);
  if (prey.d > AI.slotRange || !walkLine(w.nav, x, z, prey.x, prey.z, SMALL)) {
    e.ai1[i] = 0;
    // A large body may have no way to where the hero stands, behind a coffin for one. He comes as near as he can.
    if (!followFlow(w, i, pace) && e.radius[i]! > NAV.radii[0]) headFor(w, i, prey.x, prey.z, pace);
    return;
  }
  // Where he does not fit between two things on the straight way, the flow field of his width knows another.
  if (!fitsThrough(w, i) && followFlow(w, i, pace)) {
    e.ai1[i] = 0;
    return;
  }
  const lead = clamp01((prey.d - 2) / 2) * AI.lead;
  const cx = prey.x + prey.vx * lead;
  const cz = prey.z + prey.vz * lead;
  const bearing = yawOf(x - cx, z - cz);
  const slot = e.ai1[i]! > 0 && !thinks ? e.ai1[i]! - 1 : claimSlot(w, i, bearing);
  const inner = slot >= 0 && slot < AI.innerSlots;
  const ring = inner ? w.hero.radius + e.radius[i]! + AI.slotGap : AI.outerRing + e.radius[i]! - SMALL;
  const turn = slot < 0 ? 0 : angleDelta(bearing, slotYaw(slot, w.time));
  // Around the hero, not through him.
  const a = bearing + clamp(turn, -AI.arcStep, AI.arcStep);
  const r = ring + (Math.abs(turn) > AI.arcStep * 0.6 ? AI.arcRoom : 0);
  headFor(w, i, cx + Math.sin(a) * r, cz + Math.cos(a) * r, pace);
  if (prey.d < ring + 1.2) wish.yaw = yawOf(prey.x - x, prey.z - z);
}

/** True when a large body walks straight to its place before the hero without being caught on the way. */
function fitsThrough(w: World, i: number): boolean {
  const r = w.enemies.radius[i]!;
  if (r <= NAV.radii[0]) return true;
  const x = w.enemies.x[i]!;
  const z = w.enemies.z[i]!;
  const share = Math.max(0, 1 - (w.hero.radius + r + AI.slotGap) / prey.d);
  return walkLine(w.nav, x, z, x + (prey.x - x) * share, z + (prey.z - z) * share, r - 0.06);
}

/** Returns false when no way leads to the hero. */
function followFlow(w: World, i: number, pace: number): boolean {
  const e = w.enemies;
  const way = sampleFlow(w.nav, e.x[i]!, e.z[i]!, at, e.radius[i]!);
  wish.vx = at.x * pace;
  wish.vz = at.z * pace;
  if (at.x !== 0 || at.z !== 0) wish.yaw = yawOf(at.x, at.z);
  return way >= 0;
}

/** Walks straight to a point and slows down over the last bit. */
function headFor(w: World, i: number, x: number, z: number, pace: number): void {
  const e = w.enemies;
  const dx = x - e.x[i]!;
  const dz = z - e.z[i]!;
  const d = Math.sqrt(dx * dx + dz * dz);
  if (d < ARRIVED) return;
  const v = Math.min(pace, d * ARRIVE_RATE) / d;
  wish.vx = dx * v;
  wish.vz = dz * v;
  wish.yaw = yawOf(dx, dz);
}
const ARRIVED = 0.08;
const ARRIVE_RATE = 5;

/** Ranged: comes into the picture, into sight and range, strafes there, backs off when the hero gets close, but not out of the picture. */
function keepDistance(w: World, i: number, def: EnemyDef, dt: number): void {
  const e = w.enemies;
  const x = e.x[i]!;
  const z = e.z[i]!;
  const pace = paceOf(w, i, def);
  const sees = lineOfSight(w.nav, x, z, prey.x, prey.z);
  const away = yawOf(x - prey.x, z - prey.z);
  e.ai2[i] = e.ai2[i]! - dt;
  const state = e.state[i];
  const inside = inSight(w, i);
  const least = Math.min(def.keepMin, roomFor(w, i) - SIGHT.room);

  if (state === EnemyState.Flee) {
    if (e.ai2[i]! > 0 && prey.d < least + 1.2 && retreat(w, i, away, pace)) return;
    e.ai2[i] = AI.standSeconds;
  } else if (sees && prey.d < least && e.ai2[i]! <= 0 && retreat(w, i, away, pace)) {
    switchTo(e, i, EnemyState.Flee);
    e.ai2[i] = AI.retreatMax;
    return;
  }
  // Once on its way it comes a little closer than it must, each unit to its own distance.
  const most = Math.min(def.keepMax, AI.castRange) - (state === EnemyState.Chase ? AI.keepSpread * e.seed[i]! + 0.3 : 0);
  if (!sees || prey.d > most || inside < (state === EnemyState.Chase ? 0.3 + e.seed[i]! * 0.7 : 0)) {
    switchTo(e, i, EnemyState.Chase);
    if (sees && walkLine(w.nav, x, z, prey.x, prey.z, SMALL)) headFor(w, i, prey.x, prey.z, pace);
    else followFlow(w, i, pace);
    return;
  }
  switchTo(e, i, EnemyState.Strafe);
  if (e.ai1[i] === 0) e.ai1[i] = openSide(w, i, away);
  const a = away + (Math.PI / 2) * e.ai1[i]!;
  if (e.stateT[i]! > AI.strafeMin + e.seed[i]! * (AI.strafeMax - AI.strafeMin) || !walkLine(w.nav, x, z, x + Math.sin(a) * 0.8, z + Math.cos(a) * 0.8, SMALL)) {
    // Back the other way at an obstacle, else to the side with fewer others.
    e.ai1[i] = e.stateT[i]! < AI.strafeMin ? -e.ai1[i]! : openSide(w, i, away);
    e.stateT[i] = 0;
  } else {
    wish.vx = Math.sin(a) * pace * AI.strafeSpeed;
    wish.vz = Math.cos(a) * pace * AI.strafeSpeed;
  }
  wish.yaw = away + Math.PI;
}

/**
 * 1 or -1: the side of the line to the hero where fewer others stand close. Who has not the room in the picture that he wants,
 * mostly below the hero, goes round to where there is more.
 */
function openSide(w: World, i: number, away: number): number {
  const e = w.enemies;
  if (roomFor(w, i) < ENEMIES[e.type[i]!]!.keepMax) {
    const more = roomFor(w, i, 0.4) - roomFor(w, i, -0.4);
    if (Math.abs(more) > 0.2) return Math.sign(more);
  }
  const n = queryEnemies(w, e.x[i]!, e.z[i]!, AI.elbowRoom, near);
  let crowd = 0;
  for (let k = 0; k < n; k++) {
    const j = near[k]!;
    if (j === i) continue;
    // The strafe direction of side 1 is away + 90 degrees.
    crowd += Math.sign((e.x[j]! - e.x[i]!) * Math.cos(away) - (e.z[j]! - e.z[i]!) * Math.sin(away));
  }
  return crowd !== 0 ? -Math.sign(crowd) : w.rng.chance(0.5) ? 1 : -1;
}

function switchTo(e: EnemyPool, i: number, state: number): void {
  if (e.state[i] !== state) enter(e, i, state, 0);
}

/** Runs from the hero in the most open of a few directions. False in a dead end. */
function retreat(w: World, i: number, away: number, pace: number): boolean {
  const e = w.enemies;
  for (let k = 0; k < RETREAT_TURNS.length; k++) {
    // Turns the same way round each time, so it does not dither between two sides.
    const a = away + RETREAT_TURNS[k]! * (e.seed[i]! < 0.5 ? -1 : 1);
    if (!walkLine(w.nav, e.x[i]!, e.z[i]!, e.x[i]! + Math.sin(a) * AI.retreatLook, e.z[i]! + Math.cos(a) * AI.retreatLook, SMALL)) continue;
    wish.vx = Math.sin(a) * pace;
    wish.vz = Math.cos(a) * pace;
    wish.yaw = a;
    return true;
  }
  return false;
}
const RETREAT_TURNS = [0, 0.6, -0.6, 1.2, -1.2] as const;

// ------------------------------------------------------------------------------------------------------------ bodies

/** Turns and moves enemy i by its wish, its push and the crowd around it. */
export function moveBody(w: World, i: number, dt: number): void {
  const e = w.enemies;
  const def = ENEMIES[e.type[i]!]!;
  const hero = w.hero;
  if (wish.turn > 0) e.yaw[i] = turnTowards(e.yaw[i]!, wish.yaw, def.turnRate * wish.turn * dt);

  const ax = wish.vx - e.vx[i]!;
  const az = wish.vz - e.vz[i]!;
  const a = Math.sqrt(ax * ax + az * az);
  const most = def.accel * dt;
  const share = a > most ? most / a : 1;
  e.vx[i] = e.vx[i]! + ax * share;
  e.vz[i] = e.vz[i]! + az * share;

  const x = e.x[i]!;
  const z = e.z[i]!;
  let sx = 0;
  let sz = 0;
  const n = queryEnemies(w, x, z, e.radius[i]! + AI.personalSpace, near);
  for (let k = 0; k < n; k++) {
    const j = near[k]!;
    if (j === i) continue;
    let dx = x - e.x[j]!;
    let dz = z - e.z[j]!;
    let d = Math.sqrt(dx * dx + dz * dz);
    if (d < 1e-3) {
      dx = Math.sin(e.seed[i]! * TAU);
      dz = Math.cos(e.seed[i]! * TAU);
      d = 1;
    }
    const other = ENEMIES[e.type[j]!]!.mass;
    const touch = e.radius[i]! + e.radius[j]! - d;
    const push = ((touch + AI.personalSpace + Math.max(0, touch) * AI.touchPush) * AI.pushRate * 2 * other) / (def.mass + other) / d;
    sx += dx * push;
    sz += dz * push;
  }
  sx *= wish.shove;
  sz *= wish.shove;

  const hx = x - hero.x;
  const hz = z - hero.z;
  const touch = e.radius[i]! + hero.radius;
  const hd = Math.sqrt(hx * hx + hz * hz);
  if (hd < touch && hd > 1e-3 && !hero.dead && hero.iframes <= 0) {
    // Heavy bodies give way slowly: the hero has already been pushed out of them (hero.ts), unless a wall holds him.
    const push = (touch - hd) * AI.pushRate * (def.mass < AI.heavyMass ? 2 : 0.5);
    sx += (hx / hd) * push;
    sz += (hz / hd) * push;
  }
  const s = Math.sqrt(sx * sx + sz * sz);
  if (s > AI.pushMax) {
    sx *= AI.pushMax / s;
    sz *= AI.pushMax / s;
  }

  moveCircle(w.nav, x, z, (e.vx[i]! + e.kx[i]! + sx) * dt, (e.vz[i]! + e.kz[i]! + sz) * dt, e.radius[i]!, at);
  e.x[i] = at.x;
  e.z[i] = at.z;
  const kept = Math.exp(-COMBAT.knockDecay * dt);
  e.kx[i] = e.kx[i]! * kept;
  e.kz[i] = e.kz[i]! * kept;
}

/** Idle, walk or run by the ground really covered, so feet stay planted. */
export function walkCycle(w: World, i: number, dt: number): void {
  const e = w.enemies;
  const loco = LOCO[e.type[i]!]!;
  const dx = e.x[i]! - e.px[i]!;
  const dz = e.z[i]! - e.pz[i]!;
  const moved = Math.sqrt(dx * dx + dz * dz);
  e.gait[i] = e.gait[i]! + (moved / dt - e.gait[i]!) * Math.min(1, dt * GAIT_RATE);
  const speed = e.gait[i]!;
  const was = e.anim[i];
  const looping = was === Anim.Idle || was === Anim.Walk || was === Anim.Run;
  // A margin around both limits keeps clips from flickering.
  const running = speed > loco.runFrom * (was === Anim.Run ? 0.85 : 1);
  const walking = speed > (was === Anim.Walk || was === Anim.Run ? 0.2 : 0.4);
  const anim = running ? Anim.Run : walking ? Anim.Walk : Anim.Idle;
  if (!looping || (anim === Anim.Idle) !== (was === Anim.Idle)) e.animT[i] = anim === Anim.Idle ? e.seed[i]! : 0;
  e.anim[i] = anim;
  e.animT[i] = e.animT[i]! + (anim === Anim.Idle ? loco.idle * dt : moved / (anim === Anim.Run ? loco.run : loco.walk));
}
const GAIT_RATE = 12;

function stepCorpse(w: World, i: number, dt: number): void {
  const e = w.enemies;
  const before = e.deathT[i]!;
  if (before === 0) {
    const thrown = Math.hypot(e.kx[i]!, e.kz[i]!);
    // ai0: upward speed while the body is in the air.
    e.ai0[i] = thrown > AI.corpseHopFrom ? Math.min(AI.corpseHopMax, thrown * AI.corpseHop) : 0;
    onEnemyDeath(w, i);
    noteDeath(w, i);
  }
  e.deathT[i] = before + dt;
  e.stateT[i] = e.deathT[i]!;
  if (e.tier[i] === Tier.Boss) stepBossDeath(w, i, before);
  else stepRising(w, i);
  if (e.y[i]! > 0 || e.ai0[i]! > 0) {
    e.y[i] = Math.max(0, e.y[i]! + e.ai0[i]! * dt);
    e.ai0[i] = e.y[i]! > 0 ? e.ai0[i]! - AI.gravity * dt : 0;
  } else e.y[i] = 0;
  if (Math.abs(e.kx[i]!) + Math.abs(e.kz[i]!) > 0.05) {
    moveCircle(w.nav, e.x[i]!, e.z[i]!, e.kx[i]! * dt, e.kz[i]! * dt, Math.min(e.radius[i]!, SMALL), at);
    e.x[i] = at.x;
    e.z[i] = at.z;
    const kept = Math.exp(-(e.y[i]! > 0 ? AI.corpseAirDrag : AI.corpseDrag) * dt);
    e.kx[i] = e.kx[i]! * kept;
    e.kz[i] = e.kz[i]! * kept;
  }
  e.animT[i] = clamp01(e.deathT[i]! / AI.fallSeconds[e.type[i]!]!);
  if (e.deathT[i]! >= COMBAT.corpseTime + COMBAT.dissolveTime && e.tier[i] !== Tier.Boss) freeEnemy(w, i);
}
