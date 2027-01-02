import { KIT, type KitPieceId } from '@/contracts/kit';
import { CellType, type LevelDef, type SpawnMember, type ZoneMood } from '@/contracts/level';
import { BreakableKind, EnemyType, Tier } from '../core/ids';
import { clamp, yawOf } from '../core/math';
import { Rng } from '../core/rng';
import { placeBasin } from './levels/basin';
import { placeBells } from './levels/bells';
import {
  DOOR_SPAN, DRESSING, LevelBuilder, candleNook, graveRow, kneelingRing, pickWeighted, pillarBay, regularOutline, rubbleHeap, type Door, type DoorKind, type Side, type Weighted,
} from './levels/builder';
import { placeContract } from './levels/contracts';
import { openWaxWorks } from './levels/wax-works';

/**
 * Procedural dungeon: a self-avoiding main path over a coarse grid, one or two loops between its rooms, dead-end side
 * rooms, and a sealed last room where Wystan stands before the way out. Rooms of one grid row share their centre line,
 * so every corridor is straight; column and row sizes follow the largest room in them.
 */

type Archetype = 'nave' | 'rotunda' | 'ossuary' | 'flooded' | 'chapel';
/** How a room is furnished: as its outline wants it, or as one of the rooms that came later (recast). */
type Look = Archetype | 'bonehall' | 'cistern' | 'chandlery';
type Role = 'start' | 'fight' | 'elite' | 'guard' | 'treasure' | 'shrine' | 'final';
/** Side index: north, east, south, west. */
type Dir = 0 | 1 | 2 | 3;

export interface Room {
  col: number;
  row: number;
  /** Position along the main path; side rooms have the depth of the room they hang on. */
  depth: number;
  role: Role;
  kind: Archetype;
  look: Look;
  /** Half width (x) and half depth (z). */
  hw: number;
  hd: number;
  /** Corner cuts: north-west, north-east, south-east, south-west. Ignored by the rotunda. */
  cuts: readonly [number, number, number, number];
  x: number;
  z: number;
  zone: number;
  doors: RoomDoor[];
}

interface RoomDoor {
  dir: Dir;
  offset: number;
  kind: DoorKind;
  /** The way on along the main path. Fire marks it. */
  onward: boolean;
}

interface Link {
  a: Room;
  b: Room;
  /** Direction from a to b. */
  dir: Dir;
  /** Gate at b's door, opened by the groups of `needs`. */
  gate: 'none' | 'vault' | 'seal';
  /** Pots stacked in b's doorway. */
  barred: boolean;
  /** Part of the main path, from a to b. */
  main: boolean;
}

export interface Plan {
  rooms: Room[];
  main: Room[];
  links: Link[];
}

const COLS = 5;
const ROWS = 4;
/**
 * Free ground between rooms. Half depths and GAP_Z are even, so camera-side edges fall on the 2 m floor grid of the
 * level view. North-south it must exceed the 4.7 m of floor that a 5 m wall hides from the camera. */
const GAP_X = 6;
const GAP_Z = 8;
const CORRIDOR_HALF = 2;
const MARGIN = 8;
const ROTUNDA_SIDES = 12;
/** A wall whose outside points this far towards the camera (z of its normal) would hide the room: it stays low. */
const CAMERA_SIDE = 0.35;
/** No wall is farther than this from a flame, metres. The crypt is the zone of candles; snow and water keep their cold light. */
const FLAME_GAP: Readonly<Record<ZoneMood, number>> = { snow: 8, crypt: 4.8, boss: 6.5 };
const MAX_LIGHTS = 90;

const DX = [0, 1, 0, -1] as const;
const DZ = [-1, 0, 1, 0] as const;
/** Yaw of a wall front that faces into the room from that side. */
const INWARD = [0, -Math.PI / 2, Math.PI, Math.PI / 2] as const;
const DIRS: readonly Dir[] = [0, 1, 2, 3];

/** Spawn points: cost per unit, and how many points a square metre is worth. */
const BUDGET = {
  perArea: 0.05,
  perTier: 0.05,
  /** Multiplier on the first and the last room of the path. */
  first: 0.75,
  last: 1.45,
  cost: { [EnemyType.Husk]: 1, [EnemyType.Votary]: 2, [EnemyType.Hauler]: 5, [EnemyType.Oathbound]: 1.4, [EnemyType.Taperling]: 0.7 } as Readonly<Record<number, number>>,
  championCost: 2.2,
  maxGroup: 11,
  /** Rooms longer than this get two groups. */
  splitLength: 20,
} as const;

/** Relative chance of each unit by a third of the way: early, middle, late. */
const MIX: readonly Weighted<number>[] = [
  [[EnemyType.Husk, 8], [EnemyType.Votary, 1], [EnemyType.Oathbound, 1]],
  [[EnemyType.Husk, 6], [EnemyType.Votary, 2], [EnemyType.Oathbound, 3], [EnemyType.Hauler, 0.7]],
  [[EnemyType.Husk, 5], [EnemyType.Votary, 2], [EnemyType.Oathbound, 4], [EnemyType.Hauler, 1.3]],
];

const MOODS: readonly ZoneMood[] = ['snow', 'crypt', 'boss'];
const NAMES_A = ['Hollow', 'Tallow', 'Weeping', 'Rimebound', 'Silent', 'Cankered', 'Gutted', 'Lampless'] as const;
const NAMES_B = ['Ossuary', 'Cloister', 'Belfry', 'Undervault', 'Sepulchre', 'Cistern', 'Reliquary', 'Priory'] as const;
const ZONE_NAMES = ['The Broken Steps', 'The Lower Vaults', 'The Drowned Deep'] as const;

const { Urn, Crate, Barrel } = BreakableKind;

/** `contract`: the ContractKind to place instead of the drawn one, -1 = none. `wax`: false = as it was before the wax works (levels/wax-works.ts). */
export function generateDungeon(seed: number, tier: number, contract?: number, wax = true): LevelDef {
  const rng = new Rng(Math.imul(seed, 0x9e3779b1) ^ (tier * 0x85ebca6b));
  const plan = planDungeon(rng, tier);
  const [w, h] = layOut(plan);
  const b = new LevelBuilder(
    {
      id: `dungeon-${seed}-${tier}`,
      name: `The ${rng.pick(NAMES_A)} ${rng.pick(NAMES_B)}`,
      seed,
      zones: MOODS.map((mood, i) => ({ id: mood, name: ZONE_NAMES[i]!, mood })),
    },
    -MARGIN, -MARGIN, w + MARGIN, h + MARGIN,
  );

  for (const room of plan.rooms) b.polygon(outlineOf(room), room.zone);
  for (const link of plan.links) corridorFloor(b, link);
  for (const room of plan.rooms) if (room.kind === 'flooded') digPools(b, room);
  for (const room of plan.rooms) raiseRoom(b, room);
  for (const link of plan.links) raiseCorridor(b, link);
  populate(b, plan, rng, tier);
  recast(plan, new Rng(Math.imul(seed, 0x2545f491) ^ (tier * 0xc2b2ae35)));
  for (const link of plan.links) dressCorridor(b, link);
  for (const room of plan.rooms) composeRoom(b, room);
  for (const room of plan.rooms) lightGaps(b, room);
  // Over the limit the flames that stand closest go out, wherever they are: no room pays for the others.
  b.thinFlames(MAX_LIGHTS, FLAME_GAP);
  for (const room of plan.rooms) fillRoom(b, room);
  const level = b.build();
  level.bells = placeBells(level, plan, seed);
  level.contract = placeContract(level, plan, seed, tier, contract);
  placeBasin(level, plan);
  // Has to stay last: bells, contracts and whatever else looks at the packs choose their halls by who stands there today.
  if (wax) openWaxWorks(level, plan, BUDGET.cost);
  return level;
}

