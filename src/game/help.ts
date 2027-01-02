import type { GameSettings } from './api';
import type { World } from './sim/world';

/**
 * Help of the player's own choice, on its way from the settings to the rules, which do not know a setting. It costs no
 * reward and no record. A daily descent is the same for everyone who plays it that day, so all of it rests there.
 */

/** Share of its own speed at which a run goes. Sound and input keep theirs. */
export const paceOf = (s: GameSettings, daily: boolean): number => (daily ? 1 : s.gameSpeed);

/** `onPad`: he holds the gamepad, which has an aim of its own (`core/input.ts`). */
export function giveHelp(w: World, s: GameSettings, daily: boolean, onPad: boolean): void {
  w.help.damage = daily ? 1 : s.damageTaken;
  w.help.potions = !daily && s.selfPotion;
  w.help.aim = !daily && !onPad && s.aimLeans;
}
