import './theme.css';
import './hud.css';
import type { GameApi } from '../api';
import { CAP, FIXED_DT, TAU } from '../core/constants';
import { Ev } from '../core/events';
import { BellRule, BuffId, EnemyState, Life, Slot, Tier } from '../core/ids';
import type { Action } from '../core/keys';
import { clamp01, damp } from '../core/math';
import type { IsoCam } from '../render/types';
import { canPay } from '../sim/combat';
import { Denied } from '../sim/hero';
import { BELL, SKILLS } from '../sim/tuning';
import type { World } from '../sim/world';
import { xpForLevel } from '../systems/stats-compute';
import { FULL } from '../systems/strength';
import { BELL_RGB, BELL_WORDS } from './bell-words';
import { BasinCard } from './basin-card';
import { CandleCards } from './candle-cards';
import { CombatText } from './combat-text';
import { Cursor } from './cursor';
import { Globe, GLOBE, paintGlobeRing, paintHound, paintRinger, RESOURCE_NAMES } from './globes';
import { css, FONT, frameTint, HUD_LIGHT, iconCanvas, makeCanvas, noise2, Relief, type Ctx, type Rgb } from './icons';
import { MessageLog } from './log';
import { Look } from './look';
import { Lead, NOT_BACK, TAKEN } from './lead';
import { capWidth, drawCap, LootLabels, paintMouse, PickupTray } from './loot-labels';
import { SidePanel } from './minimap';
import { SkipSign } from './skip';
import { Frame, Nameplates, Overlay, TopBar } from './nameplates';
import { TallyPanel } from './tally';
import { Toasts } from './toasts';

export interface Hud {
  /** Behind the loading screen: paints the bar, the globes and the map of this level, so that no frame of play has to. */
  warm(w: World): Promise<void>;
  /** Once per rendered frame, after the sim steps. `dt` = real seconds. */
  sync(w: World, cam: IsoCam, dt: number): void;
  /** Once per frame before World.events is cleared. */
  onEvents(w: World): void;
  readonly cursor: Cursor;
  setVisible(v: boolean): void;
  /** Names of everything on the ground, also of what the loot filter hides (Alt). */
  setLabels(all: boolean): void;
  /** One press has started the basic skill, or ended it. */
  setAttack(on: boolean): void;
  /** Opens or closes the large map; returns the new state. */
  toggleMap(open?: boolean): boolean;
  /** 0..1: how dark the picture is behind it. It goes and comes with the picture. */
  setVeil(v: number): void;
  dispose(): void;
}

// All sizes are units of 1 % of the screen height, x from the centre line. ref: docs/reference/raw/hud.md
const BAR = { half: 43, top: 79.4, h: 20.6 } as const;
const SLOT = { w: 5.14, h: 5.0, pitch: 5.83, cy: 93.05 } as const;
const TRAY = { x: 17.5, top: 89.15, bottom: 96.1 } as const;
const XP = { x0: -15.8, x1: 17.35, y: 88.7, h: 0.72 } as const;
const LEVEL = { x: -17.7, y: 88.1, r: 1.95 } as const;
const BUFF = { x: -17.4, y: 83.2, size: 3.6, pitch: 4.03 } as const;
const ROUND = 4.3;
/** Key caps under the squares. */
const KEY = { w: 1.95, h: 2.1, cy: 97.9 } as const;
/** A word needs a wider cap than a letter, up to that of SPACE beside the evade. */
/** How far light reaches past a square, half the way to the next one, and past what has more room around it. */
const HALO = { square: 0.32, free: 0.68 } as const;

/** Seconds from one square that goes out to the next. */
const GO_OUT = 0.12;

/** The six squares from left to right with what their keys do; the last two belong to the mouse, if he has one in his hand. */
const ORDER = [Slot.Tactical, Slot.Guard, Slot.Ultimate, Slot.Swap, Slot.Basic, Slot.Core] as const;
const KEYS = ['tactical', 'guard', 'ultimate', 'swap', 'basic', 'core'] as const;

/** What the bar shows after one more square has gone out, the one farthest to the right of those whose skill he has lost. */
export function oneLess(shown: number, skills: number): number {
  for (let i = ORDER.length - 1; i >= 0; i--) if (shown & ~skills & (1 << ORDER[i]!)) return shown & ~(1 << ORDER[i]!);
  return skills;
}

interface RoundDef { x: number; y: number; icon: string; key: Action; keyX: number; keyW: number; slot: number }
const EVADE: RoundDef = { x: 26.7, y: 84.6, icon: 'evade', key: 'evade', keyX: 20.9, keyW: 4.4, slot: Slot.Evade };
const ROUNDS: readonly RoundDef[] = [
  { x: -26.9, y: 84.6, icon: 'potion', key: 'potion', keyX: -21.9, keyW: 1.95, slot: Slot.Potion },
  EVADE,
  { x: -25.8, y: 96.4, icon: 'satchel', key: 'character', keyX: -21.75, keyW: 1.95, slot: -1 },
  { x: 25.4, y: 96.4, icon: 'map', key: 'map', keyX: 21.5, keyW: 1.95, slot: -1 },
];

/** `light`: a rule of a standing bell. Its tile has the colour of its sign on the ground and beats with it. */
interface BuffLook { id: number; icon: string; harm: boolean; light?: string }
const BUFF_LOOK: readonly BuffLook[] = [
  { id: BuffId.Requiem, icon: 'requiem', harm: false },
  { id: BuffId.Aegis, icon: 'aegis', harm: false },
  { id: BuffId.Fervour, icon: 'fervour', harm: false },
  { id: BuffId.Haste, icon: 'haste', harm: false },
  { id: BuffId.Fortified, icon: 'fortified', harm: false },
  { id: BuffId.Shrine, icon: 'shrine', harm: false },
  { id: BuffId.Chilled, icon: 'chilled', harm: true },
  { id: BuffId.Burning, icon: 'burning', harm: true },
  { id: BuffId.Poisoned, icon: 'poisoned', harm: true },
  ...BELL_WORDS.map((b, rule) => ({ id: BuffId.BellDead + rule, icon: b.icon, harm: false, light: css(BELL_RGB[rule]!) })),
];

/** What the rule of a standing bell asks him to press, by BellRule: its key glows while the skill is ready. Bell Across the Water asks for no key. */
const ASKED: Readonly<Record<number, number>> = { [BellRule.Dead]: Slot.Core, [BellRule.Vow]: Slot.Swap, [BellRule.Step]: Slot.Evade };
/** Steps of the breath of that glow, its light at the lowest, and the still one that asks for patience. */
const BREATH = { steps: 8, least: 0.55, faint: 0.3 } as const;
/** A glow of its own beside the steps of the breath. */
const FAINT = BREATH.steps + 1;
/** So many of the dead are worth a glow, a faint one until he has all he can gather: that is when to let them go. */
const WORTH_A_GLOW = 3;

/** Seconds a pressed icon stays dark, and the length of the ready ripple. ref: hud-slot-press, hud-ready-flash. */
const PRESS = 5 / 60;
/** Light round the basic skill while one press keeps it on. */
const KEPT: Rgb = [240, 208, 128];
const FLASH = 0.62;
/** Below this strength of flashes nothing blinks on and off. */
const CALM = 0.6;
/** Metres around the anvil and the reliquary that count as the camp, unless an enemy is this close. */
const CAMP = 9;
const DANGER = 14;
const SMALL = Array.from({ length: 100 }, (_, i) => String(i));

/** The hero stands by the anvil or the reliquary, and no enemy is close. */
export function isSafeCamp(w: World): boolean {
  const { x, z } = w.hero;
  const near = (px: number, pz: number, r: number): boolean => (px - x) ** 2 + (pz - z) ** 2 < r * r;
  if (!w.level.stations.some((s) => (s.kind === 'smith' || s.kind === 'stash') && near(s.x, s.z, CAMP))) return false;
  const e = w.enemies;
  for (let i = 0; i < e.cap; i++) if (e.life[i] === Life.Alive && near(e.x[i]!, e.z[i]!, DANGER)) return false;
  return true;
}

