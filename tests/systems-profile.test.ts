import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SHAPE, GEAR_HEROES } from '@/contracts/gear';
import { ClassId, Rarity, Slot, type RarityT } from '@/game/core/ids';
import { Rng } from '@/game/core/rng';
import {
  CRAFT, canEnshrine, canReroll, enshrine, enshrineCost, hasRelic, relicsFor, rerollAffix, rerollCost, salvageAll, salvageItem, salvageYield, upgradeCost, upgradeItem,
} from '@/game/systems/crafting';
import { generateItem } from '@/game/systems/item-gen';
import { POWERS } from '@/game/systems/items-powers';
import { EquipSlot, INVENTORY_SIZE, STASH_SIZE, type EquipSlotT, type Item, type Profile } from '@/game/systems/items';
import { PARAGON_LEVEL, PARAGON_SIZE, PARAGON_START, allocateParagon, freeParagonPoints } from '@/game/systems/paragon';
import {
  PROFILE_VERSION, addItem, createProfile, equipItem, gainXp, itemAt, moveFromStash, moveToStash, newcomer, passesFilter, recordBossKill, selectClass, setLootFilter,
  sortItems, takeItem, toggleLock, unequipItem,
} from '@/game/systems/profile';
import { BACKUP_KEY, BROKEN_KEY, SAVE_KEY, createSaveStore, keepsSaves, loadProfile, parseSave, saveProfile, type StorageLike } from '@/game/systems/save';
import { allocateSkill } from '@/game/systems/skill-tree';
import { LEVEL_CAP, computeStats, xpForLevel } from '@/game/systems/stats-compute';
import { createStats } from '@/game/systems/stats';
import { FULL, UNSEEN, WAKING } from '@/game/systems/strength';

const make = (seed: number, rarity: RarityT = Rarity.Rare, slot?: EquipSlotT, classId: number = ClassId.Penitent): Item => generateItem(new Rng(seed), 20, rarity, slot, 0, classId);
const fill = (p: Profile, n = INVENTORY_SIZE): void => {
  for (let i = 0; i < n; i++) expect(addItem(p, make(i + 1, (i % 4) as RarityT))).toBe(true);
};
const everyItem = (p: Profile): Item[] => [...p.inventory, ...p.stash, ...p.equipped.flat()].filter((it): it is Item => it !== null);

describe('a new save', () => {
  it('dresses both heroes as the class choice shows them', () => {
    const p = createProfile();
    GEAR_HEROES.forEach((hero, classId) => {
      const [weapon, helm, armor] = p.equipped[classId]!;
      expect(weapon).toBeTruthy();
      expect({ helm: helm?.base, chest: armor?.base }, hero).toEqual(DEFAULT_SHAPE[hero]);
    });
  });
});

