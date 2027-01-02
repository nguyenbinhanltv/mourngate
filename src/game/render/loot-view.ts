import {
  AdditiveBlending, BoxGeometry, BufferAttribute, Color, ConeGeometry, CylinderGeometry, DoubleSide, DynamicDrawUsage, Euler, InstancedBufferGeometry, InstancedInterleavedBuffer,
  InterleavedBufferAttribute, LatheGeometry, Matrix4, Mesh, MeshBasicNodeMaterial, MeshStandardNodeMaterial, PlaneGeometry, Quaternion, SphereGeometry, TorusGeometry, Vector2, Vector3,
  type BufferGeometry, type Node, type NodeMaterial, type Object3D,
} from 'three/webgpu';
import { Fn, attribute, cross, float, mix, mrt, normalLocal, normalView, normalize, positionLocal, positionViewDirection, smoothstep, texture, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CAP, FIXED_DT, TAU } from '../core/constants';
import { Ev } from '../core/events';
import { LootKind, Rarity } from '../core/ids';
import { LOOKS } from '../core/looks';
import { clamp01, lerp, smoothstep as smooth } from '../core/math';
import { CANDLES, LOOT, WISPS } from '../sim/tuning';
import { basinWaits } from '../sim/wisps';
import { CANDLE_PLACES, type World } from '../sim/world';
import { EquipSlot, type Item } from '../systems/items';
import { fresnel, turnY } from './crowd';
import type { Stage } from './types';
import { NOISE, U } from './uniforms';

type F = Node<'float'>;
type V2 = Node<'vec2'>;
type V3 = Node<'vec3'>;
type V4 = Node<'vec4'>;

/* --------------------------------------------------------------------------------------------------------- timing */

/** Reference: launch to landing 0.42 s, settled 0.10 s later, beam and flash at 0.50 s. */
export const SETTLE = 0.1;
export const BEAM_START = 0.5;
const APEX = 1.15;
const FROM_HEIGHT = 0.9;
const HOP = 0.13;
const FLASH_SECONDS = 0.3;

/** Height of a drop `t` seconds after its launch: a throw from chest height, then one small hop. */
export function dropHeight(t: number, arc: number): number {
  const p = clamp01(t / arc);
  if (p < 1) return FROM_HEIGHT * (1 - p) + 4 * (APEX - FROM_HEIGHT * 0.5) * p * (1 - p);
  const s = (t - arc) / SETTLE;
  return s < 1 ? 4 * HOP * s * (1 - s) : 0;
}

/** Beam width relative to the steady beam, `t` seconds after it appears: widest at 67 ms, steady from 375 ms. */
export function beamWidth(t: number): number {
  if (t < 0) return 0;
  return t < 0.067 ? lerp(2.2, 3.4, t / 0.067) : lerp(3.4, 1, smooth(0.067, 0.375, t));
}

/* --------------------------------------------------------------------------------------------------------- rarity */

interface RarityLook {
  core: Color;
  glow: Color;
  /** Metres; 0 = no beam. */
  beam: number;
  gain: number;
  ground: number;
}
const rarity = (core: number, glow: number, beam: number, gain: number, ground: number): RarityLook => ({ core: new Color(core), glow: new Color(glow), beam, gain, ground });
const RARITY: readonly RarityLook[] = [
  rarity(0xe9e1de, 0x000000, 0, 0, 0),
  rarity(0xcfe4ff, 0x3f78d8, 0, 0, 0.16),
  rarity(0xf8e092, 0x8c6e22, 2.9, 0.6, 0.3),
  rarity(0xfdcf92, 0x96602e, 4.7, 0.77, 0.75),
  rarity(0xe6d0ff, 0x6a48a8, 4.8, 0.86, 0.7),
];
const GOLD = new Color(0xffd27a);
const LIFE = new Color(0xff2a24);
/** Red on the ground warns. What gives life shines like a candle. */
const BALM = new Color(0xffa27a);
/** The candles of a vigil: wax gold, like the contract's mark on the map. */
const CANDLE = new Color(0xffc46a);
/** Grave lights: violet, because everything else that burns in the halls is warm, the candles on the dead too. */
const WISP = new Color(0xd6c6ff);
const FLASH = new Color(0xfffaea);
const WHITE = new Color(1, 1, 1);

/* --------------------------------------------------------------------------------------------------------- models */

type Triple = readonly [number, number, number];
interface Look { c: number; r: number; m: number; e?: number }
const steel: Look = { c: 0x9a9da0, r: 0.34, m: 0.95 };
const iron: Look = { c: 0x4a4d50, r: 0.48, m: 0.9 };
const wood: Look = { c: 0x3a2a20, r: 0.8, m: 0 };
const brass: Look = { c: 0xa07c42, r: 0.4, m: 0.92 };
const cloth: Look = { c: 0x4a2a26, r: 0.92, m: 0 };
const gold: Look = { c: 0xe0a844, r: 0.28, m: 1, e: 0.05 };
const gem: Look = { c: 0xcfe0f0, r: 0.12, m: 0, e: 0.5 };
const blood: Look = { c: 0xc0100c, r: 0.16, m: 0, e: 1.5 };
const wax: Look = { c: 0xd9cba6, r: 0.6, m: 0 };
const tallow: Look = { c: 0xe6cf9c, r: 0.5, m: 0, e: 0.34 };
const gilt: Look = { c: 0xc99a4e, r: 0.36, m: 0.7, e: 0.5 };
/** Below 0 the metalness says glass with blood in it: `solidMaterial` paints its depth, its rim and the lights on it. */
const glass: Look = { c: 0x1c0304, r: 0.12, m: -1 };

