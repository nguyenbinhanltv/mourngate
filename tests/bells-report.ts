// Measures the standing bells: what each rule is worth, and what the bells do to whole runs (docs/standing-bells.md, section 8).
// pnpm exec tsx tests/bells-report.ts rules [--cells 0,1,2,3] [--class 0,1] [--from 1] [--to 32] [--out rows.jsonl]
// pnpm exec tsx tests/bells-report.ts runs  [the same, 24 seeds]
// pnpm exec tsx tests/bells-report.ts table rows.jsonl [more.jsonl]
// A long measurement goes in parts: each adds its rows to the file, `table` prints all of them.
import { appendFileSync, readFileSync } from 'node:fs';
import type { LevelDef } from '@/contracts/level';
import { Ev } from '@/game/core/events';
import { BellEnd, BellState, LootKind } from '@/game/core/ids';
import { rollAffixes } from '@/game/sim/affixes';
import { BELL_GROUP, ringBell } from '@/game/sim/bells';
import { spawnEnemy } from '@/game/sim/enemies';
import { Source } from '@/game/sim/ledger';
import { BELL } from '@/game/sim/tuning';
import type { World } from '@/game/sim/world';
import type { Profile } from '@/game/systems/items';
import { typicalHero } from './systems-balance-model';
import { Play } from './sim-play';

/** Level of the hero and tier of the dungeon. */
const CELLS = [[1, 0], [10, 1], [25, 4], [50, 5]] as const;
const RULES = ['none', 'dead', 'vow', 'step', 'far'] as const;
const CLASSES = ['Penitent', 'Rimebinder'] as const;
/** The bench keeps this many of the pack alive. */
const CROWD = 9;
const SECONDS = 900;

interface Cell { cell: number; classId: number; seed: number }
export interface RuleRow extends Cell { kind: 'rule'; rule: number; dealt: number; byBell: number; tolls: number; lives: number; deaths: number; events: number }
export interface RunRow extends Cell { kind: 'run'; bells: boolean; won: boolean; seconds: number; deaths: number; xp: number; items: number; gold: number; rings: RingRow[] }
/** One ringing: how it ended (BellEnd, -1 = with the run), whether it paid, deaths while it lasted. */
interface RingRow { rule: number; end: number; paid: boolean; paidAt: number }

const heroOf = ({ cell, classId, seed }: Cell): Profile | undefined => {
  const [level, tier] = CELLS[cell]!;
  return level > 1 ? typicalHero(level, classId, tier, seed, 0).profile : undefined;
};

/** An empty hall with one bell and the hero beside it. */
function clearHall(level: LevelDef, rule: number): void {
  const bell = { ...level.bells![0]!, rule };
  const [x, z] = bell.places as [number, number];
  Object.assign(level, { spawns: [], gates: [], boss: null, stations: [], bells: [bell], heroSpawn: { x, z, yaw: 0 } } satisfies Partial<LevelDef>);
}

