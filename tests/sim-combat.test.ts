import { describe, expect, it } from 'vitest';
import { FIXED_DT } from '@/game/core/constants';
import { Ev, HitFlag } from '@/game/core/events';
import {
  Affix, BreakableKind, BuffId, ClassId, DamageType, EnemyState, EnemyType, HazardKind, HazardShape, HeroState, Life, LootKind, ProjectileKind,
  Rarity, Reaction, Slot, SLOT_COUNT, Status, Tier,
} from '@/game/core/ids';
import { Rng } from '@/game/core/rng';
import { applyStatus, damageEnemy, damageHero, giveBarrier, giveLife, grantBuff, rollHit, setBlow, strikeCircle, strikeEnemy } from '@/game/sim/combat';
import { hazardSpec, pointInHazard, spawnBurst, spawnHazard } from '@/game/sim/hazards';
import { respawnHero } from '@/game/sim/hero';
import { dropGold, dropItem, dropLoot, pickup } from '@/game/sim/loot';
import { isOpen } from '@/game/sim/nav';
import { PIERCE_ALL, projectileSpec, spawnProjectile } from '@/game/sim/projectiles';
import { AFFIX, BOSS, COMBAT, HAZARD, HERO, LEGENDARY, LOOT, MODS, REACTION, STATUS } from '@/game/sim/tuning';
import type { World } from '@/game/sim/world';
import { generateItem } from '@/game/systems/item-gen';
import { LegendaryPower } from '@/game/systems/items-powers';
import { SkillMod } from '@/game/systems/skill-tree';
import { DungeonAffix } from '@/game/systems/tiers';
import { arena, bit, dummy, input, only, press, run, seconds } from './sim-arena';

const strike = (w: World, i: number, coef: number, dtype: number = DamageType.Physical, weight = 0): void => strikeEnemy(w, i, setBlow(Slot.Basic, coef, dtype, weight, 0), 0, 1);
/** Life lost so far. */
const lost = (w: World, i: number): number => w.enemies.maxHp[i]! - w.enemies.hp[i]!;

describe('hero hits', () => {
  it('rolls inside the weapon range, scaled by coefficient, rank and type', () => {
    const w = arena({ stats: { damageMin: 10, damageMax: 30 } });
    w.stats.typeDamage[DamageType.Fire] = 0.5;
    w.stats.skillRank[Slot.Core] = 2;
    let low = Infinity;
    let high = 0;
    for (let k = 0; k < 500; k++) {
      const { amount } = rollHit(w, 2, Slot.Core);
      low = Math.min(low, amount);
      high = Math.max(high, amount);
    }
    const scale = 2 * 1.5 * 1.12;
    expect(low).toBeGreaterThanOrEqual(10 * scale);
    expect(low).toBeLessThan(11 * scale);
    expect(high).toBeLessThanOrEqual(30 * scale);
    expect(high).toBeGreaterThan(29 * scale);
  });

  it('crits by chance and lets a barrier feed overpower', () => {
    const w = arena({ stats: { critChance: 0.3, critDamage: 1 } });
    let crits = 0;
    for (let k = 0; k < 4000; k++) {
      const { amount, flags } = rollHit(w, 1, Slot.Basic);
      crits += flags & HitFlag.Crit ? 1 : 0;
      expect(amount).toBeCloseTo(flags & HitFlag.Crit ? 40 : 20);
    }
    expect(crits / 4000).toBeCloseTo(0.3, 1);
    const o = arena({ stats: { overpowerChance: 1, overpowerDamage: 0.5, maxHp: 100 } });
    const bare = rollHit(o, 1, Slot.Basic).amount;
    giveBarrier(o, 100, 5);
    expect(bare).toBeCloseTo(30);
    expect(rollHit(o, 1, Slot.Basic).amount).toBeCloseTo(20 * (1.5 + COMBAT.overpowerFromBarrier));
  });

  it('Hollow Crown adds crit chance per nearby enemy up to its cap', () => {
    const w = arena({ stats: { powers: LegendaryPower.hollowCrown } });
    for (let k = 0; k < 20; k++) dummy(w, -5 + k * 0.5, 3);
    dummy(w, 15, 15);
    run(w, input(), 2);
    expect(w.hero.crowd).toBe(LEGENDARY.hollowCrown.max);
  });

  it('adds the vulnerable bonus to hits and the smaller flat one to damage over time', () => {
    const w = arena({ stats: { vulnerableDamage: 0.6 } });
    const i = dummy(w, 0, 3);
    applyStatus(w, i, Status.Vulnerable, 3, 0);
    expect(damageEnemy(w, i, 100, DamageType.Physical, 0, 0, 1, 0)).toBeCloseTo(160);
    expect(damageEnemy(w, i, 100, DamageType.Fire, HitFlag.Dot, 0, 1, 0)).toBeCloseTo(100 * (1 + STATUS.vulnerableBonus));
    expect(only(run(w, input(), 1), Ev.EnemyHit).map((e) => (e.flags & HitFlag.Vulnerable) > 0)).toEqual([true, true]);
  });

  it('breaks shields before life', () => {
    const w = arena();
    const i = dummy(w, 0, 3, { hp: 100 });
    w.enemies.shield[i] = 30;
    expect(damageEnemy(w, i, 20, 0, 0, 0, 1, 0)).toBe(0);
    expect(w.events.items[w.events.count - 1]!.flags & HitFlag.Blocked).toBeTruthy();
    expect(damageEnemy(w, i, 20, 0, 0, 0, 1, 0)).toBeCloseTo(10);
    expect(w.enemies.shield[i]).toBe(0);
  });

  it('pushes light bodies farther than heavy and elite ones', () => {
    const w = arena({ ai: true });
    w.debug.god = true;
    const husk = dummy(w, -4, 6);
    const elite = dummy(w, 0, 6, { tier: Tier.Elite });
    const hauler = dummy(w, 6, 6, { type: EnemyType.Hauler });
    for (const i of [husk, elite, hauler]) {
      applyStatus(w, i, Status.Stun, 3, 0);
      damageEnemy(w, i, 1, 0, 0, 0, 1, 6);
    }
    run(w, input(), 30);
    const gone = (i: number): number => w.enemies.z[i]! - 6;
    expect(gone(husk)).toBeGreaterThan(0.5);
    expect(gone(husk)).toBeGreaterThan(gone(elite) * 1.8);
    expect(gone(husk)).toBeGreaterThan(gone(hauler) * 3);
  });

  it('reports a kill once, with overkill, and counts it', () => {
    const w = arena();
    const i = dummy(w, 0, 3, { hp: 50, tier: Tier.Elite });
    damageEnemy(w, i, 75, 0, 0, 0, 1, 0);
    damageEnemy(w, i, 75, 0, 0, 0, 1, 0);
    const log = run(w, input(), 1);
    expect(only(log, Ev.EnemyDeath)).toHaveLength(1);
    expect(only(log, Ev.EnemyDeath)[0]).toMatchObject({ a: i, b: EnemyType.Husk, v: 0.5, w: Tier.Elite });
    expect(w.run).toMatchObject({ kills: 1, eliteKills: 1 });
    expect(w.enemies.alive).toBe(0);
    expect(w.enemies.life[i]).toBe(Life.Dying);
  });
});

