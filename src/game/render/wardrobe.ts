import { BufferAttribute, BufferGeometry, LinearFilter, LinearMipmapLinearFilter, MeshStandardMaterial, RepeatWrapping, SRGBColorSpace, Texture } from 'three/webgpu';
import { DEFAULT_SHAPE, GEAR_GLOW, GEAR_HEROES, GEAR_ROOM, GEAR_SLOTS, shapeOf, type GearFile, type GearPiece, type GearSlotId } from '@/contracts/gear';
import type { ActorAssets } from './character-loader';
import { closeGear, fetchGearPiece, readGearPiece, type GearModel, type GearPictures } from './gear-loader';

/**
 * The helm and the chest of the hero (docs/gear-on-body.md). Both have their place on the GPU from the loading screen on:
 * buffers and pictures of a fixed size, whose contents a change of gear overwrites. So nothing is created while he plays,
 * no pipeline is compiled, and the first drop of a kind costs no more than the tenth.
 *
 * What must stay true for that (three r188): the attributes, textures and materials here are never replaced or disposed
 * before the end, no material gets `needsUpdate`, and a new picture has the size of the old one.
 */

/** New contents of a buffer that the GPU has already, or will take whole with the first frame. */
export function rewrite(a: BufferAttribute, data: ArrayLike<number>, at = 0): void {
  // Always through a.array: on WebGPU three puts another array there when it widens small whole numbers.
  (a.array as Float32Array).set(data, at);
  a.addUpdateRange(at, data.length);
  a.needsUpdate = true;
}

/** Holds the place of a picture until there is one. */
function blank(side: number, css: string): HTMLCanvasElement {
  // The tests have no page, and no graphics card that would ask for the pixels.
  if (typeof document === 'undefined') return { width: side, height: side } as HTMLCanvasElement;
  // Firefox before 105 has only the canvas of the page. three takes either.
  const canvas = (typeof OffscreenCanvas === 'undefined' ? document.createElement('canvas') : new OffscreenCanvas(side, side)) as HTMLCanvasElement;
  canvas.width = canvas.height = side;
  const c = canvas.getContext('2d')!;
  c.fillStyle = css;
  c.fillRect(0, 0, side, side);
  return canvas;
}
function pictureSlot(side: number, css: string, srgb: boolean): { texture: Texture; empty: HTMLCanvasElement } {
  const empty = blank(side, css);
  const texture = new Texture(empty, undefined, RepeatWrapping, RepeatWrapping, LinearFilter, LinearMipmapLinearFilter);
  texture.flipY = false;
  if (srgb) texture.colorSpace = SRGBColorSpace;
  texture.needsUpdate = true;
  return { texture, empty };
}

/** The place of one piece. Both heroes share it, because only one of them is on the screen. */
export class GearSlot {
  readonly geometry = new BufferGeometry();
  /** Only a description, from which the view makes the material of each hero. */
  readonly surface: MeshStandardMaterial;
  /** What the place holds now, shown or not. */
  model: GearModel | null = null;
  private readonly pictures: Record<keyof GearPictures, ReturnType<typeof pictureSlot>>;

  constructor(readonly id: GearSlotId) {
    const { triangles, vertices, picture } = GEAR_ROOM[id];
    for (const [name, a] of Object.entries({
      position: new BufferAttribute(new Float32Array(vertices * 3), 3), normal: new BufferAttribute(new Float32Array(vertices * 3), 3), uv: new BufferAttribute(new Float32Array(vertices * 2), 2),
      // 32 bits, because three would widen anything smaller into an array of its own.
      skinIndex: new BufferAttribute(new Uint32Array(vertices * 4), 4), skinWeight: new BufferAttribute(new Float32Array(vertices * 4), 4),
    })) this.geometry.setAttribute(name, a);
    this.geometry.setIndex(new BufferAttribute(new Uint16Array(triangles * 3), 1));
    // One triangle without a size: an empty draw would be skipped behind the loading screen, and its pipeline with it.
    this.geometry.setDrawRange(0, 3);
    this.pictures = { colour: pictureSlot(picture, '#000', true), orm: pictureSlot(picture, '#fff', false), normal: pictureSlot(picture, '#8080ff', false), glow: pictureSlot(GEAR_GLOW, '#000', true) };
    const { colour, orm, normal, glow } = this.pictures;
    this.surface = new MeshStandardMaterial({
      name: `gear ${id}`, map: colour.texture, roughnessMap: orm.texture, metalnessMap: orm.texture, aoMap: orm.texture, normalMap: normal.texture, emissiveMap: glow.texture,
      // As the exporter writes it into the heroes and into every piece that glows.
      roughness: 1, metalness: 1, emissive: 0xffffff, emissiveIntensity: 2.6,
    });
  }

