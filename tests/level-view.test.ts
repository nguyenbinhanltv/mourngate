import { Group, type InstancedBufferGeometry, Layers, type Mesh, type Object3D } from 'three/webgpu';
import { afterAll, describe, expect, it } from 'vitest';
import { KIT, LATE_KIT, type KitPieceId } from '@/contracts/kit';
import { CellType } from '@/contracts/level';
import { CELL } from '@/game/core/constants';
import { CAMERA, IsoCamera } from '@/game/render/camera';
import { GlyphKind } from '@/game/render/fixtures';
import { groundAt } from '@/game/render/ground-field';
import { createKit } from '@/game/render/kit-loader';
import { createLevelView, piecesOf } from '@/game/render/level-view';
import { cellAt, createLevelFields, distanceField, OCCLUDER_KEEP } from '@/game/render/materials-env';
import { createTerrain } from '@/game/render/terrain';
import type { Stage } from '@/game/render/types';
import { HERO_SHADOW_LAYER, U } from '@/game/render/uniforms';
import { BellRule, BellState, ContractKind, ContractState, Life } from '@/game/core/ids';
import { createBells } from '@/game/sim/bells';
import { createContract } from '@/game/sim/contracts';
import { ChestState } from '@/game/sim/director';
import { createNav, setGate } from '@/game/sim/nav';
import { BELL, CONTRACT } from '@/game/sim/tuning';
import type { World } from '@/game/sim/world';
import { generateDungeon } from '@/game/systems/dungeon-gen';
import { buildArena } from '@/game/systems/levels/arena';
import { buildMourngate } from '@/game/systems/levels/mourngate';
import { LIFT } from '@/game/vfx/shared';

const kit = createKit(new Map());
const level = buildMourngate();
const pitDepth = ((d) => (c: number): number => d[c]!)(distanceField(level, (c) => level.cells[c] !== CellType.Pit, 8).d);

