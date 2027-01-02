import { clamp01, lerp } from '../core/math';
import { BELL_RGB, BELL_WORDS } from './bell-words';

/**
 * Painted UI art, all generated at run time: a small relief sculptor for stone and iron ornaments, and the icon set.
 * Importing this module has no side effects; images are painted on first use and cached.
 */
export type Ctx = CanvasRenderingContext2D;
export type Rgb = readonly [number, number, number];

/** Font stacks for canvas text; theme.css holds the same ones as --font-body, --font-title and --font-display. */
export const FONT = {
  body: "'PT Serif', Charter, 'Bitstream Charter', 'Iowan Old Style', 'Sitka Text', 'Source Serif 4', Cambria, 'Noto Serif', Georgia, serif",
  title: "'Lining Digits', 'Plantagenet Cherokee', 'Cochin', 'Perpetua Titling MT', 'Palatino Linotype', 'Book Antiqua', Palatino, 'Noto Serif', Georgia, serif",
  display: "Herculanum, 'Felix Titling', 'Perpetua Titling MT', Skia, 'Copperplate', 'Palatino Linotype', Georgia, serif",
} as const;

/** `cpu` keeps the pixels in main memory: right for painting once, wrong for canvases that are drawn every frame. */
export function makeCanvas(w: number, h: number, cpu = false): Ctx {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c.getContext('2d', { willReadFrequently: cpu })!;
}
export const css = (c: Rgb, a = 1): string => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;

// ---------------------------------------------------------------- noise

const LATTICE = (() => {
  const t = new Float32Array(4096);
  let s = 0x2f6e2b1;
  for (let i = 0; i < t.length; i++) {
    s = Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9;
    t[i] = ((s ^ (s >>> 13)) >>> 0) / 4294967296;
  }
  return t;
})();
const lattice = (x: number, y: number): number => LATTICE[((x & 63) + (y & 63) * 64) & 4095]!;
/** Value noise 0..1, repeats every 64 units. */
export function noise2(x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  return lerp(lerp(lattice(xi, yi), lattice(xi + 1, yi), u), lerp(lattice(xi, yi + 1), lattice(xi + 1, yi + 1), u), v);
}
export function fbm(x: number, y: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += noise2(x, y) * amp;
    norm += amp;
    amp *= 0.5;
    x = x * 2 + 17.3;
    y = y * 2 + 9.1;
  }
  return sum / norm;
}

// ---------------------------------------------------------------- relief

export interface Material {
  dark: Rgb;
  mid: Rgb;
  light: Rgb;
  /** 0 matt stone .. 1 polished metal. */
  gloss: number;
  /** Amplitude of the surface grain, units. */
  grain: number;
}
/** Shared by every ornament so that HUD, toasts and bars look cut from the same iron. */
export const MATERIALS = {
  stone: { dark: [5, 8, 10], mid: [27, 36, 40], light: [84, 100, 107], gloss: 0.14, grain: 0.024 },
  iron: { dark: [6, 9, 10], mid: [25, 33, 36], light: [80, 95, 100], gloss: 0.5, grain: 0.018 },
  bronze: { dark: [14, 11, 6], mid: [58, 48, 30], light: [150, 128, 84], gloss: 0.55, grain: 0.02 },
  wax: { dark: [44, 34, 24], mid: [134, 116, 88], light: [214, 198, 162], gloss: 0.35, grain: 0.008 },
  blood: { dark: [28, 3, 4], mid: [112, 16, 18], light: [204, 54, 48], gloss: 0.4, grain: 0.015 },
  voidness: { dark: [2, 3, 4], mid: [3, 5, 6], light: [7, 9, 10], gloss: 0, grain: 0 },
} satisfies Record<string, Material>;
export type MaterialId = keyof typeof MATERIALS;
const MATERIAL_LIST = Object.values(MATERIALS) as Material[];
const MATERIAL_INDEX = Object.fromEntries(Object.keys(MATERIALS).map((k, i) => [k, i])) as Record<MaterialId, number>;

const EMPTY = -1e6;
/** Light on the iron and stone of the HUD: it has to stay behind the icons. */
export const HUD_LIGHT = 0.82;
/** Supersampling of the height field; the result is filtered down. */
const SS = 2;

/**
 * Height field built from rounded solids, then lit once: key light, sky, cast shadow, crevice darkening, cool rim.
 * Coordinates are free units with y down; `scale` is output pixels per unit. z points at the viewer.
 */
export class Relief {
  private readonly nx: number;
  private readonly ny: number;
  private readonly k: number;
  private readonly z: Float32Array;
  private readonly mat: Uint8Array;

  constructor(private readonly width: number, private readonly height: number, private readonly scale: number) {
    this.k = scale * SS;
    this.nx = Math.max(2, Math.ceil(width * this.k));
    this.ny = Math.max(2, Math.ceil(height * this.k));
    this.z = new Float32Array(this.nx * this.ny).fill(EMPTY);
    this.mat = new Uint8Array(this.nx * this.ny);
  }

  /** Calls `f` for every sample of a box; a result above the present surface wins, `blend` melts both together. */
  private raise(x0: number, y0: number, x1: number, y1: number, mat: MaterialId, blend: number, f: (x: number, y: number) => number): this {
    const { nx, ny, k, z } = this;
    const id = MATERIAL_INDEX[mat];
    const ia = Math.max(0, Math.floor(x0 * k));
    const ib = Math.min(nx - 1, Math.ceil(x1 * k));
    const ja = Math.max(0, Math.floor(y0 * k));
    const jb = Math.min(ny - 1, Math.ceil(y1 * k));
    for (let j = ja; j <= jb; j++) {
      for (let i = ia; i <= ib; i++) {
        const v = f((i + 0.5) / k, (j + 0.5) / k);
        if (v <= EMPTY) continue;
        const at = j * nx + i;
        const old = z[at]!;
        const d = Math.abs(v - old);
        const top = Math.max(v, old);
        if (v >= old) this.mat[at] = id;
        z[at] = blend > 0 && d < blend && old > EMPTY ? top + ((blend - d) * (blend - d)) / (4 * blend) : top;
      }
    }
    return this;
  }

  ball(x: number, y: number, z: number, rx: number, ry: number, rz: number, rot = 0, mat: MaterialId = 'stone', blend = 0): this {
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    const r = Math.max(rx, ry);
    return this.raise(x - r, y - r, x + r, y + r, mat, blend, (px, py) => {
      const dx = px - x;
      const dy = py - y;
      const u = (dx * c + dy * s) / rx;
      const v = (dy * c - dx * s) / ry;
      const q = 1 - u * u - v * v;
      return q > 0 ? z + rz * Math.sqrt(q) : EMPTY;
    });
  }

  /** Tapered capsule. */
  limb(x0: number, y0: number, z0: number, r0: number, x1: number, y1: number, z1: number, r1: number, mat: MaterialId = 'stone', blend = 0): this {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len2 = dx * dx + dy * dy || 1e-6;
    const r = Math.max(r0, r1);
    return this.raise(Math.min(x0, x1) - r, Math.min(y0, y1) - r, Math.max(x0, x1) + r, Math.max(y0, y1) + r, mat, blend, (px, py) => {
      const t = clamp01(((px - x0) * dx + (py - y0) * dy) / len2);
      const rt = r0 + (r1 - r0) * t;
      const ex = px - x0 - dx * t;
      const ey = py - y0 - dy * t;
      const q = rt * rt - ex * ex - ey * ey;
      return q > 0 ? z0 + (z1 - z0) * t + Math.sqrt(q) : EMPTY;
    });
  }

  /** Solid of revolution around a vertical axis: `radius(t)` for t 0 (top) .. 1 (bottom). */
  turned(x: number, y0: number, y1: number, z: number, radius: (t: number) => number, mat: MaterialId = 'bronze', blend = 0): this {
    let r = 0;
    for (let i = 0; i <= 20; i++) r = Math.max(r, radius(i / 20));
    return this.raise(x - r, y0, x + r, y1, mat, blend, (px, py) => {
      const rt = radius(clamp01((py - y0) / (y1 - y0)));
      const q = rt * rt - (px - x) * (px - x);
      return q > 0 ? z + Math.sqrt(q) : EMPTY;
    });
  }

