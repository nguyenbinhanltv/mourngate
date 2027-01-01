import { mix, vec2 } from 'three/tsl';
import { LOOKS } from '../../core/looks';
import { look } from '../../render/uniforms';
import { E, R } from '../particles';
import { arcPoint, decal, easeOut, emit, GOLD, line, noise, preset, punch, ramp, rgb, ring, rng, rnd, span, ss, type F, type V2, type V3 } from '../shared';
import { cracks, flame, smear } from './looks';

const HALF = (55 * Math.PI) / 180;
const DURATION = 1.15;
const HIT = 0.2;
/** Share of the timeline the wave needs from the blade to the full reach (0.26 s in the sim). */
const RUN = 0.26 / DURATION;
/** Metres from the hero to the crest of the ring of the blow. Its light can be seen a tenth farther out (impact-ring-size). */
const BLOW = 1.65;
/** Blade reach over wave reach. */
const FROM = 0.5;
const front = (p: F): F => mix(FROM * 0.55, 1, span(p, HIT, HIT + RUN)) as unknown as F;

/** Overhead arc, a white ring where the blow lands, then low pale fire runs out in a wedge and leaves cracks. `radius` = reach. `variant` 1 = wave only. */
export default preset({
  id: 'cindercleave', duration: DURATION, impactAt: HIT, pool: 3,
  light: { color: 0xffe4bc, intensity: 54, radius: 9 },
  build(b) {
    b.ground('scar', {
      reach: 1.05,
      look(g) {
        const m = g.q.mul(g.radius) as V2;
        const edge = noise(m.mul(0.11).add(g.seed.mul(5)) as V2).r;
        const wedge = ss(HALF + 0.12, HALF - 0.12, g.a.abs().add(edge.sub(0.3).mul(0.75)) as F).mul(ss(0.12, 0.24, g.r));
        const reached = ss(0, 0.06, front(g.p).sub(g.r).add(edge.sub(0.5).mul(0.12)) as F).mul(ss(HIT - 0.01, HIT + 0.01, g.p));
        const area = wedge.mul(reached).mul(ss(1.02, 0.92, g.r.add(edge.mul(0.1)) as F)) as F;
        const cool = span(g.p, g.r.mul(RUN * 0.9).add(HIT) as F, 0.7).oneMinus() as F;
        const lit = cracks(m, g.seed, cool);
        const heat = lit.mul(cool.pow(2.4)).mul(0.85).add(punch(g.p, HIT + 0.02, 0.02, 0.5, 3).mul(edge).mul(0.12)).mul(area) as F;
        return { glow: ramp(heat, GOLD).mul(0.45) as V3, paint: rgb(0x0b0908), alpha: area.mul(ss(1, 0.7, g.p)).mul(mix(0.72, 0.36, look('scorch'))) as F };
      },
    });
    b.strip('blade', {
      place: (c, u, v) => arcPoint(u.sub(0.5).mul(2 * HALF * 1.25) as F, mix(c.radius.mul(FROM * 0.36), c.radius.mul(FROM * 1.05), v) as F, u.oneMinus().mul(1.5).add(0.45) as F, 0),
      look(c, u, v) {
        const on = ss(0.6, 0.4, c.variant);
        return smear(u, v, easeOut(c.p, HIT - 0.07, HIT + 0.05, 2).mul(1.05) as F, 0.95, ss(HIT + 0.13, HIT + 0.03, c.p).mul(on).mul(look('ribbon').oneMinus()) as F, c.seed, GOLD, 0x8a7a70);
      },
    });
    b.strip('wave', {
      rooted: true,
      count: 2,
      place(c, u, v) {
        const lag = c.i.mul(0.055);
        const r = front(c.p).sub(lag).mul(c.radius);
        const a = u.sub(0.5).mul(2 * HALF).mul(c.i.mul(-0.05).add(1));
        const tall = ss(HIT, HIT + 0.06, c.p).mul(rnd(c.i, 3).mul(0.4).add(1.15)).mul(ss(0, 0.1, u)).mul(ss(1, 0.9, u));
        return arcPoint(a as F, r.sub(v.mul(tall).mul(0.35)) as F, v.mul(tall) as F, 0);
      },
      look(c, u, v) {
        const heat = ss(HIT, HIT + 0.02, c.p).mul(span(c.p, HIT + RUN * 0.6, HIT + RUN + 0.12).oneMinus()).mul(0.86) as F;
        const fire = flame(u.mul(2.4).add(c.i.mul(0.31)) as F, v, c.t, c.seed.add(c.i.mul(0.37)) as F, heat, GOLD, 0x3a2f2a);
        // The ring of the blow is the bright part: the wave crosses half the picture, and the pack inside has to stay readable.
        return { ...fire, glow: fire.glow!.mul(0.07) as V3 };
      },
    });
    b.ground('front', {
      reach: 1.1, order: 22,
      look(g) {
        const f = front(g.p);
        const wedge = ss(HALF + 0.05, HALF - 0.15, g.a.abs() as F);
        const on = ss(HIT, HIT + 0.02, g.p).mul(span(g.p, HIT + RUN * 0.8, HIT + RUN + 0.1).oneMinus());
        const n = noise(vec2(g.a.mul(0.4), g.r.mul(0.6).add(g.seed)) as V2).b;
        return { glow: ramp(line(g.r, f, 0.022).mul(n.mul(0.5).add(0.3)).mul(wedge).mul(on) as F, GOLD).mul(0.17) as V3 };
      },
    });
    b.cue(HIT, (i) => {
      if (i.variant < 0.5) {
        if (LOOKS.hollow) ring(R.goldOpen, i.x, 0.05, i.z, BLOW, 0.21);
        else {
          ring(R.gold, i.x, 0.05, i.z, 1.45, 0.21);
          ring(R.goldFlash, i.x, 0.04, i.z, 1.16, 0.16);
        }
      }
      for (let k = 0; k < 5; k++) {
        const a = i.yaw + (k / 4 - 0.5) * 1.7;
        const r = i.radius * (0.35 + (k % 2) * 0.12);
        emit(E.spark, i.x + Math.sin(a) * r, 0.5, i.z + Math.cos(a) * r, 4, Math.sin(a), 0.5, Math.cos(a), 1.1);
        emit(E.stone, i.x + Math.sin(a) * r, 0.1, i.z + Math.cos(a) * r, 2, Math.sin(a), 0.9, Math.cos(a), 0.7);
      }
    });
    b.stream(HIT, HIT + RUN + 0.03, 150, (i) => {
      const k = Math.min(1, (i.fx.x - HIT) / RUN);
      const a = i.yaw + (rng.next() - 0.5) * 1.8;
      const r = i.radius * (FROM * 0.6 + (1 - FROM * 0.6) * k);
      const x = i.x + Math.sin(a) * r;
      const z = i.z + Math.cos(a) * r;
      const roll = rng.next();
      if (roll < 0.35) emit(E.ember, x, 0.3, z, 1, Math.sin(a), 1, Math.cos(a), 1.2);
      else if (roll < 0.6) emit(E.smoke, x, 0.4, z, 1, Math.sin(a) * 0.5, 1, Math.cos(a) * 0.5, 1.2);
      else emit(E.fire, x, 0.25, z, 1, Math.sin(a), 0.7, Math.cos(a), 0.9);
    });
    b.stream(HIT + RUN, 0.75, 26, (i) => {
      const a = i.yaw + (rng.next() - 0.5) * 1.8;
      const r = i.radius * rng.range(0.35, 0.98);
      emit(E.ember, i.x + Math.sin(a) * r, 0.1, i.z + Math.cos(a) * r, 1, 0, 1, 0, 0.9);
    });
    b.cue(HIT + RUN, (i) => {
      for (let k = -1; k <= 1; k++) {
        const a = i.yaw + k * 0.55;
        decal('scorch', i.x + Math.sin(a) * i.radius * 0.72, i.z + Math.cos(a) * i.radius * 0.72, a, i.radius * 0.36);
      }
    });
  },
});
