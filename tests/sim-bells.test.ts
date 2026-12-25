import { describe, expect, it, vi } from 'vitest';
import type { BellDef } from '@/contracts/level';
import { FIXED_DT } from '@/game/core/constants';
import { Ev } from '@/game/core/events';
import { BellEnd, BellRule, BellState, BuffId, ClassId, DamageType, EnemyType, HeroState, Life, Slot, Tier } from '@/game/core/ids';
import { BELL_GROUP, createBells, crossesOver, deadWorth, ringBell, worthApart } from '@/game/sim/bells';
import { createBot } from '@/game/sim/bot';
import { damageEnemy, damageHero, setBlow, strikeEnemy } from '@/game/sim/combat';
import { createDirector, Encounter } from '@/game/sim/director';
import { bodyHp } from '@/game/sim/enemies';
import { placeHero, respawnHero } from '@/game/sim/hero';
import { powerSource, Source } from '@/game/sim/ledger';
import { dropItem } from '@/game/sim/loot';
import { BELL, DIRECTOR, HERO } from '@/game/sim/tuning';
import type { World } from '@/game/sim/world';
import { Rng } from '@/game/core/rng';
import { generateItem } from '@/game/systems/item-gen';
import { EquipSlot } from '@/game/systems/items';
import { LegendaryPower } from '@/game/systems/items-powers';
import { benchRule } from './bells-report';
import { arena, bit, dummy, input, only, press, run, seconds, type ArenaOptions, type Logged } from './sim-arena';
import { Play } from './sim-play';

// Hundreds of short fights are simulated here: seconds each time, but several times that on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const { Dead, Vow, Step, Far } = BellRule;
const { Unrung, Called, Held, Spent } = BellState;
const U = bodyHp(EnemyType.Husk, Tier.Normal);

/** Twelve places in a ring, as the generator lays them. */
const bellAt = (x: number, z: number, rule: number): BellDef => {
  const places: number[] = [];
  for (let k = 0; k < 12; k++) places.push(x + Math.sin((k * Math.PI) / 6) * (k % 2 ? 5 : 4), z + Math.cos((k * Math.PI) / 6) * (k % 2 ? 5 : 4));
  return { x, z, rotY: 0, rule, places };
};
/** The hero stands beside a bell in the middle of the arena. */
const beside = (rule: number, o: ArenaOptions = {}): World => {
  const w = arena({ bells: [bellAt(0, 0, rule), bellAt(-12, 0, (rule + 1) % 4)], ...o });
  placeHero(w, 0, 1.6, Math.PI);
  return w;
};
const pack = (w: World): number[] => [...w.enemies.life.keys()].filter((i) => w.enemies.life[i] === Life.Alive && w.enemies.group[i] === BELL_GROUP);
const slay = (w: World, i: number, source: number = Source.Burn): number => damageEnemy(w, i, 1e9, DamageType.Fire, 0, 0, 1, 0, source);
/** A rule that holds, without the pack: bodies a test puts up itself are all there is. */
const holding = (rule: number, o: ArenaOptions = {}): World => {
  const w = beside(rule, o);
  ringBell(w, 0);
  run(w, input(), 1);
  Object.assign(w.bells, { rank: BELL.ranks.length, marks: 0, opened: 0, paid: 1 });
  run(w, input(), seconds(BELL.delay));
  expect(w.bells.rule).toBe(rule);
  return w;
};
/** HazardFire of tolls, by Source. */
const tolls = (log: Logged[], source?: number): Logged[] => only(log, Ev.HazardFire).filter((e) => (source === undefined ? e.flags >= Source.Bell && e.flags <= Source.Bell + Far : e.flags === source));

