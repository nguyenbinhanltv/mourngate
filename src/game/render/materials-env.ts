import {
  BackSide, ClampToEdgeWrapping, Color, DataTexture, DataUtils, DoubleSide, FrontSide, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, MeshStandardNodeMaterial, NoColorSpace,
  RepeatWrapping, RGBAFormat, UnsignedByteType, Vector4, type Texture,
} from 'three/webgpu';
import {
  attribute, bool, cameraViewMatrix, cross, float, Fn, frontFacing, interleavedGradientNoise, mix, mrt, normalLocal, normalMap, normalViewGeometry, normalWorldGeometry, output,
  positionLocal, positionWorld, screenCoordinate, smoothstep, texture, uniform, uv, varying, vec2, vec3, vec4,
} from 'three/tsl';
import type { Node } from 'three/webgpu';
import { KIT, type KitPiece } from '@/contracts/kit';
import { CellType, type LevelDef, type LightDef } from '@/contracts/level';
import { CELL } from '../core/constants';
import { clamp01, smoothstep as ramp } from '../core/math';
import { createNav, findPath } from '../sim/nav';
import { LIGHT_DEFAULTS } from './lights';
import { limited } from './crowd';
import type { GroundSet } from './kit-loader';
import { OLD_SNOW, snowCover, snowLeft, snowSkin, snowTone, spreadOut, trodden } from './snow-cover';
import { look, U } from './uniforms';

type F = Node<'float'>;
type V2 = Node<'vec2'>;
type V3 = Node<'vec3'>;
type V4 = Node<'vec4'>;

// ------------------------------------------------------------------------------------------------------ shared noise

const N = 256;
const wrap = (v: number, p: number): number => ((v % p) + p) % p;
function hash(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function valueNoise(x: number, y: number, period: number, seed: number): number {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10), v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const x0 = wrap(ix, period), x1 = wrap(ix + 1, period), y0 = wrap(iy, period), y1 = wrap(iy + 1, period);
  const a = hash(x0, y0, seed), b = hash(x1, y0, seed), c = hash(x0, y1, seed), d = hash(x1, y1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
/** Tileable fbm on the unit square, stretched to use most of 0..1. */
export function fbm(u: number, v: number, period: number, octaves: number, seed: number): number {
  let sum = 0, amp = 0.5, norm = 0, p = period;
  for (let o = 0; o < octaves; o++) {
    sum += valueNoise(u * p, v * p, p, seed + o) * amp;
    norm += amp;
    amp *= 0.5;
    p *= 2;
  }
  return Math.min(1, Math.max(0, (sum / norm - 0.5) * 1.7 + 0.5));
}

/** R soft fbm, G distance to the nearest cell border (cracks, cobbles), B fine grain, A random value per cell. */
function createNoiseTexture(): DataTexture {
  const data = new Uint8Array(N * N * 4);
  const cells = 9;
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const u = i / N, v = j / N;
      const wu = u + (fbm(u, v, 6, 3, 91) - 0.5) * 0.035, wv = v + (fbm(u, v, 6, 3, 47) - 0.5) * 0.035;
      const gx = Math.floor(wu * cells), gy = Math.floor(wv * cells);
      let d1 = 9, d2 = 9, id = 0;
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          const cx = wrap(gx + ox, cells), cy = wrap(gy + oy, cells);
          const px = gx + ox + 0.15 + hash(cx, cy, 11) * 0.7 - wu * cells, py = gy + oy + 0.15 + hash(cx, cy, 23) * 0.7 - wv * cells;
          const d = Math.sqrt(px * px + py * py);
          if (d < d1) { d2 = d1; d1 = d; id = hash(cx, cy, 37); } else if (d < d2) d2 = d;
        }
      }
      const k = (j * N + i) * 4;
      data[k] = fbm(u, v, 4, 5, 3) * 255;
      data[k + 1] = Math.min(1, (d2 - d1) * 1.6) * 255;
      data[k + 2] = fbm(u, v, 32, 3, 71) * 255;
      data[k + 3] = id * 255;
    }
  }
  const t = new DataTexture(data, N, N, RGBAFormat, UnsignedByteType);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.colorSpace = NoColorSpace;
  t.name = 'env-noise';
  t.needsUpdate = true;
  return t;
}

/** Slopes baked once, so relief costs a single lookup. */
function createRelief(): DataTexture {
  const n = 256;
  const snow = new Float32Array(n * n), stone = new Float32Array(n * n);
  const cells = 9;
  const rnd = (x: number, y: number, s: number): number => {
    const v = Math.sin((((x % cells) + cells) % cells) * 127.1 + (((y % cells) + cells) % cells) * 311.7 + s * 74.7) * 43758.5453;
    return v - Math.floor(v);
  };
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const u = i / n, v = j / n;
      const crust = fbm(u, v, 5, 5, 29);
      snow[j * n + i] = crust * 0.7 + Math.abs(fbm(u, v, 9, 3, 53) - 0.5) * 0.9;
      const gx = Math.floor(u * cells), gy = Math.floor(v * cells);
      let d1 = 9, d2 = 9;
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          const dx = gx + ox + 0.2 + rnd(gx + ox, gy + oy, 1) * 0.6 - u * cells, dy = gy + oy + 0.2 + rnd(gx + ox, gy + oy, 2) * 0.6 - v * cells;
          const d = Math.hypot(dx, dy);
          if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
        }
      }
      stone[j * n + i] = Math.sqrt(Math.min(1, (d2 - d1) * 1.9)) + crust * 0.15;
    }
  }
  const data = new Uint8Array(n * n * 4);
  const slope = (f: Float32Array, i: number, j: number, dx: number, dy: number, k: number): number => {
    const a = f[((j + dy) % n) * n + ((i + dx) % n)]!, b = f[((j - dy + n) % n) * n + ((i - dx + n) % n)]!;
    return Math.min(255, Math.max(0, 128 + (a - b) * k));
  };
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = (j * n + i) * 4;
      data[k] = slope(snow, i, j, 1, 0, 900);
      data[k + 1] = slope(snow, i, j, 0, 1, 900);
      data[k + 2] = slope(stone, i, j, 1, 0, 420);
      data[k + 3] = slope(stone, i, j, 0, 1, 420);
    }
  }
  const t = new DataTexture(data, n, n, RGBAFormat);
  t.name = 'ground-relief';
  t.wrapS = t.wrapT = RepeatWrapping;
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 2;
  t.colorSpace = NoColorSpace;
  t.needsUpdate = true;
  return t;
}

