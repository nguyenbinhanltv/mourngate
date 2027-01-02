import { Color, DoubleSide, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, MeshStandardNodeMaterial, PlaneGeometry, type Light, type PointLight, BufferAttribute } from 'three/webgpu';
import { attribute, cameraProjectionMatrix, cameraViewMatrix, cameraWorldMatrix, float, lights, mix, mrt, positionGeometry, positionLocal, positionView, positionWorld, smoothstep, texture, varying, vec2, vec3, vec4 } from 'three/tsl';
import type { LevelDef } from '@/contracts/level';
import { Ev } from '../core/events';
import { WaxBeat, WaxState } from '../core/ids';
import { clamp01 } from '../core/math';
import { WAX } from '../sim/tuning';
import type { World } from '../sim/world';
import { cracks } from '../vfx/presets/looks';
import { groundHolds, groundUnder } from './ground-field';
import { pooledFloorLight } from './lights';
import type { Stage } from './types';
import { NOISE, U } from './uniforms';
import type { F, V2, V3, V4 } from '../vfx/shared';

/**
 * Draws World.wax (sim/wax.ts) in one call: a flat quad per pool, and one that faces the camera for the wick of a lump.
 *
 * Soft wax is dark, glossy and moves; set wax is pale, dull, cracked and still. Gloss and movement say it, so that it reads
 * without colour too. Nothing of it may look like danger, like the hero's own gold or like loot: the one light is the wick.
 */
export interface WaxView {
  /** The place has changed. */
  enter(def: LevelDef): void;
  /** True where wax stays on the floor of this level. */
  keeps(x: number, z: number): boolean;
  /** Once per frame, before World.events is cleared. */
  update(w: World, dt: number): void;
  dispose(): void;
}

/** `flame`: half width and height of a wick's light, and metres from the floor to its foot. */
const LOOK = { soft: 0x93805c, set: 0xd9cba6, setShare: 0.8, wick: 0xfce4a7, soot: 0x0d0b0a, flame: { half: 0.085, height: 0.26, foot: 0.2 } } as const;
/** Seconds until a pool has spread, has turned, and has vanished; and how long before its end it shows that it ends. */
const TIME = { spread: 0.28, turn: 0.3, vanish: 0.4, warn: 1.2 } as const;
/** How far the depth is pulled towards the camera, metres: a little more than the marks on the floor, less than warnings. */
const LIFT = 0.06;
/** The same for the wick: it must be seen, also where what is left of the body lies over it. */
const WICK_LIFT = 0.45;
/** Grid of one quad: it rides over the bumps of the floor. */
const CELLS = 6;

const ss = (a: number, b: number, v: F): F => smoothstep(float(a), float(b), v) as F;

function quads(): InstancedBufferGeometry {
  const plane = new PlaneGeometry(2, 2, CELLS, CELLS).rotateX(-Math.PI / 2);
  const from = plane.getAttribute('position');
  const n = from.count;
  // y = 1 marks the four corners of the wick: x is across, z is up.
  const at = new Float32Array((n + 4) * 3);
  at.set(from.array);
  at.set([-1, 1, 0, 1, 1, 0, 1, 1, 1, -1, 1, 1], n * 3);
  const out = new InstancedBufferGeometry();
  out.setAttribute('position', new BufferAttribute(at, 3));
  out.setIndex([...Array.from(plane.index!.array), n, n + 1, n + 2, n, n + 2, n + 3]);
  plane.dispose();
  return out;
}

/** What slows lies over what is firm, and what still burns over both: where two pools meet the eye has to see the one that counts. */
const layerOf = (state: number, lump: number): number => (state !== WaxState.Soft ? 0 : lump ? 2 : 1);

