import { KIT, type KitPiece, type KitPieceId } from '@/contracts/kit';
import { CellType, type LevelDef, type StationKind } from '@/contracts/level';
import { CAP, CELL } from '../core/constants';
import { ContractKind, Life } from '../core/ids';
import { NAV } from './tuning';
import type { World } from './world';

/**
 * Navigation over the level grid.
 *
 * Two layers: solid cells plus exact prop colliders (circles and oriented boxes, listed per cell) answer movement and
 * sight; `clear`, the distance from every cell centre to the nearest solid, answers "can a body of radius r stand
 * here" for path finding and lets most moves skip the collider test.
 */
export interface Vec2 {
  x: number;
  z: number;
}

interface FlowField {
  radius: number;
  /** Cost to the hero (10 per straight cell), FAR when unreachable. */
  cost: Int32Array;
  /** Next cell on the way to the hero. */
  next: Int32Array;
  /** Hero cell this field was built for, or -1 when stale. */
  goal: number;
  /** Steps since the last build, and since anybody asked for a direction. */
  age: number;
  idle: number;
  /**
   * What is known about the steps between neighbouring cells for a body of this radius. Per cell and LINK direction: bit k = the
   * step was looked at, bit k + 4 = something reaches in between the two centres.
   */
  links: Uint8Array;
}

export interface Nav {
  readonly w: number;
  readonly h: number;
  readonly originX: number;
  readonly originZ: number;
  /** 1 = solid level cell, 2 = also blocks sight. */
  readonly solid: Uint8Array;
  /** Metres from the cell centre to the nearest solid, capped at NAV.clearCap. */
  readonly clear: Float32Array;
  /** `clear` from level cells alone. */
  readonly clearCells: Float32Array;

  /** Colliders: static props, then gates, then breakables, then NAV.walls slots for temporary walls. */
  readonly colX: Float32Array;
  readonly colZ: Float32Array;
  /** Circle: hx = radius, hz = -1. Box: half sizes, sin and cos of its yaw. */
  readonly colHx: Float32Array;
  readonly colHz: Float32Array;
  readonly colSin: Float32Array;
  readonly colCos: Float32Array;
  readonly colOn: Uint8Array;
  readonly colSight: Uint8Array;
  readonly colCount: number;
  readonly gateFrom: number;
  readonly breakFrom: number;
  readonly breakCount: number;
  readonly wallFrom: number;
  /** Colliders touching each cell: items[start[c] .. start[c + 1]]. Temporary walls are not listed. */
  readonly start: Int32Array;
  items: Uint16Array;

  readonly fields: FlowField[];
  goalX: number;
  goalZ: number;

  // Bucket queue of the flow fields.
  readonly qNext: Int32Array;
  readonly qPrev: Int32Array;
  readonly qHead: Int32Array;
  // A*.
  readonly g: Int32Array;
  readonly f: Int32Array;
  readonly parent: Int32Array;
  readonly mark: Uint32Array;
  readonly heap: Int32Array;
  readonly heapAt: Int32Array;
  heapSize: number;
  search: number;
  readonly trail: Int32Array;

  // Spatial hash of living enemies.
  readonly hashW: number;
  readonly hashH: number;
  readonly hashHead: Int16Array;
  readonly hashNext: Int16Array;
  /** Per enemy: the cell it is filed in, -1 = none. */
  readonly hashCell: Int32Array;
}

const FAR = 0x3fffffff;
const STRAIGHT = 10;
const DIAGONAL = 14;
/** More than the dearest step, so a cyclic bucket index is unambiguous. Power of two. */
const BUCKETS = 32;
const NX = [1, -1, 0, 0, 1, 1, -1, -1] as const;
const NZ = [0, 0, 1, -1, 1, -1, 1, -1] as const;
/** A step and its way back share one entry in FlowField.links: offset of the cell that keeps it, and the bit, per direction. */
const LINK_X = [0, -1, 0, 0, 0, 0, -1, -1] as const;
const LINK_Z = [0, 0, 0, -1, 0, 0, 1, -1] as const;
const LINK_BIT = [0, 0, 1, 1, 2, 3, 3, 2] as const;
const EPS = 1e-4;
const SKIN = 1e-3;
/** How far nearestOpen looks unless told otherwise, in cells. */
const OPEN_REACH = 16;
/** Cells around a walker that are tried as the start of its path when the closest one is no good. */
const START_REACH = 10;
/** Six cells: a path that ends this close to a solid target has got there. */
const NEXT_TO = 6 * STRAIGHT;
/** Widest enemy body plus what one can move between two hash builds. */
const HASH_PAD = 2.4;

const BREAKABLE_PIECE: readonly KitPieceId[] = ['urn', 'crate', 'barrel'];
const STATION_PIECE: Readonly<Partial<Record<StationKind, KitPieceId>>> = { smith: 'anvil', stash: 'stash_reliquary', shrine: 'shrine', chest: 'chest', basin: 'water_basin' };
/** Pieces one can walk through between two legs. */
export const LEGGED: ReadonlySet<string> = new Set<KitPieceId>(['arch_4', 'arch_broken_4', 'gate_frame']);
export const LEG = { x: 1.7, hx: 0.3, hz: 0.4 } as const;

const hitN: Vec2 = { x: 0, z: 0 };
const spot: Vec2 = { x: 0, z: 0 };
/** Set while castCircle looks through breakables. */
let ghostBreakables = false;

// ---------------------------------------------------------------------------------------------------------- build

interface ColliderDraft { x: number; z: number; hx: number; hz: number; yaw: number; sight: boolean }

function draftPiece(list: ColliderDraft[], id: string, x: number, z: number, yaw: number, scale: number): void {
  const piece = (KIT as Readonly<Record<string, KitPiece>>)[id];
  if (!piece) return;
  if (LEGGED.has(id)) {
    for (let side = -1; side <= 1; side += 2) {
      const off = side * LEG.x * scale;
      list.push({ x: x + Math.cos(yaw) * off, z: z - Math.sin(yaw) * off, hx: LEG.hx * scale, hz: LEG.hz * scale, yaw, sight: true });
    }
    return;
  }
  if (piece.solid === 0) return;
  const sight = piece.size[2] * scale >= NAV.sightHeight;
  if ('r' in piece.solid) list.push({ x, z, hx: piece.solid.r * scale, hz: -1, yaw: 0, sight });
  else list.push({ x, z, hx: piece.solid.hx * scale, hz: piece.solid.hz * scale, yaw, sight });
}