  /** Ring seen from the front; ry < rx tilts it. */
  ring(x: number, y: number, z: number, rx: number, ry: number, thick: number, mat: MaterialId = 'iron', blend = 0): this {
    const pad = thick + 0.05;
    return this.raise(x - rx - pad, y - ry - pad, x + rx + pad, y + ry + pad, mat, blend, (px, py) => {
      const u = (px - x) / rx;
      const v = (py - y) / ry;
      const l = Math.hypot(u, v) || 1e-6;
      const d = ((l - 1) * Math.hypot((u / l) * rx, (v / l) * ry));
      const q = thick * thick - d * d;
      return q > 0 ? z + Math.sqrt(q) : EMPTY;
    });
  }

  /** Flat plate with a rounded bevel. Points are x, y pairs. */
  plate(pts: readonly number[], z: number, thick: number, bevel: number, mat: MaterialId = 'iron', blend = 0): this {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let i = 0; i < pts.length; i += 2) {
      x0 = Math.min(x0, pts[i]!);
      x1 = Math.max(x1, pts[i]!);
      y0 = Math.min(y0, pts[i + 1]!);
      y1 = Math.max(y1, pts[i + 1]!);
    }
    return this.raise(x0, y0, x1, y1, mat, blend, (px, py) => {
      let inside = false;
      let best = Infinity;
      for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) {
        const ax = pts[i]!;
        const ay = pts[i + 1]!;
        const bx = pts[j]!;
        const by = pts[j + 1]!;
        if (ay > py !== by > py && px < ((bx - ax) * (py - ay)) / (by - ay) + ax) inside = !inside;
        const dx = bx - ax;
        const dy = by - ay;
        const t = clamp01(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1e-6));
        best = Math.min(best, (px - ax - dx * t) ** 2 + (py - ay - dy * t) ** 2);
      }
      if (!inside) return EMPTY;
      const e = 1 - Math.min(1, Math.sqrt(best) / bevel);
      return z + thick * Math.sqrt(1 - e * e);
    });
  }

  /** One chain link: `edge` shows it from the side. */
  link(x: number, y: number, z: number, rot: number, len: number, wide: number, thick: number, edge: boolean, mat: MaterialId = 'iron'): this {
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    if (edge) return this.limb(x - c * len * 0.5, y - s * len * 0.5, z + thick * 0.6, thick * 1.05, x + c * len * 0.5, y + s * len * 0.5, z + thick * 0.6, thick * 1.05, mat);
    const half = Math.max(0, len * 0.5 - wide * 0.5);
    const r = len * 0.5 + wide * 0.5 + thick;
    return this.raise(x - r, y - r, x + r, y + r, mat, 0, (px, py) => {
      const u = (px - x) * c + (py - y) * s;
      const v = (py - y) * c - (px - x) * s;
      const d = Math.hypot(Math.max(0, Math.abs(u) - half), v) - wide * 0.5;
      const q = thick * thick - d * d;
      return q > 0 ? z + Math.sqrt(q) : EMPTY;
    });
  }

  /** Chain hanging between two points; `sag` pushes the middle down. */
  chain(x0: number, y0: number, x1: number, y1: number, sag: number, z: number, size: number, mat: MaterialId = 'iron'): this {
    const n = Math.max(2, Math.round((Math.hypot(x1 - x0, y1 - y0) + sag * 1.4) / (size * 0.78)));
    const px = (t: number): number => lerp(x0, x1, t);
    const py = (t: number): number => lerp(y0, y1, t) + sag * 4 * t * (1 - t);
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      const rot = Math.atan2(py(t + 0.02) - py(t - 0.02), px(t + 0.02) - px(t - 0.02));
      this.link(px(t), py(t), z, rot, size, size * 0.56, size * 0.13, i % 2 === 1, mat);
    }
    return this;
  }

  /** Hand-forged coffin nail from head to tip. */
  nail(x0: number, y0: number, x1: number, y1: number, size: number, z = 0, mat: MaterialId = 'iron'): this {
    const l = Math.hypot(x1 - x0, y1 - y0) || 1;
    const ux = (x1 - x0) / l;
    const uy = (y1 - y0) / l;
    this.limb(x0, y0, z, size * 0.42, x1, y1, z, size * 0.06, mat);
    const h = size * 0.95;
    const t = size * 0.34;
    return this.plate([x0 - uy * h, y0 + ux * h, x0 + uy * h, y0 - ux * h, x0 + uy * h * 0.8 - ux * t * 2, y0 - ux * h * 0.8 - uy * t * 2, x0 - uy * h * 0.8 - ux * t * 2, y0 + ux * h * 0.8 - uy * t * 2], z + size * 0.2, size * 0.45, size * 0.3, mat);
  }

  /** Adds to the height of everything already there; return EMPTY-free offsets in units. */
  displace(f: (x: number, y: number, z: number) => number): this {
    const { nx, ny, k, z } = this;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const at = j * nx + i;
      if (z[at]! > EMPTY) z[at]! += f((i + 0.5) / k, (j + 0.5) / k, z[at]!);
    }
    return this;
  }

  /** Repaints the material inside an ellipse and presses it in. */
  hollow(x: number, y: number, rx: number, ry: number, depth: number, rot = 0, mat: MaterialId = 'voidness'): this {
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    const { nx, k } = this;
    return this.displace((px, py, _z) => {
      const dx = px - x;
      const dy = py - y;
      const q = 1 - ((dx * c + dy * s) / rx) ** 2 - ((dy * c - dx * s) / ry) ** 2;
      if (q <= 0) return 0;
      if (q > 0.12) this.mat[Math.floor(py * k) * nx + Math.floor(px * k)] = MATERIAL_INDEX[mat];
      return -depth * Math.sqrt(q);
    });
  }

  /** Lights the field. `chips` 0..1 breaks the edges of stone, `gain` scales the light that comes back, `grey` 0..1 takes the cool cast out. */
  render(chips = 0.5, gain = 1, grey = 0): HTMLCanvasElement {
    const { nx, ny, k, z, mat } = this;
    const n = nx * ny;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const at = j * nx + i;
      if (z[at]! <= EMPTY) continue;
      const m = MATERIAL_LIST[mat[at]!]!;
      if (m.grain === 0) continue;
      const x = i / k;
      const y = j / k;
      const bite = Math.max(0, noise2(x * 3.4 + 31, y * 3.4 + 7) - 0.8) * chips * 0.9;
      z[at]! += (fbm(x * 5.5, y * 5.5, 3) - 0.5) * m.grain * 2.4 - (m.gloss < 0.3 ? bite : bite * 0.25);
    }
    // Crevices: how far a sample lies below the blurred surface around it.
    const blur = new Float32Array(n);
    const tmp = new Float32Array(n);
    const rad = Math.max(1, Math.round(k * 0.3));
    const at0 = (v: number): number => (v <= EMPTY ? -0.4 : v);
    for (let j = 0; j < ny; j++) {
      let sum = 0;
      for (let i = -rad; i <= rad; i++) sum += at0(z[j * nx + Math.min(nx - 1, Math.max(0, i))]!);
      for (let i = 0; i < nx; i++) {
        tmp[j * nx + i] = sum / (rad * 2 + 1);
        sum += at0(z[j * nx + Math.min(nx - 1, i + rad + 1)]!) - at0(z[j * nx + Math.max(0, i - rad)]!);
      }
    }
    for (let i = 0; i < nx; i++) {
      let sum = 0;
      for (let j = -rad; j <= rad; j++) sum += tmp[Math.min(ny - 1, Math.max(0, j)) * nx + i]!;
      for (let j = 0; j < ny; j++) {
        blur[j * nx + i] = sum / (rad * 2 + 1);
        sum += tmp[Math.min(ny - 1, j + rad + 1) * nx + i]! - tmp[Math.max(0, j - rad) * nx + i]!;
      }
    }
    const LX = 0.42;
    const LY = -0.66;
    const LZ = 0.62;
    const ctx = makeCanvas(nx, ny, true);
    const img = ctx.createImageData(nx, ny);
    const out = img.data;
    const drop = 0.5;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const at = j * nx + i;
      const h = z[at]!;
      if (h <= EMPTY) continue;
      const side = (q: number, ok: boolean): number => (ok && z[q]! > EMPTY ? z[q]! : h - drop / k);
      const gx = (side(at + 1, i < nx - 1) - side(at - 1, i > 0)) * k * 0.5;
      const gy = (side(at + nx, j < ny - 1) - side(at - nx, j > 0)) * k * 0.5;
      const inv = 1 / Math.sqrt(gx * gx + gy * gy + 1);
      const ax = -gx * inv;
      const ay = -gy * inv;
      let shade = 1;
      const stepPx = k * 0.09;
      for (let s = 1; s <= 11; s++) {
        const qx = Math.round(i + LX * s * stepPx);
        const qy = Math.round(j + LY * s * stepPx);
        if (qx < 0 || qy < 0 || qx >= nx || qy >= ny) break;
        const over = z[qy * nx + qx]! - (h + s * 0.09 * LZ);
        if (over > 0) shade = Math.min(shade, 1 - clamp01(over * 7));
      }
      const m = MATERIAL_LIST[mat[at]!]!;
      const occ = clamp01(1 - (blur[at]! - h) * 1.7);
      const dif = Math.max(0, ax * LX + ay * LY + inv * LZ) * (0.25 + 0.75 * shade);
      const sky = 0.5 - ay * 0.5;
      const tone = 0.8 + 0.4 * noise2((i / k) * 1.7 + 5, (j / k) * 1.7 + 40);
      const v = (0.05 + sky * 0.16 + dif * 0.82) * (0.2 + 0.8 * occ) * tone;
      const hx = LX * 0.55;
      const hy = LY * 0.55;
      const spec = Math.pow(Math.max(0, ax * hx + ay * hy + inv * 0.87), 26) * m.gloss * (0.3 + 0.7 * shade) * occ;
      // Cool back light from the upper left catches edges that turn away from the viewer.
      const rim = Math.pow(1 - inv, 2) * Math.max(0, -ax * 0.55 - ay * 0.83) * (0.35 + 0.65 * occ) * (m.grain === 0 ? 0 : 1);
      const lo = v < 0.45 ? m.dark : m.mid;
      const hi = v < 0.45 ? m.mid : m.light;
      const t = v < 0.45 ? v / 0.45 : clamp01((v - 0.45) / 0.55);
      const red = lerp(lo[0], hi[0], t) + spec * 150 + rim * 70;
      const green = lerp(lo[1], hi[1], t) + spec * 160 + rim * 94;
      const blue = lerp(lo[2], hi[2], t) + spec * 165 + rim * 106;
      const luma = red * 0.2126 + green * 0.7152 + blue * 0.0722;
      out[at * 4] = lerp(red, luma, grey) * gain;
      out[at * 4 + 1] = lerp(green, luma, grey) * gain;
      out[at * 4 + 2] = lerp(blue, luma, grey) * gain;
      out[at * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    const small = makeCanvas(this.width * this.scale, this.height * this.scale, true);
    small.imageSmoothingQuality = 'high';
    small.drawImage(ctx.canvas, 0, 0, nx, ny, 0, 0, nx / SS, ny / SS);
    return small.canvas;
  }
}

