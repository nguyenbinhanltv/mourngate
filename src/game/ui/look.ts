import type { GameSettings } from '../api';
import { buttonFor, handName, layout, mouseFor, type Action, type KeyMap, type MouseButton } from '../core/keys';
import { printOn, type Print } from '../core/pad-print';
import { MILD } from '../core/portal';
import { BACKUP_KEY, SAVE_KEY } from '../systems/save';
import { iconCanvas, makeCanvas, paintGlyph, type Rgb } from './icons';

type Tone3 = readonly [top: string, body: string, foot: string];

/** Colours of danger in the interface: the life of the dead, their marks on the map, the alarm of a hero about to fall. */
export interface DangerTones {
  /** Bars above the heads: lost life, lit edge, body, shaded foot, ward in front of the life. */
  tail: string;
  bar: Tone3;
  ward: string;
  /** Frame that tells a champion from the common dead. */
  champion: string;
  /** Bar at the top: boss, boss or enemy behind a ward, any other enemy, and what they just lost. */
  boss: Tone3;
  warded: Tone3;
  foe: Tone3;
  bossTail: string;
  foeTail: string;
  gleam: Rgb;
  end: string;
  /** Limits of the phases on the bar of the boss. */
  mark: readonly [string, string];
  /** Light around the life globe while little is left, and the broken ring: rest, every third piece, what a heartbeat adds. */
  halo: readonly [Rgb, Rgb];
  ring: readonly [string, string];
  beat: readonly [Rgb, Rgb];
  /** Areas on the ground where a blow will land, as the settings show them: the same light as in render/telegraphs.ts. */
  ground: { fill: Rgb; rim: Rgb };
  /** Champions and the boss on the map: plain relief, or a glyph of this colour on a black disc. */
  onMap: Rgb | null;
}

/**
 * `ember` is the red of the game. `clear` tells danger by light instead of hue: bright yellow on black, wards and limits
 * in blue. Both pairs stay apart for every kind of colour blindness; dark red on black does not.
 */
export const DANGER: Readonly<Record<GameSettings['warnings'], DangerTones>> = {
  ember: {
    tail: '#5b0d0a', bar: ['#c4372a', '#a0211a', '#6d120d'], ward: 'rgba(158,140,226,0.8)', champion: '#8c7a45',
    boss: ['#cb0512', '#b8040f', '#80080d'], warded: ['#d8305c', '#a71a42', '#6c0f30'], foe: ['#b80a22', '#98041a', '#5a0010'], bossTail: '#4c0508', foeTail: '#3d0408',
    gleam: [255, 74, 52], end: 'rgba(255,190,160,0.5)', mark: ['#e23a34', '#9c0a12'],
    halo: [[230, 28, 24], [160, 0, 0]], ring: ['#96181c', '#b8242a'], beat: [[170, 26, 26], [80, 30, 20]], ground: { fill: [204, 92, 88], rim: [242, 72, 30] }, onMap: null,
  },
  clear: {
    tail: '#4d4636', bar: ['#ffdf5e', '#e8b81e', '#96700c'], ward: 'rgba(64,150,255,0.92)', champion: '#e9edf2',
    boss: ['#ffdb4a', '#e3ae14', '#8f6a08'], warded: ['#7cc0ff', '#2f7fd6', '#164a8c'], foe: ['#ffdb4a', '#dba814', '#86630a'], bossTail: '#4d4636', foeTail: '#443e30',
    gleam: [255, 246, 190], end: 'rgba(255,255,240,0.8)', mark: ['#6cb6ff', '#1c5fb4'],
    halo: [[255, 214, 48], [196, 132, 0]], ring: ['#2f619c', '#4a86c8'], beat: [[190, 150, 40], [65, 74, 40]], ground: { fill: [36, 80, 220], rim: [255, 216, 60] }, onMap: [255, 222, 84],
  },
};

/** What the settings of the player decide for everything the HUD paints. All parts share one object. */
export class Look {
  danger = DANGER.ember;
  /** 1 = as designed, 0.15 = nothing flares up. */
  flashes = 1;
  numberScale = 1;
  private keys: KeyMap | undefined;
  private mouse: KeyMap | undefined;
  private pad: KeyMap | undefined;
  /** He has the gamepad in his hands: caps show its buttons. */
  onPad = false;
  /** What is printed on them. */
  print: Print = 'xbox';
  private layout = layout.version;
  /** Counts up when a key cap may show something else. */
  caps = 0;

  /** What to paint on the cap of an action, '' while it has neither a key nor a button. */
  cap(action: Action): string { return this.onPad ? printOn(buttonFor(this.pad ?? {}, action), this.print) : handName(this.keys ?? {}, this.mouse ?? {}, action); }
  /** Its button of the mouse, where there is room for the picture of one. '' without one, and with a gamepad in his hands. */
  button(action: Action): MouseButton | '' { return this.onPad ? '' : mouseFor(this.mouse ?? {}, action); }

  /** Takes over the settings; true when something changed. */
  read(s: Pick<GameSettings, 'warnings' | 'flashes' | 'numberScale' | 'keys' | 'mouse' | 'pad'>, onPad = false, print: Print = 'xbox'): boolean {
    const danger = DANGER[s.warnings];
    const same = (now: KeyMap, then: KeyMap | undefined): boolean => now === then || (!then && !Object.keys(now).length);
    const sameKeys = same(s.keys, this.keys) && same(s.mouse, this.mouse) && same(s.pad, this.pad) && onPad === this.onPad && print === this.print && layout.version === this.layout;
    if (danger === this.danger && s.flashes === this.flashes && s.numberScale === this.numberScale && sameKeys) return false;
    if (!sameKeys) this.caps++;
    this.keys = s.keys;
    this.mouse = s.mouse;
    this.pad = s.pad;
    this.onPad = onPad;
    this.print = print;
    this.layout = layout.version;
    this.danger = danger;
    this.flashes = s.flashes;
    this.numberScale = s.numberScale;
    return true;
  }

  /**
   * Strength of a warning that beats, 0..1. With less flashing it does not get weaker: the light between two beats rises
   * until it stands still, because the message has to stay.
   */
  steady(beat: number): number {
    return beat * this.flashes + 0.55 * (1 - this.flashes);
  }

  /** Mark of a champion or the boss on the map. Painted anew on every call: keep it. */
  mapMark(id: 'elite' | 'boss'): HTMLCanvasElement {
    const tone = this.danger.onMap;
    if (!tone) return iconCanvas(id);
    const size = 128;
    const c = makeCanvas(size, size, true);
    c.fillStyle = '#08090b';
    c.beginPath();
    c.arc(size / 2, size / 2, size * 0.48, 0, Math.PI * 2);
    c.fill();
    paintGlyph(c, id, size * 0.2, size * 0.18, size * 0.6, [255, 248, 206], tone, null, 3);
    return c.canvas;
  }
}

/**
 * Somebody whose system asks for less motion gets a calm picture from the first moment, and on a portal that asks for it
 * the game begins without blood (`mild`). Only without a save: after that the settings of the game count.
 */
export function startCalm(settings: GameSettings, reduced = matchMedia('(prefers-reduced-motion: reduce)').matches, saves: () => Pick<Storage, 'getItem'> = () => localStorage, mild = MILD): void {
  if (!reduced && !mild) return;
  try {
    const store = saves();
    if (store.getItem(SAVE_KEY) !== null || store.getItem(BACKUP_KEY) !== null) return;
  } catch {
    // A browser without storage has no save either.
  }
  if (mild) settings.blood = false;
  if (!reduced) return;
  settings.flashes = 0.3;
  settings.shake = 0;
}
