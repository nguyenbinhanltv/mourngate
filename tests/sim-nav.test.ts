import { describe, expect, it } from 'vitest';
import { KIT } from '@/contracts/kit';
import { CellType, type LevelDef, type PropPlacement } from '@/contracts/level';
import { CELL } from '@/game/core/constants';
import { Life } from '@/game/core/ids';
import { Rng } from '@/game/core/rng';
import {
  addWall, castCircle, createNav, findPath, gateOpen, hashEnemy, isOpen, lineOfSight, moveCircle, nearestOpen, queryEnemies, rebuildHash,
  removeWall, sampleFlow, setGate, syncBreakables, updateFlow, walkLine, wallStands, type Nav,
} from '@/game/sim/nav';
import { NAV } from '@/game/sim/tuning';
import { createBreakablePool, createEnemyPool, type World } from '@/game/sim/world';
import { buildMourngate } from '@/game/systems/levels/mourngate';

/** '#' wall, '.' floor, '~' pit, '-' low wall, ' ' void. One character = one 0.5 m cell; origin at 0, 0. */
function levelFrom(rows: string[], extra: Partial<LevelDef> = {}): LevelDef {
  const w = rows[0]!.length;
  const h = rows.length;
  const cells = new Uint8Array(w * h);
  const types: Record<string, number> = { '#': CellType.Wall, '.': CellType.Floor, '~': CellType.Pit, '-': CellType.Low, ' ': CellType.Void };
  rows.forEach((row, z) => [...row].forEach((ch, x) => (cells[z * w + x] = types[ch]!)));
  return {
    id: 't', name: 't', seed: 1, w, h, originX: 0, originZ: 0, cells, zone: new Uint8Array(w * h), zones: [{ id: 'a', name: 'A', mood: 'crypt' }],
    props: [], lights: [], breakables: [], spawns: [], gates: [], stations: [], heroSpawn: { x: 1, z: 1, yaw: 0 }, boss: null, ...extra,
  };
}
function room(w: number, h: number, extra: Partial<LevelDef> = {}, edit?: (x: number, z: number) => string | undefined): LevelDef {
  const rows: string[] = [];
  for (let z = 0; z < h; z++) {
    let row = '';
    for (let x = 0; x < w; x++) row += x === 0 || z === 0 || x === w - 1 || z === h - 1 ? '#' : (edit?.(x, z) ?? '.');
    rows.push(row);
  }
  return levelFrom(rows, extra);
}
const at = { x: 0, z: 0 };

/** Lets the budgeted field finish: more steps than one rebuild period. */
function settle(nav: Nav, x: number, z: number): void {
  for (let i = 0; i <= NAV.flowEvery * 3 + 2; i++) updateFlow(nav, x, z);
}
/** Walks a body along the flow field and returns the metres it needed, or -1. */
function follow(nav: Nav, x: number, z: number, r: number, goalX: number, goalZ: number): number {
  let walked = 0;
  for (let i = 0; i < 4000; i++) {
    if (Math.hypot(goalX - x, goalZ - z) < r + 0.6) return walked;
    if (sampleFlow(nav, x, z, at, r) < 0) return -1;
    moveCircle(nav, x, z, at.x * 0.07, at.z * 0.07, r, at);
    walked += Math.hypot(at.x - x, at.z - z);
    x = at.x;
    z = at.z;
  }
  return -1;
}

