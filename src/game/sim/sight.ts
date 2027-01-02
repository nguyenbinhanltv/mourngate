import { Tier } from '../core/ids';
import { SIGHT } from './tuning';
import type { World } from './world';

/** A screen that shows all of SIGHT. */
const ALL: World['view'] = { narrow: 1, near: 1 };

/** Metres from the hero to the edge of what the player sees, in the direction (dx, dz) of any length. */
export function sightTo(dx: number, dz: number, { narrow, near } = ALL): number {
  const d = Math.sqrt(dx * dx + dz * dz);
  if (d < 1e-6) return SIGHT.down * near;
  const z = dz / d;
  // From close by a chest covers more of the ground behind it.
  const up = SIGHT.up - SIGHT.behind * (1 / near - 1);
  const end = z > 0 ? SIGHT.down / z : z < 0 ? -up / z : Infinity;
  const across = Math.abs(dx) / d / narrow + SIGHT.lean * z;
  return (across > 0 ? Math.min(end, SIGHT.side / across) : end) * near;
}

/** The same for enemy i, `turn` radians farther round the hero than where he stands. */
export function roomFor(w: World, i: number, turn = 0): number {
  const dx = w.enemies.x[i]! - w.hero.x;
  const dz = w.enemies.z[i]! - w.hero.z;
  const wide = w.boss >= 0 ? SIGHT.great : w.enemies.tier[i]! >= Tier.Elite ? SIGHT.elite : 1;
  if (turn === 0) return sightTo(dx, dz, w.view) * wide;
  const c = Math.cos(turn);
  const s = Math.sin(turn);
  return sightTo(dx * c + dz * s, dz * c - dx * s, w.view) * wide;
}

/** Metres that the enemy stands inside the picture; negative outside. */
export function inSight(w: World, i: number): number {
  const dx = w.enemies.x[i]! - w.hero.x;
  const dz = w.enemies.z[i]! - w.hero.z;
  return roomFor(w, i) - Math.sqrt(dx * dx + dz * dz);
}
