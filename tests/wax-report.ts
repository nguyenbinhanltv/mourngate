// Plays undervaults with and without their wax works, and prints what the exchange changes. Both play the same seeds.
// pnpm exec tsx tests/wax-report.ts [--tiers 0,3] [--classes 0,1] [--seeds 40] [--from 1] [--step 101] [--limit 700] [--runs]
// `--step`: seed = step x number, as the first measurements took them. `--runs` prints every run as well.
import { FIXED_DT } from '@/game/core/constants';
import { Ev } from '@/game/core/events';
import { EnemyType, WaxBeat } from '@/game/core/ids';
import { inSoft } from '@/game/sim/wax';
import { Play } from './sim-play';
import { typicalHero } from './systems-balance-model';

const args = process.argv.slice(2);
const opt = (k: string, d: string): string => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1]! : d);
const [seeds, from, step, limit] = ['seeds', 'from', 'step', 'limit'].map((k, i) => Number(opt(k, ['40', '1', '101', '700'][i]!))) as [number, number, number, number];
/** Level of a hero who comes to this tier. */
const levelAt = (tier: number): number => (tier ? 24 : 9);

interface Run { won: boolean; time: number; lives: number; deaths: number; kills: number; tapers: number; clots: number; soft: number }

function play(tier: number, classId: number, n: number, wax: boolean): Run {
  const r: Run = { won: false, time: 0, lives: 0, deaths: 0, kills: 0, tapers: 0, clots: 0, soft: 0 };
  const p = new Play({ kind: 'dungeon', classId, tier, seed: n * step, profile: typicalHero(levelAt(tier), classId, tier, n).profile, wax });
  r.won = p.until((w) => w.director.victory > 0, limit, (w) => {
    if (w.wax.used > 0 && inSoft(w, w.hero.x, w.hero.z)) r.soft += FIXED_DT;
    for (let k = 0; k < w.events.count; k++) {
      const ev = w.events.items[k]!;
      if (ev.type === Ev.HeroHit) r.lives += ev.v / w.stats.maxHp;
      else if (ev.type === Ev.HeroDeath) r.deaths++;
      else if (ev.type === Ev.EnemyDeath && ev.b === EnemyType.Taperling) r.tapers++;
      else if (ev.type === Ev.Wax && ev.a === WaxBeat.Merge) r.clots++;
    }
  });
  r.time = p.w.time;
  r.kills = p.w.run.kills;
  return r;
}

const list = (k: string, d: string): number[] => opt(k, d).split(',').map(Number);
for (const tier of list('tiers', '0,3')) for (const classId of list('classes', '0,1')) {
  const runs = [false, true].map((wax) => Array.from({ length: seeds }, (_, i) => play(tier, classId, from + i, wax)));
  const [without, withIt] = runs.map((rs) => {
    const mean = (f: (r: Run) => number): number => rs.reduce((a, r) => a + f(r), 0) / rs.length;
    return { won: rs.filter((r) => r.won).length, time: mean((r) => r.time), lives: mean((r) => r.lives), deaths: rs.reduce((a, r) => a + r.deaths, 0), kills: mean((r) => r.kills), tapers: mean((r) => r.tapers), clots: mean((r) => r.clots), soft: mean((r) => r.soft) };
  });
  const line = (name: string, s: NonNullable<typeof without>): string => `tier ${tier} class ${classId} ${name}: won ${s.won}/${seeds}, ${s.time.toFixed(0)} s, ${s.lives.toFixed(2)} lives, ${s.deaths} deaths, ${s.kills.toFixed(0)} kills, ${s.tapers.toFixed(1)} taperlings, ${s.clots.toFixed(2)} clots, ${s.soft.toFixed(1)} s in soft wax`;
  console.log(line('without', without!));
  console.log(line('with   ', withIt!));
  if (args.includes('--runs')) runs[0]!.forEach((a, i) => {
    const b = runs[1]![i]!;
    console.log(`  seed ${(from + i) * step}: ${a.won ? '' : 'NOT WON '}${a.time.toFixed(0)} s ${a.lives.toFixed(2)} ${a.deaths} | ${b.won ? '' : 'NOT WON '}${b.time.toFixed(0)} s ${b.lives.toFixed(2)} ${b.deaths}, ${b.tapers} taperlings, ${b.clots} clots, ${b.soft.toFixed(1)} s`);
  });
}
