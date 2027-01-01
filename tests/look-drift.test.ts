import { describe, expect, it } from 'vitest';
import { LIGHT_DEFAULTS } from '../src/game/render/lights';
import { MOODS } from '../src/game/render/stage';
// @ts-expect-error a script without types
import { drift, perScene } from '../scripts/rounds/drift.mjs';
import start from '../docs/rounds/start.json';

/**
 * What shapes brightness and contrast, as it was on 2027-01-01. A vote compares a change with the day before, so many small
 * steps in one direction pass every vote; this compares with the start. Change these numbers only when the owner has chosen
 * another look, never to make the test pass.
 */
const START = {
  snow: { keyI: 0.12, fillI: 0.53, hemiI: 0.42, heroI: 34, frontI: 1.9, lamps: 0.68, exposure: 1, bloom: 0.08, saturation: 1, contrast: 1, vignette: 0.3, floor: 0.37, fogD: 0.032, mist: 0.13 },
  crypt: { keyI: 0.14, fillI: 0.37, hemiI: 0.34, heroI: 19, frontI: 3.6, lamps: 0.94, exposure: 1, bloom: 0.085, saturation: 1, contrast: 1, vignette: 0.3, floor: 0.36, fogD: 0.043, mist: 0.15 },
  boss: { keyI: 0.05, fillI: 0.37, hemiI: 0.59, heroI: 14, frontI: 6.4, lamps: 1, exposure: 1, bloom: 0.085, saturation: 1, contrast: 1, vignette: 0.28, floor: 0.5, fogD: 0.064, mist: 0.12 },
} as const;
const LAMPS = { brazier: 16, torch: 6, candles: 3.4, fire: 24, moonshaft: 15, crystal: 9 } as const;
/** One setting may move this far, all of a group together in one direction only this far on average. */
const ONE = 0.3;
const MANY = 0.06;
const LIGHT = ['keyI', 'fillI', 'hemiI', 'heroI', 'frontI', 'lamps', 'exposure'] as const;
const PUNCH = ['bloom', 'saturation', 'contrast', 'vignette', 'floor'] as const;
const AIR = ['fogD', 'mist'] as const;

const change = (now: number, then: number): number => now / then - 1;
const mean = (v: readonly number[]): number => v.reduce((a, b) => a + b, 0) / v.length;

describe('the look stays what the owner chose', () => {
  const zones = Object.keys(START) as (keyof typeof START)[];
  it('moves no single setting far', () => {
    for (const z of zones) for (const [k, then] of Object.entries(START[z])) expect(Math.abs(change(MOODS[z][k as 'keyI'], then)), `${z} ${k}`).toBeLessThanOrEqual(ONE);
    for (const [k, then] of Object.entries(LAMPS)) expect(Math.abs(change(LIGHT_DEFAULTS[k as 'torch'].intensity, then)), k).toBeLessThanOrEqual(ONE);
  });
  it.each([['light', LIGHT], ['punch', PUNCH], ['air', AIR]] as const)('does not creep in many small steps: %s', (_, group) => {
    expect(Math.abs(mean(zones.flatMap((z) => group.map((k) => change(MOODS[z][k], START[z][k])))))).toBeLessThanOrEqual(MANY);
  });
});

describe('the comparison with the start', () => {
  const same = structuredClone(start) as Record<string, Record<string, number>>;
  const off = (now: unknown): string[] => (drift(start, now) as [string, string, number, number, boolean][]).filter((r) => !r[4]).map((r) => `${r[0]} ${r[1]}`);
  it('finds nothing in the same pictures', () => expect(off(same)).toEqual([]));
  it('finds one scene that left its limits', () => {
    const now = structuredClone(same);
    now.arena!.edges! *= 1.3;
    expect(off(now)).toEqual(['arena edges']);
  });
  it('finds a small step that all scenes take together', () => {
    const now = structuredClone(same);
    for (const s of Object.values(now)) s.detail! *= 1.12;
    expect(off(now)).toEqual(['all detail']);
  });
  it('averages the pictures of a scene and leaves the old ones of a pair out', () => {
    const v = { mean: 10, contrast: 1, detail: 1, edges: 1, black: 0 };
    expect(perScene({ 'core.1.new': v, 'core.2.new': { ...v, mean: 20 }, 'core.1.old': { ...v, mean: 900 } }).core.mean).toBe(15);
  });
});
