import { describe, expect, it, vi } from 'vitest';
import type { BellDef, ContractDef, SpawnGroup } from '@/contracts/level';
import { FIXED_DT } from '@/game/core/constants';
import { Ev } from '@/game/core/events';
import {
  Affix, BellRule, ContractBeat, ContractEnd, ContractKind, ContractState, DamageType, EnemyState, EnemyType, Life, LootKind, Purse, Rarity, Slot, Tier,
} from '@/game/core/ids';
import { Rng } from '@/game/core/rng';
import { BELL_GROUP, ringBell } from '@/game/sim/bells';
import { damageEnemy, damageHero } from '@/game/sim/combat';
import { canOpenLid, contractMark, inGrave, openLid, packsToNail, purseNow } from '@/game/sim/contracts';
import { Encounter, GroupState, Notice } from '@/game/sim/director';
import { blowDamage, bodyHp, bodyScale, spawnEnemy } from '@/game/sim/enemies';
import { createWorld } from '@/game/sim/create';
import { spawnBurst } from '@/game/sim/hazards';
import { placeHero, respawnHero } from '@/game/sim/hero';
import { Source } from '@/game/sim/ledger';
import { dropItem } from '@/game/sim/loot';
import { isOpen, queryEnemies } from '@/game/sim/nav';
import { BELL, CONTRACT, DIRECTOR, ENEMIES, HERO, LOOT, TIER_SCALE } from '@/game/sim/tuning';
import type { World } from '@/game/sim/world';
import { generateItem } from '@/game/systems/item-gen';
import { EquipSlot } from '@/game/systems/items';
import { generateDungeon } from '@/game/systems/dungeon-gen';
import { createStats } from '@/game/systems/stats';
import { arena, dummy, input, only, press, run, seconds, type ArenaOptions, type Logged } from './sim-arena';

// Hundreds of short fights are simulated here: seconds each time, but several times that on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const { Open, Running, Kept, Lost } = ContractState;
const NAME_SEED = Math.fround(0.37);
const contract = (kind: number, more: Partial<ContractDef> = {}): ContractDef =>
  ({ kind, x: 0, z: 0, rotY: 0, seed: NAME_SEED, gifts: [Affix.Vampiric, Affix.Hasted, Affix.Shielded], every: 0, bell: -1, ...more });

const slay = (w: World, i: number): number => damageEnemy(w, i, 1e9, DamageType.Fire, 0, 0, 1, 0, Source.Burn);
/** The contract's own events as [state, v], and its beats as [beat, count, v]. */
const turns = (log: Logged[]): number[][] => only(log, Ev.Contract).map((e) => [e.b, e.v]);
const beats = (log: Logged[]): number[][] => only(log, Ev.ContractBeat).map((e) => [e.a, e.b, e.v]);
/** Ash and sigils that landed. */
const paid = (log: Logged[], sigils = false): number[] =>
  only(log, Ev.LootDrop).filter((e) => e.w === LootKind.Material && e.b === (sigils ? Rarity.Legendary : Rarity.Common)).map((e) => e.v);
const items = (log: Logged[]): number => only(log, Ev.LootDrop).filter((e) => e.w === LootKind.Item).length;
/** The most drops one enemy of a tier leaves. */
const most = (tier: number): number => LOOT.tier[tier]!.piles + LOOT.tier[tier]!.items + 3;
/** The floor swallows him: no blow, no thorns, no killer. */
const fall = (w: World): void => void damageHero(w, 1e9, -1, 0, DamageType.Shadow);
/** He lies for his time and stands up again at (x, z), without the protection that comes with it. */
const comeBack = (w: World, x: number, z: number): Logged[] => {
  const log = run(w, input(), seconds(HERO.respawnTime) + 1);
  expect(respawnHero(w)).toBe(true);
  placeHero(w, x, z, 0);
  w.hero.iframes = 0;
  return log;
};
const greatEnemyRises = (w: World): void => { w.director.encounter = Encounter.Silence; };
/** The last chest, opened beside the hero. */
const openChest = (w: World): Logged[] => {
  Object.assign(w.director.chest, { state: 1, x: w.hero.x + 1, z: w.hero.z });
  return run(w, input(), seconds(3));
};

