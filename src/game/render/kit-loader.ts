import {
  BufferAttribute, BufferGeometry, Color, Matrix4, NoColorSpace, RepeatWrapping, SRGBColorSpace, TextureLoader, Vector3, type InterleavedBufferAttribute, type Material, type Mesh,
  type MeshStandardMaterial, type MeshStandardNodeMaterial, type Object3D, type Texture,
} from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KIT, LATE_KIT, type KitFile, type KitPieceId } from '@/contracts/kit';
import { json, picture, readAsset } from '../core/asset-file';
import { readModel } from '../core/model-file';
import { Rng } from '../core/rng';
import { createEnvMaterial, createLevelFields, type EnvRole, type EnvSource, type LevelFields } from './materials-env';
import { createDriftMaterial } from './terrain';

export interface KitPart {
  geometry: BufferGeometry;
  /** Index for Kit.material(). */
  source: number;
}
export interface KitAsset {
  id: KitPieceId;
  parts: KitPart[];
  /** Flame anchors in piece space: x, y, z triples. */
  flames: Float32Array;
  /** Bounds of all parts in piece space. */
  min: Vector3;
  max: Vector3;
  /** Bounding radius around the piece origin. */
  radius: number;
  standIn: boolean;
}
export interface Kit {
  /** The pieces of a late file (LATE_KIT) are there after `need`. */
  get(id: KitPieceId): KitAsset;
  /** Before a level is built: brings the late files that one of its pieces comes from (`piecesOf`). Calls that find all there do nothing. */
  need(props: readonly { readonly piece: string }[]): Promise<void>;
  /** Fetches the late files, so that `need` only has to read them. What does not arrive is asked for again then. */
  prefetch(): Promise<void>;
  /** Shared by all levels, compiled once. */
  material(source: number, role: EnvRole): MeshStandardNodeMaterial;
  readonly fields: LevelFields;
  /** Textures for the snow ground; layers that are absent stay procedural. */
  readonly ground: GroundSet;
  /** Pieces that are procedural stand-ins because the GLB does not have them. */
  readonly missing: readonly KitPieceId[];
  /** Names and sizes in the GLB files that do not match the contract. */
  readonly problems: readonly string[];
  dispose(): void;
}
export const GROUND_LAYERS = ['snow', 'earth', 'cobble'] as const;
export interface GroundLayer { color: Texture; normal: Texture | null; metres: number }
export type GroundSet = Readonly<Partial<Record<(typeof GROUND_LAYERS)[number], GroundLayer>>>;

const FILES: readonly KitFile[] = ['arch', 'props', 'vault'];
const IDS = Object.keys(KIT) as KitPieceId[];

/**
 * Looks that take turns in the picture only. The table LOOKS of the level builder also turns every second round about, which
 * is right for litter; these pieces are placed by hand, so the level keeps its one name and turn for them, and the sizes are equal.
 */
const TURNS: Readonly<Partial<Record<KitPieceId, readonly KitPieceId[]>>> = { pillar_broken_b: ['pillar_broken_b', 'pillar_broken_c'] };

/** The same props in the same order, with the looks of TURNS dealt out. */
export function dealLooks<P extends { readonly piece: KitPieceId }>(props: readonly P[]): P[] {
  const dealt: Partial<Record<KitPieceId, number>> = {};
  return props.map((p) => {
    const looks = TURNS[p.piece];
    if (!looks) return p;
    const n = dealt[p.piece] ?? 0;
    dealt[p.piece] = n + 1;
    return { ...p, piece: looks[n % looks.length]! };
  });
}

export async function loadKit(dir = 'env/'): Promise<Kit> {
  const bytes = (f: KitFile): Promise<ArrayBuffer | null> => readModel(`${dir}${f}.glb`);
  const early = FILES.filter((f) => !LATE_KIT.includes(f));
  const roots = await Promise.all(early.map(async (f) => readPieces(await bytes(f))));
  return createKit(new Map(early.map((f, i) => [f, roots[i]!])), await loadGround(`${dir}ground/`), bytes);
}

async function readPieces(glb: ArrayBuffer | null): Promise<Object3D | null> {
  if (!glb) return null;
  const { scene } = await new GLTFLoader().parseAsync(glb, '');
  await shrinkGlow(scene);
  return scene;
}

/** Glow maps are black but for a few embers: at half size they look the same and take 16 MB less per 2048 px atlas. */
async function shrinkGlow(root: Object3D): Promise<void> {
  const maps = new Set<Texture>();
  root.traverse((o) => {
    const m = (o as Mesh).material as MeshStandardMaterial | undefined;
    if (m?.emissiveMap) maps.add(m.emissiveMap);
  });
  for (const t of maps) {
    const full: unknown = t.image;
    if (!(full instanceof ImageBitmap) || full.width < 1024) continue;
    t.image = await createImageBitmap(full, { resizeWidth: full.width / 2, resizeHeight: full.height / 2, resizeQuality: 'high' });
    full.close();
  }
}

/**
 * Optional ground/ground.json: { "snow" | "earth" | "cobble": { "color": file, "normal"?: file, "metres": size of one
 * repeat } }.
 */
async function loadGround(dir: string): Promise<GroundSet> {
  const list = (await readAsset(`${dir}ground.json`, json)) as Partial<Record<string, { color: string; normal?: string; metres?: number }>> | null;
  if (!list) return {};
  const loader = new TextureLoader();
  const load = async (file: string, colour: boolean): Promise<Texture | null> => {
    const image = await readAsset(dir + file, picture);
    if (!image) {
      console.warn(`kit: ${file} is missing, using procedural ground`);
      return null;
    }
    const url = URL.createObjectURL(image);
    const t = await loader.loadAsync(url).finally(() => URL.revokeObjectURL(url));
    t.wrapS = t.wrapT = RepeatWrapping;
    t.colorSpace = colour ? SRGBColorSpace : NoColorSpace;
    t.anisotropy = 4;
    return t;
  };
  const out: Partial<Record<(typeof GROUND_LAYERS)[number], GroundLayer>> = {};
  await Promise.all(GROUND_LAYERS.map(async (k) => {
    const d = list[k];
    const color = d && (await load(d.color, true));
    if (color) out[k] = { color, normal: d.normal ? await load(d.normal, false) : null, metres: d.metres ?? 2 };
  }));
  return out;
}

/** Without `fetchLate` every file that is not in `files` is a file that does not exist: its pieces are stand-ins. */
export function createKit(files: ReadonlyMap<KitFile, Object3D | null>, ground: GroundSet = {}, fetchLate?: (file: KitFile) => Promise<ArrayBuffer | null>): Kit {
  const fields = createLevelFields();
  const sources: EnvSource[] = [];
  const bySource = new Map<Material, number>();
  const textures = new Set<Texture>();
  const materials = new Map<string, MeshStandardNodeMaterial>();
  const assets = new Map<KitPieceId, KitAsset>();
  const missing: KitPieceId[] = [];
  const problems: string[] = [];

  const sourceOf = (m: Material): number => {
    let at = bySource.get(m);
    if (at === undefined) {
      at = sources.push(readSource(m as MeshStandardMaterial)) - 1;
      bySource.set(m, at);
      const s = sources[at]!;
      for (const t of [s.map, s.normalMap, s.roughnessMap, s.metalnessMap, s.aoMap, s.emissiveMap]) if (t) textures.add(t);
    }
    return at;
  };

  let standInSource = -1;
  const take = (file: KitFile, root: Object3D | null): void => {
    const wrong: string[] = [];
    for (const id of IDS) {
      if (KIT[id].file !== file) continue;
      const node = root?.getObjectByName(id);
      const parts = node ? readParts(node, sourceOf) : [];
      if (node && parts.length > 0) {
        const asset = finish(id, parts, readFlames(node), false);
        const { size } = KIT[id];
        // A floor is as thick as it reaches down; what stands on the ground is measured from there, whatever its footing.
        const thick = asset.max.y - asset.min.y;
        const tall = Math.abs(asset.max.y - size[2]) < Math.abs(thick - size[2]) ? asset.max.y : thick;
        const real = [asset.max.x - asset.min.x, asset.max.z - asset.min.z, tall] as const;
        if (real.some((v, k) => Math.abs(v - size[k]!) > Math.max(0.25, size[k]! * 0.3))) wrong.push(`${id} is ${real.map((v) => v.toFixed(2)).join(' x ')}, expected ${size.join(' x ')}`);
        assets.set(id, asset);
        continue;
      }
      if (standInSource < 0) {
        standInSource = sources.push({
          name: 'stand-in', color: new Color(1, 1, 1), roughness: 1, metalness: 0, emissive: new Color(0, 0, 0),
          map: null, normalMap: null, roughnessMap: null, metalnessMap: null, aoMap: null, emissiveMap: null, procedural: true,
        }) - 1;
      }
      missing.push(id);
      if (root) wrong.push(`${file}.glb: ${id} is missing`);
      const { geometry, flames } = buildStandIn(id);
      assets.set(id, finish(id, [{ geometry, source: standInSource }], new Float32Array(flames), true));
    }
    for (const node of root?.children ?? []) if (!(node.name in KIT)) wrong.push(`${file}.glb: unknown piece "${node.name}"`);
    if (wrong.length > 0) console.warn(`kit: ${wrong.length} problems\n${wrong.join('\n')}`);
    problems.push(...wrong);
  };
  for (const f of FILES) if (files.has(f) || !fetchLate || !LATE_KIT.includes(f)) take(f, files.get(f) ?? null);

  /** The bytes of late files that are on their way or wait to be read, and those that are being read. */
  const sent = new Map<KitFile, Promise<ArrayBuffer | null>>();
  const reading = new Map<KitFile, Promise<void>>();
  let gone = false;
  const ask = (f: KitFile): Promise<ArrayBuffer | null> => {
    let b = sent.get(f);
    if (!b) {
      sent.set(f, (b = fetchLate!(f)));
      b.catch(() => sent.delete(f));
    }
    return b;
  };
  const read = async (f: KitFile): Promise<void> => {
    const root = await readPieces(await ask(f));
    sent.delete(f);
    if (!gone) take(f, root);
  };

  return {
    fields,
    ground,
    missing,
    problems,
    get: (id) => assets.get(id)!,
    async need(props) {
      const late = new Set<KitFile>();
      for (const p of props) if (!assets.has(p.piece as KitPieceId)) late.add(KIT[p.piece as KitPieceId].file);
      await Promise.all([...late].map((f) => {
        let r = reading.get(f);
        if (!r) reading.set(f, (r = read(f).finally(() => reading.delete(f))));
        return r;
      }));
    },
    async prefetch() {
      if (!fetchLate) return;
      for (const f of LATE_KIT) if (!IDS.some((id) => KIT[id].file === f && assets.has(id))) await ask(f).catch(() => {});
    },
    material(source, role) {
      const key = `${source}/${role}`;
      let m = materials.get(key);
      if (!m) {
        m = role === 'drift' ? createDriftMaterial(fields, ground) : createEnvMaterial(sources[source]!, role, fields, ground);
        materials.set(key, m);
      }
      return m;
    },
    dispose() {
      gone = true;
      for (const a of assets.values()) for (const p of a.parts) p.geometry.dispose();
      for (const m of materials.values()) m.dispose();
      for (const t of textures) t.dispose();
      for (const l of Object.values(ground)) {
        l.color.dispose();
        l.normal?.dispose();
      }
      fields.dispose();
      assets.clear();
      materials.clear();
    },
  };
}

function finish(id: KitPieceId, parts: KitPart[], flames: Float32Array, standIn: boolean): KitAsset {
  const min = new Vector3(Infinity, Infinity, Infinity), max = new Vector3(-Infinity, -Infinity, -Infinity);
  for (const p of parts) {
    p.geometry.computeBoundingBox();
    min.min(p.geometry.boundingBox!.min);
    max.max(p.geometry.boundingBox!.max);
  }
  const radius = Math.hypot(Math.max(-min.x, max.x), Math.max(-min.y, max.y), Math.max(-min.z, max.z));
  return { id, parts, flames, min, max, radius, standIn };
}

