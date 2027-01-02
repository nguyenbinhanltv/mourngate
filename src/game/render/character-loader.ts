import {
  AnimationClip, Bone, BoxGeometry, BufferAttribute, BufferGeometry, CapsuleGeometry, ConeGeometry, CylinderGeometry, DataTexture, Euler, Group,
  LinearFilter, Matrix4, Mesh, MeshStandardMaterial, Object3D, Quaternion, QuaternionKeyframeTrack, Skeleton, SkinnedMesh, SphereGeometry,
  SRGBColorSpace, Texture, TorusGeometry, Vector3, VectorKeyframeTrack,
} from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { CONTRACT_VERSION, validateAnimEvents, validateCharacter, type AnimEvent, type AnimEventsFile } from '@/contracts/asset-manifest.schema';
import type { GearFile } from '@/contracts/gear';
import { json, readAsset } from '../core/asset-file';
import { ANIM_COUNT, ANIM_NAMES, CLIP_FALLBACK, ENEMY_ASSET, LOOPING } from '../core/ids';
import { clamp01, smoothstep } from '../core/math';
import { readModel } from '../core/model-file';
import { ENEMIES, SKILLS } from '../sim/tuning';
import { loadGearFile } from './gear-loader';
import { isLateFoe, shellCharacter, shellWeapon } from './late';

export interface ClipInfo {
  clip: AnimationClip;
  duration: number;
  loop: boolean;
  /** Metres per loop, 0 when the clip does not travel. */
  stride: number;
  /** Normalised times; hitStart is -1 for clips without a strike. */
  hitStart: number;
  hitEnd: number;
}
export interface CharacterAsset {
  id: string;
  height: number;
  /** Bind-pose scene, identity transform. Sockets are found by name below it. */
  root: Object3D;
  meshes: SkinnedMesh[];
  /** One entry per Anim id; missing clips share the entry of their CLIP_FALLBACK. */
  clips: ClipInfo[];
  /** True when nobody has made the files yet, or they break the contract, and the code-built figure is used. */
  standIn: boolean;
  /** Holds the place of a model whose file is still on its way (late.ts). */
  shell?: boolean;
}
export interface WeaponAsset {
  base: string;
  /** Grip at the origin, blade along +Y. */
  root: Object3D;
  /** Blade segment that draws the trail, metres along +Y. */
  bladeFrom: number;
  bladeTo: number;
  /** Holds the place of a model whose file is still on its way (late.ts). */
  shell?: boolean;
}
export interface ActorAssets {
  enemies: CharacterAsset[];
  /** By ClassId. */
  heroes: CharacterAsset[];
  weapons: Map<string, WeaponAsset>;
  /** By ClassId: the helms and chests that have a model. Null for a hero who always wears today's look. */
  gear: (GearFile | null)[];
  /** Where their files are, below public/assets. A page of dev/ may look elsewhere. */
  gearDir?: string;
  dispose(): void;
}

export const HERO_ASSET = ['penitent', 'rimebinder'] as const;
export const WEAPON_BASES = ['greatsword', 'flail_censer', 'warhammer', 'falchion', 'staff_rime', 'orb_umbral', 'scythe_choir', 'mace_nail'] as const;
export const DEFAULT_WEAPON = ['greatsword', 'staff_rime'] as const;

/** Fills every Anim id from the clips that exist, following CLIP_FALLBACK; idle ends every chain. */
export function resolveClips(have: ReadonlyMap<string, ClipInfo>): ClipInfo[] {
  const any = have.get('idle') ?? have.values().next().value;
  if (!any) throw new Error('character has no clips');
  return Array.from({ length: ANIM_COUNT }, (_, id) => {
    let at: number = id;
    for (let hop = 0; hop < ANIM_COUNT; hop++) {
      const found = have.get(ANIM_NAMES[at]!);
      if (found) return found;
      const next = CLIP_FALLBACK[at];
      if (next === undefined) break;
      at = next;
    }
    return any;
  });
}

function clipInfo(clip: AnimationClip, loop: boolean, stride: number, events: readonly AnimEvent[]): ClipInfo {
  const start = events.find((e) => e.type === 'hit_start')?.t ?? -1;
  return { clip, duration: clip.duration, loop, stride, hitStart: start, hitEnd: Math.max(start, events.find((e) => e.type === 'hit_end')?.t ?? start) };
}

export async function loadCharacter(id: string, dir = 'characters'): Promise<CharacterAsset> {
  const [glb, timing] = await Promise.all([readModel(`${dir}/${id}/${id}.glb`), readAsset(`${dir}/${id}/anim-events.json`, json)]);
  if (!glb || !timing) return buildStandIn(id);
  const problems = validateAnimEvents(timing);
  if (problems.length) return reject(id, problems);
  const events = timing as AnimEventsFile;
  const gltf = await new GLTFLoader().parseAsync(glb, '');
  const names: string[] = [];
  const meshes: SkinnedMesh[] = [];
  gltf.scene.traverse((o) => {
    names.push(o.name);
    if ((o as SkinnedMesh).isSkinnedMesh) meshes.push(o as SkinnedMesh);
  });
  problems.push(...validateCharacter(names, gltf.animations.map((a) => a.name), events));
  if (!meshes.length) problems.push('no skinned mesh');
  if (meshes.some((m) => m.skeleton !== meshes[0]!.skeleton)) problems.push('meshes use more than one skin');
  if (!gltf.animations.length) problems.push('no clips');
  if (problems.length) {
    disposeTree(gltf.scene);
    return reject(id, problems);
  }
  const have = new Map(gltf.animations.map((a) => {
    const e = events.clips[a.name]!;
    return [a.name, clipInfo(a, e.loop, e.stride ?? 0, e.events)] as const;
  }));
  gltf.scene.updateMatrixWorld(true);
  return { id, height: events.height, root: gltf.scene, meshes, clips: resolveClips(have), standIn: false };
}

function reject(id: string, problems: readonly string[]): CharacterAsset {
  console.warn(`character ${id}: using the stand-in\n  ${problems.join('\n  ')}`);
  return buildStandIn(id);
}

export async function loadWeapon(base: string, dir = 'characters'): Promise<WeaponAsset> {
  const glb = (await readModel(`${dir}/weapon-${base}/weapon-${base}.glb`)) ?? (await readModel(`${dir}/weapon-${base}.glb`));
  if (!glb) return buildWeapon(base);
  const root = (await new GLTFLoader().parseAsync(glb, '')).scene;
  root.updateMatrixWorld(true);
  const y = (name: string): number | null => root.getObjectByName(name)?.getWorldPosition(new Vector3()).y ?? null;
  let top = 0;
  root.traverse((o) => {
    const g = (o as Mesh).isMesh ? (o as Mesh).geometry : null;
    if (!g) return;
    g.computeBoundingBox();
    top = Math.max(top, g.boundingBox!.applyMatrix4(o.matrixWorld).max.y);
    g.boundingBox = null;
  });
  const to = y('Socket_Weapon_Tip') ?? top;
  return { base, root, bladeFrom: y('Socket_Weapon_Base') ?? to * 0.35, bladeTo: to };
}

/**
 * `onProgress` receives 0..1. With `carried`, the weapons that the heroes wear, only what the title and the first steps need:
 * the enemies of LATE_FOES and all other weapons are shells, and the view fetches them later. Without it everything is loaded.
 */
export async function loadActorAssets(onProgress?: (done: number) => void, carried?: readonly string[]): Promise<ActorAssets> {
  // Whoever carries nothing, or something of which nobody has made a model, gets the first weapon of his class.
  const now = new Set<string>(carried ? [...carried, ...DEFAULT_WEAPON] : WEAPON_BASES);
  const total = ENEMY_ASSET.filter((id) => !carried || !isLateFoe(id)).length + HERO_ASSET.length + WEAPON_BASES.filter((id) => now.has(id)).length;
  let done = 0;
  const step = <T>(p: Promise<T>): Promise<T> => p.then((v) => {
    onProgress?.(++done / total);
    return v;
  });
  const [enemies, dressed, weapons] = await Promise.all([
    Promise.all(ENEMY_ASSET.map((id) => (carried && isLateFoe(id) ? shellCharacter(id) : step(loadCharacter(id))))),
    Promise.all(HERO_ASSET.map((id) => step(loadCharacter(id).then(async (body) => ({ body, gear: await loadGearFile(id, body) }))))),
    Promise.all(WEAPON_BASES.map((id) => (now.has(id) ? step(loadWeapon(id)) : shellWeapon(id)))),
  ]);
  const heroes = dressed.map((h) => h.body);
  return {
    enemies, heroes, weapons: new Map(weapons.map((w) => [w.base, w])), gear: dressed.map((h) => h.gear),
    dispose() {
      for (const c of [...enemies, ...heroes]) disposeTree(c.root);
      for (const w of weapons) disposeTree(w.root);
    },
  };
}