describe('ringing a standing bell', () => {
  it('answers the interact key within reach, and only after a station and an item, and a moment later than that', () => {
    const w = beside(Dead, { stations: [{ kind: 'chest', x: 1.5, z: 2.6 }] });
    const strike = (): Logged[] => run(w, input({ interact: true }), 1);
    expect(only(strike(), Ev.BellRung)).toHaveLength(0);
    expect(w.hero.atStation).toBe(0);
    w.hero.atStation = -1;
    placeHero(w, -1.5, 0.8, 0);
    // It has not come down yet, some steps away as most do, and he already taps for it.
    const drop = dropItem(w, -1.5, 1.2, generateItem(new Rng(1), 5, 0, EquipSlot.Helm, 0, 0));
    expect(Math.hypot(w.loot.x[drop]! + 1.5, w.loot.z[drop]! - 0.8)).toBeGreaterThan(HERO.pickupRadius);
    expect(only(strike(), Ev.BellRung)).toHaveLength(0);
    run(w, input(), seconds(1));
    w.loot.x[drop] = -1.5;
    w.loot.z[drop] = 1.2;
    const taken = strike();
    expect([only(taken, Ev.LootPickup).length, only(taken, Ev.BellRung).length]).toEqual([1, 0]);
    // A hand that empties the ground key by key does not run on into the bell.
    const taps = [...strike(), ...Array.from({ length: 8 }, () => [...run(w, input(), seconds(0.2)), ...strike()]).flat()];
    expect(only(taps, Ev.BellRung)).toHaveLength(0);
    run(w, input(), seconds(BELL.afterLoot));
    expect(only(strike(), Ev.BellRung)).toMatchObject([{ a: 0, b: Dead, x: 0, z: 0, v: BELL.delay }]);
    expect(w.bells.state[0]).toBe(Called);

    // But one that goes on and on means the bell, and is not kept waiting for ever.
    const eager = beside(Dead);
    const near = dropItem(eager, 0, 1.6, generateItem(new Rng(1), 5, 0, EquipSlot.Helm, 0, 0));
    run(eager, input(), seconds(1));
    eager.loot.x[near] = 0.3;
    eager.loot.z[near] = 2;
    eager.loot.laid[near] = 1;
    let rang = -1;
    const picked: number[] = [];
    for (let step = 0; step < seconds(4) && rang < 0; step++) {
      const log = run(eager, input({ interact: step % 12 === 0 }), 1);
      if (only(log, Ev.LootPickup).length) picked.push(step);
      if (only(log, Ev.BellRung).length) rang = step;
    }
    expect(picked).toHaveLength(1);
    expect((rang - picked[0]!) * FIXED_DT).toBeGreaterThanOrEqual(BELL.tapping - 1e-6);
    expect((rang - picked[0]!) * FIXED_DT).toBeLessThan(BELL.tapping + 0.25);

    // Nor does one that comes a moment after his feet have found the thing.
    const afoot = beside(Dead);
    const found = dropItem(afoot, 0, 1.6, generateItem(new Rng(1), 5, 0, EquipSlot.Helm, 0, 0));
    afoot.loot.x[found] = 0;
    afoot.loot.z[found] = 1.6;
    for (let step = 0; step < 90 && afoot.loot.active[found]; step++) run(afoot, input(), 1);
    expect(afoot.loot.active[found]).toBe(0);
    const late = (): number => only(run(afoot, input({ interact: true }), seconds(BELL.afterLoot) + 1), Ev.BellRung).length;
    expect([late(), late()]).toEqual([0, 1]);

    const away = beside(Dead);
    placeHero(away, 0, HERO.stationReach + 0.1, 0);
    expect(only(run(away, input({ interact: true }), 1), Ev.BellRung)).toHaveLength(0);
  });

  it('answers a click: the hero walks up and rings; an enemy under the cursor comes first', () => {
    const w = beside(Dead);
    placeHero(w, 0, 9, 0);
    const log = run(w, press(Slot.Basic, { hoverBell: 0, aimX: 0, aimZ: 0 }), seconds(2));
    expect(only(log, Ev.BellRung)).toHaveLength(1);
    expect(Math.hypot(w.hero.x, w.hero.z)).toBeLessThanOrEqual(HERO.stationReach);
    expect([w.hero.targetBell, w.hero.lmb]).toEqual([-1, 0]);

    const busy = beside(Dead);
    placeHero(busy, 0, 9, 0);
    const i = dummy(busy, 0, 6);
    expect(only(run(busy, press(Slot.Basic, { hoverBell: 0, hoverEnemy: i, aimX: 0, aimZ: 6 }), seconds(2)), Ev.BellRung)).toHaveLength(0);
  });

  it('can be clicked from every side in the halls of 40 undervaults', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const { w } = new Play({ kind: 'dungeon', tier: seed % 6, seed, prepare: (l) => Object.assign(l, { spawns: [], gates: [], boss: null }) });
      for (const [bell, { x, z, places }] of w.level.bells!.entries()) {
        for (let k = 0; k < places.length; k += 2) {
          w.bells = createBells(w.level);
          placeHero(w, places[k]!, places[k + 1]!, 0);
          // Shorter than the pack needs, so that each click finds an empty hall.
          const log = run(w, press(Slot.Basic, { hoverBell: bell, aimX: x, aimZ: z }), seconds(BELL.delay - 0.1));
          expect(only(log, Ev.BellRung).map((e) => e.a), `seed ${seed}, bell ${bell}, place ${k / 2}`).toEqual([bell]);
        }
      }
    }
  });

  it('marks the first rank at once, begins the rule with its climb and ends it 20 s later', () => {
    const w = beside(Far, { stats: { maxHp: 1e9 } });
    const log = run(w, input({ interact: true }), seconds(BELL.delay + BELL.seconds) + 5);
    const [rung] = only(log, Ev.BellRung);
    const at = (e: Logged): number => (e.step - rung!.step) * FIXED_DT;
    const first = only(log, Ev.BellRise).slice(0, BELL.ranks[0].length);
    expect(first.every((e) => at(e) === 0 && e.v >= BELL.delay && e.a === 0)).toBe(true);
    expect(first.map((e) => e.b)).toEqual(BELL.ranks[0].map((m) => m.type));
    const buff = only(log, Ev.Buff, BuffId.BellFar);
    expect(buff.map((e) => [Math.round(at(e) * 10) / 10, e.b])).toEqual([[1.1, 1], [21.1, 0]]);
    expect(at(only(log, Ev.EnemySpawn)[0]!)).toBeCloseTo(BELL.delay, 5);
    expect(only(log, Ev.BellFade).map((e) => [Math.round(at(e) * 10) / 10, e.v])).toEqual([[18.1, 3], [19.1, 2], [20.1, 1]]);
    const [over] = only(log, Ev.BellOver);
    expect([at(over!), over!.b, over!.v]).toEqual([at(buff[1]!), Far, BellEnd.RanOut]);
    expect([w.bells.at, w.bells.rule, w.bells.left, w.bells.far, w.bells.state[0]]).toEqual([-1, -1, 0, -1, Spent]);
  });

  it.each([[0, 13], [2, 13], [3, 15], [5, 15]])('wakes on tier %i a pack of %i in two ranks, the second with a champion', (tier, size) => {
    const w = beside(Vow);
    w.tier.index = tier;
    const first = only(run(w, input({ interact: true }), seconds(BELL.delay + 1)), Ev.BellRise);
    expect(pack(w)).toHaveLength(first.length);
    // Eight seconds after the first climbed, even if none of them has fallen.
    const second = only(run(w, input(), seconds(BELL.secondAfter + BELL.delay)), Ev.BellRise);
    expect(first.length + second.length).toBe(size);
    expect(pack(w)).toHaveLength(size);
    expect([...first, ...second].filter((e) => e.w === Tier.Champion).map((e) => e.b)).toEqual([EnemyType.Oathbound]);
    expect(only(run(w, input(), seconds(8)), Ev.BellRise)).toHaveLength(0);
  });

  it('calls the second rank as soon as two or fewer of the first live', () => {
    const w = beside(Vow);
    run(w, input({ interact: true }), seconds(BELL.delay + 1));
    pack(w).slice(3).forEach((i) => slay(w, i));
    expect(only(run(w, input(), 3), Ev.BellRise)).toHaveLength(0);
    slay(w, pack(w)[0]!);
    expect(only(run(w, input(), 1), Ev.BellRise)).toHaveLength(BELL.ranks[1].length);
  });

  it('lets the rest of a rank wait while the world is full', () => {
    const w = beside(Vow);
    const others = Array.from({ length: DIRECTOR.maxAlive - 3 }, (_, k) => dummy(w, -15 + (k % 12) * 2.5, 12 + Math.floor(k / 12) * 1.5));
    run(w, input({ interact: true }), seconds(3));
    expect(pack(w)).toHaveLength(3);
    slay(w, others[0]!);
    run(w, input(), 2);
    expect(pack(w)).toHaveLength(4);
    // His mark is long gone when the rule ends: whoever still waits stays below.
    run(w, input(), seconds(BELL.delay + BELL.seconds));
    expect(w.bells.state[0]).toBe(Spent);
    others.slice(1, 9).forEach((i) => slay(w, i));
    expect(only(run(w, input(), seconds(2)), Ev.EnemySpawn)).toHaveLength(0);
    expect(pack(w)).toHaveLength(4);
  });

  it('is fair: 200 times nobody climbs out unmarked, off his place, under the feet of the hero or too early to be seen', () => {
    let bodies = 0;
    for (let seed = 1; seed <= 100; seed++) {
      const { w } = new Play({ kind: 'dungeon', classId: seed % 2, tier: seed % 6, seed, prepare: (l) => Object.assign(l, { spawns: [], gates: [], boss: null }) });
      w.stats.maxHp = w.hero.hp = 1e9;
      for (let round = 0; round < 2; round++) {
        const bell = round % w.level.bells!.length;
        const def = w.level.bells![bell]!;
        let a = seed;
        let steps = 0;
        /** Where the hero was at the end of each step, which is what the bell goes by. */
        const him: { x: number; z: number }[] = [];
        // He runs round the bell all the time, across the places of the pack.
        const circle = (): void => {
          him.push({ x: w.hero.x, z: w.hero.z });
          a += ((seed % 2 ? 1 : -1) * FIXED_DT * HERO.moveSpeed) / 3;
          const r = 2 + 2 * Math.abs(Math.sin(steps++ / 40));
          placeHero(w, def.x + Math.sin(a) * r, def.z + Math.cos(a) * r, 0);
        };
        circle();
        w.bells = createBells(w.level);
        ringBell(w, bell);
        const log = run(w, input(), seconds(3), circle);
        for (const i of pack(w)) damageEnemy(w, i, 1e12, 0, 0, 0, 1, 0);
        // The second rank comes at once when the first lies.
        log.push(...run(w, input(), seconds(2.5), circle).map((e) => ({ ...e, step: e.step + seconds(3) })));
        // Nothing of this ringing may strike in the next one, neither the raised nor a wound.
        run(w, input(), seconds(10), () => {
          for (let i = 0; i < w.enemies.cap; i++) if (w.enemies.life[i] === Life.Alive) damageEnemy(w, i, 1e12, 0, 0, 0, 1, 0);
        });
        const gap = (e: Logged): number => Math.hypot(e.x - him[e.step]!.x, e.z - him[e.step]!.z);
        const marks = only(log, Ev.BellRise);
        for (const m of marks) expect(gap(m), `seed ${seed}: marked under his feet`).toBeGreaterThanOrEqual(BELL.markFrom);
        for (const m of marks) expect(def.places.some((_, k) => k % 2 === 0 && Math.hypot(def.places[k]! - m.x, def.places[k + 1]! - m.z) < 0.01)).toBe(true);
        // A votary of the pack may raise one of them again: that one is no body of the bell.
        for (const e of only(log, Ev.EnemySpawn).filter(({ a: body }) => w.enemies.group[body] === BELL_GROUP)) {
          bodies++;
          const warned = marks.some((m) => Math.hypot(m.x - e.x, m.z - e.z) < 0.05 && (e.step - m.step) * FIXED_DT >= BELL.delay - 1e-6);
          expect(warned, `seed ${seed}: a body without a mark`).toBe(true);
          expect(gap(e), `seed ${seed}: up under his feet`).toBeGreaterThanOrEqual(BELL.riseFrom);
        }
        for (const e of only(log, Ev.HeroHit)) expect(e.step * FIXED_DT, `seed ${seed}: an early blow`).toBeGreaterThanOrEqual(2);
      }
    }
    expect(bodies).toBeGreaterThan(2500);
  });

  it('marks nothing within 3 m of the hero and lets nobody up within 1.5 m of him', () => {
    for (let k = 0; k < 60; k++) {
      const w = beside(Vow, { seed: k + 1 });
      placeHero(w, Math.sin(k) * 2, Math.cos(k) * 2, 0);
      const marked = only(run(w, input({ interact: true }), 1), Ev.BellRise);
      for (const e of marked) expect(Math.hypot(e.x - w.hero.x, e.z - w.hero.z)).toBeGreaterThanOrEqual(BELL.markFrom);
      // Then he goes and stands on a mark.
      placeHero(w, marked[k % marked.length]!.x + 0.5, marked[k % marked.length]!.z, 0);
      const risen = only(run(w, input(), seconds(BELL.delay + 0.6)), Ev.EnemySpawn);
      expect(risen).toHaveLength(marked.length);
      for (const e of risen) expect(Math.hypot(e.x - w.hero.x, e.z - w.hero.z)).toBeGreaterThanOrEqual(BELL.riseFrom);
    }
  });
});

