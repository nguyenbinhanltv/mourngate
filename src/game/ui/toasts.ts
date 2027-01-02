import { Ev } from '../core/events';
import { ContractKind, ContractState } from '../core/ids';
import { candlesStand } from '../sim/candles';
import { ChestState } from '../sim/director';
import { ENEMIES } from '../sim/tuning';
import type { World } from '../sim/world';
import { BELL_CUT, BELL_PAID, BELL_WORDS, bellLine } from './bell-words';
import { BOSS_WORDS, type BossWords } from './boss-words';
import { CANDLE_KEPT, CANDLE_WORDS, CANDLES_LIT } from './candle-words';
import { ledHome, WISP_OUT, WISP_RISES, wispsSet } from './wisp-words';
import { formatNumber } from './combat-text';
import { beatLine, CONTRACT_PAID, CONTRACT_WORDS, HAULER_WAITS, lostLine, PURSE_FOUND, RINGERS_ASK, ROPE_SINKS } from './contract-words';
import { css, HUD_LIGHT, iconCanvas, makeCanvas, paintGlyph, Relief } from './icons';

/** Values of `a` in Ev.Toast. `b`, `v` and `w` as noted. */
export const Toast = {
  /** Left toast. v = XP, w = gold of the reward lines (0 hides them). */
  ZoneCleared: 0,
  GateOpened: 1,
  EliteSlain: 2,
  ChestOpened: 3,
  ShrineBlessed: 4,
  /** Large banner. b = wave number, v = XP, w = gold. */
  WaveCleared: 5,
  /** The same, b = his EnemyType; the words are in boss-words.ts. */
  BossSlain: 6,
  /** Short line at the top. */
  Ambush: 7,
  GateSealed: 8,
  BagFull: 9,
  /** Large banner at the start of wave b. */
  WaveStart: 10,
  /** Short line when a run begins where the body of an earlier one lies. b = wave on which he fell. */
  FallenWaits: 11,
} as const;
export type ToastId = (typeof Toast)[keyof typeof Toast];

interface ToastText {
  form: 'side' | 'big' | 'line';
  icon: string;
  kicker: string;
  title: string;
  /** The event brings the number of the round: it goes behind the title. */
  counted?: true;
  /** Seconds after which it is no longer news and does not come at all. */
  stale?: number;
}
const TEXT: Readonly<Record<Exclude<ToastId, typeof Toast.BossSlain>, ToastText>> = {
  [Toast.ZoneCleared]: { form: 'side', icon: 'boss', kicker: 'The dead lie still', title: 'Ground reclaimed' },
  [Toast.GateOpened]: { form: 'side', icon: 'gate', kicker: 'A seal gives way', title: 'The gate stands open' },
  [Toast.EliteSlain]: { form: 'side', icon: 'elite', kicker: 'Oath broken', title: 'Champion laid to rest' },
  [Toast.ChestOpened]: { form: 'side', icon: 'chest', kicker: 'Grave goods', title: 'The seal is broken' },
  [Toast.ShrineBlessed]: { form: 'side', icon: 'shrine', kicker: 'A flame answers', title: 'Blessing received' },
  [Toast.WaveCleared]: { form: 'big', icon: 'requiem', kicker: 'The toll is paid', title: 'Vigil held', counted: true },
  [Toast.Ambush]: { form: 'line', icon: '', kicker: '', title: 'The ground stirs. Something heard you.' },
  [Toast.GateSealed]: { form: 'line', icon: '', kicker: '', title: 'The gate falls shut behind you.' },
  [Toast.BagFull]: { form: 'line', icon: '', kicker: '', title: 'Your satchel can hold no more.' },
  [Toast.WaveStart]: { form: 'big', icon: 'requiem', kicker: 'The bell calls', title: 'Vigil', counted: true, stale: 2 },
  [Toast.FallenWaits]: { form: 'line', icon: '', kicker: '', title: 'Your own dead lies in this ring.' },
};
/** Seconds on screen. ref: hud.md toast-timing, zone-reveal, top-banner, big-banner, levelup-text, subtitle. */
const LIFE = { side: 5.75, big: 5.6, line: 2.8, zone: 3.75, level: 3.5, boss: 3.6, speech: 4.6 } as const;
/** Lower edges of what stands at the top, units (hud.css). */
const REACH = { big: 25.5, level: 21, line: 18 } as const;
type Kind = keyof typeof LIFE;
/** Fade of a card that something else replaces (hud.css). */
const CUT = 0.2;
/** A message that had to go sooner than this was not read and comes back. */
const UNREAD = 1.2;