/** Frees geometries, materials, textures and bone textures below `root`. */
export function disposeTree(root: Object3D): void {
  root.traverse((o) => {
    const m = o as SkinnedMesh;
    if (!m.isMesh) return;
    m.geometry.dispose();
    if (m.isSkinnedMesh) m.skeleton.dispose();
    for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
      for (const v of Object.values(mat)) if (v instanceof Texture) v.dispose();
      mat.dispose();
    }
  });
}

/* ------------------------------------------------------------------------------------------------ stand-in figures */

type V3 = readonly [number, number, number];
const ZERO: V3 = [0, 0, 0];
const RAD = Math.PI / 180;
const SHADES = 8;

interface Swatch { c: number; r: number; m?: number; e?: number }

/** Collects parts, rigidly bound to one bone (or blended down to a second), coloured through a small palette texture. */
class PartKit {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly uvs: number[] = [];
  private readonly si: number[] = [];
  private readonly sw: number[] = [];
  private readonly idx: number[] = [];

  constructor(private readonly swatches: readonly Swatch[], private readonly bones: readonly Bone[] = []) {}

  /** `at`, `rot` (degrees) and `scale` are relative to the bone's rest position. */
  add(bone: string, sw: number, g: BufferGeometry, at: V3, rot: V3 = ZERO, scale: V3 = [1, 1, 1], lower?: string): this {
    const bi = this.bones.findIndex((b) => b.name === bone);
    const li = lower ? this.bones.findIndex((b) => b.name === lower) : bi;
    const o = bi >= 0 ? this.bones[bi]!.getWorldPosition(new Vector3()) : new Vector3();
    g.applyMatrix4(new Matrix4().compose(new Vector3(...at).add(o), new Quaternion().setFromEuler(new Euler(rot[0] * RAD, rot[1] * RAD, rot[2] * RAD)), new Vector3(...scale)));
    g.computeVertexNormals();
    g.computeBoundingBox();
    const { min, max } = g.boundingBox!;
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    const first = this.pos.length / 3;
    for (let i = 0; i < p.count; i++) {
      this.pos.push(p.getX(i), p.getY(i), p.getZ(i));
      this.nor.push(n.getX(i), n.getY(i), n.getZ(i));
      const down = clamp01((max.y - p.getY(i)) / Math.max(1e-4, max.y - min.y));
      const grime = Math.sin(p.getX(i) * 37 + p.getZ(i) * 53 + p.getY(i) * 29) * 0.12;
      this.uvs.push((sw + 0.5) / this.swatches.length, clamp01(0.08 + 0.8 * (1 - down) + grime));
      this.si.push(Math.max(0, bi), Math.max(0, li), 0, 0);
      const k = lower ? smoothstep(0.25, 1, down) : 0;
      this.sw.push(1 - k, k, 0, 0);
    }
    const corners = g.index ? Array.from(g.index.array) : Array.from({ length: p.count }, (_, i) => i);
    const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];
    for (let i = 0; i < corners.length; i += 3) {
      const [i0, i1, i2] = corners.slice(i, i + 3) as [number, number, number];
      const area = b.fromBufferAttribute(p, i1).sub(a.fromBufferAttribute(p, i0)).cross(c.fromBufferAttribute(p, i2).sub(a)).length();
      // Round primitives have empty triangles at their poles.
      if (area > 1e-10) this.idx.push(first + i0, first + i1, first + i2);
    }
    g.dispose();
    return this;
  }

  geometry(skinned: boolean): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(this.uvs), 2));
    if (skinned) {
      g.setAttribute('skinIndex', new BufferAttribute(new Uint16Array(this.si), 4));
      g.setAttribute('skinWeight', new BufferAttribute(new Float32Array(this.sw), 4));
    }
    g.setIndex(this.idx);
    return g;
  }

  material(): MeshStandardMaterial {
    const n = this.swatches.length;
    const make = (px: (s: Swatch, shade: number) => V3, srgb: boolean): DataTexture => {
      const d = new Uint8Array(n * SHADES * 4);
      for (let y = 0; y < SHADES; y++) for (let x = 0; x < n; x++) {
        const [r, g, b] = px(this.swatches[x]!, y / (SHADES - 1));
        d.set([r, g, b, 255], (y * n + x) * 4);
      }
      const t = new DataTexture(d, n, SHADES);
      t.magFilter = t.minFilter = LinearFilter;
      if (srgb) t.colorSpace = SRGBColorSpace;
      t.needsUpdate = true;
      return t;
    };
    const rgb = (hex: number, k: number): V3 => [Math.min(255, (hex >> 16) * k), Math.min(255, ((hex >> 8) & 255) * k), Math.min(255, (hex & 255) * k)];
    const orm = make((s) => [255, s.r * 255, (s.m ?? 0) * 255], false);
    return new MeshStandardMaterial({
      map: make((s, shade) => rgb(s.c, 0.55 + 0.6 * shade), true), roughnessMap: orm, metalnessMap: orm, roughness: 1, metalness: 1,
      emissiveMap: make((s) => rgb(s.e ?? 0, 1), true), emissive: 0xffffff, emissiveIntensity: 2.4,
    });
  }
}

const cap = (r: number, len: number): BufferGeometry => new CapsuleGeometry(r, len, 4, 10);
const box = (x: number, y: number, z: number): BufferGeometry => new BoxGeometry(x, y, z, 2, 2, 2);
const ball = (r: number): BufferGeometry => new SphereGeometry(r, 12, 9);
const tube = (top: number, bottom: number, h: number, seg = 12, open = false): BufferGeometry => new CylinderGeometry(top, bottom, h, seg, 4, open);
/** Four-sided, as wide as `top` and `bottom` and as deep as wide. */
const board = (top: number, bottom: number, h: number): BufferGeometry => new CylinderGeometry(top * Math.SQRT1_2, bottom * Math.SQRT1_2, h, 4, 1, false, Math.PI / 4);
const spike = (r: number, h: number): BufferGeometry => new ConeGeometry(r, h, 6);
const ring = (r: number, t: number, arc = 360): BufferGeometry => new TorusGeometry(r, t, 6, 20, arc * RAD);

interface Build { thigh: number; shin: number; torso: number; chest: number; neck: number; shoulder: number; upper: number; fore: number; hip: number }
const build = (h: number, o: Partial<Build> = {}): Build => ({
  thigh: h * 0.235, shin: h * 0.235, torso: h * 0.15, chest: h * 0.18, neck: h * 0.07, shoulder: h * 0.115, upper: h * 0.16, fore: h * 0.145, hip: h * 0.055, ...o,
});

function buildRig(b: Build): Bone[] {
  const bones: Bone[] = [];
  const add = (name: string, parent: string, x: number, y: number, z: number): Bone => {
    const n = new Bone();
    n.name = name;
    n.position.set(x, y, z);
    bones.find((p) => p.name === parent)?.add(n);
    bones.push(n);
    return n;
  };
  const foot = 0.09;
  add('root', '', 0, 0, 0);
  add('hips', 'root', 0, b.thigh + b.shin + foot, 0);
  add('spine', 'hips', 0, b.torso * 0.4, 0);
  add('chest', 'spine', 0, b.torso * 0.6, 0);
  add('neck', 'chest', 0, b.chest, 0);
  add('head', 'neck', 0, b.neck, 0);
  add('cape_1', 'chest', 0, b.chest * 0.85, -0.13);
  add('cape_2', 'cape_1', 0, -b.torso - b.chest * 0.5, -0.03);
  for (const [s, m] of [['_L', 1], ['_R', -1]] as const) {
    add(`upperarm${s}`, 'chest', b.shoulder * m, b.chest * 0.82, 0);
    add(`forearm${s}`, `upperarm${s}`, 0, -b.upper, 0);
    add(`hand${s}`, `forearm${s}`, 0, -b.fore, 0);
    add(`thigh${s}`, 'hips', b.hip * m, 0, 0);
    add(`shin${s}`, `thigh${s}`, 0, -b.thigh, 0);
    add(`foot${s}`, `shin${s}`, 0, -b.shin, 0);
  }
  add('Socket_RightHand', 'hand_R', 0, -0.07, 0.02).rotation.x = Math.PI / 2;
  add('Socket_LeftHand', 'hand_L', 0, -0.07, 0.02).rotation.x = Math.PI / 2;
  add('Socket_Chest', 'chest', 0, b.chest * 0.5, 0.1);
  add('Socket_Head', 'head', 0, 0.28, 0);
  add('Socket_Ground', 'root', 0, 0, 0);
  bones[0]!.updateMatrixWorld(true);
  return bones;
}

