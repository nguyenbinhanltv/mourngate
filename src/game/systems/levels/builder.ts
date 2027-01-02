import { KIT, type KitPiece, type KitPieceId } from '@/contracts/kit';
import {
  CellType, type GateDef, type LevelDef, type LightDef, type LightKind, type PropPlacement, type SpawnGroup, type SpawnMember,
  type StationDef, type StationKind, type ZoneDef, type ZoneMood,
} from '@/contracts/level';
import { CELL } from '../../core/constants';
import { yawOf } from '../../core/math';
import { Rng } from '../../core/rng';

/**
 * Authoring API for LevelDef, used by the hand-made levels and the dungeon generator. Runs once at load.
 *
 * Map directions: x grows to the right of the screen, z grows towards the camera, so "south" (+z) is the camera side.
 * Outlines are listed clockwise as seen on the map (north edge left to right, then east, south, west); the inside is
 * then on the right hand of each edge.
 *
 * `cells` holds the structure only: walls (Wall blocks sight, Low does not), pits and closed pockets. Solid props,
 * stations, arch legs and breakables keep their exact kit colliders, which sim/nav.ts reads from the lists. The builder
 * tracks them in its own mask to keep lanes free and to find pockets nobody can reach.
 */

export type Weighted<T> = readonly (readonly [T, number])[];
export type WallStyle =
  /** 5 m masonry with niches and windows: north, west and east sides. */
  | 'tall'
  /** 2.4 - 3.2 m broken masonry. */
  | 'ruin'
  /** Knee-high remains for the camera side. */
  | 'low'
  /** The same on the brink of a drop. */
  | 'ledge'
  | 'fence'
  | 'rail'
  /** No wall: the floor ends above a pit. */
  | 'drop'
  /** Open to the neighbouring room. */
  | 'none';
export type DoorKind = 'arch' | 'broken' | 'gate' | 'gap';
export interface Door {
  x: number;
  z: number;
  kind: DoorKind;
}
export interface Side {
  /** Default: low on the camera side, tall elsewhere. */
  style?: WallStyle;
  doors?: readonly Door[];
}
export interface PropOptions {
  y?: number;
  scale?: number;
  occluder?: boolean;
  /** Closes the floor under the whole piece: for pieces the kit lets one walk over, such as the dais. */
  block?: boolean;
}
export interface ScatterRule {
  pieces: Weighted<KitPieceId>;
  count: number;
  /** Only within this many metres of a wall, solid prop or drop. Default 0: anywhere. */
  hug?: number;
  scale?: readonly [number, number];
}

/** Openings of arch_4, arch_broken_4 and gate_frame: 4 m of wall, of which this much is free. */
export const DOOR_SPAN = 4;
export const DOOR_CLEAR = 3;
/** Lane kept free on both sides of a doorway, before its rounded end. */
const DOOR_APPROACH = 1.6;
/** Kit piece drawn for each station and breakable; the level view owns these, they are not listed in `props`. */
export const STATION_PIECE: Readonly<Record<StationKind, KitPieceId>> = {
  smith: 'anvil', stash: 'stash_reliquary', waypoint: 'waypoint', exit: 'portal_frame', shrine: 'shrine', chest: 'chest', basin: 'water_basin',
};
export const BREAKABLE_PIECE: readonly KitPieceId[] = ['urn', 'crate', 'barrel'];
const URN = BREAKABLE_PIECE.indexOf('urn');
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

const HALF_WALL = 0.5;
/** Half width of the hole in a window or niche: nothing can hang there. */
const HALF_HOLE = 0.75;
const PIT_WIDTH = 5;
const CLIFF_DROP = -7.1;
/** Above the border strips the level view lays between its floor fields. */
const INLAY_LIFT = 0.025;
const SCATTER_TRIES = 30;
/** Added around colliders in the mask, so that a free cell is free over its whole width. */
const MASK_PAD = 0.24;
/** The same around pieces that look for a place by themselves: a body also passes between two corners that point at each other. */
const WIDE_PAD = 0.3;
/** Radius of the hero, the smallest body: where its centre does not fit, nothing can stand. */
const BODY = 0.42;
/** Flatter pieces are floor ornament: other things may lie on them. */
const FLAT = 0.2;
/** Half of a loose piece that has to lie clear of walls, as a share of its size; the ragged rest may touch them. */
const CORE = 0.4;
/** Snow piles up against masonry and roots break out of it. */
const LEANS: ReadonlySet<KitPieceId> = new Set<KitPieceId>(['snow_drift_a', 'snow_drift_b', 'snow_drift_c', 'roots']);
/** Scattered pieces keep this far from the middle of everything else, so that they never clot. */
const ELBOW = 0.8;
/** A solid may stand in the way only if one can walk round it this close, in cells. */
const DETOUR = 6;

/** Per-cell build flags. */
const Mark = {
  /** Lanes, doorways and fighting spaces: no solid prop or breakable may stand here. */
  Clear: 1,
  /** A ground prop or breakable already lies here. */
  Taken: 2,
  /** Covered by a solid prop. */
  Solid: 4,
  /** Under a breakable. */
  Pot: 8,
  /** Within ELBOW of a prop or breakable. */
  Near: 16,
  /** Where cutsWay tries a solid. */
  Trial: 32,
} as const;
const UNSET_ZONE = 255;

interface WallSet {
  four: Weighted<KitPieceId> | null;
  two: Weighted<KitPieceId>;
  cell: number;
}
const WALLS: Readonly<Record<Exclude<WallStyle, 'drop' | 'ledge' | 'none'>, WallSet>> = {
  tall: { four: [['wall_4', 5], ['wall_niche_4', 2], ['wall_window_4', 2]], two: [['wall_2', 1]], cell: CellType.Wall },
  ruin: { four: [['wall_ruin_4', 3], ['wall_ruin_b_4', 2]], two: [['wall_low_2', 1]], cell: CellType.Wall },
  low: { four: [['wall_low_4', 1]], two: [['wall_low_2', 1]], cell: CellType.Low },
  fence: { four: null, two: [['fence_iron', 4], ['fence_bent', 1]], cell: CellType.Low },
  rail: { four: null, two: [['railing_stone', 1]], cell: CellType.Low },
};
const DOOR_PIECE: Readonly<Record<Exclude<DoorKind, 'gap'>, KitPieceId>> = { arch: 'arch_4', broken: 'arch_broken_4', gate: 'gate_frame' };

const MOONLIGHT: Readonly<Record<ZoneMood, number>> = { snow: 0xb9c9cc, crypt: 0xc9d2a0, boss: 0x7fb0a6 };

/** The curb around an arena, one per wedge. No piece meets its own copy. */
export const ARENA_RIMS: readonly KitPieceId[] = ['arena_rim', 'arena_rim_b', 'arena_rim_c'];

