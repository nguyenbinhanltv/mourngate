import { describe, expect, it } from 'vitest';
import { ClassId, DamageType, Rarity, Slot } from '@/game/core/ids';
import { Rng } from '@/game/core/rng';
import { COMBAT, DUNGEON, MODS } from '@/game/sim/tuning';
import { generateItem } from '@/game/systems/item-gen';
import { SETS } from '@/game/systems/item-sets';
import { EQUIP_SLOT_COUNT, EquipSlot, type EquipSlotT, type Profile } from '@/game/systems/items';
import {
  GLYPH, PARAGON_BOARDS, PARAGON_SIZE, PARAGON_SOCKET, PARAGON_START, ParagonKind, allocateParagon, applyParagon, canAllocateParagon, freeParagonPoints, paragonText,
  resetParagon, validateParagon,
} from '@/game/systems/paragon';
import { createProfile } from '@/game/systems/profile';
import {
  MOD_HUB_RANK, SECTION_GATES, SKILL_TREES, SkillMod, allocateSkill, canAllocateSkill, freeSkillPoints, refundSkill, resetSkills, skillEdges, skillNode, skillText,
  spentPoints, totalSkillPoints, validateSkills,
} from '@/game/systems/skill-tree';
import { LEVEL_CAP, compareItem, computeStats, createTotals, itemPower, xpForLevel } from '@/game/systems/stats-compute';
import { createStats, type HeroStats } from '@/game/systems/stats';
import { DUNGEON_AFFIXES, DungeonAffix, TIERS, applyDifficulty, dungeonAffixesOf, monsterLevel, rollDungeonAffixes, unlockNextTier } from '@/game/systems/tiers';

const CLASSES = [ClassId.Penitent, ClassId.Rimebinder];
const hero = (level: number, classId: number = ClassId.Penitent): Profile => Object.assign(createProfile(), { level, classId });
const statsOf = (p: Profile): HeroStats => {
  const out = createStats();
  computeStats(p, out);
  return out;
};

