import {
  BufferAttribute, BufferGeometry, DynamicDrawUsage, type EventDispatcher, Frustum, Group, InstancedBufferAttribute, InstancedBufferGeometry, Matrix4, Mesh, MeshStandardNodeMaterial, Quaternion, Vector3,
  type Node,
} from 'three/webgpu';
import { cameraPosition, cameraViewMatrix, float, mix, mrt, normalize, output, positionWorld, smoothstep, step, vec2, vec3, vec4 } from 'three/tsl';
import { BELL_HANG, KIT, type KitPiece, type KitPieceId } from '@/contracts/kit';
import { CellType, type LevelDef, type LightDef, type StationKind } from '@/contracts/level';
import { CAP, CELL } from '../core/constants';
import { BreakableKind, ContractKind, ContractState } from '../core/ids';
import { LOOKS } from '../core/looks';
import { clamp01, damp } from '../core/math';
import { Rng } from '../core/rng';
import { inGrave } from '../sim/contracts';
import { ChestState } from '../sim/director';
import { gateOpen } from '../sim/nav';
import type { World } from '../sim/world';
import { bellGlyphs, BellsView } from './bells-view';
import { createFooting, deep, type FloorPlan } from './footing';
import { createFixtures, GlyphKind, type Fixtures, type FlameSize, type FlameSpec, type GlyphSpec, type MistSpec, type ShaftSpec } from './fixtures';
import { GroundBaker, setGround } from './ground-field';
import { dealLooks, type Kit, type KitAsset } from './kit-loader';
import { bakeGlow, bakeMask, cellAt, distanceField, fbm, OCCLUDER_KEEP, SHAFT_RADIUS, topAndSnow, type EnvRole, type LevelFields } from './materials-env';
import { createTerrain } from './terrain';
import type { LevelView, Stage } from './types';
import { HERO_SHADOW_LAYER, U } from './uniforms';

const STATION_PIECE: Readonly<Record<StationKind, KitPieceId>> = {
  smith: 'anvil', stash: 'stash_reliquary', waypoint: 'waypoint', exit: 'portal_frame', shrine: 'shrine', chest: 'chest', basin: 'water_basin',
};
/** What has to be there before the level is built (`Kit.need`): a station is no prop, and the basin comes from a late file. */
export const piecesOf = (level: LevelDef): { piece: string }[] => [...level.props, ...level.stations.map((s) => ({ piece: STATION_PIECE[s.kind] }))];
const BREAKABLE_PIECE: readonly KitPieceId[] = ['urn', 'crate', 'barrel'];

/** Black water of the arena, below the floor. */
const WATER_LEVEL = -0.35;
/** The ground field reaches this far past the level, metres: the hill behind the walls. */
const GROUND_MARGIN = 4;
/** Extra radius for culling, so that casters just outside the picture keep their shadow in it. */
const CULL_MARGIN = 3.4;
/** The visible sets are rebuilt when the camera has moved this far, metres. */
const CULL_STEP = 0.5;
/** For everything without a shadow: what the camera can move, and shake, before the next rebuild. */
const CULL_SLACK = CULL_STEP + 0.15;
/** World height above everything, for parts of the role clip that are never cut. */
const NO_CLIP = 1e4;
/** Seconds for an occluder to vanish or come back. */
const FADE_TIME = 0.18;
/** Seconds that it stays away after it has hidden him for the last time. In a fight he crosses the same line of sight again and again. */
const STAY_AWAY = 0.9;

const UP = new Vector3(0, 1, 0);
const _q = new Quaternion();
const _q2 = new Quaternion();
const _v = new Vector3();
const _m = new Matrix4();
const _frustum = new Frustum();

// --------------------------------------------------------------------------------------------------------- instances

/**
 * All instances of one kit piece in one role, drawn with one call per part. The instance buffers hold only what is
 * near the view: `refresh` compacts the visible ones to the front, so draw calls depend on the number of different
 * pieces in sight, not on the size of the level.
 */
class PieceBatch {
  readonly meshes: Mesh[] = [];
  private readonly a: Float32Array;
  private readonly b: Float32Array;
  private readonly c: Float32Array;
  private readonly radius: Float32Array;
  private readonly hidden: Uint8Array;
  /** Position in the GPU buffers, -1 = culled. */
  private readonly slot: Int32Array;
  private readonly gpuA: InstancedBufferAttribute;
  private readonly gpuB: InstancedBufferAttribute;
  private readonly gpuC: InstancedBufferAttribute;
  private readonly ranges = [{ start: 0, count: 0 }, { start: 0, count: 0 }, { start: 0, count: 0 }];
  private readonly geometries: InstancedBufferGeometry[] = [];
  private readonly margin: number;
  count = 0;

  constructor(readonly asset: KitAsset, kit: Kit, role: EnvRole, readonly capacity: number, shadow: boolean) {
    this.margin = shadow ? CULL_MARGIN : CULL_SLACK;
    this.a = new Float32Array(capacity * 4);
    this.b = new Float32Array(capacity * 4);
    this.c = new Float32Array(capacity * 4);
    this.radius = new Float32Array(capacity);
    this.hidden = new Uint8Array(capacity);
    this.slot = new Int32Array(capacity).fill(-1);
    const gpu = (): InstancedBufferAttribute => new InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(DynamicDrawUsage);
    this.gpuA = gpu();
    this.gpuB = gpu();
    this.gpuC = gpu();
    for (const part of asset.parts) {
      const g = new InstancedBufferGeometry();
      g.index = part.geometry.index;
      for (const [k, attr] of Object.entries(part.geometry.attributes)) g.setAttribute(k, attr);
      g.setAttribute('iA', this.gpuA);
      g.setAttribute('iB', this.gpuB);
      g.setAttribute('iC', this.gpuC);
      g.instanceCount = 0;
      const mesh = new Mesh(g, kit.material(part.source, role));
      mesh.name = `${asset.id}:${role}`;
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      mesh.castShadow = shadow;
      // After walls and actors: what they hide is then rejected by depth.
      if (isGround(role)) mesh.renderOrder = 1;
      mesh.receiveShadow = true;
      // Low things throw their shadow from the light at the hero only; in the soft key light it would hardly show.
      if (shadow && KIT[asset.id].solid !== 0 && KIT[asset.id].size[2] < 1.3) mesh.layers.set(HERO_SHADOW_LAYER);
      this.geometries.push(g);
      this.meshes.push(mesh);
    }
  }

  /** `extra`: clip height for the role clip, `topAndSnow` for occluders, else how much of the snow stays on it. */
  add(x: number, y: number, z: number, yaw: number, scale: number, tint: number, seed: number, extra = 1): number {
    const i = this.count++;
    this.c.set([tint, seed, 0, extra], i * 4);
    this.move(i, x, y, z, _q.setFromAxisAngle(UP, yaw), scale);
    this.radius[i] = this.asset.radius * scale;
    return i;
  }
  /** Writes a transform; visible at once when the instance is in the buffers. */
  move(i: number, x: number, y: number, z: number, q: Quaternion, scale: number): void {
    const o = i * 4;
    this.a[o] = x; this.a[o + 1] = y; this.a[o + 2] = z; this.a[o + 3] = scale;
    this.b[o] = q.x; this.b[o + 1] = q.y; this.b[o + 2] = q.z; this.b[o + 3] = q.w;
    const s = this.slot[i]!;
    if (s < 0) return;
    this.copy(this.a, i, this.gpuA, s);
    this.copy(this.b, i, this.gpuB, s);
    this.upload(this.gpuA, 0);
    this.upload(this.gpuB, 1);
  }
  fade(i: number, v: number): void {
    this.c[i * 4 + 2] = v;
    const s = this.slot[i]!;
    if (s < 0) return;
    this.gpuC.array[s * 4 + 2] = v;
    this.upload(this.gpuC, 2);
  }
  /** Height above which an instance of the role clip is not drawn. */
  clip(i: number, height: number): void {
    this.c[i * 4 + 3] = height;
    const s = this.slot[i]!;
    if (s < 0) return;
    this.gpuC.array[s * 4 + 3] = height;
    this.upload(this.gpuC, 2);
  }
  /** Takes effect with the next refresh. */
  hide(i: number, on: boolean): void {
    this.hidden[i] = on ? 1 : 0;
  }

