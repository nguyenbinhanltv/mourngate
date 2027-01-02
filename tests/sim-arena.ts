import { CellType, type LevelDef } from '@/contracts/level';
import { CELL, FIXED_DT } from '@/game/core/constants';
import type { EvType, GameEvent } from '@/game/core/events';
import { Slot, Tier } from '@/game/core/ids';
import { createWorld } from '@/game/sim/create';
import { spawnEnemy } from '@/game/sim/enemies';
import { resetHero } from '@/game/sim/hero';
import { stepWorld } from '@/game/sim/step';
import { createInput, type HeroInput, type World } from '@/game/sim/world';
import { createStats, type HeroStats } from '@/game/systems/stats';

/** A walled 40 x 40 m room around the origin with the hero in the middle. Shared by the sim tests. */
const SIZE = 80;
const ORIGIN = (-SIZE * CELL) / 2;

export interface ArenaOptions {
  seed?: number;
  classId?: number;
  /** Solid blocks in metres: x0, z0, x1, z1. */
  walls?: [number, number, number, number][];
  /** The same, but low enough to see and leap over. */
  low?: [number, number, number, number][];
  breakables?: LevelDef['breakables'];
  stations?: LevelDef['stations'];
  bells?: LevelDef['bells'];
  contract?: LevelDef['contract'];
  spawns?: LevelDef['spawns'];
  wax?: LevelDef['wax'];
  stats?: Partial<HeroStats>;
  /** SkillMod bits per slot. */
  mods?: Partial<Record<number, number>>;
  /** Enemies stand still unless this is set. */
  ai?: boolean;
}

export function arena(o: ArenaOptions = {}): World {
  const cells = new Uint8Array(SIZE * SIZE).fill(CellType.Floor);
  const inside = (blocks: ArenaOptions['walls'], x: number, z: number): boolean =>
    (blocks ?? []).some(([x0, z0, x1, z1]) => x > x0 && x < x1 && z > z0 && z < z1);
  for (let cz = 0; cz < SIZE; cz++) {
    for (let cx = 0; cx < SIZE; cx++) {
      const edge = cx === 0 || cz === 0 || cx === SIZE - 1 || cz === SIZE - 1;
      const x = ORIGIN + (cx + 0.5) * CELL;
      const z = ORIGIN + (cz + 0.5) * CELL;
      if (edge || inside(o.walls, x, z)) cells[cz * SIZE + cx] = CellType.Wall;
      else if (inside(o.low, x, z)) cells[cz * SIZE + cx] = CellType.Low;
    }
  }
  const level: LevelDef = {
    id: 'arena', name: 'Arena', seed: 1, w: SIZE, h: SIZE, originX: ORIGIN, originZ: ORIGIN, cells, zone: new Uint8Array(SIZE * SIZE),
    zones: [{ id: 'a', name: 'Arena', mood: 'crypt' }], props: [], lights: [], breakables: o.breakables ?? [], spawns: o.spawns ?? [], gates: [],
    stations: o.stations ?? [], bells: o.bells, contract: o.contract, wax: o.wax, heroSpawn: { x: 0, z: 0, yaw: 0 }, boss: null,
  };
  // No luck unless a test asks for it: damage is exactly the coefficient times 20.
  const stats = Object.assign(createStats(), { damageMin: 20, damageMax: 20, critChance: 0, overpowerChance: 0, hpRegen: 0, resourceRegen: 0 }, o.stats);
  for (const [slot, bits] of Object.entries(o.mods ?? {})) stats.skillMods[Number(slot)] = bits ?? 0;
  const w = createWorld(level, stats, o.seed ?? 7);
  w.hero.classId = o.classId ?? 0;
  resetHero(w);
  w.hero.resource = stats.maxResource;
  w.debug.freezeAi = !o.ai;
  return w;
}

/** An enemy with plenty of life, so that a test sees every hit. */
export function dummy(w: World, x: number, z: number, o: { type?: number; tier?: number; hp?: number; affix?: number } = {}): number {
  const i = spawnEnemy(w, o.type ?? 0, x, z, o.tier ?? Tier.Normal, o.affix ?? 0, -1, false);
  w.enemies.hp[i] = w.enemies.maxHp[i] = o.hp ?? 100000;
  return i;
}

export const bit = (...slots: number[]): number => slots.reduce((a, s) => a | (1 << s), 0);
export const input = (patch: Partial<HeroInput> = {}): HeroInput => Object.assign(createInput(), { aimX: 0, aimZ: 5, clickMove: true }, patch);

export interface Logged extends GameEvent {
  /** Step after which it was read, 1 = first. */
  step: number;
}

/** Runs steps and returns every event. `pressed` and `interact` only count in the first step, like a real key press. */
export function run(w: World, inp: HeroInput, steps: number, each?: (step: number) => void): Logged[] {
  const log: Logged[] = [];
  for (let k = 1; k <= steps; k++) {
    stepWorld(w, inp, FIXED_DT);
    inp.pressed = 0;
    inp.interact = false;
    for (let i = 0; i < w.events.count; i++) log.push({ ...w.events.items[i]!, step: k });
    w.events.clear();
    each?.(k);
  }
  return log;
}

export const seconds = (s: number): number => Math.round(s / FIXED_DT);
export const only = (log: Logged[], type: EvType, a?: number): Logged[] => log.filter((e) => e.type === type && (a === undefined || e.a === a));
/** Presses a skill once. */
export const press = (slot: number, patch: Partial<HeroInput> = {}): HeroInput => input({ pressed: bit(slot), ...patch });
/** Left button held down. */
export const hold = (patch: Partial<HeroInput> = {}): HeroInput => input({ pressed: bit(Slot.Basic), held: bit(Slot.Basic), ...patch });
