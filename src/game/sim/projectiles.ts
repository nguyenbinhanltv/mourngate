import { CAP, FIXED_DT } from '../core/constants';
import { Ev, HitFlag } from '../core/events';
import { BuffId, ClassId, DamageType, Life, ProjectileKind, Slot, Status } from '../core/ids';
import { turnTowards, yawOf } from '../core/math';
import { SkillMod } from '../systems/skill-tree';
import { breakAlong } from './breakables';
import { areaScale, damageEnemy, damageHero, feedback, gainResource, hasMod, pushTaken, setBlow, strikeCircle, strikeEnemy, swingConnects } from './combat';
import { skillSource, Source } from './ledger';
import { lineOfSight, queryEnemies } from './nav';
import { FROST, MODS, SKILLS } from './tuning';
import { waxHears } from './wax';
import { HIT_WORDS, NO_SLOT, type World } from './world';

export interface ProjectileSpec {
  /** ProjectileKind */
  kind: number;
  /** 0 = hero's, 1 = enemy's. */
  team: number;
  x: number;
  z: number;
  /** Flight direction, any length but zero. */
  dirX: number;
  dirZ: number;
  speed: number;
  radius: number;
  /**
   * Per hit. Hero projectiles with a skill `slot`: weapon damage coefficient, rolled per target. Everything else: final
   * amount before the hero's armour (enemy code has already applied tier and difficulty).
   */
  damage: number;
  dtype?: number;
  /** Seconds of flight. */
  life?: number;
  /** Enemies it passes through before it stops. */
  pierce?: number;
  slot?: number;
  /** Turn rate towards the hero, rad/s (enemy projectiles). */
  homing?: number;
  /** Height above the ground, for the views. */
  y?: number;
  owner?: number;
  /** Damage pulses inside `radius` instead of contact damage, seconds between them. */
  tickEvery?: number;
  gain?: number;
  knock?: number;
  /** 0..3 like COMBAT.trauma; 2 and more interrupts the hero. */
  weight?: number;
  /** As in HazardSpec. */
  by?: number;
}

/** Highest number for `pierce`: hits everything on its way. */
export const PIERCE_ALL = 255;
const near = new Int16Array(CAP.enemies);

const scratch: Required<ProjectileSpec> = {
  kind: 0, team: 0, x: 0, z: 0, dirX: 0, dirZ: 1, speed: 0, radius: 0, damage: 0, dtype: 0, life: 2, pierce: 0, slot: NO_SLOT,
  homing: 0, y: 1.1, owner: -1, tickEvery: 0, gain: 0, knock: 0, weight: 0, by: -1,
};

/** The shared spec with every optional field back at its default. Fill it and pass it to spawnProjectile at once. */
export function projectileSpec(kind: number, team: number, x: number, z: number, dirX: number, dirZ: number, speed: number, radius: number, damage: number): Required<ProjectileSpec> {
  const s = scratch;
  s.kind = kind;
  s.team = team;
  s.x = x;
  s.z = z;
  s.dirX = dirX;
  s.dirZ = dirZ;
  s.speed = speed;
  s.radius = radius;
  s.damage = damage;
  s.dtype = DamageType.Physical;
  s.life = 2;
  s.pierce = 0;
  s.slot = NO_SLOT;
  s.homing = 0;
  s.y = 1.1;
  s.owner = -1;
  s.tickEvery = 0;
  s.gain = 0;
  s.knock = 0;
  s.weight = 0;
  s.by = -1;
  return s;
}