describe('inventory', () => {
  it('fills up, refuses the next item and keeps uids unique', () => {
    const p = createProfile();
    fill(p);
    const extra = make(99);
    expect(addItem(p, extra)).toBe(false);
    expect(p.inventory).not.toContain(extra);
    expect(new Set(everyItem(p).map((it) => it.uid)).size).toBe(everyItem(p).length);
    expect(Math.max(...everyItem(p).map((it) => it.uid))).toBeLessThan(p.nextUid);
  });

  it('swaps gear in place, even with a full bag', () => {
    const p = createProfile();
    fill(p);
    const old = p.equipped[0]![EquipSlot.Weapon]!;
    p.inventory[5] = make(3, Rarity.Rare, EquipSlot.Weapon);
    const next = p.inventory[5];
    expect(equipItem(p, 5)).toBe(true);
    expect(p.equipped[0]![EquipSlot.Weapon]).toBe(next);
    expect(p.inventory[5]).toBe(old);
    expect(unequipItem(p, EquipSlot.Weapon)).toBe(false);
    expect(p.equipped[0]![EquipSlot.Weapon]).toBe(next);
  });

  it('refuses weapons of the other class and keeps gear per class', () => {
    const p = createProfile();
    p.inventory[0] = make(1, Rarity.Rare, EquipSlot.Weapon, ClassId.Rimebinder);
    p.inventory[0].base = 'staff_rime';
    expect(equipItem(p, 0)).toBe(false);
    const before = p.equipped[0]!.slice();
    expect(selectClass(p, ClassId.Rimebinder)).toBe(true);
    expect(equipItem(p, 0)).toBe(true);
    expect(p.equipped[0]).toEqual(before);
    for (const bad of [ClassId.Rimebinder, 2, -1, 0.5]) expect(selectClass(p, bad)).toBe(false);
  });

  it('moves items to the stash and back without losing any', () => {
    const p = createProfile();
    fill(p);
    const total = everyItem(p).length;
    for (let i = 0; i < INVENTORY_SIZE; i++) expect(moveToStash(p, i)).toBe(true);
    expect(moveToStash(p, 0)).toBe(false);
    fill(p);
    for (let i = 0; i < STASH_SIZE - INVENTORY_SIZE; i++) expect(moveToStash(p, i)).toBe(true);
    expect(moveToStash(p, INVENTORY_SIZE - 1)).toBe(false);
    expect(moveFromStash(p, 0)).toBe(true);
    expect(everyItem(p)).toHaveLength(total + INVENTORY_SIZE);
  });

  it('protects locked items from dropping and salvage', () => {
    const p = createProfile();
    fill(p, 2);
    expect(toggleLock(p, { where: 'inventory', index: 0 })).toBe(true);
    expect(toggleLock(p, { where: 'inventory', index: 30 })).toBe(false);
    expect(takeItem(p, 0)).toBeNull();
    expect(salvageItem(p, 0)).toBe(false);
    expect(salvageAll(p, Rarity.Unique)).toBe(1);
    expect(p.inventory[0]).not.toBeNull();
    toggleLock(p, { where: 'inventory', index: 0 });
    expect(takeItem(p, 0)).not.toBeNull();
    expect(takeItem(p, 0)).toBeNull();
    for (const index of [-1, 999, 0.5]) expect(takeItem(p, index)).toBeNull();
  });

  it('sorts by rarity and closes the gaps', () => {
    const p = createProfile();
    for (const i of [2, 7, 8, 20, 32]) p.inventory[i] = { ...make(i, (i % 5) as RarityT), uid: i };
    sortItems(p.inventory);
    expect(p.inventory).toHaveLength(INVENTORY_SIZE);
    expect(p.inventory.findIndex((it) => it === null)).toBe(5);
    const rarities = p.inventory.slice(0, 5).map((it) => it!.rarity);
    expect(rarities).toEqual([...rarities].sort((a, b) => b - a));
  });

  it('filters loot but never legendary items', () => {
    const p = createProfile();
    setLootFilter(p, 99);
    expect(passesFilter(p, Rarity.Legendary)).toBe(true);
    expect(passesFilter(p, Rarity.Rare)).toBe(false);
    setLootFilter(p, -4);
    expect(passesFilter(p, Rarity.Common)).toBe(true);
  });
});

describe('experience', () => {
  it('carries the rest over and can gain several levels at once', () => {
    const p = createProfile();
    expect(gainXp(p, xpForLevel(1) - 1)).toBe(0);
    expect(gainXp(p, 1 + xpForLevel(2) + 7)).toBe(2);
    expect(p).toMatchObject({ level: 3, xp: 7 });
    for (const bad of [-50, Number.NaN, Number.POSITIVE_INFINITY]) expect(gainXp(p, bad)).toBe(0);
    expect(p).toMatchObject({ level: 3, xp: 7 });
  });

  it('earns paragon points from level 20, past the cap and from bosses', () => {
    const p = createProfile();
    while (p.level < PARAGON_LEVEL - 1) gainXp(p, xpForLevel(p.level));
    expect(recordBossKill(p, 0)).toBe(true);
    expect(p.paragonPoints).toBe(0);
    while (p.level < LEVEL_CAP) gainXp(p, xpForLevel(p.level));
    expect(p.paragonPoints).toBe(LEVEL_CAP - PARAGON_LEVEL + 1);
    expect(gainXp(p, xpForLevel(LEVEL_CAP) * 2)).toBe(0);
    expect(p.level).toBe(LEVEL_CAP);
    expect(p.paragonPoints).toBe(LEVEL_CAP - PARAGON_LEVEL + 3);
    expect(recordBossKill(p, 0)).toBe(false);
    expect(p.paragonPoints).toBe(LEVEL_CAP - PARAGON_LEVEL + 4);
    expect(p.tierUnlocked).toBe(1);
  });
});

