import { Act, type BossScript } from '../boss';
import { wish } from '../enemies';
import { WRIGHT_AI } from '../tuning';

/**
 * Wystan, the Blind Coffinwright. So far he rises, turns to the hero, bleeds and dies, but he never takes a step or strikes:
 * his moves are step 1 of docs/great-enemy-2.md.
 */
export const WRIGHT: BossScript = {
  ai: WRIGHT_AI,
  aimed: () => false,
  tick: (w) => void (w.director.boss.rest = 0),
  reach() {
    wish.vx = wish.vz = 0;
    return -1;
  },
  begin() {},
  track() {},
  release: () => 0,
  act: () => Act.Done,
};
