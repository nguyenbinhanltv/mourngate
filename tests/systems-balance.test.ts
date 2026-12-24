import { describe, expect, it } from 'vitest';
import { EnemyType, Slot, Tier } from '@/game/core/ids';
import { ENEMIES, TIER_SCALE } from '@/game/sim/tuning';
import { LEVEL_CAP, toughnessScore } from '@/game/systems/stats-compute';
import { TIERS, applyDifficulty } from '@/game/systems/tiers';
import { CLASSES, expectedDps, fullDps, hitsToKill, mean, measuredDps, targetOf, totalXpTo, typicalHero } from './systems-balance-model';

const LEVELS = [1, 2, 3, 5, 8, 10, 15, 20, 25, 30, 35, 40, 45, LEVEL_CAP];
const SEEDS = Array.from({ length: 8 }, (_, i) => i + 1);
const difficulty = (tier: number, level: number) => {
  const out = { index: 0, hp: 1, damage: 1, xp: 1, loot: 1, affixes: 0 };
  applyDifficulty(out, tier, level, 0);
  return out;
};
const hpOf = (type: number, tier: number): number => ENEMIES[type]!.hp * TIER_SCALE[tier]!.hp;

const RUNS = CLASSES.map((classId) =>
  LEVELS.map((level) => ({ level, d: difficulty(0, level), heroes: SEEDS.map((seed) => typicalHero(level, classId, 0, seed).stats) })),
);

describe.each(CLASSES)('balance of class %i', (classId) => {
  const runs = RUNS[classId]!;

  it('kills a husk with one or two core hits or one basic combo at every level', () => {
    for (const { level, d, heroes } of runs) {
      const hp = hpOf(EnemyType.Husk, Tier.Normal) * d.hp;
      const basic = mean(heroes.map((s) => hitsToKill(s, classId, hp, Slot.Basic, targetOf(EnemyType.Husk, classId))));
      const core = mean(heroes.map((s) => hitsToKill(s, classId, hp, Slot.Core, targetOf(EnemyType.Husk, classId))));
      expect(core, `core at ${level}`).toBeLessThanOrEqual(2);
      expect(basic, `basic at ${level}`).toBeGreaterThanOrEqual(1.8);
      expect(basic, `basic at ${level}`).toBeLessThanOrEqual(4);
      expect((basic + core) / 2, `mixed at ${level}`).toBeLessThanOrEqual(2.6);
    }
  });

  it('needs 8 to 20 seconds for an elite and 90 to 180 for the boss', () => {
    for (const { level, d, heroes } of runs) {
      const dps = (type: number) => mean(heroes.map((s) => expectedDps(s, classId, targetOf(type, classId))));
      for (const type of [EnemyType.Oathbound, EnemyType.Votary]) {
        const seconds = (hpOf(type, Tier.Elite) * d.hp) / dps(type);
        expect(seconds, `elite ${type} at ${level}`).toBeGreaterThanOrEqual(8);
        expect(seconds, `elite ${type} at ${level}`).toBeLessThanOrEqual(20);
      }
      const boss = (hpOf(EnemyType.Boss, Tier.Boss) * d.hp) / dps(EnemyType.Boss);
      expect(boss, `boss at ${level}`).toBeGreaterThanOrEqual(90);
      expect(boss, `boss at ${level}`).toBeLessThanOrEqual(180);
    }
  });

  // Oathbound are the lightest elites: 7 s for them is about 9 s for a Votary.
  it('agrees with the real simulation', () => {
    const seconds = 40;
    for (const { level, d, heroes } of runs.filter((r) => [1, 25, LEVEL_CAP].includes(r.level))) {
      for (const [type, tier, min, max] of [[EnemyType.Oathbound, Tier.Elite, 7, 20], [EnemyType.Boss, Tier.Boss, 90, 180]] as const) {
        const target = targetOf(type, classId);
        const measured = measuredDps(heroes[0]!, classId, target, 1, seconds);
        const ratio = measured / fullDps(heroes[0]!, classId, target, seconds);
        expect(ratio, `enemy ${type} at ${level}`).toBeGreaterThan(0.8);
        expect(ratio, `enemy ${type} at ${level}`).toBeLessThan(1.35);
        // This hero may be luckier than most: the average one takes as long as the model says, corrected by the ratio.
        const typical = mean(heroes.map((s) => expectedDps(s, classId, target))) * ratio;
        const time = (hpOf(type, tier) * d.hp) / typical;
        expect(time, `measured seconds, enemy ${type} at ${level}`).toBeGreaterThan(min);
        expect(time, `measured seconds, enemy ${type} at ${level}`).toBeLessThan(max);
      }
    }
  }, 9000);

  it('never leaves a drop-dependent hero far behind the average', () => {
    for (const { level, heroes } of runs) {
      const dps = heroes.map((s) => expectedDps(s, classId, targetOf(EnemyType.Boss, classId)));
      expect(Math.min(...dps) / mean(dps), `level ${level}`).toBeGreaterThan(0.7);
      expect(Math.max(...dps) / mean(dps), `level ${level}`).toBeLessThan(1.4);
    }
  });

  it('survives several heavy blows but not a whole pack for long', () => {
    const slam = Math.max(...ENEMIES[EnemyType.Boss]!.attacks.map((a) => a.damage));
    const claw = ENEMIES[EnemyType.Husk]!.attacks[0]!.damage;
    for (const { level, d, heroes } of runs) {
      const toughness = mean(heroes.map((s) => s.maxHp / (1 - s.damageReduction)));
      expect(toughness / (slam * d.damage), `slams at ${level}`).toBeGreaterThan(5);
      expect(toughness / (slam * d.damage), `slams at ${level}`).toBeLessThan(12);
      expect(toughness / (claw * d.damage), `claws at ${level}`).toBeLessThan(55);
    }
  });

  it('stays playable and gets harder with every tier at the level cap', () => {
    let lastBoss = 0;
    let lastSlams = Infinity;
    TIERS.forEach((tier, t) => {
      const d = difficulty(t, LEVEL_CAP);
      // A hero who climbs has earned more paragon points on the way.
      const heroes = SEEDS.map((seed) => typicalHero(LEVEL_CAP, classId, t, seed, t * 14).stats);
      const boss = (hpOf(EnemyType.Boss, Tier.Boss) * d.hp) / mean(heroes.map((s) => expectedDps(s, classId, targetOf(EnemyType.Boss, classId))));
      const slams = mean(heroes.map(toughnessScore)) / (ENEMIES[EnemyType.Boss]!.attacks[1]!.damage * d.damage);
      expect(boss, tier.name).toBeGreaterThan(lastBoss);
      expect(boss, tier.name).toBeLessThan(360);
      expect(slams, tier.name).toBeLessThan(lastSlams);
      expect(slams, tier.name).toBeGreaterThan(2);
      lastBoss = boss;
      lastSlams = slams;
    });
  });
});

