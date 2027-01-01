import { mix, vec2, vec3 } from 'three/tsl';
import { E } from '../particles';
import { DANGER, GOLD, easeOut, emit, emitRing, lift, LIFT, line, noise, preset, punch, ramp, rgb, ribbon, span, ss, TAU, type Ctx, type F, type V2, type V3 } from '../shared';

/** The colour of his waxed cord, on the ground (telegraphs) as in the air. */
export const CORD_WAX = 0xe2d5b0;
/** Turns of cord round his body. */
const TURNS = 3.5;

const burns = (c: Ctx, heat: F): V3 => mix(ramp(heat, DANGER), ramp(heat, GOLD), ss(-0.4, -0.6, c.variant)) as V3;

/** Progress of the snap: the cord is up and straight at once, rings and drops back to the floor. */
const UP = 0.03;
const DOWN = 0.62;

/** The cord above the ground: it rings between its nails like a string. `s` 0..1 along the line. */
const string = (c: Ctx, s: F): V3 => {
  const still = span(c.p, UP, DOWN).oneMinus() as F;
  const ends = s.mul(Math.PI).sin();
  const ring = s.mul(Math.PI * 3).sin().mul(c.t.mul(75).cos()).add(ends.mul(c.t.mul(48).sin()));
  const high = easeOut(c.p, 0, UP, 2).mul(span(c.p, 0.3, DOWN).pow(2).oneMinus()).mul(0.55);
  return vec3(ring.mul(still.pow(2)).mul(0.14), high.add(ring.mul(still.pow(2)).mul(0.07)).add(0.03), s.mul(c.len)) as unknown as V3;
};

/** The cord round his body: loose loops about the legs that close and climb. `power` 0 = they lie ready, 1 = they are drawn tight. */
const coil = (c: Ctx, s: F): V3 => {
  const turn = s.mul(TURNS * TAU).add(c.seed.mul(TAU));
  const pull = easeOut(c.p, 0, 0.12, 3).mul(c.power) as F;
  const burst = span(c.p, 0.93, 1).mul(c.power) as F;
  const slack = turn.mul(1.7).add(c.t.mul(2.4)).sin().mul(pull.oneMinus()).mul(0.13);
  // Tight, both ends run in under the loops, or it would look like a spring.
  const tucked = ss(0.09, 0, s).add(ss(0.91, 1, s)).mul(pull).mul(0.55);
  const r = c.radius.mul(pull.mul(-0.62).add(1.5).add(slack).sub(tucked).add(burst.mul(0.9)));
  // Every loop crosses the one before.
  const tilt = turn.mul(0.82).cos().mul(pull.mul(0.24).add(0.07));
  const y = s.mul(pull.mul(0.75).add(0.75)).add(pull.mul(0.3).add(0.35)).add(tilt).sub(burst.mul(0.6));
  return vec3(turn.sin().mul(r), y, turn.cos().mul(r)) as unknown as V3;
};

/**
 * Wystan's cords. `variant` 0 = the cord from the origin to the target point is pulled; `power` = half width of what it cuts. 1 = it
 * lies round his own body, `radius` = his; see `coil` for `power`. -1 = a cord of the hero (The Last Measure), which nobody has to
 * fear: it burns in the light of his steel instead of the colour of warnings.
 */
