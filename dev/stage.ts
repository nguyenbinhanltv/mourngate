// Grading bench: three looks with stand-in albedos of the Blender kit (tools/blender/mg/materials.py).
// ?mood=snow|crypt|boss &gl=1 &q=low &walk=1 (hero walks) &enemies=40 &decals=1 &weather=0 &fx=1 (glow test) &lights=0
// &flat=0.55: an empty plain floor of that linear albedo, for comparison with the fitted recipe.
import {
  BoxGeometry, BufferGeometry, CapsuleGeometry, Color, ConeGeometry, CylinderGeometry, type DirectionalLight, DynamicDrawUsage, Float32BufferAttribute, GPUTimer, IcosahedronGeometry, InstancedMesh, Lighting, Matrix4, Mesh,
  MeshStandardNodeMaterial, PlaneGeometry, Quaternion, Vector3, type Node,
} from 'three/webgpu';
import { color, cross, dFdx, dFdy, float, floor, fract, hash, max, mix, normalView, positionView, positionWorld, smoothstep, texture, vec2 } from 'three/tsl';
import { NOISE, U } from '@/game/render/uniforms';
import { DecalRing, type DecalKind } from '@/game/render/decals';
import { createWeather, type WeatherKind } from '@/game/render/weather';
import type { LightDef } from '@/contracts/level';
import { Rng } from '@/game/core/rng';
import { createStage } from '@/game/render/stage';
import { bench } from './harness';

type F = Node<'float'>;
/** Normal from a procedural height in metres, by screen derivatives. */
const relief = (h: F): Node<'vec3'> => {
  const px = dFdx(positionView);
  const py = dFdy(positionView);
  const r1 = cross(py, normalView);
  const r2 = cross(normalView, px);
  const det = px.dot(r1);
  return normalView.mul(det.abs()).sub(r1.mul(dFdx(h)).add(r2.mul(dFdy(h))).mul(det.sign())).normalize();
};
const c3 = (hex: number): Node<'vec3'> => color(hex) as unknown as Node<'vec3'>;
const look = (new URLSearchParams(location.search).get('mood') ?? 'crypt') as 'snow' | 'crypt' | 'boss';
if (!new URLSearchParams(location.search).has('bare')) history.replaceState(null, '', `${location.pathname}${location.search}${location.search ? '&' : '?'}bare=1`);
const { stage, query, hero, onFrame } = await bench();
const rng = new Rng(42);
const home = { ...hero };

const n = (s: number, k: 'r' | 'g' | 'b' = 'r'): F => texture(NOISE, positionWorld.xz.add(positionWorld.y).mul(s))[k];
const ALBEDO = { snow: 0xb3b5b2, crypt: 0x6a6858, boss: 0x454c4a } as const;
const WALL = { snow: 0x454c4a, crypt: 0x6a6858, boss: 0x2b3a37 } as const;