describe('skill tree', () => {
  it('has the documented modifier bits', () => {
    const bits: Record<number, Record<number, string[]>> = {
      [ClassId.Penitent]: {
        [Slot.Basic]: ['thirdHitWave', 'bleedEdge', 'swiftRite'], [Slot.Core]: ['twinWave', 'emberground', 'critDetonate'],
        [Slot.Tactical]: ['widerNoose', 'drag', 'echo'], [Slot.Guard]: ['thornedWard', 'cleansing', 'bulwark'],
        [Slot.Ultimate]: ['fourthPulse', 'sanctuary', 'finalVerse'], [Slot.Evade]: ['emberTrail', 'extraCharge', 'phaseStrike'],
      },
      [ClassId.Rimebinder]: {
        [Slot.Basic]: ['splitShards', 'deepChill', 'pierce'], [Slot.Core]: ['twinStar', 'hungryStar', 'shatterBurst'],
        [Slot.Tactical]: ['widerGrasp', 'brittle', 'secondFrost'], [Slot.Guard]: ['mirrorShroud', 'iceArmor', 'frostNova'],
        [Slot.Ultimate]: ['longWinter', 'blackIce', 'devour'], [Slot.Evade]: ['frostStep', 'extraCharge', 'decoy'],
      },
    };
    for (const c of CLASSES) {
      const nodes = SKILL_TREES[c]!;
      expect(nodes.filter((n) => n.kind === 'hub')).toHaveLength(6);
      expect(nodes.filter((n) => n.kind === 'passive')).toHaveLength(12);
      expect(new Set(nodes.map((n) => n.id)).size).toBe(nodes.length);
      for (const [slot, ids] of Object.entries(bits[c]!)) {
        const mods = nodes.filter((n) => n.kind === 'mod' && n.slot === Number(slot));
        expect(mods.map((n) => [n.id, n.bit])).toEqual(ids.map((id, i) => [id, 1 << i]));
        for (const id of ids) {
          expect(SkillMod[id as keyof typeof SkillMod]).toBe(1 << ids.indexOf(id));
          expect(MODS).toHaveProperty(id);
        }
      }
    }
  });

  it('describes every node with finite numbers', () => {
    for (const c of CLASSES) for (const n of SKILL_TREES[c]!) expect(skillText(n, 1, 20)).toMatch(/^(?!.*(undefined|NaN)).{8,}$/);
  });

  it('is laid out inside the frame, without overlaps or crossing lines', () => {
    for (const c of CLASSES) {
      const nodes = SKILL_TREES[c]!;
      for (const a of nodes) {
        expect(Math.abs(a.x)).toBeLessThanOrEqual(1);
        expect(Math.abs(a.y)).toBeLessThanOrEqual(1);
        for (const b of nodes) if (a !== b) expect(Math.hypot(a.x - b.x, a.y - b.y), `${a.id} - ${b.id}`).toBeGreaterThan(0.1);
      }
      const lines = skillEdges(c).map(([a, b]) => [skillNode(c, a)!, skillNode(c, b)!] as const);
      expect(new Set(lines.flat()).size).toBe(nodes.length);
      const side = (p: { x: number; y: number }, q: { x: number; y: number }, r: { x: number; y: number }): number =>
        Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
      for (const [a, b] of lines) {
        for (const [p, q] of lines) {
          if (a === p || a === q || b === p || b === q) continue;
          expect(side(a, b, p) !== side(a, b, q) && side(p, q, a) !== side(p, q, b), `${a.id}-${b.id} x ${p.id}-${q.id}`).toBe(false);
        }
      }
    }
  });

  it('opens sections by spent points and modifiers by hub rank', () => {
    const p = hero(LEVEL_CAP);
    expect(canAllocateSkill(p, 'core')).toBe('gate');
    expect(canAllocateSkill(p, 'thirdHitWave')).toBe('path');
    expect(canAllocateSkill(p, 'openVein')).toBe('path');
    expect(allocateSkill(p, 'basic')).toBe(true);
    expect(MOD_HUB_RANK).toBe(2);
    expect(allocateSkill(p, 'thirdHitWave')).toBe(true);
    expect(canAllocateSkill(p, 'thirdHitWave')).toBe('maxed');
    expect(canAllocateSkill(p, 'core')).toBe('gate');
    expect(allocateSkill(p, 'scarTissue')).toBe(true);
    expect(spentPoints(p.skills[0]!, 0)).toBe(SECTION_GATES[1]);
    expect(canAllocateSkill(p, 'core')).toBe('ok');
    expect(canAllocateSkill(p, 'nonsense')).toBe('unknown');
  });

  it('stops when the points are spent and counts tier rewards', () => {
    const p = hero(2);
    expect(allocateSkill(p, 'basic')).toBe(true);
    expect(allocateSkill(p, 'basic')).toBe(true);
    expect(canAllocateSkill(p, 'basic')).toBe('points');
    p.tierUnlocked = 1;
    expect(canAllocateSkill(p, 'basic')).toBe('ok');
  });

  it('refuses refunds that would strand other nodes', () => {
    const p = hero(LEVEL_CAP);
    for (const id of ['basic', 'thirdHitWave', 'scarTissue', 'core']) expect(allocateSkill(p, id)).toBe(true);
    // The hub carries the modifier, and the third point carries the core section.
    expect(refundSkill(p, 'basic')).toBe(false);
    expect(refundSkill(p, 'scarTissue')).toBe(false);
    expect(p.skills[0]).toEqual({ basic: 2, thirdHitWave: 1, scarTissue: 1, core: 2 });
    expect(refundSkill(p, 'core')).toBe(true);
    expect(refundSkill(p, 'core')).toBe(false);
    expect(refundSkill(p, 'scarTissue')).toBe(true);
  });

  it('stays legal through any sequence of clicks and can always be emptied', () => {
    const rng = new Rng(42);
    for (const c of CLASSES) {
      const p = hero(LEVEL_CAP, c);
      const ids = SKILL_TREES[c]!.map((n) => n.id);
      for (let i = 0; i < 3000; i++) {
        if (rng.chance(0.7)) allocateSkill(p, rng.pick(ids));
        else refundSkill(p, rng.pick(ids));
        if (!validateSkills(p.skills[c]!, c, totalSkillPoints(p))) expect.fail(`illegal tree after ${i} clicks: ${JSON.stringify(p.skills[c])}`);
      }
      for (let i = 0; i < 3000 && freeSkillPoints(p) > 0; i++) allocateSkill(p, rng.pick(ids));
      expect(freeSkillPoints(p)).toBe(0);
      for (let round = 0; round < 100; round++) for (const id of ids) refundSkill(p, id);
      expect(p.skills[c]).toEqual({});
    }
  });

  it('rejects edited saves', () => {
    expect(validateSkills({ core: 2 }, 0, 50)).toBe(false);
    expect(validateSkills({ basic: 6 }, 0, 50)).toBe(false);
    expect(validateSkills({ basic: 1.5 }, 0, 50)).toBe(false);
    expect(validateSkills({ basic: 0 }, 0, 50)).toBe(false);
    expect(validateSkills({ thirdHitWave: 1 }, 0, 50)).toBe(false);
    expect(validateSkills({ splitShards: 1, basic: 2 }, 0, 50)).toBe(false);
    expect(validateSkills({ basic: 5 }, 0, 3)).toBe(false);
    expect(validateSkills({ basic: 5 }, 0, 4)).toBe(true);
  });

  it('reaches the stats: ranks, modifier bits, passives, evade charges', () => {
    const p = hero(LEVEL_CAP);
    const plain = statsOf(p);
    expect([...plain.skillRank]).toEqual([1, 1, 1, 1, 1, 1, 1, 1]);
    for (const id of ['basic', 'bleedEdge', 'swiftRite', 'scarTissue', 'core', 'core', 'kindling', 'evade', 'extraCharge']) expect(allocateSkill(p, id), id).toBe(true);
    const s = statsOf(p);
    expect(s.skillRank[Slot.Basic]).toBe(2);
    expect(s.skillRank[Slot.Core]).toBe(3);
    expect(s.skillMods[Slot.Basic]).toBe(SkillMod.bleedEdge | SkillMod.swiftRite);
    expect(s.skillMods[Slot.Core]).toBe(0);
    expect(s.typeDamage[DamageType.Fire]).toBeGreaterThan(plain.typeDamage[DamageType.Fire]!);
    expect(s.maxHp).toBeGreaterThan(plain.maxHp);
    expect(s.evadeCharges).toBe(plain.evadeCharges + 1);
    expect(s.evadeCooldown).toBeLessThan(plain.evadeCooldown);
    resetSkills(p);
    expect(statsOf(p)).toEqual(plain);
  });
});

