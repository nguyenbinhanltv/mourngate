import type { LevelDef } from '@/contracts/level';
import type { DailyDescent, GameApi, GameSettings, ItemRef, PanelId, RunOptions, RunSummary } from './api';
import { InputLayer, type Hotkey } from './core/input';
import { walkable } from './core/keys';
import { Loop } from './core/loop';
import { nextFrame } from './core/next-frame';
import type { Print } from './core/pad-print';
import { Rng } from './core/rng';
import { giveHelp, paceOf } from './help';
import { createWorld } from './sim/create';
import type { Count } from './count';
import { createDirector } from './sim/director';
import { changeClass, resetHero, respawnHero } from './sim/hero';
import { layDown } from './sim/loot';
import { arm, createNight, isDecided, isOver, leaveNight, mayLeave, wakeFrom } from './sim/night';
import { idleWorld, stepWorld } from './sim/step';
import { HERO } from './sim/tuning';
import { giveAll } from './sim/waking';
import { createInput, type HeroInput, type World } from './sim/world';
import { openYard } from './sim/yard';
import * as craft from './systems/crafting';
import { afflictionsOf, dailyBest, dailyReward, dailySeed } from './systems/daily';
import type { Mark } from './systems/mark';
import { generateDungeon } from './systems/dungeon-gen';
import type { EquipSlotT, Item, Profile } from './systems/items';
import { buildArena } from './systems/levels/arena';
import { buildMourngate } from './systems/levels/mourngate';
import { buildYard } from './systems/levels/yard';
import * as paragon from './systems/paragon';
import * as prof from './systems/profile';
import { clearSave, loadProfile, saveProfile } from './systems/save';
import * as tree from './systems/skill-tree';
import { createStats, type HeroStats } from './systems/stats';
import { computeStats } from './systems/stats-compute';
import { FULL, UNSEEN, WAKING } from './systems/strength';
import { applyDifficulty } from './systems/tiers';
import { Changed, localDay, RunRules } from './run-rules';
import { castOf, Views } from './views';

/** Seconds between two saves while something keeps changing. */
const SAVE_EVERY = 4;
/** Drives the hero instead of the player: demo, soak test, browser checks. */
export type Autopilot = (w: World, out: HeroInput, dt: number) => void;

const HOT_PANEL: Readonly<Partial<Record<Hotkey, PanelId>>> = { character: 'character', skills: 'skills', paragon: 'paragon', help: 'help', escape: 'pause' };
const STATION_PANEL: Readonly<Record<string, PanelId>> = { smith: 'smith', stash: 'stash', waypoint: 'waypoint' };
/** Pages of a menu: closing one leads back to the menu it was opened from. */
const isSheet = (id: PanelId | null): boolean => id === 'settings' || id === 'help';
/** Seeds of runs nobody named. Everything after the seed is deterministic. */
const newSeed = (): number => (Math.random() * 0x7fffffff) | 0;
/** So often another undervault is drawn while its contract is of the same kind as the last one. */
const REDRAWS = 2;

/** Milliseconds: a hand that lies on the mouse while the other holds a stick would change the signs in every frame. */
const HAND_REST = 400;

/** A frame that took longer, in seconds, was no frame: the page was hidden, or something was loaded. */
const NO_FRAME = 0.5;
/** Seconds of play that `fps` looks back. */
const FPS_OVER = 5;

/** Wires simulation, views, panels and the saved profile together. The only place that writes to all of them. */
export class Game implements GameApi {
  version = 0;
  profile: Profile = loadProfile();
  readonly stats: HeroStats = createStats();
  world: World | null = null;
  /** The campaign that a new hero will wake in. While it waits here, `world` is the night before. */
  private after: World | null = null;
  panel: PanelId | null = null;
  run: RunOptions | null = null;
  summary: RunSummary | null = null;
  mark: Mark | null = null;
  loading = 0;
  backend: GameApi['backend'] = 'pending';
  onPad = false;
  /** What the browser says about the gamepad. */
  private found: Print = 'xbox';
  get print(): Print {
    const { padPrint } = this.profile.settings;
    return padPrint === 'auto' ? this.found : padPrint;
  }
  private frameTime = 1 / 60;
  get fps(): number { return 1 / this.frameTime; }
  /** When he last changed between mouse and gamepad. */
  private handAt = -HAND_REST;