// ---- room graph -------------------------------------------------------------------------------------------------------

function planDungeon(rng: Rng, tier: number): Plan {
  const length = 6 + Math.min(2, Math.floor(tier / 3)) + rng.int(0, 1);
  for (let attempt = 0; attempt < 400; attempt++) {
    const path = randomPath(rng, length);
    const loops = path ? loopCandidates(path) : [];
    if (path && loops.length > 0) return furnishPlan(rng, path, loops);
  }
  // Three rooms per row, back and forth: always has neighbours to loop between.
  const snake = Array.from({ length }, (_, i) => {
    const row = Math.floor(i / 3);
    return row * COLS + (row % 2 ? 2 - (i % 3) : i % 3);
  });
  return furnishPlan(rng, snake, loopCandidates(snake));
}

/** Self-avoiding walk over the grid as cell ids (row * COLS + col), or null when it ran into a corner. */
function randomPath(rng: Rng, length: number): number[] | null {
  let col = rng.int(0, COLS - 1);
  let row = rng.int(0, ROWS - 1);
  const path = [row * COLS + col];
  while (path.length < length) {
    const first = rng.int(0, 3);
    let moved = false;
    for (let k = 0; k < 4 && !moved; k++) {
      const dir = (first + k) % 4;
      const c = col + DX[dir]!;
      const r = row + DZ[dir]!;
      if (c < 0 || r < 0 || c >= COLS || r >= ROWS || path.includes(r * COLS + c)) continue;
      col = c;
      row = r;
      path.push(row * COLS + col);
      moved = true;
    }
    if (!moved) return null;
  }
  return path;
}

const dirBetween = (from: number, to: number): Dir | -1 => {
  const dc = (to % COLS) - (from % COLS);
  const dr = Math.floor(to / COLS) - Math.floor(from / COLS);
  return Math.abs(dc) + Math.abs(dr) !== 1 ? -1 : dc === 1 ? 1 : dc === -1 ? 3 : dr === 1 ? 2 : 0;
};

/** Pairs of path positions that touch on the grid without being consecutive. The sealed last room never takes part. */
function loopCandidates(path: readonly number[]): [number, number][] {
  const found: [number, number][] = [];
  for (let i = 0; i < path.length - 1; i++) {
    for (let j = i + 2; j < path.length - 1; j++) if (dirBetween(path[i]!, path[j]!) >= 0) found.push([i, j]);
  }
  return found;
}

function furnishPlan(rng: Rng, path: readonly number[], loops: [number, number][]): Plan {
  const last = path.length - 1;
  const eliteAt = Math.max(2, Math.floor(last / 2));
  const used = new Map<number, Room>();
  const links: Link[] = [];
  const add = (cell: number, depth: number, role: Role): Room => {
    const room = makeRoom(rng, cell, depth, last, role);
    used.set(cell, room);
    return room;
  };
  const main = path.map((cell, i) => add(cell, i, i === 0 ? 'start' : i === last ? 'final' : i === eliteAt ? 'elite' : i === last - 1 ? 'guard' : 'fight'));
  for (let i = 0; i < last; i++) {
    links.push({ a: main[i]!, b: main[i + 1]!, dir: dirBetween(path[i]!, path[i + 1]!) as Dir, gate: i === last - 1 ? 'seal' : 'none', barred: false, main: true });
  }

  const loopCount = Math.min(loops.length, rng.int(1, 2));
  for (let i = 0; i < loopCount; i++) {
    const [p, q] = loops.splice(rng.int(0, loops.length - 1), 1)[0]!;
    links.push({ a: main[p]!, b: main[q]!, dir: dirBetween(path[p]!, path[q]!) as Dir, gate: 'none', barred: false, main: false });
  }

  // Dead ends: treasure behind pots, a vault behind a gate, a shrine.
  const sides: { role: Role; gate: Link['gate']; barred: boolean }[] = [
    { role: 'treasure', gate: 'none', barred: true }, { role: 'shrine', gate: 'none', barred: false }, { role: 'treasure', gate: 'vault', barred: false },
  ];
  const sideCount = rng.int(2, 3);
  for (let i = 0; i < sideCount; i++) {
    const spots: [number, Dir][] = [];
    for (let p = 1; p < last; p++) {
      for (const dir of DIRS) {
        const c = (path[p]! % COLS) + DX[dir];
        const r = Math.floor(path[p]! / COLS) + DZ[dir];
        if (c >= 0 && r >= 0 && c < COLS && r < ROWS && !used.has(r * COLS + c)) spots.push([p, dir]);
      }
    }
    if (spots.length === 0) break;
    const [p, dir] = rng.pick(spots);
    const room = add(path[p]! + DX[dir] + DZ[dir] * COLS, p, sides[i]!.role);
    links.push({ a: main[p]!, b: room, dir, gate: sides[i]!.gate, barred: sides[i]!.barred, main: false });
  }
  return { rooms: [...used.values()], main, links };
}

function makeRoom(rng: Rng, cell: number, depth: number, last: number, role: Role): Room {
  const share = depth / last;
  const small = role === 'treasure' || role === 'shrine';
  const kind: Archetype =
    role === 'final' ? 'rotunda' : role === 'start' ? 'chapel' : role === 'shrine' ? 'rotunda' : role === 'treasure' ? rng.pick(['ossuary', 'chapel'] as const)
    : rng.pick(['nave', 'nave', 'rotunda', 'ossuary', 'flooded', 'chapel'] as const);
  let hw = 7, hd = 8;
  let cuts: Room['cuts'] = [0, 0, 0, 0];
  if (role === 'final') hw = hd = 12;
  else if (small) {
    // Half of the treasures are guarded, and a fight needs 9 m of free ground.
    if (kind === 'rotunda') hw = 8;
    if (kind === 'ossuary') cuts = [2, 2, 0, 0];
    if (kind === 'chapel') cuts = [3, 3, 0, 0];
  } else if (kind === 'nave') [hw, hd] = rng.chance(0.55) ? [7, 10] : [11, 8];
  else if (kind === 'rotunda') hw = hd = rng.chance(0.6) ? 8 : 10;
  else if (kind === 'ossuary') {
    [hw, hd] = [9, 8];
    cuts = [3, 3, 3, 3];
  } else if (kind === 'flooded') [hw, hd] = [10, 8];
  else cuts = [4, 4, 0, 0];
  const zone = role === 'final' ? 2 : share < 0.3 ? 0 : share < 0.8 ? 1 : 2;
  return { col: cell % COLS, row: Math.floor(cell / COLS), depth, role, kind, look: kind, hw, hd, cuts, x: 0, z: 0, zone, doors: [] };
}

