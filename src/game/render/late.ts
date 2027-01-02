import {
  AnimationClip, Bone, BufferAttribute, BufferGeometry, Color, Group, Mesh, MeshStandardMaterial, Skeleton, SkinnedMesh, type Object3D, type Texture,
} from 'three/webgpu';
import { ANIM_COUNT } from '../core/ids';
import { nextFrame, patiently } from '../core/next-frame';
import type { CharacterAsset, WeaponAsset } from './character-loader';
import { pictureSlot } from './wardrobe';

/*
 * Models that the first visit does not wait for: every enemy but the husks, who stand where the hero sets out, the puppet of
 * the practice yard, and weapons that nobody carries yet. They begin as a shell: one triangle without an area, pictures of one
 * pixel, and the constants that the shaders are built with. So every pipeline is compiled behind the loading screen, as if the
 * model were there. When its file has come, only the contents of buffers and pictures change, one picture per frame, and no
 * frame is late.
 */

/**
 * In the order in which a hero meets them, and so they are fetched: whoever walks on without a stop comes near a votary after
 * 4 seconds, an oathbound after 11 and a hauler after a minute. Height in metres and strength of the glow; tests/late.test.ts
 * holds them against the files.
 */
export const LATE_FOES = {
  votary: { height: 2.297, glow: 1.15 }, oathbound: { height: 1.926, glow: 0 }, hauler: { height: 2.726, glow: 0 }, cantor: { height: 7.094, glow: 0.32 }, wright: { height: 4.59, glow: 2.6 },
  // Only in the wax works of an undervault. Neither has a file yet: until then each is the figure of character-loader.ts, and these are the numbers planned for it.
  taperling: { height: 1.05, glow: 2.4 }, clot: { height: 2.2, glow: 0 },
  // Nobody meets it on a road: whoever goes to the yard waits for it there.
  puppet: { height: 1.729, glow: 0 },
} as const;
export const isLateFoe = (id: string): id is keyof typeof LATE_FOES => id in LATE_FOES;
/** Weapons with something on them that glows. */
const LIT_WEAPONS: ReadonlySet<string> = new Set(['flail_censer', 'staff_rime', 'orb_umbral', 'scythe_choir']);

/** The pictures of a model and what stands in for them. Roughness, metalness and occlusion lie in one. */
const BLANK = { map: '#000', normalMap: '#8080ff', roughnessMap: '#ff0', emissiveMap: '#000' } as const;
const PICTURES = Object.keys(BLANK) as (keyof typeof BLANK)[];

function shellMaterial(name: string, glow: number): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ name, roughness: 1, metalness: 1 });
  for (const k of PICTURES) if (k !== 'emissiveMap' || glow) m[k] = pictureSlot(1, BLANK[k], k === 'map' || k === 'emissiveMap').texture;
  m.metalnessMap = m.aoMap = m.roughnessMap;
  if (glow) m.emissive = new Color(glow, glow, glow);
  // GLTFLoader turns the green channel over for every mesh without tangents.
  m.normalScale.y = -1;
  return m;
}

function shellGeometry(skinned: boolean): BufferGeometry {
  const g = new BufferGeometry().setIndex(new BufferAttribute(new Uint16Array(3), 1));
  for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2], ...(skinned ? [['skinWeight', 4]] as const : [])] as const) g.setAttribute(name, new BufferAttribute(new Float32Array(3 * size), size));
  if (skinned) g.setAttribute('skinIndex', new BufferAttribute(new Uint32Array(12), 4));
  return g;
}

export function shellCharacter(id: keyof typeof LATE_FOES): CharacterAsset {
  const { height, glow } = LATE_FOES[id];
  const root = new Group();
  const bone = new Bone();
  const mesh = new SkinnedMesh(shellGeometry(true), shellMaterial(id, glow));
  root.add(bone, mesh);
  mesh.bind(new Skeleton([bone]));
  const still = { clip: new AnimationClip('idle', 1, []), duration: 1, loop: true, stride: 0, hitStart: -1, hitEnd: -1 };
  return { id, height, root, meshes: [mesh], clips: new Array<typeof still>(ANIM_COUNT).fill(still), standIn: false, shell: true };
}

export function shellWeapon(base: string): WeaponAsset {
  const root = new Group();
  root.add(new Mesh(shellGeometry(false), shellMaterial(base, LIT_WEAPONS.has(base) ? 2.6 : 0)));
  return { base, root, bladeFrom: 0.3, bladeTo: 1, shell: true };
}

/** The one mesh of a model, or null when it is built in another way, like a stand-in. */
export function onlyMesh(root: Object3D): Mesh<BufferGeometry, MeshStandardMaterial> | null {
  const found: Mesh[] = [];
  root.traverse((o) => { if ((o as Mesh).isMesh) found.push(o as Mesh); });
  return found.length === 1 && !Array.isArray(found[0]!.material) ? (found[0] as Mesh<BufferGeometry, MeshStandardMaterial>) : null;
}

