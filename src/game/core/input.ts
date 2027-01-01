import { BELL_HANG, KIT } from '@/contracts/kit';
import type { IsoCam } from '../render/types';
import { canOpenLid } from '../sim/contracts';
import type { HeroInput, World } from '../sim/world';
import { BellState, Life, Slot } from './ids';
import { actionOf, keyOfEvent, type Action, type KeyMap } from './keys';
import { clamp01 } from './math';

/** The thing whose name is under the cursor: an index, or -1; the lid is there or not. */
export type Named = Readonly<Pick<HeroInput, 'hoverLoot' | 'hoverStation' | 'hoverBell' | 'hoverLid'>>;

/** What the input layer needs from the outside: panels and labels sit in the DOM above the canvas. */
export interface InputHost {
  readonly cam: IsoCam;
  world(): World | null;
  /** True while a panel, menu or cutscene owns the controls. */
  blocked(): boolean;
  wasd(): boolean;
  /** What the player put on other keys. */
  keys(): KeyMap;
  /** What the names on the screen say is under the cursor (set by the HUD). */
  named(): Named;
  hotkey(key: Hotkey): void;
}
export type Hotkey = 'character' | 'skills' | 'paragon' | 'map' | 'escape' | 'interact' | 'debug' | 'labels-on' | 'labels-off' | 'help';

const bit = (slot: number): number => 1 << slot;
const SLOT_OF: Readonly<Partial<Record<Action, number>>> = {
  tactical: Slot.Tactical, guard: Slot.Guard, ultimate: Slot.Ultimate, swap: Slot.Swap, evade: Slot.Evade, potion: Slot.Potion, basic: Slot.Basic, core: Slot.Core,
};
const HOT_OF: Readonly<Partial<Record<Action, Hotkey>>> = {
  character: 'character', skills: 'skills', paragon: 'paragon', map: 'map', interact: 'interact', help: 'help', labels: 'labels-on',
};
/** These two are not for the player to move. */
const FIXED: Readonly<Record<string, Hotkey>> = { Escape: 'escape', F3: 'debug' };
/** With a panel open they belong to the focused control, whatever they do in the fight. */
const PANEL_KEY = /^(?:Tab|Space|Enter|Arrow\w+)$/;
/** Standard gamepad buttons: A basic, X core, B guard, Y ultimate, RB evade, LB tactical, LT swap, D-pad up potion. */
const PAD_SLOT: readonly (readonly [number, number])[] = [
  [0, Slot.Basic], [2, Slot.Core], [1, Slot.Guard], [3, Slot.Ultimate], [5, Slot.Evade], [4, Slot.Tactical], [6, Slot.Swap], [12, Slot.Potion],
];
const PAD_HOT: readonly (readonly [number, Hotkey])[] = [[9, 'escape'], [8, 'map'], [13, 'interact'], [14, 'skills'], [15, 'character']];
const DEAD_ZONE = 0.22;
/** A click selects an enemy within this many pixels of its body, scaled by its size. */
const PICK_PX = 30;

/** Half the width of a standing bell on the screen, as a share of the height up to its axle. */
const BELL_WIDTH = 0.45;

const _ground = { x: 0, z: 0 };
const _scr = { x: 0, y: 0, visible: false };

function readPad(): Gamepad | null {
  const pads = navigator.getGamepads?.();
  const pad = pads ? pads[0] ?? pads[1] ?? null : null;
  return pad?.connected ? pad : null;
}

/** The buttons of a gamepad that are down, one bit each. */
function padDown(pad: Gamepad | null): number {
  let buttons = 0;
  if (pad) for (let i = 0; i < pad.buttons.length && i < 20; i++) if (pad.buttons[i]!.pressed) buttons |= 1 << i;
  return buttons;
}

/**
 * Standing bell under a point of the screen, or -1. The bronze hangs far above the foot, so its picture is what counts and
 * not the ground behind it. Only bells that still wait: one that has rung is part of the furniture.
 */
