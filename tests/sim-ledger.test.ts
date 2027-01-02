import { describe, expect, it } from 'vitest';
import { Ev } from '@/game/core/events';
import { Affix, BuffId, ClassId, ContractBeat, ContractKind, ContractState, DamageType, ENEMY_TYPE_COUNT, EnemyType, Reaction, Slot, Status, Tier } from '@/game/core/ids';
import { killerOf, runDetail } from '@/game/run-detail';
import { applyStatus, damageEnemy, damageHero, grantBuff, setBlow, strikeEnemy } from '@/game/sim/combat';
import { hazardSpec, spawnHazard } from '@/game/sim/hazards';
import { attackCause, blame, blameAlso, Cause, culpritOf, powerSource, skillSource, Source, SOURCE_COUNT } from '@/game/sim/ledger';
import { CONTRACT, ENEMIES } from '@/game/sim/tuning';
import { AFFIX_SLOTS, ATTACK_SLOTS, CONTRACT_GROUP, type World } from '@/game/sim/world';
import { LegendaryPower, POWERS } from '@/game/systems/items-powers';
import { SkillMod } from '@/game/systems/skill-tree';
import { DUNGEON_AFFIXES } from '@/game/systems/tiers';
import { eliteName } from '@/game/ui/nameplates';
import { arena, bit, dummy, input, run, seconds } from './sim-arena';
import { typicalHero } from './systems-balance-model';
import { Play } from './sim-play';

const total = (w: World): number => w.run.bySource.reduce((a, b) => a + b, 0);
/** Sources that dealt anything, by id. */
const credited = (w: World): string[] => runDetail(w).damage.map((d) => d.source).sort();
const strike = (w: World, i: number, dtype: number, weight = 1): void => strikeEnemy(w, i, setBlow(Slot.Core, 1, dtype, weight, 0), 0, 1);

/** Life that really left the bodies in one step, found by looking at them: the ledger may not count more or less. */
class Watch {
  lost = 0;
  private readonly hp: Float64Array;
  constructor(private readonly w: World) {
    this.hp = new Float64Array(w.enemies.cap);
  }
  readonly look = (): void => {
    const { enemies: e, events } = this.w;
    let boss = false;
    // Who fell on the rope of a contract, or not at his grave, climbs out again with a part of his life, and nobody took the rest.
    let rise = 1;
    const part = this.w.level.contract?.kind === ContractKind.Grave ? CONTRACT.grave.rise : CONTRACT.rope.rise;
    for (let k = 0; k < events.count; k++) if (events.items[k]!.type === Ev.ContractBeat && events.items[k]!.a === ContractBeat.Rise) rise = part;
    for (let k = 0; k < events.count; k++) {
      const ev = events.items[k]!;
      if (ev.type === Ev.EnemySpawn) this.hp[ev.a] = e.maxHp[ev.a]! * (e.group[ev.a] === CONTRACT_GROUP ? rise : 1);
      else if (ev.type === Ev.EnemyDeath && ev.w === Tier.Boss) boss = true;
    }
    for (let i = 0; i < e.cap; i++) {
      // His escort falls with him, by nobody's hand.
      if (!boss || e.tier[i] === Tier.Boss) this.lost += Math.max(0, this.hp[i]! - e.hp[i]!);
      this.hp[i] = e.hp[i]!;
    }
  };
}

