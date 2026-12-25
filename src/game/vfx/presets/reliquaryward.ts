import { mix, vec2, vec3 } from 'three/tsl';
import { E, R } from '../particles';
import { alignY, easeOut, emitRing, GOLD, line, noise, preset, punch, ramp, rgb, ring, rnd, span, ss, TAU, type F, type V2, type V3 } from '../shared';
import { domePoint, plates } from './looks';

const HIT = 0.14;
const NAILS = 12;
const after = (p: F): F => easeOut(p, HIT, HIT + 0.28, 3);

/** The guard goes up: a dome of plates rushes outwards and nails strike the ground in a circle. The lasting shell is `wardshell`. */
export default preset({
  id: 'reliquaryward', duration: 0.85, impactAt: HIT, pool: 2,
  light: { color: 0xffe6bc, intensity: 48, radius: 9 },
  build(b) {
    b.ground('pulse', {
      look(g) {
        const f = after(g.p);
        const fade = span(g.p, HIT + 0.1, 0.62).oneMinus();
        const on = ss(HIT - 0.01, HIT + 0.01, g.p);
        const broken = ss(0.3, 0.6, noise(vec2(g.a.div(TAU).mul(3), g.seed) as V2).b);
        const wall = line(g.r, f, 0.035).mul(broken.mul(0.45).add(0.55)).mul(0.9) as F;
        const wake = ss(0, 0.5, g.r.div(f.max(0.05)) as F).mul(ss(f, f.sub(0.05) as F, g.r)).mul(0.22) as F;
        const early = line(g.r, ss(HIT, 0, g.p).mul(0.6).add(0.32) as F, 0.02).mul(ss(0, 0.06, g.p)).mul(ss(HIT, HIT - 0.03, g.p)).mul(0.5) as F;
        return { glow: ramp(wall.add(wake).mul(fade).mul(on).add(early).clamp(0, 1) as F, GOLD) };
      },
    });
    b.strip('dome', {
      place: (c, u, v) => domePoint(u, v, mix(0.7, c.radius, after(c.p)) as F, mix(1.6, 2.5, after(c.p)) as F),
      look(c, u, v) {
        const p = domePoint(u, v, mix(0.7, c.radius, after(c.p)) as F, mix(1.6, 2.5, after(c.p)) as F);
        const k = plates(u, v, p, c.t.mul(1.4) as F, c.seed, span(c.p, HIT, 0.6).mul(0.8).add(0.25) as F);
        const fade = ss(HIT - 0.01, HIT + 0.02, c.p).mul(span(c.p, HIT + 0.04, 0.55).oneMinus().pow(1.4));
        return { glow: ramp(k.line.mul(0.6).add(k.face.mul(0.13)).add(k.rim.mul(0.25)).mul(fade).mul(ss(0.98, 0.8, v)) as F, GOLD) };
      },
    });
    b.solid('nails', {
      rooted: true,
      geometry: 'nail', count: NAILS, shadow: true,
      place(c, p, n) {
        const a = c.i.div(NAILS).add(c.seed).mul(TAU);
        const lean = vec3(a.sin().mul(0.34), 1, a.cos().mul(0.34)).normalize() as unknown as V3;
        const late = rnd(c.i, 5).mul(0.05);
        const drop = span(c.p, late.add(HIT + 0.02) as F, late.add(HIT + 0.1) as F).pow(2);
        const sink = span(c.p, 0.72, 0.98).pow(2);
        const size = ss(HIT, HIT + 0.02, c.p).mul(rnd(c.i, 6).mul(0.3).add(0.95));
        const at = vec3(a.sin().mul(c.radius).mul(0.86), drop.oneMinus().mul(2).sub(sink.mul(1.2)).sub(0.16), a.cos().mul(c.radius).mul(0.86));
        return { p: alignY(p.mul(size) as V3, lean).add(at) as V3, n: alignY(n, lean) };
      },
      look: (c) => ({ color: rgb(0x8a6b3a), roughness: 0.35, metalness: 0.85, emissive: ramp(punch(c.p, HIT + 0.1, 0.05, 0.8, 1.5).mul(0.5).add(0.08) as F, GOLD) }),
    });
    b.cue(HIT, (i) => {
      ring(R.shock, i.x, 0.05, i.z, i.radius * 1.05, 0.34);
      emitRing(E.holyMote, i.x, 0.8, i.z, 0.8, 18, 1, 0.5, 1);
      emitRing(E.dust, i.x, 0.1, i.z, 1, 10, 1, 0.1, 1);
    });
    b.cue(HIT + 0.12, (i) => {
      emitRing(E.spark, i.x, 0.1, i.z, i.radius * 0.86, NAILS, 0.4, 1, 0.8);
      emitRing(E.stone, i.x, 0.05, i.z, i.radius * 0.86, NAILS, 0.4, 1, 0.5);
    });
  },
});