describe('statuses', () => {
  it('chill builds up to a freeze and drains when it stops', () => {
    const w = arena();
    const i = dummy(w, 0, 3);
    applyStatus(w, i, Status.Chill, 1, 60);
    expect(w.enemies.freeze[i]).toBe(0);
    applyStatus(w, i, Status.Chill, 1, 40);
    expect(w.enemies.freeze[i]).toBeCloseTo(STATUS.freezeSeconds);
    expect(w.enemies.frost[i]).toBe(0);
    const j = dummy(w, 2, 3);
    applyStatus(w, j, Status.Chill, 0.5, 60);
    run(w, input(), seconds(2.2));
    expect(w.enemies.frost[j]).toBe(0);
  });

  it('a boss shrugs off freezes and stuns, but they fill its stagger bar', () => {
    const w = arena();
    const i = dummy(w, 0, 3, { tier: Tier.Boss });
    applyStatus(w, i, Status.Frozen, 2, 0);
    applyStatus(w, i, Status.Stun, 2, 0);
    expect([w.enemies.freeze[i], w.enemies.stun[i]]).toEqual([0, 0]);
    expect(w.enemies.stagger[i]).toBeGreaterThan(0);
  });

  it('stagger opens an elite once per bar and takes more damage meanwhile', () => {
    const w = arena();
    const i = dummy(w, 0, 3, { tier: Tier.Elite });
    w.enemies.stagger[i] = 0.99;
    strike(w, i, 1);
    expect(w.enemies.status[i]! & Status.Staggered).toBeTruthy();
    expect(w.enemies.state[i]).toBe(EnemyState.Stun);
    const before = lost(w, i);
    damageEnemy(w, i, 100, 0, 0, 0, 1, 0);
    expect(lost(w, i) - before).toBeCloseTo(100 * BOSS.staggerVulnerable * 1.2, 0);
    run(w, input(), seconds(STATUS.staggerSeconds) + 2);
    expect(w.enemies.status[i]! & Status.Staggered).toBe(0);
    expect(w.enemies.stagger[i]).toBe(0);
  });

  it('burn deals its full amount, renews without stacking; bleeding adds up', () => {
    const w = arena();
    const burning = dummy(w, 0, 3);
    applyStatus(w, burning, Status.Burn, 3, 10);
    applyStatus(w, burning, Status.Burn, 3, 10);
    const bleeding = dummy(w, 3, 3);
    applyStatus(w, bleeding, Status.Bleed, 4, 10);
    applyStatus(w, bleeding, Status.Bleed, 4, 10);
    const log = run(w, input(), seconds(5));
    expect(lost(w, burning)).toBeCloseTo(30, 0);
    expect(lost(w, bleeding)).toBeCloseTo(80, 0);
    expect(only(log, Ev.EnemyHit, burning).every((e) => e.flags & HitFlag.Dot)).toBe(true);
    expect(w.enemies.status[burning]).toBe(0);
  });

  it('an interrupted wind-up takes its telegraph with it, affix areas stay', () => {
    const w = arena();
    const i = dummy(w, 0, 3, { type: EnemyType.Votary });
    w.enemies.state[i] = EnemyState.Windup;
    w.enemies.attack[i] = 1;
    const mortar = hazardSpec(HazardKind.MortarRed, HazardShape.Circle, 1, 5, 5, 2);
    mortar.windup = 5;
    mortar.owner = i;
    const a = spawnHazard(w, mortar);
    const bomb = hazardSpec(HazardKind.FrostBomb, HazardShape.Circle, 1, 5, 5, 2);
    bomb.windup = 5;
    bomb.owner = i;
    const b = spawnHazard(w, bomb);
    applyStatus(w, i, Status.Stun, 1, 0);
    expect([w.hazards.active[a], w.hazards.active[b]]).toEqual([0, 1]);
  });
});

