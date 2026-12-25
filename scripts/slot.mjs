// Machine-wide queue for heavy jobs: node scripts/slot.mjs <chromium|blender|name> <slots> [--max <sec>] [--tied] -- <command...>
// A job is killed after --max seconds (default 300), with every process it started. --tied: also when the caller is gone.
// This is somebody's desktop: four GPU jobs at once froze its window server. So LIMIT wins over <slots>, jobs run at low
// priority, and none starts while the machine is busy.
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { cpus, loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';

const LIMIT = { chromium: 1, blender: 1 };
const NICE = { chromium: 5, blender: 15 };
/** Start only below this load, but never wait longer than BUSY_WAIT seconds for it. */
const BUSY = cpus().length * 1.6;
const BUSY_WAIT = 240;
/** A lock without an owner is being written, or its writer failed: after this many ms it is the latter. */
const UNSIGNED = 5000;
/** Set by scripts/browser.mjs: tells our browsers from those of other projects. */
const MARK = '--mourngate-check';

const cut = process.argv.indexOf('--', 2);
const head = process.argv.slice(2, cut);
const cmd = process.argv.slice(cut + 1);
const name = head[0];
const slots = Math.min(Number(head[1]), LIMIT[name] ?? Infinity);
const max = head.includes('--max') ? Number(head[head.indexOf('--max') + 1]) : 300;
if (cut < 0 || !name || !(slots > 0) || !cmd.length) {
  console.error('usage: node scripts/slot.mjs <name> <slots> [--max sec] [--tied] -- <command...>');
  process.exit(64);
}
const root = join(tmpdir(), 'mourngate-slots');
mkdirSync(root, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const kill = (pid) => { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } };
const processes = () => execFileSync('ps', ['-axo', 'pid=,ppid=,pgid=,command='], { encoding: 'utf8', maxBuffer: 1 << 26 }).split('\n').map((l) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(l)).filter(Boolean).map((m) => ({ pid: +m[1], ppid: +m[2], group: +m[3], command: m[4] }));
/** Playwright gives the browser a process group of its own, so killing the group of the job is not enough. */
const killTree = (pid, all = processes()) => { for (const p of all) if (p.ppid === pid) killTree(p.pid, all); kill(pid); };
/** When a process started, to the second. Its pid alone may belong to somebody else by now. */
const born = (pid) => { try { return execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' } }).trim(); } catch { return ''; } };
/** Linux works the start of a process out anew every time, and may end up a second beside the last answer. */
const sameStart = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) <= 2000;
const read = (dir, file) => { try { return readFileSync(join(dir, file), 'utf8'); } catch { return ''; } };

/**
 * Is this lock left over? Its owner may have been killed while the job goes on, without anybody to stop it in time:
 * then the job ends first and the lock counts as taken until the next look.
 */
function abandoned(dir) {
  const owner = Number(read(dir, 'pid'));
  if (!owner) return Date.now() - (statSync(dir, { throwIfNoEntry: false })?.mtimeMs ?? Infinity) > UNSIGNED;
  if (alive(owner)) return false;
  const [job, since] = read(dir, 'job').split('\n');
  if (!job) return true;
  const all = processes();
  const group = all.filter((p) => p.group === Number(job));
  const leader = group.find((p) => p.pid === Number(job));
  if (!group.length || (leader && !sameStart(born(leader.pid), since))) return true;
  console.error(`[slot] ${name}: ending job ${job}, its queue entry was killed`);
  for (const p of group) killTree(p.pid, all);
  return false;
}
/** Two callers may find the same leftover: only the one whose rename works removes it. */
const clear = (dir) => { const away = `${dir}.${process.pid}`; try { renameSync(dir, away); } catch { return; } rmSync(away, { recursive: true, force: true }); };

let mine = null;
let child = null;
const free = () => { if (mine && Number(read(mine, 'pid')) === process.pid) rmSync(mine, { recursive: true, force: true }); mine = null; };
const quit = (code) => { if (child) killTree(child.pid); process.exit(code); };
const take = () => {
  for (let i = 0; i < slots; i++) {
    const dir = join(root, `${name}-${i}`);
    try { mkdirSync(dir); } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      if (abandoned(dir)) clear(dir);
      continue;
    }
    // Without a name in it (full disk) the lock would block everybody.
    try { writeFileSync(join(dir, 'pid'), String(process.pid)); } catch (e) { rmSync(dir, { recursive: true, force: true }); throw e; }
    mine = dir;
    return true;
  }
  return false;
};
process.on('exit', free);
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => quit(130));

const caller = process.ppid;
if (head.includes('--tied')) {
  const check = () => { if (caller === 1 || process.ppid !== caller) { console.error('[slot] the caller is gone'); quit(130); } };
  check();
  setInterval(check, 500).unref();
}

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
// Whoever finds this lock after our death can end the job.
// Renamed into place: killed half way through writing, this script would leave an empty name, and the job would go on for ever.
if (child.pid) try { writeFileSync(join(mine, 'job.new'), `${child.pid}\n${born(child.pid)}`); renameSync(join(mine, 'job.new'), join(mine, 'job')); } catch (e) { console.error(`[slot] ${e.message}`); }
