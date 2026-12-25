/**
 * What lies in public/assets, and is it fit for the game?
 *   pnpm exec tsx scripts/asset-manifest.ts           writes public/assets/manifest.json
 *   pnpm exec tsx scripts/asset-manifest.ts --check   writes nothing, exits 1 on any problem
 * It also holds the GLB reader that sync-from-studio.ts and export-spec.ts share. docs/studio-contract.md has the rules.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import {
  CONTRACT_VERSION, REQUIRED_SOCKETS, validateAnimEvents, validateAssetManifest, validateCharacter,
  type AnimEventsFile, type AssetEntry, type AssetManifest,
} from '@/contracts/asset-manifest.schema';
import { validateAudioManifest, type AudioManifest } from '@/contracts/audio-manifest';
import { KIT, type KitFile, type KitPiece, type KitPieceId } from '@/contracts/kit';
import { ENEMY_ASSET } from '@/game/core/ids';
import { HERO_ASSET, WEAPON_BASES } from '@/game/render/character-loader';

export const ASSETS_DIR = fileURLToPath(new URL('../public/assets', import.meta.url));
/** Written by the sync next to the manifest: where each imported file came from and what it looked like then. */
export const LOCK_FILE = 'studio-lock.json';

/** Folders under characters/. */
export const CHARACTERS: readonly string[] = [...HERO_ASSET, ...ENEMY_ASSET];

export interface Budget {
  triangles: number;
  joints: number;
  materials: number;
  /** Longest side in pixels. */
  texture: number;
}
/** Upper limits per file. Going over is a warning: the frame time on the target machine decides. */
export const CHARACTER_BUDGET: Readonly<Record<string, Budget>> = {
  penitent: { triangles: 45_000, joints: 80, materials: 2, texture: 2048 },
  rimebinder: { triangles: 45_000, joints: 80, materials: 2, texture: 2048 },
  husk: { triangles: 8_000, joints: 40, materials: 1, texture: 1024 },
  votary: { triangles: 10_000, joints: 40, materials: 1, texture: 1024 },
  hauler: { triangles: 16_000, joints: 40, materials: 1, texture: 1024 },
  oathbound: { triangles: 14_000, joints: 40, materials: 1, texture: 1024 },
  cantor: { triangles: 80_000, joints: 80, materials: 3, texture: 2048 },
  wright: { triangles: 60_000, joints: 80, materials: 1, texture: 2048 },
};

export const WEAPON_BUDGET: Budget = { triangles: 3_000, joints: 0, materials: 1, texture: 1024 };

/** Never in this game, whatever a record claims: the studio's private models, by content. */
export const PRIVATE_HASHES: ReadonlySet<string> = new Set([
  '06c131c7d3e6df33fb41ba932b5cb6854bc01fa1c3eb71f117844cc23960c68d',
  '4b59fd649b2c3d88278942a134490ba26c21962d83208a7a83753fdbec9fee25',
  'ea43e79260958f0f2fee3e89ad316db28c81d9535d995fb1db2e846716fa330f',
  'bd24f88c52561b7a2c947c5c4b08fa5c4dab69a377069c6ad073ac13047c282d',
]);

export interface LockEntry {
  /** Release `name@version` or the folder's own name; never an absolute path, because the file ships with the game. */
  from: string;
  file: string;
  sha256In: string;
  sha256Out: string;
  licence: AssetEntry['licence'];
  origin: string;
  terms?: string;
  credit?: string;
  approvedOn?: string;
  studioCommit?: string;
}
export interface StudioLock {
  version: number;
  files: Record<string, LockEntry>;
  /** Cue id -> hash of the cue as the sync wrote it. */
  cues: Record<string, string>;
}
export const sha256 = (data: Uint8Array | string): string => createHash('sha256').update(data).digest('hex');
const reason = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const readJson = (file: string): unknown => JSON.parse(readFileSync(file, 'utf8'));

export function readLock(root: string): StudioLock {
  const file = join(root, LOCK_FILE);
  if (!existsSync(file)) return { version: CONTRACT_VERSION, files: {}, cues: {} };
  const lock = readJson(file) as StudioLock;
  if (lock.version !== CONTRACT_VERSION || !lock.files || !lock.cues) throw new Error(`${LOCK_FILE}: not a version ${CONTRACT_VERSION} lock`);
  return lock;
}

// --- GLB ------------------------------------------------------------------------------------------------------------