describe('smith', () => {
  const rich = (): Profile => Object.assign(createProfile(), { gold: 1e9, ash: 1e6, sigils: 1e3 });
  const ref = { where: 'inventory', index: 0 } as const;

  it('pays more for better items and gives part of the upgrade ash back', () => {
    const yields = ([0, 1, 2, 3, 4] as RarityT[]).map((r) => salvageYield({ ...make(1), rarity: r }).ash);
    expect(yields).toEqual([...yields].sort((a, b) => a - b));
    expect(new Set(yields).size).toBe(5);
    const it = make(1);
    expect(salvageYield({ ...it, upgraded: 3 }).ash).toBeGreaterThan(salvageYield(it).ash);
    expect(salvageYield(make(1, Rarity.Legendary)).sigils).toBe(1);
  });

  it('never makes salvage worth more than what was paid', () => {
    for (let r = 0; r < 5; r++) {
      const p = rich();
      p.inventory[0] = make(4, r as RarityT);
      const plain = salvageYield(p.inventory[0]);
      const start = { ash: p.ash, sigils: p.sigils };
      for (let n = 0; n < CRAFT.maxUpgrade; n++) expect(upgradeItem(p, ref)).toBe(true);
      expect(salvageItem(p, 0)).toBe(true);
      expect(p.ash - start.ash).toBeLessThan(plain.ash);
      expect(p.sigils - start.sigils).toBeLessThan(plain.sigils + 1);
    }
  });

  it('upgrades up to the limit, dearer each time, and makes the item stronger', () => {
    const p = rich();
    const out = createStats();
    let gold = 0;
    let damage = 0;
    const weapon = { where: 'equipped', index: EquipSlot.Weapon } as const;
    for (let n = 0; n < CRAFT.maxUpgrade; n++) {
      const price = upgradeCost(itemAt(p, weapon)!);
      expect(price.gold).toBeGreaterThan(gold);
      expect(price.sigils > 0).toBe(n + 1 >= CRAFT.sigilsFromUpgrade);
      gold = price.gold;
      expect(upgradeItem(p, weapon)).toBe(true);
      computeStats(p, out);
      expect(out.damageMin).toBeGreaterThan(damage);
      damage = out.damageMin;
    }
    expect(upgradeItem(p, weapon)).toBe(false);
  });

  it('changes nothing when the hero cannot pay', () => {
    const p = createProfile();
    p.inventory[0] = make(2);
    const price = rerollCost(p.inventory[0]);
    Object.assign(p, { gold: price.gold - 1, ash: price.ash });
    const copy = structuredClone(p);
    expect(rerollAffix(p, ref, 0, new Rng(1))).toBe(false);
    expect(upgradeItem({ ...p, gold: 0 }, ref)).toBe(false);
    expect(p).toEqual(copy);
    p.gold++;
    expect(rerollAffix(p, ref, 0, new Rng(1))).toBe(true);
    expect(p).toMatchObject({ gold: 0, ash: 0 });
  });

  it('rerolls one affix only, without repeating a stat, and binds the item to it', () => {
    const p = rich();
    const stats = new Set<string>();
    for (let seed = 1; seed < 60; seed++) {
      p.inventory[0] = make(seed);
      const it = p.inventory[0];
      const others = structuredClone(it.affixes.filter((_, i) => i !== 1));
      for (let n = 0; n < 5; n++) expect(rerollAffix(p, ref, 1, new Rng(seed * 100 + n))).toBe(true);
      expect(it.affixes.filter((_, i) => i !== 1)).toEqual(others);
      expect(new Set(it.affixes.map((a) => a.stat)).size).toBe(it.affixes.length);
      stats.add(it.affixes[1]!.stat);
      expect(canReroll(it, 0)).toBe(false);
      expect(rerollAffix(p, ref, 0, new Rng(1))).toBe(false);
      expect(rerollAffix(p, ref, 9, new Rng(1))).toBe(false);
    }
    expect(stats.size).toBeGreaterThan(8);
    p.inventory[0] = make(1, Rarity.Unique);
    expect(rerollAffix(p, ref, 0, new Rng(1))).toBe(false);
    p.inventory[0] = null;
    expect(rerollAffix(p, ref, 0, new Rng(1))).toBe(false);
  });
});