// ---------------------------------------------------------------- icons

const TAU = Math.PI * 2;
const ICON = 128;
/** Glyphs live in a 100 x 100 box. They draw plain white shapes; light, outline and glow are added afterwards. */
type Glyph = (c: Ctx) => void;

const fill = (c: Ctx, d: string): void => c.fill(new Path2D(d));
const cut = (c: Ctx, f: () => void): void => {
  c.globalCompositeOperation = 'destination-out';
  f();
  c.globalCompositeOperation = 'source-over';
};
const line = (c: Ctx, d: string, w: number, cap: CanvasLineCap = 'round'): void => {
  c.lineWidth = w;
  c.lineCap = cap;
  c.lineJoin = 'round';
  c.stroke(new Path2D(d));
};
const disc = (c: Ctx, x: number, y: number, r: number): void => {
  c.beginPath();
  c.arc(x, y, r, 0, TAU);
  c.fill();
};
const hoop = (c: Ctx, x: number, y: number, r: number, w: number, a0 = 0, a1 = TAU): void => {
  c.beginPath();
  c.lineWidth = w;
  c.lineCap = 'round';
  c.arc(x, y, r, a0, a1);
  c.stroke();
};
/** Brush stroke that swells in the middle and ends in points. */
const brush = (c: Ctx, x0: number, y0: number, cx: number, cy: number, x1: number, y1: number, w: number, peak = 0.5): void => {
  c.beginPath();
  for (let side = 1; side >= -1; side -= 2) {
    for (let i = 0; i <= 24; i++) {
      const t = side > 0 ? i / 24 : 1 - i / 24;
      const u = 1 - t;
      const x = u * u * x0 + 2 * u * t * cx + t * t * x1;
      const y = u * u * y0 + 2 * u * t * cy + t * t * y1;
      const dx = 2 * u * (cx - x0) + 2 * t * (x1 - cx);
      const dy = 2 * u * (cy - y0) + 2 * t * (y1 - cy);
      const l = Math.hypot(dx, dy) || 1;
      const swell = t < peak ? t / peak : (1 - t) / (1 - peak);
      const r = w * 0.5 * Math.sin(swell * Math.PI * 0.5) * side;
      c.lineTo(x - (dy / l) * r, y + (dx / l) * r);
    }
  }
  c.closePath();
  c.fill();
};
/** Runs `f` rotated around a point. */
const spin = (c: Ctx, x: number, y: number, a: number, f: () => void, k = 1): void => {
  c.save();
  c.translate(x, y);
  c.rotate(a);
  c.scale(k, k);
  f();
  c.restore();
};
const links = (c: Ctx, x0: number, y0: number, x1: number, y1: number, size: number): void => {
  const n = Math.max(1, Math.round(Math.hypot(x1 - x0, y1 - y0) / (size * 0.8)));
  const a = Math.atan2(y1 - y0, x1 - x0);
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n;
    spin(c, lerp(x0, x1, t), lerp(y0, y1, t), a, () => {
      c.lineWidth = size * 0.2;
      c.beginPath();
      if (i % 2) c.roundRect(-size * 0.5, -size * 0.08, size, size * 0.16, size * 0.08);
      else c.roundRect(-size * 0.5, -size * 0.28, size, size * 0.56, size * 0.28);
      c.stroke();
    });
  }
};

const sword: Glyph = (c) => {
  fill(c, 'M50 2 56 13 55 63H45L44 13Z');
  cut(c, () => line(c, 'M50 16V60', 1.6));
  fill(c, 'M31 60 36 64H64L69 60 70 68 60 71H40L30 68Z M46.500 71H53.500V88H46.500Z');
  disc(c, 50, 92, 5.5);
};
const flame = (c: Ctx, x: number, y: number, k: number): void =>
  spin(c, x, y, 0, () => fill(c, 'M0-46C4-30 20-24 22-4 24 14 14 26 0 26-15 26-24 14-22-2-20-14-10-18-8-30-2-24 0-20 0-14 4-22 4-34 0-46Z'), k);
const bell = (c: Ctx, x: number, y: number, k: number): void =>
  spin(c, x, y, 0, () => {
    fill(c, 'M-6-34C-20-28-19-8-22 8-24 16-30 19-33 25H33C30 19 24 16 22 8 19-8 20-28 6-34Z');
    disc(c, 0, 31, 6);
    hoop(c, 0, -37, 5, 3.4);
    cut(c, () => line(c, 'M-26 17H26 M-20-3H20', 1.8));
  }, k);
const flake = (c: Ctx, x: number, y: number, r: number, w: number): void => {
  for (let i = 0; i < 6; i++) spin(c, x, y, (i * TAU) / 6, () => {
    line(c, `M0 0V${-r} M0 ${-r * 0.52}L${r * 0.24} ${-r * 0.78} M0 ${-r * 0.52}L${-r * 0.24} ${-r * 0.78}`, w);
  });
};
const shard = (c: Ctx, x: number, y: number, a: number, len: number, wide: number): void =>
  spin(c, x, y, a, () => {
    fill(c, `M0 ${-len}L${wide} ${-len * 0.42} ${wide * 0.62} 0 0 ${len * 0.16} ${-wide * 0.62} 0 ${-wide} ${-len * 0.42}Z`);
    cut(c, () => line(c, `M0 ${-len * 0.94}V${len * 0.1} M0 ${-len * 0.34}L${wide} ${-len * 0.42} M0 ${-len * 0.34}L${-wide} ${-len * 0.42}`, 1.4));
  });
