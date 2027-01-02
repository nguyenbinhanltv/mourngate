import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COUNT_PATH, LOCAL, STEPS, WORDS_KEPT, type Count as Bundle } from '@/contracts/server';
import { asksNotToBeCounted, Count, isVisit, rangeOf, type Outside } from '@/game/count';
import { Ev } from '@/game/core/events';
import { EnemyType, Tier } from '@/game/core/ids';
import { createWorld } from '@/game/sim/create';
import { createDirector } from '@/game/sim/director';
import type { World } from '@/game/sim/world';
import { buildMourngate } from '@/game/systems/levels/mourngate';
import { createProfile } from '@/game/systems/profile';
import { parseSave } from '@/game/systems/save';
import { createStats } from '@/game/systems/stats';
import { computeStats } from '@/game/systems/stats-compute';
import { FULL, WAKING } from '@/game/systems/strength';
import { readCount } from '../server/validate';

const BUILD = '1a2b3c4';
let profile: ReturnType<typeof createProfile>;
let posts: { path: string; type: string; body: Blob }[];
/** One tab: what it remembers outlives its pages. */
let tab: Map<string, string>;
let browser: { -readonly [K in keyof Outside['browser']]: Outside['browser'][K] };
beforeEach(() => {
  vi.useFakeTimers();
  profile = createProfile('Ann');
  posts = [];
  tab = new Map();
  browser = { language: 'vi-VN', sendBeacon: (path, body) => { posts.push({ path: String(path), type: (body as Blob).type, body: body as Blob }); return true; } };
});
afterEach(() => vi.useRealTimers());

const visit = (memory: Outside['memory'] = { getItem: (k) => tab.get(k) ?? null, setItem: (k, v) => void tab.set(k, v) }): Count => new Count(BUILD, () => profile, { browser, memory });
/** Everything that went out so far, one list for each bundle. The server itself reads it. */
const sent = async (): Promise<string[][]> => {
  const all = await Promise.all(posts.map(async ({ path, type, body }) => {
    expect([path, type]).toEqual([COUNT_PATH, 'application/json']);
    const bundle: Bundle | null = readCount(Buffer.from(await body.arrayBuffer()));
    expect(bundle, 'the server refuses it').not.toBeNull();
    expect(bundle!.build).toBe(BUILD);
    return bundle!.steps.map(([step, value]) => `${step} ${value}`.trim());
  }));
  return all;
};
const world = (mode: 'campaign' | 'dungeon' | 'yard' | 'night' = 'campaign'): World => {
  const stats = createStats();
  computeStats(profile, stats);
  const w = createWorld(buildMourngate(), stats, 5);
  if (mode !== 'campaign') w.director = createDirector(w.level, mode);
  return w;
};

describe('who is counted', () => {
  it('a visit to a release, and no developer, test or program', () => {
    expect(isVisit(BUILD, 'mourngate.alandev.io.vn', false, false)).toBe(true);
    for (const [why, ...args] of [
      ['a build of his own', LOCAL, 'mourngate.alandev.io.vn', false, false], ['the tools', BUILD, 'mourngate.alandev.io.vn', true, false], ['a driven browser', BUILD, 'mourngate.alandev.io.vn', false, true],
      ...['localhost', '127.0.0.1', '127.1.2.3', '[::1]', 'game.localhost', ''].map((host) => [host, BUILD, host, false, false] as const),
    ] as const) expect(isVisit(...(args as unknown as Parameters<typeof isVisit>)), why).toBe(false);
  });

  it('nobody whose browser says no, and nobody who says it himself', async () => {
    expect([{}, { doNotTrack: null }, { doNotTrack: '0' }, { doNotTrack: 'unspecified' }, { globalPrivacyControl: false }].map(asksNotToBeCounted)).toEqual([false, false, false, false, false]);
    expect([{ doNotTrack: '1' }, { doNotTrack: 'yes' }, { globalPrivacyControl: true }].map(asksNotToBeCounted)).toEqual([true, true, true]);
    const play = (): void => { const c = visit(); c.begin(); const w = world(); w.run.damage = 1; c.frame(w, 60); vi.runAllTimers(); c.end('mouse'); };
    browser.doNotTrack = '1';
    play();
    browser.doNotTrack = null;
    profile.settings.count = false;
    play();
    expect(posts).toEqual([]);
    // And nothing is remembered about him.
    expect([tab.size, profile.visits]).toEqual([0, 0]);
  });

  it('nobody who switches it off in the middle, from that moment on', async () => {
    const c = visit();
    c.begin();
    c.note('fight');
    profile.settings.count = false;
    vi.runAllTimers();
    c.note('fall');
    c.end('mouse');
    expect(await sent()).toEqual([['opened', 'language vi']]);
  });

  it('nothing that happened while it was switched off, also when it is on again', async () => {
    const c = visit();
    profile.settings.count = false;
    c.note('fall');
    profile.settings.count = true;
    c.note('fight');
    vi.runAllTimers();
    expect(await sent()).toEqual([['fight']]);
  });
});

