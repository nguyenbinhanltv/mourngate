import { describe, expect, it } from 'vitest';
import { HISTORY_SIZE, type RunKind, type RunOptions, type RunSummary } from '@/game/api';
import { FIXED_DT } from '@/game/core/constants';
import { Ev } from '@/game/core/events';
import { BuffId, ClassId, EnemyType, LootKind, Rarity, Slot, Tier } from '@/game/core/ids';
import { Rng } from '@/game/core/rng';
import { Changed, localDay, RunRules } from '@/game/run-rules';
import { createWorld } from '@/game/sim/create';
import { ChestState, createDirector } from '@/game/sim/director';
import { dropItem } from '@/game/sim/loot';
import { stepWorld } from '@/game/sim/step';
import { createInput } from '@/game/sim/world';
import { dailyReward } from '@/game/systems/daily';
import { generateItem } from '@/game/systems/item-gen';
import { buildArena } from '@/game/systems/levels/arena';
import { buildMourngate } from '@/game/systems/levels/mourngate';
import type { Profile } from '@/game/systems/items';
import { createProfile, selectClass } from '@/game/systems/profile';
import { parseSave } from '@/game/systems/save';
import { createStats } from '@/game/systems/stats';
import { xpForLevel } from '@/game/systems/stats-compute';
import { WAKING } from '@/game/systems/strength';
import { Toast } from '@/game/ui/toasts';

const start = (kind: RunKind = 'campaign', p = createProfile(), more: Partial<RunOptions> = {}) => {
  const level = kind === 'campaign' ? buildMourngate() : buildArena('crypt', { boss: kind === 'bossrush' });
  const w = createWorld(level, createStats(), 1);
  w.director = createDirector(level, kind);
  return { p, w, rules: new RunRules(w, p, { kind, tier: 0, ...more }) };
};
const has = (w: ReturnType<typeof start>['w'], type: number, a?: number): boolean => w.events.items.slice(0, w.events.count).some((e) => e.type === type && (a === undefined || e.a === a));