/** The slot whose key a standing bell asks for right now: only one that he can press with effect. -1 = none. */
export function calledSlot(w: World): number {
  const h = w.hero;
  const slot = ASKED[w.bells.rule] ?? -1;
  if (w.bells.rule === BellRule.Dead && w.bells.gathered < WORTH_A_GLOW) return -1;
  return slot < 0 || h.dead || (h.cooldown[slot]! > 0 && h.charges[slot] === 0) ? -1 : slot;
}
/** That key asks for patience: not all of the dead are there yet. */
export const calledFaintly = (w: World): boolean => w.bells.rule === BellRule.Dead && w.bells.gathered < BELL.dead.most;

export function createHud(root: HTMLElement, api: GameApi): Hud {
  return new HudView(root, api);
}

class HudView implements Hud {
  readonly cursor: Cursor;
  private readonly el = document.createElement('div');
  private readonly look = new Look();
  private readonly overlay: Overlay;
  private readonly plates: Nameplates;
  private readonly labels = new LootLabels(this.look);
  private readonly candles = new CandleCards();
  private readonly basin = new BasinCard();
  private readonly text = new CombatText();
  private readonly bar: ActionBar;
  private readonly lead: Lead;
  private readonly skip: SkipSign;
  private readonly top: TopBar;
  private readonly side: SidePanel;
  private readonly tally: TallyPanel;
  private readonly tray: PickupTray;
  private readonly toasts: Toasts;
  private readonly log: MessageLog;
  private readonly watch: ResizeObserver;
  private world: World | null = null;
  private frame: Frame | null = null;
  private staleSince = -1;
  private caps = 0;
  private visible = true;
  private lastTick = 0;
  private lag = 0;
  private lastHit = -1;
  private lastHitT = 0;
  private boss = -1;
  private campT = 0;
  private camp = false;
  private veil = 0;

  constructor(root: HTMLElement, private readonly api: GameApi) {
    this.el.className = 'hud';
    this.overlay = new Overlay(this.el);
    this.plates = new Nameplates(CAP.enemies, this.look);
    this.side = new SidePanel(this.el, api, this.look);
    this.tally = new TallyPanel(this.el, api, this.look);
    this.top = new TopBar(this.el, this.look);
    this.tray = new PickupTray(this.el);
    this.bar = new ActionBar(this.el, api, this.look, () => void (this.world?.director.night || this.toggleMap()));
    this.lead = new Lead(this.el, api, this.look);
    this.skip = new SkipSign(this.el, api, this.look);
    this.toasts = new Toasts(this.el);
    this.log = new MessageLog(this.el);
    // Everything a canvas shows that matters is also there as text.
    for (const c of this.el.querySelectorAll('canvas')) c.setAttribute('aria-hidden', 'true');
    root.append(this.el);
    this.cursor = new Cursor(root);
    this.watch = new ResizeObserver(() => (this.staleSince = performance.now()));
    this.watch.observe(this.el);
  }

  setVisible(v: boolean): void {
    this.visible = v;
    this.el.classList.toggle('is-hidden', !v);
  }
  setLabels(all: boolean): void {
    this.labels.showAll = all;
    if (this.api.profile.settings.namesStay) this.bar.say(all ? 'Loot names stay on' : 'Loot names off');
  }
  setAttack(on: boolean): void {
    this.bar.kept = on;
    this.bar.say(on ? 'Basic skill stays on' : 'Basic skill off');
  }
  toggleMap(open?: boolean): boolean {
    this.side.map.toggle(open);
    return this.side.map.isOpen;
  }
  setVeil(v: number): void {
    if (v === this.veil) return;
    this.veil = v;
    this.el.style.opacity = `${1 - v}`;
  }

  onEvents(w: World): void {
    if (w !== this.world) this.enter(w);
    if (this.api.profile.settings.damageNumbers) this.text.onEvents(w);
    this.toasts.onEvents(w, this.api.profile.level);
    this.log.onEvents(w, this.api.profile.level);
    this.lead.onEvents(w);
    const q = w.events;
    for (let i = 0; i < q.count; i++) {
      const e = q.items[i]!;
      if (e.type === Ev.EnemyHit) {
        if (this.lastHitT > 0.4 || w.enemies.tier[e.a]! >= (this.lastHit < 0 ? 0 : w.enemies.tier[this.lastHit]!)) {
          this.lastHit = e.a;
          this.lastHitT = 0;
        }
      } else if (e.type === Ev.SkillCast) this.bar.press(e.a);
      else if (e.type === Ev.SkillDenied) this.bar.deny(w, e.a, e.v);
      else if (e.type === Ev.LootPickup) this.tray.add(w, e.b, e.w, e.v);
    }
  }

  /** A new level: nothing of the old one may stay on screen. */
  private enter(w: World): void {
    this.world = w;
    this.lastTick = w.tick;
    this.lag = 0;
    this.lastHit = this.boss = -1;
    this.text.clear();
    this.labels.clear();
    this.candles.clear();
    this.basin.clear();
    this.toasts.reset();
    this.log.clear();
    this.tray.clear();
    this.campT = 0;
    this.bar.reset();
    this.lead.enter(w);
    this.top.reset();
  }

  async warm(w: World): Promise<void> {
    // A canvas does not wait for a font: the digits would stay in the wrong one.
    await document.fonts.load("16px 'Lining Digits'", '0').catch(() => undefined);
    if (w !== this.world) this.enter(w);
    this.prepare();
    this.bar.update(w, 0, isSafeCamp(w));
    this.side.update(w, 0, 0);
    this.tally.update(w, 0);
  }

  /** Settings and window size, also while the HUD is hidden: a title screen can stand still, a fight cannot. */
  private prepare(): void {
    if (this.look.read(this.api.profile.settings, this.api.onPad, this.api.print)) this.relook();
    // Baking the iron takes a while, so a window that is being dragged keeps the old layout until it rests.
    if (!this.frame || (this.staleSince >= 0 && performance.now() - this.staleSince > 150)) this.layout();
  }

  sync(w: World, cam: IsoCam, dt: number): void {
    if (w !== this.world) this.enter(w);
    this.prepare();
    if (!this.visible) return;
    // The loop does not pass its interpolation factor; this keeps labels glued to the models at any frame rate.
    this.lag = Math.max(0, Math.min(FIXED_DT, this.lag + dt * w.timeScale - (w.tick - this.lastTick) * FIXED_DT));
    this.lastTick = w.tick;
    const alpha = this.lag / FIXED_DT;
    const c = this.cursor;
    const o = this.overlay;
    o.begin();
    this.plates.draw(o, w, cam, alpha, dt);
    this.labels.banner = this.toasts.bannerUp;
    this.labels.lead = this.lead.speaks;
    this.labels.draw(o, w, cam, c, dt);
    this.candles.draw(o, w, cam, this.toasts.topReach);
    this.basin.draw(o, w, cam, this.toasts.topReach);
    this.text.draw(o, cam, dt);

    c.hoverEnemy = c.hoverLoot >= 0 ? -1 : c.pickEnemy(w, cam);
    if (c.hoverBell < 0) c.hoverBell = c.pickBell(w, cam);
    c.hoverLid ||= c.pickLid(w, cam);
    c.set(c.hoverLoot >= 0 ? 'loot' : c.hoverStation >= 0 ? 'use' : c.hoverEnemy >= 0 ? 'attack' : c.hoverBell >= 0 || c.hoverLid ? 'use' : 'point');

    if (w.boss !== this.boss) {
      this.boss = w.boss;
      if (w.boss >= 0) this.toasts.bossAppears(w);
    }
    this.lastHitT += dt;
    this.top.update(w, this.focus(w), dt);
    this.bar.update(w, dt, this.inCamp(w, dt));
    this.lead.update(w, dt);
    this.skip.update(w, w.director.night !== null && c.pickEnemy(w, cam, true) >= 0);
    this.side.update(w, dt, alpha);
    this.tally.update(w, dt);
    this.tray.update(dt);
    this.toasts.update(dt);
    this.log.update(dt);
  }

