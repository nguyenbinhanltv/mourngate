import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LevelDef } from '@/contracts/level';
import type { PanelId, RunOptions } from '@/game/api';
import { ClassId, FallenState, Rarity, Slot } from '@/game/core/ids';
import type { Hotkey } from '@/game/core/input';
import { Rng } from '@/game/core/rng';
import { Game } from '@/game/game';
import { localDay, RunRules } from '@/game/run-rules';
import { createWorld } from '@/game/sim/create';
import { createDirector } from '@/game/sim/director';
import { resetHero } from '@/game/sim/hero';
import { dropItem } from '@/game/sim/loot';
import { NIGHT } from '@/game/sim/tuning';
import type { World } from '@/game/sim/world';
import { afflictionsOf, clearDaily, dailyReward, dailySeed } from '@/game/systems/daily';
import { generateItem } from '@/game/systems/item-gen';
import { buildArena } from '@/game/systems/levels/arena';
import { createProfile } from '@/game/systems/profile';
import { computeStats } from '@/game/systems/stats-compute';
import { FULL, UNSEEN, WAKING } from '@/game/systems/strength';

/** What the tests reach of the class beyond its public face. */
interface Inside {
  hotkey(k: Hotkey): void;
  rules: RunRules | null;
  input: unknown;
  tick(): void;
  halt(): void;
  build(opts: RunOptions, from: number): Promise<void>;
}
/** Lets runs be built: remembers the level that the views were given. */
function allowBuilding(): { entered: LevelDef | null } {
  const seen: { entered: LevelDef | null } = { entered: null };
  Object.assign(game.views, { furnish: async () => {}, enter: (level: LevelDef) => { seen.entered = level; }, warm: async () => {} });
  vi.stubGlobal('requestAnimationFrame', (f: () => void) => setTimeout(f, 0));
  return seen;
}

let game: Game;
let inside: Inside;
let w: World;
let hudVisible: boolean;
let saves: number;

/** A game without a picture: the views and the input layer do nothing. */
beforeEach(() => {
  game = new Game();
  inside = game as unknown as Inside;
  const hud = { setVisible: (v: boolean) => { hudVisible = v; }, setLabels: () => {}, setAttack: () => {}, toggleMap: () => false };
  game.views = { hud, frame: () => {}, wear: () => {}, lacksFoe: () => false, settings: () => {}, audio: { play: () => {} }, level: { setStation: () => {} }, stage: { cam: { narrow: 1, near: 1 } } } as unknown as Game['views'];
  inside.input = { poll: () => {}, consume: () => {} };
  game.profile = createProfile();
  computeStats(game.profile, game.stats);
  const level = buildArena('crypt', { boss: true });
  w = createWorld(level, game.stats, 1);
  w.director = createDirector(level, 'bossrush');
  resetHero(w);
  game.world = w;
  game.run = { kind: 'bossrush', tier: 0 };
  inside.rules = new RunRules(w, game.profile, game.run);
  game.loading = 1;
  game.openPanel(null);
  saves = 0;
  vi.spyOn(game, 'save').mockImplementation(() => { saves++; });
});
afterEach(() => void vi.unstubAllGlobals());
const seconds = (n: number): void => { for (let i = 0; i < n * 60; i++) game.advance(1 / 60); };

describe('the picture', () => {
  it('is what the rules count with, from the next step on', () => {
    expect(w.view).toEqual({ narrow: 1, near: 1 });
    Object.assign(game.views.stage.cam, { narrow: 0.6, near: 0.75 });
    seconds(0.1);
    expect(w.view).toEqual({ narrow: 0.6, near: 0.75 });
  });
});

describe('help of the player\'s own choice', () => {
  const asked = { gameSpeed: 0.7, damageTaken: 0.4, selfPotion: true, aimLeans: true };
  const stepsIn = (n: number): number => { const { tick } = w; seconds(n); return w.tick - tick; };

  it('takes hold in the middle of a run, and lets go again', () => {
    expect(stepsIn(2)).toBeCloseTo(120, -1);
    Object.assign(game.profile.settings, asked);
    expect(stepsIn(2)).toBeCloseTo(84, -1);
    expect(w.help).toEqual({ damage: 0.4, potions: true, aim: true });
    Object.assign(game.profile.settings, createProfile().settings);
    expect(stepsIn(2)).toBeCloseTo(120, -1);
    expect(w.help).toEqual({ damage: 1, potions: false, aim: false });
  });

  it('rests in the descent of the day, and leaves the gamepad its own aim', () => {
    Object.assign(game.profile.settings, asked);
    game.run = { kind: 'dungeon', tier: 0, daily: localDay() };
    expect(stepsIn(2)).toBeCloseTo(120, -1);
    expect(w.help).toEqual({ damage: 1, potions: false, aim: false });
    game.run = { kind: 'dungeon', tier: 0 };
    Object.assign(inside.input!, { mode: 'pad' });
    seconds(0.1);
    expect(w.help).toEqual({ damage: 0.4, potions: true, aim: false });
  });
});