describe('the ledger of a run', () => {
  it.each([[ClassId.Penitent, 'waves', 11], [ClassId.Rimebinder, 'waves', 12], [ClassId.Penitent, 'dungeon', 13], [ClassId.Rimebinder, 'bossrush', 14]] as const)(
    'gives every point of life that enemies lose to one source with a name: class %i, %s', (classId, kind, seed) => {
      const { profile } = typicalHero(50, classId, 2, seed);
      const play = new Play({ kind, classId, tier: 2, seed, profile });
      const { w } = play;
      const watch = new Watch(w);
      watch.look();
      watch.lost = 0;
      play.until(() => false, 100, watch.look);
      expect(w.run.kills).toBeGreaterThan(0);
      expect(w.run.damage).toBeGreaterThan(1000);
      expect(total(w) / w.run.damage).toBeCloseTo(1, 9);
      // Vampires that heal in the very step in which they are struck hide a little.
      expect(watch.lost / w.run.damage).toBeGreaterThan(0.995);
      expect(watch.lost / w.run.damage).toBeLessThan(1.0001);
      const detail = runDetail(w);
      expect(detail.damage.length).toBeLessThanOrEqual(8);
      expect(detail.dealt).toBe(w.run.damage);
      if (detail.damage.length < 8) expect(detail.damage.reduce((a, d) => a + d.amount, 0) / w.run.damage).toBeCloseTo(1, 9);
      for (const d of detail.damage) expect(d.name).not.toBe('');
      expect(detail.damage.map((d) => d.amount)).toEqual(detail.damage.map((d) => d.amount).sort((a, b) => b - a));
    });

  it('knows of more damage than it lists when there are more than eight sources', () => {
    const w = arena();
    for (let by = 0; by < 6; by++) w.run.bySource[by] = 100 - by;
    w.run.bySource[Source.Burn] = 60;
    w.run.bySource[Source.Bleed] = 50;
    w.run.bySource[Source.Thorns] = 40;
    w.run.damage = total(w);
    const { damage, dealt } = runDetail(w);
    expect(damage).toHaveLength(8);
    expect(dealt - damage.reduce((a, d) => a + d.amount, 0)).toBeCloseTo(40);
  });

  it('counts what a blow took, not what it could have taken', () => {
    const w = arena();
    const i = dummy(w, 0, 2, { hp: 12 });
    damageEnemy(w, i, 500, DamageType.Holy, 0, 0, 1, 0, skillSource(0, Slot.Core));
    expect([w.run.damage, w.run.maxHit, w.run.maxHitBy]).toEqual([12, 12, skillSource(0, Slot.Core)]);
    expect(runDetail(w).bestHit).toEqual({ source: 'cindercleave', name: 'Cinder Cleave', amount: 12 });
  });

  it('does not count a death that nobody earned', () => {
    const w = arena();
    damageEnemy(w, dummy(w, 0, 2, { hp: 300 }), 300, DamageType.Holy, 0, 0, 0, 0);
    expect([w.run.kills, w.run.damage, w.run.maxHit]).toEqual([1, 0, 0]);
    expect(runDetail(w)).toMatchObject({ damage: [], bestHit: { source: '', name: '', amount: 0 } });
  });

  it('keeps wounds and fire apart from the skill that caused them, and never calls a tick the best hit', () => {
    const w = arena();
    const i = dummy(w, 0, 2);
    applyStatus(w, i, Status.Burn, 3, 900);
    applyStatus(w, i, Status.Bleed, 3, 700);
    run(w, input(), seconds(2));
    expect(credited(w)).toEqual(['bleed', 'burn']);
    expect(w.run.maxHit).toBe(0);
  });

  it('credits every reaction', () => {
    const cases: [number, string, (w: World, i: number) => void][] = [
      [Reaction.Shatter, 'shatter', (w, i) => { applyStatus(w, i, Status.Frozen, 3, 0); strike(w, i, DamageType.Holy, 2); }],
      [Reaction.Thermal, 'thermal', (w, i) => { applyStatus(w, i, Status.Chill, 3, 0); strike(w, i, DamageType.Fire); }],
      [Reaction.Hemorrhage, 'hemorrhage', (w, i) => { applyStatus(w, i, Status.Bleed, 3, 50); w.stats.overpowerChance = 1; strike(w, i, DamageType.Holy); }],
      [Reaction.Detonate, 'detonate', (w, i) => { applyStatus(w, i, Status.Burn, 3, 50); applyStatus(w, i, Status.Vulnerable, 3, 0); w.stats.critChance = 1; strike(w, i, DamageType.Holy); }],
    ];
    for (const [id, name, act] of cases) {
      const w = arena();
      act(w, dummy(w, 0, 2));
      run(w, input(), 30);
      expect(w.run.bySource[Source.Reaction + id], name).toBeGreaterThan(0);
      expect(credited(w)).toContain(name);
    }
  });

  it('credits thorns, or the ward when it gives the larger part', () => {
    const answered = (thorns: number): string[] => {
      const w = arena({ stats: { thorns, maxHp: 1e6 }, mods: { [Slot.Guard]: SkillMod.thornedWard } });
      grantBuff(w, BuffId.Aegis, 5);
      damageHero(w, 50, dummy(w, 0, 2), 0);
      return credited(w);
    };
    expect(answered(500)).toEqual(['thorns']);
    expect(answered(1)).toEqual(['reliquaryward']);
  });

  it('credits the powers that strike by themselves', () => {
    const toll = arena({ stats: { powers: LegendaryPower.tollingBlow } });
    dummy(toll, 0, 1.5);
    run(toll, input({ held: bit(Slot.Basic), pressed: bit(Slot.Basic), stand: true }), seconds(6));
    expect(credited(toll)).toEqual(['penance', 'tollingBlow']);

    const echo = arena({ stats: { powers: LegendaryPower.graveEcho } });
    dummy(echo, 1, 2);
    for (let k = 0; k < 40; k++) {
      damageEnemy(echo, dummy(echo, 0, 2, { hp: 1 }), 5, DamageType.Holy, 0, 0, 1, 0, skillSource(0, Slot.Basic));
      run(echo, input(), 30);
    }
    expect(credited(echo)).toContain('graveEcho');

    const wake = arena({ stats: { powers: LegendaryPower.cinderWake } });
    dummy(wake, 0, 2.4);
    run(wake, input({ pressed: bit(Slot.Evade), moveX: 0, moveZ: 1 }), seconds(2));
    expect(credited(wake)).toContain('cinderWake');

    const saint = arena({ stats: { powers: LegendaryPower.shackledSaint } });
    for (const z of [6, 11.5]) dummy(saint, 0, z);
    run(saint, input({ pressed: bit(Slot.Tactical), aimZ: 6 }), seconds(1));
    expect(credited(saint)).toEqual(['gallowschains', 'shackledSaint']);
  });

  it('knows every skill, reaction and power by the index the sim counts with', () => {
    expect(POWERS.map((p) => powerSource(LegendaryPower[p.id]))).toEqual(POWERS.map((_, i) => Source.Power + i));
    expect(Source.Power + POWERS.length).toBeLessThanOrEqual(SOURCE_COUNT);
    expect(skillSource(1, 7)).toBeLessThan(Source.Burn);
    expect(Source.Reaction + 4).toBe(Source.Thorns);
  });
});