/** One reusable card. Its build-up is plain CSS animation, restarted by putting the element back into the document. */
class Card {
  readonly el = document.createElement('div');
  private left = 0;
  private readonly parts: Record<string, HTMLElement> = {};

  constructor(private readonly parent: HTMLElement, readonly kind: Kind, names: readonly string[]) {
    this.el.className = `hud-card hud-card-${kind}`;
    this.el.setAttribute('role', 'status');
    for (const n of names) {
      const p = document.createElement(n === 'title' ? 'strong' : 'span');
      p.className = `hud-card-${n}`;
      this.parts[n] = p;
      this.el.append(p);
    }
  }
  text(name: string, value: string): this {
    const p = this.parts[name]!;
    if (p.textContent !== value) p.textContent = value;
    p.hidden = value === '';
    return this;
  }
  art(name: string, canvas: HTMLCanvasElement): this {
    this.parts[name]!.replaceChildren(canvas);
    return this;
  }
  show(): void {
    this.left = LIFE[this.kind];
    this.el.classList.remove('is-cut');
    this.parent.append(this.el);
  }
  /** Ends early, but not from one frame to the next, unless nobody has seen it yet. */
  cut(): void {
    if (this.age === 0) this.hide();
    if (this.left <= CUT) return;
    this.left = CUT;
    this.el.classList.add('is-cut');
  }
  hide(): void {
    this.left = 0;
    this.el.remove();
  }
  get busy(): boolean {
    return this.left > 0;
  }
  /** Seconds since show(). */
  get age(): number {
    return LIFE[this.kind] - this.left;
  }
  update(dt: number): void {
    if (this.left <= 0) return;
    this.left -= dt;
    if (this.left <= 0) this.el.remove();
  }
}

/** `note`: a line in the place of the reward, for one that is paid somewhere else. */
interface SideJob { icon: string; kicker: string; title: string; xp: number; gold: number; note?: string }

/** What the hero gets from his own body: ash where the run had ended, strength where he rose again. */
const ownDead = (ash: number): SideJob => ({
  icon: 'shrine', kicker: 'Your own dead', xp: 0, gold: 0, ...(ash > 0 ? { title: 'You take your ash back', note: `${ash} ash` } : { title: 'The ash lends you strength' }),
});
/** A message for the spot at the top; `key` keeps the same one from standing in line twice. `where`: it names a zone. */
interface TopJob { card: Card; key: string; where: boolean; stale: number; fill: () => void }
const QUEUE = 4;
/** Seconds the contract waits for the title card. After that he is in his first fight and the tracker has to do. */
const ASK_WAIT = 12;
/** Seconds for which it is news that a nail fell or that the rope has pulled: the next one may already be under way. */
const BEAT_WAIT = 3;

/** Every short message: completion toast, banners, zone name, level up, boss intro. */
export class Toasts {
  private readonly side: Card;
  private readonly big: Card;
  private readonly line: Card;
  private readonly zone: Card;
  private readonly level: Card;
  private readonly boss: Card;
  private readonly speech: Card;
  private readonly cards: Card[];
  private readonly queue: SideJob[] = [];
  /** The card at the side now, or the last one. */
  private aside: SideJob | null = null;
  private readonly topQueue: TopJob[] = [];
  /** The message at the top now, or the last one. */
  private top: TopJob | null = null;
  private sawTitle = false;
  /** His first words, once his card has gone. */
  private opening: { speaker: string; words: string } | null = null;
  private sawBound = false;