/** A coloured part, placed in the pose the finished thing has when it lies on the ground. */
function part(g: BufferGeometry, l: Look, at: Triple, rot: Triple = [0, 0, 0], scale: Triple = [1, 1, 1]): BufferGeometry {
  const d = Math.PI / 180;
  g.applyMatrix4(new Matrix4().compose(new Vector3(...at), new Quaternion().setFromEuler(new Euler(rot[0] * d, rot[1] * d, rot[2] * d)), new Vector3(...scale)));
  g.deleteAttribute('uv');
  const n = g.getAttribute('position').count;
  const c = new Color(l.c);
  const col = new Float32Array(n * 4);
  const surf = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    col.set([c.r, c.g, c.b, l.e ?? 0], i * 4);
    surf.set([l.r, l.m], i * 2);
  }
  g.setAttribute('aColor', new BufferAttribute(col, 4));
  g.setAttribute('aSurf', new BufferAttribute(surf, 2));
  return g;
}
const rod = (top: number, bottom: number, h: number, seg = 8): BufferGeometry => new CylinderGeometry(top, bottom, h, seg);
const torus = (r: number, t: number, arc = TAU): BufferGeometry => new TorusGeometry(r, t, 6, 18, arc);
const ball = (r: number): BufferGeometry => new SphereGeometry(r, 14, 10);

function coins(): BufferGeometry[] {
  const out: BufferGeometry[] = [];
  for (let i = 0; i < 17; i++) {
    const a = i * 2.4;
    const r = i < 3 ? 0.03 : 0.055 + 0.034 * Math.sqrt(i);
    out.push(part(rod(0.05, 0.05, 0.014, 10), gold, [Math.sin(a) * r, 0.012 + Math.max(0, 0.085 - r * 0.45), Math.cos(a) * r], [Math.sin(i * 5.1) * 24, 0, Math.cos(i * 3.7) * 24]));
  }
  return out;
}

/** A church candle as thick as an arm on its iron foot, burnt down on one side, with what ran from it. */
function candle(): BufferGeometry[] {
  const lathe = (points: readonly (readonly [number, number])[], seg = 16): BufferGeometry => new LatheGeometry(points.map(([x, y]) => new Vector2(x, y)), seg);
  const out = [
    part(lathe([[0.001, 0], [0.2, 0.004], [0.19, 0.03], [0.07, 0.06], [0.035, 0.12], [0.035, 0.26], [0.06, 0.3], [0.17, 0.33], [0.19, 0.37], [0.175, 0.375], [0.15, 0.35], [0.001, 0.345]]), brass, [0, 0, 0]),
    part(torus(0.045, 0.014), brass, [0, 0.19, 0], [90, 0, 0]),
    part(lathe([[0.085, 0], [0.096, 0.02], [0.088, 0.1], [0.09, 0.3], [0.084, 0.43], [0.076, 0.45], [0.05, 0.43], [0.001, 0.42]]), tallow, [0, 0.35, 0]),
    part(rod(0.006, 0.008, 0.05, 5), iron, [0, 0.79, 0], [0, 0, 8]),
  ];
  // What ran down and set: long and short, in no order.
  for (let k = 0; k < 7; k++) {
    const a = k * 2.4;
    const long = 0.09 + 0.16 * Math.abs(Math.sin(k * 5.3));
    out.push(part(ball(0.02), tallow, [Math.sin(a) * 0.088, 0.78 - long * 0.5, Math.cos(a) * 0.088], [0, 0, 0], [1, long * 26, 1]));
  }
  return out;
}

