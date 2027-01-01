import {
  AdditiveBlending, AnimationMixer, Color, DataTexture, DynamicDrawUsage, FloatType, InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBufferAttribute, LoopRepeat,
  Matrix4, Mesh, MeshBasicNodeMaterial, MeshStandardNodeMaterial, NearestFilter, PlaneGeometry, RGBAFormat,
  type BufferGeometry, type MeshStandardMaterial, type Node, type Object3D, type SkinnedMesh, type Texture,
} from 'three/webgpu';
import {
  Fn, If, attribute, cameraViewMatrix, diffuseColor, emissive, float, instanceIndex, int, ivec2, mix, mrt, normalLocal, normalMap, normalView, normalViewGeometry, normalWorld, normalize, output, positionGeometry, positionLocal, positionViewDirection, positionWorld, smoothstep,
  texture, textureLoad, uv, vec2, vec3, vec4,
} from 'three/tsl';
import { CAP } from '../core/constants';
import { Affix, Anim, ANIM_COUNT, ENEMY_TYPE_COUNT, EnemyState, EnemyType, Life, Status, Tier } from '../core/ids';
import { LOOKS as LOOK } from '../core/looks';
import { clamp01, lerp, lerpAngle, smoothstep as smooth } from '../core/math';
import { COMBAT, ENEMIES, WRIGHT_AI } from '../sim/tuning';
import type { World } from '../sim/world';
import { disposeTree, type CharacterAsset, type ClipInfo } from './character-loader';
import { groundHolds, groundUnder } from './ground-field';
import { fits, inSlices, pourPictures, pourVertices, refill, type Pause } from './late';
import { look as on, NOISE, U } from './uniforms';
import { atmosphere } from './weather';

type F = Node<'float'>;
type V2 = Node<'vec2'>;
type V3 = Node<'vec3'>;
type V4 = Node<'vec4'>;

const SAMPLE_FPS = 30;
/** Light that a body gives back is linear up to KNEE and never exceeds KNEE + SHOULDER, about 194 of 255 on the screen. */
const KNEE = 0.15;
const SHOULDER = 0.32;

/**
 * A type that would sink into the floor behind it.
 * `low`, `high`: share of the fog in front of the body that stays, at his feet and from 3.4 m up. `knee`, `shoulder`: limit of
 * the light that falls on him, not of the light that he gives back, so that dark stays dark right under a moon shaft.
 * `front`: share of the light that the hero gets from the side of the camera, times his own brightness: a mask shines, coal
 * and skin hardly change. `outline`: strength of his edge in the colour of the air.
 */
interface Look { low: number; high: number; knee: number; shoulder: number; front: number; outline: number }
/** Wystan is black, thin and high above the floor, and far from every lamp: fog was half of what one saw of him. */
const LOOKS: Readonly<Record<number, Look>> = { [EnemyType.Wright]: { low: 0.5, high: 0.15, knee: 0.06, shoulder: 0.16, front: 0.14, outline: 0.5 } };

const brightness = (c: V3): F => c.dot(vec3(0.2126, 0.7152, 0.0722)) as F;
/**
 * Output of a lit material whose own colour stays linear up to `knee` and never exceeds knee + shoulder. Its glow is not
 * limited. With `per`, the brightness of the surface, it is the light that is limited, and the pattern keeps its contrast.
 */
export const limited = (knee: number, shoulder: number, per: F = float(1) as F): V4 => Fn(() => {
  const own = output.rgb.sub(emissive).max(0).toVar() as V3;
  const bright = brightness(own).div(per).toVar();
  const over = bright.sub(knee).max(0);
  return vec4(own.mul(bright.sub(over).add(over.div(over.div(shoulder).add(1))).div(bright.max(0.001))).add(emissive), output.a);
})() as unknown as V4;
/**
 * Brightness of the painted surface: the measure of the light that falls on it. What is darker than `least` counts as
 * `least`, or black iron would lose its highlights. It also loses its pattern there: under a strong light everything
 * below `least` comes out equally bright.
 */
export const surfaceBrightness = (least: number): F => brightness(diffuseColor.rgb as unknown as V3).max(least) as F;

/* ------------------------------------------------------------------------------------------------ baked animation */

export interface BakedClips {
  /** One row per frame, 3 texels (3x4 matrix rows) per bone. */
  texture: DataTexture;
  /** By Anim id: first row, and number of intervals (rows - 1). */
  first: Int32Array;
  frames: Int32Array;
}

/** Writes the 3x4 rows of `m` at texel `at` of a bone texture. */
export function writeRows(m: Matrix4, out: Float32Array, at: number): void {
  const e = m.elements;
  for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) out[(at + r) * 4 + c] = e[c * 4 + r]!;
}

export function boneTexture(data: Float32Array<ArrayBuffer>, bones: number, rows: number): DataTexture {
  const t = new DataTexture(data, bones * 3, rows, RGBAFormat, FloatType);
  t.magFilter = t.minFilter = NearestFilter;
  t.needsUpdate = true;
  return t;
}

