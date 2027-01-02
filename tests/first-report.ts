// The night before a new hero wakes, and his first campaign (docs/first-ten-minutes.md): when each skill comes back, and how often he falls on the way.
// pnpm exec tsx tests/first-report.ts [--seeds 12] [--night | --whole] [--blows 0.75] [--bodies 6] [--strength 193]
// By default it stops at the undercroft; --night plays the night alone, --whole to the end. --strength 255 is the beginning of a hero who has everything.
// "newcomer" is a model and no person (tests/clumsy.ts), "nobody" touches no key. Times of the campaign count from the waking.
import { Ev } from '@/game/core/events';
import { LootKind } from '@/game/core/ids';
import { createBot } from '@/game/sim/bot';
import { WAKE } from '@/game/sim/tuning';
import { newcomer } from '@/game/systems/profile';
import { WAKING } from '@/game/systems/strength';
import { clumsy } from './clumsy';
import { idle, nightWorld, recordNight } from './sim-night';
import { Play } from './sim-play';

const args = process.argv.slice(2);
const num = (k: string, d: number): number => (args.includes(`--${k}`) ? Number(args[args.indexOf(`--${k}`) + 1]) : d);
const whole = args.includes('--whole');
(WAKE as { blows: number }).blows = num('blows', WAKE.blows);

const NAMES = ['basic', 'core', 'tactical', 'guard', 'ultimate', 'swap', 'evade'];
const middle = (l: readonly number[]): string => {
  const s = [...l].sort((a, b) => a - b);
  const at = (q: number): string => s[Math.min(s.length - 1, Math.floor(s.length * q))]!.toFixed(0);
  return s.length ? `${at(0.5)} (${at(0.1)}-${at(0.9)})` : '-';
};

for (const who of ['bot', 'newcomer', 'nobody']) for (const classId of [0, 1]) {
  const nights = Array.from({ length: num('seeds', 12) }, (_, i) => recordNight(nightWorld(classId, i + 1), who === 'nobody' ? idle : who === 'bot' ? createBot() : clumsy(i + 1)(createBot())));
  const used = NAMES.map((name, slot) => [name, nights.filter((n) => n.skills.includes(slot)).length] as const).filter(([, n]) => n > 0).map(([name, n]) => `${name} ${n}`);
  console.log(`night, ${who}, class ${classId}: the bell at ${middle(nights.map((n) => n.strokes[0]!))} s, kills ${middle(nights.map((n) => n.kills))}, alive ${middle(nights.map((n) => n.alive))}, most ${Math.max(...nights.map((n) => n.most))}, nobody there for ${middle(nights.map((n) => n.empty))} s`);
  console.log(`  life at the bell ${middle(nights.map((n) => n.life * 100))} %, least ever ${(Math.min(...nights.map((n) => n.least)) * 100).toFixed(0)} %, metres from the door ${middle(nights.map((n) => n.away))}, used: ${used.join(', ') || 'nothing'}`);
}

for (const who of args.includes('--night') ? [] : ['bot', 'newcomer']) for (const classId of [0, 1]) {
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