describe('the end of a rule', () => {
  it('comes at once when the hero falls: the pack is gone without loot, and the bell stays silent', () => {
    const w = beside(Step, { ai: true });
    run(w, input({ interact: true }), seconds(4));
    expect(pack(w).length).toBeGreaterThan(0);
    damageHero(w, 1e9, -1, 0);
    const log = run(w, input(), 1);
    expect(only(log, Ev.BellOver)).toMatchObject([{ a: 0, b: Step, v: BellEnd.HeroFell }]);
    expect([pack(w).length, w.bells.state[0], w.hero.buffs[BuffId.BellStep], w.loot.used, w.run.kills]).toEqual([0, Spent, 0, 0, 0]);
    run(w, input(), seconds(HERO.respawnTime));
    expect(respawnHero(w)).toBe(true);
    placeHero(w, 0, 1.6, 0);
    const again = run(w, input({ interact: true }), seconds(12));
    expect([Ev.BellRung, Ev.BellRise, Ev.BellPaid, Ev.EnemySpawn].map((type) => only(again, type).length)).toEqual([0, 0, 0, 0]);
  });

  it('comes when another bell is rung: one rule at a time, no second rank, and the living count for the new bell', () => {
    const w = beside(Vow);
    run(w, input({ interact: true }), seconds(3));
    const old = pack(w);
    placeHero(w, -12, 1.6, 0);
    const log = run(w, input({ interact: true }), seconds(BELL.delay + 1));
    expect(only(log, Ev.BellOver)).toMatchObject([{ a: 0, b: Vow, v: BellEnd.OtherBell }]);
    expect(only(log, Ev.BellOver)[0]!.step).toBe(only(log, Ev.BellRung)[0]!.step);
    expect([...w.bells.state]).toEqual([Spent, Held]);
    expect([w.bells.at, w.bells.rule, w.hero.buffs[BuffId.BellVow], w.hero.buffs[BuffId.BellStep]! > 0]).toEqual([1, Step, 0, true]);
    expect(only(log, Ev.BellRise).every((e) => e.a === 1)).toBe(true);
    // The new pack is not paid for before the leftovers of the old one lie as well.
    for (let round = 0; round < 2; round++) {
      pack(w).filter((i) => !old.includes(i)).forEach((i) => slay(w, i));
      run(w, input(), seconds(round ? 0.1 : 10));
    }
    expect([pack(w).length, w.bells.paid]).toEqual([old.length, 0]);
    old.forEach((i) => slay(w, i));
    expect(only(run(w, input(), 2), Ev.BellPaid)).toHaveLength(1);
  });

  it('comes when a great enemy is met, who lets none ring', () => {
    const w = beside(Dead);
    w.level.boss = { x: 14, z: 14, arenaRadius: 5 };
    w.director = createDirector(w.level, 'dungeon');
    run(w, input({ interact: true }), seconds(4));
    expect(pack(w).length).toBeGreaterThan(0);
    placeHero(w, 14, 14, 0);
    const log = run(w, input(), 2);
    expect(w.director.encounter).toBe(Encounter.Silence);
    expect(only(log, Ev.BellOver)).toMatchObject([{ b: Dead, v: BellEnd.Silenced }]);
    expect(pack(w)).toEqual([]);
    placeHero(w, -12, 1.6, 0);
    expect(only(run(w, input({ interact: true }), 1), Ev.BellRung)).toHaveLength(0);
    expect(w.bells.state[1]).toBe(Unrung);
  });

  it('pays a champion once, where the last of the pack falls, and lets the rule hold on', () => {
    const w = beside(Dead);
    run(w, input({ interact: true }), seconds(BELL.delay + 1));
    const paid: Logged[] = [];
    let last = { x: 0, z: 0 };
    for (let round = 0; round < 3; round++) {
      for (const i of pack(w)) {
        last = { x: w.enemies.x[i]!, z: w.enemies.z[i]! };
        slay(w, i, Source.None);
      }
      paid.push(...only(run(w, input(), seconds(2)), Ev.BellPaid));
    }
    expect(paid).toMatchObject([{ a: 0, b: Dead, ...last }]);
    expect(w.run.kills).toBe(13);
    expect([w.bells.rule, w.bells.left > 10]).toEqual([Dead, true]);

    const late = beside(Dead);
    run(late, input({ interact: true }), seconds(BELL.delay + BELL.seconds + 1));
    pack(late).forEach((i) => slay(late, i));
    expect(only(run(late, input(), 5), Ev.BellPaid)).toHaveLength(0);
  });

  it('takes nothing from a hero who changes nothing: before and after a rule his times are the usual ones', () => {
    const swapTime = (w: World): number => (run(w, press(Slot.Swap), seconds(0.4)), w.hero.cooldownMax[Slot.Swap]!);
    const w = holding(Vow);
    expect(swapTime(w)).toBeCloseTo(BELL.vow.cooldown, 5);
    run(w, input(), seconds(BELL.seconds));
    expect(w.bells.at).toBe(-1);
    expect(swapTime(w)).toBe(swapTime(arena()));
    const fresh = beside(Vow);
    expect(swapTime(fresh)).toBeGreaterThan(BELL.vow.cooldown);
    // What is cooling when the rule begins is cut to the time of the rule.
    ringBell(fresh, 0);
    run(fresh, input(), seconds(BELL.delay) + 1);
    expect(fresh.hero.cooldown[Slot.Swap]).toBeCloseTo(BELL.vow.cooldown, 5);
  });
});