const Model = { Gold: 0, Globe: 1, Blade: 2, Mace: 3, Staff: 4, Orb: 5, Helm: 6, Chest: 7, Ring: 8, Amulet: 9, Ash: 10, Sigil: 11, Flask: 12, Vessel: 13, Vial: 14, Candle: 15 } as const;
const MODELS: readonly (() => BufferGeometry[])[] = [
  coins,
  () => [part(new SphereGeometry(0.17, 20, 14), blood, [0, 0, 0])],
  () => [
    part(new BoxGeometry(0.1, 0.018, 0.78), steel, [0, 0.05, 0.22], [2, 0, 7]), part(new ConeGeometry(0.07, 0.14, 4), steel, [0, 0.036, 0.67], [92, 0, 0], [1, 1, 0.2]),
    part(new BoxGeometry(0.3, 0.05, 0.045), brass, [0, 0.055, -0.18]), part(rod(0.018, 0.02, 0.24), wood, [0, 0.06, -0.3], [90, 0, 0]), part(ball(0.036), brass, [0, 0.06, -0.44]),
  ],
  () => [
    part(rod(0.02, 0.022, 0.8), wood, [0, 0.07, -0.05], [90, 0, 0]), part(new BoxGeometry(0.32, 0.15, 0.15), iron, [0, 0.085, 0.36], [0, 0, 6]),
    part(new BoxGeometry(0.05, 0.18, 0.18), brass, [0.13, 0.095, 0.36], [0, 0, 6]), part(new ConeGeometry(0.04, 0.14, 6), iron, [0, 0.08, 0.5], [90, 0, 0]),
  ],
  () => [
    part(rod(0.018, 0.022, 1.25), wood, [0, 0.05, 0], [90, 0, 0]), part(torus(0.1, 0.016, 4.4), brass, [0, 0.06, 0.66], [90, 0, 40]),
    part(new ConeGeometry(0.045, 0.2, 5), gem, [0, 0.06, 0.68], [90, 0, 0]), part(ball(0.03), brass, [0, 0.05, -0.62]),
  ],
  () => [part(ball(0.11), gem, [0, 0.14, 0]), part(torus(0.15, 0.012), brass, [0, 0.14, 0], [70, 20, 0]), part(torus(0.17, 0.01), iron, [0, 0.14, 0], [24, 60, 0])],
  () => [
    part(rod(0.13, 0.155, 0.24, 14), iron, [0, 0.13, 0], [-14, 0, 9]), part(ball(0.13), iron, [0.02, 0.24, -0.03], [-14, 0, 9], [1, 0.4, 1]),
    part(new BoxGeometry(0.2, 0.024, 0.03), wood, [-0.01, 0.17, 0.14], [-14, 0, 9]), part(torus(0.15, 0.014), brass, [0, 0.04, 0.02], [76, 0, 0]),
  ],
  () => [
    part(new SphereGeometry(0.24, 14, 10, 0, TAU, 0, 1.75), iron, [0, 0.06, 0], [0, 0, 0], [1, 0.72, 1.12]), part(ball(0.1), iron, [0.2, 0.13, 0.17], [0, 0, 0], [1, 0.75, 1.1]),
    part(ball(0.1), iron, [-0.2, 0.13, 0.17], [0, 0, 0], [1, 0.75, 1.1]), part(torus(0.1, 0.02), brass, [0, 0.17, 0.22], [60, 0, 0]),
    part(new BoxGeometry(0.34, 0.03, 0.3), cloth, [0, 0.03, -0.3], [4, 6, 3]),
  ],
  () => [part(torus(0.085, 0.018), gold, [0, 0.07, 0], [62, 0, 0]), part(new ConeGeometry(0.045, 0.06, 5), gem, [0, 0.13, -0.075], [-28, 0, 0])],
  () => [part(torus(0.13, 0.009), gold, [0, 0.02, 0], [86, 0, 0]), part(ball(0.055), gem, [0, 0.05, 0.16], [0, 0, 0], [1, 0.6, 1.2]), part(torus(0.06, 0.012), gold, [0, 0.05, 0.16], [90, 0, 0], [1, 1.2, 1])],
  () => [part(ball(0.12), cloth, [0, 0.09, 0], [0, 0, 0], [1, 0.8, 1]), part(rod(0.075, 0.03, 0.07, 9), cloth, [0, 0.2, 0]), part(torus(0.04, 0.012), brass, [0, 0.17, 0], [90, 0, 0])],
  () => [part(rod(0.12, 0.125, 0.035, 9), wax, [0, 0.05, 0], [8, 0, 4]), part(torus(0.075, 0.012), brass, [0, 0.07, 0.003], [98, 0, 4]), part(new ConeGeometry(0.035, 0.06, 4), gem, [0, 0.085, 0])],
  () => [
    part(new LatheGeometry([[0.001, 0], [0.085, 0.01], [0.1, 0.08], [0.075, 0.15], [0.03, 0.19], [0.03, 0.24]].map(([x, y]) => new Vector2(x, y)), 14), blood, [0, 0, 0]),
    part(rod(0.032, 0.026, 0.05), wood, [0, 0.25, 0]), part(torus(0.034, 0.009), brass, [0, 0.21, 0], [90, 0, 0]),
  ],
  () => [
    part(new SphereGeometry(0.175, 24, 16), glass, [0, 0, 0]), part(torus(0.183, 0.021), gilt, [0, 0, 0], [90, 0, 0]),
    ...[0, 1, 2, 3].map((k) => part(new ConeGeometry(0.03, 0.07, 5), gilt, [Math.sin(k * TAU / 4) * 0.22, 0, Math.cos(k * TAU / 4) * 0.22], [90, k * 90, 0])),
    part(rod(0.03, 0.06, 0.04, 10), gilt, [0, 0.183, 0]), part(torus(0.036, 0.011), gilt, [0, 0.232, 0]),
  ],
  () => [
    part(new LatheGeometry([[0.001, 0], [0.085, 0.01], [0.105, 0.08], [0.078, 0.15], [0.032, 0.19], [0.032, 0.24]].map(([x, y]) => new Vector2(x, y)), 18), glass, [0, 0, 0]),
    part(rod(0.036, 0.028, 0.06), wood, [0, 0.265, 0]), part(torus(0.038, 0.013), gilt, [0, 0.215, 0], [90, 0, 0]), part(torus(0.086, 0.013), gilt, [0, 0.012, 0], [90, 0, 0]),
  ],
  candle,
];

const WEAPON_MODEL: Readonly<Record<string, number>> = {
  greatsword: Model.Blade, falchion: Model.Blade, warhammer: Model.Mace, mace_nail: Model.Mace, flail_censer: Model.Mace, staff_rime: Model.Staff, scythe_choir: Model.Staff, orb_umbral: Model.Orb,
};
const SLOT_MODEL: Readonly<Record<number, number>> = { [EquipSlot.Helm]: Model.Helm, [EquipSlot.Armor]: Model.Chest, [EquipSlot.Ring]: Model.Ring, [EquipSlot.Amulet]: Model.Amulet };
function modelOf(kind: number, rarityId: number, item: Item | undefined): number {
  if (kind === LootKind.Gold) return Model.Gold;
  if (kind === LootKind.HealthGlobe) return LOOKS.vessel ? Model.Vessel : Model.Globe;
  if (kind === LootKind.Potion) return LOOKS.vessel ? Model.Vial : Model.Flask;
  if (kind === LootKind.Material) return rarityId >= Rarity.Legendary ? Model.Sigil : Model.Ash;
  return (item && (SLOT_MODEL[item.slot] ?? WEAPON_MODEL[item.base])) ?? Model.Blade;
}

/* ------------------------------------------------------------------------------------------------------ instancing */

const FLOATS = 12;
const SLOTS = ['iA', 'iB', 'iC'] as const;

/** One geometry, one material, an instance buffer of three vec4 that is refilled every frame. */
class Batch {
  readonly mesh: Mesh;
  private readonly data: Float32Array;
  private readonly buffer: InstancedInterleavedBuffer;
  private readonly geometry = new InstancedBufferGeometry();
  private count = 0;

  constructor(name: string, g: BufferGeometry, material: NodeMaterial, private readonly cap: number, parent: Object3D) {
    this.data = new Float32Array(cap * FLOATS);
    this.buffer = new InstancedInterleavedBuffer(this.data, FLOATS).setUsage(DynamicDrawUsage) as InstancedInterleavedBuffer;
    this.geometry.setIndex(g.index);
    for (const n in g.attributes) this.geometry.setAttribute(n, g.attributes[n]!);
    SLOTS.forEach((n, i) => this.geometry.setAttribute(n, new InterleavedBufferAttribute(this.buffer, 4, i * 4)));
    this.geometry.instanceCount = 0;
    this.mesh = new Mesh(this.geometry, material);
    this.mesh.name = name;
    this.mesh.frustumCulled = false;
    parent.add(this.mesh);
  }

