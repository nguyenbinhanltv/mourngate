/**
 * Does a helm sit with a chest on a hero, in every pose of the game? Plain Node: no GPU, no queue.
 *   pnpm exec tsx scripts/gear-check.ts penitent coif+hauberk     one combination, about 20 s, 40 s on a busy machine
 *   pnpm exec tsx scripts/gear-check.ts penitent all              every combination whose pieces are there, with a table at the end
 *   pnpm exec tsx scripts/gear-check.ts penitent today            the body by itself: the numbers in TODAY come from here
 *     --from <dir>   reads <dir>/<hero>/gear.json and <dir>/<hero>/<base>.glb instead of public/assets/gear
 *     --out <dir>    for the pictures, instead of artifacts/gear-check
 *
 * It poses the real GLBs as the game does (328 poses: every clip, casts over running legs, turned hips) and draws each
 * of them from 8 directions with a small rasteriser through the game camera at 1080p. What it counts:
 *   holes     Pixels where the nearest surface is seen from behind, so that the game shows something of another part more
 *             than 4 cm further back, or the floor. A sleeve one can look into, a collar that opens.
 *   through   Pixels in patches of 2 to 60 px where a lower layer lies inside a higher one: old cloth that comes through
 *             new cloth. Honest gaps count as well, so the limit is what today's body has. The layers are in LAYERS.
 *             A larger patch counts as an opening that is meant.
 *   inside    Pixels in patches of 15 px and more, however large, of what a new chest must cover on this body, with nothing
 *             but the new chest around them (table HIDDEN): thighs in the hips of a hauberk, his coat in a cloak. The gap
 *             beside a bent arm is none (ARM_GAP). Counted is in how many views that shows, and how much in the worst.
 *             For all three the worst view is the mean over eight places inside a pixel: where he stands in the game is chance.
 *   stretch   How much longer than in the rest pose the edges of a new piece get: 99th percentile of the worst pose.
 *             Edges that hang on one bone alone do not count. Above 2.6 cloth looks torn.
 * Pictures, all of them in artifacts/gear-check:
 *   <hero>-<helm>+<chest>-1.png, -2, -3   contact sheet at the size of the game: rows clips, columns directions (0 = he faces you)
 *   <hero>-<helm>+<chest>-worst.png       the worst views twice as large: holes magenta, what comes through green, inside yellow.
 * After the numbers comes the address of the worst views in dev/gear.html, which shows the same pose in the light of the game.
 * Exit code: 0 all is well, 1 a limit of docs/gear-on-body.md, section 7, is broken, 2 wrong call or broken file,
 * 3 nothing is broken, but some piece has no file yet, so not everything could be checked.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import { AnimationClip, AnimationMixer, Matrix4, type AnimationAction, type Object3D } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { bodyRange, DEFAULT_SHAPE, GEAR_BASES, GEAR_HEROES, pieceTriangles, validateGear, type GearFile, type GearHero, type GearPiece, type GearSlotId } from '@/contracts/gear';
import { CAMERA } from '@/game/render/camera';
import { ANY_CLASS, BASES } from '@/game/systems/item-gen';
import { ASSETS_DIR, countTriangles, isMain, readAccessor, readGlb, viewBytes, type Glb, type Gltf } from './asset-manifest';
import { writeGlb } from './sync-from-studio';

// --- limits and tables ----------------------------------------------------------------------------------------------

/** docs/gear-on-body.md, section 7. */
export const LIMITS = { holes: { mean: 0.5, worst: 15 }, inside: { views: 0.1, worst: 110 }, stretch: 2.6, triangles: 45_000 } as const;
/** A cloak that hangs open swings further than a robe that is closed. */
const STRETCH: Readonly<Record<string, number>> = { mantle_frost: 3 };
/**
 * "Through" for the bodies of 2026-12-25 without a new piece, as the mean of four runs with the grid of pixels in other
 * places. Measure again when a body, a clip or a count in this file changes.
 */
export const TODAY: Readonly<Record<GearHero, { mean: number; worst: number }>> = { penitent: { mean: 10, worst: 140 }, rimebinder: { mean: 9.6, worst: 108 } };
/** How far those four runs lay from their mean. Less than this is no difference. */
export const NOISE = { mean: 0.5, worst: 5 } as const;

/**
 * Which parts of the bodies lie under others: 1 the clothes at the bottom, 2 what is worn over them. A new chest is 3, a
 * helm that drapes its tail over the chest 4. All other parts may lie in front of anything: belts, chains, hands, the
 * wheel, and a crown whose nails one can look through.
 */
const LAYERS: Readonly<Record<GearHero, readonly (readonly string[])[]>> = {
  penitent: [
    ['sleeve_L', 'sleeve_R', 'skirt', 'cuirass', 'thigh_L', 'thigh_R'],
    ['pauldron_L', 'pauldron_R', 'cowl', 'cloakL', 'cloakR', 'tabardF', 'tabardB', 'plate_L', 'plate_R', 'cuisse_L', 'cuisse_R', 'tasset_L', 'tasset_R'],
  ],
  rimebinder: [['bodice', 'robe', 'thigh_L', 'thigh_R', 'shin_L', 'shin_R'], ['cape', 'star', 'coat', 'sleeve_L', 'sleeve_R']],
};
/**
 * What nobody may see in the middle of a new chest, and what counts as its middle. The Penitent wears belt, bells and swag
 * over every chest, and his thighs show beside them. The Rimebinder keeps his own clothes under each new chest: there a
 * patch that touches the belt is the open front of a cloak, so only the piece itself encloses.
 */
const HIDDEN: Readonly<Record<GearHero, { under: readonly string[]; over: readonly string[] }>> = {
  penitent: { under: ['thigh_L', 'thigh_R', 'cuisse_L', 'cuisse_R'], over: ['belt', 'bells', 'swag'] },
  rimebinder: { under: [...LAYERS.rimebinder.flat(), 'icicles'], over: [] },
};
/** All shapes of section 1 of the plan beside today's: `all` wants to see every one of them. */
const SHAPES: Readonly<Record<GearHero, readonly string[]>> = {
  penitent: ['coif', 'hood_votive', 'crown_nails', 'sallet', 'mask_wax', 'hauberk', 'robe_mourner', 'mantle_frost', 'cuirass_bell'],
  rimebinder: ['coif', 'greathelm', 'crown_nails', 'sallet', 'mask_wax', 'plate_penitent', 'mantle_frost', 'hauberk', 'cuirass_bell'],
};
const NEW_CHEST = 3;
const DRAPED_HELM = 4;

/** Metres that the next front face may lie behind a back face before it is a hole: the inside of a hem is none. */
const HOLE_DEPTH = 0.04;
const PATCH = { min: 2, max: 60, surrounded: 0.95 } as const;
/** Without an upper end: the thighs in the first hauberk were one patch of 437 px, and no count saw them. */
const INSIDE_PATCH = { min: 15, surrounded: 0.9 } as const;
/**
 * A patch with this much of its edge along the sleeves or pauldrons of the piece is the gap beside a bent arm, and what one
 * sees there is no fault of the chest: in the evade 139 px between the Rimebinder's elbow and his bell, 56 % of the edge
 * on the arm. What comes through a chest is found where no arm lies beside it: of four pieces spoiled on purpose the count
 * keeps 1,429 of 1,430 patches, 688 of 695, 840 of 840 and 390 of 407.
 */
