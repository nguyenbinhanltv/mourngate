import {
  BoxGeometry, BufferAttribute, BufferGeometry, Color, CylinderGeometry, DataTexture, DoubleSide, FrontSide, GreaterDepth, Group, LatheGeometry, LinearFilter,
  LinearMipmapLinearFilter, Mesh, MeshBasicNodeMaterial, MeshStandardNodeMaterial, PlaneGeometry, RepeatWrapping, RGBAFormat, TorusGeometry,
  Vector2, Vector4, type Node, type Texture,
} from 'three/webgpu';
import {
  atan, cameraPosition, cross, float, Fn, instanceIndex, mix, modelWorldMatrix, modelWorldMatrixInverse, mrt, normalLocal, normalize, positionGeometry, positionWorld, smoothstep,
  texture, uniform, uv, varying, vec3, vec4,
} from 'three/tsl';
import type { VfxInstance, VfxParams, VfxPreset } from '@/contracts/vfx-preset';
import { Rng } from '../core/rng';
import { groundHolds, groundUnder } from '../render/ground-field';
import { U } from '../render/uniforms';
import { pooledLight } from '../render/weather';
import type { EmitSpec, RingSpec } from './particles';

/**
 * Building blocks for effect presets.
 *
 * One effect = a Group of layers. A layer is a mesh whose shape and colour are pure functions of the effect's progress,
 * so any frame can be scrubbed. All instances of a preset share geometry and material; per-instance values live in two
 * Vector4 on `userData` and reach the shader as object uniforms. Nothing is created after `create()`.
 *
 * Blending is premultiplied everywhere: output = lit colour * alpha + glow, covering `alpha` of what is behind. One
 * blend state therefore does smoke and light, and `glow` alone feeds bloom.
 */
export type F = Node<'float'>;
export type V2 = Node<'vec2'>;
export type V3 = Node<'vec3'>;
export type V4 = Node<'vec4'>;
type Num = F | number;

export const TAU = Math.PI * 2;
/** Visual randomness only; the sim has its own generator. */
export const rng = new Rng(0x5eed);

// ---------------------------------------------------------------- host

/** What effects may ask from the game. The system installs it; without a host (studio sandbox) these are no-ops. */
export interface FxHost {
  emit(spec: EmitSpec, x: number, y: number, z: number, n: number, dx: number, dy: number, dz: number, scale: number): void;
  /** `gain`: how bright, 1 = as the spec says. */
  ring(spec: RingSpec, x: number, y: number, z: number, radius: number, life: number, yaw: number, gain: number): void;
  light(x: number, y: number, z: number, color: number, intensity: number, radius: number, life: number): void;
  decal(kind: FxDecalKind, x: number, z: number, yaw: number, size: number, life: number): void;
}
export type FxDecalKind = 'scorch' | 'blood' | 'frost' | 'crack' | 'wax' | 'ash' | 'tallow';

let host: FxHost | null = null;
export const setFxHost = (h: FxHost | null): void => void (host = h);
export const emit = (spec: EmitSpec, x: number, y: number, z: number, n: number, dx = 0, dy = 1, dz = 0, scale = 1): void => host?.emit(spec, x, y, z, n, dx, dy, dz, scale);
export const ring = (spec: RingSpec, x: number, y: number, z: number, radius: number, life: number, yaw = 0, gain = 1): void => host?.ring(spec, x, y, z, radius, life, yaw, gain);
export const light = (x: number, y: number, z: number, color: number, intensity: number, radius: number, life: number): void => host?.light(x, y, z, color, intensity, radius, life);
/** Seconds every mark on the ground stays, its fade included. */
export const MARK_LIFE = 7.5;
export const decal = (kind: FxDecalKind, x: number, z: number, yaw: number, size: number): void => host?.decal(kind, x, z, yaw, size, MARK_LIFE);

/** `n` particles from random points of a circle, moving outwards (`out` 1) or inwards (-1), with `up` of vertical aim. */
export function emitRing(spec: EmitSpec, x: number, y: number, z: number, radius: number, n: number, out = 1, up = 0.2, scale = 1): void {
  if (!host) return;
  const step = TAU / n;
  let a = rng.next() * TAU;
  for (let i = 0; i < n; i++, a += step) {
    const s = Math.sin(a + (rng.next() - 0.5) * step);
    const c = Math.cos(a);
    host.emit(spec, x + s * radius, y, z + c * radius, 1, s * out, up, c * out, scale);
  }
}

// ---------------------------------------------------------------- ref-counted GPU resources

interface Entry { value: { dispose(): void }; refs: number; needs: string[] }
const cache = new Map<string, Entry>();
/** Keys acquired while a resource is being built, so that freeing the resource also frees what it uses. */
let building: string[] | null = null;

export function acquire<T extends { dispose(): void }>(key: string, make: () => T): T {
  let e = cache.get(key);
  if (!e) {
    const outer = building;
    building = [];
    e = { value: make(), refs: 0, needs: building };
    building = outer;
    cache.set(key, e);
  }
  e.refs++;
  return e.value as T;
}
export function release(key: string): void {
  const e = cache.get(key);
  if (!e || --e.refs > 0) return;
  cache.delete(key);
  e.value.dispose();
  for (const k of e.needs) release(k);
}
function use<T extends { dispose(): void }>(key: string, make: () => T): T {
  const v = acquire(key, make);
  if (building) building.push(key);
  return v;
}

