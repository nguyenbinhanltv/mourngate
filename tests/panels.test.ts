import { describe, expect, it } from 'vitest';
import { ClassId, Rarity, Slot, type RarityT } from '../src/game/core/ids';
import { Rng } from '../src/game/core/rng';
import { generateItem, rollAffix } from '../src/game/systems/item-gen';
import type { EquipSlotT } from '../src/game/systems/items';
import { SKILL_TREES } from '../src/game/systems/skill-tree';
import { createStats } from '../src/game/systems/stats';
import { affixTotal, computeStats } from '../src/game/systems/stats-compute';
import { createProfile } from '../src/game/systems/profile';
import { affixRange, statValue } from '../src/game/ui/panels/items';
import { skillBody, skillLines } from '../src/game/ui/panels/skill-text';
import { candidates } from '../src/game/ui/panels/smith';

const CLASSES = [ClassId.Penitent, ClassId.Rimebinder];
const SLOTS = [Slot.Basic, Slot.Core, Slot.Tactical, Slot.Guard, Slot.Ultimate, Slot.Swap, Slot.Evade];

describe('panel texts', () => {
  it('describes every skill of both classes at every rank with real numbers', () => {
    for (const classId of CLASSES) {
      const p = createProfile('Test');
      p.classId = classId;
      const stats = createStats();
      computeStats(p, stats);
      for (const slot of SLOTS) {
        const bodies = [1, 2, 5].map((rank) => skillBody(classId, slot, rank, stats));
        for (const text of [...bodies, ...skillLines(classId, slot, stats, 'Fervour')]) {
          expect(text).toBeTruthy();
          expect(text).not.toMatch(/NaN|undefined|Infinity/);
          // Highlighted numbers stand between pairs of asterisks.
          expect(text.split('*').length % 2).toBe(1);
        }
        if (slot !== Slot.Evade) expect(bodies[2]).not.toBe(bodies[0]);
      }
    }
  });

  it('gives a range around every rolled affix, tempered or not', () => {
    const rng = new Rng(3);
    const num = (s: string): number => Number(s.replace(/[^\d.]/g, ''));
    for (let i = 0; i < 400; i++) {
      const it = generateItem(rng, rng.int(1, 60), rng.int(1, 4) as RarityT, rng.int(0, 4) as EquipSlotT, i + 1, rng.int(0, 1));
      it.upgraded = i % 6;
      for (const a of it.affixes) {
        const range = affixRange(it, a.stat);
        if (!range) continue;
        const [lo, hi] = range.split('–').map(num);
        const v = num(statValue(a.stat, affixTotal(it, a)));
        expect(v, `${a.stat} ${range}`).toBeGreaterThanOrEqual(lo!);
        expect(v, `${a.stat} ${range}`).toBeLessThanOrEqual(hi!);
      }
    }
  });
});

describe('smith preview', () => {
  it('lists exactly what a reforge can give', () => {
    const rng = new Rng(11);
    for (let slot = 0; slot < 5; slot++) {
      const it = generateItem(rng, 30, Rarity.Legendary, slot as EquipSlotT, slot + 1, ClassId.Penitent);
      const listed = new Set(candidates(it, 1, ClassId.Penitent));
      const rolled = new Set<string>();
      for (let n = 0; n < 4000; n++) rolled.add(rollAffix(rng, it, ClassId.Penitent, 1).stat);
      expect([...rolled].sort()).toEqual([...listed].sort());
    }
  });
});

describe('skill tree layout', () => {
  it('keeps every node inside the drawn world', () => {
    for (const classId of CLASSES) for (const n of SKILL_TREES[classId]!) {
      expect(Math.abs(n.x)).toBeLessThanOrEqual(0.8);
      expect(Math.abs(n.y)).toBeLessThanOrEqual(1.1);
    }
  });
});
