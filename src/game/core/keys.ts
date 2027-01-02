import { Slot } from './ids';

/**
 * Which key, which button of the mouse and which of a gamepad does what. The player may put every action on another one (ui/panels/settings.tsx);
 * the save keeps only what differs from the game's own. Keys are places on the keyboard (`KeyboardEvent.code`), so W A S D stays one block on
 * every layout, and `keyName` tells what is printed there.
 */
export const ACTIONS = [
  'up', 'left', 'down', 'right', 'evade', 'basic', 'stand', 'core', 'tactical', 'guard', 'ultimate', 'swap', 'potion',
  'interact', 'labels', 'map', 'character', 'skills', 'paragon', 'help',
] as const;
export type Action = (typeof ACTIONS)[number];
/** What the key of each skill slot does. */
export const SLOT_KEYS: Readonly<Record<number, Action>> = {
  [Slot.Basic]: 'basic', [Slot.Core]: 'core', [Slot.Tactical]: 'tactical', [Slot.Guard]: 'guard', [Slot.Ultimate]: 'ultimate', [Slot.Swap]: 'swap', [Slot.Evade]: 'evade', [Slot.Potion]: 'potion',
};
/** What the player changed, on the keyboard, on the mouse or on the gamepad. '' = no key, no button. */
export type KeyMap = Readonly<Partial<Record<Action, string>>>;

type Places = Readonly<Record<Action, string>>;
/** The keys of the game. The mouse strikes, so the first two skills need none; a key beside it helps whoever has no second button. */
const OWN: Places = {
  up: 'KeyW', left: 'KeyA', down: 'KeyS', right: 'KeyD', evade: 'Space', basic: '', stand: 'Shift', core: '', tactical: 'KeyQ', guard: 'KeyE',
  ultimate: 'KeyR', swap: 'KeyX', potion: 'KeyF', interact: 'KeyG', labels: 'Alt', map: 'KeyM', character: 'KeyC', skills: 'KeyK', paragon: 'KeyP', help: 'KeyH',
};
/** A second key for the same thing, until the player gives it to something else. */
const SPARE: Readonly<Record<string, Action>> = { Tab: 'map', KeyI: 'character' };

/** Names of the keys that do not print a letter, and of the signs as on a US keyboard. */
const NAMES: Readonly<Record<string, string>> = {
  Space: 'Space', Shift: 'Shift', Alt: 'Alt', Tab: 'Tab', Enter: 'Enter', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
  Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', IntlBackslash: '<', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/',
  NumpadAdd: 'Num +', NumpadSubtract: 'Num -', NumpadMultiply: 'Num *', NumpadDivide: 'Num /', NumpadDecimal: 'Num .',
};
/** Ctrl, Cmd and the F keys belong to the browser, Esc always leads out, and Delete throws an item away. */
const FREE = /^(?:Key[A-Z]|Digit\d|Numpad\d)$/;

/** Left and right count as one key. */
export const keyOfEvent = (code: string): string => code.replace(/^(Shift|Alt)(?:Left|Right)$/, '$1');
export const isFree = (key: string): boolean => FREE.test(key) || Object.hasOwn(NAMES, key);

const placeOf = (own: Places, map: KeyMap, action: Action): string => map[action] ?? own[action];
export const keyFor = (map: KeyMap, action: Action): string => placeOf(OWN, map, action);

export function actionOf(map: KeyMap, key: string): Action | undefined {
  for (const a of ACTIONS) if (keyFor(map, a) === key) return a;
  return SPARE[key];
}

/** All keys of an action, the one the player may choose first. */
export function keysFor(map: KeyMap, action: Action): string[] {
  const keys = Object.keys(SPARE).filter((k) => SPARE[k] === action && actionOf(map, k) === action);
  const first = keyFor(map, action);
  return first ? [first, ...keys.filter((k) => k !== first)] : keys;
}

/** Puts an action on a key. Whoever had the key takes the old one in exchange, so that no key does two things. */
export const bind = (map: KeyMap, action: Action, key: string): KeyMap => exchange(OWN, map, action, key);
function exchange(own: Places, map: KeyMap, action: Action, key: string): KeyMap {
  const next: Partial<Record<Action, string>> = { ...map };
  const put = (a: Action, k: string): void => {
    if (own[a] === k) delete next[a];
    else next[a] = k;
  };
  const other = key ? ACTIONS.find((a) => a !== action && placeOf(own, map, a) === key) : undefined;
  if (other) put(other, placeOf(own, map, action));
  put(action, key);
  return next;
}

/** The keys out of a save. What is not a key is left out; a file that gives one key to two actions gets the game's own. */
export const readKeys = (raw: unknown): KeyMap => readPlaces(OWN, raw, ACTIONS, isFree);
function readPlaces(own: Places, raw: unknown, actions: readonly Action[], free: (key: string) => boolean): KeyMap {
  if (typeof raw !== 'object' || raw === null) return {};
  const map: Partial<Record<Action, string>> = {};
  for (const a of actions) {
    const key = (raw as Record<string, unknown>)[a];
    if (typeof key === 'string' && key !== own[a] && (key === '' || free(key))) map[a] = key;
  }
  const used = actions.map((a) => placeOf(own, map, a)).filter(Boolean);
  return new Set(used).size === used.length ? map : {};
}

// ------------------------------------------------------------------ the mouse