export interface GltfNode {
  name?: string; children?: number[]; mesh?: number; skin?: number;
  matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[];
}
export interface GltfAccessor {
  bufferView?: number; byteOffset?: number; componentType: number; normalized?: boolean; count: number; type: string;
  min?: number[]; max?: number[]; sparse?: unknown;
}
export interface GltfRange { buffer: number; byteOffset?: number; byteLength: number }
export interface GltfView extends GltfRange {
  byteStride?: number; target?: number;
  extensions?: { EXT_meshopt_compression?: GltfRange & { byteStride: number; count: number; mode: string; filter?: string } };
}
export interface GltfAnimation {
  name?: string;
  channels: { sampler: number; target: { node?: number; path: string } }[];
  samplers: { input: number; output: number; interpolation?: string }[];
  extras?: Record<string, unknown>;
}
export interface Gltf {
  asset: { version: string; copyright?: string };
  scene?: number;
  scenes?: { nodes?: number[] }[];
  nodes?: GltfNode[];
  meshes?: { name?: string; primitives: { attributes: Record<string, number>; indices?: number; mode?: number }[] }[];
  skins?: { joints: number[]; inverseBindMatrices?: number }[];
  accessors?: GltfAccessor[];
  bufferViews?: GltfView[];
  buffers?: { byteLength: number; uri?: string }[];
  images?: { uri?: string; bufferView?: number; mimeType?: string }[];
  materials?: { name?: string }[];
  animations?: GltfAnimation[];
  extensionsUsed?: string[];
  extensionsRequired?: string[];
  extensions?: Record<string, unknown>;
}
export interface Glb { json: Gltf; bin: Uint8Array }

export function readGlb(bytes: Uint8Array): Glb {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (b.length < 20 || b.readUInt32LE(0) !== 0x46546c67) throw new Error('not a GLB file');
  if (b.readUInt32LE(4) !== 2) throw new Error(`GLB version ${b.readUInt32LE(4)}, expected 2`);
  if (b.readUInt32LE(8) !== b.length) throw new Error(`GLB header says ${b.readUInt32LE(8)} bytes, the file has ${b.length}`);
  const at = 20 + b.readUInt32LE(12);
  if (b.readUInt32LE(16) !== 0x4e4f534a || at > b.length) throw new Error('GLB without a JSON chunk');
  const json = JSON.parse(b.toString('utf8', 20, at)) as Gltf;
  return { json, bin: at + 8 <= b.length ? b.subarray(at + 8, at + 8 + b.readUInt32LE(at)) : new Uint8Array(0) };
}

const COMPONENTS: Readonly<Record<number, { size: number; max: number; get(d: DataView, o: number): number }>> = {
  5120: { size: 1, max: 127, get: (d, o) => d.getInt8(o) },
  5121: { size: 1, max: 255, get: (d, o) => d.getUint8(o) },
  5122: { size: 2, max: 32767, get: (d, o) => d.getInt16(o, true) },
  5123: { size: 2, max: 65535, get: (d, o) => d.getUint16(o, true) },
  5125: { size: 4, max: 1, get: (d, o) => d.getUint32(o, true) },
  5126: { size: 4, max: 1, get: (d, o) => d.getFloat32(o, true) },
};
const WIDTH: Readonly<Record<string, number>> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };

export function viewBytes(glb: Glb, index: number): Uint8Array {
  const view = glb.json.bufferViews?.[index];
  if (!view) throw new Error(`bufferView ${index} is missing`);
  const packed = view.extensions?.EXT_meshopt_compression;
  const range = packed ?? view;
  const from = range.byteOffset ?? 0;
  if (range.buffer !== 0 || from + range.byteLength > glb.bin.length) throw new Error(`bufferView ${index} lies outside the file`);
  const raw = glb.bin.subarray(from, from + range.byteLength);
  if (!packed) return raw;
  const out = new Uint8Array(packed.count * packed.byteStride);
  MeshoptDecoder.decodeGltfBuffer(out, packed.count, packed.byteStride, raw, packed.mode, packed.filter);
  return out;
}

/** All values of an accessor as numbers, normalised integers as fractions. */
export function readAccessor(glb: Glb, index: number): Float64Array {
  const a = glb.json.accessors?.[index];
  if (!a) throw new Error(`accessor ${index} is missing`);
  if (a.sparse) throw new Error(`accessor ${index} is sparse, which the pipeline does not read`);
  const c = COMPONENTS[a.componentType];
  const width = WIDTH[a.type];
  if (!c || !width) throw new Error(`accessor ${index} has an unknown type`);
  const out = new Float64Array(a.count * width);
  if (a.bufferView === undefined) return out;
  const raw = viewBytes(glb, a.bufferView);
  const stride = glb.json.bufferViews?.[a.bufferView]?.byteStride ?? c.size * width;
  const from = a.byteOffset ?? 0;
  if (a.count > 0 && from + stride * (a.count - 1) + c.size * width > raw.length) throw new Error(`accessor ${index} reads past its bufferView`);
  const data = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  for (let i = 0; i < a.count; i++) {
    for (let k = 0; k < width; k++) {
      const v = c.get(data, from + i * stride + k * c.size);
      out[i * width + k] = a.normalized ? Math.max(-1, v / c.max) : v;
    }
  }
  return out;
}