// ------------------------------------------------------------------------------------------------------ level fields

/**
 * World-space maps of the current level, read by every environment material. Materials are compiled once with the kit;
 * a new level only swaps the textures.
 * mask: R snow, G closeness to walls (0 open floor .. 1 against a wall), B worn path, A boss zone.
 * glow: baked irradiance of all fixtures and shafts with wall shadows, A what the pool of a weak shaft lacks.
 */
export interface LevelFields {
  setLevel(mask: DataTexture, glow: DataTexture, minX: number, minZ: number, sizeX: number, sizeZ: number): void;
  clear(): void;
  noiseAt(p: V2): V4;
  /** Ready-made slopes around 0: RG crusted snow or worn stone, BA rounded cobbles. */
  reliefAt(p: V2): V4;
  maskAt(p: V2): V4;
  glowAt(p: V2): V4;
  dispose(): void;
}

function placeholder(type: typeof HalfFloatType | typeof UnsignedByteType): DataTexture {
  return fieldTexture(type === HalfFloatType ? new Uint16Array(4) : new Uint8Array(4), 1, 1);
}
/** Clamped, linear, no mips: every level field and its placeholder share one format so pipelines never change. */
export function fieldTexture(data: Uint8Array<ArrayBuffer> | Uint16Array<ArrayBuffer>, w: number, h: number): DataTexture {
  const t = new DataTexture(data, w, h, RGBAFormat, data instanceof Uint16Array ? HalfFloatType : UnsignedByteType);
  t.wrapS = t.wrapT = ClampToEdgeWrapping;
  t.magFilter = t.minFilter = LinearFilter;
  t.colorSpace = NoColorSpace;
  t.needsUpdate = true;
  return t;
}

export function createLevelFields(): LevelFields {
  const noise = createNoiseTexture(), relief = createRelief();
  const noMask = placeholder(UnsignedByteType), noGlow = placeholder(HalfFloatType);
  const noiseTex = texture(noise), reliefTex = texture(relief), maskTex = texture(noMask), glowTex = texture(noGlow);
  const rect = uniform(new Vector4(0, 0, 1, 1));
  const toUv = (p: V2): V2 => p.sub(rect.xy).mul(rect.zw) as V2;
  return {
    setLevel(mask, glow, minX, minZ, sizeX, sizeZ) {
      maskTex.value = mask;
      glowTex.value = glow;
      rect.value.set(minX, minZ, 1 / sizeX, 1 / sizeZ);
    },
    clear() {
      maskTex.value = noMask;
      glowTex.value = noGlow;
    },
    noiseAt: (p) => noiseTex.sample(p) as V4,
    reliefAt: (p) => reliefTex.sample(p).sub(0.5) as V4,
    maskAt: (p) => maskTex.sample(toUv(p)) as V4,
    glowAt: (p) => glowTex.sample(toUv(p)) as V4,
    dispose() {
      noise.dispose();
      relief.dispose();
      noMask.dispose();
      noGlow.dispose();
    },
  };
}

// ------------------------------------------------------------------------------------------------------ level bakes

/** Mask pixels per nav cell. */
const MASK_RES = 2;

export function cellAt(level: LevelDef, x: number, z: number): number {
  const cx = Math.floor((x - level.originX) / CELL), cz = Math.floor((z - level.originZ) / CELL);
  return cx < 0 || cz < 0 || cx >= level.w || cz >= level.h ? -1 : cz * level.w + cx;
}

/**
 * Distance in metres from every cell to the nearest cell for which `hit` is true (3-4 chamfer), and which one it is.
 * `cap` ends the search.
 */
export function distanceField(level: LevelDef, hit: (c: number) => boolean, cap = 40): { d: Float32Array; near: Int32Array } {
  const { w, h } = level;
  const d = new Float32Array(w * h).fill(cap), near = new Int32Array(w * h).fill(-1);
  for (let c = 0; c < d.length; c++) if (hit(c)) { d[c] = 0; near[c] = c; }
  const relax = (c: number, x: number, z: number, step: number): void => {
    if (x < 0 || z < 0 || x >= w || z >= h) return;
    const o = z * w + x;
    if (d[o]! + step < d[c]!) { d[c] = d[o]! + step; near[c] = near[o]!; }
  };
  const S = CELL, D = CELL * Math.SQRT2;
  for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) { const c = z * w + x; relax(c, x - 1, z, S); relax(c, x, z - 1, S); relax(c, x - 1, z - 1, D); relax(c, x + 1, z - 1, D); }
  for (let z = h - 1; z >= 0; z--) for (let x = w - 1; x >= 0; x--) { const c = z * w + x; relax(c, x + 1, z, S); relax(c, x, z + 1, S); relax(c, x + 1, z + 1, D); relax(c, x - 1, z + 1, D); }
  return { d, near };
}