  /** Without a frustum everything is drawn, hidden or not: that is for compiling ahead of time. */
  refresh(frustum: Frustum | null): void {
    let n = 0;
    const { a } = this, planes = frustum?.planes;
    for (let i = 0; i < this.count; i++) {
      this.slot[i] = -1;
      const o = i * 4;
      if (planes) {
        if (this.hidden[i]) continue;
        const r = this.radius[i]! + this.margin;
        let out = false;
        // The first four planes are the sides; near and far do not matter for this camera.
        for (let k = 0; k < 4 && !out; k++) {
          const p = planes[k]!;
          out = p.normal.x * a[o]! + p.normal.y * a[o + 1]! + p.normal.z * a[o + 2]! + p.constant < -r;
        }
        if (out) continue;
      }
      this.copy(this.a, i, this.gpuA, n);
      this.copy(this.b, i, this.gpuB, n);
      this.copy(this.c, i, this.gpuC, n);
      this.slot[i] = n++;
    }
    for (const g of this.geometries) g.instanceCount = n;
    for (const mesh of this.meshes) mesh.visible = n > 0;
    if (n === 0) return;
    this.upload(this.gpuA, 0, n);
    this.upload(this.gpuB, 1, n);
    this.upload(this.gpuC, 2, n);
  }

  private copy(from: Float32Array, i: number, to: InstancedBufferAttribute, s: number): void {
    const t = to.array as Float32Array, o = i * 4, p = s * 4;
    t[p] = from[o]!; t[p + 1] = from[o + 1]!; t[p + 2] = from[o + 2]!; t[p + 3] = from[o + 3]!;
  }
  private upload(attr: InstancedBufferAttribute, which: number, n = this.geometries[0]!.instanceCount): void {
    const range = this.ranges[which]!;
    range.count = n * 4;
    if (attr.updateRanges.length === 0) attr.updateRanges.push(range);
    attr.needsUpdate = true;
  }

  dispose(): void {
    for (const g of this.geometries) g.dispose();
    // The materials live on with the kit, so three only frees what it keeps per mesh when the mesh itself says goodbye.
    for (const mesh of this.meshes) (mesh as unknown as EventDispatcher<{ dispose: object }>).dispatchEvent({ type: 'dispose' });
  }
}

class Batches {
  readonly all: PieceBatch[] = [];
  private readonly byKey = new Map<string, PieceBatch>();
  private readonly wanted = new Map<string, number>();

  constructor(private readonly kit: Kit, private readonly ground: Group, private readonly props: Group) {}

  /** First pass: count, so buffers are allocated once at their final size. */
  want(id: KitPieceId, role: EnvRole, n = 1): void {
    const key = `${id}/${role}`;
    this.wanted.set(key, (this.wanted.get(key) ?? 0) + n);
  }
  get(id: KitPieceId, role: EnvRole): PieceBatch {
    const key = `${id}/${role}`;
    let batch = this.byKey.get(key);
    if (!batch) {
      batch = new PieceBatch(this.kit.get(id), this.kit, role, this.wanted.get(key)!, !isGround(role) && castsShadow(id));
      this.byKey.set(key, batch);
      this.all.push(batch);
      (isGround(role) ? this.ground : this.props).add(...batch.meshes);
    }
    return batch;
  }
}

const FLOOR_PIECE = /^(floor_|arena_wedge|arena_center)/;
const isGround = (role: EnvRole): boolean => role === 'floor' || role === 'yard' || role === 'cloth';
const roleOf = (id: KitPieceId, y: number, scale: number, forced: boolean | undefined): EnvRole => {
  if (id.startsWith('rug_')) return 'cloth';
  if (id.startsWith('snow_drift')) return 'drift';
  if (FLOOR_PIECE.test(id)) return 'floor';
  const kit: KitPiece = KIT[id];
  // Things that hang on walls have to leave together with the wall.
  const hangs = kit.solid === 0 && y > 0.5;
  return forced ?? (kit.occluder || hangs || (kit.solid !== 0 && y + kit.size[2] * scale > 1.6 && !NEVER_FADES.has(id))) ? 'occluder' : 'prop';
};
/** Low things that people walk over: what is painted on the ground climbs them. */
const STEPS = /^(dais|waypoint|grave_mound|snow_drift)/;
/** Pieces whose upper side is ground. */
const CARRIES = /^(floor_|rug_|cliff_|dais|waypoint|grave_mound|snow_drift)/;
const NEVER_FADES: ReadonlySet<string> = new Set<KitPieceId>(['facade', 'cliff_a', 'cliff_b', 'stair_2', 'stair_4', 'stair_side', 'portal_frame']);
/** Fell after the last snow. */
const FRESH = /^(corpse|bones|skull|bell_fallen)/;
/** The snow at the edge of a yard belongs to the ground (brink.ts); on the rock below it only a little stays. */
const SWEPT = /^cliff/;
/** Broken stones that the feet push about: under a clean white top they looked like crumpled paper. */
const LOOSE = /^(rubble_s|shard_)/;
/** What lies flat on the ground or on a wall gains nothing from a shadow but costs a draw in the shadow pass. */
const castsShadow = (id: KitPieceId): boolean => id !== 'torch_wall' && id !== 'banner_wall' && id !== 'bell_standing_bell' && KIT[id].size[2] >= (KIT[id].solid === 0 ? 0.7 : 0.45) && !id.startsWith('cliff') && !id.startsWith('snow_drift');

// ------------------------------------------------------------------------------------------------------------- floors

interface FloorModule { id: KitPieceId; x: number; y: number; z: number; yaw: number; tint: number; seed: number }

const hash2 = (x: number, z: number, s: number): number => {
  const v = Math.sin(x * 127.1 + z * 311.7 + s * 74.7) * 43758.5453;
  return v - Math.floor(v);
};

/**
 * 2 m modules for the built zones. Small tiles run along the walls, turned slabs fill the middle of rooms, a border
 * strip separates the two, and worn patches fall back to cobbles.
 */
