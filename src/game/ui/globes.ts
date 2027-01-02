import { TAU } from '../core/constants';
import { BuffId, ClassId } from '../core/ids';
import { clamp01, damp, smoothstep } from '../core/math';
import { css, fbm, HUD_LIGHT, makeCanvas, noise2, Relief, type Ctx, type Rgb } from './icons';
import type { Look } from './look';

/** Units: 1 % of the screen height. ref: hud.md globe-health-geom, globe-resource-geom. */
export const GLOBE = { glass: 12.3, canvas: 17, ring: 13.6 } as const;

// ---------------------------------------------------------------- liquid

/** Colour ramp of a liquid from its darkest to its brightest spot, and its surface line. */
interface Liquid {
  ramp: readonly Rgb[];
  line: Rgb;
  /** Fine grain drifting in the fluid, 0..1. */
  grain: number;
  swirl: number;
}
const LIQUIDS = {
  life: { ramp: [[8, 0, 1], [24, 1, 4], [66, 7, 13], [118, 17, 25], [158, 30, 39], [204, 62, 62]], line: [226, 116, 104], grain: 0.03, swirl: 0.12 },
  /** Lost life: olive while the band holds. */
  lost: { ramp: [[12, 10, 1], [30, 27, 3], [58, 54, 8], [86, 80, 14], [112, 104, 30], [146, 136, 62]], line: [122, 112, 88], grain: 0.16, swirl: 0.4 },
  /** Penitent: molten votive wax. */
  zeal: { ramp: [[22, 11, 4], [52, 29, 11], [98, 63, 29], [140, 99, 55], [180, 138, 92], [222, 186, 136]], line: [255, 232, 176], grain: 0.26, swirl: 0.34 },
  /** Rimebinder: meltwater full of frost needles. */
  sleet: { ramp: [[4, 13, 15], [12, 35, 39], [34, 72, 77], [72, 118, 122], [122, 166, 166], [198, 226, 222]], line: [232, 255, 250], grain: 0.28, swirl: 0.4 },
} satisfies Record<string, Liquid>;
type LiquidId = keyof typeof LIQUIDS;
export const RESOURCE_NAMES = { [ClassId.Penitent]: 'Zeal', [ClassId.Rimebinder]: 'Sleet' } as const;
const RESOURCE_LIQUID: readonly LiquidId[] = ['zeal', 'sleet'];

/** Side of the software-shaded fluid picture; it is scaled up to the glass. */
const N = 112;
const TILE = 256;

const palettes = new Map<LiquidId, Uint32Array>();
function palette(id: LiquidId): Uint32Array {
  let p = palettes.get(id);
  if (p) return p;
  p = new Uint32Array(256);
  const ramp = LIQUIDS[id].ramp;
  for (let i = 0; i < 256; i++) {
    const f = (i / 255) * (ramp.length - 1);
    const a = ramp[Math.floor(f)]!;
    const b = ramp[Math.min(ramp.length - 1, Math.floor(f) + 1)]!;
    const t = f % 1;
    p[i] = (255 << 24) | (Math.round(a[2] + (b[2] - a[2]) * t) << 16) | (Math.round(a[1] + (b[1] - a[1]) * t) << 8) | Math.round(a[0] + (b[0] - a[0]) * t);
  }
  palettes.set(id, p);
  return p;
}

/** Per pixel of the glass: where the fluid texture is seen through the sphere, and how much light arrives. */
interface Lens {
  count: number;
  at: Uint16Array;
  u: Int16Array;
  v: Int16Array;
  light: Float32Array;
  fluid: Uint8Array;
  grain: Uint8Array;
}
let shared: Lens | null = null;
function lens(): Lens {
  if (shared) return shared;
  const fluid = new Uint8Array(TILE * TILE);
  const grain = new Uint8Array(TILE * TILE);
  for (let j = 0; j < TILE; j++) for (let i = 0; i < TILE; i++) {
    // The lattice repeats every 64 units, so 4 texels per unit tile without a seam.
    const x = i / 8;
    const y = j / 8;
    fluid[j * TILE + i] = clamp01((tiled(x, y, 32) - 0.24) * 1.9) * 255;
    grain[j * TILE + i] = clamp01((noise2(i / 4, j / 4) * 0.45 + noise2(i / 2 + 11, j / 2 + 5) * 0.35 + noise2(i, j) * 0.2 - 0.2) * 1.6) * 255;
  }
  const at: number[] = [];
  const u: number[] = [];
  const v: number[] = [];
  const light: number[] = [];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = ((i + 0.5) / N) * 2 - 1;
    const y = ((j + 0.5) / N) * 2 - 1;
    const r2 = x * x + y * y;
    if (r2 > 1.02) continue;
    const z = Math.sqrt(Math.max(0, 1 - r2));
    at.push(j * N + i);
    u.push(Math.round(Math.atan2(x, z + 0.35) * 74 + 128));
    v.push(Math.round(Math.atan2(y, z + 0.35) * 74 + 128));
    const key = Math.max(0, x * 0.42 - y * 0.62 + z * 0.66);
    light.push((0.02 + 0.14 * z + 0.86 * Math.pow(key, 1.5)) * (0.35 + 0.65 * smoothstep(1.02, 0.72, Math.sqrt(r2))));
  }
  shared = { count: at.length, at: Uint16Array.from(at), u: Int16Array.from(u), v: Int16Array.from(v), light: Float32Array.from(light), fluid, grain };
  return shared;
}
/** Fractal noise that repeats after `period` units. */
function tiled(x: number, y: number, period: number): number {
  const fx = x / period;
  const fy = y / period;
  const s = (a: number, b: number): number => fbm(a, b, 4);
  const w = smoothstep(0, 1, fx);
  const q = smoothstep(0, 1, fy);
  return (s(x, y) * (1 - w) + s(x + 64 - period, y) * w) * (1 - q) + (s(x, y + 64 - period) * (1 - w) + s(x + 64 - period, y + 64 - period) * w) * q;
}

