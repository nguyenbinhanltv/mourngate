import type * as React from 'react';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameApi, RunKind } from '@/game/api';
import { EnemyType } from '@/game/core/ids';
import { Game } from '@/game/game';
import { runDetail } from '@/game/run-detail';
import { damageEnemy } from '@/game/sim/combat';
import { Source } from '@/game/sim/ledger';
import { Tally } from '@/game/sim/yard';
import { createProfile, RUN_KINDS } from '@/game/systems/profile';
import { parseSave } from '@/game/systems/save';
import { PauseMenu } from '@/game/ui/panels/screens';
import { WaypointPanel } from '@/game/ui/panels/waypoint';
import type { Look } from '@/game/ui/look';
import { advice, companyWords, TallyPanel, versus } from '@/game/ui/tally';
import { GameContext } from '@/game/ui/use-game';

// The panels are drawn to text here, where nothing ever changes under them.
vi.mock('react', async (real) => ({ ...(await real<typeof React>()), useSyncExternalStore: (_: unknown, now: () => unknown) => now() }));

/** The rules of the yard itself are in sim-yard.test.ts; this is the way in, the way out, and what the player reads. */

let game: Game;
let awaited: readonly number[] | undefined;
beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', (f: () => void) => setTimeout(f, 0));
  game = new Game();
  game.views = {
    hud: { setVisible: () => {} }, frame: () => {}, wear: () => {}, lacksFoe: () => false, settings: () => {}, audio: { play: () => {} }, level: { setStation: () => {} },
    stage: { cam: { narrow: 1, near: 1 } }, furnish: async () => {}, enter: () => {}, warm: async (_: unknown, foes?: readonly number[]) => { awaited = foes; },
  } as unknown as Game['views'];
  (game as unknown as { input: unknown }).input = { poll: () => {}, consume: () => {} };
  game.profile = createProfile();
  vi.spyOn(game, 'save').mockImplementation(() => {});
});
afterEach(() => void vi.unstubAllGlobals());
const seconds = (n: number): void => { for (let i = 0; i < n * 60; i++) game.advance(1 / 60); };
const html = (panel: () => ReactNode): string => renderToStaticMarkup(createElement(GameContext, { value: game as GameApi }, createElement(panel)));

describe('the way to the practice yard', () => {
  it('opens with its puppet, on the chosen difficulty, and leads back to Mourngate', async () => {
    game.profile.tierUnlocked = 3;
    await game.startRun({ kind: 'yard', tier: 3 });
    expect([game.run?.kind, game.world!.yard.open, game.world!.tier.index, awaited]).toEqual(['yard', 1, 3, [EnemyType.Puppet]]);
    seconds(1);
    game.leaveRun();
    await vi.waitFor(() => expect([game.loading, game.run?.kind]).toEqual([1, 'campaign']));
    expect(game.world!.yard.open).toBe(0);
    expect(awaited).toEqual([]);
  });

  it('leaves the save as it was, whatever he does there', async () => {
    await game.startRun({ kind: 'yard', tier: 0 });
    const was = JSON.stringify(game.profile);
    game.world!.run.kills = 5;
    seconds(2);
    game.leaveRun();
    await vi.waitFor(() => expect(game.run?.kind).toBe('campaign'));
    expect(JSON.stringify(game.profile)).toBe(was);
  });

  it('is no road: a save knows the same roads as before, and comes back unchanged', () => {
    const roads: RunKind[] = ['campaign', 'dungeon', 'bossrush', 'waves'];
    expect([...RUN_KINDS].sort()).toEqual([...roads].sort());
    const old = createProfile();
    old.history.push({ day: '2026-11-02', kind: 'waves', tier: 1, classId: 0, victory: false, time: 300, kills: 80, wave: 9, bestHit: 1234, daily: false });
    old.bests.waves[1] = { time: 300, wave: 9 };
    expect(parseSave(JSON.stringify(old))).toEqual(old);
  });
});

describe('a trial', () => {
  it('begins anew with the company he asks for, and only there', async () => {
    await game.startRun({ kind: 'yard', tier: 0 });
    game.beginTrial(true);
    seconds(0.1);
    expect([game.world!.yard.group, game.world!.enemies.alive]).toEqual([1, 7]);
    game.beginTrial();
    seconds(0.1);
    expect(game.world!.yard.group).toBe(1);
    game.beginTrial(false);
    seconds(0.1);
    expect([game.world!.yard.group, game.world!.enemies.alive]).toEqual([0, 1]);
    await game.startRun({ kind: 'campaign', tier: 0 });
    game.beginTrial(true);
    expect([game.world!.yard.wanted, game.world!.yard.due]).toEqual([0, 0]);
  });

  it('is compared in one line', () => {
    expect(versus(1240, 1310, true)).toBe('before 1,240, now 1,310, +5.6 %');
    expect(versus(1310, 1240, true)).toBe('before 1,310, now 1,240, −5.3 %');
    expect(versus(1240, 1240.2, true)).toBe('before 1,240, now 1,240, +0.0 %');
    expect(versus(1240, 9000, false)).toBe('before 1,240');
    expect(versus(0, 1310, true)).toBe('');
  });

  it('says how long to fight, and that a break costs nothing', () => {
    expect(advice(Tally.Ready, 0, 0)).toMatch(/first blow/);
    expect(advice(Tally.Rests, 40, 31)).toMatch(/rest.*wait/);
    expect(advice(Tally.Rests, 12, 31)).toMatch(/rest.*0:30.*luck/);
    expect(advice(Tally.Runs, 12, 31)).toContain('0:31');
    expect(advice(Tally.Runs, 32, 31)).toBe('');
    // Two equal trials of a few seconds differ by more than most rings do.
    for (const before of [0, 9]) expect(advice(Tally.Runs, 12, before)).toMatch(/0:30.*luck/);
    // However long he goes on, the last trial was short.
    expect(advice(Tally.Runs, 40, 9, true)).toMatch(/0:09.*luck/);
    expect(advice(Tally.Rests, 40, 9, true)).toMatch(/rest.*0:09.*luck/);
    expect(advice(Tally.Runs, 40, 31, true)).toMatch(/0:31.*ended/);
    expect(companyWords(0)).not.toBe(companyWords(1));
  });
});

