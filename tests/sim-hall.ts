import { expect } from 'vitest';
import { Ev } from '@/game/core/events';
import { DamageType, EnemyState, EnemyType, HazardShape, HeroState, Life, Slot } from '@/game/core/ids';
import { BossMode } from '@/game/sim/boss';
import { damageEnemy } from '@/game/sim/combat';
import { createWorld } from '@/game/sim/create';
import { createDirector } from '@/game/sim/director';
import { pointInHazard } from '@/game/sim/hazards';
import { walkLine } from '@/game/sim/nav';
import { BOSS, ENEMIES, HERO } from '@/game/sim/tuning';
import { createInput, type HeroInput, type World } from '@/game/sim/world';
import { buildArena } from '@/game/systems/levels/arena';
import { createStats } from '@/game/systems/stats';
import { input, only, run, seconds } from './sim-arena';

/** Fights with a great enemy in the arena of the Trial, and players to put into them. Shared by the sim tests. */

export const heroDistance = (w: World, i: number): number => Math.hypot(w.enemies.x[i]! - w.hero.x, w.enemies.z[i]! - w.hero.z);
export const living = (w: World): number[] => [...w.enemies.life.keys()].filter((i) => w.enemies.life[i] === Life.Alive);
export const slay = (w: World, i: number): void => void damageEnemy(w, i, 1e7, DamageType.Physical, 0, 0, 0, 0);

/** The first round of the Trial is about to begin; `type` puts another great enemy into its arena than the round would. */
export const hall = (seed = 1, type?: number): World => {
  const w = createWorld(buildArena('boss', { boss: true }), createStats(), seed);
  if (type !== undefined) w.level.boss!.type = type;
  w.director = createDirector(w.level, 'bossrush');
  return w;
};
/** Skips the intro and puts the boss right before `phase`. */
export function fight(phase: number, seed = 1, type?: number): World {
  const w = hall(seed, type);
  w.debug.god = true;
  while (w.boss < 0 || w.director.boss.mode !== BossMode.Fight) run(w, createInput(), 1);
  enterPhase(w, phase);
  return w;
}
function enterPhase(w: World, phase: number): void {
  if (phase === 0) return;
  const e = w.enemies;
  e.phase[w.boss] = phase - 1;
  holdLife(w, phase);
  while (e.phase[w.boss] !== phase || w.director.boss.mode !== BossMode.Fight) run(w, createInput(), 1);
}
/** Keeps the boss in a phase however long it takes. */
export const holdLife = (w: World, phase: number): void => void (w.enemies.hp[w.boss] = w.enemies.maxHp[w.boss]! * (BOSS.phases[phase]! - 0.01));
export const clearAdds = (w: World): void => living(w).forEach((i) => i !== w.boss && slay(w, i));

const MARGIN = 0.4;
/** Seconds until (x, z) is hit by something already announced, Infinity when never. */
function hitIn(w: World, x: number, z: number): number {
  const h = w.hazards;
  let soon = Infinity;
  for (let i = 0; i < h.cap; i++) {
    if (!h.active[i] || h.team[i] !== 1) continue;
    const left = Math.max(0, h.windup[i]! - h.t[i]!);
    if (h.shape[i] !== HazardShape.Ring) {
      if (pointInHazard(w, i, x, z, MARGIN)) soon = Math.min(soon, left);
      continue;
    }
    // A wave hits everything ahead of it except behind its opening.
    const d = Math.hypot(x - h.x[i]!, z - h.z[i]!);
    if (d < h.r2[i]! - MARGIN) continue;
    const turn = Math.atan2(x - h.x[i]!, z - h.z[i]!) - h.yaw[i]!;
    const off = Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn)));
    if (off < h.gap[i]! && d * Math.sin(Math.min(h.gap[i]! - off, 1.5)) > MARGIN) continue;
    soon = Math.min(soon, left + Math.max(0, d - h.r[i]! - MARGIN) / Math.max(1, h.grow[i]!));
  }
  return soon;
}

/** True when something already announced goes off on the way just as the hero passes. */
function crossesBlow(w: World, ux: number, uz: number, r: number): boolean {
  for (let s = 0.6; s < r; s += 0.6) {
    if (Math.abs(hitIn(w, w.hero.x + ux * s, w.hero.z + uz * s) - s / HERO.moveSpeed) < 0.12) return true;
  }
  return false;
}

