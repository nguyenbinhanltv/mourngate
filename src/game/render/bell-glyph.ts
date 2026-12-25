import { Color, type Node } from 'three/webgpu';
import { float, fract, mix, select, smoothstep, vec2, vec3 } from 'three/tsl';
import { BellRule } from '../core/ids';
import { BELL } from '../sim/tuning';
import { BELL_LIGHT } from './bell-look';
import { U } from './uniforms';

type F = Node<'float'>;
type V2 = Node<'vec2'>;
type V3 = Node<'vec3'>;
/** x = light, y = the dark bed it lies in, 0..1 each. Without the bed a pale line is lost on snow. */
export type Line = V2;

const TURN = Math.PI * 2;
/** The last seconds of a rule: three pieces of the circle are left, and one goes with each of them. */
export const LAST_SECONDS = 3;
/** Beads per ring. */
const LANES = 14;
/** How far the bed reaches past its line. */
const BED = 0.06;

/** The dead he has gathered burn side by side in front of the hero, where his body hides none: radius of their middle, turns from one to the next, radius of a flame and how far its tip stands out. */
const FLAME = { at: 1.1, pitch: 0.086, r: 0.1, tip: 0.24 } as const;
/** A sign without places for the dead: that of a bell which still waits. */
export const NO_PLACES = -1;

const _c = new Color();
const light = (rule: number): V3 => {
  _c.setHex(BELL_LIGHT[rule]!);
  return vec3(_c.r, _c.g, _c.b);
};
/** Light of a rule in linear colour. */
export const bellTone = (rule: F): V3 =>
  select(rule.lessThan(0.5), light(BellRule.Dead), select(rule.lessThan(1.5), light(BellRule.Vow), select(rule.lessThan(2.5), light(BellRule.Step), light(BellRule.Far)))) as V3;

const time = (): F => U.time as unknown as F;
/** A line of half width `w`, `d` away from its middle. */
export const stroke = (d: F, w: number | F): Line => {
  const half = (typeof w === 'number' ? float(w) : w) as F;
  return vec2(smoothstep(half, half.mul(0.35), d.abs()), smoothstep(half.add(BED), half.mul(0.8), d.abs())) as Line;
};
export const join = (a: Line, b: Line): Line => vec2(a.x.add(b.x), a.y.max(b.y)) as Line;
export const only = (line: Line, where: F): Line => line.mul(where) as Line;

/** What is left of the rule as a circle, and as three pieces that are counted down at the end. `at` in turns. */
function circle(r: F, at: F, left: F): Line {
  const turn = fract(at) as F;
  const long = only(stroke(r.sub(1) as F, 0.032), smoothstep(left.add(0.004), left.sub(0.004), turn).mul(0.7) as F);
  const seconds = left.mul(BELL.seconds) as F;
  const beat = fract(seconds).pow(2).mul(U.flashes) as F;
  const piece = turn.mul(LAST_SECONDS).floor() as F, along = fract(turn.mul(LAST_SECONDS)) as F;
  const stands = seconds.sub(piece).clamp(0, 1).mul(0.88).add(0.06) as F;
  const pieces = only(stroke(r.sub(1) as F, beat.mul(0.045).add(0.055) as F), smoothstep(float(0.05), float(0.065), along).mul(smoothstep(stands, stands.sub(0.015), along)).mul(beat.mul(0.6).add(1)) as F);
  // With each of them a ring closes on him.
  const closing = only(stroke(r.sub(fract(seconds).mul(0.2).add(1.02)) as F, 0.022), beat.mul(0.9) as F);
  return select(seconds.lessThan(LAST_SECONDS), join(pieces, closing), long) as Line;
}

/** Beads that run from the hero to the circle in 0.9 s, a new ring of them every 0.37 s. */
function beads(r: F, at: F): Line {
  const flow = r.sub(0.34).div(0.3).sub(time().mul(2.7)) as F;
  const bead = vec2(fract(at.mul(LANES)).sub(0.5).div(LANES).mul(TURN).mul(r), fract(flow).sub(0.5).mul(0.3)).length() as F;
  return only(stroke(bead, 0.06), smoothstep(float(0.36), float(0.6), r).mul(smoothstep(float(0.96), float(0.84), r)) as F);
}