/** Degrees per bone; `hips` additionally accepts a translation under the key `move`. x < 0 swings a limb forward. */
type Pose = Readonly<Record<string, V3>>;
type Keys = readonly (readonly [number, Pose])[];
type Motion = (t: number, out: Map<string, [number, number, number]>) => void;

const put = (out: Map<string, [number, number, number]>, bone: string, x: number, y = 0, z = 0): void => {
  const v = out.get(bone);
  if (v) {
    v[0] += x;
    v[1] += y;
    v[2] += z;
  } else out.set(bone, [x, y, z]);
};

/** Key times below 0 run through the wind-up, above 0 through the recovery; 0 is the strike. */
function keyed(keys: Keys, hit: number, gain = 1): Motion {
  const at = (k: number): number => (k < 0 ? hit * (1 + k) : hit + k * (1 - hit));
  return (t, out) => {
    let i = 0;
    while (i < keys.length - 2 && at(keys[i + 1]![0]) <= t) i++;
    const [ka, a] = keys[i]!;
    const [kb, b] = keys[Math.min(i + 1, keys.length - 1)]!;
    const f = smoothstep(at(ka), Math.max(at(kb), at(ka) + 1e-4), t);
    for (const n in a) put(out, n, a[n]![0] * (1 - f) * gain, a[n]![1] * (1 - f) * gain, a[n]![2] * (1 - f) * gain);
    for (const n in b) put(out, n, b[n]![0] * f * gain, b[n]![1] * f * gain, b[n]![2] * f * gain);
  };
}

const STANCE: Pose = { upperarm_R: [-22, 0, -14], forearm_R: [-42, 0, 0], upperarm_L: [-14, 0, 14], forearm_L: [-34, 0, 0], thigh_L: [-12, 0, 4], shin_L: [16, 0, 0], thigh_R: [8, 0, -6], shin_R: [14, 0, 0], move: [0, -0.03, 0] };
const COCK_R: Pose = { ...STANCE, spine: [-4, -26, 0], chest: [-6, -34, 0], head: [4, 46, 0], upperarm_R: [18, 0, -88], forearm_R: [-62, 0, 0], upperarm_L: [-46, 0, 8], move: [0, -0.07, -0.05] };
const CUT_L: Pose = { ...STANCE, spine: [10, 26, 0], chest: [12, 42, 0], head: [0, -46, 0], upperarm_R: [-72, 0, 34], forearm_R: [-14, 0, 0], upperarm_L: [24, 0, 34], thigh_L: [-34, 0, 4], shin_L: [30, 0, 0], thigh_R: [24, 0, -6], move: [0, -0.14, 0.16] };
const HIGH: Pose = { ...STANCE, spine: [-14, 0, 0], chest: [-18, -8, 0], head: [16, 0, 0], upperarm_R: [-176, 0, -16], forearm_R: [-52, 0, 0], upperarm_L: [-150, 0, 18], forearm_L: [-60, 0, 0], move: [0, 0.02, -0.06] };
const SLAM: Pose = { ...STANCE, spine: [30, 0, 0], chest: [28, 4, 0], head: [-26, 0, 0], upperarm_R: [-58, 0, 4], forearm_R: [-10, 0, 0], upperarm_L: [-52, 0, -4], forearm_L: [-14, 0, 0], thigh_L: [-52, 0, 4], shin_L: [54, 0, 0], thigh_R: [26, 0, -6], shin_R: [28, 0, 0], move: [0, -0.24, 0.2] };
const DRAW_BACK: Pose = { ...STANCE, spine: [-6, -18, 0], chest: [-8, -30, 0], head: [2, 40, 0], upperarm_R: [58, 0, -28], forearm_R: [-116, 0, 0], upperarm_L: [-72, 0, 10], forearm_L: [-18, 0, 0] };
const THRUST: Pose = { ...STANCE, spine: [12, 16, 0], chest: [14, 28, 0], head: [-8, -36, 0], upperarm_R: [-94, 0, 6], forearm_R: [-4, 0, 0], upperarm_L: [30, 0, 20], thigh_L: [-40, 0, 4], shin_L: [34, 0, 0], thigh_R: [26, 0, -6], move: [0, -0.12, 0.18] };
const GATHER: Pose = { ...STANCE, spine: [-8, 0, 0], chest: [-14, 0, 0], head: [10, 0, 0], upperarm_R: [-120, 0, -40], forearm_R: [-60, 0, 0], upperarm_L: [-120, 0, 40], forearm_L: [-60, 0, 0] };
const RELEASE: Pose = { ...STANCE, spine: [12, 0, 0], chest: [14, 0, 0], head: [-12, 0, 0], upperarm_R: [-86, 0, -10], forearm_R: [-8, 0, 0], upperarm_L: [-86, 0, 10], forearm_L: [-8, 0, 0], move: [0, -0.06, 0.08] };
const OPEN: Pose = { ...STANCE, spine: [-16, 0, 0], chest: [-22, 0, 0], head: [-24, 0, 0], upperarm_R: [-30, 0, -98], forearm_R: [-40, 0, 0], upperarm_L: [-30, 0, 98], forearm_L: [-40, 0, 0], move: [0, 0.03, -0.04] };
const CROUCH: Pose = { ...STANCE, spine: [38, 0, 0], chest: [30, 0, 0], head: [-34, 0, 0], thigh_L: [-86, 0, 8], shin_L: [104, 0, 0], thigh_R: [-60, 0, -8], shin_R: [104, 0, 0], upperarm_R: [28, 0, -26], upperarm_L: [28, 0, 26], move: [0, -0.4, 0] };
const LUNGE: Pose = { ...STANCE, spine: [36, 0, 0], chest: [22, 0, 0], head: [-46, 0, 0], thigh_L: [-60, 0, 4], shin_L: [30, 0, 0], thigh_R: [44, 0, -6], shin_R: [26, 0, 0], upperarm_R: [-150, 0, -18], forearm_R: [-16, 0, 0], upperarm_L: [-150, 0, 18], forearm_L: [-16, 0, 0], move: [0, 0.06, 0.1] };
const REEL: Pose = { ...STANCE, spine: [-16, 14, 6], chest: [-20, 18, 8], head: [-22, 10, 10], upperarm_R: [30, 0, -56], upperarm_L: [26, 0, 52], thigh_R: [28, 0, -6], move: [0, -0.06, -0.1] };
const LIE_BACK: Pose = { hips: [-88, 14, 0], spine: [-6, 0, 6], chest: [-4, 0, -8], head: [-20, 30, 0], upperarm_R: [-20, 0, -104], forearm_R: [-34, 0, 0], upperarm_L: [-24, 0, 82], forearm_L: [-62, 0, 0], thigh_L: [-34, 0, 14], shin_L: [58, 0, 0], thigh_R: [4, 0, -16], shin_R: [12, 0, 0], drop: [0, 1, 0] };
const LIE_FRONT: Pose = { hips: [86, -20, 0], spine: [4, 0, 8], chest: [2, 0, 6], head: [-14, -50, 0], upperarm_R: [-140, 0, -30], forearm_R: [-40, 0, 0], upperarm_L: [-20, 0, 70], forearm_L: [-70, 0, 0], thigh_L: [6, 0, 18], shin_L: [30, 0, 0], thigh_R: [-20, 0, -10], shin_R: [50, 0, 0], drop: [0, 1, 0] };
/** A candle strikes with its tip: it leans back and bows over whoever stands there. */
const LEAN: Pose = { ...STANCE, spine: [-26, 0, 0], chest: [-24, 0, 0], head: [-12, 0, 0], upperarm_R: [-30, 0, -50], upperarm_L: [-30, 0, 50], move: [0, 0.02, -0.08] };
const BOW: Pose = { ...STANCE, spine: [48, 0, 0], chest: [44, 0, 0], head: [30, 0, 0], upperarm_R: [46, 0, -34], upperarm_L: [46, 0, 34], thigh_L: [-40, 0, 4], shin_L: [34, 0, 0], thigh_R: [24, 0, -6], move: [0, -0.08, 0.2] };
/** Whoever is made of wax does not fall over. He goes soft and sinks through the floor, until only his top looks out of his own pool. */
const SOFT: Pose = { ...STANCE, spine: [16, 0, 8], chest: [18, 0, 10], head: [10, 0, 8], upperarm_R: [6, 0, -40], upperarm_L: [6, 0, 40], thigh_L: [-50, 0, 22], shin_L: [64, 0, 0], thigh_R: [-50, 0, -22], shin_R: [64, 0, 0], move: [0, -0.5, 0] };
const SUNK: Pose = { ...SOFT, spine: [6, 0, 6], chest: [4, 0, 6], head: [0, 0, 6], move: [0, -2, 0] };
const KNEEL: Pose = { ...STANCE, spine: [18, 0, 0], chest: [20, 0, 0], head: [26, 0, 0], thigh_L: [-78, 0, 6], shin_L: [92, 0, 0], thigh_R: [4, 0, -6], shin_R: [96, 0, 0], move: [0, -0.42, 0] };

