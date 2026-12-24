import { E } from '../particles';
import { decal, emit, preset } from '../shared';

/** Dry bodies: chips, dust and a puff along the blow. No blood. */
export default preset({
  id: 'boneburst', duration: 0.3, impactAt: 0, pool: 12,
  build(b) {
    b.cue(0, (i) => {
      const { x, y, z, dx, dz, power } = i;
      emit(E.bone, x, y, z, Math.ceil(16 * power), dx, 0.7, dz, power);
      emit(E.stone, x, y, z, Math.ceil(5 * power), dx, 0.6, dz, 0.7 * power);
      emit(E.dust, x, y, z, Math.ceil(5 * power), dx, 0.3, dz, power);
      emit(E.spark, x, y, z, Math.ceil(4 * power), dx, 0.6, dz, power);
      if (power >= 0.8) decal('ash', x + dx * 0.5, z + dz * 0.5, i.yaw, 1.3 * power, 12);
    });
  },
});