/** Returns the projectile index, or -1 when the pool is full. */
export function spawnProjectile(w: World, spec: ProjectileSpec): number {
  const p = w.projectiles;
  let i = 0;
  while (i < p.cap && p.active[i]) i++;
  if (i === p.cap) return -1;
  const length = Math.sqrt(spec.dirX * spec.dirX + spec.dirZ * spec.dirZ);
  const ux = length > 1e-6 ? spec.dirX / length : 0;
  const uz = length > 1e-6 ? spec.dirZ / length : 1;
  p.active[i] = 1;
  p.used++;
  p.kind[i] = spec.kind;
  p.team[i] = spec.team;
  p.x[i] = p.px[i] = spec.x;
  p.z[i] = p.pz[i] = spec.z;
  p.y[i] = p.py[i] = spec.y ?? 1.1;
  p.vx[i] = ux * spec.speed;
  p.vz[i] = uz * spec.speed;
  p.vy[i] = 0;
  p.yaw[i] = yawOf(ux, uz);
  p.radius[i] = spec.radius;
  p.damage[i] = spec.damage;
  p.dtype[i] = spec.dtype ?? DamageType.Physical;
  p.life[i] = p.maxLife[i] = spec.life ?? 2;
  p.pierce[i] = spec.pierce ?? 0;
  p.slot[i] = spec.slot ?? NO_SLOT;
  p.last[i] = -1;
  p.homing[i] = spec.homing ?? 0;
  p.hits.fill(0, i * HIT_WORDS, (i + 1) * HIT_WORDS);
  p.tickEvery[i] = p.tick[i] = spec.tickEvery ?? 0;
  p.gain[i] = spec.gain ?? 0;
  p.owner[i] = spec.owner ?? -1;
  p.knock[i] = spec.knock ?? 0;
  p.weight[i] = spec.weight ?? 0;
  const by = spec.by ?? -1;
  p.by[i] = by >= 0 ? by : spec.team === 1 ? 0 : p.slot[i] === NO_SLOT ? Source.None : skillSource(w.hero.classId, p.slot[i]!);
  w.events.push(Ev.ProjectileSpawn, spec.kind, i, spec.x, spec.z, ux, uz, spec.speed, spec.team);
  return i;
}

export function freeProjectile(w: World, i: number): void {
  if (!w.projectiles.active[i]) return;
  w.projectiles.active[i] = 0;
  w.projectiles.used--;
}

/** Flies every projectile one step: sight-blocking walls and bodies are tested along the whole way, not at its end. */
export function stepProjectiles(w: World, dt: number): void {
  const p = w.projectiles;
  if (p.used === 0) return;
  for (let i = 0; i < p.cap; i++) {
    if (!p.active[i]) continue;
    p.life[i] = p.life[i]! - dt;
    const enemyShot = p.team[i] === 1;
    if (enemyShot && p.homing[i]! > 0) steer(w, i, dt);
    const pace = enemyShot && insideMirror(w, i) ? MODS.mirrorShroud.slow : 1;
    const ax = p.x[i]!;
    const az = p.z[i]!;
    const bx = ax + p.vx[i]! * dt * pace;
    const bz = az + p.vz[i]! * dt * pace;
    const blocked = !lineOfSight(w.nav, ax, az, bx, bz);
    // Bodies in front of the wall are still hit.
    const done = enemyShot ? hitHero(w, i, ax, az, bx, bz) : p.tickEvery[i]! > 0 ? pulse(w, i, dt) : hitEnemies(w, i, ax, az, bx, bz, blocked);
    if (!p.active[i] || done) continue;
    if (blocked) {
      end(w, i);
      continue;
    }
    p.x[i] = bx;
    p.z[i] = bz;
    if (p.life[i]! <= 0) end(w, i);
  }
}

function end(w: World, i: number): void {
  const p = w.projectiles;
  const x = p.x[i]!;
  const z = p.z[i]!;
  const v = Math.max(Math.hypot(p.vx[i]!, p.vz[i]!), 1e-6);
  w.events.push(Ev.ProjectileHit, p.kind[i]!, i, x, z, p.vx[i]! / v, p.vz[i]! / v, p.radius[i]!, p.team[i]!);
  freeProjectile(w, i);
  if (p.team[i] === 0 && p.kind[i] === ProjectileKind.FrostOrb && p.slot[i] === Slot.Core) burstStar(w, i, x, z);
}

/** Share 0..1 of the segment a..b where a circle of radius `reach` around (x, z) is first touched, or -1. */
function touch(ax: number, az: number, bx: number, bz: number, x: number, z: number, reach: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const ox = ax - x;
  const oz = az - z;
  const c = ox * ox + oz * oz - reach * reach;
  if (c <= 0) return 0;
  const a = dx * dx + dz * dz;
  const b = ox * dx + oz * dz;
  const disc = b * b - a * c;
  if (a < 1e-12 || b >= 0 || disc < 0) return -1;
  const t = (-b - Math.sqrt(disc)) / a;
  return t <= 1 ? t : -1;
}

// ------------------------------------------------------------------------------------------------- enemy projectiles

function steer(w: World, i: number, dt: number): void {
  const p = w.projectiles;
  const speed = Math.hypot(p.vx[i]!, p.vz[i]!);
  const yaw = turnTowards(p.yaw[i]!, yawOf(w.hero.x - p.x[i]!, w.hero.z - p.z[i]!), p.homing[i]! * dt);
  p.yaw[i] = yaw;
  p.vx[i] = Math.sin(yaw) * speed;
  p.vz[i] = Math.cos(yaw) * speed;
}