const RATE = 1 / 30;
/** Seconds the band of lost life stays, then drains. */
const BAND_HOLD = 0.6;
const BAND_DRAIN = 0.4;
export const LOW_LIFE = 0.35;

const CRACKS: readonly { buff: number; color: Rgb }[] = [
  { buff: BuffId.Chilled, color: [140, 196, 222] },
  { buff: BuffId.Burning, color: [240, 116, 40] },
  { buff: BuffId.Poisoned, color: [128, 172, 58] },
];

/** One glass sphere. The picture is redrawn at 30 Hz at most and at once when the level jumps. */
export class Globe {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: Ctx;
  private readonly fluid = makeCanvas(N, N);
  private readonly image = this.fluid.createImageData(N, N);
  private readonly pixels = new Uint32Array(this.image.data.buffer);
  private glass: HTMLCanvasElement | null = null;
  private readonly cracks: HTMLCanvasElement[] = [];
  private u = 7.2;
  private liquid: LiquidId;
  private level = 1;
  private band = 1;
  private bandT = 0;
  private barrier = 0;
  private crack = -1;
  private crackA = 0;
  private slosh = 0;
  private time = 0;
  private wait = 0;
  private fresh = true;
  /** Cost of the last picture in ms, for the budget check. */
  cost = 0;

  constructor(private readonly life: boolean, private readonly look: Look) {
    this.ctx = makeCanvas(1, 1);
    this.canvas = this.ctx.canvas;
    this.canvas.className = life ? 'hud-globe hud-globe-life' : 'hud-globe hud-globe-resource';
    this.liquid = life ? 'life' : 'zeal';
    lens();
  }

  setClass(classId: number): void {
    if (!this.life) this.liquid = RESOURCE_LIQUID[classId] ?? 'zeal';
  }

  resize(u: number): void {
    this.u = u;
    this.canvas.width = this.canvas.height = Math.ceil(GLOBE.canvas * u);
    this.glass = paintGlassShell(u);
    this.cracks.length = 0;
    if (this.life) for (const c of CRACKS) this.cracks.push(paintCracks(u, c.color));
    this.fresh = true;
  }

  /** `level` and `barrier` are shares of the maximum, `buffs` the hero's remaining buff seconds. `banded` = false: what he loses leaves no band behind, it is simply gone. */
  update(dt: number, level: number, barrier: number, buffs: Float32Array | null, banded = this.life): void {
    level = clamp01(level);
    this.time += dt;
    this.wait += dt;
    if (this.fresh) this.level = this.band = level;
    if (level < this.level - 0.001) {
      // Loss is instant; the old level stays behind as a band (life only).
      if (banded && this.level - level > 0.004) {
        this.bandT = 0;
        this.band = Math.max(this.band, this.level);
      }
      if (this.level - level > 0.02) {
        this.slosh = Math.min(1, this.slosh + (this.level - level) * 3);
        this.wait = RATE;
      }
      this.level = level;
    } else this.level = damp(this.level, level, 12, dt);
    this.bandT += dt;
    if (this.bandT > BAND_HOLD) {
      const left = Math.max(dt, BAND_HOLD + BAND_DRAIN - this.bandT + dt);
      this.band -= (this.band - this.level) * Math.min(1, dt / left);
    }
    this.band = banded ? Math.max(this.band, this.level) : this.level;
    this.slosh = damp(this.slosh, 0, 2.6, dt);
    this.barrier = barrier > this.barrier ? damp(this.barrier, barrier, 16, dt) : damp(this.barrier, barrier, 9, dt);
    let crack = -1;
    if (buffs) for (let i = 0; i < CRACKS.length; i++) if (buffs[CRACKS[i]!.buff]! > 0) crack = i;
    if (crack >= 0) this.crack = crack;
    this.crackA = damp(this.crackA, crack >= 0 ? 1 : 0, crack >= 0 ? 14 : 4, dt);
    if (this.wait < RATE && !this.fresh) return;
    this.wait = this.fresh ? 0 : this.wait % RATE;
    this.fresh = false;
    const t0 = performance.now();
    this.shade();
    this.compose();
    this.cost = performance.now() - t0;
  }