export function createNav(level: LevelDef): Nav {
  const { w, h } = level;
  const n = w * h;
  const drafts: ColliderDraft[] = [];
  for (const p of level.props) draftPiece(drafts, p.piece, p.x, p.z, p.rotY ?? 0, p.scale ?? 1);
  for (const s of level.stations) {
    const piece = STATION_PIECE[s.kind];
    if (piece) draftPiece(drafts, piece, s.x, s.z, s.rotY ?? 0, 1);
  }
  if (level.bells) for (const b of level.bells) draftPiece(drafts, 'bell_standing', b.x, b.z, b.rotY, 1);
  const { contract } = level;
  if (contract?.kind === ContractKind.Lid || contract?.kind === ContractKind.Grave) draftPiece(drafts, contract.kind === ContractKind.Lid ? 'sarcophagus' : 'sarcophagus_open', contract.x, contract.z, contract.rotY, 1);
  const gateFrom = drafts.length;
  for (const g of level.gates) drafts.push({ x: g.x, z: g.z, hx: g.width / 2, hz: NAV.gateThickness / 2, yaw: g.rotY, sight: true });
  const breakFrom = drafts.length;
  const breakCount = Math.min(level.breakables.length, CAP.breakables);
  for (let i = 0; i < breakCount; i++) {
    const b = level.breakables[i]!;
    draftPiece(drafts, BREAKABLE_PIECE[b.kind] ?? 'urn', b.x, b.z, b.rotY, 1);
  }
  const wallFrom = drafts.length;
  const colCount = wallFrom + NAV.walls;

  const hashW = Math.ceil((w * CELL) / NAV.hashCell);
  const hashH = Math.ceil((h * CELL) / NAV.hashCell);
  const col = (): Float32Array => new Float32Array(colCount);
  const colX = col(), colZ = col(), colHx = col(), colHz = col(), colSin = col(), colCos = col();
  const colOn = new Uint8Array(colCount), colSight = new Uint8Array(colCount);
  for (let i = 0; i < wallFrom; i++) {
    const d = drafts[i]!;
    colX[i] = d.x;
    colZ[i] = d.z;
    colHx[i] = d.hx;
    colHz[i] = d.hz;
    colSin[i] = Math.sin(d.yaw);
    colCos[i] = Math.cos(d.yaw);
    colOn[i] = 1;
    colSight[i] = d.sight ? 1 : 0;
  }
  level.gates.forEach((g, i) => {
    colOn[gateFrom + i] = g.needs.length > 0 ? 1 : 0;
  });

  const solid = new Uint8Array(n);
  for (let c = 0; c < n; c++) {
    const type = level.cells[c]!;
    solid[c] = type === CellType.Floor ? 0 : type === CellType.Wall || type === CellType.Void ? 3 : 1;
  }

  /** Colliders per cell. Most cells have none. */
  const lists: (number[] | undefined)[] = new Array(n);
  const start = new Int32Array(n + 1);
  const nav: Nav = {
    w, h, originX: level.originX, originZ: level.originZ,
    solid, clear: new Float32Array(n), clearCells: new Float32Array(n),
    colX, colZ, colHx, colHz, colSin, colCos, colOn, colSight, colCount, gateFrom, breakFrom, breakCount, wallFrom,
    start, items: new Uint16Array(0),
    fields: NAV.radii.map((radius, k) => ({ radius, cost: new Int32Array(n).fill(FAR), next: new Int32Array(n).fill(-1), goal: -1, age: NAV.flowEvery, idle: k === 0 ? 0 : NAV.flowIdle, links: new Uint8Array(n) })),
    goalX: 0, goalZ: 0,
    qNext: new Int32Array(n), qPrev: new Int32Array(n), qHead: new Int32Array(BUCKETS),
    g: new Int32Array(n), f: new Int32Array(n), parent: new Int32Array(n), mark: new Uint32Array(n),
    heap: new Int32Array(n), heapAt: new Int32Array(n), heapSize: 0, search: 0, trail: new Int32Array(n),
    hashW, hashH, hashHead: new Int16Array(hashW * hashH).fill(-1), hashNext: new Int16Array(CAP.enemies).fill(-1), hashCell: new Int32Array(CAP.enemies).fill(-1),
  };

  for (let i = 0; i < wallFrom; i++) {
    const reach = colliderReach(nav, i);
    const x0 = clampCell(cellX(nav, colX[i]! - reach), w), x1 = clampCell(cellX(nav, colX[i]! + reach), w);
    const z0 = clampCell(cellZ(nav, colZ[i]! - reach), h), z1 = clampCell(cellZ(nav, colZ[i]! + reach), h);
    for (let cz = z0; cz <= z1; cz++) {
      for (let cx = x0; cx <= x1; cx++) {
        // Half a cell diagonal: every cell the shape may touch.
        if (colliderDistance(nav, i, centerX(nav, cx), centerZ(nav, cz)) <= CELL * 0.71) (lists[cz * w + cx] ??= []).push(i);
      }
    }
  }
  let total = 0;
  for (let c = 0; c < n; c++) {
    start[c] = total;
    total += lists[c]?.length ?? 0;
  }
  start[n] = total;
  nav.items = new Uint16Array(total);
  lists.forEach((list, c) => list && nav.items.set(list, start[c]!));

  buildCellClearance(nav);
  refreshClearance(nav, 0, 0, w - 1, h - 1);
  return nav;
}

/** Distance from each cell centre to the nearest solid level cell, or to the edge of the map. */
function buildCellClearance(nav: Nav): void {
  const { w, h, solid, clearCells } = nav;
  const reach = Math.ceil(NAV.clearCap / CELL) + 1;
  // Distance along one axis to a cell k cells away: this runs for every wall cell and all of its neighbours.
  const away = Float32Array.from({ length: reach + 1 }, (_, k) => Math.max(0, k - 0.5) * CELL);
  for (let cz = 0; cz < h; cz++) {
    for (let cx = 0; cx < w; cx++) {
      const edge = (Math.min(cx, cz, w - 1 - cx, h - 1 - cz) + 0.5) * CELL;
      clearCells[cz * w + cx] = Math.min(NAV.clearCap, edge);
    }
  }
  for (let cz = 0; cz < h; cz++) {
    for (let cx = 0; cx < w; cx++) {
      const c = cz * w + cx;
      if (!solid[c]) continue;
      clearCells[c] = 0;
      // A cell inside a block is never the nearest one.
      const inner = cx > 0 && cz > 0 && cx < w - 1 && cz < h - 1 && solid[c - 1] && solid[c + 1] && solid[c - w] && solid[c + w];
      if (inner) continue;
      for (let nz = Math.max(0, cz - reach); nz <= Math.min(h - 1, cz + reach); nz++) {
        for (let nx = Math.max(0, cx - reach); nx <= Math.min(w - 1, cx + reach); nx++) {
          const dx = away[Math.abs(nx - cx)]!;
          const dz = away[Math.abs(nz - cz)]!;
          const d = Math.sqrt(dx * dx + dz * dz);
          const at = nz * w + nx;
          if (d < clearCells[at]!) clearCells[at] = d;
        }
      }
    }
  }
}

