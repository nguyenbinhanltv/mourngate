import { vec2 } from 'three/tsl';
import { E, R } from '../particles';
import { arcPoint, easeOut, emitRing, line, noise, preset, ramp, rgb, ring, span, ss, TAU, UMBRA, type F, type V2 } from '../shared';

const HIT = 0.12;

/** The Rimebinder turns: a torn veil of shadow whirls up once and drops away. */
export default preset({
  id: 'umbralveil', duration: 0.7, impactAt: HIT, pool: 2,
  light: { color: 0xd4c8ff, intensity: 12, radius: 7 },
  build(b) {
    b.strip('veil', {
      count: 3,
      place(c, u, v) {
        const spin = easeOut(c.p, 0, 0.8, 2).mul(2.4);
        const grow = easeOut(c.p, 0.02, 0.4, 3);
        const a = u.mul(TAU * 0.62).add(c.i.mul(TAU / 3)).add(spin);
        const r = grow.mul(0.42).add(0.2).add(v.mul(0.14)).mul(c.radius);
        return arcPoint(a as F, r as F, v.mul(grow).mul(1.7).mul(u.mul(Math.PI).sin().mul(0.6).add(0.4)).add(0.05) as F, 0);
      },
      look(c, u, v) {
        const fade = ss(0, 0.1, c.p).mul(span(c.p, 0.4, 0.95).oneMinus());
        const n = noise(vec2(u.mul(0.9).add(c.i.mul(0.3)).add(c.seed), v.mul(0.5).sub(c.t.mul(0.5))) as V2);
        const torn = ss(0.36, 0.86, n.r.add(n.b.mul(0.35)).sub(v.mul(0.5)).add(0.12) as F).mul(ss(0, 0.2, u)).mul(ss(1, 0.7, u)).mul(ss(0, 0.22, v));
        const hem = line(v, n.r.mul(0.5).add(0.35) as F, 0.05).mul(torn);
        return { glow: ramp(hem.mul(0.5).add(ss(0.72, 0.95, n.b).mul(torn).mul(0.3)).mul(fade) as F, UMBRA), paint: rgb(0x0a0812), alpha: torn.mul(fade).mul(0.7) as F };
      },
    });
    b.cue(HIT, (i) => {
      // A turn, not a blow: the bright disc stays under his feet and only a thin ring runs out.
      ring(R.umbra, i.x, 0.05, i.z, i.radius * 0.42, 0.2);
      ring(R.umbraShock, i.x, 0.05, i.z, i.radius, 0.3);
      emitRing(E.murk, i.x, 0.3, i.z, 0.8, 9, 1, 0.4, 1);
      emitRing(E.soul, i.x, 0.4, i.z, 0.8, 9, 0.6, 1, 0.9);
      emitRing(E.frostMote, i.x, 0.6, i.z, 0.7, 8, 0.8, 0.5, 1);
    });
  },
});