  /** 0..1 heartbeat while life is low. */
  private pulse(): number {
    if (!this.life || this.level >= LOW_LIFE || this.level <= 0) return 0;
    const f = this.time % 1;
    return this.look.steady(Math.max(Math.exp(-f * 7), f > 0.24 ? 0.7 * Math.exp(-(f - 0.24) * 7) : 0)) * (0.55 + 0.45 * (1 - this.level / LOW_LIFE));
  }

  private shade(): void {
    const L = shared!;
    const px = this.pixels;
    const id = LIQUIDS[this.liquid];
    const main = palette(this.liquid);
    const lost = palette('lost');
    const t = this.time;
    const speed = 1 + this.slosh * 3;
    // Three layers drift against each other; whole texels are enough at this texture scale.
    const ax = (t * 9 * speed) | 0;
    const ay = (t * 14) | 0;
    const bx = (-t * 17) | 0;
    const by = (t * 6 * speed) | 0;
    const gx = (t * 5) | 0;
    const gy = (-t * 8) | 0;
    const top = N * (1 - this.level);
    const bandTop = N * (1 - this.band);
    // The lower half of the glass lies in the dark; a nearly empty one must still show its rest.
    const gain = (1 + (1 - this.level) * 0.9) * (1 + this.pulse() * 0.6);
    const { at, u, v, light, fluid, grain } = L;
    const wob = this.slosh * 5;
    for (let i = 0; i < L.count; i++) {
      const p = at[i]!;
      const y = (p / N) | 0;
      const x = p - y * N;
      const surface = top + wob * Math.sin(x * 0.055 + t * 11);
      const inBand = y < surface;
      if (inBand && y < bandTop) {
        const g = 9 + light[i]! * 26;
        px[p] = (255 << 24) | ((g * 1.35) << 16) | ((g * 1.05) << 8) | (g * 0.7);
        continue;
      }
      const uu = u[i]!;
      const vv = v[i]!;
      const a = fluid[(((vv + ay) & 255) << 8) | ((uu + ax) & 255)]!;
      const b = fluid[(((vv + (a >> 2) + by) & 255) << 8) | ((uu + (a >> 3) + bx) & 255)]!;
      const g = grain[(((vv * 2 + gy + (b >> 3)) & 255) << 8) | ((uu * 2 + gx) & 255)]!;
      const kind = inBand ? LIQUIDS.lost : id;
      const f = (b / 255 - 0.45) * kind.swirl * 2 + (g / 255 - 0.42) * kind.grain * 1.7;
      const near = inBand ? 0 : Math.max(0, 1 - (y - surface) / 9) * 0.16;
      let c = (light[i]! * (1 + f) * gain + near * light[i]!) * 255;
      if (inBand) c *= 0.4 + 0.6 * clamp01((y - bandTop) / 16);
      px[p] = (inBand ? lost : main)[c < 0 ? 0 : c > 255 ? 255 : c | 0]!;
    }
    this.fluid.putImageData(this.image, 0, 0);
  }