  /** Copies a piece in. Its predecessor is gone after that. */
  write(m: GearModel): void {
    if (this.model === m) return;
    if (this.model) closeGear(this.model);
    this.model = m;
    const { attributes, index } = this.geometry;
    for (const [name, data] of [['position', m.position], ['normal', m.normal], ['uv', m.uv], ['skinIndex', m.joints], ['skinWeight', m.weights]] as const) rewrite(attributes[name] as BufferAttribute, data);
    rewrite(index!, m.index);
    for (const [name, { texture, empty }] of Object.entries(this.pictures)) {
      const image = m.pictures[name as keyof GearPictures];
      // A piece without a glow after one with: the light of the last one must not stay.
      if (!image && texture.image === empty) continue;
      texture.image = image ?? empty;
      texture.needsUpdate = true;
    }
  }

  dispose(): void {
    if (this.model) closeGear(this.model);
    this.model = null;
    this.geometry.dispose();
    for (const { texture } of Object.values(this.pictures)) texture.dispose();
  }
}

/** What stands for an item: its shape, and the piece that makes it, if it is not the body itself. */
export interface Look {
  shape: string;
  piece: GearPiece | null;
  /** Null when the cut in the body alone makes the shape. */
  model: GearModel | null;
}

/** Reads the bytes of a piece and turns them into a model; tests put their own here. */
export interface GearSource {
  fetch(classId: number, shape: string): Promise<ArrayBuffer>;
  read(classId: number, shape: string, piece: GearPiece, bytes: ArrayBuffer): Promise<GearModel>;
}
const filesOf = ({ heroes, gearDir }: Pick<ActorAssets, 'heroes' | 'gearDir'>): GearSource => ({
  fetch: (classId, shape) => fetchGearPiece(GEAR_HEROES[classId]!, shape, gearDir),
  read: (classId, shape, piece, bytes) => readGearPiece(`${GEAR_HEROES[classId]!} ${shape}`, bytes, piece, heroes[classId]!.meshes[0]!),
});

/** A connection may hang without failing. Nobody waits longer than this for a hat. */
const PATIENCE = 12_000;
async function patiently(p: Promise<unknown>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([p, new Promise((done) => { timer = setTimeout(done, PATIENCE); })]);
  clearTimeout(timer);
}

/** Why there is no piece: its file did not come, which may change, or it came and cannot be used. */
type Missing = 'lost' | 'broken';

/**
 * Finds the piece for an item, and fetches it when it is asked for the first time. A piece is decoded only while it is
 * worn: decoded, a chest takes 13 MB. A piece that does not come leaves the hero in today's look.
 */
export class Wardrobe {
  readonly slots: Readonly<Record<GearSlotId, GearSlot>> = { helm: new GearSlot('helm'), chest: new GearSlot('chest') };
  /** By class and shape: on its way, or known to be missing. A piece that has arrived and is not in its slot yet is a model. */
  private readonly state = new Map<string, Promise<void> | GearModel | Missing>();
  private readonly bytes = new Map<string, Promise<ArrayBuffer>>();
  /** Last asked for. */
  private readonly want: Record<GearSlotId, string> = { helm: '', chest: '' };
  /** On their way, and waited for once in vain: the next level does not wait for them again. */
  private readonly late = new Set<string>();
  private fetching = false;
  private gone = false;

  /** `arrived` is called when a piece that was still on its way can be put on, or turned out to be missing. */
  constructor(private readonly gear: readonly (GearFile | null)[], private readonly source: GearSource, private readonly arrived: () => void) {}

  static of(assets: ActorAssets, arrived: () => void): Wardrobe {
    return new Wardrobe(assets.gear, filesOf(assets), arrived);
  }