describe('title', () => {
  it('lets the hero breathe before a run without starting its clock', () => {
    game.openPanel('title');
    const { tick } = w;
    seconds(1);
    expect(w.tick - tick).toBeGreaterThan(55);
    expect(w.run.time).toBe(0);
  });

  it('holds a run that has begun, and lets it go on afterwards', () => {
    seconds(1);
    w.director.victory = 1;
    const { time } = w.run;
    game.openPanel('title');
    game.changed(false);
    game.openPanel('settings');
    game.openPanel('title');
    expect(saves).toBe(1);
    const ending = vi.spyOn(inside.rules!, 'ending');
    seconds(9);
    expect(w.run.time).toBe(time);
    expect(ending).not.toHaveBeenCalled();
    expect([game.panel, game.summary]).toEqual(['title', null]);
    game.openPanel(null);
    seconds(1);
    expect(w.run.time).toBeGreaterThan(time + 0.9);
  });
});

describe('a lost graphics device', () => {
  it('keeps what the player has, falls silent and stands still for good', () => {
    const silence = vi.fn();
    const told = vi.fn();
    Object.assign(game.views.audio, { dispose: silence });
    game.onLost = told;
    seconds(1);
    w.run.kills = 1;
    inside.tick();
    const { tick } = w;
    inside.halt();
    expect([saves, silence.mock.calls.length, told.mock.calls.length]).toEqual([1, 1, 1]);
    expect(game.profile.history).toHaveLength(1);
    const advance = vi.spyOn(game, 'advance');
    inside.tick();
    game.openPanel('pause');
    game.openPanel(null);
    inside.tick();
    expect(advance).not.toHaveBeenCalled();
    expect(w.tick).toBe(tick);
  });
});

describe('hotkeys on settings and controls', () => {
  const after = (from: PanelId | null, sheet: PanelId, key: Hotkey): PanelId | null => {
    game.openPanel(from);
    game.openPanel(sheet);
    inside.hotkey(key);
    return game.panel;
  };

  it('never leave the title behind the player\'s back', () => {
    expect(after('title', 'help', 'help')).toBe('title');
    expect(after('title', 'settings', 'escape')).toBe('title');
    for (const key of ['skills', 'character', 'paragon', 'map', 'interact'] as const) expect(after('title', 'settings', key), key).toBe('settings');
    expect(after('title', 'settings', 'help')).toBe('help');
    inside.hotkey('help');
    expect(game.panel).toBe('title');
  });

  it('lead back to the pause menu, or to the game', () => {
    expect(after('pause', 'help', 'help')).toBe('pause');
    expect(after(null, 'help', 'help')).toBe(null);
  });

  it('keep the HUD away while the title is behind them', () => {
    game.openPanel('title');
    game.openPanel('settings');
    expect(hudVisible).toBe(false);
    game.openPanel('title');
    game.openPanel(null);
    expect(hudVisible).toBe(true);
  });
});

describe('class change', () => {
  it('gives nothing back in the middle of a run', () => {
    seconds(1);
    const h = w.hero;
    h.charges[Slot.Potion] = 0;
    h.hp = w.stats.maxHp * 0.4;
    h.resource = 0;
    h.combo = 2;
    for (const slot of [Slot.Tactical, Slot.Guard, Slot.Ultimate, Slot.Evade]) {
      h.charges[slot] = 0;
      h.cooldown[slot] = h.cooldownMax[slot] = 30;
    }
    game.openPanel('skills');
    game.selectClass(ClassId.Rimebinder);
    expect([h.classId, h.combo]).toEqual([ClassId.Rimebinder, 0]);
    game.selectClass(ClassId.Penitent);
    for (const slot of [Slot.Tactical, Slot.Guard, Slot.Ultimate, Slot.Evade]) expect([h.charges[slot], h.cooldown[slot]], `slot ${slot}`).toEqual([0, 30]);
    expect([h.charges[Slot.Potion], h.resource]).toEqual([0, 0]);
    expect(h.hp / w.stats.maxHp).toBeCloseTo(0.4, 5);
    expect(h.charges[Slot.Swap]).toBe(1);
  });

  it('starts fresh before the run', () => {
    game.openPanel('title');
    game.selectClass(ClassId.Rimebinder);
    expect(w.hero.hp).toBe(w.stats.maxHp);
    expect(w.hero.charges[Slot.Potion]).toBe(w.stats.potionMax);
    expect(w.run.time).toBe(0);
  });
});