  /** Looked up four times per second. */
  private inCamp(w: World, dt: number): boolean {
    this.campT -= dt;
    if (this.campT <= 0) {
      this.campT = 0.25;
      this.camp = isSafeCamp(w);
    }
    return this.camp;
  }

  /** Enemy of the bar at the top: the boss, else the one under the cursor, else the last one hit. */
  private focus(w: World): number {
    const e = w.enemies;
    if (w.boss >= 0) return e.state[w.boss] === EnemyState.Cutscene && e.phase[w.boss] === 0 ? -1 : w.boss;
    if (this.toasts.bannerUp) return -1;
    // The life of a puppet says nothing.
    if (w.yard.open) return -1;
    const hover = this.cursor.hoverEnemy;
    if (hover >= 0) return hover;
    const i = this.lastHit;
    if (i < 0 || e.life[i] !== Life.Alive || this.lastHitT > (e.tier[i]! >= Tier.Elite ? 6 : 2.5)) return -1;
    return i;
  }

  private layout(): void {
    this.staleSince = -1;
    const w = this.el.clientWidth;
    const h = this.el.clientHeight;
    const dpr = Math.min(2, devicePixelRatio || 1);
    const old = this.frame;
    if (w === 0 || h === 0 || (old && old.width === w && old.height === h && old.dpr === dpr)) return;
    const f = (this.frame = new Frame(w, h, dpr));
    this.el.style.setProperty('--u', `${f.u}px`);
    this.overlay.resize(w, h, dpr, f.u);
    this.plates.resize(f.d);
    this.labels.resize(f.d);
    this.candles.clear();
    this.basin.clear();
    this.text.resize(f.d, this.look.numberScale);
    this.bar.resize(f);
    this.lead.resize(f.d);
    this.skip.resize(f.d);
    this.top.resize(f);
    this.side.resize(f);
    this.toasts.resize(f.d);
  }

  /** The player changed how danger, light or numbers look. */
  private relook(): void {
    this.el.style.setProperty('--flash', String(this.look.flashes));
    const moved = this.caps !== this.look.caps;
    this.caps = this.look.caps;
    if (moved) this.side.relabel();
    if (!this.frame) return;
    this.text.resize(this.frame.d, this.look.numberScale);
    if (moved) {
      this.bar.relabel();
      this.lead.relabel();
      this.skip.relabel();
      this.labels.relabel();
    }
    this.top.recolor();
    this.side.map.recolor();
  }

  dispose(): void {
    this.watch.disconnect();
    this.cursor.dispose();
    this.el.remove();
    this.world = null;
  }
}

// ================================================================ bottom bar

const Mode = { Ready: 0, Cooling: 1, Charging: 2, Grey: 3 } as const;
/** Steps of a full turn of the cooldown wedge. */
const WEDGE = 180;
const FLASH_STEPS = 20;
/** In place of the state of a skill that the hero lacks. */
const BARE = -2;

/** Every look of one skill square, painted once per class and size. */
interface Tile {
  ready: HTMLCanvasElement;
  plate: HTMLCanvasElement;
  dark: HTMLCanvasElement;
  grey: HTMLCanvasElement;
  /** Light of the ready picture, 1 = an average one. Cooldown and flash keep their distance to it. */
  light: number;
}

/** What a globe shows, for screen readers. */
export class Meter {
  readonly el = document.createElement('span');
  private value = -1;
  private max = -1;
  private wait = 0;

  constructor() {
    this.el.className = 'hud-sr';
    this.el.setAttribute('role', 'meter');
    this.el.setAttribute('aria-valuemin', '0');
  }
  name(label: string): void {
    this.el.setAttribute('aria-label', label);
  }
  /** Every change makes the browser update its accessibility tree, so twice per second has to do. */
  update(dt: number, value: number, max: number): void {
    this.wait -= dt;
    if (this.wait > 0) return;
    const v = Math.max(0, Math.ceil(value));
    const m = Math.round(max);
    if (v === this.value && m === this.max) return;
    this.wait = 0.5;
    this.value = v;
    this.max = m;
    this.el.setAttribute('aria-valuemax', String(m));
    this.el.setAttribute('aria-valuenow', String(v));
    this.el.setAttribute('aria-valuetext', `${v} of ${m}`);
  }
}

class ActionBar {
  private readonly life: Globe;
  private readonly resource: Globe;
  private readonly lifeMeter = new Meter();
  private readonly resourceMeter = new Meter();
  private readonly base = makeCanvas(1, 1);
  /** What `base` shows without its caps. To bake it costs more than a frame, and the caps change with every reach for the gamepad. */
  private readonly iron = makeCanvas(1, 1);
  private readonly live = makeCanvas(1, 1);
  private readonly proc = document.createElement('div');
  private readonly buttons: HTMLButtonElement[] = [];
  private readonly tiles: Tile[] = [];
  /** The square of a skill that he lacks. */
  private bare: HTMLCanvasElement | null = null;
  /** The skills whose squares and caps are painted, one bit per SkillSlot. */
  private skills = FULL;
  /** Seconds until the next square goes out of those whose skill he has lost. */
  private outT = 0;
  private disc: HTMLCanvasElement | null = null;
  /** Light around a square, a round button and their keys, when a bell asks for them. */
  private halos: { slots: Readonly<Record<number, { square: HTMLCanvasElement; key: HTMLCanvasElement }>>; round: HTMLCanvasElement; space: HTMLCanvasElement } | null = null;
  private classId = -1;
  private d = 7.2;
  private readonly keys = new Float64Array(ORDER.length + ROUNDS.length + BUFF_LOOK.length).fill(-1);
  private readonly pressed = new Float32Array(Slot.Potion + 1);
  private readonly ready = new Float32Array(Slot.Potion + 1).fill(FLASH);
  private readonly cooling = new Uint8Array(Slot.Potion + 1);
  private xpKey = -1;
  private xp = -1;
  private buffCount = 0;
  private procT = 0;
  /** The basic skill goes on by itself: one press has started it. */
  kept = false;