/** Runs `make` for an object that owns its materials itself. The second value gives back the shared resources they use. */
export function owned<T>(make: () => T): [value: T, free: () => void] {
  const outer = building;
  const keys: string[] = [];
  building = keys;
  try {
    return [make(), () => keys.splice(0).forEach(release)];
  } finally {
    building = outer;
  }
}

// ---------------------------------------------------------------- noise texture

const NOISE = 256;
/**
 * Tileable 256 px noise, built in code. R: soft fractal noise. G: crack lines (1 on the line). B: ridged noise for
 * flames and lightning. A: fine grain. One fetch replaces a dozen procedural octaves per pixel.
 */
function buildNoise(): DataTexture {
  const r = new Rng(77);
  const lattice = new Float32Array(4096);
  for (let i = 0; i < 4096; i++) lattice[i] = r.next();
  const at = (x: number, y: number, period: number, salt: number): number => lattice[((((x % period) + period) % period) * 73 + (((y % period) + period) % period) * 157 + salt * 911) & 4095]!;
  const value = (x: number, y: number, period: number, salt: number): number => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
    const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const a = at(ix, iy, period, salt);
    const b = at(ix + 1, iy, period, salt);
    const c = at(ix, iy + 1, period, salt);
    const d = at(ix + 1, iy + 1, period, salt);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  };
  const CELLS = 7;
  const px = new Float32Array(CELLS * CELLS);
  const py = new Float32Array(CELLS * CELLS);
  for (let i = 0; i < px.length; i++) {
    px[i] = r.range(0.08, 0.92);
    py[i] = r.range(0.08, 0.92);
  }
  const cracks = (x: number, y: number): number => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    let d1 = 9;
    let d2 = 9;
    for (let j = -1; j <= 1; j++) {
      for (let i = -1; i <= 1; i++) {
        const k = ((iy + j + CELLS) % CELLS) * CELLS + ((ix + i + CELLS) % CELLS);
        const d = Math.hypot(ix + i + px[k]! - x, iy + j + py[k]! - y);
        if (d < d1) {
          d2 = d1;
          d1 = d;
        } else if (d < d2) d2 = d;
      }
    }
    return d2 - d1;
  };
  const data = new Uint8Array(NOISE * NOISE * 4);
  for (let y = 0; y < NOISE; y++) {
    for (let x = 0; x < NOISE; x++) {
      const u = x / NOISE;
      const v = y / NOISE;
      let soft = 0;
      let ridge = 0;
      let amp = 0.5;
      for (let o = 0, f = 4; o < 5; o++, f *= 2, amp *= 0.5) {
        soft += value(u * f, v * f, f, o) * amp;
        ridge += (1 - Math.abs(value(u * f, v * f, f, o + 9) * 2 - 1)) * amp;
      }
      const warp = value(u * 16, v * 16, 16, 31) - 0.5;
      const warp2 = value(u * 16, v * 16, 16, 37) - 0.5;
      const edge = cracks((u + warp * 0.045) * CELLS, (v + warp2 * 0.045) * CELLS);
      const k = (y * NOISE + x) * 4;
      const clampByte = (n: number): number => Math.max(0, Math.min(255, Math.round(n * 255)));
      data[k] = clampByte((soft - 0.2) / 0.58);
      data[k + 1] = clampByte(Math.pow(Math.max(0, 1 - edge / 0.34), 2.2));
      data[k + 2] = clampByte((ridge - 0.32) / 0.6);
      data[k + 3] = clampByte(value(u * 64, v * 64, 64, 50) * 0.6 + value(u * 128, v * 128, 128, 51) * 0.4);
    }
  }
  const t = new DataTexture(data, NOISE, NOISE, RGBAFormat);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  t.name = 'fx-noise';
  return t;
}
const noiseMap = (): Texture => use('tex:noise', buildNoise);
/** Noise fetch in the fragment stage. Channels: r soft, g cracks, b ridged, a grain. */
export const noise = (p: V2): V4 => texture(noiseMap(), p) as unknown as V4;
/** Noise fetch that also works in the vertex stage. */
export const noiseV = (p: V2): V4 => texture(noiseMap(), p).level(float(0)) as unknown as V4;

// ---------------------------------------------------------------- shader helpers