  private compose(): void {
    const { ctx, u } = this;
    const size = this.canvas.width;
    const c = size / 2;
    const r = (GLOBE.glass / 2) * u;
    ctx.clearRect(0, 0, size, size);
    const beat = this.pulse();
    if (beat > 0.02) {
      const g = ctx.createRadialGradient(c, c, r * 0.95, c, c, c);
      const [near, far] = this.look.danger.halo;
      g.addColorStop(0, css(near, 0.75 * beat));
      g.addColorStop(1, css(far, 0));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, size, size);
    }
    ctx.save();
    ctx.beginPath();
    ctx.arc(c, c, r, 0, TAU);
    ctx.clip();
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.fluid.canvas, c - r, c - r, r * 2, r * 2);
    if (this.band - this.level > 0.012) this.surface(c, r, this.band, LIQUIDS.lost.line, 0.8);
    this.surface(c, r, this.level, LIQUIDS[this.liquid].line, 1);
    if (this.barrier > 0.01) this.ward(c, r);
    ctx.restore();
    if (this.crackA > 0.02 && this.crack >= 0) {
      ctx.globalAlpha = this.crackA * (0.78 + 0.22 * this.look.flashes * Math.sin(this.time * 5));
      ctx.drawImage(this.cracks[this.crack]!, 0, 0);
      ctx.globalAlpha = 1;
    }
    if (this.glass) ctx.drawImage(this.glass, 0, 0);
    if (this.life) this.brokenRing(c, beat);
  }

  /** Bright line where the liquid meets the glass, with a faint far edge behind it. */
  private surface(c: number, r: number, level: number, color: Rgb, strength: number): void {
    if (level <= 0.012 || level >= 0.985) return;
    const { ctx, u } = this;
    const y = c + r - level * r * 2;
    const half = Math.sqrt(Math.max(0, r * r - (y - c) * (y - c)));
    const g = ctx.createLinearGradient(c - half, 0, c + half, 0);
    g.addColorStop(0, css(color, 0.15 * strength));
    g.addColorStop(0.22, css(color, 0.75 * strength));
    g.addColorStop(0.62, css(color, strength));
    g.addColorStop(1, css(color, 0.2 * strength));
    ctx.fillStyle = g;
    ctx.fillRect(c - half, y - 0.14 * u, half * 2, 0.28 * u);
    ctx.globalAlpha = 0.28 * strength;
    ctx.fillRect(c - half, y + 0.14 * u, half * 2, 0.5 * u);
    ctx.globalAlpha = 0.16 * strength;
    ctx.beginPath();
    ctx.ellipse(c, y, half, half * 0.07, 0, Math.PI, TAU);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  /** Barrier: pale gold light gathers inside the limb of the glass and wanders round it. */
  private ward(c: number, r: number): void {
    const { ctx } = this;
    const a = 0.3 + 0.5 * Math.min(1, this.barrier);
    const g = ctx.createRadialGradient(c, c, r * 0.6, c, c, r);
    g.addColorStop(0, 'rgba(255,226,160,0)');
    g.addColorStop(0.55, `rgba(255,222,150,${0.22 * a})`);
    g.addColorStop(0.86, `rgba(255,234,184,${0.7 * a})`);
    g.addColorStop(1, `rgba(255,214,140,${0.35 * a})`);
    ctx.fillStyle = g;
    ctx.fillRect(c - r, c - r, r * 2, r * 2);
    const x = c + Math.cos(this.time * 0.9) * r * 0.82;
    const y = c + Math.sin(this.time * 0.9) * r * 0.82;
    const s = ctx.createRadialGradient(x, y, 0, x, y, r * 0.55);
    s.addColorStop(0, `rgba(255,246,214,${0.4 * a})`);
    s.addColorStop(1, 'rgba(255,240,200,0)');
    ctx.fillStyle = s;
    ctx.fillRect(c - r, c - r, r * 2, r * 2);
  }

  /** Thin broken ring around the life globe; barrier turns it to pale gold from the top. */
  private brokenRing(c: number, beat: number): void {
    const { ctx, u } = this;
    const r = (GLOBE.ring / 2) * u;
    const { ring, beat: [rest, add] } = this.look.danger;
    const alarm = css([rest[0] + add[0] * beat, rest[1] + add[1] * beat, rest[2] + add[2] * beat]);
    ctx.lineCap = 'butt';
    for (let i = 0; i < RING_SEGMENTS; i++) {
      const a = (i / RING_SEGMENTS) * TAU - Math.PI / 2;
      const gold = this.barrier > 0.01 && 1 - Math.abs(((i + 0.5) / RING_SEGMENTS) * 2 - 1) <= Math.min(1, this.barrier) * 1.02;
      ctx.strokeStyle = gold ? '#e9d6a0' : beat > 0.05 ? alarm : i % 3 ? ring[0] : ring[1];
      ctx.lineWidth = (gold ? 0.24 : 0.17) * u;
      const from = a + 0.01 + SEGMENT_GAP[i % SEGMENT_GAP.length]!;
      const to = a + TAU / RING_SEGMENTS - 0.01;
      ctx.beginPath();
      ctx.arc(c, c, r + 0.14 * u, from, to);
      ctx.moveTo(c + Math.cos(from + 0.02) * (r - 0.14 * u), c + Math.sin(from + 0.02) * (r - 0.14 * u));
      ctx.arc(c, c, r - 0.14 * u, from + 0.02, to + 0.03);
      ctx.stroke();
    }
  }
}
const RING_SEGMENTS = 22;
const SEGMENT_GAP = [0, 0.03, 0.01, 0.06, 0, 0.02, 0.04] as const;

