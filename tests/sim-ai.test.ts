import { describe, expect, it, vi } from 'vitest';
import { CellType, type LevelDef, type SpawnGroup } from '@/contracts/level';
import { CELL, FIXED_DT } from '@/game/core/constants';
import { Ev } from '@/game/core/events';
import {
  Affix, Anim, DamageType, EnemyState, EnemyType, HazardKind, HazardShape, HeroState, Life, LootKind, ProjectileKind, Slot, Status, Tier,
} from '@/game/core/ids';
import { angleDelta } from '@/game/core/math';
import { Rng } from '@/game/core/rng';
import { AFFIX_BITS, rollAffixes } from '@/game/sim/affixes';
import { BossMode } from '@/game/sim/boss';
import { applyStatus, damageEnemy, setBlow, strikeEnemy } from '@/game/sim/combat';
import { createWorld } from '@/game/sim/create';
import { ChestState, createDirector, Encounter, GroupState, Notice, Objective } from '@/game/sim/director';
import { LOCO, bodyScale, spawnEnemy } from '@/game/sim/enemies';
import { pointInHazard } from '@/game/sim/hazards';
import { placeHero, respawnHero } from '@/game/sim/hero';
import { findPath, gateOpen, isOpen, lineOfSight, walkLine } from '@/game/sim/nav';
import { AFFIX, AI, BOSS, BOSS_AI, BOSS_RUSH, COMBAT, DIRECTOR, DUNGEON, ENEMIES, HAZARD, HERO, TIER_SCALE, WAVES } from '@/game/sim/tuning';
import { createInput, type HeroInput, type World } from '@/game/sim/world';
import { buildArena } from '@/game/systems/levels/arena';
import { buildMourngate } from '@/game/systems/levels/mourngate';
import { createStats } from '@/game/systems/stats';
import { DungeonAffix } from '@/game/systems/tiers';
import { Toast } from '@/game/ui/toasts';
import { arena, dummy, input, only, run, seconds, type Logged } from './sim-arena';

// Whole fights are simulated here: about a second each, but several times that on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const { Husk, Votary, Hauler, Oathbound, Boss } = EnemyType;
const heroDistance = (w: World, i: number): number => Math.hypot(w.enemies.x[i]! - w.hero.x, w.enemies.z[i]! - w.hero.z);
const living = (w: World): number[] => [...w.enemies.life.keys()].filter((i) => w.enemies.life[i] === Life.Alive);
const slay = (w: World, i: number): void => void damageEnemy(w, i, 1e7, DamageType.Physical, 0, 0, 0, 0);
const activeHazards = (w: World, kind?: number): number[] =>
  [...w.hazards.active.keys()].filter((i) => w.hazards.active[i] === 1 && (kind === undefined || w.hazards.kind[i] === kind));
/** An arena whose hero cannot die. */
const sturdy = (o: Parameters<typeof arena>[0] = {}): World => {
  const w = arena({ ai: true, ...o });
  w.debug.god = true;
  return w;
};
/** Most events of a list inside any window of `span` seconds. */
const crowdedest = (log: Logged[], span: number): number =>
  Math.max(0, ...log.map((a) => log.filter((b) => b.step >= a.step && (b.step - a.step) * FIXED_DT < span - 1e-6).length));

// ------------------------------------------------------------------------------------------------------------- units

describe('spawning and dying', () => {
  it('climbs out for 0.9 s and only then moves and fights', () => {
    const w = sturdy();
    const i = spawnEnemy(w, Husk, 0, 1.5, Tier.Normal, 0, -1, true);
    const { x, z } = { x: w.enemies.x[i]!, z: w.enemies.z[i]! };
    expect(w.enemies.y[i]).toBeLessThan(-1);
    const log = run(w, input({ stand: true }), seconds(AI.spawnSeconds) - 1);
    expect(w.enemies.state[i]).toBe(EnemyState.Spawn);
    expect([w.enemies.x[i], w.enemies.z[i]]).toEqual([x, z]);
    expect(only(log, Ev.EnemyAttack)).toHaveLength(0);
    run(w, input(), 2);
    expect(w.enemies.state[i]).not.toBe(EnemyState.Spawn);
    expect(w.enemies.y[i]).toBe(0);
  });

  it('a corpse flies, lies, and gives its row back', () => {
    const w = sturdy();
    const i = dummy(w, 0, 3);
    damageEnemy(w, i, 1e7, DamageType.Physical, 0, 0, 1, 12);
    let highest = 0;
    run(w, input(), seconds(1), () => (highest = Math.max(highest, w.enemies.y[i]!)));
    expect(highest).toBeGreaterThan(0.2);
    expect(w.enemies.y[i]).toBe(0);
    expect(w.enemies.z[i]).toBeGreaterThan(4);
    expect(w.enemies.animT[i]).toBe(1);
    run(w, input(), seconds(COMBAT.corpseTime + COMBAT.dissolveTime - 1) + 2);
    expect(w.enemies.life[i]).toBe(Life.Free);
    expect([w.enemies.used, w.enemies.alive]).toEqual([0, 0]);
  });

  it('a full pool refuses the living, but takes back the oldest corpse', () => {
    const w = arena();
    const e = w.enemies;
    for (let k = 0; k < e.cap; k++) expect(spawnEnemy(w, Husk, (k % 12) - 6, Math.floor(k / 12) + 3, 0, 0, -1, false)).toBeGreaterThanOrEqual(0);
    expect(spawnEnemy(w, Husk, 0, 0, 0, 0, -1, false)).toBe(-1);
    slay(w, 7);
    run(w, input(), 5);
    slay(w, 3);
    // Both are too fresh to vanish in front of the player.
    expect(spawnEnemy(w, Husk, 0, 0, 0, 0, -1, false)).toBe(-1);
    run(w, input(), seconds(AI.corpseMin));
    expect(spawnEnemy(w, Votary, 0, 0, 0, 0, -1, false)).toBe(7);
    expect([e.type[7], e.deathT[7], e.used, e.alive]).toEqual([Votary, 0, e.cap, e.cap - 1]);
  });

  it('scales life by tier, difficulty and director', () => {
    const w = arena();
    w.tier.hp = 2;
    w.director.enemyHp = 1.5;
    const i = spawnEnemy(w, Husk, 0, 4, Tier.Elite, 0, -1, false);
    expect(w.enemies.maxHp[i]).toBeCloseTo(ENEMIES[Husk]!.hp * TIER_SCALE[Tier.Elite]!.hp * 3, 3);
  });
});

describe('packs', () => {
  it('surrounds the hero instead of queueing', () => {
    const w = sturdy();
    for (let k = 0; k < 8; k++) dummy(w, (k % 2) * 0.8, 7 + Math.floor(k / 2) * 0.8);
    run(w, input({ stand: true }), seconds(5));
    const angles = living(w).map((i) => Math.atan2(w.enemies.x[i]! - w.hero.x, w.enemies.z[i]! - w.hero.z)).sort((a, b) => a - b);
    const gaps = angles.map((a, k) => (k + 1 < angles.length ? angles[k + 1]! : angles[0]! + Math.PI * 2) - a);
    expect(Math.max(...gaps)).toBeLessThan(Math.PI / 2);
    for (const i of living(w)) expect(heroDistance(w, i)).toBeLessThan(2);
  });

  it('lets at most four melee swarmers land in the same half second, and still keeps up the pressure', () => {
    const w = sturdy();
    for (let k = 0; k < 16; k++) dummy(w, (k % 4) * 0.8 - 1, 4 + Math.floor(k / 4) * 0.8);
    const blows = only(run(w, input({ stand: true }), seconds(12)), Ev.EnemyImpact);
    expect(blows.length).toBeGreaterThan(24);
    expect(crowdedest(blows, AI.strikeWindow)).toBeLessThanOrEqual(AI.strikes);
  });

  it('bodies keep apart', () => {
    const w = sturdy();
    for (let k = 0; k < 12; k++) dummy(w, 6 + (k % 3) * 0.05, 6);
    run(w, input({ stand: true }), seconds(3));
    const all = living(w);
    for (const i of all) for (const j of all) {
      if (i < j) expect(Math.hypot(w.enemies.x[i]! - w.enemies.x[j]!, w.enemies.z[i]! - w.enemies.z[j]!)).toBeGreaterThan(0.45);
    }
  });

  it('runs in step with the ground it covers', () => {
    const w = sturdy();
    const i = dummy(w, 0, 15);
    run(w, input({ stand: true }), seconds(1));
    expect(w.enemies.anim[i]).toBe(Anim.Run);
    const [z, t] = [w.enemies.z[i]!, w.enemies.animT[i]!];
    run(w, input({ stand: true }), 40);
    expect(w.enemies.animT[i]! - t).toBeCloseTo((z - w.enemies.z[i]!) / LOCO[Husk]!.run, 2);
    expect(z - w.enemies.z[i]!).toBeGreaterThan(2);
  });
});

