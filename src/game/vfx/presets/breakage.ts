import { E } from '../particles';
import { emit, preset } from '../shared';

/** Breakables. `variant` 0 = clay urn, 1 = wood. */
export default preset({
  id: 'breakage', duration: 0.3, impactAt: 0, pool: 8,
  build(b) {
    b.cue(0, (i) => {
      const { x, z, dx, dz } = i;
      emit(i.variant === 0 ? E.stone : E.splinter, x, 0.35, z, 16, dx * 0.7, 0.8, dz * 0.7, 1);
      emit(E.dust, x, 0.3, z, 7, dx * 0.6, 0.5, dz * 0.6, 1);
      emit(E.stone, x, 0.2, z, 5, dx, 0.5, dz, 0.6);
    });
  },
});
