import { describe, expect, it } from 'vitest';
import type { LevelDef } from '@/contracts/level';
import { CELL, FIXED_DT } from '@/game/core/constants';
import { Ev } from '@/game/core/events';
import { BuffId, ClassId, EnemyType, HazardKind, HazardShape, HeroState, Slot } from '@/game/core/ids';
import { Rng } from '@/game/core/rng';
import { damageHero, debuffHero, pushHero } from '@/game/sim/combat';
import { createWorld } from '@/game/sim/create';
import { createDirector } from '@/game/sim/director';
import { hazardSpec, spawnHazard } from '@/game/sim/hazards';
import { changeClass, leapHeight, placeHero, resetHero } from '@/game/sim/hero';
import { createNav, isOpen, lineOfSight, nearestOpen, setGate, walkLine } from '@/game/sim/nav';
import { ENEMIES, HERO, LEAP, MODS, SKILLS } from '@/game/sim/tuning';
import type { World } from '@/game/sim/world';
import { generateDungeon } from '@/game/systems/dungeon-gen';
import { buildArena } from '@/game/systems/levels/arena';
import { buildMourngate } from '@/game/systems/levels/mourngate';
import { SkillMod } from '@/game/systems/skill-tree';
import { createStats } from '@/game/systems/stats';
import { Walk, cellOf } from './level-audit';
import { arena, dummy, input, only, press, run, seconds } from './sim-arena';

const REQUIEM = SKILLS[ClassId.Penitent]![Slot.Ultimate]!;
const ms = (step: number): number => step * FIXED_DT * 1000;
/** Steps from the key to the impact, and to the moment the hero is free again. */
const IMPACT = 37;
const FREE = 60;
const leapTo = (w: World, x: number, z: number, steps = IMPACT + 1): ReturnType<typeof run> => run(w, press(Slot.Ultimate, { aimX: x, aimZ: z }), steps);

describe('Requiem in the air', () => {
  it('lifts off, rises, dives, lands and lets go when the reference does', () => {
    const w = arena();
    dummy(w, 0, 8);
    const y: number[] = [0];
    // The press starts the skill, so step k is k - 1 steps after it.
    const log = run(w, press(Slot.Ultimate), 90, () => y.push(w.hero.y));
    const at = (k: number): number => ms(k - 1);
    const top = Math.max(...y);
    expect(at(y.findIndex((v) => v > 0))).toBeCloseTo(117, 0);
    expect(at(y.findIndex((v) => v > top * 0.999))).toBeGreaterThan(250);
    expect(at(y.findIndex((v) => v > top * 0.999))).toBeLessThan(310);
    const dive = y.findLastIndex((v) => v === top);
    expect(at(dive)).toBeGreaterThan(500);
    expect(at(dive)).toBeLessThan(560);
    const impact = only(log, Ev.SkillImpact, Slot.Ultimate)[0]!;
    expect(at(impact.step)).toBeGreaterThanOrEqual(580);
    expect(at(impact.step)).toBeLessThanOrEqual(640);
    expect(y[impact.step - 1]).toBeGreaterThan(0);
    expect(y[impact.step]).toBe(0);
    expect(top).toBeCloseTo(LEAP.height, 5);
  });

  it('gives the hero back after a second, and no sooner', () => {
    const w = arena();
    let free = 0;
    let walked = 0;
    run(w, press(Slot.Ultimate, { moveX: 1, aimZ: 0, aimX: 0 }), 80, (k) => {
      if (!free && w.hero.state !== HeroState.Attack) free = k - 1;
      if (!walked && w.hero.x > 0) walked = k - 1;
    });
    expect(free).toBe(FREE);
    expect(walked).toBeLessThanOrEqual(FREE + 1);
    expect(walked).toBeGreaterThanOrEqual(FREE);
  });

  it('has one height for every moment', () => {
    const { windup } = REQUIEM.steps[0]!;
    expect([0, LEAP.liftOff, windup, 1, 60].map(leapHeight)).toEqual([0, 0, 0, 0, 0]);
    expect([LEAP.top, 0.4, LEAP.dive].map(leapHeight)).toEqual([LEAP.height, LEAP.height, LEAP.height]);
    for (let t = LEAP.liftOff; t < LEAP.top; t += 0.005) expect(leapHeight(t + 0.005)).toBeGreaterThan(leapHeight(t) - 1e-9);
    for (let t = LEAP.dive; t < windup; t += 0.005) expect(leapHeight(t + 0.005)).toBeLessThan(leapHeight(t));
  });

  it('carries him to the aim but no farther than its range, on an even way the camera can follow', () => {
    for (const [aim, lands] of [[0, 0], [2.5, 2.5], [6, 6], [15, REQUIEM.range]] as const) {
      const w = arena();
      let most = 0;
      const log = run(w, press(Slot.Ultimate, { aimX: aim, aimZ: 0 }), 45, () => (most = Math.max(most, Math.hypot(w.hero.x - w.hero.px, w.hero.z - w.hero.pz))));
      expect(w.hero.x).toBeCloseTo(lands, 5);
      expect(only(log, Ev.SkillImpact, Slot.Ultimate)[0]!.x).toBeCloseTo(lands, 5);
      expect(most).toBeLessThan(0.25);
    }
  });

  it('keeps him out of reach of blows, burning ground, shoves and ailments from lift-off to impact', () => {
    const struck: number[] = [];
    for (let k = 1; k <= 45; k++) {
      const w = arena();
      leapTo(w, 0, 5, k);
      if (damageHero(w, 10, -1, 0) >= 0) struck.push(k);
      const { x, z } = w.hero;
      pushHero(w, 1, 0, 9);
      debuffHero(w, BuffId.Burning, 5, 50);
      if (w.hero.y > 0) {
        expect(w.hero.kx).toBe(0);
        expect(w.hero.buffs[BuffId.Burning]).toBe(0);
        run(w, input(), 1);
        expect(Math.hypot(w.hero.x - x, w.hero.z - z)).toBeLessThan(0.25);
      }
    }
    expect(struck).toEqual([1, 2, 3, 4, 5, 6, 7, 38, 39, 40, 41, 42, 43, 44, 45]);
  });

  it('is hit by a burning floor again once he stands in it', () => {
    const w = arena();
    const s = hazardSpec(HazardKind.FirePatch, HazardShape.Circle, 1, 0, 5, 3);
    s.dur = 5;
    s.tickEvery = 0.1;
    s.damage = 5;
    spawnHazard(w, s);
    const hits = only(leapTo(w, 0, 5, 60), Ev.HeroHit);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]!.step).toBeGreaterThanOrEqual(IMPACT);
  });
});