const ARM_GAP = 0.25;
const ARM = /^(pauldron|(upper|fore)?arm|hand|fingers|sleeve)/;
/** Shorter edges stretch by a lot without anybody seeing it. */
const SHORT_EDGE = 0.012;

/** Clip and phase of the upper and of the lower half of the body, and the turn of the hips against the spine in radians. */
export interface Pose { upper: string; at: number; lower: string; legs: number; twist: number }
const still = (clip: string, at: number, twist = 0): Pose => ({ upper: clip, at, lower: clip, legs: at, twist });
/** The skills that let him walk, and how far hero-view.ts turns his legs away from the target. */
const WALKING_CASTS = ['guard', 'tactical'];
const TWIST = 1.2;
const PHASES = Array.from({ length: 8 }, (_, i) => i / 8 + 0.03);
const YAWS = Array.from({ length: 8 }, (_, i) => i * 45);

export function allPoses(clips: readonly string[]): Pose[] {
  const cast = (upper: string, at: number, twist: number): Pose[] => PHASES.map((legs) => ({ upper, at, lower: 'run', legs, twist }));
  return [
    ...clips.flatMap((c) => PHASES.map((p) => still(c, p))),
    ...WALKING_CASTS.flatMap((c) => [0.1, 0.35, 0.6, 0.85].flatMap((at) => [-TWIST, 0, TWIST].flatMap((twist) => cast(c, at, twist)))),
    ...PHASES.flatMap((p) => [-TWIST, TWIST].map((twist) => still('run', p, twist))),
  ];
}
/** Rows of the contact sheet. */
const sheetPoses = (clips: readonly string[]): Pose[] => [
  ...clips.map((c) => still(c, c === 'run' || c === 'walk' ? 0.28 : 0.405)),
  { upper: 'guard', at: 0.35, lower: 'run', legs: 0.28, twist: TWIST }, { upper: 'guard', at: 0.6, lower: 'run', legs: 0.53, twist: -TWIST },
  { upper: 'tactical', at: 0.35, lower: 'run', legs: 0.78, twist: TWIST }, { upper: 'tactical', at: 0.35, lower: 'run', legs: 0.28, twist: -TWIST },
];
const short = (n: number): string => n.toFixed(3).replace(/^0|0+$/g, '');
const poseName = (p: Pose): string => {
  const twist = p.twist ? ` twist ${p.twist}` : '';
  return p.upper === p.lower && p.at === p.legs ? `${p.upper} ${short(p.at)}${twist}` : `${p.upper} ${short(p.at)} over ${p.lower} ${short(p.legs)}${twist}`;
};

// --- files ----------------------------------------------------------------------------------------------------------

interface Picture { width: number; height: number; rgb: Uint8Array }
/** One skinned mesh of a GLB. */
export interface SkinMesh {
  position: ArrayLike<number>;
  uv: ArrayLike<number>;
  joints: ArrayLike<number>;
  weights: ArrayLike<number>;
  index: ArrayLike<number>;
  /** Names of the bones that `joints` counts. */
  bones: readonly string[];
  picture: Picture;
}

interface Look { pbrMetallicRoughness?: { baseColorFactor?: number[]; baseColorTexture?: { index: number } } }
interface TextureRef { source?: number; extensions?: { EXT_texture_webp?: { source: number } } }
/** Milliseconds for one picture. It takes 60; once dwebp never came back, and the whole check hung on it. */
const DWEBP_PATIENCE = 15_000;
/** Colours for the sheet. dwebp comes with `brew install webp`; without it, and without a picture, a mesh is plain. */
function pictureOf(glb: Glb): Picture {
  const { materials, textures } = glb.json as Gltf & { materials?: Look[]; textures?: TextureRef[] };
  const look = materials?.[0]?.pbrMetallicRoughness;
  const ref = textures?.[look?.baseColorTexture?.index ?? -1];
  const image = glb.json.images?.[ref?.extensions?.EXT_texture_webp?.source ?? ref?.source ?? -1];
  if (image?.bufferView !== undefined && image.mimeType === 'image/webp') for (let left = 2; left--;) try {
    const ppm = execFileSync('dwebp', ['-quiet', '-ppm', '-scale', '1024', '1024', '-o', '-', '--', '-'], { input: viewBytes(glb, image.bufferView), maxBuffer: 1 << 24, stdio: ['pipe', 'pipe', 'ignore'], timeout: DWEBP_PATIENCE, killSignal: 'SIGKILL' });
    return { width: 1024, height: 1024, rgb: ppm.subarray(ppm.length - 1024 * 1024 * 3) };
  } catch (e) {
    // Without dwebp there is nothing to wait for. The counts do not need colours, so the check goes on either way.
    if ((e as NodeJS.ErrnoException).code !== 'ETIMEDOUT') break;
    console.warn(`dwebp gave no picture within ${DWEBP_PATIENCE / 1000} s${left ? ', asking again' : ': the sheet shows this mesh in one colour'}`);
  }
  // glTF stores factors in linear light.
  return { width: 1, height: 1, rgb: Uint8Array.from((look?.baseColorFactor ?? [0.3, 0.3, 0.3]).slice(0, 3), (c) => 255 * c ** (1 / 2.2)) };
}

export function readMesh(glb: Glb): SkinMesh {
  const { json } = glb;
  const prims = (json.meshes ?? []).flatMap((m) => m.primitives).filter((p) => p.attributes.JOINTS_0 !== undefined);
  const [prim] = prims;
  if (!prim || prims.length > 1 || prim.indices === undefined) throw new Error(`has ${prims.length} skinned meshes, expected one with an index`);
  const read = (name: string): Float64Array => {
    const at = prim.attributes[name];
    if (at === undefined) throw new Error(`has no ${name}`);
    return readAccessor(glb, at);
  };
  return {
    position: read('POSITION'), uv: read('TEXCOORD_0'), joints: read('JOINTS_0'), weights: read('WEIGHTS_0'), index: readAccessor(glb, prim.indices),
    bones: (json.skins?.[0]?.joints ?? []).map((n) => json.nodes?.[n]?.name ?? ''), picture: pictureOf(glb),
  };
}

/** No vertex belongs to two parts, so a list of parts that does not fit the index shows at once. */
export function checkOrder(index: ArrayLike<number>, parts: GearFile['parts']): void {
  const owner = new Map<number, string>();
  let at = 0;
  for (const [name, triangles] of parts) for (const end = at + triangles * 3; at < end; at++) {
    const other = owner.get(index[at]!) ?? name;
    if (other !== name) throw new Error(`the triangles do not lie in the order of gear.json: "${other}" and "${name}" share a vertex. Was the body exported without cut_order?`);
    owner.set(index[at]!, name);
  }
}

/** Skeleton and clips of a hero, posed the way hero-view.ts does it. */
export class Rig {
  readonly clips: string[];
  /** Bone matrices of the current pose, 12 numbers each: three rows. */
  readonly rows: Float64Array;
  private readonly mixer: AnimationMixer;
  private readonly actions = new Map<string, { upper: AnimationAction; lower: AnimationAction; seconds: number }>();
  private readonly nodes: Object3D[];
  private readonly inverse: Matrix4[];
  private readonly hips: Object3D;
  private readonly spine: Object3D;