  constructor(parent: HTMLElement) {
    this.side = new Card(parent, 'side', ['panel', 'ribbon', 'band', 'rail', 'medal', 'kicker', 'title', 'xp', 'gold']);
    this.big = new Card(parent, 'big', ['sigil', 'plate', 'kicker', 'title', 'rail', 'medal', 'xp']);
    this.line = new Card(parent, 'line', ['rail', 'title']);
    this.zone = new Card(parent, 'zone', ['title']);
    this.level = new Card(parent, 'level', ['sigil', 'title', 'sub']);
    this.boss = new Card(parent, 'boss', ['sigil', 'rail', 'medal', 'kicker', 'title', 'sub']);
    this.speech = new Card(parent, 'speech', ['kicker', 'title']);
    this.cards = [this.side, this.big, this.line, this.zone, this.level, this.boss, this.speech];
  }

  /** Paints the iron for `u` device pixels per unit. */
  resize(u: number): void {
    this.side.art('rail', paintToastRail(u));
    this.big.art('rail', paintLongRail(u, 74.6, 2.6)).art('sigil', paintSigil(u, 34, [150, 18, 20]));
    this.line.art('rail', paintLongRail(u, 49.4, 1.5));
    this.boss.art('rail', paintLongRail(u, 47.6, 2.2)).art('sigil', paintSigil(u, 21, [150, 18, 20]));
    this.level.art('sigil', paintSigil(u, 15, [70, 158, 162]));
    this.unit = u;
    discs.clear();
    for (const size of [7.8, 5.4, 3.9]) ironDisc(u, size);
  }
  private unit = 7.2;

  toast(id: ToastId, b = 0, xp = 0, gold = 0): void {
    if (id === Toast.BossSlain) {
      const { mark, fallen } = BOSS_WORDS[b]!;
      this.banner(fallen.kicker, fallen.title, mark, rewardLine(xp, gold));
      return;
    }
    const t = TEXT[id];
    if (!t) return;
    if (t.form === 'line') this.message(t.title);
    else if (t.form === 'big') this.banner(t.kicker, t.counted && b > 0 ? `${t.title} ${roman(b)}` : t.title, t.icon, rewardLine(xp, gold), false, t.stale);
    else this.sideCard({ ...t, xp, gold });
  }

  /** Banner, level up and event line share one spot, one after the other, and none of them talks over the boss card. */
  private atTop(card: Card, key: string, fill: () => void, where = false, stale = Infinity): void {
    const job: TopJob = { card, key, where, stale, fill };
    if (!this.topBusy && !this.boss.busy) this.showTop(job);
    else if ((!this.topBusy || key !== this.top!.key) && this.topQueue.length < QUEUE && !this.topQueue.some((j) => j.key === key)) this.topQueue.push(job);
  }
  private showTop(job: TopJob): void {
    this.top = job;
    job.fill();
    job.card.show();
  }
  private get topBusy(): boolean {
    return this.big.busy || this.level.busy || this.line.busy;
  }

