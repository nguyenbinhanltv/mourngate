import { describe, expect, it } from 'vitest';
import { FIXED_DT } from '@/game/core/constants';
import { Ev, HitFlag } from '@/game/core/events';
import { BuffId, ClassId, HeroState, Life, Rarity, Slot, Status, Tier } from '@/game/core/ids';
import { Rng } from '@/game/core/rng';
import { canPay, damageHero, lifePrice, nailReady } from '@/game/sim/combat';
import { requestSkill } from '@/game/sim/hero';
import { NAIL, SETS as N, SKILLS } from '@/game/sim/tuning';
import type { World } from '@/game/sim/world';
import { BASES, baseOf, generateItem, plainItem } from '@/game/systems/item-gen';
import { SETS, SetId, nearestSet, piecesWorn, setOf, wholeSet } from '@/game/systems/item-sets';
import { EquipSlot, type Item } from '@/game/systems/items';
import { createProfile } from '@/game/systems/profile';
import { computeStats } from '@/game/systems/stats-compute';
import { createStats } from '@/game/systems/stats';
import { arena, bit, dummy, hold, input, only, run, seconds, type Logged } from './sim-arena';

const CLASSES = [ClassId.Penitent, ClassId.Rimebinder];
const piece = (base: string, rarity: number = Rarity.Rare): Item => ({ ...plainItem(base, 20, 1), rarity } as Item);

/** A hero in an empty hall whose clothes make a set whole; -1 = none. */
function hall(set: number, classId: number = ClassId.Penitent): { w: World; pass: (time: number) => void } {
  const w = arena({ classId, stats: { set } });
  return { w, pass: (time) => void run(w, input(), seconds(time)) };
}

describe('the table of sets', () => {
  it('names a helm, an armour and a jewel, and no helm or armour twice', () => {
    const all = SETS.flatMap((s) => s.pieces);
    expect(new Set(all).size).toBe(all.length);
    for (const [i, set] of SETS.entries()) {
      expect(SetId[set.id]).toBe(i);
      const slots = set.pieces.map((b) => baseOf(b)!.slot);
      expect(slots.slice(0, 2)).toEqual([EquipSlot.Helm, EquipSlot.Armor]);
      expect([EquipSlot.Ring, EquipSlot.Amulet]).toContain(slots[2]);
      for (const c of CLASSES) expect(set.text(c)).toMatch(/^[A-Z].*\.$/);
    }
    for (const slot of [EquipSlot.Helm, EquipSlot.Armor]) expect(BASES.filter((b) => b.slot === slot).every((b) => all.includes(b.id))).toBe(true);
  });

  it('counts a piece from rare upwards, uniques too', () => {
    expect([Rarity.Common, Rarity.Magic, Rarity.Rare, Rarity.Legendary, Rarity.Unique].map((r) => setOf(piece('crown_nails', r)))).toEqual([-1, -1, SetId.nails, SetId.nails, SetId.nails]);
    expect(setOf(piece('ring_bone', Rarity.Legendary))).toBe(-1);
  });

  it('is whole with three pieces, and tells of the one that is missing', () => {
    for (const [i, set] of SETS.entries()) {
      const gear: (Item | null)[] = [null, null, null, null, null];
      for (const [k, base] of set.pieces.entries()) {
        expect([piecesWorn(gear, i), wholeSet(gear), nearestSet(gear)]).toEqual([k, -1, k === 2 ? i : -1]);
        gear[baseOf(base)!.slot] = piece(base);
      }
      expect([piecesWorn(gear, i), wholeSet(gear), nearestSet(gear)]).toEqual([3, i, i]);
      gear[EquipSlot.Helm] = piece(set.pieces[0], Rarity.Magic);
      expect([wholeSet(gear), nearestSet(gear)]).toEqual([-1, i]);
    }
  });

  it('reaches the numbers of the hero, and only for the class that wears it', () => {
    const p = createProfile();
    const out = createStats();
    for (const base of SETS[SetId.keep]!.pieces) p.equipped[ClassId.Penitent]![baseOf(base)!.slot] = piece(base);
    computeStats(p, out);
    expect(out.set).toBe(SetId.keep);
    p.classId = ClassId.Rimebinder;
    computeStats(p, out);
    expect(out.set).toBe(-1);
  });

  it('can be found: every piece drops, rare or better', () => {
    const rng = new Rng(5);
    const seen = new Set<string>();
    for (let i = 0; i < 4000; i++) {
      const it = generateItem(rng, 20, Rarity.Rare, undefined, i, ClassId.Penitent);
      if (setOf(it) >= 0) seen.add(it.base);
    }
    expect(seen.size).toBe(SETS.length * 3);
  });
});

