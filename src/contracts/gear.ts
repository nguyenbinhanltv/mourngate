import { CONTRACT_VERSION } from './asset-manifest.schema';

/**
 * public/assets/gear/<hero>/gear.json: how the body of a hero is cut, and which helms and chests have a model of their
 * own. The exporter writes it (tools/blender/mg/export.py), the game and scripts/gear-check.ts read it. The idea is in
 * docs/gear-on-body.md, 2.1: the triangles of a body lie in such an order that one draw range leaves out what is worn
 * over: a helm moves its start, a chest its end. Everything here is counted in triangles.
 */
export const GEAR_HEROES = ['penitent', 'rimebinder'] as const;
export type GearHero = (typeof GEAR_HEROES)[number];

export const GEAR_SLOTS = ['helm', 'chest'] as const;
export type GearSlotId = (typeof GEAR_SLOTS)[number];
/** Item bases that may get a model. The same ids as in item-gen.ts. */
export const GEAR_BASES: Readonly<Record<GearSlotId, readonly string[]>> = {
  helm: ['greathelm', 'hood_votive', 'crown_nails', 'mask_wax', 'sallet', 'coif'],
  chest: ['plate_penitent', 'robe_mourner', 'hauberk', 'cuirass_bell', 'mantle_frost', 'rags_saint'],
};
/** What the bodies wear by themselves: these bases are never pieces, and they cut nothing away. */
export const DEFAULT_SHAPE: Readonly<Record<GearHero, Readonly<Record<GearSlotId, string>>>> = {
  penitent: { helm: 'greathelm', chest: 'plate_penitent' },
  rimebinder: { helm: 'hood_votive', chest: 'robe_mourner' },
};

/**
 * The shape that every item base puts on each hero: the table of docs/gear-on-body.md, section 1. A shape is a piece of
 * gear.json, or the body as it is (DEFAULT_SHAPE). A base that borrows the shape of another one is told from it by its dye.
 * The game, the paper doll and the checks all ask here.
 */
export const GEAR_SHAPES: Readonly<Record<GearHero, Readonly<Record<string, string>>>> = {
  penitent: {
    greathelm: 'greathelm', hood_votive: 'hood_votive', crown_nails: 'crown_nails', coif: 'coif', sallet: 'greathelm', mask_wax: 'greathelm',
    plate_penitent: 'plate_penitent', hauberk: 'hauberk', robe_mourner: 'robe_mourner', mantle_frost: 'plate_penitent', cuirass_bell: 'plate_penitent', rags_saint: 'robe_mourner',
  },
  rimebinder: {
    greathelm: 'greathelm', hood_votive: 'hood_votive', crown_nails: 'crown_nails', coif: 'coif', sallet: 'greathelm', mask_wax: 'hood_votive',
    plate_penitent: 'plate_penitent', hauberk: 'plate_penitent', robe_mourner: 'robe_mourner', mantle_frost: 'mantle_frost', cuirass_bell: 'plate_penitent', rags_saint: 'robe_mourner',
  },
};
/** An empty slot, and a base nobody knows, look like the body. */
export const shapeOf = (hero: GearHero, slot: GearSlotId, base: string | null): string => GEAR_SHAPES[hero][base ?? ''] ?? DEFAULT_SHAPE[hero][slot];

/**
 * What the game keeps free on the GPU for one piece per slot, from the loading screen on. A piece that does not fit is not
 * drawn. `picture` is the side of colour, ORM and normal map, exactly: they are written into textures that are already there.
 */
export const GEAR_ROOM: Readonly<Record<GearSlotId, { triangles: number; vertices: number; picture: number }>> = {
  helm: { triangles: 4000, vertices: 4096, picture: 512 },
  chest: { triangles: 12_000, vertices: 12_288, picture: 1024 },
};
/** Side of the emissive map, for the pieces that glow. */
export const GEAR_GLOW = 256;

/** The last triangles of a piece, drawn only over some bases of the other slot: the mail cape of a coif over a hauberk. */
export interface GearTail {
  triangles: number;
  with: string[];
}
export interface GearPiece {
  slot: GearSlotId;
  /** Name of the cut where the body begins under this helm, or ends under this chest. */
  cut: string;
  /** With the tail. 0 = no file: the cut alone makes the look. */
  triangles: number;
  tail?: GearTail;
}
export interface GearFile {
  version: number;
  hero: GearHero;
  /** Of the whole body. */
  triangles: number;
  /** Name and size of every part, in the order of the index: the GLB itself does not name them. */
  parts: [name: string, triangles: number][];
  /** First triangle behind each cut, rising. */
  cuts: Record<string, number>;
  /** By item base. */
  pieces: Record<string, GearPiece>;
}