function insideMirror(w: World, i: number): boolean {
  const h = w.hero;
  if (h.buffs[BuffId.Aegis]! <= 0 || h.classId !== ClassId.Rimebinder || !hasMod(w, Slot.Guard, SkillMod.mirrorShroud)) return false;
  const r = SKILLS[ClassId.Rimebinder]![Slot.Guard]!.radius * areaScale(w);
  const dx = w.projectiles.x[i]! - h.x;
  const dz = w.projectiles.z[i]! - h.z;
  return dx * dx + dz * dz <= r * r;
}

/** True when the projectile is used up. */
function hitHero(w: World, i: number, ax: number, az: number, bx: number, bz: number): boolean {
  const p = w.projectiles;
  const h = w.hero;
  if (h.dead) return false;
  const t = touch(ax, az, bx, bz, h.x, h.z, p.radius[i]! + h.radius);
  if (t < 0) return false;
  if (insideMirror(w, i)) {
    throwBack(w, i);
    return true;
  }
  const flags = p.weight[i]! >= 2 ? HitFlag.Heavy : 0;
  // Evaded: it flies on, and an evade that ends inside it is hit.
  if (damageHero(w, p.damage[i]!, p.owner[i]!, flags, p.dtype[i]!, p.by[i]!) < 0) return false;
  p.x[i] = ax + (bx - ax) * t;
  p.z[i] = az + (bz - az) * t;
  end(w, i);
  return true;
}

/** Mirror Shroud: the missile dies and a shard flies back to whoever sent it. */
function throwBack(w: World, i: number): void {
  const p = w.projectiles;
  const e = w.enemies;
  const owner = p.owner[i]!;
  const x = p.x[i]!;
  const z = p.z[i]!;
  let dx = -p.vx[i]!;
  let dz = -p.vz[i]!;
  if (owner >= 0 && e.life[owner] === Life.Alive) {
    dx = e.x[owner]! - x;
    dz = e.z[owner]! - z;
  }
  end(w, i);
  const s = projectileSpec(ProjectileKind.FrostShard, 0, x, z, dx, dz, MODS.mirrorShroud.speed, p.radius[i]!, MODS.mirrorShroud.coef);
  s.slot = Slot.Guard;
  s.dtype = DamageType.Frost;
  spawnProjectile(w, s);
}

// -------------------------------------------------------------------------------------------------- hero projectiles

/** Contact hits in flight order. True when the projectile is used up. */
function hitEnemies(w: World, i: number, ax: number, az: number, bx: number, bz: number, blocked: boolean): boolean {
  const p = w.projectiles;
  const e = w.enemies;
  const radius = p.radius[i]!;
  breakAlong(w, ax, az, bx, bz, radius);
  const reach = radius + Math.hypot(bx - ax, bz - az) / 2;
  waxHears(w, (ax + bx) / 2, (az + bz) / 2, 0, reach, Math.PI, p.dtype[i]!, p.dtype[i] === DamageType.Frost);
  const n = queryEnemies(w, (ax + bx) / 2, (az + bz) / 2, reach, near);
  for (;;) {
    let target = -1;
    let first = 2;
    for (let k = 0; k < n; k++) {
      const c = near[k]!;
      if (e.life[c] !== Life.Alive || p.hits[i * HIT_WORDS + (c >> 5)]! & (1 << (c & 31))) continue;
      const t = touch(ax, az, bx, bz, e.x[c]!, e.z[c]!, radius + e.radius[c]!);
      if (t < 0 || t >= first) continue;
      if (blocked && !lineOfSight(w.nav, ax, az, e.x[c]!, e.z[c]!)) continue;
      target = c;
      first = t;
    }
    if (target < 0) return false;
    p.hits[i * HIT_WORDS + (target >> 5)]! |= 1 << (target & 31);
    p.last[i] = target;
    contact(w, i, target);
    if (p.pierce[i] === 0) {
      p.x[i] = ax + (bx - ax) * first;
      p.z[i] = az + (bz - az) * first;
      end(w, i);
      return true;
    }
    if (p.pierce[i] !== PIERCE_ALL) p.pierce[i] = p.pierce[i]! - 1;
  }
}

/** World.tick at which projectile i was thrown (Blow.cast). */
const castAt = (w: World, i: number): number => w.tick + 1 - Math.round((w.projectiles.maxLife[i]! - w.projectiles.life[i]!) / FIXED_DT);

/** True while a Hollow Star of that cast has not burst yet. */
export function starFlies(w: World, cast: number): boolean {
  const p = w.projectiles;
  for (let i = 0; i < p.cap; i++) if (p.active[i] && p.team[i] === 0 && p.kind[i] === ProjectileKind.FrostOrb && castAt(w, i) === cast) return true;
  return false;
}