describe.each(CLASSES)('what a whole set does for class %i', (classId) => {
  it("The Ringer's Toll: the third blow is heavy, stronger and fills the stagger bar", () => {
    const combo = (set: number): { damage: number[]; heavy: boolean[]; stagger: number } => {
      const { w } = hall(set, classId);
      const i = dummy(w, 0, 1.6, { tier: Tier.Elite });
      const log = only(run(w, hold({ hoverEnemy: i, aimZ: 1.6, stand: true }), seconds(1.45)), Ev.EnemyHit, i);
      // Three shards of the third cast land together: one blow per moment.
      const at = [...new Set(log.map((e) => e.step))].slice(0, 3);
      const of = (step: number): Logged[] => log.filter((e) => e.step === step);
      return {
        damage: at.map((step) => of(step).reduce((sum, e) => sum + e.v, 0)),
        heavy: at.map((step) => of(step).some((e) => (e.flags & HitFlag.Heavy) !== 0)),
        stagger: w.enemies.stagger[i]!,
      };
    };
    const [plain, toll] = [combo(-1), combo(SetId.toll)];
    expect(plain.heavy).toEqual([false, false, false]);
    expect(toll.heavy).toEqual([false, false, true]);
    expect(toll.damage.slice(0, 2)).toEqual(plain.damage.slice(0, 2));
    expect(toll.damage[2]! / plain.damage[2]!).toBeCloseTo(1 + N.toll.bonus, 3);
    expect(toll.stagger - plain.stagger).toBeCloseTo(SKILLS[classId]![Slot.Basic]!.stagger * (N.toll.stagger - 1), 4);
  });

  it("The Gaoler's Keep: a second charge, empty when the set is put on during a run", () => {
    const { w, pass } = hall(SetId.keep, classId);
    expect([w.hero.charges[Slot.Tactical], w.hero.chargesMax[Slot.Tactical]]).toEqual([2, 2]);
    w.stats.set = -1;
    pass(0.1);
    expect([w.hero.charges[Slot.Tactical], w.hero.chargesMax[Slot.Tactical]]).toEqual([1, 1]);
    w.stats.set = SetId.keep;
    pass(0.1);
    expect([w.hero.charges[Slot.Tactical], w.hero.chargesMax[Slot.Tactical]]).toEqual([1, 2]);
    expect(w.hero.cooldown[Slot.Tactical]).toBeGreaterThan(SKILLS[classId]![Slot.Tactical]!.cooldown * 0.5);
  });

  it("The King's Nails: ready earlier, and a nailed elite makes the other skills ready", () => {
    const { w } = hall(SetId.nails, classId);
    const i = dummy(w, 0, 1.6, { tier: Tier.Elite });
    w.enemies.hp[i] = w.enemies.maxHp[i]! * NAIL.below * 1.5;
    expect(nailReady(w, i)).toBe(true);
    w.stats.set = -1;
    expect(nailReady(w, i)).toBe(false);
    w.stats.set = SetId.nails;
    for (const slot of [Slot.Tactical, Slot.Guard, Slot.Swap, Slot.Evade, Slot.Ultimate]) {
      w.hero.charges[slot] = 0;
      w.hero.cooldown[slot] = w.hero.cooldownMax[slot] = 20;
    }
    w.hero.charges[Slot.Potion] = 1;
    run(w, hold({ hoverEnemy: i, aimZ: 1.6 }), seconds(0.5));
    expect(w.enemies.life[i]).not.toBe(Life.Alive);
    expect([Slot.Tactical, Slot.Guard, Slot.Swap, Slot.Ultimate, Slot.Evade].map((s) => [w.hero.charges[s], w.hero.cooldown[s]])).toEqual([[1, 0], [1, 0], [1, 0], [1, 0], [w.stats.evadeCharges, 0]]);
    expect(w.hero.charges[Slot.Potion]).toBe(1);
  });

  it('The Tallow Mass: life pays for what is lacking, never the last of it', () => {
    const { w, pass } = hall(SetId.tallow, classId);
    const { hero: h, stats: s } = w;
    s.hpRegen = s.lifeOnHit = s.resourceRegen = 0;
    const cost = SKILLS[classId]![Slot.Core]!.cost;
    h.resource = cost;
    expect(lifePrice(w, Slot.Core)).toBe(0);
    h.resource = cost / 2;
    expect(lifePrice(w, Slot.Core)).toBeCloseTo((s.maxHp * N.tallow.life) / 2);
    h.resource = 0;
    h.hp = s.maxHp * (N.tallow.least + N.tallow.life) - 1;
    expect([canPay(w, Slot.Core), requestSkill(w, Slot.Core)]).toEqual([false, false]);
    h.hp = s.maxHp;
    expect(requestSkill(w, Slot.Core)).toBe(true);
    pass(0.5);
    expect(h.hp).toBeCloseTo(s.maxHp * (1 - N.tallow.life), 0);
    run(w, input({ held: bit(Slot.Core) }), seconds(20));
    expect(h.hp).toBeGreaterThanOrEqual(s.maxHp * N.tallow.least);
    expect(h.hp).toBeLessThan(s.maxHp * (N.tallow.least + N.tallow.life));
    s.set = -1;
    h.hp = s.maxHp;
    h.resource = 0;
    expect(canPay(w, Slot.Core)).toBe(false);
  });

  it('The Nine Washings: the other skills recover faster while the guard holds', () => {
    const { w, pass } = hall(SetId.washings, classId);
    const h = w.hero;
    const left = (slot: number, guarded: boolean): number => {
      h.charges[slot] = 0;
      h.cooldown[slot] = h.cooldownMax[slot] = 20;
      h.buffs[BuffId.Aegis] = guarded ? 9 : 0;
      pass(1);
      return 20 - h.cooldown[slot]!;
    };
    expect(left(Slot.Tactical, false)).toBeCloseTo(1, 1);
    expect(left(Slot.Tactical, true)).toBeCloseTo(N.washings.pace, 1);
    expect(left(Slot.Ultimate, true)).toBeCloseTo(N.washings.pace, 1);
    expect(left(Slot.Guard, true)).toBeCloseTo(1, 1);
  });

  it('The Drowned Choir: a blow through an evade gives the charge back once, damage over time does not', () => {
    const { w, pass } = hall(SetId.drowned, classId);
    const h = w.hero;
    requestSkill(w, Slot.Evade);
    pass(FIXED_DT * 2);
    expect(h.state).toBe(HeroState.Evade);
    const spent = h.charges[Slot.Evade]!;
    expect(damageHero(w, 50, -1, HitFlag.Dot)).toBe(-1);
    expect([h.charges[Slot.Evade], h.freeCoreT > 0]).toEqual([spent, false]);
    expect(damageHero(w, 50, -1, 0)).toBe(-1);
    expect(damageHero(w, 50, -1, 0)).toBe(-1);
    expect([h.charges[Slot.Evade], h.freeCoreT]).toEqual([spent + 1, N.drowned.free]);
    expect(h.cooldown[Slot.Evade]).toBe(0);
    run(w, input(), seconds(0.5));
    h.charges[Slot.Evade] = 0;
    h.cooldown[Slot.Evade] = 20;
    h.iframes = 1;
    damageHero(w, 50, -1, 0);
    expect(h.charges[Slot.Evade]).toBe(0);
  });
});

it('changes nothing for a hero without a set', () => {
  const { w } = hall(-1);
  expect(w.stats.set).toBe(-1);
  expect(w.hero.chargesMax[Slot.Tactical]).toBe(1);
  const i = dummy(w, 0, 1.6, { tier: Tier.Elite });
  w.enemies.status[i] = Status.Staggered;
  w.enemies.hp[i] = w.enemies.maxHp[i]! * NAIL.belowOpen * 1.01;
  expect(nailReady(w, i)).toBe(false);
});