/** Recomputes `clear` for a block of cells from the level cells and every collider that is on. */
function refreshClearance(nav: Nav, x0: number, z0: number, x1: number, z1: number): void {
  const { w, clear, clearCells } = nav;
  for (let cz = z0; cz <= z1; cz++) {
    for (let cx = x0; cx <= x1; cx++) clear[cz * w + cx] = clearCells[cz * w + cx]!;
    for (let k = 0; k < nav.fields.length; k++) nav.fields[k]!.links.fill(0, cz * w + x0, cz * w + x1 + 1);
  }
  for (let i = 0; i < nav.colCount; i++) {
    if (!nav.colOn[i]) continue;
    const reach = colliderReach(nav, i) + NAV.clearCap;
    const ax = Math.max(x0, cellX(nav, nav.colX[i]! - reach)), bx = Math.min(x1, cellX(nav, nav.colX[i]! + reach));
    const az = Math.max(z0, cellZ(nav, nav.colZ[i]! - reach)), bz = Math.min(z1, cellZ(nav, nav.colZ[i]! + reach));
    for (let cz = az; cz <= bz; cz++) {
      for (let cx = ax; cx <= bx; cx++) {
        const d = colliderDistance(nav, i, centerX(nav, cx), centerZ(nav, cz));
        const c = cz * w + cx;
        if (d < clear[c]!) clear[c] = d > 0 ? d : 0;
      }
    }
  }
}

function toggleCollider(nav: Nav, i: number, on: boolean): void {
  if ((nav.colOn[i] === 1) === on) return;
  nav.colOn[i] = on ? 1 : 0;
  const reach = colliderReach(nav, i) + NAV.clearCap;
  refreshClearance(
    nav,
    clampCell(cellX(nav, nav.colX[i]! - reach), nav.w), clampCell(cellZ(nav, nav.colZ[i]! - reach), nav.h),
    clampCell(cellX(nav, nav.colX[i]! + reach), nav.w), clampCell(cellZ(nav, nav.colZ[i]! + reach), nav.h),
  );
  for (let k = 0; k < nav.fields.length; k++) nav.fields[k]!.goal = -1;
}

// ---------------------------------------------------------------------------------------------------------- cells

const cellX = (nav: Nav, x: number): number => Math.floor((x - nav.originX) / CELL);
const cellZ = (nav: Nav, z: number): number => Math.floor((z - nav.originZ) / CELL);
const centerX = (nav: Nav, cx: number): number => nav.originX + (cx + 0.5) * CELL;
const centerZ = (nav: Nav, cz: number): number => nav.originZ + (cz + 0.5) * CELL;
const clampCell = (c: number, n: number): number => (c < 0 ? 0 : c >= n ? n - 1 : c);

function cellAt(nav: Nav, x: number, z: number): number {
  const cx = cellX(nav, x);
  const cz = cellZ(nav, z);
  return cx >= 0 && cz >= 0 && cx < nav.w && cz < nav.h ? cz * nav.w + cx : -1;
}

/** Lower bound of the free distance around a point; exact at cell centres. Negative outside the map. */
function freeAround(nav: Nav, x: number, z: number): number {
  const cx = cellX(nav, x);
  const cz = cellZ(nav, z);
  if (!(cx >= 0 && cz >= 0 && cx < nav.w && cz < nav.h)) return -1;
  const dx = x - centerX(nav, cx);
  const dz = z - centerZ(nav, cz);
  return nav.clear[cz * nav.w + cx]! - Math.sqrt(dx * dx + dz * dz);
}

// ------------------------------------------------------------------------------------------------------ colliders

const colliderReach = (nav: Nav, i: number): number => (nav.colHz[i]! < 0 ? nav.colHx[i]! : Math.hypot(nav.colHx[i]!, nav.colHz[i]!));

/** Signed distance to collider i, negative inside. */
function colliderDistance(nav: Nav, i: number, x: number, z: number): number {
  const dx = x - nav.colX[i]!;
  const dz = z - nav.colZ[i]!;
  const hz = nav.colHz[i]!;
  if (hz < 0) return Math.sqrt(dx * dx + dz * dz) - nav.colHx[i]!;
  const s = nav.colSin[i]!;
  const c = nav.colCos[i]!;
  const ox = Math.abs(dx * c - dz * s) - nav.colHx[i]!;
  const oz = Math.abs(dx * s + dz * c) - hz;
  if (ox <= 0 && oz <= 0) return Math.max(ox, oz);
  const px = Math.max(0, ox);
  const pz = Math.max(0, oz);
  return Math.sqrt(px * px + pz * pz);
}

/** Unit direction out of collider i at a point, written to hitN. */
function colliderNormal(nav: Nav, i: number, x: number, z: number): void {
  const dx = x - nav.colX[i]!;
  const dz = z - nav.colZ[i]!;
  const hz = nav.colHz[i]!;
  let nx = dx;
  let nz = dz;
  if (hz >= 0) {
    const s = nav.colSin[i]!;
    const c = nav.colCos[i]!;
    const lx = dx * c - dz * s;
    const lz = dx * s + dz * c;
    const ox = Math.abs(lx) - nav.colHx[i]!;
    const oz = Math.abs(lz) - hz;
    const inside = ox <= 0 && oz <= 0;
    const ax = (inside ? (ox > oz ? 1 : 0) : Math.max(0, ox)) * (lx < 0 ? -1 : 1);
    const az = (inside ? (ox > oz ? 0 : 1) : Math.max(0, oz)) * (lz < 0 ? -1 : 1);
    nx = ax * c + az * s;
    nz = -ax * s + az * c;
  }
  const len = Math.sqrt(nx * nx + nz * nz);
  hitN.x = len > 1e-9 ? nx / len : 1;
  hitN.z = len > 1e-9 ? nz / len : 0;
}

