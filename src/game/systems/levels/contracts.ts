import { KIT } from '@/contracts/kit';
import type { BellDef, ContractDef, LevelDef } from '@/contracts/level';
import { CELL } from '../../core/constants';
import { Affix, ContractKind } from '../../core/ids';
import { Rng } from '../../core/rng';
import { AFFIX_BITS } from '../../sim/affixes';
import { headcount } from '../../sim/director';
import { CONTRACT, HERO } from '../../sim/tuning';
import type { Plan, Room } from '../dungeon-gen';
import { bestSpot, clearance, facing, looseIn, solidsOf, toSolid, within, type Solid } from './bells';

/**
 * Places the contract of a dungeon (docs/contracts.md, section 3). Like the bells it only reads the finished level and
 * throws dice of its own, so that every seed keeps its halls.
 */

/** The coffin and the three on the rope stand in a quiet hall: `clear` metres free around the middle, `south` at most on the camera side of it. */
const QUIET = { clear: 1.7, south: 8, group: 4.25 } as const;
/** Metres to a station: the lid is opened with the key that also prays at a shrine. */
const STATION = { lid: 4.5, rope: 3.6 } as const;

/** The coffin keeps this far from a nook, metres. */
const NOOK = 1.3;
/** Free metres around the middle of a cell that is a way: between two such neighbours he fits through as well. */
const WAY = HERO.radius + 0.1;

/**
 * So often an undervault with a hall for it asks for An Open Grave. Drawn after everything else, and with dice of its own, so
 * that it changes nothing in the seeds it leaves alone. (The rooms that came with it did: docs/contracts.md.)
 */
const GRAVE_SHARE = 0.3;
/** Where the Hauler sleeps: free radius, metres from the grave at least, from a station, and free ground on both sides of the line between. */
const SLEEPS = { clear: 1.4, from: 6.5, station: 3, way: 1.1, step: 0.5, inset: 1.5 } as const;

interface Place { x: number; z: number; rotY: number; bell: number; from?: { x: number; z: number } }

/** The contract of this seed. `force`: that ContractKind or none if it does not fit, -1 = none. */
export function placeContract(level: LevelDef, plan: Plan, seed: number, tier: number, force?: number): ContractDef | undefined {
  if (force === -1) return undefined;
  const rng = new Rng(Math.imul(seed, 0x51d7348d) ^ 0x7e2b);
  const quiet = quietHalls(level, plan);
  // In the order of ContractKind.
  const places = [tollPlaces(level, plan, tier), spotsIn(level, quiet, STATION.lid, 'sarcophagus'), spotsIn(level, quiet, STATION.rope), gravesIn(level, quiet)];
  const fit = [...places.keys()].filter((kind) => kind !== ContractKind.Grave && places[kind]!.length > 0);
  const dug = new Rng(Math.imul(seed, 0x1b873593) ^ 0x9d2c).chance(GRAVE_SHARE) && places[ContractKind.Grave]!.length > 0;
  if (fit.length === 0 && !dug && force === undefined) return undefined;
  const drawn = fit.length > 0 ? rng.pick(fit) : ContractKind.Grave;
  const kind = force ?? (dug ? ContractKind.Grave : drawn);
  const choice = places[kind]!;
  if (choice.length === 0) return undefined;
  const place = rng.pick(choice);
  return {
    kind, ...place, seed: Math.fround(rng.next()), gifts: threeGifts(rng, kind),
    every: kind === ContractKind.Lid ? Math.max(1, Math.floor((level.spawns.length - 1) / CONTRACT.lid.nails)) : 0,
  };
}

/** The bell with the most dead in its hall, if they are enough beside its own. */
function tollPlaces(level: LevelDef, plan: Plan, tier: number): Place[] {
  let best: BellDef | null = null;
  let most = CONTRACT.toll.beside[Math.min(tier, CONTRACT.toll.beside.length - 1)]! - 1;
  for (const bell of level.bells ?? []) {
    const bodies = bodiesAround(level, plan, bell);
    if (bodies <= most) continue;
    most = bodies;
    best = bell;
  }
  return best ? [{ x: best.x, z: best.z, rotY: best.rotY, bell: level.bells!.indexOf(best) }] : [];
}

function bodiesAround(level: LevelDef, plan: Plan, { x, z }: BellDef): number {
  const hall = plan.rooms.find((r) => within(r, x, z, 0))!;
  let bodies = 0;
  for (const group of level.spawns) if (within(hall, group.x, group.z, 0)) for (const m of group.members) bodies += headcount('dungeon', group, m);
  return bodies;
}

/** Off the way, open from the start, without a pack or a bell. */
function quietHalls(level: LevelDef, plan: Plan): Room[] {
  const taken = [...level.spawns, ...(level.bells ?? [])];
  return plan.rooms.filter((r) => (r.role === 'shrine' || r.role === 'treasure')
    && !plan.links.some((l) => l.gate === 'vault' && l.b === r) && !taken.some((p) => within(r, p.x, p.z, 0)));
}

/** A grave with a place at the far end of its hall for the one who is to be led to it. */
function gravesIn(level: LevelDef, halls: readonly Room[]): Place[] {
  const solids = solidsOf(level);
  return halls.flatMap((room) => spotsIn(level, [room], STATION.lid, 'sarcophagus_open').flatMap((grave) => {
    const from = farEnd(level, solids, room, grave);
    return from ? [{ ...grave, from }] : [];
  }));
}

