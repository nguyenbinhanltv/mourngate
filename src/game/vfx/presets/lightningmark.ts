import { mix, vec2, vec3 } from 'three/tsl';
import { E, R } from '../particles';
import { DANGER, decal, emitRing, line, noise, noiseV, preset, punch, ramp, rgb, ribbon, ring, rnd, span, ss, type Ctx, type F, type V2, type V3 } from '../shared';
import { look as on } from '../../render/uniforms';
import { charred, cracks } from './looks';

const HIT = 0.62;
const BOLTS = 3;
const TOP = 11;

const jag = (c: Ctx, u: F): V3 => {
  const step = c.t.mul(24).floor();
  const n = noiseV(vec2(u.mul(0.55).add(c.i.mul(0.31)), step.mul(0.137).add(c.seed)) as V2);
  const m = noiseV(vec2(u.mul(1.9).add(c.i.mul(0.17)), step.mul(0.071).add(c.seed)) as V2);
  const free = u.mul(u.oneMinus()).mul(4).min(1);
  return vec3(n.r.sub(0.5).mul(3).add(m.b.sub(0.5).mul(0.9)).mul(free), 0, n.b.sub(0.5).mul(1.8).mul(free)) as unknown as V3;
};

/** Stormcaller mark: sparks gather, then forked bolts strike. Red-orange edge, white core. */
export default preset({
  id: 'lightningmark', duration: 1.5, impactAt: HIT, pool: 8,
  light: { color: 0xffb088, intensity: 85, radius: 11 },
  build(b) {
    b.strip('bolts', {
      count: BOLTS,
      place(c, u, v) {
        const a = c.i.mul(2.1).add(c.seed.mul(6));
        const branch = ss(0, 1, c.i);
        const foot = vec3(a.sin().mul(branch).mul(c.radius).mul(0.7), 0, a.cos().mul(branch).mul(c.radius).mul(0.7)) as unknown as V3;
        const top = vec3(a.cos().mul(1.4), TOP, -2.4) as unknown as V3;
        const wide = mix(0.75, 0.42, branch).mul(ss(HIT - 0.005, HIT, c.p));
        const p = ribbon(foot, top, u, v, wide as F);
        return p.add(jag(c, u)) as V3;
      },
      look(c, u, v) {
        const d = v.sub(0.5).abs().mul(2) as F;
        const flick = rnd(c.t.mul(30).floor().add(c.i) as F, 3).mul(0.5).add(0.5);
        const life = punch(c.p, HIT + 0.004, 0.004, HIT + 0.17, 1.2).mul(flick) as F;
        const heat = line(d, 0, 0.12).mul(1).add(ss(0.9, 0, d).mul(0.36)).mul(life).mul(ss(1, 0.7, u));
        return { glow: ramp(heat.clamp(0, 1) as F, DANGER) };
      },
    });
    b.ground('burn', {
      look(g) {
        const m = g.q.mul(g.radius) as V2;
        const rag = noise(m.mul(0.2).add(g.seed) as V2).r.sub(0.5);
        const k = ss(HIT - 0.003, HIT, g.p);
        const cool = span(g.p, HIT + 0.02, 0.98).oneMinus() as F;
        const area = ss(1, 0.6, g.r.add(rag.mul(0.5)) as F).mul(k) as F;
        const net = cracks(m.mul(1.6) as V2, g.seed, cool).mul(area) as F;
        const char = charred(m, g.r, g.a, g.seed, net);
        const heat = net.mul(cool.pow(1.5)).mul(0.8).add(punch(g.p, HIT + 0.005, 0.005, HIT + 0.12, 2).mul(ss(1, 0, g.r)));
        return { glow: ramp(heat.clamp(0, 1) as F, DANGER), paint: mix(rgb(0x0a0706), char.paint, on('charred')) as V3, alpha: mix(area.mul(0.75), char.cover.mul(k), on('charred')).mul(ss(1, 0.85, g.p)) as F };
      },
    });
    b.stream(0, HIT, 22, (i) => emitRing(E.dangerSpark, i.x, 0.1, i.z, i.radius * 0.6, 1, -0.4, 1, 0.45));
    b.cue(HIT, (i) => {
      ring(R.dangerFlash, i.x, 0.05, i.z, i.radius, 0.16);
      emitRing(E.dangerSpark, i.x, 0.2, i.z, 0.2, 20, 1, 0.8, 1.1);
      emitRing(E.stone, i.x, 0.1, i.z, 0.3, 8, 0.8, 1, 0.8);
      emitRing(E.dust, i.x, 0.15, i.z, i.radius * 0.5, 6, 1, 0.2, 1);
      decal('scorch', i.x, i.z, i.yaw, i.radius * 0.8);
    });
  },
});
