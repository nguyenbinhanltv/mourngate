// The score of the game against docs/reference-manifest.json: runs hud.mjs, rules.mjs and screen.mjs one after the other.
// node scripts/parity/all.mjs [--gl] [--full] [--merge] [--json artifacts/parity/score.json]   (pnpm parity)
//   --gl     WebGL 2 backend; files get the ending -gl
//   --full   the long version of rules.mjs, about 5 minutes more
//   --merge  measures nothing, only adds up the files of earlier runs and tells how old they are
// Every script waits for its own turn in scripts/slot.mjs. A target that no script reports is a miss.
// Exits 1 when a target is missed, a detail is out of its tolerance, or a script ends without a result.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1] : d);
const gl = args.includes('--gl') ? '-gl' : '';
const SCRIPTS = { hud: [], rules: args.includes('--full') ? ['--full'] : [], screen: [] };

const targets = [];
(function collect(node, section) {
  if (node === null || typeof node !== 'object') return;
  if (node.acceptance?.type) targets.push({ section, id: node.id, type: node.acceptance.type, min: node.acceptance.min, max: node.acceptance.max });
  for (const [k, v] of Object.entries(node)) collect(v, section ?? k);
})(JSON.parse(readFileSync('docs/reference-manifest.json', 'utf8')));

const found = new Map();
const problems = [];
const runs = {};
for (const [script, extra] of Object.entries(SCRIPTS)) {
  const file = `artifacts/parity/${script}${gl}.json`;
  if (!args.includes('--merge')) {
    // Without this, a run that is killed would be judged by the file of the run before.
    rmSync(file, { force: true });
    console.log(`\n== ${script}.mjs`);
    spawnSync(process.execPath, [`scripts/parity/${script}.mjs`, '--json', file, ...extra, ...(gl ? ['--gl'] : [])], { stdio: 'inherit' });
  }
  if (!existsSync(file)) {
    problems.push({ script, kind: 'run', text: 'ended without a result' });
    continue;
  }
  const { backend, result, problems: own } = JSON.parse(readFileSync(file, 'utf8'));
  runs[script] = { backend, results: result.length, measuredAt: statSync(file).mtime.toISOString() };
  for (const p of own) if (!problems.some((o) => o.text === p.text)) problems.push({ script, ...p });
  for (const r of result) found.set(r.id, r);
}

const result = targets.map(({ section, id, type, min, max }) => {
  const r = found.get(id);
  return {
    section, id, type, pass: r?.pass === true, value: r?.measured ?? null, min: min ?? r?.min, max: max ?? r?.max, note: r ? r.note : 'no script reports this target',
    details: r?.details.length ?? 0, detailsOff: (r?.details ?? []).filter((d) => !d.pass),
  };
});

const count = (list) => ({ targets: list.length, passed: list.filter((r) => r.pass).length, details: list.reduce((n, r) => n + r.details, 0), detailsOff: list.reduce((n, r) => n + r.detailsOff.length, 0) });
const sections = Object.fromEntries([...new Set(targets.map((t) => t.section))].map((s) => [s, count(result.filter((r) => r.section === s))]));
const total = count(result);

const range = ({ min, max }) => (min === undefined ? (max === undefined ? 'no limits' : `<= ${max}`) : max === undefined ? `>= ${min}` : `${min} .. ${max}`);
console.log('\n== misses');
for (const r of result) {
  if (!r.pass) console.log(`${r.id.padEnd(26)} ${range(r).padEnd(16)} ${String(r.value ?? '-').padEnd(9)} ${r.note}`);
  for (const d of r.detailsOff) console.log(`  ${`${r.id}: ${d.name}`.padEnd(50)} ${`${d.target} +/- ${d.tolerance}`.padEnd(16)} ${d.measured}`);
}
for (const p of problems) console.log(`[${p.script}: ${p.kind}] ${p.text}`);

console.log('\n== score');
const row = (name, s) => console.log(`${name.padEnd(14)} ${`${s.passed} of ${s.targets}`.padEnd(12)} ${`${((s.passed / s.targets) * 100).toFixed(0)} %`.padEnd(7)} ${s.detailsOff ? `${s.detailsOff} of ${s.details} details out` : ''}`);
for (const [name, s] of Object.entries(sections)) row(name, s);
row('total', total);
for (const [script, r] of Object.entries(runs)) console.log(`${script}.mjs: ${r.backend || 'node'}, ${r.results} results, ${((Date.now() - Date.parse(r.measuredAt)) / 60000).toFixed(0)} min old`);

const file = opt('json', `artifacts/parity/score${gl}.json`);
mkdirSync(dirname(file), { recursive: true });
writeFileSync(file, `${JSON.stringify({ total, sections, runs, problems, result }, null, 1)}\n`);
process.exit(total.passed === total.targets && !total.detailsOff && Object.keys(runs).length === Object.keys(SCRIPTS).length && problems.every((p) => p.kind === 'warning') ? 0 : 1);
