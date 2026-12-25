import type { Autopilot, Game } from './game';
import { createDebugCommands } from './debug-commands';
import { ENEMY_ASSET, ProjectileKind } from './core/ids';
import { SCRIPTS } from './sim/boss';
import { createBot } from './sim/bot';
import { placeHero } from './sim/hero';
import { projectileSpec, spawnProjectile } from './sim/projectiles';
import type { World } from './sim/world';
import { DebugOverlay } from './ui/debug';
import './ui/debug.css';
import { PRESETS } from './vfx/presets';

/** Keeps `n` harmless missiles in the air around the hero, for the performance check. */
function missiles(w: World, n: number): void {
  const p = w.projectiles;
  for (let k = p.used; k < n; k++) {
    const a = (k + w.tick) * 2.4;
    const s = projectileSpec(k % 2 ? ProjectileKind.WaxOrb : ProjectileKind.BoneSpear, 1, w.hero.x + Math.sin(a) * 9, w.hero.z + Math.cos(a) * 9, -Math.sin(a + 0.4), -Math.cos(a + 0.4), 7, 0.25, 0);
    spawnProjectile(w, s);
  }
}

/** F3 or ?debug=1. `&foe=cantor` or `&foe=wright` starts in the arena with that great enemy. The browser checks drive the game through window.__game. */
export function installDebug(game: Game, query: URLSearchParams): void {
  let bot: Autopilot | null = createBot(game);
  const cmd = createDebugCommands(game, () => {
    game.autopilot = game.autopilot ? null : bot;
    return game.autopilot !== null;
  });
  const overlay = new DebugOverlay(document.body, game.views.stage, cmd);
  game.debugKeys.add(() => overlay.toggle());
  game.onFrame = (dt) => overlay.update(game.world, dt, game.simMs);
  if (query.get('debug') === '1') overlay.toggle(true);
  const effect = query.get('vfx');
  if (effect) {
    // Straight into the world, with enemies that stand still.
    game.frozen = true;
    void game.startRun({ kind: 'campaign', tier: 0 }).then(() => overlay.preview(effect));
  }
  const foe = (ENEMY_ASSET as readonly string[]).indexOf(query.get('foe') ?? '');
  if (SCRIPTS[foe]) void cmd.spawnBoss(foe);
  if (query.has('debug') || query.has('test')) Object.assign(window, { __game: game, __cmd: cmd, __setBot: (b: Autopilot | null) => void (bot = b), __sim: { placeHero, PRESETS, sim: { missiles } } });
}