/** World matrix per node in the rest pose. */
export function worldMatrices(json: Gltf): Matrix4[] {
  const nodes = json.nodes ?? [];
  const child = new Set(nodes.flatMap((n) => n.children ?? []));
  const world: Matrix4[] = [];
  const visit = (i: number, parent: Matrix4 | null): void => {
    const n = nodes[i];
    if (!n || world[i]) throw new Error('the node hierarchy is not a tree');
    const m = n.matrix
      ? new Matrix4().fromArray(n.matrix)
      : new Matrix4().compose(new Vector3().fromArray(n.translation ?? [0, 0, 0]), new Quaternion().fromArray(n.rotation ?? [0, 0, 0, 1]), new Vector3().fromArray(n.scale ?? [1, 1, 1]));
    world[i] = parent ? m.premultiply(parent) : m;
    for (const c of n.children ?? []) visit(c, world[i]);
  };
  nodes.forEach((_, i) => { if (!child.has(i)) visit(i, null); });
  if (Object.keys(world).length !== nodes.length) throw new Error('the node hierarchy is not a tree');
  return world;
}

export interface Bounds { min: Vector3; max: Vector3 }
/** Box around the visible vertices in the rest pose, skinning included. `only`: restrict to one node and its children. */
export function measureBounds(glb: Glb, only?: number): Bounds | null {
  const { json } = glb;
  const nodes = json.nodes ?? [];
  const world = worldMatrices(json);
  const min = new Vector3(Infinity, Infinity, Infinity);
  const max = new Vector3(-Infinity, -Infinity, -Infinity);
  const p = new Vector3();
  const q = new Vector3();
  const add = (i: number): void => {
    const node = nodes[i] as GltfNode;
    const skin = node.skin === undefined ? undefined : json.skins?.[node.skin];
    for (const prim of node.mesh === undefined ? [] : (json.meshes?.[node.mesh]?.primitives ?? [])) {
      const pos = readAccessor(glb, prim.attributes.POSITION as number);
      const joints = skin && prim.attributes.JOINTS_0 !== undefined ? readAccessor(glb, prim.attributes.JOINTS_0) : null;
      const weights = joints && prim.attributes.WEIGHTS_0 !== undefined ? readAccessor(glb, prim.attributes.WEIGHTS_0) : null;
      const inverse = skin?.inverseBindMatrices === undefined ? null : readAccessor(glb, skin.inverseBindMatrices);
      const bones = weights && skin ? skin.joints.map((j, k) => {
        const m = (world[j] as Matrix4).clone();
        return inverse ? m.multiply(new Matrix4().fromArray(inverse, k * 16)) : m;
      }) : null;
      for (let v = 0; v < pos.length / 3; v++) {
        q.fromArray(pos, v * 3);
        if (bones && joints && weights) {
          p.set(0, 0, 0);
          for (let k = 0; k < 4; k++) {
            const w = weights[v * 4 + k] as number;
            const bone = bones[joints[v * 4 + k] as number];
            if (w > 0 && bone) p.addScaledVector(q.clone().applyMatrix4(bone), w);
          }
        } else p.copy(q).applyMatrix4(world[i] as Matrix4);
        min.min(p);
        max.max(p);
      }
    }
  };
  const visit = (i: number): void => { add(i); nodes[i]?.children?.forEach(visit); };
  if (only === undefined) nodes.forEach((_, i) => add(i));
  else visit(only);
  return min.x <= max.x ? { min, max } : null;
}