const strike = (wind: Pose, hit: Pose): Keys => [[-1, STANCE], [-0.45, wind], [-0.12, wind], [0.04, hit], [0.35, hit], [1, STANCE]];
const ONE_SHOT: Readonly<Record<string, Keys>> = {
  attack1: strike(COCK_R, CUT_L), attack2: strike(CUT_L, COCK_R), attack3: strike(HIGH, SLAM), core: strike(HIGH, SLAM),
  tactical: strike(DRAW_BACK, THRUST), guard: strike(CROUCH, OPEN), ultimate: [[-1, STANCE], [-0.6, CROUCH], [-0.3, HIGH], [-0.06, HIGH], [0.05, SLAM], [0.6, SLAM], [1, STANCE]],
  evade: [[0, LUNGE], [0.7, LUNGE], [1, STANCE]], hit: [[0, REEL], [0.35, REEL], [1, STANCE]],
  death: [[0, REEL], [0.25, KNEEL], [0.62, LIE_BACK], [1, LIE_BACK]], death2: [[0, REEL], [0.3, KNEEL], [0.66, LIE_FRONT], [1, LIE_FRONT]],
  spawn: [[0, CROUCH], [0.5, CROUCH], [0.8, OPEN], [1, STANCE]], special1: strike(CROUCH, LUNGE), special2: strike(GATHER, RELEASE), special3: strike(CROUCH, LUNGE), roar: strike(CROUCH, OPEN),
  bow: strike(LEAN, BOW), sink: [[0, REEL], [0.3, SOFT], [1, SUNK]],
  cast: strike(GATHER, RELEASE), thrust: strike(DRAW_BACK, THRUST), slam: strike(HIGH, SLAM),
};

interface FigureDef {
  height: number;
  body: Build;
  swatches: Swatch[];
  dress(k: PartKit, b: Build): void;
  /** Added to every pose: hunch, carried arm. */
  base?: Pose;
  /** Anim name -> ONE_SHOT key. */
  moves?: Readonly<Record<string, string>>;
  walk: number;
  run: number;
}

const limbs = (k: PartKit, b: Build, arm: number, leg: number, skin: number, cloth: number): void => {
  for (const [s, m] of [['_L', 1], ['_R', -1]] as const) {
    k.add(`upperarm${s}`, cloth, cap(arm, b.upper * 0.8), [0, -b.upper / 2, 0]);
    k.add(`forearm${s}`, skin, cap(arm * 0.8, b.fore * 0.8), [0, -b.fore / 2, 0]);
    k.add(`hand${s}`, skin, ball(arm * 0.95), [0, -0.05, 0.01], ZERO, [0.8, 1.3, 1]);
    k.add(`thigh${s}`, cloth, cap(leg, b.thigh * 0.75), [0, -b.thigh / 2, 0]);
    k.add(`shin${s}`, skin, cap(leg * 0.72, b.shin * 0.8), [0, -b.shin / 2, 0]);
    k.add(`foot${s}`, skin, box(leg * 1.5, 0.08, leg * 3.1), [0.01 * m, -0.05, leg * 0.7]);
  }
};
const torso = (k: PartKit, b: Build, w: number, d: number, sw: number): void => {
  k.add('hips', sw, ball(w * 0.62), [0, 0.02, 0], ZERO, [1, 0.8, d / w]);
  k.add('spine', sw, cap(w * 0.5, b.torso * 0.5), [0, b.torso * 0.2, 0], ZERO, [1, 1, d / w]);
  k.add('chest', sw, ball(w * 0.74), [0, b.chest * 0.45, 0], ZERO, [1, b.chest / w, d / w]);
};