describe('paragon board', () => {
  it('is a mirrored 15 x 15 board where every cell can be reached', () => {
    for (const c of CLASSES) {
      const board = PARAGON_BOARDS[c]!;
      expect(board).toHaveLength(PARAGON_SIZE * PARAGON_SIZE);
      board.forEach((cell, i) => {
        expect(cell.id).toBe(i);
        expect(cell.kind).toBe(board[cell.row * PARAGON_SIZE + PARAGON_SIZE - 1 - cell.col]!.kind);
      });
      const used = board.filter((x) => x.kind !== ParagonKind.Empty && x.kind !== ParagonKind.Start);
      expect(validateParagon(used.map((x) => x.id), c, used.length)).toBe(true);
      const count = (kind: number): number => used.filter((x) => x.kind === kind).length;
      expect(count(ParagonKind.Socket)).toBe(1);
      expect(count(ParagonKind.Gate)).toBe(3);
      expect(count(ParagonKind.Rare)).toBe(12);
      expect(new Set(used.filter((x) => x.kind === ParagonKind.Rare).map((x) => x.name)).size).toBe(12);
      expect(count(ParagonKind.Normal)).toBeGreaterThan(count(ParagonKind.Magic));
      for (const x of used) expect(paragonText(x, 50).join()).toMatch(/^(?!.*(undefined|NaN)).{6,}$/);
    }
  });

  it('only grows from cells that are already owned', () => {
    const p = hero(30);
    p.paragonPoints = 2;
    const above = PARAGON_START - PARAGON_SIZE;
    expect(canAllocateParagon(p, PARAGON_START)).toBe('unknown');
    expect(canAllocateParagon(p, 0)).toBe('unknown');
    expect(canAllocateParagon(p, -1)).toBe('unknown');
    expect(canAllocateParagon(p, above - PARAGON_SIZE)).toBe('path');
    expect(allocateParagon(p, above)).toBe(true);
    expect(canAllocateParagon(p, above)).toBe('owned');
    expect(allocateParagon(p, above - PARAGON_SIZE)).toBe(true);
    expect(canAllocateParagon(p, above - 2 * PARAGON_SIZE)).toBe('points');
    p.classId = ClassId.Rimebinder;
    expect(freeParagonPoints(p)).toBe(2);
    p.classId = ClassId.Penitent;
    resetParagon(p);
    expect(freeParagonPoints(p)).toBe(2);
  });

  it('validates sets, not click order', () => {
    const column = [1, 2, 3, 4].map((k) => PARAGON_START - k * PARAGON_SIZE);
    expect(validateParagon([...column].reverse(), 0, 4)).toBe(true);
    expect(validateParagon(column, 0, 3)).toBe(false);
    expect(validateParagon([column[0]!, column[0]!], 0, 4)).toBe(false);
    expect(validateParagon([column[0]!, column[2]!], 0, 4)).toBe(false);
    expect(validateParagon([Number.NaN], 0, 4)).toBe(false);
  });

  it('strengthens cells near a filled socket only', () => {
    const near = PARAGON_SOCKET + PARAGON_SIZE;
    const far = PARAGON_START - PARAGON_SIZE;
    for (const [id, factor] of [[near, 1 + GLYPH.bonus], [far, 1]] as const) {
      const bonus = PARAGON_BOARDS[0]![id]!.bonuses[0]!;
      const alone = createTotals();
      const socketed = createTotals();
      applyParagon([id], 0, 40, alone);
      applyParagon([id, PARAGON_SOCKET], 0, 40, socketed);
      expect(alone[bonus.stat]).toBeCloseTo(bonus.value * (bonus.perLevel ? 40 : 1), 10);
      expect(socketed[bonus.stat] / alone[bonus.stat]).toBeCloseTo(factor, 10);
    }
  });
});

