import { E } from '../particles';
import { emitRing, preset } from '../shared';

/** Something climbs out of the ground: thrown earth, then dust that lingers. `variant` 1 = out of the font: spray instead of dust. */
export default preset({
  id: 'gravespawn', duration: 0.9, impactAt: 0, pool: 8,
  build(b) {
    b.cue(0, (i) => {
      const k = i.radius / 0.9;
      emitRing(E.stone, i.x, 0.05, i.z, i.radius * 0.3, Math.round(12 * k), 0.3, 1, 0.9 * Math.sqrt(k));
      emitRing(i.variant === 1 ? E.mist : E.dust, i.x, 0.1, i.z, i.radius * 0.5, Math.round(8 * k), 1, 0.4, Math.sqrt(k));
    });
    b.stream(0.05, 0.8, 14, (i) => {
      const k = i.radius / 0.9;
      emitRing(E.stone, i.x, 0.05, i.z, i.radius * 0.3, Math.round(k), 0.2, 1, 0.6 * Math.sqrt(k));
      emitRing(i.variant === 1 ? E.mist : E.dust, i.x, 0.1, i.z, i.radius * 0.6, Math.round(k), 0.4, 0.8, 0.8 * Math.sqrt(k));
    });
  },
});