// -------------------------------------------------------------------------------------------------------- GLB pieces

function readSource(m: MeshStandardMaterial): EnvSource {
  for (const t of [m.map, m.normalMap, m.roughnessMap, m.metalnessMap, m.aoMap, m.emissiveMap]) if (t) t.anisotropy = 8;
  return {
    name: m.name || 'kit', color: m.color.clone(), roughness: m.roughness, metalness: m.metalness, emissive: m.emissive.clone().multiplyScalar(m.emissiveIntensity),
    map: m.map, normalMap: m.normalMap, roughnessMap: m.roughnessMap, metalnessMap: m.metalnessMap, aoMap: m.aoMap, emissiveMap: m.emissiveMap, procedural: false,
  };
}

/** Meshes below a piece node, in piece space, merged per material. The node's own position is only its spot in the file. */
function readParts(node: Object3D, sourceOf: (m: Material) => number): KitPart[] {
  node.updateMatrixWorld(true);
  const toPiece = new Matrix4().makeTranslation(new Vector3().setFromMatrixPosition(node.matrixWorld).negate());
  const bySource = new Map<number, Soup>();
  node.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh || mesh.name.startsWith('flame_')) return;
    const source = sourceOf(Array.isArray(mesh.material) ? mesh.material[0]! : mesh.material);
    let soup = bySource.get(source);
    if (!soup) bySource.set(source, (soup = new Soup()));
    soup.append(mesh.geometry, new Matrix4().multiplyMatrices(toPiece, mesh.matrixWorld));
  });
  return [...bySource].map(([source, soup]) => ({ source, geometry: soup.build() }));
}

function readFlames(node: Object3D): Float32Array {
  const origin = new Vector3().setFromMatrixPosition(node.matrixWorld);
  const out: number[] = [];
  const v = new Vector3();
  node.traverse((o) => {
    if (!o.name.startsWith('flame_')) return;
    v.setFromMatrixPosition(o.matrixWorld).sub(origin);
    out.push(v.x, v.y, v.z);
  });
  return new Float32Array(out);
}

/** Growing triangle list with exactly the attributes the environment materials read: position, normal, uv, color. */
class Soup {
  private readonly p: number[] = [];
  private readonly n: number[] = [];
  private readonly t: number[] = [];
  private readonly c: number[] = [];
  private readonly i: number[] = [];

  get count(): number {
    return this.p.length / 3;
  }

  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number, r: number, g: number, b: number): number {
    this.p.push(x, y, z);
    this.n.push(nx, ny, nz);
    this.t.push(u, v);
    this.c.push(r, g, b);
    return this.count - 1;
  }
  tri(a: number, b: number, c: number): void {
    this.i.push(a, b, c);
  }
  /** Same winding rules as tri, for a planar or bent four-sided face. */
  quad(a: number, b: number, c: number, d: number): void {
    this.i.push(a, b, c, a, c, d);
  }

  /** Copies another geometry; quantized and interleaved attributes come out as plain floats. */
  append(g: BufferGeometry, m: Matrix4): void {
    const pos = g.getAttribute('position'), nor = g.getAttribute('normal'), uv = g.getAttribute('uv') as BufferAttribute | InterleavedBufferAttribute | undefined;
    const col = g.getAttribute('color') as BufferAttribute | InterleavedBufferAttribute | undefined;
    const base = this.count;
    const v = new Vector3(), w = new Vector3();
    for (let k = 0; k < pos.count; k++) {
      v.fromBufferAttribute(pos, k).applyMatrix4(m);
      if (nor) w.fromBufferAttribute(nor, k).transformDirection(m);
      else w.set(0, 1, 0);
      this.vertex(v.x, v.y, v.z, w.x, w.y, w.z, uv?.getX(k) ?? 0, uv?.getY(k) ?? 0, col?.getX(k) ?? 1, col?.getY(k) ?? 1, col?.getZ(k) ?? 1);
    }
    const flip = m.determinant() < 0;
    const count = g.index ? g.index.count : pos.count;
    for (let k = 0; k < count; k += 3) {
      const a = g.index ? g.index.getX(k) : k, b = g.index ? g.index.getX(k + 1) : k + 1, c = g.index ? g.index.getX(k + 2) : k + 2;
      this.tri(base + a, base + (flip ? c : b), base + (flip ? b : c));
    }
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.p), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.n), 3));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(this.t), 2));
    g.setAttribute('color', new BufferAttribute(new Float32Array(this.c), 3));
    g.setIndex(new BufferAttribute(this.count > 65535 ? new Uint32Array(this.i) : new Uint16Array(this.i), 1));
    return g;
  }
}

// --------------------------------------------------------------------------------------------------------- stand-ins

interface Substance { hex: number; rough: number; metal: number; vary: number }
const STONE: Substance = { hex: 0x75725f, rough: 0.84, metal: 0, vary: 0.28 };
const DARK_STONE: Substance = { hex: 0x55564a, rough: 0.8, metal: 0, vary: 0.18 };
const DROWNED: Substance = { hex: 0x5a625a, rough: 0.72, metal: 0, vary: 0.24 };
const ROCK: Substance = { hex: 0x4d5150, rough: 0.9, metal: 0, vary: 0.18 };
const WOOD: Substance = { hex: 0x4a3a2e, rough: 0.86, metal: 0, vary: 0.25 };
const IRON: Substance = { hex: 0x43403c, rough: 0.5, metal: 0.8, vary: 0.12 };
const BRONZE: Substance = { hex: 0x86703f, rough: 0.42, metal: 0.9, vary: 0.15 };
const WAX: Substance = { hex: 0xd9cba6, rough: 0.45, metal: 0, vary: 0.08 };
const BONE: Substance = { hex: 0x9d937a, rough: 0.72, metal: 0, vary: 0.18 };
const CLOTH: Substance = { hex: 0x502320, rough: 0.95, metal: 0, vary: 0.15 };
const GOLD_CLOTH: Substance = { hex: 0x8a6b3a, rough: 0.85, metal: 0.1, vary: 0.12 };
const RUG: Substance = { hex: 0x4a1d18, rough: 0.95, metal: 0, vary: 0.06 };
const RUG_DARK: Substance = { hex: 0x2c1614, rough: 0.95, metal: 0, vary: 0.06 };
const FLESH: Substance = { hex: 0x3c352e, rough: 0.7, metal: 0, vary: 0.2 };
const SNOW: Substance = { hex: 0xb4b6b2, rough: 0.82, metal: 0, vary: 0.03 };
const CLAY: Substance = { hex: 0x6b4a38, rough: 0.7, metal: 0, vary: 0.15 };

const _color = new Color();

/** Little modelling kit: bevelled blocks, bevelled slabs, lathes and tubes, all with worn edges and per-stone tone. */
class Mason {
  readonly soup = new Soup();
  readonly flames: number[] = [];
  readonly rng: Rng;
  private at = new Matrix4();
  private readonly v = new Vector3();
  private readonly w = new Vector3();

  constructor(seed: number) {
    this.rng = new Rng(seed);
  }

  /** Following shapes are placed relative to this pose. */
  pose(x = 0, y = 0, z = 0, yaw = 0, pitch = 0, roll = 0): this {
    this.at.makeRotationY(yaw).multiply(new Matrix4().makeRotationX(pitch)).multiply(new Matrix4().makeRotationZ(roll)).setPosition(x, y, z);
    return this;
  }

  private put(x: number, y: number, z: number, nx: number, ny: number, nz: number, s: Substance, tone: number): number {
    this.v.set(x, y, z).applyMatrix4(this.at);
    this.w.set(nx, ny, nz).transformDirection(this.at);
    _color.setHex(s.hex).multiplyScalar(tone);
    return this.soup.vertex(this.v.x, this.v.y, this.v.z, this.w.x, this.w.y, this.w.z, s.rough, s.metal, _color.r, _color.g, _color.b);
  }
  private tone(s: Substance): number {
    return 1 + (this.rng.next() * 2 - 1) * s.vary;
  }

  flame(x: number, y: number, z: number): void {
    this.v.set(x, y, z).applyMatrix4(this.at);
    this.flames.push(this.v.x, this.v.y, this.v.z);
  }

  /** Box centred on x, z with its base at y. `chip` pushes corners inwards, `taper` scales the top. */
  block(x: number, y: number, z: number, w: number, h: number, d: number, s: Substance, chip = 0.02, bevel = 0.02, taper = 1): void {
    const tone = this.tone(s);
    const b = Math.min(bevel, w * 0.3, h * 0.3, d * 0.3);
    const ids: number[][] = [];
    for (let c = 0; c < 8; c++) {
      const sx = c & 1 ? 1 : -1, sy = c & 2 ? 1 : -1, sz = c & 4 ? 1 : -1;
      const k = sy > 0 ? taper : 1;
      const cut = Math.min(chip * (this.rng.chance(0.18) ? this.rng.range(1, 3) : this.rng.next()), w * 0.2, h * 0.2, d * 0.2);
      const px = x + sx * (w / 2) * k - sx * cut, py = y + (sy > 0 ? h : 0) - sy * cut, pz = z + sz * (d / 2) * k - sz * cut;
      const edge = tone * 1.12;
      ids.push([
        this.put(px, py - sy * b, pz - sz * b, sx, 0, 0, s, edge),
        this.put(px - sx * b, py, pz - sz * b, 0, sy, 0, s, edge),
        this.put(px - sx * b, py - sy * b, pz, 0, 0, sz, s, edge),
      ]);
    }
    const face = (a: number, e: number, f: number, g: number, axis: number): void => this.soup.quad(ids[a]![axis]!, ids[e]![axis]!, ids[f]![axis]!, ids[g]![axis]!);
    face(1, 3, 7, 5, 0); face(4, 6, 2, 0, 0);
    face(2, 6, 7, 3, 1); face(0, 1, 5, 4, 1);
    face(4, 5, 7, 6, 2); face(1, 0, 2, 3, 2);
    const edge = (a: number, e: number, p: number, q: number, flip: boolean): void => {
      const A = ids[a]!, E = ids[e]!;
      if (flip) this.soup.quad(A[q]!, E[q]!, E[p]!, A[p]!);
      else this.soup.quad(A[p]!, E[p]!, E[q]!, A[q]!);
    };
    // Edges along x join the y and z faces, along y the x and z faces, along z the x and y faces.
    for (const [a, e] of [[0, 1], [2, 3], [4, 5], [6, 7]] as const) edge(a, e, 1, 2, a === 0 || a === 6);
    for (const [a, e] of [[0, 2], [1, 3], [4, 6], [5, 7]] as const) edge(a, e, 2, 0, a === 0 || a === 5);
    for (const [a, e] of [[0, 4], [1, 5], [2, 6], [3, 7]] as const) edge(a, e, 0, 1, a === 0 || a === 3);
    for (let c = 0; c < 8; c++) {
      const odd = ((c & 1) + ((c >> 1) & 1) + ((c >> 2) & 1)) % 2 === 1;
      const [p, q, r] = ids[c] as [number, number, number];
      if (odd) this.soup.tri(p, q, r);
      else this.soup.tri(p, r, q);
    }
  }

