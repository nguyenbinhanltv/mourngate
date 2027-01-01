import {
  AdditiveBlending, BlendMode, Color, DirectionalLight, FloatType, Group, HalfFloatType, HemisphereLight, MaterialBlending, NearestFilter, type Node, type NodeBuilder, type Object3D, PCFShadowMap, RGFormat, RedFormat, RenderPipeline, Scene, UnsignedByteType, Vector2, Vector3, WebGPURenderer,
} from 'three/webgpu';
import {
  Fn, acesFilmicToneMapping, cameraViewMatrix, depthToViewZ, emissive, float, floor, getViewPosition, interleavedGradientNoise, mix, mrt, normalView, output, packNormalToRGB, pass, positionWorld, rtt,
  sample,
  screenCoordinate, screenUV, sRGBTransferOETF, smoothstep, texture, uniform, unpackRGBToNormal, vec2, vec3, vec4, vogelDiskSample,
} from 'three/tsl';
import { ClusteredLighting } from 'three/addons/lighting/ClusteredLighting.js';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import type { ZoneMood } from '@/contracts/level';
import type { GameSettings } from '../api';
import { lerp } from '../core/math';
import { IsoCamera } from './camera';
import { HeroLight, PooledLighting, PooledLights } from './lights';
import type { Quality, Stage, StageInfo } from './types';
import { GROUND } from './ground-field';
import { FIXTURES, FLASHES, HERO_SHADOW_LAYER, NOISE, U } from './uniforms';
import { atmosphere, stillFog } from './weather';

/** Unit vector towards the key light: upper left of the screen, slightly in front. */
const KEY_DIR = new Vector3(-11, 22, 5).normalize();

/** Towards the low front fill: it lights what faces the camera (hero, enemies, wall fronts) and barely the ground. */
const FILL_DIR = new Vector3(0.12, 0.22, 1).normalize();

/**
 * One look. The light values follow the fitted recipes in docs/reference-manifest.json ("grading"); the ambient total of
 * a recipe is split into sky, a weak key and a front fill, so that shapes read. The last block is the display grade in
 * encoded sRGB, where the reference vignette was measured.
 */
export interface Mood {
  key: Color; keyI: number;
  fill: Color; fillI: number;
  sky: Color; ground: Color; hemiI: number;
  /** Candela, metres above the ground, metres behind the hero (away from the camera). */
  hero: Color; heroI: number; heroY: number; heroBack: number;
  /** Paler light of that colour on the hero alone, from the side of the camera (see FrontLight in hero-view). */
  frontI: number;
  /** Factor on lamps and fires: snow returns three times the light that dark stone does. */
  lamps: number;
  /** fogStart: metres of view depth from the hero, negative = in front of him. */
  fog: Color; void: Color; fogD: number; fogStart: number; mist: number;
  wet: number;
  exposure: number;
  bloom: number;
  saturation: number;
  /** Contrast around encoded 0.35: 1 = none. */
  contrast: number;
  /** Added to shadows / highlights in encoded sRGB. */
  shadowTint: Color; lightTint: Color;
  vignette: number;
  /** Darkening of the lower edge, where the HUD sits. */
  floor: number;
  /** Haze: metres of view depth that a point counts as further away per metre of height. 0.74 (the sine of the pitch) = like its foot. */
  rise: number;
}
const rgb = (hex: number): Color => new Color(hex);
/** Raw encoded offsets, not colours: no colour-space conversion. */
const tint = (r: number, g: number, b: number): Color => new Color().setRGB(r, g, b);

/** Edge of the picture when life runs low, encoded sRGB. The second set stays clear of red. */
const HURT_TINT: Readonly<Record<GameSettings['warnings'], readonly [number, number, number]>> = { ember: [0.42, 0.015, 0.01], clear: [0.42, 0.3, 0.02] };