/** Metres from the foot of a placed piece, 0 on it: from what bodies walk round, or from the whole of what they walk through. */
export function beside(p: LevelDef['props'][number], x: number, z: number): number {
  const piece = (KIT as Readonly<Record<string, KitPiece>>)[p.piece];
  if (!piece) return Infinity;
  const { size, solid } = piece, scale = p.scale ?? 1, dx = x - p.x, dz = z - p.z;
  if (solid !== 0 && 'r' in solid) return Math.max(0, Math.hypot(dx, dz) - solid.r * scale);
  const { hx, hz } = solid === 0 ? { hx: size[0] / 2, hz: size[1] / 2 } : solid;
  const sin = Math.sin(p.rotY ?? 0), cos = Math.cos(p.rotY ?? 0);
  return Math.hypot(Math.max(0, Math.abs(dx * cos - dz * sin) - hx * scale), Math.max(0, Math.abs(dx * sin + dz * cos) - hz * scale));
}
export const isDrift = (p: LevelDef['props'][number]): boolean => p.piece.startsWith('snow_drift');

/** A step in front of a gate. */
export const inFront = (g: LevelDef['gates'][number]): { x: number; z: number } => ({ x: g.x + Math.sin(g.rotY) * 1.2, z: g.z + Math.cos(g.rotY) * 1.2 });

/** Walks from the hero spawn to every goal. Every `pace` metres `step` gets the place, the direction and the metres walked. */
export function walkWays(level: LevelDef, goals: readonly { x: number; z: number }[], pace: number, step: (x: number, z: number, dx: number, dz: number, walked: number) => void): void {
  const nav = createNav(level);
  const way = new Float32Array(128);
  const { x: sx, z: sz } = level.heroSpawn;
  for (const goal of goals) {
    const n = findPath(nav, sx, sz, goal.x, goal.z, way);
    let ax = sx, az = sz, walked = 0;
    for (let k = 0; k < n; k++) {
      const bx = way[k * 2]!, bz = way[k * 2 + 1]!;
      const len = Math.hypot(bx - ax, bz - az) || 1, dx = (bx - ax) / len, dz = (bz - az) / len;
      for (let t = 0; t < len; t += pace) {
        // People do not walk along rulers.
        const sway = Math.sin((walked + t) * 0.35) * 0.55 + Math.sin((walked + t) * 0.13 + 2) * 0.5;
        step(ax + dx * t - dz * sway, az + dz * t + dx * sway, dx, dz, walked + t);
      }
      walked += len;
      ax = bx;
      az = bz;
    }
  }
}

/** Where feet have worn the ground: every way, and the trampled places of the fights. In the snow the ways to the gates and stations show most: they lead on. */
function wornPaths(level: LevelDef, mw: number, mh: number): Float32Array {
  const out = new Float32Array(mw * mh);
  const px = CELL / MASK_RES;
  const stamp = (x: number, z: number, r: number, v: number): void => {
    const x0 = Math.max(0, Math.floor((x - r - level.originX) / px)), x1 = Math.min(mw - 1, Math.ceil((x + r - level.originX) / px));
    const z0 = Math.max(0, Math.floor((z - r - level.originZ) / px)), z1 = Math.min(mh - 1, Math.ceil((z + r - level.originZ) / px));
    for (let j = z0; j <= z1; j++) {
      for (let i = x0; i <= x1; i++) {
        const d = Math.hypot(level.originX + (i + 0.5) * px - x, level.originZ + (j + 0.5) * px - z) / r;
        if (d < 1) out[j * mw + i] = Math.max(out[j * mw + i]!, v * (1 - d * d));
      }
    }
  };
  const main = [...level.stations, ...level.gates.map(inFront)];
  const width = (walked: number): number => 1.5 + 0.35 * Math.sin(walked * 0.8);
  walkWays(level, main, 0.4, (x, z, _dx, _dz, walked) => stamp(x, z, width(walked), 1));
  walkWays(level, level.spawns, 0.4, (x, z, _dx, _dz, walked) => {
    const c = cellAt(level, x, z), snow = c >= 0 && level.zones[level.zone[c]!]!.mood === 'snow';
    stamp(x, z, width(walked) * (snow ? 0.84 : 1), snow ? 0.72 : 1);
  });
  for (const s of level.spawns) stamp(s.x, s.z, s.spread + 1.2, 0.62);
  // Nobody walks through a heap of snow. Round its foot the snow stays, or its rim would be a line on bare paving.
  for (const p of level.props) {
    if (!isDrift(p)) continue;
    const reach = 3.5;
    for (let j = Math.max(0, Math.floor((p.z - reach - level.originZ) / px)); j <= Math.min(mh - 1, (p.z + reach - level.originZ) / px); j++) {
      for (let i = Math.max(0, Math.floor((p.x - reach - level.originX) / px)); i <= Math.min(mw - 1, (p.x + reach - level.originX) / px); i++) {
        out[j * mw + i]! *= ramp(0.2, 0.85, beside(p, level.originX + (i + 0.5) * px, level.originZ + (j + 0.5) * px));
      }
    }
  }
  return out;
}