describe('computeStats', () => {
  const dressed = (seed: number): Profile => {
    const rng = new Rng(seed);
    const p = hero(rng.int(1, LEVEL_CAP), rng.int(0, 1));
    p.tierUnlocked = p.tier = rng.int(0, TIERS.length - 1);
    for (let s = 0; s < EQUIP_SLOT_COUNT; s++) {
      if (rng.chance(0.1)) p.equipped[p.classId]![s] = null;
      else {
        const it = generateItem(rng, monsterLevel(p.level, p.tier), rng.int(0, 4) as 0, s as EquipSlotT, s, p.classId);
        it.upgraded = rng.int(0, 5);
        p.equipped[p.classId]![s] = it;
      }
    }
    const ids = SKILL_TREES[p.classId]!.map((n) => n.id);
    for (let i = 0; i < 300; i++) allocateSkill(p, rng.pick(ids));
    p.paragonPoints = rng.int(0, 60);
    for (let i = 0; i < 2000; i++) allocateParagon(p, rng.int(0, 224));
    return p;
  };

  it('gives finite numbers inside their limits for any build', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const s = statsOf(dressed(seed));
      // An id and no amount: -1 = no set.
      const { set, ...amounts } = s;
      expect(Number.isInteger(set) && set >= -1 && set < SETS.length).toBe(true);
      const broken = Object.entries(amounts).filter(([, value]) =>
        (typeof value === 'number' ? [value] : [...(value as Iterable<number>)]).some((v) => !Number.isFinite(v) || v < 0),
      );
      expect(broken).toEqual([]);
      expect(s.damageMax).toBeGreaterThan(s.damageMin);
      expect(s.damageReduction).toBeLessThanOrEqual(0.85);
      expect(s.resist).toBeLessThanOrEqual(0.7);
      expect(s.critChance).toBeLessThanOrEqual(0.75);
      expect(s.cooldownReduction).toBeLessThanOrEqual(0.4);
      expect(s.evadeCooldown).toBeGreaterThanOrEqual(1.4);
      expect(Number.isInteger(s.evadeCharges) && Number.isInteger(s.potionMax)).toBe(true);
    }
  });

  it('carries nothing over from the profile computed before', () => {
    const a = dressed(3);
    const b = dressed(8);
    const out = createStats();
    computeStats(a, out);
    const first = structuredClone(out);
    computeStats(b, out);
    computeStats(a, out);
    // Only the count of the writings goes on: by it the practice yard sees that there is something to look at.
    expect(out).toEqual({ ...first, written: first.written + 2 });
  });

  it('uses the armour curve of COMBAT at the monster level of the tier', () => {
    const p = hero(40);
    p.tierUnlocked = 3;
    const easy = statsOf(p);
    expect(easy.damageReduction).toBeCloseTo(easy.armor / (easy.armor + COMBAT.armourK * 40), 10);
    p.tier = 3;
    const hard = statsOf(p);
    expect(hard.armor).toBe(easy.armor);
    expect(hard.damageReduction).toBeCloseTo(easy.armor / (easy.armor + COMBAT.armourK * monsterLevel(40, 3)), 10);
  });

  it('compares an item without touching the profile', () => {
    const p = hero(20);
    const better = generateItem(new Rng(4), 20, Rarity.Rare, EquipSlot.Weapon, 50, p.classId);
    const copy = structuredClone(p);
    expect(compareItem(p, better).attack).toBeGreaterThan(0);
    expect(compareItem(p, generateItem(new Rng(4), 20, Rarity.Rare, EquipSlot.Armor, 51, p.classId)).toughness).toBeGreaterThan(0);
    expect(p).toEqual(copy);
    const worn = p.equipped[p.classId]![EquipSlot.Weapon]!;
    expect(compareItem(p, worn)).toEqual({ attack: 0, toughness: 0 });
  });

  it('scores items by level, rarity and upgrades', () => {
    const it = generateItem(new Rng(2), 30, Rarity.Rare, 0, 1);
    const power = itemPower(it);
    expect(itemPower({ ...it, ilvl: 31 })).toBeGreaterThan(power);
    expect(itemPower({ ...it, rarity: Rarity.Legendary })).toBeGreaterThan(power);
    expect(itemPower({ ...it, upgraded: 1 })).toBeGreaterThan(power);
  });

  it('asks for more experience every level and stays finite outside the range', () => {
    for (let l = 1; l < LEVEL_CAP; l++) expect(xpForLevel(l + 1)).toBeGreaterThan(xpForLevel(l));
    expect(xpForLevel(LEVEL_CAP + 7)).toBe(xpForLevel(LEVEL_CAP));
    expect(xpForLevel(0)).toBe(xpForLevel(1));
  });
});