/** How far a door may move from the middle of a room side before its frame meets the corner. */
function doorPlay(room: Room, dir: Dir): number {
  if (room.kind === 'rotunda') return 0;
  const half = (dir % 2 ? room.hd : room.hw) - Math.max(room.cuts[dir], room.cuts[((dir + 1) % 4) as Dir]);
  return Math.min(room.role === 'treasure' ? 1 : room.kind === 'nave' ? 3 : 2, half - DOOR_SPAN / 2);
}

/** Room centres from the largest room per row and column, and the doors of every link. Returns the size of the map. */
function layOut(plan: Plan): [number, number] {
  const colHalf = new Array<number>(COLS).fill(0);
  const rowHalf = new Array<number>(ROWS).fill(0);
  for (const r of plan.rooms) {
    colHalf[r.col] = Math.max(colHalf[r.col]!, r.hw);
    rowHalf[r.row] = Math.max(rowHalf[r.row]!, r.hd);
  }
  const centres = (halves: readonly number[], gap: number): [number[], number] => {
    let edge = 0;
    const at = halves.map((half) => {
      if (half === 0) return 0;
      const centre = edge + half;
      edge = centre + half + gap;
      return centre;
    });
    return [at, edge - gap];
  };
  const [xs, w] = centres(colHalf, GAP_X);
  const [zs, h] = centres(rowHalf, GAP_Z);
  for (const r of plan.rooms) {
    r.x = xs[r.col]!;
    r.z = zs[r.row]!;
  }
  for (const link of plan.links) {
    const back = ((link.dir + 2) % 4) as Dir;
    const play = Math.min(doorPlay(link.a, link.dir), doorPlay(link.b, back));
    // Derived from the grid position, so the plan needs no further random draws.
    const offset = play === 0 ? 0 : ((link.a.col * 5 + link.a.row * 3 + link.b.depth) % (play * 2 + 1)) - play;
    const worn = link.a.zone !== 1 ? 'broken' : 'arch';
    link.a.doors.push({ dir: link.dir, offset, kind: worn, onward: link.main });
    link.b.doors.push({ dir: back, offset, kind: link.gate === 'none' ? 'arch' : 'gate', onward: false });
  }
  return [w, h];
}

/**
 * The later rooms. Each takes the place of an older one with the outline it needs, after doors and groups are set and with dice
 * of its own: halls, doors and groups of a seed are the same with and without them.
 */
const LATER: readonly { look: Look; from: readonly Archetype[]; zones: readonly number[] }[] = [
  { look: 'bonehall', from: ['ossuary'], zones: [1, 2] },
  { look: 'cistern', from: ['flooded'], zones: [1, 2] },
  { look: 'chandlery', from: ['nave', 'chapel'], zones: [1] },
];
const LATER_CHANCE = 0.8;

function recast(plan: Plan, dice: Rng): void {
  for (const { look, from, zones } of LATER) {
    const wanted = dice.chance(LATER_CHANCE);
    const fit = plan.rooms.filter((r) => r.role !== 'start' && r.role !== 'final' && from.includes(r.kind) && zones.includes(r.zone));
    if (wanted && fit.length > 0) dice.pick(fit).look = look;
  }
}

// ---- structure --------------------------------------------------------------------------------------------------------

function outlineOf(room: Room): number[] {
  const { x, z, hw, hd } = room;
  if (room.kind === 'rotunda') return regularOutline(x, z, hw, ROTUNDA_SIDES);
  const [nw, ne, se, sw] = room.cuts;
  return [
    x - hw + nw, z - hd, x + hw - ne, z - hd, x + hw, z - hd + ne, x + hw, z + hd - se,
    x + hw - se, z + hd, x - hw + sw, z + hd, x - hw, z + hd - sw, x - hw, z - hd + nw,
  ];
}

/** World position of a door on its wall line, or a point `inset` metres inside. */
const doorX = (room: Room, dir: Dir, offset: number, inset = 0): number => room.x + (dir % 2 ? DX[dir] * (room.hw - inset) : offset);
const doorZ = (room: Room, dir: Dir, offset: number, inset = 0): number => room.z + (dir % 2 ? offset : DZ[dir] * (room.hd - inset));

/** The side a chest or a portal stands at: the back wall in view of the camera, unless the way in leads through it. */
const headOf = (room: Room): Dir => (room.doors.some((d) => d.dir === 0) ? 1 : 0);

function raiseRoom(b: LevelBuilder, room: Room): void {
  const pts = outlineOf(room);
  const n = pts.length / 2;
  const sides: Side[] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const [dx, dz] = [pts[j * 2]! - pts[i * 2]!, pts[j * 2 + 1]! - pts[i * 2 + 1]!];
    sides.push({ doors: [], ...(-dx > CAMERA_SIDE * Math.hypot(dx, dz) && { style: 'ledge' }) });
  }
  for (const { dir, offset, kind } of room.doors) {
    const door: Door = { x: doorX(room, dir, offset), z: doorZ(room, dir, offset), kind };
    sides[(dir * n) / 4]!.doors = [...sides[(dir * n) / 4]!.doors!, door];
    // From the door to the middle, square to the wall first.
    const cx = dir % 2 ? room.x : door.x;
    const cz = dir % 2 ? door.z : room.z;
    b.lane([door.x, door.z, cx, cz, room.x, room.z], 1.5);
  }
  // The surface rooms lost their camera side to the slope, unless a door needs it.
  if (room.zone === 0 && !room.doors.some((d) => d.dir === 2)) sides[n / 2]!.style = 'drop';
  b.outline(pts, sides);
}

/** Flooded halls lost up to three corners. The middle and the lanes between the doors stay dry. */
function digPools(b: LevelBuilder, room: Room): void {
  const keep = b.rng.int(0, 3);
  for (let corner = 0; corner < 4; corner++) {
    if (corner === keep) continue;
    const sx = corner % 2 ? 1 : -1;
    const sz = corner < 2 ? -1 : 1;
    const inner = b.rng.int(5, 6);
    const [outX, outZ] = [room.x + sx * room.hw, room.z + sz * room.hd];
    const [inX, inZ] = [room.x + sx * inner, room.z + sz * 4];
    // The floor broke away in a ragged line, not along a ruler.
    const [bend, bite] = [b.rng.range(0.9, 1.8), b.rng.range(0.9, 1.8)];
    b.polygon([outX, outZ, inX, outZ, inX - sx * 0.6, inZ + sz * bite, inX + sx * bend, inZ, outX, inZ - sz * 0.6], room.zone, CellType.Pit);
    // Rock faces show only below the far edge of a hole.
    const far = sz < 0 ? outZ : inZ;
    b.cliff(Math.max(outX, inX), far, Math.min(outX, inX), far);
  }
}

interface Span { x0: number; z0: number; x1: number; z1: number; alongX: boolean }
/** Corridor between the two facing doors of a link, from wall line to wall line, ordered west-east or north-south. */
function spanOf({ a, b, dir }: Link): Span {
  const [low, high] = dir === 1 || dir === 2 ? [a, b] : [b, a];
  const alongX = dir % 2 === 1;
  const offset = a.doors.find((d) => d.dir === dir)!.offset;
  return alongX
    ? { x0: low.x + low.hw, x1: high.x - high.hw, z0: a.z + offset, z1: a.z + offset, alongX }
    : { x0: a.x + offset, x1: a.x + offset, z0: low.z + low.hd, z1: high.z - high.hd, alongX };
}

