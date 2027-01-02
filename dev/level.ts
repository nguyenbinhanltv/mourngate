import { CapsuleGeometry, GPUTimer, Mesh, MeshStandardNodeMaterial } from 'three/webgpu';
import type { ZoneMood } from '@/contracts/level';
import { CAP } from '@/game/core/constants';
import { loadKit } from '@/game/render/kit-loader';
import { createLevelView, piecesOf } from '@/game/render/level-view';
import { instancePosition } from '@/game/render/materials-env';
import { U } from '@/game/render/uniforms';
import { createNav, setGate } from '@/game/sim/nav';
import { createBreakablePool, type World } from '@/game/sim/world';
import { buildArena } from '@/game/systems/levels/arena';
import { buildMourngate } from '@/game/systems/levels/mourngate';
import { bench } from './harness';

/**
 * Level bench. ?hero=x,z (default: hero spawn) &arena=snow|crypt|boss (wave arena instead of the campaign level)
 * &tour=x,z|x,z&hold=1500 (jumps through places, ms each) &walk=dx,dz (metres per second)
 * &act=smash|gate|chest|reward (after 0.5 s: breaks what stands near, moves the nearest gate up and 2 s later down, opens the chest, drops the reward chest and opens it 2 s later) &stand=1 (kit stand-ins only) &base=/artifacts/x/ (other kit folder) &phase=0..2 (boss). The mood follows the zone under the hero.
 * window.__level: gate(i, open), smash(i), station(i, on), rebuild() -> renderer memory before and after, cost(rounds) -> GPU ms.
 */
const query = new URLSearchParams(location.search);
const arena = query.get('arena') as ZoneMood | null;
const level = arena ? buildArena(arena, { boss: true }) : buildMourngate();
if (!query.has('hero')) query.set('hero', `${level.heroSpawn.x},${level.heroSpawn.z}`);
query.set('bare', '1');
history.replaceState(null, '', `?${query}`);

const b = await bench();
const { stage } = b;
const kit = await loadKit(query.get('stand') === '1' ? '/none/' : query.get('base') ?? undefined);
await kit.need(piecesOf(level));

const nav = createNav(level);
const breakables = createBreakablePool();
breakables.count = Math.min(level.breakables.length, CAP.breakables);
breakables.alive.fill(1, 0, breakables.count);
/** Only what the level view reads. */
const chest = { state: 0, x: 0, z: 0 };
const world = { level, nav, breakables, director: { chest } } as unknown as World;

let view = createLevelView(stage, level, kit);
const hero = new Mesh(new CapsuleGeometry(0.36, 1.2, 6, 16).translate(0, 0.98, 0), new MeshStandardNodeMaterial({ color: 0xb8ae98, roughness: 0.6 }));
hero.castShadow = hero.receiveShadow = true;
stage.layers.actors.add(hero);

const nearest = (list: readonly { x: number; z: number }[]): number => list.reduce((best, p, i) => (Math.hypot(p.x - b.hero.x, p.z - b.hero.z) < Math.hypot(list[best]!.x - b.hero.x, list[best]!.z - b.hero.z) ? i : best), 0);
const act = query.get('act');
let acted = 0;
const perform = (t: number): void => {
  if (acted === 0 && t > 0.5) {
    acted = 1;
    if (act === 'smash') level.breakables.forEach((p, i) => { if (i < breakables.count && Math.hypot(p.x - b.hero.x, p.z - b.hero.z) < 6) breakables.alive[i] = 0; });
    if (act === 'gate') setGate(nav, nearest(level.gates), true);
    if (act === 'reward') Object.assign(chest, { state: 1, x: b.hero.x + 2.2, z: b.hero.z - 1 });
    if (act === 'chest') view.setStation(level.stations.indexOf(level.stations.filter((s) => s.kind === 'chest')[0]!), true);
  } else if (acted === 1 && t > 2.5) {
    acted = 2;
    if (act === 'gate') setGate(nav, nearest(level.gates), false);
    if (act === 'reward') chest.state = 2;
  }
};

const [vx, vz] = (query.get('walk') ?? '0,0').split(',').map(Number) as [number, number];
const tour = query.get('tour')?.split('|').map((v) => v.split(',').map(Number) as [number, number]) ?? [];
const hold = Number(query.get('hold') ?? 1500);
if (tour[0]) [b.hero.x, b.hero.z] = tour[0];
let stop = 0;
let started = 0;
U.bossPhase.value = Number(query.get('phase') ?? 0);
let mood = '';
let viewMs = 0;
b.onFrame((dt, t) => {
  if (act) perform(t);
  if ((window as unknown as { __ready?: boolean }).__ready) started ||= performance.now();
  const next = Math.min(tour.length - 1, started ? Math.floor((performance.now() - started) / hold) : 0);
  const jump = next > stop;
  if (jump) {
    stop = next;
    [b.hero.x, b.hero.z] = tour[next]!;
    stage.cam.snap(b.hero.x, b.hero.z);
  }
  b.hero.x += vx * dt;
  b.hero.z += vz * dt;
  hero.position.set(b.hero.x, 0, b.hero.z);
  const c = Math.floor((b.hero.z - level.originZ) * 2) * level.w + Math.floor((b.hero.x - level.originX) * 2);
  const now = level.zones[level.zone[c]!]?.mood ?? 'crypt';
  if (now !== mood) stage.setMood(now, mood && !jump ? 1.5 : 0.001);
  mood = now;
  const t0 = performance.now();
  view.update(world, dt);
  viewMs += (performance.now() - t0 - viewMs) * 0.05;
});