export function bellAt(w: World, cam: IsoCam, px: number, py: number): number {
  const { bells } = w.level;
  if (!bells) return -1;
  for (let i = 0; i < bells.length; i++) {
    if (w.bells.state[i] !== BellState.Unrung) continue;
    const { x, z } = bells[i]!;
    cam.worldToScreen(x, 0, z, _scr);
    if (!_scr.visible) continue;
    const footX = _scr.x;
    const footY = _scr.y;
    cam.worldToScreen(x, BELL_HANG, z, _scr);
    const upX = _scr.x - footX;
    const upY = _scr.y - footY;
    const tall = upX * upX + upY * upY;
    const t = clamp01(((px - footX) * upX + (py - footY) * upY) / tall);
    if ((px - footX - upX * t) ** 2 + (py - footY - upY * t) ** 2 < BELL_WIDTH * BELL_WIDTH * tall) return i;
  }
  return -1;
}

/** Half the depth of the coffin's picture, metres: what lies beside its long middle line and still belongs to it. */
const LID_HALF = 0.75;

/** True when the closed coffin of a contract is under a point of the screen. */
export function lidAt(w: World, cam: IsoCam, px: number, py: number): boolean {
  if (!canOpenLid(w)) return false;
  const { x, z, rotY } = w.level.contract!;
  const [long, , high] = KIT.sarcophagus.size;
  // Its middle line between two circles, half way up.
  const reach = long / 2 - LID_HALF;
  cam.worldToScreen(x - Math.cos(rotY) * reach, high / 2, z + Math.sin(rotY) * reach, _scr);
  if (!_scr.visible) return false;
  const fromX = _scr.x;
  const fromY = _scr.y;
  cam.worldToScreen(x + Math.cos(rotY) * reach, high / 2, z - Math.sin(rotY) * reach, _scr);
  const dx = _scr.x - fromX;
  const dy = _scr.y - fromY;
  const length2 = dx * dx + dy * dy;
  const t = clamp01(((px - fromX) * dx + (py - fromY) * dy) / length2);
  const wide = LID_HALF / (2 * reach);
  return (px - fromX - dx * t) ** 2 + (py - fromY - dy * t) ** 2 < wide * wide * length2;
}

export class InputLayer {
  private readonly keys = new Set<string>();
  private mouse = 0;
  /** Presses since the last sim step; kept until a step consumed them so that quick taps between steps are not lost. */
  private pressed = 0;
  private interact = false;
  private px = 0;
  private py = 0;
  private padButtons = 0;
  private readonly stop = new AbortController();
  /** 'pad' hides the cursor and aims with the stick. */
  mode: 'mouse' | 'pad' = 'mouse';