describe('reactions', () => {
  const reactions = (w: World): number[] => only(run(w, input(), 8), Ev.Reaction).map((e) => e.b);

  it('Shatter: a heavy hit ends the freeze and hurts the neighbours', () => {
    const w = arena();
    const i = dummy(w, 0, 4);
    const j = dummy(w, 1.5, 4);
    applyStatus(w, i, Status.Frozen, 2, 0);
    strike(w, i, 1, DamageType.Physical, 1);
    expect(w.enemies.freeze[i]).toBeGreaterThan(0);
    strike(w, i, 1, DamageType.Physical, 2);
    expect(w.enemies.freeze[i]).toBe(0);
    expect(reactions(w)).toEqual([Reaction.Shatter]);
    expect(lost(w, j)).toBeCloseTo(20 * REACTION.shatter.share, 1);
  });

  it('Thermal: fire on chill, and only fire', () => {
    const w = arena();
    const i = dummy(w, 0, 4);
    applyStatus(w, i, Status.Chill, 3, 10);
    strike(w, i, 1, DamageType.Holy);
    strike(w, i, 1, DamageType.Fire);
    expect(w.enemies.chill[i]).toBe(0);
    expect(reactions(w)).toEqual([Reaction.Thermal]);
  });

  it('Hemorrhage: overpower collects the rest of the bleeding', () => {
    const w = arena({ stats: { overpowerChance: 1, overpowerDamage: 0 } });
    const i = dummy(w, 0, 4);
    applyStatus(w, i, Status.Bleed, 4, 25);
    strike(w, i, 1);
    expect(reactions(w)).toEqual([Reaction.Hemorrhage]);
    expect(lost(w, i)).toBeCloseTo(20 + 100 * REACTION.hemorrhage.rest, 1);
  });

  it('Detonate: a crit on burning and vulnerable, once per second and target', () => {
    const w = arena({ stats: { critChance: 1 } });
    const i = dummy(w, 0, 4);
    const arm = (): void => {
      applyStatus(w, i, Status.Burn, 3, 1);
      strike(w, i, 1);
    };
    arm();
    applyStatus(w, i, Status.Vulnerable, 9, 0);
    arm();
    arm();
    expect(reactions(w)).toEqual([Reaction.Detonate]);
    run(w, input(), seconds(REACTION.cooldown));
    arm();
    expect(reactions(w)).toEqual([Reaction.Detonate]);
  });
});