describe('classes and pace', () => {
  it('keeps both classes within a quarter of each other', () => {
    for (const level of LEVELS) for (const type of [EnemyType.Oathbound, EnemyType.Boss]) {
      const [a, b] = CLASSES.map((c) => mean(RUNS[c]!.find((r) => r.level === level)!.heroes.map((s) => expectedDps(s, c, targetOf(type, c)))));
      expect(a! / b!, `level ${level}`).toBeGreaterThan(0.75);
      expect(a! / b!, `level ${level}`).toBeLessThan(1.33);
    }
  });

  it('reaches level 10 within half an hour and the cap within 3 to 10 hours of pure fighting', () => {
    // Reference pace: 60 kills a minute, most of them husks, with an elite pack every other minute.
    const husk = ENEMIES[EnemyType.Husk]!.xp;
    const perMinute = 60 * husk * 1.2 + 0.5 * ENEMIES[EnemyType.Oathbound]!.xp * TIER_SCALE[Tier.Elite]!.xp;
    const hours = (level: number): number => {
      let minutes = 0;
      for (let l = 1; l < level; l++) minutes += (totalXpTo(l + 1) - totalXpTo(l)) / (perMinute * difficulty(0, l).xp);
      return minutes / 60;
    };
    expect(hours(10)).toBeLessThan(0.5);
    expect(hours(LEVEL_CAP)).toBeGreaterThan(3);
    expect(hours(LEVEL_CAP)).toBeLessThan(10);
  });
});
