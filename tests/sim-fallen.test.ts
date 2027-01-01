import { describe, expect, it } from 'vitest';
import type { RunKind } from '@/game/api';
import { FIXED_DT } from '@/game/core/constants';
import { Ev } from '@/game/core/events';
import { BuffId, ClassId, FallenState, LootKind } from '@/game/core/ids';
import { RunRules } from '@/game/run-rules';
import { damageHero } from '@/game/sim/combat';
import { createWorld } from '@/game/sim/create';
import { createDirector } from '@/game/sim/director';
import { layFallen, stepFallen, type Fallen } from '@/game/sim/fallen';
import { placeHero, respawnHero } from '@/game/sim/hero';
import { isOpen } from '@/game/sim/nav';
import { stepWorld } from '@/game/sim/step';
import { FALLEN, HERO } from '@/game/sim/tuning';
import type { World } from '@/game/sim/world';
import { buildArena } from '@/game/systems/levels/arena';
import { createProfile } from '@/game/systems/profile';
import { parseSave } from '@/game/systems/save';
import { createStats } from '@/game/systems/stats';
import { Toast } from '@/game/ui/toasts';
import { arena, input, only, run, seconds } from './sim-arena';

/** The hero's own dead: what lies where he fell, and what he gets from it. */

const LIFE = 1000;
const world = (o: Parameters<typeof arena>[0] = {}): World => arena({ ...o, stats: { maxHp: LIFE, ...o.stats } });
const kill = (w: World): void => {
  w.hero.iframes = 0;
  damageHero(w, LIFE * 99, 0, 0, 1);
};
/** He falls at (x, z) and rises at the place where he began. */
function fallAndRise(w: World, x: number, z: number): void {
  placeHero(w, x, z, 1);
  kill(w);
  run(w, input(), seconds(HERO.respawnTime) + 2);
  expect(respawnHero(w)).toBe(true);
}
const old = (more: Partial<Fallen> = {}): Fallen => ({ x: 6, z: 2, yaw: 0.5, classId: ClassId.Rimebinder, wave: 7, ash: 7, ...more });
const walkTo = (w: World, x: number, z: number): ReturnType<typeof run> => {
  placeHero(w, x, z, 0);
  return run(w, input(), 2);
};

describe('the body', () => {
  it('lies where he fell, but not before he has left the place himself', () => {
    const w = world({ classId: ClassId.Rimebinder });
    expect(w.fallen.state).toBe(FallenState.None);
    placeHero(w, 6, 2, 1);
    kill(w);
    expect(w.fallen).toMatchObject({ state: FallenState.Falling, x: 6, z: 2, classId: ClassId.Rimebinder, wave: 0, ash: 0 });
    run(w, input(), seconds(HERO.respawnTime) + 2);
    expect(w.fallen.state).toBe(FallenState.Falling);
    respawnHero(w);
    expect(w.fallen.state).toBe(FallenState.Lies);
  });

  it('is only ever one: the second fall moves it', () => {
    const w = world();
    fallAndRise(w, 6, 2);
    fallAndRise(w, -5, -4);
    expect(w.fallen).toMatchObject({ state: FallenState.Lies, x: -5, z: -4 });
  });

  it('never lies where nobody can walk', () => {
    const w = world({ walls: [[4, 0, 8, 4]] });
    layFallen(w, old());
    expect(isOpen(w.nav, w.fallen.x, w.fallen.z, HERO.radius)).toBe(true);
    expect(Math.hypot(w.fallen.x - 6, w.fallen.z - 2)).toBeLessThan(4);
  });
});

