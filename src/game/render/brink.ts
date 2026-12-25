import type { BufferGeometry } from 'three/webgpu';
import type { LevelDef } from '@/contracts/level';
import { clamp } from '../core/math';
import { fbm } from './materials-env';

/** Metres between two points of the grid that outlines are cut from. */
const G = 0.2;
/** Points on both sides that the brush reads which rounds an outline, and its sigma in points. */
const BRUSH = 4;
const SIGMA = 1.6;
/** Snow reaches past what carries it: below a half the outline moves outwards, by 0.16 m here. */
const CUT = 0.3;
/** How far the wind has broken the outline up, as share of the brush: 0.15 m to either side. */
const RAGGED = 0.8;
/** Lumps of 0.5 and 0.25 m: of smaller ones the points of the grid would make teeth. Some metres lie calm, others are torn. */
const rags = (x: number, z: number, seed: number): number => (fbm(x / 4.8, z / 4.8, 9, 2, seed) - 0.5) * RAGGED * (0.6 + 0.5 * fbm(x / 11, z / 11, 5, 1, seed + 5));
/** Finer than the grid can carry, so the points of the outline themselves are moved: lumps of 0.45 m, up to 7 cm outwards. Inwards the corners of the rock would look out. */
const FRAY = 0.07;
const fray = (x: number, z: number, seed: number): number => -fbm(x / 4, z / 4, 9, 1, seed + 11) * FRAY;
/** Crumbs of 0.27 m on the points of the outline and on those between them, up to so many metres outwards. */
const CRUMB = 0.09;
/** Islands and holes below this many square metres would be shards, not snow. */
const SHARD = 1.8;
/** Distances and heights are worked out up to here, metres. */
const FAR = 6;
/** Steps along the way from an outline to the middle of the snow, and the directions they may take. */
const PACE = 0.1;
const ROUND = Array.from({ length: 20 }, (_, k) => [Math.sin((k * Math.PI) / 10), Math.cos((k * Math.PI) / 10)] as const);

/** Points of a square grid in the plane of the ground. */
export interface Lattice { x0: number; z0: number; nx: number; nz: number }

/** The outline of snow that ends in the open. */
export interface Outline {
  /** Metres from the outline, positive on the snow. */
  inside(x: number, z: number): number;
  /** For every point of the outline: x and z where the way to the middle of the snow first is as far from the edge as each of the insets. */
  points: Float32Array;
  /** Pairs of points that follow each other; a face spanned from the pair to the snow looks up. */
  runs: Uint32Array;
}

export function lattice(x0: number, z0: number, x1: number, z1: number): Lattice {
  return { x0, z0, nx: Math.ceil((x1 - x0) / G) + 1, nz: Math.ceil((z1 - z0) / G) + 1 };
}
export const latticeX = (l: Lattice, k: number): number => l.x0 + (k % l.nx) * G;
export const latticeZ = (l: Lattice, k: number): number => l.z0 + Math.floor(k / l.nx) * G;

/** Bilinear read of values on the grid. */
export function reader(l: Lattice, f: Float32Array): (x: number, z: number) => number {
  const { nx, nz } = l;
  return (x, z) => {
    const u = clamp((x - l.x0) / G, 0, nx - 1.001), v = clamp((z - l.z0) / G, 0, nz - 1.001);
    const i = Math.floor(u), j = Math.floor(v), fx = u - i, fz = v - j, k = j * nx + i;
    return (f[k]! * (1 - fx) + f[k + 1]! * fx) * (1 - fz) + (f[k + nx]! * (1 - fx) + f[k + nx + 1]! * fx) * fz;
  };
}

/** Calls `lay` with every point of the grid inside of a circle. */
export function disc(l: Lattice, x: number, z: number, r: number, lay: (k: number) => void): void {
  for (let j = Math.max(0, Math.ceil((z - r - l.z0) / G)); j <= Math.min(l.nz - 1, (z + r - l.z0) / G); j++) {
    for (let i = Math.max(0, Math.ceil((x - r - l.x0) / G)); i <= Math.min(l.nx - 1, (x + r - l.x0) / G); i++) {
      if (Math.hypot(l.x0 + i * G - x, l.z0 + j * G - z) < r) lay(j * l.nx + i);
    }
  }
}

/**
 * Calls `lay` with every point of the grid under those faces of a placed piece that snow stays on, and the height there.
 * `peak` gets the corners of everything that looks up, each with the point nearest to it: the highest places lie between the points.
 */