/** Depth of the worst overlap of a circle, 0 when it is free. Leaves the way out in hitN. */
function deepestOverlap(nav: Nav, x: number, z: number, r: number): number {
  const { w, h, solid, start, items } = nav;
  let depth = 0;
  const minX = nav.originX + r, maxX = nav.originX + w * CELL - r;
  const minZ = nav.originZ + r, maxZ = nav.originZ + h * CELL - r;
  if (x < minX) depth = setHit(minX - x, depth, 1, 0);
  if (x > maxX) depth = setHit(x - maxX, depth, -1, 0);
  if (z < minZ) depth = setHit(minZ - z, depth, 0, 1);
  if (z > maxZ) depth = setHit(z - maxZ, depth, 0, -1);

  const x0 = clampCell(cellX(nav, x - r), w), x1 = clampCell(cellX(nav, x + r), w);
  const z0 = clampCell(cellZ(nav, z - r), h), z1 = clampCell(cellZ(nav, z + r), h);
  for (let cz = z0; cz <= z1; cz++) {
    for (let cx = x0; cx <= x1; cx++) {
      const c = cz * w + cx;
      if (solid[c]) {
        const dx = x - centerX(nav, cx);
        const dz = z - centerZ(nav, cz);
        const ox = Math.abs(dx) - CELL / 2;
        const oz = Math.abs(dz) - CELL / 2;
        if (ox <= 0 && oz <= 0) {
          const alongX = ox > oz;
          depth = setHit(r - Math.max(ox, oz), depth, alongX ? (dx < 0 ? -1 : 1) : 0, alongX ? 0 : dz < 0 ? -1 : 1);
        } else {
          const px = ox > 0 ? ox : 0;
          const pz = oz > 0 ? oz : 0;
          const d = Math.sqrt(px * px + pz * pz);
          if (d < r) depth = setHit(r - d, depth, ((dx < 0 ? -1 : 1) * px) / d, ((dz < 0 ? -1 : 1) * pz) / d);
        }
      }
      for (let k = start[c]!; k < start[c + 1]!; k++) depth = overlapCollider(nav, items[k]!, x, z, r, depth);
    }
  }
  for (let i = nav.wallFrom; i < nav.colCount; i++) depth = overlapCollider(nav, i, x, z, r, depth);
  return depth;
}

function setHit(found: number, depth: number, nx: number, nz: number): number {
  if (found <= depth) return depth;
  hitN.x = nx;
  hitN.z = nz;
  return found;
}

function overlapCollider(nav: Nav, i: number, x: number, z: number, r: number, depth: number): number {
  if (!nav.colOn[i] || (ghostBreakables && i >= nav.breakFrom && i < nav.wallFrom)) return depth;
  const found = r - colliderDistance(nav, i, x, z);
  if (found <= depth) return depth;
  colliderNormal(nav, i, x, z);
  return found;
}

/** Pushes a circle out of everything it overlaps, deepest contact first, into `spot`. False when it stays stuck. */
function pushOut(nav: Nav, x: number, z: number, r: number): boolean {
  spot.x = x;
  spot.z = z;
  for (let k = 0; k < 8; k++) {
    if (freeAround(nav, spot.x, spot.z) >= r) return true;
    const depth = deepestOverlap(nav, spot.x, spot.z, r);
    if (depth <= SKIN) return true;
    spot.x += hitN.x * (depth + EPS);
    spot.z += hitN.z * (depth + EPS);
  }
  return deepestOverlap(nav, spot.x, spot.z, r) <= SKIN * 4;
}

// ------------------------------------------------------------------------------------------------------- movement

/**
 * Moves a circle by (dx, dz), sliding along whatever it meets, and writes the end point to `out`. Returns true when
 * something was in the way. It advances by less than half its radius near solids, so no speed can carry it through.
 */
export function moveCircle(nav: Nav, x: number, z: number, dx: number, dz: number, r: number, out: Vec2): boolean {
  let cx = x;
  let cz = z;
  let hit = false;
  if (freeAround(nav, cx, cz) < r && deepestOverlap(nav, cx, cz, r) > SKIN * 4) {
    // Something closed on top of it (a gate, a raised wall): step out first.
    hit = true;
    if (stepOut(nav, cx, cz, r) || (dropWalls(nav, cx, cz, r) && stepOut(nav, cx, cz, r))) {
      cx = spot.x;
      cz = spot.z;
    }
  }
  const length = Math.sqrt(dx * dx + dz * dz);
  if (length > 0 && length < Infinity) {
    const ux = dx / length;
    const uz = dz / length;
    const near = Math.max(r * 0.4, 0.05);
    let left = Math.min(length, (nav.w + nav.h) * CELL);
    while (left > 0) {
      const free = freeAround(nav, cx, cz) - r;
      if (free >= near || free >= left) {
        const go = Math.min(free, left);
        cx += ux * go;
        cz += uz * go;
        left -= go;
        continue;
      }
      const go = Math.min(near, left);
      if (!pushOut(nav, cx + ux * go, cz + uz * go, r)) return finish(out, cx, cz, true);
      const gained = (spot.x - cx) * ux + (spot.z - cz) * uz;
      if (gained < go * 0.999) hit = true;
      if (gained < go * 1e-3) return finish(out, cx, cz, true);
      cx = spot.x;
      cz = spot.z;
      left -= go;
    }
  }
  return finish(out, cx, cz, hit);
}

/** Finds a place next to a stuck body in `spot`, but never on the other side of a gate, a prop or a level wall. */
function stepOut(nav: Nav, x: number, z: number, r: number): boolean {
  return (pushOut(nav, x, z, r) && !separated(nav, x, z, spot.x, spot.z)) || nearestOpen(nav, x, z, r, spot, OPEN_REACH, true);
}

/** Takes down the raised walls that touch a body. False when there are none. */
function dropWalls(nav: Nav, x: number, z: number, r: number): boolean {
  let any = false;
  for (let i = nav.wallFrom; i < nav.colCount; i++) {
    if (!nav.colOn[i] || colliderDistance(nav, i, x, z) >= r) continue;
    toggleCollider(nav, i, false);
    any = true;
  }
  return any;
}

function finish(out: Vec2, x: number, z: number, hit: boolean): boolean {
  out.x = x;
  out.z = z;
  return hit;
}

/** True when a circle fits at a point. */
export function isOpen(nav: Nav, x: number, z: number, r: number): boolean {
  return freeAround(nav, x, z) >= r || deepestOverlap(nav, x, z, r) <= SKIN * 4;
}

/** Centre of the closest cell where a circle fits, at most `reach` cells away; with `sameSide` only one with nothing but raised walls in between. */
export function nearestOpen(nav: Nav, x: number, z: number, r: number, out: Vec2, reach = OPEN_REACH, sameSide = false): boolean {
  const cx = clampCell(cellX(nav, x), nav.w);
  const cz = clampCell(cellZ(nav, z), nav.h);
  let best = Infinity;
  for (let ring = 0; ring <= reach; ring++) {
    // A cell of a farther ring cannot be closer than this.
    if (best <= (ring - 1) * CELL * (ring - 1) * CELL && ring > 0) break;
    for (let oz = -ring; oz <= ring; oz++) {
      const stride = oz === -ring || oz === ring || ring === 0 ? 1 : ring * 2;
      for (let ox = -ring; ox <= ring; ox += stride) {
        const tx = cx + ox;
        const tz = cz + oz;
        if (tx < 0 || tz < 0 || tx >= nav.w || tz >= nav.h || nav.clear[tz * nav.w + tx]! < r) continue;
        const px = centerX(nav, tx);
        const pz = centerZ(nav, tz);
        const d = (px - x) * (px - x) + (pz - z) * (pz - z);
        if (d < best && !(sameSide && separated(nav, x, z, px, pz))) {
          best = d;
          out.x = px;
          out.z = pz;
        }
      }
    }
  }
  return best < Infinity;
}

