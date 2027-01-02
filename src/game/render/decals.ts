import {
  BufferAttribute, Color, DataTexture, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, type Light, LinearFilter, LinearMipmapLinearFilter, Mesh, MeshStandardNodeMaterial,
  type PointLight, Vector2,
} from 'three/webgpu';
import {
  attribute, cameraProjectionMatrix, cameraViewMatrix, float, fwidth, int, lights, max, mix, mrt, positionGeometry, positionLocal, positionView, positionWorld, smoothstep, texture, uniformArray, varying,
  vec2, vec3, vec4,
} from 'three/tsl';
import { CAP } from '../core/constants';
import { clamp01, smoothstep as ease } from '../core/math';
import { Rng } from '../core/rng';
import { groundHolds, groundUnder } from './ground-field';
import { pooledFloorLight } from './lights';
import type { Stage } from './types';
import { look as on, NOISE, U } from './uniforms';

/** Marks on the floor. `streak` runs along the yaw it is given; `blood` leans that way, and so does `tallow`, which lies there when the player wants no blood. */
export type DecalKind = 'blood' | 'streak' | 'scorch' | 'frost' | 'crack' | 'ash' | 'slime' | 'wax' | 'tallow';

interface Look {
  /** Atlas cells to choose from. */
  cells: readonly number[];
  color: number;
  alpha: number;
  roughness: number;
  /** Half width of the edge in mask units: small = a crisp rim, large = dust. */
  soft: number;
  /** 1: embers for the first second. */
  glow: number;
  /** What it is where that matters for how it lies on the floor. */
  kind?: number;
}
const Lies = { Blood: 1, Wax: 2 } as const;
const LOOKS: Readonly<Record<DecalKind, Look>> = {
  blood: { cells: [0, 1, 2, 3], color: 0x62100c, alpha: 0.94, roughness: 0.2, soft: 0.05, glow: 0, kind: Lies.Blood },
  streak: { cells: [4, 5], color: 0x62100c, alpha: 0.94, roughness: 0.22, soft: 0.05, glow: 0, kind: Lies.Blood },
  scorch: { cells: [6, 7], color: 0x0c0a09, alpha: 0.88, roughness: 0.95, soft: 0.36, glow: 1 },
  frost: { cells: [8, 9], color: 0xb9cfd8, alpha: 0.72, roughness: 0.3, soft: 0.3, glow: 0 },
  crack: { cells: [10, 11], color: 0x070605, alpha: 0.88, roughness: 1, soft: 0.16, glow: 0 },
  ash: { cells: [12, 13], color: 0x8b857c, alpha: 0.8, roughness: 1, soft: 0.34, glow: 0 },
  slime: { cells: [14, 15], color: 0x3c4218, alpha: 0.9, roughness: 0.12, soft: 0.05, glow: 0 },
  wax: { cells: [14, 15], color: 0xcdbd95, alpha: 0.96, roughness: 0.42, soft: 0.05, glow: 0, kind: Lies.Wax },
  tallow: { cells: [0, 1, 2, 3], color: 0x877c66, alpha: 0.92, roughness: 0.42, soft: 0.05, glow: 0, kind: Lies.Wax },
};

// ------------------------------------------------------------------------------------------------------------- atlas

const GRID = 4;
/** The fifth row holds the cracks of the switch `cracked`, the last one the blood and the wax of `soaked`; those before them are in cells 10 and 11, and 0 to 3. */
const ROWS = 6;
const CELL = 256;
/** Content stays inside this radius, so mip levels of neighbours never meet. */
const EDGE = 0.93;

/** What lies beside a crack: colour of freshly broken stone, how much there is of its chips, of dust and of the shade on the lower plate, and how ragged the edge is. */
const CHIP = { stone: 0x8d8579, chips: 0.62, dust: 0.8, shade: 0.45, rough: 0.05 } as const;

/** One picture on -1..1: `mask` with its outline at 0.5, `height` for the relief, `tone` around 0.5. */
class Canvas {
  readonly mask = new Float32Array(CELL * CELL);
  readonly height = new Float32Array(CELL * CELL);
  readonly tone = new Float32Array(CELL * CELL).fill(0.5);

  each(cx: number, cy: number, reach: number, fn: (i: number, x: number, y: number) => void): void {
    const px = (v: number): number => ((v + 1) / 2) * CELL;
    const [x0, x1] = [Math.max(0, Math.floor(px(cx - reach))), Math.min(CELL - 1, Math.ceil(px(cx + reach)))];
    const [y0, y1] = [Math.max(0, Math.floor(px(cy - reach))), Math.min(CELL - 1, Math.ceil(px(cy + reach)))];
    for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) fn(j * CELL + i, ((i + 0.5) / CELL) * 2 - 1, ((j + 0.5) / CELL) * 2 - 1);
  }

  /** Adds a soft ellipse; overlapping ones melt together like drops of liquid. */
  blob(x: number, y: number, r: number, stretch = 1, angle = 0): void {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    this.each(x, y, r * Math.max(1, stretch), (i, px, py) => {
      const u = ((px - x) * c + (py - y) * s) / (r * stretch);
      const v = ((py - y) * c - (px - x) * s) / r;
      const d = 1 - u * u - v * v;
      if (d > 0) this.mask[i]! += d * d * 1.6;
    });
  }

  /** Tapered line with a ridge in the middle. */
  line(x0: number, y0: number, x1: number, y1: number, w0: number, w1: number): void {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len2 = dx * dx + dy * dy || 1e-9;
    const reach = Math.max(Math.abs(dx), Math.abs(dy)) / 2 + Math.max(w0, w1) * 2;
    this.each((x0 + x1) / 2, (y0 + y1) / 2, reach, (i, px, py) => {
      const t = clamp01(((px - x0) * dx + (py - y0) * dy) / len2);
      const d = Math.hypot(px - x0 - dx * t, py - y0 - dy * t) / (w0 + (w1 - w0) * t);
      this.mask[i] = Math.max(this.mask[i]!, 1 - d * 0.5);
    });
  }
}

