import { describe, expect, it } from 'vitest';
import { Ev } from '@/game/core/events';
import { DamageType, ENEMY_TYPE_COUNT, EnemyState, EnemyType, Life, Slot, WaxBeat, WaxState } from '@/game/core/ids';
import { killerOf } from '@/game/run-detail';
import { setBlow, strikeCircle } from '@/game/sim/combat';
import { LOCO } from '@/game/sim/enemies';
import { AI, COMBAT, ENEMIES, WAX } from '@/game/sim/tuning';
import type { World } from '@/game/sim/world';
import { arena, dummy, input, only, run, seconds, type ArenaOptions } from './sim-arena';
import { fight, slay } from './sim-hall';

const ROOM: ArenaOptions['wax'] = [[-20, -20, 20, 20]];
const waxed = (o: ArenaOptions = {}): World => arena({ wax: ROOM, ...o });
const still = (): ReturnType<typeof input> => input({ aimX: 0, aimZ: 5 });
const { Soft, Set, Off } = WaxState;
/** Taperlings fall at these points, all in one blow each. */
function fell(w: World, at: readonly (readonly [number, number])[], dtype: number = DamageType.Physical): void {
  for (const [x, z] of at) {
    dummy(w, x, z, { type: EnemyType.Taperling, hp: 1 });
    strikeCircle(w, x, z, 0.1, setBlow(Slot.Basic, 1, dtype, 0, 0));
  }
}
const strikeFrost = (w: World): number => (strikeCircle(w, 0, 8, 1, setBlow(Slot.Basic, 1, DamageType.Frost, 0, 0)), 1);
const alive = (w: World, type: number): number[] => Array.from(w.enemies.life.keys()).filter((i) => w.enemies.life[i] === Life.Alive && w.enemies.type[i] === type);
const lying = (w: World): number => Array.from(w.enemies.life.keys()).filter((i) => w.enemies.life[i] === Life.Dying && w.enemies.deathT[i]! < COMBAT.corpseTime).length;
const lumps = (w: World, state: number): number => w.wax.state.reduce((n, s, k) => n + +(s === state && w.wax.lump[k] === 1), 0);
const THREE = [[0, 8], [1, 8], [0.5, 9]] as const;
const burnt = seconds(WAX.lump.seconds) + 2;

it('has a row in every table of enemies', () => {
  expect(AI.fallSeconds).toHaveLength(ENEMY_TYPE_COUNT);
  for (const type of [EnemyType.Taperling, EnemyType.Clot]) expect([!!ENEMIES[type], !!LOCO[type]]).toEqual([true, true]);
});

describe('a Taperling', () => {
  it('runs up and scalds, in a warning one can answer', () => {
    const w = waxed({ ai: true });
    const i = dummy(w, 0, 6, { type: EnemyType.Taperling });
    const log = run(w, still(), seconds(3));
    const [warned] = only(log, Ev.EnemyAttack, i);
    const [hit] = only(log, Ev.HeroHit);
    expect(warned && hit && hit.step - warned.step).toBeGreaterThanOrEqual(seconds(0.4));
    expect(hit!.v).toBeCloseTo(10, 0);
  });
  it('leaves a burning lump where it fell, and a set one when frost felled it', () => {
    const w = waxed();
    fell(w, [[0, 8]]);
    fell(w, [[6, 8]], DamageType.Frost);
    expect([lumps(w, Soft), lumps(w, Set)]).toEqual([1, 1]);
    expect([w.wax.x[0], w.wax.z[0], w.wax.t[0]]).toEqual([0, 8, Math.fround(WAX.lump.seconds)]);
    run(w, still(), seconds(1));
    const e = w.enemies;
    expect(Array.from(e.life.keys()).filter((i) => e.life[i] === Life.Dying).map((i) => [+e.x[i]!.toFixed(2), +e.z[i]!.toFixed(2)])).toEqual([[0, 8], [6, 8]]);
  });
  it('is not put out by the blow that fells it, though its swing strikes again', () => {
    const w = waxed();
    fell(w, [[0, 8]]);
    for (let n = 0; n < 2; n++) strikeCircle(w, 0, 8, 1, setBlow(Slot.Basic, 1, DamageType.Physical, 0, 0));
    expect(lumps(w, Soft)).toBe(1);
    run(w, still(), seconds(WAX.lump.deaf) + 1);
    strikeCircle(w, 0, 8, 1, setBlow(Slot.Basic, 1, DamageType.Physical, 0, 0));
    expect(w.wax.used).toBe(0);
  });
  it('lies as long as its wick can burn, however often the hero turns its wax', () => {
    const w = waxed();
    fell(w, [[0, 8]], DamageType.Frost);
    let burning = 0;
    for (let s = 0; s < seconds(40); s++) {
      // Frost again each time the wick is about to go out.
      if (lumps(w, Soft) && w.wax.t[0]! < 0.1) burning += strikeFrost(w);
      run(w, still(), 1);
      if (w.wax.used) expect(lying(w)).toBe(1);
    }
    expect(burning).toBeGreaterThan(3);
  });
  it('leaves nothing but a body where the level has no wax', () => {
    const w = arena();
    fell(w, THREE);
    const log = run(w, still(), burnt);
    expect([only(log, Ev.Wax).length, lying(w), alive(w, EnemyType.Clot).length]).toEqual([0, 3, 0]);
  });
});