  constructor(private readonly root: Object3D, clips: readonly AnimationClip[], glb: Glb, readonly bones: readonly string[]) {
    const node = (name: string): Object3D => {
      const o = root.getObjectByName(name);
      if (!o) throw new Error(`has no bone ${name}`);
      return o;
    };
    this.nodes = bones.map(node);
    this.hips = node('hips');
    this.spine = node('spine');
    const inverse = readAccessor(glb, glb.json.skins![0]!.inverseBindMatrices!);
    this.inverse = bones.map((_, i) => new Matrix4().fromArray(inverse, i * 16));
    this.rows = new Float64Array(bones.length * 12);
    this.mixer = new AnimationMixer(root);
    this.clips = clips.map((c) => c.name);
    const above = new Set<string>();
    this.spine.traverse((o) => above.add(o.name));
    for (const c of clips) {
      const half = (upper: boolean): AnimationAction => this.mixer.clipAction(new AnimationClip(`${c.name} ${upper}`, c.duration, c.tracks.filter((t) => above.has(t.name.slice(0, t.name.lastIndexOf('.'))) === upper)));
      this.actions.set(c.name, { upper: half(true), lower: half(false), seconds: c.duration });
    }
  }

  static async read(glb: Glb): Promise<Rig> {
    // Node cannot decode pictures, and only the skeleton is wanted.
    const json = { ...glb.json, images: undefined, textures: undefined, extensionsUsed: undefined, extensionsRequired: undefined, materials: (glb.json.materials ?? []).map(({ name }) => ({ name })) };
    const bytes = writeGlb({ json: json as unknown as Gltf, bin: glb.bin });
    const gltf = await new GLTFLoader().parseAsync(new Uint8Array(bytes).buffer, '');
    return new Rig(gltf.scene, gltf.animations, glb, (glb.json.skins?.[0]?.joints ?? []).map((n) => glb.json.nodes?.[n]?.name ?? ''));
  }

  pose(p: Pose): void {
    this.mixer.stopAllAction();
    const play = (clip: string, half: 'upper' | 'lower', at: number): void => {
      const a = this.actions.get(clip);
      if (!a) throw new Error(`has no clip ${clip}`);
      a[half].play().time = at * a.seconds;
    };
    play(p.upper, 'upper', p.at);
    play(p.lower, 'lower', p.legs);
    this.mixer.update(0);
    this.hips.rotateY(p.twist);
    this.spine.rotateY(-p.twist);
    this.root.updateMatrixWorld(true);
    const m = new Matrix4();
    this.nodes.forEach((n, i) => {
      const { elements: e } = m.multiplyMatrices(n.matrixWorld, this.inverse[i]!);
      for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) this.rows[i * 12 + r * 4 + c] = e[c * 4 + r]!;
    });
  }
}

// --- the dressed figure ---------------------------------------------------------------------------------------------

/** How a part takes part in the count `inside`: it must not be seen there, or it encloses. */
export const UNDER = 1;
export const OVER = 2;
/** Triangles of one mesh that are drawn. */
export interface Layer {
  mesh: SkinMesh;
  from: number;
  to: number;
  /** Names of the parts in this mesh, in the order of its index. */
  parts: readonly { name: string; triangles: number; layer: number; hide?: typeof UNDER | typeof OVER }[];
  /** New cloth, whose stretch counts. */
  piece?: string;
}
interface Cloth { name: string; limit: number; a: Uint32Array; b: Uint32Array; rest: Float32Array }

/** Everything that one draw of the game would show, in one list of triangles. */
export class Figure {
  readonly names: string[] = [];
  /** Per name, see LAYERS; 0 = none. */
  readonly layers: number[] = [];
  /** Per name, see HIDDEN: UNDER, OVER or 0. */
  readonly hides: number[] = [];
  readonly index: Uint32Array;
  /** Per triangle: which name. */
  readonly label: Uint8Array;
  /** Per triangle: 1 where new cloth goes with an arm. */
  readonly arms: Uint8Array;
  readonly uv: Float32Array;
  /** Vertices of the current pose. */
  readonly posed: Float32Array;
  readonly cloth: Cloth[] = [];
  private readonly pictures: Picture[] = [];
  private readonly rest: Float32Array;
  private readonly joints: Uint16Array;
  private readonly weights: Float32Array;

  constructor(layers: readonly Layer[], bones: readonly string[]) {
    const vertices = layers.reduce((n, l) => n + l.mesh.position.length / 3, 0);
    const triangles = layers.reduce((n, l) => n + l.to - l.from, 0);
    this.rest = new Float32Array(vertices * 3);
    this.posed = new Float32Array(vertices * 3);
    this.uv = new Float32Array(vertices * 2);
    this.joints = new Uint16Array(vertices * 4);
    this.weights = new Float32Array(vertices * 4);
    this.index = new Uint32Array(triangles * 3);
    this.label = new Uint8Array(triangles);
    this.arms = new Uint8Array(triangles);
    const arm = bones.map((b) => ARM.test(b));
    let first = 0;
    let t = 0;
    for (const { mesh, from, to, parts, piece } of layers) {
      this.rest.set(mesh.position, first * 3);
      this.uv.set(mesh.uv, first * 2);
      const bone = mesh.bones.map((b) => bones.indexOf(b));
      if (bone.includes(-1)) throw new Error(`${piece ?? 'the body'} hangs on a bone that the hero does not have: ${mesh.bones[bone.indexOf(-1)]}`);
      for (let i = 0; i < mesh.weights.length; i += 4) {
        const sum = mesh.weights[i]! + mesh.weights[i + 1]! + mesh.weights[i + 2]! + mesh.weights[i + 3]!;
        for (let k = i; k < i + 4; k++) {
          this.joints[first * 4 + k] = bone[mesh.joints[k]!] ?? 0;
          this.weights[first * 4 + k] = mesh.weights[k]! / sum;
        }
      }
      let at = 0;
      for (const p of parts) {
        const id = this.names.push(p.name) - 1;
        this.layers.push(p.layer);
        this.hides.push(p.hide ?? 0);
        this.pictures.push(mesh.picture);
        for (let i = Math.max(at, from); i < Math.min(at + p.triangles, to); i++, t++) {
          this.label[t] = id;
          let pull = 0;
          for (let k = 0; k < 3; k++) {
            const v = first + mesh.index[i * 3 + k]!;
            this.index[t * 3 + k] = v;
            for (let j = v * 4; j < v * 4 + 4; j++) if (arm[this.joints[j]!]) pull += this.weights[j]!;
          }
          if (piece && pull > 1.5) this.arms[t] = 1;
        }
        at += p.triangles;
      }
      if (at * 3 !== mesh.index.length) throw new Error(`${piece ?? 'the body'} has ${mesh.index.length / 3} triangles, gear.json says ${at}`);
      const cloth = piece ? this.edges(piece, (t - (to - from)) * 3, t * 3) : null;
      // A helm that hangs on the head alone cannot stretch.
      if (cloth?.rest.length) this.cloth.push(cloth);
      first += mesh.position.length / 3;
    }
  }

  private edges(name: string, from: number, to: number): Cloth {
    const { rest, joints, weights } = this;
    const lone = (v: number): number => {
      for (let k = v * 4; k < v * 4 + 4; k++) if (weights[k]! > 0.999) return joints[k]!;
      return -1;
    };
    const seen = new Set<number>();
    const a: number[] = [];
    const b: number[] = [];
    const length: number[] = [];
    for (let i = from; i < to; i++) {
      const p = this.index[i]!;
      const q = this.index[i % 3 === 2 ? i - 2 : i + 1]!;
      const key = Math.min(p, q) * 1e6 + Math.max(p, q);
      if (seen.has(key)) continue;
      seen.add(key);
      const l = Math.hypot(rest[p * 3]! - rest[q * 3]!, rest[p * 3 + 1]! - rest[q * 3 + 1]!, rest[p * 3 + 2]! - rest[q * 3 + 2]!);
      if (l < SHORT_EDGE || (lone(p) >= 0 && lone(p) === lone(q))) continue;
      a.push(p);
      b.push(q);
      length.push(l);
    }
    return { name, limit: STRETCH[name] ?? LIMITS.stretch, a: Uint32Array.from(a), b: Uint32Array.from(b), rest: Float32Array.from(length) };
  }