const noiseData = NOISE.image.data as Uint8Array;
const noiseSize = NOISE.image.width;
/** Bilinear read of the shared noise, 0..1. */
function noise(u: number, v: number, channel: number): number {
  const x = u * noiseSize;
  const y = v * noiseSize;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const at = (i: number, j: number): number => noiseData[((j & (noiseSize - 1)) * noiseSize + (i & (noiseSize - 1))) * 4 + channel]!;
  const top = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * (x - ix);
  const low = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * (x - ix);
  return (top + (low - top) * (y - iy)) / 255;
}

/** How far from a crack its picture still knows the distance, in units of the cell. The mask falls by 1 over twice this way. */
const NEAR = 0.08;
/** A piece of a crack: from, to, half the width at both ends. */
type Piece = readonly [x0: number, y0: number, x1: number, y1: number, w0: number, w1: number];

/**
 * Stone under a heavy blow: a few crooked lines run out from the middle, fork and thin out to hairs; short ones join them;
 * the middle is crushed. Written as a distance, not as ink, so that a line stays sharp when the mark is 10 m wide.
 */
function fracture(c: Canvas, rng: Rng): void {
  const pieces: Piece[] = [];
  /** Returns the corners it went through. */
  const run = (x: number, y: number, heading: number, length: number, w: number, depth: number): (readonly [number, number])[] => {
    const path: (readonly [number, number])[] = [[x, y]];
    let gone = 0;
    let a = heading;
    while (gone < length) {
      const step = rng.range(0.03, 0.12);
      // Straight to the next corner, and back towards where it was going: stone breaks, it does not grow.
      a = heading + (a > heading ? -1 : 1) * rng.range(0.05, 0.75);
      const [nx, ny] = [x + Math.cos(a) * step, y + Math.sin(a) * step];
      if (Math.hypot(nx, ny) > EDGE - 0.02) break;
      const at = (d: number): number => w * (1 - Math.min(1, d / length)) ** 1.4 + 0.0042;
      pieces.push([x, y, nx, ny, at(gone) * rng.range(0.6, 1.4), at(gone + step)]);
      gone += step;
      [x, y] = [nx, ny];
      path.push([x, y]);
      if (depth < 2 && gone < length * 0.85 && rng.chance(0.3)) run(x, y, a + (rng.chance(0.5) ? 1 : -1) * rng.range(0.5, 1.05), (length - gone) * rng.range(0.35, 0.8), at(gone) * 0.45, depth + 1);
    }
    return path;
  };
  const join = (p: readonly [number, number], q: readonly [number, number], w: number): void => {
    const n = Math.max(2, Math.round(Math.hypot(q[0] - p[0], q[1] - p[1]) / 0.06));
    let [x, y] = p;
    for (let k = 1; k <= n; k++) {
      const loose = k < n ? 0.022 : 0;
      const [nx, ny] = [p[0] + ((q[0] - p[0]) * k) / n + rng.range(-loose, loose), p[1] + ((q[1] - p[1]) * k) / n + rng.range(-loose, loose)];
      pieces.push([x, y, nx, ny, w, w]);
      [x, y] = [nx, ny];
    }
  };
  const n = rng.int(7, 9);
  const start = rng.range(0, 6.2832);
  const mains = Array.from({ length: n }, (_, k) => {
    const a = start + ((k + rng.range(-0.36, 0.36)) / n) * 6.2832;
    const long = k % 3 === 0;
    const d = rng.range(0.01, 0.05);
    return run(Math.cos(a) * d, Math.sin(a) * d, a, long ? rng.range(0.8, 1.1) : rng.range(0.35, 0.75), long ? rng.range(0.009, 0.013) : rng.range(0.003, 0.007), 0);
  });
  // Plates break off across the lines, most of them near the blow.
  for (const [k, main] of mains.entries()) {
    const beside = mains[(k + 1) % n]!;
    for (const [at, chance] of [[1, 0.9], [3, 0.8], [5, 0.5], [8, 0.35]] as const) {
      const other = at + rng.int(-1, 1);
      if (main[at] && beside[other] && rng.chance(chance)) join(main[at], beside[other], rng.range(0.0028, 0.005));
    }
  }
  for (let k = 0; k < 22; k++) {
    const a = rng.range(0, 6.2832);
    const d = 0.17 * Math.sqrt(rng.next());
    run(Math.cos(a) * d, Math.sin(a) * d, rng.range(0, 6.2832), rng.range(0.04, 0.09), 0.003, 2);
  }

  const far = new Float32Array(CELL * CELL).fill(NEAR);
  /** Which side of its crack a point lies on: one plate stands higher than the other. */
  const lower = new Float32Array(CELL * CELL);
  for (const [x0, y0, x1, y1, w0, w1] of pieces) {
    const [dx, dy] = [x1 - x0, y1 - y0];
    const len2 = dx * dx + dy * dy || 1e-9;
    c.each((x0 + x1) / 2, (y0 + y1) / 2, Math.max(Math.abs(dx), Math.abs(dy)) / 2 + w0 + NEAR, (i, px, py) => {
      const t = clamp01(((px - x0) * dx + (py - y0) * dy) / len2);
      const d = Math.hypot(px - x0 - dx * t, py - y0 - dy * t) - (w0 + (w1 - w0) * t);
      if (d >= far[i]!) return;
      far[i] = d;
      lower[i] = (px - x0) * dy - (py - y0) * dx > 0 ? 0.3 + ease(0.003, 0.008, w0) * 0.7 : 0;
    });
  }
  const [ox, oy] = [rng.next(), rng.next()];
  c.each(0, 0, 1, (i, x, y) => {
    const d = far[i]!;
    const r = Math.hypot(x, y);
    c.mask[i] = clamp01(0.5 - d / (2 * NEAR));
    c.height[i] = ease(-0.008, 0.02, d) * 0.5;
    const powder = noise(x * 0.8 + ox, y * 0.8 + oy, 2);
    const dust = clamp01(1.1 - r * 2.4) * ease(0.3, 0.6, powder) + clamp01(1 - r) * ease(NEAR * 0.7, 0, d) * ease(0.45, 0.7, powder) * 0.4;
    c.tone[i] = 0.5 + clamp01(dust) * 0.5 - lower[i]! * ease(NEAR, 0, d) * 0.5;
  });
}

