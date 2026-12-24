import { vec2, vec3 } from 'three/tsl';
import { E, R } from '../particles';
import { emit, emitRing, GOLD, line, noise, preset, ramp, ring, rng, rotX, rotY, span, ss, TAU, type Ctx, type F, type V2, type V3 } from '../shared';
import { domePoint, plates, SHELL_END } from './looks';

const BELLS = 3;
const alive = (c: Ctx): F => ss(0, 0.22, c.t).mul(span(c.p, SHELL_END, 1).oneMinus()) as F;
const size = (c: Ctx): F => span(c.p, SHELL_END, 1).mul(0.35).add(1).mul(c.radius) as F;

/** The lasting ward: leaded plates with nail marks that turn against each other, and three small bells in orbit. */
export default preset({
  id: 'wardshell', duration: 5, impactAt: 0, pool: 2,
  build(b) {
    b.strip('shell', {
      place: (c, u, v) => domePoint(u, v, size(c), 2.35),
      look(c, u, v) {
        const p = domePoint(u, v, size(c), 2.35);
        const k = plates(u, v, p, c.t.mul(0.28) as F, c.seed, span(c.p, SHELL_END, 1).mul(0.6).add(0.42) as F);
        const sweep = line(v, c.t.mul(0.45).fract().mul(1.3).sub(0.15) as F, 0.1).mul(0.35);
        const burst = ss(SHELL_END, SHELL_END + 0.012, c.p).mul(span(c.p, SHELL_END, 1).oneMinus()).mul(0.4);
        const heat = k.line.mul(k.rim.mul(0.45).add(0.27).add(sweep).add(burst)).add(k.rim.mul(0.16)).add(k.face.mul(0.05)).mul(alive(c)).mul(ss(1, 0.82, v));
        return { glow: ramp(heat as F, GOLD) };
      },
    });
    b.ghost('bells', {
      geometry: 'bell', count: BELLS,
      place(c, p, n) {
        const a = c.i.div(BELLS).mul(TAU).add(c.t.mul(1.15)) as F;
        const swing = c.t.mul(5).add(c.i.mul(2)).sin().mul(0.32) as F;
        const r = size(c).mul(1.06);
        const at = vec3(a.sin().mul(r), c.t.mul(1.7).add(c.i.mul(2)).sin().mul(0.1).add(1), a.cos().mul(r));
        return { p: rotY(rotX(p.mul(0.34) as V3, swing), a).add(at) as V3, n: rotY(rotX(n, swing), a) };
      },
      look: (c, _p, f) => ({ glow: ramp(f.oneMinus().pow(1.5).mul(0.6).add(0.2).mul(alive(c)) as F, GOLD) }),
    });
    b.ground('foot', {
      reach: 1.25,
      look(g) {
        const turn = g.a.div(TAU).add(g.t.mul(0.05));
        const arcs = ss(0.42, 0.56, noise(vec2(turn.mul(2), g.seed) as V2).b);
        const outer = line(g.r, 1, 0.025).mul(arcs).mul(0.5);
        const inner = line(g.r, 0.84, 0.014).mul(ss(0.5, 0.6, turn.mul(-9).fract().sub(0.5).abs().add(0.25) as F)).mul(0.36);
        return { glow: ramp(outer.add(inner).add(ss(1, 0.3, g.r).mul(0.09)).mul(alive(g)) as F, GOLD) };
      },
    });
    b.stream(0, SHELL_END, 7, (i) => emitRing(E.holyMote, i.x, rng.range(0.1, 1.6), i.z, i.radius, 1, 0.2, 0.8, 0.8));
    b.cue(SHELL_END, (i) => {
      ring(R.shock, i.x, 0.05, i.z, i.radius * 1.7, 0.3);
      emitRing(E.spark, i.x, 1.1, i.z, i.radius * 0.8, 14, 1, 0.3, 0.8);
      emit(E.holyMote, i.x, 1, i.z, 14, 0, 1, 0, 1);
    });
  },
});
