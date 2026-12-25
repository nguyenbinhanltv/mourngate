import { AdditiveBlending, type Blending, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial, type Node, NormalBlending, PlaneGeometry, Vector3 } from 'three/webgpu';
import {
  attribute, cameraWorldMatrix, float, floor, fract, max, mix, mrt, positionGeometry, sin, smoothstep, step, texture, uniform, uv, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { Rng } from '../core/rng';
import { pooledLight } from './lights';
import type { Stage } from './types';
import { NOISE, U } from './uniforms';

export { pooledLight };

type F = Node<'float'>;
type V3 = Node<'vec3'>;

/** Drops: fog closes in below this height and is complete DROP metres lower. Water at -0.35 m stays clear. */
const DROP_TOP = -0.55;
const DROP = 4;

/** Depth fog and the void in drops, without mist. `view` = distance along the view axis. */
export const stillFog = (y: F, view: F): { depth: F; low: F } => ({
  depth: view.sub(U.fogStart).max(0).mul(U.fogDensity).negate().exp().oneMinus(),
  low: smoothstep(float(DROP_TOP), float(DROP_TOP - DROP), y),
});

/** Fog colour (rgb) and amount (a) at a world position. Two sheets of noise drift over each other close to the ground. */
export const atmosphere = (p: V3, view: F): Node<'vec4'> => {
  const { depth, low } = stillFog(p.y, view);
  const q = p.xz;
  const drift = U.windShift.xz;
  const a = texture(NOISE, q.mul(0.031).sub(drift.mul(0.0085))).r;
  const b = texture(NOISE, q.mul(vec2(0.052, 0.077)).sub(drift.mul(0.017))).g;
  const sheet = smoothstep(float(0.42), float(0.78), a.mul(0.62).add(b.mul(0.5)));
  const near = smoothstep(float(1.5), float(8), q.sub(U.hero.xz).length()).mul(0.7).add(0.3);
  const mist = sheet.mul(p.y.max(0).mul(-1.5).exp()).mul(near).mul(U.mist);
  const amount = depth.oneMinus().mul(low.oneMinus()).mul(mist.oneMinus()).oneMinus();
  return vec4(mix(U.fogColor, U.voidColor, low), amount);
};

/** Column of the camera matrix: 0 right, 1 up, 3 position. The published types miss `element` on matrix uniforms. */
const axis = (i: number): V3 => (cameraWorldMatrix as unknown as { element(i: number): Node<'vec4'> }).element(i).xyz;

export type WeatherKind = 'snow' | 'ash' | 'embers' | 'dust' | 'rain';
export const WEATHER_KINDS: readonly WeatherKind[] = ['snow', 'ash', 'embers', 'dust', 'rain'];

interface Kind {
  /** Particles in the whole box at amount 1. Roughly 40 % of them are inside the frame. */
  count: number;
  /** Wrap box around the visible ground, metres. */
  box: readonly [number, number, number];
  /** Own velocity, and how much of U.wind it takes. */
  velocity: readonly [number, number, number];
  wind: number;
  /** Diameter range, metres. */
  size: readonly [number, number];
  alpha: number;
  blending: Blending;
}

const KINDS: Readonly<Record<WeatherKind, Kind>> = {
  snow: { count: 540, box: [32, 8.5, 21], velocity: [0.3, -1.15, 0.25], wind: 1.25, size: [0.026, 0.062], alpha: 0.95, blending: NormalBlending },
  ash: { count: 220, box: [32, 7, 21], velocity: [0.05, -0.38, 0.05], wind: 0.35, size: [0.03, 0.075], alpha: 0.85, blending: NormalBlending },
  embers: { count: 90, box: [30, 5, 20], velocity: [0, 0.75, 0], wind: 0.45, size: [0.022, 0.042], alpha: 1, blending: AdditiveBlending },
  dust: { count: 340, box: [30, 5, 20], velocity: [0.05, -0.04, 0.03], wind: 0.22, size: [0.012, 0.026], alpha: 0.75, blending: AdditiveBlending },
  rain: { count: 520, box: [30, 10, 20], velocity: [0.4, -15, 0.4], wind: 0.8, size: [0.015, 0.024], alpha: 0.4, blending: NormalBlending },
};

/** Amount per kind for each mood; the stage cross-fades the mood weights and the weather follows them. */
const MOOD_AMOUNT: Readonly<Record<'snow' | 'crypt' | 'boss', Readonly<Partial<Record<WeatherKind, number>>>>> = {
  snow: { snow: 1 },
  crypt: { dust: 1, embers: 0.35 },
  boss: { dust: 1.45, ash: 0.5 },
};
const BOSS_PHASE_EMBERS = 0.55;

export interface Weather {
  /** Forces a kind to an amount 0..1.5 whatever the mood says; null returns to the mood. Fades over about 2 s. */
  set(kind: WeatherKind, amount: number | null): void;
  /** Once per frame, after the camera moved and before stage.render. */
  update(dt: number): void;
  dispose(): void;
}

interface Layer { mesh: Mesh; geometry: InstancedBufferGeometry; kind: Kind; amount: number; forced: number | null; fade: ReturnType<typeof uniform<'float', number>>; drift: Vector3 }

/** One instanced quad draw per kind. Positions wrap around the hero in the vertex shader, so nothing is simulated on the CPU. */
export function createWeather(stage: Stage): Weather {
  const quad = new PlaneGeometry(1, 1);
  const [right, up, eye] = [axis(0), axis(1), axis(3)];

  const build = (name: WeatherKind, order: number): Layer => {
    const kind = KINDS[name];
    const geometry = new InstancedBufferGeometry();
    geometry.index = quad.index;
    geometry.setAttribute('position', quad.getAttribute('position'));
    geometry.setAttribute('uv', quad.getAttribute('uv'));
    const rng = new Rng(977 + order);
    const total = Math.ceil(kind.count * 1.5);
    const seeds = new Float32Array(total * 4);
    for (let i = 0; i < seeds.length; i++) seeds[i] = rng.next();
    geometry.setAttribute('seed', new InstancedBufferAttribute(seeds, 4));
    geometry.instanceCount = 0;

    const fade = uniform(0);
    const drift = new Vector3();
    const uDrift = uniform(drift);
    const seed = attribute<'vec4'>('seed', 'vec4');
    const speed = seed.w.mul(0.7).add(0.65);
    const phase = seed.w.mul(41).add(seed.x.mul(17));
    const box = vec3(...kind.box);
    const low = vec3(U.hero.x.sub(kind.box[0] / 2), 0, U.hero.z.sub(kind.box[2] / 2 + 1.8));
    const sway = name === 'rain' ? vec3(0) : vec3(sin(U.time.mul(1.3).add(phase)), sin(U.time.mul(0.9).add(phase.mul(1.7))).mul(0.4), sin(U.time.mul(1.1).add(phase.mul(2.3)))).mul(name === 'embers' ? 0.35 : 0.18);
    const free = seed.xyz.mul(box).add(uDrift.mul(speed)).add(sway);
    const centre = fract(free.sub(low).div(box)).mul(box).add(low).toVar();
    const size = mix(float(kind.size[0]), float(kind.size[1]), fract(seed.w.mul(7.31).add(seed.z)));

    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: kind.blending });
    material.name = `weather ${name}`;
    const corner = positionGeometry.xy;
    const view = eye.sub(centre).length();
    if (name === 'rain') {
      // A third of the instances are splashes that sit on the ground and restart at a new place every cycle.
      const cycle = U.time.mul(2.6).add(phase);
      const turn = floor(cycle);
      const spot = fract(vec2(seed.x, seed.z).add(turn.mul(vec2(0.618, 0.381))).add(U.hero.xz.negate().div(box.xz))).sub(0.5).mul(box.xz).add(U.hero.xz);
      const t = fract(cycle);
      const splash = step(seed.w, 0.33);
      const flat = vec3(spot.x, 0.03, spot.y).add(vec3(corner.x, 0, corner.y.negate()).mul(t.mul(0.16).add(0.02)));
      const along = vec3(...kind.velocity).add(U.wind.mul(kind.wind)).normalize();
      const streak = centre.add(right.mul(corner.x.mul(size))).sub(along.mul(corner.y.mul(0.55)));
      material.positionNode = mix(streak, flat, splash);
      const isSplash = varying(splash);
      const age = varying(t);
      const lit = varying(pooledLight(centre).mul(0.45));
      const lens = varying(smoothstep(float(4), float(11), view));
      const d = uv().sub(0.5).length().mul(2);
      const ring = smoothstep(float(0.45), float(0.8), d).mul(smoothstep(float(1), float(0.85), d)).mul(age.oneMinus()).mul(0.7);
      const line = uv().x.sub(0.5).abs().mul(-2).add(1).mul(smoothstep(float(0), float(0.4), uv().y)).mul(smoothstep(float(1), float(0.8), uv().y));
      material.colorNode = vec4(lit, mix(line, ring, isSplash).mul(kind.alpha).mul(fade).mul(lens));
      material.mrtNode = mrt({ normal: vec4(0), emissive: vec4(0) });
    } else {
      // Tumbling: flakes and ash turn edge-on now and then. A little stretch along the wind reads as motion.
      const spin = name === 'snow' || name === 'ash' ? sin(U.time.mul(speed.mul(name === 'ash' ? 3.4 : 1.6)).add(phase)).mul(0.35).add(0.75) : float(1);
      const stretch = name === 'snow' ? float(1.35) : float(1);
      material.positionNode = centre.add(right.mul(corner.x.mul(size).mul(stretch))).add(up.mul(corner.y.mul(size).mul(spin)));
      const disc = smoothstep(float(1), float(name === 'ash' ? 0.7 : 0.15), uv().sub(0.5).length().mul(2));
      // Fade at the box floor and ceiling, and right in front of the lens.
      const ends = smoothstep(float(0), float(0.35), centre.y).mul(smoothstep(float(kind.box[1]), float(kind.box[1] - 0.8), centre.y));
      const edge = varying(ends.mul(smoothstep(float(2.5), float(5), view)).mul(fade));
      if (name === 'embers') {
        const life = smoothstep(float(kind.box[1]), float(0.4), centre.y);
        const twinkle = sin(U.time.mul(speed.mul(9)).add(phase.mul(3))).mul(0.35).add(0.65);
        const heat = varying(life.mul(twinkle));
        const glow = mix(vec3(0.9, 0.08, 0.01), vec3(1, 0.42, 0.09), heat).mul(heat.mul(5.5));
        const a = disc.mul(edge);
        material.colorNode = vec4(glow, a);
        material.mrtNode = mrt({ normal: vec4(0), emissive: vec4(glow.mul(0.6), a) });
      } else if (name === 'dust') {
        // Motes only show where light falls through them.
        const twinkle = sin(U.time.mul(speed).add(phase)).mul(0.4).add(0.6);
        const lit = varying(pooledLight(centre).mul(twinkle).mul(0.62));
        material.colorNode = vec4(lit, disc.mul(edge).mul(kind.alpha));
        material.mrtNode = mrt({ normal: vec4(0), emissive: vec4(0) });
      } else {
        const lit = varying(pooledLight(centre).mul(name === 'snow' ? 0.8 : 0.09).mul(max(seed.y, 0.45)));
        material.colorNode = vec4(lit, disc.mul(edge).mul(kind.alpha));
        material.mrtNode = mrt({ normal: vec4(0), emissive: vec4(0) });
      }
    }
    const mesh = new Mesh(geometry, material);
    mesh.name = material.name;
    mesh.frustumCulled = false;
    mesh.renderOrder = 20 + order;
    stage.layers.fx.add(mesh);
    return { mesh, geometry, kind, amount: 0, forced: null, fade, drift };
  };
  const layers = Object.fromEntries(WEATHER_KINDS.map((k, i) => [k, build(k, i)])) as Record<WeatherKind, Layer>;

  let first = true;
  return {
    set(kind, amount) {
      layers[kind].forced = amount;
    },
    update(dt) {
      const share = stage.quality === 'low' ? 0.5 : stage.quality === 'medium' ? 0.8 : 1;
      const wind = U.wind.value;
      for (const name of WEATHER_KINDS) {
        const l = layers[name];
        let want = l.forced;
        if (want === null) {
          want = U.snow.value * (MOOD_AMOUNT.snow[name] ?? 0) + U.crypt.value * (MOOD_AMOUNT.crypt[name] ?? 0) + U.boss.value * (MOOD_AMOUNT.boss[name] ?? 0);
          if (name === 'embers') want += U.boss.value * Math.min(1, U.bossPhase.value) * BOSS_PHASE_EMBERS;
        }
        l.amount = first ? want : l.amount + Math.max(-dt * 0.6, Math.min(dt * 0.6, want - l.amount));
        l.fade.value = Math.min(1, l.amount * 3);
        l.geometry.instanceCount = Math.min(Math.ceil(l.kind.count * l.amount * share), Math.ceil(l.kind.count * 1.5));
        l.mesh.visible = l.geometry.instanceCount > 0;
        const [vx, vy, vz] = l.kind.velocity;
        l.drift.x += (vx + wind.x * l.kind.wind) * dt;
        l.drift.y += (vy + wind.y * l.kind.wind) * dt;
        l.drift.z += (vz + wind.z * l.kind.wind) * dt;
      }
      first = false;
    },
    dispose() {
      for (const name of WEATHER_KINDS) {
        const l = layers[name];
        l.mesh.removeFromParent();
        l.geometry.dispose();
        (l.mesh.material as MeshBasicNodeMaterial).dispose();
      }
      quad.dispose();
    },
  };
}