type Painter = (c: Canvas, rng: Rng) => void;
/** Blood that a blow threw: a small ragged pool, rows of long drops where it flew, and a fine rain around. */
function spatter(c: Canvas, rng: Rng): void {
  const turn = rng.range(-0.25, 0.25);
  for (let i = 0; i < 11; i++) c.blob(-0.22 + rng.range(-0.2, 0.3), rng.range(-0.2, 0.2), rng.range(0.08, 0.25), rng.range(1, 1.9), turn + rng.range(-0.9, 0.9));
  for (let k = 0; k < 17; k++) {
    const a = turn + (rng.next() + rng.next() - 1) * (k < 13 ? 1.1 : 3);
    const reach = rng.range(0.45, k < 13 ? 1.08 : 0.6);
    const size = rng.range(0.018, 0.05);
    for (let t = rng.range(0.16, 0.34); t < reach;) {
      const long = rng.range(1.4, 3.4);
      c.blob(-0.2 + Math.cos(a) * t, Math.sin(a) * t * 0.92, size * (1.2 - t * 0.7) * rng.range(0.7, 1.2), long, a + rng.range(-0.08, 0.08));
      t += size * long * rng.range(0.7, 2.6);
    }
  }
  for (let k = 0; k < 150; k++) {
    const a = turn + (rng.next() + rng.next() - 1) * (rng.chance(0.75) ? 1.3 : 3.1);
    const d = 0.25 + 0.72 * Math.sqrt(rng.next());
    c.blob(Math.cos(a) * d - 0.12, Math.sin(a) * d * 0.95, rng.range(0.012, 0.03) * (1.2 - d * 0.5), 1 + d * rng.range(0.2, 2.2), a);
  }
  // Nothing that soaks into stone keeps a round edge.
  const still = c.mask.slice();
  const [ox, oy] = [rng.next(), rng.next()];
  const was = (x: number, y: number): number => {
    const [u, v] = [Math.min(CELL - 2, Math.max(0, ((x + 1) / 2) * CELL - 0.5)), Math.min(CELL - 2, Math.max(0, ((y + 1) / 2) * CELL - 0.5))];
    const [i, j] = [Math.floor(u), Math.floor(v)];
    const at = j * CELL + i;
    const top = still[at]! + (still[at + 1]! - still[at]!) * (u - i);
    const low = still[at + CELL]! + (still[at + CELL + 1]! - still[at + CELL]!) * (u - i);
    return top + (low - top) * (v - j);
  };
  const push = (x: number, y: number, at: number, channel: number, by: number): number => (noise(x * at + ox, y * at + oy, channel) - 0.5) * by;
  c.each(0, 0, 1, (i, x, y) => {
    const [dx, dy] = [push(x, y, 0.5, 0, 0.2) + push(x, y, 1.1, 2, 0.03), push(x, y, 0.45, 2, 0.18) + push(x, y, 1.2, 0, 0.03)];
    c.mask[i] = was(x + dx, y + dy) * ease(EDGE + 0.06, EDGE - 0.03, Math.hypot(x, y));
  });
  liquid(c);
  // The mask ends at 1. Here it has to tell a thin film from a pool.
  c.each(0, 0, 1, (i) => { const over = c.mask[i]! - 0.5; if (over > 0) c.mask[i] = 1 - 0.5 * Math.exp(-over * 1.1); });
}
const wobble = (c: Canvas, rng: Rng, amount: number): void => {
  const [ox, oy] = [rng.next(), rng.next()];
  c.each(0, 0, 1, (i, x, y) => { c.mask[i]! *= 1 + (noise(x * 0.55 + ox, y * 0.55 + oy, 0) - 0.5) * amount + (noise(x * 0.5 + oy, y * 0.5 + ox, 2) - 0.5) * amount; });
};
/** Liquids: thick in the middle, a rounded rim, darker where deep. */
const liquid = (c: Canvas): void => c.each(0, 0, 1, (i) => {
  const deep = ease(0.45, 1.5, c.mask[i]!);
  c.height[i] = Math.sqrt(ease(0.42, 1.1, c.mask[i]!)) * 0.8 + deep * 0.2;
  c.tone[i] = 0.72 - deep * 0.32;
});