const FIGURES: Readonly<Record<string, FigureDef>> = {
  husk: {
    height: 1.58, body: build(1.72, { upper: 0.33, fore: 0.33 }), walk: 1.1, run: 2.1,
    swatches: [{ c: 0x4b4740, r: 0.8 }, { c: 0x2f2624, r: 0.9 }, { c: 0x6b4a34, r: 0.95 }, { c: 0x5a4636, r: 0.55, m: 0.7 }, { c: 0x2a0d06, r: 0.8, e: 0x8a3310 }, { c: 0x8d8468, r: 0.7 }],
    base: { spine: [22, 0, 0], chest: [26, 0, 0], neck: [14, 0, 0], head: [-34, 0, 0], upperarm_R: [-18, 0, -8], upperarm_L: [-22, 0, 8] },
    dress(k, b) {
      limbs(k, b, 0.045, 0.06, 0, 1);
      torso(k, b, 0.24, 0.17, 0);
      for (let i = 0; i < 4; i++) k.add('chest', i % 2 ? 4 : 5, ring(0.155 - i * 0.012, 0.011, 200), [0, b.chest * (0.75 - i * 0.2), 0.015], [90, 0, -190], [1, 0.8, 1]);
      k.add('spine', 2, ring(0.13, 0.022), [0, 0.02, 0], [84, 8, 0], [1, 0.8, 1]).add('chest', 2, ring(0.17, 0.02), [0, 0.1, 0], [70, 30, 0], [1, 0.8, 1]);
      k.add('head', 0, ball(0.105), [0, 0.09, 0.03], [18, 0, 0], [0.86, 1.15, 1.05]).add('head', 1, box(0.11, 0.05, 0.09), [0, 0.02, 0.07], [12, 0, 0]);
      k.add('head', 4, ball(0.016), [0.035, 0.1, 0.13]).add('head', 4, ball(0.016), [-0.035, 0.1, 0.13]);
      k.add('hips', 1, tube(0.15, 0.24, 0.36, 10, true), [0, -0.15, 0], ZERO, [1, 1, 0.8]);
      k.add('hand_R', 3, ring(0.2, 0.014, 210), [0, -0.05, 0.24], [0, 90, 150], [1, 1, 2.2]).add('hand_R', 2, tube(0.016, 0.018, 0.24), [0, -0.05, 0.05], [90, 0, 0]);
    },
  },
  votary: {
    height: 2.1, body: build(1.72), walk: 1, run: 1.6, moves: { attack1: 'cast', special1: 'special2', attack2: 'thrust' },
    swatches: [{ c: 0x2b2622, r: 0.92 }, { c: 0xd9cba6, r: 0.45 }, { c: 0x3d2f28, r: 0.95 }, { c: 0x4a3a28, r: 0.5, m: 0.8 }, { c: 0xffd9a0, r: 0.5, e: 0xffa040 }],
    base: { spine: [10, 0, 0], chest: [10, 0, 0], head: [-12, 0, 0] },
    dress(k, b) {
      limbs(k, b, 0.055, 0.06, 1, 0);
      k.add('chest', 0, tube(0.13, 0.27, 0.5, 14), [0, 0.02, 0], ZERO, [1.1, 1, 0.8], 'hips');
      k.add('hips', 0, tube(0.2, 0.42, 0.92, 16, true), [0, -0.38, 0], ZERO, [1, 1, 0.9]);
      k.add('chest', 2, tube(0.12, 0.3, 0.22, 14, true), [0, b.chest * 0.7, 0], ZERO, [1.1, 1, 0.85]);
      k.add('head', 0, ball(0.15), [0, 0.07, -0.01], ZERO, [0.95, 1.2, 1]).add('head', 1, ball(0.1), [0, 0.06, 0.07], ZERO, [0.85, 1.2, 0.7]);
      k.add('chest', 3, box(0.62, 0.04, 0.06), [0, b.chest + 0.1, -0.2]).add('chest', 3, box(0.46, 0.035, 0.06), [0, b.chest + 0.34, -0.22]).add('chest', 3, box(0.05, 0.72, 0.05), [0, b.chest + 0.1, -0.2]);
      for (let i = 0; i < 9; i++) {
        const top = i > 5;
        const x = top ? (i - 7) * 0.19 : (i - 2.5) * 0.115;
        const y = b.chest + (top ? 0.36 : 0.12);
        const h = 0.1 + ((i * 7) % 5) * 0.022;
        k.add('chest', 1, tube(0.02, 0.026, h, 8), [x, y + h / 2, -0.21]).add('chest', 4, spike(0.016, 0.06), [x, y + h + 0.03, -0.21]);
      }
    },
  },
  hauler: {
    height: 2.75, body: build(2.55, { shoulder: 0.5, upper: 0.55, fore: 0.52, hip: 0.22, thigh: 0.5, shin: 0.5, torso: 0.5, chest: 0.6, neck: 0.08 }), walk: 1.5, run: 2.4, moves: { attack1: 'slam', attack2: 'attack1' },
    swatches: [{ c: 0x3c3d36, r: 0.75 }, { c: 0x8d8468, r: 0.7 }, { c: 0x2c241e, r: 0.95 }, { c: 0x3a3a3c, r: 0.45, m: 0.9 }, { c: 0x1a1512, r: 0.9 }],
    base: { spine: [18, 0, 0], chest: [22, 0, 0], head: [-32, 0, 0], upperarm_R: [-10, 0, -10], upperarm_L: [-10, 0, 10] },
    dress(k, b) {
      limbs(k, b, 0.15, 0.17, 0, 0);
      torso(k, b, 0.8, 0.66, 0);
      k.add('chest', 2, ball(0.62), [0, 0.32, -0.36], ZERO, [1.05, 1, 0.86]);
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2 * 2.6;
        const y = 0.02 + (i / 16) * 0.86;
        const r = 0.66 * Math.sqrt(Math.max(0.1, 1 - ((y - 0.4) / 0.7) ** 2));
        k.add('chest', 1, ball(0.105), [Math.sin(a) * r, y, -0.42 - Math.abs(Math.cos(a)) * r * 0.72], [i * 37, i * 71, 0], [0.9, 1.1, 1]);
      }
      k.add('head', 0, ball(0.15), [0, 0.02, 0.18], ZERO, [0.9, 1, 1]).add('head', 4, box(0.16, 0.04, 0.05), [0, 0.04, 0.31]);
      k.add('chest', 3, ring(0.6, 0.045), [0, 0.34, -0.05], [78, 0, 20], [1, 0.9, 1]).add('hips', 2, tube(0.42, 0.5, 0.5, 14, true), [0, -0.12, 0], ZERO, [1, 1, 0.85]);
      k.add('hand_R', 3, tube(0.045, 0.05, 1.5, 8), [0, -0.05, 0.42], [90, 0, 0]).add('hand_R', 3, ball(0.27), [0, -0.05, 1.22], ZERO, [1, 1, 1.15]).add('hand_R', 3, tube(0.2, 0.27, 0.16, 12), [0, -0.05, 0.95], [90, 0, 0]);
    },
  },
  oathbound: {
    height: 1.95, body: build(1.88), walk: 1.35, run: 2.3, moves: { attack1: 'thrust', attack2: 'thrust' },
    swatches: [{ c: 0x5a5648, r: 0.7 }, { c: 0x26282b, r: 0.5, m: 0.85 }, { c: 0x3a2a22, r: 0.95 }, { c: 0x4a3428, r: 0.85 }, { c: 0x7a2320, r: 0.6, m: 0.4 }],
    dress(k, b) {
      limbs(k, b, 0.045, 0.058, 0, 1);
      torso(k, b, 0.3, 0.2, 1);
      k.add('hips', 2, tube(0.17, 0.27, 0.42, 12, true), [0, -0.17, 0], ZERO, [1, 1, 0.8]);
      k.add('head', 1, tube(0.095, 0.115, 0.2, 10), [0, 0.09, 0]).add('head', 1, ball(0.1), [0, 0.19, 0], ZERO, [1, 0.6, 1]).add('head', 4, box(0.15, 0.022, 0.05), [0, 0.1, 0.085]);
      for (let i = 0; i < 9; i++) k.add('head', 1, spike(0.012, 0.13), [Math.sin(i * 0.698) * 0.13, 0.24, Math.cos(i * 0.698) * 0.13], [Math.cos(i * 0.698) * 30, 0, -Math.sin(i * 0.698) * 30]);
      for (const m of [1, -1]) k.add(m > 0 ? 'upperarm_L' : 'upperarm_R', 1, ball(0.11), [0.02 * m, 0.02, 0], ZERO, [1.1, 0.8, 1.1]);
      k.add('cape_1', 2, box(0.44, 0.95, 0.025), [0, -0.44, 0], ZERO, [1, 1, 1], 'cape_2');
      k.add('forearm_L', 3, box(0.07, 1.15, 0.54), [0.1, -0.2, 0.02]).add('forearm_L', 1, box(0.09, 0.05, 0.56), [0.1, 0.1, 0.02]).add('forearm_L', 1, box(0.09, 0.05, 0.5), [0.1, -0.5, 0.02]);
      k.add('hand_R', 3, tube(0.016, 0.018, 2, 8), [0, -0.05, 0.3], [90, 0, 0]).add('hand_R', 1, spike(0.045, 0.32), [0, -0.05, 1.44], [90, 0, 0]);
    },
  },
  cantor: {
    height: 5.4, body: build(4.7, { shoulder: 1, upper: 1.35, fore: 1.45, hip: 0.42, thigh: 0.85, shin: 0.8, torso: 0.9, chest: 1.15, neck: 0.22 }), walk: 2.6, run: 3.4, moves: { attack2: 'slam', attack3: 'thrust', special1: 'roar' },
    swatches: [{ c: 0x4c524a, r: 0.35 }, { c: 0x6e5a34, r: 0.42, m: 0.85 }, { c: 0x3f6a5c, r: 0.7, m: 0.4 }, { c: 0x23262a, r: 0.4, m: 0.9 }, { c: 0x2b3a3c, r: 0.8 }, { c: 0x301208, r: 0.6, e: 0xff5a2a }],
    base: { spine: [12, 0, 0], chest: [14, 0, 0], head: [-18, 0, 0], upperarm_R: [-16, 0, -20], upperarm_L: [-16, 0, 20] },
    dress(k, b) {
      limbs(k, b, 0.24, 0.32, 0, 0);
      torso(k, b, 1.5, 1.2, 0);
      k.add('chest', 1, tube(0.42, 1.02, 1.5, 24), [0, 0.35, 0.14], [6, 0, 0]).add('chest', 2, ring(1, 0.09), [0, -0.38, 0.2], [96, 0, 0]);
      for (let i = 0; i < 6; i++) k.add('chest', 5, box(0.05, 0.3, 0.05), [0.1 * Math.sin(i * 2.4), 0.85 - i * 0.24, 0.62 + i * 0.075], [18, 0, i % 2 ? 26 : -24]);
      for (let i = 0; i < 9; i++) {
        const h = 1.3 + Math.sin((i / 8) * Math.PI) * 1.1;
        k.add('chest', i % 3 ? 1 : 2, tube(0.1, 0.09, h, 10), [(i - 4) * 0.23, 0.7 + h * 0.4, -0.62 - Math.sin((i / 8) * Math.PI) * 0.16], [-12, 0, (4 - i) * 4]);
      }
      k.add('head', 0, ball(0.34), [0, 0.18, 0.12], ZERO, [0.9, 1.2, 1]).add('head', 3, box(0.34, 0.16, 0.12), [0, 0.02, 0.36]).add('head', 4, tube(0.3, 0.62, 0.5, 16, true), [0, 0.1, -0.06]);
      k.add('hips', 4, tube(0.75, 1.25, 1.5, 20, true), [0, -0.6, 0]);
      for (const s of ['_L', '_R']) k.add(`hand${s}`, 3, ring(0.32, 0.06), [0, 0.1, 0], [90, 0, 0]).add(`hand${s}`, 1, spike(0.2, 0.7), [0, -0.35, 0.05], [180, 0, 0]);
    },
  },
  wright: {
    height: 4.9, body: build(4.6, { upper: 1, fore: 1 }), walk: 3, run: 6, moves: { attack2: 'cast', attack3: 'slam', special1: 'thrust', special2: 'roar' },
    swatches: [{ c: 0x4b4740, r: 0.8 }, { c: 0x4a3f30, r: 0.95 }, { c: 0x43372d, r: 0.7 }, { c: 0xd9cba6, r: 0.5 }, { c: 0x23262a, r: 0.4, m: 0.9 }],
    base: { spine: [26, 0, 0], chest: [30, 0, 0], neck: [-14, 0, 0], head: [-26, 0, 0], upperarm_R: [-46, 0, -6], upperarm_L: [-46, 0, 6] },
    dress(k, b) {
      limbs(k, b, 0.15, 0.17, 0, 1);
      torso(k, b, 1.1, 0.7, 0);
      // The coffin: widest at his shoulders, a pale seam of wax around the lid, its foot far behind him.
      k.add('chest', 2, board(0.8, 1.3, 0.9), [0, 0.6, -0.75], ZERO, [1, 1, 0.5]).add('chest', 2, board(1.3, 0.7, 2.7), [0, -1.2, -0.75], ZERO, [1, 1, 0.5]);
      k.add('chest', 3, board(0.86, 1.36, 0.94), [0, 0.6, -0.85], ZERO, [1, 1, 0.06]).add('chest', 3, board(1.36, 0.76, 2.74), [0, -1.2, -0.85], ZERO, [1, 1, 0.06]);
      k.add('head', 0, ball(0.24), [0, 0.14, 0]).add('head', 3, ball(0.2), [0, 0.12, 0.12], ZERO, [1, 1.1, 0.6]);
      for (let i = 0; i < 9; i++) k.add('chest', 4, spike(0.05, 1.1), [0.5 + i * 0.05, 1, -0.5 - i * 0.02], [-8, 0, 10 - i * 11]);
      k.add('hips', 1, tube(0.4, 0.62, 1.1, 14, true), [0, -0.4, 0]).add('hips', 1, tube(0.3, 0.3, 0.3, 12), [0.55, -0.1, 0.1], [0, 0, 90]);
      k.add('hand_R', 2, tube(0.06, 0.07, 2.6, 8), [0, -0.05, 0.6], [90, 0, 0]).add('hand_R', 4, box(0.5, 0.5, 0.7), [0, -0.05, 1.7]);
    },
  },
  puppet: {
    height: 1.73, body: build(1.3), walk: 1, run: 1,
    swatches: [{ c: 0x6a5942, r: 0.93 }, { c: 0xd9cba6, r: 0.45 }, { c: 0x463830, r: 0.85 }],
    dress(k, b) {
      torso(k, b, 0.3, 0.2, 0);
      k.add('chest', 2, tube(0.025, 0.025, 0.68, 8), [0, b.chest * 0.9, 0], [0, 0, 90]).add('head', 1, ball(0.11), [0, 0.1, 0.01], ZERO, [0.9, 1.15, 1]);
      for (const [s, m] of [['_L', 1], ['_R', -1]] as const) {
        k.add(`upperarm${s}`, 0, cap(0.05, b.upper), [0, -b.upper / 2, 0]);
        for (const z of [1, -1]) k.add('root', 2, tube(0.036, 0.036, 1.5, 8), [0.43 * m, 0.74, 0.15 * z], [-11 * z, 0, 0]);
      }
      k.add('root', 2, tube(0.05, 0.05, 1.08, 8), [0, 1.47, 0], [0, 0, 90]);
    },
  },
  // A candle with legs: thin, old and sooty, with a bent pale tip and one small light.
  taperling: {
    height: 1.05, body: { thigh: 0.19, shin: 0.19, torso: 0.16, chest: 0.2, neck: 0.04, shoulder: 0.1, upper: 0.19, fore: 0.19, hip: 0.05 }, walk: 0.7, run: 1.5, moves: { attack1: 'bow', death: 'sink', death2: 'sink' },
    swatches: [{ c: 0x2b2119, r: 0.85 }, { c: 0x40301f, r: 0.5 }, { c: 0xd9cba6, r: 0.45 }, { c: 0xfce4a7, r: 0.5, e: 0xfce4a7 }],
    dress(k, b) {
      limbs(k, b, 0.017, 0.026, 0, 0);
      k.add('hips', 1, tube(0.086, 0.098, 0.2, 10), [0, 0.05, 0]).add('spine', 1, tube(0.08, 0.088, 0.2, 10), [0, 0.06, 0]).add('chest', 1, tube(0.072, 0.082, 0.24, 10), [0, 0.11, 0]);
      k.add('head', 2, tube(0.052, 0.074, 0.13, 10), [0, 0.03, 0]).add('head', 2, tube(0.02, 0.05, 0.08, 8), [0.016, 0.12, 0.008], [6, 0, -24]).add('head', 3, spike(0.019, 0.07), [0.04, 0.195, 0.014], [4, 0, -14]);
      for (let i = 0; i < 6; i++) {
        const a = i * 1.9;
        k.add(i % 3 ? 'chest' : 'hips', i % 2 ? 2 : 1, cap(0.013, 0.05 + (i % 3) * 0.035), [Math.sin(a) * 0.078, (i % 3 ? 0.15 : 0.08) - (i % 2) * 0.03, Math.cos(a) * 0.078]);
      }
    },
  },
  // What rises from the lumps of three and more: as broad as high, and the wicks that stick out of it are dead.
  clot: {
    height: 2.2, body: { thigh: 0.34, shin: 0.3, torso: 0.4, chest: 0.5, neck: 0.05, shoulder: 0.62, upper: 0.5, fore: 0.5, hip: 0.3 }, walk: 1.2, run: 1.7, moves: { attack2: 'slam', death: 'sink', death2: 'sink' },
    swatches: [{ c: 0x7d6743, r: 0.42 }, { c: 0x4a3924, r: 0.55 }, { c: 0xcdbb90, r: 0.42 }, { c: 0x0d0b0a, r: 1 }],
    base: { spine: [12, 0, 0], chest: [10, 0, 0], upperarm_R: [-8, 0, -16], upperarm_L: [-8, 0, 16] },
    dress(k, b) {
      limbs(k, b, 0.17, 0.21, 0, 1);
      k.add('hips', 0, ball(0.6), [0, 0.05, 0], ZERO, [1.15, 0.85, 1]).add('chest', 0, ball(0.72), [0, 0.12, 0], ZERO, [1.15, 0.92, 1]).add('hips', 1, tube(0.52, 0.8, 0.55, 14, true), [0, -0.4, 0]);
      for (let i = 0; i < 9; i++) {
        const a = i * 2.3;
        k.add(i % 2 ? 'chest' : 'hips', i % 3 ? 0 : 1, ball(0.2 + (i % 4) * 0.045), [Math.sin(a) * 0.62, -0.1 + (i % 5) * 0.12, Math.cos(a) * 0.52], [i * 40, i * 70, 0], [1, 0.8, 1]);
        k.add('chest', 2, cap(0.035, 0.16 + (i % 3) * 0.1), [Math.sin(a + 1) * 0.7, 0.22 - (i % 3) * 0.12, Math.cos(a + 1) * 0.62]);
      }
      // Those it is made of: each stands out at an angle of its own.
      for (const [x, y, z, rx, rz, h] of [[0, 0.72, 0.1, 14, 6, 0.5], [0.42, 0.62, -0.1, -12, -38, 0.44], [-0.46, 0.55, 0.05, 20, 46, 0.5], [0.2, 0.6, -0.45, -52, -14, 0.4], [-0.2, 0.5, 0.5, 58, 10, 0.36]] as const) {
        k.add('chest', 2, tube(0.06, 0.085, h, 9), [x, y, z], [rx, 0, rz]);
        const up = new Vector3(0, h / 2 + 0.05, 0).applyEuler(new Euler(rx * RAD, 0, rz * RAD));
        k.add('chest', 3, tube(0.009, 0.012, 0.12, 5), [x + up.x, y + up.y, z + up.z], [rx + 20, 0, rz]);
      }
    },
  },
  penitent: {
    height: 2.05, body: build(1.93), walk: 1.45, run: 2.75,
    swatches: [{ c: 0x6a6d70, r: 0.42, m: 0.8 }, { c: 0xcfc9b8, r: 0.4, m: 0.7 }, { c: 0xe2d8c0, r: 0.92 }, { c: 0x6e2622, r: 0.92 }, { c: 0xa8844a, r: 0.45, m: 0.8 }, { c: 0xffb46a, r: 0.5, e: 0xffa04a }, { c: 0x17181a, r: 0.9 }],
    dress(k, b) {
      limbs(k, b, 0.07, 0.085, 0, 0);
      torso(k, b, 0.38, 0.27, 0);
      k.add('chest', 1, ring(0.2, 0.02), [0, b.chest * 0.98, 0], [90, 0, 0], [1.1, 0.9, 1]);
      k.add('head', 0, tube(0.125, 0.135, 0.27, 14), [0, 0.1, 0]).add('head', 1, ring(0.136, 0.014), [0, 0.225, 0], [90, 0, 0]).add('head', 4, box(0.25, 0.045, 0.05), [0, 0.12, 0.115]).add('head', 6, box(0.17, 0.014, 0.06), [0, 0.12, 0.118]);
      k.add('head', 4, ring(0.27, 0.017, 285), [0, 0.16, -0.17], [0, 0, 130]);
      for (let i = 0; i < 11; i++) {
        const a = (130 + i * 28) * RAD;
        k.add('head', 5, spike(0.014, 0.11), [Math.cos(a) * 0.32, 0.16 + Math.sin(a) * 0.32, -0.17], [0, 0, (130 + i * 28) - 90]);
      }
      k.add('upperarm_L', 0, ball(0.2), [0.05, 0.05, 0], [0, 0, -14], [1.05, 0.72, 1.05]).add('upperarm_L', 1, ring(0.19, 0.018), [0.06, 0, 0], [90, 14, 0]).add('upperarm_L', 1, spike(0.03, 0.14), [0.11, 0.2, 0], [0, 0, -30]);
      k.add('upperarm_R', 0, ball(0.125), [-0.03, 0.02, 0], ZERO, [1.05, 0.8, 1.05]);
      k.add('chest', 2, tube(0.13, 0.33, 0.17, 14, true), [0, b.chest * 0.86, 0], ZERO, [1.12, 1, 0.86]).add('chest', 2, box(0.3, 0.46, 0.03), [0, 0.06, 0.215], [-4, 0, 0]).add('hips', 2, box(0.27, 0.62, 0.025), [0, -0.3, 0.17], [-5, 0, 0]).add('hips', 3, box(0.24, 0.5, 0.025), [0, -0.26, -0.15], [6, 0, 0]);
      k.add('hips', 4, ring(0.185, 0.022), [0, 0.06, 0], [90, 0, 0], [1.05, 0.85, 1]);
      for (let i = 0; i < 4; i++) k.add('hips', 4, tube(0.012, 0.032, 0.055, 8), [0.17 - i * 0.012, -0.01 - i * 0.03, 0.09 - i * 0.05]);
      k.add('cape_1', 3, box(0.27, 1, 0.022), [0.15, -0.46, 0], [4, 0, 4], [1, 1, 1], 'cape_2').add('cape_1', 3, box(0.27, 1.05, 0.022), [-0.15, -0.48, -0.01], [4, 0, -4], [1, 1, 1], 'cape_2');
      for (const s of ['_L', '_R']) k.add(`forearm${s}`, 1, tube(0.088, 0.068, 0.17, 10), [0, -0.12, 0]).add(`shin${s}`, 0, ball(0.085), [0, 0, 0.03]);
    },
  },
  rimebinder: {
    height: 2, body: build(1.85), walk: 1.35, run: 2.6, moves: { attack1: 'thrust', attack2: 'attack1', attack3: 'cast', core: 'cast', tactical: 'slam' },
    swatches: [{ c: 0x3c4853, r: 0.92 }, { c: 0xa9bcc6, r: 0.35, m: 0.7 }, { c: 0xd3dfe3, r: 0.9 }, { c: 0x2b343c, r: 0.95 }, { c: 0xa9dcf2, r: 0.2, e: 0x4fb4e8 }, { c: 0xc4a48c, r: 0.7 }],
    dress(k, b) {
      limbs(k, b, 0.055, 0.07, 3, 0);
      torso(k, b, 0.3, 0.22, 0);
      k.add('hips', 0, tube(0.18, 0.37, 0.88, 16, true), [0, -0.36, 0], ZERO, [1, 1, 0.88]).add('hips', 2, box(0.2, 0.7, 0.02), [0, -0.33, 0.3], [-9, 0, 0]);
      k.add('chest', 2, tube(0.12, 0.33, 0.24, 14, true), [0, b.chest * 0.8, 0], ZERO, [1.15, 1, 0.9]);
      k.add('head', 0, ball(0.16), [0, 0.08, -0.02], ZERO, [0.95, 1.2, 1.05]).add('head', 0, spike(0.12, 0.3), [0, 0.2, -0.14], [-58, 0, 0]).add('head', 5, ball(0.09), [0, 0.06, 0.07], ZERO, [0.85, 1.2, 0.7]);
      for (let i = 0; i < 5; i++) k.add('chest', 4, spike(0.035 - i * 0.003, 0.22 - i * 0.02), [-0.16 - i * 0.02, b.chest * 0.9 + 0.05, -0.05 + i * 0.03], [-20 + i * 14, 0, 24 + i * 9]);
      k.add('hips', 1, ring(0.17, 0.02), [0, 0.06, 0], [90, 0, 0], [1.05, 0.85, 1]).add('cape_1', 3, box(0.5, 1.02, 0.022), [0, -0.46, 0], [4, 0, 0], [1, 1, 1], 'cape_2');
    },
  },
};

