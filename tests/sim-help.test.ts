import { describe, expect, it } from 'vitest';
import type { GameSettings } from '@/game/api';
import { Ev, HitFlag } from '@/game/core/events';
import { ClassId, DamageType, Slot } from '@/game/core/ids';
import { giveHelp, paceOf } from '@/game/help';
import { damageHero } from '@/game/sim/combat';
import { HELP, HERO, SKILLS } from '@/game/sim/tuning';
import type { HeroInput, World } from '@/game/sim/world';
import { createProfile } from '@/game/systems/profile';
import { SkillMod } from '@/game/systems/skill-tree';
import { arena, bit, dummy, input, only, press, run, seconds, type ArenaOptions } from './sim-arena';
import { Play } from './sim-play';

/** Everything asked for at once. */
const ALL: Partial<GameSettings> = { gameSpeed: 0.7, damageTaken: 0.4, selfPotion: true, aimLeans: true };
const settings = (patch: Partial<GameSettings> = {}): GameSettings => ({ ...createProfile().settings, ...patch });
const NEUTRAL = { damage: 1, potions: false, aim: false };
const both = [['Penitent', ClassId.Penitent], ['Rimebinder', ClassId.Rimebinder]] as const;

describe('from the settings to the rules', () => {
  it('asks for nothing by itself', () => {
    const w = arena();
    expect(w.help).toEqual(NEUTRAL);
    giveHelp(w, settings(), false, false);
    expect(w.help).toEqual(NEUTRAL);
    expect(paceOf(settings(), false)).toBe(1);
  });

  it('hands over each thing for itself', () => {
    const w = arena();
    giveHelp(w, settings({ damageTaken: 0.6 }), false, false);
    expect(w.help).toEqual({ ...NEUTRAL, damage: 0.6 });
    giveHelp(w, settings({ selfPotion: true }), false, false);
    expect(w.help).toEqual({ ...NEUTRAL, potions: true });
    giveHelp(w, settings({ aimLeans: true }), false, false);
    expect(w.help).toEqual({ ...NEUTRAL, aim: true });
    expect(paceOf(settings({ gameSpeed: 0.7 }), false)).toBe(0.7);
  });

  it('leaves the gamepad the aim it has', () => {
    const w = arena();
    giveHelp(w, settings(ALL), false, true);
    expect(w.help).toEqual({ damage: 0.4, potions: true, aim: false });
  });

  it('rests in the descent that is the same for everyone', () => {
    const w = arena();
    giveHelp(w, settings(ALL), true, false);
    expect(w.help).toEqual(NEUTRAL);
    expect(paceOf(settings(ALL), true)).toBe(1);
  });

  /** All that happens in the first minute of an undervault, and where everybody stands then. */
  const minute = (s: GameSettings | null, daily: boolean): number[] => {
    const play = new Play({ kind: 'dungeon', tier: 1, seed: 3 });
    const told: number[] = [];
    for (let k = 0; k < seconds(60); k++) {
      if (s) giveHelp(play.w, s, daily, false);
      play.step(({ events: { items, count } }) => { for (const e of items.slice(0, count)) told.push(e.type, e.a, e.b, e.x, e.z, e.v, e.w); });
    }
    return [...told, play.w.hero.x, play.w.hero.z, play.w.hero.hp, ...play.w.enemies.x, ...play.w.enemies.hp];
  };
  it('changes no step of a fight while it is neutral or rests', () => {
    const plain = minute(null, false);
    expect(plain.length).toBeGreaterThan(5000);
    expect(minute(settings(), false)).toEqual(plain);
    expect(minute(settings(ALL), true)).toEqual(plain);
    expect(minute(settings(ALL), false)).not.toEqual(plain);
  }, 30_000);
});

describe('damage taken', () => {
  const struck = (share: number, barrier: number, dtype: number = DamageType.Physical): World => {
    const w = arena({ stats: { damageReduction: 0.25, resist: 0.2 } });
    w.help.damage = share;
    w.hero.barrier = barrier;
    damageHero(w, 40, -1, 0, dtype);
    return w;
  };
  const lost = (w: World): number => w.stats.maxHp - w.hero.hp;

  it('takes its share of every blow, after armour and resistance', () => {
    expect(lost(struck(1, 0))).toBeCloseTo(30);
    expect(lost(struck(0.4, 0))).toBeCloseTo(12);
    expect(lost(struck(0.4, 0, DamageType.Fire))).toBeCloseTo(9.6);
    expect(struck(0.4, 0).run.taken).toBeCloseTo(12);
  });

  it('does so before the barrier, which holds longer then', () => {
    const w = struck(0.4, 20);
    expect([lost(w), w.hero.barrier]).toEqual([0, 8]);
    expect(w.events.count).toBeGreaterThan(0);
  });

  it('counts for what goes on burning as well', () => {
    const w = arena();
    w.help.damage = 0.5;
    damageHero(w, 20, -1, HitFlag.Dot, DamageType.Fire);
    expect(lost(w)).toBeCloseTo(10 * (1 - w.stats.resist));
  });
});

