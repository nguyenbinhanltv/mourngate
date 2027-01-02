import type { LevelDef } from '@/contracts/level';
import type { GameApi, GameSettings, Place } from './api';
import { createAudio, type AudioEngine } from './audio/engine';
import { Ev } from './core/events';
import { ENEMY_ASSET, EnemyType, Life, Tier } from './core/ids';
import { clamp01, damp, lerp } from './core/math';
import { createActors, type ActorsView } from './render/actors';
import { CAMERA } from './render/camera';
import { loadActorAssets, type ActorAssets } from './render/character-loader';
import { DecalRing } from './render/decals';
import { loadKit, type Kit } from './render/kit-loader';
import { createLevelView, piecesOf } from './render/level-view';
import { createStage, type StageHandle } from './render/stage';
import { createTelegraphs, type Telegraphs } from './render/telegraphs';
import type { LevelView } from './render/types';
import { U } from './render/uniforms';
import { createWaxView, type WaxView } from './render/wax-view';
import { createWeather, type Weather } from './render/weather';
import { darkness } from './sim/night';
import { ENEMIES } from './sim/tuning';
import type { World } from './sim/world';
import { EquipSlot, type Item } from './systems/items';
import { createHud, type Hud } from './ui/hud';
import { createVfx, type VfxSystem } from './vfx/system';

/** Life share below which the screen edges close in. */
const LOW_LIFE = 0.35;
/** The camera moves closer near a smith or stash, and steps back for a fight with an elite. */
const CAMP_REACH = 9;
const ELITE_REACH = 13;
/** How far beside the picture somebody is about to come into it, as a share of its half: he walks, and the camera steps back for the strong. */
const BESIDE = 0.35;

/** How hard the camera shakes with each stroke of the bell in the night, by CAMERA.shakeAmp. The one from far away does not shake it. */
const TOLL_SHAKE = [0, 2, 3, 4] as const;
/** Seconds until the dark of the night has lifted from the morning. */
const DAWN = 0.5;
const ALL_TYPES = ENEMY_ASSET.map((_, t) => t);

const COMMON = [EnemyType.Husk, EnemyType.Votary, EnemyType.Oathbound, EnemyType.Hauler] as const;
/** Out of the wax works (systems/levels/wax-works.ts). */
const WAXEN = [EnemyType.Taperling, EnemyType.Clot] as const;
/**
 * Types of enemy whose models a run waits for before it begins. In front of the gate nobody waits: there they come while he
 * reads the title and walks. Everywhere else they stand close to him at once.
 */
const CAST: Readonly<Record<Place, readonly number[]>> = { campaign: [], dungeon: COMMON, waves: COMMON, bossrush: [...COMMON, EnemyType.Boss, EnemyType.Wright], yard: [EnemyType.Puppet] };
/** Who can come in this place. Nobody waits for the two of wax where no wax lies: a Clot is on no list of spawns, so the floor has to say it. */
export const castOf = (kind: Place, level: Pick<LevelDef, 'wax'>): readonly number[] => (level.wax ? [...CAST[kind], ...WAXEN] : CAST[kind]);

/**
 * Everything the player sees and hears, in one place: creation, the order of one frame, and the change of a level.
 * All of it reads the world and none of it writes to it.
 */
export class Views {
  level: LevelView | null = null;
  private hurt = 0;
  private death = 0;
  private phase = 0;
  private lookT = 0;
  private bossShot = false;
  /** How dark the picture is. */
  private veil = 0;
  /** Nothing of this level has been drawn since the loading screen. */
  private fresh = false;

  private constructor(
    readonly stage: StageHandle, readonly kit: Kit, readonly assets: ActorAssets, readonly actors: ActorsView, readonly decals: DecalRing,
    readonly wax: WaxView, readonly telegraphs: Telegraphs, readonly vfx: VfxSystem, readonly weather: Weather, readonly hud: Hud, readonly audio: AudioEngine,
  ) {}

  /** `lost` is called when the graphics device is gone, which can happen while the models are still on their way. */
  static async create(canvas: HTMLCanvasElement, hudRoot: HTMLElement, api: GameApi, forceWebGL: boolean, progress: (v: number) => void, lost: () => void): Promise<Views> {
    const carried = api.profile.equipped.flatMap((gear) => gear[EquipSlot.Weapon]?.base ?? []);
    const stage = await createStage(canvas, { forceWebGL });
    stage.onLost = lost;
    progress(0.12);
    let kitDone = 0;
    let bodies = 0;
    const tell = (): void => progress(0.12 + 0.18 * kitDone + 0.3 * bodies);
    const [kit, assets] = await Promise.all([
      loadKit().then((k) => { kitDone = 1; tell(); return k; }),
      loadActorAssets((v) => { bodies = v; tell(); }, carried),
    ]);
    const decals = new DecalRing(stage);
    const wax = createWaxView(stage);
    // Where wax stays on the floor and means something, none lies there that means nothing.
    const vfx = createVfx(stage, { decal: (kind, x, z, yaw, size, life) => { if (kind !== 'wax' || !wax.keeps(x, z)) decals.add(kind, x, z, yaw, size, life); } });
    return new Views(stage, kit, assets, createActors(stage, assets), decals, wax, createTelegraphs(stage), vfx, createWeather(stage), createHud(hudRoot, api), createAudio());
  }

