import { vec2 } from 'three/tsl';
import { E } from '../particles';
import { arcPoint, easeOut, emitRing, light, line, noise, preset, ramp, rng, RUBY, span, ss, TAU, type F, type V2 } from '../shared';

/** Warmth climbs once around the body: a pale ruby ribbon, motes and a glow at the feet. */
export default preset({
  id: 'potion', duration: 0.85, impactAt: 0.08, pool: 2,
  build(b) {
    b.strip('ribbon', {
      count: 2,
      place(c, u, v) {
        const climb = easeOut(c.p, 0, 0.8, 2);
        const a = u.mul(TAU * 0.6).add(c.i.mul(Math.PI)).add(climb.mul(TAU * 0.9));
        return arcPoint(a as F, u.mul(-0.12).add(0.62) as F, u.mul(0.8).add(climb.mul(1.3)).sub(0.4).add(v.mul(0.13)).max(0.02) as F, 0);
      },
      look(c, u, v) {
        const n = noise(vec2(u.mul(1.1), v.mul(0.3).add(c.seed)) as V2).b;
        return { glow: ramp(line(v, 0.5, 0.2).mul(u.mul(Math.PI).sin()).mul(n.mul(0.5).add(0.5)).mul(ss(0, 0.1, c.p)).mul(span(c.p, 0.45, 0.95).oneMinus()).mul(0.8) as F, RUBY) };
      },
    });
    b.ground('warmth', {
      look: (g) => ({ glow: ramp(line(g.r, easeOut(g.p, 0, 0.35, 3).mul(0.85) as F, 0.05).add(ss(1, 0, g.r).mul(0.5)).mul(ss(0, 0.05, g.p)).mul(span(g.p, 0.2, 0.8).oneMinus()).mul(0.5) as F, RUBY) }),
    });
    b.cue(0.08, (i) => light(i.x, 1.2, i.z, 0xffc8c0, 16, 5, 0.5));
    b.stream(0, 0.6, 46, (i) => emitRing(E.rubyMote, i.x, rng.range(0.05, 0.9), i.z, 0.5, 1, 0.1, 1, 1));
  },
});