describe('moveCircle', () => {
  const wall = createNav(room(40, 40, {}, (x) => (x === 20 ? '#' : undefined)));

  it('never crosses a one-cell wall, at any speed or angle', () => {
    for (const speed of [0.05, 0.3, 1, 7, 60, 1e5]) {
      for (let a = -80; a <= 80; a += 10) {
        const rad = (a * Math.PI) / 180;
        moveCircle(wall, 6, 10, Math.cos(rad) * speed, Math.sin(rad) * speed, 0.4, at);
        expect(at.x).toBeLessThanOrEqual(10 - 0.4 + 0.01);
        expect(isOpen(wall, at.x, at.z, 0.4)).toBe(true);
      }
    }
  });

  it('never crosses a thin rotated prop wall', () => {
    const props: PropPlacement[] = [{ piece: 'fence_iron', x: 10, z: 10, rotY: 0.7, scale: 3 }];
    const nav = createNav(room(40, 40, { props }));
    const nx = Math.sin(0.7), nz = Math.cos(0.7);
    for (const speed of [0.2, 3, 200]) {
      for (let off = -2; off <= 2; off += 0.25) {
        // Along the fence normal, from the front side, aimed at its body.
        const sx = 10 + nx * 2 + nz * off, sz = 10 + nz * 2 - nx * off;
        let x = sx, z = sz;
        for (let k = 0; k < Math.ceil(4 / speed); k++) {
          moveCircle(nav, x, z, -nx * speed, -nz * speed, 0.36, at);
          x = at.x;
          z = at.z;
        }
        expect((x - 10) * nx + (z - 10) * nz).toBeGreaterThan(0.36);
      }
    }
  });

  it('slides along walls and around pillars instead of sticking', () => {
    moveCircle(wall, 9.55, 10, 3, 3, 0.4, at);
    expect(at.z).toBeGreaterThan(12.5);
    const nav = createNav(room(40, 40, { props: [{ piece: 'pillar', x: 10, z: 10 }] }));
    let x = 6, z = 10.1;
    for (let i = 0; i < 300; i++) {
      moveCircle(nav, x, z, 0.07, 0, 0.4, at);
      x = at.x;
      z = at.z;
    }
    expect(x).toBeGreaterThan(14);
  });

  it('keeps a free move exact and survives bad input', () => {
    expect(moveCircle(wall, 5, 5, 0.3, -0.4, 0.4, at)).toBe(false);
    expect(at.x).toBeCloseTo(5.3, 6);
    expect(at.z).toBeCloseTo(4.6, 6);
    moveCircle(wall, 5, 5, NaN, 1, 0.4, at);
    expect([at.x, at.z]).toEqual([5, 5]);
  });

  it('stays valid through a random crowd of props, bodies and speeds', () => {
    const rng = new Rng(7);
    const pieces = ['pillar', 'wall_4', 'sarcophagus', 'headstone_a', 'arch_4', 'rubble_l', 'pew'];
    const props: PropPlacement[] = [];
    for (let i = 0; i < 26; i++) props.push({ piece: rng.pick(pieces), x: rng.range(3, 27), z: rng.range(3, 27), rotY: rng.range(0, 6.28), scale: rng.range(0.7, 1.4) });
    const nav = createNav(room(60, 60, { props }));
    for (const r of [0.36, 0.42, 1.09]) {
      let x = 15, z = 15;
      nearestOpen(nav, x, z, r, at);
      x = at.x;
      z = at.z;
      for (let i = 0; i < 4000; i++) {
        const a = rng.range(0, Math.PI * 2);
        const d = rng.chance(0.1) ? rng.range(1, 25) : rng.range(0, 0.4);
        moveCircle(nav, x, z, Math.sin(a) * d, Math.cos(a) * d, r, at);
        x = at.x;
        z = at.z;
        if (!isOpen(nav, x, z, r - 0.01)) throw new Error(`body ${r} inside a solid at ${x}, ${z} after ${i} moves`);
      }
    }
  });

  // A shut gate across a corridor 4 m wide, z 9.75 to 10.25, and a wall raised right behind a body that stands in front of it.
  const lane = (): Nav => createNav(room(20, 40, { gates: [{ id: 'g', x: 5, z: 10, rotY: 0, width: 4, needs: ['x'] }] }, (x) => (x < 6 || x > 13 ? '#' : undefined)));

  it('a raised wall never squeezes a body through a shut gate', () => {
    for (let back = 0; back <= 1.2; back += 0.05) {
      for (let turn = -0.5; turn <= 0.5; turn += 0.25) {
        for (const x of [3.45, 4, 5, 6.55]) {
          const nav = lane();
          const z = 9.75 - 0.43 - back * 0.3;
          addWall(nav, x, z - back, turn, 2.2, 0.35);
          moveCircle(nav, x, z, 0, 0.1, 0.42, at);
          expect(at.z, `wall ${back} m behind, turned ${turn}, x ${x}`).toBeLessThan(9.75 - 0.4);
          expect(isOpen(nav, at.x, at.z, 0.41)).toBe(true);
        }
      }
    }
  });

  it('a wall that leaves no room at all gives way', () => {
    const nav = lane();
    const id = addWall(nav, 5, 8.6, 0, 2.2, 1);
    const other = addWall(nav, 5, 3, 0, 0.5, 0.2);
    expect(wallStands(nav, id)).toBe(true);
    // Everything between the gate and the end of the corridor is under the wall or out of a straight walk.
    addWall(nav, 5, 4.3, 0, 2.2, 4.2);
    moveCircle(nav, 5, 9.3, 0, 0, 0.42, at);
    expect(at.z).toBeLessThan(9.35);
    expect(isOpen(nav, at.x, at.z, 0.41)).toBe(true);
    expect([wallStands(nav, id), wallStands(nav, other)]).toEqual([false, true]);
  });

  it('frees a body when a gate closes on it', () => {
    const nav = createNav(room(40, 40, { gates: [{ id: 'g', x: 10, z: 10, rotY: 0, width: 4, needs: [] }] }));
    setGate(nav, 0, false);
    moveCircle(nav, 10.2, 10.05, 0, 0, 0.42, at);
    expect(Math.abs(at.z - 10)).toBeGreaterThanOrEqual(0.25 + 0.41);
  });
});

