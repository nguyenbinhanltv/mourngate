import { gamepads } from './pads';

/**
 * What is printed on the buttons of the gamepad in his hands. The game and the save know a button by its place, under the names of
 * the Xbox gamepad (`PAD_BUTTONS` in keys.ts); this is what the player reads on it.
 */
export type Print = 'xbox' | 'playstation' | 'nintendo';
/** `auto`: as the browser names the gamepad. One that pretends to be another maker's has to be told. */
export type PrintChoice = 'auto' | Print;
export const PRINTS: readonly PrintChoice[] = ['auto', 'xbox', 'playstation', 'nintendo'];

const ON_IT: Readonly<Record<Print, Readonly<Record<string, string>>>> = {
  xbox: {},
  playstation: { A: 'Cross', B: 'Circle', X: 'Square', Y: 'Triangle', LB: 'L1', RB: 'R1', LT: 'L2', RT: 'R2', Back: 'Share', Start: 'Options' },
  // The same places with the letters changed over: the lowest button is B here. Chromium and the standard count places, not letters.
  nintendo: { A: 'B', B: 'A', X: 'Y', Y: 'X', LB: 'L', RB: 'R', LT: 'ZL', RT: 'ZR', Back: 'Minus', Start: 'Plus' },
};
export const printOn = (button: string, print: Print): string => ON_IT[print][button] ?? button;

/** Signs that are drawn and not written, as outlines in a square of 24. */
const SHAPES: Readonly<Record<string, string>> = {
  cross: 'M5 5 19 19M19 5 5 19', circle: 'M12 3.8a8.2 8.2 0 1 0 .01 0Z', square: 'M4.8 4.8H19.2V19.2H4.8Z', triangle: 'M12 3.6 21 19.2H3Z',
};
export const shapeOf = (label: string): string | undefined => SHAPES[label.toLowerCase()];

const LETTERS = { a: '#9ed68b', b: '#ef8379', x: '#8ebfe8', y: '#ecd481' } as const;
const SIGNS = { cross: '#8fb4ee', circle: '#ef8379', square: '#e5a0cf', triangle: '#7fd0b2' } as const;
/** The colour of the four buttons under the right thumb. Nintendo's have none. */
export function toneOf(label: string, print: Print): string | undefined {
  const tones: Readonly<Record<string, string>> = print === 'xbox' ? LETTERS : print === 'playstation' ? SIGNS : {};
  return tones[label.toLowerCase()];
}

const SONY = 0x054c, NINTENDO = 0x057e;
/** The Switch Pro Controller, and two Joy-Cons held as one. A single Joy-Con lies on its side, and every letter stands elsewhere. */
const UPRIGHT: readonly number[] = [0x2009, 0x200e];

/** Whose gamepad it is. Chromium writes "… (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)", Firefox "054c-0ce6-…", Safari only the name. */
export function printOf({ id = '', mapping }: { readonly id?: string; readonly mapping?: string }): Print {
  // Without the standard order nobody knows which button is which.
  if (mapping === '') return 'xbox';
  const m = /Vendor: ([0-9a-f]{4}) Product: ([0-9a-f]{4})/i.exec(id) ?? /^([0-9a-f]{1,4})-([0-9a-f]{1,4})-/i.exec(id);
  if (m) {
    const maker = parseInt(m[1]!, 16);
    return maker === SONY ? 'playstation' : maker === NINTENDO && UPRIGHT.includes(parseInt(m[2]!, 16)) ? 'nintendo' : 'xbox';
  }
  if (/dualsense|dualshock|playstation/i.test(id)) return 'playstation';
  return /^(?:nintendo )?(?:switch )?pro controller|^joy-con \(l\/r\)/i.test(id) ? 'nintendo' : 'xbox';
}

/** The gamepad that counts: the first one that is there. */
export const readPad = (): Gamepad | null => gamepads().find((p) => p?.connected) ?? null;
