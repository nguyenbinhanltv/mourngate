import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Frame from '@/game/core/frame';
import type * as Pads from '@/game/core/pads';
import type * as Full from '@/game/ui/full-screen';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('in a frame of another page', () => {
  /** As much of an element as the rules look at. */
  class Box extends EventTarget {
    constructor(readonly tag: string, readonly parentElement: Box | null = null, readonly scrollTop = 0, readonly scrollHeight = 100, readonly overflowY = 'visible') { super(); }
    readonly clientHeight = 100;
    readonly overflowX = 'visible';
    /** Enough of a selector: tag names, and the one exception that is asked for. */
    matches(list: string): boolean {
      return list.split(',').map((s) => s.trim()).some((s) => (s === 'input:not([type=checkbox])' ? this.tag === 'range' : s === 'input' ? ['range', 'checkbox'].includes(this.tag) : s === this.tag));
    }
  }
  let win: EventTarget;
  let hold: () => void;
  let holdKey: (e: KeyboardEvent) => void;
  beforeEach(async () => {
    win = new EventTarget();
    vi.stubGlobal('self', win);
    vi.stubGlobal('top', {});
    vi.stubGlobal('Element', Box);
    vi.stubGlobal('getComputedStyle', (b: Box) => b);
    for (const name of ['addEventListener', 'removeEventListener'] as const) vi.stubGlobal(name, win[name].bind(win));
    ({ holdPage: hold, holdKey } = await import('@/game/core/frame') as typeof Frame);
  });
  const send = (type: string, target: Box, facts: object): boolean => {
    const e = Object.assign(new Event(type, { cancelable: true }), facts);
    Object.defineProperty(e, 'target', { value: target });
    win.dispatchEvent(e);
    return e.defaultPrevented;
  };
  const key = (name: string, target = new Box('body'), more = {}): boolean => send('keydown', target, { key: name, ...more });
  const wheel = (deltaY: number, target = new Box('canvas'), more = {}): boolean => send('wheel', target, { deltaX: 0, deltaY, ...more });

  it('keeps that page still under the keys and the wheel', () => {
    hold();
    for (const k of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End', ' ']) expect(key(k), k).toBe(true);
    expect([wheel(100), wheel(-100)]).toEqual([true, true]);
    // What scrolls nothing stays what it is.
    for (const k of ['w', 'Tab', 'Enter', 'F5']) expect(key(k), k).toBe(false);
    expect([key('ArrowLeft', undefined, { altKey: true }), wheel(100, undefined, { ctrlKey: true })]).toEqual([false, false]);
  });

  it('leaves a control what it does with a key, and nothing more', () => {
    hold();
    expect([key(' ', new Box('button')), key('End', new Box('range')), key('ArrowLeft', new Box('range')), key(' ', new Box('checkbox'))]).toEqual([false, false, false, false]);
    expect([key('PageDown', new Box('button')), key('PageDown', new Box('checkbox')), key(' ', new Box('a'))]).toEqual([true, true, true]);
  });

  it('lets a list scroll until it ends, and not the page behind it', () => {
    hold();
    const row = (top: number): Box => new Box('div', new Box('div', null, top, 300, 'auto'));
    expect([wheel(50, row(0)), wheel(50, row(199)), key('PageDown', row(100)), wheel(-50, row(20))]).toEqual([false, true, false, false]);
    expect([wheel(50, row(200)), wheel(-50, row(0)), key('Home', row(0))]).toEqual([true, true, true]);
  });

  it('hears the keys after the game, which leaves alone what somebody else has used', () => {
    hold();
    const heard: boolean[] = [];
    win.addEventListener('keydown', (e) => heard.push(e.defaultPrevented));
    key(' ');
    hold();
    key(' ');
    expect(heard).toEqual([true, false]);
  });

  /** A message ends the way of a key before the window hears it, and asks for itself. */
  const kept = (name: string, target: Box): boolean => {
    const e = Object.assign(new Event('keydown', { cancelable: true }), { key: name });
    Object.defineProperty(e, 'target', { value: target });
    holdKey(e as unknown as KeyboardEvent);
    return e.defaultPrevented;
  };
  it('stays still under a message too, whose button still takes its key', () => {
    expect([kept('ArrowDown', new Box('button')), kept('PageDown', new Box('button')), kept(' ', new Box('button'))]).toEqual([true, true, false]);
  });

  it('does nothing on a page of our own', () => {
    vi.stubGlobal('top', win);
    hold();
    expect([key(' '), wheel(100), kept('PageDown', new Box('button'))]).toEqual([false, false, false]);
  });

  it('goes on without gamepads where the question is an error, and asks once', async () => {
    const ask = vi.fn(() => { throw new Error('not allowed'); });
    vi.stubGlobal('navigator', { getGamepads: ask });
    const { gamepads } = await import('@/game/core/pads') as typeof Pads;
    expect([gamepads(), gamepads()]).toEqual([[], []]);
    expect(ask).toHaveBeenCalledTimes(1);
  });
});

it('has a switch for the full screen where the browser can do it and the portal has none of its own', async () => {
  const has = async (mode: string, fullscreenEnabled: boolean): Promise<boolean> => {
    vi.resetModules();
    vi.stubEnv('MODE', mode);
    vi.stubGlobal('document', { fullscreenEnabled });
    return (await import('@/game/ui/full-screen') as typeof Full).canFillScreen();
  };
  expect([await has('production', true), await has('itch', true), await has('crazygames', true)]).toEqual([true, true, false]);
  expect([await has('production', false), await has('itch', false)]).toEqual([false, false]);
});
