import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { KIT, type KitPiece } from '@/contracts/kit';
import { CellType, type LevelDef } from '@/contracts/level';
import { CELL } from '@/game/core/constants';
import { Affix, BreakableKind, ContractKind, EnemyType } from '@/game/core/ids';
import { AFFIX_BITS } from '@/game/sim/affixes';
import { bodyHp } from '@/game/sim/enemies';
import { createNav, findPath, isOpen, lineOfSight, nearestOpen, setGate, walkLine, type Nav } from '@/game/sim/nav';
import { CONTRACT, ENEMIES, YARD } from '@/game/sim/tuning';
import { generateDungeon } from '@/game/systems/dungeon-gen';
import { buildArena } from '@/game/systems/levels/arena';
import { LevelBuilder, LOOKS } from '@/game/systems/levels/builder';
import { buildMourngate } from '@/game/systems/levels/mourngate';
import { buildYard } from '@/game/systems/levels/yard';
import { HERO_RADIUS, Walk, audit, cellOf, isElite, openNav, typeAt } from './level-audit';
import { findConflicts, fixtureSpacing, looksAlong, wallAlignment } from './level-review';

const PIECES: Readonly<Record<string, KitPiece>> = KIT;

/** Radius of the largest disc free of walls and solid props whose centre lies within `reach` of a point. */
function freeDisc(level: LevelDef, nav: Nav, x: number, z: number, reach: number): number {
  const farthest = 6;
  const near = (reach + farthest) / CELL + 1;
  const [mx, mz] = [Math.floor((x - level.originX) / CELL), Math.floor((z - level.originZ) / CELL)];
  const solid: [number, number][] = [];
  for (let cz = Math.max(0, mz - near); cz < Math.min(level.h, mz + near); cz++) {
    for (let cx = Math.max(0, mx - near); cx < Math.min(level.w, mx + near); cx++) {
      if (nav.clear[cz * level.w + cx]! <= 0) solid.push([level.originX + (cx + 0.5) * CELL - x, level.originZ + (cz + 0.5) * CELL - z]);
    }
  }
  let best = 0;
  for (let oz = -reach; oz <= reach; oz += CELL) {
    for (let ox = -reach; ox <= reach; ox += CELL) {
      let r = farthest;
      for (const [dx, dz] of solid) r = Math.min(r, Math.hypot(dx - ox, dz - oz) - CELL / 2);
      best = Math.max(best, r);
    }
  }
  return best;
}