  /**
   * Flat stone from an outline (x, z pairs, counter-clockwise from above) with a chamfered top at `y`. Convex, or
   * `strip`: first half outer arc, second half inner arc walked back.
   */
  slab(pts: readonly number[], y: number, thick: number, s: Substance, bevel = 0.012, tilt = 0.006, strip = false): void {
    const n = pts.length / 2;
    let cx = 0, cz = 0;
    for (let i = 0; i < n; i++) {
      cx += pts[i * 2]! / n;
      cz += pts[i * 2 + 1]! / n;
    }
    const tone = this.tone(s);
    const tx = (this.rng.next() - 0.5) * tilt * 2, tz = (this.rng.next() - 0.5) * tilt * 2;
    const top: number[] = [], rim: number[] = [], foot: number[] = [], low: number[] = [];
    const px = (i: number): number => pts[((i + n) % n) * 2]!, pz = (i: number): number => pts[((i + n) % n) * 2 + 1]!;
    for (let i = 0; i < n; i++) {
      const x = px(i), z = pz(i);
      const dx = x - cx, dz = z - cz, len = Math.hypot(dx, dz) || 1;
      const k = 1 - Math.min(0.4, (bevel * 1.4) / len);
      // Outward normal: mean of the two edges that meet here.
      const l0 = Math.hypot(x - px(i - 1), z - pz(i - 1)) || 1, l1 = Math.hypot(px(i + 1) - x, pz(i + 1) - z) || 1;
      const ox = -(z - pz(i - 1)) / l0 - (pz(i + 1) - z) / l1, oz = (x - px(i - 1)) / l0 + (px(i + 1) - x) / l1, ol = Math.hypot(ox, oz) || 1;
      const h = y + dx * tx + dz * tz;
      top.push(this.put(cx + dx * k, h, cz + dz * k, 0, 1, 0, s, tone));
      rim.push(this.put(x, h - bevel, z, (ox / ol) * 0.7, 0.7, (oz / ol) * 0.7, s, tone * 0.8));
      foot.push(this.put(x, h - bevel, z, ox / ol, 0, oz / ol, s, tone * 0.55));
      low.push(this.put(x, y - thick, z, ox / ol, 0, oz / ol, s, tone * 0.35));
    }
    if (strip) for (let i = 0; i + 1 < n / 2; i++) this.soup.quad(top[i]!, top[i + 1]!, top[n - 2 - i]!, top[n - 1 - i]!);
    else for (let i = 1; i + 1 < n; i++) this.soup.tri(top[0]!, top[i]!, top[i + 1]!);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      this.soup.quad(top[i]!, rim[i]!, rim[j]!, top[j]!);
      this.soup.quad(foot[i]!, low[i]!, low[j]!, foot[j]!);
    }
  }
  rectSlab(x0: number, z0: number, x1: number, z1: number, y: number, thick: number, s: Substance, bevel = 0.012, tilt = 0.006): void {
    this.slab([x0, z0, x0, z1, x1, z1, x1, z0], y, thick, s, bevel, tilt);
  }

  /** Solid of revolution. profile = r, y pairs from bottom to top; `wob` makes it uneven. */
  lathe(x: number, z: number, profile: readonly number[], s: Substance, seg = 12, wob = 0.02): void {
    const n = profile.length / 2;
    const tone = this.tone(s);
    const phase = this.rng.range(0, 6);
    for (let k = 0; k + 1 < n; k++) {
      const r0 = profile[k * 2]!, y0 = profile[k * 2 + 1]!, r1 = profile[k * 2 + 2]!, y1 = profile[k * 2 + 3]!;
      const len = Math.hypot(r1 - r0, y1 - y0) || 1;
      const nr = (y1 - y0) / len, ny = (r0 - r1) / len;
      const ring: number[] = [];
      for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * Math.PI * 2;
        const c = Math.cos(a), q = Math.sin(a);
        const m = 1 + Math.sin(a * 3 + phase) * wob + Math.sin(a * 7 + phase * 2) * wob * 0.5;
        ring.push(this.put(x + c * r0 * m, y0, z + q * r0 * m, c * nr, ny, q * nr, s, tone), this.put(x + c * r1 * m, y1, z + q * r1 * m, c * nr, ny, q * nr, s, tone));
      }
      for (let i = 0; i < seg; i++) this.soup.quad(ring[i * 2]!, ring[i * 2 + 1]!, ring[i * 2 + 3]!, ring[i * 2 + 2]!);
    }
  }
  post(x: number, z: number, r: number, y0: number, y1: number, s: Substance, seg = 6, top = r): void {
    this.lathe(x, z, [r, y0, top, y1, 0, y1], s, seg, 0.03);
  }
  /** Tapered bar between two points. */
  bar(ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number, s: Substance, seg = 6, r2 = r): void {
    const keep = this.at.clone();
    const dir = new Vector3(bx - ax, by - ay, bz - az);
    const len = dir.length();
    const turn = new Matrix4().makeRotationY(Math.atan2(dir.x, dir.z)).multiply(new Matrix4().makeRotationX(Math.acos(Math.min(1, Math.max(-1, dir.y / len)))));
    this.at = keep.clone().multiply(new Matrix4().makeTranslation(ax, ay, az)).multiply(turn);
    this.lathe(0, 0, [r, 0, r2, len, 0, len], s, seg, 0.04);
    this.at = keep;
  }
  /** Lumpy ball: rocks, skulls, snow. */
  lump(x: number, y: number, z: number, rx: number, ry: number, rz: number, s: Substance, rough = 0.18, seg = 9): void {
    const tone = this.tone(s);
    const rows = Math.max(4, Math.round(seg * 0.6));
    const seed = this.rng.range(0, 50);
    const ids: number[] = [];
    const r = (a: number, b: number): number => 1 + rough * (Math.sin(a * 2 + seed) * Math.cos(b * 3 + seed * 1.7) + 0.6 * Math.sin(a * 5 + b * 4 + seed * 2.3));
    for (let j = 0; j <= rows; j++) {
      const b = (j / rows) * Math.PI;
      for (let i = 0; i <= seg; i++) {
        const a = ((i % seg) / seg) * Math.PI * 2;
        const nx = Math.sin(b) * Math.cos(a), ny = Math.cos(b), nz = Math.sin(b) * Math.sin(a);
        const k = r(a, b);
        ids.push(this.put(x + nx * rx * k, y + ny * ry * k, z + nz * rz * k, nx / rx, ny / ry, nz / rz, s, tone * (0.85 + ny * 0.15)));
      }
    }
    const w = seg + 1;
    for (let j = 0; j < rows; j++) for (let i = 0; i < seg; i++) this.soup.quad(ids[j * w + i]!, ids[j * w + i + 1]!, ids[(j + 1) * w + i + 1]!, ids[(j + 1) * w + i]!);
  }

  /** Broken rock: a ball cut by random planes, shaded flat. */
  boulder(x: number, y: number, z: number, rx: number, ry: number, rz: number, s: Substance): void {
    const ROWS = 9, SEG = 14;
    const tone = this.tone(s);
    const cuts = Array.from({ length: 13 }, () => {
      const up = this.rng.range(-0.7, 1), a = this.rng.range(0, Math.PI * 2), r = Math.sqrt(1 - up * up);
      return [Math.cos(a) * r, up, Math.sin(a) * r, this.rng.range(0.66, 0.92)] as const;
    });
    const at = (j: number, i: number): Vector3 => {
      const b = (j / ROWS) * Math.PI, a = ((i % SEG) / SEG) * Math.PI * 2;
      const dx = Math.sin(b) * Math.cos(a), dy = Math.cos(b), dz = Math.sin(b) * Math.sin(a);
      let r = 1;
      for (const [cx, cy, cz, d] of cuts) {
        const f = dx * cx + dy * cy + dz * cz;
        if (f > 0.01) r = Math.min(r, d / f);
      }
      return new Vector3(x + dx * rx * r, y + dy * ry * r, z + dz * rz * r);
    };
    const e = new Vector3(), n = new Vector3();
    const face = (p: Vector3, q: Vector3, t: Vector3): void => {
      n.subVectors(q, p).cross(e.subVectors(t, p));
      if (n.lengthSq() < 1e-10) return;
      n.normalize();
      const k = tone * (0.92 + this.rng.next() * 0.16);
      this.soup.tri(this.put(p.x, p.y, p.z, n.x, n.y, n.z, s, k), this.put(q.x, q.y, q.z, n.x, n.y, n.z, s, k), this.put(t.x, t.y, t.z, n.x, n.y, n.z, s, k));
    };
    for (let j = 0; j < ROWS; j++) {
      for (let i = 0; i < SEG; i++) {
        const p = at(j, i), q = at(j, i + 1), t = at(j + 1, i + 1), u = at(j + 1, i);
        face(p, q, t);
        face(p, t, u);
      }
    }
  }

  /** Heap that runs out flat at its rim: drifts, graves, ash. */
  mound(rx: number, h: number, rz: number, s: Substance, rough = 0.2): void {
    const RINGS = 9, SEG = 22;
    const phase = this.rng.range(0, 6);
    const height = (x: number, z: number): number => {
      const a = Math.atan2(z, x), r = Math.hypot(x, z) / (1 + rough * (Math.sin(a * 2 + phase) * 0.5 + Math.sin(a * 5 + phase * 2) * 0.22));
      const t = Math.max(0, 1 - r * r);
      return h * t * t * (1 + rough * Math.sin(x * 4 + phase) * Math.cos(z * 3.1 + phase)) - 0.05 * (1 - t);
    };
    const E = 0.02;
    const at = (u: number, a: number): number => {
      const x = Math.cos(a) * u, z = Math.sin(a) * u;
      const gx = (height(x + E, z) - height(x - E, z)) / (2 * E * rx), gz = (height(x, z + E) - height(x, z - E)) / (2 * E * rz);
      return this.put(x * rx, height(x, z), z * rz, -gx, 1, -gz, s, 1);
    };
    const ids: number[] = [];
    for (let j = 0; j <= RINGS; j++) for (let i = 0; i <= SEG; i++) ids.push(at((j / RINGS) * 1.12, (i / SEG) * Math.PI * 2));
    const w = SEG + 1;
    for (let j = 0; j < RINGS; j++) for (let i = 0; i < SEG; i++) this.soup.quad(ids[j * w + i]!, ids[j * w + i + 1]!, ids[(j + 1) * w + i + 1]!, ids[(j + 1) * w + i]!);
  }

  /** Coursed masonry between x0..x1, open where `open(x, y)` is true, crumbling above `top(x)`. */
  masonry(x0: number, x1: number, h: number, d: number, s: Substance, top: (x: number) => number = () => h, open: (x: number, y: number) => boolean = () => false): void {
    const course = 0.42;
    const rows = Math.round(h / course);
    for (let r = 0; r < rows; r++) {
      const y = (r * h) / rows, ch = h / rows - 0.015;
      let x = x0;
      let odd = r % 2 === 1;
      while (x < x1 - 0.05) {
        let w = odd ? this.rng.range(0.32, 0.5) : this.rng.range(0.6, 0.95);
        odd = false;
        if (x + w > x1 - 0.3) w = x1 - x;
        const mx = x + w / 2;
        if (!open(mx, y + ch / 2) && y + ch * 0.6 < top(mx)) {
          const deep = d - this.rng.range(0, 0.06);
          this.block(mx, y, 0, w - 0.015, ch, deep, s, 0.018, 0.022);
        }
        x += w;
      }
    }
  }
  candle(x: number, y: number, z: number, h: number, r = 0.028): void {
    this.lathe(x, z, [r * 1.5, y, r, y + 0.02, r * 0.95, y + h, 0, y + h - 0.004], WAX, 7, 0.05);
    this.flame(x, y + h, z);
  }
  candles(count: number, w: number, d: number, y: number, tall = 0.22): void {
    for (let i = 0; i < count; i++) this.candle(this.rng.range(-w / 2, w / 2), y, this.rng.range(-d / 2, d / 2), tall * this.rng.range(0.3, 1), this.rng.range(0.022, 0.034));
  }
}

const pointed = (half: number, spring: number, rise: number) => (x: number, y: number): boolean => {
  const k = Math.abs(x) / half;
  return k < 1 && y < spring + rise * Math.sqrt(1 - k * k * 0.98) * (1 - k * 0.25);
};

