import { describe, expect, it } from 'vitest';
import { Ev, HitFlag } from '@/game/core/events';
import { ClassId, DamageType, EnemyState, HeroState, Life, Slot, Status, Tier } from '@/game/core/ids';
import { damageHero, nailReady } from '@/game/sim/combat';
import { NAIL, SKILLS } from '@/game/sim/tuning';
import type { World } from '@/game/sim/world';
import { arena, bit, dummy, hold, input, only, press, run, seconds } from './sim-arena';

/** The Last Nail: the basic attack ends an elite who is nearly dead, or open and badly hurt. */

const CLASSES = [ClassId.Penitent, ClassId.Rimebinder];
const LIFE = 100000;
/** An elite two metres before the hero with this share of his life left. */
function foe(w: World, share: number, o: { open?: boolean; tier?: number; x?: number; z?: number } = {}): number {
  const i = dummy(w, o.x ?? 0, o.z ?? 2, { tier: o.tier ?? Tier.Elite, hp: LIFE });
  w.enemies.hp[i] = LIFE * share;
  w.enemies.state[i] = EnemyState.Idle;
  if (o.open) w.enemies.status[i] = w.enemies.status[i]! | Status.Staggered;
  return i;
}
const nails = (log: ReturnType<typeof run>): number => only(log, Ev.SkillCast, Slot.Basic).filter((e) => e.b === NAIL.step).length;
/** One press of the basic attack at the place two metres ahead. */
const strike = (w: World, steps = seconds(0.7)): ReturnType<typeof run> => run(w, press(Slot.Basic, { aimX: 0, aimZ: 2, stand: true }), steps);

describe('who is ready for it', () => {
  it('an elite below a tenth of his life, or below the higher mark while he is staggered', () => {
    const w = arena();
    expect(nailReady(w, foe(w, NAIL.below - 0.01))).toBe(true);
    expect(nailReady(w, foe(w, NAIL.below + 0.01))).toBe(false);
    expect(nailReady(w, foe(w, NAIL.belowOpen - 0.01, { open: true }))).toBe(true);
    expect(nailReady(w, foe(w, NAIL.belowOpen + 0.01, { open: true }))).toBe(false);
  });

  it('nobody of the ranks, and no great enemy', () => {
    const w = arena();
    for (const tier of [Tier.Normal, Tier.Champion, Tier.Boss]) expect(nailReady(w, foe(w, 0.01, { tier })), String(tier)).toBe(false);
  });
});

describe.each(CLASSES)('the blow of class %i', (classId) => {
  it('ends him, whatever is left, and counts as a kill of the basic attack', () => {
    const w = arena({ classId });
    const i = foe(w, NAIL.belowOpen - 0.02, { open: true });
    w.enemies.shield[i] = 5000;
    const log = strike(w);
    expect(nails(log)).toBe(1);
    expect(w.enemies.life[i]).not.toBe(Life.Alive);
    expect(only(log, Ev.EnemyDeath, i)).toHaveLength(1);
    expect(w.run.eliteKills).toBe(1);
    expect(only(log, Ev.EnemyHit, i)[0]!.flags & HitFlag.Heavy).toBeTruthy();
  });

  it('takes about six tenths of a second', () => {
    const { windup, active, recover } = SKILLS[classId]![Slot.Basic]!.nail!;
    expect(windup + active + recover).toBeCloseTo(0.6, 5);
  });

  it('gives life and resource back, but only when he was still there', () => {
    const w = arena({ classId, stats: { maxHp: 1000 } });
    w.hero.hp = 500;
    w.hero.resource = 0;
    foe(w, 0.05);
    strike(w);
    expect(w.hero.hp).toBeCloseTo(500 + 1000 * NAIL.heal, 3);
    expect(w.hero.resource).toBeCloseTo(SKILLS[classId]![Slot.Basic]!.gain * NAIL.gain, 3);

    const gone = arena({ classId, stats: { maxHp: 1000 } });
    gone.hero.hp = 500;
    const i = foe(gone, 0.05);
    strike(gone, 3);
    gone.enemies.life[i] = Life.Dying;
    run(gone, input(), seconds(0.7));
    expect(gone.hero.hp).toBe(500);
  });

  it('keeps the hero out of reach until it has landed, and not much longer', () => {
    const w = arena({ classId });
    foe(w, 0.05);
    const inp = press(Slot.Basic, { aimX: 0, aimZ: 2, stand: true });
    run(w, inp, seconds(0.3));
    expect(damageHero(w, 50, -1, HitFlag.Heavy, DamageType.Physical)).toBe(-1);
    run(w, inp, seconds(0.35));
    expect(damageHero(w, 5, -1, 0, DamageType.Physical)).toBeGreaterThan(0);
  });

  it('leaves everybody else with a plain hit', () => {
    const w = arena({ classId });
    foe(w, 0.05);
    const beside = dummy(w, 1.2, 2);
    const far = dummy(w, 0, 2 + NAIL.radius + 2);
    strike(w);
    const lost = (i: number): number => w.enemies.maxHp[i]! - w.enemies.hp[i]!;
    expect(lost(beside)).toBeCloseTo(20 * SKILLS[classId]![Slot.Basic]!.nail!.coef, 3);
    expect(lost(far)).toBe(0);
  });

  it('does not come for one who is not ready, out of reach or behind the hero', () => {
    for (const place of [{ share: 0.5 }, { share: 0.05, z: 18 }, { share: 0.05, z: -2 }]) {
      const w = arena({ classId });
      foe(w, place.share, { z: place.z });
      expect(nails(strike(w)), JSON.stringify(place)).toBe(0);
    }
  });

  it('respects the clicked victim, and comes by itself while the button is held', () => {
    const w = arena({ classId });
    const clicked = dummy(w, 0.6, 2);
    foe(w, 0.05, { x: -0.8 });
    expect(nails(run(w, hold({ aimX: 0.6, aimZ: 2, hoverEnemy: clicked }), seconds(0.9)))).toBe(0);

    const v = arena({ classId });
    const i = foe(v, 0.101);
    const log = run(v, hold({ aimX: 0, aimZ: 2, hoverEnemy: i }), seconds(8), () => void (v.enemies.hp[i] = Math.min(v.enemies.hp[i]!, v.time > 1 ? LIFE * 0.09 : LIFE)));
    expect(nails(log)).toBe(1);
    expect(v.enemies.life[i]).not.toBe(Life.Alive);
  });

  it('leaves the combo where it was', () => {
    const w = arena({ classId });
    dummy(w, 0, 2);
    run(w, press(Slot.Basic, { aimX: 0, aimZ: 2, stand: true }), seconds(0.55));
    expect(w.hero.combo).toBe(1);
    foe(w, 0.05);
    strike(w, seconds(0.62));
    expect(w.hero.combo).toBe(1);
    expect(w.hero.nail).toBe(-1);
  });
});

it('a dash cuts the wind-up, and nobody is ended', () => {
  const w = arena();
  const i = foe(w, 0.05);
  const inp = press(Slot.Basic, { aimX: 0, aimZ: 2, stand: true });
  run(w, inp, 4);
  inp.pressed = bit(Slot.Evade);
  run(w, inp, 2);
  expect(w.hero.state).toBe(HeroState.Evade);
  expect(w.hero.nail).toBe(-1);
  run(w, inp, seconds(0.6));
  expect(w.enemies.life[i]).toBe(Life.Alive);
});