/** True when a circle can travel the straight segment. */
export function walkLine(nav: Nav, ax: number, az: number, bx: number, bz: number, r: number): boolean {
  const dx = bx - ax;
  const dz = bz - az;
  const length = Math.sqrt(dx * dx + dz * dz);
  return length < 1e-6 ? isOpen(nav, ax, az, r) : castCircle(nav, ax, az, dx / length, dz / length, length, r) >= length;
}

/**
 * How far a circle can travel along a unit direction before it touches something, at most `length`. With
 * `throughBreakables` urns and crates do not count: heavy charges smash them.
 */
export function castCircle(nav: Nav, x: number, z: number, ux: number, uz: number, length: number, r: number, throughBreakables = false): number {
  ghostBreakables = throughBreakables;
  let t = 0;
  let clearUntil = 0;
  for (;;) {
    const px = x + ux * t;
    const pz = z + uz * t;
    const free = freeAround(nav, px, pz) - r;
    if (free < 0 && deepestOverlap(nav, px, pz, r) > SKIN * 4) break;
    clearUntil = t;
    if (t >= length) break;
    t = Math.min(length, t + Math.max(free, CELL * 0.25));
  }
  ghostBreakables = false;
  return clearUntil;
}

/** True when nothing tall stands between two points: walls, closed gates and tall props block, low walls and pits do not. */
export function lineOfSight(nav: Nav, ax: number, az: number, bx: number, bz: number): boolean {
  const dx = bx - ax;
  const dz = bz - az;
  for (let i = nav.wallFrom; i < nav.colCount; i++) if (nav.colOn[i] && segmentHits(nav, i, ax, az, dx, dz)) return false;
  return segmentClear(nav, ax, az, bx, bz, false);
}

/** True when anything that stays, tall or low, lies between two points. Raised walls and what the first point is already inside of do not count. */
const separated = (nav: Nav, ax: number, az: number, bx: number, bz: number): boolean => !segmentClear(nav, ax, az, bx, bz, true);

/** Looks along a segment through level cells and colliders other than raised walls: at tall ones, or at everything `solidToo`. */
function segmentClear(nav: Nav, ax: number, az: number, bx: number, bz: number, solidToo: boolean): boolean {
  const { w, h, solid, start, items, colOn, colSight } = nav;
  let cx = cellX(nav, ax);
  let cz = cellZ(nav, az);
  const ex = cellX(nav, bx);
  const ez = cellZ(nav, bz);
  const dx = bx - ax;
  const dz = bz - az;
  const sx = dx > 0 ? 1 : -1;
  const sz = dz > 0 ? 1 : -1;
  const stepX = dx !== 0 ? CELL / Math.abs(dx) : Infinity;
  const stepZ = dz !== 0 ? CELL / Math.abs(dz) : Infinity;
  let nextX = dx !== 0 ? Math.abs((nav.originX + (cx + (sx > 0 ? 1 : 0)) * CELL - ax) / dx) : Infinity;
  let nextZ = dz !== 0 ? Math.abs((nav.originZ + (cz + (sz > 0 ? 1 : 0)) * CELL - az) / dz) : Infinity;
  const blocks = solidToo ? 3 : 2;
  for (let left = Math.abs(ex - cx) + Math.abs(ez - cz); ; left--) {
    if (cx < 0 || cz < 0 || cx >= w || cz >= h) return false;
    const c = cz * w + cx;
    if (solid[c]! & blocks) return false;
    for (let k = start[c]!; k < start[c + 1]!; k++) {
      const i = items[k]!;
      if (!colOn[i] || !(colSight[i] || solidToo) || !segmentHits(nav, i, ax, az, dx, dz)) continue;
      if (!solidToo || colliderDistance(nav, i, ax, az) >= 0) return false;
    }
    if (left <= 0) return true;
    if (nextX < nextZ) {
      nextX += stepX;
      cx += sx;
    } else {
      nextZ += stepZ;
      cz += sz;
    }
  }
}

function segmentHits(nav: Nav, i: number, ax: number, az: number, dx: number, dz: number): boolean {
  const ox = ax - nav.colX[i]!;
  const oz = az - nav.colZ[i]!;
  const hx = nav.colHx[i]!;
  const hz = nav.colHz[i]!;
  if (hz < 0) {
    const len2 = dx * dx + dz * dz;
    let t = len2 > 0 ? -(ox * dx + oz * dz) / len2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const px = ox + dx * t;
    const pz = oz + dz * t;
    return px * px + pz * pz < hx * hx;
  }
  const s = nav.colSin[i]!;
  const c = nav.colCos[i]!;
  const lx = ox * c - oz * s, lz = ox * s + oz * c;
  const vx = dx * c - dz * s, vz = dx * s + dz * c;
  let t0 = 0;
  let t1 = 1;
  if (Math.abs(vx) < 1e-9) {
    if (Math.abs(lx) >= hx) return false;
  } else {
    const a = (-hx - lx) / vx, b = (hx - lx) / vx;
    t0 = Math.max(t0, Math.min(a, b));
    t1 = Math.min(t1, Math.max(a, b));
  }
  if (Math.abs(vz) < 1e-9) {
    if (Math.abs(lz) >= hz) return false;
  } else {
    const a = (-hz - lz) / vz, b = (hz - lz) / vz;
    t0 = Math.max(t0, Math.min(a, b));
    t1 = Math.min(t1, Math.max(a, b));
  }
  return t0 < t1;
}

// ------------------------------------------------------------------------------------------- gates, breakables, walls

export function setGate(nav: Nav, gateIndex: number, open: boolean): void {
  if (gateIndex >= 0 && gateIndex < nav.breakFrom - nav.gateFrom) toggleCollider(nav, nav.gateFrom + gateIndex, !open);
}

export function gateOpen(nav: Nav, gateIndex: number): boolean {
  return nav.colOn[nav.gateFrom + gateIndex] === 0;
}

/** Takes broken breakables out of the way. Called once per step. */
export function syncBreakables(w: World): void {
  const { nav, breakables } = w;
  const count = Math.min(breakables.count, nav.breakCount);
  for (let i = 0; i < count; i++) {
    if (nav.colOn[nav.breakFrom + i] !== breakables.alive[i]) toggleCollider(nav, nav.breakFrom + i, breakables.alive[i] === 1);
  }
}

