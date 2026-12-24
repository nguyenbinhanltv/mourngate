import { E, R } from '../particles';
import { emitRing, preset, ring } from '../shared';

/** Shadow counterpart of the impact ring: grave echoes and other late explosions of the hero. */
export default preset({
  id: 'umbralburst', duration: 0.5, impactAt: 0, pool: 6,
  light: { color: 0xc8b8ff, intensity: 34, radius: 8 },
  build(b) {
    b.cue(0, (i) => {
      const { x, z, radius } = i;
      const k = Math.sqrt(radius / 1.8);
      ring(R.umbra, x, 0.05, z, radius, 0.28);
      ring(R.umbraShock, x, 0.05, z, radius * 1.1, 0.42);
      emitRing(E.murk, x, 0.3, z, radius * 0.5, Math.round(9 * k), 1, 0.3, k);
      emitRing(E.soul, x, 0.2, z, radius * 0.5, Math.round(8 * k), 0.4, 1.4, k);
    });
  },
});