describe('Bell of the Dead', () => {
  const { dead } = BELL;
  const DEAD = Source.Bell + Dead;
  const { Core } = Slot;
  const ofDead = (log: Logged[]): Logged[] => tolls(log, DEAD);
  /** Where nobody of a test stands: so many fall there. */
  const gather = (w: World, falls: number, source: number = Source.Burn): void => {
    for (let k = 0; k < falls; k++) slay(w, dummy(w, 15, -15), source);
  };
  /** One cast of the core skill at z = 9, and everything that comes of it. */
  const cast = (w: World, patch: Parameters<typeof press>[1] = {}): Logged[] => {
    w.hero.resource = w.stats.maxResource;
    return run(w, press(Core, { stand: true, aimX: 0, aimZ: 9, ...patch }), seconds(2.5));
  };
  /** The hero stands at (0, 4) and looks along z. */
  const ready = (o: ArenaOptions = {}): World => {
    const w = holding(Dead, o);
    placeHero(w, 0, 4, 0);
    return w;
  };
  const both = [ClassId.Penitent, ClassId.Rimebinder];

  it('gathers one for everybody who falls, by any hand, up to the most, and does not toll for it', () => {
    const w = ready();
    for (const [k, source] of [Source.Burn, Source.Thorns, Source.None, powerSource(LegendaryPower.graveEcho)].entries()) {
      gather(w, 1, source);
      expect(w.bells.gathered, `source ${source}`).toBe(k + 1);
    }
    gather(w, dead.most);
    // They wait for him as long as the bell holds.
    expect([ofDead(run(w, input(), seconds(10))), w.bells.gathered]).toEqual([[], dead.most]);
    gather(w, 1, DEAD);
    const other = holding(Far);
    gather(other, 2);
    expect(other.bells.gathered).toBe(0);
  });

  it.each(both)('looses them all with the next core skill of class %i that strikes, the harder the more there are', (classId) => {
    const felt: number[] = [];
    for (let n = 1; n <= dead.most; n++) {
      const w = ready({ classId });
      const i = dummy(w, 0, 7);
      gather(w, n);
      const log = cast(w);
      expect(ofDead(log)).toMatchObject([{ w: n, x: w.enemies.x[i], z: w.enemies.z[i], v: expect.closeTo(dead.radius, 5) }]);
      expect(w.bells.gathered).toBe(0);
      felt.push(w.run.bySource[DEAD]! / U);
      expect(felt.at(-1)).toBeCloseTo(deadWorth(n), 3);
      // Nothing is left for the next one.
      expect(ofDead(cast(w))).toEqual([]);
    }
    expect(felt.at(-1)).toBeCloseTo(dead.amount, 3);
    expect(felt[1]! * 5).toBeLessThan(felt.at(-1)!);
  });

  it.each(both)('lets them fall on the strongest whom the cast of class %i strikes, by rank and then by life', (classId) => {
    const w = ready({ classId });
    dummy(w, 0, 5.5, { hp: 9000 });
    const champion = dummy(w, 0, 8.8, { tier: Tier.Champion, hp: 500 });
    dummy(w, 0.2, 7, { hp: 90000 });
    gather(w, dead.most);
    expect(ofDead(cast(w))).toMatchObject([{ z: expect.closeTo(w.enemies.z[champion]!, 1) }]);
    w.enemies.life[champion] = Life.Dying;
    gather(w, dead.most);
    expect(ofDead(cast(w))).toMatchObject([{ z: 7 }]);
  });

  it.each(both)('keeps them when the core skill of class %i strikes nobody, and gives them back when nobody whom it struck lives on', (classId) => {
    const w = ready({ classId });
    gather(w, 4);
    expect([ofDead(cast(w)), w.bells.gathered]).toEqual([[], 4]);
    const weak = dummy(w, 0, 6, { hp: 1 });
    expect([ofDead(cast(w)), w.enemies.life[weak], w.bells.gathered]).toEqual([[], Life.Dying, 5]);
    // No other skill takes them.
    const i = dummy(w, 0, 5.5);
    for (const slot of [Slot.Basic, Slot.Tactical, Slot.Ultimate, Slot.Swap]) {
      w.hero.resource = w.stats.maxResource;
      const log = run(w, press(slot, { hoverEnemy: i, aimX: 0, aimZ: 6 }), seconds(1.5));
      expect(only(log, Ev.EnemyHit, i).length, `slot ${slot}`).toBeGreaterThan(0);
      expect([ofDead(log), w.bells.gathered]).toEqual([[], 5]);
    }
  });

  it('counts neither whom that toll fells, nor those of a cast that has already taken them', () => {
    const w = ready();
    const rows = [5.5, 6, 6.5, 7].map((z) => dummy(w, 0, z, { hp: 2 * U }));
    const big = dummy(w, 0, 7.5, { tier: Tier.Champion });
    gather(w, dead.most);
    const log = cast(w);
    expect(ofDead(log)).toMatchObject([{ w: dead.most }]);
    const felled = rows.filter((i) => w.enemies.life[i] !== Life.Alive);
    expect(felled.length).toBeGreaterThan(1);
    expect(only(log, Ev.EnemyHit, big).length).toBeGreaterThan(1);
    // Who fell to the blows of the cast itself is one of the dead again; who fell to the toll is not.
    expect(w.bells.gathered).toBe(w.run.kills - dead.most - only(log, Ev.EnemyDeath).length + (only(log, Ev.EnemyDeath).length - felled.length));
  });

  it('lets go with the end of the rule what a cast has taken, and leaves nothing behind', () => {
    const w = ready();
    dummy(w, 0, 6);
    gather(w, dead.most);
    run(w, input(), seconds(w.bells.left - 0.35));
    const log = cast(w);
    expect(ofDead(log)).toHaveLength(1);
    expect([w.bells.rule, w.bells.gathered, w.bells.carried]).toEqual([-1, 0, 0]);
    // A fall ends it as well, and takes the dead with it.
    const fallen = ready();
    gather(fallen, 3);
    damageHero(fallen, 1e9, -1, 0);
    run(fallen, input(), 1);
    expect([fallen.bells.rule, fallen.bells.gathered]).toEqual([-1, 0]);
  });

  it.each(both)('never runs away: 40 on one spot, with the power that also bursts corpses and core skills without end, class %i', (classId) => {
    const w = ready({ classId, stats: { powers: LegendaryPower.graveEcho } });
    const fill = (): void => {
      // Every fifth outlives the core skill, or there would be nobody left to toll on.
      for (let i = 0; i >= 0 && w.enemies.alive < 40;) i = dummy(w, ((w.enemies.alive % 7) - 3) * 0.3, 6.5 + Math.floor(w.enemies.alive / 7) * 0.3, { hp: (w.enemies.alive % 5 ? 0.4 : 60) * U });
      w.hero.resource = w.stats.maxResource;
    };
    fill();
    const log = run(w, input({ held: bit(Core), stand: true, aimX: 0, aimZ: 8 }), seconds(18), fill);
    const casts = only(log, Ev.SkillCast, Core).length;
    expect(ofDead(log).length).toBeGreaterThan(5);
    expect(ofDead(log).length).toBeLessThanOrEqual(casts);
    expect(w.events.dropped).toBe(0);
  });
});

