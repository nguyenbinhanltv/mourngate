import { E } from '../particles';
import { emit, preset } from '../shared';

/** The body burns out from inside: embers and ash rise for a second. */
export default preset({
  id: 'emberdeath', duration: 1, impactAt: 0, pool: 8,
  build(b) {
    b.cue(0, (i) => {
      emit(E.fire, i.x, 0.5, i.z, 4, i.dx * 0.4, 1, i.dz * 0.4, i.power);
      emit(E.ember, i.x, 0.5, i.z, 10, i.dx * 0.5, 1, i.dz * 0.5, 1.1);
    });
    b.stream(0.02, 0.7, 22, (i) => {
      emit(E.ember, i.x, 0.2, i.z, 1, 0, 1, 0, 1);
    });
    b.stream(0.02, 0.8, 12, (i) => {
      emit(E.ash, i.x, 0.2, i.z, 1, 0, 1, 0, 1);
    });
  },
});
