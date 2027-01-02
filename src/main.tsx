import { createRoot } from 'react-dom/client';
import { App } from './App';
import { Count, isVisit } from './game/count';
import { LostFile } from './game/core/asset-file';
import { BUILD, DOWNLOAD } from './game/core/asset-url';
import { holdPage } from './game/core/frame';
import { showNotice, type NoticeText } from './game/core/notice';
import { gamepads } from './game/core/pads';
import { OWN_SERVER } from './game/core/portal';
import type { Tools } from './game/debug-install';
import { Game } from './game/game';
import { readMark } from './game/systems/mark';
import { keepsSaves } from './game/systems/save';
import { FULL, readStrength } from './game/systems/strength';
import { startCalm } from './game/ui/look';

const NO_CONTROLS: NoticeText = {
  title: 'Before you go in',
  text: `Mourngate needs mouse and keyboard, or a gamepad, and this device shows neither. The game is a download of ${DOWNLOAD}.`,
  button: 'Load it anyway',
};
const NO_PICTURE: NoticeText = {
  title: 'The gate does not open',
  text: 'This browser could not start the 3D picture. Mourngate needs WebGPU or WebGL 2, for example in a current Chrome or Edge.',
  button: 'Try again',
};
const NO_FILE: NoticeText = {
  title: 'The road is cut off',
  text: 'A part of the game did not arrive. Look to your connection, then try again.',
  button: 'Try again',
};
const NO_DEVICE: NoticeText = {
  title: 'The light has gone out',
  text: `The graphics of this device stopped, and the picture with them.${keepsSaves() ? ' Your heroes and all they own are saved.' : ''}`,
  button: 'Return to the gate',
};

const byId = (id: string): HTMLElement => document.getElementById(id)!;
const query = new URLSearchParams(location.search);
const game = new Game();
startCalm(game.profile.settings);
const takeMark = (): void => game.setMark(readMark(location.hash));
takeMark();
// A link that is opened in the same tab loads no new page.
addEventListener('hashchange', takeMark);
holdPage();
const stage = byId('stage') as HTMLCanvasElement;
stage.setAttribute('role', 'img');
stage.setAttribute('aria-label', 'The world of Mourngate, seen from above');

// The scripts have arrived, so the text of index.html for the time without them has no use any more.
byId('app').replaceChildren();
const again = (): void => location.reload();
game.onLost = () => {
  // A canvas without its context can turn white.
  stage.style.visibility = 'hidden';
  showNotice(NO_DEVICE, again);
};
const fail = (e: unknown): void => {
  console.error(e);
  showNotice(e instanceof LostFile ? NO_FILE : NO_PICTURE, again);
};
game.onFail = fail;

const tools: Tools = { debug: query.get('debug') === '1', test: query.get('test') === '1', vfx: query.get('vfx'), foe: query.get('foe'), without: query.get('without') };
const wantsTools = tools.debug || tools.test || !!tools.vfx;
// Tools look at a hero who has all his skills. `strength=0` begins with the night, `strength=193` shows one who has just woken, `strength=own` the one of the save.
if (wantsTools && query.get('strength') !== 'own') game.profile.strength = readStrength(Number(query.get('strength') ?? FULL), false);
/** Tools for developers in a file of their own. Players do not load it, and the game runs without it. */
const loadTools = async (): Promise<void> => {
  if (!wantsTools) return;
  const { installDebug } = await import('./game/debug-install');
  installDebug(game, tools);
};

/** The game is up. A page whose style sheet did not arrive has no menu that anybody could see. */
const ready = (): Promise<void> | void => {
  // Browsers differ in what a link without a style sheet looks like, so a value out of theme.css decides.
  if (!getComputedStyle(document.documentElement).getPropertyValue('--font-body')) return fail(new LostFile('the style sheet', 'it has no rules'));
  if (game.backend !== 'pending') game.count?.note('renderer', game.backend);
  return loadTools().catch(console.error);
};

const begin = (): void => {
  createRoot(byId('app')).render(<App api={game} />);
  game.start(stage, byId('hud'), query.get('gl') === '1').then(ready, fail).finally(holdPage);
};

const hasMouse = matchMedia('(any-pointer: fine)').matches;
if (OWN_SERVER && isVisit(BUILD, location.hostname, wantsTools, navigator.webdriver)) {
  const count = game.count = new Count(BUILD, () => game.profile);
  // Before the question below, or nobody would ever know how many come with a phone.
  count.begin();
  addEventListener('pagehide', () => count.end(game.onPad ? 'gamepad' : hasMouse ? 'mouse' : 'touch'));
}

/** A browser keeps a gamepad to itself until one of its buttons is pressed on the page; then that press is the answer. */
const canPlay = hasMouse || gamepads().some((p) => p?.connected);
if (canPlay) begin();
else showNotice(NO_CONTROLS, (box) => {
  box.remove();
  begin();
});