export function bakeMask(level: LevelDef): DataTexture {
  const { w, h } = level;
  const mw = w * MASK_RES, mh = h * MASK_RES;
  const mood = level.zones.map((z) => z.mood);
  const { d: toWall } = distanceField(level, (c) => level.cells[c] === CellType.Wall, 3);
  const { d: toLow } = distanceField(level, (c) => level.cells[c] === CellType.Low, 3);
  const cellSnow = new Float32Array(w * h), cellBoss = new Float32Array(w * h);
  for (let c = 0; c < w * h; c++) {
    cellSnow[c] = mood[level.zone[c]!] === 'snow' ? 1 : 0;
    cellBoss[c] = mood[level.zone[c]!] === 'boss' ? 1 : 0;
  }
  const path = wornPaths(level, mw, mh);
  // Bilinear read of a cell field at a mask pixel.
  const read = (f: Float32Array, i: number, j: number): number => {
    const x = Math.min(w - 1.001, Math.max(0, (i + 0.5) / MASK_RES - 0.5)), z = Math.min(h - 1.001, Math.max(0, (j + 0.5) / MASK_RES - 0.5));
    const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz, c = iz * w + ix;
    return (f[c]! * (1 - fx) + f[c + 1]! * fx) * (1 - fz) + (f[c + w]! * (1 - fx) + f[c + w + 1]! * fx) * fz;
  };
  const data = new Uint8Array(mw * mh * 4);
  for (let j = 0; j < mh; j++) {
    for (let i = 0; i < mw; i++) {
      const k = (j * mw + i) * 4;
      const wall = Math.max(clamp01(1.15 - read(toWall, i, j) / 1.7), 0.55 * clamp01(1.1 - read(toLow, i, j) / 0.9));
      data[k] = read(cellSnow, i, j) * 255;
      data[k + 1] = wall * wall * 255;
      data[k + 2] = clamp01(path[j * mw + i]!) * 255;
      data[k + 3] = read(cellBoss, i, j) * 255;
    }
  }
  const t = fieldTexture(data, mw, mh);
  t.name = 'level-mask';
  return t;
}

/** Share of a real light that the bake adds. The nearest fixtures also get real lights, all others live from this. */
const GLOW_SHARE = 0.5;
/** Radius of the cold pool under a moon shaft, metres. */
export const SHAFT_RADIUS = 2.3;
/** Light that every shaft leaves on the floor at least. Most are set to a third of it, and then the beam ends in nothing. */
const POOL = 3.6;

/** Irradiance on the ground from all fixtures plus `extra`, one texel per cell, shadowed by walls and pillars. */
export function bakeGlow(level: LevelDef, extra: readonly LightDef[]): DataTexture {
  const { w, h } = level;
  const block = new Uint8Array(w * h);
  for (let c = 0; c < block.length; c++) block[c] = level.cells[c] === CellType.Wall ? 1 : 0;
  for (const p of level.props) {
    const kit = (KIT as Readonly<Record<string, KitPiece>>)[p.piece];
    if (!kit || kit.solid === 0 || !('r' in kit.solid) || kit.size[2] < 2 || kit.solid.r < 0.45) continue;
    const r = kit.solid.r * (p.scale ?? 1) * 0.85;
    for (let z = p.z - r; z <= p.z + r; z += CELL / 2) for (let x = p.x - r; x <= p.x + r; x += CELL / 2) if ((x - p.x) ** 2 + (z - p.z) ** 2 <= r * r) { const c = cellAt(level, x, z); if (c >= 0) block[c] = 1; }
  }
  const sum = new Float32Array(w * h * 3), moon = new Float32Array(w * h);
  const colour = new Color();
  for (const l of [...level.lights, ...extra]) {
    const base = LIGHT_DEFAULTS[l.kind];
    colour.setHex(l.color ?? base.color);
    const power = (l.intensity ?? base.intensity) * GLOW_SHARE;
    const reach = l.kind === 'moonshaft' ? SHAFT_RADIUS * 1.5 : (l.radius ?? base.radius) * 1.15;
    addLight(level, block, sum, moon, l, colour, power, reach);
  }
  const data = new Uint16Array(w * h * 4);
  for (let c = 0; c < w * h; c++) {
    for (let k = 0; k < 3; k++) data[c * 4 + k] = DataUtils.toHalfFloat(sum[c * 3 + k]!);
    data[c * 4 + 3] = DataUtils.toHalfFloat(moon[c]!);
  }
  const t = fieldTexture(data, w, h);
  t.name = 'level-glow';
  return t;
}

function addLight(level: LevelDef, block: Uint8Array, sum: Float32Array, moon: Float32Array, l: LightDef, colour: Color, power: number, reach: number): void {
  const { w, h, originX, originZ } = level;
  const x0 = Math.max(0, Math.floor((l.x - reach - originX) / CELL)), x1 = Math.min(w - 1, Math.ceil((l.x + reach - originX) / CELL));
  const z0 = Math.max(0, Math.floor((l.z - reach - originZ) / CELL)), z1 = Math.min(h - 1, Math.ceil((l.z + reach - originZ) / CELL));
  const high = Math.max(0.8, l.y);
  for (let j = z0; j <= z1; j++) {
    for (let i = x0; i <= x1; i++) {
      const x = originX + (i + 0.5) * CELL, z = originZ + (j + 0.5) * CELL;
      const dx = l.x - x, dz = l.z - z;
      const flat = Math.hypot(dx, dz);
      if (flat > reach) continue;
      let e: number;
      if (l.kind === 'moonshaft') {
        const pool = 1 - ramp(SHAFT_RADIUS * 0.55, SHAFT_RADIUS * 1.25, flat);
        e = power * 0.13 * pool;
        moon[j * w + i] = Math.max(moon[j * w + i]!, Math.max(0, POOL - power * 0.13) * pool);
      }
      else {
        const d2 = flat * flat + high * high;
        e = ((power * high) / (d2 * Math.sqrt(d2))) * (1 - (flat / reach) ** 2) ** 2;
        // Three rays to a slightly spread source give soft shadow edges.
        let seen = 0;
        for (let s = -1; s <= 1; s++) seen += clear(level, block, x, z, l.x - (dz / (flat + 0.01)) * s * 0.3, l.z + (dx / (flat + 0.01)) * s * 0.3) ? 1 : 0;
        e *= seen / 3;
      }
      const k = (j * w + i) * 3;
      sum[k] = sum[k]! + e * colour.r;
      sum[k + 1] = sum[k + 1]! + e * colour.g;
      sum[k + 2] = sum[k + 2]! + e * colour.b;
    }
  }
}