export interface GlbInfo {
  nodes: string[];
  clips: { name: string; duration: number }[];
  triangles: number;
  joints: number;
  materials: number;
  /** Longest side of the largest picture, 0 without pictures. */
  texture: number;
}
/** Triangles of a node and everything below it, or of the whole file. */
export function countTriangles(json: Gltf, only?: number): number {
  let n = 0;
  const add = (node: GltfNode): void => {
    for (const p of node.mesh === undefined ? [] : (json.meshes?.[node.mesh]?.primitives ?? [])) {
      n += (json.accessors?.[p.indices ?? (p.attributes.POSITION as number)]?.count ?? 0) / 3;
    }
  };
  const visit = (i: number): void => { const node = json.nodes?.[i]; if (node) { add(node); node.children?.forEach(visit); } };
  if (only === undefined) json.nodes?.forEach(add);
  else visit(only);
  return Math.round(n);
}
export function describeGlb(glb: Glb): GlbInfo {
  const { json } = glb;
  return {
    nodes: (json.nodes ?? []).map((n) => n.name ?? ''),
    clips: (json.animations ?? []).map((a) => ({ name: a.name ?? '', duration: clipDuration(glb, a) })),
    triangles: countTriangles(json),
    joints: Math.max(0, ...(json.skins ?? []).map((s) => s.joints.length)),
    materials: json.materials?.length ?? 0,
    texture: Math.max(0, ...(json.images ?? []).map((im) => {
      const size = im.bufferView === undefined ? null : imageSize(viewBytes(glb, im.bufferView));
      return size ? Math.max(...size) : 0;
    })),
  };
}
export function clipDuration(glb: Glb, a: GltfAnimation): number {
  return Math.max(0, ...a.samplers.map((s) => glb.json.accessors?.[s.input]?.max?.[0] ?? readAccessor(glb, s.input).at(-1) ?? 0));
}

/** Width and height from the header of a PNG, JPEG, WebP or KTX2 picture; null for anything else. */
export function imageSize(bytes: Uint8Array): [number, number] | null {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (b.length < 30) return null;
  if (b.readUInt32BE(0) === 0x89504e47) return [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (b.toString('latin1', 1, 7) === 'KTX 20') return [b.readUInt32LE(20), b.readUInt32LE(24)];
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
    const form = b.toString('latin1', 12, 16);
    if (form === 'VP8X') return [b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1];
    if (form === 'VP8L') { const v = b.readUInt32LE(21); return [(v & 0x3fff) + 1, ((v >> 14) & 0x3fff) + 1]; }
    return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
  }
  if (b.readUInt16BE(0) !== 0xffd8) return null;
  for (let at = 2; at + 9 < b.length;) {
    if (b[at] !== 0xff) return null;
    const marker = b[at + 1] as number;
    // Start-of-frame markers, without the Huffman, arithmetic and reserved ones that share the range.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return [b.readUInt16BE(at + 7), b.readUInt16BE(at + 5)];
    at += 2 + b.readUInt16BE(at + 2);
  }
  return null;
}

/** What the game's GLTFLoader reads without a decoder. A file that requires anything else would fail at load. */
const LOADABLE = new Set([
  'KHR_mesh_quantization', 'KHR_texture_transform', 'EXT_texture_webp', 'EXT_texture_avif',
  'KHR_materials_emissive_strength', 'KHR_materials_unlit', 'KHR_materials_ior', 'KHR_materials_specular',
]);
export function glbProblems(json: Gltf): string[] {
  const out: string[] = [];
  for (const part of [...(json.buffers ?? []), ...(json.images ?? [])]) if (part.uri !== undefined) out.push(`refers to another file or inline data: "${part.uri.slice(0, 60)}"`);
  for (const e of json.extensionsRequired ?? []) if (!LOADABLE.has(e)) out.push(`needs the extension ${e}, which the game does not load`);
  return out;
}

