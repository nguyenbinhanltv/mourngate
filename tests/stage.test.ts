import { deflateSync } from 'node:zlib';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DirectionalLight, Group, HemisphereLight, Mesh, PointLight, Scene, SpotLight } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import type { LightDef } from '@/contracts/level';
import { CAP } from '@/game/core/constants';
import { DecalRing } from '@/game/render/decals';
import { flicker, LIGHT_DEFAULTS, pickFixtures, PooledLighting, PooledLights } from '@/game/render/lights';
import { MOODS, QUALITY, ResolutionGovernor, reveal } from '@/game/render/stage';
import type { Stage } from '@/game/render/types';
import { FIXTURES, FLASHES, POOL_COL, POOL_POS, U } from '@/game/render/uniforms';
// @ts-expect-error plain JavaScript tool without types
import { LOOKS, decode, measure } from '../scripts/histogram.mjs';

const torch = (x: number, z: number): LightDef => ({ kind: 'torch', x, y: 2, z });

describe('pickFixtures', () => {
  const pick = (defs: LightDef[], hx: number, hz: number, on = new Uint8Array(defs.length), n = 2): number[] => {
    const out = new Int16Array(n);
    pickFixtures(defs, hx, hz, on, out, new Float32Array(n));
    return [...out];
  };

  it('takes the nearest fixtures in order and leaves free slots at -1', () => {
    expect(pick([torch(8, 0), torch(1, 0), torch(3, 0)], 0, 0)).toEqual([1, 2]);
    expect(pick([torch(1, 0)], 0, 0)).toEqual([0, -1]);
  });

  it('ignores fixtures whose light cannot reach the screen', () => {
    expect(pick([torch(40, 0), torch(0, -30)], 0, 0)).toEqual([-1, -1]);
  });

  it('keeps a light that is on until another one is clearly closer', () => {
    const defs = [torch(-4, 0), torch(4, 0)];
    const on = new Uint8Array([1, 0]);
    expect(pick(defs, 0.5, 0, on, 1)).toEqual([0]);
    expect(pick(defs, 1.5, 0, on, 1)).toEqual([1]);
  });
});

describe('flicker', () => {
  it('stays positive and close to 1 on average', () => {
    let sum = 0;
    let low = 9;
    let high = 0;
    for (let i = 0; i < 6000; i++) {
      const v = flicker(i / 60, 3, 0.14);
      sum += v;
      low = Math.min(low, v);
      high = Math.max(high, v);
    }
    expect(sum / 6000).toBeGreaterThan(0.95);
    expect(sum / 6000).toBeLessThan(1.02);
    expect(low).toBeGreaterThan(0.6);
    expect(high).toBeLessThan(1.2);
  });
});

describe('ResolutionGovernor', () => {
  const run = (g: ResolutionGovernor, ms: number, seconds: number): void => { for (let t = 0; t < seconds * 1000; t += ms) g.sample(ms); };

  it('drops the resolution when frames stay late and returns when they are calm', () => {
    const g = new ResolutionGovernor();
    run(g, 16.7, 5);
    expect(g.scale).toBe(1);
    run(g, 28, 1.5);
    const low = g.scale;
    expect(low).toBeLessThan(1);
    run(g, 16.7, 14);
    expect(g.scale).toBeGreaterThan(low);
  });

  it('ignores single hitches', () => {
    const g = new ResolutionGovernor();
    for (let i = 0; i < 20; i++) { g.sample(120); run(g, 16.7, 1); }
    expect(g.scale).toBe(1);
  });

  it('waits longer after every step up that did not hold', () => {
    const g = new ResolutionGovernor();
    let ups = 0;
    let last = g.scale;
    // A machine that manages only the first lower step: 60 s of play.
    for (let t = 0; t < 60000;) {
      const ms = g.scale > 0.9 ? 26 : 16.7;
      g.sample(ms);
      if (g.scale > last) ups++;
      last = g.scale;
      t += ms;
    }
    expect(ups).toBeLessThanOrEqual(4);
  });
});

describe('QUALITY', () => {
  it('never asks more of WebGL2 than of WebGPU, and less where the game chooses by itself', () => {
    for (const q of ['low', 'medium', 'high'] as const) {
      const [gpu, gl] = [QUALITY.webgpu[q], QUALITY.webgl2[q]];
      for (const k of ['scale', 'maxPixelRatio', 'ao', 'keyMap', 'heroMap', 'bloomScale'] as const) expect(gl[k], `${q} ${k}`).toBeLessThanOrEqual(gpu[k]);
    }
    expect(QUALITY.webgl2.medium.scale).toBeLessThan(0.9);
  });
});

