import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LevelDef } from '@/contracts/level';
import { Ev } from '@/game/core/events';
import { Affix, Anim, DamageType, EnemyState, EnemyType, HazardShape, HeroState, Life, Tier } from '@/game/core/ids';
import { angleDelta, yawOf } from '@/game/core/math';
import { RunRules } from '@/game/run-rules';
import { Act, BossMode, SCRIPTS, type BossScript } from '@/game/sim/boss';
import { holdSelf, warning } from '@/game/sim/bosses/parts';
import { WRIGHT } from '@/game/sim/bosses/wright';
import { damageEnemy } from '@/game/sim/combat';
import { createWorld } from '@/game/sim/create';
import { ChestState, createDirector, Encounter, Notice } from '@/game/sim/director';
import { spawnHazard } from '@/game/sim/hazards';
import { placeHero } from '@/game/sim/hero';
import { AI, BOSS, BOSS_RUSH, DIRECTOR, ENEMIES } from '@/game/sim/tuning';
import type { World } from '@/game/sim/world';
import { buildArena } from '@/game/systems/levels/arena';
import { createProfile } from '@/game/systems/profile';
import { createStats } from '@/game/systems/stats';
import { input, only, run, seconds, type Logged } from './sim-arena';
import { fight, hall, holdLife, living, slay } from './sim-hall';

const { Wright } = EnemyType;
const DEF = ENEMIES[Wright]!;

describe('every great enemy', () => {
  const great = Object.entries(SCRIPTS).map(([type, script]) => [ENEMIES[Number(type)]!.id, Number(type), script] as const);

  it.each(great)('%s has chains of his own attacks, each from its phase on', (_, type, { ai }) => {
    const { attacks } = ENEMIES[type]!;
    expect([ai.patterns, ai.rest, ai.husks, ai.votaries].map((l) => l.length)).toEqual(new Array(4).fill(BOSS.phases.length));
    const used = new Set<string>();
    ai.patterns.forEach((chains, phase) => chains.flat().forEach((id) => {
      used.add(id);
      expect(attacks.find((a) => a.id === id)?.phase, `${id} in phase ${phase}`).toBeLessThanOrEqual(phase);
    }));
    expect([...used].sort()).toEqual(attacks.map((a) => a.id).sort());
    // The crowd keeps one strike time per clip.
    expect(new Set(attacks.map((a) => a.anim)).size).toBe(attacks.length);
    expect(ai.riseDepth).toBeGreaterThan(ENEMIES[type]!.height);
    expect(AI.fallSeconds[type]).toBeGreaterThan(Math.max(...ai.deathShakes));
  });

  it('may wait in the Trial, and every round has one', () => {
    expect(BOSS_RUSH.order).toHaveLength(BOSS_RUSH.rounds);
    for (const { type } of BOSS_RUSH.order) expect(SCRIPTS[type]).toBeDefined();
  });

  it.each([
    ['a script', () => import('@/game/sim/bosses/wright')],
    ['the shared parts', () => import('@/game/sim/bosses/parts')],
    ['the stage', () => import('@/game/sim/boss')],
    ['the enemies', () => import('@/game/sim/enemies')],
  ] as const)('is there when %s is loaded first: the modules import each other in a circle', async (_, load) => {
    vi.resetModules();
    await load();
    const { SCRIPTS: fresh } = await import('@/game/sim/boss');
    expect(Object.values(fresh)).not.toContain(undefined);
  });
});

