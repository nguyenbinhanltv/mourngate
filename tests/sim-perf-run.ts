// Runs the sim under a full load and prints what it costs as JSON. Started by sim-perf.test.ts in a plain node process:
// vitest rewrites imports, which slows inner loops down, and does not let a test collect garbage.
// node --expose-gc --import tsx tests/sim-perf-run.ts
import { FIXED_DT } from '@/game/core/constants';
import { Ev } from '@/game/core/events';
import { Affix, BellRule, BellState, ContractKind, ContractState, DamageType, EnemyType, HazardKind, HazardShape, LootKind, ProjectileKind, Tier, WaxBeat } from '@/game/core/ids';
import { ringBell } from '@/game/sim/bells';
import { createBot } from '@/game/sim/bot';
import { openLid, stepContract } from '@/game/sim/contracts';
import { createWorld } from '@/game/sim/create';
import { findSpot, GroupState } from '@/game/sim/director';
import { spawnEnemy } from '@/game/sim/enemies';
import { hazardSpec, spawnHazard } from '@/game/sim/hazards';
import { resetHero } from '@/game/sim/hero';
import { Source } from '@/game/sim/ledger';
import { projectileSpec, spawnProjectile } from '@/game/sim/projectiles';
import { stepWorld } from '@/game/sim/step';
import { stepWaking } from '@/game/sim/waking';
import { pour, stepWax } from '@/game/sim/wax';
import { createInput } from '@/game/sim/world';
import { buildMourngate } from '@/game/systems/levels/mourngate';
import { createStats } from '@/game/systems/stats';
import { FULL, WAKING } from '@/game/systems/strength';

export interface PerfReport {
  /** Milliseconds per step: each entry is the mean of WINDOW steps. */
  windows: number[];
  /** Bytes in use after a full collection, before and after STEPS steps. */
  heapBefore: number;
  heapAfter: number;
  /** Mean number of bodies, missiles and areas in a step. */
  load: { enemies: number; projectiles: number; hazards: number };
  kills: number;
  /** Damage by the tolls of each BellRule. */
  tolled: number[];
  /** By ContractKind: how often it was kept, and milliseconds stepContract takes while it runs. */
  kept: number[];
  contractMs: number[];
  /** How often a new hero got all his skills back. */
  wakings: number;
  /** The same load once more on a floor full of wax, with Taperlings among the dead: as above, and milliseconds stepWax takes. */
  wax: { windows: number[]; heapBefore: number; heapAfter: number; ms: number; clots: number };
  dropped: number;
}

const ENEMIES = 40;
const MISSILES = 20;
const AREAS = 20;
const WARM_UP = 4000;
const STEPS = 20000;
const WINDOW = 500;
const WAX_STEPS = 8000;
/** stepContract is over too soon to be timed alone. A step without time moves nothing. */
const AT_ONCE = 50;
/**
 * Any change to how enemies walk makes another fight of this, and in about a third of all fights no Toll is kept. With this seed
 * each of the three contracts is kept twice or more. When it no longer is, compare some seeds before and after: 11 to 18 gave 8 and 9.
 */
const SEED = 16;

const level = buildMourngate();
const { x, z } = level.spawns[0]!;
/** One bell of each rule, all on one spot: they are rung in turn, so that a rule holds nearly all the time. */
const bells = Object.values(BellRule).map((rule) => ({ x, z, rotY: 0, rule, places: [x + 3, z, x - 3, z, x, z + 3, x, z - 3] }));
const contract = { kind: ContractKind.Rope as number, x, z, rotY: 0, seed: 0.5, gifts: [Affix.Hasted, Affix.Vampiric, Affix.Plagued], every: 0, bell: 0 };
const w = createWorld({ ...level, spawns: [], boss: null, bells, contract }, Object.assign(createStats(), { maxHp: 1e6, damageMin: 12, damageMax: 18, critChance: 0.2 }), SEED);
resetHero(w);
w.debug.god = true;
const bot = createBot();
const input = createInput();
const at = { x: 0, z: 0 };
const { hero, enemies, projectiles, hazards, events } = w;

/** Keeps the pools at the load of a very busy fight around the hero, with everything that dies and lands on the way. */
function refill(): void {
  // The three on the rope only come while there is room for them.
  const room = contract.kind === ContractKind.Rope && w.contract.bodies === 0 ? 3 : 0;
  while (enemies.alive < ENEMIES - room && findSpot(w, hero.x, hero.z, 4, 14, 1, at)) {
    const k = w.rng.int(0, 11);
    spawnEnemy(w, w.wax.on && k < 3 ? EnemyType.Taperling : k < 6 ? EnemyType.Husk : k < 9 ? EnemyType.Oathbound : k < 11 ? EnemyType.Votary : EnemyType.Hauler, at.x, at.z, k === 5 ? Tier.Elite : Tier.Normal, k === 5 ? 1 << (w.tick & 7) : 0, -1, false);
  }
  while (projectiles.used < MISSILES) {
    const a = w.rng.range(0, 6.28);
    const s = projectileSpec(ProjectileKind.BoneSpear, 1, hero.x + Math.sin(a) * 9, hero.z + Math.cos(a) * 9, -Math.sin(a), -Math.cos(a), 7, 0.25, 5);
    if (spawnProjectile(w, s) < 0) break;
  }
  while (hazards.used < AREAS) {
    const s = hazardSpec(HazardKind.FirePatch, HazardShape.Circle, 1, hero.x + w.rng.range(-8, 8), hero.z + w.rng.range(-8, 8), 1.6);
    s.windup = 0.9;
    s.dur = 2;
    s.damage = 4;
    s.dtype = DamageType.Fire;
    if (spawnHazard(w, s) < 0) break;
  }
  while (w.wax.on && w.wax.used < w.wax.cap) pour(w, hero.x + w.rng.range(-9, 9), hero.z + w.rng.range(-9, 9), 1.8, w.rng.range(1, 6), +(w.wax.used % 4 === 0));
}

