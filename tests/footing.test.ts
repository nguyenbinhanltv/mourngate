import { describe, expect, it } from 'vitest';
import { CellType, type LevelDef } from '@/contracts/level';
import { CELL } from '@/game/core/constants';
import { footingMesh, type FloorPlan } from '@/game/render/footing';
import { cellAt } from '@/game/render/materials-env';
import { buildMourngate } from '@/game/systems/levels/mourngate';
import { generateDungeon } from '@/game/systems/dungeon-gen';

/** The modules of the floor as the level view lays them: where a built zone has ground to walk on. */
function planOf(level: LevelDef): FloorPlan {
  const i0 = Math.floor(level.originX / 2), j0 = Math.floor(level.originZ / 2), ni = Math.ceil((level.w * CELL) / 2) + 1, nj = Math.ceil((level.h * CELL) / 2) + 1;
  const at = (i: number, j: number): number => {
    if (i < 0 || j < 0 || i >= ni || j >= nj) return 0;
    for (let z = 0.25; z < 2; z += CELL) {
      for (let x = 0.25; x < 2; x += CELL) {
        const c = cellAt(level, (i0 + i) * 2 + x, (j0 + j) * 2 + z);
        if (c >= 0 && level.zones[level.zone[c]!]!.mood !== 'snow' && (level.cells[c] === CellType.Floor || level.cells[c] === CellType.Low)) return 1;
      }
    }
    return 0;
  };
  return { i0, j0, ni, nj, at };
}

describe('the masonry under the crypt', () => {
  const levels: [string, LevelDef][] = [['the campaign', buildMourngate()], ['a descent', generateDungeon(404, 0)]];
  for (const [name, level] of levels) {
    const plan = planOf(level), g = footingMesh(level, plan)!;
    const p = g.getAttribute('position');

    it(`never rises above the floor of ${name}, and goes down to the water`, () => {
      let top = -Infinity, low = Infinity;
      for (let i = 0; i < p.count; i++) { top = Math.max(top, p.getY(i)); low = Math.min(low, p.getY(i)); }
      expect(top).toBeLessThan(0);
      expect(low).toBeLessThan(-4);
    });

    it(`lies outside of the floor of ${name}, and never on the ground of the snow`, () => {
      const snow = (x: number, z: number): boolean => {
        const c = cellAt(level, x, z);
        return c >= 0 && level.zones[level.zone[c]!]!.mood === 'snow' && level.cells[c] !== CellType.Void && level.cells[c] !== CellType.Pit;
      };
      const module = (x: number, z: number): boolean => plan.at(Math.floor(x / 2) - plan.i0, Math.floor(z / 2) - plan.j0) > 0;
      const index = g.getIndex()!;
      for (let t = 0; t < index.count; t += 3) {
        const of = [0, 1, 2].map((k) => [p.getX(index.getX(t + k)), p.getZ(index.getX(t + k))] as const);
        expect(of.every(([x, z]) => snow(x, z))).toBe(false);
        const x = (of[0]![0] + of[1]![0] + of[2]![0]) / 3, z = (of[0]![1] + of[1]![1] + of[2]![1]) / 3;
        // It reaches under the border by one step of its points and not further.
        if (module(x, z)) expect([[0.7, 0], [-0.7, 0], [0, 0.7], [0, -0.7], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]].some(([dx, dz]) => !module(x + dx!, z + dz!))).toBe(true);
      }
      expect(index.count / 3).toBeLessThan(40_000);
    });

    it(`looks up everywhere in ${name}`, () => {
      const n = g.getAttribute('normal');
      for (let i = 0; i < n.count; i++) expect(n.getY(i)).toBeGreaterThan(0);
    });
  }

  it('is not there without a floor', () => {
    const level = levels[0]![1];
    expect(footingMesh(level, { ...planOf(level), at: () => 0 })).toBeNull();
  });
});
