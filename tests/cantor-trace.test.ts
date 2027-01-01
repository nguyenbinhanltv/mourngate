import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { FIXED_DT } from '@/game/core/constants';
import { Ev } from '@/game/core/events';
import { Affix, DamageType, EnemyState, EnemyType, Status } from '@/game/core/ids';
import { applyStatus, damageEnemy } from '@/game/sim/combat';
import { BOSS_RUSH, ENEMIES } from '@/game/sim/tuning';
import { createInput, type World } from '@/game/sim/world';
import { run, seconds } from './sim-arena';
import { clearAdds, dodge, fight, hall, holdLife, slay } from './sim-hall';

/**
 * Osmund, step by step, as he was before a second great enemy moved into his code. Whoever changes him on purpose writes
 * the file anew: TRACE=record pnpm exec vitest run tests/cantor-trace.test.ts
 *
 * Written anew when bodies began to keep farther apart and drops to land only where the hero fits. Alone he did the same
 * to the last digit; with his escort round him he stands elsewhere, and strikes as often (docs/rounds/queue.md, round 9).
 * And when casters began to strike only from inside the picture (round 19): the same again, alone to the last digit, and other
 * places with the votaries of his last phase.
 */
const FILE = fileURLToPath(new URL('./fixtures/cantor-trace.json', import.meta.url));
const RECORD = process.env.TRACE === 'record';
/** When this was recorded the Trial was his alone, with these affixes from round to round. */
Object.assign(BOSS_RUSH, { order: [0, 0, Affix.Stormcaller, Affix.Frozen, Affix.Plagued].map((affix) => ({ type: EnemyType.Boss, affix })) });
/** Steps between two rows. */
const EVERY = 30;
/**
 * Seconds, x, z, yaw, state, attack, life, active hazards, and a hash of all that happened since the row before: every
 * event, and step by step his pose, his stagger bar and where each hazard lies.
 */
type Row = number[];

vi.setConfig({ testTimeout: 30_000 });

/** FNV-1a over the bytes of doubles. */
class Hash {
  private readonly bytes = new DataView(new ArrayBuffer(8));
  value = 0x811c9dc5;
  add(...numbers: readonly number[]): void {
    for (const n of numbers) {
      this.bytes.setFloat64(0, n);
      for (let k = 0; k < 8; k++) this.value = Math.imul(this.value ^ this.bytes.getUint8(k), 0x01000193) >>> 0;
    }
  }
}
/** The pools hold 32-bit floats: nine digits name each of them exactly. */
const exact = (v: number): number => Number(v.toPrecision(9));

/** Lets the careful player live through `steps` steps, `each` before every one of them. */
function trace(w: World, steps: number, each: (step: number) => void): Row[] {
  const { enemies: e, hazards: h } = w;
  const rows: Row[] = [];
  const inp = createInput();
  let hash = new Hash();
  for (let step = 1; step <= steps; step++) {
    each(step);
    dodge(w, inp);
    // Notices are words, not the fight, and that a blow went through an evade is about the hero.
    for (const v of run(w, inp, 1)) if (v.type !== Ev.Toast && v.type !== Ev.Answer) hash.add(v.type, v.a, v.b, v.x, v.z, v.dx, v.dz, v.v, v.w, v.flags);
    const b = w.boss;
    if (b >= 0) hash.add(e.y[b]!, e.anim[b]!, e.animT[b]!, e.stagger[b]!, e.stun[b]!, e.vx[b]!, e.vz[b]!);
    for (let k = 0; k < h.cap; k++) if (h.active[k]) hash.add(k, h.x[k]!, h.z[k]!, h.yaw[k]!, h.r[k]!, h.r2[k]!, h.t[k]!, h.damage[k]!);
    if (step % EVERY !== 0) continue;
    const body = b < 0 ? [] : [exact(e.x[b]!), exact(e.z[b]!), exact(e.yaw[b]!), e.state[b]!, e.attack[b]!, exact(e.hp[b]!)];
    rows.push([exact(step * FIXED_DT), ...body, h.active.reduce((n, v) => n + v, 0), hash.value]);
    hash = new Hash();
  }
  return rows;
}

function phaseOf(phase: number, seed: number, affix = 0): Row[] {
  const w = fight(phase, seed);
  w.debug.god = false;
  w.hero.hp = w.stats.maxHp;
  w.enemies.affix[w.boss] = affix;
  return trace(w, seconds(60), () => holdLife(w, phase));
}

/**
 * From the silence before him into the next round: his life runs out evenly, blows that stun fill his bar, and
 * his escort falls so that he calls the next one. Every attack he has must occur, or the trace would not cover it.
 */
function wholeFight(seed: number): Row[] {
  const w = hall(seed);
  w.debug.god = true;
  const seen = new Set<number>();
  const rows = trace(w, seconds(165), (step) => {
    const b = w.boss;
    if (b < 0) return;
    if (w.enemies.state[b] === EnemyState.Windup) seen.add(w.enemies.attack[b]!);
    if (step % 60 !== 0) return;
    clearAdds(w);
    damageEnemy(w, b, w.enemies.maxHp[b]! / 120, DamageType.Fire, 0, 0, 0, 0);
    if (step % 600 === 0) applyStatus(w, b, Status.Stun, 1, 0);
  });
  expect(seen.size).toBe(ENEMIES[EnemyType.Boss]!.attacks.length);
  expect(w.director.wave).toBe(2);
  return rows;
}

/** Every round of the Trial for as long as it takes to see what the round gave him: his affix and his life. */
function rounds(seed: number): Row[] {
  const w = hall(seed);
  w.debug.god = true;
  const rows = trace(w, seconds(160), () => {
    if (w.boss >= 0 && w.director.encounterT > 20) slay(w, w.boss);
  });
  expect(w.director.victory).toBe(1);
  return rows;
}

const RUNS: readonly (readonly [string, () => Row[]])[] = [
  ...[0, 1, 2].flatMap((phase) => [1, 2, 3].map((seed) => [`phase ${phase}, seed ${seed}`, () => phaseOf(phase, seed)] as const)),
  ['phase 1, seed 1, with affixes', () => phaseOf(1, 1, Affix.Frozen | Affix.Plagued | Affix.Stormcaller)],
  ['the whole fight', () => wholeFight(4)],
  ['all rounds of the Trial', () => rounds(5)],
];

// The hashes hold the last bit of every number, and Math.pow, atan2 and others differ there from system to system.
describe.skipIf(process.platform !== 'darwin' || process.arch !== 'arm64')('Osmund does what he always did', () => {
  const recorded = RECORD ? {} : (JSON.parse(readFileSync(FILE, 'utf8')) as Record<string, Row[]>);

  it.each(RUNS)('%s', (name, play) => {
    const rows = play();
    if (RECORD) recorded[name] = rows;
    const then = recorded[name]!;
    // The first row that differs says more than a thousand that follow from it.
    const k = rows.findIndex((row, i) => row.join() !== then[i]?.join());
    expect(rows[k]).toEqual(then[k]);
    expect(rows).toHaveLength(then.length);
  });

  afterAll(() => {
    if (!RECORD) return;
    const runs = Object.entries(recorded).map(([name, rows]) => `${JSON.stringify(name)}: [\n${rows.map((r) => JSON.stringify(r)).join(',\n')}\n]`);
    writeFileSync(FILE, `{\n${runs.join(',\n')}\n}\n`);
  });
});
