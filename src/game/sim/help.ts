import { CAP } from '../core/constants';
import { Slot } from '../core/ids';
import { angleDelta, yawOf } from '../core/math';
import { SkillMod } from '../systems/skill-tree';
import { areaScale, fanOf, hasMod, shardsOf, starFlight } from './combat';
import { insideWedge } from './hazards';
import { lineOfSight, queryEnemies } from './nav';
import { sightTo } from './sight';
import { HELP, MODS, type SkillDef } from './tuning';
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

/** What a cast sends out straight ahead: how many, radians from the aim to the first and between two, how far, how wide to each side, and the circle in which each ends. */
const sent = { count: 0, from: 0, fan: 0, far: 0, half: 0, burst: 0 };

/** Fills `sent` for a cast that aims `a` metres away. `last`: the last blow of the basic combo. */
function sendOut(w: World, def: SkillDef, last: boolean, a: number): void {
  const s = sent;
  s.count = 0;
  s.from = s.fan = s.burst = 0;
  s.far = def.range;
  s.half = def.radius;
  if (def.shape === 'shot' && def.slot === Slot.Basic) {
    s.count = shardsOf(w, def, last);
    s.fan = fanOf(w, def);
    s.from = (-(s.count - 1) / 2) * s.fan;
  } else if (def.shape === 'shot') {
    s.count = hasMod(w, Slot.Core, SkillMod.twinStar) ? 2 : 1;
    s.fan = MODS.twinStar.spreadDeg * DEG;
    s.far = starFlight(def, a);
    s.half = def.radius * areaScale(w);
    s.burst = def.p.burstRadius! * areaScale(w);
  } else if (last && hasMod(w, Slot.Basic, SkillMod.thirdHitWave)) {
    s.count = 1;
    s.far = MODS.thirdHitWave.length;
    s.half = MODS.thirdHitWave.halfWidth;
  }
}

/** Something of `sent` meets a body of radius `r` that stands `d` metres away, `turn` radians beside the aim. */
function sentMeets(turn: number, d: number, r: number): boolean {
  const s = sent;
  for (let k = 0; k < s.count; k++) {
    const off = turn - s.from - k * s.fan;
    const ahead = Math.cos(off) * d;
    const side = Math.sin(off) * d;
    if (d <= s.half + r || (ahead > 0 && ahead <= s.far + r && Math.abs(side) <= s.half + r)) return true;
    if (s.burst > 0 && Math.hypot(ahead - s.far, side) <= s.burst + r) return true;
  }
  return false;
}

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
  const arc = def.shape === 'arc';
  const basic = def.slot === Slot.Basic;
  const last = basic && h.combo === def.steps.length - 1;
  const half = (((last && def.p.lastArc) || def.arcDeg) / 2) * DEG;
  const reach = ((last && def.p.lastRange) || def.range) * (arc && !basic ? areaScale(w) : 1);
  sendOut(w, def, last, a);
  // The last blow of a combo sweeps wider, but the hero turns no farther for it than for the others.
  let least = (arc ? def.arcDeg / 2 + HELP.lean.arc : HELP.lean.shot) * DEG;
  let best = -1;
  const n = queryEnemies(w, h.x, h.z, Math.max(reach, sent.count > 0 ? sent.far + Math.max(sent.half, sent.burst) : 0) + step, near);
  for (let k = 0; k < n; k++) {
    const i = near[k]!;
    const r = e.radius[i]!;
    const dx = e.x[i]! - h.x;
    const dz = e.z[i]! - h.z;
    const d = Math.hypot(dx, dz);
    const turn = Math.abs(angleDelta(yaw, yawOf(dx, dz)));
    const then = Math.hypot(dx - sx, dz - sz);
    const met = (arc && then <= reach + r && insideWedge(dx - sx, dz - sz, then, yaw, half, r)) || sentMeets(angleDelta(yaw, yawOf(dx - sx, dz - sz)), then, r);
    if (!met && (turn >= least || d > reach + r)) continue;
    // Nobody aims at a foe he cannot see.
    if (d >= sightTo(dx, dz, w.view) || !lineOfSight(w.nav, h.x, h.z, e.x[i]!, e.z[i]!)) continue;
    if (met) return -1;
    least = turn;
    best = i;
  }
  return best;
}

/** An urn, a crate or a barrel under the cursor that the blow reaches is what the player aims at, and not the foe beside it. */
export function aimsAtBreakable(w: World, def: SkillDef, x: number, z: number, step: number): boolean {
  const { breakables: b, hero: h } = w;
  if (Math.hypot(x - h.x, z - h.z) > def.range + step) return false;
  for (let i = 0; i < b.count; i++) if (b.alive[i] && Math.hypot(b.x[i]! - x, b.z[i]! - z) <= HELP.lean.breakable) return true;
  return false;
}