describe('ranged units', () => {
  it('hold fire while they are off screen or see nothing', () => {
    const w = sturdy({ walls: [[-3, 4, 3, 4.5]] });
    dummy(w, 0, 14, { type: Votary });
    dummy(w, 1, 7, { type: Oathbound });
    let shots = 0;
    run(w, input({ stand: true }), seconds(9), () => {
      for (let k = 0; k < w.enemies.cap; k++) {
        // The first step of a wind-up is the moment of the decision.
        if (w.enemies.state[k] !== EnemyState.Windup || w.enemies.stateT[k] !== 0) continue;
        shots++;
        expect(heroDistance(w, k)).toBeLessThanOrEqual(AI.castRange + 0.1);
        expect(lineOfSight(w.nav, w.enemies.x[k]!, w.enemies.z[k]!, w.hero.x, w.hero.z)).toBe(true);
      }
    });
    expect(shots).toBeGreaterThan(4);
  });

  it('back off when the hero comes close', () => {
    const w = sturdy();
    const i = dummy(w, 0, 2.5, { type: Votary });
    run(w, input({ stand: true }), seconds(3));
    expect(heroDistance(w, i)).toBeGreaterThan(4.5);
  });

  it('do not let go all at once', () => {
    const w = sturdy();
    for (let k = 0; k < 9; k++) dummy(w, k * 1.2 - 5, 7, { type: Votary });
    const log = run(w, input({ stand: true }), seconds(6));
    const casts = only(log, Ev.EnemyImpact);
    expect(casts.length).toBeGreaterThan(8);
    expect(crowdedest(casts, AI.strikeWindow)).toBeLessThanOrEqual(AI.casts);
  });

  it('fire at the hero', () => {
    const w = arena({ ai: true });
    dummy(w, 0, 6, { type: Oathbound });
    const log = run(w, input({ stand: true }), seconds(4));
    const [shot] = only(log, Ev.ProjectileSpawn);
    expect(shot?.a).toBe(ProjectileKind.BoneSpear);
    expect(shot!.dz).toBeLessThan(-0.95);
    expect(only(log, Ev.HeroHit).length).toBeGreaterThan(0);
  });
});

/** Runs until enemy i winds up attack `id`, with everything else about it on cooldown. */
function until(w: World, i: number, id: string, limit = 6): void {
  const { attacks } = ENEMIES[w.enemies.type[i]!]!;
  const k = attacks.findIndex((a) => a.id === id);
  attacks.forEach((_, n) => {
    if (n !== k) w.enemies.attackCds[i * 8 + n] = 1e6;
  });
  for (let s = 0; s < seconds(limit); s++) {
    run(w, input({ stand: true }), 1);
    if (w.enemies.state[i] === EnemyState.Windup) return;
  }
  throw new Error(`no ${id} within ${limit} s`);
}

describe('attacks', () => {
  it('follow the hero for the first 60 % of the wind-up and then stay where they are', () => {
    const w = sturdy();
    const i = dummy(w, 0, 2.6, { type: Hauler });
    until(w, i, 'slam');
    const [h] = activeHazards(w, HazardKind.SlamRed) as [number];
    const e = w.enemies;
    const start = w.hazards.x[h]!;
    const { windup } = ENEMIES[Hauler]!.attacks[0]!;
    placeHero(w, 2.4, 1.4, 0);
    run(w, input({ stand: true }), seconds(windup * AI.trackShare) - 1);
    const [yaw, x, z] = [e.yaw[i]!, w.hazards.x[h]!, w.hazards.z[h]!];
    expect(Math.abs(x - start)).toBeGreaterThan(0.4);
    placeHero(w, -2.4, 1.4, 0);
    run(w, input({ stand: true }), 3);
    const locked = [e.yaw[i]!, w.hazards.x[h]!, w.hazards.z[h]!];
    const log = run(w, input({ stand: true }), seconds(windup * (1 - AI.trackShare)) - 3);
    expect([e.yaw[i]!, w.hazards.x[h]!, w.hazards.z[h]!]).toEqual(locked);
    expect(Math.hypot(locked[0]! - yaw, locked[1]! - x, locked[2]! - z)).toBeLessThan(0.6);
    expect(only(log, Ev.HeroHit)).toHaveLength(0);
  });

  it('the claw misses a hero with i-frames and hits one without', () => {
    for (const evading of [false, true]) {
      const w = arena({ ai: true });
      const i = dummy(w, 0, 1.2);
      until(w, i, 'claw');
      const log = run(w, input({ stand: true }), seconds(0.6), () => {
        if (evading) w.hero.iframes = 0.05;
      });
      expect(only(log, Ev.EnemyImpact)).toHaveLength(1);
      expect(only(log, Ev.HeroHit)).toHaveLength(evading ? 0 : 1);
    }
  });

  it('a flinch stops a claw, a freeze stops a slam and its warning', () => {
    const w = sturdy();
    const husk = dummy(w, 0, 1.2);
    until(w, husk, 'claw');
    strikeEnemy(w, husk, setBlow(Slot.Basic, 1, DamageType.Physical, 1, 0), 0, 1);
    expect(only(run(w, input({ stand: true }), seconds(0.5)), Ev.EnemyImpact)).toHaveLength(0);
    slay(w, husk);

    const hauler = dummy(w, 0, 2.6, { type: Hauler });
    until(w, hauler, 'slam');
    expect(activeHazards(w, HazardKind.SlamRed)).toHaveLength(1);
    applyStatus(w, hauler, Status.Frozen, 1, 0);
    expect(activeHazards(w, HazardKind.SlamRed)).toHaveLength(0);
    const pose = w.enemies.animT[hauler]!;
    expect(only(run(w, input({ stand: true }), seconds(0.95)), Ev.EnemyImpact)).toHaveLength(0);
    expect(w.enemies.animT[hauler]).toBe(pose);
    run(w, input({ stand: true }), seconds(0.2));
    expect(w.enemies.state[hauler]).not.toBe(EnemyState.Stun);
  });

  it('a leap hits where it lands, and only there', () => {
    const w = arena({ ai: true });
    const i = dummy(w, 0, 5);
    until(w, i, 'leap');
    run(w, input({ stand: true }), seconds(0.35));
    placeHero(w, 4, 0, 0);
    const log = run(w, input({ stand: true }), seconds(0.55));
    const [landing] = only(log, Ev.EnemyImpact);
    expect(Math.hypot(landing!.x, landing!.z)).toBeLessThan(1);
    expect(only(log, Ev.HeroHit)).toHaveLength(0);
    expect(w.enemies.y[i]).toBe(0);
  });

  it('a leap does not cross a wall', () => {
    const w = sturdy({ walls: [[-6, 2, 6, 2.5]] });
    const i = dummy(w, 0, 5);
    const e = w.enemies;
    e.state[i] = EnemyState.Active;
    e.attack[i] = 1;
    e.stateT[i] = 0;
    e.stateDur[i] = 0.34;
    e.ai3[i] = -4.6 / 0.34;
    run(w, input({ stand: true }), seconds(0.34));
    expect(e.z[i]).toBeGreaterThan(2.5);
    expect(isOpen(w.nav, e.x[i]!, e.z[i]!, 0.3)).toBe(true);
  });

  it('a charge runs the announced line, breaks on a wall and stuns its owner', () => {
    const w = sturdy({ walls: [[-6, -3, 6, -2.5]] });
    const i = dummy(w, 0, 6, { type: Hauler });
    until(w, i, 'charge');
    run(w, input({ stand: true }), seconds(0.6));
    const [line] = activeHazards(w, HazardKind.LineRed) as [number];
    const from = w.enemies.z[i]!;
    const announced = w.hazards.r[line]!;
    placeHero(w, 5, 0, 0);
    const log = run(w, input({ stand: true }), seconds(1));
    expect(w.enemies.state[i]).toBe(EnemyState.Stun);
    expect(w.enemies.stun[i]).toBeGreaterThan(0.6);
    expect(from - w.enemies.z[i]!).toBeCloseTo(announced - w.enemies.radius[i]!, 0);
    expect(w.enemies.z[i]).toBeGreaterThan(-2.5 + w.enemies.radius[i]! - 0.02);
    expect(only(log, Ev.HeroHit)).toHaveLength(0);
    expect(only(log, Ev.Shake).length).toBeGreaterThan(0);
  });

  it('a charge announces the whole width it runs over', () => {
    for (const type of [Hauler, Boss]) {
      const def = ENEMIES[type]!;
      const charge = def.attacks.find((a) => a.id === 'charge')!;
      for (const tier of type === Boss ? [Tier.Boss] : [Tier.Normal, Tier.Champion, Tier.Elite]) {
        const scale = bodyScale(type, tier);
        expect(charge.radius * scale + HAZARD.heroPad).toBeGreaterThanOrEqual(def.radius * scale + HERO.radius);
      }
    }
  });

  it('a big elite does not leap or charge from farther than it can land', () => {
    for (const [type, id, tier] of [[Hauler, 'charge', Tier.Elite], [Husk, 'leap', Tier.Champion]] as const) {
      const { range } = ENEMIES[type]!.attacks.find((a) => a.id === id)!;
      const w = sturdy();
      const i = dummy(w, 0, range * bodyScale(type, tier) - 0.05, { type, tier });
      until(w, i, id);
      expect(heroDistance(w, i), id).toBeLessThanOrEqual(range);
    }
  });

  it('a charge runs a hero over once', () => {
    const w = arena({ ai: true });
    const i = dummy(w, 0, 7, { type: Hauler });
    until(w, i, 'charge');
    const log = run(w, input({ stand: true }), seconds(1.7));
    expect(only(log, Ev.HeroHit, i)).toHaveLength(1);
  });
});

