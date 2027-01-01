import { describe, expect, it } from 'vitest';
import { freePlace } from '../src/game/ui/nameplates';

const U = 7.2;
const hero = { x: 640, top: 270, foot: 380 };
const none = new Float32Array(0);
/** Bars as they are placed one after the other, [centre, top]. */
function all(wanted: readonly (readonly [cx: number, cy: number, foot: number])[]): [number, number][] {
  const placed = new Float32Array(wanted.length * 2);
  return wanted.map(([cx, cy, foot], i) => {
    const y = freePlace(cx, cy, foot, U, hero, placed, i, false);
    placed[i * 2] = cx;
    placed[i * 2 + 1] = y;
    return [cx, y];
  });
}

describe('life bars of common enemies', () => {
  it('stay at the head when nothing is in the way', () => expect(freePlace(900, 200, 300, U, hero, none, 0, false)).toBe(200));
  it('leave the hero and go to the feet of their owner', () => expect(freePlace(650, 300, 420, U, hero, none, 0, false)).toBe(420));
  it('come back to the head later than they left it', () => {
    const edge = hero.foot + 3;
    expect(freePlace(650, edge, 480, U, hero, none, 0, false)).toBe(edge);
    expect(freePlace(650, edge, 480, U, hero, none, 0, true)).toBe(480);
  });
  it('are never pushed up onto him from below', () => {
    const [, second] = all([[640, hero.foot + 1, 430], [645, hero.foot + 2, 430]]);
    expect(second![1]).toBeGreaterThanOrEqual(hero.foot);
  });
  it('never touch each other, however many enemies stand in one place', () => {
    const bars = all(Array.from({ length: 24 }, (_, i) => [600 + (i % 6) * 14, 240 + (i % 5) * 6, 400 + (i % 4) * 5] as const));
    for (const [i, [ax, ay]] of bars.entries()) for (const [bx, by] of bars.slice(i + 1)) expect(Math.abs(ax - bx) >= 5.8 * U || Math.abs(ay - by) >= U).toBe(true);
  });
  it('never lie on the hero', () => {
    const bars = all(Array.from({ length: 24 }, (_, i) => [560 + i * 7, 250 + (i * 17) % 140, 385 + (i * 11) % 60] as const));
    for (const [x, y] of bars) expect(Math.abs(x - hero.x) >= (2.9 + 2) * U || y + U <= hero.top || y >= hero.foot).toBe(true);
  });
});
