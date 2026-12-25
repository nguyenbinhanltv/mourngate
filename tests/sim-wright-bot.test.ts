import { beforeAll, describe, expect, it, vi } from 'vitest';
import { Affix, EnemyType } from '@/game/core/ids';
import { report, type Fight, type Rounds } from './play-report';
import { CLASSES, mean } from './systems-balance-model';

// Dozens of whole fights: seconds on a quiet machine, several times that on a busy one.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/** Four fights per class. tests/play-report.ts plays as many as you like: --kind bossrush --last 1 --foe wright --level 25 --seeds 1,2,3 */
const SEEDS = [1, 2, 3, 4];
const fights = (classId: number, level: number, rounds: Rounds): Fight[] =>
  SEEDS.map((seed) => {
    const all = report('bossrush', classId, 0, level, seed, 600, 0, 0, rounds).fights;
    expect(all).toHaveLength(1);
    return all[0]!;
  });
/** Of eight fights, four with each class. */
const unhurt = (list: readonly Fight[]): number => list.filter((f) => f.deaths === 0).length;

describe('the careful bot against Wystan', () => {
  const LEVELS = [10, 50];
  /** By level and class. */
  let runs: Fight[][][];
  beforeAll(() => {
    runs = LEVELS.map((level) => CLASSES.map((classId) => fights(classId, level, { last: 1, foe: EnemyType.Wright })));
  });

  it('needs 90 to 150 seconds, with both classes', () => {
    runs.forEach((classes, k) => {
      const times = classes.map((list) => mean(list.map((f) => f.seconds)));
      times.forEach((t, classId) => {
        expect(t, `class ${classId} at ${LEVELS[k]}`).toBeGreaterThanOrEqual(90);
        expect(t, `class ${classId} at ${LEVELS[k]}`).toBeLessThanOrEqual(150);
      });
      expect(Math.max(...times) / Math.min(...times), `level ${LEVELS[k]}`).toBeLessThanOrEqual(1.25);
      for (const { seconds } of classes.flat()) {
        expect(seconds, `level ${LEVELS[k]}`).toBeGreaterThanOrEqual(75);
        expect(seconds, `level ${LEVELS[k]}`).toBeLessThanOrEqual(180);
      }
    });
  });

  it('wins without a death, here and in the harder of his rounds of the Trial', () => {
    runs.forEach((classes, k) => expect(unhurt(classes.flat()), `level ${LEVELS[k]}`).toBeGreaterThanOrEqual(7));
    const list = CLASSES.flatMap((classId) => fights(classId, 25, { first: 4, last: 4 }));
    expect(list.map((f) => [f.foe, f.affix])).toEqual(list.map(() => ['wright', Affix.Stormcaller]));
    expect(unhurt(list)).toBeGreaterThanOrEqual(7);
  });

  it('winds the cord round him now and then, but gets nothing for free', () => {
    const list = runs.flat(2);
    const pulls = list.reduce((n, f) => n + f.pulls, 0);
    const bound = list.reduce((n, f) => n + f.bound, 0);
    expect(pulls).toBeGreaterThan(list.length * 3);
    expect(bound).toBeGreaterThan(0);
    expect(bound / pulls).toBeLessThanOrEqual(0.5);
  });
});
