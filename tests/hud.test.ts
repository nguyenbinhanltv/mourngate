import { beforeAll, describe, expect, it, vi } from 'vitest';
import { Ev, HitFlag } from '@/game/core/events';
import { Affix, LootKind, Rarity } from '@/game/core/ids';
import { SKILLS } from '@/game/sim/tuning';
import { Notice } from '@/game/sim/director';
import { CombatText, formatNumber, popScale, textLife } from '@/game/ui/combat-text';
import { frameTint, ICON_IDS } from '@/game/ui/icons';
import { MessageLog } from '@/game/ui/log';
import { affixList, eliteName } from '@/game/ui/nameplates';
import { Toast } from '@/game/ui/toasts';
import type { World } from '@/game/sim/world';

/** Drawing is judged in dev/hud.html; here a canvas that swallows every call is enough. */
beforeAll(() => {
  const ctx: unknown = new Proxy({ canvas: {} }, {
    get: (t, k) => (k === 'canvas' ? t.canvas : k === 'measureText' ? () => ({ width: 1 }) : () => ctx),
    set: () => true,
  });
  const element = (): object => ({ width: 0, height: 0, getContext: () => ctx, style: {}, classList: { add() {}, remove() {} }, setAttribute() {}, append() {} });
  vi.stubGlobal('document', { createElement: element });
});

describe('number format', () => {
  it('matches the measured strings', () => {
    const want: Record<string, string> = { 7: '7', 999: '999', 1000: '1,000', 9277: '9,277', 32600: '32.6k', 130000: '130k', 6215000: '6,215k', 28100000: '28.1M' };
    for (const [v, s] of Object.entries(want)) expect(formatNumber(Number(v))).toBe(s);
  });
  it('never jumps back at the borders between styles', () => {
    const value = (s: string): number => parseFloat(s.replace(/,/g, '')) * (s.endsWith('M') ? 1e6 : s.endsWith('k') ? 1e3 : 1);
    let last = 0;
    for (let v = 1; v < 5e7; v = Math.ceil(v * 1.013)) {
      const shown = value(formatNumber(v));
      expect(shown).toBeGreaterThanOrEqual(last);
      expect(Math.abs(shown - v) / v).toBeLessThan(0.51);
      last = shown;
    }
  });
});

describe('damage numbers', () => {
  it('slam in large, undershoot and settle', () => {
    for (const size of [0, 1]) {
      expect(popScale(size, 0)).toBeGreaterThan(1.7);
      expect(popScale(size, 0)).toBeLessThan(1.95);
      let low = 9;
      for (let ms = 80; ms <= 170; ms++) low = Math.min(low, popScale(size, ms / 1000));
      expect(low).toBeLessThan(0.95);
      expect(popScale(size, 0.24)).toBeCloseTo(1, 2);
    }
    expect(textLife(0)).toBeCloseTo(0.67, 2);
    expect(textLife(1)).toBeCloseTo(0.93, 1);
  });

  it('gather quick hits on one target, keep crits apart, and never exceed the pool', () => {
    const t = new CombatText();
    t.add(3, 0, 1, 0, 100, 0);
    t.add(3, 0, 1, 0, 100, 0);
    expect(t.count).toBe(1);
    t.add(3, 0, 1, 0, 100, HitFlag.Crit);
    t.add(4, 0, 1, 0, 100, 0);
    expect(t.count).toBe(3);
    for (let i = 0; i < 500; i++) t.add(i, 0, 1, 0, 50, 0);
    expect(t.count).toBe(60);
    t.clear();
    expect(t.count).toBe(0);
  });
});

describe('message log', () => {
  const setup = (): { log: MessageLog; shown: () => string[]; find: (kind: number, value: number, rarity?: number) => void } => {
    const log = new MessageLog({ append() {} } as unknown as HTMLElement);
    const lines = (log as unknown as { lines: { el: HTMLElement }[] }).lines;
    const find = (kind: number, value: number, rarity = 0): void => {
      log.onEvents({ events: { count: 1, items: [{ type: Ev.LootPickup, w: kind, b: rarity, v: value }] }, lootItems: new Map([[7, { name: 'Ash Heart', rarity: Rarity.Rare }]]) } as unknown as World, 12);
    };
    return { log, find, shown: () => lines.filter((l) => !l.el.hidden).map((l) => l.el.textContent!) };
  };

  it('counts coins of one burst together and starts a new line for the next', () => {
    const { log, find, shown } = setup();
    find(LootKind.Gold, 1100);
    log.update(0.5);
    find(LootKind.Material, 2);
    find(LootKind.Gold, 140);
    expect(shown()).toEqual(['+1,240 gold', '+2 ash']);
    log.update(2);
    find(LootKind.Gold, 5);
    find(LootKind.Material, 1, Rarity.Legendary);
    expect(shown()).toEqual(['+1,240 gold', '+2 ash', '+5 gold', '+1 grave sigil']);
  });

  it('keeps the newest six lines and lets them go after nine seconds', () => {
    const { log, find, shown } = setup();
    for (let i = 0; i < 8; i++) log.say(`line ${i}`, '#fff');
    expect(shown()).toEqual(['line 2', 'line 3', 'line 4', 'line 5', 'line 6', 'line 7']);
    log.update(5);
    find(LootKind.Item, 7);
    log.update(5);
    expect(shown()).toEqual(['Ash Heart']);
  });
});

describe('art and names', () => {
  it('has an icon and a frame for every skill', () => {
    for (const list of Object.values(SKILLS)) for (const s of list) {
      if (s.id !== 'evade' && s.id !== 'potion') expect(ICON_IDS).toContain(s.id);
      expect(frameTint(s.id)).toHaveLength(3);
    }
  });
  it('has an icon for every affix', () => {
    const all = Object.values(Affix).reduce((m, b) => m | b, 0);
    expect(affixList(all)).toHaveLength(Object.keys(Affix).length);
    for (const name of affixList(all)) expect(ICON_IDS).toContain(name.toLowerCase());
  });
  it('names an elite the same way for its whole life', () => {
    expect(eliteName(0.37)).toBe(eliteName(0.37));
    const names = new Set(Array.from({ length: 60 }, (_, i) => eliteName((i * 0.618034) % 1)));
    expect(names.size).toBeGreaterThan(40);
  });
  it('knows every message of the director', () => {
    for (const [name, id] of Object.entries(Notice)) expect((Toast as Record<string, number>)[name]).toBe(id);
  });
});