/**
 * Pieces that lie about often come in several looks, which take turns. The level code asks for the first; all looks of a
 * piece have the same size, and no random number is spent, so a new look never moves anything else.
 */
export const LOOKS: Readonly<Partial<Record<KitPieceId, readonly KitPieceId[]>>> = {
  bones_pile: ['bones_pile', 'bones_pile_b'],
  rubble_s: ['rubble_s', 'rubble_s_b'],
  rug_runner: ['rug_runner', 'rug_runner_b'],
};

/** Ground litter and free-standing pieces that suit each mood. */
export const DRESSING: Readonly<Record<ZoneMood, { litter: Weighted<KitPieceId>; standing: Weighted<KitPieceId> }>> = {
  snow: {
    litter: [['rubble_s', 6], ['corpse_a', 3], ['corpse_b', 3], ['roots', 3], ['bones_pile', 2], ['shard_wood_a', 2], ['snow_drift_b', 2]],
    standing: [['rock_a', 2], ['rock_b', 3], ['rubble_m', 4], ['rubble_l', 1], ['stump', 2], ['headstone_a', 3], ['headstone_b', 3], ['cross_ring', 2], ['pillar_drum', 1], ['tree_dead_b', 1]],
  },
  crypt: {
    litter: [['rubble_s', 6], ['bones_pile', 4], ['corpse_a', 2], ['corpse_b', 2], ['candles_a', 3], ['candles_b', 2], ['shard_urn_a', 3], ['shard_urn_b', 3], ['shard_wood_a', 2], ['shard_wood_b', 2]],
    standing: [['rubble_m', 4], ['rubble_l', 1], ['pillar_drum', 2], ['pew_broken', 3], ['candelabra', 3], ['sarcophagus', 1], ['book_stand', 1], ['headstone_b', 1], ['cage_hanging', 1]],
  },
  boss: {
    litter: [['rubble_s', 6], ['bones_pile', 5], ['corpse_a', 3], ['corpse_b', 3], ['roots', 3], ['shard_wood_a', 2], ['candles_b', 1]],
    standing: [['rubble_m', 4], ['rubble_l', 2], ['pillar_drum', 2], ['pillar_broken_b', 1], ['rock_b', 2], ['cage_hanging', 1]],
  },
};

/** One side of an outline: where it starts and which way its wall faces. */
interface WallRun { x: number; z: number; yaw: number; style: WallStyle }

export class LevelBuilder {
  readonly rng: Rng;
  readonly w: number;
  readonly h: number;
  readonly cells: Uint8Array;
  readonly zone: Uint8Array;
  private readonly marks: Uint8Array;
  /** 1 where a solid prop leaves no room for the centre of a body. */
  private readonly cramped: Uint8Array;
  private readonly footprint: Int32Array;
  /** Scratch of cutsWay: when a cell was last seen, and the cells to go on from. */
  private readonly visited: Int32Array;
  private readonly queue: Int32Array;
  private visits = 0;
  private readonly props: PropPlacement[] = [];
  /** How often each piece of LOOKS was placed. */
  private readonly looked: Partial<Record<KitPieceId, number>> = {};
  private readonly lights: LightDef[] = [];
  /** Flames that thinFlames may put out: candles, whose wax stays, and spare torches with the piece on the wall. */
  private readonly spare = new Map<LightDef, PropPlacement | null>();
  private breakables: LevelDef['breakables'] = [];
  /** Groups of pots, for `smashSome`. */
  private readonly potGroups: { x: number; z: number; spread: number }[] = [];
  private readonly spawns: SpawnGroup[] = [];
  private readonly gates: GateDef[] = [];
  private readonly stations: StationDef[] = [];
  private readonly pools: [number, number, number, number][] = [];
  private hero = { x: 0, z: 0, yaw: 0 };
  private bossDef: LevelDef['boss'] = null;

  constructor(
    private readonly head: { id: string; name: string; seed: number; zones: ZoneDef[] },
    readonly x0: number,
    readonly z0: number,
    x1: number,
    z1: number,
  ) {
    this.rng = new Rng(head.seed);
    this.w = Math.ceil((x1 - x0) / CELL);
    this.h = Math.ceil((z1 - z0) / CELL);
    const n = this.w * this.h;
    this.cells = new Uint8Array(n);
    this.zone = new Uint8Array(n).fill(UNSET_ZONE);
    this.marks = new Uint8Array(n);
    this.cramped = new Uint8Array(n);
    this.footprint = new Int32Array(n);
    this.visited = new Int32Array(n);
    this.queue = new Int32Array(n);
  }

  // ---- cells ------------------------------------------------------------------------------------------------------

  /** Cell index at a point, or -1 outside the grid. */
  at(x: number, z: number): number {
    const cx = Math.floor((x - this.x0) / CELL);
    const cz = Math.floor((z - this.z0) / CELL);
    return cx < 0 || cz < 0 || cx >= this.w || cz >= this.h ? -1 : cz * this.w + cx;
  }

  /** Floor without a solid prop on it. */
  isFree(x: number, z: number): boolean {
    const c = this.at(x, z);
    return c >= 0 && this.free(c);
  }

  /** Floor on which a small thing can be seen: no solid prop, no breakable. */
  private uncovered(x: number, z: number): boolean {
    const c = this.at(x, z);
    return c >= 0 && this.free(c) && !(this.marks[c]! & Mark.Pot);
  }

  private free(c: number): boolean {
    return this.cells[c] === CellType.Floor && !(this.marks[c]! & Mark.Solid);
  }

  rect(x0: number, z0: number, x1: number, z1: number, zone: number, cell: number = CellType.Floor): void {
    this.polygon([x0, z0, x1, z0, x1, z1, x0, z1], zone, cell);
  }

