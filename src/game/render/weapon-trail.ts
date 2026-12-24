import {
  AddEquation, BufferAttribute, Color, CustomBlending, DoubleSide, DynamicDrawUsage, InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial, OneFactor, OneMinusSrcAlphaFactor,
  type Node, type Object3D, type Vector3,
} from 'three/webgpu';
import { attribute, float, mrt, smoothstep, texture, uniform, vec2, vec4 } from 'three/tsl';
import { NOISE } from './uniforms';

type F = Node<'float'>;

/** Blade positions kept, and ribbon segments drawn between two of them. */
const HISTORY = 14;
const SUB = 5;
const RINGS = (HISTORY - 1) * SUB + 1;
/** Vertices from grip side to beyond the tip. */
const ACROSS = 3;
/** The ribbon reaches beyond the tip: the edge of the cut, not of the steel. */
const REACH = 1.28;
/** Seconds a blade position stays visible (reference: 0.1-0.2 s after the active window). */
export const TRAIL_LIFE = 0.16;

export interface TrailLook {
  core: Color;
  edge: Color;
  smoke: Color;
}

/** Catmull-Rom through b and c at t. */
const spline = (a: number, b: number, c: number, d: number, t: number): number =>
  0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);

/**
 * Ribbon swept by the blade. A swing passes in three or four frames, so the recorded positions are joined by splines.
 * The blend factors expect premultiplied colour, which lets one draw add light (hot core) and cover the background (smoke edge).
 */
