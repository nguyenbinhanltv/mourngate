import { type BufferGeometry, ClampToEdgeWrapping, DataTexture, DataUtils, HalfFloatType, LinearFilter, NoColorSpace, RedFormat, Vector3, type Node } from 'three/webgpu';
import { float, renderGroup, smoothstep, texture, uniform } from 'three/tsl';

type F = Node<'float'>;
type V2 = Node<'vec2'>;

/**
 * Height of the ground of the current level as one small texture. Everything that is painted on the ground (warnings, marks,
 * cracks, rings) reads it: the vertices ride over drifts and steps, the pixels end where the ground does. Without a level
 * the ground is an endless plane at 0.
 */
const SIZE = 512;
/** Metres per texel; only a level of more than 128 m gets a coarser one. */
const STEP = 0.25;
/** Where there is nothing, or only something far below. */
const NO_GROUND = -1;
/** Ground this far below 0 still carries what lies on it, and paint does not sink any deeper. */
const DIP = 0.15;
/** Here the last of it is gone. Above the black water of the arena. */
const DROP = 0.3;

export interface GroundField {
  minX: number;
  minZ: number;
  step: number;
  /** SIZE x SIZE heights at the centres of the texels, row by row along x. */
  height: Float32Array;
}

const texels = new Uint16Array(SIZE * SIZE);
/** Lives as long as the page; the stage frees its copy on the GPU. */
export const GROUND = new DataTexture(texels, SIZE, SIZE, RedFormat, HalfFloatType);
GROUND.name = 'ground height';
GROUND.wrapS = GROUND.wrapT = ClampToEdgeWrapping;
GROUND.magFilter = GROUND.minFilter = LinearFilter;
GROUND.colorSpace = NoColorSpace;
GROUND.needsUpdate = true;
/** x and z of the first corner, 1 / side length. */
const rect = uniform(new Vector3(0, 0, 1)).setGroup(renderGroup);

let current: GroundField | null = null;
/** null: the endless plane. Returns what it replaces, for tools that lay a floor of their own for a while. */
export function setGround(field: GroundField | null): GroundField | null {
  const before = current;
  current = field;
  if (field) for (let i = 0; i < texels.length; i++) texels[i] = DataUtils.toHalfFloat(field.height[i]!);
  else texels.fill(0);
  GROUND.needsUpdate = true;
  if (field) rect.value.set(field.minX, field.minZ, 1 / (SIZE * field.step));
  return before;
}

/** What the shaders read at a place in the world, metres. */
export function groundAt(x: number, z: number): number {
  const { value } = rect;
  const at = (v: number, from: number): number => Math.min(SIZE - 1.001, Math.max(0, (v - from) * value.z * SIZE - 0.5));
  const u = at(x, value.x), v = at(z, value.y), i = Math.floor(u), j = Math.floor(v), fx = u - i, fz = v - j;
  const h = (k: number): number => DataUtils.fromHalfFloat(texels[k]!);
  const k = j * SIZE + i;
  return (h(k) * (1 - fx) + h(k + 1) * fx) * (1 - fz) + (h(k + SIZE) * (1 - fx) + h(k + SIZE + 1) * fx) * fz;
}

/** Works in both shader stages. */
const heightAt = (xz: V2): F => texture(GROUND, xz.sub(rect.xy).mul(rect.z)).level(float(0)).r as F;
/** World height of what lies at `xz`: up every bump, but not down a drop. For the vertex stage. */
export const groundUnder = (xz: V2): F => heightAt(xz).max(-DIP) as F;
/** 1 on the ground, 0 past its edge. For the fragment stage. */
export const groundHolds = (xz: V2): F => smoothstep(float(-DROP), float(-DIP), heightAt(xz)) as F;

/** Builds the field of one level. Later sources only ever raise the ground. */
export class GroundBaker {
  private readonly field: GroundField;
  private readonly bumps = new Float32Array(SIZE * SIZE).fill(NO_GROUND);
  private readonly points = new Map<BufferGeometry, Float32Array>();

  constructor(minX: number, minZ: number, width: number, depth: number) {
    const step = Math.max(STEP, Math.max(width, depth) / SIZE);
    this.field = { minX, minZ, step, height: new Float32Array(SIZE * SIZE).fill(NO_GROUND) };
  }

  private raise(to: Float32Array, i: number, j: number, y: number): void {
    if (i < 0 || j < 0 || i >= SIZE || j >= SIZE) return;
    const k = j * SIZE + i;
    if (y > to[k]!) to[k] = y;
  }