export function ledges(l: Lattice, geometry: BufferGeometry, p: LevelDef['props'][number], lay: (k: number, y: number) => void, peak: (k: number, y: number) => void): void {
  const at = geometry.getAttribute('position'), { index } = geometry;
  const scale = p.scale ?? 1, sin = Math.sin(p.rotY ?? 0) * scale, cos = Math.cos(p.rotY ?? 0) * scale, lift = p.y ?? 0;
  const u = (k: number): number => (p.x + at.getX(k) * cos + at.getZ(k) * sin - l.x0) / G;
  const v = (k: number): number => (p.z - at.getX(k) * sin + at.getZ(k) * cos - l.z0) / G;
  const count = index ? index.count : at.count;
  for (let t = 0; t < count; t += 3) {
    const [a, b, c] = [0, 1, 2].map((n) => (index ? index.getX(t + n) : t + n)) as [number, number, number];
    const ya = at.getY(a) * scale + lift, yb = at.getY(b) * scale + lift, yc = at.getY(c) * scale + lift;
    const ua = u(a), va = v(a), ub = u(b) - ua, vb = v(b) - va, uc = u(c) - ua, vc = v(c) - va;
    // Twice the area seen from above against the rise of the face: steeper than 50 degrees keeps no snow.
    const flat = vb * uc - ub * vc;
    const tilt = Math.hypot((yb - ya) * vc - (yc - ya) * vb, (yb - ya) * uc - (yc - ya) * ub) / G;
    if (flat < 1e-6) continue;
    for (const [cu, cv, y] of [[ua, va, ya], [ua + ub, va + vb, yb], [ua + uc, va + vc, yc]] as const) {
      const i = Math.round(cu), j = Math.round(cv);
      if (i >= 0 && i < l.nx && j >= 0 && j < l.nz) peak(j * l.nx + i, y);
    }
    if (tilt > flat * 1.2) continue;
    const i0 = Math.max(0, Math.ceil(ua + Math.min(0, ub, uc))), i1 = Math.min(l.nx - 1, Math.floor(ua + Math.max(0, ub, uc)));
    const j0 = Math.max(0, Math.ceil(va + Math.min(0, vb, vc))), j1 = Math.min(l.nz - 1, Math.floor(va + Math.max(0, vb, vc)));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const wb = ((j - va) * uc - (i - ua) * vc) / flat, wc = ((i - ua) * vb - (j - va) * ub) / flat;
        if (wb >= 0 && wc >= 0 && wb + wc <= 1) lay(j * l.nx + i, ya + (yb - ya) * wb + (yc - ya) * wc);
      }
    }
  }
}

/** Replaces every value by what `gather` makes of its neighbours up to `r` points away: first along the rows, then along the columns. */
function sweep(l: Lattice, f: Float32Array, r: number, gather: (from: Float32Array, k: number, first: number, last: number, step: number) => number): Float32Array {
  const rows = new Float32Array(f.length), out = new Float32Array(f.length);
  for (let k = 0; k < f.length; k++) rows[k] = gather(f, k, Math.max(-r, -(k % l.nx)), Math.min(r, l.nx - 1 - (k % l.nx)), 1);
  for (let k = 0; k < f.length; k++) out[k] = gather(rows, k, Math.max(-r, -Math.floor(k / l.nx)), Math.min(r, l.nz - 1 - Math.floor(k / l.nx)), l.nx);
  return out;
}

const WEIGHT = Array.from({ length: BRUSH + 1 }, (_, k) => Math.exp((-k * k) / (2 * SIGMA * SIGMA)));
/** Soft brush over the grid. */
export const soften = (l: Lattice, f: Float32Array): Float32Array => sweep(l, f, BRUSH, (from, k, first, last, step) => {
  let s = 0, sum = 0;
  for (let n = first; n <= last; n++) {
    const w = WEIGHT[Math.abs(n)]!;
    s += from[k + n * step]! * w;
    sum += w;
  }
  return s / sum;
});
/** Takes slits and needles of a single point out of an outline. */
const blunt = (l: Lattice, f: Float32Array): Float32Array => sweep(l, f, 1, (from, k, first, last, step) => (from[k]! * 2 + from[k + first * step]! + from[k + last * step]!) / 4);
/** Spreads the highest values so far that `soften` leaves them as they are, and a step of the ground (terrain.ts) further. */
export const widen = (l: Lattice, f: Float32Array): Float32Array => sweep(l, f, BRUSH + 2, (from, k, first, last, step) => {
  let top = -Infinity;
  for (let n = first; n <= last; n++) top = Math.max(top, from[k + n * step]!);
  return top;
});

