import { describe, expect, it } from 'vitest';
// @ts-expect-error a script without types
import { deal, readVotes, tally } from '../scripts/rounds/ballot.mjs';

interface Card { pair: string; change: string; scene: string; seed: string; newSide: 'A' | 'B' }
type Vote = { side: string; high: boolean; defect: string; reason: string };
const pairs = ['snow', 'crypt'].flatMap((scene) => ['1', '2', '3', '4'].map((seed) => ({ change: 'glow', scene, seed })));
/** Votes of a judge who answers `pick(card)` with new, old or same. */
const judge = (cards: Card[], pick: (c: Card) => 'new' | 'old' | 'same', high = false): Record<string, Vote> => Object.fromEntries(cards.map((c) => {
  const want = c.change === 'identical' ? 'same' : pick(c);
  return [c.pair, { side: want === 'same' ? 'same' : (want === 'new') === (c.newSide === 'A') ? 'A' : 'B', high, defect: 'none', reason: '' }];
}));
const key: Card[][] = deal(pairs, 3);
const verdict = (pick: (c: Card) => 'new' | 'old' | 'same', repairs: string[] = []) => tally(key, key.map((k) => judge(k, pick)), repairs).changes.glow;

describe('the ballot', () => {
  it('shows every judge all pairs in another order, with the sides swapped for the next one', () => {
    for (const cards of key) expect(cards.map((c) => `${c.change} ${c.scene} ${c.seed}`).sort()).toEqual([...pairs.map((p) => `glow ${p.scene} ${p.seed}`), 'identical snow 1'].sort());
    expect(key[0]!.map((c) => c.scene + c.seed)).not.toEqual(key[1]!.map((c) => c.scene + c.seed));
    const side = (j: number, c: Card) => key[j]!.find((o) => o.change === c.change && o.scene === c.scene && o.seed === c.seed)!.newSide;
    for (const c of key[0]!) { expect(side(1, c)).not.toBe(c.newSide); expect(side(2, c)).toBe(c.newSide); }
    expect(new Set(key[0]!.map((c) => c.newSide)).size).toBe(2);
  });

  it('keeps a clear win and drops a narrow one', () => {
    expect(verdict(() => 'new').keep).toBe(true);
    // Six of eight pairs are three quarters, five are not two thirds.
    expect(verdict((c) => (c.seed === '4' ? 'same' : 'new')).keep).toBe(true);
    expect(verdict((c) => (c.seed === '4' || (c.seed === '3' && c.scene === 'snow') ? 'same' : 'new')).keep).toBe(false);
  });

  it('drops what loses one scene type, however often it wins elsewhere', () => {
    const c = tally(deal([...pairs, { change: 'glow', scene: 'choir', seed: '1' }], 3), deal([...pairs, { change: 'glow', scene: 'choir', seed: '1' }], 3).map((k: Card[]) => judge(k, (p) => (p.scene === 'choir' ? 'old' : 'new')))).changes.glow;
    expect(c).toMatchObject({ new: 24, old: 3, lost: ['choir'], keep: false });
  });

  it('asks less of a repair: a tie is enough, a loss is not', () => {
    expect(verdict(() => 'same').keep).toBe(false);
    expect(verdict(() => 'same', ['glow']).keep).toBe(true);
    expect(verdict((c) => (Number(c.seed) > 2 ? 'old' : 'new'), ['glow']).keep).toBe(false);
  });

  it('does not count a judge who always takes one side, and voids a vote of judges who see differences where none are', () => {
    const stuck = Object.fromEntries(key[2]!.map((c) => [c.pair, { side: 'A', high: false, defect: 'none', reason: '' }]));
    const r = tally(key, [judge(key[0]!, () => 'new'), judge(key[1]!, () => 'new'), stuck]);
    expect(r.changes.glow).toMatchObject({ new: 16, old: 0 });
    expect(r.notes.join()).toContain('judge 3 does not count');
    const fooled = key.map((k) => ({ ...judge(k, () => 'new'), [k.find((c) => c.change === 'identical')!.pair]: { side: 'A', high: true, defect: 'none', reason: '' } }));
    expect(tally(key, fooled)).toMatchObject({ valid: false, changes: { glow: { keep: false } } });
  });

  it('needs two judges who voted, whatever number the ballot was made for', () => {
    expect(tally(key, [judge(key[0]!, () => 'new'), {}, {}])).toMatchObject({ valid: false, changes: { glow: { keep: false } } });
    expect(tally(key, [judge(key[0]!, () => 'new'), judge(key[1]!, () => 'new'), {}])).toMatchObject({ valid: true, changes: { glow: { keep: true } } });
  });

  it('reads the lines of a judge, whatever stands around them', () => {
    const v = readVotes('Here are my votes:\n01 | A | high | defect in B | clearer\n| 2 | same | low | none | -\n**03** | b | low | both | dark\n');
    expect(v).toMatchObject({ '01': { side: 'A', high: true }, '03': { side: 'B', defect: 'both' } });
  });
});