describe('potions that drink themselves', () => {
  const hurt = (share: number, asked = true): World => {
    const w = arena();
    w.help.potions = asked;
    w.hero.hp = w.stats.maxHp * share;
    return w;
  };
  const still = input();

  it('are drunk as soon as life falls under a third, and only then', () => {
    const w = hurt(HELP.drinkBelow - 0.01);
    const charges = w.hero.charges[Slot.Potion]!;
    expect(only(run(w, still, 1), Ev.Potion)).toHaveLength(1);
    expect([w.hero.charges[Slot.Potion], w.hero.cooldown[Slot.Potion]! > 0, w.run.potions]).toEqual([charges - 1, true, 1]);
    for (const not of [hurt(HELP.drinkBelow + 0.01), hurt(0.1, false)]) expect(only(run(not, still, seconds(1)), Ev.Potion)).toHaveLength(0);
  });

  it('heal as much as one drunk by hand', () => {
    const own = hurt(0.2);
    const hand = hurt(0.2, false);
    run(own, still, seconds(HERO.potionTime + 0.1));
    run(hand, press(Slot.Potion), seconds(HERO.potionTime + 0.1));
    expect(own.hero.hp).toBe(hand.hero.hp);
    expect(own.hero.hp).toBeGreaterThan(own.stats.maxHp * 0.4);
  });

  it('wait for the next one to be ready, and say nothing when the belt is empty', () => {
    const w = hurt(0.1);
    w.stats.potionHeal = 0;
    const log = run(w, still, seconds(HERO.potionCooldown * 1.5));
    const [first, second, third] = only(log, Ev.Potion);
    expect(second!.step - first!.step).toBeGreaterThanOrEqual(seconds(HERO.potionCooldown));
    expect(third).toBeUndefined();
    w.hero.charges[Slot.Potion] = 0;
    const empty = run(w, still, seconds(3));
    expect([only(empty, Ev.Potion), only(empty, Ev.SkillDenied)]).toEqual([[], []]);
  });

  it('do nothing for the dead', () => {
    const w = hurt(0.5);
    damageHero(w, 1e6, -1, 0);
    expect(only(run(w, still, 30), Ev.Potion)).toHaveLength(0);
  });
});

