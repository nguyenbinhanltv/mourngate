import { KIT, type KitPiece } from '@/contracts/kit';
import type { LevelDef, PropPlacement } from '@/contracts/level';
import type { Plan, Room } from '../dungeon-gen';
import { clearance, facing, LITTER_CORE, looseIn, solidsOf, toLanes, toSolid, within } from './bells';

/**
 * Places the basin for the grave lights of a dungeon (docs/grave-lights.md): in the last hall, as close to the gate of the great
 * enemy as there is room. Like bells and contract it works on the finished level, and after both of them: no hall, pack, bell or
 * contract that a seed had before stands anywhere else. Only what lies about in its place is swept away. No dice: there is one
 * best place.
 */
const SPOT = {
  /** Metres between two points that are tried, and from the walls of the room to the first. */
  step: 0.5,
  inset: 1.7,
  /** Free radius: its own, and room to walk round it. */
  clear: 1.8,
  /** To the ways between the doors, and to the middle of a pack. */
  lane: 2,
  group: 5.4,
  /** To a station, a bell and a coffin: one key does it all, and from no place may he reach two of them. */
  other: 4.5,
  /** To a place where the dead of a bell climb out. */
  dead: 1.7,
  /** So many metres farther from the gate are better than sweeping one more thing away. */
  sweep: 0.5,
  /** What burns stays: its light would hang in the air. Metres between a flame and what carries it. */
  flame: 0.9,
} as const;
/** What may be swept away. */
const LITTER = /^(roots|rubble_|corpse_|shard_|bones_|urn|pillar_drum|skull_heap|rock_|candles_|pew|stump|wax_spill|snow_drift)/;
const PIECES: Readonly<Record<string, KitPiece>> = KIT;

interface Spot { x: number; z: number; swept: PropPlacement[] }

export function placeBasin(level: LevelDef, plan: Plan): void {
  const gate = level.gates.find((g) => g.sealsForBoss)!;
  const last = plan.links.find((l) => l.gate === 'seal')!.a;
  // Where packs leave no room in the last hall, he comes by the basin a little earlier.
  for (const room of [last, ...plan.main.filter((r) => r !== last && r.role !== 'start' && r.role !== 'final').reverse()]) {
    const spot = closest(level, room, gate);
    if (!spot) continue;
    level.props = level.props.filter((p) => !spot.swept.includes(p));
    level.stations.push({ kind: 'basin', x: spot.x, z: spot.z, rotY: facing(room, spot.x, spot.z) });
    return;
  }
}

function closest(level: LevelDef, room: Room, to: { x: number; z: number }): Spot | null {
  const litter = level.props.filter((p) => LITTER.test(p.piece) && within(room, p.x, p.z, SPOT.clear)
    && !level.lights.some((f) => Math.hypot(f.x - p.x, f.z - p.z) < SPOT.flame));
  const solids = solidsOf({ ...level, props: level.props.filter((p) => !litter.includes(p)) });
  const stays = looseIn(level, room).filter((p) => !litter.includes(p));
  const keepOff = [
    ...level.spawns.map(({ x, z }) => ({ x, z, r: SPOT.group })),
    ...[...level.stations, ...(level.contract ? [level.contract] : [])].map(({ x, z }) => ({ x, z, r: SPOT.other })),
    ...(level.bells ?? []).flatMap((b) => [
      { x: b.x, z: b.z, r: SPOT.other },
      ...Array.from({ length: b.places.length / 2 }, (_, k) => ({ x: b.places[k * 2]!, z: b.places[k * 2 + 1]!, r: SPOT.dead })),
    ]),
  ];
  let best: Spot | null = null;
  let least = Infinity;
  for (let z = room.z - room.hd + SPOT.inset; z <= room.z + room.hd - SPOT.inset; z += SPOT.step) {
    for (let x = room.x - room.hw + SPOT.inset; x <= room.x + room.hw - SPOT.inset; x += SPOT.step) {
      const d = Math.hypot(x - to.x, z - to.z);
      if (d >= least || keepOff.some((o) => Math.hypot(o.x - x, o.z - z) < o.r) || toLanes(room, x, z) < SPOT.lane || clearance(level, solids, x, z) < SPOT.clear || stays.some((p) => inTheWay(p, x, z))) continue;
      const swept = litter.filter((p) => inTheWay(p, x, z));
      const cost = d + SPOT.sweep * swept.length;
      if (cost >= least) continue;
      least = cost;
      best = { x, z, swept };
    }
  }
  return best;
}

/** What is solid must leave room to walk round the basin; what lies flat must only not stick out from under it. */
function inTheWay(p: PropPlacement, x: number, z: number): boolean {
  const { solid, size } = PIECES[p.piece]!;
  const scale = p.scale ?? 1;
  if (solid === 0) return Math.hypot(p.x - x, p.z - z) < LITTER_CORE * Math.max(size[0], size[1]) * scale + 0.9;
  const round = 'r' in solid;
  return toSolid({ x: p.x, z: p.z, yaw: p.rotY ?? 0, r: round ? solid.r * scale : 0, hx: round ? 0 : solid.hx * scale, hz: round ? 0 : solid.hz * scale }, x, z) < SPOT.clear;
}
