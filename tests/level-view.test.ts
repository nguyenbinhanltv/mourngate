import { Group, type InstancedBufferGeometry, type Mesh, type Object3D } from 'three/webgpu';
import { afterAll, describe, expect, it } from 'vitest';
import { CellType } from '@/contracts/level';
import { IsoCamera } from '@/game/render/camera';
import { createKit } from '@/game/render/kit-loader';
import { createLevelView } from '@/game/render/level-view';
import { cellAt, createLevelFields, distanceField } from '@/game/render/materials-env';
import { createTerrain } from '@/game/render/terrain';
import type { Stage } from '@/game/render/types';
import { U } from '@/game/render/uniforms';
import { createNav, setGate } from '@/game/sim/nav';
import type { World } from '@/game/sim/world';
import { buildArena } from '@/game/systems/levels/arena';
import { buildMourngate } from '@/game/systems/levels/mourngate';

const kit = createKit(new Map());
const level = buildMourngate();

/** The parts of a stage that a level view touches; no GPU. */
function fakeStage() {
  const cam = new IsoCamera();
  const layers = { ground: new Group(), props: new Group(), actors: new Group(), fx: new Group() };
  const lights = { given: [] as unknown, setStatic(l: unknown) { this.given = l; }, flash() {}, update() {} };
  const at = (x: number, z: number): void => {
    U.hero.value.set(x, 0, z);
    cam.snap(x, z);
    cam.camera.updateMatrixWorld(true);
  };
  return { stage: { cam, layers, lights } as unknown as Stage, layers, lights, at };
}
function fakeWorld(l = level): World {
  return { level: l, nav: createNav(l), breakables: { count: l.breakables.length, alive: new Uint8Array(l.breakables.length).fill(1) } } as unknown as World;
}
const meshes = (root: Object3D): Mesh[] => {
  const out: Mesh[] = [];
  root.traverse((o) => { if ((o as Mesh).isMesh) out.push(o as Mesh); });
  return out;
};
const drawn = (root: Object3D, name: string): number => {
  const m = meshes(root).find((o) => o.name === name);
  return m?.visible ? (m.geometry as InstancedBufferGeometry).instanceCount : 0;
};
const run = (view: { update(w: World, dt: number): void }, w: World, seconds: number): void => {
  for (let t = 0; t < seconds; t += 1 / 60) view.update(w, 1 / 60);
};