const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-4;
/** What decides on the look of a mesh. */
export type Drawn = Pick<Mesh, 'geometry' | 'material'>;
/** True when the shaders that were built for `shell` draw `real` as well. */
export function fits(shell: Drawn, real: Drawn): boolean {
  const [a, b] = [shell.material as MeshStandardMaterial, real.material as MeshStandardMaterial];
  const heat = (m: MeshStandardMaterial): Color => m.emissive.clone().multiplyScalar(m.emissiveIntensity);
  const layout = (g: BufferGeometry): string => ['position', 'normal', 'uv', 'skinIndex', 'skinWeight'].map((n) => {
    const t = g.getAttribute(n);
    return t ? `${t.itemSize} ${t.normalized} ${t.array instanceof Float32Array}` : '';
  }).join();
  return layout(shell.geometry) === layout(real.geometry) && PICTURES.every((k) => !a[k] === !b[k]) && b.metalnessMap === b.roughnessMap && b.aoMap === b.roughnessMap
    && a.color.equals(b.color) && near(a.roughness, b.roughness) && near(a.metalness, b.metalness) && a.side === b.side
    && near(a.normalScale.x, b.normalScale.x) && near(a.normalScale.y, b.normalScale.y) && (['r', 'g', 'b'] as const).every((c) => near(heat(a)[c], heat(b)[c]));
}

/** Gives `t` the contents of `from`. A picture of another size needs a new place on the GPU, which dispose() makes room for. */
export function refill(t: Texture, from: Texture): void {
  t.dispose();
  t.source = from.source;
  t.flipY = from.flipY;
  t.premultiplyAlpha = from.premultiplyAlpha;
  t.unpackAlignment = from.unpackAlignment;
  t.format = from.format;
  t.type = from.type;
  t.needsUpdate = true;
}

/** Puts the pictures of `real` into the material of `shell`, one per frame. */
export async function pourPictures(shell: Drawn, real: Drawn, pause: Pause): Promise<void> {
  const [to, from] = [shell.material as MeshStandardMaterial, real.material as MeshStandardMaterial];
  for (const k of PICTURES) {
    if (!to[k] || !from[k]) continue;
    refill(to[k], from[k]);
    await pause();
  }
}

/** Puts the vertices of `from` into `to`, which keeps the attributes that `from` does not have. Whoever takes them too shares them. */
export function pourVertices(to: BufferGeometry, from: BufferGeometry): void {
  to.setIndex(from.index);
  for (const [name, a] of Object.entries(from.attributes)) {
    if (!to.getAttribute(name)) continue;
    // On WebGPU three widens small whole numbers by itself, and takes that for another layout, with another pipeline.
    if (!(a.array instanceof Float32Array || a.array instanceof Uint32Array)) from.setAttribute(name, new BufferAttribute(Uint32Array.from(a.array), a.itemSize));
    to.setAttribute(name, from.getAttribute(name));
  }
}

/** Waits for the next frame, so that the work of one model spreads over several. */
export type Pause = () => Promise<unknown>;
/** Milliseconds of a frame that work in small steps may take. */
const SLICE = 3;
/** Runs work that comes in small steps, a slice per frame. */
export async function inSlices<T>(work: Generator<void, T>, pause: Pause): Promise<T> {
  for (;;) {
    const until = performance.now() + SLICE;
    do {
      const step = work.next();
      if (step.done) return step.value;
    } while (performance.now() < until);
    await pause();
  }
}

/** Fetches the models whose shells are in the picture, in the order of `names`, and has them put into it. */
export class LateModels {
  private readonly jobs = new Map<string, Promise<void>>();
  private readonly missing: Set<string>;
  private running: Promise<void> | null = null;
  private gone = false;

  /** `put` reads the file and puts it in the place of the shell. It rejects with LostFile when the file does not come. */
  constructor(names: readonly string[], private readonly put: (name: string, pause: Pause) => Promise<void>) {
    this.missing = new Set(names);
  }

  lacks(name: string): boolean {
    return this.missing.has(name);
  }

  /** When the model is there. Rejects when its file did not come; asked again, it tries again. */
  need(name: string): Promise<void> {
    if (!this.missing.has(name)) return Promise.resolve();
    let job = this.jobs.get(name);
    if (!job) {
      const pause: Pause = async () => {
        await nextFrame();
        if (this.gone) await new Promise(() => {});
      };
      job = this.put(name, pause).then(() => void this.missing.delete(name)).finally(() => this.jobs.delete(name));
      this.jobs.set(name, job);
    }
    return job;
  }

  /** Fetches all, one after the other. Who needs one that failed hears of it then. Called again, it asks for what has not come yet. */
  prefetch(): Promise<void> {
    return (this.running ??= this.fetchAll().finally(() => { this.running = null; }));
  }

  private async fetchAll(): Promise<void> {
    for (const name of [...this.missing]) if (!this.gone) await patiently(this.need(name).catch(() => {}));
  }

  /** What is still on its way is not put anywhere any more. */
  dispose(): void {
    this.gone = true;
  }
}