  message(text: string, stale = Infinity): void {
    this.atTop(this.line, text, () => this.line.text('title', text), false, stale);
  }
  banner(kicker: string, title: string, icon: string, sub = '', where = false, stale = Infinity): void {
    this.atTop(this.big, kicker + title, () => this.fillBanner(kicker, title, icon, sub, false), where, stale);
  }
  /** `rule`: a whole sentence that has to be read at once, in the light of its bell. */
  private fillBanner(kicker: string, title: string, icon: string, sub: string, rule: boolean): void {
    this.big.text('kicker', kicker).text('title', title).text('xp', sub).art('medal', paintMedallion(this.unit, 5.4, icon, !rule));
    this.big.el.classList.toggle('is-rule', rule);
  }
  /** Somebody speaks: a line above the buffs. */
  say(speaker: string, words: string): void {
    this.opening = null;
    this.boss.hide();
    this.speech.text('kicker', speaker).text('title', words).show();
  }
  zoneName(name: string): void {
    this.zone.text('title', name).show();
  }
  levelUp(level: number, sub: string): void {
    this.atTop(this.level, `level ${level}`, () => this.level.text('title', `Level ${level}`).text('sub', sub));
  }
  /** The message at the top ends now; one that nobody could read yet comes back. */
  private interrupt(): void {
    if (this.top!.card.age < UNREAD) this.topQueue.unshift(this.top!);
    this.top!.card.cut();
  }
  /** The boss has the screen for himself: names of places go, and what nobody could read yet waits until he is done. */
  bossIntro(name: string, kicker: string, mark = 'boss'): void {
    this.leaveZone();
    if (this.topBusy && !this.top!.where) this.interrupt();
    const cut = name.indexOf(',');
    this.boss
      .text('kicker', kicker)
      .text('title', cut < 0 ? name : name.slice(0, cut))
      .text('sub', cut < 0 ? '' : name.slice(cut + 1).trim())
      .art('medal', paintMedallion(this.unit, 3.9, mark, true))
      .show();
  }

  onEvents(w: World, level: number): void {
    const q = w.events;
    for (let i = 0; i < q.count; i++) {
      const e = q.items[i]!;
      if (e.type === Ev.Toast && e.a === Toast.ChestOpened && paysNow(w)) this.sideCard({ ...PURSE_FOUND, xp: 0, gold: 0 });
      else if (e.type === Ev.Toast && e.a === Toast.ChestOpened && w.wisps.home > 0) this.sideCard({ ...TEXT[Toast.ChestOpened], xp: 0, gold: 0, note: ledHome(w.wisps.home) });
      else if (e.type === Ev.Toast && e.a === Toast.WaveCleared && candlesStand(w)) this.heldBeside(e.b, e.v, e.w);
      else if (e.type === Ev.Toast) this.toast(e.a as ToastId, e.b, e.v, e.w);
      else if (e.type === Ev.LevelUp) this.levelUp(e.a > 0 ? e.a : level, 'A skill point awaits');
      else if (e.type === Ev.BossPhase) this.phase(w, e.a, e.v > 0 ? RAGE : e.b);
      else if (e.type === Ev.BossBound) {
        // The surprise is the first time; from then on it is the plan of the hero.
        if (!this.sawBound) this.speak(w, e.a, wordsOf(w, e.a).bound);
        this.sawBound = true;
      } else if (e.type === Ev.EnemyDeath && BOSS_WORDS[e.b]) this.speak(w, e.a, wordsOf(w, e.a).death);
      else if (e.type === Ev.HeroDeath && w.boss >= 0) this.speak(w, w.boss, wordsOf(w, w.boss).triumph);
      else if (e.type === Ev.ZoneEnter) this.enterZone(w, e.a);
      else if (e.type === Ev.BellRung) this.bell(e.b, w.hero.classId);
      else if (e.type === Ev.BellPaid) this.bellPaid(e.b);
      else if (e.type === Ev.BellOver && BELL_CUT[e.v]) this.message(BELL_CUT[e.v]!);
      else if (e.type === Ev.Fallen) this.sideCard(ownDead(e.v));
      else if (e.type === Ev.CandlesLit) this.say(CANDLES_LIT.kicker, CANDLES_LIT.title);
      else if (e.type === Ev.CandleKept) this.sideCard({ icon: 'candle', kicker: CANDLE_KEPT, title: CANDLE_WORDS[e.a]!.name, xp: 0, gold: 0 });
      else if (e.type === Ev.WispRises) {
        if (e.a === 1 && w.wisps.lost === 0) this.sideCard({ ...WISP_RISES, icon: 'basin', xp: 0, gold: 0 });
      } else if (e.type === Ev.WispOut && !w.hero.dead) this.message(WISP_OUT);
      else if (e.type === Ev.WispsSet) {
        const { kicker, title } = wispsSet(w);
        this.say(kicker, title);
      }
      else if (e.type === Ev.Contract) this.contract(e.a, e.b, e.v);
      else if (e.type === Ev.ContractBeat) this.beat(beatLine(e.a, e.v, w.level.contract?.kind));
    }
  }