describe('going back to it', () => {
  it('lends him strength once', () => {
    const w = world({ stats: { barrierPower: 1.5 } });
    fallAndRise(w, 6, 2);
    const log = walkTo(w, 6, 2 + FALLEN.reach - 0.1);
    expect(only(log, Ev.Fallen)).toHaveLength(1);
    expect(w.hero.barrier).toBeCloseTo(LIFE * FALLEN.barrier * 1.5, 0);
    expect(w.hero.buffs[BuffId.Shrine]).toBeGreaterThan(FALLEN.blessing - 0.1);
    expect(w.fallen.state).toBe(FallenState.None);
    expect(only(walkTo(w, 6, 2), Ev.Fallen)).toHaveLength(0);
  });

  it('does nothing from farther away, for a dead man, or in the middle of a leap', () => {
    const w = world();
    fallAndRise(w, 6, 2);
    expect(only(walkTo(w, 6, 2 + FALLEN.reach + 0.1), Ev.Fallen)).toHaveLength(0);
    placeHero(w, 6, 2, 0);
    w.hero.y = 1;
    stepFallen(w);
    expect(w.fallen.state).toBe(FallenState.Lies);
    w.hero.y = 0;
    w.hero.dead = 1;
    stepFallen(w);
    expect(w.fallen.state).toBe(FallenState.Lies);
    w.hero.dead = 0;
    stepFallen(w);
    expect(w.fallen.state).toBe(FallenState.None);
  });

  it('never shortens a blessing or a barrier that he has', () => {
    const w = world();
    fallAndRise(w, 6, 2);
    w.hero.buffs[BuffId.Shrine] = 25;
    w.hero.barrier = LIFE * 0.9;
    w.hero.barrierT = 20;
    walkTo(w, 6, 2);
    expect(w.hero.buffs[BuffId.Shrine]).toBeGreaterThan(24);
    expect(w.hero.barrier).toBeGreaterThan(LIFE * 0.89);
  });

  it('pays the ash of an earlier run and gives no strength, so that times stay comparable', () => {
    const w = world();
    layFallen(w, old());
    const log = walkTo(w, 6, 2);
    expect(only(log, Ev.Fallen)[0]).toMatchObject({ a: ClassId.Rimebinder, b: 7, v: 7 });
    expect(only(log, Ev.LootPickup)[0]).toMatchObject({ v: 7, w: LootKind.Material });
    expect([w.hero.barrier, w.hero.buffs[BuffId.Shrine]]).toEqual([0, 0]);
  });
});

describe('between runs', () => {
  const start = (kind: RunKind, p = createProfile()): { w: World; rules: RunRules; p: typeof p } => {
    const level = buildArena('crypt', { boss: kind === 'bossrush' });
    const w = createWorld(level, createStats(), 1);
    w.director = createDirector(level, kind);
    return { w, p, rules: new RunRules(w, p, { kind, tier: 0 }) };
  };
  const fall = (r: ReturnType<typeof start>, wave: number): void => {
    r.w.director.wave = wave;
    kill(r.w);
    r.rules.settle();
    r.w.events.clear();
  };

  it.each(['waves', 'bossrush'] as const)('%s: waits with one ash per wave, is announced, pays once and is gone', (kind) => {
    const first = start(kind);
    placeHero(first.w, 3, 2, 0);
    fall(first, 6);
    expect(first.p.fallen[kind]).toMatchObject({ x: 3, z: 2, wave: 6, ash: 6 });
    first.w.director.over = 1;
    expect(first.rules.ending(99, false)!.waits).toBe(6);

    const p = parseSave(JSON.stringify(first.p))!;
    expect(p.fallen).toEqual(first.p.fallen);
    const next = start(kind, p);
    expect(next.w.fallen).toMatchObject({ state: FallenState.Lies, wave: 6, ash: 6 });
    expect(only([...next.w.events.items.slice(0, next.w.events.count)].map((e) => ({ ...e, step: 0 })), Ev.Toast, Toast.FallenWaits)).toHaveLength(1);
    const ash = p.ash;
    placeHero(next.w, next.w.fallen.x, next.w.fallen.z, 0);
    next.w.events.clear();
    stepWorld(next.w, input(), FIXED_DT);
    next.rules.settle();
    expect(p.ash).toBe(ash + 6);
    expect(p.fallen[kind]).toBeUndefined();
    expect(start(kind, p).w.fallen.state).toBe(FallenState.None);
  });

  it('holds no more than its share, and what an older one held when nobody fetched it', () => {
    const p = createProfile();
    fall(start('waves', p), 99);
    expect(p.fallen.waves!.ash).toBe(FALLEN.ash);
    fall(start('waves', p), 1);
    expect(p.fallen.waves).toMatchObject({ wave: 1, ash: FALLEN.ash });
    expect(p.fallen.bossrush).toBeUndefined();
  });

  it('takes nothing from him and leaves nothing in the save where he rises again', () => {
    const r = start('dungeon');
    Object.assign(r.p, { ash: 40, gold: 900 });
    fall(r, 0);
    expect([r.p.ash, r.p.gold, r.p.fallen]).toEqual([40, 900, {}]);
  });

  it('reads a save without it and repairs nonsense', () => {
    const read = (fallen: unknown): unknown => parseSave(JSON.stringify({ ...createProfile(), fallen }))!.fallen;
    expect(read(undefined)).toEqual({});
    expect(read([1, 2])).toEqual({});
    expect(read({ waves: { x: 'a', z: 1 }, nowhere: old() })).toEqual({});
    expect(read({ waves: { x: 1e9, z: -1e9, yaw: 99, classId: 7, wave: -4, ash: 1e9 } })).toEqual({ waves: { x: 1000, z: -1000, yaw: Math.PI, classId: 1, wave: 1, ash: FALLEN.ash } });
  });
});
