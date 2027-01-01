/**
 * Which key does what. The player may put every action on another key (ui/panels/settings.tsx); the save keeps only what
 * differs from the game's own keys. Keys are places on the keyboard (`KeyboardEvent.code`), so W A S D stays one block on
 * every layout, and `keyName` tells what is printed there.
 */
export const ACTIONS = [
  'up', 'left', 'down', 'right', 'evade', 'basic', 'stand', 'core', 'tactical', 'guard', 'ultimate', 'swap', 'potion',
  'interact', 'labels', 'map', 'character', 'skills', 'paragon', 'help',
] as const;
export type Action = (typeof ACTIONS)[number];
/** What the player changed. '' = no key. */
export type KeyMap = Readonly<Partial<Record<Action, string>>>;

/** The keys of the game. The mouse strikes, so the first two skills need none; a key beside it helps whoever has no second button. */
const OWN: Readonly<Record<Action, string>> = {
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

export const keyFor = (map: KeyMap, action: Action): string => map[action] ?? OWN[action];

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
export function bind(map: KeyMap, action: Action, key: string): KeyMap {
  const next: Partial<Record<Action, string>> = { ...map };
  const put = (a: Action, k: string): void => {
    if (OWN[a] === k) delete next[a];
    else next[a] = k;
  };
  const other = key ? ACTIONS.find((a) => a !== action && keyFor(map, a) === key) : undefined;
  if (other) put(other, keyFor(map, action));
  put(action, key);
  return next;
}

/** The keys out of a save. What is not a key is left out; a file that gives one key to two actions gets the game's own. */
export function readKeys(raw: unknown): KeyMap {
  if (typeof raw !== 'object' || raw === null) return {};
  const map: Partial<Record<Action, string>> = {};
  for (const a of ACTIONS) {
    const key = (raw as Record<string, unknown>)[a];
    if (typeof key === 'string' && key !== OWN[a] && (key === '' || isFree(key))) map[a] = key;
  }
  const used = ACTIONS.map((a) => keyFor(map, a)).filter(Boolean);
  return new Set(used).size === used.length ? map : {};
}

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