  begin(): void {
    this.count = 0;
  }
  push(a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number): void {
    if (this.count >= this.cap) return;
    const o = this.count++ * FLOATS;
    const v = this.data;
    v[o] = a; v[o + 1] = b; v[o + 2] = c; v[o + 3] = d;
    v[o + 4] = e; v[o + 5] = f; v[o + 6] = g; v[o + 7] = h;
    v[o + 8] = i; v[o + 9] = j; v[o + 10] = k; v[o + 11] = l;
  }
  end(): void {
    this.geometry.instanceCount = this.count;
    if (this.count > 0) this.buffer.needsUpdate = true;
  }
  dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
  }
}
const slots = (): [V4, V4, V4] => SLOTS.map((n) => attribute(n, 'vec4')) as unknown as [V4, V4, V4];

/** iA position + yaw, iB pitch, scale, glow, seed, iC rarity colour. */
function solidMaterial(): MeshStandardNodeMaterial {
  const [a, b, c] = slots();
  const col = attribute('aColor', 'vec4') as unknown as V4;
  const surf = attribute('aSurf', 'vec2') as unknown as V2;
  const m = new MeshStandardNodeMaterial();
  m.name = 'loot';
  m.positionNode = Fn(() => {
    const s = b.x.sin().toVar() as F;
    const k = b.x.cos().toVar() as F;
    const tumble = (v: V3): V3 => vec3(v.x, v.y.mul(k).sub(v.z.mul(s)), v.y.mul(s).add(v.z.mul(k))) as V3;
    const ys = a.w.sin().toVar() as F;
    const yc = a.w.cos().toVar() as F;
    normalLocal.assign(normalize(turnY(tumble(normalLocal).toVar() as V3, ys, yc)));
    return turnY(tumble(positionLocal.mul(b.y) as V3).toVar() as V3, ys, yc).add(a.xyz);
  })();
  m.colorNode = vec4(col.rgb, 1);
  m.roughnessNode = surf.x;
  m.metalnessNode = surf.y.max(0).mul(0.6);
  const edge = fresnel(2);
  // Small dark things on a dark floor: rarity rims them so they are found without the label.
  const lit = col.rgb.mul(col.w.mul(edge.mul(0.9).add(0.35)).add(0.05)).add(c.rgb.mul(edge.mul(0.8).add(0.08)).mul(b.z));
  // Glass: dark where one looks into it, red where the light gathers on the far side, a pale rim, and a window's light on its shoulder.
  const n = normalView;
  const gathered = smoothstep(float(0.38), float(1), n.dot(normalize(vec3(0.32, -0.5, 0.8))));
  const rim = float(1).sub(n.dot(positionViewDirection).clamp(0, 1)).pow(2.4);
  const shine = smoothstep(float(0.955), float(0.985), n.dot(normalize(vec3(-0.42, 0.52, 0.74))));
  const filled = mix(vec3(0.06, 0.001, 0.003), vec3(0.72, 0.016, 0.012), gathered).add(vec3(0.9, 0.2, 0.14).mul(rim).mul(0.5)).add(vec3(1.1, 0.95, 0.85).mul(shine));
  m.emissiveNode = surf.y.lessThan(0).select(filled, lit);
  return m;
}

const glowOnly = (name: string): MeshBasicNodeMaterial => {
  const m = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending });
  m.name = name;
  m.fog = false;
  return m;
};
const setGlow = (m: MeshBasicNodeMaterial, c: V3, bloom: number): void => {
  m.colorNode = vec4(c, 1);
  m.mrtNode = mrt({ normal: vec4(0), emissive: vec4(c.mul(bloom), 1) });
};
const gauss = (d: F, w: F | number): F => {
  const q = d.div(w);
  return q.mul(q).negate().exp() as F;
};
const band = (at: number, w: number, r: F): F => smoothstep(float(w), float(0), r.sub(at).abs()) as F;

const FlareMode = { Ground: 0, Flash: 1, Globe: 2, Glint: 3, Rise: 4, Flame: 5, Ring: 6 } as const;
/** Quads that lie on the ground or face the camera. iA position + size, iB colour + FlareMode, iC strength, seed, age 0..1, turn. */
function flareMaterial(right: V3, up: V3, back: V3): MeshBasicNodeMaterial {
  const [a, b, c] = slots();
  const m = glowOnly('loot flares');
  const flat = b.w.lessThan(0.5).or(b.w.greaterThan(5.5));
  const p = positionLocal.xy;
  m.positionNode = a.xyz.add(flat.select(vec3(p.x, 0, p.y.negate()), right.mul(p.x).add(up.mul(p.y))).mul(a.w)).add(flat.select(vec3(0, 0.03, 0), back.mul(b.w.greaterThan(4.5).select(0.06, 0.35))));
  const q = uv().sub(0.5).mul(2).toVar() as V2;
  const r = q.length().toVar() as F;
  const fade = smoothstep(float(1), float(0.75), r);
  const haze = (texture(NOISE, q.mul(0.24).add(c.y)) as unknown as V4).r;
  const ground = gauss(r as F, 0.42).mul(0.6).mul(smoothstep(float(0.3), float(0.7), haze)).add(gauss(r as F, 0.2).mul(0.9));
  const flash = gauss(r as F, float(0.24).add(c.z.mul(0.24)) as F).add(gauss(q.y as F, 0.035).mul(gauss(q.x as F, 0.5)).mul(0.5));
  const spin = U.time.mul(0.7).add(c.y.mul(6.28));
  const broken = smoothstep(float(-0.75), float(-0.2), q.y.atan(q.x).add(spin).mul(2).sin());
  const globe = band(0.58, 0.035, r as F).mul(broken.mul(0.7).add(0.3)).mul(0.9).add(gauss(r as F, 0.36).mul(0.34));
  const arm = (x: F, y: F): F => gauss(x, 0.03).mul(gauss(y, 0.36)) as F;
  const glint = arm(q.x as F, q.y as F).add(arm(q.y as F, q.x as F).mul(0.7)).add(gauss(r as F, 0.1));
  // Four sparks that climb, one after the other, and go out. The glow lies round the glass and leaves it its colour.
  const around = q.sub(vec2(0, -0.36)).length().toVar() as F;
  const rise = [0, 1, 2, 3].map((k) => {
    const up = U.time.mul(0.42).add(c.y).add(k / 4).fract();
    const sway = up.mul(5).add(k * 2.1).add(c.y.mul(40)).sin();
    const dot = q.sub(vec2(sway.mul(0.1).add(Math.sin(k * 2.4) * 0.26), up.mul(1.15).sub(0.2))).length();
    return gauss(dot as F, 0.036).mul(smoothstep(float(0), float(0.15), up)).mul(float(1).sub(up));
  }).reduce((sum, one) => sum.add(one) as F).add(gauss(around, 0.34).mul(smoothstep(float(0.1), float(0.3), around)).mul(0.2));
  // A flame: a drop with a pale heart that leans and trembles, and its light in the air.
  const lean = U.time.mul(2.3).add(c.y.mul(40)).sin().mul(0.5).add(U.time.mul(5.1).add(c.y.mul(70)).sin().mul(0.3)).mul(0.07);
  const high = q.y.add(0.1).toVar() as F;
  const off = q.x.sub(lean.mul(high.add(0.2).max(0))).abs() as F;
  const wide = smoothstep(float(-0.22), float(-0.06), high).mul(smoothstep(float(0.42), float(-0.05), high)).mul(0.1).add(0.002);
  const tongue = smoothstep(wide, wide.mul(0.35), off).mul(smoothstep(float(-0.22), float(-0.16), high)).mul(smoothstep(float(0.42), float(0.3), high));
  const flame = tongue.mul(2.6).add(gauss(q.add(vec2(0, 0.02)).length() as F, 0.3).mul(0.34));
  // The ring he stands in: a thin line, and over it how much of the time is over, from the far side round.
  const round = q.x.negate().atan(q.y).div(TAU).add(0.5);
  const done = round.lessThan(c.z).select(float(1), float(0));
  const ring = band(0.86, 0.03, r as F).mul(0.5).add(band(0.86, 0.075, r as F).mul(done).mul(1.7)).add(gauss(r as F, 0.5).mul(0.1).mul(done.mul(0.6).add(0.7)));
  const shape = b.w.greaterThan(5.5).select(ring, b.w.greaterThan(4.5).select(flame, b.w.lessThan(0.5).select(ground, b.w.lessThan(1.5).select(flash, b.w.lessThan(2.5).select(globe, b.w.lessThan(3.5).select(glint, rise))))));
  setGlow(m, b.rgb.mul(shape).mul(fade).mul(c.x).toVar() as V3, 0.45);
  return m;
}