const flat = Number(query.get('flat') ?? 0);
/** Stone with joints, tone variation per tile, stains and worn gloss. */
const ground = new MeshStandardNodeMaterial();
{
  const p = positionWorld.xz;
  if (flat) {
    ground.colorNode = float(flat);
    ground.roughnessNode = float(1);
  } else if (look === 'snow') {
    const drift = n(0.05).mul(0.6).add(n(0.21, 'g').mul(0.4));
    const dirt = smoothstep(float(0.56), float(0.68), n(0.085, 'g').mul(0.7).add(n(0.4, 'b').mul(0.3)));
    const base = mix(c3(0x8b9496), c3(0xcfd0cb), drift);
    ground.colorNode = mix(base, c3(0x4b4338), dirt.mul(0.8));
    ground.roughnessNode = float(0.8);
    ground.normalNode = relief(drift.mul(0.55).add(n(0.35, 'b').mul(0.16)).add(n(1.3, 'b').mul(0.05)));
  } else {
    const size = look === 'crypt' ? 0.75 : 1;
    const q = vec2(p.x.add(p.y), p.x.sub(p.y)).mul(0.7071).div(size);
    const cell = floor(q);
    const tone = hash(cell.x.mul(17.3).add(cell.y.mul(131.7)));
    const e = fract(q).sub(0.5).abs();
    const joint = smoothstep(float(0.47), float(0.492), max(e.x, e.y));
    const stain = n(0.07).mul(0.8).add(n(0.33, 'b').mul(0.4)).add(0.45);
    ground.colorNode = c3(ALBEDO[look]).mul(tone.mul(0.4).add(0.8)).mul(stain).mul(joint.mul(0.8).oneMinus());
    const wet = smoothstep(float(0.5), float(0.68), n(0.11, 'g').add(U.wetness.mul(0.15)));
    ground.roughnessNode = mix(float(0.86), float(look === 'boss' ? 0.18 : 0.3), wet);
    ground.normalNode = relief(joint.mul(-0.012).add(tone.mul(0.006)).add(n(0.8, 'b').mul(0.03)).add(n(3.1, 'b').mul(0.006)));
  }
}
const stone = new MeshStandardNodeMaterial({ roughness: 0.86 });
stone.colorNode = c3(WALL[look]).mul(n(0.4).mul(0.7).add(n(1.9, 'b').mul(0.5)).add(0.4));
stone.normalNode = relief(n(1.1, 'b').mul(0.05));
const flesh = new MeshStandardNodeMaterial({ color: 0x4b4740, roughness: 0.75 });
const steel = new MeshStandardNodeMaterial({ color: 0xa89f8a, roughness: 0.55, metalness: 0.3 });
const flame = new MeshStandardNodeMaterial({ color: 0x000000, emissive: new Color(1, 0.42, 0.1), emissiveIntensity: 9 });

const add = (g: BufferGeometry, m: MeshStandardNodeMaterial, x: number, z: number, y = 0, rot = 0, layer: 'ground' | 'props' | 'actors' = 'props'): Mesh => {
  const o = new Mesh(g, m);
  o.position.set(x, y, z);
  o.rotation.y = rot;
  o.castShadow = layer !== 'ground';
  o.receiveShadow = true;
  stage.layers[layer].add(o);
  return o;
};
// Ground with a cliff at x > 11, so drops are visible at the right edge of the default view.
add(new PlaneGeometry(71, 90).rotateX(-Math.PI / 2), ground, -24.5, 0, 0, 0, 'ground');
add(new BoxGeometry(3, 9, 90), stone, 9.7, 0, -4.55);

const pillar = new CylinderGeometry(0.75, 0.75, 6, 12).translate(0, 3, 0);
const plinth = new CylinderGeometry(1.15, 1.25, 0.9, 8).translate(0, 0.45, 0);
const pillars: [number, number][] = look === 'crypt' ? [[-6.5, -6], [6.5, -6], [-6.5, 0.4], [6.5, 0.4], [-6.5, 6.8], [6.5, 6.8]] : look === 'boss' ? [[-9, -7], [7.5, -7.5], [-9.5, 4.8]] : [[-8.5, -7], [-9.5, 4.5]];
for (const [x, z] of pillars) { add(pillar, stone, x, z); add(plinth, stone, x, z); }
for (let i = 0; i < 4; i++) add(new BoxGeometry(4, 5, 0.6).translate(0, 2.5, 0), stone, -12 + i * 4, look === 'snow' ? -13 : -10.5);
for (let i = 0; i < 7; i++) add(new BoxGeometry(2.2, 0.9, 0.55).translate(0, 0.45, 0), stone, rng.range(-8, 8), rng.range(-8, 4.5), 0, rng.range(0, 3));
for (let i = 0; i < 40; i++) add(new IcosahedronGeometry(rng.range(0.08, 0.38), 0), stone, rng.range(-12, 10), rng.range(-10, 6), 0.05, rng.range(0, 6));

const heroMesh = add(new CapsuleGeometry(0.33, 1.2, 6, 16).translate(0, 0.95, 0), steel, 0, 0, 0, 0, 'actors');
const blade = add(new BoxGeometry(0.09, 1.6, 0.03).translate(0.55, 0.9, 0.2), steel, 0, 0, 0, 0, 'actors');