  /** What the ringers want in this level, once its name has been read. */
  private ask(kind: number): void {
    const { ask, hint } = CONTRACT_WORDS[kind]!;
    this.atTop(this.big, ask, () => this.fillBanner(RINGERS_ASK, ask, 'contract', hint, true), false, ASK_WAIT);
  }
  private beat(line: string): void {
    if (line) this.message(line, BEAT_WAIT);
  }
  private contract(kind: number, state: number, v: number): void {
    if (state === ContractState.Lost && lostLine(v)) this.message(lostLine(v));
    else if (state === ContractState.Open && kind === ContractKind.Rope) this.message(ROPE_SINKS);
    else if (state === ContractState.Open && kind === ContractKind.Grave) this.message(HAULER_WAITS);
    else if (state === ContractState.Kept) this.sideFirst({ icon: 'contract', kicker: CONTRACT_PAID.kicker, title: CONTRACT_WORDS[kind]!.paid, xp: 0, gold: 0, note: CONTRACT_PAID.where });
  }
  /** For what he has worked for: the last kill often opens a gate too, and that card would hold the place for six seconds. */
  private sideFirst(job: SideJob): void {
    if (this.side.busy) {
      if (this.side.age < UNREAD) this.queue.unshift(this.aside!);
      this.side.cut();
    }
    this.queue.unshift(job);
  }
  private sideCard(job: SideJob): void {
    if (this.queue.length < QUEUE) this.queue.push(job);
  }

  /** The rule holds a second after the stroke, so its line waits for no other message. */
  private bell(rule: number, classId: number): void {
    const { name, icon } = BELL_WORDS[rule]!;
    const job: TopJob = { card: this.big, key: name, where: false, stale: 2, fill: () => this.fillBanner(name, bellLine(rule, classId), icon, '', true) };
    if (!this.topBusy && !this.boss.busy) return this.showTop(job);
    if (this.topBusy) this.interrupt();
    this.topQueue.unshift(job);
  }
  /** The wave is over and candles stand: their cards need the place of the wide banner. */
  private heldBeside(wave: number, xp: number, gold: number): void {
    const { icon, kicker, title } = TEXT[Toast.WaveCleared];
    this.sideCard({ icon, kicker, title: `${title} ${roman(wave)}`, xp, gold });
  }
  private bellPaid(rule: number): void {
    this.sideCard({ ...BELL_PAID, icon: BELL_WORDS[rule]!.icon, xp: 0, gold: 0 });
  }

  private phase(w: World, boss: number, index: number): void {
    const p = wordsOf(w, boss).phases[index];
    if (!p) return;
    this.message(p.seen);
    this.speak(w, boss, p.said);
  }
  private speak(w: World, boss: number, words: string | undefined): void {
    if (words) this.say(shortName(w, boss), words);
  }

  /** The first zone of a level gets the title card, later ones only their quiet name, and that not beside the boss. */
  private enterZone(w: World, zone: number): void {
    const z = w.level.zones[zone];
    if (!z) return;
    this.leaveZone();
    if (this.sawTitle) {
      if (!this.boss.busy) this.zoneName(z.name);
    } else {
      this.banner(z.name, w.level.name, 'gate', '', true);
      if (w.level.contract) this.ask(w.level.contract.kind);
    }
    this.sawTitle = true;
  }

  /** The hero is somewhere else now: no card may still name the old place, nor do so later. */
  private leaveZone(): void {
    this.zone.cut();
    if (this.topBusy && this.top!.where) this.top!.card.cut();
    for (let i = this.topQueue.length - 1; i >= 0; i--) if (this.topQueue[i]!.where) this.topQueue.splice(i, 1);
  }

  /** The wide banner covers the place of the enemy bar. */
  get bannerUp(): boolean {
    return this.big.busy;
  }

