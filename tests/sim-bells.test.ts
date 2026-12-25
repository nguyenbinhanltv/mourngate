import { describe, expect, it, vi } from 'vitest';
import type { BellDef } from '@/contracts/level';
import { FIXED_DT } from '@/game/core/constants';
import { Ev } from '@/game/core/events';
import { BellEnd, BellRule, BellState, BuffId, ClassId, DamageType, EnemyState, EnemyType, HeroState, Life, Slot, Tier } from '@/game/core/ids';
import { BELL_GROUP, createBells, ringBell } from '@/game/sim/bells';
import { damageEnemy, damageHero, setBlow, strikeEnemy } from '@/game/sim/combat';
import { createDirector, Encounter } from '@/game/sim/director';
import { bodyHp, spawnEnemy } from '@/game/sim/enemies';
import { placeHero, respawnHero } from '@/game/sim/hero';
import { powerSource, skillSource, Source } from '@/game/sim/ledger';
import { dropItem } from '@/game/sim/loot';
import { BELL, DIRECTOR, HERO } from '@/game/sim/tuning';
import type { World } from '@/game/sim/world';
import { Rng } from '@/game/core/rng';
import { generateItem } from '@/game/systems/item-gen';
import { EquipSlot } from '@/game/systems/items';
import { LegendaryPower } from '@/game/systems/items-powers';
import { arena, bit, dummy, hold, input, only, press, run, seconds, type ArenaOptions, type Logged } from './sim-arena';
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
const tolls = (log: Logged[], source?: number): Logged[] => only(log, Ev.HazardFire).filter((e) => (source === undefined ? e.flags >= Source.Bell && e.flags <= Source.BellEcho : e.flags === source));