describe('RunRules', () => {
  it('pays gold and experience once and announces a level', () => {
    const { p, w, rules } = start();
    w.run.gold = 37;
    w.run.xp = xpForLevel(1) + 5;
    expect(rules.settle() & Changed.Stats).toBeTruthy();
    expect([p.gold, p.level, p.xp]).toEqual([37, 2, 5]);
    expect(has(w, Ev.LevelUp, 2)).toBe(true);
    w.events.clear();
    expect(rules.settle()).toBe(Changed.None);
    expect(p.gold).toBe(37);
  });

  it('moves a picked up item into the bag and keeps it readable until the frame is over', () => {
    const { p, w, rules } = start();
    w.lootItems.set(9, generateItem(new Rng(3), 5, Rarity.Rare, undefined, 9));
    w.events.push(Ev.LootPickup, 0, Rarity.Rare, 0, 0, 0, 0, 9, LootKind.Item);
    rules.settle();
    expect(p.inventory.filter(Boolean)).toHaveLength(1);
    expect(w.lootItems.has(9)).toBe(true);
    rules.sweep();
    expect(w.lootItems.has(9)).toBe(false);
  });

  it('writes down which skills he has, in the frame in which one comes back', () => {
    const { p, w, rules } = start();
    expect(rules.settle() & Changed.Profile).toBeFalsy();
    p.strength = w.hero.skills = WAKING;
    rules.settle();
    w.hero.skills |= 1 << Slot.Core;
    expect(rules.settle() & Changed.Profile).toBeTruthy();
    expect(p.strength).toBe(WAKING | (1 << Slot.Core));
  });

  it('tells the sim when the last slot is taken', () => {
    const { p, w, rules } = start();
    for (let i = 1; i < p.inventory.length; i++) p.inventory[i] = generateItem(new Rng(i), 1, Rarity.Common, undefined, i);
    rules.refreshBag();
    expect(w.bagFull).toBe(false);
    w.lootItems.set(1, generateItem(new Rng(3), 5, Rarity.Magic, undefined, 1));
    w.events.push(Ev.LootPickup, 0, Rarity.Magic, 0, 0, 0, 0, 1, LootKind.Item);
    rules.settle();
    expect(w.bagFull).toBe(true);
    expect(has(w, Ev.Toast, Toast.BagFull)).toBe(true);
  });

  it('with one free slot, two finds at the feet of the hero end up in the bag and on the ground, never nowhere', () => {
    const { p, w, rules } = start();
    for (let i = 1; i < p.inventory.length; i++) p.inventory[i] = generateItem(new Rng(i), 1, Rarity.Common, undefined, i);
    rules.refreshBag();
    const names = [Rarity.Rare, Rarity.Legendary].map((r, k) => {
      const it = generateItem(new Rng(9 + k), 5, r, undefined, 0);
      dropItem(w, w.hero.x, w.hero.z, it);
      return it.name;
    });
    w.loot.x.fill(w.hero.x);
    w.loot.z.fill(w.hero.z);
    // Several steps per frame, as after a hitch.
    for (let frame = 0; frame < 12; frame++) {
      for (let k = 0; k < 8; k++) stepWorld(w, createInput(), FIXED_DT);
      rules.settle();
      w.events.clear();
      rules.sweep();
    }
    const bagged = p.inventory.filter((it) => it && names.includes(it.name)).map((it) => it!.name);
    const lying = [...w.lootItems.values()].map((it) => it.name);
    expect(bagged).toHaveLength(1);
    expect([...bagged, ...lying].sort()).toEqual([...names].sort());
    expect(w.loot.used).toBe(1);
  });

  it('lays a find back on the ground when the bag refuses it', () => {
    const { p, w, rules } = start();
    const find = generateItem(new Rng(3), 5, Rarity.Legendary, undefined, 9);
    w.lootItems.set(9, find);
    p.inventory.forEach((_, i) => (p.inventory[i] = generateItem(new Rng(i), 1, Rarity.Common, undefined, i)));
    w.events.push(Ev.LootPickup, 0, Rarity.Legendary, 0, 0, 0, 0, 9, LootKind.Item);
    rules.settle();
    rules.sweep();
    expect([...w.lootItems.values()]).toEqual([find]);
    expect([w.loot.used, rules.items]).toEqual([1, 0]);
  });

  it('counts ash and sigils apart', () => {
    const { p, w, rules } = start();
    w.events.push(Ev.LootPickup, 0, Rarity.Common, 0, 0, 0, 0, 3, LootKind.Material);
    w.events.push(Ev.LootPickup, 0, Rarity.Legendary, 0, 0, 0, 0, 2, LootKind.Material);
    rules.settle();
    expect([p.ash, p.sigils]).toEqual([3, 2]);
  });

  it('opens the next tier for the first boss kill only', () => {
    const { p, w, rules } = start();
    w.events.push(Ev.EnemyDeath, 0, EnemyType.Boss, 0, 0, 0, 0, 0, Tier.Boss);
    rules.settle();
    expect([p.tierUnlocked, rules.unlockedTier]).toEqual([1, 1]);
  });

  it('spends chests and shrines', () => {
    const { w, rules } = start();
    const at = (kind: string): number => w.level.stations.findIndex((s) => s.kind === kind);
    expect(rules.useStation(at('chest'))).toBe(true);
    expect(w.loot.used).toBeGreaterThan(1);
    expect(rules.useStation(at('chest'))).toBe(false);
    w.hero.hp = 1;
    expect(rules.useStation(at('shrine'))).toBe(true);
    expect(w.hero.buffs[BuffId.Shrine]).toBeGreaterThan(20);
    expect(w.hero.hp).toBe(w.stats.maxHp);
  });

  it('ends a campaign at the exit and only after the victory', () => {
    const { w, rules } = start();
    expect(rules.ending(1, true)).toBeNull();
    w.director.victory = 1;
    expect(rules.ending(1, false)).toBeNull();
    expect(rules.ending(1, true)).toMatchObject({ kind: 'campaign', victory: true });
  });

  it('records the longest vigil', () => {
    const { p, w, rules } = start('waves');
    w.director.wave = 6;
    w.director.over = 1;
    expect(rules.ending(1, false)).toBeNull();
    expect(rules.ending(3, false)).toMatchObject({ kind: 'waves', wave: 6, victory: true });
    expect(p.bestWave).toBe(6);
  });

  it('ends the boss rush by itself and does not count the time spent looting', () => {
    const { p, w, rules } = start('bossrush');
    w.director.victory = 1;
    w.run.time = 190;
    w.run.kills = 1;
    rules.settle();
    w.director.chest.state = ChestState.Open;
    w.run.time = 200;
    expect(rules.ending(5, false)).toBeNull();
    expect(rules.ending(5, false)).toMatchObject({ victory: true, time: 190 });
    expect(p.bestBossRush).toBe(190);
  });
});

