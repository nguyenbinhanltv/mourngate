import { createRoot } from 'react-dom/client';
import { App } from './App';
import { Game } from './game/game';
import { startCalm } from './game/ui/look';

const byId = (id: string): HTMLElement => document.getElementById(id)!;
const query = new URLSearchParams(location.search);
const game = new Game();
startCalm(game.profile.settings);
const stage = byId('stage') as HTMLCanvasElement;
stage.setAttribute('role', 'img');
stage.setAttribute('aria-label', 'The world of Mourngate, seen from above');
createRoot(byId('app')).render(<App api={game} />);

const fail = (e: unknown): void => {
  console.error(e);
  const box = document.createElement('p');
  box.setAttribute('role', 'alert');
  box.style.cssText = 'position:fixed;inset:auto 0 12%;margin:auto;max-width:34em;text-align:center;font:18px/1.5 Georgia,serif;color:#cdbf9c;z-index:99;pointer-events:none';
  box.textContent = 'The gate does not open: this browser could not start the 3D picture. Mourngate needs WebGPU or WebGL 2, for example in a current Chrome or Edge.';
  document.body.append(box);
};

/** Tools for developers in a file of their own. Players do not load it, and the game runs without it. */
const loadTools = async (): Promise<void> => {
  const { installDebug } = await import('./game/debug-install');
  installDebug(game, query);
};
/** The first F3 fetches the tools and opens them; from then on they listen to the key themselves. */
const firstF3 = (): void => {
  game.debugKeys.delete(firstF3);
  loadTools().then(() => game.debugKeys.forEach((open) => open()), (e: unknown) => {
    console.error(e);
    game.debugKeys.add(firstF3);
  });
};

game.start(stage, byId('hud'), query.get('gl') === '1').then(() => {
  if (['debug', 'test', 'vfx'].some((k) => query.has(k))) void loadTools().catch(console.error);
  else game.debugKeys.add(firstF3);
}, fail);