function hashId(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return h >>> 0;
}

function floorTiles(m: Mason, n: number, s: Substance, missing: number): void {
  const c = 2 / n;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = -1 + i * c, z = -1 + j * c, g = 0.008;
      const sunk = m.rng.chance(missing) ? -0.035 : 0;
      m.rectSlab(x + g, z + g, x + c - g, z + c - g, sunk + (m.rng.next() - 0.5) * 0.012, 0.12, sunk ? DARK_STONE : s);
    }
  }
}
/** Square slabs turned by 45 degrees: diamonds with 1 m diagonals, cut at the module border. */
function floorDiamonds(m: Mason, s: Substance): void {
  const clip = (pts: number[]): number[] => {
    let cur = pts;
    for (const [axis, sign] of [[0, 1], [0, -1], [1, 1], [1, -1]] as const) {
      const next: number[] = [];
      for (let i = 0; i < cur.length; i += 2) {
        const j = (i + 2) % cur.length;
        const a = cur[i + axis]! * sign, b = cur[j + axis]! * sign, edge = 0.994;
        if (a <= edge) next.push(cur[i]!, cur[i + 1]!);
        if (a <= edge !== b <= edge) {
          const t = (edge - a) / (b - a);
          next.push(cur[i]! + (cur[j]! - cur[i]!) * t, cur[i + 1]! + (cur[j + 1]! - cur[i + 1]!) * t);
        }
      }
      cur = next;
    }
    return cur;
  };
  for (let j = 0; j <= 4; j++) {
    for (let i = 0; i <= 4; i++) {
      if ((i + j) % 2 === 1) continue;
      const x = -1 + i * 0.5, z = -1 + j * 0.5, r = 0.488;
      const pts = clip([x - r, z, x, z + r, x + r, z, x, z - r]);
      if (pts.length >= 6) m.slab(pts, (m.rng.next() - 0.5) * 0.014, 0.12, s);
    }
  }
}
function ringSlabs(m: Mason, r0: number, r1: number, a0: number, a1: number, n: number, y: number, thick: number, s: Substance, arc = 3): void {
  for (let i = 0; i < n; i++) {
    const g = 0.012 / ((r0 + r1) / 2 + 0.1);
    const b0 = a0 + ((a1 - a0) * i) / n + g, b1 = a0 + ((a1 - a0) * (i + 1)) / n - g;
    const pts: number[] = [];
    for (let k = 0; k <= arc; k++) pts.push(Math.sin(b0 + ((b1 - b0) * k) / arc) * (r1 - 0.008), Math.cos(b0 + ((b1 - b0) * k) / arc) * (r1 - 0.008));
    if (r0 > 0.02) for (let k = arc; k >= 0; k--) pts.push(Math.sin(b0 + ((b1 - b0) * k) / arc) * (r0 + 0.008), Math.cos(b0 + ((b1 - b0) * k) / arc) * (r0 + 0.008));
    else pts.push(0, 0);
    m.slab(pts, y + (m.rng.next() - 0.5) * 0.01, thick, s, 0.012, 0.004, r0 > 0.02);
  }
}
function arenaWedge(m: Mason): void {
  const a = Math.PI / 12;
  const rings = [2, 3, 3.9, 4.1, 5.3, 6.6, 7.9, 8.1, 9.4, 10.7, 11.9, 12.1, 13];
  for (let k = 0; k + 1 < rings.length; k++) {
    const r0 = rings[k]!, r1 = rings[k + 1]!;
    const inlay = r1 - r0 < 0.3;
    ringSlabs(m, r0, r1, -a, a, inlay ? 2 : Math.max(2, Math.round(r1 * 0.55)), 0, 0.33, inlay ? BRONZE : DROWNED, 4);
  }
}
function pillarShaft(m: Mason, top: number, s: Substance): void {
  m.block(0, 0, 0, 2.3, 0.35, 2.3, s, 0.04, 0.05);
  m.lathe(0, 0, [1.05, 0.35, 1.05, 0.55, 0.9, 0.7, 0.86, 0.9, 0.7, 0.92], s, 16, 0.01);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + 0.39;
    m.lathe(Math.cos(a) * 0.56, Math.sin(a) * 0.56, [0.22, 0.9, 0.2, 1, 0.2, top - m.rng.next() * 0.4, 0, top - 0.1], s, 8, 0.02);
  }
  m.lathe(0, 0, [0.58, 0.9, 0.58, top, 0, top + 0.05], s, 12, 0.02);
}
function gargoylePlinth(m: Mason, headless: boolean): void {
  m.block(0, 0, 0, 2.1, 0.25, 2.1, STONE, 0.04, 0.04);
  m.block(0, 0.25, 0, 1.7, 0.6, 1.7, STONE, 0.03, 0.04);
  // Hooded ringer: robe, shoulders, bowed cowl and the bell held in front.
  m.lathe(0, 0, [0.55, 0.85, 0.5, 1.3, 0.4, 2, 0.46, 2.45, 0.36, 2.75, 0.14, 2.9, 0, 2.92], DARK_STONE, 14, 0.07);
  if (!headless) {
    m.lump(0, 3.12, 0.06, 0.24, 0.32, 0.27, DARK_STONE, 0.06, 10);
    m.lump(0, 3.05, 0.2, 0.13, 0.17, 0.12, { ...DARK_STONE, hex: 0x14140f }, 0.02, 8);
  }
  m.bar(-0.42, 2.5, 0.05, -0.1, 1.85, 0.45, 0.13, DARK_STONE, 8, 0.09);
  m.bar(0.42, 2.5, 0.05, 0.1, 1.85, 0.45, 0.13, DARK_STONE, 8, 0.09);
  m.lathe(0, 0.5, [0.24, 1.4, 0.2, 1.5, 0.13, 1.7, 0.06, 1.8, 0, 1.82], BRONZE, 12, 0);
}
function deadTree(m: Mason, h: number, reach: number): void {
  const grow = (x: number, y: number, z: number, dx: number, dy: number, dz: number, len: number, r: number, depth: number): void => {
    const ex = x + dx * len, ey = y + dy * len, ez = z + dz * len;
    m.bar(x, y, z, ex, ey, ez, r, WOOD, depth > 1 ? 7 : 5, r * 0.62);
    if (depth === 0) return;
    const forks = depth > 2 ? 3 : 2;
    for (let i = 0; i < forks; i++) {
      const a = m.rng.range(0, Math.PI * 2), spread = m.rng.range(0.45, 0.95);
      let nx = dx + Math.cos(a) * spread, ny = dy + m.rng.range(-0.15, 0.3), nz = dz + Math.sin(a) * spread;
      const k = Math.hypot(nx, ny, nz);
      nx /= k; ny /= k; nz /= k;
      grow(ex, ey, ez, nx, ny, nz, len * m.rng.range(0.6, 0.8), r * 0.6, depth - 1);
    }
  };
  grow(0, -0.1, 0, 0.08, 0.99, 0.05, h * 0.36, reach * 0.055, 4);
  for (let i = 0; i < 5; i++) {
    const a = i * 1.3 + 0.4;
    m.bar(Math.cos(a) * 0.08, 0.25, Math.sin(a) * 0.08, Math.cos(a) * 0.65, -0.05, Math.sin(a) * 0.65, 0.12, WOOD, 6, 0.04);
  }
}
function rubble(m: Mason, w: number, d: number, h: number, n: number, s: Substance): void {
  for (let i = 0; i < n; i++) {
    const a = m.rng.range(0, 6.28), r = Math.sqrt(m.rng.next());
    const x = Math.cos(a) * r * w * 0.42, z = Math.sin(a) * r * d * 0.42;
    const size = m.rng.range(0.25, 0.6) * h * (1.35 - r);
    m.pose(x, h * 0.35 * (1 - r) * m.rng.next(), z, m.rng.range(0, 3), m.rng.range(-0.5, 0.5), m.rng.range(-0.4, 0.4));
    m.block(0, -0.05, 0, size * 1.7, size, size * 1.3, s, size * 0.12, size * 0.1);
  }
  m.pose();
}
/** A fallen pilgrim on his side: robe, bent legs, arms thrown out, cowl. Lies along x. */
function corpse(m: Mason, w: number): void {
  const k = w / 1.8;
  const robe = { ...FLESH, hex: 0x332d29 }, skin = { ...BONE, hex: 0x6d6353 };
  const limb = (x0: number, z0: number, x1: number, z1: number, x2: number, z2: number, r: number, s: Substance): void => {
    m.bar(x0 * k, 0.12, z0, x1 * k, 0.1, z1, r, s, 7, r * 0.8);
    m.lump(x1 * k, 0.09, z1, r, r * 0.9, r, s, 0.05, 7);
    m.bar(x1 * k, 0.09, z1, x2 * k, 0.05, z2, r * 0.8, s, 7, r * 0.55);
  };
  const lean = m.rng.range(-0.06, 0.06);
  m.lump(-0.3 * k, 0.12, lean, 0.3 * k, 0.15, 0.2, robe, 0.08, 11);
  m.lump(0.05 * k, 0.1, 0.02, 0.26 * k, 0.13, 0.18, robe, 0.1, 11);
  m.lump(0.05 * k, 0.02, 0.06, 0.5 * k, 0.05, 0.33, { ...robe, hex: 0x2a2522 }, 0.16, 13);
  limb(0.2, 0.06, 0.52, 0.2, 0.86, 0.1, 0.075, robe);
  limb(0.2, -0.05, 0.5, -0.12, 0.8, -0.24, 0.075, robe);
  limb(-0.45, 0.14, -0.34, 0.34, -0.55, 0.42, 0.05, robe);
  limb(-0.48, -0.13, -0.7, -0.3, -0.52, -0.4, 0.05, robe);
  for (const [x, z] of [[-0.58, 0.42], [-0.49, -0.41]] as const) m.lump(x * k, 0.045, z, 0.045, 0.03, 0.04, skin, 0.05, 6);
  m.lump(-0.68 * k, 0.11, lean + 0.02, 0.13, 0.12, 0.11, robe, 0.06, 9);
  m.lump(-0.74 * k, 0.12, lean + 0.05, 0.075, 0.085, 0.075, skin, 0.05, 8);
}
function fence(m: Mason, bent: number): void {
  for (let i = 0; i < 9; i++) {
    const x = -0.95 + i * 0.2375, lean = bent * Math.sin(i * 0.9) * 0.16, h = 1.35 - bent * m.rng.next() * 0.4;
    m.bar(x, 0, 0, x + lean * 0.6, h, lean, 0.016, IRON, 5);
    m.bar(x + lean * 0.6, h, lean, x + lean * 0.65, h + 0.1, lean, 0.03, IRON, 4, 0.002);
  }
  for (const y of [0.22, 1.12]) m.bar(-1, y, 0, 1, y - bent * 0.12, bent * 0.06, 0.02, IRON, 5);
}
function cage(m: Mason, r: number, y0: number, y1: number, bars: number): void {
  for (let i = 0; i < bars; i++) {
    const a = (i / bars) * Math.PI * 2;
    m.bar(Math.cos(a) * r, y0, Math.sin(a) * r, Math.cos(a) * r, y1, Math.sin(a) * r, 0.015, IRON, 4);
  }
  for (const y of [y0, (y0 + y1) / 2, y1]) m.lathe(0, 0, [r - 0.02, y, r + 0.02, y, r + 0.02, y + 0.03, r - 0.02, y + 0.03, r - 0.02, y], IRON, 12, 0);
}

