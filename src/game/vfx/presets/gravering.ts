import { E, R } from '../particles';
import { emitRing, preset, ring } from '../shared';

/** The ground breaks open round the feet of an elite: one red ring as wide as its warning, chips and a little dust. */
export default preset({
  id: 'gravering', duration: 0.4, impactAt: 0, pool: 6,
  light: { color: 0xff7a40, intensity: 26, radius: 5 },
  build(b) {
    b.cue(0, (i) => {
      const { x, z, radius } = i;
      // The light of a ring falls off outside its crest: this one ends where the harm ends.
      ring(R.danger, x, 0.05, z, radius * 0.75, 0.24);
      emitRing(E.dangerSpark, x, 0.2, z, radius * 0.5, 10, 1, 0.5, 0.9);
      emitRing(E.stone, x, 0.1, z, radius * 0.5, 8, 0.7, 1, 0.8);
      emitRing(E.dust, x, 0.12, z, radius * 0.6, 7, 1, 0.2, 1);
    });
  },
});
