import { closeGlb, NUMBERS, openGlb, PACKED, TURN, WIDTH, type GltfAccessor, type GltfJson, type Numbers, type Packing } from '../src/game/core/packed-glb';

/**
 * Makes a model smaller on its way to the player (src/game/core/packed-glb.ts has the format and the way back).
 * What is lost: an eighth of a millimetre of a place, a quarter of a degree of a normal, less than a hundredth of a degree
 * of a turn. Pictures stay as they are, and so does the order of the triangles, which the gear counts on.
 */
const METRE = 1 / 4096;
/** Moves and scales of a clip: a bone carries everything that hangs on it. */
const MOVE = 1 / 16384;
const ANGLE = 1 / 32767;
const PICTURE = 1 / 65536;
const WEIGHT = 1 / 1024;
const UNITS: Readonly<Record<string, number>> = { POSITION: METRE, TEXCOORD_0: PICTURE, WEIGHTS_0: WEIGHT };

interface Model extends GltfJson {
  meshes?: { primitives: { attributes: Record<string, number>; indices?: number }[] }[];
  animations?: { channels: { sampler: number; target: { path: string } }[]; samplers: { input: number; output: number }[] }[];
}

function numbersOf({ accessors, bufferViews }: GltfJson, bin: Uint8Array, a: GltfAccessor): Numbers {
  const Type = NUMBERS[a.componentType as keyof typeof NUMBERS];
  const width = WIDTH[a.type];
  const view = bufferViews[a.bufferView ?? -1];
  if (!Type || !width || !view) throw new Error(`accessor ${accessors.indexOf(a)}: cannot pack ${a.type} of ${a.componentType}`);
  const each = Type.BYTES_PER_ELEMENT * width;
  const stride = view.byteStride ?? each;
  const from = (view.byteOffset ?? 0) + (a.byteOffset ?? 0);
  const tight = new Uint8Array(a.count * each);
  for (let i = 0; i < a.count; i++) tight.set(bin.subarray(from + i * stride, from + i * stride + each), i * each);
  return new Type(tight.buffer);
}

/** Differences without a sign, low bytes first, as few bytes as the largest one needs. */
function planes(numbers: ArrayLike<number>, width: number): { bytes: number; data: Uint8Array } {
  const n = numbers.length;
  const codes = new Uint32Array(n);
  let top = 0;
  for (let i = 0; i < n; i++) {
    const d = numbers[i]! - (i < width ? 0 : numbers[i - width]!);
    top = Math.max(top, codes[i] = d < 0 ? -2 * d - 1 : 2 * d);
  }
  if (top > 0x7fffffff) throw new Error('a step is too long');
  return split(codes, width, top);
}
function split(codes: Uint32Array, width: number, top: number): { bytes: number; data: Uint8Array } {
  const bytes = Math.max(1, Math.ceil((32 - Math.clz32(top)) / 8));
  const data = new Uint8Array(codes.length * bytes);
  for (let b = 0, o = 0; b < bytes; b++) for (let c = 0; c < width; c++) for (let i = c; i < codes.length; i += width) data[o++] = codes[i]! >>> (8 * b);
  return { bytes, data };
}

/** Directions folded onto a square. */
function turns(xyz: Numbers): Int32Array {
  const out = new Int32Array((xyz.length / 3) * 2);
  for (let i = 0, o = 0; i < xyz.length; i += 3) {
    const [x, y, z] = [xyz[i]!, xyz[i + 1]!, xyz[i + 2]!];
    const sum = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1;
    let [u, v] = [x / sum, y / sum];
    if (z < 0) [u, v] = [(1 - Math.abs(v)) * (u < 0 ? -1 : 1), (1 - Math.abs(u)) * (v < 0 ? -1 : 1)];
    out[o++] = Math.round(u * TURN);
    out[o++] = Math.round(v * TURN);
  }
  return out;
}