let rung = 0;
function ringNext(): void {
  if (w.bells.at >= 0) return;
  const next = rung++ % bells.length;
  w.bells.state[next] = BellState.Unrung;
  ringBell(w, next);
}

const kept = [0, 0, 0];
const timed = [{ ms: 0, n: 0 }, { ms: 0, n: 0 }, { ms: 0, n: 0 }];
/** The three contracts in turn. One Toll can be lost: whoever waited for it to be kept would time nothing any more. */
function contractNext(): void {
  const c = w.contract;
  if (c.state >= ContractState.Kept) {
    if (c.state === ContractState.Kept) kept[contract.kind]!++;
    contract.kind = (contract.kind + 1) % kept.length;
    c.state = c.count = c.paid = 0;
  }
  openLid(w);
}
function timeContract(): void {
  const t = timed[contract.kind]!;
  const t0 = performance.now();
  for (let k = 0; k < AT_ONCE; k++) stepContract(w, 0);
  t.ms += performance.now() - t0;
  t.n += AT_ONCE;
}

/** The five skills of a new hero come back again and again: a flight of 0.6 s, 6 s of waiting, and from the start. */
const fresh = createWorld(level, createStats(), SEED);
fresh.director.groupState.fill(GroupState.Awake);
function wake(): void {
  if (fresh.hero.skills === FULL) {
    fresh.hero.skills = WAKING;
    wakings++;
  }
  fresh.time += FIXED_DT;
  stepWaking(fresh, FIXED_DT);
  fresh.events.clear();
}
let wakings = 0;

let clots = 0;
const waxed = { ms: 0, n: 0 };
function timeWax(): void {
  const t0 = performance.now();
  for (let k = 0; k < AT_ONCE; k++) stepWax(w, 0);
  waxed.ms += performance.now() - t0;
  waxed.n += AT_ONCE;
}

function play(steps: number, windows: number[] | null, load: PerfReport['load']): void {
  let spent = 0;
  for (let k = 1; k <= steps; k++) {
    refill();
    ringNext();
    contractNext();
    wake();
    load.enemies += enemies.alive / steps;
    load.projectiles += projectiles.used / steps;
    load.hazards += hazards.used / steps;
    bot(w, input);
    const t0 = performance.now();
    stepWorld(w, input, FIXED_DT);
    spent += performance.now() - t0;
    // The game takes items out of the world when they are picked up.
    for (let i = 0; i < events.count; i++) if (events.items[i]!.type === Ev.LootPickup && events.items[i]!.w === LootKind.Item) w.lootItems.delete(events.items[i]!.v);
    for (let i = 0; i < events.count; i++) if (events.items[i]!.type === Ev.Wax && events.items[i]!.a === WaxBeat.Merge) clots++;
    events.clear();
    if (windows && k % 20 === 0) (w.wax.on ? timeWax : timeContract)();
    if (windows && k % WINDOW === 0) {
      windows.push(spent / WINDOW);
      spent = 0;
    }
  }
}

const collect = (): number => {
  for (let k = 0; k < 3; k++) globalThis.gc!();
  return process.memoryUsage().heapUsed;
};
const windows: number[] = [];
play(WARM_UP, null, { enemies: 0, projectiles: 0, hazards: 0 });
const load = { enemies: 0, projectiles: 0, hazards: 0 };
const heapBefore = collect();
play(STEPS, windows, load);
const heapAfter = collect();
const { kills } = w.run;
const tolled = bells.map(({ rule }) => w.run.bySource[Source.Bell + rule]!);
const thrice = [...kept];

// Last, and with the same dice as before up to here: wax slows who walks in it, and the fight above is chosen by hand.
w.wax.on = true;
const wax = { windows: [] as number[], heapBefore: 0, heapAfter: 0, ms: 0, clots: 0 };
play(1000, null, { enemies: 0, projectiles: 0, hazards: 0 });
wax.heapBefore = collect();
play(WAX_STEPS, wax.windows, { enemies: 0, projectiles: 0, hazards: 0 });
wax.heapAfter = collect();
wax.ms = waxed.ms / waxed.n;
wax.clots = clots;
console.log(JSON.stringify({ windows, heapBefore, heapAfter, load, kills, tolled, kept: thrice, contractMs: timed.map(({ ms, n }) => ms / n), wakings, wax, dropped: events.dropped } satisfies PerfReport));
