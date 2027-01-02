import { beforeAll, describe, expect, it, vi } from 'vitest';
import { EnemyState, EnemyType, Tier } from '@/game/core/ids';
import type { IsoCam } from '@/game/render/types';
import { createWorld } from '@/game/sim/create';
import { spawnEnemy } from '@/game/sim/enemies';
import { placeHero } from '@/game/sim/hero';
import { generateDungeon } from '@/game/systems/dungeon-gen';
import { createStats } from '@/game/systems/stats';
import { BasinCard } from '@/game/ui/basin-card';
import { apart, CARD, seat } from '@/game/ui/candle-cards';
import type { Overlay } from '@/game/ui/nameplates';

const U = 7.2;
const [W, H] = [1280, 720];
const WIDE = 190;
const FREE = { top: 0, side: false, speech: false };
const foot = (x: number, y: number, taken = FREE): { x: number; y: number } => ({ ...seat(x, y, WIDE, W, U, taken) });

beforeAll(() => {
  const ctx: unknown = new Proxy({ canvas: { width: WIDE, height: 62 } }, {
    get: (t, k) => (k === 'canvas' ? t.canvas : k === 'measureText' ? (text: string) => ({ width: text.length * 6 }) : () => ctx),
    set: () => true,
  });
  vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) });
});

describe('a card that hangs in the world', () => {
  it('hangs over its thing where nothing is in the way', () => {
    expect(foot(600, 400)).toEqual({ x: 505, y: Math.round(400 - CARD.h * U) });
  });

  it('keeps off the map and the tracker, and slides to the edge below them without a jump', () => {
    for (let y = 60; y < 300; y += 10) expect(foot(1250, y).x + WIDE, `${y}`).toBeLessThanOrEqual(W - 34 * U);
    expect(foot(1250, 640).x + WIDE).toBeGreaterThan(W - 2 * U);
    for (let y = 60; y < 700; y++) expect(Math.abs(foot(1250, y + 1).x - foot(1250, y).x), `${y}`).toBeLessThan(8);
  });

  it('keeps above the card at the side while that is up, and below the message at the top', () => {
    const side = { ...FREE, side: true };
    for (let y = 340; y < 560; y += 10) expect(foot(300, y, side).y + CARD.h * U, `${y}`).toBeLessThanOrEqual(48 * U);
    expect(foot(300, 300, side)).toEqual(foot(300, 300));
    expect(foot(700, 450, side)).toEqual(foot(700, 450));
    expect(foot(640, 100, { ...FREE, top: 20 }).y).toBe(Math.round(21 * U));
  });

  it('keeps above the words over the bar while somebody speaks', () => {
    const speech = { ...FREE, speech: true };
    for (let y = 520; y < 630; y += 10) expect(foot(700, y, speech).y + CARD.h * U, `${y}`).toBeLessThanOrEqual(71.6 * U);
    expect(foot(700, 500, speech)).toEqual(foot(700, 500));
    expect(foot(1000, 560, speech)).toEqual(foot(1000, 560));
  });

  it('goes under the other one when the edge has pushed two together', () => {
    const spots = [{ x: 836, y: 200, wide: WIDE, off: 300 }, { x: 800, y: 190, wide: WIDE, off: 0 }, { x: 300, y: 200, wide: WIDE, off: 0 }, { x: 836, y: 210, wide: WIDE, off: -1 }];
    apart(spots, U);
    const [moved, still, far] = [spots.find((s) => s.off === 300)!, spots.find((s) => s.x === 800)!, spots.find((s) => s.x === 300)!];
    expect([still.y, far.y]).toEqual([190, 200]);
    expect(moved.y).toBeGreaterThanOrEqual(still.y + CARD.h * U);
  });
});

describe('the card of the basin', () => {
  it('stays away while somebody fights him there', () => {
    const level = generateDungeon(324, 0);
    const w = createWorld(level, createStats(), 1);
    const basin = level.stations.find((s) => s.kind === 'basin')!;
    placeHero(w, basin.x, basin.z + 1.5, 0);
    w.wisps.count = 3;
    let cards = 0;
    const o = { ctx: new Proxy({}, { get: () => () => {}, set: () => true }), u: U, dpr: 1, width: W, height: H, touch: () => void cards++ } as unknown as Overlay;
    const cam = { worldToScreen: (_x: number, _y: number, _z: number, out: { x: number; y: number; visible: boolean }) => Object.assign(out, { x: 640, y: 300, visible: true }) } as unknown as IsoCam;
    const card = new BasinCard();
    const hangs = (): boolean => {
      cards = 0;
      card.draw(o, w, cam, FREE);
      return cards > 0;
    };
    expect(hangs()).toBe(true);
    const i = spawnEnemy(w, EnemyType.Husk, basin.x + 4, basin.z, Tier.Normal, 0, -1, false);
    w.enemies.state[i] = EnemyState.Chase;
    expect(hangs()).toBe(false);
    w.enemies.state[i] = EnemyState.Idle;
    expect(hangs()).toBe(true);
  });
});
