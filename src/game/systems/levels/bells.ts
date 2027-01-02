import { KIT, type KitPiece } from '@/contracts/kit';
import { CellType, type BellDef, type LevelDef } from '@/contracts/level';
import { CELL } from '../../core/constants';
import { clamp, yawOf } from '../../core/math';
import { Rng } from '../../core/rng';
import { LEG, LEGGED } from '../../sim/nav';
import { NAV } from '../../sim/tuning';
import type { Plan, Room } from '../dungeon-gen';
import { BREAKABLE_PIECE, STATION_PIECE } from './builder';

/**
 * Places the standing bells of a dungeon (docs/standing-bells.md, section 3): one on the way that every run has to walk,
 * and mostly a second one off it. Works on the finished level and with dice of its own, so that every seed keeps its
 * halls. Each bell brings the places its dead climb out of: a bell blocks the sight that a search around it would need.
 */
const SPOT = {
  /** Metres between two points that are tried, and from the walls of the room to the first. */
  step: 0.5,
  inset: 2,
  /** Free ground to the way between door and middle, to a station, to the rim of what lies about. */
  lane: 2.3,
  station: 4.5,
  litter: 0.8,
  /** Worth of a place for the pack, of a metre of clearance up to `roomy`, of a metre from the middle, of one towards the camera. */
  place: 0.4,
  roomy: 3,
  off: 0.3,
  south: 0.5,
} as const;
/** What a spot must have: free radius, places for a pack to climb out, and whatever else its piece asks for. */
interface Needs { clear: number; places: number; also?: (x: number, z: number) => boolean }
/** The second for the first rank of the pack. */
const NEEDS: Needs = { clear: 1.7, places: 8 };
/** Metres it may stand on the camera side of the middle. The next one counts while no room on the way has a spot. */
const SOUTH = [1, 4, 8] as const;
/** Metres to the middle of a spawn group. The second counts where no room has a spot with the first: no undervault is without a bell. */
const GROUP = [5, 4.25] as const;
/** The pack climbs out between these distances, clear of walls, of solids and of each other. `way`: free ground on both sides of the line to the bell, tried every `step` metres. */
const PACK = { tries: 40, most: 16, from: 3.2, to: 5.8, wall: 0.6, clear: 0.6, apart: 0.9, way: 0.5, step: 0.4 } as const;
/** Two bells keep this far apart. */
const APART = 24;
/** A detour of a metre is rounding, not a way off. */
const DETOUR = 1;
/** The front stays turned to the camera, radians: it shows the rule and the swing. */
const TURN = 0.6;
/** Clearance is not measured beyond this, metres. */
const LOOK = 6;
const RULES = 4;

const GOLDEN_ANGLE = 2.399963;
const GOLDEN_SHARE = 0.618034;
const PIECES: Readonly<Record<string, KitPiece>> = KIT;
/** Parts of the hall itself: they lie flat, hang, or stand in cells that are no floor. */
const FIXTURE = /^(floor_|rug_|arena_|cliff_|wall_|arch_|gate_|torch_wall|banner_wall)/;

export interface Solid { x: number; z: number; hx: number; hz: number; r: number; yaw: number }
interface Spot { x: number; z: number; places: number[] }
interface Hall {
  room: Room;
  /** No run has to come by. */
  off: boolean;
  spot: Spot;
}

export function placeBells(level: LevelDef, plan: Plan, seed: number): BellDef[] {
  const rng = new Rng(Math.imul(seed, 0x6b43a9b5) ^ 0x2f1b);
  let halls = hallsWithRoom(level, plan, GROUP[0]);
  if (halls.length === 0) halls = hallsWithRoom(level, plan, GROUP[1]);
  const onWay = halls.filter((h) => !h.off);
  const quiet = onWay.filter((h) => h.room.role !== 'elite');
  const choice = quiet.length ? quiet : onWay.length ? onWay : halls;
  if (choice.length === 0) return [];
  const first = rng.pick(choice);
  const far = halls.filter((h) => h.off && h !== first && Math.hypot(h.spot.x - first.spot.x, h.spot.z - first.spot.z) >= APART);
  const rule = rng.int(0, RULES - 1);
  const bells = [bellIn(first, rule)];
  if (far.length) bells.push(bellIn(rng.pick(far), (rule + rng.int(1, RULES - 1)) % RULES));
  return bells;
}

function bellIn({ room, spot: { x, z, places } }: Hall, rule: number): BellDef {
  return { x, z, rotY: facing(room, x, z), rule, places };
}

/** Turned to the middle of the room, as far as its front still shows. */
export const facing = (room: Room, x: number, z: number): number => clamp(yawOf(room.x - x, room.z - z), -TURN, TURN);

