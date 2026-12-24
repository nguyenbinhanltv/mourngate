import { useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { ClassId } from '../../core/ids';
import { TAU } from '../../core/constants';
import { makeCanvas, noise2, Relief, type Ctx, type MaterialId } from '../icons';

/*
 * Item pictures and paper-doll effigies, sculpted once with the HUD's relief renderer and cached as canvases.
 * Items live on a 10 x 15 unit grid (the inventory cell), effigies on 20 x 39.
 */
const W = 10;
const H = 15;
/** Pixels per unit. The picture is shown at 5 to 13 vh, so this stays sharp up to 1440p. */
const ITEM_SCALE = 13;
const FIGURE_SCALE = 18;

interface Layer {
  sculpt: (r: Relief) => void;
  /** Multiplies the lit result: the shared iron is almost black, item pictures need to read at 36 px. */
  bright?: number;
  /** Hue taken over while the light stays. */
  tint?: string;
  tintAmount?: number;
  chips?: number;
}
type Finish = (g: Ctx, k: number) => void;
interface Picture { layers: readonly Layer[]; finish?: Finish }

/** Yields after every layer so that the warm-up can spread one picture over several idle slices. */
function* paint(p: Picture, w: number, h: number, scale: number): Generator<undefined, HTMLCanvasElement> {
  const out = makeCanvas(w * scale, h * scale);
  for (const l of p.layers) {
    const r = new Relief(w, h, scale);
    l.sculpt(r);
    const lit = r.render(l.chips ?? 0.25);
    const g = makeCanvas(lit.width, lit.height);
    g.filter = `brightness(${l.bright ?? 1.7}) contrast(1.2)`;
    g.drawImage(lit, 0, 0);
    g.filter = 'none';
    if (l.tint) {
      g.globalCompositeOperation = 'color';
      g.globalAlpha = l.tintAmount ?? 0.8;
      g.fillStyle = l.tint;
      g.fillRect(0, 0, lit.width, lit.height);
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'destination-in';
      g.drawImage(lit, 0, 0);
    }
    out.shadowColor = 'rgba(0,0,0,.85)';
    out.shadowBlur = scale * 0.5;
    out.shadowOffsetY = scale * 0.16;
    out.drawImage(g.canvas, 0, 0);
    out.shadowColor = 'transparent';
    yield;
  }
  p.finish?.(out, scale);
  return out.canvas;
}

const glow = (x: number, y: number, r: number, inner: string, outer: string): Finish => (g, k) => {
  g.globalCompositeOperation = 'lighter';
  const f = g.createRadialGradient(x * k, y * k, 0, x * k, y * k, r * k);
  f.addColorStop(0, inner);
  f.addColorStop(1, outer);
  g.fillStyle = f;
  g.fillRect((x - r) * k, (y - r) * k, r * 2 * k, r * 2 * k);
  g.globalCompositeOperation = 'source-over';
};
/** Tomb light: one lamp above, the lower half sinks into the dark. */
const chiaroscuro = (lamp: string): Finish => (g, k) => {
  g.globalCompositeOperation = 'source-atop';
  const down = g.createLinearGradient(0, 8 * k, 0, 39 * k);
  down.addColorStop(0, 'rgba(4,5,6,0)');
  down.addColorStop(0.55, 'rgba(4,5,6,.34)');
  down.addColorStop(1, 'rgba(4,5,6,.74)');
  g.fillStyle = down;
  g.fillRect(0, 0, 20 * k, 39 * k);
  const side = g.createLinearGradient(3 * k, 0, 17 * k, 0);
  side.addColorStop(0, 'rgba(4,5,6,.62)');
  side.addColorStop(0.36, 'rgba(4,5,6,0)');
  side.addColorStop(0.72, 'rgba(4,5,6,0)');
  side.addColorStop(1, 'rgba(4,5,6,.4)');
  g.fillStyle = side;
  g.fillRect(0, 0, 20 * k, 39 * k);
  g.globalCompositeOperation = 'source-over';
  glow(11, 9, 9, lamp, 'rgba(0,0,0,0)')(g, k);
};
const both = (...f: Finish[]): Finish => (g, k) => f.forEach((q) => q(g, k));

/** Weapon axis: u runs across, v along the weapon with the head at negative v. */
class Tilt {
  private readonly c: number;
  private readonly s: number;
  constructor(private readonly r: Relief, deg: number, private readonly ox = W / 2, private readonly oy = H / 2) {
    this.c = Math.cos((deg * Math.PI) / 180);
    this.s = Math.sin((deg * Math.PI) / 180);
  }
  x(u: number, v: number): number { return this.ox + u * this.c - v * this.s; }
  y(u: number, v: number): number { return this.oy + u * this.s + v * this.c; }
  plate(pts: readonly number[], z: number, thick: number, bevel: number, mat: MaterialId = 'iron'): this {
    const out: number[] = [];
    for (let i = 0; i < pts.length; i += 2) out.push(this.x(pts[i]!, pts[i + 1]!), this.y(pts[i]!, pts[i + 1]!));
    this.r.plate(out, z, thick, bevel, mat);
    return this;
  }
  limb(u0: number, v0: number, r0: number, u1: number, v1: number, r1: number, z = 0, mat: MaterialId = 'iron'): this {
    this.r.limb(this.x(u0, v0), this.y(u0, v0), z, r0, this.x(u1, v1), this.y(u1, v1), z, r1, mat);
    return this;
  }
  ball(u: number, v: number, z: number, ru: number, mat: MaterialId = 'iron', rv = ru): this {
    this.r.ball(this.x(u, v), this.y(u, v), z, ru, rv, ru, Math.atan2(this.s, this.c), mat);
    return this;
  }
  /** Leather or cord wound round a grip. */
  wrap(v0: number, v1: number, radius: number, mat: MaterialId = 'iron'): this {
    const n = Math.round((v1 - v0) / (radius * 0.85));
    for (let i = 0; i < n; i++) {
      const v = v0 + ((v1 - v0) * (i + 0.5)) / n;
      this.limb(-radius * 0.8, v + radius * 0.35, radius * 0.5, radius * 0.8, v - radius * 0.35, radius * 0.5, radius * 0.4, mat);
    }
    return this;
  }
}
const STEEL = { bright: 2.2, tint: '#9b968a', tintAmount: 0.6 };
const LEATHER = { bright: 2.1, tint: '#6a3d24', tintAmount: 0.85 };
const ICE = { bright: 2.6, tint: '#86b9c9', tintAmount: 0.8 };
const BONE = { bright: 1.15, tint: '#b9a67e', tintAmount: 0.3 };
const BRASS = { bright: 1.45, tint: '#a37d3c', tintAmount: 0.25 };

const bellShape = (r: number) => (t: number): number => (t < 0.12 ? r * 0.42 * Math.sqrt(t / 0.12) : r * (0.42 + 0.2 * Math.min(1, (t - 0.12) * 3) + 0.38 * Math.max(0, (t - 0.55) / 0.45) ** 2.2));

/** Rows of small rings pressed into whatever is there. */
const mail = (r: Relief, size = 0.42): Relief => r.displace((x, y) => {
  const row = Math.floor(y / (size * 0.8));
  const u = ((x / size + (row & 1) * 0.5) % 1) - 0.5;
  const v = ((y / (size * 0.8)) % 1) - 0.5;
  return 0.13 * Math.cos(Math.min(1, Math.hypot(u, v) * 2) * Math.PI);
});
const folds = (r: Relief, freq: number, amp: number, lean = 0): Relief => r.displace((x, y) => amp * Math.sin((x + y * lean) * freq + 2.2 * noise2(x * 0.5, y * 0.25)));

/** Necklace chain from both top corners to the pendant. */
const necklace = (y: number, spread = 3.6): Layer => ({
  ...BRASS, sculpt: (r) => { r.chain(5 - spread, 0.4, 4.7, y, 0.35, 0, 0.74, 'bronze').chain(5 + spread, 0.4, 5.3, y, 0.35, 0, 0.74, 'bronze'); r.ring(5, y + 0.25, 0.1, 0.55, 0.55, 0.16, 'bronze'); },
});
const band = (r: Relief, thick: number, mat: MaterialId): Relief => r.ring(5, 8.6, 0, 3.05, 2.35, thick, mat).ring(5, 8.35, 0.12, 3.05, 2.35, thick * 0.8, mat);

const ITEMS: Readonly<Record<string, Picture>> = {
  greatsword: {
    layers: [
      { ...STEEL, sculpt: (r) => { const t = new Tilt(r, 24); t.plate([-0.72, 2.9, -0.62, -5.9, 0, -7.6, 0.62, -5.9, 0.72, 2.9], 0, 0.7, 0.72); t.plate([-0.16, 2.6, -0.12, -4.6, 0.12, -4.6, 0.16, 2.6], 0.62, 0.05, 0.1, 'voidness'); } },
      { ...LEATHER, sculpt: (r) => void new Tilt(r, 24).wrap(3.4, 6.4, 0.42) },
      { ...BRASS, sculpt: (r) => { const t = new Tilt(r, 24); t.plate([-2.3, 2.3, -1.7, 2.75, 1.7, 2.75, 2.3, 2.3, 2.5, 3.1, 1.5, 3.45, -1.5, 3.45, -2.5, 3.1], 0.3, 0.55, 0.4, 'bronze'); t.ball(0, 6.75, 0.2, 0.68, 'bronze'); t.ball(0, 3.05, 0.6, 0.42, 'blood'); } },
    ],
  },
  falchion: {
    layers: [
      { ...STEEL, sculpt: (r) => void new Tilt(r, 30).plate([-0.5, 3, -0.55, -1, -0.9, -4, -1.1, -6, 0.2, -7.3, 1.35, -6.6, 1.55, -4.4, 1.1, -1.4, 0.65, 1, 0.6, 3], 0, 0.6, 0.75) },
      { ...LEATHER, sculpt: (r) => void new Tilt(r, 30).wrap(3.5, 6.3, 0.42) },
      { ...STEEL, bright: 1.9, sculpt: (r) => { const t = new Tilt(r, 30); t.plate([-1.5, 2.7, 1.5, 2.9, 1.9, 4.3, 1.3, 3.5, -1.5, 3.4], 0.3, 0.5, 0.3); t.ball(0, 6.6, 0.2, 0.62); r.ring(t.x(0, 7.3), t.y(0, 7.3), 0, 0.5, 0.5, 0.15, 'iron'); } },
    ],
  },
  warhammer: {
    layers: [
      { ...LEATHER, bright: 1.7, sculpt: (r) => { const t = new Tilt(r, 14); t.limb(0, -1.5, 0.36, 0, 7, 0.36, 0, 'iron'); t.wrap(3, 6.4, 0.44); } },
      { ...STEEL, bright: 2, sculpt: (r) => { const t = new Tilt(r, 14); t.plate([-3.2, -5.9, -2.6, -6.3, 2.6, -6.3, 3.2, -5.9, 3.2, -2.5, 2.6, -2.1, -2.6, -2.1, -3.2, -2.5], 0, 1.1, 0.7); t.plate([-0.8, -6.7, 0.8, -6.7, 0.9, -1.7, -0.9, -1.7], 0.75, 0.6, 0.4); t.limb(0, -6.6, 0.4, 0, -7.4, 0.05); t.ball(0, 7, 0, 0.55); } },
      { ...BRASS, sculpt: (r) => { const t = new Tilt(r, 14); r.turned(t.x(0, -4.2), t.y(0, -4.2) - 1.1, t.y(0, -4.2) + 1.05, 0.9, bellShape(1.05), 'bronze'); t.plate([-2.4, -6.35, -2, -6.35, -2, -2.05, -2.4, -2.05], 0.95, 0.3, 0.15, 'bronze'); t.plate([2, -6.35, 2.4, -6.35, 2.4, -2.05, 2, -2.05], 0.95, 0.3, 0.15, 'bronze'); } },
    ],
  },
  mace_nail: {
    layers: [
      { ...LEATHER, bright: 1.8, sculpt: (r) => { const t = new Tilt(r, 26); t.limb(0, -2, 0.36, 0, 6.6, 0.4, 0, 'iron'); t.wrap(3, 6, 0.46); } },
      { ...STEEL, bright: 2.1, sculpt: (r) => {
        const t = new Tilt(r, 26);
        const cx = t.x(0, -4);
        const cy = t.y(0, -4);
        for (let i = 0; i < 11; i++) { const a = (i / 11) * TAU + 0.2; r.nail(cx + Math.cos(a) * 1.5, cy + Math.sin(a) * 1.5, cx + Math.cos(a) * 3.1, cy + Math.sin(a) * 3.1, 0.62, -0.2); }
        r.ball(cx, cy, 0, 1.75, 1.75, 1.75, 0, 'iron');
        for (const [dx, dy] of [[-0.6, -0.6], [0.7, -0.3], [0, 0.7], [-0.9, 0.5], [0.5, -1.1]] as const) r.ball(cx + dx, cy + dy, 1.4, 0.3, 0.3, 0.35, 0, 'iron');
        t.ball(0, 6.8, 0, 0.6);
      } },
    ],
  },
  flail_censer: {
    layers: [
      { ...LEATHER, bright: 1.8, sculpt: (r) => { r.limb(1.7, 13.9, 0, 0.42, 3.9, 6, 0, 0.36, 'iron'); for (let i = 0; i < 7; i++) { const u = i / 7; r.limb(1.5 + u * 1.1, 13.4 - u * 3.9, 0.2, 0.2, 2.35 + u * 1.1, 13.2 - u * 3.9, 0.2, 0.2, 'iron'); } } },
      { ...STEEL, bright: 2, sculpt: (r) => { r.ball(3.95, 5.8, 0, 0.6, 0.6, 0.6, 0, 'iron').ball(1.65, 14, 0, 0.55, 0.55, 0.55, 0, 'iron'); r.chain(3.9, 5.2, 5.4, 2.6, 0, 0.1, 0.95).chain(5.4, 2.6, 6.9, 5.4, 0, 0.1, 0.95); r.limb(6.9, 5.4, 0, 0.13, 5.6, 7.8, 0, 0.11).limb(6.9, 5.4, 0, 0.13, 8.2, 7.8, 0, 0.11); } },
      { ...BRASS, sculpt: (r) => {
        r.turned(6.9, 7, 11.9, 0, (t) => 1.9 * Math.sin(Math.min(1, t * 1.02) * Math.PI) ** 0.6, 'bronze');
        r.ring(6.9, 9.3, 0.9, 1.92, 0.5, 0.2, 'bronze');
        for (const [x, y] of [[6.1, 8.3], [6.9, 8], [7.7, 8.3], [6, 10.4], [6.9, 10.8], [7.8, 10.4]] as const) r.hollow(x, y, 0.3, 0.42, 0.7);
        r.limb(6.9, 11.8, 0, 0.35, 6.9, 13, 0, 0.05, 'bronze');
      } },
    ],
    finish: both(glow(6.9, 9.4, 2.2, 'rgba(255,120,40,.62)', 'rgba(160,30,0,0)'), glow(6.9, 8.1, 0.5, 'rgba(255,200,120,.8)', 'rgba(255,90,0,0)'), glow(6.9, 10.7, 0.6, 'rgba(255,190,100,.9)', 'rgba(255,90,0,0)')),
  },
  staff_rime: {
    layers: [
      { ...BONE, sculpt: (r) => { const t = new Tilt(r, 20); t.limb(0.1, -3.4, 0.3, -0.1, 1, 0.36, 0, 'wax').limb(-0.1, 1, 0.36, 0.1, 7.2, 0.26, 0, 'wax'); for (const v of [-1.6, 1, 3.8]) t.ball(0, v, 0, 0.46, 'wax', 0.3); } },
      { ...ICE, sculpt: (r) => { const t = new Tilt(r, 20); t.plate([-0.95, -4, 0, -7.7, 0.95, -4, 0.35, -2.4, -0.35, -2.4], 0.3, 1, 0.9); t.plate([0.5, -3.2, 2.4, -6.2, 1.7, -3.2, 0.7, -2.4], 0.1, 0.7, 0.6); t.plate([-0.5, -3.2, -2.2, -5.4, -1.6, -2.9, -0.7, -2.3], 0.1, 0.7, 0.6); t.plate([0.3, -2.8, 1.5, -2, 0.4, -1.4], 0.1, 0.5, 0.4); } },
    ],
    finish: glow(6.6, 3.2, 3.4, 'rgba(120,215,255,.42)', 'rgba(20,80,130,0)'),
  },
  orb_umbral: {
    layers: [
      { bright: 2.1, tint: '#4a3a78', tintAmount: 0.9, chips: 0, sculpt: (r) => void r.ball(5, 6.6, 0, 3.1, 3.1, 3.1, 0, 'iron') },
      { ...STEEL, bright: 2, sculpt: (r) => {
        r.ring(5, 9.1, 0, 2.5, 0.8, 0.32, 'iron');
        for (const s of [-1, 1]) r.limb(5 + s * 2.4, 9.1, 0.4, 0.3, 5 + s * 3.2, 6, 0.8, 0.26).limb(5 + s * 3.2, 6, 0.8, 0.26, 5 + s * 1.7, 3.2, 1.6, 0.05);
        r.limb(5, 9.7, 1.6, 0.32, 5, 7.4, 3, 0.06);
        r.limb(5, 9.8, 0, 0.7, 5, 11, 0, 0.42).limb(5, 11, 0, 0.42, 5, 13, 0, 0.9).ring(5, 13.2, 0, 1.7, 0.45, 0.3, 'iron');
      } },
    ],
    finish: both(glow(4.2, 5.6, 2, 'rgba(190,140,255,.6)', 'rgba(70,20,150,0)'), glow(5.6, 7.6, 1.8, 'rgba(110,60,230,.55)', 'rgba(40,0,120,0)')),
  },
  scythe_choir: {
    layers: [
      { ...LEATHER, bright: 1.6, sculpt: (r) => { r.limb(7.4, 2.4, 0, 0.3, 6.2, 8, 0, 0.36, 'iron').limb(6.2, 8, 0, 0.36, 4.4, 14.2, 0, 0.3, 'iron'); r.limb(6.3, 7.6, 0, 0.26, 4.4, 7.1, 0.3, 0.3, 'iron'); } },
      { ...STEEL, sculpt: (r) => void r.plate([7.9, 2.1, 7.1, 1, 5, 0.7, 2.7, 1.8, 1.1, 4, 0.5, 6.4, 1.7, 4.9, 3.4, 3.5, 5.3, 2.8, 7.4, 3.2], 0, 0.6, 0.62) },
      { ...BRASS, sculpt: (r) => { r.ball(7.4, 2.4, 0.4, 0.62, 0.62, 0.5, 0, 'bronze'); r.limb(4.3, 14, 0, 0.4, 4.1, 14.8, 0, 0.05, 'bronze'); for (const x of [2.6, 3.7, 4.8]) { r.chain(x, 4 - x * 0.12, x, 5.3, 0, 0.1, 0.4, 'bronze'); r.turned(x, 5.2, 6.4, 0.1, bellShape(0.52), 'bronze'); } } },
    ],
  },

  greathelm: {
    layers: [
      { ...STEEL, bright: 2.1, sculpt: (r) => {
        r.turned(5, 2.6, 12.4, -1, (t) => (t < 0.06 ? 2.7 : 3 + 0.35 * Math.sin(t * 2.2) - (t > 0.8 ? (t - 0.8) * 1.4 : 0)), 'iron');
        r.plate([4.6, 2.8, 5.4, 2.8, 5.6, 12.2, 4.4, 12.2], 1.9, 0.4, 0.3);
        r.hollow(3.4, 6.35, 1.15, 0.24, 1.4).hollow(6.6, 6.35, 1.15, 0.24, 1.4);
        for (const y of [8.6, 9.7, 10.8]) for (const x of [3.1, 4, 6, 6.9]) r.hollow(x, y, 0.19, 0.24, 0.5);
      } },
      { ...BRASS, sculpt: (r) => { r.plate([1.8, 4.9, 8.2, 4.9, 8.2, 5.7, 1.8, 5.7], 1.5, 0.8, 0.3, 'bronze').plate([1.8, 7, 8.2, 7, 8.2, 7.6, 1.8, 7.6], 1.5, 0.8, 0.25, 'bronze'); for (const x of [2.3, 3.7, 6.3, 7.7]) r.ball(x, 5.3, 2.2, 0.2, 0.2, 0.2, 0, 'bronze'); } },
    ],
  },
  sallet: {
    layers: [{ ...STEEL, bright: 2.1, sculpt: (r) => {
      r.ball(5, 6.6, -0.6, 3.5, 4.2, 3, 0, 'iron').limb(5, 2.2, 2, 0.35, 5, 6, 2.6, 0.35, 'iron', 0.3);
      r.plate([1.3, 6.6, 8.7, 6.6, 9, 8.6, 7.4, 11.6, 5, 12.6, 2.6, 11.6, 1, 8.6], 1.5, 1, 0.9);
      r.hollow(3.3, 7.8, 1.2, 0.26, 1.4, 0.12).hollow(6.7, 7.8, 1.2, 0.26, 1.4, -0.12);
      r.hollow(2.9, 9.7, 0.16, 1.4, 0.9).hollow(3.7, 9.4, 0.13, 1, 0.8).hollow(7.1, 9.7, 0.16, 1.4, 0.9).hollow(6.3, 9.4, 0.13, 1, 0.8);
      r.ball(1.5, 7.5, 1.6, 0.45, 0.45, 0.5, 0, 'bronze').ball(8.5, 7.5, 1.6, 0.45, 0.45, 0.5, 0, 'bronze');
    } }],
  },
  coif: {
    layers: [{ ...STEEL, bright: 2.2, sculpt: (r) => {
      r.ball(5, 5.8, 0, 3, 3.8, 2.4, 0, 'iron', 0.8).turned(5, 6.5, 13, -0.4, (t) => 2.6 + 1.4 * t, 'iron', 0.8).plate([1, 11, 9, 11, 9.3, 13.6, 5, 14.4, 0.7, 13.6], -0.3, 1.6, 1.4, 'iron', 0.8);
      mail(r);
      r.hollow(5, 6.7, 1.75, 2.3, 2.6);
    } }],
  },
  hood_votive: {
    layers: [
      { bright: 2, tint: '#54302a', tintAmount: 0.85, sculpt: (r) => {
        r.ball(5, 6.4, -0.4, 3.4, 4.4, 2.8, 0, 'iron', 0.8).limb(5, 1.6, 0.4, 0.5, 5, 4, 1.4, 1.6, 'iron', 0.8).plate([1.4, 9, 8.6, 9, 9.3, 13.4, 7, 14.2, 5, 13.5, 3, 14.2, 0.7, 13.4], -0.5, 1.8, 1.6, 'iron', 0.8);
        folds(r, 2.6, 0.16, 0.3);
        r.hollow(5, 7.6, 1.9, 2.7, 3);
      } },
      { bright: 1.3, sculpt: (r) => { for (const [x, y, h] of [[3.6, 3.7, 1.3], [5, 3.2, 1.9], [6.4, 3.7, 1.2]] as const) r.limb(x, y, 2.4, 0.42, x, y - h, 2.4, 0.38, 'wax').limb(x - 0.2, y, 2.4, 0.3, x - 0.3, y + 0.9, 2.2, 0.14, 'wax'); } },
    ],
    finish: both(...([[3.6, 2.1], [5, 1], [6.4, 2.2]] as const).flatMap(([x, y]) => [glow(x, y, 1.5, 'rgba(255,170,70,.6)', 'rgba(200,60,0,0)'), glow(x, y, 0.4, 'rgba(255,245,200,1)', 'rgba(255,170,60,0)')])),
  },
  crown_nails: {
    layers: [{ ...STEEL, bright: 2.2, sculpt: (r) => {
      for (let i = 0; i < 6; i++) { const a = Math.PI + (i + 0.5) * (Math.PI / 6); r.nail(5 + Math.cos(a) * 3.2, 9.2 + Math.sin(a) * 1, 5 + Math.cos(a) * 4, 4.6 + Math.sin(a) * 1.1 + (i % 2) * 0.9, 0.55, -1.4); }
      r.ring(5, 9.3, 0, 3.4, 1.25, 0.42, 'iron').ring(5, 9.9, 0.1, 3.4, 1.25, 0.36, 'iron');
      for (let i = 0; i < 7; i++) { const a = (i / 6) * Math.PI; const x = 5 - Math.cos(a) * 3.35; const y = 9.6 + Math.sin(a) * 1.2; r.nail(x, y + 0.5, 5 - Math.cos(a) * 4.1, y - 4.9 - (i % 2 ? 0 : 1.3) + Math.sin(a) * 0.7, 0.66, 0.6); }
    } }],
    finish: glow(5, 11, 1, 'rgba(180,10,10,.35)', 'rgba(80,0,0,0)'),
  },
  mask_wax: {
    layers: [{ bright: 1.15, chips: 0.1, sculpt: (r) => {
      r.ball(5, 7, -0.6, 3.05, 4.7, 2.6, 0, 'wax', 0.6).ball(5, 10.4, 0.2, 1.6, 1.5, 1.7, 0, 'wax', 0.8);
      r.limb(5, 5.6, 1.7, 0.3, 5, 8.2, 2.2, 0.48, 'wax', 0.6).limb(3, 5.5, 1.5, 0.28, 4.5, 5.7, 1.9, 0.22, 'wax', 0.4).limb(7, 5.5, 1.5, 0.28, 5.5, 5.7, 1.9, 0.22, 'wax', 0.4);
      r.limb(4.2, 9.7, 1.8, 0.24, 5.8, 9.7, 1.8, 0.24, 'wax', 0.3).limb(4.3, 10.15, 1.7, 0.28, 5.7, 10.15, 1.7, 0.28, 'wax', 0.3);
      for (const [x, y, l] of [[2.7, 9, 3.4], [3.6, 11, 2.7], [6.2, 11.2, 2.4], [7.3, 9.2, 2.6]] as const) r.limb(x, y, 0.8, 0.34, x, y + l, 0.5, 0.24, 'wax', 0.5);
      r.hollow(3.75, 6.5, 0.72, 0.4, 1.4).hollow(6.25, 6.5, 0.72, 0.4, 1.4).hollow(5, 9.93, 0.75, 0.1, 0.5);
    } }],
  },

  plate_penitent: {
    layers: [
      { ...STEEL, bright: 1.7, sculpt: (r) => { r.limb(1.9, 5, -0.8, 0.9, 1.3, 9.6, -0.6, 0.7).limb(8.1, 5, -0.8, 0.9, 8.7, 9.6, -0.6, 0.7); r.plate([2.4, 10.2, 7.6, 10.2, 8.6, 13.8, 5, 13, 1.4, 13.8], -0.6, 1.1, 0.8); } },
      { ...STEEL, bright: 2.1, sculpt: (r) => {
        r.ball(3.5, 6.2, -0.4, 2.2, 2.8, 2.1, 0.15, 'iron', 0.7).ball(6.5, 6.2, -0.4, 2.2, 2.8, 2.1, -0.15, 'iron', 0.7).ball(5, 9.2, -0.3, 2.5, 2, 1.7, 0, 'iron', 0.8);
        r.ball(1.7, 4.2, 0.2, 1.7, 1.5, 1.6, -0.3, 'iron').ball(8.3, 4.2, 0.2, 1.7, 1.5, 1.6, 0.3, 'iron');
        r.ring(5, 2.7, 0, 1.6, 0.6, 0.35, 'iron');
        for (const y of [10.6, 11.6]) r.limb(2.3, y, 0.9, 0.2, 5, y + 0.5, 1.6, 0.2).limb(7.7, y, 0.9, 0.2, 5, y + 0.5, 1.6, 0.2);
      } },
      { ...BRASS, sculpt: (r) => { r.nail(5, 3.8, 5, 9.2, 0.62, 1.8, 'bronze'); r.limb(3.7, 5.4, 1.9, 0.17, 6.3, 5.4, 1.9, 0.17, 'bronze'); } },
    ],
  },
  cuirass_bell: {
    layers: [
      { ...STEEL, bright: 1.6, sculpt: (r) => { r.ball(1.9, 4.6, -0.2, 1.4, 1.3, 1.3, 0, 'iron').ball(8.1, 4.6, -0.2, 1.4, 1.3, 1.3, 0, 'iron').ring(5, 2.9, 0, 1.5, 0.55, 0.32, 'iron'); } },
      { ...BRASS, sculpt: (r) => {
        r.turned(5, 2.8, 12.8, -0.8, (t) => (t < 0.1 ? 1.6 + t * 9 : 2.6 + 0.35 * Math.sin((t - 0.1) * 3.4) + 1.35 * Math.max(0, (t - 0.72) / 0.28) ** 1.8), 'bronze');
        for (const y of [5, 5.6, 10.3]) r.limb(2.2, y, 1.1, 0.13, 5, y + 0.22, 1.95, 0.13, 'bronze').limb(7.8, y, 1.1, 0.13, 5, y + 0.22, 1.95, 0.13, 'bronze');
        for (const [x, y] of [[4.6, 6.4], [5.2, 7.4], [4.7, 8.5], [5.3, 9.6]] as const) r.hollow(x, y, 0.16, 0.7, 1, x > 5 ? 0.6 : -0.6);
      } },
    ],
    finish: glow(5, 8, 1.7, 'rgba(255,90,40,.38)', 'rgba(120,10,0,0)'),
  },
  hauberk: {
    layers: [{ bright: 2, tint: '#7a4c33', tintAmount: 0.6, sculpt: (r) => {
      r.limb(2.6, 4.2, -0.4, 1.2, 1.2, 8.8, -0.2, 0.95, 'iron', 0.8).limb(7.4, 4.2, -0.4, 1.2, 8.8, 8.8, -0.2, 0.95, 'iron', 0.8);
      r.ball(5, 5.6, -0.6, 3, 3.4, 2.2, 0, 'iron', 0.8).turned(5, 6, 13.4, -1, (t) => 2.6 + 0.8 * t, 'iron', 0.8);
      mail(r, 0.46);
      r.hollow(5, 2.6, 1.2, 0.9, 2).hollow(5, 13.4, 0.35, 1.6, 2).hollow(3.2, 11, 0.5, 0.7, 1.4, 0.4).hollow(7, 8.2, 0.35, 0.6, 1.2, -0.5);
    } }, { ...LEATHER, bright: 1.6, sculpt: (r) => void r.plate([2.1, 9, 7.9, 9, 8, 9.9, 2, 9.9], 1.3, 0.7, 0.3).ball(5, 9.45, 1.8, 0.6, 0.6, 0.4, 0, 'bronze') }],
  },
  robe_mourner: {
    layers: [
      { bright: 1.8, tint: '#33323c', tintAmount: 0.8, sculpt: (r) => {
        r.limb(3, 3.8, -0.4, 1.2, 1.5, 9.8, 0, 1.15, 'iron', 0.8).limb(7, 3.8, -0.4, 1.2, 8.5, 9.8, 0, 1.15, 'iron', 0.8);
        r.turned(5, 2.4, 14.2, -0.8, (t) => 2 + 1.7 * t, 'iron', 0.8);
        folds(r, 3.1, 0.22);
        r.hollow(5, 3.2, 1.05, 1.2, 1.6).hollow(1.3, 10.6, 0.8, 0.4, 1.6).hollow(8.7, 10.6, 0.8, 0.4, 1.6);
      } },
      { ...BONE, bright: 1, sculpt: (r) => { r.plate([4.4, 4.4, 5.6, 4.4, 5.9, 13.6, 5, 14.2, 4.1, 13.6], 2.2, 0.3, 0.25, 'wax'); folds(r, 5, 0.05); } },
      { ...BRASS, sculpt: (r) => void r.limb(2.6, 7.9, 2, 0.18, 7.4, 7.9, 2, 0.18, 'bronze').turned(6.6, 8, 9.3, 2.2, bellShape(0.5), 'bronze') },
    ],
  },
  mantle_frost: {
    layers: [
      { bright: 1.9, tint: '#33505f', tintAmount: 0.8, sculpt: (r) => { r.plate([2.2, 4, 7.8, 4, 9.2, 13, 7.6, 12.2, 6.6, 14, 5, 12.8, 3.4, 14, 2.4, 12.2, 0.8, 13], -0.6, 1.6, 1.5); folds(r, 2.7, 0.2); } },
      { bright: 1.35, tint: '#aeb6b4', tintAmount: 0.6, chips: 0.8, sculpt: (r) => { for (let i = 0; i < 15; i++) { const a = Math.PI * (i / 14); r.ball(5 - Math.cos(a) * 3.1, 4 + Math.sin(a) * 1.7, 0.6, 1, 0.85, 0.9, i, 'wax', 0.3); } for (let i = 0; i < 22; i++) { const a = Math.PI * (i / 21); r.limb(5 - Math.cos(a) * 3.3, 4.4 + Math.sin(a) * 1.7, 1, 0.28, 5 - Math.cos(a) * 4.1, 5.8 + Math.sin(a) * 2 + (i % 3) * 0.3, 0.8, 0.04, 'wax'); } } },
      { ...ICE, sculpt: (r) => { for (const [x, l] of [[2.6, 2], [3.7, 1.5], [6.3, 1.6], [7.4, 2.2], [5, 1.2]] as const) r.limb(x, 7, 1, 0.26, x, 7 + l, 1, 0.02); } },
    ],
  },
  rags_saint: {
    layers: [
      { bright: 0.95, tint: '#a18d68', tintAmount: 0.4, chips: 0.5, sculpt: (r) => {
        r.limb(3, 3.7, -0.2, 0.95, 1.4, 7.6, 0, 0.85, 'wax', 0.6).limb(7, 3.7, -0.2, 0.95, 8.7, 8.4, 0, 0.75, 'wax', 0.6);
        r.plate([2.7, 3, 7.3, 3, 7.8, 9, 8.3, 13.6, 7.3, 12.2, 6.5, 14.2, 5.6, 12.6, 4.8, 13.9, 4, 11.8, 3.1, 14, 2.4, 12, 1.7, 12.9, 2.2, 9], -0.4, 1.5, 1.4, 'wax', 0.6);
        folds(r, 3.3, 0.17, 0.15);
        r.hollow(5, 2.9, 1.2, 0.9, 1.6).hollow(3.6, 9.6, 0.45, 0.9, 1.5, 0.3).hollow(6.7, 10.8, 0.4, 0.7, 1.5, -0.3);
      } },
      { bright: 1.1, sculpt: (r) => { r.limb(2.4, 7.6, 1.4, 0.16, 7.7, 7.3, 1.4, 0.16, 'blood').limb(7, 7.5, 1.4, 0.14, 7.2, 9.6, 1.2, 0.1, 'blood'); } },
    ],
    finish: glow(5, 6, 1.6, 'rgba(120,10,10,.4)', 'rgba(60,0,0,0)'),
  },

  ring_iron: { layers: [{ ...STEEL, bright: 2.6, sculpt: (r) => { band(r, 0.62, 'iron'); for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU + 0.2; r.ball(5 + Math.cos(a) * 3.05, 8.6 + Math.sin(a) * 2.35, 0.55, 0.22, 0.22, 0.25, 0, 'iron'); } } }] },
  ring_signet: {
    layers: [
      { ...BRASS, sculpt: (r) => void band(r, 0.48, 'bronze') },
      { bright: 1.6, tint: '#4d8f7d', tintAmount: 0.75, sculpt: (r) => { r.ball(5, 5.6, 0.2, 2.2, 1.75, 1, 0, 'bronze'); r.hollow(5, 5.6, 1.55, 1.15, 0.5, 0, 'bronze'); r.limb(5, 4.9, 1, 0.16, 5, 6.3, 1, 0.16, 'bronze').limb(4.3, 6.1, 0.9, 0.14, 5, 6.5, 1, 0.14, 'bronze').limb(5.7, 6.1, 0.9, 0.14, 5, 6.5, 1, 0.14, 'bronze'); } },
    ],
  },
  ring_bone: { layers: [{ ...BONE, bright: 1.1, sculpt: (r) => { for (let i = 0; i < 9; i++) { const a = (i / 9) * TAU; const b = ((i + 1) / 9) * TAU; r.limb(5 + Math.cos(a) * 3, 8.4 + Math.sin(a) * 2.5, 0, 0.4, 5 + Math.cos(b) * 3, 8.4 + Math.sin(b) * 2.5, 0, 0.4, 'wax'); r.ball(5 + Math.cos(a) * 3, 8.4 + Math.sin(a) * 2.5, 0.1, 0.72, 0.62, 0.65, a, 'wax'); } } }] },
  ring_ember: {
    layers: [
      { ...STEEL, bright: 1.9, sculpt: (r) => { band(r, 0.52, 'iron'); for (const s of [-1, 1]) r.limb(5 + s * 1.7, 6.8, 0.3, 0.26, 5 + s * 1.2, 4.2, 1, 0.08); } },
      { bright: 1.7, sculpt: (r) => void r.plate([3.7, 5.6, 4.5, 4, 5.8, 3.9, 6.4, 5.4, 5.6, 6.9, 4.4, 6.9], 0.2, 1, 0.9, 'blood') },
    ],
    finish: both(glow(5, 5.4, 2.8, 'rgba(255,110,30,.75)', 'rgba(150,20,0,0)'), glow(5, 5.4, 0.9, 'rgba(255,230,160,.9)', 'rgba(255,120,30,0)')),
  },
  ring_frost: {
    layers: [
      { ...STEEL, tint: '#7f9aa8', sculpt: (r) => void band(r, 0.46, 'iron') },
      { ...ICE, sculpt: (r) => { r.plate([4.4, 6.7, 5, 2.6, 5.7, 6.7], 0.4, 0.9, 0.6).plate([3.2, 6.9, 3.4, 4.3, 4.5, 6.7], 0.2, 0.7, 0.5).plate([5.6, 6.7, 6.9, 4.2, 6.9, 6.9], 0.2, 0.7, 0.5); } },
    ],
    finish: glow(5, 5.2, 2.6, 'rgba(120,215,255,.45)', 'rgba(20,80,130,0)'),
  },
  ring_nail: { layers: [{ ...STEEL, bright: 2.3, sculpt: (r) => {
    for (let i = 0; i < 15; i++) { const a = -0.9 + (i / 15) * 5.3; const b = -0.9 + ((i + 1) / 15) * 5.3; const w = 0.62 - i * 0.026; r.limb(5 + Math.cos(a) * 3, 8.4 + Math.sin(a) * 2.6, i * 0.03, w, 5 + Math.cos(b) * 3, 8.4 + Math.sin(b) * 2.6, (i + 1) * 0.03, w - 0.026); }
    r.nail(6.7, 5, 7.3, 7.4, 1.05, 0.4);
    r.limb(4.35, 5.95, 0.5, 0.24, 6, 4.2, 0.7, 0.03);
  } }] },

  amulet_bell: { layers: [necklace(4), { ...BRASS, sculpt: (r) => { r.turned(5, 4.6, 11.4, 0, bellShape(2.7), 'bronze'); r.ring(5, 10.6, 1.2, 2.45, 0.5, 0.16, 'bronze'); for (const [x, y, a] of [[5.4, 6.6, 0.5], [4.9, 7.8, -0.6], [5.4, 9, 0.5], [4.9, 10.2, -0.5]] as const) r.hollow(x, y, 0.15, 0.75, 1.2, a); r.ball(5, 12, 0, 0.7, 0.7, 0.7, 0, 'iron'); } }] },
  amulet_tooth: { layers: [necklace(4.4), { ...BONE, bright: 1.15, sculpt: (r) => { r.limb(5.2, 5.6, 0, 1.25, 4.5, 9, 0.2, 0.95, 'wax', 0.5).limb(4.5, 9, 0.2, 0.95, 5.6, 12.8, 0, 0.06, 'wax', 0.5); r.limb(2.6, 5, -0.3, 0.6, 2.8, 8.6, -0.3, 0.05, 'wax').limb(7.6, 5, -0.3, 0.6, 7.6, 8.2, -0.3, 0.05, 'wax'); } }, { ...STEEL, sculpt: (r) => void r.plate([3.9, 4.6, 6.5, 4.6, 6.6, 6, 3.8, 6], 0.9, 0.6, 0.35) }] },
  amulet_reliquary: {
    layers: [necklace(3.4), { ...BRASS, sculpt: (r) => {
      r.plate([2.7, 12.2, 2.7, 7, 3.4, 5.2, 5, 3.6, 6.6, 5.2, 7.3, 7, 7.3, 12.2], 0, 0.9, 0.5, 'bronze').limb(5, 3.8, 0.4, 0.28, 5, 2.9, 0.4, 0.06, 'bronze');
      r.hollow(5, 8.6, 1.5, 2.7, 1.1);
      for (const x of [4.2, 5, 5.8]) r.limb(x, 6.4, 0.6, 0.12, x, 11.2, 0.6, 0.12, 'bronze');
      r.limb(3.5, 8.8, 0.7, 0.14, 6.5, 8.8, 0.7, 0.14, 'bronze');
    } }],
    finish: glow(5, 8.7, 1.7, 'rgba(255,190,90,.55)', 'rgba(140,60,0,0)'),
  },
  amulet_wax: { layers: [necklace(4.2), { bright: 1, chips: 0.1, tint: '#8a2a24', tintAmount: 0.5, sculpt: (r) => { r.ball(5, 8.6, 0, 2.9, 2.9, 0.9, 0, 'blood', 0.5); for (const [x, y, s] of [[2.5, 10.2, 0.8], [4, 11.4, 0.9], [6.4, 11.2, 1], [7.5, 9, 0.7], [2.6, 7.2, 0.7]] as const) r.ball(x, y, 0, s, s * 1.15, 0.7, 0, 'blood', 0.5); r.ring(5, 8.6, 0.8, 1.9, 1.9, 0.16, 'blood'); r.limb(5, 7.2, 0.9, 0.18, 5, 10, 0.9, 0.18, 'blood').limb(4, 8, 0.9, 0.16, 6, 8, 0.9, 0.16, 'blood').limb(4.2, 9.6, 0.9, 0.16, 5.8, 9.6, 0.9, 0.16, 'blood'); } }] },
  amulet_star: {
    layers: [necklace(3.6), { bright: 2.3, tint: '#5b4b86', tintAmount: 0.75, sculpt: (r) => {
      const pts: number[] = [];
      for (let i = 0; i < 16; i++) { const a = (i / 16) * TAU - Math.PI / 2; const q = i % 2 ? 1.75 : i % 4 ? 2.7 : 3.9; pts.push(5 + Math.cos(a) * q, 8.6 + Math.sin(a) * q); }
      r.plate(pts, 0, 1, 1.1, 'iron');
      r.hollow(5, 8.6, 1.1, 1.1, 2.4);
      r.ring(5, 8.6, 0.8, 1.15, 1.15, 0.15, 'iron');
    } }],
    finish: glow(5, 8.6, 1.9, 'rgba(150,90,255,.55)', 'rgba(50,0,120,0)'),
  },
  amulet_key: { layers: [necklace(3.2), { ...STEEL, bright: 2.2, sculpt: (r) => { r.ring(5, 5.4, 0, 1.5, 1.5, 0.4, 'iron').ring(5, 5.4, 0, 0.5, 0.5, 0.2, 'iron'); r.limb(5, 6.9, 0, 0.4, 5, 13.4, 0, 0.36).ball(5, 7.4, 0, 0.62, 0.35, 0.6, 0, 'iron'); r.plate([5.2, 10.8, 7.3, 10.8, 7.3, 11.5, 6.4, 11.5, 6.4, 12.2, 7.3, 12.2, 7.3, 13, 5.2, 13], 0, 0.6, 0.25); } }] },
};

