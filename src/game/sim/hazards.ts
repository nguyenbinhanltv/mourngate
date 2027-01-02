import { CAP, FIXED_DT } from '../core/constants';
import { Ev, HitFlag } from '../core/events';
import { BuffId, ClassId, DamageType, HazardKind, HazardShape, Life, Slot, Status } from '../core/ids';
import { yawOf } from '../core/math';
import { SkillMod } from '../systems/skill-tree';
import { breakInHazard } from './breakables';
import { applyStatus, areaScale, damageEnemy, damageHero, debuffHero, feedback, giveLife, hasMod, holdHero, pushHero, setBlow, strikeEnemy } from './combat';
import { skillSource, Source } from './ledger';
import { lineOfSight, queryEnemies } from './nav';
import { HAZARD, MODS, SKILLS } from './tuning';
import { waxHearsArea } from './wax';
import { HIT_WORDS, NO_SLOT, type HazardPool, type World } from './world';

/**
 * Ground areas of both teams. Life of a hazard: wind-up (`windup` seconds, nothing happens), then it fires: everything
 * inside is hit once. After that it stays for `dur` seconds and either
 *  - ticks: `tickEvery` > 0, everything inside is hit again every tick, or
 *  - sweeps: `tickEvery` = 0, it may grow and move, and whatever it touches for the first time is hit.
 */
export interface HazardSpec {
  kind: number;
  shape: number;
  /** 0 = hero's, 1 = enemy's. */
  team: number;
  x: number;
  z: number;
  /** Shape sizes as in HazardPool. */
  r: number;
  r2?: number;
  yaw?: number;
  windup?: number;
  dur?: number;
  /**
   * Per hit. Hero hazards with a skill `slot`: weapon damage coefficient, rolled per target. Everything else: final
   * amount before the hero's armour (enemy code has already applied tier and difficulty).
   */
  damage?: number;
  dtype?: number;
  tickEvery?: number;
  /** Enemy index; its death cancels the wind-up unless `keep`. */
  owner?: number;
  slot?: number;
  vx?: number;
  vz?: number;
  /** Radius growth, m/s. A ring keeps its width. */
  grow?: number;
  gap?: number;
  /** Status bit for everything hit. Heroes know Chill, Burn (power = damage per second), Frozen and Stun (= held). */
  status?: number;
  statusTime?: number;
  statusPower?: number;
  knock?: number;
  weight?: number;
  keep?: boolean;
  /** Credit or blame as in HazardPool.by; -1 = the skill in `slot`. */
  by?: number;
}

const near = new Int16Array(CAP.enemies);

const scratch: Required<HazardSpec> = {
  kind: 0, shape: 0, team: 0, x: 0, z: 0, r: 0, r2: 0, yaw: 0, windup: 0, dur: 0, damage: 0, dtype: 0, tickEvery: 0, owner: -1,
  slot: NO_SLOT, vx: 0, vz: 0, grow: 0, gap: 0, status: 0, statusTime: 0, statusPower: 0, knock: 0, weight: 0, keep: false, by: -1,
};

/** The shared spec with every optional field back at its default. Fill it and pass it to spawnHazard at once. */
export function hazardSpec(kind: number, shape: number, team: number, x: number, z: number, r: number): Required<HazardSpec> {
  const s = scratch;
  s.kind = kind;
  s.shape = shape;
  s.team = team;
  s.x = x;
  s.z = z;
  s.r = r;
  s.r2 = 0;
  s.yaw = 0;
  s.windup = 0;
  s.dur = 0;
  s.damage = 0;
  s.dtype = DamageType.Physical;
  s.tickEvery = 0;
  s.owner = -1;
  s.slot = NO_SLOT;
  s.vx = 0;
  s.vz = 0;
  s.grow = 0;
  s.gap = 0;
  s.status = 0;
  s.statusTime = 0;
  s.statusPower = 0;
  s.knock = 0;
  s.weight = 0;
  s.keep = false;
  s.by = -1;
  return s;
}