/** Half width of the beam quad in metres. */
const BEAM_HALF = 0.75;
/** iA ground position, height, seed; iB core colour + width; iC glow colour + strength. */
function beamMaterial(right: V3): MeshBasicNodeMaterial {
  const [a, b, c] = slots();
  const m = glowOnly('loot beams');
  const p = positionLocal.xy;
  m.positionNode = vec3(a.x, 0, a.y).add(right.mul(p.x.mul(2 * BEAM_HALF))).add(vec3(0, p.y.add(0.5).mul(a.z), 0));
  const v = uv().y.toVar() as F;
  const h = v.mul(a.z).toVar() as F;
  const x = uv().x.sub(0.5).mul(2 * BEAM_HALF).toVar() as F;
  // Broad and bright at the foot, a thread at the top.
  const w = b.w.mul(mix(float(1.25), float(0.55), smoothstep(float(0), float(0.75), v))).toVar() as F;
  const rise = U.time.mul(1.1).add(a.w.mul(17));
  // Two strands wind around each other; noise frays the outside. It rises, but its outline stays still.
  const wind = h.mul(2.1).sub(rise.mul(1.6)).sin().mul(0.02).add(h.mul(5.3).sub(rise.mul(2.2)).sin().mul(0.009)).mul(b.w.mul(0.3).add(0.7));
  const fray = (texture(NOISE, vec2(x.mul(0.9).add(a.w), h.mul(0.16).sub(rise.mul(0.35)))) as unknown as V4);
  const top = smoothstep(float(1), float(0.3), v);
  const foot = smoothstep(float(0), float(0.02), v);
  const strandA = gauss(x.sub(wind) as F, w.mul(0.027) as F);
  const strandB = gauss(x.add(wind.mul(1.7)) as F, w.mul(0.02) as F).mul(0.7);
  const core = strandA.add(strandB).mul(fray.b.mul(0.82).add(0.46)).mul(top.mul(0.8).add(0.2)).mul(smoothstep(float(1), float(0.72), v));
  const sheath = gauss(x as F, w.mul(0.08) as F).mul(fray.r.mul(1.7).add(0.1)).mul(top).add(gauss(x as F, w.mul(0.06).add(0.2) as F).mul(0.2).mul(top.mul(top)));
  // Sparks: one possible dot per cell of a slowly rising grid.
  const cell = vec2(x.mul(9), h.mul(3.2).sub(rise.mul(1.5)));
  const id = texture(NOISE, cell.floor().add(0.5).div(256).add(a.w)).a as unknown as F;
  const dot = cell.fract().sub(0.5).length();
  const spark = smoothstep(float(0.2), float(0), dot).mul(id.greaterThan(0.86).select(1, 0)).mul(smoothstep(float(0.6), float(0.05), v)).mul(smoothstep(float(0.42), float(0.12), x.abs()));
  const tone = mix(c.rgb.mul(1.7), b.rgb, top.mul(0.75).add(0.25));
  const light = tone.mul(core.mul(1.25)).add(c.rgb.mul(sheath.mul(0.95))).add(b.rgb.mul(spark).mul(0.9)).mul(foot).mul(c.w);
  setGlow(m, light.toVar() as V3, 0.4);
  return m;
}

const STREAKS = 24;
const STREAK_SECONDS = 0.2;
/** iA tail + width, iB head + strength, iC colour. */
function streakMaterial(back: V3): MeshBasicNodeMaterial {
  const [a, b, c] = slots();
  const m = glowOnly('loot streaks');
  m.side = DoubleSide;
  const along = b.xyz.sub(a.xyz);
  const side = normalize(cross(along.add(vec3(0, 1e-4, 0)), back));
  const p = positionLocal.xy;
  m.positionNode = mix(a.xyz, b.xyz, p.x.add(0.5)).add(side.mul(p.y.mul(a.w))).add(back.mul(0.1));
  const s = uv().x;
  const y = uv().y.sub(0.5).mul(2);
  const width = s.mul(0.4).add(0.04);
  const body = gauss(y as F, width as F).mul(s.pow(1.6)).mul(smoothstep(float(1), float(0.93), s));
  setGlow(m, mix(c.rgb, vec3(1, 0.96, 0.88), body.mul(0.5)).mul(body).mul(b.w).toVar() as V3, 0.5);
  return m;
}