function contact(w: World, i: number, target: number): void {
  const p = w.projectiles;
  const slot = p.slot[i]!;
  const ux = Math.sin(p.yaw[i]!);
  const uz = Math.cos(p.yaw[i]!);
  if (slot === NO_SLOT) {
    damageEnemy(w, target, p.damage[i]!, p.dtype[i]!, 0, ux, uz, p.knock[i]!, p.by[i]!);
    return;
  }
  const b = setBlow(slot, p.damage[i]!, p.dtype[i]!, p.weight[i]!, p.knock[i]!);
  b.source = p.by[i]!;
  b.cast = castAt(w, i);
  if (p.kind[i] === ProjectileKind.FrostShard && slot === Slot.Basic) {
    const deep = hasMod(w, Slot.Basic, SkillMod.deepChill);
    b.status = Status.Chill;
    b.time = SKILLS[ClassId.Rimebinder]![Slot.Basic]!.p.chill! + (deep ? MODS.deepChill.seconds : 0);
    b.power = FROST.basic * (deep ? 1 + MODS.deepChill.power : 1);
  }
  strikeEnemy(w, target, b, ux, uz);
  if (p.gain[i]! > 0) {
    gainResource(w, p.gain[i]!);
    p.gain[i] = 0;
    swingConnects(w, slot, w.enemies.x[target]!, w.enemies.z[target]!);
  }
  if (p.weight[i]! > 0) {
    feedback(w, p.weight[i]!, w.enemies.x[target]!, w.enemies.z[target]!);
    p.weight[i] = 0;
  }
}

/** Hollow Star in flight: hurts everything around it every tick and, when hungry, drags the pack along. */
function pulse(w: World, i: number, dt: number): boolean {
  const p = w.projectiles;
  const x = p.x[i]!;
  const z = p.z[i]!;
  if (hasMod(w, Slot.Core, SkillMod.hungryStar)) {
    const e = w.enemies;
    const n = queryEnemies(w, x, z, MODS.hungryStar.radius, near);
    for (let k = 0; k < n; k++) {
      const c = near[k]!;
      const dx = x - e.x[c]!;
      const dz = z - e.z[c]!;
      const d = Math.hypot(dx, dz);
      if (d < e.radius[c]!) continue;
      // Held at a steady speed instead of added up: the push decays every step.
      const pull = (MODS.hungryStar.pull * pushTaken(w, c)) / d;
      e.kx[c] = dx * pull;
      e.kz[c] = dz * pull;
    }
  }
  p.tick[i] = p.tick[i]! - dt;
  if (p.tick[i]! > 1e-6) return false;
  p.tick[i] = p.tick[i]! + p.tickEvery[i]!;
  const b = setBlow(p.slot[i]!, p.damage[i]!, p.dtype[i]!, 0, p.knock[i]!);
  b.source = p.by[i]!;
  b.cast = castAt(w, i);
  b.status = Status.Chill;
  b.time = SKILLS[ClassId.Rimebinder]![Slot.Core]!.p.chill!;
  b.power = FROST.star;
  strikeCircle(w, x, z, p.radius[i]!, b);
  return false;
}

function burstStar(w: World, i: number, x: number, z: number): void {
  const def = SKILLS[ClassId.Rimebinder]![Slot.Core]!;
  const step = def.steps[0]!;
  // A twin star carries less damage; its burst shrinks by the same share.
  const share = w.projectiles.damage[i]! / step.coef;
  const b = setBlow(Slot.Core, def.p.burstCoef! * share, def.dtype, def.p.burstWeight!, def.p.burstKnock!);
  b.source = w.projectiles.by[i]!;
  b.cast = castAt(w, i);
  b.status = Status.Chill;
  b.time = def.p.chill!;
  b.power = FROST.starBurst;
  if (hasMod(w, Slot.Core, SkillMod.shatterBurst)) b.versusCold = MODS.shatterBurst.bonus;
  const r = def.p.burstRadius! * areaScale(w);
  const hits = strikeCircle(w, x, z, r, b);
  w.events.push(Ev.SkillImpact, Slot.Core, 1, x, z, Math.sin(w.projectiles.yaw[i]!), Math.cos(w.projectiles.yaw[i]!), r, hits);
  if (hits > 0) {
    feedback(w, def.p.burstWeight!, x, z, step.shake);
    swingConnects(w, Slot.Core, x, z);
  }
}