/** Raises a temporary wall (centre, yaw of its thin side, half sizes) and returns its id, or -1 when all are in use. */
export function addWall(nav: Nav, x: number, z: number, yaw: number, halfWidth: number, halfDepth: number): number {
  for (let i = nav.wallFrom; i < nav.colCount; i++) {
    if (nav.colOn[i]) continue;
    nav.colX[i] = x;
    nav.colZ[i] = z;
    nav.colHx[i] = halfWidth;
    nav.colHz[i] = halfDepth;
    nav.colSin[i] = Math.sin(yaw);
    nav.colCos[i] = Math.cos(yaw);
    nav.colSight[i] = 1;
    toggleCollider(nav, i, true);
    return i - nav.wallFrom;
  }
  return -1;
}

export function removeWall(nav: Nav, wall: number): void {
  if (wall >= 0 && wall < nav.colCount - nav.wallFrom) toggleCollider(nav, nav.wallFrom + wall, false);
}

/** False for a wall that was taken down, or that gave way because it left a body no room. */
export const wallStands = (nav: Nav, wall: number): boolean => nav.colOn[nav.wallFrom + wall] === 1;

// ----------------------------------------------------------------------------------------------------- flow fields

function fieldFor(nav: Nav, r: number): FlowField {
  // Elites are a little wider than their class; sliding covers the difference.
  for (let k = 0; k < nav.fields.length; k++) if (r <= nav.fields[k]!.radius + 0.06) return nav.fields[k]!;
  return nav.fields[nav.fields.length - 1]!;
}

/**
 * True when a body of the field's radius that fits at the centres of cell c and its neighbour in direction k also fits in between.
 * Level walls follow the grid, so only props can reach in there. Looked up once, until something nearby moves.
 */
function connected(nav: Nav, field: FlowField, c: number, t: number, k: number): boolean {
  const { clear, clearCells } = nav;
  const { radius, links } = field;
  const a = clear[c]!;
  const b = clear[t]!;
  if (a + b - (k < 4 ? CELL : CELL * Math.SQRT2) >= radius * 2 || a < radius || b < radius || (a === clearCells[c] && b === clearCells[t])) return true;
  const at = c + LINK_X[k]! + LINK_Z[k]! * nav.w;
  const bit = 1 << LINK_BIT[k]!;
  if (!(links[at]! & bit)) {
    const cx = c % nav.w;
    const cz = (c - cx) / nav.w;
    const open = walkLine(nav, centerX(nav, cx), centerZ(nav, cz), centerX(nav, cx + NX[k]!), centerZ(nav, cz + NZ[k]!), radius - SKIN * 10);
    links[at] = links[at]! | bit | (open ? 0 : bit << 4);
  }
  return !(links[at]! & (bit << 4));
}

/** Call once per step with the hero position. Rebuilds at most one field, the one that waited longest. */
export function updateFlow(nav: Nav, x: number, z: number): void {
  const goal = cellAt(nav, x, z);
  if (goal < 0) return;
  let pick: FlowField | null = null;
  for (let k = 0; k < nav.fields.length; k++) {
    const field = nav.fields[k]!;
    field.age++;
    field.idle++;
    if (field.idle > NAV.flowIdle || field.goal === goal || field.age <= NAV.flowEvery) continue;
    if (!pick || field.age > pick.age) pick = field;
  }
  nav.goalX = x;
  nav.goalZ = z;
  if (pick) buildFlow(nav, pick, goal);
}

/** Integer Dijkstra from the hero outwards, with a cyclic bucket queue. */
function buildFlow(nav: Nav, field: FlowField, goal: number): void {
  const { w, h, clear, solid, qNext, qPrev, qHead } = nav;
  const { cost, next, radius } = field;
  const limit = (NAV.flowRange / CELL) * STRAIGHT;
  const nearWall = radius + NAV.wallMargin;
  const goalCx = goal % w;
  const goalCz = (goal - goalCx) / w;
  // Wide bodies cannot stand where the hero hugs a wall: let the field start from the hero's surroundings anyway.
  const halo = Math.ceil((radius + 0.5) / CELL);
  cost.fill(FAR);
  next.fill(-1);
  qHead.fill(-1);
  field.goal = goal;
  field.age = 0;
  cost[goal] = 0;
  qHead[0] = goal;
  qNext[goal] = -1;
  qPrev[goal] = -1;
  let queued = 1;
  for (let at = 0; queued > 0; at++) {
    const bucket = at & (BUCKETS - 1);
    for (let c = qHead[bucket]!; c >= 0; c = qHead[bucket]!) {
      const after = qNext[c]!;
      qHead[bucket] = after;
      if (after >= 0) qPrev[after] = -1;
      queued--;
      if (at > limit) continue;
      const cx = c % w;
      const cz = (c - cx) / w;
      let open = 0;
      for (let k = 0; k < 8; k++) {
        const tx = cx + NX[k]!;
        const tz = cz + NZ[k]!;
        if (tx < 0 || tz < 0 || tx >= w || tz >= h) continue;
        // Diagonals only between two open straight neighbours, so nobody cuts a corner.
        if (k === 4 && (open & 5) !== 5) continue;
        if (k === 5 && (open & 9) !== 9) continue;
        if (k === 6 && (open & 6) !== 6) continue;
        if (k === 7 && (open & 10) !== 10) continue;
        const t = tz * w + tx;
        const room = clear[t]!;
        const close = Math.abs(tx - goalCx) <= halo && Math.abs(tz - goalCz) <= halo;
        if (room < radius && (!close || solid[t] || room <= 0)) continue;
        if (!connected(nav, field, c, t, k)) continue;
        if (k < 4) open |= 1 << k;
        const total = at + (k < 4 ? STRAIGHT : DIAGONAL) + (room < nearWall ? NAV.wallCost : 0);
        const old = cost[t]!;
        if (total >= old) continue;
        if (old !== FAR) {
          const p = qPrev[t]!;
          const n = qNext[t]!;
          if (p >= 0) qNext[p] = n;
          else qHead[old & (BUCKETS - 1)] = n;
          if (n >= 0) qPrev[n] = p;
          queued--;
        }
        cost[t] = total;
        next[t] = c;
        const b = total & (BUCKETS - 1);
        const first = qHead[b]!;
        qNext[t] = first;
        qPrev[t] = -1;
        if (first >= 0) qPrev[first] = t;
        qHead[b] = t;
        queued++;
      }
    }
  }
}

/**
 * Unit direction towards the hero for a body of radius r, written to `out`. Returns the walking distance in metres, or
 * -1 (and a zero direction) when the hero cannot be reached from here.
 */
