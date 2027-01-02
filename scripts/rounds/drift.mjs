// How far the picture has moved from the first build. Single rounds are compared with the round before, and many small steps
// in one direction pass every vote: this looks at the sum.
// node scripts/rounds/drift.mjs [--against docs/rounds/start.json] [--from <folder of shoot.mjs>] [--record]
//   --from    judges the numbers.json of that folder instead of taking 32 new pictures
//   --record  writes the numbers as the new start. Only when the owner has chosen another look
// Exits 1 when a kind of scene has left its limits.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Two pictures of each scene, but eight of this one: what lies about in an undervault is dealt out anew with every change of its rules, and with two of them chance alone moved the fine detail by 3 %. */
const MORE = ['hall-walk', '3,4,5,6,7,8'];
/** Largest allowed change as a share of the start; `black` in parts of the frame. */
export const LIMITS = { mean: 0.12, contrast: 0.15, detail: 0.15, edges: 0.15, black: 0.05 };
/** The limits of all scenes together are tighter: there a drift shows that no single scene gives away. */
export const TOGETHER = 0.6;

const average = (list) => list.reduce((a, b) => a + b, 0) / list.length;
/** { scene: { mean, ... } } out of the numbers of single pictures. Old pictures of a pair do not count. */
export function perScene(numbers) {
  const box = {};
  for (const [name, v] of Object.entries(numbers)) {
    const [scene, , state] = name.split('.');
    if (state !== 'old') (box[scene] ??= []).push(v);
  }
  return Object.fromEntries(Object.entries(box).map(([s, list]) => [s, Object.fromEntries(Object.keys(LIMITS).map((k) => [k, average(list.map((v) => v[k]))]))]));
}
const moved = (k, now, then) => (k === 'black' ? now - then : now / then - 1);

/** Rows of [scene, measure, change, limit, ok]; the scene "all" is the mean over the scenes. */
export function drift(start, now) {
  const scenes = Object.keys(start).filter((s) => now[s]);
  const rows = scenes.flatMap((s) => Object.keys(LIMITS).map((k) => [s, k, moved(k, now[s][k], start[s][k]), LIMITS[k]]));
  for (const k of Object.keys(LIMITS)) rows.push(['all', k, average(scenes.map((s) => moved(k, now[s][k], start[s][k]))), LIMITS[k] * TOGETHER]);
  return rows.map((r) => [...r, Math.abs(r[2]) <= r[3]]);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = (k, d) => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1] : d);
  const file = opt('against', 'docs/rounds/start.json');
  const from = opt('from');
  const shoot = (out, ...more) => {
    const r = spawnSync(process.execPath, ['scripts/rounds/shoot.mjs', '--out', out, ...more], { stdio: ['ignore', 'ignore', 'inherit'] });
    if (r.status !== 0) process.exit(r.status ?? 1);
    return out;
  };
  const folders = from ? [from] : [shoot('artifacts/rounds/drift', '--seeds', '1,2'), shoot('artifacts/rounds/drift-more', '--scenes', MORE[0], '--seeds', MORE[1])];
  const now = perScene(Object.assign({}, ...folders.map((f) => JSON.parse(readFileSync(join(f, 'numbers.json'), 'utf8')))));
  if (args.includes('--record')) {
    const round = (v) => Math.round(v * 1000) / 1000;
    writeFileSync(file, `${JSON.stringify(Object.fromEntries(Object.entries(now).map(([s, v]) => [s, Object.fromEntries(Object.entries(v).map(([k, n]) => [k, round(n)]))])), null, 1)}\n`);
    console.log(`recorded ${Object.keys(now).length} scenes in ${file}`);
  } else {
    const rows = drift(JSON.parse(readFileSync(file, 'utf8')), now);
    const keys = Object.keys(LIMITS);
    console.log(`${'scene'.padEnd(13)}${keys.map((k) => k.padStart(11)).join('')}`);
    for (const s of new Set(rows.map((r) => r[0]))) console.log(s.padEnd(13) + keys.map((k) => { const r = rows.find((v) => v[0] === s && v[1] === k); return `${r[2] > 0 ? '+' : ''}${(r[2] * 100).toFixed(1)}%${r[4] ? '' : ' !'}`.padStart(11); }).join(''));
    const off = rows.filter((r) => !r[4]);
    console.log(off.length ? `\n${off.length} values have left their limits` : '\nwithin the limits of the start');
    process.exitCode = off.length ? 1 : 0;
  }
}
