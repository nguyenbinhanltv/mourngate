import type { LevelDef } from '@/contracts/level';
import { Ev } from '../core/events';
import { DamageType, EnemyType, Life } from '../core/ids';
import { clamp01, dist2, yawOf } from '../core/math';
import { createStats, type HeroStats } from '../systems/stats';
import { WAKING } from '../systems/strength';
import { die, kill } from './combat';
import { createWorld } from './create';
import { createDirector, findSpot, place } from './director';
import { spawnEnemy } from './enemies';
import { layFallen } from './fallen';
import { placeHero, resetHero } from './hero';
import { Source } from './ledger';
import type { Vec2 } from './nav';
import { ENEMIES, NIGHT } from './tuning';
import type { World } from './world';

/**
 * The night before a new hero wakes. For half a minute he has every skill and three times his strength, before the door that
 * he will have to open, and everything climbs out at him. Nothing there can beat him. Then a bell behind the door rings three
 * times: the first stroke fells all of them, the second takes his skills, the third fells him. Whoever sees that knows what
 * he had, and that it was no mistake of his.
 *
 * It is a world of its own on the same level. So nothing of it is left in the campaign: no experience, no gold, no pack that
 * lies there already, no number that has been drawn. The game changes the worlds while the picture is black.
 */
export interface NightState {
  /** Seconds of it, and the places where he began and where the bell rings. */
  t: number;
  readonly x: number;
  readonly z: number;
  readonly bellX: number;
  readonly bellZ: number;
  /**
   * Kinds of enemy that may climb out, one bit per EnemyType. The game writes it, because their models come while he reads the
   * title: husks, who are always there, come for those who are not. It is asked once for each pack.
   */
  bodies: number;
  /** Of NIGHT.packs the next one or the one that climbs out now: how many of it have come, of how many, what they are, where, and seconds to the next. */
  pack: number;
  body: number;
  size: number;
  type: number;
  readonly at: Vec2;
  gapT: number;
  /** Strokes so far, seconds since the first one or -1, and where its rings start. */
  stroke: number;
  bell: number;
  readonly from: Vec2;
  /** Seconds since he wanted no more of it, or -1. */
  left: number;
}

const EVERY_BODY = -1;
/** Radians from one body of a pack to the next, and how hard the ring strikes each, for the eye. */
const TURN = 2.4;
const STRUCK = 0.5;
const at: Vec2 = { x: 0, z: 0 };

export function startNight({ waking, heroSpawn }: LevelDef): NightState {
  const { x, z } = waking ?? heroSpawn;
  return {
    t: 0, x, z, bellX: waking?.bellX ?? x, bellZ: waking?.bellZ ?? z, bodies: EVERY_BODY,
    pack: 0, body: 0, size: 0, type: 0, at: { x, z }, gapT: 0, stroke: 0, bell: -1, from: { x, z }, left: -1,
  };
}

/** `stats` are those of the campaign, and stay as they are. Set World.tier afterwards. */
export function createNight(level: LevelDef, stats: HeroStats, classId: number, seed: number): World {
  const w = createWorld(level, createStats(), seed);
  w.director = createDirector(level, 'night');
  w.director.enemyDamage = NIGHT.blows;
  const { x, z } = w.director.night!;
  placeHero(w, x, z, level.waking?.yaw ?? level.heroSpawn.yaw);
  arm(w, stats, classId);
  return w;
}

/** The hero of the night is the one of the campaign, and stronger. Again when he chooses another one before it begins. */
export function arm(w: World, stats: HeroStats, classId: number): void {
  Object.assign(w.stats, stats);
  w.stats.damageMin *= NIGHT.power;
  w.stats.damageMax *= NIGHT.power;
  w.stats.maxHp *= NIGHT.life;
  w.stats.resourceRegen *= NIGHT.flow;
  w.hero.classId = classId;
  resetHero(w);
  w.hero.resource = w.stats.maxResource;
}

/** The bell has rung, or he leaves. No blow reaches him any more, because what fells him is the bell; and the save may say that this night has been. */
export const isDecided = (n: NightState): boolean => n.bell >= 0 || n.left >= 0;
/** How dark the picture is, 0 to 1. */
export const darkness = (n: NightState): number => (n.left >= 0 ? clamp01(n.left / NIGHT.leave) : clamp01((n.bell - NIGHT.dark) / (NIGHT.black - NIGHT.dark)));
export const isOver = (n: NightState): boolean => n.left >= NIGHT.leave || n.bell >= NIGHT.over;
/** He has seen that there is something, and may leave it. */
export const mayLeave = (n: NightState): boolean => n.left < 0 && n.bell < NIGHT.dark && n.t >= NIGHT.asks;

