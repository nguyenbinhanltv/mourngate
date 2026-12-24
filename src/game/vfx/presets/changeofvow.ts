import { E, R } from '../particles';
import { arcPoint, easeOut, emitRing, GOLD, line, preset, ramp, ring, span, ss, TAU, type F } from '../shared';
import { smear } from './looks';

const HIT = 0.12;

/** The other weapon: two crossing arcs close around the hero. `variant` = stance, which mirrors them. */
export default preset({
  id: 'changeofvow', duration: 0.55, impactAt: HIT, pool: 2,
  light: { color: 0xffe2b8, intensity: 30, radius: 7 },
  build(b) {
    b.strip('arcs', {
      count: 2,
      place(c, u, v) {
        const way = c.i.mul(2).sub(1).mul(ss(0.6, 0.4, c.variant).mul(2).sub(1));
        const a = u.mul(TAU * 0.72).add(c.i.mul(Math.PI)).mul(way);
        return arcPoint(a as F, v.mul(0.42).add(0.42).mul(c.radius).mul(0.92) as F, c.i.mul(0.5).add(0.65) as F, way.mul(0.42) as F);
      },
      look: (c, u, v) => smear(u, v, easeOut(c.p, 0.02, 0.5, 2).mul(1.04) as F, 0.6, ss(0.8, 0.4, c.p), c.seed.add(c.i.mul(0.4)) as F, GOLD, 0x8e8c88),
    });
    b.ground('mark', {
      look(g) {
        const cross = line(g.q.x as F, 0, 0.018).mul(ss(0.62, 0.3, g.q.y.abs() as F)).add(line(g.q.y as F, 0.2, 0.018).mul(ss(0.34, 0.2, g.q.x.abs() as F)));
        const fade = ss(HIT, HIT + 0.04, g.p).mul(span(g.p, 0.35, 0.95).oneMinus());
        return { glow: ramp(cross.mul(0.62).add(ss(0.9, 0, g.r).mul(0.16)).mul(fade).clamp(0, 1) as F, GOLD) };
      },
    });
    b.cue(HIT, (i) => {
      ring(R.gold, i.x, 0.05, i.z, i.radius, 0.22);
      emitRing(E.spark, i.x, 1, i.z, 0.7, 12, 1, 0.3, 1);
      emitRing(E.holyMote, i.x, 0.6, i.z, 0.7, 10, 0.6, 0.8, 1);
      emitRing(E.dust, i.x, 0.1, i.z, 0.8, 6, 1, 0.1, 0.8);
    });
  },
});