export const MOODS: Readonly<Record<ZoneMood, Mood>> = {
  snow: {
    // `ground` is what the snow gives back: about half the sky, so whatever stands in it is lit from below as well.
    key: rgb(0xa9c4dc), keyI: 0.12, fill: rgb(0xd8e4e8), fillI: 0.53, sky: rgb(0xb9e6fd), ground: rgb(0xaac2cc), hemiI: 0.42,
    hero: rgb(0xffd6b8), heroI: 34, heroY: 4.6, heroBack: 1.1, frontI: 1.9, lamps: 0.68,
    fog: rgb(0x778487), void: rgb(0x485154), fogD: 0.032, fogStart: -1.8, mist: 0.13, wet: 0.2,
    exposure: 1, bloom: 0.08, saturation: 1, contrast: 1, shadowTint: tint(0.053, 0.057, 0.058), lightTint: tint(0, 0, 0), vignette: 0.3, floor: 0.37, rise: 0.74,
  },
  crypt: {
    key: rgb(0xa8c8c6), keyI: 0.14, fill: rgb(0xccd2cc), fillI: 0.37, sky: rgb(0xabc5c6), ground: rgb(0x1a1814), hemiI: 0.34,
    hero: rgb(0xffe8d0), heroI: 19, heroY: 4.4, heroBack: 0.9, frontI: 3.6, lamps: 0.94,
    fog: rgb(0x2c3634), void: rgb(0x212b2a), fogD: 0.043, fogStart: -2.4, mist: 0.15, wet: 0.35,
    exposure: 1, bloom: 0.085, saturation: 1, contrast: 1, shadowTint: tint(0.018, 0.022, 0.021), lightTint: tint(0, 0, 0), vignette: 0.3, floor: 0.36, rise: 1.5,
  },
  boss: {
    key: rgb(0xc8e0d8), keyI: 0.05, fill: rgb(0xd8e6dc), fillI: 0.37, sky: rgb(0xe7fff8), ground: rgb(0x0a1210), hemiI: 0.59,
    hero: rgb(0xffe8cc), heroI: 14, heroY: 3.4, heroBack: 0.5, frontI: 6.4, lamps: 1,
    fog: rgb(0x646555), void: rgb(0x3b453b), fogD: 0.064, fogStart: -3.5, mist: 0.12, wet: 0.7,
    exposure: 1, bloom: 0.085, saturation: 1, contrast: 1, shadowTint: tint(0, 0.004, 0.007), lightTint: tint(0, 0, 0), vignette: 0.28, floor: 0.5, rise: 0,
  },
};
/** Share of the hero's distance behind him where the air begins to soften the picture and where it is at its `most` (grade-top-haze). */
const HAZE = { from: 0.08, to: 0.28, most: 0.83 } as const;
const COLOURS = ['key', 'fill', 'sky', 'ground', 'hero', 'fog', 'void', 'shadowTint', 'lightTint'] as const;
/** How much stronger the light of the hero is in a fight in the dark. */
const GATHER = 0.95;
const SCALARS = ['keyI', 'fillI', 'hemiI', 'heroI', 'heroY', 'heroBack', 'frontI', 'lamps', 'fogD', 'fogStart', 'mist', 'wet', 'exposure', 'bloom', 'saturation', 'contrast', 'vignette', 'floor', 'rise'] as const;
const ZONES = ['snow', 'crypt', 'boss'] as const;

const WHITE = rgb(0xffffff);

const cloneMood = (m: Mood): Mood => {
  const out = { ...m };
  for (const k of COLOURS) out[k] = m[k].clone();
  return out;
};

interface Level {
  /** Scene pass size relative to the canvas; the final pass always runs at canvas size. */
  scale: number;
  maxPixelRatio: number;
  ao: 0 | 9 | 16;
  keyMap: number;
  heroMap: number;
  bloomScale: number;
}
/**
 * The same picture costs about three times as much on WebGL2, so its levels save where it is hardest to see. Its medium
 * level is what "automatic" takes there: 13.5 ms of the 18 at full size, under the load of the 60 fps check (1080p, M4).
 */
export const QUALITY: Readonly<Record<Stage['backend'], Readonly<Record<Quality, Level>>>> = {
  webgpu: {
    low: { scale: 0.75, maxPixelRatio: 1, ao: 0, keyMap: 1024, heroMap: 512, bloomScale: 0.25 },
    medium: { scale: 1, maxPixelRatio: 1, ao: 9, keyMap: 1536, heroMap: 768, bloomScale: 0.5 },
    high: { scale: 1, maxPixelRatio: 1.5, ao: 16, keyMap: 2048, heroMap: 1024, bloomScale: 0.5 },
  },
  webgl2: {
    low: { scale: 0.7, maxPixelRatio: 1, ao: 0, keyMap: 1024, heroMap: 512, bloomScale: 0.25 },
    medium: { scale: 0.85, maxPixelRatio: 1, ao: 9, keyMap: 1536, heroMap: 768, bloomScale: 0.5 },
    high: { scale: 1, maxPixelRatio: 1.5, ao: 16, keyMap: 2048, heroMap: 1024, bloomScale: 0.5 },
  },
};
/** Samples per pixel. On WebGL2 the step from two to four costs 3 to 5 ms. */
const SAMPLES: Readonly<Record<Stage['backend'], number>> = { webgpu: 4, webgl2: 2 };

/** Steps of the automatic resolution, relative to the scale of the quality level. */
const STEPS = [1, 0.88, 0.77, 0.67, 0.58] as const;
/**
 * Picks a render scale from frame times. Goes down quickly when frames are late, goes up one step after a calm period,
 * and waits longer every time a step up turned out too expensive. Frame times are capped by vsync, so "calm" is all it
 * can see; the back-off keeps it from oscillating.
 */