it('tells what came of the contract, where there was one', () => {
  expect(runDetail(arena()).contract).toBeNull();
  const w = arena({ contract: { kind: ContractKind.Lid, x: 9, z: 9, rotY: 0, seed: 0.4, gifts: [1, 2, 4], every: 1, bell: -1 } });
  const seen = Object.values(ContractState).map((state) => {
    w.contract.state = state;
    return runDetail(w).contract;
  });
  expect(seen).toEqual([false, false, true, false].map((kept) => ({ name: 'The Nailed Lid', kept })));
});

describe('who struck the hero down', () => {
  it('is named after the enemy and his attack', () => {
    const w = arena({ ai: true, stats: { maxHp: 5 } });
    dummy(w, 0, 1.2, { type: EnemyType.Hauler });
    run(w, input({ aimZ: 1 }), seconds(6), () => { if (w.hero.dead) w.debug.freezeAi = true; });
    expect(w.hero.dead).toBeTruthy();
    const { killer } = runDetail(w);
    expect(killer?.name).toBe(ENEMIES[EnemyType.Hauler]!.name);
    expect(ENEMIES[EnemyType.Hauler]!.attacks.map((a) => a.name)).toContain(killer?.attack);
  });

  it('keeps the name of an elite, as the log and the bars show it, after he is gone', () => {
    const w = arena();
    for (let k = 0; k < 40; k++) {
      const i = dummy(w, 0, 3, { type: EnemyType.Votary, tier: Tier.Elite });
      const code = blame(w, i, attackCause(EnemyType.Votary, 0));
      const name = eliteName(w.enemies.seed[i]!);
      w.enemies.seed[i] = 0.123;
      expect(killerOf(code)).toEqual({ name, attack: 'Wax Bolt' });
    }
  });

  it('has a name for everything an enemy can do', () => {
    for (const type of Object.values(EnemyType)) {
      const { attacks } = ENEMIES[type]!;
      expect(new Set(attacks.map((a) => a.name)).size).toBe(attacks.length);
      attacks.forEach((a, k) => expect(killerOf(blame({ enemies: { type: [type], tier: [0], seed: [0.5] } } as unknown as World, 0, attackCause(type, k)))).toEqual({ name: ENEMIES[type]!.name, attack: a.name }));
    }
    const w = arena();
    const i = dummy(w, 0, 3);
    for (const affix of [Affix.Frozen, Affix.Explosive, Affix.Plagued, Affix.Stormcaller]) expect(killerOf(blame(w, i, Cause.Affix + Math.log2(affix)))?.attack).toMatch(/^[A-Z]/);
    expect(killerOf(blame(w, -1, Cause.Dungeon + 2))).toEqual({ name: 'The descent itself', attack: 'Hunting Storm' });
    expect(killerOf(blameAlso(blame(w, i, 0), Cause.Dungeon + 8))?.attack).toBe('Blood Price');
    expect([killerOf(0), culpritOf(0)]).toEqual([null, null]);
  });

  // With 7 bits for the cause and 3 for the type, a blow of the seventh type read as an affix and the eighth type as nobody.
  it('brings back every cause, type, tier and seed', () => {
    const code = (type: number, tier: number, seed: number, cause: number): number => blame({ enemies: { type: [type], tier: [tier], seed: [seed] } } as unknown as World, 0, cause);
    const stored = new Int32Array(1);
    for (let type = 0; type < ENEMY_TYPE_COUNT; type++) for (const tier of Object.values(Tier)) for (let attack = 0; attack < ATTACK_SLOTS; attack++) for (const seed of [0, 0.0001, 0.37, 0.5, 0.99999, 1]) {
      stored[0] = code(type, tier, seed, attackCause(type, attack));
      const by = culpritOf(stored[0])!;
      expect([by.cause, by.type, by.tier]).toEqual([attackCause(type, attack), type, tier]);
      expect(Math.abs(by.seed - seed)).toBeLessThan(1 / 0xffff);
    }
    for (const cause of [Cause.Affix, Cause.Affix + AFFIX_SLOTS - 1, Cause.Dungeon, Cause.Dungeon + DUNGEON_AFFIXES.length - 1, Cause.Crack]) {
      expect(culpritOf(code(ENEMY_TYPE_COUNT - 1, Tier.Elite, 0.4, cause))).toMatchObject({ cause, type: ENEMY_TYPE_COUNT - 1, tier: Tier.Elite });
      expect(culpritOf(blameAlso(code(3, Tier.Champion, 0.4, 5), cause))).toMatchObject({ cause, type: 3, tier: Tier.Champion });
      expect(culpritOf(blame(arena(), -1, cause))).toMatchObject({ cause, type: -1 });
    }
  });

  it('has room for every type, affix and affliction, none over another', () => {
    expect(Cause.Affix).toBeGreaterThanOrEqual(Cause.Attack + ENEMY_TYPE_COUNT * ATTACK_SLOTS);
    expect(Cause.Dungeon).toBeGreaterThanOrEqual(Cause.Affix + AFFIX_SLOTS);
    expect(Cause.Crack).toBeGreaterThanOrEqual(Cause.Dungeon + DUNGEON_AFFIXES.length);
    // The last type of the four bits means the place itself.
    expect(ENEMY_TYPE_COUNT).toBeLessThanOrEqual(15);
    for (const { attacks } of Object.values(ENEMIES)) expect(attacks.length).toBeLessThanOrEqual(ATTACK_SLOTS);
  });

  it('finds the one who lit the fire', () => {
    const w = arena({ stats: { maxHp: 30 } });
    const i = dummy(w, 0, 6, { type: EnemyType.Votary });
    const s = hazardSpec(0, 0, 1, 0, 0, 2);
    s.damage = 1;
    s.dtype = DamageType.Fire;
    s.status = Status.Burn;
    s.statusTime = 20;
    s.statusPower = 20;
    s.owner = i;
    s.by = blame(w, i, attackCause(EnemyType.Votary, 1));
    spawnHazard(w, s);
    run(w, input(), seconds(8));
    expect(runDetail(w)).toMatchObject({ deaths: 1, killer: { name: ENEMIES[EnemyType.Votary]!.name, attack: 'Falling Tallow' } });
  });

  it('counts the life that was lost, not the blow, and the potions', () => {
    const w = arena({ stats: { maxHp: 100 } });
    w.hero.barrier = 30;
    w.hero.barrierT = 9;
    damageHero(w, 50, -1, 0);
    expect(w.run.taken).toBeCloseTo(20);
    run(w, input({ pressed: bit(Slot.Potion) }), 5);
    expect(runDetail(w).potions).toBe(1);
    damageHero(w, 1e6, -1, 0);
    expect(w.run.taken).toBeLessThan(140);
    expect(runDetail(w)).toMatchObject({ deaths: 1, killer: null });
  });
});