  /** Fills a simple polygon given as x, z pairs (cells whose centre is inside). */
  polygon(pts: readonly number[], zone: number, cell: number = CellType.Floor): void {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < pts.length; i += 2) {
      minX = Math.min(minX, pts[i]!);
      maxX = Math.max(maxX, pts[i]!);
      minZ = Math.min(minZ, pts[i + 1]!);
      maxZ = Math.max(maxZ, pts[i + 1]!);
    }
    this.fillWhere(minX, minZ, maxX, maxZ, zone, cell, (x, z) => insidePolygon(pts, x, z));
  }

  circle(x: number, z: number, r: number, zone: number, cell: number = CellType.Floor): void {
    this.fillWhere(x - r, z - r, x + r, z + r, zone, cell, (px, pz) => (px - x) ** 2 + (pz - z) ** 2 < r * r);
  }

  private fillWhere(x0: number, z0: number, x1: number, z1: number, zone: number, cell: number, inside: (x: number, z: number) => boolean): void {
    const cx0 = Math.max(0, Math.floor((x0 - this.x0) / CELL));
    const cz0 = Math.max(0, Math.floor((z0 - this.z0) / CELL));
    const cx1 = Math.min(this.w, Math.ceil((x1 - this.x0) / CELL));
    const cz1 = Math.min(this.h, Math.ceil((z1 - this.z0) / CELL));
    for (let cz = cz0; cz < cz1; cz++) {
      for (let cx = cx0; cx < cx1; cx++) {
        if (!inside(this.x0 + (cx + 0.5) * CELL, this.z0 + (cz + 0.5) * CELL)) continue;
        const c = cz * this.w + cx;
        this.cells[c] = cell;
        this.zone[c] = zone;
      }
    }
  }

  /** Turns the void inside a disc into a pit; what is already built stays. */
  moat(x: number, z: number, r: number, zone: number): void {
    this.flood(this.collectSegment(x, z, x, z, r, r), zone);
  }

  /** The same for a rectangle. */
  chasm(x0: number, z0: number, x1: number, z1: number, zone: number): void {
    this.flood(this.collect(x0, z0, x1, z1, () => true), zone);
  }

  private flood(count: number, zone: number): void {
    for (let k = 0; k < count; k++) {
      const c = this.footprint[k]!;
      if (this.cells[c] !== CellType.Void) continue;
      this.cells[c] = CellType.Pit;
      this.zone[c] = zone;
    }
  }

  // ---- keep-clear areas -------------------------------------------------------------------------------------------

  /** Keeps solid props out of a disc: fighting spaces (r 4.5 and up), station fronts. */
  clearing(x: number, z: number, r: number): void {
    this.lane([x, z, x, z], r);
  }

  /** A clearing where nothing is strewn either: warnings on this floor have to read at once. */
  bareFloor(x: number, z: number, r: number): void {
    this.clearing(x, z, r);
    this.mark(this.collectSegment(x, z, x, z, r, r), Mark.Near);
  }

  /** Keeps a path of the given half width free of solid props along x, z pairs. */
  lane(pts: readonly number[], half = 1.5): void {
    for (let i = 0; i + 3 < pts.length; i += 2) {
      this.mark(this.collectSegment(pts[i]!, pts[i + 1]!, pts[i + 2]!, pts[i + 3]!, half, half), Mark.Clear);
    }
  }

  // ---- walls ------------------------------------------------------------------------------------------------------

  /** Walls around a closed outline (x, z pairs, clockwise on the map), one Side per edge starting at the first point. */
  outline(pts: readonly number[], sides: readonly Side[] = []): void {
    const n = pts.length / 2;
    const runs: WallRun[] = [];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const [ax, az, bx, bz] = [pts[i * 2]!, pts[i * 2 + 1]!, pts[j * 2]!, pts[j * 2 + 1]!];
      const len = Math.hypot(bx - ax, bz - az);
      // A corner that is not cut off leaves a side without length.
      if (len < CELL / 2) continue;
      const style = sides[i]?.style ?? this.defaultStyle(ax, az, bx, bz);
      runs.push({ x: ax, z: az, yaw: facing((bx - ax) / len, (bz - az) / len), style });
      this.wall(ax, az, bx, bz, style, sides[i]?.doors);
    }
    runs.forEach((run, i) => this.corner(runs[(i + runs.length - 1) % runs.length]!, run));
  }

  private defaultStyle(ax: number, az: number, bx: number, bz: number): WallStyle {
    // Outward normal of a clockwise edge is (dz, -dx): a positive z part faces the camera.
    return -(bx - ax) / Math.hypot(bx - ax, bz - az) > 0.35 ? 'low' : 'tall';
  }

  /** A straight wall from a to b with openings. Fronts face the inside, or the camera on the south side. */
  wall(ax: number, az: number, bx: number, bz: number, style: WallStyle, doors: readonly Door[] = []): void {
    const len = Math.hypot(bx - ax, bz - az);
    const dx = (bx - ax) / len;
    const dz = (bz - az) / len;
    const cuts = doors.map((d) => ({ ...d, t: (d.x - ax) * dx + (d.z - az) * dz })).sort((p, q) => p.t - q.t);
    let from = 0;
    for (const door of cuts) {
      this.wallRun(ax + dx * from, az + dz * from, dx, dz, door.t - DOOR_SPAN / 2 - from, style);
      this.doorway(ax + dx * door.t, az + dz * door.t, facing(dx, dz), door.kind);
      from = door.t + DOOR_SPAN / 2;
    }
    this.wallRun(ax + dx * from, az + dz * from, dx, dz, len - from, style);
  }

  private wallRun(ax: number, az: number, dx: number, dz: number, len: number, style: WallStyle): void {
    if (len < 0.25 || style === 'none') return;
    if (style === 'drop' || style === 'ledge') this.cliff(ax, az, ax + dx * len, az + dz * len);
    if (style === 'drop') return;
    const set = WALLS[style === 'ledge' ? 'low' : style];
    const n = this.collectSegment(ax, az, ax + dx * len, az + dz * len, HALF_WALL - 0.01, 0.24);
    for (let k = 0; k < n; k++) this.block(this.footprint[k]!, set.cell);

    // Fewest pieces that cover the run; the surplus is spread as overlap, nudged so that faces never coincide.
    let fours = set.four ? Math.floor((len + 0.05) / 4) : 0;
    let twos = Math.ceil((len - fours * 4 - 0.3) / 2);
    if (set.four && twos === 2) {
      fours++;
      twos = 0;
    }
    twos = Math.max(0, twos);
    const total = fours * 4 + twos * 2;
    if (total === 0) return;
    const squeeze = len / total;
    const yaw = facing(dx, dz);
    const twoAt = twos === 1 ? this.rng.int(0, fours) : -1;
    let at = 0;
    for (let i = 0; i < fours + twos; i++) {
      const isTwo = fours === 0 || i === twoAt;
      const width = isTwo ? 2 : 4;
      const mid = at + (width * squeeze) / 2;
      const nudge = squeeze < 0.99 && i % 2 === 1 ? 0.03 : 0;
      const piece = pickWeighted(this.rng, isTwo ? set.two : set.four!);
      this.addProp(piece, ax + dx * mid - dz * nudge, az + dz * mid + dx * nudge, yaw);
      at += width * squeeze;
    }
  }

  private corner(before: WallRun, after: WallRun): void {
    const { x, z } = after;
    const low = (run: WallRun): boolean => run.style === 'low' || run.style === 'ledge';
    if (before.style === 'tall' && after.style === 'tall') this.addProp('wall_corner', x, z, 0);
    else if (before.style === 'tall' || after.style === 'tall') this.addProp('wall_end', x, z, (before.style === 'tall' ? before : after).yaw);
    else if (low(before) && low(after)) this.addProp('finial', x, z, 0);
  }

  /** Arch, broken arch or gate frame: blocks the two legs and keeps both approaches clear. */
  doorway(x: number, z: number, yaw: number, kind: DoorKind): void {
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    if (kind !== 'gap') {
      this.addProp(DOOR_PIECE[kind], x, z, yaw);
      for (const side of [-1.7, 1.7]) {
        this.mark(this.collectBox(x + cos * side, z - sin * side, yaw, 0.3, 0.4 + MASK_PAD), Mark.Solid);
        this.cramp(x + cos * side, z - sin * side, yaw, 0.3, 0.4, BODY);
      }
    }
    this.lane([x - sin * DOOR_APPROACH, z - cos * DOOR_APPROACH, x + sin * DOOR_APPROACH, z + cos * DOOR_APPROACH], DOOR_CLEAR / 2 - 0.1);
  }

  /** The gate itself, DOOR_CLEAR wide; its frame is a 'gate' door of the wall. The view draws the moving grille. */
  gate(def: Omit<GateDef, 'width'>): void {
    this.gates.push({ ...def, width: DOOR_CLEAR });
  }

  /** Still water under the floor of a rectangle. */
  pool(x0: number, z0: number, x1: number, z1: number): void {
    this.pools.push([x0, z0, x1, z1]);
  }

  /** Rock faces below an open edge, front outwards, and a pit beyond them. */
  cliff(ax: number, az: number, bx: number, bz: number): void {
    const len = Math.hypot(bx - ax, bz - az);
    const dx = (bx - ax) / len;
    const dz = (bz - az) / len;
    const yaw = yawOf(dz, -dx);
    const n = Math.max(1, Math.round(len / 4.6));
    for (let i = 0; i < n; i++) {
      const t = ((i + 0.5) * len) / n;
      const out = this.rng.range(-0.7, -0.1);
      this.addProp(i % 2 ? 'cliff_b' : 'cliff_a', ax + dx * t + dz * out, az + dz * t - dx * out, yaw + this.rng.range(-0.12, 0.12), { y: CLIFF_DROP, occluder: false });
    }
    const zone = this.zone[this.at((ax + bx) / 2 - dz * 0.6, (az + bz) / 2 + dx * 0.6)] ?? 0;
    this.flood(this.collectSegment(ax, az, bx, bz, PIT_WIDTH, PIT_WIDTH), zone);
  }

  // ---- props ------------------------------------------------------------------------------------------------------

  /** Places a piece by hand. A solid in a kept-clear area is an authoring error. */
  prop(piece: KitPieceId, x: number, z: number, rotY = 0, o: PropOptions = {}): void {
    const kit: KitPiece = KIT[piece];
    const scale = o.scale ?? 1;
    if (o.block) {
      const n = this.collectBox(x, z, rotY, (kit.size[0] / 2) * scale, (kit.size[1] / 2) * scale);
      for (let k = 0; k < n; k++) this.block(this.footprint[k]!, CellType.Low);
    }
    const n = this.collectSolid(kit, x, z, rotY, scale);
    for (let k = 0; k < n; k++) {
      const c = this.footprint[k]!;
      if (this.cells[c] === CellType.Floor && this.marks[c]! & Mark.Clear) throw new Error(`${this.head.id}: ${piece} at ${x}, ${z} stands in a clear area`);
    }
    this.maskSolid(kit, x, z, rotY, scale);
    this.addProp(piece, x, z, rotY, o);
    this.markTaken(piece, x, z, rotY);
  }

  /** Floor ornament (medallion, tomb slab, border, rug): lies a hair above the tiles and never blocks. */
  inlay(piece: KitPieceId, x: number, z: number, rotY = 0): void {
    this.addProp(piece, x, z, rotY, { y: INLAY_LIFT });
  }

  /**
   * Places a piece only where it fits: on free floor, solids outside kept-clear areas and never so that they close off a
   * corner, loose things clear of masonry and pots. `engaged` lets a pillar grow out of the wall behind it.
   */
  tryProp(piece: KitPieceId, x: number, z: number, rotY = 0, scale = 1, engaged = false): boolean {
    const c = this.at(x, z);
    if (c < 0 || !this.free(c) || this.marks[c]! & Mark.Taken) return false;
    const n = this.collectSolid(KIT[piece], x, z, rotY, scale, WIDE_PAD);
    if (n === 0 && !this.lies(piece, x, z, rotY, scale)) return false;
    for (let k = 0; k < n; k++) {
      const at = this.footprint[k]!;
      if (engaged && this.cells[at] === CellType.Wall) continue;
      if (this.cells[at] !== CellType.Floor || this.marks[at]! & ~Mark.Near) return false;
    }
    if (n > 0 && !engaged && this.cutsWay(n)) return false;
    this.maskSolid(KIT[piece], x, z, rotY, scale, WIDE_PAD);
    this.addProp(piece, x, z, rotY, scale === 1 ? {} : { scale });
    this.markTaken(piece, x, z, rotY);
    return true;
  }

  /** Would a solid on the first n cells of the footprint part floor that belongs together? */
  private cutsWay(n: number): boolean {
    const { footprint, marks, w } = this;
    let [x0, x1, z0, z1] = [w, 0, this.h, 0];
    for (let k = 0; k < n; k++) {
      const c = footprint[k]!;
      const cx = c % w;
      const cz = (c - cx) / w;
      marks[c]! |= Mark.Trial;
      if (cx < x0) x0 = cx;
      if (cx > x1) x1 = cx;
      if (cz < z0) z0 = cz;
      if (cz > z1) z1 = cz;
    }
    const open = (c: number): boolean => this.fitsBody(c, Mark.Solid | Mark.Trial);
    const lost = (c: number): boolean => this.fitsBody(c, Mark.Solid) && !open(c);
    // What lies beside the floor it takes has to stay connected.
    const { visited, queue } = this;
    const rim = (this.visits += 2);
    const seen = rim + 1;
    let left = 0;
    let tail = 0;
    for (let cz = z0 - 2; cz <= z1 + 1; cz++) {
      for (let cx = x0 - 2; cx <= x1 + 1; cx++) {
        const c = cz * w + cx;
        if (!open(c) || !(lost(c - 1) || lost(c + 1) || lost(c - w) || lost(c + w))) continue;
        visited[c] = rim;
        if (left++ === 0) queue[tail++] = c;
      }
    }
    for (let at = 0; at < tail && left > 0; at++) {
      const c = queue[at]!;
      if (at === 0) {
        visited[c] = seen;
        left--;
      }
      for (let k = 0; k < 4; k++) {
        const next = k === 0 ? c - 1 : k === 1 ? c + 1 : k === 2 ? c - w : c + w;
        const cx = next % w;
        const cz = (next - cx) / w;
        if (visited[next] === seen || cx < x0 - DETOUR || cx > x1 + DETOUR || cz < z0 - DETOUR || cz > z1 + DETOUR || !open(next)) continue;
        if (visited[next] === rim) left--;
        visited[next] = seen;
        queue[tail++] = next;
      }
    }
    for (let k = 0; k < n; k++) marks[footprint[k]!]! &= ~Mark.Trial;
    return left > 0;
  }

  /** Does a body of 1 x 1 m fit on the four cells from c on: floor, without any of these marks? */
  private fitsBody(c: number, taken: number = Mark.Solid): boolean {
    const { cells, marks, w } = this;
    return (
      cells[c] === CellType.Floor && cells[c + 1] === CellType.Floor && cells[c + w] === CellType.Floor && cells[c + w + 1] === CellType.Floor
      && !((marks[c]! | marks[c + 1]! | marks[c + w]! | marks[c + w + 1]!) & taken)
    );
  }

  /** Can a loose piece lie here? Flat things would float where the floor ends, and vanish in walls and pots. */
  private lies(piece: KitPieceId, x: number, z: number, yaw: number, scale: number): boolean {
    const [w, d] = KIT[piece].size;
    const n = this.collectBox(x, z, yaw, (w / 2) * scale, (d / 2) * scale);
    for (let k = 0; k < n; k++) if (this.cells[this.footprint[k]!] === CellType.Pit || this.cells[this.footprint[k]!] === CellType.Void) return false;
    if (LEANS.has(piece)) return true;
    const core = this.collectBox(x, z, yaw, w * CORE * scale, d * CORE * scale);
    for (let k = 0; k < core; k++) if (!this.free(this.footprint[k]!) || this.marks[this.footprint[k]!]! & Mark.Pot) return false;
    // Small pieces may lie between the cell centres.
    const [cos, sin] = [Math.cos(yaw), Math.sin(yaw)];
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        const [lx, lz] = [i * w * CORE * scale, j * d * CORE * scale];
        if (!this.uncovered(x + lx * cos + lz * sin, z - lx * sin + lz * cos)) return false;
      }
    }
    return true;
  }

  /** Random pieces inside a rectangle. Returns how many found a place. */
  scatter(x0: number, z0: number, x1: number, z1: number, rule: ScatterRule): number {
    let placed = 0;
    for (let tries = rule.count * SCATTER_TRIES; tries > 0 && placed < rule.count; tries--) {
      const x = this.rng.range(x0, x1);
      const z = this.rng.range(z0, z1);
      if (!this.isFree(x, z) || this.marks[this.at(x, z)]! & Mark.Near) continue;
      if (rule.hug && !this.nearEdge(x, z, rule.hug)) continue;
      const scale = rule.scale ? this.rng.range(rule.scale[0], rule.scale[1]) : 1;
      if (this.tryProp(pickWeighted(this.rng, rule.pieces), x, z, this.rng.range(-Math.PI, Math.PI), scale)) placed++;
    }
    return placed;
  }

  /** Drops one small thing wherever the floor of a rectangle lies bare for `reach` metres around. */
  fillGaps(x0: number, z0: number, x1: number, z1: number, pieces: Weighted<KitPieceId>, reach = 2.6): void {
    for (let gz = z0; gz < z1; gz++) {
      for (let gx = x0; gx < x1; gx++) {
        const x = gx + this.rng.next();
        const z = gz + this.rng.next();
        if (this.isFree(x, z) && this.bare(x, z, reach)) this.tryProp(pickWeighted(this.rng, pieces), x, z, this.rng.range(-Math.PI, Math.PI));
      }
    }
  }

  private bare(x: number, z: number, reach: number): boolean {
    for (let r = 0; r <= reach; r += ELBOW) {
      const steps = Math.max(1, Math.ceil((2 * Math.PI * r) / ELBOW));
      for (let i = 0; i < steps; i++) {
        const a = (i / steps) * 2 * Math.PI;
        const c = this.at(x + Math.sin(a) * r, z + Math.cos(a) * r);
        if (c >= 0 && this.marks[c]! & (Mark.Near | Mark.Solid)) return false;
      }
    }
    return true;
  }

  /** True when a wall, a solid prop or a drop lies within `d` metres. */
  nearEdge(x: number, z: number, d: number): boolean {
    for (let a = 0; a < 8; a++) {
      const sx = Math.sin((a * Math.PI) / 4);
      const sz = Math.cos((a * Math.PI) / 4);
      for (let r = CELL; r <= d; r += CELL) if (!this.isFree(x + sx * r, z + sz * r)) return true;
    }
    return false;
  }

  // ---- lights -----------------------------------------------------------------------------------------------------

  light(kind: LightKind, x: number, y: number, z: number, more: Partial<LightDef> = {}): void {
    const light: LightDef = { kind, x, y, z, ...more };
    this.lights.push(light);
    if (kind === 'candles') this.spare.set(light, null);
  }

  /** Does a flame burn within `d` metres? */
  flameWithin(x: number, z: number, d: number): boolean {
    return this.lights.some((l) => isFlame(l) && (l.x - x) ** 2 + (l.z - z) ** 2 < d * d);
  }

  /**
   * Puts out candles and spare torches until `max` lights are left, each time the one closest to another flame. `rhythm`
   * is the distance that is right for a mood: closeness counts against it, or the densest zone would pay for all others.
   */
  thinFlames(max: number, rhythm: Readonly<Record<ZoneMood, number>>): void {
    const { lights, props, spare } = this;
    while (lights.length > max && spare.size > 0) {
      let pick: LightDef | null = null;
      let least = Infinity;
      for (const l of spare.keys()) {
        const gap = rhythm[this.head.zones[this.zone[this.at(l.x, l.z)]!]!.mood];
        for (const o of lights) {
          const d = o !== l && isFlame(o) ? ((o.x - l.x) ** 2 + (o.z - l.z) ** 2) / (gap * gap) : Infinity;
          if (d >= least) continue;
          least = d;
          pick = l;
        }
      }
      if (!pick) return;
      const piece = spare.get(pick);
      if (piece) props.splice(props.indexOf(piece), 1);
      lights.splice(lights.indexOf(pick), 1);
      spare.delete(pick);
    }
  }

  /** Torch on a wall whose centre line passes through (x, z), facing `yaw`. `spare` ones go when there are too many lights. */
  torch(x: number, z: number, yaw: number, spare = false): void {
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    this.addProp('torch_wall', x + fx * 0.47, z + fz * 0.47, yaw, { y: 2.1 });
    this.light('torch', x + fx * 0.8, 2.8, z + fz * 0.8);
    if (spare) this.spare.set(this.lights[this.lights.length - 1]!, this.props[this.props.length - 1]!);
  }

  brazier(x: number, z: number): void {
    this.prop('brazier', x, z);
    this.light('brazier', x, 1.6, z);
  }

  candelabra(x: number, z: number, lit = true): void {
    this.prop('candelabra', x, z, this.rng.range(-1, 1));
    if (lit) this.light('candles', x, 1.85, z);
  }

  lantern(x: number, z: number): void {
    this.prop('lantern_floor', x, z, this.rng.range(-0.4, 0.4));
    this.light('candles', x, 0.85, z, { radius: 5, intensity: 14 });
  }

  /** A puddle of candles on the floor; `lit` adds a real light, stronger for a large puddle. */
  candles(x: number, z: number, count = 2, lit = false): void {
    for (let i = 0, tries = 0; i < count && tries < count * 8; tries++) {
      const a = this.rng.range(-Math.PI, Math.PI);
      const r = tries === 0 ? 0 : this.rng.range(0.45, 0.8);
      const [px, pz] = [x + Math.sin(a) * r, z + Math.cos(a) * r];
      const piece = i % 2 ? 'candles_a' : 'candles_b';
      if (!this.lies(piece, px, pz, a, 1)) continue;
      i++;
      this.addProp(piece, px, pz, a);
      this.markTaken(piece, px, pz, a);
    }
    if (lit) this.light('candles', x, 0.6, z, count > 2 ? { intensity: 2.3 * count, radius: 5.5 } : {});
  }

  /** Cold light from a broken vault. `mood` picks the hue. */
  moonshaft(x: number, z: number, mood: ZoneMood, more: Partial<LightDef> = {}): void {
    this.light('moonshaft', x, 6, z, { color: MOONLIGHT[mood], ...more });
  }

  // ---- gameplay ---------------------------------------------------------------------------------------------------

  /** Pots and crates around a point, never in lanes or fighting spaces. Returns how many found a place. */
  breakableCluster(x: number, z: number, count: number, spread: number, kinds: readonly number[]): number {
    let placed = 0;
    for (let tries = count * 14; tries > 0 && placed < count; tries--) {
      const a = this.rng.range(-Math.PI, Math.PI);
      const r = spread * Math.sqrt(this.rng.next());
      if (this.breakable(this.rng.pick(kinds), x + Math.sin(a) * r, z + Math.cos(a) * r)) placed++;
    }
    if (placed > 1 && kinds.includes(URN)) this.potGroups.push({ x, z, spread });
    return placed;
  }

  /** `blocking` allows a doorway or lane on purpose: pots that bar an optional room until they are smashed. */
  breakable(kind: number, x: number, z: number, blocking = false): boolean {
    const n = this.collectSolid(KIT[BREAKABLE_PIECE[kind]!], x, z, 0, 1);
    for (let k = 0; k < n; k++) {
      const c = this.footprint[k]!;
      if (!this.free(c) || (!blocking && this.marks[c]! & (Mark.Clear | Mark.Taken))) return false;
    }
    if (this.breakables.some((b) => (b.x - x) ** 2 + (b.z - z) ** 2 < 0.75)) return false;
    this.mark(n, Mark.Pot);
    this.mark(this.collectSegment(x, z, x, z, ELBOW, ELBOW), Mark.Near);
    this.breakables.push({ kind, x, z, rotY: this.rng.range(-0.5, 0.5) });
    return true;
  }

  /** `room` is the radius kept free of solid props around the group, at least a 9 m wide fighting space by default. */
  spawn(id: string, x: number, z: number, mode: SpawnGroup['mode'], members: SpawnMember[], more: { spread?: number; trigger?: number; room?: number } = {}): void {
    this.clearing(x, z, more.room ?? 4.6);
    this.spawns.push({ id, x, z, spread: more.spread ?? 3.5, trigger: more.trigger ?? 11, members, mode });
  }

  station(kind: StationKind, x: number, z: number, rotY = 0): void {
    const kit: KitPiece = KIT[STATION_PIECE[kind]];
    this.mark(this.collectBox(x, z, rotY, kit.size[0] / 2, kit.size[1] / 2), Mark.Taken);
    if (kit.solid === 0) this.clearing(x, z, 1.5);
    else this.maskSolid(kit, x, z, rotY, 1);
    this.clearing(x + Math.sin(rotY) * 1.6, z + Math.cos(rotY) * 1.6, 1);
    this.stations.push({ kind, x, z, rotY });
  }

  heroSpawn(x: number, z: number, yaw: number): void {
    this.hero = { x, z, yaw };
    this.clearing(x, z, 2);
  }

  boss(x: number, z: number, arenaRadius: number, type?: number): void {
    this.bossDef = type === undefined ? { x, z, arenaRadius } : { x, z, arenaRadius, type };
  }

  // ---- result -----------------------------------------------------------------------------------------------------

  build(): LevelDef {
    this.backHangings();
    this.closeUnreachable();
    this.spreadZones();
    this.breakables = this.breakables.filter((b) => this.isFree(b.x, b.z));
    this.smashSome();
    return {
      ...this.head,
      w: this.w, h: this.h, originX: this.x0, originZ: this.z0,
      cells: this.cells, zone: this.zone,
      props: this.props, lights: this.lights, breakables: this.breakables, spawns: this.spawns, gates: this.gates, stations: this.stations,
      heroSpawn: this.hero, boss: this.bossDef,
      ...(this.pools.length > 0 && { pools: this.pools }),
    };
  }

  /**
   * Somebody was here before: one pot beside each group is already smashed. It comes last and spends no random number, so
   * that the levels stay the ones people have played.
   */
  private smashSome(): void {
    this.potGroups.forEach(({ x, z, spread }, group) => {
      for (let i = 0; i < 6; i++) {
        const a = group * GOLDEN_ANGLE + (i * Math.PI) / 3;
        if (this.tryProp('urn_b', x + Math.sin(a) * spread, z + Math.cos(a) * spread, a)) return;
      }
    });
  }

  /** Torches and banners need plain masonry behind them: closes the window or niche they would hang in. */
  private backHangings(): void {
    const open = this.props.filter((p) => p.piece === 'wall_window_4' || p.piece === 'wall_niche_4');
    for (const hung of this.props) {
      if (hung.piece !== 'torch_wall' && hung.piece !== 'banner_wall') continue;
      const reach = HALF_HOLE + KIT[hung.piece].size[0] / 2;
      for (const wall of open) {
        const dx = hung.x - wall.x;
        const dz = hung.z - wall.z;
        const [cos, sin] = [Math.cos(wall.rotY!), Math.sin(wall.rotY!)];
        if (Math.abs(dx * cos - dz * sin) < reach && Math.abs(dx * sin + dz * cos) < 1) wall.piece = 'wall_4';
      }
    }
  }

  /** Does the smallest body fit at the centre of a cell? */
  private roomFor(c: number): boolean {
    if (this.cramped[c]) return false;
    for (let oz = -this.w; oz <= this.w; oz += this.w) {
      for (let ox = -1; ox <= 1; ox++) if (this.cells[c + oz + ox] !== CellType.Floor) return false;
    }
    return true;
  }

  /**
   * Walks a 1 x 1 m body from the hero spawn and closes (Low) the floor it cannot reach: pockets behind props that would
   * look walkable to spawns and loot. Slivers beside reached floor stay open, there the exact colliders decide.
   */
  private closeUnreachable(): void {
    const { cells, w } = this;
    const covered = new Uint8Array(cells.length);
    const seen = new Uint8Array(cells.length);
    const queue = this.footprint;
    const fits = (c: number): boolean => this.fitsBody(c);
    const start = this.at(this.hero.x - CELL / 2, this.hero.z - CELL / 2);
    if (start < 0 || !fits(start)) throw new Error(`${this.head.id}: the hero spawn is not on free floor`);
    let tail = 0;
    queue[tail++] = start;
    seen[start] = 1;
    // The outermost ring of the grid is never floor, so neighbours stay inside the arrays.
    for (let at = 0; at < tail; at++) {
      const c = queue[at]!;
      covered[c] = covered[c + 1] = covered[c + w] = covered[c + w + 1] = 1;
      for (const next of [c - 1, c + 1, c - w, c + w]) {
        if (seen[next] || !fits(next)) continue;
        seen[next] = 1;
        queue[tail++] = next;
      }
    }
    const besideCovered = (c: number): boolean =>
      covered[c - 1]! + covered[c + 1]! + covered[c - w]! + covered[c + w]! + covered[c - w - 1]! + covered[c - w + 1]! + covered[c + w - 1]! + covered[c + w + 1]! > 0;
    for (let c = 0; c < cells.length; c++) {
      if (!this.free(c) || covered[c]) continue;
      const pocket = fits(c) || fits(c - 1) || fits(c - w) || fits(c - w - 1);
      // Room for one body and no way in: something dropped or raised there would never get out.
      if (pocket || !besideCovered(c) || this.roomFor(c)) cells[c] = CellType.Low;
    }
  }

  /** Walls and voids take the zone of the nearest filled cell. */
  private spreadZones(): void {
    const { zone, w } = this;
    const queue = this.footprint;
    let tail = 0;
    for (let c = 0; c < zone.length; c++) if (zone[c] !== UNSET_ZONE) queue[tail++] = c;
    for (let at = 0; at < tail; at++) {
      const c = queue[at]!;
      const cx = c % w;
      if (cx > 0 && zone[c - 1] === UNSET_ZONE) { zone[c - 1] = zone[c]!; queue[tail++] = c - 1; }
      if (cx < w - 1 && zone[c + 1] === UNSET_ZONE) { zone[c + 1] = zone[c]!; queue[tail++] = c + 1; }
      if (c >= w && zone[c - w] === UNSET_ZONE) { zone[c - w] = zone[c]!; queue[tail++] = c - w; }
      if (c + w < zone.length && zone[c + w] === UNSET_ZONE) { zone[c + w] = zone[c]!; queue[tail++] = c + w; }
    }
  }

  // ---- helpers ----------------------------------------------------------------------------------------------------

  private addProp(asked: KitPieceId, x: number, z: number, rotY: number, o: PropOptions = {}): void {
    const looks = LOOKS[asked];
    const p: PropPlacement & { rotY: number } = { piece: asked, x, z, rotY };
    if (looks) {
      const n = this.looked[asked] ?? 0;
      this.looked[asked] = n + 1;
      p.piece = looks[n % looks.length]!;
      // Every second round lies the other way about, so that a row of rugs shows its damage in four places, not in one.
      if (Math.floor(n / looks.length) % 2) p.rotY += Math.PI;
    }
    if (o.y !== undefined) p.y = o.y;
    if (o.scale !== undefined) p.scale = o.scale;
    if (o.occluder !== undefined) p.occluder = o.occluder;
    this.props.push(p);
  }

  private block(c: number, cell: number): void {
    // Tall cells win where a low wall meets a tall one.
    if (this.cells[c] !== CellType.Wall) this.cells[c] = cell;
  }

  /** Marks the first n cells of the footprint. */
  private mark(n: number, bit: number): void {
    for (let k = 0; k < n; k++) this.marks[this.footprint[k]!]! |= bit;
  }

  private maskSolid(kit: KitPiece, x: number, z: number, yaw: number, scale: number, pad = MASK_PAD): void {
    if (kit.solid === 0) return;
    this.mark(this.collectSolid(kit, x, z, yaw, scale, pad), Mark.Solid);
    if ('hx' in kit.solid) this.cramp(x, z, yaw, kit.solid.hx * scale, kit.solid.hz * scale, BODY);
    else this.cramp(x, z, 0, 0, 0, kit.solid.r * scale + BODY);
  }

  /** Notes the cells whose centre lies within `reach` of a rectangle. */
  private cramp(x: number, z: number, yaw: number, hx: number, hz: number, reach: number): void {
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    const far = Math.hypot(hx, hz) + reach;
    const n = this.collect(x - far, z - far, x + far, z + far, (px, pz) => {
      const ox = px - x;
      const oz = pz - z;
      return Math.hypot(Math.max(0, Math.abs(ox * cos - oz * sin) - hx), Math.max(0, Math.abs(ox * sin + oz * cos) - hz)) < reach;
    });
    for (let k = 0; k < n; k++) this.cramped[this.footprint[k]!] = 1;
  }

  private markTaken(piece: KitPieceId, x: number, z: number, yaw: number): void {
    const [sx, sz, height] = KIT[piece].size;
    const c = this.at(x, z);
    if (height <= FLAT || c < 0) return;
    this.marks[c]! |= Mark.Taken;
    this.mark(this.collectBox(x, z, yaw, sx * 0.35, sz * 0.35), Mark.Taken);
    this.mark(this.collectSegment(x, z, x, z, ELBOW, ELBOW), Mark.Near);
  }

  /** Cells covered by a piece's collider, into `footprint`; 0 for pieces one walks through. */
  private collectSolid(kit: KitPiece, x: number, z: number, yaw: number, scale: number, pad = MASK_PAD): number {
    if (kit.solid === 0) return 0;
    if ('hx' in kit.solid) return this.collectBox(x, z, yaw, kit.solid.hx * scale + pad, kit.solid.hz * scale + pad);
    const r = kit.solid.r * scale + pad;
    return this.collectSegment(x, z, x, z, r, r);
  }

  private collectBox(x: number, z: number, yaw: number, hx: number, hz: number): number {
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    const reach = Math.hypot(hx, hz);
    return this.collect(x - reach, z - reach, x + reach, z + reach, (px, pz) => {
      const ox = px - x;
      const oz = pz - z;
      return Math.abs(ox * cos - oz * sin) <= hx && Math.abs(ox * sin + oz * cos) <= hz;
    });
  }

  /** Cells within `half` of the segment; the ends reach `cap` further. A zero-length segment is a disc. */
  private collectSegment(ax: number, az: number, bx: number, bz: number, half: number, cap: number): number {
    const len = Math.hypot(bx - ax, bz - az);
    const dx = len ? (bx - ax) / len : 0;
    const dz = len ? (bz - az) / len : 0;
    return this.collect(Math.min(ax, bx) - half, Math.min(az, bz) - half, Math.max(ax, bx) + half, Math.max(az, bz) + half, (px, pz) => {
      const ox = px - ax;
      const oz = pz - az;
      if (len === 0) return ox * ox + oz * oz <= half * half;
      const t = ox * dx + oz * dz;
      return t >= -cap && t <= len + cap && Math.abs(ox * dz - oz * dx) <= half;
    });
  }

  private collect(x0: number, z0: number, x1: number, z1: number, inside: (x: number, z: number) => boolean): number {
    const cx0 = Math.max(0, Math.floor((x0 - this.x0) / CELL));
    const cz0 = Math.max(0, Math.floor((z0 - this.z0) / CELL));
    const cx1 = Math.min(this.w - 1, Math.floor((x1 - this.x0) / CELL));
    const cz1 = Math.min(this.h - 1, Math.floor((z1 - this.z0) / CELL));
    const { footprint, w } = this;
    const left = this.x0 + (cx0 + 0.5) * CELL;
    const step = CELL;
    let n = 0;
    for (let cz = cz0; cz <= cz1; cz++) {
      const z = this.z0 + (cz + 0.5) * step;
      for (let cx = cx0; cx <= cx1; cx++) if (inside(left + (cx - cx0) * step, z)) footprint[n++] = cz * w + cx;
    }
    return n;
  }
}