describe('One Toll', () => {
  const { goal } = CONTRACT.toll;
  const bell = (x: number, z: number, rule: number): BellDef => ({ x, z, rotY: 0, rule, places: [x + 4, z, x - 4, z, x, z + 4, x, z - 4, x + 3, z + 3, x - 3, z - 3, x + 3, z - 3, x - 3, z + 3] });
  /** The hero beside the bell the ringers mean, another one 14 m away. */
  const toll = (o: ArenaOptions = {}, bells = [bell(0, 0, BellRule.Vow), bell(-14, 0, BellRule.Step)]): World => {
    const w = arena({ bells, contract: contract(ContractKind.Toll, { bell: 0 }), stats: { maxHp: 1e6 }, ...o });
    placeHero(w, 0, 1.6, Math.PI);
    return w;
  };
  /** So many who have nothing to do with the bell fall in one step. */
  const bury = (w: World, n: number): Logged[] => {
    for (let k = 0; k < n; k++) slay(w, dummy(w, 8 + (k % 5), 8 + Math.floor(k / 5), { hp: 1 }));
    return run(w, input(), 1);
  };
  const strike = (w: World, i = 0): Logged[] => {
    ringBell(w, i);
    return run(w, input(), 1);
  };

  it(`is kept by ${goal} dead between the stroke and the end, whoever they belong to`, () => {
    const w = toll();
    expect(turns(bury(w, 5))).toEqual([]);
    expect(w.contract.count).toBe(0);
    expect(only(strike(w), Ev.Contract)).toMatchObject([{ a: ContractKind.Toll, b: Running, x: 0, z: 0, v: 0 }]);
    expect(turns(bury(w, goal - 1))).toEqual([]);
    expect([w.contract.state, w.contract.count]).toEqual([Running, goal - 1]);
    const log = [...bury(w, 1), ...run(w, input(), seconds(1))];
    expect(only(log, Ev.Contract)).toMatchObject([{ b: Kept, v: Purse.Full, x: w.hero.x, z: w.hero.z }]);
    // Nothing at once: whoever goes home now has only what the dead left.
    expect([w.contract.owedSigils, w.contract.owedAsh, w.contract.owedBursts]).toEqual([1, CONTRACT.purse.ash[Purse.Full], 1]);
  });

  it('counts the dead of the bell itself, and those of a second one struck while the first holds', () => {
    const w = toll();
    strike(w);
    run(w, input(), seconds(BELL.delay + 1));
    const own = [...w.enemies.life.keys()].filter((i) => w.enemies.life[i] === Life.Alive && w.enemies.group[i] === BELL_GROUP);
    for (const i of own) slay(w, i);
    run(w, input(), 1);
    expect([own.length, w.contract.count]).toEqual([7, 7]);
    const log = strike(w, 1);
    expect([turns(log), beats(log), w.contract.count]).toEqual([[], [], 7]);
    expect(turns(bury(w, goal - 7))).toEqual([[Kept, Purse.Full]]);
  });

  it('begins anew when a bell falls silent too early and another still hangs, and is lost with the last', () => {
    const w = toll();
    strike(w);
    bury(w, 14);
    const first = run(w, input(), seconds(BELL.delay + BELL.seconds));
    expect([beats(first), turns(first), w.contract.count]).toEqual([[[ContractBeat.Silent, 0, w.contract.state === Open ? 14 : -1]], [[Open, 0]], 0]);
    const at = { x: 0, z: 0 };
    expect([contractMark(w, at), at.x]).toEqual([true, -14]);
    bury(w, 9);
    expect(w.contract.count).toBe(0);
    expect(turns(strike(w, 1))).toEqual([[Running, 0]]);
    bury(w, goal - 1);
    const last = run(w, input(), seconds(BELL.delay + BELL.seconds));
    expect([turns(last), beats(last), contractMark(w, at)]).toEqual([[[Lost, ContractEnd.NoBell]], [], false]);
    expect([paid(last), w.contract.owedSigils, w.contract.owedAsh]).toEqual([[], 0, 0]);
  });

  it('ends with the bell when the hero falls, but his last blow counts', () => {
    const w = toll({ stats: { maxHp: 100 } }, [bell(0, 0, BellRule.Vow)]);
    strike(w);
    bury(w, goal - 1);
    fall(w);
    expect(turns(run(w, input(), 1))).toEqual([[Lost, ContractEnd.NoBell]]);

    const both = toll({ stats: { maxHp: 100 } }, [bell(0, 0, BellRule.Vow)]);
    strike(both);
    bury(both, goal - 1);
    fall(both);
    expect(turns(bury(both, 1))).toEqual([[Kept, Purse.Full]]);
  });

  it('does not hang on when the hero falls in the very step of the stroke', () => {
    for (const bells of [[bell(0, 0, BellRule.Vow)], undefined]) {
      const w = toll({ stats: { maxHp: 100 } }, bells);
      ringBell(w, 0);
      for (let k = 0; k < 3; k++) slay(w, dummy(w, 8, 8, { hp: 1 }));
      fall(w);
      expect(turns(run(w, input(), 2)), `${w.bells.state.length} bells`).toEqual(bells ? [[Lost, ContractEnd.NoBell]] : []);
      // The next bell starts at none.
      if (!bells) expect([w.contract.state, w.contract.count]).toEqual([Open, 0]);
    }
  });

  it('is lost when the great enemy rises, begun or not', () => {
    for (const begun of [false, true]) {
      const w = toll();
      if (begun) strike(w);
      greatEnemyRises(w);
      const log = run(w, input(), 2);
      expect(turns(log), `begun ${begun}`).toEqual([[Lost, ContractEnd.GreatEnemy]]);
      expect(turns([...strike(w, 1), ...bury(w, goal)])).toEqual([]);
    }
  });

  it.each([[0, 8, 1], [2, 12, 1], [5, 18, 1]])('pays once on tier %i: %i ash, %i sigil and what an elite leaves, all out of the last chest', (tier, ash, sigils) => {
    const w = toll();
    w.tier.index = tier;
    strike(w);
    const log = [...bury(w, goal), ...bury(w, goal), ...run(w, input(), seconds(1))];
    expect(turns(log)).toEqual([[Kept, Purse.Full]]);
    // Only what the dead leave anyway.
    expect([paid(log, true), paid(log).every((v) => v <= LOOT.materialMax)]).toEqual([[], true]);
    expect(purseNow(w)).toBe(Purse.Full);
    const chest = openChest(w);
    expect([paid(chest, true), paid(chest).filter((v) => v === ash), items(chest)]).toEqual([[sigils], [ash], (DIRECTOR.chestBursts + 1) * LOOT.tier[Tier.Elite]!.items]);
    expect([paid(openChest(w), true), w.contract.owedAsh]).toEqual([[], 0]);
  });
});

