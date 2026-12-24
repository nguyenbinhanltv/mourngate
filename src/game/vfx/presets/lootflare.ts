import { Rarity } from '../../core/ids';
import { E, glowing, Light, R } from '../particles';
import { emit, light, preset, ring } from '../shared';

const rare = glowing(Light.Star, { c0: 0xfff4d0, c1: 0xe8d890, life: [0.16, 0.2], speed: [0, 0], spread: 0, area: 0, size: [0.45, 0.5], grow: 1.3, glow: 5 });
const legendary = glowing(Light.Star, { c0: 0xfff3c6, c1: 0xfdcb8c, life: [0.2, 0.26], speed: [0, 0], spread: 0, area: 0, size: [0.6, 0.66], grow: 1.3, glow: 7 });

/** Flash at the base when an item touches the ground. Starts with the launch; `impactAt` is the landing. */
export default preset({
  id: 'lootflare', duration: 0.84, impactAt: 0.5, pool: 6,
  build(b) {
    b.cue(0.5, (i) => {
      const big = i.variant >= Rarity.Legendary;
      emit(big ? legendary : rare, i.x, 0.25, i.z, 1, 0, 1, 0, 1);
      ring(R.goldFlash, i.x, 0.05, i.z, big ? 1 : 0.6, 0.3);
      emit(E.dust, i.x, 0.08, i.z, 4, 0, 0.4, 0, 0.6);
      emit(E.holyMote, i.x, 0.1, i.z, big ? 14 : 5, 0, 1, 0, 0.9);
      if (big) light(i.x, 0.8, i.z, 0xffd8a0, 22, 5, 0.35);
    });
  },
});
