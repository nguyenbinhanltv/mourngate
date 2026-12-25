// Lets the bot play and prints the numbers the balance is judged by.
// pnpm exec tsx tests/play-report.ts [--kind campaign|dungeon|waves|bossrush] [--class 0|1] [--tier 0] [--level 1] [--seeds 1,2,3] [--limit 900] [--waves 8] [--paragon 0]
// The Trial from one round to another: --kind bossrush [--first 1] [--last 5] [--foe cantor|wright]. Without --foe everybody comes in his own round.
import type { RunKind } from '@/game/api';
import { FIXED_DT } from '@/game/core/constants';
import { Ev } from '@/game/core/events';
import { EnemyState, EnemyType, Life, Tier } from '@/game/core/ids';
import { Encounter } from '@/game/sim/director';
import { BOSS_RUSH, ENEMIES } from '@/game/sim/tuning';
import type { World } from '@/game/sim/world';
import { typicalHero } from './systems-balance-model';
import { Play } from './sim-play';

const args = process.argv.slice(2);
const opt = (k: string, d: string): string => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1]! : d);
const TIERS = ['normal', 'champion', 'elite', 'boss'];
const add = (m: Map<string, number>, k: string, v: number): void => void m.set(k, (m.get(k) ?? 0) + v);
const mean = (l: readonly number[]): number => (l.length ? l.reduce((a, b) => a + b, 0) / l.length : 0);
const share = (l: readonly number[], q: number): number => [...l].sort((a, b) => a - b)[Math.min(l.length - 1, Math.floor(l.length * q))] ?? 0;
const f = (v: number, digits = 1): string => v.toFixed(digits);

export interface Report {
  won: boolean;
  seconds: number;
  perMinute: number;
  /** Awake enemies within 16 m while fighting. */
  crowd: { mean: number; p90: number; max: number };
  lives: number;
  potions: number;
  deaths: number;
  /** Lowest share of life. */
  lowest: number;
  line: string;
  zones: Map<string, number>;
  /** Seconds from the first blow to the death, and direct blows needed, per type and tier. */
  kills: Map<string, { seconds: number[]; hits: number[] }>;
  /** Damage taken as a share of the maximum life, per source. */
  sources: Map<string, number>;
  phases: number[];
  /** Seconds into the boss fight at which his stagger bar was full. */
  staggers: number[];
  fights: Fight[];
}
/** One great enemy: seconds he could be fought, deaths of the hero meanwhile, and of Wystan how often he pulled and was bound by it. */
export interface Fight { foe: string; affix: number; seconds: number; deaths: number; pulls: number; bound: number }
const CORD = ENEMIES[EnemyType.Wright]!.attacks.findIndex((a) => a.id === 'cord');

/** Rounds of the Trial to play, 1-based, and who waits in all of them. */
export interface Rounds { first?: number; last?: number; foe?: number }