/** A thin hunched figure: torso, head, legs and arms, one geometry. */
function figure(): BufferGeometry {
  const parts: BufferGeometry[] = [new CapsuleGeometry(0.2, 0.55, 3, 8).translate(0, 1.05, 0), new IcosahedronGeometry(0.14, 1).translate(0, 1.55, 0.1)];
  for (const s of [-1, 1]) parts.push(new CylinderGeometry(0.06, 0.05, 0.85, 5).rotateZ(s * 0.12).translate(s * 0.16, 0.42, 0), new CylinderGeometry(0.045, 0.035, 0.9, 5).rotateX(-0.7).rotateZ(s * 0.35).translate(s * 0.36, 0.98, 0.25));
  const pos: number[] = [];
  const nor: number[] = [];
  for (const g of parts) {
    const f = g.index ? g.toNonIndexed() : g;
    pos.push(...(f.getAttribute('position').array as Float32Array));
    nor.push(...(f.getAttribute('normal').array as Float32Array));
  }
  const out = new BufferGeometry();
  out.setAttribute('position', new Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new Float32BufferAttribute(nor, 3));
  return out;
}
const count = flat ? 0 : Number(query.get('enemies') ?? 12);
if (flat) for (const o of stage.layers.props.children) o.visible = false;
const crowd = new InstancedMesh(figure(), flesh, Math.max(1, count));
crowd.count = count;
crowd.instanceMatrix.setUsage(DynamicDrawUsage);
crowd.castShadow = crowd.receiveShadow = true;
crowd.frustumCulled = false;
stage.layers.actors.add(crowd);
const m4 = new Matrix4();
const q4 = new Quaternion();
const up = new Vector3(0, 1, 0);
const one = new Vector3(1, 1, 1);
for (let i = 0; i < count; i++) {
  const a = i * 2.4;
  const r = 2 + (i % 13) * 0.55;
  crowd.setMatrixAt(i, m4.compose(new Vector3(home.x + Math.cos(a) * r * 1.25, 0, home.z + Math.sin(a) * r), q4.setFromAxisAngle(up, -a - Math.PI / 2), one));
}

const lights: LightDef[] = [];
const fire = (kind: 'brazier' | 'torch' | 'candles', x: number, y: number, z: number): void => {
  lights.push({ kind, x, y: y + 0.25, z });
  const s = kind === 'candles' ? 0.045 : kind === 'torch' ? 0.09 : 0.16;
  for (let i = 0; i < (kind === 'candles' ? 6 : 1); i++) {
    const f = add(new ConeGeometry(s, s * 3.4, 8).translate(0, s * 1.7, 0), flame, x + (i ? rng.range(-0.25, 0.25) : 0), z + (i ? rng.range(-0.15, 0.15) : 0), y - (i ? rng.range(0, 0.1) : 0));
    f.castShadow = false;
  }
  if (kind === 'brazier') add(new CylinderGeometry(0.35, 0.2, 1.1, 10).translate(0, -0.55, 0), stone, x, z, y);
};
if (query.get('lights') !== '0' && !flat) {
  if (look === 'crypt') {
    fire('brazier', -4.6, 1.2, -5.4);
    fire('brazier', 4.4, 1.2, -5.6);
    fire('candles', -5.2, 0.95, 0.9);
    fire('candles', 5.3, 0.95, 0.2);
    fire('torch', -5.4, 2.2, 6.2);
    lights.push({ kind: 'moonshaft', x: 1.5, y: 3.2, z: -7.5 });
  } else if (look === 'snow') {
    fire('torch', -7.4, 2.2, -6.2);
    fire('torch', 5.8, 1.9, -9.2);
  } else {
    fire('candles', -7.7, 0.95, -6.2);
    lights.push({ kind: 'crystal', x: 6, y: 1.6, z: -6 });
  }
}
stage.lights.setStatic(lights);

if (query.get('fx') === '1') {
  const ring = add(new CylinderGeometry(2.4, 2.4, 0.05, 64, 1, true), new MeshStandardNodeMaterial({ color: 0, emissive: new Color(1, 0.75, 0.4), emissiveIntensity: 6 }), 0, 0, 0.1);
  ring.castShadow = false;
  const bolt = add(new CylinderGeometry(0.1, 0.1, 4, 8), new MeshStandardNodeMaterial({ color: 0, emissive: new Color(0.6, 0.8, 1), emissiveIntensity: 14 }), 3, -1, 2);
  bolt.castShadow = false;
  onFrame((_, t) => { if (t % 1.2 < 0.02) stage.lights.flash(3, 1, -1, 0x9fc4ff, 60, 9, 0.35); });
}