/** Carries heights that are known where `held` is set on for `FAR` metres around: every point takes that of the nearest one, evened out. */
export function carry(l: Lattice, held: Float32Array, height: Float32Array): Float32Array {
  const { nx } = l;
  const out = Float32Array.from(height), known = Uint8Array.from(held), queue: number[] = [];
  for (let k = 0; k < known.length; k++) if (known[k]) queue.push(k);
  for (let n = 0, round = 0; round < FAR / G; round++) {
    for (const end = queue.length; n < end; n++) {
      for (const d of [1, -1, nx, -nx]) {
        const k = queue[n]! + d;
        if (k < 0 || k >= out.length || known[k]) continue;
        known[k] = 1;
        out[k] = out[queue[n]!]!;
        queue.push(k);
      }
    }
  }
  return soften(l, out);
}

/** Turns small islands and small holes over. */
function dropShards(l: Lattice, f: Float32Array): void {
  const { nx } = l;
  const seen = new Uint8Array(f.length);
  const near = [1, -1, nx, -nx];
  for (let start = 0; start < f.length; start++) {
    if (seen[start]) continue;
    const on = f[start]! > 0, part = [start];
    seen[start] = 1;
    for (let n = 0; n < part.length; n++) {
      for (const d of near) {
        const k = part[n]! + d;
        if (k < 0 || k >= f.length || seen[k] || f[k]! > 0 !== on || (Math.abs(d) === 1 && Math.floor(k / nx) !== Math.floor(part[n]! / nx))) continue;
        seen[k] = 1;
        part.push(k);
      }
    }
    if (part.length * G * G < SHARD) for (const k of part) f[k] = on ? -0.05 : 0.05;
  }
}

/** Signed distance to where `f` changes its sign (chamfer), exact to a part of a grid step beside it. */
function distances(l: Lattice, f: Float32Array): Float32Array {
  const { nx, nz } = l;
  const d = new Float32Array(f.length).fill(FAR);
  for (let k = 0; k < f.length; k++) {
    for (const o of [1, nx]) {
      const n = k + o;
      if (n >= f.length || (o === 1 && n % nx === 0) || f[k]! > 0 === f[n]! > 0) continue;
      const t = f[k]! / (f[k]! - f[n]!);
      d[k] = Math.min(d[k]!, t * G);
      d[n] = Math.min(d[n]!, (1 - t) * G);
    }
  }
  // The last points of the grid lie far out in the fog and are left alone.
  const D = G * Math.SQRT2, first = nx + 1, last = nx * (nz - 1) - 2;
  for (let k = first; k <= last; k++) d[k] = Math.min(d[k]!, d[k - 1]! + G, d[k - nx]! + G, d[k - nx - 1]! + D, d[k - nx + 1]! + D);
  for (let k = last; k >= first; k--) d[k] = Math.min(d[k]!, d[k + 1]! + G, d[k + nx]! + G, d[k + nx + 1]! + D, d[k + nx - 1]! + D);
  for (let k = 0; k < f.length; k++) if (f[k]! <= 0) d[k] = -d[k]!;
  return d;
}

/**
 * Sets a point into every long side of the outline, on the curve through the four nearest, and lets the whole outline crumble. The
 * grid alone leaves corners with straight sides between them.
 */
function refine(points: number[], runs: readonly number[], stride: number, seed: number): number[] {
  const before = new Map<number, number>(), after = new Map<number, number>(), fine: number[] = [];
  for (let r = 0; r < runs.length; r += 2) {
    after.set(runs[r]!, runs[r + 1]!);
    before.set(runs[r + 1]!, runs[r]!);
  }
  for (let r = 0; r < runs.length; r += 2) {
    const p = runs[r]!, q = runs[r + 1]!, o = before.get(p) ?? p, s = after.get(q) ?? q, mid = points.length / stride;
    if (Math.hypot(points[p * stride]! - points[q * stride]!, points[p * stride + 1]! - points[q * stride + 1]!) < G) {
      fine.push(p, q);
      continue;
    }
    for (let n = 0; n < stride; n++) points.push(((points[p * stride + n]! + points[q * stride + n]!) * 9 - points[o * stride + n]! - points[s * stride + n]!) / 16);
    fine.push(p, mid, mid, q);
  }
  for (let k = 0; k < points.length; k += stride) {
    const x = points[k]!, z = points[k + 1]!, dx = x - points[k + 2]!, dz = z - points[k + 3]!;
    const to = (fbm(x / 4, z / 4, 15, 1, seed) * CRUMB) / (Math.hypot(dx, dz) || 1);
    points[k] = x + dx * to;
    points[k + 1] = z + dz * to;
  }
  return fine;
}

