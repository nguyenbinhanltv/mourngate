import type { Autopilot, Game } from './game';
import { createDebugCommands } from './debug-commands';
import { ENEMY_ASSET, ProjectileKind } from './core/ids';
import { LOOKS } from './core/looks';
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

/** What the address asks for: ?debug=1, ?test=1 or ?vfx=<id>; `&foe=cantor` or `&foe=wright` starts in front of that great enemy. The browser checks drive the game through window.__game. */
export interface Tools {
  debug: boolean;
  test: boolean;
  vfx: string | null;
  foe: string | null;
  /** Names out of core/looks.ts, with commas between them: these changes are switched off. */
  without: string | null;
}

export function installDebug(game: Game, tools: Tools): void {
  for (const name of (tools.without ?? '').split(',')) if (name in LOOKS) (LOOKS as Record<string, number>)[name] = 0;
  let bot: Autopilot | null = createBot(game);
  const cmd = createDebugCommands(game, () => {
    game.autopilot = game.autopilot ? null : bot;
    return game.autopilot !== null;
  });
  const overlay = new DebugOverlay(document.body, game.views.stage, cmd);
  game.debugKeys.add(() => overlay.toggle());
  game.onFrame = (dt) => overlay.update(game.world, dt, game.simMs);
  if (tools.debug) overlay.toggle(true);
  const { vfx } = tools;
  if (vfx) {
    // Straight into the world, with enemies that stand still.
    game.frozen = true;
    void game.startRun({ kind: 'campaign', tier: 0 }).then(() => overlay.preview(vfx));
  }
  const foe = (ENEMY_ASSET as readonly string[]).indexOf(tools.foe ?? '');
  if (SCRIPTS[foe]) void cmd.spawnBoss(foe);
  if (tools.debug || tools.test) Object.assign(window, { __game: game, __cmd: cmd, __looks: LOOKS, __setBot: (b: Autopilot | null) => void (bot = b), __sim: { placeHero, PRESETS, sim: { missiles } } });
}