function corridorFloor(b: LevelBuilder, link: Link): void {
  const s = spanOf(link);
  const [low, high] = link.dir === 1 || link.dir === 2 ? [link.a, link.b] : [link.b, link.a];
  const h = CORRIDOR_HALF;
  if (s.alongX) {
    const mid = (s.x0 + s.x1) / 2;
    b.rect(s.x0, s.z0 - h, mid, s.z0 + h, low.zone);
    b.rect(mid, s.z0 - h, s.x1, s.z0 + h, high.zone);
  } else {
    const mid = (s.z0 + s.z1) / 2;
    b.rect(s.x0 - h, s.z0, s.x0 + h, mid, low.zone);
    b.rect(s.x0 - h, mid, s.x0 + h, s.z1, high.zone);
  }
  b.lane([s.x0, s.z0, s.x1, s.z1], 1.4);
}

function raiseCorridor(b: LevelBuilder, link: Link): void {
  const s = spanOf(link);
  const h = CORRIDOR_HALF;
  if (s.alongX) {
    b.wall(s.x0, s.z0 - h, s.x1, s.z0 - h, 'tall');
    b.wall(s.x1, s.z0 + h, s.x0, s.z0 + h, 'ledge');
  } else {
    // Its far half would stand between the camera and the room behind it: a bridge there, a passage in front.
    const mid = (s.z0 + s.z1) / 2;
    b.wall(s.x0 - h, mid, s.x0 - h, s.z0, 'ledge');
    b.wall(s.x0 + h, s.z0, s.x0 + h, mid, 'ledge');
    b.wall(s.x0 - h, s.z1, s.x0 - h, mid, 'tall');
    b.wall(s.x0 + h, mid, s.x0 + h, s.z1, 'tall');
    b.prop('wall_corner', s.x0 - h, mid);
    b.prop('wall_corner', s.x0 + h, mid);
  }
}

// ---- encounters -------------------------------------------------------------------------------------------------------

function populate(b: LevelBuilder, plan: Plan, rng: Rng, tier: number): void {
  const { rooms, main, links } = plan;
  const last = main.length - 1;
  const ids = new Map<Room, string[]>();

  rooms.forEach((room, index) => {
    const id = `room${index}`;
    const groups: string[] = [];
    ids.set(room, groups);
    const { x, z, role } = room;
    const head = headOf(room);
    if (role === 'start') {
      const away = main[1]!;
      b.heroSpawn(x, z + 3, Math.atan2(away.x - x, away.z - z));
      b.station('waypoint', x, z - 1.5);
      return;
    }
    const share = room.depth / last;
    const points = areaOf(room) * BUDGET.perArea * (1 + BUDGET.perTier * tier) * (BUDGET.first + (BUDGET.last - BUDGET.first) * share);
    if (role === 'final') {
      // Half of the seeds once had guards here instead of him. Their draws stay, so that every seed keeps its halls.
      if (!rng.chance(0.5)) rollGroup(rng, points, share, tier, true, false);
      b.station('exit', doorX(room, head, 0, 3), doorZ(room, head, 0, 3), INWARD[head]);
      b.boss(x, z, room.hw - 1, EnemyType.Wright);
      b.bareFloor(x, z, YARD.empty);
      return;
    }
    if (role === 'treasure') b.station('chest', doorX(room, head, 0, 1.9), doorZ(room, head, 0, 1.9), INWARD[head]);
    if (role === 'shrine') b.station('shrine', x, z);
    if (role === 'shrine' || (role === 'treasure' && rng.chance(0.5))) return;

    const long = Math.max(room.hw, room.hd) * 2 >= BUDGET.splitLength && room.kind === 'nave';
    const count = long ? 2 : 1;
    for (let i = 0; i < count; i++) {
      const shift = long ? (i === 0 ? -5 : 5) : 0;
      const strong = role === 'elite' && i === 0;
      const members = rollGroup(rng, points / count, share, tier, strong, role === 'guard');
      const groupId = i === 0 ? id : `${id}b`;
      const ambush = role === 'treasure' || (!strong && rng.chance(0.3));
      b.spawn(groupId, x + (room.hw > room.hd ? shift : 0), z + (room.hw > room.hd ? 0 : shift), ambush ? 'ambush' : 'ambient', members, {
        trigger: ambush ? 6 : 10, spread: Math.min(3.5, Math.min(room.hw, room.hd) - 2.5), room: 4.6,
      });
      groups.push(groupId);
    }
  });

  const elite = main.find((r) => r.role === 'elite')!;
  const seal = [...new Set([...ids.get(elite)!, ...ids.get(main[last - 1]!)!])];
  for (const { a, b: to, dir, gate, barred } of links) {
    const back = ((dir + 2) % 4) as Dir;
    const offset = to.doors.find((d) => d.dir === back)!.offset;
    const x = doorX(to, back, offset);
    const z = doorZ(to, back, offset);
    if (gate !== 'none') {
      const sealed = gate === 'seal';
      b.gate({ id: sealed ? 'seal' : 'vault', x, z, rotY: INWARD[back], needs: sealed ? seal : [...ids.get(a)!], ...(sealed && { sealsForBoss: true }) });
    }
    if (barred) for (const t of [-1, -0.3, 0.4, 1.02]) b.breakable(rng.pick([Urn, Crate, Barrel]), x + (dir % 2 ? 0 : t), z + (dir % 2 ? t : 0), true);
  }
}

const areaOf = (room: Room): number => (room.kind === 'rotunda' ? Math.PI * room.hw * room.hw : room.hw * room.hd * 4);

function rollGroup(rng: Rng, points: number, share: number, tier: number, elite: boolean, guard: boolean): SpawnMember[] {
  const members: SpawnMember[] = [];
  const add = (type: number, rank: number): void => {
    const same = members.find((m) => m.type === type && (m.tier ?? Tier.Normal) === rank);
    if (same) same.count++;
    else members.push(rank === Tier.Normal ? { type, count: 1 } : { type, count: 1, tier: rank });
  };
  let left = points;
  let count = 0;
  if (elite) {
    add(rng.pick([EnemyType.Oathbound, EnemyType.Oathbound, EnemyType.Votary, EnemyType.Hauler]), Tier.Elite);
    left -= 5;
    count++;
  }
  const mix = MIX[Math.min(2, Math.floor(share * 3))]!;
  const championChance = clamp((guard ? 0.45 : 0.06) + share * 0.12 + tier * 0.015, 0, 0.6);
  // At least three bodies, so that no room feels empty.
  while ((left > 0 || count < 3) && count < BUDGET.maxGroup) {
    const type = mix[rng.weighted(mix.map(([, weight]) => weight))]![0];
    const champion = type !== EnemyType.Hauler && rng.chance(championChance);
    if (BUDGET.cost[type]! > Math.max(left, 1.5) && type === EnemyType.Hauler) continue;
    add(type, champion ? Tier.Champion : Tier.Normal);
    left -= BUDGET.cost[type]! * (champion ? BUDGET.championCost : 1);
    count++;
  }
  return members;
}

