// Machine-wide queue for heavy jobs: node scripts/slot.mjs <name> <slots> [--max <sec>] -- <command...>
// At most <slots> jobs per <name> run at once; a job is killed after --max seconds (default 300).
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const cut = process.argv.indexOf('--', 2);
const head = process.argv.slice(2, cut);
const cmd = process.argv.slice(cut + 1);
const [name, slots] = [head[0], Number(head[1])];
const max = head.includes('--max') ? Number(head[head.indexOf('--max') + 1]) : 300;
if (cut < 0 || !name || !(slots > 0) || !cmd.length) {
  console.error('usage: node scripts/slot.mjs <name> <slots> [--max sec] -- <command...>');
  process.exit(64);
}
const root = join(tmpdir(), 'mourngate-slots');
mkdirSync(root, { recursive: true });
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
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
const t0 = Date.now();
while (!take()) await new Promise((r) => setTimeout(r, 250));
const waited = (Date.now() - t0) / 1000;
if (waited > 2) console.error(`[slot] waited ${waited.toFixed(0)} s for ${name}`);
const child = spawn(cmd[0], cmd.slice(1), { stdio: 'inherit', detached: true });
const stop = (sig) => { try { process.kill(-child.pid, sig); } catch { /* gone */ } };
const timer = setTimeout(() => { console.error(`[slot] killed after ${max} s`); stop('SIGKILL'); }, max * 1000);
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => { stop('SIGKILL'); free(); process.exit(130); });
child.on('exit', (code, sig) => { clearTimeout(timer); free(); process.exit(code ?? (sig ? 137 : 1)); });
child.on('error', (e) => { console.error(e.message); clearTimeout(timer); free(); process.exit(127); });
