// Machine-wide queue for heavy jobs: node scripts/slot.mjs <chromium|blender|name> <slots> [--max <sec>] -- <command...>
// A job is killed after --max seconds (default 300), with every process it started.
// This is somebody's desktop: four GPU jobs at once froze its window server. So LIMIT wins over <slots>, jobs run at low
// priority, and none starts while the machine is busy.
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';

const LIMIT = { chromium: 1, blender: 1 };
const NICE = { chromium: 5, blender: 15 };
/** Start only below this load, but never wait longer than BUSY_WAIT seconds for it. */
const BUSY = cpus().length * 1.6;
const BUSY_WAIT = 240;
/** Set by scripts/browser.mjs: tells our browsers from those of other projects. */
const MARK = '--mourngate-check';

const cut = process.argv.indexOf('--', 2);
const head = process.argv.slice(2, cut);
const cmd = process.argv.slice(cut + 1);
const name = head[0];
const slots = Math.min(Number(head[1]), LIMIT[name] ?? Infinity);
const max = head.includes('--max') ? Number(head[head.indexOf('--max') + 1]) : 300;
if (cut < 0 || !name || !(slots > 0) || !cmd.length) {
  console.error('usage: node scripts/slot.mjs <name> <slots> [--max sec] -- <command...>');
  process.exit(64);
}
const root = join(tmpdir(), 'mourngate-slots');
mkdirSync(root, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const kill = (pid) => { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } };
const processes = () => execFileSync('ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8', maxBuffer: 1 << 26 }).split('\n').map((l) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l)).filter(Boolean).map((m) => ({ pid: +m[1], ppid: +m[2], command: m[3] }));
/** Playwright gives the browser a process group of its own, so killing the group of the job is not enough. */
const killTree = (pid, all = processes()) => { for (const p of all) if (p.ppid === pid) killTree(p.pid, all); kill(pid); };

let mine = null;
const take = () => {
  for (let i = 0; i < slots; i++) {
    const dir = join(root, `${name}-${i}`);
    try { mkdirSync(dir); writeFileSync(join(dir, 'pid'), String(process.pid)); mine = dir; return true; } catch { /* busy */ }
    let pid = 0;
    try { pid = Number(readFileSync(join(dir, 'pid'), 'utf8')); } catch { continue; }
    if (pid && !alive(pid)) rmSync(dir, { recursive: true, force: true });
  }
  return false;
};
const free = () => { if (mine) rmSync(mine, { recursive: true, force: true }); mine = null; };
process.on('exit', free);
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => { if (child) killTree(child.pid); process.exit(130); });

let child = null;
const t0 = Date.now();
const waited = () => (Date.now() - t0) / 1000;
while (!take()) await sleep(250 + Math.random() * 250);
const queued = waited();
while (loadavg()[0] > BUSY && waited() - queued < BUSY_WAIT) await sleep(2000);
if (waited() > 2) console.error(`[slot] waited ${waited().toFixed(0)} s for ${name}${waited() - queued > 2 ? ` (${(waited() - queued).toFixed(0)} s of it for a busy machine)` : ''}`);
// Browsers whose job was killed together with this script.
if (name === 'chromium') { const all = processes(); for (const p of all) if (p.ppid === 1 && p.command.includes(MARK)) killTree(p.pid, all); }

child = spawn('nice', ['-n', String(NICE[name] ?? 5), ...cmd], { stdio: 'inherit', detached: true });
const timer = setTimeout(() => { console.error(`[slot] killed after ${max} s`); killTree(child.pid); }, max * 1000);
child.on('exit', (code, sig) => { clearTimeout(timer); process.exit(code ?? (sig ? 137 : 1)); });
child.on('error', (e) => { console.error(e.message); clearTimeout(timer); process.exit(127); });