function clear(level: LevelDef, block: Uint8Array, ax: number, az: number, bx: number, bz: number): boolean {
  const len = Math.hypot(bx - ax, bz - az);
  const steps = Math.ceil(len / (CELL * 0.7));
  // The last stretch is skipped: fixtures hang on walls and stand against pillars.
  for (let s = 0; s < steps && len * (1 - s / steps) > 0.9; s++) {
    const c = cellAt(level, ax + ((bx - ax) * s) / steps, az + ((bz - az) * s) / steps);
    if (c >= 0 && block[c] === 1 && s > 0) return false;
  }
  return true;
}

// ------------------------------------------------------------------------------------------------- instance transform

/** Instance attributes: iA = position + uniform scale, iB = rotation quaternion, iC = tint, seed, fade 0..1, and
 * clip height (role clip), `topAndSnow` (role occluder) or share of snow that stays on it (all others). */
const iA = attribute('iA', 'vec4') as V4;
const iB = attribute('iB', 'vec4') as V4;
const iC = attribute('iC', 'vec4') as V4;
const rotate = (v: V3): V3 => v.add(cross(iB.xyz, cross(iB.xyz, v).add(v.mul(iB.w))).mul(2)) as V3;

/** The shadow pass reuses positionNode, so the whole transform including the normal lives here. */
export const instancePosition = Fn(() => {
  normalLocal.assign(rotate(normalLocal));
  return rotate(positionLocal.mul(iA.w) as V3).add(iA.xyz);
})();

export const INSTANCE = { a: iA, b: iB, c: iC, rotate };

// --------------------------------------------------------------------------------------------------------- materials

/** floor: puddles, no fade. yard: the same under the snow of the ground it is let into. cloth: rugs. drift: snow heaps, which have the surface of the ground (terrain.ts). prop: plain. occluder: upper part dissolves with iC.z. clip: hidden above iC.w (gate grilles). */
export type EnvRole = 'floor' | 'yard' | 'cloth' | 'drift' | 'prop' | 'occluder' | 'clip';

export interface EnvSource {
  name: string;
  color: Color;
  roughness: number;
  metalness: number;
  emissive: Color;
  map: Texture | null;
  normalMap: Texture | null;
  roughnessMap: Texture | null;
  metalnessMap: Texture | null;
  aoMap: Texture | null;
  emissiveMap: Texture | null;
  /** Stand-in pieces: no textures; uv carries roughness and metalness, detail comes from noise. */
  procedural: boolean;
}

/** Height below which an occluder never fades. */
export const OCCLUDER_KEEP = 1.27;
/** One number for two things that an occluder has to know: the height of its top in the world, in sixteenths of a metre, and the share of snow on it. */
export const topAndSnow = (top: number, snow: number): number => Math.ceil(top * 16) + snow * 0.5;

/** Mean linear luminance of the painted paving. */
const FLOOR_TONE = 0.12;

/** Snow throws the light of the open sky back at itself and at everything that stands in it. */
export const skyBounce = (snow: F): V3 => U.ambient.rgb.mul(snow.mul(0.95)) as V3;

/** Slow brightness wander of all baked fixture light. */
export const flicker = U.time.mul(9.1).sin().mul(0.05).add(U.time.mul(5.3).sin().mul(0.05)).add(1) as F;