/**
 * Rounds what carries snow into the outline of the snow on it. `insets`: how far from the outline its points are wanted,
 * ascending from 0. `open` says where an outline is to be seen at all.
 */
export function outline(l: Lattice, held: Float32Array, insets: readonly number[], seed: number, open: (x: number, z: number) => boolean): Outline {
  const { nx, nz } = l;
  const soft = soften(l, held);
  const torn = new Float32Array(soft.length);
  for (let k = 0; k < soft.length; k++) {
    const s = soft[k]!;
    torn[k] = s - CUT - (s > 0.02 && s < 0.98 ? rags(latticeX(l, k), latticeZ(l, k), seed) : 0);
  }
  const edge = blunt(l, torn);
  dropShards(l, edge);
  const inside = reader(l, distances(l, edge));

  // `crossed`: where the outline cuts the sides of the grid, before it is frayed.
  const points: number[] = [], runs: number[] = [], crossed: number[] = [];
  const known = new Map<number, number>();
  /** Walks from the outline to the middle of the snow, always up the distance to the edge. Where it is narrow the way ends on the ridge of these distances. */
  const walk = (x: number, z: number): void => {
    let d = 0, dx = 0, dz = 0;
    for (const inset of insets) {
      for (let climbs = true; climbs && inset - d > 0.01;) {
        const pace = Math.min(PACE, Math.max(0.03, inset - d));
        let best = 0, bx = 0, bz = 0, bd = d;
        for (const [ux, uz] of ROUND) {
          const to = inside(x + ux * pace, z + uz * pace), gain = to - d + (ux * dx + uz * dz) * pace * 0.1;
          if (to > d && gain > best) [best, bx, bz, bd] = [gain, ux, uz, to];
        }
        climbs = best > 0;
        if (climbs) [x, z, d, dx, dz] = [x + bx * pace, z + bz * pace, bd, bx, bz];
        // A little over the ridge, so that the sides overlap and leave no crack.
        else if (d < insets.at(-1)! && inset === insets.at(-1)) [x, z] = [x + dx * 0.15, z + dz * 0.15];
      }
      points.push(x, z);
    }
  };
  const point = (a: number, b: number): number => {
    const key = a * 2 + (b === a + 1 ? 0 : 1);
    let n = known.get(key);
    if (n === undefined) {
      known.set(key, (n = known.size));
      const t = clamp(edge[a]! / (edge[a]! - edge[b]!), 0.05, 0.95);
      const x = latticeX(l, a) + (latticeX(l, b) - latticeX(l, a)) * t, z = latticeZ(l, a) + (latticeZ(l, b) - latticeZ(l, a)) * t;
      crossed.push(x, z);
      const gx = inside(x + G, z) - inside(x - G, z), gz = inside(x, z + G) - inside(x, z - G), to = fray(x, z, seed) / (Math.hypot(gx, gz) || 1);
      walk(x + gx * to, z + gz * to);
    }
    return n;
  };
  for (let j = 0; j + 1 < nz; j++) {
    for (let i = 0; i + 1 < nx; i++) {
      const a = j * nx + i, x = latticeX(l, a) + G / 2, z = latticeZ(l, a) + G / 2;
      const sides = ([[a, a + 1], [a + 1, a + nx + 1], [a + nx, a + nx + 1], [a, a + nx]] as const).filter(([p, q]) => edge[p]! > 0 !== edge[q]! > 0);
      if (sides.length === 0 || !open(x, z)) continue;
      for (let s = 0; s < sides.length; s += 2) {
        const p = point(...sides[s]!), q = point(...sides[s + 1]!);
        const px = crossed[p * 2]!, pz = crossed[p * 2 + 1]!;
        // From the first point to that corner of its side that has snow.
        const [one, other] = sides[s]!, snow = edge[one]! > 0 ? one : other;
        const turn = (crossed[q * 2]! - px) * (latticeZ(l, snow) - pz) - (crossed[q * 2 + 1]! - pz) * (latticeX(l, snow) - px);
        runs.push(...(turn > 0 ? [q, p] : [p, q]));
      }
    }
  }
  const fine = refine(points, runs, insets.length * 2, seed + 13);
  return { inside, points: new Float32Array(points), runs: new Uint32Array(fine) };
}