function hallsWithRoom(level: LevelDef, plan: Plan, group: number): Hall[] {
  const solids = solidsOf(level);
  const rooms = plan.rooms.filter((r) => r.role !== 'start' && r.role !== 'final' && r.role !== 'shrine');
  const off = offTheWay(plan);
  let halls: Hall[] = [];
  for (const south of SOUTH) {
    const found = rooms.flatMap((room) => {
      const spot = bestSpot(level, room, solids, south, group);
      return spot ? [{ room, off: off(room), spot }] : [];
    });
    if (found.length) halls = found;
    if (halls.some((h) => !h.off)) break;
  }
  return halls;
}

// ---- the way through the dungeon --------------------------------------------------------------------------------------

/** Tells which rooms lie on none of the shortest ways from the start over the elite and the guards to the yard. */
function offTheWay({ main, links }: Plan): (room: Room) => boolean {
  const stops = main.filter((r) => r.role === 'start' || r.role === 'elite' || r.role === 'guard' || r.role === 'final');
  const from = stops.map((stop) => walksFrom(stop, links));
  return (room) => stops.slice(1).every((next, i) => from[i]!.get(room)! + from[i + 1]!.get(room)! - from[i]!.get(next)! > DETOUR);
}

/** Metres to walk from a room to every other one. Corridors run square between the middles. */
function walksFrom(start: Room, links: Plan['links']): Map<Room, number> {
  const walks = new Map([[start, 0]]);
  // A room is entered anew whenever a shorter way to it turns up.
  for (const queue = [start]; queue.length;) {
    const room = queue.shift()!;
    for (const { a, b } of links) {
      if (a !== room && b !== room) continue;
      const next = a === room ? b : a;
      const walk = walks.get(room)! + Math.abs(a.x - b.x) + Math.abs(a.z - b.z);
      if (walk >= (walks.get(next) ?? Infinity)) continue;
      walks.set(next, walk);
      queue.push(next);
    }
  }
  return walks;
}

// ---- free ground ------------------------------------------------------------------------------------------------------

export function solidsOf(level: LevelDef): Solid[] {
  const out: Solid[] = [];
  const add = (piece: string, x: number, z: number, yaw = 0, scale = 1): void => {
    if (LEGGED.has(piece)) for (const off of [-LEG.x, LEG.x]) out.push({ x: x + Math.cos(yaw) * off * scale, z: z - Math.sin(yaw) * off * scale, yaw, r: 0, hx: LEG.hx * scale, hz: LEG.hz * scale });
    const { solid } = PIECES[piece]!;
    if (solid === 0) return;
    const round = 'r' in solid;
    out.push({ x, z, yaw, r: round ? solid.r * scale : 0, hx: round ? 0 : solid.hx * scale, hz: round ? 0 : solid.hz * scale });
  };
  for (const p of level.props) add(p.piece, p.x, p.z, p.rotY, p.scale);
  for (const s of level.stations) add(STATION_PIECE[s.kind], s.x, s.z, s.rotY);
  for (const b of level.breakables) add(BREAKABLE_PIECE[b.kind]!, b.x, b.z, b.rotY);
  for (const g of level.gates) out.push({ x: g.x, z: g.z, yaw: g.rotY, r: 0, hx: g.width / 2, hz: NAV.gateThickness / 2 });
  return out;
}

export const within = (room: Room, x: number, z: number, more: number): boolean => Math.abs(x - room.x) <= room.hw + more && Math.abs(z - room.z) <= room.hd + more;

/**
 * The best point of a room, at most `south` metres on the camera side of its middle, `group` metres from a spawn group and
 * `station` from a station, or null.
 */
export function bestSpot(level: LevelDef, room: Room, all: readonly Solid[], south: number, group: number, needs: Needs = NEEDS, station: number = SPOT.station): Spot | null {
  const solids = all.filter((s) => within(room, s.x, s.z, LOOK / 2));
  const keepOff = discsToAvoid(level, room, group, station);
  let best: Spot | null = null;
  let bestWorth = -Infinity;
  for (let dz = SPOT.inset - room.hd; dz <= Math.min(room.hd - SPOT.inset, south); dz += SPOT.step) {
    for (let dx = SPOT.inset - room.hw; dx <= room.hw - SPOT.inset; dx += SPOT.step) {
      const x = room.x + dx;
      const z = room.z + dz;
      if (keepOff.some((d) => Math.hypot(d.x - x, d.z - z) < d.r) || toLanes(room, x, z) < SPOT.lane) continue;
      const clear = clearance(level, solids, x, z);
      if (clear < needs.clear) continue;
      const places = needs.places > 0 ? placesAround(level, solids, room, x, z) : [];
      if (places.length / 2 < needs.places) continue;
      const worth = SPOT.place * (places.length / 2) + Math.min(clear, SPOT.roomy) - SPOT.off * Math.hypot(dx, dz) - SPOT.south * Math.max(0, dz);
      if (worth <= bestWorth || (needs.also && !needs.also(x, z))) continue;
      bestWorth = worth;
      best = { x, z, places };
    }
  }
  return best;
}

