import { beforeAll, describe, expect, it } from 'vitest';
import { FIXED_DT } from '@/game/core/constants';
import { Anim, ClassId, EnemyState, EnemyType, HeroState, Life, Slot, Status, Tier } from '@/game/core/ids';
import { runDetail } from '@/game/run-detail';
import { RunRules } from '@/game/run-rules';
import { canPay, damageEnemy } from '@/game/sim/combat';
import { createWorld } from '@/game/sim/create';
import { createDirector } from '@/game/sim/director';
import { changeClass, LmbMode, resetHero } from '@/game/sim/hero';
import { Source } from '@/game/sim/ledger';
import { stepWorld } from '@/game/sim/step';
import { YARD } from '@/game/sim/tuning';
import { createInput, type HeroInput, type World } from '@/game/sim/world';
import { beforeThen, counts, lately, openYard, nowThen, outgrew, sinceFirst, Tally, trialSeconds } from '@/game/sim/yard';
import { EquipSlot, type Profile } from '@/game/systems/items';
import { buildYard } from '@/game/systems/levels/yard';
import { createProfile } from '@/game/systems/profile';
import { SetId } from '@/game/systems/item-sets';
import { createStats, type HeroStats } from '@/game/systems/stats';
import { computeStats } from '@/game/systems/stats-compute';
import { applyDifficulty } from '@/game/systems/tiers';
import { typicalHero } from './systems-balance-model';

interface Visit { w: World; p: Profile; stats: HeroStats; rules: RunRules; input: HeroInput }
/** As Game.build makes it. */
function visit(p: Profile = createProfile(), { tier = 0, seed = 5, dice }: { tier?: number; seed?: number; dice?: number } = {}): Visit {
  const stats = createStats();
  computeStats(p, stats);
  const level = buildYard();
  const w = createWorld(level, stats, seed);
  w.director = createDirector(level, 'yard');
  w.hero.classId = p.classId;
  applyDifficulty(w.tier, tier, p.level, 0);
  resetHero(w);
  openYard(w, dice);
  return { w, p, stats, rules: new RunRules(w, p, { kind: 'yard', tier }), input: createInput() };
}

const ORDER = [Slot.Ultimate, Slot.Tactical, Slot.Guard, Slot.Swap, Slot.Core] as const;
/** A hero who uses whatever is ready and never stops. `idle`: he stands there and does nothing. */
function play({ w, rules, input }: Visit, seconds: number, { idle = false, each }: { idle?: boolean; each?: (w: World) => void } = {}): void {
  let before = 0;
  for (let s = 0; s < Math.round(seconds / FIXED_DT); s++) {
    const h = w.hero;
    input.aimX = YARD.x;
    input.aimZ = YARD.z;
    input.stand = true;
    input.hoverEnemy = 0;
    const next = ORDER.find((slot) => h.cooldown[slot] === 0 && canPay(w, slot));
    input.held = idle ? 0 : 1 << Slot.Basic;
    // A held button only goes on with what a press began, and a break or a new trial ends that.
    const begins = !(before & (1 << Slot.Basic)) || h.lmb === LmbMode.None;
    before = input.held;
    input.pressed = idle ? 0 : next !== undefined ? 1 << next : begins ? 1 << Slot.Basic : 0;
    input.interact = false;
    stepWorld(w, input, FIXED_DT);
    rules.settle();
    each?.(w);
    w.events.clear();
  }
}
/** He stands where his weapon reaches. */
function near(v: Visit): Visit {
  const { hero: h } = v.w;
  h.x = h.px = YARD.x;
  h.z = h.pz = YARD.z + (v.p.classId === ClassId.Penitent ? 1.6 : 5);
  return v;
}
const begin = (v: Visit): void => {
  v.w.yard.due = 1;
  play(v, FIXED_DT, { idle: true });
};
const puppets = (w: World): number[] => Array.from(w.enemies.life.keys()).filter((i) => w.enemies.life[i] === Life.Alive);

