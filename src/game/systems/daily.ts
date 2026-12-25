import { Rng } from '../core/rng';
import { DAILY } from '../sim/tuning';
import type { Profile } from './items';
import { rollDungeonAffixes, TIER_COUNT } from './tiers';

/**
 * The daily descent: one dungeon per day and tier, the same for everyone. Nothing here may ever change for a day that
 * has been played, so seed and afflictions come from the day and the tier alone.
 */

/** Best times of one day per tier; 0 = not cleared. */
export interface DailyBest {
  day: string;
  time: number[];
}

/** YYYY-MM-DD. */
export const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(v);

/** FNV-1a over day and tier, as a positive seed. */
export function dailySeed(day: string, tier: number): number {
  let h = 0x811c9dc5;
  const key = `${day}/${tier}`;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193);
  return h >>> 1;
}

/** Bits of World.tier.affixes. */
export const afflictionsOf = (seed: number, tier: number): number => rollDungeonAffixes(new Rng(seed), tier);

export const dailyBest = (p: Profile, day: string, tier: number): number => p.daily.find((d) => d.day === day)?.time[tier] ?? 0;

/** What the first clear of a day brings on a tier: material for the smith, never gear. */
export const dailyReward = (tier: number): { ash: number; sigils: number } => ({ ash: DAILY.ash[tier] ?? 0, sigils: DAILY.sigils[tier] ?? 0 });

/** Notes a clear and pays for the first one of the day. True when it was paid. */
export function clearDaily(p: Profile, day: string, tier: number, time: number): boolean {
  let entry = p.daily.find((d) => d.day === day);
  if (!entry) {
    entry = { day, time: new Array<number>(TIER_COUNT).fill(0) };
    p.daily.unshift(entry);
    p.daily.length = Math.min(p.daily.length, DAILY.remembered);
  }
  const best = entry.time[tier]!;
  entry.time[tier] = best > 0 ? Math.min(best, time) : time;
  if (best > 0) return false;
  const { ash, sigils } = dailyReward(tier);
  p.ash += ash;
  p.sigils += sigils;
  return true;
}