const decals = new DecalRing(stage);
if (query.get('decals')) {
  const kinds: DecalKind[] = ['blood', 'streak', 'scorch', 'frost', 'crack', 'ash', 'slime', 'wax'];
  const life = Number(query.get('life') ?? 60);
  if (query.get('decals') === 'sheet') kinds.forEach((k, i) => [0, 1].forEach((j) => decals.add(k, home.x - 5.6 + (i % 4) * 3.7, home.z - 5 + Math.floor(i / 4) * 5.4 + j * 2.7, Math.PI / 2, 1.3, life)));
  else for (let i = 0; i < 60; i++) decals.add(kinds[i % (look === 'snow' ? 5 : 8)]!, home.x + rng.range(-9, 9), home.z + rng.range(-7, 5), rng.range(0, 6), rng.range(0.6, 1.6), life);
}
const weather = query.get('weather') === '0' ? null : createWeather(stage);
const force = query.get('force');
if (weather && force) weather.set(force as WeatherKind, 1);
onFrame((dt, t) => {
  if (query.get('walk') === '1') {
    hero.x = home.x + Math.sin(t * 0.9) * 4;
    hero.z = home.z + Math.sin(t * 0.55) * 3;
  }
  heroMesh.position.set(hero.x, 0, hero.z);
  blade.position.copy(heroMesh.position);
  weather?.update(dt);
  decals.update();
});

/**
 * GPU milliseconds per frame. Renders BATCH frames per animation frame, so the GPU leaves its idle clock, and takes the
 * median. `variants` run interleaved: name -> [switch on, switch off].
 */
const BATCH = 4;
const cost = async (rounds: number, variants: Record<string, [() => void, () => void]> = {}): Promise<Record<string, unknown>> => {
  const { renderer } = stage;
  await renderer.setAnimationLoop(null);
  renderer.frameAutoUpdate = false;
  const timer = new GPUTimer(renderer);
  const list: [string, () => void, () => void][] = [['base', () => {}, () => {}], ...Object.entries(variants).map(([k, [on, off]]) => [k, on, off] as [string, () => void, () => void])];
  const gpu = list.map(() => [] as number[]);
  const cpu: number[] = [];
  let draws = 0;
  let tris = 0;
  for (let r = 0; r < rounds; r++) {
    for (const [v, [, on, off]] of list.entries()) {
      on();
      // The first batch after a switch may compile or allocate.
      for (let pass = 0; pass < 3; pass++) {
        await new Promise(requestAnimationFrame);
        timer.begin();
        const t0 = performance.now();
        for (let k = 0; k < BATCH; k++) {
          renderer.updateFrame(0.016);
          weather?.update(0.016);
          stage.cam.update(hero.x, hero.z, 0, 0, 0.016);
          stage.render(0.016);
        }
        if (pass > 0 && v === 0) cpu.push((performance.now() - t0) / BATCH);
        if (v === 0) { draws = renderer.info.render.drawCalls; tris = renderer.info.render.triangles; }
        let done = false;
        const pending = timer.end().finally(() => { done = true; });
        // Timestamps are read back when a frame closes, one readback at a time, and nothing else closes frames here.
        while (!done) { renderer.updateFrame(0); await new Promise(requestAnimationFrame); }
        const t = await pending;
        if (t && pass > 0 && r > 0) gpu[v]!.push(t.delta / BATCH);
      }
      off();
    }
  }
  renderer.frameAutoUpdate = true;
  // Other programs share the GPU of this machine: the lower quartile is closest to the undisturbed cost.
  const mid = (v: number[]): number => +(v.sort((a, b) => a - b)[v.length >> 2] ?? -1).toFixed(2);
  const base = mid(gpu[0]!);
  const out: Record<string, unknown> = { backend: stage.backend, size: `${renderer.domElement.width}x${renderer.domElement.height}`, gpu: base, cpu: mid(cpu), draws, tris };
  for (let v = 1; v < list.length; v++) out[list[v]![0]] = +(mid(gpu[v]!) - base).toFixed(2);
  const i = stage.info();
  return { ...out, mb: Math.round(i.memoryMb), textures: i.textures, geometries: i.geometries, programs: i.programs };
};
/**
 * When each render pass of a frame ends on the GPU, milliseconds after the frame's first pass began, and the step from
 * the pass before. Passes overlap on this GPU (vertex work starts early), so only the ends can be compared.
 */