/** Time a player needs to see a warning and start to walk. */
const REACTION = 0.25;
type Escape = 'walk' | 'evade';
/** Hits taken by a hero who watches the attack that just began for a moment and then leaves in one direction, or stays (null). */
function hitsWhen(w: World, i: number, direction: number | null, by: Escape): number {
  const { windup, active } = ENEMIES[w.enemies.type[i]!]!.attacks[w.enemies.attack[i]!]!;
  const inp = input({ stand: true });
  const log = run(w, inp, seconds(REACTION));
  if (direction !== null) {
    inp.moveX = Math.sin(direction);
    inp.moveZ = Math.cos(direction);
    if (by === 'evade') inp.pressed = 1 << Slot.Evade;
  }
  log.push(...run(w, inp, seconds(windup - REACTION + active) + 6));
  return only(log, Ev.HeroHit).length;
}
/** `begin` sets the scene anew and starts the attack. Standing must hurt, and one of sixteen straight ways out must not. */
function expectWayOut(w: World, begin: () => number, by: Escape, what: string): void {
  // Blows are counted, not felt.
  w.debug.god = false;
  w.stats.maxHp = w.hero.hp = 1e9;
  expect(hitsWhen(w, begin(), null, by), `${what}: standing`).toBeGreaterThan(0);
  let least = Infinity;
  for (let k = 0; k < 16 && least > 0; k++) least = Math.min(least, hitsWhen(w, begin(), (k * Math.PI) / 8, by));
  expect(least, `${what}: ${by}`).toBe(0);
}
function clearField(w: World): void {
  w.hazards.active.fill(0);
  w.hazards.used = 0;
  Object.assign(w.hero, { kx: 0, kz: 0, vx: 0, vz: 0, iframes: 0, state: HeroState.Idle });
  w.hero.charges[Slot.Evade] = w.stats.evadeCharges;
}

it.each(['slam', 'sweep', 'charge'])('a hauler leaves a way out of his %s: on foot, or with one evade when he is an elite', (id) => {
  const def = ENEMIES[Hauler]!;
  const k = def.attacks.findIndex((a) => a.id === id);
  const { minRange, range } = def.attacks[k]!;
  for (const tier of [Tier.Normal, Tier.Elite]) {
    const w = arena({ ai: true });
    const i = dummy(w, 0, 0, { type: Hauler, tier });
    const e = w.enemies;
    const nearest = Math.max(minRange, e.radius[i]! + HERO.radius);
    for (const share of [0.02, 0.5, 0.95]) {
      const d = nearest + (range * (id === 'charge' ? 1 : e.scale[i]!) - nearest) * share;
      expectWayOut(w, () => {
        clearField(w);
        placeHero(w, 0, d, 0);
        for (const field of ['x', 'z', 'yaw', 'vx', 'vz', 'stun', 'attackCd'] as const) e[field][i] = 0;
        e.state[i] = EnemyState.Chase;
        e.attackCds.fill(1e6, i * 8, (i + 1) * 8);
        e.attackCds[i * 8 + k] = 0;
        until(w, i, id, 1);
        return i;
      }, tier === Tier.Normal ? 'walk' : 'evade', `tier ${tier}, ${d.toFixed(1)} m`);
    }
  }
});

const inWall = (l: LevelDef, x: number, z: number): boolean => l.cells[Math.floor((z - l.originZ) / CELL) * l.w + Math.floor((x - l.originX) / CELL)] !== CellType.Floor;

describe('a big fight', () => {
  const battle = (seed: number): { w: World; hash: number } => {
    const w = sturdy({ seed, walls: [[-9, 3, -4, 4], [4, -6, 5, 2], [-4, -9, 3, -8]] });
    const hand = new Rng(seed);
    for (let k = 0; k < 40; k++) {
      const tier = k % 10 === 0 ? Tier.Elite : k % 6 === 0 ? Tier.Champion : Tier.Normal;
      spawnEnemy(w, k % 4, hand.range(-15, 15), hand.range(-15, 15), tier, rollAffixes(w.rng, tier, 3), -1, k % 2 === 0);
    }
    const inp = input();
    let hash = 0;
    run(w, inp, seconds(16), (step) => {
      if (step % 30 === 0) {
        const a = hand.range(0, Math.PI * 2);
        inp.moveX = Math.sin(a);
        inp.moveZ = Math.cos(a);
        inp.pressed = 1 << hand.int(0, 5);
      }
      const e = w.enemies;
      for (let i = 0; i < e.cap; i++) {
        if (e.life[i] === Life.Free) continue;
        const sum = e.x[i]! + e.z[i]! + e.y[i]! + e.yaw[i]! + e.animT[i]! + e.kx[i]! + e.vx[i]!;
        if (!Number.isFinite(sum)) throw new Error(`step ${step}: enemy ${i} is not a number`);
        if (inWall(w.level, e.x[i]!, e.z[i]!)) throw new Error(`step ${step}: enemy ${i} of type ${e.type[i]} stands in a wall`);
        hash = Math.fround(hash * 0.97 + e.x[i]! + e.z[i]! * 3);
      }
    });
    return { w, hash };
  };

  it('stays finite, out of the walls and the same for the same seed', () => {
    const a = battle(11);
    expect(a.w.run.kills).toBeGreaterThan(3);
    expect(a.w.events.dropped).toBe(0);
    expect(battle(11).hash).toBe(a.hash);
    expect(battle(12).hash).not.toBe(a.hash);
  });
});

// ----------------------------------------------------------------------------------------------------------- affixes

describe('affixes', () => {
  it('are rolled by tier, each at most once', () => {
    const rng = new Rng(3);
    const count = (tier: number, difficulty: number): number => rollAffixes(rng, tier, difficulty).toString(2).replaceAll('0', '').length;
    for (let k = 0; k < 50; k++) {
      expect([count(Tier.Normal, 5), count(Tier.Champion, 5), count(Tier.Elite, 1), count(Tier.Elite, 2)]).toEqual([0, 1, 2, 3]);
    }
  });

  const numbers = (affix: number): Record<'windup' | 'every' | 'duration', number> => (AFFIX as unknown as Record<number, Record<'windup' | 'every' | 'duration', number>>)[affix]!;
  /** An enemy that has nothing but its affix to throw. */
  const bearer = (w: World, affix: number): number => {
    const i = dummy(w, 0, 7, { tier: Tier.Champion, affix });
    w.enemies.attackCds.fill(1e6, i * 8, (i + 1) * 8);
    w.enemies.state[i] = EnemyState.Chase;
    return i;
  };

  it.each([
    [Affix.Frozen, HazardKind.FrostBomb, 3],
    [Affix.Explosive, HazardKind.VolatileOrb, 2],
    [Affix.Stormcaller, HazardKind.LightningMark, 4],
    [Affix.Plagued, HazardKind.PoisonPool, 1],
    [Affix.Waller, HazardKind.WardWall, 1],
  ] as const)('affix %i warns before it hurts', (affix, kind, count) => {
    const w = arena({ ai: true });
    bearer(w, affix);
    const { windup, every } = numbers(affix);
    const inp = input({ stand: true });
    let cast = 0;
    for (let step = 1; step < seconds(every) && cast === 0; step++) {
      run(w, inp, 1);
      if (activeHazards(w, kind).length > 0) cast = step;
    }
    expect(cast).toBeGreaterThan(0);
    expect(activeHazards(w, kind)).toHaveLength(count);
    expect(only(run(w, inp, seconds(windup) - 3), Ev.HeroHit)).toHaveLength(0);
    const hits = only(run(w, inp, 12), Ev.HeroHit).length;
    if (kind !== HazardKind.WardWall) expect(hits).toBeGreaterThan(0);
  });

  it('Warding raises a wall that is solid while it stands and gone afterwards', () => {
    const w = sturdy();
    const i = bearer(w, Affix.Waller);
    w.enemies.affixCds[i * 8 + AFFIX_BITS.indexOf(Affix.Waller)] = 0;
    run(w, input({ stand: true }), seconds(numbers(Affix.Waller).windup) - 4);
    expect(walkLine(w.nav, 0, 0, 0, -5, 0.42)).toBe(true);
    run(w, input({ stand: true }), 8);
    expect(walkLine(w.nav, 0, 0, 0, -5, 0.42)).toBe(false);
    slay(w, i);
    run(w, input({ stand: true }), seconds(numbers(Affix.Waller).duration) + 4);
    expect(walkLine(w.nav, 0, 0, 0, -5, 0.42)).toBe(true);
  });

  it('Warding cuts off a hero who is running away', () => {
    const w = sturdy();
    const i = bearer(w, Affix.Waller);
    const flee = input({ moveZ: -1 });
    run(w, flee, 20);
    w.enemies.affixCds[i * 8 + AFFIX_BITS.indexOf(Affix.Waller)] = 0;
    run(w, flee, seconds(numbers(Affix.Waller).windup) + 2);
    const [wall] = activeHazards(w, HazardKind.WardWall) as [number];
    expect(w.hero.z - w.hazards.z[wall]!).toBeGreaterThan(1);
    run(w, flee, seconds(1));
    expect(w.hero.z).toBeGreaterThan(w.hazards.z[wall]!);
  });

  it('Shielded fades when it is not broken', () => {
    const w = sturdy();
    const i = bearer(w, Affix.Shielded);
    w.enemies.affixCds[i * 8 + AFFIX_BITS.indexOf(Affix.Shielded)] = 0;
    run(w, input({ stand: true }), 2);
    expect(w.enemies.shield[i]).toBeCloseTo(w.enemies.maxHp[i]! * 0.25, 0);
    run(w, input({ stand: true }), seconds(numbers(Affix.Shielded).duration) + 2);
    expect(w.enemies.shield[i]).toBe(0);
  });

  it('Explosive leaves a bomb: 2.2 s to walk away from the corpse', () => {
    const w = arena({ ai: true });
    slay(w, dummy(w, 0, 1, { tier: Tier.Champion, affix: Affix.Explosive }));
    expect(only(run(w, input({ stand: true }), seconds(2.2) - 3), Ev.HeroHit)).toHaveLength(0);
    expect(only(run(w, input({ stand: true }), 8), Ev.HeroHit)).toHaveLength(1);
  });

  it('Hasted closes in faster', () => {
    const covered = (affix: number): number => {
      const w = sturdy();
      const i = dummy(w, 0, 16, { affix });
      run(w, input({ stand: true }), seconds(2));
      return 16 - w.enemies.z[i]!;
    };
    expect(covered(Affix.Hasted) / covered(0)).toBeGreaterThan(1.2);
  });
});