const _c = new Color();
/** sRGB hex to a linear constant, scaled. */
export const rgb = (hex: number, gain = 1): V3 => {
  _c.setHex(hex);
  return vec3(_c.r * gain, _c.g * gain, _c.b * gain);
};
const num = (v: Num): F => (typeof v === 'number' ? float(v) : v) as F;
/** Square. pow(x, 2) is undefined for negative x on the GPU. */
export const sq = (x: F): F => x.mul(x) as F;
/** x mapped from [a, b] to [0, 1], clamped. */
export const span = (x: F, a: Num, b: Num): F => x.sub(num(a)).div(num(b).sub(num(a))).clamp(0, 1) as F;
/** Smooth 0 -> 1 between a and b. Works for a > b as a falling ramp. */
export const ss = (a: Num, b: Num, x: F): F => {
  const t = span(x, a, b);
  return t.mul(t).mul(t.mul(-2).add(3)) as F;
};
/** 1 inside [a, b] with soft shoulders `s`. */
export const win = (x: F, a: Num, b: Num, s: Num): F => ss(num(a).sub(num(s)) as F, a, x).mul(ss(num(b).add(num(s)) as F, b, x)) as F;
/** Soft line at `at`, half width `w`. */
export const line = (x: F, at: Num, w: Num): F => sq(x.sub(num(at)).div(num(w)) as F).negate().exp() as F;
/** Fast rise, then a power-law fall: the shape of every impact. */
export const punch = (p: F, at: number, rise: number, end: number, k = 2): F => ss(at - rise, at, p).mul(span(p, at, end).oneMinus().pow(k)) as F;
/** Decelerating 0 -> 1 between a and b. */
export const easeOut = (p: F, a: Num, b: Num, k = 3): F => span(p, a, b).oneMinus().pow(k).oneMinus() as F;
export const easeIn = (p: F, a: Num, b: Num, k = 2): F => span(p, a, b).pow(k) as F;
/** Cheap per-instance random 0..1. */
export const rnd = (i: F, salt: number): F => i.mul(12.9898).add(salt * 78.233 + 0.37).sin().mul(43758.5453).fract();

export type Stop = readonly [at: number, hex: number, gain: number];
const blend = (h: F, stops: readonly Stop[], colour: (i: number) => V3): V3 => {
  let c = colour(0);
  for (let i = 1; i < stops.length; i++) c = mix(c, colour(i), smoothstep(float(stops[i - 1]![0]), float(stops[i]![0]), h)) as V3;
  return c;
};
/** Heat 0..1 to colour. Gains above 1 end up near white after tone mapping. */
export const ramp = (h: F, stops: readonly Stop[]): V3 => blend(h, stops, (i) => rgb(stops[i]![1], stops[i]![2]));
/** A ramp whose colours can be exchanged while the game runs. All sets share the positions of the first one. */
export class LiveRamp {
  private readonly colours;
  constructor(private readonly stops: readonly Stop[]) {
    this.colours = stops.map(() => uniform(new Color()));
    this.use(stops);
  }
  use(stops: readonly Stop[]): void {
    stops.forEach(([, hex, gain], i) => this.colours[i]!.value.setHex(hex).multiplyScalar(gain));
  }
  at(h: F): V3 {
    return blend(h, this.stops, (i) => this.colours[i]!.rgb as unknown as V3);
  }
}
/**
 * Three families that never mix (docs/reference-manifest.json, vfx-family-separation): the hero's power is near-white with
 * pale gold, ice or lilac only at the edges; danger is saturated red-orange; everything else is matter lit by the zone.
 */
export const GOLD: readonly Stop[] = [[0, 0x5a3c34, 0], [0.2, 0xa87864, 0.3], [0.45, 0xe8b27c, 0.95], [0.72, 0xffdca4, 2.6], [1, 0xfff6e4, 7]];
export const FROST: readonly Stop[] = [[0, 0x46545f, 0], [0.2, 0x7893a5, 0.3], [0.45, 0xa4cae0, 0.95], [0.72, 0xd4ecfa, 2.6], [1, 0xf8fdff, 6.5]];
export const UMBRA: readonly Stop[] = [[0, 0x221a38, 0], [0.2, 0x544a7c, 0.32], [0.45, 0xa69ad0, 0.95], [0.72, 0xdcd4f6, 2.4], [1, 0xfbf8ff, 6]];
export const RUBY: readonly Stop[] = [[0, 0x2c0a12, 0], [0.22, 0x8c2c40, 0.45], [0.5, 0xe08890, 1], [0.76, 0xffd0cc, 2.4], [1, 0xfff4f0, 6]];
/** Enemy danger. Reserved: no hero effect may use it. */
export const DANGER: readonly Stop[] = [[0, 0x240301, 0], [0.2, 0x8a1206, 0.55], [0.48, 0xf2300c, 1.7], [0.76, 0xff7a2c, 3.6], [1, 0xffe2b0, 8]];
export const AMBER: readonly Stop[] = [[0, 0x241202, 0], [0.2, 0x8a4806, 0.5], [0.48, 0xf89410, 1.5], [0.76, 0xffc048, 3.2], [1, 0xfff0c4, 7]];
export const BILE: readonly Stop[] = [[0, 0x10140a, 0], [0.25, 0x5a5220, 0.3], [0.55, 0xa4944a, 0.8], [0.8, 0xd8cc94, 1.8], [1, 0xfbf8dc, 4.5]];

/** Share of the received light that smoke and debris send back. */
const SCATTER = 0.4;
/**
 * Zone lights and flashes at a world position; call it in the vertex stage. Compressed, because the point sits right
 * beside the effect's own flash and would turn every dark or pale layer into a flat white shape.
 */
export const litAt = (world: V3): V3 => {
  const l = pooledLight(world).mul(SCATTER).toVar();
  return varying(l.div(l.x.max(l.y).max(l.z).mul(0.95).add(1))) as unknown as V3;
};

