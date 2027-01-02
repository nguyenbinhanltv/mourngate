import { FIXED_DT } from '../core/constants';
import { Anim, EnemyState, EnemyType, HeroState, SLOT_COUNT, Tier } from '../core/ids';
import { clamp01, lerp } from '../core/math';
import { createStats, type HeroStats } from '../systems/stats';
import { endBuff } from './combat';
import { LOCO, enter, freeEnemy, playOnce, spawnEnemy } from './enemies';
import { freeHazard } from './hazards';
import { resetHero } from './hero';
import { Source } from './ledger';
import { freeProjectile } from './projectiles';
import { YARD } from './tuning';
import type { HeroSim, World } from './world';

/**
 * The practice yard: a puppet that cannot die, and a tally of what the hero does to it. It answers "is this ring better?",
 * so nothing in it may flatter the number: inside a trial every cooldown runs as it does on the road, and what a break
 * would give back is taken out together with the seconds of the break.
 */

/** Ready: nothing struck yet. Drawn: a skill has begun, no blow has landed. Runs: the clock counts. Rests: it waits for the next blow. */
export const Tally = { Ready: 0, Drawn: 1, Runs: 2, Rests: 3 } as const;

const stepsOf = (seconds: number): number => Math.round(seconds / FIXED_DT);
const WINDOW = stepsOf(YARD.window);
const REST = stepsOf(YARD.rest);
const OUTLASTS = stepsOf(YARD.outlasts);
/** Steps of damage kept: the window, and what may be taken off its end for a break, with its first step. */
const KEPT = WINDOW + OUTLASTS + REST + 1;
const SECOND = stepsOf(1);

const FIELDS = (Object.keys(createStats()) as (keyof HeroStats)[]).filter((name) => name !== 'written');
/** Numbers a build consists of: all stats, and the class. */
const BUILD_SIZE = FIELDS.reduce((n, name) => n + numbersIn(createStats()[name]), 1);
function numbersIn(v: number | ArrayLike<number>): number {
  return typeof v === 'number' ? 1 : v.length;
}

/** A blow with which the trial may end: steps and damage of the trial up to it, and the hero as it left him. */
function createMark() {
  return { steps: 0, damage: 0, cooldown: new Float32Array(SLOT_COUNT), cooldownMax: new Float32Array(SLOT_COUNT), charges: new Uint8Array(SLOT_COUNT), resource: 0, life: 0, healing: 0 };
}
type Mark = ReturnType<typeof createMark>;

export function createYard() {
  return {
    /** 1 in the practice yard, 0 everywhere else. */
    open: 0,
    /** 1 while the six small puppets hang around the one in the middle, and what is wanted from the next trial on. */
    group: 0, wanted: 0,
    /** Tally, steps and damage that the trial counts, and steps since anything was hurt or begun. */
    state: Tally.Ready as number, steps: 0, damage: 0, idle: 0,
    /** The last blow of any kind, and the last one that fell while he was striking. */
    blow: createMark(), stroke: createMark(),
    /** 1: the next step begins anew. The interact key, the page and a changed build ask for it. */
    due: 0,
    seed: 0,
    /** RunStats.damage one step ago, and what each of the last steps added to it. */
    seen: 0,
    dealt: new Float64Array(KEPT),
    /** Damage per second of the last finished trial, 0 = none, and its seconds: against one puppet, and against seven. */
    before: new Float64Array(2), beforeT: new Float64Array(2),
    /** Damage per second since the first blow at the end of every second of this trial, and of those two. */
    course: new Float64Array(YARD.course), past: new Float64Array(YARD.course * 2),
    /** The same when this trial was as old as the last one became. */
    met: 0,
    /** The build of this trial, and HeroStats.written when it was noted. */
    build: new Float64Array(BUILD_SIZE), written: -1,
  };
}
export type YardSim = ReturnType<typeof createYard>;

/** Makes the world a practice yard. Every trial throws the dice of `seed` from the start, so that luck does not choose the ring. */
export function openYard(w: World, seed: number = YARD.seed): void {
  w.yard.open = 1;
  w.yard.seed = seed;
  noteBuild(w);
  beginAnew(w);
}

// ------------------------------------------------------------------------------------------------------------- tally

/** Seconds the trial counts. */
export const trialSeconds = (w: World): number => w.yard.steps * FIXED_DT;
const rate = (m: Mark): number => m.damage / Math.max(YARD.shortest, m.steps * FIXED_DT);
/**
 * The blow with which the trial ends, if it ends now. Fire, wounds and storms go on when he has stopped, and most of them are
 * weaker than he is: they would drag the number down in every break. Then his last stroke is the end.
 */