const threat = (l: LevelDef, id: string): number =>
  l.spawns.find((s) => s.id === id)!.members.reduce((sum, m) => sum + m.count * bodyHp(m.type, m.tier ?? 0), 0);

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

  it('never lets a piece that looks for its own place close off a corner', () => {
    const b = room();
    b.prop('sarcophagus', -5.6, -5.2, 0);
    // The corner behind the sarcophagus has one way in, along the west wall.
    expect(b.tryProp('sarcophagus', -5.6, -3, 0), 'beside the way in').toBe(true);
    expect(b.tryProp('crate', -7.1, -4.6, 0), 'in the way in').toBe(false);
    expect(b.tryProp('crate', 5, 5, 0), 'in the open').toBe(true);
  });

  it('puts out the flames that stand closest when there are too many', () => {
    const b = room();
    b.torch(-8, 0, Math.PI / 2);
    b.torch(-8, 2, Math.PI / 2, true);
    b.light('candles', 4, 1, 4);
    b.light('candles', 5, 1, 4);
    b.light('candles', 0, 1, 0);
    b.moonshaft(0, 0, 'crypt');
    const even = { snow: 5, crypt: 5, boss: 5 };
    b.thinFlames(4, even);
    const { lights, props } = b.build();
    expect(lights.filter((l) => l.kind === 'candles').map((l) => [l.x, l.z])).toEqual([[5, 4], [0, 0]]);
    expect(lights.filter((l) => l.kind === 'torch').length).toBe(1);
    expect(props.filter((p) => p.piece === 'torch_wall').map((p) => Math.round(p.z)), 'the spare torch leaves the wall').toEqual([0]);
    b.thinFlames(0, even);
    expect(lights.map((l) => l.kind), 'only spare flames go').toEqual(['torch', 'moonshaft']);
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

  it('has no piece inside another, and every lamp has something to hang on', () => expect(findConflicts(level)).toEqual([]));

  it('keeps the measured rhythm of lights and walls, and the view of the hero free', () => {
    expect(fixtureSpacing(level, 'crypt')).toBeGreaterThan(4.5);
    expect(fixtureSpacing(level, 'crypt')).toBeLessThan(6.5);
    expect(wallAlignment(level)).toBeLessThan(0.5);
    const shares = looksAlong(level).map((l) => l.foreground).sort((a, b) => a - b);
    expect(shares.length).toBeGreaterThan(50);
    expect(shares.reduce((a, b) => a + b, 0) / shares.length).toBeLessThan(0.11);
    expect(shares[Math.floor(shares.length * 0.9)]!).toBeLessThan(0.25);
  });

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
    expect(new Walk(level, openNav(level), HERO_RADIUS).near(chest.x + 1.2, chest.z, 1)).toBe(true);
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
    for (const s of level.spawns) expect(freeDisc(level, nav, s.x, s.z, 0.5), s.id).toBeGreaterThanOrEqual(4.25);
    expect(freeDisc(level, nav, level.boss!.x, level.boss!.z, 0)).toBe(6);
  });

  it('lays a rug in sight of every place in the crypt where the hero fights or stops', () => {
    const nav = openNav(level);
    const rugs = level.props.filter((p) => p.piece.startsWith('rug'));
    const at = { x: 0, z: 0 };
    for (const [name, x, z] of [...level.spawns.map((s) => [s.id, s.x, s.z] as const), ...level.stations.map((s) => [s.kind, s.x, s.z] as const)]) {
      if (level.zones[level.zone[cellOf(level, x, z)]!]!.mood !== 'crypt') continue;
      // From the ground beside a station: it blocks the view from its own middle.
      nearestOpen(nav, x, z, HERO_RADIUS, at);
      expect(rugs.some((r) => Math.hypot(r.x - x, r.z - z) < 12 && lineOfSight(nav, at.x, at.z, r.x, r.z)), name).toBe(true);
    }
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

describe('looks of a piece', () => {
  const level = buildMourngate();
  const all = (piece: string): LevelDef['props'] => level.props.filter((p) => p.piece === piece);

  it('swaps like for like: every look has the size and the collider of the piece it stands for', () => {
    for (const [asked, looks] of Object.entries(LOOKS)) {
      expect(looks[0]).toBe(asked);
      for (const look of looks) expect(PIECES[look], look).toEqual(PIECES[asked]);
    }
  });

  it('takes turns, so that no look is used much more than another', () => {
    for (const looks of Object.values(LOOKS)) {
      const counts = looks.map((look) => all(look).length);
      expect(Math.min(...counts), looks.join()).toBeGreaterThan(4);
      expect(Math.max(...counts) - Math.min(...counts), looks.join()).toBeLessThanOrEqual(1);
    }
  });

  it('never lays two lengths of carpet alike side by side', () => {
    const nave = [...all('rug_runner'), ...all('rug_runner_b')].filter((p) => p.x === 0).sort((a, b) => a.z - b.z);
    expect(nave.length).toBeGreaterThan(10);
    for (let i = 1; i < nave.length; i++) expect(nave[i]!.piece).not.toBe(nave[i - 1]!.piece);
    expect(new Set(nave.map((p) => `${p.piece} ${Math.round(Math.cos(p.rotY ?? 0))}`)).size).toBe(4);
  });

  it('leaves a smashed pot beside the groups of whole ones, and never inside one', () => {
    expect(all('urn_b').length).toBeGreaterThan(4);
    for (const u of all('urn_b')) for (const b of level.breakables) expect(Math.hypot(b.x - u.x, b.z - u.z)).toBeGreaterThan(0.4);
  });
});

describe('arena', () => {
  for (const mood of ['snow', 'crypt', 'boss'] as const) {
    it(`${mood} is sound and leaves room to fight`, () => {
      const level = buildArena(mood, { boss: true });
      expect(audit(level)).toEqual([]);
      expect(findConflicts(level)).toEqual([]);
      expect(level.zones[0]!.mood).toBe(mood);
      const nav = openNav(level);
      for (let a = 0; a < 16; a++) expect(isOpen(nav, Math.sin(a) * 10, Math.cos(a) * 10, 1.1), `ring at ${a}`).toBe(true);
      expect(level.spawns.map((s) => s.members.length)).toEqual([0, 0, 0, 0]);
    });
  }
  it('is sound with any seed: a run brings its own', () => {
    for (const mood of ['snow', 'crypt', 'boss'] as const) {
      for (let seed = 100; seed < 110; seed++) {
        const level = buildArena(mood, { boss: mood === 'boss', seed });
        expect([...audit(level), ...findConflicts(level)], `${mood} ${seed}`).toEqual([]);
      }
    }
  });

  it('has a boss only when asked', () => {
    expect(buildArena('crypt').boss).toBeNull();
    expect(buildArena('crypt', { boss: true }).boss).toEqual({ x: 0, z: 0, arenaRadius: 13 });
  });
});

describe('the practice yard', () => {
  const level = buildYard();
  it('is sound, and leaves room to walk around every puppet', () => {
    expect(audit(level)).toEqual([]);
    expect(findConflicts(level)).toEqual([]);
    const nav = openNav(level);
    for (const r of [YARD.ring, YARD.ring + 1.5, 7]) for (let a = 0; a < 16; a++) expect(isOpen(nav, YARD.x + Math.sin(a) * r, YARD.z + Math.cos(a) * r, 1.1), `${r} m at ${a}`).toBe(true);
    for (const s of level.stations) expect(new Walk(level, nav, HERO_RADIUS).near(s.x, s.z, 2), s.kind).toBe(true);
  });
});

describe('dungeon generator', () => {
  const SEEDS = 200;
  /** Processor time in ms. On a shared machine a pause of 50 ms in the middle of a dungeon is nothing special, and the clock counts it. */
  const spent = (): number => { const { user, system } = process.cpuUsage(); return (user + system) / 1000; };

  it('is deterministic, and different for another seed or tier', () => {
    expect(generateDungeon(77, 4)).toEqual(generateDungeon(77, 4));
    expect(generateDungeon(78, 4).cells).not.toEqual(generateDungeon(77, 4).cells);
    expect(generateDungeon(77, 5).spawns).not.toEqual(generateDungeon(77, 4).spawns);
  });

  it('keeps halls, doors and groups of every seed: a day or a seed somebody wrote down stays the same place', () => {
    const all = (wax: boolean): string => {
      const hash = createHash('sha256');
      for (let seed = 1; seed <= 30; seed++) {
        const l = generateDungeon(seed, seed % 13, undefined, wax);
        hash.update(JSON.stringify([l.w, l.h, l.originX, l.originZ, l.cells.map((c) => Number(c === CellType.Wall)), l.zone, l.gates, l.stations.filter((s) => s.kind !== 'basin'), l.heroSpawn, l.spawns]));
      }
      return hash.digest('hex').slice(0, 16);
    };
    // Taken from the generator before Wystan moved in, without the guards he replaced and the basin that came later. A new value here moves every seed.
    expect(all(false)).toBe('dcaa3278479d1f11');
    // The same with the packs of the wax works exchanged: who stands in a chandlery is new, and nothing else (wax-works.test.ts).
    expect(all(true)).toBe('d80033ce240174a0');
  });

  it(`makes ${SEEDS} sound, solvable dungeons, none much slower than the others`, () => {
    let vaults = 0, shrines = 0;
    const times: { name: string; time: number }[] = [];
    for (let seed = 1; seed <= SEEDS; seed++) {
      const tier = seed % 13;
      const name = `seed ${seed} tier ${tier}`;
      let time = Infinity;
      for (let run = 0; run < 3; run++) {
        const t0 = spent();
        generateDungeon(seed, tier);
        time = Math.min(time, spent() - t0);
      }
      times.push({ name, time });
      const level = generateDungeon(seed, tier);
      expect(audit(level), name).toEqual([]);

      const seal = level.gates.find((g) => g.id === 'seal')!;
      expect(seal.needs.some((id) => isElite(level, id)), `${name}: the seal needs an elite`).toBe(true);
      for (const kind of ['waypoint', 'exit', 'chest', 'basin']) expect(level.stations.some((s) => s.kind === kind), `${name}: ${kind}`).toBe(true);
      if (level.gates.some((g) => g.id === 'vault')) vaults++;
      if (level.stations.some((s) => s.kind === 'shrine')) shrines++;
    }
    // Alone a dungeon takes 3 ms, the slowest of these 6 ms. Slow cores need several times as long, for all of them alike:
    // so each is measured against the middle one.
    times.sort((a, b) => a.time - b.time);
    const middle = times[SEEDS >> 1]!.time, slowest = times.at(-1)!;
    expect(middle, 'the middle one').toBeLessThan(60);
    expect(slowest.time, slowest.name).toBeLessThan(Math.max(60, middle * 8));
    expect(vaults).toBeGreaterThan(SEEDS * 0.25);
    expect(shrines).toBeGreaterThan(SEEDS * 0.8);
  }, 120_000);

  it(`ends in Wystan's yard in all of ${SEEDS} seeds: six pieces of his work around a bare floor`, () => {
    for (let seed = 1; seed <= SEEDS; seed++) {
      const name = `seed ${seed}`;
      const level = generateDungeon(seed, seed % 13);
      const { x, z, arenaRadius, type } = level.boss!;
      expect([type, arenaRadius], name).toEqual([EnemyType.Wright, 11]);
      const from = (p: { x: number; z: number }): number => Math.hypot(p.x - x, p.z - z);
      const within = <T extends { x: number; z: number }>(list: readonly T[], r: number): T[] => list.filter((p) => from(p) < r);
      // A torch at the rim of the cut would miss the wall it hangs on.
      const props = within(level.props, 16).filter((p) => from(p) < 13 || !/^(torch|banner)_wall/.test(p.piece));
      expect(findConflicts({ ...level, props, breakables: within(level.breakables, 16), lights: within(level.lights, 13) }), name).toEqual([]);
      // He is alone, behind the seal, and the way out is his.
      expect(within(level.spawns, 13), name).toEqual([]);
      expect(from(level.stations.find((s) => s.kind === 'exit')!), name).toBeCloseTo(9, 5);
      expect(level.gates.filter((g) => g.sealsForBoss).map(from), name).toEqual([12]);

      const pieces = within(level.props, 11.9);
      const count = (piece: string): number => pieces.filter((p) => p.piece === piece).length;
      expect([count('sarcophagus_open'), count('table'), count('weapon_rack'), count('sarcophagus') > 0], name).toEqual([3, 1, 1, true]);
      expect(count('brazier'), name).toBeGreaterThanOrEqual(4);
      // Half a cell of the grid is lost at the edge of the bare floor.
      expect(within(pieces, 8.7).map((p) => p.piece), name).toEqual(['floor_medallion']);
    }
  }, 120_000);

  it('hangs, stands and lights its rooms like the campaign', () => {
    const spacings: number[] = [];
    for (let seed = 1; seed <= 24; seed++) {
      const level = generateDungeon(seed, seed % 13);
      expect(findConflicts(level), `seed ${seed}`).toEqual([]);
      expect(wallAlignment(level), `seed ${seed}`).toBeLessThan(0.5);
      spacings.push(fixtureSpacing(level, 'crypt'));
    }
    spacings.sort((a, b) => a - b);
    // The reference measures 5.3 m, 4.5 to 7. The largest maps share 90 lights among more rooms.
    expect(spacings[0]!).toBeGreaterThan(4.5);
    expect(spacings[12]!).toBeLessThan(5.8);
    expect(spacings[23]!).toBeLessThan(8);
  });

  it('stands one or two bells in each of 400 seeds, apart, off the ground of others, with room for their dead', () => {
    let pairs = 0;
    let places = 0;
    const crowded: number[] = [];
    const rules = [0, 0, 0, 0];
    for (let seed = 1; seed <= 400; seed++) {
      const name = `seed ${seed}`;
      const level = generateDungeon(seed, seed % 6);
      const bells = level.bells!;
      // As the hero finds it: gates shut and every pot whole.
      const nav = createNav(level);
      const from = (p: { x: number; z: number }, b: { x: number; z: number }): number => Math.hypot(p.x - b.x, p.z - b.z);
      expect(bells.length === 1 || bells.length === 2, name).toBe(true);
      if (seed > SEEDS) expect(audit(level), name).toEqual([]);
      if (seed % 4 === 0) expect(findConflicts(level), name).toEqual([]);
      for (const b of bells) {
        rules[b.rule]!++;
        places += b.places.length / 2;
        expect(b.places.length / 2, name).toBeGreaterThanOrEqual(8);
        expect(b.places.length / 2, name).toBeLessThanOrEqual(16);
        for (let k = 0; k < b.places.length; k += 2) {
          const d = Math.hypot(b.places[k]! - b.x, b.places[k + 1]! - b.z);
          expect(d >= 3.2 - 1e-9 && d <= 5.8 + 1e-9, name).toBe(true);
          // Room for the largest body of the pack, and a straight way to the bell: none is caught in a nook.
          const rim = 1.5 / d;
          expect(walkLine(nav, b.places[k]!, b.places[k + 1]!, b.x + (b.places[k]! - b.x) * rim, b.z + (b.places[k + 1]! - b.z) * rim, 0.45), `${name}: place ${k / 2}`).toBe(true);
        }
        expect(from(level.heroSpawn, b), name).toBeGreaterThan(8);
        expect(from(level.boss!, b), name).toBeGreaterThan(level.boss!.arenaRadius);
        for (const s of level.stations) expect(from(s, b), `${name}: ${s.kind}`).toBeGreaterThanOrEqual(4.5);
        for (const s of level.spawns) expect(from(s, b), `${name}: ${s.id}`).toBeGreaterThanOrEqual(4.25);
        if (level.spawns.some((s) => from(s, b) < 5)) crowded.push(seed);
      }
      const [one, two] = bells;
      if (!two) continue;
      pairs++;
      expect(two.rule, name).not.toBe(one!.rule);
      expect(from(one!, two), name).toBeGreaterThanOrEqual(24);
    }
    expect(pairs).toBeGreaterThan(160);
    expect(places / (400 + pairs)).toBeGreaterThan(10);
    for (const n of rules) expect(n).toBeGreaterThan(100);
    // One seed in two hundred has no hall that leaves 5 m to every spawn group (the test below).
    expect(crowded.length, crowded.join(' ')).toBeLessThan(5);
  }, 120_000);

  it('stands a bell in the fullest undervaults as well, a little closer to a pack', () => {
    for (const [seed, tier] of [[179, 5], [285, 3], [599, 5], [776, 2], [924, 0], [1102, 4], [1298, 2]] as const) {
      const name = `seed ${seed}`;
      const level = generateDungeon(seed, tier);
      expect(level.bells!.length, name).toBeGreaterThan(0);
      expect([...audit(level), ...findConflicts(level)], name).toEqual([]);
      const closest = Math.min(...level.bells!.flatMap((b) => level.spawns.map((s) => Math.hypot(s.x - b.x, s.z - b.z))));
      expect(closest, name).toBeGreaterThanOrEqual(4.25);
      expect(closest, name).toBeLessThan(5);
    }
  });

  it('stands no bell anywhere else', () => {
    for (const level of [buildMourngate(), buildArena('snow'), buildArena('crypt'), buildArena('boss', { boss: true })]) expect(level.bells ?? []).toEqual([]);
  });

  it('asks for one of four contracts in each of 400 seeds, and always leaves a way to it', () => {
    const kinds = [0, 0, 0, 0];
    for (let seed = 1; seed <= 400; seed++) {
      const name = `seed ${seed}`;
      const tier = seed % 6;
      const level = generateDungeon(seed, tier);
      const { kind, x, z, rotY, seed: his, gifts, every, bell, from } = level.contract!;
      kinds[kind]!++;
      expect([Math.fround(his), his >= 0 && his < 1, new Set(gifts).size, gifts.every((g) => AFFIX_BITS.includes(g as (typeof AFFIX_BITS)[number]))], name).toEqual([his, true, 3, true]);
      // Whoever fights the three hand to hand keeps some ground to stand on.
      if (kind === ContractKind.Rope) expect(gifts.filter((g) => !(g & (Affix.Vampiric | Affix.Hasted | Affix.Shielded))), name).toHaveLength(1);
      expect([generateDungeon(seed, tier, kind).contract, generateDungeon(seed, tier, -1).contract], name).toEqual([level.contract, undefined]);
      if (kind === ContractKind.Toll) {
        expect([level.bells![bell], every], name).toMatchObject([{ x, z, rotY }, 0]);
        continue;
      }
      expect([bell, every > 0], name).toEqual([-1, kind === ContractKind.Lid]);
      // Open from the start, pots smashed: to both sides of a coffin, where he climbs out, or to each of the three.
      const nav = openNav(level, ...level.gates.map((g) => g.id));
      const hero = new Walk(level, nav, HERO_RADIUS);
      const places = kind !== ContractKind.Rope ? [[0, CONTRACT.lid.out], [0, -CONTRACT.lid.out]] : [[-1.05, 0.61], [1.05, 0.61], [0, -1.21]];
      for (const [across, along] of places as [number, number][]) {
        const at = { x: x + Math.cos(rotY) * across + Math.sin(rotY) * along, z: z - Math.sin(rotY) * across + Math.cos(rotY) * along };
        if (!isOpen(nav, at.x, at.z, HERO_RADIUS)) expect(nearestOpen(nav, at.x, at.z, HERO_RADIUS, at), name).toBe(true);
        expect(hero.near(at.x, at.z, 0.3), `${name}: ${across}, ${along}`).toBe(true);
      }
      for (const s of [...level.spawns, ...level.bells!]) expect(Math.hypot(s.x - x, s.z - z), name).toBeGreaterThanOrEqual(4.25);
      for (const s of level.stations) expect(Math.hypot(s.x - x, s.z - z), `${name}: ${s.kind}`).toBeGreaterThanOrEqual(kind === ContractKind.Lid ? 4.5 : 3.6);
      expect(from !== undefined, name).toBe(kind === ContractKind.Grave);
      if (!from) continue;
      // Far enough to be led, and on ground that a body of his width gets off.
      expect(Math.hypot(from.x - x, from.z - z), name).toBeGreaterThan(CONTRACT.grave.reach + 2);
      expect(Math.hypot(from.x - x, from.z - z), name).toBeLessThan(15);
      expect(isOpen(nav, from.x, from.z, ENEMIES[EnemyType.Hauler]!.radius), name).toBe(true);
      expect(hero.near(from.x, from.z, 0.3), name).toBe(true);
    }
    for (const n of kinds) expect(n).toBeGreaterThan(70);
  }, 120_000);

  it('leads away from all the ground around a coffin, where walls and pillars would make a pocket with a careless one', () => {
    const way = new Float32Array(256);
    let coffins = 0;
    for (const [seed, tier] of [[86, 2], [91, 1], [130, 4], [161, 5], [193, 1], [212, 2], [235, 1], [242, 2], [259, 1], [3135, 3], [4006, 0], [5135, 5], [5193, 3], [6353, 5]] as const) {
      const level = generateDungeon(seed, tier, ContractKind.Lid);
      // Some of these halls have no place left for one.
      if (!level.contract) continue;
      coffins++;
      const nav = openNav(level);
      const { x, z } = level.contract;
      const { x: homeX, z: homeZ } = level.heroSpawn;
      const stuck: string[] = [];
      for (let dz = -4.5; dz <= 4.5; dz += 0.25) {
        for (let dx = -4.5; dx <= 4.5; dx += 0.25) {
          if (!isOpen(nav, x + dx, z + dz, HERO_RADIUS)) continue;
          // By a click, not by hand: the pathfinder sees no gap between two cells.
          const n = findPath(nav, x + dx, z + dz, homeX, homeZ, way);
          if (n === 0 || Math.hypot(way[n * 2 - 2]! - homeX, way[n * 2 - 1]! - homeZ) > 0.1) stuck.push(`${dx}, ${dz}`);
        }
      }
      expect(stuck, `seed ${seed}`).toEqual([]);
    }
    expect(coffins).toBeGreaterThan(7);
  });

  it('gives every fight, treasure rooms included, a space 9 m wide', () => {
    let guarded = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const level = generateDungeon(seed, seed % 6);
      const nav = openNav(level);
      for (const s of level.spawns) {
        if (level.stations.some((o) => o.kind === 'chest' && Math.hypot(o.x - s.x, o.z - s.z) < 8)) guarded++;
        expect(freeDisc(level, nav, s.x, s.z, 1), `seed ${seed} ${s.id}`).toBeGreaterThanOrEqual(4.25);
      }
    }
    expect(guarded).toBeGreaterThan(15);
  });

  it('fills rooms by area and gets harder with the tier', () => {
    const total = (tier: number): number => {
      let sum = 0;
      for (let seed = 1; seed <= 15; seed++) {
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