describe('the puppet', () => {
  it('hangs alone in the middle, or with six small ones around it', () => {
    const v = visit();
    expect(puppets(v.w).map((i) => [v.w.enemies.type[i], v.w.enemies.tier[i]])).toEqual([[EnemyType.Puppet, Tier.Elite]]);
    v.w.yard.wanted = 1;
    begin(v);
    const { enemies: e } = v.w;
    expect(puppets(v.w)).toHaveLength(7);
    expect(puppets(v.w).filter((i) => e.tier[i] === Tier.Normal && Math.abs(Math.hypot(e.x[i]! - YARD.x, e.z[i]! - YARD.z) - YARD.ring) < 0.01)).toHaveLength(6);
  });

  it.each([ClassId.Penitent, ClassId.Rimebinder])('never runs out on the highest difficulty at level 50, and never strikes back: class %i', (classId) => {
    const v = near(visit(typicalHero(50, classId, 5, 3, 14).profile, { tier: 5 }));
    v.w.yard.wanted = 1;
    begin(v);
    const life = puppets(v.w).map((i) => v.w.enemies.maxHp[i]!);
    const states = new Set<number>();
    play(v, 60, { each: (w) => puppets(w).forEach((i) => states.add(w.enemies.state[i]!)) });
    const { w } = v;
    expect(w.run.damage).toBeGreaterThan(life[0]! * 3);
    expect(puppets(w).map((i) => w.enemies.hp[i])).toEqual(life);
    expect(w.run.kills).toBe(0);
    expect([...states].filter((s) => s !== EnemyState.Idle && s !== EnemyState.Hit && s !== EnemyState.Stun)).toEqual([]);
    expect([w.hero.hp, w.run.taken, w.hero.dead, w.run.deaths]).toEqual([v.stats.maxHp, 0, 0, 0]);
  });

  it('hangs still until it is struck, swings, and comes to rest', () => {
    const v = visit();
    const states = new Set<number>();
    const watch = (w: World): void => void states.add(w.enemies.state[0]!);
    play(v, 2, { idle: true, each: watch });
    expect([...states]).toEqual([EnemyState.Idle]);
    damageEnemy(v.w, 0, 50, 0, 0, 1, 0, 0, 0);
    play(v, 0.3, { idle: true });
    expect([v.w.enemies.state[0], v.w.enemies.anim[0]]).toEqual([EnemyState.Hit, Anim.Hit]);
    play(v, 1, { idle: true });
    expect(v.w.enemies.state[0]).toBe(EnemyState.Idle);
  });

  it('takes the whole of a blow that is larger than its life', () => {
    const { w } = visit();
    const more = w.enemies.maxHp[0]! * 50;
    expect(damageEnemy(w, 0, more, 0, 0, 1, 0, 9, 0)).toBe(more);
    expect([w.run.damage, w.run.maxHit, w.enemies.hp[0]]).toEqual([more, more, w.enemies.maxHp[0]]);
  });

  it('stays in its place, and is chilled, frozen and staggered like an elite', () => {
    const v = near(visit(typicalHero(30, ClassId.Rimebinder, 2, 4).profile, { tier: 2 }));
    const seen = { stagger: 0, chill: 0, freeze: 0, stun: 0 };
    play(v, 30, { each: ({ enemies: e }) => {
      seen.stagger ||= e.status[0]! & Status.Staggered;
      seen.chill ||= e.chill[0]!;
      seen.freeze ||= e.freeze[0]!;
      seen.stun ||= e.stun[0]!;
    } });
    expect([v.w.enemies.x[0], v.w.enemies.z[0]]).toEqual([YARD.x, YARD.z]);
    expect(Object.values(seen).every((n) => n > 0), JSON.stringify(seen)).toBe(true);
  });
});

describe('the yard gives nothing', () => {
  it('no experience, gold, ash, item or potion, and leaves no trace in the records', () => {
    const p = typicalHero(20, ClassId.Penitent, 0, 2).profile;
    const was = JSON.stringify(p);
    const v = near(visit(p));
    play(v, 40);
    expect([v.w.run.xp, v.w.run.gold, v.w.loot.used, v.w.director.victory, v.w.director.over]).toEqual([0, 0, 0, 0, 0]);
    expect(v.w.director.goal.every((n) => n === 0)).toBe(true);
    // Even a kill, which cannot happen, would not be written down.
    v.w.run.kills = 3;
    v.rules.leave();
    expect(v.rules.ending(99, true)).toBeNull();
    expect(JSON.stringify(p)).toBe(was);
  });

  it('has nothing that breaks or opens, and a way back', () => {
    const level = buildYard();
    expect([level.breakables.length, level.spawns.length, level.gates.length, level.boss]).toEqual([0, 0, 0, null]);
    expect(level.stations.map((s) => s.kind).sort()).toEqual(['stash', 'waypoint']);
  });
});