const nail = (c: Ctx, x: number, y: number, a: number, len: number, w: number): void =>
  spin(c, x, y, a, () => fill(c, `M${-w * 1.5} ${-len * 0.5}L${-w * 0.9} ${-len * 0.6}H${w * 0.9}L${w * 1.5} ${-len * 0.5} ${w * 0.6} ${-len * 0.45} 0 ${len * 0.5} ${-w * 0.6} ${-len * 0.45}Z`));
const shield = (c: Ctx, k = 1): void => spin(c, 50, 50, 0, () => fill(c, 'M0-38C12-30 24-28 34-28 36 4 24 26 0 40-24 26-36 4-34-28-24-28-12-30 0-38Z'), k);
const drop = (c: Ctx, x: number, y: number, k: number): void => spin(c, x, y, 0, () => fill(c, 'M0-30C8-14 20-4 20 10 20 22 11 30 0 30S-20 22-20 10C-20-4-8-14 0-30Z'), k);

const GLYPHS: Readonly<Record<string, Glyph>> = {
  // --- Penitent
  penance: (c) => {
    brush(c, 8, 74, 6, 6, 84, 12, 17, 0.6);
    brush(c, 22, 90, 34, 40, 94, 40, 9, 0.6);
    c.save();
    c.translate(54, 54);
    c.rotate(0.82);
    c.scale(0.86, 0.86);
    c.translate(-50, -50);
    cut(c, () => line(c, 'M50 2V90', 20, 'butt'));
    sword(c);
    c.restore();
  },
  cindercleave: (c) => {
    fill(c, 'M10 70C20 78 40 82 58 74 80 64 92 44 88 14 82 26 78 28 74 30 78 20 74 12 68 6 70 20 64 32 54 38 58 28 54 20 48 14 50 28 44 40 34 46 36 38 32 32 26 28 30 42 24 58 10 70Z');
    cut(c, () => brush(c, 24, 70, 62, 72, 82, 32, 9, 0.5));
    brush(c, 14, 90, 66, 96, 96, 52, 8, 0.5);
    disc(c, 18, 40, 2.6);
    disc(c, 38, 20, 2.2);
    disc(c, 60, 92, 2);
  },
  gallowschains: (c) => {
    links(c, 4, 6, 34, 36, 15);
    links(c, 96, 6, 66, 36, 15);
    links(c, 4, 94, 34, 64, 15);
    links(c, 96, 94, 66, 64, 15);
    hoop(c, 50, 50, 21, 7);
    for (let i = 0; i < 4; i++) spin(c, 50, 50, (i * TAU) / 4, () => fill(c, 'M-5-15 0-3 5-15Z'));
    disc(c, 50, 50, 5);
  },
  reliquaryward: (c) => {
    fill(c, 'M50 12 78 36V82H22V36Z M46 2H54V14H46Z M40 5H60V10H40Z');
    cut(c, () => {
      fill(c, 'M34 74V48C34 38 42 32 50 28 58 32 66 38 66 48V74Z');
      line(c, 'M22 38H36M64 38H78M22 80H78', 2);
    });
    flame(c, 50, 58, 0.36);
    fill(c, 'M45 66H55V74H45Z');
    hoop(c, 50, 52, 46, 4, 2.35, 3.95);
    hoop(c, 50, 52, 46, 4, -0.8, 0.8);
  },
  requiem: (c) => {
    bell(c, 50, 52, 0.94);
    for (const s of [-1, 1]) {
      brush(c, 50 + s * 34, 22, 50 + s * 48, 44, 50 + s * 38, 72, 5);
      brush(c, 50 + s * 44, 12, 50 + s * 62, 44, 50 + s * 48, 82, 4.5);
    }
  },
  changeofvow: (c) => {
    brush(c, 16, 62, 2, 10, 62, 14, 12, 0.62);
    fill(c, 'M58 2 84 16 58 32Z');
    brush(c, 84, 38, 98, 90, 38, 86, 12, 0.62);
    fill(c, 'M42 68 16 84 42 98Z');
    nail(c, 42, 48, -0.42, 52, 6);
    nail(c, 59, 52, 0.42, 52, 6);
  },
  // --- Rimebinder
  rimeshards: (c) => {
    shard(c, 50, 78, 0, 70, 12);
    shard(c, 36, 82, -0.62, 58, 9.5);
    shard(c, 64, 82, 0.62, 58, 9.5);
    brush(c, 22, 92, 50, 80, 78, 92, 6);
  },
  hollowstar: (c) => {
    for (let i = 0; i < 4; i++) spin(c, 50, 50, (i * TAU) / 4, () => fill(c, 'M-9-12 0-50 9-12Z'));
    for (let i = 0; i < 4; i++) spin(c, 50, 50, (i * TAU) / 4 + TAU / 8, () => fill(c, 'M-7-14 0-34 7-14Z'));
    disc(c, 50, 50, 21);
    cut(c, () => disc(c, 50, 50, 13.5));
    disc(c, 50, 50, 5);
    c.save();
    c.translate(50, 50);
    c.rotate(-0.45);
    c.scale(1, 0.34);
    hoop(c, 0, 0, 45, 5, 0.35, 2.8);
    hoop(c, 0, 0, 45, 5, 3.5, 5.9);
    c.restore();
  },
  wintersgrasp: (c) => {
    const finger = (x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, w: number): void => {
      line(c, `M${x0} ${y0}L${x1} ${y1}`, w);
      line(c, `M${x1} ${y1}L${x2} ${y2}`, w * 0.74);
      cut(c, () => disc(c, x1, y1, w * 0.2));
    };
    finger(40, 74, 16, 54, 10, 30, 9);
    finger(43, 68, 32, 34, 36, 10, 9);
    finger(51, 66, 52, 30, 58, 5, 9);
    finger(59, 69, 70, 38, 76, 15, 9);
    finger(63, 78, 82, 66, 92, 46, 9);
    fill(c, 'M36 64C46 58 58 60 66 68 70 80 62 88 60 98H40C40 86 30 76 36 64Z');
    cut(c, () => line(c, 'M45 72L47 90M53 70V90M59 74L57 90', 1.8));
  },
  shroudoffrost: (c) => {
    fill(c, 'M50 4C72 12 78 34 76 52 88 64 92 82 92 98H8C8 82 12 64 24 52 22 34 28 12 50 4Z');
    cut(c, () => {
      fill(c, 'M50 20C62 26 65 38 62 52 58 60 54 63 50 65 46 63 42 60 38 52 35 38 38 26 50 20Z');
      line(c, 'M30 60C28 74 24 86 24 98M70 60C72 74 76 86 76 98M50 72V98', 2.2);
    });
    flake(c, 50, 43, 14, 3);
    shard(c, 6, 72, -0.35, 34, 5);
    shard(c, 94, 72, 0.35, 34, 5);
  },
  starlesswinter: (c) => {
    for (let i = 0; i < 3; i++) spin(c, 50, 50, (i * TAU) / 3, () => brush(c, 3, -7, 32, -26, 6, -48, 13, 0.42));
    for (let i = 0; i < 3; i++) spin(c, 50, 50, (i * TAU) / 3 + 1.05, () => brush(c, 4, -14, 26, -28, 20, -46, 6, 0.4));
    disc(c, 50, 50, 8);
    cut(c, () => disc(c, 50, 50, 4));
    flake(c, 18, 18, 11, 2.6);
    flake(c, 84, 30, 8, 2.2);
    flake(c, 26, 84, 8, 2.2);
  },
  umbralveil: (c) => {
    disc(c, 50, 32, 28);
    cut(c, () => disc(c, 58, 24, 24));
    brush(c, 6, 62, 50, 92, 94, 62, 13);
    cut(c, () => brush(c, 14, 62, 50, 76, 86, 62, 5));
    for (let i = 0; i < 5; i++) spin(c, 50, 30, (i - 2) * -0.36, () => fill(c, `M-3.4 ${46 - Math.abs(i - 2) * 1.6}H3.4L0 ${68 - Math.abs(i - 2) * 3}Z`));
    disc(c, 62, 26, 4.2);
  },
  // --- actions
  evade: (c) => {
    fill(c, 'M46 8 68 12C67 28 66 40 68 52 76 60 88 62 92 70 94 76 92 82 88 84H52C44 84 42 78 44 70 46 50 42 26 46 8Z');
    cut(c, () => line(c, 'M45 22 67 25M50 74H90M66 52 58 58M70 57 63 64', 2.4));
    brush(c, 36, 30, 20, 30, 6, 26, 6, 0.2);
    brush(c, 36, 50, 18, 52, 2, 50, 7, 0.2);
    brush(c, 36, 72, 20, 76, 8, 76, 6, 0.2);
  },
  potion: (c) => {
    fill(c, 'M43 6H57V12L55 14V34C68 40 78 52 78 66 78 84 66 94 50 94S22 84 22 66C22 52 32 40 45 34V14L43 12Z');
    cut(c, () => {
      fill(c, 'M48 18H52V38C64 42 71 53 71 64H29C29 53 36 42 48 38Z');
      line(c, 'M34 76C40 84 50 87 58 85', 2.4);
    });
    line(c, 'M40 24C28 20 24 28 30 34', 2.6);
    disc(c, 57, 56, 2.6);
    disc(c, 51, 48, 1.8);
  },
  // --- interface
  satchel: (c) => {
    fill(c, 'M34 10 42 16 50 8 58 16 66 10 62 30H38Z M36 36H64C82 46 92 62 90 78 88 92 74 96 50 96S12 92 10 78C8 62 18 46 36 36Z');
    cut(c, () => { line(c, 'M50 44V92M34 48C24 58 22 70 24 84M66 48C76 58 78 70 76 84', 2); disc(c, 50, 62, 9); });
    line(c, 'M34 33H66', 5);
    disc(c, 50, 62, 5.5);
  },
  map: (c) => {
    fill(c, 'M10 20 36 10 64 20 90 10V80L64 90 36 80 10 90Z');
    cut(c, () => line(c, 'M36 10V80M64 20V90', 2.4));
    cut(c, () => line(c, 'M20 66C28 52 34 62 46 48S62 44 76 30', 3.4, 'butt'));
    cut(c, () => line(c, 'M72 26 80 34M80 26 72 34', 3));
  },
  hero: (c) => fill(c, 'M50 4 80 90 50 70 20 90Z'),
  elite: (c) => {
    for (let i = 0; i < 7; i++) nail(c, 50 + Math.sin(-1.2 + i * 0.4) * 40, 54 - Math.cos(-1.2 + i * 0.4) * 34, Math.PI + -1.2 + i * 0.4, 30, 4);
    fill(c, 'M50 34C68 34 74 46 72 60 70 68 64 70 64 78H36C36 70 30 68 28 60 26 46 32 34 50 34Z M38 82H62V90H38Z');
    cut(c, () => { disc(c, 40, 57, 6.5); disc(c, 60, 57, 6.5); line(c, 'M50 66V74', 3); });
  },
  boss: (c) => {
    bell(c, 50, 54, 1.18);
    cut(c, () => { fill(c, 'M34 50 47 56 45 64 35 60Z M66 50 53 56 55 64 65 60Z'); line(c, 'M50 24 47 34 52 40', 2.4); });
  },
  /** A headstone with a nail in it. */
  fallen: (c) => {
    fill(c, 'M24 90V40C24 8 76 8 76 40V90Z M12 88H88V97H12Z');
    cut(c, () => { nail(c, 50, 52, 0, 54, 6); line(c, 'M36 42H64', 5); });
  },
  coffin: (c) => {
    fill(c, 'M36 5H64L83 34 66 95H34L17 34Z');
    cut(c, () => {
      line(c, 'M41 15H59L71 35 58 85H42L29 35Z', 2.6);
      line(c, 'M50 26V72M37 41H63', 5.5);
    });
  },
  gate: (c) => {
    fill(c, 'M12 94V46C12 22 30 8 50 4 70 8 88 22 88 46V94H76V48C76 30 64 20 50 17 36 20 24 30 24 48V94Z');
    line(c, 'M37 30V94M50 22V94M63 30V94M24 54H76M24 74H76', 5);
  },
  exit: (c) => {
    fill(c, 'M14 94V40C14 20 32 6 50 4 68 6 86 20 86 40V94H72V42C72 28 62 20 50 18 38 20 28 28 28 42V94Z');
    fill(c, 'M34 94V80H46V68H58V56H66V94Z');
  },
  quest: (c) => fill(c, 'M50 12 88 50 50 88 12 50Z'),
  smith: (c) => {
    fill(c, 'M8 40H34V34H92C88 48 74 54 62 56L64 72 78 82V90H24V82L38 72 40 58C24 58 10 52 8 40Z');
    spin(c, 62, 18, 0.5, () => fill(c, 'M-20-8H8V8H-20Z M8-3H36V3H8Z'));
  },
  stash: (c) => {
    fill(c, 'M10 42C10 26 24 18 50 18S90 26 90 42V50H10Z M12 54H88V88H12Z');
    cut(c, () => { fill(c, 'M42 46H58V68H42Z'); line(c, 'M26 22V88M74 22V88', 2.4); });
    fill(c, 'M45 50H55V64H45Z');
  },
  waypoint: (c) => {
    hoop(c, 50, 50, 38, 6);
    for (let i = 0; i < 8; i++) spin(c, 50, 50, (i * TAU) / 8, () => fill(c, i % 2 ? 'M-3-30 0-40 3-30Z' : 'M-6-20 0-50 6-20Z'));
    hoop(c, 50, 50, 17, 5);
    disc(c, 50, 50, 6);
  },
  shrine: (c) => {
    flame(c, 50, 40, 0.66);
    fill(c, 'M26 62H74L68 72H32Z M40 72H60V86H40Z M28 86H72V94H28Z');
    line(c, 'M20 40 8 34M80 40 92 34M28 20 20 8M72 20 80 8', 3.4);
  },
  basin: (c) => {
    for (const [x, y, s] of [[30, 30, 0.34], [50, 20, 0.44], [70, 30, 0.34]] as const) flame(c, x, y, s);
    fill(c, 'M8 46H92C92 64 76 74 60 76L64 90H36L40 76C24 74 8 64 8 46Z');
    cut(c, () => line(c, 'M20 55H80', 3.4));
  },
  chest: (c) => {
    fill(c, 'M10 46C10 28 20 22 30 22H70C80 22 90 28 90 46Z M10 51H90V84H10Z');
    cut(c, () => { fill(c, 'M43 42H57V62H43Z'); line(c, 'M24 24V84M76 24V84', 2.4); });
    disc(c, 50, 52, 5);
  },
  // --- buffs
  aegis: (c) => { shield(c, 1.12); cut(c, () => { nail(c, 50, 50, 0, 64, 5); line(c, 'M30 38H70', 6); }); },
  fervour: (c) => {
    flame(c, 50, 40, 0.92);
    cut(c, () => flame(c, 50, 47, 0.42));
    fill(c, 'M36 66H64V94H36Z');
    cut(c, () => line(c, 'M44 66V76M56 66V82', 3));
  },
  haste: (c) => {
    for (let i = 0; i < 5; i++) brush(c, 20 + i * 5, 86 - i * 9, 44 + i * 6, 70 - i * 15, 92 - i * 3, 52 - i * 10, 13 - i, 0.42);
    brush(c, 12, 96, 26, 64, 38, 20, 6, 0.4);
  },
  fortified: (c) => {
    fill(c, 'M22 12H36V24H43V12H57V24H64V12H78V40L70 48V80L80 94H20L30 80V48L22 40Z');
    cut(c, () => { fill(c, 'M44 94V74C44 66 56 66 56 74V94Z'); line(c, 'M28 42H72M34 56H48M54 62H66', 2.4); });
  },
  chilled: (c) => flake(c, 50, 50, 44, 6),
  burning: (c) => { flame(c, 50, 60, 1.2); cut(c, () => flame(c, 50, 70, 0.6)); flame(c, 50, 76, 0.28); },
  poisoned: (c) => {
    drop(c, 50, 54, 1.4);
    cut(c, () => { disc(c, 40, 60, 7.5); disc(c, 60, 60, 7.5); fill(c, 'M47 70H53L50 78Z'); line(c, 'M42 84H58', 3); });
  },
  // --- elite affixes and statuses
  frostbound: (c) => { shard(c, 50, 88, 0, 80, 14); shard(c, 28, 90, -0.4, 56, 10); shard(c, 72, 90, 0.4, 56, 10); },
  volatile: (c) => {
    for (let i = 0; i < 8; i++) spin(c, 50, 50, (i * TAU) / 8, () => fill(c, i % 2 ? 'M-6-24 0-38 6-24Z' : 'M-7-22 0-48 7-22Z'));
    disc(c, 50, 50, 21);
    cut(c, () => { hoop(c, 50, 50, 13, 3); line(c, 'M50 50 44 38M50 50 62 46M50 50 48 63', 2.4); });
  },
  bloodfed: (c) => {
    fill(c, 'M12 22C30 34 70 34 88 22 84 38 78 44 74 46L66 76 58 46H42L34 76 26 46C22 44 16 38 12 22Z');
    drop(c, 66, 88, 0.3);
    drop(c, 34, 88, 0.3);
  },
  gravewalled: (c) => {
    fill(c, 'M10 24H90V84H10Z');
    cut(c, () => line(c, 'M10 44H90M10 64H90M36 24V44M64 24V44M24 44V64M50 44V64M76 44V64M36 64V84M64 64V84', 4.4, 'butt'));
  },
  frenzied: (c) => { for (let i = 0; i < 3; i++) brush(c, 24 + i * 21, 8, 38 + i * 19, 50, 14 + i * 21, 94, 13, 0.4); },
  warded: (c) => { shield(c, 1.16); cut(c, () => { shield(c, 0.84); }); shield(c, 0.56); },
  blighted: (c) => { drop(c, 50, 30, 0.78); drop(c, 27, 68, 0.78); drop(c, 73, 68, 0.78); cut(c, () => { disc(c, 50, 36, 6); disc(c, 27, 74, 6); disc(c, 73, 74, 6); }); },
  stormcalled: (c) => { fill(c, 'M58 2 22 54H44L34 98 80 40H56L74 2Z'); },
  bleed: (c) => { drop(c, 50, 54, 1.4); cut(c, () => brush(c, 36, 62, 38, 82, 54, 84, 7)); },
  vulnerable: (c) => { shield(c, 1.16); cut(c, () => line(c, 'M56 8 44 34 58 50 42 68 52 92', 7)); },
  stun: (c) => { for (let i = 0; i < 3; i++) spin(c, 50 + Math.sin(i * 2.1) * 28, 50 - Math.cos(i * 2.1) * 26, i, () => fill(c, 'M0-20 5-6 20-5 8 4 13 19 0 10-13 19-8 4-20-5-5-6Z')); },
  pulled: (c) => { hoop(c, 50, 24, 13, 7); line(c, 'M50 38V66C50 88 18 88 18 64', 9); fill(c, 'M8 66 18 46 30 66Z'); },
  /** A nail in the floor and the cord that runs from it. */
  measured: (c) => {
    line(c, 'M34 40C58 30 58 66 92 44', 8);
    cut(c, () => nail(c, 32, 54, 0.16, 84, 9));
    nail(c, 32, 54, 0.16, 84, 7);
    hoop(c, 34, 40, 11, 6);
    brush(c, 8, 96, 30, 88, 62, 94, 7, 0.6);
  },
  // --- standing bells: the one in its frame, and what each of the four rules does
  bell: (c) => {
    line(c, 'M14 95 24 12M86 95 76 12', 8, 'butt');
    fill(c, 'M8 8H92V19H8Z M6 90H28V97H6Z M72 90H94V97H72Z');
    bell(c, 50, 55, 0.78);
  },
  candle: (c) => {
    flame(c, 50, 26, 0.72);
    fill(c, 'M36 46C42 42 58 42 64 46L66 82H34Z');
    cut(c, () => brush(c, 42, 50, 46, 60, 42, 70, 5));
    fill(c, 'M18 80H82C80 90 68 96 50 96S20 90 18 80Z');
    hoop(c, 84, 82, 8, 4);
  },
  belldead: (c) => {
    // The six he can gather, as flames over it.
    bell(c, 50, 66, 0.62);
    for (let i = 0; i < 6; i++) drop(c, 50 + Math.sin((i - 2.5) * 0.52) * 43, 62 - Math.cos((i - 2.5) * 0.52) * 45, 0.42);
  },
  bellvow: (c) => {
    spin(c, 50, 30, 0.24, () => bell(c, 0, 26, 0.7));
    brush(c, 10, 22, 0, 62, 30, 92, 11, 0.6);
    brush(c, 90, 22, 100, 62, 70, 92, 11, 0.6);
  },
  bellstep: (c) => {
    bell(c, 64, 42, 0.72);
    for (let i = 0; i < 3; i++) brush(c, 34 - i * 8, 34 + i * 10, 28 - i * 6, 72 + i * 6, 66 - i * 4, 82 + i * 7, 8 - i * 1.4);
  },
  bellfar: (c) => {
    bell(c, 30, 66, 0.62);
    fill(c, 'M44 50 74 32 68 26 96 6 88 40 81 37 52 58Z');
    hoop(c, 30, 66, 45, 4.4, -0.35, 0.75);
    hoop(c, 30, 66, 45, 4.4, 3.5, 4.75);
  },
  // --- the mark of a contract: a nail through a drop of wax
  contract: (c) => {
    fill(c, 'M50 26C62 20 78 26 82 40 92 48 88 62 79 65 78 76 80 82 75 88 70 82 71 74 66 69 58 76 42 78 34 71 32 78 33 84 28 88 23 80 25 72 21 66 10 60 10 46 20 40 24 28 38 20 50 26Z');
    cut(c, () => spin(c, 50, 50, 0.2, () => fill(c, 'M-23-54H23V-34H12L7 60H-7L-12-34H-23Z')));
    nail(c, 50, 54, 0.2, 90, 11);
  },
  // --- equipment and goods
  weapon: sword,
  helm: (c) => {
    fill(c, 'M50 6C74 6 84 24 84 46V80L62 94V58H38V94L16 80V46C16 24 26 6 50 6Z M44 58H56V88H44Z');
    cut(c, () => { line(c, 'M24 48H76', 6); line(c, 'M50 8V40', 2.4); });
  },
  armor: (c) => {
    fill(c, 'M30 8 42 18H58L70 8 92 24 82 46 74 42V92H26V42L18 46 8 24Z');
    cut(c, () => line(c, 'M50 22V92M28 58H72M28 74H72M34 30C40 44 60 44 66 30', 2.4));
  },
  ring: (c) => { c.save(); c.translate(50, 62); c.scale(1, 0.92); hoop(c, 0, 0, 28, 9); c.restore(); fill(c, 'M50 4 66 20 58 36H42L34 20Z'); cut(c, () => line(c, 'M34 20H66M50 4V36', 2)); },
  amulet: (c) => { line(c, 'M16 8C18 40 34 50 50 52 66 50 82 40 84 8', 4.4); disc(c, 50, 70, 21); cut(c, () => disc(c, 50, 70, 14)); drop(c, 50, 69, 0.38); },
  gold: (c) => {
    for (const [x, y] of [[34, 74], [66, 76], [50, 60], [36, 46], [58, 34]] as const) {
      c.save();
      c.translate(x, y);
      c.scale(1, 0.62);
      cut(c, () => disc(c, 0, 0, 25));
      disc(c, 0, 0, 22);
      cut(c, () => hoop(c, 0, 0, 14, 2.6));
      c.restore();
    }
  },
  ash: (c) => {
    fill(c, 'M8 88C20 66 30 66 38 52 46 40 54 40 62 54 70 66 82 66 92 88Z');
    disc(c, 30, 36, 3.4);
    disc(c, 58, 22, 4);
    disc(c, 74, 42, 2.8);
    cut(c, () => line(c, 'M28 80 42 62M54 78 60 62', 2.6));
  },
  sigil: (c) => {
    fill(c, 'M50 4 90 28V72L50 96 10 72V28Z');
    cut(c, () => { hoop(c, 50, 50, 24, 4); nail(c, 50, 50, 0, 58, 4); line(c, 'M30 40H70', 3.6); });
  },
  globe: (c) => { disc(c, 50, 50, 34); cut(c, () => brush(c, 30, 42, 34, 26, 52, 24, 7)); },
  lock: (c) => { fill(c, 'M18 44H82V92H18Z'); hoop(c, 50, 42, 21, 9, Math.PI, TAU); cut(c, () => { disc(c, 50, 64, 7); line(c, 'M50 66V80', 5); }); },
};

