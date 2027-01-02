import { Ev } from '../core/events';
import { clamp01 } from '../core/math';
import { insideWedge, pointInHazard } from './hazards';
import { dropGlobe, dropGold } from './loot';
import { syncBreakables } from './nav';
import { LOOT } from './tuning';
import type { World } from './world';

/** Urns, crates and barrels: anything that hurts in an area breaks them. They block walking until then (nav). */

const REACH = LOOT.breakable.reach;

export function breakOne(w: World, i: number, dx: number, dz: number): void {
  const b = w.breakables;
  if (!b.alive[i]) return;
  b.alive[i] = 0;
  b.brokenT[i] = 0;
  const x = b.x[i]!;
  const z = b.z[i]!;
  w.events.push(Ev.Break, i, b.kind[i]!, x, z, dx, dz);
  if (w.director.night) return;
  const loot = LOOT.breakable;
  if (w.rng.chance(loot.gold)) dropGold(w, x, z, w.rng.range(loot.goldMin, loot.goldMax));
  if (w.rng.chance(loot.globe)) dropGlobe(w, x, z);
}

/** Breaks everything in a wedge of half angle `half`; PI = full circle. */
export function breakInWedge(w: World, x: number, z: number, yaw: number, r: number, half: number): void {
  const b = w.breakables;
  for (let i = 0; i < b.count; i++) {
    if (!b.alive[i]) continue;
    const dx = b.x[i]! - x;
    const dz = b.z[i]! - z;
    const d = Math.sqrt(dx * dx + dz * dz);
    if (d > r + REACH || !insideWedge(dx, dz, d, yaw, half, REACH)) continue;
    breakOne(w, i, d > 1e-4 ? dx / d : 0, d > 1e-4 ? dz / d : 1);
  }
}

export function breakInHazard(w: World, hazard: number): void {
  const b = w.breakables;
  for (let i = 0; i < b.count; i++) {
    if (!b.alive[i] || !pointInHazard(w, hazard, b.x[i]!, b.z[i]!, REACH)) continue;
    const dx = b.x[i]! - w.hazards.x[hazard]!;
    const dz = b.z[i]! - w.hazards.z[hazard]!;
    const d = Math.sqrt(dx * dx + dz * dz);
    breakOne(w, i, d > 1e-4 ? dx / d : 0, d > 1e-4 ? dz / d : 1);
  }
}

/** Breaks everything a body of radius r touches on its way from a to b. */
export function breakAlong(w: World, ax: number, az: number, bx: number, bz: number, r: number): void {
  const b = w.breakables;
  const vx = bx - ax;
  const vz = bz - az;
  const length2 = vx * vx + vz * vz;
  const reach = r + REACH;
  for (let i = 0; i < b.count; i++) {
    if (!b.alive[i]) continue;
    const ox = b.x[i]! - ax;
    const oz = b.z[i]! - az;
    const t = length2 > 0 ? clamp01((ox * vx + oz * vz) / length2) : 0;
    const dx = ox - vx * t;
    const dz = oz - vz * t;
    if (dx * dx + dz * dz > reach * reach) continue;
    const length = Math.sqrt(length2);
    breakOne(w, i, length > 0 ? vx / length : 0, length > 0 ? vz / length : 1);
  }
}

export function stepBreakables(w: World, dt: number): void {
  const b = w.breakables;
  for (let i = 0; i < b.count; i++) if (!b.alive[i]) b.brokenT[i] = b.brokenT[i]! + dt;
  syncBreakables(w);
}
