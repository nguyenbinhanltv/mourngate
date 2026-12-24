import { E, Matter, matter, R } from '../particles';
import { emitRing, light, preset, ring } from '../shared';

const steam = matter(Matter.Puff, { c0: 0xe8e6e0, c1: 0xb4bcc0, life: [0.5, 1.1], speed: [1.5, 4], spread: 0.4, area: 0.2, size: [0.3, 0.55], grow: 2.6, drag: 3.4, gravity: -1.8, spin: 0.08, glow: 0.25, alpha: 0.5 });

/** Fire on ice: a gold and a blue ring chase each other and the cold leaves as steam. */
export default preset({
  id: 'thermal', duration: 0.6, impactAt: 0, pool: 6,
  build(b) {
    b.cue(0, (i) => {
      const { x, z, radius } = i;
      ring(R.gold, x, 0.05, z, radius, 0.22);
      emitRing(steam, x, 0.4, z, radius * 0.35, 12, 1, 0.5, 1.1);
      emitRing(E.fire, x, 0.4, z, radius * 0.3, 6, 1, 0.8, 1);
      emitRing(E.ice, x, 0.6, z, 0.2, 10, 1, 0.8, 0.9);
      light(x, 1.4, z, 0xffe4c0, 45, 8, 0.25);
    });
    b.cue(0.12, (i) => ring(R.frostShock, i.x, 0.05, i.z, i.radius * 1.2, 0.36));
  },
});