export function createWaxView(stage: Pick<Stage, 'scene' | 'layers'>): WaxView {
  const geometry = quads();
  const rows = ['aPool', 'aWax'].map((name) => {
    const a = new InstancedBufferAttribute(new Float32Array(WAX.cap * 4), 4).setUsage(DynamicDrawUsage) as InstancedBufferAttribute;
    geometry.setAttribute(name, a);
    return a;
  });
  const [pools, looks] = rows as [InstancedBufferAttribute, InstancedBufferAttribute];
  geometry.instanceCount = 0;

  const m = new MeshStandardNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide });
  m.name = 'wax';
  m.forceSinglePass = true;
  /** x, z, radius, seed | 1 soft .. 0 set, how much of it is there, light of the wick (-1 = none at all), how near its end. */
  const pool = attribute('aPool', 'vec4') as unknown as V4;
  const wax = attribute('aWax', 'vec4') as unknown as V4;
  const stands = positionGeometry.y as unknown as F;
  const { half, height, foot } = LOOK.flame;
  const flat = pool.xy.add(vec2(positionGeometry.x, positionGeometry.z).mul(pool.z.add(0.1))) as unknown as V2;
  const ground = vec3(flat.x, groundUnder(flat).add(0.006), flat.y);
  const has = ss(-0.5, -0.4, wax.z as F);
  const size = vec2(half, height).mul(has);
  const middle = vec3(pool.x, groundUnder(pool.xy as unknown as V2).add(foot), pool.y);
  // Across the picture, and straight up: the camera only ever looks down at one angle.
  const across = (cameraWorldMatrix as unknown as { element(i: number): V4 }).element(0).xyz;
  const flame = middle.add(across.mul(positionGeometry.x.mul(size.x))).add(vec3(0, positionGeometry.z.mul(size.y), 0));
  m.positionNode = mix(ground, flame, stands);
  const pull = mix(float(LIFT), float(WICK_LIFT), stands).div(positionView.length()).oneMinus();
  m.vertexNode = cameraProjectionMatrix.mul(vec4(positionView.mul(pull), 1));

  const isWick = varying(stands) as unknown as F;
  const p = varying(vec2(positionGeometry.x, positionGeometry.z).mul(pool.z.add(0.1))) as unknown as V2;
  const local = varying(vec2(positionGeometry.x, positionGeometry.z)) as unknown as V2;
  const r = varying(pool.z) as unknown as F;
  const seed = varying(pool.w) as unknown as F;
  const soft = varying(wax.x) as unknown as F;
  const there = varying(wax.y) as unknown as F;
  const lit = varying(wax.z) as unknown as F;
  const ends = varying(wax.w) as unknown as F;

  const at = positionWorld.xz as unknown as V2;
  const ragged = texture(NOISE, at.mul(0.31).add(seed)) as unknown as V4;
  // The rim runs out in tongues a hand long, and mostly inwards: where wax is seen wax is felt.
  const around = p.y.atan(p.x);
  const turn = seed.mul(40);
  const tongues = around.mul(3).add(turn).sin().mul(0.5).add(around.mul(5).sub(turn.mul(1.7)).sin().mul(0.35)).add(around.mul(9).add(turn.mul(2.3)).sin().mul(0.15));
  const edge = p.length().sub(r).add(tongues.mul(0.075).add(0.07)).add(ragged.r.sub(0.5).mul(0.12)).toVar() as unknown as F;
  const body = ss(0.025, -0.025, edge);
  const inside = edge.negate().max(0) as F;

  // Folds that creep over soft wax: long waves that bend each other. Noise would give it a grain, and it would be mud.
  const creep = U.time;
  const fold = (q: V2): F => {
    const bend = q.y.mul(1.7).add(creep.mul(0.31)).add(turn).sin().mul(1.5);
    const bow = q.x.mul(2.1).sub(creep.mul(0.24)).add(turn.mul(0.7)).sin().mul(1.3);
    return q.x.mul(2.3).add(bend).add(creep.mul(0.2)).sin().add(q.y.mul(3.1).add(bow).sub(creep.mul(0.17)).sin()).mul(0.25).add(0.5) as F;
  };
  const STEP = 0.05;
  const here = fold(at).toVar() as F;
  const dx = fold(at.add(vec2(STEP, 0)) as V2).sub(here).div(STEP);
  const dz = fold(at.add(vec2(0, STEP)) as V2).sub(here).div(STEP);
  // It lies on the floor like a drop: the rim swells, and there the light turns.
  const out = p.div(p.length().max(0.01));
  const swell = ss(0.24, 0.0, inside).mul(mix(0.8, 1.3, soft));
  const slope = vec2(dx, dz).mul(soft.mul(0.3)).sub(out.mul(swell)).add(ragged.rb.sub(0.5).mul(soft.oneMinus().mul(0.25)));
  const normal = vec3(slope.x.negate(), 1, slope.y.negate());
  m.normalNode = cameraViewMatrix.mul(vec4(normal, 0)).xyz.normalize();

  const net = cracks(p.mul(1.5) as unknown as V2, seed, mix(0.55, 1, ends) as unknown as F).mul(soft.oneMinus()).toVar() as F;
  const warm = new Color(LOOK.soft), pale = new Color(LOOK.set);
  // Lamps are no lights for this material, so the gloss is painted: where a fold leans one way, as if a long light stood there.
  // That gives thin bent lines that wander, which no dry floor has.
  const lean = dx.mul(0.8).add(dz.mul(0.6)).mul(0.3);
  const gloss = ss(0.085, 0.015, lean.sub(0.24).abs() as F).add(ss(0.05, 0.01, lean.add(0.3).abs() as F).mul(0.4)).mul(ss(0.3, 0.7, here)).mul(ss(0.06, 0.3, inside)).mul(ragged.g.mul(0.9).add(0.35));
  const wet = vec3(warm.r, warm.g, warm.b).mul(mix(0.85, 0.62, ss(0, 0.4, inside))).mul(here.mul(0.35).add(0.8)).add(vec3(pale.r, pale.g, pale.b).mul(gloss.mul(0.5)));
  const firm = vec3(pale.r, pale.g, pale.b).mul(LOOK.setShare).mul(ragged.b.mul(0.35).add(0.72)).mul(net.mul(0.72).oneMinus());
  // It sets from its rim, so the eye sees that it is about to.
  const firmness = ss(0, 0.7, soft.oneMinus().mul(1.7).sub(inside.div(r.max(0.1)).mul(0.9)).add(ends.mul(soft).mul(0.4)) as F);
  const spark = ss(0.96, 0.4, local.x.abs() as F).mul(ss(1, 0.35, local.y)).mul(ss(0, 0.12, local.y));
  const tongue = ss(0.14, 0, local.x.abs().sub(local.y.add(0.12).sqrt().mul(local.y.oneMinus()).mul(1.25)) as F);
  const thread = ss(0.34, 0.2, local.x.abs() as F).mul(ss(0.62, 0.5, local.y));
  const burns = lit.max(0) as unknown as F;
  const light = new Color(LOOK.wick), soot = new Color(LOOK.soot);
  m.colorNode = mix(mix(wet, firm, firmness).mul(body), vec3(soot.r, soot.g, soot.b), isWick);
  m.roughnessNode = mix(mix(float(0.14), float(0.55), firmness), float(1), isWick);
  m.metalnessNode = float(0);
  // A thin dark seat around it, or a pale pool on a pale floor would have no edge.
  const seat = ss(0.11, 0, edge).mul(body.oneMinus()).mul(0.5);
  const cover = body.mul(mix(ss(0, 0.25, inside).mul(0.16).add(0.8), 0.97, firmness)).add(seat).mul(there).mul(net.mul(ends).mul(0.6).oneMinus()).mul(groundHolds(at)) as F;
  const opacity = mix(cover, mix(thread, tongue, burns.min(1)).mul(there), isWick).toVar() as unknown as F;
  m.opacityNode = opacity;
  m.maskNode = opacity.greaterThan(0.01);
  // The glow on the wax around the wick is the wick's too: it says that this lump is not done.
  const halo = ss(0.55, 0, p.length() as F).pow(2).mul(0.16).mul(burns);
  const glow = vec3(light.r, light.g, light.b).mul(mix(halo, tongue.mul(spark.mul(0.6).add(0.5)).mul(burns).mul(2.6), isWick)) as unknown as V3;
  m.emissiveNode = glow;
  m.mrtNode = mrt({ normal: vec4(0), emissive: vec4(glow, opacity) });
  // As with the marks on the floor: lamps through the vertices, sun, sky and the light of the hero per pixel.
  m.lightsNode = lights(stage.scene.children.filter((o) => (o as Light).isLight && !(o as PointLight).isPointLight) as Light[]);
  m.lightMapNode = varying(pooledFloorLight(positionLocal));

  const mesh = new Mesh(geometry, m);
  mesh.name = 'wax';
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.visible = false;
  // Over the marks on the floor, under everything that warns.
  mesh.renderOrder = -9;
  stage.layers.ground.add(mesh);

  const f = (): Float32Array => new Float32Array(WAX.cap);
  /** What is shown of each row: the sim drops a pool at once, the eye sees it go. `tx`, `tz`: where a lump flows to when a Clot rises. */
  const x = f(), z = f(), radius = f(), seed0 = f(), born = f(), softness = f(), share = f(), wick = f(), tx = f(), tz = f();
  /** How near its end a pool is, and how much of it that leaves to see. Both stay as they were when the rules drop it, or a pool that is nearly gone would come back to go. */
  const ending = f(), left = f();
  const flows = new Uint8Array(WAX.cap);
  const lumps = new Uint8Array(WAX.cap);
  let rooms: LevelDef['wax'];
  let world: World | null = null;

  const forget = (): void => {
    share.fill(0);
    born.fill(0);
    flows.fill(0);
    geometry.instanceCount = 0;
    mesh.visible = false;
  };

  return {
    enter(def) {
      rooms = def.wax;
      forget();
    },
    keeps: (px, pz) => !!rooms?.some(([x0, z0, x1, z1]) => px >= x0 && px <= x1 && pz >= z0 && pz <= z1),
    update(w, dt) {
      if (w !== world) forget();
      world = w;
      const s = w.wax;
      if (!s.on && !mesh.visible) return;
      for (let k = 0; k < w.events.count; k++) {
        const e = w.events.items[k]!;
        if (e.type !== Ev.Wax || e.a !== WaxBeat.Merge) continue;
        for (let i = 0; i < s.cap; i++) {
          if (!lumps[i] || share[i] === 0 || s.state[i] !== WaxState.Off || (x[i]! - e.x) ** 2 + (z[i]! - e.z) ** 2 > WAX.lump.link ** 2 * 1.5) continue;
          flows[i] = 1;
          tx[i] = e.x;
          tz[i] = e.z;
        }
      }
      for (let i = 0; i < s.cap; i++) {
        const state = s.state[i]!;
        if (state === WaxState.Off) {
          if (share[i] === 0) continue;
          share[i] = Math.max(0, share[i]! - dt / TIME.vanish);
          wick[i] = lumps[i] && wick[i]! > -1 ? 0 : wick[i]!;
          if (flows[i]) {
            const k = 1 - Math.exp(-7 * dt);
            x[i] = x[i]! + (tx[i]! - x[i]!) * k;
            z[i] = z[i]! + (tz[i]! - z[i]!) * k;
          }
        } else {
          // A row that was given away, or a new pool: it spreads from its middle.
          if (share[i] === 0 || x[i] !== s.x[i] || z[i] !== s.z[i]) {
            born[i] = 0;
            flows[i] = 0;
            softness[i] = state === WaxState.Soft ? 1 : 0;
          }
          x[i] = s.x[i]!;
          z[i] = s.z[i]!;
          radius[i] = s.r[i]!;
          seed0[i] = s.seed[i]!;
          lumps[i] = s.lump[i]!;
          share[i] = 1;
          born[i] = born[i]! + dt;
          const want = state === WaxState.Soft ? 1 : 0;
          const step = dt / TIME.turn;
          softness[i] = softness[i]! + Math.max(-step, Math.min(step, want - softness[i]!));
          // The flame flickers, and beats faster when its time is nearly over: something is about to happen here.
          const hurry = clamp01(1 - s.t[i]! / TIME.warn);
          const beat = Math.sin(born[i]! * (11 + 13 * hurry) + seed0[i]! * 40);
          ending[i] = lumps[i] ? 0 : hurry;
          // Soft wax that is about to set is still all there, and it slows to the end.
          left[i] = state === WaxState.Soft ? 1 : 1 - 0.6 * ending[i]!;
          wick[i] = !lumps[i] ? -1 : state === WaxState.Soft ? Math.min(1, born[i]! / 0.15) * (0.82 + 0.12 * beat + 0.35 * hurry * (0.5 + 0.5 * beat)) : 0;
        }
      }
      let n = 0;
      for (let layer = 0; layer < 3; layer++) for (let i = 0; i < s.cap; i++) {
        if (share[i] === 0 || layerOf(s.state[i]!, lumps[i]!) !== layer) continue;
        const spread = clamp01(born[i]! / TIME.spread);
        const grow = 0.35 + 0.65 * (1 - (1 - spread) ** 3);
        pools.setXYZW(n, x[i]!, z[i]!, radius[i]! * grow * (flows[i] ? 0.5 + 0.5 * share[i]! : 1), seed0[i]!);
        looks.setXYZW(n, softness[i]!, share[i]! * left[i]!, wick[i]!, ending[i]!);
        n++;
      }
      geometry.instanceCount = n;
      mesh.visible = n > 0;
      if (n > 0) pools.needsUpdate = looks.needsUpdate = true;
    },
    dispose() {
      mesh.removeFromParent();
      geometry.dispose();
      m.dispose();
    },
  };
}