export const rotY = (v: V3, a: F): V3 => {
  const s = a.sin();
  const c = a.cos();
  return vec3(v.x.mul(c).add(v.z.mul(s)), v.y, v.z.mul(c).sub(v.x.mul(s)));
};
export const rotX = (v: V3, a: F): V3 => {
  const s = a.sin();
  const c = a.cos();
  return vec3(v.x, v.y.mul(c).sub(v.z.mul(s)), v.y.mul(s).add(v.z.mul(c)));
};
export const rotZ = (v: V3, a: F): V3 => {
  const s = a.sin();
  const c = a.cos();
  return vec3(v.x.mul(c).sub(v.y.mul(s)), v.x.mul(s).add(v.y.mul(c)), v.z);
};
/** Turns a vector whose axis is +Y so that the axis points along `dir` (unit). */
export const alignY = (v: V3, dir: V3): V3 => {
  const side = normalize(cross(dir, vec3(0.31, 0.12, 0.94)));
  return side.mul(v.x).add(dir.mul(v.y)).add(cross(side, dir).mul(v.z)) as V3;
};
export const camLocal: V3 = modelWorldMatrixInverse.mul(vec4(cameraPosition, 1)).xyz as V3;
/** Metres that flat things on the floor are pulled towards the camera: clear of the uneven stones, below the ankles of who stands there. */
export const LIFT = 0.055;
/** Moves a local point towards the camera: same place on screen, but in front of bumps of the floor. */
export const lift = (p: V3, metres: Num): V3 => p.add(normalize(camLocal.sub(p)).mul(num(metres))) as V3;

/** Puts a local point that is meant for flat ground at y = 0 on the ground that is there. */
export const grounded = (p: V3): V3 => {
  const world = modelWorldMatrix.mul(vec4(p, 1)).xyz;
  return p.add(vec3(0, groundUnder(world.xz as V2), 0)) as V3;
};

/** 1 where a surface faces the camera, 0 at its silhouette. Local space. */
export const facing = (p: V3, n: V3): F => normalize(camLocal.sub(p)).dot(normalize(n)).abs() as F;
/** Point on an arc in front of the hero. `angle` from forward; `tilt` lifts one end. */
export const arcPoint = (angle: F, r: F, y: Num, tilt: Num): V3 => vec3(angle.sin().mul(r), angle.sin().mul(num(tilt)).add(num(y)), angle.cos().mul(r));
/** Camera-facing band from a to b: u along, v across, `w` full width. */
export const ribbon = (a: V3, b: V3, u: F, v: F, w: Num): V3 => {
  const p = mix(a, b, u) as V3;
  const side = normalize(cross(b.sub(a), camLocal.sub(p)));
  return p.add(side.mul(v.sub(0.5).mul(num(w)))) as V3;
};

// ---------------------------------------------------------------- per-instance uniforms

const objectVec4 = (key: 'fx' | 'fx2'): V4 => uniform(new Vector4()).onObjectUpdate((frame) => (frame.object!.userData as Record<string, Vector4>)[key]!) as unknown as V4;
const uFx = objectVec4('fx');
const uFx2 = objectVec4('fx2');

/** Values of the running instance, usable in both shader stages. */
export interface Ctx {
  /** Progress 0..1. */
  readonly p: F;
  readonly seed: F;
  readonly power: F;
  readonly variant: F;
  /** Metres. */
  readonly radius: F;
  /** Distance to the second point, metres. */
  readonly len: F;
  /** Seconds since the trigger. */
  readonly t: F;
  /** Instance number inside a solid layer. */
  readonly i: F;
}
const ctx: Ctx = {
  p: uFx.x as F, seed: uFx.y as F, power: uFx.z as F, variant: uFx.w as F,
  radius: uFx2.x as F, len: uFx2.y as F, t: uFx2.z as F, i: float(instanceIndex) as F,
};
export interface Ground extends Ctx {
  /** Position on the ground in units of the radius: x right, y forward. */
  readonly q: V2;
  /** Distance from the centre in units of the radius. */
  readonly r: F;
  /** Angle from forward, -PI..PI. */
  readonly a: F;
}
export interface Look {
  /** Light. Feeds bloom. */
  glow?: V3;
  /** Solid colour before zone light, for smoke, dust, soot. */
  body?: V3;
  /** How much of the background it covers. */
  alpha?: F;
  /** Unlit colour that covers by `alpha` but does not bloom: danger fills must read the same in every light. */
  paint?: V3;
  /** Received light for `body`. Default: sampled once, above the effect's origin. */
  light?: V3;
}

// ---------------------------------------------------------------- geometry

