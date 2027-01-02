// Plays undervaults with the bot, once leading the grave lights home and once setting them on the water, and compares both
// with a run in which no light ever rises (docs/grave-lights.md).
// pnpm exec tsx tests/lights-report.ts [--tier 0] [--level 20] [--seeds 8] [--first 1]
import { Ev } from '@/game/core/events';
import { LootKind, Rarity } from '@/game/core/ids';
import { ChestState, Encounter } from '@/game/sim/director';
import { typicalHero } from './systems-balance-model';
import { Play } from './sim-play';

const args = process.argv.slice(2);
const opt = (k: string, d: number): number => (args.includes(`--${k}`) ? Number(args[args.indexOf(`--${k}`) + 1]) : d);
const tier = opt('tier', 0), level = opt('level', 20), seeds = opt('seeds', 8), first = opt('first', 1);
const WAYS = ['none', 'home', 'water'] as const;

interface Sum { runs: number; minutes: number; boss: number; items: number; fine: number; gold: number; led: number; lost: number; falls: number }

for (const classId of [0, 1]) {
  const rows = WAYS.map((way) => {
    const s: Sum = { runs: 0, minutes: 0, boss: 0, items: 0, fine: 0, gold: 0, led: 0, lost: 0, falls: 0 };
    for (let seed = first; seed < first + seeds; seed++) {
      const { profile } = typicalHero(level, classId, tier, seed, 0);
      const p = new Play({ kind: 'dungeon', classId, tier, seed: seed * 31, profile, gives: way === 'water' });
      const { w } = p;
      let fight = 0;
      const done = p.until(() => {
        if (way === 'none') w.wisps.count = 0;
        if (w.director.encounter === Encounter.Fight) fight++;
        return w.director.chest.state === ChestState.Open && w.director.chest.left <= 0;
      }, 900, () => {
        for (let k = 0; k < w.events.count; k++) {
          const e = w.events.items[k]!;
          if (e.type === Ev.LootDrop && e.w === LootKind.Item) {
            s.items++;
            if (e.b >= Rarity.Rare) s.fine++;
          }
        }
      });
      if (!done) continue;
      s.runs++;
      s.minutes += w.time / 60;
      s.boss += fight / 60;
      s.gold += w.run.gold;
      s.led += w.wisps.home + w.wisps.set;
      s.lost += w.wisps.lost;
      s.falls += w.run.deaths;
    }
    return s;
  });
  const base = rows[0]!.fine / rows[0]!.minutes;
  rows.forEach((s, k) => {
    const n = s.runs;
    console.log(`${classId ? 'Rimebinder' : 'Nailward  '} tier ${tier} ${WAYS[k]!.padEnd(5)} won ${n}/${seeds}  ${(s.minutes / n).toFixed(2)} min  great enemy ${(s.boss / n).toFixed(0)} s  lights ${(s.led / n).toFixed(1)} (lost ${(s.lost / n).toFixed(1)})`
      + `  items ${(s.items / n).toFixed(1)}  rare ${(s.fine / n).toFixed(1)}  per minute ${(s.fine / s.minutes).toFixed(2)} (${((s.fine / s.minutes / base - 1) * 100).toFixed(0)} %)  falls ${(s.falls / n).toFixed(2)}`);
  });
}
