import { ClassId } from '../core/ids';
import { Rng } from '../core/rng';
import { statText } from './item-gen';
import type { Profile, StatId } from './items';
import type { StatTotals } from './stats-compute';

/** The board is shown as the Litany, its points as verses and the glyph as the Refrain; the ids in code and saves keep their first names. */
export const PARAGON_SIZE = 15;
/** The first point arrives with this level. */
export const PARAGON_LEVEL = 20;

export const ParagonKind = { Empty: 0, Start: 1, Normal: 2, Magic: 3, Rare: 4, Socket: 5, Gate: 6 } as const;
export type ParagonKindT = (typeof ParagonKind)[keyof typeof ParagonKind];

export interface ParagonBonus {
  stat: StatId;
  value: number;
  /** Multiplied by hero level: ratings that would fade otherwise. */
  perLevel: boolean;
}
export interface ParagonCell {
  /** row * PARAGON_SIZE + col; row 0 is the top. */
  id: number;
  row: number;
  col: number;
  kind: ParagonKindT;
  name: string;
  bonuses: readonly ParagonBonus[];
}

/** Rose window: left half and middle column, mirrored to 15 columns. S start, n normal, m magic, r rare, o glyph socket, G gate. */
const HALF_ROWS = [
  '.......G',
  '...rnmnn',
  '..nn...n',
  '.rn..mnn',
  '.m..nn.m',
  '.n.mnr.n',
  '.n.n...n',
  'Gnmnnmno',
  '.n.n...n',
  '.n.mnr.n',
  '.m..nn.m',
  '.rn..mnn',
  '..nn...n',
  '...rnmnn',
  '.......S',
] as const;
const KIND_OF: Readonly<Record<string, ParagonKindT>> = {
  '.': ParagonKind.Empty, S: ParagonKind.Start, n: ParagonKind.Normal, m: ParagonKind.Magic, r: ParagonKind.Rare, o: ParagonKind.Socket, G: ParagonKind.Gate,
};
export const PARAGON_START = 14 * PARAGON_SIZE + 7;
export const PARAGON_SOCKET = 7 * PARAGON_SIZE + 7;
/** A filled socket strengthens every owned cell within this many steps (rows + columns). */
export const GLYPH = { radius: 4, bonus: 0.5 } as const;

const bonus = (stat: StatId, value: number, perLevel = false): ParagonBonus => ({ stat, value, perLevel });
const NORMAL: readonly (readonly [string, ParagonBonus])[] = [
  ['Resolve', bonus('damagePct', 0.008)],
  ['Endurance', bonus('hpPct', 0.008)],
  ['Rivets', bonus('armor', 0.25, true)],
  ['Salt', bonus('resist', 0.2, true)],
];