/** Stone and iron tomb figures behind the equipment slots. */
const arc = (r: Relief, cx: number, cy: number, rad: number, a0: number, a1: number, thick: number, z: number, mat: MaterialId): void => {
  const n = Math.max(4, Math.round((a1 - a0) * 9));
  for (let i = 0; i < n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    const b = a0 + ((a1 - a0) * (i + 1)) / n;
    r.limb(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad, z, thick, cx + Math.cos(b) * rad, cy + Math.sin(b) * rad, z, thick, mat);
  }
};
const sides = (f: (s: number) => void): void => { f(-1); f(1); };

const PLATE = { bright: 1.6, tint: '#8f897c', tintAmount: 0.65 };
const TRIM = { bright: 1.1, tint: '#8d6c38', tintAmount: 0.3 };
const HALO_FROM = -0.45;
const HALO_SPAN = TAU - 0.85;
const haloNail = (i: number): number => HALO_FROM + 0.1 + (i * (HALO_SPAN - 0.2)) / 12;

const PENITENT: Picture = {
  layers: [
    // Broken wheel rim behind the helm, a nail through every spoke
    { ...PLATE, bright: 1.7, sculpt: (r) => {
      arc(r, 10, 6.8, 4.6, HALO_FROM, HALO_FROM + HALO_SPAN, 0.36, -3, 'iron');
      arc(r, 10, 6.8, 3.8, HALO_FROM + 0.2, HALO_FROM + HALO_SPAN - 0.3, 0.13, -3, 'iron');
      for (let i = 0; i < 13; i++) { const c = Math.cos(haloNail(i)); const d = Math.sin(haloNail(i)); r.nail(10 + c * 4.4, 6.8 + d * 4.4, 10 + c * (i % 2 ? 6 : 6.7), 6.8 + d * (i % 2 ? 6 : 6.7), 0.46, -2.8); r.limb(10 + c * 1.6, 6.8 + d * 1.6, -3.3, 0.12, 10 + c * 4.6, 6.8 + d * 4.6, -3.3, 0.16); }
    } },
    { bright: 1.15, tint: '#4a211d', tintAmount: 0.8, sculpt: (r) => {
      r.plate([6, 10, 14, 10, 16.2, 15, 17, 25, 18, 36, 16.4, 34.6, 15, 36.6, 13.2, 34.4, 11.6, 36, 10, 34.6, 8.4, 36, 6.8, 34.4, 5, 36.6, 3.6, 34.6, 2, 36, 3, 25, 3.8, 15], -3, 1.8, 2, 'iron');
      folds(r, 2.1, 0.5, 0.02);
    } },
    // Greaves: thigh lames, winged poleyn, pointed sabaton
    { ...PLATE, bright: 1.45, sculpt: (r) => sides((s) => {
      const x = (v: number): number => 10 + s * v;
      r.limb(x(1.8), 20.5, -1, 1.5, x(2.1), 26.4, -0.6, 1.15);
      for (let i = 0; i < 4; i++) r.plate([x(0.5), 21.4 + i * 1.35, x(3.3 - i * 0.1), 21 + i * 1.35, x(3.4 - i * 0.12), 22.1 + i * 1.35, x(1.95), 22.9 + i * 1.35, x(0.6), 22.4 + i * 1.35], -0.2 - i * 0.06, 0.7, 0.5);
      r.plate([x(0.9), 26.5, x(2.1), 26, x(3.4), 26.2, x(4.3), 27.4, x(3.2), 28.6, x(2.1), 29.3, x(0.9), 28.6], 0.4, 1, 0.8);
      r.plate([x(1), 29, x(2.1), 29.6, x(3.3), 29, x(3.5), 31, x(2.9), 34.2, x(1.5), 34.2, x(0.9), 31], -0.3, 1.1, 1);
      r.limb(x(2.15), 29.4, 0.9, 0.14, x(2.2), 34, 0.7, 0.14);
      r.plate([x(1.2), 33.8, x(3.2), 33.8, x(3.9), 35.2, x(3.7), 36.6, x(2.7), 37.6, x(1.5), 36.4], -0.2, 1, 0.8);
      for (let i = 0; i < 3; i++) r.limb(x(1.5 + i * 0.15), 34.7 + i * 0.7, 0.75, 0.11, x(3.6), 34.8 + i * 0.7, 0.75, 0.11);
    }) },
    // Mail, breastplate, fauld
    { ...PLATE, bright: 1.35, sculpt: (r) => { r.ball(10, 12.8, -1.4, 3.8, 4, 3, 0, 'iron', 0.8).ball(10, 18, -1.6, 3.2, 4, 2.6, 0, 'iron', 0.8); mail(r, 0.46); } },
    { ...PLATE, sculpt: (r) => {
      r.plate([7, 10.4, 10, 9.8, 13, 10.4, 13.5, 13, 12.4, 16.4, 10, 17.4, 7.6, 16.4, 6.5, 13], 0.4, 1.7, 2.2);
      r.limb(10, 10.2, 2, 0.2, 10, 17.2, 2, 0.16);
      for (let i = 0; i < 3; i++) r.plate([6.6 - i * 0.25, 17.6 + i * 1.2, 10, 18.3 + i * 1.2, 13.4 + i * 0.25, 17.6 + i * 1.2, 13.7 + i * 0.25, 18.9 + i * 1.2, 10, 19.8 + i * 1.2, 6.3 - i * 0.25, 18.9 + i * 1.2], 0.9 - i * 0.1, 0.8, 0.5);
    } },
    // Torn tabard
    { bright: 0.72, tint: '#9c9079', tintAmount: 0.5, chips: 0.5, sculpt: (r) => { r.plate([8.2, 12.4, 11.8, 12.4, 12.1, 19, 13, 29.4, 12.2, 27.8, 11.7, 31.4, 10.8, 29.4, 9.9, 32.4, 9, 29.2, 8.3, 31, 7.6, 27.6, 6.9, 29.4, 7.9, 19], 1.9, 0.5, 0.6, 'wax'); folds(r, 3.4, 0.22); r.hollow(8.3, 26.2, 0.22, 0.9, 1.6, 0.2).hollow(11.9, 24, 0.17, 0.6, 1.6, -0.2); } },
    { ...TRIM, sculpt: (r) => { r.limb(6.5, 17.9, 2.2, 0.24, 13.5, 17.9, 2.2, 0.24, 'bronze'); for (const [x, y, q] of [[7.2, 18.2, 0.6], [12.9, 18.2, 0.72], [13.8, 18, 0.46]] as const) r.turned(x, y, y + q * 2.2, 2.2, bellShape(q), 'bronze'); } },
    // Greatsword, point down
    { ...STEEL, bright: 2, sculpt: (r) => { r.plate([9.1, 19.8, 10.9, 19.8, 10.65, 34.6, 10, 37, 9.35, 34.6], 2.6, 0.55, 0.85).plate([9.84, 20.4, 10.16, 20.4, 10.12, 31, 9.88, 31], 3.1, 0.06, 0.1, 'voidness'); } },
    { ...TRIM, sculpt: (r) => { r.plate([5.8, 18.5, 7.2, 19.1, 9, 18.9, 11, 18.9, 12.8, 19.1, 14.2, 18.5, 14.4, 19.5, 12.6, 20.1, 10, 19.9, 7.4, 20.1, 5.6, 19.5], 2.8, 0.6, 0.4, 'bronze').limb(10, 14.4, 2.8, 0.42, 10, 19, 2.8, 0.42, 'bronze').ball(10, 13.8, 2.8, 0.8, 0.8, 0.85, 0, 'bronze'); } },
    // Arms: lamed upper arm, couter, flared gauntlet
    { ...PLATE, sculpt: (r) => sides((s) => {
      const x = (v: number): number => 10 + s * v;
      const lift = s * 0.45;
      r.limb(x(4.3), 11.4, -0.8, 1.2, x(5.3), 16, -0.4, 0.95);
      for (let i = 0; i < 3; i++) r.limb(x(3.7 + i * 0.3), 13.2 + i * 0.95, 0.35, 0.34, x(5.7 + i * 0.22), 12.7 + i * 0.95, 0.1, 0.34);
      r.plate([x(4.3), 15.6, x(5.6), 14.9, x(6.9), 16.1, x(5.9), 17.7, x(4.5), 17.3], 0.4, 1.1, 0.8);
      r.limb(x(5), 16.5, 0.9, 0.95, x(2.6), 16.5 + lift, 2.5, 0.72);
      r.plate([x(3.4), 15.2 + lift, x(1.7), 15.7 + lift, x(1.7), 17.3 + lift, x(3.4), 18.1 + lift], 2.5, 0.9, 0.5);
      r.ball(x(1.1), 16.5 + lift, 2.9, 1, 0.9, 1, 0, 'iron');
      for (let i = 0; i < 4; i++) r.limb(x(1.2), 15.85 + lift + i * 0.43, 3.7, 0.22, x(-0.4), 15.95 + lift + i * 0.43, 3.8, 0.19);
    }) },
    // Pauldrons: lames under a ridged cap; the left one is far too large
    { ...PLATE, bright: 1.75, sculpt: (r) => {
      for (let i = 2; i >= 0; i--) arc(r, 5.9, 10.2 + i * 0.75, 1.75, 0.5, Math.PI - 0.1, 0.42, 0.3 - i * 0.2, 'iron');
      r.ball(5.8, 10.6, 0, 1.9, 1.5, 1.7, 0.35, 'iron').limb(4, 10.9, 0.9, 0.16, 7.2, 9.6, 1.5, 0.16);
      for (let i = 3; i >= 0; i--) arc(r, 14.9, 10 + i * 0.95, 2.7, 0.15, 2.7, 0.52, 0.9 - i * 0.25, 'iron');
      r.plate([12.2, 9.4, 13.2, 7.6, 15.2, 6.9, 17, 7.8, 18, 9.8, 17.8, 11.4, 15.2, 10.7, 12.4, 11.3], 0.9, 1.5, 1.6);
      r.limb(12.6, 9.7, 2, 0.17, 17.6, 9.9, 1.6, 0.17).limb(13.1, 8.4, 1.9, 0.15, 16.8, 8.3, 1.8, 0.15);
      for (const [x, y, u, v] of [[14, 7.6, 13.6, 5.3], [15.6, 7.4, 16.2, 5], [17, 8.6, 18.8, 6.9]] as const) r.nail(x, y, u, v, 0.42, 1.8);
    } },
    // Great helm: flat top, keeled face
    { ...PLATE, bright: 1.85, sculpt: (r) => {
      r.turned(10, 9.2, 11, -0.4, () => 1.5, 'iron');
      r.turned(10, 2.6, 10.4, 0, (t) => (t < 0.05 ? 1.75 : 1.95 + 0.2 * Math.sin(t * 2.6) - (t > 0.78 ? (t - 0.78) * 1.9 : 0)), 'iron');
      r.plate([9.7, 2.7, 10.3, 2.7, 10.5, 10.2, 10, 10.9, 9.5, 10.2], 1.85, 0.3, 0.3);
      r.hollow(9, 5.6, 0.78, 0.17, 1.3).hollow(11, 5.6, 0.78, 0.17, 1.3);
      for (const y of [7.5, 8.2, 8.9]) for (const x of [8.8, 9.25, 10.75, 11.2]) r.hollow(x, y, 0.11, 0.15, 0.5);
    } },
    { ...TRIM, sculpt: (r) => { r.plate([7.9, 4.5, 12.1, 4.5, 12.1, 5.1, 7.9, 5.1], 1.7, 0.5, 0.22, 'bronze').plate([7.9, 6.1, 12.1, 6.1, 12.1, 6.5, 7.9, 6.5], 1.7, 0.5, 0.2, 'bronze'); for (const x of [8.3, 9.2, 10.8, 11.7]) r.ball(x, 4.8, 2.2, 0.13, 0.13, 0.14, 0, 'bronze'); } },
  ],
  finish: both(
    chiaroscuro('rgba(255,190,120,.13)'),
    glow(9, 5.6, 0.7, 'rgba(255,140,50,.9)', 'rgba(255,60,0,0)'), glow(11, 5.6, 0.7, 'rgba(255,140,50,.9)', 'rgba(255,60,0,0)'),
    // Only the nails that clear the shoulders.
    ...[6, 7, 8, 9, 10, 11].map((i) => glow(10 + Math.cos(haloNail(i)) * 4.6, 6.8 + Math.sin(haloNail(i)) * 4.6, 0.75, 'rgba(255,180,106,.6)', 'rgba(255,90,20,0)')),
  ),
};

