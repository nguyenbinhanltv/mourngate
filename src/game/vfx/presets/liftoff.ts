import { E, R } from '../particles';
import { emit, emitRing, light, preset, ring } from '../shared';

/** The ground gives way under a hero who takes off: a dull ring of dust, chips, and a short pale flash under his feet. */
export default preset({
  id: 'liftoff', duration: 0.3, impactAt: 0, pool: 2,
  build(b) {
    b.cue(0, (i) => {
      const { x, z, radius } = i;
      ring(R.shock, x, 0.05, z, radius, 0.34);
      ring(R.goldFlash, x, 0.04, z, radius * 0.6, 0.16);
      emitRing(E.dust, x, 0.12, z, radius * 0.3, 14, 1, 0.2, 1.3);
      emitRing(E.stone, x, 0.1, z, radius * 0.2, 10, 0.7, 1, 0.9);
      emit(E.holyMote, x, 0.4, z, 8, 0, 1, 0, 1.2);
      light(x, 0.8, z, 0xffdca8, 34, 6, 0.24);
    });
  },
});