type Recipe = (m: Mason, w: number, d: number, h: number) => void;
const rim: Recipe = (m, w) => {
  for (let i = 0; i < 5; i++) if (m.rng.chance(0.8)) m.block(-w / 2 + (i + 0.5) * (w / 5), -0.35, 0, w / 5 - 0.03, m.rng.range(0.5, 0.95), 0.9, DROWNED, 0.05, 0.06);
};
const wall = (h: number, d: number, crumble = 0): Recipe => (m, w) => {
  const seed = m.rng.range(0, 9);
  m.masonry(-w / 2, w / 2, h, d - 0.08, STONE, (x) => h + 0.2 - crumble * (0.5 + 0.5 * Math.sin(x * 1.9 + seed) + m.rng.next() * 0.25));
  m.block(0, 0, 0, w - 0.01, 0.35, d, DARK_STONE, 0.02, 0.05);
  if (!crumble && h > 3) m.block(0, h - 0.22, 0, w - 0.01, 0.22, d, DARK_STONE, 0.02, 0.05);
};
const arch = (broken: boolean): Recipe => (m, w, d) => {
  const open = pointed(1.4, 2.5, 1.7);
  m.masonry(-w / 2, w / 2, broken ? 4.4 : 5, d - 0.1, STONE, broken ? (x) => 4.5 - Math.max(0, x + 0.3) * 0.9 : undefined, (x, y) => open(x, y) || (broken && x > 0.4 && x < 1.35 && y > 2.6));
  for (const side of [-1, 1]) {
    m.block(side * 1.7, 0, 0, 0.6, 0.4, d, DARK_STONE, 0.02, 0.04);
    m.lathe(side * 1.43, d / 2 - 0.12, [0.1, 0.4, 0.09, 0.5, 0.09, 2.4, 0.15, 2.5, 0.15, 2.62, 0, 2.62], STONE, 8, 0.02);
  }
};