type Family = 'teal' | 'cream' | 'gold' | 'frost' | 'violet';
interface FamilyLook {
  /** Slot frame metal: shadow, body, light. */
  frame: readonly [Rgb, Rgb, Rgb];
  /** Two ray colours, the pit between them and the glow behind the glyph. */
  rayA: Rgb;
  rayB: Rgb;
  pit: Rgb;
  glow: Rgb;
  top: Rgb;
  bottom: Rgb;
}
const FAMILIES: Readonly<Record<Family, FamilyLook>> = {
  teal: { frame: [[52, 78, 80], [112, 145, 145], [178, 212, 208]], rayA: [14, 92, 88], rayB: [118, 132, 40], pit: [4, 24, 28], glow: [120, 236, 206], top: [255, 255, 246], bottom: [176, 224, 204] },
  cream: { frame: [[86, 74, 62], [160, 148, 128], [222, 208, 180]], rayA: [74, 62, 128], rayB: [40, 34, 74], pit: [16, 12, 32], glow: [186, 178, 255], top: [255, 255, 255], bottom: [196, 194, 238] },
  gold: { frame: [[92, 66, 32], [164, 132, 72], [230, 194, 116]], rayA: [176, 96, 20], rayB: [58, 38, 70], pit: [26, 14, 10], glow: [255, 206, 112], top: [255, 252, 232], bottom: [246, 204, 136] },
  frost: { frame: [[58, 76, 84], [126, 150, 160], [196, 220, 226]], rayA: [44, 104, 122], rayB: [18, 48, 66], pit: [5, 16, 24], glow: [150, 226, 255], top: [255, 255, 255], bottom: [168, 214, 230] },
  violet: { frame: [[72, 60, 78], [146, 128, 156], [208, 190, 214]], rayA: [92, 42, 128], rayB: [30, 40, 88], pit: [14, 7, 24], glow: [208, 148, 255], top: [255, 250, 255], bottom: [212, 178, 236] },
};
const SKILL_FAMILY: Readonly<Record<string, Family>> = {
  penance: 'cream', cindercleave: 'gold', gallowschains: 'violet', reliquaryward: 'teal', requiem: 'gold', changeofvow: 'cream',
  rimeshards: 'frost', hollowstar: 'teal', wintersgrasp: 'frost', shroudoffrost: 'cream', starlesswinter: 'violet', umbralveil: 'violet',
};
/** Tint of round affix and status discs. */
const DISC_TINT: Readonly<Record<string, Rgb>> = {
  frostbound: [84, 156, 184], volatile: [204, 98, 24], bloodfed: [168, 24, 34], gravewalled: [122, 116, 104], frenzied: [190, 150, 44], warded: [132, 110, 190],
  blighted: [98, 138, 42], stormcalled: [92, 118, 214], chilled: [84, 156, 184], burning: [206, 92, 24], bleed: [168, 24, 34], vulnerable: [168, 82, 164],
  stun: [196, 164, 70], pulled: [110, 86, 160], poisoned: [98, 138, 42], staggered: [70, 140, 146],
};
/** The rules of the standing bells stand in their own light on black, as they do in the world. */
const BELL_TINT: Readonly<Record<string, Rgb>> = Object.fromEntries(BELL_WORDS.map((w, rule) => [w.icon, BELL_RGB[rule]!]));
/** Wax gold, light and shade: the one mark on the map that is neither cream like the places nor red or yellow like the enemies. */
const WAX: readonly [Rgb, Rgb] = [[255, 226, 158], [226, 158, 66]];
/** Names used by the sim and by other modules. */
const ALIAS: Readonly<Record<string, string>> = {
  frozen: 'frostbound', explosive: 'volatile', vampiric: 'bloodfed', hasted: 'frenzied', shielded: 'warded', plagued: 'blighted', stormcaller: 'stormcalled',
  chill: 'chilled', burn: 'burning', poison: 'poisoned', staggered: 'stun', bag: 'satchel', health: 'globe', material: 'ash', item: 'sigil', objective: 'quest', armour: 'armor',
  // Reactions and legendary powers borrow the glyph of what they do.
  shatter: 'frostbound', thermal: 'burning', hemorrhage: 'bleed', detonate: 'volatile',
  cinderwake: 'burning', bloodcandle: 'bloodfed', hollowcrown: 'boss', lastrites: 'aegis', brokenvow: 'vulnerable', pilgrimstride: 'haste', thorns: 'armor', tollingblow: 'boss', shackledsaint: 'pulled', graveecho: 'volatile', winterheart: 'frostbound', lastmeasure: 'measured',
};
/** Accepts 'cindercleave', 'skill.cindercleave', 'affix.Frostbound' ... */
export function iconName(id: string): string {
  const key = id.slice(id.lastIndexOf('.') + 1).toLowerCase();
  const name = ALIAS[key] ?? key;
  return name in GLYPHS ? name : 'quest';
}