  /** Linear blend skinning, as on the GPU. */
  skin(rows: Float64Array): void {
    const { rest, posed, joints, weights } = this;
    for (let v = 0, w = 0; v < rest.length; v += 3, w += 4) {
      const x = rest[v]!;
      const y = rest[v + 1]!;
      const z = rest[v + 2]!;
      let X = 0;
      let Y = 0;
      let Z = 0;
      for (let k = w; k < w + 4; k++) {
        const s = weights[k]!;
        if (s === 0) continue;
        const m = joints[k]! * 12;
        X += s * (rows[m]! * x + rows[m + 1]! * y + rows[m + 2]! * z + rows[m + 3]!);
        Y += s * (rows[m + 4]! * x + rows[m + 5]! * y + rows[m + 6]! * z + rows[m + 7]!);
        Z += s * (rows[m + 8]! * x + rows[m + 9]! * y + rows[m + 10]! * z + rows[m + 11]!);
      }
      posed[v] = X;
      posed[v + 1] = Y;
      posed[v + 2] = Z;
    }
  }

  /** 99th percentile of the stretch in this pose. */
  stretch({ a, b, rest }: Cloth): number {
    const p = this.posed;
    const r = new Float32Array(rest.length);
    for (let i = 0; i < r.length; i++) {
      const u = a[i]! * 3;
      const v = b[i]! * 3;
      r[i] = Math.hypot(p[u]! - p[v]!, p[u + 1]! - p[v + 1]!, p[u + 2]! - p[v + 2]!) / rest[i]!;
    }
    return r.sort()[Math.floor(r.length * 0.99)]!;
  }

  colour(triangle: number, u: number, v: number, out: [number, number, number]): void {
    const { width, height, rgb } = this.pictures[this.label[triangle]!]!;
    const x = Math.min(width - 1, Math.max(0, Math.floor(u * width)));
    const y = Math.min(height - 1, Math.max(0, Math.floor(v * height)));
    for (let k = 0; k < 3; k++) out[k] = rgb[(y * width + x) * 3 + k]!;
  }
}

// --- drawing --------------------------------------------------------------------------------------------------------

const NONE = -1;
const PITCH = (CAMERA.pitchDeg * Math.PI) / 180;
/** Pixels of a 1080p picture per unit of tangent. */
const FOCAL = 540 / Math.tan((CAMERA.fovDeg * Math.PI) / 360);
const TO_LIGHT = [-0.36, 0.7, 0.62] as const;

/** A place inside a pixel. */
type Shift = readonly [x: number, y: number];
/**
 * The camera of the game glides, so he may stand anywhere inside a pixel, and that decides whether a patch has 60 pixels
 * or 61: one view of today's Penitent has 77 or 151 px of them, 0.4 px apart. One place for all would be luck.
 */
const SHIFTS: readonly Shift[] = [0, 4, 2, 6, 1, 5, 3, 7].map((y, x) => [x / 8, y / 8]);

/** Depth buffer for faces seen from the front and one for faces seen from behind, each with the triangle that won. */
export class Raster {
  readonly front: Float32Array;
  readonly back: Float32Array;
  readonly frontTri: Int32Array;
  readonly backTri: Int32Array;
  /** Pixels the figure may have touched. */
  readonly box = { x0: 0, y0: 0, x1: -1, y1: -1 };
  private screen = new Float32Array(0);

  /** `scale` 1 = the pixels of the game at 1080p; `footY` = where his feet stand, as a part of the height. */
  constructor(readonly width: number, readonly height: number, private readonly scale: number, private readonly footY: number) {
    const n = width * height;
    this.front = new Float32Array(n).fill(Infinity);
    this.back = new Float32Array(n).fill(Infinity);
    this.frontTri = new Int32Array(n).fill(NONE);
    this.backTri = new Int32Array(n).fill(NONE);
  }

  /** `yaw` in degrees as in the game: 0 = he faces the camera, 90 = he looks to the right. */
  draw(posed: Float32Array, index: Uint32Array, yaw: number, shift: Shift = [0, 0]): void {
    this.clear();
    if (this.screen.length < posed.length) this.screen = new Float32Array(posed.length);
    const { screen: s, width, height } = this;
    const c = Math.cos((yaw * Math.PI) / 180);
    const n = Math.sin((yaw * Math.PI) / 180);
    const sin = Math.sin(PITCH);
    const cos = Math.cos(PITCH);
    const focal = FOCAL * this.scale;
    const centre = width / 2 + shift[0] * this.scale;
    const middle = height * this.footY + shift[1] * this.scale;
    const { box } = this;
    let [left, right, top, bottom] = [Infinity, -Infinity, Infinity, -Infinity];
    for (let i = 0; i < posed.length; i += 3) {
      const x = posed[i]! * c + posed[i + 2]! * n;
      const y = posed[i + 1]!;
      const z = posed[i + 2]! * c - posed[i]! * n - CAMERA.lookBack;
      const d = CAMERA.distance - y * sin - z * cos;
      const X = centre + (x * focal) / d;
      // The camera looks at a point in front of his feet; the picture is moved so that the feet stand at `footY`.
      const Y = middle - ((y * cos - z * sin - CAMERA.lookBack * sin) * focal) / d;
      s[i] = X;
      s[i + 1] = Y;
      s[i + 2] = d;
      if (X < left) left = X;
      if (X > right) right = X;
      if (Y < top) top = Y;
      if (Y > bottom) bottom = Y;
    }
    box.x0 = Math.max(0, Math.floor(left));
    box.x1 = Math.min(width - 1, Math.ceil(right));
    box.y0 = Math.max(0, Math.floor(top));
    box.y1 = Math.min(height - 1, Math.ceil(bottom));
    const { front, back, frontTri, backTri } = this;
    // A hundred million triangles per check: what misses every pixel falls out first, and nothing is divided per pixel.
    for (let t = 0; t < index.length; t += 3) {
      const a = index[t]! * 3;
      const b = index[t + 1]! * 3;
      const e = index[t + 2]! * 3;
      const ay = s[a + 1]!, by = s[b + 1]!, ey = s[e + 1]!;
      let low = ay < by ? ay : by;
      let high = ay < by ? by : ay;
      const y0 = Math.max(0, ((ey < low ? ey : low) + 0.5) | 0);
      const y1 = Math.min(height - 1, ((ey > high ? ey : high) - 0.5) | 0);
      if (y0 > y1) continue;
      const ax = s[a]!, bx = s[b]!, ex = s[e]!;
      low = ax < bx ? ax : bx;
      high = ax < bx ? bx : ax;
      const x0 = Math.max(0, ((ex < low ? ex : low) + 0.5) | 0);
      const x1 = Math.min(width - 1, ((ex > high ? ex : high) - 0.5) | 0);
      if (x0 > x1) continue;
      const area = (bx - ax) * (ey - ay) - (ex - ax) * (by - ay);
      if (area === 0) continue;
      // Screen y points down, so a face that is seen from the front has a negative area.
      const depth = area < 0 ? front : back;
      const tri = area < 0 ? frontTri : backTri;
      const da = s[a + 2]!, db = s[b + 2]! - da, de = s[e + 2]! - da;
      // Weights of the second and third corner, and how they change from pixel to pixel.
      const qx = (ey - ay) / area, qy = (ax - ex) / area, rx = (ay - by) / area, ry = (bx - ax) / area;
      const X = x0 + 0.5 - ax;
      for (let y = y0; y <= y1; y++) {
        const Y = y + 0.5 - ay;
        let q = X * qx + Y * qy;
        let r = X * rx + Y * ry;
        for (let i = y * width + x0, end = i + x1 - x0; i <= end; i++, q += qx, r += rx) {
          if (q < 0 || r < 0 || q + r > 1) continue;
          const d = da + db * q + de * r;
          if (d >= depth[i]!) continue;
          depth[i] = d;
          tri[i] = t / 3;
        }
      }
    }
  }