const passes = async (): Promise<string[]> => {
  const { renderer } = stage;
  const draw = renderer.render.bind(renderer);
  const seen = new Map<string, number[]>();
  let frame: { start: number; ends: [string, number][]; open: number } | null = null;
  let on = false;
  const close = (f: NonNullable<typeof frame>): void => {
    for (const [k, end] of f.ends) (seen.get(k) ?? seen.set(k, []).get(k)!).push(end - f.start);
  };
  let depth = 0;
  renderer.render = ((scene, camera) => {
    if (!on) { draw(scene, camera); return; }
    const t = renderer.getRenderTarget();
    const map = t?.textures[0] ?? t?.depthTexture;
    if (depth === 0 && !t) frame = { start: Infinity, ends: [], open: 0 };
    const f = frame;
    const label = t ? `${map?.name ?? ''} ${t.width}x${t.height}${f ? ` #${f.open}` : ''}` : 'canvas';
    const timer = new GPUTimer(renderer);
    if (f) f.open++;
    depth++;
    timer.begin();
    draw(scene, camera);
    depth--;
    void timer.end().then((r) => {
      if (!f || !r || r.start === null || r.end === null) return;
      f.start = Math.min(f.start, r.start);
      f.ends.push([label, r.end]);
      if (--f.open === 0) close(f);
    });
  }) as typeof renderer.render;
  await new Promise((r) => setTimeout(r, 300));
  on = true;
  await new Promise((r) => setTimeout(r, 2500));
  on = false;
  await new Promise((r) => setTimeout(r, 500));
  const rows = [...seen].map(([k, v]) => [k, v.sort((x, y) => x - y)[v.length >> 2]!, v.length] as const).sort((x, y) => x[1] - y[1]);
  return rows.map(([k, end, n], i) => `${end.toFixed(2)} (+${(end - (rows[i - 1]?.[1] ?? 0)).toFixed(2)}) ${k} x${n}`);
};
const named = (name: string) => stage.scene.getObjectByName(name) as unknown as { visible: boolean; shadow: { autoUpdate: boolean } };
const g = window as unknown as Record<string, unknown>;
g.__cost = () => cost(12);
g.__passes = passes;
g.__ab = () => cost(6, {
  'without decals': [() => { decals.mesh.parent!.remove(decals.mesh); }, () => { stage.layers.ground.add(decals.mesh); }],
  'without weather': [() => { stage.layers.fx.visible = false; }, () => { stage.layers.fx.visible = true; }],
  'hero shadow frozen': [() => { named('hero light').shadow.autoUpdate = false; }, () => { named('hero light').shadow.autoUpdate = true; }],
  'key shadow frozen': [() => { named('key light').shadow.autoUpdate = false; }, () => { named('key light').shadow.autoUpdate = true; }],
});
/** Canvas pixels after a few still frames. */
const grab = async (): Promise<Uint8ClampedArray> => {
  for (let i = 0; i < 4; i++) { await new Promise(requestAnimationFrame); stage.renderer.updateFrame(0); stage.render(0); }
  const { width, height } = stage.renderer.domElement;
  const c = new OffscreenCanvas(width, height).getContext('2d')!;
  c.drawImage(stage.renderer.domElement, 0, 0);
  return c.getImageData(0, 0, width, height).data;
};
/** Mean of `a`, mean difference and share of values that differ by more than 6 of 255. */
const difference = (a: Uint8ClampedArray, b: Uint8ClampedArray): { level: number; mean: number; share: number } => {
  let sum = 0;
  let far = 0;
  for (let i = 0; i < a.length; i++) { const d = Math.abs(a[i]! - b[i]!); sum += d; if (d > 6) far++; }
  return { level: Math.round(a.reduce((m, v) => m + v, 0) / a.length), mean: +(sum / a.length).toFixed(3), share: +(far / a.length).toFixed(5) };
};
/** Clustered light lists against one unrolled term per light: cost and picture. Every switch rebuilds all materials. */
g.__lighting = async () => {
  const { renderer } = stage;
  const lists = renderer.lighting;
  const [on, off] = [() => { renderer.lighting = new Lighting(); }, () => { renderer.lighting = lists; }];
  const times = await cost(3, { 'unrolled lights': [on, off] });
  const a = await grab();
  const noise = difference(a, await grab());
  on();
  const b = await grab();
  off();
  return { ...times, difference: difference(a, b), noise };
};
/** Where a fixed point of the world falls inside a texel of the key shadow while the hero walks: must not change. */
g.__swim = () => {
  const { shadow } = stage.scene.getObjectByName('key light') as DirectionalLight;
  const p = new Vector3();
  let worst = 0;
  let first: Vector3 | null = null;
  for (let i = 0; i < 200; i++) {
    hero.x = home.x + i * 0.0137;
    hero.z = home.z + i * 0.0211;
    U.hero.value.set(hero.x, 0, hero.z);
    stage.cam.update(hero.x, hero.z, 0, 0, 0.016);
    stage.renderer.updateFrame(0.016);
    stage.render(0.016);
    p.set(1, 0, 1).applyMatrix4(shadow.camera.matrixWorldInverse).applyMatrix4(shadow.camera.projectionMatrix);
    p.set(((p.x + 1) / 2) * shadow.mapSize.x, ((p.y + 1) / 2) * shadow.mapSize.y, 0);
    first ??= p.clone();
    for (const k of ['x', 'y'] as const) { const d = p[k] - first[k]; worst = Math.max(worst, Math.abs(d - Math.round(d))); }
  }
  return { worstTexelDrift: +worst.toFixed(4), texelsMoved: [Math.round(p.x - first!.x), Math.round(p.y - first!.y)] };
};
/** Renderer memory of three stages created one after the other in this page. */
g.__memory = async () => {
  await stage.renderer.setAnimationLoop(null);
  const out: object[] = [];
  for (let i = 0; i < 3; i++) {
    const canvas = document.createElement('canvas');
    const s = await createStage(canvas, { forceWebGL: query.get('gl') === '1' });
    s.resize(640, 360);
    const w = createWeather(s);
    const d = new DecalRing(s);
    const floor = new Mesh(new PlaneGeometry(40, 40).rotateX(-Math.PI / 2), new MeshStandardNodeMaterial({ color: 0x555555 }));
    s.layers.ground.add(floor);
    d.add('blood', 0, 0, 0, 1, 60);
    s.lights.setStatic([{ kind: 'torch', x: 1, y: 2, z: 0 }]);
    s.cam.snap(0, 0);
    await s.precompile();
    for (let k = 0; k < 5; k++) { await new Promise(requestAnimationFrame); w.update(0.016); s.render(0.016); }
    const m = s.renderer.info.memory;
    const read = (): object => ({ geometries: m.geometries, textures: m.textures, programs: m.programs, bytes: m.total });
    const live = read();
    w.dispose();
    d.dispose();
    floor.geometry.dispose();
    (floor.material as MeshStandardNodeMaterial).dispose();
    s.dispose();
    out.push({ live, afterDispose: read() });
  }
  return out;
};
/** Loses the context on purpose. WebGPU hides a device destroyed by the page, so there the renderer's callback is called. */
g.__lose = async () => {
  const why = new Promise<string>((done) => { stage.onLost = done; });
  const { gl } = (stage.renderer as unknown as { backend: { gl?: WebGL2RenderingContext } }).backend;
  if (!gl) stage.renderer.onDeviceLost({ api: 'WebGPU', message: 'test', reason: null, originalEvent: null });
  else gl.getExtension('WEBGL_lose_context')!.loseContext();
  const reason = await Promise.race([why, new Promise<string>((r) => setTimeout(() => r('no callback'), 3000))]);
  stage.render(0.016);
  return { reason, lost: stage.lost };
};