function endOf({ blow, stroke }: YardSim): Mark {
  return blow.steps - stroke.steps <= OUTLASTS && rate(stroke) > rate(blow) ? stroke : blow;
}
/**
 * Damage per second from the first blow to the last one. What has passed since then is not in it: otherwise the number would
 * sink between two blows, and a trial that still runs would always look weaker than one that is over.
 */
export const sinceFirst = (w: World): number => rate(endOf(w.yard));
/** Damage per second of the last YARD.window seconds. */
export function lately(w: World): number {
  const { steps, dealt } = w.yard;
  const from = Math.max(0, steps - WINDOW);
  let sum = 0;
  for (let k = from; k < steps; k++) sum += dealt[k % KEPT]!;
  return sum / Math.max(YARD.shortest, (steps - from) * FIXED_DT);
}
/** Long enough to be compared with another one. */
export const counts = (w: World): boolean => endOf(w.yard).steps * FIXED_DT >= YARD.least;
/**
 * A trial begins with every skill ready, so its first seconds are its strongest: a short one beside the whole of a long one
 * would always look better. Two trials are compared when both are as old as the shorter one.
 * This is `sinceFirst` of the last finished trial when it was as old as this one is now, 0 = there was none.
 */
export function beforeThen(w: World): number {
  const y = w.yard;
  const t = endOf(y).steps * FIXED_DT;
  const k = Math.floor(t);
  if (k < 1 || k >= Math.min(YARD.course, Math.floor(y.beforeT[y.group]!))) return y.before[y.group]!;
  const at = y.group * YARD.course + k;
  return lerp(y.past[at - 1]!, y.past[at]!, t - k);
}
/** True when this trial has become older than the last one. */
export const outgrew = (w: World): boolean => w.yard.beforeT[w.yard.group]! > 0 && w.yard.steps > stepsOf(w.yard.beforeT[w.yard.group]!);
/** `sinceFirst` of this trial, or what it was when the trial was as old as the last one became. */
export const nowThen = (w: World): number => (outgrew(w) ? w.yard.met : sinceFirst(w));

/** After everything else of a step. */
export function stepYard(w: World): void {
  const y = w.yard;
  if (!y.open) return;
  if (noteBuild(w) || y.due) return beginAnew(w);
  const h = w.hero;
  const dealt = w.run.damage - y.seen;
  const strikes = h.state === HeroState.Attack;
  y.seen = w.run.damage;
  y.idle++;
  if (dealt > 0 || (strikes && y.state === Tally.Rests)) {
    y.state = Tally.Runs;
    y.idle = 0;
  } else if (strikes && y.state === Tally.Ready) {
    y.state = Tally.Drawn;
    y.idle = 0;
  }
  if (y.state === Tally.Runs) {
    y.dealt[y.steps++ % KEPT] = dealt;
    y.damage += dealt;
    if (dealt > 0) {
      mark(w, y.blow);
      if (strikes) mark(w, y.stroke);
    }
    if (y.steps === stepsOf(y.beforeT[y.group]!)) y.met = sinceFirst(w);
    if (y.steps % SECOND === 0 && y.steps / SECOND <= YARD.course) y.course[y.steps / SECOND - 1] = sinceFirst(w);
  }
  if (y.idle >= REST) {
    // Nothing came of it: the tally is where it was before.
    if (y.state === Tally.Drawn) y.state = Tally.Ready;
    else if (y.state === Tally.Runs) {
      const end = endOf(y);
      y.state = Tally.Rests;
      y.steps = end.steps;
      y.damage = end.damage;
    }
  }
  if (y.state === Tally.Ready || y.state === Tally.Rests) recallHero(h, endOf(y));
}

/** Ends the trial, and remembers it when it was long enough. Everything is ready again, and everybody hangs as at first. */
function beginAnew(w: World): void {
  const y = w.yard;
  if (counts(w)) {
    y.before[y.group] = sinceFirst(w);
    y.beforeT[y.group] = endOf(y).steps * FIXED_DT;
    y.past.set(y.course, y.group * YARD.course);
  }
  y.group = y.wanted;
  y.due = y.state = y.steps = y.damage = y.idle = y.seen = 0;
  w.run.damage = w.run.maxHit = 0;
  w.run.maxHitBy = Source.None;
  w.run.bySource.fill(0);

  for (let i = 0; i < w.projectiles.cap; i++) freeProjectile(w, i);
  for (let i = 0; i < w.hazards.cap; i++) freeHazard(w, i);
  refreshHero(w);
  mark(w, y.blow);
  mark(w, y.stroke);
  w.rng.reseed(y.seed);
  hang(w);
}

