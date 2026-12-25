import type { RunKind, RunRecord, RunSummary } from '../../api';
import { localDay } from '../../run-rules';
import { clock, pct } from './ui';

export const ROAD_NAMES: Readonly<Record<RunKind, string>> = { campaign: 'The Drowned Road', dungeon: 'Ossuary Descent', bossrush: 'Trial of Bells', waves: 'The Long Vigil' };
export const DAILY_NAME = "The Day's Descent";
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