describe('dungeon affixes', () => {
  const cursed = (affix: number, o: Parameters<typeof arena>[0] = {}): World => {
    const w = arena({ ai: true, ...o });
    w.tier.affixes = affix;
    return w;
  };

  it('Cold Floors and Hunting Storm strike at a hunted hero, and never in peace', () => {
    for (const [affix, kind] of [[DungeonAffix.coldFloors, HazardKind.FrostBomb], [DungeonAffix.huntingStorm, HazardKind.LightningMark]] as const) {
      const w = cursed(affix);
      const inp = input({ stand: true });
      expect(only(run(w, inp, seconds(8)), Ev.HazardSpawn)).toHaveLength(0);
      const i = dummy(w, 0, 12);
      w.enemies.attackCds.fill(1e6, i * 8, (i + 1) * 8);
      const log = run(w, inp, seconds(3));
      const [mark] = only(log, Ev.HazardSpawn);
      const [bang] = only(log, Ev.HazardFire);
      expect(mark!.b).toBe(kind);
      expect((bang!.step - mark!.step) * FIXED_DT).toBeGreaterThan(0.9);
      expect(only(log, Ev.HeroHit)[0]!.step).toBeGreaterThanOrEqual(bang!.step);
    }
  });

  it('Thin Veil: some come back once, weaker, and stay dead after that', () => {
    const w = cursed(DungeonAffix.thinVeil);
    w.debug.god = true;
    for (let k = 0; k < 60; k++) slay(w, spawnEnemy(w, Votary, (k % 10) * 1.5 - 7, Math.floor(k / 10) * 1.5 + 4, 0, 0, -1, false));
    run(w, input({ stand: true }), seconds(DUNGEON.thinVeil.delay) + 3);
    const risen = living(w);
    expect(risen.length).toBeGreaterThan(1);
    expect(risen.length).toBeLessThan(20);
    for (const i of risen) {
      expect([w.enemies.type[i], w.enemies.state[i]]).toEqual([Husk, EnemyState.Spawn]);
      expect(w.enemies.hp[i]).toBeCloseTo(ENEMIES[Husk]!.hp * DUNGEON.thinVeil.life);
      slay(w, i);
    }
    run(w, input({ stand: true }), seconds(DUNGEON.thinVeil.delay) + 3);
    expect(w.enemies.alive).toBe(0);
  });

  it('Volatile Dead leaves bombs behind some of the fallen, Long Shadow adds a missile', () => {
    const w = cursed(DungeonAffix.volatileDead);
    for (let k = 0; k < 40; k++) slay(w, dummy(w, (k % 8) * 2 - 7, 10 + Math.floor(k / 8)));
    run(w, input({ stand: true }), 2);
    const bombs = activeHazards(w, HazardKind.VolatileOrb).length;
    expect(bombs).toBeGreaterThan(3);
    expect(bombs).toBeLessThan(25);

    const s = cursed(DungeonAffix.longShadow);
    dummy(s, 0, 7, { type: Oathbound });
    const shots = only(run(s, input({ stand: true }), seconds(4)), Ev.ProjectileSpawn);
    expect(shots.filter((p) => p.step === shots[0]!.step)).toHaveLength(2);
  });
});

it('a decoy draws the pack', () => {
  const w = sturdy();
  for (let k = 0; k < 6; k++) dummy(w, 6 + k * 0.8, 6);
  Object.assign(w.hero, { decoyX: 9, decoyZ: -1, decoyT: 5 });
  run(w, input({ stand: true }), seconds(2.5));
  const e = w.enemies;
  expect(living(w).filter((i) => Math.hypot(e.x[i]! - 9, e.z[i]! + 1) < heroDistance(w, i)).length).toBeGreaterThanOrEqual(5);
});

// -------------------------------------------------------------------------------------------------------------- boss

const boss = (w: World): number => w.boss;
const hall = (seed = 1): World => {
  const w = createWorld(buildArena('boss', { boss: true }), createStats(), seed);
  w.director = createDirector(w.level, 'bossrush');
  return w;
};
/** Skips the intro and puts the boss right before `phase`. */
function fight(phase: number, seed = 1): World {
  const w = hall(seed);
  w.debug.god = true;
  while (w.boss < 0 || w.director.boss.mode !== BossMode.Fight) run(w, createInput(), 1);
  enterPhase(w, phase);
  return w;
}
function enterPhase(w: World, phase: number): void {
  const e = w.enemies;
  if (phase > 0) {
    e.phase[boss(w)] = phase - 1;
    holdLife(w, phase);
    while (e.phase[boss(w)] !== phase || w.director.boss.mode !== BossMode.Fight) run(w, createInput(), 1);
  }
}
/** Keeps the boss in a phase however long it takes. */
const holdLife = (w: World, phase: number): void => void (w.enemies.hp[boss(w)] = w.enemies.maxHp[boss(w)]! * (BOSS.phases[phase]! - 0.01));
const clearAdds = (w: World): void => living(w).forEach((i) => i !== boss(w) && slay(w, i));

const MARGIN = 0.4;
/** Seconds until (x, z) is hit by something already announced, Infinity when never. */
function hitIn(w: World, x: number, z: number): number {
  const h = w.hazards;
  let soon = Infinity;
  for (let i = 0; i < h.cap; i++) {
    if (!h.active[i] || h.team[i] !== 1) continue;
    const left = Math.max(0, h.windup[i]! - h.t[i]!);
    if (h.shape[i] !== HazardShape.Ring) {
      if (pointInHazard(w, i, x, z, MARGIN)) soon = Math.min(soon, left);
      continue;
    }
    // A wave hits everything ahead of it except behind its opening.
    const d = Math.hypot(x - h.x[i]!, z - h.z[i]!);
    if (d < h.r2[i]! - MARGIN) continue;
    const turn = Math.atan2(x - h.x[i]!, z - h.z[i]!) - h.yaw[i]!;
    const off = Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn)));
    if (off < h.gap[i]! && d * Math.sin(Math.min(h.gap[i]! - off, 1.5)) > MARGIN) continue;
    soon = Math.min(soon, left + Math.max(0, d - h.r[i]! - MARGIN) / Math.max(1, h.grow[i]!));
  }
  return soon;
}

/** True when something already announced goes off on the way just as the hero passes. */
function crossesBlow(w: World, ux: number, uz: number, r: number): boolean {
  for (let s = 0.6; s < r; s += 0.6) {
    if (Math.abs(hitIn(w, w.hero.x + ux * s, w.hero.z + uz * s) - s / HERO.moveSpeed) < 0.12) return true;
  }
  return false;
}