describe('swings', () => {
  it('the cleave and its wave hit every enemy in the wedge exactly once, near and far, and nobody behind a wall', () => {
    const w = arena({ walls: [[2, 4, 3, 5]] });
    const inside = [dummy(w, 0, 1), dummy(w, 0.5, 3.6), dummy(w, -1, 5), dummy(w, 0, 6.3), dummy(w, -3, 3)];
    const outside = [dummy(w, 0, 8.5), dummy(w, 0, -2), dummy(w, 3.4, 5.4)];
    const log = run(w, press(Slot.Core), seconds(1));
    for (const i of inside) {
      const direct = only(log, Ev.EnemyHit, i).filter((e) => !(e.flags & HitFlag.Dot));
      expect(direct).toHaveLength(1);
      expect(direct[0]!.v).toBeCloseTo(38);
      expect(w.enemies.burn[i]).toBeGreaterThan(0);
    }
    for (const i of outside) expect(only(log, Ev.EnemyHit, i)).toHaveLength(0);
    const first = only(log, Ev.EnemyHit, inside[0]).at(0)!.step;
    const far = only(log, Ev.EnemyHit, inside[3]).at(0)!.step;
    expect(far - first).toBeGreaterThan(8);
  });

  it('Twin Wave follows with half the damage, burning ground stays', () => {
    const w = arena({ mods: { [Slot.Core]: SkillMod.twinWave | SkillMod.emberground } });
    const i = dummy(w, 0, 3);
    const direct = only(run(w, press(Slot.Core), seconds(1.6)), Ev.EnemyHit, i).filter((e) => !(e.flags & HitFlag.Dot)).map((e) => Math.round(e.v * 10) / 10);
    expect(direct.slice(0, 2)).toEqual([38, 38 * MODS.twinWave.coef]);
    expect(direct.slice(2).length).toBeGreaterThanOrEqual(1);
    expect(direct[2]).toBeCloseTo(20 * MODS.emberground.coef);
  });

  it('crits of the core detonate around the target without setting each other off', () => {
    const w = arena({ stats: { critChance: 1, critDamage: 0 }, mods: { [Slot.Core]: SkillMod.critDetonate } });
    const i = dummy(w, 0, 2);
    const j = dummy(w, 0, 2 + MODS.critDetonate.radius + 6);
    const log = run(w, press(Slot.Core), 40);
    expect(only(log, Ev.HazardFire).filter((e) => e.b === HazardKind.HeroPillar)).toHaveLength(1);
    expect(only(log, Ev.EnemyHit, i).some((e) => Math.abs(e.v - 20 * MODS.critDetonate.coef) < 0.01)).toBe(true);
    expect(only(log, Ev.EnemyHit, j)).toHaveLength(0);
  });

  it('stops time and shakes once per swing, however many it hits', () => {
    const w = arena();
    for (let k = 0; k < 10; k++) dummy(w, -1.5 + k * 0.33, 1.6);
    const log = run(w, press(Slot.Core), 30);
    expect(only(log, Ev.EnemyHit).length).toBeGreaterThanOrEqual(10);
    expect(only(log, Ev.Hitstop)).toHaveLength(1);
    expect(only(log, Ev.Shake)).toHaveLength(1);
  });

  it('hitstop freezes bodies, missiles and telegraphs but not buffs', () => {
    const w = arena({ ai: true });
    const i = dummy(w, 0, 6);
    w.enemies.vx[i] = 3;
    const shot = spawnProjectile(w, projectileSpec(ProjectileKind.WaxOrb, 1, 8, 8, 1, 0, 5, 0.2, 1));
    const s = hazardSpec(HazardKind.SlamRed, HazardShape.Circle, 1, 8, 8, 1);
    s.windup = 9;
    const area = spawnHazard(w, s);
    grantBuff(w, BuffId.Haste, 5);
    w.hitstop = COMBAT.hitstop.boss;
    const before = [w.enemies.x[i], w.projectiles.x[shot], w.hazards.t[area]];
    run(w, input({ moveX: 1 }), 3);
    expect([w.enemies.x[i], w.projectiles.x[shot], w.hazards.t[area]]).toEqual(before);
    expect(w.hero.x).toBe(0);
    expect(w.hero.buffs[BuffId.Haste]).toBeCloseTo(5 - 3 * FIXED_DT, 4);
    run(w, input({ moveX: 1 }), 1);
    expect(w.projectiles.x[shot]).toBeGreaterThan(before[1]!);
    expect(w.hero.x).toBeGreaterThan(0);
  });

  it('Tolling Blow rings on every fifth swing', () => {
    const w = arena({ stats: { powers: LegendaryPower.tollingBlow } });
    dummy(w, 0, 1.6);
    const log = run(w, input({ held: bit(Slot.Basic), pressed: bit(Slot.Basic), stand: true }), seconds(5.9));
    const swings = only(log, Ev.SkillImpact, Slot.Basic).length;
    expect(only(log, Ev.HazardFire)).toHaveLength(Math.floor(swings / 5));
    expect(swings).toBeGreaterThanOrEqual(10);
  });

  it('Shackled Saint takes three more', () => {
    const w = arena({ stats: { powers: LegendaryPower.shackledSaint } });
    for (let k = 0; k < 3; k++) dummy(w, k - 1, 6);
    for (let k = 0; k < 5; k++) dummy(w, k * 1.2 - 2.4, 11.5);
    expect(only(run(w, press(Slot.Tactical, { aimZ: 6 }), 20), Ev.SkillImpact)[0]!.w).toBe(6);
  });

  it('Blood Candle heals a share of life per kill', () => {
    const w = arena({ stats: { maxHp: 500, powers: LegendaryPower.bloodCandle } });
    w.hero.hp = 100;
    damageEnemy(w, dummy(w, 0, 3, { hp: 1 }), 5, 0, 0, 0, 1, 0);
    expect(w.hero.hp).toBeCloseTo(100 + 500 * LEGENDARY.bloodCandle.heal);
  });

  it('Winter Heart shatters frozen corpses, capped by the weapon', () => {
    const shatter = (maxHp: number, frozen: boolean): number => {
      const w = arena({ stats: { powers: LegendaryPower.winterHeart } });
      const i = dummy(w, 0, 5, { hp: maxHp });
      const j = dummy(w, 1.5, 5);
      if (frozen) applyStatus(w, i, Status.Frozen, 2, 0);
      damageEnemy(w, i, maxHp + 1, 0, 0, 0, 1, 0);
      run(w, input(), 30);
      return lost(w, j);
    };
    expect(shatter(100, false)).toBe(0);
    expect(shatter(100, true)).toBeCloseTo(100 * LEGENDARY.winterHeart.life, 1);
    expect(shatter(1e6, true)).toBeCloseTo(20 * LEGENDARY.winterHeart.cap, 0);
  });

  it("Pilgrim's Stride builds while moving and drains while standing", () => {
    const w = arena({ stats: { powers: LegendaryPower.pilgrimStride } });
    const base = rollHit(w, 1, Slot.Basic).amount;
    const inp = input({ moveX: 1 });
    run(w, inp, seconds(LEGENDARY.pilgrimStride.ramp / 2));
    inp.moveX = -1;
    run(w, inp, seconds(LEGENDARY.pilgrimStride.ramp / 2) + 5);
    expect(rollHit(w, 1, Slot.Basic).amount / base).toBeCloseTo(1 + LEGENDARY.pilgrimStride.max);
    run(w, input(), seconds(LEGENDARY.pilgrimStride.ramp / LEGENDARY.pilgrimStride.decay) + 10);
    expect(rollHit(w, 1, Slot.Basic).amount).toBeCloseTo(base);
  });

  it('Grave Echo spreads through a pack over time without running away', () => {
    const w = arena({ stats: { powers: LegendaryPower.graveEcho } });
    for (let k = 0; k < 40; k++) {
      const i = dummy(w, -8 + (k % 10) * 1.6, 4 + Math.floor(k / 10) * 1.6, { hp: 20 });
      w.enemies.hp[i] = 2;
    }
    damageEnemy(w, 0, 50, 0, 0, 0, 1, 0);
    // One corpse at a time: the chain runs through hazards, not through recursion.
    expect(w.run.kills).toBe(1);
    const deaths = only(run(w, input(), seconds(6)), Ev.EnemyDeath);
    expect(deaths).toHaveLength(40);
    expect(new Set(deaths.map((e) => e.a)).size).toBe(40);
    expect(deaths.at(-1)!.step).toBeGreaterThan(20);
    expect(w.hazards.used).toBe(0);
    expect(w.enemies.alive).toBe(0);
  });
});

