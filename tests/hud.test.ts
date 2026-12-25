import { beforeAll, describe, expect, it, vi } from 'vitest';
import { Ev, HitFlag } from '@/game/core/events';
import { Affix, BellEnd, BellRule, BuffId, ClassId, EnemyType, LootKind, Rarity, Slot } from '@/game/core/ids';
import { freeEnemy } from '@/game/sim/enemies';
import { BELL, ENEMIES, SKILLS } from '@/game/sim/tuning';
import { SCRIPTS } from '@/game/sim/boss';
import { Notice } from '@/game/sim/director';
import { Source } from '@/game/sim/ledger';
import { BELL_CUT, BELL_WORDS, bellLine, STANDING_BELL } from '@/game/ui/bell-words';
import { BOSS_WORDS } from '@/game/ui/boss-words';
import { CombatText, formatNumber, popScale, textLife } from '@/game/ui/combat-text';
import type { IsoCam } from '@/game/render/types';
import type { Cursor } from '@/game/ui/cursor';
import { calledFaintly, calledSlot, isSafeCamp, Meter } from '@/game/ui/hud';
import { legendOf } from '@/game/ui/minimap';
import { runDetail } from '@/game/run-detail';
import { frameTint, ICON_IDS, iconName } from '@/game/ui/icons';
import { MessageLog } from '@/game/ui/log';
import { BAR_ROOM, LootLabels, trayCount } from '@/game/ui/loot-labels';
import { DANGER, Look, startCalm } from '@/game/ui/look';
import { affixList, eliteName, type Overlay } from '@/game/ui/nameplates';
import { BACKUP_KEY, SAVE_KEY } from '@/game/systems/save';
import { generateDungeon } from '@/game/systems/dungeon-gen';
import { buildMourngate } from '@/game/systems/levels/mourngate';
import { createProfile } from '@/game/systems/profile';
import { Toast, Toasts } from '@/game/ui/toasts';
import type { World } from '@/game/sim/world';
import { arena, dummy } from './sim-arena';