describe('Wystan', () => {
  it('rises where the level names him, out of the floor and as a great enemy', () => {
    const w = hall(1, Wright);
    w.debug.god = true;
    while (w.boss < 0) run(w, input({ stand: true }), 1);
    const e = w.enemies;
    const b = w.boss;
    expect([e.type[b], e.tier[b], e.maxHp[b], e.affix[b], w.director.boss.mode]).toEqual([Wright, Tier.Boss, DEF.hp, 0, BossMode.Intro]);
    expect(e.y[b]).toBeLessThan(-DEF.height);
    expect(Math.hypot(e.x[b]!, e.z[b]!)).toBeLessThan(0.5);
    expect(damageEnemy(w, b, 500, DamageType.Physical, 0, 0, 0, 0)).toBe(0);
    run(w, input({ stand: true }), seconds(BOSS.introSeconds) + 2);
    expect([e.y[b], w.director.boss.mode]).toEqual([0, BossMode.Fight]);
  });

  it('stands where he rose, turns to the hero and takes his blows, for he has no moves yet', () => {
    const w = fight(0, 1, Wright);
    const e = w.enemies;
    const b = w.boss;
    const [x, z] = [e.x[b], e.z[b]];
    const log = run(w, input({ moveX: 1 }), seconds(2));
    expect(Math.abs(angleDelta(e.yaw[b]!, yawOf(w.hero.x - e.x[b]!, w.hero.z - e.z[b]!)))).toBeLessThan(0.1);
    damageEnemy(w, b, 900, DamageType.Physical, 0, 0, 1, 0);
    log.push(...run(w, input({ stand: true }), seconds(10)));
    expect([e.x[b], e.z[b], e.anim[b]]).toEqual([x, z, Anim.Idle]);
    expect(e.hp[b]).toBe(DEF.hp - 900);
    expect([...only(log, Ev.EnemyAttack), ...only(log, Ev.HazardSpawn), ...only(log, Ev.HeroHit)]).toEqual([]);
  });

  it('breaks at two thirds and at one third, and four husks climb out each time', () => {
    const w = fight(0, 2, Wright);
    const e = w.enemies;
    for (const phase of [1, 2]) {
      damageEnemy(w, w.boss, e.hp[w.boss]! - e.maxHp[w.boss]! * (BOSS.phases[phase]! - 0.01), DamageType.Physical, 0, 0, 0, 0);
      const log = run(w, input({ stand: true }), seconds(WRIGHT.ai.changeSeconds) + 2);
      expect(only(log, Ev.BossPhase, w.boss).map((v) => v.b)).toEqual([phase]);
      expect(living(w).filter((i) => i !== w.boss).map((i) => e.type[i])).toEqual(new Array(4).fill(EnemyType.Husk));
      living(w).forEach((i) => i !== w.boss && slay(w, i));
    }
  });

  /** The hero stands in front of him in the last hall of an undervault. */
  const undervault = (): World => {
    const level: LevelDef = { ...buildArena('boss', { boss: true }), gates: [{ id: 'g', x: 0, z: 12.5, rotY: 0, width: 3, needs: [], sealsForBoss: true }] };
    level.boss!.type = Wright;
    const w = createWorld(level, createStats(), 1);
    w.director = createDirector(level, 'dungeon');
    w.debug.god = true;
    placeHero(w, 0, 4, Math.PI);
    return w;
  };
  const ENTRANCE = seconds(DIRECTOR.bossDelay + BOSS.introSeconds) + 10;

  it('ends his level like Osmund: chest, open gate, his own type in the news, and the next tier', () => {
    const w = undervault();
    const p = createProfile();
    const rules = new RunRules(w, p, { kind: 'dungeon', tier: 0 });
    run(w, input({ stand: true }), ENTRANCE);
    expect([w.enemies.type[w.boss], w.director.gateOpen[0]]).toEqual([Wright, 0]);
    const b = w.boss;
    slay(w, b);
    rules.settle();
    expect([p.tierUnlocked, rules.unlockedTier]).toEqual([1, 1]);
    const log = run(w, input({ stand: true }), seconds(Math.max(DIRECTOR.chestAfter, AI.fallSeconds[Wright]!)) + 4);
    expect([w.boss, w.director.encounter, w.director.victory, w.director.chest.state]).toEqual([-1, Encounter.Fallen, 1, ChestState.Closed]);
    expect(w.director.gateOpen[0]).toBe(1);
    expect(only(log, Ev.Toast, Notice.BossSlain).map((t) => t.b)).toEqual([Wright]);
    expect(only(log, Ev.Shake)).toHaveLength(WRIGHT.ai.deathShakes.length);
    expect([w.enemies.life[b], w.enemies.anim[b], w.enemies.animT[b]]).toEqual([Life.Dying, Anim.Death, 1]);
  });

  it('leaves no nail and no cord behind when the hero falls', () => {
    const w = undervault();
    run(w, input({ stand: true }), ENTRANCE);
    const f = w.director.boss;
    Object.assign(f, { nails: 3, taut: 7, web: 2, bound: 1, nailEnd: 0.5 });
    Object.assign(w.hero, { dead: 1, state: HeroState.Dead, stateT: 0, stateDur: 0 });
    run(w, input(), 2);
    expect(w.boss).toBe(-1);
    expect([f.nails, f.taut, f.web, f.bound, f.nailEnd]).toEqual([0, 0, 0, 0, -1]);
  });
});

