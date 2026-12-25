import { BellRule } from '../../core/ids';
import { lerp } from '../../core/math';
import { U } from '../../render/uniforms';
import { E, type Toll, TOLLS } from '../particles';
import { emit, emitRing, type FxInstance, light, preset, ring } from '../shared';

/** The thin rings end a little outside of what the toll strikes. */
const REACH = 1.12;
/** `power` from which a toll has a wave: it begins as a white disc, too much for one that strikes with next to nothing. And `power` of the strongest, which say so. */
const WAVE = 0.3, FULL = 0.99;

/** What moves in a toll, so that a rule is told without its colour. `k`: 1 = a common toll, less for a weak one, more for a strong one. */
type Motion = (look: Toll, x: number, z: number, radius: number, k: number) => void;

/** Ripples and beads. More rings follow, see `RIPPLES`. */
const ripples: Motion = ({ thin, mote }, x, z, radius, k) => {
  const n = Math.round(12 * k);
  ring(thin, x, 0.05, z, radius * REACH, 0.5, 0, k);
  emitRing(mote, x, 0.15, z, radius * 0.3, n, 1, 0.02, k);
  if (k >= 1) emitRing(mote, x, 0.15, z, radius * 0.55, n, 1, 0.02, k);
};
/** Two rings that cross each other, one from each side of the swing. */
const crossing: Motion = ({ thin }, x, z, radius) => {
  for (let side = -1; side < 2; side += 2) ring(thin, x + side * radius * 0.3, 0.05, z, radius * (REACH - 0.3), 0.6);
};
/** Everything is swept away from him. */
const sweep: Motion = ({ thin, streak }, x, z, radius) => {
  ring(thin, x, 0.05, z, radius * REACH, 0.5);
  emitRing(E.dust, x, 0.12, z, radius * 0.55, 12, 1, 0.12, 1);
  emitRing(streak, x, 0.2, z, radius * 0.35, 18, 1, 0.03, 1.4);
};
/** It falls out of the air, so it is seen over a crowd at the edge of the picture: from higher up the more it is worth. */
const fall: Motion = ({ thin, streak, mote }, x, z, radius, k) => {
  ring(thin, x, 0.05, z, radius * REACH, 0.5, 0, k);
  const drops = Math.round(1 + 4 * k);
  for (let i = 0; i < drops; i++) emit(streak, x, 1.5 + i * 0.75, z, 1, 0, -1, 0, (1.9 - i * 0.2) * k);
  emitRing(mote, x, 0.2, z, radius * 0.3, Math.round(8 * k), 1, 0.35, 0.5 * k);
};
/** By BellRule. */
const MOTION: readonly Motion[] = [ripples, crossing, sweep, fall];
/** `k` of the weakest and of the strongest toll, and of the strongest without any flashing, by BellRule. */
const SWELL: readonly (readonly [least: number, most: number, calm: number])[] = [[0.3, 1.4, 0.5], [1, 1, 1], [1, 1, 1], [0.6, 1.4, 0.7]];

/** The rings of the Bell of the Dead that follow one after the other: how strong a toll must be to have each. Together they would be one white spot. */
const RIPPLES: readonly number[] = [0.3, 0.6, 0.95];
/** From one to the next: share of the duration, and of the radius. */
const RIPPLE = { after: 0.14, inside: 0.27 } as const;

/** Strength of a toll for the eye, from `power`. */
function swell(i: FxInstance): number {
  const [least, most, calm] = SWELL[i.variant]!;
  // Squared, as what most of them strike with: a few of the dead stay modest.
  return lerp(least, lerp(calm, most, U.flashes.value), i.power ** 2);
}

/**
 * The toll of a standing bell: a ring in the light of its rule that reaches `radius` in 0.28 s, and the motion of that rule.
 * `variant` = BellRule. `power` = `tollStrength`. Rings and particles only: it takes no place from the heavy effects and compiles nothing.
 */
export default preset({
  id: 'belltoll', duration: 0.5, impactAt: 0, pool: 10,
  build(b) {
    b.cue(0, (i) => {
      const { x, z, radius, variant: rule } = i;
      const look = TOLLS[rule]!;
      const k = swell(i);
      if (i.power >= WAVE) ring(look.wave, x, 0.05, z, radius, 0.28, 0, k * lerp(0.25, 1, U.flashes.value));
      light(x, 1.4, z, look.light, 20 * k, radius * 1.8, 0.3);
      MOTION[rule]!(look, x, z, radius, k);
      // All that he can gather: beads rise from it as well.
      if (rule === BellRule.Dead && i.power > FULL) emitRing(look.streak, x, 0.3, z, radius * 0.4, 14, 0.25, 1, 1.2);
    });
    RIPPLES.forEach((from, n) => b.cue((n + 1) * RIPPLE.after, (i) => {
      if (i.variant !== BellRule.Dead || i.power < from) return;
      ring(TOLLS[BellRule.Dead]!.thin, i.x, 0.05, i.z, i.radius * (REACH - (n + 1) * RIPPLE.inside), 0.5, 0, swell(i));
    }));
  },
});