/** Plays like a careful beginner: walks out of warnings and away from bodies, evades late or when surrounded. Never strikes. */
function dodge(w: World, inp: HeroInput): void {
  // Thinks fifteen times a second and keeps walking in between.
  if (w.tick % 4 !== 0) {
    inp.pressed = 0;
    return;
  }
  const h = w.hero;
  const e = w.enemies;
  const all = living(w);
  const others = all.filter((i) => i !== boss(w));
  const pinned = others.filter((i) => heroDistance(w, i) < 1.7).length >= 3;
  const { x: homeX, z: homeZ } = w.level.boss!;
  let best = Infinity;
  for (let k = -1; k < 20; k++) {
    const ux = k < 0 ? 0 : Math.sin((k * Math.PI) / 10);
    const uz = k < 0 ? 0 : Math.cos((k * Math.PI) / 10);
    for (const r of k < 0 ? [0] : pinned ? [HERO.evadeDistance, 1.8, 0.8] : [0.8, 1.8, 3.2, 5.5]) {
      const x = h.x + ux * r;
      const z = h.z + uz * r;
      let cost = r * 0.15 + Math.max(0, Math.hypot(x - homeX, z - homeZ) - 9) ** 2 * 0.7;
      for (const i of all) {
        const safe = i === boss(w) ? 3.6 : e.type[i] === Husk ? 3.4 : 2;
        const ex = e.x[i]! - h.x;
        const ez = e.z[i]! - h.z;
        // Passing close on the way counts too.
        const t = pinned ? 0 : Math.min(r, Math.max(0, ex * ux + ez * uz));
        const d = Math.min(Math.hypot(ux * r - ex, uz * r - ez), Math.hypot(ux * t - ex, uz * t - ez) + 0.6);
        if (d < safe) cost += (safe - d) ** 2 * 1.6;
      }
      if (cost >= best) continue;
      const danger = hitIn(w, x, z);
      if (danger < Infinity) cost += 60 - Math.min(danger, 2) * 10 + (danger < r / HERO.moveSpeed ? 20 : 0);
      if (cost < best && crossesBlow(w, ux, uz, r)) cost += 40;
      if (cost >= best || (r > 0 && !walkLine(w.nav, h.x, h.z, x, z, h.radius - 0.02))) continue;
      best = cost;
      inp.moveX = ux;
      inp.moveZ = uz;
    }
  }
  inp.aimX = h.x + inp.moveX * 3;
  inp.aimZ = h.z + inp.moveZ * 3;
  let blow = hitIn(w, h.x, h.z);
  for (const i of others) {
    const atk = ENEMIES[e.type[i]!]!.attacks[e.attack[i]!]!;
    if (e.state[i] === EnemyState.Windup && atk.hazard < 0 && heroDistance(w, i) < atk.radius) blow = Math.min(blow, e.stateDur[i]! - e.stateT[i]!);
  }
  inp.pressed = blow < 0.12 || pinned ? 1 << Slot.Evade : 0;
}