  constructor(parent: HTMLElement, private readonly api: GameApi, private readonly look: Look, toggleMap: () => void) {
    this.life = new Globe(true, look);
    this.resource = new Globe(false, look);
    this.base.canvas.className = 'hud-bar';
    this.live.canvas.className = 'hud-bar';
    this.proc.className = 'hud-proc';
    this.proc.setAttribute('role', 'status');
    this.lifeMeter.name('Life');
    parent.append(this.base.canvas, this.life.canvas, this.lifeMeter.el, this.resource.canvas, this.resourceMeter.el, this.live.canvas, this.proc);
    for (const [label, run] of [['Character and satchel', () => api.togglePanel('character')], ['Map', toggleMap]] as const) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'hud-round';
      b.setAttribute('aria-label', label);
      b.addEventListener('click', () => {
        // Keys such as Space belong to the game, not to a button that kept the focus.
        b.blur();
        run();
      });
      this.buttons.push(b);
      parent.append(b);
    }
  }

  /** What lies on the mouse shows the mouse, whatever key lies beside it. */
  private keyWidth(a: Action): number { return this.look.button(a) ? KEY.w : capWidth(this.look.cap(a)); }

  private readonly x = (x: number): number => (BAR.half + x) * this.d;
  private readonly y = (y: number): number => (y - BAR.top) * this.d;

  resize(f: Frame): void {
    this.d = f.d;
    for (const c of [this.base.canvas, this.live.canvas]) {
      c.width = Math.ceil(BAR.half * 2 * f.d);
      c.height = Math.ceil(BAR.h * f.d);
      f.place(c, -BAR.half, BAR.top, true);
    }
    this.iron.canvas.width = this.base.canvas.width;
    this.iron.canvas.height = this.base.canvas.height;
    for (const [g, x] of [[this.life, -32.5], [this.resource, 32.3]] as const) {
      g.resize(f.d);
      f.place(g.canvas, x - GLOBE.canvas / 2, 91.85 - GLOBE.canvas / 2, true);
    }
    this.buttons.forEach((b, i) => {
      const r = ROUNDS[i + 2]!;
      b.style.left = `${f.width / 2 + (r.x - ROUND / 2) * f.u}px`;
      b.style.top = `${f.height - (100 - r.y + ROUND / 2) * f.u}px`;
    });
    this.disc = paintDisc(f.d);
    this.bare = paintBare(f.d);
    this.paintIron();
    this.relabel();
    this.classId = -1;
  }

  /** Another key or button for something, or the other device in his hands. */
  relabel(): void {
    const { d } = this;
    const step = BELL_RGB[BellRule.Step]!;
    const around = (light: Rgb, key: Action): { square: HTMLCanvasElement; key: HTMLCanvasElement } =>
      ({ square: paintHalo(SLOT.w, SLOT.h, 0.1, HALO.square, light, d), key: paintHalo(this.keyWidth(key), KEY.h, 0.3, HALO.free, light, d) });
    this.halos = {
      slots: { [Slot.Core]: around(BELL_RGB[BellRule.Dead]!, 'core'), [Slot.Swap]: around(BELL_RGB[BellRule.Vow]!, 'swap'), [Slot.Basic]: around(KEPT, 'basic') },
      round: paintHalo(ROUND, ROUND, ROUND / 2, HALO.free, step, d), space: paintHalo(EVADE.keyW, KEY.h, 0.3, HALO.free, step, d),
    };
    this.paintCaps();
    this.repaint();
  }

  /** A new level: no flash for skills that were still cooling down in the old one. */
  reset(): void {
    this.cooling.fill(0);
    this.ready.fill(FLASH);
    this.pressed.fill(0);
    this.xp = -1;
    this.procT = this.outT = 0;
    this.proc.classList.remove('is-on');
  }

  press(slot: number): void {
    this.pressed[slot] = PRESS;
  }
  deny(w: World, slot: number, reason: number): void {
    if (reason === Denied.Unlearned) return this.say(w.director.night ? TAKEN : NOT_BACK);
    this.say(reason === Denied.Resource ? `Not enough ${RESOURCE_NAMES[w.hero.classId as keyof typeof RESOURCE_NAMES]}` : slot === Slot.Potion ? 'No draught to drink' : 'Not ready yet');
  }
  say(text: string): void {
    if (this.proc.textContent !== text) this.proc.textContent = text;
    this.proc.classList.add('is-on');
    this.procT = 1.1;
  }

  /** In the camp the skills rest: their pictures lose colour and light. ref: hud-safe-zone. */
  update(w: World, dt: number, camp: boolean): void {
    const h = w.hero;
    const s = w.stats;
    // The bell takes his whole life at once. The band of it would be a globe full of yellow in a picture that turns grey.
    this.life.update(dt, h.hp / s.maxHp, h.barrier / s.maxHp, h.buffs, !w.director.night || h.dead === 0);
    this.resource.update(dt, h.resource / s.maxResource, 0, null);
    this.lifeMeter.update(dt, h.hp, s.maxHp);
    this.resourceMeter.update(dt, h.resource, s.maxResource);
    if (this.procT > 0 && (this.procT -= dt) <= 0) this.proc.classList.remove('is-on');
    if (h.classId !== this.classId) this.setClass(h.classId);
    if (h.skills !== this.skills) this.follow(h.skills, dt);
    for (let i = 0; i < ORDER.length; i++) this.drawSlot(w, i, dt, camp);
    for (let i = 0; i < ROUNDS.length; i++) this.drawRound(w, i, dt);
    this.drawBuffs(w);
    this.drawXp(dt);
  }

  private setClass(classId: number): void {
    this.classId = classId;
    this.resource.setClass(classId);
    this.resourceMeter.name(RESOURCE_NAMES[classId as keyof typeof RESOURCE_NAMES]);
    this.tiles.length = 0;
    for (const slot of ORDER) this.tiles.push(paintTile(SKILLS[classId]![slot]!.id, this.d));
    this.repaint();
  }
  /** What came back while he plays rings like a skill that is ready again. What the bell takes goes out square by square, from the right; for whoever has skipped it, when he wakes. */
  private follow(skills: number, dt: number): void {
    if (dt > 0) for (const slot of ORDER) if (skills & ~this.skills & (1 << slot)) this.ready[slot] = 0;
    if (dt > 0 && (this.skills & ~skills) !== 0) {
      if ((this.outT -= dt) > 0) return;
      this.outT = GO_OUT;
      this.skills = oneLess(this.skills, skills);
    } else this.skills = skills;
    this.paintCaps();
  }
  /** Everything that moves is drawn again in the next frame. */
  private repaint(): void {
    this.keys.fill(-1);
    this.xpKey = -1;
    this.live.clearRect(0, 0, this.live.canvas.width, this.live.canvas.height);
  }

  /** State of one skill in a single number; the picture is drawn again only when it changes. */
  private stateKey(w: World, slot: number, dt: number, usable: boolean): number {
    const h = w.hero;
    const left = h.cooldown[slot]!;
    const max = h.cooldownMax[slot]!;
    const charges = h.charges[slot]!;
    const cooling = left > 0 && max > 0;
    const empty = cooling && charges === 0;
    if (this.cooling[slot] && !empty) this.ready[slot] = 0;
    this.cooling[slot] = empty ? 1 : 0;
    this.pressed[slot] = Math.max(0, this.pressed[slot]! - dt);
    this.ready[slot] = Math.min(FLASH, this.ready[slot]! + dt);
    const mode = empty ? Mode.Cooling : !usable ? Mode.Grey : cooling ? Mode.Charging : Mode.Ready;
    const turn = cooling ? Math.floor((1 - left / max) * WEDGE) : 0;
    const flash = Math.floor((this.ready[slot]! / FLASH) * FLASH_STEPS);
    return ((((mode * 256 + turn) * 256 + (empty ? Math.min(99, Math.ceil(left)) : 0)) * 16 + Math.min(9, charges)) * 32 + flash) * 2 + (this.pressed[slot]! > 0 ? 1 : 0);
  }

  /** How bright the key of a skill glows, 1 to BREATH.steps, FAINT below that, or 0 when no bell asks for it. */
  private call(w: World, slot: number): number {
    if (calledSlot(w) !== slot) return 0;
    if (calledFaintly(w)) return FAINT;
    // One breath a second; for a player who asked for less flashing the light stands still.
    return this.look.flashes < CALM ? BREATH.steps : 1 + Math.round((0.5 + 0.5 * Math.cos(w.time * TAU)) * (BREATH.steps - 1));
  }

  /** Light around what has its middle at (x, y). `call` 0 takes it away, with everything that lies there. */
  private halo(of: HTMLCanvasElement, x: number, y: number, call: number): void {
    const c = this.live;
    const l = Math.round(x - of.width / 2);
    const t = Math.round(y - of.height / 2);
    if (call === 0) {
      c.clearRect(l, t, of.width, of.height);
      return;
    }
    c.globalAlpha = call === FAINT ? BREATH.faint : BREATH.least + ((1 - BREATH.least) * (call - 1)) / (BREATH.steps - 1);
    c.drawImage(of, l, t);
    c.globalAlpha = 1;
  }

  private drawSlot(w: World, i: number, dt: number, camp: boolean): void {
    const slot = ORDER[i]!;
    const h = w.hero;
    if (!(this.skills & (1 << slot))) {
      if (this.keys[i] !== BARE) this.live.drawImage(this.bare!, Math.round(this.x((i - 2.5) * SLOT.pitch - SLOT.w / 2)), Math.round(this.y(SLOT.cy - SLOT.h / 2)));
      this.keys[i] = BARE;
      return;
    }
    // One that is about to go out stays lit until its turn comes.
    const usable = !(h.skills & (1 << slot)) || (!camp && !h.dead && canPay(w, slot));
    const kept = slot === Slot.Basic && this.kept;
    const call = kept ? BREATH.steps : usable ? this.call(w, slot) : 0;
    const key = this.stateKey(w, slot, dt, usable) * 16 + call;
    if (key === this.keys[i]) return;
    this.keys[i] = key;
    const c = this.live;
    const t = this.tiles[i]!;
    const d = this.d;
    const x = Math.round(this.x((i - 2.5) * SLOT.pitch - SLOT.w / 2));
    const y = Math.round(this.y(SLOT.cy - SLOT.h / 2));
    const W = t.ready.width;
    const H = t.ready.height;
    const mx = x + W / 2;
    const my = y + H / 2;
    const around = this.halos!.slots[slot];
    if (around) {
      this.halo(around.key, mx, this.y(KEY.cy), 0);
      this.halo(around.square, mx, my, 0);
    }
    c.clearRect(x, y, W, H);
    const left = h.cooldown[slot]!;
    const empty = left > 0 && h.charges[slot] === 0;
    const turn = left > 0 && h.cooldownMax[slot]! > 0 ? 1 - left / h.cooldownMax[slot]! : 0;
    if (empty) {
      c.drawImage(t.plate, x, y);
      c.save();
      wedge(c, mx, my, W, turn);
      c.drawImage(t.dark, x, y);
      c.restore();
      const secs = Math.ceil(left);
      c.font = `${2.15 * d}px ${FONT.body}`;
      c.textAlign = 'center';
      c.textBaseline = 'alphabetic';
      c.fillStyle = 'rgba(0,0,0,0.75)';
      c.fillText(SMALL[secs]!, mx + 0.08 * d, my + 0.84 * d);
      c.fillStyle = secs <= 3 ? '#e2c878' : '#c8b89a';
      c.fillText(SMALL[secs]!, mx, my + 0.76 * d);
    } else {
      c.drawImage(usable ? t.ready : t.grey, x, y);
      if (left > 0 && usable) hand(c, mx, my, turn, d);
      if (this.pressed[slot]! > 0) {
        c.fillStyle = 'rgba(0,0,0,0.2)';
        c.fillRect(x, y, W, H);
      }
      const flash = this.ready[slot]! / FLASH;
      if (flash < 1) ripple(c, x, y, W, H, flash, d, t.light * this.look.flashes);
    }
    if (around && call > 0) {
      this.halo(around.key, mx, this.y(KEY.cy), call);
      this.halo(around.square, mx, my, call);
    }
    if (h.chargesMax[slot]! > 1) count(c, SMALL[h.charges[slot]!]!, x + W - 0.55 * d, y + H - 0.6 * d, d);
    if (kept) paintRound(c, x + W - 1.15 * d, y + 1.15 * d, 0.62 * d);
  }

  private drawRound(w: World, i: number, dt: number): void {
    const def = ROUNDS[i]!;
    const h = w.hero;
    const slot = def.slot;
    const call = slot < 0 ? 0 : this.call(w, slot);
    const key = slot < 0 ? 0 : (this.stateKey(w, slot, dt, !h.dead) * 32 + h.chargesMax[slot]!) * 16 + call;
    const at = ORDER.length + i;
    if (key === this.keys[at]) return;
    this.keys[at] = key;
    const c = this.live;
    const d = this.d;
    const x = this.x(def.x);
    const y = this.y(def.y);
    const R = (ROUND / 2) * d;
    const disc = this.disc!;
    const box = disc.width / 2;
    c.clearRect(Math.floor(x - box), Math.floor(y - box), disc.width + 1, disc.height + 1);
    if (def === EVADE) this.halo(this.halos!.space, this.x(def.keyX), y, 0);
    const charges = slot < 0 ? 1 : h.charges[slot]!;
    c.drawImage(disc, Math.round(x - box), Math.round(y - box));
    c.globalAlpha = charges > 0 && !h.dead ? 0.92 : 0.3;
    const s = R * 1.78;
    c.drawImage(iconCanvas(def.icon), x - s / 2, y - s / 2, s, s);
    c.globalAlpha = 1;
    if (slot < 0) return;
    if (call > 0) {
      this.halo(this.halos!.space, this.x(def.keyX), y, call);
      this.halo(this.halos!.round, x, y, call);
    }
    const left = h.cooldown[slot]!;
    if (left > 0 && h.cooldownMax[slot]! > 0) {
      const turn = 1 - left / h.cooldownMax[slot]!;
      if (charges === 0) {
        c.save();
        c.beginPath();
        c.arc(x, y, R * 0.8, 0, TAU);
        c.clip();
        wedge(c, x, y, R * 2, turn);
        c.fillStyle = 'rgba(6,8,9,0.62)';
        c.fillRect(x - R, y - R, R * 2, R * 2);
        c.restore();
      } else hand(c, x, y, turn, d);
    }
    const flash = this.ready[slot]! / FLASH;
    if (flash < 1) {
      c.save();
      c.beginPath();
      c.arc(x, y, R * 0.82, 0, TAU);
      c.clip();
      ripple(c, x - R, y - R, R * 2, R * 2, flash, d, this.look.flashes);
      c.restore();
    }
    if (slot === Slot.Potion) count(c, `${charges}/${h.chargesMax[slot]!}`, x + 1.55 * d, y + 2.35 * d, d);
    else if (h.chargesMax[slot]! > 1) count(c, SMALL[charges]!, x + 1.55 * d, y + 1.5 * d, d);
  }

  private drawBuffs(w: World): void {
    const h = w.hero;
    const c = this.live;
    const d = this.d;
    const size = Math.round(BUFF.size * d);
    const from = ORDER.length + ROUNDS.length;
    const y = Math.round(this.y(BUFF.y - BUFF.size / 2));
    let n = 0;
    for (let k = 0; k < BUFF_LOOK.length; k++) {
      const look = BUFF_LOOK[k]!;
      const left = h.buffs[look.id]!;
      if (left <= 0) continue;
      const max = h.buffsMax[look.id]!;
      const gone = max > 0 ? Math.round(clamp01(1 - left / max) * size) : 0;
      const stacks = look.id === BuffId.Fervour ? Math.min(99, h.killStreak) : 0;
      // Seconds before it ends the tile blinks, or only grows dim for a player who asked for less flashing.
      const calm = this.look.flashes < CALM;
      // That of a bell counts the last three seconds, dark for the second half of each.
      const blink = look.light ? (left < 3 && (calm || left % 1 < 0.5) ? 1 : 0) : left < 1.5 && (calm || Math.floor(left * 6) % 2) ? 1 : 0;
      const dead = look.id === BuffId.BellDead ? w.bells.gathered : 0;
      const key = ((k * 512 + gone) * 128 + stacks + dead) * 2 + blink;
      const at = from + n;
      if (key !== this.keys[at]) {
        this.keys[at] = key;
        const x = Math.round(this.x(BUFF.x + n * BUFF.pitch));
        paintBuff(c, x, y, size, look, gone, blink === 1, d);
        if (stacks > 1) count(c, SMALL[stacks]!, x + size - 0.4 * d, y + size - 0.45 * d, d);
        if (dead > 0) paintGathered(c, x, y, size, SMALL[dead]!, dead / BELL.dead.most, look.light!, d);
      }
      n++;
    }
    for (let k = n; k < this.buffCount; k++) {
      this.keys[from + k] = -1;
      c.clearRect(Math.round(this.x(BUFF.x + k * BUFF.pitch)) - 1, y - 1, size + 2, size + 2);
    }
    this.buffCount = n;
  }

  private drawXp(dt: number): void {
    const p = this.api.profile;
    const share = clamp01(p.xp / xpForLevel(p.level));
    // A level up starts over from the left.
    this.xp = this.xp < 0 || share < this.xp - 0.02 ? share : damp(this.xp, share, 8, dt);
    const d = this.d;
    const full = (XP.x1 - XP.x0) * d;
    const fill = Math.round(this.xp * full);
    const key = p.level * 10_000 + fill;
    if (key === this.xpKey) return;
    this.xpKey = key;
    const c = this.live;
    const x = Math.round(this.x(XP.x0));
    const h = Math.max(4, Math.round(XP.h * d));
    const y = Math.round(this.y(XP.y) - h / 2);
    const s = LEVEL.r * d;
    c.clearRect(this.x(LEVEL.x) - s - 2, this.y(LEVEL.y) - s - 2, s * 2 + 4, s * 2 + 4);
    c.clearRect(x, y, full, h);
    if (fill > 0) {
      const g = c.createLinearGradient(0, y, 0, y + h);
      g.addColorStop(0, '#2c7bb2');
      g.addColorStop(0.35, '#1e6294');
      g.addColorStop(1, '#144466');
      c.fillStyle = g;
      c.fillRect(x, y, fill, h);
      const cap = Math.max(2, 0.4 * d);
      const lead = c.createLinearGradient(x + fill - cap * 3, 0, x + fill, 0);
      lead.addColorStop(0, 'rgba(125,180,216,0)');
      lead.addColorStop(0.66, 'rgba(125,180,216,0.5)');
      lead.addColorStop(1, '#a8d6f2');
      c.fillStyle = lead;
      c.fillRect(Math.max(x, x + fill - cap * 3), y, Math.min(fill, cap * 3), h);
    }
    paintDiamond(c, this.x(LEVEL.x), this.y(LEVEL.y), s, String(p.level), d);
  }

  /** Tray, statues and globe rings: everything that never changes. */
  private paintIron(): void {
    const c = this.iron;
    const d = this.d;
    const { x, y } = this;
    c.clearRect(0, 0, c.canvas.width, c.canvas.height);
    // dark straps behind the round buttons run into the key caps
    for (const r of ROUNDS) {
      const from = r.x;
      const to = r.keyX - Math.sign(r.x) * (r.keyW / 2 + 1.1);
      const g = c.createLinearGradient(x(from), 0, x(to), 0);
      g.addColorStop(0, 'rgba(10,14,15,0.95)');
      g.addColorStop(0.7, 'rgba(10,14,15,0.72)');
      g.addColorStop(1, 'rgba(10,14,15,0)');
      c.fillStyle = g;
      c.fillRect(x(Math.min(from, to)), y(r.y - 1.5), Math.abs(to - from) * d, 2.9 * d);
    }
    const ring = paintGlobeRing(d);
    c.save();
    c.shadowColor = 'rgba(0,0,0,0.75)';
    c.shadowBlur = 1.1 * d;
    for (const gx of [-32.5, 32.3]) c.drawImage(ring, Math.round(x(gx) - ring.width / 2), Math.round(y(91.85) - ring.height / 2));
    c.shadowBlur = 0.7 * d;
    c.drawImage(paintRinger(d), Math.round(x(-25.9)), Math.round(y(88.45)));
    c.drawImage(paintHound(d), Math.round(x(17.15)), Math.round(y(88.45)));
    c.restore();
    paintTray(c, x, y, d);
  }

  private paintCaps(): void {
    const c = this.base;
    const { d, x, y } = this;
    c.clearRect(0, 0, c.canvas.width, c.canvas.height);
    c.drawImage(this.iron.canvas, 0, 0);
    const cap = drawCap(this.look);
    for (let i = 0; i < KEYS.length; i++) {
      const cx = x((i - 2.5) * SLOT.pitch);
      const k = KEYS[i]!;
      if (!(this.skills & (1 << ORDER[i]!))) continue;
      const button = this.look.button(k);
      if (button) paintMouse(c, cx, y(KEY.cy), button, d);
      else if (this.look.cap(k)) cap(c, this.look.cap(k).toUpperCase(), cx, y(KEY.cy), this.keyWidth(k) * d, KEY.h * d, d);
    }
    for (const r of ROUNDS) {
      const text = this.look.cap(r.key);
      const button = this.look.button(r.key);
      // As near to its round as a key of one letter.
      if (button) paintMouse(c, x(r.keyX + (Math.sign(r.x) * (r.keyW - KEY.w)) / 2), y(r.y), button, d);
      if (button || !text) continue;
      const w = Math.max(r.keyW, capWidth(text));
      // A wider cap grows away from its button.
      cap(c, text.toUpperCase(), x(r.keyX - (Math.sign(r.x) * (w - r.keyW)) / 2), y(r.y), w * d, (w > 2 ? 2.2 : 2.1) * d, d);
    }
  }
}

