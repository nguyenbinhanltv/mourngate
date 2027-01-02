import { existsSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { parseArgs } from 'node:util';
import { STEPS, type Facts } from '../src/contracts/server.ts';
import { DAY, dayOf, fileIn, Reader, type KeptWord, type Sum } from './store.ts';

/**
 * For the owner, in the pod or wherever the file is:
 *   node server/read.ts words [--since 7d]
 *   node server/read.ts counts [--since 30d] [--by day|build]
 * It only reads, also while the service writes. DATA names the folder, as for the service.
 */
const USAGE = 'usage: node server/read.ts words|counts [--since 7d] [--by day|build]';

/** Text of a stranger for a terminal: nothing in it may move the cursor, colour it or turn the line around. */
export const harmless = (text: string): string => text.replace(/[^\P{Cc}\n]|[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, '�');

const factLines = (f: Facts): string[] => [
  `${f.run}, tier ${f.tier}, ${f.hero}, level ${f.level}, ${f.minutes} min, struck down by ${f.killer || 'nobody'}`,
  `${f.build}, ${f.renderer}, ${f.screen}, ${f.fps} fps`,
  `skills: ${f.skills || 'none'}`,
];
const wordLines = ({ day, about, words, facts }: KeptWord): string =>
  harmless([`${day}  ${about}`, ...words.split('\n').map((line) => `    ${line}`), ...(facts ? factLines(facts) : ['no facts']).map((line) => `  - ${line}`)].join('\n'));

export function* wordsPage(list: Iterable<KeptWord>): Generator<string> {
  let n = 0;
  for (const word of list) {
    yield `${wordLines(word)}\n\n`;
    n++;
  }
  yield `${n} ${n === 1 ? 'message' : 'messages'}\n`;
}

/** One line for each step and value in the order of the list, one column for all or for each day or build. */
export function countsPage(list: readonly Sum[], by: 'day' | 'build' | null): string {
  if (list.length === 0) return 'nothing was counted';
  const columns = by ? [...new Set(list.map((s) => s[by]))].sort() : ['sum'];
  const rows = new Map<string, number[]>();
  const order = Object.keys(STEPS);
  for (const s of list.toSorted((a, b) => order.indexOf(a.step) - order.indexOf(b.step))) {
    const name = s.value ? `${s.step}: ${s.value}` : s.step;
    if (!rows.has(name)) rows.set(name, columns.map(() => 0));
    rows.get(name)![by ? columns.indexOf(s[by]) : 0]! += s.sum;
  }
  const wide = Math.max(8, ...[...rows.keys()].map((name) => name.length));
  const line = (name: string, cells: readonly (string | number)[]): string => `${name.padEnd(wide)}${cells.map((c) => String(c).padStart(12)).join('')}`;
  return harmless([line('', columns), ...[...rows].map(([name, sums]) => line(name, sums))].join('\n'));
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { since: { type: 'string' }, by: { type: 'string' } } });
  const [what] = positionals;
  const days = /^(\d{1,4})d$/.exec(values.since ?? '9999d');
  const by = values.by ?? null;
  if ((what !== 'words' && what !== 'counts') || !days || (by !== null && by !== 'day' && by !== 'build')) {
    console.error(USAGE);
    return 64;
  }
  const folder = process.env.DATA ?? '/data';
  if (!existsSync(fileIn(folder))) {
    console.error(`no database in ${folder}`);
    return 1;
  }
  const since = dayOf(Date.now() - Number(days[1]) * DAY);
  const reader = new Reader(folder);
  // No faster than the terminal takes it, or all of it would wait in memory.
  await pipeline(what === 'words' ? wordsPage(reader.words(since)) : [`${countsPage(reader.counts(since), by)}\n`], process.stdout);
  reader.close();
  return 0;
}
if (import.meta.main) process.exitCode = await main();
