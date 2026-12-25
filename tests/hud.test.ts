import { beforeAll, describe, expect, it, vi } from 'vitest';
import { Ev, HitFlag } from '@/game/core/events';
import { Affix, EnemyType, LootKind, Rarity } from '@/game/core/ids';
import { freeEnemy } from '@/game/sim/enemies';
import { SKILLS } from '@/game/sim/tuning';
import { Notice } from '@/game/sim/director';
import { CombatText, formatNumber, popScale, textLife } from '@/game/ui/combat-text';
import { isSafeCamp, Meter } from '@/game/ui/hud';
import { frameTint, ICON_IDS } from '@/game/ui/icons';
import { MessageLog } from '@/game/ui/log';
import { affixList, eliteName } from '@/game/ui/nameplates';
import { Toast, Toasts } from '@/game/ui/toasts';
import type { World } from '@/game/sim/world';
import { arena, dummy } from './sim-arena';

/** Elements that somebody has put into the HUD. */
const onScreen = new Set<HTMLElement>();
/** Drawing is judged in dev/hud.html; here a canvas that swallows every call is enough. */
beforeAll(() => {
  const ctx: unknown = new Proxy({ canvas: {} }, {
    get: (t, k) => (k === 'canvas' ? t.canvas : k === 'measureText' ? () => ({ width: 1 }) : () => ctx),
    set: () => true,
  });
  const element = (): object => ({
    width: 0, height: 0, getContext: () => ctx, style: {}, classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {}, append() {}, replaceChildren() {},
    remove(this: HTMLElement) { onScreen.delete(this); },
  });
  vi.stubGlobal('document', { createElement: element });
  vi.stubGlobal('Path2D', class {});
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

describe('messages', () => {
  const event = (type: number, a = 0): World => ({
    events: { count: 1, items: [{ type, a, b: 0, v: 0, w: 0 }] }, boss: 0, enemies: { type: [EnemyType.Boss] },
    level: { name: 'Mourngate', zones: [{ name: 'Cloister' }, { name: 'Crypt' }, { name: 'Choir' }] },
  }) as unknown as World;
  const setup = (): { t: Toasts; cards: () => string[]; enter: (zone: number) => void; wait: (seconds: number) => void } => {
    onScreen.clear();
    const t = new Toasts({ append: (el: HTMLElement) => onScreen.add(el) } as unknown as HTMLElement);
    return {
      t,
      cards: () => [...onScreen].map((el) => el.className.replace('hud-card hud-card-', '')).sort(),
      enter: (zone) => t.onEvents(event(Ev.ZoneEnter, zone), 1),
      wait: (seconds) => { for (let i = 0; i < seconds * 60; i++) t.update(1 / 60); },
    };
  };

  it('never name a place the hero has left', () => {
    const { cards, enter, wait } = setup();
    enter(0);
    wait(0.5);
    expect(cards()).toEqual(['big']);
    enter(1);
    wait(0.3);
    expect(cards()).toEqual(['zone']);
  });

  it('drop the title of a place that was still waiting for its turn', () => {
    const { t, cards, enter, wait } = setup();
    t.message('Something else first.');
    enter(0);
    enter(1);
    wait(3.2);
    expect(cards()).toEqual(['zone']);
  });

  it('leave the screen to the boss, then catch up', () => {
    const { t, cards, enter, wait } = setup();
    enter(0);
    wait(0.5);
    enter(2);
    t.message('The gate falls shut behind you.');
    t.toast(Toast.EliteSlain);
    t.bossAppears(event(Ev.ZoneEnter, 2));
    wait(0.3);
    t.toast(Toast.ZoneCleared);
    enter(1);
    wait(0.3);
    expect(cards()).toEqual(['boss']);
    wait(3.2);
    expect(cards()).toEqual(['line', 'side']);
  });
});

describe('state of the hero', () => {
  it('is not safe in the camp while an enemy is near, whatever its slot', () => {
    const w = arena({ stations: [{ kind: 'smith', x: 2, z: 0 }] });
    expect(isSafeCamp(w)).toBe(true);
    const bodies = Array.from({ length: 6 }, () => dummy(w, 5, 5));
    // The older bodies are cleared away: fewer slots in use than the number of the last one.
    for (const i of bodies.slice(0, 5)) freeEnemy(w, i);
    expect(w.enemies.used).toBeLessThanOrEqual(bodies[5]!);
    expect(isSafeCamp(w)).toBe(false);
    w.enemies.x[bodies[5]!] = 18;
    expect(isSafeCamp(w)).toBe(true);
  });

  it('is spoken as numbers, at most twice per second', () => {
    const attrs: Record<string, string> = {};
    let writes = 0;
    const m = new Meter();
    m.el.setAttribute = (k: string, v: string): void => { attrs[k] = v; writes++; };
    for (let i = 0; i < 120; i++) m.update(1 / 60, 500 - i, 500);
    expect(writes).toBeLessThanOrEqual(5 * 3);
    m.update(1, 0.4, 500);
    expect(attrs).toEqual({ 'aria-valuemax': '500', 'aria-valuenow': '1', 'aria-valuetext': '1 of 500' });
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