/** Lets the bot fight an endless pack for as long as a rule holds, with the rule or (rule < 0) without. */
export function benchRule(c: Cell, rule: number): RuleRow {
  const p = new Play({ kind: 'dungeon', classId: c.classId, tier: CELLS[c.cell]![1], seed: c.seed, profile: heroOf(c), prepare: (level) => clearHall(level, Math.max(0, rule)) });
  const { w } = p;
  const row: RuleRow = { ...c, kind: 'rule', rule, dealt: 0, byBell: 0, tolls: 0, lives: 0, deaths: 0, events: 0 };
  if (rule >= 0) ringBell(w, 0);
  else w.bells.state[0] = BellState.Spent;
  let rank = 0;
  let place = 0;
  const { places } = w.level.bells![0]!;
  const refill = (): void => {
    for (const { type, tier } of BELL.ranks[rank++ % BELL.ranks.length]!) {
      while (Math.hypot(places[place * 2]! - w.hero.x, places[place * 2 + 1]! - w.hero.z) < BELL.markFrom) place = (place + 1) % (places.length / 2);
      spawnEnemy(w, type, places[place * 2]!, places[place * 2 + 1]!, tier, rollAffixes(w.rng, tier, w.tier.index), BELL_GROUP, true);
      place = (place + 1) % (places.length / 2);
    }
  };
  p.until(() => w.time >= BELL.delay + BELL.seconds, SECONDS, () => {
    // The bench brings the pack itself, the same with every rule.
    if (rule >= 0) Object.assign(w.bells, { rank: BELL.ranks.length, marks: 0, opened: 0, paid: 1 });
    if (w.time > BELL.delay && w.enemies.alive < CROWD) refill();
    // Nobody falls here: a rule that ends early says nothing about its worth.
    if (w.hero.hp < w.stats.maxHp * 0.3 && !w.hero.dead) w.hero.hp = w.stats.maxHp * 0.6;
    row.events = Math.max(row.events, w.events.count);
    for (let k = 0; k < w.events.count; k++) {
      const ev = w.events.items[k]!;
      if (ev.type === Ev.HeroHit) row.lives += ev.v / w.stats.maxHp;
      else if (ev.type === Ev.HeroDeath) row.deaths++;
      else if (ev.type === Ev.HazardFire && ev.flags >= Source.Bell && ev.flags <= Source.BellEcho) row.tolls++;
    }
  });
  row.dealt = w.run.damage / w.tier.hp;
  for (let s = Source.Bell; s <= Source.BellEcho; s++) row.byBell += w.run.bySource[s]! / w.tier.hp;
  return row;
}

/** A whole run of the bot, with the bells of the level or without. */
export function playRun(c: Cell, bells: boolean): RunRow {
  const p = new Play({ kind: 'dungeon', classId: c.classId, tier: CELLS[c.cell]![1], seed: c.seed, profile: heroOf(c), prepare: (level) => { if (!bells) level.bells = []; } });
  const rings: RingRow[] = [];
  let items = 0;
  const watch = (w: World): void => {
    for (let k = 0; k < w.events.count; k++) {
      const ev = w.events.items[k]!;
      if (ev.type === Ev.LootPickup && ev.w === LootKind.Item) items++;
      else if (ev.type === Ev.BellRung) rings.push({ rule: ev.b, end: -1, paid: false, paidAt: 0 });
      else if (ev.type === Ev.BellPaid) Object.assign(rings.at(-1)!, { paid: true, paidAt: BELL.seconds - w.bells.left });
      else if (ev.type === Ev.BellOver) rings.find((r) => r.end < 0)!.end = ev.v;
    }
  };
  const won = p.until((w) => w.director.victory > 0, SECONDS, watch);
  const { run } = p.w;
  return { ...c, kind: 'run', bells, won, seconds: p.w.time, deaths: run.deaths, xp: run.xp, items, gold: run.gold, rings };
}

// ------------------------------------------------------------------------------------------------------------ printing

const mean = (l: readonly number[]): number => (l.length ? l.reduce((a, b) => a + b, 0) / l.length : NaN);
const percent = (v: number): string => `${v >= 0 ? '+' : ''}${(v * 100).toFixed(0)} %`.padStart(7);
const label = ({ cell, classId }: Cell): string => `level ${CELLS[cell]![0]} tier ${CELLS[cell]![1]} ${CLASSES[classId]!}`.padEnd(27);
/** Calls `use` for each class at each level that was measured, and once for all together. */
function eachCell<T extends Cell>(rows: readonly T[], use: (name: string, rows: T[]) => void): void {
  for (let cell = 0; cell < CELLS.length; cell++) for (const classId of [0, 1]) {
    const mine = rows.filter((r) => r.cell === cell && r.classId === classId);
    if (mine.length) use(label(mine[0]!), mine);
  }
}

