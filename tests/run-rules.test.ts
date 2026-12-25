import { describe, expect, it } from 'vitest';
import type { RunKind } from '@/game/api';
import { FIXED_DT } from '@/game/core/constants';
import { Ev } from '@/game/core/events';
import { BuffId, EnemyType, LootKind, Rarity, Tier } from '@/game/core/ids';
import { Rng } from '@/game/core/rng';
import { Changed, RunRules } from '@/game/run-rules';
import { createWorld } from '@/game/sim/create';
import { ChestState, createDirector } from '@/game/sim/director';
import { dropItem } from '@/game/sim/loot';
import { stepWorld } from '@/game/sim/step';
import { createInput } from '@/game/sim/world';
import { generateItem } from '@/game/systems/item-gen';
import { buildArena } from '@/game/systems/levels/arena';
import { buildMourngate } from '@/game/systems/levels/mourngate';
import { createProfile } from '@/game/systems/profile';
import { createStats } from '@/game/systems/stats';
import { xpForLevel } from '@/game/systems/stats-compute';
import { Toast } from '@/game/ui/toasts';

const start = (kind: RunKind = 'campaign') => {
  const p = createProfile();
  const level = kind === 'campaign' ? buildMourngate() : buildArena('crypt', { boss: kind === 'bossrush' });
  const w = createWorld(level, createStats(), 1);
  w.director = createDirector(level, kind);
  return { p, w, rules: new RunRules(w, p, { kind, tier: 0 }) };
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
    w.director.chest.state = ChestState.Open;
    w.run.time = 200;
    expect(rules.ending(5, false)).toBeNull();
    expect(rules.ending(5, false)).toMatchObject({ victory: true });
    expect(p.bestBossRush).toBe(190);
  });
});
