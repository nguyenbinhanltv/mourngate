import { vec2 } from 'three/tsl';
import { E } from '../particles';
import { easeOut, emitRing, GOLD, light, line, noise, preset, ramp, rgb, rng, ss, TAU, type Ctx, type F, type V2 } from '../shared';

const WIDTH = 2.9;
const HEIGHT = 3.9;
/** Card is larger than the opening so that the rim can glow outwards. */
const PAD = 1.3;
const open = (c: Ctx): F => easeOut(c.t, 0.05, 0.55, 3).mul(ss(1, 0.97, c.p)) as F;

/** Way home: thick cream rim, dull veil inside, mist at the foot. Opens in half a second; stays for `duration`. */
export default preset({
  id: 'portal', duration: 12, impactAt: 0.02, pool: 2,
  build(b) {
    b.card('gate', {
      width: (c) => open(c).mul(WIDTH * PAD) as F, height: (c) => open(c).mul(0.35).add(0.65).mul(HEIGHT * PAD) as F,
      look(c, x, y) {
        const px = x.mul(PAD) as F;
        const py = y.sub(0.5).mul(2 * PAD).add(PAD - 1) as F;
        // Pointed arch: two circles above, straight sides below.
        const top = vec2(px.abs().add(0.35).div(1.35), py.max(0).div(1.02)).length() as F;
        const a = px.atan(py).div(TAU) as F;
        const n = noise(vec2(a.mul(3).add(c.t.mul(0.05)), top.mul(0.4).sub(c.t.mul(0.16)).add(c.seed)) as V2);
        const inside = noise(vec2(px.mul(0.22).add(c.t.mul(0.03)), py.mul(0.2).sub(c.t.mul(0.06))) as V2);
        const d = top.add(n.r.sub(0.5).mul(0.09)) as F;
        const foot = ss(-1.05, -0.9, py);
        const rim = line(d, 0.94, 0.055).mul(n.b.mul(0.5).add(0.62)) as F;
        const halo = line(d, 0.98, 0.17).mul(n.b).mul(0.5) as F;
        const veil = ss(0.98, 0.86, d).mul(foot) as F;
        const heat = rim.add(halo).mul(foot).add(veil.mul(ss(0.55, 0.9, inside.b)).mul(0.24)).mul(open(c));
        return { glow: ramp(heat.clamp(0, 1) as F, GOLD), body: rgb(0x4a4238), alpha: veil.mul(inside.r.mul(0.3).add(0.62)).mul(open(c)) as F };
      },
    });
    b.ground('spill', {
      reach: 1.4,
      look: (g) => ({ glow: ramp(ss(1.3, 0, g.r).mul(noise(vec2(g.q.x.mul(0.3), g.q.y.mul(0.3).add(g.t.mul(0.04))) as V2).r).mul(open(g)).mul(0.42) as F, GOLD) }),
    });
    b.stream(0, 0.97, 9, (i) => emitRing(E.mist, i.x, 0.1, i.z, 0.9, 1, 0.5, 0.05, 1));
    b.stream(0, 0.97, 14, (i) => emitRing(E.holyMote, i.x, rng.range(0.2, 3.4), i.z, 1.2, 1, 0.3, 0.6, 0.9));
    b.stream(0, 0.97, 6, (i) => light(i.x, 1.8, i.z, 0xffe0b0, 14, 7, 0.34));
  },
});
