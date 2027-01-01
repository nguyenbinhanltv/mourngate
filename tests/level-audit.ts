import { KIT, type KitPiece } from '@/contracts/kit';
import { CellType, type LevelDef } from '@/contracts/level';
import { CAP, CELL } from '@/game/core/constants';
import { ContractKind, Tier } from '@/game/core/ids';
import { bodyScale } from '@/game/sim/enemies';
import { createNav, isOpen, nearestOpen, setGate, walkLine, type Nav } from '@/game/sim/nav';
import { DIRECTOR, ENEMIES } from '@/game/sim/tuning';
import { BREAKABLE_PIECE } from '@/game/systems/levels/builder';

/** Can a level be played? Walks it with the real colliders. Shared by the level tests and scripts/level-map.ts --review. */

export const HERO_RADIUS = 0.42;
/** Half of the 2.4 m that doors and corridors must leave free. */
const DOOR_RADIUS = 1.2;
const at = { x: 0, z: 0 };

export const cellOf = (l: LevelDef, x: number, z: number): number => {
  const cx = Math.floor((x - l.originX) / CELL);
  const cz = Math.floor((z - l.originZ) / CELL);
  return cx < 0 || cz < 0 || cx >= l.w || cz >= l.h ? -1 : cz * l.w + cx;
};
export const typeAt = (l: LevelDef, x: number, z: number): number => l.cells[cellOf(l, x, z)] ?? CellType.Void;

/** Nav of a level with its pots smashed and every gate open but the named ones. */
export function openNav(level: LevelDef, ...shut: string[]): Nav {
  const nav = createNav({ ...level, breakables: [] });
  level.gates.forEach((g, i) => setGate(nav, i, !shut.includes(g.id)));
  return nav;
}

/** Spacing of the points a body is walked over: fine enough that a 2.8 m door between two cell centres still counts. */
const STEP = CELL / 2;
/** Distance from a walking point to the nearest cell centres: the point is one, lies between two, or between four. */
const TO_CENTRE = [0, CELL / 2, CELL * Math.SQRT1_2] as const;
const Seen = { Unknown: 0, Reached: 1, Blocked: 2, Pot: 3 } as const;

/**
 * Where a body of radius r can walk from the hero spawn. Exact: cell clearance decides wherever it can, the colliders
 * themselves decide the rest. Cells alone would call a passage up to half a metre narrower than it is.
 */
export class Walk {
  private readonly cols: number;
  private readonly rows: number;
  private readonly seen: Uint8Array;
  private readonly queue: number[] = [];

  /** `pots` stand in the way until they are smashed; the nav does not need to know them. */
  constructor(private readonly level: LevelDef, private readonly nav: Nav, private readonly r: number, private readonly pots: LevelDef['breakables'] = []) {
    this.cols = level.w * 2 + 1;
    this.rows = level.h * 2 + 1;
    this.seen = new Uint8Array(this.cols * this.rows);
    for (const { kind, x, z } of pots) {
      const { solid } = KIT[BREAKABLE_PIECE[kind]!] as KitPiece;
      const reach = r + (solid === 0 ? 0 : 'r' in solid ? solid.r : Math.hypot(solid.hx, solid.hz));
      this.around(x, z, reach, (p) => void (this.seen[p] = Seen.Pot));
    }
    const start = this.pointAt(level.heroSpawn.x, level.heroSpawn.z);
    if (!this.fits(start)) throw new Error(`${level.id}: a body of ${r} m does not fit at the hero spawn`);
    this.seen[start] = Seen.Reached;
    this.queue.push(start);
    this.flood();
  }

  /** Is any reached point within d of a place? */
  near(x: number, z: number, d: number): boolean {
    let found = false;
    this.around(x, z, d, (p) => void (found ||= this.seen[p] === Seen.Reached));
    return found;
  }

  /** Has the centre of a cell been reached? */
  cell(c: number): boolean {
    return this.seen[(Math.floor(c / this.level.w) * 2 + 1) * this.cols + (c % this.level.w) * 2 + 1] === Seen.Reached;
  }

