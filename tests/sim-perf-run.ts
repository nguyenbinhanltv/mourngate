// Runs the sim under a full load and prints what it costs as JSON. Started by sim-perf.test.ts in a plain node process:
// vitest rewrites imports, which slows inner loops down, and does not let a test collect garbage.
// node --expose-gc --import tsx tests/sim-perf-run.ts
import { FIXED_DT } from '@/game/core/constants';
import { Ev } from '@/game/core/events';
import { DamageType, EnemyType, HazardKind, HazardShape, LootKind, ProjectileKind, Tier } from '@/game/core/ids';
import { createBot } from '@/game/sim/bot';
import { createWorld } from '@/game/sim/create';
import { findSpot } from '@/game/sim/director';
import { spawnEnemy } from '@/game/sim/enemies';
import { hazardSpec, spawnHazard } from '@/game/sim/hazards';
import { resetHero } from '@/game/sim/hero';
import { projectileSpec, spawnProjectile } from '@/game/sim/projectiles';
import { stepWorld } from '@/game/sim/step';
import { createInput } from '@/game/sim/world';
import { buildMourngate } from '@/game/systems/levels/mourngate';
import { createStats } from '@/game/systems/stats';

export interface PerfReport {
  /** Milliseconds per step: each entry is the mean of WINDOW steps. */
  windows: number[];
  /** Bytes in use after a full collection, before and after STEPS steps. */
  heapBefore: number;
  heapAfter: number;
  /** Mean number of bodies, missiles and areas in a step. */
  load: { enemies: number; projectiles: number; hazards: number };
  kills: number;
  dropped: number;
}

const ENEMIES = 40;
const MISSILES = 20;
const AREAS = 20;
const WARM_UP = 4000;
const STEPS = 20000;
const WINDOW = 500;

const level = buildMourngate();
const w = createWorld({ ...level, spawns: [], boss: null }, Object.assign(createStats(), { maxHp: 1e6, damageMin: 12, damageMax: 18, critChance: 0.2 }), 11);
resetHero(w);
w.debug.god = true;
const bot = createBot();
const input = createInput();
const at = { x: 0, z: 0 };
const { hero, enemies, projectiles, hazards, events } = w;

/** Keeps the pools at the load of a very busy fight around the hero, with everything that dies and lands on the way. */
function refill(): void {
  while (enemies.alive < ENEMIES && findSpot(w, hero.x, hero.z, 4, 14, 1, at)) {
    const k = w.rng.int(0, 11);
    spawnEnemy(w, k < 6 ? EnemyType.Husk : k < 9 ? EnemyType.Oathbound : k < 11 ? EnemyType.Votary : EnemyType.Hauler, at.x, at.z, k === 5 ? Tier.Elite : Tier.Normal, k === 5 ? 1 << (w.tick & 7) : 0, -1, false);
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
}

function play(steps: number, windows: number[] | null, load: PerfReport['load']): void {
  let spent = 0;
  for (let k = 1; k <= steps; k++) {
    refill();
    load.enemies += enemies.alive / steps;
    load.projectiles += projectiles.used / steps;
    load.hazards += hazards.used / steps;
    bot(w, input);
    const t0 = performance.now();
    stepWorld(w, input, FIXED_DT);
    spent += performance.now() - t0;
    // The game takes items out of the world when they are picked up.
    for (let i = 0; i < events.count; i++) if (events.items[i]!.type === Ev.LootPickup && events.items[i]!.w === LootKind.Item) w.lootItems.delete(events.items[i]!.v);
    events.clear();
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
console.log(JSON.stringify({ windows, heapBefore, heapAfter, load, kills: w.run.kills, dropped: events.dropped } satisfies PerfReport));