describe('sight', () => {
  const nav = createNav(room(40, 40, { props: [{ piece: 'pillar_slim', x: 10, z: 4 }, { piece: 'sarcophagus', x: 10, z: 7 }] }, (x, z) => (z > 20 && x === 20 ? '#' : z > 16 && x === 20 ? '-' : z === 38 ? '~' : undefined)));

  it('is blocked by walls and tall props only', () => {
    expect(lineOfSight(nav, 5, 15, 15, 15)).toBe(false);
    expect(lineOfSight(nav, 5, 9.2, 15, 9.2)).toBe(true);
    expect(lineOfSight(nav, 5, 4, 15, 4)).toBe(false);
    expect(lineOfSight(nav, 5, 4.6, 15, 4.6)).toBe(true);
    expect(lineOfSight(nav, 5, 7, 15, 7)).toBe(true);
    expect(walkLine(nav, 5, 7, 15, 7, 0.4)).toBe(false);
    expect(walkLine(nav, 5, 9.2, 15, 9.2, 0.4)).toBe(false);
  });

  it('is symmetric and agrees with a dense sampling of the segment', () => {
    const rng = new Rng(3);
    for (let i = 0; i < 400; i++) {
      const ax = rng.range(0.6, 19.4), az = rng.range(0.6, 19.4), bx = rng.range(0.6, 19.4), bz = rng.range(0.6, 19.4);
      const seen = lineOfSight(nav, ax, az, bx, bz);
      expect(lineOfSight(nav, bx, bz, ax, az)).toBe(seen);
      let wallHit = false;
      for (let k = 0; k <= 400; k++) {
        const x = ax + ((bx - ax) * k) / 400, z = az + ((bz - az) * k) / 400;
        // Clearly inside something tall.
        if ((Math.floor(z / CELL) > 20 && x > 10.02 && x < 10.48) || Math.hypot(x - 10, z - 4) < 0.48) wallHit = true;
      }
      if (wallHit) expect(seen).toBe(false);
    }
  });

  it('follows gates, breakables and raised walls', () => {
    const lvl = room(40, 40, {
      gates: [{ id: 'g', x: 10, z: 10, rotY: 0, width: 19, needs: ['a'] }],
      breakables: [{ kind: 1, x: 5, z: 5, rotY: 0 }],
    });
    const n = createNav(lvl);
    expect(gateOpen(n, 0)).toBe(false);
    expect(lineOfSight(n, 10, 5, 10, 15)).toBe(false);
    setGate(n, 0, true);
    expect(lineOfSight(n, 10, 5, 10, 15)).toBe(true);
    expect(walkLine(n, 10, 5, 10, 15, 0.4)).toBe(true);

    expect(walkLine(n, 3, 5, 7, 5, 0.4)).toBe(false);
    const w = { nav: n, breakables: createBreakablePool() } as World;
    w.breakables.count = 1;
    w.breakables.alive[0] = 1;
    syncBreakables(w);
    expect(walkLine(n, 3, 5, 7, 5, 0.4)).toBe(false);
    w.breakables.alive[0] = 0;
    syncBreakables(w);
    expect(walkLine(n, 3, 5, 7, 5, 0.4)).toBe(true);

    // Heavy charges look through crates, not through walls.
    w.breakables.alive[0] = 1;
    syncBreakables(w);
    expect(castCircle(n, 3, 5, 1, 0, 4, 0.4)).toBeLessThan(1.6);
    expect(castCircle(n, 3, 5, 1, 0, 4, 0.4, true)).toBe(4);
    expect(castCircle(n, 3, 5, 1, 0, 40, 0.4, true)).toBeLessThan(16.2);
    w.breakables.alive[0] = 0;
    syncBreakables(w);

    const id = addWall(n, 14, 6, Math.PI / 2, 2, 0.3);
    expect(lineOfSight(n, 12, 6, 16, 6)).toBe(false);
    expect(lineOfSight(n, 12, 8.3, 16, 8.3)).toBe(true);
    removeWall(n, id);
    expect(lineOfSight(n, 12, 6, 16, 6)).toBe(true);
  });

  it('hands out a limited number of raised walls and reuses them', () => {
    const n = createNav(room(20, 20));
    const ids: number[] = [];
    for (let i = 0; i < NAV.walls; i++) ids.push(addWall(n, 5, 5, 0, 0.5, 0.2));
    expect(new Set(ids).size).toBe(NAV.walls);
    expect(addWall(n, 5, 5, 0, 1, 0.2)).toBe(-1);
    removeWall(n, ids[3]!);
    expect(addWall(n, 5, 5, 0, 1, 0.2)).toBe(ids[3]);
  });
});

