import { E } from '../particles';
import { emit, emitRing, preset } from '../shared';

/** Something climbs out of the ground: thrown earth, then dust that lingers. */
export default preset({
  id: 'gravespawn', duration: 0.9, impactAt: 0, pool: 8,
  build(b) {
    b.cue(0, (i) => {
      emit(E.stone, i.x, 0.05, i.z, 12, 0, 1, 0, 0.9);
      emitRing(E.dust, i.x, 0.1, i.z, i.radius * 0.5, 8, 1, 0.4, 1);
    });
    b.stream(0.05, 0.8, 14, (i) => {
      emit(E.stone, i.x, 0.05, i.z, 1, 0, 1, 0, 0.6);
      emit(E.dust, i.x, 0.1, i.z, 1, 0, 0.6, 0, 0.8);
    });
  },
});