const HIT_LENGTH = 0.09;

/** Clip length and strike time come from the tuning tables, so the figure swings exactly as long as the sim does. */
function timing(id: string, name: string): { duration: number; hit: number; hitEnd: number } {
  const anim = (ANIM_NAMES as readonly string[]).indexOf(name);
  const type = (ENEMY_ASSET as readonly string[]).indexOf(id);
  const cls = (HERO_ASSET as readonly string[]).indexOf(id);
  const a = type >= 0 ? ENEMIES[type]!.attacks.find((x) => x.anim === anim) : SKILLS[cls]?.flatMap((s) => s.steps).find((s) => s.anim === anim);
  if (a) {
    const duration = a.windup + a.active + a.recover;
    return { duration, hit: a.windup / duration, hitEnd: (a.windup + Math.max(HIT_LENGTH, a.active)) / duration };
  }
  const plain: Record<string, number> = { idle: 3.2, stun: 1.4, evade: 0.35, hit: 0.3, death: 0.75, death2: 0.75, spawn: 0.9, roar: 1.6 };
  return { duration: plain[name] ?? 0.9, hit: -1, hitEnd: -1 };
}

function motionOf(def: FigureDef, name: string, hit: number): Motion {
  const TAU = Math.PI * 2;
  if (name === 'idle' || name === 'stun') {
    const amp = name === 'idle' ? 1 : 6;
    return (t, out) => {
      for (const n in STANCE) put(out, n, ...STANCE[n]!);
      const s = Math.sin(t * TAU);
      put(out, 'chest', -1.6 * amp * s, 0, amp > 1 ? 9 * s : 0);
      put(out, 'head', 1.2 * amp * Math.sin(t * TAU - 0.8) + (amp > 1 ? 14 : 0), 3 * Math.sin(t * TAU + 1), amp > 1 ? 12 * Math.cos(t * TAU) : 0);
      put(out, 'upperarm_R', 1.4 * s, 0, -1.2 * s);
      put(out, 'upperarm_L', 1.4 * s, 0, 1.2 * s);
      put(out, 'cape_1', 4 + 2 * s);
      put(out, 'move', 0, -0.006 * s, 0);
    };
  }
  if (name === 'walk' || name === 'run') {
    const run = name === 'run';
    const leg = def.body.thigh + def.body.shin;
    const reach = Math.asin(Math.min(0.75, (run ? def.run * 0.62 : def.walk) / 4 / leg)) / RAD;
    return (t, out) => {
      const p = t * TAU;
      for (const [s, m] of [['_L', 1], ['_R', -1]] as const) {
        const w = Math.cos(p) * m;
        const lift = Math.max(0, -Math.sin(p) * m);
        put(out, `thigh${s}`, -reach * w - lift * (run ? 26 : 10), 0, 2 * m);
        put(out, `shin${s}`, 8 + lift * (run ? 92 : 44));
        put(out, `foot${s}`, -10 * lift);
        put(out, `upperarm${s}`, reach * w * (run ? 1.1 : 0.7), 0, 10 * m);
        put(out, `forearm${s}`, run ? -58 : -26);
      }
      put(out, 'spine', run ? 14 : 4, 6 * Math.cos(p));
      put(out, 'chest', run ? 6 : 2, -13 * Math.cos(p));
      put(out, 'head', run ? -12 : -3, 7 * Math.cos(p));
      put(out, 'cape_1', run ? 44 : 14, 0, 4 * Math.sin(p));
      put(out, 'cape_2', (run ? 12 : 5) * Math.sin(p * 2));
      put(out, 'move', 0, (run ? -0.05 : -0.02) + (run ? 0.045 : 0.02) * Math.cos(p * 2 + 0.6), 0);
    };
  }
  return keyed(ONE_SHOT[def.moves?.[name] ?? name]!, Math.max(0, hit), 1);
}