/** The parts of a stage that a level view touches; no GPU. */
function fakeStage() {
  const cam = new IsoCamera();
  const layers = { ground: new Group(), props: new Group(), actors: new Group(), fx: new Group() };
  const lights = { given: [] as unknown, flashes: 0, setStatic(l: unknown) { this.given = l; }, flash() { this.flashes++; }, update() {} };
  const at = (x: number, z: number): void => {
    U.hero.value.set(x, 0, z);
    cam.snap(x, z);
    cam.camera.updateMatrixWorld(true);
  };
  return { stage: { cam, layers, lights } as unknown as Stage, layers, lights, at };
}
function fakeWorld(l = level): World {
  return { level: l, nav: createNav(l), breakables: { count: l.breakables.length, alive: new Uint8Array(l.breakables.length).fill(1) }, director: { chest: { state: ChestState.None, x: 0, z: 0 } } } as unknown as World;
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

  it('cuts the grille with the frame it hangs in, raised and shut, and gives it back', () => {
    const g = level.gates.find((q) => Math.abs(Math.sin(q.rotY)) < 0.1)!;
    const k = level.gates.indexOf(g);
    const attr = (name: string, get: 'getY' | 'getW'): number => {
      const { geometry } = meshes(layers.props).find((m) => m.name === 'gate_grille:clip')! as Mesh<InstancedBufferGeometry>;
      for (let n = 0; n < geometry.instanceCount; n++) if (Math.hypot(geometry.getAttribute('iA').getX(n) - g.x, geometry.getAttribute('iA').getZ(n) - g.z) < 0.01) return geometry.getAttribute(name)[get](n);
      return NaN;
    };
    for (const open of [true, false]) {
      // Before the gate nothing hides him, behind it the frame does.
      at(g.x, g.z + 4);
      setGate(world.nav, k, open);
      run(view, world, 3);
      const whole = attr('iC', 'getW');
      expect(whole).toBeGreaterThan(4.5);
      at(g.x, g.z - 2);
      run(view, world, 1);
      expect(attr('iC', 'getW')).toBeCloseTo(OCCLUDER_KEEP, 5);
      // Nothing of a raised one is left: its lower edge hangs higher than the cut.
      if (open) expect(attr('iA', 'getY')).toBeGreaterThan(OCCLUDER_KEEP + 1);
      at(g.x, g.z + 4);
      run(view, world, 3);
      expect(attr('iC', 'getW')).toBeCloseTo(whole, 5);
    }
  });

  it('works only on the rows of snow in view', () => {
    const snow = meshes(layers.ground).find((m) => m.name === 'snow-ground')!;
    const share = (x: number, z: number): number => {
      at(x, z);
      view.update(world, 1 / 60);
      return snow.visible ? Math.min(snow.geometry.drawRange.count, snow.geometry.index!.count) / snow.geometry.index!.count : 0;
    };
    expect(share(level.heroSpawn.x, level.heroSpawn.z)).toBeGreaterThan(0.3);
    expect(share(level.boss!.x, level.boss!.z)).toBeLessThan(0.1);
  });

  it('draws low things once for shadows, tall ones only for the key light', () => {
    const seen = new Layers(), hero = new Layers(), key = new Layers();
    hero.set(HERO_SHADOW_LAYER);
    seen.enable(HERO_SHADOW_LAYER);
    const casters = meshes(layers.props).filter((m) => m.castShadow);
    expect(casters.length).toBeGreaterThan(20);
    for (const m of casters) {
      expect(m.layers.test(seen)).toBe(true);
      expect(Number(m.layers.test(hero)) + Number(m.layers.test(key)), m.name).toBe(1);
    }
  });

  it('drops the reward chest, lets it rest and opens its lid', () => {
    const b = level.boss!;
    const { chest } = world.director;
    at(b.x, b.z);
    run(view, world, 0.1);
    const heights = (name: string): number[] => {
      const g = meshes(layers.props).find((m) => m.name === name)!.geometry as InstancedBufferGeometry, a = g.getAttribute('iA');
      return Array.from({ length: g.instanceCount }, (_, k) => k).filter((k) => Math.hypot(a.getX(k) - b.x, a.getZ(k) - b.z) < 1).map((k) => a.getY(k));
    };
    expect(heights('chest:prop')).toEqual([]);
    // Hidden means that it does not land either: its flash, jolt and shine belong to a won run.
    expect(lights.flashes).toBe(0);
    Object.assign(chest, { state: ChestState.Closed, x: b.x, z: b.z });
    view.update(world, 1 / 60);
    expect(heights('chest:prop')[0]).toBeGreaterThan(5);
    run(view, world, 1.6);
    expect(heights('chest:prop')).toEqual([0]);
    expect(lights.flashes).toBe(1);
    const shut = heights('chest_lid:clip')[0]!;
    expect(shut).toBeGreaterThan(0.3);
    chest.state = ChestState.Open;
    run(view, world, 1);
    expect(heights('chest:prop')).toEqual([0]);
    expect(heights('chest_lid:clip')[0]).not.toBeCloseTo(shut, 2);
    chest.state = ChestState.None;
    run(view, world, 0.1);
    expect(heights('chest:prop')).toEqual([]);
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
    // In a fight he comes back to the same spot at once: it stays down for a moment.
    at(wall.x, wall.z + 3);
    run(view, world, 0.4);
    expect(fades()).toBe(1);
    at(wall.x, wall.z - 1.5);
    run(view, world, 0.2);
    at(wall.x, wall.z + 3);
    run(view, world, 0.7);
    expect(fades()).toBe(1);
    run(view, world, 0.5);
    expect(fades()).toBe(0);
  });

  it('tells every piece that can give way how high it is and how much snow it keeps', () => {
    let seen = 0;
    for (const m of meshes(layers.props)) {
      if (!m.name.endsWith(':occluder')) continue;
      const { max } = kit.get(m.name.split(':')[0] as KitPieceId);
      const g = m.geometry as InstancedBufferGeometry, a = g.getAttribute('iA'), c = g.getAttribute('iC');
      for (let k = 0; k < g.instanceCount; k++) {
        const whole = Math.floor(c.getW(k)), top = whole / 16, snow = (c.getW(k) - whole) * 2;
        // Standing, the cut is above all of it; snow is a share.
        expect(top).toBeGreaterThanOrEqual(a.getY(k) + max.y * a.getW(k) - 1e-3);
        expect(top).toBeLessThan(a.getY(k) + max.y * a.getW(k) + 0.1);
        expect([0.12, 0.3, 1].some((s) => Math.abs(s - snow) < 1e-3), `${m.name} ${snow}`).toBe(true);
        seen++;
      }
    }
    expect(seen).toBeGreaterThan(20);
  });

  it('knows the ground for everything that is painted on it', () => {
    const terrain = createTerrain(level, kit.fields)!;
    let walked = 0, over = 0, open = 0, sunk = 0;
    for (let c = 0; c < level.cells.length; c++) {
      const x = level.originX + ((c % level.w) + 0.5) * CELL, z = level.originZ + (Math.floor(c / level.w) + 0.5) * CELL;
      const { mood } = level.zones[level.zone[c]!]!;
      const y = groundAt(x, z);
      if (level.cells[c] === CellType.Floor) {
        walked++;
        // Nothing may vanish where somebody can stand, and no bump may stand out by more than paint is lifted.
        if (y < -0.15) sunk++;
        if (mood === 'snow' && y < terrain.heightAt(x, z) - LIFT * Math.sin((CAMERA.pitchDeg * Math.PI) / 180)) over++;
      } else if (level.cells[c] === CellType.Pit && pitDepth(c) > 2.5) {
        open++;
        expect(y, `the drop at ${x}, ${z}`).toBeLessThan(-0.3);
      }
    }
    expect(walked).toBeGreaterThan(5000);
    expect(open).toBeGreaterThan(300);
    expect(sunk).toBe(0);
    expect(over).toBe(0);
    // Low things that people walk over raise it: drifts of snow, the platform of the altar.
    for (const [piece, least] of [['snow_drift_c', 0.25], ['dais', 0.4]] as const) {
      const p = level.props.find((q) => q.piece === piece)!;
      expect(groundAt(p.x, p.z), piece).toBeGreaterThan(least);
    }
    terrain.dispose();
  });

  it('swings the bells of an undervault, and lets the hero carry the sign of the rule that holds', () => {
    const dungeon = generateDungeon(1, 0);
    const f = fakeStage();
    const v = createLevelView(f.stage, dungeon, kit);
    const w = { ...fakeWorld(dungeon), time: 0, hero: { vx: 0, vz: 0 }, enemies: {}, bells: createBells(dungeon), contract: createContract(dungeon) } as unknown as World;
    const [bell] = dungeon.bells!;
    f.at(bell!.x, bell!.z);
    const glyphs = Object.values(f.layers).flatMap(meshes).find((o) => o.name === 'station-glyphs')!;
    // After them the sign of the hero and the thread to a foe.
    const mark = dungeon.bells!.length * 2, thread = mark + 1;
    const live = glyphs.geometry.getAttribute('gB').array, place = glyphs.geometry.getAttribute('gA').array;
    const first = live.length / 4 - thread - 1;
    /** Light, direction and last number of the k-th sign of the bells. */
    const level = (k: number): number => live[(first + k) * 4 + 1]!;
    const yaw = (k: number): number => live[(first + k) * 4 + 2]!;
    const last = (k: number): number => live[(first + k) * 4 + 3]!;
    const go = (seconds: number): void => { for (let t = 0; t < seconds; t += 1 / 60) { w.time += 1 / 60; v.update(w, 1 / 60); } };
    go(0.1);
    expect([level(0), level(1), level(mark), level(thread)], 'a bell that waits').toEqual([1, 1, 0, 0]);
    Object.assign(w.bells, { at: 0, rule: BellRule.Dead, left: BELL.seconds, gathered: 3 });
    w.bells.state[0] = BellState.Held;
    go(1);
    expect([level(0), level(1), level(mark), level(thread)], 'while the rule holds').toEqual([1, 0, 1, 0]);
    expect(yaw(mark), 'the dead he has gathered').toBe(3);

    // Two foes across the water: the thread leads to the marked one, and swings over to the next.
    const { x, z } = bell!;
    Object.assign(w.enemies, { cap: 2, life: [Life.Alive, Life.Alive], x: [x + 8, x], z: [z, z - 6] });
    Object.assign(w.bells, { rule: BellRule.Far, far: 0, farWorth: 0.7 });
    go(0.5);
    const at = (first + thread) * 4;
    expect([level(thread), last(thread)].map((v) => +v.toFixed(3))).toEqual([1, 0.7]);
    expect(yaw(thread)).toBeCloseTo(Math.PI / 2, 2);
    expect(place[at + 3]).toBeCloseTo(8, 2);
    // The needle on him goes to the other one, on whom a blow would toll.
    expect(Math.abs(yaw(mark))).toBeCloseTo(Math.PI, 2);
    w.bells.far = 1;
    go(1);
    expect(Math.abs(yaw(thread))).toBeCloseTo(Math.PI, 2);
    expect(place[at + 3]).toBeCloseTo(6, 2);
    w.bells.far = -1;
    go(0.5);
    expect(level(thread), 'nobody is marked').toBe(0);

    w.bells.left = 1.9;
    go(0.02);
    expect(level(mark), 'the beat of the last seconds').toBeGreaterThan(1);
    U.flashes.value = 0.15;
    go(0.02);
    expect(level(mark), 'with less flashing').toBeLessThan(1.06);
    U.flashes.value = 1;
    Object.assign(w.bells, { at: -1, rule: -1, left: 0 });
    w.bells.state[0] = BellState.Spent;
    go(2);
    expect([level(0), level(1), level(mark), level(thread)], 'a spent bell').toEqual([0, 0, 0, 0]);
    v.dispose();
  });

  it('opens the nailed coffin when he climbs out, and shuts it only over a hero who fell', () => {
    const dungeon = generateDungeon(1, 0, ContractKind.Lid);
    const { x, z } = dungeon.contract!;
    const f = fakeStage();
    const v = createLevelView(f.stage, dungeon, kit);
    const w = { ...fakeWorld(dungeon), time: 0, hero: { vx: 0, vz: 0, dead: 0 }, enemies: {}, bells: createBells(dungeon), contract: createContract(dungeon) } as unknown as World;
    f.at(x, z);
    /** Drawn at the place of the contract: the shut coffin, the open one. */
    const there = (): number[] => ['sarcophagus:prop', 'sarcophagus_open:prop'].map((name) => {
      const g = meshes(f.layers.props).find((m) => m.name === name)!, a = g.geometry.getAttribute('iA');
      return g.visible ? Array.from({ length: (g.geometry as InstancedBufferGeometry).instanceCount }, (_, k) => k).filter((k) => Math.hypot(a.getX(k) - x, a.getZ(k) - z) < 0.01).length : 0;
    });
    const glyphs = Object.values(f.layers).flatMap(meshes).find((o) => o.name === 'station-glyphs')!.geometry;
    const kinds = glyphs.getAttribute('gB').array;
    const ring = Array.from({ length: kinds.length / 4 }, (_, k) => k).find((k) => kinds[k * 4] === GlyphKind.Contract)!;
    const light = (): number => kinds[ring * 4 + 1]!;
    const turn = (state: number, dead = 0): number[] => {
      Object.assign(w.contract, { state });
      w.hero.dead = dead;
      run(v, w, 2);
      return there();
    };
    const { Open, Running, Kept, Lost } = ContractState;
    expect(turn(Open)).toEqual([1, 0]);
    let before = 0;
    for (let nails = 0; nails <= CONTRACT.lid.nails; nails++) {
      w.contract.count = nails;
      run(v, w, 2);
      expect(kinds[ring * 4 + 3]).toBe(nails);
      expect(light(), `${nails} nails gone`).toBeGreaterThan(before + 0.1);
      before = light();
    }
    expect(turn(Running)).toEqual([0, 1]);
    expect(light()).toBe(0);
    expect(turn(Kept)).toEqual([0, 1]);
    expect(turn(Running)).toEqual([0, 1]);
    expect(turn(Lost), 'the great enemy woke').toEqual([0, 1]);
    turn(Running);
    expect(turn(Lost, 1), 'the hero fell').toEqual([1, 0]);
    turn(Open);
    expect(turn(Lost), 'never opened').toEqual([1, 0]);
    v.dispose();
  });

  it('shuts the grave only over the one it was dug for, and burns its ring while he stands there', () => {
    const dungeon = generateDungeon(5, 5, ContractKind.Grave);
    const { x, z } = dungeon.contract!;
    const f = fakeStage();
    const v = createLevelView(f.stage, dungeon, kit);
    const w = { ...fakeWorld(dungeon), time: 0, hero: { vx: 0, vz: 0, dead: 0 }, enemies: {}, bells: createBells(dungeon), contract: createContract(dungeon) } as unknown as World;
    f.at(x, z);
    const there = (): number[] => ['sarcophagus:prop', 'sarcophagus_open:prop'].map((name) => {
      const g = meshes(f.layers.props).find((m) => m.name === name)!, a = g.geometry.getAttribute('iA');
      return g.visible ? Array.from({ length: (g.geometry as InstancedBufferGeometry).instanceCount }, (_, k) => k).filter((k) => Math.hypot(a.getX(k) - x, a.getZ(k) - z) < 0.01).length : 0;
    });
    const kinds = Object.values(f.layers).flatMap(meshes).find((o) => o.name === 'station-glyphs')!.geometry.getAttribute('gB').array;
    const ring = Array.from({ length: kinds.length / 4 }, (_, k) => k).find((k) => kinds[k * 4] === GlyphKind.Grave)!;
    const turn = (state: number, off: number): number[] => {
      Object.assign(w.contract, { state, bodies: 1 });
      w.contract.x[0] = x + off;
      w.contract.z[0] = z;
      run(v, w, 2);
      return [...there(), kinds[ring * 4 + 3]!, +kinds[ring * 4 + 1]!.toFixed(2)];
    };
    const { Open, Running, Kept, Lost } = ContractState;
    expect(turn(Open, 9)).toEqual([0, 1, 0, 1]);
    expect(turn(Running, 9)).toEqual([0, 1, 0, 1]);
    expect(turn(Running, 2)).toEqual([0, 1, 1, 1]);
    expect(turn(Lost, 9).slice(0, 2)).toEqual([0, 1]);
    expect(turn(Lost, 9)[3]).toBe(0);
    turn(Running, 2);
    expect(turn(Kept, 2).slice(0, 2)).toEqual([1, 0]);
    v.dispose();
  });

  it('leaves nothing behind', () => {
    view.dispose();
    for (const l of [layers.ground, layers.props, layers.fx]) expect(l.children.length).toBe(0);
    // A lab without a level gets the endless plane back.
    expect(groundAt(level.originX, level.originZ)).toBe(0);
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

describe('a slab in a yard', () => {
  it('lies under the snow of the ground, and one in a hall does not', () => {
    const vault = generateDungeon(404, 0);
    const { stage, layers } = fakeStage();
    const own = createKit(new Map());
    const view = createLevelView(stage, vault, own);
    const snowy = (x: number, z: number): boolean => vault.zones[vault.zone[cellAt(vault, x, z)]!]!.mood === 'snow';
    const made = (piece: string, role: string): boolean => meshes(layers.ground).some((m) => m.name === `${piece}:${role}`);
    const inlays = vault.props.filter((p) => p.piece.startsWith('floor_'));
    expect(inlays.some((p) => snowy(p.x, p.z))).toBe(true);
    for (const piece of new Set(inlays.map((p) => p.piece))) {
      const all = inlays.filter((p) => p.piece === piece);
      expect(made(piece, 'yard'), piece).toBe(all.some((p) => snowy(p.x, p.z)));
      expect(made(piece, 'floor'), piece).toBe(all.some((p) => !snowy(p.x, p.z)));
    }
    view.dispose();
    own.dispose();
  });
});

describe('a level whose models come late', () => {
  it('stands once it has what it asks for, also when only a station needs a late file', async () => {
    const vault = generateDungeon(1369987, 4);
    const late = (piece: KitPieceId): boolean => LATE_KIT.includes(KIT[piece].file);
    expect(vault.props.some((p) => late(p.piece as KitPieceId))).toBe(false);
    const bare = createKit(new Map(), {}, async () => null);
    await bare.need(piecesOf(vault));
    const { stage } = fakeStage();
    const view = createLevelView(stage, vault, bare);
    view.dispose();
    bare.dispose();
  });
});
