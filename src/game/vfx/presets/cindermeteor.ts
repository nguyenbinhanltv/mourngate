import { mix, vec2, vec3 } from 'three/tsl';
import { E, R } from '../particles';
import { DANGER, decal, easeIn, emit, emitRing, line, noise, preset, punch, ramp, rgb, ribbon, ring, rnd, rotX, rotY, span, ss, type F, type V2, type V3 } from '../shared';
import { look as on } from '../../render/uniforms';
import { LOOKS } from '../../core/looks';
import { ball, charred, cracks, flame } from './looks';

const HIT = 0.36;
const LUMPS = 4;
/** Where it enters, relative to the target: up and to the side, so that the streak crosses the screen. */
const FROM = [-4.6, 13, -3.2] as const;
const body = (p: F): V3 => mix(vec3(...FROM), vec3(0, 0.25, 0), easeIn(p, 0, HIT, 1.25)) as unknown as V3;

/** A clod of burning wax falls for 0.4 s and bursts: flash, fire, soot, glowing cracks. */
export default preset({
  id: 'cindermeteor', duration: 1.25, impactAt: HIT, pool: 8,
  light: { color: 0xff7a34, intensity: 70, radius: 10 },
  build(b) {
    b.strip('trail', {
      place: (c, u, v) => ribbon(body(c.p), body(c.p.sub(0.2).max(0) as F), u, v, u.mul(-0.6).add(1.25) as F),
      look(c, u, v) {
        const n = noise(vec2(u.mul(1.2).sub(c.p.mul(4)), v.mul(0.35).add(c.seed)) as V2).b;
        const d = v.sub(0.5).abs().mul(2) as F;
        const on = ss(HIT + 0.012, HIT, c.p).mul(ss(0, 0.04, c.p));
        const heat = ss(1, 0, d.add(n.mul(0.5)).add(u.mul(0.35)) as F).mul(u.oneMinus()).mul(on) as F;
        return { glow: ramp(heat, DANGER), body: rgb(0x2a1a14), alpha: ss(1, 0.2, d.add(n.mul(0.4)) as F).mul(u.oneMinus()).mul(on).mul(0.45) as F };
      },
    });
    b.solid('clod', {
      geometry: 'spike', count: LUMPS, shadow: true,
      place(c, p, n) {
        const spin = c.p.mul(14).add(c.i.mul(1.57)) as F;
        const size = ss(HIT + 0.004, HIT - 0.004, c.p).mul(rnd(c.i, 1).mul(0.14).add(0.3));
        const q = p.sub(vec3(0, 0.4, 0)) as V3;
        return { p: rotX(rotY(q, c.i.mul(1.7) as F), spin).mul(size).add(body(c.p)) as V3, n: rotX(rotY(n, c.i.mul(1.7) as F), spin) };
      },
      look(c, p) {
        // A black crust that the fire shows through. Glowing all over, it was an orange block without a shape.
        const n = noise(vec2(p.x.add(p.y.mul(0.7)).add(c.i.mul(0.37)), p.z.sub(p.y.mul(0.5))).mul(0.55) as V2);
        const split = ss(0.085, 0.01, n.r.sub(0.5).abs() as F).max(ss(0.05, 0, n.g.sub(0.5).abs() as F)) as F;
        const even = rnd(c.i, 2).mul(0.25).add(0.45) as F;
        return { color: rgb(0x2a1a12), roughness: 0.9, emissive: ramp(mix(even, split.mul(0.62).add(0.1), on('clods')) as F, DANGER) };
      },
    });
    b.ground('burst', {
      reach: 1.2,
      look(g) {
        const m = g.q.mul(g.radius) as V2;
        const rag = noise(m.mul(0.16).add(g.seed) as V2).r.sub(0.5) as F;
        const k = ss(HIT - 0.004, HIT + 0.004, g.p);
        const f = ss(HIT, HIT + 0.05, g.p);
        const area = ss(f.mul(1.04) as F, f.mul(0.72) as F, g.r.add(rag.mul(0.4)) as F).mul(k) as F;
        const cool = span(g.p, HIT + 0.03, 0.9).oneMinus() as F;
        const net = cracks(m, g.seed, cool).mul(area) as F;
        const char = charred(m, g.r, g.a, g.seed, net);
        const heat = net.mul(cool.pow(1.4)).mul(0.85).add(punch(g.p, HIT + 0.008, 0.008, HIT + 0.14, 2).mul(ss(1.05, 0, g.r))).add(line(g.r, f, 0.05).mul(punch(g.p, HIT + 0.01, 0.01, HIT + 0.16, 1)).mul(0.6));
        const cover = mix(area.mul(0.85), char.cover.mul(ss(0, 0.9, f)).mul(k), on('charred'));
        return { glow: ramp(heat.clamp(0, 1) as F, DANGER), paint: mix(rgb(0x0a0706), char.paint, on('charred')) as V3, alpha: cover.mul(ss(1, 0.72, g.p)) as F };
      },
    });
    b.card('column', {
      width: (c) => c.radius.mul(1.5) as F, height: (c) => ss(HIT, HIT + 0.05, c.p).mul(c.radius).mul(1.5) as F,
      look(c, x, y) {
        const heat = ss(HIT, HIT + 0.01, c.p).mul(span(c.p, HIT + 0.03, HIT + 0.32).oneMinus()).mul(ss(1, 0.35, x.abs().add(y.mul(0.3)) as F)) as F;
        const f = flame(x.mul(0.6) as F, y, c.t, c.seed, heat, DANGER, 0x2a1a14);
        return { ...f, glow: f.glow!.add(ramp(ball(x, y.mul(1.2) as F, c.t, c.seed).mul(punch(c.p, HIT + 0.01, 0.01, HIT + 0.12, 2)) as F, DANGER)) as V3 };
      },
    });
    b.stream(0.05, HIT, 60, (i) => {
      const k = Math.pow(i.fx.x / HIT, 1.25);
      emit(E.dangerEmber, i.x + FROM[0] * (1 - k), 0.25 + (FROM[1] - 0.25) * (1 - k), i.z + FROM[2] * (1 - k), 1, 0, 1, 0, 0.9);
    });
    b.cue(HIT, (i) => {
      const k = Math.sqrt(i.radius / 2.2);
      ring(R.dangerFlash, i.x, 0.05, i.z, i.radius * 0.9, 0.2);
      emitRing(E.dangerFire, i.x, 0.3, i.z, i.radius * 0.3, 9, 1, 0.7, 1.35 * k);
      emitRing(E.dangerSpark, i.x, 0.3, i.z, i.radius * 0.2, 18, 1, 0.9, 1.1 * k);
      emitRing(E.stone, i.x, 0.1, i.z, i.radius * 0.3, 10, 0.8, 1, k);
      emitRing(E.dust, i.x, 0.15, i.z, i.radius * 0.7, 8, 1, 0.2, 1.1 * k);
      decal('scorch', i.x, i.z, i.yaw, i.radius * 1.05);
    });
    b.cue(HIT + 0.05, (i) => emitRing(E.soot, i.x, 0.6, i.z, i.radius * 0.35, LOOKS.charred ? 4 : 9, 0.7, 1, LOOKS.charred ? 0.85 : 1.3));
    b.stream(HIT + 0.02, 0.85, 26, (i) => emitRing(E.dangerEmber, i.x, 0.1, i.z, i.radius * 0.45, 1, 0.2, 1, 1));
  },
});
