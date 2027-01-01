import { type Color, type Light, Lighting, type LightingNode, LightsNode, type Node, type NodeBuilder, PointLight, type Scene, SpotLight } from 'three/webgpu';
import { cameraViewMatrix, Fn, If, Loop, positionWorld, vec3, vec4 } from 'three/tsl';
import type { LightDef, LightKind } from '@/contracts/level';
import { clamp01 } from '../core/math';
import type { LightPool } from './types';
import { FIXTURES, FLASHES, HERO_SHADOW_LAYER, POOL_COL, POOL_POS, U, poolCol, poolPos } from './uniforms';

/** intensity in candela, radius in metres (hard cut-off), flicker as a fraction of the intensity. */
export const LIGHT_DEFAULTS: Readonly<Record<LightKind, { color: number; intensity: number; radius: number; flicker: number }>> = {
  brazier: { color: 0xffc294, intensity: 16, radius: 9, flicker: 0.14 },
  torch: { color: 0xffa860, intensity: 6, radius: 9, flicker: 0.12 },
  candles: { color: 0xffca98, intensity: 3.4, radius: 4, flicker: 0.08 },
  fire: { color: 0xff7a30, intensity: 24, radius: 8.5, flicker: 0.32 },
  moonshaft: { color: 0xd5d8a8, intensity: 15, radius: 6, flicker: 0 },
  crystal: { color: 0x7fb0a6, intensity: 9, radius: 7, flicker: 0.05 },
};

/** Share of a pooled light that arrives at distance `d`: the fall-off of a real three.js point light. */
const reach = (d: Node<'float'>, invRadius: Node<'float'>): Node<'float'> => d.mul(invRadius).pow(4).oneMinus().clamp().pow(2).div(d.mul(d).max(0.35));

/**
 * Light on a small unlit thing (flake, mote, smoke puff) at `p`: ambient plus every pooled light and the hero light.
 * Meant for vertex stages; no shadows.
 */
export const pooledLight = (p: Node<'vec3'>): Node<'vec3'> => {
  let sum: Node<'vec3'> = U.ambient.rgb;
  for (let i = 0; i < POOL_POS.length; i++) {
    const l = poolPos.element(i);
    sum = sum.add(poolCol.element(i).mul(reach(l.xyz.sub(p).length(), l.w)));
  }
  return sum;
};

/** Irradiance of fixtures and flashes on level ground at `p`, for vertex stages of flat things on the floor. */
export const pooledFloorLight = (p: Node<'vec3'>): Node<'vec3'> => {
  let sum: Node<'vec3'> = vec3(0);
  for (let i = 0; i < FIXTURES + FLASHES; i++) {
    const l = poolPos.element(i);
    const to = l.xyz.sub(p).toVar();
    const d = to.length().toVar();
    sum = sum.add(poolCol.element(i).mul(reach(d, l.w)).mul(to.y.div(d).max(0)));
  }
  return sum;
};

const FADE_IN = 3.2;
const FADE_OUT = 4.5;
/** A light that is on keeps its slot until a challenger is this much closer, metres. Stops flip-flopping. */
const STICKY = 1.6;
/** Fixtures whose pool cannot reach the screen are ignored. Half extents of the visible ground plus its far bias. */
const VIEW_X = 13.5;
const VIEW_Z = 10;
const VIEW_BIAS = -2;
const RISE = 0.025;
/** While the light gathers round the hero (U.gather), lamps lose this share of theirs: none within the first distance, all of it from the second on, metres. */
export const FAR_LAMPS = { share: 0.5, from: 5, to: 9 } as const;

interface Slot { light: PointLight; at: number; level: number }
interface Flash { light: PointLight; t: number; life: number; peak: number }

/**
 * Chooses which fixtures get a real light. Pure and allocation-free: writes the indices of the best `out.length`
 * fixtures into `out` (-1 = none). `on` marks fixtures that hold a slot already.
 */
export function pickFixtures(defs: readonly LightDef[], hx: number, hz: number, on: Uint8Array, out: Int16Array, score: Float32Array): void {
  out.fill(-1);
  score.fill(Infinity);
  const last = out.length - 1;
  for (let i = 0; i < defs.length; i++) {
    const d = defs[i]!;
    const r = d.radius ?? LIGHT_DEFAULTS[d.kind].radius;
    const dx = Math.abs(d.x - hx);
    const dz = Math.abs(d.z - hz - VIEW_BIAS);
    if (dx > VIEW_X + r || dz > VIEW_Z + r) continue;
    // Big lights win over candles at the same distance: they are missed first.
    const s = Math.hypot(d.x - hx, d.z - hz) - r * 0.6 - (on[i] ? STICKY : 0);
    if (s >= score[last]!) continue;
    let k = last;
    while (k > 0 && score[k - 1]! > s) {
      score[k] = score[k - 1]!;
      out[k] = out[k - 1]!;
      k--;
    }
    score[k] = s;
    out[k] = i;
  }
}

