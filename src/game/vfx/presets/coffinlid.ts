import { vec2, vec3 } from 'three/tsl';
import { E, R } from '../particles';
import { DANGER, decal, easeOut, emit, emitRing, lift, LIFT, light, line, noise, preset, punch, ramp, rgb, ring, span, ss, TAU, type F, type Stop, type V2, type V3 } from '../shared';
import { cracks } from './looks';

/** The candles inside the box: the one light he carries. */
const CANDLE: readonly Stop[] = [[0, 0x2a1606, 0], [0.2, 0x8a5420, 0.4], [0.48, 0xffb860, 1.2], [0.76, 0xffd898, 2.6], [1, 0xfff0d0, 5]];

/** Distance to the outline of a coffin, below 0 inside: `x` across in half widths of the shoulders, `y` 0 at the head .. 1 at the foot. */
const outline = (x: F, y: F): F => x.abs().sub(ss(0, 0.26, y).mul(0.32).add(0.62).sub(span(y, 0.26, 1).mul(0.42))) as F;

/**
 * The lid of Wystan's coffin. `variant` 0 = it falls flat along the line from the origin to the target point, `power` = half width, and
 * leaves its shape in the floor. 1 = it splits on his back at a change of phase, 2 = he closes it over himself. `radius` is the reach of
 * the light in 1 and 2.
 */
export default preset({
  id: 'coffinlid', duration: 1.3, impactAt: 0, pool: 3,
  build(b) {
    b.strip('imprint', {
      rooted: true,
      order: 20,
      place: (c, u, v) => lift(vec3(v.sub(0.5).mul(2.4).mul(c.power), 0.02, u.mul(1.06).sub(0.03).mul(c.len)) as unknown as V3, LIFT),
      look(c, u, v) {
        const x = v.sub(0.5).mul(2.4) as F;
        const y = u.mul(1.06).sub(0.03) as F;
        const m = vec2(x.mul(c.power), y.mul(c.len)) as unknown as V2;
        const n = noise(m.mul(0.19).add(c.seed) as V2);
        // The box falls over forwards: its foot stays with him, its head lands far away.
        const d = outline(x, y.oneMinus() as F).add(n.r.sub(0.5).mul(0.07)) as F;
        const ends = ss(0, 0.015, y).mul(ss(1, 0.985, y)) as F;
        const inside = ss(0.03, -0.03, d).mul(ends) as F;
        const cool = span(c.p, 0.08, 0.72).oneMinus() as F;
        const rim = line(d, -0.02, 0.035).mul(ends).mul(n.b.mul(0.7).add(0.45)) as F;
        // The two boards of the lid leave a joint in the middle.
        const joint = line(x.add(n.b.sub(0.5).mul(0.06)) as F, 0, 0.025).mul(inside).mul(0.5) as F;
        const slap = punch(c.p, 0.012, 0.012, 0.13, 2).mul(ss(1.05, 0.7, x.abs() as F)).mul(ends) as F;
        const heat = rim.add(joint).mul(cool.pow(1.3)).mul(0.68).add(cracks(m, c.seed, cool).mul(inside).mul(cool.pow(1.5)).mul(0.5)).add(slap.mul(0.62)).clamp(0, 1) as F;
        return { glow: ramp(heat, DANGER), paint: rgb(0x0a0706), alpha: inside.mul(ss(1, 0.7, c.p)).mul(0.72) as F };
      },
    });
    b.ground('shine', {
      reach: 1,
      look(g) {
        const splits = ss(1.6, 1.4, g.variant).mul(ss(0.4, 0.6, g.variant)) as F;
        const shuts = ss(1.4, 1.6, g.variant) as F;
        // Light through the joints of a box: long bars, wide apart, that open at once and narrow again.
        const bars = ss(0.5, 0.86, noise(vec2(g.a.div(TAU).mul(3), g.seed) as V2).r).mul(ss(0.98, 0.25, g.r)).mul(ss(0.04, 0.16, g.r)) as F;
        const open = easeOut(g.p, 0, 0.12, 2).mul(span(g.p, 0.2, 0.95).oneMinus()) as F;
        const last = line(outline(g.q.x.mul(2.6) as F, g.q.y.add(0.5) as F).abs() as F, 0, 0.06).mul(ss(0, 0.02, g.q.y.add(0.5) as F)).mul(ss(1, 0.98, g.q.y.add(0.5) as F)).mul(span(g.p, 0, 0.3).oneMinus()).mul(shuts) as F;
        return { glow: ramp(bars.mul(open).mul(splits).mul(0.6).add(last.mul(0.5)).clamp(0, 1) as F, CANDLE) };
      },
    });
    b.cue(0, (i) => {
      const { x, z } = i;
      if (i.variant === 1) {
        emitRing(E.splinter, x, 2.6, z, 0.5, 34, 1, 0.8, 1.3);
        emitRing(E.wax, x, 2.4, z, 0.6, 22, 1, 0.6, 1.1);
        emitRing(E.ember, x, 2.6, z, 0.5, 26, 1, 0.7, 1.5);
        emitRing(E.dust, x, 0.15, z, 1.8, 24, 1, 0.15, 1.8);
        emitRing(E.smoke, x, 2.4, z, 0.7, 12, 0.7, 0.9, 1.6);
        ring(R.shock, x, 0.06, z, i.radius * 0.8, 0.6);
        light(x, 3, z, 0xffb860, 70, 14, 1);
        return;
      }
      if (i.variant === 2) {
        emitRing(E.dust, x, 0.12, z, 1, 26, 1, 0.12, 1.5);
        emitRing(E.smoke, x, 0.5, z, 0.7, 12, 0.3, 1, 1.2);
        emitRing(E.ember, x, 0.5, z, 0.8, 14, 0.7, 0.8, 1);
        light(x, 1, z, 0xffb860, 30, 8, 0.35);
        return;
      }
      const len = i.fx2.y;
      const n = Math.min(12, Math.round(len * 1.6));
      for (let k = 0; k < n; k++) {
        const d = ((k + 0.5) / n) * len;
        for (let side = -1; side < 2; side += 2) {
          const px = x + i.dx * d + i.dz * side * i.power * 0.8;
          const pz = z + i.dz * d - i.dx * side * i.power * 0.8;
          emit(E.dust, px, 0.12, pz, 2, i.dz * side, 0.15, -i.dx * side, 1.4);
          emit(E.stone, px, 0.1, pz, 1, i.dz * side, 0.9, -i.dx * side, 1);
          emit(E.dangerSpark, px, 0.15, pz, 1, i.dz * side, 0.4, -i.dx * side, 1);
        }
        if (k % 3 === 0) emit(E.splinter, x + i.dx * d, 0.4, z + i.dz * d, 2, 0, 1, 0, 1);
      }
      light(x + i.dx * len * 0.5, 1.5, z + i.dz * len * 0.5, 0xff8a50, 46, 9, 0.4);
      for (let d = i.power; d < len; d += 2.6) decal('crack', x + i.dx * d, z + i.dz * d, i.yaw, i.power * 1.2);
    });
    b.stream(0.02, 0.6, 26, (i) => {
      if (i.variant === 1) emitRing(E.ember, i.x, 2.2, i.z, 0.9, 1, 0.3, 1, 1.1);
      else if (i.variant === 2) emitRing(E.smoke, i.x, 0.3, i.z, 0.8, 1, 0.1, 1, 0.8);
    });
  },
});