describe('projectiles', () => {
  const shot = (w: World, o: { x?: number; z?: number; dx?: number; dz?: number; speed?: number; pierce?: number; team?: number; damage?: number; life?: number } = {}): number => {
    const s = projectileSpec(ProjectileKind.FrostShard, o.team ?? 0, o.x ?? 0, o.z ?? 0, o.dx ?? 0, o.dz ?? 1, o.speed ?? 20, 0.2, o.damage ?? 10);
    s.pierce = o.pierce ?? 0;
    s.life = o.life ?? 3;
    return spawnProjectile(w, s);
  };

  it.each([20, 90, 400])('never tunnels through a half-metre wall at %i m/s', (speed) => {
    const w = arena({ walls: [[-20, 5, 20, 5.5]] });
    const behind = dummy(w, 0, 6.2);
    const front = dummy(w, 6, 4.5);
    shot(w, { speed });
    shot(w, { speed, x: 6 });
    const log = run(w, input(), 60);
    expect(only(log, Ev.EnemyHit, behind)).toHaveLength(0);
    expect(only(log, Ev.EnemyHit, front)).toHaveLength(1);
    expect(only(log, Ev.ProjectileHit)).toHaveLength(2);
    for (const e of only(log, Ev.ProjectileHit)) expect(e.z).toBeLessThanOrEqual(5);
    expect(w.projectiles.used).toBe(0);
  });

  it('hits the first body on its way, not the closest to the end of the step', () => {
    const w = arena();
    const second = dummy(w, 0, 4);
    const first = dummy(w, 0, 3);
    shot(w, { speed: 400 });
    const log = run(w, input(), 5);
    expect(only(log, Ev.EnemyHit).map((e) => e.a)).toEqual([first]);
    expect(lost(w, second)).toBe(0);
  });

  it('pierces the given number of bodies and hits each once, even when two overlap', () => {
    const w = arena();
    const row = [dummy(w, 0, 3), dummy(w, 0.1, 3.2), dummy(w, 0, 5), dummy(w, 0, 7)];
    shot(w, { pierce: 2, speed: 6 });
    const log = run(w, input(), 120);
    expect(row.map((i) => only(log, Ev.EnemyHit, i).length)).toEqual([1, 1, 1, 0]);
    const all = arena();
    const two = [dummy(all, 0, 3), dummy(all, 0.1, 3.1)];
    shot(all, { pierce: PIERCE_ALL, speed: 2 });
    const slow = run(all, input(), 200);
    expect(two.map((i) => only(slow, Ev.EnemyHit, i).length)).toEqual([1, 1]);
  });

  it('an evaded shot flies on, a hit one is gone', () => {
    const w = arena();
    shot(w, { team: 1, z: 6, dz: -1, speed: 40 });
    w.hero.iframes = 1;
    const log = run(w, input(), 20);
    expect(only(log, Ev.HeroHit)).toHaveLength(0);
    expect(w.projectiles.used).toBe(1);
    w.hero.iframes = 0;
    shot(w, { team: 1, z: 6, dz: -1, speed: 40, damage: 25 });
    expect(only(run(w, input(), 20), Ev.HeroHit).map((e) => e.v)).toEqual([25]);
  });

  it('Mirror Shroud slows a missile and sends it back', () => {
    const w = arena({ classId: ClassId.Rimebinder, mods: { [Slot.Guard]: SkillMod.mirrorShroud } });
    const i = dummy(w, 0, 12);
    run(w, press(Slot.Guard), 20);
    const s = projectileSpec(ProjectileKind.WaxOrb, 1, 0, 11, 0, -1, 14, 0.2, 40);
    s.owner = i;
    spawnProjectile(w, s);
    const log = run(w, input(), seconds(2.5));
    expect(only(log, Ev.HeroHit)).toHaveLength(0);
    expect(only(log, Ev.EnemyHit, i)).toHaveLength(1);
  });

  it('a full pool drops the newest request and recovers', () => {
    const w = arena();
    for (let k = 0; k < w.projectiles.cap; k++) expect(shot(w, { life: 0.1 })).toBe(k);
    expect(shot(w)).toBe(-1);
    run(w, input(), 10);
    expect(w.projectiles.used).toBe(0);
    expect(shot(w)).toBe(0);
  });
});