const memory = (): object => ({ ...stage.renderer.info.memory });
const frames = (n: number): Promise<void> => new Promise((done) => {
  const tick = (k: number): void => void (k === 0 ? done() : requestAnimationFrame(() => tick(k - 1)));
  tick(n);
});
/**
 * GPU milliseconds per frame, lower quartile, and what parts of the level add to it. Several frames per animation frame,
 * so that the GPU leaves its idle clock; same method as dev/stage.ts.
 */
const cost = async (rounds = 5): Promise<Record<string, unknown>> => {
  const { renderer, layers, scene } = stage;
  const BATCH = 4;
  await renderer.setAnimationLoop(null);
  renderer.frameAutoUpdate = false;
  const timer = new GPUTimer(renderer);
  const fx = layers.fx.children.find((o) => o.name === 'fixtures')!;
  const toggle = (find: () => { visible: boolean }[]): ((on: boolean) => void) => (on) => find().forEach((o) => { o.visible = on; });
  // Same geometry and lights with constant colours: the difference is what the ground shaders cost.
  const plain = new MeshStandardNodeMaterial({ color: 0x3c3d36, roughness: 0.85 });
  const plainPieces = new MeshStandardNodeMaterial({ color: 0x3c3d36, roughness: 0.85 });
  plainPieces.positionNode = instancePosition;
  const own = new Map<Mesh, Mesh['material']>();
  layers.ground.traverse((o) => { if (o instanceof Mesh && (o.name === 'snow-ground' || o.name.includes(':'))) own.set(o, o.material); });
  const plainGround = (on: boolean): void => own.forEach((m, mesh) => { mesh.material = on ? m : mesh.name === 'snow-ground' ? plain : plainPieces; });
  const variants: [string, (on: boolean) => void][] = [
    ['all', () => {}],
    ['no fixtures', toggle(() => [fx])],
    ['plain ground', plainGround],
    ['no props', toggle(() => [layers.props])],
    ['no ground', toggle(() => [layers.ground])],
    ['no level', toggle(() => [layers.props, layers.ground, fx])],
  ];
  const gpu = variants.map(() => [] as number[]);
  const cpu: number[] = [];
  let draws = 0;
  let triangles = 0;
  for (let r = 0; r <= rounds; r++) {
    for (const [v, [, set]] of variants.entries()) {
      set(false);
      for (let pass = 0; pass < 2; pass++) {
        await new Promise(requestAnimationFrame);
        timer.begin();
        const t0 = performance.now();
        for (let k = 0; k < BATCH; k++) {
          renderer.updateFrame(0.016);
          view.update(world, 0.016);
          stage.render(0.016);
        }
        if (v === 0 && pass > 0) {
          cpu.push((performance.now() - t0) / BATCH);
          draws = renderer.info.render.drawCalls;
          triangles = renderer.info.render.triangles;
        }
        let done = false;
        const pending = timer.end().finally(() => { done = true; });
        while (!done) {
          renderer.updateFrame(0);
          await new Promise(requestAnimationFrame);
        }
        const t = await pending;
        if (t && pass > 0 && r > 0) gpu[v]!.push(t.delta / BATCH);
      }
      set(true);
    }
  }
  const mid = (v: number[]): number => +(v.sort((x, y) => x - y)[v.length >> 2] ?? -1).toFixed(2);
  let meshes = 0;
  scene.traverseVisible((o) => { if (o instanceof Mesh) meshes++; });
  return { size: `${stage.width}x${stage.height}`, ...Object.fromEntries(variants.map(([k], v) => [k, mid(gpu[v]!)])), cpu: mid(cpu), draws, triangles, meshes };
};

(window as unknown as Record<string, unknown>).__level = {
  cost,
  gate: (i: number, open: boolean) => setGate(nav, i, open),
  smash: (i: number) => void (breakables.alive[i] = 0),
  station: (i: number, on: boolean) => view.setStation(i, on),
  missing: kit.missing,
  info: () => ({ ...stage.info(), viewMs, hero: [U.hero.value.x, U.hero.value.z] }),
  async rebuild() {
    await frames(4);
    const before = memory();
    view.dispose();
    view = createLevelView(stage, level, kit);
    await frames(6);
    return { before, after: memory() };
  },
};