/** Everything on top of the liquid: dark limb, sky glint, reflected arcs. */
function paintGlassShell(u: number): HTMLCanvasElement {
  const size = Math.ceil(GLOBE.canvas * u);
  const ctx = makeCanvas(size, size);
  const c = size / 2;
  const r = (GLOBE.glass / 2) * u;
  ctx.beginPath();
  ctx.arc(c, c, r + 0.5, 0, TAU);
  ctx.clip();
  const limb = ctx.createRadialGradient(c + r * 0.05, c - r * 0.05, r * 0.78, c, c, r);
  limb.addColorStop(0, 'rgba(4,2,3,0)');
  limb.addColorStop(0.6, 'rgba(4,2,3,0.22)');
  limb.addColorStop(0.92, 'rgba(3,3,5,0.72)');
  limb.addColorStop(1, 'rgba(12,16,18,0.9)');
  ctx.fillStyle = limb;
  ctx.fillRect(0, 0, size, size);
  // broad sheen of a window high on the right
  ctx.save();
  ctx.translate(c + r * 0.3, c - r * 0.5);
  ctx.rotate(0.62);
  ctx.scale(1, 0.56);
  const sheen = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 0.52);
  sheen.addColorStop(0, 'rgba(255,238,232,0.2)');
  sheen.addColorStop(1, 'rgba(255,238,232,0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(-r, -r, r * 2, r * 2);
  ctx.restore();
  // glint at 62 % / 22 % of the glass
  const gx = c + r * 0.24;
  const gy = c - r * 0.56;
  for (const [rad, a] of [[0.17, 0.4], [0.075, 0.95]] as const) {
    ctx.save();
    ctx.translate(gx, gy);
    ctx.rotate(0.5);
    ctx.scale(1.35, 0.85);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r * rad);
    g.addColorStop(0, `rgba(255,252,246,${a})`);
    g.addColorStop(0.4, `rgba(255,248,240,${a * 0.6})`);
    g.addColorStop(1, 'rgba(255,240,230,0)');
    ctx.fillStyle = g;
    ctx.fillRect(-r * rad, -r * rad, r * rad * 2, r * rad * 2);
    ctx.restore();
  }
  // cool light creeping round the lower left limb
  ctx.lineCap = 'round';
  for (let i = 0; i < 5; i++) {
    ctx.strokeStyle = `rgba(150,176,186,${0.05 + i * 0.012})`;
    ctx.lineWidth = (0.75 - i * 0.13) * u;
    ctx.beginPath();
    ctx.arc(c, c, r * 0.925, 2.2 - i * 0.02, 3.35 + i * 0.02);
    ctx.stroke();
  }
  return ctx.canvas;
}

/** Glowing web of cracks over the glass, one per kind of affliction. */
function paintCracks(u: number, color: Rgb): HTMLCanvasElement {
  const size = Math.ceil(GLOBE.canvas * u);
  const ctx = makeCanvas(size, size);
  const c = size / 2;
  const r = (GLOBE.glass / 2) * u;
  ctx.beginPath();
  ctx.arc(c, c, r, 0, TAU);
  ctx.clip();
  const path = new Path2D();
  let n = color[0];
  const rnd = (): number => noise2(++n * 1.37, 3.1);
  const grow = (x: number, y: number, a: number, len: number, depth: number): void => {
    path.moveTo(x, y);
    const steps = 3 + Math.round(rnd() * 2);
    for (let i = 0; i < steps; i++) {
      a += (rnd() - 0.5) * 1.1;
      x += (Math.cos(a) * len) / steps;
      y += (Math.sin(a) * len) / steps;
      path.lineTo(x, y);
      if (depth > 0 && rnd() > 0.42) {
        grow(x, y, a + (rnd() > 0.5 ? 0.95 : -0.95), len * 0.5, depth - 1);
        path.moveTo(x, y);
      }
    }
  };
  // They bite in from the rim and leave the middle of the glass readable.
  for (let i = 0; i < 13; i++) {
    const a = (i / 13) * TAU + rnd() * 0.4;
    grow(c + Math.cos(a) * r, c + Math.sin(a) * r, a + Math.PI + (rnd() - 0.5) * 0.7, r * (0.22 + rnd() * 0.42), 2);
  }
  const rime = ctx.createRadialGradient(c, c, r * 0.55, c, c, r);
  rime.addColorStop(0, css(color, 0));
  rime.addColorStop(0.75, css(color, 0.16));
  rime.addColorStop(1, css(color, 0.5));
  ctx.fillStyle = rime;
  ctx.fillRect(0, 0, size, size);
  ctx.lineCap = ctx.lineJoin = 'round';
  // dark lip of the broken glass, then the light that comes through
  ctx.strokeStyle = 'rgba(6,8,8,0.6)';
  ctx.lineWidth = 0.3 * u;
  ctx.stroke(path);
  ctx.shadowColor = css(color, 0.8);
  ctx.shadowBlur = 0.5 * u;
  ctx.strokeStyle = css([color[0] * 0.65 + 90, color[1] * 0.65 + 90, color[2] * 0.65 + 90], 0.85);
  ctx.lineWidth = 0.11 * u;
  ctx.stroke(path);
  return ctx.canvas;
}

