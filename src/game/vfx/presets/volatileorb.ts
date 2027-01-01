import { vec3 } from 'three/tsl';
import { LOOKS } from '../../core/looks';
import { E, R } from '../particles';
import { AMBER, DANGER, decal, emitRing, preset, punch, ramp, rgb, ring, span, sq, ss, type Ctx, type F, type V3 } from '../shared';
import { ball, flame } from './looks';

const HIT = 0.7;
/** Three beats that come faster and faster, then the blast. */
const beat = (c: Ctx): F => {
  const k = c.p.div(HIT) as F;
  return k.mul(k.mul(2.6).add(0.9)).mul(Math.PI * 2).sin().mul(0.5).add(0.5).mul(ss(1, 0.99, k)) as F;
};

/** Elite death bomb: an amber blister that beats faster and bursts. Amber sets it apart from aimed attacks. */
export default preset({
  id: 'volatileorb', duration: 2.4, impactAt: HIT, pool: 8,
  light: { color: 0xffa040, intensity: 60, radius: 9 },
  build(b) {
    b.card('blister', {
      at: () => vec3(0, -0.1, 0) as unknown as V3,
      width: (c) => ss(0, 0.12, c.p).mul(beat(c).mul(0.16).add(0.95)).mul(ss(0, HIT, c.p).mul(0.45).add(0.75)).mul(ss(HIT + 0.004, HIT, c.p)) as F,
      height: (c) => ss(0, 0.12, c.p).mul(beat(c).mul(0.2).add(1.35)).mul(ss(0, HIT, c.p).mul(0.45).add(0.75)).mul(ss(HIT + 0.004, HIT, c.p)) as F,
      look(c, x, y) {
        const b1 = ball(x, y, c.t, c.seed);
        const heat = b1.mul(beat(c).mul(0.42).add(0.36)).add(sq(b1).mul(ss(HIT * 0.7, HIT, c.p)).mul(0.3)) as F;
        return { glow: ramp(heat.clamp(0, 1) as F, AMBER), body: rgb(0x2a1808), alpha: ss(0, 0.35, b1).mul(0.85) as F };
      },
    });
    b.card('blast', {
      width: (c) => c.radius.mul(1.7) as F, height: (c) => ss(HIT, HIT + 0.03, c.p).mul(c.radius).mul(1.7) as F,
      look(c, x, y) {
        const heat = ss(HIT, HIT + 0.004, c.p).mul(span(c.p, HIT + 0.02, HIT + 0.19).oneMinus()).mul(ss(1, 0.35, x.abs().add(y.mul(0.25)) as F)) as F;
        const f = flame(x.mul(0.6) as F, y, c.t, c.seed, heat, DANGER, 0x2a1a14);
        return { ...f, glow: f.glow!.add(ramp(ball(x, y, c.t, c.seed).mul(punch(c.p, HIT + 0.005, 0.005, HIT + 0.07, 2)) as F, DANGER)) as V3 };
      },
    });
    b.stream(0, HIT, 9, (i) => emitRing(E.dangerEmber, i.x, 0.3, i.z, 0.25, 1, 0.6, 1, 0.7));
    b.cue(HIT, (i) => {
      const k = Math.sqrt(i.radius / 1.6);
      ring(R.danger, i.x, 0.05, i.z, i.radius, 0.24);
      emitRing(E.dangerFire, i.x, 0.4, i.z, i.radius * 0.3, 10, 1, 0.6, 1.3 * k);
      emitRing(E.dangerSpark, i.x, 0.4, i.z, 0.2, 20, 1, 0.7, 1.1 * k);
      emitRing(E.gore, i.x, 0.5, i.z, 0.2, 6, 1, 0.4, 1.2 * k);
      emitRing(E.stone, i.x, 0.1, i.z, 0.4, 8, 1, 1, 0.9);
      decal('scorch', i.x, i.z, i.yaw, i.radius * 1.1);
    });
    b.cue(HIT + 0.03, (i) => emitRing(E.soot, i.x, 0.6, i.z, i.radius * 0.35, LOOKS.charred ? 4 : 9, 0.8, 0.9, LOOKS.charred ? 0.85 : 1.3));
  },
});
