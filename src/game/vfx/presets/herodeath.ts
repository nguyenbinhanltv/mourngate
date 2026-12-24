import { vec2, vec3 } from 'three/tsl';
import { E, R } from '../particles';
import { decal, easeOut, emitRing, GOLD, light, line, noise, preset, ramp, rgb, ring, rng, rotX, span, ss, TAU, type F, type V2, type V3 } from '../shared';

const HIT = 0.12;

/** The light leaves the body: the floor darkens, one bell above tolls and goes out, ash rises. */
export default preset({
  id: 'herodeath', duration: 2.6, impactAt: HIT, pool: 1,
  light: { color: 0xffe6c0, intensity: 40, radius: 9 },
  build(b) {
    b.ground('dark', {
      look(g) {
        const f = easeOut(g.p, 0.02, 0.5, 3);
        const n = noise(vec2(g.a.div(TAU).mul(2).add(g.t.mul(0.06)), g.r.mul(0.6).sub(g.t.mul(0.1)).add(g.seed)) as V2);
        const area = ss(f, f.sub(0.45) as F, g.r.add(n.r.sub(0.5).mul(0.3)) as F).mul(ss(1, 0.75, g.p)) as F;
        const last = line(g.r, span(g.p, HIT, 0.5).oneMinus().mul(0.9) as F, 0.02).mul(n.b).mul(ss(HIT, HIT + 0.04, g.p)).mul(ss(0.6, 0.45, g.p));
        return { glow: ramp(last.mul(0.55) as F, GOLD), paint: rgb(0x0a0706), alpha: area.mul(0.8) as F };
      },
    });
    b.ghost('bell', {
      geometry: 'bell',
      place(c, p, n) {
        const swing = c.t.sub(0.3).mul(TAU / 1.3).cos().mul(0.34).mul(span(c.p, HIT, 0.9).oneMinus()) as F;
        return { p: rotX(p.sub(vec3(0, 0.95, 0)) as V3, swing).mul(1.5).add(vec3(0, c.p.mul(0.5).add(3.9), 0)) as V3, n: rotX(n, swing) };
      },
      look(c, p, f) {
        const veil = noise(vec2(p.x.add(p.z).mul(0.5), p.y.mul(0.5).sub(c.t.mul(0.1))) as V2).r;
        const burn = ss(span(c.p, 0.4, 0.8).mul(1.4).sub(0.2) as F, span(c.p, 0.4, 0.8).mul(1.4) as F, veil.add(0.12) as F);
        return { glow: ramp(f.oneMinus().pow(1.5).mul(0.5).add(0.14).mul(ss(HIT * 0.5, HIT, c.p)).mul(burn) as F, GOLD) };
      },
    });
    b.cue(HIT, (i) => {
      ring(R.shock, i.x, 0.05, i.z, i.radius * 1.6, 0.6);
      emitRing(E.dust, i.x, 0.1, i.z, 0.8, 12, 1, 0.1, 1.2);
      emitRing(E.gore, i.x, 0.6, i.z, 0.2, 5, 0.6, 0.3, 0.8);
      decal('blood', i.x, i.z, i.yaw, 1.4, 14);
      light(i.x, 2, i.z, 0xffe6c0, 14, 8, 1.2);
    });
    b.stream(HIT, 0.8, 20, (i) => emitRing(E.holyMote, i.x, 0.3, i.z, 0.5, 1, 0.2, 1, 1.1));
    b.stream(0.1, 0.8, 18, (i) => emitRing(E.ash, i.x, 0.2, i.z, rng.range(0.3, 1.8), 1, 0.2, 1, 1.2));
  },
});