const PAINT: Readonly<Record<'blood' | 'streak' | 'scorch' | 'frost' | 'crack' | 'ash' | 'slime' | 'fracture' | 'spatter', Painter>> = {
  fracture,
  spatter,
  blood(c, rng) {
    const turn = rng.range(-0.3, 0.3);
    for (let i = 0; i < 7; i++) c.blob(-0.14 + rng.range(-0.2, 0.22), rng.range(-0.19, 0.19), rng.range(0.16, 0.33));
    // Fingers: a chain of shrinking drops, most of them towards +x.
    for (let k = 0; k < 9; k++) {
      const a = turn + (rng.next() - 0.5) * (k < 6 ? 1.7 : 5.5);
      const reach = rng.range(0.4, k < 6 ? 0.98 : 0.62);
      const size = rng.range(0.05, 0.1);
      for (let t = 0.22; t < reach; t += 0.055) {
        const gap = rng.next() < t * 0.55;
        if (!gap) c.blob(-0.14 + Math.cos(a) * t * 1.05, Math.sin(a) * t, size * (1.15 - t * 0.75), 1.5, a);
      }
    }
    for (let k = 0; k < 70; k++) {
      const a = turn + (rng.next() - 0.5) * (rng.chance(0.7) ? 2 : 6.28);
      const d = 0.3 + 0.62 * Math.sqrt(rng.next());
      const r = rng.range(0.012, 0.045) * (1.25 - d * 0.6);
      c.blob(Math.cos(a) * d * 1.02 - 0.1, Math.sin(a) * d * 0.95, r, 1 + d * rng.range(0.4, 2), a);
    }
    wobble(c, rng, 0.7);
    liquid(c);
  },
  streak(c, rng) {
    for (let k = 0; k < 6; k++) {
      let x = rng.range(-0.88, -0.5);
      let y = rng.range(-0.12, 0.12);
      const a = rng.range(-0.2, 0.2);
      const end = rng.range(0.1, 0.85);
      const w = rng.range(0.05, 0.1);
      while (x < end) {
        c.blob(x, y, w * (1.05 - (x + 0.9) * 0.45), 2, a);
        x += 0.07;
        y += Math.sin(a) * 0.07 + rng.range(-0.006, 0.006);
      }
    }
    for (let k = 0; k < 90; k++) {
      const t = rng.next() ** 0.8;
      const a = rng.range(-0.28, 0.28);
      c.blob(-0.8 + t * 1.65, a * (0.25 + t * 1.5) + rng.range(-0.05, 0.05), rng.range(0.01, 0.034) * (1.3 - t * 0.7), rng.range(1.5, 5.5), a * 0.8);
    }
    wobble(c, rng, 0.6);
    liquid(c);
  },
  scorch(c, rng) {
    const [ox, oy] = [rng.next(), rng.next()];
    c.each(0, 0, 1, (i, x, y) => {
      const r = Math.hypot(x, y);
      const a = Math.atan2(y, x) / 6.2832;
      // Radial rays from the blast: noise that varies fast with the angle and slowly with the distance.
      const ray = noise(a * 2 + ox, r * 0.12 + oy, 2);
      const patch = noise(x * 0.4 + oy, y * 0.4 + ox, 0);
      const dust = noise(x * 0.9 + ox, y * 0.9 + ox, 2);
      c.mask[i] = clamp01(1.16 - r * (0.98 + (ray - 0.5) * 0.75 + (patch - 0.5) * 0.9) + (dust - 0.5) * 0.35 * r) * ease(1, 0.75, r);
      c.tone[i] = 0.42 + ease(0.25, 0.7, r) * (ray * 0.5 + 0.1);
      c.height[i] = noise(x * 0.9 + ox, y * 0.9 + oy, 2) * 0.25;
    });
  },
  frost(c, rng) {
    const arm = (x: number, y: number, a: number, len: number, w: number, depth: number): void => {
      const ex = x + Math.cos(a) * len;
      const ey = y + Math.sin(a) * len;
      if (Math.hypot(ex, ey) > EDGE) return;
      c.line(x, y, ex, ey, w, w * 0.3);
      if (depth === 0) return;
      for (let k = 1; k <= 5; k++) {
        const t = k / 6;
        for (const side of [-1, 1]) if (rng.chance(0.85)) arm(x + (ex - x) * t, y + (ey - y) * t, a + side * rng.range(0.85, 1.15), len * (1 - t) * rng.range(0.3, 0.55), w * 0.62, depth - 1);
      }
    };
    // Many short ferns that grow outwards from everywhere: one big star would read as a drawn snowflake.
    for (let k = 0; k < 40; k++) {
      const a = rng.range(0, 6.2832);
      const d = 0.62 * Math.sqrt(rng.next());
      arm(Math.cos(a) * d, Math.sin(a) * d, a + rng.range(-0.6, 0.6), rng.range(0.12, 0.34), rng.range(0.009, 0.017), 1);
    }
    const [ox, oy] = [rng.next(), rng.next()];
    c.each(0, 0, 1, (i, x, y) => {
      const r = Math.hypot(x, y);
      const rime = clamp01(1.25 - r * 1.2) * (0.35 + noise(x * 0.7 + ox, y * 0.7 + oy, 2) * 0.75);
      const crystal = c.mask[i]!;
      c.mask[i] = clamp01(Math.max(crystal * (0.92 - r * 0.45), rime * 0.6) + rime * 0.3) * ease(0.98, 0.7, r);
      c.height[i] = crystal * 0.55 + rime * 0.2;
      c.tone[i] = 0.42 + crystal * 0.3;
    });
  },
  crack(c, rng) {
    // Stone breaks into plates: spokes that zigzag in straight pieces, and chords that join neighbouring spokes.
    const n = rng.int(9, 11);
    const start = rng.range(0, 6);
    const RINGS = [0.06, 0.17, 0.31, 0.47, 0.66, 0.88] as const;
    const spokes = Array.from({ length: n }, (_, k) => {
      const a = start + ((k + rng.range(-0.28, 0.28)) / n) * 6.2832;
      const reach = rng.int(4, RINGS.length);
      return RINGS.slice(0, reach).map((r) => {
        const turn = a + rng.range(-0.2, 0.2);
        const d = r * rng.range(0.82, 1.05);
        return [Math.cos(turn) * d, Math.sin(turn) * d] as const;
      });
    });
    const width = (r: number): number => 0.013 * (1.05 - r) ** 1.5 + 0.0045;
    const span = (p: readonly [number, number], q: readonly [number, number], k: number): void => c.line(p[0], p[1], q[0], q[1], width(Math.hypot(...p)) * k, width(Math.hypot(...q)) * k);
    spokes.forEach((spoke, k) => {
      const beside = spokes[(k + 1) % n]!;
      for (let i = 1; i < spoke.length; i++) {
        span(spoke[i - 1]!, spoke[i]!, 1);
        if (i < 5 && beside[i] && rng.chance(0.92 - i * 0.13)) span(spoke[i]!, beside[i + (rng.chance(0.4) && beside[i + 1] ? 1 : 0)]!, 0.75);
        if (i > 1 && rng.chance(0.5)) {
          const [x, y] = spoke[i]!;
          const a = Math.atan2(y, x) + (rng.chance(0.5) ? 1 : -1) * rng.range(0.5, 1.2);
          const l = rng.range(0.06, 0.17);
          span(spoke[i]!, [x + Math.cos(a) * l, y + Math.sin(a) * l], 0.6);
        }
      }
    });
    const [ox, oy] = [rng.next(), rng.next()];
    c.each(0, 0, 1, (i, x, y) => {
      const r = Math.hypot(x, y);
      const line = c.mask[i]!;
      // A crushed, dusty middle holds the lines together.
      const crushed = clamp01(0.55 - r * 1.6) * (0.3 + noise(x * 0.8 + ox, y * 0.8 + oy, 2));
      c.mask[i] = Math.max(line, crushed);
      c.height[i] = -Math.max(0, line);
      c.tone[i] = 0.4 + (1 - ease(0.3, 0.6, line)) * 0.45;
    });
  },
  ash(c, rng) {
    const [ox, oy] = [rng.next(), rng.next()];
    c.each(0, 0, 1, (i, x, y) => {
      const r = Math.hypot(x, y);
      const n = noise(x * 0.35 + ox, y * 0.35 + oy, 0) * 0.65 + noise(x * 0.8 + oy, y * 0.8 + ox, 2) * 0.5;
      c.mask[i] = clamp01((1.05 - r) * 1.9 * n + (n - 0.55) * 0.5) * ease(0.98, 0.72, r);
      c.tone[i] = 0.32 + noise(x * 1.1 + ox, y * 1.1 + oy, 2) * 0.45;
      c.height[i] = n * 0.3;
    });
  },
  slime(c, rng) {
    for (let i = 0; i < 9; i++) {
      const a = rng.range(0, 6.2832);
      const d = rng.next() * 0.4;
      c.blob(Math.cos(a) * d, Math.sin(a) * d, rng.range(0.15, 0.36));
    }
    for (let k = 0; k < 26; k++) {
      const a = rng.range(0, 6.2832);
      const d = 0.45 + 0.45 * rng.next();
      c.blob(Math.cos(a) * d, Math.sin(a) * d, rng.range(0.025, 0.085), 1 + rng.next() * 0.5, a);
    }
    wobble(c, rng, 0.35);
    liquid(c);
  },
};
const ORDER: readonly (keyof typeof PAINT)[] = ['blood', 'blood', 'blood', 'blood', 'streak', 'streak', 'scorch', 'scorch', 'frost', 'frost', 'crack', 'crack', 'ash', 'ash', 'slime', 'slime', 'fracture', 'fracture', 'fracture', 'fracture', 'spatter', 'spatter', 'spatter', 'spatter'];