/** Bones the hero view finds by name: it splits running legs from a striking upper body at the spine, and dyes the helmet above the head. */
export const VIEW_BONES = ['hips', 'spine', 'head'] as const;
export const CHARACTER_LIMITS = { height: 0.03, feet: 0.01, forward: 0.98, duration: 1 / 60 } as const;
/** Everything a character file must satisfy; `warnings` are for the artist and never fail a build. */
export function checkCharacter(id: string, glb: Glb, events: unknown): { problems: string[]; warnings: string[] } {
  const problems = [...glbProblems(glb.json), ...validateAnimEvents(events)];
  const warnings: string[] = [];
  if (problems.length > 0) return { problems, warnings };
  const file = events as AnimEventsFile;
  const info = describeGlb(glb);
  if (file.character !== id) problems.push(`anim-events.json is for "${file.character}"`);
  problems.push(...validateCharacter(info.nodes, info.clips.map((c) => c.name), file));
  for (const s of REQUIRED_SOCKETS) if (info.nodes.filter((n) => n === s).length > 1) problems.push(`socket ${s} exists more than once`);
  if ((HERO_ASSET as readonly string[]).includes(id)) for (const b of VIEW_BONES) if (!info.nodes.includes(b)) problems.push(`bone "${b}" is missing, the hero view needs it`);
  for (const c of info.clips) {
    const said = file.clips[c.name]?.duration;
    if (said !== undefined && Math.abs(said - c.duration) > CHARACTER_LIMITS.duration + 1e-6) problems.push(`clip "${c.name}": anim-events says ${said.toFixed(3)} s, the GLB has ${c.duration.toFixed(3)} s`);
  }
  if (!('idle' in file.clips)) problems.push('clip "idle" is missing: every other clip may fall back, idle may not');
  const box = measureBounds(glb);
  if (!box || info.joints === 0) problems.push('has no skinned mesh');
  else {
    const height = box.max.y - Math.max(box.min.y, 0);
    if (Math.abs(box.min.y) > CHARACTER_LIMITS.feet) warnings.push(`feet at ${box.min.y.toFixed(3)} m instead of 0 in the rest pose`);
    if (Math.abs(height / file.height - 1) > CHARACTER_LIMITS.height) warnings.push(`rest pose is ${height.toFixed(2)} m tall, anim-events says ${file.height} m`);
  }
  warnings.push(...overBudget(info, CHARACTER_BUDGET[id]));
  return { problems, warnings };
}
const overBudget = (info: GlbInfo, budget: Budget | undefined): string[] =>
  budget ? (['triangles', 'joints', 'materials', 'texture'] as const).filter((k) => info[k] > budget[k]).map((k) => `${k}: ${info[k]}, budget ${budget[k]}`) : [];

/** A weapon hangs in Socket_RightHand as it is: grip at the origin, blade along +Y, edge towards +X. */
export function checkWeapon(id: string, glb: Glb): { problems: string[]; warnings: string[] } {
  const problems = glbProblems(glb.json);
  const warnings: string[] = [];
  if (!(WEAPON_BASES as readonly string[]).includes(id)) problems.push(`no item of the game uses the weapon "${id}", known are ${WEAPON_BASES.join(', ')}`);
  const box = measureBounds(glb);
  if (!box) return { problems: [...problems, 'has no visible mesh'], warnings };
  const size = box.max.clone().sub(box.min);
  const span = `y ${box.min.y.toFixed(2)} to ${box.max.y.toFixed(2)} m`;
  if (Math.max(size.x, size.y, size.z) > 3) problems.push(`${size.toArray().map((v) => v.toFixed(2)).join(' x ')} m (x, y, z): check the scale`);
  else if (size.y < 0.7 * Math.max(size.x, size.z)) problems.push(`must stand along +Y, it measures ${size.toArray().map((v) => v.toFixed(2)).join(' x ')} m (x, y, z)`);
  // A staff is held in the middle: as much of it hangs below the fist as stands above.
  if (box.min.y > 0.2 || box.max.y < -box.min.y * 0.9) problems.push(`the grip must be at the origin and the blade must point to +Y, it spans ${span}`);
  const world = worldMatrices(glb.json);
  const y = (name: string): number | undefined => world[(glb.json.nodes ?? []).findIndex((n) => n.name === name)]?.elements[13];
  const [from, to] = [y('Socket_Weapon_Base'), y('Socket_Weapon_Tip')];
  if (from === undefined || to === undefined) warnings.push('without Socket_Weapon_Base and Socket_Weapon_Tip the trail is guessed from the bounds');
  else if (!(from >= 0 && to > from && to <= box.max.y + 0.05)) problems.push(`trail from ${from.toFixed(2)} to ${to.toFixed(2)} m does not lie on the blade (${span})`);
  warnings.push(...overBudget(describeGlb(glb), WEAPON_BUDGET));
  return { problems, warnings };
}

// --- manifest -------------------------------------------------------------------------------------------------------