function gridGeometry(nu: number, nv: number): BufferGeometry {
  const g = new BufferGeometry();
  const pos = new Float32Array((nu + 1) * (nv + 1) * 3);
  const tex = new Float32Array((nu + 1) * (nv + 1) * 2);
  const idx: number[] = [];
  for (let j = 0, k = 0; j <= nv; j++) {
    for (let i = 0; i <= nu; i++, k++) {
      tex[k * 2] = pos[k * 3] = i / nu;
      tex[k * 2 + 1] = pos[k * 3 + 1] = j / nv;
      if (i < nu && j < nv) idx.push(k, k + 1, k + nu + 1, k + 1, k + nu + 2, k + nu + 1);
    }
  }
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('uv', new BufferAttribute(tex, 2));
  g.setIndex(idx);
  return g;
}
/** Corners three by three, a normal for every face. */
const faceted = (pos: number[], edges: number[]): BufferGeometry => {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(edges), 2));
  g.computeVertexNormals();
  return g;
};
/** Irregular crystal: five sides, tip off centre, height 1, foot radius 1, flat faces. uv = how far to the left and to the right edge of a face, 0..1. */
function spikeGeometry(): BufferGeometry {
  const n = 5;
  const ringAt = (y: number, r: number, twist: number, i: number): [number, number, number] => {
    const a = (i / n) * TAU + twist;
    const k = r * (1 + 0.22 * Math.sin(i * 2.4 + 1));
    return [Math.cos(a) * k, y, Math.sin(a) * k];
  };
  const pos: number[] = [];
  const edges: number[] = [];
  const tri = (a: number[], b: number[], c: number[], ...uv: number[]): void => void (pos.push(...a, ...b, ...c), edges.push(...uv));
  const tip = [0.12, 1, -0.08];
  for (let i = 0; i < n; i++) {
    const a = ringAt(-0.1, 0.8, 0, i);
    const b = ringAt(-0.1, 0.8, 0, i + 1);
    const c = ringAt(0.55, 0.72, 0.18, i);
    const d = ringAt(0.55, 0.72, 0.18, i + 1);
    tri(a, c, b, 0, 1, 0, 1, 1, 0);
    tri(b, c, d, 1, 0, 0, 1, 1, 0);
    tri(c, tip, d, 0, 1, 0, 0, 1, 0);
  }
  return faceted(pos, edges);
}
/** One crystal from ring to ring, flat faces, a point at both ends. `rings` are height and radius, `to` turns and moves a corner to its place. */
function crystal(pos: number[], edges: number[], n: number, from: number, rings: readonly (readonly [number, number])[], tip: number, to: (x: number, y: number, z: number) => number[]): void {
  const at = (k: number, i: number): number[] => {
    const [y, r] = rings[k]!;
    const a = ((i % n) / n) * TAU + k * 0.3;
    const own = r * (1 + 0.24 * Math.sin((i % n) * 2.4 + 1));
    return to(Math.cos(a) * own, y, Math.sin(a) * own);
  };
  const tri = (a: number[], b: number[], c: number[], ...uv: number[]): void => void (pos.push(...a, ...b, ...c), edges.push(...uv));
  const last = rings.length - 1;
  for (let i = 0; i < n; i++) {
    tri(to(0, from, 0), at(0, i), at(0, i + 1), 0, 0, 0, 1, 1, 0);
    for (let k = 0; k < last; k++) {
      tri(at(k, i), at(k + 1, i), at(k, i + 1), 0, 1, 0, 1, 1, 0);
      tri(at(k, i + 1), at(k + 1, i), at(k + 1, i + 1), 1, 0, 0, 1, 1, 0);
    }
    tri(at(last, i), to(0, tip, 0), at(last, i + 1), 0, 1, 0, 0, 1, 0);
  }
}
/** A splinter of ice in flight, along Y from -0.5 to its tip at 0.5, with two smaller ones in its wake. Radius 1: the layer makes it thin. */
function splinterGeometry(): BufferGeometry {
  const pos: number[] = [];
  const edges: number[] = [];
  crystal(pos, edges, 5, -0.5, [[-0.16, 0.72], [0.14, 1]], 0.5, (x, y, z) => [x, y, z]);
  for (const [x0, y0, z0, k] of [[1.5, -0.3, 0.5, 0.42], [-1.35, -0.42, -0.7, 0.34]] as const) crystal(pos, edges, 4, -0.5, [[0.05, 0.8]], 0.5, (x, y, z) => [x * k * 1.3 + x0, y * k + y0, z * k * 1.3 + z0]);
  return faceted(pos, edges);
}
/** A star of ice, radius 1: twelve blades of three lengths out of one heart. The distance from the middle is how far up a blade one is. */
function starGeometry(): BufferGeometry {
  const pos: number[] = [];
  const edges: number[] = [];
  const g = (1 + Math.sqrt(5)) / 2;
  const axes: [number, number, number][] = [];
  for (const a of [-1, 1]) for (const b of [-g, g]) axes.push([0, a, b], [a, b, 0], [b, 0, a]);
  axes.forEach(([x0, y0, z0], i) => {
    const l = Math.hypot(x0, y0, z0);
    const d = [x0 / l, y0 / l, z0 / l] as const;
    const s = Math.hypot(d[2], d[0]) > 0.1 ? [d[2] / Math.hypot(d[2], d[0]), 0, -d[0] / Math.hypot(d[2], d[0])] as const : [1, 0, 0] as const;
    const u = [s[1] * d[2] - s[2] * d[1], s[2] * d[0] - s[0] * d[2], s[0] * d[1] - s[1] * d[0]] as const;
    const long = [1, 0.66, 0.84][i % 3]!;
    const wide = 0.115 + 0.03 * (i % 2);
    crystal(pos, edges, 4, 0.02, [[0.3, wide]], long, (x, y, z) => [0, 1, 2].map((k) => s[k]! * x + d[k]! * y + u[k]! * z));
  });
  return faceted(pos, edges);
}
function mergeFlat(parts: BufferGeometry[]): BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  for (const part of parts) {
    const g = part.index ? part.toNonIndexed() : part;
    pos.push(...(g.getAttribute('position').array as Float32Array));
    nor.push(...(g.getAttribute('normal').array as Float32Array));
    if (g !== part) g.dispose();
    part.dispose();
  }
  const out = new BufferGeometry();
  out.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  out.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3));
  return out;
}
const v2 = (x: number, y: number): Vector2 => new Vector2(x, y);