describe('relics', () => {
  const ALL = 2 ** POWERS.length - 1;
  const rich = (relics = 0): Profile => Object.assign(createProfile(), { gold: 1e9, ash: 1e6, sigils: 1e3, relics });
  const ref = { where: 'inventory', index: 0 } as const;

  it('keeps the power of every legendary and unique item that is broken, and nothing of the others', () => {
    const p = rich();
    for (const rarity of [Rarity.Common, Rarity.Magic, Rarity.Rare]) {
      p.inventory[0] = make(3, rarity);
      expect(salvageItem(p, 0)).toBe(true);
    }
    expect(p.relics).toBe(0);
    let want = 0;
    for (let seed = 1; seed < 80; seed++) {
      const it = make(seed, seed % 5 === 0 ? Rarity.Unique : Rarity.Legendary, undefined, seed % 2);
      p.inventory[0] = it;
      want |= 1 << it.power;
      expect(salvageAll(p, Rarity.Unique)).toBe(1);
      expect(p.relics).toBe(want);
    }
    expect(p.relics, 'all but those of a great enemy').toBe(POWERS.reduce((bits, q, i) => bits | (q.from === undefined ? 1 << i : 0), 0));
  });

  it('keeps nothing of a locked item, which is not broken', () => {
    const p = rich();
    p.inventory[0] = { ...make(1, Rarity.Legendary), locked: true };
    expect(salvageItem(p, 0)).toBe(false);
    expect(p.relics).toBe(0);
  });

  it('sets a kept relic into a rare item, which becomes legendary and works when worn', () => {
    const p = rich(ALL);
    const it = make(7, Rarity.Rare, EquipSlot.Ring);
    const { affixes, implicit, uid } = structuredClone(it);
    p.inventory[0] = it;
    const power = relicsFor(it, p.classId)[0]!;
    expect(enshrine(p, ref, power)).toBe(true);
    expect(it).toMatchObject({ rarity: Rarity.Legendary, power, affixes, implicit, uid });
    expect(it.name.startsWith(POWERS[power]!.title)).toBe(true);
    expect(hasRelic(p, power), 'the smith keeps it').toBe(true);
    expect(equipItem(p, 0)).toBe(true);
    const out = createStats();
    computeStats(p, out);
    expect(out.powers).toBe(1 << power);
  });

  it('gives only powers that the item could have dropped with, here or from a great enemy', () => {
    for (let slot = 0; slot < 5; slot++) {
      for (const classId of [ClassId.Penitent, ClassId.Rimebinder]) {
        const p = Object.assign(rich(ALL), { classId });
        const dropped = new Set<number>();
        for (let seed = 1; seed < 250; seed++) dropped.add(make(seed, Rarity.Legendary, slot as EquipSlotT, classId).power);
        POWERS.forEach((q, i) => { if (q.from !== undefined && q.slots.includes(slot as EquipSlotT)) dropped.add(i); });
        const it = make(5, Rarity.Rare, slot as EquipSlotT, classId);
        expect([...relicsFor(it, classId)].sort()).toEqual([...dropped].sort());
        for (let power = -1; power <= POWERS.length; power++) expect(canEnshrine(p, it, power), `slot ${slot}, power ${power}`).toBe(dropped.has(power));
      }
    }
  });

  it('refuses what is not kept, what is already there, and items that take no relic, without taking a coin', () => {
    const p = rich(ALL);
    const refused = (it: Item | null, power: number): void => {
      p.inventory[0] = it;
      const copy = structuredClone(p);
      expect(enshrine(p, ref, power)).toBe(false);
      expect(p).toEqual(copy);
    };
    const legend = make(9, Rarity.Legendary, EquipSlot.Amulet);
    refused(legend, legend.power);
    for (const rarity of [Rarity.Common, Rarity.Magic, Rarity.Unique]) refused(make(9, rarity, EquipSlot.Amulet), 0);
    refused(null, 0);
    p.relics = 0;
    const rare = make(9, Rarity.Rare, EquipSlot.Amulet);
    refused(rare, 0);
    Object.assign(p, enshrineCost(rare), { relics: ALL });
    p.sigils--;
    refused(rare, 0);
    p.sigils++;
    expect(enshrine(p, ref, 0)).toBe(true);
    expect([p.gold, p.ash, p.sigils]).toEqual([0, 0, 0]);
  });

  it('is never a way to make ash or sigils', () => {
    for (const [ilvl, tempered] of [[1, 0], [1, 5], [20, 0], [30, 5], [60, 3], [60, 5]] as const) {
      for (const rarity of [Rarity.Rare, Rarity.Legendary]) {
        const p = rich(ALL);
        const it = generateItem(new Rng(3), ilvl, rarity, EquipSlot.Amulet, 1, p.classId);
        it.upgraded = tempered;
        const plain = salvageYield(it);
        const start = { ash: p.ash, sigils: p.sigils };
        p.inventory[0] = it;
        expect(enshrine(p, ref, relicsFor(it, p.classId).find((x) => x !== it.power)!)).toBe(true);
        expect(salvageItem(p, 0)).toBe(true);
        expect(p.ash - start.ash).toBeLessThan(plain.ash);
        expect(p.sigils - start.sigils).toBeLessThan(plain.sigils);
      }
    }
  });

  it('costs the same whether an item is tempered before or after', () => {
    for (const ilvl of [1, 30, 60]) {
      const spent = [true, false].map((first) => {
        const p = rich(ALL);
        const start = { gold: p.gold, ash: p.ash, sigils: p.sigils };
        const it = generateItem(new Rng(3), ilvl, Rarity.Rare, EquipSlot.Amulet, 1, p.classId);
        p.inventory[0] = it;
        const set = (): void => expect(enshrine(p, ref, relicsFor(it, p.classId)[0]!)).toBe(true);
        if (first) set();
        for (let n = 0; n < CRAFT.maxUpgrade; n++) expect(upgradeItem(p, ref)).toBe(true);
        if (!first) set();
        return { gold: start.gold - p.gold, ash: start.ash - p.ash, sigils: start.sigils - p.sigils };
      });
      expect(spent[0]).toEqual(spent[1]);
    }
  });

  it('survives a save, and a save from before there were relics or with nonsense in it still loads', () => {
    const p = rich(0b1010000101);
    expect(parseSave(JSON.stringify(p))!.relics).toBe(0b1010000101);
    for (const [value, want] of [[undefined, 0], ['x', 0], [-4, 0], [2 ** POWERS.length, 0], [2 ** POWERS.length + 1, 1], [3.7, 3]] as const) {
      expect(parseSave(JSON.stringify({ ...p, relics: value }))!.relics, String(value)).toBe(want);
    }
  });
});