describe('difficulty', () => {
  const fresh = () => ({ index: 0, hp: 1, damage: 1, xp: 1, loot: 1, affixes: 0 });

  it('names no tier and no verse in the words of another game', () => {
    const shown = [...TIERS.flatMap((t) => [t.name, t.text]), ...CLASSES.flatMap((c) => PARAGON_BOARDS[c]!.flatMap((cell) => [cell.name, ...paragonText(cell, 30)]))];
    expect(shown.length).toBeGreaterThan(200);
    for (const text of shown) expect(text).not.toMatch(/torment|paragon/i);
  });

  it('lists the tiers in rising order and keeps their ids for the saves', () => {
    expect(TIERS.map((t) => t.name)).toEqual(['Pilgrim', 'Confession', 'Contrition', 'Mortification', 'Martyrdom', 'Perdition']);
    expect(TIERS.map((t) => t.id)).toEqual(['pilgrim', 'penance', 'torment1', 'torment2', 'torment3', 'torment4']);
    for (let i = 1; i < TIERS.length; i++) for (const key of ['hp', 'damage', 'xp', 'loot', 'levels'] as const) expect(TIERS[i]![key]).toBeGreaterThan(TIERS[i - 1]![key]);
  });

  it('starts at the raw enemy tables', () => {
    const d = { ...fresh(), hp: 99, damage: 99, affixes: 4095 };
    applyDifficulty(d, 0, 1, 0);
    expect(d).toEqual(fresh());
  });

  it('folds stat affixes in and pays for every affix', () => {
    const plain = fresh();
    const hard = fresh();
    applyDifficulty(plain, 2, 30, 0);
    applyDifficulty(hard, 2, 30, DungeonAffix.swollenRanks | DungeonAffix.whettedBlades | DungeonAffix.famine);
    expect(hard.hp / plain.hp).toBeCloseTo(DUNGEON.swollenRanks.hp, 10);
    expect(hard.damage / plain.damage).toBeCloseTo(DUNGEON.whettedBlades.damage, 10);
    expect(hard.loot).toBeGreaterThan(plain.loot);
    expect(hard.xp).toBeGreaterThan(plain.xp);
  });

  it('clamps tiers that do not exist', () => {
    const d = fresh();
    applyDifficulty(d, 40, 10, 0);
    expect(d.index).toBe(TIERS.length - 1);
    applyDifficulty(d, -1, 10, 0);
    expect(d.index).toBe(0);
  });

  it('rolls different affixes, as many as the tier says', () => {
    expect(DUNGEON_AFFIXES).toHaveLength(12);
    DUNGEON_AFFIXES.forEach((a, i) => expect(a.bit).toBe(1 << i));
    const seen = new Set<string>();
    for (let seed = 0; seed < 300; seed++) {
      const tier = seed % TIERS.length;
      const bits = rollDungeonAffixes(new Rng(seed), tier);
      expect(rollDungeonAffixes(new Rng(seed), tier)).toBe(bits);
      expect(dungeonAffixesOf(bits)).toHaveLength(TIERS[tier]!.affixes);
      for (const a of dungeonAffixesOf(bits)) seen.add(a.id);
    }
    expect(seen.size).toBe(12);
  });

  it('unlocks one tier at a time, only from the highest one', () => {
    const p = createProfile();
    expect(unlockNextTier(p, 1)).toBe(false);
    for (let t = 0; t < TIERS.length - 1; t++) expect(unlockNextTier(p, t)).toBe(true);
    expect(unlockNextTier(p, 0)).toBe(false);
    expect(unlockNextTier(p, TIERS.length - 1)).toBe(false);
    expect(p.tierUnlocked).toBe(TIERS.length - 1);
  });
});
