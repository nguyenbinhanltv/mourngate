import { describe, expect, it } from 'vitest';
import { KIT, type KitPiece } from '@/contracts/kit';
import { CellType, type LevelDef } from '@/contracts/level';
import { CAP, CELL } from '@/game/core/constants';
import { BreakableKind, EnemyType, Tier } from '@/game/core/ids';
import { createNav, isOpen, nearestOpen, setGate, syncBreakables, walkLine, type Nav } from '@/game/sim/nav';
import { DIRECTOR, ENEMIES, TIER_SCALE } from '@/game/sim/tuning';
import { createBreakablePool, type World } from '@/game/sim/world';
import { generateDungeon } from '@/game/systems/dungeon-gen';
import { buildArena } from '@/game/systems/levels/arena';
import { LevelBuilder } from '@/game/systems/levels/builder';
import { buildMourngate } from '@/game/systems/levels/mourngate';

const PIECES: Readonly<Record<string, KitPiece>> = KIT;
const HERO_RADIUS = 0.42;
/** Half of the 2.4 m that doors and corridors must leave free. */
const DOOR_RADIUS = 1.2;
const at = { x: 0, z: 0 };

const cellOf = (l: LevelDef, x: number, z: number): number => {
  const cx = Math.floor((x - l.originX) / CELL);
  const cz = Math.floor((z - l.originZ) / CELL);
  return cx < 0 || cz < 0 || cx >= l.w || cz >= l.h ? -1 : cz * l.w + cx;
};
const typeAt = (l: LevelDef, x: number, z: number): number => l.cells[cellOf(l, x, z)] ?? CellType.Void;

function smashPots(level: LevelDef, nav: Nav): void {
  const breakables = createBreakablePool();
  breakables.count = level.breakables.length;
  syncBreakables({ nav, breakables } as unknown as World);
}

/** Nav of a level with its pots smashed and every gate open but the named ones. */
function openNav(level: LevelDef, ...shut: string[]): Nav {
  const nav = createNav(level);
  smashPots(level, nav);
  level.gates.forEach((g, i) => setGate(nav, i, !shut.includes(g.id)));
  return nav;
}

/** Spacing of the points a body is walked over: fine enough that a 2.8 m door between two cell centres still counts. */
const STEP = CELL / 2;
const Seen = { Unknown: 0, Reached: 1, Blocked: 2 } as const;

/**
 * Where a body of radius r can walk from the hero spawn. Exact: cell clearance decides wherever it can, the colliders
 * themselves decide the rest. Cells alone would call a passage up to half a metre narrower than it is.
 */
class Walk {
  private readonly cols: number;
  private readonly rows: number;
  private readonly seen: Uint8Array;
  private readonly queue: number[] = [];

  constructor(private readonly level: LevelDef, private readonly nav: Nav, private readonly r: number) {
    this.cols = level.w * 2 + 1;
    this.rows = level.h * 2 + 1;
    this.seen = new Uint8Array(this.cols * this.rows);
    const start = this.pointAt(level.heroSpawn.x, level.heroSpawn.z);
    if (!this.fits(start)) throw new Error(`${level.id}: a body of ${r} m does not fit at the hero spawn`);
    this.seen[start] = Seen.Reached;
    this.queue.push(start);
    this.flood();
  }

  /** Is any reached point within d of a place? */
  near(x: number, z: number, d: number): boolean {
    const p = this.pointAt(x, z);
    const reach = Math.ceil(d / STEP);
    for (let oz = -reach; oz <= reach; oz++) {
      for (let ox = -reach; ox <= reach; ox++) if ((ox * ox + oz * oz) * STEP * STEP <= d * d && this.seen[p + oz * this.cols + ox] === Seen.Reached) return true;
    }
    return false;
  }

  /** Has the centre of a cell been reached? */
  cell(c: number): boolean {
    return this.seen[(Math.floor(c / this.level.w) * 2 + 1) * this.cols + (c % this.level.w) * 2 + 1] === Seen.Reached;
  }

