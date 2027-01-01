/**
 * Brings files from aaa-studio (or from Blender) into public/assets, or says why it will not.
 *   pnpm exec tsx scripts/sync-from-studio.ts --from <dir> [--map sheet.json] [--only id] [--dry-run] [--force]
 * <dir> is a studio release folder (tt-bundle/1), a finished character with its LOD folder, or a plain export folder.
 * The import sheet names the assets and their licence; it is <dir>/import.json unless --map gives another file.
 * The source is only read. One refusal means nothing is written. docs/studio-contract.md has the formats and rules.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import {
  CONTRACT_VERSION, REQUIRED_SOCKETS, validateAnimEvents,
  type AnimEvent, type AnimEventsFile, type AssetEntry, type ClipEvents, type SocketName,
} from '@/contracts/asset-manifest.schema';
import { validateAudioManifest, type AudioCue, type AudioManifest } from '@/contracts/audio-manifest';
import { CUES } from '@/game/audio/cues';
import { ANIM_NAMES, LOOPING } from '@/game/core/ids';
import {
  ASSETS_DIR, buildManifest, CHARACTER_LIMITS, checkCharacter, checkKitFile, checkWeapon, classify, clipDuration, describeGlb, glbProblems, isMain, LOCK_FILE, measureBounds, PRIVATE_HASHES,
  printJson, readAccessor, readGlb, readLock, sha256, VIEW_BONES, viewBytes, worldMatrices, writeAtomic, type Glb, type Gltf, type GltfAnimation, type GltfNode, type GltfView, type LockEntry, type StudioLock,
} from './asset-manifest';

// --- licence --------------------------------------------------------------------------------------------------------

export interface LicenceRecord {
  /** project-made | third-party. Anything else is refused. */
  licence: string;
  /** Who made it, with what, from where. */
  origin: string;
  /** Third-party files: the name of the licence, e.g. CC0-1.0. */
  terms?: string;
  /** The line the licence wants to see in the credits. */
  credit?: string;
  /** Day on which the owner allowed the use in this game. Releases carry the studio's own two approvals instead. */
  approvedOn?: string;
}
/**
 * Terms that let a closed game pass the files on and change them. A list of good names, not of bad ones: AGPLv3, GPL3
 * and CC BY-NC4 show that those have too many spellings. SPDX names, compared without case and punctuation.
 */
const FREE_TERMS = /^(cc0|pddl|unlicense)(10)?$/;
const CREDIT_TERMS = /^(ccby(10|20|25|30|40)?|mit|bsd[23]clause|apache20|ofl1[01])$/;
const termsKey = (terms: string): string => terms.toLowerCase().replace(/\b(the|licen[cs]e)\b|[\s.-]/g, '');

export function licenceProblems(record: LicenceRecord | undefined, approvedRelease: boolean): string[] {
  if (!record) return ['no licence record: say in the import sheet who made it and under which terms'];
  const out: string[] = [];
  if (record.licence !== 'project-made' && record.licence !== 'third-party') return [`rights are "${record.licence || 'unrecorded'}": only project-made and third-party files may enter the game`];
  if (!record.origin?.trim()) out.push('the licence record names no origin');
  if (record.licence === 'project-made' && !approvedRelease && !/^\d{4}-\d{2}-\d{2}$/.test(record.approvedOn ?? '')) out.push('project-made, but the owner\'s approval is not recorded (approvedOn: YYYY-MM-DD)');
  if (record.licence === 'third-party') {
    const terms = record.terms?.trim() ?? '';
    const key = termsKey(terms);
    const credit = CREDIT_TERMS.test(key);
    if (!terms) out.push('third-party without terms');
    else if (!credit && !FREE_TERMS.test(key)) out.push(`the terms "${terms}" do not allow use in this game, or are not known to: accepted are CC0-1.0, PDDL-1.0, Unlicense, CC-BY-4.0, MIT, BSD-2-Clause, BSD-3-Clause, Apache-2.0 and OFL-1.1`);
    else if (credit && !record.credit?.trim()) out.push(`the terms "${terms}" ask for a credit line`);
  }
  return out;
}
/** What a VRM says of itself. The file wins over any record: its maker can finish it again with other terms. */
export function vrmProblems(json: Gltf): string[] {
  if (json.extensions?.VRM) return ['VRM 0.x faces -Z and has other terms: finish it as VRM 1.0'];
  const meta = (json.extensions?.VRMC_vrm as { meta?: Record<string, unknown> } | undefined)?.meta;
  if (!meta) return [];
  const out: string[] = [];
  if (meta.allowRedistribution !== true) out.push('the VRM itself forbids redistribution (meta.allowRedistribution)');
  if (meta.modification === 'prohibited' || meta.modification === undefined) out.push('the VRM itself forbids changes (meta.modification), and the import adds sockets');
  if (meta.commercialUsage === 'personalNonProfit' || meta.commercialUsage === undefined) out.push('the VRM itself allows only personal, non-profit use (meta.commercialUsage)');
  return out;
}

// --- import sheet ---------------------------------------------------------------------------------------------------

type Vec3 = [number, number, number];
export interface SheetAsset {
  /** Character folder, weapon base or picture id in this game; any name for a set of sounds. */
  id: string;
  kind: AssetEntry['kind'];
  /** Main file, relative to the source folder. Audio: the JSON export of the slot rows. */
  file: string;
  licence?: LicenceRecord;
  /** Environment, texture, icon: path under public/assets. */
  target?: string;
  /** Characters: metres from the ground to the top of the rest pose. */
  height?: number;
  /** Characters: lod1 and lod2 files with the same skeleton. */
  lods?: string[];
  /** Characters: GLB with the clips when `file` has none (the LOD tool removes them). Same bone names and rest pose. */
  clipFile?: string;
  /** Studio clip name -> ours, or null to leave the clip out. Added to CLIP_NAMES. */
  clips?: Record<string, string | null>;
  /** JSON with the studio's clip data or a finished anim-events.json. Without it the extras of the GLB clips are read. */
  events?: string;
  /** Studio cue kind -> event. Kinds without a line are left out and reported. */
  cues?: Record<string, { type: 'vfx_spawn' | 'sfx_cue'; id: string; socket?: SocketName }>;
  /** Bone and shift in metres (model space, rest pose) for a socket the automatic place does not suit. */
  sockets?: Partial<Record<SocketName, { bone?: string; offset?: Vec3 }>>;
  /** Audio: studio slot -> cue id of this game. Added to SLOT_CUES. */
  slots?: Record<string, string | null>;
}
export interface ImportSheet {
  schema: 'mourngate-import/1';
  /** Used by every asset without a record of its own. */
  licence?: LicenceRecord;
  assets: SheetAsset[];
}
const ID = /^[a-z0-9][a-z0-9_-]{0,47}$/;
const KINDS: readonly string[] = ['character', 'environment', 'texture', 'audio', 'icon', 'weapon'] satisfies AssetEntry['kind'][];

export function validateSheet(v: unknown): string[] {
  const s = v as Partial<ImportSheet> | null;
  if (typeof s !== 'object' || s === null) return ['import sheet: not an object'];
  if (s.schema !== 'mourngate-import/1') return [`import sheet: schema is "${String(s.schema)}", expected "mourngate-import/1"`];
  if (!Array.isArray(s.assets) || s.assets.length === 0) return ['import sheet: names no assets'];
  const out: string[] = [];
  const seen = new Set<string>();
  s.assets.forEach((a: Partial<SheetAsset> | null, i) => {
    const at = `import sheet: assets[${i}]`;
    if (!a || typeof a.id !== 'string' || !ID.test(a.id)) return void out.push(`${at}.id: must match ${ID.source}`);
    if (seen.has(a.id)) out.push(`${at}: "${a.id}" is there twice`);
    seen.add(a.id);
    if (!KINDS.includes(a.kind ?? '')) out.push(`${at}.kind: must be one of ${KINDS.join(', ')}`);
    if (typeof a.file !== 'string') out.push(`${at}.file: missing`);
    if (a.kind === 'character' && !((a.height ?? 0) > 0)) out.push(`${at}.height: metres, needed to check the scale`);
    if (['environment', 'texture', 'icon'].includes(a.kind ?? '') && (typeof a.target !== 'string' || classify(a.target)?.kind !== a.kind)) out.push(`${at}.target: must be the path of a file of kind ${a.kind} under public/assets`);
    for (const name of Object.values(a.clips ?? {})) if (name !== null && !(ANIM_NAMES as readonly string[]).includes(name)) out.push(`${at}.clips: this game has no clip "${name}"`);
  });
  return out;
}