describe('The Nailed Lid', () => {
  const { lid } = CONTRACT;
  const pack = (id: string, x: number, z: number): SpawnGroup => ({ id, x, z, mode: 'ambient', trigger: 1, spread: 1, members: [{ type: EnemyType.Husk, count: 1 }] });
  /** The coffin in the middle, the hero behind it, four packs in the corners. */
  const lidded = (every = 1, o: ArenaOptions = {}): World => {
    const w = arena({ contract: contract(ContractKind.Lid, { every }), spawns: [pack('a', 18, 18), pack('b', -18, 18), pack('c', 18, -18), pack('d', -18, -18)], stats: { maxHp: 1e6 }, ...o });
    placeHero(w, 0, -1.8, 0);
    return w;
  };
  /** Lays packs to rest until so many are. */
  const buryPacks = (w: World, n: number): Logged[] => {
    for (let g = 0; g < n; g++) w.director.groupState[g] = GroupState.Dead;
    return run(w, input(), 1);
  };
  /** Opens the lid with so many nails gone and gives the index of who climbs out. */
  const opened = (w: World, nails = 0): number => {
    buryPacks(w, nails);
    openLid(w);
    expect(turns(run(w, input(), 1))).toEqual([[Running, 0]]);
    return w.contract.who[0]!;
  };

  it('loses a nail for every so many packs laid to rest, three at most', () => {
    const w = lidded();
    const seen: number[][] = [];
    for (let n = 0; n <= 4; n++) {
      const log = buryPacks(w, n);
      expect(only(log, Ev.ContractBeat).every((e) => e.x === 0 && e.z === 0)).toBe(true);
      seen.push([w.contract.count, packsToNail(w), purseNow(w), beats(log).length]);
    }
    expect(seen).toEqual([[0, 1, Purse.Thin, 0], [1, 1, Purse.Full, 1], [2, 1, Purse.Full, 1], [3, 0, Purse.Heavy, 1], [3, 0, Purse.Heavy, 0]]);

    const slow = lidded(2);
    expect([beats(buryPacks(slow, 1)), packsToNail(slow)]).toEqual([[], 1]);
    expect(beats(buryPacks(slow, 4))).toEqual([[ContractBeat.Nail, 1, 0], [ContractBeat.Nail, 2, 2]]);
  });

  it('opens with the interact key beside it, after an item and a moment later than that, and with a click', () => {
    const w = lidded();
    const key = (): Logged[] => run(w, input({ interact: true }), 1);
    placeHero(w, 0, -HERO.stationReach - 0.1, 0);
    expect(turns(key())).toEqual([]);
    placeHero(w, 0, -1.8, 0);
    const drop = dropItem(w, 0, -2.6, generateItem(new Rng(1), 5, 0, EquipSlot.Helm, 0, 0));
    run(w, input(), seconds(1));
    w.loot.x[drop] = 0.6;
    w.loot.z[drop] = -1.8;
    expect(turns(key())).toEqual([]);
    run(w, input(), seconds(BELL.afterLoot) - 2);
    expect(turns(key())).toEqual([]);
    run(w, input(), 1);
    expect(only(key(), Ev.Contract)).toMatchObject([{ a: ContractKind.Lid, b: Running, x: 0, z: 0, v: 0 }]);
    expect(turns(key())).toEqual([]);

    // A hand that empties the ground key by key does not run on into the lid, neither before the thing has come down nor after.
    const eager = lidded(1, { bells: [{ x: 14, z: 0, rotY: 0, rule: BellRule.Vow, places: [] }] });
    const near = dropItem(eager, 0, -2.6, generateItem(new Rng(1), 5, 0, EquipSlot.Helm, 0, 0));
    const taps: { picked: number; open: number } = { picked: -1, open: -1 };
    for (let step = 0; step < seconds(4) && taps.open < 0; step++) {
      const log = run(eager, input({ interact: step % 12 === 0 }), 1);
      if (eager.loot.t[near]! >= eager.loot.arc[near]! && taps.picked < 0) Object.assign(eager.loot.x, { [near]: 0.6 }) && Object.assign(eager.loot.z, { [near]: -1.8 });
      if (only(log, Ev.LootPickup).length) taps.picked = step;
      if (turns(log).length) taps.open = step;
    }
    expect(taps.picked).toBeGreaterThan(0);
    // Whoever goes on and on means the lid.
    expect((taps.open - taps.picked) * FIXED_DT).toBeGreaterThanOrEqual(BELL.tapping - 1e-6);
    expect((taps.open - taps.picked) * FIXED_DT).toBeLessThan(BELL.tapping + 0.25);

    const far = lidded();
    placeHero(far, 3, 9, 0);
    expect(turns(run(far, press(Slot.Basic, { hoverLid: true, aimX: 0, aimZ: 0 }), seconds(2)))).toEqual([[Running, 0]]);
    expect([far.hero.targetLid, far.hero.lmb]).toEqual([0, 0]);
    // Another order takes the place of the walk there.
    const other = lidded();
    placeHero(other, 3, 9, 0);
    run(other, press(Slot.Basic, { hoverLid: true, aimX: 0, aimZ: 0 }), 10);
    expect(other.hero.targetLid).toBe(1);
    expect(turns(run(other, input({ moveX: 1 }), 30))).toEqual([]);
    expect(other.hero.targetLid).toBe(0);
    // And he stops when there is nothing left to open.
    const late = lidded();
    placeHero(late, 3, 9, 0);
    run(late, press(Slot.Basic, { hoverLid: true, aimX: 0, aimZ: 0 }), 10);
    greatEnemyRises(late);
    expect(turns(run(late, input(), 2))).toEqual([[Lost, ContractEnd.GreatEnemy]]);
    expect([late.hero.targetLid, late.hero.lmb, late.hero.pathLen]).toEqual([0, 0, 0]);
  });

  it.each([[0, 0, 1, 1], [1, 0, 1.25, 2], [2, 0, 1.5, 2], [3, 0, 1.75, 3], [3, 3, 1.4, 3]])('lets the named one out with %i nails gone on tier %i: life x %d, %i gifts', (nails, tier, life, gifts) => {
    const w = lidded();
    w.tier.index = tier;
    const he = opened(w, nails);
    const e = w.enemies;
    expect([e.type[he], e.tier[he], e.seed[he], e.state[he]]).toEqual([EnemyType.Oathbound, Tier.Elite, NAME_SEED, EnemyState.Spawn]);
    expect(e.maxHp[he]).toBeCloseTo(bodyHp(EnemyType.Oathbound, Tier.Elite) * life, 2);
    expect(e.hp[he]).toBe(e.maxHp[he]);
    expect(e.affix[he]).toBe(contract(0).gifts.slice(0, gifts).reduce((a, b) => a | b, 0));
    expect(e.scale[he]! / bodyScale(EnemyType.Oathbound, Tier.Elite)).toBeCloseTo(1 + lid.size * nails, 5);
    expect(e.radius[he]).toBeCloseTo(ENEMIES[EnemyType.Oathbound]!.radius * bodyScale(EnemyType.Oathbound, Tier.Elite), 5);
    expect([w.contract.x[0], w.contract.z[0]]).toEqual([0, lid.out]);
    // What is buried later does not count any more.
    buryPacks(w, 4);
    expect(w.contract.count).toBe(nails);
  });

  it('lets him climb out behind the coffin when the hero stands in front of it', () => {
    const w = lidded();
    placeHero(w, 0, 1.7, Math.PI);
    opened(w);
    expect(w.contract.z[0]).toBeCloseTo(-lid.out, 5);
  });

  it.each([[0, Purse.Thin, 0, 4, 0], [2, Purse.Full, 0, 8, 1], [3, Purse.Heavy, 0, 12, 1], [3, Purse.Heavy, 5, 22, 2]])('with %i nails gone he pays purse %i on tier %i: %i ash and %i sigils out of the last chest, beside what an elite drops', (nails, size, tier, ash, sigils) => {
    const w = lidded();
    w.tier.index = tier;
    const he = opened(w, nails);
    run(w, input(), seconds(1.5));
    const before = w.run.xp;
    slay(w, he);
    // Each nail he waited for is worth another one of his kind.
    expect(w.run.xp - before).toBeCloseTo(ENEMIES[EnemyType.Oathbound]!.xp * TIER_SCALE[Tier.Elite]!.xp * (1 + nails), 5);
    const { x, z } = w.contract;
    const at = { x: x[0], z: z[0] };
    const log = [...run(w, input(), 1), ...run(w, input(), seconds(1))];
    expect(only(log, Ev.Contract)).toMatchObject([{ b: Kept, v: size, ...at }]);
    expect(items(log)).toBeGreaterThan(0);
    expect(paid(log, true)).toEqual([]);
    expect([w.contract.owedSigils, w.contract.owedAsh, w.contract.owedBursts]).toEqual([sigils, ash, 0]);
    const chest = openChest(w);
    expect(paid(chest, true)).toEqual(sigils > 0 ? [sigils] : []);
    expect(paid(chest)).toContain(ash);
    // The packs of the level have nothing to do with him, and the lid does not open twice.
    expect(only(log, Ev.Toast, Notice.EliteSlain)).toEqual([]);
    openLid(w);
    expect([w.contract.state, w.enemies.alive]).toEqual([Kept, 0]);
  });

  it('is lost when the hero falls while he is out: he pulls the lid shut, without a death', () => {
    const w = lidded(1, { stats: { maxHp: 100 } });
    fall(w);
    expect(turns(run(w, input(), 1))).toEqual([]);
    comeBack(w, 0, -1.8);
    const he = opened(w, 1);
    fall(w);
    const log = run(w, input(), seconds(1));
    expect(only(log, Ev.Contract)).toMatchObject([{ b: Lost, v: ContractEnd.HeroFell, x: 0, z: 0 }]);
    expect([w.enemies.life[he], w.enemies.alive, only(log, Ev.EnemyDeath).length, paid(log).length]).toEqual([Life.Free, 0, 0, 0]);
    comeBack(w, 0, -1.8);
    expect([canOpenLid(w), turns(run(w, input({ interact: true }), 2))]).toEqual([false, []]);
  });

  it('is kept when both fall in one step', () => {
    const w = lidded(1, { stats: { maxHp: 100 } });
    slay(w, opened(w));
    fall(w);
    expect(turns(run(w, input(), 1))).toEqual([[Kept, Purse.Thin]]);
  });

  it('is lost when the great enemy rises, shut or open', () => {
    for (const out of [false, true]) {
      const w = lidded();
      if (out) opened(w);
      greatEnemyRises(w);
      expect(canOpenLid(w)).toBe(false);
      expect(turns(run(w, input(), 2)), `out ${out}`).toEqual([[Lost, ContractEnd.GreatEnemy]]);
      expect(w.enemies.alive).toBe(0);
    }
  });

  it('stays shut while the pool of enemies is full', () => {
    const w = lidded();
    while (w.enemies.used < w.enemies.cap) dummy(w, 12, 12);
    openLid(w);
    expect([w.contract.state, w.contract.awake, w.contract.who[0]]).toEqual([Open, 0, -1]);
    slay(w, 5);
    run(w, input(), seconds(1.2));
    openLid(w);
    expect([w.contract.state, w.contract.who[0]]).toEqual([Running, 5]);
  });

  it('hunts a hero who runs away, waits with his wounds where he loses him, and is not forgotten', () => {
    // From one half to the other he has to walk around the end of a wall: too far for anybody to follow.
    const w = lidded(1, { ai: true, walls: [[-19.5, -9, 17, -8]] });
    const he = opened(w);
    placeHero(w, 12, 0, 0);
    run(w, input(), seconds(3));
    expect(w.contract.x[0]).toBeGreaterThan(3);
    w.enemies.hp[he] = 20;
    placeHero(w, -18, -18, 0);
    run(w, input(), seconds(2));
    const { x: [x], z: [z] } = w.contract;
    expect(turns(run(w, input(), seconds(30)))).toEqual([]);
    expect([w.contract.who[0], w.enemies.life[he], w.enemies.hp[he], w.contract.x[0], w.contract.z[0]]).toEqual([he, Life.Alive, 20, x, z]);
    const at = { x: 0, z: 0 };
    expect([contractMark(w, at), at.x, at.z]).toEqual([true, x, z]);
    placeHero(w, -12, 12, 0);
    run(w, input(), seconds(3));
    expect(w.contract.x[0]).toBeLessThan(x! - 5);
  });
});