  /** The look of an item on this class. Null while its piece is still on its way: ask again when `arrived` was called. */
  look(classId: number, slot: GearSlotId, base: string | null): Look | null {
    const hero = GEAR_HEROES[classId]!;
    const shape = shapeOf(hero, slot, base);
    const piece = this.gear[classId]?.pieces[shape];
    const body = this.bare(classId, slot);
    const key = `${classId} ${shape}`;
    if (this.want[slot] !== key) {
      // Whoever puts a missing piece on again asks for it again.
      const last = this.state.get(this.want[slot]);
      if (typeof last === 'string') this.state.delete(this.want[slot]);
      else if (last && 'pictures' in last) this.drop(this.want[slot], last);
      this.want[slot] = key;
    }
    // Not made yet: the manifest check says so, the game need not.
    if (!piece) return body;
    if (!piece.triangles) return { shape, piece, model: null };
    const { model } = this.slots[slot];
    const now = model && this.nameOf(model) === key ? model : this.state.get(key);
    if (typeof now === 'string') return body;
    if (now && 'pictures' in now) return { shape, piece, model: now };
    if (!now) this.state.set(key, this.open(key, slot, classId, shape, piece));
    return null;
  }

  /** The body itself. */
  bare(classId: number, slot: GearSlotId): Look {
    return { shape: DEFAULT_SHAPE[GEAR_HEROES[classId]!][slot], piece: null, model: null };
  }

  /** Copies a model into its slot, which takes it over. */
  fill(slot: GearSlotId, model: GearModel): void {
    this.state.delete(this.nameOf(model));
    this.slots[slot].write(model);
  }

  /** When everything that was asked for has arrived or is given up. A piece that hangs is waited for once. */
  async ready(): Promise<void> {
    const waiting = GEAR_SLOTS.map((s) => this.want[s]).filter((key) => !this.late.has(key) && this.state.get(key) instanceof Promise);
    if (!waiting.length) return;
    await patiently(Promise.all(waiting.map((key) => this.state.get(key))));
    // When one of them comes after all, open() puts it on.
    for (const key of waiting) if (this.state.get(key) instanceof Promise) this.late.add(key);
  }

  /**
   * Fetches the files of all pieces, one after the other and those of this class first, so that a helm that drops is
   * there when it is put on. Only their bytes are kept. Called again, with every level, it asks for what has not come yet.
   */
  prefetch(classId: number): void {
    if (this.fetching) return;
    this.fetching = true;
    void (async () => {
      for (const c of new Set([classId, ...this.gear.keys()])) for (const [shape, { triangles }] of Object.entries(this.gear[c]?.pieces ?? {})) {
        if (this.gone) return;
        if (!triangles) continue;
        // Who puts it on will hear about a file that fails. One that hangs must not keep the others.
        await patiently(this.fetch(c, shape).then(() => this.found(`${c} ${shape}`), () => {}));
      }
      this.fetching = false;
    })();
  }

  /** The file of a piece is here. If it was given up before, he still wears it: nobody has to take it off and put it on again. */
  private found(key: string): void {
    if (this.gone || this.state.get(key) !== 'lost') return;
    this.state.delete(key);
    this.arrived();
  }

  private readonly names = new WeakMap<GearModel, string>();
  private nameOf(m: GearModel): string {
    return this.names.get(m)!;
  }

  private fetch(classId: number, shape: string): Promise<ArrayBuffer> {
    const key = `${classId} ${shape}`;
    let p = this.bytes.get(key);
    if (!p) {
      p = this.source.fetch(classId, shape);
      this.bytes.set(key, p);
      p.catch(() => this.bytes.delete(key));
    }
    return p;
  }

  private async open(key: string, slot: GearSlotId, classId: number, shape: string, piece: GearPiece): Promise<void> {
    let model: GearModel | null = null;
    let missing: Missing = 'lost';
    try {
      const bytes = await this.fetch(classId, shape);
      missing = 'broken';
      model = await this.source.read(classId, shape, piece, bytes);
    } catch (e) {
      console.warn(`gear of the ${GEAR_HEROES[classId]!}: today's look instead of ${shape}. ${e instanceof Error ? e.message : String(e)}`);
    }
    this.late.delete(key);
    if (this.gone || this.want[slot] !== key) {
      // He has put on something else since.
      if (model) closeGear(model);
      this.state.delete(key);
      return;
    }
    if (model) this.names.set(model, key);
    this.state.set(key, model ?? missing);
    this.arrived();
  }

  private drop(key: string, model: GearModel): void {
    this.state.delete(key);
    closeGear(model);
  }

  dispose(): void {
    this.gone = true;
    for (const m of this.state.values()) if (typeof m !== 'string' && 'pictures' in m) closeGear(m);
    this.state.clear();
    this.bytes.clear();
    for (const s of GEAR_SLOTS) this.slots[s].dispose();
  }
}