describe('flow field', () => {
  // A wall with one door of 1.5 m at the far end and one of 3 m further away.
  const door = (x: number, z: number): string | undefined => (x === 30 && !(z >= 3 && z <= 5) && !(z >= 40 && z <= 46) ? '#' : undefined);
  const nav = createNav(room(60, 60, {}, door));

  it('leads small bodies through the near door and big ones through the wide one', () => {
    settle(nav, 25, 10);
    const small = follow(nav, 5, 10, 0.36, 25, 10);
    expect(small).toBeGreaterThan(20);
    expect(small).toBeLessThan(28);
    sampleFlow(nav, 5, 10, at, 1.09);
    settle(nav, 25, 10);
    const big = follow(nav, 5, 10, 1.09, 25, 10);
    expect(big).toBeGreaterThan(28);
    expect(big).toBeLessThan(46);
  });

  it('leads nobody into a gap between two round props that only the cell centres fit through', () => {
    // Midway between two cell centres the pillars are closer than at the centres, a quarter of a metre to either side.
    const touching = (KIT.pillar_slim.solid as { r: number }).r + 0.42;
    const reach = (touching + Math.sqrt(touching ** 2 - 0.25 ** 2)) / 2;
    const gapAt = 10.25;
    const props: PropPlacement[] = [{ piece: 'pillar_slim', x: 10.5, z: gapAt - reach }, { piece: 'pillar_slim', x: 10.5, z: gapAt + reach }];
    for (let z = gapAt + reach + 0.8; z < 19.8; z += 0.8) props.push({ piece: 'pillar_slim', x: 10.5, z });
    for (let z = gapAt - reach - 0.8; z > 4; z -= 0.8) props.push({ piece: 'pillar_slim', x: 10.5, z });
    const n = createNav(room(40, 40, { props }));
    expect(walkLine(n, 10.25, gapAt, 10.75, gapAt, 0.42)).toBe(false);
    expect([isOpen(n, 10.25, gapAt, 0.42), isOpen(n, 10.75, gapAt, 0.42)]).toEqual([true, true]);
    settle(n, 14, gapAt);
    const way = follow(n, 7, gapAt, 0.42, 14, gapAt);
    expect(way).toBeGreaterThan(12);
    expect(way).toBeLessThan(24);
    const out = new Float32Array(64);
    const legs = findPath(n, 7, gapAt, 14, gapAt, out);
    let x = 7, z = gapAt;
    for (let i = 0; i < legs; i++) {
      expect(walkLine(n, x, z, out[i * 2]!, out[i * 2 + 1]!, 0.4)).toBe(true);
      x = out[i * 2]!;
      z = out[i * 2 + 1]!;
    }
    expect([x, z]).toEqual([14, gapAt]);
  });

  it('works for a big body while the hero hugs a wall or a corner', () => {
    sampleFlow(nav, 25, 25, at, 1.09);
    settle(nav, 29.05, 0.95);
    expect(sampleFlow(nav, 25, 25, at, 1.09)).toBeGreaterThan(20);
    expect(follow(nav, 20, 25, 1.09, 29.05, 0.95)).toBeGreaterThan(0);
  });

  it('stops at its range, reports unreachable places and recovers when a gate opens', () => {
    const lvl = room(40, 40, { gates: [{ id: 'g', x: 10.25, z: 5, rotY: Math.PI / 2, width: 3, needs: ['x'] }] }, (x, z) => (x === 20 && !(z >= 8 && z <= 11) ? '#' : undefined));
    const n = createNav(lvl);
    settle(n, 15, 5);
    expect(sampleFlow(n, 5, 5, at)).toBe(-1);
    expect([at.x, at.z]).toEqual([0, 0]);
    setGate(n, 0, true);
    settle(n, 15, 5);
    // 10 m of floor plus the surcharge for squeezing along the gate posts.
    expect(sampleFlow(n, 5, 5, at)).toBeGreaterThan(9.5);
    expect(sampleFlow(n, 5, 5, at)).toBeLessThan(11.5);
    const long = createNav(room(200, 6));
    settle(long, 2, 1.5);
    expect(sampleFlow(long, 30, 1.5, at)).toBeGreaterThan(27);
    expect(sampleFlow(long, 60, 1.5, at)).toBe(-1);
  });

  it('rebuilds at most every few steps and only for a new hero cell', () => {
    const n = createNav(room(30, 30));
    settle(n, 5, 5);
    const field = n.fields[0]!;
    for (let i = 0; i < 40; i++) updateFlow(n, 5.05, 5.02);
    expect(field.age).toBeGreaterThan(40);
    let builds = 0;
    for (let i = 0; i < 60; i++) {
      updateFlow(n, 5 + i * 0.1, 5);
      if (field.age === 0) builds++;
    }
    expect(builds).toBeGreaterThan(6);
    expect(builds).toBeLessThanOrEqual(10);
  });
});