describe('the tolls of Requiem', () => {
  it('ring on where he landed while he walks away, with the damage of three', () => {
    const w = arena({ mods: { [Slot.Ultimate]: SkillMod.fourthPulse } });
    const i = dummy(w, 0, 7);
    const inp = press(Slot.Ultimate, { aimX: 0, aimZ: 5 });
    const log = run(w, inp, FREE);
    inp.moveX = 1;
    log.push(...run(w, inp, seconds(1.5)).map((e) => ({ ...e, step: e.step + FREE })));
    const tolls = only(log, Ev.SkillImpact, Slot.Ultimate);
    expect(tolls.map((e) => [e.b, e.v])).toEqual([[0, 4.5], [1, 6.5], [2, 8.5], [3, MODS.fourthPulse.radius]]);
    for (const t of tolls) expect([t.x, t.z]).toEqual([tolls[0]!.x, tolls[0]!.z]);
    expect(tolls.map((t) => Math.round((t.step - tolls[0]!.step) * FIXED_DT * 100) / 100)).toEqual([0, 0.35, 0.8, 1.3]);
    expect(w.hero.x).toBeGreaterThan(5);
    // Empowered by the skill itself from the first toll on; what follows also meets the Vulnerable it leaves.
    const hits = only(log, Ev.EnemyHit, i).map((e) => e.v);
    const blow = 20 * REQUIEM.steps[0]!.coef;
    expect(hits).toHaveLength(4);
    expect(hits[1]! / hits[0]!).toBeCloseTo(1.2, 4);
    expect(hits[2]! / hits[1]!).toBeCloseTo(1, 4);
    expect(hits[3]! / hits[2]!).toBeCloseTo(MODS.fourthPulse.coef / REQUIEM.steps[0]!.coef, 4);
    expect(hits[0]!).toBeGreaterThanOrEqual(blow);
  });

  it('outlive the hero but not his vows', () => {
    const fallen = arena();
    leapTo(fallen, 0, 0);
    damageHero(fallen, 1e9, -1, 0);
    expect(fallen.hero.dead).toBe(1);
    expect(only(run(fallen, input(), 60), Ev.SkillImpact, Slot.Ultimate).map((e) => e.b)).toEqual([1, 2]);

    const other = arena();
    leapTo(other, 0, 0);
    changeClass(other, ClassId.Rimebinder, 1, 1);
    expect(only(run(other, input(), 60), Ev.SkillImpact)).toEqual([]);
  });

  it('leave nothing ringing behind a modifier that was given back in between', () => {
    const w = arena({ mods: { [Slot.Ultimate]: SkillMod.fourthPulse } });
    const log = leapTo(w, 0, 0, IMPACT + seconds(1));
    w.stats.skillMods[Slot.Ultimate] = 0;
    log.push(...run(w, input(), 240));
    expect(only(log, Ev.SkillImpact, Slot.Ultimate).length).toBeLessThanOrEqual(4);
  });
});