  private readonly room = { top: 0, side: false, speech: false };
  /** What the messages cover now: how far down the one at the top reaches, in units, whether the card at the side is up and whether somebody speaks. What hangs in the world keeps off all three. */
  get taken(): Readonly<{ top: number; side: boolean; speech: boolean }> {
    this.room.top = this.big.busy ? REACH.big : this.level.busy ? REACH.level : this.line.busy ? REACH.line : 0;
    this.room.side = this.side.busy;
    this.room.speech = this.speech.busy;
    return this.room;
  }

  /** Forget everything of the last level. */
  reset(): void {
    this.sawTitle = this.sawBound = false;
    this.opening = null;
    this.queue.length = this.topQueue.length = 0;
    for (const c of this.cards) c.hide();
  }

  bossAppears(w: World): void {
    const { kicker, intro, mark } = wordsOf(w, w.boss);
    this.bossIntro(nameOf(w, w.boss), kicker, mark);
    this.opening = intro ? { speaker: shortName(w, w.boss), words: intro } : null;
  }

  update(dt: number): void {
    for (const c of this.cards) c.update(dt);
    // The call to a round that is under way would only cover the fight.
    for (let i = this.topQueue.length - 1; i >= 0; i--) if ((this.topQueue[i]!.stale -= dt) <= 0) this.topQueue.splice(i, 1);
    if (this.boss.busy) return;
    if (this.opening) this.say(this.opening.speaker, this.opening.words);
    if (this.topQueue.length > 0 && !this.topBusy) this.showTop(this.topQueue.shift()!);
    if (this.queue.length > 0 && !this.side.busy) {
      const j = (this.aside = this.queue.shift()!);
      this.side
        .text('kicker', j.kicker).text('title', j.title)
        .text('xp', j.note ?? (j.xp > 0 ? `${formatNumber(j.xp)} XP` : '')).text('gold', j.gold > 0 ? `${formatNumber(j.gold)} gold` : '')
        .art('medal', paintMedallion(this.unit, 7.8, j.icon, false));
      this.side.el.classList.toggle('is-short', !j.note && j.xp <= 0 && j.gold <= 0);
      this.side.show();
    }
  }
}

/** The chest of the great enemy is throwing out what the ringers owe; one in a side hall sends the same message. */
const paysNow = ({ contract, director: { chest } }: World): boolean => contract.state === ContractState.Kept && chest.state === ChestState.Open && chest.left > 0;
/** Row of BossWords.phases for his rage. */
const RAGE = 3;
const wordsOf = (w: World, i: number): BossWords => BOSS_WORDS[w.enemies.type[i]!]!;
const nameOf = (w: World, i: number): string => ENEMIES[w.enemies.type[i]!]?.name ?? '';
const shortName = (w: World, i: number): string => nameOf(w, i).split(',')[0]!;
const rewardLine = (xp: number, gold: number): string =>
  [xp > 0 ? `${formatNumber(xp)} XP` : '', gold > 0 ? `${formatNumber(gold)} gold` : ''].filter(Boolean).join('   ');