// ---- dressing ---------------------------------------------------------------------------------------------------------

/** True when that stretch of a room side is plain wall. `at` is the distance from the middle of the side. */
function plainWall(room: Room, dir: Dir, at: number): boolean {
  const flat = room.kind === 'rotunda' ? room.hw * Math.tan(Math.PI / ROTUNDA_SIDES) : (dir % 2 ? room.hd : room.hw) - 0.6 - Math.max(...room.cuts);
  return Math.abs(at) <= flat && !room.doors.some((d) => d.dir === dir && Math.abs(d.offset - at) < 2.6);
}

function wallTorch(b: LevelBuilder, room: Room, dir: Dir, at: number): boolean {
  if (!plainWall(room, dir, at)) return false;
  b.torch(doorX(room, dir, at), doorZ(room, dir, at), INWARD[dir]);
  return true;
}

/** A place on the wall line of a room, with the direction into the room. */
interface RimSpot { x: number; z: number; nx: number; nz: number; yaw: number; cameraSide: boolean; plain: boolean }

/** Walks along the walls of a room in steps of about `step` metres. `plain` spots have at least 2 m of whole wall. */
function rimOf(room: Room, step: number): RimSpot[] {
  const pts = outlineOf(room);
  const n = pts.length / 2;
  const out: RimSpot[] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const [ax, az] = [pts[i * 2]!, pts[i * 2 + 1]!];
    const [ex, ez] = [pts[j * 2]! - ax, pts[j * 2 + 1]! - az];
    const len = Math.hypot(ex, ez);
    if (len < 1) continue;
    const [nx, nz] = [-ez / len, ex / len];
    const count = Math.max(1, Math.round(len / step));
    for (let k = 0; k < count; k++) {
      const t = ((k + 0.5) * len) / count;
      const [x, z] = [ax + (ex / len) * t, az + (ez / len) * t];
      const byDoor = room.doors.some((d) => Math.hypot(doorX(room, d.dir, d.offset) - x, doorZ(room, d.dir, d.offset) - z) < 2.6);
      out.push({ x, z, nx, nz, yaw: yawOf(nx, nz), cameraSide: nz < -CAMERA_SIDE, plain: !byDoor && Math.min(t, len - t) > 0.8 });
    }
  }
  return out;
}

/** Fire on both sides of a gate and on one side of the way on; it can be read from the other end of the room. */
function markWayOn(b: LevelBuilder, room: Room): void {
  for (const { dir, offset, kind, onward } of room.doors) {
    const flanks = [-2.6, 2.6].filter((side) => Math.abs(offset + side) < (dir % 2 ? room.hd : room.hw) - 1);
    let wanted = kind === 'gate' ? 2 : onward ? 1 : 0;
    for (const side of flanks) {
      const x = doorX(room, dir, offset + side, 1.3);
      const z = doorZ(room, dir, offset + side, 1.3);
      if (wanted === 0 || !b.tryProp('brazier', x, z)) continue;
      b.light('brazier', x, 1.6, z);
      wanted--;
    }
  }
}

/** Closes gaps in the ring of flames along the walls. */
function lightGaps(b: LevelBuilder, room: Room): void {
  const gap = FLAME_GAP[MOODS[room.zone]!];
  for (const { x, z, nx, nz, yaw, cameraSide, plain } of rimOf(room, 0.5)) {
    if (b.flameWithin(x + nx, z + nz, gap)) continue;
    if (plain && !cameraSide && room.zone !== 0 && b.isFree(x + nx * 0.9, z + nz * 0.9)) b.torch(x, z, yaw, true);
    else candleNook(b, x + nx * 1.4, z + nz * 1.4);
  }
}

/** What stands along the walls. */
const FURNITURE: Readonly<Record<Look | 'surface', Weighted<KitPieceId>>> = {
  nave: [['pew', 3], ['pew_broken', 3], ['rubble_m', 3], ['sarcophagus', 2], ['candelabra', 2], ['statue_headless', 1], ['pillar_drum', 1], ['book_stand', 1]],
  rotunda: [['sarcophagus', 3], ['pillar_slim', 2], ['statue_ringer', 2], ['rubble_m', 3], ['candelabra', 2], ['cage_hanging', 1]],
  ossuary: [['sarcophagus', 4], ['cage_hanging', 2], ['headstone_b', 2], ['rubble_m', 3], ['pillar_drum', 1]],
  flooded: [['rubble_m', 4], ['pillar_drum', 3], ['pillar_broken_b', 2], ['rock_b', 2], ['rubble_l', 1]],
  chapel: [['pew', 3], ['sarcophagus', 2], ['statue_ringer', 2], ['candelabra', 2], ['rubble_m', 3], ['book_stand', 1]],
  bonehall: [['bier_skulls', 3], ['skull_heap', 3], ['bone_pillar', 1], ['sarcophagus', 1], ['cage_hanging', 1], ['rubble_m', 2]],
  cistern: [['rubble_m', 3], ['water_basin', 2], ['pillar_drum', 2], ['rock_b', 2]],
  chandlery: [['mould_table', 3], ['candle_rack', 3], ['candelabra', 2], ['rubble_m', 2], ['weapon_rack', 1]],
  surface: [['headstone_a', 3], ['headstone_b', 3], ['cross_ring', 2], ['rock_b', 2], ['rock_a', 1], ['rubble_m', 3], ['stump', 1], ['pillar_drum', 1]],
};
/** Taller pieces on the camera side would stand in front of the fight. */
const LOW_PIECE = 1.7;

function furnish(b: LevelBuilder, room: Room): void {
  const { rng } = b;
  let gap = 0;
  for (const { x, z, nx, nz, yaw, cameraSide } of rimOf(room, 0.8)) {
    if ((gap -= 0.8) > 0) continue;
    const piece = pickWeighted(rng, FURNITURE[room.zone === 0 && rng.chance(0.6) ? 'surface' : room.look]);
    const [width, depth, height] = KIT[piece].size;
    if (cameraSide && height > LOW_PIECE) continue;
    const inset = depth / 2 + rng.range(0.55, 0.9);
    if (b.tryProp(piece, x + nx * inset, z + nz * inset, yaw + rng.range(-0.12, 0.12))) gap = width + rng.range(0.4, 1.8);
  }
}

/** Half the length of a side that is one straight wall. */
const wallHalf = (room: Room, dir: Dir): number => (dir % 2 ? room.hd : room.hw) - Math.max(room.cuts[dir], room.cuts[((dir + 1) % 4) as Dir]);

/** Stands a piece with its back to the wall of a side, where `at` metres from the middle there is wall enough for it. */
function backToWall(b: LevelBuilder, room: Room, piece: KitPieceId, dir: Dir, at: number): boolean {
  const [width, depth] = KIT[piece].size;
  if (Math.abs(at) + width / 2 > wallHalf(room, dir) - 0.3 || room.doors.some((d) => d.dir === dir && Math.abs(d.offset - at) < DOOR_SPAN / 2 + width / 2)) return false;
  const inset = WALL_FACE + depth / 2 + 0.06;
  return b.tryProp(piece, doorX(room, dir, at, inset), doorZ(room, dir, at, inset), INWARD[dir], 1, true);
}
/** Metres from the line of a wall to its face. */
const WALL_FACE = 0.4;