describe('an aim that leans', () => {
  /** He aims at (0, 5). Who was struck by one cast of a skill, one enemy for each place. */
  const struck = (o: ArenaOptions & { at: [number, number][]; slot?: number; aim?: boolean; combo?: number }, patch: Partial<HeroInput> = {}): number[] => {
    const w = arena(o);
    w.help.aim = o.aim ?? true;
    w.hero.combo = o.combo ?? 0;
    w.hero.comboT = 1;
    const foes = o.at.map(([x, z]) => dummy(w, x, z));
    const { hoverEnemy, ...rest } = patch;
    const inp = press(o.slot ?? Slot.Basic, { clickMove: false, ...rest, hoverEnemy: hoverEnemy === undefined ? -1 : foes[hoverEnemy]! });
    const hits = new Set(only(run(w, inp, seconds(1.4)), Ev.EnemyHit).map((e) => e.a));
    return foes.map((_, k) => k).filter((k) => hits.has(foes[k]!));
  };
  /** A place `deg` degrees beside the aim, `d` metres away. */
  const beside = (deg: number, d: number): [number, number] => [Math.sin((deg * Math.PI) / 180) * d, Math.cos((deg * Math.PI) / 180) * d];

  it.each([
    ['Penance', ClassId.Penitent, Slot.Basic, beside(98, 2.2)], ['Cinder Cleave', ClassId.Penitent, Slot.Core, beside(80, 4)],
    ['Rime Shards', ClassId.Rimebinder, Slot.Basic, beside(-25, 5)], ['Hollow Star', ClassId.Rimebinder, Slot.Core, beside(28, 4.5)],
  ] as const)('%s turns to the one it would miss', (_, classId, slot, place) => {
    expect(struck({ classId, slot, at: [place], aim: false })).toEqual([]);
    expect(struck({ classId, slot, at: [place] })).toEqual([0]);
  });

  it('takes the one nearest to the aim, not the one nearest to the hero', () => {
    expect(struck({ classId: ClassId.Rimebinder, at: [beside(28, 3), beside(-15, 4.5)] })).toEqual([1]);
  });

  it.each([
    ['behind him', ClassId.Penitent, beside(170, 2)], ['out of reach', ClassId.Penitent, beside(90, 4)],
    ['too far beside the aim', ClassId.Rimebinder, beside(50, 5)], ['where the picture has ended', ClassId.Rimebinder, beside(25, 9)],
  ] as const)('lets the one go who stands %s', (_, classId, place) => {
    expect(struck({ classId, at: [place] })).toEqual([]);
  });

  it('does not see through a wall', () => {
    const o = { classId: ClassId.Rimebinder, at: [beside(25, 5)] };
    expect(struck(o)).toEqual([0]);
    expect(struck({ ...o, walls: [[1, 3, 3, 3.5]] })).toEqual([]);
  });

  it('is the cursor as soon as somebody stands there', () => {
    expect(struck({ classId: ClassId.Rimebinder, at: [[0, 4.5], beside(20, 3)] })).toEqual([0]);
    expect(struck({ classId: ClassId.Rimebinder, at: [beside(140, 4), beside(20, 3)] }, { hoverEnemy: 0 })).toEqual([0]);
    expect(struck({ at: [beside(60, 2), beside(-98, 2)] })).toEqual([0]);
  });

  it('is the cursor for one who stands a step ahead, and for a shard beside the middle one', () => {
    // The lunge brings the first in reach.
    expect(struck({ at: [[0, 3.5], beside(95, 2)] })).toEqual([0]);
    const split = { classId: ClassId.Rimebinder, mods: { [Slot.Basic]: SkillMod.splitShards } };
    expect(struck({ ...split, at: [beside(6.5, 4.7), beside(-6.5, 4.7)] })).toEqual([0, 1]);
  });

  it('knows that the last blow of Penance reaches round him, from a step ahead', () => {
    const combo = SKILLS[ClassId.Penitent]![Slot.Basic]!.steps.length - 1;
    expect(struck({ combo, at: [beside(95, 2.2), beside(-95, 2.2)] })).toEqual([0, 1]);
    const behind = { combo, at: [beside(100, 2), beside(-102, 2)] };
    expect(struck({ ...behind, aim: false })).toEqual([]);
    expect(struck(behind)).toEqual([0]);
  });

  it('is the cursor for a star that bursts between two, or whose twin finds somebody', () => {
    const star = { classId: ClassId.Rimebinder, slot: Slot.Core };
    expect(struck({ ...star, at: [[1.6, -5.2], [-1.6, -5.2]] }, { aimZ: -4 })).toEqual([0, 1]);
    expect(struck({ ...star, stats: { areaSize: 1.5 }, at: [[1.6, 4], [-1.6, 4]] })).toEqual([0, 1]);
    expect(struck({ ...star, mods: { [Slot.Core]: SkillMod.twinStar }, at: [beside(18, 4.5), beside(-15, 4.5)] }, { aimZ: 4 })).toContain(0);
  });

  it('is the cursor for the wave that the last blow of Penance sends ahead', () => {
    const combo = SKILLS[ClassId.Penitent]![Slot.Basic]!.steps.length - 1;
    const o = { combo, at: [[0, 4.7], beside(-103, 2.5)] as [number, number][] };
    expect(struck({ ...o, mods: { [Slot.Basic]: SkillMod.thirdHitWave } })).toEqual([0]);
    expect(struck(o)).toEqual([1]);
  });

  it('turns the hero no farther for the last blow of a combo than for the others', () => {
    for (const combo of [0, 1, 2]) expect(struck({ combo, at: [beside(130, 2.4)] }), `blow ${combo}`).toEqual([]);
  });

  it('is the cursor when an urn stands there, if the blow can reach it', () => {
    const broken = (classId: number, far: number): [urn: boolean, foe: boolean] => {
      const w = arena({ classId, breakables: [{ kind: 0, x: 0, z: far, rotY: 0 }] });
      w.help.aim = true;
      dummy(w, ...beside(classId === ClassId.Penitent ? 95 : 25, classId === ClassId.Penitent ? 2.2 : 4.5));
      const log = run(w, press(Slot.Basic, { clickMove: false, aimZ: far }), seconds(1));
      return [only(log, Ev.Break).length > 0, only(log, Ev.EnemyHit).length > 0];
    };
    expect(broken(ClassId.Penitent, 2)).toEqual([true, false]);
    expect(broken(ClassId.Penitent, 4.5)).toEqual([false, true]);
    expect(broken(ClassId.Rimebinder, 4)).toEqual([true, false]);
  });

  it.each(both)('%s: wakes a skill that one press keeps on, when somebody stands beside the aim', (_, classId) => {
    const blows = (aim: boolean): number => {
      const w = arena({ classId });
      w.help.aim = aim;
      dummy(w, ...(classId === ClassId.Penitent ? beside(95, 2.2) : beside(28, 4.5)));
      return only(run(w, input({ held: bit(Slot.Basic), stays: true, clickMove: false }), seconds(1.5)), Ev.SkillCast, Slot.Basic).length;
    };
    expect(blows(false)).toBe(0);
    expect(blows(true)).toBeGreaterThan(1);
  });
});
