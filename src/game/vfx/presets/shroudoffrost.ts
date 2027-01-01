import { mix, vec2, vec3 } from 'three/tsl';
import { E, R } from '../particles';
import { alignY, arcPoint, easeOut, emitRing, FROST, line, noise, preset, punch, ramp, rgb, ring, rnd, span, ss, TAU, type F, type V2, type V3 } from '../shared';
import { icy, rime } from './looks';

const HIT = 0.14;
const SHARDS = 18;

/** Cold bursts away from the hero: a low wall of snow, and shards that freeze where they land. The shell is `frostshell`. */
export default preset({
  id: 'shroudoffrost', duration: 0.95, impactAt: HIT, pool: 2,
  light: { color: 0xc8e6ff, intensity: 32, radius: 9 },
  build(b) {
    b.ground('pulse', {
      look(g) {
        const f = easeOut(g.p, HIT, HIT + 0.26, 3);
        const m = g.q.mul(g.radius) as V2;
        const rag = noise(m.mul(0.18).add(g.seed) as V2).r;
        const area = ss(f, f.sub(0.2) as F, g.r.add(rag.sub(0.5).mul(0.25)) as F) as F;
        const crest = line(g.r, f, 0.03).mul(span(g.p, HIT, 0.6).oneMinus()).mul(0.85).mul(ss(HIT - 0.01, HIT, g.p));
        return { glow: ramp(crest.add(punch(g.p, HIT, 0.01, 0.4, 3).mul(ss(0.5, 0, g.r)).mul(0.4)).clamp(0, 1) as F, FROST), body: rgb(0xb4c6d2), alpha: area.mul(ss(1, 0.45, g.p)).mul(rime(m, g.seed).mul(0.55).add(0.05)) as F };
      },
    });
    b.strip('wall', {
      rooted: true,
      count: 2,
      place(c, u, v) {
        const f = easeOut(c.p, HIT, HIT + 0.3, 3).sub(c.i.mul(0.1)).max(0.05);
        const tall = f.oneMinus().mul(1.2).add(0.5);
        return arcPoint(u.mul(TAU) as F, f.mul(c.radius).sub(v.mul(0.5)) as F, v.mul(tall) as F, 0);
      },
      look(c, u, v) {
        const n = noise(vec2(u.mul(4).add(c.i.mul(0.4)), v.mul(0.5).sub(c.t.mul(0.7)).add(c.seed)) as V2);
        const fade = ss(HIT, HIT + 0.02, c.p).mul(span(c.p, HIT + 0.06, 0.62).oneMinus());
        const snow = ss(0.25, 0.7, n.r.add(n.b.mul(0.4)).sub(v.mul(0.75)) as F).mul(ss(0, 0.1, v));
        return { glow: ramp(ss(0.75, 0.95, n.b).mul(snow).mul(fade).mul(0.4) as F, FROST), body: rgb(0xd6e6ee), alpha: snow.mul(fade).mul(0.5) as F };
      },
    });
    b.solid('shards', {
      rooted: true,
      geometry: 'spike', count: SHARDS,
      place(c, p, n) {
        const a = c.i.add(rnd(c.i, 1).mul(0.7)).div(SHARDS).mul(TAU);
        const born = rnd(c.i, 2).mul(0.05).add(HIT + 0.05);
        const rise = easeOut(c.p, born as F, born.add(0.07) as F, 2);
        const melt = span(c.p, rnd(c.i, 3).mul(0.15).add(0.6) as F, 0.95).oneMinus();
        const tall = rnd(c.i, 4).mul(0.5).add(0.5).mul(rise).mul(melt);
        const lean = vec3(a.sin(), 0.8, a.cos()).normalize() as unknown as V3;
        const r = mix(0.72, 0.95, rnd(c.i, 5)).mul(c.radius);
        const wide = tall.mul(0.16);
        return { p: alignY(p.mul(vec3(wide, tall, wide)) as V3, lean).add(vec3(a.sin().mul(r), 0, a.cos().mul(r))) as V3, n: alignY(n.mul(vec3(1, 0.16, 1)) as V3, lean) };
      },
      look(c, p) {
        const hot = punch(c.p, HIT + 0.08, 0.04, 0.8, 1.5).mul(0.4) as F;
        return icy(p, c.i, ramp(hot, FROST), { color: rgb(0xa9cfe6), roughness: 0.2, emissive: ramp(hot.add(p.y.mul(0.16)) as F, FROST) });
      },
    });
    b.cue(HIT, (i) => {
      ring(R.frostShock, i.x, 0.05, i.z, i.radius * 1.05, 0.36);
      emitRing(E.mist, i.x, 0.4, i.z, 0.8, 14, 1, 0.15, 1.3);
      emitRing(E.frostSpark, i.x, 0.8, i.z, 0.7, 14, 1, 0.3, 1);
    });
  },
});
