import { describe, expect, it } from 'vitest';
import { FIXED_DT } from '@/game/core/constants';
import { Ev } from '@/game/core/events';
import { BuffId, ClassId, HazardKind, HeroState, LootKind, Slot, Status } from '@/game/core/ids';
import { damageEnemy, damageHero, debuffHero, giveBarrier } from '@/game/sim/combat';
import { Denied, LmbMode, placeHero, respawnHero } from '@/game/sim/hero';
import { powerSource } from '@/game/sim/ledger';
import { isOpen } from '@/game/sim/nav';
import { COMBAT, HERO, LEGENDARY, MODS, SKILLS } from '@/game/sim/tuning';
import type { HeroInput, World } from '@/game/sim/world';
import { LegendaryPower } from '@/game/systems/items-powers';
import { SkillMod } from '@/game/systems/skill-tree';
import { arena, bit, dummy, hold, input, only, press, run, seconds } from './sim-arena';

const inWall = (w: World): boolean => !isOpen(w.nav, w.hero.x, w.hero.z, w.hero.radius - 0.03);
const ms = (steps: number): number => steps * FIXED_DT * 1000;
const penitent = SKILLS[ClassId.Penitent]!;

describe('walking', () => {
  it('walks to a click on the far side of a wall and never through it', () => {
    const w = arena({ walls: [[-6, 3, 6, 4]] });
    let touched = 0;
    run(w, press(Slot.Basic, { aimX: 0, aimZ: 7 }), seconds(5), () => (touched += inWall(w) ? 1 : 0));
    expect(touched).toBe(0);
    expect(Math.hypot(w.hero.x, w.hero.z - 7)).toBeLessThan(0.25);
    expect(w.hero.state).toBe(HeroState.Idle);
  });

  it('follows the cursor while the button is held and finishes the last order after it', () => {
    const w = arena();
    const inp = hold({ aimX: 6, aimZ: 0 });
    run(w, inp, seconds(0.6));
    expect(w.hero.x).toBeGreaterThan(2);
    inp.aimX = 0;
    inp.aimZ = -6;
    run(w, inp, seconds(0.5));
    inp.held = 0;
    run(w, inp, seconds(2.5));
    expect(Math.hypot(w.hero.x, w.hero.z + 6)).toBeLessThan(0.25);
  });

  /** The hero is busy for `lead` steps when somebody clicks on the ground 5 m to the right, for 100 ms. */
  const clickWhile = (busy: number, lead: number, during: Partial<HeroInput> = {}): World => {
    const w = arena();
    run(w, press(busy, { stand: true, aimX: 0, aimZ: 5 }), lead);
    run(w, hold({ aimX: 5, aimZ: 0, ...during }), 6);
    return w;
  };

  it.each([
    ['wind-up', Slot.Basic, 2], ['hit frames', Slot.Basic, 9], ['recovery', Slot.Basic, 13], ['evade', Slot.Evade, 3], ['ultimate', Slot.Ultimate, 30],
  ])('a short click on the ground during %s is an order for afterwards', (_, busy, lead) => {
    const w = clickWhile(busy, lead);
    const from = w.hero.x;
    run(w, input({ aimX: -9, aimZ: -9 }), 1);
    expect(Math.abs(w.hero.x - from)).toBeLessThan(0.1);
    run(w, input({ aimX: -9, aimZ: -9 }), seconds(3.5));
    expect(w.hero.x).toBeCloseTo(5, 0);
    expect(w.hero.walkDue).toBe(0);
  });

  it('a newer order replaces a click that is still waiting', () => {
    const cast = clickWhile(Slot.Basic, 2);
    run(cast, press(Slot.Core, { aimX: 0, aimZ: 5 }), seconds(3));
    expect(cast.hero.x).toBeLessThan(0.5);
    const steered = clickWhile(Slot.Basic, 2);
    run(steered, input({ moveX: -1 }), seconds(1));
    run(steered, input(), seconds(1));
    expect(steered.hero.x).toBeLessThan(-1);
  });

  it('reaches run speed within 120 ms and keeps it on the diagonal', () => {
    const w = arena();
    const inp = input({ moveX: 1, moveZ: 1 });
    run(w, inp, 7);
    expect(Math.hypot(w.hero.vx, w.hero.vz)).toBeCloseTo(HERO.moveSpeed, 1);
    const x = w.hero.x;
    const z = w.hero.z;
    run(w, inp, 60);
    expect(Math.hypot(w.hero.x - x, w.hero.z - z)).toBeCloseTo(HERO.moveSpeed, 1);
  });

  it('lets the stick override a click path', () => {
    const w = arena();
    run(w, press(Slot.Basic, { aimX: 10, aimZ: 0 }), 10);
    run(w, input({ moveX: 0, moveZ: -1 }), 30);
    const x = w.hero.x;
    run(w, input(), 60);
    expect(w.hero.x).toBeLessThan(x + 0.3);
    expect(w.hero.z).toBeLessThan(-1.5);
  });

  it('slides along a wall instead of stopping at it', () => {
    const w = arena({ walls: [[-10, 2, 10, 3]] });
    run(w, input({ moveX: 0.7071, moveZ: 0.7071 }), seconds(1));
    expect(inWall(w)).toBe(false);
    expect(w.hero.x).toBeGreaterThan(3);
    expect(w.hero.z).toBeCloseTo(2 - HERO.radius, 1);
  });

  it('is slowed by a light enemy in the way but not stopped', () => {
    const w = arena();
    dummy(w, 0, 2);
    run(w, input({ moveX: 0.02, moveZ: 1 }), seconds(1.4));
    expect(w.hero.z).toBeGreaterThan(3);
    const free = arena();
    run(free, input({ moveX: 0.02, moveZ: 1 }), seconds(1.4));
    expect(w.hero.z).toBeLessThan(free.hero.z - 0.2);
  });
});