interface BoardSeed {
  seed: number;
  glyph: string;
  magic: readonly (readonly [string, ParagonBonus])[];
  /** Twelve rare cells in reading order. */
  rare: readonly (readonly [string, ParagonBonus, ParagonBonus])[];
}
const sharedMagic: BoardSeed['magic'] = [
  ['Cruel Hand', bonus('critDamage', 0.05)],
  ['Opened Wound', bonus('vulnerableDamage', 0.045)],
  ['Sealed Vessel', bonus('barrierPower', 0.05)],
  ['Slow Burn', bonus('cooldownReduction', 0.015)],
  ['Thick Blood', bonus('hpPct', 0.025)],
  ['Heavy Toll', bonus('staggerPower', 0.05)],
];
/** The rare cells differ between classes only in their damage types. */
const rares = (main: StatId, second: StatId): BoardSeed['rare'] => [
  ['Tithe-Taker', bonus('magicFind', 0.1), bonus('goldFind', 0.15)],
  ['Last Procession', bonus('critDamage', 0.12), bonus('damagePct', 0.04)],
  ['Long Patience', bonus('cooldownReduction', 0.03), bonus('maxResource', 8)],
  ['Overflow', bonus('overpowerDamage', 0.2), bonus('hpPct', 0.04)],
  ['Crownless', bonus('critChance', 0.02), bonus('critDamage', 0.08)],
  ['Candle-Eater', bonus(main, 0.1), bonus('resourceGain', 0.04)],
  ['Undertow', bonus(second, 0.1), bonus('areaSize', 0.04)],
  ['Red Thread', bonus('vulnerableDamage', 0.1), bonus('damagePct', 0.03)],
  ['Door of Salt', bonus('resist', 1, true), bonus('barrierPower', 0.08)],
  ['Quick Prayer', bonus('attackSpeed', 0.04), bonus('moveSpeed', 0.02)],
  ['Gravekeeper', bonus('armor', 1.2, true), bonus('hpPct', 0.05)],
  ['Bell-Ringer', bonus('damagePct', 0.05), bonus('staggerPower', 0.08)],
];
const SEEDS: Readonly<Record<number, BoardSeed>> = {
  [ClassId.Penitent]: {
    seed: 0x4e41494c, glyph: 'Refrain of the Ninth Nail', rare: rares('fireDamage', 'physicalDamage'),
    magic: [['Coals', bonus('fireDamage', 0.04)], ['Iron Will', bonus('physicalDamage', 0.04)], ...sharedMagic],
  },
  [ClassId.Rimebinder]: {
    seed: 0x52494d45, glyph: 'Refrain of the Still Lake', rare: rares('frostDamage', 'shadowDamage'),
    magic: [['Bitter Cold', bonus('frostDamage', 0.04)], ['Lightless Water', bonus('shadowDamage', 0.04)], ...sharedMagic],
  },
};
const GATE_BONUS = [bonus('damagePct', 0.04), bonus('hpPct', 0.04)] as const;
const gateName = (row: number, col: number): string => (row === 0 ? 'North Door' : col === 0 ? 'West Door' : 'East Door');

const kindAt = (row: number, col: number): ParagonKindT => {
  const half = PARAGON_SIZE >> 1;
  return KIND_OF[HALF_ROWS[row]![col > half ? PARAGON_SIZE - 1 - col : col]!]!;
};

/**
 * Deals entries out of a shuffled bag so every entry appears equally often. Two cells in a row or column never share an
 * entry when the bag still offers another one.
 */
class Bag<T extends readonly [string, ...ParagonBonus[]]> {
  private bag: T[] = [];
  constructor(private readonly rng: Rng, private readonly source: readonly T[]) {}

  draw(left: string | undefined, above: string | undefined): T {
    if (this.bag.length === 0) {
      this.bag = [...this.source];
      for (let i = this.bag.length - 1; i > 0; i--) {
        const j = this.rng.int(0, i);
        [this.bag[i], this.bag[j]] = [this.bag[j]!, this.bag[i]!];
      }
    }
    const at = this.bag.findIndex((e) => e[0] !== left && e[0] !== above);
    return this.bag.splice(Math.max(0, at), 1)[0]!;
  }
}

function buildBoard(classId: number): ParagonCell[] {
  const seed = SEEDS[classId]!;
  const rng = new Rng(seed.seed);
  const normals = new Bag(rng, NORMAL);
  const magics = new Bag(rng, seed.magic);
  const cells: ParagonCell[] = [];
  let rare = 0;
  for (let row = 0; row < PARAGON_SIZE; row++) {
    for (let col = 0; col < PARAGON_SIZE; col++) {
      const kind = kindAt(row, col);
      const left = col > 0 ? cells[cells.length - 1]!.name : undefined;
      const above = row > 0 ? cells[cells.length - PARAGON_SIZE]!.name : undefined;
      let name = '';
      let bonuses: readonly ParagonBonus[] = [];
      if (kind === ParagonKind.Normal) [name, ...bonuses] = normals.draw(left, above);
      else if (kind === ParagonKind.Magic) [name, ...bonuses] = magics.draw(left, above);
      else if (kind === ParagonKind.Rare) [name, ...bonuses] = seed.rare[rare++]!;
      else if (kind === ParagonKind.Gate) [name, bonuses] = [gateName(row, col), GATE_BONUS];
      else if (kind === ParagonKind.Socket) name = seed.glyph;
      else if (kind === ParagonKind.Start) name = 'First Step';
      cells.push({ id: row * PARAGON_SIZE + col, row, col, kind, name, bonuses });
    }
  }
  return cells;
}