const isFlame = (l: LightDef): boolean => l.kind !== 'moonshaft' && l.kind !== 'crystal';

/** Yaw of the front of a wall that runs along (dx, dz) with the inside on its right; camera-side walls turn to the camera. */
const facing = (dx: number, dz: number): number => (dx < -0.5 ? yawOf(dz, -dx) : yawOf(-dz, dx));

export function pickWeighted<T>(rng: Rng, list: Weighted<T>): T {
  let sum = 0;
  for (const [, weight] of list) sum += weight;
  let r = rng.next() * sum;
  for (const [value, weight] of list) {
    r -= weight;
    if (r < 0) return value;
  }
  return list[list.length - 1]![0];
}

function insidePolygon(pts: readonly number[], x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) {
    const zi = pts[i + 1]!;
    const zj = pts[j + 1]!;
    if (zi > z !== zj > z && x < ((pts[j]! - pts[i]!) * (z - zi)) / (zj - zi) + pts[i]!) inside = !inside;
  }
  return inside;
}

/**
 * Outline of a regular polygon with flat sides to the north, east, south and west (`sides` divisible by 4), clockwise
 * from the north side: edge 0 is north, sides / 4 east, sides / 2 south, 3 sides / 4 west.
 */
export function regularOutline(x: number, z: number, inradius: number, sides: number): number[] {
  const pts: number[] = [];
  const r = inradius / Math.cos(Math.PI / sides);
  for (let i = 0; i < sides; i++) {
    const a = ((i - 0.5) * 2 * Math.PI) / sides;
    pts.push(x + Math.sin(a) * r, z - Math.cos(a) * r);
  }
  return pts;
}