describe('left button', () => {
  it('walks into range of a clicked enemy and answers one click with one blow', () => {
    const w = arena();
    const i = dummy(w, 0, 8);
    const log = run(w, press(Slot.Basic, { hoverEnemy: i, aimZ: 8 }), seconds(4));
    expect(only(log, Ev.SkillCast, Slot.Basic)).toHaveLength(1);
    expect(only(log, Ev.EnemyHit, i)).toHaveLength(1);
    expect(w.hero.z).toBeGreaterThan(4.5);
    expect(w.hero.z).toBeLessThan(8 - w.enemies.radius[i]! - HERO.radius + 0.01);
  });

  it('keeps attacking while held and turns to the next enemy when the first one dies', () => {
    const w = arena();
    const a = dummy(w, 0, 1.6, { hp: 5 });
    const b = dummy(w, 1.6, 0);
    const log = run(w, hold({ hoverEnemy: a, aimZ: 1.6 }), seconds(3));
    expect(only(log, Ev.EnemyDeath, a)).toHaveLength(1);
    expect(only(log, Ev.EnemyHit, b).length).toBeGreaterThanOrEqual(3);
  });

  it('attacks in place with stand, without a step', () => {
    const w = arena();
    const log = run(w, hold({ stand: true, aimZ: 9 }), seconds(1.8));
    expect(only(log, Ev.SkillCast, Slot.Basic).length).toBeGreaterThanOrEqual(3);
    expect(Math.hypot(w.hero.x, w.hero.z)).toBeLessThan(1e-6);
  });

  it('fetches clicked loot and reports a clicked station', () => {
    const w = arena({ stations: [{ kind: 'waypoint', x: -6, z: 0 }] });
    const l = w.loot;
    l.active[0] = 1;
    l.used = 1;
    l.kind[0] = LootKind.Potion;
    l.x[0] = 6;
    l.t[0] = l.arc[0] = 1;
    w.hero.charges[Slot.Potion] = 1;
    const log = run(w, press(Slot.Basic, { hoverLoot: 0, aimX: 6, aimZ: 0 }), seconds(1.5));
    expect(only(log, Ev.LootPickup, 0)).toHaveLength(1);
    expect(w.hero.charges[Slot.Potion]).toBe(2);
    run(w, press(Slot.Basic, { hoverStation: 0, aimX: -6, aimZ: 0 }), seconds(3));
    expect(w.hero.atStation).toBe(0);
    expect(w.hero.lmb).toBe(LmbMode.None);
  });
});

describe('a basic skill that one press keeps on', () => {
  const classes = [['Penitent', ClassId.Penitent], ['Rimebinder', ClassId.Rimebinder]] as const;
  /** Started by a press long ago; with W A S D unless `clickMove` is set. */
  const on = (patch: Partial<HeroInput> = {}): HeroInput => input({ held: bit(Slot.Basic), stays: true, clickMove: false, ...patch });
  const blows = (w: World, inp: HeroInput, steps = seconds(1.5)): number => only(run(w, inp, steps), Ev.SkillCast, Slot.Basic).length;

  it.each(classes)('%s: strikes again and again while somebody stands in front of him', (_, classId) => {
    const w = arena({ classId });
    dummy(w, 0, 2);
    const held = arena({ classId });
    dummy(held, 0, 2);
    expect(blows(w, on())).toBe(blows(held, hold({ clickMove: false })));
  });

  it.each(classes)('%s: waits with nobody there, so that he can walk, and begins when somebody comes', (_, classId) => {
    const w = arena({ classId });
    const inp = on({ moveX: 1 });
    expect(blows(w, inp, seconds(1))).toBe(0);
    expect(w.hero.x).toBeGreaterThan(4);
    inp.moveX = 0;
    dummy(w, w.hero.x, 2);
    inp.aimX = w.hero.x;
    expect(blows(w, inp)).toBeGreaterThan(2);
  });

  it('answers the press itself at once, with nobody there', () => {
    const w = arena();
    expect(blows(w, on({ pressed: bit(Slot.Basic) }))).toBe(1);
    expect(w.hero.state).toBe(HeroState.Idle);
  });

  it('lets him walk as soon as the last one has fallen', () => {
    const walked = (patch: Partial<HeroInput>): number => {
      const w = arena();
      const i = dummy(w, 0, 2, { hp: 1 });
      const inp = on({ pressed: bit(Slot.Basic), ...patch });
      run(w, inp, seconds(0.25));
      expect(w.enemies.life[i]).not.toBe(1);
      inp.moveX = 1;
      run(w, inp, seconds(0.6));
      return w.hero.x;
    };
    // As soon as after a single click. Whoever holds the button has to let go of it first.
    expect(walked({})).toBeGreaterThan(1.2);
    expect(walked({})).toBeCloseTo(walked({ stays: false, held: 0 }), 5);
    expect(walked({ stays: false })).toBeLessThan(0.3);
  });

  it.each([
    ['behind him', ClassId.Penitent, 0, -2], ['out of reach', ClassId.Penitent, 0, 3.6], ['far beside the aim', ClassId.Rimebinder, 5, 5],
    ['behind him', ClassId.Rimebinder, 0, -5], ['where the picture has ended', ClassId.Rimebinder, 0, 8],
  ])('does not strike at somebody %s', (_, classId, x, z) => {
    const w = arena({ classId });
    dummy(w, x, z);
    expect(blows(w, on())).toBe(0);
  });

  it.each(classes)('%s: does not strike at somebody behind a wall', (_, classId) => {
    const w = arena({ classId, walls: [[-3, 1, 3, 1.5]] });
    dummy(w, 0, 2.3);
    expect(blows(w, on())).toBe(0);
  });

  it('strikes at the one under the cursor wherever the ground behind him is', () => {
    const w = arena();
    const i = dummy(w, 0, -2);
    expect(blows(w, on({ hoverEnemy: i }))).toBeGreaterThan(2);
  });

  it('goes on after he has fallen and stands again', () => {
    const w = arena();
    const inp = on({ pressed: bit(Slot.Basic) });
    run(w, inp, 5);
    w.hero.iframes = 0;
    damageHero(w, 1e6, -1, 0);
    expect(w.hero.dead).toBeTruthy();
    run(w, inp, seconds(HERO.respawnTime) + 2);
    expect(respawnHero(w)).toBe(true);
    dummy(w, w.hero.x, w.hero.z + 2);
    inp.aimX = w.hero.x;
    inp.aimZ = w.hero.z + 5;
    expect(blows(w, inp)).toBeGreaterThan(1);
  });

  describe('where the left button also walks', () => {
    it('kills the one that was clicked, then the one beside him, and then stays where he is', () => {
      const w = arena();
      const first = dummy(w, 0, 4, { hp: 50 });
      const second = dummy(w, 1.5, 4.5, { hp: 50 });
      const inp = on({ clickMove: true, pressed: bit(Slot.Basic), hoverEnemy: first });
      run(w, inp, 1);
      inp.hoverEnemy = -1;
      inp.aimX = -8;
      inp.aimZ = -8;
      run(w, inp, seconds(5));
      expect([w.enemies.life[first], w.enemies.life[second]]).not.toContain(1);
      expect(w.hero.lmb).toBe(LmbMode.None);
      expect(w.hero.z).toBeGreaterThan(1.5);
    });
  });
});

