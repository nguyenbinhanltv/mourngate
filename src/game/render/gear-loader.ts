import { type BufferAttribute, type InterleavedBufferAttribute, type MeshStandardMaterial, type SkinnedMesh, type Texture } from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { GEAR_GLOW, GEAR_ROOM, validateGear, type GearFile, type GearHero, type GearPiece } from '@/contracts/gear';
import { json, readAsset } from '../core/asset-file';
import { readModel } from '../core/model-file';
import type { CharacterAsset } from './character-loader';

/** Safari before 17 and Firefox before 98 get an <img> from GLTFLoader, which has nothing to close. */
export type GearPicture = ImageBitmap | HTMLImageElement;
/** The pictures of a piece, by what they feed. Without `glow` nothing on it shines. */
export interface GearPictures { colour: GearPicture; orm: GearPicture; normal: GearPicture; glow: GearPicture | null }
/** A helm or a chest out of its file, in the shape in which the wardrobe copies it to the GPU. */
export interface GearModel {
  name: string;
  position: Float32Array;
  normal: Float32Array;
  uv: Float32Array;
  /** Bones of the hero's own skeleton. */
  joints: Uint32Array;
  weights: Float32Array;
  index: Uint16Array;
  pictures: GearPictures;
}

const reason = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** The list of pieces of a hero, or null when there is none for this body: then he always wears today's look. */
export async function loadGearFile(hero: GearHero, body: CharacterAsset, dir = 'gear'): Promise<GearFile | null> {
  // The stand-in has another body, and nothing would fit it.
  if (body.standIn) return null;
  let problems: string[];
  try {
    const v = await readAsset(`${dir}/${hero}/gear.json`, json);
    if (v !== null) {
      problems = validateGear(v, body.meshes[0]!.geometry.index!.count / 3);
      if (!problems.length) return v as GearFile;
    } else problems = ['gear.json is not there'];
  } catch (e) {
    // A hero in his own clothes is no reason to stop the game.
    problems = [reason(e)];
  }
  console.warn(`gear of the ${hero}: every helm and chest looks like his body. ${problems.join('; ')}`);
  return null;
}

/** The bytes of a piece. Throws when they do not come. */
export async function fetchGearPiece(hero: GearHero, base: string, dir = 'gear'): Promise<ArrayBuffer> {
  const bytes = await readModel(`${dir}/${hero}/${base}.glb`);
  if (!bytes) throw new Error(`${base}.glb is not there`);
  return bytes;
}

/** Same matrix, up to what 32-bit floats and the exporter leave. */
const SAME = 1e-4;
type Attribute = BufferAttribute | InterleavedBufferAttribute;
/** Any storage format becomes the one of the slot: the files are packed, see 3.3 of the plan. */
export function unpack<T extends Float32Array | Uint32Array>(a: Attribute, out: T): T {
  const n = a.itemSize;
  for (let i = 0; i < out.length; i++) out[i] = a.getComponent((i / n) | 0, i % n);
  return out;
}

/** The numbers of a piece, checked against the hero it is for. */
export function gearShape(mesh: SkinnedMesh, piece: GearPiece, body: SkinnedMesh): Omit<GearModel, 'name' | 'pictures'> {
  const g = mesh.geometry;
  const at = (name: string, size: number): Attribute => {
    const a = g.getAttribute(name);
    if (a?.itemSize !== size) throw new Error(`has no usable ${name}`);
    return a;
  };
  const position = at('position', 3);
  const { count } = position;
  const room = GEAR_ROOM[piece.slot];
  if (!g.index) throw new Error('has no index');
  const triangles = g.index.count / 3;
  if (triangles !== piece.triangles) throw new Error(`has ${triangles} triangles, gear.json says ${piece.triangles}`);
  if (triangles > room.triangles || count > room.vertices) throw new Error(`has ${triangles} triangles and ${count} vertices, a ${piece.slot} has room for ${room.triangles} and ${room.vertices}`);

  const { bones, boneInverses } = body.skeleton;
  const to = mesh.skeleton.bones.map((b, i) => {
    const n = bones.findIndex((x) => x.name === b.name);
    if (n < 0) throw new Error(`hangs on a bone that the hero does not have: ${b.name}`);
    const [own, his] = [mesh.skeleton.boneInverses[i]!.elements, boneInverses[n]!.elements];
    if (own.some((v, k) => Math.abs(v - his[k]!) > SAME)) throw new Error(`was made for another pose of the bone ${b.name}`);
    return n;
  });
  const joints = unpack(at('skinIndex', 4), new Uint32Array(count * 4));
  for (let i = 0; i < joints.length; i++) joints[i] = to[joints[i]!] ?? 0;
  return {
    position: unpack(position, new Float32Array(count * 3)), normal: unpack(at('normal', 3), new Float32Array(count * 3)), uv: unpack(at('uv', 2), new Float32Array(count * 2)),
    joints, weights: unpack(at('skinWeight', 4), new Float32Array(count * 4)), index: Uint16Array.from(g.index.array),
  };
}

/** Reads the file of a piece. The browser decodes the pictures beside the main thread. */
export async function readGearPiece(name: string, bytes: ArrayBuffer, piece: GearPiece, body: SkinnedMesh): Promise<GearModel> {
  const { scene } = await new GLTFLoader().parseAsync(bytes, '');
  const found: SkinnedMesh[] = [];
  scene.traverse((o) => { if ((o as SkinnedMesh).isSkinnedMesh) found.push(o as SkinnedMesh); });
  const [mesh] = found;
  const images = new Set<GearPicture>();
  try {
    if (!mesh || found.length > 1) throw new Error(`has ${found.length} skinned meshes, expected 1`);
    const m = mesh.material as MeshStandardMaterial;
    const side = GEAR_ROOM[piece.slot].picture;
    const picture = (what: string, t: Texture | null, size: number): GearPicture => {
      const image = t?.image as GearPicture | undefined;
      if (image) images.add(image);
      if (image?.width !== size || image.height !== size) throw new Error(`has a ${what} map of ${image ? `${image.width} x ${image.height}` : 'nothing'}, expected ${size} x ${size}`);
      return image;
    };
    // Every picture is known before one of them may be refused, or the others would stay open.
    for (const t of [m.map, m.roughnessMap, m.normalMap, m.emissiveMap]) if (t?.image) images.add(t.image as GearPicture);
    const pictures: GearPictures = {
      colour: picture('colour', m.map, side), orm: picture('ORM', m.roughnessMap, side), normal: picture('normal', m.normalMap, side),
      glow: m.emissiveMap ? picture('emissive', m.emissiveMap, GEAR_GLOW) : null,
    };
    return { name, ...gearShape(mesh, piece, body), pictures };
  } catch (e) {
    for (const i of images) release(i);
    throw e;
  }
}
const release = (p: GearPicture | null): void => { if (p && 'close' in p) p.close(); };
/** Gives back what the pictures hold. */
export function closeGear({ pictures }: GearModel): void {
  for (const p of Object.values(pictures) as (GearPicture | null)[]) release(p);
}