const RIMEBINDER: Picture = {
  layers: [
    // Eclipse disc with a rim of ice
    { bright: 1.5, chips: 0.1, sculpt: (r) => void r.ball(10, 6.6, -5, 4, 4, 0.8, 0, 'iron') },
    { ...ICE, bright: 2.2, sculpt: (r) => { for (let i = 0; i < 17; i++) { const a = -Math.PI * 1.22 + (i / 16) * Math.PI * 1.44; const l = i % 2 ? 1.2 : 2.3; r.plate([10 + Math.cos(a - 0.09) * 4, 6.6 + Math.sin(a - 0.09) * 4, 10 + Math.cos(a) * (4.2 + l), 6.6 + Math.sin(a) * (4.2 + l), 10 + Math.cos(a + 0.09) * 4, 6.6 + Math.sin(a + 0.09) * 4], -4, 0.6, 0.3); } } },
    { ...STEEL, bright: 1.7, sculpt: (r) => arc(r, 10, 6.6, 4.05, 0, TAU, 0.24, -4, 'iron') },
    // Outer mantle
    { bright: 1.35, tint: '#24343d', tintAmount: 0.8, sculpt: (r) => { r.plate([6, 10, 14, 10, 16, 15, 17.4, 26, 18.6, 36, 16.6, 34.8, 15.2, 36.4, 13, 35, 10, 36.4, 7, 35, 4.8, 36.4, 3.4, 34.8, 1.4, 36, 2.6, 26, 4, 15], -3, 2, 2.2, 'iron'); folds(r, 1.7, 0.45, 0.02); } },
    // Robe
    { bright: 1.55, tint: '#3d5a68', tintAmount: 0.75, sculpt: (r) => { r.ball(10, 13.6, -1.6, 3.6, 4.6, 3, 0, 'iron', 0.9).turned(10, 14, 35.8, -1.8, (t) => 2.9 + 2.5 * t, 'iron', 0.9); folds(r, 2.3, 0.4); } },
    // Stole
    { bright: 0.72, tint: '#8f9a96', tintAmount: 0.55, sculpt: (r) => { r.plate([8.9, 12, 11.1, 12, 11.4, 22, 11.8, 32, 10.8, 31, 10, 32.8, 9.2, 31, 8.2, 32, 8.6, 22], 2.3, 0.4, 0.4, 'wax'); folds(r, 3.6, 0.1); } },
    // Hanging sleeves
    { bright: 1.5, tint: '#2f4954', tintAmount: 0.75, sculpt: (r) => { sides((s) => { const x = (v: number): number => 10 + s * v; r.limb(x(3.6), 11.4, -0.4, 1.5, x(5.3), 16.6, 0.4, 1.35, 'iron', 0.8).limb(x(5.2), 16.8, 0.5, 1.35, x(2), 17.6, 2.4, 1.1, 'iron', 0.8).plate([x(2), 17, x(6.4), 16, x(7), 21, x(6.6), 25.4, x(5.4), 23.8, x(4), 24.6, x(2.6), 20.6], 0.3, 1.3, 1.2, 'iron', 0.8); }); folds(r, 2.1, 0.3, 0.35); } },
    // Staff through both hands
    { ...BONE, bright: 0.95, sculpt: (r) => { r.limb(10, 12.4, 3.2, 0.32, 10, 36.6, 3, 0.26, 'wax'); for (const y of [20.6, 25, 30]) r.ball(10, y, 3.1, 0.5, 0.32, 0.45, 0, 'wax'); } },
    { ...ICE, bright: 2.7, sculpt: (r) => { r.plate([9.3, 11.6, 10, 8.4, 10.7, 11.6, 10.3, 13.4, 9.7, 13.4], 3.2, 0.9, 0.7).plate([10.4, 12.4, 12, 10.2, 11.5, 12.8, 10.5, 13.6], 3, 0.6, 0.5).plate([9.6, 12.4, 8, 10.2, 8.5, 12.8, 9.5, 13.6], 3, 0.6, 0.5); } },
    { bright: 1, tint: '#9fb2b2', tintAmount: 0.5, sculpt: (r) => sides((s) => { const x = (v: number): number => 10 + s * v; const y = 17.4 + s * 0.6; r.ball(x(0.95), y, 3, 0.95, 0.85, 0.8, 0, 'wax'); for (let i = 0; i < 4; i++) r.limb(x(1), y - 0.6 + i * 0.4, 3.7, 0.19, x(-0.4), y - 0.5 + i * 0.4, 3.8, 0.16, 'wax'); }) },
    // Hood and shoulder cape
    { bright: 1.55, tint: '#38525f', tintAmount: 0.75, sculpt: (r) => { r.plate([6.4, 10, 13.6, 10, 15.6, 12, 15.4, 14.2, 12.4, 13.2, 10, 14.4, 7.6, 13.2, 4.6, 14.2, 4.4, 12], 0.6, 1.4, 1.2, 'iron', 0.8).ball(10, 7, -0.4, 2.75, 3.7, 2.7, 0, 'iron', 0.8).limb(10, 2.6, 0.6, 0.35, 10, 5, 1.6, 1.5, 'iron', 0.8); folds(r, 2.4, 0.18, 0.4); r.hollow(10, 7.7, 1.75, 2.4, 3.2); } },
    // Wax death mask
    { bright: 0.95, tint: '#a9b7b6', tintAmount: 0.55, chips: 0.1, sculpt: (r) => { r.ball(10, 7.9, 0.4, 1.35, 2.05, 1.3, 0, 'wax').limb(10, 7.4, 1.6, 0.14, 10, 8.4, 1.9, 0.22, 'wax', 0.3); r.hollow(9.42, 7.5, 0.36, 0.2, 0.8, 0.15).hollow(10.58, 7.5, 0.36, 0.2, 0.8, -0.15).hollow(10, 9.05, 0.36, 0.06, 0.3); } },
    { ...ICE, bright: 2.4, sculpt: (r) => { for (let i = 0; i < 9; i++) { const x = 5.2 + i * 1.2; const y = 13.9 - Math.abs(i - 4) * 0.08; r.limb(x, y, 1.8, 0.2, x, y + 1 + (i % 3) * 0.5, 1.8, 0.02); } } },
  ],
  finish: both(chiaroscuro('rgba(130,200,230,.12)'), glow(9.42, 7.5, 0.6, 'rgba(170,235,255,.9)', 'rgba(40,140,200,0)'), glow(10.58, 7.5, 0.6, 'rgba(170,235,255,.9)', 'rgba(40,140,200,0)'), glow(10, 11, 3.4, 'rgba(110,205,245,.35)', 'rgba(20,80,130,0)')),
};

