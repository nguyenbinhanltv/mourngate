import { mix, vec3 } from 'three/tsl';
import { E, R } from '../particles';
import { alignY, DANGER, decal, easeOut, emit, emitRing, FROST, light, line, noise, preset, punch, ramp, rgb, ring, rnd, span, ss, TAU, type F, type V2, type V3 } from '../shared';
import { icy, rime } from './looks';

const HIT = 0.72;
const SPIKES = 9;

/** An ice cluster swells while its red ring closes, then bursts. The blow is an enemy's: its light stays red-orange. */
export default preset({
  id: 'frostbomb', duration: 1.8, impactAt: HIT, pool: 6,
  light: { color: 0xffb8a0, intensity: 45, radius: 8 },
  build(b) {
    b.solid('cluster', {
      rooted: true,
      geometry: 'spike', count: SPIKES, shadow: true,
      place(c, p, n) {
        const a = c.i.mul(2.4).add(c.seed.mul(6)) as F;
        const lean = ss(0, 1, c.i).mul(rnd(c.i, 1).mul(0.35).add(0.35));
        const dir = vec3(a.sin().mul(lean), 1, a.cos().mul(lean)).normalize() as unknown as V3;
        const grown = easeOut(c.p, rnd(c.i, 2).mul(0.1) as F, HIT * 0.6, 2);
        const throb = c.p.mul(c.p).mul(150).sin().mul(0.05).mul(ss(HIT * 0.5, HIT, c.p)).add(1);
        const tall = mix(1.25, 0.6, ss(0, 1, c.i)).mul(rnd(c.i, 3).mul(0.4).add(0.75)).mul(grown).mul(throb).mul(ss(HIT + 0.004, HIT - 0.004, c.p));
        const at = vec3(a.sin().mul(0.16).mul(ss(0, 1, c.i)), 0, a.cos().mul(0.16).mul(ss(0, 1, c.i)));
        return { p: alignY(p.mul(vec3(0.24, 1, 0.24)).mul(tall) as V3, dir).add(at) as V3, n: alignY(n.mul(vec3(1, 0.24, 1)) as V3, dir) };
      },
      look(c, p) {
        const fuse = ss(HIT * 0.55, HIT, c.p).mul(c.p.mul(c.p).mul(150).sin().mul(0.5).add(0.5));
        const red = ramp(fuse.mul(0.62) as F, DANGER);
        const glows = fuse.mul(ss(0.9, 0, p.y)) as F;
        return icy(p, c.i.add(c.seed.mul(9)) as F, red.mul(glows) as V3, {
          color: mix(rgb(0x6f9cb8), rgb(0xd6ecf6), p.y.clamp(0, 1)) as unknown as V3, roughness: 0.18, emissive: mix(ramp(p.y.clamp(0, 1).mul(0.22).add(0.1) as F, FROST), red, glows) as unknown as V3,
        });
      },
    });
    b.ground('burst', {
      reach: 1.15,
      look(g) {
        const f = easeOut(g.p, HIT, HIT + 0.09, 2);
        const on = ss(HIT - 0.003, HIT, g.p);
        const m = g.q.mul(g.radius) as V2;
        const rag = noise(m.mul(0.18).add(g.seed) as V2).r;
        const area = ss(f, f.sub(0.2) as F, g.r.add(rag.sub(0.5).mul(0.3)) as F).mul(on) as F;
        const heat = line(g.r, f, 0.04).mul(span(g.p, HIT + 0.02, HIT + 0.16).oneMinus()).add(punch(g.p, HIT + 0.006, 0.006, HIT + 0.12, 2).mul(ss(1, 0, g.r)).mul(0.8)).mul(on);
        return { glow: ramp(heat.clamp(0, 1) as F, DANGER), body: rgb(0xb4c6d2), alpha: area.mul(ss(1, 0.88, g.p)).mul(rime(m, g.seed).mul(0.6).add(0.08)) as F };
      },
    });
    b.stream(0, HIT, 12, (i) => emitRing(E.mist, i.x, 0.15, i.z, i.radius * 0.5, 1, -0.5, 0.1, 0.8));
    b.cue(HIT, (i) => {
      ring(R.dangerShock, i.x, 0.05, i.z, i.radius, 0.24);
      emit(E.frostStar, i.x, 0.6, i.z, 1, 0, 1, 0, 1.6);
      emitRing(E.ice, i.x, 0.5, i.z, 0.2, 24, 1, 0.6, 1.4);
      emitRing(E.mist, i.x, 0.3, i.z, i.radius * 0.4, 10, 1, 0.15, 1.4);
      emitRing(E.dangerSpark, i.x, 0.4, i.z, 0.3, 10, 1, 0.6, 0.9);
      light(i.x, 1, i.z, 0xffd0c0, 24, 6, 0.3);
      decal('frost', i.x, i.z, i.yaw, i.radius);
    });
    b.stream(HIT + 0.02, 1, 0.8 * TAU, (i) => emitRing(E.mist, i.x, 0.15, i.z, i.radius * 0.6, 1, 0.4, 0.05, 1));
  },
});
