// A blind vote between pictures without and with a change.
// node scripts/rounds/ballot.mjs make --out artifacts/rounds/vote-1 --judges 3 [--salt 1] <folder> [<folder> ...]
//   Takes every <scene>.<seed>.old.jpg with its .new.jpg out of the folders of shoot.mjs; a folder is one change. Writes one sheet
//   per pair, A above B, into judge-1/ judge-2/ ..., each in an order of its own with the sides swapped between judges,
//   and one pair of identical pictures. key.json, next to those folders, says what is what: no judge may see it.
// node scripts/rounds/ballot.mjs tally --out artifacts/rounds/vote-1 [--repair name,name]
//   Reads judge-N/votes.txt: one line per pair, `<pair> | A, B or same | low or high | defect in A, B, both or none | reason`
//   --repair  changes that are repairs or make the game faster: a tie is enough
// The rule is in docs/rounds/README.md.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { Worker, isMainThread, workerData } from 'node:worker_threads';

const TWIN = 'identical';
/** One side this often, out of what a judge decided, says nothing about the pictures. */
const STUCK = 0.9;

/** Small, seeded and good enough to shuffle a few dozen pairs. */
export function dice(seed) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** What each judge sees. `pairs`: [{ change, scene, seed }]. Half of the sides are swapped, and the next judge has them the other way round. */
export function deal(pairs, judges, salt = 1) {
  const sides = dice(salt * 977);
  const all = [...pairs, { change: TWIN, scene: pairs[0].scene, seed: pairs[0].seed }].map((p) => ({ ...p, flip: sides() < 0.5 }));
  return Array.from({ length: judges }, (_, j) => {
    const next = dice(salt * 31 + j * 7907 + 1);
    const order = all.map((p) => [next(), p]).sort((a, b) => a[0] - b[0]).map(([, p]) => p);
    return order.map((p, i) => ({ pair: String(i + 1).padStart(2, '0'), change: p.change, scene: p.scene, seed: p.seed, newSide: p.flip === (j % 2 === 0) ? 'A' : 'B' }));
  });
}

export function readVotes(text) {
  const out = {};
  for (const line of text.split('\n')) {
    const [pair, side, sure, defect, reason] = line.split('|').map((v) => v.trim());
    const m = /^\W*(\d+)/.exec(pair ?? '');
    const s = /^\W*(A|B|same)\b/i.exec(side ?? '');
    if (m && s) out[m[1].padStart(2, '0')] = { side: s[1].toLowerCase() === 'same' ? 'same' : s[1].toUpperCase(), high: /high/i.test(sure ?? ''), defect: (defect ?? '').toLowerCase(), reason: reason ?? '' };
  }
  return out;
}

/** The whole rule in one place. `votes[j]` belongs to `key[j]`. */
export function tally(key, votes, repairs = []) {
  const notes = [];
  const counted = [];
  let present = 0; // a judge who never voted is no judge
  key.forEach((list, j) => {
    const missing = list.filter((p) => !votes[j][p.pair]);
    if (missing.length) notes.push(`judge ${j + 1}: no vote on ${missing.map((p) => p.pair).join(', ')}`);
    if (missing.length === list.length) return;
    present++;
    const decided = list.filter((p) => p.change !== TWIN && ['A', 'B'].includes(votes[j][p.pair]?.side));
    const a = decided.filter((p) => votes[j][p.pair].side === 'A').length;
    if (decided.length >= 6 && Math.max(a, decided.length - a) / decided.length > STUCK) notes.push(`judge ${j + 1} does not count: ${a} of ${decided.length} on side A`);
    else counted.push(j);
  });
  const fooled = key.filter((list, j) => { const v = votes[j][list.find((p) => p.change === TWIN).pair]; return v && v.side !== 'same' && v.high; }).length;
  const valid = fooled < present / 2 && counted.length >= 2;
  if (!valid) notes.push(`the vote is void: ${fooled} of ${present} judges were sure about identical pictures, ${counted.length} judges count`);
  const changes = {};
  for (const j of counted) for (const p of key[j]) {
    const v = votes[j][p.pair];
    if (!v || p.change === TWIN) continue;
    const c = changes[p.change] ??= { new: 0, old: 0, same: 0, scenes: {}, judges: {}, flawNew: 0, flawOld: 0, losses: [] };
    const won = v.side === 'same' ? 'same' : v.side === p.newSide ? 'new' : 'old';
    for (const box of [c, c.scenes[p.scene] ??= { new: 0, old: 0, same: 0 }, c.judges[j + 1] ??= { new: 0, old: 0, same: 0 }]) box[won]++;
    const oldSide = p.newSide === 'A' ? 'b' : 'a';
    if (v.defect === 'both' || v.defect === p.newSide.toLowerCase()) c.flawNew++;
    if (v.defect === 'both' || v.defect === oldSide) c.flawOld++;
    if (won === 'old') c.losses.push(`${p.scene}.${p.seed} (judge ${j + 1}${v.high ? ', sure' : ''}): ${v.reason}`);
  }
  for (const [name, c] of Object.entries(changes)) {
    const all = c.new + c.old + c.same;
    const lost = Object.entries(c.scenes).filter(([, s]) => s.old > s.new).map(([s]) => s);
    const behind = Object.values(c.judges).filter((s) => s.new > s.old).length;
    c.repair = repairs.includes(name);
    c.lost = lost;
    c.keep = valid && !lost.length && (c.repair ? c.old < all / 3 : c.new > (all * 2) / 3 && behind > Object.keys(c.judges).length / 2);
  }
  return { valid, notes, changes };
}