  /** Something at this place has moved out of the way: tries its surroundings again and walks on from there. */
  retry(x: number, z: number): void {
    this.reopen(x, z, Seen.Blocked);
    this.flood();
  }

  smashPots(): void {
    for (const { x, z } of this.pots) this.reopen(x, z, Seen.Pot);
    this.flood();
  }

  private reopen(x: number, z: number, was: number): void {
    this.around(x, z, 3.5, (p) => {
      if (this.seen[p] === was) this.seen[p] = Seen.Unknown;
      else if (this.seen[p] === Seen.Reached) this.queue.push(p);
    });
  }

  /** Calls `use` for every point within d of a place. */
  private around(x: number, z: number, d: number, use: (p: number) => void): void {
    const p = this.pointAt(x, z);
    const reach = Math.ceil(d / STEP);
    for (let oz = -reach; oz <= reach; oz++) {
      for (let ox = -reach; ox <= reach; ox++) if ((ox * ox + oz * oz) * STEP * STEP <= d * d) use(p + oz * this.cols + ox);
    }
  }

  private pointAt(x: number, z: number): number {
    return Math.round((z - this.level.originZ) / STEP) * this.cols + Math.round((x - this.level.originX) / STEP);
  }

  private flood(): void {
    const { cols, queue, seen } = this;
    for (let p = queue.pop(); p !== undefined; p = queue.pop()) {
      this.visit(p - 1);
      this.visit(p + 1);
      this.visit(p - cols);
      this.visit(p + cols);
      // Between two props that stand diagonally the only way may be a slanted one.
      for (let front = p - cols; front <= p + cols; front += 2 * cols) {
        if (seen[front] !== Seen.Blocked) continue;
        for (let turn = -1; turn <= 1; turn += 2) {
          const q = front + turn;
          if (seen[q] !== Seen.Unknown || seen[p + turn] !== Seen.Blocked) continue;
          if (!this.fits(q) || !walkLine(this.nav, this.xOf(p), this.zOf(p), this.xOf(q), this.zOf(q), this.r)) continue;
          seen[q] = Seen.Reached;
          queue.push(q);
        }
      }
    }
  }

  private visit(p: number): void {
    if (this.seen[p] !== Seen.Unknown) return;
    const open = this.fits(p);
    this.seen[p] = open ? Seen.Reached : Seen.Blocked;
    if (open) this.queue.push(p);
  }

  private xOf(p: number): number {
    return this.level.originX + (p % this.cols) * STEP;
  }

  private zOf(p: number): number {
    return this.level.originZ + Math.floor(p / this.cols) * STEP;
  }

  private fits(p: number): boolean {
    const { cols, level, nav, r } = this;
    const px = p % cols;
    const pz = (p - px) / cols;
    if (px === 0 || pz === 0 || px === cols - 1 || pz === this.rows - 1) return false;
    // From one point to another the clearance changes by no more than the way between them, so the cell centres around a
    // point settle most cases without a look at the colliders.
    const left = 1 - (px & 1);
    const up = 1 - (pz & 1);
    const off = TO_CENTRE[(left + up) as 0 | 1 | 2];
    const { clear } = nav;
    const c = (pz >> 1) * level.w + (px >> 1);
    const [a, b] = [clear[c]!, clear[c - left - up * level.w]!];
    if (a >= r + off || b >= r + off) return true;
    return a >= r - off && b >= r - off && isOpen(nav, this.xOf(p), this.zOf(p), r);
  }
}

export const isElite = (l: LevelDef, id: string): boolean => l.spawns.find((s) => s.id === id)!.members.some((m) => m.tier === Tier.Elite);

/**
 * Plays a level: kills every group in reach, opens the gates this allows, and again until nothing changes. First with
 * all pots standing, because they may bar a side room but never the way to the boss; then with the pots smashed.
 */