/** The free place of a hall farthest from the grave from where a body of his width walks to it in a straight line, or null. */
function farEnd(level: LevelDef, solids: readonly Solid[], room: Room, grave: Place): { x: number; z: number } | null {
  const { clear, from, station, way, step, inset } = SLEEPS;
  let best: { x: number; z: number } | null = null;
  let most: number = from;
  for (let z = room.z - room.hd + inset; z <= room.z + room.hd - inset; z += step) {
    for (let x = room.x - room.hw + inset; x <= room.x + room.hw - inset; x += step) {
      const d = Math.hypot(x - grave.x, z - grave.z);
      if (d <= most || level.stations.some((s) => Math.hypot(s.x - x, s.z - z) < station) || clearance(level, solids, x, z) < clear) continue;
      let open = true;
      for (let at = d - step; open && at > QUIET.clear; at -= step) open = clearance(level, solids, grave.x + ((x - grave.x) * at) / d, grave.z + ((z - grave.z) * at) / d) >= way;
      if (!open) continue;
      most = d;
      best = { x, z };
    }
  }
  return best;
}

function spotsIn(level: LevelDef, halls: readonly Room[], station: number, coffin?: Coffin): Place[] {
  const solids = solidsOf(level);
  return halls.flatMap((room) => {
    const also = coffin ? both(locksNothingUp(level, solids, room, coffin), hidesNothing(level, room, coffin)) : undefined;
    const spot = bestSpot(level, room, solids, QUIET.south, QUIET.group, { clear: QUIET.clear, places: 0, also }, station);
    return spot ? [{ x: spot.x, z: spot.z, rotY: facing(room, spot.x, spot.z), bell: -1 }] : [];
  });
}

type Coffin = 'sarcophagus' | 'sarcophagus_open';
type Fits = (x: number, z: number) => boolean;
const both = (one: Fits, other: Fits): Fits => (x, z) => one(x, z) && other(x, z);

/** Tells where a coffin stands on nothing that lies about: bestSpot keeps its middle clear of that, not its ends. */
function hidesNothing(level: LevelDef, room: Room, piece: Coffin): Fits {
  const loose = looseIn(level, room);
  const [long, deep] = KIT[piece].size;
  return (x, z) => {
    const coffin = { x, z, yaw: facing(room, x, z), r: 0, hx: long / 2, hz: deep / 2 };
    return loose.every((p) => toSolid(coffin, p.x, p.z) > 0);
  };
}

/**
 * Tells where a coffin leaves the ground of a hall in one piece: with a wall or a pillar beside it, it could shut off a corner.
 * Asked cell by cell, as findPath does it: through a gap between two cells he gets by hand, but no click leads him.
 */
function locksNothingUp(level: LevelDef, all: readonly Solid[], room: Room, piece: Coffin): Fits {
  const cols = Math.round((room.hw * 2) / CELL);
  const rows = Math.round((room.hd * 2) / CELL);
  const xOf = (c: number): number => room.x - room.hw + ((c % cols) + 0.5) * CELL;
  const zOf = (c: number): number => room.z - room.hd + (Math.floor(c / cols) + 0.5) * CELL;
  const solids = all.filter((s) => within(room, s.x, s.z, 3));
  const air = Float64Array.from({ length: cols * rows }, (_, c) => clearance(level, solids, xOf(c), zOf(c), WAY));
  const nooks = shutOff(air, cols);
  const solid = KIT[piece].solid;
  const [hx, hz] = solid !== 0 && 'hx' in solid ? [solid.hx, solid.hz] : [0, 0];
  return (x, z) => {
    const coffin = { x, z, yaw: facing(room, x, z), r: 0, hx, hz };
    const from = (c: number): number => toSolid(coffin, xOf(c), zOf(c));
    // What is a nook without it may still be entered at a slant.
    if (nooks.some((c) => from(c) < NOOK)) return false;
    return shutOff(air.map((clear, c) => Math.min(clear, from(c))), cols).length <= nooks.length;
  };
}

/** Where the hero can stand, but not beside the way through the hall. `air`: free metres around each point of a grid `cols` wide. */
function shutOff(air: Float64Array, cols: number): number[] {
  const points = [...air.keys()];
  const beside = new Set<number>();
  for (const c of largestPiece(new Set(points.filter((p) => air[p]! >= WAY)), cols)) {
    for (const row of [c - cols, c, c + cols]) beside.add(row - 1).add(row).add(row + 1);
  }
  return points.filter((c) => air[c]! >= HERO.radius && !beside.has(c));
}

/** The largest part of `cells`, numbers of a grid `cols` wide, that hangs together. */
function largestPiece(cells: ReadonlySet<number>, cols: number): Set<number> {
  let largest = new Set<number>();
  const seen = new Set<number>();
  for (const first of cells) {
    if (seen.has(first)) continue;
    const piece = new Set([first]);
    for (const c of piece) {
      for (const next of [c % cols > 0 ? c - 1 : -1, c % cols < cols - 1 ? c + 1 : -1, c - cols, c + cols]) if (cells.has(next)) piece.add(next);
    }
    for (const c of piece) seen.add(c);
    if (piece.size > largest.size) largest = piece;
  }
  return largest;
}

/** Gifts that take the ground away from whoever fights hand to hand. With two of them on the rope he has nowhere left to stand. */
const GROUND = Affix.Frozen | Affix.Explosive | Affix.Plagued | Affix.Stormcaller | Affix.Waller;

/** Three different ones, on the rope one of the ground and two others in any order. */
function threeGifts(rng: Rng, kind: number): number[] {
  const draw = (left: number[], n: number): number[] => Array.from({ length: n }, () => left.splice(rng.int(0, left.length - 1), 1)[0]!);
  if (kind !== ContractKind.Rope) return draw([...AFFIX_BITS], 3);
  const gifts = [...draw(AFFIX_BITS.filter((bit) => bit & GROUND), 1), ...draw(AFFIX_BITS.filter((bit) => !(bit & GROUND)), 2)];
  gifts.push(...gifts.splice(0, rng.int(0, 2)));
  return gifts;
}