describe('a Clot', () => {
  it('rises from three that burn down side by side, as strong as they are many', () => {
    for (const at of [THREE, [...THREE, [1.4, 9], [-0.5, 9]] as const]) {
      const w = waxed();
      fell(w, at);
      const log = run(w, still(), burnt);
      const [merge] = only(log, Ev.Wax, WaxBeat.Merge);
      const [i] = alive(w, EnemyType.Clot);
      expect(merge!.w).toBe(at.length);
      expect([w.enemies.maxHp[i!], w.enemies.group[i!], w.enemies.state[i!]]).toEqual([ENEMIES[EnemyType.Clot]!.hp * at.length, -1, EnemyState.Spawn]);
      expect([w.enemies.x[i!], w.enemies.z[i!]]).toEqual([expect.closeTo(merge!.x, 4), expect.closeTo(merge!.z, 4)]);
      // Their bodies went into it.
      expect([w.wax.used, lying(w)]).toEqual([0, 0]);
      w.debug.freezeAi = false;
      w.debug.god = true;
      run(w, still(), seconds(WAX.lump.rise) + 2);
      expect(w.enemies.state[i!]).not.toBe(EnemyState.Spawn);
    }
  });
  it('needs three, near each other, and all of them lit', () => {
    const none = (make: (w: World) => void): void => {
      const w = waxed();
      make(w);
      const log = run(w, still(), burnt);
      expect([only(log, Ev.Wax, WaxBeat.Merge).length, alive(w, EnemyType.Clot).length]).toEqual([0, 0]);
      // A wick that burnt down alone leaves its body where it lies.
      expect(lying(w)).toBeGreaterThan(0);
    };
    none((w) => fell(w, THREE.slice(1)));
    none((w) => fell(w, [[0, 8], [4, 8], [-4, 8]]));
    none((w) => (fell(w, THREE.slice(1)), fell(w, THREE.slice(0, 1), DamageType.Frost)));
  });
  it('takes six at most, and the others burn on', () => {
    const w = waxed();
    fell(w, Array.from({ length: 8 }, (_, n) => [(n % 4) * 0.5, 8 + Math.floor(n / 4) * 0.5] as const));
    const log = run(w, still(), burnt);
    expect(only(log, Ev.Wax, WaxBeat.Merge).map((e) => e.w)).toEqual([WAX.lump.most]);
  });
  it('never joins three others that live', () => {
    const w = waxed();
    for (let n = 0; n < WAX.lump.clots; n++) dummy(w, -10 + n * 3, -10, { type: EnemyType.Clot });
    fell(w, THREE);
    const log = run(w, still(), burnt);
    expect([only(log, Ev.Wax, WaxBeat.Merge).length, only(log, Ev.Wax, WaxBeat.Out).length]).toEqual([0, 3]);
  });
  it('does not rise inside a wall', () => {
    const w = waxed({ walls: [[-1, 8, 2, 9]] });
    fell(w, [[-1.3, 8.4], [0.5, 7.5], [0.5, 9.5]]);
    for (let k = 0; k < 3; k++) w.wax.t[k] = 0.5;
    const log = run(w, still(), seconds(0.5) + 2);
    expect(only(log, Ev.Wax, WaxBeat.Merge)).toHaveLength(0);
  });
  it('pours a pool with its blow and another with its death, and no lump', () => {
    const w = waxed({ ai: true });
    w.debug.god = true;
    const i = dummy(w, 0, 3, { type: EnemyType.Clot });
    let log = run(w, still(), seconds(5));
    const [slump] = only(log, Ev.EnemyImpact, i);
    expect(only(log, Ev.Wax, Soft)[0]).toMatchObject({ b: 0, v: Math.fround(WAX.slump.r), step: slump!.step });
    w.enemies.hp[i] = 1;
    w.events.clear();
    strikeCircle(w, w.enemies.x[i]!, w.enemies.z[i]!, 0.1, setBlow(Slot.Basic, 1, DamageType.Physical, 0, 0));
    log = run(w, still(), 1);
    expect(only(log, Ev.Wax, Soft).map((e) => [e.b, e.v])).toEqual([[0, Math.fround(WAX.clotDeath.r)]]);
    run(w, still(), seconds(20));
    expect([alive(w, EnemyType.Clot).length, lumps(w, Off) + lumps(w, Soft) + lumps(w, Set)]).toEqual([0, 0]);
  });
  it('does not rise twice from a body of the Thin Veil', () => {
    const w = waxed();
    fell(w, THREE);
    for (let i = 0; i < w.enemies.cap; i++) if (w.enemies.life[i] === Life.Dying) w.enemies.ai3[i] = 1;
    // The veil is slower than the wick here, or there would be nothing to test.
    w.wax.t.fill(0.1);
    run(w, still(), seconds(5));
    expect([alive(w, EnemyType.Clot).length, alive(w, EnemyType.Husk).length]).toEqual([1, 0]);
  });
});

it('is named to whoever it slays', () => {
  const w = waxed({ ai: true });
  dummy(w, 0, 3, { type: EnemyType.Taperling });
  w.hero.hp = 1;
  const log = run(w, still(), seconds(5));
  expect(only(log, Ev.HeroDeath)).toHaveLength(1);
  expect(killerOf(w.run.killer)).toMatchObject({ name: 'Taperling' });
});

it('a great enemy takes the candles of his escort with him: nobody rises from them when the fight is won', () => {
  const w = fight(0);
  w.wax.on = true;
  const { x, z } = { x: w.enemies.x[w.boss]!, z: w.enemies.z[w.boss]! + 6 };
  for (const [dx, dz] of [[0, 0], [1, 0], [0.5, 1]] as const) dummy(w, x + dx, z + dz, { type: EnemyType.Taperling });
  slay(w, w.boss);
  const log = run(w, still(), seconds(WAX.lump.seconds + 1));
  expect([alive(w, EnemyType.Taperling).length, w.wax.used, only(log, Ev.Wax).filter((e) => e.a === WaxBeat.Merge).length]).toEqual([0, 0, 0]);
});
