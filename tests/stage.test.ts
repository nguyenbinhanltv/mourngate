import { spawnSync } from 'node:child_process';
import { deflateSync } from 'node:zlib';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Color, DirectionalLight, Group, HemisphereLight, Mesh, PointLight, Scene, SpotLight } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import type { LightDef } from '@/contracts/level';
import type { GameSettings } from '@/game/api';
import { CAP } from '@/game/core/constants';
import { Ev } from '@/game/core/events';
import { EnemyType } from '@/game/core/ids';
import { CAMERA } from '@/game/render/camera';
import { type DecalKind, DecalRing } from '@/game/render/decals';
import { flicker, LIGHT_DEFAULTS, pickFixtures, PooledLighting, PooledLights } from '@/game/render/lights';
import { MOODS, QUALITY, ResolutionGovernor, reveal } from '@/game/render/stage';
import type { Stage } from '@/game/render/types';
import { FIXTURES, FLASHES, POOL_COL, POOL_POS, U } from '@/game/render/uniforms';
import { createNight } from '@/game/sim/night';
import { NIGHT } from '@/game/sim/tuning';
import { buildMourngate } from '@/game/systems/levels/mourngate';
import { createStats } from '@/game/systems/stats';
import { Views } from '@/game/views';
import { arena } from './sim-arena';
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

  it('dims flashes with the setting, and no lamp', () => {
    const peak = (flashes: number): [flash: number, lamp: number] => {
      U.flashes.value = flashes;
      const pool = new PooledLights(new Scene());
      pool.setStatic([{ kind: 'brazier', x: 1, y: 1, z: 0 }]);
      pool.flash(0, 1, 0, 0xffffff, 40, 6, 0.4);
      pool.update(0, 0, 0, 1 / 60);
      const sum = (from: number, to: number): number => POOL_COL.slice(from, to).reduce((a, c) => a + c.x, 0);
      const seen: [number, number] = [sum(FIXTURES, FIXTURES + FLASHES), sum(0, FIXTURES)];
      U.flashes.value = 1;
      pool.dispose();
      return seen;
    };
    const [full, soft] = [peak(1), peak(0.25)];
    expect(soft[0] / full[0]).toBeCloseTo(0.25);
    expect(soft[1]).toBeCloseTo(full[1]);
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

  it('breaks stone in lines that thin out, in four pictures that differ', () => {
    const marks = new DecalRing(stage);
    const { map } = (marks as unknown as { atlas: { map: { image: { data: Uint8Array; width: number; height: number } } } }).atlas;
    const { data, width, height } = map.image;
    const cell = width / 4;
    expect(height).toBe(cell * 6);
    const pictures = [0, 1, 2, 3].map((k) => {
      /** Share of open crack in three rings from the middle out, and the farthest point of one. */
      const open = [0, 0, 0];
      const all = [0, 0, 0];
      let reach = 0;
      for (let y = 0; y < cell; y++) for (let x = 0; x < cell; x++) {
        const r = Math.hypot(((x + 0.5) / cell) * 2 - 1, ((y + 0.5) / cell) * 2 - 1);
        if (r >= 0.96) { expect(data[((cell * 4 + y) * width + k * cell + x) * 4]).toBeLessThan(128); continue; }
        const ring = Math.min(2, Math.floor(r / 0.32));
        all[ring]!++;
        if (data[((cell * 4 + y) * width + k * cell + x) * 4]! > 128) { open[ring]!++; reach = Math.max(reach, r); }
      }
      return { shares: open.map((n, i) => n / all[i]!), reach };
    });
    for (const { shares: [near, middle, far], reach } of pictures) {
      expect(near).toBeGreaterThan(0.08);
      // The plates between the lines stay whole.
      expect(near).toBeLessThan(0.4);
      expect(near! / middle!).toBeGreaterThan(1.5);
      expect(middle! / far!).toBeGreaterThan(1.3);
      expect(reach).toBeGreaterThan(0.75);
    }
    expect(new Set(pictures.map((p) => p.shares.join())).size).toBe(4);
    marks.dispose();
  });

  it('spills blood that is thin at the rim and stands in the middle, in four pictures that differ', () => {
    const marks = new DecalRing(stage);
    const { map } = (marks as unknown as { atlas: { map: { image: { data: Uint8Array; width: number } } } }).atlas;
    const { data, width } = map.image;
    const cell = width / 4;
    /** Of what is wet: how much is a thin film, how much a pool, and how long the outline is for its area (a disc has 1). */
    const wet = (row: number, k: number): { film: number; pool: number; ragged: number; reach: number } => {
      const at = (x: number, y: number): number => (x < 0 || y < 0 || x >= cell || y >= cell ? 0 : data[((cell * row + y) * width + k * cell + x) * 4]! / 255);
      let [all, film, pool, edge, reach] = [0, 0, 0, 0, 0];
      for (let y = 0; y < cell; y++) for (let x = 0; x < cell; x++) {
        const m = at(x, y);
        if (m < 0.5) continue;
        all++;
        reach = Math.max(reach, Math.hypot(((x + 0.5) / cell) * 2 - 1, ((y + 0.5) / cell) * 2 - 1));
        if (m < 0.75) film++;
        if (m > 0.85) pool++;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) if (at(x + dx, y + dy) < 0.5) edge++;
      }
      return { film: film / all, pool: pool / all, ragged: edge / 4 / Math.sqrt((all * 4) / Math.PI), reach };
    };
    const now = [0, 1, 2, 3].map((k) => wet(5, k));
    for (const { film, pool, ragged, reach } of now) {
      // The blots before had 0.13 of film, 0.82 of pool and an outline of 5.
      expect(film).toBeGreaterThan(0.3);
      expect(pool).toBeGreaterThan(0.3);
      expect(ragged).toBeGreaterThan(6.5);
      expect(reach).toBeLessThan(0.99);
    }
    expect(new Set(now.map((n) => n.film)).size).toBe(4);
    marks.dispose();
  });

  it('tells the floor what lies on it: blood and wax soak and set, only fire has embers', () => {
    const ring = new DecalRing(stage);
    const sort = (kind: DecalKind): number => {
      ring.clear();
      ring.add(kind, 0, 0, 0, 1, 5);
      return ring.mesh.geometry.getAttribute('dLook').getZ(0);
    };
    expect([sort('blood'), sort('streak'), sort('wax')]).toEqual([-1, -1, -2]);
    expect(sort('scorch')).toBe(1);
    for (const kind of ['frost', 'crack', 'ash', 'slime'] as const) expect(sort(kind)).toBe(0);
    ring.dispose();
  });
});