// --- source folder --------------------------------------------------------------------------------------------------

export interface Source {
  label: string;
  studioCommit?: string;
  /** Files came out of a published release whose hashes were checked. */
  approved: boolean;
  problems: string[];
  notes: string[];
  has(name: string): boolean;
  read(name: string): Buffer;
}
const FLAT = /^[a-z0-9_-]+\.[a-z0-9]+$/;

/** Resolves a name inside one of the folders. Throws on anything that leaves them, links included. */
export function insideOf(roots: readonly string[], name: string): string | null {
  if (typeof name !== 'string' || name === '' || isAbsolute(name) || /[\\\0]/.test(name) || name.split('/').some((p) => p === '..')) throw new Error(`"${name}" leaves the source folder`);
  for (const root of roots) {
    const file = join(root, name);
    if (!existsSync(file)) continue;
    const real = relative(realpathSync(root), realpathSync(file));
    if (real.startsWith('..') || isAbsolute(real)) throw new Error(`"${name}" is a link out of the source folder`);
    return file;
  }
  return null;
}
type Expected = { sha256?: string; bytes?: number };

function sourceOf(label: string, roots: string[], expected: Map<string, Expected>, rest: Partial<Source>): Source {
  return {
    label, approved: false, problems: [], notes: [], ...rest,
    has: (name) => insideOf(roots, name) !== null,
    read: (name) => {
      const file = insideOf(roots, name);
      if (!file) throw new Error(`${name}: not in the source folder`);
      const bytes = readFileSync(file);
      const want = expected.get(name);
      if (want?.bytes !== undefined && want.bytes !== bytes.length) throw new Error(`${name}: ${bytes.length} bytes, recorded ${want.bytes}`);
      const hash = sha256(bytes);
      if (want?.sha256 !== undefined && want.sha256 !== hash) throw new Error(`${name}: content does not match its recorded hash`);
      if (PRIVATE_HASHES.has(hash)) throw new Error(`${name}: this is a private studio model`);
      return bytes;
    },
  };
}
const parse = (file: string): unknown => JSON.parse(readFileSync(file, 'utf8'));

interface ReleaseManifest {
  schema: string; projectId: string; bundleId: string; version: number; studioCommit?: string; sdkRange?: string; approvals?: number[];
  files: { path: string; bytes: number; sha256: string; scope: string }[];
}
function openRelease(dir: string): Source {
  const raw = readFileSync(join(dir, 'manifest.json'));
  const m = JSON.parse(raw.toString()) as ReleaseManifest;
  const problems: string[] = [];
  const notes: string[] = [];
  const expected = new Map<string, Expected>();
  if (m.sdkRange !== '1.x') problems.push(`release: sdkRange is "${String(m.sdkRange)}", this importer reads 1.x`);
  if (!Array.isArray(m.files) || m.files.length === 0) problems.push('release: the manifest lists no files');
  else {
    for (const f of m.files) {
      if (!FLAT.test(f.path) || f.path === 'manifest.json') { problems.push(`release: "${f.path}" is not a plain file name`); continue; }
      if (expected.has(f.path)) problems.push(`release: ${f.path} is listed twice`);
      expected.set(f.path, { sha256: f.sha256, bytes: f.bytes });
      if (f.scope !== 'redistributable') problems.push(`release: ${f.path} is "${f.scope}", only redistributable files may leave the studio`);
      const file = join(dir, f.path);
      if (!existsSync(file)) { problems.push(`release: ${f.path} is missing`); continue; }
      const bytes = readFileSync(file);
      if (bytes.length !== f.bytes) problems.push(`release: ${f.path} has ${bytes.length} bytes, the manifest says ${f.bytes}`);
      else if (sha256(bytes) !== f.sha256) problems.push(`release: ${f.path} does not match its hash`);
    }
    for (const e of readdirSync(dir)) if (e !== 'manifest.json' && !expected.has(e)) problems.push(`release: ${e} is not in the manifest`);
  }
  // <project>/published.json beside releases/<name>/<version>/ anchors the manifest itself.
  const index = resolve(dir, '../../../published.json');
  if (existsSync(index)) {
    const row = (parse(index) as { releases?: { name: string; version: number; hash: string }[] }).releases?.find((r) => r.name === m.bundleId && r.version === m.version);
    if (!row) problems.push(`release: ${m.bundleId} ${m.version} is not in published.json, it was taken back or never published`);
    else if (row.hash !== sha256(raw)) problems.push('release: manifest.json does not match published.json');
  } else notes.push('no published.json above the folder: the files match the manifest, but nothing vouches for the manifest');
  const approved = (m.approvals?.length ?? 0) >= 2 && problems.length === 0;
  if ((m.approvals?.length ?? 0) < 2) problems.push('release: the studio\'s two approvals are not recorded');
  return sourceOf(`release ${m.bundleId}@${m.version}`, [dir], expected, { approved, problems, notes, ...(m.studioCommit ? { studioCommit: m.studioCommit } : {}) });
}

interface LodReport { version: number; source: string; levels: { file: string; bytes: number }[]; passed: boolean }
/** The LOD folder of a character: `dir` itself, or work/lod/<sha256 of the VRM>/ below it. */
function openCharacter(dir: string): Source | null {
  const parent = join(dir, 'work', 'lod');
  const models = readdirSync(dir).filter((f) => f.endsWith('.vrm'));
  const vrm = models.length === 1 ? sha256(readFileSync(join(dir, models[0] as string))) : null;
  let folders = existsSync(join(dir, 'report.json')) ? [dir] : [];
  if (folders.length === 0 && existsSync(parent)) folders = readdirSync(parent).map((d) => join(parent, d)).filter((d) => existsSync(join(d, 'report.json')));
  if (folders.length === 0) return null;
  const problems: string[] = [];
  if (vrm) folders = folders.filter((d) => (parse(join(d, 'report.json')) as LodReport).source === vrm);
  if (folders.length !== 1) problems.push(folders.length === 0 ? 'character: no LOD folder was made from this VRM' : 'character: several LOD folders, name one of them with --from');
  const lod = folders[0];
  if (!lod) return sourceOf(`character ${basename(dir)}`, [dir], new Map(), { problems });
  const report = parse(join(lod, 'report.json')) as LodReport;
  if (report.passed !== true) problems.push('character: the studio\'s LOD report did not pass');
  if (/^[0-9a-f]{64}$/.test(basename(lod)) && basename(lod) !== report.source) problems.push('character: the LOD report belongs to another VRM');
  const notes = vrm ? [] : ['no VRM beside the LOD files: their sizes match the report, their content is not vouched for'];
  return sourceOf(`character ${basename(dir)}`, [...new Set([dir, lod])], new Map(report.levels.map((l) => [l.file, { bytes: l.bytes }])), { problems, notes });
}