/** Elements that somebody has put into the HUD. */
const onScreen = new Set<HTMLElement>();
/** Drawing is judged in dev/hud.html; here a canvas that swallows every call is enough. */
beforeAll(() => {
  const ctx: unknown = new Proxy({ canvas: {} }, {
    get: (t, k) => (k === 'canvas' ? t.canvas : k === 'measureText' ? (text: string) => ({ width: text.length * 9 }) : () => ctx),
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

describe('names on the ground', () => {
  type Box = readonly [x: number, y: number, w: number, h: number];
  const U = 10.8;
  const METRE = 40;
  /** Drops heaps of ash; `z` is how far below the middle of a screen of 1920 x 1080 they lie, in metres of 40 pixels. */
  function stage(spots: readonly (readonly [x: number, z: number])[]): { w: World; cursor: Cursor; frame: (scroll?: number) => Box[] } {
    const w = arena();
    const l = w.loot;
    spots.forEach(([x, z], i) => {
      l.active[i] = 1;
      l.kind[i] = LootKind.Material;
      l.amount[i] = 100 + i;
      l.t[i] = 5;
      l.x[i] = x;
      l.z[i] = z;
    });
    l.used = spots.length;
    const labels = new LootLabels();
    labels.resize(U);
    const cursor = { x: 0, y: 0, inside: true, hoverLoot: -1, hoverStation: -1 } as Cursor;
    let plates: Box[] = [];
    let scroll = 0;
    const ctx = document.createElement('canvas').getContext('2d');
    const o = { ctx, dpr: 1, u: U, width: 1920, height: 1080, touch: (...box: Box) => plates.push(box) } as unknown as Overlay;
    const cam = {
      worldToScreen(x: number, _y: number, z: number, out: { x: number; y: number; visible: boolean }) {
        Object.assign(out, { x: 960 + x * METRE, y: 540 + z * METRE + scroll, visible: true });
      },
    } as unknown as IsoCam;
    return { w, cursor, frame: (by = 0) => { plates = []; scroll += by; labels.draw(o, w, cam, cursor, 1 / 60); return plates; } };
  }
  const meets = (a: Box, b: Box): boolean => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] - 0.5 && b[1] < a[1] + a[3] - 0.5;
  const bar: Box = [960 - BAR_ROOM.half * U, BAR_ROOM.top * U, BAR_ROOM.half * 2 * U, (100 - BAR_ROOM.top) * U];

  it('stand over the skill bar and the globes, never behind them', () => {
    const { frame } = stage(Array.from({ length: 24 }, (_, i) => [-11.5 + i, 9 + (i % 4)] as const));
    const plates = frame();
    expect(plates).toHaveLength(24);
    for (const [i, a] of plates.entries()) {
      expect(meets(a, bar), `${a}`).toBe(false);
      for (const b of plates.slice(i + 1)) expect(meets(a, b), `${a} on ${b}`).toBe(false);
    }
  });
  it('stay off the bar in every frame while the hero walks away', () => {
    const { frame } = stage([[0, 2], [0.2, 2.4], [-10, 3], [10, 3], [12, 1]]);
    for (let k = 0; k < 90; k++) for (const a of frame(9)) expect(meets(a, bar), `frame ${k}: ${a}`).toBe(false);
  });
  it('stay where the thing lies beside the bar and above it', () => {
    const { frame } = stage([[16, 11], [0, 3]]);
    const height = Math.ceil(2.4 * U);
    expect(frame().map(([, y]) => y).sort((a, b) => a - b)).toEqual([3, 11].map((z) => Math.round(540 + z * METRE - 1.2 * U - height / 2)));
  });
  it('are picked where they are drawn', () => {
    const { frame, cursor } = stage([[0, 12]]);
    const [x, y, w, h] = frame()[0]!;
    Object.assign(cursor, { x: x + w / 2, y: y + h / 2 });
    frame();
    expect(cursor.hoverLoot).toBe(0);
    Object.assign(cursor, { y: 540 + 12 * METRE });
    frame();
    expect(cursor.hoverLoot).toBe(-1);
  });
});

describe('pickup tray', () => {
  it('writes every sum with at most four signs, and never counts down', () => {
    expect([999, 1240, 9949, 9950, 32_600, 130_000, 999_499].map(trayCount)).toEqual(['999', '1.2k', '9.9k', '10k', '33k', '130k', '999k']);
    let last = 0;
    for (let n = 1; n < 9e7; n = Math.ceil(n * 1.011)) {
      const text = trayCount(n);
      const shown = parseFloat(text) * (text.endsWith('M') ? 1e6 : text.endsWith('k') ? 1e3 : 1);
      expect(text.length, text).toBeLessThanOrEqual(4);
      expect(shown, text).toBeGreaterThanOrEqual(last);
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

  it('number the rounds, but not the great enemies', () => {
    const { t } = setup();
    const banner = vi.spyOn(t, 'banner');
    t.toast(Toast.WaveStart, 4);
    t.toast(Toast.BossSlain, EnemyType.Boss);
    expect(banner.mock.calls.map((c) => c[1])).toEqual(['Vigil IV', 'The Cantor is silent']);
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

  it('do not call to a round that has begun long ago', () => {
    const { t, cards, wait } = setup();
    t.toast(Toast.WaveStart, 1);
    t.bossAppears(event(Ev.ZoneEnter));
    wait(4);
    expect(cards()).toEqual([]);
    t.message('The ground stirs.');
    t.toast(Toast.WaveStart, 2);
    t.toast(Toast.WaveCleared, 2);
    wait(3.2);
    expect(cards()).toEqual(['big']);
  });
});

describe('the words of a standing bell', () => {
  const event = (type: number, b: number, v = 0): World => ({
    events: { count: 1, items: [{ type, a: 0, b, v, w: 0 }] }, boss: -1, hero: { classId: ClassId.Penitent }, level: { name: 'Mourngate', zones: [{ name: 'Cloister' }] },
  }) as unknown as World;
  const setup = (): { t: Toasts; cards: () => string[]; wait: (seconds: number) => void } => {
    onScreen.clear();
    const t = new Toasts({ append: (el: HTMLElement) => onScreen.add(el) } as unknown as HTMLElement);
    return { t, cards: () => [...onScreen].map((el) => el.className.replace('hud-card hud-card-', '')).sort(), wait: (seconds) => { for (let i = 0; i < seconds * 60; i++) t.update(1 / 60); } };
  };

  it('stand on the screen before the rule holds, whatever else is being said', () => {
    const { t, cards, wait } = setup();
    t.message('Something else first.');
    t.levelUp(4, '');
    t.onEvents(event(Ev.BellRung, BellRule.Step), 1);
    wait(0.3);
    expect(cards()).toEqual(['big']);
    // What nobody could read yet comes back.
    wait(5.6);
    expect(cards()).toEqual(['line']);
  });

  it('answer a pack that fell in time, and say why a rule was cut short', () => {
    const { t, cards, wait } = setup();
    const message = vi.spyOn(t, 'message');
    t.onEvents(event(Ev.BellPaid, BellRule.Dead), 1);
    wait(0.1);
    expect(cards()).toEqual(['side']);
    for (const why of Object.values(BellEnd)) t.onEvents(event(Ev.BellOver, BellRule.Dead, why), 1);
    expect(message.mock.calls).toEqual([[BELL_CUT[BellEnd.Silenced]]]);
  });

  it('fit the banner, have a picture each and a line on the last page', () => {
    const icons = BELL_WORDS.map((b) => b.icon);
    // The tile of the buff looks its picture up by the same name.
    expect(icons).toEqual(Object.values(BellRule).map((rule) => Object.entries(BuffId).find(([, id]) => id === BuffId.BellDead + rule)![0].toLowerCase()));
    BELL_WORDS.forEach(({ icon }, rule) => {
      expect(ICON_IDS).toContain(icon);
      for (const classId of [ClassId.Penitent, ClassId.Rimebinder]) expect(bellLine(rule, classId).length, bellLine(rule, classId)).toBeLessThanOrEqual(56);
    });
    // The Rimebinder has no change of vow: the line names the skill he finds in his bar.
    expect(bellLine(BellRule.Vow, ClassId.Penitent)).toBe('Each Change of Vow tolls. Your next core skill is free.');
    expect(bellLine(BellRule.Vow, ClassId.Rimebinder)).toBe('Each Umbral Veil tolls. Your next core skill is free.');
    const w = arena();
    BELL_WORDS.forEach((_, rule) => { w.run.bySource[Source.Bell + rule] = 9 - rule; });
    expect(runDetail(w).damage.map((d) => d.name)).toEqual(BELL_WORDS.map((b) => b.name));
  });
});

describe('what a standing bell asks for', () => {
  it('glows on the key of the skill that tolls, while it is ready, and on none for the bell across the water', () => {
    const w = arena();
    const h = w.hero;
    expect(calledSlot(w), 'no bell').toBe(-1);
    w.bells.gathered = BELL.dead.most;
    for (const [rule, slot] of [[BellRule.Dead, Slot.Core], [BellRule.Far, -1], [BellRule.Vow, Slot.Swap], [BellRule.Step, Slot.Evade]] as const) {
      w.bells.rule = rule;
      expect(calledSlot(w), `rule ${rule}`).toBe(slot);
      if (slot < 0) continue;
      h.cooldown[slot] = 0.5;
      h.charges[slot] = 1;
      expect(calledSlot(w), 'another charge is left').toBe(slot);
      h.charges[slot] = 0;
      expect(calledSlot(w), 'cooling').toBe(-1);
      h.cooldown[slot] = 0;
      h.dead = 1;
      expect(calledSlot(w), 'fallen').toBe(-1);
      h.dead = 0;
    }
  });

  it('asks for patience until all the dead are there that he can gather, and is silent about one or two', () => {
    const w = arena();
    w.bells.rule = BellRule.Dead;
    const say = (n: number): string => (w.bells.gathered = n, calledSlot(w) !== Slot.Core ? 'dark' : calledFaintly(w) ? 'faint' : 'full');
    expect(Array.from({ length: BELL.dead.most + 1 }, (_, n) => say(n))).toEqual(['dark', 'dark', 'dark', 'faint', 'faint', 'faint', 'full']);
    w.bells.rule = BellRule.Vow;
    expect([calledSlot(w), calledFaintly(w)]).toEqual([Slot.Swap, false]);
  });

  it('stands in the legend of the map only where a bell hangs', () => {
    const named = (l: Parameters<typeof legendOf>[0]): string[] => legendOf(l).flat().map(([, name]) => name);
    const without = named(buildMourngate());
    expect(without).not.toContain(STANDING_BELL);
    expect(without).toContain('Sealed Gate');
    expect(named(generateDungeon(1, 0))).toEqual([...without.slice(0, 3), STANDING_BELL, ...without.slice(3)]);
  });
});

describe('the words of a great enemy', () => {
  /** The interface in front of one of them, and everything it is told to show. */
  const meet = (type: number): { said: () => string[]; seen: () => string[]; appear: () => void; tell: (ev: number, a?: number, b?: number, v?: number) => void; wait: (seconds: number) => void; t: Toasts; card: () => unknown[][] } => {
    const t = new Toasts({ append() {} } as unknown as HTMLElement);
    const say = vi.spyOn(t, 'say');
    const message = vi.spyOn(t, 'message');
    const intro = vi.spyOn(t, 'bossIntro');
    const w = (event?: object): World => ({
      events: { count: event ? 1 : 0, items: [event] }, boss: 0, enemies: { type: [type] }, level: { name: 'Vault', zones: [{ name: 'Vault' }] },
    }) as unknown as World;
    return {
      t,
      said: () => say.mock.calls.map((c) => c.join(': ')),
      seen: () => message.mock.calls.map((c) => c[0]),
      card: () => intro.mock.calls,
      appear: () => t.bossAppears(w()),
      tell: (ev, a = 0, b = 0, v = 0) => t.onEvents(w({ type: ev, a, b, v, w: 0 }), 1),
      wait: (seconds) => { for (let i = 0; i < seconds * 60; i++) t.update(1 / 60); },
    };
  };

  it('exist for each of them, and no two share a line', () => {
    const all: string[] = [];
    for (const type of Object.keys(SCRIPTS).map(Number)) {
      expect(BOSS_WORDS[type], ENEMIES[type]!.name).toBeDefined();
      (function read(node: unknown): void {
        if (typeof node === 'string') all.push(node);
        else if (node) Object.values(node).forEach(read);
      })(BOSS_WORDS[type]);
    }
    expect(all.every((line) => line.length > 0)).toBe(true);
    expect(new Set(all).size).toBe(all.length);
  });

  it('are his own at every moment of the fight', () => {
    const { t, said, seen, card, appear, tell } = meet(EnemyType.Wright);
    const banner = vi.spyOn(t, 'banner');
    appear();
    expect(card()).toEqual([['Wystan, the Blind Coffinwright', 'He has your measure', 'coffin']]);
    tell(Ev.BossPhase, 0, 1);
    tell(Ev.BossPhase, 0, 2);
    tell(Ev.BossPhase, 0, 2, 1);
    expect(seen()).toEqual(['The lid splits. Candlelight leaks through.', 'Hot wax runs down every seam.', 'He stops measuring.']);
    tell(Ev.HeroDeath);
    tell(Ev.EnemyDeath, 0, EnemyType.Wright);
    tell(Ev.Toast, Toast.BossSlain, EnemyType.Wright);
    expect(said()).toEqual([
      'Wystan: Too long for the box. I will take off the ends.', 'Wystan: Then the last one is mine. Lie down beside me.', 'Wystan: No more measuring. Any length will do.',
      'Wystan: A good fit.', 'Wystan: It fits.',
    ]);
    expect(banner.mock.calls[0]!.slice(0, 2)).toEqual(['The lid is closed', 'The Coffinwright rests']);
  });

  it('wait until his name has been read, and are not said after something newer', () => {
    const first = 'Wystan: Stand still. I measure by the sound of your feet.';
    const a = meet(EnemyType.Wright);
    a.appear();
    a.wait(3);
    expect(a.said()).toEqual([]);
    a.wait(1.5);
    expect(a.said()).toEqual([first]);
    const b = meet(EnemyType.Wright);
    b.appear();
    b.tell(Ev.BossPhase, 0, 1);
    b.wait(6);
    expect(b.said()).not.toContain(first);
  });

  it('explain the cord round his body once in a fight', () => {
    const { t, said, tell } = meet(EnemyType.Wright);
    tell(Ev.BossBound);
    tell(Ev.BossBound);
    expect(said()).toEqual(['Wystan: That is my own cord.']);
    t.reset();
    tell(Ev.BossBound);
    expect(said()).toHaveLength(2);
  });

  it('leave Osmund to his voice where he has no line on the screen', () => {
    const { said, appear, tell, wait } = meet(EnemyType.Boss);
    appear();
    wait(6);
    tell(Ev.HeroDeath);
    tell(Ev.EnemyDeath, 0, EnemyType.Boss);
    expect(said()).toEqual([]);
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
  it('has a glyph of its own for everything the end screen can name', () => {
    const w = arena();
    w.run.bySource.fill(1);
    const all = new Set<string>();
    // Only the eight strongest are told, so each gets its turn.
    for (let by = 0; by < w.run.bySource.length; by++) {
      w.run.bySource[by] = 1e6;
      all.add(runDetail(w).damage[0]!.source);
      w.run.bySource[by] = 1;
    }
    expect(all.size).toBeGreaterThan(20);
    for (const source of all) expect(iconName(source), source).not.toBe('quest');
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

describe('how the interface looks', () => {
  /** Linear light of a colour as somebody with this kind of sight gets it (Vienot 1999, and tritan after Brettel). */
  const SIGHT: Record<'full' | 'protan' | 'deutan' | 'tritan', readonly (readonly number[])[]> = {
    full: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    protan: [[0.1124, 0.8876, 0], [0.1124, 0.8876, 0], [0.004, -0.004, 1]],
    deutan: [[0.2928, 0.7072, 0], [0.2928, 0.7072, 0], [-0.0223, 0.0223, 1]],
    tritan: [[1, 0.1274, -0.1274], [0, 0.8739, 0.1261], [0, 0.8739, 0.1261]],
  };
  const seen = (color: string, sight: keyof typeof SIGHT): number[] => {
    const [r, g, b, a] = color.startsWith('#') ? [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16)) : [...color.matchAll(/[\d.]+/g)].map((m) => Number(m[0]));
    const light = [r!, g!, b!].map((v) => (((v * (a ?? 1)) / 255) ** 2.2));
    return SIGHT[sight].map((row) => Math.max(0, row.reduce((sum, k, i) => sum + k * light[i]!, 0)));
  };
  const luma = (c: number[]): number => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
  const contrast = (a: string, b: string, sight: keyof typeof SIGHT): number => {
    const [x, y] = [luma(seen(a, sight)), luma(seen(b, sight))];
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  };

  it('tells life, lost life and wards apart for every kind of sight, in the clear colours', () => {
    const { bar, tail, ward, boss, bossTail, warded, foe, foeTail } = DANGER.clear;
    for (const sight of Object.keys(SIGHT) as (keyof typeof SIGHT)[]) {
      for (const [life, lost] of [[bar[1], tail], [boss[1], bossTail], [foe[1], foeTail]] as const) expect(contrast(life, lost, sight), `${life} on ${lost}, ${sight}`).toBeGreaterThan(3);
      // A ward is not a brighter or darker life but another colour: more blue than yellow. Tritans tell it by its light.
      for (const [blue, life] of [[ward, bar[1]], [warded[1], boss[1]]] as const) {
        const [a, b] = [seen(blue, sight), seen(life, sight)];
        if (sight === 'tritan') expect(contrast(blue, life, sight), `${blue}, ${sight}`).toBeGreaterThan(1.7);
        else expect(a[2]! / Math.max(a[0]!, a[1]!) / (b[2]! / Math.max(b[0]!, b[1]!)), `${blue}, ${sight}`).toBeGreaterThan(5);
      }
    }
    // The red of the game does not manage that: this is why the setting exists.
    expect(contrast(DANGER.ember.bar[1], DANGER.ember.tail, 'protan')).toBeLessThan(3);
  });

  it('paints anew only when a setting changed', () => {
    const look = new Look();
    const { settings } = createProfile();
    expect(look.read(settings)).toBe(false);
    settings.master = 0.1;
    expect(look.read(settings)).toBe(false);
    for (const patch of [{ warnings: 'clear' }, { flashes: 0.4 }, { numberScale: 1.4 }] as const) {
      expect(look.read(Object.assign(settings, patch))).toBe(true);
      expect(look.read(settings)).toBe(false);
    }
    expect(look).toMatchObject({ danger: DANGER.clear, flashes: 0.4, numberScale: 1.4 });
  });

  it('keeps a warning on while it takes the beat out of it', () => {
    const look = new Look();
    expect([look.steady(0), look.steady(0.6), look.steady(1)]).toEqual([0, 0.6, 1]);
    look.flashes = 0.15;
    expect(look.steady(0)).toBeGreaterThan(0.4);
    expect(look.steady(1) - look.steady(0)).toBeLessThan(0.2);
  });

  it('starts calm only for a new player whose system asks for less motion', () => {
    const store = (keys: string[]) => () => ({ getItem: (k: string) => (keys.includes(k) ? '{}' : null) });
    const start = (reduced: boolean, saves: () => Pick<Storage, 'getItem'>): { flashes: number; shake: number } => {
      const { settings } = createProfile();
      startCalm(settings, reduced, saves);
      return { flashes: settings.flashes, shake: settings.shake };
    };
    const usual = start(false, store([]));
    expect(usual.flashes).toBe(1);
    const calm = start(true, store([]));
    expect(calm.shake).toBe(0);
    expect(calm.flashes).toBeLessThan(0.5);
    expect(start(true, store([SAVE_KEY]))).toEqual(usual);
    expect(start(true, store([BACKUP_KEY]))).toEqual(usual);
    expect(start(true, () => { throw new Error('storage is off'); })).toEqual(calm);
  });
});
