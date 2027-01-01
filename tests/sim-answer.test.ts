import { describe, expect, it } from 'vitest';
import { FIXED_DT } from '@/game/core/constants';
import { Ev, HitFlag } from '@/game/core/events';
import { ClassId, HeroState, Life, Slot, Tier } from '@/game/core/ids';
import { damageHero } from '@/game/sim/combat';
import { requestSkill, respawnHero } from '@/game/sim/hero';
import { ANSWER, HERO, NAIL } from '@/game/sim/tuning';
import type { World } from '@/game/sim/world';
import { SetId } from '@/game/systems/item-sets';
import { arena, dummy, input, only, press, run, seconds, type Logged } from './sim-arena';

/** The Answer: a blow that goes through an evade gives the next basic attack or core skill full force. */

const CLASSES = [ClassId.Penitent, ClassId.Rimebinder];
const LIFE = 1e6;
/** Nobody has luck here: what strikes with full force was given it. */
const unlucky = { critChance: 0, overpowerChance: 0, damageMin: 100, damageMax: 100 };

/** A hero in the middle of an evade to the side, with one sturdy enemy near where he ends. */
function evading(classId: number, stats: Record<string, unknown> = {}, tier: number = Tier.Normal): { w: World; foe: number } {
  const w = arena({ classId, stats: { ...unlucky, ...stats } });
  w.hero.resource = 1000;
  requestSkill(w, Slot.Evade);
  run(w, input({ aimX: 0, aimZ: 10 }), 2);
  expect(w.hero.state).toBe(HeroState.Evade);
  return { w, foe: dummy(w, 0, HERO.evadeDistance + 2, { hp: LIFE, tier }) };
}
/** Lets the evade end, then one press of a skill at the enemy. */
const strike = (w: World, slot: number, wait = 0): Logged[] => {
  run(w, input(), seconds(HERO.evadeTime) + seconds(wait));
  return run(w, press(slot, { aimX: 0, aimZ: HERO.evadeDistance + 2, stand: true }), seconds(1));
};
const forces = (log: Logged[], foe: number): boolean[] => only(log, Ev.EnemyHit, foe).filter((e) => !(e.flags & HitFlag.Dot)).map((e) => (e.flags & HitFlag.Overpower) !== 0);

describe.each(CLASSES)('class %i', (classId) => {
  it.each([Slot.Basic, Slot.Core])('strikes with full force after a blow went through, with everything that attack %i sends out, and once only', (slot) => {
    const { w, foe } = evading(classId);
    expect(damageHero(w, 50, -1, 0)).toBe(-1);
    expect(w.hero.answerT).toBe(ANSWER.seconds);
    const log = strike(w, slot);
    expect(only(log, Ev.Answer)).toMatchObject([{ a: slot, b: 1 }]);
    const first = forces(log, foe);
    expect(first.length).toBeGreaterThan(0);
    expect(first.every(Boolean)).toBe(true);
    expect(w.hero.answerT).toBe(0);
    w.hero.resource = 1000;
    const next = run(w, press(slot, { aimX: 0, aimZ: HERO.evadeDistance + 2, stand: true }), seconds(1));
    // The star of the first throw may still fly; what is thrown now has no more than anybody.
    expect(only(next, Ev.Answer)).toHaveLength(0);
    expect(forces(next, foe).at(-1)).toBe(false);
  });

  it('gives nothing for an evade that nothing went through', () => {
    const { w, foe } = evading(classId);
    const log = strike(w, Slot.Basic);
    expect(only(log, Ev.Answer)).toHaveLength(0);
    expect(forces(log, foe).some(Boolean)).toBe(false);
  });

  it('is lost when he waits too long', () => {
    const { w, foe } = evading(classId);
    damageHero(w, 50, -1, 0);
    const log = strike(w, Slot.Basic, ANSWER.seconds);
    expect(forces(log, foe).some(Boolean)).toBe(false);
  });

  it('leaves no time to wait, but enough to strike: an evade and the slowest wind-up fit twice', () => {
    expect(ANSWER.seconds).toBeGreaterThan(2 * (HERO.evadeTime + 0.3));
    expect(ANSWER.seconds).toBeLessThan(2);
  });
});

describe('what counts as a blow that went through', () => {
  it('one per evade, no damage over time, and nothing outside of an evade', () => {
    const { w } = evading(ClassId.Penitent);
    const before = w.events.count;
    damageHero(w, 5, -1, HitFlag.Dot);
    expect(w.hero.answerT).toBe(0);
    damageHero(w, 5, -1, 0);
    damageHero(w, 5, -1, 0);
    expect(w.events.count - before).toBe(1);
    run(w, input(), seconds(ANSWER.seconds + 0.2));
    w.hero.iframes = 1;
    expect(damageHero(w, 5, -1, 0)).toBe(-1);
    expect(w.hero.answerT).toBeLessThanOrEqual(0);
  });

  it('dies with him', () => {
    const { w } = evading(ClassId.Penitent);
    damageHero(w, 5, -1, 0);
    w.hero.iframes = 0;
    damageHero(w, 1e9, -1, 0);
    expect(w.hero.dead).toBe(1);
    run(w, input(), seconds(HERO.respawnTime) + 2);
    if (w.hero.dead) respawnHero(w);
    expect(w.hero.dead).toBe(0);
    expect(w.hero.answerT).toBe(0);
  });
});

describe('what it does to the strong', () => {
  it('fills the stagger bar of an elite faster', () => {
    const stagger = (through: boolean): number => {
      const { w, foe } = evading(ClassId.Penitent, {}, Tier.Elite);
      if (through) damageHero(w, 50, -1, 0);
      run(w, input(), seconds(HERO.evadeTime));
      const at = press(Slot.Basic, { aimX: 0, aimZ: HERO.evadeDistance + 2, stand: true });
      let most = 0;
      for (let t = 0; t < 0.6; t += FIXED_DT) { run(w, at, 1); most = Math.max(most, w.enemies.stagger[foe]!); }
      return most;
    };
    const plain = stagger(false);
    expect(plain).toBeGreaterThan(0);
    expect(stagger(true) / plain).toBeCloseTo(ANSWER.stagger, 0);
  });

  it('is not spent on the Last Nail', () => {
    const { w, foe } = evading(ClassId.Penitent, {}, Tier.Elite);
    w.enemies.hp[foe] = LIFE * (NAIL.below - 0.02);
    damageHero(w, 50, -1, 0);
    const log = strike(w, Slot.Basic);
    expect(w.enemies.life[foe]).not.toBe(Life.Alive);
    expect(only(log, Ev.Answer).filter((e) => e.b === 1)).toHaveLength(0);
  });

  it('comes with the gifts of The Drowned Choir, not in their place', () => {
    const { w } = evading(ClassId.Penitent, { set: SetId.drowned });
    damageHero(w, 50, -1, 0);
    expect(w.hero.answerT).toBeGreaterThan(0);
    expect(w.hero.freeCoreT).toBeGreaterThan(0);
  });
});