// ---------------------------------------------------------------- iron and stone

/** Iron ring that holds the glass, with nail studs at 12, 3, 6 and 9 o'clock. */
export function paintGlobeRing(scale: number): HTMLCanvasElement {
  const S = 17;
  const c = S / 2;
  const r = new Relief(S, S, scale);
  r.ring(c, c, -0.2, 6.82, 6.82, 0.5, 'iron').ring(c, c, 0.04, 7.18, 7.18, 0.13, 'iron').ring(c, c, 0.02, 6.32, 6.32, 0.15, 'iron');
  for (let i = 0; i < 4; i++) {
    const a = (i * TAU) / 4;
    const x = Math.sin(a);
    const y = -Math.cos(a);
    r.nail(c + x * 7.05, c + y * 7.05, c + x * 8.2, c + y * 8.2, 0.55, 0.2);
    for (const s of [-1, 1]) r.ball(c + Math.sin(a + s * 0.13) * 7.1, c - Math.cos(a + s * 0.13) * 7.1, 0.1, 0.18, 0.18, 0.2, 0, 'iron');
  }
  return r.render(0.25, HUD_LIGHT);
}

/** The figures beside the globes are bare stone, greyer than the iron of the tray. ref: hud-ornaments, saturation below 0.2. */
const BARE = 0.46;