  /** Before `enter`: brings what this place has and the title had not. */
  furnish(def: LevelDef): Promise<void> {
    return this.kit.need(piecesOf(def));
  }

  /** Replaces the place. The next frame draws the new one. */
  enter(def: LevelDef, w: World): void {
    this.wax.enter(def);
    this.level?.dispose();
    const { stage } = this;
    this.level = createLevelView(stage, def, this.kit);
    def.stations.forEach((s, i) => { if (s.kind === 'exit') this.level!.setStation(i, false); });
    stage.setMood(def.zones[w.zone]?.mood ?? 'crypt', 0.001);
    this.turnTo(w, 0);
  }
  /** The same place and another world, in the dark: nothing is built, and nothing of what he saw a moment ago stays but his steps in the snow, where he stood. */
  change(w: World): void {
    this.turnTo(w, 1);
  }
  private turnTo({ hero: { x, z } }: World, veil: number): void {
    const { cam } = this.stage;
    this.vfx.clear();
    this.decals.clear();
    U.hero.value.set(x, 0, z);
    cam.setFraming(CAMERA.framing.normal);
    cam.snap(x, z);
    this.hurt = this.death = this.phase = U.foe.value.w = 0;
    this.veil = veil;
  }

  /** The types of enemy whose models are there, one bit each. */
  get bodies(): number {
    let bits = 0;
    for (const t of ALL_TYPES) if (!this.actors.lacks(t)) bits |= 1 << t;
    return bits;
  }

  /** A great enemy in the world, or somebody who is about to come into the picture, has no model yet: `warm` has to come before the next frame. */
  lacksFoe(w: World): boolean {
    const e = w.enemies;
    for (let i = 0; i < e.cap; i++) if (e.life[i] !== Life.Free && this.actors.lacks(e.type[i]!) && (i === w.boss || this.nears(w, i))) return true;
    return false;
  }
  /** The camera knows, and not the rules of the fight (sim/sight.ts): a wide window, or a player who steps back, sees more than those count on. */
  private nears({ enemies: e }: World, i: number): boolean {
    const { cam } = this.stage;
    return cam.shows(e.x[i]!, 0, e.z[i]!, BESIDE) || cam.shows(e.x[i]!, ENEMIES[e.type[i]!]!.height * e.scale[i]!, e.z[i]!, BESIDE);
  }

  /** The types of enemy in the world, seen or not. */
  foes(w: World): number[] {
    const { life, type } = w.enemies;
    return ALL_TYPES.filter((t) => life.some((v, i) => v !== Life.Free && type[i] === t));
  }

  /** Compiles every shader, uploads every texture and paints the HUD behind the loading screen. `foes`: types of enemy that have to be there. */
  async warm(w: World, foes: readonly number[]): Promise<void> {
    this.actors.sync(w, 0, 0);
    await this.actors.ready(foes);
    this.actors.sync(w, 0, 0);
    this.level?.update(w, 0);
    this.weather.update(0);
    this.stage.cam.update(w.hero.x, w.hero.z, 0, 0, 0);
    await this.stage.precompile();
    await this.vfx.warmup();
    await this.hud.warm(w);
    this.audio.prepare();
    this.fresh = true;
  }

  /** One displayed frame. `dt` real seconds, `speed` how fast the world runs (0 = paused). Leaves World.events alone. */
  frame(w: World, alpha: number, dt: number, speed: number, menu: boolean): void {
    const { stage, actors } = this;
    const { hero } = actors;
    this.readEvents(w);
    actors.setHover(menu ? -1 : this.hud.cursor.hoverEnemy);
    actors.sync(w, alpha, dt);
    U.hero.value.set(hero.x, 0, hero.z);
    this.showFoe(w, alpha, dt);
    this.frameShot(w, dt, menu);
    stage.cam.update(hero.x, hero.z, w.hero.vx, w.hero.vz, dt);
    this.level?.update(w, dt);
    this.vfx.onEvents(w);
    this.vfx.update(w, dt * speed);
    this.wax.update(w, dt * speed);
    this.telegraphs.update(w, dt * speed);
    this.decals.update();
    this.weather.update(dt);
    this.audio.onEvents(w, hero);
    this.hud.onEvents(w);
    this.hud.sync(w, stage.cam, dt);
    this.screen(w, dt);
    stage.render(dt);
    // Only now, because what the start can do without is no part of the loading.
    if (this.fresh) {
      this.fresh = false;
      // scripts/verify.mjs weighs what a new visitor loads before this.
      performance.mark('first frame');
      void actors.prefetch().then(() => this.kit.prefetch());
    }
  }

