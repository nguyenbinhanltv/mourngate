import { createRoot } from 'react-dom/client';
import { App } from './App';
import { Game } from './game/game';

const byId = (id: string): HTMLElement => document.getElementById(id)!;
const query = new URLSearchParams(location.search);
const game = new Game();
createRoot(byId('app')).render(<App api={game} />);

const fail = (e: unknown): void => {
  console.error(e);
  const box = document.createElement('p');
  box.setAttribute('role', 'alert');
  box.style.cssText = 'position:fixed;inset:auto 0 12%;margin:auto;max-width:34em;text-align:center;font:18px/1.5 Georgia,serif;color:#cdbf9c;z-index:99';
  box.textContent = 'The gate does not open: this browser could not start the 3D picture. Mourngate needs WebGPU or WebGL 2, for example in a current Chrome or Edge.';
  document.body.append(box);
};

game.start(byId('stage') as HTMLCanvasElement, byId('hud'), query.get('gl') === '1').then(async () => {
  const { installDebug } = await import('./game/debug-install');
  installDebug(game, query);
}).catch(fail);