/** Spawn groups and stations keep their elbow room, and nothing that lies about sticks out from under the frame. */
function discsToAvoid(level: LevelDef, room: Room, group: number, station: number): { x: number; z: number; r: number }[] {
  return [
    ...level.spawns.filter((s) => within(room, s.x, s.z, 0)).map(({ x, z }) => ({ x, z, r: group })),
    ...level.stations.filter((s) => within(room, s.x, s.z, station)).map(({ x, z }) => ({ x, z, r: station })),
    ...looseIn(level, room).map(({ piece, x, z, scale = 1 }) => ({ x, z, r: LITTER_CORE * Math.max(PIECES[piece]!.size[0], PIECES[piece]!.size[1]) * scale + SPOT.litter })),
  ];
}
/** What lies about in a room. */
export const looseIn = (level: LevelDef, room: Room): LevelDef['props'] => level.props.filter((p) => within(room, p.x, p.z, 0) && PIECES[p.piece]!.solid === 0 && !FIXTURE.test(p.piece));
/** Half of a loose piece without its ragged ends, as a share of its size. */
export const LITTER_CORE = 0.4;

function placesAround(level: LevelDef, solids: readonly Solid[], room: Room, x: number, z: number): number[] {
  const out: number[] = [];
  for (let k = 0; k < PACK.tries && out.length < PACK.most * 2; k++) {
    const d = PACK.from + (PACK.to - PACK.from) * ((k * GOLDEN_SHARE) % 1);
    const px = x + Math.sin(k * GOLDEN_ANGLE) * d;
    const pz = z + Math.cos(k * GOLDEN_ANGLE) * d;
    if (!within(room, px, pz, -PACK.wall) || !isApart(out, px, pz) || clearance(level, solids, px, pz) < PACK.clear || !leadsTo(level, solids, x, z, px, pz)) continue;
    out.push(px, pz);
  }
  return out;
}

/** True when a body walks from a place straight to the bell. Else it could be caught in a nook behind a row of pots. */
function leadsTo(level: LevelDef, solids: readonly Solid[], x: number, z: number, px: number, pz: number): boolean {
  const d = Math.hypot(px - x, pz - z);
  for (let left = d - PACK.step; left > NEEDS.clear; left -= PACK.step) if (clearance(level, solids, x + ((px - x) * left) / d, z + ((pz - z) * left) / d) < PACK.way) return false;
  return true;
}

function isApart(places: readonly number[], x: number, z: number): boolean {
  for (let k = 0; k < places.length; k += 2) if (Math.hypot(places[k]! - x, places[k + 1]! - z) <= PACK.apart) return false;
  return true;
}

/** Distance to the closest solid or the edge of the floor, up to `look`. */
export function clearance(level: LevelDef, solids: readonly Solid[], x: number, z: number, look: number = LOOK): number {
  let best = look;
  for (const s of solids) best = Math.min(best, toSolid(s, x, z));
  const cx = Math.floor((x - level.originX) / CELL);
  const cz = Math.floor((z - level.originZ) / CELL);
  const reach = Math.ceil(best / CELL);
  for (let j = Math.max(0, cz - reach); j <= Math.min(level.h - 1, cz + reach); j++) {
    for (let i = Math.max(0, cx - reach); i <= Math.min(level.w - 1, cx + reach); i++) {
      if (level.cells[j * level.w + i] === CellType.Floor) continue;
      const left = level.originX + i * CELL;
      const top = level.originZ + j * CELL;
      best = Math.min(best, Math.hypot(Math.max(left - x, 0, x - left - CELL), Math.max(top - z, 0, z - top - CELL)));
    }
  }
  return best;
}

export function toSolid(s: Solid, x: number, z: number): number {
  const dx = x - s.x;
  const dz = z - s.z;
  if (s.r > 0) return Math.hypot(dx, dz) - s.r;
  const side = Math.abs(dx * Math.cos(s.yaw) - dz * Math.sin(s.yaw)) - s.hx;
  const along = Math.abs(dx * Math.sin(s.yaw) + dz * Math.cos(s.yaw)) - s.hz;
  return Math.hypot(Math.max(0, side), Math.max(0, along));
}

/** Distance to the lanes of a room: from each door square to the wall, then to the middle. */
export function toLanes(room: Room, x: number, z: number): number {
  let best = Infinity;
  for (const { dir, offset } of room.doors) {
    const out = dir === 1 || dir === 2 ? 1 : -1;
    const alongX = dir % 2 === 1;
    const doorX = room.x + (alongX ? out * room.hw : offset);
    const doorZ = room.z + (alongX ? offset : out * room.hd);
    const bendX = alongX ? room.x : doorX;
    const bendZ = alongX ? doorZ : room.z;
    best = Math.min(best, toSegment(x, z, doorX, doorZ, bendX, bendZ), toSegment(x, z, bendX, bendZ, room.x, room.z));
  }
  return best;
}

function toSegment(x: number, z: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const long = dx * dx + dz * dz;
  const t = long > 0 ? clamp(((x - ax) * dx + (z - az) * dz) / long, 0, 1) : 0;
  return Math.hypot(x - ax - dx * t, z - az - dz * t);
}
