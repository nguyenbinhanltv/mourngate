// Measures the contracts of the ringers: how often each is kept, and what it does to whole runs (docs/contracts.md, section 7).
// pnpm exec tsx tests/contracts-report.ts runs     [--cells 0,1,2,3] [--class 0,1] [--kinds 0,1,2,3] [--from 1] [--to 24] [--out rows.jsonl]
// pnpm exec tsx tests/contracts-report.ts straight [the same]
// pnpm exec tsx tests/contracts-report.ts seeds    [--tier 0] [--count 5]
// pnpm exec tsx tests/contracts-report.ts table rows.jsonl [more.jsonl]
// `runs` plays every seed without a contract, and for each kind once by the bot that takes it and once by one that does nothing
// for it (--takes 1 or 0: only one of them; --nails 3: the first waits for so many on every tier). `straight` keeps nothing but the contract, from beside it: the pay of somebody who then goes home.
// --set toll.goal=18,rope.clock=4/4/4/5/5/5,bot.run=0.8 tries other numbers of CONTRACT and BOT.contract.
// A long measurement goes in parts: each adds its rows to the file, `table` prints all of them.
import { appendFileSync, readFileSync } from 'node:fs';
import type { LevelDef } from '@/contracts/level';
import { Ev } from '@/game/core/events';
import { ContractBeat, ContractEnd, ContractKind, ContractState, LootKind, Rarity } from '@/game/core/ids';
import { ChestState } from '@/game/sim/director';
import { findPath } from '@/game/sim/nav';
import { BOT, CONTRACT, HERO } from '@/game/sim/tuning';
import type { World } from '@/game/sim/world';
import { generateDungeon } from '@/game/systems/dungeon-gen';
import type { Profile } from '@/game/systems/items';
import { openNav } from './level-audit';
import { Play } from './sim-play';
import { typicalHero } from './systems-balance-model';

/** Level of the hero and tier of the dungeon. The last two only where the numbers of the contracts jump. */
const CELLS = [[1, 0], [10, 1], [25, 4], [50, 5], [15, 2], [20, 3]] as const;
const KINDS = ['One Toll', 'The Nailed Lid', 'Three on One Rope', 'An Open Grave'] as const;
const CLASSES = ['Penitent', 'Rimebinder'] as const;
const NONE = -1;
const SECONDS = 900;

interface Cell { cell: number; classId: number; seed: number }
/** What became of the contract: ContractState, the Purse or the ContractEnd, and when it last began and ended. */
interface Fate { state: number; v: number; count: number; nails: number; began: number; ended: number; rises: number; fell: number }
export interface RunRow extends Cell { kind: 'run'; contract: number; takes: boolean; placed: boolean; won: boolean; seconds: number; deaths: number; xp: number; items: number; ash: number; sigils: number; fate: Fate }
interface StraightRow extends Cell { kind: 'straight'; contract: number; kept: boolean; seconds: number; way: number; ash: number; items: number; sigils: number }
type Row = RunRow | StraightRow;

const heroOf = ({ cell, classId, seed }: Cell): Profile | undefined => {
  const [level, tier] = CELLS[cell]!;
  return level > 1 ? typicalHero(level, classId, tier, seed, 0).profile : undefined;
};

/** Writes down what happens to the contract, and what the hero picks up. */
class Ledger {
  readonly fate: Fate = { state: ContractState.Open, v: 0, count: 0, nails: 0, began: -1, ended: -1, rises: 0, fell: 0 };
  readonly got = { ash: 0, sigils: 0, items: 0 };

  readonly watch = (w: World): void => {
    const { fate, got } = this;
    for (let k = 0; k < w.events.count; k++) {
      const { type, a, b, v, w: kind } = w.events.items[k]!;
      if (type === Ev.LootPickup && kind === LootKind.Item) got.items++;
      else if (type === Ev.LootPickup && kind === LootKind.Material) got[b === Rarity.Legendary ? 'sigils' : 'ash'] += v;
      else if (type === Ev.ContractBeat && a === ContractBeat.Rise) fate.rises++;
      else if (type === Ev.HeroDeath && fate.state === ContractState.Running) fate.fell++;
      else if (type === Ev.Contract) this.turn(w, b, v);
    }
  };