export function packGlb(glb: ArrayBuffer): ArrayBuffer {
  const { json, bin } = openGlb(glb);
  const model = json as Model;
  if (json.extensions?.[PACKED]) return glb;
  const chunks: Uint8Array[] = [];
  let end = 0;
  const put = (data: Uint8Array): number => {
    const at = end;
    chunks.push(data);
    end += data.length;
    return at;
  };
  const how: Packing[] = json.accessors.map(() => null);
  const code = (i: number, coding: 'step' | 'turn', numbers: ArrayLike<number>, width: number, unit: number): void => {
    const { bytes, data } = planes(numbers, width);
    how[i] = [coding, put(data), bytes, unit];
  };
  const inSteps = (numbers: Numbers, unit: number): Int32Array => Int32Array.from(numbers, (v) => Math.round(v / unit));

  // Which corner list and which attributes belong together. A list that two meshes share would have to be sorted for both.
  const seen = new Set<number>();
  for (const { attributes, indices } of (model.meshes ?? []).flatMap((m) => m.primitives)) {
    const own = [indices ?? -1, ...Object.values(attributes)];
    if (own.some((i) => i < 0 || seen.has(i))) throw new Error('meshes without corners, or that share their data, are not supported');
    for (const i of own) seen.add(i);
    const list = json.accessors[indices!]!;
    const corners = numbersOf(json, bin, list);
    // The vertices in the order in which the triangles ask for them, those that nobody asks for left out.
    const order = new Map<number, number>();
    const back = new Uint32Array(corners.length);
    let top = 0;
    corners.forEach((v: number, i: number) => {
      const newest = order.size;
      if (!order.has(v)) order.set(v, newest);
      top = Math.max(top, back[i] = newest - order.get(v)!);
    });
    const { bytes, data } = split(back, 1, top);
    how[indices!] = ['face', put(data), bytes, 1];
    for (const [name, i] of Object.entries(attributes)) {
      const a = json.accessors[i]!;
      const width = WIDTH[a.type]!;
      const old = numbersOf(json, bin, a);
      const now = old.slice(0, order.size * width);
      for (const [from, to] of order) for (let c = 0; c < width; c++) now[to * width + c] = old[from * width + c]!;
      a.count = order.size;
      const unit = a.componentType === 5126 ? UNITS[name] : 1;
      if (name === 'NORMAL') code(i, 'turn', turns(now), 2, 1);
      else if (unit === undefined) throw new Error(`no unit for ${name}`);
      else {
        const whole = inSteps(now, unit);
        code(i, 'step', whole, width, unit);
        if (a.min && a.max) for (let c = 0; c < width; c++) {
          const line = whole.filter((_, k) => k % width === c);
          a.min[c] = line.reduce((x, y) => Math.min(x, y), Infinity) * unit;
          a.max[c] = line.reduce((x, y) => Math.max(x, y), -Infinity) * unit;
        }
      }
    }
  }
  for (const { channels, samplers } of model.animations ?? []) for (const { sampler, target } of channels) {
    const i = samplers[sampler]!.output;
    const a = json.accessors[i]!;
    if (how[i] || a.componentType !== 5126) continue;
    const unit = target.path === 'rotation' ? ANGLE : MOVE;
    code(i, 'step', inSteps(numbersOf(json, bin, a), unit), WIDTH[a.type]!, unit);
  }

  // Everything else keeps its view: pictures, times of the clips, rest poses.
  const views = json.bufferViews;
  const names = new Map<number, number>();
  const keep = (i: number): number => {
    if (!names.has(i)) names.set(i, names.size);
    return names.get(i)!;
  };
  json.accessors.forEach((a, i) => {
    if (!how[i]) a.bufferView = keep(a.bufferView!);
    else {
      delete a.bufferView;
      delete a.byteOffset;
    }
  });
  for (const image of (json as { images?: { bufferView?: number }[] }).images ?? []) if (image.bufferView !== undefined) image.bufferView = keep(image.bufferView);
  json.bufferViews = [...names.keys()].map((i) => {
    const v = views[i]!;
    return { ...v, byteOffset: put(bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength)) };
  });
  json.buffers = [{ byteLength: end }];
  json.extensions = { ...json.extensions, [PACKED]: { accessors: how } };
  json.extensionsUsed = [...(json.extensionsUsed ?? []), PACKED];
  json.extensionsRequired = [...(json.extensionsRequired ?? []), PACKED];
  const all = new Uint8Array(end);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.length;
  }
  return closeGlb(json, all);
}