describe('Bell of Vows', () => {
  it.each([ClassId.Penitent, ClassId.Rimebinder])('tolls with every change of vow of class %i, and makes the next core skill free, but only that one', (classId) => {
    const w = holding(Vow, { classId });
    const i = dummy(w, 0, 4.5);
    w.hero.resource = 0;
    expect(only(run(w, press(Slot.Core), 5), Ev.SkillDenied)).toHaveLength(1);
    const log = run(w, press(Slot.Swap), seconds(0.5));
    expect(tolls(log)).toMatchObject([{ flags: Source.Bell + Vow, x: 0, z: expect.closeTo(1.6, 5), v: expect.closeTo(BELL.vow.radius, 5) }]);
    expect(only(log, Ev.EnemyHit, i).some((e) => Math.abs(e.v - BELL.vow.amount * U) < 0.01)).toBe(true);
    const cores = only(run(w, input({ held: bit(Slot.Core), aimZ: 4.5 }), seconds(2)), Ev.SkillCast, Slot.Core);
    expect(cores).toHaveLength(1);
    expect(w.hero.freeCoreT).toBe(0);
    // Ready again long before the usual six seconds.
    expect(tolls(run(w, press(Slot.Swap), seconds(0.5)))).toHaveLength(1);
  });

  it('leaves a broken vow its free seconds', () => {
    const w = holding(Vow, { stats: { powers: LegendaryPower.brokenVow } });
    dummy(w, 0, 4.5);
    w.hero.resource = 0;
    run(w, press(Slot.Swap), seconds(0.5));
    expect(only(run(w, input({ held: bit(Slot.Core), aimZ: 4.5 }), seconds(2)), Ev.SkillCast, Slot.Core).length).toBeGreaterThan(1);
  });
});