describe('Three on One Rope', () => {
  const { rope, purse } = CONTRACT;
  const [first] = rope.clock;
  /** The three at (x, z), the hero 12 m in front of them: near enough for them to be there, too far to wake them. */
  const roped = (o: ArenaOptions = {}, x = 0, z = 0): World => {
    const w = arena({ contract: contract(ContractKind.Rope, { x, z }), stats: { maxHp: 1e6 }, ...o });
    placeHero(w, x, z + 12, Math.PI);
    return w;
  };
  /** They hunt, and have climbed out of nothing: a blow counts at once. */
  const awake = (o: ArenaOptions = {}, tier = 0): World => {
    const w = roped(o);
    w.tier.index = tier;
    run(w, input(), 1);
    placeHero(w, 0, 5.5, Math.PI);
    // The ways to him are not looked up anew in every step.
    expect(turns(run(w, input(), 10))).toEqual([[Running, 0]]);
    return w;
  };
  const who = (w: World): number[] => [...w.contract.who];
  const dead = (w: World): number[] => [...w.contract.down];

  it.each([[2, 1, 1], [5, 0.7, 0.7]])('on tier %i has %f of the life of a champion and strikes with %f of his weight', (tier, life, blow) => {
    const w = awake({}, tier);
    const [i] = who(w);
    const other = spawnEnemy(w, EnemyType.Oathbound, 6, 6, Tier.Champion, 0, -1, false);
    expect(w.enemies.maxHp[i!]! / w.enemies.maxHp[other]!).toBeCloseTo(life, 4);
    expect(blowDamage(w, i!, 100) / blowDamage(w, other, 100)).toBeCloseTo(blow, 4);
  });

  it('sleeps in a triangle once the hero is near, and is gone again when he is far away', () => {
    const w = roped({}, -16, -16);
    placeHero(w, 8, 8, 0);
    run(w, input(), 5);
    expect([w.contract.bodies, w.enemies.alive]).toEqual([0, 0]);
    placeHero(w, 0, 0, 0);
    expect(turns(run(w, input(), seconds(1)))).toEqual([]);
    const e = w.enemies;
    expect(who(w).map((i) => [e.type[i], e.tier[i], e.affix[i], e.state[i]])).toEqual([EnemyType.Oathbound, EnemyType.Oathbound, EnemyType.Votary]
      .map((type, k) => [type, Tier.Champion, contract(0).gifts[k], EnemyState.Idle]));
    const [a, b, c] = who(w).map((i) => ({ x: e.x[i]!, z: e.z[i]! }));
    for (const [p, q] of [[a, b], [b, c], [c, a]]) expect(Math.hypot(p!.x - q!.x, p!.z - q!.z)).toBeCloseTo(rope.side, 4);
    expect(c!.z).toBeLessThan(a!.z);
    placeHero(w, 17, 17, 0);
    run(w, input(), 1);
    expect([w.contract.bodies, w.enemies.alive, w.contract.count, w.contract.state]).toEqual([0, 0, 0, Open]);
    placeHero(w, 0, 0, 0);
    run(w, input(), 1);
    expect(w.contract.bodies).toBe(3);
  });

  it('waits until three more bodies fit among the living', () => {
    const w = roped();
    const crowd = Array.from({ length: DIRECTOR.maxAlive - 2 }, () => dummy(w, 15, -15));
    run(w, input(), 5);
    expect(w.contract.bodies).toBe(0);
    slay(w, crowd[0]!);
    run(w, input(), 1);
    expect(w.contract.bodies).toBe(3);
  });

  it('wakes when the hero is near and the way to him not long, or by a blow from anywhere', () => {
    const w = roped();
    run(w, input(), 2);
    placeHero(w, 0, 6.1, 0);
    expect(turns(run(w, input(), 5))).toEqual([]);
    placeHero(w, 0, 5.9, 0);
    expect(only(run(w, input(), 10), Ev.Contract)).toMatchObject([{ a: ContractKind.Rope, b: Running, x: 0, z: 0 }]);

    const wall = roped({ walls: [[-19.5, 2.5, 10, 3.5]] });
    run(wall, input(), 2);
    placeHero(wall, 0, 4.5, 0);
    expect(turns(run(wall, input(), 20))).toEqual([]);

    const shot = roped({ ai: true });
    run(shot, input(), 2);
    damageEnemy(shot, who(shot)[1]!, 5, DamageType.Fire, 0, 0, 1, 0, Source.Burn);
    expect(turns(run(shot, input(), 2))).toEqual([[Running, 0]]);
    run(shot, input(), seconds(1));
    expect(who(shot).every((i) => shot.enemies.state[i] !== EnemyState.Idle)).toBe(true);

    const slain = roped();
    run(slain, input(), 2);
    slay(slain, who(slain)[0]!);
    const log = run(slain, input(), 1);
    expect([turns(log), beats(log)]).toEqual([[[Running, 0]], [[ContractBeat.Fall, 0, first]]]);
  });

  it('is kept when all three lie at the same time, and pays where the last one fell', () => {
    const w = awake();
    const [a, b, c] = who(w);
    slay(w, a!);
    const start = run(w, input(), 1);
    expect(beats(start)).toEqual([[ContractBeat.Fall, 0, first]]);
    expect([w.contract.clock, w.contract.clockMax]).toEqual([first, first]);
    run(w, input(), seconds(first / 2));
    expect(w.contract.clock).toBeCloseTo(first / 2, 5);
    slay(w, b!);
    expect(beats(run(w, input(), seconds(first / 2) - 1))).toEqual([]);
    const at = { x: w.enemies.x[c!], z: w.enemies.z[c!] };
    // In the very step in which the rope would pull.
    slay(w, c!);
    const log = [...run(w, input(), 1), ...run(w, input(), seconds(1))];
    expect(only(log, Ev.Contract)).toMatchObject([{ b: Kept, v: Purse.Full, ...at }]);
    expect(beats(log)).toEqual([]);
    expect([w.contract.owedAsh, w.contract.owedSigils, w.contract.awake, w.contract.clock, w.enemies.alive]).toEqual([purse.ash[Purse.Full], 1, 0, 0, 0]);
  });

  it('pulls up whoever falls in the very step of the pull, into one row', () => {
    const w = awake();
    const [a, b] = who(w);
    slay(w, a!);
    run(w, input(), seconds(first));
    expect([dead(w), w.contract.clock]).toEqual([[1, 0, 0], expect.closeTo(FIXED_DT, 5)]);
    // By a burst: the bodies have been filed by their places already, and he climbs out in the same step at the same spot.
    const { x, z } = w.enemies;
    spawnBurst(w, x[b!]!, z[b!]!, 0.1, 1e9, DamageType.Holy, FIXED_DT / 2, 0, Source.Burn);
    const log = run(w, input(), 1);
    expect([only(log, Ev.EnemyDeath).length, beats(log), dead(w)]).toEqual([1, [[ContractBeat.Rise, 1, 2]], [0, 0, 0]]);
    const found = new Int16Array(16);
    expect(queryEnemies(w, 0, 0, 5, found)).toBe(3);
    expect([...found.subarray(0, 3)].sort()).toEqual([...who(w)].sort());
  });

  it.each([[0, 4, 1], [3, 5, 0.7]])('pulls the fallen up on tier %i after %i s with half of their life x %d, and leaves the others alone', (tier, clock, life) => {
    const w = awake({}, tier);
    const e = w.enemies;
    const [a, b, c] = who(w);
    const full = bodyHp(EnemyType.Oathbound, Tier.Champion) * life;
    expect(e.maxHp[a!]).toBeCloseTo(full, 2);
    const seed = e.seed[a!];
    e.hp[c!] = 7;
    Object.assign(e.x, { [a!]: 3, [b!]: -4 });
    slay(w, a!);
    run(w, input(), 1);
    slay(w, b!);
    const quiet = run(w, input(), seconds(clock) - 1);
    expect([beats(quiet), dead(w)]).toEqual([[], [1, 1, 0]]);
    const log = run(w, input(), 1);
    expect(beats(log)).toEqual([[ContractBeat.Rise, 1, 2]]);
    expect(only(log, Ev.EnemySpawn).map((s) => [s.b, s.w])).toEqual([[EnemyType.Oathbound, Tier.Champion], [EnemyType.Oathbound, Tier.Champion]]);
    const up = who(w)[0]!;
    expect([e.seed[up], e.affix[up], e.state[up], e.x[up]]).toEqual([seed, contract(0).gifts[0], EnemyState.Spawn, 3]);
    expect(e.hp[up]).toBeCloseTo(full * rope.rise, 2);
    expect(e.maxHp[up]).toBeCloseTo(full, 2);
    expect([who(w)[2], e.hp[c!], dead(w), w.contract.clock, w.contract.clockMax]).toEqual([c, 7, [0, 0, 0], 0, 0]);
    // Slack until the next one falls.
    expect(beats(run(w, input(), seconds(clock + 1)))).toEqual([]);
    slay(w, c!);
    expect(beats(run(w, input(), 1))).toEqual([[ContractBeat.Fall, 1, clock]]);
    // The corpses they left behind are gone with them: nobody lies there twice.
    expect([...e.life].filter((l) => l === Life.Dying)).toHaveLength(1);
  });

  it('pays the experience and the loot of three champions once, however often the rope pulls', () => {
    const w = awake();
    const e = w.enemies;
    const log: Logged[] = [];
    const alone = 2 * ENEMIES[EnemyType.Oathbound]!.xp + ENEMIES[EnemyType.Votary]!.xp;
    for (let n = 1; n <= 10; n++) {
      slay(w, who(w)[0]!);
      slay(w, who(w)[1]!);
      log.push(...run(w, input(), seconds(first) + 1));
      expect(w.contract.count).toBe(n);
    }
    expect(w.run.xp).toBeCloseTo(2 * ENEMIES[EnemyType.Oathbound]!.xp * TIER_SCALE[Tier.Champion]!.xp, 5);
    const twice = only(log, Ev.LootDrop).length;
    for (const i of who(w)) slay(w, i);
    const last = run(w, input(), seconds(1.5));
    expect(turns(last)).toEqual([[Kept, Purse.Thin]]);
    expect(w.run.xp).toBeCloseTo(alone * TIER_SCALE[Tier.Champion]!.xp, 5);
    expect([w.run.kills, w.contract.owedSigils, w.contract.owedAsh]).toEqual([23, 0, purse.ash[Purse.Thin]]);
    // As much as two champions leave behind, not twenty.
    expect(twice).toBeLessThanOrEqual(2 * most(Tier.Champion));
    expect(e.used).toBeLessThan(10);
  });

  it('sinks when the hero falls, and sleeps whole at its place again: one rise', () => {
    const w = awake({ stats: { maxHp: 100 } });
    const e = w.enemies;
    slay(w, who(w)[0]!);
    e.hp[who(w)[1]!] = 5;
    run(w, input(), 1);
    fall(w);
    const log = run(w, input(), 1);
    expect(only(log, Ev.Contract)).toMatchObject([{ b: Open, v: 0, x: 0, z: 0 }]);
    expect([beats(log), w.contract.count, w.contract.bodies, w.contract.clock, e.alive]).toEqual([[], 1, 0, 0, 0]);
    // Nobody comes back while he lies there.
    comeBack(w, 0, 12);
    expect(w.contract.bodies).toBe(0);
    run(w, input(), 1);
    expect([w.contract.bodies, w.contract.awake, purseNow(w), dead(w)]).toEqual([3, 0, Purse.Thin, [0, 0, 0]]);
    expect(who(w).every((i) => e.hp[i] === e.maxHp[i])).toBe(true);
    // Whoever has paid does not pay again.
    const { xp } = w.run;
    slay(w, who(w)[0]!);
    expect(w.run.xp).toBe(xp);
    slay(w, who(w)[1]!);
    expect(w.run.xp).toBeGreaterThan(xp);
  });

  it('leaves a sleeping rope alone when the hero falls elsewhere', () => {
    const w = roped({ stats: { maxHp: 100 } });
    run(w, input(), 2);
    fall(w);
    expect([turns(run(w, input(), 2)), w.contract.count, w.contract.bodies]).toEqual([[], 0, 3]);
  });

  it('is lost when the great enemy rises, asleep or awake, and all three are gone', () => {
    for (const w of [roped(), awake()]) {
      run(w, input(), 1);
      greatEnemyRises(w);
      expect(turns(run(w, input(), 2))).toEqual([[Lost, ContractEnd.GreatEnemy]]);
      expect([w.enemies.alive, contractMark(w, { x: 0, z: 0 })]).toEqual([0, false]);
    }
  });

  it('takes another row when somebody has that of the corpse, and lets the stranger live', () => {
    const w = awake();
    const e = w.enemies;
    const [a] = who(w);
    slay(w, a!);
    run(w, input(), seconds(1.5));
    // No free row left: the next one who comes takes that of the oldest corpse.
    while (e.used < e.cap) dummy(w, 15, -15);
    const thief = dummy(w, 15, -15);
    expect(thief).toBe(a);
    run(w, input(), 1);
    expect([who(w)[0], dead(w)[0]]).toEqual([-1, 1]);
    // One stranger makes room, and the thief keeps his place.
    slay(w, e.cap - 1);
    expect(beats(run(w, input(), seconds(first)))).toEqual([[ContractBeat.Rise, 1, 1]]);
    expect(e.life[thief]).toBe(Life.Alive);
    expect(who(w)[0]).not.toBe(thief);
    expect(e.x[who(w)[0]!]).toBe(w.contract.x[0]);
  });

  it('keeps whoever finds no free row down until there is one, and pulls once', () => {
    /** Somebody else has the row of the k-th, every other row is full, and the rope has pulled. */
    const waiting = (k = 0): { w: World; thief: number } => {
      const w = awake();
      slay(w, who(w)[k]!);
      run(w, input(), seconds(1.5));
      while (w.enemies.used < w.enemies.cap) dummy(w, 15, -15);
      const thief = dummy(w, 15, -15);
      const log = run(w, input(), seconds(first + 1));
      expect([beats(log), who(w)[k], w.contract.count, w.contract.clock]).toEqual([[[ContractBeat.Rise, 1, 1]], -1, 1, 0]);
      return { w, thief };
    };
    const { w, thief } = waiting();
    slay(w, thief);
    expect(beats(run(w, input(), seconds(1.1)))).toEqual([]);
    expect([who(w)[0], dead(w)]).toEqual([thief, [0, 0, 0]]);

    // Out of the row of another of the three, and struck down again before anybody has looked: both lie.
    const { w: full } = waiting(1);
    const [row] = who(full);
    slay(full, row!);
    run(full, input(), seconds(1) + 1);
    expect(who(full).slice(0, 2)).toEqual([-1, row]);
    slay(full, row!);
    slay(full, who(full)[2]!);
    expect(turns(run(full, input(), 1))).toEqual([[Kept, Purse.Thin]]);

    // Whoever still waits below lies as well.
    const { w: late } = waiting();
    slay(late, who(late)[1]!);
    slay(late, who(late)[2]!);
    expect(turns(run(late, input(), 1))).toEqual([[Kept, Purse.Thin]]);
  });

  it('pulls on while the hero is away, stays awake and is not forgotten', () => {
    const w = awake({}, 0);
    slay(w, who(w)[0]!);
    run(w, input(), 1);
    w.contract.x[1] = 0;
    placeHero(w, 19, 19, 0);
    w.level.contract!.x = w.level.contract!.z = -19;
    const log = run(w, input(), seconds(first + 5));
    expect([beats(log), turns(log)]).toEqual([[[ContractBeat.Rise, 1, 1]], []]);
    expect([w.contract.bodies, w.contract.awake, w.enemies.alive]).toEqual([3, 1, 3]);
  });

  it('climbs out on open ground beside a wall or a pit he was pushed into', () => {
    const w = awake({ walls: [[4, -3, 6, 3]], low: [[-6, -3, -4, 3]] });
    const e = w.enemies;
    const [a, b] = who(w);
    e.x[a!] = 4.2;
    e.x[b!] = -4.2;
    slay(w, a!);
    slay(w, b!);
    run(w, input(), seconds(first) + 2);
    for (const k of [0, 1]) {
      const i = who(w)[k]!;
      expect([e.life[i], isOpen(w.nav, e.x[i]!, e.z[i]!, e.radius[i]!)]).toEqual([Life.Alive, true]);
      expect(Math.abs(e.x[i]!)).toBeLessThan(4);
      expect(Math.abs(e.x[i]!)).toBeGreaterThan(2.5);
    }
  });

  it('marks the first of them who stands once they hunt', () => {
    const w = roped();
    const at = { x: 0, z: 0 };
    expect([contractMark(w, at), at]).toEqual([true, { x: 0, z: 0 }]);
    run(w, input(), 1);
    placeHero(w, 0, 5, 0);
    run(w, input(), 10);
    slay(w, who(w)[0]!);
    run(w, input(), 1);
    expect([contractMark(w, at), at]).toEqual([true, { x: w.contract.x[1], z: w.contract.z[1] }]);
  });
});

