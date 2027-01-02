import type { VfxParams, VfxPreset } from '@/contracts/vfx-preset';
import { Ev, HitFlag, type GameEvent } from '../core/events';
import { BellEnd, BellRule, BreakableKind, BuffId, ClassId, ContractEnd, ContractKind, ContractState, DamageType, EnemyState, EnemyType, FallenState, HazardKind, Life, LootKind, ProjectileKind, Rarity, Reaction, Slot, Tier, WaxBeat, WaxFlag } from '../core/ids';
import { clamp01, lerp } from '../core/math';
import { BELL_LIGHT, isToll, tollRule, tollStrength } from '../render/bell-look';
import type { Stage, Vfx } from '../render/types';
import { staysInWeb } from '../render/web';
import { U } from '../render/uniforms';
import { BossMode, SCRIPTS, Web } from '../sim/boss';
import { GroupState } from '../sim/director';
import { ANSWER, BELL, BOSS, CANDLES, ENEMIES, LEAP, NAIL, NIGHT, SKILLS, WAKE, WRIGHT_AI } from '../sim/tuning';
import { CONTRACT_GROUP, type World } from '../sim/world';
import { FULL } from '../systems/strength';
import { E, Particles, R, TOLLS } from './particles';
import { PRESETS } from './presets';
import { STORM_FADE } from './presets/starlesswinter';
import footring, { RING_SIZE } from './presets/footring';
import { createAfflictions } from './presets/live-afflictions';
import { createProjectileView } from './presets/live-projectiles';
import { SHELL_END } from './presets/looks';
import { emitRing, FxInstance, owned, setFxHost, type FxDecalKind } from './shared';

/** Heavy effects have their own meshes. Hits, deaths and debris are particles and rings only, and are not counted. */
export const HEAVY_BUDGET = 12;
/** Contact effects per frame: beyond this nobody can tell them apart. */
const HITS_PER_FRAME = 12;
/** Blows of one frame that get the full spark. The rest get a small one, or a swing through a pack is one white blot. */
const FULL_HITS = 3;
/** Seconds a mortar is visible in the air. */
const METEOR_FALL = 0.42;
/** An effect that waits for the sim holds this close to its impact. */
const HOLD = 1e-4;
/** `rimeshards` variant that charges the Hollow Star. */
const STAR_CAST = 3;
/** Metres above the floor where missiles burst. */
const SHOT_HEIGHT = 1.05;
/** Of a lump on the floor. */
const WICK_HEIGHT = 0.3;
/** Reach of the ring that a leaping hero leaves behind, metres. */
const LIFTOFF = 2.1;
/** Seconds after his death when Wystan closes the lid over himself. */
const LID_SHUTS = WRIGHT_AI.deathShakes[1];
/** Reach of the ring that runs out from a standing bell when it is struck, and from the hero when its rule is over, metres. */
const CALL_REACH = { struck: 5.5, over: 2.4 } as const;
/** The ring that closes on the hero when he has gathered all of the dead he has room for: from how far, metres, and how long it takes. */
const ALL_THERE = { radius: 3.2, seconds: 0.45 } as const;
/** The ring of a stroke in the night: in so many seconds it is where the rules say (NIGHT.front), and how bright the first is, which fells them all, and the other two. It is the white of ash: brighter it would be a flood of light without an edge. */
const STROKE = { seconds: 1.5, first: 0.06, gain: 0.045 } as const;
/** The five skills that the bell takes out of him, one with each square that goes out on the bar (ui/hud.ts): seconds from one to the next and to the bell, tongues a second, and metres that they rise and spread on the way. */
const THEFT = { skills: 5, apart: 0.12, flight: 0.75, rate: 110, arc: 1.3, spread: 1.1 } as const;
/** Where the dead of a bell climb out: the ring closes to a bit less than half of this, metres. */
const RISE_SIZE = 0.85;
/** Reach of the candlelight that leaves the nailed coffin, metres. */
const COFFIN_LIGHT = 2.6;
/** The flame of a skill that waits: tongues per second and every how many of them a mote, metres above the ground, how near he must be for it to burn, and seconds between two breaths of its light. */
const FLAME = { rate: 22, mote: 3, height: 0.8, seen: 24, breath: 0.7 } as const;
/** And its flight to him: tongues per second, and metres that the middle of its way is higher than both ends. */
const FLIGHT = { rate: 150, arc: 1.4 } as const;
/** Bursts of sparks per second under his maul while he runs along the cords, and how far ahead of him, metres. */
const GRIND = { rate: 45, ahead: 1.9 } as const;

export interface VfxOptions {
  /** Marks on the floor. Wire it to DecalRing.add. */
  decal?: (kind: FxDecalKind, x: number, z: number, yaw: number, size: number, life: number) => void;
}

export interface VfxSystem extends Vfx {
  readonly particles: Particles;
  /** Running effects with own meshes, at most HEAVY_BUDGET. */
  readonly heavy: number;
  /** Stops everything at once (level change, tools). */
  clear(): void;
  /** Blood, or ash and wax in its place, from the next drop on. True when that is a change. */
  setBlood(on: boolean): boolean;
}

const Follow = { None: 0, Hero: 1, Storm: 2 } as const;

interface Entry {
  readonly preset: VfxPreset;
  readonly inst: FxInstance;
  readonly heavy: boolean;
  on: boolean;
  /** Start order: the lowest is the oldest. */
  born: number;
  p: number;
  duration: number;
  /** Seconds of anticipation: the real wind-up of the skill or hazard. */
  windup: number;
  /** Skill slot whose wind-up this shows, or -1. It dies with the wind-up. */
  skill: number;
  /** Hazard whose wind-up this shows, or -1. */
  hazard: number;
  /** Holds before the impact until the sim reports it. */
  waits: boolean;
  follow: number;
}

const SKILL_FX: Readonly<Record<number, readonly string[]>> = {
  [ClassId.Penitent]: ['penance', 'cindercleave', 'gallowschains', 'reliquaryward', 'requiem', 'changeofvow'],
  [ClassId.Rimebinder]: ['rimeshards', 'rimeshards', 'wintersgrasp', 'shroudoffrost', 'starlesswinter', 'umbralveil'],
};
const REACTION_FX: Readonly<Record<number, string>> = {
  [Reaction.Shatter]: 'shatter', [Reaction.Thermal]: 'thermal', [Reaction.Hemorrhage]: 'hemorrhage', [Reaction.Detonate]: 'detonate',
};
/** Hazards whose whole wind-up is an effect of its own. */
const FUSE_FX: Readonly<Record<number, string>> = {
  [HazardKind.VolatileOrb]: 'volatileorb', [HazardKind.FrostBomb]: 'frostbomb', [HazardKind.LightningMark]: 'lightningmark',
};