/** The dead he has gathered: a dot for each that finds room, a flame in its place once he is there. When all of them are, they flare up together. */
function flames(r: F, at: F, dead: F): Line {
  const { most } = BELL.dead;
  const place = at.div(FLAME.pitch).add(most / 2) as F;
  const x = fract(place).sub(0.5).mul(FLAME.pitch * TURN * FLAME.at) as F;
  const lick = time().mul(5).add(place.floor().mul(2.3)).sin().mul(0.03) as F;
  const y = r.sub(FLAME.at) as F;
  // A drop: round towards him, and outwards it narrows to a tip that licks to and fro.
  const out = y.div(FLAME.tip).clamp(0, 1) as F;
  const drop = vec2(x.sub(lick.mul(out)).div(out.mul(0.85).oneMinus()), y.min(0).add(y.sub(FLAME.tip).max(0).mul(4))).length() as F;
  const full = smoothstep(float(most - 0.5), float(most - 0.4), dead) as F;
  // Larger once all are there, and with a breath for whoever does not mind flashes.
  const flare = full.mul(time().mul(TURN * 1.2).sin().mul(0.5).add(0.5).mul(U.flashes).mul(0.025).add(0.03)) as F;
  const flame = vec2(smoothstep(flare.add(FLAME.r), flare.add(FLAME.r - 0.035), drop).mul(full.mul(0.35).add(1)), smoothstep(float(FLAME.r + BED), float(FLAME.r - 0.01), drop));
  const room = stroke(vec2(x, y).length() as F, 0.035);
  const within = smoothstep(float(-0.01), float(0.01), place).mul(smoothstep(float(most + 0.01), float(most - 0.01), place)).mul(smoothstep(float(-0.5), float(-0.4), dead));
  return only(mix(room.mul(vec2(0.55, 1)), flame, smoothstep(dead.add(0.01), dead.sub(0.01), place)) as Line, within as F);
}

/** Two arcs that swing against each other. */
function arcs(r: F, from: (turn: F) => F): Line {
  const swing = time().mul(TURN / 2.2).sin().mul(0.2) as F;
  const arc = (side: number, radius: number): Line => only(stroke(r.sub(radius) as F, 0.065), smoothstep(float(0.14), float(0.05), from(swing.mul(side).add(0.25 * side) as F).abs()) as F);
  return join(arc(1, 0.89), arc(-1, 1.12));
}

/** Waves that trail behind his way. */
function wake(r: F, from: (turn: F) => F, yaw: F): Line {
  const wave = fract(r.sub(0.62).div(0.22).sub(time().mul(1.7))).sub(0.5).mul(0.22) as F;
  const behind = from(yaw.div(TURN).add(0.5) as F).abs() as F;
  return only(stroke(wave, 0.05), smoothstep(float(0.17), float(0.1), behind).mul(smoothstep(float(0.62), float(0.72), r)).mul(smoothstep(float(1.24), float(1.05), r)) as F);
}

/** A dial with twelve hours and a needle. */
function needle(q: V2, r: F, at: F, yaw: F): Line {
  const way = vec2(yaw.sin(), yaw.cos().negate());
  const along = q.dot(way) as F;
  const across = q.x.mul(way.y).sub(q.y.mul(way.x)).abs() as F;
  const inside = along.sub(1.22).mul(-0.24).sub(across) as F;
  const blade = vec2(smoothstep(float(0), float(0.02), inside).mul(smoothstep(float(0.62), float(0.66), along)), smoothstep(float(-BED), float(0), inside).mul(smoothstep(float(0.62 - BED), float(0.62), along)));
  const hours = only(stroke(fract(at.mul(12).add(0.5)).sub(0.5).abs().div(12).mul(TURN).mul(r) as F, 0.026), smoothstep(float(0.84), float(0.87), r).mul(smoothstep(float(1), float(0.97), r)) as F);
  return join(blade.mul(vec2(1.2, 1)) as Line, hours.mul(vec2(0.6, 1)) as Line);
}