/** Corners of the outline of a picture; the element after them is its middle. */
const SIDES = 12;

/** Smallest polygon with fixed side directions around everything visible in `c`: a decal shades few empty pixels. */
function outline(c: Canvas): Vector2[] {
  const dirs = Array.from({ length: SIDES }, (_, k) => new Vector2(Math.cos((k / SIDES) * 6.283185), Math.sin((k / SIDES) * 6.283185)));
  const reach = new Float32Array(SIDES).fill(-1);
  c.each(0, 0, 1, (i, x, y) => {
    if (c.mask[i]! > 0.06) for (let k = 0; k < SIDES; k++) reach[k] = Math.max(reach[k]!, x * dirs[k]!.x + y * dirs[k]!.y + 0.012);
  });
  const middle = new Vector2();
  const corners = dirs.map((d, k) => {
    const e = dirs[(k + 1) % SIDES]!;
    const [a, b] = [reach[k]!, reach[(k + 1) % SIDES]!];
    const det = d.x * e.y - d.y * e.x;
    const p = new Vector2((a * e.y - b * d.y) / det, (b * d.x - a * e.x) / det);
    middle.addScaledVector(p, 1 / SIDES);
    return p;
  });
  return [...corners, middle];
}

/** Texture: r mask (edge at 0.5), gb slope of the relief, a tone. Outlines: SIDES + 1 points per cell. */
function createAtlas(): { map: DataTexture; outlines: Vector2[] } {
  const size = GRID * CELL;
  const data = new Uint8Array(size * ROWS * CELL * 4);
  const rng = new Rng(4421);
  const outlines: Vector2[] = [];
  for (const [cell, name] of ORDER.entries()) {
    const c = new Canvas();
    PAINT[name](c, rng);
    outlines.push(...outline(c));
    const ox = (cell % GRID) * CELL;
    const oy = Math.floor(cell / GRID) * CELL;
    const h = (x: number, y: number): number => c.height[Math.min(CELL - 1, Math.max(0, y)) * CELL + Math.min(CELL - 1, Math.max(0, x))]!;
    const slope = (d: number): number => clamp01(0.5 - d * 1.6) * 255;
    for (let y = 0; y < CELL; y++) {
      for (let x = 0; x < CELL; x++) {
        const i = ((oy + y) * size + ox + x) * 4;
        const border = Math.min(x, y, CELL - 1 - x, CELL - 1 - y);
        data[i] = clamp01(c.mask[y * CELL + x]!) * clamp01((border - 2) / 6) * 255;
        data[i + 1] = slope(h(x + 1, y) - h(x - 1, y));
        data[i + 2] = slope(h(x, y + 1) - h(x, y - 1));
        data[i + 3] = clamp01(c.tone[y * CELL + x]!) * 255;
      }
    }
  }
  const t = new DataTexture(data, size, ROWS * CELL);
  t.name = 'decal atlas';
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return { map: t, outlines };
}

