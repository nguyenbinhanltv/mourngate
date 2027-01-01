import { mix } from 'three/tsl';
import { look } from '../../render/uniforms';
import { E, R } from '../particles';
import { arcPoint, easeOut, emit, GOLD, light, preset, ring, ss, type F } from '../shared';
import { smear } from './looks';

const DEG = Math.PI / 180;
const HIT = 0.26;

/** Three swings, `variant` 0..2: right to left, back, then a wide low arc. The smear passes in 0.1 s and leaves smoke. */
export default preset({
  id: 'penance', duration: 0.5, impactAt: HIT, pool: 3,
  light: { color: 0xffe2b8, intensity: 16, radius: 5 },
  build(b) {
    b.strip('smear', {
      place(c, u, v) {
        const last = ss(1.4, 1.6, c.variant);
        const way = ss(0.4, 0.6, c.variant).mul(last.oneMinus()).mul(-2).add(1);
        const half = mix(72 * DEG, 112 * DEG, last);
        const r = mix(c.radius.mul(0.42), c.radius.mul(0.98), v) as F;
        return arcPoint(u.sub(0.5).mul(2).mul(half).mul(way) as F, r, mix(1.05, 0.8, last) as F, mix(0.24, 0.08, last).mul(way) as F);
      },
      look(c, u, v) {
        const head = easeOut(c.p, HIT - 0.12, HIT + 0.14, 2).mul(1.04) as F;
        return smear(u, v, head, 0.85, ss(HIT + 0.5, HIT + 0.1, c.p).mul(look('ribbon').oneMinus()) as F, c.seed, GOLD, 0x8494a2);
      },
    });
    b.cue(HIT, (i) => {
      const last = i.variant === 2;
      const r = i.radius * 0.8;
      const n = last ? 7 : 4;
      for (let k = 0; k < n; k++) {
        const a = i.yaw + (k / (n - 1) - 0.5) * (last ? 3.4 : 2.1);
        emit(E.dust, i.x + Math.sin(a) * r, 0.12, i.z + Math.cos(a) * r, 1, Math.sin(a), 0.15, Math.cos(a), last ? 0.95 : 0.7);
      }
      if (!last) return;
      const x = i.x + i.dx * i.radius * 0.6;
      const z = i.z + i.dz * i.radius * 0.6;
      ring(R.shock, x, 0.05, z, i.radius * 0.6, 0.26);
      emit(E.spark, x, 0.4, z, 8, i.dx, 0.5, i.dz, 1);
      light(x, 1, z, 0xffe2b8, 22, 6, 0.2);
    });
  },
});
