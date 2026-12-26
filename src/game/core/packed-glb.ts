/**
 * How a build sends its models. scripts/pack-glb.ts writes every number as its difference to the number before, in whole
 * steps of a unit, low bytes apart from high bytes: that way the gzip of the server finds the repetition. A file is a
 * third of what the exporter wrote, without its pictures, and any GLB reader takes it once unpackGlb() has run.
 * The dev server sends the files as they are.
 */
export const PACKED = 'MOURNGATE_packed';
/** `turn` is a direction in two numbers (octahedral), `face` a corner counted back from the newest one so far. */
export type Coding = 'step' | 'turn' | 'face';
/** One per accessor, null for one that kept its bufferView: coding, first byte in the binary part, bytes per number, unit. */
export type Packing = readonly [coding: Coding, at: number, bytes: number, unit: number] | null;

export interface GltfAccessor {
  bufferView?: number;
  byteOffset?: number;
  componentType: number;
  normalized?: boolean;
  count: number;
  type: string;
  min?: number[];
  max?: number[];
}
export interface GltfView { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number; target?: number }
export interface GltfJson {
  accessors: GltfAccessor[];
  bufferViews: GltfView[];
  buffers: { byteLength: number }[];
  extensions?: Record<string, unknown>;
  extensionsUsed?: string[];
  extensionsRequired?: string[];
}

export const NUMBERS = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array } as const;
export type Numbers = InstanceType<(typeof NUMBERS)[keyof typeof NUMBERS]>;
export const WIDTH: Readonly<Record<string, number>> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
/** Steps of a direction from the middle to the edge of its octahedron: a quarter of a degree at most. */
export const TURN = 511;

const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;
const even = (n: number): number => (n + 3) & ~3;

export function openGlb(glb: ArrayBuffer): { json: GltfJson; bin: Uint8Array<ArrayBuffer> } {
  const head = new DataView(glb);
  const size = head.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, size))) as GltfJson;
  return { json, bin: 28 + size <= glb.byteLength ? new Uint8Array(glb, 28 + size, head.getUint32(20 + size, true)) : new Uint8Array() };
}

export function closeGlb(json: GltfJson, bin: Uint8Array): ArrayBuffer {
  const text = new TextEncoder().encode(JSON.stringify(json));
  const size = even(text.length);
  const out = new Uint8Array(28 + size + even(bin.length));
  const head = new DataView(out.buffer);
  [0x46546c67, 2, out.length, size, JSON_CHUNK].forEach((v, i) => head.setUint32(i * 4, v, true));
  out.fill(32, 20, 20 + size).set(text, 20);
  head.setUint32(20 + size, even(bin.length), true);
  head.setUint32(24 + size, BIN_CHUNK, true);
  out.set(bin, 28 + size);
  return out.buffer;
}

/** The whole numbers of one accessor, `width` side by side. */
function steps(from: Uint8Array, at: number, bytes: number, count: number, width: number): Int32Array {
  const out = new Int32Array(count * width);
  for (let b = 0, o = at; b < bytes; b++) for (let c = 0; c < width; c++) for (let i = c; i < out.length; i += width) out[i]! |= from[o++]! << (8 * b);
  for (let i = 0; i < out.length; i++) out[i] = ((out[i]! >>> 1) ^ -(out[i]! & 1)) + (i < width ? 0 : out[i - width]!);
  return out;
}

function write([coding, at, bytes, unit]: NonNullable<Packing>, from: Uint8Array, count: number, width: number, to: Numbers): void {
  if (coding === 'face') {
    let next = 0;
    for (let i = 0; i < count; i++) {
      let back = 0;
      for (let b = 0; b < bytes; b++) back |= from[at + b * count + i]! << (8 * b);
      to[i] = next - back;
      if (!back) next++;
    }
  } else if (coding === 'turn') {
    const two = steps(from, at, bytes, count, 2);
    for (let i = 0; i < count; i++) {
      let x = two[i * 2]! / TURN;
      let y = two[i * 2 + 1]! / TURN;
      const z = 1 - Math.abs(x) - Math.abs(y);
      const under = Math.max(0, -z);
      x -= x < 0 ? -under : under;
      y -= y < 0 ? -under : under;
      const long = Math.hypot(x, y, z);
      to[i * 3] = x / long;
      to[i * 3 + 1] = y / long;
      to[i * 3 + 2] = z / long;
    }
  } else {
    const all = steps(from, at, bytes, count, width);
    for (let i = 0; i < all.length; i++) to[i] = all[i]! * unit;
  }
}

/** The GLB that a packed one was made of, in the storage formats that the exporter chose. Any other GLB comes back as it is. */
export function unpackGlb(glb: ArrayBuffer): ArrayBuffer {
  const { json, bin } = openGlb(glb);
  const packed = json.extensions?.[PACKED] as { accessors: Packing[] } | undefined;
  if (!packed) return glb;
  const views = [...json.bufferViews];
  let end = 0;
  const place = (byteLength: number): number => {
    const at = end;
    end += even(byteLength);
    return at;
  };
  const kept = json.bufferViews.map((v) => place(v.byteLength));
  const jobs = json.accessors.flatMap((a, i) => {
    const how = packed.accessors[i];
    if (!how) return [];
    const width = WIDTH[a.type]!;
    const Type = NUMBERS[a.componentType as keyof typeof NUMBERS];
    const byteLength = a.count * width * Type.BYTES_PER_ELEMENT;
    const at = place(byteLength);
    a.bufferView = views.push({ buffer: 0, byteOffset: at, byteLength }) - 1;
    return [{ how, count: a.count, width, Type, at }];
  });
  const out = new Uint8Array(end);
  json.bufferViews.forEach((v, i) => out.set(bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength), kept[i]!));
  for (const { how, count, width, Type, at } of jobs) write(how, bin, count, width, new Type(out.buffer, at, count * width));
  json.bufferViews = views.map((v, i) => (i < kept.length ? { ...v, byteOffset: kept[i]! } : v));
  json.buffers = [{ byteLength: end }];
  delete json.extensions![PACKED];
  for (const list of [json.extensionsUsed, json.extensionsRequired]) if (list?.includes(PACKED)) list.splice(list.indexOf(PACKED), 1);
  if (!json.extensionsRequired?.length) delete json.extensionsRequired;
  return closeGlb(json, out);
}
