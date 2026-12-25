import { Anim, DamageType, EnemyState, EnemyType, HazardKind, HazardShape, Tier } from '../../core/ids';
import { dist2 } from '../../core/math';
import { findSpot } from '../director';
import { blameFor, blowDamage, enter, playOnce, spawnEnemy } from '../enemies';
import { hazardSpec, spawnHazard } from '../hazards';
import { castCircle, type Vec2 } from '../nav';
import { ENEMIES, type BossAi, type EnemyAttack } from '../tuning';
import type { World } from '../world';

/** What the scripts of the great enemies share. */

const at: Vec2 = { x: 0, z: 0 };

export const heroDistance = (w: World, i: number): number => Math.sqrt(dist2(w.enemies.x[i]!, w.enemies.z[i]!, w.hero.x, w.hero.z));

/** The mark of an attack at his feet, turned as he is, with the damage and the wind-up of that attack. */
export function warning(w: World, i: number, atk: EnemyAttack, shape: number, r: number): ReturnType<typeof hazardSpec> {
  const s = hazardSpec(atk.hazard, shape, 1, w.enemies.x[i]!, w.enemies.z[i]!, r);
  s.yaw = w.enemies.yaw[i]!;
  s.windup = atk.windup;
  s.damage = blowDamage(w, i, atk.damage);
  s.owner = i;
  s.by = blameFor(w, i);
  s.weight = atk.weight === 'boss' ? 3 : 2;
  return s;
}

/** Free run ahead: to a wall, or to the edge of the arena. */
export function chargeLength(w: World, i: number, atk: EnemyAttack): number {
  const e = w.enemies;
  const f = w.director.boss;
  const ux = Math.sin(e.yaw[i]!);
  const uz = Math.cos(e.yaw[i]!);
  const ox = e.x[i]! - f.homeX;
  const oz = e.z[i]! - f.homeZ;
  const b = ox * ux + oz * uz;
  const most = f.arena - e.radius[i]!;
  const edge = -b + Math.sqrt(Math.max(0, b * b - (ox * ox + oz * oz - most * most)));
  return castCircle(w.nav, e.x[i]!, e.z[i]!, ux, uz, Math.min(atk.p.length!, Math.max(0, edge)), e.radius[i]!, true);
}

/** What he did to himself: helpless for a while, and a share of the stagger bar filled. */
export function holdSelf(w: World, i: number, seconds: number, stagger: number): void {
  const e = w.enemies;
  e.stagger[i] = Math.min(1, e.stagger[i]! + stagger);
  e.stun[i] = Math.max(e.stun[i]!, seconds);
  enter(e, i, EnemyState.Stun, seconds);
  playOnce(e, i, Anim.Stun);
}

/** Ground that burns for a while after a blow, `by` = who is to blame for it. */
export function burnGround(w: World, i: number, x: number, z: number, r: number, fire: Readonly<{ windup: number; seconds: number; tick: number; dps: number }>, by: number): void {
  const s = hazardSpec(HazardKind.FirePatch, HazardShape.Circle, 1, x, z, r);
  s.windup = fire.windup;
  s.dur = fire.seconds;
  s.tickEvery = fire.tick;
  s.damage = blowDamage(w, i, fire.dps * fire.tick);
  s.dtype = DamageType.Fire;
  s.owner = i;
  s.by = by;
  s.keep = true;
  spawnHazard(w, s);
}

export function escort(w: World, ai: BossAi, husks: number, votaries: number): void {
  for (let n = 0; n < husks + votaries; n++) {
    const type = n < husks ? EnemyType.Husk : EnemyType.Votary;
    if (escortSpot(w, ai, ENEMIES[type]!.radius)) spawnEnemy(w, type, at.x, at.z, Tier.Normal, 0, -1, true);
  }
}

/** Free ground near the hero, inside the arena and not under the body of the boss, into `at`. */
function escortSpot(w: World, ai: BossAi, r: number): boolean {
  const h = w.hero;
  const f = w.director.boss;
  const body = w.enemies.radius[w.boss]! + r;
  for (let tries = 0; tries < ESCORT_TRIES; tries++) {
    if (!findSpot(w, h.x, h.z, ai.escortFrom, ai.escortTo, r, at)) return false;
    if (dist2(at.x, at.z, f.homeX, f.homeZ) <= f.arena * f.arena && dist2(at.x, at.z, w.enemies.x[w.boss]!, w.enemies.z[w.boss]!) > body * body) return true;
  }
  return false;
}
const ESCORT_TRIES = 6;