/** Candles this close to another flame get no light of their own: pairs waste lights and blur the rhythm. */
const FLAME_PAIR = 3.4;

// ---- vignettes: small compositions shared by all levels. They use tryProp, so they adapt to what is already there. ----

/** A fallen piece of masonry with its spill. */
export function rubbleHeap(b: LevelBuilder, x: number, z: number, big = true): void {
  const { rng } = b;
  b.tryProp(big ? 'rubble_l' : 'rubble_m', x, z, rng.range(-3, 3));
  const n = big ? 5 : 3;
  for (let i = 0; i < n; i++) {
    const a = rng.range(-Math.PI, Math.PI);
    const r = (big ? 1.7 : 1) + rng.range(0, 0.8);
    b.tryProp(big && i === 0 ? 'rubble_m' : 'rubble_s', x + Math.sin(a) * r, z + Math.cos(a) * r, a);
  }
}

/** Graves in a row from (x, z) along +x: stone at the head, mound towards the camera, now and then an open one. */
export function graveRow(b: LevelBuilder, x: number, z: number, count: number, step = 1.7): void {
  for (let i = 0; i < count; i++) {
    const gx = x + i * step + b.rng.range(-0.15, 0.15);
    const gz = z + b.rng.range(-0.2, 0.2);
    b.tryProp(b.rng.pick(['headstone_a', 'headstone_b', 'cross_ring'] as const), gx, gz, b.rng.range(-0.14, 0.14));
    if (b.rng.chance(0.85)) b.tryProp('grave_mound', gx, gz + 1.35, b.rng.range(-0.1, 0.1));
    if (b.rng.chance(0.4)) b.tryProp(b.rng.pick(['candles_a', 'snow_drift_b', 'bones_pile'] as const), gx + 0.6, gz + 0.5, b.rng.range(-3, 3));
  }
}

