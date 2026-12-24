import { vec2, vec3 } from 'three/tsl';
import { E, R } from '../particles';
import { DANGER, easeOut, emitRing, light, line, noise, preset, punch, ramp, rgb, ring, rotX, span, ss, TAU, type F, type V2, type V3 } from '../shared';
import { cracks } from './looks';

/**
 * The Cantor's bell. `variant` 0 = one toll (the ring that travels is a hazard, drawn by the telegraphs), 1 = phase change,
 * 3 = his end. The larger ones also break the floor.
 */
export default preset({
  id: 'bosstoll', duration: 1.6, impactAt: 0, pool: 4,
  light: { color: 0xff8a50, intensity: 80, radius: 14 },
  build(b) {
    b.ground('floor', {
      reach: 1.1,
      look(g) {
        const m = g.q.mul(g.radius) as V2;
        const big = ss(0.4, 0.9, g.variant);
        const f = easeOut(g.p, 0, 0.4, 3);
        const rag = noise(vec2(g.a.div(TAU).mul(4), g.seed) as V2).b;
        const waves = line(g.r, f, 0.02).add(line(g.r, f.mul(0.82) as F, 0.014).mul(0.6)).add(line(g.r, f.mul(0.66) as F, 0.01).mul(0.4)).mul(rag.mul(0.6).add(0.5)).mul(span(g.p, 0.05, 0.5).oneMinus()).mul(0.75);
        const cool = span(g.p, 0.04, 0.95).oneMinus() as F;
        const area = ss(f, f.sub(0.3) as F, g.r).mul(ss(1, 0.6, g.r)).mul(big) as F;
        const heat = waves.add(cracks(m, g.seed, cool).mul(area).mul(cool.pow(1.3)).mul(0.8)).add(punch(g.p, 0.008, 0.008, 0.2, 2).mul(ss(0.6, 0, g.r)).mul(big.mul(0.5).add(0.5)));
        return { glow: ramp(heat.clamp(0, 1) as F, DANGER), paint: rgb(0x0a0706), alpha: area.mul(ss(1, 0.7, g.p)).mul(0.6) as F };
      },
    });
    b.ghost('bell', {
      geometry: 'bell',
      place(c, p, n) {
        const swing = c.t.mul(TAU / 1.1).cos().mul(0.42).mul(span(c.p, 0, 1).oneMinus()) as F;
        return { p: rotX(p.sub(vec3(0, 0.95, 0)) as V3, swing).mul(easeOut(c.p, 0, 0.5, 3).mul(0.7).add(2.7)).add(vec3(0, 6.2, 0)) as V3, n: rotX(n, swing) };
      },
      look(c, p, f) {
        const veil = noise(vec2(p.x.add(p.z).mul(0.5), p.y.mul(0.5).sub(c.t.mul(0.2))) as V2).r;
        const heat = f.oneMinus().pow(1.7).mul(0.6).add(line(p.y, 0.12, 0.02).mul(0.3)).mul(veil.mul(0.7).add(0.4)).mul(ss(0, 0.03, c.p)).mul(span(c.p, 0.1, 0.6).oneMinus());
        return { glow: ramp(heat as F, DANGER) };
      },
    });
    b.cue(0, (i) => {
      const big = i.variant > 0;
      ring(R.dangerShock, i.x, 0.06, i.z, big ? i.radius : 3.4, big ? 0.7 : 0.4);
      emitRing(E.dust, i.x, 0.15, i.z, 1.8, big ? 24 : 12, 1, 0.15, big ? 1.9 : 1.3);
      emitRing(E.dangerSpark, i.x, 0.4, i.z, 1.6, big ? 30 : 12, 1, 0.6, 1.3);
      if (!big) return;
      emitRing(E.stone, i.x, 0.1, i.z, 2, 26, 0.8, 1, 1.5);
      emitRing(E.dangerFire, i.x, 0.6, i.z, 1.2, 14, 1, 0.7, 2);
      emitRing(E.soot, i.x, 1, i.z, 1.4, 14, 0.8, 0.9, 2);
      light(i.x, 4, i.z, 0xff7038, 60, 16, 0.9);
    });
    b.stream(0.02, 0.7, 40, (i) => {
      if (i.variant > 0) emitRing(E.dangerEmber, i.x, 0.1, i.z, i.radius * 0.45, 1, 0.2, 1, 1.2);
    });
  },
});