/** Clip region from 12 o'clock clockwise by `turn` of a full circle. */
function wedge(c: Ctx, x: number, y: number, r: number, turn: number): void {
  c.beginPath();
  c.moveTo(x, y);
  c.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + turn * TAU);
  c.closePath();
  c.clip();
}

/** White tapered hand of a skill that regains a charge while it can still be used. */
function hand(c: Ctx, x: number, y: number, turn: number, d: number): void {
  c.save();
  c.translate(x, y);
  c.rotate(turn * TAU);
  c.beginPath();
  c.moveTo(-0.17 * d, 0.35 * d);
  c.lineTo(0, -2.05 * d);
  c.lineTo(0.17 * d, 0.35 * d);
  c.closePath();
  c.shadowColor = 'rgba(0,0,0,0.9)';
  c.shadowBlur = 0.3 * d;
  c.fillStyle = '#f2f6f4';
  c.fill();
  c.restore();
}

/** The struck bell: light swells over the icon and two rings run outwards. `t` 0..1. ref: hud-ready-flash. */
function ripple(c: Ctx, x: number, y: number, w: number, h: number, t: number, d: number, light: number): void {
  const swell = clamp01(t / 0.22) * (1 - clamp01((t - 0.45) / 0.55)) ** 1.4;
  if (swell <= 0) return;
  c.save();
  c.beginPath();
  c.rect(x, y, w, h);
  c.clip();
  c.globalCompositeOperation = 'lighter';
  const cx = x + w / 2;
  const cy = y + h / 2;
  const g = c.createRadialGradient(cx, cy, 0, cx, cy, w * 0.75);
  g.addColorStop(0, `rgba(236,211,160,${0.18 * swell * light})`);
  g.addColorStop(0.7, `rgba(214,170,104,${0.12 * swell * light})`);
  g.addColorStop(1, `rgba(196,140,74,${0.08 * swell * light})`);
  c.fillStyle = g;
  c.fillRect(x, y, w, h);
  for (let k = 0; k < 2; k++) {
    const p = t * 1.35 - k * 0.22;
    if (p <= 0 || p >= 1) continue;
    c.strokeStyle = `rgba(255,238,200,${Math.min(1, (1 - p) * 0.58 * light)})`;
    c.lineWidth = (0.5 - 0.3 * p) * d;
    c.beginPath();
    c.arc(cx, cy, (0.4 + p * 3.2) * d, 0, TAU);
    c.stroke();
  }
  c.restore();
}

