import type { Glb, Gltf } from '../../../scripts/asset-manifest';
import { writeGlb } from '../../../scripts/sync-from-studio';

export interface FigureClip { name: string; seconds: number; travel?: number; extras?: Record<string, unknown> }
export interface FigureOptions {
  /** 'mg': bone names of our Blender toolkit. 'vrm': any names plus the VRM humanoid table, as the studio writes them. */
  rig?: 'mg' | 'vrm';
  /** VRM terms, merged over a set that allows everything the import needs. */
  meta?: Record<string, unknown>;
  scale?: number;
  lift?: number;
  /** Turn it round to face -Z. */
  backwards?: boolean;
  /** Which nodes carry the travel of the clips. */
  mover?: 'root' | 'hips';
  clips?: FigureClip[];
  sockets?: string[];
}

const VRM_BONES = { hips: 'hips', chest: 'upperChest', head: 'head', upperarm_L: 'leftUpperArm', upperarm_R: 'rightUpperArm', hand_L: 'leftHand', hand_R: 'rightHand' } as const;

/** A 1.6 m T-pose figure: seven bones, one skinned box, one key track per clip. Left is +X, front is +Z. */
export function figure(o: FigureOptions = {}): Glb {
  const k = o.scale ?? 1;
  const side = o.backwards ? -1 : 1;
  const parts: Buffer[] = [];
  let size = 0;
  const json: Gltf = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0, 8] }], nodes: [], accessors: [], bufferViews: [], animations: [] };
  const put = (data: Float32Array | Uint16Array, type: string, extra: object = {}): number => {
    const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    const padded = Buffer.concat([bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4)]);
    json.bufferViews?.push({ buffer: 0, byteOffset: size, byteLength: bytes.length });
    parts.push(padded);
    size += padded.length;
    const width = { SCALAR: 1, VEC3: 3, VEC4: 4, MAT4: 16 }[type] as number;
    return (json.accessors?.push({ bufferView: (json.bufferViews?.length ?? 0) - 1, componentType: data instanceof Float32Array ? 5126 : 5123, count: data.length / width, type, ...extra }) ?? 0) - 1;
  };

  const at = (x: number, y: number, z = 0): number[] => [x * side * k, y * k, z * side * k];
  const lift = (o.lift ?? 0) * k;
  json.nodes?.push(
    { name: 'root', children: [1], translation: [0, lift, 0] },
    { name: 'hips', children: [2], translation: at(0, 0.85) },
    { name: 'chest', children: [3, 4, 6], translation: at(0, 0.35) },
    { name: 'head', translation: at(0, 0.2) },
    { name: 'upperarm_L', children: [5], translation: at(0.18, 0.1) },
    { name: 'hand_L', translation: at(0.45, 0) },
    { name: 'upperarm_R', children: [7], translation: at(-0.18, 0.1) },
    { name: 'hand_R', translation: at(-0.45, 0) },
    { name: 'body', mesh: 0, skin: 0 },
  );
  const corners = [0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) => [(i & 1 ? 0.3 : -0.3) * k, (i & 2 ? 1.6 : 0) * k, (i & 4 ? 0.15 : -0.15) * k]);
  const faces = [0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6, 0, 1, 4, 1, 5, 4, 2, 6, 3, 3, 6, 7, 0, 4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5];
  const inverse = new Float32Array(7 * 16);
  const rest = [[0, 0.85], [0, 1.2], [0, 1.4], [0.18, 1.3], [0.63, 1.3], [-0.18, 1.3], [-0.63, 1.3]] as const;
  rest.forEach(([x, y], j) => {
    for (const d of [0, 5, 10, 15]) inverse[j * 16 + d] = 1;
    inverse[j * 16 + 12] = -x * side * k;
    inverse[j * 16 + 13] = -y * k;
  });
  const weights = new Float32Array(32);
  for (let v = 0; v < 8; v++) weights[v * 4] = 1;
  json.meshes = [{ primitives: [{ attributes: { POSITION: put(new Float32Array(corners), 'VEC3'), JOINTS_0: put(new Uint16Array(32), 'VEC4'), WEIGHTS_0: put(weights, 'VEC4') }, indices: put(new Uint16Array(faces), 'SCALAR') }] }];
  json.skins = [{ joints: [1, 2, 3, 4, 5, 6, 7], inverseBindMatrices: put(inverse, 'MAT4') }];

  for (const c of o.clips ?? [{ name: 'idle', seconds: 2 }]) {
    const keys = [0, 0.5, 1];
    const mover = o.mover ?? 'hips';
    const base = json.nodes?.[mover === 'root' ? 0 : 1]?.translation as number[];
    const input = put(new Float32Array(keys.map((t) => t * c.seconds)), 'SCALAR', { min: [0], max: [c.seconds] });
    const output = put(new Float32Array(keys.flatMap((t) => [base[0] as number, base[1] as number, (base[2] as number) + t * (c.travel ?? 0) * side])), 'VEC3');
    json.animations?.push({ name: c.name, channels: [{ sampler: 0, target: { node: mover === 'root' ? 0 : 1, path: 'translation' } }], samplers: [{ input, output }], ...(c.extras ? { extras: c.extras } : {}) });
  }
  for (const name of o.sockets ?? []) {
    const i = (json.nodes?.push({ name }) ?? 0) - 1;
    (json.nodes?.[2] as { children: number[] }).children.push(i);
  }
  if (o.rig === 'vrm') {
    const human = Object.fromEntries((json.nodes ?? []).flatMap((n, i) => (n.name && n.name in VRM_BONES ? [[VRM_BONES[n.name as keyof typeof VRM_BONES], { node: i }]] : [])));
    json.extensionsUsed = ['VRMC_vrm'];
    json.extensions = { VRMC_vrm: { specVersion: '1.0', humanoid: { humanBones: human }, meta: { allowRedistribution: true, modification: 'allowModificationRedistribution', commercialUsage: 'corporation', ...o.meta } } };
    json.nodes?.forEach((n, i) => { if (n.name && n.name !== 'root' && !o.sockets?.includes(n.name)) n.name = `J_${i}`; });
  }
  json.buffers = [{ byteLength: size }];
  return { json, bin: Buffer.concat(parts) };
}
export const figureBytes = (o?: FigureOptions): Buffer => writeGlb(figure(o));