/** Returns the hazard index, or -1 when the pool is full. */
export function spawnHazard(w: World, spec: HazardSpec): number {
  const h = w.hazards;
  let i = 0;
  while (i < h.cap && h.active[i]) i++;
  if (i === h.cap) return -1;
  h.active[i] = 1;
  h.used++;
  h.kind[i] = spec.kind;
  h.shape[i] = spec.shape;
  h.team[i] = spec.team;
  h.x[i] = spec.x;
  h.z[i] = spec.z;
  h.yaw[i] = spec.yaw ?? 0;
  h.r[i] = spec.r;
  h.r2[i] = spec.r2 ?? 0;
  h.t[i] = 0;
  h.windup[i] = spec.windup ?? 0;
  h.dur[i] = spec.dur ?? 0;
  h.fired[i] = 0;
  h.damage[i] = spec.damage ?? 0;
  h.dtype[i] = spec.dtype ?? DamageType.Physical;
  h.tickEvery[i] = spec.tickEvery ?? 0;
  h.tick[i] = h.tickEvery[i]!;
  h.owner[i] = spec.owner ?? -1;
  h.slot[i] = spec.slot ?? NO_SLOT;
  h.vx[i] = spec.vx ?? 0;
  h.vz[i] = spec.vz ?? 0;
  h.grow[i] = spec.grow ?? 0;
  h.gap[i] = spec.gap ?? 0;
  h.hits.fill(0, i * HIT_WORDS, (i + 1) * HIT_WORDS);
  h.hitHero[i] = 0;
  h.status[i] = spec.status ?? 0;
  h.statusTime[i] = spec.statusTime ?? 0;
  h.statusPower[i] = spec.statusPower ?? 0;
  h.knock[i] = spec.knock ?? 0;
  h.weight[i] = spec.weight ?? 0;
  h.keep[i] = spec.keep ? 1 : 0;
  h.lead[i] = h.toll[i] = 0;
  const by = spec.by ?? -1;
  h.by[i] = by >= 0 ? by : spec.team === 1 ? 0 : h.slot[i] === NO_SLOT ? Source.None : skillSource(w.hero.classId, h.slot[i]!);
  w.events.push(Ev.HazardSpawn, i, spec.kind, spec.x, spec.z, Math.sin(h.yaw[i]!), Math.cos(h.yaw[i]!), h.windup[i], h.r[i]);
  return i;
}

/** An extra explosion of the hero (powers, reactions, modifiers). Dropped when enemy telegraphs may need the slot. */
export function spawnBurst(w: World, x: number, z: number, r: number, amount: number, dtype: number, delay: number, knock: number, source: number): number {
  if (w.hazards.used >= w.hazards.cap - HAZARD.reserve) return -1;
  const s = hazardSpec(HazardKind.HeroPillar, HazardShape.Circle, 0, x, z, r);
  s.windup = delay;
  s.damage = amount;
  s.dtype = dtype;
  s.knock = knock;
  s.by = source;
  return spawnHazard(w, s);
}

export function freeHazard(w: World, i: number): void {
  if (!w.hazards.active[i]) return;
  w.hazards.active[i] = 0;
  w.hazards.used--;
}

/**
 * The owner died: its wind-ups stop, areas that already went off (or are meant to outlive it) stay without an owner.
 * With `kind` only wind-ups of that HazardKind stop: the owner was interrupted.
 */
export function cancelHazards(w: World, owner: number, kind = -1): void {
  const h = w.hazards;
  for (let i = 0; i < h.cap; i++) {
    if (!h.active[i] || h.owner[i] !== owner) continue;
    if (kind >= 0) {
      if (h.kind[i] === kind && !h.fired[i] && !h.keep[i]) freeHazard(w, i);
      continue;
    }
    if (h.fired[i] || h.keep[i]) h.owner[i] = -1;
    else freeHazard(w, i);
  }
}

/** True when a body of radius `pad` at (x, z) touches the area, whatever its phase. A negative pad shrinks the area. */
export function pointInHazard(w: World, i: number, x: number, z: number, pad: number): boolean {
  const h = w.hazards;
  const dx = x - h.x[i]!;
  const dz = z - h.z[i]!;
  const r = h.r[i]!;
  const r2 = h.r2[i]!;
  const d2 = dx * dx + dz * dz;
  const reach = r + pad;
  const shape = h.shape[i];
  if (shape === HazardShape.Rect) {
    const s = Math.sin(h.yaw[i]!);
    const c = Math.cos(h.yaw[i]!);
    const along = dx * s + dz * c;
    const side = dx * c - dz * s;
    return along >= -pad && along <= reach && Math.abs(side) <= r2 + pad;
  }
  if (reach < 0 || d2 > reach * reach) return false;
  if (shape === HazardShape.Circle) return true;
  const d = Math.sqrt(d2);
  if (shape === HazardShape.Ring) {
    if (d < r2 - pad) return false;
    const gap = h.gap[i]!;
    if (gap <= 0 || d < 1e-4) return true;
    // Safe only when the whole body fits into the opening.
    return !insideWedge(dx, dz, d, h.yaw[i]!, gap, -pad);
  }
  return insideWedge(dx, dz, d, h.yaw[i]!, r2, pad);
}

