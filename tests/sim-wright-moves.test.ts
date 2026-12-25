import { describe, expect, it, vi } from 'vitest';
import { FIXED_DT } from '@/game/core/constants';
import { Ev } from '@/game/core/events';
import { DamageType, EnemyState, HazardKind, Status } from '@/game/core/ids';
import { Rng } from '@/game/core/rng';
import { startBoss, Web } from '@/game/sim/boss';
import { applyStatus } from '@/game/sim/combat';
import { createWorld } from '@/game/sim/create';
import { createDirector } from '@/game/sim/director';
import { placeHero } from '@/game/sim/hero';
import { attackCause, culpritOf } from '@/game/sim/ledger';
import { HAZARD, HERO, WRIGHT_AI } from '@/game/sim/tuning';
import type { World } from '@/game/sim/world';
import { generateDungeon } from '@/game/systems/dungeon-gen';
import { createStats } from '@/game/systems/stats';
import { input, only, run, seconds } from './sim-arena';
import { circle, fight, holdLife } from './sim-hall';
import { begin, DEF, duel, marks, type Point, type Scene, SEAL, SQUARE, stand, WALKCORD, Wright } from './sim-wright-scene';

// Whole fights are simulated here: about a second each, but several times that on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

describe('Hot Seal', () => {
  it('strikes once where seals overlap, then burns at the nails, but at one of two that stand close together', () => {
    const w = duel(1);
    const f = w.director.boss;
    const h = w.hazards;
    // The hero stands in three circles at once; the third nail is within 2.2 m of the second.
    const nails: Point[] = [[-1.5, 0], [1.5, 0], [1.5, 2], [8, 0]];
    begin(w, SEAL, { at: [0, -9], hero: [0.5, 0.5], nails });
    expect(marks(w, HazardKind.CoffinNail).map((a) => [h.x[a], h.z[a], h.r[a], h.damage[a]])).toEqual(nails.map(([x, z]) => [x, z, Math.fround(2.2), 0]));
    const log = run(w, stand, seconds(1.15));
    const [hit, ...more] = only(log, Ev.HeroHit, w.boss);
    expect(more).toEqual([]);
    expect(hit!.v).toBeCloseTo(DEF.attacks[SEAL]!.damage * (1 - w.stats.damageReduction) * (1 - w.stats.resist), 4);

    const pools = marks(w, HazardKind.FirePatch);
    expect(pools.map((a) => [h.x[a], h.z[a]])).toEqual([nails[0], nails[1], nails[3]]);
    for (const a of pools) expect(culpritOf(h.by[a]!)).toMatchObject({ cause: attackCause(Wright, SEAL), type: Wright });
    // 14 a second in one pool, for five and a half seconds.
    placeHero(w, 8, 0, 0);
    f.nailEnd = -1;
    const burning = only(run(w, stand, seconds(6)), Ev.HeroHit).filter((v) => v.b === DamageType.Fire);
    expect(burning.length).toBeGreaterThanOrEqual(10);
    expect(burning.length).toBeLessThanOrEqual(11);
    expect(burning[0]!.v).toBeCloseTo(7 * (1 - w.stats.damageReduction) * (1 - w.stats.resist), 4);
    expect(marks(w, HazardKind.FirePatch)).toEqual([]);
  });

  it('is out before the next cord turns red, also in his rage', () => {
    let seals = 0;
    for (const [phase, seed] of [[1, 1], [1, 2], [2, 1], [2, 2], [2, 3]] as const) {
      const w = fight(phase, seed, Wright);
      w.director.boss.enraged = phase === 2 ? 1 : 0;
      const inp = input();
      let web: number = Web.None;
      for (let s = 0; s < seconds(80); s++) {
        holdLife(w, phase);
        circle(w, inp, 6.5);
        seals += only(run(w, inp, 1), Ev.EnemyImpact, w.boss).filter((v) => v.b === SEAL).length;
        const now = w.director.boss.web;
        if (now !== web && now > Web.Slack) expect(marks(w, HazardKind.FirePatch), `${w.time}`).toEqual([]);
        web = now;
      }
    }
    expect(seals).toBeGreaterThanOrEqual(5);
  });
});