/** Samples every distinct clip at 30 fps. Clips that share a fallback share their rows. */
export function bakeClips(c: CharacterAsset, mesh: SkinnedMesh): BakedClips {
  const poses = bakePoses(c, mesh);
  for (;;) {
    const pose = poses.next();
    if (pose.done) return pose.value;
  }
}
/** The same, one pose per step: a great enemy has a thousand. */
export function* bakePoses(c: CharacterAsset, mesh: SkinnedMesh): Generator<void, BakedClips> {
  const { bones, boneInverses } = mesh.skeleton;
  const first = new Int32Array(ANIM_COUNT);
  const frames = new Int32Array(ANIM_COUNT);
  const at = new Map<ClipInfo, number>();
  let rows = 0;
  c.clips.forEach((clip, id) => {
    if (!at.has(clip)) {
      at.set(clip, rows);
      rows += Math.max(1, Math.round(clip.duration * SAMPLE_FPS)) + 1;
    }
    first[id] = at.get(clip)!;
    frames[id] = Math.max(1, Math.round(clip.duration * SAMPLE_FPS));
  });
  const data = new Float32Array(rows * bones.length * 12);
  const mixer = new AnimationMixer(c.root);
  const m = new Matrix4();
  for (const [clip, row] of at) {
    const action = mixer.clipAction(clip.clip).setLoop(LoopRepeat, Infinity).play();
    const n = Math.max(1, Math.round(clip.duration * SAMPLE_FPS));
    for (let f = 0; f <= n; f++) {
      action.time = (f / n) * clip.clip.duration;
      mixer.update(0);
      c.root.updateMatrixWorld(true);
      bones.forEach((b, i) => writeRows(m.multiplyMatrices(b.matrixWorld, boneInverses[i]!).multiply(mesh.bindMatrix), data, ((row + f) * bones.length + i) * 3));
      yield;
    }
    action.stop();
  }
  mixer.uncacheRoot(c.root);
  c.root.updateMatrixWorld(true);
  return { texture: boneTexture(data, bones.length, rows), first, frames };
}

const CHANNELS = ['x', 'y', 'z', 'w'] as const;

/** The three matrix rows of this vertex' weighted bones in texture row `row`. */
export function boneRows(tex: DataTexture, row: Node<'int'>): [V4, V4, V4] {
  const idx = attribute('skinIndex', 'uvec4');
  const w = attribute('skinWeight', 'vec4');
  const at = (k: number): V4 => CHANNELS
    .map((c) => (textureLoad(tex, ivec2(int(idx[c]).mul(3).add(k), row)) as unknown as V4).mul(w[c]) as V4)
    .reduce((a, b) => a.add(b) as V4);
  return [at(0), at(1), at(2)];
}
export const applyRows = (r: readonly [V4, V4, V4], v: V4): V3 => vec3(r[0].dot(v), r[1].dot(v), r[2].dot(v)) as V3;
export const turnY = (v: V3, s: F, c: F): V3 => vec3(v.x.mul(c).add(v.z.mul(s)), v.y, v.z.mul(c).sub(v.x.mul(s))) as V3;

/* --------------------------------------------------------------------------------------------------- pure mapping */

/** Maps sim progress to clip time so that the strike of the sim (simHit) lands exactly on the strike of the clip. */
export function warpStrike(t: number, simHit: number, clipHit: number): number {
  if (simHit <= 0 || clipHit <= 0 || simHit >= 1) return clamp01(t);
  return t < simHit ? (t / simHit) * clipHit : Math.min(1, clipHit + ((t - simHit) / (1 - simHit)) * (1 - clipHit));
}

/** Loop phase gained by moving (dx, dz) while facing `yaw`: backwards steps run the clip backwards. */
export function stridePhase(dx: number, dz: number, yaw: number, stride: number): number {
  const d = Math.hypot(dx, dz);
  // Longer jumps are teleports, not steps.
  if (stride <= 0 || d > 1.5) return 0;
  return ((dx * Math.sin(yaw) + dz * Math.cos(yaw) < -0.3 * d ? -1 : 1) * d) / stride;
}

/** What is left of the old pose when a cross-fade has run from 1 down to `fade`. */
const easeFade = (fade: number): number => fade * fade * (3 - 2 * fade);

/** The pose that a cross-fade starts from: two rows of the animation texture and the share of the second. */
export interface KeptPose { row: number; oldRow: number; olderRow: number; olderShare: number; fade: number }
/**
 * A clip change in the middle of a cross-fade: three rows can be on the screen, two can be kept. The one that shows
 * least goes, which is none at all unless this fade had interrupted another one.
 */
export function keepPose(p: KeptPose): void {
  const old = easeFade(p.fade);
  const a = 1 - old;
  const b = old * (1 - p.olderShare);
  const c = old * p.olderShare;
  if (a >= b || a >= c) {
    const second = b >= c;
    if (second) p.olderRow = p.oldRow;
    p.oldRow = p.row;
    p.olderShare = Math.max(b, c) / (a + Math.max(b, c));
  }
  p.fade = 1;
}

/** 0..1: brightest for two frames, gone after the third. */
export const flashCurve = (flash: number): number => smooth(0.05, 0.6, flash);

/** Seconds that a body needs to take a light blow. */
const FLINCH = 0.13;
const FROZEN_START = 0.04;
const FROZEN_SECONDS = 0.5;
/** Corpses lie until COMBAT.corpseTime; those killed while frozen fall apart at once. */
export function dissolveAt(age: number, frozen: boolean): number {
  return frozen ? clamp01((age - FROZEN_START) / FROZEN_SECONDS) : clamp01((age - COMBAT.corpseTime) / COMBAT.dissolveTime);
}

/** Seconds after death until the light of a body goes out, 0 when not named. Wystan lies down among his candles before he shuts the lid. */
const LIT_FOR: Readonly<Record<number, number>> = { [EnemyType.Wright]: WRIGHT_AI.deathShakes[1] };

const wrap = (v: number): number => v - Math.floor(v);

/* ------------------------------------------------------------------------------------------------------- material */

/** Floats per instance: six vec4, see INST. */
const STRIDE = 24;
const INST = ['iPose', 'iAnim', 'iFx', 'iStatus', 'iRim', 'iMore'] as const;

const smoothF = (a: number, b: number, v: F): F => smoothstep(float(a), float(b), v) as F;

