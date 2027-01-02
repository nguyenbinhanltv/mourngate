import { describe, expect, it } from 'vitest';
import { ClassId } from '@/game/core/ids';
import { afflictionsOf, dailySeed } from '@/game/systems/daily';
import { markHash, readMark } from '@/game/systems/mark';
import { dungeonAffixesOf, TIER_COUNT, TIERS } from '@/game/systems/tiers';
import { markNews, markVerdict, shareLine, type DailyWin } from '@/game/ui/panels/run-text';

const PAGE = 'https://game.test/';
const WIN: DailyWin = { day: '2027-01-14', tier: 3, classId: ClassId.Rimebinder, time: 754.9, kills: 1312, falls: 1 };

describe('the mark of a friend', () => {
  it('comes out of a link as it went in, on every difficulty', () => {
    for (let tier = 0; tier < TIER_COUNT; tier++) {
      const link = new URL(PAGE + markHash({ day: '2027-01-14', tier, time: 754.9 }));
      // Nothing of it may reach the server: it all stands behind the #.
      expect([link.pathname, link.search]).toEqual(['/', '']);
      expect(readMark(link.hash)).toEqual({ day: '2027-01-14', tier, time: 754 });
    }
  });

  it.each([
    '', '#', '#mark=', '#mark=2027-01-14', '#mark=2027-01-14.0', '#mark=2027-01-14.0.', '#mark=2027-01-14.0.0', '#mark=2027-01-14.0.36000', '#mark=2027-01-14.0.999999',
    '#mark=2027-01-14.0.-5', '#mark=2027-01-14.0.1e3', '#mark=2027-01-14.0.60.1', `#mark=2027-01-14.${TIER_COUNT}.60`, '#mark=2027-13-01.0.60', '#mark=2027-00-10.0.60',
    '#mark=<b>.0.60', '#mark=2027-01-14.0.60<script>', '#x=1&mark=2027-01-14.0.60', '?mark=2027-01-14.0.60', '#MARK=2027-01-14.0.60',
  ])('is no mark: %s', (hash) => expect(readMark(hash)).toBeNull());

  it('tells what it is worth today', () => {
    const m = { day: '2027-01-14', tier: 3, time: 754 };
    expect(markNews(m, '2027-01-14')).toBe(`Your friend cleansed the descent of today in 12:34 on ${TIERS[3]!.name}. The crossroads lead there.`);
    expect(markNews(m, '2027-01-15')).toContain('14 January 2027. That descent closed at midnight');
    expect(markNews(m, '2027-01-13')).toContain('has not opened here yet');
  });

  it('is measured as the clock shows both times', () => {
    const m = { day: '2027-01-14', tier: 3, time: 754 };
    expect([700.2, 754.9, 800].map((t) => markVerdict(m, t))).toEqual(['beaten by 0:54', 'met to the second', 'missed by 0:46']);
  });
});

describe('the line for a friend', () => {
  it('tells the day, the time, the hero, the afflictions and how to beat it', () => {
    const line = shareLine(WIN, PAGE);
    for (const part of ['MOURNGATE', '14 January 2027', TIERS[3]!.name, '12:34', 'Rimebinder', 'slain', 'fallen once']) expect(line).toContain(part);
    for (const a of dungeonAffixesOf(afflictionsOf(dailySeed(WIN.day, 3), 3))) expect(line).toContain(a.name);
    expect(line).not.toMatch(/\n|undefined|NaN/);
    // The link stands at the end, with a blank before it and nothing behind it, so that a chat makes all of it a link.
    const url = line.split(' ').at(-1)!;
    expect(readMark(new URL(url).hash)).toEqual({ day: WIN.day, tier: 3, time: 754 });
  });

  it('ends without a link where the game has no address of its own', () => {
    expect(shareLine(WIN, null)).toBe(shareLine(WIN, PAGE).split(' Beat it: ')[0]);
  });

  it('counts his falls in words, and keeps silent where nobody has counted', () => {
    const falls = (n?: number): string => shareLine({ ...WIN, ...(n === undefined ? { falls: undefined } : { falls: n }) } as DailyWin, PAGE);
    expect([falls(0), falls(2), falls(5)].map((t) => /(never fallen|fallen [^.]*)\./.exec(t)?.[1])).toEqual(['never fallen', 'fallen twice', 'fallen 5 times']);
    expect(falls()).not.toContain('fallen');
  });
});
