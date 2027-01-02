import { CAP } from '../core/constants';
import { Slot } from '../core/ids';
import { angleDelta, clamp, yawOf } from '../core/math';
import { areaScale, fanOf, shardsOf } from './combat';
import { insideWedge } from './hazards';
import { lineOfSight, queryEnemies } from './nav';
import { sightTo } from './sight';
import { HELP, type SkillDef } from './tuning';
import type { World } from './world';

/** What the player has asked to be made easier. Neutral in a new world. The game fills it in from the settings, which the rules do not know. */
export interface Help {
  /** Share of every blow that reaches the hero. */
  damage: number;
  /** A potion drinks itself when his life runs low. */
  potions: boolean;
  /** A blow or a shot that would meet nobody turns to the foe nearest to the aim. */
  aim: boolean;
}
export const createHelp = (): Help => ({ damage: 1, potions: false, aim: false });

const DEG = Math.PI / 180;
const near = new Int16Array(CAP.enemies);

/**
 * Whom a blow or a shot towards (x, z) leans to: the foe in reach and in sight who stands nearest to that line. -1 when
 * it meets somebody the player sees as it is, because then he has aimed, or when nobody stands near enough. `step`:
 * metres that the hero still goes forward before the blow falls.
 */
export function leanTo(w: World, def: SkillDef, x: number, z: number, step: number): number {
  const h = w.hero;
  const e = w.enemies;
  const ax = x - h.x;
  const az = z - h.z;
  const a = Math.hypot(ax, az);
  const yaw = a > 0.05 ? yawOf(ax, az) : h.yaw;
  const sx = Math.sin(yaw) * step;
  const sz = Math.cos(yaw) * step;
  const basic = def.slot === Slot.Basic;
  const shot = def.shape === 'shot';
  const last = basic && h.combo === def.steps.length - 1;
  const half = (((last && def.p.lastArc) || def.arcDeg) / 2) * DEG;
  const reach = ((last && def.p.lastRange) || def.range) * (basic || shot ? 1 : areaScale(w));
  // A star bursts just behind the cursor.
  const flies = basic || !shot ? reach : clamp(a + def.p.past!, def.p.nearest!, reach) + def.p.burstRadius!;
  const shots = basic && shot ? shardsOf(w, def, last) : 1;
  let least = shot ? HELP.lean.shot * DEG : half + HELP.lean.arc * DEG;
  let best = -1;
  const n = queryEnemies(w, h.x, h.z, Math.max(reach, flies) + step, near);
  for (let k = 0; k < n; k++) {
    const i = near[k]!;
    const r = e.radius[i]!;
    const dx = e.x[i]! - h.x;
    const dz = e.z[i]! - h.z;
    const d = Math.hypot(dx, dz);
    // Nobody aims at a foe he cannot see.
    if (d >= sightTo(dx, dz, w.view) || !lineOfSight(w.nav, h.x, h.z, e.x[i]!, e.z[i]!)) continue;
    const turn = angleDelta(yaw, yawOf(dx, dz));
    const then = Math.hypot(dx - sx, dz - sz);
    if (then <= flies + r && (shot ? flownThrough(turn, d, r + def.radius, shots, shots > 1 ? fanOf(w, def) : 0) : insideWedge(dx - sx, dz - sz, then, yaw, half, r))) return -1;
    if (Math.abs(turn) >= least || d > reach + r) continue;
    least = Math.abs(turn);
    best = i;
  }
  return best;
}

/** One of `shots` that fly `fan` radians apart passes within `wide` metres of somebody `d` metres away, `turn` radians beside the middle one. */
function flownThrough(turn: number, d: number, wide: number, shots: number, fan: number): boolean {
  const side = (shots - 1) / 2;
  const off = Math.abs(turn - (fan > 0 ? clamp(Math.round(turn / fan), -side, side) * fan : 0));
  return d <= wide || (off < Math.PI / 2 && Math.sin(off) * d <= wide);
}