function layFloors(level: LevelDef): { modules: FloorModule[]; plan: FloorPlan } {
  const out: FloorModule[] = [];
  const built = level.zones.map((z) => z.mood !== 'snow');
  const { d: toWall } = distanceField(level, (c) => level.cells[c] === CellType.Wall || level.cells[c] === CellType.Pit, 8);
  const arena = level.boss && level.props.some((p) => p.piece.startsWith('arena_wedge')) ? level.boss : null;
  const S = 2 / CELL;
  const i0 = Math.floor(level.originX / 2), j0 = Math.floor(level.originZ / 2);
  const ni = Math.ceil((level.w * CELL) / 2) + 1, nj = Math.ceil((level.h * CELL) / 2) + 1;
  /** 0 none, 1 tile, 2 slab, 3 cobble */
  const kind = new Uint8Array(ni * nj);
  for (let j = 0; j < nj; j++) {
    for (let i = 0; i < ni; i++) {
      const x = (i0 + i) * 2, z = (j0 + j) * 2;
      let used = false;
      let room = 0;
      for (let k = 0; k < S * S; k++) {
        const px = x + ((k % S) + 0.5) * CELL, pz = z + (Math.floor(k / S) + 0.5) * CELL;
        const c = cellAt(level, px, pz);
        if (c < 0 || !built[level.zone[c]!]) continue;
        room = Math.max(room, toWall[c]!);
        const cell = level.cells[c]!;
        if ((cell === CellType.Floor || cell === CellType.Low) && !(arena && (px - arena.x) ** 2 + (pz - arena.z) ** 2 < (arena.arenaRadius + 0.6) ** 2)) used = true;
      }
      if (!used) continue;
      const worn = fbm(x / 34 + 0.13, z / 34 + 0.57, 5, 3, 41 + (level.seed % 97));
      kind[j * ni + i] = worn > 0.86 ? 3 : room > 2.9 ? 2 : 1;
    }
  }
  const at = (i: number, j: number): number => (i < 0 || j < 0 || i >= ni || j >= nj ? 0 : kind[j * ni + i]!);
  const letter = (n: number, count: number): string => 'abcd'[Math.min(count - 1, Math.floor(n * count))]!;
  for (let j = 0; j < nj; j++) {
    for (let i = 0; i < ni; i++) {
      const k = at(i, j);
      if (k === 0) continue;
      const x = (i0 + i) * 2 + 1, z = (j0 + j) * 2 + 1;
      const id = (k === 1 ? `floor_tile_${letter(hash2(x, z, 1), 4)}` : k === 2 ? `floor_slab_${letter(hash2(x, z, 1), 4)}` : `floor_cobble_${letter(hash2(x, z, 1), 2)}`) as KitPieceId;
      const dark = hash2(x, z, 5) < 0.14 ? 0.88 : 1;
      out.push({ id, x, y: 0, z, yaw: Math.floor(hash2(x, z, 2) * 4) * (Math.PI / 2), tint: (1 + (hash2(x, z, 3) - 0.5) * 0.16) * dark, seed: hash2(x, z, 4) });
      // Strips lie on the edge between field and frame.
      const strip = (sx: number, sz: number, yaw: number): void => void out.push({ id: 'floor_border', x: sx, y: 0.012, z: sz, yaw, tint: 0.86 + hash2(sx, sz, 6) * 0.22, seed: hash2(sx, sz, 7) });
      const right = at(i + 1, j), below = at(i, j + 1);
      const frame = (p: number, q: number): boolean => (p === 2) !== (q === 2) && p !== 0 && q !== 0;
      if (frame(k, right)) strip(x + 1, z, Math.PI / 2);
      if (frame(k, below)) strip(x, z + 1, 0);
      if ((frame(k, right) || frame(below, at(i + 1, j + 1))) && (frame(k, below) || frame(right, at(i + 1, j + 1)))) {
        out.push({ id: 'floor_border_corner', x: x + 1, y: 0.02, z: z + 1, yaw: 0, tint: 0.9, seed: hash2(x, z, 8) });
      }
    }
  }
  return { modules: out, plan: { i0, j0, ni, nj, at } };
}

const inPool = (level: LevelDef, x: number, z: number): boolean => level.pools?.some(([x0, z0, x1, z1]) => x >= x0 && x <= x1 && z >= z0 && z <= z1) ?? false;

/** The black water round the last hall, as one disc. */
function createMoat(level: LevelDef, fields: LevelFields): Water | null {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let c = 0; c < level.cells.length; c++) {
    if (level.cells[c] !== CellType.Pit || level.zones[level.zone[c]!]?.mood !== 'boss') continue;
    const x = level.originX + (c % level.w) * CELL, z = level.originZ + Math.floor(c / level.w) * CELL;
    if (inPool(level, x, z)) continue;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x + CELL); z0 = Math.min(z0, z); z1 = Math.max(z1, z + CELL);
  }
  if (x0 > x1) return null;
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, island = float(level.boss ? level.boss.arenaRadius - 0.3 : 0), r = Math.max(x1 - x0, z1 - z0) / 2 + 1;
  const SEG = 40;
  const position = new Float32Array((SEG + 1) * 3), normal = new Float32Array((SEG + 1) * 3);
  const index: number[] = [];
  position.set([cx, WATER_LEVEL, cz]);
  normal.set([0, 1, 0]);
  for (let i = 0; i < SEG; i++) {
    const t = (i / SEG) * Math.PI * 2;
    position.set([cx + Math.sin(t) * r, WATER_LEVEL, cz + Math.cos(t) * r], (i + 1) * 3);
    normal.set([0, 1, 0], (i + 1) * 3);
    index.push(0, i + 1, ((i + 1) % SEG) + 1);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(position, 3));
  geometry.setAttribute('normal', new BufferAttribute(normal, 3));
  geometry.setIndex(index);
  return fillWater(geometry, fields, { cx, cz, island, r });
}

/** The water below the floor of some rooms (LevelDef.pools): their walls are its banks. */
function createPools(level: LevelDef, fields: LevelFields): Water | null {
  if (!level.pools?.length) return null;
  const position: number[] = [], normal: number[] = [], index: number[] = [];
  for (const [x0, z0, x1, z1] of level.pools) {
    const k = position.length / 3;
    for (const [x, z] of [[x0, z0], [x0, z1], [x1, z1], [x1, z0]] as const) {
      // A hair above the moat, which may reach under the same room.
      position.push(x, WATER_LEVEL + 0.02, z);
      normal.push(0, 1, 0);
    }
    index.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(normal), 3));
  geometry.setIndex(index);
  return fillWater(geometry, fields, null);
}