  /** Where the great enemy stands, for the light in the air in front of him. */
  private showFoe(w: World, alpha: number, dt: number): void {
    const { boss: i, enemies: e } = w;
    const at = U.foe.value;
    if (i >= 0) at.set(lerp(e.px[i]!, e.x[i]!, alpha), e.y[i]! + ENEMIES[e.type[i]!]!.height * 0.5, lerp(e.pz[i]!, e.z[i]!, alpha), at.w);
    at.w = damp(at.w, i >= 0 ? 1 : 0, 3, dt);
  }

  private readEvents(w: World): void {
    const q = w.events;
    for (let i = 0; i < q.count; i++) {
      const e = q.items[i]!;
      if (e.type === Ev.Shake) this.stage.cam.shake(e.v);
      else if (e.type === Ev.Toll) this.stage.cam.shake(TOLL_SHAKE[e.a]!);
      else if (e.type === Ev.ZoneEnter) this.stage.setMood(w.level.zones[e.a]?.mood ?? 'crypt', 2.2);
      else if (e.type === Ev.HeroRespawn) this.stage.cam.snap(e.x, e.z);
      else if (e.type === Ev.HeroHit) this.hurt = Math.min(1, this.hurt + clamp01(e.v / w.stats.maxHp) * 1.6);
    }
  }

  /** How far the camera stands: closer in camp and on the title, wider for elites and the boss. */
  private frameShot(w: World, dt: number, menu: boolean): void {
    this.lookT -= dt;
    const boss = w.boss >= 0;
    const { night } = w.director;
    // The way out to the boss begins with him, not with the next look around.
    if (this.lookT > 0 && boss === this.bossShot) return;
    this.bossShot = boss;
    this.lookT = 0.25;
    const { framing } = CAMERA;
    const { x, z } = w.hero;
    let want: number = framing.normal;
    if (menu) want = framing.camp;
    // Back, to see all of them fall, and close to him when he is the last.
    else if (night) want = night.stroke >= 3 ? framing.camp : night.stroke > 0 ? framing.elite : framing.normal;
    else if (boss) want = framing.boss;
    else {
      const e = w.enemies;
      for (let i = 0; i < e.cap; i++) {
        if (e.life[i] === Life.Alive && e.tier[i]! >= Tier.Elite && Math.hypot(e.x[i]! - x, e.z[i]! - z) < ELITE_REACH) want = framing.elite;
      }
      for (const s of w.level.stations) if (want === framing.normal && (s.kind === 'smith' || s.kind === 'stash') && Math.hypot(s.x - x, s.z - z) < CAMP_REACH) want = framing.camp;
    }
    this.stage.cam.setFraming(want);
  }

  private screen(w: World, dt: number): void {
    const life = w.hero.hp / w.stats.maxHp;
    const low = w.hero.dead ? 0 : clamp01((LOW_LIFE - life) / LOW_LIFE);
    const pulse = low > 0 ? 0.32 + 0.38 * low + 0.1 * U.flashes.value * Math.sin(U.time.value * 6.4) : 0;
    this.hurt = Math.max(0, this.hurt - dt * 1.9);
    this.stage.setHurt(Math.min(1, Math.max(pulse, this.hurt * U.flashes.value)));
    this.death = damp(this.death, w.hero.dead ? 1 : 0, w.hero.dead ? 1.8 : 6, dt);
    this.stage.setDeath(this.death);
    // The floor breaks open and burns for Osmund alone: under the web of Wystan nothing may glow red but his warnings.
    this.phase = damp(this.phase, w.boss >= 0 && w.enemies.type[w.boss] === EnemyType.Boss ? w.enemies.phase[w.boss]! : 0, 1.4, dt);
    U.bossPhase.value = this.phase;
    const { night } = w.director;
    this.veil = night ? darkness(night) : Math.max(0, this.veil - Math.min(dt, 0.05) / DAWN);
    this.stage.setVeil(this.veil);
    this.hud.setVeil(this.veil);
  }

  wear(gear: readonly (Item | null)[]): void {
    this.actors.setEquipment(gear[EquipSlot.Weapon]?.base ?? null, gear[EquipSlot.Helm]?.base ?? null, gear[EquipSlot.Armor]?.base ?? null);
  }

  settings(s: GameSettings): void {
    const { stage } = this;
    this.audio.setMix(s);
    stage.cam.setShakeScale(s.shake);
    this.telegraphs.setColours(s.warnings);
    stage.setWarnings(s.warnings);
    U.flashes.value = s.flashes;
    // What lies on the ground was made before the switch was turned.
    if (this.vfx.setBlood(s.blood)) this.decals.clear();
    const quality = s.quality === 'auto' ? (stage.backend === 'webgpu' ? 'high' : 'medium') : s.quality;
    stage.autoResolution = s.quality === 'auto';
    if (stage.quality !== quality) stage.setQuality(quality);
  }

  dispose(): void {
    this.hud.dispose();
    this.audio.dispose();
    this.vfx.dispose();
    this.telegraphs.dispose();
    this.wax.dispose();
    this.weather.dispose();
    this.decals.dispose();
    this.actors.dispose();
    this.level?.dispose();
    this.kit.dispose();
    this.assets.dispose();
    this.stage.dispose();
  }
}