describe('Osmund', () => {
  it('rises untouchable, then fights', () => {
    const w = hall();
    const log = run(w, createInput(), seconds(BOSS_RUSH.firstDelay + DIRECTOR.bossDelay) + 2);
    expect(only(log, Ev.EnemySpawn).filter((s) => s.b === Boss)).toHaveLength(1);
    expect(w.enemies.state[boss(w)]).toBe(EnemyState.Cutscene);
    // Not even the pipes on his back show before he rises.
    expect(BOSS_AI.riseDepth).toBeGreaterThan(ENEMIES[Boss]!.height);
    expect(damageEnemy(w, boss(w), 500, DamageType.Fire, 0, 0, 0, 0)).toBe(0);
    run(w, createInput(), seconds(BOSS.introSeconds));
    expect(w.director.boss.mode).toBe(BossMode.Fight);
    expect(w.enemies.y[boss(w)]).toBe(0);
    expect(damageEnemy(w, boss(w), 500, DamageType.Fire, 0, 0, 0, 0)).toBeGreaterThan(0);
  });

  it('changes phase at two thirds and one third: cannot be hurt, clears the ground, throws the hero back, calls help', () => {
    const w = fight(0);
    const b = boss(w);
    for (const phase of [1, 2]) {
      clearAdds(w);
      for (let s = 0; s < seconds(8) && activeHazards(w).length === 0; s++) run(w, input({ stand: true }), 1);
      placeHero(w, w.enemies.x[b]! + 2.5, w.enemies.z[b]!, 0);
      const before = heroDistance(w, b);
      holdLife(w, phase);
      const log = run(w, input({ stand: true }), 1);
      expect(only(log, Ev.BossPhase).map((p) => [p.a, p.b])).toEqual([[b, phase]]);
      expect(activeHazards(w)).toHaveLength(0);
      expect(damageEnemy(w, b, 500, DamageType.Fire, 0, 0, 0, 0)).toBe(0);
      run(w, input({ stand: true }), seconds(BOSS_AI.changeSeconds) + 1);
      expect(heroDistance(w, b)).toBeGreaterThan(before + 1);
      expect(living(w).length - 1).toBeGreaterThan(BOSS_AI.husks[phase]! - 2);
      expect(w.director.boss.mode).toBe(BossMode.Fight);
    }
  });

  it('never skips a phase, even when one blow takes both thresholds', () => {
    const w = fight(0);
    w.enemies.hp[boss(w)] = 1;
    expect(only(run(w, input({ stand: true }), seconds(7)), Ev.BossPhase).map((p) => p.b)).toEqual([1, 2]);
  });

  it('keeps his stagger bar through a change of phase, where blows add nothing to it', () => {
    const w = fight(0);
    const b = boss(w);
    w.enemies.stagger[b] = 0.6;
    holdLife(w, 1);
    run(w, input({ stand: true }), 1);
    expect(w.director.boss.mode).toBe(BossMode.Change);
    applyStatus(w, b, Status.Stun, 1, 0);
    run(w, input({ stand: true }), seconds(BOSS_AI.changeSeconds / 2));
    expect(w.enemies.stagger[b]).toBeCloseTo(0.6);
    expect(w.enemies.status[b]! & Status.Stun).toBe(0);
  });

  it('falls open for six seconds when the bar is full', () => {
    const w = fight(1);
    clearAdds(w);
    const b = boss(w);
    w.enemies.stagger[b] = 0.999;
    applyStatus(w, b, Status.Stun, 1, 0);
    const log = run(w, input({ stand: true }), 1);
    expect(w.enemies.state[b]).toBe(EnemyState.Stun);
    const quiet = run(w, input({ stand: true }), seconds(BOSS.staggerSeconds) - 4);
    expect(only([...log, ...quiet], Ev.EnemyAttack, b)).toHaveLength(0);
    expect(w.enemies.state[b]).toBe(EnemyState.Stun);
    expect(w.enemies.vulnerable[b]).toBeGreaterThan(0);
    run(w, input({ stand: true }), 10);
    expect(w.enemies.state[b]).not.toBe(EnemyState.Stun);
    expect(w.enemies.stagger[b]).toBeLessThan(1);
  });

  it('knocks himself out when a charge meets the wall', () => {
    const w = fight(1);
    clearAdds(w);
    const b = boss(w);
    const e = w.enemies;
    const k = ENEMIES[Boss]!.attacks.findIndex((a) => a.id === 'charge');
    e.x[b] = 0;
    e.z[b] = 0;
    e.yaw[b] = 0;
    placeHero(w, 0, 10, 0);
    w.director.boss.chain = 1;
    w.director.boss.step = 0;
    w.director.boss.rest = 0;
    e.state[b] = EnemyState.Chase;
    run(w, input({ stand: true }), 2);
    expect(e.attack[b]).toBe(k);
    const [line] = activeHazards(w, HazardKind.LineRed) as [number];
    placeHero(w, 7, 0, 0);
    // The line has turned after him for a moment and is final now.
    run(w, input({ stand: true }), seconds(0.9));
    expect(w.hazards.active[line]).toBe(1);
    run(w, input({ stand: true }), seconds(1.4));
    expect(e.state[b]).toBe(EnemyState.Stun);
    expect(e.stun[b]).toBeGreaterThan(1);
  });

  it('goes berserk when the last phase drags on', () => {
    const w = fight(2);
    const log = run(w, input({ stand: true }), seconds(BOSS_AI.enrageAfter + 9), () => {
      clearAdds(w);
      holdLife(w, 2);
    });
    expect(only(log, Ev.BossPhase).map((p) => [p.b, p.v])).toEqual([[2, 1]]);
    expect(w.director.boss.enraged).toBe(1);
  });

  it('warns of every blow at least 0.85 s ahead, stays in his arena and leaves lanes between the cinders', () => {
    const cinders = ENEMIES[Boss]!.attacks.find((a) => a.id === 'cinderrain')!;
    for (const phase of [0, 1, 2]) {
      const w = fight(phase, 4 + phase);
      const h = w.hazards;
      const b = boss(w);
      const home = w.level.boss!;
      /** Last look of every warning and since when it has looked like that. */
      const look = new Float64Array(h.cap);
      const since = new Float64Array(h.cap);
      const seen = new Set<number>();
      let slam: Logged | undefined;
      let cracks = 0;
      const inp = createInput();
      for (let s = 0; s < seconds(40); s++) {
        clearAdds(w);
        holdLife(w, phase);
        dodge(w, inp);
        const log = run(w, inp, 1);
        // Burning cracks come without a warning of their own, but only inside the slam that has just landed.
        slam = only(log, Ev.HazardFire).find((f) => f.b === HazardKind.SlamRed) ?? slam;
        for (const { a, b: kind, x, z } of only(log, Ev.HazardSpawn)) {
          if (kind !== HazardKind.FirePatch) continue;
          cracks++;
          expect(Math.hypot(slam!.x - x, slam!.z - z) + h.r[a]!).toBeLessThan(slam!.v);
        }
        for (const { a, b: kind, x, z } of only(log, Ev.HazardFire)) {
          if (h.owner[a] !== b || kind === HazardKind.FirePatch) continue;
          seen.add(kind);
          expect(w.time - since[a]!, `kind ${kind}`).toBeGreaterThan(BOSS_AI.fairWarning - FIXED_DT * 1.5);
          // The shape starts at his feet: he has not slid on since it showed.
          if (kind === HazardKind.ConeRed || kind === HazardKind.LineRed) expect(Math.hypot(x - w.enemies.x[b]!, z - w.enemies.z[b]!), `kind ${kind}`).toBeLessThan(0.05);
        }
        for (let i = 0; i < h.cap; i++) {
          const now = h.active[i] ? h.x[i]! + h.z[i]! * 7 + h.yaw[i]! * 53 + h.kind[i]! * 1000 : NaN;
          if (now !== look[i]) since[i] = w.time;
          look[i] = now;
        }
        expect(Math.hypot(w.enemies.x[b]! - home.x, w.enemies.z[b]! - home.z)).toBeLessThanOrEqual(home.arenaRadius);
        const rain = activeHazards(w, HazardKind.MortarRed).filter((i) => h.owner[i] === b);
        for (const i of rain) for (const j of rain) {
          if (i < j) expect(Math.hypot(h.x[i]! - h.x[j]!, h.z[i]! - h.z[j]!)).toBeGreaterThanOrEqual(cinders.radius * 2 + BOSS_AI.rainLane - 1e-3);
        }
      }
      expect(seen.size).toBeGreaterThanOrEqual(phase === 0 ? 3 : 4);
      expect(cracks > 0).toBe(phase > 0);
    }
  });

  it('brings every attack of a phase against a hero who holds his ground at sword\'s length', () => {
    const { attacks } = ENEMIES[Boss]!;
    for (const phase of [0, 1, 2]) {
      const w = fight(phase, 3);
      const b = boss(w);
      const e = w.enemies;
      const inp = input({ stand: true });
      const used = new Set<string>();
      for (let s = 0; s < seconds(70); s++) {
        clearAdds(w);
        holdLife(w, phase);
        const d = heroDistance(w, b);
        const step = Math.abs(d - 3.7) < 0.15 ? 0 : Math.sign(3.7 - d) / d;
        inp.moveX = (w.hero.x - e.x[b]!) * step;
        inp.moveZ = (w.hero.z - e.z[b]!) * step;
        for (const a of only(run(w, inp, 1), Ev.EnemyAttack, b)) used.add(attacks[a.b]!.id);
      }
      expect([...used].sort()).toEqual(attacks.filter((a) => a.phase <= phase).map((a) => a.id).sort());
    }
  });

  it.each([['sweep', 0], ['bellslam', 0], ['chainline', 0], ['chainline', 2], ['charge', 1]] as const)('leaves a way out of %s in phase %i on foot', (id, phase) => {
    const def = ENEMIES[Boss]!;
    const k = def.attacks.findIndex((a) => a.id === id);
    const { minRange, range } = def.attacks[k]!;
    const w = fight(phase);
    clearAdds(w);
    const b = boss(w);
    const e = w.enemies;
    const nearest = Math.max(minRange, def.radius + HERO.radius) + 0.05;
    for (const d of [nearest, 3.7, 5, Math.min(range, 12) - 0.1]) {
      expectWayOut(w, () => {
        clearField(w);
        placeHero(w, 0, d - 4, 0);
        for (const field of ['x', 'yaw', 'vx', 'vz', 'stun', 'stagger'] as const) e[field][b] = 0;
        // Off the centre, so that the longest reach still ends inside the arena.
        e.z[b] = -4;
        e.state[b] = EnemyState.Chase;
        const chains: readonly (readonly string[])[] = BOSS_AI.patterns[phase];
        const chain = chains.findIndex((steps) => steps.includes(id));
        Object.assign(w.director.boss, { chain, step: chains[chain]!.indexOf(id), rest: 0, walk: 0, lastPhaseT: 0 });
        run(w, input({ stand: true }), 1);
        expect([e.state[b], e.attack[b]]).toEqual([EnemyState.Windup, k]);
        return b;
      }, 'walk', `${d.toFixed(1)} m`);
    }
  });

  it('turns the openings of his bell towards the middle of the arena, wherever he stands', () => {
    const w = fight(1);
    clearAdds(w);
    const b = boss(w);
    const { x: homeX, z: homeZ } = w.level.boss!;
    const turn = (BOSS_AI.tollTurnDeg * Math.PI) / 180;
    for (let k = 0; k < 8; k++) {
      clearField(w);
      const a = (k * Math.PI) / 4;
      w.enemies.x[b] = homeX + Math.sin(a) * 8;
      w.enemies.z[b] = homeZ + Math.cos(a) * 8;
      // To his side, along the wall.
      const side = a + (k % 2 ? 1.2 : -1.2);
      placeHero(w, homeX + Math.sin(side) * 9, homeZ + Math.cos(side) * 9, 0);
      w.enemies.state[b] = EnemyState.Chase;
      w.enemies.stun[b] = 0;
      Object.assign(w.director.boss, { chain: 0, step: 0, rest: 0, walk: 0 });
      const rings = only(run(w, input({ stand: true }), seconds(2.4)), Ev.HazardSpawn).filter((h) => h.b === HazardKind.BellToll);
      expect(rings).toHaveLength(3);
      const middle = Math.atan2(homeX - w.enemies.x[b]!, homeZ - w.enemies.z[b]!);
      const off = rings.map((h) => Math.abs(angleDelta(middle, w.hazards.yaw[h.a]!)));
      expect(Math.max(...off.slice(1))).toBeLessThanOrEqual(Math.max(off[0]!, turn * 2));
    }
  });

  it('brings his whole escort, inside the arena and not under his robe', () => {
    for (const seed of [1, 2, 3, 4]) {
      const w = fight(0, seed);
      const b = boss(w);
      const home = w.level.boss!;
      placeHero(w, home.x + 9, home.z, 0);
      w.enemies.x[b] = home.x + 5;
      w.enemies.z[b] = home.z;
      holdLife(w, 1);
      const born = only(run(w, input({ stand: true }), seconds(BOSS_AI.changeSeconds)), Ev.EnemySpawn);
      expect(born).toHaveLength(BOSS_AI.husks[1] + BOSS_AI.votaries[1]);
      for (const { x, z } of born) {
        expect(Math.hypot(x - home.x, z - home.z)).toBeLessThanOrEqual(w.director.boss.arena);
        expect(Math.hypot(x - w.enemies.x[b]!, z - w.enemies.z[b]!)).toBeGreaterThan(ENEMIES[Boss]!.radius + ENEMIES[Husk]!.radius);
      }
    }
  });

  it.each([0, 1, 2])('phase %i can be survived for a minute by walking and evading alone, mourners included', (phase) => {
    for (const seed of [1, 2, 3]) {
      const w = fight(phase, seed);
      w.debug.god = false;
      w.hero.hp = w.stats.maxHp;
      const inp = createInput();
      const log = run(w, inp, seconds(60), () => {
        holdLife(w, phase);
        dodge(w, inp);
      });
      expect(only(log, Ev.HeroDeath)).toHaveLength(0);
      expect(w.hero.hp).toBeGreaterThan(0);
      // The boss was not idle meanwhile.
      expect(only(log, Ev.EnemyAttack, boss(w)).length).toBeGreaterThan(12);
      // Blows of the boss himself are nearly all avoided.
      expect(only(log, Ev.HeroHit, boss(w)).length).toBeLessThanOrEqual(3);
    }
  });

  it('standing still is punished', () => {
    const w = fight(0);
    w.debug.god = false;
    w.hero.hp = w.stats.maxHp;
    const log = run(w, input({ stand: true }), seconds(40));
    expect(only(log, Ev.HeroDeath)).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------------------------------------- director

const group = (id: string, x: number, z: number, count: number, patch: Partial<SpawnGroup> = {}): SpawnGroup => ({
  id, x, z, spread: 2, trigger: 8, mode: 'ambient', members: [{ type: Husk, count }], ...patch,
});
/** Bodies that stand for `count` members of a group in a generated dungeon. */
const bodies = (count: number): number => Math.round(count * DIRECTOR.crowd.dungeon);
/** The 40 x 40 m room of sim-arena with an encounter in it: a gated wall at z = 8 and a boss behind it. */
function stage(patch: Partial<LevelDef>, mode: Parameters<typeof createDirector>[1] = 'dungeon'): World {
  const base = arena({ walls: [[-20, 8, -1.5, 9], [1.5, 8, 20, 9]] }).level;
  const w = createWorld({ ...base, ...patch }, createStats(), 3);
  w.director = createDirector(w.level, mode);
  w.debug.god = true;
  return w;
}

it('names its notices like the toasts of the UI', () => {
  expect(Toast).toMatchObject(Notice);
});

describe('spawn groups', () => {
  it('sleep until the hero is near, and wake together when one of them is hit', () => {
    const w = stage({ spawns: [group('a', 0, -14, 5), group('b', -14, -14, 5)] });
    run(w, input({ stand: true }), seconds(2));
    expect(w.enemies.alive).toBe(2 * bodies(5));
    expect([...w.director.groupState]).toEqual([GroupState.Asleep, GroupState.Asleep]);
    expect(living(w).every((i) => w.enemies.state[i] === EnemyState.Idle)).toBe(true);
    const members = living(w).filter((i) => w.enemies.group[i] === 0);
    damageEnemy(w, members[0]!, 1, DamageType.Physical, 0, 0, 0, 0);
    run(w, input({ stand: true }), seconds(0.6));
    expect(members.every((i) => w.enemies.state[i] !== EnemyState.Idle)).toBe(true);
    expect(w.director.groupState[1]).toBe(GroupState.Asleep);
  });

  it('a sleeping group that is wiped out from afar counts as dead', () => {
    const w = stage({ spawns: [group('a', 0, -14, 4)] });
    run(w, input({ stand: true }), 5);
    living(w).forEach((i) => slay(w, i));
    run(w, input({ stand: true }), 5);
    expect(w.director.groupState[0]).toBe(GroupState.Dead);
  });

  it('do not wake through a wall', () => {
    const w = stage({ spawns: [group('a', 12, 12, 3)] });
    placeHero(w, 12, 5, 0);
    run(w, input({ stand: true }), seconds(2));
    expect(w.director.groupState[0]).toBe(GroupState.Asleep);
  });

  it('an ambush climbs out around the hero, a few bodies after each other', () => {
    const w = stage({ spawns: [group('a', 0, 0, 12, { mode: 'ambush', trigger: 6 })] });
    const log = run(w, input({ stand: true }), seconds(1.5));
    const spawns = only(log, Ev.EnemySpawn);
    expect(spawns).toHaveLength(bodies(12));
    expect(spawns.every((s) => s.v > 0)).toBe(true);
    expect(new Set(spawns.map((s) => s.step)).size).toBe(bodies(12));
    expect(only(log, Ev.Toast, Notice.Ambush)).toHaveLength(1);
  });

  it('bring more bodies in the wide campaign halls than in a dungeon, but champions as written', () => {
    const members = [{ type: Husk, count: 5 }, { type: Husk, count: 2, tier: Tier.Champion }];
    const count = (mode: 'campaign' | 'dungeon'): number => {
      const w = stage({ spawns: [group('a', 0, -14, 0, { members })] }, mode);
      run(w, input({ stand: true }), 5);
      return w.enemies.alive;
    };
    expect(count('campaign')).toBe(Math.round(5 * DIRECTOR.crowd.ambient) + 2);
    expect(count('dungeon')).toBe(bodies(5) + 2);
    expect(count('campaign')).toBeGreaterThan(count('dungeon'));
  });

  it('never keep more than forty alive, but bring everybody in the end', () => {
    const spawns = Array.from({ length: 8 }, (_, k) => group(`g${k}`, (k % 4) * 6 - 9, k < 4 ? -4 : -12, 12, { mode: 'ambush', trigger: 40 }));
    const w = stage({ spawns });
    let most = 0;
    let came = 0;
    for (let s = 0; s < seconds(60) && w.director.groupState.some((g) => g !== GroupState.Dead); s++) {
      came += only(run(w, input({ stand: true }), 1), Ev.EnemySpawn).length;
      most = Math.max(most, w.enemies.alive);
      if (s % 40 === 0) living(w).slice(0, 12).forEach((i) => slay(w, i));
    }
    expect(most).toBe(DIRECTOR.maxAlive);
    expect(came).toBe(8 * bodies(12));
    expect([...w.director.groupState]).toEqual(new Array(8).fill(GroupState.Dead));
  });
});

describe('gates and the boss encounter', () => {
  const gates: LevelDef['gates'] = [{ id: 'g', x: 0, z: 8.5, rotY: 0, width: 3, needs: ['a'], sealsForBoss: true }];
  const seal = (): World => stage({ spawns: [group('a', 0, -5, 3)], gates, boss: { x: 0, z: 14, arenaRadius: 5 } });
  const states = (log: Logged[]): number[][] => only(log, Ev.Gate).map((g) => [g.a, g.b]);

  it('opens when the group is dead, shuts for the boss, opens again when the hero falls, and starts over', () => {
    const w = seal();
    run(w, input({ stand: true }), seconds(1));
    expect(gateOpen(w.nav, 0)).toBe(false);
    living(w).forEach((i) => slay(w, i));
    expect(states(run(w, input({ stand: true }), 5))).toEqual([[0, 1]]);
    expect(gateOpen(w.nav, 0)).toBe(true);

    placeHero(w, 0, 13, 0);
    expect(states(run(w, input({ stand: true }), seconds(DIRECTOR.bossDelay) + 3))).toEqual([[0, 0]]);
    expect(w.boss).toBeGreaterThanOrEqual(0);
    expect(gateOpen(w.nav, 0)).toBe(false);

    w.debug.god = false;
    run(w, input({ stand: true }), seconds(BOSS.introSeconds + 0.5));
    w.hero.hp = 0.01;
    const fall: Logged[] = [];
    for (let s = 0; s < seconds(30) && !w.hero.dead; s++) fall.push(...run(w, input({ stand: true }), 1));
    expect(w.hero.state).toBe(HeroState.Dead);
    fall.push(...run(w, input(), seconds(HERO.respawnTime) + 2));
    expect(respawnHero(w)).toBe(true);
    expect(states(fall)).toEqual([[0, 1]]);
    expect([w.boss, w.enemies.alive, w.director.encounter]).toEqual([-1, 0, Encounter.Waiting]);
    placeHero(w, 0, 13, 0);
    run(w, input({ stand: true }), seconds(DIRECTOR.bossDelay) + 3);
    expect(w.enemies.hp[w.boss]).toBe(w.enemies.maxHp[w.boss]);
  });

  it('ends with a chest: seals open, mourners fall, loot lands', () => {
    const w = seal();
    run(w, input({ stand: true }), 1);
    living(w).forEach((i) => slay(w, i));
    run(w, input({ stand: true }), 5);
    placeHero(w, 0, 12, 0);
    run(w, input({ stand: true }), seconds(DIRECTOR.bossDelay + BOSS.introSeconds) + 6);
    spawnEnemy(w, Votary, 2, 13, 0, 0, -1, true);
    const b = w.boss;
    slay(w, b);
    placeHero(w, 0, 10, 0);
    const log = run(w, input({ stand: true }), seconds(DIRECTOR.chestAfter) + 4);
    expect(only(log, Ev.EnemyDeath)).toHaveLength(2);
    expect(only(log, Ev.Toast, Notice.BossSlain)).toHaveLength(1);
    expect(states(log)).toEqual([[0, 1]]);
    expect([w.director.victory, w.director.chest.state]).toEqual([1, ChestState.Closed]);
    // The body stays where it fell.
    expect(w.enemies.life[b]).toBe(Life.Dying);
    placeHero(w, w.director.chest.x, w.director.chest.z + 1.2, 0);
    const open = run(w, input({ stand: true }), seconds(DIRECTOR.chestGap * DIRECTOR.chestBursts));
    expect(w.director.chest.state).toBe(ChestState.Open);
    expect(only(open, Ev.LootDrop).length).toBeGreaterThanOrEqual(DIRECTOR.chestBursts);
  });

  it('a dungeon without a boss is won when the seal and the guards of the exit are down', () => {
    const w = stage({
      spawns: [group('a', 0, -5, 3), group('side', -15, -15, 3), group('last', 0, 15, 3)], gates, stations: [{ kind: 'exit', x: 0, z: 18 }],
    });
    expect(w.director.goal[Objective.Courtyard]).toBe(2);
    run(w, input({ stand: true }), 5);
    living(w).filter((i) => w.enemies.group[i] === 0).forEach((i) => slay(w, i));
    run(w, input({ stand: true }), 5);
    expect(w.director.victory).toBe(0);
    placeHero(w, 0, 12, 0);
    run(w, input({ stand: true }), 5);
    living(w).filter((i) => w.enemies.group[i] === 2).forEach((i) => slay(w, i));
    run(w, input({ stand: true }), 5);
    expect([w.director.victory, w.director.chest.state]).toEqual([1, ChestState.Closed]);
  });
});

describe('the campaign', () => {
  it('can be played from the first grave to the chest', () => {
    const w = createWorld(buildMourngate(), createStats(), 2);
    w.debug.god = true;
    const d = w.director;
    const log: Logged[] = [];
    const go = (x: number, z: number): void => {
      placeHero(w, x, z, 0);
      log.push(...run(w, input({ stand: true }), 12));
    };
    go(w.level.heroSpawn.x, w.level.heroSpawn.z);
    w.level.spawns.forEach((g, k) => {
      go(g.x, g.z);
      for (let s = 0; s < 40 && d.groupState[k] !== GroupState.Dead; s++) {
        living(w).filter((i) => w.enemies.group[i] === k).forEach((i) => slay(w, i));
        log.push(...run(w, input({ stand: true }), 6));
      }
      expect(d.groupState[k], g.id).toBe(GroupState.Dead);
      if (g.id === 'antechamber') expect(d.objective).toBe(Objective.LightTheWay);
    });
    expect([...d.gateOpen]).toEqual(w.level.gates.map(() => 1));
    expect(d.progress[Objective.Courtyard]).toBe(d.goal[Objective.Courtyard]);
    for (let k = 0; k < d.beacons.count; k++) go(d.beacons.x[k]! + 1, d.beacons.z[k]! + 1);
    expect(d.progress[Objective.LightTheWay]).toBe(d.goal[Objective.LightTheWay]);
    expect(d.objective).toBe(Objective.Boss);

    const hall = w.level.boss!;
    go(hall.x, hall.z + 6);
    log.push(...run(w, input({ stand: true }), seconds(DIRECTOR.bossDelay + BOSS.introSeconds) + 4));
    expect(new Set(only(log, Ev.ZoneEnter).map((z) => z.a)).size).toBe(w.level.zones.length);
    slay(w, w.boss);
    log.push(...run(w, input({ stand: true }), seconds(DIRECTOR.chestAfter) + 4));
    expect([d.victory, d.objective]).toEqual([1, -1]);
    // A checkpoint was set on the way.
    expect(Math.hypot(w.respawn.x - w.level.heroSpawn.x, w.respawn.z - w.level.heroSpawn.z)).toBeGreaterThan(20);
    expect(only(log, Ev.Objective, Objective.Boss).at(-1)).toMatchObject({ v: 1, w: 1 });
  });
});

describe('the reward of the boss', () => {
  /** Fells him at one place of the arena while the hero stands at another, both given from its centre, and waits for the chest. */
  const fell = (w: World, bx: number, bz: number, hx: number, hz: number): void => {
    const hall = w.level.boss!;
    w.debug.god = true;
    placeHero(w, hall.x, hall.z + 6, 0);
    run(w, input({ stand: true }), seconds(DIRECTOR.bossDelay + BOSS.introSeconds) + 6);
    w.enemies.x[w.boss] = hall.x + bx;
    w.enemies.z[w.boss] = hall.z + bz;
    w.enemies.group[w.boss] = -1;
    slay(w, w.boss);
    placeHero(w, hall.x + hx, hall.z + hz, 0);
    run(w, input({ stand: true }), seconds(DIRECTOR.chestAfter) + 6);
  };

  it('stands clear of the corpse, on free ground the hero can walk to, on his side', () => {
    const level = buildMourngate();
    for (const [bx, bz, hx, hz] of [[0, 0, 0, 6], [0, 0, 1, 0], [4, -5, -3, 2], [-9, 0, 9, 0], [0, 9, 0, 6], [9, 0, 9.5, 2]] as const) {
      const w = createWorld(level, createStats(), 3);
      fell(w, bx, bz, hx, hz);
      const { chest, fallen } = w.director;
      const where = `boss ${bx}, ${bz}, hero ${hx}, ${hz}`;
      expect(chest.state, where).toBe(ChestState.Closed);
      expect(Math.hypot(chest.x - fallen.x, chest.z - fallen.z), where).toBeGreaterThan(5 - 1e-3);
      expect(isOpen(w.nav, chest.x, chest.z, 0.9), where).toBe(true);
      expect(Math.hypot(chest.x - w.hero.x, chest.z - w.hero.z), where).toBeGreaterThan(DIRECTOR.chestReach);
      expect(findPath(w.nav, w.hero.x, w.hero.z, chest.x, chest.z, new Float32Array(128)), where).toBeGreaterThan(0);
      expect(level.stations.every((s) => Math.hypot(s.x - chest.x, s.z - chest.z) >= DIRECTOR.chestFromStation), where).toBe(true);
    }
    // With open floor all around it lies exactly on the way from the corpse to the hero.
    const w = createWorld(level, createStats(), 3);
    fell(w, 0, -5, 0, 4);
    const { chest, fallen } = w.director;
    expect(chest.z - fallen.z).toBeCloseTo(DIRECTOR.chestFrom, 1);
    expect(chest.x).toBeCloseTo(fallen.x, 1);
  });
});

describe('wave survival', () => {
  it('grows, brings elites every third wave, and rests in between', () => {
    const w = createWorld(buildArena('snow'), createStats(), 9);
    w.director = createDirector(w.level, 'waves');
    w.debug.god = true;
    const d = w.director;
    const totals: number[] = [];
    const elites: number[] = [];
    let pause = 0;
    const pauses: number[] = [];
    for (let s = 0; s < seconds(200) && d.wave < 7; s++) {
      const log = run(w, input({ stand: true }), 1);
      if (only(log, Ev.Toast, Notice.WaveStart).length > 0) {
        totals.push(d.waveTotal);
        elites.push(0);
        pauses.push(pause);
        pause = 0;
      }
      if (d.breather > 0) pause += FIXED_DT;
      elites[elites.length - 1]! += only(log, Ev.EnemySpawn).filter((e) => e.w === Tier.Elite).length;
      const limit = Math.min(DIRECTOR.maxAlive, WAVES.alive + WAVES.aliveStep * (d.wave - 1));
      if (d.wave > 0 && w.enemies.alive > limit) throw new Error(`${w.enemies.alive} alive in wave ${d.wave}`);
      if (s % 45 === 0) living(w).filter((i) => w.enemies.state[i] !== EnemyState.Spawn).forEach((i) => slay(w, i));
    }
    expect(totals).toHaveLength(7);
    expect(totals[6]!).toBeGreaterThan(totals[0]! * 2);
    expect(elites.slice(0, 6)).toEqual([0, 0, 1, 0, 0, 2]);
    for (const p of pauses.slice(1)) expect(p).toBeCloseTo(WAVES.breather, 0);
    expect(d.enemyHp).toBeCloseTo(WAVES.firstHp * WAVES.hp ** 6);
  });

  it('leaves globes and a potion for the hero who cleared a wave', () => {
    const w = createWorld(buildArena('snow'), createStats(), 9);
    w.director = createDirector(w.level, 'waves');
    w.debug.god = true;
    const count = (kind: number): number => w.loot.kind.reduce((n, k, i) => n + (w.loot.active[i] && k === kind ? 1 : 0), 0);
    let before = [0, 0];
    for (let s = 0; s < seconds(60) && !(w.director.wave === 1 && w.director.breather > 0); s++) {
      before = [count(LootKind.HealthGlobe), count(LootKind.Potion)];
      run(w, input({ stand: true }), 1);
      if (s % 45 === 0) living(w).filter((i) => w.enemies.state[i] !== EnemyState.Spawn).forEach((i) => slay(w, i));
    }
    expect(w.director.breather).toBeGreaterThan(0);
    expect(count(LootKind.HealthGlobe) - before[0]!).toBe(WAVES.globes);
    expect(count(LootKind.Potion) - before[1]!).toBe(WAVES.potions);
  });

  it('is over when the hero falls', () => {
    const w = createWorld(buildArena('snow'), createStats(), 9);
    w.director = createDirector(w.level, 'waves');
    w.hero.hp = 1;
    for (let s = 0; s < seconds(30) && !w.hero.dead; s++) run(w, input({ stand: true }), 1);
    run(w, input(), 5);
    expect([w.director.over, w.director.victory]).toEqual([1, 0]);
    const { alive } = w.enemies;
    run(w, input(), seconds(3));
    expect(w.enemies.alive).toBeLessThanOrEqual(alive);
  });
});

describe('boss rush', () => {
  it('brings him back stronger every round, and pays at the end', () => {
    const w = hall(6);
    w.debug.god = true;
    const life: number[] = [];
    const affixes: number[] = [];
    for (let s = 0; s < seconds(120) && !w.director.victory; s++) {
      run(w, input({ stand: true }), 1);
      if (w.boss < 0 || w.director.boss.mode !== BossMode.Fight) continue;
      life.push(w.enemies.maxHp[w.boss]!);
      affixes.push(w.enemies.affix[w.boss]!);
      slay(w, w.boss);
    }
    expect(life).toHaveLength(BOSS_RUSH.rounds);
    life.forEach((hp, k) => expect(hp / life[0]!).toBeCloseTo(BOSS_RUSH.hp ** k, 3));
    expect(affixes.map((a) => a > 0)).toEqual([false, false, true, true, true]);
    expect(w.director.progress[Objective.BossRush]).toBe(BOSS_RUSH.rounds);
    expect(w.director.chest.state).not.toBe(ChestState.None);
    // Old bodies are gone: only the last one lies there.
    expect([...w.enemies.life].filter((l, i) => l === Life.Dying && w.enemies.tier[i] === Tier.Boss)).toHaveLength(1);
  });
});