describe('findPath', () => {
  const nav = createNav(room(60, 60, { props: [{ piece: 'pillar', x: 20, z: 20 }] }, (x, z) => (x === 30 && z > 8 ? '#' : undefined)));
  const out = new Float32Array(256);
  const lengthOf = (ax: number, az: number, n: number): number => {
    let total = 0;
    for (let i = 0; i < n; i++) {
      total += Math.hypot(out[i * 2]! - ax, out[i * 2 + 1]! - az);
      ax = out[i * 2]!;
      az = out[i * 2 + 1]!;
    }
    return total;
  };

  it('is one straight leg in the open', () => {
    expect(findPath(nav, 3, 3, 12, 14, out)).toBe(1);
    expect([out[0], out[1]]).toEqual([12, 14]);
  });

  it('rounds a wall with a few straight, walkable legs close to the shortest way', () => {
    const n = findPath(nav, 5, 20, 25, 20, out);
    expect(n).toBeGreaterThan(1);
    expect(n).toBeLessThan(8);
    expect([out[n * 2 - 2], out[n * 2 - 1]]).toEqual([25, 20]);
    let x = 5, z = 20;
    for (let i = 0; i < n; i++) {
      expect(walkLine(nav, x, z, out[i * 2]!, out[i * 2 + 1]!, 0.39)).toBe(true);
      x = out[i * 2]!;
      z = out[i * 2 + 1]!;
    }
    // Shortest way touches the wall end (x 15 to 15.5, z 4.5) with the body.
    const best = Math.hypot(15 - 5, 20 - 4.08) + 0.5 + Math.hypot(25 - 15.5, 20 - 4.08);
    expect(lengthOf(5, 20, n)).toBeLessThan(best * 1.06);
  });

  it('goes to the closest place when the target is inside something', () => {
    const n = findPath(nav, 16.5, 20.1, 20, 20, out);
    expect(n).toBeGreaterThan(0);
    const d = Math.hypot(out[n * 2 - 2]! - 20, out[n * 2 - 1]! - 20);
    expect(d).toBeGreaterThan(1.05 + 0.4);
    expect(d).toBeLessThan(2.3);
  });

  it('leads out through a gap that is wide enough for the body but too narrow for the grid', () => {
    // One metre wide: no cell centre in it is 0.42 m away from both sides.
    const split = createNav(room(60, 60, {}, (x, z) => (x === 30 && z !== 19 && z !== 20 ? '#' : undefined)));
    const n = findPath(split, 14, 10.1, 25, 14, out, 0.42);
    expect([out[n * 2 - 2], out[n * 2 - 1]]).toEqual([25, 14]);
    let x = 14, z = 10.1;
    for (let i = 0; i < n; i++) {
      expect(walkLine(split, x, z, out[i * 2]!, out[i * 2 + 1]!, 0.4)).toBe(true);
      x = out[i * 2]!;
      z = out[i * 2 + 1]!;
    }
    // The same way out when nobody can stand on the target itself.
    const guarded = createNav(room(60, 60, { props: [{ piece: 'pillar', x: 25, z: 14 }] }, (x, z) => (x === 30 && z !== 19 && z !== 20 ? '#' : undefined)));
    const m = findPath(guarded, 14, 10.1, 25, 14, out, 0.42);
    expect(Math.hypot(out[m * 2 - 2]! - 25, out[m * 2 - 1]! - 14)).toBeLessThan(2.3);
  });

  it('knows a way back from nearly every place in the campaign that the hero can squeeze into', () => {
    const level = { ...buildMourngate(), breakables: [] };
    const campaign = createNav(level);
    level.gates.forEach((_, g) => setGate(campaign, g, true));
    const { x: homeX, z: homeZ } = level.heroSpawn;
    const step = 0.25;
    const key = (x: number, z: number): number => Math.round(x / step) * 10_000 + Math.round(z / step);
    const seen = new Set([key(homeX, homeZ)]);
    const queue = [homeX, homeZ];
    const lost: string[] = [];
    for (let q = 0; q < queue.length; q += 2) {
      const x = queue[q]!, z = queue[q + 1]!;
      if (q % 26 === 0) {
        const n = findPath(campaign, x, z, homeX, homeZ, out, 0.42);
        if (n === 0 || out[n * 2 - 2] !== homeX || out[n * 2 - 1] !== homeZ) lost.push(`${x.toFixed(2)}, ${z.toFixed(2)}`);
      }
      for (let k = 0; k < 8; k++) {
        moveCircle(campaign, x, z, Math.sin((k * Math.PI) / 4) * step, Math.cos((k * Math.PI) / 4) * step, 0.42, at);
        if (seen.has(key(at.x, at.z))) continue;
        seen.add(key(at.x, at.z));
        queue.push(at.x, at.z);
      }
    }
    expect(queue.length / 2).toBeGreaterThan(30_000);
    expect(lost.length, lost.join(' | ')).toBeLessThan(4);
  }, 20_000);

  it('does not start with a cell on the far side of a prop', () => {
    // A lane one metre wide between a wall and a row of pillars: a body fits, the grid does not, and the closest free cell
    // lies behind the pillars.
    const pocket = createNav(room(60, 60, { props: [
      { piece: 'pillar_slim', x: 12, z: 10 }, { piece: 'pillar_slim', x: 13, z: 10 }, { piece: 'pillar_slim', x: 14, z: 10 },
    ] }, (_, z) => (z === 16 ? '#' : undefined)));
    let checked = 0;
    for (let x = 11.9; x < 14.15; x += 0.1) {
      for (let z = 8.93; z < 9; z += 0.02) {
        if (!isOpen(pocket, x, z, 0.42)) continue;
        checked++;
        expect(findPath(pocket, x, z, 25, 12, out, 0.42)).toBeGreaterThan(0);
        expect(walkLine(pocket, x, z, out[0]!, out[1]!, 0.4), `from ${x}, ${z}`).toBe(true);
      }
    }
    expect(checked).toBeGreaterThan(20);
  });

  it('respects a short output buffer and refuses NaN', () => {
    expect(findPath(nav, 5, 20, 25, 20, new Float32Array(4))).toBeLessThanOrEqual(2);
    expect(findPath(nav, 5, 20, NaN, 20, out)).toBe(0);
  });
});