describe('basic attack timing', () => {
  it('hits 117-150 ms after the press', () => {
    const w = arena();
    const i = dummy(w, 0, 1.5);
    const hit = only(run(w, press(Slot.Basic, { stand: true }), 30), Ev.EnemyHit, i)[0]!;
    expect(ms(hit.step - 1)).toBeGreaterThanOrEqual(117);
    expect(ms(hit.step - 1)).toBeLessThanOrEqual(150);
  });

  it('keeps the measured cadence over ten seconds of holding', () => {
    const w = arena();
    dummy(w, 0, 1.5);
    const casts = only(run(w, hold({ stand: true }), seconds(10)), Ev.SkillCast, Slot.Basic);
    const gaps = casts.slice(1).map((c, k) => ms(c.step - casts[k]!.step));
    const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    expect(mean).toBeGreaterThan(520);
    expect(mean).toBeLessThan(720);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(400);
    expect(casts.slice(0, 6).map((c) => c.b)).toEqual([0, 1, 2, 0, 1, 2]);
  });

  it('scales wind-up and cadence with attack speed', () => {
    const count = (attackSpeed: number): number => {
      const w = arena({ stats: { attackSpeed } });
      return only(run(w, hold({ stand: true }), seconds(12)), Ev.SkillCast, Slot.Basic).length;
    };
    expect(count(1.5) / count(1)).toBeGreaterThan(1.4);
    expect(count(1.5) / count(1)).toBeLessThan(1.6);
  });

  it('continues the combo inside comboReset and starts over after it', () => {
    const w = arena();
    const swing = (wait: number): number => only(run(w, press(Slot.Basic, { stand: true }), seconds(0.75 + wait)), Ev.SkillCast)[0]!.b;
    expect([swing(0), swing(0), swing(COMBAT.comboReset + 0.2), swing(0)]).toEqual([0, 1, 2, 0]);
    expect(swing(COMBAT.comboReset + 0.2)).toBe(1);
    expect(swing(0)).toBe(0);
  });

  it('does not move the combo on when the swing is cancelled before it hits', () => {
    const w = arena();
    run(w, press(Slot.Basic, { stand: true }), 3);
    run(w, press(Slot.Evade), seconds(0.5));
    expect(only(run(w, press(Slot.Basic, { stand: true }), 3), Ev.SkillCast)[0]!.b).toBe(0);
  });

  it('turns to an enemy behind the hero before the blow lands', () => {
    const w = arena();
    const i = dummy(w, 0.2, -1.6);
    expect(only(run(w, press(Slot.Basic, { hoverEnemy: i, aimZ: -1.6 }), 12), Ev.EnemyHit, i)).toHaveLength(1);
  });

  it('lunges, but stops when the bodies almost touch and in front of walls', () => {
    const free = arena();
    run(free, press(Slot.Basic, { clickMove: false }), 30);
    expect(free.hero.z).toBeCloseTo(penitent[Slot.Basic]!.steps[0]!.lunge, 1);
    const w = arena();
    const i = dummy(w, 0, 1);
    run(w, hold({ hoverEnemy: i, aimZ: 1 }), seconds(3));
    expect(1 - w.hero.z).toBeGreaterThanOrEqual(HERO.radius + w.enemies.radius[i]! - 0.02);
    const wall = arena({ walls: [[-3, 0.5, 3, 1]] });
    run(wall, press(Slot.Basic, { clickMove: false }), 30);
    expect(inWall(wall)).toBe(false);
  });
});

describe('cancel windows and buffering', () => {
  it('pays for the core skill at its hit frame, 200-260 ms after the press', () => {
    const w = arena();
    let spent = 0;
    run(w, press(Slot.Core), 40, (k) => (spent ||= w.hero.resource < 100 ? k - 1 : 0));
    expect(ms(spent)).toBeGreaterThanOrEqual(200);
    expect(ms(spent)).toBeLessThanOrEqual(260);
    expect(w.hero.resource).toBe(75);
  });

  it('casts 14 or 15 cores in ten seconds of holding', () => {
    const w = arena();
    const log = run(w, input({ held: bit(Slot.Core) }), seconds(10), () => (w.hero.resource = 100));
    expect([14, 15]).toContain(only(log, Ev.SkillCast, Slot.Core).length);
  });

  it('costs nothing when an evade cancels the wind-up', () => {
    const w = arena();
    run(w, press(Slot.Core), 5);
    const log = run(w, press(Slot.Evade), 40);
    expect(only(log, Ev.Evade)).toHaveLength(1);
    expect(only(log, Ev.SkillImpact, Slot.Core)).toHaveLength(0);
    expect(w.hero.resource).toBe(100);
  });

  it('lets another skill in only after cancelAt', () => {
    const basic = penitent[Slot.Basic]!;
    const step = basic.steps[0]!;
    const opens = step.windup + step.active + basic.cancelAt * step.recover;
    const w = arena();
    run(w, press(Slot.Basic, { stand: true }), 1);
    const log = run(w, input({ held: bit(Slot.Core) }), 60);
    const at = only(log, Ev.SkillCast, Slot.Core)[0]!.step * FIXED_DT;
    expect(at).toBeGreaterThanOrEqual(opens - 1e-6);
    expect(at).toBeLessThan(opens + 2 * FIXED_DT);
  });

  it('remembers an early press for the buffer time and forgets an older one', () => {
    const basic = penitent[Slot.Basic]!.steps[0]!;
    const opens = basic.windup + basic.active + penitent[Slot.Basic]!.cancelAt * basic.recover;
    const pressedBefore = (early: number): number => {
      const w = arena();
      run(w, press(Slot.Basic, { stand: true }), seconds(opens - early));
      return only(run(w, press(Slot.Core), 60), Ev.SkillCast, Slot.Core).length;
    };
    expect(pressedBefore(COMBAT.inputBuffer - 0.05)).toBe(1);
    expect(pressedBefore(COMBAT.inputBuffer + 0.05)).toBe(0);
  });

  it('a heavy blow never stops the hero: the clock of the swing runs on', () => {
    const clock = (targets: number): number[] => {
      const w = arena();
      for (let k = 0; k < targets; k++) dummy(w, k - 1, 1.6);
      const times: number[] = [];
      run(w, press(Slot.Core), seconds(0.6), () => times.push(w.hero.stateT));
      expect(w.run.damage > 0).toBe(targets > 0);
      return times;
    };
    expect(clock(3)).toEqual(clock(0));
  });

  it('says why a skill is refused', () => {
    const w = arena();
    w.hero.resource = 5;
    expect(only(run(w, press(Slot.Core), 2), Ev.SkillDenied)[0]).toMatchObject({ a: Slot.Core, v: Denied.Resource });
    run(w, press(Slot.Guard), 60);
    expect(only(run(w, press(Slot.Guard), 2), Ev.SkillDenied)[0]).toMatchObject({ a: Slot.Guard, v: Denied.Cooldown });
  });

  it('lets movement cut the tail of a swing, not its wind-up', () => {
    const w = arena();
    run(w, press(Slot.Basic, { stand: true, clickMove: false }), 2);
    const inp = input({ moveX: 1 });
    run(w, inp, 6);
    expect(w.hero.x).toBeLessThan(0.02);
    run(w, inp, 22);
    expect(w.hero.x).toBeGreaterThan(0.3);
  });
});