export function openSource(from: string): Source {
  const dir = resolve(from);
  if (!existsSync(dir)) throw new Error(`${from} does not exist`);
  if (existsSync(join(dir, 'manifest.json')) && (parse(join(dir, 'manifest.json')) as { schema?: string }).schema === 'tt-bundle/1') return openRelease(dir);
  if (existsSync(join(dir, 'published.json'))) throw new Error(`${from} is a whole project: name one release, releases/<name>/<version>`);
  const character = openCharacter(dir);
  if (character) return character;
  const expected = new Map<string, Expected>();
  if (existsSync(join(dir, 'assets.json'))) {
    for (const a of (parse(join(dir, 'assets.json')) as { assets: { source: string; bytes: number; sha256: string }[] }).assets) expected.set(a.source, a);
  }
  return sourceOf(`folder ${basename(dir)}`, [dir], expected, { notes: expected.size > 0 ? [] : ['no assets.json: content hashes are recorded now, there is nothing to compare them with'] });
}

// --- GLB edits ------------------------------------------------------------------------------------------------------

const pad = (b: Uint8Array, fill: number, to = 4): Buffer => Buffer.concat([b, Buffer.alloc((to - (b.length % to)) % to, fill)]);
export function writeGlb(glb: Glb): Buffer {
  const bin = pad(glb.bin, 0);
  if (bin.length > 0) glb.json.buffers = [{ ...glb.json.buffers?.[0], byteLength: bin.length }, ...(glb.json.buffers?.slice(1) ?? [])];
  const json = pad(Buffer.from(JSON.stringify(glb.json)), 0x20);
  const head = Buffer.alloc(20);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(20 + json.length + (bin.length > 0 ? 8 + bin.length : 0), 8);
  head.writeUInt32LE(json.length, 12);
  head.writeUInt32LE(0x4e4f534a, 16);
  if (bin.length === 0) return Buffer.concat([head, json]);
  const mid = Buffer.alloc(8);
  mid.writeUInt32LE(bin.length, 0);
  mid.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([head, json, mid, bin]);
}

/** The studio packs its LODs with meshopt, the game loads GLBs without a decoder. Returns whether anything was packed. */
export function unpack(glb: Glb): boolean {
  const { json } = glb;
  const packed = (v: GltfView): boolean => v.extensions?.EXT_meshopt_compression !== undefined;
  if (!json.bufferViews?.some(packed)) return false;
  const chunks: Buffer[] = [];
  let size = 0;
  json.bufferViews = json.bufferViews.map((v, i) => {
    const data = pad(viewBytes(glb, i), 0, 8);
    const at = size;
    chunks.push(data);
    size += data.length;
    const { extensions, ...rest } = v;
    const { EXT_meshopt_compression: old, ...others } = extensions ?? {};
    return { ...rest, buffer: 0, byteOffset: at, byteLength: old ? old.count * old.byteStride : v.byteLength, ...(Object.keys(others).length > 0 ? { extensions: others } : {}) };
  });
  // Further buffers were only the room for the unpacked data.
  json.buffers = [{ byteLength: size }];
  for (const key of ['extensionsUsed', 'extensionsRequired'] as const) {
    const left = json[key]?.filter((e) => e !== 'EXT_meshopt_compression') ?? [];
    if (left.length > 0) json[key] = left;
    else delete json[key];
  }
  glb.bin = Buffer.concat(chunks);
  return true;
}

/** Names that rigs of other tools give the bones the sockets hang on, lower case and without punctuation. */
const BONE_NAMES = {
  rightHand: ['righthand', 'handr', 'rhand', 'jbiprhand'],
  leftHand: ['lefthand', 'handl', 'lhand', 'jbiplhand'],
  chest: ['upperchest', 'chest', 'spine2', 'spine03', 'jbipcupperchest', 'jbipcchest'],
  head: ['head', 'jbipchead'],
  hips: ['hips', 'pelvis', 'jbipchips'],
  spine: ['spine', 'spine1', 'spine01', 'jbipcspine'],
  rightUpperArm: ['rightupperarm', 'upperarmr', 'rightarm', 'jbiprupperarm'],
  leftUpperArm: ['leftupperarm', 'upperarml', 'leftarm', 'jbiplupperarm'],
} as const;
type Bone = keyof typeof BONE_NAMES;
const plain = (name = ''): string => name.replace(/^mixamorig\d*:?/i, '').toLowerCase().replace(/[^a-z0-9]/g, '');

export function findBone(json: Gltf, bone: Bone): number {
  const human = (json.extensions?.VRMC_vrm as { humanoid?: { humanBones?: Record<string, { node: number }> } } | undefined)?.humanoid?.humanBones;
  if (human) return (bone === 'chest' ? (human.upperChest ?? human.chest ?? human.spine) : human[bone])?.node ?? -1;
  for (const name of BONE_NAMES[bone]) {
    const at = json.nodes?.findIndex((n) => plain(n.name) === name) ?? -1;
    if (at >= 0) return at;
  }
  return -1;
}
/** Gives the bones the views look up our names. */
export function renameBones(json: Gltf): string[] {
  const out: string[] = [];
  for (const bone of VIEW_BONES) {
    const node = json.nodes?.[findBone(json, bone)];
    if (!node || node.name === bone) continue;
    for (const other of json.nodes ?? []) if (other.name === bone) other.name = `${bone}_other`;
    out.push(`${node.name ?? 'a nameless bone'} is now ${bone}`);
    node.name = bone;
  }
  return out;
}
const parentsOf = (nodes: readonly GltfNode[]): Map<number, number> => new Map(nodes.flatMap((n, i) => (n.children ?? []).map((c) => [c, i] as const)));
const origin = (m: Matrix4): Vector3 => new Vector3().setFromMatrixPosition(m);

/**
 * Adds the sockets that are missing as empty nodes. Bone axes differ between tools, so the axes come from the rest pose:
 * hands +Y = blade, forward out of the fist, +X = cutting edge, along the fingers; the others stay parallel to the world.
 * Needs a character that faces +Z.
 */
export function addSockets(glb: Glb, height: number, over: SheetAsset['sockets'] = {}): { added: string[]; problems: string[] } {
  const { json } = glb;
  const nodes = (json.nodes ??= []);
  const parents = parentsOf(nodes);
  const world = worldMatrices(json);
  const added: string[] = [];
  const problems: string[] = [];
  const top = (i: number): number => { let at = i; for (let p = parents.get(at); p !== undefined; p = parents.get(at)) at = p; return at; };
  const forward = new Vector3(0, 0, 1);

  for (const name of REQUIRED_SOCKETS) {
    if (nodes.some((n) => n.name === name)) continue;
    const role: Bone = name === 'Socket_RightHand' ? 'rightHand' : name === 'Socket_LeftHand' ? 'leftHand' : name === 'Socket_Head' ? 'head' : name === 'Socket_Chest' ? 'chest' : 'hips';
    const wanted = over[name]?.bone;
    const bone = wanted === undefined ? findBone(json, role) : nodes.findIndex((n) => n.name === wanted);
    if (bone < 0) { problems.push(`${name}: no ${wanted ?? role} bone to hang it on, name one in the sheet (sockets.${name}.bone)`); continue; }
    let parent = bone;
    const at = origin(world[bone] as Matrix4);
    const axes = new Matrix4();
    if (name === 'Socket_Ground') {
      parent = top(bone);
      // The root bone may itself be the hips, which move: then the socket goes beside it.
      if (parent === bone) parent = -1;
      at.set(0, 0, 0);
    } else if (name === 'Socket_Head') at.y = height;
    else if (name === 'Socket_Chest') at.lerp(origin(world[findBone(json, 'head')] ?? (world[bone] as Matrix4)), 0.35);
    else {
      const elbow = parents.get(bone);
      const fingers = elbow === undefined ? new Vector3() : at.clone().sub(origin(world[elbow] as Matrix4));
      const palm = forward.clone().cross(fingers).normalize().multiplyScalar(name === 'Socket_RightHand' ? 1 : -1);
      const edge = fingers.addScaledVector(forward, -fingers.dot(forward)).normalize();
      if (edge.lengthSq() < 0.5) { problems.push(`${name}: the arm points forward in the rest pose, so the grip direction is unclear`); continue; }
      axes.makeBasis(edge, forward, edge.clone().cross(forward));
      at.addScaledVector(edge, 0.05 * height).addScaledVector(palm, 0.01 * height);
    }
    at.add(new Vector3().fromArray(over[name]?.offset ?? [0, 0, 0]));
    const local = axes.setPosition(at).premultiply((parent < 0 ? new Matrix4() : (world[parent] as Matrix4)).clone().invert());
    const [t, r, s] = [new Vector3(), new Quaternion(), new Vector3()];
    local.decompose(t, r, s);
    const node: GltfNode = { name, translation: t.toArray().map(tidy), rotation: r.normalize().toArray().map(tidy) };
    if (Math.max(Math.abs(s.x - 1), Math.abs(s.y - 1), Math.abs(s.z - 1)) > 0.01) { problems.push(`${name}: its bone is scaled by ${(1 / s.x).toFixed(3)}, apply the scale before the export`); continue; }
    const index = nodes.push(node) - 1;
    if (parent >= 0) { const p = nodes[parent] as GltfNode; p.children = [...(p.children ?? []), index]; }
    else { const scene = json.scenes?.[json.scene ?? 0]; if (scene) scene.nodes = [...(scene.nodes ?? []), index]; }
    added.push(`${name} on ${parent < 0 ? 'the scene' : (nodes[parent]?.name ?? `node ${parent}`)}`);
  }
  return { added, problems };
}
const tidy = (v: number): number => Math.round(v * 1e6) / 1e6 + 0;