/** Flame flicker around 1: slow breathing, quick jitter and rare dips. `seed` decorrelates fixtures. */
export function flicker(time: number, seed: number, amount: number): number {
  const a = Math.sin(time * 9.1 + seed * 7.3) * 0.4 + Math.sin(time * 21.7 + seed * 3.1) * 0.28 + Math.sin(time * 3.3 + seed) * 0.32;
  const dip = Math.max(0, Math.sin(time * 1.7 + seed * 5.7) * Math.sin(time * 6.1 + seed * 2.3) - 0.72) * 2.4;
  return 1 + (a * 0.8 - dip) * amount;
}

/** FIXTURES + FLASHES point lights for the whole game; the count never changes, so materials never recompile. */
export class PooledLights implements LightPool {
  private readonly slots: Slot[] = [];
  private readonly flashes: Flash[] = [];
  private defs: readonly LightDef[] = [];
  private on = new Uint8Array(0);
  private readonly best = new Int16Array(FIXTURES);
  private readonly score = new Float32Array(FIXTURES);
  /** A new level starts lit instead of fading in. */
  private fresh = false;
  /** Factor on all fixtures, from the mood. */
  power = 1;

  constructor(private readonly scene: Scene) {
    for (let i = 0; i < FIXTURES + FLASHES; i++) {
      const light = new PointLight(0xffffff, 0, 8, 2);
      light.name = i < FIXTURES ? `fixture ${i}` : `flash ${i - FIXTURES}`;
      light.position.set(0, -100, 0);
      scene.add(light);
      if (i < FIXTURES) this.slots.push({ light, at: -1, level: 0 });
      else this.flashes.push({ light, t: 1, life: 1, peak: 0 });
    }
  }

  setStatic(lights: readonly LightDef[]): void {
    this.defs = lights;
    this.on = new Uint8Array(lights.length);
    this.fresh = true;
    for (const s of this.slots) {
      s.at = -1;
      s.level = 0;
      s.light.intensity = 0;
    }
  }

  /** Takes a dead slot, or the one that is dimmest right now, so a running flash never cuts off visibly. */
  flash(x: number, y: number, z: number, color: number, intensity: number, radius: number, life: number): void {
    let f = this.flashes[0]!;
    for (let i = 1; i < FLASHES; i++) if (this.flashes[i]!.light.intensity < f.light.intensity) f = this.flashes[i]!;
    f.light.position.set(x, y, z);
    f.light.color.setHex(color);
    f.light.distance = radius;
    f.t = 0;
    f.life = Math.max(life, RISE * 2);
    f.peak = intensity * U.flashes.value;
    f.light.intensity = f.peak * 0.5;
  }

  update(hx: number, hz: number, time: number, dt: number): void {
    for (let i = 0; i < FLASHES; i++) {
      const f = this.flashes[i]!;
      f.t += dt;
      const fall = clamp01(1 - (f.t - RISE) / (f.life - RISE));
      f.light.intensity = f.peak * (f.t < RISE ? 0.5 + (0.5 * f.t) / RISE : fall * fall);
      this.share(FIXTURES + i, f.light);
    }
    pickFixtures(this.defs, hx, hz, this.on, this.best, this.score);
    for (let i = 0; i < FIXTURES; i++) {
      const s = this.slots[i]!;
      if (s.at >= 0) {
        let wanted = false;
        for (let k = 0; k < FIXTURES; k++) if (this.best[k] === s.at) wanted = true;
        s.level = clamp01(s.level + (wanted ? FADE_IN : -FADE_OUT) * dt);
        if (s.level === 0 && !wanted) {
          this.on[s.at] = 0;
          s.at = -1;
        }
      }
      if (s.at < 0) this.claim(s);
      if (s.at < 0) {
        s.light.intensity = 0;
      } else {
        const d = this.defs[s.at]!;
        const base = LIGHT_DEFAULTS[d.kind];
        const ease = s.level * s.level * (3 - 2 * s.level);
        s.light.intensity = (d.intensity ?? base.intensity) * this.power * ease * flicker(time, s.at, base.flicker)
          * (1 - FAR_LAMPS.share * U.gather.value * clamp01((Math.hypot(d.x - hx, d.z - hz) - FAR_LAMPS.from) / (FAR_LAMPS.to - FAR_LAMPS.from)));
        // A flame moves a little, which makes its highlights and long shadows live.
        s.light.position.x = d.x + Math.sin(time * 7.7 + s.at) * 0.03 * Math.sign(base.flicker);
        s.light.position.y = d.y + Math.sin(time * 11.3 + s.at * 2.1) * 0.04 * Math.sign(base.flicker);
      }
      this.share(i, s.light);
    }
    this.fresh = false;
  }