  private turn(w: World, state: number, v: number): void {
    const { fate } = this;
    Object.assign(fate, { state, v });
    if (state === ContractState.Running) {
      fate.began = w.time;
      fate.nails = w.contract.count;
    } else fate.ended = w.time;
    fate.count = w.contract.count;
  }
}

/** A whole run of the bot, from the stairs until it has emptied the last chest and walked out. */
export function playRun(c: Cell, contract: number, takes: boolean): RunRow {
  const p = new Play({ kind: 'dungeon', classId: c.classId, tier: CELLS[c.cell]![1], seed: c.seed, profile: heroOf(c), contract, takes });
  const { fate, got, watch } = new Ledger();
  const won = p.until((w) => p.gone && w.director.chest.state === ChestState.Open && w.director.chest.left === 0, SECONDS, watch);
  const { run, time } = p.w;
  return { ...c, kind: 'run', contract, takes, placed: p.level.contract !== undefined, won, seconds: time, deaths: run.deaths, xp: run.xp, ...got, fate };
}

/** The shortest run that pays: from the start to the contract, that one alone, and home. The way is walked at full speed and nobody bars it. */
function playStraight(c: Cell, contract: number): StraightRow | null {
  let way = 0;
  const prepare = (level: LevelDef): void => {
    if (!level.contract) return;
    way = walkTo(level);
    const { x, z, rotY } = level.contract;
    // On open ground in front of it: nobody is placed inside a wall.
    level.heroSpawn = { x: x + Math.sin(rotY) * 3, z: z + Math.cos(rotY) * 3, yaw: rotY + Math.PI };
  };
  const p = new Play({ kind: 'dungeon', classId: c.classId, tier: CELLS[c.cell]![1], seed: c.seed, profile: heroOf(c), contract, prepare });
  if (!p.level.contract) return null;
  const { fate, got, watch } = new Ledger();
  // Two seconds more for what lies on the ground.
  let left = 120;
  p.until((w) => w.contract.state === ContractState.Lost || (w.contract.state === ContractState.Kept && --left < 0), 120, watch);
  return { ...c, kind: 'straight', contract, kept: fate.state === ContractState.Kept, seconds: p.w.time, way, ...got };
}

function walkTo(level: LevelDef): number {
  const path = new Float32Array(512);
  const { x, z } = level.heroSpawn;
  const n = findPath(openNav(level), x, z, level.contract!.x, level.contract!.z, path, HERO.radius);
  let length = 0;
  for (let k = 0; k < n; k++) length += Math.hypot(path[k * 2]! - (k ? path[k * 2 - 2]! : x), path[k * 2 + 1]! - (k ? path[k * 2 - 1]! : z));
  return length;
}

// ------------------------------------------------------------------------------------------------------------ printing

const mean = (l: readonly number[]): number => (l.length ? l.reduce((a, b) => a + b, 0) / l.length : NaN);
/** Mean of a difference between twins, and its standard error. */
function gap(more: readonly number[], less: readonly number[]): string {
  const by = more.map((v, i) => v - less[i]!);
  const off = Math.sqrt(mean(by.map((v) => (v - mean(by)) ** 2)) / Math.max(1, by.length - 1));
  return `${mean(by) >= 0 ? '+' : ''}${mean(by).toFixed(2)} +- ${off.toFixed(2)}`;
}
const change = (v: number): string => `${v >= 0 ? '+' : ''}${(v * 100).toFixed(0)} %`;
const share = (l: readonly boolean[]): string => (l.length ? `${(mean(l.map(Number)) * 100).toFixed(0)} %` : '-');
const label = ({ cell, classId }: Cell): string => `level ${CELLS[cell]![0]} tier ${CELLS[cell]![1]} ${CLASSES[classId]!}`.padEnd(27);
const twin = (r: Cell): string => `${r.cell}/${r.classId}/${r.seed}`;