describe('where a leap comes down', () => {
  it('stops in front of a wall and of a raised wall', () => {
    const w = arena({ walls: [[-5, 3, 5, 3.5]] });
    leapTo(w, 0, 5);
    expect(w.hero.z).toBeGreaterThan(2);
    expect(w.hero.z).toBeLessThanOrEqual(3 - HERO.radius + 0.01);
  });

  it('clears a low wall he could walk around, but not into a place it closes off', () => {
    const w = arena({ low: [[-5, 2, 5, 3]] });
    leapTo(w, 0, 5);
    expect(w.hero.z).toBeCloseTo(5, 1);
    const pen = arena({ low: [[-5, 2, 5, 3], [-5, 8, 5, 9], [-5, 2, -4, 9], [4, 2, 5, 9]] });
    leapTo(pen, 0, 5);
    expect(pen.hero.z).toBeLessThanOrEqual(2 - HERO.radius + 0.01);
    expect(pen.hero.z).toBeGreaterThan(1);
  });

  it('never comes down on a low wall: past it, or in front of it', () => {
    for (let z = 1; z <= 6; z += 0.25) {
      const w = arena({ low: [[-5, 2, 5, 3]] });
      leapTo(w, 0, z, IMPACT);
      expect(isOpen(w.nav, w.hero.x, w.hero.z, HERO.radius), `aim ${z}`).toBe(true);
      expect(w.hero.z).toBeLessThanOrEqual(z + 1e-6);
    }
  });

  it('lands in front of a heavy body and among light ones', () => {
    const w = arena();
    const giant = dummy(w, 0, 5, { type: EnemyType.Hauler });
    leapTo(w, 0, 5, IMPACT);
    expect(5 - w.hero.z).toBeGreaterThanOrEqual(HERO.radius + w.enemies.radius[giant]!);
    expect(5 - w.hero.z).toBeLessThan(HERO.radius + ENEMIES[EnemyType.Hauler]!.radius * 1.3 + 0.2);
    const crowd = arena();
    dummy(crowd, 0, 5);
    leapTo(crowd, 0, 5, IMPACT);
    expect(crowd.hero.z).toBeGreaterThan(4.8);
  });

  it('puts a hero who changes his class in mid-air down on the ground he was heading for', () => {
    const w = arena();
    leapTo(w, 5, 0, 20);
    expect(w.hero.y).toBeGreaterThan(0);
    changeClass(w, ClassId.Rimebinder, 1, 1);
    expect([w.hero.y, w.hero.x]).toEqual([0, 5]);
  });

  const START = new Rng(5);
  const ground = { x: 0, z: 0 };
  /** Leaps from random places a hero can stand on into random directions. Returns readable mistakes. */
  function leapAround(level: LevelDef, open: boolean, count: number): string[] {
    const stats = createStats();
    const w = createWorld({ ...level, spawns: [], boss: null }, stats, 1);
    resetHero(w);
    w.debug.noCooldown = true;
    // A run that is over: nobody opens or shuts a gate.
    w.director = createDirector(w.level, 'waves');
    w.director.over = 1;
    // The way on foot, worked out apart from the sim: gates as they are, pots smashed as the impact does.
    const bare = createNav({ ...level, breakables: [] });
    level.gates.forEach((_, g) => {
      if (!open) return;
      setGate(bare, g, true);
      setGate(w.nav, g, true);
    });
    const walk = new Walk(level, bare, HERO.radius - 0.02);
    const bad: string[] = [];
    for (let n = 0, tries = 0; n < count && tries < count * 400; tries++) {
      const x = level.originX + START.next() * level.w * CELL;
      const z = level.originZ + START.next() * level.h * CELL;
      if (!isOpen(w.nav, x, z, HERO.radius)) continue;
      // A gap between two props that a body fits into but could never have walked into is no place to leap from.
      if (!nearestOpen(bare, x, z, HERO.radius, ground, 1) || !walkLine(bare, x, z, ground.x, ground.z, HERO.radius - 0.02)) continue;
      n++;
      placeHero(w, x, z, 0);
      const a = START.next() * Math.PI * 2;
      const from = `${level.id} ${x.toFixed(2)}, ${z.toFixed(2)} at ${a.toFixed(2)}`;
      leapTo(w, x + Math.sin(a) * 9, z + Math.cos(a) * 9, IMPACT + 26);
      const h = w.hero;
      if (h.y !== 0) bad.push(`${from}: still in the air`);
      if (Math.hypot(h.x - x, h.z - z) > REQUIEM.range + 0.05) bad.push(`${from}: too far`);
      if (cellOf(level, h.x, h.z) < 0 || !isOpen(bare, h.x, h.z, HERO.radius - 0.03)) bad.push(`${from}: lands in something solid`);
      // Nobody gets to the other side of a shut gate, from neither side.
      if (walk.near(h.x, h.z, 0.4) !== walk.near(x, z, 0.4)) bad.push(`${from}: lands where he cannot walk to`);
      if (!lineOfSight(bare, x, z, h.x, h.z)) bad.push(`${from}: went through a wall or a gate`);
    }
    return bad;
  }

  it.each([['shut', false], ['open', true]])('is ground he can walk to everywhere in the campaign, gates %s', (_, open) => {
    expect(leapAround(buildMourngate(), open, 250)).toEqual([]);
  });

  it('is ground he can walk to in the arenas and in dungeons of every tier', () => {
    const levels = [buildArena('boss', { boss: true }), buildArena('snow')];
    for (let tier = 0; tier < 6; tier++) levels.push(generateDungeon(47 + tier, tier));
    for (const level of levels) for (const open of [false, true]) expect(leapAround(level, open, 40)).toEqual([]);
  });
});