/** The corners of a room: north-west, north-east, south-west, south-east. `inset` metres in from both walls, and past the cut. */
function cornersOf(room: Room, inset: number): { x: number; z: number; north: boolean; side: -1 | 1 }[] {
  const [nw, ne, se, sw] = room.cuts;
  return ([[-1, true, nw], [1, true, ne], [-1, false, sw], [1, false, se]] as const).map(([side, north, cut]) => {
    const r = inset + cut / 2;
    return { x: room.x + side * (room.hw - r), z: room.z + (north ? -1 : 1) * (room.hd - r), north, side };
  });
}

function wallBanner(b: LevelBuilder, room: Room, at: number): void {
  if (plainWall(room, 0, at)) b.prop('banner_wall', room.x + at, room.z - room.hd + 0.4, 0, { y: 1.5 });
}

/** Light, landmarks and the pieces that make the archetype. */
function composeRoom(b: LevelBuilder, room: Room): void {
  const { rng } = b;
  const { x, z } = room;
  const mood = MOODS[room.zone]!;
  b.moonshaft(x + rng.range(-1.5, 1.5), z - rng.range(0.5, 2), mood, room.role === 'final' ? { intensity: 100, radius: 14 } : {});
  markWayOn(b, room);
  if (room.role === 'final') dressFinal(b, room);
  else DRESS[room.look](b, room);
  if (room.role === 'treasure') {
    const head = headOf(room);
    for (const side of [-2, 2]) candleNook(b, doorX(room, head, side, 1.5), doorZ(room, head, side, 1.5));
    b.breakableCluster(x - 3.6, z + 1.5, 4, 1.8, [Urn, Crate, Barrel]);
    b.breakableCluster(x + 3.6, z + 1.5, 4, 1.8, [Urn, Crate, Barrel]);
  }
}

/** Everything that may stand or lie wherever there is room left. */
function fillRoom(b: LevelBuilder, room: Room): void {
  const { rng } = b;
  const { x, z, hw, hd } = room;
  const mood = MOODS[room.zone]!;
  // Corners: pots in two of them, graves or fallen masonry in the others.
  const first = rng.int(0, 3);
  for (let k = 0; k < 4; k++) {
    const corner = (first + k) % 4;
    const cx = x + (corner % 2 ? 1 : -1) * (hw - 2.4);
    const cz = z + (corner < 2 ? -1 : 1) * (hd - 2.2);
    if (k < 2) b.breakableCluster(cx, cz, rng.int(2, 4), 1.5, [Urn, Urn, Crate, Barrel]);
    else if (room.zone === 0) graveRow(b, cx - 1, cz - 0.6, 2);
    else rubbleHeap(b, cx, cz, false);
  }
  if (room.zone === 0) {
    b.tryProp(rng.chance(0.5) ? 'tree_dead_a' : 'tree_dead_b', x + rng.pick([-1, 1]) * (hw - 1.6), z + rng.range(-0.5, 0.5) * hd, rng.range(-3, 3));
    b.scatter(x - hw, z - hd, x + hw, z + hd, { pieces: [['snow_drift_a', 3], ['snow_drift_b', 2], ['snow_drift_c', 3]], count: 6, hug: 1, scale: [0.7, 1.1] });
  }
  furnish(b, room);
  const area = areaOf(room);
  b.scatter(x - hw, z - hd, x + hw, z + hd, { pieces: DRESSING[mood].standing, count: Math.round(area / 50), hug: 1.8 });
  const strewn = room.role === 'final' ? area - Math.PI * YARD.empty ** 2 : area;
  b.scatter(x - hw, z - hd, x + hw, z + hd, { pieces: DRESSING[mood].litter, count: Math.round(strewn / 11) });
  if (room.role !== 'final') b.fillGaps(x - hw, z - hd, x + hw, z + hd, DRESSING[mood].litter);

  // Dark shapes at the bottom of the frame.
  if (!room.doors.some((d) => d.dir === 2)) {
    b.prop('cornice_broken', x + rng.range(-0.6, 0.2) * hw, z + hd + 1.5, rng.range(-0.2, 0.2), { y: -0.7 });
    b.prop('finial', x + rng.range(0.4, 0.8) * hw, z + hd + 1.2, 0, { y: -0.4 });
  }
}