export class ResolutionGovernor {
  step = 0;
  private slow = 0;
  private calm = 0;
  private wait = 6;
  private sinceUp = Infinity;

  constructor(private readonly targetMs = 1000 / 60) {}

  get scale(): number {
    return STEPS[this.step]!;
  }

  /** Returns true when the scale changed. `ms` = real frame time. */
  sample(ms: number): boolean {
    // Tab switches and loading hitches say nothing about the GPU.
    if (ms > 250) return false;
    const s = ms / 1000;
    this.sinceUp += s;
    const late = ms > this.targetMs * 1.22;
    this.slow = Math.max(0, this.slow + (late ? s : -s * 0.75));
    this.calm = late ? Math.max(0, this.calm - s * 4) : this.calm + s;
    if (this.slow > 0.6 && this.step < STEPS.length - 1) {
      if (this.sinceUp < 4) this.wait = Math.min(120, this.wait * 2);
      this.step++;
      this.slow = 0;
      this.calm = 0;
      return true;
    }
    if (this.calm > this.wait && this.step > 0) {
      this.step--;
      this.calm = 0;
      this.slow = 0;
      this.sinceUp = 0;
      return true;
    }
    return false;
  }

  reset(): void {
    this.step = 0;
    this.slow = this.calm = 0;
    this.wait = 6;
    this.sinceUp = Infinity;
  }
}

/**
 * Puts everything below `root` into the picture, also what is hidden, out of view or an empty pool right now, so that a
 * draw behind the loading screen creates every pipeline, buffer and texture. Returns the way back.
 */
export function reveal(root: Object3D): () => void {
  const hidden: Object3D[] = [];
  const culled: Object3D[] = [];
  root.traverse((o) => {
    if (!o.visible) hidden.push(o);
    if (o.frustumCulled) culled.push(o);
    o.visible = true;
    o.frustumCulled = false;
  });
  return () => {
    for (const o of hidden) o.visible = false;
    for (const o of culled) o.frustumCulled = true;
  };
}

/** What createStage returns on top of the shared Stage contract. */
export interface StageHandle extends Stage {
  /** Lets the governor lower the render resolution when frames are late. Default on. */
  autoResolution: boolean;
  /** Current scene resolution relative to the canvas, 0..1. */
  readonly resolution: number;
  /** True after the GPU device or context was lost. render() does nothing then: dispose and create a new stage. */
  readonly lost: boolean;
  /** Called once when the device is lost. */
  onLost: ((reason: string) => void) | null;
}

export interface StageOptions { forceWebGL?: boolean; quality?: Quality }

const enrol = (o: Object3D): void => { if (!o.userData.shadowless) o.layers.enable(HERO_SHADOW_LAYER); };

/** Eight rotated taps of a hardware 2x2 comparison: soft edge of about `shadow.radius` texels without visible steps. */
const softShadow = Fn(([depthTexture, coord, texel]: [Node, Node<'vec3'>, Node<'vec2'>]) => {
  const phi = interleavedGradientNoise(screenCoordinate.xy).mul(6.28318530718);
  let sum: Node<'float'> = float(0);
  for (let i = 0; i < 8; i++) sum = sum.add((depthTexture as unknown as ReturnType<typeof texture>).sample(coord.xy.add(vogelDiskSample(i, 8, phi).mul(texel))).compare(coord.z) as unknown as Node<'float'>);
  return sum.div(8);
});

