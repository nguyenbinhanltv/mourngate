import { beforeEach, describe, expect, it } from 'vitest';
import { Group, type InstancedBufferAttribute, type InstancedBufferGeometry, type Mesh } from 'three/webgpu';
import type { LevelDef } from '@/contracts/level';
import { Ev } from '@/game/core/events';
import { WaxBeat, WaxState } from '@/game/core/ids';
import { createWaxView, type WaxView } from '@/game/render/wax-view';
import { WAX } from '@/game/sim/tuning';
import { clearWax, pour } from '@/game/sim/wax';
import type { World } from '@/game/sim/world';
import { arena } from './sim-arena';

const DT = 1 / 60;

describe('the picture of the wax', () => {
  let w: World, view: WaxView, mesh: Mesh;
  const count = (): number => (mesh.geometry as InstancedBufferGeometry).instanceCount;
  /** x, z, radius and seed of picture k; then how soft, how much of it, light of its wick, how near its end. */
  const row = (k: number): number[] => ['aPool', 'aWax'].flatMap((n) => Array.from((mesh.geometry.getAttribute(n) as InstancedBufferAttribute).array.slice(k * 4, k * 4 + 4) as Float32Array));
  const frames = (seconds: number, move = true): void => {
    for (let n = 0; n < Math.round(seconds / DT); n++) {
      if (move) for (let k = 0; k < w.wax.cap; k++) w.wax.t[k] = w.wax.t[k]! - DT;
      view.update(w, DT);
      w.events.clear();
    }
  };
  beforeEach(() => {
    w = arena({ wax: [[-12, -12, 12, 12]] });
    const ground = new Group();
    view = createWaxView({ scene: new Group(), layers: { ground } } as never);
    mesh = ground.children[0] as Mesh;
    view.update(w, DT);
    w.events.clear();
  });

  it('costs nothing while no wax lies', () => {
    expect([mesh.visible, count()]).toEqual([false, 0]);
  });

  it('spreads a pool to the size that counts, and turns it', () => {
    const k = pour(w, 3, 4, 2, 9);
    frames(DT);
    expect(mesh.visible).toBe(true);
    expect(row(0)[2]).toBeLessThan(1.3);
    frames(0.4);
    expect(row(0).slice(0, 3)).toEqual([3, 4, 2]);
    expect(row(0).slice(4, 7)).toEqual([1, 1, -1]);
    w.wax.state[k] = WaxState.Set;
    frames(DT);
    expect(row(0)[4]).toBeGreaterThan(0.9);
    frames(0.4);
    expect(row(0)[4]).toBe(0);
  });

  it('lights a wick only on a lump that burns', () => {
    const k = pour(w, 0, 0, WAX.lump.r, 2, 1);
    frames(0.4);
    expect(row(0)[6]).toBeGreaterThan(0.6);
    w.wax.state[k] = WaxState.Set;
    frames(DT);
    expect(row(0)[6]).toBe(0);
  });

  it('shows a set pool that is about to go, but hides no more than half of it', () => {
    pour(w, 0, 0, 2, 2, 0, WaxState.Set);
    frames(0.5);
    expect(row(0)[7]).toBe(0);
    frames(1.4);
    expect(row(0)[7]).toBeGreaterThan(0.9);
    expect(row(0)[5]).toBeGreaterThan(0.39);
    expect(row(0)[5]).toBeLessThan(0.5);
  });

  it('lets a set pool go without coming back first', () => {
    const k = pour(w, 0, 0, 2, 1.5, 0, WaxState.Set);
    frames(0.5);
    let before = row(0)[5]!;
    for (let t = 0; t < 1.5; t += DT) {
      if (w.wax.t[k]! <= DT) w.wax.state[k] = WaxState.Off;
      frames(DT);
      if (count() === 0) break;
      expect(row(0)[5]).toBeLessThanOrEqual(before);
      expect(row(0)[7]).toBeGreaterThan(0);
      before = row(0)[5]!;
    }
    expect(count()).toBe(0);
  });

  it('draws what slows over what is firm, and what burns over both, whichever row it has', () => {
    const at = [pour(w, 1, 0, WAX.lump.r, 9, 1), pour(w, 2, 0, 2, 9), pour(w, 3, 0, 2, 9, 0, WaxState.Set), pour(w, 4, 0, 2, 9), pour(w, 5, 0, 2, 9, 0, WaxState.Set)];
    const order = (): number[] => Array.from({ length: count() }, (_, k) => row(k)[0]!);
    frames(DT);
    expect(order()).toEqual([3, 5, 2, 4, 1]);
    // What has just set or gone is out of the way at once, not when it has turned.
    w.wax.state[at[1]!] = WaxState.Set;
    w.wax.state[at[3]!] = WaxState.Off;
    frames(DT);
    expect(order()).toEqual([2, 3, 4, 5, 1]);
  });

  it('lets a pool fade that the rules have already taken away', () => {
    const k = pour(w, 0, 0, 2, 9);
    frames(0.4);
    w.wax.state[k] = WaxState.Off;
    frames(0.1);
    expect(row(0)[5]).toBeLessThan(1);
    expect(count()).toBe(1);
    frames(0.4);
    expect([mesh.visible, count()]).toEqual([false, 0]);
  });

  it('fades as well when the wax is switched off', () => {
    pour(w, 0, 0, 2, 9);
    frames(0.4);
    clearWax(w);
    w.wax.on = false;
    frames(0.5);
    expect(mesh.visible).toBe(false);
  });

  it('draws lumps together when a Clot rises from them, and leaves the others where they are', () => {
    const near = pour(w, 1, 0, WAX.lump.r, 2, 1), far = pour(w, 9, 0, WAX.lump.r, 2, 1), pool = pour(w, 0, 1, 2, 9);
    frames(0.4);
    w.wax.state[near] = w.wax.state[far] = WaxState.Off;
    w.events.push(Ev.Wax, WaxBeat.Merge, 1, 0, 0, 0, 0, 2, 3);
    frames(0.2);
    expect(row(0)[0]).toBeLessThan(0.5);
    expect(row(1)[0]).toBe(9);
    expect(row(2).slice(0, 2)).toEqual([w.wax.x[pool], w.wax.z[pool]]);
  });

  it('begins anew when a row is given to another pool, and when the place changes', () => {
    const k = pour(w, 0, 0, 2, 9);
    frames(0.5);
    w.wax.x[k] = 5;
    w.wax.state[k] = WaxState.Set;
    frames(DT);
    expect(row(0)[2]).toBeLessThan(1.4);
    expect(row(0)[4]).toBe(0);
    clearWax(w);
    view.enter({} as LevelDef);
    frames(DT);
    expect(count()).toBe(0);
  });

  it('knows where the floor keeps wax', () => {
    expect(view.keeps(1, 1)).toBe(false);
    view.enter({ wax: [[0, 0, 4, 6]] } as unknown as LevelDef);
    expect([view.keeps(1, 1), view.keeps(5, 1)]).toEqual([true, false]);
  });

  it('leaves nothing behind', () => {
    const { parent } = mesh;
    view.dispose();
    expect(parent!.children).toHaveLength(0);
  });
});