/** The buttons of a mouse in the order of their bits in `PointerEvent.buttons`. The last two lie under the thumb. */
export const MOUSE_BUTTONS = ['left', 'right', 'middle', 'back', 'forward'] as const;
export type MouseButton = (typeof MOUSE_BUTTONS)[number];
/** The button that `MouseEvent.button` counts, in an order of its own. */
export const mouseButton = (button: number): MouseButton | undefined => (['left', 'middle', 'right', 'back', 'forward'] as const)[button];
const WALKS: readonly Action[] = ['up', 'left', 'down', 'right'];
const MOUSE_OWN: Places = { ...(Object.fromEntries(ACTIONS.map((a) => [a, ''])) as Places), basic: 'left', core: 'right' };
/** What the player may put on the mouse. It points to where he walks, so it has no button for a direction. */
export const MOUSE_ACTIONS: readonly Action[] = ACTIONS.filter((a) => !WALKS.includes(a));

const isMouse = (button: string): button is MouseButton => (MOUSE_BUTTONS as readonly string[]).includes(button);
export const mouseFor = (map: KeyMap, action: Action): MouseButton | '' => placeOf(MOUSE_OWN, map, action) as MouseButton | '';
export const actionOfMouse = (map: KeyMap, button: string): Action | undefined => MOUSE_ACTIONS.find((a) => mouseFor(map, a) === button);
export const bindMouse = (map: KeyMap, action: Action, button: string): KeyMap => exchange(MOUSE_OWN, map, action, button);
export const readMouse = (raw: unknown): KeyMap => readPlaces(MOUSE_OWN, raw, MOUSE_ACTIONS, isMouse);
/** Without W A S D the hero walks with the button of the basic skill, so that one cannot be missing. */
export const walkable = (map: KeyMap, wasd: boolean): KeyMap => (wasd || mouseFor(map, 'basic') ? map : bindMouse(map, 'basic', 'left'));

const MOUSE_NAMES: Readonly<Record<MouseButton, readonly [name: string, short: string]>> = {
  left: ['left mouse button', 'LMB'], right: ['right mouse button', 'RMB'], middle: ['middle mouse button', 'MMB'], back: ['mouse button 4', 'M4'], forward: ['mouse button 5', 'M5'],
};
export const mouseName = (button: string): string => (isMouse(button) ? MOUSE_NAMES[button][0] : '');
/** What to write for an action where there is room for a few letters: its key, and without one its button of the mouse. */
export function handName(keys: KeyMap, mouse: KeyMap, action: Action): string {
  const key = keyFor(keys, action), button = mouseFor(mouse, action);
  return key ? keyName(key) : button && MOUSE_NAMES[button][1];
}

// ------------------------------------------------------------------ the gamepad

/** The buttons of a standard gamepad by their number in the Gamepad API, with the names that the game shows. */
export const PAD_BUTTONS = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'Back', 'Start', 'L3', 'R3', 'Up', 'Down', 'Left', 'Right'] as const;
/** The sticks walk and aim, and with a gamepad every blow is struck in place. */
const PAD_OWN: Places = {
  up: '', left: '', down: '', right: '', stand: '', basic: 'A', core: 'X', tactical: 'LB', guard: 'B', ultimate: 'Y', swap: 'LT', evade: 'RB', potion: 'Up',
  interact: 'Down', labels: 'RT', map: 'Back', character: 'Right', skills: 'Left', paragon: '', help: '',
};
const STICKS: readonly Action[] = [...WALKS, 'stand'];
/** What the player may put on a button. */
export const PAD_ACTIONS: readonly Action[] = ACTIONS.filter((a) => !STICKS.includes(a));

/** Start always leads out, like Esc. */
export const isFreeButton = (button: string): boolean => button !== 'Start' && (PAD_BUTTONS as readonly string[]).includes(button);
export const buttonFor = (map: KeyMap, action: Action): string => placeOf(PAD_OWN, map, action);
export const actionOfButton = (map: KeyMap, button: string): Action | undefined => PAD_ACTIONS.find((a) => buttonFor(map, a) === button);
export const bindButton = (map: KeyMap, action: Action, button: string): KeyMap => exchange(PAD_OWN, map, action, button);
export const readButtons = (raw: unknown): KeyMap => readPlaces(PAD_OWN, raw, PAD_ACTIONS, isFreeButton);

// ------------------------------------------------------------------ what is printed on them

/** `version` counts up when the layout of the keyboard has become known, for what has been painted before. */
export const layout = { version: 0 };
const printed = new Map<string, string>();

/** What stands on the key. */
export function keyName(key: string): string {
  const own = printed.get(key) ?? NAMES[key];
  return own ?? key.replace(/^(?:Key|Digit)/, '').replace(/^Numpad/, 'Num ');
}

/** Takes over what a layout prints. A key of another script keeps its Latin letter: such keyboards show both. */
export function learn(codes: Iterable<readonly [code: string, sign: string]>): void {
  for (const [code, sign] of codes) if (isFree(code) && !code.startsWith('Numpad') && /^[\p{Script=Latin}\d\p{P}\p{S}]$/u.test(sign)) printed.set(code, sign.toUpperCase());
  layout.version++;
}

interface Keyboard { getLayoutMap(): Promise<Iterable<readonly [string, string]>> }
/** Chromium tells the layout; elsewhere the names are those of a US keyboard. */
export async function askLayout(): Promise<void> {
  try {
    const { keyboard } = navigator as Navigator & { keyboard?: Keyboard };
    if (keyboard) learn(await keyboard.getLayoutMap());
  } catch { /* A page inside another one may not ask. */ }
}