  views!: Views;
  /** Slow motion of the debug tools; panels pause on top of it. */
  speed = 1;
  autopilot: Autopilot | null = null;
  /** Milliseconds the fixed steps of the last frame took. */
  simMs = 0;
  /** Counts what a visit reaches; null where nobody is counted. */
  count: Count | null = null;
  /** Runs after every frame: debug overlay, browser checks. */
  onFrame: ((dt: number) => void) | null = null;
  /** The graphics device is gone, and the game stands still for good: only a new page brings the picture back. */
  onLost: (() => void) | null = null;
  /** The game cannot go on, because a file that it needs now did not come. */
  onFail: ((why: unknown) => void) | null = null;

  private rules: RunRules | null = null;
  private readonly subs = new Set<() => void>();
  private readonly loop: Loop;
  private input!: InputLayer;
  private readonly intent = createInput();
  private readonly rng = new Rng(newSeed());
  private last = 0;
  private dirty = false;
  private saveT = 0;
  private busy = false;
  private halted = false;
  /** The menu that the open sheet belongs to. */
  private back: PanelId | null = null;
  private leaving = false;
  private readonly stop = new AbortController();
  readonly debugKeys = new Set<() => void>();

  constructor() {
    computeStats(this.profile, this.stats);
    this.loop = new Loop({ step: (dt) => this.step(dt), frame: (alpha, dt) => this.frame(alpha, dt), timeScale: () => this.timeScale() });
  }

  async start(canvas: HTMLCanvasElement, hudRoot: HTMLElement, forceWebGL: boolean): Promise<void> {
    this.views = await Views.create(canvas, hudRoot, this, forceWebGL, (v) => this.progress(v), () => this.halt());
    const { stage, hud } = this.views;
    this.backend = stage.backend;
    this.input = new InputLayer({
      cam: stage.cam,
      world: () => this.world,
      blocked: () => this.blocked,
      wasd: () => this.profile.settings.wasd,
      keys: () => this.profile.settings.keys,
      mouse: () => this.profile.settings.mouse,
      buttons: () => this.profile.settings.pad,
      playing: () => this.world !== null && !this.atTitle,
      keeps: () => this.profile.settings,
      named: () => hud.cursor,
      hotkey: (k) => this.hotkey(k),
    }, canvas);
    const o = { signal: this.stop.signal };
    const fit = (): void => stage.resize(innerWidth, innerHeight);
    addEventListener('resize', fit, o);
    fit();
    addEventListener('pagehide', () => this.keep(), o);
    document.addEventListener('visibilitychange', () => document.hidden && this.save(), o);
    this.views.settings(this.profile.settings);
    await this.build({ kind: 'campaign', tier: Math.min(this.profile.tier, this.profile.tierUnlocked) }, 0.62);
    this.openPanel('title');
    this.last = performance.now();
    stage.renderer.setAnimationLoop(() => this.tick());
  }

  // ----------------------------------------------------------------------------------------------------------- frame

  private get blocked(): boolean {
    return this.panel !== null || this.summary !== null || this.loading < 1 || this.world === null;
  }

  private timeScale(): number {
    if (this.busy || !this.world || this.loading < 1) return 0;
    if (this.summary) return 0;
    // A run that has begun holds still behind the title; after death the world goes on.
    if (this.atTitle) return this.world.run.time > 0 ? 0 : this.speed;
    return this.panel === null || this.panel === 'death' ? this.speed * paceOf(this.profile.settings, this.onDaily) : 0;
  }

  private get onDaily(): boolean {
    return this.run?.daily !== undefined;
  }

  /** The title or one of its sheets is open. */
  private get atTitle(): boolean {
    return this.panel === 'title' || (this.back === 'title' && isSheet(this.panel));
  }

  private tick(): void {
    const now = performance.now();
    const dt = (now - this.last) / 1000;
    this.last = now;
    if (this.busy || this.halted || !this.world) return;
    if (!this.blocked && dt < NO_FRAME) this.frameTime += (dt - this.frameTime) * (dt / FPS_OVER);
    if (this.views.lacksFoe(this.world)) void this.awaitFoe(this.world);
    else this.advance(dt);
  }

  /** On a slow line a hero can reach an enemy before its model does: then the world waits behind the loading screen. */
  private async awaitFoe(w: World): Promise<void> {
    this.busy = true;
    this.progress(0.5);
    await this.warm(w, this.views.foes(w)).catch((e: unknown) => this.fail(e));
  }