/** The stage with a script made for the test, so that what it promises is seen without the moves of anybody. */
describe('the stage of the great enemies', () => {
  const own = { ...WRIGHT };
  afterEach(() => {
    for (const k of Object.keys(WRIGHT)) delete (WRIGHT as unknown as Record<string, unknown>)[k];
    Object.assign(WRIGHT, own);
  });
  /** Enters phase `phase` with a script whose attacks have one mark each. */
  const stage = (script: Partial<BossScript>, phase = 0): { w: World; drops: () => number } => {
    let drops = 0;
    const plain: BossScript = {
      ai: own.ai,
      aimed: () => false,
      reach: (_w, _i, k) => k,
      begin: (w, i, k) => void spawnHazard(w, warning(w, i, DEF.attacks[k]!, HazardShape.Circle, 1)),
      track() {},
      release: (_w, _i, k) => DEF.attacks[k]!.active,
      act: () => Act.Clip,
      drop: () => void drops++,
    };
    const w = fight(phase, 1, Wright);
    delete WRIGHT.tick;
    Object.assign(WRIGHT, plain, script);
    return { w, drops: () => drops };
  };
  const until = (w: World, state: number): void => {
    for (let s = 0; s < seconds(8) && w.enemies.state[w.boss] !== state; s++) run(w, input({ stand: true }), 1);
    expect(w.enemies.state[w.boss]).toBe(state);
  };

  it('plays the first chain of the phase from end to end, names each attack and drops it once', () => {
    const { w, drops } = stage({});
    const [chain] = own.ai.patterns[0]!;
    const f = w.director.boss;
    const e = w.enemies;
    const log: Logged[] = [];
    const rests: number[] = [];
    while (f.lastChain < 0 || f.chain === 0) {
      const before = e.state[w.boss];
      log.push(...run(w, input({ stand: true }), 1));
      if (before === EnemyState.Active && e.state[w.boss] === EnemyState.Recover) rests.push(e.stateDur[w.boss]!);
    }
    for (const type of [Ev.EnemyAttack, Ev.EnemyImpact]) {
      expect(only(log, type, w.boss).map((v) => [DEF.attacks[v.b]!.id, v.w])).toEqual(chain!.map((id) => [id, Wright]));
    }
    // Between two attacks of a chain only part of the recovery is left.
    chain!.forEach((id, n) => expect(rests[n]).toBeCloseTo(DEF.attacks.find((a) => a.id === id)!.recover * (n < chain!.length - 1 ? own.ai.chainRecover : 1), 5));
    expect(drops()).toBe(1);
    expect(f.rest).toBeCloseTo(own.ai.rest[0]!, 1);
  });

  it('drops the chain for a stun, a change of phase and his death', () => {
    const stun = stage({});
    until(stun.w, EnemyState.Windup);
    holdSelf(stun.w, stun.w.boss, 0.5, 0);
    run(stun.w, input({ stand: true }), 10);
    expect(stun.drops()).toBe(1);

    const change = stage({});
    until(change.w, EnemyState.Windup);
    holdLife(change.w, 1);
    run(change.w, input({ stand: true }), 2);
    expect(change.drops()).toBe(1);

    const death = stage({});
    until(death.w, EnemyState.Windup);
    slay(death.w, death.w.boss);
    run(death.w, input({ stand: true }), 3);
    expect(death.drops()).toBe(1);
  });

  it('ticks through a stun and a change of phase', () => {
    let ticks = 0;
    const { w } = stage({ tick: () => void ticks++ });
    holdLife(w, 1);
    run(w, input({ stand: true }), 30);
    expect(w.director.boss.mode).toBe(BossMode.Change);
    expect(ticks).toBe(30);
  });

  it('lets a strike end in his own bonds instead of the active time', () => {
    const { w } = stage({
      release(v, i) {
        holdSelf(v, i, 1.6, 0.12);
        return 5;
      },
    });
    until(w, EnemyState.Stun);
    const b = w.boss;
    expect([w.enemies.anim[b], w.enemies.stagger[b]]).toEqual([Anim.Stun, Math.fround(0.12)]);
    run(w, input({ stand: true }), seconds(1.5));
    expect(w.enemies.state[b]).toBe(EnemyState.Stun);
    run(w, input({ stand: true }), seconds(0.2));
    expect([w.enemies.state[b], w.director.boss.chain]).toEqual([EnemyState.Chase, -1]);
  });

  it('draws the way he goes while a script walks him', () => {
    const { w } = stage({
      release: () => 1,
      act(v, i, _k, dt) {
        v.enemies.x[i] = v.enemies.x[i]! + 6 * dt;
        return Act.Gait;
      },
    });
    until(w, EnemyState.Active);
    run(w, input({ stand: true }), seconds(0.4));
    expect(w.enemies.anim[w.boss]).toBe(Anim.Run);
    until(w, EnemyState.Recover);
    run(w, input({ stand: true }), 1);
    expect(w.enemies.anim[w.boss]).toBe(DEF.attacks[w.enemies.attack[w.boss]!]!.anim);
  });

  it('keeps his affixes back while the script asks for quiet', () => {
    const casts = (quiet: boolean): number => {
      const { w } = stage({ quiet: () => quiet });
      w.enemies.affix[w.boss] = Affix.Stormcaller;
      const log = run(w, input({ stand: true }), seconds(12));
      return only(log, Ev.HazardSpawn).filter((v) => !DEF.attacks.some((a) => a.hazard === v.b)).length;
    };
    expect(casts(true)).toBe(0);
    expect(casts(false)).toBeGreaterThan(0);
  });
});
