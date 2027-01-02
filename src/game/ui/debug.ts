import { CELL } from '../core/constants';
import { EnemyType, HazardShape, Life } from '../core/ids';
import type { Stage } from '../render/types';
import type { World } from '../sim/world';

/** Actions of the debug overlay (?debug=1). Game implements them; the browser tests call the same ones. */
export interface DebugCommands {
  spawnPack(): void;
  spawnElite(): void;
  /** Six Taperlings and a Clot, and wax that stays on the floor of this level. */
  spawnWax(): void;
  /** A pool under the hero. */
  pourWax(): void;
  /** Frost, or fire, over all wax within 6 m. */
  touchWax(frost: boolean): void;
  /** Wax on the floor of this level, or none. */
  toggleWax(): boolean;
  /** Takes the hero to a great enemy, by default Osmund: in this level if it has an arena, else, and from the title, in a new Trial. */
  spawnBoss(type?: number): Promise<void>;
  killAll(): void;
  levelUp(): void;
  dropLegendary(): void;
  healFull(): void;
  setSpeed(scale: number): void;
  setFreeCamera(on: boolean): void;
  toggleBot(): boolean;
  nextZone(): void;
  stress(cycles?: number): Promise<StressReport>;
  readonly effects: readonly string[];
  /** Plays an effect in front of the hero. */
  playEffect(id: string): void;
}
export interface StressReport {
  cycles: number;
  before: { geometries: number; textures: number };
  after: { geometries: number; textures: number };
  deltaGeometries: number;
  deltaTextures: number;
}

const BUTTONS: readonly (readonly [string, (c: DebugCommands, el: HTMLButtonElement) => void])[] = [
  ['Pack', (c) => c.spawnPack()],
  ['Elite', (c) => c.spawnElite()],
  ['Waxen', (c) => c.spawnWax()],
  ['Pour wax', (c) => c.pourWax()],
  ['Melt', (c) => c.touchWax(false)],
  ['Set', (c) => c.touchWax(true)],
  ['Wax', (c, el) => mark(el, c.toggleWax())],
  ['Osmund', (c) => void c.spawnBoss()],
  ['Wystan', (c) => void c.spawnBoss(EnemyType.Wright)],
  ['Kill all', (c) => c.killAll()],
  ['Level up', (c) => c.levelUp()],
  ['Legendary', (c) => c.dropLegendary()],
  ['Heal', (c) => c.healFull()],
  ['Next zone', (c) => c.nextZone()],
  ['Bot', (c, el) => mark(el, c.toggleBot())],
];
/** Seconds between two rounds of a looped effect: the longest one has faded by then. */
const EFFECT_LOOP = 2.6;
const mark = (el: HTMLElement, on: boolean): void => void el.setAttribute('aria-pressed', String(on));

export class DebugOverlay {
  private readonly root = document.createElement('section');
  private readonly stats = document.createElement('pre');
  private readonly canvas = document.createElement('canvas');
  private readonly g = this.canvas.getContext('2d')!;
  private readonly scr = { x: 0, y: 0, visible: false };
  private shapes = false;
  private nav = false;
  private clock = 0;
  private worst = 0;
  private drag = false;
  private readonly effect = document.createElement('select');
  private readonly loopButton: HTMLButtonElement;
  private loop = false;
  private loopT = 0;
  visible = false;