describe("Wayfarer's Bell", () => {
  it('tolls where every evade ends and lets the next one come after 1.1 s', () => {
    const w = holding(Step);
    const near = dummy(w, 7, 1.6);
    const spare = w.hero.charges[Slot.Evade]!;
    const log = run(w, press(Slot.Evade, { moveX: 1, aimX: 9, aimZ: 1.6 }), seconds(HERO.evadeTime) + 4);
    expect(tolls(log)).toHaveLength(1);
    const [toll] = tolls(log);
    expect(toll).toMatchObject({ flags: Source.Bell + Step, v: expect.closeTo(BELL.step.radius, 5) });
    expect(toll!.x).toBeCloseTo(HERO.evadeDistance, 0);
    expect(only(log, Ev.EnemyHit, near).map((e) => e.v)).toEqual([expect.closeTo(BELL.step.amount * U, 2)]);
    expect(w.hero.cooldownMax[Slot.Evade]).toBeCloseTo(BELL.step.cooldown, 5);
    run(w, input(), seconds(BELL.step.cooldown));
    expect(w.hero.charges[Slot.Evade]).toBe(spare);
    // An evade that a fall cut short has no end.
    const cut = holding(Step);
    run(cut, press(Slot.Evade, { moveX: 1 }), 18);
    expect(cut.hero.state).toBe(HeroState.Evade);
    damageHero(cut, 1e9, -1, 0);
    expect(tolls(run(cut, input(), 40))).toHaveLength(0);
  });
});