export async function createStage(canvas: HTMLCanvasElement, opts: StageOptions = {}): Promise<StageHandle> {
  const renderer = new WebGPURenderer({ canvas, antialias: false, forceWebGL: opts.forceWebGL ?? false, powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  await renderer.init();
  const backend = (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'webgpu' : 'webgl2';

  // Forward+ on WebGPU: 1.2 ms less than one shader term per light (1080p, M4), and shorter shaders.
  renderer.lighting = backend === 'webgpu' ? new ClusteredLighting(16, 64, 24, FIXTURES + FLASHES) : new PooledLighting();

  const scene = new Scene();
  scene.background = U.voidColor.value;
  const layers = { ground: new Group(), props: new Group(), actors: new Group(), fx: new Group() };
  for (const [name, g] of Object.entries(layers)) {
    g.name = name;
    scene.add(g);
  }
  const cam = new IsoCamera();
  const camera = cam.camera;
  camera.layers.enable(HERO_SHADOW_LAYER);

  const key = new DirectionalLight();
  key.name = 'key light';
  key.castShadow = true;
  key.shadow.bias = -0.0008;
  key.shadow.normalBias = 0.035;
  key.shadow.radius = 2.4;
  // As long as only layer 0 is set, three gives a shadow camera the layers of the view, and low props would come back.
  key.shadow.camera.layers.enable(HERO_SHADOW_LAYER + 1);
  scene.add(key, key.target);
  const fill = new DirectionalLight();
  fill.name = 'front fill';
  fill.position.copy(FILL_DIR);
  const hemi = new HemisphereLight();
  scene.add(fill, hemi);
  const lights = new PooledLights(scene);
  const heroLight = new HeroLight(scene);

  /** Light that is added: it has no surface for the occlusion, and fog swallows it instead of adding its own colour. */
  const isLight = (builder: NodeBuilder): boolean => builder.material?.blending === AdditiveBlending;

  // Fog as (colour, amount) so that both come from one evaluation of the noise.
  const viewDistance = cameraViewMatrix.mul(vec4(positionWorld, 1)).z.negate();
  const air = atmosphere(positionWorld, viewDistance).toVar();
  scene.fogNode = Fn((_: unknown, builder: NodeBuilder) => vec4(mix(output.rgb, isLight(builder) ? vec3(0) : air.rgb, air.a), output.a))();

  // ---- scene pass -------------------------------------------------------------------------------------------------
  const scenePass = pass(scene, camera, { samples: SAMPLES[backend] });
  // All three carry the alpha of the surface and blend like it. Otherwise every transparent sprite without an mrtNode of
  // its own would stamp its whole quad into the occlusion and glow inputs.
  const facing = Fn((_: unknown, builder: NodeBuilder) => (isLight(builder) ? vec4(0) : vec4(packNormalToRGB(normalView), output.a)));
  const targets = mrt({ output, normal: facing(), emissive: vec4(emissive, output.a) });
  targets.setBlendMode('normal', new BlendMode(MaterialBlending));
  targets.setBlendMode('emissive', new BlendMode(MaterialBlending));
  scenePass.setMRT(targets);
  // Eight bits are enough for occlusion. The glow target needs its alpha for blending, so it cannot use a packed float format.
  scenePass.getTexture('normal').type = UnsignedByteType;
  const colour = scenePass.getTextureNode('output');
  const glowSource = scenePass.getTextureNode('emissive');
  const depth = scenePass.getTextureNode('depth');
  const normals = scenePass.getTextureNode('normal');

  const uTexel = uniform(new Vector2());
  const uNear = uniform(camera.near);
  const uFar = uniform(camera.far);
  const uInvProjection = uniform(camera.projectionMatrixInverse);
  const uCameraWorld = uniform(camera.matrixWorld);
  const viewAt = (uv: Node<'vec2'>): Node<'float'> => depthToViewZ(depth.sample(uv).r, uNear, uFar, camera).negate();

  // ---- ambient occlusion: half resolution, two depth-aware blurs, depth-aware upsampling ----------------------------
  // The scene depth is multisampled and slow to read many times, so everything below works on one half-size copy.
  const halfDepth = rtt(vec4(depth.sample(screenUV).r, 0, 0, 1), null, null, { type: FloatType, format: RedFormat, minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: false });
  const halfViewAt = (uv: Node<'vec2'>): Node<'float'> => depthToViewZ(halfDepth.sample(uv).r, uNear, uFar, camera).negate();
  const occlusion = ao(halfDepth, sample((uv) => unpackRGBToNormal(normals.sample(uv).rgb)), camera);
  occlusion.radius.value = 0.85;
  occlusion.thickness.value = 1.2;
  occlusion.scale.value = 1.15;
  const uHalfTexel = uniform(new Vector2());
  const EDGE = 6;
  const blur = (source: (uv: Node<'vec2'>) => Node<'vec2'>, axis: Node<'vec2'>): Node<'vec4'> => {
    const centre = source(screenUV);
    let sum: Node<'float'> = centre.x;
    let weight: Node<'float'> = float(1);
    for (const i of [-2, -1, 1, 2]) {
      const s = source(screenUV.add(axis.mul(i))).toVar();
      const w = s.y.sub(centre.y).abs().mul(-EDGE).exp().mul(Math.exp(-i * i * 0.18)).toVar();
      sum = sum.add(s.x.mul(w));
      weight = weight.add(w);
    }
    return vec4(sum.div(weight), centre.y, 0, 1);
  };
  const rtOptions = { type: HalfFloatType, format: RGFormat, depthBuffer: false } as const;
  const rawAo = occlusion.getTextureNode();
  const aoX = rtt(blur((uv) => vec2(rawAo.sample(uv).r, halfViewAt(uv)), vec2(uHalfTexel.x, 0)), null, null, rtOptions);
  const aoXY = rtt(blur((uv) => aoX.sample(uv).rg, vec2(0, uHalfTexel.y)), null, null, rtOptions);

  const glow = bloom(glowSource, 0.1, 0, 0);

  const LUMA = vec3(0.2126, 0.7152, 0.0722);
  // ---- haze: distance takes the fine contrast, not the brightness -----------------------------------------------------
  // A fifth of the size: four bilinear taps average all 25 pixels, and the upsampling is already the blur.
  const uSoftTexel = uniform(new Vector2());
  // Averaged as c / (1 + luma): otherwise one flame outshines the 24 pixels around it, and the whole square is white after the tone curve.
  const softTap = (x: number, y: number): Node<'vec3'> => {
    const c = colour.sample(screenUV.add(uSoftTexel.mul(vec2(x, y)))).rgb.toVar();
    return c.div(c.dot(LUMA).add(1));
  };
  const soft = rtt(vec4(softTap(-0.25, -0.25).add(softTap(0.25, -0.25)).add(softTap(-0.25, 0.25)).add(softTap(0.25, 0.25)).mul(0.25), 1), null, null, { type: HalfFloatType, depthBuffer: false });
  /** Four taps between its pixels: with a single one a small flame far away shows as a block of squares. */
  const softened = (uv: Node<'vec2'>): Node<'vec3'> => {
    const tap = (x: number, y: number): Node<'vec3'> => soft.sample(uv.add(uSoftTexel.mul(vec2(x, y)))).rgb;
    const c = tap(-0.5, -0.5).add(tap(0.5, -0.5)).add(tap(-0.5, 0.5)).add(tap(0.5, 0.5)).mul(0.25).toVar();
    return c.div(c.dot(LUMA).oneMinus().max(0.02));
  };
  /** View depth of the hero. */
  const uFocus = uniform(16);
  /** View depth that counts per metre above the foot: at the sine of the pitch the whole wall is as hazy as its foot, above it the top more. */
  const uRise = uniform(0.74);

  // ---- grade ------------------------------------------------------------------------------------------------------
  const uHurt = uniform(0);
  const uHurtTint = uniform(new Vector3(...HURT_TINT.ember));
  const uDeath = uniform(0);
  const uExposure = uniform(1);
  const uSaturation = uniform(1);
  const uContrast = uniform(1);
  const uShadowTint = uniform(new Color());
  const uLightTint = uniform(new Color());
  const uVignette = uniform(0.3);
  const uFloor = uniform(0.33);
  const uSharpen = uniform(0.5);
  const uGrain = uniform(0.011);
  const uGrainShift = uniform(new Vector2());

  const grade = (withAo: boolean): Node<'vec4'> => Fn(() => {
    const uv = screenUV;
    const c = colour.sample(uv).rgb.toVar();
    const view = viewAt(uv).toVar();
    const around = (x: number, y: number): Node<'float'> => colour.sample(uv.add(uTexel.mul(vec2(x, y)))).rgb.dot(LUMA);
    const ring = around(1, 0).add(around(-1, 0)).add(around(0, 1)).add(around(0, -1)).mul(0.25).toVar();
    const l = c.dot(LUMA).toVar();
    // Sharpening on relative contrast, limited, so it neither rings at bright edges nor lifts noise in the dark.
    c.mulAssign(l.sub(ring).div(l.add(ring).add(0.004)).clamp(-0.22, 0.22).mul(uSharpen).add(1));
    const world = uCameraWorld.mul(vec4(getViewPosition(uv, depth.sample(uv).r, uInvProjection), 1)).xyz.toVar();
    // The depth of the foot counts. The top of a far wall is as near to the camera as the hero and would stay sharp above soft ground.
    const foot = view.add(world.y.max(0).mul(uRise));
    c.assign(mix(c, softened(uv), smoothstep(float(HAZE.from), float(HAZE.to), foot.div(uFocus).sub(1)).mul(HAZE.most)));

    if (withAo) {
      const at = uv.div(uHalfTexel).sub(0.5);
      const base = floor(at).add(0.5).mul(uHalfTexel).toVar();
      const f = at.fract().toVar();
      // Where no sample has the depth of the pixel (the edge of a body), it stays free: from 0 it would turn black.
      let sum: Node<'float'> = float(0.0001);
      let weight: Node<'float'> = float(0.0001);
      for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
        const s = aoXY.sample(base.add(uHalfTexel.mul(vec2(x, y)))).rg.toVar();
        const w = mix(f.x.oneMinus(), f.x, x).mul(mix(f.y.oneMinus(), f.y, y)).add(0.02).mul(s.y.sub(view).abs().mul(-EDGE * 2).exp()).toVar();
        sum = sum.add(s.x.mul(w));
        weight = weight.add(w);
      }
      // Occlusion belongs to ambient light only: it fades where direct light, glow or fog make up the pixel.
      const { depth: far, low } = stillFog(world.y, view);
      const glowShare = glowSource.sample(uv).rgb.dot(LUMA).div(l.add(0.01)).clamp();
      const keep = far.max(low).max(glowShare).max(smoothstep(float(0.08), float(0.9), l).mul(0.6));
      c.mulAssign(mix(sum.div(weight), 1, keep));
    }
    c.addAssign(glow.rgb);
    c.mulAssign(uExposure);

    const toned = acesFilmicToneMapping(c, float(1));
    const e = (sRGBTransferOETF(toned) as Node<'vec3'>).toVar();
    const el = e.dot(LUMA).toVar();
    e.assign(mix(vec3(el), e, uSaturation));
    e.assign(e.sub(0.35).mul(uContrast).add(0.35));
    e.addAssign(uShadowTint.rgb.mul(el.oneMinus().pow(3)).add(uLightTint.rgb.mul(smoothstep(float(0.25), float(0.8), el))));

    const n = uv.sub(0.5).mul(2).toVar();
    const edge = n.x.mul(n.x).mul(0.75).add(n.y.mul(n.y).mul(0.25)).toVar();
    const bottom = smoothstep(float(0.68), float(1), uv.y);
    e.mulAssign(edge.mul(uVignette).oneMinus().mul(bottom.mul(uFloor).oneMinus()));

    const grey = e.dot(LUMA);
    const rim = smoothstep(float(0.3), float(1.05), edge.add(n.y.abs().mul(0.15)));
    e.assign(mix(e, uHurtTint.mul(grey.mul(0.6).add(0.9)), rim.mul(uHurt).mul(0.85)));
    e.assign(mix(e, vec3(grey).mul(vec3(0.82, 0.84, 0.88)).mul(0.7), uDeath.mul(0.9)));

    const grain = texture(NOISE, floor(screenCoordinate.xy).add(0.5).div(256).add(uGrainShift)).a.sub(0.5);
    e.addAssign(grain.mul(uGrain).mul(e.dot(LUMA).mul(-0.6).add(1.2)));
    return vec4(e.max(0), 1);
  })();

  const pipeline = new RenderPipeline(renderer);
  pipeline.outputColorTransform = false;

  // ---- key shadow -------------------------------------------------------------------------------------------------
  const lightX = new Vector3(0, 1, 0).cross(KEY_DIR).normalize();
  const lightY = new Vector3().copy(KEY_DIR).cross(lightX);
  const corner = new Vector3();
  const box = { x0: 0, x1: 0, y0: 0, y1: 0 };
  const FAR_LIGHT = 32;
  /** Receivers up to this height count when the shadow box is fitted to the view. */
  const RECEIVER_TOP = 3;
  /** Longest view distance to cover in free camera, where the horizon can be visible. */
  const MAX_REACH = 34;

  /**
   * Fits the shadow box to what the camera sees and moves it in whole texels of the light's own plane, so shadow edges
   * stand still while the hero walks.
   */
  const fitShadow = (): void => {
    box.x0 = box.y0 = Infinity;
    box.x1 = box.y1 = -Infinity;
    for (let i = 0; i < 8; i++) {
      corner.set(i & 1 ? 1 : -1, i & 2 ? 1 : -1, 0.5).unproject(camera).sub(camera.position).normalize();
      const plane = i & 4 ? RECEIVER_TOP : 0;
      const down = (plane - camera.position.y) / Math.min(corner.y, -1e-3);
      corner.multiplyScalar(Math.max(0, Math.min(down, MAX_REACH))).add(camera.position);
      const x = corner.dot(lightX);
      const y = corner.dot(lightY);
      box.x0 = Math.min(box.x0, x);
      box.x1 = Math.max(box.x1, x);
      box.y0 = Math.min(box.y0, y);
      box.y1 = Math.max(box.y1, y);
    }
    const w = Math.ceil((box.x1 - box.x0) / 0.75) * 0.75 + 0.75;
    const h = Math.ceil((box.y1 - box.y0) / 0.75) * 0.75 + 0.75;
    const sc = key.shadow.camera;
    if (sc.right * 2 !== w || sc.top * 2 !== h) {
      sc.left = -w / 2;
      sc.right = w / 2;
      sc.bottom = -h / 2;
      sc.top = h / 2;
      sc.near = 1;
      sc.far = FAR_LIGHT * 2.2;
      sc.updateProjectionMatrix();
    }
    const tx = w / key.shadow.mapSize.x;
    const ty = h / key.shadow.mapSize.y;
    const cx = Math.round((box.x0 + box.x1) / 2 / tx) * tx;
    const cy = Math.round((box.y0 + box.y1) / 2 / ty) * ty;
    const cz = U.hero.value.dot(KEY_DIR);
    key.target.position.set(0, 0, 0).addScaledVector(lightX, cx).addScaledVector(lightY, cy).addScaledVector(KEY_DIR, cz);
    key.position.copy(key.target.position).addScaledVector(KEY_DIR, FAR_LIGHT);
  };

  const filter = (light: { shadow: { mapSize: { x: number; y: number }; radius: number; filterNode: unknown } }) => {
    const texel = uniform(new Vector2());
    light.shadow.filterNode = ({ depthTexture, shadowCoord }: { depthTexture: Parameters<typeof texture>[0]; shadowCoord: Node<'vec3'> }) => softShadow(texture(depthTexture), shadowCoord, texel);
    return () => void texel.value.set(light.shadow.radius / light.shadow.mapSize.x, light.shadow.radius / light.shadow.mapSize.y);
  };
  const updateFilters = [filter(key), filter(heroLight.light)];

  // ---- mood -------------------------------------------------------------------------------------------------------
  const cur = cloneMood(MOODS.snow);
  const from = cloneMood(cur);
  let to = MOODS.snow;
  let target: ZoneMood = 'snow';
  let moodT = 1;
  let moodDur = 1;
  const weights = { snow: 1, crypt: 0, boss: 0 };
  const start = { ...weights };
  const applyMood = (k: number): void => {
    for (const c of COLOURS) cur[c].lerpColors(from[c], to[c], k);
    for (const s of SCALARS) cur[s] = lerp(from[s], to[s], k);
    key.color.copy(cur.key);
    key.intensity = cur.keyI;
    fill.color.copy(cur.fill);
    fill.intensity = cur.fillI;
    hemi.color.copy(cur.sky);
    hemi.groundColor.copy(cur.ground);
    hemi.intensity = cur.hemiI;
    U.ambient.value.copy(cur.sky).multiplyScalar(cur.hemiI);
    U.heroFront.value.copy(cur.hero).lerp(WHITE, 0.6).multiplyScalar(cur.frontI);
    lights.power = cur.lamps;
    U.fogColor.value.copy(cur.fog);
    U.voidColor.value.copy(cur.void);
    U.fogDensity.value = cur.fogD;
    U.mist.value = cur.mist;
    U.wetness.value = cur.wet;
    uExposure.value = cur.exposure;
    glow.strength.value = cur.bloom;
    uSaturation.value = cur.saturation;
    uContrast.value = cur.contrast;
    uShadowTint.value.copy(cur.shadowTint);
    uLightTint.value.copy(cur.lightTint);
    uVignette.value = cur.vignette;
    uFloor.value = cur.floor;
    for (const m of ZONES) {
      weights[m] = lerp(start[m], m === target ? 1 : 0, k);
      U[m].value = weights[m];
    }
  };
  applyMood(1);

  // ---- quality and resolution -------------------------------------------------------------------------------------
  const governor = new ResolutionGovernor();
  const applyResolution = (): void => {
    const level = QUALITY[backend][stage.quality];
    const scale = level.scale * governor.scale;
    scenePass.setResolutionScale(scale);
    occlusion.resolutionScale = scale * 0.5;
    halfDepth.setResolutionScale(scale * 0.5);
    aoX.setResolutionScale(scale * 0.5);
    aoXY.setResolutionScale(scale * 0.5);
    glow.setResolutionScale(scale * level.bloomScale);
    soft.setResolutionScale(scale * 0.2);
    const w = Math.max(1, renderer.domElement.width);
    const h = Math.max(1, renderer.domElement.height);
    uTexel.value.set(1 / Math.floor(w * scale), 1 / Math.floor(h * scale));
    uHalfTexel.value.set(1 / Math.floor(w * scale * 0.5), 1 / Math.floor(h * scale * 0.5));
    uSoftTexel.value.set(1 / Math.floor(w * scale * 0.2), 1 / Math.floor(h * scale * 0.2));
  };
  const applyQuality = (): void => {
    const level = QUALITY[backend][stage.quality];
    key.shadow.mapSize.set(level.keyMap, level.keyMap);
    heroLight.light.shadow.mapSize.set(level.heroMap, level.heroMap);
    for (const f of updateFilters) f();
    if (level.ao > 0) occlusion.samples.value = level.ao;
    pipeline.outputNode = grade(level.ao > 0);
    pipeline.needsUpdate = true;
  };

  /**
   * Everything below layers.actors joins the hero light's shadow layer: at once when a view is added, within half a second
   * for parts that change deeper in the tree (equipment).
   */
  let casters = -1;
  let enrolIn = 0;
  const enrolCasters = (): void => {
    const { actors } = layers;
    if (actors.children.length === casters && --enrolIn > 0) return;
    casters = actors.children.length;
    enrolIn = 30;
    actors.traverse(enrol);
  };

  let frameMs = 16.7;
  let time = 0;
  let grainClock = 0;
  let isLost = false;
  const updateFrame = (dt: number): void => {
    time += dt;
    U.time.value = time;
    U.windShift.value.addScaledVector(U.wind.value, dt);
    if (moodT < 1) {
      moodT = Math.min(1, moodT + dt / moodDur);
      applyMood(moodT * moodT * (3 - 2 * moodT));
    }
    grainClock += dt;
    if (grainClock > 1 / 24) {
      grainClock %= 1 / 24;
      uGrainShift.value.set(Math.floor(Math.random() * 256) / 256, Math.floor(Math.random() * 256) / 256);
    }
    const h = U.hero.value;
    uFocus.value = Math.hypot(camera.position.x - h.x, camera.position.y, camera.position.z - h.z);
    uRise.value = cur.rise;
    U.fogStart.value = uFocus.value + cur.fogStart;
    fitShadow();
    heroLight.update(h.x, h.z, cur.heroY, cur.heroBack, cur.hero, cur.heroI * (1 + GATHER * U.gather.value));
    lights.update(h.x, h.z, time, dt);
    enrolCasters();
  };

  const stage: StageHandle = {
    renderer, scene, cam, lights, backend, layers,
    quality: opts.quality ?? 'high',
    autoResolution: true,
    onLost: null,
    get lost() { return isLost; },
    get resolution() { return QUALITY[backend][stage.quality].scale * governor.scale; },
    width: 1, height: 1,
    setMood(mood, seconds) {
      const cut = seconds < 0.02;
      if (mood === target && (moodT >= 1 || !cut)) return;
      for (const c of COLOURS) from[c].copy(cur[c]);
      for (const s of SCALARS) from[s] = cur[s];
      Object.assign(start, weights);
      to = MOODS[mood];
      target = mood;
      moodT = cut ? 1 : 0;
      moodDur = seconds;
      if (cut) applyMood(1);
    },
    setQuality(q) {
      stage.quality = q;
      governor.reset();
      applyQuality();
      stage.resize(stage.width, stage.height);
    },
    setHurt(v) { uHurt.value = v; },
    setDeath(v) { uDeath.value = v; },
    setWarnings(set) { uHurtTint.value.set(...HURT_TINT[set]); },
    resize(width, height) {
      stage.width = Math.max(1, width);
      stage.height = Math.max(1, height);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, QUALITY[backend][stage.quality].maxPixelRatio));
      renderer.setSize(stage.width, stage.height, false);
      cam.setSize(stage.width, stage.height);
      applyResolution();
    },
    render(dt) {
      if (isLost) return;
      frameMs = lerp(frameMs, dt * 1000, 0.05);
      if (stage.autoResolution && governor.sample(dt * 1000)) applyResolution();
      updateFrame(dt);
      pipeline.render();
    },
    async precompile() {
      if (isLost) return;
      updateFrame(0);
      const restore = reveal(scene);
      try {
        await scenePass.compileAsync(renderer);
        // The shadow and post passes compile on first use: draw once behind the loading screen.
        pipeline.render();
      } finally {
        restore();
      }
    },
    info(): StageInfo {
      const m = renderer.info.memory;
      return { fps: 1000 / frameMs, frameMs, drawCalls: renderer.info.render.drawCalls, triangles: renderer.info.render.triangles, geometries: m.geometries, textures: m.textures, programs: m.programs, memoryMb: m.total / 1048576 };
    },
    dispose() {
      isLost = true;
      lights.dispose();
      heroLight.dispose();
      key.dispose();
      fill.dispose();
      hemi.dispose();
      occlusion.dispose();
      halfDepth.dispose();
      aoX.dispose();
      aoXY.dispose();
      soft.dispose();
      glow.dispose();
      scenePass.dispose();
      pipeline.dispose();
      NOISE.dispose();
      GROUND.dispose();
      void renderer.dispose();
    },
  };
  // three says nothing about a device that somebody destroyed. The picture is gone all the same, unless dispose() did it.
  const { device } = renderer.backend as { device?: GPUDevice };
  void device?.lost.then((info) => {
    if (info.reason === 'destroyed') renderer.onDeviceLost({ api: 'WebGPU', message: info.message, reason: info.reason, originalEvent: info });
  });
  const report = renderer.onDeviceLost;
  renderer.onDeviceLost = (info) => {
    if (isLost) return;
    report.call(renderer, info);
    isLost = true;
    stage.onLost?.(info.message || String(info.reason ?? 'device lost'));
  };
  applyQuality();
  return stage;
}
