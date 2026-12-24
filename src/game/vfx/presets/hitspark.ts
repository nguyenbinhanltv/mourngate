import { DamageType } from '../../core/ids';
import { contactOf, E } from '../particles';
import { emit, preset } from '../shared';

/** Contact spark: near white for two or three frames, gone by the sixth. `variant` = DamageType, `y` = contact height. */
export default preset({
  id: 'hitspark', duration: 0.12, impactAt: 0, pool: 16,
  build(b) {
    b.cue(0, (i) => {
      const { x, y, z, dx, dz, power, variant } = i;
      const { star, spark } = contactOf(variant);
      emit(star, x, y, z, 1, 0, 1, 0, 0.73 * power);
      emit(spark, x, y, z, Math.round(7 * power), dx, 0.35, dz, power);
      if (variant === DamageType.Fire) emit(E.fire, x, y, z, 2, dx, 0.6, dz, 0.75 * power);
      else if (variant === DamageType.Shadow) emit(E.murk, x, y, z, 2, dx, 0.4, dz, 0.8 * power);
      else if (variant === DamageType.Frost) {
        emit(E.ice, x, y, z, 4, dx, 0.7, dz, 0.8 * power);
        emit(E.mist, x, y, z, 1, dx, 0.2, dz, 0.7 * power);
      }
    });
  },
});