describe('Walking the Cord', () => {
  /** Runs him along a web and checks every step of the way against the lanes that announced it. Returns the blows the hero took. */
  function follow(w: World, scene: Scene, each: () => void = () => {}): number {
    const e = w.enemies;
    const f = w.director.boss;
    const h = w.hazards;
    const b = begin(w, WALKCORD, scene);
    const count = f.nails;
    const lanes = marks(w, HazardKind.Cord).map((a) => ({ x: h.x[a]!, z: h.z[a]!, yaw: h.yaw[a]!, r: h.r[a]!, r2: h.r2[a]!, at: h.windup[a]!, damage: h.damage[a]! }));
    expect(lanes).toHaveLength(count);
    expect([f.web, f.taut, f.torn]).toEqual([Web.Walked, (1 << (count - 1)) - 1, 0]);
    for (const lane of lanes) {
      expect(lane.r2).toBeCloseTo(1.6, 5);
      expect(lane.damage).toBe(0);
      expect(lane.at).toBeGreaterThanOrEqual(1.1 - 1e-6);
    }
    let hits = 0;
    let t = FIXED_DT;
    let torn = 0;
    while (e.state[b] !== EnemyState.Stun) {
      expect(t).toBeLessThan(20);
      each();
      const log = run(w, stand, 1);
      t += FIXED_DT;
      hits += only(log, Ev.HeroHit, b).length;
      if (e.state[b] !== EnemyState.Active) continue;
      const lane = lanes[Math.min(torn, count - 1)]!;
      const ox = e.x[b]! - lane.x;
      const oz = e.z[b]! - lane.z;
      expect(Math.abs(ox * Math.cos(lane.yaw) - oz * Math.sin(lane.yaw)), 'beside his lane').toBeLessThan(0.2);
      expect(ox * Math.sin(lane.yaw) + oz * Math.cos(lane.yaw), 'past its end').toBeLessThan(lane.r - DEF.radius + 0.2);
      if (f.torn === torn) continue;
      // He sets out on the next one when its mark has gone off, never before, and falls no farther behind from leg to leg.
      torn = f.torn;
      if (torn < count) {
        const late = t + WRIGHT_AI.leg.turn - lanes[torn]!.at;
        expect(late).toBeGreaterThan(0);
        expect(late).toBeLessThan(0.1);
      }
      expect(f.taut).toBe(((1 << (count - 1)) - 1) & (-1 << (torn - 1)));
    }
    expect(f.torn).toBe(count);
    expect(e.stun[b]).toBeCloseTo(WRIGHT_AI.leg.knees, 1);
    expect(e.stagger[b]).toBe(0);
    return hits;
  }

  it('runs the announced lanes from nail to nail, tears the nails out and falls to his knees at the last', () => {
    const w = duel(2);
    expect(follow(w, { at: [0, 2], hero: [0, 10], nails: [...SQUARE, [6, 6]] })).toBe(0);
    const e = w.enemies;
    run(w, stand, seconds(WRIGHT_AI.leg.knees) - 4);
    expect([e.state[w.boss], w.director.boss.nails]).toEqual([EnemyState.Stun, 0]);
    run(w, stand, 8);
    expect(e.state[w.boss]).toBe(EnemyState.Chase);
  });

  it('hits once per leg and twice at most, however often he comes by', () => {
    const w = duel(2);
    const zigzag: Point[] = [[-1.5, 6], [0, -6], [1.5, 6], [3, -6], [-3, -6]];
    const back = (): void => placeHero(w, 0.4, 0, 0);
    expect(follow(w, { at: [0, -5], hero: [0.4, 0], nails: zigzag }, back)).toBe(2);
    expect(follow(w, { at: [0, -5], hero: [0.4, 0], nails: zigzag.slice(0, 2) }, back)).toBe(2);
    expect(follow(w, { at: [-1.5, -5], hero: [-1.5, 0], nails: [zigzag[0]!, [-9, 6]] }, () => placeHero(w, -1.5, 0, 0))).toBe(1);
  });

  it('strikes nobody beside the lanes, not even when a pillar has pushed him towards him', () => {
    const w = duel(2);
    const nails: Point[] = [[0, 6], [0, -8]];
    const reach = DEF.attacks[WALKCORD]!.radius + HAZARD.heroPad;
    for (const [x, blows] of [[reach - 0.05, 2], [reach + 0.01, 0], [-reach - 0.01, 0]] as const) {
      expect(follow(w, { at: [0, -5], hero: [x, 0], nails }, () => placeHero(w, x, 0, 0)), `${x}`).toBe(blows);
    }
    const x = reach + 0.01;
    const e = w.enemies;
    const push = (): void => {
      placeHero(w, x, 0, 0);
      if (Math.abs(e.z[w.boss]!) < 1) e.x[w.boss] = 0.18;
    };
    expect(x - 0.18).toBeLessThan(DEF.radius + HERO.radius);
    expect(follow(w, { at: [0, -5], hero: [x, 0], nails }, push)).toBe(0);
  });

  it('gets to the end of every web in both arenas, also when the nails stand at the pillars', () => {
    const level = [1, 2, 3, 4, 5, 6, 7, 8].map((seed) => generateDungeon(seed, 0)).find((l) => l.boss)!;
    level.boss!.type = Wright;
    const under = createWorld(level, createStats(), 1);
    under.director = createDirector(level, 'dungeon');
    under.director.encounter = 2;
    startBoss(under, level.boss!.x, level.boss!.z, level.boss!.arenaRadius, 0, Wright);
    under.enemies.phase[under.boss] = 2;
    run(under, stand, seconds(4));
    under.debug.god = true;
    const rng = new Rng(3);
    for (const w of [duel(2), under]) {
      const { x, z, arenaRadius } = w.level.boss!;
      for (let n = 0; n < 70; n++) {
        const nails = Array.from({ length: 5 }, (_, k): Point => {
          const a = (n % 3 === 0 ? k * 2.4 : k * 1.26) + rng.range(-0.3, 0.3);
          const r = n % 2 ? arenaRadius - 0.6 : rng.range(3, arenaRadius - 0.6);
          return [x + Math.sin(a) * r, z + Math.cos(a) * r];
        });
        follow(w, { at: [x, z], hero: [x + 2.5, z], nails });
      }
    }
  });

  it('takes the lanes he did not get to with him when a blow fells him on the way', () => {
    const w = duel(2);
    const b = begin(w, WALKCORD, { at: [0, 2], hero: [0, 10], nails: SQUARE });
    run(w, stand, seconds(1.6));
    expect([w.enemies.state[b], marks(w, HazardKind.Cord).length > 1]).toEqual([EnemyState.Active, true]);
    w.enemies.stagger[b] = 0.99;
    applyStatus(w, b, Status.Stun, 2, 0);
    run(w, stand, 2);
    expect([w.enemies.state[b], marks(w, HazardKind.Cord).length, w.director.boss.web]).toEqual([EnemyState.Stun, 0, Web.None]);
  });
});