describe('the history', () => {
  /** Plays a run on `p` to its end: `time` = seconds to the win, 0 = he falls. */
  const played = (p: Profile, kind: RunKind, time: number, more: Partial<RunOptions> = {}, wave = 0): RunSummary => {
    const { w, rules } = start(kind, p, more);
    w.run.kills = 5;
    w.run.time = time || 60;
    w.director.wave = wave;
    w.director[time > 0 ? 'victory' : 'over'] = 1;
    rules.settle();
    w.events.clear();
    w.run.time += 30;
    const end = time > 0 ? rules.ending(0, true) : rules.ending(5, false);
    return end!;
  };

  it('gets one line per run, newest first, and keeps the last twenty', () => {
    const p = createProfile();
    for (let k = 1; k <= HISTORY_SIZE + 3; k++) played(p, 'dungeon', 100 + k);
    expect(p.history).toHaveLength(HISTORY_SIZE);
    expect(p.history[0]).toEqual({ day: localDay(), kind: 'dungeon', tier: 0, classId: 0, victory: true, time: 123, kills: 5, wave: 0, bestHit: 0, daily: false });
    expect(p.history.at(-1)!.time).toBe(104);
  });

  it('notes a run that is left after a kill, and nothing about one without', () => {
    const { p, w, rules } = start('dungeon');
    w.run.time = 12;
    rules.leave();
    expect(p.history).toEqual([]);
    w.run.kills = 1;
    rules.leave();
    expect(p.history).toMatchObject([{ victory: false, time: 12, kills: 1 }]);
  });

  it('names the class that fought, not the one chosen at the title for the next run', () => {
    const { p, w, rules } = start('dungeon');
    w.run.kills = 1;
    w.events.push(Ev.EnemyDeath, 0, EnemyType.Husk);
    rules.settle();
    selectClass(p, ClassId.Rimebinder);
    w.hero.classId = ClassId.Rimebinder;
    rules.leave();
    expect(p.history).toMatchObject([{ classId: ClassId.Penitent }]);
    // Once she has killed something herself, the run is hers.
    rules.settle();
    rules.leave();
    expect(p.history).toMatchObject([{ classId: ClassId.Rimebinder }]);
  });

  it('tells the end screen who won, although he may have changed since', () => {
    const { p, w, rules } = start('dungeon', undefined, { daily: '2027-01-14' });
    w.events.push(Ev.EnemyDeath, 0, EnemyType.Husk);
    w.director.victory = 1;
    rules.settle();
    selectClass(p, ClassId.Rimebinder);
    w.hero.classId = ClassId.Rimebinder;
    expect(rules.ending(1, true)).toMatchObject({ daily: '2027-01-14', victory: true, classId: ClassId.Penitent });
  });

  it('keeps a single line for a run that is noted while the page closes and goes on after all', () => {
    const { p, w, rules } = start('dungeon');
    w.run.kills = 1;
    rules.leave();
    w.run.kills = 9;
    w.director.victory = 1;
    rules.settle();
    rules.ending(0, true);
    expect(p.history).toMatchObject([{ kills: 9, victory: true }]);
  });

  it('compares a win with the best of the same road on the same tier', () => {
    const p = createProfile();
    expect(played(p, 'dungeon', 200)).toMatchObject({ before: { time: 0, wave: 0 }, record: true, time: 200 });
    expect(played(p, 'dungeon', 0)).toMatchObject({ before: { time: 200 }, record: false, victory: false });
    expect(played(p, 'dungeon', 220)).toMatchObject({ before: { time: 200 }, record: false, victory: true });
    expect(played(p, 'dungeon', 150)).toMatchObject({ before: { time: 200 }, record: true });
    expect(played(p, 'dungeon', 190, { tier: 1 })).toMatchObject({ before: { time: 0 }, record: true });
    expect(played(p, 'campaign', 190)).toMatchObject({ before: { time: 0 }, record: true });
    // Far more runs than the history holds do not make it forget.
    for (let k = 0; k < HISTORY_SIZE + 1; k++) played(p, 'waves', 0, {}, 1);
    expect(played(p, 'dungeon', 151)).toMatchObject({ before: { time: 150 }, record: false });
  });

  it('counts a vigil by waves, also when it is left', () => {
    const p = createProfile();
    expect(played(p, 'waves', 0, {}, 4)).toMatchObject({ before: { wave: 0 }, record: true, victory: true, wave: 4 });
    expect(played(p, 'waves', 0, {}, 4)).toMatchObject({ before: { wave: 4 }, record: false, victory: false });
    const { w, rules } = start('waves', p);
    w.run.kills = 80;
    w.director.wave = 7;
    rules.leave();
    expect([p.bestWave, p.bests.waves[0]!.wave]).toEqual([7, 7]);
    expect(played(p, 'waves', 0, {}, 6)).toMatchObject({ before: { wave: 7 }, record: false });
  });

  it('keeps the time of the win while the hero gathers what is left', () => {
    const { w, rules } = start('dungeon');
    w.run.time = 80;
    w.director.victory = 1;
    rules.settle();
    w.run.time = 140;
    rules.settle();
    expect(rules.ending(0, true)).toMatchObject({ time: 80 });
  });

  it('pays the descent of the day at the win, shows it once and compares it with its own day', () => {
    const p = createProfile();
    const { w, rules } = start('dungeon', p, { daily: '2027-01-14' });
    const { ash, sigils } = dailyReward(0);
    w.run.kills = 5;
    w.run.time = 90;
    w.director.victory = 1;
    expect(rules.settle() & Changed.Profile).toBeTruthy();
    const shown = w.events.items.slice(0, w.events.count).filter((e) => e.type === Ev.LootPickup).map((e) => [e.b >= Rarity.Legendary, e.v]);
    expect(shown).toEqual([[false, ash], [true, sigils]]);
    w.events.clear();
    for (let k = 0; k < 3; k++) rules.settle();
    expect([p.ash, p.sigils, w.events.count]).toEqual([ash, sigils, 0]);
    expect(rules.ending(0, true)).toMatchObject({ daily: '2027-01-14', before: { time: 0 }, record: true });
    expect(p.history[0]).toMatchObject({ day: '2027-01-14', daily: true });
    expect(p.bests.dungeon[0]!.time).toBe(0);
    expect(played(p, 'dungeon', 95, { daily: '2027-01-14' })).toMatchObject({ before: { time: 90 }, record: false });
    expect([p.ash, p.sigils]).toEqual([ash, sigils]);
    expect(played(p, 'dungeon', 95, { daily: '2027-01-15' })).toMatchObject({ before: { time: 0 }, record: true });
  });

  it('survives the save, broken lines aside, and learns the bests of an older one', () => {
    const p = createProfile();
    played(p, 'dungeon', 200, { tier: 2 });
    played(p, 'waves', 0, {}, 5);
    const back = parseSave(JSON.stringify(p))!;
    expect([back.history, back.bests]).toEqual([p.history, p.bests]);
    const broken = parseSave(JSON.stringify({ ...p, bests: { dungeon: [null, { time: 'fast', wave: -3 }, { time: 200 }], waves: 'many' } }))!;
    expect(broken.bests.dungeon.map((b) => b.time)).toEqual([0, 0, 200, 0, 0, 0]);
    expect(broken.bests.waves).toEqual(createProfile().bests.waves);
    const { bests: _, ...older } = p;
    const learnt = parseSave(JSON.stringify({ ...older, version: 2, bestWave: 9, bestBossRush: 170 }))!;
    expect([learnt.bests.waves[0]!.wave, learnt.bests.bossrush[0]!.time, learnt.bests.waves[1]!.wave]).toEqual([9, 170, 0]);
  });
});
