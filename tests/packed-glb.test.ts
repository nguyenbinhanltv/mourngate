import { readdirSync, readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NUMBERS, openGlb, PACKED, unpackGlb, WIDTH, type GltfJson } from '@/game/core/packed-glb';
import { packGlb } from '../scripts/pack-glb';

const ROOT = join(import.meta.dirname, '../public/assets');
const read = (f: string): ArrayBuffer => Uint8Array.from(readFileSync(join(ROOT, f))).buffer;

interface Model extends GltfJson {
  meshes: { primitives: { attributes: Record<string, number>; indices: number }[] }[];
  animations?: { samplers: { input: number; output: number }[]; channels: { sampler: number; target: { path: string } }[] }[];
  images?: { bufferView: number }[];
}
const numbers = (json: GltfJson, bin: Uint8Array, i: number): Float64Array => {
  const a = json.accessors[i]!;
  const v = json.bufferViews[a.bufferView!]!;
  const Type = NUMBERS[a.componentType as keyof typeof NUMBERS];
  const width = WIDTH[a.type]!;
  const step = v.byteStride ?? width * Type.BYTES_PER_ELEMENT;
  const out = new Float64Array(a.count * width);
  for (let k = 0; k < a.count; k++) {
    const at = (v.byteOffset ?? 0) + (a.byteOffset ?? 0) + k * step;
    out.set(new Type(bin.slice(at, at + width * Type.BYTES_PER_ELEMENT).buffer), k * width);
  }
  return out;
};
const worst = (a: ArrayLike<number>, b: ArrayLike<number>): number => {
  let w = a.length === b.length ? 0 : Infinity;
  for (let i = 0; i < a.length; i++) w = Math.max(w, Math.abs(a[i]! - b[i]!));
  return w;
};
/** The corners of a mesh in the order of its triangles: the numbering of the vertices is free. */
const corners = (json: GltfJson, bin: Uint8Array, data: number, index: number): Float64Array => {
  const [all, order] = [numbers(json, bin, data), numbers(json, bin, index)];
  const w = WIDTH[json.accessors[data]!.type]!;
  const out = new Float64Array(order.length * w);
  order.forEach((v, i) => out.set(all.subarray(v * w, v * w + w), i * w));
  return out;
};

describe('a packed model', () => {
  // The largest skinned one, a small one, one of the gear, which counts on the order of its triangles, and one with many pieces.
  it.each(['characters/cantor/cantor.glb', 'characters/weapon-falchion/weapon-falchion.glb', 'gear/penitent/hauberk.glb', 'env/arch.glb'])('is the same one after the way: %s', (file) => {
    const own = read(file);
    const packed = packGlb(own);
    const [a, b] = [openGlb(own), openGlb(unpackGlb(packed))];
    const [was, is] = [a.json as Model, b.json as Model];
    expect(is.extensionsUsed ?? []).not.toContain(PACKED);
    expect(is.accessors.map((x) => [x.componentType, x.type])).toEqual(was.accessors.map((x) => [x.componentType, x.type]));
    const off: Record<string, number> = {};
    was.meshes.forEach((m, i) => m.primitives.forEach((p, k) => {
      const q = is.meshes[i]!.primitives[k]!;
      for (const [name, at] of Object.entries(p.attributes)) off[name] = Math.max(off[name] ?? 0, worst(corners(was, a.bin, at, p.indices), corners(is, b.bin, q.attributes[name]!, q.indices)));
    }));
    was.animations?.forEach((c, i) => c.samplers.forEach((s, k) => {
      const t = is.animations![i]!.samplers[k]!;
      off.time = Math.max(off.time ?? 0, worst(numbers(was, a.bin, s.input), numbers(is, b.bin, t.input)));
      off.pose = Math.max(off.pose ?? 0, worst(numbers(was, a.bin, s.output), numbers(is, b.bin, t.output)));
    }));
    // An eighth of a millimetre, a quarter of a degree, a hundredth of a pixel of a 2048 px picture.
    const limits: Record<string, number> = { POSITION: 0.000125, NORMAL: 0.0045, TEXCOORD_0: 0.00001, COLOR_0: 0, JOINTS_0: 0, WEIGHTS_0: 0.0006, time: 0, pose: 0.00004 };
    for (const [name, v] of Object.entries(off)) expect(v, `${name} is off`).toBeLessThanOrEqual(limits[name]!);
    was.images!.forEach((m, i) => {
      const bytes = ({ json, bin }: typeof a, view: number): Uint8Array => bin.subarray(json.bufferViews[view]!.byteOffset ?? 0, (json.bufferViews[view]!.byteOffset ?? 0) + json.bufferViews[view]!.byteLength);
      expect(Buffer.compare(bytes(a, m.bufferView), bytes(b, is.images![i]!.bufferView))).toBe(0);
    });
    expect(gzipSync(new Uint8Array(packed)).length).toBeLessThan(gzipSync(new Uint8Array(own)).length * 0.95);
  });

  it('is packed once, and what is not packed comes back as it is', () => {
    const own = read('characters/weapon-falchion/weapon-falchion.glb');
    const packed = packGlb(own);
    expect(packGlb(packed)).toBe(packed);
    expect(unpackGlb(own)).toBe(own);
  });
});

it('every model has been through scripts/shrink-pictures.mjs', () => {
  const models = readdirSync(ROOT, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.glb'));
  expect(models.length).toBeGreaterThan(20);
  expect(models.filter((f) => !(openGlb(read(f)).json as { asset?: { extras?: { pictures?: number } } }).asset?.extras?.pictures)).toEqual([]);
});