  /** Something at a place has moved out of the way: try its surroundings again and walk on from there. */
  retry(x: number, z: number): void {
    const p = this.pointAt(x, z);
    const reach = Math.ceil(3.5 / STEP);
    for (let oz = -reach; oz <= reach; oz++) {
      for (let ox = -reach; ox <= reach; ox++) {
        const q = p + oz * this.cols + ox;
        if (this.seen[q] === Seen.Blocked) this.seen[q] = Seen.Unknown;
        else if (this.seen[q] === Seen.Reached) this.queue.push(q);
      }
    }
    this.flood();
  }

  private pointAt(x: number, z: number): number {
    return Math.round((z - this.level.originZ) / STEP) * this.cols + Math.round((x - this.level.originX) / STEP);
  }

  private flood(): void {
    const { cols, queue, seen } = this;
    for (let p = queue.pop(); p !== undefined; p = queue.pop()) {
      for (let k = 0; k < 4; k++) {
        const q = k === 0 ? p - 1 : k === 1 ? p + 1 : k === 2 ? p - cols : p + cols;
        if (seen[q] !== Seen.Unknown) continue;
        const open = this.fits(q);
        seen[q] = open ? Seen.Reached : Seen.Blocked;
        if (open) queue.push(q);
      }
      // Between two props that stand diagonally the only way may be a slanted one.
      for (const [q, side, front] of [[p - cols - 1, p - 1, p - cols], [p - cols + 1, p + 1, p - cols], [p + cols - 1, p - 1, p + cols], [p + cols + 1, p + 1, p + cols]] as const) {
        if (seen[q] !== Seen.Unknown || seen[side] !== Seen.Blocked || seen[front] !== Seen.Blocked) continue;
        if (!this.fits(q) || !walkLine(this.nav, this.xOf(p), this.zOf(p), this.xOf(q), this.zOf(q), this.r)) continue;
        seen[q] = Seen.Reached;
        queue.push(q);
      }
    }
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
    // Odd points are cell centres, where the clearance is exact; the others lie up to half a cell diagonal away.
    const off = (px & 1) + (pz & 1) === 2 ? 0 : CELL * 0.71;
    const clear = nav.clear[(pz >> 1) * level.w + (px >> 1)]!;
    if (clear >= r + off) return true;
    return clear >= r - off && isOpen(nav, this.xOf(p), this.zOf(p), r);
  }
}

const isElite = (l: LevelDef, id: string): boolean => l.spawns.find((s) => s.id === id)!.members.some((m) => m.tier === Tier.Elite);

/**
 * Plays a level: kills every group in reach, opens the gates this allows, and again until nothing changes. First with
 * all pots standing, because they may bar a side room but never the way to the boss; then with the pots smashed.
 */
function playThrough(level: LevelDef, need: (ok: boolean, what: string) => void): { nav: Nav; hero: Walk } {
  const nav = createNav(level);
  const hero = new Walk(level, nav, HERO_RADIUS);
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
  smashPots(level, nav);
  for (const b of level.breakables) hero.retry(b.x, b.z);
  openGates();
  for (const g of level.gates) need(opened.has(g), `gate ${g.id} never opens`);
  return { nav, hero };
}

