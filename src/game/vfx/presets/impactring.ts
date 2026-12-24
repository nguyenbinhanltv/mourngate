import { DamageType } from '../../core/ids';
import { E, R } from '../particles';
import { emit, emitRing, preset, ring } from '../shared';

/**
 * The area hit of the reference: white disc, gold ring, dusty rose haze, over in 0.19 s. The ring itself lives in the
 * particle system's ring batch, so any number of them is one draw.
 */
export default preset({
  id: 'impactring', duration: 0.3, impactAt: 0, pool: 10,
  light: { color: 0xffdcaa, intensity: 55, radius: 8 },
  build(b) {
    b.cue(0, (i) => {
      const { x, z, radius } = i;
      const k = Math.sqrt(radius / 1.8);
      ring(R.gold, x, 0.05, z, radius, 0.21);
      ring(R.goldFlash, x, 0.04, z, radius * 0.8, 0.16);
      emitRing(E.spark, x, 0.3, z, radius * 0.45, Math.round(12 * k), 1, 0.5, k);
      emitRing(E.dust, x, 0.15, z, radius * 0.7, Math.round(7 * k), 1, 0.15, k);
      emit(E.ember, x, 0.3, z, Math.round(5 * k), 0, 1, 0, k);
      if (i.variant === DamageType.Fire) emit(E.fire, x, 0.4, z, 5, 0, 1, 0, 1.2 * k);
    });
  },
});
