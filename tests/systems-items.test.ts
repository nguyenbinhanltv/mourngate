import { describe, expect, it } from 'vitest';
import { ClassId, EnemyType, Rarity, type RarityT } from '@/game/core/ids';
import { Rng } from '@/game/core/rng';
import { LEGENDARY } from '@/game/sim/tuning';
import { AFFIXES, ANY_CLASS, BASES, POWERS, UNIQUES, affixOf, affixValueAt, baseOf, generateItem, bearing, plainItem, rollRarity, shownName, statText, uniqueOf } from '@/game/systems/item-gen';
import { LegendaryPower } from '@/game/systems/items-powers';
import { EQUIP_SLOT_COUNT, type EquipSlotT, type Item } from '@/game/systems/items';
import { createProfile } from '@/game/systems/profile';
import { computeStats } from '@/game/systems/stats-compute';
import { createStats, type HeroStats } from '@/game/systems/stats';

const ICONS = [
  ['greatsword', 'flail_censer', 'warhammer', 'falchion', 'staff_rime', 'orb_umbral', 'scythe_choir', 'mace_nail'],
  ['greathelm', 'hood_votive', 'crown_nails', 'mask_wax', 'sallet', 'coif'],
  ['plate_penitent', 'robe_mourner', 'hauberk', 'cuirass_bell', 'mantle_frost', 'rags_saint'],
  ['ring_iron', 'ring_signet', 'ring_bone', 'ring_ember', 'ring_frost', 'ring_nail'],
  ['amulet_bell', 'amulet_tooth', 'amulet_reliquary', 'amulet_wax', 'amulet_star', 'amulet_key'],
];
const RARITIES = Object.values(Rarity);

/** A few thousand items over every rarity, slot, class and item level. */
function sample(): Item[] {
  const rng = new Rng(77);
  const items: Item[] = [];
  for (let i = 0; i < 4000; i++) {
    const slot = i % 7 < EQUIP_SLOT_COUNT ? ((i % 7) as EquipSlotT) : undefined;
    items.push(generateItem(rng, 1 + (i % 75), RARITIES[i % 5]!, slot, i + 1, (i % 3) - 1));
  }
  return items;
}

describe('item bases', () => {
  it('uses exactly the icon names, in their slots', () => {
    ICONS.forEach((ids, slot) => expect(BASES.filter((b) => b.slot === slot).map((b) => b.id).sort()).toEqual([...ids].sort()));
  });

  it('gives weapons to the right class', () => {
    const owner = (id: string): number => baseOf(id)!.classId;
    for (const id of ['greatsword', 'flail_censer', 'warhammer', 'falchion']) expect(owner(id)).toBe(ClassId.Penitent);
    for (const id of ['staff_rime', 'orb_umbral', 'scythe_choir']) expect(owner(id)).toBe(ClassId.Rimebinder);
    expect(owner('mace_nail')).toBe(ANY_CLASS);
  });
});

