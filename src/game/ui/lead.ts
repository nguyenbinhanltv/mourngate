import type { GameApi } from '../api';
import { Ev } from '../core/events';
import { LootKind, Slot } from '../core/ids';
import { mouseName, SLOT_KEYS, type Action, type MouseButton } from '../core/keys';
import { GroupState } from '../sim/director';
import { isDecided, type NightState } from '../sim/night';
import { SKILLS } from '../sim/tuning';
import type { World } from '../sim/world';
import { FULL } from '../systems/strength';
import { makeCanvas } from './icons';
import type { Look } from './look';
import { capWidth, drawCap, paintMouse } from './loot-labels';

/** What he is told about a skill that he lacks, on the bar and in the tree. */
export const NOT_BACK = 'It has not come back yet';
/** And in the last moments of the night. */
export const TAKEN = 'The bell has taken it';

const WORDS: Partial<Record<Action, string>> = { up: 'Walk', basic: 'Strike', evade: 'Evade', potion: 'Drink', character: 'Character', skills: 'Skill tree' };
/** Seconds: the longest stay of a line and the shortest in which it can be read, how long he may stand or not strike before he is told, and how long nobody is awake before he is asked to open a panel. */
const WAIT = { stay: 12, read: 4, walk: 2, strike: 1.5, calm: 1.5 } as const;
/** In the night: from which second on he is told what he has not done by himself. There is no time for more than what he will need or never forget. */
const NIGHT_LINES: readonly (readonly [from: number, what: Action])[] = [[2, 'up'], [4, 'basic'], [5, 'ultimate'], [12, 'evade'], [16, 'core']];
/** Seconds that a line of the night has at the least, if he does not do what it says. */
const NIGHT_READ = 3;
/** What he has done there and will not be asked for in the morning. Skills are named again, each when it comes back. */
const KEPT: readonly Action[] = ['up', 'basic', 'evade', 'potion'];
/** Share of his life below which the draught is worth a word. */
const LOW = 0.4;
/** Height of the painted caps with their shadow, room between two of them, and the cap of a stick, in units of the HUD. */
const CAPS = { h: 3, key: 2.1, gap: 0.35, edge: 0.5, mouse: 1.95, stick: 5.6 } as const;

interface KeyCap { label: string; w: number; mouse?: MouseButton }

/**
 * One line over the bar: a key and what it does. Only in the night and for a hero who woke without his skills, and only about what he has
 * not done yet, because nobody reads a page of controls and nobody wants to be taught what he already does. It stops
 * nothing and has to be closed by nobody: the line goes when the thing is done. Of an action without a key it says nothing.
 */
export class Lead {
  private readonly el = document.createElement('div');
  private readonly caps = makeCanvas(1, 1);
  private readonly key = document.createElement('span');
  private readonly text = document.createElement('span');
  private d = 1;
  private on = false;
  private night = false;
  /** What the line speaks of, null = there is none, and since how many seconds. */
  private up: Action | null = null;
  private age = 0;
  private readonly done = new Set<Action>();
  /** How often he has been told. */
  private readonly told = new Map<Action, number>();
  /** Panels that are worth opening as soon as nobody fights. */
  private readonly owed = new Set<Action>();
  private skills = FULL;
  private classId = 0;
  private time = 0;
  private walked = 0;
  private x = 0;
  private z = 0;
  private hurt = false;
  /** Packs that have woken so far, and seconds since somebody is awake or since nobody is. */
  private woken = 0;
  private fight = 0;
  private calm = 0;
  private again = false;

  constructor(parent: HTMLElement, private readonly api: Pick<GameApi, 'panel' | 'profile'>, private readonly look: Look) {
    this.el.className = 'hud-lead';
    this.el.setAttribute('role', 'status');
    this.key.className = 'hud-sr';
    this.el.append(this.caps.canvas, this.key, this.text);
    parent.append(this.el);
  }

  get speaks(): boolean {
    return this.up !== null;
  }
  /** What the line says, with the key spelled out: '' = there is none. */
  get line(): string {
    return this.up ? `${this.key.textContent} ${this.text.textContent}` : '';
  }

  enter(w: World): void {
    const h = w.hero;
    const known = this.night ? KEPT.filter((a) => this.done.has(a)) : [];
    this.night = w.director.night !== null;
    this.on = this.night || h.skills !== FULL;
    this.skills = h.skills;
    this.classId = h.classId;
    this.x = h.x;
    this.z = h.z;
    this.time = this.walked = this.woken = this.fight = this.calm = 0;
    this.hurt = this.again = false;
    for (const list of [this.done, this.told, this.owed]) list.clear();
    for (const a of known) this.done.add(a);
    this.hide();
  }

  onEvents(w: World): void {
    if (!this.on) return;
    const q = w.events;
    for (let i = 0; i < q.count; i++) {
      const e = q.items[i]!;
      if (e.type === Ev.SkillCast) this.done.add(SLOT_KEYS[e.a]!);
      else if (e.type === Ev.Evade) this.done.add('evade');
      else if (e.type === Ev.Potion) this.done.add('potion');
      else if (e.type === Ev.HeroHit) this.hurt = true;
      else if (e.type === Ev.LootPickup && e.w === LootKind.Item) this.owed.add('character');
      else if (e.type === Ev.LevelUp) this.owed.add('skills');
    }
  }