  private clear(): void {
    const { x0, x1, y0, y1 } = this.box;
    for (let y = y0; y <= y1; y++) for (const [a, empty] of [[this.front, Infinity], [this.back, Infinity], [this.frontTri, NONE], [this.backTri, NONE]] as const) a.fill(empty, y * this.width + x0, y * this.width + x1 + 1);
  }

  /** Barycentric weights of the second and third corner of a triangle at the middle of a pixel. */
  weights(index: Uint32Array, triangle: number, x: number, y: number): [number, number] {
    const { screen: s } = this;
    const [a, b, e] = [0, 1, 2].map((k) => index[triangle * 3 + k]! * 3) as [number, number, number];
    const X = x + 0.5 - s[a]!;
    const Y = y + 0.5 - s[a + 1]!;
    const [bx, by, ex, ey] = [s[b]! - s[a]!, s[b + 1]! - s[a + 1]!, s[e]! - s[a]!, s[e + 1]! - s[a + 1]!];
    const area = bx * ey - ex * by;
    return [(X * ey - ex * Y) / area, (bx * Y - X * by) / area];
  }
}

export const HOLE = 1;
export const THROUGH = 2;
export const INSIDE = 3;
const COLOURS: readonly (readonly number[])[] = [[], [255, 0, 220], [40, 255, 70], [255, 220, 0]];
/** Pixels of the three counts. `near` = `through` with patches that only just miss it: a little further inside the pixel they may count. */
interface Counts { holes: number; through: number; inside: number; near: number }
/**
 * Holes and patches of one drawn view. Writes HOLE, THROUGH and INSIDE into `marks` and adds the pixels to the parts they
 * belong to. A pixel may count as THROUGH and as INSIDE; then it is marked as the first.
 */
export function inspect(r: Raster, label: Uint8Array, layers: readonly number[], marks: Uint8Array, holesOf: Uint32Array, throughOf: Uint32Array, hides: readonly number[] = [], insideOf?: Uint32Array, arms?: Uint8Array): Counts {
  const { width, box } = r;
  marks.fill(0);
  const part = PART.length < marks.length ? (PART = new Int16Array(marks.length)) : PART;
  part.fill(NONE);
  let holes = 0;
  for (let y = box.y0; y <= box.y1; y++) for (let i = y * width + box.x0, end = i + box.x1 - box.x0; i <= end; i++) {
    const f = r.frontTri[i]!;
    const b = r.backTri[i]!;
    if (f !== NONE) part[i] = label[f]!;
    if (b === NONE || r.back[i]! >= r.front[i]! - HOLE_DEPTH || part[i] === label[b]!) continue;
    part[i] = label[b]!;
    marks[i] = HOLE;
    holes++;
    holesOf[label[b]!]!++;
  }
  const steps = [-1, 1, -width, width];
  /** Every patch of pixels where `kind` is 1, with the length of its edge, how much of that lies against a 2, and how much against an arm. */
  const patches = (kind: (part: number) => number, take: (patch: readonly number[], edge: number, covered: number, byArm: number) => void): void => {
    const seen = new Set<number>();
    for (let y = box.y0; y <= box.y1; y++) for (let i = y * width + box.x0, end = i + box.x1 - box.x0; i <= end; i++) {
      if (kind(part[i] ?? NONE) !== 1 || seen.has(i)) continue;
      const patch = [i];
      seen.add(i);
      let edge = 0;
      let covered = 0;
      let byArm = 0;
      for (let k = 0; k < patch.length; k++) for (const step of steps) {
        const j = patch[k]! + step;
        const n = kind(part[j] ?? NONE);
        if (n !== 1) {
          edge++;
          if (n === 2) covered++;
          if (n === 2 && arms?.[r.frontTri[j]!]) byArm++;
        } else if (!seen.has(j)) {
          seen.add(j);
          patch.push(j);
        }
      }
      take(patch, edge, covered, byArm);
    }
  };
  let through = 0;
  let inside = 0;
  let near = 0;
  // Once for every layer that can cover something. A patch reaches as far as the layers below that one touch each other.
  for (const top of new Set(layers.filter((l) => l > 1))) {
    const kinds = layers.map((l) => (l < 1 ? 0 : l < top ? 1 : 2));
    patches((p) => kinds[p] ?? 0, (patch, edge, covered) => {
      if (patch.length <= PATCH.max * 1.5 && covered > edge * (PATCH.surrounded - 0.05)) near += patch.length;
      if (patch.length < PATCH.min || patch.length > PATCH.max || covered <= edge * PATCH.surrounded) return;
      for (const j of patch) if (marks[j] !== THROUGH) {
        marks[j] = THROUGH;
        through++;
        throughOf[part[j]!]!++;
      }
    });
  }
  if (hides.includes(OVER)) patches((p) => hides[p] ?? 0, (patch, edge, covered, byArm) => {
    if (patch.length < INSIDE_PATCH.min || covered < edge * INSIDE_PATCH.surrounded) return;
    if (byArm > edge * ARM_GAP) return;
    inside += patch.length;
    for (const j of patch) {
      marks[j] ||= INSIDE;
      if (insideOf) insideOf[part[j]!]!++;
    }
  });
  return { holes, through, inside, near };
}
let PART = new Int16Array(0);

// --- pictures -------------------------------------------------------------------------------------------------------

interface Tile { width: number; height: number; rgb: Uint8Array }

/** 3 x 5 pixels per letter, one octal digit per row. */
const FONT = new Map('a25755b65656c34443d65556e74647f74644g34553h55755i72227j11152k55655l44447m57755n65555o25552p65644q25573r65655s34216t72222u55557v55552w55775x55255y55222z71247075557126227261247361216455711574616634757771222875757975716.00002+02720-00700_00007'.match(/.\d{5}/g)!.map((g) => [g[0]!, g.slice(1)]));
function write(t: Tile, text: string, x: number, y: number, size = 2): void {
  [...text].forEach((letter, n) => [...(FONT.get(letter) ?? '')].forEach((row, j) => {
    for (let i = 0; i < 3; i++) if (Number(row) & (4 >> i)) for (let a = 0; a < size * size; a++) {
      const px = x + (n * 4 + i) * size + (a % size);
      const py = y + j * size + Math.floor(a / size);
      if (px < t.width && py < t.height) t.rgb.set([214, 206, 184], (py * t.width + px) * 3);
    }
  }));
}

