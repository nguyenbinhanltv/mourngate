import { BoxGeometry, InstancedBufferGeometry, type BufferGeometry, type Mesh } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { CellType } from '@/contracts/level';
import { lattice, latticeX, latticeZ, ledges } from '@/game/render/brink';
import { bakeMask, beside, cellAt, createLevelFields, distanceField, isDrift } from '@/game/render/materials-env';
import { createTerrain } from '@/game/render/terrain';
import { buildMourngate } from '@/game/systems/levels/mourngate';

const level = buildMourngate();
// As high as the cliffs of the kit, which are set 7 m deep into the drop.
const cliff = new BoxGeometry(5, 7, 2.4).translate(0, 3.5, 0);
const terrain = createTerrain(level, createLevelFields(), {}, () => [cliff])!;
const [ground, prints] = terrain.object.children.map((o) => (o as Mesh).geometry) as [BufferGeometry, BufferGeometry];
const isFloor = (x: number, z: number): boolean => {
  const c = cellAt(level, x, z);
  return c >= 0 && level.cells[c] === CellType.Floor && level.zones[level.zone[c]!]!.mood === 'snow';
};

describe('snow ground', () => {
  it('has neither holes nor humps where somebody walks, also not where it takes turns with the lip at its edge', () => {
    ground.computeBoundingBox();
    const { min, max } = ground.boundingBox!, l = lattice(min.x, min.z, max.x, max.z);
    const top = new Float32Array(l.nx * l.nz).fill(-99);
    // Pressed flat, or its steep faces would count as holes.
    ledges(l, ground.clone().scale(1, 0.01, 1), { piece: 'cliff_a', x: 0, z: 0 }, (k, y) => { top[k] = Math.max(top[k]!, y * 100); }, () => undefined);
    const wrong: string[] = [];
    let walked = 0;
    for (let k = 0; k < top.length; k++) {
      const x = latticeX(l, k), z = latticeZ(l, k);
      // The row beside the crypt lies under its threshold.
      if (z < 10 || !isFloor(x, z)) continue;
      walked++;
      const off = top[k]! - terrain.heightAt(x, z);
      if (Math.abs(off) > 0.12) wrong.push(`${x.toFixed(1)} ${z.toFixed(1)}: ${off.toFixed(2)}`);
    }
    expect(walked).toBeGreaterThan(20000);
    expect(wrong).toEqual([]);
  });
  it('gives every corner of a face a light that is a direction', () => {
    const n = ground.getAttribute('normal'), dark = new Set<number>();
    for (const k of ground.index!.array) if (!(Math.hypot(n.getX(k), n.getY(k), n.getZ(k)) > 1e-9)) dark.add(k);
    expect(dark.size).toBe(0);
  });
  it('costs no more triangles than the plain grid did', () => {
    expect(ground.index!.count / 3).toBeLessThan(69_000);
  });
  it('lets no fin of rock stand in the fog round the yard', () => {
    // Points of the grid come first, a row after the other; those of the lip follow.
    const at = ground.getAttribute('position'), used = new Set(ground.index!.array), step = at.getX(1) - at.getX(0);
    let row = 1;
    while (at.getZ(row) === at.getZ(0)) row++;
    const { d: away } = distanceField(level, (c) => level.cells[c] === CellType.Floor, 30);
    const y = (k: number): number => (used.has(k) ? at.getY(k) : -9);
    const fins: string[] = [];
    for (let k = 4 * row + 4; Math.abs(at.getX(k) - at.getX(0) - (k % row) * step) < 1e-3; k++) {
      const x = at.getX(k), z = at.getZ(k), c = cellAt(level, x, z);
      // Beside the crypt the hill runs down under its floor in tongues.
      if (y(k) < -2.5 || z < 9 || (c >= 0 && away[c]! < 5.5)) continue;
      for (const side of [1, row, row + 1, row - 1]) {
        if (Math.max(y(k - side), y(k - 4 * side)) < y(k) - 1 && Math.max(y(k + side), y(k + 4 * side)) < y(k) - 1) fins.push(`${x.toFixed(1)} ${y(k).toFixed(1)} ${z.toFixed(1)}`);
      }
    }
    expect(fins).toEqual([]);
  });
  it('sets what stands in the drop on rock that reaches past its foot', () => {
    ground.computeBoundingBox();
    const { min, max } = ground.boundingBox!, l = lattice(min.x, min.z, max.x, max.z);
    const top = new Float32Array(l.nx * l.nz).fill(-99);
    ledges(l, ground.clone().scale(1, 0.01, 1), { piece: 'cliff_a', x: 0, z: 0 }, (k, y) => { top[k] = Math.max(top[k]!, y * 100); }, () => undefined);
    const inDrop = level.props.filter((p) => {
      const c = cellAt(level, p.x, p.z);
      return c >= 0 && level.cells[c] === CellType.Pit && level.zones[level.zone[c]!]!.mood === 'snow' && !p.piece.startsWith('cliff') && (p.y ?? 0) > -3;
    });
    expect(inDrop.length).toBeGreaterThan(6);
    for (const p of inDrop) {
      let foot = 0, bare = 0;
      for (let k = 0; k < top.length; k++) {
        if (beside(p, latticeX(l, k), latticeZ(l, k)) > 0) continue;
        foot++;
        if (top[k]! < (p.y ?? 0) - 0.35) bare++;
      }
      // The very corner of a long piece may stand on the rounded edge.
      expect(bare / foot, p.piece).toBeLessThan(0.02);
    }
  });
  it('keeps the ground round a drift from being worn', () => {
    const mask = bakeMask(level), { width, data } = mask.image as { width: number; data: Uint8Array };
    const worn = (x: number, z: number): number => data[(Math.floor((z - level.originZ) / 0.25) * width + Math.floor((x - level.originX) / 0.25)) * 4 + 2]!;
    const drifts = level.props.filter(isDrift);
    expect(drifts.length).toBeGreaterThan(20);
    for (const p of drifts) expect(worn(p.x, p.z), `${p.x} ${p.z}`).toBe(0);
    expect(worn(level.heroSpawn.x, level.heroSpawn.z)).toBeGreaterThan(200);
  });
  it('seats a heap as low as the lowest ground under its rim', () => {
    const y = terrain.seat(-20, 40, 1.5);
    expect(y).toBeLessThanOrEqual(terrain.heightAt(-20, 40));
    expect(y).toBeLessThanOrEqual(terrain.heightAt(-20, 41.5));
  });
  it('shows old footprints on the floor of the snow only', () => {
    const at = prints.getAttribute('print'), old: number[] = [];
    for (let k = 0; k < (prints as InstancedBufferGeometry).instanceCount; k++) if (at.getW(k) < 0) old.push(k);
    expect(old.length).toBeGreaterThan(150);
    for (const k of old) expect(isFloor(at.getX(k), at.getY(k))).toBe(true);
  });
});