  update(w: World, dt: number): void {
    if (!this.on) return;
    const { panel } = this.api;
    const h = w.hero;
    if (panel === 'character' || panel === 'skills') this.done.add(panel);
    if (this.up && (this.done.has(this.up) || this.age > WAIT.stay)) this.hide();
    if (h.dead) {
      this.hide();
      // Whoever fell without drinking hears of it again.
      this.told.delete('potion');
    }
    if (h.dead || panel !== null || dt === 0) return;
    this.age += dt;
    this.time += dt;
    this.follow(w, dt);
    if (w.director.night) return this.teach(w.director.night);
    if (h.classId !== this.classId) {
      this.classId = h.classId;
      if (this.up) this.paint();
    }
    // One that comes back is told at once, whatever else is being said. Whoever takes them all needs no lesson.
    const back = h.skills & ~this.skills;
    this.skills = h.skills;
    if (back !== 0 && (back & (back - 1)) === 0) this.show(SLOT_KEYS[31 - Math.clz32(back)]!);
    if (h.hp < w.stats.maxHp * LOW && h.charges[Slot.Potion]! > 0 && !this.told.has('potion')) this.show('potion');
    if (this.up) return;
    const next = this.next(w);
    if (next) this.show(next);
  }

  /** Everything in half a minute, and silence as soon as the bell rings. */
  private teach(n: NightState): void {
    if (isDecided(n)) return this.hide();
    if (this.up && this.age < NIGHT_READ) return;
    for (const [from, what] of NIGHT_LINES) if (this.time >= from && !this.done.has(what) && !this.told.has(what)) return this.show(what);
  }

  private follow(w: World, dt: number): void {
    const h = w.hero;
    // A crowd pushes him about, and that is not walking.
    if (h.moving) this.walked += Math.hypot(h.x - this.x, h.z - this.z);
    this.x = h.x;
    this.z = h.z;
    if (this.walked > 1) this.done.add('up');
    let woken = 0;
    let awake = false;
    for (const state of w.director.groupState) {
      if (state >= GroupState.Awake) woken++;
      if (state === GroupState.Awake) awake = true;
    }
    if (woken > this.woken) this.again = true;
    this.woken = woken;
    this.fight = awake ? this.fight + dt : 0;
    this.calm = awake ? 0 : this.calm + dt;
  }

  /** What is worth a line now that there is none. */
  private next(w: World): Action | null {
    const fresh = (a: Action): boolean => !this.done.has(a) && !this.told.has(a);
    if (this.time > WAIT.walk && fresh('up')) return 'up';
    if (this.fight > WAIT.strike && fresh('basic')) return 'basic';
    if (this.hurt && fresh('evade')) return 'evade';
    if (this.calm > WAIT.calm) for (const a of this.owed) if (fresh(a)) return a;
    // Another pack, and he still has not done it: once more, unless the next skill is on its way.
    if (!this.again || w.waking.slot >= 0 || w.waking.due !== 0) return null;
    this.again = false;
    for (const [a, times] of this.told) if (times === 1 && !this.done.has(a) && !this.owed.has(a) && a !== 'potion') return a;
    return null;
  }

  private show(a: Action): void {
    // A skill came before he could read of the bag: that waits for the next quiet moment. All other lines come again by themselves.
    if (this.up && this.owed.has(this.up) && this.age < WAIT.read) this.told.delete(this.up);
    this.told.set(a, (this.told.get(a) ?? 0) + 1);
    if (this.done.has(a) || this.capsOf(a).length === 0) return;
    this.up = a;
    this.age = 0;
    this.paint();
    this.el.classList.add('is-on');
  }
  private hide(): void {
    if (!this.up) return;
    this.up = null;
    this.el.classList.remove('is-on');
  }

  resize(d: number): void {
    this.d = d;
    if (this.up) this.paint();
  }
  /** Another key or button for something, or the other device in his hands. */
  relabel(): void {
    if (!this.up) return;
    if (this.capsOf(this.up).length > 0) this.paint();
    else this.hide();
  }

  /** The same caps as on the bar: what has a button of the mouse shows that one, whatever key lies beside it. */
  private capsOf(a: Action): KeyCap[] {
    const { look } = this;
    const button = look.button(a === 'up' && !this.api.profile.settings.wasd ? 'basic' : a);
    if (button) {
      const name = mouseName(button);
      return [{ label: name[0]!.toUpperCase() + name.slice(1), w: CAPS.mouse, mouse: button }];
    }
    if (a === 'up' && look.onPad) return [{ label: 'L stick', w: CAPS.stick }];
    const keys: readonly Action[] = a === 'up' ? ['up', 'left', 'down', 'right'] : [a];
    return keys.map((k) => look.cap(k)).filter(Boolean).map((label) => ({ label, w: capWidth(label) }));
  }

  private paint(): void {
    const a = this.up!;
    const { d } = this;
    const caps = this.capsOf(a);
    const wide = caps.reduce((sum, c) => sum + c.w + CAPS.gap, 2 * CAPS.edge - CAPS.gap);
    const { canvas } = this.caps;
    canvas.width = Math.ceil(wide * d);
    canvas.height = Math.ceil(CAPS.h * d);
    canvas.style.width = `calc(${wide.toFixed(2)} * var(--u))`;
    canvas.style.height = `calc(${CAPS.h} * var(--u))`;
    let x = CAPS.edge;
    for (const c of caps) {
      const middle = (x + c.w / 2) * d;
      if (c.mouse) paintMouse(this.caps, middle, (CAPS.h / 2) * d, c.mouse, d);
      else drawCap(this.look)(this.caps, this.look.onPad ? c.label : c.label.toUpperCase(), middle, (CAPS.h / 2) * d, c.w * d, CAPS.key * d, d);
      x += c.w + CAPS.gap;
    }
    this.key.textContent = `${caps.map((c) => c.label).join(' ')}:`;
    this.text.textContent = WORDS[a] ?? SKILLS[this.classId]!.find((s) => SLOT_KEYS[s.slot] === a)!.name;
  }
}