/**
 * A fan around the middle with one more ring half way, so that it bends over bumps. x holds the index of the point in its
 * cell's outline, y the share of the way from the middle to it.
 */
function createFan(geometry: InstancedBufferGeometry): void {
  const points = new Float32Array((SIDES * 2 + 1) * 3);
  const index: number[] = [];
  const middle = SIDES * 2;
  for (let k = 0; k < SIDES; k++) {
    const next = (k + 1) % SIDES;
    points.set([k, 1, 0], k * 3);
    points.set([k, 0.5, 0], (SIDES + k) * 3);
    index.push(middle, SIDES + k, SIDES + next, SIDES + k, k, next, SIDES + k, next, SIDES + next);
  }
  geometry.setAttribute('position', new BufferAttribute(points, 3));
  geometry.setIndex(index);
}

// -------------------------------------------------------------------------------------------------------------- ring

/** Two frames. */
const FADE_IN = 0.034;
/** Last part of a decal's life, seconds; never more than a third of it. */
const FADE_OUT = 1.8;
/** How far the depth is pulled towards the camera, metres along the view ray. The picture itself does not move. */
const LIFT = 0.055;
const NEVER = -Infinity;

const slots = (): InstancedBufferAttribute => new InstancedBufferAttribute(new Float32Array(CAP.decals * 4), 4).setUsage(DynamicDrawUsage);

/**
 * Marks on the ground: a ring of CAP.decals instances in one draw call. When the ring is full the oldest mark goes.
 * Everything animates in the shader from the birth time, so update() has nothing to do but hide an empty ring.
 */
export class DecalRing {
  readonly mesh: Mesh;
  private readonly geometry = new InstancedBufferGeometry();
  private readonly material = new MeshStandardNodeMaterial({ transparent: true, depthWrite: false });
  private readonly atlas = createAtlas();
  /** x, z, axis x, axis z (yaw and radius in one vector). */
  private readonly place = slots();
  /** cell column, cell row, birth, life. */
  private readonly clock = slots();
  /** linear colour, roughness. */
  private readonly paint = slots();
  /** alpha, edge softness, glow, random. */
  private readonly look = slots();
  private readonly rng = new Rng(90210);
  private readonly tint = new Color();
  private next = 0;
  private end = NEVER;