export interface SurfaceMaps {
  base: V4;
  rough: F;
  metal: F;
  glow: V3;
}
/** The colour, roughness, metalness and emission of a loaded glTF material as nodes. */
export function surfaceOf(src: MeshStandardMaterial): SurfaceMaps {
  const tap = (t: Texture | null): V4 | null => (t ? (texture(t) as unknown as V4) : null);
  const base = tap(src.map);
  const rough = tap(src.roughnessMap);
  const metal = tap(src.metalnessMap);
  const glow = tap(src.emissiveMap);
  const tint = vec4(src.color.r, src.color.g, src.color.b, 1) as V4;
  const heat = vec3(src.emissive.r, src.emissive.g, src.emissive.b).mul(src.emissiveIntensity) as V3;
  return {
    base: base ? (base.mul(tint) as V4) : tint,
    rough: (rough ? rough.g.mul(src.roughness) : float(src.roughness)) as F,
    // The scene has no environment map: full metal would be black wherever no light is mirrored.
    metal: (metal ? metal.b : float(1)).mul(src.metalness * 0.6) as F,
    glow: (glow ? glow.rgb.mul(heat) : heat) as V3,
  };
}
export function copyNormalMap(src: MeshStandardMaterial, to: MeshStandardNodeMaterial): void {
  if (src.normalMap) to.normalNode = normalMap(texture(src.normalMap), vec2(src.normalScale.x, src.normalScale.y));
  if (src.aoMap) to.aoNode = texture(src.aoMap).r;
}

export const fresnel = (power: number): F => (normalView.dot(positionViewDirection) as F).saturate().oneMinus().pow(power) as F;

/** Noise that sticks to the bind pose, about `metres` per tile. */
export const bodyNoise = (metres: number): V4 => {
  const p = positionGeometry;
  return texture(NOISE, vec2(p.x.add(p.z.mul(0.73)), p.y.add(p.z.mul(0.41))).div(metres)) as unknown as V4;
};

function crowdMaterial(src: MeshStandardMaterial, baked: BakedClips, height: number, dissolving: boolean, look?: Look): MeshStandardNodeMaterial {
  const [pose, anim, fx, status, rim, more] = INST.map((n) => attribute(n, 'vec4') as unknown as V4) as [V4, V4, V4, V4, V4, V4];
  const m = new MeshStandardNodeMaterial();
  m.name = `crowd ${src.name}${dissolving ? ' dissolving' : ''}`;
  m.side = src.side;

  m.positionNode = Fn(() => {
    const sample = (row: F): [V4, V4, V4] => {
      const at = int(row.floor()) as Node<'int'>;
      const f = row.fract();
      const a = boneRows(baked.texture, at);
      const b = boneRows(baked.texture, at.add(1) as Node<'int'>);
      return [mix(a[0], b[0], f), mix(a[1], b[1], f), mix(a[2], b[2], f)] as unknown as [V4, V4, V4];
    };
    const now = sample(anim.y as F);
    const r0 = now[0].toVar();
    const r1 = now[1].toVar();
    const r2 = now[2].toVar();
    If(anim.w.greaterThan(0), () => {
      const kept = sample(anim.z as F);
      const o0 = kept[0].toVar();
      const o1 = kept[1].toVar();
      const o2 = kept[2].toVar();
      If(more.w.greaterThan(0), () => {
        const older = sample(more.z as F);
        o0.assign(mix(o0, older[0], more.w));
        o1.assign(mix(o1, older[1], more.w));
        o2.assign(mix(o2, older[2], more.w));
      });
      r0.assign(mix(r0, o0, anim.w));
      r1.assign(mix(r1, o1, anim.w));
      r2.assign(mix(r2, o2, anim.w));
    });
    const rows = [r0, r1, r2] as unknown as [V4, V4, V4];
    const s = pose.w.sin().toVar() as F;
    const c = pose.w.cos().toVar() as F;
    const p = applyRows(rows, vec4(positionLocal, 1) as V4);
    const n = applyRows(rows, vec4(normalLocal, 0) as V4);
    normalLocal.assign(normalize(turnY(n.toVar() as V3, s, c)));
    return turnY(p.mul(anim.x).toVar() as V3, s, c).add(pose.xyz);
  })();

  const flash = fx.x as F;
  const dissolve = fx.y as F;
  const frostEdge = fx.z as F;
  const windup = fx.w as F;
  const [chill, frozen, burn, venom] = [status.x, status.y, status.z, status.w] as [F, F, F, F];
  const seed = rim.w as F;
  const surface = surfaceOf(src);
  const noise = bodyNoise(height * 0.55).toVar() as V4;
  const grain = noise.b.mul(0.55).add(noise.r.mul(0.45)).sub(0.24).div(0.52).saturate() as F;
  const facing = fresnel(1).toVar() as F;
  const edge = facing.pow(3) as F;
  /** The same from the shape of the mesh alone: the relief of the texture would break an outline into points. */
  const round = (normalViewGeometry.dot(positionViewDirection) as F).saturate().oneMinus().toVar() as F;
  const cold = on('cold');

  if (dissolving) m.maskNode = grain.greaterThan(dissolve.mul(1.04).sub(0.02));

  const skin = Fn(() => {
    const c = surface.base.rgb.toVar() as V3;
    // Same hue family, different dirt: value +-14 %, a slight warm or cold drift.
    c.mulAssign(seed.mul(0.28).add(0.86));
    c.mulAssign(mix(vec3(1.07, 1, 0.92), vec3(0.94, 1, 1.05), seed.mul(7.31).fract()));
    const luma = c.dot(vec3(0.3, 0.5, 0.2));
    c.assign(mix(c, vec3(0.42, 0.62, 0.86).mul(luma.mul(1.7).add(0.03)), chill.mul(mix(float(0.62), float(0.5), cold))));
    c.assign(mix(c, vec3(0.45, 0.63, 0.05).mul(luma.mul(1.5).add(0.02)), venom.mul(0.42)));
    c.assign(mix(c, vec3(0.012, 0.009, 0.008), burn.mul(smoothF(0.35, 0.75, noise.r as F)).mul(0.7)));
    const ice = mix(vec3(0.1, 0.24, 0.36), vec3(0.62, 0.8, 0.9), smoothF(0.42, 0.7, grain)).mul(luma.mul(1.4).add(0.55));
    c.assign(mix(c, ice, frozen.mul(0.86)));
    // A struck body takes a warm tint. The white of the blow is the spark in front of it (vfx/presets/hitspark).
    return vec4(mix(c, vec3(1, 0.8, 0.52), flash.mul(0.22)), 1);
  })();
  m.colorNode = skin;
  // A smooth skin of ice turns every fold of the relief into a spark of its own.
  m.roughnessNode = mix(mix(surface.rough, mix(float(0.14), float(0.45), cold), frozen.mul(0.8)), mix(float(0.4), surface.rough, cold), chill.mul(0.4));
  m.metalnessNode = surface.metal.mul(frozen.oneMinus());

  m.emissiveNode = Fn(() => {
    const pulse = U.time.mul(17).add(seed.mul(20)).sin().mul(0.18).add(0.82);
    const e = surface.glow.mul(windup.mul(4).add(more.x).mul(frozen.mul(0.85).oneMinus())).toVar() as V3;
    e.addAssign(vec3(1, 0.24, 0.06).mul(edge.mul(windup).mul(pulse).mul(0.34)));
    // Dark bodies on a dark floor keep an outline in the colour of the air.
    const above = normalWorld.y.mul(0.65).add(0.35).saturate();
    e.addAssign(U.ambient.rgb.mul(mix(edge.mul(0.14), round.pow(2.5).mul(above).mul(0.8), on('rims'))).mul(look?.outline ?? 1));
    // Elite and champion rim from above and behind; polished trim picks the colour up too.
    const lit = normalWorld.y.mul(0.5).add(0.62).saturate();
    e.addAssign(rim.rgb.mul(edge.mul(lit).mul(0.8).add(surface.metal.mul(0.07))));
    const flow = texture(NOISE, vec2(positionGeometry.x.add(positionGeometry.z), positionGeometry.y.sub(U.time.mul(0.55))).mul(0.9)).g as unknown as F;
    const ember = smoothF(0.53, 0.8, flow.mul(0.6).add(grain.mul(0.4)) as F);
    e.addAssign(mix(vec3(0.8, 0.11, 0.015), vec3(1, 0.5, 0.14), ember).mul(ember.mul(burn).mul(1.25)));
    e.addAssign(vec3(0.3, 0.68, 1).mul(mix(
      facing.pow(2).mul(frozen).mul(0.75).add(edge.mul(chill).mul(0.28)),
      round.pow(2).mul(frozen).mul(0.4).add(round.pow(3).mul(chill).mul(0.1)),
      cold,
    )));
    e.addAssign(vec3(0.42, 0.75, 0.08).mul(edge.mul(venom).mul(0.4)));
    e.addAssign(vec3(1, 0.9, 0.74).mul(edge.mul(more.y).mul(0.6)));
    if (dissolving) {
      const burnLine = smoothF(0.1, 0, grain.sub(dissolve) as F).mul(smoothF(0, 0.02, dissolve));
      e.addAssign(mix(vec3(1.6, 0.5, 0.1), vec3(0.45, 0.95, 1.6), frostEdge).mul(burnLine).mul(1.6));
    }
    e.addAssign(mix(vec3(0.8, 0.36, 0.1), vec3(1, 0.8, 0.5), flash).mul(flash).mul(facing.pow(2).mul(0.6).add(0.06)));
    return e;
  })();
  // Moon shafts and the hero light hang at the height of a giant's back, where the inverse square burns him white.
  if (look) {
    m.fog = false;
    const lit = limited(look.knee, look.shoulder, surfaceBrightness(0.12)).toVar() as V4;
    const own = lit.rgb.add(diffuseColor.rgb.mul(U.heroFront.rgb).mul(brightness(diffuseColor.rgb as V3).mul(facing.oneMinus()).mul(look.front)));
    const air = atmosphere(positionWorld, cameraViewMatrix.mul(vec4(positionWorld, 1)).z.negate() as F).toVar();
    m.outputNode = vec4(mix(own, air.rgb, air.a.mul(mix(float(look.low), float(look.high), smoothF(0.8, 3.4, positionWorld.y.sub(pose.y) as F)))), lit.a);
  } else m.outputNode = limited(KNEE, SHOULDER);
  copyNormalMap(src, m);
  return m;
}