  /** The loading screen stays, and somebody else says why. */
  private fail(why: unknown): void {
    if (!this.onFail) throw why;
    this.onFail(why);
  }

  /** The last step behind the loading screen. */
  private async warm(w: World, foes: readonly number[]): Promise<void> {
    await this.views.warm(w, foes);
    this.last = performance.now();
    this.busy = false;
    this.loading = 1;
    this.notify();
  }

  private halt(): void {
    this.halted = true;
    this.keep();
    this.views?.audio.dispose();
    this.onLost?.();
  }

  /** One displayed frame of `dt` seconds; browser checks call it with their own clock. */
  advance(dt: number): void {
    const w = this.world!;
    w.timeScale = this.timeScale();
    w.debug.freezeAi = this.frozen;
    w.view.narrow = this.views.stage.cam.narrow;
    w.view.near = this.views.stage.cam.near;
    // Their models come while he reads the title. Nobody without one may climb out.
    if (w.director.night) w.director.night.bodies = this.views.bodies;
    this.input.poll(this.intent);
    giveHelp(w, this.profile.settings, this.onDaily, this.input.mode === 'pad');
    const now = performance.now();
    if (this.onPad !== (this.input.mode === 'pad') && now - this.handAt > HAND_REST) {
      this.onPad = !this.onPad;
      this.handAt = now;
      this.notify();
    }
    if (this.found !== this.input.print) {
      this.found = this.input.print;
      this.notify();
    }
    this.simMs = 0;
    this.loop.advance(dt);
  }
  /** Debug: enemies stand still. */
  frozen = false;

  private step(dt: number): void {
    const w = this.world!;
    const t0 = performance.now();
    if (this.autopilot && !this.blocked) this.autopilot(w, this.intent, dt);
    if (this.atTitle) idleWorld(w, dt);
    else stepWorld(w, this.intent, dt);
    this.input.consume(this.intent);
    this.simMs += performance.now() - t0;
  }

  private frame(alpha: number, dt: number): void {
    const w = this.world!;
    const rules = this.rules!;
    if (this.after) this.watchNight(w);
    else {
      const changed = rules.settle();
      if (changed) this.changed((changed & Changed.Stats) !== 0);
      this.useStation(w, rules);
      this.watchRun(w, rules, dt);
    }
    this.views.frame(w, alpha, dt, w.timeScale, this.atTitle);
    rules.sweep();
    if (!this.atTitle) this.count?.frame(w, this.blocked ? 0 : dt);
    w.events.clear();
    if (this.dirty && (this.saveT -= dt) <= 0) this.save();
    if (this.after && isOver(w.director.night!)) this.wakeUp(w, this.after);
    this.onFrame?.(dt);
  }

  /** None of it counts for the run, and no smith works before the door. Only that it has been is written down, as soon as nothing can change it any more. */
  private watchNight(w: World): void {
    const p = this.profile;
    w.hero.atStation = -1;
    if (p.strength !== UNSEEN || !isDecided(w.director.night!)) return;
    p.strength = WAKING;
    this.save();
  }
  /** The picture is black. Nothing has to be built: both worlds stand in the same place. */
  private wakeUp(night: World, w: World): void {
    this.after = null;
    this.world = w;
    wakeFrom(night, w);
    this.views.change(w);
    this.notify();
  }

  private useStation(w: World, rules: RunRules): void {
    const i = w.hero.atStation;
    if (i < 0) return;
    w.hero.atStation = -1;
    const { kind } = w.level.stations[i]!;
    const panel = STATION_PANEL[kind];
    if (panel) this.openPanel(panel);
    else if (kind === 'exit') this.leaving = w.director.victory > 0;
    else if (rules.useStation(i)) this.views.level!.setStation(i, true);
  }

  private exitLit = false;
  private watchRun(w: World, rules: RunRules, dt: number): void {
    const h = w.hero;
    if (w.director.victory && !this.exitLit) {
      this.exitLit = true;
      w.level.stations.forEach((s, i) => { if (s.kind === 'exit') this.views.level!.setStation(i, true); });
    }
    if (h.dead && this.panel === null && !w.director.over && h.stateT >= HERO.respawnTime + 0.5) this.openPanel('death');
    if (this.summary || this.atTitle) return;
    const end = rules.ending(dt * w.timeScale, this.leaving);
    if (!end) return;
    this.leaving = false;
    this.summary = end;
    this.panel = null;
    this.changed(true);
    this.save();
  }

