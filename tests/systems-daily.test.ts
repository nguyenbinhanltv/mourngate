import { describe, expect, it } from 'vitest';
import { DAILY } from '@/game/sim/tuning';
import { afflictionsOf, clearDaily, dailyBest, dailyReward, dailySeed, isDay } from '@/game/systems/daily';
import { generateDungeon } from '@/game/systems/dungeon-gen';
import { createProfile } from '@/game/systems/profile';
import { parseSave } from '@/game/systems/save';
import { dungeonAffixesOf, TIER_COUNT, TIERS } from '@/game/systems/tiers';

/** Everything the hero can walk on or meet, as one number. */
function print(seed: number, tier: number): string {
  const level = generateDungeon(seed, tier);
  let h = 0x811c9dc5;
  const mix = (v: number): void => { h = Math.imul(h ^ (Math.round(v * 100) | 0), 0x01000193); };
  level.cells.forEach(mix);
  level.zone.forEach(mix);
  // The basin for the grave lights came later and moved nothing that was there (levels/basin.ts).
  for (const at of [...level.spawns, ...level.gates, ...level.stations.filter((s) => s.kind !== 'basin')]) [at.x, at.z].forEach(mix);
  return `${level.w}x${level.h} ${(h >>> 0).toString(16)}`;
}

describe('the daily descent', () => {
  // These rows are history: a change here takes a day away from everyone who has played it. It happened twice, both
  // times before the first of these days: when Wystan's yard became the end of every undervault, and when the second set of
  // rooms came. Halls, doors and packs of a seed stayed even then (tests/levels.test.ts), only what stands along the walls changed.
  it.each([
    ['2027-01-14', 0, 1746565248, ['ironRanks'], '192x176 f6192a35'],
    ['2027-01-14', 3, 1721398820, ['coldFloors', 'volatileDead', 'longShadow'], '288x136 a0197e61'],
    ['2027-01-14', 5, 1771731677, ['coldFloors', 'huntingStorm', 'bloodPrice', 'swollenRanks'], '216x240 a941f1ef'],
    ['2027-02-28', 0, 2134788306, ['swiftDead'], '188x232 75b7ef93'],
    ['2027-02-28', 3, 2109621878, ['huntingStorm', 'bloodPrice', 'longShadow'], '256x176 69bf3d37'],
    ['2027-02-28', 5, 2092844259, ['coldFloors', 'huntingStorm', 'thinVeil', 'whettedBlades'], '280x184 b911ea6f'],
  ])('is the same for everyone and for ever: %s on tier %i', (day, tier, seed, afflictions, layout) => {
    expect(dailySeed(day, tier)).toBe(seed);
    expect(dungeonAffixesOf(afflictionsOf(seed, tier)).map((a) => a.id)).toEqual(afflictions);
    expect(print(seed, tier)).toBe(layout);
  });

  it('brings another place every day and on every tier', () => {
    const seeds = new Set<number>();
    const first = new Set<number>();
    for (let d = 1; d <= 28; d++) {
      for (let month = 1; month <= 12; month++) {
        const day = `2027-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        for (let tier = 0; tier < TIER_COUNT; tier++) seeds.add(dailySeed(day, tier));
        first.add(afflictionsOf(dailySeed(day, 0), 0));
      }
    }
    expect(seeds.size).toBe(28 * 12 * TIER_COUNT);
    expect(Math.min(...seeds)).toBeGreaterThan(0);
    // Every affliction gets its turn.
    expect(first.size).toBe(12);
  });

  it('has as many afflictions as its tier asks for', () => {
    TIERS.forEach((t, tier) => expect(dungeonAffixesOf(afflictionsOf(dailySeed('2027-06-01', tier), tier))).toHaveLength(t.affixes));
  });

  it('pays the first clear of a day on each tier, once, and keeps the best time', () => {
    const p = createProfile();
    expect(clearDaily(p, '2027-01-14', 1, 300)).toBe(true);
    expect([p.ash, p.sigils]).toEqual([dailyReward(1).ash, dailyReward(1).sigils]);
    expect(clearDaily(p, '2027-01-14', 1, 340)).toBe(false);
    expect(dailyBest(p, '2027-01-14', 1)).toBe(300);
    expect(clearDaily(p, '2027-01-14', 1, 250)).toBe(false);
    expect(dailyBest(p, '2027-01-14', 1)).toBe(250);
    expect([p.ash, p.sigils]).toEqual([dailyReward(1).ash, dailyReward(1).sigils]);
    expect(dailyBest(p, '2027-01-14', 0)).toBe(0);
    expect(clearDaily(p, '2027-01-14', 0, 200)).toBe(true);
    expect(clearDaily(p, '2027-01-15', 1, 200)).toBe(true);
  });

  it('does not pay again when the clock goes back and forth', () => {
    const p = createProfile();
    clearDaily(p, '2027-01-14', 1, 300);
    clearDaily(p, '2027-01-15', 1, 300);
    expect(clearDaily(p, '2027-01-14', 1, 300)).toBe(false);
    for (let d = 1; d <= 20; d++) clearDaily(p, `2027-03-${String(d).padStart(2, '0')}`, 0, 100);
    expect(p.daily).toHaveLength(DAILY.remembered);
    expect(p.daily[0]!.day).toBe('2027-03-20');
  });

  it('pays more on every tier, and never gear', () => {
    for (let tier = 0; tier < TIER_COUNT; tier++) {
      const { ash, sigils } = dailyReward(tier);
      expect(ash).toBeGreaterThan(tier ? dailyReward(tier - 1).ash : 0);
      expect(sigils).toBeGreaterThanOrEqual(tier ? dailyReward(tier - 1).sigils : 1);
    }
    const p = createProfile();
    clearDaily(p, '2027-01-14', 5, 300);
    expect(p.inventory.some(Boolean)).toBe(false);
  });

  it('knows a day when it sees one', () => {
    for (const day of ['2027-01-14', '1999-12-31']) expect(isDay(day)).toBe(true);
    for (const day of ['', '2027-1-14', '2027-13-01', '2027-00-10', '2027-01-32', '2027-01-14T10:00', 20270114, null, {}]) expect(isDay(day)).toBe(false);
  });

  it('survives the save, and a broken save costs no more than the broken part', () => {
    const p = createProfile();
    clearDaily(p, '2027-01-14', 2, 300.5);
    expect(parseSave(JSON.stringify(p))!.daily).toEqual(p.daily);
    const hostile = [
      { day: 'yesterday', time: [1] }, { day: '2027-01-14', time: [NaN, -5, 1e99, 'fast', 42] }, null, 7, { day: '2027-01-14', time: [9, 9, 9, 9, 9, 9] }, { day: '2027-01-13' }, { day: '2027-01-12', time: {} },
      ...Array.from({ length: 30 }, (_, k) => ({ day: `2026-05-${String(k + 1).padStart(2, '0')}`, time: [] })),
    ];
    const { daily } = parseSave(JSON.stringify({ ...p, daily: hostile }))!;
    expect(daily).toHaveLength(DAILY.remembered);
    expect(daily.map((d) => d.day).slice(0, 3)).toEqual(['2027-01-14', '2027-01-13', '2027-01-12']);
    for (const d of daily) {
      expect(d.time).toHaveLength(TIER_COUNT);
      for (const t of d.time) expect(Number.isFinite(t) && t >= 0).toBe(true);
    }
    expect(daily[0]!.time[4]).toBe(42);
    expect(parseSave(JSON.stringify({ ...p, daily: 'none' }))!.daily).toEqual([]);
  });
});