interface Water { mesh: Mesh; dispose(): void }
/** `moat`: water that runs out into the void `r` metres round cx, cz, with an island in its middle. */
function fillWater(geometry: BufferGeometry, fields: LevelFields, moat: { cx: number; cz: number; island: Node<'float'>; r: number } | null): Water {
  const m = new MeshStandardNodeMaterial();
  m.name = 'black-water';
  const g = positionWorld.xz;
  const h = (ox: number, oz: number): Node<'float'> => {
    const p = g.add(vec2(ox, oz));
    return fields.noiseAt(p.mul(0.16).add(vec2(U.time.mul(0.011), U.time.mul(0.007))) as Node<'vec2'>).r
      .add(fields.noiseAt(p.mul(0.41).sub(vec2(U.time.mul(0.017), U.time.mul(-0.012))) as Node<'vec2'>).r.mul(0.45));
  };
  const E = 0.12;
  const mid = h(0, 0).toVar();
  const n = normalize(vec3(mid.sub(h(E, 0)).mul(1.3), 1, mid.sub(h(0, E)).mul(1.3)));
  m.normalNode = cameraViewMatrix.mul(vec4(n, 0)).xyz.normalize();
  const toEye = cameraPosition.sub(positionWorld).normalize();
  const fresnel = n.dot(toEye).max(0).oneMinus().pow(4);
  // Under the island the plane is only the dark behind the joints between the slabs.
  const open = moat ? step(moat.island, g.sub(vec2(moat.cx, moat.cz)).length()) : float(1);
  m.colorNode = vec4(vec3(0.006, 0.011, 0.01).mul(open), 1);
  m.roughnessNode = mix(float(1), float(0.24), open);
  // The sky of a vaultless hall: a faint reflection of the haze. It is not a light source, so it must not bloom.
  const away = positionWorld.sub(cameraPosition).xz.normalize();
  const bank = fields.glowAt(g.add(away.mul(2.2)).add(vec2(n.x, n.z).mul(3)) as Node<'vec2'>).rgb;
  m.emissiveNode = U.fogColor.mul(fresnel.mul(0.5).add(smoothstep(float(0.62), float(1.05), mid).mul(0.16)).add(0.02)).add(bank.mul(0.07)).mul(open);
  m.mrtNode = mrt({ emissive: vec4(0, 0, 0, 1) });
  // The rim dissolves into the void behind it instead of ending in a circle.
  if (moat) m.outputNode = vec4(mix(output.rgb, deep(fields, positionWorld), smoothstep(float(moat.r - 7), float(moat.r - 0.5), g.sub(vec2(moat.cx, moat.cz)).length())), 1);
  m.lightMapNode = fields.glowAt(g).rgb;
  const mesh = new Mesh(geometry, m);
  mesh.name = 'black-water';
  mesh.renderOrder = 1;
  mesh.receiveShadow = true;
  mesh.matrixAutoUpdate = false;
  return { mesh, dispose: () => { geometry.dispose(); m.dispose(); } };
}

// --------------------------------------------------------------------------------------------------------- occluders

/** Sight lines from the hero and from the ground in the middle of the picture to the camera: x, y, z offsets. */
const PROBES = [
  0, 0.3, 0, 0, 1.1, 0, 0, 1.95, 0, 1.3, 0.2, 0, -1.3, 0.2, 0, 0, 0.1, 1.4,
  0, 0.2, 2.7, 0, 0.2, -2, 2.7, 0.2, 0, -2.7, 0.2, 0, 2.2, 0.2, 1.7, -2.2, 0.2, 1.7, 2.2, 0.2, -1.7, -2.2, 0.2, -1.7,
] as const;
/** Bare branches hide less than their box. */
const SPARSE = /^tree_/;
/** Numbers of the probes on his own body, the first ones. */
const ON_HIM = 9;
/** Leaves for his body alone, not for the ground around him: whoever strikes a bell stands beside it and wants to see it swing. */
const STAYS = /^bell_standing/;

class Occluders {
  private readonly list: { batch: PieceBatch; i: number; x: number; z: number; sin: number; cos: number; x0: number; x1: number; z0: number; z1: number; y0: number; y1: number; probes: number; leader: number; flame0: number; flame1: number }[] = [];
  private readonly hung: { batch: PieceBatch; i: number; frame: number; top: number }[] = [];
  private level = new Float32Array(0);
  private want = new Uint8Array(0);
  /** Seconds that each one still stays away. */
  private away = new Float32Array(0);

  /** `flame0..flame1` are the flames that burn on this piece. */
  add(batch: PieceBatch, i: number, x: number, y: number, z: number, yaw: number, scale: number, flame0: number, flame1: number): void {
    const { min, max, id } = batch.asset;
    const k = scale * (SPARSE.test(id) ? 0.55 : 1);
    this.list.push({
      batch, i, x, z, sin: Math.sin(yaw), cos: Math.cos(yaw), x0: min.x * k, x1: max.x * k, z0: min.z * k, z1: max.z * k,
      y0: Math.max(OCCLUDER_KEEP, y), y1: y + max.y * scale, probes: STAYS.test(id) ? ON_HIM : PROBES.length, leader: -1, flame0, flame1,
    });
  }
  /** The grille of a gate is cut with the frame it hangs in: raised, it stayed in the air over a frame that was gone. */
  hang(batch: PieceBatch, i: number, x: number, z: number, top: number): void {
    const frame = this.list.findIndex((o) => Math.hypot(o.x - x, o.z - z) < 0.5);
    if (frame >= 0) this.hung.push({ batch, i, frame, top });
  }
  /** Torches and banners follow the wall they hang on. */
  link(): void {
    this.level = new Float32Array(this.list.length);
    this.want = new Uint8Array(this.list.length);
    this.away = new Float32Array(this.list.length);
    for (const o of this.list) {
      if (KIT[o.batch.asset.id].solid !== 0) continue;
      let best = 1.1;
      this.list.forEach((w, k) => {
        if (w === o || KIT[w.batch.asset.id].solid === 0) return;
        const dx = o.x - w.x, dz = o.z - w.z;
        const lx = Math.max(0, w.x0 - (dx * w.cos - dz * w.sin), dx * w.cos - dz * w.sin - w.x1);
        const lz = Math.max(0, w.z0 - (dx * w.sin + dz * w.cos), dx * w.sin + dz * w.cos - w.z1);
        const d = Math.hypot(lx, lz);
        if (d < best) { best = d; o.leader = k; }
      });
    }
  }

  update(hx: number, hz: number, cx: number, cy: number, cz: number, dt: number, fixtures: Fixtures): void {
    const { list, level, want, away } = this;
    for (let k = 0; k < list.length; k++) {
      const o = list[k]!;
      const dx = o.x - hx, dz = o.z - hz;
      const near = dx * dx + dz * dz < 121;
      const now = near && hides(o, hx, hz, cx, cy, cz);
      away[k] = !near ? 0 : now ? STAY_AWAY : Math.max(0, away[k]! - dt);
      want[k] = now || (LOOKS.lowered && away[k]! > 0) ? 1 : 0;
    }
    const step = dt / FADE_TIME;
    for (let k = 0; k < list.length; k++) {
      const o = list[k]!;
      const target = want[k] || (o.leader >= 0 && want[o.leader]) ? 1 : 0;
      const now = level[k]!;
      if (now === target) continue;
      const next = target > now ? Math.min(1, now + step) : Math.max(0, now - step);
      level[k] = next;
      o.batch.fade(o.i, next);
      if (o.flame1 > o.flame0) fixtures.setFlames(o.flame0, o.flame1, 1 - next);
      if (LOOKS.lowered) for (const h of this.hung) if (h.frame === k) h.batch.clip(h.i, h.top + (OCCLUDER_KEEP - h.top) * next);
    }
  }
}

function hides(o: { x: number; z: number; sin: number; cos: number; x0: number; x1: number; z0: number; z1: number; y0: number; y1: number; probes: number }, hx: number, hz: number, cx: number, cy: number, cz: number): boolean {
  for (let p = 0; p < o.probes; p += 3) {
    const px = hx + PROBES[p]!, py = PROBES[p + 1]!, pz = hz + PROBES[p + 2]!;
    const ax = px - o.x, az = pz - o.z, bx = cx - px, by = cy - py, bz = cz - pz;
    const lx = ax * o.cos - az * o.sin, lz = ax * o.sin + az * o.cos, dx = bx * o.cos - bz * o.sin, dz = bx * o.sin + bz * o.cos;
    let t0 = 0, t1 = 1;
    // Slab test per axis, written out: this runs for every tall piece near the hero in every frame.
    let u = (o.x0 - lx) / dx, v = (o.x1 - lx) / dx;
    t0 = Math.max(t0, Math.min(u, v)); t1 = Math.min(t1, Math.max(u, v));
    u = (o.z0 - lz) / dz; v = (o.z1 - lz) / dz;
    t0 = Math.max(t0, Math.min(u, v)); t1 = Math.min(t1, Math.max(u, v));
    u = (o.y0 - py) / by; v = (o.y1 - py) / by;
    t0 = Math.max(t0, Math.min(u, v)); t1 = Math.min(t1, Math.max(u, v));
    if (t0 < t1) return true;
  }
  return false;
}