/** Copies the clips of another GLB with the same bones, as plain floats. */
export function mergeClips(glb: Glb, other: Glb): string[] {
  const { json } = glb;
  const problems = new Set<string>();
  const chunks: Buffer[] = [pad(glb.bin, 0)];
  let size = chunks[0]?.length ?? 0;
  const moved = new Map<number, number>();
  const accessors = (json.accessors ??= []);
  const views = (json.bufferViews ??= []);
  const copy = (index: number): number => {
    const known = moved.get(index);
    if (known !== undefined) return known;
    const from = other.json.accessors?.[index];
    const values = Float32Array.from(readAccessor(other, index));
    const bytes = Buffer.from(values.buffer);
    views.push({ buffer: 0, byteOffset: size, byteLength: bytes.length });
    chunks.push(bytes);
    size += bytes.length;
    const at = accessors.push({ bufferView: views.length - 1, componentType: 5126, count: from?.count ?? 0, type: from?.type ?? 'SCALAR', ...(from?.type === 'SCALAR' ? { min: [Math.min(...values)], max: [Math.max(...values)] } : {}) }) - 1;
    moved.set(index, at);
    return at;
  };
  for (const a of other.json.animations ?? []) {
    const channels: GltfAnimation['channels'] = [];
    for (const c of a.channels) {
      const name = c.target.node === undefined ? undefined : other.json.nodes?.[c.target.node]?.name;
      const node = json.nodes?.findIndex((n) => n.name !== undefined && n.name === name) ?? -1;
      if (node < 0) problems.add(`the clip file moves "${name}", which the character does not have`);
      else channels.push({ sampler: c.sampler, target: { ...c.target, node } });
    }
    const samplers = a.samplers.map((s) => ({ ...s, input: copy(s.input), output: copy(s.output) }));
    (json.animations ??= []).push({ ...(a.name === undefined ? {} : { name: a.name }), channels, samplers, ...(a.extras ? { extras: a.extras } : {}) });
  }
  glb.bin = Buffer.concat(chunks);
  return [...problems];
}

/** Removes clips together with their key data. Indices stay valid: emptied entries remain as four shared bytes. */
export function dropClips(glb: Glb, keep: (a: GltfAnimation) => boolean): void {
  const { json } = glb;
  const all = json.animations ?? [];
  const kept = all.filter(keep);
  if (kept.length === all.length) return;
  const used = (list: readonly GltfAnimation[]): Set<number> => new Set(list.flatMap((a) => a.samplers.flatMap((s) => [s.input, s.output])));
  const live = used(kept);
  const dead = [...used(all)].filter((i) => !live.has(i));
  const deadViews = new Set(dead.flatMap((i) => json.accessors?.[i]?.bufferView ?? []));
  json.accessors?.forEach((a, i) => { if (!dead.includes(i) && a.bufferView !== undefined) deadViews.delete(a.bufferView); });
  for (const im of json.images ?? []) if (im.bufferView !== undefined) deadViews.delete(im.bufferView);
  for (const i of dead) if (json.accessors) json.accessors[i] = { componentType: 5126, count: 1, type: 'SCALAR' };
  if (kept.length > 0) json.animations = kept;
  else delete json.animations;

  const chunks: Buffer[] = [Buffer.alloc(8)];
  let size = 8;
  json.bufferViews = json.bufferViews?.map((v, i) => {
    if (deadViews.has(i)) return { buffer: 0, byteOffset: 0, byteLength: 4 };
    const packed = v.extensions?.EXT_meshopt_compression;
    const range = packed ?? v;
    const from = range.byteOffset ?? 0;
    const data = pad(glb.bin.subarray(from, from + range.byteLength), 0, 8);
    const byteOffset = size;
    chunks.push(data);
    size += data.length;
    return packed ? { ...v, extensions: { ...v.extensions, EXT_meshopt_compression: { ...packed, byteOffset } } } : { ...v, byteOffset };
  });
  glb.bin = Buffer.concat(chunks);
}

/**
 * The sim moves characters, so clips must stay on the spot. Takes the horizontal travel out of the nodes above the hips
 * (all of it) and out of the hips (the even part, so that sway stays). Returns metres along +Z per clip that travelled.
 */
export function stripTravel(glb: Glb): { travel: Map<string, number>; problems: string[] } {
  const { json } = glb;
  const travel = new Map<string, number>();
  const problems: string[] = [];
  const nodes = json.nodes ?? [];
  const parents = parentsOf(nodes);
  const world = worldMatrices(json);
  const hips = findBone(json, 'hips');
  const movers = new Set<number>();
  for (let i: number | undefined = hips < 0 ? undefined : hips; i !== undefined; i = parents.get(i)) movers.add(i);
  let copied = false;
  for (const a of json.animations ?? []) {
    for (const c of a.channels) {
      const node = c.target.node;
      const sampler = a.samplers[c.sampler];
      if (node === undefined || !sampler || c.target.path !== 'translation' || !movers.has(node)) continue;
      const values = readAccessor(glb, sampler.output);
      const times = readAccessor(glb, sampler.input);
      const parent = parents.get(node);
      const out = parent === undefined ? new Matrix4() : (world[parent] as Matrix4).clone().setPosition(0, 0, 0);
      const back = out.clone().invert();
      const key = (i: number): Vector3 => new Vector3().fromArray(values, i * 3);
      const whole = key(times.length - 1).sub(key(0)).applyMatrix4(out).setY(0);
      if (whole.length() < 0.02) continue;
      const accessor = json.accessors?.[sampler.output];
      const view = json.bufferViews?.[accessor?.bufferView ?? -1];
      const shared = json.animations?.some((b) => b.samplers.some((s) => s !== sampler && s.output === sampler.output));
      if (!accessor || accessor.componentType !== 5126 || !view || view.extensions?.EXT_meshopt_compression || shared || sampler.interpolation === 'CUBICSPLINE') {
        problems.push(`clip "${a.name}" travels ${whole.length().toFixed(2)} m and its keys are packed: export it on the spot`);
        continue;
      }
      if (!copied) { glb.bin = Buffer.from(glb.bin); copied = true; }
      const data = new DataView(glb.bin.buffer, glb.bin.byteOffset, glb.bin.byteLength);
      const at = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
      const stride = view.byteStride ?? 12;
      const end = times.at(-1) || 1;
      for (let i = 0; i < times.length; i++) {
        const gone = node === hips ? whole.clone().multiplyScalar((times[i] as number) / end) : key(i).sub(key(0)).applyMatrix4(out).setY(0);
        const v = key(i).sub(gone.applyMatrix4(back));
        v.toArray().forEach((n, k) => data.setFloat32(at + i * stride + k * 4, n, true));
      }
      delete accessor.min;
      delete accessor.max;
      travel.set(a.name ?? '', (travel.get(a.name ?? '') ?? 0) + whole.z);
    }
  }
  return { travel, problems };
}