function printRules(rows: readonly RuleRow[]): void {
  const gains = new Map<number, number[]>();
  eachCell(rows, (name, mine) => {
    const of = (rule: number): RuleRow[] => mine.filter((r) => r.rule === rule);
    const base = mean(of(-1).map((r) => r.dealt));
    const lives = mean(of(-1).map((r) => r.lives));
    const cells = [0, 1, 2, 3].filter((rule) => of(rule).length).map((rule) => {
      const gain = mean(of(rule).map((r) => r.dealt)) / base - 1;
      gains.set(rule, [...(gains.get(rule) ?? []), gain]);
      return `${RULES[rule + 1]} ${percent(gain)} (${mean(of(rule).map((r) => r.tolls)).toFixed(0)} tolls, ${percent(mean(of(rule).map((r) => r.lives)) / lives - 1).trim()} lives)`;
    });
    console.log(`${name} n ${of(-1).length}: ${cells.join('; ')}; events at most ${Math.max(...mine.map((r) => r.events))}, deaths ${mine.reduce((n, r) => n + r.deaths, 0)}`);
  });
  const means = [...gains].map(([rule, l]) => [RULES[rule + 1]!, mean(l), Math.min(...l)] as const);
  console.log('mean gain:', means.map(([name, gain, worst]) => `${name} ${percent(gain).trim()} (worst cell ${percent(worst).trim()})`).join(', '),
    '| strongest / weakest', (Math.max(...means.map((m) => m[1])) / Math.min(...means.map((m) => m[1]))).toFixed(2));
}

function printRuns(rows: readonly RunRow[]): void {
  const print = (name: string, mine: RunRow[]): void => {
    // A run the bot could not finish says something about the bot. It is named, not averaged, and neither is its twin.
    const stuck = new Set(mine.filter((r) => !r.won).map((r) => `${r.cell}/${r.classId}/${r.seed}`));
    const fair = mine.filter((r) => !stuck.has(`${r.cell}/${r.classId}/${r.seed}`));
    const of = (bells: boolean, pick: (r: RunRow) => number): number => mean(fair.filter((r) => r.bells === bells).map(pick));
    const change = (pick: (r: RunRow) => number): string => percent(of(true, pick) / of(false, pick) - 1);
    const rings = fair.flatMap((r) => r.rings);
    console.log(`${name.padEnd(27)} n ${fair.length / 2}: time${change((r) => r.seconds)} (${of(false, (r) => r.seconds).toFixed(0)} s), deaths ${(of(true, (r) => r.deaths) - of(false, (r) => r.deaths)).toFixed(2)} (${of(false, (r) => r.deaths).toFixed(2)}), `
      + `xp/min${change((r) => r.xp / r.seconds)}, items/min${change((r) => r.items / r.seconds)}, gold/min${change((r) => r.gold / r.seconds)}`
      + ` | ${(rings.length / (fair.length / 2)).toFixed(2)} rings a run, ${percent(mean(rings.map((r) => Number(r.paid)))).trim()} paid after ${mean(rings.filter((r) => r.paid).map((r) => r.paidAt)).toFixed(0)} s, ${rings.filter((r) => r.end === BellEnd.HeroFell).length} fell${stuck.size ? ` | NOT WON ${[...stuck].join(' ')}` : ''}`);
  };
  eachCell(rows, print);
  print('all', [...rows]);
}

function print(rows: readonly (RuleRow | RunRow)[]): void {
  const rules = rows.filter((r) => r.kind === 'rule');
  const runs = rows.filter((r) => r.kind === 'run');
  if (rules.length) printRules(rules);
  if (runs.length) printRuns(runs);
}

function main([what, ...args]: string[]): void {
  if (what === 'table') {
    print(args.flatMap((file) => readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as RuleRow | RunRow)));
    return;
  }
  const opt = (k: string, d: string): string => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1]! : d);
  const numbers = (k: string, d: string): number[] => opt(k, d).split(',').map(Number);
  const out = opt('out', '');
  const rows: (RuleRow | RunRow)[] = [];
  for (const cell of numbers('cells', '0,1,2,3')) for (const classId of numbers('class', '0,1')) {
    for (let seed = Number(opt('from', '1')); seed <= Number(opt('to', what === 'rules' ? '32' : '24')); seed++) {
      const c = { cell, classId, seed };
      const fresh = what === 'rules' ? numbers('rules', '-1,0,1,2,3').map((rule) => benchRule(c, rule)) : [playRun(c, false), playRun(c, true)];
      rows.push(...fresh);
      if (out) appendFileSync(out, fresh.map((r) => `${JSON.stringify(r)}\n`).join(''));
    }
  }
  print(rows);
}

if (process.argv[1]?.endsWith('bells-report.ts')) main(process.argv.slice(2));