describe('level view', () => {
  const { stage, layers, lights, at } = fakeStage();
  const world = fakeWorld();
  const view = createLevelView(stage, level, kit);
  afterAll(() => kit.dispose());

  it('shows everything once before the first update, so it can be compiled ahead', () => {
    const urns = level.breakables.filter((b) => b.kind === 0).length + level.props.filter((p) => p.piece === 'urn').length;
    expect(drawn(layers.props, 'urn:prop')).toBe(urns);
    expect(meshes(layers.props).every((m) => m.visible)).toBe(true);
    expect(lights.given).toBe(level.lights);
  });

  it('draws only what is near the view', () => {
    const count = (): number => [...meshes(layers.props), ...meshes(layers.ground)].reduce((n, m) => n + (m.visible && 'instanceCount' in m.geometry ? Math.min(1e4, m.geometry.instanceCount as number) : 0), 0);
    const all = count();
    for (const s of [level.heroSpawn, level.boss!, level.gates[0]!]) {
      at(s.x, s.z);
      view.update(world, 1 / 60);
      expect(count()).toBeLessThan(all * 0.4);
      expect(meshes(layers.props).filter((m) => m.visible).length).toBeLessThan(75);
    }
  });

  it('breaks things and cleans up the shards', () => {
    const i = level.breakables.findIndex((b) => b.kind === 0);
    const b = level.breakables[i]!;
    at(b.x, b.z);
    view.update(world, 1 / 60);
    const before = drawn(layers.props, 'urn:prop');
    world.breakables.alive[i] = 0;
    view.update(world, 1 / 60);
    expect(drawn(layers.props, 'urn:prop')).toBe(before - 1);
    expect(drawn(layers.props, 'shard_urn_a:clip')).toBeGreaterThan(0);
    run(view, world, 5);
    expect(drawn(layers.props, 'shard_urn_a:clip')).toBeGreaterThan(0);
    run(view, world, 2.5);
    expect(drawn(layers.props, 'shard_urn_a:clip')).toBe(0);
  });

  it('raises and drops the grille', () => {
    const g = level.gates[0]!;
    at(g.x, g.z + 3);
    setGate(world.nav, 0, false);
    run(view, world, 1.5);
    const grille = meshes(layers.props).find((m) => m.name === 'gate_grille:clip')!;
    const height = (): number => {
      const a = (grille.geometry as InstancedBufferGeometry).getAttribute('iA');
      for (let k = 0; k < (grille.geometry as InstancedBufferGeometry).instanceCount; k++) if (Math.abs(a.getX(k) - g.x) < 0.01 && Math.abs(a.getZ(k) - g.z) < 0.01) return a.getY(k);
      return NaN;
    };
    expect(height()).toBeCloseTo(0, 5);
    setGate(world.nav, 0, true);
    run(view, world, 2);
    expect(height()).toBeGreaterThan(3.5);
    setGate(world.nav, 0, false);
    run(view, world, 0.7);
    expect(height()).toBeCloseTo(0, 5);
  });

  it('fades a wall that stands between camera and hero, then brings it back', () => {
    const wall = level.props.find((p) => p.piece === 'wall_4' && (p.rotY ?? 0) === 0)!;
    const fades = (): number => meshes(layers.props).filter((m) => m.visible && m.name.endsWith(':occluder')).reduce((n, m) => {
      const c = (m.geometry as InstancedBufferGeometry).getAttribute('iC'), a = (m.geometry as InstancedBufferGeometry).getAttribute('iA');
      for (let k = 0; k < (m.geometry as InstancedBufferGeometry).instanceCount; k++) if (Math.hypot(a.getX(k) - wall.x, a.getZ(k) - wall.z) < 0.05) n = Math.max(n, c.getZ(k));
      return n;
    }, 0);
    at(wall.x, wall.z - 1.5);
    run(view, world, 0.1);
    expect(fades()).toBeGreaterThan(0.3);
    run(view, world, 0.2);
    expect(fades()).toBe(1);
    at(wall.x, wall.z + 3);
    run(view, world, 0.4);
    expect(fades()).toBe(0);
  });

  it('leaves nothing behind', () => {
    view.dispose();
    for (const l of [layers.ground, layers.props, layers.fx]) expect(l.children.length).toBe(0);
  });

  it('builds the wave arenas', () => {
    const second = createKit(new Map());
    for (const mood of ['snow', 'crypt', 'boss'] as const) {
      const arena = buildArena(mood, { boss: true });
      const f = fakeStage();
      const v = createLevelView(f.stage, arena, second);
      f.at(arena.heroSpawn.x, arena.heroSpawn.z);
      run(v, fakeWorld(arena), 0.1);
      expect(meshes(f.layers.ground).some((m) => m.visible), mood).toBe(true);
      v.dispose();
    }
    second.dispose();
  });
});

describe('snow ground', () => {
  it('stays walkable and falls away over the drop', () => {
    const fields = createLevelFields();
    const terrain = createTerrain(level, fields)!;
    const { d } = distanceField(level, (c) => level.cells[c] !== CellType.Floor, 6);
    const { d: floor } = distanceField(level, (c) => level.cells[c] === CellType.Floor, 20);
    let flat = 0, deep = 0;
    for (let x = -30; x < 33; x += 1.1) {
      for (let z = 10; z < 50; z += 1.1) {
        const c = cellAt(level, x, z);
        if (c < 0 || level.zones[level.zone[c]!]!.mood !== 'snow') continue;
        if (d[c]! > 2.5) {
          expect(Math.abs(terrain.heightAt(x, z))).toBeLessThan(0.13);
          flat++;
        } else if (level.cells[c] === CellType.Pit && floor[c]! > 5) {
          expect(terrain.heightAt(x, z)).toBeLessThan(-1);
          deep++;
        }
      }
    }
    expect(flat).toBeGreaterThan(100);
    expect(deep).toBeGreaterThan(10);
    terrain.dispose();
    fields.dispose();
  });
});
