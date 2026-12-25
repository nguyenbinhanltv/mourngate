import { Color, type Node } from 'three/webgpu';
import { float, fract, mix, smoothstep, vec3 } from 'three/tsl';
import { CONTRACT } from '../sim/tuning';
import { join, only, stroke, type Line } from './bell-glyph';
import { U } from './uniforms';

type F = Node<'float'>;
type V2 = Node<'vec2'>;
type V3 = Node<'vec3'>;

/** The wax of the ringers: like the lights of the bells never taken for one of them or for a warning (tests/vfx.test.ts). */
export const CONTRACT_LIGHT = 0xf0a852;

const TURN = Math.PI * 2;
/** A nail across the ring: radius of its tip and of its head, half its width there. */
const NAIL = { tip: 0.74, head: 1.16, half: 0.05 } as const;

/**
 * Around the nailed coffin: a ring broken into one piece for each nail, with the nail across it. A piece burns broad once its
 * nail is gone. `q` runs along the ground with +y away from the camera, its unit is the radius of the ring; the first break
 * points where the coffin looks.
 */
export function nailedRing(q: V2, gone: F, yaw: F): Line {
  const r = q.length().max(1e-4) as F;
  const at = fract(q.x.atan(q.y.negate()).sub(yaw).div(TURN)).mul(CONTRACT.lid.nails) as F;
  const piece = at.floor() as F, along = fract(at) as F;
  const lit = smoothstep(piece.add(0.4), piece.add(0.6), gone) as F;
  // Broken, not cut: no two breaks end alike.
  const torn = fract(r.mul(7.3).add(piece.mul(0.37))).sub(0.5).abs().mul(0.07) as F;
  const there = smoothstep(float(0.05), float(0.062), along.sub(torn)).mul(smoothstep(float(0.95), float(0.938), along.add(torn))) as F;
  const ring = join(stroke(r.sub(1) as F, mix(float(0.03), float(0.062), lit) as F), only(stroke(r.sub(0.89) as F, 0.02), float(0.6) as F));
  const beside = along.sub(0.5).div(CONTRACT.lid.nails).mul(TURN).mul(r) as F;
  const shank = only(stroke(beside, r.sub(NAIL.tip).div(NAIL.head - NAIL.tip).clamp(0.02, 1).mul(NAIL.half) as F), smoothstep(float(NAIL.tip), float(NAIL.tip + 0.02), r).mul(smoothstep(float(NAIL.head), float(NAIL.head - 0.02), r)) as F);
  const head = only(stroke(r.sub(NAIL.head) as F, 0.035), smoothstep(float(0.12), float(0.1), beside.abs()) as F);
  const breath = (U.time as unknown as F).mul(1.3).sin().mul(0.08).add(0.92);
  return only(join(only(ring, there), only(join(shank, head), lit.oneMinus() as F)), mix(float(0.62), float(1), lit).mul(breath) as F);
}

const _c = new Color(CONTRACT_LIGHT);
/** Colour of a line; its middle goes towards white, like that of a bell. */
export const contractGlow = (lines: F): V3 => mix(vec3(_c.r, _c.g, _c.b), vec3(1), lines.min(1).pow(3).mul(0.15)).mul(lines) as V3;
