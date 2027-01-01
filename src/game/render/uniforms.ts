import { Color, DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, Vector2, Vector3, Vector4 } from 'three/webgpu';
import { renderGroup, uniform, uniformArray } from 'three/tsl';
import { LOOKS, type LookName } from '../core/looks';
import { Rng } from '../core/rng';

/**
 * Uniforms shared by every material and effect. The stage writes them once per frame; materials only read them, so one
 * update reaches the whole scene without touching materials.
 */
export const U = {
  /** Real seconds since start (keeps running while the world stands still). */
  time: uniform(0),
  /** Interpolated hero position on the ground. */
  hero: uniform(new Vector3()),
  /** While somebody large covers the hero: x = metres that his depth moves towards the camera, y = 0..1. See render/ahead.ts. */
  ahead: uniform(new Vector2()),
  /** The great enemy: xyz = the middle of his body, w = 0..1 while there is one. Light in the air thins out in front of him. */
  foe: uniform(new Vector4(0, 0, 0, 0)),
  /** Camera world position is available as cameraPosition in TSL. */
  /** 0..1 amounts of the current zone mood, cross-faded on zone change. */
  snow: uniform(1),
  crypt: uniform(0),
  boss: uniform(0),
  wetness: uniform(0.3),
  fogColor: uniform(new Color(0x3a4a50)),
  /** 1/m beyond fogStart, along the view axis. */
  fogDensity: uniform(0.02),
  /** Boss phase 0..2 as a smooth value, for arena cracks and light. */
  bossPhase: uniform(0),
  wind: uniform(new Vector3(1.6, 0, 0.5)),
  /** Integral of wind over time, metres: scroll with this instead of wind x time, so a change of wind does not jump. */
  windShift: uniform(new Vector3()),
  /** View distance where the depth fog begins. Follows the camera zoom, so zooming out does not fog the hero. */
  fogStart: uniform(12.3),
  /** Colour of drops and of the void around the level; also the clear colour. */
  voidColor: uniform(new Color(0x2a363a)),
  /** 0..1 drifting ground mist. */
  mist: uniform(0.3),
  /** Linear ambient light (colour x intensity) for unlit things: smoke, flakes, motes. */
  ambient: uniform(new Color(0.3, 0.4, 0.42)),
  /** Linear light (colour x intensity) that reaches the hero alone, from the side of the camera. */
  heroFront: uniform(new Color(1.6, 1.4, 1.2)),
  /** Setting: strength of everything that flashes, 0.15 to 1. Warnings never read it. */
  flashes: uniform(1),
};

const switches = new Map<LookName, ReturnType<typeof makeSwitch>>();
const makeSwitch = (name: LookName) => uniform(LOOKS[name] as number).setGroup(renderGroup).onRenderUpdate(() => LOOKS[name]);
/** The switch of a change (core/looks.ts) for shaders, 0 or 1: `mix(before, after, look('name'))`. One uniform per name. */
export function look(name: LookName): ReturnType<typeof makeSwitch> {
  let node = switches.get(name);
  if (!node) switches.set(name, (node = makeSwitch(name)));
  return node;
}

/** Real point lights: level fixtures near the hero, then short flashes. The hero light comes last in the shared arrays. */
export const FIXTURES = 8;
export const FLASHES = 4;

/**
 * The same lights for unlit things (weather, smoke, motes): xyz + 1 / radius, and linear colour x intensity.
 * Written by the light pool every frame.
 */
export const POOL_POS = Array.from({ length: FIXTURES + FLASHES + 1 }, () => new Vector4(0, -100, 0, 1));
export const POOL_COL = Array.from({ length: FIXTURES + FLASHES + 1 }, () => new Vector3());
// Shared by all shaders: three does not refresh the own uniforms of a mesh whose material has no nodes.
export const poolPos = uniformArray<'vec4'>(POOL_POS, 'vec4').setGroup(renderGroup);
export const poolCol = uniformArray<'vec3'>(POOL_COL, 'vec3').setGroup(renderGroup);

/**
 * Objects on this layer cast shadows from the hero light, which hangs 4 m above the hero. Everything under
 * layers.actors gets it automatically. Props may opt in, but only when they are lower than about 2.5 m: the light can
 * end up inside taller ones. `layers.enable(...)`: shadows from the key light too. `layers.set(...)`: from the hero
 * light alone, which saves a draw. The view shows both. `userData.shadowless` keeps an actor out of it: a blade held under
 * the lamp would cut a black bar into the pool of light that the hero stands in.
 */
export const HERO_SHADOW_LAYER = 1;

const NOISE_SIZE = 256;

function makeNoise(): DataTexture {
  const n = NOISE_SIZE;
  const rng = new Rng(7177);
  /** Tileable value noise: a random lattice of `cells` per side, smoothly interpolated. */
  const layer = (cells: number): ((x: number, y: number) => number) => {
    const g = new Float32Array(cells * cells);
    for (let i = 0; i < g.length; i++) g[i] = rng.next();
    return (x, y) => {
      const fx = (x / n) * cells;
      const fy = (y / n) * cells;
      const ix = Math.floor(fx);
      const iy = Math.floor(fy);
      const u = fx - ix;
      const v = fy - iy;
      const s = u * u * (3 - 2 * u);
      const t = v * v * (3 - 2 * v);
      const r0 = iy * cells;
      const r1 = ((iy + 1) % cells) * cells;
      const x1 = (ix + 1) % cells;
      const a = g[r0 + ix]! + (g[r0 + x1]! - g[r0 + ix]!) * s;
      const b = g[r1 + ix]! + (g[r1 + x1]! - g[r1 + ix]!) * s;
      return a + (b - a) * t;
    };
  };
  const octaves = (cells: number, count: number): ((x: number, y: number) => number) => {
    const ls = Array.from({ length: count }, (_, i) => layer(cells << i));
    return (x, y) => {
      let sum = 0;
      let amp = 0.5;
      let norm = 0;
      for (const l of ls) {
        sum += l(x, y) * amp;
        norm += amp;
        amp *= 0.5;
      }
      return sum / norm;
    };
  };
  const soft = octaves(4, 4);
  const other = octaves(6, 4);
  const fine = octaves(16, 4);
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = (y * n + x) * 4;
      data[i] = soft(x, y) * 255;
      data[i + 1] = other(x, y) * 255;
      data[i + 2] = fine(x, y) * 255;
      data[i + 3] = rng.next() * 255;
    }
  }
  const tex = new DataTexture(data, n, n);
  tex.name = 'shared noise';
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.magFilter = LinearFilter;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/** Shared tileable noise, linear data: r soft fbm, g a second soft fbm, b fine fbm, a white noise. Disposed by the stage. */
export const NOISE = makeNoise();