const DRESS: Readonly<Record<Look, (b: LevelBuilder, room: Room) => void>> = {
  nave(b, room) {
    const { x, z, hw, hd } = room;
    const { rng } = b;
    if (hd > hw) {
      for (const dz of [-7.8, -2.6, 2.6, 7.8]) {
        for (const side of [-1, 1] as const) if (plainWall(room, side < 0 ? 3 : 1, dz)) pillarBay(b, x + side * (hw - 1.1), z + dz, side, rng.chance(0.25));
      }
      for (const dz of [-5.2, 5.2]) {
        wallTorch(b, room, 3, dz);
        wallTorch(b, room, 1, dz);
        for (const side of [-1, 1]) b.tryProp(rng.chance(0.7) ? 'pew' : 'pew_broken', x + side * (hw - 1.2), z + dz + rng.range(-0.4, 0.4), Math.PI / 2 + rng.range(-0.15, 0.15));
      }
      for (let dz = -hd + 2; dz < hd - 1; dz += 2) b.inlay('rug_runner', x, z + dz);
    } else {
      for (const dx of [-8.4, -2.8, 2.8, 8.4]) if (plainWall(room, 0, dx)) pillarBay(b, x + dx, z - hd + 1.1, dx < 0 ? -1 : 1, rng.chance(0.25));
      for (const dx of [-5.6, 5.6]) {
        wallTorch(b, room, 0, dx);
        b.tryProp(rng.chance(0.7) ? 'pew' : 'pew_broken', x + dx + rng.range(-0.4, 0.4), z + hd - 1.2, Math.PI + rng.range(-0.15, 0.15));
      }
      wallTorch(b, room, 1, 4);
      wallTorch(b, room, 3, -4);
      for (let dx = -hw + 2; dx < hw - 1; dx += 2) b.inlay('rug_runner', x + dx, z, Math.PI / 2);
    }
    b.inlay('floor_tomb', x + 2.6, z + 1.8);
    b.inlay('floor_tomb', x - 2.6, z - 2.2);
  },

  rotunda(b, room) {
    const { x, z, hw } = room;
    b.inlay('floor_medallion', x, z);
    // Every corner between the doors carries something tall; candles sit between them.
    for (const deg of [45, 135, 225, 315]) {
      const a = (deg * Math.PI) / 180;
      const north = Math.cos(a) > 0;
      const px = x + Math.sin(a) * (hw - 1.5);
      const pz = z - Math.cos(a) * (hw - 1.5);
      if (north) b.tryProp(deg === 45 ? 'statue_ringer' : 'statue_headless', px, pz, -a, 1, true);
      else if (b.tryProp('brazier', px, pz)) {
        b.light('brazier', px, 1.6, pz);
        // It may be a beacon: whoever lights it has to come close.
        b.clearing(px - Math.sin(a) * 1.3, pz + Math.cos(a) * 1.3, 0.8);
      }
    }
    for (const deg of [22, 338]) {
      const a = (deg * Math.PI) / 180;
      candleNook(b, x + Math.sin(a) * (hw - 1.3), z - Math.cos(a) * (hw - 1.3));
    }
    for (const deg of [75, 105, 255, 285]) {
      const a = (deg * Math.PI) / 180;
      b.tryProp('pillar_slim', x + Math.sin(a) * (hw - 1.1), z - Math.cos(a) * (hw - 1.1), -a, 1, true);
    }
  },

  ossuary(b, room) {
    const { x, z, hw, hd } = room;
    const { rng } = b;
    for (let dx = -hw + 4.2; dx <= hw - 4; dx += 2.7) if (plainWall(room, 0, dx)) b.tryProp(rng.chance(0.25) ? 'sarcophagus_open' : 'sarcophagus', x + dx, z - hd + 1.3, rng.range(-0.06, 0.06));
    for (const side of [-1, 1]) {
      b.tryProp('sarcophagus', x + side * (hw - 1.2), z - 3, Math.PI / 2);
      b.tryProp('cage_hanging', x + side * (hw - 1.6), z + hd - 3.4, 0);
      candleNook(b, x + side * (hw - 3.2), z + hd - 1.7);
    }
    wallTorch(b, room, 0, -2.8);
    wallTorch(b, room, 0, 2.8);
    wallTorch(b, room, 1, 1.5);
    wallTorch(b, room, 3, 1.5);
    b.inlay('floor_grate', x + 2, z + 2);
    for (const [dx, dz] of [[-3, 2.4], [-1.4, -2.6], [0.4, 3.4], [3.2, -2.2]] as const) b.inlay('floor_tomb', x + dx, z + dz);
    b.scatter(x - hw, z - hd, x + hw, z + hd, { pieces: [['bones_pile', 1]], count: 9, scale: [0.9, 1.5] });
  },

  flooded(b, room) {
    const { x, z, hw, hd } = room;
    b.inlay('floor_medallion', x, z);
    b.light('crystal', x - hw + 1.9, 0.9, z - hd + 3.5);
    b.light('crystal', x + hw - 2.4, 1.2, z + hd - 2.2);
    wallTorch(b, room, 0, -3.4);
    wallTorch(b, room, 0, 3.4);
    for (const side of [-1, 1]) {
      b.tryProp('pillar', x + side * 6.6, z, 0);
      candleNook(b, x + side * 4, z + hd - 1.6);
    }
    b.scatter(x - hw, z - hd, x + hw, z + hd, { pieces: [['roots', 3], ['rubble_m', 2], ['pillar_drum', 1], ['pillar_broken_b', 1]], count: 7, hug: 1.6 });
  },

  chapel(b, room) {
    const { x, z, hw, hd } = room;
    if (!room.doors.some((d) => d.dir === 0) && room.role !== 'treasure') {
      if (b.tryProp('altar', x, z - hd + 1.6)) b.candles(x, z - hd + 2.7, 3, true);
      b.tryProp('statue_ringer', x - 3.4, z - hd + 2.4, 0.5, 1, true);
      b.tryProp('statue_ringer', x + 3.4, z - hd + 2.4, -0.5, 1, true);
      wallBanner(b, room, -1.7);
      wallBanner(b, room, 1.7);
      if (room.role === 'fight') kneelingRing(b, x, z - hd + 4.4, 1.9, 6);
    }
    b.inlay('rug_round', x, z + (room.role === 'treasure' || room.role === 'start' ? 1 : 0.6));
    for (const side of [-1, 1]) {
      wallTorch(b, room, side < 0 ? 3 : 1, -1.5);
      b.tryProp('pew', x + side * (hw - 2), z + hd - 1.3, Math.PI);
      b.tryProp('pew_broken', x + side * (hw - 1.2), z + 3.6, Math.PI / 2);
    }
    candleNook(b, x - hw + 1.5, z + hd - 2.6);
  },

  // Walls of the dead between the torches, pillars of them where the corners are cut, and the last ones on their biers.
  bonehall(b, room) {
    const { x, z, hw, hd } = room;
    const { rng } = b;
    for (const c of cornersOf(room, 1.5)) if (c.north) b.tryProp('bone_pillar', c.x, c.z, 0, 1, true);
    for (const at of [0, -4.4, 4.4]) backToWall(b, room, 'bone_wall', 0, at);
    for (const at of [-2.2, 2.2]) wallTorch(b, room, 0, at);
    for (const dir of [1, 3] as const) {
      if (!backToWall(b, room, 'bone_wall', dir, -2.9)) backToWall(b, room, 'bone_wall', dir, 2.9);
      wallTorch(b, room, dir, 0.2);
      const at = [3.2, 2.6, -3.2].find((d) => backToWall(b, room, 'bier_skulls', dir, d));
      if (at !== undefined) b.light('candles', doorX(room, dir, at, 1.2), 1.7, doorZ(room, dir, at, 1.2));
    }
    for (const side of [-1, 1]) candleNook(b, x + side * (hw - 3.4), z + hd - 1.7);
    b.inlay('floor_grate', x + 2, z + 2);
    for (const [dx, dz] of [[-3, 2.4], [-1.4, -2.6], [0.4, 3.4], [3.2, -2.2]] as const) b.inlay('floor_tomb', x + dx, z + dz);
    b.scatter(x - hw, z - hd, x + hw, z + hd, { pieces: [['skull_heap', 3], ['bones_pile', 2]], count: 8, hug: 1.8, scale: [0.85, 1.15] });
    if (room.role !== 'treasure') b.tryProp('cage_hanging', x + rng.pick([-1, 1]) * (hw - 1.6), z + hd - 3.4);
  },

  // The flooded hall with its water still in it: the vault stands on pillars in the pools, and the wheel that drew from them.
  cistern(b, room) {
    const { x, z, hw, hd } = room;
    b.pool(x - hw, z - hd, x + hw, z + hd);
    for (const [dx, dz] of [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]] as const) b.inlay('floor_grate', x + dx, z + dz);
    let wheel = false;
    for (const { x: cx, z: cz, north, side } of cornersOf(room, 1.9)) {
      const dry = b.isFree(cx, cz);
      if (north && dry) b.tryProp('cistern_pillar', cx, cz);
      else if (north && !wheel) {
        wheel = true;
        b.prop('bell_wheel', cx - side * 0.5, cz, side * 0.35, { y: IN_WATER });
        b.prop('sluice', cx - side * 1.1, z - hd + 0.85, 0, { y: IN_WATER });
      } else if (north) b.prop('cistern_pillar', cx, cz, 0, { y: IN_WATER });
      else if (dry) b.tryProp('water_basin', cx, cz);
      else b.prop('pillar_broken_b', cx + side * 0.3, cz, side, { y: IN_WATER });
    }
    for (const side of [-1, 1]) {
      b.tryProp('cistern_pillar', x + side * 6.6, z);
      candleNook(b, x + side * 4, z + hd - 1.6);
    }
    b.light('crystal', x - hw + 1.9, 0.9, z - hd + 3.5);
    b.light('crystal', x + hw - 2.4, 1.2, z + hd - 2.2);
    wallTorch(b, room, 0, -2.3);
    wallTorch(b, room, 0, 2.3);
    if (!backToWall(b, room, 'water_basin', 0, 0)) backToWall(b, room, 'water_basin', b.rng.pick([1, 3] as const), 0);
    b.scatter(x - hw, z - hd, x + hw, z + hd, { pieces: [['roots', 3], ['rubble_m', 2], ['pillar_drum', 1]], count: 5, hug: 1.6 });
  },

  // The wax works: racks, moulds and vats along the walls, and the great candles that were poured for an office nobody held.
  chandlery(b, room) {
    const { x, z, hw, hd } = room;
    const { rng } = b;
    for (const c of cornersOf(room, 1.35)) {
      if (!c.north || !b.tryProp('candle_great', c.x, c.z, rng.range(-3, 3))) continue;
      b.light('candles', c.x, 2.7, c.z, { intensity: 9, radius: 6 });
      b.candles(c.x - c.side * 0.9, c.z + 0.9, 2);
    }
    // Two that run into each other would fight for the same height.
    const spills: number[] = [];
    const spill = (sx: number, sz: number): void => {
      for (let k = 0; k < spills.length; k += 2) if (Math.hypot(spills[k]! - sx, spills[k + 1]! - sz) < SPILL_APART) return;
      if ([[0, 0], [SPILL, 0], [-SPILL, 0], [0, SPILL], [0, -SPILL]].some(([dx, dz]) => !b.isFree(sx + dx!, sz + dz!))) return;
      spills.push(sx, sz);
      b.inlay('wax_spill', sx, sz, rng.range(-3, 3));
    };
    const work = [...WAX_WORK];
    let vats = 0;
    for (const dir of [0, 3, 1] as const) {
      const half = wallHalf(room, dir);
      for (let at = -half + 1.7; at <= half - 1.7; at += 2.85) {
        const next = work.findIndex((piece) => (piece !== 'wax_vat' || vats < 2) && backToWall(b, room, piece, dir, at));
        if (next < 0) continue;
        const piece = work.splice(next, 1)[0]!;
        work.push(piece);
        const front = (d: number): readonly [number, number] => [doorX(room, dir, at, d), doorZ(room, dir, at, d)];
        if (piece === 'wax_vat') {
          vats++;
          const [fx, fz] = front(2.3);
          b.light('torch', fx, 0.7, fz);
          spill(fx, fz);
        } else if (piece === 'mould_table') b.light('candles', front(1.1)[0], 1.5, front(1.1)[1]);
        else wallTorch(b, room, dir, at + 1.45);
      }
    }
    for (const side of [-1, 1]) {
      b.breakableCluster(x + side * (hw - 1.7), z + hd - 1.8, 3, 1.3, [Crate, Barrel, Barrel]);
      candleNook(b, x + side * (hw - 3.6), z + hd - 1.5);
    }
    for (let k = 0; k < 4; k++) spill(x + rng.range(-0.75, 0.75) * hw, z + rng.range(-0.7, 0.7) * hd);
    b.scatter(x - hw, z - hd, x + hw, z + hd, { pieces: [['candles_a', 2], ['candles_b', 1]], count: 5, hug: 2, scale: [0.7, 1] });
  },
};
/** Half a pool of wax, and metres between two of them. */
const SPILL = 1.4;
const SPILL_APART = 2.9;
/** What stands in the pools of a cistern has its foot this far under the floor. */
const IN_WATER = -0.55;
/** Along the walls of the wax works, in this order; what does not fit somewhere waits for the next place. */
const WAX_WORK: readonly KitPieceId[] = ['wax_vat', 'candle_rack', 'mould_table', 'candle_rack'];