function playThrough(level: LevelDef, need: (ok: boolean, what: string) => void): { nav: Nav; hero: Walk } {
  const nav = createNav({ ...level, breakables: [] });
  const hero = new Walk(level, nav, HERO_RADIUS, level.breakables);
  const exit = level.stations.find((s) => s.kind === 'exit');
  const opened = new Set(level.gates.filter((g) => g.needs.length === 0));
  const openGates = (): void => {
    for (let before = -1; before !== opened.size;) {
      before = opened.size;
      const dead = new Set(level.spawns.filter((s) => hero.near(s.x, s.z, 1)).map((s) => s.id));
      level.gates.forEach((g, i) => {
        if (opened.has(g) || !g.needs.every((id) => dead.has(id))) return;
        if (g.sealsForBoss && exit) need(!hero.near(exit.x, exit.z, 2.5), `there is a way around gate ${g.id}`);
        opened.add(g);
        setGate(nav, i, true);
        hero.retry(g.x, g.z);
      });
    }
  };
  openGates();
  for (const g of level.gates) if (g.sealsForBoss) need(opened.has(g), `pots bar the way to gate ${g.id}`);
  hero.smashPots();
  openGates();
  for (const g of level.gates) need(opened.has(g), `gate ${g.id} never opens`);
  return { nav, hero };
}