describe('generateItem', () => {
  const items = sample();

  it('keeps the affix count of each rarity and never repeats a stat', () => {
    const range: Record<number, [number, number]> = { 0: [0, 1], 1: [1, 2], 2: [3, 4], 3: [4, 4], 4: [5, 5] };
    const seen = new Set<string>();
    for (const it of items) {
      const [lo, hi] = range[it.rarity]!;
      expect(it.affixes.length).toBeGreaterThanOrEqual(lo);
      expect(it.affixes.length).toBeLessThanOrEqual(hi);
      expect(new Set(it.affixes.map((a) => a.stat)).size).toBe(it.affixes.length);
      seen.add(`${it.rarity}:${it.affixes.length}`);
    }
    // Both ends of every range really occur.
    expect([...seen].sort()).toEqual(['0:0', '0:1', '1:1', '1:2', '2:3', '2:4', '3:4', '4:5']);
  });

  it('rolls every affix inside its range and only where it is allowed', () => {
    const wrong = items.flatMap((it) =>
      it.affixes.filter((a) => {
        const def = affixOf(a.stat)!;
        const inRange = a.value > 0 && a.value >= affixValueAt(def, it.ilvl, 0) && a.value <= affixValueAt(def, it.ilvl, 1);
        return !inRange || (it.rarity !== Rarity.Unique && def.weights[it.slot] <= 0);
      }),
    );
    expect(wrong).toEqual([]);
    expect(items.every((it) => it.implicit > 0)).toBe(true);
  });

  it('gives powers to legendary and unique items only, from the pool of the slot', () => {
    for (const it of items) {
      if (it.rarity < Rarity.Legendary) expect(it.power).toBe(-1);
      else expect(POWERS[it.power]).toBeDefined();
      if (it.rarity === Rarity.Legendary) expect(POWERS[it.power]!.slots).toContain(it.slot);
    }
  });

  it('respects the requested slot and class, including damage types', () => {
    const rng = new Rng(5);
    for (let i = 0; i < 1500; i++) {
      const classId = i % 2;
      const slot = (i % EQUIP_SLOT_COUNT) as EquipSlotT;
      const it = generateItem(rng, 30, RARITIES[i % 5]!, slot, i, classId);
      expect(it.slot).toBe(slot);
      expect([ANY_CLASS, classId]).toContain(baseOf(it.base)!.classId);
      expect(it.rarity !== Rarity.Unique && it.affixes.some((a) => affixOf(a.stat)!.notFor === classId)).toBe(false);
    }
  });

  it('names everything readably', () => {
    expect(items.filter((it) => /undefined|null|^\s*$/.test(it.name) || it.name.length > 45).map((it) => it.name)).toEqual([]);
    const lines = items.flatMap((it) => it.affixes.map((a) => statText(a.stat, a.value)));
    expect(lines.filter((line) => !/^\+[\d,.]+%? [A-Z]/.test(line))).toEqual([]);
    expect(new Set(items.map((it) => it.name)).size).toBeGreaterThan(900);
  });

  it('is deterministic', () => {
    expect(sample()).toEqual(items);
  });

  it('grows with item level', () => {
    const at = (ilvl: number): Item => generateItem(new Rng(9), ilvl, Rarity.Rare, 0, 1, ClassId.Penitent);
    expect(at(50).implicit).toBeGreaterThan(at(25).implicit * 4);
    expect(at(25).implicit).toBeGreaterThan(at(1).implicit * 4);
  });

  it('survives silly item levels', () => {
    for (const ilvl of [-5, 0, 0.4]) expect(generateItem(new Rng(1), ilvl, Rarity.Rare, undefined, 1).ilvl).toBe(1);
  });
});

describe('rarity', () => {
  const share = (luck: number): number[] => {
    const rng = new Rng(3);
    const counts = [0, 0, 0, 0, 0];
    for (let i = 0; i < 60000; i++) counts[rollRarity(rng, luck)]!++;
    return counts.map((c) => c / 60000);
  };

  it('drops mostly common and magic items at luck 0', () => {
    const s = share(0);
    expect(s[0]! + s[1]!).toBeGreaterThan(0.75);
    expect(s[3]!).toBeGreaterThan(0.01);
    expect(s[3]!).toBeLessThan(0.05);
    expect(s[4]!).toBeGreaterThan(0);
    expect(s[4]!).toBeLessThan(s[3]! / 2);
  });

  it('raises legendary chances with luck and ignores bad input', () => {
    expect(share(2)[3]!).toBeGreaterThan(share(0)[3]! * 1.8);
    expect(share(-4)).toEqual(share(0));
  });
});