describe('evade', () => {
  it('covers its distance in 320-380 ms, fast in and eased out', () => {
    const w = arena();
    const speeds: number[] = [];
    let last = 0;
    run(w, press(Slot.Evade, { moveX: 1 }), 1);
    run(w, input(), 30, () => {
      speeds.push((w.hero.x - last) / FIXED_DT);
      last = w.hero.x;
      if (w.hero.state !== HeroState.Evade) w.hero.vx = 0;
    });
    const moving = speeds.filter((v) => v > 0.05).length;
    expect(ms(moving)).toBeGreaterThanOrEqual(320);
    expect(ms(moving)).toBeLessThanOrEqual(380);
    expect(speeds.reduce((a, v) => a + v * FIXED_DT, 0)).toBeCloseTo(HERO.evadeDistance, 1);
    const peak = Math.max(...speeds);
    expect(speeds[0]).toBeLessThan(peak * 0.5);
    expect(speeds[4]).toBeCloseTo(peak, 1);
    expect(speeds[19]).toBeLessThan(peak * 0.4);
  });

  it('cannot be hit during its i-frames and can right after them', () => {
    const w = arena();
    run(w, press(Slot.Evade), 1);
    const open: number[] = [];
    run(w, input(), 25, (k) => {
      if (damageHero(w, 1, -1, 0) >= 0) open.push(k);
    });
    expect(ms(open[0]!)).toBeGreaterThanOrEqual(HERO.evadeIframes * 1000 - 1);
    expect(ms(open[0]!)).toBeLessThan(HERO.evadeIframes * 1000 + 35);
    expect(open).toHaveLength(25 - open[0]! + 1);
  });

  it('passes through a crowd at full length', () => {
    const w = arena();
    for (let k = 0; k < 8; k++) dummy(w, -0.7 + k * 0.2, 2);
    run(w, press(Slot.Evade, { aimZ: 9 }), 22);
    expect(w.hero.z).toBeCloseTo(HERO.evadeDistance, 1);
  });

  it.each([0, 0.3, 0.9, 1.4])('never crosses a thin wall (angle %f)', (angle) => {
    const w = arena({ walls: [[-20, 2, 20, 2.5]] });
    for (let k = 0; k < 6; k++) {
      w.hero.charges[Slot.Evade] = 2;
      run(w, press(Slot.Evade, { moveX: Math.sin(angle), moveZ: Math.cos(angle) }), 30);
      expect(w.hero.z).toBeLessThan(2);
      expect(inWall(w)).toBe(false);
    }
  });

  it('spends charges and gets them back one by one', () => {
    const w = arena();
    const casts = [0, 1, 2].map(() => only(run(w, press(Slot.Evade), 24), Ev.Evade).length);
    expect(casts).toEqual([1, 1, 0]);
    expect(w.hero.charges[Slot.Evade]).toBe(0);
    run(w, input(), seconds(w.stats.evadeCooldown) - 60);
    expect(w.hero.charges[Slot.Evade]).toBe(1);
    run(w, input(), seconds(w.stats.evadeCooldown));
    expect(w.hero.charges[Slot.Evade]).toBe(2);
    expect(w.hero.cooldown[Slot.Evade]).toBe(0);
  });

  it('follows the charge count of the stats without a restart', () => {
    const w = arena();
    w.stats.evadeCharges = 3;
    run(w, input(), 1);
    expect(w.hero.charges[Slot.Evade]).toBe(3);
  });

  it('more room for flasks comes empty: a change of clothes refills nothing', () => {
    const w = arena();
    const { potionMax } = w.stats;
    w.hero.charges[Slot.Potion] = 1;
    for (let k = 0; k < 4; k++) {
      w.stats.potionMax = potionMax + 1 - (k % 2);
      run(w, input(), 1);
    }
    expect([w.hero.charges[Slot.Potion], w.hero.chargesMax[Slot.Potion]]).toEqual([1, potionMax]);
  });

  it('Passing Blade cuts everyone on the way once', () => {
    const w = arena({ mods: { [Slot.Evade]: SkillMod.phaseStrike } });
    const on = dummy(w, 0.4, 2);
    const off = dummy(w, 3, 2);
    const log = run(w, press(Slot.Evade, { aimZ: 9 }), 30);
    expect(only(log, Ev.EnemyHit, on)).toHaveLength(1);
    expect(only(log, Ev.EnemyHit, off)).toHaveLength(0);
  });

  it.each([
    ['Ember Trail', SkillMod.emberTrail, 0, 1],
    ['Cinder Wake', 0, LegendaryPower.cinderWake, 1.8],
    ['both', SkillMod.emberTrail, LegendaryPower.cinderWake, 2.8],
  ])('%s burns for what its text says, however many patches overlap', (_, mod, powers, coef) => {
    const w = arena({ mods: { [Slot.Evade]: mod }, stats: { powers } });
    const on = [1, 1.8, 2, 2.5, 3.4].map((z) => dummy(w, 0.3, z));
    const off = dummy(w, 3, 2);
    const log = run(w, press(Slot.Evade, { aimZ: 9 }), seconds(5));
    expect(only(log, Ev.HazardSpawn)).toHaveLength(4);
    for (const i of on) expect(only(log, Ev.EnemyHit, i).reduce((sum, e) => sum + e.v, 0), `enemy ${i}`).toBeCloseTo(20 * coef, 1);
    expect(only(log, Ev.EnemyHit, off)).toHaveLength(0);
  });

  it('a second evade burns on its own', () => {
    const w = arena({ mods: { [Slot.Evade]: SkillMod.emberTrail } });
    const i = dummy(w, 0.3, 2);
    const log = [...run(w, press(Slot.Evade, { aimZ: 9 }), 30), ...run(w, press(Slot.Evade, { aimZ: -9 }), seconds(5))];
    expect(only(log, Ev.EnemyHit, i).reduce((sum, e) => sum + e.v, 0)).toBeCloseTo(20 * 2, 1);
  });

  describe('The Last Measure', () => {
    const cord = LEGENDARY.lastMeasure;
    /** Evades north from the origin, waits, then strikes with the core skill away from everybody. */
    const draw = (wait: number, classId: number = ClassId.Penitent, powers: number = LegendaryPower.lastMeasure, walls: [number, number, number, number][] = []): { w: World; on: number; off: number; log: ReturnType<typeof run> } => {
      const w = arena({ classId, stats: { powers }, walls });
      const on = dummy(w, 0.3, 2);
      const off = dummy(w, 2.6, 2);
      run(w, press(Slot.Evade, { aimZ: 9 }), 30);
      run(w, input({ aimZ: 30 }), seconds(wait));
      return { w, on, off, log: run(w, press(Slot.Core, { aimZ: 30 }), seconds(1.5)) };
    };
    const own = (w: World): number => w.run.bySource[powerSource(LegendaryPower.lastMeasure)]!;

    it.each([ClassId.Penitent, ClassId.Rimebinder])('cuts and holds whoever stands between the nail and the hero, class %i', (classId) => {
      const { w, on, off, log } = draw(0.2, classId);
      expect(own(w)).toBeCloseTo(20 * cord.coef, 1);
      expect(only(log, Ev.EnemyHit, on).length).toBeGreaterThan(0);
      expect(only(log, Ev.EnemyHit, off)).toHaveLength(0);
      expect(only(log, Ev.HazardFire).filter((e) => e.b === HazardKind.Cord)).toHaveLength(1);
      expect(w.hero.cordT).toBe(0);
    });

    it('works once for each evade, in time, for him who has it, and not through a wall', () => {
      const { w } = draw(0.2);
      const first = own(w);
      run(w, press(Slot.Core, { aimZ: 30 }), seconds(1.5));
      expect(own(w)).toBe(first);
      expect(own(draw(cord.seconds).w)).toBe(0);
      expect(own(draw(0.2, ClassId.Penitent, 0).w)).toBe(0);
    });

    it('does not last into another life or place', () => {
      const w = arena({ stats: { powers: LegendaryPower.lastMeasure } });
      run(w, press(Slot.Evade, { aimZ: 9 }), 30);
      expect(w.hero.cordT).toBeGreaterThan(0);
      placeHero(w, 3, 3, 0);
      expect(w.hero.cordT).toBe(0);
    });
  });

  it('Rime Decoy stands where the hero left', () => {
    const w = arena({ classId: ClassId.Rimebinder, mods: { [Slot.Evade]: SkillMod.decoy } });
    run(w, press(Slot.Evade, { aimZ: 9 }), 30);
    expect(w.hero.decoyT).toBeGreaterThan(0);
    expect(w.hero.decoyZ).toBe(0);
    run(w, input(), seconds(MODS.decoy.seconds));
    expect(w.hero.decoyT).toBe(0);
  });
});

