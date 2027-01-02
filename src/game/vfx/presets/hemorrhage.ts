import { E, Matter, wet } from '../particles';
import { decal, emit, emitRing, preset } from '../shared';

const strand = wet(Matter.Drop, { c0: 0x7c0812, c1: 0x2c0206, life: [0.22, 0.42], speed: [6, 11], spread: 0.22, area: 0.05, rise: 0.4, size: [0.03, 0.055], grow: 0.6, drag: 3, gravity: 9, stretch: 0.85, glow: 0.15, alpha: 0.95 }, 0xc4b99f, 0x7a705c);

/** Every open wound at once: dark strands in all directions inside a crimson cloud. */
export default preset({
  id: 'hemorrhage', duration: 0.4, impactAt: 0, pool: 6,
  build(b) {
    b.cue(0, (i) => {
      const { x, z, radius } = i;
      const k = Math.sqrt(radius / 1.8);
      emitRing(strand, x, 0.8, z, 0.15, 26, 1, 0.35, k);
      emitRing(E.gore, x, 0.8, z, 0.2, 14, 1, 0.3, 1.5 * k);
      emit(E.blood, x, 0.9, z, 26, 0, 1, 0, k);
      decal('blood', x, z, i.yaw, radius * 1.3);
    });
  },
});
