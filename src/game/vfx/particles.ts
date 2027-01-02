import {
  Color, Group, InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBufferAttribute, Mesh,
  type MeshBasicNodeMaterial, PlaneGeometry,
} from 'three/webgpu';
import {
  attribute, cameraProjectionMatrix, cameraViewMatrix, float, max, mix, normalize, positionGeometry, select, uniform, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { DamageType } from '../core/ids';
import { LOOKS } from '../core/looks';
import { BELL_LIGHT } from '../render/bell-look';
import { groundAt, groundUnder } from '../render/ground-field';
import { acquire, blended, line, litAt, noise, Order, release, rng, rotY, sq, ss, TAU, type F, type V2, type V3, type V4 } from './shared';

/**
 * GPU particles. The CPU only writes spawn data into ring buffers; motion, size, colour and fading are functions of age
 * in the vertex shader. Three draws: solid matter (smoke, blood, chips), light (sparks, embers), flat rings on the floor.
 */
export const Matter = { Puff: 0, Drop: 1, Chip: 2, Shard: 3 } as const;
export const Light = { Spark: 0, Mote: 1, Star: 2, Wisp: 3, Flame: 4 } as const;

type Range = readonly [number, number];
export interface EmitSpec {
  batch: 'matter' | 'light';
  shape: number;
  life: Range;
  speed: Range;
  /** 0 straight along the direction .. 1 whole sphere. */
  spread: number;
  /** Metres of random offset at birth: on the ground plane, and upwards. */
  area: number;
  rise: number;
  size: Range;
  /** Size at the end of life relative to the start. */
  grow: number;
  drag: number;
  /** m/s2, negative floats up. */
  gravity: number;
  /** Metres of slow swirl. */
  curl: number;
  /** Extra length per m/s. */
  stretch: number;
  /** Turns per second for chips, shards and puffs. */
  spin: number;
  /** Linear rgb at birth and at death. */
  c0: Rgb;
  c1: Rgb;
  /** Own light at birth. For `matter` it fades within the first third. */
  glow: number;
  /** Peak cover for `matter`; brightness left at the end for `light`. */
  alpha: number;
  /** Only blood has it: what flies in its place when the player wants none. */
  dry?: EmitSpec;
}
type Rgb = readonly [number, number, number];
const _c = new Color();
const linear = (hex: number): Rgb => {
  _c.setHex(hex);
  return [_c.r, _c.g, _c.b];
};
type SpecInput = Partial<Omit<EmitSpec, 'c0' | 'c1' | 'batch' | 'shape'>> & { c0: number; c1?: number };
const make = (batch: EmitSpec['batch'], shape: number, s: SpecInput): EmitSpec => ({
  life: [0.3, 0.6], speed: [1, 3], spread: 0.5, area: 0.05, rise: 0, size: [0.03, 0.06], grow: 1, drag: 1.5, gravity: 0, curl: 0, stretch: 0, spin: 0, glow: 0, alpha: 1,
  ...s, batch, shape, c0: linear(s.c0), c1: linear(s.c1 ?? s.c0),
});
export const matter = (shape: number, s: SpecInput): EmitSpec => make('matter', shape, s);
export const glowing = (shape: number, s: SpecInput): EmitSpec => make('light', shape, s);
/** Blood. Without it flies as much ash or wax, as fast and as far, from `dry0` at birth to `dry1`: a blow keeps its weight and only changes its matter. */
export const wet = (shape: number, s: SpecInput, dry0: number, dry1: number): EmitSpec => ({ ...matter(shape, s), dry: matter(shape, { ...s, c0: dry0, c1: dry1 }) });

/** Library shared by the presets. Sizes are half extents in metres. */
export const E = {
  spark: glowing(Light.Spark, { c0: 0xffeecb, c1: 0xffb468, life: [0.16, 0.42], speed: [4, 11], spread: 0.55, size: [0.016, 0.03], grow: 0.3, drag: 3.2, gravity: 9, stretch: 0.9, glow: 9, alpha: 1.5 }),
  ember: glowing(Light.Mote, { c0: 0xffd894, c1: 0xd8803c, life: [0.6, 1.5], speed: [0.4, 2.2], spread: 0.8, area: 0.3, size: [0.022, 0.042], grow: 0.35, drag: 1.6, gravity: -1.1, curl: 0.28, glow: 6, alpha: 1.4 }),
  dangerEmber: glowing(Light.Mote, { c0: 0xffa050, c1: 0xe02808, life: [0.5, 1.4], speed: [0.6, 3], spread: 0.7, area: 0.3, size: [0.024, 0.046], grow: 0.3, drag: 1.4, gravity: -1.2, curl: 0.3, glow: 6.5, alpha: 1.6 }),
  dangerSpark: glowing(Light.Spark, { c0: 0xffc070, c1: 0xff3a10, life: [0.2, 0.5], speed: [4, 10], spread: 0.6, size: [0.018, 0.032], grow: 0.3, drag: 2.6, gravity: 10, stretch: 0.8, glow: 8, alpha: 1.5 }),
  holyMote: glowing(Light.Mote, { c0: 0xfff2cc, c1: 0xf0b45c, life: [0.7, 1.7], speed: [0.2, 1.1], spread: 0.9, area: 0.5, rise: 0.4, size: [0.018, 0.036], grow: 0.4, drag: 1.2, gravity: -0.8, curl: 0.2, glow: 6, alpha: 1.6 }),
  /** What is the hero's own and comes back to him: a flame as pale as gold, far from the red-orange of danger, and what rises from it. Alone the motes would be snow among snow. */
  ownFlame: glowing(Light.Flame, { c0: 0xffe8b4, c1: 0xd6a458, life: [0.35, 0.6], speed: [0.1, 0.5], spread: 0.3, area: 0.05, size: [0.13, 0.21], grow: 0.45, drag: 1.5, gravity: -2.1, spin: 0.15, glow: 1.8, alpha: 0.3 }),
  ownMote: glowing(Light.Mote, { c0: 0xfff2cc, c1: 0xf0b45c, life: [0.6, 1.3], speed: [0.1, 0.5], spread: 0.8, area: 0.16, rise: 0.25, size: [0.022, 0.042], grow: 0.35, drag: 1.2, gravity: -0.9, curl: 0.2, glow: 6, alpha: 1.6 }),
  frostMote: glowing(Light.Mote, { c0: 0xeefaff, c1: 0x92bcd8, life: [0.5, 1.3], speed: [0.3, 1.8], spread: 0.9, area: 0.3, size: [0.016, 0.032], grow: 0.4, drag: 1.8, gravity: 0.5, curl: 0.25, glow: 4.5, alpha: 1 }),
  frostSpark: glowing(Light.Spark, { c0: 0xf4fcff, c1: 0x9ccaea, life: [0.14, 0.36], speed: [4, 10], spread: 0.55, size: [0.015, 0.027], grow: 0.3, drag: 3.4, gravity: 7, stretch: 0.85, glow: 7, alpha: 1.2 }),
  soul: glowing(Light.Wisp, { c0: 0xe8dcff, c1: 0x5a3cb0, life: [0.7, 1.4], speed: [0.8, 2.4], spread: 0.45, area: 0.4, size: [0.045, 0.085], grow: 0.4, drag: 0.8, gravity: -1.4, curl: 0.5, stretch: 1.1, glow: 2.6, alpha: 0.5 }),
  rubyMote: glowing(Light.Mote, { c0: 0xffd8d4, c1: 0xc02848, life: [0.5, 1.1], speed: [0.4, 1.4], spread: 0.6, area: 0.4, size: [0.02, 0.038], grow: 0.4, drag: 1, gravity: -1.6, curl: 0.2, glow: 4.5, alpha: 1 }),
  bileMote: glowing(Light.Mote, { c0: 0xe8e0a8, c1: 0x7a6e2c, life: [0.5, 1.2], speed: [0.3, 1.4], spread: 0.6, area: 0.6, size: [0.02, 0.045], grow: 0.5, drag: 1, gravity: -0.8, curl: 0.2, glow: 1.6, alpha: 0.4 }),
  star: glowing(Light.Star, { c0: 0xfff6e0, c1: 0xffd08c, life: [0.07, 0.11], speed: [0, 0], spread: 0, area: 0, size: [0.5, 0.62], grow: 1.25, glow: 10, alpha: 1 }),
  frostStar: glowing(Light.Star, { c0: 0xf6fdff, c1: 0x8cccf8, life: [0.07, 0.12], speed: [0, 0], spread: 0, area: 0, size: [0.45, 0.6], grow: 1.25, glow: 8, alpha: 1 }),
  umbraSpark: glowing(Light.Spark, { c0: 0xf6f0ff, c1: 0x9c84dc, life: [0.14, 0.36], speed: [4, 10], spread: 0.55, size: [0.015, 0.027], grow: 0.3, drag: 3.4, gravity: 6, stretch: 0.85, glow: 6.5, alpha: 1.2 }),
  umbraStar: glowing(Light.Star, { c0: 0xfaf6ff, c1: 0xb4a0ec, life: [0.07, 0.12], speed: [0, 0], spread: 0, area: 0, size: [0.45, 0.6], grow: 1.25, glow: 7.5, alpha: 1 }),
  fire: glowing(Light.Flame, { c0: 0xffdf9a, c1: 0xb0683a, life: [0.22, 0.42], speed: [0.8, 2.6], spread: 0.6, area: 0.15, size: [0.2, 0.36], grow: 1.8, drag: 3, gravity: -2.4, spin: 0.2, glow: 1.5, alpha: 0.15 }),
  /** Takes the place of `fire` with the switch `tongues`. */
  tongue: glowing(Light.Flame, { c0: 0xffd28a, c1: 0xa85a30, life: [0.2, 0.38], speed: [1.6, 4], spread: 0.45, area: 0.15, size: [0.1, 0.19], grow: 1.3, drag: 3.4, gravity: -3, stretch: 0.55, glow: 1.5, alpha: 0.12 }),
  dangerFire: glowing(Light.Flame, { c0: 0xffa040, c1: 0xb01c08, life: [0.28, 0.55], speed: [0.8, 3], spread: 0.6, area: 0.2, size: [0.24, 0.44], grow: 2, drag: 2.6, gravity: -2.6, spin: 0.2, glow: 1.9, alpha: 0.2 }),

  dust: matter(Matter.Puff, { c0: 0x8e877a, c1: 0x6a665e, life: [0.5, 1.2], speed: [0.9, 3], spread: 0.35, area: 0.2, size: [0.26, 0.52], grow: 2.9, drag: 3.2, gravity: -0.12, spin: 0.1, alpha: 0.46 }),
  smoke: matter(Matter.Puff, { c0: 0x8a6a58, c1: 0x3a3532, life: [0.6, 1.3], speed: [0.4, 1.6], spread: 0.6, area: 0.2, size: [0.22, 0.4], grow: 2.8, drag: 2.2, gravity: -0.8, spin: 0.06, glow: 0.25, alpha: 0.5 }),
  soot: matter(Matter.Puff, { c0: 0x2c1c16, c1: 0x141212, life: [0.7, 1.5], speed: [0.5, 1.8], spread: 0.6, area: 0.3, size: [0.28, 0.5], grow: 2.6, drag: 2, gravity: -0.9, spin: 0.06, alpha: 0.62 }),
  mist: matter(Matter.Puff, { c0: 0xb8dcf2, c1: 0x74a2c6, life: [0.7, 1.5], speed: [0.4, 1.8], spread: 0.3, area: 0.3, size: [0.24, 0.46], grow: 2.6, drag: 2.4, gravity: 0, spin: 0.05, glow: 0.12, alpha: 0.34 }),
  murk: matter(Matter.Puff, { c0: 0x32264e, c1: 0x0e0b18, life: [0.6, 1.4], speed: [0.3, 1.6], spread: 0.5, area: 0.3, size: [0.26, 0.5], grow: 2.4, drag: 2, gravity: -0.5, spin: 0.08, glow: 0.1, alpha: 0.6 }),
  gore: wet(Matter.Puff, { c0: 0x9c0c1c, c1: 0x3a0408, life: [0.15, 0.27], speed: [2, 5], spread: 0.35, area: 0.08, size: [0.16, 0.28], grow: 2.4, drag: 7, gravity: 1.5, spin: 0.2, glow: 0.2, alpha: 0.8 }, 0xe2dacd, 0x5a534c),
  blood: wet(Matter.Drop, { c0: 0x8c0a14, c1: 0x3c0408, life: [0.35, 0.75], speed: [2.5, 7.5], spread: 0.38, area: 0.06, rise: 0.2, size: [0.018, 0.042], grow: 0.8, drag: 0.9, gravity: 13, stretch: 0.35, glow: 0.12, alpha: 0.95 }, 0xd2c8b2, 0x8c826e),
  wax: matter(Matter.Drop, { c0: 0xe8d6a8, c1: 0xb09a6c, life: [0.45, 0.9], speed: [2, 6], spread: 0.6, area: 0.1, rise: 0.3, size: [0.03, 0.065], grow: 0.85, drag: 0.8, gravity: 12, stretch: 0.22, glow: 0.35, alpha: 0.98 }),
  bone: matter(Matter.Chip, { c0: 0xb5aa88, c1: 0x8d8468, life: [0.7, 1.4], speed: [2, 6], spread: 0.6, area: 0.15, rise: 0.4, size: [0.03, 0.075], grow: 0.9, drag: 0.7, gravity: 12, spin: 2.4, alpha: 1 }),
  stone: matter(Matter.Chip, { c0: 0x6a6660, c1: 0x4a4742, life: [0.6, 1.2], speed: [2.5, 6.5], spread: 0.5, area: 0.3, size: [0.03, 0.09], grow: 0.9, drag: 0.6, gravity: 13, spin: 2, alpha: 1 }),
  splinter: matter(Matter.Shard, { c0: 0x6e5236, c1: 0x46331f, life: [0.6, 1.1], speed: [2, 5.5], spread: 0.6, area: 0.2, rise: 0.4, size: [0.05, 0.12], grow: 0.95, drag: 0.7, gravity: 12, spin: 2.2, alpha: 1 }),
  ice: matter(Matter.Shard, { c0: 0xd8f0ff, c1: 0x7fb4da, life: [0.4, 0.9], speed: [2.5, 7], spread: 0.55, area: 0.15, rise: 0.3, size: [0.04, 0.11], grow: 0.7, drag: 1.1, gravity: 11, spin: 1.8, glow: 0.7, alpha: 0.92 }),
  ash: matter(Matter.Chip, { c0: 0x3c3632, c1: 0x1a1716, life: [1.2, 2.6], speed: [0.3, 1.4], spread: 0.9, area: 0.5, rise: 0.8, size: [0.014, 0.034], grow: 0.8, drag: 1.6, gravity: -0.35, curl: 0.4, spin: 0.7, glow: 0.2, alpha: 0.9 }),
} as const;

/** Close: a thin ring that runs inwards and is brightest at its end, so it tells when something comes and not only where. */
export const RingStyle = { Impact: 0, Shock: 1, Flash: 2, Close: 3 } as const;
export interface RingSpec { style: number; mid: Rgb; edge: Rgb; gain: number; from: number }
const ringSpec = (style: number, mid: number, edge: number, gain: number, from: number): RingSpec => ({ style, mid: linear(mid), edge: linear(edge), gain, from });
export const R = {
  gold: ringSpec(RingStyle.Impact, 0xffc684, 0xb48560, 1, 0.3),
  /** Hollow from its first frame, for a blow with the hero in the middle of it: he wears white. */
  goldOpen: ringSpec(RingStyle.Impact, 0xffc684, 0xb48560, 1, 0.6),
  frost: ringSpec(RingStyle.Impact, 0xa6d2ea, 0x4a708e, 0.9, 0.3),
  umbra: ringSpec(RingStyle.Impact, 0xb0a0dc, 0x4c4274, 0.9, 0.3),
  danger: ringSpec(RingStyle.Impact, 0xff4a14, 0x8a1206, 1, 0.3),
  shock: ringSpec(RingStyle.Shock, 0xffd9a0, 0x9a7a5a, 0.5, 0.15),
  frostShock: ringSpec(RingStyle.Shock, 0xcbe8fa, 0x688aa6, 0.5, 0.15),
  umbraShock: ringSpec(RingStyle.Shock, 0xc4b8ec, 0x50487c, 0.5, 0.15),
  dangerShock: ringSpec(RingStyle.Shock, 0xff7a3a, 0xa02008, 0.6, 0.15),
  goldFlash: ringSpec(RingStyle.Flash, 0xffcc88, 0x8a5e44, 0.36, 1),
  frostFlash: ringSpec(RingStyle.Flash, 0xb4d8ec, 0x46667e, 0.36, 1),
  umbraFlash: ringSpec(RingStyle.Flash, 0xb4a6e4, 0x3c345c, 0.36, 1),
  dangerFlash: ringSpec(RingStyle.Flash, 0xff6a24, 0x861404, 0.5, 1),
} as const;

/** What the toll of a standing bell looks like in the light of its rule: the wave, the thin ring before it, the ring that closes on its dead, beads and streaks. */
export interface Toll { wave: RingSpec; thin: RingSpec; call: RingSpec; mote: EmitSpec; streak: EmitSpec; light: number }
const tollOf = (light: number, dark: number): Toll => ({
  wave: ringSpec(RingStyle.Impact, light, dark, 0.62, 0.12),
  thin: ringSpec(RingStyle.Shock, light, dark, 1.5, 0.1),
  call: ringSpec(RingStyle.Close, light, dark, 1, 1.5),
  mote: glowing(Light.Mote, { c0: light, c1: dark, life: [0.4, 0.65], speed: [3.4, 4], spread: 0.05, area: 0.05, size: [0.1, 0.13], grow: 0.7, drag: 2.4, gravity: -0.3, glow: 6, alpha: 1.2 }),
  streak: glowing(Light.Spark, { c0: light, c1: dark, life: [0.24, 0.36], speed: [8, 10], spread: 0.04, area: 0.04, size: [0.04, 0.06], grow: 0.3, drag: 3, stretch: 1, glow: 8, alpha: 1.2 }),
  light,
});
/** By BellRule. */
export const TOLLS: readonly Toll[] = [0x9a8f7a, 0x5a2ca0, 0x14704c, 0x3f86a4].map((dark, rule) => tollOf(BELL_LIGHT[rule]!, dark));

/** What a blow of the hero throws off where it lands, by DamageType. Red-orange never appears here: it means danger. */
export interface Contact { star: EmitSpec; spark: EmitSpec; ring: RingSpec; light: number }
const HOLY: Contact = { star: E.star, spark: E.spark, ring: R.gold, light: 0xffdca0 };
const COLD: Contact = { star: E.frostStar, spark: E.frostSpark, ring: R.frost, light: 0xcfe8ff };
const DARK: Contact = { star: E.umbraStar, spark: E.umbraSpark, ring: R.umbra, light: 0xd4c8ff };
export const contactOf = (type: number): Contact => (type === DamageType.Frost ? COLD : type === DamageType.Shadow ? DARK : HOLY);

const STRIDE = 24;
/** Metres: what starts lower than this comes out of the ground, and a drop deeper than this is no ground. */
const FROM_GROUND = 0.5;
const NAMES = ['pA', 'pB', 'pC', 'pD', 'pE', 'pF'] as const;

class Batch {
  readonly mesh: Mesh;
  private readonly data: Float32Array;
  private readonly buffer: InstancedInterleavedBuffer;
  private readonly geometry = new InstancedBufferGeometry();
  private readonly ranges = [{ start: 0, count: 0 }, { start: 0, count: 0 }];
  private written = 0;
  private flushed = 0;
  private uploaded = 0;
  /** Clock time when the last particle dies. */
  until = -1;

  constructor(readonly cap: number, private readonly key: string, order: number, material: () => MeshBasicNodeMaterial, cells = 1) {
    this.data = new Float32Array(cap * STRIDE);
    this.buffer = new InstancedInterleavedBuffer(this.data, STRIDE, 1);
    const g = this.geometry;
    const quad = new PlaneGeometry(2, 2, cells, cells);
    g.setAttribute('position', quad.getAttribute('position'));
    g.setIndex(quad.index);
    NAMES.forEach((n, i) => g.setAttribute(n, new InterleavedBufferAttribute(this.buffer, 4, i * 4)));
    g.instanceCount = cap;
    this.clear();
    this.mesh = new Mesh(g, acquire(key, material));
    this.mesh.name = key;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = order;
    this.mesh.visible = false;
  }

  /** Reserves the next slot (the oldest one) and returns its offset. */
  next(out: { at: number; data: Float32Array }, end: number): void {
    out.at = (this.written % this.cap) * STRIDE;
    out.data = this.data;
    this.written++;
    if (end > this.until) this.until = end;
  }

  flush(now: number): void {
    this.mesh.visible = now < this.until;
    if (this.written === this.flushed) return;
    const list = this.buffer.updateRanges;
    // An empty list means the renderer consumed the last upload; otherwise extend it.
    if (list.length === 0) this.uploaded = this.flushed;
    this.flushed = this.written;
    list.length = 0;
    const n = Math.min(this.written - this.uploaded, this.cap);
    const start = (this.written - n) % this.cap;
    const head = Math.min(n, this.cap - start);
    const [a, b] = this.ranges as [{ start: number; count: number }, { start: number; count: number }];
    a.start = start * STRIDE;
    a.count = head * STRIDE;
    list.push(a);
    if (head < n) {
      b.start = 0;
      b.count = (n - head) * STRIDE;
      list.push(b);
    }
    this.buffer.needsUpdate = true;
  }

  clear(): void {
    for (let i = 0; i < this.cap; i++) {
      this.data[i * STRIDE + 3] = -1000;
      this.data[i * STRIDE + 7] = 0.001;
    }
    this.written += this.cap;
    this.until = -1;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    release(this.key);
  }
}

/** Squares per side of a ring, which has to ride over the bumps of the ground. */
const RING_CELLS = 12;
const slot = { at: 0, data: new Float32Array(0) };

export class Particles {
  readonly object = new Group();
  /** Own clock: runs with the effects and can be stepped by tools. */
  private readonly clock = uniform(0);
  private readonly matter: Batch;
  private readonly light: Batch;
  private readonly rings: Batch;

  constructor() {
    const t = this.clock as unknown as F;
    this.matter = new Batch(1408, 'fx:matter', Order.smoke, () => matterMaterial(t));
    this.light = new Batch(2560, 'fx:light', Order.particles, () => lightMaterial(t));
    this.rings = new Batch(128, 'fx:rings', Order.ground + 5, () => ringMaterial(t), RING_CELLS);
    this.object.name = 'particles';
    this.object.add(this.rings.mesh, this.matter.mesh, this.light.mesh);
  }

  get time(): number {
    return this.clock.value;
  }

  emit(s: EmitSpec, x: number, y: number, z: number, n: number, dx: number, dy: number, dz: number, scale: number): void {
    if (s === E.fire && LOOKS.tongues) s = E.tongue;
    const b = s.batch === 'light' ? this.light : this.matter;
    const len = Math.hypot(dx, dy, dz) || 1;
    const now = this.clock.value;
    for (let i = 0; i < n; i++) {
      // Random direction on the sphere, blended towards the wanted one.
      const cy = rng.next() * 2 - 1;
      const a = rng.next() * TAU;
      const sy = Math.sqrt(1 - cy * cy);
      const k = 1 - s.spread;
      let vx = (dx / len) * k + sy * Math.sin(a) * s.spread;
      let vy = (dy / len) * k + cy * s.spread;
      let vz = (dz / len) * k + sy * Math.cos(a) * s.spread;
      const speed = rng.range(s.speed[0], s.speed[1]) * Math.sqrt(scale) / (Math.hypot(vx, vy, vz) || 1);
      vx *= speed;
      vy *= speed;
      vz *= speed;
      const pr = Math.sqrt(rng.next()) * s.area * scale;
      const pa = rng.next() * TAU;
      const px = x + Math.sin(pa) * pr;
      const pz = z + Math.cos(pa) * pr;
      // What a blow tears out of the ground needs ground: none of it starts in the air beyond a cliff.
      if (y < FROM_GROUND && groundAt(px, pz) < -FROM_GROUND) continue;
      const life = rng.range(s.life[0], s.life[1]);
      const size = rng.range(s.size[0], s.size[1]) * scale;
      b.next(slot, now + life);
      const d = slot.data;
      const o = slot.at;
      d[o] = px;
      d[o + 1] = y + rng.next() * s.rise * scale;
      d[o + 2] = pz;
      d[o + 3] = now;
      d[o + 4] = vx;
      d[o + 5] = vy;
      d[o + 6] = vz;
      d[o + 7] = life;
      d[o + 8] = size;
      d[o + 9] = size * s.grow;
      d[o + 10] = Math.max(0.05, s.drag);
      d[o + 11] = s.gravity;
      d[o + 12] = s.shape;
      d[o + 13] = s.stretch;
      d[o + 14] = s.curl;
      d[o + 15] = rng.next();
      d[o + 16] = s.c0[0];
      d[o + 17] = s.c0[1];
      d[o + 18] = s.c0[2];
      d[o + 19] = s.glow;
      d[o + 20] = s.c1[0];
      d[o + 21] = s.c1[1];
      d[o + 22] = s.c1[2];
      d[o + 23] = s.batch === 'light' ? s.alpha : s.alpha + (s.spin > 0 ? Math.floor(s.spin * 10) * 2 : 0);
    }
  }

  ring(s: RingSpec, x: number, y: number, z: number, radius: number, life: number, yaw: number, gain: number): void {
    const now = this.clock.value;
    this.rings.next(slot, now + life);
    const d = slot.data;
    const o = slot.at;
    d.fill(0, o, o + STRIDE);
    d[o] = x;
    d[o + 1] = y;
    d[o + 2] = z;
    d[o + 3] = now;
    d[o + 4] = radius;
    d[o + 5] = s.from;
    d[o + 6] = yaw;
    d[o + 7] = life;
    d[o + 8] = s.style;
    d[o + 9] = s.gain * gain;
    d[o + 10] = rng.next();
    for (let i = 0; i < 3; i++) {
      d[o + 16 + i] = s.mid[i]!;
      d[o + 20 + i] = s.edge[i]!;
    }
  }

  update(dt: number): void {
    this.clock.value += dt;
    const now = this.clock.value;
    this.matter.flush(now);
    this.light.flush(now);
    this.rings.flush(now);
  }

  /** Forces the draws on while the warm-up renders. */
  warm(on: boolean): void {
    this.matter.mesh.visible = this.light.mesh.visible = this.rings.mesh.visible = on;
  }

  /** Kills everything (level change, scrubbing tools). */
  clear(): void {
    this.matter.clear();
    this.light.clear();
    this.rings.clear();
  }

  dispose(): void {
    this.object.removeFromParent();
    this.matter.dispose();
    this.light.dispose();
    this.rings.dispose();
  }
}

// ---------------------------------------------------------------- shaders

const at = (name: (typeof NAMES)[number]): V4 => attribute(name, 'vec4') as unknown as V4;

interface Motion { clip: V4; world: V3; age: F; life: F; q: V2; seed: F }

/** Position, velocity stretch and billboard. `spin` in turns per second. */
function motion(clock: F, spin: F): Motion {
  const [a, b, c, d] = [at('pA'), at('pB'), at('pC'), at('pD')];
  const age = clock.sub(a.w) as F;
  const t = age.div(b.w) as F;
  const drag = c.z;
  const decay = age.mul(drag).negate().exp();
  const run = decay.oneMinus().div(drag);
  const fall = c.w.mul(age.sub(run)).div(drag);
  const swirl = vec3(age.mul(3.1).add(d.w.mul(41)).sin(), age.mul(2.3).add(d.w.mul(73)).sin().mul(0.4), age.mul(2.7).add(d.w.mul(57)).cos()).mul(d.z).mul(age.mul(1.5).min(1));
  const p = a.xyz.add(b.xyz.mul(run)).add(swirl).sub(vec3(0, fall, 0)) as V3;
  const landed = p.y.lessThan(0.05).and(c.w.greaterThan(0));
  const vel = select(landed, vec3(0.001, 0, 0), b.xyz.mul(decay).sub(vec3(0, c.w.mul(run), 0))) as V3;
  const world = vec3(p.x, max(p.y, 0.05), p.z);
  const eye = cameraViewMatrix.mul(vec4(world, 1)).xyz as V3;
  const v = cameraViewMatrix.mul(vec4(vel, 0)).xy as V2;
  const speed = v.length();
  const size = mix(c.x, c.y, t.clamp(0, 1).oneMinus().pow(2).oneMinus()) as F;
  const turn = d.w.mul(TAU).add(age.mul(spin).mul(TAU).mul(select(d.w.greaterThan(0.5), float(1), float(-1))));
  const dir = select(d.y.greaterThan(0), v.div(max(speed, 0.001)), vec2(turn.sin(), turn.cos())) as V2;
  const long = size.mul(d.y.mul(speed).add(1));
  const off = dir.mul(positionGeometry.y.mul(long)).add(vec2(dir.y, dir.x.negate()).mul(positionGeometry.x.mul(size)));
  // Pulled towards the camera by its own size, so soft quads do not cut into the floor.
  const near = eye.z.add(size.mul(0.9).min(0.5));
  const scale = near.div(eye.z);
  const clip = cameraProjectionMatrix.mul(vec4(eye.xy.add(off).mul(scale), near, 1));
  const dead = t.lessThan(0).or(t.greaterThanEqual(1));
  return { world, clip: select(dead, vec4(0, 0, 2, 1), clip) as V4, age, life: varying(t) as unknown as F, q: varying(positionGeometry.xy) as unknown as V2, seed: varying(d.w) as unknown as F };
}

function lightMaterial(clock: F): MeshBasicNodeMaterial {
  const m = motion(clock, float(0.2) as F);
  const kind = varying(at('pD').x) as unknown as F;
  const tint = varying(mix(at('pE').xyz, at('pF').xyz, m.age.div(at('pB').w).clamp(0, 1))) as unknown as V3;
  const power = varying(mix(at('pE').w, at('pF').w, m.age.div(at('pB').w).clamp(0, 1))) as unknown as F;
  const { q, life, seed } = m;
  const d2 = q.dot(q) as F;
  const d = q.length() as F;
  const rim = ss(1, 0.72, d);
  const along = q.y.mul(0.5).add(0.5) as F;
  const spark = q.x.mul(q.x).mul(-7).exp().mul(q.y.mul(q.y).oneMinus().max(0).pow(1.5)).mul(along.mul(0.8).add(0.2)) as F;
  const mote = d2.mul(-5).exp().mul(0.55).add(d2.mul(-34).exp()).mul(rim) as F;
  const flare = q.x.abs().mul(-22).exp().mul(q.y.abs().mul(-3.4).exp()).add(q.y.abs().mul(-22).exp().mul(q.x.abs().mul(-3.4).exp())).add(d2.mul(-26).exp()).add(d2.mul(-6).exp().mul(0.22)).mul(rim) as F;
  const tail = q.x.div(along.mul(0.8).add(0.12)) as F;
  const wisp = tail.mul(tail).mul(-3.2).exp().mul(ss(0, 0.75, along)).mul(ss(1, 0.86, along)).mul(0.8) as F;
  const n = noise(q.mul(0.3).add(vec2(seed.mul(7.3), seed.mul(3.1).sub(life.mul(0.22))))).toVar();
  // Fire is mostly holes: hot sheets where the ridges of the noise are, nothing between them.
  // One that flies narrows to a point in front.
  const pointed = vec2(q.x.div(mix(float(1), along.mul(-0.85).add(1), varying(at('pD').y).greaterThan(0).select(float(1), float(0)))), q.y).length() as F;
  const flame = ss(0.1, 1.15, pointed.oneMinus().mul(0.9).add(n.r.sub(0.5).mul(1.5)).add(n.b.sub(0.4).mul(1.3)).sub(life.mul(0.8)).add(0.1)).mul(ss(1, 0.4, pointed)) as F;
  const shape = select(kind.lessThan(0.5), spark, select(kind.lessThan(1.5), mote, select(kind.lessThan(2.5), flare, select(kind.lessThan(3.5), wisp, flame)))) as F;
  const fade = ss(1, 0.55, life).mul(ss(-0.01, 0.04, life));
  // The brightest part of every particle goes to white, the tint stays at its edge.
  const hot = shape.pow(2.2).mul(life.mul(1.1).oneMinus().max(0.15)).mul(select(kind.greaterThan(3.5), float(0.1), float(0.85)));
  // Flames instead deepen towards their edge: a sum of pale quads would end as a white cloud.
  const depth = select(kind.greaterThan(3.5), mix(vec3(0.62, 0.26, 0.14), vec3(1), ss(0.1, 0.8, shape)), vec3(1));
  return blended({ glow: mix(tint, vec3(1), hot).mul(depth).mul(shape).mul(power).mul(fade) as V3 }, null, m.clip);
}

function matterMaterial(clock: F): MeshBasicNodeMaterial {
  const packed = at('pF').w;
  const spin = packed.mul(0.5).floor().mul(0.1) as F;
  const m = motion(clock, spin);
  const cover = varying(packed.sub(packed.mul(0.5).floor().mul(2))) as unknown as F;
  const kind = varying(at('pD').x) as unknown as F;
  const tint = varying(mix(at('pE').xyz, at('pF').xyz, m.age.div(at('pB').w).clamp(0, 1))) as unknown as V3;
  const own = varying(at('pE').w) as unknown as F;
  const tumble = varying(m.age.mul(spin).mul(5).add(at('pD').w.mul(9)).cos()) as unknown as F;
  const { q, life, seed } = m;
  const d = q.length() as F;
  const n = noise(q.mul(0.24).add(vec2(seed.mul(5.7), seed.mul(9.1).sub(life.mul(0.07))))).toVar();
  // Torn by two noises and eaten away with age; the wide ramp keeps the silhouette soft.
  const puff = ss(0, 1.05, d.oneMinus().mul(1.15).add(n.r.sub(0.5).mul(1.5)).add(n.b.sub(0.5).mul(0.7)).sub(life.mul(0.55)).add(0.12)).mul(ss(1, 0.35, d)) as F;
  const drop = ss(1, 0.6, d) as F;
  // Tumbling flat bits: narrow the outline instead of rotating a real solid.
  const wide = q.x.div(tumble.abs().mul(0.75).add(0.25)) as F;
  const chip = ss(0.9, 0.76, max(wide.abs().mul(0.86).add(q.y.abs().mul(0.5)), q.y.abs().add(wide.mul(seed.sub(0.5))).abs())) as F;
  const shard = ss(1, 0.82, wide.abs().mul(3.4).add(q.y.abs())) as F;
  const isPuff = kind.lessThan(0.5);
  const isDrop = kind.lessThan(1.5);
  const shape = select(isPuff, puff, select(isDrop, drop, select(kind.lessThan(2.5), chip, shard))) as F;
  const facet = select(wide.add(q.y.mul(0.3)).greaterThan(0), float(1.25), float(0.6));
  const shade = select(isPuff, q.y.mul(0.3).add(n.r.mul(0.9)).add(n.b.mul(0.3)).add(0.2), select(isDrop, q.y.add(q.x).mul(0.4).add(0.9), facet.mul(tumble.mul(0.3).add(0.9)))) as F;
  const fade = select(isPuff, life.oneMinus().pow(1.3).mul(ss(0, 0.08, life)), ss(1, 0.8, life));
  const alpha = shape.mul(cover).mul(fade) as F;
  const flash = select(isPuff, ss(0.36, 0, life), life.mul(0.6).oneMinus());
  const glint = select(kind.greaterThan(2.5), tumble.max(0).pow(12).mul(3).add(0.5), float(1));
  return blended({ body: tint.mul(shade) as V3, alpha, light: litAt(m.world), glow: tint.mul(own).mul(flash).mul(shape).mul(fade).mul(shade).mul(glint) as V3 }, null, m.clip);
}

/**
 * Flat rings. `Impact` follows the reference frame by frame: a white disc for two frames, a thick gold ring for two, an
 * orange one for three, then dusty rose haze, all inside 0.2 s.
 */
function ringMaterial(clock: F): MeshBasicNodeMaterial {
  const [a, b, c] = [at('pA'), at('pB'), at('pC')];
  const t = clock.sub(a.w).div(b.w) as F;
  const REACH = 1.7;
  const local = rotY(vec3(positionGeometry.x, 0, positionGeometry.y.negate()).mul(b.x.mul(REACH)) as V3, b.z);
  const flat = a.xyz.add(local).toVar();
  const eye = cameraViewMatrix.mul(vec4(flat.add(vec3(0, groundUnder(flat.xz as V2), 0)), 1)).xyz as V3;
  const near = eye.add(normalize(eye).mul(-0.16));
  const dead = t.lessThan(0).or(t.greaterThanEqual(1));
  const clip = select(dead, vec4(0, 0, 2, 1), cameraProjectionMatrix.mul(vec4(near, 1))) as V4;

  const q = varying(positionGeometry.xy.mul(REACH)) as unknown as V2;
  const life = varying(t.clamp(0, 1)) as unknown as F;
  const style = varying(c.x) as unknown as F;
  const gain = varying(c.y) as unknown as F;
  const from = varying(b.y) as unknown as F;
  const seed = varying(c.z) as unknown as F;
  const mid = varying(at('pE').xyz) as unknown as V3;
  const edge = varying(at('pF').xyz) as unknown as V3;
  const r = q.length() as F;
  const n = noise(q.mul(0.21).add(seed.mul(vec2(3.7, 8.3)))).toVar();
  const rough = n.r.sub(0.5).mul(0.16);

  const open = life.oneMinus().pow(2.4).oneMinus();
  const at0 = mix(from, float(1), open) as F;
  // A ring that starts at half its size or more is hollow from its first frame: whoever stands in it stays to be seen.
  const hollow = ss(0.4, 0.5, from);
  const band = mix(mix(float(0.34), float(0.13), hollow), float(0.055), ss(0, 0.6, life)) as F;
  const x = r.add(rough.mul(life)).sub(at0) as F;
  // Crisp towards the centre, long soft falloff outwards.
  const ringShape = select(x.lessThan(0), sq(x.div(band) as F).negate().exp(), x.div(band.mul(0.85)).negate().exp()) as F;
  const disc = ss(at0.add(0.12), at0.sub(0.2), r).mul(ss(0.2, 0.06, life)).mul(hollow.oneMinus());
  const cool = life.oneMinus();
  const impact = ringShape.add(disc).mul(cool.pow(1.25)) as F;
  const outer = r.sub(at0).max(0).mul(-5.5).exp().mul(ss(1.65, 1, r)).mul(cool.pow(1.6)).mul(0.17) as F;
  const heat = impact.mul(mix(float(1.25), float(0.42), ss(0.04, 0.6, life))) as F;

  const thin = line(r.add(rough.mul(0.5)), mix(from, float(1), life.oneMinus().pow(3).oneMinus()) as F, mix(float(0.07), float(0.02), life) as F).mul(n.b.mul(0.8).add(0.4)).mul(cool.pow(1.5)) as F;
  const close = line(r, mix(from, float(0.45), life) as F, mix(float(0.035), float(0.06), life) as F).mul(ss(0, 0.12, life)).mul(ss(1, 0.93, life)).mul(life.mul(0.55).add(0.3)) as F;
  const flash = r.mul(r).mul(-3.2).exp().mul(cool.pow(2)).mul(ss(1.65, 1.1, r)) as F;
  const h = select(style.lessThan(0.5), heat, select(style.lessThan(1.5), thin, select(style.lessThan(2.5), flash.mul(0.55), close))) as F;
  const halo = select(style.lessThan(0.5), outer, float(0)) as F;
  const colour = mix(edge, mid, ss(0.12, 0.5, h)).mul(h.mul(2.4)).add(mid.mul(ss(0.35, 0.8, h)).mul(2)).add(vec3(1, 0.93, 0.78).mul(ss(0.62, 1.05, h)).mul(9)).add(edge.mul(halo).mul(1.6));
  return blended({ glow: colour.mul(gain).mul(ss(1.68, 1.4, r)) as V3 }, null, clip, varying(flat.xz) as unknown as V2);
}
