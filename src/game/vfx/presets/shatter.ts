import { E, R } from '../particles';
import { decal, emit, emitRing, light, preset, ring } from '../shared';

/** A frozen enemy bursts: big ice pieces first, then glitter. */
export default preset({
  id: 'shatter', duration: 0.5, impactAt: 0, pool: 6,
  build(b) {
    b.cue(0, (i) => {
      const { x, z, radius } = i;
      emit(E.frostStar, x, 0.9, z, 1, 0, 1, 0, 1.7);
      ring(R.frost, x, 0.05, z, radius, 0.24);
      emitRing(E.ice, x, 0.7, z, 0.2, 22, 1, 0.7, 1.5);
      emitRing(E.ice, x, 1.2, z, 0.15, 12, 1, 0.3, 0.9);
      emitRing(E.mist, x, 0.4, z, 0.4, 7, 1, 0.2, 1.1);
      emitRing(E.frostSpark, x, 0.9, z, 0.2, 14, 1, 0.5, 1.2);
      light(x, 1.4, z, 0xc8e8ff, 40, 7, 0.22);
      decal('frost', x, z, i.yaw, radius, 6);
    });
  },
});
