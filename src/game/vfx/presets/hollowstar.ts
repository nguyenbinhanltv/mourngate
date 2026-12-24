import { mix, vec3 } from 'three/tsl';
import { E, R } from '../particles';
import { alignY, decal, easeOut, emit, emitRing, FROST, line, noise, preset, punch, ramp, rgb, ring, rnd, span, ss, TAU, type F, type V2, type V3 } from '../shared';
import { cracks, rime } from './looks';

const POINTS = 16;

/** The orb bursts: blades of ice shoot out flat like the points of a star, over a flash of frost on the floor. */
export default preset({
  id: 'hollowstar', duration: 0.8, impactAt: 0, pool: 3,
  light: { color: 0xc8e6ff, intensity: 46, radius: 10 },
  build(b) {
    b.ground('frost', {
      look(g) {
        const m = g.q.mul(g.radius) as V2;
        const f = easeOut(g.p, 0, 0.26, 3);
        const rag = noise(m.mul(0.18).add(g.seed) as V2).r;
        const area = ss(f, f.sub(0.2) as F, g.r.add(rag.sub(0.5).mul(0.3)) as F);
        const rays = g.a.mul(POINTS / 2).add(rag.mul(1.5)).cos().abs().pow(22).mul(ss(0.95, 0.15, g.r.add(rag.mul(0.3)) as F));
        const heat = line(g.r, f, 0.03).mul(0.8).add(rays.mul(area).mul(0.36)).add(cracks(m, g.seed, 0.5).mul(area).mul(0.3)).mul(span(g.p, 0.04, 0.6).oneMinus().pow(1.8));
        return { glow: ramp(heat.add(punch(g.p, 0.01, 0.01, 0.16, 2).mul(ss(0.55, 0, g.r)).mul(0.7)).clamp(0, 1) as F, FROST), body: rgb(0xb4c6d2), alpha: area.mul(ss(1, 0.4, g.p)).mul(rime(m, g.seed).mul(0.6).add(0.06)) as F };
      },
    });
    b.solid('points', {
      geometry: 'spike', count: POINTS,
      place(c, p, n) {
        const a = c.i.add(rnd(c.i, 1).mul(0.5)).div(POINTS).mul(TAU);
        const odd = c.i.mod(2);
        const dir = vec3(a.sin(), mix(0.1, 0.5, odd), a.cos()).normalize() as unknown as V3;
        const out = easeOut(c.p, 0, 0.3, 3).mul(c.radius).mul(mix(0.62, 0.4, odd));
        const thin = span(c.p, 0.3, 0.75).oneMinus();
        const shape = p.mul(vec3(0.085, 1, 0.085).mul(thin)).mul(vec3(1, mix(1.35, 0.9, odd), 1)) as V3;
        return { p: alignY(shape, dir).add(dir.mul(out)).add(vec3(0, 0.8, 0)) as V3, n: alignY(n.div(vec3(0.085, 1, 0.085)) as V3, dir) };
      },
      look: (c, p) => ({ color: rgb(0xa9cfe6), roughness: 0.2, emissive: ramp(punch(c.p, 0.01, 0.01, 0.75, 1.2).mul(0.5).add(p.y.mul(0.14)) as F, FROST) }),
    });
    b.cue(0, (i) => {
      ring(R.frost, i.x, 0.05, i.z, i.radius, 0.24);
      emit(E.frostStar, i.x, 1, i.z, 1, 0, 1, 0, 2.4);
      emitRing(E.ice, i.x, 0.9, i.z, 0.4, 22, 1, 0.4, 1.2);
      emitRing(E.mist, i.x, 0.4, i.z, i.radius * 0.4, 12, 1, 0.15, 1.4);
      emitRing(E.frostSpark, i.x, 0.9, i.z, 0.4, 18, 1, 0.3, 1.2);
      decal('frost', i.x, i.z, i.yaw, i.radius, 6);
    });
  },
});