function refreshHero(w: World): void {
  const h = w.hero;
  // A blow that is on its way would fall into the next trial without having been paid for there.
  if (h.state === HeroState.Attack) {
    if (h.y > 0) {
      h.x = h.aimX;
      h.z = h.aimZ;
      h.y = 0;
    }
    h.state = HeroState.Idle;
    h.stateT = h.stateDur = h.fired = 0;
    h.slot = h.nail = -1;
  }
  for (let id = 0; id < h.buffs.length; id++) endBuff(w, id);
  h.combo = h.comboT = h.bufferSlot = h.tolls = h.barrierT = h.potionT = h.decoyT = h.stride = 0;
  h.bellCount = h.freeCoreT = h.lastRitesCd = h.verseCut = h.killStreak = h.killStreakT = 0;
  resetHero(w);
}

/** Writes the trial and the hero down as they are after this step. */
function mark({ hero: h, yard: y }: World, m: Mark): void {
  m.steps = y.steps;
  m.damage = y.damage;
  m.cooldown.set(h.cooldown);
  m.cooldownMax.set(h.cooldownMax);
  m.charges.set(h.charges);
  m.resource = h.resource;
  m.life = h.hp;
  m.healing = h.potionT;
}
/** What a break gives back is taken away again. Life too: there is a set that pays with it. */
function recallHero(h: HeroSim, m: Mark): void {
  h.cooldown.set(m.cooldown);
  h.cooldownMax.set(m.cooldownMax);
  h.charges.set(m.charges);
  h.resource = m.resource;
  h.hp = m.life;
  h.potionT = m.healing;
}

/** Writes down what the hero is made of. True when that is something else than a step ago. */
function noteBuild(w: World): boolean {
  const y = w.yard;
  const { build } = y;
  let changed = note(build, 0, w.hero.classId);
  // To go through all stats costs memory, and there is something new only when somebody has written them.
  if (y.written === w.stats.written) return changed;
  y.written = w.stats.written;
  let n = 1;
  for (let k = 0; k < FIELDS.length; k++) {
    const v = w.stats[FIELDS[k]!];
    if (typeof v === 'number') changed = note(build, n++, v) || changed;
    else for (let j = 0; j < v.length; j++) changed = note(build, n++, v[j]!) || changed;
  }
  return changed;
}
function note(build: Float64Array, k: number, v: number): boolean {
  if (build[k] === v) return false;
  build[k] = v;
  return true;
}

// ----------------------------------------------------------------------------------------------------------- puppets

/** Hangs fresh puppets: one in the middle, and when they are wanted six small ones around it. */
function hang(w: World): void {
  const e = w.enemies;
  for (let i = 0; i < e.cap; i++) freeEnemy(w, i);
  hangAt(w, 0, 0, Tier.Elite);
  for (let k = 0; k < YARD.around && w.yard.group; k++) {
    // The gaps lie before and behind the middle one: he comes from the front, and sees it from there.
    const a = ((k + 0.5) / YARD.around) * Math.PI * 2;
    hangAt(w, a, YARD.ring, Tier.Normal);
  }
}

/** An elite in the middle, because only elites can be staggered. */
function hangAt(w: World, angle: number, away: number, tier: number): void {
  const e = w.enemies;
  const i = spawnEnemy(w, EnemyType.Puppet, YARD.x + Math.sin(angle) * away, YARD.z + Math.cos(angle) * away, tier, 0, -1, false);
  e.yaw[i] = e.pyaw[i] = angle;
}

/** A puppet in its frame: it stays where it is, swings when it is struck, and never strikes back. `ai1` = the flash one step ago. */
export function stepPuppet(w: World, i: number, dt: number): void {
  const e = w.enemies;
  const struck = e.flash[i]! > e.ai1[i]!;
  e.ai1[i] = e.flash[i]!;
  e.kx[i] = e.kz[i] = 0;
  e.stateT[i] = e.stateT[i]! + dt;
  if (e.state[i] === EnemyState.Stun) {
    if (e.freeze[i]! > 0) return;
    if (e.stun[i]! > 0) {
      e.anim[i] = Anim.Stun;
      e.animT[i] = e.animT[i]! + dt;
      return;
    }
    rest(w, i);
  }
  // A swing that has hardly begun goes on: a storm of small blows would hold it at its first frame.
  if (struck && (e.state[i] !== EnemyState.Hit || e.animT[i]! > YARD.again)) {
    enter(e, i, EnemyState.Hit, YARD.swing);
    playOnce(e, i, Anim.Hit);
  }
  if (e.state[i] !== EnemyState.Hit) e.animT[i] = e.animT[i]! + dt * LOCO[EnemyType.Puppet]!.idle;
  else if (e.stateT[i]! < e.stateDur[i]!) e.animT[i] = clamp01(e.stateT[i]! / e.stateDur[i]!);
  else rest(w, i);
}

function rest(w: World, i: number): void {
  const e = w.enemies;
  enter(e, i, EnemyState.Idle, 0);
  e.anim[i] = Anim.Idle;
  e.animT[i] = 0;
}