export function createEnvMaterial(src: EnvSource, role: Exclude<EnvRole, 'drift'>, fields: LevelFields, ground: GroundSet = {}): MeshStandardNodeMaterial {
  const paving = role === 'floor' || role === 'yard';
  const m = new MeshStandardNodeMaterial();
  m.name = `env-${src.name}-${role}`;
  m.positionNode = instancePosition;

  const p = positionWorld;
  const seed = varying(iC.y) as F;
  const tint = varying(iC.x) as F;
  const up = normalWorldGeometry.y;
  // One plane, skewed on steep faces only, stands in for triplanar mapping without two more lookups.
  const skew = p.y.mul(smoothstep(float(0.8), float(0.3), up.abs()));
  const flat = vec2(p.x.add(skew.mul(0.83)), p.z.add(skew.mul(0.47))) as V2;
  const broad = fields.noiseAt(flat.mul(0.11) as V2);
  const mid = fields.noiseAt(flat.mul(0.53).add(vec2(seed.mul(3.7), seed.mul(5.1))) as V2);
  const mask = fields.maskAt(p.xz as V2);
  const lit = fields.glowAt(p.xz as V2);
  // Where the moon falls in, its own colour is lifted to what a beam of that kind has to leave on the stones.
  const baked = lit.rgb.mul(lit.a.mul(look('pools').mul(0.6)).div(lit.rgb.dot(vec3(0.2126, 0.7152, 0.0722)).max(0.05)).add(1)) as V3;
  const st = uv() as V2;
  // The air takes fine detail before it takes light: from the hero to the top of the picture, textures blur and relief flattens.
  const far = smoothstep(float(1), float(7.5), U.hero.z.sub(p.z)) as F;
  const softer = far.mul(2.6) as F;

  let albedo = attribute('color', 'vec3').mul(vec3(src.color.r, src.color.g, src.color.b)) as V3;
  let rough = float(src.roughness) as F;
  let metal = float(src.metalness) as F;
  let ao = float(1) as F;
  if (src.map) {
    const paint = texture(src.map, st).bias(softer).rgb as V3;
    // Paving is what everybody stands on: its stones differ by half of what is painted, or bodies drown in the pattern.
    albedo = albedo.mul(paving ? paint.mul(paint.dot(vec3(0.2126, 0.7152, 0.0722)).max(0.004).div(FLOOR_TONE).pow(-0.4)) : paint) as V3;
  }
  // Occlusion, roughness and metalness usually share one image: read it once.
  const reads = new Map<Texture, V4>();
  const read = (t: Texture): V4 => {
    let node = reads.get(t);
    if (!node) reads.set(t, (node = texture(t, st).toVar() as V4));
    return node;
  };
  if (src.roughnessMap) rough = rough.mul(read(src.roughnessMap).g) as F;
  if (src.metalnessMap) metal = metal.mul(read(src.metalnessMap).b) as F;
  if (src.aoMap) ao = read(src.aoMap).r as F;
  // A stone worn smooth shines a little; only standing water is a mirror. Before the damp, or every wet stone would count as one.
  // It spreads the light that it mirrored before, so its own colour gives some back: the floor as a whole stays as bright as it was.
  if (paving) {
    const dull = look('worn').mul(metal.oneMinus()).mul(rough.negate().add(0.55).max(0)).toVar();
    rough = rough.add(dull) as F;
    albedo = albedo.mul(dull.mul(0.8).oneMinus()) as V3;
  }
  if (src.procedural) {
    rough = st.x as F;
    metal = st.y as F;
    const fine = fields.noiseAt(flat.mul(1.9) as V2);
    albedo = albedo.mul(fine.b.mul(0.5).add(fine.r.mul(0.45)).add(0.52)) as V3;
    rough = rough.add(fine.b.sub(0.5).mul(0.25)) as F;
  }

  // Tint per instance (lightness and a hint of warm or cold), then stains that ignore piece borders, so repeated
  // modules do not read as copies. Out in the snow there is little of the soot.
  albedo = albedo.mul(tint).mul(mix(vec3(1, 1, 0.97), vec3(0.9, 1.01, 1.15), seed)).mul(broad.r.mul(0.7).add(0.62)) as V3;
  const wall = mask.g;
  const low = smoothstep(float(1.5), float(0), p.y).mul(up.abs().oneMinus()) as F;
  // The top of a wall or a pillar is as close to the wall as its foot, but no dirt is swept there.
  const coping = smoothstep(float(1.7), float(2.5), p.y).mul(smoothstep(float(0.5), float(0.85), up)).mul(mask.r.oneMinus()).mul(look('copings')) as F;
  const grime = wall.mul(up.max(0)).mul(coping.oneMinus()).mul(0.75).add(low.mul(0.6)).mul(mid.r.mul(0.7).add(0.55)).clamp(0, 0.85).mul(mask.r.mul(-0.65).add(1)) as F;
  albedo = mix(albedo, albedo.mul(vec3(0.29, 0.27, 0.24)), grime) as V3;
  ao = ao.mul(grime.mul(0.6).oneMinus()) as F;

  // Rubble and mortar, as where a wall is cut open.
  const joint = smoothstep(float(0.02), float(0.16), mid.g);
  albedo = mix(albedo, vec3(0.14, 0.126, 0.102).mul(joint.mul(0.85).add(0.15)).mul(mid.b.mul(0.9).add(broad.r.mul(0.5)).add(0.15)), coping.mul(0.8)) as V3;

  // Moss likes shade, upward faces and wall feet. None grows on snow or metal.
  const moss = smoothstep(float(0.56), float(0.8), broad.a.mul(0.12).add(mid.r.mul(0.55)).add(wall.mul(0.26)).add(up.mul(0.1)))
    .mul(mask.r.oneMinus()).mul(metal.oneMinus()).mul(0.7) as F;
  albedo = mix(albedo, vec3(0.027, 0.034, 0.019).mul(mid.b.add(0.55)), moss) as V3;
  rough = mix(rough, float(0.95), moss) as F;

  // Snow lies on what faces up, thicker where the noise is high, thin on worn paths.
  const lie = up.add(mid.r.sub(0.5).mul(0.62)).add(mid.b.sub(0.5).mul(0.2));
  // What moves has shaken most of it off.
  const rest = role === 'clip' ? float(0.25) : role === 'occluder' ? varying(iC.w.fract().mul(2)) : varying(iC.w);
  let snow = smoothstep(float(0.42), float(0.86), lie).mul(mask.r).mul(paving ? mask.b.mul(0.85).oneMinus() : rest) as F;
  let white = snowTone(broad.r as F, mid.r as F).mul(mid.b.mul(0.16).add(0.86)) as V3;
  if (role === 'cloth') {
    // A carpet lies on the way, and the feet have worn its snow as they wore that of the ground beside it. Cloth gives under
    // them and lets go of it sooner than stone does.
    const { broad: wide, mid: near, fine, depth, tread, slush } = snowCover(fields, p, float(1) as F, float(0) as F);
    const on = look('carpet');
    // What is left is pressed into the weave: patches as wide as a step, thin at their rims.
    const left = smoothstep(float(0.08), float(0.66), depth.sub(0.17).add(near.r.sub(0.5).mul(0.55)).add(fine.r.sub(0.5).mul(0.3)));
    snow = mix(snow, left.mul(0.94).mul(mask.r), on) as F;
    white = mix(white, trodden(snowTone(wide.r as F, near.r as F), tread, slush).mul(fine.b.mul(0.3).add(0.68)), on) as V3;
  }
  // A slab let into a yard lies under the snow of that ground: thin where it is thin there, grey where the feet go. It is smooth, so
  // the wind takes more of it, and least of all from what is cut into the stone.
  let skin: { slope: V2; slush: F; on: F } | null = null;
  if (role === 'yard') {
    const cover = snowCover(fields, p, float(1) as F, float(0) as F);
    const { color, slope } = snowSkin(fields, ground.snow, spreadOut(p), cover);
    const on = look('slab');
    const cut = smoothstep(float(0.9), float(0.45), up).max(ao.oneMinus().mul(1.4)).clamp(0, 1) as F;
    // What looks out is as grey as the paving of the yard. The same stone is warm in the halls, and between snow that is olive.
    albedo = mix(albedo, albedo.dot(vec3(0.2126, 0.7152, 0.0722)).mul(vec3(0.96, 1, 1.02)), on.mul(0.85)) as V3;
    snow = mix(snow, snowLeft(cover.depth.sub(0.34).add(cut.mul(0.3)) as F, cut.oneMinus() as F).mul(mask.r), on) as F;
    white = mix(white, color, on) as V3;
    // What is cut deep shows in the crust above it.
    skin = { slope, slush: cover.slush, on: on.mul(snow).mul(0.8) as F };
  }
  albedo = mix(albedo, white, snow) as V3;
  if (role !== 'cloth' && role !== 'clip') {
    // Wind-blown frost on the sides, so that stone in the open is grey and not a black cut-out.
    const frost = smoothstep(float(0.3), float(0.68), mid.r.mul(0.6).add(broad.r.mul(0.45))).mul(0.56).mul(mask.r).mul(rest).mul(metal.oneMinus()).mul(skin ? look('slab').mul(0.7).oneMinus() : 1);
    albedo = mix(albedo, vec3(OLD_SNOW.r, OLD_SNOW.g, OLD_SNOW.b), frost) as V3;
  }
  rough = mix(rough, float(0.82), snow) as F;
  metal = metal.mul(snow.oneMinus()) as F;

  // Damp everywhere to a degree; cracks and standing water only on floors.
  const damp = smoothstep(float(0.5), float(0.82), broad.r.add(mid.r.mul(0.22)).add(U.wetness.mul(0.3)).sub(0.1)).mul(snow.oneMinus()) as F;
  const soaked = role === 'cloth' ? damp.mul(0.5) : damp;
  albedo = albedo.mul(soaked.mul(0.3).oneMinus()) as V3;
  rough = mix(rough, rough.mul(0.6), role === 'cloth' ? float(0) : damp) as F;
  let puddle: F | null = null;
  let glow: V3 | null = null;
  let sheen: V3 | null = null;
  if (role === 'cloth') {
    // Dust and tread wear take the colour out of old carpets, most of all in the middle of the way.
    const worn = mid.r.mul(0.55).add(broad.r.mul(0.5)).clamp(0, 0.85);
    albedo = mix(albedo, albedo.dot(vec3(0.5, 0.35, 0.15)).add(0.006).mul(vec3(1, 0.82, 0.66)), worn.mul(0.8)).mul(mid.b.mul(0.5).add(0.72)) as V3;
  } else if (paving) {
    const vein = broad.g;
    const broken = smoothstep(float(0.5), float(0.68), broad.a.mul(0.1).add(broad.r.mul(0.5)).add(mid.r.mul(0.38)).add(mask.a.mul(0.1)));
    const crack = smoothstep(float(0.075), float(0.02), vein).mul(broken).mul(up.max(0)).mul(snow.oneMinus()) as F;
    albedo = albedo.mul(crack.mul(0.72).oneMinus()) as V3;
    // The bell wakes: fire under the choir shows through the cracks.
    const heat = U.bossPhase.mul(0.6).clamp(0, 1).mul(mask.a).mul(broken);
    const pulse = U.time.mul(1.7).add(broad.r.mul(9)).sin().mul(0.18).add(0.82);
    glow = vec3(1, 0.115, 0.045).mul(smoothstep(float(0.055), float(0.01), vein).mul(3.4).add(smoothstep(float(0.4), float(0), vein).pow(2).mul(0.16))).mul(heat).mul(pulse) as V3;

    puddle = smoothstep(float(0.66), float(0.8), broad.r.mul(0.72).add(mid.r.mul(0.24)).add(U.wetness.mul(0.2)).add(mask.a.mul(0.05)).add(crack.mul(0.06)))
      .mul(snow.oneMinus()).mul(smoothstep(float(0.6), float(0.9), up)) as F;
    rough = mix(rough, mix(float(0.16), float(0.38), look('puddles')), puddle) as F;
    albedo = albedo.mul(puddle.mul(0.5).oneMinus()) as V3;
    // Water mirrors the haze and the fires around it.
    sheen = U.fogColor.mul(0.055).add(baked.mul(0.05)).mul(puddle.mul(0.85).add(damp.mul(0.15))).mul(mid.b.mul(0.5).add(0.75)) as V3;
  }

  // Tall pieces nearer to the camera than the hero turn into dark silhouettes that frame the picture. Not in the snow:
  // the open sky lights everything there.
  const near = smoothstep(float(3.5), float(8), p.z.sub(U.hero.z)).mul(smoothstep(float(0.4), float(1.6), p.y));
  albedo = albedo.mul(near.mul(mask.r.mul(-0.68).add(0.72)).mul(coping.mul(-0.6).add(1)).oneMinus()) as V3;

  if (role === 'occluder') {
    // The cut looks onto dark rubble instead of into an empty shell; it is lit like the flat top it stands for.
    // High up no lamp reaches the cut, and a pillar on its way down looked like a black pipe.
    const pale = look('lowered').mul(varying(iC.z).oneMinus()).mul(2.2).add(1);
    albedo = frontFacing.select(albedo, vec3(0.075, 0.07, 0.062).mul(mid.b.mul(0.9).add(mid.g.mul(0.5)).add(0.1)).mul(pale)) as V3;
    m.side = DoubleSide;
  } else m.side = FrontSide;
  m.shadowSide = BackSide;

  let normal: V3;
  if (src.normalMap) normal = normalMap(texture(src.normalMap, st).bias(softer), vec2(1, 1).mul(far.mul(-0.6).add(1)).mul(paving ? 0.85 : 1.15)) as unknown as V3;
  else if (src.procedural) {
    const r = fields.reliefAt(flat.mul(0.43) as V2);
    normal = cameraViewMatrix.mul(vec4(normalWorldGeometry.sub(vec3(r.x, r.x.add(r.y).mul(0.5), r.y).mul(0.5)), 0)).xyz.normalize() as V3;
  }
  else normal = normalViewGeometry as V3;
  if (role === 'occluder') normal = frontFacing.select(normal, cameraViewMatrix.mul(vec4(0, 1, 0, 0)).xyz) as V3;
  const smooth = puddle ? snow.mul(0.6).max(puddle.mul(0.94)) : snow.mul(0.6);
  const plain = mix(normal, normalViewGeometry, role === 'occluder' ? frontFacing.select(smooth, float(0)) : smooth) as V3;
  m.normalNode = (skin ? mix(plain, cameraViewMatrix.mul(vec4(vec3(skin.slope.x.negate(), 1, skin.slope.y.negate()).normalize(), 0)).xyz, skin.on) : plain).normalize();

  m.colorNode = vec4(albedo, 1);
  m.roughnessNode = (skin ? mix(rough, mix(float(0.8), float(0.6), skin.slush), skin.on) : rough).clamp(0.06, 1);
  m.metalnessNode = metal;
  m.aoNode = skin ? mix(ao, mask.g.mul(0.35).oneMinus(), skin.on) : ao;
  // Water gives back the lamps above it: soft streaks, and never brighter than what they light.
  if (paving) m.outputNode = mix(output, limited(0.16, 0.2), look('puddles'));
  // The bake is made for the ground; it thins out with height and on faces that look away from the floor.
  const lamp = baked.mul(p.y.max(0).mul(-0.38).exp()).mul(up.mul(0.3).add(0.7)).mul(mask.r.mul(-0.5).add(1)).mul(flicker).add(skyBounce(mask.r as F)).add(U.ambient.rgb.mul(vec3(1.15, 1, 0.8)).mul(coping.mul(1.5)));
  // Bright snow needs less of the baked pools than dark stone.
  m.lightMapNode = skin ? mix(lamp, lit.rgb.mul(flicker).mul(0.34).add(skyBounce(mask.r as F)), skin.on) : lamp;
  let light: V3 | null = glow;
  const own = vec3(src.emissive.r, src.emissive.g, src.emissive.b) as V3;
  if (src.emissiveMap) light = (light ?? vec3(0)).add(texture(src.emissiveMap, st).rgb.mul(own)) as V3;
  else if (src.emissive.r + src.emissive.g + src.emissive.b > 0) light = (light ?? vec3(0)).add(own) as V3;
  if (sheen) {
    m.emissiveNode = light ? light.add(sheen) : sheen;
    // A reflection is no light source: it stays out of the bloom input.
    m.mrtNode = mrt({ emissive: vec4(light ?? vec3(0), 1) });
  } else if (light) m.emissiveNode = light;

  if (role === 'occluder') {
    const fade = varying(iC.z) as F;
    const above = p.y.sub(OCCLUDER_KEEP).sub(mid.r.mul(0.05));
    // A cut that sinks from the top. Dots over the whole piece looked like a broken mesh.
    const cut = varying(mix(iC.w.floor().div(16), float(OCCLUDER_KEEP), iC.z)) as F;
    const standing = p.y.sub(cut).lessThan(mid.r.mul(0.05));
    m.maskNode = look('lowered').greaterThan(0.5).select(standing, above.lessThan(0).or(interleavedGradientNoise(screenCoordinate.xy).greaterThanEqual(fade)));
    // A faded pillar still throws its shadow: the hero knows it is there.
    m.maskShadowNode = bool(true);
  } else if (role === 'clip') {
    m.maskNode = p.y.lessThan(varying(iC.w));
  }
  return m;
}
