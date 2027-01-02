import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SHAPE, GEAR_BASES, GEAR_HEROES, GEAR_SHAPES } from '../src/contracts/gear';
import { ClassId, Rarity, Slot, type RarityT } from '../src/game/core/ids';
import { Rng } from '../src/game/core/rng';
import { CRAFT, canPay, enshrine, enshrineCost, relicsFor, rerollAffix, rerollCost, upgradeCost, upgradeItem } from '../src/game/systems/crafting';
import { generateItem, rollAffix } from '../src/game/systems/item-gen';
import { EquipSlot, type EquipSlotT } from '../src/game/systems/items';
import { POWERS } from '../src/game/systems/items-powers';
import { SKILL_TREES } from '../src/game/systems/skill-tree';
import { createStats } from '../src/game/systems/stats';
import { affixTotal, computeStats } from '../src/game/systems/stats-compute';
import { createProfile } from '../src/game/systems/profile';
import { RESOURCE_NAMES } from '../src/game/ui/globes';
import type * as ItemArt from '../src/game/ui/panels/item-art';
import { Figure, plainOutfit, warmOutfit, wornOutfit } from '../src/game/ui/panels/item-art';
import { affixRange, statValue } from '../src/game/ui/panels/items';
import { dayName, nameOfRun, outcome, share, verdict } from '../src/game/ui/panels/run-text';
import { skillBody, skillLines } from '../src/game/ui/panels/skill-text';
import { candidates } from '../src/game/ui/panels/smith';
import { moveFocus, type Direction } from '../src/game/ui/panels/ui';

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
        for (const text of [...bodies, ...skillLines(classId, slot, stats, RESOURCE_NAMES[classId])]) {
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

describe('focus by arrows and gamepad', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('goes from button to button of a row, not up to the wide row above whose middle is nearer', () => {
    // The places are those of the settings at 1280 x 720.
    const focused: { on: object | null } = { on: null };
    vi.stubGlobal('document', { get activeElement() { return focused.on; } });
    const row = { contains: (el: object): boolean => buttons.includes(el as never) };
    const control = (name: string, left: number, right: number, top: number, bottom: number, inRow: boolean) => {
      const el = {
        name, scrollHeight: 0, clientHeight: 0, closest: () => (inRow ? row : { contains: (other: object) => other === el }), focus: () => { focused.on = el; },
        getBoundingClientRect: () => ({ left, right, top, bottom, width: right - left, height: bottom - top }),
      };
      return el;
    };
    const above = control('above', 215, 612, 524, 553, false);
    const buttons = [control('save', 310, 422, 563, 591, true), control('load', 432, 528, 563, 591, true), control('erase', 537, 601, 563, 591, true)];
    const beside = control('beside', 846, 1020, 463, 486, false);
    const root = { querySelectorAll: () => [above, ...buttons, beside] } as unknown as HTMLElement;
    const go = (...dirs: Direction[]): string[] => dirs.map((dir) => { moveFocus(root, dir); return (focused.on as { name: string }).name; });
    focused.on = buttons[0]!;
    expect(go('right', 'right', 'right')).toEqual(['load', 'erase', 'beside']);
    focused.on = buttons[2]!;
    expect(go('left', 'left', 'up')).toEqual(['load', 'save', 'above']);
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

describe('smith prices', () => {
  it('shows what is charged, sigils included, and calls it short when one part is missing', () => {
    const p = createProfile('Test');
    const item = generateItem(new Rng(5), 30, Rarity.Legendary, EquipSlot.Ring, 1, ClassId.Penitent);
    p.inventory[0] = item;
    const at = { where: 'inventory', index: 0 } as const;
    let sigils = 0;
    const jobs = [...Array.from({ length: CRAFT.maxUpgrade }, () => ({ price: upgradeCost, work: () => upgradeItem(p, at) })), { price: rerollCost, work: () => rerollAffix(p, at, 0, new Rng(9)) },
      { price: enshrineCost, work: () => enshrine(p, at, relicsFor(item, p.classId).find((x) => x !== item.power)!) }];
    p.relics = 2 ** POWERS.length - 1;
    for (const { price, work } of jobs) {
      const cost = price(item);
      for (const part of ['gold', 'ash', 'sigils'] as const) {
        if (cost[part] === 0) continue;
        Object.assign(p, cost, { [part]: cost[part] - 1 });
        expect(canPay(p, cost)).toBe(false);
        expect(work()).toBe(false);
      }
      Object.assign(p, cost);
      expect(canPay(p, cost)).toBe(true);
      expect(work()).toBe(true);
      expect([p.gold, p.ash, p.sigils]).toEqual([0, 0, 0]);
      sigils += cost.sigils;
    }
    expect(sigils).toBeGreaterThan(0);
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

describe('the page after a run', () => {
  type Run = Parameters<typeof verdict>[0];
  const run = (over: Partial<Run>): string => verdict({ kind: 'dungeon', victory: true, time: 700, wave: 0, before: { time: 0, wave: 0 }, record: false, ...over });

  it('says what changed against the best time', () => {
    expect(run({ record: true })).toBe('11:40 is the time to beat now');
    expect(run({ record: true, before: { time: 741, wave: 0 } })).toBe('New best, 0:41 faster');
    expect(run({ before: { time: 648.2, wave: 0 } })).toBe('0:52 behind your best of 10:48');
    expect(run({ victory: false, before: { time: 648, wave: 0 } })).toBe('Your best here still stands at 10:48');
    expect(run({ victory: false })).toBe('No win on this difficulty yet');
  });
  it('never contradicts the clock beside it', () => {
    // 700.4 and 700.9 both read 11:40.
    expect(run({ time: 700.4, record: true, before: { time: 700.9, wave: 0 } })).toBe('New best, by less than a second');
    expect(run({ time: 700.9, before: { time: 700.4, wave: 0 } })).toBe('As fast as your best of 11:40');
    expect(run({ time: 700.1, record: true, before: { time: 701.9, wave: 0 } })).toBe('New best, 0:01 faster');
  });
  it('counts waves upwards, whatever the clock says', () => {
    const vigil = (wave: number, best: number): string => run({ kind: 'waves', victory: wave > best, record: wave > best, wave, before: { time: 0, wave: best } });
    expect(vigil(9, 0)).toBe('Wave 9 is the mark to beat now');
    expect(vigil(9, 8)).toBe('New best, 1 wave further');
    expect(vigil(9, 6)).toBe('New best, 3 waves further');
    expect(vigil(6, 9)).toBe('3 waves short of your best, wave 9');
    expect(vigil(8, 9)).toBe('1 wave short of your best, wave 9');
    expect(vigil(9, 9)).toBe('As far as your best, wave 9');
    expect(vigil(0, 0)).toBe('The first wave was the last');
  });
  it('names shares, ends and roads', () => {
    expect([share(0.496), share(0.0051), share(0.0004), share(1)]).toEqual(['50%', '1%', '< 1%', '100%']);
    expect([outcome({ kind: 'waves', victory: false, wave: 7 }), outcome({ kind: 'dungeon', victory: true, wave: 0 }), outcome({ kind: 'bossrush', victory: false, wave: 0 })]).toEqual(['Wave 7', 'Won', 'Fell']);
    expect(nameOfRun({ kind: 'dungeon', daily: '2026-12-25' })).not.toBe(nameOfRun({ kind: 'dungeon', daily: null }));
  });
  it('knows today and yesterday, across the turn of a year too', () => {
    const now = new Date(2027, 0, 1, 0, 30);
    expect(['2027-01-01', '2026-12-31', '2026-12-30'].map((d) => dayName(d, now))).toEqual(['Today', 'Yesterday', '30 Dec']);
  });
});

describe('the figure of the character panel', () => {
  const HELMS = [null, ...GEAR_BASES.helm];
  const CHESTS = [null, ...GEAR_BASES.chest];
  afterEach(() => vi.unstubAllGlobals());

  it('has its pictures for whatever he wears, all in the frame of the first one', () => {
    /** Width and height of a WebP with transparency, from its VP8X header. */
    const frame = (url: string): (string | number)[] => { const b = readFileSync(`public${url}`); return [b.toString('latin1', 12, 16), b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1]; };
    for (const classId of CLASSES) for (const helm of HELMS) for (const chest of CHESTS) {
      const layers = wornOutfit(classId, helm, chest) ?? plainOutfit(classId);
      expect(layers.map(frame), `${classId} ${helm} ${chest}`).toEqual(layers.map(() => ['VP8X', 600, 1170]));
    }
  });

  it('needs no layer for the look he starts in, and otherwise the chest first and the helm made for it', () => {
    for (const classId of CLASSES) {
      const hero = GEAR_HEROES[classId]!;
      expect(plainOutfit(classId)).toEqual([`/assets/ui/heroes/${hero}.webp`]);
      expect(wornOutfit(classId, null, null)).toBeNull();
      expect(wornOutfit(classId, DEFAULT_SHAPE[hero].helm, DEFAULT_SHAPE[hero].chest)).toBeNull();
    }
    const dressed = (name: string): string[] => ['', '-coif'].map((helm) => `/assets/ui/heroes/gear/${name}${helm}.webp`);
    expect(wornOutfit(ClassId.Penitent, 'coif', null)).toEqual(dressed('penitent-plate_penitent'));
    expect(wornOutfit(ClassId.Rimebinder, 'coif', 'hauberk')).toEqual(dressed('rimebinder-hauberk'));
    // A base that borrows a shape stands there in its own dye, also where the shape is the body he starts with.
    for (const hero of GEAR_HEROES) expect(GEAR_SHAPES[hero].rags_saint).toBe('robe_mourner');
    expect(wornOutfit(ClassId.Penitent, 'coif', 'rags_saint')).toEqual(dressed('penitent-rags_saint'));
    expect(wornOutfit(ClassId.Rimebinder, null, 'rags_saint')).toEqual(['', '-hood_votive'].map((helm) => `/assets/ui/heroes/gear/rimebinder-rags_saint${helm}.webp`));
    expect(wornOutfit(ClassId.Penitent, null, 'something else')).toBeNull();
  });

  it('shows no open neck when a build lacks the helm', async () => {
    const files = ['ui/heroes/penitent.webp', 'ui/heroes/gear/penitent-hauberk.webp', 'ui/heroes/gear/penitent-hauberk-coif.webp'];
    vi.stubGlobal('document', { getElementById: () => ({ textContent: JSON.stringify(Object.fromEntries(files.map((f) => [f, f]))), dataset: {} }) });
    vi.resetModules();
    const built: typeof ItemArt = await import('../src/game/ui/panels/item-art');
    expect(built.wornOutfit(ClassId.Penitent, 'coif', 'hauberk')).toHaveLength(2);
    expect(built.wornOutfit(ClassId.Penitent, 'crown_nails', 'hauberk')).toBeNull();
    expect(built.plainOutfit(ClassId.Rimebinder)).toEqual([]);
  });

  /** A figure whose pictures arrive, or fail, when the test says so. `seen` is everything it showed after the first moment. */
  function stand(first: string[], plain: string[]) {
    const asked = new Map<string, { resolve: () => void; reject: (why: Error) => void }>();
    vi.stubGlobal('Image', class {
      src = '';
      decode(): Promise<void> { return new Promise((resolve, reject) => void asked.set(this.src, { resolve, reject })); }
    });
    const figure = new Figure(first, plain);
    const seen: string[] = [];
    figure.watch(() => seen.push(figure.outfit.join('+')));
    const settle = (): Promise<void> => new Promise((done) => setTimeout(done));
    return {
      figure, seen, asked,
      wear: async (...outfit: string[]) => { void figure.wear(outfit, plain); await settle(); },
      arrive: async (...urls: string[]) => { for (const url of urls) { asked.get(url)!.resolve(); await settle(); } },
      fail: async (url: string) => { asked.get(url)!.reject(new Error('broken')); await settle(); },
    };
  }

  it('keeps the old pictures until both new ones are there, in whatever order they come', async () => {
    const f = stand(['a', 'a-helm'], ['a-plain']);
    expect(f.figure.outfit).toEqual(['a-plain']);
    await f.wear('a', 'a-helm');
    await f.arrive('a');
    expect(f.seen).toEqual([]);
    await f.arrive('a-helm');
    await f.wear('a', 'a-hood');
    await f.arrive('a-hood');
    expect(f.seen).toEqual(['a+a-helm', 'a+a-hood']);
    // What was there once needs no second request, also not when the panel opens again.
    f.asked.clear();
    await f.wear('a', 'a-helm');
    expect(f.asked.size).toBe(0);
    expect(f.seen.at(-1)).toBe('a+a-helm');
    expect(new Figure(['a', 'a-hood'], ['a-plain']).outfit).toEqual(['a', 'a-hood']);
  });

  it('ends on the last of several quick changes, however late the others come', async () => {
    const f = stand(['b-plain'], ['b-plain']);
    await f.wear('b', 'b-1');
    await f.wear('b', 'b-2');
    await f.wear('b', 'b-3');
    await f.arrive('b', 'b-3', 'b-1', 'b-2');
    expect(f.seen).toEqual(['b+b-3']);
  });

  it('falls back to the plain picture when one of two fails, and asks again the next time', async () => {
    const f = stand(['c-plain'], ['c-plain']);
    await f.wear('c', 'c-helm');
    await f.arrive('c');
    await f.fail('c-helm');
    expect(f.seen).toEqual(['c-plain']);
    await f.wear('c', 'c-helm');
    await f.arrive('c-helm');
    expect(f.seen).toEqual(['c-plain', 'c+c-helm']);
  });

  describe('while the pictures hang', () => {
    beforeEach(() => void vi.useFakeTimers());
    afterEach(() => void vi.useRealTimers());
    const wait = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);
    /** Somebody dressed, with both pictures there. */
    async function dressed(hero: string) {
      const f = stand([`${hero}-plain`], [`${hero}-plain`]);
      void f.figure.wear([hero, `${hero}-helm`], [`${hero}-plain`]);
      for (const url of [hero, `${hero}-helm`]) f.asked.get(url)!.resolve();
      await wait(1);
      expect(f.seen).toEqual([`${hero}+${hero}-helm`]);
      f.seen.length = 0;
      return f;
    }

    it('keeps the old clothes for 0.8 s and no longer, and puts the new ones on when they come after all', async () => {
      const f = await dressed('e');
      void f.figure.wear(['e2', 'e2-helm'], ['e-plain']);
      f.asked.get('e2')!.resolve();
      await wait(799);
      expect(f.seen).toEqual([]);
      await wait(1);
      expect(f.seen).toEqual(['e-plain']);
      await wait(60_000);
      f.asked.get('e2-helm')!.resolve();
      await wait(1);
      expect(f.seen).toEqual(['e-plain', 'e2+e2-helm']);
    });

    it('forgets the limit of an outfit that he has changed since', async () => {
      const f = await dressed('h');
      void f.figure.wear(['h2', 'h2-helm'], ['h-plain']);
      await wait(500);
      void f.figure.wear(['h', 'h-helm'], ['h-plain']);
      await wait(2000);
      expect(f.figure.outfit).toEqual(['h', 'h-helm']);
      expect(f.seen).not.toContain('h-plain');
    });

    it('never stands there as the other hero', async () => {
      const f = await dressed('g');
      void f.figure.wear(['k', 'k-helm'], ['k-plain']);
      // Before anything else happens: not for one frame.
      expect(f.seen).toEqual(['k-plain']);
      await wait(2000);
      expect(f.figure.outfit).toEqual(['k-plain']);
      f.asked.get('k')!.resolve();
      f.asked.get('k-helm')!.resolve();
      await wait(1);
      expect(f.figure.outfit).toEqual(['k', 'k-helm']);
      // His pictures are there now: back and forth he is dressed at once.
      f.seen.length = 0;
      void f.figure.wear(['g', 'g-helm'], ['g-plain']);
      await wait(1);
      void f.figure.wear(['k', 'k-helm'], ['k-plain']);
      await wait(1);
      expect(f.seen).toEqual(['g+g-helm', 'k+k-helm']);
    });
  });

  it('is dressed when the panel opens for the first time, because what he wears was loaded before', async () => {
    const asked: string[] = [];
    vi.stubGlobal('Image', class {
      src = '';
      async decode(): Promise<void> {
        asked.push(this.src);
        if (this.src.includes('nail')) throw new Error('broken');
      }
    });
    // A new hero needs none, and one that fails is left to the figure.
    warmOutfit(ClassId.Penitent, 'greathelm', 'plate_penitent');
    warmOutfit(ClassId.Penitent, 'crown_nails', 'robe_mourner');
    expect(asked).toHaveLength(2);
    warmOutfit(ClassId.Penitent, 'coif', 'hauberk');
    await new Promise((done) => setTimeout(done));
    const outfit = wornOutfit(ClassId.Penitent, 'coif', 'hauberk')!;
    expect(new Figure(outfit, plainOutfit(ClassId.Penitent)).outfit).toEqual(outfit);
  });
});