describe('skills of both classes', () => {
  it('Requiem lands 580-640 ms after the press, tolls three times and cannot be cancelled by an evade', () => {
    const w = arena();
    const far = dummy(w, 0, 8);
    const near = dummy(w, 0, 3);
    run(w, press(Slot.Ultimate, { aimZ: 0 }), 10);
    const log = run(w, press(Slot.Evade, { aimZ: 0 }), 110);
    expect(only(log, Ev.Evade)).toHaveLength(0);
    const tolls = only(log, Ev.SkillImpact, Slot.Ultimate);
    expect(tolls.map((e) => [e.b, e.w])).toEqual([[0, 1], [1, 1], [2, 2]]);
    expect(ms(tolls[0]!.step + 9)).toBeGreaterThanOrEqual(580);
    expect(ms(tolls[0]!.step + 9)).toBeLessThanOrEqual(640);
    expect(only(log, Ev.EnemyHit, near)).toHaveLength(3);
    expect(only(log, Ev.EnemyHit, far)).toHaveLength(1);
    expect(w.hero.buffs[BuffId.Requiem]).toBeGreaterThan(5);
    expect(w.enemies.vulnerable[near]).toBeGreaterThan(0);
  });

  it('Requiem modifiers: fourth toll, hallowed ground, kills shorten the cooldown up to the cap', () => {
    const w = arena({ mods: { [Slot.Ultimate]: SkillMod.fourthPulse | SkillMod.sanctuary | SkillMod.finalVerse } });
    for (let k = 0; k < 15; k++) dummy(w, -7 + k, 2.5, { hp: 1 });
    w.hero.hp = 100;
    const log = run(w, press(Slot.Ultimate), seconds(2.6));
    expect(only(log, Ev.SkillImpact, Slot.Ultimate).at(-1)).toMatchObject({ b: 3, v: MODS.fourthPulse.radius });
    expect(w.run.kills).toBe(15);
    expect(w.hero.verseCut).toBe(MODS.finalVerse.cutMax);
    expect(w.hero.cooldown[Slot.Ultimate]).toBeLessThan(42 - MODS.finalVerse.cutMax);
    expect(w.hero.hp).toBeGreaterThan(100);
  });

  it('comes back when kills cut the cooldown to nothing', () => {
    const w = arena({ mods: { [Slot.Ultimate]: SkillMod.finalVerse } });
    dummy(w, 0, 2, { hp: 1 });
    w.hero.charges[Slot.Ultimate] = 0;
    w.hero.cooldown[Slot.Ultimate] = 0.5;
    run(w, press(Slot.Basic, { stand: true }), 12);
    expect(w.run.kills).toBe(1);
    expect(w.hero.charges[Slot.Ultimate]).toBe(1);
  });

  it('Gallows Chains stun, open and gather a pack', () => {
    const w = arena({ ai: true });
    w.debug.god = true;
    const pack = [dummy(w, -3, 6), dummy(w, 3, 6), dummy(w, 0, 9)];
    const log = run(w, press(Slot.Tactical, { aimX: 0, aimZ: 6 }), 50);
    expect(only(log, Ev.SkillImpact, Slot.Tactical)[0]).toMatchObject({ w: 3 });
    for (const i of pack) {
      expect(w.enemies.stun[i]).toBeGreaterThan(0.5);
      expect(w.enemies.vulnerable[i]).toBeGreaterThan(2);
      expect(Math.hypot(w.enemies.x[i]!, w.enemies.z[i]! - 6)).toBeLessThan(1.6);
    }
    expect(w.hero.charges[Slot.Tactical]).toBe(0);
    run(w, input(), seconds(8));
    expect(w.hero.charges[Slot.Tactical]).toBe(1);
  });

  it('ground skills stop at their range and in front of walls', () => {
    const far = arena();
    expect(only(run(far, press(Slot.Tactical, { aimZ: 18 }), 20), Ev.SkillImpact)[0]!.z).toBeCloseTo(9, 1);
    const walled = arena({ walls: [[-5, 4, 5, 5]] });
    expect(only(run(walled, press(Slot.Tactical, { aimZ: 8 }), 20), Ev.SkillImpact)[0]!.z).toBeLessThan(4);
  });

  it('Second Drop falls once more for a share of the damage', () => {
    const w = arena({ mods: { [Slot.Tactical]: SkillMod.echo } });
    const i = dummy(w, 0, 5);
    const hits = only(run(w, press(Slot.Tactical), seconds(1.6)), Ev.EnemyHit, i);
    expect(hits).toHaveLength(2);
    // The first hit makes it vulnerable, the second one already profits.
    expect(hits[1]!.v / hits[0]!.v).toBeCloseTo(MODS.echo.coef * 1.2, 2);
  });

  it('Reliquary Ward soaks damage before life and fades after its time', () => {
    const w = arena({ stats: { maxHp: 300 } });
    run(w, press(Slot.Guard), 20);
    expect(w.hero.barrier).toBeCloseTo(105);
    expect(damageHero(w, 100, -1, 0)).toBeCloseTo(80);
    expect(w.hero.hp).toBe(300);
    expect(w.hero.barrier).toBeCloseTo(25);
    const log = run(w, input(), seconds(5));
    expect(w.hero.barrier).toBe(0);
    expect(only(log, Ev.Buff, BuffId.Aegis).at(-1)!.b).toBe(0);
  });

  it('Cleansing washes off ailments', () => {
    const w = arena({ mods: { [Slot.Guard]: SkillMod.cleansing } });
    debuffHero(w, BuffId.Chilled, 9, 0);
    debuffHero(w, BuffId.Burning, 9, 10);
    run(w, press(Slot.Guard), 20);
    expect(w.hero.buffs[BuffId.Chilled]).toBe(0);
    const { hp } = w.hero;
    run(w, input(), 60);
    expect(w.hero.hp).toBe(hp);
  });

  it('a swap changes the stance and empowers; Broken Vow makes cores free for a while', () => {
    const w = arena({ stats: { powers: LegendaryPower.brokenVow } });
    run(w, press(Slot.Swap), 15);
    expect(w.hero.stance).toBe(1);
    expect(w.hero.buffs[BuffId.Fervour]).toBeGreaterThan(3);
    run(w, press(Slot.Core), 45);
    expect(w.hero.resource).toBe(100);
    run(w, input(), seconds(3));
    run(w, press(Slot.Core), 45);
    expect(w.hero.resource).toBe(75);
  });

  it('Rime Shards fly, build resource and freeze after enough hits', () => {
    const w = arena({ classId: ClassId.Rimebinder });
    const i = dummy(w, 0, 6);
    w.hero.resource = 0;
    const log = run(w, hold({ stand: true, aimZ: 6 }), seconds(5));
    expect(only(log, Ev.ProjectileSpawn).length).toBeGreaterThan(10);
    expect(w.hero.resource).toBeGreaterThan(40);
    expect(only(log, Ev.EnemyHit, i).length).toBeGreaterThan(8);
    expect(w.enemies.status[i]! & Status.Chill).toBeTruthy();
    let froze = false;
    run(w, hold({ stand: true, aimZ: 6 }), seconds(3), () => (froze ||= w.enemies.freeze[i]! > 0));
    expect(froze).toBe(true);
  });

  it('Hollow Star ticks through a pack and bursts at a wall', () => {
    const w = arena({ classId: ClassId.Rimebinder, walls: [[-5, 6, 5, 7]] });
    const i = dummy(w, 0, 4);
    const behind = dummy(w, 0, 8);
    const log = run(w, press(Slot.Core, { aimX: 0, aimZ: 9 }), seconds(1.6));
    const burst = only(log, Ev.SkillImpact, Slot.Core)[0]!;
    expect(burst.b).toBe(1);
    expect(burst.z).toBeLessThan(6);
    expect(only(log, Ev.EnemyHit, i).length).toBeGreaterThanOrEqual(3);
    expect(only(log, Ev.EnemyHit, behind)).toHaveLength(0);
  });

  it.each([2, 5, 9])('Hollow Star bursts on the enemy it was aimed at, %i m away', (z) => {
    const w = arena({ classId: ClassId.Rimebinder });
    const i = dummy(w, 0, z);
    const hits = only(run(w, press(Slot.Core, { aimX: 0, aimZ: z, stand: true }), seconds(2.4)), Ev.EnemyHit, i);
    const { p, steps } = SKILLS[ClassId.Rimebinder]![Slot.Core]!;
    expect(hits.length).toBeGreaterThanOrEqual(2);
    expect(hits.at(-1)!.v / hits[0]!.v).toBeCloseTo(p.burstCoef! / steps[0]!.coef, 1);
  });

  it("Winter's Grasp freezes and thaws", () => {
    const w = arena({ classId: ClassId.Rimebinder });
    const i = dummy(w, 0, 5);
    run(w, press(Slot.Tactical), 20);
    expect(w.enemies.status[i]! & Status.Frozen).toBeTruthy();
    run(w, input(), seconds(2.3));
    expect(w.enemies.status[i]! & Status.Frozen).toBe(0);
  });

  it('Starless Winter drifts after the cursor and ticks', () => {
    const w = arena({ classId: ClassId.Rimebinder });
    const i = dummy(w, 8, 0);
    const inp = press(Slot.Ultimate, { aimX: 0, aimZ: 6 });
    run(w, inp, 40);
    const storm = w.hazards.active.indexOf(1);
    expect(w.hazards.z[storm]).toBeCloseTo(6, 0);
    inp.aimX = 8;
    inp.aimZ = 0;
    const log = run(w, inp, seconds(3.4));
    expect(Math.hypot(w.hazards.x[storm]! - 8, w.hazards.z[storm]!)).toBeLessThan(0.6);
    expect(only(log, Ev.EnemyHit, i).length).toBeGreaterThan(4);
    run(w, inp, seconds(3));
    expect(w.hazards.used).toBe(0);
  });
});