/** One run of the bot, measured. */
export function report(kind: RunKind, classId: number, tier: number, level: number, seed: number, limit: number, waves: number, paragon = 0, { first: from = 1, last = BOSS_RUSH.rounds, foe }: Rounds = {}): Report {
  const profile = level > 1 ? typicalHero(level, classId, tier, seed, paragon).profile : undefined;
  const p = new Play({ kind, classId, tier, seed, profile });
  if (kind === 'bossrush') {
    if (foe !== undefined) p.level.boss!.type = foe;
    p.w.director.wave = from - 1;
  }
  const fights: Fight[] = [];
  const zones = new Map<string, number>();
  const kills: Report['kills'] = new Map();
  const sources = new Map<string, number>();
  const phases = [0, 0, 0];
  const staggers: number[] = [];
  const bossSeconds = (): number => phases.reduce((a, b) => a + b, 0);
  const first = new Map<number, { t: number; hits: number }>();
  const alive: number[] = [];
  let fighting = 0;
  let killsInFight = 0;
  let taken = 0;
  let potions = 0;
  let lowest = 1;
  let below = 0;
  let deaths = 0;
  const watch = (w: World): void => {
    const e = w.enemies;
    const h = w.hero;
    let awake = 0;
    for (let i = 0; i < e.cap; i++) if (e.life[i] === Life.Alive && e.state[i] !== EnemyState.Idle && Math.hypot(e.x[i]! - h.x, e.z[i]! - h.z) < 16) awake++;
    const boss = w.director.encounter === Encounter.Fight;
    if (awake > 0 && !boss) {
      fighting += FIXED_DT;
      alive.push(awake);
    }
    if (boss && w.boss >= 0 && e.state[w.boss] !== EnemyState.Cutscene) {
      phases[e.phase[w.boss]!]! += FIXED_DT;
      fights.at(-1)!.seconds += FIXED_DT;
    }
    add(zones, w.level.zones[w.zone]?.name ?? '?', FIXED_DT);
    if (!h.dead) lowest = Math.min(lowest, h.hp / w.stats.maxHp);
    if (h.hp < w.stats.maxHp * 0.35) below += FIXED_DT;
    for (let k = 0; k < w.events.count; k++) {
      const ev = w.events.items[k]!;
      const fight = fights.at(-1);
      if (ev.type === Ev.EnemySpawn && e.tier[ev.a] === Tier.Boss) fights.push({ foe: ENEMIES[ev.b]!.id, affix: e.affix[ev.a]!, seconds: 0, deaths: 0, pulls: 0, bound: 0 });
      else if (ev.type === Ev.BossBound) fight!.bound++;
      else if (ev.type === Ev.EnemyImpact && ev.a === w.boss && e.type[ev.a] === EnemyType.Wright && ev.b === CORD) fight!.pulls++;
      if (ev.type === Ev.HeroHit) {
        taken += ev.v / w.stats.maxHp;
        add(sources, ev.a >= 0 ? `${ENEMIES[e.type[ev.a]!]!.id}/${TIERS[e.tier[ev.a]!]!}` : 'other', ev.v / w.stats.maxHp);
      } else if (ev.type === Ev.BossStagger) staggers.push(bossSeconds());
      else if (ev.type === Ev.Potion) potions++;
      else if (ev.type === Ev.HeroDeath) {
        deaths++;
        if (boss) fight!.deaths++;
      }
      else if (ev.type === Ev.EnemySpawn) first.delete(ev.a);
      else if (ev.type === Ev.EnemyHit) {
        const seen = first.get(ev.a) ?? { t: w.time, hits: 0 };
        // Ticks of wounds are not blows.
        if (!(ev.flags & 8)) seen.hits++;
        first.set(ev.a, seen);
      } else if (ev.type === Ev.EnemyDeath) {
        const seen = first.get(ev.a) ?? { t: w.time, hits: 1 };
        const key = `${ENEMIES[ev.b]!.id}/${TIERS[ev.w]!}`;
        const entry = kills.get(key) ?? { seconds: [], hits: [] };
        entry.seconds.push(w.time - seen.t);
        entry.hits.push(seen.hits);
        kills.set(key, entry);
        first.delete(ev.a);
        if (!boss) killsInFight++;
      }
    }
  };
  const won = p.until((w) => w.director.victory > 0 || w.director.over > 0 || (kind === 'waves' && w.director.wave > waves)
    || (kind === 'bossrush' && w.director.wave >= last && w.director.encounter === Encounter.Fallen), limit, watch);
  const { w } = p;
  const perMinute = (killsInFight / fighting) * 60;
  const crowd = { mean: mean(alive), p90: share(alive, 0.9), max: share(alive, 1) };
  return {
    won: won && w.director.over === 0, seconds: w.time, perMinute, crowd, lives: taken, potions, deaths, lowest,
    zones, kills, sources, phases, staggers, fights,
    line: `${kind} class ${classId} tier ${tier} seed ${seed}: ${won ? (w.director.over ? 'FELL' : 'won') : 'OUT OF TIME'} ${f(w.time, 0)} s, level ${p.profile.level}, ${w.run.kills} kills, ${f(perMinute, 0)}/min in fights, `
      + `awake mean ${f(crowd.mean)} p90 ${crowd.p90} max ${crowd.max}, lives lost ${f(taken)}, potions ${potions}, deaths ${deaths}, lowest ${f(lowest * 100, 0)}%, ${f(below)} s below 35%, boss ${phases.map((s) => f(s, 0)).join('+')} = ${f(bossSeconds(), 0)} s, open at ${staggers.map((s) => f(s, 0)).join(', ') || '-'}${kind === 'waves' ? `, wave ${w.director.wave}` : ''}`,
  };
}

function main(): void {
  const kind = opt('kind', 'campaign') as RunKind;
  const classes = opt('class', '0,1').split(',').map(Number);
  const seeds = opt('seeds', '1,2,3').split(',').map(Number);
  const foe = Object.keys(ENEMIES).map(Number).find((type) => ENEMIES[type]!.id === opt('foe', ''));
  for (const classId of classes) {
    const reports = seeds.map((seed) => report(kind, classId, Number(opt('tier', '0')), Number(opt('level', '1')), seed, Number(opt('limit', '900')), Number(opt('waves', '8')), Number(opt('paragon', '0')), { first: Number(opt('first', '1')), last: Number(opt('last', '5')), foe }));
    for (const r of reports) console.log(r.line);
    for (let k = 0; k < Math.max(...reports.map((r) => r.fights.length)); k++) {
      const all = reports.flatMap((r) => r.fights[k] ?? []);
      const times = all.map((v) => v.seconds);
      const sum = (pick: (v: Fight) => number): number => all.reduce((n, v) => n + pick(v), 0);
      const bound = sum((v) => v.pulls) > 0 ? `, bound in ${sum((v) => v.bound)} of ${sum((v) => v.pulls)} pulls` : '';
      console.log(`  fight ${k + 1}, ${all[0]!.foe}${all[0]!.affix ? ` with affix ${all[0]!.affix}` : ''}: mean ${f(mean(times), 0)} s, ${f(Math.min(...times), 0)} to ${f(Math.max(...times), 0)}, without a death ${all.filter((v) => v.deaths === 0).length} of ${reports.length}${bound}`);
    }
    const merged = (pick: (r: Report) => Map<string, number>): string => {
      const all = new Map<string, number>();
      for (const r of reports) for (const [k, v] of pick(r)) add(all, k, v / reports.length);
      return [...all].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${f(v, 2)}`).join(', ');
    };
    console.log('  seconds per zone:', merged((r) => r.zones));
    console.log('  lives lost to:', merged((r) => r.sources));
    const keys = [...new Set(reports.flatMap((r) => [...r.kills.keys()]))].sort((a, b) => TIERS.indexOf(a.split('/')[1]!) - TIERS.indexOf(b.split('/')[1]!) || a.localeCompare(b));
    for (const key of keys) {
      const seconds = reports.flatMap((r) => r.kills.get(key)?.seconds ?? []);
      const hits = reports.flatMap((r) => r.kills.get(key)?.hits ?? []);
      console.log(`  ${key.padEnd(20)} ${String(seconds.length).padStart(4)} killed, seconds median ${f(share(seconds, 0.5))} p90 ${f(share(seconds, 0.9))}, hits mean ${f(mean(hits))} p90 ${share(hits, 0.9)}`);
    }
  }
}

if (process.argv[1]?.endsWith('play-report.ts')) main();