/** Wedge of half angle `half` around yaw, widened by `pad` metres. (dx, dz) is relative to its tip, d its length. */
export function insideWedge(dx: number, dz: number, d: number, yaw: number, half: number, pad: number): boolean {
  if (d <= pad) return true;
  let off = Math.abs(yawOf(dx, dz) - yaw) % (Math.PI * 2);
  if (off > Math.PI) off = Math.PI * 2 - off;
  const over = off - half;
  if (pad >= 0) return over <= 0 || (over < Math.PI / 2 && d * Math.sin(over) <= pad);
  return over <= 0 && (over <= -Math.PI / 2 || d * Math.sin(-over) >= -pad);
}

/** Advances wind-ups, fires, ticks, sweeps and ends every ground area. */
export function stepHazards(w: World, dt: number): void {
  const h = w.hazards;
  if (h.used === 0) return;
  for (let i = 0; i < h.cap; i++) {
    if (!h.active[i]) continue;
    // The warning of an enemy that a blow holds waits with it, or the blow would land before the arm.
    if (!h.fired[i] && h.owner[i]! >= 0 && w.enemies.held[h.owner[i]!]) continue;
    h.t[i] = h.t[i]! + dt;
    if (!h.fired[i]) {
      if (h.t[i]! < h.windup[i]! - 1e-6) continue;
      h.fired[i] = 1;
      w.events.push(Ev.HazardFire, i, h.kind[i]!, h.x[i]!, h.z[i]!, Math.sin(h.yaw[i]!), Math.cos(h.yaw[i]!), h.r[i]!, h.toll[i]! || h.dtype[i]!, h.team[i] === 0 ? h.by[i]! : 0);
      strike(w, i);
      breakInHazard(w, i);
      if (h.dur[i]! <= 0) freeHazard(w, i);
      continue;
    }
    if (h.t[i]! >= h.windup[i]! + h.dur[i]! - 1e-6) {
      freeHazard(w, i);
      continue;
    }
    h.x[i] = h.x[i]! + h.vx[i]! * dt;
    h.z[i] = h.z[i]! + h.vz[i]! * dt;
    if (h.grow[i] !== 0) {
      h.r[i] = h.r[i]! + h.grow[i]! * dt;
      if (h.shape[i] === HazardShape.Ring) h.r2[i] = Math.max(0, h.r2[i]! + h.grow[i]! * dt);
    }
    if (h.tickEvery[i]! > 0) {
      h.tick[i] = h.tick[i]! - dt;
      if (h.tick[i]! <= 1e-6) {
        h.tick[i] = h.tick[i]! + h.tickEvery[i]!;
        if (h.lead[i] === i + 1) h.hits.fill(0, i * HIT_WORDS, (i + 1) * HIT_WORDS);
        strike(w, i);
      }
    } else {
      strike(w, i);
      if (h.grow[i] !== 0 || h.vx[i] !== 0 || h.vz[i] !== 0) breakInHazard(w, i);
    }
  }
}

function strike(w: World, i: number): void {
  if (w.hazards.team[i] === 0) strikeEnemies(w, i);
  else strikeHero(w, i);
}

/** Starless Winter: falls from above, so walls between its centre and a target do not matter. */
const isStorm = (h: HazardPool, i: number): boolean => h.kind[i] === HazardKind.HeroFrostField && h.slot[i] === Slot.Ultimate;

/** True when a body of radius `pad` at (x, z) stands in a Starless Winter that is still raging. */
export function inStorm(w: World, x: number, z: number, pad: number): boolean {
  const h = w.hazards;
  for (let i = 0; i < h.cap; i++) if (h.active[i] && isStorm(h, i) && pointInHazard(w, i, x, z, pad)) return true;
  return false;
}