  constructor(parent: HTMLElement, private readonly stage: Stage, private readonly cmd: DebugCommands) {
    this.root.className = 'debug';
    this.root.setAttribute('aria-label', 'Debug tools');
    this.root.hidden = true;
    this.canvas.className = 'debug-canvas';
    this.canvas.hidden = true;
    const row = document.createElement('div');
    for (const [label, run] of BUTTONS) row.append(this.button(label, (el) => run(this.cmd, el)));
    const speeds = document.createElement('div');
    for (const s of [0.25, 0.5, 1]) {
      const b = this.button(`${s}x`, () => {
        this.cmd.setSpeed(s);
        for (const o of speeds.children) mark(o as HTMLElement, o === b);
      });
      mark(b, s === 1);
      speeds.append(b);
    }
    let free = false;
    speeds.append(
      this.button('Free camera', (el) => { free = !free; this.cmd.setFreeCamera(free); mark(el, free); this.drag = free; }),
      this.button('Hitboxes', (el) => { this.shapes = !this.shapes; mark(el, this.shapes); }),
      this.button('Nav grid', (el) => { this.nav = !this.nav; mark(el, this.nav); }),
      this.button('Leak test', async (el) => {
        el.disabled = true;
        const r = await this.cmd.stress();
        el.disabled = false;
        el.title = JSON.stringify(r);
        el.textContent = `Leak ${r.deltaGeometries}/${r.deltaTextures}`;
      }),
    );
    const effects = document.createElement('div');
    this.effect.setAttribute('aria-label', 'Effect');
    for (const id of cmd.effects) this.effect.add(new Option(id));
    // The game listens to the same keys as an open list.
    this.effect.addEventListener('keydown', (e) => e.stopPropagation());
    this.effect.addEventListener('change', () => { this.loopT = 0; if (!this.loop) this.cmd.playEffect(this.effect.value); });
    this.loopButton = this.button('Loop', () => this.setLoop(!this.loop));
    effects.append(this.effect, this.button('Play', () => this.cmd.playEffect(this.effect.value)), this.loopButton);
    this.root.append(this.stats, row, speeds, effects);
    parent.append(this.canvas, this.root);
    addEventListener('pointermove', this.orbit);
  }

