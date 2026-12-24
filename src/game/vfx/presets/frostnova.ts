import { E, R } from '../particles';
import { decal, emitRing, preset, ring } from '../shared';

/** Frost counterpart of the impact ring. */
export default preset({
  id: 'frostnova', duration: 0.4, impactAt: 0, pool: 6,
  light: { color: 0xbfe2ff, intensity: 45, radius: 8 },
  build(b) {
    b.cue(0, (i) => {
      const { x, z, radius } = i;
      const k = Math.sqrt(radius / 1.8);
      ring(R.frost, x, 0.05, z, radius, 0.26);
      ring(R.frostShock, x, 0.05, z, radius * 1.15, 0.4);
      emitRing(E.ice, x, 0.2, z, radius * 0.3, Math.round(16 * k), 1, 0.7, k);
      emitRing(E.mist, x, 0.2, z, radius * 0.6, Math.round(8 * k), 1, 0.1, k);
      emitRing(E.frostSpark, x, 0.4, z, radius * 0.3, 10, 1, 0.4, k);
      decal('frost', x, z, i.yaw, radius * 1.5, 5);
    });
  },
});