/** As much of an element as the tally uses. */
class El {
  className = '';
  hidden = false;
  kids: (El | string)[] = [];
  readonly clicks: (() => void)[] = [];
  readonly style = { setProperty: () => {} };
  readonly classList = { toggle: (name: string, on: boolean) => void (on ? this.marks.add(name) : this.marks.delete(name)) };
  readonly marks = new Set<string>();
  set textContent(text: string) { this.kids = [text]; }
  append(...more: (El | string)[]): void { this.kids.push(...more); }
  addEventListener(_: string, f: () => void): void { this.clicks.push(f); }
  setAttribute(): void {}
  blur(): void {}
  /** What is to be read, in its order, without what is hidden. */
  get text(): string { return this.hidden ? '' : this.kids.map((k) => (typeof k === 'string' ? k : k.text)).filter(Boolean).join(' '); }
  /** The innermost element that fits. */
  find(fits: (e: El) => boolean): El | undefined {
    for (const k of this.kids) {
      const found = typeof k === 'string' ? undefined : k.find(fits);
      if (found) return found;
    }
    return fits(this) ? this : undefined;
  }
  button(word: string): El | undefined {
    return this.find((e) => e.clicks.length > 0 && e.text.includes(word));
  }
}

describe('the tally on the screen', () => {
  const look = { cap: () => 'G', onPad: false } as unknown as Look;
  const panel = (): { el: El; view: TallyPanel } => {
    vi.stubGlobal('document', { createElement: () => new El() });
    const el = new El();
    return { el, view: new TallyPanel(el as unknown as HTMLElement, game, look) };
  };

  it('is there in the yard only', async () => {
    const { el, view } = panel();
    await game.startRun({ kind: 'campaign', tier: 0 });
    view.update(game.world!, 1);
    expect(el.text).toBe('');
    await game.startRun({ kind: 'yard', tier: 0 });
    view.update(game.world!, 1);
    expect(el.text).toContain('damage per second');
  });

  it('names what struck as the page after a run does, the largest first, and compares two trials', async () => {
    const { el, view } = panel();
    await game.startRun({ kind: 'yard', tier: 0 });
    const w = game.world!;
    const trial = (burn: number): void => {
      for (let s = 0; s < 6; s++) {
        damageEnemy(w, 0, 100, 0, 0, 0, 0, 0, Source.Thorns);
        damageEnemy(w, 0, burn, 0, 0, 0, 0, 0, Source.Burn);
        seconds(1);
      }
      view.update(w, 1);
    };
    trial(300);
    const names = runDetail(w).damage.map((d) => d.name);
    expect(names).toHaveLength(2);
    expect(el.text).toContain(`${names[0]} 75 % ${names[1]} 25 %`);
    expect(el.text).toContain('Since the first blow 478 Time 0:06');
    expect(el.text).not.toContain('before');
    el.button('Begin anew')!.clicks[0]!();
    seconds(0.1);
    view.update(w, 1);
    expect(el.text).toContain('before 478');
    trial(340);
    expect(el.text).toContain('before 478, now 526, +10.0 %');
    // Green is a promise, and six seconds cannot give it.
    const line = el.find((e) => e.text.startsWith('before'))!;
    expect(line.marks.has('is-more')).toBe(false);
    for (let k = 0; k < 5; k++) trial(340);
    // Nor can a long trial beside a short one: the two are compared where the short one ended.
    expect([line.text, line.marks.has('is-more')]).toEqual(['before 478, now 526, +10.0 %', false]);
    expect(el.text).toMatch(/Compared at 0:0\d, so luck decides/);
    el.button('Begin anew')!.clicks[0]!();
    for (let k = 0; k < 6; k++) trial(600);
    expect([line.text.includes('+'), line.marks.has('is-more')]).toEqual([true, true]);
  });

  it('hangs seven puppets and one again with its button', async () => {
    const { el, view } = panel();
    await game.startRun({ kind: 'yard', tier: 0 });
    for (const [seven, count] of [[0, 7], [1, 1]] as const) {
      view.update(game.world!, 1);
      el.button(companyWords(seven))!.clicks[0]!();
      seconds(0.1);
      expect(game.world!.enemies.alive).toBe(count);
    }
  });
});

describe('the panels', () => {
  it('name the yard beside the roads and promise no reward there', async () => {
    expect(html(() => createElement(WaypointPanel, { onClose: () => {} }))).toContain('The Practice Yard');
    await game.startRun({ kind: 'yard', tier: 0 });
    const text = html(() => createElement(WaypointPanel, { onClose: () => {} }));
    expect(text).toContain('Return to Mourngate');
    expect(text).toContain('Enemy level');
    expect(text).not.toMatch(/Experience|Spoils/);
  });

  it('let him choose the company and leave from the pause', async () => {
    const pause = (): string => html(() => createElement(PauseMenu, { onClose: () => {} }));
    await game.startRun({ kind: 'yard', tier: 0 });
    expect(pause()).toContain(companyWords(0));
    expect(pause()).toContain('Return to Mourngate');
    await game.startRun({ kind: 'campaign', tier: 0 });
    expect(pause()).not.toContain(companyWords(0));
  });
});