const GROUND_CELLS = 32;
const GEOMETRY = {
  /** Unit square on the ground, -1..1, uv follows x and z. Fine enough to ride over the bumps of the level. */
  ground: () => {
    const g = new PlaneGeometry(2, 2, GROUND_CELLS, GROUND_CELLS).rotateX(-Math.PI / 2);
    const p = g.getAttribute('position');
    const t = g.getAttribute('uv');
    for (let i = 0; i < p.count; i++) t.setXY(i, p.getX(i) * 0.5 + 0.5, p.getZ(i) * 0.5 + 0.5);
    return g;
  },
  /** Parameter sheet: position.xy = uv = 0..1. Shapes come from the layer's `place`. */
  strip: () => gridGeometry(72, 6),
  card: () => gridGeometry(1, 8),
  spike: spikeGeometry,
  splinter: splinterGeometry,
  star: starGeometry,
  /** Oval chain link along Y, 1 high, 0.62 wide. */
  link: () => new TorusGeometry(0.22, 0.075, 6, 14).scale(1.05, 1.7, 1.05),
  /** Forged nail, point down, 1 high. */
  nail: () => mergeFlat([new CylinderGeometry(0.035, 0.006, 0.86, 4).translate(0, 0.43, 0), new CylinderGeometry(0.1, 0.075, 0.07, 6).translate(0, 0.9, 0), new BoxGeometry(0.05, 0.06, 0.05).translate(0, 0.96, 0)]),
  /** Church bell, mouth at y = 0, 1 high, with clapper and crown. */
  bell: () => mergeFlat([
    new LatheGeometry([v2(0.5, 0), v2(0.52, 0.03), v2(0.43, 0.14), v2(0.36, 0.3), v2(0.32, 0.5), v2(0.29, 0.66), v2(0.2, 0.78), v2(0.06, 0.82), v2(0.001, 0.82)], 28),
    new TorusGeometry(0.09, 0.03, 5, 10).translate(0, 0.9, 0),
    new CylinderGeometry(0.02, 0.02, 0.5, 5).translate(0, 0.25, 0),
    new CylinderGeometry(0.075, 0.09, 0.14, 8).translate(0, -0.02, 0),
  ]),
} as const;
export type GeometryKey = keyof typeof GEOMETRY;
const geometryKey = (k: GeometryKey): string => `geo:${k}`;
/** Own copy for views that add per-instance attributes. The caller disposes it. */
export const cloneGeometry = (k: GeometryKey): BufferGeometry => GEOMETRY[k]();

// ---------------------------------------------------------------- materials

/** Light above this level is what flashes: near white on the screen, and the food of the bloom. */
const FLASH_FROM = 0.6;
/**
 * Keeps the shape and colour of an effect, and takes the share of the setting off its glare. The glare of a blast is ten
 * times what the screen can show: a share of it alone would still be white, so the lower the setting, the lower its ceiling.
 */
const soften = (glow: V3): V3 => {
  const own = glow.toVar() as V3;
  const peak = own.x.max(own.y).max(own.z).toVar() as F;
  const over = peak.sub(FLASH_FROM).max(0).mul(U.flashes);
  const left = over.div(over.mul(U.flashes.oneMinus()).mul(2.5).add(1));
  return own.mul(peak.min(FLASH_FROM).add(left).div(peak.max(1e-3))) as V3;
};

/**
 * Premultiplied blended material that keeps normals intact and sends only `glow` to bloom. `lies` is the place on the ground
 * (world x, z) of what is painted on it: it ends where the ground ends. `warns`: it has to be seen, whatever the settings say.
 */
export function blended(look: Look, position: V3 | null, vertex: V4 | null = null, lies: V2 | null = null, warns = false): MeshBasicNodeMaterial {
  const m = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide, fog: false });
  m.premultipliedAlpha = true;
  const holds = lies ? groundHolds(lies).toVar() : null;
  const cover = look.alpha ? (look.alpha.clamp(0, 1) as F) : float(0);
  const light = look.glow ? (warns ? look.glow : soften(look.glow)) : vec3(0);
  const alpha = holds && look.alpha ? cover.mul(holds) : cover;
  const glow = holds ? light.mul(holds) : light;
  const lit = look.body ? look.body.mul(look.light ?? litAt(modelWorldMatrix.mul(vec4(0, 0.7, 0, 1)).xyz as V3)).mul(alpha) : look.paint?.mul(alpha);
  const colour = lit ? lit.add(glow) : glow;
  if (position) m.positionNode = position;
  if (vertex) m.vertexNode = vertex;
  m.outputNode = vec4(colour, alpha);
  m.mrtNode = mrt({ normal: vec4(0), emissive: vec4(glow, alpha) });
  return m;
}

export interface SolidLook {
  color: V3;
  emissive?: V3;
  roughness?: Num;
  metalness?: Num;
}
export interface Placed { p: V3; n: V3 }

/** Order inside the transparent pass: ground first, light last. */
export const Order = { telegraph: 10, ground: 20, smoke: 30, light: 40, particles: 50 } as const;

// ---------------------------------------------------------------- effect instances

