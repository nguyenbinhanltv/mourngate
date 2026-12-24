import { mix, vec2 } from 'three/tsl';
import { U } from '../../render/uniforms';
import { FROST, GOLD, line, noise, preset, ramp, ss, TAU, type F, type V2, type V3 } from '../shared';

/**
 * Faint broken arcs under the hero, 1.03 m across, always on. `power` 0.35 at rest .. 1 while empowered, `variant` = ClassId.
 * The system drives it without a timeline, so it turns with the global clock.
 */
export default preset({
  id: 'footring', duration: 1, impactAt: 0, pool: 1,
  build(b) {
    b.ground('arcs', {
      reach: 2.4,
      look(g) {
        const t = U.time as unknown as F;
        const m = g.q.length().mul(0.55) as F;
        const turn = g.a.div(TAU) as F;
        const cut = (speed: number, salt: number): F => ss(0.44, 0.56, noise(vec2(turn.mul(2).add(t.mul(speed)), salt) as V2).b);
        const strong = ss(0.4, 1, g.power);
        const arcs = line(m, 0.515, 0.012).mul(cut(0.035, 0.11)).add(line(m, 0.45, 0.007).mul(cut(-0.05, 0.43)).mul(0.8)).add(line(m, 0.57, 0.005).mul(cut(0.022, 0.77)).mul(0.6));
        const wide = line(m, 0.82, 0.014).mul(cut(-0.03, 0.29)).add(line(m, 0.95, 0.03).mul(cut(0.05, 0.6)).mul(0.5)).mul(strong).mul(0.8);
        const heat = arcs.mul(g.power.mul(0.55).add(0.18)).add(wide.mul(0.6)).add(ss(0.95, 0.1, m).mul(strong).mul(0.16)) as F;
        return { glow: mix(ramp(heat, GOLD), ramp(heat, FROST), g.variant.clamp(0, 1)) as unknown as V3 };
      },
    });
  },
});