  // ------------------------------------------------------------------------------------------------------------ runs

  async startRun(opts: RunOptions): Promise<void> {
    if (this.busy) return;
    const p = this.profile;
    // The title stands in front of the campaign: nothing to load.
    const here = this.run?.kind === 'campaign' && opts.kind === 'campaign' && this.run.tier === opts.tier && this.panel === 'title' && !this.summary;
    if (here) {
      this.openPanel(null);
      return;
    }
    this.rules?.leave();
    p.tier = opts.tier;
    // For good: nobody runs against a clock or a friend with half a hero.
    if (opts.kind !== 'campaign') p.strength = FULL;
    this.summary = null;
    this.panel = null;
    try {
      await this.build(opts, 0);
    } catch (e) {
      return this.fail(e);
    }
    this.save();
  }

  /** Builds level and world, then compiles everything they need behind the loading screen. */
  private async build(opts: RunOptions, from: number): Promise<void> {
    this.busy = true;
    this.progress(Math.min(0.99, from));
    await nextFrame();
    const { seed, level } = this.draw(opts);
    await this.views.furnish(level);
    const affixes = opts.kind === 'dungeon' ? afflictionsOf(seed, opts.tier) : 0;
    this.progress(from + (1 - from) * 0.25);
    await nextFrame();
    const p = this.profile;
    computeStats(p, this.stats);
    const w = createWorld(level, this.stats, seed);
    if (opts.kind !== 'campaign') w.director = createDirector(level, opts.kind);
    w.hero.classId = p.classId;
    applyDifficulty(w.tier, opts.tier, p.level, affixes);
    resetHero(w);
    if (opts.kind === 'yard') openYard(w);
    this.run = opts;
    this.rules = new RunRules(w, p, opts);
    this.leaving = this.exitLit = false;
    const first = opts.kind === 'campaign' && p.strength === UNSEEN;
    this.after = first ? w : null;
    const begins = first ? createNight(level, this.stats, p.classId, newSeed()) : w;
    if (first) applyDifficulty(begins.tier, opts.tier, p.level, 0);
    this.world = begins;
    this.views.enter(level, begins);
    this.views.wear(p.equipped[p.classId]!);
    this.progress(from + (1 - from) * 0.45);
    await nextFrame();
    await this.warm(begins, castOf(opts.kind, level));
  }

  /** The place of a run. Where nobody has named a seed the ringers rather ask for something else than the last time. */
  private draw(opts: RunOptions): { seed: number; level: LevelDef } {
    const named = opts.daily ? dailySeed(opts.daily, opts.tier) : opts.seed;
    let seed = named ?? newSeed();
    let level = this.level(opts, seed);
    for (let k = 0; k < REDRAWS && named === undefined && level.contract && level.contract.kind === this.lastContract; k++) {
      seed = newSeed();
      level = this.level(opts, seed);
    }
    if (level.contract) this.lastContract = level.contract.kind;
    return { seed, level };
  }
  /** ContractKind of the last undervault, -1 = none since the page was opened. */
  private lastContract = -1;

  private level(opts: RunOptions, seed: number): LevelDef {
    switch (opts.kind) {
      case 'campaign': return buildMourngate();
      case 'dungeon': return generateDungeon(seed, opts.tier);
      case 'bossrush': return buildArena('boss', { boss: true, seed });
      case 'waves': return buildArena(seed % 2 ? 'snow' : 'crypt', { seed });
      case 'yard': return buildYard();
    }
  }

  setMark(mark: Mark | null): void {
    this.mark = mark;
    this.notify();
  }

  daily(tier: number): DailyDescent {
    const day = localDay();
    const seed = dailySeed(day, tier);
    const best = dailyBest(this.profile, day, tier);
    return { day, seed, afflictions: afflictionsOf(seed, tier), best, reward: best > 0 ? null : dailyReward(tier) };
  }

  respawn(): void {
    const w = this.world;
    if (!w || this.after || !respawnHero(w)) return;
    this.openPanel(null);
  }

  skipNight(): void {
    const w = this.world;
    if (!w?.director.night || this.atTitle || !mayLeave(w.director.night)) return;
    leaveNight(w);
    this.count?.note('waking', 'skipped');
  }