/* ----------------------------------------------------------------------------------------------------------- view */

const DRAW_RADIUS = 27;
const CHEST = 1.15;
/** Seconds in which a candle sinks back into the ground, and how much larger than life it stands. */
const SINK = 0.5;
const CANDLE_SIZE = 1.25;
/**
 * How the grave lights go with him, metres: the first behind him, each of the others behind the one before, this high over the
 * ground. `pull`: how fast they close up. Farther away than `leap` they do not fly, they are there.
 */
const TRAIL = { first: 1.2, next: 0.62, high: 1.55, pull: 11, leap: 30, size: 1.15 } as const;
/** Where they lie in the basin: metres from its middle, and above the floor. */
const WATER = { r: 0.4, y: 1.02, size: 0.7 } as const;
/** Seconds in which one goes out, or flies into the last chest. */
const LEAVE = 0.8;

export class LootView {
  private readonly solid = solidMaterial();
  private readonly right = uniform(new Vector3(1, 0, 0));
  private readonly up = uniform(new Vector3(0, 1, 0));
  private readonly back = uniform(new Vector3(0, 0, 1));
  private readonly glows: MeshBasicNodeMaterial[];
  private readonly models: Batch[];
  private readonly flares: Batch;
  private readonly beams: Batch;
  private readonly streaks: Batch;
  private readonly all: Batch[];
  /** Pickup streaks: start xyz, age (>= 1 = free), colour. */
  private readonly pulls = new Float32Array(STREAKS * 7);
  private nextPull = 0;
  /** Seconds since the candle at this place was kept or went out. */
  private readonly gone = new Float32Array(CANDLE_PLACES).fill(9);
  /** Grave lights: where each is, x y z. Those that leave him: from, to, and how much of the time is over (>= 1 = free), and 1 for one that goes out. */
  private readonly wisp = new Float32Array(WISPS.most * 3);
  private readonly leaving = new Float32Array(WISPS.most * 8);
  private basin: { x: number; z: number } | null = null;
  private world: World | null = null;

  constructor(private readonly stage: Pick<Stage, 'layers' | 'cam'>) {
    const { props, fx } = stage.layers;
    const right = this.right as unknown as V3;
    const up = this.up as unknown as V3;
    const back = this.back as unknown as V3;
    this.models = MODELS.map((make, i) => {
      const parts = make().map((g) => (g.index ? g.toNonIndexed() : g));
      const batch = new Batch(`loot ${i}`, mergeGeometries(parts), this.solid, CAP.loot, props);
      batch.mesh.castShadow = batch.mesh.receiveShadow = true;
      return batch;
    });
    const quad = new PlaneGeometry(1, 1);
    this.glows = [flareMaterial(right, up, back), beamMaterial(right), streakMaterial(back)];
    this.flares = new Batch('loot flares', quad, this.glows[0]!, CAP.loot * 2, fx);
    this.beams = new Batch('loot beams', quad, this.glows[1]!, CAP.loot, fx);
    this.streaks = new Batch('loot streaks', quad, this.glows[2]!, CAP.loot + STREAKS, fx);
    this.all = [...this.models, this.flares, this.beams, this.streaks];
    this.pulls.fill(1);
  }

  /** `hx`, `hz`: interpolated hero position. Reads Ev.LootPickup of this frame. */
  sync(w: World, alpha: number, dt: number, hx: number, hz: number): void {
    const e = this.stage.cam.camera.matrixWorld.elements;
    this.right.value.set(e[0]!, e[1]!, e[2]!);
    this.up.value.set(e[4]!, e[5]!, e[6]!);
    this.back.value.set(e[8]!, e[9]!, e[10]!);
    if (w !== this.world) {
      this.world = w;
      this.pulls.fill(1);
      this.gone.fill(9);
      this.leaving.fill(1);
      this.basin = w.level.stations.find((s) => s.kind === 'basin') ?? null;
      for (let k = 0; k < WISPS.most; k++) this.wisp.set([hx, TRAIL.high, hz], k * 3);
    }
    for (const b of this.all) b.begin();
    const l = w.loot;
    if (l.used > 0) for (let i = 0; i < l.cap; i++) if (l.active[i] && !l.hidden[i]) this.drop(w, i, alpha, hx, hz);
    this.candles(w, dt);
    this.wisps(w, dt, hx, hz);
    this.pull(w, dt, hx, hz);
    for (const b of this.all) b.end();
  }