describe('queryEnemies', () => {
  it('finds exactly the living bodies that touch the circle', () => {
    const rng = new Rng(11);
    const nav = createNav(room(80, 80));
    const enemies = createEnemyPool();
    const w = { nav, enemies } as World;
    for (let i = 0; i < enemies.cap; i++) {
      enemies.life[i] = i % 5 === 0 ? Life.Dying : Life.Alive;
      enemies.x[i] = rng.range(1, 39);
      enemies.z[i] = rng.range(1, 39);
      enemies.radius[i] = rng.pick([0.36, 0.85, 1.5]);
    }
    rebuildHash(w);
    // Moved since the rebuild, as far as anything moves in one step.
    for (let i = 0; i < enemies.cap; i++) enemies.x[i]! += rng.range(-0.3, 0.3);
    const out = new Int16Array(enemies.cap);
    for (let q = 0; q < 200; q++) {
      const x = rng.range(0, 40), z = rng.range(0, 40), r = rng.range(0, 9);
      const found = [...out.subarray(0, queryEnemies(w, x, z, r, out))].sort((a, b) => a - b);
      const wanted: number[] = [];
      for (let i = 0; i < enemies.cap; i++) {
        if (enemies.life[i] === Life.Alive && Math.hypot(enemies.x[i]! - x, enemies.z[i]! - z) <= r + enemies.radius[i]!) wanted.push(i);
      }
      expect(found).toEqual(wanted);
    }
    expect(queryEnemies(w, 20, 20, 40, new Int16Array(10))).toBe(10);
  });

  it('sees units filed after the rebuild', () => {
    const nav = createNav(room(20, 20));
    const enemies = createEnemyPool();
    const w = { nav, enemies } as World;
    rebuildHash(w);
    enemies.life[4] = Life.Alive;
    enemies.x[4] = 5;
    enemies.z[4] = 5;
    enemies.radius[4] = 0.4;
    hashEnemy(w, 4);
    const out = new Int16Array(8);
    expect(queryEnemies(w, 5, 5, 1, out)).toBe(1);
    expect(out[0]).toBe(4);
  });

  it('files a row once that somebody else gets before the next rebuild', () => {
    const nav = createNav(room(20, 20));
    const enemies = createEnemyPool();
    const w = { nav, enemies } as World;
    for (const [i, x] of [[2, 5], [4, 5.2], [6, 5.4]] as const) Object.assign(enemies.life, { [i]: Life.Alive }) && Object.assign(enemies.x, { [i]: x }) && Object.assign(enemies.z, { [i]: 5 });
    const out = new Int16Array(16);
    const found = (x: number): number[] => [...out.subarray(0, queryEnemies(w, x, 5, 1, out))].sort((a, b) => a - b);
    for (const again of [2, 4, 6]) {
      rebuildHash(w);
      hashEnemy(w, again);
      expect(found(5.2)).toEqual([2, 4, 6]);
      // Elsewhere, and back.
      enemies.x[again]! += 10;
      hashEnemy(w, again);
      expect([found(5.2), found(15.2)]).toEqual([[2, 4, 6].filter((i) => i !== again), [again]]);
      enemies.x[again]! -= 10;
    }
  });
});