describe('modifiers', () => {
  const RIME = ClassId.Rimebinder;
  /** The same scene without and with a modifier. */
  const both = <T>(classId: number, slot: number, mod: number, scene: (w: World) => T, stats = {}): [T, T] => [
    scene(arena({ classId, stats })), scene(arena({ classId, stats, mods: { [slot]: mod } })),
  ];
  const lost = (w: World, i: number): number => w.enemies.maxHp[i]! - w.enemies.hp[i]!;
  const swings = (w: World, n: number): void => void run(w, hold({ stand: true }), seconds(0.62 * n));

  it('thirdHitWave: only the finisher reaches far', () => {
    const [none, wave] = both(0, Slot.Basic, SkillMod.thirdHitWave, (w) => {
      const far = dummy(w, 0, 6);
      swings(w, 2);
      expect(lost(w, far)).toBe(0);
      swings(w, 1.4);
      return lost(w, far);
    });
    expect([none, wave]).toEqual([0, expect.closeTo(20 * MODS.thirdHitWave.coef, 1)]);
  });

  it('bleedEdge: hits bleed for the listed total', () => {
    const [none, bled] = both(0, Slot.Basic, SkillMod.bleedEdge, (w) => {
      const i = dummy(w, 0, 1.6);
      run(w, press(Slot.Basic, { stand: true }), seconds(MODS.bleedEdge.seconds + 1));
      return lost(w, i);
    });
    expect(bled - none).toBeCloseTo(20 * MODS.bleedEdge.coef, 0);
  });

  it('swiftRite: a kill quickens the next swings, then it wears off', () => {
    const w = arena({ mods: { [Slot.Basic]: SkillMod.swiftRite } });
    dummy(w, 0, 1.6, { hp: 1 });
    const casts = only(run(w, hold({ stand: true }), seconds(8)), Ev.SkillCast);
    // Same combo step before and after, so only the speed differs.
    const gap = (k: number): number => casts[k + 1]!.step - casts[k]!.step;
    expect(gap(9) / gap(3)).toBeCloseTo(1 + MODS.swiftRite.speed, 1);
  });

  it.each([
    [ClassId.Penitent, SkillMod.widerNoose, MODS.widerNoose.radius],
    [RIME, SkillMod.widerGrasp, MODS.widerGrasp.radius],
  ])('wider ground skills (class %i)', (classId, mod, more) => {
    const [a, b] = both(classId, Slot.Tactical, mod, (w) => only(run(w, press(Slot.Tactical), 20), Ev.SkillImpact)[0]!.v);
    expect(b / a).toBeCloseTo(1 + more, 3);
  });

  it('drag: the pack ends at the feet of the hero and stays open longer', () => {
    const [a, b] = both(0, Slot.Tactical, SkillMod.drag, (w) => {
      w.debug.freezeAi = false;
      w.debug.god = true;
      const i = dummy(w, 1, 8);
      let open = 0;
      run(w, press(Slot.Tactical, { aimZ: 7 }), 45, () => (open = Math.max(open, w.enemies.vulnerable[i]!)));
      return { z: w.enemies.z[i]!, open };
    });
    expect(a.z).toBeGreaterThan(5.5);
    expect(b.z).toBeLessThan(3);
    expect(b.open - a.open).toBeCloseTo(MODS.drag.vulnerable, 1);
  });

  it('bulwark: half as much barrier again', () => {
    const [a, b] = both(0, Slot.Guard, SkillMod.bulwark, (w) => {
      run(w, press(Slot.Guard), 20);
      return w.hero.barrier;
    });
    expect(b / a).toBeCloseTo(1 + MODS.bulwark.barrier, 3);
  });

  it('cleansing: runs faster while the ward holds', () => {
    const [a, b] = both(0, Slot.Guard, SkillMod.cleansing, (w) => {
      run(w, press(Slot.Guard), 60);
      run(w, input({ moveX: 1 }), 20);
      return w.hero.vx;
    });
    expect(b / a).toBeCloseTo(1 + MODS.cleansing.move, 2);
  });

  it('splitShards: more missiles, not more resource', () => {
    const [a, b] = both(RIME, Slot.Basic, SkillMod.splitShards, (w) => {
      for (let k = 0; k < 9; k++) dummy(w, -2 + k * 0.5, 3);
      w.hero.resource = 0;
      const shots = only(run(w, press(Slot.Basic, { stand: true }), 40), Ev.ProjectileSpawn).length;
      return { shots, gain: w.hero.resource };
    });
    expect(b.shots - a.shots).toBe(MODS.splitShards.shots);
    expect(a.gain).toBeGreaterThan(0);
    expect(b.gain).toBeCloseTo(a.gain, 2);
  });

  it('splitShards: a wide body takes every shard, each at its share', () => {
    const [a, b] = both(RIME, Slot.Basic, SkillMod.splitShards, (w) => {
      const i = dummy(w, 0, 5);
      w.enemies.radius[i] = 1.8;
      run(w, press(Slot.Basic, { stand: true, aimZ: 5 }), 60);
      return lost(w, i);
    });
    expect(b / a).toBeCloseTo((1 + MODS.splitShards.shots) * MODS.splitShards.share, 2);
  });

  it('deepChill: shards chill harder', () => {
    const [a, b] = both(RIME, Slot.Basic, SkillMod.deepChill, (w) => {
      const i = dummy(w, 0, 2);
      let frost = 0;
      run(w, press(Slot.Basic, { stand: true }), 30, () => (frost = Math.max(frost, w.enemies.frost[i]!)));
      return frost;
    });
    expect(b / a).toBeCloseTo(1 + MODS.deepChill.power, 1);
  });

  it('pierce: a shard goes on through two more bodies', () => {
    const [a, b] = both(RIME, Slot.Basic, SkillMod.pierce, (w) => {
      for (let k = 0; k < 5; k++) dummy(w, 0, 2 + k * 1.4);
      return new Set(only(run(w, press(Slot.Basic, { stand: true, aimZ: 9 }), 60), Ev.EnemyHit).map((e) => e.a)).size;
    });
    expect([a, b]).toEqual([1, 1 + MODS.pierce.targets]);
  });

  it('twinStar: two orbs that part', () => {
    const [a, b] = both(RIME, Slot.Core, SkillMod.twinStar, (w) => only(run(w, press(Slot.Core), 30), Ev.ProjectileSpawn));
    expect([a.length, b.length]).toEqual([1, 2]);
    expect(b[0]!.dx * b[1]!.dx + b[0]!.dz * b[1]!.dz).toBeCloseTo(Math.cos((MODS.twinStar.spreadDeg * Math.PI) / 180), 3);
  });

  it('hungryStar: draws bystanders towards the orb', () => {
    const [a, b] = both(RIME, Slot.Core, SkillMod.hungryStar, (w) => {
      w.debug.freezeAi = false;
      w.debug.god = true;
      const i = dummy(w, 2.6, 6);
      // Held in place, so that only the pull moves it.
      run(w, press(Slot.Core, { aimZ: 9 }), seconds(1.2), () => (w.enemies.stun[i] = 1));
      return w.enemies.x[i]!;
    });
    expect(b).toBeLessThan(a - 0.4);
  });

  it('shatterBurst: the burst hurts chilled targets more', () => {
    const [a, b] = both(RIME, Slot.Core, SkillMod.shatterBurst, (w) => {
      const i = dummy(w, 0, 10);
      const log = run(w, press(Slot.Core, { aimZ: 9 }), seconds(2));
      const burst = only(log, Ev.SkillImpact, Slot.Core)[0]!.step;
      return only(log, Ev.EnemyHit, i).findLast((e) => e.step === burst)!.v;
    });
    expect(b / a).toBeCloseTo(1 + MODS.shatterBurst.bonus, 1);
  });

  it('brittle: crits on frozen targets', () => {
    const [a, b] = both(RIME, Slot.Tactical, SkillMod.brittle, (w) => {
      const i = dummy(w, 0, 3);
      w.enemies.freeze[i] = 2;
      return only(run(w, press(Slot.Basic, { stand: true }), 30), Ev.EnemyHit, i)[0]!.v;
    }, { critChance: 1, critDamage: 0.5 });
    expect(b / a).toBeCloseTo((1 + MODS.brittle.bonus) * ((1.5 + MODS.brittle.critDamage) / 1.5), 2);
  });

  it('secondFrost: the place freezes again', () => {
    const [a, b] = both(RIME, Slot.Tactical, SkillMod.secondFrost, (w) => {
      const i = dummy(w, 0, 5);
      run(w, press(Slot.Tactical), seconds(MODS.secondFrost.delay + 0.6));
      return w.enemies.freeze[i]!;
    });
    expect(a).toBe(0);
    expect(b).toBeGreaterThan(0.5);
  });

  it('iceArmor: less damage while the shroud holds, not after it', () => {
    const [a, b] = both(RIME, Slot.Guard, SkillMod.iceArmor, (w) => {
      run(w, press(Slot.Guard), 20);
      w.hero.poise = 99;
      const during = damageHero(w, 1000, -1, 0);
      w.hero.hp = w.stats.maxHp;
      w.hero.dead = 0;
      return during;
    }, { maxHp: 5000 });
    expect(b / a).toBeCloseTo(1 - MODS.iceArmor.reduction, 2);
  });

  it('frostNova: the shroud ends with a freeze', () => {
    const [a, b] = both(RIME, Slot.Guard, SkillMod.frostNova, (w) => {
      const i = dummy(w, 0, 3.5);
      let frozen = 0;
      run(w, press(Slot.Guard), 40);
      w.enemies.frost[i] = w.enemies.freeze[i] = 0;
      run(w, input(), seconds(6), () => (frozen = Math.max(frozen, w.enemies.freeze[i]!)));
      return frozen;
    });
    expect(a).toBe(0);
    expect(b).toBeCloseTo(MODS.frostNova.freeze, 1);
  });

  it('longWinter: the storm lasts longer', () => {
    const [a, b] = both(RIME, Slot.Ultimate, SkillMod.longWinter, (w) => {
      let steps = 0;
      run(w, press(Slot.Ultimate), seconds(11), () => (steps += w.hazards.used > 0 ? 1 : 0));
      return steps * FIXED_DT;
    });
    expect(b - a).toBeCloseTo(MODS.longWinter.seconds, 1);
  });

  it('blackIce: the storm freezes sooner and opens its victims', () => {
    const [a, b] = both(RIME, Slot.Ultimate, SkillMod.blackIce, (w) => {
      const i = dummy(w, 0, 5);
      const seen = { frozenAt: Infinity, open: false };
      run(w, press(Slot.Ultimate), seconds(4), (k) => {
        if (w.enemies.freeze[i]! > 0) seen.frozenAt = Math.min(seen.frozenAt, k);
        seen.open ||= w.enemies.vulnerable[i]! > 0;
      });
      return seen;
    });
    expect(b.frozenAt).toBeLessThan(a.frozenAt);
    expect([a.open, b.open]).toEqual([false, true]);
  });

  it('devour: kills in the storm feed the hero', () => {
    const [a, b] = both(RIME, Slot.Ultimate, SkillMod.devour, (w) => {
      for (let k = 0; k < 5; k++) dummy(w, k - 2, 5, { hp: 1 });
      w.hero.hp = 10;
      run(w, press(Slot.Ultimate), seconds(2));
      expect(w.run.kills).toBe(5);
      return w.hero.hp;
    }, { maxHp: 100 });
    expect(a).toBe(10);
    expect(b).toBeGreaterThanOrEqual(10 + 5 * 100 * MODS.devour.killHeal - 0.01);
  });

  it('devour: the heal lasts as long as the storm and reaches no farther', () => {
    const w = arena({ classId: RIME, mods: { [Slot.Ultimate]: SkillMod.devour | SkillMod.longWinter }, stats: { maxHp: 300 } });
    const fed = (x: number): number => {
      const i = dummy(w, x, 5);
      w.hero.hp = 100;
      damageEnemy(w, i, 1e6, 0, 0, 0, 1, 0);
      return w.hero.hp - 100;
    };
    run(w, press(Slot.Ultimate), seconds(7.2));
    expect(w.hero.buffs[BuffId.Requiem]).toBe(0);
    expect(fed(0)).toBeCloseTo(300 * MODS.devour.killHeal, 3);
    expect(fed(12)).toBe(0);
    run(w, input(), seconds(3));
    expect(fed(0)).toBe(0);
  });

  it('frostStep: leaves cold where the evade began', () => {
    const [a, b] = both(RIME, Slot.Evade, SkillMod.frostStep, (w) => {
      const i = dummy(w, 0, -1.5);
      run(w, press(Slot.Evade, { aimZ: 9 }), 5);
      return [lost(w, i), w.enemies.chill[i]! > 0];
    });
    expect(a).toEqual([0, false]);
    expect(b).toEqual([expect.closeTo(20 * MODS.frostStep.coef, 2), true]);
  });
});

