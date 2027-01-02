import { Slot } from '@/game/core/ids';
import { Rng } from '@/game/core/rng';
import type { Bot } from '@/game/sim/bot';
import { WAKING } from '@/game/systems/strength';

/**
 * The hands of somebody new, between the bot and the keys: everything a quarter of a second late, one evade in four, skills
 * in six of ten seconds, short stops. That is a model and no person.
 */

/** Frames between a thought and the hand that follows it. */
const LATE = 15;
export function clumsy(seed: number): (bot: Bot) => Bot {
  const rng = new Rng(seed * 77 + 5);
  const thoughts: { moveX: number; moveZ: number; aimX: number; aimZ: number; held: number; pressed: number }[] = [];
  const mood = { at: 0, v: 0 };
  const evades = { at: 0, ok: false };
  return (bot) => (w, input) => {
    bot(w, input);
    if (w.time > mood.at) Object.assign(mood, { v: rng.range(0, 1), at: w.time + 1 });
    if (w.time > evades.at) Object.assign(evades, { ok: rng.range(0, 1) < 0.25, at: w.time + 0.6 });
    if (mood.v < 0.4) {
      input.held &= WAKING;
      input.pressed &= WAKING;
    }
    if (!evades.ok) input.pressed &= ~(1 << Slot.Evade);
    const { moveX, moveZ, aimX, aimZ, held, pressed } = input;
    thoughts.push({ moveX, moveZ, aimX, aimZ, held, pressed });
    Object.assign(input, thoughts.length > LATE ? thoughts.shift() : { moveX: 0, moveZ: 0, held: 0, pressed: 0 });
    if (mood.v > 0.9) input.moveX = input.moveZ = input.held = 0;
  };
}
