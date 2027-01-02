// The first campaign of a new hero (docs/first-ten-minutes.md): when each skill comes back, and how often he falls on the way.
// pnpm exec tsx tests/first-report.ts [--seeds 12] [--whole] [--blows 0.75] [--bodies 6] [--strength 193]
// By default it stops at the undercroft; --whole plays to the end. --strength 255 is the beginning of a hero who has everything.
// "newcomer" is a model and no person: the bot with everything a quarter of a second late, one evade in four, skills in six of ten seconds, short stops.
import { Ev } from '@/game/core/events';
import { LootKind, Slot } from '@/game/core/ids';
import { Rng } from '@/game/core/rng';
import type { Bot } from '@/game/sim/bot';
import { WAKE } from '@/game/sim/tuning';
import { newcomer } from '@/game/systems/profile';
import { WAKING } from '@/game/systems/strength';
import { Play } from './sim-play';

const args = process.argv.slice(2);
const num = (k: string, d: number): number => (args.includes(`--${k}`) ? Number(args[args.indexOf(`--${k}`) + 1]) : d);
const whole = args.includes('--whole');
(WAKE as { blows: number }).blows = num('blows', WAKE.blows);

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

const NAMES = ['basic', 'core', 'tactical', 'guard', 'ultimate', 'swap'];
const middle = (l: readonly number[]): string => {
  const s = [...l].sort((a, b) => a - b);
  const at = (q: number): string => s[Math.min(s.length - 1, Math.floor(s.length * q))]!.toFixed(0);
  return s.length ? `${at(0.5)} (${at(0.1)}-${at(0.9)})` : '-';
};

for (const who of ['bot', 'newcomer']) for (const classId of [0, 1]) {
  const seeds = Array.from({ length: num('seeds', 12) }, (_, i) => i + 1);
  const at = new Map<string, number[]>();
  let [won, yard, all] = [0, 0, 0];
  for (const seed of seeds) {
    const p = new Play({
      classId, seed, profile: { ...newcomer(), strength: num('strength', WAKING) }, hands: who === 'bot' ? undefined : clumsy(seed),
      prepare: (level) => { (level.waking as { bodies: number }).bodies = num('bodies', level.waking!.bodies); },
    });
    const seen = new Set<string>();
    const mark = (name: string): void => {
      if (seen.has(name)) return;
      seen.add(name);
      at.set(name, [...(at.get(name) ?? []), p.w.time]);
    };
    let mask = p.w.hero.skills;
    const done = p.until((w) => (whole ? w.director.victory > 0 : w.zone >= 1 && !w.hero.dead), whole ? 1500 : 600, (w) => {
      if (w.hero.skills !== mask) mark(NAMES[31 - Math.clz32(w.hero.skills & ~mask)]!);
      mask = w.hero.skills;
      if (w.zone > 0) mark(w.level.zones[w.zone]!.id);
      for (let i = 0; i < w.events.count; i++) {
        const e = w.events.items[i]!;
        if (e.type === Ev.HeroDeath) {
          all++;
          if (w.zone === 0) yard++;
        } else if (e.type === Ev.LevelUp) mark(`level ${e.a}`);
        else if (e.type === Ev.LootPickup && e.w === LootKind.Item) mark('first item');
      }
    });
    if (done) won++;
    mark('end');
  }
  const order = [...at].sort(([, a], [, b]) => a.reduce((s, v) => s + v, 0) / a.length - b.reduce((s, v) => s + v, 0) / b.length);
  console.log(`${who}, class ${classId}: ${won} of ${seeds.length} got there, falls in the yard ${(yard / seeds.length).toFixed(2)}, in all ${(all / seeds.length).toFixed(2)}`);
  console.log(`  ${order.map(([name, l]) => `${name} ${middle(l)}${l.length < seeds.length ? ` in ${l.length}` : ''}`).join(', ')}`);
}
