import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const NAME = 'harmless';
/** The queue waits while the machine is busy; how busy it is now must not decide a test. */
const CALM = `data:text/javascript,${encodeURIComponent("import os from 'node:os'; import { syncBuiltinESMExports } from 'node:module'; os.loadavg = () => [0, 0, 0]; syncBuiltinESMExports();")}`;

let dir = '';
let started: ChildProcess[] = [];
const env = (): NodeJS.ProcessEnv => ({ ...process.env, TMPDIR: dir, NODE_OPTIONS: `--import=${CALM}` });
const lock = (): string => join(dir, 'mourngate-slots', `${NAME}-0`);
/** Writes its pid to a file, then sleeps. */
const job = (id: string, seconds: number): string[] => [process.execPath, '-e', `require('fs').writeFileSync(${JSON.stringify(join(dir, id))}, String(process.pid)); setTimeout(() => {}, ${seconds * 1000})`];
const queue = (...cmd: string[]): string[] => ['scripts/slot.mjs', NAME, '1', '--max', '40', ...cmd];
const run = (args: string[], detached = false): ChildProcess => {
  const p = spawn(process.execPath, args, { cwd: ROOT, env: env(), stdio: 'ignore', detached });
  started.push(p);
  return p;
};
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (what: string, done: () => boolean, seconds = 15): Promise<void> => {
  const end = Date.now() + seconds * 1000;
  while (!done()) {
    if (Date.now() > end) throw new Error(`never: ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
};
const pidOf = async (id: string): Promise<number> => {
  await until(`${id} starts`, () => existsSync(join(dir, id)) && readFileSync(join(dir, id), 'utf8') !== '');
  return Number(readFileSync(join(dir, id), 'utf8'));
};
const gone = (p: ChildProcess): Promise<unknown> => new Promise((r) => (p.exitCode !== null || p.signalCode ? r(0) : p.once('exit', r)));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'slot-test-'));
  started = [];
});
afterEach(async () => {
  // SIGTERM: the queue takes its own job along.
  for (const p of started) p.kill();
  await Promise.all(started.map(gone));
  rmSync(dir, { recursive: true, force: true });
});

describe('job queue', () => {
  it('ends a job whose queue entry was killed before it starts the next one', async () => {
    const first = run(queue('--', ...job('a', 60)));
    const a = await pidOf('a');
    await until('the lock names the job', () => existsSync(join(lock(), 'job')), 5);
    first.kill('SIGKILL');
    await gone(first);
    expect(alive(a)).toBe(true);
    run(queue('--', ...job('b', 60)));
    const b = await pidOf('b');
    expect(alive(a)).toBe(false);
    expect(alive(b)).toBe(true);
  }, 40_000);

  it('leaves a stranger alone that got the pid of a job long gone', async () => {
    const stranger = run(['-e', 'setTimeout(() => {}, 60000)'], true);
    const dead = run(['-e', '']);
    await gone(dead);
    mkdirSync(lock(), { recursive: true });
    writeFileSync(join(lock(), 'pid'), String(dead.pid));
    writeFileSync(join(lock(), 'job'), `${stranger.pid}\nThu Jan  1 00:00:00 2026`);
    run(queue('--', ...job('b', 60)));
    await pidOf('b');
    expect(alive(stranger.pid!)).toBe(true);
  }, 40_000);

  it('clears a lock that nobody signed, but not at once', async () => {
    mkdirSync(lock(), { recursive: true });
    run(queue('--', ...job('b', 60)));
    await new Promise((r) => setTimeout(r, 1500));
    expect(existsSync(join(dir, 'b'))).toBe(false);
    const old = new Date(Date.now() - 60_000);
    utimesSync(lock(), old, old);
    await pidOf('b');
  }, 40_000);

  it('goes with its caller when it is tied to it', async () => {
    const args = JSON.stringify(queue('--tied', '--', ...job('a', 60)));
    const caller = run(['-e', `require('child_process').spawnSync(process.execPath, ${args})`]);
    const a = await pidOf('a');
    caller.kill('SIGKILL');
    // Long before the time limit would do it.
    await until('the job ends', () => !alive(a), 8);
    await until('the lock is free', () => !existsSync(lock()), 4);
  }, 40_000);
});
