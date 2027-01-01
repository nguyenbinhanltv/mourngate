import { E, R } from '../particles';
import { emit, light, preset, ring } from '../shared';

const GLOW = 0xffd38c;

/**
 * A blow went through the evade: a thin ring leaves the hero and a star flashes where the steel passed him. With `power` 1 he
 * gives the answer: a gold ring and sparks run ahead of his blow. Gold for both heroes, like the clock at their feet (footring):
 * the second one has cold light of his own in every other blow, and this one must look different.
 */
export default preset({
  id: 'answer', duration: 0.4, impactAt: 0, pool: 3,
  build(b) {
    b.cue(0, (i) => {
      const { x, z, dx, dz, radius } = i;
      if (i.power < 1) {
        ring(R.shock, x, 0.06, z, radius, 0.3);
        // On the side he came from: that is where it struck.
        emit(E.star, x - dx * 0.35, 1.25, z - dz * 0.35, 1, 0, 0, 0, 1);
        emit(E.spark, x - dx * 0.35, 1.2, z - dz * 0.35, 9, -dx, 0.35, -dz, 0.8);
        light(x, 1.4, z, GLOW, 14, 4, 0.2);
        return;
      }
      ring(R.goldOpen, x, 0.06, z, radius, 0.3, 0, 0.3);
      emit(E.spark, x + dx * 0.9, 1.05, z + dz * 0.9, 22, dx, 0.25, dz, 1.25);
      emit(E.holyMote, x + dx * 0.9, 0.9, z + dz * 0.9, 8, dx, 0.4, dz, 1.6);
      light(x + dx * 1.4, 1.5, z + dz * 1.4, GLOW, 18, 6, 0.2);
    });
  },
});
