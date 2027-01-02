import type { Group, PerspectiveCamera, Scene, WebGPURenderer } from 'three/webgpu';
import type { LevelDef, LightDef, ZoneMood } from '@/contracts/level';
import type { VfxParams } from '@/contracts/vfx-preset';
import type { GameSettings } from '../api';
import type { World } from '../sim/world';

export type Quality = 'low' | 'medium' | 'high';

/** Screen helpers use CSS pixels of the canvas. */
export interface IsoCam {
  readonly camera: PerspectiveCamera;
  /** What the player sees of the ground, for World.view. */
  readonly narrow: number;
  readonly near: number;
  /** Rigid follow of the interpolated hero position; `dt` real seconds. Applies zoom, shake or free orbit. */
  update(x: number, z: number, vx: number, vz: number, dt: number): void;
  snap(x: number, z: number): void;
  /** level 1..4 from Ev.Shake, scaled by the user setting. */
  shake(level: number): void;
  setShakeScale(v: number): void;
  /** Wheel zoom step, -1 closer, +1 farther. */
  zoomBy(step: number): void;
  /** Distance factor of the place or fight, on top of the wheel: CAMERA.framing.{normal, camp, elite, boss}. Eased, quick out and slow in. */
  setFraming(factor: number): void;
  setFree(on: boolean): void;
  orbit(dYaw: number, dPitch: number): void;
  screenToGround(px: number, py: number, out: { x: number; z: number }): boolean;
  worldToScreen(x: number, y: number, z: number, out: { x: number; y: number; visible: boolean }): void;
  /** True for a point in the picture, or beside it by less than `beside` of its half width or height. */
  shows(x: number, y: number, z: number, beside: number): boolean;
}

/** A fixed number of point lights that never changes, so materials never recompile. */
export interface LightPool {
  /** Fixtures of the level. The nearest ones to the hero get real lights, cross-faded. */
  setStatic(lights: readonly LightDef[]): void;
  /** Short flash: rises in 1-2 frames, then falls over `life` seconds. */
  flash(x: number, y: number, z: number, color: number, intensity: number, radius: number, life: number): void;
  update(hx: number, hz: number, time: number, dt: number): void;
}

export interface StageInfo {
  fps: number;
  frameMs: number;
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  programs: number;
  memoryMb: number;
}

export interface Stage {
  readonly renderer: WebGPURenderer;
  readonly scene: Scene;
  readonly cam: IsoCam;
  readonly lights: LightPool;
  readonly backend: 'webgpu' | 'webgl2';
  quality: Quality;
  /** Parents for scene content, drawn in this order for transparents. */
  readonly layers: { ground: Group; props: Group; actors: Group; fx: Group };
  width: number;
  height: number;
  setMood(mood: ZoneMood, seconds: number): void;
  setQuality(q: Quality): void;
  /** Screen-edge effects: 0..1 low-life vignette, 0..1 desaturation on death. */
  setHurt(v: number): void;
  setDeath(v: number): void;
  /** 0..1: how dark the whole picture is. */
  setVeil(v: number): void;
  /** Colour of the low-life edge, from the set of warning colours. */
  setWarnings(set: GameSettings['warnings']): void;
  resize(width: number, height: number): void;
  /** Updates uniforms and lights, then draws. `dt` real seconds. */
  render(dt: number): void;
  /** Compiles and uploads everything in the scene ahead of time, hidden objects too. */
  precompile(): Promise<void>;
  info(): StageInfo;
  dispose(): void;
}

export interface LevelView {
  /** Per frame: occluder fade around the hero, animated gates, breakables, fixtures. */
  update(w: World, dt: number): void;
  readonly level: LevelDef;
  dispose(): void;
  /** Station i of LevelDef.stations was used: chest lid opens, shrine goes dark. `false` for an exit hides its portal. */
  setStation(i: number, active: boolean): void;
}

export interface Actors {
  /** alpha = interpolation between the last two sim steps, dt = real seconds. */
  sync(w: World, alpha: number, dt: number): void;
  /** World position of a hero socket this frame, for VFX. */
  heroSocket(name: 'right' | 'left' | 'chest' | 'head', out: { x: number; y: number; z: number }): void;
  setEquipment(weaponBase: string | null, helmBase: string | null, armorBase: string | null): void;
  /** Interpolated hero transform used by camera and uniforms. */
  readonly hero: { x: number; z: number; yaw: number };
  dispose(): void;
}

export interface Vfx {
  play(id: string, p: Partial<VfxParams>): void;
  /** Reads World.events once per frame. */
  onEvents(w: World): void;
  update(w: World, dt: number): void;
  /** Live instance count, for budgets and tests. */
  readonly active: number;
  warmup(): Promise<void>;
  dispose(): void;
}