function strikeEnemies(w: World, i: number): void {
  const h = w.hazards;
  const e = w.enemies;
  if (h.kind[i] === HazardKind.HeroSanctuary) healInside(w, i);
  if (h.damage[i] === 0 && h.status[i] === 0) return;
  waxHearsArea(w, i);
  const x = h.x[i]!;
  const z = h.z[i]!;
  const once = h.tickEvery[i] === 0;
  // Areas that share a mask strike everybody once per tick of the first one.
  const lead = h.lead[i]!;
  const masked = once || lead > 0;
  const mask = (lead > 0 ? lead - 1 : i) * HIT_WORDS;
  const storm = isStorm(h, i);
  const slot = h.slot[i]!;
  const n = queryEnemies(w, x, z, h.r[i]!, near);
  let hits = 0;
  let kills = 0;
  for (let k = 0; k < n; k++) {
    const t = near[k]!;
    const word = mask + (t >> 5);
    const bit = 1 << (t & 31);
    if (masked && h.hits[word]! & bit) continue;
    if (e.life[t] !== Life.Alive || !pointInHazard(w, i, e.x[t]!, e.z[t]!, e.radius[t]!)) continue;
    if (!storm && !lineOfSight(w.nav, x, z, e.x[t]!, e.z[t]!)) continue;
    if (masked) h.hits[word] = h.hits[word]! | bit;
    const dx = e.x[t]! - x;
    const dz = e.z[t]! - z;
    const d = Math.sqrt(dx * dx + dz * dz);
    const ux = d > 1e-4 ? dx / d : Math.sin(h.yaw[i]!);
    const uz = d > 1e-4 ? dz / d : Math.cos(h.yaw[i]!);
    if (h.damage[i]! > 0) {
      if (slot === NO_SLOT) damageEnemy(w, t, h.damage[i]!, h.dtype[i]!, 0, ux, uz, h.knock[i]!, h.by[i]!);
      else {
        const b = setBlow(slot, h.damage[i]!, h.dtype[i]!, once ? h.weight[i]! : 0, h.knock[i]!);
        // The skill's stagger value is for the whole area, however many ticks it takes.
        if (!once) b.stagger = h.tickEvery[i]! / h.dur[i]!;
        b.source = h.by[i]!;
        b.cast = w.tick + 1 - Math.round(h.t[i]! / FIXED_DT);
        strikeEnemy(w, t, b, ux, uz);
      }
    }
    hits++;
    if (e.life[t] !== Life.Alive) kills++;
    else if (h.status[i]) applyStatus(w, t, h.status[i]!, h.statusTime[i]!, h.statusPower[i]!);
    if (storm && hasMod(w, Slot.Ultimate, SkillMod.blackIce)) applyStatus(w, t, Status.Vulnerable, MODS.blackIce.vulnerable, 0);
  }
  if (storm && hits > 0 && hasMod(w, Slot.Ultimate, SkillMod.devour)) feedStorm(w, i, hits, kills);
  if (hits > 0 && once && h.weight[i]! > 0) {
    feedback(w, h.weight[i]!, x, z);
    h.weight[i] = 0;
  }
}

/** Devour: heals per enemy struck, grows per kill. */
function feedStorm(w: World, i: number, hits: number, kills: number): void {
  const { heal, grow, growMax } = MODS.devour;
  giveLife(w, w.stats.maxHp * heal * hits);
  const widest = SKILLS[ClassId.Rimebinder]![Slot.Ultimate]!.radius * areaScale(w) + growMax;
  w.hazards.r[i] = Math.min(widest, w.hazards.r[i]! + grow * kills);
}

function healInside(w: World, i: number): void {
  const hero = w.hero;
  if (!hero.dead && pointInHazard(w, i, hero.x, hero.z, hero.radius)) giveLife(w, w.stats.maxHp * MODS.sanctuary.heal * w.hazards.tickEvery[i]!);
}

function strikeHero(w: World, i: number): void {
  const h = w.hazards;
  const hero = w.hero;
  const once = h.tickEvery[i] === 0;
  if (hero.dead || (once && h.hitHero[i]) || !pointInHazard(w, i, hero.x, hero.z, HAZARD.heroPad)) return;
  const heavy = once && h.weight[i]! >= 2;
  if (h.damage[i]! > 0) {
    const flags = (heavy ? HitFlag.Heavy : 0) | (once ? 0 : HitFlag.Dot);
    // An evaded area does not count as spent: a ring that is still there after the evade hits.
    if (damageHero(w, h.damage[i]!, h.owner[i]!, flags, h.dtype[i]!, h.by[i]!) < 0) return;
  } else if (hero.iframes > 0) return;
  h.hitHero[i] = 1;
  if (hero.dead) return;
  if (h.knock[i] !== 0) pushHero(w, hero.x - h.x[i]!, hero.z - h.z[i]!, h.knock[i]!);
  const status = h.status[i]!;
  const seconds = h.statusTime[i]!;
  if (status & Status.Chill) debuffHero(w, BuffId.Chilled, seconds, 0);
  if (status & Status.Burn) debuffHero(w, BuffId.Burning, seconds, h.statusPower[i]!, h.by[i]!);
  if (status & (Status.Frozen | Status.Stun)) holdHero(w, seconds);
  if (h.kind[i] === HazardKind.PoisonPool) debuffHero(w, BuffId.Poisoned, HAZARD.linger, (h.damage[i]! / Math.max(h.tickEvery[i]!, 0.1)) * HAZARD.lingerShare, h.by[i]!);
}
