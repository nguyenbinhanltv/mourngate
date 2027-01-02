import { PerspectiveCamera, Vector3 } from 'three/webgpu';
import { clamp, clamp01, damp, lerp } from '../core/math';
import type { IsoCam } from './types';

/**
 * Measured from the reference (docs/reference/raw/camera.md): pitch 47.7 deg, vertical FOV 35 deg, fixed yaw, rigidly
 * locked to the hero (no look-ahead, no lag), feet at 47 % of the screen height, hero 15.3 % tall. The distance is the
 * measured 14.7 m scaled to our 2.05 m hero.
 */
export const CAMERA = {
  pitchDeg: 47.7,
  fovDeg: 35,
  /**
   * The shape of the picture, width by height, that all of this was measured at. A narrower one keeps its width and shows more above and
   * below instead, down to `narrowest`, where the HUD begins to shrink too (ui/nameplates.ts). Past that the sides are lost, and the
   * simulation is told how much of them (World.view).
   */
  shape: 16 / 9,
  narrowest: 4 / 3,
  distance: 15.9,
  /** Look point: hero position shifted towards the camera, metres. */
  lookBack: 0.42,
  /** The same at the camp framing, where his feet stand at 51 % instead of 47 %. */
  campBack: -0.1,
  /** Factors on the distance: wheel range, and the framing of a place or fight. */
  zoomMin: 0.75,
  zoomMax: 1.2,
  zoomRate: 6,
  framing: { normal: 1, camp: 0.79, elite: 1.2, boss: 1.5 },
  /** 95 % of the way out after 0.5 s, 98 % of the way back in after 2.2 s. */
  framingOut: 6,
  framingIn: 1.78,
  /** offset = amp * exp(-t / tau) * sin(2 pi hz t) of the screen height, levels 1..4; peaks 0.14, 0.25, 0.35 and 0.7 %. */
  shakeAmp: [0, 0.0021, 0.0037, 0.0043, 0.0085],
  shakeHz: [0, 10, 6, 5.5, 5.5],
  shakeTau: [0, 0.06, 0.1, 0.23, 0.23],
  shakeSide: 0.1,
  /** A hero who jumps farther than this in one frame (blink) is caught up with at constant speed in panTime. */
  panFrom: 1.4,
  panTime: 0.25,
} as const;

const _v = new Vector3();

export class IsoCamera implements IsoCam {
  readonly camera = new PerspectiveCamera(CAMERA.fovDeg, CAMERA.shape, 1, 140);
  private tx = 0;
  private tz = 0;
  private zoom = 1;
  private wantZoom = 1;
  private framing = 1;
  private wantFraming = 1;
  /** What is left of a blink, metres at its start, and the time since. */
  private panX = 0;
  private panZ = 0;
  private panT: number = CAMERA.panTime;
  private yaw = 0;
  private pitch = (CAMERA.pitchDeg * Math.PI) / 180;
  private free = false;
  private shakeLevel = 0;
  private shakeT = 0;
  private shakeScale = 1;
  private width = 1;
  private height = 1;

  setSize(w: number, h: number): void {
    this.width = w;
    this.height = h;
    const shape = (this.camera.aspect = w / h);
    const taller = Math.max(1, CAMERA.shape / Math.max(shape, CAMERA.narrowest));
    this.camera.fov = (Math.atan(Math.tan((CAMERA.fovDeg * Math.PI) / 360) * taller) * 360) / Math.PI;
    this.camera.updateProjectionMatrix();
  }

  /** Share of the full width that the screen shows, and how close the player has zoomed in; 1 for all there is to see, or more. */
  get narrow(): number {
    return Math.min(1, this.camera.aspect / CAMERA.narrowest);
  }
  get near(): number {
    return Math.min(1, this.zoom);
  }

  snap(x: number, z: number): void {
    this.tx = x;
    this.tz = z;
    this.panT = CAMERA.panTime;
    this.zoom = this.wantZoom;
    this.framing = this.wantFraming;
    this.place(0);
  }