/** Calls `use` for each class at each level that was measured, and once for all together. */
function eachCell<T extends Cell>(rows: readonly T[], use: (name: string, rows: T[]) => void): void {
  for (let cell = 0; cell < CELLS.length; cell++) for (const classId of [0, 1]) {
    const mine = rows.filter((r) => r.cell === cell && r.classId === classId);
    if (mine.length) use(label(mine[0]!), mine);
  }
  if (rows.length) use('all'.padEnd(27), [...rows]);
}

const kept = (r: RunRow): boolean => r.fate.state === ContractState.Kept;
const slack = (r: RunRow): boolean => kept(r) && r.fate.rises + r.fate.fell === 0;

/** One kind, with against without. */
function printKind(kind: number, rows: readonly RunRow[]): void {
  console.log(`\n${KINDS[kind]}`);
  const plain = new Map(rows.filter((r) => r.contract === NONE).map((r) => [twin(r), r]));
  const mine = rows.filter((r) => r.contract === kind);
  const unfit = new Set(mine.filter((r) => !r.placed).map(twin));
  const stuck = new Set([...mine, ...plain.values()].filter((r) => !r.won).map(twin));
  // Left out with their twins: a seed the kind does not fit, and a run the bot could not finish, which says something about the bot.
  const fair = mine.filter((r) => !unfit.has(twin(r)) && !stuck.has(twin(r)) && plain.has(twin(r)));
  eachCell(fair, (name, cell) => {
    const takes = cell.filter((r) => r.takes);
    const idle = cell.filter((r) => !r.takes);
    const base = takes.map((r) => plain.get(twin(r))!);
    const minute = (pick: (r: RunRow) => number): string => change(mean(takes.map((r) => pick(r) / r.seconds)) / mean(base.map((r) => pick(r) / r.seconds)) - 1);
    const woke = (l: readonly RunRow[]): RunRow[] => l.filter((r) => r.fate.began >= 0);
    const nailed = takes.filter((r) => r.fate.nails === CONTRACT.lid.nails && r.fate.began >= 0);
    const extra = kind === ContractKind.Rope || kind === ContractKind.Grave ? `, never pulled ${share(woke(takes).map(slack))} / ${share(woke(idle).map(slack))} of ${woke(takes).length} / ${woke(idle).length} awake`
      : kind === ContractKind.Lid ? `, behind 3 nails ${nailed.length} opened, ${share(nailed.map((r) => r.fate.v === ContractEnd.HeroFell && r.fate.state === ContractState.Lost))} fell`
        : '';
    console.log(`${name} n ${takes.length}: kept ${share(takes.map(kept))} / ${share(idle.map(kept))}${extra}; time ${change(mean(takes.map((r) => r.seconds)) / mean(base.map((r) => r.seconds)) - 1)} (${mean(base.map((r) => r.seconds)).toFixed(0)} s), `
      + `deaths ${gap(takes.map((r) => r.deaths), base.map((r) => r.deaths))} (${mean(base.map((r) => r.deaths)).toFixed(2)}), idle ${(mean(idle.map((r) => r.deaths)) - mean(base.map((r) => r.deaths))).toFixed(2)}; a minute: ash ${minute((r) => r.ash)}, sigils ${minute((r) => r.sigils)}, items ${minute((r) => r.items)}, xp ${minute((r) => r.xp)}; `
      + `took ${mean(takes.filter(kept).map((r) => r.fate.ended - r.fate.began)).toFixed(0)} s`);
  });
  if (unfit.size) console.log(`does not fit: ${unfit.size} of ${new Set(mine.map(twin)).size}`);
  if (stuck.size) console.log(`NOT WON ${[...stuck].join(' ')}`);
}