describe('dropping an item', () => {
  const gear = (seed: number) => generateItem(new Rng(seed), 5, Rarity.Rare, undefined, 0);

  it('puts it on the ground and does not pick it up again', () => {
    game.profile.inventory[2] = gear(1);
    expect(game.drop(2)).toBe(true);
    expect([game.profile.inventory[2], w.loot.used]).toEqual([null, 1]);
    seconds(2);
    expect(game.profile.inventory.filter(Boolean)).toHaveLength(0);
  });

  it('leaves it in the bag when the ground has no room', () => {
    for (let i = 0; i < w.loot.cap; i++) dropItem(w, 0, 0, gear(i));
    const it = (game.profile.inventory[2] = gear(1));
    expect(game.drop(2)).toBe(false);
    expect(game.profile.inventory[2]).toBe(it);
    expect(w.lootItems.size).toBe(w.loot.cap);
  });
});

it('keeps the settings when the save is erased', () => {
  inside.build = () => Promise.resolve();
  game.setSettings({ muted: true, wasd: false, shake: 0 });
  game.profile.gold = 500;
  saves = 0;
  game.resetSave();
  expect(game.profile.gold).toBe(0);
  expect(game.profile.settings).toMatchObject({ muted: true, wasd: false, shake: 0 });
  expect(saves).toBe(1);
});

describe('a save out of a file', () => {
  it('takes the place of the heroes, ends the run and leads to the title, with the settings of the person', async () => {
    const seen = allowBuilding();
    const wear = vi.spyOn(game.views, 'wear');
    game.setSettings({ muted: true, shake: 0.2 });
    const other = Object.assign(createProfile('Ansel'), { classId: ClassId.Rimebinder, level: 30, gold: 77, tier: 2, tierUnlocked: 3 });
    other.settings.shake = 1;
    saves = 0;
    game.openPanel('settings');
    game.loadSave(other);
    expect(saves).toBe(1);
    await vi.waitFor(() => expect(game.panel).toBe('title'));
    expect(game.profile).toBe(other);
    expect(game.profile).toMatchObject({ level: 30, gold: 77, settings: { muted: true, shake: 0.2 } });
    expect(game.run).toEqual({ kind: 'campaign', tier: 2 });
    expect(seen.entered).toBe(game.world!.level);
    expect(game.world).not.toBe(w);
    expect(game.world!.hero.classId).toBe(ClassId.Rimebinder);
    expect(game.world!.stats).toBe(game.stats);
    expect(wear).toHaveBeenLastCalledWith(other.equipped[ClassId.Rimebinder]);
  });
});

describe('a hero who woke without his skills', () => {
  const half = WAKING | (1 << Slot.Core);
  const woken = async (strength: number): Promise<void> => {
    allowBuilding();
    game.profile.strength = strength;
    await game.startRun({ kind: 'campaign', tier: 0 });
  };

  it('gets everything back on every other road, the practice yard too, and for good', async () => {
    for (const kind of ['dungeon', 'waves', 'bossrush', 'yard'] as const) {
      await woken(half);
      expect(game.world!.hero.skills, kind).toBe(half);
      await game.startRun({ kind, tier: 0 });
      expect([game.profile.strength, game.world!.hero.skills], kind).toEqual([FULL, FULL]);
      await game.startRun({ kind: 'campaign', tier: 0 });
      expect([game.profile.strength, game.world!.hero.skills, game.world!.director.enemyDamage], kind).toEqual([FULL, FULL, 1]);
    }
  });

  it('keeps what has come back when he changes his class in the middle', async () => {
    await woken(half);
    game.openPanel(null);
    seconds(0.2);
    game.selectClass(ClassId.Rimebinder);
    expect([game.profile.strength, game.world!.hero.skills]).toEqual([half, half]);
  });

  it('can take them all at once, which is saved and told to whoever counts', async () => {
    await woken(half);
    const note = vi.fn();
    game.count = { note, frame: () => {} } as unknown as Game['count'];
    saves = 0;
    game.takeStrength();
    expect([game.profile.strength, game.world!.hero.skills, game.world!.director.enemyDamage, saves]).toEqual([FULL, FULL, 1, 1]);
    expect(note.mock.calls).toEqual([['waking', 'taken']]);
    game.takeStrength();
    expect([saves, note.mock.calls.length]).toEqual([1, 1]);
  });
});

