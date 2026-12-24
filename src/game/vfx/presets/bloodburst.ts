import { E } from '../particles';
import { decal, emit, preset, rng } from '../shared';

/** Crimson cloud thrown along the blow, at its peak within two frames and gone in a quarter of a second, then drops. */
export default preset({
  id: 'bloodburst', duration: 0.3, impactAt: 0, pool: 14,
  build(b) {
    b.cue(0, (i) => {
      const { x, y, z, dx, dz, power } = i;
      emit(E.gore, x, y, z, Math.ceil(5 * power), dx, 0.25, dz, power);
      emit(E.gore, x + dx * 0.35, y, z + dz * 0.35, Math.ceil(3 * power), dx, 0.45, dz, 0.75 * power);
      emit(E.blood, x, y, z, Math.ceil(16 * power), dx, 0.55, dz, power);
      if (power < 0.6) return;
      emit(E.bone, x, y, z, 3, dx, 0.9, dz, 0.7);
      decal('blood', x + dx * 0.7, z + dz * 0.7, Math.atan2(dx, dz), rng.range(1, 1.6) * power, 14);
    });
  },
});