export default preset({
  id: 'cordpull', duration: 0.75, impactAt: 0, pool: 7,
  build(b) {
    b.strip('cut', {
      rooted: true,
      order: 20,
      place: (c, u, v) => lift(vec3(v.sub(0.5).mul(2.3).mul(c.power), 0.02, u.mul(c.len)) as unknown as V3, LIFT),
      look(c, u, v) {
        const m = vec2(v.sub(0.5).mul(2.3).mul(c.power), u.mul(c.len)) as unknown as V2;
        const n = noise(vec2(m.x.mul(0.5), m.y.mul(0.09)).add(c.seed) as V2);
        const d = v.sub(0.5).abs().mul(2.3) as F;
        const ends = ss(0, 0.02, u).mul(ss(1, 0.98, u)) as F;
        const area = ss(1.05, 0.85, d.add(n.r.sub(0.5).mul(0.3)) as F).mul(ends) as F;
        // The blow runs outwards from the cord to both edges of the band.
        const out = easeOut(c.p, 0, 0.14, 2);
        const sweep = line(d, out, 0.1).mul(punch(c.p, 0.01, 0.01, 0.2, 1)) as F;
        const slit = line(m.x.add(n.b.sub(0.5).mul(0.05)) as F, 0, 0.05).mul(span(c.p, 0.05, 0.7).oneMinus().pow(1.5)) as F;
        const streaks = ss(0.55, 0.9, n.b).mul(ss(1, 0.2, d)).mul(punch(c.p, 0.01, 0.01, 0.3, 2)) as F;
        const heat = sweep.mul(0.5).add(slit.mul(0.62)).add(streaks.mul(0.42)).mul(area).clamp(0, 1) as F;
        return { glow: burns(c, heat), paint: rgb(0x0c0807), alpha: area.mul(ss(0.9, 0.1, d)).mul(ss(1, 0.5, c.p)).mul(ss(0, 0.02, c.p)).mul(0.55) as F };
      },
    });
    b.strip('cord', {
      place(c, u, v) {
        const at = (s: F): V3 => {
          const line = string(c, s);
          return line.add(coil(c, s).sub(line).mul(ss(0.4, 0.6, c.variant))) as V3;
        };
        const w = ss(0.4, 0.6, c.variant).mul(0.04).add(0.09) as F;
        return ribbon(at(u.sub(0.004) as F), at(u.add(0.004) as F), v.mul(0).add(0.5) as F, v, w);
      },
      look(c, u, v) {
        const round = ss(0.5, 0.1, v.sub(0.5).abs() as F) as F;
        const twist = u.mul(c.len.mul(6).add(c.variant.mul(90))).add(v.mul(1.4)).mul(TAU).sin().mul(0.16).add(0.84) as F;
        const body = ss(0.4, 0.6, c.variant) as F;
        const there = mix(ss(0.92, 0.66, c.p), ss(0, 0.02, c.p).mul(ss(1, 0.94, c.p)), body) as F;
        // Only the cord that cuts burns, and only for the blow.
        const hot = punch(c.p, 0.01, 0.01, 0.16, 2).mul(body.oneMinus()).mul(round) as F;
        return { glow: burns(c, hot), paint: rgb(CORD_WAX, 0.62).mul(twist).mul(round.mul(0.6).add(0.4)) as V3, alpha: ss(0.5, 0.36, v.sub(0.5).abs() as F).mul(there) as F };
      },
    });
    b.cue(0, (i) => {
      if (i.variant === 1) {
        if (i.power < 1) return;
        emitRing(E.wax, i.x, 1.3, i.z, i.radius, 14, 1, 0.5, 0.8);
        emitRing(E.dust, i.x, 0.15, i.z, i.radius * 1.2, 14, -0.6, 0.4, 1.1);
        return;
      }
      const len = i.fx2.y;
      const spark = i.variant < 0 ? E.spark : E.dangerSpark;
      const n = Math.min(12, Math.round(len * 1.1));
      for (let k = 0; k < n; k++) {
        const d = ((k + 0.5) / n) * len;
        const side = k % 2 ? 1 : -1;
        const x = i.x + i.dx * d;
        const z = i.z + i.dz * d;
        emit(E.dust, x, 0.12, z, 1, i.dz * side, 0.2, -i.dx * side, 0.9);
        emit(E.stone, x, 0.1, z, 1, i.dz * side, 0.8, -i.dx * side, 0.7);
        emit(spark, x, 0.3, z, 1, i.dz * side, 0.5, -i.dx * side, 0.8);
      }
      emit(spark, i.x, 0.5, i.z, 5, i.dx, 0.4, i.dz, 0.9);
      emit(spark, i.tx, 0.5, i.tz, 5, -i.dx, 0.4, -i.dz, 0.9);
    });
  },
});