/** Plays like a careful beginner: walks out of warnings and away from bodies, evades late or when surrounded. Never strikes. */
export function dodge(w: World, inp: HeroInput): void {
  // Thinks fifteen times a second and keeps walking in between.
  if (w.tick % 4 !== 0) {
    inp.pressed = 0;
    return;
  }
  const h = w.hero;
  const e = w.enemies;
  const all = living(w);
  const others = all.filter((i) => i !== w.boss);
  const pinned = others.filter((i) => heroDistance(w, i) < 1.7).length >= 3;
  const { x: homeX, z: homeZ } = w.level.boss!;
  let best = Infinity;
  for (let k = -1; k < 20; k++) {
    const ux = k < 0 ? 0 : Math.sin((k * Math.PI) / 10);
    const uz = k < 0 ? 0 : Math.cos((k * Math.PI) / 10);
    for (const r of k < 0 ? [0] : pinned ? [HERO.evadeDistance, 1.8, 0.8] : [0.8, 1.8, 3.2, 5.5]) {
      const x = h.x + ux * r;
      const z = h.z + uz * r;
      let cost = r * 0.15 + Math.max(0, Math.hypot(x - homeX, z - homeZ) - 9) ** 2 * 0.7;
      for (const i of all) {
        const safe = i === w.boss ? 3.6 : e.type[i] === EnemyType.Husk ? 3.4 : 2;
        const ex = e.x[i]! - h.x;
        const ez = e.z[i]! - h.z;
        // Passing close on the way counts too.
        const t = pinned ? 0 : Math.min(r, Math.max(0, ex * ux + ez * uz));
        const d = Math.min(Math.hypot(ux * r - ex, uz * r - ez), Math.hypot(ux * t - ex, uz * t - ez) + 0.6);
        if (d < safe) cost += (safe - d) ** 2 * 1.6;
      }
      if (cost >= best) continue;
      const danger = hitIn(w, x, z);
      if (danger < Infinity) cost += 60 - Math.min(danger, 2) * 10 + (danger < r / HERO.moveSpeed ? 20 : 0);
      if (cost < best && crossesBlow(w, ux, uz, r)) cost += 40;
      if (cost >= best || (r > 0 && !walkLine(w.nav, h.x, h.z, x, z, h.radius - 0.02))) continue;
      best = cost;
      inp.moveX = ux;
      inp.moveZ = uz;
    }
  }
  inp.aimX = h.x + inp.moveX * 3;
  inp.aimZ = h.z + inp.moveZ * 3;
  let blow = hitIn(w, h.x, h.z);
  for (const i of others) {
    const atk = ENEMIES[e.type[i]!]!.attacks[e.attack[i]!]!;
    if (e.state[i] === EnemyState.Windup && atk.hazard < 0 && heroDistance(w, i) < atk.radius) blow = Math.min(blow, e.stateDur[i]! - e.stateT[i]!);
  }
  inp.pressed = blow < 0.12 || pinned ? 1 << Slot.Evade : 0;
}

/** Runs round him at `r` metres, always the same way. The ring shifts towards the middle where it would touch the walls. */
export function circle(w: World, inp: HeroInput, r: number): void {
  const h = w.hero;
  const { x: homeX, z: homeZ } = w.level.boss!;
  const [bx, bz] = [w.enemies.x[w.boss]! - homeX, w.enemies.z[w.boss]! - homeZ];
  const share = Math.min(1, Math.max(0, 9.5 - r) / Math.max(1e-3, Math.hypot(bx, bz)));
  const dx = h.x - homeX - bx * share;
  const dz = h.z - homeZ - bz * share;
  const d = Math.hypot(dx, dz);
  const out = Math.max(-1, Math.min(1, r - d));
  const length = Math.hypot(1, out);
  inp.moveX = (dz + dx * out) / d / length;
  inp.moveZ = (dz * out - dx) / d / length;
}

// ---------------------------------------------------------------------------------------------------------- ways out

/** Time a player needs to see a warning and start to walk. */
const REACTION = 0.25;
type Escape = 'walk' | 'evade';
/** Seconds into the wind-up at which the mark shows, and seconds from the strike until the last blow has fallen. */
interface Span { shown?: number; lasts?: number }
/** Hits taken by a hero who watches the attack that just began for a moment and then leaves in one direction, or stays (null). */
function hitsWhen(w: World, i: number, direction: number | null, by: Escape, { shown = 0, lasts }: Span): number {
  const { windup, active } = ENEMIES[w.enemies.type[i]!]!.attacks[w.enemies.attack[i]!]!;
  const inp = input({ stand: true });
  const log = run(w, inp, seconds(shown + REACTION));
  if (direction !== null) {
    inp.moveX = Math.sin(direction);
    inp.moveZ = Math.cos(direction);
    if (by === 'evade') inp.pressed = 1 << Slot.Evade;
  }
  log.push(...run(w, inp, seconds(windup - shown - REACTION + (lasts ?? active)) + 6));
  return only(log, Ev.HeroHit).length;
}
/** `begin` sets the scene anew and starts the attack. Standing must hurt, and one of sixteen straight ways out must not. */
export function expectWayOut(w: World, begin: () => number, by: Escape, what: string, span: Span = {}): void {
  // Blows are counted, not felt.
  w.debug.god = false;
  w.stats.maxHp = w.hero.hp = 1e9;
  expect(hitsWhen(w, begin(), null, by, span), `${what}: standing`).toBeGreaterThan(0);
  let least = Infinity;
  for (let k = 0; k < 16 && least > 0; k++) least = Math.min(least, hitsWhen(w, begin(), (k * Math.PI) / 8, by, span));
  expect(least, `${what}: ${by}`).toBe(0);
}
export function clearField(w: World): void {
  w.hazards.active.fill(0);
  w.hazards.used = 0;
  Object.assign(w.hero, { kx: 0, kz: 0, vx: 0, vz: 0, iframes: 0, state: HeroState.Idle });
  w.hero.charges[Slot.Evade] = w.stats.evadeCharges;
}