/** Triangles of the body that stay visible, from `start` up to `end`. A base that is not a piece is today's look. */
export function bodyRange(gear: GearFile, helm: string | null, chest: string | null): { start: number; end: number } {
  const at = (base: string | null): number | undefined => gear.cuts[gear.pieces[base ?? '']?.cut ?? ''];
  return { start: at(helm) ?? 0, end: at(chest) ?? gear.triangles };
}
/** Triangles of a piece that are drawn beside `other`, the base worn in the other slot. */
export function pieceTriangles(piece: GearPiece, other: string | null): number {
  return piece.tail && !piece.tail.with.includes(other ?? '') ? piece.triangles - piece.tail.triangles : piece.triangles;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const slotOf = (base: string): GearSlotId | undefined => GEAR_SLOTS.find((s) => GEAR_BASES[s].includes(base));

/** `triangles`: how many the body has in its GLB, if that is known. Returns a list of problems, empty = valid. */
export function validateGear(v: unknown, triangles?: number): string[] {
  if (!isObj(v)) return ['gear: not an object'];
  const out: string[] = [];
  if (v.version !== CONTRACT_VERSION) out.push(`version: expected ${CONTRACT_VERSION}, got ${String(v.version)}`);
  const hero = GEAR_HEROES.find((h) => h === v.hero);
  if (!hero) out.push(`hero: unknown "${String(v.hero)}"`);
  const total = isCount(v.triangles) ? v.triangles : 0;
  if (!total) out.push('triangles: must be a whole number above 0');
  else if (triangles !== undefined && total !== triangles) out.push(`triangles: says ${total}, the body has ${triangles}`);

  const starts = new Set<number>();
  const names = new Set<string>();
  if (!Array.isArray(v.parts) || !v.parts.length) out.push('parts: missing');
  else {
    let sum = 0;
    v.parts.forEach((p: unknown, i: number) => {
      const [name, count] = Array.isArray(p) && p.length === 2 ? (p as unknown[]) : [];
      if (typeof name !== 'string' || !name || !isCount(count) || !count) return void out.push(`parts[${i}]: must be [name, triangles above 0]`);
      if (names.has(name)) out.push(`parts[${i}]: "${name}" is there twice`);
      names.add(name);
      starts.add(sum);
      sum += count;
    });
    if (total && sum !== total) out.push(`parts: add up to ${sum}, not to ${total}`);
  }

  const cuts = new Map<string, number>();
  if (!isObj(v.cuts)) out.push('cuts: missing');
  else {
    let last = 0;
    for (const [name, at] of Object.entries(v.cuts)) {
      if (!isCount(at) || !at || at >= total) {
        out.push(`cuts.${name}: must lie inside the body`);
        continue;
      }
      if (at <= last) out.push(`cuts.${name}: ${at} does not come after ${last}`);
      if (!starts.has(at)) out.push(`cuts.${name}: no part begins at ${at}`);
      cuts.set(name, last = at);
    }
  }

  if (!isObj(v.pieces)) return [...out, 'pieces: missing'];
  /** Where the body begins under the highest helm cut, and where it ends under the lowest chest cut. */
  let begins = 0;
  let ends = Infinity;
  for (const [base, piece] of Object.entries(v.pieces)) {
    const at = `pieces.${base}`;
    const slot = slotOf(base);
    if (!slot) out.push(`${at}: unknown base`);
    if (hero && slot && DEFAULT_SHAPE[hero][slot] === base) out.push(`${at}: is the look of the body itself, no piece`);
    if (!isObj(piece)) {
      out.push(`${at}: not an object`);
      continue;
    }
    if (slot && piece.slot !== slot) out.push(`${at}.slot: expected "${slot}", got "${String(piece.slot)}"`);
    const cut = typeof piece.cut === 'string' ? cuts.get(piece.cut) : undefined;
    if (cut === undefined) out.push(`${at}.cut: there is no cut "${String(piece.cut)}"`);
    else if (slot === 'helm') begins = Math.max(begins, cut);
    else if (slot === 'chest') ends = Math.min(ends, cut);
    if (!isCount(piece.triangles)) out.push(`${at}.triangles: must be a whole number`);
    if (piece.tail === undefined) continue;
    const tail: Record<string, unknown> = isObj(piece.tail) ? piece.tail : {};
    if (!isCount(tail.triangles) || !tail.triangles) out.push(`${at}.tail.triangles: must be a whole number above 0`);
    else if (isCount(piece.triangles) && tail.triangles > piece.triangles) out.push(`${at}.tail: larger than its piece`);
    const other = GEAR_BASES[slot === 'helm' ? 'chest' : 'helm'];
    if (!Array.isArray(tail.with) || !tail.with.length || tail.with.some((b) => !other.includes(b as string))) out.push(`${at}.tail.with: must name bases of the other slot`);
  }
  if (begins >= ends) out.push(`pieces: a helm begins the body at ${begins}, a chest ends it at ${ends}: together they leave nothing`);
  return out;
}