type Kind = Pick<AssetEntry, 'id' | 'kind' | 'source'>;
/** The layout of public/assets. A file that matches no line is unknown and fails the check. */
const LAYOUT: readonly [RegExp, (m: RegExpMatchArray) => Kind][] = [
  [/^characters\/weapon-([a-z0-9_]+)(?:\/weapon-\1)?\.glb$/, (m) => ({ id: `weapon-${m[1]}`, kind: 'weapon', source: 'blender' })],
  [/^characters\/([a-z0-9_-]+)\/\1((?:\.lod[12])?)\.glb$/, (m) => ({ id: `${m[1]}${m[2]}`, kind: 'character', source: 'blender' })],
  [/^characters\/([a-z0-9_-]+)\/anim-events\.json$/, (m) => ({ id: `${m[1]}.anim-events`, kind: 'character', source: 'blender' })],
  [/^env\/([a-z0-9_-]+)\.glb$/, (m) => ({ id: m[1] as string, kind: 'environment', source: 'blender' })],
  [/^env\/ground\/ground\.json$/, () => ({ id: 'ground', kind: 'texture', source: 'blender' })],
  [/^env\/([a-z0-9_/-]+)\.(?:png|jpg|webp|ktx2)$/, (m) => ({ id: m[1] as string, kind: 'texture', source: 'blender' })],
  [/^ui\/([a-z0-9_/-]+)\.(?:png|jpg|webp|svg)$/, (m) => ({ id: m[1] as string, kind: 'icon', source: 'procedural' })],
  [/^audio\/audio-manifest\.json$/, () => ({ id: 'audio-manifest', kind: 'audio', source: 'procedural' })],
  [/^audio\/([a-z0-9_./-]+)\.(?:ogg|mp3|m4a|wav|webm)$/, (m) => ({ id: m[1] as string, kind: 'audio', source: 'procedural' })],
];
export function classify(path: string): Kind | null {
  for (const [pattern, make] of LAYOUT) { const m = path.match(pattern); if (m) return make(m); }
  return null;
}

/** Relative paths with forward slashes, sorted. Hidden files (.DS_Store, .gitkeep) do not count. */
export function listFiles(root: string): string[] {
  if (!existsSync(root)) return [];
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && !e.name.startsWith('.'))
    .map((e) => relative(root, join(e.parentPath, e.name)).split(sep).join('/'))
    .sort();
}

const audioFile = 'audio/audio-manifest.json';
function readCues(root: string): AudioManifest['cues'] {
  const file = join(root, audioFile);
  if (!existsSync(file)) return [];
  const m = readJson(file) as AudioManifest;
  return Array.isArray(m.cues) ? m.cues : [];
}

export function buildManifest(root: string): { manifest: AssetManifest; problems: string[] } {
  const problems: string[] = [];
  const lock = readLock(root);
  const madeBy = new Map<string, AssetEntry['source']>(readCues(root).flatMap((c) => (c.files ?? []).map((f) => [`audio/${f}`, c.source])));
  const assets: AssetEntry[] = [];
  for (const path of listFiles(root)) {
    if (path === 'manifest.json' || path === LOCK_FILE) continue;
    const kind = classify(path);
    if (!kind) { problems.push(`${path}: unknown file, no place for it in the layout`); continue; }
    if (kind.kind === 'audio' && path !== audioFile && !madeBy.has(path)) { problems.push(`${path}: unknown file, no cue plays it`); continue; }
    const bytes = readFileSync(join(root, path));
    const hash = sha256(bytes);
    if (PRIVATE_HASHES.has(hash)) { problems.push(`${path}: this is a private studio model`); continue; }
    const locked = lock.files[path];
    // An imported file edited by hand afterwards is still the studio's work: the record stays, only the hash moves on.
    assets.push({
      id: kind.id, kind: kind.kind, path, bytes: bytes.length, sha256: hash,
      source: locked ? 'aaa-studio' : (madeBy.get(path) ?? kind.source),
      licence: locked?.licence ?? 'project-made',
    });
  }
  const file = join(root, 'manifest.json');
  let generatedAt = new Date().toISOString();
  if (existsSync(file)) {
    const old = readJson(file) as Partial<AssetManifest>;
    if (old.generatedAt && JSON.stringify(old.assets) === JSON.stringify(assets)) generatedAt = old.generatedAt;
  }
  return { manifest: { version: CONTRACT_VERSION, generatedAt, assets }, problems };
}

/** Write to a temporary name first, so that a reader never sees half a file. */
export function writeAtomic(file: string, text: string): void {
  writeFileSync(`${file}.tmp`, text);
  renameSync(`${file}.tmp`, file);
}
export const printJson = (v: unknown): string => `${JSON.stringify(v, null, 2)}\n`;

/** Where a piece is held: on the walking surface, at the tip of a wedge, in the middle (it turns), or in the middle of its base. */
export function kitPivot(id: string): 'top' | 'apex' | 'centre' | 'base' {
  if (id.startsWith('floor_') || id === 'arena_center') return 'top';
  if (id.startsWith('arena_wedge')) return 'apex';
  return id === 'chest_lid' || id === 'bell_standing_bell' ? 'centre' : 'base';
}
/** Pieces that burn: the view puts fire on their `flame_*` empties. */
export const KIT_FLAMES = ['wall_niche_4', 'altar', 'brazier', 'lantern_floor', 'torch_wall', 'candelabra', 'candles_a', 'candles_b', 'chandelier_fallen', 'table'] as const satisfies readonly KitPieceId[];
/** Triangle budget by size: small things come in dozens, large ones a few per screen. */
export function kitTriangles(piece: KitPiece): number {
  const [w, d, h] = piece.size;
  if (h <= 0.2) return Math.max(300, Math.min(6_000, Math.round((w * d) / 4 * 30) * 100));
  const longest = Math.max(w, d, h);
  return longest <= 0.6 ? 800 : longest <= 1.3 ? 2_500 : longest <= 2.7 ? 4_000 : longest <= 6.5 ? 8_000 : 15_000;
}
function subtree(json: Gltf, at: number): GltfNode[] {
  const node = json.nodes?.[at];
  return node ? [node, ...(node.children ?? []).flatMap((c) => subtree(json, c))] : [];
}