/* ------------------------------------------------------------------------------------------------------ one draw */

/**
 * One enemy type (one mesh of it): static geometry of the asset plus an instance buffer that is refilled every frame.
 * Dissolving bodies have a draw of their own: a material that discards costs the GPU its hidden surface removal, which
 * made 40 enemies 1.5 ms slower on an M4. The draw has no instances most of the time.
 */
class CrowdMesh {
  readonly mesh: Mesh;
  readonly data: Float32Array;
  count = 0;
  private readonly buffer: InstancedInterleavedBuffer;
  private readonly geometry: InstancedBufferGeometry;
  private readonly material: MeshStandardNodeMaterial;

  constructor(baked: BakedClips, src: SkinnedMesh, height: number, dissolving: boolean, look?: Look) {
    this.data = new Float32Array((CAP.enemies + CORPSE_SLOTS) * STRIDE);
    this.geometry = instancedFrom(src.geometry);
    this.buffer = new InstancedInterleavedBuffer(this.data, STRIDE);
    this.buffer.setUsage(DynamicDrawUsage);
    INST.forEach((n, i) => this.geometry.setAttribute(n, new InterleavedBufferAttribute(this.buffer, 4, i * 4)));
    this.geometry.instanceCount = 0;
    this.material = crowdMaterial(src.material as MeshStandardMaterial, baked, height, dissolving, look);
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.name = this.material.name;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = this.mesh.receiveShadow = true;
  }

  /** Other vertices for the same material. */
  pour(from: BufferGeometry): void {
    pourVertices(this.geometry, from);
  }