  dispose(): void {
    for (const s of this.slots) this.scene.remove(s.light);
    for (const f of this.flashes) this.scene.remove(f.light);
    for (const v of POOL_COL) v.set(0, 0, 0);
  }

  private claim(s: Slot): void {
    for (let k = 0; k < FIXTURES; k++) {
      const want = this.best[k]!;
      if (want < 0) return;
      if (this.on[want]) continue;
      const d = this.defs[want]!;
      const base = LIGHT_DEFAULTS[d.kind];
      this.on[want] = 1;
      s.at = want;
      s.level = this.fresh ? 1 : 0;
      s.light.position.set(d.x, d.y, d.z);
      s.light.color.setHex(d.color ?? base.color);
      s.light.distance = d.radius ?? base.radius;
      return;
    }
  }

  private share(i: number, l: PointLight): void {
    // A dark light reaches nothing, so that PooledLightsNode skips it.
    POOL_POS[i]!.set(l.position.x, l.position.y, l.position.z, l.intensity > 0 ? 1 / l.distance : 1);
    POOL_COL[i]!.set(l.color.r, l.color.g, l.color.b).multiplyScalar(l.intensity);
  }
}

/**
 * Fixtures and flashes as one loop that skips every light out of reach. For WebGL2, which has no compute shader to sort
 * them into clusters: a full shader term for each of the twelve costs a third of the frame there. Same result as
 * three's point light.
 */
class PooledLightsNode extends LightsNode {
  static get type(): string {
    return 'PooledLightsNode';
  }
  private readonly others: Light[] = [];

  override setLights(lights: Light[]): this {
    this.others.length = 0;
    for (const l of lights) if (!(l as PointLight).isPointLight) this.others.push(l);
    return super.setLights(lights);
  }

  override getBuiltinLights(): Light[] {
    return this.others;
  }

  override setupLights(builder: NodeBuilder, lightNodes: LightingNode[]): void {
    const { reflectedLight } = builder.context as unknown as { reflectedLight: Record<'directDiffuse' | 'directSpecular', Node<'vec3'>> };
    // Declared outside of the loop, or its results would stay in there.
    reflectedLight.directDiffuse.toStack();
    reflectedLight.directSpecular.toStack();
    super.setupLights(builder, lightNodes);
    Fn(() => {
      Loop(FIXTURES + FLASHES, ({ i }) => {
        const l = poolPos.element(i).toVar();
        const to = l.xyz.sub(positionWorld).toVar();
        const d = to.length().toVar();
        If(d.mul(l.w).lessThan(1), () => {
          const fall = d.mul(l.w).pow(4).oneMinus().pow(2).div(d.mul(d).max(0.01));
          this.setupDirectLight(builder, this, { lightDirection: cameraViewMatrix.mul(vec4(to.div(d), 0)).xyz, lightColor: poolCol.element(i).mul(fall) });
        });
      });
    }, 'void')();
  }
}

export class PooledLighting extends Lighting {
  override createNode(lights: Light[] = []): LightsNode {
    return new PooledLightsNode().setLights(lights);
  }
}

/**
 * The light the hero carries: a wide soft cone from above and slightly behind, with the height and strength of the zone
 * recipe. It casts the radial shadows of the enemies that surround him.
 */
export const HERO_LIGHT = { angle: 1.2, penumbra: 0.2, radius: 17, shadowNear: 1 } as const;

export class HeroLight {
  readonly light = new SpotLight(0xffffff, 10, HERO_LIGHT.radius, HERO_LIGHT.angle, HERO_LIGHT.penumbra, 2);

  constructor(private readonly scene: Scene) {
    const { light } = this;
    light.name = 'hero light';
    light.castShadow = true;
    light.shadow.camera.near = HERO_LIGHT.shadowNear;
    light.shadow.camera.layers.set(HERO_SHADOW_LAYER);
    light.shadow.bias = -0.002;
    light.shadow.normalBias = 0.04;
    light.shadow.radius = 2.2;
    // Never fully black: the floor around the hero stays readable inside a dense pack.
    light.shadow.intensity = 0.82;
    scene.add(light, light.target);
  }

  update(hx: number, hz: number, height: number, behind: number, color: Color, intensity: number): void {
    const { light } = this;
    light.position.set(hx, height, hz - behind);
    light.target.position.set(hx, 0, hz - behind);
    light.color.copy(color);
    light.intensity = intensity;
    POOL_POS[FIXTURES + FLASHES]!.set(hx, height, hz - behind, 1 / HERO_LIGHT.radius);
    POOL_COL[FIXTURES + FLASHES]!.set(color.r, color.g, color.b).multiplyScalar(intensity);
  }

  dispose(): void {
    this.light.dispose();
    this.scene.remove(this.light, this.light.target);
  }
}