// --- clips and events -----------------------------------------------------------------------------------------------

/** Clip names of the studio, Mixamo and Blender habit -> ours. null: known, but not used by the game. */
export const CLIP_NAMES: Readonly<Record<string, string | null>> = {
  idle: 'idle', stand: 'idle', walk: 'walk', run: 'run', sprint: 'run', dash: 'evade', dodge: 'evade', roll: 'evade', evade: 'evade',
  atk1: 'attack1', atk2: 'attack2', atk3: 'attack3', attack1: 'attack1', attack2: 'attack2', attack3: 'attack3', attack: 'attack1',
  heavy: 'core', skill: 'core', core: 'core', cast: 'tactical', tactical: 'tactical', guard: 'guard', block: 'guard', parry: 'guard', ult: 'ultimate', ultimate: 'ultimate',
  hit: 'hit', hurt: 'hit', stagger: 'stun', stun: 'stun', death: 'death', die: 'death', death2: 'death2', spawn: 'spawn', rise: 'spawn', roar: 'roar',
  special1: 'special1', special2: 'special2', special3: 'special3',
  combo: null, cheer: null, wave: null, victory: null, tpose: null, 't-pose': null,
};
/** undefined: nobody has decided yet. */
export function mapClip(name: string, own: Readonly<Record<string, string | null>> = {}): string | null | undefined {
  if (name in own) return own[name];
  const key = name.toLowerCase().replace(/^.*\|/, '');
  return key in CLIP_NAMES ? CLIP_NAMES[key] : undefined;
}

/** The studio's clip data: seconds, or frames when `frames` and `fps` are given instead of `dur`. */
export interface StudioClip {
  name: string;
  dur?: number;
  fps?: number;
  frames?: number;
  loop?: boolean;
  /** Metres along +Z over the clip. */
  travel?: number;
  hits?: number[];
  swings?: [from: number, to: number][];
  cancel?: number;
  stops?: [at: number, long: number][];
  cues?: [at: number, kind: string][];
  /** foot 0 left, 1 right */
  footLocks?: [foot: number, from: number, to: number][];
}
/** The studio's sword takes hit 5 frames around the blow and cancel 10 frames after it, at 60 fps. */
const HIT_HALF = 5 / 60;
const CANCEL_AFTER = 10 / 60;

export function toClipEvents(clip: StudioClip, name: string, cues: SheetAsset['cues'] = {}): { clip: ClipEvents; notes: string[] } {
  const inFrames = clip.dur === undefined;
  const unit = inFrames ? 1 / (clip.fps ?? 60) : 1;
  const duration = inFrames ? (clip.frames ?? 0) * unit : (clip.dur as number);
  const notes: string[] = [];
  const t = (v: number): number => Math.min(1, Math.max(0, Math.round((v / duration) * 1e4) / 1e4));
  const events: AnimEvent[] = [];
  const hits = (clip.hits ?? []).map((v) => v * unit);
  const swings: [number, number][] = clip.swings?.length ? clip.swings.map(([a, b]) => [a * unit, b * unit]) : hits.map((h) => [h - HIT_HALF, h + HIT_HALF]);
  if (!clip.swings?.length && hits.length > 0) notes.push('hit window derived: 5 frames at 60 fps around each blow');
  for (const [from, to] of swings) events.push({ type: 'hit_start', t: t(from), socket: 'Socket_RightHand' }, { type: 'hit_end', t: t(to), socket: 'Socket_RightHand' });
  let cancel = clip.cancel === undefined ? undefined : clip.cancel * unit;
  if (cancel === undefined && hits.length > 0) {
    cancel = Math.max(...hits) + CANCEL_AFTER;
    notes.push('cancel window derived: 10 frames at 60 fps after the last blow');
  }
  if (cancel !== undefined && cancel < duration) events.push({ type: 'cancel_window', t: t(cancel), end: 1 });
  const unknown = new Set<string>();
  for (const [at, kind] of clip.cues ?? []) {
    const cue = cues[kind];
    if (cue) events.push({ type: cue.type, t: t(at * unit), id: cue.id, socket: cue.socket ?? 'Socket_RightHand' });
    else unknown.add(kind);
  }
  if (unknown.size > 0) notes.push(`left out effect cues without a line in the sheet: ${[...unknown].join(', ')}`);
  for (const [, from] of clip.footLocks ?? []) events.push({ type: 'footstep', t: t(from * unit), socket: 'Socket_Ground' });
  if (clip.stops?.length) notes.push('hit-stop left out: sim/tuning.ts owns it');
  events.sort((a, b) => a.t - b.t);
  const loop = LOOPING.has((ANIM_NAMES as readonly string[]).indexOf(name));
  if (clip.loop !== undefined && clip.loop !== loop) notes.push(`the studio says loop = ${clip.loop}, the game plays "${name}" with loop = ${loop}`);
  const stride = Math.abs(clip.travel ?? 0);
  return { clip: { duration: Math.round(duration * 1e4) / 1e4, loop, ...(loop && stride > 0.02 ? { stride: Math.round(stride * 1e3) / 1e3 } : {}), events }, notes };
}

/** Clip data from an export: a list, or an object with a `clips` list. */
function readStudioClips(v: unknown): StudioClip[] {
  const list = Array.isArray(v) ? v : (v as { clips?: unknown } | null)?.clips;
  if (!Array.isArray(list)) throw new Error('clip data: expected a list of clips');
  return (list as (StudioClip & { seconds?: number })[]).map((c) => {
    if (typeof c?.name !== 'string' || !((c.dur ?? 0) > 0 || (c.frames ?? 0) > 0)) throw new Error(`clip data: "${String(c?.name)}" has no length`);
    return c;
  });
}

// --- assets ---------------------------------------------------------------------------------------------------------

interface Output { path: string; bytes: Buffer; from: string; sha256In: string }
interface Job { outputs: Output[]; cues: AudioCue[]; problems: string[]; warnings: string[]; lines: string[] }
const emptyJob = (): Job => ({ outputs: [], cues: [], problems: [], warnings: [], lines: [] });
const f2 = (v: number): string => v.toFixed(2);

