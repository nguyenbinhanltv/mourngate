import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, FrontSide, Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial, type Node,
  NormalBlending, PlaneGeometry, Vector3,
} from 'three/webgpu';
import {
  attribute, cameraPosition, cameraViewMatrix, cameraWorldMatrix, float, Fn, fract, mix, mrt, normalize, positionGeometry, positionWorld, select, smoothstep, uv, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { BellRule } from '../core/ids';
import { Rng } from '../core/rng';
import { CONTRACT } from '../sim/tuning';
import { bellCover, bellGlow, bellSign, bellThread, bellTone } from './bell-glyph';
import { contractGlow, graveRing, nailedRing } from './contract-glyph';
import { groundHolds, groundUnder } from './ground-field';
import type { LevelFields } from './materials-env';
import { look, U } from './uniforms';
import { pooledLight } from './weather';

type F = Node<'float'>;
type V2 = Node<'vec2'>;
type V3 = Node<'vec3'>;
type V4 = Node<'vec4'>;

/** What burns. Sizes in metres: flame height, flame width, radius of the soft halo in the air. */
export type FlameSize = 'brazier' | 'torch' | 'lantern' | 'candle' | 'fire';
const FLAMES: Readonly<Record<FlameSize, { height: number; width: number; halo: number; layers: number; embers: number }>> = {
  brazier: { height: 0.95, width: 0.72, halo: 1.5, layers: 3, embers: 8 },
  fire: { height: 1.15, width: 1, halo: 1.8, layers: 4, embers: 10 },
  torch: { height: 0.62, width: 0.4, halo: 1.05, layers: 2, embers: 4 },
  lantern: { height: 0.24, width: 0.17, halo: 0.75, layers: 1, embers: 0 },
  candle: { height: 0.13, width: 0.075, halo: 0.34, layers: 1, embers: 0 },
};
/** `halo` scales the glow in the air; candles of one cluster share a single one. */
export interface FlameSpec { x: number; y: number; z: number; size: FlameSize; halo: number }
export interface ShaftSpec { x: number; z: number; radius: number; color: number }
export interface MistSpec { x: number; y: number; z: number; size: number }
/**
 * Chest = the shine that leaves the seam of a closed chest, Hoard = its light on the ground. Bell = the glow behind a standing
 * bell, BellFoot = the sign of its rule around it, BellMark = the same around the hero while the rule holds, BellThread = the
 * way from him to the foe whom the Bell Across the Water has marked. Contract = the broken ring around the nailed coffin,
 * Grave = the ground around an open grave on which he has to fall.
 */
export const GlyphKind = { Waypoint: 0, Shrine: 1, Portal: 2, Chest: 3, Hoard: 4, Bell: 5, BellFoot: 6, BellMark: 7, BellThread: 8, Contract: 9, Grave: 10 } as const;
/** `rule` = BellRule for the kinds of a bell, nails that are gone for the contract, 1 while the Hauler stands by his grave. */
export interface GlyphSpec { kind: number; x: number; y: number; z: number; yaw: number; rule?: number }

export interface FixtureSpecs { flames: readonly FlameSpec[]; shafts: readonly ShaftSpec[]; mist: readonly MistSpec[]; glyphs: readonly GlyphSpec[] }
export interface Fixtures {
  readonly object: Group;
  /** Dust that rolls out over the ground. dx, dz = push direction (0 = all round). */
  puff(x: number, y: number, z: number, size: number, count: number, dx: number, dz: number): void;
  /** Dims the flames from..to (indices into FixtureSpecs.flames), for torches on a wall that fades. */
  setFlames(from: number, to: number, level: number): void;
  /** 0 off .. 1 on, takes effect at once; the shader breathes by itself. */
  setGlyph(i: number, level: number): void;
  placeGlyph(i: number, x: number, y: number, z: number): void;
  /** Signs of a bell: the rule, where the sign points (or how many of the dead he has gathered), and the share of its time that is left. For the coffin the nails that are gone and its yaw, for the grave whether he stands there. */
  signGlyph(i: number, rule: number, yaw: number, left: number): void;
  /** The thread: its direction, its length in metres, and 0..1 what the toll at its end would be worth. */
  threadGlyph(i: number, yaw: number, length: number, worth: number): void;
  dispose(): void;
}

/** Shafts lean like the key light (stage.ts): from the upper left, slightly in front. */
const SHAFT_DIR = new Vector3(-11, 22, 5).normalize();
const SHAFT_HEIGHT = 7.5;
const PUFFS = 72;
const PUFF_LIFE = 1.5;

/** Column of the camera matrix: 0 right, 1 up. The published types miss `element` on matrix uniforms. */
const axis = (i: number): V3 => (cameraWorldMatrix as unknown as { element(i: number): V4 }).element(i).xyz;

const instanced = (base: BufferGeometry, count: number, attrs: Record<string, InstancedBufferAttribute>): InstancedBufferGeometry => {
  const g = new InstancedBufferGeometry();
  g.index = base.index;
  for (const [k, a] of Object.entries(base.attributes)) g.setAttribute(k, a);
  for (const [k, a] of Object.entries(attrs)) g.setAttribute(k, a);
  g.instanceCount = count;
  return g;
};
const glowMaterial = (name: string): MeshBasicNodeMaterial => {
  const m = new MeshBasicNodeMaterial();
  m.name = name;
  m.transparent = true;
  m.depthWrite = false;
  m.fog = false;
  m.side = FrontSide;
  return m;
};
/** Additive light: `glow` feeds the picture, `bloom` of it also the bloom input. Occlusion stays untouched. */
const additive = (m: MeshBasicNodeMaterial, glow: V3, bloom: number): void => {
  m.blending = AdditiveBlending;
  m.colorNode = vec4(glow, 1);
  m.mrtNode = mrt({ normal: vec4(0), emissive: vec4(glow.mul(bloom), 1) });
};

export function createFixtures(specs: FixtureSpecs, fields: LevelFields): Fixtures {
  const object = new Group();
  object.name = 'fixtures';
  const plane = new PlaneGeometry(1, 1);
  const trash: { dispose(): void }[] = [plane];
  const add = (geometry: BufferGeometry, material: MeshBasicNodeMaterial, order: number): Mesh => {
    const mesh = new Mesh(geometry, material);
    mesh.name = material.name;
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    mesh.renderOrder = order;
    object.add(mesh);
    trash.push(geometry, material);
    return mesh;
  };

  if (specs.mist.length > 0) add(...mistSheets(plane, specs.mist, fields), 2);
  if (specs.shafts.length > 0) add(...shafts(specs.shafts, fields, trash), 3);
  const glyphData = new Float32Array(Math.max(1, specs.glyphs.length) * 4);
  const glyphAttr = new InstancedBufferAttribute(glyphData, 4).setUsage(DynamicDrawUsage);
  const glyphAt = new InstancedBufferAttribute(new Float32Array(Math.max(1, specs.glyphs.length) * 4), 4).setUsage(DynamicDrawUsage);
  if (specs.glyphs.length > 0) {
    // Cut into cells, because the sign around the hero and the thread ride over drifts.
    const sheet = new PlaneGeometry(1, 1, GLYPH_CELLS, THREAD_CELLS);
    trash.push(sheet);
    add(...glyphs(sheet, specs.glyphs, glyphAt, glyphAttr, fields), specs.glyphs.some((g) => g.kind === GlyphKind.BellMark) ? SIGN_ORDER : 4);
  }
  let dim: Fixtures['setFlames'] = () => {};
  if (specs.flames.length > 0) {
    const fire = flames(plane, specs.flames, fields);
    add(...fire.drawable, 6);
    dim = fire.dim;
    const sparks = embers(plane, specs.flames);
    if (sparks) add(...sparks, 7);
  }
  const dust = createPuffs(plane, fields);
  add(dust.geometry, dust.material, 5);

  const sign = (i: number, last: number, yaw: number, left: number): void => {
    glyphAt.setW(i, left);
    glyphAttr.setZ(i, yaw);
    glyphAttr.setW(i, last);
    glyphAt.needsUpdate = glyphAttr.needsUpdate = true;
  };

  return {
    object,
    puff: dust.puff,
    setFlames: dim,
    setGlyph(i, level) {
      if (glyphData[i * 4 + 1] === level) return;
      glyphData[i * 4 + 1] = level;
      glyphAttr.needsUpdate = true;
    },
    placeGlyph(i, x, y, z) {
      glyphAt.setXYZ(i, x, y, z);
      glyphAt.needsUpdate = true;
    },
    signGlyph: sign,
    threadGlyph: (i, yaw, length, worth) => sign(i, worth, yaw, length),
    dispose() {
      for (const t of trash) t.dispose();
    },
  };
}

// ------------------------------------------------------------------------------------------------------------ flames

type Drawable = [BufferGeometry, MeshBasicNodeMaterial];

/** All fire of the level in one draw: tongues, candle drops and the halos around both. */
function flames(plane: BufferGeometry, list: readonly FlameSpec[], fields: LevelFields): { drawable: Drawable; dim: Fixtures['setFlames'] } {
  const rng = new Rng(4711);
  const a: number[] = [], b: number[] = [];
  /** First quad of each flame. */
  const first = new Uint32Array(list.length + 1);
  for (const [n, f] of list.entries()) {
    first[n] = a.length / 4;
    const s = FLAMES[f.size];
    const small = f.size === 'candle' || f.size === 'lantern';
    // Halo first, so it lies behind the flame.
    if (f.halo > 0) {
      a.push(f.x, f.y + s.height * 0.4, f.z, s.halo * 2);
      b.push(s.halo * 2, rng.next(), 2, f.halo);
    }
    for (let k = 0; k < s.layers; k++) {
      const off = k === 0 ? 0 : s.width * 0.22;
      const turn = rng.range(0, Math.PI * 2);
      const scale = k === 0 ? 1 : rng.range(0.55, 0.8);
      a.push(f.x + Math.cos(turn) * off, f.y - s.height * 0.06, f.z + Math.sin(turn) * off, s.height * scale * rng.range(0.92, 1.1));
      b.push(s.width * scale * 1.5, rng.next(), small ? 1 : 0, k === 0 ? 1 : 0.7);
    }
  }
  first[list.length] = a.length / 4;
  const power0 = Float32Array.from({ length: a.length / 4 }, (_, i) => b[i * 4 + 3]!);
  const live = new InstancedBufferAttribute(new Float32Array(b), 4).setUsage(DynamicDrawUsage);
  const geometry = instanced(plane, a.length / 4, { fA: new InstancedBufferAttribute(new Float32Array(a), 4), fB: live });
  const fA = attribute('fA', 'vec4') as V4, fB = attribute('fB', 'vec4') as V4;
  const m = glowMaterial('flames');
  const halo = fB.z.greaterThan(1.5);
  // Flames stand upright but lean back a little, otherwise the steep camera squashes them.
  const rise = normalize(vec3(0, 1, 0).mul(0.75).add(axis(1).mul(0.55)));
  const lift = select(halo, positionGeometry.y, positionGeometry.y.add(0.5));
  m.positionNode = fA.xyz.add(axis(0).mul(positionGeometry.x.mul(fB.x))).add(select(halo, axis(1), rise).mul(lift.mul(fA.w)));

  const seed = varying(fB.y) as F, kind = varying(fB.z) as F, power = varying(fB.w) as F;
  const q = uv();
  const x = q.x.sub(0.5).mul(2), y = q.y;
  const t = U.time.add(seed.mul(37));

  const slow = fields.noiseAt(vec2(x.mul(0.13).add(seed.mul(3.1)), y.mul(0.24).sub(t.mul(0.42))) as V2).r;
  const quick = fields.noiseAt(vec2(x.mul(0.24).add(seed.mul(5.7)), y.mul(0.46).sub(t.mul(0.8))) as V2).r;
  const bend = slow.sub(0.5).mul(y).mul(1.5);
  const girth = smoothstep(float(-0.05), float(0.2), y).mul(y.oneMinus().max(0).pow(0.75)).mul(0.66).add(0.02);
  const body = x.add(bend).abs().div(girth).oneMinus();
  const heat = body.mul(0.95).add(y.oneMinus().mul(0.3)).sub(quick.mul(y.mul(1.25).add(0.25))).add(0.12) as F;

  // Candle: a still drop that shivers now and then.
  const shiver = t.mul(2.3).sin().mul(t.mul(7.1).sin()).mul(0.16);
  const drop = vec2(x.add(shiver.mul(y)).mul(1.9), select(y.lessThan(0.34), y.sub(0.34).mul(2.8), y.sub(0.34).mul(1.55))).length().oneMinus().mul(1.5) as F;

  const isCandle = kind.greaterThan(0.5).and(kind.lessThan(1.5));
  const h = select(isCandle, drop, heat) as F;
  const cover = smoothstep(float(0.02), float(0.3), h);
  const red = vec3(0.9, 0.16, 0.02), amber = vec3(1.9, 0.72, 0.13), core = vec3(3.6, 2.5, 1.05);
  const fire = mix(mix(red, amber, smoothstep(float(0.08), float(0.42), h)), core, smoothstep(float(0.4), float(0.92), h)).mul(cover).mul(power);

  const r = q.sub(0.5).length().mul(2);
  const breath = t.mul(8.3).sin().mul(0.07).add(t.mul(3.1).sin().mul(0.06)).add(0.95);
  const air = vec3(1, 0.42, 0.11).mul(r.oneMinus().max(0).pow(2.6)).mul(0.17).mul(breath).mul(power);

  const isHalo = kind.greaterThan(1.5);
  const glow = select(isHalo, air, fire) as V3;
  // Fire hides a little of what is behind it, so it also reads against snow.
  const alpha = select(isHalo, float(0), cover.mul(0.55).mul(power.min(1))) as F;
  m.premultipliedAlpha = true;
  m.blending = NormalBlending;
  m.outputNode = vec4(glow, alpha);
  m.mrtNode = mrt({ normal: vec4(0), emissive: vec4(glow, alpha) });
  return {
    drawable: [geometry, m],
    dim(from, to, level) {
      for (let i = first[from]!; i < first[to]!; i++) live.array[i * 4 + 3] = power0[i]! * level;
      live.needsUpdate = true;
    },
  };
}

/** Sparks above every big fire; closed form, nothing to update. */
function embers(plane: BufferGeometry, list: readonly FlameSpec[]): Drawable | null {
  const rng = new Rng(815);
  const a: number[] = [], b: number[] = [];
  for (const f of list) {
    const s = FLAMES[f.size];
    for (let i = 0; i < s.embers; i++) {
      a.push(f.x + rng.range(-0.3, 0.3) * s.width, f.y + s.height * 0.35, f.z + rng.range(-0.3, 0.3) * s.width, rng.next());
      b.push(rng.range(1.3, 2.9), rng.range(0.9, 2.1) * (0.5 + s.height * 0.6), rng.range(0, 6.28), rng.range(0.011, 0.024));
    }
  }
  if (a.length === 0) return null;
  const geometry = instanced(plane, a.length / 4, { eA: new InstancedBufferAttribute(new Float32Array(a), 4), eB: new InstancedBufferAttribute(new Float32Array(b), 4) });
  const eA = attribute('eA', 'vec4') as V4, eB = attribute('eB', 'vec4') as V4;
  const m = glowMaterial('embers');
  const k = fract(U.time.div(eB.x).add(eA.w));
  const swirl = eB.z.add(k.mul(7)).add(U.time.mul(0.6));
  const p = eA.xyz.add(vec3(swirl.sin().mul(0.2).mul(k).add(U.wind.x.mul(0.05).mul(k)), k.mul(eB.y), swirl.mul(1.3).cos().mul(0.2).mul(k)));
  const size = eB.w.mul(k.oneMinus().mul(0.7).add(0.3));
  m.positionNode = p.add(axis(0).mul(positionGeometry.x.mul(size))).add(axis(1).mul(positionGeometry.y.mul(size).mul(1.7)));
  const fade = varying(smoothstep(float(0), float(0.08), k).mul(smoothstep(float(1), float(0.45), k))) as F;
  const dot = uv().sub(0.5).length().mul(2).oneMinus().max(0);
  additive(m, vec3(4.2, 1.5, 0.3).mul(dot).mul(fade) as V3, 1);
  return [geometry, m];
}

// ------------------------------------------------------------------------------------------------------- light shafts

/** Leaning cones of dusty light, bright where one looks along their edge of dust, gone near the camera. */
function shafts(list: readonly ShaftSpec[], fields: LevelFields, trash: { dispose(): void }[]): Drawable {
  const SEG = 28;
  const position = new Float32Array((SEG + 1) * 2 * 3);
  const index: number[] = [];
  for (let i = 0; i <= SEG; i++) {
    const t = (i / SEG) * Math.PI * 2;
    position.set([Math.cos(t), 0, Math.sin(t), Math.cos(t), 1, Math.sin(t)], i * 6);
    if (i < SEG) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
  }
  const cone = new BufferGeometry();
  cone.setAttribute('position', new BufferAttribute(position, 3));
  cone.setIndex(index);
  trash.push(cone);
  const a: number[] = [], b: number[] = [];
  const c = new Color();
  list.forEach((s, i) => {
    c.setHex(s.color);
    a.push(s.x, s.z, s.radius, i * 0.37);
    b.push(c.r, c.g, c.b);
  });
  const geometry = instanced(cone, list.length, { sA: new InstancedBufferAttribute(new Float32Array(a), 4), sB: new InstancedBufferAttribute(new Float32Array(b), 3) });
  const sA = attribute('sA', 'vec4') as V4, sB = attribute('sB', 'vec3') as V3;
  const m = glowMaterial('light-shafts');
  const lean = vec3(SHAFT_DIR.x, SHAFT_DIR.y, SHAFT_DIR.z);
  const k = positionGeometry.y;
  const ring = vec3(positionGeometry.x, 0, positionGeometry.z);
  m.positionNode = vec3(sA.x, 0.02, sA.y).add(lean.mul(k.mul(SHAFT_HEIGHT / SHAFT_DIR.y))).add(ring.mul(sA.z.mul(mix(float(1), float(0.5), k))));
  const side = varying(ring.sub(lean.mul(ring.dot(lean)))) as V3;
  const high = varying(k) as F, seed = varying(sA.w) as F, tone = varying(sB) as V3;
  const toEye = cameraPosition.sub(positionWorld);
  // The camera looks steeply along the shaft; 0.62 is the most that a side can face it.
  const facing = normalize(side).dot(normalize(toEye)).max(0).div(0.62).min(1);
  const turn = side.x.mul(0.55).add(side.z.mul(0.3));
  const rays = fields.noiseAt(vec2(turn.add(seed), high.mul(0.05).add(U.time.mul(0.006))) as V2).r;
  const dust = fields.noiseAt(vec2(turn.mul(0.7).sub(U.time.mul(0.012)), high.mul(0.55).add(U.time.mul(0.016)).add(seed)) as V2).r;
  const body = facing.pow(1.8).mul(smoothstep(float(0), mix(float(0.12), float(0.42), look('pools')), high)).mul(smoothstep(float(1), float(0.3), high));
  const nearFade = smoothstep(float(3), float(8), toEye.length());
  // In front of a body the light thins out, or it would veil him: no limit in his own material can take that away.
  const here = cameraViewMatrix.mul(vec4(positionWorld, 1)).xyz.toVar();
  /** `least` of it is left in front of `middle`. From `near` to `far` metres beside him on the screen it comes back, and so it does `deep` metres behind him. */
  const veiled = (middle: V3, tall: number, near: number, far: number, deep: number, least: F): F => {
    const c = cameraViewMatrix.mul(vec4(middle, 1)).xyz.toVar();
    const beside = here.xy.div(here.z).sub(c.xy.div(c.z)).mul(c.z).mul(vec2(1, tall)).length();
    return mix(least, float(1), smoothstep(float(near), float(far), beside).max(smoothstep(float(deep), float(-deep), here.z.sub(c.z)))) as F;
  };
  const veil = veiled(vec3(U.hero.x, 1, U.hero.z) as V3, 0.7, 0.4, 1.3, 0.5, float(0.3) as F)
    .min(veiled(U.foe.xyz as V3, 0.85, 2, 4, 1.8, U.foe.w.mul(-0.8).add(1) as F));
  additive(m, tone.mul(veil).mul(body).mul(rays.pow(2).mul(1.9).add(0.15)).mul(dust.mul(0.6).add(0.62)).mul(nearFade).mul(0.34) as V3, 0.12);
  return [geometry, m];
}

// --------------------------------------------------------------------------------------------------------------- mist

/** Slow fog sheets that lie in drops and on black water. */
function mistSheets(plane: BufferGeometry, list: readonly MistSpec[], fields: LevelFields): Drawable {
  const a = new Float32Array(list.length * 4), b = new Float32Array(list.length);
  const rng = new Rng(99);
  list.forEach((s, i) => {
    a.set([s.x, s.y, s.z, s.size], i * 4);
    b[i] = rng.next();
  });
  const geometry = instanced(plane, list.length, { mA: new InstancedBufferAttribute(a, 4), mB: new InstancedBufferAttribute(b, 1) });
  const mA = attribute('mA', 'vec4') as V4, seed = varying(attribute('mB', 'float')) as F;
  const m = glowMaterial('mist-sheets');
  m.blending = NormalBlending;
  const sway = U.time.mul(0.11).add(seed.mul(40)).sin().mul(0.7);
  m.positionNode = vec3(positionGeometry.x.mul(mA.w).add(mA.x).add(sway), mA.y, positionGeometry.y.negate().mul(mA.w).mul(0.75).add(mA.z));
  const g = positionWorld.xz;
  const drift = U.windShift.xz;
  const n = fields.noiseAt(g.mul(0.045).sub(drift.mul(0.012)).add(seed) as V2).r.mul(0.62).add(fields.noiseAt(g.mul(0.11).sub(drift.mul(0.03)).add(seed.mul(2.3)) as V2).r.mul(0.5));
  const r = uv().sub(0.5).length().mul(2);
  const alpha = smoothstep(float(1), float(0.15), r).mul(smoothstep(float(0.42), float(0.95), n)).mul(0.62);
  m.colorNode = vec4(mix(U.fogColor, U.voidColor, 0.35).mul(1.12), alpha);
  m.mrtNode = mrt({ normal: vec4(0), emissive: vec4(0) });
  return [geometry, m];
}

// ------------------------------------------------------------------------------------------------------ dust on demand

function createPuffs(plane: BufferGeometry, fields: LevelFields): { geometry: BufferGeometry; material: MeshBasicNodeMaterial; puff: Fixtures['puff'] } {
  const a = new Float32Array(PUFFS * 4), b = new Float32Array(PUFFS * 4);
  for (let i = 0; i < PUFFS; i++) a[i * 4 + 3] = -1e4;
  const attrA = new InstancedBufferAttribute(a, 4).setUsage(DynamicDrawUsage), attrB = new InstancedBufferAttribute(b, 4).setUsage(DynamicDrawUsage);
  const geometry = instanced(plane, PUFFS, { pA: attrA, pB: attrB });
  const pA = attribute('pA', 'vec4') as V4, pB = attribute('pB', 'vec4') as V4;
  const m = glowMaterial('dust-puffs');
  m.blending = NormalBlending;
  const k = U.time.sub(pA.w).div(PUFF_LIFE).clamp(0, 1);
  // Fast at first, then the air stops it.
  const reach = k.oneMinus().pow(3).oneMinus();
  const centre = pA.xyz.add(vec3(pB.x, pB.y, pB.z).mul(reach)).toVar();
  const live = U.time.sub(pA.w).lessThan(PUFF_LIFE);
  const size = select(live, pB.w.mul(reach.mul(1.5).add(0.45)), float(0));
  m.positionNode = centre.add(axis(0).mul(positionGeometry.x.mul(size))).add(axis(1).mul(positionGeometry.y.mul(size)));
  // A flash in the middle of the cloud must not turn it into a lamp.
  const lit = varying(pooledLight(centre as V3).min(vec3(1.5))) as V3;
  const age = varying(k) as F, seed = varying(pA.x.mul(3.7).add(pA.w.mul(1.3))) as F;
  const q = uv();
  const n = fields.noiseAt(q.mul(0.23).add(vec2(seed, seed.mul(0.7).sub(age.mul(0.05)))) as V2).r;
  const r = q.sub(0.5).length().mul(2);
  const alpha = smoothstep(float(1), float(0.1), r.add(n.sub(0.5).mul(0.9))).mul(age.oneMinus().pow(1.4)).mul(0.5)
    .mul(smoothstep(float(0), float(0.5), positionWorld.y));
  // Stone dust indoors, powder snow in the open, which the sky lights from all sides.
  const snowy = varying(fields.maskAt(centre.xz as V2).r) as F;
  const grit = mix(vec3(0.096, 0.086, 0.07), vec3(0.21, 0.225, 0.24), snowy);
  m.colorNode = vec4(grit.mul(lit.add(U.ambient.rgb.mul(snowy.mul(2)))), alpha);
  m.mrtNode = mrt({ normal: vec4(0), emissive: vec4(0) });

  const rng = new Rng(5);
  let at = 0;
  return {
    geometry,
    material: m,
    puff(x, y, z, size, count, dx, dz) {
      const now = U.time.value;
      for (let i = 0; i < count; i++) {
        const turn = rng.range(0, Math.PI * 2), push = size * rng.range(0.5, 1.5), o = at * 4;
        a[o] = x + Math.cos(turn) * size * 0.3;
        a[o + 1] = y + rng.range(0, size * 0.3);
        a[o + 2] = z + Math.sin(turn) * size * 0.3;
        a[o + 3] = now + i * 0.012;
        b[o] = Math.cos(turn) * push + dx * size;
        b[o + 1] = rng.range(0.15, 0.6) * size;
        b[o + 2] = Math.sin(turn) * push + dz * size;
        b[o + 3] = size * rng.range(0.7, 1.3);
        at = (at + 1) % PUFFS;
      }
      attrA.needsUpdate = true;
      attrB.needsUpdate = true;
    },
  };
}

// ------------------------------------------------------------------------------------------------------ station glyphs

const GLYPH_CELLS = 8;
/** Along a thread, which may be 11 m long. */
const THREAD_CELLS = 24;
/** Width of the sheet of the thread, and how far it reaches past the foe, metres: room for the ripples in front of him. */
const THREAD_WIDTH = 2.3, THREAD_PAST = 0.2;
/** Over the hero's own ice and fire on the ground, `Order.ground` of the effects, which would hide the signs in every fight; under smoke. */
const SIGN_ORDER = 25;
/** Half the depth of the frame of a bell at the most it is turned, metres. */
const BEHIND_BELL = 1.1;
/** Radius of the circle around the hero and around a bell, metres, and how far the sheet reaches past it. */
const MARK_RADIUS = 1.3, FOOT_RADIUS = 1.95, SIGN_REACH = 1.42;

/**
 * Waypoint ring on the ground, shrine aura, portal veil, chest shine, signs of the bells. gA.w = share of the time that is left
 * (signs) or length (thread), gB = kind, level, yaw, and a seed, the rule of a bell or the worth of a thread. Light is only
 * added; the lines of a bell also darken the ground around them, or nobody would see them on snow.
 */
function glyphs(plane: BufferGeometry, list: readonly GlyphSpec[], at: InstancedBufferAttribute, live: InstancedBufferAttribute, fields: LevelFields): Drawable {
  list.forEach((g, i) => {
    at.setXYZW(i, g.x, g.y, g.z, 1);
    live.setXYZW(i, g.kind, 1, g.yaw, g.rule ?? i * 0.61);
  });
  const geometry = instanced(plane, list.length, { gA: at, gB: live });
  const gA = attribute('gA', 'vec4') as V4, gB = attribute('gB', 'vec4') as V4;
  const m = glowMaterial('station-glyphs');
  const is = (kind: F, k: number): Node<'bool'> => kind.sub(k).abs().lessThan(0.5);
  const isRing = is(gB.x as F, GlyphKind.Waypoint), isPortal = is(gB.x as F, GlyphKind.Portal), isChest = is(gB.x as F, GlyphKind.Chest), isHoard = is(gB.x as F, GlyphKind.Hoard);
  const px = positionGeometry.x, py = positionGeometry.y;
  const flat = vec3(px.mul(3), 0, py.mul(-3));
  const veil = vec3(px.mul(2.05).mul(gB.z.cos()), py.add(0.5).mul(3.3), px.mul(-2.05).mul(gB.z.sin()));
  const aura = axis(0).mul(px.mul(2.2)).add(vec3(0, 1, 0).mul(py.add(0.5).mul(3.2)));
  // In front of the chest, which would hide most of it otherwise.
  const halo = axis(0).mul(px.mul(2.8)).add(axis(1).mul(py.mul(2.8))).add(axis(2).mul(0.8));
  const pool = vec3(px.mul(4.4), 0, py.mul(-4.4));
  // Upright behind the whole frame, so that bronze and timber stand dark against it, and in line with the bell from every
  // side of the picture. Taller than wide, because the camera looks down on it.
  const past = cameraPosition.sub(gA.xyz);
  const toll = vec3(px.mul(3.6), py.mul(5), 0).sub(past.mul(float(BEHIND_BELL).div(past.z)));
  const isBell = is(gB.x as F, GlyphKind.Bell), isSign = gB.x.greaterThan(GlyphKind.Bell + 0.5), isThread = is(gB.x as F, GlyphKind.BellThread);
  const isContract = is(gB.x as F, GlyphKind.Contract);
  const isGrave = is(gB.x as F, GlyphKind.Grave);
  const span = select(isGrave, float(CONTRACT.grave.reach * SIGN_REACH * 2), select(is(gB.x as F, GlyphKind.BellFoot).or(isContract), float(FOOT_RADIUS * SIGN_REACH * 2), float(MARK_RADIUS * SIGN_REACH * 2)));
  /** Metres beside and along the thread. */
  const strip = vec2(px.mul(THREAD_WIDTH), py.add(0.5).mul(gA.w.add(THREAD_PAST)));
  const way = vec2(gB.z.sin(), gB.z.cos());
  const spread = select(isThread, vec3(way.x.mul(strip.y).sub(way.y.mul(strip.x)), 0, way.y.mul(strip.y).add(way.x.mul(strip.x))), vec3(px.mul(span), 0, py.mul(span).negate()));
  const sheet = gA.xyz.add(spread).toVar();
  const ground = sheet.add(vec3(0, groundUnder(sheet.xz as V2), 0)).toVar();
  const sign = ground.add(normalize(cameraPosition.sub(ground)).mul(0.1));
  m.positionNode = select(isSign, sign, gA.xyz.add(select(isRing, flat, select(isPortal, veil, select(isChest, halo, select(isHoard, pool, select(isBell, toll, aura)))))));

  const kind = varying(gB.x) as F, level = varying(gB.y) as F, seed = varying(gB.w) as F, yaw = varying(gB.z) as F, left = varying(gA.w) as F, along = varying(strip) as V2;
  // Wakes up when the hero comes close.
  const near = varying(smoothstep(float(6), float(2), gA.xz.sub(U.hero.xz).length())) as F;
  // The light of a bell thins out in front of a hero who stands behind it.
  const beyond = gA.xz.sub(U.hero.xz);
  const veiled = varying(smoothstep(float(0.7), float(1.6), beyond.y).mul(smoothstep(float(5), float(3.5), beyond.y)).mul(smoothstep(float(2.4), float(1.2), beyond.x.abs())).mul(0.75).oneMinus()) as F;
  const breath = U.time.mul(1.4).add(seed.mul(9)).sin().mul(0.12).add(0.88);
  const q = uv().sub(0.5).mul(2);
  const shade = Fn(() => {
    const r = q.length();
    // Ring: two circles, sixteen nails pointing inwards, a slow inner wheel.
    const band = (at: number, w: number): F => smoothstep(float(w), float(0), r.sub(at).abs()) as F;
    const sector = (n: number, spin: F): F => {
      const c = spin.cos(), s = spin.sin();
      const p = vec2(q.x.mul(c).sub(q.y.mul(s)), q.x.mul(s).add(q.y.mul(c)));
      const th = p.y.atan(p.x).div(Math.PI * 2).mul(n);
      return fract(th.add(0.5)).sub(0.5).abs().div(n).mul(Math.PI * 2).mul(r) as F;
    };
    const nails = smoothstep(float(0.02), float(0.006), sector(16, float(0) as F).sub(smoothstep(float(0.68), float(0.8), r).mul(0.016)))
      .mul(smoothstep(float(0.6), float(0.62), r)).mul(smoothstep(float(0.82), float(0.8), r));
    const wheel = smoothstep(float(0.02), float(0.005), sector(5, U.time.mul(0.16) as F)).mul(smoothstep(float(0.18), float(0.2), r)).mul(smoothstep(float(0.5), float(0.48), r));
    const worn = fields.noiseAt(q.mul(0.31).add(seed) as V2).r.mul(0.9).add(0.35);
    const ring = band(0.86, 0.014).add(band(0.58, 0.012)).add(band(0.52, 0.007)).add(nails).add(wheel.mul(0.7)).mul(worn).add(smoothstep(float(1), float(0.3), r).mul(0.05));

    // Shrine: a soft column with sparks climbing in it.
    const up = q.y.mul(0.5).add(0.5);
    const lane = fields.noiseAt(vec2(q.x.mul(0.35).add(seed), up.mul(0.5).sub(U.time.mul(0.09))) as V2);
    const column = smoothstep(float(0.85), float(0), q.x.abs()).pow(2).mul(smoothstep(float(0), float(0.22), up)).mul(smoothstep(float(1), float(0.35), up));
    const spark = smoothstep(float(0.93), float(1), fields.noiseAt(vec2(q.x.mul(0.62).add(seed), up.mul(0.9).sub(U.time.mul(0.12))) as V2).b);
    const shrine = column.mul(lane.r.mul(0.42).add(spark.mul(1.2)));

    // Portal: a pointed sheet of pale mist, brightest where it licks along the frame.
    const edge = q.x.abs().add(smoothstep(float(0.05), float(1), q.y).pow(1.5).mul(0.95));
    const churn = fields.noiseAt(vec2(q.x.mul(0.22).add(q.y.mul(0.1)).add(U.time.mul(0.03)), q.y.mul(0.36).sub(U.time.mul(0.055))) as V2).r;
    const inside = smoothstep(float(1), float(0.72), edge).mul(smoothstep(float(-1), float(-0.55), q.y).mul(0.8).add(0.2));
    const portal = inside.mul(churn.pow(2).mul(0.6).add(smoothstep(float(0.25), float(0.9), edge.add(churn.sub(0.5).mul(0.8))).mul(0.42)));

    // Chest: a soft core with slow rays, and a warm pool on the floor around it.
    const turn = q.y.atan(q.x);
    const ray = turn.mul(5).add(U.time.mul(0.22)).sin().mul(turn.mul(3).sub(U.time.mul(0.31)).sin()).mul(0.5).add(0.5);
    const soft = r.oneMinus().max(0);
    const shine = soft.pow(2.4).mul(0.2).add(soft.pow(1.6).mul(ray.pow(3)).mul(smoothstep(float(0.04), float(0.42), r)).mul(0.3));
    const spill = soft.pow(1.7).mul(worn).mul(0.32);

    // Bell: a soft light that breathes with its swing and is gone where it meets the ground. Its sign lies on the ground.
    const glowing = soft.pow(1.7).mul(smoothstep(float(0.05), float(0.8), positionWorld.y)).mul(U.time.mul(Math.PI / 1.6).sin().mul(0.16).add(0.5)).mul(veiled);
    const threaded = is(kind, GlyphKind.BellThread), nailed = is(kind, GlyphKind.Contract), dug = is(kind, GlyphKind.Grave), out = q.mul(SIGN_REACH) as V2;
    const lines = select(threaded, bellThread(along.x as F, along.y as F, left, seed), select(nailed, nailedRing(out, seed, yaw), select(dug, graveRing(out, seed), bellSign(out, seed, yaw, left)))).mul(groundHolds(positionWorld.xz as V2)) as V2;
    const glow = select(nailed.or(dug), contractGlow(lines.x as F), bellGlow(lines.x as F, select(threaded, float(BellRule.Far), seed) as F));
    const bell = select(is(kind, GlyphKind.Bell), bellTone(seed).mul(glowing), glow.mul(1.5));
    const bed = select(kind.greaterThan(GlyphKind.Bell + 0.5), bellCover(lines), float(0)).mul(level.min(1));

    const cold = vec3(0.86, 0.95, 0.78), warm = vec3(1, 0.72, 0.38), pale = vec3(0.93, 0.94, 0.8), gold = vec3(1, 0.62, 0.2);
    const station = select(is(kind, GlyphKind.Waypoint), cold.mul(ring).mul(near.mul(1.3).add(0.45)), select(is(kind, GlyphKind.Portal), pale.mul(portal).mul(1.1),
      select(is(kind, GlyphKind.Chest), gold.mul(shine), select(is(kind, GlyphKind.Hoard), gold.mul(spill), warm.mul(shrine).mul(near.mul(0.6).add(0.6))))));
    return vec4(select(kind.greaterThan(GlyphKind.Bell - 0.5), bell, station.mul(breath)).mul(level), bed);
  });
  const lit = shade() as V4;
  m.premultipliedAlpha = true;
  m.blending = NormalBlending;
  m.outputNode = lit;
  m.mrtNode = mrt({ normal: vec4(0), emissive: vec4(lit.rgb.mul(0.8), lit.a) });
  return [geometry, m];
}