export interface FxCue { at: number; run(i: FxInstance): void }
export interface FxStream { from: number; to: number; rate: number; run(i: FxInstance): void }

export class FxInstance implements VfxInstance {
  readonly object = new Group();
  readonly fx = new Vector4();
  readonly fx2 = new Vector4();
  readonly cues: FxCue[] = [];
  readonly streams: FxStream[] = [];
  private readonly keys: string[] = [];
  private readonly debt: number[] = [];
  private prev = -1;
  yaw = 0;
  /** Unit direction from yaw. */
  dx = 0;
  dz = 1;
  radius = 1;
  power = 1;
  variant = 0;
  duration = 1;
  tx = 0;
  ty = 0;
  tz = 0;

  constructor(readonly id: string, private readonly defaultDuration: number) {
    this.object.name = id;
    this.object.userData.fx = this.fx;
  }

  get x(): number { return this.object.position.x; }
  get y(): number { return this.object.position.y; }
  get z(): number { return this.object.position.z; }

  add(geometry: GeometryKey, name: string, material: () => MeshBasicNodeMaterial | MeshStandardNodeMaterial, order: number, count: number): Mesh {
    const mk = `mat:${this.id}/${name}`;
    const mesh = new Mesh(acquire(geometryKey(geometry), GEOMETRY[geometry]), acquire(mk, material));
    this.keys.push(geometryKey(geometry), mk);
    mesh.count = count;
    mesh.frustumCulled = false;
    mesh.renderOrder = order;
    mesh.userData.fx = this.fx;
    mesh.userData.fx2 = this.fx2;
    mesh.name = name;
    this.object.add(mesh);
    return mesh;
  }
  addStream(s: FxStream): void {
    this.streams.push(s);
    this.debt.push(0);
  }

  trigger(p: Readonly<VfxParams>): void {
    this.object.position.set(p.x, p.y, p.z);
    this.object.rotation.y = p.yaw;
    this.yaw = p.yaw;
    this.dx = Math.sin(p.yaw);
    this.dz = Math.cos(p.yaw);
    this.radius = p.radius;
    this.power = p.power;
    this.variant = p.variant;
    this.duration = p.duration > 0 ? p.duration : this.defaultDuration;
    this.tx = p.tx;
    this.ty = p.ty;
    this.tz = p.tz;
    this.fx.set(0, rng.next(), p.power, p.variant);
    this.fx2.set(p.radius, Math.hypot(p.tx - p.x, p.tz - p.z), 0, 0);
    this.debt.fill(0);
    this.prev = -1;
  }
  /** Turns, moves and scales a running effect: the sim corrects an announced skill at its hit frame. */
  aim(x: number, z: number, yaw: number, radius: number): void {
    this.object.position.x = x;
    this.object.position.z = z;
    this.object.rotation.y = yaw;
    this.yaw = yaw;
    this.dx = Math.sin(yaw);
    this.dz = Math.cos(yaw);
    if (radius > 0) this.radius = this.fx2.x = radius;
  }
  /** Start in the middle of the timeline without replaying what came before. */
  skipTo(progress: number): void {
    this.prev = progress - 1e-4;
  }

  update(dt: number, progress: number): void {
    this.fx.x = progress;
    this.fx2.z = progress * this.duration;
    for (let i = 0; i < this.cues.length; i++) {
      const c = this.cues[i]!;
      if (c.at > this.prev && c.at <= progress) c.run(this);
    }
    for (let i = 0; i < this.streams.length; i++) {
      const s = this.streams[i]!;
      if (progress < s.from || progress > s.to) continue;
      let d = this.debt[i]! + dt * s.rate;
      for (; d >= 1; d--) s.run(this);
      this.debt[i] = d;
    }
    this.prev = progress;
  }

  dispose(): void {
    this.object.removeFromParent();
    this.object.clear();
    for (const k of this.keys) release(k);
    this.keys.length = 0;
  }
}

export interface GroundLayer {
  /** Half size of the quad in units of the radius. */
  reach?: number;
  lift?: number;
  order?: number;
  /** Drawn only where something stands in front of it. */
  covered?: boolean;
  look(g: Ground): Look;
}
export interface StripLayer {
  order?: number;
  /** Stands or lies on the ground: follows its bumps and ends at its edge. */
  rooted?: boolean;
  /** Local position from u (0..1 along) and v (0..1 across). */
  place(c: Ctx, u: F, v: F): V3;
  look(c: Ctx, u: F, v: F): Look;
  count?: number;
}
export interface CardLayer {
  order?: number;
  count?: number;
  /** Foot of the card on the ground, local metres. */
  at?(c: Ctx): V3;
  /** Metres. */
  width: (c: Ctx) => F;
  height: (c: Ctx) => F;
  /** x -1..1 across, y 0..1 up. */
  look(c: Ctx, x: F, y: F): Look;
}
export interface GhostLayer {
  geometry: GeometryKey;
  count?: number;
  order?: number;
  place(c: Ctx, p: V3, n: V3): Placed;
  /** `p` is the untransformed vertex, `f` 1 facing the camera .. 0 at the silhouette. */
  look(c: Ctx, p: V3, f: F): Look;
}
export interface SolidLayer {
  geometry: GeometryKey;
  count?: number;
  shadow?: boolean;
  /** Stands or lies on the ground: follows its bumps and ends at its edge. */
  rooted?: boolean;
  /** Vertex and normal of instance `c.i` to local space. */
  place(c: Ctx, p: V3, n: V3): Placed;
  look(c: Ctx, p: V3): SolidLook;
}