export function createVfx(stage: Stage, opts: VfxOptions = {}): VfxSystem {
  const parent = stage.layers.fx;
  const particles = new Particles();
  const [[bolts, afflictions], freeViews] = owned(() => [createProjectileView(), createAfflictions()] as const);
  const aura = footring.create() as FxInstance;
  parent.add(particles.object, bolts.object, afflictions.object, aura.object);
  const mark = opts.decal ?? (() => undefined);
  let blood = true;
  // Every preset goes through here, so this is the one place that knows whether blood may be seen.
  setFxHost({
    emit: (s, x, y, z, n, dx, dy, dz, scale) => particles.emit(blood ? s : s.dry ?? s, x, y, z, n, dx, dy, dz, scale),
    ring: (s, x, y, z, radius, life, yaw, gain) => particles.ring(s, x, y, z, radius, life, yaw, gain),
    light: (x, y, z, color, intensity, radius, life) => stage.lights.flash(x, y, z, color, intensity, radius, life),
    decal: (kind, x, z, yaw, size, life) => mark(kind === 'blood' && !blood ? 'tallow' : kind, x, z, yaw, size, life),
  });

  const pools = new Map<string, Entry[]>();
  for (const preset of PRESETS) {
    pools.set(preset.id, Array.from({ length: preset.pool }, () => {
      const inst = preset.create() as FxInstance;
      return { preset, inst, heavy: inst.object.children.length > 0, on: false, born: 0, p: 0, duration: 1, windup: 0, skill: -1, hazard: -1, waits: false, follow: Follow.None };
    }));
  }
  const running: Entry[] = [];
  let order = 0;
  let heavy = 0;
  let hits = 0;
  let empowered = 0;
  let covered = 0;
  let aloft = false;
  /** Hazard index -> 1 once its meteor is in the air. */
  const falling = new Uint8Array(256);
  /** Wystan: the cord that lies ready round him, nails already torn out, his lid open in a roar, sparks owed, and the pool slot of his body until the lid is shut. */
  let coil: Entry | null = null;
  let torn = 0;
  let agape = false;
  let grind = 0;
  let corpse = -1;

  // ---------------------------------------------------------------------------------------------------- playback

  const params: VfxParams = { x: 0, y: 0, z: 0, yaw: 0, radius: 1, tx: 0, ty: 0, tz: 0, power: 1, variant: 0, duration: 0 };
  /** Fills the shared parameter record. (dx, dz) is a unit direction or zero. */
  const fill = (x: number, z: number, dx: number, dz: number, radius: number): VfxParams => {
    params.x = params.tx = x;
    params.z = params.tz = z;
    params.y = params.ty = 0;
    params.yaw = dx === 0 && dz === 0 ? 0 : Math.atan2(dx, dz);
    params.radius = radius;
    params.power = 1;
    params.variant = params.duration = 0;
    return params;
  };

  aura.trigger(fill(0, 0, 0, 1, RING_SIZE));

  const stop = (s: Entry): void => {
    if (!s.on) return;
    s.on = false;
    if (s.heavy) heavy--;
    s.inst.object.removeFromParent();
    const last = running.pop()!;
    if (last !== s) running[running.indexOf(s)] = last;
  };

  /** Makes room by ending the effect that is closest to its end. Shells and storms belong to a state and stay. */
  const retire = (): void => {
    let best: Entry | null = null;
    for (let i = 0; i < running.length; i++) {
      const s = running[i]!;
      if (s.heavy && s.follow === Follow.None && (!best || s.p > best.p)) best = s;
    }
    if (best) stop(best);
  };

  const flash = (s: Entry): void => {
    const l = s.preset.light;
    if (l) stage.lights.flash(s.inst.x, 1.5, s.inst.z, l.color, l.intensity, l.radius, Math.min(0.7, Math.max(0.16, s.duration * (1 - s.preset.impactAt))));
  };

  const start = (id: string, p: Readonly<VfxParams>, from = 0): Entry | null => {
    const pool = pools.get(id);
    if (!pool) return null;
    let s = pool[0]!;
    for (let i = 0; i < pool.length && s.on; i++) if (!pool[i]!.on || pool[i]!.born < s.born) s = pool[i]!;
    stop(s);
    if (s.heavy && heavy >= HEAVY_BUDGET) retire();
    s.on = true;
    s.born = ++order;
    s.duration = p.duration > 0 ? p.duration : s.preset.duration;
    s.windup = s.duration * s.preset.impactAt;
    s.skill = s.hazard = -1;
    s.waits = false;
    s.follow = Follow.None;
    s.p = from;
    s.inst.trigger(p);
    if (from > 0) s.inst.skipTo(from);
    s.inst.update(0, from);
    if (from >= s.preset.impactAt) flash(s);
    if (s.heavy) {
      heavy++;
      parent.add(s.inst.object);
    }
    running.push(s);
    return s;
  };

  /** The wind-up behind this effect was broken off. */
  const cancelled = (w: World, s: Entry): boolean =>
    (s.skill >= 0 && w.hero.slot !== s.skill) || (s.hazard >= 0 && (!w.hazards.active[s.hazard] || w.hazards.fired[s.hazard] === 1));

  const advance = (w: World, s: Entry, dt: number): void => {
    const hit = s.preset.impactAt;
    const before = s.p;
    if (before < hit) {
      if (cancelled(w, s)) {
        stop(s);
        return;
      }
      s.p = Math.min(before + (dt * hit) / Math.max(s.windup, 1e-3), s.waits ? hit - HOLD : hit);
      if (s.p >= hit) flash(s);
    } else s.p = before + dt / s.duration;
    s.inst.update(dt, Math.min(1, s.p));
    if (s.p >= 1) stop(s);
  };

  /** The announced moment is here: the next update plays the impact. */
  const release = (s: Entry): void => {
    s.waits = false;
    s.skill = s.hazard = -1;
    s.p = Math.max(s.p, s.preset.impactAt - HOLD);
    s.windup = Math.min(s.windup, 1e-3);
  };

  // ------------------------------------------------------------------------------------------------------ skills

  const isNail = (e: GameEvent): boolean => e.a === Slot.Basic && e.b === NAIL.step;

  /** The Last Nail falls on its victim, wherever he walks until then. */
  const nailFalls = (w: World, e: GameEvent): void => {
    const p = fill(w.hero.aimX, w.hero.aimZ, e.dx, e.dz, NAIL.radius);
    p.variant = w.hero.classId;
    const s = start('lastnail', p);
    if (!s) return;
    s.windup = e.v;
    s.skill = e.a;
    s.waits = true;
  };

  /** It hangs over him until it lands. */
  const followVictim = (w: World): void => {
    const i = w.hero.nail;
    if (i < 0 || w.enemies.life[i] !== Life.Alive) return;
    for (const s of running) if (s.waits && s.preset.id === 'lastnail') s.inst.aim(w.enemies.x[i]!, w.enemies.z[i]!, 0, NAIL.radius);
  };

  const cast = (w: World, e: GameEvent): void => {
    const h = w.hero;
    if (isNail(e)) return nailFalls(w, e);
    const id = SKILL_FX[h.classId]?.[e.a];
    if (!id) return;
    const def = SKILLS[h.classId]![e.a]!;
    const p = fill(e.x, e.z, e.dx, e.dz, def.shape === 'arc' ? def.range : def.shape === 'shot' ? 1 : def.radius);
    if (def.shape === 'ground') {
      // Ground skills announce themselves where they will erupt.
      const d = Math.hypot(h.aimX - e.x, h.aimZ - e.z);
      const k = d > def.range ? def.range / d : 1;
      p.x = e.x + (h.aimX - e.x) * k;
      p.z = e.z + (h.aimZ - e.z) * k;
    }
    p.variant = def.id === 'hollowstar' ? STAR_CAST : def.slot === Slot.Swap ? 1 - h.stance : e.b;
    const s = start(id, p);
    if (!s) return;
    s.windup = e.v;
    s.skill = e.a;
    // Shots are released without an event of their own.
    s.waits = def.shape !== 'shot';
    if (def.moveWhile > 0 && def.shape !== 'ground') s.follow = Follow.Hero;
  };

  const impact = (w: World, e: GameEvent): void => {
    const h = w.hero;
    const rime = h.classId === ClassId.Rimebinder;
    const p = fill(e.x, e.z, e.dx, e.dz, e.v);
    if (e.a === Slot.Evade || (e.a === Slot.Guard && e.b === 1)) {
      start(rime ? 'frostnova' : 'impactring', p);
      return;
    }
    if (rime && e.a === Slot.Core) {
      start('hollowstar', p);
      return;
    }
    if (!rime && e.a === Slot.Ultimate && e.b > 0) {
      // The second and third toll belong to the running effect; an extra one needs its own ring.
      if (e.b >= SKILLS[ClassId.Penitent]![Slot.Ultimate]!.p.pulses!) start('impactring', p);
      return;
    }
    const id = isNail(e) ? 'lastnail' : SKILL_FX[h.classId]?.[e.a];
    if (!id) return;
    const def = SKILLS[h.classId]![e.a]!;
    // The event carries the first reach; some effects are drawn at the full one.
    const radius = def.id === 'cindercleave' ? (e.v * def.range) / def.radius : def.id === 'requiem' ? (e.v * def.radius) / def.p.r0! : e.v;
    let s: Entry | null = null;
    for (let i = 0; i < running.length; i++) if (running[i]!.skill === e.a && running[i]!.preset.id === id) s = running[i]!;
    if (s) s.inst.aim(e.x, e.z, Math.atan2(e.dx, e.dz), radius);
    else {
      p.radius = radius;
      p.variant = isNail(e) ? h.classId : e.b;
      s = start(id, p);
      if (!s) return;
    }
    release(s);
    if (def.id === 'starlesswinter') {
      s.follow = Follow.Storm;
      s.duration = s.inst.duration = (stormTime(w) + STORM_FADE) / (1 - s.preset.impactAt);
    }
  };

  const stormAt = (w: World): number => {
    const h = w.hazards;
    for (let i = 0; i < h.cap; i++) if (h.active[i] && h.kind[i] === HazardKind.HeroFrostField && h.slot[i] === Slot.Ultimate) return i;
    return -1;
  };
  const stormTime = (w: World): number => {
    const i = stormAt(w);
    return i < 0 ? SKILLS[ClassId.Rimebinder]![Slot.Ultimate]!.p.duration! : w.hazards.windup[i]! + w.hazards.dur[i]! - w.hazards.t[i]!;
  };

  const buff = (w: World, e: GameEvent): void => {
    if (e.a !== BuffId.Aegis) return;
    const id = w.hero.classId === ClassId.Rimebinder ? 'frostshell' : 'wardshell';
    for (let i = running.length - 1; i >= 0; i--) {
      const s = running[i]!;
      if (s.preset.id !== id || s.p >= SHELL_END) continue;
      if (e.b === 0) s.p = SHELL_END - HOLD;
      else stop(s);
    }
    if (e.b === 0) return;
    const p = fill(e.x, e.z, 0, 1, 1.2);
    // The shell breaks at SHELL_END, which must be the moment the buff runs out.
    p.duration = e.v / SHELL_END;
    const s = start(id, p);
    if (s) s.follow = Follow.Hero;
  };

  // ------------------------------------------------------------------------------------------------------ combat

  const contact = (w: World, e: GameEvent): void => {
    if (e.flags & HitFlag.Dot || hits >= HITS_PER_FRAME) return;
    hits++;
    const foe = w.enemies;
    const r = foe.radius[e.a]!;
    const type = foe.type[e.a]!;
    const p = fill(e.x - e.dx * r, e.z - e.dz * r, e.dx, e.dz, r);
    p.y = ENEMIES[type]!.height * foe.scale[e.a]! * 0.55 + foe.y[e.a]!;
    p.power = e.flags & HitFlag.Blocked ? 0.45 : e.flags & (HitFlag.Heavy | HitFlag.Overpower) ? 1.3 : 1;
    if (hits > FULL_HITS) p.power *= 0.55;
    p.variant = e.b;
    start(e.flags & HitFlag.Crit && hits <= FULL_HITS ? 'critburst' : 'hitspark', p);
    if (type !== EnemyType.Husk || e.flags & HitFlag.Kill || (e.b !== DamageType.Physical && e.b !== DamageType.Bleed)) return;
    p.power = 0.35;
    start('bloodburst', p);
  };

  const death = (w: World, e: GameEvent): void => {
    const p = fill(e.x, e.z, e.dx, e.dz, 1);
    if (e.b === EnemyType.Boss) {
      p.radius = 9;
      p.variant = 3;
      start('bosstoll', p);
      return;
    }
    if (e.b === EnemyType.Wright) {
      corpse = e.a;
      p.y = ENEMIES[e.b]!.height * 0.5;
      p.power = 2.2;
      start('waxsplash', p);
      return;
    }
    p.y = ENEMIES[e.b]!.height * 0.45;
    p.power = 0.85 + e.v * 0.5 + (e.w >= Tier.Elite ? 0.4 : 0) + (e.b === EnemyType.Hauler ? 0.5 : 0);
    if (e.b === EnemyType.Taperling) p.power *= 0.6;
    // Its fire went out long ago.
    if (e.b === EnemyType.Clot) p.variant = 2;
    start(e.b === EnemyType.Votary || e.b === EnemyType.Taperling || e.b === EnemyType.Clot ? 'waxsplash' : e.b === EnemyType.Husk ? 'bloodburst' : 'boneburst', p);
    if (w.enemies.tier[e.a]! < Tier.Elite && !(e.flags & HitFlag.Crit)) return;
    p.y = 0;
    start('emberdeath', p);
  };

  const shotEnds = (e: GameEvent): void => {
    const p = fill(e.x, e.z, e.dx, e.dz, Math.max(e.v, 0.4));
    p.y = SHOT_HEIGHT;
    if (e.a === ProjectileKind.WaxOrb || e.a === ProjectileKind.BossOrb) {
      p.power = e.a === ProjectileKind.BossOrb ? 1.4 : 0.7;
      p.variant = 1;
      start('waxsplash', p);
    } else if (e.a === ProjectileKind.BoneSpear) {
      p.power = 0.5;
      start('boneburst', p);
    } else if (e.a !== ProjectileKind.FrostOrb) {
      // The body it struck has its own spark.
      p.power = 0.5;
      p.variant = e.a === ProjectileKind.FrostShard ? DamageType.Frost : DamageType.Fire;
      start('hitspark', p);
    }
  };

  /** Shows a wind-up that the sim will report with HazardFire. */
  const arm = (id: string, i: number, p: Readonly<VfxParams>, windup: number): void => {
    const s = start(id, p);
    if (!s) return;
    s.hazard = i;
    s.waits = true;
    s.windup = windup;
  };

  const hazardBorn = (e: GameEvent): void => {
    falling[e.a] = 0;
    // The row was given away in this very frame: its old wind-up never went off.
    for (let i = running.length - 1; i >= 0; i--) if (running[i]!.hazard === e.a) stop(running[i]!);
    const id = FUSE_FX[e.b];
    if (id) arm(id, e.a, fill(e.x, e.z, e.dx, e.dz, e.w), e.v);
  };

  /** The nail that another one was driven against: the closest of the web. */
  const headOfNail = (w: World, p: VfxParams): void => {
    const f = w.director.boss;
    let closest = Infinity;
    for (let n = 0; n < f.nails; n++) {
      const d = Math.hypot(f.nailX[n]! - p.x, f.nailZ[n]! - p.z);
      if (d >= closest) continue;
      closest = d;
      p.tx = f.nailX[n]!;
      p.tz = f.nailZ[n]!;
    }
  };

  const hazardFires = (w: World, e: GameEvent): void => {
    for (let i = 0; i < running.length; i++) {
      if (running[i]!.hazard !== e.a) continue;
      release(running[i]!);
      return;
    }
    const h = w.hazards;
    const p = fill(e.x, e.z, e.dx, e.dz, e.v);
    switch (e.b) {
      case HazardKind.SlamRed:
        start('slamcrack', p);
        break;
      case HazardKind.ConeRed:
        p.variant = 1;
        p.power = h.r2[e.a]!;
        start('slamcrack', p);
        break;
      case HazardKind.LineRed:
        p.tx = e.x + e.dx * e.v;
        p.tz = e.z + e.dz * e.v;
        p.power = h.r2[e.a]!;
        if (w.enemies.type[h.owner[e.a]!] === EnemyType.Wright) {
          p.radius = p.power;
          start('coffinlid', p);
          break;
        }
        // The line of a charge only warns; the body does the harm, so no chains.
        p.variant = h.damage[e.a]! > 0 ? 0 : 1;
        start('chainline', p);
        break;
      case HazardKind.CoffinNail:
        if (h.team[e.a] === 0) {
          p.variant = 3;
          start('naildrive', p);
          break;
        }
        // Without harm of its own it is the mark of a seal: hot wax runs down the nail.
        if (h.damage[e.a] === 0) {
          p.y = 0.8;
          p.power = 1.4;
          p.variant = 1;
          start('waxsplash', p);
          break;
        }
        if (!staysInWeb(w.director.boss, e.x, e.z, 0)) {
          p.variant = 1;
          headOfNail(w, p);
        }
        start('naildrive', p);
        break;
      case HazardKind.Cord:
        // A lane of his way lasts until he is through; only a band is a cord that is pulled.
        if (h.dur[e.a]! > 0) break;
        p.tx = e.x + e.dx * e.v;
        p.tz = e.z + e.dz * e.v;
        p.power = h.r2[e.a]!;
        p.variant = h.team[e.a] === 0 ? -1 : 0;
        start('cordpull', p);
        break;
      case HazardKind.MortarRed:
        start('cindermeteor', p, 0.36);
        break;
      case HazardKind.RingRed:
        start('gravering', p);
        break;
      case HazardKind.BellToll:
        start('bosstoll', p);
        break;
      case HazardKind.PoisonPool:
        start('poisonpool', p);
        break;
      case HazardKind.FirePatch:
        // A second wave of Cinder Cleave; the first one belongs to the running effect.
        if (h.team[e.a] !== 0 || h.grow[e.a]! <= 0 || h.windup[e.a]! <= 0) break;
        p.radius = SKILLS[ClassId.Penitent]![Slot.Core]!.range;
        p.variant = 1;
        start('cindercleave', p, 0.2);
        break;
      case HazardKind.HeroPillar:
        if (isToll(e)) {
          p.variant = tollRule(e);
          p.power = tollStrength(e);
          start('belltoll', p);
          break;
        }
        p.variant = e.w;
        start(e.w === DamageType.Frost ? 'frostnova' : e.w === DamageType.Shadow ? 'umbralburst' : 'impactring', p);
        break;
    }
  };

  /** Mortars are announced long before they land; the falling part starts METEOR_FALL before that. */
  const watchMortars = (w: World): void => {
    const h = w.hazards;
    if (h.used === 0) return;
    for (let i = 0; i < h.cap; i++) {
      if (!h.active[i] || h.kind[i] !== HazardKind.MortarRed || falling[i] || h.fired[i]) continue;
      const left = h.windup[i]! - h.t[i]!;
      if (left > METEOR_FALL) continue;
      falling[i] = 1;
      arm('cindermeteor', i, fill(h.x[i]!, h.z[i]!, 0, 1, h.r[i]!), left);
    }
  };

  // ------------------------------------------------------------------------------------------------------- world

  /** A ring of a standing bell in the light of its rule: one that runs outwards, or one that closes for `seconds`. */
  const bellRing = (x: number, z: number, rule: number, radius: number, seconds: number): void => {
    const p = fill(x, z, 0, 1, radius);
    p.variant = rule;
    p.power = seconds > 0 ? 0 : 1;
    p.duration = seconds;
    start('bellcall', p);
  };

  /** The bell of the night: one ring runs out from it, in the white of ash and as fast as it fells them, with what lies on the ground. */
  const stroke = (e: GameEvent): void => {
    const { thin, mote } = TOLLS[BellRule.Dead]!;
    particles.ring(thin, e.x, 0.05, e.z, e.v, STROKE.seconds, 0, (e.a === 1 ? STROKE.first : STROKE.gain) * lerp(0.5, 1, U.flashes.value));
    emitRing(mote, e.x, 0.2, e.z, 2, 40, 1, 0.1, 1.2);
    emitRing(E.dust, e.x, 0.1, e.z, 2, 24, 1, 0.1, 1.6);
    stage.lights.flash(e.x, 2.2, e.z + 0.8, BELL_LIGHT[BellRule.Dead]!, 42 * U.flashes.value, 14, 1.1);
  };

  /** Bell of the Dead: how many he had gathered a frame ago. */
  let gathered = 0;
  /** The last one he has room for is there: a ring closes on him. That is the moment he waits for, and his flames drown among the bodies of a fight. */
  const watchDead = (w: World): void => {
    const was = gathered;
    gathered = w.bells.gathered;
    if (gathered < BELL.dead.most || was === gathered) return;
    const { x, z } = w.hero;
    bellRing(x, z, BellRule.Dead, ALL_THERE.radius, ALL_THERE.seconds);
    stage.lights.flash(x, 1.6, z, BELL_LIGHT[BellRule.Dead]!, 30 * U.flashes.value, ALL_THERE.radius * 1.6, ALL_THERE.seconds);
  };

  /** Embers that are still due over the body of ash. */
  let owedEmbers = 0;
  /** The hero's own dead glows on until somebody comes for him. */
  const watchFallen = (w: World, dt: number): void => {
    const f = w.fallen;
    if (f.state !== FallenState.Lies || Math.hypot(f.x - w.hero.x, f.z - w.hero.z) > 24) return;
    owedEmbers += dt * 9;
    for (; owedEmbers >= 1; owedEmbers--) particles.emit(E.ember, f.x, 0.25, f.z, 1, 0, 1, 0, 1);
  };
  /** He crumbles, and what he held goes over to the hero. */
  const fallenTaken = (x: number, z: number): void => {
    particles.ring(R.gold, x, 0.05, z, 1.5, 0.5, 0, 0.6);
    particles.emit(E.ash, x, 0.3, z, 40, 0, 1, 0, 1.6);
    particles.emit(E.ember, x, 0.3, z, 36, 0, 1, 0, 1.4);
    particles.emit(E.smoke, x, 0.3, z, 8, 0, 1, 0, 1.3);
    stage.lights.flash(x, 1.2, z, 0xffb060, 26 * U.flashes.value, 7, 0.9);
  };

  /** Its light goes over to him; one that nobody chose leaves a thread of smoke. */
  const candleKept = (x: number, z: number): void => {
    particles.ring(R.gold, x, 0.05, z, CANDLES.reach * 1.4, 0.5, 0, 0.5);
    particles.emit(E.ember, x, 0.9, z, 26, 0, 1, 0, 1.2);
    stage.lights.flash(x, 1.4, z, 0xffc070, 22 * U.flashes.value, 6, 0.8);
  };
  const candleOut = (x: number, z: number): void => particles.emit(E.smoke, x, 0.9, z, 3, 0, 1, 0, 0.5);
  /** Grave lights: one rises from the dead, all lie down on the water, one is home. The lights themselves are in loot-view.ts. */
  const wispRises = (x: number, z: number): void => {
    particles.emit(E.soul, x, 0.4, z, 14, 0, 1, 0, 0.9);
    stage.lights.flash(x, 1, z, 0xc4b0ff, 12 * U.flashes.value, 4.5, 0.6);
  };
  const wispsSet = (x: number, z: number, n: number): void => {
    particles.ring(R.gold, x, 0.05, z, 2.4, 0.6, 0, 0.5);
    particles.emit(E.soul, x, 1, z, 8 * n, 0, 1, 0, 1);
    stage.lights.flash(x, 1.8, z, 0xc4b0ff, 26 * U.flashes.value, 7, 1.1);
  };
  /** SkillSlot that was on its way to him a frame ago, or -1; tongues that are still due over each flame, and along the flight; seconds to the next breath of light. */
  let coming = -1;
  let owedFlame = 0;
  let owedTrail = 0;
  let breath = 0;
  /** A small flame burns where a skill waits that the hero lacks, and after its pack has woken it flies to him on a high arc. */
  const watchSkills = (w: World, dt: number): void => {
    const h = w.hero;
    const { slot, x, z, t, flames } = w.waking;
    if (coming >= 0 && slot < 0 && h.skills & (1 << coming)) skillComes(h.x, h.z);
    coming = slot;
    if (h.skills === FULL) return;
    owedFlame += dt * FLAME.rate;
    const tongues = Math.floor(owedFlame);
    owedFlame -= tongues;
    breath -= dt;
    let near: number = FLAME.seen;
    let lit = -1;
    for (let i = 0; i < flames.length; i++) {
      const of = w.level.embers![i]!.slot;
      // The pack that has woken brings it, also when it is not the one over which it burned until then, and even when it is dead by now.
      const due = (w.waking.due & (1 << of)) !== 0;
      const g = due ? w.waking.from[of]! : flames[i]!;
      const at = w.level.spawns[g]!;
      const far = Math.hypot(at.x - h.x, at.z - h.z);
      if (far >= FLAME.seen || h.skills & (1 << of) || of === slot || (!due && w.director.groupState[g] === GroupState.Dead)) continue;
      burn(at.x, FLAME.height, at.z, tongues);
      if (far >= near) continue;
      near = far;
      lit = g;
    }
    // Two breaths overlap, and only the nearest flame has light of its own: the lights are few, and blows need them.
    if (lit >= 0 && breath <= 0) {
      breath = FLAME.breath;
      stage.lights.flash(w.level.spawns[lit]!.x, 1, w.level.spawns[lit]!.z, 0xffcb8c, 8, 5, FLAME.breath * 2);
    }
    if (slot < 0 || h.dead) return;
    owedTrail += dt * FLIGHT.rate;
    const trail = Math.floor(owedTrail);
    owedTrail -= trail;
    for (let i = 0; i < trail; i++) {
      // Spread over the way of this frame, or a slow machine would show beads.
      const p = clamp01((t - (dt * i) / trail) / WAKE.flight);
      burn(lerp(x, h.x, p), FLAME.height + FLIGHT.arc * 4 * p * (1 - p), lerp(z, h.z, p), 1);
    }
  };
  /** Where he stood when each of them left him, and tongues that are due. */
  const leftAt = new Float32Array(THEFT.skills * 2);
  let taken = 0;
  let owedTheft = 0;
  /** With the second stroke they fly to the bell, the same flames that he will see again over the packs. */
  const watchTheft = (w: World, dt: number): void => {
    const n = w.director.night;
    if (!n || n.stroke < 2) return void (taken = 0);
    const t = n.bell - NIGHT.apart;
    if (t > THEFT.skills * THEFT.apart + THEFT.flight) return;
    for (; taken < THEFT.skills && t >= taken * THEFT.apart; taken++) {
      leftAt[taken * 2] = w.hero.x;
      leftAt[taken * 2 + 1] = w.hero.z;
      particles.emit(E.holyMote, w.hero.x, 1.1, w.hero.z, 8, 0, 1, 0, 1);
    }
    owedTheft += dt * THEFT.rate;
    const trail = Math.floor(owedTheft);
    owedTheft -= trail;
    for (let k = 0; k < taken; k++) {
      const x = leftAt[k * 2]!;
      const z = leftAt[k * 2 + 1]!;
      const dx = n.from.x - x;
      const dz = n.from.z - z;
      const aside = ((k % 2 ? 1 : -1) * Math.ceil(k / 2) * THEFT.spread) / Math.max(1, Math.hypot(dx, dz));
      for (let i = 0; i < trail; i++) {
        const p = (t - k * THEFT.apart - (dt * i) / trail) / THEFT.flight;
        if (p < 0 || p > 1) continue;
        // They tear themselves away from him, slowly at first.
        const way = p * p;
        const bow = 4 * p * (1 - p);
        burn(x + dx * way - dz * aside * bow, 1.1 + THEFT.arc * bow, z + dz * way + dx * aside * bow, 1);
      }
    }
  };
  let burnt = 0;
  const burn = (x: number, y: number, z: number, tongues: number): void => {
    particles.emit(E.ownFlame, x, y, z, tongues, 0, 1, 0, 1);
    for (let i = 0; i < tongues; i++) if (++burnt % FLAME.mote === 0) particles.emit(E.ownMote, x, y, z, 1, 0, 1, 0, 1);
  };
  const skillComes = (x: number, z: number): void => {
    particles.ring(R.gold, x, 0.05, z, 1.5, 0.5, 0, 0.6);
    particles.emit(E.holyMote, x, 0.9, z, 26, 0, 1, 0, 1);
    stage.lights.flash(x, 1.4, z, 0xffd894, 15, 6, 0.7);
  };
  /** What the floor says for itself is in render/wax-view.ts. Here is what flies. */
  const waxTurns = (e: GameEvent): void => {
    const { x, z } = e;
    const byHero = (e.flags & WaxFlag.ByHero) !== 0;
    if (e.a === WaxBeat.Out) {
      // Its last sparks, and a small dark cloud that stays over what is done.
      particles.emit(E.ember, x, WICK_HEIGHT, z, 4, 0, 1, 0, 0.55);
      particles.emit(E.soot, x, WICK_HEIGHT, z, 3, 0, 1, 0, 0.5);
    } else if (e.a === WaxBeat.Off) {
      particles.emit(E.bone, x, 0.15, z, 16, 0, 1, 0, 1.15);
      particles.emit(E.dust, x, 0.1, z, 2, 0, 1, 0, 0.5);
    } else if (e.a === WaxBeat.Soft && e.flags & WaxFlag.Poured) {
      // A heap that comes down in it throws it outwards. What a Taperling leaves has a splash of its own.
      if (!e.b) emitRing(E.wax, x, 0.12, z, e.v * 0.5, Math.round(e.v * 7), 1, 0.75, 0.9);
    } else if (e.a === WaxBeat.Soft && byHero) {
      particles.emit(E.smoke, x, 0.1, z, e.b ? 2 : 4, 0, 0.8, 0, e.v * 0.4);
      particles.emit(E.ember, x, 0.15, z, 5, 0, 1, 0, 0.7);
    } else if (e.a === WaxBeat.Set && byHero) {
      particles.emit(E.mist, x, 0.12, z, e.b ? 1 : 4, 0, 0.3, 0, e.v * 0.6);
      emitRing(E.frostMote, x, 0.1, z, e.v * 0.8, e.b ? 6 : 12, -1, 0.5);
    } else if (e.a === WaxBeat.Merge) {
      // It boils where they meet: drops that run inwards. The heap breaks out of them (Ev.EnemySpawn).
      emitRing(E.wax, x, 0.1, z, 1.1, 14, -0.6, 1.1, 0.8);
    }
  };

  const onHero = (id: string, radius: number, w: World): void => {
    const s = start(id, fill(w.hero.x, w.hero.z, 0, 1, radius));
    if (s) s.follow = Follow.Hero;
  };

  const handle = (w: World, e: GameEvent): void => {
    switch (e.type) {
      case Ev.SkillCast: return cast(w, e);
      case Ev.SkillImpact: return impact(w, e);
      case Ev.Buff: return buff(w, e);
      case Ev.EnemyHit: return contact(w, e);
      case Ev.EnemyDeath: return death(w, e);
      case Ev.ProjectileHit: return shotEnds(e);
      case Ev.HazardSpawn: return hazardBorn(e);
      case Ev.HazardFire: return hazardFires(w, e);
      case Ev.LevelUp: return onHero('levelup', 2.4, w);
      case Ev.HeroRespawn: return onHero('levelup', 1.8, w);
      case Ev.Fallen: return fallenTaken(e.x, e.z);
      case Ev.CandleKept: return candleKept(e.x, e.z);
      case Ev.CandleOut: return candleOut(e.x, e.z);
      case Ev.WispRises: return wispRises(e.x, e.z);
      case Ev.WispsSet: return wispsSet(e.x, e.z, e.a);
      case Ev.WispHome: return particles.emit(E.soul, e.x, 0.8, e.z, 8, 0, 1, 0, 0.8);
      case Ev.Potion: return onHero('potion', 1, w);
      case Ev.Reaction: {
        const id = REACTION_FX[e.b];
        if (id) start(id, fill(e.x, e.z, 0, 1, e.v));
        return;
      }
      case Ev.EnemySpawn:
        if (e.w === Tier.Boss) {
          const p = fill(e.x, e.z, e.dx, e.dz, ENEMIES[e.b]!.radius * 1.4);
          // Osmund and the Trial rise out of the water of the font, Wystan's own yard is paved.
          p.variant = e.b === EnemyType.Wright && w.director.mode !== 'bossrush' ? 0 : 1;
          p.duration = BOSS.introSeconds * SCRIPTS[e.b]!.ai.riseShare;
          start('gravespawn', p);
        } else if (e.b === EnemyType.Clot) {
          const p = fill(e.x, e.z, 0, 0, 1);
          p.power = 1.5;
          p.variant = 2;
          start('waxsplash', p);
        } else if (e.v > 0) {
          start('gravespawn', fill(e.x, e.z, e.dx, e.dz, 0.9));
          if (w.level.contract?.kind === ContractKind.Rope && w.enemies.group[e.a] === CONTRACT_GROUP) pulledUp(w, e);
        }
        return;
      case Ev.LootDrop: {
        if (e.w !== LootKind.Item || e.b < Rarity.Rare || w.loot.hidden[e.a]) return;
        const p = fill(e.x, e.z, 0, 1, 1);
        p.variant = e.b;
        const s = start('lootflare', p);
        if (s) s.windup = Math.max(0.02, w.loot.arc[e.a]! - w.loot.t[e.a]!);
        return;
      }
      case Ev.LootPickup:
        if (e.w === LootKind.HealthGlobe || e.w === LootKind.Potion) onHero('potion', 0.8, w);
        return;
      case Ev.Break: {
        const p = fill(e.x, e.z, e.dx, e.dz, 0.6);
        p.variant = e.b === BreakableKind.Urn ? 0 : 1;
        start('breakage', p);
        return;
      }
      case Ev.Evade: {
        const p = fill(e.x, e.z, e.dx, e.dz, 1);
        p.variant = w.hero.classId;
        start('evade', p);
        return;
      }
      case Ev.Answer: {
        const p = fill(e.x, e.z, e.dx, e.dz, e.b ? 2.1 : 1.15);
        p.variant = w.hero.classId;
        p.power = e.b ? 1 : 0.5;
        start('answer', p);
        return;
      }
      case Ev.HeroHit: {
        if (e.v <= 0 || e.flags & HitFlag.Dot) return;
        const p = fill(e.x, e.z, e.dx, e.dz, 1);
        p.y = 1.1;
        p.power = e.flags & HitFlag.Heavy ? 0.7 : 0.4;
        start('bloodburst', p);
        return;
      }
      case Ev.HeroDeath:
        start('herodeath', fill(e.x, e.z, 0, 1, 2.2));
        return;
      case Ev.BossPhase: {
        // The lid of Wystan holds until the high point of his roar (watchWright).
        if (w.enemies.type[e.a] === EnemyType.Wright) return;
        const p = fill(e.x, e.z, 0, 1, 9);
        p.variant = 1;
        start('bosstoll', p);
        return;
      }
      case Ev.Toll:
        if (e.a > 0) stroke(e);
        return;
      case Ev.BellRung:
        bellRing(e.x, e.z, e.b, CALL_REACH.struck, 0);
        stage.lights.flash(e.x, 2.2, e.z + 0.8, BELL_LIGHT[e.b]!, 42, 11, 1.1);
        return;
      case Ev.BellRise:
        // Past the moment of the climb, which the thrown earth takes over.
        bellRing(e.x, e.z, w.level.bells![e.a]!.rule, RISE_SIZE, e.v + 0.05);
        return;
      case Ev.BellOver:
        if (e.v !== BellEnd.HeroFell) bellRing(e.x, e.z, e.b, CALL_REACH.over, 0);
        return;
      case Ev.Wax:
        return waxTurns(e);
      case Ev.Contract:
        if (e.a === ContractKind.Grave ? e.b === ContractState.Kept : e.a === ContractKind.Lid && (e.b === ContractState.Running || (e.b === ContractState.Lost && e.v === ContractEnd.HeroFell))) lidMoves(w);
        return;
      case Ev.BossBound: {
        const p = fill(e.x, e.z, 0, 1, w.enemies.radius[e.a]!);
        p.variant = 1;
        p.duration = e.v;
        start('cordpull', p);
        return;
      }
      case Ev.BossStagger: {
        const p = fill(e.x, e.z, 0, 1, 4.5);
        p.variant = DamageType.Holy;
        start('impactring', p);
        p.y = ENEMIES[w.enemies.type[e.a]!]!.height * 0.55;
        p.power = 2;
        start('critburst', p);
        return;
      }
    }
  };

  /** The rope lies round whom it pulls out of the ground. */
  const pulledUp = (w: World, e: GameEvent): void => {
    const p = fill(e.x, e.z, 0, 1, w.enemies.radius[e.a]!);
    p.variant = 1;
    start('cordpull', p);
  };
  /** The nailed coffin opens, or he pulls it shut over the hero; the grave closes over whom it was dug for. The outline of a lid runs along the coffin, which is longer than it is deep. */
  const lidMoves = (w: World): void => {
    const { x, z, rotY } = w.level.contract!;
    const p = fill(x, z, Math.cos(rotY), -Math.sin(rotY), COFFIN_LIGHT);
    p.variant = 2;
    start('coffinlid', p);
  };

  const place = (w: World, s: Entry): void => {
    if (s.follow === Follow.None) return;
    if (s.follow === Follow.Hero) {
      s.inst.object.position.x = U.hero.value.x;
      s.inst.object.position.z = U.hero.value.z;
      return;
    }
    const i = stormAt(w);
    if (i < 0) return;
    s.inst.object.position.x = w.hazards.x[i]!;
    s.inst.object.position.z = w.hazards.z[i]!;
  };

  /** 0..1: how much of the hero the bodies between him and the camera hide. The camera looks along -z. */
  const hidden = (w: World): number => {
    const e = w.enemies;
    let sum = 0;
    for (let i = 0; i < e.cap; i++) {
      if (e.life[i] !== Life.Alive) continue;
      const dz = e.z[i]! - w.hero.z;
      const tall = ENEMIES[e.type[i]!]!.height * e.scale[i]!;
      if (dz > 0 && dz < tall * 1.2 && Math.abs(e.x[i]! - w.hero.x) < e.radius[i]! + 0.4) sum += tall / 4;
    }
    return Math.min(1, sum);
  };

  /** Requiem is announced where he takes off, but it belongs to the place where he will land. That is known once he is in the air. */
  const followLeap = (w: World): void => {
    const h = w.hero;
    const up = h.y > 0;
    if (up && !aloft) start('liftoff', fill(h.leapX, h.leapZ, h.dirX, h.dirZ, LIFTOFF));
    aloft = up;
    if (!up) return;
    for (let i = 0; i < running.length; i++) {
      const s = running[i]!;
      if (s.skill !== Slot.Ultimate) continue;
      s.inst.aim(h.aimX, h.aimZ, Math.atan2(h.dirX, h.dirZ), 0);
      s.inst.fx2.y = Math.hypot(h.aimX - h.leapX, h.aimZ - h.leapZ);
    }
  };

  /** What no event tells of Wystan and his web. */
  const watchWright = (w: World, dt: number): void => {
    const f = w.director.boss;
    const e = w.enemies;
    const i = w.boss;
    const held = i >= 0 && f.bound === 1;
    if (held && !coil) {
      const p = fill(e.x[i]!, e.z[i]!, 0, 1, e.radius[i]!);
      p.variant = 1;
      p.power = 0;
      // It lies there until the pull, however long that is held up.
      p.duration = WRIGHT_AI.cord.red * 3;
      coil = start('cordpull', p);
    } else if (!held && coil) {
      stop(coil);
      coil = null;
    }
    if (f.torn > torn) {
      const p = fill(f.nailX[f.torn - 1]!, f.nailZ[f.torn - 1]!, 0, 1, 1);
      p.variant = 2;
      start('naildrive', p);
    }
    torn = f.torn;
    const open = i >= 0 && e.type[i] === EnemyType.Wright && (f.mode === BossMode.Change || f.mode === BossMode.Enrage) && f.mark === 1;
    if (open && !agape) {
      const p = fill(e.x[i]!, e.z[i]!, 0, 1, 9);
      p.variant = 1;
      start('coffinlid', p);
    }
    agape = open;
    if (i >= 0 && f.web === Web.Walked && e.state[i] === EnemyState.Active && f.nextT <= 0) {
      for (grind += dt * GRIND.rate; grind >= 1; grind--) {
        const dx = Math.sin(e.yaw[i]!);
        const dz = Math.cos(e.yaw[i]!);
        particles.emit(E.dangerSpark, e.x[i]! + dx * GRIND.ahead, 0.25, e.z[i]! + dz * GRIND.ahead, 2, -dx, 0.7, -dz, 1);
        particles.emit(E.dust, e.x[i]!, 0.15, e.z[i]!, 1, -dx, 0.3, -dz, 1.1);
      }
    }
    if (corpse < 0 || (e.life[corpse] === Life.Dying && e.deathT[corpse]! < LID_SHUTS)) return;
    if (e.life[corpse] === Life.Dying) {
      const p = fill(e.x[corpse]!, e.z[corpse]!, Math.sin(e.yaw[corpse]!), Math.cos(e.yaw[corpse]!), 4);
      p.variant = 2;
      start('coffinlid', p);
    }
    corpse = -1;
  };

  const system: VfxSystem = {
    particles,
    get active() {
      return running.length;
    },
    get heavy() {
      return heavy;
    },
    play(id, p) {
      fill(p.x ?? 0, p.z ?? 0, 0, 1, 1);
      Object.assign(params, p);
      start(id, params);
    },
    onEvents(w) {
      hits = 0;
      for (let i = 0; i < w.events.count; i++) handle(w, w.events.items[i]!);
    },
    update(w, dt) {
      watchMortars(w);
      followLeap(w);
      followVictim(w);
      watchWright(w, dt);
      watchDead(w);
      watchFallen(w, dt);
      watchSkills(w, dt);
      watchTheft(w, dt);
      for (let i = running.length - 1; i >= 0; i--) {
        const s = running[i]!;
        place(w, s);
        advance(w, s, dt);
      }
      const want = w.hero.dead ? 0 : w.hero.buffs[BuffId.Requiem]! > 0 ? 1 : 0.35;
      empowered += (want - empowered) * Math.min(1, dt * 5);
      aura.object.position.set(U.hero.value.x, 0, U.hero.value.z);
      // The ring stays on the ground under a leaping hero: wider and weaker, like a shadow.
      const height = w.hero.y / LEAP.height;
      aura.object.scale.setScalar(1 + 0.5 * height);
      const crowd = hidden(w);
      covered += (crowd - covered) * Math.min(1, dt * 6);
      aura.fx.x = covered;
      aura.fx.z = empowered * (1 - 0.4 * height);
      aura.fx.w = w.hero.classId;
      aura.fx2.y = w.hero.dead ? 0 : Math.max(0, w.hero.answerT) / ANSWER.seconds;
      aura.object.visible = empowered > 0.02;
      bolts.sync(w, dt);
      afflictions.sync(w, dt);
      particles.update(dt);
    },
    setBlood(on) {
      const change = on !== blood;
      blood = on;
      return change;
    },

    clear() {
      while (running.length > 0) stop(running[running.length - 1]!);
      aloft = false;
      falling.fill(0);
      coil = null;
      torn = grind = 0;
      agape = false;
      corpse = coming = -1;
      particles.clear();
    },
    async warmup() {
      // Draws every pooled effect once through the real pipeline, a few per frame, so combat never compiles a shader.
      const PER_FRAME = 6;
      const views = [particles, bolts, afflictions];
      const batch: Entry[] = [];
      // The scene pass draws once per animation frame. The timer keeps a hidden tab from waiting forever.
      const frame = (): Promise<unknown> => Promise.race([new Promise(requestAnimationFrame), new Promise((r) => setTimeout(r, 120))]);
      const draw = async (): Promise<void> => {
        await frame();
        stage.render(0);
        for (const s of batch) s.inst.object.removeFromParent();
        batch.length = 0;
      };
      for (const v of views) v.warm(true);
      for (const pool of pools.values()) {
        for (const s of pool) {
          if (!s.heavy || s.on) continue;
          s.inst.trigger(fill(U.hero.value.x, U.hero.value.z, 0, 1, 2));
          s.inst.fx.x = s.preset.impactAt + 0.05;
          parent.add(s.inst.object);
          if (batch.push(s) === PER_FRAME) await draw();
        }
      }
      await draw();
      for (const v of views) v.warm(false);
    },
    dispose() {
      system.clear();
      for (const pool of pools.values()) for (const s of pool) s.inst.dispose();
      pools.clear();
      aura.dispose();
      bolts.dispose();
      afflictions.dispose();
      freeViews();
      particles.dispose();
      setFxHost(null);
    },
  };
  return system;
}
