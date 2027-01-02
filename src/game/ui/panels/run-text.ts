import type { RunKind, RunRecord, RunSummary } from '../../api';
import { localDay } from '../../run-rules';
import { afflictionsOf, dailySeed } from '../../systems/daily';
import { markHash, type Mark } from '../../systems/mark';
import { dungeonAffixesOf, TIERS } from '../../systems/tiers';
import { CLASSES, clock, int, pct } from './ui';

export const ROAD_NAMES: Readonly<Record<RunKind, string>> = { campaign: 'The Drowned Road', dungeon: 'Ossuary Descent', bossrush: 'Trial of Bells', waves: 'The Long Vigil' };
export const DAILY_NAME = "The Day's Descent";
export const YARD_NAME = 'The Practice Yard';
export const nameOfRun = (r: { kind: RunKind; daily: string | boolean | null }): string => (r.daily ? DAILY_NAME : ROAD_NAMES[r.kind]);

/** Headline of the end screen: what changed against the best run before. A wave counts upwards, a time only when it was won. */
export function verdict(run: Pick<RunSummary, 'kind' | 'victory' | 'time' | 'wave' | 'before' | 'record'>): string {
  const { before } = run;
  if (run.kind === 'waves') {
    const more = run.wave - before.wave;
    if (before.wave <= 0) return run.wave > 0 ? `Wave ${run.wave} is the mark to beat now` : 'The first wave was the last';
    if (run.record) return `New best, ${more} ${more === 1 ? 'wave' : 'waves'} further`;
    return more < 0 ? `${-more} ${more === -1 ? 'wave' : 'waves'} short of your best, wave ${before.wave}` : `As far as your best, wave ${before.wave}`;
  }
  if (!run.victory) return before.time > 0 ? `Your best here still stands at ${clock(before.time)}` : 'No win on this difficulty yet';
  if (before.time <= 0) return `${clock(run.time)} is the time to beat now`;
  // Both ends as the clock shows them: "0:01 behind 1:02" next to a time of 1:02 would read as a mistake.
  const gap = Math.abs(Math.floor(run.time) - Math.floor(before.time));
  if (run.record) return gap > 0 ? `New best, ${clock(gap)} faster` : 'New best, by less than a second';
  return gap > 0 ? `${clock(gap)} behind your best of ${clock(before.time)}` : `As fast as your best of ${clock(before.time)}`;
}

/** Part of all damage. What did something never reads as nothing. */
export const share = (v: number): string => (v < 0.005 ? '< 1%' : pct(v, 0));

/** How a line of the history ends. */
export const outcome = (r: Pick<RunRecord, 'kind' | 'victory' | 'wave'>): string => (r.kind === 'waves' ? `Wave ${r.wave}` : r.victory ? 'Won' : 'Fell');

const SHORT = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
/** `day` as the records keep it: YYYY-MM-DD in local time. */
export function dayName(day: string, now: Date): string {
  if (day === localDay(now)) return 'Today';
  if (day === localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))) return 'Yesterday';
  return SHORT.format(new Date(`${day}T12:00`));
}

const LONG = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
const longDay = (day: string): string => LONG.format(new Date(`${day}T12:00`));
const fallen = (n: number): string => (n <= 0 ? 'never fallen' : n === 1 ? 'fallen once' : n === 2 ? 'fallen twice' : `fallen ${int(n)} times`);

/** A won daily descent. `falls` is missing where only the history is left of it. */
export interface DailyWin { day: string; tier: number; classId: number; time: number; kills: number; falls?: number }

/** One line that tells a friend of a daily descent. `page` = address of the game, null where it has none; the link behind it carries the time to beat. */
export function shareLine(run: DailyWin, page: string | null): string {
  const { day, tier, time } = run;
  const woes = dungeonAffixesOf(afflictionsOf(dailySeed(day, tier), tier)).map((a) => a.name).join(', ');
  const deeds = [`cleansed in ${clock(time)} as ${CLASSES[run.classId]?.name}`, `${int(run.kills)} slain`, ...(run.falls === undefined ? [] : [fallen(run.falls)])].join(', ');
  return `MOURNGATE, ${DAILY_NAME}, ${longDay(day)}, ${TIERS[tier]?.name}: ${deeds}.${woes && ` Afflictions: ${woes}.`}${page === null ? '' : ` Beat it: ${page}${markHash({ day, tier, time })}`}`;
}

/** What the mark of a friend means today. Its day may be over, or not have begun where this player lives. */
export function markNews(m: Mark, today: string): string {
  if (m.day < today) return `The mark of your friend was set on ${longDay(m.day)}. That descent closed at midnight.`;
  if (m.day > today) return `The mark of your friend is for ${longDay(m.day)}. That descent has not opened here yet.`;
  return `Your friend cleansed the descent of today in ${clock(m.time)} on ${TIERS[m.tier]?.name}. The crossroads lead there.`;
}

/** How a time stands against the mark of a friend, both as the clock shows them. */
export function markVerdict(m: Mark, time: number): string {
  const gap = Math.floor(time) - m.time;
  return gap < 0 ? `beaten by ${clock(-gap)}` : gap > 0 ? `missed by ${clock(gap)}` : 'met to the second';
}