/** Wystan's yard: degrees clockwise from the far side of the room, metres from its middle. */
const YARD = {
  /** Nothing stands or lies this close to the middle. */
  empty: 9,
  /** Off the fighting floor, and beside his work instead of in front of it. */
  fireAt: 11,
  fires: [110, 150, 210, 250],
  /**
   * His work and its places, the best first: between the pillars of the far side. The door and the way out take up to three
   * of those, and the last two make up for it: on the camera side, but no piece there is as tall as a man.
   */
  workAt: 10.4,
  work: ['sarcophagus_open', 'sarcophagus_open', 'weapon_rack', 'table', 'sarcophagus', 'sarcophagus_open'],
  places: [330, 30, 300, 60, 270, 90, 235, 125],
} as const satisfies Record<string, number | readonly number[] | readonly KitPieceId[]>;

function dressFinal(b: LevelBuilder, room: Room): void {
  const { x, z, hw } = room;
  b.inlay('floor_medallion', x, z);
  /** Turned to the middle of the room. */
  const place = (piece: KitPieceId, deg: number, r: number, engaged = false): boolean => {
    const a = (deg * Math.PI) / 180;
    return b.tryProp(piece, x + Math.sin(a) * r, z - Math.cos(a) * r, -a, 1, engaged);
  };
  for (let i = 0; i < ROTUNDA_SIDES; i++) {
    const deg = ((i + 0.5) * 360) / ROTUNDA_SIDES;
    // Tall pieces only where they do not stand between the fight and the camera.
    if (Math.cos((deg * Math.PI) / 180) > -0.2) place(i % 3 === 1 ? 'statue_ringer' : 'pillar', deg, hw - 1.3, true);
  }
  for (const deg of YARD.fires) {
    const a = (deg * Math.PI) / 180;
    if (place('brazier', deg, YARD.fireAt)) b.light('brazier', x + Math.sin(a) * YARD.fireAt, 1.6, z - Math.cos(a) * YARD.fireAt);
  }
  const left: KitPieceId[] = [...YARD.work];
  for (const deg of YARD.places) {
    const next = left.findIndex((piece) => place(piece, deg, YARD.workAt));
    if (next < 0) continue;
    const candles = left.length % 2 ? 'candles_b' : 'candles_a';
    left.splice(next, 1);
    // On the edge of the open floor, to one side of the piece.
    place(candles, deg + 7, YARD.workAt - 0.9);
  }
  for (const deg of [75, 285]) b.light('crystal', x + Math.sin((deg * Math.PI) / 180) * (hw - 1), 1.6, z - Math.cos((deg * Math.PI) / 180) * (hw - 1));
}

function dressCorridor(b: LevelBuilder, link: Link): void {
  const s = spanOf(link);
  const length = s.alongX ? s.x1 - s.x0 : s.z1 - s.z0;
  // North-south only the near half has a wall to hang them on.
  const from = s.alongX ? 0 : length / 2;
  const lamps = Math.max(1, Math.round((length - from) / 7));
  for (let i = 0; i < lamps; i++) {
    const t = from + ((i + 0.5) / lamps) * (length - from);
    if (s.alongX) b.torch(s.x0 + t, s.z0 - CORRIDOR_HALF, 0);
    else b.torch(s.x0 - CORRIDOR_HALF, s.z0 + t, Math.PI / 2);
  }
  const mood = MOODS[link.a.zone]!;
  const h = CORRIDOR_HALF;
  b.scatter(s.alongX ? s.x0 : s.x0 - h, s.alongX ? s.z0 - h : s.z0, s.alongX ? s.x1 : s.x0 + h, s.alongX ? s.z0 + h : s.z1, { pieces: DRESSING[mood].litter, count: Math.round(length / 1.6) });
}