export class WeaponTrail {
  readonly mesh: Mesh;
  /** One instance, or none: an empty draw range is an invalid draw for WebGPU, zero instances are not. */
  private readonly geometry = new InstancedBufferGeometry();
  private readonly material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide });
  private readonly position = new BufferAttribute(new Float32Array(RINGS * ACROSS * 3), 3).setUsage(DynamicDrawUsage);
  /** Age 0..1, position across the blade 0..1, strength. */
  private readonly param = new BufferAttribute(new Float32Array(RINGS * ACROSS * 3), 3).setUsage(DynamicDrawUsage);
  /** Newest first: base xyz, tip xyz, age, strength. */
  private readonly hist = new Float32Array(HISTORY * 8);
  private used = 0;
  private live = false;
  private readonly uSeed = uniform(0);
  private readonly uCore = uniform(new Color(1, 0.9, 0.7));
  private readonly uEdge = uniform(new Color(1, 0.45, 0.12));
  private readonly uSmoke = uniform(new Color(0.1, 0.08, 0.07));

  constructor(parent: Object3D) {
    const index: number[] = [];
    for (let r = 0; r < RINGS - 1; r++) for (let a = 0; a < ACROSS - 1; a++) {
      const i = r * ACROSS + a;
      index.push(i, i + 1, i + ACROSS, i + 1, i + ACROSS + 1, i + ACROSS);
    }
    this.geometry.setIndex(index);
    this.geometry.setAttribute('position', this.position);
    this.geometry.setAttribute('aTrail', this.param);
    this.geometry.instanceCount = 0;

    const m = this.material;
    m.name = 'weapon trail';
    m.blending = CustomBlending;
    m.blendEquation = AddEquation;
    m.blendSrc = OneFactor;
    m.blendDst = OneMinusSrcAlphaFactor;
    m.fog = false;
    const v = attribute('aTrail', 'vec3') as unknown as Node<'vec3'>;
    const age = v.x as F;
    const across = v.y as F;
    const strength = v.z as F;
    // Fine lines along the sweep: the noise is stretched over age and dense across the blade.
    const streak = (texture(NOISE, vec2(age.mul(0.09).add(this.uSeed), across.mul(0.55))) as unknown as Node<'vec4'>).b;
    const lines = smoothstep(float(0.34), float(0.68), streak);
    const life = age.oneMinus();
    const outer = smoothstep(float(0.05), float(0.9), across).mul(smoothstep(float(1), float(0.95), across));
    const eaten = smoothstep(age.mul(0.8).sub(0.15), age.mul(0.8).add(0.12), streak.add(across.mul(0.3)));
    const edge = smoothstep(float(0.8), float(0.93), across).mul(smoothstep(float(1), float(0.955), across));
    const body = outer.mul(outer).mul(lines.mul(0.75).add(0.25)).mul(eaten).mul(life).mul(strength);
    const light = this.uEdge.rgb.mul(body).mul(0.5).add(this.uCore.rgb.mul(edge).mul(life.pow(2.4)).mul(eaten).mul(strength).mul(1.7)).toVar();
    const veil = outer.mul(eaten).mul(smoothstep(float(0), float(0.4), age)).mul(life).mul(strength).mul(lines.mul(0.5).add(0.2));
    m.colorNode = vec4(light.add(this.uSmoke.rgb.mul(veil)), veil);
    m.mrtNode = mrt({ normal: vec4(0), emissive: vec4(light.mul(0.65), veil) });
    this.mesh = new Mesh(this.geometry, m);
    this.mesh.name = 'weapon trail';
    this.mesh.frustumCulled = false;
    parent.add(this.mesh);
  }

  setLook(l: TrailLook): void {
    this.uCore.value.copy(l.core);
    this.uEdge.value.copy(l.edge);
    this.uSmoke.value.copy(l.smoke);
  }

  /** Once per frame. `on` during the strike; base and tip are the blade ends in world space. */
  update(base: Vector3, tip: Vector3, on: boolean, strength: number, dt: number): void {
    // Frozen time (hitstop, pause) holds the ribbon instead of piling up equal samples.
    if (dt <= 0) return;
    const h = this.hist;
    let keep = 0;
    for (let i = 0; i < this.used; i++) {
      h[i * 8 + 6] = h[i * 8 + 6]! + dt / TRAIL_LIFE;
      if (h[i * 8 + 6]! < 1) keep = i + 1;
    }
    // One dead sample stays: the last visible segment needs its far end.
    this.used = Math.min(this.used, keep + 1);
    if (on) {
      if (!this.live) {
        this.used = 0;
        this.uSeed.value = (this.uSeed.value + 0.37) % 1;
      }
      h.copyWithin(8, 0, (HISTORY - 1) * 8);
      h[0] = base.x; h[1] = base.y; h[2] = base.z;
      h[3] = base.x + (tip.x - base.x) * REACH; h[4] = base.y + (tip.y - base.y) * REACH; h[5] = base.z + (tip.z - base.z) * REACH;
      h[6] = 0;
      // The ribbon starts from nothing, or its old end would be a hard straight cut.
      h[7] = strength * Math.min(1, this.used / 2);
      this.used = Math.min(HISTORY, this.used + 1);
    }
    this.live = on;
    this.build();
  }

  clear(): void {
    this.used = 0;
    this.live = false;
    this.geometry.instanceCount = 0;
  }

  private build(): void {
    const n = this.used;
    this.geometry.instanceCount = n < 2 ? 0 : 1;
    if (n < 2) return;
    const h = this.hist;
    const pos = this.position.array as Float32Array;
    const par = this.param.array as Float32Array;
    const rings = (n - 1) * SUB + 1;
    for (let r = 0; r < rings; r++) {
      const seg = Math.min(n - 2, Math.floor(r / SUB));
      const t = r / SUB - seg;
      const a = Math.max(0, seg - 1) * 8;
      const b = seg * 8;
      const c = (seg + 1) * 8;
      const d = Math.min(n - 1, seg + 2) * 8;
      const age = Math.min(1, h[b + 6]! + (h[c + 6]! - h[b + 6]!) * t);
      const strength = h[b + 7]! + (h[c + 7]! - h[b + 7]!) * t;
      // Tapers towards the old end: the grip side closes up to the tip side.
      const narrow = age * age * 0.55;
      for (let k = 0; k < ACROSS; k++) {
        const across = k / (ACROSS - 1);
        const s = narrow + (1 - narrow) * across;
        const o = (r * ACROSS + k) * 3;
        for (let x = 0; x < 3; x++) {
          const from = spline(h[a + x]!, h[b + x]!, h[c + x]!, h[d + x]!, t);
          const to = spline(h[a + 3 + x]!, h[b + 3 + x]!, h[c + 3 + x]!, h[d + 3 + x]!, t);
          pos[o + x] = from + (to - from) * s;
        }
        par[o] = age;
        par[o + 1] = across;
        par[o + 2] = strength;
      }
    }
    this.position.needsUpdate = true;
    this.param.needsUpdate = true;
    this.geometry.setDrawRange(0, (rings - 1) * (ACROSS - 1) * 6);
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}