describe('the night before somebody new wakes', () => {
  const count = { note: vi.fn(), frame: vi.fn() };
  /** At the title, as on a first visit or after the saved game was erased. */
  const arrive = async (): Promise<void> => {
    allowBuilding();
    Object.assign(game.views, { bodies: -1, change: vi.fn() });
    count.note.mockClear();
    game.count = count as unknown as Game['count'];
    game.resetSave();
    await vi.waitFor(() => expect(game.panel).toBe('title'));
  };
  const night = () => game.world!.director.night;
  const play = async (): Promise<void> => {
    await arrive();
    await game.startRun({ kind: 'campaign', tier: 0 });
    saves = 0;
  };

  it('stands behind the title, and both worlds know the hero that he chooses there', async () => {
    await arrive();
    expect([game.profile.strength, game.world!.hero.skills, game.world!.director.mode]).toEqual([UNSEEN, FULL, 'night']);
    game.selectClass(ClassId.Rimebinder);
    expect(game.world!.hero.classId).toBe(ClassId.Rimebinder);
    expect(game.world!.stats.maxHp).toBe(game.stats.maxHp * NIGHT.life);
    expect(game.world!.hero.hp).toBe(game.world!.stats.maxHp);
    await game.startRun({ kind: 'campaign', tier: 0 });
    expect(game.panel).toBe(null);
    seconds(NIGHT.asks + 0.1);
    inside.hotkey('escape');
    seconds(NIGHT.leave + 0.1);
    expect([game.world!.director.mode, game.world!.hero.classId, game.world!.hero.skills]).toEqual(['campaign', ClassId.Rimebinder, WAKING]);
    expect(game.world!.stats).toBe(game.stats);
    // His own body of ash before the door.
    expect(game.world!.fallen).toMatchObject({ state: FallenState.Lies, classId: ClassId.Rimebinder });
  });

  it('ends with the bell and not with a page: he wakes in the campaign, and only then something is saved', async () => {
    await play();
    const w = game.world!;
    const panels = new Set<PanelId | null>();
    let saved = -1;
    for (let t = 0; t < 40 && night(); t += 1 / 60) {
      seconds(1 / 60);
      panels.add(game.panel);
      if (saves > 0 && saved < 0) saved = night()?.stroke ?? 9;
    }
    expect([...panels]).toEqual([null]);
    expect(saved).toBe(1);
    expect(w.hero.dead).toBe(1);
    expect(game.views.change).toHaveBeenCalledExactlyOnceWith(game.world);
    expect([game.world!.director.mode, game.world!.hero.skills, game.profile.strength, game.world!.hero.dead]).toEqual(['campaign', WAKING, WAKING, 0]);
    expect([game.profile.xp, game.profile.gold, game.profile.history.length, game.world!.run.kills]).toEqual([0, 0, 0, 0]);
    // He finds himself where he fell.
    expect(Math.hypot(game.world!.fallen.x - w.hero.x, game.world!.fallen.z - w.hero.z)).toBeLessThan(0.5);
    expect(count.note).not.toHaveBeenCalled();
    seconds(0.5);
    expect(game.world!.time).toBeGreaterThan(0.4);
  });

  it('opens no page and no map, and can be left after a moment', async () => {
    await play();
    const toggleMap = vi.fn();
    Object.assign(game.views.hud, { toggleMap });
    inside.hotkey('escape');
    expect(night()!.left).toBe(-1);
    seconds(3);
    for (const key of ['character', 'skills', 'paragon', 'map', 'help'] as const) inside.hotkey(key);
    game.togglePanel('character');
    expect([game.panel, toggleMap.mock.calls.length]).toEqual([null, 0]);
    inside.hotkey('escape');
    inside.hotkey('escape');
    expect(count.note.mock.calls).toEqual([['waking', 'skipped']]);
    seconds(NIGHT.leave + 0.1);
    expect([game.panel, game.world!.director.mode, game.profile.strength, saves]).toEqual([null, 'campaign', WAKING, 1]);
    // From now on the keys are what they are.
    inside.hotkey('escape');
    expect(game.panel).toBe('pause');
  });

  it('comes again when the page was closed before the bell, and never to anybody else', async () => {
    await play();
    seconds(10);
    expect(game.profile.strength).toBe(UNSEEN);
    await arrive();
    expect(night()).not.toBe(null);
    // A friend's link leads him past it.
    await game.startRun({ kind: 'dungeon', tier: 0, seed: 3 });
    expect([night(), game.profile.strength, game.world!.hero.skills]).toEqual([null, FULL, FULL]);
    game.loadSave({ ...createProfile(), level: 4 });
    await vi.waitFor(() => expect(game.panel).toBe('title'));
    expect([night(), game.world!.hero.skills]).toEqual([null, FULL]);
  });

  it('tells the rules whose bodies there are', async () => {
    await play();
    Object.assign(game.views, { bodies: 1 });
    seconds(0.1);
    expect(night()!.bodies).toBe(1);
  });
});

