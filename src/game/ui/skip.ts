import type { GameApi } from '../api';
import { mayLeave } from '../sim/night';
import type { World } from '../sim/world';
import { makeCanvas } from './icons';
import type { Look } from './look';
import { capWidth, drawCap } from './loot-labels';

/** Height of the painted cap and of its canvas, in units of the HUD. */
const CAP = { key: 2.1, h: 2.6, edge: 0.3 } as const;

/** Lower right, small: how to leave the night before the campaign. A button as well, for whoever has no keys. It goes with the first stroke of the bell. */
export class SkipSign {
  private readonly el = document.createElement('button');
  private readonly cap = makeCanvas(1, 1);
  private d = 1;
  private on = false;

  constructor(parent: HTMLElement, api: Pick<GameApi, 'skipNight'>, private readonly look: Look) {
    this.el.type = 'button';
    this.el.className = 'hud-skip';
    this.el.tabIndex = -1;
    this.el.hidden = true;
    this.el.append(this.cap.canvas, 'Skip');
    this.el.addEventListener('click', () => {
      // Space belongs to the game.
      this.el.blur();
      api.skipNight();
    });
    parent.append(this.el);
  }

  update(w: World): void {
    const n = w.director.night;
    const on = n !== null && n.bell < 0 && mayLeave(n);
    if (on === this.on) return;
    this.on = on;
    this.el.hidden = !on;
    if (on) this.paint();
  }

  resize(d: number): void {
    this.d = d;
    this.relabel();
  }
  /** The other device in his hands. */
  relabel(): void {
    if (this.on) this.paint();
  }

  private paint(): void {
    const { d, look } = this;
    const label = look.onPad ? 'Start' : 'Esc';
    const w = capWidth(label);
    const wide = w + 2 * CAP.edge;
    const { canvas } = this.cap;
    canvas.width = Math.ceil(wide * d);
    canvas.height = Math.ceil(CAP.h * d);
    canvas.style.width = `calc(${wide.toFixed(2)} * var(--u))`;
    canvas.style.height = `calc(${CAP.h} * var(--u))`;
    drawCap(look)(this.cap, look.onPad ? label : label.toUpperCase(), (wide / 2) * d, (CAP.h / 2) * d, w * d, CAP.key * d, d);
  }
}
