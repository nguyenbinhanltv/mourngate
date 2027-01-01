import { Tier } from '../core/ids';
import { SIGHT } from './tuning';
import type { World } from './world';

/** Metres from the hero to the edge of what the player sees, in the direction (dx, dz) of any length. */
export function sightTo(dx: number, dz: number): number {
  const d = Math.sqrt(dx * dx + dz * dz);
  if (d < 1e-6) return SIGHT.down;
  const z = dz / d;
  const end = z > 0 ? SIGHT.down / z : z < 0 ? -SIGHT.up / z : Infinity;
  const across = Math.abs(dx) / d + SIGHT.lean * z;
  return across > 0 ? Math.min(end, SIGHT.side / across) : end;
}

/** The same for enemy i, `turn` radians farther round the hero than where he stands. */
export function roomFor(w: World, i: number, turn = 0): number {
  const dx = w.enemies.x[i]! - w.hero.x;
  const dz = w.enemies.z[i]! - w.hero.z;
  const wide = w.boss >= 0 ? SIGHT.great : w.enemies.tier[i]! >= Tier.Elite ? SIGHT.elite : 1;
  if (turn === 0) return sightTo(dx, dz) * wide;
  const c = Math.cos(turn);
  const s = Math.sin(turn);
  return sightTo(dx * c + dz * s, dz * c - dx * s) * wide;
}

/** Metres that the enemy stands inside the picture; negative outside. */
export function inSight(w: World, i: number): number {
  const dx = w.enemies.x[i]! - w.hero.x;
  const dz = w.enemies.z[i]! - w.hero.z;
  return roomFor(w, i) - Math.sqrt(dx * dx + dz * dz);
}