  private button(label: string, run: (el: HTMLButtonElement) => void): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.addEventListener('click', () => run(b));
    return b;
  }

  private readonly orbit = (e: PointerEvent): void => {
    if (this.drag && this.visible && e.buttons & 4) this.stage.cam.orbit(-e.movementX * 0.005, e.movementY * 0.004);
  };

  /** Shows one effect over and over: ?vfx=<id>. */
  preview(id: string): void {
    this.effect.value = id;
    if (this.effect.value !== id) { console.warn(`no effect called ${id}`); return; }
    this.toggle(true);
    this.setLoop(true);
  }
  private setLoop(on: boolean): void {
    this.loop = on;
    this.loopT = 0;
    mark(this.loopButton, on);
  }

  toggle(on = !this.visible): void {
    this.visible = on;
    this.root.hidden = this.canvas.hidden = !on;
  }

  update(w: World | null, dt: number, simMs: number): void {
    if (!this.visible) return;
    if (this.loop && (this.loopT -= dt) <= 0) {
      this.loopT = EFFECT_LOOP;
      this.cmd.playEffect(this.effect.value);
    }
    this.worst = Math.max(this.worst, dt * 1000);
    this.clock += dt;
    if (this.clock > 0.4) {
      const i = this.stage.info();
      this.stats.textContent =
        `${i.fps.toFixed(0)} fps  ${i.frameMs.toFixed(1)} ms  worst ${this.worst.toFixed(1)}  sim ${simMs.toFixed(2)} ms  ${this.stage.backend}\n` +
        `draws ${i.drawCalls}  tris ${(i.triangles / 1000).toFixed(0)}k  geo ${i.geometries}  tex ${i.textures}  prog ${i.programs}  gpu ${i.memoryMb.toFixed(0)} MB\n` +
        (w ? `enemies ${w.enemies.alive}  shots ${count(w.projectiles.active)}  hazards ${count(w.hazards.active)}  loot ${count(w.loot.active)}  events lost ${w.events.dropped}` : 'no run');
      this.clock = 0;
      this.worst = 0;
    }
    if (this.shapes || this.nav || this.canvas.dataset.dirty) this.draw(w);
  }

  private draw(w: World | null): void {
    const { width, height } = this.stage;
    if (this.canvas.width !== width || this.canvas.height !== height) { this.canvas.width = width; this.canvas.height = height; }
    const g = this.g;
    g.clearRect(0, 0, width, height);
    this.canvas.dataset.dirty = this.shapes || this.nav ? '1' : '';
    if (!w) return;
    if (this.nav) this.drawNav(w);
    if (!this.shapes) return;
    const e = w.enemies;
    g.lineWidth = 1.5;
    g.strokeStyle = '#ffb45a';
    for (let i = 0; i < e.cap; i++) if (e.life[i] === Life.Alive) this.ring(e.x[i]!, e.z[i]!, e.radius[i]!);
    g.strokeStyle = '#6dce6a';
    this.ring(w.hero.x, w.hero.z, w.hero.radius);
    g.strokeStyle = '#7fd0ff';
    const p = w.projectiles;
    for (let i = 0; i < p.cap; i++) if (p.active[i]) this.ring(p.x[i]!, p.z[i]!, p.radius[i]!);
    const h = w.hazards;
    for (let i = 0; i < h.cap; i++) {
      if (!h.active[i]) continue;
      g.strokeStyle = h.team[i] ? '#ff4530' : '#b0a0ff';
      const [x, z, r, r2, yaw] = [h.x[i]!, h.z[i]!, h.r[i]!, h.r2[i]!, h.yaw[i]!];
      if (h.shape[i] === HazardShape.Circle) this.ring(x, z, r);
      else if (h.shape[i] === HazardShape.Ring) { this.ring(x, z, r); this.ring(x, z, r2); }
      else if (h.shape[i] === HazardShape.Cone) this.fan(x, z, r, yaw, r2);
      else this.rect(x, z, yaw, r, r2);
    }
  }

  private to(x: number, z: number, first: boolean): void {
    this.stage.cam.worldToScreen(x, 0.02, z, this.scr);
    if (first) this.g.moveTo(this.scr.x, this.scr.y);
    else this.g.lineTo(this.scr.x, this.scr.y);
  }
  private ring(x: number, z: number, r: number): void {
    this.g.beginPath();
    for (let k = 0; k <= 24; k++) this.to(x + Math.sin((k / 24) * Math.PI * 2) * r, z + Math.cos((k / 24) * Math.PI * 2) * r, k === 0);
    this.g.stroke();
  }
  private fan(x: number, z: number, r: number, yaw: number, half: number): void {
    this.g.beginPath();
    this.to(x, z, true);
    for (let k = 0; k <= 12; k++) { const a = yaw + half * (k / 6 - 1); this.to(x + Math.sin(a) * r, z + Math.cos(a) * r, false); }
    this.g.closePath();
    this.g.stroke();
  }
  private rect(x: number, z: number, yaw: number, len: number, half: number): void {
    const [fx, fz] = [Math.sin(yaw), Math.cos(yaw)];
    this.g.beginPath();
    this.to(x + fz * half, z - fx * half, true);
    this.to(x + fz * half + fx * len, z - fx * half + fz * len, false);
    this.to(x - fz * half + fx * len, z + fx * half + fz * len, false);
    this.to(x - fz * half, z + fx * half, false);
    this.g.closePath();
    this.g.stroke();
  }

  private drawNav(w: World): void {
    const l = w.level;
    const cx = Math.floor((w.hero.x - l.originX) / CELL);
    const cz = Math.floor((w.hero.z - l.originZ) / CELL);
    this.g.fillStyle = 'rgba(255,60,40,0.35)';
    for (let z = cz - 22; z < cz + 14; z++)
      for (let x = cx - 26; x < cx + 26; x++) {
        if (x < 0 || z < 0 || x >= l.w || z >= l.h || l.cells[z * l.w + x] === 1) continue;
        this.stage.cam.worldToScreen(l.originX + (x + 0.5) * CELL, 0, l.originZ + (z + 0.5) * CELL, this.scr);
        if (this.scr.visible) this.g.fillRect(this.scr.x - 3, this.scr.y - 2, 6, 4);
      }
  }

  dispose(): void {
    removeEventListener('pointermove', this.orbit);
    this.root.remove();
    this.canvas.remove();
  }
}
const count = (a: Uint8Array): number => {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i]) n++;
  return n;
};