// ------------------------------------------------------------------------------------------------------------- shards

const SHARD_FLIGHT = 0.5;
const SHARD_REST = 6;
const SHARD_SINK = 0.5;
const SHARDS_PER_PIECE = 40;
const SHARD_PIECES = ['shard_urn_a', 'shard_urn_b', 'shard_wood_a', 'shard_wood_b'] as const;

/** Pieces of smashed urns, crates and barrels: a short throw, six seconds on the ground, then they sink. */
class Shards {
  private readonly t = new Float32Array(SHARDS_PER_PIECE * SHARD_PIECES.length).fill(1e4);
  /** Per shard: from xz, throw xz, height, size, spin axis xz, turns. */
  private readonly d = new Float32Array(SHARDS_PER_PIECE * SHARD_PIECES.length * 9);
  private readonly next = [0, 0, 0, 0];
  private readonly rng = new Rng(33);
  private busy = 0;
  private readonly batches: PieceBatch[];

  constructor(batches: Batches) {
    this.batches = SHARD_PIECES.map((id) => {
      const b = batches.get(id, 'clip');
      for (let i = 0; i < SHARDS_PER_PIECE; i++) b.hide(b.add(0, -50, 0, 0, 0.001, this.rng.range(0.8, 1.15), this.rng.next(), NO_CLIP), true);
      return b;
    });
  }

  /** Wakes hidden instances: the visible sets must be rebuilt afterwards. */
  burst(kind: number, x: number, z: number, dx: number, dz: number): void {
    const wood = kind !== BreakableKind.Urn;
    const n = wood ? 9 : 8;
    for (let k = 0; k < n; k++) {
      const piece = (wood ? 2 : 0) + (k % 3 === 2 ? 1 : 0);
      const s = piece * SHARDS_PER_PIECE + this.next[piece]!;
      this.next[piece] = (this.next[piece]! + 1) % SHARDS_PER_PIECE;
      const a = (k / n) * Math.PI * 2 + this.rng.range(-0.4, 0.4), push = this.rng.range(0.35, 1.25), o = s * 9;
      this.t[s] = -k * 0.004;
      this.d[o] = x + Math.cos(a) * 0.12;
      this.d[o + 1] = z + Math.sin(a) * 0.12;
      this.d[o + 2] = Math.cos(a) * push + dx * 0.9;
      this.d[o + 3] = Math.sin(a) * push + dz * 0.9;
      this.d[o + 4] = this.rng.range(0.45, 1.1);
      this.d[o + 5] = this.rng.range(0.8, 1.35);
      this.d[o + 6] = Math.cos(a + 1.2);
      this.d[o + 7] = Math.sin(a + 1.2);
      this.d[o + 8] = this.rng.range(3, 9) * (this.rng.chance(0.5) ? 1 : -1);
      this.batches[piece]!.hide(s % SHARDS_PER_PIECE, false);
    }
    this.busy = SHARD_FLIGHT + SHARD_REST + SHARD_SINK + 0.2;
  }

  /** Returns true when a shard went away. */
  update(dt: number): boolean {
    if (this.busy <= 0) return false;
    this.busy -= dt;
    let gone = false;
    for (let s = 0; s < this.t.length; s++) {
      const was = this.t[s]!;
      if (was > SHARD_FLIGHT + SHARD_REST + SHARD_SINK) continue;
      const t = (this.t[s] = was + dt);
      const batch = this.batches[Math.floor(s / SHARDS_PER_PIECE)]!, i = s % SHARDS_PER_PIECE, o = s * 9, { d } = this;
      if (t > SHARD_FLIGHT + SHARD_REST + SHARD_SINK) {
        batch.hide(i, true);
        gone = true;
        continue;
      }
      // Lying still costs nothing.
      if (was > SHARD_FLIGHT && t < SHARD_FLIGHT + SHARD_REST) continue;
      const k = clamp01(t / SHARD_FLIGHT), slide = 1 - (1 - k) * (1 - k);
      const sink = clamp01((t - SHARD_FLIGHT - SHARD_REST) / SHARD_SINK);
      const y = 0.02 + d[o + 4]! * 4 * k * (1 - k) + 0.3 * (1 - k) * (1 - k) - sink * 0.08;
      _q.setFromAxisAngle(_v.set(d[o + 6]!, 0, d[o + 7]!), d[o + 8]! * (1 - k) * (1 - k * 0.4)).multiply(_q2.setFromAxisAngle(UP, d[o + 8]! * 1.7));
      batch.move(i, d[o]! + d[o + 2]! * slide, y, d[o + 1]! + d[o + 3]! * slide, _q, d[o + 5]! * (1 - sink * 0.6));
    }
    return gone;
  }
}

// --------------------------------------------------------------------------------------------------------------- view

/** The first flame of a piece; any other is that of a candle. */
const FLAME_OF: Readonly<Partial<Record<KitPieceId, FlameSize>>> = { brazier: 'brazier', torch_wall: 'torch', lantern_floor: 'lantern', wax_vat: 'torch', candle_great: 'lantern' };
const LIGHT_FLAME: Readonly<Partial<Record<LightDef['kind'], FlameSize>>> = { brazier: 'brazier', torch: 'torch', fire: 'fire' };
/** Grilles disappear into the wall above the arch. */
const GATE_CLIP = 4.85;
const GATE_RISE = 3.85;
const LID_TIME = 0.7;
/** The reward chest drops from here, metres, and hops once when it hits the floor. */
const CHEST_DROP = 7;
const CHEST_HOP = 0.16;
const GRAVITY = 26;
/** Turned a little, so that front, side and lid show from the fixed camera. */
const CHEST_YAW = 0.32;
/** Shut and open. */
const COFFIN = ['sarcophagus', 'sarcophagus_open'] as const;

