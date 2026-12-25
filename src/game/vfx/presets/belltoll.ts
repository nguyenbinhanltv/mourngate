import { BellRule } from '../../core/ids';
import { E, type Toll, TOLLS } from '../particles';
import { emit, emitRing, light, preset, ring } from '../shared';

/** `variant` of an echo: the toll of somebody whom a toll has killed. It belongs to the Bell of the Dead. */
export const ECHO = 4;

/** The thin rings end a little outside of what the toll strikes. */
const REACH = 1.12;

/** What moves in a toll, so that a rule is told without its colour. `k` is 1, or less for an echo. */
type Motion = (look: Toll, x: number, z: number, radius: number, k: number) => void;

/** Ripples: one ring in the other, and beads. */
const ripples: Motion = ({ thin, mote }, x, z, radius, k) => {
  const n = Math.round(14 * k);
  ring(thin, x, 0.05, z, radius * REACH, 0.5);
  ring(thin, x, 0.05, z, radius * 0.6, 0.6);
  emitRing(mote, x, 0.15, z, radius * 0.3, n, 1, 0.02, k);
  emitRing(mote, x, 0.15, z, radius * 0.55, n, 1, 0.02, k);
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
/** It falls out of the air, so it is seen over a crowd at the edge of the picture. */
const fall: Motion = ({ thin, streak, mote }, x, z, radius) => {
  ring(thin, x, 0.05, z, radius * REACH, 0.5);
  for (let i = 0; i < 4; i++) emit(streak, x, 1.5 + i * 0.75, z, 1, 0, -1, 0, 1.9 - i * 0.2);
  emitRing(mote, x, 0.2, z, radius * 0.3, 7, 1, 0.35, 0.5);
};
/** By BellRule. */
const MOTION: readonly Motion[] = [ripples, crossing, sweep, fall];

/**
 * The toll of a standing bell: a ring in the light of its rule that reaches `radius` in 0.28 s, and the motion of that rule.
 * `variant` = BellRule, or ECHO. Rings and particles only, because a rule may toll three times a second.
 */
export default preset({
  id: 'belltoll', duration: 0.5, impactAt: 0, pool: 10,
  build(b) {
    b.cue(0, (i) => {
      const { x, z, radius } = i;
      const echo = i.variant === ECHO;
      const rule = echo ? BellRule.Dead : i.variant;
      const look = TOLLS[rule]!;
      const k = echo ? 0.6 : 1;
      ring(look.wave, x, 0.05, z, radius, 0.28);
      light(x, 1.4, z, look.light, 20 * k, radius * 1.8, 0.3);
      MOTION[rule]!(look, x, z, radius, k);
    });
  },
});