describe('Bell Across the Water', () => {
  const { from, full, least, amount, every, sameBlow } = BELL.far;
  /** The hero stands at (0, 4); in front of him bodies that do not move, at these distances. */
  const row = (o: ArenaOptions, ...at: number[]): World => {
    const w = holding(Far, o);
    placeHero(w, 0, 4, 0);
    for (const d of at) dummy(w, 0, 4 + d);
    run(w, input(), 1);
    return w;
  };
  /** One direct blow that lands on all of these at once, and the tolls of the next moment. */
  const blow = (w: World, ...on: number[]): Logged[] => {
    for (const i of on) strikeEnemy(w, i, setBlow(Slot.Core, 0.1, DamageType.Holy, 0, 0), 0, 1);
    return tolls(run(w, input(), 10));
  };
  const rest = (w: World): Logged[] => run(w, input(), seconds(Math.max(every, sameBlow)));

  it('marks whom he strikes, and tolls on him when the next blow falls far enough away', () => {
    expect([worthApart(from - 0.01), worthApart(from), worthApart(full), worthApart(full + 9)]).toEqual([0, least, 1, 1]);
    for (const apart of [from + 0.5, (from + full) / 2, full + 1]) {
      const w = row({}, 1.5, 1.5 + apart);
      expect(w.bells.far).toBe(-1);
      expect([blow(w, 0).length, w.bells.far]).toEqual([0, 0]);
      const [toll, ...more] = blow(w, 1);
      expect(more).toEqual([]);
      expect(toll).toMatchObject({ flags: Source.Bell + Far, x: w.enemies.x[0], z: w.enemies.z[0], w: Math.round(worthApart(apart) * 100) });
      expect(w.run.bySource[Source.Bell + Far]! / U).toBeCloseTo(amount * worthApart(apart), 1);
      // The other way round it tolls on the one he struck just now.
      expect(w.bells.far).toBe(1);
      rest(w);
      expect(blow(w, 0)).toMatchObject([{ z: w.enemies.z[1] }]);
    }
    const close = row({}, 1.5, 1.5 + from - 0.5);
    expect([blow(close, 0), blow(close, 1), close.bells.far]).toEqual([[], [], 1]);
  });

  it('gives nothing for a blow that strikes the marked one as well, nor for what is still to come of it', () => {
    const w = row({}, 1.5, 9, 10);
    blow(w, 0);
    expect([blow(w, 0, 1), w.bells.far]).toEqual([[], 0]);
    // The same wave, a moment later.
    expect([blow(w, 1), w.bells.far]).toEqual([[], 0]);
    rest(w);
    expect(blow(w, 1)).toHaveLength(1);
  });

  it('counts a wide blow by the closest it strikes', () => {
    const w = row({}, 1.5, 4, 11);
    blow(w, 0);
    expect([blow(w, 2, 1), w.bells.far]).toEqual([[], 1]);
  });

  it.each([ClassId.Penitent, ClassId.Rimebinder])('leaves class %i nothing for a wave through a row or a burst around him', (classId) => {
    const w = row({ classId }, 1.5, 3, 4.5, 6, 7.5, 9);
    dummy(w, 0, 2);
    dummy(w, 5, 4);
    dummy(w, -5, 4);
    for (const slot of [Slot.Core, Slot.Ultimate, Slot.Swap, Slot.Guard]) {
      w.hero.resource = w.stats.maxResource;
      expect(tolls(run(w, press(slot, { stand: true, aimX: 0, aimZ: 9 }), seconds(2))), `slot ${slot}`).toHaveLength(0);
    }
  });

  it.each([[ClassId.Penitent, 4.85, 3.4], [ClassId.Rimebinder, 0, 6.7], [ClassId.Rimebinder, 0, 9]])('is not crossed by one cast of class %i that runs from one end of the pack to the other', (classId, x, z) => {
    const w = row({ classId }, 1.5);
    const there = dummy(w, x, 4 + z);
    for (let cast = 0; cast < 3; cast++) {
      w.hero.resource = w.stats.maxResource;
      const log = run(w, press(Slot.Core, { stand: true, aimX: 0, aimZ: 13 }), seconds(2.5));
      expect(only(log, Ev.EnemyHit, 0).length).toBeGreaterThan(0);
      expect(only(log, Ev.EnemyHit, there).length).toBeGreaterThan(0);
      expect(tolls(log), `cast ${cast}`).toHaveLength(0);
      expect(w.bells.far).toBe(0);
    }
  });

  it('marks the next one struck once the marked one has fallen, and nobody who fell to the blow itself', () => {
    const w = row({}, 1.5, 9, 10.5);
    blow(w, 0);
    slay(w, 0);
    run(w, input(), 1);
    expect(w.bells.far).toBe(-1);
    expect([blow(w, 1), w.bells.far]).toEqual([[], 1]);
    w.enemies.hp[2] = 0.01;
    rest(w);
    blow(w, 2);
    expect(w.bells.far).toBe(-1);
  });

  /** What the thread says for this input. */
  const look = (w: World, o: Parameters<typeof input>[0]): number => {
    run(w, input(o), 1);
    return w.bells.farWorth;
  };

  it('says what a blow would be worth where he aims, as far as he reaches', () => {
    for (const [classId, there] of [[ClassId.Penitent, 0], [ClassId.Rimebinder, 1]] as const) {
      const w = row({ classId }, 2);
      const away = dummy(w, full + 0.5, 6);
      expect(look(w, { aimX: 20, aimZ: 10 }), 'nobody is marked').toBe(0);
      blow(w, 0);
      // The cursor on him and nobody under it: the sword does not reach so far, the shards do.
      expect(look(w, { aimX: full + 0.5, aimZ: 6 })).toBe(there);
      expect(look(w, { hoverEnemy: away }), 'on the other').toBe(1);
      expect(look(w, { hoverEnemy: 0 }), 'on the marked one').toBe(0);
    }
  });

  it('promises a shot only what the first body on its way would bring', () => {
    const w = row({ classId: ClassId.Rimebinder }, 3, 3 + full);
    // Aside of the line to the far one, and so close to the marked one that he brings nothing.
    const between = dummy(w, 0, 4 + 5);
    blow(w, 0);
    expect(look(w, { hoverEnemy: 1 }), 'the marked one stands in the way').toBe(0);
    w.enemies.x[0] = 3;
    expect(look(w, { hoverEnemy: 1 }), 'so does somebody next to him').toBe(0);
    w.enemies.x[between] = 1;
    expect(look(w, { hoverEnemy: 1 })).toBe(1);
    // What it promises is what a shot brings.
    expect(tolls(run(w, press(Slot.Basic, { hoverEnemy: 1, aimX: 0, aimZ: w.enemies.z[1]! }), seconds(1)))).toHaveLength(1);
    // The ground behind them, and nobody in the way.
    expect(look(w, { aimX: -9, aimZ: 4 })).toBe(0);
  });

  it('tells a sword nothing while his cut would strike the marked one as well', () => {
    const w = row({}, 2);
    const beside = dummy(w, 1.6, 5.4);
    const away = dummy(w, 0, 4 + full + 3);
    blow(w, 0);
    expect(look(w, { hoverEnemy: beside })).toBe(0);
    expect([beside, 0, away].map((i) => crossesOver(w, i))).toEqual([false, false, true]);
    slay(w, away);
    expect(crossesOver(w, away)).toBe(false);
  });

  it('tolls at most once in a while, and never answers itself, wounds or powers', () => {
    const w = row({}, 1.5, 11);
    blow(w, 0);
    for (const source of [Source.Burn, Source.Thorns, Source.Reaction, Source.Bell + Far]) damageEnemy(w, 1, 5, DamageType.Fire, 0, 0, 1, 0, source);
    expect([tolls(run(w, input(), 30)), w.bells.far]).toEqual([[], 0]);
    const steps = tolls(run(w, input(), seconds(3), (step) => strikeEnemy(w, step % 2, setBlow(Slot.Core, 0.1, DamageType.Holy, 0, 0), 0, 1))).map((e) => e.step);
    expect(steps.length).toBeGreaterThan(3);
    for (let k = 1; k < steps.length; k++) expect((steps[k]! - steps[k - 1]!) * FIXED_DT).toBeGreaterThanOrEqual(every - 1e-6);
  });

  it('leaves no mark behind when the rule ends', () => {
    const w = row({}, 1.5);
    blow(w, 0);
    expect(w.bells.far).toBe(0);
    run(w, input(), seconds(BELL.seconds));
    expect([w.bells.rule, w.bells.far, w.bells.farWorth]).toEqual([-1, -1, 0]);
  });
});

