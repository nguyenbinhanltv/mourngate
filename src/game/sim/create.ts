import type { LevelDef } from '@/contracts/level';
import { EventQueue } from '../core/events';
import { Rng } from '../core/rng';
import type { HeroStats } from '../systems/stats';
import { createBells } from './bells';
import { createCandles } from './candles';
import { createContract } from './contracts';
import { createDirector } from './director';
import { createFallen } from './fallen';
import { createHelp } from './help';
import { placeHero, resetHero } from './hero';
import { Source, SOURCE_COUNT } from './ledger';
import { createNav } from './nav';
import { createWisps } from './wisps';
import {
  createBreakablePool, createEnemyPool, createHazardPool, createHeroSim, createLootPool, createProjectilePool, createWaxPool, type World,
} from './world';
import { createWaking } from './waking';
import { createYard } from './yard';

/**
 * Builds the whole sim state of one level. `stats` is kept by reference: recompute it in place when gear changes. Set
 * World.hero.classId and World.tier afterwards and call resetHero.
 */
export function createWorld(level: LevelDef, stats: HeroStats, seed: number): World {
  const { heroSpawn } = level;
  const w: World = {
    level,
    rng: new Rng(seed),
    events: new EventQueue(),
    time: 0, tick: 0, hitstop: 0, timeScale: 1, view: { narrow: 1, near: 1 }, help: createHelp(),
    hero: createHeroSim(),
    stats,
    enemies: createEnemyPool(),
    projectiles: createProjectilePool(),
    hazards: createHazardPool(),
    loot: createLootPool(),
    breakables: createBreakablePool(),
    lootItems: new Map(),
    nav: createNav(level),
    director: createDirector(level),
    bells: createBells(level),
    contract: createContract(level),
    fallen: createFallen(),
    candles: createCandles(),
    wisps: createWisps(),
    waking: createWaking(level),
    wax: createWaxPool(!!level.wax?.length),
    yard: createYard(),
    zone: 0,
    boss: -1,
    tier: { index: 0, hp: 1, damage: 1, xp: 1, loot: 1, affixes: 0 },
    run: { time: 0, kills: 0, eliteKills: 0, gold: 0, deaths: 0, xp: 0, damage: 0, bySource: new Float64Array(SOURCE_COUNT), maxHit: 0, maxHitBy: Source.None, taken: 0, potions: 0, killer: 0 },
    debug: { god: false, noCooldown: false, freezeAi: false },
    respawn: { x: heroSpawn.x, z: heroSpawn.z, yaw: heroSpawn.yaw },
    lootFilter: 0,
    bagFull: false,
    nextItemUid: 1,
    bagRoom: Infinity,
  };
  const b = w.breakables;
  b.count = Math.min(level.breakables.length, b.cap);
  for (let i = 0; i < b.count; i++) {
    const def = level.breakables[i]!;
    b.alive[i] = 1;
    b.kind[i] = def.kind;
    b.x[i] = def.x;
    b.z[i] = def.z;
    b.yaw[i] = def.rotY;
  }
  placeHero(w, heroSpawn.x, heroSpawn.z, heroSpawn.yaw);
  resetHero(w);
  return w;
}
