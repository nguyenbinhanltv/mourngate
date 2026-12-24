import { E, R } from '../particles';
import { decal, emit, emitRing, light, preset, ring } from '../shared';

/** Burning and exposed: the fire inside goes off. Two rings, a pale fireball, embers. */
export default preset({
  id: 'detonate', duration: 0.6, impactAt: 0, pool: 6,
  build(b) {
    b.cue(0, (i) => {
      const { x, z, radius } = i;
      const k = Math.sqrt(radius / 1.8);
      emit(E.star, x, 0.9, z, 1, 0, 1, 0, 2);
      ring(R.gold, x, 0.05, z, radius * 1.1, 0.24);
      emitRing(E.fire, x, 0.6, z, radius * 0.2, 14, 1, 0.8, 1.5 * k);
      emitRing(E.spark, x, 0.6, z, 0.2, 22, 1, 0.6, 1.3 * k);
      emit(E.ember, x, 0.6, z, 16, 0, 1, 0, 1.2 * k);
      light(x, 1.5, z, 0xffdca8, 70, 9, 0.3);
      decal('scorch', x, z, i.yaw, radius * 1.4, 7);
    });
    b.cue(0.08, (i) => emitRing(E.smoke, i.x, 0.5, i.z, i.radius * 0.4, 9, 1, 0.8, 1.4));
    b.cue(0.14, (i) => ring(R.shock, i.x, 0.05, i.z, i.radius * 1.35, 0.3));
  },
});