describe('hazards', () => {
  const area = (w: World, shape: number, r: number, o: Partial<ReturnType<typeof hazardSpec>> = {}): number =>
    spawnHazard(w, Object.assign(hazardSpec(HazardKind.SlamRed, shape, 1, 0, 0, r), o));

  it('tests every shape with and without a body radius', () => {
    const w = arena();
    const circle = area(w, HazardShape.Circle, 2);
    expect([pointInHazard(w, circle, 0, 1.9, 0), pointInHazard(w, circle, 0, 2.1, 0), pointInHazard(w, circle, 0, 2.1, 0.2), pointInHazard(w, circle, 0, 1.9, -0.2)]).toEqual([true, false, true, false]);
    const ring = area(w, HazardShape.Ring, 5, { r2: 4 });
    expect([pointInHazard(w, ring, 0, 3.5, 0), pointInHazard(w, ring, 0, 4.5, 0), pointInHazard(w, ring, 3.8, 0, 0.3)]).toEqual([false, true, true]);
    const cone = area(w, HazardShape.Cone, 4, { r2: Math.PI / 4, yaw: Math.PI / 2 });
    expect([pointInHazard(w, cone, 3, 0, 0), pointInHazard(w, cone, 0, 3, 0), pointInHazard(w, cone, 2, 2.2, 0), pointInHazard(w, cone, 2, 2.2, 0.3), pointInHazard(w, cone, -0.2, 0, 0.3)]).toEqual([true, false, false, true, true]);
    const wide = area(w, HazardShape.Cone, 4, { r2: (110 * Math.PI) / 180, yaw: Math.PI });
    expect([pointInHazard(w, wide, 3, 0, 0), pointInHazard(w, wide, 0, 3, 0), pointInHazard(w, wide, 0, -3, 0)]).toEqual([true, false, true]);
    const rect = area(w, HazardShape.Rect, 6, { r2: 1, yaw: Math.PI / 2 });
    expect([pointInHazard(w, rect, 5, 0.9, 0), pointInHazard(w, rect, -0.5, 0, 0), pointInHazard(w, rect, 5, 1.2, 0), pointInHazard(w, rect, 5, 1.2, 0.3)]).toEqual([true, false, false, true]);
  });

  it('waits for the whole wind-up, hits once, and leaves', () => {
    const w = arena();
    area(w, HazardShape.Circle, 2, { windup: 0.5, damage: 30 });
    const early = run(w, input(), 29);
    expect(only(early, Ev.HeroHit)).toHaveLength(0);
    const late = run(w, input(), 10);
    expect(only(late, Ev.HazardFire)[0]!.step).toBe(1);
    expect(only(late, Ev.HeroHit).map((e) => e.v)).toEqual([30]);
    expect(w.hazards.used).toBe(0);
  });

  it('is forgiving at the edge', () => {
    const w = arena();
    area(w, HazardShape.Circle, 2, { x: 2 + HAZARD.heroPad + 0.05, damage: 30 });
    expect(only(run(w, input(), 2), Ev.HeroHit)).toHaveLength(0);
  });

  it('ticks at its rate for its time', () => {
    const w = arena();
    area(w, HazardShape.Circle, 3, { dur: 2, tickEvery: 0.5, damage: 5 });
    const hits = only(run(w, input(), seconds(3)), Ev.HeroHit);
    expect(hits.length).toBeGreaterThanOrEqual(4);
    expect(hits.length).toBeLessThanOrEqual(5);
    expect(hits.slice(1).every((e) => e.flags & HitFlag.Dot)).toBe(true);
  });

  it('a growing ring hits once as it passes, not before and not twice', () => {
    const w = arena();
    area(w, HazardShape.Ring, 1.3, { r2: 0, z: 6, grow: 9, dur: 1.5, damage: 10 });
    const hits = only(run(w, input(), seconds(2)), Ev.HeroHit);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.step * FIXED_DT).toBeGreaterThan(0.4);
  });

  it('a ring can be evaded, but still hits when the evade ends inside it', () => {
    const through = arena();
    area(through, HazardShape.Ring, 1.3, { r2: 0, z: 6, grow: 9, dur: 1.5, damage: 10 });
    run(through, input(), 28);
    expect(only(run(through, press(Slot.Evade, { aimZ: 9 }), 60), Ev.HeroHit)).toHaveLength(0);
    const w = arena();
    area(w, HazardShape.Ring, 3, { r2: 0, dur: 1, damage: 10 });
    w.hero.iframes = 0.2;
    const hits = only(run(w, input(), 60), Ev.HeroHit);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.step).toBeGreaterThanOrEqual(12);
  });

  it('the gap of a ring is safe for a body that fits into it', () => {
    const w = arena();
    const o = { r2: 0, z: 6, grow: 9, dur: 1.5, damage: 10, yaw: Math.PI };
    area(w, HazardShape.Ring, 1.3, { ...o, gap: 0.3 });
    expect(only(run(w, input(), seconds(2)), Ev.HeroHit)).toHaveLength(0);
    area(w, HazardShape.Ring, 1.3, { ...o, gap: 0.01 });
    expect(only(run(w, input(), seconds(2)), Ev.HeroHit)).toHaveLength(1);
  });

  it('the death of the owner stops wind-ups, except those that outlive it', () => {
    const w = arena();
    const i = dummy(w, 0, 8, { hp: 10 });
    area(w, HazardShape.Circle, 2, { owner: i, windup: 0.5, damage: 10 });
    area(w, HazardShape.Circle, 2, { owner: i, windup: 0.5, damage: 20, keep: true });
    damageEnemy(w, i, 99, 0, 0, 0, 1, 0);
    expect(only(run(w, input(), 60), Ev.HeroHit).map((e) => [e.v, e.a])).toEqual([[20, -1]]);
  });

  it('frost bombs hold the hero, poise stops a second hold', () => {
    const w = arena();
    const bomb = { damage: 1, status: Status.Frozen, statusTime: 0.5 };
    area(w, HazardShape.Circle, 2, bomb);
    run(w, input({ moveX: 1 }), 2);
    expect(w.hero.state).toBe(HeroState.Stagger);
    run(w, input({ moveX: 1 }), 32);
    expect(w.hero.state).toBe(HeroState.Move);
    area(w, HazardShape.Circle, 9, bomb);
    run(w, input({ moveX: 1 }), 2);
    expect(w.hero.state).toBe(HeroState.Move);
  });

  it('extra explosions never take the last slots from telegraphs', () => {
    const w = arena();
    let n = 0;
    while (spawnBurst(w, 0, 0, 1, 1, 0, 1, 0) >= 0) n++;
    expect(n).toBe(w.hazards.cap - HAZARD.reserve);
    for (let k = 0; k < HAZARD.reserve; k++) expect(area(w, HazardShape.Circle, 1, { windup: 1 })).toBeGreaterThanOrEqual(0);
    expect(area(w, HazardShape.Circle, 1)).toBe(-1);
    run(w, input(), 70);
    expect(w.hazards.used).toBe(0);
  });
});

describe('damage to the hero', () => {
  it('is reduced by armour, and by resistance when it is not physical', () => {
    const w = arena({ stats: { damageReduction: 0.5, resist: 0.4, maxHp: 1000 } });
    w.hero.poise = 9;
    expect(damageHero(w, 100, -1, 0)).toBeCloseTo(50);
    expect(damageHero(w, 100, -1, 0, DamageType.Fire)).toBeCloseTo(30);
    expect(w.hero.hp).toBeCloseTo(920);
  });

  it('answers with thorns and the thorned ward, and feeds vampires', () => {
    const w = arena({ stats: { thorns: 7, maxHp: 1000 }, mods: { [Slot.Guard]: SkillMod.thornedWard } });
    const i = dummy(w, 0, 6, { hp: 500, affix: Affix.Vampiric });
    w.enemies.hp[i] = 300;
    damageHero(w, 50, i, 0);
    expect(w.enemies.hp[i]).toBeCloseTo(300 + 50 * AFFIX[Affix.Vampiric]!.heal! - 7);
    grantBuff(w, BuffId.Aegis, 5);
    w.enemies.hp[i] = 300;
    damageHero(w, 50, i, 0);
    expect(w.enemies.hp[i]).toBeCloseTo(300 + 50 * 0.8 * AFFIX[Affix.Vampiric]!.heal! - 7 - 20 * MODS.thornedWard.coef);
  });

  it('a heavy blow interrupts and pushes, but not twice in a row', () => {
    const w = arena({ stats: { maxHp: 1000 } });
    const i = dummy(w, 0, 3);
    damageHero(w, 10, i, HitFlag.Heavy);
    expect(w.hero.state).toBe(HeroState.Stagger);
    run(w, input(), seconds(HERO.staggerTime) + 2);
    expect(w.hero.state).toBe(HeroState.Idle);
    expect(w.hero.z).toBeLessThan(-0.3);
    damageHero(w, 10, i, HitFlag.Heavy);
    expect(w.hero.state).toBe(HeroState.Idle);
  });

  it('dungeon affixes change healing and prices', () => {
    const w = arena({ stats: { maxHp: 1000 } });
    w.hero.hp = 100;
    giveLife(w, 100);
    w.tier.affixes = DungeonAffix.famine | DungeonAffix.heavyTithe;
    giveLife(w, 100);
    expect(w.hero.hp).toBeCloseTo(260);
    run(w, press(Slot.Core), 20);
    expect(w.hero.resource).toBeCloseTo(70);
  });
});