function printStraight(rows: readonly StraightRow[], runs: readonly RunRow[]): void {
  console.log('\nStraight to the contract and home, against whole runs that take one');
  for (const kind of KINDS.keys()) {
    eachCell(rows.filter((r) => r.contract === kind), (name, cell) => {
      const whole = runs.filter((r) => r.contract === kind && r.takes && r.placed && r.won && (cell.every((s) => s.cell === r.cell && s.classId === r.classId) || name.startsWith('all')));
      const paid = cell.filter((r) => r.kept);
      const times = cell.map((r) => r.way / HERO.moveSpeed + r.seconds);
      console.log(`${KINDS[kind]!.padEnd(18)}${name} n ${cell.length}: kept ${share(cell.map((r) => r.kept))}, way ${mean(cell.map((r) => r.way)).toFixed(0)} m, ${mean(cell.map((r) => r.seconds)).toFixed(0)} s there; ash a minute ${((mean(cell.map((r) => r.ash)) / mean(times)) * 60).toFixed(1)}`
        + ` against ${((mean(whole.map((r) => r.ash)) / mean(whole.map((r) => r.seconds))) * 60).toFixed(1)}, sigils ${paid.reduce((n, r) => n + r.sigils, 0)}, items ${((mean(cell.map((r) => r.items)) / mean(times)) * 60).toFixed(1)} against ${((mean(whole.map((r) => r.items)) / mean(whole.map((r) => r.seconds))) * 60).toFixed(1)}`);
    });
  }
}

function print(rows: readonly Row[]): void {
  const runs = rows.filter((r) => r.kind === 'run');
  const straight = rows.filter((r) => r.kind === 'straight');
  for (const kind of KINDS.keys()) if (runs.some((r) => r.contract === kind)) printKind(kind, runs);
  if (straight.length) printStraight(straight, runs);
}

/** For pictures: the first undervaults of a tier that draw each kind by themselves. */
function printSeeds(tier: number, count: number): void {
  for (const kind of KINDS.keys()) {
    const found: string[] = [];
    for (let seed = 1; found.length < count; seed++) {
      const { contract: c, heroSpawn: at } = generateDungeon(seed, tier);
      if (c?.kind === kind) found.push(`${seed} at (${c.x}, ${c.z}) turned ${c.rotY.toFixed(2)}${kind === ContractKind.Lid ? ` every ${c.every}` : ''}, start (${at.x}, ${at.z})`);
    }
    console.log(`${KINDS[kind]}: ${found.join('; ')}`);
  }
}

function main([what, ...args]: string[]): void {
  if (what === 'table') {
    print(args.flatMap((file) => readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Row)));
    return;
  }
  const opt = (k: string, d: string): string => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1]! : d);
  const numbers = (k: string, d: string): number[] => opt(k, d).split(',').map(Number);
  if (what === 'seeds') {
    printSeeds(Number(opt('tier', '0')), Number(opt('count', '5')));
    return;
  }
  for (const pair of opt('set', '').split(',').filter(Boolean)) {
    const [name, value] = pair.split('=') as [string, string];
    const [part, key] = name.split('.') as [string, string];
    const table = (part === 'bot' ? BOT.contract : CONTRACT[part as 'lid']) as unknown as Record<string, number | number[]>;
    if (!(key in table)) throw new Error(`no such number: ${name}`);
    table[key] = value.includes('/') ? value.split('/').map(Number) : Number(value);
  }
  const out = opt('out', '');
  const bots = numbers('takes', '1,0').map((v) => v === 1);
  const rows: Row[] = [];
  // Whoever only wants the quick purse waits for no nail and for nobody's end.
  if (what === 'straight') Object.assign(BOT.contract, { alone: 0 });
  const nails = opt('nails', what === 'straight' ? '0' : '');
  if (nails) Object.assign(BOT.contract, { nails: BOT.contract.nails.map(() => Number(nails)) });
  for (const cell of numbers('cells', '0,1,2,3')) for (const classId of numbers('class', '0,1')) {
    for (let seed = Number(opt('from', '1')); seed <= Number(opt('to', '24')); seed++) {
      const c = { cell, classId, seed };
      const kinds = numbers('kinds', '-1,0,1,2,3');
      const fresh: Row[] = what === 'straight' ? kinds.filter((kind) => kind >= 0).flatMap((kind) => playStraight(c, kind) ?? [])
        : kinds.flatMap((kind) => (kind === NONE ? [true] : bots).map((takes) => playRun(c, kind, takes)));
      rows.push(...fresh);
      if (out) appendFileSync(out, fresh.map((r) => `${JSON.stringify(r)}\n`).join(''));
    }
  }
  print(rows);
}

if (process.argv[1]?.endsWith('contracts-report.ts')) main(process.argv.slice(2));