const cache = new Map<string, HTMLCanvasElement>();
/** Mounted pictures, told when a file replaces the painted one. */
const watchers = new Set<() => void>();
const watch = (cb: () => void): (() => void) => {
  watchers.add(cb);
  return () => void watchers.delete(cb);
};
const recipe = (key: string): Generator<undefined, HTMLCanvasElement> => {
  if (key === 'figure0') return paint(PENITENT, 20, 39, FIGURE_SCALE);
  if (key === 'figure1') return paint(RIMEBINDER, 20, 39, FIGURE_SCALE);
  return paint(ITEMS[key] ?? ITEMS.ring_iron!, W, H, ITEM_SCALE);
};
function picture(key: string): HTMLCanvasElement {
  let c = cache.get(key);
  if (!c) {
    const steps = recipe(key);
    let step = steps.next();
    while (!step.done) step = steps.next();
    cache.set(key, (c = step.value));
  }
  return c;
}
export const itemPicture = (base: string): HTMLCanvasElement => picture(base);
const figure = (classId: number): string => (classId === ClassId.Rimebinder ? 'figure1' : 'figure0');
export const effigyPicture = (classId: number): HTMLCanvasElement => picture(figure(classId));

const ICON_URL = `${import.meta.env.BASE_URL}assets/ui/items/`;
/** Files may be larger than any place shows them; every cell holds its own copy. */
const FILE_HEIGHT = H * ITEM_SCALE * 1.5;
/** Empty rim of the artist's pictures, as a part of the side. */
const RIM = 0.04;
/** Steps of light above the wall at which a pixel of the item covers the cell completely. */
const SOLID = 42;