  /** x, z must be the interpolated hero position: the camera adds no smoothing of its own. */
  update(x: number, z: number, _vx: number, _vz: number, dt: number): void {
    const dx = this.tx - x;
    const dz = this.tz - z;
    if (dx * dx + dz * dz > CAMERA.panFrom * CAMERA.panFrom) {
      const left = this.panLeft();
      this.panX = dx + this.panX * left;
      this.panZ = dz + this.panZ * left;
      this.panT = 0;
    } else this.panT = Math.min(CAMERA.panTime, this.panT + dt);
    this.tx = x;
    this.tz = z;
    this.zoom = damp(this.zoom, this.wantZoom, CAMERA.zoomRate, dt);
    this.framing = damp(this.framing, this.wantFraming, this.wantFraming > this.framing ? CAMERA.framingOut : CAMERA.framingIn, dt);
    this.place(dt);
  }

  private panLeft(): number {
    return 1 - this.panT / CAMERA.panTime;
  }

  private place(dt: number): void {
    if (!this.free) {
      this.yaw = 0;
      this.pitch = (CAMERA.pitchDeg * Math.PI) / 180;
    }
    const dist = CAMERA.distance * this.zoom * this.framing;
    const pan = this.panLeft();
    const c = Math.cos(this.pitch);
    const back = lerp(CAMERA.lookBack, CAMERA.campBack, clamp01((1 - this.framing) / (1 - CAMERA.framing.camp)));
    const lx = this.tx + this.panX * pan + Math.sin(this.yaw) * back;
    const lz = this.tz + this.panZ * pan + Math.cos(this.yaw) * back;
    this.camera.position.set(lx + Math.sin(this.yaw) * c * dist, Math.sin(this.pitch) * dist, lz + Math.cos(this.yaw) * c * dist);
    this.camera.lookAt(lx, 0, lz);
    if (this.shakeLevel > 0) {
      this.shakeT += dt;
      const tau = CAMERA.shakeTau[this.shakeLevel]!;
      if (this.shakeT > tau * 5) this.shakeLevel = 0;
      else {
        const span = 2 * Math.tan((this.camera.fov * Math.PI) / 360) * dist;
        const v = CAMERA.shakeAmp[this.shakeLevel]! * Math.exp(-this.shakeT / tau) * Math.sin(this.shakeT * CAMERA.shakeHz[this.shakeLevel]! * Math.PI * 2) * span * this.shakeScale;
        this.camera.translateY(v);
        this.camera.translateX(v * CAMERA.shakeSide);
      }
    }
    this.camera.updateMatrixWorld();
  }

  /** Never stacks: a weaker shake does not interrupt a stronger one that is still visible. */
  shake(level: number): void {
    const l = clamp(Math.round(level), 0, 4);
    if (l === 0 || (l < this.shakeLevel && this.shakeT < CAMERA.shakeTau[this.shakeLevel]! * 2)) return;
    this.shakeLevel = l;
    this.shakeT = 0;
  }
  setShakeScale(v: number): void {
    this.shakeScale = v;
  }
  zoomBy(step: number): void {
    this.wantZoom = clamp(this.wantZoom + step * 0.075, CAMERA.zoomMin, CAMERA.zoomMax);
  }
  setFraming(factor: number): void {
    this.wantFraming = clamp(factor, 0.5, 2);
  }
  setFree(on: boolean): void {
    this.free = on;
  }
  orbit(dYaw: number, dPitch: number): void {
    if (!this.free) return;
    this.yaw += dYaw;
    this.pitch = clamp(this.pitch + dPitch, 0.12, 1.5);
  }

  screenToGround(px: number, py: number, out: { x: number; z: number }): boolean {
    _v.set((px / this.width) * 2 - 1, 1 - (py / this.height) * 2, 0.5).unproject(this.camera);
    const p = this.camera.position;
    const dy = _v.y - p.y;
    if (dy > -1e-4) return false;
    const t = -p.y / dy;
    out.x = p.x + (_v.x - p.x) * t;
    out.z = p.z + (_v.z - p.z) * t;
    return true;
  }

  worldToScreen(x: number, y: number, z: number, out: { x: number; y: number; visible: boolean }): void {
    _v.set(x, y, z).project(this.camera);
    out.x = (_v.x * 0.5 + 0.5) * this.width;
    out.y = (0.5 - _v.y * 0.5) * this.height;
    out.visible = _v.z < 1 && _v.x > -1.15 && _v.x < 1.15 && _v.y > -1.2 && _v.y < 1.2;
  }

  shows(x: number, y: number, z: number, beside: number): boolean {
    _v.set(x, y, z).project(this.camera);
    return _v.z < 1 && Math.abs(_v.x) < 1 + beside && Math.abs(_v.y) < 1 + beside;
  }
}
