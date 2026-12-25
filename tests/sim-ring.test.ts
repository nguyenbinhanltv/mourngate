import { describe, expect, it } from 'vitest';
import { FIXED_DT } from '@/game/core/constants';
import { Ev } from '@/game/core/events';
import { DamageType, EnemyType, HazardKind, Status, Tier } from '@/game/core/ids';
import { applyStatus, damageEnemy } from '@/game/sim/combat';
import { placeHero } from '@/game/sim/hero';
import { AI, ELITE_RING, ENEMIES } from '@/game/sim/tuning';
import { ATTACK_SLOTS, type World } from '@/game/sim/world';
import { arena, dummy, input, only, run, seconds, type Logged } from './sim-arena';

/** The ring that elites raise around their own feet when a hero will not leave their side. */

const { Votary, Hauler, Oathbound } = EnemyType;
const isRing = (e: Logged): boolean => e.b === HazardKind.RingRed;
const ringsIn = (w: World): number[] => [...w.hazards.active.keys()].filter((h) => w.hazards.active[h] && w.hazards.kind[h] === HazardKind.RingRed);

/** An enemy next to the hero that knows nothing but its ring: other blows would hide what is measured. */
function beside(type: number, tier: number): { w: World; i: number } {
  const w = arena({ ai: true });
  const i = dummy(w, 0, 1.8, { type, tier });
  ENEMIES[type]!.attacks.forEach((a, k) => { if (a.id !== 'ring') w.enemies.attackCds[i * ATTACK_SLOTS + k] = 1e6; });
  return { w, i };
}
/** The hero stays at the enemy's side, also when it walks away. `each` returns true to stop. */
function cling(w: World, i: number, time: number, each?: () => boolean): Logged[] {
  const log: Logged[] = [];
  const e = w.enemies;
  for (let k = 1; k <= seconds(time); k++) {
    const dx = e.x[i]! - w.hero.x;
    const dz = e.z[i]! - w.hero.z;
    const near = Math.hypot(dx, dz) < 1.8;
    log.push(...run(w, input(near ? { stand: true } : { moveX: dx, moveZ: dz }), 1).map((ev) => ({ ...ev, step: k })));
    if (each?.()) break;
  }
  return log;
}
function called(): { w: World; i: number } {
  const { w, i } = beside(Oathbound, Tier.Elite);
  cling(w, i, 8, () => ringsIn(w).length > 0);
  expect(ringsIn(w)).toHaveLength(1);
  return { w, i };
}

it.each([['votary', Votary], ['hauler', Hauler], ['oathbound', Oathbound]])('%s: warns 0.75 s around its own feet, then hurts and shoves whoever is inside', (_, type) => {
  const { w, i } = beside(type, Tier.Elite);
  let off = 0;
  let pushed = 0;
  const log = cling(w, i, 8, () => {
    for (const h of ringsIn(w)) off = Math.max(off, Math.hypot(w.hazards.x[h]! - w.enemies.x[i]!, w.hazards.z[h]! - w.enemies.z[i]!));
    pushed = Math.max(pushed, Math.hypot(w.hero.kx, w.hero.kz));
    return w.hero.hp < w.stats.maxHp;
  });
  const born = only(log, Ev.HazardSpawn).find(isRing)!;
  const burst = only(log, Ev.HazardFire).find(isRing)!;
  expect((burst.step - born.step) * FIXED_DT).toBeCloseTo(0.75, 1);
  expect(born.step * FIXED_DT).toBeGreaterThanOrEqual(ELITE_RING.p.patience);
  expect(off).toBeLessThan(0.05);
  expect(only(log, Ev.HeroHit).map((e) => e.step)).toEqual([burst.step]);
  expect(pushed).toBeGreaterThan(4);
});

it('is not known to lesser enemies', () => {
  for (const tier of [Tier.Normal, Tier.Champion]) {
    const { w, i } = beside(Hauler, tier);
    expect(only(cling(w, i, 8), Ev.HazardSpawn)).toHaveLength(0);
  }
});

it('answers only a hero who stays: one who comes and goes sees none', () => {
  const { w, i } = beside(Hauler, Tier.Elite);
  for (let k = 0; k < 6; k++) {
    placeHero(w, w.enemies.x[i]!, w.enemies.z[i]! - 1.8, 0);
    expect(only(cling(w, i, ELITE_RING.p.patience - 0.1), Ev.HazardSpawn)).toHaveLength(0);
    placeHero(w, w.enemies.x[i]!, w.enemies.z[i]! - 8, 0);
    run(w, input({ stand: true }), 2);
  }
});

it('is no habit: at most once in its cooldown', () => {
  const { w, i } = beside(Oathbound, Tier.Elite);
  w.debug.god = true;
  const rings = only(cling(w, i, 30), Ev.HazardSpawn).map((e) => e.step * FIXED_DT);
  expect(rings.length).toBeGreaterThan(1);
  for (let k = 1; k < rings.length; k++) expect(rings[k]! - rings[k - 1]!).toBeGreaterThan(ELITE_RING.cooldown * (1 - AI.cooldownSpread));
});

describe('a ring that is called', () => {
  it('can be left on foot, a quarter of a second late', () => {
    const { w, i } = called();
    cling(w, i, 0.25);
    const { x, z } = w.hero;
    const flee = input({ moveX: x - w.enemies.x[i]!, moveZ: z - w.enemies.z[i]! });
    const log = run(w, flee, seconds(0.7));
    expect(only(log, Ev.HazardFire).filter(isRing)).toHaveLength(1);
    expect(only(log, Ev.HeroHit)).toHaveLength(0);
  });

  it('ends with the elite, and when a stun breaks it', () => {
    const dead = called();
    damageEnemy(dead.w, dead.i, 1e7, DamageType.Physical, 0, 0, 0, 0);
    const broken = called();
    applyStatus(broken.w, broken.i, Status.Stun, 2, 0);
    for (const { w } of [dead, broken]) {
      expect(ringsIn(w)).toHaveLength(0);
      expect(only(run(w, input({ stand: true }), seconds(0.8)), Ev.HeroHit)).toHaveLength(0);
    }
  });
});