/** Light of the wall that the artist puts behind every item: a dim pool around the middle (tools/blender/env/props_items.py). */
function wallLight(x: number, y: number): number {
  return 11 + 47 * Math.max(0, Math.min(1, 1.12 - Math.hypot(x * 1.02, y + 0.06) * 0.86)) ** 1.25;
}

/**
 * On the rarity colour a picture with its own wall would look like a sticker. What is no brighter than the wall lets
 * the cell through, so dark iron takes on the colour behind it. A picture that is cut out already stays as it is.
 */
function liftOffWall(c: Ctx): void {
  const { width, height } = c.canvas;
  const image = c.getImageData(0, 0, width, height);
  const { data } = image;
  if (data[3]! < 255) return;
  const side = 1 - 2 * RIM;
  for (let p = 0, y = 0; y < height; y++) {
    for (let x = 0; x < width; x++, p += 4) {
      const wall = wallLight((x / width * 2 - 1) * side, (y / height * 2 - 1) * side);
      const t = Math.max(0, Math.min(1, (Math.max(data[p]!, data[p + 1]!, data[p + 2]!) - wall * 1.12) / SOLID));
      data[p + 3] = 255 * t * (2 - t);
    }
  }
  c.putImageData(image, 0, 0);
}

/** The artist's picture of an item, or null. A missing file may answer with the app's HTML, so the type decides. */
async function loadIcon(base: string): Promise<HTMLCanvasElement | null> {
  try {
    const res = await fetch(`${ICON_URL}${base}.webp`);
    if (!res.ok || !res.headers.get('content-type')?.startsWith('image/')) return null;
    const image = await createImageBitmap(await res.blob());
    const k = Math.min(1, FILE_HEIGHT / image.height);
    const { width, height } = image;
    const c = makeCanvas(Math.round(width * k), Math.round(height * k));
    c.imageSmoothingQuality = 'high';
    c.drawImage(image, width * RIM, height * RIM, width * (1 - 2 * RIM), height * (1 - 2 * RIM), 0, 0, c.canvas.width, c.canvas.height);
    image.close();
    liftOffWall(c);
    return c.canvas;
  } catch {
    return null;
  }
}

