import { Life } from '../core/ids';
import { bellAt, lidAt } from '../core/input';
import type { IsoCam } from '../render/types';
import type { World } from '../sim/world';
import { css, makeCanvas, type Rgb } from './icons';

export type CursorKind = 'point' | 'attack' | 'loot' | 'use';
const EDGE: Readonly<Record<CursorKind, Rgb>> = { point: [196, 214, 214], attack: [236, 76, 56], loot: [242, 176, 84], use: [122, 226, 206] };
const SIZE = 34;

/** A forged nail bent into an arrow; the colour of the lit edge tells what a click will do. Hot spot at the tip. */
export function paintCursor(kind: CursorKind, scale: number): HTMLCanvasElement {
  const c = makeCanvas(SIZE * scale, SIZE * scale, true);
  c.scale(scale, scale);
  c.lineJoin = 'round';
  const tint = EDGE[kind];
  const outline = new Path2D('M2 2 24.500 12.500 15.500 15 21.500 23.500 17 27 11.500 18 6.500 25.500Z');
  c.shadowColor = 'rgba(0,0,0,0.7)';
  c.shadowBlur = 3 * scale;
  c.shadowOffsetY = scale;
  c.strokeStyle = '#050607';
  c.lineWidth = 3.4;
  c.stroke(outline);
  c.shadowColor = 'transparent';
  const g = c.createLinearGradient(4, 4, 20, 26);
  g.addColorStop(0, css([tint[0], tint[1], tint[2]]));
  g.addColorStop(0.5, css([tint[0] * 0.62, tint[1] * 0.62, tint[2] * 0.62]));
  g.addColorStop(1, css([tint[0] * 0.3, tint[1] * 0.3, tint[2] * 0.3]));
  c.fillStyle = g;
  c.fill(outline);
  c.fillStyle = 'rgba(6,9,10,0.42)';
  c.fill(new Path2D('M2 2 11.500 18 6.500 25.500Z M11.500 18 17 27 19 25.400 13 16.800Z'));
  c.strokeStyle = css([Math.min(255, tint[0] * 1.2 + 40), Math.min(255, tint[1] * 1.2 + 40), Math.min(255, tint[2] * 1.2 + 40)], 0.95);
  c.lineWidth = 1.1;
  c.stroke(new Path2D('M2.600 2.500 23 12.200 14.200 14.600 20 23'));
  return c.canvas;
}

/**
 * Pointer state for the HUD and the input layer. `hoverLoot` is the loot label under the pointer (index into World.loot),
 * -1 when none. The picture is a native CSS cursor, so it never lags behind the hand.
 */
export class Cursor {
  hoverLoot = -1;
  hoverEnemy = -1;
  hoverStation = -1;
  /** Unrung standing bell under the pointer, or whose label is. */
  hoverBell = -1;
  /** The closed coffin of a contract is under the pointer, or one of its labels. */
  hoverLid = false;
  /** Client pixels; `inside` is false when the pointer left the window or is over a panel. */
  x = -1e4;
  y = -1e4;
  inside = false;
  kind: CursorKind | null = null;
  private readonly images = new Map<CursorKind, string>();
  private readonly stop = new AbortController();
  private readonly before: string;

  /** `area` receives the cursor image: the element that holds the game canvas and the HUD. */
  constructor(private readonly area: HTMLElement) {
    this.before = area.style.cursor;
    const o = { signal: this.stop.signal, passive: true } as const;
    addEventListener('pointermove', (e) => this.move(e), o);
    addEventListener('pointerdown', (e) => this.move(e), o);
    document.addEventListener('pointerleave', () => (this.inside = false), o);
    this.set('point');
  }

  private move(e: PointerEvent): void {
    this.x = e.clientX;
    this.y = e.clientY;
    const t = e.target;
    this.inside = t === this.area || t instanceof HTMLCanvasElement || t === document.body || t === document.documentElement;
  }

  set(kind: CursorKind): void {
    if (kind === this.kind) return;
    this.kind = kind;
    let css = this.images.get(kind);
    if (!css) {
      css = `image-set(url(${paintCursor(kind, 1).toDataURL()}) 1x, url(${paintCursor(kind, 2).toDataURL()}) 2x) 2 2, default`;
      this.images.set(kind, css);
    }
    this.area.style.cursor = css;
  }

  /** Enemy whose body is under the pointer; same reach as the input layer. `behind`: also when something of the HUD lies over him. */
  pickEnemy(w: World, cam: IsoCam, behind = false): number {
    if (!this.inside && !behind) return -1;
    const e = w.enemies;
    let best = -1;
    let bestD = 1;
    for (let i = 0; i < e.cap; i++) {
      if (e.life[i] !== Life.Alive) continue;
      const size = e.radius[i]! / 0.36;
      cam.worldToScreen(e.x[i]!, 0.85 * e.scale[i]! * Math.min(size, 2.4), e.z[i]!, _p);
      if (!_p.visible) continue;
      const dx = (_p.x - this.x) / (30 * size);
      const dy = (_p.y - this.y) / (51 * size);
      const d = dx * dx + dy * dy;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }

  /** Standing bell that a click would ring. */
  pickBell(w: World, cam: IsoCam): number {
    return this.inside ? bellAt(w, cam, this.x, this.y) : -1;
  }

  /** The coffin that a click would open. */
  pickLid(w: World, cam: IsoCam): boolean {
    return this.inside && lidAt(w, cam, this.x, this.y);
  }

  dispose(): void {
    this.stop.abort();
    this.area.style.cursor = this.before;
  }
}
const _p = { x: 0, y: 0, visible: false };