export function sampleFlow(nav: Nav, x: number, z: number, out: Vec2, r: number = NAV.radii[0]): number {
  const field = fieldFor(nav, r);
  field.idle = 0;
  out.x = 0;
  out.z = 0;
  const c = nearestReached(nav, field, x, z);
  if (c < 0) return -1;
  const distance = (field.cost[c]! * CELL) / STRAIGHT;
  let tx = centerX(nav, c % nav.w);
  let tz = centerZ(nav, Math.floor(c / nav.w));
  let at = c;
  // Head for the farthest cell of the route that a straight walk reaches: the route itself only knows 8 directions.
  for (let k = 0; k < NAV.lookAhead; k++) {
    const n = field.next[at]!;
    const last = n < 0;
    const nx = last ? nav.goalX : centerX(nav, n % nav.w);
    const nz = last ? nav.goalZ : centerZ(nav, Math.floor(n / nav.w));
    if (k > 0 && !walkLine(nav, x, z, nx, nz, Math.min(r, field.radius) - SKIN * 10)) break;
    tx = nx;
    tz = nz;
    if (last) break;
    at = n;
  }
  const dx = tx - x;
  const dz = tz - z;
  const length = Math.sqrt(dx * dx + dz * dz);
  if (length > 1e-6) {
    out.x = dx / length;
    out.z = dz / length;
  }
  return distance;
}

/** The cell of a point, or the cheapest one around it when a body was pushed where its class cannot stand. */
function nearestReached(nav: Nav, field: FlowField, x: number, z: number): number {
  const c = cellAt(nav, x, z);
  if (c < 0) return -1;
  if (field.cost[c] !== FAR) return c;
  const cx = c % nav.w;
  const cz = (c - cx) / nav.w;
  for (let ring = 1; ring <= 3; ring++) {
    let best = -1;
    for (let tz = Math.max(0, cz - ring); tz <= Math.min(nav.h - 1, cz + ring); tz++) {
      for (let tx = Math.max(0, cx - ring); tx <= Math.min(nav.w - 1, cx + ring); tx++) {
        const t = tz * nav.w + tx;
        if (field.cost[t] !== FAR && (best < 0 || field.cost[t]! < field.cost[best]!) && lineOfSight(nav, x, z, centerX(nav, tx), centerZ(nav, tz))) best = t;
      }
    }
    if (best >= 0) return best;
  }
  return -1;
}

// -------------------------------------------------------------------------------------------------------------- A*

/**
 * Shortest walk from a to b as straight legs. Writes xz pairs (the start is left out) and returns the number of points,
 * 0 when there is nowhere to go. An unreachable target gives the way to the closest reachable place.
 */
export function findPath(nav: Nav, ax: number, az: number, bx: number, bz: number, out: Float32Array, r: number = NAV.radii[0]): number {
  const maxPoints = out.length >> 1;
  if (maxPoints === 0 || !Number.isFinite(bx + bz)) return 0;
  const targetOpen = isOpen(nav, bx, bz, r);
  if (targetOpen && walkLine(nav, ax, az, bx, bz, r)) {
    out[0] = bx;
    out[1] = bz;
    return 1;
  }
  if (!nearestOpen(nav, ax, az, r, spot)) return 0;
  const from = cellAt(nav, spot.x, spot.z);
  const goalCx = clampCell(cellX(nav, bx), nav.w);
  const goalCz = clampCell(cellZ(nav, bz), nav.h);
  const goal = goalCz * nav.w + goalCx;
  nav.search++;
  nav.heapSize = 0;
  // Between two props the closest free cell may lie behind one of them, or in a corner that only leads out through a gap
  // too narrow for the grid. Then the path may start from any cell in a straight walk.
  const near = walkLine(nav, ax, az, spot.x, spot.z, r - SKIN * 10);
  if (near || !startAround(nav, ax, az, goalCx, goalCz, r)) startFrom(nav, from, 0, goalCx, goalCz);
  let end = searchPath(nav, goalCx, goalCz, r);
  // A target nobody can stand on counts as reached from next to it.
  if (near && leftFrom(nav, end, goalCx, goalCz) > (targetOpen ? 0 : NEXT_TO) && startAround(nav, ax, az, goalCx, goalCz, r)) {
    const other = searchPath(nav, goalCx, goalCz, r);
    if (leftFrom(nav, other, goalCx, goalCz) < leftFrom(nav, end, goalCx, goalCz)) end = other;
  }

  let count = 0;
  for (let c = end; c >= 0; c = nav.parent[c]!) nav.trail[count++] = c;
  const exact = targetOpen && end === goal;
  let points = 0;
  let px = ax;
  let pz = az;
  let heldX = ax;
  let heldZ = az;
  // String pulling: keep the last cell still seen from the previous corner.
  for (let k = count - 1; k >= 0 && points < maxPoints - 1; k--) {
    const c = nav.trail[k]!;
    const x = k === 0 && exact ? bx : centerX(nav, c % nav.w);
    const z = k === 0 && exact ? bz : centerZ(nav, Math.floor(c / nav.w));
    if (k < count - 1 && !walkLine(nav, px, pz, x, z, r - SKIN * 10)) {
      out[points * 2] = heldX;
      out[points * 2 + 1] = heldZ;
      points++;
      px = heldX;
      pz = heldZ;
    }
    heldX = x;
    heldZ = z;
  }
  out[points * 2] = heldX;
  out[points * 2 + 1] = heldZ;
  return points + 1;
}

const leftFrom = (nav: Nav, cell: number, goalCx: number, goalCz: number): number => octile(cell % nav.w, Math.floor(cell / nav.w), goalCx, goalCz);

function startFrom(nav: Nav, cell: number, cost: number, goalCx: number, goalCz: number): void {
  nav.mark[cell] = nav.search;
  nav.g[cell] = cost;
  nav.f[cell] = cost + leftFrom(nav, cell, goalCx, goalCz);
  nav.parent[cell] = -1;
  heapPush(nav, cell);
}

/** Starts from every cell nearby that the search has not seen and a circle can walk to in a line. False when there is none. */
function startAround(nav: Nav, x: number, z: number, goalCx: number, goalCz: number, r: number): boolean {
  const cx = clampCell(cellX(nav, x), nav.w);
  const cz = clampCell(cellZ(nav, z), nav.h);
  for (let tz = Math.max(0, cz - START_REACH); tz <= Math.min(nav.h - 1, cz + START_REACH); tz++) {
    for (let tx = Math.max(0, cx - START_REACH); tx <= Math.min(nav.w - 1, cx + START_REACH); tx++) {
      const c = tz * nav.w + tx;
      if (nav.clear[c]! < r || nav.mark[c] === nav.search) continue;
      const px = centerX(nav, tx);
      const pz = centerZ(nav, tz);
      if (walkLine(nav, x, z, px, pz, r - SKIN * 10)) startFrom(nav, c, Math.ceil((Math.hypot(px - x, pz - z) / CELL) * STRAIGHT), goalCx, goalCz);
    }
  }
  return nav.heapSize > 0;
}

