import { expect } from 'vitest';
import { Ev } from '@/game/core/events';
import { EnemyState, EnemyType } from '@/game/core/ids';
import { clearWeb } from '@/game/sim/boss';
import { placeHero } from '@/game/sim/hero';
import { ENEMIES, WRIGHT_AI } from '@/game/sim/tuning';
import type { World } from '@/game/sim/world';
import { input, only, run, type Logged } from './sim-arena';
import { clearAdds, clearField, fight } from './sim-hall';

/** Single moves of Wystan in the hall, set up by hand (sim/bosses/wright.ts). */
export const { Wright } = EnemyType;
export const DEF = ENEMIES[Wright]!;
const attack = (id: string): number => DEF.attacks.findIndex((a) => a.id === id);
export const [NAIL, CORD, MAUL, LIDFALL, SEAL, WALKCORD] = ['nail', 'cord', 'maul', 'lidfall', 'seal', 'walkcord'].map(attack) as [number, number, number, number, number, number];
export type Point = readonly [x: number, z: number];

/** Active areas of his of one kind. */
export const marks = (w: World, kind: number): number[] =>
  [...w.hazards.active.keys()].filter((a) => w.hazards.active[a] && w.hazards.kind[a] === kind && w.hazards.owner[a] === w.boss);
export const names = (log: Logged[], w: World): string[] => only(log, Ev.EnemyAttack, w.boss).map((v) => DEF.attacks[v.b]!.id);

/** Nails that stand already. */
export function nailDown(w: World, points: readonly Point[]): void {
  const f = w.director.boss;
  clearWeb(f);
  points.forEach(([x, z], n) => {
    f.nailX[n] = x;
    f.nailZ[n] = z;
    f.nailT[n] = 1;
  });
  f.nails = points.length;
}

export interface Scene { at?: Point; hero: Point; nails?: readonly Point[]; yaw?: number }
/** He stands at `at` between the nails and begins attack k as a chain of this phase would. */
export function begin(w: World, k: number, { at = [0, 0], hero, nails = [], yaw }: Scene): number {
  const e = w.enemies;
  const b = w.boss;
  clearField(w);
  placeHero(w, hero[0], hero[1], 0);
  for (const field of ['vx', 'vz', 'stun', 'stagger'] as const) e[field][b] = 0;
  [e.x[b], e.z[b]] = at;
  e.yaw[b] = yaw ?? Math.atan2(hero[0] - at[0], hero[1] - at[1]);
  e.state[b] = EnemyState.Chase;
  nailDown(w, nails);
  const chains: readonly (readonly string[])[] = WRIGHT_AI.patterns[e.phase[b]!]!;
  const { id } = DEF.attacks[k]!;
  const chain = chains.findIndex((steps) => steps.includes(id));
  Object.assign(w.director.boss, { chain, step: chains[chain]!.indexOf(id), rest: 0, walk: 0, lastPhaseT: 0 });
  run(w, input({ stand: true }), 1);
  expect([e.state[b], e.attack[b]]).toEqual([EnemyState.Windup, k]);
  return b;
}
/** A fight without his helpers, in which blows count and nobody dies of them. */
export function duel(phase: number): World {
  const w = fight(phase, 1, Wright);
  clearAdds(w);
  w.debug.god = false;
  w.stats.maxHp = w.hero.hp = 1e9;
  return w;
}
export const stand = input({ stand: true });
export const SQUARE: readonly Point[] = [[-3, -3], [3, -3], [3, 3], [-3, 3]];
