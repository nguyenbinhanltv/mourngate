import { DamageType } from '../../core/ids';
import { contactOf, E } from '../particles';
import { emit, light, preset, ring } from '../shared';

/** Critical hit: a larger flare, a fan of long sparks and a small ring on the floor, in the colour of the damage (`variant` = DamageType). */
export default preset({
  id: 'critburst', duration: 0.2, impactAt: 0, pool: 8,
  build(b) {
    b.cue(0, (i) => {
      const { x, y, z, dx, dz, power, variant } = i;
      const { star, spark, ring: floor, light: tint } = contactOf(variant);
      emit(star, x, y, z, 1, 0, 1, 0, 1.25 * power);
      emit(spark, x, y, z, 14, dx, 0.5, dz, 1.25 * power);
      if (variant === DamageType.Frost) emit(E.ice, x, y, z, 7, dx, 0.8, dz, power);
      else if (variant === DamageType.Shadow) emit(E.murk, x, y, z, 3, dx, 0.5, dz, 0.9 * power);
      else {
        emit(E.ember, x, y, z, 4, dx, 1, dz, power);
        emit(E.smoke, x, y, z, 2, dx, 0.5, dz, 0.8 * power);
      }
      ring(floor, x, 0.05, z, 0.95 * power, 0.19);
      light(x, y + 0.4, z, tint, 15 * power, 5, 0.16);
    });
  },
});
