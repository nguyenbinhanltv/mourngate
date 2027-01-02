import { COUNT_PATH, isTold, LOCAL, STEPS, type Step, type Told } from '@/contracts/server';
import { Ev } from './core/events';
import { ENEMY_ASSET, Tier } from './core/ids';
import type { World } from './sim/world';
import type { Profile } from './systems/items';
import { FULL } from './systems/strength';

/**
 * Counts how far visits get, without knowing whose they are. Every step of the list in contracts/server.ts goes out at
 * most once per visit, and the server keeps only sums. What is remembered to that end stays in this browser. Nothing here
 * can fail in a way that the game would notice. public/privacy.md tells the player the same.
 */

/** This tab remembers what it has told, so that a page that is loaded again is still the same visit. */
const TOLD = 'mourngate.told';
/** Milliseconds from the first new step until it goes out together with those that came after it. */
const GATHER = 15_000;

/** What of a browser says that somebody does not want to be counted. The second is the older way and no longer a standard. */
interface Wishes { readonly globalPrivacyControl?: boolean; readonly doNotTrack?: string | null }
export const asksNotToBeCounted = (browser: Wishes): boolean => browser.globalPrivacyControl === true || browser.doNotTrack === '1' || browser.doNotTrack === 'yes';

/** Only visits of players to a release count: no developer, no test, no browser that a program drives. */
export const isVisit = (build: string, host: string, tools: boolean, driven: boolean): boolean =>
  build !== LOCAL && !tools && !driven && !/^(|localhost|127(\.\d+){3}|\[::1\])$|\.localhost$/.test(host);

const MINUTES = [1, 5, 15, 45] as const;
/** The range that stands in the list for so many seconds of play. */
export const rangeOf = (seconds: number): string => STEPS.minutes[MINUTES.filter((m) => seconds >= m * 60).length]!;

/** What belongs to the browser, so that a test can bring its own. */
export interface Outside {
  browser: Wishes & Pick<Navigator, 'sendBeacon' | 'language'>;
  memory: Pick<Storage, 'getItem' | 'setItem'> | null;
}
/** A browser may forbid to look at its storage at all. */
const outside = (): Outside => {
  let memory: Storage | null = null;
  try {
    memory = sessionStorage;
  } catch { /* then a page that is loaded again counts as a new visit */ }
  return { browser: navigator, memory };
};

export class Count {
  private readonly told = Object.fromEntries(Object.keys(STEPS).map((step) => [step, new Set<string>()])) as Record<Step, Set<string>>;
  private waiting: Told[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private played = 0;
  /** The campaign in which he lacked a skill a frame ago. In another one somebody else stands, out of a saved game for example. */
  private lacks: World | null = null;

  /** `profile` is asked every time, because erasing the saved game puts another one in its place. */
  constructor(private readonly build: string, private readonly profile: () => Profile, private readonly out = outside()) {
    try {
      const old: unknown = JSON.parse(out.memory?.getItem(TOLD) ?? '[]');
      if (Array.isArray(old)) for (const [step, value] of old as Told[]) if (isTold(step, value)) this.told[step].add(value);
    } catch { /* not ours, or not to be read */ }
  }

  private get wanted(): boolean {
    return this.profile().settings.count && !asksNotToBeCounted(this.out.browser);
  }

  /** The page stands. */
  begin(): void {
    if (!this.wanted || this.told.opened.has('')) return;
    const p = this.profile();
    this.note('opened');
    this.note('language', this.out.browser.language.slice(0, 2).toLowerCase());
    // It reaches the disk with the next save of the game, at the latest when the page goes.
    if (p.visits === 1) this.note('second');
    p.visits = Math.min(2, p.visits + 1);
    this.send();
  }

  /** Runs in every frame, so what is known already must cost nothing. Steps and values that are not on the list are dropped. */
  note(step: Step, value = ''): void {
    if (this.told[step].has(value) || !this.wanted || !isTold(step, value)) return;
    this.told[step].add(value);
    this.waiting.push([step, value]);
    this.timer ??= setTimeout(() => this.send(), GATHER);
  }

  /** After every frame of play, of `dt` seconds. Reads the world and touches nothing. */
  frame(w: World, dt: number): void {
    this.played += dt;
    const { director: { mode, victory }, events } = w;
    // A puppet is no fight.
    if (w.run.damage > 0 && mode !== 'yard') this.note('fight');
    // The bell of the night fells everybody, and that tells nothing.
    if (w.hero.dead && mode !== 'night') this.note('fall');
    if (mode === 'campaign') this.note('zone', w.level.zones[w.zone]?.id);
    const lacks = mode === 'campaign' && w.hero.skills !== FULL;
    if (lacks) this.note('waking', w.hero.dead ? 'fell' : 'begun');
    else if (this.lacks === w && !this.told.waking.has('taken')) this.note('waking', 'finished');
    this.lacks = lacks ? w : null;
    if (mode === 'dungeon') this.note('undervault', victory ? 'finished' : 'begun');
    if (w.boss >= 0) this.note('met', ENEMY_ASSET[w.enemies.type[w.boss]!]);
    for (let i = 0; i < events.count; i++) {
      const e = events.items[i]!;
      if (e.type === Ev.EnemyDeath && e.w === Tier.Boss) this.note('beaten', ENEMY_ASSET[e.b]);
    }
  }

  /** The page goes, and perhaps comes back. */
  end(hands: 'mouse' | 'gamepad' | 'touch'): void {
    // One of each list, or a page that comes back from the memory of the browser would count twice.
    if (this.told.minutes.size === 0) this.note('minutes', rangeOf(this.played));
    if (this.told.hands.size === 0) this.note('hands', hands);
    this.send();
  }

  private send(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    const steps = this.waiting.splice(0);
    // He may have switched it off since.
    if (steps.length === 0 || !this.wanted) return;
    try {
      this.out.memory?.setItem(TOLD, JSON.stringify(Object.entries(this.told).flatMap(([step, values]) => [...values].map((value) => [step, value]))));
      // It outlives the page and waits for no answer. One that is lost is lost.
      this.out.browser.sendBeacon(COUNT_PATH, new Blob([JSON.stringify({ build: this.build, steps })], { type: 'application/json' }));
    } catch { /* counting is never worth an error */ }
  }
}