function main() {
  const [verb, ...rest] = process.argv.slice(2);
  const opt = (k, d) => { const i = rest.indexOf(`--${k}`); return i < 0 ? d : rest.splice(i, 2)[1]; };
  const [out, judges, salt, repair] = [opt('out'), Number(opt('judges', 3)), Number(opt('salt', 1)), opt('repair', '')];
  if (!out || !['make', 'tally'].includes(verb)) { console.error('usage: node scripts/rounds/ballot.mjs make|tally --out <folder> ...'); process.exit(64); }
  if (verb === 'make') {
    const from = {};
    const pairs = rest.flatMap((dir) => readdirSync(dir).filter((f) => f.endsWith('.old.jpg')).sort().map((f) => {
      const [scene, seed] = f.split('.');
      from[basename(dir)] = dir;
      return { change: basename(dir), scene, seed };
    }));
    if (!pairs.length) { console.error('no pairs: shoot with --look first'); process.exit(1); }
    const key = deal(pairs, judges, salt);
    const jobs = [];
    key.forEach((list, j) => {
      const dir = join(out, `judge-${j + 1}`);
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
      for (const p of list) {
        const file = (state) => join(p.change === TWIN ? from[pairs[0].change] : from[p.change], `${p.scene}.${p.seed}.${state}.jpg`);
        const [a, b] = p.change === TWIN ? [file('old'), file('old')] : p.newSide === 'A' ? [file('new'), file('old')] : [file('old'), file('new')];
        jobs.push([a, b, join(dir, `${p.pair}.jpg`)]);
      }
    });
    writeFileSync(join(out, 'key.json'), `${JSON.stringify(key, null, 1)}\n`);
    // ffmpeg needs a tenth of a second for each: four at a time.
    for (let n = 0; n < 4; n++) new Worker(new URL(import.meta.url), { workerData: jobs.filter((_, i) => i % 4 === n) });
    console.log(`${pairs.length} pairs and one twice the same, for ${judges} judges, in ${out}`);
  } else {
    const key = JSON.parse(readFileSync(join(out, 'key.json'), 'utf8'));
    const votes = key.map((_, j) => { const f = join(out, `judge-${j + 1}`, 'votes.txt'); return existsSync(f) ? readVotes(readFileSync(f, 'utf8')) : {}; });
    const repairs = repair.split(',').filter(Boolean);
    const strange = repairs.filter((n) => !key.flat().some((p) => p.change === n));
    // A change is called like its folder. With a wrong name a repair would be counted by the rule of taste, and dropped.
    if (strange.length) { console.error(`no change "${strange.join('", "')}" in this vote, but ${[...new Set(key.flat().map((p) => p.change))].filter((n) => n !== 'identical').join(', ')}`); process.exit(64); }
    const r = tally(key, votes, repairs);
    for (const n of r.notes) console.log(n);
    for (const [name, c] of Object.entries(r.changes)) {
      console.log(`\n${c.keep ? 'KEEP' : 'DROP'} ${name}${c.repair ? ' (repair)' : ''}: ${c.new} to ${c.old}, ${c.same} the same | judges ${Object.entries(c.judges).map(([j, s]) => `${j}: ${s.new}-${s.old}-${s.same}`).join(', ')} | defect seen ${c.flawOld} times before, ${c.flawNew} after`);
      console.log(`  ${Object.entries(c.scenes).map(([s, v]) => `${s} ${v.new}-${v.old}-${v.same}`).join(', ')}${c.lost.length ? ` | LOST: ${c.lost.join(', ')}` : ''}`);
      for (const l of c.losses) console.log(`  against: ${l}`);
    }
    writeFileSync(join(out, 'result.json'), `${JSON.stringify(r, null, 1)}\n`);
  }
}

if (!isMainThread) {
  for (const [a, b, to] of workerData) {
    const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', a, '-i', b, '-filter_complex', '[0]pad=iw:ih+10:0:0:white[a];[a][1]vstack', '-frames:v', '1', '-q:v', '2', to]);
    if (r.status) throw new Error(String(r.stderr));
  }
} else if (process.argv[1]?.endsWith('ballot.mjs')) main();