/** Adds layers and cues to one instance. Shaders are built once per preset and shared by its pool. */
export class FxBuilder {
  constructor(private readonly inst: FxInstance) {}

  /** Flat quad that hugs the floor. */
  ground(name: string, l: GroundLayer): this {
    const reach = l.reach ?? 1.2;
    this.inst.add('ground', name, () => {
      const q = uv().sub(0.5).mul(2 * reach) as V2;
      const pos = lift(grounded(positionGeometry.mul(ctx.radius.mul(reach)) as V3), l.lift ?? LIFT);
      const m = blended(l.look({ ...ctx, q, r: q.length() as F, a: atan(q.x, q.y) as F }), pos, null, positionWorld.xz as V2);
      if (l.covered) m.depthFunc = GreaterDepth;
      return m;
    }, l.order ?? Order.ground, 1);
    return this;
  }

  /** Sheet bent by the vertex shader: arcs, waves, walls, domes. */
  strip(name: string, l: StripLayer): this {
    this.inst.add('strip', name, () => {
      const c = l.count ? { ...ctx, i: varying(ctx.i) as unknown as F } : ctx;
      const pos = l.place(ctx, positionGeometry.x as F, positionGeometry.y as F);
      return blended(l.look(c, uv().x as F, uv().y as F), l.rooted ? grounded(pos) : pos, null, l.rooted ? (positionWorld.xz as V2) : null);
    }, l.order ?? Order.light, l.count ?? 1);
    return this;
  }

  /** Upright quad that turns around Y to face the camera: pillars, beams, flames. */
  card(name: string, l: CardLayer): this {
    this.inst.add('card', name, () => {
      // It stands on the ground that is there; without any there is no light.
      const foot = grounded(l.at ? l.at(ctx) : (vec3(0) as V3));
      const to = camLocal.sub(foot);
      const right = normalize(vec3(to.z, 0, to.x.negate()));
      const pos = foot.add(right.mul(positionGeometry.x.sub(0.5).mul(l.width(ctx)))).add(vec3(0, positionGeometry.y.mul(l.height(ctx)), 0)) as V3;
      const c = l.count ? { ...ctx, i: varying(ctx.i) as unknown as F } : ctx;
      return blended(l.look(c, uv().x.sub(0.5).mul(2) as F, uv().y as F), pos, null, varying(modelWorldMatrix.mul(vec4(foot, 1)).xz) as unknown as V2);
    }, l.order ?? Order.light, l.count ?? 1);
    return this;
  }

  /** Translucent apparition of a real shape: bells. */
  ghost(name: string, l: GhostLayer): this {
    this.inst.add(l.geometry, name, () => {
      const o = l.place(ctx, positionGeometry as unknown as V3, normalLocal);
      const c = { ...ctx, i: varying(ctx.i) as unknown as F };
      return blended(l.look(c, varying(positionGeometry) as unknown as V3, varying(facing(o.p, o.n)) as unknown as F), o.p);
    }, l.order ?? Order.light, l.count ?? 1);
    return this;
  }

  /** Lit, opaque, instanced geometry: links, ice, nails. */
  solid(name: string, l: SolidLayer): this {
    const mesh = this.inst.add(l.geometry, name, () => {
      const c = { ...ctx, i: varying(ctx.i) as unknown as F };
      const look = l.look(c, varying(positionGeometry) as unknown as V3);
      const m = new MeshStandardNodeMaterial({ side: l.geometry === 'bell' ? DoubleSide : FrontSide });
      m.positionNode = Fn(() => {
        const o = l.place(ctx, positionGeometry as unknown as V3, normalLocal);
        normalLocal.assign(normalize(o.n));
        return l.rooted ? grounded(o.p) : o.p;
      })();
      if (l.rooted) m.maskNode = groundHolds(positionWorld.xz as V2).greaterThan(0.5);
      m.colorNode = look.color;
      if (look.emissive) m.emissiveNode = look.emissive;
      m.roughnessNode = num(look.roughness ?? 0.6);
      m.metalnessNode = num(look.metalness ?? 0);
      return m;
    }, 0, l.count ?? 1);
    mesh.castShadow = l.shadow ?? false;
    return this;
  }

  /** Runs once when progress passes `at`. */
  cue(at: number, run: (i: FxInstance) => void): this {
    this.inst.cues.push({ at, run });
    return this;
  }
  /** Runs `rate` times per second while progress is inside [from, to]. */
  stream(from: number, to: number, rate: number, run: (i: FxInstance) => void): this {
    this.inst.addStream({ from, to, rate, run });
    return this;
  }
}

export interface PresetSpec extends Omit<VfxPreset, 'create'> {
  build(b: FxBuilder): void;
}
export function preset(s: PresetSpec): VfxPreset {
  const { build, ...head } = s;
  return {
    ...head,
    create() {
      const inst = new FxInstance(s.id, s.duration);
      build(new FxBuilder(inst));
      return inst;
    },
  };
}

/** For tests: resources still alive. */
export const liveResources = (): number => cache.size;