describe('looks', () => {
  it('share one structure, so any two can be mixed', () => {
    const keys = Object.keys(MOODS.snow).sort();
    expect(Object.keys(MOODS.crypt).sort()).toEqual(keys);
    expect(Object.keys(MOODS.boss).sort()).toEqual(keys);
  });

  it('light the sky as the recipes of the reference do', () => {
    const recipes = new Map<string, { target: { color: string; intensity: number }; tolerance: string }>();
    (function collect(node: unknown): void {
      if (node === null || typeof node !== 'object') return;
      const { id } = node as { id?: string };
      if (id?.endsWith('-hemisphere')) recipes.set(id, node as never);
      Object.values(node).forEach(collect);
    })(JSON.parse(readFileSync('docs/reference-manifest.json', 'utf8')));
    for (const zone of ['snow', 'crypt', 'boss'] as const) {
      const { target, tolerance } = recipes.get(`${zone}-hemisphere`)!;
      const { sky, hemiI, key, keyI } = MOODS[zone];
      const have = sky.clone().multiplyScalar(hemiI);
      // Only the snow recipe lets a weak light from one side stand for a part of the sky.
      if (zone === 'snow') have.add(key.clone().multiplyScalar(keyI));
      const want = new Color(target.color).multiplyScalar(target.intensity);
      for (const c of ['r', 'g', 'b'] as const) expect(Math.abs(have[c] / want[c] - 1) * 100, `${zone} ${c}`).toBeLessThanOrEqual(parseFloat(tolerance));
    }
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

describe('screen.mjs', () => {
  it.each(['zones,nonsense', ''])('stops at an unknown part before it asks for a browser: "%s"', (parts) => {
    const r = spawnSync(process.execPath, ['scripts/parity/screen.mjs', '--only', parts], { encoding: 'utf8' });
    expect(r.status).toBe(64);
    expect(r.stderr).toContain(`no part "${parts.replace('zones,', '')}"`);
  });
});

describe('Views', () => {
  interface Bench { views: Views; framing: number[]; sets: string[]; hurt: number[]; edges: string[]; dark: number[]; shakes: number[]; cleared: () => number }
  const bench = (): Bench => {
    const framing: number[] = [];
    const sets: string[] = [];
    const hurt: number[] = [];
    const edges: string[] = [];
    const dark: number[] = [];
    const shakes: number[] = [];
    let blood = true;
    let cleared = 0;
    const setBlood = (on: boolean): boolean => on !== blood && ((blood = on), true);
    const quiet = { setBlood, clear: () => void cleared++, update() {}, onEvents() {}, sync() {}, setHover() {}, setMix() {}, setColours: (s: string) => sets.push(s), setVeil() {}, lacks: (type: number) => type === EnemyType.Hauler, hero: { x: 0, z: 0 }, cursor: { hoverEnemy: -1 } };
    const cam = { setFraming: (v: number) => framing.push(v), update() {}, shake: (v: number) => shakes.push(v), snap() {}, setShakeScale() {} };
    const stage = { cam, backend: 'webgpu', quality: 'high', render() {}, setHurt: (v: number) => hurt.push(v), setWarnings: (s: string) => edges.push(s), setDeath() {}, setVeil: (v: number) => dark.push(v), setMood() {}, setQuality() {} };
    const make = Views as unknown as new (...parts: unknown[]) => Views;
    return { views: new make(stage, null, null, quiet, quiet, quiet, quiet, quiet, quiet, quiet, quiet), framing, sets, hurt, edges, dark, shakes, cleared: () => cleared };
  };

  it('steps back for the boss in the frame in which he appears, and comes closer when he is gone', () => {
    const { views, framing } = bench();
    const w = arena();
    for (let k = 0; k < 20; k++) views.frame(w, 1, 1 / 60, 1, false);
    expect(framing.at(-1)).toBe(CAMERA.framing.normal);
    // Whatever is left of the quarter second between two looks around.
    for (let wait = 0; wait < 15; wait += 4) {
      for (let k = 0; k < wait; k++) views.frame(w, 1, 1 / 60, 1, false);
      w.boss = 0;
      views.frame(w, 1, 1 / 60, 1, false);
      expect(framing.at(-1)).toBe(CAMERA.framing.boss);
      w.boss = -1;
      views.frame(w, 1, 1 / 60, 1, false);
      expect(framing.at(-1)).toBe(CAMERA.framing.normal);
    }
  });

  it('goes dark with the night and comes back out of it in another world', () => {
    const { views, framing, dark, shakes, cleared } = bench();
    const w = createNight(buildMourngate(), createStats(), 0, 1);
    const n = w.director.night!;
    const look = (): void => { for (let k = 0; k < 20; k++) views.frame(w, 1, 1 / 60, 1, false); };
    look();
    expect([framing.at(-1), dark.at(-1)]).toEqual([CAMERA.framing.normal, 0]);
    Object.assign(n, { stroke: 1, bell: 0 });
    w.events.push(Ev.Toll, 1);
    look();
    expect(framing.at(-1)).toBe(CAMERA.framing.elite);
    expect(shakes[0]).toBe(2);
    Object.assign(n, { stroke: 3, bell: NIGHT.black });
    look();
    expect([framing.at(-1), dark.at(-1)]).toEqual([CAMERA.framing.camp, 1]);
    const before = cleared();
    const day = arena();
    views.change(day);
    expect(cleared()).toBeGreaterThan(before);
    views.frame(day, 1, 0, 1, false);
    expect(dark.at(-1)).toBe(1);
    for (let k = 0; k < 31; k++) views.frame(day, 1, 1 / 60, 1, false);
    expect(dark.at(-1)).toBe(0);
  });

  it('says whose models are there', () => {
    expect(bench().views.bodies & 0b1111).toBe(0b1111 & ~(1 << EnemyType.Hauler));
  });

  it('breaks the floor open and lets it burn for Osmund, never under the web of Wystan', () => {
    const heat = (type: number): number => {
      const { views } = bench();
      const w = arena();
      w.boss = 0;
      w.enemies.type[0] = type;
      w.enemies.phase[0] = 2;
      for (let k = 0; k < 300; k++) views.frame(w, 1, 1 / 60, 1, false);
      return U.bossPhase.value;
    };
    expect(heat(EnemyType.Boss)).toBeCloseTo(2, 1);
    expect(heat(EnemyType.Wright)).toBe(0);
  });

  it('hands the settings of the picture on at once', () => {
    const { views, sets, edges } = bench();
    const settings = { shake: 1, quality: 'high', warnings: 'clear', flashes: 0.3, blood: true } as GameSettings;
    views.settings(settings);
    expect([sets.at(-1), edges.at(-1), U.flashes.value]).toEqual(['clear', 'clear', 0.3]);
    views.settings({ ...settings, warnings: 'ember', flashes: 1 });
    expect([sets.at(-1), edges.at(-1), U.flashes.value]).toEqual(['ember', 'ember', 1]);
  });

  it('takes the blood off the ground when the player wants none, once and not with every other setting', () => {
    const { views, cleared } = bench();
    const settings = { shake: 1, quality: 'high', warnings: 'clear', flashes: 1, blood: true } as GameSettings;
    for (const [blood, times] of [[true, 0], [false, 1], [false, 1], [true, 2]] as const) {
      views.settings({ ...settings, blood });
      expect(cleared()).toBe(times);
    }
  });

  it('flashes the edge less on a blow when the player wants less flashing, but still warns of low life', () => {
    const edge = (flashes: number, life: number, blow: number): number => {
      const { views, hurt } = bench();
      const w = arena();
      U.flashes.value = flashes;
      w.hero.hp = w.stats.maxHp * life;
      if (blow) w.events.push(Ev.HeroHit, 0, 0, 0, 0, 0, 0, w.stats.maxHp * blow);
      views.frame(w, 1, 0, 1, false);
      return hurt.at(-1)!;
    };
    try {
      expect(edge(1, 0.9, 0.3)).toBeCloseTo(0.48);
      expect(edge(0.15, 0.9, 0.3)).toBeCloseTo(0.072);
      expect(edge(0.15, 0.05, 0)).toBeGreaterThan(0.4);
    } finally {
      U.flashes.value = 1;
    }
  });
});