  commit(): void {
    this.geometry.instanceCount = this.count;
    if (this.count > 0) this.buffer.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}

/** Shares the vertex data of `g`: nothing is uploaded twice. */
export function instancedFrom(g: BufferGeometry): InstancedBufferGeometry {
  const out = new InstancedBufferGeometry();
  out.setIndex(g.index);
  for (const n of ['position', 'normal', 'uv', 'skinIndex', 'skinWeight']) {
    const a = g.getAttribute(n);
    if (a) out.setAttribute(n, a);
  }
  return out;
}

/* ------------------------------------------------------------------------------------------------------ elite aura */

const AURA_STRIDE = 8;
const AURA_CAP = 24;

/** Ring accent per affix bit; crimson without one. None is the red-orange of ground danger. */
const CRIMSON = new Color(0xd01828);
const AFFIX_TINT: readonly Color[] = [0x4fb6ff, 0xffb02e, 0xe0142c, 0xb39a70, 0xffe27a, 0x7f92ff, 0x86d13c, 0x9d6bff].map((c) => new Color(c));
function affixColor(bits: number): Color {
  for (let b = 0; b < AFFIX_TINT.length; b++) if (bits & (1 << b)) return AFFIX_TINT[b]!;
  return CRIMSON;
}

/** Thin crimson ring with slowly turning arcs in the affix colour under every elite. One draw. */
class EliteAura {
  private readonly data = new Float32Array(AURA_CAP * AURA_STRIDE);
  private readonly buffer = new InstancedInterleavedBuffer(this.data, AURA_STRIDE);
  private readonly geometry = new InstancedBufferGeometry();
  private readonly material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending });
  private readonly mesh: Mesh;
  private count = 0;

  constructor(parent: Object3D) {
    const quad = new PlaneGeometry(2, 2, 8, 8).rotateX(-Math.PI / 2);
    this.geometry.setIndex(quad.index);
    this.geometry.setAttribute('position', quad.getAttribute('position'));
    this.geometry.setAttribute('uv', quad.getAttribute('uv'));
    this.buffer.setUsage(DynamicDrawUsage);
    this.geometry.setAttribute('aPlace', new InterleavedBufferAttribute(this.buffer, 4, 0));
    this.geometry.setAttribute('aTint', new InterleavedBufferAttribute(this.buffer, 4, 4));
    this.geometry.instanceCount = 0;
    const place = attribute('aPlace', 'vec4') as unknown as V4;
    const tint = attribute('aTint', 'vec4') as unknown as V4;
    const m = this.material;
    m.name = 'elite aura';
    m.fog = false;
    const at = positionLocal.xz.mul(place.w).add(place.xy).toVar() as V2;
    m.positionNode = vec3(at.x, groundUnder(at).add(0.035).add(instanceIndex.toFloat().mul(0.0008)), at.y);
    const p = uv().sub(0.5).mul(2).toVar() as V2;
    const r = p.length().toVar() as F;
    const a = p.y.atan(p.x) as F;
    const line = (at: number, w: number): F => smoothF(w, 0, r.sub(at).abs() as F);
    const spin = U.time.mul(0.55).add(place.z.mul(6.28));
    const arcs = smoothF(0.1, 0.55, a.mul(3).add(spin).sin() as F);
    const nails = smoothF(0.975, 0.997, a.mul(4).sub(spin.mul(0.8)).cos() as F).mul(smoothF(0.12, 0.09, r.sub(0.72).abs() as F));
    const wear = (texture(NOISE, p.mul(0.35).add(place.z)) as unknown as V4).b.mul(0.7).add(0.55);
    const crimson = vec3(0.86, 0.035, 0.05).mul(line(0.93, 0.028).add(line(0.93, 0.12).mul(0.22)));
    const accent = tint.rgb.mul(line(0.84, 0.03).mul(arcs).add(nails).add(smoothF(1, 0.35, r).mul(smoothF(0.2, 0.9, r)).mul(0.05)));
    const glow = crimson.add(accent).mul(wear).mul(tint.w).mul(groundHolds(positionWorld.xz as V2)).toVar() as V3;
    m.colorNode = vec4(glow.mul(1.1), 1);
    m.mrtNode = mrt({ normal: vec4(0), emissive: vec4(glow.mul(0.8), 1) });
    this.mesh = new Mesh(this.geometry, m);
    this.mesh.name = 'elite aura';
    this.mesh.frustumCulled = false;
    parent.add(this.mesh);
  }

  begin(): void {
    this.count = 0;
  }
  push(x: number, z: number, radius: number, seed: number, c: Color, strength: number): void {
    if (this.count >= AURA_CAP) return;
    const o = this.count++ * AURA_STRIDE;
    const d = this.data;
    d[o] = x;
    d[o + 1] = z;
    d[o + 2] = seed;
    d[o + 3] = radius;
    d[o + 4] = c.r;
    d[o + 5] = c.g;
    d[o + 6] = c.b;
    d[o + 7] = strength;
  }
  end(): void {
    this.geometry.instanceCount = this.count;
    if (this.count > 0) this.buffer.needsUpdate = true;
  }
  dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}

/* ---------------------------------------------------------------------------------------------------------- crowd */

/** Lying bodies outside the enemy pool. Beyond this many the oldest one starts to dissolve. */
export const CORPSES = 40;
const CORPSE_SLOTS = CORPSES + 8;
/** Metres from the hero beyond which nothing can be on screen or cast a visible shadow. */
const DRAW_RADIUS = 27;
const FADE_LOCO = 0.15;
const FADE_ACTION = 0.1;
const FADE_HIT = 0.08;

/** Bodies of one frame that flash at full strength when they are struck together. */
const FULL_FLASHES = 3;
/** The boss is hit all the time and fills a fifth of the picture. */
const BOSS_FLASH = 0.3;

const ease = (a: Float32Array, i: number, to: number, up: number, down: number): void => {
  a[i] = a[i]! + (to - a[i]!) * (to > a[i]! ? up : down);
};