  /** A height function over the whole field. Every texel gets the highest corner of its square, so no ridge between two of them stands out. */
  surface(at: (x: number, z: number) => number): void {
    const { minX, minZ, step, height } = this.field;
    for (let j = 0; j <= SIZE; j++) {
      for (let i = 0; i <= SIZE; i++) {
        const y = at(minX + i * step, minZ + j * step);
        this.raise(height, i, j, y);
        this.raise(height, i - 1, j, y);
        this.raise(height, i, j - 1, y);
        this.raise(height, i - 1, j - 1, y);
      }
    }
  }

  /** A flat rectangle at height 0. */
  slab(x0: number, z0: number, x1: number, z1: number): void {
    const { minX, minZ, step, height } = this.field;
    const [i0, i1] = [Math.ceil((x0 - minX) / step - 0.5), Math.floor((x1 - minX) / step - 0.5)];
    const [j0, j1] = [Math.ceil((z0 - minZ) / step - 0.5), Math.floor((z1 - minZ) / step - 0.5)];
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) this.raise(height, i, j, 0);
  }

  /** A flat disc at height 0, up to its very edge. */
  disc(x: number, z: number, r: number): void {
    const { minX, minZ, step, height } = this.field;
    r += step * Math.SQRT1_2;
    for (let j = Math.floor((z - r - minZ) / step); j <= (z + r - minZ) / step; j++) {
      for (let i = Math.floor((x - r - minX) / step); i <= (x + r - minX) / step; i++) {
        if (Math.hypot(minX + (i + 0.5) * step - x, minZ + (j + 0.5) * step - z) < r) this.raise(height, i, j, 0);
      }
    }
  }

  /**
   * The upper side of a mesh that lies on the ground, turned by `yaw`. `soft`: something to climb over. It gets a margin of
   * one texel, or the paint would cut its corners.
   */
  mesh(geometry: BufferGeometry, x: number, y: number, z: number, yaw: number, scale: number, soft: boolean): void {
    const { minX, minZ, step, height } = this.field;
    const to = soft ? this.bumps : height;
    let local = this.points.get(geometry);
    if (!local) {
      const p = geometry.getAttribute('position');
      local = new Float32Array(p.count * 3);
      for (let k = 0; k < p.count; k++) local.set([p.getX(k), p.getY(k), p.getZ(k)], k * 3);
      this.points.set(geometry, local);
    }
    const sin = Math.sin(yaw) * scale, cos = Math.cos(yaw) * scale;
    // In texels, so that a texel centre has whole numbers.
    const u = (k: number): number => (x + local[k]! * cos + local[k + 2]! * sin - minX) / step - 0.5;
    const v = (k: number): number => (z - local[k]! * sin + local[k + 2]! * cos - minZ) / step - 0.5;
    const up = (k: number): number => y + local[k + 1]! * scale;
    const { index } = geometry;
    const count = index ? index.count : local.length / 3;
    for (let t = 0; t < count; t += 3) {
      const a = (index ? index.getX(t) : t) * 3, b = (index ? index.getX(t + 1) : t + 1) * 3, c = (index ? index.getX(t + 2) : t + 2) * 3;
      const ya = up(a), yb = up(b), yc = up(c);
      if (Math.max(ya, yb, yc) < -DROP) continue;
      const ua = u(a), va = v(a), ub = u(b), vb = v(b), uc = u(c), vc = v(c);
      const area = (ub - ua) * (vc - va) - (uc - ua) * (vb - va);
      const j1 = Math.floor(Math.max(va, vb, vc)), i1 = Math.floor(Math.max(ua, ub, uc)), i0 = Math.ceil(Math.min(ua, ub, uc));
      if (Math.abs(area) < 1e-9) continue;
      for (let j = Math.ceil(Math.min(va, vb, vc)); j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const wb = ((i - ua) * (vc - va) - (uc - ua) * (j - va)) / area, wc = ((ub - ua) * (j - va) - (i - ua) * (vb - va)) / area;
          if (wb >= 0 && wc >= 0 && wb + wc <= 1) this.raise(to, i, j, ya + (yb - ya) * wb + (yc - ya) * wc);
        }
      }
    }
  }

  finish(): GroundField {
    const { bumps, field } = this;
    for (let j = 0; j < SIZE; j++) {
      for (let i = 0; i < SIZE; i++) {
        const y = bumps[j * SIZE + i]!;
        if (y > NO_GROUND) for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) this.raise(field.height, i + di, j + dj, y);
      }
    }
    return field;
  }
}