/** Small number with a dark rim, right-aligned. */
function count(c: Ctx, text: string, right: number, base: number, d: number): void {
  c.font = `bold ${1.8 * d}px ${FONT.body}`;
  c.textAlign = 'right';
  c.textBaseline = 'alphabetic';
  c.lineJoin = 'round';
  c.strokeStyle = 'rgba(8,10,11,0.92)';
  c.lineWidth = 0.42 * d;
  c.strokeText(text, right, base);
  c.fillStyle = '#e8ebe8';
  c.fillText(text, right, base);
}

/** Two arrows that chase each other: this goes on by itself. */
function paintRound(c: Ctx, x: number, y: number, r: number): void {
  c.lineCap = 'butt';
  for (const [colour, line, tip] of [['rgba(8,10,11,0.92)', 0.72, 0.86], [css(KEPT), 0.34, 0.6]] as const) {
    c.strokeStyle = c.fillStyle = colour;
    c.lineWidth = line * r;
    for (const from of [0, Math.PI]) {
      const to = from + 2.2;
      c.beginPath();
      c.arc(x, y, r, from + 0.2, to);
      c.stroke();
      // The head lies along the circle where the line ends.
      const [ex, ey] = [x + Math.cos(to) * r, y + Math.sin(to) * r];
      const [tx, ty] = [-Math.sin(to) * tip * r, Math.cos(to) * tip * r];
      c.beginPath();
      c.moveTo(ex + tx * 1.3, ey + ty * 1.3);
      c.lineTo(ex - ty, ey + tx);
      c.lineTo(ex + ty, ey - tx);
      c.fill();
    }
  }
}