describe('the tally', () => {
  let long: Visit;
  beforeAll(() => {
    long = near(visit(typicalHero(30, ClassId.Penitent, 2, 1).profile, { tier: 2 }));
    play(long, 30);
  });

  it('gives the same number for the same seed, and another one for other dice', () => {
    const again = near(visit(typicalHero(30, ClassId.Penitent, 2, 1).profile, { tier: 2, seed: 99 }));
    play(again, 30);
    expect(sinceFirst(again.w)).toBe(sinceFirst(long.w));
    expect(trialSeconds(again.w)).toBe(trialSeconds(long.w));
    const other = near(visit(typicalHero(30, ClassId.Penitent, 2, 1).profile, { tier: 2, dice: 77 }));
    play(other, 30);
    expect(sinceFirst(other.w)).not.toBe(sinceFirst(long.w));
    // Luck decides little over half a minute.
    expect(sinceFirst(other.w) / sinceFirst(long.w)).toBeGreaterThan(0.85);
    expect(sinceFirst(other.w) / sinceFirst(long.w)).toBeLessThan(1.15);
  });

  it('gives the same number when he begins anew', () => {
    const v = near(visit(typicalHero(30, ClassId.Penitent, 2, 1).profile, { tier: 2 }));
    play(v, 17);
    begin(v);
    near(v);
    v.w.hero.yaw = visit().w.hero.yaw;
    play(v, 30);
    expect(sinceFirst(v.w) / sinceFirst(long.w)).toBeCloseTo(1, 1);
  });

  it('is the same on every difficulty, as the page of the roads says', () => {
    for (const tier of [0, 5]) {
      const v = near(visit(typicalHero(30, ClassId.Penitent, 2, 1).profile, { tier }));
      play(v, 30);
      expect(sinceFirst(v.w) / sinceFirst(long.w), `difficulty ${tier}`).toBeCloseTo(1, 2);
    }
  });

  it('is higher with a better weapon', () => {
    const p = typicalHero(30, ClassId.Penitent, 2, 1).profile;
    const weapon = p.equipped[ClassId.Penitent]![EquipSlot.Weapon]!;
    const v = near(visit(p, { tier: 2 }));
    const worn = v.stats.damageMin;
    weapon.upgraded = 5;
    computeStats(p, v.stats);
    expect(v.stats.damageMin).toBeGreaterThan(worn);
    play(v, 30);
    expect(sinceFirst(v.w)).toBeGreaterThan(sinceFirst(long.w));
  });

  it('adds up: the shares are those of the page after a run, largest first', () => {
    const { damage, dealt, bestHit } = runDetail(long.w);
    expect(damage.length).toBeGreaterThan(3);
    expect(damage.map((d) => d.amount)).toEqual(damage.map((d) => d.amount).sort((a, b) => b - a));
    // The page names the eight largest.
    expect(damage.reduce((n, d) => n + d.amount, 0) / dealt).toBeCloseTo(1, 1);
    expect(damage.some((d) => d.name === 'Burning')).toBe(true);
    expect(bestHit.amount).toBeGreaterThan(0);
    expect(dealt / (long.w.yard.blow.steps * FIXED_DT)).toBeCloseTo(sinceFirst(long.w));
  });

  /** One blow of a known size. */
  const blow = (v: Visit, amount: number): void => void damageEnemy(v.w, 0, amount, 0, 0, 0, 0, 0, Source.Thorns);

  it('looks back five seconds, and to the first blow', () => {
    const v = visit();
    for (let s = 0; s < 8; s++) {
      blow(v, s < 2 ? 1000 : 100);
      play(v, 1, { idle: true });
    }
    expect(trialSeconds(v.w)).toBeCloseTo(8);
    // Eight blows, and seven seconds between the first and the last.
    expect(sinceFirst(v.w)).toBeCloseTo(2600 / 7, -1);
    expect(lately(v.w)).toBeCloseTo(500 / 5);
  });

  it('does not make a single blow larger than it is', () => {
    const v = visit();
    blow(v, 700);
    play(v, FIXED_DT, { idle: true });
    expect([sinceFirst(v.w), lately(v.w)]).toEqual([700, 700]);
  });

  it('rests after four seconds without damage, takes the break off the clock and goes on with the next blow', () => {
    const v = visit();
    const strike = (n: number): void => {
      for (let s = 0; s < n; s++) {
        blow(v, 300);
        play(v, 0.5, { idle: true });
      }
    };
    strike(12);
    play(v, 3, { idle: true });
    expect(v.w.yard.state).toBe(Tally.Runs);
    play(v, 1, { idle: true });
    expect(v.w.yard.state).toBe(Tally.Rests);
    const [clock, all, late] = [trialSeconds(v.w), sinceFirst(v.w), lately(v.w)];
    expect(clock).toBeCloseTo(5.5, 1);
    expect(all).toBeCloseTo(3600 / clock);
    play(v, 20, { idle: true });
    expect([trialSeconds(v.w), sinceFirst(v.w), lately(v.w)]).toEqual([clock, all, late]);
    strike(12);
    expect(v.w.yard.state).toBe(Tally.Runs);
    // As if he had never stopped.
    expect(trialSeconds(v.w)).toBeCloseTo(clock + 6, 1);
    expect(sinceFirst(v.w)).toBeCloseTo(7200 / (v.w.yard.blow.steps * FIXED_DT), 0);
    expect(v.w.yard.blow.steps * FIXED_DT).toBeCloseTo(clock + 5.5, 1);
    expect(lately(v.w)).toBeCloseTo(600, -2);
  });

  // Fire and wounds last longer than the break is short: they made a trial of 8 s a quarter weaker when he stopped.
  it.each([[ClassId.Penitent, 30, 8], [ClassId.Penitent, 50, 30], [ClassId.Rimebinder, 30, 8], [ClassId.Rimebinder, 50, 30]])('a break does not lower the number: class %i, level %i, %i s', (classId, level, seconds) => {
    const v = near(visit(typicalHero(level, classId, 2, 1).profile, { tier: 2 }));
    let stroke = { damage: 0, all: 0, late: 0 };
    const each = (w: World): void => {
      if (w.hero.state === HeroState.Attack && w.run.damage > stroke.damage) stroke = { damage: w.run.damage, all: w.run.damage / (w.yard.steps * FIXED_DT), late: lately(w) };
    };
    play(v, seconds, { each });
    play(v, 1, { idle: true, each });
    const shown: number[] = [];
    play(v, 20, { idle: true, each: (w) => shown.push(sinceFirst(w)) });
    expect(v.w.yard.state).toBe(Tally.Rests);
    // It is never lower on the way either, and what was still flying adds only a little.
    expect(Math.min(...shown) / stroke.all).toBeGreaterThan(0.9999);
    expect(sinceFirst(v.w) / stroke.all).toBeLessThan(1.1);
    expect(lately(v.w) / stroke.late).toBeGreaterThan(0.9);
  });

  it('counts the whole of a storm that he watches', () => {
    const v = near(visit(typicalHero(50, ClassId.Rimebinder, 2, 1).profile, { tier: 2 }));
    v.input.aimX = YARD.x;
    v.input.aimZ = YARD.z;
    v.input.pressed = 1 << Slot.Ultimate;
    stepWorld(v.w, v.input, FIXED_DT);
    play(v, 16, { idle: true });
    expect(v.w.yard.state).toBe(Tally.Rests);
    expect(trialSeconds(v.w)).toBeGreaterThan(5);
    expect(sinceFirst(v.w) * trialSeconds(v.w)).toBeCloseTo(v.w.run.damage);
  });

  it('does not call the same build better because the last trial ended with a rest', () => {
    const v = near(visit(typicalHero(30, ClassId.Penitent, 2, 1).profile, { tier: 2 }));
    play(v, 30);
    play(v, 15, { idle: true });
    begin(v);
    play(v, 31);
    expect(sinceFirst(v.w) / beforeThen(v.w)).toBeGreaterThan(0.96);
    expect(sinceFirst(v.w) / beforeThen(v.w)).toBeLessThan(1.04);
  });

  // The first seconds are the strongest: after a short trial the same build looked up to 40 % weaker in a long one.
  it.each([ClassId.Penitent, ClassId.Rimebinder])('compares a long trial with a short one where the short one ended: class %i', (classId) => {
    const v = near(visit(typicalHero(50, classId, 2, 1).profile, { tier: 2 }));
    const apart: number[] = [];
    const each = (w: World): void => void (outgrew(w) && apart.push(nowThen(w) / beforeThen(w)));
    play(v, 10);
    begin(v);
    play(v, 40, { each });
    expect(sinceFirst(v.w) / beforeThen(v.w)).toBeLessThan(0.9);
    expect(apart.length).toBeGreaterThan(29 / FIXED_DT);
    for (const ratio of [Math.min(...apart), Math.max(...apart)]) expect(ratio).toBeCloseTo(1, 6);
    // And a weapon that is a tenth better reads a tenth better.
    begin(v);
    play(v, 10);
    v.stats.damageMin *= 1.1;
    v.stats.damageMax *= 1.1;
    begin(v);
    play(v, 40);
    expect(nowThen(v.w) / beforeThen(v.w)).toBeCloseTo(1.1, 1);
  });

  it('says the same when he stops to read it', () => {
    const v = near(visit(typicalHero(30, ClassId.Penitent, 2, 1).profile, { tier: 2 }));
    play(v, 30);
    begin(v);
    play(v, 8);
    const said: number[] = [];
    play(v, 12, { idle: true, each: (w) => said.push(sinceFirst(w) / beforeThen(w)) });
    expect(v.w.yard.state).toBe(Tally.Rests);
    // A swing that had begun may still land in the first half second.
    const later = said.slice(30);
    expect(Math.max(...later) / Math.min(...later)).toBeLessThan(1.03);
  });

  it('remembers the last finished trial, one for each kind of company', () => {
    const v = visit();
    const trial = (damage: number, blows: number): void => {
      for (let s = 0; s < blows; s++) {
        blow(v, damage);
        play(v, 1, { idle: true });
      }
    };
    trial(100, 9);
    const first = 900 / (v.w.yard.blow.steps * FIXED_DT);
    begin(v);
    expect([...v.w.yard.before]).toEqual([first, 0]);
    expect([trialSeconds(v.w), v.w.run.damage, v.w.run.maxHit]).toEqual([0, 0, 0]);
    expect(runDetail(v.w).damage).toEqual([]);
    // Three seconds say nothing, and do not push out what was known.
    trial(9000, 3);
    expect(counts(v.w)).toBe(false);
    begin(v);
    expect([...v.w.yard.before]).toEqual([first, 0]);
    v.w.yard.wanted = 1;
    begin(v);
    trial(500, 9);
    v.w.yard.wanted = 0;
    begin(v);
    expect(v.w.yard.before[0]).toBe(first);
    expect(v.w.yard.before[1]).toBeCloseTo(first * 5);
  });

  it('compares a trial with the last one when that was as old', () => {
    const v = visit();
    // Strong in the first seconds, as every hero is with all his skills ready.
    const trial = (seconds: number): void => {
      for (let s = 0; s < seconds; s += 0.25) {
        blow(v, s < 4 ? 500 : 50);
        play(v, 0.25, { idle: true });
      }
    };
    trial(20);
    begin(v);
    trial(8);
    expect(beforeThen(v.w) / sinceFirst(v.w)).toBeCloseTo(1, 1);
    expect(v.w.yard.before[0]! / sinceFirst(v.w)).toBeLessThan(0.7);
    trial(16);
    expect(beforeThen(v.w)).toBe(v.w.yard.before[0]);
  });

  it('calls a slow weapon that is a tenth better a tenth better, at every moment between two blows', () => {
    const v = visit();
    for (let s = 0; s < 15; s++) {
      blow(v, 1000);
      play(v, 1, { idle: true });
    }
    begin(v);
    const ratios: number[] = [];
    for (let s = 0; s < 20; s++) {
      blow(v, 1100);
      play(v, 1, { idle: true, each: (w) => { if (counts(w)) ratios.push(sinceFirst(w) / beforeThen(w)); } });
    }
    expect(ratios.length).toBeGreaterThan(800);
    expect(Math.min(...ratios)).toBeGreaterThan(1.05);
    expect(Math.max(...ratios)).toBeLessThan(1.15);
    expect(ratios.reduce((a, b) => a + b, 0) / ratios.length).toBeCloseTo(1.1, 1);
  });

  it('begins anew by itself when the build changes, and by the interact key', () => {
    const v = near(visit(typicalHero(30, ClassId.Penitent, 2, 1).profile, { tier: 2 }));
    play(v, 8);
    const first = sinceFirst(v.w);
    const ring = v.p.equipped[ClassId.Penitent]![EquipSlot.Ring]!;
    v.p.equipped[ClassId.Penitent]![EquipSlot.Ring] = null;
    computeStats(v.p, v.stats);
    play(v, FIXED_DT, { idle: true });
    expect([v.w.run.damage, v.w.yard.state]).toEqual([0, Tally.Ready]);
    expect(v.w.yard.before[0]! / first).toBeCloseTo(1, 1);
    v.p.equipped[ClassId.Penitent]![EquipSlot.Ring] = ring;
    computeStats(v.p, v.stats);
    play(v, 1);
    expect(v.w.run.damage).toBeGreaterThan(0);
    v.input.interact = true;
    v.input.held = v.input.pressed = 0;
    stepWorld(v.w, v.input, FIXED_DT);
    expect(v.w.run.damage).toBe(0);
    play(v, 1);
    // Another class.
    v.p.classId = ClassId.Rimebinder;
    computeStats(v.p, v.stats);
    changeClass(v.w, ClassId.Rimebinder, 1, 1);
    play(v, FIXED_DT, { idle: true });
    expect(v.w.run.damage).toBe(0);
  });

  it('goes through the stats only when they have been written anew', () => {
    const v = near(visit());
    const { magicFind } = v.stats;
    let read = 0;
    // Nothing else in a yard without loot asks for it.
    Object.defineProperty(v.stats, 'magicFind', { get: () => (read++, magicFind), set: () => {} });
    play(v, 2);
    expect(read).toBe(0);
    computeStats(v.p, v.stats);
    play(v, 2);
    expect(read).toBe(1);
  });
});