function bakeMotion(name: string, def: FigureDef, bones: readonly Bone[], duration: number, hit: number): AnimationClip {
  const motion = motionOf(def, name, hit);
  const frames = Math.max(2, Math.round(duration * 30));
  const times = Array.from({ length: frames + 1 }, (_, i) => (i / frames) * duration);
  const poses = times.map((_, i) => {
    const out = new Map<string, [number, number, number]>();
    const t = i / frames;
    motion(t, out);
    const lying = out.get('drop')?.[1] ?? 0;
    for (const n in def.base) put(out, n, ...(def.base[n]!.map((v) => v * (1 - lying)) as [number, number, number]));
    return out;
  });
  const q = new Quaternion();
  const e = new Euler();
  const tracks = bones.filter((b) => !b.name.startsWith('Socket') && b.name !== 'root').map((b) => {
    const v = new Float32Array(times.length * 4);
    poses.forEach((p, i) => {
      const r = p.get(b.name) ?? [0, 0, 0];
      q.setFromEuler(e.set(r[0] * RAD, r[1] * RAD, r[2] * RAD, 'YXZ')).toArray(v, i * 4);
    });
    return new QuaternionKeyframeTrack(`${b.name}.quaternion`, times, v);
  });
  const hips = bones.find((b) => b.name === 'hips')!.position;
  const size = hips.y / 0.95;
  const move = new Float32Array(times.length * 3);
  poses.forEach((p, i) => {
    const m = p.get('move') ?? [0, 0, 0];
    const lie = p.get('drop')?.[1] ?? 0;
    move.set([m[0] * size, (hips.y + m[1] * size) * (1 - lie) + 0.14 * size * lie, m[2] * size], i * 3);
  });
  return new AnimationClip(name, duration, [new VectorKeyframeTrack('hips.position', times, move), ...tracks]);
}

