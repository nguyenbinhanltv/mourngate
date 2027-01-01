import { mix, vec2 } from 'three/tsl';
import { U } from '../../render/uniforms';
import { FROST, GOLD, line, noise, Order, preset, ramp, rgb, ss, TAU, type F, type Ground, type V2, type V3 } from '../shared';

/** Radius to trigger it with, metres. */
export const RING_SIZE = 0.55;

/**
 * While he may give the Answer (`len` = share of the time that is left) a gold band lies outside of the arcs and runs down
 * like a clock. The gap opens on the side of the camera, where nobody hides it, and its end burns. Gold for both heroes:
 * the arcs of the second one are white on white snow.
 */
const clock = (g: Ground, m: F): V3 => {
  const late = g.a.div(TAU).fract().sub(g.len.oneMinus()) as F;
  const band = ss(0.055, 0.03, m.sub(0.76).abs() as F);
  const end = line(m, 0.76, 0.05).mul(line(late, 0.012, 0.016)).mul(2.4);
  const heat = band.mul(ss(-0.004, 0.004, late).mul(0.94).add(0.06)).add(line(m, 0.76, 0.13).mul(ss(-0.01, 0.02, late)).mul(0.14)).add(end);
  return rgb(0xffb252, 1.5).mul(heat).mul(ss(0, 0.02, g.len)) as unknown as V3;
};

/**
 * Faint broken arcs under the hero, 1.03 m across, always on. `power` 0.35 at rest .. 1 while empowered, `variant` = ClassId.
 * The system drives it without a timeline: it turns with the global clock, and its progress says how much the bodies
 * between him and the camera hide him. Then the ring shows through them, so the player never loses his place in a crowd.
 */
export default preset({
  id: 'footring', duration: 1, impactAt: 0, pool: 1,
  build(b) {
    b.ground('arcs', {
      reach: 2.4,
      look(g) {
        const t = U.time as unknown as F;
        const m = g.q.length().mul(RING_SIZE) as F;
        const turn = g.a.div(TAU) as F;
        const cut = (speed: number, salt: number): F => ss(0.44, 0.56, noise(vec2(turn.mul(2).add(t.mul(speed)), salt) as V2).b);
        const strong = ss(0.4, 1, g.power);
        const arcs = line(m, 0.515, 0.012).mul(cut(0.035, 0.11)).add(line(m, 0.45, 0.007).mul(cut(-0.05, 0.43)).mul(0.8)).add(line(m, 0.57, 0.005).mul(cut(0.022, 0.77)).mul(0.6));
        const wide = line(m, 0.82, 0.014).mul(cut(-0.03, 0.29)).add(line(m, 0.95, 0.03).mul(cut(0.05, 0.6)).mul(0.5)).mul(strong).mul(0.8);
        const heat = arcs.mul(g.power.mul(0.55).add(0.18)).add(wide.mul(0.6)).add(ss(0.95, 0.1, m).mul(strong).mul(0.16)) as F;
        return { glow: mix(ramp(heat, GOLD), ramp(heat, FROST), g.variant.clamp(0, 1)).add(clock(g, m)) as unknown as V3 };
      },
    });
    b.ground('found', {
      reach: 2.4, order: Order.particles + 1, covered: true,
      look(g) {
        const m = g.q.length().mul(RING_SIZE) as F;
        // Open at the back, where his own legs stand in front of it.
        const heat = line(m, 0.515, 0.03).add(ss(0.52, 0.2, m).mul(0.05)).mul(ss(-0.8, -0.35, g.q.y)).mul(g.p).mul(0.78) as F;
        return { glow: mix(ramp(heat, GOLD), ramp(heat, FROST), g.variant.clamp(0, 1)).add(clock(g, m).mul(0.6)) as unknown as V3 };
      },
    });
  },
});