/** Mean luma, inside the frame, of a skill picture whose cooldown plate has the measured #3f2d23. */
const AVERAGE = 115;
function paintTile(id: string, d: number): Tile {
  const w = Math.round(SLOT.w * d);
  const h = Math.round(SLOT.h * d);
  const [low, body, high] = frameTint(id);
  const line = Math.max(1.5, 0.26 * d);
  const ready = makeCanvas(w, h, true);
  ready.imageSmoothingQuality = 'high';
  ready.fillStyle = '#080a0b';
  ready.fillRect(0, 0, w, h);
  ready.drawImage(iconCanvas(id), line * 0.8, line * 0.8, w - line * 1.6, h - line * 1.6);
  // A soft lid keeps the picture calm at the rim, as if set into the metal.
  const lid = ready.createRadialGradient(w / 2, h * 0.46, w * 0.32, w / 2, h / 2, w * 0.74);
  lid.addColorStop(0, 'rgba(0,0,0,0)');
  lid.addColorStop(1, 'rgba(0,0,0,0.5)');
  ready.fillStyle = lid;
  ready.fillRect(0, 0, w, h);
  bevel(ready, 0, 0, w, h, line, low, body, high);

  const from = ready.getImageData(0, 0, w, h);
  const variant = (paint: (luma: number, edge: boolean, out: Uint8ClampedArray, p: number) => void): HTMLCanvasElement => {
    const c = makeCanvas(w, h, true);
    const img = c.createImageData(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const s = from.data;
      paint(s[p]! * 0.3 + s[p + 1]! * 0.59 + s[p + 2]! * 0.11, Math.min(x, y, w - 1 - x, h - 1 - y) < line, img.data, p);
      img.data[p + 3] = 255;
    }
    c.putImageData(img, 0, 0);
    return c.canvas;
  };
  // The bright metal around a dark picture says nothing about the picture.
  const inset = Math.round(w / 8);
  let sum = 0;
  for (let y = inset; y < h - inset; y++) for (let x = inset; x < w - inset; x++) {
    const p = (y * w + x) * 4;
    sum += from.data[p]! * 0.2126 + from.data[p + 1]! * 0.7152 + from.data[p + 2]! * 0.0722;
  }
  const light = Math.max(0.3, Math.min(1.5, sum / ((w - inset * 2) * (h - inset * 2)) / AVERAGE));
  const put = (o: Uint8ClampedArray, p: number, r: number, g: number, b: number): void => {
    o[p] = r;
    o[p + 1] = g;
    o[p + 2] = b;
  };
  return {
    ready: ready.canvas,
    plate: variant((l, edge, o, p) => (edge ? put(o, p, body[0] * 0.36, body[1] * 0.34, body[2] * 0.32) : put(o, p, (50 + l * 0.11) * light, (36 + l * 0.08) * light, (28 + l * 0.06) * light))),
    dark: variant((l, edge, o, p) => (edge ? put(o, p, body[0] * 0.24, body[1] * 0.24, body[2] * 0.24) : put(o, p, 3 * light + l * 0.055, 3 * light + l * 0.05, 4 * light + l * 0.05))),
    grey: variant((l, _edge, o, p) => put(o, p, 6 + l * 0.52, 7 + l * 0.52, 8 + l * 0.53)),
    light,
  };
}

/** Iron with nothing in it, for a skill that the hero lacks: no picture that he could take for one that only rests. */
function paintBare(d: number): HTMLCanvasElement {
  const w = Math.round(SLOT.w * d);
  const h = Math.round(SLOT.h * d);
  const c = makeCanvas(w, h);
  const g = c.createRadialGradient(w / 2, h * 0.4, 0, w / 2, h / 2, w * 0.72);
  g.addColorStop(0, '#151c1e');
  g.addColorStop(1, '#070a0b');
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
  bevel(c, 0, 0, w, h, Math.max(1.5, 0.26 * d), [18, 24, 26], [38, 48, 52], [66, 80, 85]);
  return c.canvas;
}

/** Metal frame lit from the upper left. */
function bevel(c: Ctx, x: number, y: number, w: number, h: number, t: number, low: Rgb, body: Rgb, high: Rgb): void {
  const side = (fill: string, pts: readonly number[]): void => {
    c.fillStyle = fill;
    c.beginPath();
    for (let i = 0; i < pts.length; i += 2) c.lineTo(x + pts[i]!, y + pts[i + 1]!);
    c.closePath();
    c.fill();
  };
  side(css(high), [0, 0, w, 0, w - t, t, t, t]);
  side(css(body), [0, 0, t, t, t, h - t, 0, h]);
  side(css(body), [w, 0, w, h, w - t, h - t, w - t, t]);
  side(css(low), [0, h, t, h - t, w - t, h - t, w, h]);
  c.strokeStyle = 'rgba(4,5,6,0.8)';
  c.lineWidth = Math.max(0.6, t * 0.3);
  c.strokeRect(x + t * 1.1, y + t * 1.1, w - t * 2.2, h - t * 2.2);
}

/** Iron tray: a cell with a stepped tab for every square, a lit upper edge and nails at the ends. */
function paintTray(c: Ctx, x: (v: number) => number, y: (v: number) => number, d: number): void {
  const x0 = x(-TRAY.x);
  const x1 = x(TRAY.x);
  const top = y(TRAY.top);
  const bottom = y(TRAY.bottom);
  const W = x1 - x0;
  c.save();
  c.shadowColor = 'rgba(0,0,0,0.8)';
  c.shadowBlur = 0.9 * d;
  const g = c.createLinearGradient(0, top, 0, bottom);
  g.addColorStop(0, '#223035');
  g.addColorStop(0.05, '#19252a');
  g.addColorStop(0.2, '#131c1f');
  g.addColorStop(1, '#0c1315');
  c.fillStyle = g;
  c.fillRect(x0, top, W, bottom - top);
  c.restore();
  // hammered iron: broken specks of light, nothing that competes with the icons
  for (let i = 0; i < 260; i++) {
    const px = noise2(i * 7.13, 3.7);
    const py = noise2(i * 3.91, 11.2);
    c.fillStyle = i % 3 ? 'rgba(0,0,0,0.16)' : 'rgba(120,150,160,0.07)';
    c.fillRect(x0 + px * W, top + py * (bottom - top), (0.2 + noise2(i, 5) * 1.2) * d, Math.max(1, 0.09 * d));
  }
  const line = Math.max(1, 0.14 * d);
  c.fillStyle = '#46585f';
  c.fillRect(x0, top, W, line);
  c.fillStyle = 'rgba(0,0,0,0.7)';
  c.fillRect(x0, top + line, W, line);
  for (let i = 0; i <= 6; i++) {
    const at = x((i - 3) * SLOT.pitch);
    c.fillStyle = 'rgba(0,0,0,0.75)';
    c.fillRect(at - 0.16 * d, top + line, 0.32 * d, bottom - top);
    c.fillStyle = 'rgba(98,124,132,0.4)';
    c.fillRect(at + 0.16 * d, top + line, Math.max(1, 0.08 * d), bottom - top - line);
    c.fillStyle = 'rgba(98,124,132,0.22)';
    c.fillRect(at - 0.24 * d, top + line, Math.max(1, 0.08 * d), bottom - top - line);
  }
  for (let i = 0; i < 6; i++) {
    const cx = x((i - 2.5) * SLOT.pitch);
    const half = (SLOT.w / 2 + 0.12) * d;
    // stepped tab
    c.fillStyle = 'rgba(4,7,8,0.75)';
    c.fillRect(cx - half, top + 0.42 * d, half * 2, 0.62 * d);
    c.fillStyle = 'rgba(88,112,120,0.5)';
    c.fillRect(cx - half, top + 1.04 * d, half * 2, Math.max(1, 0.09 * d));
    // recess of the icon
    const sy = y(SLOT.cy - SLOT.h / 2) - 0.16 * d;
    c.fillStyle = '#040607';
    c.fillRect(cx - half, sy, half * 2, (SLOT.h + 0.32) * d);
  }
  c.fillStyle = 'rgba(64,82,88,0.75)';
  c.fillRect(x0, bottom - line, W, line);
  c.fillStyle = 'rgba(0,0,0,0.8)';
  c.fillRect(x0 - 0.3 * d, bottom, W + 0.6 * d, line);

  // XP groove with its rail
  const gx = x(XP.x0);
  const gh = Math.max(4, Math.round(XP.h * d));
  const gy = Math.round(y(XP.y) - gh / 2);
  c.fillStyle = '#0a1012';
  c.fillRect(gx - 0.4 * d, gy - 0.22 * d, x(XP.x1) - gx + 0.8 * d, gh + 0.4 * d);
  c.fillStyle = '#010a0a';
  c.fillRect(gx, gy, x(XP.x1) - gx, gh);
  c.fillStyle = '#32474f';
  c.fillRect(gx - 0.4 * d, gy - 0.22 * d, x(XP.x1) - gx + 0.8 * d, Math.max(1, 0.12 * d));

  // coffin nails close the ends
  const r = new Relief(6, 4, d);
  r.nail(0.4, 2.3, 4.9, 0.75, 0.75, 0.2).nail(1.5, 1.6, 2.6, 0.1, 0.42, 0.2);
  c.drawImage(r.render(0.2, HUD_LIGHT), x(XP.x1 - 1.6), y(XP.y - 2.1));
  const f = new Relief(3, 3, d);
  f.nail(1.7, 0.2, 1.2, 2.7, 0.7, 0.2);
  const spike = f.render(0.2, HUD_LIGHT);
  c.drawImage(spike, x(-TRAY.x - 1.5), y(TRAY.bottom - 0.9));
  c.save();
  c.translate(x(TRAY.x + 1.5), y(TRAY.bottom - 0.9));
  c.scale(-1, 1);
  c.drawImage(spike, 0, 0);
  c.restore();
}