describe('PooledLighting', () => {
  it('takes the point lights out of the shader terms and leaves every other light', () => {
    const others = [new DirectionalLight(), new SpotLight(), new HemisphereLight()];
    const node = new PooledLighting().createNode([new PointLight(), others[0]!, new PointLight(), others[1]!, others[2]!]);
    expect(node.getBuiltinLights()).toEqual(others);
    expect(node.getLights()).toHaveLength(5);
    node.setLights([others[1]!]);
    expect(node.getBuiltinLights()).toEqual([others[1]]);
  });

  it('gives dark lights no reach, so that the loop skips them', () => {
    const scene = new Scene();
    const pool = new PooledLights(scene);
    pool.setStatic([{ kind: 'brazier', x: 1, y: 1, z: 0 }]);
    pool.update(0, 0, 0, 1 / 60);
    const lit = POOL_POS.slice(0, FIXTURES + FLASHES).filter((_, i) => POOL_COL[i]!.length() > 0);
    expect(lit).toHaveLength(1);
    expect(1 / lit[0]!.w).toBeCloseTo(LIGHT_DEFAULTS.brazier.radius);
    for (let i = 0; i < FIXTURES + FLASHES; i++) if (POOL_COL[i]!.length() === 0) expect(POOL_POS[i]!.w).toBeGreaterThanOrEqual(1);
    pool.dispose();
    expect(scene.children).toHaveLength(0);
  });
});

describe('reveal', () => {
  it('shows hidden and culled objects for the precompile and puts everything back', () => {
    const root = new Group();
    const branch = new Group();
    const [seen, culled, hidden] = [new Mesh(), new Mesh(), new Mesh()];
    seen.frustumCulled = false;
    hidden.visible = false;
    branch.visible = false;
    root.add(seen, culled, branch.add(hidden));
    const flags = (): boolean[][] => [root, branch, seen, culled, hidden].map((o) => [o.visible, o.frustumCulled]);
    const before = flags();
    const back = reveal(root);
    expect(flags().every(([visible, cull]) => visible && !cull)).toBe(true);
    back();
    expect(flags()).toEqual(before);
  });
});

describe('DecalRing', () => {
  const stage = { scene: new Scene(), layers: { ground: new Group() } } as unknown as Stage;

  it('is one fixed draw that recycles its oldest slot and hides when everything has faded', () => {
    const ring = new DecalRing(stage);
    const geometry = ring.mesh.geometry as unknown as { instanceCount: number };
    expect(ring.mesh.visible).toBe(false);
    U.time.value = 10;
    for (let i = 0; i < CAP.decals + 5; i++) ring.add(i % 2 ? 'blood' : 'scorch', i, 0, 0, 1, 7);
    expect(geometry.instanceCount).toBe(CAP.decals);
    expect(ring.mesh.geometry.getAttribute('dPlace').getX(4)).toBe(CAP.decals + 4);
    U.time.value = 16.9;
    ring.update();
    expect(ring.mesh.visible).toBe(true);
    U.time.value = 17.1;
    ring.update();
    expect(ring.mesh.visible).toBe(false);
    expect(geometry.instanceCount).toBe(0);
    ring.dispose();
    expect(stage.layers.ground.children).toHaveLength(0);
  });
});

describe('looks', () => {
  it('share one structure, so any two can be mixed', () => {
    const keys = Object.keys(MOODS.snow).sort();
    expect(Object.keys(MOODS.crypt).sort()).toEqual(keys);
    expect(Object.keys(MOODS.boss).sort()).toEqual(keys);
  });

  it('have histogram targets in the reference manifest', () => {
    for (const look of ['snow', 'crypt', 'boss']) for (const k of ['p5', 'p50', 'p95', 'satMean']) expect(LOOKS[look][k]).toHaveLength(2);
  });
});

describe('histogram.mjs', () => {
  const png = (w: number, h: number, rows: number[][]): Buffer => {
    const chunk = (type: string, body: Buffer): Buffer => {
      const len = Buffer.alloc(4);
      len.writeUInt32BE(body.length);
      return Buffer.concat([len, Buffer.from(type, 'latin1'), body, Buffer.alloc(4)]);
    };
    const head = Buffer.alloc(13);
    head.writeUInt32BE(w, 0);
    head.writeUInt32BE(h, 4);
    head.set([8, 2, 0, 0, 0], 8);
    return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.from(rows.flat()))), chunk('IEND', Buffer.alloc(0))]);
  };

  it('decodes filtered PNG rows and measures luma and saturation', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mg-hist-'));
    try {
      const file = join(dir, 'a.png');
      // Row 0: raw grey 100. Row 1: "up" filter, +0 -> the same. Row 2: "sub" filter, red 200 everywhere. Row 3: "average" and row 4 "paeth" of it.
      const w = 4;
      writeFileSync(file, png(w, 5, [
        [0, ...Array(w * 3).fill(100)],
        [2, ...Array(w * 3).fill(0)],
        [1, 200, 0, 0, ...Array((w - 1) * 3).fill(0)],
        [3, 100, 0, 0, ...Array((w - 1) * 3).fill(0)],
        [4, ...Array(w * 3).fill(0)],
      ]));
      const image = decode(file);
      expect([image.w, image.h, image.ch]).toEqual([4, 5, 3]);
      expect([...image.px.subarray(12, 15)]).toEqual([100, 100, 100]);
      expect([...image.px.subarray(33, 36)]).toEqual([200, 0, 0]);
      expect([...image.px.subarray(36, 60)]).toEqual(Array(8).fill([200, 0, 0]).flat());
      const s = measure(image);
      expect(s.p75).toBe(100);
      expect(s.p25).toBe(Math.floor(200 * 0.2126));
      expect(s.satMean).toBeCloseTo(0.6, 5);
    } finally {
      rmSync(dir, { recursive: true });
    }
  });
});