describe('the descent of the day', () => {
  it('is told without changing anything, and says what is left to earn', () => {
    const day = localDay();
    const before = JSON.stringify(game.profile);
    const offer = game.daily(2);
    expect(offer).toEqual({ day, seed: dailySeed(day, 2), afflictions: afflictionsOf(dailySeed(day, 2), 2), best: 0, reward: dailyReward(2) });
    expect(game.daily(2)).toEqual(offer);
    expect(JSON.stringify(game.profile)).toBe(before);
    clearDaily(game.profile, day, 2, 412);
    expect(game.daily(2)).toMatchObject({ best: 412, reward: null });
    expect(game.daily(1)).toMatchObject({ best: 0, reward: dailyReward(1) });
  });

  it('turns over at the midnight of the player', () => {
    expect(localDay(new Date(2027, 0, 9, 23, 59, 59))).toBe('2027-01-09');
    expect(localDay(new Date(2027, 0, 10, 0, 0, 0))).toBe('2027-01-10');
  });

  it('starts as the dungeon it promised', async () => {
    const seen = allowBuilding();
    const { day, seed, afflictions } = game.daily(3);
    await game.startRun({ kind: 'dungeon', tier: 3, daily: day });
    expect([seen.entered?.seed, game.world!.tier.affixes, game.run?.daily]).toEqual([seed, afflictions, day]);
  });
});

describe('once more', () => {
  // One Toll in the undervaults 5 and 10 of the first tier, Three on One Rope in 2, 4 and 6.
  const [toll, otherToll, rope, second, third] = [2, 10, 6, 8, 13];
  /** What the next unnamed runs draw. The generator of a new Game draws from the same source, so this comes after it. */
  const draws = (...seeds: number[]): void => {
    let k = 0;
    vi.spyOn(Math, 'random').mockImplementation(() => ((seeds[k++] ?? 0) + 0.5) / 0x7fffffff);
  };
  const started = async (more: Partial<RunOptions>): Promise<(number | undefined)[]> => {
    await game.startRun({ kind: 'dungeon', tier: 0, ...more });
    return [game.world!.level.seed, game.world!.tier.affixes];
  };
  const as = (seed: number): number[] => [seed, afflictionsOf(seed, 0)];

  it('asks for another contract than the last run if one of three undervaults has one', async () => {
    allowBuilding();
    draws(second, toll, third);
    expect(await started({ seed: rope })).toEqual(as(rope));
    expect(await started({})).toEqual(as(toll));
    draws(rope);
    expect(await started({})).toEqual(as(rope));
    draws(second, third, rope, toll);
    expect(await started({})).toEqual(as(rope));
  });

  it('never draws again where a seed has a name', async () => {
    allowBuilding();
    draws(rope, rope, rope);
    await started({ seed: toll });
    expect(await started({ seed: otherToll })).toEqual(as(otherToll));
    const { seed, day } = game.daily(0);
    for (const _ of [1, 2]) expect((await started({ daily: day }))[0]).toBe(seed);
  });
});

describe('leaving a run', () => {
  it('writes it into the history, but not the road that was never walked', async () => {
    allowBuilding();
    await game.startRun({ kind: 'dungeon', tier: 0, seed: 5 });
    expect(game.profile.history).toEqual([]);
    game.world!.run.kills = 3;
    game.leaveRun();
    expect(game.profile.history).toMatchObject([{ kind: 'dungeon', kills: 3, victory: false }]);
    // The way back to the campaign is built behind the loading screen.
    await vi.waitFor(() => expect([game.loading, game.run?.kind]).toEqual([1, 'campaign']));
    expect(game.profile.history).toHaveLength(1);
  });
});