/** Paints a glyph with dark edge, soft inner light and glow into the box x, y, size. */
export function paintGlyph(ctx: Ctx, id: string, x: number, y: number, size: number, top: Rgb, bottom: Rgb, glow: Rgb | null = null, edge = 3.2): void {
  const px = Math.max(24, Math.ceil(size));
  const k = px / 100;
  const pad = Math.ceil(px * 0.12);
  const full = px + pad * 2;
  const mask = makeCanvas(full, full, true);
  mask.translate(pad, pad);
  mask.scale(k, k);
  mask.fillStyle = mask.strokeStyle = '#fff';
  GLYPHS[iconName(id)]!(mask);
  const body = makeCanvas(full, full, true);
  body.drawImage(mask.canvas, 0, 0);
  body.globalCompositeOperation = 'source-atop';
  const g = body.createLinearGradient(full * 0.62, pad, full * 0.38, full - pad);
  g.addColorStop(0, css(top));
  g.addColorStop(1, css(bottom));
  body.fillStyle = g;
  body.fillRect(0, 0, full, full);
  // Lit edge upper right, shaded edge lower left: the difference between the mask and a shifted copy of it.
  const bevel = (dx: number, dy: number, color: string): void => {
    const e = makeCanvas(full, full, true);
    e.drawImage(mask.canvas, 0, 0);
    e.globalCompositeOperation = 'destination-out';
    e.drawImage(mask.canvas, dx * k, dy * k);
    e.globalCompositeOperation = 'source-in';
    e.fillStyle = color;
    e.fillRect(0, 0, full, full);
    body.drawImage(e.canvas, 0, 0);
  };
  bevel(1.8, -2, css([bottom[0] * 0.42, bottom[1] * 0.36, bottom[2] * 0.36], 0.75));
  bevel(-1.2, 1.4, 'rgba(255,255,255,0.8)');
  body.globalCompositeOperation = 'source-atop';
  for (let i = 0; i < 26; i++) {
    const u = noise2(i * 3.1, 7.7) * full;
    const v = noise2(i * 5.3, 1.9) * full;
    body.fillStyle = i % 2 ? 'rgba(40,24,20,0.07)' : 'rgba(255,255,255,0.09)';
    body.save();
    body.translate(u, v);
    body.rotate(noise2(i, 3.3) * 3);
    body.fillRect(-full * 0.16, -k * 2.2, full * 0.32, k * 4.4);
    body.restore();
  }
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / px, size / px);
  if (glow) {
    ctx.shadowColor = css(glow, 0.9);
    ctx.shadowBlur = px * 0.2;
    ctx.drawImage(body.canvas, -pad, -pad);
    ctx.shadowBlur = px * 0.07;
    ctx.drawImage(body.canvas, -pad, -pad);
    ctx.drawImage(body.canvas, -pad, -pad);
  }
  if (edge > 0) {
    const dark = makeCanvas(full, full, true);
    dark.drawImage(mask.canvas, 0, 0);
    dark.globalCompositeOperation = 'source-in';
    dark.fillStyle = 'rgba(10,7,10,0.9)';
    dark.fillRect(0, 0, full, full);
    ctx.shadowColor = 'transparent';
    for (let i = 0; i < 12; i++) ctx.drawImage(dark.canvas, -pad + Math.cos((i * TAU) / 12) * edge * k, -pad + Math.sin((i * TAU) / 12) * edge * k);
  }
  ctx.shadowColor = 'transparent';
  ctx.drawImage(body.canvas, -pad, -pad);
  ctx.restore();
}