  private drop(w: World, i: number, alpha: number, hx: number, hz: number): void {
    const l = w.loot;
    const lag = FIXED_DT * (1 - alpha);
    const t = l.t[i]! - lag;
    if (t < 0) return;
    const kind = l.kind[i]!;
    const arc = l.arc[i]!;
    const p = clamp01(t / arc);
    let x = lerp(l.fromX[i]!, l.x[i]!, p);
    let z = lerp(l.fromZ[i]!, l.z[i]!, p);
    let y = dropHeight(t, arc);
    const dx = hx - x;
    const dz = hz - z;
    const d = Math.hypot(dx, dz);
    if (d > DRAW_RADIUS) return;
    const look = RARITY[l.rarity[i]!]!;
    // Stable per landing spot: neighbours differ, nothing jumps between frames.
    const seed = Math.abs(Math.sin(l.fromX[i]! * 12.99 + i * 78.23)) % 1;
    if (l.magnet[i]) {
      // The sim stores no previous position: step back along the known, constant pull.
      const k = (LOOT.magnetSpeed * lag) / Math.max(d, 0.01);
      x -= dx * k;
      z -= dz * k;
      y = lerp(kind === LootKind.HealthGlobe ? 0.34 : 0, CHEST, smooth(3.2, 0.3, d));
      const tail = 0.9 / Math.max(d, 0.4);
      const c = kind === LootKind.HealthGlobe || kind === LootKind.Potion ? LIFE : GOLD;
      this.streaks.push(x - dx * tail, y * 0.55, z - dz * tail, 0.16, x, y + 0.05, z, 0.9, c.r, c.g, c.b, 0);
    }
    const item = kind === LootKind.Item ? w.lootItems.get(l.item[i]!) : undefined;
    const model = modelOf(kind, l.rarity[i]!, item);
    const air = 1 - p;
    const yaw = seed * TAU + air * 3;
    if (kind === LootKind.HealthGlobe) this.globe(x, y, z, t, seed, w.time, l.magnet[i] === 1);
    else {
      const size = model === Model.Gold ? 0.85 + 0.12 * Math.log10(1 + l.amount[i]!) : 1.2;
      this.models[model]!.push(x, y, z, yaw, air * air * -9.4, size, kind === LootKind.Item ? look.ground * 0.9 : 0, seed, look.glow.r, look.glow.g, look.glow.b, 0);
    }
    if (l.magnet[i]) return;
    const since = t - BEAM_START;
    if (kind === LootKind.Gold) {
      const wink = smooth(0.94, 1, Math.sin(w.time * 1.7 + seed * TAU * 3));
      if (wink > 0 && since > 0) this.flares.push(x + 0.05, 0.12, z, 0.34, GOLD.r, GOLD.g, GOLD.b, FlareMode.Glint, wink * 0.8, seed, 0, 0);
    }
    if (kind !== LootKind.Item && kind !== LootKind.Material) return;
    if (since < 0) return;
    this.rarityGlow(look, kind === LootKind.Item, x, z, since, seed);
  }

  /** They grow out of the ground, burn, and sink back when one is kept or nobody wants any. */
  private candles(w: World, dt: number): void {
    const c = w.candles;
    for (let k = 0; k < CANDLE_PLACES; k++) {
      const stands = c.offer[k]! >= 0;
      const since = (this.gone[k] = stands ? 0 : this.gone[k]! + dt);
      if (since > SINK) continue;
      const on = stands ? smooth(0, CANDLES.rise, c.t) : 1 - smooth(0, SINK, since);
      const x = c.x[k]!;
      const z = c.z[k]!;
      const seed = 0.13 + k * 0.31;
      this.models[Model.Candle]!.push(x, (on - 1) * 1.1, z, seed * TAU, 0, CANDLE_SIZE, 0, seed, 0, 0, 0, 0);
      if (!stands) continue;
      const { r, g, b } = CANDLE;
      const lit = smooth(0.7, 1, on);
      const held = c.by === k ? c.held : 0;
      this.flares.push(x, 0.93 * CANDLE_SIZE, z, 1.25, r, g, b, FlareMode.Flame, lit * (1 + 0.5 * held), seed, 0, 0);
      this.flares.push(x, 0, z, 4.2, r, g, b, FlareMode.Ground, lit * (0.3 + 0.25 * held), seed, 0, 0);
      this.flares.push(x, 0.02, z, (2 * CANDLES.reach) / 0.86, r, g, b, FlareMode.Ring, lit, seed, held, 0);
    }
  }

  /** The grave lights: in a row behind him, on the water, on their way into the chest, or going out. */
  private wisps(w: World, dt: number, hx: number, hz: number): void {
    const s = w.wisps;
    const { events } = w;
    for (let i = 0; i < events.count; i++) {
      const e = events.items[i]!;
      if (e.type === Ev.WispRises) this.wisp.set([e.x, 0.4, e.z], (e.a - 1) * 3);
      else if (e.type === Ev.WispOut || e.type === Ev.WispHome) {
        const o = e.a * 3;
        const [x, y, z] = [this.wisp[o]!, this.wisp[o + 1]!, this.wisp[o + 2]!];
        const out = e.type === Ev.WispOut;
        this.leaving.set(out ? [x, y, z, x, y + 0.7, z, 0, 1] : [x, y, z, e.x, 0.5, e.z, 0, 0], e.a * 8);
      }
    }
    const { r, g, b } = WISP;
    const flame = (x: number, y: number, z: number, size: number, gain: number, k: number): void =>
      this.flares.push(x, y, z, size, r, g, b, FlareMode.Flame, gain, 0.17 + k * 0.19, 0, 0);
    const { basin } = this;
    const near = 1 - Math.exp(-TRAIL.pull * dt);
    let leadX = hx, leadZ = hz;
    for (let k = 0; k < (s.set || s.count); k++) {
      const o = k * 3;
      let x = this.wisp[o]!, y = this.wisp[o + 1]!, z = this.wisp[o + 2]!;
      let toX = x, toZ = z, toY: number = WATER.y;
      if (s.set > 0 && basin) {
        const a = (k / s.set) * TAU + 0.6;
        const wide = s.set > 1 ? WATER.r : 0;
        toX = basin.x + Math.sin(a) * wide;
        toZ = basin.z + Math.cos(a) * wide;
      } else {
        toY = TRAIL.high + 0.13 * Math.sin(w.time * 1.9 + k * 2.1);
        const gap = k === 0 ? TRAIL.first : TRAIL.next;
        const d = Math.hypot(x - leadX, z - leadZ);
        if (d > gap) {
          toX = leadX + ((x - leadX) * gap) / d;
          toZ = leadZ + ((z - leadZ) * gap) / d;
          if (d > TRAIL.leap) [x, z] = [toX, toZ];
        }
      }
      this.wisp[o] = x = lerp(x, toX, near);
      this.wisp[o + 1] = y = lerp(y, toY, near);
      this.wisp[o + 2] = z = lerp(z, toZ, near);
      flame(x, y, z, s.set > 0 ? WATER.size : TRAIL.size, 1, k);
      leadX = x;
      leadZ = z;
    }
    for (let k = 0; k < WISPS.most; k++) {
      const a = this.leaving;
      const o = k * 8;
      if (a[o + 6]! >= 1) continue;
      const t = (a[o + 6] = a[o + 6]! + dt / LEAVE);
      if (t >= 1) continue;
      const out = a[o + 7] === 1;
      const p = out ? t : t * t * (3 - 2 * t);
      const bow = out ? 0 : 1.1 * p * (1 - p) * 4;
      flame(lerp(a[o]!, a[o + 3]!, p), lerp(a[o + 1]!, a[o + 4]!, p) + bow, lerp(a[o + 2]!, a[o + 5]!, p), TRAIL.size * (out ? 1 - 0.6 * t : 1), out ? (1 - t) * (1 - t) : 1, k);
    }
    if (!basin) return;
    // The water shines while it would take them, and for good once they lie on it.
    const shine = s.set > 0 ? 0.3 + 0.1 * s.set : basinWaits(w) ? 0.3 + 0.08 * Math.sin(w.time * 2.1) : 0;
    if (shine === 0) return;
    this.flares.push(basin.x, 0.9, basin.z, 1.5, r, g, b, FlareMode.Ground, shine * 1.6, 0.5, 0, 0);
    this.flares.push(basin.x, 0, basin.z, 4.6, r, g, b, FlareMode.Ground, shine, 0.5, 0, 0);
  }

