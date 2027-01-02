import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { PanelId } from '@/game/api';
import { Ev, HitFlag, type EvType } from '@/game/core/events';
import { Affix, BellEnd, BellRule, BuffId, ClassId, ContractBeat, ContractEnd, ContractKind, ContractState, EnemyType, HeroState, LootKind, Purse, Rarity, Slot } from '@/game/core/ids';
import { buttonFor } from '@/game/core/keys';
import { freeEnemy } from '@/game/sim/enemies';
import { BELL, CONTRACT, ENEMIES, NIGHT, SKILLS } from '@/game/sim/tuning';
import { SCRIPTS } from '@/game/sim/boss';
import { createWorld } from '@/game/sim/create';
import { createNight } from '@/game/sim/night';
import { ChestState, createDirector, Encounter, GroupState, Notice, Objective } from '@/game/sim/director';
import { Source } from '@/game/sim/ledger';
import { BELL_CUT, BELL_WORDS, bellLine, STANDING_BELL } from '@/game/ui/bell-words';
import { BOSS_WORDS } from '@/game/ui/boss-words';
import { CombatText, formatNumber, popScale, textLife } from '@/game/ui/combat-text';
import { beatLine, CONTRACT_MARK, CONTRACT_PAID, CONTRACT_ROWS, CONTRACT_WORDS, contractRows, HAULER_WAITS, lostLine, NAIL_WORDS, PURSE_FOUND, RINGERS_ASK, ROPE_SINKS } from '@/game/ui/contract-words';
import type { IsoCam } from '@/game/render/types';
import type { Cursor } from '@/game/ui/cursor';
import { calledFaintly, calledSlot, isSafeCamp, Meter, oneLess } from '@/game/ui/hud';
import { legendOf } from '@/game/ui/minimap';
import { runDetail } from '@/game/run-detail';
import { frameTint, ICON_IDS, iconName } from '@/game/ui/icons';
import { Lead } from '@/game/ui/lead';
import { MessageLog } from '@/game/ui/log';
import { BAR_ROOM, LEAD_ROOM, LootLabels, trayCount } from '@/game/ui/loot-labels';
import { DANGER, Look, startCalm } from '@/game/ui/look';
import { affixList, eliteName, type Overlay } from '@/game/ui/nameplates';
import { BACKUP_KEY, SAVE_KEY } from '@/game/systems/save';
import { generateDungeon } from '@/game/systems/dungeon-gen';
import { buildMourngate } from '@/game/systems/levels/mourngate';
import type { Profile } from '@/game/systems/items';
import { createProfile } from '@/game/systems/profile';
import { createStats } from '@/game/systems/stats';
import { FULL, WAKING } from '@/game/systems/strength';
import { SkipSign } from '@/game/ui/skip';
import { Toast, Toasts } from '@/game/ui/toasts';
import type { World } from '@/game/sim/world';
import { arena, dummy } from './sim-arena';