/** Leaded-glass ground: uneven rays from the centre, dark lead lines, burnt corners. */
function paintGlass(ctx: Ctx, s: number, look: FamilyLook, seed: number): void {
  const c = s / 2;
  ctx.fillStyle = css(look.pit);
  ctx.fillRect(0, 0, s, s);
  const n = 14;
  const cy = c * 1.06;
  const edgeOf = (i: number): number => ((i % n) + noise2(seed + (i % n) * 2.7, 4.4) * 0.8) * (TAU / n) - Math.PI / 2;
  for (let i = 0; i < n; i++) {
    const a = edgeOf(i);
    const b = edgeOf(i + 1) + (i === n - 1 ? TAU : 0);
    const raw = i % 2 ? look.rayA : look.rayB;
    const grey = (raw[0] + raw[1] + raw[2]) / 3;
    const base: Rgb = [lerp(raw[0], grey, 0.16), lerp(raw[1], grey, 0.16), lerp(raw[2], grey, 0.16)];
    const lum = 0.45 + noise2(seed + i * 1.9, 9.2) * 0.8;
    const g = ctx.createRadialGradient(c, cy, s * 0.04, c, cy, s * 0.72);
    g.addColorStop(0, css([base[0] * 1.5 * lum + 40, base[1] * 1.5 * lum + 34, base[2] * 1.5 * lum + 26]));
    g.addColorStop(0.45, css([base[0] * lum, base[1] * lum, base[2] * lum]));
    g.addColorStop(1, css([base[0] * 0.28, base[1] * 0.28, base[2] * 0.3]));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(c, cy);
    ctx.lineTo(c + Math.cos(a) * s, cy + Math.sin(a) * s);
    ctx.lineTo(c + Math.cos(b) * s, cy + Math.sin(b) * s);
    ctx.fill();
    ctx.strokeStyle = css(look.pit, 0.95);
    ctx.lineWidth = s * 0.017;
    ctx.beginPath();
    ctx.moveTo(c, cy);
    ctx.lineTo(c + Math.cos(a) * s, cy + Math.sin(a) * s);
    ctx.stroke();
  }
  ctx.lineWidth = s * 0.012;
  ctx.beginPath();
  for (let i = 0; i <= n; i++) {
    const a = edgeOf(i) + (i === n ? TAU : 0);
    const r = s * (0.34 + noise2(seed + i * 3.3, 2.1) * 0.14);
    if (i === 0) ctx.moveTo(c + Math.cos(a) * r, cy + Math.sin(a) * r);
    else ctx.lineTo(c + Math.cos(a) * r, cy + Math.sin(a) * r);
  }
  ctx.stroke();
  const img = ctx.getImageData(0, 0, s, s);
  for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) {
    const at = (j * s + i) * 4;
    const m = 0.72 + 0.56 * fbm(i * 0.07 + seed, j * 0.07, 3);
    const e = Math.min(i, j, s - 1 - i, s - 1 - j) / s;
    const v = m * (0.45 + 0.55 * clamp01(e * 7));
    img.data[at]! *= v;
    img.data[at + 1]! *= v;
    img.data[at + 2]! *= v;
  }
  ctx.putImageData(img, 0, 0);
}

