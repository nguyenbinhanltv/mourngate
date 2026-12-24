import { vec2, vec3 } from 'three/tsl';
import { E, R } from '../particles';
import { arcPoint, easeOut, emitRing, GOLD, light, line, noise, preset, punch, ramp, ring, rng, rotX, span, ss, TAU, type F, type V2, type V3 } from '../shared';
import { pillar } from './looks';

const HIT = 0.1;

/** A pillar of light, two ribbons that climb around the hero and a small bell that rings once above. */
export default preset({
  id: 'levelup', duration: 1.7, impactAt: HIT, pool: 1,
  light: { color: 0xffecc8, intensity: 70, radius: 11 },
  build(b) {
    b.ground('seal', {
      look(g) {
        const f = easeOut(g.p, HIT, HIT + 0.22, 3);
        const fade = span(g.p, 0.4, 0.95).oneMinus();
        const turn = g.a.div(TAU).add(g.t.mul(0.06));
        const teeth = ss(0.3, 0.36, turn.mul(24).fract().sub(0.5).abs() as F);
        const rings = line(g.r, f.mul(0.96) as F, 0.014).add(line(g.r, f.mul(0.8) as F, 0.03).mul(teeth).mul(0.6)).add(line(g.r, f.mul(0.45) as F, 0.01).mul(0.7)).mul(0.6);
        return { glow: ramp(rings.add(ss(1, 0, g.r).mul(0.24)).mul(fade).mul(ss(HIT - 0.01, HIT, g.p)).add(punch(g.p, HIT + 0.01, 0.02, 0.35, 2).mul(ss(1, 0, g.r)).mul(0.6)).clamp(0, 1) as F, GOLD) };
      },
    });
    b.card('pillar', {
      width: () => vec2(2.4, 0).x as F, height: (c) => easeOut(c.p, HIT - 0.02, HIT + 0.015, 2).mul(9.5) as F,
      look(c, x, y) {
        return pillar(x, y, c.t, c.seed, ss(HIT - 0.02, HIT, c.p).mul(ss(0.36, 0.14, c.p)) as F, ss(HIT, 0.24, c.p).mul(ss(0.8, 0.35, c.p)) as F, GOLD);
      },
    });
    b.strip('ribbons', {
      count: 2,
      place(c, u, v) {
        const climb = easeOut(c.p, HIT, 0.75, 2);
        const y = u.mul(1.5).add(climb.mul(1.9)).sub(0.7);
        const a = u.mul(TAU * 0.8).add(c.i.mul(Math.PI)).add(climb.mul(TAU * 1.2));
        return arcPoint(a as F, u.mul(-0.2).add(1).mul(0.9) as F, y.add(v.mul(0.16)).max(0.02) as F, 0);
      },
      look(c, u, v) {
        const fade = ss(HIT, HIT + 0.05, c.p).mul(span(c.p, 0.4, 0.85).oneMinus());
        const n = noise(vec2(u.mul(1.2), v.mul(0.3).add(c.seed)) as V2).b;
        return { glow: ramp(line(v, 0.5, 0.2).mul(u.mul(Math.PI).sin()).mul(n.mul(0.5).add(0.5)).mul(fade).mul(0.85) as F, GOLD) };
      },
    });
    b.ghost('bell', {
      geometry: 'bell',
      place(c, p, n) {
        const swing = c.t.sub(0.17).mul(TAU / 0.6).sin().mul(0.4).mul(span(c.p, HIT, 0.8).oneMinus()) as F;
        return { p: rotX(p.sub(vec3(0, 0.95, 0)) as V3, swing).mul(0.75).add(vec3(0, 3.75, 0)) as V3, n: rotX(n, swing) };
      },
      look: (c, _p, f) => ({ glow: ramp(f.oneMinus().pow(1.4).mul(0.6).add(0.24).mul(ss(HIT, HIT + 0.06, c.p)).mul(span(c.p, 0.5, 0.85).oneMinus()) as F, GOLD) }),
    });
    b.cue(HIT, (i) => {
      ring(R.gold, i.x, 0.05, i.z, i.radius, 0.26);
      ring(R.shock, i.x, 0.05, i.z, i.radius * 1.5, 0.5);
      emitRing(E.dust, i.x, 0.1, i.z, 1, 10, 1, 0.1, 1.1);
      emitRing(E.spark, i.x, 0.4, i.z, 0.6, 16, 1, 0.8, 1);
    });
    b.cue(0.34, (i) => light(i.x, 2, i.z, 0xffecc8, 26, 9, 0.7));
    b.stream(HIT, 0.75, 46, (i) => emitRing(E.holyMote, i.x, 0.1, i.z, rng.range(0.3, 1.3), 1, 0.1, 1, 1.2));
  },
});
