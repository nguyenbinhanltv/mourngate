import { Color, Group, type InstancedBufferGeometry, type Mesh, PerspectiveCamera } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { Rarity } from '@/game/core/ids';
import { LootView } from '@/game/render/loot-view';
import type { Stage } from '@/game/render/types';
import { offerCandles } from '@/game/sim/candles';
import { dropGlobe, dropItem, dropPotion } from '@/game/sim/loot';
import type { World } from '@/game/sim/world';
import { generateItem } from '@/game/systems/item-gen';
import { arena } from './sim-arena';

const FLOATS = 12;

function show(w: World): (name: string) => number[][] {
  const props = new Group();
  const fx = new Group();
  const view = new LootView({ layers: { props, fx }, cam: { camera: new PerspectiveCamera() } } as unknown as Pick<Stage, 'layers' | 'cam'>);
  view.sync(w, 1, 0, w.hero.x, w.hero.z);
  return (name) => {
    const g = ([...props.children, ...fx.children] as Mesh[]).find((m) => m.name === name)!.geometry as InstancedBufferGeometry;
    const all = (g.getAttribute('iA') as unknown as { data: { array: Float32Array } }).data.array;
    return Array.from({ length: g.instanceCount }, (_, i) => [...all.subarray(i * FLOATS, (i + 1) * FLOATS)]);
  };
}
const landed = (w: World): World => { w.loot.t.fill(2); return w; };

describe('what lies on the floor', () => {
  it('a globe of life and a vial are vessels of their own, one each', () => {
    const w = arena();
    dropGlobe(w, w.hero.x + 4, w.hero.z);
    dropPotion(w, w.hero.x - 4, w.hero.z);
    const read = show(landed(w));
    expect([read('loot 13').length, read('loot 14').length]).toEqual([1, 1]);
    expect([read('loot 1').length, read('loot 12').length]).toEqual([0, 0]);
  });

  it('the candles of a vigil stand, burn and have a ring that fills for him who stands by one', () => {
    const w = arena();
    expect(offerCandles(w)).toBe(true);
    w.candles.t = 3;
    w.candles.by = 1;
    w.candles.held = 0.5;
    const read = show(w);
    expect(read('loot 15')).toHaveLength(3);
    const rings = read('loot flares').filter((f) => f[7] === 6);
    expect(rings.map((f) => f[10])).toEqual([0, 0.5, 0]);
    // Red on the ground warns.
    for (const f of read('loot flares')) expect(f[5]! / f[4]!).toBeGreaterThan(0.45);
  });

  it('grave lights burn violet, one flame each, unlike the candles on the heads of the dead', () => {
    const w = arena();
    w.wisps.count = 4;
    const flames = show(w)('loot flares');
    expect(flames).toHaveLength(4);
    for (const [, , , , r, g, b] of flames) {
      const { h } = new Color(r, g, b).getHSL({ h: 0, s: 0, l: 0 });
      expect(h).toBeGreaterThan(0.65);
      expect(h).toBeLessThan(0.8);
    }
  });

  it('nothing to be taken glows in the red of a warning', () => {
    const w = arena();
    dropGlobe(w, w.hero.x + 4, w.hero.z);
    dropPotion(w, w.hero.x - 4, w.hero.z);
    for (const rarity of Object.values(Rarity)) dropItem(w, w.hero.x, w.hero.z + 4, generateItem(w.rng, 10, rarity, undefined, 0, w.hero.classId));
    const flares = show(landed(w))('loot flares');
    expect(flares.length).toBeGreaterThan(4);
    for (const [, , , , r, g, b] of flares) {
      const { h, s } = new Color(r, g, b).getHSL({ h: 0, s: 0, l: 0 });
      const red = s > 0.5 && Math.min(h, 1 - h) < 12 / 360;
      expect(red, `hue ${Math.round(h * 360)}, saturation ${s.toFixed(2)}`).toBe(false);
    }
  });
});