  leaveRun(): void {
    void this.startRun({ kind: 'campaign', tier: this.run?.tier ?? this.profile.tier });
  }

  beginTrial(seven?: boolean): void {
    const y = this.world?.yard;
    if (!y?.open) return;
    if (seven !== undefined) y.wanted = seven ? 1 : 0;
    y.due = 1;
  }

  // ---------------------------------------------------------------------------------------------------------- panels

  private hotkey(k: Hotkey): void {
    if (k === 'debug') return this.debugKeys.forEach((f) => f());
    const { hud } = this.views;
    if (k === 'labels-on' || k === 'labels-off') return hud.setLabels(k === 'labels-on');
    if (k === 'attack-on' || k === 'attack-off') return hud.setAttack(k === 'attack-on');
    if (this.loading < 1) return;
    if (this.summary || this.panel === 'title' || this.panel === 'death') return;
    if (isSheet(this.panel)) {
      if (k === 'escape' || (k === 'help' && this.panel === 'help')) return this.openPanel(this.back);
      if (k !== 'help' && this.atTitle) return;
    }
    // Half a minute without a page to read. Who wants to leave leaves for good.
    if (this.after && !this.atTitle) return void (k === 'escape' && this.skipNight());
    if (k === 'map') return void (this.panel === null && hud.toggleMap());
    const id = HOT_PANEL[k];
    if (!id) return;
    if (k === 'escape' && this.panel === null && hud.toggleMap(false)) return;
    this.togglePanel(id);
  }

  openPanel(id: PanelId | null): void {
    if (!isSheet(this.panel)) this.back = this.panel === 'title' || this.panel === 'pause' ? this.panel : null;
    this.panel = id;
    if (id === 'title' && this.dirty) this.save();
    this.notify();
  }
  togglePanel(id: PanelId): void {
    if (this.after && !this.atTitle) return;
    this.openPanel(this.panel === id ? null : id);
  }

  subscribe(cb: () => void): () => void {
    this.subs.add(cb);
    return () => void this.subs.delete(cb);
  }
  private notify(): void {
    this.version++;
    const playing = this.loading >= 1 && !this.atTitle && !this.summary;
    this.views?.hud.setVisible(playing);
    for (const cb of this.subs) cb();
  }
  private progress(v: number): void {
    this.loading = v;
    this.notify();
  }

  // --------------------------------------------------------------------------------------------------------- profile

  /** After any change of the profile. `stats` = gear, skills, level, class or tier changed. */
  changed(stats = true): void {
    const p = this.profile;
    const w = this.after ?? this.world;
    if (stats) {
      computeStats(p, this.stats);
      if (w && this.run) {
        applyDifficulty(w.tier, this.run.tier, p.level, w.tier.affixes);
        w.hero.hp = Math.min(w.hero.hp, this.stats.maxHp);
      }
      if (this.after) arm(this.world!, this.stats, p.classId);
      this.views?.wear(p.equipped[p.classId]!);
    }
    this.rules?.refreshBag();
    if (!this.dirty) this.saveT = SAVE_EVERY;
    this.dirty = true;
    this.notify();
  }

  save(): void {
    this.dirty = false;
    saveProfile(this.profile);
  }
  /** Before the page goes: the run so far belongs to the history. */
  private keep(): void {
    this.rules?.leave();
    this.save();
  }

  /** Runs an item or build command: sound, stats and save on success, a refusal otherwise. */
  private command(ok: boolean, cue: string, stats = true): boolean {
    this.playUi(ok ? cue : 'ui.denied');
    if (ok) this.changed(stats);
    return ok;
  }

  equip(index: number): boolean {
    const before = this.stats.set;
    const ok = this.command(prof.equipItem(this.profile, index), 'ui.equip');
    if (this.stats.set >= 0 && this.stats.set !== before) this.playUi('ui.shrine');
    return ok;
  }
  unequip(slot: EquipSlotT): boolean { return this.command(prof.unequipItem(this.profile, slot), 'ui.unequip'); }
  drop(index: number): boolean {
    const w = this.world;
    if (!w || w.hero.dead) return this.command(false, 'ui.move');
    const it = prof.takeItem(this.profile, index);
    const down = it !== null && layDown(w, it) >= 0;
    // No room on the ground: it stays where it was.
    if (it && !down) this.profile.inventory[index] = it;
    return this.command(down, 'ui.move', false);
  }
  sort(): void {
    prof.sortItems(this.profile.inventory);
    this.command(true, 'ui.move', false);
  }
  toggleLock(ref: ItemRef): void { this.command(prof.toggleLock(this.profile, ref), 'ui.click', false); }
  toStash(index: number): boolean { return this.command(prof.moveToStash(this.profile, index), 'ui.move', false); }
  fromStash(index: number): boolean { return this.command(prof.moveFromStash(this.profile, index), 'ui.move', false); }

