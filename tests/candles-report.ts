import { pathToFileURL } from 'node:url';
import { ClassId, Light } from '@/game/core/ids';
import { keepLight } from '@/game/sim/candles';
import { typicalHero } from './systems-balance-model';
import { Play } from './sim-play';

/**
 * What each candle of a vigil is worth to the bot: the wave it falls in when it keeps one Light from the beginning, beside the
 * same vigils without any. `takes`: it stands by one of the three after every second wave instead.
 *   npx tsx tests/candles-report.ts [--lights none,smith,takes] [--seeds 12] [--level 20] [--tier 0]
 */
const NAMES = Object.keys(Light).map((n) => n.toLowerCase());
const LIMIT = 1500;

/** Waves he held, with the share of the last one that lay down before he did. */
export function held(classId: number, level: number, tier: number, seed: number, light: number, takes = false): { waves: number; seconds: number; taken: number } {
  const profile = typicalHero(level, classId, tier, seed).profile;
  const p = new Play({ kind: 'waves', classId, tier, seed, profile, takes });
  if (light >= 0) keepLight(p.w, light);
  // Whoever takes none must not stand by one by chance.
  p.until((w) => w.director.over > 0, LIMIT, takes ? undefined : (w) => void w.candles.offer.fill(-1));
  const d = p.w.director;
  const left = p.w.enemies.alive + d.waveLeft.reduce((a, b) => a + b, 0);
  return { waves: d.wave - 1 + Math.max(0, 1 - left / Math.max(1, d.waveTotal)), seconds: p.w.time, taken: p.w.candles.taken };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const arg = (name: string, or: string): string => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? or : process.argv[i + 1]!; };
  const seeds = Number(arg('seeds', '12'));
  const level = Number(arg('level', '20'));
  const tier = Number(arg('tier', '0'));
  const mean = (v: number[]): number => v.reduce((a, b) => a + b, 0) / v.length;
  for (const name of arg('lights', ['none', ...NAMES, 'takes'].join()).split(',')) {
    const cells = [ClassId.Penitent, ClassId.Rimebinder].map((c) => Array.from({ length: seeds }, (_, s) => held(c, level, tier, s + 1, NAMES.indexOf(name), name === 'takes')));
    const line = cells.map((runs) => {
      const v = runs.map((r) => r.waves);
      const m = mean(v);
      const error = Math.sqrt(mean(v.map((x) => (x - m) ** 2)) / v.length);
      return `${m.toFixed(2)} ±${error.toFixed(2)} (${mean(runs.map((r) => r.seconds)).toFixed(0)} s)`;
    });
    console.log(`${name.padEnd(13)} Penitent ${line[0]}   Rimebinder ${line[1]}   candles ${mean(cells.flat().map((r) => r.taken)).toFixed(1)}`);
  }
}