class FakeStorage implements StorageLike {
  readonly data = new Map<string, string>();
  full = false;
  blocked = false;
  getItem(key: string): string | null {
    if (this.blocked) throw new Error('SecurityError');
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    if (this.full || this.blocked) throw new Error('QuotaExceededError');
    this.data.set(key, value);
  }
  removeItem(key: string): void {
    if (this.blocked) throw new Error('SecurityError');
    this.data.delete(key);
  }
}

/** A profile that uses every part of the save. */
function lived(): Profile {
  const p = createProfile('Ansel');
  Object.assign(p, { level: 32, xp: 55, gold: 1234, ash: 9, sigils: 2, relics: 5, tier: 1, tierUnlocked: 2, paragonPoints: 14, bestWave: 12, bestBossRush: 301.5, lootFilter: 1 });
  fill(p, 9);
  addItem(p, make(50, Rarity.Legendary, EquipSlot.Ring));
  expect(equipItem(p, 9)).toBe(true);
  moveToStash(p, 1);
  toggleLock(p, { where: 'inventory', index: 3 });
  for (const id of ['basic', 'thirdHitWave', 'scarTissue', 'core']) allocateSkill(p, id);
  allocateParagon(p, PARAGON_START - PARAGON_SIZE);
  p.settings.shake = 0.3;
  p.settings.quality = 'low';
  p.settings.attackStays = p.settings.namesStay = true;
  Object.assign(p.settings, { gameSpeed: 0.8, damageTaken: 0.55, selfPotion: true, aimLeans: true });
  p.settings.keys = { guard: 'Digit1' };
  p.settings.pad = { guard: 'L3', core: '' };
  return p;
}

