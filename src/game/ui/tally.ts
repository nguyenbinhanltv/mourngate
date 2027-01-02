import './tally.css';
import type { GameApi } from '../api';
import { runDetail } from '../run-detail';
import { YARD } from '../sim/tuning';
import type { World } from '../sim/world';
import { beforeThen, counts, lately, nowThen, outgrew, sinceFirst, Tally, trialSeconds } from '../sim/yard';
import { formatNumber } from './combat-text';
import type { Look } from './look';

/** Sources of damage that have a line of their own; the smallest ones are left out. */
const SHARES = 7;
/** Seconds between two looks at the numbers: faster, nobody could read them. */
const PACE = 0.25;

const clock = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** What the button for the company of the puppet does next. */
export const companyWords = (seven: number): string => (seven ? 'Hang only one puppet' : 'Hang seven puppets');

/** "before 1,240, now 1,310, +5.6 %", or only the first part while the trial is too short to be compared. */
export function versus(before: number, now: number, ready: boolean): string {
  if (before <= 0) return '';
  const was = `before ${formatNumber(before)}`;
  if (!ready) return was;
  const change = Math.round((now / before - 1) * 1000) / 10;
  return `${was}, now ${formatNumber(now)}, ${change < 0 ? '−' : '+'}${Math.abs(change).toFixed(1)} %`;
}

/** What the player should know before he believes the number. `longer`: this trial has outgrown the last one, which took `before` seconds. */
export function advice(state: number, seconds: number, before: number, longer = false): string {
  if (state === Tally.Ready || state === Tally.Drawn) return 'The first blow starts the clock.';
  let said = '';
  // Its line names another number than "since the first blow" then, and no longer trial makes that one surer.
  if (longer) said = `Compared at ${clock(before)}, ${before < YARD.sure ? 'so luck decides.' : 'where the last one ended.'}`;
  else if (seconds < YARD.sure) said = `Until ${clock(YARD.sure)}, luck decides.`;
  // He stops to read, so this is where he has to learn it.
  if (state === Tally.Rests) return said ? `At rest. ${said}` : 'At rest: clock and skills wait.';
  return !longer && seconds < before && before > YARD.sure ? `Fight for ${clock(before)}, as the last time.` : said;
}

/** Writes only what has changed. */
class Line {
  private shown = '';
  constructor(readonly el: HTMLElement) {}
  set(text: string): void {
    if (text !== this.shown) this.el.textContent = this.shown = text;
  }
}

/** One source of damage: its name, its share, and a bar as long as its share of the largest one. */
class Share {
  readonly el = make('div', 'tally-share');
  private readonly name = new Line(make('span'));
  private readonly part = new Line(make('b'));
  private wide = -1;

  constructor() {
    this.el.append(this.name.el, this.part.el);
    this.el.hidden = true;
  }
  set(name: string, part: number, most: number): void {
    this.el.hidden = name === '';
    if (name === '') return;
    this.name.set(name);
    this.part.set(part < 0.01 ? '<1 %' : `${Math.round(part * 100)} %`);
    const wide = Math.round((part / most) * 100);
    if (wide !== this.wide) this.el.style.setProperty('--share', `${(this.wide = wide)}%`);
  }
}

/** The tally of the practice yard, in the place where other roads name the next goal. Everything is counted in sim/yard.ts. */
export class TallyPanel {
  private readonly el = make('section', 'hud-tally');
  private readonly late = new Line(make('b', 'tally-late'));
  private readonly all = new Line(make('b'));
  private readonly time = new Line(make('b'));
  private readonly best = new Line(make('b'));
  private readonly bestBy = new Line(make('dt'));
  private readonly shares = Array.from({ length: SHARES }, () => new Share());
  private readonly versus = new Line(make('p', 'tally-versus'));
  private readonly advice = new Line(make('p', 'tally-advice'));
  private readonly cap = new Line(make('kbd', 'hud-cap'));
  private readonly company = new Line(make('button'));
  private wait = 0;
  private world: World | null = null;

  constructor(parent: HTMLElement, api: GameApi, private readonly look: Look) {
    this.el.setAttribute('aria-label', 'Tally');
    const anew = make('button');
    anew.append(this.cap.el, 'Begin anew');
    for (const [b, run] of [[anew, () => api.beginTrial()], [this.company.el, () => api.beginTrial(!this.world?.yard.wanted)]] as const) {
      (b as HTMLButtonElement).type = 'button';
      b.addEventListener('click', () => {
        // Keys such as Space belong to the game, not to a button that kept the focus.
        b.blur();
        run();
      });
    }
    const head = make('div', 'tally-head');
    head.append(this.late.el, 'damage per second');
    const facts = make('dl');
    facts.append(fact('Since the first blow', this.all.el), fact('Time', this.time.el), fact(this.bestBy.el, this.best.el));
    const list = make('div', 'tally-shares');
    list.append(...this.shares.map((s) => s.el));
    const buttons = make('div', 'tally-buttons');
    buttons.append(anew, this.company.el);
    this.el.append(head, facts, list, this.versus.el, this.advice.el, buttons);
    this.el.hidden = true;
    parent.append(this.el);
  }

  update(w: World, dt: number): void {
    this.wait -= dt;
    if (w === this.world && this.wait > 0) return;
    this.world = w;
    this.wait = PACE;
    const y = w.yard;
    this.el.hidden = y.open === 0;
    if (!y.open) return;
    const { damage, dealt, bestHit } = runDetail(w);
    const before = counts(w) ? beforeThen(w) : y.before[y.group]!;
    this.late.set(formatNumber(lately(w)));
    this.all.set(formatNumber(sinceFirst(w)));
    this.time.set(clock(trialSeconds(w)));
    this.best.set(formatNumber(bestHit.amount));
    this.bestBy.set(bestHit.name ? `Best hit, ${bestHit.name}` : 'Best hit');
    this.shares.forEach((s, i) => s.set(damage[i]?.name ?? '', (damage[i]?.amount ?? 0) / dealt, damage[0] ? damage[0].amount / dealt : 1));
    this.versus.set(versus(before, nowThen(w), counts(w)));
    this.versus.el.classList.toggle('is-more', Math.min(trialSeconds(w), y.beforeT[y.group]!) >= YARD.sure && nowThen(w) > before);
    this.advice.set(advice(y.state, trialSeconds(w), y.beforeT[y.group]!, outgrew(w)));
    const key = this.look.cap('interact');
    this.cap.set(key);
    this.cap.el.hidden = key === '';
    this.cap.el.classList.toggle('on-pad', this.look.onPad);
    this.company.set(companyWords(y.wanted));
  }
}

function make(tag: string, className = ''): HTMLElement {
  const el = document.createElement(tag);
  el.className = className;
  return el;
}
function fact(name: string | HTMLElement, value: HTMLElement): HTMLElement {
  const [row, dd] = [make('div'), make('dd')];
  const dt = typeof name === 'string' ? make('dt') : name;
  if (typeof name === 'string') dt.textContent = name;
  dd.append(value);
  row.append(dt, dd);
  return row;
}