/** One view as the game would cull it: faces seen from behind are not drawn, so a hole shows what is behind it. */
function paint(fig: Figure, r: Raster, yaw: number, shift: Shift, smooth: number, marks?: { width: number; pixels: Uint8Array; scale: number }): Tile {
  r.draw(fig.posed, fig.index, yaw, shift);
  const sum = new Float32Array(r.width * r.height * 3).fill(30);
  const c = Math.cos((yaw * Math.PI) / 180);
  const s = Math.sin((yaw * Math.PI) / 180);
  const colour: [number, number, number] = [0, 0, 0];
  const { uv, posed: p } = fig;
  const { box } = r;
  for (let y = box.y0; y <= box.y1; y++) for (let x = box.x0; x <= box.x1; x++) {
    const i = y * r.width + x;
    const t = r.frontTri[i]!;
    if (t === NONE) continue;
    const [q, e] = r.weights(fig.index, t, x, y);
    const [i0, i1, i2] = [fig.index[t * 3]!, fig.index[t * 3 + 1]!, fig.index[t * 3 + 2]!];
    fig.colour(t, uv[i0 * 2]! * (1 - q - e) + uv[i1 * 2]! * q + uv[i2 * 2]! * e, uv[i0 * 2 + 1]! * (1 - q - e) + uv[i1 * 2 + 1]! * q + uv[i2 * 2 + 1]! * e, colour);
    const [ox, oy, oz] = [p[i0 * 3]!, p[i0 * 3 + 1]!, p[i0 * 3 + 2]!];
    const [ax, ay, az] = [p[i1 * 3]! - ox, p[i1 * 3 + 1]! - oy, p[i1 * 3 + 2]! - oz];
    const [bx, by, bz] = [p[i2 * 3]! - ox, p[i2 * 3 + 1]! - oy, p[i2 * 3 + 2]! - oz];
    const nx = ay * bz - az * by;
    const ny = az * bx - ax * bz;
    const nz = ax * by - ay * bx;
    const facing = ((nx * c + nz * s) * TO_LIGHT[0] + ny * TO_LIGHT[1] + (nz * c - nx * s) * TO_LIGHT[2]) / (Math.hypot(nx, ny, nz) || 1);
    const lit = 0.45 + 0.7 * Math.max(0, (facing + 0.3) / 1.3);
    for (let k = 0; k < 3; k++) sum[i * 3 + k] = Math.min(255, colour[k]! * lit);
  }
  if (marks) for (let y = 0; y < r.height; y++) for (let x = 0; x < r.width; x++) {
    const m = marks.pixels[Math.floor(y / marks.scale) * marks.width + Math.floor(x / marks.scale)];
    if (m) sum.set(COLOURS[m]!, (y * r.width + x) * 3);
  }
  const width = r.width / smooth;
  const height = r.height / smooth;
  const rgb = new Uint8Array(width * height * 3);
  for (let i = 0; i < rgb.length; i++) {
    const x = (Math.floor(i / 3) % width) * smooth;
    const y = Math.floor(i / 3 / width) * smooth;
    let v = 0;
    for (let k = 0; k < smooth * smooth; k++) v += sum[((y + Math.floor(k / smooth)) * r.width + x + (k % smooth)) * 3 + (i % 3)]!;
    rgb[i] = v / (smooth * smooth);
  }
  return { width, height, rgb };
}

function savePng(file: string, tiles: readonly Tile[], columns: number): void {
  const { width, height } = tiles[0]!;
  const w = width * columns;
  const h = height * Math.ceil(tiles.length / columns);
  const rows = Buffer.alloc((w * 3 + 1) * h);
  tiles.forEach((t, n) => {
    for (let y = 0; y < height; y++) rows.set(t.rgb.subarray(y * width * 3, (y + 1) * width * 3), (Math.floor(n / columns) * height + y) * (w * 3 + 1) + 1 + (n % columns) * width * 3);
  });
  const chunk = (kind: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(kind, 'latin1'), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    out.set(body, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 2], 8);
  writeFileSync(file, Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]));
}

// --- one combination ------------------------------------------------------------------------------------------------

/** `shift` = the place inside a pixel that shows most. */
interface View { pixels: number; pose: Pose; yaw: number; shift: Shift }
const byPixels = (a: View, b: View): number => b.pixels - a.pixels;
/** Mean over all views, the worst ones, and the parts the pixels belong to. */
class Tally {
  sum = 0;
  views = 0;
  /** Views in which it shows at all. */
  seen = 0;
  readonly parts: Uint32Array;
  /** The worst direction of every pose, by a count that is not smaller than the real one. */
  private readonly poses: View[] = [];
  private sure: View[] = [];
  constructor(names: number) {
    this.parts = new Uint32Array(names);
  }
  add(pixels: number, view: View): void {
    this.sum += pixels;
    this.views++;
    if (pixels) this.seen++;
    const last = this.poses.at(-1);
    if (last?.pose !== view.pose) this.poses.push(view);
    else if (view.pixels > last.pixels) Object.assign(last, view);
  }
  /** Counts the candidates for the worst view again, each as the mean over all places inside a pixel. */
  settle(count: (v: View, shift: Shift) => number): void {
    this.sure = this.poses.filter((v) => v.pixels > 0).sort(byPixels).slice(0, CANDIDATES).map((v) => {
      const n = SHIFTS.map((shift) => count(v, shift));
      return { ...v, pixels: Math.round(n.reduce((a, b) => a + b) / n.length), shift: SHIFTS[n.indexOf(Math.max(...n))]! };
    }).sort(byPixels);
  }
  /** Rounded as printed, so that a limit copied from the output is the limit. */
  get mean(): number {
    return Math.round((this.sum / this.views) * 10) / 10;
  }
  worst(count: number): View[] {
    return this.sure.slice(0, count).filter((v) => v.pixels > 0);
  }
  /** The three parts with the most pixels, as shares. */
  blame(names: readonly string[]): string {
    return names.map((name, i) => [name, this.parts[i]!] as const).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, n]) => `${name} ${Math.round((n / this.sum) * 100)} %`).join(', ');
  }
}

export interface Result {
  holes: Tally;
  through: Tally;
  inside: Tally;
  stretch: { name: string; limit: number; value: number; pose: Pose }[];
}
/** Of 328 poses: so many are counted again. */
const CANDIDATES = 40;
/** All poses of both heroes stay within 144 px to the sides of his feet, 206 px above and 100 px below them. */
const VIEW = { width: 320, height: 340, footY: 0.65 } as const;