/** Every KIT id must be one mesh node of its file; sizes that differ clearly from the contract are warnings. */
export function checkKitFile(file: KitFile, glb: Glb): { problems: string[]; warnings: string[] } {
  const problems = glbProblems(glb.json);
  const warnings: string[] = [];
  const names = (glb.json.nodes ?? []).map((n) => n.name ?? '');
  const world = worldMatrices(glb.json);
  for (const [id, piece] of Object.entries(KIT) as [KitPieceId, KitPiece][]) {
    if (piece.file !== file) continue;
    const at = names.indexOf(id);
    if (at < 0) { problems.push(`kit piece ${id} is missing`); continue; }
    if (names.indexOf(id, at + 1) >= 0) problems.push(`kit piece ${id} exists more than once`);
    const box = measureBounds(glb, at);
    if (!box) { problems.push(`kit piece ${id} has no mesh`); continue; }
    // The node's own position is only its spot in the file; the pivot is what the level places.
    const pivot = new Vector3().setFromMatrixPosition(world[at] as Matrix4);
    const held = kitPivot(id);
    const [w, d, h] = piece.size;
    const [base, top] = [box.min.y - pivot.y, box.max.y - pivot.y];
    // What a piece has below the ground is not part of its height, and a wedge may leave out the tip that the centre covers.
    const size = [box.max.x - box.min.x, held === 'apex' ? box.max.z - pivot.z : box.max.z - box.min.z, held === 'base' ? top : top - base];
    if (size.some((v, k) => Math.abs(v - (piece.size[k] as number)) > Math.max(0.05, 0.12 * (piece.size[k] as number)))) {
      warnings.push(`${id} is ${size.map((v) => v.toFixed(2)).join(' x ')} m, the kit says ${piece.size.join(' x ')} (width x depth x height)`);
    }
    if (held === 'top' ? Math.abs(top) > 0.05 : held === 'base' && base > 0.05 + 0.05 * h) warnings.push(`${id}: the pivot must lie on the ${held === 'top' ? 'walking surface' : 'ground'}, the piece spans y ${base.toFixed(2)} to ${top.toFixed(2)} m around it`);
    if (held !== 'apex' && Math.max(Math.abs((box.min.x + box.max.x) / 2 - pivot.x) / Math.max(w, 1), Math.abs((box.min.z + box.max.z) / 2 - pivot.z) / Math.max(d, 1)) > 0.25) warnings.push(`${id}: the pivot is far from the middle of the piece`);
    if ((KIT_FLAMES as readonly string[]).includes(id) && !subtree(glb.json, at).some((n) => n.name?.startsWith('flame_'))) warnings.push(`${id}: no flame_* empty, so it will not burn`);
    const triangles = countTriangles(glb.json, at);
    if (triangles > kitTriangles(piece)) warnings.push(`${id}: ${triangles} triangles, budget ${kitTriangles(piece)}`);
  }
  return { problems, warnings };
}

const weaponOf = (path: string): string | undefined => { const k = classify(path); return k?.kind === 'weapon' ? k.id.slice('weapon-'.length) : undefined; };

