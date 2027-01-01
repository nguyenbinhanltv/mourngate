import { isDay } from './daily';
import { TIER_COUNT } from './tiers';

/**
 * A time on a daily descent that somebody else has set, as it travels in a link: `#mark=2027-01-01.0.252`. It stands behind the
 * `#`, which a browser never sends to the server, and it holds nothing about who sent it. Anybody can write one by hand, so
 * it only ever shows a time to beat and changes nothing in the save.
 */
export interface Mark {
  /** YYYY-MM-DD, as the day of a descent is named. */
  day: string;
  tier: number;
  /** Whole seconds, as the clock shows them. */
  time: number;
}

const HOUR = 3600;

export const markHash = (m: Mark): string => `#mark=${m.day}.${m.tier}.${Math.floor(m.time)}`;

/** The mark in the part of an address behind the `#`, null when there is none or it cannot be one. */
export function readMark(hash: string): Mark | null {
  const [, day, tier, time] = /^#mark=(\d{4}-\d{2}-\d{2})\.(\d)\.(\d{1,5})$/.exec(hash) ?? [];
  if (!isDay(day) || Number.isNaN(Date.parse(day))) return null;
  const m = { day, tier: Number(tier), time: Number(time) };
  return m.tier < TIER_COUNT && m.time > 0 && m.time < 10 * HOUR ? m : null;
}