  private globe(x: number, y: number, z: number, t: number, seed: number, time: number, pulled: boolean): void {
    const float = pulled ? 0 : 0.34 + 0.035 * Math.sin(time * 2.4 + seed * TAU);
    const at = y + float;
    const beat = 1 + 0.06 * Math.sin(time * 5 + seed * TAU);
    const on = smooth(0, 0.25, t);
    if (LOOKS.vessel) {
      this.models[Model.Vessel]!.push(x, at, z, time * 0.9 + seed * TAU, 0.16, beat * 1.25, 0, seed, 0, 0, 0, 0);
      this.flares.push(x, at + 0.44, z, 2, BALM.r, BALM.g, BALM.b, FlareMode.Rise, on * 1.3, seed, 0, 0);
      if (!pulled) this.flares.push(x, 0, z, 1.5, BALM.r, BALM.g, BALM.b, FlareMode.Ground, on * 0.14, seed, 0, 0);
      return;
    }
    this.models[Model.Globe]!.push(x, at, z, 0, 0, beat, 0, seed, 0, 0, 0, 0);
    this.flares.push(x, at, z, 1.15, LIFE.r, LIFE.g, LIFE.b, FlareMode.Globe, on * 0.9, seed, 0, 0);
    if (!pulled) this.flares.push(x, 0, z, 1.5, LIFE.r, LIFE.g, LIFE.b, FlareMode.Ground, on * 0.28, seed, 0, 0);
  }

  private rarityGlow(k: RarityLook, item: boolean, x: number, z: number, since: number, seed: number): void {
    if (k.ground === 0) return;
    const width = beamWidth(since);
    const surge = (width - 1) / 2.4;
    const burst = 1 - clamp01(since / FLASH_SECONDS);
    this.flares.push(x, 0, z, 2.1 + surge, k.glow.r, k.glow.g, k.glow.b, FlareMode.Ground, k.ground * (1.5 + 2.2 * surge), seed, 0, 0);
    if (!item) return;
    if (k.beam === 0) {
      if (burst > 0) this.flares.push(x, 0.2, z, 0.75, k.core.r, k.core.g, k.core.b, FlareMode.Glint, burst * burst * 1.6, seed, 1 - burst, 0);
      return;
    }
    this.beams.push(x, z, k.beam, seed, k.core.r, k.core.g, k.core.b, width, k.glow.r, k.glow.g, k.glow.b, k.gain * (1 + 0.5 * surge));
    // White at the landing, the colour of the rarity by the time it fades.
    const pale = clamp01(burst * 1.5);
    if (burst > 0) this.flares.push(x, 0.18, z, 2, lerp(k.glow.r, FLASH.r, pale), lerp(k.glow.g, FLASH.g, pale), lerp(k.glow.b, FLASH.b, pale), FlareMode.Flash, k.gain * burst * 3.8 * U.flashes.value, seed, 1 - burst, 0);
  }

  /** Streaks from picked up drops to the hero's chest. */
  private pull(w: World, dt: number, hx: number, hz: number): void {
    const a = this.pulls;
    const { events } = w;
    for (let i = 0; i < events.count; i++) {
      const e = events.items[i]!;
      const kept = e.type === Ev.CandleKept;
      if (e.type !== Ev.LootPickup && !kept) continue;
      const o = this.nextPull * 7;
      this.nextPull = (this.nextPull + 1) % STREAKS;
      const c = kept ? CANDLE : e.w === LootKind.Gold ? GOLD : e.w === LootKind.HealthGlobe || e.w === LootKind.Potion ? LIFE : e.b > 0 ? RARITY[e.b]!.core : WHITE;
      a[o] = e.x; a[o + 1] = 0.15; a[o + 2] = e.z; a[o + 3] = 0;
      a[o + 4] = c.r; a[o + 5] = c.g; a[o + 6] = c.b;
    }
    for (let i = 0; i < STREAKS; i++) {
      const o = i * 7;
      if (a[o + 3]! >= 1) continue;
      const t = (a[o + 3] = a[o + 3]! + dt / STREAK_SECONDS);
      if (t >= 1) continue;
      const head = smooth(0, 0.7, t);
      const tail = smooth(0.25, 1, t);
      const x = a[o]!, y = a[o + 1]!, z = a[o + 2]!;
      const bow = (s: number): number => lerp(y, CHEST, s) + 0.5 * s * (1 - s);
      this.streaks.push(lerp(x, hx, tail), bow(tail), lerp(z, hz, tail), 0.26, lerp(x, hx, head), bow(head), lerp(z, hz, head), 1.5 * (1 - t * t), a[o + 4]!, a[o + 5]!, a[o + 6]!, 0);
      if (t > 0.6) this.flares.push(hx, CHEST, hz, 0.7, a[o + 4]!, a[o + 5]!, a[o + 6]!, FlareMode.Flash, 0.5 * (1 - t) * 2.5, 0, 0, 0);
    }
  }

  dispose(): void {
    for (const b of this.all) b.dispose();
    for (const m of this.glows) m.dispose();
    this.solid.dispose();
  }
}