describe('uniques', () => {
  it('has six with a fixed identity', () => {
    expect(UNIQUES).toHaveLength(6);
    for (const u of UNIQUES) {
      const b = baseOf(u.base)!;
      const found = [1, 2, 3, 4, 5, 6, 7, 8].map((seed) => generateItem(new Rng(seed), 40, Rarity.Unique, b.slot, 1, b.classId)).filter((it) => it.base === u.base);
      expect(found.length).toBeGreaterThan(0);
      for (const it of found) {
        expect(it.name).toBe(u.name);
        expect(it.power).toBe(u.power);
        expect(it.affixes.map((a) => a.stat)).toEqual(u.stats);
        expect(uniqueOf(it)).toBe(u);
      }
    }
  });
});

describe('legendary powers', () => {
  it('keeps the bit order the sim and save games rely on', () => {
    const order = ['cinderWake', 'tollingBlow', 'bloodCandle', 'shackledSaint', 'hollowCrown', 'graveEcho', 'lastRites', 'brokenVow', 'winterHeart', 'pilgrimStride', 'lastMeasure'];
    expect(POWERS.map((p) => p.id)).toEqual(order);
    order.forEach((id, i) => expect(LegendaryPower[id as keyof typeof LegendaryPower]).toBe(1 << i));
    expect(Object.keys(LEGENDARY)).toEqual(order);
  });

  it('can roll every power a class can use, and only those, and sets its bit when worn', () => {
    const all = ((1 << POWERS.length) - 1) & ~LegendaryPower.lastMeasure;
    for (const [classId, useful] of [[ClassId.Penitent, all & ~LegendaryPower.winterHeart], [ClassId.Rimebinder, all]] as const) {
      const rng = new Rng(11);
      const p = createProfile();
      p.classId = classId;
      const out = createStats();
      let bits = 0;
      for (let i = 0; i < 600; i++) {
        const it = generateItem(rng, 20, Rarity.Legendary as RarityT, undefined, i, classId);
        p.equipped[classId] = [null, null, null, null, null];
        p.equipped[classId]![it.slot] = it;
        computeStats(p, out);
        expect(out.powers).toBe(1 << it.power);
        bits |= out.powers;
      }
      expect(bits, `class ${classId}`).toBe(useful);
    }
    // A weapon that only the Penitent can wear follows the same rule, whoever finds it.
    const rng = new Rng(4);
    const maces = Array.from({ length: 400 }, (_, i) => generateItem(rng, 20, Rarity.Legendary as RarityT, 0, i)).filter((it) => baseOf(it.base)!.classId === ClassId.Penitent);
    expect(maces.length).toBeGreaterThan(50);
    expect(maces.some((it) => POWERS[it.power]!.id === 'winterHeart')).toBe(false);
  });

  it('a power of one great enemy is never in a common drop, and what he leaves bears it in a slot that fits', () => {
    const power = POWERS.findIndex((p) => p.from === EnemyType.Wright);
    expect(POWERS[power]!.id).toBe('lastMeasure');
    const rng = new Rng(8);
    for (let i = 0; i < 60; i++) {
      const classId = i % 2 ? ClassId.Penitent : ClassId.Rimebinder;
      const it = bearing(rng, 20, power, classId);
      expect(it).toMatchObject({ rarity: Rarity.Legendary, power });
      expect(POWERS[power]!.slots).toContain(it.slot);
      expect(it.name).toBe(shownName(it));
      expect([ANY_CLASS, classId]).toContain(baseOf(it.base)!.classId);
    }
  });
});

describe('every stat matters', () => {
  const fingerprint = (s: HeroStats): string => JSON.stringify({ ...s, typeDamage: [...s.typeDamage] });

  it.each(AFFIXES.map((a) => a.stat))('%s changes the hero', (stat) => {
    const p = createProfile();
    const out = createStats();
    const ring = plainItem('ring_iron', 1, 99);
    p.equipped[p.classId]![ring.slot] = ring;
    computeStats(p, out);
    const without = fingerprint(out);
    ring.affixes.push({ stat, value: affixValueAt(affixOf(stat)!, 10, 1), roll: 1 });
    computeStats(p, out);
    expect(fingerprint(out)).not.toBe(without);
  });
});
