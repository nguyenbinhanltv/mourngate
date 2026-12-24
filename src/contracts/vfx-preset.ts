import type { Object3D } from 'three/webgpu';

/**
 * One effect. src/game/vfx/presets/<id>.ts default-exports a VfxPreset. Pure Three.js: no sim, UI or studio imports, so
 * the same file runs in the game, in ?vfx=<id> preview and in aaa-studio's sandbox (uProgress scrubbing).
 * Phases on one 0..1 timeline: anticipation [0, impactAt) -> impact at impactAt -> aftermath (impactAt, 1].
 */
export interface VfxParams {
  x: number;
  y: number;
  z: number;
  /** Radians, forward = (sin yaw, cos yaw). */
  yaw: number;
  /** Metres. Presets scale to it. */
  radius: number;
  /** Optional second point (beams, chains). */
  tx: number;
  ty: number;
  tz: number;
  /** 0..1 strength: crit, combo step, charge. */
  power: number;
  /** Free integer: combo step, variant. */
  variant: number;
  /** Overrides the preset duration when > 0. */
  duration: number;
}

export interface VfxInstance {
  readonly object: Object3D;
  /** Restart at progress 0 with new parameters. Must not allocate GPU resources. */
  trigger(p: Readonly<VfxParams>): void;
  /** progress 0..1. Must be a pure function of progress for shaders, so scrubbing works. */
  update(dt: number, progress: number): void;
  dispose(): void;
}

export interface VfxPreset {
  id: string;
  /** Seconds. */
  duration: number;
  /** 0..1 */
  impactAt: number;
  /** Instances kept in the pool. The oldest is reused when all are busy. */
  pool: number;
  /** Peak emissive light for the shared light pool, or none. */
  light?: { color: number; intensity: number; radius: number };
  create(): VfxInstance;
}
