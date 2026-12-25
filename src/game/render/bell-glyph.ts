import { Color, type Node } from 'three/webgpu';
import { float, fract, mix, select, smoothstep, vec2, vec3 } from 'three/tsl';
import { BellRule } from '../core/ids';
import { BELL } from '../sim/tuning';
import { BELL_LIGHT } from './bell-look';
import { U } from './uniforms';

type F = Node<'float'>;
type V2 = Node<'vec2'>;
type V3 = Node<'vec3'>;

const TURN = Math.PI * 2;
/** The last seconds of a rule, in which its sign grows thin and beats. */
export const LAST_SECONDS = 3;
/** Beads per ring. */
const LANES = 14;

const _c = new Color();
const light = (rule: number): V3 => {
  _c.setHex(BELL_LIGHT[rule]!);
  return vec3(_c.r, _c.g, _c.b);
};
/** Light of a rule in linear colour. */
export const bellTone = (rule: F): V3 =>
  select(rule.lessThan(0.5), light(BellRule.Dead), select(rule.lessThan(1.5), light(BellRule.Vow), select(rule.lessThan(2.5), light(BellRule.Step), light(BellRule.Far)))) as V3;

/**
 * The sign of a rule as thin lines on the ground, 0..1. `q` runs along the ground with +y away from the camera, its unit is
 * the radius of the circle. `yaw`: where the needle points or the hero goes. `left`: share of the time that is left; it is
 * also the length of the circle. Each rule has a motion of its own, so it can be told without its colour:
 * beads that run outwards, two arcs that swing against each other, a wake behind his way, a needle.
 */
export function bellLines(q: V2, rule: F, yaw: F, left: F): F {
  const t = U.time as unknown as F;
  const r = q.length().max(1e-4) as F;
  const thin = smoothstep(float(0), float(LAST_SECONDS / BELL.seconds), left).mul(0.4).add(0.6) as F;
  const stroke = (d: F, w: number): F => smoothstep(thin.mul(w), thin.mul(w * 0.25), d.abs()) as F;
  /** Turns, 0 along +z like a yaw. */
  const at = q.x.atan(q.y.negate()).div(TURN) as F;
  const from = (turn: F): F => fract(at.sub(turn).add(0.5)).sub(0.5) as F;

  const rest = stroke(r.sub(1) as F, 0.022).mul(smoothstep(left.add(0.004), left.sub(0.004), from(float(0.5) as F).add(0.5))).mul(0.55);

  // Runs from the hero to the circle in 1.1 s, a new ring of beads every 0.37 s.
  const flow = r.sub(0.34).div(0.3).sub(t.mul(2.7)) as F;
  const bead = vec2(fract(at.mul(LANES)).sub(0.5).div(LANES).mul(TURN).mul(r), fract(flow).sub(0.5).mul(0.3)).length() as F;
  const beads = stroke(bead, 0.075).mul(smoothstep(float(0.36), float(0.6), r)).mul(smoothstep(float(1.22), float(1), r));

  const swing = t.mul(TURN / 2.2).sin().mul(0.2) as F;
  const arc = (side: number, radius: number): F => {
    const a = from(swing.mul(side).add(0.25 * side) as F).abs() as F;
    return stroke(r.sub(radius) as F, 0.07).mul(smoothstep(float(0.13), float(0.02), a)) as F;
  };
  const arcs = arc(1, 0.92).add(arc(-1, 1.08));

  const behind = from(yaw.div(TURN).add(0.5) as F).abs() as F;
  const wave = fract(r.sub(0.62).div(0.22).sub(t.mul(1.7))).sub(0.5).mul(0.22) as F;
  const wake = stroke(wave, 0.05).mul(smoothstep(float(0.17), float(0.06), behind)).mul(smoothstep(float(0.62), float(0.78), r)).mul(smoothstep(float(1.24), float(0.95), r));

  const way = vec2(yaw.sin(), yaw.cos().negate());
  const along = q.dot(way) as F;
  const across = q.x.mul(way.y).sub(q.y.mul(way.x)).abs() as F;
  const blade = smoothstep(float(0), float(0.02), along.sub(1.2).mul(-0.2).sub(across)).mul(smoothstep(float(0.62), float(0.68), along));
  const hours = smoothstep(float(0.03), float(0.012), fract(at.mul(12).add(0.5)).sub(0.5).abs().div(12).mul(TURN).mul(r)).mul(smoothstep(float(0.86), float(0.89), r)).mul(smoothstep(float(1), float(0.97), r));
  const needle = blade.mul(1.2).add(hours.mul(0.5));

  const sign = select(rule.lessThan(0.5), beads, select(rule.lessThan(1.5), arcs, select(rule.lessThan(2.5), wake, needle)));
  return rest.add(sign) as F;
}

/** Colour of a line: its middle goes towards white, or the violet would drown on dark stone. */
export const bellGlow = (lines: F, rule: F): V3 => mix(bellTone(rule), vec3(1), lines.min(1).pow(3).mul(0.22)).mul(lines) as V3;
