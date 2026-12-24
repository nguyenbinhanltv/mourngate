import { E, R } from '../particles';
import { emit, light, preset, ring } from '../shared';

/** Critical hit: a larger flare, a fan of long sparks and a small gold ring on the floor. */
export default preset({
  id: 'critburst', duration: 0.2, impactAt: 0, pool: 8,
  build(b) {
    b.cue(0, (i) => {
      const { x, y, z, dx, dz, power } = i;
      emit(E.star, x, y, z, 1, 0, 1, 0, 1.25 * power);
      emit(E.spark, x, y, z, 14, dx, 0.5, dz, 1.25 * power);
      emit(E.ember, x, y, z, 4, dx, 1, dz, power);
      emit(E.smoke, x, y, z, 2, dx, 0.5, dz, 0.8 * power);
      ring(R.gold, x, 0.05, z, 0.95 * power, 0.19);
      light(x, y + 0.4, z, 0xffdca0, 30 * power, 5, 0.16);
    });
  },
});