describe('An Open Grave', () => {
  const { grave, purse } = CONTRACT;
  const FROM = { x: 0, z: -9 };
  /** The grave in the middle, he asleep 9 m behind it, the hero too far away to wake him. */
  const dug = (o: ArenaOptions = {}): World => {
    const w = arena({ contract: contract(ContractKind.Grave, { from: FROM }), stats: { maxHp: 1e6 }, ...o });
    placeHero(w, 0, 3, Math.PI);
    return w;
  };
  const awake = (o: ArenaOptions = {}, tier = 0): World => {
    const w = dug(o);
    w.tier.index = tier;
    run(w, input(), 1);
    placeHero(w, 0, FROM.z + 5.5, Math.PI);
    expect(turns(run(w, input(), 10))).toEqual([[Running, 0]]);
    return w;
  };
  const him = (w: World): number => w.contract.who[0]!;
  /** He falls `off` metres from the middle of the grave. */
  const fallsAt = (w: World, off: number): Logged[] => {
    w.enemies.x[him(w)] = 0;
    w.enemies.z[him(w)] = -off;
    // The contract has seen him there before the blow.
    const log = run(w, input(), 1);
    slay(w, him(w));
    return [...log, ...run(w, input(), 1)];
  };

  it.each([[0, 0.8, 0.8], [3, 0.7, 0.6], [5, 0.6, 0.5]])('on tier %i the Hauler is a champion without gifts, with %f of his life and %f of his weight', (tier, life, blow) => {
    const w = awake({}, tier);
    const e = w.enemies;
    const i = him(w);
    const other = spawnEnemy(w, EnemyType.Hauler, 8, 8, Tier.Champion, 0, -1, false);
    expect([e.type[i], e.tier[i], e.affix[i], w.contract.bodies]).toEqual([EnemyType.Hauler, Tier.Champion, 0, 1]);
    expect(e.maxHp[i]! / e.maxHp[other]!).toBeCloseTo(life, 4);
    expect(blowDamage(w, i, 100) / blowDamage(w, other, 100)).toBeCloseTo(blow, 4);
  });

  it('sleeps away from the grave, walks slower than others of his kind, and wakes when the hero is near', () => {
    const w = dug();
    expect(turns(run(w, input(), seconds(1)))).toEqual([]);
    expect([w.enemies.x[him(w)], w.enemies.z[him(w)], w.enemies.state[him(w)]]).toEqual([FROM.x, FROM.z, EnemyState.Idle]);
    /** Metres a second at which he walks towards a hero far away, once he is on his way. */
    const pace = (world: World, i: number): number => {
      placeHero(world, 0, 18, Math.PI);
      world.enemies.x[i] = 0;
      world.enemies.z[i] = -12;
      // Not in the middle of a charge that he began before.
      world.enemies.state[i] = EnemyState.Chase;
      run(world, input(), seconds(2));
      const z = world.enemies.z[i]!;
      run(world, input(), seconds(1));
      return world.enemies.z[i]! - z;
    };
    const his = awake({ ai: true });
    const free = arena({ ai: true, stats: { maxHp: 1e6 } });
    const other = spawnEnemy(free, EnemyType.Hauler, 0, -12, Tier.Champion, 0, -1, true);
    run(free, input(), seconds(3));
    // Everybody has a pace of his own; here they share it.
    his.enemies.seed[him(his)] = free.enemies.seed[other]!;
    expect(Math.abs(pace(his, him(his)) / pace(free, other) - grave.pace)).toBeLessThan(0.03);
  });

  it('comes to the grave also when the hero stands behind it, where he himself does not fit', () => {
    for (const [seed, tier] of [[79, 1], [165, 3], [349, 1], [359, 5]] as const) {
      const level = { ...generateDungeon(seed, tier), spawns: [] };
      const g = level.contract!;
      expect([seed, g.kind]).toEqual([seed, ContractKind.Grave]);
      const way = Math.hypot(g.x - g.from!.x, g.z - g.from!.z);
      const [ux, uz] = [(g.x - g.from!.x) / way, (g.z - g.from!.z) / way];
      const w = createWorld(level, Object.assign(createStats(), { maxHp: 1e9 }), seed);
      w.tier.index = tier;
      placeHero(w, g.from!.x + ux * 5, g.from!.z + uz * 5, 0);
      run(w, input(), seconds(0.5));
      expect([seed, w.contract.state]).toEqual([seed, Running]);
      placeHero(w, g.x + ux * 2, g.z + uz * 2, 0);
      let came = false;
      run(w, input(), seconds(15), () => { came ||= inGrave(w); });
      expect([seed, came]).toEqual([seed, true]);
    }
  });

  it('is kept when he falls within the ring, and only there', () => {
    for (const off of [0, grave.reach - 0.1]) {
      const w = awake();
      expect(turns(fallsAt(w, off))).toEqual([[Kept, Purse.Full]]);
      expect([w.contract.owedAsh, w.contract.owedSigils, w.enemies.alive]).toEqual([purse.ash[Purse.Full], 1, 0]);
    }
    const w = awake();
    expect(inGrave(w)).toBe(false);
    const log = fallsAt(w, grave.reach + 0.1);
    expect([turns(log), beats(log)]).toEqual([[], [[ContractBeat.Fall, 0, expect.closeTo(grave.clock, 5)]]]);
  });

  it('gets up again where he fell with part of his life, twice; the purse grows thin, and the third fall is the last', () => {
    const w = awake();
    const e = w.enemies;
    const full = e.maxHp[him(w)]!;
    for (let n = 1; n <= grave.rises; n++) {
      fallsAt(w, 6);
      expect(beats(run(w, input(), seconds(grave.clock) - 1))).toEqual([]);
      expect(beats(run(w, input(), 2))).toEqual([[ContractBeat.Rise, n, 1]]);
      expect([e.hp[him(w)], e.maxHp[him(w)]]).toEqual([expect.closeTo(full * grave.rise, 2), expect.closeTo(full, 2)]);
      expect([e.x[him(w)], e.z[him(w)], purseNow(w)]).toEqual([0, -6, Purse.Thin]);
      run(w, input(), seconds(2));
    }
    expect(w.run.xp, 'paid once').toBeCloseTo(ENEMIES[EnemyType.Hauler]!.xp * TIER_SCALE[Tier.Champion]!.xp, 5);
    const late = awake();
    late.contract.count = grave.rises;
    expect(turns(fallsAt(late, 2)), 'the last time he can still be buried').toEqual([[Kept, Purse.Thin]]);
    expect(turns(fallsAt(w, 6))).toEqual([[Lost, ContractEnd.Astray]]);
    expect([w.enemies.alive, w.contract.owedAsh]).toEqual([0, 0]);
  });

  it('sleeps whole at his place again when the hero falls, for a thin purse', () => {
    const w = awake({ stats: { maxHp: 100 } });
    w.enemies.hp[him(w)] = 5;
    fall(w);
    expect(turns(run(w, input(), 1))).toEqual([[Open, 0]]);
    comeBack(w, 0, 3);
    run(w, input(), 1);
    const i = him(w);
    expect([w.contract.awake, w.enemies.z[i], w.enemies.hp[i]! / w.enemies.maxHp[i]!, purseNow(w)]).toEqual([0, FROM.z, 1, Purse.Thin]);
  });

  it('is lost when the great enemy rises, and marks first him and then the grave', () => {
    const w = dug();
    const at = { x: 0, z: 0 };
    run(w, input(), 1);
    expect([contractMark(w, at), at]).toEqual([true, FROM]);
    const hunts = awake();
    expect([contractMark(hunts, at), at]).toEqual([true, { x: 0, z: 0 }]);
    for (const world of [w, hunts]) {
      greatEnemyRises(world);
      expect(turns(run(world, input(), 2))).toEqual([[Lost, ContractEnd.GreatEnemy]]);
      expect([world.enemies.alive, contractMark(world, at)]).toEqual([0, false]);
    }
  });
});