/** Dark disc in a thin iron rim with eight small nails. */
function paintDisc(d: number): HTMLCanvasElement {
  const S = ROUND + 1.4;
  const m = S / 2;
  const R = ROUND / 2;
  const r = new Relief(S, S, d);
  r.ring(m, m, 0, R * 0.92, R * 0.92, 0.2, 'iron').ring(m, m, 0, R * 0.78, R * 0.78, 0.08, 'iron');
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU + TAU / 16;
    r.nail(m + Math.sin(a) * R * 0.9, m - Math.cos(a) * R * 0.9, m + Math.sin(a) * (R + 0.46), m - Math.cos(a) * (R + 0.46), 0.3, 0);
  }
  const rim = r.render(0.2, HUD_LIGHT);
  const c = makeCanvas(rim.width, rim.height);
  c.shadowColor = 'rgba(0,0,0,0.8)';
  c.shadowBlur = 0.5 * d;
  const g = c.createRadialGradient(m * d, m * d * 0.8, 0, m * d, m * d, R * d);
  g.addColorStop(0, '#24322f');
  g.addColorStop(0.6, '#18211f');
  g.addColorStop(1, '#0a0e0f');
  c.fillStyle = g;
  c.beginPath();
  c.arc(m * d, m * d, R * 0.92 * d, 0, TAU);
  c.fill();
  c.drawImage(rim, 0, 0);
  return c.canvas;
}

function paintBuff(c: Ctx, x: number, y: number, s: number, { icon, harm, light }: BuffLook, gone: number, blink: boolean, d: number): void {
  c.clearRect(x, y, s, s);
  c.fillStyle = '#050606';
  c.fillRect(x, y, s, s);
  c.globalAlpha = blink ? 0.45 : 1;
  const m = 0.24 * d;
  c.drawImage(iconCanvas(icon), x + m, y + m, s - m * 2, s - m * 2);
  c.globalAlpha = 1;
  if (gone > 0) {
    c.fillStyle = 'rgba(66,34,14,0.72)';
    c.fillRect(x, y, s, gone);
    c.fillStyle = 'rgba(214,130,58,0.65)';
    c.fillRect(x, y + gone - Math.max(1, 0.1 * d), s, Math.max(1, 0.1 * d));
  }
  const line = Math.max(1.5, 0.22 * d);
  const edge = light ?? (harm ? '#a02ab0' : '#3f9a2c');
  c.strokeStyle = 'rgba(0,0,0,0.8)';
  c.lineWidth = line * 1.6;
  c.strokeRect(x + line, y + line, s - line * 2, s - line * 2);
  c.strokeStyle = edge;
  c.lineWidth = line;
  c.strokeRect(x + line / 2, y + line / 2, s - line, s - line);
  // mark at the foot: points up for a boon, down for a harm
  c.fillStyle = edge;
  c.beginPath();
  const w = 0.55 * d;
  const base = y + s - line;
  c.moveTo(x + s / 2 - w, harm ? base - w : base);
  c.lineTo(x + s / 2 + w, harm ? base - w : base);
  c.lineTo(x + s / 2, harm ? base : base - w * 1.2);
  c.fill();
}

/** How many of the dead he has gathered, over the picture of the bell: one large number, and under it how full that is. With all of them the plate itself is bright. */
function paintGathered(c: Ctx, x: number, y: number, s: number, dead: string, full: number, light: string, d: number): void {
  const m = 0.26 * d;
  c.fillStyle = full < 1 ? 'rgba(4,5,6,0.78)' : light;
  c.fillRect(x + m, y + m, s - m * 2, s - m * 2);
  c.font = `bold ${2.7 * d}px ${FONT.body}`;
  c.textAlign = 'center';
  c.textBaseline = 'alphabetic';
  c.fillStyle = full < 1 ? light : '#0c0b09';
  c.fillText(dead, x + s / 2, y + 2.4 * d);
  const h = 0.46 * d;
  c.fillStyle = 'rgba(0,0,0,0.85)';
  c.fillRect(x + m, y + s - m - h, s - m * 2, h);
  c.fillStyle = light;
  c.fillRect(x + m, y + s - m - h, (s - m * 2) * full, h);
}

/** Light around a plate of w x h units with corners of radius r: a bright rim on its edge that fades `reach` units outwards. */
function paintHalo(w: number, h: number, r: number, reach: number, light: Rgb, d: number): HTMLCanvasElement {
  const c = makeCanvas(Math.round((w + reach * 2) * d), Math.round((h + reach * 2) * d));
  const plate = (out: number): void => {
    c.beginPath();
    c.roundRect((reach - out) * d, (reach - out) * d, (w + out * 2) * d, (h + out * 2) * d, Math.max(0, r + out) * d);
    c.fill();
  };
  const steps = 5;
  c.fillStyle = css(light, 0.3);
  for (let i = 0; i < steps; i++) plate(reach * (1 - i / steps));
  const [red, green, blue] = light;
  c.fillStyle = css([red + (255 - red) * 0.4, green + (255 - green) * 0.4, blue + (255 - blue) * 0.4]);
  plate(0.06);
  c.globalCompositeOperation = 'destination-out';
  plate(-0.2);
  return c.canvas;
}

function paintDiamond(c: Ctx, x: number, y: number, r: number, text: string, d: number): void {
  const path = (k: number): void => {
    c.beginPath();
    c.moveTo(x, y - r * k);
    c.lineTo(x + r * k, y);
    c.lineTo(x, y + r * k);
    c.lineTo(x - r * k, y);
    c.closePath();
  };
  path(1);
  c.fillStyle = '#0b1217';
  c.fill();
  path(0.86);
  const g = c.createLinearGradient(x - r, y - r, x + r, y + r);
  g.addColorStop(0, '#37658c');
  g.addColorStop(0.5, '#264a6b');
  g.addColorStop(1, '#172a3c');
  c.fillStyle = g;
  c.fill();
  c.strokeStyle = 'rgba(134,178,208,0.75)';
  c.lineWidth = Math.max(0.8, 0.1 * d);
  c.beginPath();
  c.moveTo(x - r * 0.84, y);
  c.lineTo(x, y - r * 0.84);
  c.lineTo(x + r * 0.84, y);
  c.stroke();
  c.font = `600 ${1.42 * d}px 'Gill Sans', Seravek, 'Gill Sans Nova', 'Trebuchet MS', sans-serif`;
  c.textAlign = 'center';
  c.textBaseline = 'alphabetic';
  c.fillStyle = 'rgba(4,10,16,0.8)';
  c.fillText(text, x + 0.08 * d, y + 0.56 * d);
  c.fillStyle = '#b4d4ea';
  c.fillText(text, x, y + 0.48 * d);
}