/**
 * The sign of a rule as lines on the ground. `q` runs along the ground with +y away from the camera, its unit is the radius
 * of the circle. `aim`: where the needle points or the hero goes, for the Bell of the Dead how many he has gathered.
 * `left`: share of the time that is left; it is also the length of the circle. Each rule has a motion of its own, so it can
 * be told without its colour: beads that run outwards and flames, two arcs that swing against each other, a wake behind his
 * way, a needle.
 */
export function bellSign(q: V2, rule: F, aim: F, left: F): Line {
  const r = q.length().max(1e-4) as F;
  /** Turns, 0 along +z like a yaw. */
  const at = q.x.atan(q.y.negate()).div(TURN) as F;
  const from = (turn: F): F => fract(at.sub(turn).add(0.5)).sub(0.5) as F;
  // Beads call for the first of the dead; the flames speak for themselves.
  const calling = smoothstep(float(0.7), float(0.4), aim) as F;
  const sign = select(rule.lessThan(0.5), join(only(beads(r, at), calling), flames(r, at, aim)), select(rule.lessThan(1.5), arcs(r, from), select(rule.lessThan(2.5), wake(r, from, aim), needle(q, r, at, aim)))) as Line;
  return join(circle(r, at, left), sign);
}

/**
 * The thread of the Bell Across the Water, metres: how far from him it begins, the way from one bead to the next, the ripples
 * in front of the marked foe (from his middle to the first, from one to the next), and how close he may stand before all of
 * it is gone, because it would lie in the hero's own circle.
 */
const THREAD = { from: 1.45, bead: 0.8, first: 0.72, next: 0.24, ripples: 3, gone: 2.2, clear: 2.6 } as const;
/**
 * Bell Across the Water: from the hero to the marked foe. `along` starts at the hero, the foe stands at `reach`. It says that
 * the sound goes there, not that he should: no arrows, for those stand over whom he should strike, but a cord with beads and,
 * where they arrive, ripples. All of it grows broader and brighter with `worth`, what a blow would bring where he aims now.
 */
export function bellThread(across: F, along: F, reach: F, worth: F): Line {
  const end = reach.sub(THREAD.first) as F;
  const way = smoothstep(float(THREAD.from - 0.1), float(THREAD.from), along).mul(smoothstep(end.add(0.02), end.sub(0.04), along)) as F;
  const cord = stroke(across, mix(float(0.016), float(0.034), worth) as F);
  const bead = vec2(across, fract(along.div(THREAD.bead).sub(time().mul(1.2))).sub(0.5).mul(THREAD.bead)).length() as F;
  const beads = stroke(bead, mix(float(0.05), float(0.11), worth) as F);
  const feet = vec2(across, along.sub(reach)).length() as F;
  const facing = smoothstep(float(0.17), float(0.13), across.atan(along.sub(reach).negate()).div(TURN).abs()) as F;
  let ripples = stroke(feet.sub(THREAD.first) as F, 0.04);
  for (let k = 1; k < THREAD.ripples; k++) {
    ripples = join(ripples, only(stroke(feet.sub(THREAD.first + k * THREAD.next) as F, 0.04), smoothstep(float(k * 0.3 - 0.1), float(k * 0.3 + 0.1), worth) as F));
  }
  const light = vec2(mix(float(0.4), float(1.1), worth), mix(float(0.7), float(1), worth)).mul(smoothstep(float(THREAD.gone), float(THREAD.clear), reach));
  return join(only(join(cord, beads), way), only(ripples, facing)).mul(light) as Line;
}

/** Colour of a line: its middle goes towards white, or the violet would drown on dark stone. */
export const bellGlow = (lines: F, rule: F): V3 => mix(bellTone(rule), vec3(1), lines.min(1).pow(3).mul(0.22)).mul(lines) as V3;
/** How much of the ground a line hides: all of it under its light, most of it beside. */
export const bellCover = (line: Line): F => line.y.mul(0.8).max(line.x.min(1).mul(0.95)) as F;