/** What the view remembers per pool slot between frames. */
function createMemory(n: number) {
  const f = (): Float32Array => new Float32Array(n);
  return {
    life: new Uint8Array(n), type: new Uint8Array(n), anim: new Uint8Array(n), frozenDeath: new Uint8Array(n), seed: f(),
    /** Last drawn transform: also what a corpse inherits. */
    x: f(), y: f(), z: f(), yaw: f(), scale: f(),
    /** Fractional texture rows: current clip, and the frozen pose (see keepPose) that fades out with `fade` 1..0. */
    row: f(), oldRow: f(), olderRow: f(), olderShare: f(), fade: f(), fadeRate: f(),
    phase: f(), animT: f(), step: f(), age: f(),
    chill: f(), frozen: f(), burn: f(), venom: f(), glow: f(),
    /** Seconds since the last blow, its flash as it was in the last frame, and which way it turned him. */
    hit: f(), lit: f(), turned: f(),
    /** What the blow adds to the drawn place and direction. Kept apart: his steps are counted from where he really is. */
    pushX: f(), pushZ: f(), twist: f(),
  };
}

export class Crowd {
  /** Enemies and corpses drawn this frame. */
  drawn = 0;
  /** By enemy type, one entry per mesh of the asset. */
  private readonly solid: CrowdMesh[][];
  private readonly dissolving: CrowdMesh[][];
  private readonly all: CrowdMesh[];
  /** One per enemy type: the meshes of a character share their skeleton. */
  private readonly baked: BakedClips[];
  private readonly clips: ClipInfo[][];
  /** Share of an attack that is wind-up, by type and Anim id. */
  private readonly strikeAt = new Float32Array(ENEMY_TYPE_COUNT * ANIM_COUNT);
  private readonly m = createMemory(CAP.enemies);
  private readonly c = createMemory(CORPSE_SLOTS);
  private readonly aura: EliteAura;
  private readonly kept: KeptPose = { row: 0, oldRow: 0, olderRow: 0, olderShare: 0, fade: 0 };
  private world: World | null = null;
  private tick = 0;
  private hover = -1;
  /** Strength of all flashes: a swing through a whole pack lights up as much picture as one through three bodies. */
  private glare = 1;

  constructor(private readonly parent: Object3D, fx: Object3D, private readonly assets: CharacterAsset[]) {
    this.clips = assets.map((a) => a.clips);
    this.baked = assets.map((a) => bakeClips(a, a.meshes[0]!));
    this.solid = assets.map((_, t) => this.draws(t, false));
    this.dissolving = assets.map((_, t) => this.draws(t, true));
    this.all = [...this.solid, ...this.dissolving].flat();
    this.aura = new EliteAura(fx);
    for (let t = 0; t < ENEMY_TYPE_COUNT; t++) for (const a of ENEMIES[t]!.attacks) this.strikeAt[t * ANIM_COUNT + a.anim] = a.windup / (a.windup + a.active + a.recover);
  }

  private draws(type: number, dissolves: boolean): CrowdMesh[] {
    const a = this.assets[type]!;
    const list = a.meshes.map((mesh) => new CrowdMesh(this.baked[type]!, mesh, a.height, dissolves, LOOKS[type]));
    for (const d of list) this.parent.add(d.mesh);
    return list;
  }

  /** Puts the model of a type in the place of its shell. Nobody of this type is in the world until then. */
  async receive(type: number, real: CharacterAsset, pause: Pause): Promise<void> {
    const shell = this.assets[type]!;
    const [from, to] = [real.meshes[0]!, shell.meshes[0]!];
    const baked = await inSlices(bakePoses(real, from), pause);
    const old = this.baked[type]!;
    if (real.meshes.length === 1 && real.height === shell.height && fits(to, from)) {
      await pourPictures(to, from, pause);
      refill(old.texture, baked.texture);
      this.baked[type] = { ...baked, texture: old.texture };
      await pause();
      for (const d of [...this.solid[type]!, ...this.dissolving[type]!]) d.pour(from.geometry);
      shell.shell = false;
    } else {
      // A stand-in, or a file that has changed: it gets materials of its own, which costs a moment.
      this.baked[type] = baked;
      this.assets[type] = real;
      for (const list of [this.solid, this.dissolving]) {
        for (const d of list[type]!) {
          this.all.splice(this.all.indexOf(d), 1);
          d.dispose();
        }
        this.all.push(...(list[type] = this.draws(type, list === this.dissolving)));
      }
      old.texture.dispose();
      disposeTree(shell.root);
    }
    this.clips[type] = real.clips;
  }

  /** Enemy under the cursor, or -1. */
  setHover(i: number): void {
    this.hover = i;
  }

  sync(w: World, alpha: number, dt: number): void {
    if (w !== this.world) this.forget(w);
    const steps = w.tick - this.tick;
    this.tick = w.tick;
    for (const d of this.all) d.count = 0;
    this.aura.begin();
    this.drawn = 0;
    const e = w.enemies;
    const m = this.m;
    let struck = 0;
    for (let i = 0; i < e.cap; i++) if (e.life[i] !== Life.Free) struck += flashCurve(e.flash[i]!);
    this.glare = Math.min(1, FULL_FLASHES / Math.max(1, struck));
    for (let i = 0; i < e.cap; i++) {
      const life = e.life[i]!;
      if (m.life[i] === Life.Dying && (life !== Life.Dying || e.seed[i] !== m.seed[i])) this.bury(i);
      if (life === Life.Free) m.life[i] = Life.Free;
      else {
        this.animate(w, i, alpha, dt, steps);
        this.draw(w, i);
      }
    }
    this.syncCorpses(w, dt);
    for (const d of this.all) d.commit();
    this.aura.end();
  }

  private forget(w: World): void {
    this.world = w;
    this.tick = w.tick;
    this.m.life.fill(Life.Free);
    this.c.life.fill(Life.Free);
    this.hover = -1;
  }