/** Builds the place from its description. Also hands the fixtures to the light pool. */
export function createLevelView(stage: Stage, level: LevelDef, kit: Kit): LevelView {
  const ground = new Group(), props = new Group();
  ground.name = 'level-ground';
  props.name = 'level-props';
  const batches = new Batches(kit, ground, props);
  const known = dealLooks(level.props.filter((p) => p.piece in KIT) as (LevelDef['props'][number] & { piece: KitPieceId })[]);
  if (known.length < level.props.length) console.warn(`level ${level.id}: ${level.props.length - known.length} props use unknown pieces`);
  const { modules: floors, plan } = layFloors(level);
  const breakCount = Math.min(level.breakables.length, CAP.breakables);
  const breakPiece = (i: number): KitPieceId => BREAKABLE_PIECE[level.breakables[i]!.kind] ?? 'urn';

  /** A slab that is let into a yard is part of its ground. */
  const roleAt = (id: KitPieceId, x: number, y: number, z: number, scale: number, forced: boolean | undefined): EnvRole => {
    const role = roleOf(id, y, scale, forced);
    return role === 'floor' && onSnow(level, x, z) ? 'yard' : role;
  };
  for (const f of floors) batches.want(f.id, 'floor');
  for (const p of known) batches.want(p.piece, roleAt(p.piece, p.x, p.y ?? 0, p.z, p.scale ?? 1, p.occluder));
  for (let i = 0; i < breakCount; i++) batches.want(breakPiece(i), 'prop');
  for (const s of level.stations) {
    const id = STATION_PIECE[s.kind];
    batches.want(id, s.kind === 'chest' ? 'prop' : roleOf(id, 0, 1, undefined));
    if (s.kind === 'chest') batches.want('chest_lid', 'clip');
  }
  const bells = level.bells ?? [];
  for (let i = 0; i < bells.length; i++) {
    batches.want('bell_standing', roleOf('bell_standing', 0, 1, undefined));
    batches.want('bell_standing_bell', roleOf('bell_standing_bell', BELL_HANG, 1, undefined));
  }
  const nailed = level.contract?.kind === ContractKind.Lid ? level.contract : undefined;
  const grave = level.contract?.kind === ContractKind.Grave ? level.contract : undefined;
  const coffinOf = nailed ?? grave;
  if (coffinOf) for (const id of COFFIN) batches.want(id, 'prop');
  batches.want('chest', 'prop');
  batches.want('chest_lid', 'clip');
  if (level.gates.length > 0) batches.want('gate_grille', 'clip', level.gates.length);
  for (const id of SHARD_PIECES) batches.want(id, 'clip', SHARDS_PER_PIECE);

  const terrain = createTerrain(level, kit.fields, kit.ground, (id) => kit.get(id).parts.map((part) => part.geometry));
  const field = new GroundBaker(level.originX - GROUND_MARGIN, level.originZ - GROUND_MARGIN, level.w * CELL + GROUND_MARGIN * 2, level.h * CELL + GROUND_MARGIN * 2);
  if (terrain) field.surface(terrain.heightAt);
  for (const f of floors) if (!f.id.startsWith('floor_border')) field.slab(f.x - 1, f.z - 1, f.x + 1, f.z + 1);
  // One disc, because paint would show the joints between the wedges.
  if (level.boss && known.some((p) => p.piece.startsWith('arena_wedge'))) field.disc(level.boss.x, level.boss.z, level.boss.arenaRadius);
  const occluders = new Occluders();
  const flames: FlameSpec[] = [];
  const clusterLights: LightDef[] = [];
  const rng = new Rng(level.seed);

  const place = (id: KitPieceId, x: number, y: number, z: number, yaw: number, scale: number, occluder?: boolean): number => {
    const role = roleAt(id, x, y, z, scale, occluder);
    const batch = batches.get(id, role);
    const snow = FRESH.test(id) ? 0.3 : SWEPT.test(id) ? 0.12 : LOOKS.slab && LOOSE.test(id) ? 0.45 : 1;
    const i = batch.add(x, y, z, yaw, scale, rng.range(0.88, 1.12), rng.next(), role === 'occluder' ? topAndSnow(y + kit.get(id).max.y * scale, snow) : snow);
    const { flames: anchors, parts } = kit.get(id);
    if (CARRIES.test(id)) for (const { geometry } of parts) field.mesh(geometry, x, y, z, yaw, scale, STEPS.test(id));
    if (role === 'occluder') occluders.add(batch, i, x, y, z, yaw, scale, flames.length, flames.length + anchors.length / 3);
    if (anchors.length === 0) return i;
    const first = FLAME_OF[id] ?? 'candle';
    const cos = Math.cos(yaw) * scale, sin = Math.sin(yaw) * scale;
    for (let k = 0; k < anchors.length; k += 3) {
      const ax = anchors[k]!, az = anchors[k + 2]!;
      const size = k > 0 ? 'candle' : first;
      const halo = k > 0 ? 0 : first === 'candle' ? Math.min(1.2, 0.5 + anchors.length * 0.025) : 1;
      flames.push({ x: x + ax * cos + az * sin, y: y + anchors[k + 1]! * scale, z: z - ax * sin + az * cos, size, halo });
    }
    if (first === 'candle' && !level.lights.some((l) => l.kind !== 'moonshaft' && (l.x - x) ** 2 + (l.z - z) ** 2 < 1)) clusterLights.push({ kind: 'candles', x, y: y + 0.55, z, intensity: 1.9, radius: 2.2 });
    return i;
  };

  for (const f of floors) batches.get(f.id, 'floor').add(f.x, f.y, f.z, f.yaw, 1, f.tint, f.seed);
  for (const p of known) {
    const flat = KIT[p.piece].solid === 0 && !isGround(roleOf(p.piece, 0, 1, undefined)) && p.y === undefined;
    const onIt = flat && terrain && onSnow(level, p.x, p.z);
    const y = !onIt ? p.y ?? 0 : p.piece.startsWith('snow_drift') ? terrain.seat(p.x, p.z, KIT[p.piece].size[0] * 0.4 * (p.scale ?? 1)) : terrain.heightAt(p.x, p.z);
    place(p.piece, p.x, y, p.z, p.rotY ?? 0, p.scale ?? 1, p.occluder);
  }

  // Breakables: `where[i]` is the instance inside its piece batch.
  const where = new Int32Array(breakCount), alive = new Uint8Array(breakCount).fill(1);
  const breakBatch: PieceBatch[] = [];
  for (let i = 0; i < breakCount; i++) {
    const b = level.breakables[i]!;
    const batch = batches.get(breakPiece(i), 'prop');
    breakBatch.push(batch);
    where[i] = batch.add(b.x, 0, b.z, b.rotY, rng.range(0.94, 1.08), rng.range(0.85, 1.15), rng.next());
  }
  const shards = new Shards(batches);

  // Stations.
  const glyphs: GlyphSpec[] = [];
  const glyphOf = new Int16Array(level.stations.length).fill(-1);
  const chestBatch = batches.get('chest', 'prop'), lidBatch = batches.get('chest_lid', 'clip');
  const lidY = kit.get('chest').max.y - 0.01, lidBack = kit.get('chest_lid').min.z;
  /** t: 0 closed .. 1 open. */
  interface Chest { box: number; lid: number; x: number; y: number; z: number; yaw: number; glyph: number; station: number; open: boolean; t: number }
  const chests: Chest[] = [];
  const addChest = (x: number, y: number, z: number, yaw: number, station: number): Chest => {
    const c: Chest = { box: chestBatch.add(x, y, z, yaw, 1, 1, 0.5, 0.25), lid: lidBatch.add(x, y + lidY, z, yaw, 1, 1, 0.5, NO_CLIP), x, y, z, yaw, glyph: glyphs.length, station, open: false, t: 0 };
    glyphs.push({ kind: GlyphKind.Chest, x, y: y + lidY, z, yaw }, { kind: GlyphKind.Hoard, x, y: y + 0.04, z, yaw });
    chests.push(c);
    return c;
  };
  level.stations.forEach((s, i) => {
    const yaw = s.rotY ?? 0;
    if (s.kind === 'chest') {
      addChest(s.x, 0, s.z, yaw, i);
      return;
    }
    place(STATION_PIECE[s.kind], s.x, 0, s.z, yaw, 1);
    const kind = s.kind === 'waypoint' ? GlyphKind.Waypoint : s.kind === 'shrine' ? GlyphKind.Shrine : s.kind === 'exit' ? GlyphKind.Portal : -1;
    if (kind >= 0) glyphOf[i] = glyphs.push({ kind, x: s.x, y: kind === GlyphKind.Waypoint ? kit.get('waypoint').max.y + 0.03 : kind === GlyphKind.Shrine ? 1.1 : 0.05, z: s.z, yaw }) - 1;
  });
  // The reward of a won run waits out of sight until the director places it.
  const reward = addChest(0, -60, 0, CHEST_YAW, -1);
  chestBatch.hide(reward.box, true);
  lidBatch.hide(reward.lid, true);
  let rewardState: number = ChestState.None, rewardFall = 0, rewardHops = 2;

  const ringAt = glyphs.length;
  if (coffinOf) glyphs.push({ kind: nailed ? GlyphKind.Contract : GlyphKind.Grave, x: coffinOf.x, y: 0.03, z: coffinOf.z, yaw: coffinOf.rotY, rule: 0 });
  // Standing bells, after everything else: place() draws its tints from one stream.
  const bellAt = glyphs.length;
  const bellBodies = bells.map((b) => {
    place('bell_standing', b.x, 0, b.z, b.rotY, 1);
    return place('bell_standing_bell', b.x, BELL_HANG, b.z, b.rotY, 1);
  });
  if (bells.length > 0) glyphs.push(...bellGlyphs(bells));
  // The coffin of a contract or its grave, shut and open: one of the two is always hidden and costs nothing.
  const coffin = coffinOf && COFFIN.map((id) => ({ batch: batches.get(id, 'prop'), i: place(id, coffinOf.x, 0, coffinOf.z, coffinOf.rotY, 1, false) }));

  // Gates: y = height of the grille, v = its speed while falling.
  const grilles = level.gates.length > 0 ? batches.get('gate_grille', 'clip') : null;
  const gates = level.gates.map((g) => {
    const open = g.needs.length === 0;
    const i = grilles!.add(g.x, open ? GATE_RISE : 0, g.z, g.rotY, 1, 1, 0.5, GATE_CLIP);
    occluders.hang(grilles!, i, g.x, g.z, GATE_CLIP);
    return { i, x: g.x, z: g.z, yaw: g.rotY, y: open ? GATE_RISE : 0, v: 0, t: 0, fresh: true };
  });

  for (const l of level.lights) {
    const size = LIGHT_FLAME[l.kind];
    if (size && !flames.some((f) => (f.x - l.x) ** 2 + (f.z - l.z) ** 2 < 1.4)) flames.push({ x: l.x, y: Math.max(0.05, l.y - 0.5), z: l.z, size, halo: 1 });
  }
  const shaftList: ShaftSpec[] = level.lights.filter((l) => l.kind === 'moonshaft').map((l) => ({ x: l.x, z: l.z, radius: SHAFT_RADIUS, color: l.color ?? 0xc9d2a0 }));
  const fixtures = createFixtures({ flames, shafts: shaftList, mist: mistOver(level), glyphs }, kit.fields);
  const waters = [createMoat(level, kit.fields), createPools(level, kit.fields)].filter((w) => w !== null);
  const footing = createFooting(level, plan, kit.fields);
  const ringing = bells.length > 0 ? new BellsView(bells, batches.get('bell_standing_bell', 'occluder'), bellBodies, fixtures, bellAt) : null;

  const mask = bakeMask(level), glow = bakeGlow(level, clusterLights);
  kit.fields.setLevel(mask, glow, level.originX, level.originZ, level.w * CELL, level.h * CELL);
  setGround(field.finish());
  stage.lights.setStatic(level.lights);
  occluders.link();

  // Everything visible until the first update, so that a precompile sees the whole level.
  for (const b of batches.all) b.refresh(null);
  if (terrain) ground.add(terrain.object);
  for (const w of waters) ground.add(w.mesh);
  if (footing) ground.add(footing.object);
  stage.layers.ground.add(ground);
  stage.layers.props.add(props);
  stage.layers.fx.add(fixtures.object);

  const seenFrom = new Vector3(Infinity, 0, 0);
  let seenProjection = 0;
  let stale = true;
  let first = true;

  const cull = (): void => {
    const { camera } = stage.cam;
    const at = camera.position;
    // Zoom, resize and free orbit change what is visible without a long move.
    const view = camera.projectionMatrix.elements[0]! * 7 + camera.matrixWorld.elements[8]! * 3 + camera.matrixWorld.elements[10]!;
    if (!stale && seenFrom.distanceToSquared(at) < CULL_STEP * CULL_STEP && Math.abs(view - seenProjection) < 0.02) return;
    seenFrom.copy(at);
    seenProjection = view;
    stale = false;
    _frustum.setFromProjectionMatrix(_m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem, camera.reversedDepth);
    for (const b of batches.all) b.refresh(_frustum);
    terrain?.cull(_frustum);
  };

  const syncBreakables = (w: World): void => {
    const { breakables } = w;
    for (let i = 0; i < breakCount && i < breakables.count; i++) {
      const now = breakables.alive[i]!;
      if (now === alive[i]) continue;
      alive[i] = now;
      breakBatch[i]!.hide(where[i]!, now === 0);
      stale = true;
      if (now || first) continue;
      const b = level.breakables[i]!;
      const dx = b.x - U.hero.value.x, dz = b.z - U.hero.value.z, len = Math.hypot(dx, dz) || 1;
      shards.burst(b.kind, b.x, b.z, dx / len, dz / len);
      fixtures.puff(b.x, 0.2, b.z, 0.45, 6, dx / len, dz / len);
    }
  };

  const syncGates = (w: World, dt: number): void => {
    for (let i = 0; i < gates.length; i++) {
      const g = gates[i]!;
      const open = gateOpen(w.nav, i);
      const goal = open ? GATE_RISE : 0;
      if (g.fresh) {
        g.fresh = false;
        g.y = goal;
      } else if (g.y === goal) {
        g.t = 0;
        g.v = 0;
        continue;
      } else if (open) {
        // Winched up: a heavy start, small jerks of the ratchet.
        if (g.t === 0) fixtures.puff(g.x, 0.05, g.z, 0.7, 8, 0, 0);
        g.t += dt;
        g.y = Math.min(goal, g.y + dt * 2.9 * Math.min(1, g.t * 2.2) * (1 + 0.55 * Math.sin(g.t * 26)));
      } else {
        g.v += 22 * dt;
        g.y = Math.max(0, g.y - g.v * dt);
        if (g.y === 0) for (let k = -1; k <= 1; k++) fixtures.puff(g.x + Math.cos(g.yaw) * k, 0.05, g.z - Math.sin(g.yaw) * k, 0.95, 6, 0, 0);
      }
      grilles!.move(g.i, g.x, g.y, g.z, _q.setFromAxisAngle(UP, g.yaw), 1);
    }
  };

  /** Lid on its hinge, the lower back edge. */
  const poseLid = (c: Chest): void => {
    // Swings past the stop and settles.
    const e = 1 - (1 - c.t) ** 3 + Math.sin(c.t * Math.PI) * 0.12;
    const angle = -1.75 * e;
    _q.setFromAxisAngle(UP, c.yaw);
    _v.set(0, -Math.sin(angle) * -lidBack, lidBack - Math.cos(angle) * lidBack).applyQuaternion(_q);
    lidBatch.move(c.lid, c.x + _v.x, c.y + lidY + _v.y, c.z + _v.z, _q.multiply(_q2.setFromAxisAngle(_v.set(1, 0, 0), angle)), 1);
  };
  const shine = (c: Chest, v: number): void => {
    fixtures.setGlyph(c.glyph, v);
    fixtures.setGlyph(c.glyph + 1, v);
  };
  const openChest = (c: Chest, on: boolean): void => {
    if (c.open === on) return;
    c.open = on;
    if (!on) return;
    stage.lights.flash(c.x, 1.2, c.z + 0.3, 0xffd08a, 9, 5, 1.1);
    fixtures.puff(c.x, 0.6, c.z, 0.4, 7, Math.sin(c.yaw) * 0.6, Math.cos(c.yaw) * 0.6);
  };
  const syncLids = (dt: number): void => {
    for (let k = 0; k < chests.length; k++) {
      const c = chests[k]!;
      if (c.t === (c.open ? 1 : 0)) continue;
      c.t = c.open ? Math.min(1, c.t + dt / LID_TIME) : 0;
      shine(c, 1 - c.t);
      poseLid(c);
    }
  };

  const moveReward = (x: number, y: number, z: number): void => {
    reward.x = x;
    reward.y = y;
    reward.z = z;
    chestBatch.move(reward.box, x, y, z, _q.setFromAxisAngle(UP, reward.yaw), 1);
    poseLid(reward);
    fixtures.placeGlyph(reward.glyph, x, y + lidY, z);
    fixtures.placeGlyph(reward.glyph + 1, x, 0.04, z);
    // It moves by itself: without this, box or lid stays culled if it starts outside the picture.
    stale = true;
  };
  /** Falls out of the dark, hits the floor with dust and a jolt, hops once and shines until it is opened. */
  const syncReward = (w: World, dt: number): void => {
    const { state, x, z } = w.director.chest;
    if (state !== rewardState) {
      const shown = state !== ChestState.None;
      if (shown === (rewardState === ChestState.None)) {
        chestBatch.hide(reward.box, !shown);
        lidBatch.hide(reward.lid, !shown);
        stale = true;
        // A level that is entered with the chest in place shows it at rest.
        rewardHops = first || !shown ? 2 : 0;
        rewardFall = 0;
        moveReward(x, !shown ? -60 : first ? 0 : CHEST_DROP, z);
      }
      rewardState = state;
      openChest(reward, state === ChestState.Open);
    }
    if (rewardHops > 1) return;
    rewardFall += GRAVITY * dt;
    let y = reward.y - rewardFall * dt;
    if (y <= 0) {
      if (rewardHops === 0) {
        fixtures.puff(x, 0.05, z, 1.15, 16, 0, 0);
        stage.lights.flash(x, 1.9, z + 0.9, 0xffc878, 12, 6, 0.45);
        stage.cam.shake(2);
        rewardFall = -Math.sqrt(2 * GRAVITY * CHEST_HOP);
      } else fixtures.puff(x, 0.05, z, 0.5, 6, 0, 0);
      rewardHops++;
      y = 0;
    }
    moveReward(x, y, z);
  };

  let coffinState: number = ContractState.Open, coffinOpen = false, ring = 1, nailsGone = 0;
  const openCoffin = (open: boolean): void => {
    coffinOpen = open;
    coffin!.forEach(({ batch, i }, k) => batch.hide(i, open !== (k === 1)));
    stale = true;
  };
  if (coffin) openCoffin(!nailed);
  /** Shut once he lies in it. The ring shows on what ground he has to fall, and burns while he stands there. */
  const syncGrave = (w: World, yaw: number, dt: number): void => {
    const { state, clock } = w.contract;
    if (state !== coffinState) {
      if (coffinOpen === (state === ContractState.Kept)) openCoffin(!coffinOpen);
      coffinState = state;
    }
    const here = clock === 0 && inGrave(w) ? 1 : 0;
    ring = damp(ring, state >= ContractState.Kept ? 0 : 1, first ? 1e3 : 3, dt);
    fixtures.setGlyph(ringAt, ring < 0.004 ? 0 : ring);
    if (here !== nailsGone) fixtures.signGlyph(ringAt, (nailsGone = here), yaw, 1);
  };
  /** Open from the moment he climbs out. Only over a hero who fell he pulls the lid shut again. */
  const syncCoffin = (w: World, dt: number): void => {
    if (!nailed) {
      if (grave) syncGrave(w, grave.rotY, dt);
      return;
    }
    const { state, count } = w.contract;
    if (state !== coffinState) {
      const shut = state === ContractState.Open || (state === ContractState.Lost && (coffinState === ContractState.Open || w.hero.dead !== 0));
      if (coffinOpen === shut) openCoffin(!shut);
      coffinState = state;
    }
    // One step brighter for every nail, so that the ring says from afar what the purse is worth.
    ring = damp(ring, state === ContractState.Open ? 0.8 + 0.2 * count : 0, first ? 1e3 : 5, dt);
    fixtures.setGlyph(ringAt, ring < 0.004 ? 0 : ring);
    if (count !== nailsGone) fixtures.signGlyph(ringAt, (nailsGone = count), nailed.rotY, 1);
  };

  return {
    level,
    update(w, dt) {
      const hero = U.hero.value, eye = stage.cam.camera.position;
      syncBreakables(w);
      syncGates(w, dt);
      syncReward(w, dt);
      syncLids(dt);
      ringing?.update(w, dt);
      footing?.update();
      syncCoffin(w, dt);
      if (shards.update(dt)) stale = true;
      cull();
      occluders.update(hero.x, hero.z, eye.x, eye.y, eye.z, first ? 1 : dt, fixtures);
      terrain?.update(hero.x, hero.z, U.time.value);
      first = false;
    },
    setStation(i, active) {
      const kind = level.stations[i]?.kind;
      if (kind === 'chest') {
        const chest = chests.find((c) => c.station === i);
        if (chest) openChest(chest, active);
      } else if (glyphOf[i]! >= 0) fixtures.setGlyph(glyphOf[i]!, kind === 'shrine' ? (active ? 0 : 1) : active ? 1 : 0);
    },
    dispose() {
      for (const b of batches.all) b.dispose();
      ground.removeFromParent();
      props.removeFromParent();
      fixtures.object.removeFromParent();
      fixtures.dispose();
      terrain?.dispose();
      for (const w of waters) w.dispose();
      footing?.dispose();
      kit.fields.clear();
      setGround(null);
      mask.dispose();
      glow.dispose();
    },
  };
}

function onSnow(level: LevelDef, x: number, z: number): boolean {
  const c = cellAt(level, x, z);
  return c >= 0 && level.zones[level.zone[c]!]?.mood === 'snow';
}

/** Fog sheets over drops and black water, spaced so that neighbours overlap a little. */
function mistOver(level: LevelDef): MistSpec[] {
  const out: MistSpec[] = [];
  const rng = new Rng(level.seed ^ 0x51);
  for (let z = level.originZ; z < level.originZ + level.h * CELL; z += 5) {
    for (let x = level.originX; x < level.originX + level.w * CELL; x += 5) {
      const px = x + rng.range(0, 5), pz = z + rng.range(0, 5);
      const c = cellAt(level, px, pz);
      if (c < 0 || level.cells[c] !== CellType.Pit) continue;
      const wet = level.zones[level.zone[c]!]?.mood === 'boss' || inPool(level, px, pz);
      out.push({ x: px, y: wet ? WATER_LEVEL + rng.range(0.08, 0.2) : rng.range(-2.6, -0.7), z: pz, size: rng.range(8, 13) });
    }
  }
  return out;
}
