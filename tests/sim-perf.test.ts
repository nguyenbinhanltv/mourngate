import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PerfReport } from './sim-perf-run';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

describe('the sim under full load', () => {
  let report: PerfReport;
  beforeAll(() => {
    const run = spawnSync(process.execPath, ['--expose-gc', '--import', 'tsx', 'tests/sim-perf-run.ts'], { cwd: ROOT, encoding: 'utf8', timeout: 60_000 });
    expect(run.stderr).toBe('');
    report = JSON.parse(run.stdout) as PerfReport;
  }, 60_000);

  it('carries 40 enemies, 20 missiles and 20 areas, and they fight and die under every rule of the bells', () => {
    expect(report.load.enemies).toBeGreaterThan(39);
    expect(report.load.projectiles).toBeGreaterThanOrEqual(19);
    expect(report.load.hazards).toBeGreaterThanOrEqual(19);
    expect(report.kills).toBeGreaterThan(100);
    for (const damage of report.tolled) expect(damage).toBeGreaterThan(0);
    expect(report.wakings).toBeGreaterThan(5);
    expect(report.dropped).toBe(0);
  });

  it('needs less than 0.6 ms per step', () => {
    const mean = report.windows.reduce((a, b) => a + b, 0) / report.windows.length;
    expect(mean).toBeLessThan(0.6);
    // No slow stretch either: the frame has 16.6 ms for everything, and the views need most of it.
    expect(Math.max(...report.windows)).toBeLessThan(1.5);
  });

  it('keeps each contract of the ringers on the way, and asks for it in less than 0.02 ms', () => {
    for (const kept of report.kept) expect(kept).toBeGreaterThan(0);
    for (const ms of report.contractMs) expect(ms).toBeLessThan(0.02);
  });

  it('does the same on a floor full of wax, and asks for it in less than 0.05 ms', () => {
    const { windows, heapBefore, heapAfter, ms, clots } = report.wax;
    expect(ms).toBeLessThan(0.05);
    expect(windows.reduce((a, b) => a + b, 0) / windows.length).toBeLessThan(0.6);
    expect(clots).toBeGreaterThan(0);
    expect(heapAfter - heapBefore).toBeLessThan(1_000_000);
  });

  it('keeps nothing: the heap does not grow over 20000 steps', () => {
    // The ground fills up with items and the engine compiles a little more: about half a megabyte. 50 bytes a step would show.
    expect(report.heapAfter - report.heapBefore).toBeLessThan(1_000_000);
  });
});
