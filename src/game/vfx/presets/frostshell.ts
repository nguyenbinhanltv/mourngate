import { vec2, vec3 } from 'three/tsl';
import { E, R } from '../particles';
import { alignY, emitRing, FROST, line, noise, preset, ramp, rgb, ring, rng, rnd, rotY, span, ss, TAU, type Ctx, type F, type V2, type V3 } from '../shared';
import { domePoint, icy, SHELL_END } from './looks';

const SHARDS = 9;
const alive = (c: Ctx): F => ss(0, 0.22, c.t).mul(span(c.p, SHELL_END, 1).oneMinus()) as F;

/** The lasting shroud: a skin of blowing snow and nine shards of ice in orbit. */
export default preset({
  id: 'frostshell', duration: 5, impactAt: 0, pool: 2,
  build(b) {
    b.strip('snow', {
      place: (c, u, v) => domePoint(u, v, c.radius, 2.3),
      look(c, u, v) {
        const n = noise(vec2(u.mul(3).sub(c.t.mul(0.22)), v.mul(0.6).add(u).add(c.seed)) as V2);
        const band = ss(0.55, 0.85, n.b).mul(ss(1, 0.5, v)).mul(ss(0, 0.08, v));
        return { glow: ramp(band.mul(0.28).mul(alive(c)) as F, FROST), body: rgb(0xd0e4ee), alpha: band.mul(alive(c)).mul(0.24) as F };
      },
    });
    b.solid('shards', {
      geometry: 'spike', count: SHARDS,
      place(c, p, n) {
        const a = c.i.div(SHARDS).mul(TAU).sub(c.t.mul(1.5)) as F;
        const out = span(c.p, SHELL_END, 1).mul(1.6);
        const r = c.radius.mul(rnd(c.i, 1).mul(0.16).add(0.95)).add(out);
        const at = vec3(a.sin().mul(r), c.t.mul(1.6).add(c.i.mul(1.9)).sin().mul(0.14).add(rnd(c.i, 2).mul(0.9)).add(0.55), a.cos().mul(r));
        const tall = rnd(c.i, 3).mul(0.25).add(0.42).mul(alive(c));
        const tilt = vec3(0.25, 1, 0.5).normalize() as unknown as V3;
        return { p: rotY(alignY(p.sub(vec3(0, 0.45, 0)).mul(vec3(0.17, 1, 0.17)).mul(tall) as V3, tilt), a).add(at) as V3, n: rotY(alignY(n.mul(vec3(1, 0.17, 1)) as V3, tilt), a) };
      },
      look: (c, p) => icy(p, c.i, null, { color: rgb(0xa9cfe6), roughness: 0.18, emissive: ramp(p.y.clamp(0, 1).mul(0.22).add(0.16) as F, FROST) }),
    });
    b.ground('foot', {
      reach: 1.25,
      look(g) {
        const turn = g.a.div(TAU).sub(g.t.mul(0.06));
        const arcs = ss(0.42, 0.58, noise(vec2(turn.mul(2), g.seed) as V2).b);
        return { glow: ramp(line(g.r, 1, 0.025).mul(arcs).mul(0.46).add(ss(1, 0.3, g.r).mul(0.1)).mul(alive(g)) as F, FROST) };
      },
    });
    b.stream(0, SHELL_END, 9, (i) => emitRing(E.frostMote, i.x, rng.range(0.2, 1.8), i.z, i.radius, 1, 0.3, -0.1, 0.9));
    b.cue(SHELL_END, (i) => {
      ring(R.frostShock, i.x, 0.05, i.z, i.radius * 1.7, 0.3);
      emitRing(E.ice, i.x, 1.1, i.z, i.radius * 0.8, 14, 1, 0.3, 0.8);
      emitRing(E.mist, i.x, 0.6, i.z, i.radius * 0.7, 6, 1, 0.1, 0.9);
    });
  },
});
