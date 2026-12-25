import { mix, normalize, select, vec2, vec3 } from 'three/tsl';
import { E } from '../particles';
import { alignY, DANGER, decal, easeOut, emit, lift, LIFT, line, noise, preset, punch, ramp, rgb, rng, rotY, span, ss, type Ctx, type F, type V2, type V3 } from '../shared';
import { cracks } from './looks';

const LINKS = 44;
/** Progress until the eruption has reached the far end: almost at once, the whole line hurts at the same moment. */
const RUN = 0.12;
const LEAP = 0.34;

/** Serpent of chain that leaps out of the crack in arches. `s` 0..1 along the line. */
const spine = (c: Ctx, s: F): V3 => {
  const bow = s.mul(Math.PI * 3.5).sin().abs() as F;
  const up = ss(s.mul(RUN), s.mul(RUN).add(0.05) as F, c.p).mul(span(c.p, LEAP, 0.62).pow(2).oneMinus()) as F;
  const high = bow.mul(1.75).sub(0.25).mul(up).sub(up.oneMinus().mul(0.8));
  const side = s.mul(23).add(c.seed.mul(9)).sin().mul(0.2);
  return vec3(side, high, s.mul(c.len)) as unknown as V3;
};

/** Eruption along a line from the origin to the target point. `power` = half width. `variant` 1 = only a scar, for charges. */
export default preset({
  id: 'chainline', duration: 1.4, impactAt: 0, pool: 6,
  light: { color: 0xff7a3a, intensity: 40, radius: 10 },
  build(b) {
    b.strip('scar', {
      rooted: true,
      order: 20,
      place: (c, u, v) => lift(vec3(v.sub(0.5).mul(2.6).mul(c.power), 0.02, u.mul(1.04).sub(0.02).mul(c.len)) as unknown as V3, LIFT),
      look(c, u, v) {
        const m = vec2(v.sub(0.5).mul(2.6).mul(c.power), u.mul(c.len)) as unknown as V2;
        const rag = noise(m.mul(0.17).add(c.seed) as V2).r.sub(0.5) as F;
        const d = v.sub(0.5).abs().mul(2.6).add(rag.mul(0.5)) as F;
        const ends = ss(0, 0.03, u).mul(ss(1, 0.96, u));
        const reached = ss(u.mul(RUN).sub(0.01) as F, u.mul(RUN).add(0.01) as F, c.p);
        const area = ss(1.15, 0.75, d).mul(ends).mul(reached) as F;
        const cool = span(c.p, 0.1, 0.8).oneMinus() as F;
        const seam = line(v.sub(0.5).mul(2.6).add(rag.mul(0.42)).add(m.y.mul(2.1).sin().mul(0.07)) as F, 0, cool.mul(0.12).add(0.03) as F) as F;
        const heat = seam.mul(cool).mul(0.95).add(cracks(m, c.seed, cool).mul(ss(1, 0.2, d)).mul(cool.pow(1.4)).mul(0.75)).add(punch(c.p, 0.012, 0.012, 0.14, 2).mul(ss(1.1, 0, d)).mul(0.9)) as F;
        return { glow: ramp(heat.mul(area).clamp(0, 1) as F, DANGER), paint: rgb(0x0a0706), alpha: area.mul(ss(1, 0.7, c.p)).mul(0.8) as F };
      },
    });
    b.solid('chain', {
      rooted: true,
      geometry: 'link', count: LINKS, shadow: true,
      place(c, p, n) {
        const s = c.i.add(0.5).div(LINKS) as F;
        const at = spine(c, s);
        const dir = normalize(spine(c, s.add(0.012) as F).sub(spine(c, s.sub(0.012) as F))) as unknown as V3;
        const size = c.len.div(LINKS).mul(2.3).mul(ss(0.6, 0.4, c.variant)).mul(ss(1, 0.6, c.p));
        const turn = select(c.i.mod(2).lessThan(0.5), 0, Math.PI / 2) as unknown as F;
        return { p: alignY(rotY(p.mul(size) as V3, turn), dir).add(at) as V3, n: alignY(rotY(n, turn), dir) };
      },
      look: (c) => ({ color: rgb(0x2a2624), roughness: 0.45, metalness: 0.7, emissive: ramp(punch(c.p, 0.05, 0.04, 0.55, 1.3).mul(0.52) as F, DANGER) }),
    });
    b.strip('blaze', {
      rooted: true,
      count: 2,
      place(c, u, v) {
        const tall = easeOut(c.p, 0, 0.06, 2).mul(span(c.p, 0.06, 0.42).oneMinus()).mul(1.5) as F;
        const x = mix(-0.3, 0.3, c.i).mul(c.power).add(u.mul(17).add(c.i.mul(4)).sin().mul(0.12));
        return vec3(x, v.mul(tall), u.mul(c.len)) as unknown as V3;
      },
      look(c, u, v) {
        const n = noise(vec2(u.mul(c.len).mul(0.24).add(c.i.mul(0.3)), v.mul(0.5).sub(c.t.mul(1.5))) as V2);
        const heat = span(c.p, 0.02, 0.42).oneMinus().mul(ss(0, 0.03, u)).mul(ss(1, 0.97, u)).mul(ss(0.6, 0.4, c.variant)) as F;
        const fire = ss(0.35, 0.95, n.b.add(n.r.mul(0.45)).sub(v.mul(0.8)) as F).mul(heat) as F;
        return { glow: ramp(fire.mul(0.85) as F, DANGER), body: rgb(0x241713), alpha: ss(0.2, 0.6, n.r.sub(v.mul(0.4)) as F).mul(heat).mul(0.5) as F };
      },
    });
    b.cue(0, (i) => {
      const len = i.fx2.y;
      const n = Math.min(14, Math.round(len * 0.9));
      for (let k = 0; k < n; k++) {
        const d = ((k + 0.5) / n) * len;
        const x = i.x + i.dx * d;
        const z = i.z + i.dz * d;
        emit(E.dust, x, 0.15, z, 1, i.dz * (k % 2 ? 1 : -1), 0.35, -i.dx * (k % 2 ? 1 : -1), 1.2);
        emit(E.stone, x, 0.1, z, 2, 0, 1, 0, 0.9);
        if (i.variant !== 1) emit(E.dangerSpark, x, 0.2, z, 2, 0, 1, 0, 1);
      }
      for (let d = i.power; d < len; d += 2.6) decal('crack', i.x + i.dx * d, i.z + i.dz * d, i.yaw, i.power * 1.3);
    });
    b.stream(0.02, 0.6, 30, (i) => {
      const d = rng.next() * i.fx2.y;
      emit(E.dangerEmber, i.x + i.dx * d, 0.05, i.z + i.dz * d, 1, 0, 1, 0, 0.9);
    });
  },
});