/** Candelabrum with wax around its foot: the warm corner of a room. It lights up only where no other flame burns. */
export function candleNook(b: LevelBuilder, x: number, z: number): void {
  const alone = !b.flameWithin(x, z, FLAME_PAIR);
  if (!b.tryProp('candelabra', x, z, b.rng.range(-1, 1))) return;
  if (alone) b.light('candles', x, 1.85, z);
  b.candles(x + b.rng.range(-0.3, 0.3), z + 0.6, 2);
}

/** Figures kneeling in a ring, all turned to the centre. */
export function kneelingRing(b: LevelBuilder, x: number, z: number, r: number, count: number): void {
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + b.rng.range(-0.08, 0.08);
    b.tryProp(i % 3 === 1 ? 'corpse_b' : 'corpse_a', x + Math.sin(a) * r, z + Math.cos(a) * r, a + Math.PI / 2);
    if (i % 2 === 0) b.tryProp('candles_a', x + Math.sin(a) * (r - 1), z + Math.cos(a) * (r - 1), a);
  }
}

/** Engaged pillar with candles or rubble at its foot, as on almost every pillar of the reference. `lit` adds a light. */
export function pillarBay(b: LevelBuilder, x: number, z: number, side: -1 | 1, broken = false, lit = b.rng.chance(0.5)): void {
  const { rng } = b;
  if (!b.tryProp(broken ? rng.pick(['pillar_broken_a', 'pillar_broken_b'] as const) : 'pillar', x, z, rng.int(0, 3) * (Math.PI / 2), 1, true)) return;
  if (broken) b.tryProp('rubble_s', x - side * 1.5, z + rng.range(-0.8, 0.8), rng.range(-3, 3));
  else {
    const [cx, cz] = [x - side * 1.35, z + rng.range(0.2, 0.7)];
    b.candles(cx, cz, lit ? 4 : rng.int(2, 3), lit && !b.flameWithin(cx, cz, FLAME_PAIR));
  }
}