  /** Advances the clip rows and smoothed effects of one enemy. */
  private animate(w: World, i: number, alpha: number, dt: number, steps: number): void {
    const e = w.enemies;
    const m = this.m;
    const type = e.type[i]!;
    const anim = e.anim[i]!;
    const seed = e.seed[i]!;
    const fresh = m.life[i] === Life.Free || m.seed[i] !== seed;
    const x = lerp(e.px[i]!, e.x[i]!, alpha);
    const z = lerp(e.pz[i]!, e.z[i]!, alpha);
    const yaw = lerpAngle(e.pyaw[i]!, e.yaw[i]!, alpha);
    const scale = e.scale[i] || 1;
    const clip = this.clips[type]![anim]!;
    const baked = this.baked[type]!;
    const simT = e.animT[i]!;

    if (fresh) {
      m.seed[i] = seed;
      m.type[i] = type;
      m.fade[i] = m.olderShare[i] = 0;
      m.step[i] = 0;
      m.phase[i] = seed;
      m.chill[i] = m.frozen[i] = m.burn[i] = m.venom[i] = m.glow[i] = 0;
      m.frozenDeath[i] = 0;
      m.hit[i] = 1;
      m.lit[i] = 0;
    } else if (anim !== m.anim[i] || (!clip.loop && simT < m.animT[i]! - 0.2)) {
      const { kept } = this;
      kept.row = m.row[i]!;
      kept.oldRow = m.oldRow[i]!;
      kept.olderRow = m.olderRow[i]!;
      kept.olderShare = m.olderShare[i]!;
      kept.fade = m.fade[i]!;
      keepPose(kept);
      m.oldRow[i] = kept.oldRow;
      m.olderRow[i] = kept.olderRow;
      m.olderShare[i] = kept.olderShare;
      m.fade[i] = 1;
      m.fadeRate[i] = 1 / (anim === Anim.Hit || anim === Anim.Death || anim === Anim.Death2 ? FADE_HIT : anim <= Anim.Run ? FADE_LOCO : FADE_ACTION);
      m.step[i] = 0;
      if (anim === Anim.Walk || anim === Anim.Run) {
        if (m.anim[i] !== Anim.Walk && m.anim[i] !== Anim.Run) m.phase[i] = seed;
      }
    } else if (steps > 0) m.step[i] = Math.max(0, (simT - m.animT[i]!) / steps);

    const t = Math.max(0, simT - m.step[i]! * (1 - alpha));
    let phase: number;
    if (clip.stride > 0) phase = m.phase[i] = wrap(m.phase[i]! + (fresh ? 0 : stridePhase(x - m.x[i]!, z - m.z[i]!, yaw, clip.stride * scale)));
    else if (clip.loop) phase = wrap(t / clip.duration + seed);
    else phase = warpStrike(t, this.strikeAt[type * ANIM_COUNT + anim]!, clip.hitStart);
    m.row[i] = baked.first[anim]! + phase * baked.frames[anim]!;
    m.anim[i] = anim;
    m.animT[i] = simT;
    if (m.fade[i]! > 0) m.fade[i] = Math.max(0, m.fade[i]! - dt * m.fadeRate[i]!);
    m.x[i] = x;
    m.z[i] = z;
    m.y[i] = e.y[i]!;
    m.yaw[i] = yaw;
    m.scale[i] = scale;

    this.flinch(w, i, dt);
    if (e.life[i] === Life.Dying && m.life[i] !== Life.Dying) m.frozenDeath[i] = m.frozen[i]! > 0.4 ? 1 : 0;
    m.life[i] = e.life[i]!;
    m.age[i] = e.deathT[i]!;

    const s = e.status[i]!;
    const dying = e.life[i] === Life.Dying;
    const up = 1 - Math.exp(-14 * dt);
    const down = 1 - Math.exp(-(dying ? 1.6 : 6) * dt);
    ease(m.chill, i, s & Status.Chill ? 1 : 0, up, down);
    if (s & Status.Frozen) m.frozen[i] = Math.min(1, m.frozen[i]! + dt * 16);
    else ease(m.frozen, i, 0, up, down);
    // On a great enemy the flames are as large as he is: they may not cover what his arms announce.
    ease(m.burn, i, s & Status.Burn ? (e.tier[i] === Tier.Boss ? 0.45 : 1) : 0, up, down);
    ease(m.venom, i, e.affix[i]! & Affix.Plagued && !dying ? 0.8 : 0, up, down);
    const winding = e.state[i] === EnemyState.Windup && !dying;
    ease(m.glow, i, winding ? 0.3 + 0.7 * clamp01(e.stateT[i]! / Math.max(0.05, e.stateDur[i]!)) : 0, up, down);
  }

  /** A blow turns the body and pushes it away from the hero, whole in the first frame and gone in FLINCH seconds. The world does not know of it. */
  private flinch(w: World, i: number, dt: number): void {
    const e = w.enemies;
    const m = this.m;
    m.hit[i] = Math.min(1, m.hit[i]! + dt);
    // The flash of a new blow is brighter than what is left of the last one.
    if (e.flash[i]! > m.lit[i]!) {
      m.hit[i] = 0;
      m.turned[i] = m.turned[i]! > 0 ? -1 : 1;
    }
    m.lit[i] = e.flash[i]!;
    m.pushX[i] = m.pushZ[i] = m.twist[i] = 0;
    if (!LOOK.flinch || m.hit[i]! >= FLINCH || e.life[i] !== Life.Alive || e.status[i]! & Status.Frozen) return;
    const left = 1 - m.hit[i]! / FLINCH;
    // Heavy ones hardly move, and who winds up a blow keeps the pose that announces it.
    const k = left * left * clamp01(0.55 / Math.max(0.3, e.radius[i]!)) * (e.tier[i] === Tier.Boss ? 0.15 : e.state[i] === EnemyState.Windup ? 0.5 : 1);
    const dx = m.x[i]! - w.hero.x;
    const dz = m.z[i]! - w.hero.z;
    const far = Math.hypot(dx, dz) || 1;
    m.twist[i] = 0.5 * k * m.turned[i]!;
    m.pushX[i] = (dx / far) * 0.14 * k;
    m.pushZ[i] = (dz / far) * 0.14 * k;
  }