/** 225 cells per class, index = cell id. */
export const PARAGON_BOARDS: Readonly<Record<number, readonly ParagonCell[]>> = {
  [ClassId.Penitent]: buildBoard(ClassId.Penitent),
  [ClassId.Rimebinder]: buildBoard(ClassId.Rimebinder),
};

const inGlyphReach = (c: ParagonCell): boolean =>
  Math.abs(c.row - Math.floor(PARAGON_SOCKET / PARAGON_SIZE)) + Math.abs(c.col - (PARAGON_SOCKET % PARAGON_SIZE)) <= GLYPH.radius;

/** Orthogonal neighbours. Column checks keep the board from wrapping around. */
const touches = (owned: readonly number[], id: number): boolean => {
  const col = id % PARAGON_SIZE;
  return (
    isOwned(owned, id - PARAGON_SIZE) || isOwned(owned, id + PARAGON_SIZE) ||
    (col > 0 && isOwned(owned, id - 1)) || (col < PARAGON_SIZE - 1 && isOwned(owned, id + 1))
  );
};
/** The start cell belongs to everybody and is never stored. */
const isOwned = (owned: readonly number[], id: number): boolean => id === PARAGON_START || owned.includes(id);

const isBuyable = (classId: number, id: number): boolean => {
  const kind = PARAGON_BOARDS[classId]![id]?.kind;
  return kind !== undefined && kind !== ParagonKind.Empty && kind !== ParagonKind.Start;
};

/** Profile.paragonPoints counts every point ever earned; both classes spend the same total on their own board. */
export const freeParagonPoints = (p: Profile): number => p.paragonPoints - p.paragon[p.classId]!.length;

export type ParagonResult = 'ok' | 'unknown' | 'owned' | 'path' | 'points';
export function canAllocateParagon(p: Profile, id: number): ParagonResult {
  const owned = p.paragon[p.classId]!;
  if (!isBuyable(p.classId, id)) return 'unknown';
  if (owned.includes(id)) return 'owned';
  if (!touches(owned, id)) return 'path';
  return freeParagonPoints(p) > 0 ? 'ok' : 'points';
}

export function allocateParagon(p: Profile, id: number): boolean {
  if (canAllocateParagon(p, id) !== 'ok') return false;
  p.paragon[p.classId]!.push(id);
  return true;
}

export function resetParagon(p: Profile): void {
  p.paragon[p.classId] = [];
}

/** True when every cell exists once, all connect to the start and the budget covers them. The order does not matter. */
export function validateParagon(owned: readonly number[], classId: number, points: number): boolean {
  if (owned.length > points || new Set(owned).size !== owned.length || !owned.every((id) => isBuyable(classId, id))) return false;
  const reached: number[] = [];
  const open = [...owned];
  for (let i = 0; i < open.length; i++) {
    if (!touches(reached, open[i]!)) continue;
    reached.push(open[i]!);
    open.splice(i, 1);
    i = -1;
  }
  return open.length === 0;
}

/** Allocation free. */
export function applyParagon(owned: readonly number[], classId: number, level: number, totals: StatTotals): void {
  const board = PARAGON_BOARDS[classId]!;
  const socketed = owned.includes(PARAGON_SOCKET);
  for (let i = 0; i < owned.length; i++) {
    const cell = board[owned[i]!]!;
    const scale = socketed && inGlyphReach(cell) ? 1 + GLYPH.bonus : 1;
    for (let k = 0; k < cell.bonuses.length; k++) {
      const b = cell.bonuses[k]!;
      totals[b.stat] += b.value * scale * (b.perLevel ? level : 1);
    }
  }
}

/** Tooltip lines of a cell at a hero level. */
export function paragonText(cell: ParagonCell, level: number): string[] {
  if (cell.kind === ParagonKind.Socket) return [`Verses you know within ${GLYPH.radius} steps are ${GLYPH.bonus * 100}% stronger.`];
  return cell.bonuses.map((b) => statText(b.stat, b.value * (b.perLevel ? level : 1)));
}