/** Loads the item files and paints the rest, one layer per idle slice, so that the first look at the inventory costs nothing. */
export async function warmItemArt(): Promise<void> {
  const bases = Object.keys(ITEMS);
  await Promise.all(bases.map(async (base) => {
    const icon = await loadIcon(base);
    if (!icon) return;
    cache.set(base, icon);
    watchers.forEach((f) => f());
  }));
  const keys = ['figure0', 'figure1', ...bases];
  let steps: Generator<undefined, HTMLCanvasElement> | null = null;
  const idle = window.requestIdleCallback ?? ((f: () => void) => window.setTimeout(f, 30));
  const slice = (): void => {
    while (keys.length && cache.has(keys[0]!)) { keys.shift(); steps = null; }
    if (!keys.length) return;
    steps ??= recipe(keys[0]!);
    const step = steps.next();
    if (step.done) cache.set(keys[0]!, step.value);
    idle(slice);
  };
  idle(slice);
}

function Picture({ name, className }: { name: string; className: string }): ReactNode {
  const ref = useRef<HTMLCanvasElement>(null);
  const src = useSyncExternalStore(watch, () => picture(name));
  useEffect(() => {
    const c = ref.current!;
    c.width = src.width;
    c.height = src.height;
    c.getContext('2d')!.drawImage(src, 0, 0);
  }, [src]);
  return <canvas ref={ref} className={className} aria-hidden="true" />;
}
export const ItemPicture = ({ base }: { base: string }): ReactNode => <Picture name={base} className="item-pic" />;
export const Effigy = ({ classId }: { classId: number }): ReactNode => <Picture name={figure(classId)} className="effigy" />;
