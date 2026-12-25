import type { GameEvent } from '../core/events';
import { BellRule } from '../core/ids';
import { clamp01 } from '../core/math';
import { Source } from '../sim/ledger';
import { BELL } from '../sim/tuning';

/**
 * The light of the rule a standing bell lends, by BellRule. Bell, mark around the hero, toll and tile share it, so that one
 * look tells the rule. None of the four may be taken for another or for a warning, also by the colour blind (tests/vfx.test.ts).
 */
export const BELL_LIGHT: readonly number[] = [0xfff4dc, 0xb274ff, 0x28ac7d, 0x86ecff];

/** The HazardFire of a standing bell, and not of anything else the hero does. */
export const isToll = (e: GameEvent): boolean => e.flags >= Source.Bell && e.flags <= Source.Bell + BellRule.Far;
/** BellRule of a toll. */
export const tollRule = (e: GameEvent): number => e.flags - Source.Bell;

/**
 * How hard a toll strikes, 0 = the least its rule gives, 1 = the most, for the eye and the ear. The dead count how many
 * were let go, the water how far apart two blows fell; the other two always strike alike.
 */
export function tollStrength(e: GameEvent): number {
  const rule = tollRule(e);
  if (rule === BellRule.Dead) return clamp01((e.w - 1) / (BELL.dead.most - 1));
  return rule === BellRule.Far ? clamp01((e.w / 100 - BELL.far.least) / (1 - BELL.far.least)) : 1;
}