function roman(n: number): string {
  const table = [[50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']] as const;
  let out = '';
  for (const [v, s] of table) while (n >= v) { out += s; n -= v; }
  return out;
}

// ---------------------------------------------------------------- iron

/** Bar of the side toast, 45 x 4 units: a knot of chain and wax on the left, coffin nails driven through the right end. */
function paintToastRail(u: number): HTMLCanvasElement {
  const r = new Relief(45, 4.6, u);
  const y = 3.35;
  r.limb(1.4, y, 0, 0.36, 40.5, y, 0, 0.3, 'iron').limb(2, y - 0.24, 0.12, 0.13, 40, y - 0.2, 0.1, 0.1, 'iron');
  r.nail(37, y, 44.8, y - 0.55, 0.85, 0.05);
  for (const [x, dx] of [[35.6, 1.1], [38.6, 1.3], [41.2, 1.3]] as const) r.nail(x + dx, y - 1.15, x, y + 0.75, 0.5, 0.3);
  r.nail(4.2, 0.9, 6.4, y + 0.6, 0.62, 0.2).nail(12.4, 0.75, 10.8, y + 0.5, 0.62, 0.2).nail(1.2, 2.2, 4, y + 0.1, 0.5, 0.2).nail(17.6, 1.7, 15.8, y + 0.4, 0.5, 0.2);
  r.chain(4.4, 1.45, 12.2, 1.35, 0.5, 0.5, 1.02).chain(5.3, 2.6, 11.6, 1.9, 0.35, 0.75, 0.86).chain(11.9, 1.6, 17.4, 2.2, 0.55, 0.45, 0.86).chain(2.1, 2.7, 5.2, 1.7, 0.4, 0.6, 0.8);
  // candle stubs grown together with the iron
  r.turned(7.3, 0.95, y, 0.55, (t) => 0.55 + 0.05 * Math.sin(t * 8) + t * 0.12, 'wax').turned(8.55, 1.85, y, 0.7, (t) => 0.52 + 0.16 * t, 'wax', 0.2).turned(9.5, 2.5, y, 0.5, (t) => 0.4 + 0.12 * t, 'wax', 0.2);
  r.ball(8.3, y + 0.05, 0.6, 1.9, 0.42, 0.5, 0, 'wax', 0.35).limb(7.0, y, 0.8, 0.2, 6.95, y + 0.8, 0.7, 0.09, 'wax', 0.2).limb(9.1, y, 0.8, 0.18, 9.15, y + 1.0, 0.7, 0.08, 'wax', 0.2);
  for (const [x, top] of [[7.3, 0.95], [8.55, 1.85]] as const) r.limb(x, top, 0.6, 0.07, x + 0.14, top - 0.4, 0.6, 0.05, 'iron');
  return r.render(0.4, HUD_LIGHT);
}

/** Symmetric bar for banners: chain wound round the iron, nails at both ends and through the middle. */
function paintLongRail(u: number, width: number, height: number): HTMLCanvasElement {
  const r = new Relief(width, height, u);
  const y = height * 0.55;
  const k = height / 2.6;
  const m = width / 2;
  r.limb(5, y, 0, 0.46 * k, width - 5, y, 0, 0.46 * k, 'iron').limb(7, y - 0.3 * k, 0.2, 0.15 * k, width - 7, y - 0.3 * k, 0.2, 0.15 * k, 'iron');
  for (const s of [-1, 1]) {
    r.nail(m + s * (m - 8), y, m + s * (m - 0.1), y - 0.45 * k, 1.05 * k, 0.05);
    for (const [at, lean] of [[5.6, 1.7], [8.2, 1.4], [11.4, 1.1], [m * 0.52, 1.1], [m * 0.66, 0.9], [m * 0.82, 0.8]] as const) {
      const x = m + s * (m - at);
      r.nail(x - s * lean * k, y - 1.25 * k, x + s * lean * 0.45 * k, y + 1.1 * k, 0.62 * k, 0.25);
    }
    r.chain(m + s * 3.2, y - 0.1 * k, m + s * (m * 0.44), y, 0.16 * k, 0.4 * k, 1.1 * k);
  }
  return r.render(0.3, HUD_LIGHT);
}

/** Thin line drawing behind medallions: a bell inside struck circles. */
function paintSigil(u: number, size: number, color: readonly [number, number, number]): HTMLCanvasElement {
  const c = makeCanvas(size * u, size * u);
  const s = size * u;
  c.translate(s / 2, s / 2);
  c.strokeStyle = css(color, 0.75);
  c.lineCap = 'round';
  c.shadowColor = css(color, 0.8);
  c.shadowBlur = u * 0.5;
  const ring = (r: number, w: number): void => {
    c.lineWidth = w * u;
    c.beginPath();
    c.arc(0, 0, r * s, 0, Math.PI * 2);
    c.stroke();
  };
  ring(0.46, 0.09);
  ring(0.435, 0.05);
  ring(0.28, 0.07);
  c.lineWidth = 0.07 * u;
  for (let i = 0; i < 24; i++) {
    c.save();
    c.rotate((i / 24) * Math.PI * 2);
    c.beginPath();
    c.moveTo(0, -0.435 * s);
    c.lineTo(0, -(i % 6 === 0 ? 0.3 : i % 2 ? 0.415 : 0.4) * s);
    if (i % 6 === 0) {
      c.moveTo(-0.016 * s, -0.4 * s);
      c.lineTo(0.016 * s, -0.4 * s);
    }
    c.stroke();
    c.restore();
  }
  c.beginPath();
  c.moveTo(-0.03 * s, -0.2 * s);
  c.bezierCurveTo(-0.12 * s, -0.17 * s, -0.09 * s, 0, -0.13 * s, 0.1 * s);
  c.lineTo(-0.18 * s, 0.15 * s);
  c.lineTo(0.18 * s, 0.15 * s);
  c.lineTo(0.13 * s, 0.1 * s);
  c.bezierCurveTo(0.09 * s, 0, 0.12 * s, -0.17 * s, 0.03 * s, -0.2 * s);
  c.closePath();
  c.moveTo(0.025 * s, 0.19 * s);
  c.arc(0, 0.19 * s, 0.025 * s, 0, Math.PI * 2);
  c.moveTo(-0.46 * s, 0);
  c.lineTo(-0.28 * s, 0);
  c.moveTo(0.28 * s, 0);
  c.lineTo(0.46 * s, 0);
  c.stroke();
  return c.canvas;
}

const discs = new Map<number, HTMLCanvasElement>();
/** Bare iron disc with a nailed rim, cached per size: only the glyph is painted while the game runs. */
function ironDisc(u: number, size: number): HTMLCanvasElement {
  const key = Math.round(u * 100) * 100 + size;
  let disc = discs.get(key);
  if (disc) return disc;
  const S = size + 0.8;
  const m = S / 2;
  const R = size / 2;
  const r = new Relief(S, S, u);
  r.ball(m, m, -0.7, R, R, 0.6, 0, 'iron').ring(m, m, 0, R * 0.93, R * 0.93, R * 0.085, 'iron').ring(m, m, 0, R * 0.74, R * 0.74, R * 0.05, 'iron');
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    r.ball(m + Math.sin(a) * R * 0.835, m - Math.cos(a) * R * 0.835, 0, R * 0.055, R * 0.055, R * 0.07, 0, 'iron');
  }
  disc = r.render(0.2, HUD_LIGHT);
  discs.set(key, disc);
  return disc;
}

/** Medallion with a glyph. `red` fills it with enamel, otherwise the field is dark. */
function paintMedallion(u: number, size: number, icon: string, red: boolean): HTMLCanvasElement {
  const m = (size + 0.8) / 2;
  const R = size / 2;
  const disc = ironDisc(u, size);
  const c = makeCanvas(disc.width, disc.height, true);
  c.shadowColor = 'rgba(0,0,0,0.8)';
  c.shadowBlur = 0.5 * u;
  c.drawImage(disc, 0, 0);
  c.shadowColor = 'transparent';
  const g = c.createRadialGradient(m * u * 1.1, m * u * 0.8, 0, m * u, m * u, R * 0.72 * u);
  const [a, b] = red ? [css([196, 30, 26]), css([70, 4, 6])] : [css([44, 52, 54]), css([10, 13, 14])];
  g.addColorStop(0, a);
  g.addColorStop(1, b);
  c.fillStyle = g;
  c.beginPath();
  c.arc(m * u, m * u, R * 0.7 * u, 0, Math.PI * 2);
  c.fill();
  const s = R * (red ? 1.02 : 1.06) * u;
  if (red) paintGlyph(c, icon, m * u - s / 2, m * u - s / 2, s, [255, 246, 226], [246, 206, 170], [255, 120, 70], 2);
  else c.drawImage(iconCanvas(icon), m * u - s / 2, m * u - s / 2, s, s);
  return c.canvas;
}