/** Longest prefix wins, so variants share a recipe. */
const RECIPES: Readonly<Record<string, Recipe>> = {
  floor_tile: (m) => floorTiles(m, 6, STONE, 0.05),
  floor_slab: (m) => floorDiamonds(m, STONE),
  floor_cobble: (m) => {
    const n = 12, c = 2 / n;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const x = -1 + (i + 0.5 + (j % 2 ? 0.25 : -0.25)) * c, z = -1 + (j + 0.5) * c, r = c * m.rng.range(0.5, 0.62);
        const pts: number[] = [];
        for (let k = 0; k < 6; k++) pts.push(Math.min(1, Math.max(-1, x + Math.sin((k / 6) * 6.283) * r * m.rng.range(0.85, 1.1))), Math.min(1, Math.max(-1, z + Math.cos((k / 6) * 6.283) * r)));
        m.slab(pts, (m.rng.next() - 0.6) * 0.03, 0.1, { ...STONE, hex: 0x66645a, vary: 0.32 }, 0.03, 0.05);
      }
    }
    m.block(0, -0.15, 0, 2, 0.09, 2, { ...DARK_STONE, hex: 0x37332a }, 0, 0.001);
  },
  floor_border: (m) => { for (let i = 0; i < 4; i++) m.rectSlab(-1 + i * 0.5 + 0.008, -0.24, -0.5 + i * 0.5 - 0.008, 0.24, (m.rng.next() - 0.5) * 0.01, 0.14, DARK_STONE, 0.02); },
  floor_border_corner: (m) => m.rectSlab(-0.24, -0.24, 0.24, 0.24, 0, 0.14, DARK_STONE, 0.02),
  floor_medallion: (m) => {
    ringSlabs(m, 0, 0.45, 0, 6.283, 6, 0, 0.14, DARK_STONE);
    ringSlabs(m, 0.45, 0.55, 0, 6.283, 6, 0.004, 0.14, BRONZE);
    ringSlabs(m, 0.55, 1.3, 0, 6.283, 12, 0, 0.14, STONE);
    ringSlabs(m, 1.3, 1.42, 0, 6.283, 12, 0.004, 0.14, BRONZE);
    ringSlabs(m, 1.42, 1.98, 0, 6.283, 18, 0, 0.14, DARK_STONE);
  },
  floor_tomb: (m) => {
    m.rectSlab(-0.42, -1.09, 0.42, 1.09, -0.03, 0.12, DARK_STONE, 0.01, 0);
    for (const x of [-0.37, 0.37]) m.rectSlab(x - 0.05, -1.09, x + 0.05, 1.09, 0.005, 0.1, STONE, 0.012, 0);
    for (const z of [-1.04, 1.04]) m.rectSlab(-0.32, z - 0.05, 0.32, z + 0.05, 0.005, 0.1, STONE, 0.012, 0);
    m.rectSlab(-0.05, -0.75, 0.05, 0.75, -0.01, 0.05, STONE, 0.012, 0);
    m.rectSlab(-0.22, -0.42, 0.22, -0.32, -0.008, 0.05, STONE, 0.012, 0);
  },
  floor_grate: (m) => {
    for (const k of [-0.46, 0.46]) {
      m.rectSlab(k - 0.04, -0.5, k + 0.04, 0.5, 0.005, 0.1, IRON, 0.01, 0);
      m.rectSlab(-0.42, k - 0.04, 0.42, k + 0.04, 0.005, 0.1, IRON, 0.01, 0);
    }
    for (let i = 0; i < 6; i++) m.bar(-0.35 + i * 0.14, -0.02, -0.42, -0.35 + i * 0.14, -0.02, 0.42, 0.02, IRON, 5);
    m.block(0, -0.15, 0, 0.9, 0.05, 0.9, { ...IRON, hex: 0x050505, metal: 0 }, 0, 0.001);
  },
  arena_wedge: (m) => arenaWedge(m),
  arena_center: (m) => {
    ringSlabs(m, 0, 0.7, 0, 6.283, 6, 0, 0.18, DROWNED);
    ringSlabs(m, 0.7, 0.86, 0, 6.283, 6, 0.004, 0.18, BRONZE);
    ringSlabs(m, 0.86, 1.98, 0, 6.283, 12, 0, 0.18, DROWNED);
  },
  arena_rim: rim, arena_rim_b: rim, arena_rim_c: rim,
  wall_4: wall(5, 0.6), wall_2: wall(5, 0.6), wall_low: wall(1.1, 0.6, 0.6), wall_ruin: wall(3.2, 0.6, 1.6), wall_ruin_b: wall(2.4, 0.6, 1.5),
  wall_corner: (m) => { m.masonry(-0.4, 0.4, 5, 0.8, STONE); m.block(0, 0, 0, 0.9, 0.5, 0.9, DARK_STONE, 0.03, 0.05); m.block(0, 4.85, 0, 0.9, 0.35, 0.9, DARK_STONE, 0.03, 0.06); },
  wall_end: (m) => { m.masonry(-0.33, 0.33, 5, 0.7, STONE); m.block(0, 0, 0, 0.7, 0.4, 0.8, DARK_STONE, 0.03, 0.05); },
  wall_niche: (m, w, d) => {
    const open = pointed(0.75, 2, 1);
    m.masonry(-w / 2, w / 2, 5, d - 0.1, STONE, undefined, (x, y) => y > 0.6 && open(x, y));
    m.block(0, 0.4, -d / 2 + 0.1, 1.7, 3, 0.15, DARK_STONE, 0.01, 0.02);
    m.block(0, 0.4, 0, 1.6, 0.2, d, DARK_STONE, 0.02, 0.04);
    m.candles(5, 1, 0.3, 0.6);
  },
  wall_window: (m, w, d) => {
    const open = pointed(0.7, 3.1, 1.1);
    m.masonry(-w / 2, w / 2, 5, d - 0.06, STONE, undefined, (x, y) => y > 1 && open(x, y));
    for (const x of [-0.25, 0.25]) m.bar(x, 1, 0, x, 4, 0, 0.03, IRON, 5);
    for (const y of [1.8, 2.6, 3.4]) m.bar(-0.7, y, 0, 0.7, y, 0, 0.025, IRON, 5);
  },
  arch_4: arch(false), arch_broken: arch(true), gate_frame: arch(false),
  gate_grille: (m) => {
    for (let i = 0; i < 9; i++) { m.bar(-1.3 + i * 0.325, 0.12, 0, -1.3 + i * 0.325, 4, 0, 0.032, IRON, 6); m.bar(-1.3 + i * 0.325, 0.12, 0, -1.3 + i * 0.325, 0, 0, 0.05, IRON, 5, 0.004); }
    for (let i = 0; i < 6; i++) m.block(0, 0.4 + i * 0.65, 0, 2.75, 0.07, 0.05, IRON, 0.004, 0.01);
  },
  gate_leaf: (m) => { for (let i = 0; i < 5; i++) m.block(-0.54 + i * 0.27, 0, 0, 0.26, 3.4, 0.08, WOOD, 0.01, 0.012); for (const y of [0.5, 1.7, 2.9]) m.block(0, y, 0.05, 1.3, 0.12, 0.04, IRON, 0.004, 0.01); },
  pillar: (m) => { pillarShaft(m, 5.3, STONE); m.lathe(0, 0, [0.78, 5.1, 0.85, 5.3, 1, 5.5, 1.05, 6, 0, 6], STONE, 16, 0.01); },
  pillar_slim: (m) => { m.block(0, 0, 0, 1.05, 0.3, 1.05, STONE, 0.02, 0.04); m.lathe(0, 0, [0.42, 0.3, 0.32, 0.5, 0.29, 4.3, 0.4, 4.5, 0.5, 4.8, 0.5, 5, 0, 5], STONE, 12, 0.015); },
  pillar_broken_a: (m) => pillarShaft(m, 2.5, STONE), pillar_broken_b: (m) => pillarShaft(m, 1.4, STONE), pillar_broken_c: (m) => pillarShaft(m, 1.4, STONE),
  pillar_drum: (m) => { m.pose(0, 0.62, -0.5, 0.3, Math.PI / 2); m.lathe(0, 0, [0, 0, 0.6, 0, 0.62, 0.06, 0.62, 1, 0.58, 1.06, 0, 1.04], STONE, 14, 0.03); m.pose(); },
  stair_side: (m, w, d) => { for (let i = 0; i < 5; i++) m.block(0, 0, -d / 2 + 0.3 + i * 0.6, w, 1.9 - i * 0.32, 0.58, DARK_STONE, 0.02, 0.03); },
  stair: (m, w, d) => { for (let i = 0; i < 10; i++) m.block(0, 0, d / 2 - 0.15 - i * 0.3, w - 0.02, 0.15 * (i + 1), 0.32, STONE, 0.02, 0.025); },
  railing_stone: (m) => { m.block(0, 0.84, 0, 2, 0.16, 0.25, STONE, 0.02, 0.03); m.block(0, 0, 0, 2, 0.12, 0.25, STONE, 0.02, 0.03); for (let i = 0; i < 5; i++) m.lathe(-0.8 + i * 0.4, 0, [0.09, 0.1, 0.06, 0.25, 0.1, 0.45, 0.06, 0.7, 0.09, 0.86], STONE, 8, 0.02); },
  railing_timber: (m) => { for (const x of [-0.92, 0, 0.92]) m.block(x, 0, 0, 0.12, 1.1, 0.12, WOOD, 0.01, 0.015); m.block(0, 0.9, 0, 2, 0.1, 0.07, WOOD, 0.01, 0.012); m.bar(-0.9, 0.15, 0, 0, 0.85, 0, 0.04, WOOD, 5); m.bar(0.9, 0.15, 0, 0, 0.85, 0, 0.04, WOOD, 5); },
  cornice_broken: (m) => { m.block(-0.6, 0, 0, 2.7, 0.7, 0.9, DARK_STONE, 0.08, 0.08); m.block(-0.9, 0.7, 0, 2, 0.5, 0.7, DARK_STONE, 0.1, 0.08); m.block(1.4, 0, 0.1, 1, 0.45, 0.7, DARK_STONE, 0.1, 0.07); },
  finial: (m) => m.lathe(0, 0, [0.25, 0, 0.25, 0.2, 0.14, 0.32, 0.12, 0.6, 0.2, 0.75, 0.1, 0.9, 0.03, 1.55, 0, 1.6], DARK_STONE, 8, 0.03),
  buttress: (m) => { m.block(0, 0, 0, 1.15, 2, 2.15, STONE, 0.03, 0.06); m.block(0, 2, -0.3, 1.05, 1.8, 1.5, STONE, 0.03, 0.06, 0.92); m.block(0, 3.8, -0.55, 0.95, 1.7, 0.95, STONE, 0.03, 0.06, 0.7); },
  facade: (m, w, _d, h) => {
    const door = pointed(1.5, 2.8, 1.9), rose = (x: number, y: number): boolean => x * x + (y - 7.2) ** 2 < 1.6 || (Math.abs(Math.abs(x) - 3.6) < 0.5 && y > 3 && y < 6.6);
    m.masonry(-w / 2, w / 2, h, 1.1, STONE, (x) => h - Math.abs(x) * 0.75 + Math.sin(x * 3) * 0.3, (x, y) => door(x, y) || rose(x, y));
    m.block(0, 0, -0.7, w - 1, 6.5, 0.3, { ...DARK_STONE, hex: 0x0a0a08 }, 0, 0.01);
    for (const x of [-5.6, -2.3, 2.3, 5.6]) { m.block(x, 0, 0.5, 0.9, 5, 1.2, DARK_STONE, 0.04, 0.07, 0.94); m.block(x, 5, 0.4, 0.7, 2.6, 0.8, DARK_STONE, 0.04, 0.07, 0.75); m.lathe(x, 0.4, [0.3, 7.6, 0.02, 9.4, 0, 9.4], DARK_STONE, 6, 0.02); }
  },
  cliff: (m, w, d, h) => {
    for (let i = 0; i < 11; i++) {
      const y = m.rng.range(0, h * 0.72), x = m.rng.range(-w * 0.36, w * 0.36);
      m.lump(x, y + h * 0.12, m.rng.range(-0.5, 0.1), w * m.rng.range(0.14, 0.24), h * m.rng.range(0.16, 0.26), d * m.rng.range(0.24, 0.42), ROCK, 0.2, 10);
    }
  },
  rock: (m, w, d, h) => { m.boulder(0, h * 0.34, 0, w * 0.52, h * 0.78, d * 0.52, ROCK); m.boulder(w * 0.24, h * 0.18, d * 0.2, w * 0.27, h * 0.42, d * 0.28, ROCK); m.boulder(-w * 0.3, h * 0.08, d * 0.24, w * 0.17, h * 0.24, d * 0.2, ROCK); },
  snow_drift: (m, w, d, h) => m.mound(w * 0.5, h * 0.85, d * 0.5, SNOW),
  statue_ringer: (m) => gargoylePlinth(m, false), statue_headless: (m) => gargoylePlinth(m, true),
  sarcophagus: (m) => { m.block(0, 0, 0, 2.3, 0.16, 1, DARK_STONE, 0.02, 0.03); m.block(0, 0.16, 0, 2.1, 0.75, 0.85, STONE, 0.02, 0.03); m.block(0, 0.93, 0, 2.3, 0.2, 1, STONE, 0.03, 0.06, 0.93); m.block(0.1, 1.12, 0, 1.4, 0.06, 0.1, DARK_STONE, 0.005, 0.02); m.block(0.45, 1.12, 0, 0.1, 0.06, 0.5, DARK_STONE, 0.005, 0.02); },
  sarcophagus_open: (m) => { m.block(0, 0, 0, 2.3, 0.16, 1, DARK_STONE, 0.02, 0.03); m.block(0, 0.16, 0.36, 2.1, 0.75, 0.13, STONE); m.block(0, 0.16, -0.36, 2.1, 0.75, 0.13, STONE); m.block(-1, 0.16, 0, 0.13, 0.75, 0.6, STONE); m.block(1, 0.16, 0, 0.13, 0.75, 0.6, STONE); m.pose(0.3, 0.42, 0.72, 0.16, 0.95); m.block(0, 0, 0, 2.3, 0.2, 1, STONE, 0.03, 0.05); m.pose(); },
  altar: (m) => { m.block(0, 0, 0, 2.4, 0.2, 1.05, DARK_STONE, 0.02, 0.03); m.block(0, 0.2, 0, 2.1, 0.7, 0.8, STONE, 0.02, 0.03); m.block(0, 0.9, 0, 2.6, 0.17, 1.2, STONE, 0.02, 0.03); m.block(0, 0.55, 0.42, 0.8, 0.52, 0.02, CLOTH, 0, 0.004); m.block(0, 1.07, 0, 0.8, 0.015, 1.18, CLOTH, 0, 0.004); m.pose(-0.95, 1.07, 0); m.candles(5, 0.45, 0.6, 0); m.pose(0.95, 1.07, 0); m.candles(5, 0.45, 0.6, 0); m.pose(); },
  dais: (m) => { for (let i = 0; i < 3; i++) m.block(0, i * 0.15, -i * 0.15, 5 - i * 0.6, 0.15, 3.4 - i * 0.6, i % 2 ? DARK_STONE : STONE, 0.02, 0.03); },
  pew: (m) => { m.block(0, 0.42, 0.05, 2.1, 0.06, 0.42, WOOD, 0.01, 0.012); m.block(0, 0.45, -0.22, 2.1, 0.5, 0.05, WOOD, 0.01, 0.012); for (const x of [-1.02, 1.02]) m.block(x, 0, 0, 0.08, 0.95, 0.56, WOOD, 0.01, 0.02); },
  pew_broken: (m) => { m.pose(-0.2, 0, 0, 0.12, 0, 0.3); m.block(0, 0.3, 0.05, 1.5, 0.06, 0.42, WOOD, 0.02, 0.012); m.block(-0.6, 0, 0, 0.08, 0.75, 0.55, WOOD, 0.01, 0.02); m.pose(0.5, 0, 0.2, -0.5); m.block(0, 0.02, 0, 1.2, 0.05, 0.4, WOOD, 0.03, 0.012); m.pose(); },
  brazier: (m) => { for (let i = 0; i < 3; i++) { const a = i * 2.094; m.bar(Math.cos(a) * 0.32, 0, Math.sin(a) * 0.32, Math.cos(a) * 0.14, 0.85, Math.sin(a) * 0.14, 0.03, IRON, 6); } m.lathe(0, 0, [0.08, 0.72, 0.28, 0.86, 0.35, 1.08, 0.37, 1.1, 0.33, 1.1, 0.2, 0.98, 0, 0.95], IRON, 14, 0.02); for (let i = 0; i < 7; i++) m.lump(m.rng.range(-0.2, 0.2), 1.03, m.rng.range(-0.2, 0.2), 0.08, 0.06, 0.08, { ...WOOD, hex: 0x140d08 }, 0.2, 6); m.flame(0, 1.06, 0); },
  lantern_floor: (m) => { m.lathe(0, 0, [0.2, 0, 0.2, 0.06, 0.05, 0.08], IRON, 10, 0); cage(m, 0.17, 0.08, 0.72, 7); m.lathe(0, 0, [0.22, 0.75, 0.05, 0.95, 0.02, 1.08, 0, 1.08], IRON, 8, 0); m.candle(0, 0.08, 0, 0.2, 0.05); },
  torch_wall: (m) => { m.block(0, 0.05, -0.15, 0.1, 0.3, 0.04, IRON, 0.004, 0.01); m.bar(0, 0.12, -0.13, 0, 0.5, 0.08, 0.03, WOOD, 6, 0.045); m.lathe(0, 0.09, [0.05, 0.46, 0.075, 0.6, 0.05, 0.62, 0, 0.6], IRON, 8, 0.03); m.flame(0, 0.6, 0.1); },
  candelabra: (m) => { m.lathe(0, 0, [0.22, 0, 0.2, 0.05, 0.03, 0.12, 0.025, 1.4], IRON, 10, 0); for (let i = 0; i < 6; i++) { const a = i * 1.047, x = Math.cos(a) * 0.26, z = Math.sin(a) * 0.26; m.bar(0, 1.1, 0, x, 1.25, z, 0.014, IRON, 5); m.bar(x, 1.25, z, x, 1.34, z, 0.014, IRON, 5, 0.03); m.candle(x, 1.34, z, 0.14 + (i % 3) * 0.03, 0.02); } m.candle(0, 1.4, 0, 0.18, 0.022); },
  candles_a: (m) => m.candles(6, 0.4, 0.3, 0), candles_b: (m) => m.candles(9, 0.7, 0.4, 0, 0.34),
  chandelier_fallen: (m) => { m.pose(0, 0.12, 0, 0, 0.2, 0.12); m.lathe(0, 0, [0.82, 0, 0.9, 0, 0.9, 0.07, 0.82, 0.07, 0.82, 0], IRON, 20, 0.02); for (let i = 0; i < 6; i++) { const a = i * 1.047; m.bar(Math.cos(a) * 0.85, 0.05, Math.sin(a) * 0.85, 0, 0.55, 0, 0.018, IRON, 5); if (i % 2) m.candle(Math.cos(a) * 0.86, 0.07, Math.sin(a) * 0.86, 0.12, 0.024); } m.pose(); },
  cage_hanging: (m) => { cage(m, 0.38, 0.05, 1.45, 10); m.lathe(0, 0, [0.4, 0, 0.4, 0.05, 0, 0.05], IRON, 12, 0); m.lathe(0, 0, [0.4, 1.47, 0.08, 1.75, 0.03, 1.9, 0, 1.9], IRON, 10, 0); m.lump(0.05, 0.18, 0, 0.2, 0.1, 0.16, BONE, 0.2); },
  banner_wall: (m) => { m.bar(-0.48, 3.15, 0, 0.48, 3.15, 0, 0.025, WOOD, 6); m.block(0, 0.45, 0, 0.82, 2.7, 0.03, CLOTH, 0.02, 0.008); m.block(0, 1.6, 0.018, 0.34, 0.62, 0.012, GOLD_CLOTH, 0.01, 0.004); for (const x of [-0.27, 0, 0.27]) m.block(x, 0.05 + Math.abs(x) * 0.5, 0, 0.22, 0.42, 0.028, CLOTH, 0.03, 0.006); },
  banner_field: (m) => { m.pose(0, 0, 0, 0, 0, -0.16); m.bar(0, -0.1, 0, 0, 5.5, 0, 0.045, WOOD, 7, 0.03); m.bar(-0.05, 5.1, 0, 0.95, 5.1, 0, 0.025, WOOD, 5); m.block(0.48, 1.9, 0, 0.85, 3.2, 0.03, CLOTH, 0.03, 0.008); m.block(0.48, 3.4, 0.02, 0.36, 0.6, 0.012, GOLD_CLOTH, 0.01, 0.004); m.pose(); },
  rug_round: (m) => {
    // Woven rings, outermost first: each one is a flat disc on top of the last.
    const rings: [number, Substance][] = [[2.1, RUG_DARK], [2.02, GOLD_CLOTH], [1.96, RUG_DARK], [1.62, GOLD_CLOTH], [1.58, RUG], [0.92, GOLD_CLOTH], [0.88, RUG_DARK], [0.4, GOLD_CLOTH], [0.35, RUG]];
    rings.forEach(([r, s], i) => m.lathe(0, 0, [r + 0.01, 0, r, 0.012 + i * 0.0012, 0, 0.012 + i * 0.0012], s, 40, 0.004));
    for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2; m.pose(Math.sin(a) * 1.79, 0.018, Math.cos(a) * 1.79, a + Math.PI / 4); m.block(0, 0, 0, 0.13, 0.008, 0.13, GOLD_CLOTH, 0, 0.002); }
    for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; m.pose(Math.sin(a) * 1.25, 0.02, Math.cos(a) * 1.25, a); m.block(0, 0, 0, 0.05, 0.008, 0.42, GOLD_CLOTH, 0, 0.002); m.block(0, 0, 0.08, 0.24, 0.008, 0.05, GOLD_CLOTH, 0, 0.002); }
    m.pose();
  },
  rug: (m) => { m.rectSlab(-0.7, -1, 0.7, 1, 0.02, 0.02, CLOTH, 0.003, 0); for (const s of [-1, 1]) { m.rectSlab(Math.min(s * 0.7, s * 0.78), -1, Math.max(s * 0.7, s * 0.78), 1, 0.021, 0.02, GOLD_CLOTH, 0.003, 0); m.rectSlab(Math.min(s * 0.78, s * 0.95), -1, Math.max(s * 0.78, s * 0.95), 1, 0.02, 0.02, CLOTH, 0.003, 0); } },
  urn: (m) => m.lathe(0, 0, [0.12, 0, 0.2, 0.12, 0.225, 0.3, 0.17, 0.46, 0.1, 0.54, 0.14, 0.62, 0.15, 0.65, 0.1, 0.64, 0.08, 0.5, 0, 0.48], CLAY, 14, 0.015),
  crate: (m) => { m.block(0, 0.03, 0, 0.62, 0.62, 0.62, WOOD, 0.01, 0.01); for (const s of [-1, 1]) { for (const y of [0, 0.28, 0.56]) { m.block(0, y, s * 0.32, 0.7, 0.13, 0.04, WOOD, 0.01, 0.008); m.block(s * 0.32, y, 0, 0.04, 0.13, 0.68, WOOD, 0.01, 0.008); } m.block(s * 0.2, 0.64, 0, 0.22, 0.05, 0.7, WOOD, 0.01, 0.008); } },
  barrel: (m) => { m.lathe(0, 0, [0.22, 0, 0.27, 0.2, 0.29, 0.45, 0.27, 0.7, 0.23, 0.9, 0.2, 0.9, 0.2, 0.85, 0, 0.85], WOOD, 14, 0.01); for (const [y, r] of [[0.16, 0.268], [0.68, 0.276]] as const) m.lathe(0, 0, [r + 0.012, y, r + 0.016, y + 0.05], IRON, 14, 0.01); },
  shard: (m, w, d, h) => m.block(0, 0, 0, w, h, d, CLAY, w * 0.12, 0.006),
  shard_wood: (m, w, d, h) => m.block(0, 0, 0, w, h, d, WOOD, w * 0.06, 0.006),
  rubble_s: (m, w, d, h) => rubble(m, w, d, h, 7, STONE), rubble_m: (m, w, d, h) => rubble(m, w, d, h, 13, STONE), rubble_l: (m, w, d, h) => rubble(m, w, d, h, 22, STONE),
  headstone_a: (m) => { m.block(0, 0, 0, 0.66, 0.72, 0.15, ROCK, 0.02, 0.03); m.block(0, 0.72, 0, 0.5, 0.26, 0.15, ROCK, 0.03, 0.06, 0.7); },
  headstone_b: (m) => { m.pose(0, 0, 0, 0, -0.12, 0.06); m.block(0, 0, 0, 0.56, 0.78, 0.16, ROCK, 0.05, 0.04, 0.9); m.pose(); },
  cross_ring: (m) => { m.block(0, 0, 0, 0.45, 0.2, 0.2, ROCK, 0.02, 0.03); m.block(0, 0.2, 0, 0.17, 1.3, 0.14, ROCK, 0.01, 0.02); m.block(0, 0.96, 0, 0.78, 0.17, 0.13, ROCK, 0.01, 0.02); m.pose(0, 1.04, -0.05, 0, Math.PI / 2); m.lathe(0, 0, [0.24, 0, 0.31, 0, 0.31, 0.1, 0.24, 0.1, 0.24, 0], ROCK, 16, 0.01); m.pose(); },
  grave_mound: (m) => m.mound(0.55, 0.3, 1.1, { ...WOOD, hex: 0x4b3d31 }),
  fence_iron: (m) => fence(m, 0), fence_bent: (m) => fence(m, 1), fence_post: (m) => { m.block(0, 0, 0, 0.3, 1.7, 0.3, ROCK, 0.02, 0.03); m.block(0, 1.7, 0, 0.36, 0.12, 0.36, ROCK, 0.02, 0.03); m.lump(0, 1.9, 0, 0.12, 0.12, 0.12, ROCK, 0.05); },
  tree_dead: (m, w, _d, h) => deadTree(m, h, w), stump: (m) => { m.lathe(0, 0, [0.46, 0, 0.34, 0.15, 0.3, 0.55, 0.2, 0.6, 0, 0.5], WOOD, 12, 0.08); },
  corpse: (m, w) => corpse(m, w),
  bones_pile: (m) => { for (let i = 0; i < 5; i++) m.lump(m.rng.range(-0.35, 0.35), 0.09, m.rng.range(-0.3, 0.3), 0.09, 0.1, 0.11, BONE, 0.06, 8); for (let i = 0; i < 12; i++) { const a = m.rng.range(0, 6.28), x = m.rng.range(-0.4, 0.4), z = m.rng.range(-0.35, 0.35); m.bar(x, 0.04 + m.rng.next() * 0.12, z, x + Math.cos(a) * 0.35, 0.05, z + Math.sin(a) * 0.35, 0.018, BONE, 5); } },
  roots: (m) => {
    for (let i = 0; i < 6; i++) {
      let turn = (i / 6) * Math.PI * 2 + m.rng.range(-0.3, 0.3), x = Math.cos(turn) * 0.1, z = Math.sin(turn) * 0.08, y = 0.1, r = m.rng.range(0.05, 0.075);
      const steps = 4 + Math.floor(m.rng.next() * 2);
      for (let k = 0; k < steps; k++) {
        turn += m.rng.range(-0.55, 0.55);
        const nx = Math.max(-1.15, Math.min(1.15, x + Math.cos(turn) * 0.25)), nz = Math.max(-0.75, Math.min(0.75, z + Math.sin(turn) * 0.2));
        const ny = k === steps - 1 ? -0.05 : m.rng.range(0.03, 0.3);
        m.bar(x, y, z, nx, ny, nz, r, WOOD, 6, r * 0.78);
        x = nx; y = ny; z = nz; r *= 0.78;
      }
    }
    m.lump(0, 0.05, 0, 0.2, 0.12, 0.17, WOOD, 0.2, 9);
  },
  bell_fallen: (m) => { m.pose(0, 0.72, -0.7, 0.25, 1.25); m.lathe(0, 0, [0.6, 0, 0.85, 0, 0.8, 0.12, 0.62, 0.45, 0.52, 1, 0.42, 1.35, 0.15, 1.5, 0, 1.5], BRONZE, 20, 0.01); m.pose(); },
  bell_standing: (m) => {
    for (const s of [-1, 1]) {
      m.block(s * 0.93, 0, 0, 0.24, 0.18, 1.1, WOOD, 0.02, 0.02);
      m.bar(s * 0.92, 0.1, 0, s * 0.68, 2.98, 0, 0.13, WOOD, 6, 0.11);
      for (const z of [-0.42, 0.42]) m.bar(s * 0.93, 0.14, z, s * 0.83, 1.25, z * 0.2, 0.06, WOOD, 5);
      m.bar(s * 0.75, 2.35, 0, s * 0.42, 2.96, 0, 0.055, WOOD, 5);
      m.block(s * 0.2, 2.7, 0, 0.03, 0.3, 0.08, IRON, 0.002, 0.004);
    }
    m.block(0, 2.95, 0, 2.1, 0.3, 0.28, WOOD, 0.03, 0.03);
    m.bar(-0.24, 2.75, 0, 0.24, 2.75, 0, 0.026, IRON, 6);
  },
  // Hangs below its pivot, the axis of the swing.
  bell_standing_bell: (m) => {
    m.lathe(0, 0, [0.3, -0.98, 0.47, -1.05, 0.5, -1.04, 0.47, -0.98, 0.37, -0.79, 0.31, -0.45, 0.25, -0.25, 0.1, -0.17, 0, -0.17], BRONZE, 20, 0.006);
    for (const s of [-1, 1]) m.bar(s * 0.08, -0.19, 0, s * 0.08, 0.04, 0, 0.034, BRONZE, 6);
    m.bar(0, -0.6, 0, 0, -1.04, 0, 0.04, IRON, 6);
  },
  well: (m) => { for (let r = 0; r < 3; r++) for (let i = 0; i < 10; i++) { const a = ((i + (r % 2) * 0.5) / 10) * 6.283; m.pose(Math.cos(a) * 0.76, r * 0.28, Math.sin(a) * 0.76, -a); m.block(0, 0, 0, 0.3, 0.27, 0.46, ROCK, 0.03, 0.03); } m.pose(); m.lathe(0, 0, [0.62, 0.55, 0, 0.55], { ...ROCK, hex: 0x0a0e10, rough: 0.2 }, 12, 0); for (const x of [-0.8, 0.8]) m.block(x, 0.8, 0, 0.13, 1.7, 0.13, WOOD, 0.01, 0.015); m.bar(-0.95, 2.35, 0, 0.95, 2.35, 0, 0.06, WOOD, 7); m.pose(0, 2.5, 0.32, 0, 0.7); m.block(0, 0, 0, 1.9, 0.05, 0.8, WOOD, 0.02, 0.01); m.pose(0, 2.5, -0.32, 0, -0.7); m.block(0, 0, 0, 1.9, 0.05, 0.8, WOOD, 0.02, 0.01); m.pose(); m.bar(0, 2.3, 0, 0, 1.2, 0, 0.012, WOOD, 4); },
  organ_pipes: (m) => { m.block(0, 0, 0, 3, 1.1, 0.85, WOOD, 0.02, 0.03); for (let i = 0; i < 13; i++) { const x = -1.35 + i * 0.225, h = 2 + Math.abs(i - 6) * 0.22; m.lathe(x, 0, [0.03, 1.1, 0.095, 1.35, 0.095, 1.1 + h, 0.08, 1.1 + h], BRONZE, 10, 0.01); } m.block(0, 1.9, 0.12, 2.9, 0.12, 0.08, WOOD, 0.01, 0.015); },
  bone_wall: (m) => {
    m.masonry(-1.5, 1.5, 0.45, 0.6, STONE);
    for (let r = 0; r < 7; r++) for (let i = 0; i < 12; i++) m.lump(-1.34 + i * 0.244 + (r % 2) * 0.06, 0.6 + r * 0.25, 0.1, 0.11, 0.12, 0.13, BONE, 0.05, 8);
    m.block(0, 0.45, -0.1, 2.9, 1.85, 0.3, BONE);
    m.block(0, 2.35, 0, 3, 0.25, 0.7, STONE, 0.03, 0.04);
  },
  bone_pillar: (m) => {
    m.block(0, 0, 0, 1.3, 0.4, 1.3, STONE, 0.02, 0.05);
    m.lathe(0, 0, [0.42, 0.4, 0.42, 3.8], BONE, 14, 0.05);
    for (let r = 0; r < 4; r++) for (let i = 0; i < 9; i++) { const a = (i + (r % 2) * 0.5) * 0.698; m.lump(Math.cos(a) * 0.45, 0.75 + r * 0.85, Math.sin(a) * 0.45, 0.12, 0.13, 0.12, BONE, 0.05, 8); }
    m.block(0, 3.8, 0, 1.3, 0.4, 1.3, STONE, 0.02, 0.05);
  },
  bier_skulls: (m) => {
    m.block(0, 0, 0, 2.3, 0.2, 1.1, DARK_STONE, 0.02, 0.03); m.block(0, 0.2, 0, 2.1, 0.55, 0.9, STONE, 0.02, 0.03); m.block(0, 0.75, 0, 2.3, 0.14, 1.1, STONE, 0.02, 0.03);
    for (let i = 0; i < 6; i++) m.lump(-0.75 + (i % 3) * 0.3, 0.98 + (i > 2 ? 0.2 : 0), i > 2 ? 0 : 0.12, 0.12, 0.13, 0.13, BONE, 0.05, 8);
    for (const [x, z, h] of [[0.5, 0.2, 0.45], [0.72, -0.1, 0.55], [0.9, 0.25, 0.3]] as const) m.candle(x, 0.89, z, h, 0.035);
  },
  skull_heap: (m) => { for (let i = 0; i < 16; i++) { const a = i * 2.4, r = 0.13 * Math.sqrt(i); m.lump(Math.cos(a) * r * 1.2, 0.1 + Math.max(0, 0.22 - r * 0.4), Math.sin(a) * r * 0.8, 0.1, 0.11, 0.12, BONE, 0.06, 8); } },
  cistern_pillar: (m) => { m.block(0, 0, 0, 1.4, 0.5, 1.4, DROWNED, 0.03, 0.06); m.lathe(0, 0, [0.55, 0.5, 0.48, 0.8, 0.46, 3.7, 0.6, 4.1], DROWNED, 12, 0.03); m.block(0, 4.1, 0, 1.4, 0.5, 1.4, DROWNED, 0.03, 0.06); },
  bell_wheel: (m) => {
    for (const x of [-1.1, 1.1]) for (const s of [-1, 1]) m.bar(x, 0, s * 0.55, x, 1.7, 0, 0.08, WOOD, 5);
    m.bar(-1.25, 1.6, 0, 1.25, 1.6, 0, 0.08, WOOD, 7);
    m.pose(0, 1.6, -0.06, 0, Math.PI / 2); m.lathe(0, 0, [1.05, 0, 1.25, 0, 1.25, 0.12, 1.05, 0.12, 1.05, 0], WOOD, 24, 0.01); m.pose();
    for (let i = 0; i < 6; i++) { const a = i * 1.047; m.bar(0, 1.6, 0, Math.cos(a) * 1.08, 1.6 + Math.sin(a) * 1.08, 0, 0.045, WOOD, 5); }
  },
  sluice: (m) => { for (const x of [-0.75, 0.75]) m.block(x, 0, 0, 0.3, 2.1, 0.6, DROWNED, 0.03, 0.05); m.block(0, 1.85, 0, 1.8, 0.35, 0.7, DROWNED, 0.03, 0.05); m.block(0, 0.1, 0, 1.2, 1.2, 0.12, WOOD, 0.01, 0.015); m.bar(0, 1.2, 0, 0, 2, 0, 0.04, IRON, 6); },
  water_basin: (m) => { m.lathe(0, 0, [0.5, 0, 0.45, 0.35, 0.8, 0.75, 0.85, 1, 0.7, 1, 0.66, 0.82, 0, 0.8], DROWNED, 16, 0.02); m.lathe(0, 0, [0.68, 0.88, 0, 0.88], { ...ROCK, hex: 0x0a0e10, rough: 0.2 }, 14, 0); },
  wax_vat: (m) => { m.lathe(0, 0, [0.8, 0, 0.82, 0.45, 0.6, 0.5], ROCK, 10, 0.05); m.lathe(0, 0, [0.5, 0.45, 0.75, 0.75, 0.8, 1.4, 0.85, 1.5, 0.76, 1.5, 0.72, 1.32, 0, 1.3], BRONZE, 18, 0.01); m.lathe(0, 0, [0.74, 1.36, 0, 1.36], WAX, 16, 0.01); m.flame(0, 0.2, 0.72); },
  candle_rack: (m) => { for (const x of [-1.02, 1.02]) m.block(x, 0, 0, 0.1, 2, 0.7, WOOD, 0.01, 0.015); for (const y of [0.9, 1.9]) { m.block(0, y, 0, 2.1, 0.07, 0.1, WOOD, 0.01, 0.01); for (let i = 0; i < 12; i++) m.bar(-0.9 + i * 0.163, y, 0.03, -0.9 + i * 0.163, y - 0.5, 0.03, 0.028, WAX, 6, 0.02); } },
  candle_great: (m) => { m.lathe(0, 0, [0.62, 0, 0.58, 0.12, 0.4, 0.3, 0.33, 0.6, 0.3, 2.2, 0.22, 2.3, 0, 2.2], WAX, 14, 0.06); m.flame(0, 2.32, 0); for (const [x, z, h] of [[0.5, 0.2, 0.5], [-0.42, 0.36, 0.35], [-0.3, -0.45, 0.6], [0.35, -0.42, 0.28]] as const) m.candle(x, 0.1, z, h, 0.06); },
  mould_table: (m) => { m.block(0, 0.76, 0, 2, 0.1, 0.9, WOOD, 0.02, 0.015); for (const x of [-0.86, 0.86]) for (const z of [-0.34, 0.34]) m.block(x, 0, z, 0.12, 0.77, 0.12, WOOD, 0.01, 0.012); for (let i = 0; i < 5; i++) m.lathe(-0.75 + i * 0.22, -0.1, [0.07, 0.86, 0.07, 1.16, 0.05, 1.16], IRON, 8, 0); m.candle(0.7, 0.86, 0.15, 0.2, 0.035); },
  wax_spill: (m, w, d) => { m.lathe(0, 0, [w * 0.46, 0, w * 0.44, 0.03, 0, 0.04], WAX, 20, 0.12); m.lathe(w * 0.2, d * 0.2, [0.4, 0, 0.36, 0.05, 0, 0.05], WAX, 12, 0.1); },
  weapon_rack: (m) => { for (const x of [-0.72, 0.72]) m.block(x, 0, 0, 0.09, 1.3, 0.4, WOOD, 0.01, 0.015); for (const y of [0.35, 1.05]) m.block(0, y, 0, 1.5, 0.08, 0.08, WOOD, 0.01, 0.01); for (let i = 0; i < 4; i++) m.bar(-0.5 + i * 0.33, 0.02, 0.16, -0.46 + i * 0.33, 1.5, -0.04, 0.02, i % 2 ? IRON : WOOD, 5, 0.012); },
  book_stand: (m) => { m.lathe(0, 0, [0.22, 0, 0.18, 0.06, 0.05, 0.12, 0.05, 0.9], WOOD, 8, 0.02); m.pose(0, 0.95, 0, 0, 0.5); m.block(0, 0, 0, 0.6, 0.04, 0.45, WOOD, 0.01, 0.01); m.block(0, 0.04, 0, 0.46, 0.07, 0.32, BONE, 0.01, 0.015); m.pose(); },
  table: (m) => { m.block(0, 0.76, 0, 1.8, 0.08, 0.9, WOOD, 0.02, 0.015); for (const x of [-0.78, 0.78]) for (const z of [-0.34, 0.34]) m.block(x, 0, z, 0.1, 0.77, 0.1, WOOD, 0.01, 0.012); m.candle(0.5, 0.84, 0.1, 0.14); },
  chest: (m) => { m.block(0, 0, 0, 1.06, 0.5, 0.66, WOOD, 0.01, 0.015); for (const x of [-0.42, 0, 0.42]) m.block(x, 0, 0, 0.09, 0.51, 0.7, IRON, 0.004, 0.012); m.block(0, 0.3, 0.35, 0.16, 0.2, 0.05, BRONZE, 0.004, 0.01); },
  chest_lid: (m) => {
    // Half a barrel, flat side down: arches lying on their side, one from each end because slabs are open below.
    for (const s of [1, -1]) {
      const arch = (r: number, h: number): number[] => Array.from({ length: 9 }, (_, i) => (i / 8) * Math.PI).flatMap((a) => [Math.sin(a) * h * s, Math.cos(a) * r * s]);
      m.pose(0, 0, 0, 0, 0, (s * Math.PI) / 2);
      m.slab(arch(0.33, 0.26), 0.53, 0.53, WOOD, 0.01, 0);
      for (const x of [0.42, 0]) m.slab(arch(0.345, 0.275), x + 0.045, x > 0 ? 0.09 : 0.045, IRON, 0.004, 0);
    }
    m.pose();
  },
  anvil: (m) => { m.lathe(-0.1, 0, [0.38, 0, 0.36, 0.5, 0, 0.5], WOOD, 12, 0.03); m.block(-0.1, 0.5, 0, 0.5, 0.12, 0.34, IRON, 0.01, 0.02); m.block(-0.1, 0.62, 0, 0.26, 0.18, 0.2, IRON, 0.01, 0.02); m.block(-0.1, 0.8, 0, 0.8, 0.24, 0.3, IRON, 0.01, 0.02); m.bar(0.28, 0.94, 0, 0.75, 0.98, 0, 0.11, IRON, 8, 0.01); },
  stash_reliquary: (m) => { m.block(0, 0, 0, 1.4, 0.2, 0.8, DARK_STONE, 0.02, 0.03); m.block(0, 0.2, 0, 1.2, 0.95, 0.65, WOOD, 0.01, 0.02); for (const x of [-0.5, -0.17, 0.17, 0.5]) m.lathe(x, 0.33, [0.05, 0.2, 0.035, 0.3, 0.035, 1.05, 0.05, 1.15], BRONZE, 8, 0); m.block(0, 1.15, 0, 1.35, 0.1, 0.78, BRONZE, 0.01, 0.02); m.block(0, 1.25, 0, 1.1, 0.4, 0.55, BRONZE, 0.01, 0.04, 0.45); },
  waypoint: (m) => { ringSlabs(m, 0, 0.5, 0, 6.283, 8, 0.12, 0.15, DARK_STONE); ringSlabs(m, 0.52, 0.62, 0, 6.283, 8, 0.12, 0.15, BRONZE); ringSlabs(m, 0.64, 1.2, 0, 6.283, 12, 0.11, 0.15, STONE); ringSlabs(m, 1.22, 1.48, 0, 6.283, 16, 0.06, 0.1, DARK_STONE); },
  shrine: (m) => { m.block(0, 0, 0, 1.15, 0.25, 1.15, DARK_STONE, 0.02, 0.04); m.block(0, 0.25, 0, 0.6, 0.8, 0.6, STONE, 0.02, 0.04, 0.85); m.lathe(0, 0, [0.2, 1.05, 0.45, 1.25, 0.5, 1.4, 0.44, 1.4, 0.2, 1.3, 0, 1.28], STONE, 14, 0.02); for (let i = 0; i < 5; i++) { const a = i * 1.257; m.bar(Math.cos(a) * 0.42, 1.38, Math.sin(a) * 0.42, Math.cos(a) * 0.3, 2.25, Math.sin(a) * 0.3, 0.035, IRON, 5, 0.006); } },
  portal_frame: (m) => { const open = pointed(1, 2, 1.25); m.masonry(-1.3, 1.3, 3.6, 0.6, DARK_STONE, (x) => 3.7 - Math.abs(x) * 0.8, open); m.block(0, 0, 0, 2.6, 0.12, 0.8, STONE, 0.02, 0.03); },
};
/** Pieces whose name would match a longer sibling recipe by prefix. */
const ALIAS: Readonly<Partial<Record<KitPieceId, string>>> = { shard_wood_a: 'shard_wood', shard_wood_b: 'shard_wood', wall_ruin_b_4: 'wall_ruin_b' };

function buildStandIn(id: KitPieceId): { geometry: BufferGeometry; flames: number[] } {
  let key: string = ALIAS[id] ?? id;
  while (key && !RECIPES[key]) key = key.slice(0, Math.max(0, key.lastIndexOf('_')));
  const [w, d, h] = KIT[id].size;
  const m = new Mason(hashId(id));
  m.pose();
  const recipe = RECIPES[key];
  if (recipe) recipe(m, w, d, h);
  else m.block(0, 0, 0, w, h, d, STONE, 0.03, 0.04);
  return { geometry: m.soup.build(), flames: m.flames };
}