/** Contract events of a stand-in: tests run them through the same validators as the real files. */
export function standInEvents(id: string): AnimEventsFile {
  const def = FIGURES[id] ?? FIGURES.oathbound!;
  const clips: AnimEventsFile['clips'] = {};
  ANIM_NAMES.forEach((name, i) => {
    const t = timing(id, name);
    const stride = name === 'walk' ? def.walk : name === 'run' ? def.run : undefined;
    clips[name] = {
      duration: stride ? stride / (name === 'walk' ? 1.4 : 4.5) : t.duration, loop: LOOPING.has(i), ...(stride ? { stride } : {}),
      events: t.hit >= 0 ? [{ type: 'hit_start', t: t.hit }, { type: 'hit_end', t: Math.min(1, t.hitEnd) }] : [],
    };
  });
  return { version: CONTRACT_VERSION, character: id, height: def.height, clips };
}

export function buildStandIn(id: string): CharacterAsset {
  const def = FIGURES[id] ?? FIGURES.oathbound!;
  const bones = buildRig(def.body);
  const kit = new PartKit(def.swatches, bones);
  def.dress(kit, def.body);
  const mesh = new SkinnedMesh(kit.geometry(true), kit.material());
  mesh.name = id;
  const root = new Group();
  root.add(bones[0]!, mesh);
  root.updateMatrixWorld(true);
  mesh.bind(new Skeleton(bones));
  const events = standInEvents(id);
  const have = new Map(Object.entries(events.clips).map(([name, c]) => {
    const hit = c.events[0]?.t ?? 0;
    return [name, clipInfo(bakeMotion(name, def, bones, c.duration, hit), c.loop, c.stride ?? 0, c.events)] as const;
  }));
  return { id, height: def.height, root, meshes: [mesh], clips: resolveClips(have), standIn: true };
}

const STEEL: Swatch = { c: 0x8a8d90, r: 0.32, m: 0.95 };
const DARK: Swatch = { c: 0x2a2320, r: 0.8 };
const BRASS: Swatch = { c: 0x8a6b3a, r: 0.42, m: 0.9 };
const HOT: Swatch = { c: 0xffb46a, r: 0.5, e: 0xff8a3a };
const ICE: Swatch = { c: 0xa9dcf2, r: 0.15, e: 0x3f9fd8 };
const VOID: Swatch = { c: 0x5a3f86, r: 0.2, e: 0x6a3fc0 };

/** Weapons in the hand frame: grip at the origin, business end along +Y, edge towards +X. */
const WEAPON_SHAPES: Readonly<Record<string, { from: number; to: number; dress(k: PartKit): void }>> = {
  greatsword: { from: 0.3, to: 1.32, dress: (k) => void k.add('', 0, box(0.12, 1.02, 0.026), [0, 0.78, 0]).add('', 0, spike(0.085, 0.16), [0, 1.36, 0], [0, 45, 0], [1, 1, 0.22]).add('', 2, box(0.36, 0.05, 0.06), [0, 0.25, 0]).add('', 1, tube(0.02, 0.022, 0.42, 8), [0, 0.02, 0]).add('', 2, ball(0.045), [0, -0.21, 0]) },
  flail_censer: { from: 0.55, to: 1.1, dress: (k) => void k.add('', 1, tube(0.022, 0.024, 0.7, 8), [0, 0.2, 0]).add('', 2, tube(0.012, 0.012, 0.36, 6), [0.04, 0.72, 0], [0, 0, -14]).add('', 2, ball(0.14), [0.09, 0.98, 0]).add('', 3, ball(0.115), [0.09, 0.98, 0], ZERO, [1.12, 0.5, 1.12]) },
  warhammer: { from: 0.75, to: 1.2, dress: (k) => void k.add('', 1, tube(0.024, 0.026, 1.25, 8), [0, 0.42, 0]).add('', 0, box(0.42, 0.2, 0.2), [0.02, 1.04, 0]).add('', 2, box(0.06, 0.24, 0.24), [0.2, 1.04, 0]).add('', 0, spike(0.05, 0.2), [0, 1.24, 0]) },
  falchion: { from: 0.18, to: 0.98, dress: (k) => void k.add('', 0, box(0.09, 0.62, 0.022), [0.015, 0.45, 0], [0, 0, -4]).add('', 0, box(0.14, 0.24, 0.02), [0.055, 0.82, 0], [0, 0, -16]).add('', 2, box(0.2, 0.035, 0.05), [0, 0.12, 0]).add('', 1, tube(0.02, 0.02, 0.24, 8), [0, 0, 0]) },
  staff_rime: { from: 0.7, to: 1.25, dress: (k) => void k.add('', 1, tube(0.02, 0.026, 1.9, 8), [0, 0.12, 0]).add('', 4, new ConeGeometry(0.07, 0.34, 5), [0, 1.22, 0]).add('', 4, new ConeGeometry(0.04, 0.2, 5), [0.07, 1.1, 0], [0, 0, -34]).add('', 4, new ConeGeometry(0.04, 0.2, 5), [-0.07, 1.1, 0], [0, 0, 34]).add('', 0, ring(0.07, 0.014), [0, 1.04, 0], [90, 0, 0]) },
  orb_umbral: { from: 0.05, to: 0.4, dress: (k) => void k.add('', 5, ball(0.12), [0, 0.18, 0]).add('', 2, ring(0.16, 0.012), [0, 0.18, 0], [66, 20, 0]).add('', 1, ring(0.19, 0.01), [0, 0.18, 0], [20, 70, 0]) },
  scythe_choir: { from: 0.8, to: 1.25, dress: (k) => void k.add('', 1, tube(0.02, 0.024, 1.8, 8), [0, 0.25, 0]).add('', 0, ring(0.55, 0.03, 85), [0.02, 0.62, 0], [0, 0, 5], [1, 1, 0.35]).add('', 2, ball(0.05), [0, 1.16, 0]) },
  mace_nail: { from: 0.4, to: 0.85, dress: (k) => { k.add('', 1, tube(0.02, 0.022, 0.75, 8), [0, 0.24, 0]).add('', 0, ball(0.095), [0, 0.7, 0]); for (let i = 0; i < 10; i++) k.add('', 2, spike(0.014, 0.12), [Math.sin(i * 2.1) * 0.12, 0.7 + ((i % 5) - 2) * 0.035, Math.cos(i * 2.1) * 0.12], [Math.cos(i * 2.1) * 90, 0, -Math.sin(i * 2.1) * 90]); } },
};

function buildWeapon(base: string): WeaponAsset {
  const shape = WEAPON_SHAPES[base] ?? WEAPON_SHAPES.greatsword!;
  const kit = new PartKit([STEEL, DARK, BRASS, HOT, ICE, VOID]);
  shape.dress(kit);
  const root = new Group();
  root.add(new Mesh(kit.geometry(false), kit.material()));
  return { base, root, bladeFrom: shape.from, bladeTo: shape.to };
}

