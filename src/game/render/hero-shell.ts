import { BufferAttribute, BufferGeometry, type MeshStandardMaterial, type SkinnedMesh } from 'three/webgpu';
import { GEAR_ROOM, GEAR_SLOTS, type GearFile, type GearSlotId } from '@/contracts/gear';
import { unpack, type GearModel } from './gear-loader';
import { rewrite, type GearSlot } from './wardrobe';

/** A piece as it is drawn: the tail of it may be left out. */
export interface Worn {
  model: GearModel;
  triangles: number;
}

interface Block { from: number; model: GearModel | null }

/**
 * The outline of a dressed hero: body, helm and chest in one mesh. It throws both of his shadows, stands behind walls for
 * him and leaves the afterimages of an evade, so that a piece of gear costs a draw in the view and nowhere else. A block of
 * vertices is kept free for each slot; a change of gear writes that block and the list of triangles.
 */
export class HeroShell {
  readonly geometry = new BufferGeometry();
  /** Which vertices belong to which surface: from this one up to the first of the next. */
  readonly surfaces: readonly { readonly from: number; readonly surface: MeshStandardMaterial }[];
  private readonly body: Uint32Array;
  /** Runs of its triangles, [from, to), in the order in which they are drawn. */
  private readonly runs: readonly (readonly [number, number])[];
  private readonly blocks = {} as Record<GearSlotId, Block>;

  /**
   * The meshes of a hero share one skeleton, see loadCharacter. Their surfaces are the materials they wear now.
   * `parts` as in gear.json. Seen through a wall, the layers of a body cover each other in the order they are drawn, and
   * the files are sorted for the cuts: helm first, linen last, so that the linen would lie on helm and pauldron. The
   * vertices still have the order in which the body was made, limbs and belt after the cloth, and the parts go by that.
   */
  constructor(meshes: readonly SkinnedMesh[], slots: Readonly<Record<GearSlotId, GearSlot>>, parts?: GearFile['parts']) {
    const counts = meshes.map((m) => m.geometry.getAttribute('position').count);
    const surfaces: { from: number; surface: MeshStandardMaterial }[] = [];
    let total = 0;
    meshes.forEach(({ material }, i) => {
      surfaces.push({ from: total, surface: material as MeshStandardMaterial });
      total += counts[i]!;
    });
    for (const slot of GEAR_SLOTS) {
      this.blocks[slot] = { from: total, model: null };
      surfaces.push({ from: total, surface: slots[slot].surface });
      total += GEAR_ROOM[slot].vertices;
    }
    this.surfaces = surfaces;
    const data = {
      position: new Float32Array(total * 3), normal: new Float32Array(total * 3), uv: new Float32Array(total * 2),
      // 32 bits for the reason given in GearSlot.
      skinIndex: new Uint32Array(total * 4), skinWeight: new Float32Array(total * 4),
    };
    const triangles: number[] = [];
    let from = 0;
    meshes.forEach(({ geometry: g }, i) => {
      const n = counts[i]!;
      for (const [name, size] of [['position', 3], ['normal', 3], ['skinIndex', 4], ['skinWeight', 4]] as const) unpack(g.getAttribute(name), data[name].subarray(from * size, (from + n) * size));
      const uv = g.getAttribute('uv');
      if (uv) unpack(uv, data.uv.subarray(from * 2, (from + n) * 2));
      if (g.index) for (const k of g.index.array) triangles.push(k + from);
      else for (let k = 0; k < n; k++) triangles.push(k + from);
      from += n;
    });
    this.body = Uint32Array.from(triangles);
    let at = 0;
    this.runs = (parts ?? [['all', triangles.length / 3] as const])
      .map(([, n]) => [at, at += n] as const)
      .map((run) => ({ run, first: this.body.subarray(run[0] * 3, run[1] * 3).reduce((a, b) => Math.min(a, b), Infinity) }))
      .sort((a, b) => a.first - b.first)
      .map(({ run }) => run);
    for (const name of ['position', 'normal'] as const) this.geometry.setAttribute(name, new BufferAttribute(data[name], 3));
    for (const name of ['skinIndex', 'skinWeight'] as const) this.geometry.setAttribute(name, new BufferAttribute(data[name], 4));
    this.geometry.setAttribute('uv', new BufferAttribute(data.uv, 2));
    const room = triangles.length + GEAR_SLOTS.reduce((n, s) => n + GEAR_ROOM[s].triangles * 3, 0);
    this.geometry.setIndex(new BufferAttribute(total > 65_535 ? new Uint32Array(room) : new Uint16Array(room), 1));
    this.write(0, triangles.length / 3, { helm: null, chest: null });
  }

  /** Shows the triangles `start` up to `end` of the body, and what is worn over it. */
  write(start: number, end: number, worn: Record<GearSlotId, Worn | null>): void {
    const { attributes, index } = this.geometry;
    const list = index!.array;
    let n = 0;
    for (const [from, to] of this.runs) {
      const part = this.body.subarray(Math.max(from, start) * 3, Math.min(to, end) * 3);
      list.set(part, n);
      n += part.length;
    }
    for (const slot of GEAR_SLOTS) {
      const piece = worn[slot];
      if (!piece) continue;
      const { model, triangles } = piece;
      const block = this.blocks[slot];
      if (block.model !== model) {
        block.model = model;
        for (const [name, data, size] of [['position', model.position, 3], ['normal', model.normal, 3], ['uv', model.uv, 2], ['skinIndex', model.joints, 4], ['skinWeight', model.weights, 4]] as const) rewrite(attributes[name] as BufferAttribute, data, block.from * size);
      }
      for (let k = 0; k < triangles * 3; k++) list[n++] = model.index[k]! + block.from;
    }
    index!.addUpdateRange(0, n);
    index!.needsUpdate = true;
    this.geometry.setDrawRange(0, n);
  }

  dispose(): void {
    this.geometry.dispose();
  }
}
