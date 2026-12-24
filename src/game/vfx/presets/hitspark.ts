import { DamageType } from '../../core/ids';
import { E } from '../particles';
import { emit, preset } from '../shared';

/** Contact spark: near white for two or three frames, gone by the sixth. `variant` = DamageType, `y` = contact height. */
export default preset({
  id: 'hitspark', duration: 0.12, impactAt: 0, pool: 16,
  build(b) {
    b.cue(0, (i) => {
      const { x, y, z, dx, dz, power } = i;
      if (i.variant === DamageType.Frost) {
        emit(E.frostStar, x, y, z, 1, 0, 1, 0, 0.75 * power);
        emit(E.frostSpark, x, y, z, 5, dx, 0.4, dz, power);
        emit(E.ice, x, y, z, 4, dx, 0.7, dz, 0.8 * power);
        emit(E.mist, x, y, z, 1, dx, 0.2, dz, 0.7 * power);
        return;
      }
      emit(E.star, x, y, z, 1, 0, 1, 0, 0.72 * power);
      emit(E.spark, x, y, z, Math.round(7 * power), dx, 0.35, dz, power);
      if (i.variant === DamageType.Fire) emit(E.fire, x, y, z, 2, dx, 0.6, dz, 0.75 * power);
      if (i.variant === DamageType.Shadow) emit(E.murk, x, y, z, 2, dx, 0.4, dz, 0.8 * power);
    });
  },
});