/** Everything a playable level owes the sim and the views. Returns readable problems instead of stopping at the first. */
export function audit(level: LevelDef): string[] {
  const bad: string[] = [];
  const need = (ok: boolean, what: string): void => void (ok || bad.push(what));
  const { cells, w, h, zone, zones } = level;

  need(cells.length === w * h && zone.length === w * h, 'grid size');
  for (let c = 0; c < cells.length; c++) {
    if (!(zone[c]! < zones.length)) { need(false, `cell ${c} has no zone`); break; }
  }
  for (let cx = 0; cx < w; cx++) for (const cz of [0, h - 1]) need(cells[cz * w + cx] !== CellType.Floor, `floor on the map edge ${cx}, ${cz}`);
  for (let cz = 0; cz < h; cz++) for (const cx of [0, w - 1]) need(cells[cz * w + cx] !== CellType.Floor, `floor on the map edge ${cx}, ${cz}`);
  for (const p of level.props) {
    need(p.piece in KIT, `unknown piece ${p.piece}`);
    need([p.x, p.z, p.y ?? 0, p.rotY ?? 0, p.scale ?? 1].every(Number.isFinite) && (p.scale ?? 1) > 0, `${p.piece} has a broken transform`);
  }

  const { nav, hero } = playThrough(level, need);
  const wide = new Walk(level, nav, DOOR_RADIUS);
  let lost = 0;
  let where = '';
  for (let c = 0; c < cells.length; c++) {
    if (nav.clear[c]! < HERO_RADIUS || hero.cell(c)) continue;
    lost++;
    where ||= `${level.originX + ((c % w) + 0.5) * CELL}, ${level.originZ + (Math.floor(c / w) + 0.5) * CELL}`;
  }
  need(lost === 0, `${lost} free cells cannot be reached, the first at ${where}`);

  for (const s of level.spawns) {
    need(wide.near(s.x, s.z, 1), `group ${s.id}: no 2.4 m wide way there`);
    let free = 0;
    for (let oz = -s.spread; oz <= s.spread; oz += CELL) {
      for (let ox = -s.spread; ox <= s.spread; ox += CELL) {
        const c = cellOf(level, s.x + ox, s.z + oz);
        if (c >= 0 && ox * ox + oz * oz <= s.spread * s.spread && hero.cell(c)) free++;
      }
    }
    need(free * CELL * CELL > s.members.reduce((n, m) => n + m.count, 0) * 0.8, `group ${s.id} does not fit into its circle`);
    for (const m of s.members) {
      const body = ENEMIES[m.type]!.radius * bodyScale(m.type, m.tier ?? 0);
      need(m.count > 0 && nearestOpen(nav, s.x, s.z, body, at, 3), `group ${s.id}: no room for type ${m.type}`);
    }
    if (s.trigger > 0) need(Math.hypot(s.x - level.heroSpawn.x, s.z - level.heroSpawn.z) > s.trigger, `group ${s.id} attacks at the spawn point`);
  }
  for (const s of level.stations) {
    need(typeAt(level, s.x, s.z) === CellType.Floor, `station ${s.kind} is not on floor`);
    need(hero.near(s.x + Math.sin(s.rotY ?? 0) * 1.2, s.z + Math.cos(s.rotY ?? 0) * 1.2, 0.8), `station ${s.kind} at ${s.x}, ${s.z} cannot be used`);
  }
  for (const b of level.bells ?? []) {
    need(typeAt(level, b.x, b.z) === CellType.Floor, `bell at ${b.x}, ${b.z} is not on floor`);
    need(hero.near(b.x + Math.sin(b.rotY) * 1.6, b.z + Math.cos(b.rotY) * 1.6, 0.6), `bell at ${b.x}, ${b.z} cannot be rung`);
    for (let k = 0; k < b.places.length; k += 2) need(hero.near(b.places[k]!, b.places[k + 1]!, 0.5), `bell at ${b.x}, ${b.z}: no way from place ${k / 2}`);
  }
  const { contract } = level;
  if (contract) {
    need(typeAt(level, contract.x, contract.z) === CellType.Floor, 'the contract is not on floor');
    // Before the coffin and behind it, or in the middle of the three.
    const off = contract.kind === ContractKind.Rope ? 0 : 1.6;
    if (contract.from) need(wide.near(contract.from.x, contract.from.z, 0.6), 'the Hauler has no way to his grave');
    for (const side of [-off, off]) need(hero.near(contract.x + Math.sin(contract.rotY) * side, contract.z + Math.cos(contract.rotY) * side, 0.6), 'the contract cannot be reached');
  }
  for (const g of level.gates) {
    const [nx, nz] = [Math.sin(g.rotY), Math.cos(g.rotY)];
    for (const side of [-1.5, 1.5]) need(wide.near(g.x + nx * side, g.z + nz * side, 0.6), `gate ${g.id}: the way is narrower than 2.4 m`);
    for (const id of g.needs) need(level.spawns.some((s) => s.id === id && s.members.length > 0), `gate ${g.id} needs the unknown group ${id}`);
  }
  if (level.boss) need(wide.near(level.boss.x, level.boss.z, 1), 'the boss cannot be reached');

  need(level.breakables.length <= CAP.breakables, 'too many breakables');
  for (const b of level.breakables) {
    need(typeAt(level, b.x, b.z) === CellType.Floor, `breakable at ${b.x}, ${b.z} is not on floor`);
    need(hero.near(b.x, b.z, 1.6), `breakable at ${b.x}, ${b.z} cannot be reached`);
    need(nav.clear[cellOf(level, b.x, b.z)]! > 0, `breakable at ${b.x}, ${b.z} stands in something`);
  }

  need(level.lights.length <= 90, `${level.lights.length} lights`);
  for (const l of level.lights) {
    need(l.y > 0 && l.y < 8, `${l.kind} light at height ${l.y}`);
    // Candles reach 4 m, everything else 6 m or more.
    need(typeAt(level, l.x, l.z) !== CellType.Void && hero.near(l.x, l.z, l.kind === 'candles' ? 3.5 : 5), `${l.kind} light at ${l.x}, ${l.z} lights nothing`);
  }
  // The director turns the first braziers of the crypt into beacons that the hero has to walk up to.
  const beacons = level.lights.filter((l) => l.kind === 'brazier' && zones[zone[cellOf(level, l.x, l.z)]!]?.mood === 'crypt').slice(0, DIRECTOR.beacons);
  for (const l of beacons) need(hero.near(l.x, l.z, DIRECTOR.beaconReach - 0.4), `beacon at ${l.x}, ${l.z} cannot be lit`);
  return bad;
}
