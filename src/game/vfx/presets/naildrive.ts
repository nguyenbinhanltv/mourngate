import { E, R } from '../particles';
import { decal, emit, emitRing, light, preset, ring } from '../shared';

/** Metres above the floor of the head of a nail that stands (NailWalls.peg). */
const NAIL_HEAD = 1.45;

/**
 * A coffin nail as long as a man meets the floor; the nail itself belongs to the telegraphs. `variant` 0 = driven in, 1 = it bursts
 * beside another one, at the target point, and only drives that one deeper, 2 = torn out again, 3 = one of the hero's own: these two harm nobody.
 */
export default preset({
  id: 'naildrive', duration: 0.5, impactAt: 0, pool: 8,
  build(b) {
    b.cue(0, (i) => {
      const { x, z, radius } = i;
      if (i.variant >= 2) {
        emit(E.stone, x, 0.1, z, 10, 0, 1, 0, 0.8);
        emit(E.dust, x, 0.2, z, 5, 0, 1, 0, 0.8);
        return;
      }
      if (i.variant === 1) emit(E.dangerSpark, i.tx, NAIL_HEAD, i.tz, 20, 0, 0.7, 0, 1.2);
      // The ring ends where the harm ends: its light falls off outside the crest.
      ring(R.danger, x, 0.05, z, radius * 0.72, 0.26);
      emitRing(E.dust, x, 0.12, z, radius * 0.3, 12, 1, 0.25, 1);
      emitRing(E.stone, x, 0.1, z, radius * 0.15, 14, 0.6, 1, 1);
      emitRing(E.dangerSpark, x, 0.15, z, radius * 0.2, 10, 1, 0.7, 0.9);
      light(x, 1, z, 0xff8a50, 24, 5, 0.22);
      if (i.variant === 0) decal('crack', x, z, i.yaw, radius * 0.8);
    });
    b.stream(0.02, 0.7, 16, (i) => {
      if (i.variant < 2) emitRing(E.dust, i.x, 0.1, i.z, i.radius * 0.35, 1, 0.7, 0.3, 0.7);
    });
  },
});