describe('what goes out', () => {
  it('is every step once, in small bundles', async () => {
    const c = visit();
    c.begin();
    expect(await sent()).toEqual([['opened', 'language vi']]);
    c.note('renderer', 'webgpu');
    const w = world();
    c.frame(w, 1);
    w.run.damage = 12;
    w.boss = 3;
    w.enemies.type[3] = EnemyType.Boss;
    for (let i = 0; i < 100; i++) c.frame(w, 1);
    expect(posts).toHaveLength(1);
    vi.advanceTimersByTime(15_000);
    expect((await sent())[1]).toEqual(['renderer webgpu', 'zone cloister', 'fight', 'met cantor']);
    w.zone = 2;
    w.hero.dead = 1;
    w.events.push(Ev.EnemyDeath, 1, EnemyType.Husk, 0, 0, 0, 0, 0, Tier.Elite);
    w.events.push(Ev.EnemyDeath, 3, EnemyType.Boss, 0, 0, 0, 0, 0, Tier.Boss);
    c.frame(w, 250);
    c.end('gamepad');
    expect((await sent())[2]).toEqual(['fall', 'zone choir', 'beaten cantor', 'minutes 5 to 14', 'hands gamepad']);
    // The page comes back from the memory of the browser, and goes again.
    c.frame(w, 9999);
    c.end('mouse');
    vi.runAllTimers();
    expect(posts).toHaveLength(3);
  });

  it('tells an undervault that was begun from one that was finished, and no zones of it', async () => {
    const c = visit();
    const w = world('dungeon');
    c.frame(w, 1);
    w.director.victory = 1;
    c.frame(w, 1);
    c.end('touch');
    expect(await sent()).toEqual([['undervault begun', 'undervault finished', 'minutes under 1', 'hands touch']]);
  });

  it('tells how a hero who woke without his skills comes to them, and nothing of it for a whole one', async () => {
    const lived = async (after: (c: Count, w: World) => void): Promise<string[]> => {
      tab.clear();
      posts.length = 0;
      const c = visit();
      const w = world();
      w.hero.skills = WAKING;
      c.frame(w, 1);
      after(c, w);
      c.end('mouse');
      return (await sent()).flat().filter((step) => step.startsWith('waking'));
    };
    expect(await lived(() => {})).toEqual(['waking begun']);
    expect(await lived((c, w) => { w.hero.dead = 1; c.frame(w, 1); w.hero.dead = 0; w.hero.skills = FULL; c.frame(w, 1); w.hero.dead = 1; c.frame(w, 1); })).toEqual(['waking begun', 'waking fell', 'waking finished']);
    // Game.takeStrength says it before the next frame sees a whole hero.
    expect(await lived((c, w) => { c.note('waking', 'taken'); w.hero.skills = FULL; c.frame(w, 1); })).toEqual(['waking begun', 'waking taken']);
    // He loaded a saved game of somebody who has them all.
    expect(await lived((c) => c.frame(world(), 1))).toEqual(['waking begun']);
    // Another road gave them to him.
    expect(await lived((c) => { c.frame(world('dungeon'), 1); c.frame(world(), 1); })).toEqual(['waking begun']);
    const c = visit();
    posts.length = 0;
    c.frame(world(), 1);
    c.end('mouse');
    expect((await sent()).flat().some((step) => step.startsWith('waking'))).toBe(false);
  });

  it('tells who has skipped the night, and never the fall that it ends with', async () => {
    const c = visit();
    const w = world('night');
    w.run.damage = 12;
    c.frame(w, 1);
    w.hero.dead = 1;
    c.frame(w, 1);
    c.note('waking', 'skipped');
    const day = world();
    day.hero.skills = WAKING;
    c.frame(day, 1);
    c.end('mouse');
    expect((await sent()).flat()).toEqual(expect.arrayContaining(['fight', 'waking skipped', 'waking begun']));
    expect((await sent()).flat().filter((step) => /fall|fell/.test(step))).toEqual([]);
  });

  it('takes blows at the puppet of the practice yard for no fight', async () => {
    const c = visit();
    const w = world('yard');
    w.run.damage = 12;
    c.frame(w, 1);
    vi.runAllTimers();
    expect(await sent()).toEqual([]);
  });

  it('is the same visit after the page was loaded again in the same tab', async () => {
    const first = visit();
    first.begin();
    first.note('fight');
    first.end('mouse');
    const again = visit();
    again.begin();
    again.note('fight');
    again.note('fall');
    again.end('mouse');
    expect(await sent()).toEqual([['opened', 'language vi'], ['fight', 'minutes under 1', 'hands mouse'], ['fall']]);
    expect(profile.visits).toBe(1);
  });

  it('says once that somebody has come back, and never how often or who', async () => {
    for (let i = 0; i < 4; i++) {
      tab.clear();
      profile = parseSave(JSON.stringify(profile))!;
      visit().begin();
    }
    expect(await sent()).toEqual([['opened', 'language vi'], ['opened', 'language vi', 'second'], ['opened', 'language vi'], ['opened', 'language vi']]);
    expect(profile.visits).toBe(2);
    for (const visits of [-1, 7, 'x', null]) expect(parseSave(JSON.stringify({ ...profile, visits }))!.visits, String(visits)).toBeLessThanOrEqual(2);
  });

  it('leaves out what is not on the list', async () => {
    browser.language = 'C';
    const c = visit();
    c.begin();
    c.note('zone', 'attic');
    c.note('renderer', 'pending');
    vi.runAllTimers();
    expect(await sent()).toEqual([['opened']]);
  });

  it('knows a range for every length of play', () => {
    expect([0, 59.9, 60, 299, 300, 899, 900, 2699, 2700, 1e6].map(rangeOf)).toEqual(['under 1', 'under 1', '1 to 4', '1 to 4', '5 to 14', '5 to 14', '15 to 44', '15 to 44', '45 or more', '45 or more']);
    expect(STEPS.minutes).toHaveLength(5);
  });
});