/** Everything a playable level owes the sim and the views. Returns readable problems instead of stopping at the first. */
function audit(level: LevelDef): string[] {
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
      const body = ENEMIES[m.type]!.radius * TIER_SCALE[m.tier ?? 0]!.scale;
      need(m.count > 0 && nearestOpen(nav, s.x, s.z, body, at, 3), `group ${s.id}: no room for type ${m.type}`);
    }
    if (s.trigger > 0) need(Math.hypot(s.x - level.heroSpawn.x, s.z - level.heroSpawn.z) > s.trigger, `group ${s.id} attacks at the spawn point`);
  }
  for (const s of level.stations) {
    need(typeAt(level, s.x, s.z) === CellType.Floor, `station ${s.kind} is not on floor`);
    need(hero.near(s.x + Math.sin(s.rotY ?? 0) * 1.2, s.z + Math.cos(s.rotY ?? 0) * 1.2, 0.8), `station ${s.kind} at ${s.x}, ${s.z} cannot be used`);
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

/** Radius of the largest disc free of walls and solid props whose centre lies within `reach` of a point. */
function freeDisc(level: LevelDef, nav: Nav, x: number, z: number, reach: number): number {
  let best = 0;
  for (let oz = -reach; oz <= reach; oz += CELL) {
    for (let ox = -reach; ox <= reach; ox += CELL) {
      let r = 6;
      for (let c = 0; c < nav.clear.length; c++) {
        if (nav.clear[c]! > 0) continue;
        const dx = level.originX + ((c % level.w) + 0.5) * CELL - x - ox;
        const dz = level.originZ + (Math.floor(c / level.w) + 0.5) * CELL - z - oz;
        r = Math.min(r, Math.sqrt(dx * dx + dz * dz) - CELL / 2);
      }
      best = Math.max(best, r);
    }
  }
  return best;
}

const threat = (l: LevelDef, id: string): number =>
  l.spawns.find((s) => s.id === id)!.members.reduce((sum, m) => sum + m.count * ENEMIES[m.type]!.hp * TIER_SCALE[m.tier ?? 0]!.hp, 0);

describe('builder', () => {
  const room = (): LevelBuilder => {
    const b = new LevelBuilder({ id: 't', name: 't', seed: 3, zones: [{ id: 'a', name: 'A', mood: 'crypt' }] }, -12, -12, 12, 12);
    b.rect(-8, -8, 8, 8, 0);
    b.outline([-8, -8, 8, -8, 8, 8, -8, 8], [{ doors: [{ x: 0, z: -8, kind: 'gate' }] }]);
    b.heroSpawn(0, 4, 0);
    return b;
  };

  it('puts low walls on the camera side and tall ones on the others', () => {
    const { props } = room().build();
    const south = props.filter((p) => p.z === 8 && p.piece.startsWith('wall_') && Math.abs(p.x) < 8);
    expect(south.length).toBeGreaterThan(2);
    for (const p of south) expect(PIECES[p.piece]!.size[2], p.piece).toBeLessThan(1.2);
    for (const p of props.filter((q) => q.z === -8 && q.piece.startsWith('wall_'))) expect(PIECES[p.piece]!.size[2], p.piece).toBeGreaterThan(4);
  });

  it('turns wall fronts to the room, and to the camera on the south side', () => {
    const walls = room().build().props.filter((p) => /^wall_(4|2|niche|window|low)/.test(p.piece));
    for (const p of walls) {
      const [fx, fz] = [Math.sin(p.rotY!), Math.cos(p.rotY!)];
      if (Math.abs(p.z) === 8) expect(fz, `${p.piece} ${p.x} ${p.z}`).toBeCloseTo(1);
      else expect(fx * Math.sign(p.x), `${p.piece} ${p.x} ${p.z}`).toBeCloseTo(-1);
    }
  });

  it('covers a wall run without holes whatever its length and angle', () => {
    for (const [dx, dz] of [[7, 0], [5.3, 0], [2.4, 6.1], [-9, 4], [0, -11], [0.9, 0.4]] as const) {
      const b = new LevelBuilder({ id: 't', name: 't', seed: 1, zones: [{ id: 'a', name: 'A', mood: 'crypt' }] }, -20, -20, 20, 20);
      b.rect(-15, -15, 15, 15, 0);
      b.wall(0, 0, dx, dz, 'tall');
      b.heroSpawn(-10, -10, 0);
      const { props } = b.build();
      const len = Math.hypot(dx, dz);
      for (let t = 0.1; t < len; t += 0.1) {
        const covered = props.some((p) => Math.abs((p.x * dx + p.z * dz) / len - t) <= PIECES[p.piece]!.size[0] / 2 + 0.01);
        expect(covered, `run ${dx}, ${dz} at ${t}`).toBe(true);
      }
    }
  });

  it('refuses solid props in lanes and fighting spaces', () => {
    const b = room();
    b.lane([0, -8, 0, 4], 1.5);
    expect(() => b.prop('sarcophagus', 1, 0)).toThrow(/clear area/);
    expect(b.tryProp('brazier', 0.5, 0)).toBe(false);
    expect(b.breakable(BreakableKind.Urn, 0, 0)).toBe(false);
    expect(b.breakable(BreakableKind.Urn, 0, 0, true)).toBe(true);
    expect(b.tryProp('brazier', 4, 0)).toBe(true);
    expect(b.tryProp('urn', 4.2, 0), 'on top of the brazier').toBe(false);
  });

  it('closes pockets nobody can reach, but not the floor under a prop', () => {
    const b = room();
    // A box of sarcophagi in the corner, with a hollow middle.
    for (const [x, z, yaw] of [[-5.5, -4, 0], [-4, -5.6, Math.PI / 2], [-6.9, -4, 0], [-4, -6.9, Math.PI / 2]] as const) b.prop('sarcophagus', x, z, yaw);
    const level = b.build();
    expect(typeAt(level, -6, -6)).toBe(CellType.Low);
    expect(typeAt(level, -5.4, -4)).toBe(CellType.Floor);
    expect(typeAt(level, 4, 4)).toBe(CellType.Floor);
  });
});

describe('Mourngate', () => {
  const level = buildMourngate();

  it('is sound', () => expect(audit(level)).toEqual([]));

  it('is the same every time', () => expect(buildMourngate()).toEqual(level));

  it('keeps the way shut until its groups are dead', () => {
    const behind: Record<string, string[]> = { crypt: ['nave-south', 'altar', 'antechamber'], altar: ['antechamber'], choir: [] };
    for (const [gate, groups] of Object.entries(behind)) {
      const walk = new Walk(level, openNav(level, gate), HERO_RADIUS);
      for (const id of groups) {
        const s = level.spawns.find((g) => g.id === id)!;
        expect(walk.near(s.x, s.z, 1), `${id} behind ${gate}`).toBe(false);
      }
      expect(walk.near(level.boss!.x, level.boss!.z, 1), `boss behind ${gate}`).toBe(false);
    }
  });

  it('hides the treasury behind its pots', () => {
    const chest = level.stations.find((s) => s.kind === 'chest' && s.x < -30)!;
    const nav = createNav(level);
    level.gates.forEach((_, i) => setGate(nav, i, true));
    expect(new Walk(level, nav, HERO_RADIUS).near(chest.x + 1.2, chest.z, 1)).toBe(false);
    smashPots(level, nav);
    expect(new Walk(level, nav, HERO_RADIUS).near(chest.x + 1.2, chest.z, 1)).toBe(true);
  });

  it('has the promised size, zones, groups, pots and lights', () => {
    expect(level.zones.map((z) => z.mood)).toEqual(['snow', 'crypt', 'boss']);
    expect(level.spawns.length).toBeGreaterThanOrEqual(14);
    expect(level.spawns.length).toBeLessThanOrEqual(18);
    expect(level.breakables.length).toBeGreaterThanOrEqual(45);
    expect(level.breakables.length).toBeLessThanOrEqual(70);
    expect(level.lights.length).toBeGreaterThanOrEqual(60);
    expect(level.boss!.arenaRadius).toBe(13);
    const elites = [0, 0, 0];
    for (const s of level.spawns) if (isElite(level, s.id)) elites[level.zone[cellOf(level, s.x, s.z)]!]!++;
    expect(elites).toEqual([1, 1, 1]);
  });

  it('gives every fight a space at least 9 m wide', () => {
    const nav = openNav(level);
    for (const s of level.spawns) if (s.id !== 'treasury') expect(freeDisc(level, nav, s.x, s.z, 0.5), s.id).toBeGreaterThanOrEqual(4.25);
    expect(freeDisc(level, nav, level.boss!.x, level.boss!.z, 0)).toBe(6);
  });

  it('gets harder along the way', () => {
    const path = ['causeway', 'procession', 'nave-north', 'altar', 'antechamber'].map((id) => threat(level, id));
    for (let i = 1; i < path.length; i++) expect(path[i]!, `step ${i}`).toBeGreaterThan(path[i - 1]! * 0.95);
    expect(level.spawns[0]!.members.every((m) => m.type === EnemyType.Husk && !m.tier)).toBe(true);
  });

  it('keeps the vestry free of enemies', () => {
    const smith = level.stations.find((s) => s.kind === 'smith')!;
    for (const s of level.spawns) expect(Math.hypot(s.x - smith.x, s.z - smith.z), s.id).toBeGreaterThan(s.trigger + s.spread);
  });

  it('is dressed on every screen of the way', () => {
    const things = level.props.filter((p) => !/^(wall|floor|arena|cliff|arch|gate|facade)/.test(p.piece));
    for (const s of level.spawns) {
      const near = things.filter((p) => Math.abs(p.x - s.x) <= 9 && Math.abs(p.z - s.z) <= 7.5).length;
      expect(near, s.id).toBeGreaterThanOrEqual(30);
    }
  });
});

describe('arena', () => {
  for (const mood of ['snow', 'crypt', 'boss'] as const) {
    it(`${mood} is sound and leaves room to fight`, () => {
      const level = buildArena(mood, { boss: true });
      expect(audit(level)).toEqual([]);
      expect(level.zones[0]!.mood).toBe(mood);
      const nav = openNav(level);
      for (let a = 0; a < 16; a++) expect(isOpen(nav, Math.sin(a) * 10, Math.cos(a) * 10, 1.1), `ring at ${a}`).toBe(true);
      expect(level.spawns.map((s) => s.members.length)).toEqual([0, 0, 0, 0]);
    });
  }
  it('has a boss only when asked', () => {
    expect(buildArena('crypt').boss).toBeNull();
    expect(buildArena('crypt', { boss: true }).boss).toEqual({ x: 0, z: 0, arenaRadius: 13 });
  });
});

describe('dungeon generator', () => {
  const SEEDS = 300;

  it('is deterministic, and different for another seed or tier', () => {
    expect(generateDungeon(77, 4)).toEqual(generateDungeon(77, 4));
    expect(generateDungeon(78, 4).cells).not.toEqual(generateDungeon(77, 4).cells);
    expect(generateDungeon(77, 5).spawns).not.toEqual(generateDungeon(77, 4).spawns);
  });

  it('takes less than 60 ms', () => {
    generateDungeon(0, 0);
    for (let seed = 1; seed <= SEEDS; seed++) {
      // The best of a few runs: the machine that runs the tests may be busy with something else.
      let best = Infinity;
      for (let run = 0; run < 4 && best >= 60; run++) {
        const t0 = performance.now();
        generateDungeon(seed, seed % 13);
        best = Math.min(best, performance.now() - t0);
      }
      expect(best, `seed ${seed}`).toBeLessThan(60);
    }
  }, 30000);

  it(`makes ${SEEDS} sound, solvable dungeons`, () => {
    let bosses = 0, vaults = 0, shrines = 0;
    for (let seed = 1; seed <= SEEDS; seed++) {
      const tier = seed % 13;
      const level = generateDungeon(seed, tier);
      const name = `seed ${seed} tier ${tier}`;
      expect(audit(level), name).toEqual([]);

      const seal = level.gates.find((g) => g.id === 'seal')!;
      expect(seal.needs.some((id) => isElite(level, id)), `${name}: the seal needs an elite`).toBe(true);
      for (const kind of ['waypoint', 'exit', 'chest']) expect(level.stations.some((s) => s.kind === kind), `${name}: ${kind}`).toBe(true);
      if (level.boss) bosses++;
      if (level.gates.some((g) => g.id === 'vault')) vaults++;
      if (level.stations.some((s) => s.kind === 'shrine')) shrines++;
    }
    expect(bosses).toBeGreaterThan(SEEDS * 0.35);
    expect(bosses).toBeLessThan(SEEDS * 0.65);
    expect(vaults).toBeGreaterThan(SEEDS * 0.25);
    expect(shrines).toBeGreaterThan(SEEDS * 0.8);
  }, 60000);

  it('fills rooms by area and gets harder with the tier', () => {
    const total = (tier: number): number => {
      let sum = 0;
      for (let seed = 1; seed <= 40; seed++) {
        const level = generateDungeon(seed, tier);
        for (const s of level.spawns) sum += threat(level, s.id);
      }
      return sum;
    };
    const [low, mid, high] = [total(0), total(5), total(10)];
    expect(mid).toBeGreaterThan(low * 1.15);
    expect(high).toBeGreaterThan(mid * 1.15);
  });
});