  constructor(private readonly host: InputHost, private readonly canvas: HTMLElement) {
    const o = { signal: this.stop.signal };
    addEventListener('keydown', this.onKeyDown, o);
    addEventListener('keyup', this.onKeyUp, o);
    addEventListener('blur', () => this.release(), o);
    document.addEventListener('visibilitychange', () => document.hidden && this.release(), o);
    addEventListener('pointermove', this.onMove, o);
    canvas.addEventListener('pointerdown', this.onDown, o);
    addEventListener('pointerup', this.onUp, o);
    addEventListener('pointercancel', this.onUp, o);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault(), o);
    canvas.addEventListener('wheel', (e) => { e.preventDefault(); this.host.cam.zoomBy(Math.sign(e.deltaY)); }, { ...o, passive: false });
  }

  get cursorX(): number { return this.px; }
  get cursorY(): number { return this.py; }

  /** The window lost the focus: no key or button that is down now will report its release. */
  private release(): void {
    this.keys.clear();
    this.mouse = this.pressed = 0;
    this.interact = false;
    this.host.hotkey('labels-off');
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
    // A control of a panel has used the key already.
    if (e.metaKey || e.ctrlKey || e.defaultPrevented) return;
    const blocked = this.host.blocked();
    if (blocked && PANEL_KEY.test(e.code)) return;
    const action = this.actionOf(e.code);
    const hot = FIXED[e.code] ?? (action && HOT_OF[action]);
    if (hot) {
      e.preventDefault();
      if (!e.repeat) {
        if (hot === 'interact') this.interact = true;
        this.host.hotkey(hot);
      }
      return;
    }
    if (blocked || !action) return;
    e.preventDefault();
    const slot = SLOT_OF[action];
    if (slot !== undefined && !e.repeat) this.pressed |= bit(slot);
    this.keys.add(e.code);
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    if (this.actionOf(e.code) === 'labels') this.host.hotkey('labels-off');
    this.keys.delete(e.code);
  };
  private actionOf(code: string): Action | undefined { return actionOf(this.host.keys(), keyOfEvent(code)); }

  private readonly onDown = (e: PointerEvent): void => {
    if (this.host.blocked()) return;
    this.px = e.clientX;
    this.py = e.clientY;
    this.press(e.buttons);
    if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) document.activeElement.blur();
  };
  /** The first button arrives as pointerdown and the last one leaves as pointerup; every change between them is a move. */
  private readonly onMove = (e: PointerEvent): void => {
    this.px = e.clientX;
    this.py = e.clientY;
    this.mode = 'mouse';
    this.mouse &= e.buttons;
    if (e.button >= 0 && e.target === this.canvas && !this.host.blocked()) this.press(e.buttons);
  };
  private readonly onUp = (e: PointerEvent): void => { this.mouse &= e.buttons; };

  /** Takes the buttons that are down, as in PointerEvent.buttons: 1 left, 2 right. */
  private press(buttons: number): void {
    const fresh = buttons & ~this.mouse;
    if (fresh & 1) this.pressed |= bit(Slot.Basic);
    if (fresh & 2) this.pressed |= bit(Slot.Core);
    this.mouse = buttons & 3;
  }

  /** Once per frame, before the fixed steps. */
  poll(out: HeroInput): void {
    out.moveX = out.moveZ = 0;
    out.held = 0;
    if (this.host.blocked()) {
      this.pressed = 0;
      this.interact = false;
      out.pressed = 0;
      out.interact = false;
      out.clickMove = false;
      out.hoverEnemy = out.hoverLoot = out.hoverStation = out.hoverBell = -1;
      out.hoverLid = false;
      // What is still down when the panel closes was meant for the panel.
      this.padButtons = padDown(readPad());
      return;
    }
    const w = this.host.world();
    const rect = this.canvas.getBoundingClientRect();
    const mx = this.px - rect.left;
    const my = this.py - rect.top;
    if (this.mode === 'mouse' && this.host.cam.screenToGround(mx, my, _ground)) {
      out.aimX = _ground.x;
      out.aimZ = _ground.z;
    }
    const wasd = this.host.wasd();
    let keys = 0;
    out.stand = false;
    for (const code of this.keys) {
      const action = this.actionOf(code);
      if (!action) continue;
      const slot = SLOT_OF[action];
      if (slot !== undefined) keys |= bit(slot);
      // Without W A S D the left button also walks; a key for the same skill only strikes.
      if (action === 'stand' || (action === 'basic' && !wasd)) out.stand = true;
      if (!wasd) continue;
      if (action === 'up') out.moveZ -= 1;
      else if (action === 'down') out.moveZ += 1;
      else if (action === 'left') out.moveX -= 1;
      else if (action === 'right') out.moveX += 1;
    }
    const l = Math.hypot(out.moveX, out.moveZ);
    if (l > 1) { out.moveX /= l; out.moveZ /= l; }
    out.held = keys | (this.mouse & 1 ? bit(Slot.Basic) : 0) | (this.mouse & 2 ? bit(Slot.Core) : 0);
    out.pressed |= this.pressed;
    out.interact ||= this.interact;
    this.pressed = 0;
    this.interact = false;
    this.pollPad(out, w);
    // With WASD the left button never walks, as in twin-stick controls.
    out.clickMove = this.mode === 'mouse' && !wasd;
    out.hoverEnemy = w && this.mode === 'mouse' ? this.pickEnemy(w, mx, my) : out.hoverEnemy;
    out.hoverLoot = this.host.named().hoverLoot;
    out.hoverStation = w ? this.pickStation(w, out.aimX, out.aimZ) : -1;
    out.hoverBell = -1;
    out.hoverLid = false;
    if (w && this.mode === 'mouse') this.pickPlace(out, w, mx, my);
  }

  /** A name hangs above its thing, so the ground behind the name is another place: the name counts first. */
  private pickPlace(out: HeroInput, w: World, mx: number, my: number): void {
    const { hoverStation, hoverBell, hoverLid } = this.host.named();
    if (hoverStation >= 0) out.hoverStation = hoverStation;
    out.hoverBell = hoverBell >= 0 ? hoverBell : bellAt(w, this.host.cam, mx, my);
    out.hoverLid = hoverLid || lidAt(w, this.host.cam, mx, my);
  }

  /** The sim has seen the edge flags: call after the first fixed step of a frame. */
  consume(out: HeroInput): void {
    out.pressed = 0;
    out.interact = false;
  }

  private pickEnemy(w: World, mx: number, my: number): number {
    const e = w.enemies;
    let best = -1;
    let bestD = 1;
    for (let i = 0; i < e.cap; i++) {
      if (e.life[i] !== Life.Alive) continue;
      const size = e.radius[i]! / 0.36;
      this.host.cam.worldToScreen(e.x[i]!, 0.85 * e.scale[i]! * Math.min(size, 2.4), e.z[i]!, _scr);
      if (!_scr.visible) continue;
      const dx = (_scr.x - mx) / (PICK_PX * size);
      const dy = (_scr.y - my) / (PICK_PX * size * 1.7);
      const d = dx * dx + dy * dy;
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  private pickStation(w: World, x: number, z: number): number {
    const s = w.level.stations;
    for (let i = 0; i < s.length; i++) if ((s[i]!.x - x) ** 2 + (s[i]!.z - z) ** 2 < 1.7) return i;
    return -1;
  }

  private pollPad(out: HeroInput, w: World | null): void {
    const pad = readPad();
    if (!pad) return;
    const lx = pad.axes[0] ?? 0;
    const ly = pad.axes[1] ?? 0;
    const rx = pad.axes[2] ?? 0;
    const ry = pad.axes[3] ?? 0;
    const l = Math.hypot(lx, ly);
    const buttons = padDown(pad);
    if (l > DEAD_ZONE || buttons || Math.hypot(rx, ry) > DEAD_ZONE) this.mode = 'pad';
    if (this.mode !== 'pad') { this.padButtons = buttons; return; }
    if (l > DEAD_ZONE) {
      const k = Math.min(1, (l - DEAD_ZONE) / (1 - DEAD_ZONE)) / l;
      out.moveX = lx * k;
      out.moveZ = ly * k;
    }
    const edge = buttons & ~this.padButtons;
    this.padButtons = buttons;
    for (const [b, slot] of PAD_SLOT) {
      if (buttons & (1 << b)) out.held |= bit(slot);
      if (edge & (1 << b)) out.pressed |= bit(slot);
    }
    for (const [b, key] of PAD_HOT) if (edge & (1 << b)) { if (key === 'interact') out.interact = true; this.host.hotkey(key); }
    if (!w) return;
    // Aim: right stick, else the nearest enemy in front, else the move direction.
    const h = w.hero;
    out.stand = true;
    if (Math.hypot(rx, ry) > DEAD_ZONE) {
      out.aimX = h.x + rx * 8;
      out.aimZ = h.z + ry * 8;
      out.hoverEnemy = -1;
      return;
    }
    const fx = l > DEAD_ZONE ? lx / l : Math.sin(h.yaw);
    const fz = l > DEAD_ZONE ? ly / l : Math.cos(h.yaw);
    let best = -1;
    let score = 1e9;
    const e = w.enemies;
    for (let i = 0; i < e.cap; i++) {
      if (e.life[i] !== Life.Alive) continue;
      const dx = e.x[i]! - h.x;
      const dz = e.z[i]! - h.z;
      const d = Math.hypot(dx, dz);
      if (d > 11) continue;
      const s = d * (1.6 - (dx * fx + dz * fz) / Math.max(d, 0.01));
      if (s < score) { score = s; best = i; }
    }
    out.hoverEnemy = best;
    out.aimX = best >= 0 ? e.x[best]! : h.x + fx * 5;
    out.aimZ = best >= 0 ? e.z[best]! : h.z + fz * 5;
  }

  dispose(): void {
    this.stop.abort();
    this.release();
  }
}
