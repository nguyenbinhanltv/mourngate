import { E, Matter, matter, R } from '../particles';
import { emit, emitRing, preset, ring } from '../shared';

const fume = matter(Matter.Puff, { c0: 0xa09a5c, c1: 0x5c5a38, life: [0.8, 1.7], speed: [0.4, 1.5], spread: 0.4, area: 0.3, size: [0.35, 0.6], grow: 2.2, drag: 2, gravity: -0.35, spin: 0.05, glow: 0.12, alpha: 0.42 });

/** The boil bursts. The pool that stays is drawn by the telegraphs. */
export default preset({
  id: 'poisonpool', duration: 0.9, impactAt: 0, pool: 6,
  build(b) {
    b.cue(0, (i) => {
      ring(R.dangerShock, i.x, 0.05, i.z, i.radius, 0.25);
      emitRing(fume, i.x, 0.2, i.z, i.radius * 0.5, 9, 1, 0.5, 1.1);
      emitRing(E.bileMote, i.x, 0.2, i.z, i.radius * 0.4, 14, 1, 1, 1);
    });
    b.stream(0.05, 0.9, 14, (i) => emit(E.bileMote, i.x, 0.1, i.z, 1, 0, 1, 0, 1.6));
  },
});