describe('a browser that will not', () => {
  it('never stops the game', () => {
    const broken = (): never => { throw new Error('no'); };
    browser.sendBeacon = broken;
    for (const memory of [null, { getItem: broken, setItem: broken }, { getItem: () => '{"a":', setItem: () => {} }, { getItem: () => '[["constructor",""],["zone","attic"],7]', setItem: () => {} }, { getItem: () => '{"opened":1}', setItem: () => {} }]) {
      const c = visit(memory);
      expect(() => { c.begin(); c.frame(world(), 1); vi.runAllTimers(); c.end('mouse'); }).not.toThrow();
    }
  });
});

describe('the page about it', () => {
  const text = readFileSync(join(import.meta.dirname, '../public/privacy.md'), 'utf8');
  it('is short and names everything that is counted', () => {
    expect(text.split(/\s+/).filter(Boolean).length).toBeLessThan(200);
    const said: Record<keyof typeof STEPS, RegExp> = {
      opened: /visits begin/, second: /come back/, fight: /fight/, fall: /fall/, waking: /skip the first night, .*win back their skills/, zone: /reach a place/, undervault: /an undervault/, met: /great enemy/, beaten: /great enemy/, minutes: /how many minutes/, renderer: /renderer/, language: /language of the browser in two letters/, hands: /mouse, gamepad or touch/,
    };
    for (const [step, words] of Object.entries(said)) expect(text, step).toMatch(words);
    expect(text).toContain(`After ${WORDS_KEPT} days`);
  });
});