/** A glyph in its own light on a black disc. */
export function paintLit(ctx: Ctx, id: string, light: Rgb): void {
  const s = ctx.canvas.width, c = s / 2;
  const g = ctx.createRadialGradient(c, c, s * 0.05, c, c, c * 0.96);
  g.addColorStop(0, css([light[0] * 0.3, light[1] * 0.3, light[2] * 0.3]));
  g.addColorStop(1, '#08090b');
  ctx.fillStyle = '#08090b';
  disc(ctx, c, c, c * 0.98);
  ctx.fillStyle = g;
  disc(ctx, c, c, c * 0.9);
  paintGlyph(ctx, id, s * 0.13, s * 0.13, s * 0.74, [mixed(light[0]), mixed(light[1]), mixed(light[2])], light, null, 3);
}
const mixed = (v: number): number => lerp(v, 255, 0.45);

const canvases = new Map<string, HTMLCanvasElement>();
const urls = new Map<string, string>();

/** The finished icon as a square canvas: skills on leaded glass, affixes and statuses as discs, the rest as cream glyphs. */
export function iconCanvas(id: string): HTMLCanvasElement {
  const name = iconName(id);
  const have = canvases.get(name);
  if (have) return have;
  const ctx = makeCanvas(ICON, ICON, true);
  const family = SKILL_FAMILY[name];
  const tint = DISC_TINT[name];
  const light = BELL_TINT[name];
  if (family) {
    const look = FAMILIES[family];
    paintGlass(ctx, ICON, look, name.length * 7.3 + name.charCodeAt(0));
    const halo = ctx.createRadialGradient(ICON / 2, ICON * 0.53, 2, ICON / 2, ICON * 0.53, ICON * 0.52);
    halo.addColorStop(0, css(look.glow, 0.5));
    halo.addColorStop(1, css(look.glow, 0));
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, ICON, ICON);
    paintGlyph(ctx, name, ICON * 0.06, ICON * 0.06, ICON * 0.88, look.top, look.bottom, look.glow, 2);
  } else if (light) {
    paintLit(ctx, name, light);
  } else if (tint) {
    const c = ICON / 2;
    const g = ctx.createRadialGradient(c * 1.15, c * 0.75, 4, c, c, c * 0.96);
    g.addColorStop(0, css([tint[0] * 1.15, tint[1] * 1.15, tint[2] * 1.15]));
    g.addColorStop(0.7, css([tint[0] * 0.55, tint[1] * 0.55, tint[2] * 0.55]));
    g.addColorStop(1, css([tint[0] * 0.25, tint[1] * 0.25, tint[2] * 0.25]));
    ctx.fillStyle = '#07090a';
    disc(ctx, c, c, c * 0.98);
    ctx.fillStyle = g;
    disc(ctx, c, c, c * 0.88);
    paintGlyph(ctx, name, ICON * 0.2, ICON * 0.2, ICON * 0.6, [255, 246, 226], [230, 208, 176], null, 4);
  } else if (name === 'contract') {
    paintGlyph(ctx, name, ICON * 0.06, ICON * 0.06, ICON * 0.88, ...WAX, null, 4);
  } else {
    paintGlyph(ctx, name, ICON * 0.08, ICON * 0.08, ICON * 0.84, [234, 228, 204], [170, 160, 130], null, 3);
  }
  canvases.set(name, ctx.canvas);
  return ctx.canvas;
}

/**
 * Data URL of an icon, 128 px square. Known ids: every SkillDef.id, the lower-case names of BuffId, Affix (or its display
 * name), Status, EQUIP_SLOT_NAMES and StationKind, and evade, potion, satchel, map, gold, ash, sigil, globe, lock, elite, boss,
 * gate, contract, quest. A prefix up to the last dot is ignored; unknown ids give a plain lozenge.
 */
export function getIcon(id: string): string {
  const name = iconName(id);
  let url = urls.get(name);
  if (!url) urls.set(name, (url = iconCanvas(name).toDataURL()));
  return url;
}

/** Metal of the slot frame that belongs to a skill: shadow, body, light. */
export const frameTint = (skillId: string): readonly [Rgb, Rgb, Rgb] => FAMILIES[SKILL_FAMILY[skillId] ?? 'cream'].frame;
export const ICON_IDS: readonly string[] = Object.keys(GLYPHS);