describe('a contract that is over', () => {
  /** Kept or lost before the great enemy rises, by kind. */
  const ended = (kind: number, how: number): World => {
    const w = arena({ contract: contract(kind, { every: kind === ContractKind.Lid ? 1 : 0, from: { x: 0, z: -4 } }), stats: { maxHp: 1e6 } });
    placeHero(w, 0, 3, Math.PI);
    w.contract.state = how;
    return w;
  };
  it.each([[ContractKind.Toll, Kept], [ContractKind.Lid, Kept], [ContractKind.Rope, Kept], [ContractKind.Grave, Kept], [ContractKind.Toll, Lost], [ContractKind.Lid, Lost], [ContractKind.Rope, Lost], [ContractKind.Grave, Lost]])('of kind %i in state %i stays as it is: nobody comes, nothing is paid, and the great enemy rises', (kind, how) => {
    const w = ended(kind, how);
    openLid(w);
    const log = run(w, input(), seconds(1));
    greatEnemyRises(w);
    log.push(...run(w, input(), seconds(1)));
    fall(w);
    log.push(...run(w, input(), 2));
    expect([turns(log), beats(log), paid(log), w.enemies.alive, w.contract.state]).toEqual([[], [], [], 0, how]);
    expect([canOpenLid(w), contractMark(w, { x: 0, z: 0 })]).toEqual([false, false]);
  });
});