describe('ringing a standing bell', () => {
  it('answers the interact key within reach, and only after a station and an item', () => {
    const w = beside(Dead, { stations: [{ kind: 'chest', x: 1.5, z: 2.6 }] });
    const strike = (): Logged[] => run(w, input({ interact: true }), 1);
    expect(only(strike(), Ev.BellRung)).toHaveLength(0);
    expect(w.hero.atStation).toBe(0);
    w.hero.atStation = -1;
    placeHero(w, -1.5, 0.8, 0);
    const drop = dropItem(w, -1.5, 1.2, generateItem(new Rng(1), 5, 0, EquipSlot.Helm, 0, 0));
    run(w, input(), seconds(1));
    w.loot.x[drop] = -1.5;
    w.loot.z[drop] = 1.2;
    const taken = strike();
    expect([only(taken, Ev.LootPickup).length, only(taken, Ev.BellRung).length]).toEqual([1, 0]);
    expect(only(strike(), Ev.BellRung)).toMatchObject([{ a: 0, b: Dead, x: 0, z: 0, v: BELL.delay }]);
    expect(w.bells.state[0]).toBe(Called);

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
  it('tolls at every corpse with a share of its life, within bounds, and once more for whom the toll kills', () => {
    const w = holding(Dead);
    dummy(w, 9, 9, { hp: 1 });
    const beyond = dummy(w, 9, 11);
    slay(w, dummy(w, 9, 7, { hp: 1 }), skillSource(0, Slot.Core));
    const log = run(w, input(), seconds(1));
    expect(tolls(log).map((e) => [e.flags, e.x, e.z])).toEqual([[Source.Bell + Dead, 9, 7], [Source.BellEcho, 9, expect.closeTo(9, 0)]]);
    expect(only(log, Ev.EnemyHit, beyond).map((e) => e.v)).toEqual([expect.closeTo(BELL.dead.least * BELL.dead.echo * U, 2)]);

    const big = holding(Dead);
    const target = dummy(big, 9, 9);
    slay(big, dummy(big, 9, 7, { hp: 1e6 }), Source.Bleed);
    expect(only(run(big, input(), 30), Ev.EnemyHit, target).map((e) => e.v)).toEqual([expect.closeTo(BELL.dead.most * U, 2)]);
  });

  it('hears wounds, thorns and powers, but not a death that nobody earned', () => {
    for (const source of [Source.Burn, Source.Thorns, Source.Reaction, powerSource(LegendaryPower.graveEcho), Source.Bell + Far]) {
      const w = holding(Dead);
      slay(w, dummy(w, 9, 9), source);
      expect(tolls(run(w, input(), 30)), `source ${source}`).toHaveLength(1);
    }
    const w = holding(Dead);
    slay(w, dummy(w, 9, 9), Source.None);
    expect(tolls(run(w, input(), 30))).toHaveLength(0);
  });

  it('never runs away: 40 bodies on one spot, with the power that also bursts corpses', () => {
    const w = holding(Dead, { stats: { powers: LegendaryPower.graveEcho } });
    const fill = (): void => { while (w.enemies.alive < 40 && dummy(w, 9 + (w.enemies.alive % 7) * 0.3, 9 + Math.floor(w.enemies.alive / 7) * 0.3, { hp: 1 }) >= 0); };
    let events = 0;
    const log = run(w, input(), seconds(18), (step) => {
      fill();
      if (step % 10 === 0) slay(w, w.enemies.life.indexOf(Life.Alive));
    });
    for (let step = 1; step <= seconds(18); step++) events = Math.max(events, log.filter((e) => e.step === step).length);
    const rang = tolls(log);
    expect(rang.length).toBeLessThanOrEqual(BELL.dead.perRinging);
    expect(rang.length).toBeGreaterThan(30);
    for (let from = 0; from < seconds(17); from += 10) {
      const inSecond = rang.filter((e) => e.step > from && e.step <= from + 60).length;
      expect(inSecond).toBeLessThanOrEqual(BELL.dead.perSecond * 2);
    }
    expect(events).toBeLessThan(512);
    expect(w.events.dropped).toBe(0);
  });

  it('lets no echo ring an echo', () => {
    const w = holding(Dead);
    // A row in which every body falls only to the toll of the one before.
    for (let k = 0; k < 5; k++) dummy(w, 9, 14 - k * 2.6, { hp: 1 });
    w.enemies.maxHp.fill(100, 0, 5);
    slay(w, 0);
    expect(tolls(run(w, input(), seconds(2))).map((e) => e.flags)).toEqual([Source.Bell + Dead, Source.BellEcho]);
    expect(w.enemies.alive).toBe(2);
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
  /** The hero strikes the first of these in place; the others stand at the given distances behind it. */
  const row = (...at: number[]): World => {
    const w = holding(Far);
    placeHero(w, 0, 4, 0);
    for (const d of at) dummy(w, 0, 4 + d);
    run(w, input(), 1);
    return w;
  };
  const strike = (w: World, steps = 20): Logged[] => tolls(run(w, press(Slot.Basic, { stand: true, aimX: 0, aimZ: 9 }), steps));

  it('answers a direct blow on the farthest enemy within 11 m, harder the farther he stands', () => {
    for (const [others, victim] of [[[1.5, 6, 9], 2], [[1.5, 6, 11.5], 1]] as const) {
      const w = row(...others);
      expect(w.bells.far).toBe(victim);
      const [toll] = strike(w);
      expect([toll!.flags, toll!.x, toll!.z]).toEqual([Source.Bell + Far, w.enemies.x[victim], w.enemies.z[victim]]);
      expect(w.run.bySource[Source.Bell + Far]).toBeCloseTo((BELL.far.amount + BELL.far.perMetre * others[victim]!) * U, 1);
    }
  });

  it('wants somebody at a distance: awake, in sight, out of the ground', () => {
    const close = row(1.5);
    expect(close.bells.far).toBe(-1);
    expect(strike(close)).toHaveLength(0);

    const w = row(1.5, 6);
    w.level.spawns.push({ id: 'asleep', x: 0, z: 12, spread: 1, trigger: 0, members: [{ type: EnemyType.Husk, count: 1 }], mode: 'ambient' });
    w.director = createDirector(w.level);
    w.enemies.group[dummy(w, 0, 13)] = 0;
    spawnEnemy(w, EnemyType.Husk, 1, 12, Tier.Normal, 0, -1, true);
    expect(w.enemies.state[3]).toBe(EnemyState.Spawn);
    run(w, input(), 1);
    expect(w.bells.far).toBe(1);

    const walled = holding(Far, { walls: [[4, 0, 5, 9]] });
    placeHero(walled, 0, 4, 0);
    dummy(walled, 8, 4);
    run(walled, input(), 1);
    expect(walled.bells.far).toBe(-1);
  });

  it('tolls at most four times a second and never answers itself, wounds or powers', () => {
    const w = row(1.5, 8);
    const log = run(w, hold({ stand: true, aimZ: 9 }), seconds(5));
    const steps = tolls(log).map((e) => e.step);
    expect(steps.length).toBeGreaterThan(4);
    expect(steps.length).toBeLessThanOrEqual(only(log, Ev.SkillImpact, Slot.Basic).length);
    run(w, input(), 30);
    damageEnemy(w, 0, 5, DamageType.Fire, 0, 0, 1, 0, Source.Burn);
    damageEnemy(w, 0, 5, DamageType.Holy, 0, 0, 1, 0, Source.Bell + Far);
    expect(tolls(run(w, input(), 30))).toHaveLength(0);

    // Blows in every step, as from a storm of missiles.
    const storm = row(1.5, 8);
    const many = tolls(run(storm, input(), seconds(2), () => strikeEnemy(storm, 0, setBlow(Slot.Core, 0.1, DamageType.Holy, 0, 0), 0, 1))).map((e) => e.step);
    expect(many.length).toBeGreaterThan(6);
    for (let k = 1; k < many.length; k++) expect((many[k]! - many[k - 1]!) * FIXED_DT).toBeGreaterThanOrEqual(BELL.far.every - 1e-6);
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
          Object.assign(l, { spawns: [], gates: [], boss: null, stations: [], bells: [{ ...first!, rule }] });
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
});