function convertCharacter(a: SheetAsset, src: Source): Job {
  const job = emptyJob();
  const raw = src.read(a.file);
  const glb = readGlb(raw);
  const { json } = glb;
  const height = a.height as number;
  let edited = unpack(glb);
  job.problems.push(...glbProblems(json), ...vrmProblems(json));
  if (json.extensions?.VRMC_vrm) job.warnings.push('VRM materials, springs and expressions are not read by the game: textures and factors stay, the rest is ignored');

  if (a.clipFile) {
    job.problems.push(...mergeClips(glb, readGlb(src.read(a.clipFile))).map((p) => `${a.clipFile}: ${p}`));
    edited = true;
  }
  // Names: the original name leads to the clip data, the new one goes into the file.
  const target = new Map<string, string>();
  const names = (json.animations ?? []).map((c) => c.name ?? '');
  for (const name of names) {
    const to = mapClip(name, a.clips);
    if (to === undefined) job.problems.push(`clip "${name}" is unknown: name ours in the sheet (clips), or null to leave it out`);
    else if (to !== null && [...target.values()].includes(to)) job.problems.push(`two clips become "${to}"`);
    else if (to !== null) target.set(name, to);
    else job.lines.push(`clip   ${name} left out`);
  }
  if (job.problems.length > 0) return job;
  if (target.size < names.length) {
    dropClips(glb, (c) => target.has(c.name ?? ''));
    edited = true;
  }
  const { travel, problems: travelProblems } = stripTravel(glb);
  job.problems.push(...travelProblems);
  if (travel.size > 0) edited = true;
  for (const [name, z] of travel) {
    if (['run', 'walk', 'evade'].includes(target.get(name) ?? '') && z < 0) job.problems.push(`clip "${name}" travels ${f2(z)} m along Z: the character walks backwards, turn it to face +Z`);
    job.lines.push(`clip   ${name}: ${f2(z)} m of travel taken out, the sim moves the character`);
  }

  // Scale, feet and forward axis on the rest pose.
  const box = measureBounds(glb);
  if (!box) { job.problems.push('has no visible mesh'); return job; }
  const tall = box.max.y - box.min.y;
  if (Math.abs(tall / height - 1) > CHARACTER_LIMITS.height) {
    const k = tall / height;
    const hint = Math.abs(k / 100 - 1) < 0.1 ? ', it looks like centimetres' : Math.abs(k * 100 - 1) < 0.1 ? ', it looks like a centimetre file scaled twice' : '';
    job.problems.push(`scale: ${tall.toFixed(3)} m tall in the rest pose, the sheet says ${height} m${hint}`);
  }
  if (Math.abs(box.min.y) > CHARACTER_LIMITS.feet) job.problems.push(`feet: lowest point at y = ${box.min.y.toFixed(3)} m, must be 0 within ${CHARACTER_LIMITS.feet} m`);
  const world = worldMatrices(json);
  const [right, left] = [findBone(json, 'rightUpperArm'), findBone(json, 'leftUpperArm')];
  if (right < 0 || left < 0) job.problems.push('forward axis: no upper arm bones found, so it cannot be checked');
  else {
    const side = origin(world[right] as Matrix4).sub(origin(world[left] as Matrix4)).normalize();
    const facing = new Vector3(0, 1, 0).cross(side);
    if (facing.z < CHARACTER_LIMITS.forward) job.problems.push(`forward axis: faces (${facing.toArray().map(f2).join(', ')}), must be +Z`);
  }
  if (job.problems.length > 0) return job;

  const sockets = addSockets(glb, height, a.sockets);
  job.problems.push(...sockets.problems);
  for (const s of sockets.added) job.lines.push(`socket ${s} added`);
  const bones = renameBones(json);
  for (const b of bones) job.lines.push(`bone   ${b}`);
  if (sockets.added.length + bones.length > 0) edited = true;

  // Events: a finished file, the studio's clip data, or the extras of a baked GLB.
  const events: AnimEventsFile = { version: CONTRACT_VERSION, character: a.id, height, triangles: describeGlb(glb).triangles, clips: {} };
  const given = a.events === undefined ? null : (JSON.parse(src.read(a.events).toString()) as unknown);
  const finished = given !== null && typeof given === 'object' && 'character' in given ? (given as AnimEventsFile) : null;
  if (finished) job.problems.push(...validateAnimEvents(finished).map((p) => `${a.events}: ${p}`));
  const data = finished || given === null ? [] : readStudioClips(given);
  for (const anim of json.animations ?? []) {
    const old = anim.name ?? '';
    const name = target.get(old) as string;
    const duration = clipDuration(glb, anim);
    if (finished) {
      const row = finished.clips?.[old] ?? finished.clips?.[name];
      if (row) events.clips[name] = row;
      else job.problems.push(`${a.events}: no entry for clip "${old}"`);
    } else {
      const extras = anim.extras as Omit<StudioClip, 'name'> | undefined;
      const row = data.find((c) => c.name === old) ?? (extras?.frames ? { ...extras, name: old } : { name: old, dur: duration });
      const made = toClipEvents({ ...row, travel: row.travel ?? travel.get(old) ?? 0 }, name, a.cues);
      // The GLB is what plays, so its length counts; checkCharacter compares the two.
      events.clips[name] = made.clip;
      job.lines.push(`clip   ${old} -> ${name}, ${f2(made.clip.duration)} s, ${made.clip.events.length} events${made.notes.map((n) => `\n           ${n}`).join('')}`);
      if (/^(attack|core|special|ultimate)/.test(name) && !made.clip.events.some((e) => e.type === 'hit_start')) job.warnings.push(`clip "${name}" has no strike, so the view cannot line it up with the sim`);
    }
    if (name !== old) edited = true;
    anim.name = name;
    delete anim.extras;
  }
  const check = checkCharacter(a.id, glb, events);
  job.problems.push(...check.problems);
  job.warnings.push(...check.warnings);

  const folder = `characters/${a.id}`;
  job.outputs.push({ path: `${folder}/${a.id}.glb`, bytes: edited ? writeGlb(glb) : raw, from: a.file, sha256In: sha256(raw) });
  job.outputs.push({ path: `${folder}/anim-events.json`, bytes: Buffer.from(printJson(events)), from: a.events ?? a.file, sha256In: a.events === undefined ? sha256(raw) : sha256(src.read(a.events)) });
  const skeleton = (g: Gltf): string => (g.skins?.[0]?.joints ?? []).map((j) => g.nodes?.[j]?.name).join();
  (a.lods ?? []).forEach((file, i) => {
    const packed = src.read(file);
    const lod = readGlb(packed);
    const changed = unpack(lod);
    const bytes = renameBones(lod.json).length > 0 || changed ? writeGlb(lod) : packed;
    job.problems.push(...glbProblems(lod.json).map((p) => `${file}: ${p}`));
    if (skeleton(lod.json) !== skeleton(json)) job.problems.push(`${file}: its skeleton differs from ${a.file}`);
    job.outputs.push({ path: `${folder}/${a.id}.lod${i + 1}.glb`, bytes, from: file, sha256In: sha256(packed) });
  });
  const info = describeGlb(glb);
  job.lines.unshift(`shape  ${f2(tall)} m, feet at ${tidy(Math.round(box.min.y * 1e3) / 1e3).toFixed(3)} m, faces +Z, ${info.triangles} triangles, ${info.joints} joints, ${info.materials} materials, textures up to ${info.texture} px`);
  return job;
}

function convertModel(a: SheetAsset, src: Source): Job {
  const job = emptyJob();
  const raw = src.read(a.file);
  let bytes = raw;
  const path = a.kind === 'weapon' ? `characters/weapon-${a.id}/weapon-${a.id}.glb` : (a.target as string);
  if (path.endsWith('.glb')) {
    const glb = readGlb(raw);
    if (unpack(glb)) bytes = writeGlb(glb);
    const kit = path.match(/^env\/(arch|props|vault)\.glb$/)?.[1] as 'arch' | 'props' | 'vault' | undefined;
    const box = measureBounds(glb);
    const r = a.kind === 'weapon' ? checkWeapon(a.id, glb) : kit ? checkKitFile(kit, glb) : { problems: [...glbProblems(glb.json), ...(box ? [] : ['has no visible mesh'])], warnings: [] };
    job.problems.push(...r.problems);
    job.warnings.push(...r.warnings);
    if (box) job.lines.push(`shape  ${box.max.clone().sub(box.min).toArray().map(f2).join(' x ')} m (x, y, z), ${describeGlb(glb).triangles} triangles`);
  }
  job.outputs.push({ path, bytes, from: a.file, sha256In: sha256(raw) });
  return job;
}

// --- audio ----------------------------------------------------------------------------------------------------------