/** Runs on from the started cells. Returns the goal cell, or the reached cell closest to it. Parents lead back to a started cell, whose parent is -1. */
function searchPath(nav: Nav, goalCx: number, goalCz: number, r: number): number {
  const { w, h, clear, g, f, parent, mark } = nav;
  const { search } = nav;
  const field = fieldFor(nav, r);
  const goal = goalCz * w + goalCx;
  const nearWall = r + NAV.wallMargin;
  let best = nav.heap[0]!;
  let bestH = Infinity;
  while (nav.heapSize > 0) {
    const c = heapPop(nav);
    if (c === goal) return c;
    const cx = c % w;
    const cz = (c - cx) / w;
    const left = octile(cx, cz, goalCx, goalCz);
    if (left < bestH) {
      bestH = left;
      best = c;
    }
    let open = 0;
    for (let k = 0; k < 8; k++) {
      const tx = cx + NX[k]!;
      const tz = cz + NZ[k]!;
      if (tx < 0 || tz < 0 || tx >= w || tz >= h) continue;
      if (k === 4 && (open & 5) !== 5) continue;
      if (k === 5 && (open & 9) !== 9) continue;
      if (k === 6 && (open & 6) !== 6) continue;
      if (k === 7 && (open & 10) !== 10) continue;
      const t = tz * w + tx;
      const room = clear[t]!;
      if (room < r || !connected(nav, field, c, t, k)) continue;
      if (k < 4) open |= 1 << k;
      const total = g[c]! + (k < 4 ? STRAIGHT : DIAGONAL) + (room < nearWall ? NAV.wallCost : 0);
      const seen = mark[t] === search;
      if (seen && total >= g[t]!) continue;
      g[t] = total;
      f[t] = total + octile(tx, tz, goalCx, goalCz);
      parent[t] = c;
      if (seen && nav.heapAt[t]! >= 0) heapUp(nav, nav.heapAt[t]!);
      else {
        mark[t] = search;
        heapPush(nav, t);
      }
    }
  }
  return best;
}

function octile(ax: number, az: number, bx: number, bz: number): number {
  const dx = Math.abs(ax - bx);
  const dz = Math.abs(az - bz);
  return dx > dz ? STRAIGHT * dx + (DIAGONAL - STRAIGHT) * dz : STRAIGHT * dz + (DIAGONAL - STRAIGHT) * dx;
}

function heapPush(nav: Nav, c: number): void {
  nav.heap[nav.heapSize] = c;
  nav.heapAt[c] = nav.heapSize;
  heapUp(nav, nav.heapSize++);
}

function heapUp(nav: Nav, at: number): void {
  const { heap, heapAt, f } = nav;
  const c = heap[at]!;
  while (at > 0) {
    const up = (at - 1) >> 1;
    const p = heap[up]!;
    if (f[p]! <= f[c]!) break;
    heap[at] = p;
    heapAt[p] = at;
    at = up;
  }
  heap[at] = c;
  heapAt[c] = at;
}

function heapPop(nav: Nav): number {
  const { heap, heapAt, f } = nav;
  const top = heap[0]!;
  heapAt[top] = -1;
  const c = heap[--nav.heapSize]!;
  const size = nav.heapSize;
  if (size === 0) return top;
  let at = 0;
  for (;;) {
    let kid = at * 2 + 1;
    if (kid >= size) break;
    if (kid + 1 < size && f[heap[kid + 1]!]! < f[heap[kid]!]!) kid++;
    const k = heap[kid]!;
    if (f[k]! >= f[c]!) break;
    heap[at] = k;
    heapAt[k] = at;
    at = kid;
  }
  heap[at] = c;
  heapAt[c] = at;
  return top;
}

// -------------------------------------------------------------------------------------------------- spatial hash

const hashX = (nav: Nav, x: number): number => clampCell(Math.floor((x - nav.originX) / NAV.hashCell), nav.hashW);
const hashZ = (nav: Nav, z: number): number => clampCell(Math.floor((z - nav.originZ) / NAV.hashCell), nav.hashH);

/** Files every living enemy by position. Called once per step, before anyone moves. */
export function rebuildHash(w: World): void {
  w.nav.hashHead.fill(-1);
  w.nav.hashCell.fill(-1);
  for (let i = w.enemies.cap - 1; i >= 0; i--) if (w.enemies.life[i] === Life.Alive) hashEnemy(w, i);
}

/** Files one more enemy, for units spawned after the last rebuild. */
export function hashEnemy(w: World, i: number): void {
  const { nav, enemies } = w;
  unfile(nav, i);
  const cell = hashZ(nav, enemies.z[i]!) * nav.hashW + hashX(nav, enemies.x[i]!);
  nav.hashCell[i] = cell;
  nav.hashNext[i] = nav.hashHead[cell]!;
  nav.hashHead[cell] = i;
}

/** A row that was given away since the last rebuild still hangs in its old list. Filed twice, it would lead the list back to itself, and whoever walks it never ends. */
function unfile(nav: Nav, i: number): void {
  const cell = nav.hashCell[i]!;
  if (cell < 0) return;
  let before = -1;
  for (let at = nav.hashHead[cell]!; at !== i; at = nav.hashNext[at]!) before = at;
  if (before < 0) nav.hashHead[cell] = nav.hashNext[i]!;
  else nav.hashNext[before] = nav.hashNext[i]!;
}

/** Living enemies whose body touches the circle, written to `out` as indices. Returns how many. */
export function queryEnemies(w: World, x: number, z: number, r: number, out: Int16Array): number {
  const { nav, enemies } = w;
  const x0 = hashX(nav, x - r - HASH_PAD), x1 = hashX(nav, x + r + HASH_PAD);
  const z0 = hashZ(nav, z - r - HASH_PAD), z1 = hashZ(nav, z + r + HASH_PAD);
  let n = 0;
  for (let cz = z0; cz <= z1; cz++) {
    for (let cx = x0; cx <= x1; cx++) {
      for (let i = nav.hashHead[cz * nav.hashW + cx]!; i >= 0; i = nav.hashNext[i]!) {
        if (enemies.life[i] !== Life.Alive) continue;
        const dx = enemies.x[i]! - x;
        const dz = enemies.z[i]! - z;
        const reach = r + enemies.radius[i]!;
        if (dx * dx + dz * dz > reach * reach) continue;
        if (n >= out.length) return n;
        out[n++] = i;
      }
    }
  }
  return n;
}