/** Left ornament, 8.6 x 7.6 units: a hooded ringer kneels over the bell that no longer rings. */
export function paintRinger(scale: number): HTMLCanvasElement {
  const r = new Relief(8.8, 7.6, scale);
  // rubble plinth
  r.plate([0, 7.6, 0, 6.5, 0.8, 6.25, 2.6, 6.42, 4.4, 6.3, 6.2, 6.5, 8.1, 6.3, 8.8, 6.6, 8.8, 7.6], -0.9, 1, 0.35);
  r.ball(0.7, 6.4, -0.4, 0.9, 0.55, 0.7, 0.2).ball(8.2, 6.5, -0.4, 0.8, 0.5, 0.7, -0.2);
  // cloak: a heavy cone from the shoulders to the ground, trailing behind the figure
  r.limb(3.2, 2.9, 0, 0.95, 2.5, 5.9, -0.1, 1.55).limb(2.6, 4.6, -0.2, 1.1, 0.9, 6.3, -0.2, 0.62, 'stone', 0.9);
  r.ball(3.0, 6.15, 0, 1.9, 0.75, 1.1, 0.05, 'stone', 0.5);
  // hunched back and shoulder cape
  r.ball(3.3, 2.75, 0.1, 1.2, 1.0, 1.05, -0.5, 'stone', 0.5);
  r.displace((x, y, z) => {
    if (z < -0.6 || x > 4.4) return 0;
    const a = Math.atan2(y - 0.6, x - 4.1) * 17 + Math.sin(y * 1.3 + x) * 0.6;
    const ridge = Math.abs((a / Math.PI) % 1);
    return (Math.pow(1 - Math.abs(ridge * 2 - 1), 1.4) - 0.4) * 0.5 * Math.min(1, Math.max(0, (y - 2.3) / 1.6));
  });
  // thigh and knee come out of the cloak
  r.limb(3.5, 5.75, 0.45, 0.78, 5.0, 5.85, 0.6, 0.55, 'stone', 0.2).ball(5.1, 5.9, 0.65, 0.56, 0.55, 0.5, 0, 'stone', 0.2);
  r.displace((x, y, z) => (x > 3.8 && x < 5.4 && y > 5.2 && y < 6.5 && z > 0.6 ? Math.sin(x * 7 + y * 5) * 0.05 : 0));
  // far arm to the yoke, near arm resting on the bell
  r.limb(4.2, 2.9, -0.2, 0.36, 6.35, 3.0, -0.1, 0.26).ball(6.55, 2.95, 0.1, 0.32, 0.27, 0.3);
  // bell on its lip
  r.turned(6.75, 3.35, 6.55, 0, (t) => (t < 0.08 ? 0.35 + t * 5 : 0.72 + 0.3 * t + 0.55 * t * t * t * t + (t > 0.93 ? 0.07 : 0)), 'iron');
  r.displace((x, y) => (x > 5.2 && y > 3.3 && y < 6.5 ? (Math.abs(y - 4.1) < 0.09 || Math.abs(y - 5.75) < 0.1 || Math.abs(y - 5.48) < 0.05 ? 0.1 : 0) : 0));
  r.displace((x, y) => (Math.abs(x - 6.95 - Math.sin(y * 5) * 0.13) < 0.05 + (y - 4.4) * 0.03 && y > 4.4 && y < 6.6 ? -0.5 : 0));
  r.ring(6.75, 3.12, 0, 0.36, 0.34, 0.13, 'iron');
  // sleeve hangs open from the forearm
  r.limb(3.55, 3.3, 0.95, 0.5, 4.9, 4.45, 1.0, 0.42, 'stone', 0.2).limb(4.9, 4.45, 1.0, 0.42, 5.75, 4.35, 1.1, 0.34, 'stone', 0.1);
  r.limb(4.75, 4.6, 0.9, 0.38, 5.2, 5.35, 0.8, 0.12, 'stone', 0.25).limb(5.7, 4.36, 1.15, 0.2, 6.05, 4.4, 1.2, 0.17);
  for (let i = 0; i < 4; i++) r.limb(6.02, 4.3 + i * 0.12, 1.22, 0.085, 6.48 - i * 0.04, 4.3 + i * 0.16, 1.26, 0.055);
  // hood with a long tail, bent over the bell
  r.ball(4.6, 1.75, 0.45, 0.88, 1.0, 0.95, 0.5, 'stone', 0.2).limb(4.25, 1.1, 0.4, 0.6, 2.7, 0.62, 0.1, 0.12, 'stone', 0.35);
  r.limb(3.7, 2.45, 0.7, 0.5, 4.75, 2.85, 0.75, 0.4, 'stone', 0.3);
  r.displace((x, y, z) => (z > 0.2 && y < 2.9 && x > 2.6 && x < 4.75 ? Math.sin((y - x * 0.55) * 9 + x) * 0.07 : 0));
  r.displace((x, y) => (((x - 5.12) / 0.55) ** 2 + ((y - 1.95) / 0.8) ** 2 < 1 ? 0.14 : 0));
  r.hollow(5.14, 1.97, 0.4, 0.64, 0.9, -0.3);
  // rope of chain from the yoke over the shoulder
  r.chain(6.45, 2.85, 3.1, 2.75, 0.75, 1.45, 0.42);
  // candle stubs on the plinth
  r.turned(8.15, 5.45, 6.35, 0.5, (t) => 0.17 + 0.05 * Math.sin(t * 9), 'stone').turned(8.5, 5.8, 6.4, 0.4, (t) => 0.14 + 0.05 * t, 'stone');
  return r.render(0.6, HUD_LIGHT, BARE);
}