/** Row of the studio's slot registry, exported as JSON. Gains are linear, pitchSpread is a +- fraction. */
export interface SlotRow {
  key: string;
  gain: number;
  pitchSpread: number;
  variants: number;
  maxVoices: number;
  cooldownMs: number;
  loop?: boolean;
}
/** Studio slot -> cue of this game. Category and placement come from the cue table of the game. */
export const SLOT_CUES: Readonly<Record<string, string | null>> = {
  sfx_hit_light: 'impact.flesh', sfx_hit_heavy: 'impact.heavy', sfx_hit_crit_spark: 'impact.crit', sfx_stagger_break: 'boss.stagger',
  sfx_parry_clang: 'hero.block', sfx_dodge_whoosh: 'hero.evade', sfx_player_hurt: 'hero.hurt', sfx_quick_swap_burst: 'skill.changeofvow.cast',
  sfx_boss_telegraph_dodge: 'telegraph.warn', sfx_boss_telegraph_parry: 'telegraph.boss', sfx_env_tile_shift: 'impact.stone',
  sfx_ui_click_confirm: 'ui.click', sfx_ui_skill_ready: 'ui.ready', sfx_perfect_dodge_slowmo: null, sfx_env_grapple_hook: null,
};

export interface Wav { rate: number; channels: number; samples: Int16Array }
export function readWav(bytes: Uint8Array): Wav {
  const b = Buffer.from(bytes);
  if (b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WAVE') throw new Error('not a WAV file');
  let form: { rate: number; channels: number } | null = null;
  for (let at = 12; at + 8 <= b.length;) {
    const size = b.readUInt32LE(at + 4);
    const id = b.toString('latin1', at, at + 4);
    if (id === 'fmt ') {
      if (b.readUInt16LE(at + 8) !== 1 || b.readUInt16LE(at + 22) !== 16) throw new Error('only 16-bit PCM is read');
      form = { channels: b.readUInt16LE(at + 10), rate: b.readUInt32LE(at + 12) };
    }
    if (id === 'data' && form) {
      if (at + 8 + size > b.length) throw new Error('the sound data is cut off');
      return { ...form, samples: Int16Array.from({ length: size >> 1 }, (_, i) => b.readInt16LE(at + 8 + i * 2)) };
    }
    at += 8 + size + (size & 1);
  }
  throw new Error('the WAV file has no sound data');
}
export function writeWav(w: Wav): Buffer {
  const b = Buffer.alloc(44 + w.samples.length * 2);
  b.write('RIFF', 0, 'latin1');
  b.writeUInt32LE(b.length - 8, 4);
  b.write('WAVEfmt ', 8, 'latin1');
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(w.channels, 22);
  b.writeUInt32LE(w.rate, 24);
  b.writeUInt32LE(w.rate * w.channels * 2, 28);
  b.writeUInt16LE(w.channels * 2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36, 'latin1');
  b.writeUInt32LE(w.samples.length * 2, 40);
  w.samples.forEach((s, i) => b.writeInt16LE(s, 44 + i * 2));
  return b;
}
/** A stereo source weakens the placement of a PannerNode. */
export function toMono(w: Wav): Wav {
  if (w.channels === 1) return w;
  const n = w.samples.length / w.channels;
  const samples = Int16Array.from({ length: n }, (_, i) => {
    let sum = 0;
    for (let c = 0; c < w.channels; c++) sum += w.samples[i * w.channels + c] as number;
    return Math.round(sum / w.channels);
  });
  return { rate: w.rate, channels: 1, samples };
}

export function toCue(row: SlotRow, id: string, files: string[], durationSec: number): AudioCue {
  const def = CUES.find((c) => c.id === id);
  if (!def) throw new Error(`the game has no cue "${id}"`);
  return {
    id, files, category: def.category, cooldownMs: row.cooldownMs, maxConcurrent: row.maxVoices, pitchJitter: row.pitchSpread,
    volumeDb: Math.round(2000 * Math.log10(row.gain)) / 100, spatial: def.spatial, ...(row.loop ? { loop: true } : {}), durationSec: Math.round(durationSec * 1e3) / 1e3, source: 'procedural',
  };
}

function convertAudio(a: SheetAsset, src: Source): Job {
  const job = emptyJob();
  const parsed = JSON.parse(src.read(a.file).toString()) as SlotRow[] | { slots: SlotRow[] };
  const rows = Array.isArray(parsed) ? parsed : parsed.slots;
  if (!Array.isArray(rows)) throw new Error(`${a.file}: expected a list of slot rows`);
  const folder = dirname(a.file) === '.' ? '' : `${dirname(a.file)}/`;
  for (const row of rows) {
    const id = row.key in (a.slots ?? {}) ? a.slots?.[row.key] : SLOT_CUES[row.key];
    if (id === undefined) { job.problems.push(`slot ${row.key} is unknown: name a cue in the sheet (slots), or null to leave it out`); continue; }
    if (id === null) { job.lines.push(`slot   ${row.key} left out`); continue; }
    if (!ID.test(row.key)) { job.problems.push(`slot "${row.key}" is not a plain name`); continue; }
    const def = CUES.find((c) => c.id === id);
    if (!def) { job.problems.push(`slot ${row.key}: the game has no cue "${id}"`); continue; }
    if (!(row.gain > 0) || !(row.variants >= 1)) { job.problems.push(`slot ${row.key}: needs gain > 0 and variants >= 1`); continue; }
    const files: string[] = [];
    let longest = 0;
    for (let v = 1; v <= row.variants; v++) {
      const name = `${folder}${row.key}_${v}.wav`;
      try {
        const raw = src.read(name);
        const wav = readWav(raw);
        const peak = wav.samples.reduce((m, s) => Math.max(m, Math.abs(s)), 0);
        if (peak < 100) throw new Error('is silent');
        if (wav.rate !== 48000) job.warnings.push(`${name}: ${wav.rate} Hz, the studio renders 48000 Hz`);
        const mono = def.spatial && wav.channels > 1;
        longest = Math.max(longest, wav.samples.length / wav.channels / wav.rate);
        files.push(`studio/${id}-${v}.wav`);
        job.outputs.push({ path: `audio/studio/${id}-${v}.wav`, bytes: mono ? writeWav(toMono(wav)) : raw, from: name, sha256In: sha256(raw) });
      } catch (e) { job.problems.push(`${name}: ${(e as Error).message}`); }
    }
    const cue = toCue(row, id, files, longest);
    job.cues.push(cue);
    job.lines.push(`slot   ${row.key} -> ${id}, ${files.length} take${files.length === 1 ? '' : 's'}, ${cue.volumeDb} dB, up to ${cue.maxConcurrent} at once, ${cue.cooldownMs} ms apart${cue.spatial ? ', placed in the world' : ''}`);
  }
  job.problems.push(...validateAudioManifest({ version: CONTRACT_VERSION, cues: job.cues }));
  return job;
}

// --- run ------------------------------------------------------------------------------------------------------------

export interface SyncOptions { from: string; map?: string; only?: string; dryRun?: boolean; force?: boolean; assets?: string }
export interface SyncResult { ok: boolean; written: string[]; report: string }
const AUDIO = 'audio/audio-manifest.json';
/** One cue per line, as bake-audio.ts writes it: a changed cue is a changed line. */
const printCues = (m: AudioManifest): string => `{"version":${m.version},"cues":[\n${m.cues.map((c) => JSON.stringify(c)).join(',\n')}\n]}\n`;

/** Puts all files in place or none: everything is staged beside the project first, then moved with a way back. */
function commit(assets: string, files: ReadonlyMap<string, Buffer>, gone: readonly string[]): void {
  const stage = mkdtempSync(join(dirname(dirname(assets)), '.sync-'));
  const undo: (() => void)[] = [];
  try {
    let n = 0;
    const staged = [...files].map(([path, bytes]) => {
      const tmp = join(stage, `new-${n++}`);
      writeFileSync(tmp, bytes);
      return { path, tmp, old: join(stage, `old-${n}`) };
    });
    for (const { path, tmp, old } of staged) {
      const file = join(assets, path);
      mkdirSync(dirname(file), { recursive: true });
      if (existsSync(file)) {
        renameSync(file, old);
        undo.push(() => renameSync(old, file));
      } else undo.push(() => rmSync(file, { force: true }));
      renameSync(tmp, file);
    }
    for (const path of gone) {
      const [file, old] = [join(assets, path), join(stage, `gone-${n++}`)];
      renameSync(file, old);
      undo.push(() => renameSync(old, file));
    }
  } catch (e) {
    for (const back of undo.reverse()) back();
    throw e;
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

export async function syncFromStudio(o: SyncOptions): Promise<SyncResult> {
  await MeshoptDecoder.ready;
  const assets = resolve(o.assets ?? ASSETS_DIR);
  const lines: string[] = [];
  const problems: string[] = [];
  const say = (head: string, text: string): void => void lines.push(`${head.padEnd(8)} ${text}`);
  const finish = (written: string[], last: string): SyncResult => {
    for (const p of problems) say('REFUSED', p);
    say('result', last);
    return { ok: problems.length === 0, written, report: lines.join('\n') };
  };
  const refuse = (): SyncResult => finish([], `${problems.length} problem${problems.length === 1 ? '' : 's'}, nothing written`);

  let src: Source;
  let sheet: ImportSheet;
  try {
    src = openSource(o.from);
    say('source', `${src.label}${src.studioCommit ? `, studio ${src.studioCommit.slice(0, 8)}` : ''}`);
    for (const n of src.notes) say('note', n);
    problems.push(...src.problems);
    if (problems.length > 0) return refuse();
    const file = o.map ?? join(resolve(o.from), 'import.json');
    if (!existsSync(file)) throw new Error(`no import sheet: ${o.map ? `${o.map} does not exist` : 'put import.json into the folder or name one with --map (a release folder must stay as it is)'}`);
    const v = parse(file);
    problems.push(...validateSheet(v));
    if (problems.length > 0) return refuse();
    sheet = v as ImportSheet;
    if (o.only !== undefined && !sheet.assets.some((a) => a.id === o.only)) throw new Error(`the sheet has no asset "${o.only}"`);
  } catch (e) {
    problems.push((e as Error).message);
    return refuse();
  }

  const lock = readLock(assets);
  const next: StudioLock = { ...lock, files: { ...lock.files }, cues: { ...lock.cues } };
  const files = new Map<string, Buffer>();
  const cues: AudioCue[] = [];
  for (const a of sheet.assets) {
    if (o.only !== undefined && a.id !== o.only) continue;
    const record = a.licence ?? sheet.licence;
    const denied = licenceProblems(record, src.approved);
    if (denied.length > 0 || !record) { problems.push(...denied.map((p) => `${a.id}: ${p}`)); continue; }
    say(a.id, `${a.kind}, ${record.licence}${record.terms ? ` (${record.terms})` : ''}, ${record.origin}${record.approvedOn ? `, approved ${record.approvedOn}` : ''}`);
    let job: Job;
    try {
      job = a.kind === 'character' ? convertCharacter(a, src) : a.kind === 'audio' ? convertAudio(a, src) : convertModel(a, src);
    } catch (e) { problems.push(`${a.id}: ${(e as Error).message}`); continue; }
    for (const l of job.lines) say('', l);
    for (const w of job.warnings) say('', `warn   ${w}`);
    problems.push(...job.problems.map((p) => `${a.id}: ${p}`));
    cues.push(...job.cues);
    for (const out of job.outputs) {
      if (files.has(out.path)) problems.push(`${out.path}: two assets of the sheet write it`);
      files.set(out.path, out.bytes);
      next.files[out.path] = {
        from: src.label, file: out.from, sha256In: out.sha256In, sha256Out: sha256(out.bytes), licence: record.licence as LockEntry['licence'], origin: record.origin,
        ...(record.terms ? { terms: record.terms } : {}), ...(record.credit ? { credit: record.credit } : {}), ...(record.approvedOn ? { approvedOn: record.approvedOn } : {}),
        ...(src.studioCommit ? { studioCommit: src.studioCommit } : {}),
      };
    }
  }
  if (problems.length > 0) return refuse();

  // A file here that the sync did not write, or that changed since, is somebody's work.
  const conflict = (what: string): void => { if (o.force) say('force', `${what} is replaced`); else problems.push(`${what} was made or changed by hand here: move it away, or use --force`); };
  for (const [path, bytes] of [...files]) {
    const file = join(assets, path);
    const now = existsSync(file) ? sha256(readFileSync(file)) : null;
    if (now === sha256(bytes)) { files.delete(path); say('file', `${path} unchanged`); continue; }
    if (now !== null && now !== lock.files[path]?.sha256Out) conflict(path);
    say('file', `${path} ${now === null ? 'new' : 'changed'}, ${(bytes.length / 1024).toFixed(0)} KB`);
  }
  const gone: string[] = [];
  if (cues.length > 0) {
    const file = join(assets, AUDIO);
    const manifest: AudioManifest = existsSync(file) ? (parse(file) as AudioManifest) : { version: CONTRACT_VERSION, cues: [] };
    const before = JSON.stringify(manifest);
    const replaced: string[] = [];
    for (const cue of cues) {
      const at = manifest.cues.findIndex((c) => c.id === cue.id);
      const now = at < 0 ? null : sha256(JSON.stringify(manifest.cues[at]));
      next.cues[cue.id] = sha256(JSON.stringify(cue));
      if (now === next.cues[cue.id]) continue;
      if (now !== null && now !== lock.cues[cue.id]) conflict(`cue ${cue.id} in ${AUDIO}`);
      if (at < 0) manifest.cues.push(cue);
      else {
        replaced.push(...(manifest.cues[at] as AudioCue).files);
        manifest.cues[at] = cue;
      }
    }
    if (JSON.stringify(manifest) !== before) files.set(AUDIO, Buffer.from(printCues(manifest)));
    // A take the sync wrote and no cue plays any more goes; files of others stay and are reported by the manifest check.
    const played = new Set(manifest.cues.flatMap((c) => c.files));
    for (const path of new Set(replaced.filter((f) => !played.has(f)).map((f) => `audio/${f}`))) {
      const old = join(assets, path);
      if (!lock.files[path] || !existsSync(old) || sha256(readFileSync(old)) !== lock.files[path].sha256Out) continue;
      gone.push(path);
      delete next.files[path];
      say('file', `${path} goes, no cue plays it any more`);
    }
  }
  if (problems.length > 0) return refuse();
  if (o.dryRun) return finish([], `dry run: ${files.size} file${files.size === 1 ? '' : 's'} would be written`);

  const written = [...files.keys()];
  if (JSON.stringify(next) !== JSON.stringify(lock)) files.set(LOCK_FILE, Buffer.from(printJson(next)));
  if (files.size === 0) return finish([], 'everything is up to date, nothing written');
  try {
    commit(assets, files, gone);
  } catch (e) {
    problems.push(`could not write, the folder is as it was: ${(e as Error).message}`);
    return refuse();
  }
  const built = buildManifest(assets);
  writeAtomic(join(assets, 'manifest.json'), printJson(built.manifest));
  for (const p of built.problems) say('note', `manifest: ${p}`);
  return finish(written, `${written.length} file${written.length === 1 ? '' : 's'} written`);
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2);
  const o: SyncOptions = { from: '' };
  const usage = (why: string): never => {
    console.error(`${why}\nusage: pnpm exec tsx scripts/sync-from-studio.ts --from <dir> [--map sheet.json] [--only id] [--dry-run] [--force]`);
    process.exit(2);
  };
  while (args.length > 0) {
    const k = args.shift() as string;
    if (k === '--dry-run') o.dryRun = true;
    else if (k === '--force') o.force = true;
    else if (k === '--from' || k === '--map' || k === '--only') o[k.slice(2) as 'from' | 'map' | 'only'] = args.shift() ?? usage(`${k} needs a value`);
    else usage(`unknown option ${k}`);
  }
  if (!o.from) usage('--from is missing');
  const r = await syncFromStudio(o);
  console.log(r.report);
  process.exit(r.ok ? 0 : 1);
}