  salvage(index: number): boolean { return this.command(craft.salvageItem(this.profile, index), 'ui.salvage', false); }
  salvageAll(maxRarity: number): number {
    const n = craft.salvageAll(this.profile, maxRarity);
    this.command(n > 0, 'ui.salvage', false);
    return n;
  }
  rerollCost(item: Item): craft.CraftCost { return craft.rerollCost(item); }
  reroll(ref: ItemRef, affixIndex: number): boolean { return this.command(craft.rerollAffix(this.profile, ref, affixIndex, this.rng), 'ui.reroll'); }
  upgradeCost(item: Item): craft.CraftCost { return craft.upgradeCost(item); }
  upgrade(ref: ItemRef): boolean { return this.command(craft.upgradeItem(this.profile, ref), 'ui.upgrade'); }
  enshrineCost(item: Item): craft.CraftCost { return craft.enshrineCost(item); }
  enshrine(ref: ItemRef, power: number): boolean { return this.command(craft.enshrine(this.profile, ref, power), 'ui.reroll'); }
  setLootFilter(minRarity: number): void {
    prof.setLootFilter(this.profile, minRarity);
    this.changed(false);
  }

  allocateSkill(nodeId: string): boolean { return this.command(tree.allocateSkill(this.profile, nodeId), 'ui.skill'); }
  refundSkill(nodeId: string): boolean { return this.command(tree.refundSkill(this.profile, nodeId), 'ui.unequip'); }
  resetSkills(): void {
    tree.resetSkills(this.profile);
    this.command(true, 'ui.unequip');
  }
  allocateParagon(cell: number): boolean { return this.command(paragon.allocateParagon(this.profile, cell), 'ui.skill'); }
  resetParagon(): void {
    paragon.resetParagon(this.profile);
    this.command(true, 'ui.unequip');
  }

  selectClass(classId: number): void {
    const w = this.after ?? this.world;
    const life = w ? w.hero.hp / Math.max(1, w.stats.maxHp) : 1;
    const resource = w ? w.hero.resource / Math.max(1, w.stats.maxResource) : 1;
    if (!prof.selectClass(this.profile, classId)) return;
    this.changed();
    if (!w) return;
    if (w.run.time > 0) return changeClass(w, classId, life, resource);
    w.hero.classId = classId;
    // The body of ash that lies there from the start is his own.
    if (w.director.mode === 'campaign') w.fallen.classId = classId;
    resetHero(w);
  }

  takeStrength(): void {
    const { profile, world } = this;
    if (profile.strength === FULL) return;
    this.count?.note('waking', 'taken');
    profile.strength = FULL;
    if (world) giveAll(world);
    this.command(true, 'ui.skill', false);
    this.save();
  }

  setSettings(patch: Partial<GameSettings>): void {
    const { settings } = this.profile;
    Object.assign(settings, patch);
    settings.mouse = walkable(settings.mouse, settings.wasd);
    this.views.settings(this.profile.settings);
    this.changed(false);
  }

  resetSave(): void {
    clearSave();
    this.loadSave(prof.newcomer());
  }
  loadSave(profile: Profile): void {
    // How the game looks, sounds and is played belongs to the person, not to the heroes.
    profile.settings = this.profile.settings;
    this.profile = profile;
    this.save();
    this.run = null;
    this.views.settings(this.profile.settings);
    void this.build({ kind: 'campaign', tier: profile.tier }, 0).then(() => this.openPanel('title'), (e: unknown) => this.fail(e));
  }

  playUi(cue: string): void {
    this.views?.audio.play(cue);
  }

  dispose(): void {
    this.stop.abort();
    this.input.dispose();
    this.views.stage.renderer.setAnimationLoop(null);
    this.views.dispose();
  }
}