describe('life and death', () => {
  it('a potion heals its share over its time, needs a charge and is not wasted at full life', () => {
    const w = arena({ stats: { maxHp: 200, potionMax: 2 } });
    expect(only(run(w, press(Slot.Potion), 1), Ev.SkillDenied)).toHaveLength(1);
    w.hero.hp = 50;
    run(w, press(Slot.Potion), 1);
    expect(w.hero.hp).toBeLessThan(55);
    run(w, input(), seconds(HERO.potionTime));
    expect(w.hero.hp).toBeCloseTo(50 + 200 * w.stats.potionHeal, 1);
    run(w, input(), seconds(HERO.potionCooldown));
    run(w, press(Slot.Potion), seconds(1.3));
    w.hero.hp = 50;
    expect(only(run(w, press(Slot.Potion), 1), Ev.Potion)).toHaveLength(0);
  });

  it('dies once, ignores input and stands up at the respawn point after the wait', () => {
    const w = arena();
    run(w, input({ moveX: 1 }), 60);
    damageHero(w, 1e6, -1, 0);
    damageHero(w, 1e6, -1, 0);
    const log = run(w, press(Slot.Evade, { moveX: 1 }), 60);
    expect(only(log, Ev.HeroDeath)).toHaveLength(1);
    expect(only(log, Ev.Evade)).toHaveLength(0);
    expect(w.run.deaths).toBe(1);
    expect(respawnHero(w)).toBe(false);
    run(w, input(), seconds(HERO.respawnTime));
    expect(respawnHero(w)).toBe(true);
    expect([w.hero.x, w.hero.z, w.hero.hp, w.hero.state]).toEqual([0, 0, w.stats.maxHp, HeroState.Idle]);
    expect(damageHero(w, 10, -1, 0)).toBe(-1);
    run(w, press(Slot.Evade), seconds(HERO.respawnIframes) - 6);
    expect(damageHero(w, 10, -1, 0)).toBe(-1);
    run(w, input(), 12);
    expect(damageHero(w, 10, -1, 0)).toBe(10);
  });

  it('Last Rites raises one barrier per cooldown', () => {
    const w = arena({ stats: { maxHp: 100, powers: LegendaryPower.lastRites } });
    damageHero(w, 70, -1, 0);
    expect(w.hero.barrier).toBeCloseTo(40);
    w.hero.barrier = 0;
    damageHero(w, 5, -1, 0);
    expect(w.hero.barrier).toBe(0);
  });

  it('a new barrier never shrinks a bigger one', () => {
    const w = arena({ stats: { maxHp: 100 } });
    giveBarrier(w, 60, 5);
    giveBarrier(w, 20, 1);
    expect(w.hero.barrier).toBe(60);
  });
});