/** Right ornament, 8.6 x 7.6 units: the gate-hound lies chained in front of a broken post. */
export function paintHound(scale: number): HTMLCanvasElement {
  const r = new Relief(8.8, 7.6, scale);
  r.plate([0, 7.6, 0, 6.6, 1.1, 6.4, 3, 6.6, 5, 6.45, 6.8, 6.55, 8, 6.3, 8.8, 6.5, 8.8, 7.6], -0.9, 1, 0.35);
  r.ball(8.2, 6.5, -0.4, 0.8, 0.5, 0.7, -0.2).ball(0.4, 6.7, -0.4, 0.7, 0.35, 0.6);
  // broken gate post with its iron band and ring
  r.plate([6.5, 6.6, 6.35, 1.5, 6.6, 0.9, 6.95, 1.2, 7.25, 0.35, 7.7, 0.15, 7.95, 0.8, 8.25, 0.95, 8.4, 6.6], -1.3, 1.1, 0.45, 'stone');
  r.displace((x, y, z) => (z < 0.1 && x > 6.3 && y < 5 && Math.abs(x - 7.2 - Math.sin(y * 2.3) * 0.14) < 0.05 ? -0.35 : 0));
  r.limb(6.35, 2.55, -0.45, 0.17, 8.4, 2.45, -0.45, 0.17, 'iron').ring(7.1, 3.0, -0.1, 0.34, 0.38, 0.1, 'iron');
  // far foreleg
  r.limb(3.4, 5.6, -0.3, 0.45, 1.4, 6.35, -0.3, 0.26).ball(1.05, 6.4, -0.25, 0.48, 0.24, 0.3);
  // starved trunk: chest, ribs, hollow flank, haunch
  r.ball(4.6, 5.05, -0.1, 2.0, 1.15, 1.1, 0.1, 'stone', 0.4).ball(3.25, 4.85, 0.1, 1.2, 1.45, 1.15, 0.25, 'stone', 0.5);
  r.displace((x, y, z) => (z > 0 ? Math.max(0, Math.sin((x + (y - 4.6) * 0.4) * 8.4)) * 0.26 * smoothstep(3.9, 4.3, x) * smoothstep(5.7, 5.2, x) * smoothstep(4.1, 4.6, y) * smoothstep(6.1, 5.6, y) : 0));
  r.ball(6.45, 5.1, 0.25, 1.25, 1.45, 1.1, 0.35, 'stone', 0.35);
  // near hind leg folded, foot under the belly
  r.limb(6.4, 5.4, 0.85, 0.75, 5.2, 6.25, 1.0, 0.42, 'stone', 0.35).limb(5.2, 6.35, 1.0, 0.34, 6.5, 6.7, 0.9, 0.24, 'stone', 0.15).limb(6.3, 6.75, 0.9, 0.22, 4.6, 6.85, 1.0, 0.2, 'stone', 0.1);
  // near foreleg stretched along the ground
  r.limb(3.25, 5.4, 0.8, 0.52, 3.0, 6.3, 0.9, 0.36, 'stone', 0.25).limb(3.0, 6.4, 0.95, 0.32, 1.7, 6.7, 1.0, 0.25, 'stone', 0.12).ball(1.4, 6.72, 1.0, 0.5, 0.25, 0.32, 0, 'stone', 0.1);
  for (let i = 0; i < 3; i++) r.limb(1.22 - i * 0.02, 6.6 + i * 0.13, 1.25, 0.09, 0.82, 6.68 + i * 0.13, 1.15, 0.04);
  // neck sunk between the shoulders, blunt skull, heavy jaw
  r.limb(3.3, 4.0, 0.45, 1.05, 2.45, 3.35, 0.7, 0.82, 'stone', 0.4);
  r.ball(2.1, 3.05, 0.85, 0.92, 0.76, 0.75, 0.2, 'stone', 0.25);
  r.limb(1.6, 3.2, 1.15, 0.5, 0.72, 3.5, 1.2, 0.38, 'stone', 0.15).ball(0.42, 3.38, 1.35, 0.2, 0.16, 0.22);
  r.limb(1.9, 3.85, 0.8, 0.36, 0.95, 4.25, 0.9, 0.24, 'stone', 0.15);
  r.hollow(1.25, 3.93, 0.62, 0.13, 0.9, -0.36);
  for (let i = 0; i < 4; i++) r.limb(0.72 + i * 0.26, 3.85 - i * 0.03, 1.5, 0.07, 0.75 + i * 0.26, 4.1 - i * 0.06, 1.5, 0.02);
  // brow, sunken eye, wrinkled muzzle
  r.limb(1.45, 2.72, 1.4, 0.17, 2.15, 2.5, 1.45, 0.14, 'stone', 0.1).hollow(1.62, 2.92, 0.24, 0.13, 0.4, -0.3);
  r.displace((x, y, z) => (z > 1.2 && x > 0.8 && x < 1.5 && y < 3.6 ? Math.sin((x + y * 0.4) * 22) * 0.04 : 0));
  // cropped ears laid flat, one of them torn
  r.limb(2.55, 2.55, 1.2, 0.3, 3.3, 2.2, 0.8, 0.07, 'stone', 0.1).limb(2.2, 2.35, 0.9, 0.26, 2.75, 1.85, 0.6, 0.1, 'stone', 0.1);
  // bristles from the neck to the haunch
  for (let i = 0; i < 9; i++) {
    const t = i / 8;
    const x = 3.0 + t * 3.0;
    const y = 2.95 + Math.sin(t * 2.4) * 0.75 + t * 0.35;
    r.limb(x, y + 0.25, 0.4, 0.2, x + 0.34, y - 0.3 + t * 0.2, 0.3, 0.03, 'stone', 0.12);
  }
  // collar with nails, chain back to the post
  r.limb(2.35, 4.35, 1.35, 0.2, 3.45, 3.05, 1.2, 0.2, 'iron');
  for (let i = 0; i < 4; i++) r.nail(2.5 + i * 0.26, 4.2 - i * 0.31, 2.2 + i * 0.26, 3.98 - i * 0.31, 0.17, 1.5);
  r.chain(2.7, 4.4, 4.9, 5.0, 0.42, 1.55, 0.52).chain(4.9, 5.0, 7.1, 3.35, 0.4, 1.5, 0.52);
  return r.render(0.55, HUD_LIGHT, BARE);
}