describe('loot and breakables', () => {
  it('lands on free floor, apart from each other, after its flight', () => {
    const w = arena({ walls: [[1, -3, 3, 3]] });
    dropLoot(w, 0.6, 0, Tier.Boss, 0);
    const l = w.loot;
    const spots: [number, number][] = [];
    for (let i = 0; i < l.cap; i++) if (l.active[i]) spots.push([l.x[i]!, l.z[i]!]);
    expect(spots.length).toBeGreaterThanOrEqual(12);
    spots.forEach(([x, z], i) => {
      expect(isOpen(w.nav, x, z, LOOT.clearance)).toBe(true);
      expect(x).toBeLessThan(1);
      for (const [ox, oz] of spots.slice(i + 1)) expect(Math.hypot(x - ox, z - oz)).toBeGreaterThanOrEqual(LOOT.spacing - 1e-5);
    });
    expect(w.lootItems.size).toBe(LOOT.tier[Tier.Boss]!.items);
    expect([...w.lootItems.values()].some((it) => it.rarity >= Rarity.Legendary)).toBe(true);
  });

  it('coins fly to the hero only after landing; amounts add up', () => {
    const w = arena({ stats: { goldFind: 1 } });
    dropGold(w, 1.2, 0, 10);
    const log = run(w, input(), 60);
    const pick = only(log, Ev.LootPickup)[0]!;
    expect(pick).toMatchObject({ v: 20, w: LootKind.Gold });
    expect(pick.step * FIXED_DT).toBeGreaterThanOrEqual(LOOT.arc);
    expect(w.run.gold).toBe(20);
    expect(w.loot.used).toBe(0);
  });

  it('items wait for a walk over them, stay in lootItems, and wait for room in the bag', () => {
    const w = arena();
    const item = generateItem(new Rng(3), 5, Rarity.Rare, undefined, 0);
    const i = dropItem(w, 5, 0, item);
    w.bagFull = true;
    const inp = press(Slot.Basic, { aimX: w.loot.x[i]!, aimZ: w.loot.z[i]! });
    expect(only(run(w, inp, seconds(2)), Ev.LootPickup)).toHaveLength(0);
    w.bagFull = false;
    const pick = only(run(w, input(), 2), Ev.LootPickup)[0]!;
    expect(w.lootItems.get(pick.v)).toBe(item);
    expect(pickup(w, i)).toBe(false);
  });

  it('makes room for an item by paying out old gold', () => {
    const w = arena();
    for (let k = 0; k < w.loot.cap; k++) dropGold(w, 8, 8, 1);
    run(w, input(), 30);
    expect(w.loot.used).toBe(w.loot.cap);
    dropGold(w, 8, 8, 1);
    expect(dropItem(w, 8, 8, generateItem(new Rng(1), 1, Rarity.Magic, undefined, 0))).toBeGreaterThanOrEqual(0);
    expect(w.loot.used).toBe(w.loot.cap);
    expect(w.run.gold).toBe(1);
  });

  it('refills flasks: a boss always leaves a potion, and more husks have to die for one than champions', () => {
    const potions = (tier: number, kills: number): number => {
      const w = arena({ seed: 3 });
      let n = 0;
      for (let k = 0; k < kills; k++) {
        dropLoot(w, 0, 6, tier, 0);
        for (let i = 0; i < w.loot.cap; i++) {
          if (w.loot.active[i] && w.loot.kind[i] === LootKind.Potion) n++;
          w.loot.active[i] = 0;
        }
        w.loot.used = 0;
      }
      return n / kills;
    };
    expect(potions(Tier.Boss, 5)).toBe(1);
    for (const tier of [Tier.Normal, Tier.Champion, Tier.Elite]) {
      const { potion } = LOOT.tier[tier]!;
      expect(potions(tier, 2000), `tier ${tier}`).toBeGreaterThan(potion * 0.6);
      expect(potions(tier, 2000), `tier ${tier}`).toBeLessThan(potion * 1.4);
    }
  });

  it('health globes wait until they are needed', () => {
    const w = arena({ stats: { maxHp: 100 } });
    dropLoot(w, 1.5, 0, Tier.Boss, 0);
    run(w, input(), 120);
    const globes = (): number => w.loot.kind.reduce((n, k, i) => n + (w.loot.active[i] && k === LootKind.HealthGlobe ? 1 : 0), 0);
    expect(globes()).toBe(1);
    w.hero.hp = 40;
    run(w, input({ aimX: 1.5 }), 60);
    if (globes() === 1) run(w, press(Slot.Basic, { aimX: 1.5, aimZ: 0 }), 60);
    expect(globes()).toBe(0);
    expect(w.hero.hp).toBeCloseTo(100 * (0.4 + LOOT.globeHeal));
  });

  it('swings and evades break urns once and clear the way', () => {
    const w = arena({ breakables: [{ kind: BreakableKind.Urn, x: 0, z: 1.5, rotY: 0 }, { kind: BreakableKind.Barrel, x: 0, z: -2, rotY: 0 }] });
    const log = run(w, press(Slot.Basic, { stand: true }), 40);
    expect(only(log, Ev.Break).map((e) => [e.a, e.b])).toEqual([[0, BreakableKind.Urn]]);
    expect(isOpen(w.nav, 0, 1.5, 0.3)).toBe(true);
    expect(isOpen(w.nav, 0, -2, 0.3)).toBe(false);
    expect(only(run(w, press(Slot.Evade, { aimZ: -9 }), 30), Ev.Break)).toHaveLength(1);
    expect(w.hero.z).toBeLessThan(-HERO.evadeDistance * 0.93);
  });
});

