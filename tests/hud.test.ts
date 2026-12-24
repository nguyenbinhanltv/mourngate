import { beforeAll, describe, expect, it, vi } from 'vitest';
import { HitFlag } from '@/game/core/events';
import { Affix } from '@/game/core/ids';
import { SKILLS } from '@/game/sim/tuning';
import { Notice } from '@/game/sim/director';
import { CombatText, formatNumber, popScale, textLife } from '@/game/ui/combat-text';
import { frameTint, ICON_IDS } from '@/game/ui/icons';
import { affixList, eliteName } from '@/game/ui/nameplates';
import { Toast } from '@/game/ui/toasts';

/** Drawing is judged in dev/hud.html; here a canvas that swallows every call is enough. */
beforeAll(() => {
  const ctx: unknown = new Proxy({ canvas: {} }, {
    get: (t, k) => (k === 'canvas' ? t.canvas : k === 'measureText' ? () => ({ width: 1 }) : () => ctx),
    set: () => true,
  });
  vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) });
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