  private draw(w: World, i: number): void {
    const e = w.enemies;
    const m = this.m;
    const dying = m.life[i] === Life.Dying;
    const boss = e.tier[i] === Tier.Boss;
    const flash = flashCurve(e.flash[i]!) * this.glare * U.flashes.value * (boss ? BOSS_FLASH : 1);
    // A killed body keeps a warm afterglow for about ten frames.
    const heat = dying ? Math.max(flash, 0.34 * this.glare * (1 - clamp01(m.age[i]! / 0.18))) : flash;
    const type = m.type[i]!;
    if (!this.emit(w, m, i, heat, boss ? 0.35 + 0.65 * e.phase[i]! : 1, i === this.hover && !dying ? 1 : 0)) return;
    const tier = e.tier[i]!;
    if (dying || (tier !== Tier.Elite && tier !== Tier.Champion && e.shield[i]! <= 0)) return;
    // Crimson for all of them, so that "elite" reads at once: the ring on the ground tells the affix.
    const k = tier === Tier.Elite ? 0.75 : tier === Tier.Champion ? 0.3 : 0;
    const ward = e.shield[i]! > 0 ? 0.8 + 0.2 * Math.sin(w.time * 5) : 0;
    for (const d of this.solid[type]!) {
      const o = (d.count - 1) * STRIDE + 16;
      d.data[o] = CRIMSON.r * k + 0.2 * ward;
      d.data[o + 1] = CRIMSON.g * k + 0.3 * ward;
      d.data[o + 2] = CRIMSON.b * k + 0.7 * ward;
    }
    if (tier === Tier.Elite) this.aura.push(m.x[i]!, m.z[i]!, Math.max(0.78, e.radius[i]! * 1.15 + 0.32), m.seed[i]!, affixColor(e.affix[i]!), clamp01(m.y[i]! + 1));
  }

  /** Appends one body to the draws of its type. Returns false when it is out of range or fully dissolved. */
  private emit(w: World, s: ReturnType<typeof createMemory>, i: number, flash: number, glow: number, hover: number): boolean {
    const dx = s.x[i]! - w.hero.x;
    const dz = s.z[i]! - w.hero.z;
    const gone = s.life[i] === Life.Dying ? dissolveAt(s.age[i]!, s.frozenDeath[i] === 1) : 0;
    if (gone >= 1 || dx * dx + dz * dz > DRAW_RADIUS * DRAW_RADIUS) return false;
    const old = easeFade(s.fade[i]!);
    for (const mesh of (gone > 0 ? this.dissolving : this.solid)[s.type[i]!]!) {
      const d = mesh.data;
      const o = mesh.count++ * STRIDE;
      d[o] = s.x[i]! + s.pushX[i]!;
      d[o + 1] = s.y[i]! - gone * 0.12;
      d[o + 2] = s.z[i]! + s.pushZ[i]!;
      d[o + 3] = s.yaw[i]! + s.twist[i]!;
      d[o + 4] = s.scale[i]!;
      d[o + 5] = s.row[i]!;
      d[o + 6] = s.oldRow[i]!;
      d[o + 7] = old;
      d[o + 8] = flash;
      d[o + 9] = gone;
      d[o + 10] = s.frozenDeath[i]!;
      d[o + 11] = s.glow[i]!;
      d[o + 12] = s.chill[i]!;
      d[o + 13] = s.frozen[i]!;
      d[o + 14] = s.burn[i]!;
      d[o + 15] = s.venom[i]!;
      d[o + 16] = d[o + 17] = d[o + 18] = 0;
      d[o + 19] = s.seed[i]!;
      d[o + 20] = s.life[i] === Life.Dying ? glow * clamp01(1 - (s.age[i]! - (LIT_FOR[s.type[i]!] ?? 0)) * 1.5) : glow;
      d[o + 21] = hover;
      d[o + 22] = s.olderRow[i]!;
      d[o + 23] = s.olderShare[i]!;
    }
    this.drawn++;
    return true;
  }

  /** The pool slot is free again: the body moves to the corpse ring in the pose it was last drawn in. */
  private bury(i: number): void {
    const { m, c } = this;
    if (dissolveAt(m.age[i]!, m.frozenDeath[i] === 1) >= 1) return;
    let slot = 0;
    for (let k = 0; k < CORPSE_SLOTS; k++) {
      if (c.life[k] === Life.Free) {
        slot = k;
        break;
      }
      if (c.age[k]! > c.age[slot]!) slot = k;
    }
    for (const key in c) {
      const k = key as keyof typeof c;
      c[k][slot] = m[k][i]!;
    }
    c.life[slot] = Life.Dying;
    c.glow[slot] = 0;
  }

  private syncCorpses(w: World, dt: number): void {
    const c = this.c;
    let lying = 0;
    let oldest = -1;
    for (let k = 0; k < CORPSE_SLOTS; k++) {
      if (c.life[k] === Life.Free) continue;
      c.age[k] = c.age[k]! + dt;
      c.fade[k] = Math.max(0, c.fade[k]! - dt * c.fadeRate[k]!);
      const cool = Math.exp(-1.6 * dt);
      c.burn[k] = c.burn[k]! * cool;
      c.chill[k] = c.chill[k]! * cool;
      const gone = dissolveAt(c.age[k]!, c.frozenDeath[k] === 1);
      if (gone >= 1) {
        c.life[k] = Life.Free;
        continue;
      }
      if (gone === 0) {
        lying++;
        if (oldest < 0 || c.age[k]! > c.age[oldest]!) oldest = k;
      }
      this.emit(w, c, k, 0, 0, 0);
    }
    if (lying > CORPSES) c.age[oldest] = COMBAT.corpseTime;
  }

  dispose(): void {
    for (const d of this.all) d.dispose();
    for (const b of this.baked) b.texture.dispose();
    this.aura.dispose();
  }
}
