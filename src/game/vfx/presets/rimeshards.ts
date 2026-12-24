import { E, R } from '../particles';
import { emit, emitRing, light, preset, ring } from '../shared';

const HIT = 0.5;
const HAND = 0.7;

/** Cast flash of the shots. `variant` 0..2 combo step (the third is stronger), 3 = the Hollow Star gathers cold first. */
export default preset({
  id: 'rimeshards', duration: 0.28, impactAt: HIT, pool: 3,
  build(b) {
    b.stream(0, HIT, 70, (i) => {
      if (i.variant === 3) emitRing(E.frostMote, i.x + i.dx * HAND, 1.2, i.z + i.dz * HAND, 0.75, 1, -1, 0, 1.2);
    });
    b.cue(HIT, (i) => {
      const x = i.x + i.dx * HAND;
      const z = i.z + i.dz * HAND;
      const big = i.variant >= 2;
      emit(E.frostStar, x, 1.2, z, 1, 0, 1, 0, big ? 1.1 : 0.75);
      emit(E.frostSpark, x, 1.2, z, big ? 9 : 5, i.dx, 0.15, i.dz, 0.8);
      emit(E.mist, x, 1.1, z, big ? 4 : 2, i.dx, 0.05, i.dz, 0.7);
      light(x, 1.4, z, 0xcfe8ff, big ? 26 : 14, 5, 0.16);
      if (i.variant === 3) ring(R.frostShock, i.x, 0.05, i.z, 1.5, 0.28);
    });
  },
});