/** Elements that somebody has put into the HUD. */
const onScreen = new Set<HTMLElement>();
/** Drawing is judged in dev/hud.html; here a canvas that swallows every call is enough. */
beforeAll(() => {
  const ctx: unknown = new Proxy({ canvas: { style: {} } }, {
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
  function stage(spots: readonly (readonly [x: number, z: number])[], w = arena()): { w: World; labels: LootLabels; cursor: Cursor; frame: (scroll?: number) => Box[] } {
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
    const labels = new LootLabels(new Look());
    labels.resize(U);
    const cursor = { x: 0, y: 0, inside: true, hoverLoot: -1, hoverStation: -1, hoverBell: -1, hoverLid: false } as Cursor;
    let plates: Box[] = [];
    let scroll = 0;
    const ctx = document.createElement('canvas').getContext('2d');
    const o = { ctx, dpr: 1, u: U, width: 1920, height: 1080, touch: (...box: Box) => plates.push(box) } as unknown as Overlay;
    const cam = {
      worldToScreen(x: number, _y: number, z: number, out: { x: number; y: number; visible: boolean }) {
        Object.assign(out, { x: 960 + x * METRE, y: 540 + z * METRE + scroll, visible: true });
      },
    } as unknown as IsoCam;
    return { w, labels, cursor, frame: (by = 0) => { plates = []; scroll += by; labels.draw(o, w, cam, cursor, 1 / 60); return plates; } };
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
  it('stand over the line of a new hero too while it is up', () => {
    const line: Box = [960 - LEAD_ROOM.half * U, LEAD_ROOM.top * U, LEAD_ROOM.half * 2 * U, (BAR_ROOM.top - LEAD_ROOM.top) * U];
    const { labels, frame } = stage([[0, 6], [0.5, 8], [9, 7]]);
    const under = (): number => frame().filter((a) => meets(a, line)).length;
    expect(under()).toBeGreaterThan(0);
    labels.lead = true;
    expect(under()).toBe(0);
    for (const a of frame()) expect(meets(a, bar), `${a}`).toBe(false);
  });
  it('stay where the thing lies beside the bar and above it', () => {
    const { frame } = stage([[16, 11], [0, 3]]);
    const height = Math.ceil(2.4 * U);
    expect(frame().map(([, y]) => y).sort((a, b) => a - b)).toEqual([3, 11].map((z) => Math.round(540 + z * METRE - 1.2 * U - height / 2)));
  });
  it('name no chest and no anvil in the night, where neither opens', () => {
    const { w, frame } = stage([]);
    w.level = { ...w.level, stations: [{ kind: 'chest', x: w.hero.x + 1, z: w.hero.z }] };
    expect(frame()).toHaveLength(1);
    w.director = createDirector(w.level, 'night');
    frame();
    expect(frame()).toHaveLength(0);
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
  it('tell at the nailed coffin how many nails hold, below its name, until it opens', () => {
    const { w, frame, cursor } = stage([], arena({ contract: { kind: ContractKind.Lid, x: 3, z: 0, rotY: 0, seed: 0.4, gifts: [0, 0, 0], every: 1, bell: -1 } }));
    const [name, nails] = frame().sort((a, b) => a[1] - b[1]);
    expect(nails![1]).toBeGreaterThanOrEqual(name![1] + name![3]);
    for (const [x, y, wide, high] of [name!, nails!]) {
      Object.assign(cursor, { x: x + wide / 2, y: y + high / 2 });
      frame();
      expect([cursor.hoverLid, cursor.hoverBell, cursor.hoverStation]).toEqual([true, -1, -1]);
    }
    w.contract.state = ContractState.Running;
    expect(frame()).toEqual([]);
    expect(cursor.hoverLid).toBe(false);
  });
  it('of places keep off the wide banner while it is up', () => {
    const coffin = (x: number): ReturnType<typeof stage> => stage([[0, -9]], arena({ contract: { kind: ContractKind.Lid, x, z: 0, rotY: 0, seed: 0.4, gifts: [0, 0, 0], every: 1, bell: -1 } }));
    const { labels, frame } = coffin(3);
    expect(frame(-9 * METRE), 'the coffin and a heap of ash').toHaveLength(3);
    labels.banner = true;
    expect(frame(), 'only what he may want to pick up').toHaveLength(1);
    labels.banner = false;
    expect(frame()).toHaveLength(3);
    const below = coffin(3);
    below.labels.banner = true;
    expect(below.frame(), 'in the middle of the screen').toHaveLength(3);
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

  /** One frame on a picture of 1280 x 720 with every head at one point: the boxes of the settled digits, in the order of drawing. */
  const frame = (t: CombatText, x: number, y: number, bars: number[] = []): { left: number; right: number; top: number; bottom: number }[] => {
    const boxes: ReturnType<typeof frame> = [];
    const cam: Pick<IsoCam, 'worldToScreen'> = { worldToScreen: (_x, _y, _z, out) => void Object.assign(out, { x, y, visible: true }) };
    const ctx = { drawImage() {} } as unknown as Overlay['ctx'];
    // The box that is touched has a cell to spare on both sides, and a digit fills the middle 56 % of its height.
    t.draw({ ctx, dpr: 1, u: 7.2, width: 1280, bars, touch: (bx, by, w, h) => void boxes.push({ left: bx + h, right: bx + w - h, top: by + h * 0.22, bottom: by + h * 0.78 }) }, cam, 0);
    return boxes;
  };
  const meet = (a: ReturnType<typeof frame>[number], b: ReturnType<typeof frame>[number]): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  const settled = (t: CombatText): void => { (t as unknown as { t: Float32Array }).t.fill(0.3); };

  it('find a place of their own by one head, and keep off the life bar', () => {
    const t = new CombatText();
    t.resize(7.2);
    for (let i = 0; i < 9; i++) t.add(i, 0, 1, 0, 90 + i, i % 3 ? 0 : HitFlag.Crit);
    settled(t);
    const bar = [620, 388, 40, 6];
    const boxes = frame(t, 640, 400, bar);
    expect(boxes).toHaveLength(9);
    boxes.forEach((a, i) => boxes.forEach((b, j) => { if (i < j) expect(meet(a, b), `${i} and ${j}`).toBe(false); }));
    for (const a of boxes) {
      expect(meet(a, { left: 620, right: 660, top: 388, bottom: 394 })).toBe(false);
      // Near enough to belong to that head.
      expect(Math.abs((a.left + a.right) / 2 - 640)).toBeLessThan(10 * 7.2);
    }
  });

  it('stay under the bar of the great enemy and inside the picture', () => {
    for (const [x, edge] of [[640, 9.4 * 7.2], [200, 0]] as const) {
      const t = new CombatText();
      t.resize(7.2);
      for (let i = 0; i < 4; i++) t.add(i, 0, 1, 0, 90, HitFlag.Crit);
      settled(t);
      for (const a of frame(t, x, 4)) expect(a.top, `at ${x}`).toBeGreaterThanOrEqual(edge);
    }
  });

  it('drop small ones where nobody could read them, and never a critical one', () => {
    const t = new CombatText();
    t.resize(7.2);
    for (let i = 0; i < 40; i++) t.add(i, 0, 1, 0, 9000, 0);
    settled(t);
    frame(t, 640, 400);
    expect(t.count).toBeLessThan(40);
    expect(t.count).toBeGreaterThan(8);
    const before = t.count;
    for (let i = 0; i < 5; i++) t.add(50 + i, 0, 1, 0, 9000, HitFlag.Crit);
    frame(t, 640, 400);
    expect(t.count).toBe(before + 5);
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

  it('says that he has fallen, and not in the night, where it was the bell', () => {
    const level = buildMourngate();
    for (const [w, said] of [[createWorld(level, createStats(), 1), ['You have fallen']], [createNight(level, createStats(), ClassId.Penitent, 1), []]] as const) {
      const { log, shown } = setup();
      w.events.push(Ev.HeroDeath);
      log.onEvents(w, 1);
      expect(shown()).toEqual(said);
    }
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
    expect(named(generateDungeon(1, 0, -1))).toEqual([...without.slice(0, 3), STANDING_BELL, ...without.slice(3)]);
    expect(named(generateDungeon(1, 0))).toEqual([...without.slice(0, 3), STANDING_BELL, CONTRACT_MARK, ...without.slice(3)]);
  });

  it('names his headstone in the legend only while his body lies there', () => {
    const named = (fallen: boolean): string[] => legendOf(buildMourngate(), fallen).flat().map(([, name]) => name);
    expect(named(false)).not.toContain('Your Headstone');
    expect(named(true)).toEqual([...named(false).slice(0, 3), 'Your Headstone', ...named(false).slice(3)]);
  });
});

describe('the words of a contract', () => {
  const { Open, Running, Kept, Lost } = ContractState;
  const def = (kind: number): NonNullable<World['level']['contract']> => ({ kind, x: 0, z: 0, rotY: 0, seed: 0.4, gifts: [0, 0, 0], every: 2, bell: 0, from: { x: 9, z: 0 } });
  const KINDS = Object.values(ContractKind);
  const setup = (kind: number): { t: Toasts; cards: () => string[]; tell: (type: number, a?: number, b?: number, v?: number) => void; wait: (seconds: number) => void } => {
    onScreen.clear();
    const t = new Toasts({ append: (el: HTMLElement) => onScreen.add(el) } as unknown as HTMLElement);
    return {
      t,
      cards: () => [...onScreen].map((el) => el.className.replace('hud-card hud-card-', '').replace(' is-rule', '')).sort(),
      tell: (type, a = 0, b = 0, v = 0) => t.onEvents({
        events: { count: 1, items: [{ type, a, b, v, w: 0 }] }, boss: -1, hero: { classId: ClassId.Penitent }, level: { name: 'Vault', zones: [{ name: 'Vault' }, { name: 'Crypt' }], contract: def(kind) },
      } as unknown as World, 1),
      wait: (seconds) => { for (let i = 0; i < seconds * 60; i++) t.update(1 / 60); },
    };
  };

  it('fit their places, and have a picture', () => {
    expect(ICON_IDS).toContain('contract');
    expect(CONTRACT_WORDS).toHaveLength(KINDS.length);
    for (const { title, ask, hint, paid } of CONTRACT_WORDS) {
      expect(title.length, title).toBeLessThanOrEqual(18);
      for (const line of [ask, hint]) expect(line.length, line).toBeLessThanOrEqual(56);
      expect(paid.length, paid).toBeLessThanOrEqual(22);
    }
    expect(CONTRACT_WORDS[ContractKind.Toll]!.ask).toContain(String(CONTRACT.toll.goal));
    expect(NAIL_WORDS).toHaveLength(CONTRACT.lid.nails + 1);
  });

  it('are read after the title of the level, and not any more in the first fight', () => {
    const { t, cards, tell, wait } = setup(ContractKind.Rope);
    const fill = vi.spyOn(t as unknown as { fillBanner: (...a: unknown[]) => void }, 'fillBanner');
    tell(Ev.ZoneEnter);
    wait(1);
    expect(fill.mock.calls.map((c) => c[0])).toEqual(['Vault']);
    wait(5);
    expect(cards()).toEqual(['big']);
    const { ask, hint } = CONTRACT_WORDS[ContractKind.Rope]!;
    expect(fill.mock.calls.at(-1)!.slice(0, 4)).toEqual([RINGERS_ASK, ask, 'contract', hint]);
    wait(6);
    tell(Ev.ZoneEnter, 1);
    wait(1);
    expect(fill, 'the next hall does not ask again').toHaveBeenCalledTimes(2);

    const late = setup(ContractKind.Rope);
    const banner = vi.spyOn(late.t as unknown as { fillBanner: (...a: unknown[]) => void }, 'fillBanner');
    late.tell(Ev.ZoneEnter);
    // Whoever rings one bell after another has no time for it.
    for (let k = 0; k < 6; k++) {
      late.tell(Ev.BellRung, 0, k % 4);
      late.wait(2.5);
    }
    late.wait(5);
    expect(banner.mock.calls.length).toBeGreaterThan(4);
    expect(banner.mock.calls.map((c) => c[0])).not.toContain(RINGERS_ASK);
  });

  it('say what a beat has done and why it is over, and who holds the purse when it is kept', () => {
    const { t, cards, tell, wait } = setup(ContractKind.Lid);
    const message = vi.spyOn(t, 'message');
    tell(Ev.ContractBeat, ContractBeat.Nail, 1, 2);
    tell(Ev.ContractBeat, ContractBeat.Fall, 1, 8);
    tell(Ev.ContractBeat, ContractBeat.Rise, 1, 2);
    tell(Ev.ContractBeat, ContractBeat.Silent, 0, 13);
    expect(message.mock.calls.map(([text]) => text)).toEqual([ContractBeat.Nail, ContractBeat.Rise, ContractBeat.Silent].map((beat) => beatLine(beat, 13)));
    expect(beatLine(ContractBeat.Silent, 13)).toContain('13');
    message.mockClear();
    for (const why of Object.values(ContractEnd)) tell(Ev.Contract, ContractKind.Lid, Lost, why);
    expect(message.mock.calls.flat(), 'the great enemy has his own card').toEqual([ContractEnd.NoBell, ContractEnd.HeroFell, ContractEnd.Astray].map(lostLine));
    for (const why of Object.values(ContractEnd)) expect(lostLine(why).length).toBeLessThanOrEqual(56);
    message.mockClear();
    for (const state of [Open, Running]) tell(Ev.Contract, ContractKind.Lid, state);
    // The line of the bell has said it.
    tell(Ev.Contract, ContractKind.Toll, Open);
    expect(message).not.toHaveBeenCalled();
    tell(Ev.Contract, ContractKind.Rope, Open);
    expect(message.mock.calls).toEqual([[ROPE_SINKS]]);
    for (const line of [ROPE_SINKS, HAULER_WAITS]) expect(line.length).toBeLessThanOrEqual(56);
    const grave = setup(ContractKind.Grave);
    const said = vi.spyOn(grave.t, 'message');
    grave.tell(Ev.ContractBeat, ContractBeat.Fall, 0, 3.5);
    grave.tell(Ev.ContractBeat, ContractBeat.Rise, 1, 1);
    grave.tell(Ev.Contract, ContractKind.Grave, Open);
    expect(said.mock.calls.map(([text]) => text)).toEqual([...[ContractBeat.Fall, ContractBeat.Rise].map((beat) => beatLine(beat, 1, ContractKind.Grave)), HAULER_WAITS]);
    expect(CONTRACT_PAID.where).toContain('great enemy');
    const kept = setup(ContractKind.Lid);
    kept.tell(Ev.Contract, ContractKind.Lid, Kept, Purse.Full);
    kept.wait(0.1);
    expect(kept.cards()).toEqual(['side']);
    wait(0);
    expect(cards().length).toBeGreaterThan(0);
  });

  it('come while they are news: the pay before a gate that opened with it, a nail not behind two banners', () => {
    const { t, tell, wait } = setup(ContractKind.Lid);
    const shown: string[] = [];
    vi.spyOn(t['side'], 'text').mockImplementation(function (this: Toasts['side'], name, value) { if (name === 'title') shown.push(value); return this; });
    const line = vi.spyOn(t['line'], 'text');
    t.toast(Toast.GateOpened);
    wait(0.5);
    t.toast(Toast.ZoneCleared, 0, 100);
    tell(Ev.Contract, ContractKind.Lid, Kept, Purse.Full);
    wait(1);
    expect(shown).toEqual(['The gate stands open', CONTRACT_WORDS[ContractKind.Lid]!.paid]);
    wait(18);
    expect(shown.slice(2), 'nobody had read the first one yet').toEqual(['The gate stands open', 'Ground reclaimed']);
    t.banner('The bell calls', 'Vigil', 'requiem');
    tell(Ev.ContractBeat, ContractBeat.Nail, 1, 2);
    wait(8);
    expect(line).not.toHaveBeenCalled();
  });

  it('name the purse at the chest that holds it, and only there', () => {
    const { t } = setup(ContractKind.Lid);
    const titles: string[] = [];
    vi.spyOn(t['side'], 'text').mockImplementation(function (this: Toasts['side'], name, value) { if (name === 'title') titles.push(value); return this; });
    for (const [state, chest, left] of [[Lost, ChestState.Open, 5], [Kept, ChestState.None, 0], [Kept, ChestState.Open, 5], [Kept, ChestState.Open, 0]] as const) {
      const w = arena({ contract: def(ContractKind.Lid) });
      w.contract.state = state;
      Object.assign(w.director.chest, { state: chest, left });
      w.events.push(Ev.Toast, Notice.ChestOpened, 0, 0, 0);
      t.onEvents(w, 1);
      for (let i = 0; i < 400; i++) t.update(1 / 60);
    }
    expect(titles, 'one in a side hall sends the same message').toEqual(['The seal is broken', 'The seal is broken', PURSE_FOUND.title, 'The seal is broken']);
  });

  it('give the reason of a loss beside the loss', () => {
    const w = arena({ contract: def(ContractKind.Toll) });
    w.contract.state = Lost;
    w.contract.count = 13;
    expect(contractRows(w)[0]![0]).toContain(`13 of ${CONTRACT.toll.goal}`);
    const fell = arena({ contract: def(ContractKind.Lid) });
    fell.contract.state = Lost;
    expect(contractRows(fell)[0]![0]).toContain('You fell');
    fell.director.encounter = Encounter.Silence;
    expect(contractRows(fell)[0]![0]).toContain('great enemy');
  });

  it('keep the tracker short in every state, and tell there when the great enemy ends it', () => {
    for (const kind of KINDS) for (const state of [Open, Running, Kept, Lost]) for (const wakes of [false, true]) {
      // Among the longest names there are.
      const w = arena({ contract: { ...def(kind), seed: 0.9874 } });
      w.contract.state = state;
      if (wakes) w.director.objective = Objective.Boss;
      const rows = contractRows(w);
      const told = rows.map((r) => r.join(' '));
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.length, told.join(' / ')).toBeLessThanOrEqual(CONTRACT_ROWS);
      // One line each beside the small map at 1280 x 720.
      for (const line of told) expect(line.length, line).toBeLessThanOrEqual(30);
      expect(told.some((line) => line.includes('great enemy')), `kind ${kind}, state ${state}`).toBe(wakes && (state === Open || state === Running));
    }
  });
});

describe('the tracker of An Open Grave', () => {
  it('says what to do with him from his sleep to his last fall', () => {
    const w = arena({ contract: { kind: ContractKind.Grave, x: 0, z: 0, rotY: 0, seed: 0.4, gifts: [0, 0, 0], every: 0, bell: -1, from: { x: 9, z: 0 } } });
    const c = w.contract;
    const told = (more: Partial<typeof c>): string => contractRows(Object.assign(w, { contract: Object.assign(c, more) })).map((r) => r.join(' ').trim()).join(' / ');
    expect(told({})).toBe('Wake the Hauler / Falls he gets up from 2 / His purse full');
    c.x[0] = 9;
    expect(told({ awake: 1, bodies: 1, state: ContractState.Running })).toBe('Lead him to his grave 5 m / Falls he gets up from 2 / His purse full');
    expect(told({ clock: 2 })).toBe('He gets up again / Falls he gets up from 2 / His purse full');
    c.x[0] = 2;
    expect(told({ clock: 0, count: 1 })).toBe('Lay him to rest here / Falls he gets up from 1 / His purse thin');
    expect(told({ state: ContractState.Lost, count: 2 })).toContain('He lies beside his grave');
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

describe('the line of a hero who has just woken', () => {
  const START = { pack: 0, other: 1 } as const;
  /** The line over the bar, for somebody who holds the mouse and the keys of the game unless `settings` says otherwise. */
  function lead(settings: Partial<Profile['settings']> = {}, { onPad = false, classId = ClassId.Penitent as number, skills = WAKING } = {}) {
    const w = createWorld(buildMourngate(), createStats(), 1);
    w.hero.classId = classId;
    w.hero.skills = skills;
    w.hero.hp = w.stats.maxHp;
    const profile = createProfile();
    Object.assign(profile.settings, settings);
    const look = new Look();
    const api = { panel: null as PanelId | null, profile };
    look.read(profile.settings, onPad);
    const said = new Lead(document.createElement('div'), api, look);
    said.enter(w);
    /** Seconds of play, in which `events` happen at once. */
    const play = (seconds: number, ...events: [type: EvType, a?: number, w?: number][]): string => {
      for (const [type, a = 0, kind = 0] of events) w.events.push(type, a, 0, 0, 0, 0, 0, 0, kind);
      said.onEvents(w);
      w.events.clear();
      for (let t = 0; t < seconds - 1e-6; t += 0.05) said.update(w, 0.05);
      return said.line;
    };
    const walk = (): void => { w.hero.x += 2; w.hero.moving = 1; };
    const wakePack = (g: number): void => { w.director.groupState[g] = GroupState.Awake; };
    return { w, said, api, look, profile, play, walk, wakePack };
  }

  it('asks him to walk, to strike and to evade when he does not, one after the other', () => {
    const { w, play, walk, wakePack } = lead();
    expect(play(1.5)).toBe('');
    expect(play(1)).toBe('W A S D: Walk');
    walk();
    expect(play(0.1)).toBe('');
    wakePack(START.pack);
    expect(play(1)).toBe('');
    expect(play(1)).toBe('Left mouse button: Strike');
    // He is struck, but one thing at a time.
    expect(play(0.5, [Ev.HeroHit])).toBe('Left mouse button: Strike');
    expect(play(0.1, [Ev.SkillCast, Slot.Basic])).toBe('Space: Evade');
    expect(play(0.1, [Ev.Evade])).toBe('');
    w.director.groupState[START.pack] = GroupState.Dead;
    expect(play(30)).toBe('');
  });

  it('teaches nothing to whoever does it already, and nothing at all to a hero who has his skills', () => {
    const { play, walk, wakePack } = lead();
    walk();
    wakePack(START.pack);
    expect(play(0.5, [Ev.SkillCast, Slot.Basic], [Ev.Evade], [Ev.HeroHit])).toBe('');
    expect(play(20)).toBe('');
    const whole = lead({}, { skills: FULL });
    whole.wakePack(START.pack);
    expect(whole.play(20, [Ev.HeroHit], [Ev.LevelUp, 2], [Ev.LootPickup, 0, LootKind.Item])).toBe('');
  });

  it('names a skill that has come back with its own key until he uses it, and once more in the next fight', () => {
    for (const classId of [ClassId.Penitent, ClassId.Rimebinder]) for (const [slot, key] of [[Slot.Core, 'Right mouse button'], [Slot.Tactical, 'Q'], [Slot.Guard, 'E'], [Slot.Ultimate, 'R'], [Slot.Swap, 'X']] as const) {
      const { w, play, walk, wakePack } = lead({}, { classId });
      const line = `${key}: ${SKILLS[classId]![slot]!.name}`;
      walk();
      wakePack(START.pack);
      play(0.5, [Ev.SkillCast, Slot.Basic], [Ev.Evade]);
      w.hero.skills |= 1 << slot;
      expect(play(0.1)).toBe(line);
      expect(play(11)).toBe(line);
      expect(play(2)).toBe('');
      wakePack(START.other);
      expect(play(0.1)).toBe(line);
      expect(play(0.1, [Ev.SkillCast, slot])).toBe('');
      wakePack(2);
      expect(play(15)).toBe('');
    }
  });

  it('gives way to the newest skill, and says nothing when he has taken them all at once', () => {
    const { w, play, walk } = lead();
    walk();
    w.hero.skills |= 1 << Slot.Core;
    expect(play(1)).toContain(SKILLS[0]![Slot.Core]!.name);
    w.hero.skills |= 1 << Slot.Ultimate;
    expect(play(1)).toBe(`R: ${SKILLS[0]![Slot.Ultimate]!.name}`);
    expect(play(0.1, [Ev.SkillCast, Slot.Ultimate])).toBe('');
    w.hero.skills = FULL;
    expect(play(3)).toBe('');
  });

  it('shows the key that he has chosen and the button in his hand, and is silent about an action that has none', () => {
    const own = lead({ keys: { tactical: 'Digit1', guard: '' } });
    own.walk();
    own.w.hero.skills |= 1 << Slot.Tactical;
    expect(own.play(0.1)).toBe('1: Gallows Chains');
    own.profile.settings.keys = { tactical: 'KeyZ' };
    own.look.read(own.profile.settings, false);
    own.said.relabel();
    expect(own.said.line).toBe('Z: Gallows Chains');
    own.profile.settings.keys = { tactical: '' };
    own.look.read(own.profile.settings, false);
    own.said.relabel();
    expect(own.said.line).toBe('');
    own.w.hero.skills |= 1 << Slot.Guard;
    own.profile.settings.keys = { guard: '' };
    own.look.read(own.profile.settings, false);
    expect(own.play(5)).toBe('');

    const pad = lead({}, { onPad: true });
    expect(pad.play(2.5)).toBe('L stick: Walk');
    pad.walk();
    pad.w.hero.skills |= 1 << Slot.Core;
    expect(pad.play(0.1)).toBe(`${buttonFor({}, 'core')}: ${SKILLS[0]![Slot.Core]!.name}`);
    expect(lead({ wasd: false }).play(2.5)).toBe('Left mouse button: Walk');
    expect(lead({ keys: { up: 'ArrowUp', left: 'ArrowLeft', down: 'ArrowDown', right: 'ArrowRight' } }).play(2.5)).toBe('↑ ← ↓ →: Walk');
  });

  it('thinks of the draught when his life runs low, and again after a fall without one', () => {
    const { w, play, walk } = lead();
    walk();
    w.hero.hp = w.stats.maxHp * 0.39;
    w.hero.skills |= 1 << Slot.Core;
    expect(play(0.1)).toBe('F: Drink');
    w.hero.dead = 1;
    expect(play(0.1)).toBe('');
    w.hero.dead = 0;
    expect(play(0.1)).toBe('F: Drink');
    expect(play(0.1, [Ev.Potion])).toBe('');
    expect(play(0.1)).toBe('');
    const none = lead();
    none.walk();
    none.w.hero.hp = 1;
    none.w.hero.charges[Slot.Potion] = 0;
    expect(none.play(5)).toBe('');
  });

  it('asks for the bag and the tree once nobody has been awake for a moment, and not when he has been there', () => {
    const { w, api, play, walk, wakePack } = lead();
    walk();
    wakePack(START.pack);
    expect(play(1.2, [Ev.SkillCast, Slot.Basic], [Ev.LootPickup, 0, LootKind.Gold])).toBe('');
    expect(play(5, [Ev.LootPickup, 0, LootKind.Item], [Ev.LevelUp, 2])).toBe('');
    w.director.groupState[START.pack] = GroupState.Dead;
    expect(play(1)).toBe('');
    expect(play(1)).toBe('C: Character');
    api.panel = 'character';
    expect(play(0.1)).toBe('');
    api.panel = null;
    expect(play(0.1)).toBe('K: Skill tree');
    // A skill that comes back pushes the line away before he has read it: it waits for the next quiet moment.
    const pushed = lead();
    pushed.walk();
    expect(pushed.play(2, [Ev.LootPickup, 0, LootKind.Item])).toBe('C: Character');
    pushed.w.hero.skills |= 1 << Slot.Swap;
    expect(pushed.play(1)).toBe('X: Change of Vow');
    expect(pushed.play(0.1, [Ev.SkillCast, Slot.Swap])).toBe('C: Character');
    expect(pushed.play(30)).toBe('');
    const seen = lead();
    seen.walk();
    seen.api.panel = 'skills';
    seen.play(0.1);
    seen.api.panel = null;
    expect(seen.play(5, [Ev.LevelUp, 2])).toBe('');
  });
});

describe('the line in the night', () => {
  function night() {
    const level = buildMourngate();
    const w = createNight(level, createStats(), ClassId.Penitent, 1);
    const profile = createProfile();
    const look = new Look();
    look.read(profile.settings, false);
    const said = new Lead(document.createElement('div'), { panel: null, profile }, look);
    said.enter(w);
    const play = (seconds: number, ...events: [type: EvType, a?: number][]): string => {
      for (const [type, a = 0] of events) w.events.push(type, a);
      said.onEvents(w);
      w.events.clear();
      for (let t = 0; t < seconds - 1e-6; t += 0.05) said.update(w, 0.05);
      return said.line;
    };
    const wake = (): void => {
      const day = createWorld(level, createStats(), 1);
      day.hero.skills = WAKING;
      said.enter(day);
      day.hero.hp = day.stats.maxHp;
      for (let t = 0; t < 4; t += 0.05) said.update(day, 0.05);
    };
    return { w, said, play, wake };
  }

  it('tells whoever does nothing of five keys, each long enough to be read', () => {
    const { play } = night();
    expect(play(1.9)).toBe('');
    expect(play(0.2)).toBe('W A S D: Walk');
    expect(play(2.5)).toBe('W A S D: Walk');
    expect(play(1)).toBe('Left mouse button: Strike');
    expect(play(3)).toBe(`R: ${SKILLS[0]![Slot.Ultimate]!.name}`);
    expect(play(4)).toBe('Space: Evade');
    expect(play(4)).toBe(`Right mouse button: ${SKILLS[0]![Slot.Core]!.name}`);
  });

  it('says nothing to whoever does it all, and is silent as soon as the bell rings', () => {
    const { w, play } = night();
    w.hero.x += 3;
    w.hero.moving = 1;
    expect(play(4.5, [Ev.SkillCast, Slot.Basic], [Ev.SkillCast, Slot.Ultimate], [Ev.Evade])).toBe('');
    expect(play(12)).toBe(`Right mouse button: ${SKILLS[0]![Slot.Core]!.name}`);
    w.director.night!.bell = 0;
    expect(play(0.1)).toBe('');
    expect(play(4)).toBe('');
  });

  it('does not teach him in the morning what he has done in the night', () => {
    const walked = night();
    walked.w.hero.x += 3;
    walked.w.hero.moving = 1;
    walked.play(1);
    walked.wake();
    expect(walked.said.line).toBe('');
    // Whom the crowd pushes about has not walked.
    const stood = night();
    stood.w.hero.x += 3;
    stood.play(1);
    stood.wake();
    expect(stood.said.line).toBe('W A S D: Walk');
  });
});

describe('the way out of the night', () => {
  it('stands there after a moment, until the bell rings, and never in the campaign', () => {
    let click = (): void => {};
    const button = { hidden: false, style: { pointerEvents: '' }, append() {}, blur() {}, addEventListener: (_: string, f: () => void) => { click = f; } };
    const painted: string[] = [];
    const cap: unknown = new Proxy({ style: {} }, { get: (t, k) => (k === 'canvas' ? t : k === 'fillText' ? (text: string) => void painted.push(text) : () => cap) });
    const create = vi.spyOn(document, 'createElement').mockReturnValueOnce(button as unknown as HTMLButtonElement).mockReturnValueOnce({ getContext: () => cap } as unknown as HTMLCanvasElement);
    const skipNight = vi.fn();
    const look = new Look();
    look.read(createProfile().settings, false);
    const sign = new SkipSign({ append() {} } as unknown as HTMLElement, { skipNight }, look);
    create.mockRestore();
    const level = buildMourngate();
    const w = createNight(level, createStats(), ClassId.Penitent, 1);
    const night = w.director.night!;
    const shown = (t: number, bell = -1): boolean => {
      Object.assign(night, { t, bell });
      sign.update(w, false);
      return !button.hidden;
    };
    expect([shown(0), shown(NIGHT.asks), shown(20), shown(24, 0)]).toEqual([false, true, true, false]);
    expect(shown(20)).toBe(true);
    // A blow is never taken for it: not while he strikes, and not on an enemy who stands behind it.
    const through = (foe: boolean, state: number): string => {
      w.hero.state = state;
      sign.update(w, foe);
      return button.style.pointerEvents;
    };
    expect([through(true, HeroState.Idle), through(false, HeroState.Attack), through(false, HeroState.Move)]).toEqual(['none', 'none', '']);
    // It says what is printed on the gamepad in his hands.
    for (const print of ['xbox', 'playstation', 'nintendo'] as const) {
      look.read(createProfile().settings, true, print);
      sign.relabel();
    }
    expect(painted.slice(-3)).toEqual(['Start', 'Options', 'Plus']);
    click();
    expect(skipNight).toHaveBeenCalledOnce();
    sign.update(createWorld(level, createStats(), 1), false);
    expect(button.hidden).toBe(true);
  });
});

describe('the squares of the bar', () => {
  it('go out from the right when the bell takes the skills, and the basic one stays', () => {
    const order: number[] = [];
    for (let shown = FULL; shown !== WAKING;) {
      const next = oneLess(shown, WAKING);
      order.push(31 - Math.clz32(shown & ~next & 0xff));
      shown = next;
      if (order.length > 8) break;
    }
    expect(order.slice(0, 5)).toEqual([Slot.Core, Slot.Swap, Slot.Ultimate, Slot.Guard, Slot.Tactical]);
    expect(oneLess(WAKING, WAKING)).toBe(WAKING);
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
    for (const patch of [{ warnings: 'clear' }, { flashes: 0.4 }, { numberScale: 1.4 }, { keys: { guard: 'Digit1' } }, { mouse: { evade: 'back' } }, { pad: { guard: 'L3' } }] as const) {
      expect(look.read(Object.assign(settings, patch))).toBe(true);
      expect(look.read(settings)).toBe(false);
    }
    expect(look).toMatchObject({ danger: DANGER.clear, flashes: 0.4, numberScale: 1.4 });
    expect([look.cap('guard'), look.cap('evade'), look.cap('core')]).toEqual(['1', 'Space', 'RMB']);
    // The mouse is drawn where there is room for it, beside the gamepad never.
    expect([look.button('guard'), look.button('evade'), look.button('core')]).toEqual(['', 'back', 'right']);
    // With the gamepad in his hands every cap is a button.
    const { caps } = look;
    expect([look.read(settings, true), look.read(settings, true), look.caps]).toEqual([true, false, caps + 1]);
    expect([look.cap('guard'), look.cap('evade'), look.cap('core'), look.cap('paragon')]).toEqual(['L3', 'RB', 'X', '']);
    expect(look.button('evade')).toBe('');
    // And the cap of another maker's gamepad says what is printed there.
    expect([look.read(settings, true, 'playstation'), look.read(settings, true, 'playstation'), look.caps]).toEqual([true, false, caps + 2]);
    expect([look.cap('guard'), look.cap('evade'), look.cap('core'), look.cap('paragon')]).toEqual(['L3', 'R1', 'Square', '']);
    expect([look.read(settings), look.cap('evade')]).toEqual([true, 'Space']);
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

  it('starts without blood for a new player of a portal that asks for it, and nowhere else', () => {
    const blood = (mild: boolean | undefined, key?: string): boolean => {
      const { settings } = createProfile();
      startCalm(settings, false, () => ({ getItem: (k) => (k === key ? '{}' : null) }), mild);
      return settings.blood;
    };
    expect([blood(undefined), blood(false), blood(true), blood(true, SAVE_KEY)]).toEqual([true, true, false, true]);
  });
});