describe('the whole sim', () => {
  const MOVES = [Slot.Basic, Slot.Core, Slot.Tactical, Slot.Guard, Slot.Ultimate, Slot.Swap, Slot.Evade, Slot.Potion];

  /** Button mashing against a mixed pack, with every modifier and power switched on. */
  function chaos(seed: number, classId: number, steps: number): World {
    const w = arena({
      seed, classId, ai: true, walls: [[-4, 6, 4, 7], [6, -6, 7, 6]],
      breakables: [{ kind: 0, x: 3, z: 3, rotY: 0 }, { kind: 2, x: -3, z: -3, rotY: 0.4 }],
      stats: { powers: 0x3ff, critChance: 0.4, overpowerChance: 0.2, resourceRegen: 30, evadeCharges: 3, evadeCooldown: 1.5, cooldownReduction: 0.4, hpRegen: 20, thorns: 5 },
      mods: Object.fromEntries(Array.from({ length: SLOT_COUNT }, (_, s) => [s, 7])),
    });
    const hand = new Rng(seed * 31 + 1);
    const inp = input();
    for (let k = 0; k < steps; k++) {
      if (k % 90 === 0) {
        for (let n = 0; n < 6; n++) {
          dummy(w, hand.range(-12, 12), hand.range(-12, 12), { type: hand.int(0, 3), tier: hand.int(0, 2), hp: 150, affix: hand.int(0, 255) });
        }
      }
      if (k % 7 === 0) {
        inp.pressed = bit(hand.pick(MOVES));
        inp.held = hand.chance(0.6) ? bit(hand.pick(MOVES)) : 0;
        inp.aimX = hand.range(-9, 9);
        inp.aimZ = hand.range(-9, 9);
        const walks = hand.chance(0.4);
        inp.moveX = walks ? hand.range(-1, 1) : 0;
        inp.moveZ = walks ? hand.range(-1, 1) : 0;
        inp.stand = hand.chance(0.2);
        inp.hoverEnemy = hand.int(-1, 20);
        inp.hoverLoot = hand.int(-1, 20);
        inp.interact = hand.chance(0.1);
      }
      run(w, inp, 1);
      if (w.hero.dead) respawnHero(w);
    }
    return w;
  }

  const numbers = (pool: object): Float32Array[] => Object.values(pool).filter((v): v is Float32Array => v instanceof Float32Array);
  const count = (list: Uint8Array): number => list.reduce((n, v) => n + (v ? 1 : 0), 0);

  it.each([ClassId.Penitent, ClassId.Rimebinder])('survives chaos: finite numbers, right counters, nobody in a wall (class %i)', (classId) => {
    const w = chaos(5, classId, 1500);
    for (const pool of [w.enemies, w.projectiles, w.hazards, w.loot, w.breakables]) {
      for (const list of numbers(pool)) expect(list.every(Number.isFinite)).toBe(true);
    }
    for (const v of Object.values(w.hero)) if (typeof v === 'number') expect(Number.isFinite(v)).toBe(true);
    expect(w.projectiles.used).toBe(count(w.projectiles.active));
    expect(w.hazards.used).toBe(count(w.hazards.active));
    expect(w.loot.used).toBe(count(w.loot.active));
    expect(w.enemies.used).toBe(count(w.enemies.life));
    expect(w.enemies.alive).toBe(w.enemies.life.reduce((n, v) => n + (v === Life.Alive ? 1 : 0), 0));
    expect(isOpen(w.nav, w.hero.x, w.hero.z, w.hero.radius - 0.03)).toBe(true);
    for (let i = 0; i < w.enemies.cap; i++) {
      if (w.enemies.life[i] === Life.Alive) expect(isOpen(w.nav, w.enemies.x[i]!, w.enemies.z[i]!, 0.2)).toBe(true);
    }
    expect(w.run.kills).toBeGreaterThan(10);
    expect(w.hero.resource).toBeGreaterThanOrEqual(0);
    expect(w.events.dropped).toBe(0);
  });

  it('gives the same world for the same seed and input, and another one for another seed', () => {
    const print = (w: World): string =>
      JSON.stringify([w.run, w.hero.x, w.hero.z, w.hero.hp, [...w.enemies.x], [...w.enemies.hp], [...w.loot.x], [...w.lootItems.values()].map((it) => it.name)]);
    const a = print(chaos(11, ClassId.Penitent, 700));
    expect(print(chaos(11, ClassId.Penitent, 700))).toBe(a);
    expect(print(chaos(12, ClassId.Penitent, 700))).not.toBe(a);
  });

  it('strikes with an empty pool and with every slot taken', () => {
    const w = arena();
    expect(strikeCircle(w, 0, 0, 5, setBlow(Slot.Core, 1, 0, 0, 0))).toBe(0);
    for (let k = 0; k < w.enemies.cap; k++) dummy(w, -10 + (k % 16) * 1.2, 2 + Math.floor(k / 16) * 1.2);
    expect(w.enemies.alive).toBe(w.enemies.cap);
    expect(strikeCircle(w, 0, 0, 60, setBlow(Slot.Core, 1, 0, 0, 0))).toBe(w.enemies.cap);
  });
});
