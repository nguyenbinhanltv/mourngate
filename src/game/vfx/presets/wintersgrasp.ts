import { mix, vec3 } from 'three/tsl';
import { E, R } from '../particles';
import { alignY, decal, easeOut, emitRing, FROST, line, noise, preset, punch, ramp, rgb, ring, rng, rnd, span, ss, type F, type V2, type V3 } from '../shared';
import { cracks, icy, rime } from './looks';

const SPIKES = 34;
const HIT = 0.15;
const GONE = 0.72;
const GOLDEN = 2.39996;

/** Ice spikes burst out of the floor from the middle outwards, stand for a second and crumble. The cold floor is a hazard. */
export default preset({
  id: 'wintersgrasp', duration: 1.6, impactAt: HIT, pool: 2,
  light: { color: 0xc8e6ff, intensity: 42, radius: 10 },
  build(b) {
    b.ground('rime', {
      look(g) {
        const m = g.q.mul(g.radius) as V2;
        const warn = ss(0, 0.05, g.p).mul(ss(HIT + 0.02, HIT, g.p));
        const f = easeOut(g.p, HIT - 0.01, HIT + 0.1, 3);
        const rag = noise(m.mul(0.16).add(g.seed) as V2).r;
        const area = ss(f, f.sub(0.14) as F, g.r.add(rag.sub(0.5).mul(0.24)) as F) as F;
        const cool = span(g.p, HIT, 0.8).oneMinus().pow(1.6);
        const veins = cracks(m, g.seed, 0.7).mul(area).mul(cool).mul(0.62);
        const crest = line(g.r, f.mul(0.97) as F, 0.025).mul(punch(g.p, HIT + 0.01, 0.01, 0.5, 2)).mul(0.9);
        const early = line(g.r, 0.96, 0.012).add(line(g.r, span(g.p, 0, HIT).oneMinus().mul(0.9) as F, 0.05).mul(0.4)).mul(warn).mul(0.5);
        const flash = punch(g.p, HIT + 0.004, 0.01, 0.28, 3).mul(ss(0.8, 0, g.r)).mul(0.5);
        return { glow: ramp(veins.add(crest).add(early).add(flash).clamp(0, 1) as F, FROST), body: rgb(0xaec2ce), alpha: area.mul(ss(1, 0.7, g.p)).mul(rime(m, g.seed).mul(0.68).add(0.1)) as F };
      },
    });
    b.solid('spikes', {
      rooted: true,
      geometry: 'spike', count: SPIKES, shadow: true,
      place(c, p, n) {
        const a = c.i.mul(GOLDEN).add(c.seed.mul(6)) as F;
        const d = c.i.add(0.6).div(SPIKES).sqrt().mul(0.9);
        const born = d.mul(0.045).add(HIT - 0.005);
        const rise = span(c.p, born as F, born.add(0.035) as F);
        const pop = rise.mul(rise.oneMinus().mul(0.9).add(1));
        const crumble = span(c.p, rnd(c.i, 4).mul(0.12).add(GONE - 0.1) as F, rnd(c.i, 4).mul(0.12).add(GONE + 0.12) as F);
        const tall = mix(2.1, 0.85, d).mul(rnd(c.i, 2).mul(0.7).add(0.65));
        const wide = tall.mul(rnd(c.i, 3).mul(0.06).add(0.13));
        const lean = vec3(a.sin().mul(d.mul(0.75).add(0.08)), 1, a.cos().mul(d.mul(0.75).add(0.08))).normalize() as unknown as V3;
        const size = vec3(wide, tall.mul(pop), wide).mul(crumble.mul(-0.55).add(1));
        const at = vec3(a.sin().mul(d).mul(c.radius), crumble.mul(crumble).mul(-2.2), a.cos().mul(d).mul(c.radius));
        return { p: alignY(p.mul(size) as V3, lean).add(at) as V3, n: alignY(n.mul(vec3(tall, wide, tall)) as V3, lean) };
      },
      look(c, p) {
        const hot = punch(c.p, HIT + 0.03, 0.02, 0.6, 1.6).mul(0.42);
        return icy(p, c.i.add(c.seed.mul(9)) as F, ramp(hot, FROST), { color: mix(rgb(0x6f9cb8), rgb(0xd6ecf6), p.y.clamp(0, 1)) as unknown as V3, roughness: 0.18, emissive: ramp(hot.add(ss(0.2, 1, p.y).mul(0.2)) as F, FROST) });
      },
    });
    b.stream(0, HIT, 60, (i) => emitRing(E.frostMote, i.x, 0.1, i.z, i.radius * rng.range(0.4, 1), 1, -1, 0.2, 1));
    b.cue(HIT, (i) => {
      ring(R.frostShock, i.x, 0.05, i.z, i.radius * 1.15, 0.36);
      emitRing(E.ice, i.x, 0.3, i.z, i.radius * 0.45, 24, 0.7, 1, 1.1);
      emitRing(E.mist, i.x, 0.2, i.z, i.radius * 0.6, 14, 1, 0.15, 1.5);
      emitRing(E.frostSpark, i.x, 0.4, i.z, i.radius * 0.5, 14, 0.7, 0.9, 1);
      decal('frost', i.x, i.z, i.yaw, i.radius * 1.05);
    });
    b.stream(HIT, GONE, 12, (i) => emitRing(E.mist, i.x, 0.15, i.z, i.radius * rng.range(0.2, 0.9), 1, 0.4, 0.1, 1.1));
    b.cue(GONE, (i) => {
      emitRing(E.ice, i.x, 0.5, i.z, i.radius * 0.35, 18, 0.6, 0.5, 0.9);
      emitRing(E.ice, i.x, 0.3, i.z, i.radius * 0.75, 14, 0.4, 0.5, 0.7);
    });
  },
});