describe('save', () => {
  it('brings everything back exactly', () => {
    const storage = new FakeStorage();
    const p = lived();
    expect(createSaveStore(storage).save(p)).toBe(true);
    expect(createSaveStore(storage).load()).toEqual(p);
  });

  it('starts fresh without a save', () => {
    expect(createSaveStore(new FakeStorage()).load()).toEqual(newcomer());
    // The night is still to come. Everywhere else a new profile is that of a whole hero: bots, tests and tools.
    expect([newcomer().strength, createProfile().strength]).toEqual([UNSEEN, FULL]);
  });

  it('falls back to the last good save and keeps the broken one', () => {
    const storage = new FakeStorage();
    const p = lived();
    createSaveStore(storage).save(p);
    createSaveStore(storage).load();
    const torn = JSON.stringify(p).slice(0, 700);
    for (const text of [torn, '', 'null', '[]', '42', '{}', '{"version":"x"}', '{"version":0}']) {
      storage.data.set(SAVE_KEY, text);
      expect(createSaveStore(storage).load(), text).toEqual(p);
      expect(storage.data.get(BROKEN_KEY)).toBe(text);
    }
    storage.data.set(BACKUP_KEY, torn);
    expect(createSaveStore(storage).load()).toEqual(createProfile());
  });

  it('keeps the newest progress in memory when the storage is full, blocked or missing', () => {
    const full = new FakeStorage();
    const store = createSaveStore(full);
    const p = lived();
    store.save(p);
    full.full = true;
    p.gold = 777;
    expect(store.save(p)).toBe(false);
    expect(store.load().gold).toBe(777);
    full.full = false;
    p.gold = 888;
    expect(store.save(p)).toBe(true);
    expect(createSaveStore(full).load().gold).toBe(888);

    const blocked = new FakeStorage();
    blocked.blocked = true;
    for (const storage of [blocked, null]) {
      const memory = createSaveStore(storage);
      expect(memory.load()).toEqual(newcomer());
      expect(memory.save(p)).toBe(false);
      expect(memory.load()).toEqual(p);
      memory.clear();
      expect(memory.load()).toEqual(newcomer());
    }
  });

  it('knows whether the browser keeps anything, and leaves no trace of the question', () => {
    const storage = new FakeStorage();
    vi.stubGlobal('localStorage', storage);
    expect([keepsSaves(), storage.data.size]).toEqual([true, 0]);
    storage.full = true;
    expect(keepsSaves()).toBe(false);
    vi.stubGlobal('localStorage', null);
    expect(keepsSaves()).toBe(false);
    vi.unstubAllGlobals();
  });

  it('clears every key', () => {
    const storage = new FakeStorage();
    const store = createSaveStore(storage);
    store.save(lived());
    store.load();
    store.clear();
    expect(storage.data.size).toBe(0);
  });

  it('migrates version 1, which knew a single build', () => {
    const p = lived();
    p.classId = ClassId.Rimebinder;
    const old = { ...p, version: 1, equipped: p.equipped[0]!.map((it) => (it?.slot === EquipSlot.Weapon ? { ...it, base: 'mace_nail' } : it)), skills: { basic: 2 }, paragon: [PARAGON_START - PARAGON_SIZE] };
    const loaded = parseSave(JSON.stringify(old))!;
    expect(loaded.version).toBe(PROFILE_VERSION);
    expect(loaded.gold).toBe(p.gold);
    expect(loaded.equipped[ClassId.Rimebinder]![EquipSlot.Weapon]!.base).toBe('mace_nail');
    expect(loaded.skills).toEqual([{}, { basic: 2 }]);
    expect(loaded.paragon).toEqual([[], [PARAGON_START - PARAGON_SIZE]]);
    computeStats(loaded, createStats());
  });

  it('never takes a skill from somebody who has played before', () => {
    const fresh = createProfile();
    const strengthOf = (strength: unknown, over: Partial<Profile> = {}): number => parseSave(JSON.stringify({ ...fresh, ...over, strength }))!.strength;
    // From before there was such a thing, and everything that cannot be meant.
    for (const v of [undefined, null, 'all', '193', -1, 256, 193.5, FULL]) expect(strengthOf(v), String(v)).toBe(FULL);
    // Half way: what the file says, and never without what nobody can take from him.
    expect(strengthOf(WAKING)).toBe(WAKING);
    expect(strengthOf(WAKING | (1 << Slot.Core), { level: 3, history: lived().history })).toBe(WAKING | (1 << Slot.Core));
    expect(strengthOf(1 << Slot.Core)).toBe(WAKING | (1 << Slot.Core));
    // Somebody who closed the page before the bell rang sees the night again.
    expect(strengthOf(UNSEEN)).toBe(UNSEEN);
    expect(strengthOf(0, { level: 2 })).toBe(FULL);
    const run = { day: '2027-01-02', kind: 'campaign', tier: 0, classId: 0, victory: false, time: 60, kills: 9, wave: 0, bestHit: 40, daily: false } as const;
    expect(strengthOf(0, { history: [run] })).toBe(FULL);
  });

  it('repairs hostile fields one by one', () => {
    const p = lived();
    const good = everyItem(p).length;
    const bad = JSON.parse(JSON.stringify(p)) as Record<string, unknown> & Profile;
    Object.assign(bad, { gold: 'lots', level: 9000, xp: -5, tier: 5, classId: 7, lootFilter: null, paragonPoints: 1e99, settings: { master: 40, quality: 'ultra', muted: 'yes', gameSpeed: 0.1, damageTaken: -3, selfPotion: 1, aimLeans: 'on', keys: { guard: 'F5' }, pad: { guard: 'Start' }, padPrint: 'toString' } });
    bad.inventory[1] = { ...bad.inventory[0]!, base: 'excalibur' };
    bad.inventory[2] = { ...bad.inventory[0]!, implicit: null as unknown as number };
    bad.inventory[4] = { ...bad.inventory[0]!, affixes: [{ stat: 'constructor' as 'armor', value: 5, roll: 1 }, { stat: 'armor', value: 5, roll: 9 }, { stat: 'armor', value: 6, roll: 1 }] };
    bad.equipped[0]![EquipSlot.Helm] = bad.equipped[0]![EquipSlot.Weapon]!;
    bad.skills[0] = { ultimate: 5 };
    bad.paragon[0] = [3, 4];
    const fixed = parseSave(JSON.stringify(bad))!;
    expect(fixed).toMatchObject({ gold: 0, level: LEVEL_CAP, xp: 0, classId: 1, lootFilter: 0, tierUnlocked: 2, tier: 2, sigils: 2 });
    expect(fixed.settings).toMatchObject({ master: 1, quality: 'auto', muted: false, shake: 1, attackStays: false, namesStay: false, gameSpeed: 0.7, damageTaken: 0.4, selfPotion: false, aimLeans: false, keys: {}, pad: {}, padPrint: 'auto' });
    expect(fixed.inventory[1]).toBeNull();
    expect(fixed.inventory[2]).toBeNull();
    expect(fixed.inventory[4]!.affixes).toEqual([{ stat: 'armor', value: 5, roll: 1 }]);
    expect(fixed.equipped[0]![EquipSlot.Helm]).toBeNull();
    expect(fixed.skills[0]).toEqual({});
    expect(fixed.paragon[0]).toEqual([]);
    const uids = everyItem(fixed).map((it) => it.uid);
    expect(uids.length).toBeGreaterThan(good - 5);
    expect(new Set(uids).size).toBe(uids.length);
    expect(fixed.nextUid).toBeGreaterThan(Math.max(...uids));
    expect(freeParagonPoints(fixed)).toBeGreaterThanOrEqual(0);
    const out = createStats();
    for (const classId of [0, 1]) {
      computeStats({ ...fixed, classId }, out);
      expect(Number.isFinite(out.damageMax + out.maxHp + out.damageReduction)).toBe(true);
    }
  });

  it('never throws from the default store, whatever the runtime offers', () => {
    const p = createProfile();
    p.gold = 5;
    expect(() => saveProfile(p)).not.toThrow();
    expect(loadProfile().gold).toBe(5);
  });
});