export function check(fig: Figure, rig: { rows: Float64Array; pose(p: Pose): void }, poses: readonly Pose[]): Result {
  const raster = new Raster(VIEW.width, VIEW.height, 1, VIEW.footY);
  const marks = new Uint8Array(VIEW.width * VIEW.height);
  const [holes, through, inside] = [0, 1, 2].map(() => new Tally(fig.names.length)) as [Tally, Tally, Tally];
  const stretch = fig.cloth.map(({ name, limit }) => ({ name, limit, value: 1, pose: poses[0]! }));
  const spare = new Uint32Array(fig.names.length);
  poses.forEach((pose, p) => {
    rig.pose(pose);
    fig.skin(rig.rows);
    fig.cloth.forEach((c, i) => {
      const value = fig.stretch(c);
      if (value > stretch[i]!.value) Object.assign(stretch[i]!, { value, pose });
    });
    YAWS.forEach((yaw, y) => {
      const shift = SHIFTS[(p + y * 3) % SHIFTS.length]!;
      raster.draw(fig.posed, fig.index, yaw, shift);
      const { x0, x1, y0, y1 } = raster.box;
      if (!(x0 > 0 && y0 > 0 && x1 < VIEW.width - 1 && y1 < VIEW.height - 1)) throw new Error(`reaches out of the picture in ${poseName(pose)}, yaw ${yaw}: does a vertex hang on the wrong bone?`);
      const n = inspect(raster, fig.label, fig.layers, marks, holes.parts, through.parts, fig.hides, inside.parts, fig.arms);
      holes.add(n.holes, { pixels: n.holes, pose, yaw, shift });
      through.add(n.through, { pixels: n.near, pose, yaw, shift });
      inside.add(n.inside, { pixels: n.inside, pose, yaw, shift });
    });
  });
  for (const [tally, what] of [[holes, 'holes'], [through, 'through'], [inside, 'inside']] as const) tally.settle(({ pose, yaw }, shift) => {
    rig.pose(pose);
    fig.skin(rig.rows);
    raster.draw(fig.posed, fig.index, yaw, shift);
    return inspect(raster, fig.label, fig.layers, marks, spare, spare, fig.hides, undefined, fig.arms)[what];
  });
  return { holes, through, inside, stretch };
}

const SMOOTH = 3;
const WORST = 3;
function sheets(fig: Figure, rig: Rig, file: string): void {
  const tile = { width: 196, height: 204 };
  const raster = new Raster(tile.width * SMOOTH, tile.height * SMOOTH, SMOOTH, 0.83);
  const rows = sheetPoses(rig.clips).map((pose) => {
    rig.pose(pose);
    fig.skin(rig.rows);
    return YAWS.map((yaw, n) => {
      const t = paint(fig, raster, yaw, [0, 0], SMOOTH);
      if (n) write(t, String(yaw), 4, 4);
      else poseName(pose).split(/ (?=over|twist)/).forEach((text, i) => write(t, text, 4, 4 + i * 13));
      return t;
    });
  });
  // Taller pictures are scaled down by most viewers, and then the game's own pixels are lost.
  for (let i = 0; i < rows.length; i += 7) savePng(`${file}-${i / 7 + 1}.png`, rows.slice(i, i + 7).flat(), YAWS.length);
}

/** The worst views of every count, twice as large and marked. */
function worstViews(fig: Figure, rig: Rig, { holes, through, inside }: Result, file: string): void {
  const zoom = 2;
  const crop = { width: 288, height: 300, footY: 0.69 };
  const raster = new Raster(crop.width * zoom, crop.height * zoom, zoom, crop.footY);
  const small = new Raster(crop.width, crop.height, 1, crop.footY);
  const marks = new Uint8Array(crop.width * crop.height);
  const none = new Uint32Array(fig.names.length);
  const views = [holes, through, inside].flatMap((t, i) => t.worst(WORST).map((v) => ({ ...v, what: ['holes', 'through', 'inside'][i]! })));
  const tiles = views.map(({ pose, yaw, shift, pixels, what }) => {
    rig.pose(pose);
    fig.skin(rig.rows);
    small.draw(fig.posed, fig.index, yaw, shift);
    inspect(small, fig.label, fig.layers, marks, none, none, fig.hides, undefined, fig.arms);
    const t = paint(fig, raster, yaw, shift, 1, { width: crop.width, pixels: marks, scale: zoom });
    write(t, `${what} ${pixels}`, 8, 8, 3);
    write(t, `${poseName(pose)} yaw ${yaw}`, 8, 30, 2);
    return t;
  });
  if (tiles.length) savePng(`${file}-worst.png`, tiles, WORST);
}

// --- command line ---------------------------------------------------------------------------------------------------

const ROOT = fileURLToPath(new URL('..', import.meta.url));
class Broken extends Error {}
const attempt = <T>(what: string, run: () => T): T => {
  try {
    return run();
  } catch (e) {
    throw new Broken(`${what}: ${e instanceof Error ? e.message : String(e)}`);
  }
};

interface Hero { id: GearHero; gear: GearFile; rig: Rig; body: SkinMesh; dir: string; heaviest: number; pieces: Map<string, SkinMesh> }

async function openHero(id: GearHero, from: string): Promise<Hero> {
  const file = join(ASSETS_DIR, `characters/${id}/${id}.glb`);
  const glb = attempt(file, () => readGlb(readFileSync(file)));
  const dir = join(from, id);
  const list = join(dir, 'gear.json');
  const v: unknown = attempt(list, () => JSON.parse(readFileSync(list, 'utf8')));
  const problems = validateGear(v, countTriangles(glb.json));
  if (problems.length) throw new Broken(`${list}:\n  ${problems.join('\n  ')}`);
  const gear = v as GearFile;
  const body = attempt(file, () => readMesh(glb));
  attempt(file, () => checkOrder(body.index, gear.parts));
  const classId = GEAR_HEROES.indexOf(id);
  const weapons = BASES.filter((b) => b.classId === classId || b.classId === ANY_CLASS).map((b) => join(ASSETS_DIR, `characters/weapon-${b.id}/weapon-${b.id}.glb`)).filter((f) => existsSync(f));
  return {
    id, gear, dir, pieces: new Map(), rig: await Rig.read(glb), body,
    heaviest: Math.max(0, ...weapons.map((f) => countTriangles(readGlb(readFileSync(f)).json))),
  };
}

const fileOf = (h: Hero, base: string): string => join(h.dir, `${base}.glb`);
/** Why the game would draw today's look instead of this base, or null. */
function missing(h: Hero, slot: GearSlotId, base: string): string | null {
  if (base === DEFAULT_SHAPE[h.id][slot]) return null;
  const piece = h.gear.pieces[base];
  if (!piece) return `${base}: not in gear.json yet`;
  return piece.triangles && !existsSync(fileOf(h, base)) ? `${base}: ${relative(ROOT, fileOf(h, base))} is not there` : null;
}

function dress(h: Hero, helm: string, chest: string): Figure {
  const { start, end } = bodyRange(h.gear, helm, chest);
  const layerOf = (part: string): number => LAYERS[h.id].findIndex((l) => l.includes(part)) + 1;
  const { under, over } = HIDDEN[h.id];
  const hideOf = (part: string): { hide?: typeof UNDER | typeof OVER } => (under.includes(part) ? { hide: UNDER } : over.includes(part) ? { hide: OVER } : {});
  // Without a new chest nothing is counted: today's skirt lies open, and his thighs show in it.
  const newChest = !!h.gear.pieces[chest]?.triangles;
  const layers: Layer[] = [{ mesh: h.body, from: start, to: end, parts: h.gear.parts.map(([name, triangles]) => ({ name, triangles, layer: layerOf(name), ...(newChest ? hideOf(name) : {}) })) }];
  for (const [base, other] of [[chest, helm], [helm, chest]] as const) {
    const piece: GearPiece | undefined = h.gear.pieces[base];
    if (!piece?.triangles) continue;
    const file = fileOf(h, base);
    const mesh = h.pieces.get(base) ?? attempt(file, () => readMesh(readGlb(readFileSync(file))));
    h.pieces.set(base, mesh);
    const layer = piece.slot === 'chest' ? NEW_CHEST : piece.tail?.with.includes(other) ? DRAPED_HELM : 0;
    layers.push({ mesh, from: 0, to: pieceTriangles(piece, other), parts: [{ name: `new ${base}`, triangles: piece.triangles, layer, ...(piece.slot === 'chest' ? { hide: OVER } : {}) }], piece: base });
  }
  return attempt(`${h.id} ${helm}+${chest}`, () => new Figure(layers, h.rig.bones));
}

