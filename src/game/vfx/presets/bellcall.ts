import { TOLLS } from '../particles';
import { emitRing, preset, ring } from '../shared';

/**
 * A standing bell calls. `power` 0: a thin ring closes on a place of its pack until the body climbs out, `duration` later.
 * `power` 1: one harmless ring runs outwards, at the stroke and when the rule is over. `variant` = BellRule.
 */
export default preset({
  id: 'bellcall', duration: 1.1, impactAt: 0, pool: 10,
  build(b) {
    b.cue(0, (i) => {
      const look = TOLLS[i.variant]!;
      if (i.power < 0.5) {
        ring(look.call, i.x, 0.05, i.z, i.radius, i.duration);
        return;
      }
      ring(look.thin, i.x, 0.05, i.z, i.radius, 0.9);
      emitRing(look.mote, i.x, 0.2, i.z, i.radius * 0.3, Math.round(i.radius * 4), 1, 0.15, 1);
    });
  },
});