  constructor(stage: Stage) {
    const { geometry, material } = this;
    const { map, outlines } = this.atlas;
    createFan(geometry);
    geometry.setAttribute('dPlace', this.place);
    geometry.setAttribute('dClock', this.clock);
    geometry.setAttribute('dPaint', this.paint);
    geometry.setAttribute('dLook', this.look);
    geometry.instanceCount = 0;

    const place = attribute<'vec4'>('dPlace', 'vec4');
    const clock = attribute<'vec4'>('dClock', 'vec4');
    const paint = varying(attribute<'vec4'>('dPaint', 'vec4'));
    const look = varying(attribute<'vec4'>('dLook', 'vec4'));
    // Cell axes on the floor: x along the yaw, y to its left, so that x cross y points up.
    const along = place.zw;
    const across = vec2(along.y, along.x.negate());
    // `z` is 1 for what burns, and below 0 for what lies on the floor in its own way.
    const given = attribute<'vec4'>('dLook', 'vec4');
    const kind = given.z.negate();
    // Two more pictures than the two cells of a kind.
    const other = given.w.greaterThan(0.5).select(2, 0);
    const isBlood = kind.sub(Lies.Blood).abs().lessThan(0.5).select(1, 0).mul(on('soaked'));
    const isWax = kind.sub(Lies.Wax).abs().lessThan(0.5).select(1, 0).mul(on('soaked'));
    // Cells 10 and 11 stand for the four cracks of the last row; which one it is hangs on the chance number of the mark.
    const isCrack = clock.y.mul(GRID).add(clock.x).sub(10.5).abs().lessThan(0.75).select(1, 0).mul(on('cracked'));
    const spot = mix(mix(clock.xy, vec2(clock.x.sub(other), ROWS - 2), isCrack), vec2(mix(clock.x, clock.x.mod(2).add(other), isWax), ROWS - 1), isBlood.max(isWax));
    const cell = spot.y.mul(GRID).add(spot.x);
    const broken = varying(isCrack);
    const blood = varying(isBlood), wax = varying(isWax);
    const burns = look.z.max(0);
    const outline = uniformArray<'vec2'>(outlines, 'vec2'), first = cell.mul(SIDES + 1).add(0.5);
    const corner = mix(outline.element(int(first.add(SIDES))), outline.element(int(first.add(positionGeometry.x))), positionGeometry.y).toVar();
    // A mark that has faded stays in the ring until its slot is used again. Without an area it costs nothing.
    const there = U.time.sub(clock.z).lessThan(clock.w).select(1, 0);
    const flat = place.xy.add(along.mul(corner.x).add(across.mul(corner.y)).mul(there));
    material.name = 'decals';
    material.positionNode = vec3(flat.x, groundUnder(flat).add(0.004), flat.y);
    // Scaling the view position along the view ray changes the depth only.
    const pull = float(LIFT).div(positionView.length()).oneMinus();
    material.vertexNode = cameraProjectionMatrix.mul(vec4(positionView.mul(pull), 1));

    const uv = varying(corner.mul(0.5).add(0.5).add(spot).div(vec2(GRID, ROWS)));
    const t = texture(map, uv).toVar();
    const age = varying(U.time.sub(clock.z));
    const left = varying(clock.w.sub(U.time.sub(clock.z)).div(clock.w.mul(0.33).min(FADE_OUT)).clamp());
    const show = varying(U.time.sub(clock.z).add(FADE_IN * 0.5).div(FADE_IN).clamp());

    const grain = texture(NOISE, positionWorld.xz.mul(0.47).add(look.w)).toVar();
    const fine = texture(NOISE, positionWorld.xz.mul(1.7)).toVar();
    const spread = smoothstep(float(0), float(0.22), age).oneMinus().mul(0.12);
    // Marks dry up from their edge. A crack only fades: stone does not heal.
    const dries = mix(float(0.25), float(0.03), broken);
    const ragged = grain.b.sub(0.5).mul(blood.mul(0.2).add(wax.mul(0.1))).add(fine.b.sub(0.5).mul(blood.mul(0.3).add(wax.mul(0.05))));
    const mask = t.r.add(grain.b.sub(0.5).mul(mix(look.y.mul(0.5).add(0.05), float(CHIP.rough), broken))).add(ragged).sub(spread).sub(left.oneMinus().mul(dries)).toVar();
    const w = max(mix(look.y, float(0.03), broken), fwidth(mask).mul(0.75));
    const ink = smoothstep(w.negate(), w, mask.sub(0.5)).mul(smoothstep(float(0.02), float(0.12), t.r)).toVar();
    // On one side of a crack the edge is chipped and pale, the plate on the other lies lower and in the shade, and there is dust where the blow fell.
    const fallen = float(0.5).sub(t.a).max(0).mul(2);
    const chips = smoothstep(float(0.38), float(0.48), mask).mul(smoothstep(float(0.35), float(0.6), grain.r)).mul(fallen.mul(2).oneMinus().max(0)).mul(CHIP.chips);
    const dust = t.a.sub(0.5).max(0).mul(2).mul(grain.b.mul(0.8).add(0.4)).mul(CHIP.dust);
    const pale = chips.oneMinus().mul(dust.oneMinus()).oneMinus();
    const shade = fallen.mul(CHIP.shade);
    const around = pale.oneMinus().mul(shade.oneMinus()).oneMinus();
    const cover = mix(ink, ink.oneMinus().mul(around.oneMinus()).oneMinus(), broken).toVar();
    const stone = vec3(...new Color(CHIP.stone).toArray()).mul(pale).mul(ink.oneMinus()).div(cover.max(1e-3));
    // Only burn marks have embers, so `z` tells them from the rest: dark while it burns, then a stain on the stones.
    const thin = mix(float(1), mix(float(0.72), float(0.48), smoothstep(float(0.2), float(1.2), age)), burns.mul(on('scorch')));
    // How thick it stands. Thin blood is a stain that shows every joint of the floor, and its rim dries first and darkest.
    const stands = smoothstep(float(0.56), float(1.02), mask.add(grain.r.sub(0.5).mul(0.35))).toVar();
    const rim = smoothstep(float(0.66), float(0.52), mask).mul(0.3);
    const soaks = mix(float(1), mix(float(0.52), float(0.9), stands).add(rim), blood).toVar();
    const opacity = cover.mul(look.x).mul(thin).mul(soaks).mul(show).mul(left).mul(groundHolds(positionWorld.xz)).toVar();
    material.opacityNode = opacity;
    // Half of a fan lies outside of its mark: leave before the shadows and the lighting.
    material.maskNode = opacity.greaterThan(0.004);
    // Old blood is brown. Wax sets in folds round what ran last, yellow where it is thin and grey with the dirt of the floor.
    const dry = smoothstep(float(1.5), float(14), age);
    const bled = mix(paint.rgb.mul(vec3(1.9, 1.3, 1.15)), paint.rgb.mul(vec3(0.95, 0.5, 0.55)), stands).mul(mix(vec3(1), vec3(0.72, 0.86, 0.8), dry));
    const fold = mask.mul(34).add(grain.r.mul(7)).sin().mul(0.5).add(0.5).pow(2);
    const body = mix(vec3(0.36, 0.25, 0.115), paint.rgb.mul(vec3(0.64, 0.62, 0.57)), smoothstep(float(0.54), float(0.8), mask));
    const set = body.mul(fold.mul(smoothstep(float(0.98), float(0.7), mask)).mul(-0.42).add(1)).mul(smoothstep(float(0.44), float(0.58), mask).mul(0.75).add(0.25)).mul(fine.b.mul(0.35).add(0.82));
    const own = mix(mix(paint.rgb.mul(t.a.mul(1.5).add(0.25)), bled, blood), set, wax);
    material.colorNode = mix(own, paint.rgb.mul(0.4).add(stone), broken).mul(grain.r.mul(0.5).add(0.75));
    material.roughnessNode = mix(paint.w, float(0.75), smoothstep(float(2), float(9), age).mul(0.55).mul(burns.oneMinus())).add(blood.mul(stands.oneMinus()).mul(0.35)).min(1);
    material.metalnessNode = float(0);
    const axis = varying(place.zw.normalize());
    const slope = t.gb.sub(0.5).mul(wax.mul(2.2).add(1.4));
    const n = vec3(axis.x.mul(slope.x).add(axis.y.mul(slope.y)), 1, axis.y.mul(slope.x).sub(axis.x.mul(slope.y)));
    material.normalNode = cameraViewMatrix.mul(vec4(n, 0)).xyz.normalize();
    // Marks can cover the whole screen a second time. The dozen point lights reach them through the vertices; only the
    // sun, the sky and the hero light, which casts the shadows, are evaluated per pixel.
    const main = stage.scene.children.filter((o) => (o as Light).isLight && !(o as PointLight).isPointLight) as Light[];
    material.lightsNode = lights(main);
    material.lightMapNode = varying(pooledFloorLight(positionLocal));
    // Embers glow on for a moment in the burnt ring.
    const ember = smoothstep(float(0.62), float(0.74), grain.b.mul(0.35).add(fine.b.mul(0.65)))
      .mul(cover).mul(smoothstep(float(0.95), float(0.6), t.r)).mul(age.mul(-2.8).exp()).mul(burns);
    const glow = mix(vec3(0.7, 0.05, 0.01), vec3(1, 0.42, 0.1), ember).mul(ember.mul(5));
    material.emissiveNode = glow;
    material.mrtNode = mrt({ normal: vec4(0), emissive: vec4(glow, opacity) });

    this.mesh = new Mesh(geometry, material);
    this.mesh.name = 'decals';
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    // After the opaque floor, before every other transparent thing.
    this.mesh.renderOrder = -10;
    stage.layers.ground.add(this.mesh);
  }