const pageOf = (id: GearHero, helm: string, chest: string, { pose, yaw }: { pose: Pose; yaw: number }): string => {
  const legs = pose.lower === pose.upper && pose.legs === pose.at ? '' : `&legs=${pose.lower}&lt=${+pose.legs.toFixed(3)}`;
  return `dev/gear.html?class=${id}&helm=${helm}&armor=${chest}&clip=${pose.upper}&t=${+pose.at.toFixed(3)}${legs}${pose.twist ? `&twist=${pose.twist}` : ''}&yaw=${yaw}`;
};

/** One line of the table at the end. */
interface Row { combo: string; holes: string; through: string; inside: string; stretch: string; broken: number }

function report(h: Hero, helm: string, chest: string, out: string): Row {
  const started = performance.now();
  const combo = `${helm}+${chest}`;
  const fig = dress(h, helm, chest);
  const result = attempt(`${h.id} ${combo}`, () => check(fig, h.rig, allPoses(h.rig.clips)));
  const { holes, through, inside, stretch } = result;
  mkdirSync(out, { recursive: true });
  const file = join(out, `${h.id}-${combo}`);
  sheets(fig, h.rig, file);
  worstViews(fig, h.rig, result, file);

  const triangles = fig.index.length / 3 + h.heaviest;
  const today = { mean: TODAY[h.id].mean + NOISE.mean, worst: TODAY[h.id].worst + NOISE.worst };
  const broken: string[] = [];
  const line = (name: string, text: string, ok: boolean, where = ''): void => {
    if (!ok) broken.push(name);
    console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${name.padEnd(9)} ${text}${where && `   ${where}`}`);
  };
  const at = (v: { pose: Pose; yaw?: number } | undefined): string => (v ? `${poseName(v.pose)}${v.yaw === undefined ? '' : `, yaw ${v.yaw}`}` : 'nowhere');
  const worst = { holes: holes.worst(1)[0], through: through.worst(1)[0], inside: inside.worst(1)[0] };
  console.log(`\n${h.id} ${combo}`);
  line('triangles', `${triangles} with the heaviest weapon (below ${LIMITS.triangles})`, triangles < LIMITS.triangles);
  line('holes', `mean ${holes.mean.toFixed(1)} (${LIMITS.holes.mean})  worst ${worst.holes?.pixels ?? 0} (${LIMITS.holes.worst})`, holes.mean <= LIMITS.holes.mean && (worst.holes?.pixels ?? 0) <= LIMITS.holes.worst, `${at(worst.holes)}   ${holes.blame(fig.names)}`);
  line('through', `mean ${through.mean.toFixed(1)} (${today.mean})  worst ${worst.through?.pixels ?? 0} (${today.worst})`, through.mean <= today.mean && (worst.through?.pixels ?? 0) <= today.worst, `${at(worst.through)}   ${through.blame(fig.names)}`);
  const most = Math.floor(LIMITS.inside.views * inside.views);
  if (fig.hides.includes(OVER)) line('inside', `in ${inside.seen} of ${inside.views} views (${most})  worst ${worst.inside?.pixels ?? 0} (${LIMITS.inside.worst})`, inside.seen <= most && (worst.inside?.pixels ?? 0) <= LIMITS.inside.worst, `${at(worst.inside)}   ${inside.blame(fig.names)}`);
  for (const s of stretch) line('stretch', `${s.value.toFixed(2)} (${s.limit.toFixed(1)}) ${s.name}`, s.value <= s.limit, at(s));
  console.log(`  ${relative(ROOT, file)}-*.png   ${holes.views} views, ${((performance.now() - started) / 1000).toFixed(0)} s`);
  for (const v of [worst.holes, worst.through, worst.inside]) if (v) console.log(`  look: ${pageOf(h.id, helm, chest, v)}`);
  return {
    combo, broken: broken.length, holes: `${holes.mean.toFixed(1)} / ${worst.holes?.pixels ?? 0}`, through: `${through.mean.toFixed(1)} / ${worst.through?.pixels ?? 0}`,
    inside: fig.hides.includes(OVER) ? `${inside.seen} / ${worst.inside?.pixels ?? 0}` : '-',
    stretch: stretch.length ? Math.max(...stretch.map((s) => s.value)).toFixed(2) : '-',
  };
}

async function main(args: string[]): Promise<number> {
  const usage = `usage: pnpm exec tsx scripts/gear-check.ts <${GEAR_HEROES.join('|')}> <helm>+<chest> | all | today [--from dir] [--out dir]`;
  const option = (name: string, fallback: string): string => {
    const i = args.indexOf(name);
    return i < 0 ? fallback : resolve(args.splice(i, 2)[1] ?? '.');
  };
  const from = option('--from', join(ASSETS_DIR, 'gear'));
  const out = option('--out', join(ROOT, 'artifacts/gear-check'));
  const id = GEAR_HEROES.find((h) => h === args[0]);
  const want = args[1];
  if (!id || !want || args.length > 2) throw new Broken(usage);
  const own = DEFAULT_SHAPE[id];
  const h = await openHero(id, from);
  const shapes = (slot: GearSlotId): string[] => [own[slot], ...GEAR_BASES[slot].filter((b) => b !== own[slot] && (h.gear.pieces[b] || SHAPES[id].includes(b)))];
  const all = shapes('chest').flatMap((chest) => shapes('helm').map((helm) => [helm, chest] as const));
  const [helm = '', chest = ''] = want === 'today' ? [own.helm, own.chest] : want.split('+');
  const asked = want === 'all' ? all : [[helm, chest] as const];
  if (want !== 'all' && !(GEAR_BASES.helm.includes(helm) && GEAR_BASES.chest.includes(chest))) throw new Broken(`${usage}\nhelms: ${shapes('helm').join(' ')}\nchests: ${shapes('chest').join(' ')}`);

  const gaps = new Set<string>();
  const rows: Row[] = [];
  let skipped = 0;
  for (const pair of asked) {
    const none = [missing(h, 'helm', pair[0]), missing(h, 'chest', pair[1])];
    for (const n of none) if (n) gaps.add(n);
    // Alone it is still worth a look, with today's body in the place of what is missing, as the game would draw it.
    if (want === 'all' && none.some((n) => n)) skipped++;
    else rows.push(report(h, none[0] ? own.helm : pair[0], none[1] ? own.chest : pair[1], out));
  }
  if (want === 'all') {
    console.log(`\n${id.padEnd(30)} ${'holes'.padStart(12)} ${'through'.padStart(12)} ${'inside'.padStart(12)} ${'stretch'.padStart(8)}   mean / worst; inside: views / worst`);
    for (const r of rows) console.log(`${r.combo.padEnd(30)} ${r.holes.padStart(12)} ${r.through.padStart(12)} ${r.inside.padStart(12)} ${r.stretch.padStart(8)}   ${r.broken ? 'FAIL' : 'ok'}`);
  }
  if (gaps.size) console.log(`\nwithout a file, today's look stands in${skipped ? `; ${skipped} of ${asked.length} combinations left out` : ''}:\n  ${[...gaps].join('\n  ')}`);
  return rows.some((r) => r.broken) ? 1 : gaps.size ? 3 : 0;
}

if (isMain(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2)).catch((e: unknown) => {
    if (!(e instanceof Broken)) throw e;
    console.error(e.message);
    return 2;
  });
}