describe('nothing flatters the number', () => {
  const hero = (): Visit => near(visit(typicalHero(30, ClassId.Penitent, 2, 1).profile, { tier: 2 }));

  it('everything is ready when he begins anew', () => {
    const v = hero();
    play(v, 12);
    const { hero: h } = v.w;
    expect(h.cooldown[Slot.Ultimate]).toBeGreaterThan(0);
    h.charges[Slot.Potion] = 0;
    begin(v);
    expect([...h.cooldown]).toEqual(new Array(h.cooldown.length).fill(0));
    expect([...h.charges]).toEqual([...h.chargesMax]);
    expect(h.charges[Slot.Potion]).toBeGreaterThan(0);
    expect(h.state).not.toBe(HeroState.Attack);
    expect([...h.buffs].every((s) => s === 0)).toBe(true);
    expect([v.w.hazards.used, v.w.projectiles.used]).toEqual([0, 0]);
  });

  it('cooldowns run at their own pace while the clock runs', () => {
    const v = hero();
    play(v, 5);
    const { hero: h } = v.w;
    const [clock, left] = [trialSeconds(v.w), h.cooldown[Slot.Guard]!];
    expect(left).toBeGreaterThan(5);
    play(v, 4);
    expect(left - h.cooldown[Slot.Guard]!).toBeCloseTo(trialSeconds(v.w) - clock, 1);
  });

  it.each([ClassId.Penitent, ClassId.Rimebinder])('a break brings back neither cooldowns nor resource nor life: class %i', (classId) => {
    const v = near(visit(typicalHero(30, classId, 2, 1).profile, { tier: 2 }));
    v.stats.set = SetId.tallow;
    const now = ({ hero: h }: World): number[] => [h.cooldown[Slot.Ultimate]!, h.resource, h.hp];
    /** The hero at every blow of this trial, by the seconds of the clock. */
    const then = new Map<number, number[]>();
    const each = (w: World): void => void (w.yard.state === Tally.Runs && then.set(w.yard.steps, now(w)));
    play(v, 12, { each });
    play(v, 20, { idle: true, each });
    expect(v.w.yard.state).toBe(Tally.Rests);
    // He has what he had at the moment to which the clock went back.
    expect(now(v.w)).toEqual(then.get(v.w.yard.steps));
    expect(v.w.hero.cooldown[Slot.Ultimate]).toBeGreaterThan(0);
  });

  it('gives no more potions in one trial than the road would, also to a set that pays with life', () => {
    const v = hero();
    v.stats.set = SetId.tallow;
    begin(v);
    v.input.held = 0;
    for (let s = 0; s < 60 / FIXED_DT; s++) {
      const h = v.w.hero;
      h.hp = Math.min(h.hp, v.stats.maxHp * 0.5);
      damageEnemy(v.w, 0, 1, 0, 0, 0, 0, 0, Source.Thorns);
      v.input.pressed = h.cooldown[Slot.Potion] === 0 ? 1 << Slot.Potion : 0;
      stepWorld(v.w, v.input, FIXED_DT);
      v.w.events.clear();
    }
    expect([v.w.run.potions, v.w.hero.charges[Slot.Potion]]).toEqual([v.stats.potionMax, 0]);
    begin(v);
    expect(v.w.hero.charges[Slot.Potion]).toBe(v.stats.potionMax);
  });

  it('a potion that he drinks in a break comes back, and heals nothing in the trial', () => {
    const v = hero();
    play(v, 8);
    play(v, 20, { idle: true });
    expect(v.w.yard.state).toBe(Tally.Rests);
    const { hero: h } = v.w;
    const was = [h.charges[Slot.Potion], h.cooldown[Slot.Potion], h.potionT, h.hp];
    for (let k = 0; k < 5; k++) {
      v.input.pressed = 1 << Slot.Potion;
      h.hp = v.stats.maxHp * 0.5;
      stepWorld(v.w, v.input, FIXED_DT);
      v.w.events.clear();
    }
    expect(v.w.run.potions).toBeGreaterThan(0);
    expect([h.charges[Slot.Potion], h.cooldown[Slot.Potion], h.potionT, h.hp]).toEqual(was);
  });

  it.each([ClassId.Penitent, ClassId.Rimebinder])('a break never leaves him without a blow to go on with: class %i', (classId) => {
    const v = near(visit(typicalHero(30, classId, 2, 1).profile, { tier: 2 }));
    play(v, 20);
    play(v, 12, { idle: true });
    expect(v.w.yard.state).toBe(Tally.Rests);
    const { damage } = v.w.run;
    v.input.held = v.input.pressed = 1 << Slot.Basic;
    for (let s = 0; s < 90; s++) {
      stepWorld(v.w, v.input, FIXED_DT);
      v.input.pressed = 0;
    }
    expect(v.w.run.damage).toBeGreaterThan(damage);
    expect(v.w.yard.state).toBe(Tally.Runs);
  });

  it('a hero who waits before the first blow begins with no more than the others', () => {
    const v = hero();
    const { resource } = v.w.hero;
    play(v, 30, { idle: true });
    expect([v.w.yard.state, v.w.hero.resource]).toEqual([Tally.Ready, resource]);
  });

  it('breaks do not pay: many short fights are not stronger than one long one', () => {
    const whole = hero();
    play(whole, 40);
    const broken = hero();
    for (let k = 0; k < 5; k++) {
      play(broken, 8);
      play(broken, 12, { idle: true });
    }
    expect(sinceFirst(broken.w)).toBeLessThan(sinceFirst(whole.w) * 1.05);
  });
});