/** Everything the runtime relies on. */
export function checkAssets(root: string): { problems: string[]; warnings: string[] } {
  const problems: string[] = [];
  const warnings: string[] = [];
  const here = new Set(listFiles(root));
  const wanted = ['manifest.json', 'env/arch.glb', 'env/props.glb', audioFile, ...CHARACTERS.flatMap((c) => [`characters/${c}/${c}.glb`, `characters/${c}/anim-events.json`])];
  for (const f of wanted) if (!here.has(f)) problems.push(`${f}: missing`);
  for (const id of WEAPON_BASES) if (![...here].some((f) => weaponOf(f) === id)) warnings.push(`characters/weapon-${id}: missing, the game draws its stand-in`);

  if (here.has(audioFile)) {
    try {
      const v = readJson(join(root, audioFile));
      problems.push(...validateAudioManifest(v).map((p) => `${audioFile}: ${p}`));
      for (const c of readCues(root)) for (const f of c.files ?? []) if (!here.has(`audio/${f}`)) problems.push(`${audioFile}: cue ${c.id} names ${f}, which does not exist`);
    } catch (e) { problems.push(`${audioFile}: ${reason(e)}`); }
  }

  for (const path of here) {
    const id = weaponOf(path);
    if (id === undefined) continue;
    try {
      const r = checkWeapon(id, readGlb(readFileSync(join(root, path))));
      problems.push(...r.problems.map((p) => `${path}: ${p}`));
      warnings.push(...r.warnings.map((p) => `${path}: ${p}`));
    } catch (e) { problems.push(`${path}: ${reason(e)}`); }
  }
  for (const id of new Set([...here].map((f) => f.match(/^characters\/(?!weapon-)([^/]+)\//)?.[1]).filter((v) => v !== undefined))) {
    const base = `characters/${id}`;
    if (!here.has(`${base}/${id}.glb`) || !here.has(`${base}/anim-events.json`)) {
      if (!CHARACTERS.includes(id)) problems.push(`${base}: needs ${id}.glb and anim-events.json`);
      continue;
    }
    try {
      const r = checkCharacter(id, readGlb(readFileSync(join(root, `${base}/${id}.glb`))), readJson(join(root, `${base}/anim-events.json`)));
      problems.push(...r.problems.map((p) => `${base}: ${p}`));
      warnings.push(...r.warnings.map((p) => `${base}: ${p}`));
    } catch (e) { problems.push(`${base}: ${reason(e)}`); }
  }
  for (const file of ['arch', 'props'] satisfies KitFile[]) {
    const path = `env/${file}.glb`;
    if (!here.has(path)) continue;
    try {
      const r = checkKitFile(file, readGlb(readFileSync(join(root, path))));
      problems.push(...r.problems.map((p) => `${path}: ${p}`));
      warnings.push(...r.warnings.map((p) => `${path}: ${p}`));
    } catch (e) { problems.push(`${path}: ${reason(e)}`); }
  }

  if (here.has('manifest.json')) {
    try {
      const v = readJson(join(root, 'manifest.json'));
      const bad = validateAssetManifest(v);
      problems.push(...bad.map((p) => `manifest.json: ${p}`));
      const now = buildManifest(root);
      problems.push(...now.problems);
      if (bad.length === 0) {
        const old = new Map((v as AssetManifest).assets.map((a) => [a.path, a]));
        for (const a of now.manifest.assets) {
          const o = old.get(a.path);
          old.delete(a.path);
          if (!o) problems.push(`${a.path}: not in manifest.json`);
          else if (o.sha256 !== a.sha256 || o.bytes !== a.bytes) problems.push(`${a.path}: content differs from manifest.json`);
          else if (JSON.stringify(o) !== JSON.stringify(a)) problems.push(`${a.path}: id, kind, source or licence differ from manifest.json`);
        }
        for (const path of old.keys()) if (!here.has(path)) problems.push(`${path}: in manifest.json, but not on disk`);
      }
    } catch (e) { problems.push(`manifest.json: ${reason(e)}`); }
  }
  return { problems, warnings };
}

export const isMain = (url: string): boolean => process.argv[1] !== undefined && url === pathToFileURL(resolve(process.argv[1])).href;

if (isMain(import.meta.url)) {
  await MeshoptDecoder.ready;
  const args = process.argv.slice(2);
  if (args.some((a) => a !== '--check')) {
    console.error('usage: pnpm exec tsx scripts/asset-manifest.ts [--check]');
    process.exit(2);
  }
  const check = args.includes('--check');
  let problems: string[];
  if (check) {
    const r = checkAssets(ASSETS_DIR);
    for (const w of r.warnings) console.log(`  warn  ${w}`);
    problems = r.problems;
  } else {
    const r = buildManifest(ASSETS_DIR);
    problems = r.problems;
    writeAtomic(join(ASSETS_DIR, 'manifest.json'), printJson(r.manifest));
    const total = r.manifest.assets.reduce((n, a) => n + a.bytes, 0);
    console.log(`manifest.json: ${r.manifest.assets.length} files, ${(total / 1e6).toFixed(1)} MB`);
  }
  for (const p of problems) console.log(`  FAIL  ${p}`);
  if (check) console.log(problems.length > 0 ? `${problems.length} problems` : 'assets are complete');
  process.exit(problems.length > 0 ? 1 : 0);
}