  /** `size` = radius of the mark in metres, `life` in seconds including the fade at the end. */
  add(kind: DecalKind, x: number, z: number, yaw: number, size: number, life: number): void {
    const l = LOOKS[kind];
    const cell = l.cells[this.rng.int(0, l.cells.length - 1)]!;
    const at = this.next;
    this.next = (at + 1) % CAP.decals;
    const now = U.time.value;
    this.tint.setHex(l.color);
    const tone = this.rng.range(0.85, 1.15);
    this.place.setXYZW(at, x, z, Math.sin(yaw) * size, Math.cos(yaw) * size);
    this.clock.setXYZW(at, cell % GRID, Math.floor(cell / GRID), now, life);
    this.paint.setXYZW(at, this.tint.r * tone, this.tint.g * tone, this.tint.b * tone, l.roughness);
    this.look.setXYZW(at, l.alpha, l.soft, l.kind ? -l.kind : l.glow, this.rng.next());
    this.place.needsUpdate = this.clock.needsUpdate = this.paint.needsUpdate = this.look.needsUpdate = true;
    this.geometry.instanceCount = Math.max(this.geometry.instanceCount, at + 1);
    this.end = Math.max(this.end, now + life);
    this.mesh.visible = true;
  }

  clear(): void {
    this.next = 0;
    this.end = NEVER;
    this.geometry.instanceCount = 0;
    this.mesh.visible = false;
  }

  /** Once per frame. */
  update(): void {
    if (this.mesh.visible && U.time.value > this.end) this.clear();
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
    this.atlas.map.dispose();
  }
}
