import { E, R } from '../particles';
import { decal, emit, preset, ring } from '../shared';

/** Molten wax. `variant` 1 is the enemy's burning orb landing: red-orange light, because it can hurt. 2 is cold tallow, which has no flame left. */
export default preset({
  id: 'waxsplash', duration: 0.4, impactAt: 0, pool: 10,
  build(b) {
    b.cue(0, (i) => {
      const { x, y, z, dx, dz, power } = i;
      emit(E.wax, x, y, z, Math.ceil(16 * power), dx, 0.9, dz, power);
      emit(E.smoke, x, y, z, 3, dx, 0.6, dz, power);
      if (i.variant === 1) {
        ring(R.dangerFlash, x, 0.05, z, 0.9, 0.22);
        emit(E.dangerFire, x, y, z, 4, dx, 0.6, dz, 0.75);
        emit(E.dangerSpark, x, y, z, 7, -dx, 0.6, -dz, 0.9);
        return;
      }
      if (i.variant !== 2) {
        emit(E.fire, x, y + 0.5, z, 3, 0, 1, 0, 0.8);
        emit(E.ember, x, y + 0.5, z, 8, dx, 1, dz, 1);
      }
      decal('wax', x + dx * 0.3, z + dz * 0.3, i.yaw, 1.3 * power);
    });
  },
});