/** He wants no more of it: no stroke, no fall, only the dark. */
export function leaveNight(w: World): void {
  const n = w.director.night;
  if (n && mayLeave(n)) n.left = 0;
}

/** It is black, and the campaign takes its place. Where he fell lies his own dead, if that is still before the door. */
export function wakeFrom(night: World, w: World): void {
  const n = night.director.night!;
  const { dead, x, z, yaw } = night.hero;
  if (dead && dist2(x, z, n.x, n.z) < NIGHT.hold ** 2) layFallen(w, { ...w.fallen, x, z, yaw });
  w.events.push(Ev.HeroRespawn, 0, 0, w.hero.x, w.hero.z);
}

/** In the place of everything else that the director does. */
export function stepNight(w: World, n: NightState, dt: number): void {
  const before = n.t;
  n.t += dt;
  if (n.left >= 0) n.left += dt;
  else if (n.bell >= 0) stepBell(w, n, dt);
  else {
    climb(w, n, dt);
    // Nobody will know what it was until he hears it again.
    if (before < NIGHT.hint && n.t >= NIGHT.hint) toll(w, n);
    if (n.t >= NIGHT.bell || w.hero.hp < w.stats.maxHp * NIGHT.early) begin(w, n);
  }
}

/** One body after the other. Those for whom there is no room stay below. */
function climb(w: World, n: NightState, dt: number): void {
  n.gapT -= dt;
  const pack = NIGHT.packs[n.pack];
  if (!pack || n.t < pack[0] || n.gapT > 0) return;
  if (n.body === 0) choose(w, n, pack[1], pack[2]);
  if (w.enemies.alive < NIGHT.most) {
    const a = n.body * TURN;
    const r = NIGHT.clump * Math.sqrt((n.body + 0.5) / n.size);
    place(w, n.at.x, n.at.z, n.at.x + Math.sin(a) * r, n.at.z + Math.cos(a) * r, ENEMIES[n.type]!.radius, at);
    spawnEnemy(w, n.type, at.x, at.z, 0, 0, -1, true);
  }
  n.gapT = NIGHT.gap;
  if (++n.body < n.size) return;
  n.body = 0;
  n.pack++;
}

function choose(w: World, n: NightState, type: number, size: number): void {
  const there = type === EnemyType.Husk || (n.bodies & (1 << type)) !== 0;
  n.type = there ? type : EnemyType.Husk;
  n.size = there ? size : size * NIGHT.instead;
  const { x, z } = w.hero;
  const r = ENEMIES[n.type]!.radius;
  if (dist2(x, z, n.x, n.z) > NIGHT.hold ** 2 && findSpot(w, x, z, NIGHT.from, NIGHT.to, r, n.at, yawOf(n.x - x, n.z - z) - NIGHT.wide / 2, NIGHT.wide)) return;
  if (findSpot(w, x, z, NIGHT.from, NIGHT.to, r, n.at)) return;
  n.at.x = x;
  n.at.z = z;
}

function toll(w: World, n: NightState): void {
  w.events.push(Ev.Toll, n.stroke, 0, n.from.x, n.from.z, 0, 0, n.stroke === 0 ? 0 : NIGHT.reach);
}

/** It rings behind the door. Is he far from there, the ring starts nearer: he has to see it come. */
function begin(w: World, n: NightState): void {
  const { hero: h } = w;
  const away = Math.sqrt(dist2(h.x, h.z, n.bellX, n.bellZ));
  const share = Math.min(1, NIGHT.away / Math.max(away, 1e-3));
  n.from.x = h.x + (n.bellX - h.x) * share;
  n.from.z = h.z + (n.bellZ - h.z) * share;
  n.bell = 0;
  n.stroke = 1;
  toll(w, n);
}

function stepBell(w: World, n: NightState, dt: number): void {
  n.bell += dt;
  fell(w, n.from, n.bell * NIGHT.front);
  if (n.stroke >= 3 || n.bell < n.stroke * NIGHT.apart) return;
  n.stroke++;
  toll(w, n);
  if (n.stroke === 2) w.hero.skills = WAKING;
  else die(w);
}

/** Everybody whom the ring has reached. */
function fell(w: World, from: Vec2, front: number): void {
  const e = w.enemies;
  if (e.alive === 0) return;
  for (let i = 0; i < e.cap; i++) {
    if (e.life[i] !== Life.Alive) continue;
    const dx = e.x[i]! - from.x;
    const dz = e.z[i]! - from.z;
    const d = Math.sqrt(dx * dx + dz * dz);
    if (d <= front) kill(w, i, d > 1e-3 ? dx / d : 0, d > 1e-3 ? dz / d : 1, STRUCK, DamageType.Physical, 0, Source.None);
  }
}