describe('the bot and a bell', () => {
  it('rings it in good health, waits for the pack, and uses the rules on purpose', () => {
    const SEEDS = 6;
    for (const rule of [Vow, Step]) {
      let used = 0;
      for (let seed = 1; seed <= SEEDS; seed++) {
        const p = new Play({ kind: 'dungeon', classId: 0, tier: 0, seed, prepare: (l) => {
          const [first] = l.bells!;
          Object.assign(l, { spawns: [], gates: [], boss: null, stations: [], contract: undefined, bells: [{ ...first!, rule }] });
        } });
        let paid = 0;
        p.until((w) => w.bells.state[0] === Spent, 90, (w) => {
          for (let k = 0; k < w.events.count; k++) {
            const e = w.events.items[k]!;
            if (e.type === Ev.HazardFire && e.flags === Source.Bell + rule) used++;
            if (e.type === Ev.BellPaid) paid++;
          }
        });
        expect([p.w.bells.state[0], paid], `rule ${rule}, seed ${seed}`).toEqual([Spent, 1]);
        expect(p.w.run.kills).toBeGreaterThanOrEqual(13);
      }
      // Without the rule he does it about once while such a pack lives.
      expect(used / SEEDS, `rule ${rule}`).toBeGreaterThan(4);
    }
  });

  it.each([ClassId.Penitent, ClassId.Rimebinder])('lets a few of the dead go with any core skill, keeps more, and looses all six on the strongest, class %i', (classId) => {
    const letGo = (gathered: number, heeds = true): number[] => {
      const w = holding(Dead, { classId });
      placeHero(w, 0, 4, 0);
      for (const x of [-1.5, -0.5, 0.5, 1.5]) dummy(w, x, 6);
      const champion = dummy(w, 0, 7, { tier: Tier.Champion });
      w.hero.resource = w.stats.maxResource;
      w.bells.gathered = gathered;
      const bot = createBot(undefined, heeds);
      const inp = input();
      bot(w, inp);
      // The Rimebinder makes room before it casts.
      const log = tolls(run(w, inp, seconds(4), () => bot(w, inp)), Source.Bell + Dead);
      if (gathered === BELL.dead.most && heeds) expect(log[0]).toMatchObject({ x: w.enemies.x[champion], z: w.enemies.z[champion] });
      return log.map((e) => e.w);
    };
    for (let n = 1; n <= BELL.dead.most; n++) {
      // Worth less than a tenth of a husk: whoever waits for the sake of so few wastes his core skill.
      expect(letGo(n), `${n} gathered`).toEqual(deadWorth(n) < 0.1 || n === BELL.dead.most ? [n] : []);
      expect(letGo(n, false), `${n} gathered, ignored`).toEqual([n]);
    }
  });

  it('is the same run from the same seed, whether it heeds the rules or not', () => {
    for (const rule of [Dead, Far]) for (const heeds of [true, false]) {
      const [a, b] = [1, 2].map(() => benchRule({ cell: 1, classId: ClassId.Rimebinder, seed: 3 }, rule, heeds));
      expect(a).toEqual(b);
    }
  });

  it.each([Dead, Far])('gets more out of rule %i when it heeds it', (rule) => {
    const gain = (heeds: boolean): number => {
      let dealt = 0;
      for (const classId of [ClassId.Penitent, ClassId.Rimebinder]) for (let seed = 1; seed <= 8; seed++) dealt += benchRule({ cell: 1, classId, seed }, rule, heeds).dealt;
      return dealt;
    };
    expect(gain(true)).toBeGreaterThan(gain(false));
  });

  it('does nothing else without a rule', () => {
    const [heeds, ignores] = [true, false].map((k) => benchRule({ cell: 1, classId: ClassId.Penitent, seed: 1 }, -1, k).dealt);
    expect(heeds).toBe(ignores);
  });
});
