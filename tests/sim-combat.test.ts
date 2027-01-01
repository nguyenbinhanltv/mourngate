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
import { Source } from '@/game/sim/ledger';
import { respawnHero } from '@/game/sim/hero';
import { dropGlobe, dropGold, dropItem, dropLoot, dropPotion, layDown, pickup } from '@/game/sim/loot';
import { findPath, isOpen, removeWall } from '@/game/sim/nav';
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

  // docs/reference-manifest.json, death-fall: a body comes to rest 0.2 to 0.45 s after the blow.
  it.each([0, 1])('a body that stays on the ground slides a little and lies still soon, swing %i', (swing) => {
    const w = arena();
    const i = dummy(w, 0, 1.8);
    for (let k = 0; k < swing; k++) run(w, press(Slot.Basic, { stand: true }), 34);
    w.enemies.hp[i] = 1;
    const from = w.enemies.z[i]!;
    let still = 0;
    let died = 0;
    run(w, press(Slot.Basic, { stand: true }), seconds(1.5), (step) => {
      const e = w.enemies;
      if (e.life[i] !== Life.Dying) return;
      died ||= step;
      if (Math.hypot(e.x[i]! - e.px[i]!, e.z[i]! - e.pz[i]!) / FIXED_DT >= 0.1) still = step + 1 - died;
    });
    expect(still).toBeGreaterThanOrEqual(seconds(0.2));
    expect(still).toBeLessThanOrEqual(seconds(0.45));
    expect(w.enemies.z[i]! - from).toBeGreaterThan(0.1);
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

  it('a bonus to a damage type counts for everything of that type, not for direct hits alone', () => {
    const lossOver = (type: number, mods: Partial<Record<number, number>>, slot: number, bonus: number): number => {
      const w = arena({ mods, stats: { critChance: slot === Slot.Core ? 1 : 0, critDamage: 0 } });
      w.stats.typeDamage[type] = bonus;
      const i = dummy(w, 0, 1.6);
      const log = run(w, press(slot, { stand: true }), seconds(6));
      return only(log, Ev.EnemyHit, i).filter((e) => e.b === type).reduce((sum, e) => sum + e.v, 0);
    };
    const bleed = lossOver(DamageType.Bleed, { [Slot.Basic]: SkillMod.bleedEdge }, Slot.Basic, 0);
    expect(bleed).toBeCloseTo(20 * MODS.bleedEdge.coef, 1);
    expect(lossOver(DamageType.Bleed, { [Slot.Basic]: SkillMod.bleedEdge }, Slot.Basic, 1)).toBeCloseTo(2 * bleed, 1);
    // The cut, its burn and the spark of a critical hit.
    const fire = lossOver(DamageType.Fire, { [Slot.Core]: SkillMod.critDetonate }, Slot.Core, 0);
    expect(fire).toBeCloseTo(20 * (1.9 + 3 * 0.18 + MODS.critDetonate.coef), 1);
    expect(lossOver(DamageType.Fire, { [Slot.Core]: SkillMod.critDetonate }, Slot.Core, 1)).toBeCloseTo(2 * fire, 1);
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

  it('Shatter happens in play: the burst of a Hollow Star breaks whom the shards have frozen', () => {
    const w = arena({ classId: ClassId.Rimebinder });
    const i = dummy(w, 0, 5);
    const shards = input({ held: bit(Slot.Basic), pressed: bit(Slot.Basic), stand: true, hoverEnemy: i });
    for (let k = 0; k < seconds(6) && w.enemies.freeze[i]! <= 0; k++) expect(only(run(w, shards, 1), Ev.Reaction)).toHaveLength(0);
    expect(w.enemies.freeze[i]).toBeGreaterThan(1.5);
    const log = run(w, input({ held: bit(Slot.Core), stand: true, hoverEnemy: i }), seconds(1.8));
    expect(only(log, Ev.Reaction, i).map((e) => e.b)).toContain(Reaction.Shatter);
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

  it('Hemorrhage happens in play: with Bleeding Edge the third cut always tears open what the first two cut', () => {
    const w = arena({ mods: { [Slot.Basic]: SkillMod.bleedEdge } });
    const [i, shy] = [dummy(w, 0, 1.6), dummy(w, 1.5, 0)];
    const log = run(w, input({ held: bit(Slot.Basic), pressed: bit(Slot.Basic), stand: true }), seconds(6));
    const thirds = only(log, Ev.SkillImpact, Slot.Basic).filter((e) => e.b === 2).length;
    expect(thirds).toBeGreaterThanOrEqual(3);
    const torn = only(log, Ev.Reaction).filter((e) => e.b === Reaction.Hemorrhage);
    expect(torn.filter((e) => e.a === i)).toHaveLength(thirds);
    // Beside the hero only the wide third cut lands, so the first time there is no wound to tear.
    expect(torn.filter((e) => e.a === shy)).toHaveLength(thirds - 1);
    expect(only(log, Ev.EnemyHit, i).filter((e) => e.flags & HitFlag.Overpower)).toHaveLength(thirds);
  });

  it('leaves Overpower to luck without Bleeding Edge, and against those who do not bleed', () => {
    const plain = arena();
    dummy(plain, 0, 1.6);
    applyStatus(plain, 0, Status.Bleed, 9, 1);
    const w = arena({ mods: { [Slot.Basic]: SkillMod.bleedEdge } });
    for (const [world, target] of [[plain, 0], [w, dummy(w, 1.5, 0)]] as const) {
      const log = run(world, input({ held: bit(Slot.Basic), pressed: bit(Slot.Basic), stand: true }), seconds(1.4));
      expect(only(log, Ev.EnemyHit, target).filter((e) => e.flags & HitFlag.Overpower)).toHaveLength(0);
    }
  });

  it.each([
    // The Penitent's vow leaves the cold behind that his next Cinder Cleave needs; the Rimebinder's brings the fire to the cold of the shards.
    [ClassId.Penitent, Slot.Swap, Slot.Core], [ClassId.Rimebinder, Slot.Basic, Slot.Swap],
  ])('Thermal happens in play with the first skills of class %i: %i, then %i', (classId, first, second) => {
    const w = arena({ classId });
    const i = dummy(w, 0, 2);
    const press = (slot: number, s: number) => only(run(w, input({ pressed: bit(slot), stand: true, hoverEnemy: i }), seconds(s)), Ev.Reaction, i).map((e) => e.b);
    expect(press(first, 0.7)).toEqual([]);
    expect(w.enemies.chill[i]).toBeGreaterThan(0);
    expect(press(second, 0.7)).toEqual([Reaction.Thermal]);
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

  it('reports hitstop and shakes once per swing, however many it hits', () => {
    const w = arena();
    for (let k = 0; k < 10; k++) dummy(w, -1.5 + k * 0.33, 1.6);
    const log = run(w, press(Slot.Core), 30);
    expect(only(log, Ev.EnemyHit).length).toBeGreaterThanOrEqual(10);
    expect(only(log, Ev.Hitstop)).toHaveLength(1);
    expect(only(log, Ev.Shake)).toHaveLength(1);
  });

  it('hitstop holds the struck enemy and its warning for as long as the blow says, and nobody else', () => {
    const w = arena({ ai: true });
    const i = dummy(w, 0, 6, { tier: Tier.Elite });
    const j = dummy(w, 4, 6);
    for (const k of [i, j]) {
      w.enemies.state[k] = EnemyState.Windup;
      w.enemies.stateDur[k] = 9;
    }
    const s = hazardSpec(HazardKind.SlamRed, HazardShape.Circle, 1, 0, 6, 1);
    s.windup = 9;
    s.owner = i;
    const area = spawnHazard(w, s);
    const shot = spawnProjectile(w, projectileSpec(ProjectileKind.WaxOrb, 1, 8, 8, 1, 0, 5, 0.2, 1));
    strike(w, i, 1, DamageType.Physical, 2);
    const clocks = (): number[] => [w.enemies.stateT[i]!, w.hazards.t[area]!, w.enemies.stateT[j]!, w.projectiles.x[shot]!, w.hero.x];
    const before = clocks();
    const steps = Math.round(COMBAT.hitstop.heavy / FIXED_DT);
    for (let k = 1; k <= steps; k++) {
      const was = clocks();
      run(w, input({ moveX: 1 }), 1);
      const now = clocks();
      expect(now.slice(0, 2), `step ${k}`).toEqual(before.slice(0, 2));
      for (let n = 2; n < 5; n++) expect(now[n], `clock ${n} in step ${k}`).toBeGreaterThan(was[n]!);
    }
    run(w, input(), 1);
    expect(w.enemies.stateT[i]).toBeCloseTo(before[0]! + FIXED_DT, 5);
    expect(w.hazards.t[area]).toBeCloseTo(FIXED_DT, 5);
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
    while (spawnBurst(w, 0, 0, 1, 1, 0, 1, 0, Source.None) >= 0) n++;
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
    expect(dropItem(w, 8, 8, generateItem(new Rng(1), 1, Rarity.Magic, undefined, 0))).toBeGreaterThanOrEqual(0);
    expect(w.loot.used).toBe(w.loot.cap);
    expect(w.run.gold).toBe(1);
  });

  const kinds = (w: World, kind: number): number => w.loot.kind.reduce((n, k, i) => n + (w.loot.active[i] && k === kind ? 1 : 0), 0);
  const thing = (rarity: number, seed = 1) => generateItem(new Rng(seed), 1, rarity as 0, undefined, 0);
  /** Fills the ground far away from a hero who needs nothing. */
  const litter = (w: World, drop: (k: number) => void): void => {
    for (let k = 0; w.loot.used < w.loot.cap; k++) drop(k);
    run(w, input(), 60);
    expect(w.loot.used).toBe(w.loot.cap);
  };

  it('a ground full of leftovers still takes everything new, and gives up the least first', () => {
    const w = arena();
    w.lootFilter = Rarity.Rare;
    litter(w, (k) => {
      if (k % 4 === 0) dropGlobe(w, 12, 12);
      else if (k % 4 === 1) dropPotion(w, 12, 12);
      else if (k % 4 === 2) dropItem(w, 12, 12, thing(Rarity.Common, k));
      else dropGold(w, 12, 12, 1);
    });
    const [globes, potions, gold] = [kinds(w, LootKind.HealthGlobe), kinds(w, LootKind.Potion), kinds(w, LootKind.Gold)];
    for (let k = 0; k < 5; k++) expect(dropItem(w, 0, 6, thing(Rarity.Legendary, k))).toBeGreaterThanOrEqual(0);
    expect(kinds(w, LootKind.HealthGlobe)).toBe(globes - 5);
    dropPotion(w, 0, 6);
    dropGold(w, 0, 6, 1);
    expect([kinds(w, LootKind.HealthGlobe), kinds(w, LootKind.Potion), kinds(w, LootKind.Gold)]).toEqual([globes - 7, potions + 1, gold + 1]);
    expect(w.lootItems.size).toBe(kinds(w, LootKind.Item));
    expect([...w.lootItems.values()].filter((it) => it.rarity === Rarity.Legendary)).toHaveLength(5);
  });

  it('never gives up a rare find for anything but a better one', () => {
    const w = arena();
    litter(w, (k) => void dropItem(w, 12, 12, thing(Rarity.Rare, k)));
    dropGlobe(w, 0, 6);
    expect(kinds(w, LootKind.HealthGlobe)).toBe(0);
    expect(dropItem(w, 0, 6, thing(Rarity.Rare))).toBe(-1);
    expect(dropItem(w, 0, 6, thing(Rarity.Legendary))).toBeGreaterThanOrEqual(0);
    expect(w.lootItems.size).toBe(w.loot.cap);
  });

  it('old globes, flasks and hidden items vanish, gold and items in sight stay', () => {
    const w = arena();
    dropGlobe(w, 12, 12);
    dropPotion(w, 12, 12);
    dropGold(w, 12, 12, 1);
    dropItem(w, 12, 12, thing(Rarity.Common));
    w.lootFilter = Rarity.Rare;
    dropItem(w, 12, 12, thing(Rarity.Magic));
    run(w, input(), seconds(LOOT.fadeAfter - 1));
    expect(w.loot.used).toBe(5);
    run(w, input(), seconds(2));
    expect([w.loot.used, kinds(w, LootKind.Gold), w.lootItems.size]).toEqual([2, 1, 1]);
  });

  it('never picks up more than the bag has room for, even within one frame', () => {
    const w = arena();
    const a = dropItem(w, 0, 0, thing(Rarity.Rare));
    const b = dropItem(w, 0, 0, thing(Rarity.Legendary));
    w.loot.x.fill(0);
    w.loot.z.fill(0);
    w.bagRoom = 1;
    const picks = only(run(w, input(), 120), Ev.LootPickup);
    expect(picks).toHaveLength(1);
    expect(w.loot.active[a]! + w.loot.active[b]!).toBe(1);
  });

  it('an item that was put down stays down until the hero has left it, unless he reaches for it', () => {
    const w = arena();
    const i = layDown(w, thing(Rarity.Rare));
    w.loot.x[i] = 0;
    w.loot.z[i] = 0.3;
    expect(only(run(w, input(), 120), Ev.LootPickup)).toHaveLength(0);
    run(w, input({ moveX: 1 }), 20);
    expect(only(run(w, input({ moveX: -1 }), 40), Ev.LootPickup)).toHaveLength(1);
    const j = layDown(w, thing(Rarity.Rare));
    w.loot.x[j] = w.hero.x;
    w.loot.z[j] = w.hero.z;
    run(w, input(), 60);
    expect(only(run(w, input({ interact: true }), 1), Ev.LootPickup)).toHaveLength(1);
  });

  it('the interact key takes items first and leaves what would be wasted', () => {
    const w = arena();
    dropPotion(w, 0, 0);
    dropGlobe(w, 0, 0);
    const i = dropItem(w, 0, 0, thing(Rarity.Rare));
    w.loot.x.fill(0.2);
    w.loot.z.fill(0);
    w.loot.x[i] = HERO.pickupRadius * 0.9;
    run(w, input(), seconds(LOOT.arc) + 1);
    const reach = (): number[] => only(run(w, input({ interact: true }), 2), Ev.LootPickup).map((e) => e.w);
    expect(reach()).toEqual([LootKind.Item]);
    expect(reach()).toEqual([]);
    expect([kinds(w, LootKind.Potion), kinds(w, LootKind.HealthGlobe)]).toEqual([1, 1]);
  });

  it('lands where the hero can walk over it, also between a wall and a coffin', () => {
    // Behind each block is a gap too narrow for the hero and wide enough for a sword.
    const w = arena({ walls: [[-8, 4, 8, 5], [-8, 2, -5, 3.4], [-4, 2, -1, 3.4], [0, 2, 3, 3.4], [4, 2, 7, 3.4]] });
    const path = new Float32Array(64);
    w.hero.x = w.hero.px = 0;
    w.hero.z = w.hero.pz = -4;
    for (let k = 0; k < 300; k++) {
      const i = dropItem(w, -7 + (k % 15), 1 + (k % 3) * 0.4, thing(Rarity.Rare));
      const [x, z] = [w.loot.x[i]!, w.loot.z[i]!];
      const n = findPath(w.nav, w.hero.x, w.hero.z, x, z, path, w.hero.radius);
      expect(n, `a way to ${x}, ${z}`).toBeGreaterThan(0);
      expect(Math.hypot(path[n * 2 - 2]! - x, path[n * 2 - 1]! - z), `${x}, ${z}`).toBeLessThan(HERO.walkPickup);
      w.loot.active[i] = 0;
      w.loot.used--;
    }
  });

  it('throws drops 2 to 3.4 m from the corpse in the open, and closer where there is no room', () => {
    const w = arena({ walls: [[-19, 10, 10, 19], [12, 10, 19, 19]] });
    const lands = (x: number, z: number): number => {
      const i = dropItem(w, x, z, thing(Rarity.Common));
      const d = Math.hypot(w.loot.x[i]! - x, w.loot.z[i]! - z);
      expect(isOpen(w.nav, w.loot.x[i]!, w.loot.z[i]!, LOOT.clearance)).toBe(true);
      w.loot.active[i] = 0;
      w.loot.used--;
      return d;
    };
    const open = Array.from({ length: 200 }, () => lands(-6, -6));
    expect(Math.min(...open)).toBeGreaterThanOrEqual(LOOT.ringFrom - 1e-3);
    expect(Math.max(...open)).toBeLessThanOrEqual(LOOT.ringUntil + 1e-3);
    expect(open.reduce((a, b) => a + b) / open.length).toBeCloseTo((LOOT.ringFrom + LOOT.ringUntil) / 2, 0);
    // The dead end of a corridor two metres wide.
    for (let k = 0; k < 50; k++) expect(lands(11, 18.4)).toBeLessThanOrEqual(LOOT.ringTo);
  });

  it('never lands an item at the feet of the hero, who would have it in the bag before he sees it', () => {
    const w = arena();
    for (let k = 0; k < 40; k++) dropItem(w, 1.9, 1.9, thing(Rarity.Legendary, k), k % 4);
    expect(only(run(w, input(), seconds(3)), Ev.LootPickup)).toHaveLength(0);
    expect(w.lootItems.size).toBe(40);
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
    dropGlobe(w, 1.5, 0);
    w.loot.x[0] = 1.5;
    w.loot.z[0] = 0;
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
    // A warder may raise his wall on top of somebody in the last step: only what stays counts here.
    for (let k = 0; k < w.director.walls.length; k++) if (w.director.walls[k]! >= 0) removeWall(w.nav, k);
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
