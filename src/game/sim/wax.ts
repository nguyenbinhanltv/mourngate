import { Ev } from '../core/events';
import { DamageType, EnemyState, EnemyType, Life, Status, Tier, WaxBeat, WaxFlag, WaxState } from '../core/ids';
import { clamp, dist2 } from '../core/math';
import { applyStatus } from './combat';
import { enter, spawnEnemy } from './enemies';
import { insideWedge, pointInHazard } from './hazards';
import { isOpen } from './nav';
import { COMBAT, ENEMIES, STATUS, WAX } from './tuning';
import type { World } from './world';

/**
 * Wax on the floor (docs/wax.md): fire melts it, frost sets it. Soft wax slows everybody who walks in it, set wax is firm
 * floor. Frost that sets a pool holds the foes who stand in it. What is left of a Taperling is a lump, a small soft pool whose
 * wick still burns: several that burn side by side to the end rise as one Clot. Strike what still burns, but not with fire.
 * Where the level has no wax (LevelDef.wax) the pool is off, and nothing here does anything.
 */

/** A blow finds a pool by its rim, and a lump by its wick. */
const reachOf = (w: World, k: number): number => (w.wax.lump[k] ? WAX.lump.wick : w.wax.r[k]!);

function tell(w: World, k: number, beat: number, flags: number): void {
  const p = w.wax;
  w.events.push(Ev.Wax, beat, p.lump[k], p.x[k], p.z[k], 0, 0, p.r[k], 0, flags);
}

function turn(w: World, k: number, state: number, seconds: number, flags: number): void {
  const p = w.wax;
  p.state[k] = state;
  p.t[k] = seconds;
  p.age[k] = 0;
  tell(w, k, state, flags);
}

function end(w: World, k: number): void {
  w.wax.state[k] = WaxState.Off;
  w.wax.used--;
}

/** Lays a pool of radius r that stays as it is for `seconds`. Returns its row, or -1 where the level has no wax. */
export function pour(w: World, x: number, z: number, r: number, seconds: number, lump = 0, state: number = WaxState.Soft): number {
  const p = w.wax;
  if (!p.on) return -1;
  const k = freeRow(w);
  if (p.state[k] === WaxState.Off) p.used++;
  p.x[k] = x;
  p.z[k] = z;
  p.r[k] = r;
  p.lump[k] = lump;
  p.held[k] = 0;
  // No dice of the run: what the floor looks like must not decide what happens on it.
  p.seed[k] = (w.tick * 0.618034 + k * 0.137) % 1;
  turn(w, k, state, seconds, WaxFlag.Poured);
  return k;
}

/** An empty row, or the one that is missed least: the set pool with the least time left, else the soft one. */
function freeRow(w: World): number {
  const p = w.wax;
  let set = -1;
  let soft = 0;
  for (let k = 0; k < p.cap; k++) {
    if (p.state[k] === WaxState.Off) return k;
    if (p.state[k] === WaxState.Set && (set < 0 || p.t[k]! < p.t[set]!)) set = k;
    if (p.t[k]! < p.t[soft]!) soft = k;
  }
  return set < 0 ? soft : set;
}

export function clearWax(w: World): void {
  w.wax.state.fill(WaxState.Off);
  w.wax.used = 0;
}

/** True when (x, z) lies in soft wax. */
export function inSoft(w: World, x: number, z: number): boolean {
  const p = w.wax;
  for (let k = 0, left = p.used; left > 0 && k < p.cap; k++) {
    if (p.state[k] === WaxState.Off) continue;
    left--;
    if (p.state[k] === WaxState.Soft && dist2(x, z, p.x[k]!, p.z[k]!) < p.r[k]! * p.r[k]!) return true;
  }
  return false;
}

/** Share of his pace that somebody keeps who walks at (x, z) and already has only `chilled` of it: two slows do not add up. */
export const waxPace = (w: World, x: number, z: number, chilled: number): number => (chilled > WAX.slow && inSoft(w, x, z) ? WAX.slow : chilled);

// --------------------------------------------------------------------------------------------------- what touches it

/**
 * A blow of the hero passes over a wedge of half angle `half` around yaw. `lumpsOnly`: it is a missile of frost. Those leave
 * pools alone, or whoever shoots frost would firm every floor without meaning to.
 */
export function waxHears(w: World, x: number, z: number, yaw: number, r: number, half: number, dtype: number, lumpsOnly: boolean): void {
  const p = w.wax;
  for (let k = 0, left = p.used; left > 0 && k < p.cap; k++) {
    if (p.state[k] === WaxState.Off) continue;
    left--;
    if (lumpsOnly && !p.lump[k]) continue;
    const reach = reachOf(w, k);
    const dx = p.x[k]! - x;
    const dz = p.z[k]! - z;
    const d = Math.sqrt(dx * dx + dz * dz);
    if (d <= r + reach && insideWedge(dx, dz, d, yaw, half, reach)) hear(w, k, dtype);
  }
}

/** The same for area `hazard` of the hero. */
export function waxHearsArea(w: World, hazard: number): void {
  const p = w.wax;
  for (let k = 0, left = p.used; left > 0 && k < p.cap; k++) {
    if (p.state[k] === WaxState.Off) continue;
    left--;
    if (pointInHazard(w, hazard, p.x[k]!, p.z[k]!, reachOf(w, k))) hear(w, k, w.hazards.dtype[hazard]!);
  }
}

function hear(w: World, k: number, dtype: number): void {
  const p = w.wax;
  const soft = p.state[k] === WaxState.Soft;
  if (!p.lump[k]) {
    if (soft && dtype === DamageType.Frost) {
      turn(w, k, WaxState.Set, WAX.stays, WaxFlag.ByHero);
      holdThem(w, k);
    } else if (!soft && dtype === DamageType.Fire) turn(w, k, WaxState.Soft, WAX.remelt, WaxFlag.ByHero);
    return;
  }
  if (p.age[k]! < WAX.lump.deaf) return;
  if (dtype === DamageType.Fire) {
    if (soft) return;
    turn(w, k, WaxState.Soft, WAX.lump.seconds, WaxFlag.ByHero);
    ageBody(w, k, 0, KEPT);
  } else if (soft && dtype === DamageType.Frost) {
    turn(w, k, WaxState.Set, WAX.lump.thaw, WaxFlag.ByHero);
    holdThem(w, k);
    ageBody(w, k, 0, KEPT);
  } else {
    tell(w, k, soft ? WaxBeat.Out : WaxBeat.Off, WaxFlag.ByHero);
    if (!soft) takeBody(w, k);
    end(w, k);
  }
}

/** Wax that sets holds the feet in it, once per pool. */
function holdThem(w: World, k: number): void {
  const p = w.wax;
  const e = w.enemies;
  if (p.held[k]) return;
  for (let i = 0; i < e.cap; i++) {
    if (e.life[i] !== Life.Alive || e.tier[i] === Tier.Boss || e.state[i] === EnemyState.Spawn || e.y[i]! > 0) continue;
    if (dist2(e.x[i]!, e.z[i]!, p.x[k]!, p.z[k]!) >= p.r[k]! * p.r[k]!) continue;
    p.held[k] = 1;
    const seconds = e.tier[i] === Tier.Elite || ENEMIES[e.type[i]!]!.mass >= WAX.bigMass ? WAX.holdBig : WAX.hold;
    // As long for everybody: what an elite shrugs off of a stun is already in the number.
    applyStatus(w, i, Status.Stun, seconds / STATUS.control[e.tier[i]!]!, 0);
  }
}

/** The body that lies in lump k goes with it. */
const takeBody = (w: World, k: number): void => ageBody(w, k, COMBAT.corpseTime, COMBAT.corpseTime);

/** The body that lies in lump k has lain there for at least `from` and at most `to` seconds. */
function ageBody(w: World, k: number, from: number, to: number): void {
  const e = w.enemies;
  for (let i = 0; i < e.cap; i++) {
    if (e.life[i] !== Life.Dying || e.type[i] !== EnemyType.Taperling || e.deathT[i]! >= COMBAT.corpseTime) continue;
    if (dist2(e.x[i]!, e.z[i]!, w.wax.x[k]!, w.wax.z[k]!) > BODY * BODY) continue;
    e.deathT[i] = clamp(e.deathT[i]!, from, to);
    // What is taken does not get up again for the Thin Veil either.
    if (from > 0) e.ai3[i] = 0;
  }
}
/** A lump that the hero has turned may burn longer than a body lies, and its wick stands on that body. */
const KEPT = COMBAT.corpseTime - WAX.lump.thaw - WAX.lump.seconds;
/** A Taperling falls where it is struck: this is rounding. */
const BODY = 0.1;

// ------------------------------------------------------------------------------------------------------- who pours it

/** Enemy i has just died of damage of type `dtype`. */
export function waxHearsDeath(w: World, i: number, dtype: number): void {
  const e = w.enemies;
  const type = e.type[i];
  if (!w.wax.on || (type !== EnemyType.Taperling && type !== EnemyType.Clot)) return;
  if (type === EnemyType.Clot) {
    pour(w, e.x[i]!, e.z[i]!, WAX.clotDeath.r, WAX.clotDeath.seconds);
    return;
  }
  // It sinks into its own wax and does not fly: the lump has to lie where the player saw it fall.
  e.kx[i] = 0;
  e.kz[i] = 0;
  const { r, seconds, thaw } = WAX.lump;
  const frozen = dtype === DamageType.Frost;
  pour(w, e.x[i]!, e.z[i]!, r, frozen ? thaw : seconds, 1, frozen ? WaxState.Set : WaxState.Soft);
}

/** The falling tallow of a Votary stays where the level keeps wax, and nowhere else. */
export function tallowFalls(w: World, x: number, z: number): void {
  const rooms = w.level.wax;
  if (!w.wax.on || !rooms) return;
  for (let n = 0; n < rooms.length; n++) {
    const [x0, z0, x1, z1] = rooms[n]!;
    if (x < x0 || x > x1 || z < z0 || z > z1) continue;
    pour(w, x, z, WAX.votary.r, WAX.votary.seconds);
    return;
  }
}

// ------------------------------------------------------------------------------------------------------------- time

export function stepWax(w: World, dt: number): void {
  const p = w.wax;
  for (let k = 0, left = p.used; left > 0 && k < p.cap; k++) {
    if (p.state[k] === WaxState.Off) continue;
    left--;
    p.age[k] = p.age[k]! + dt;
    p.t[k] = p.t[k]! - dt;
    if (p.t[k]! > 0) continue;
    const soft = p.state[k] === WaxState.Soft;
    if (!p.lump[k]) {
      if (soft) turn(w, k, WaxState.Set, WAX.stays, 0);
      else end(w, k);
    } else if (!soft) turn(w, k, WaxState.Soft, WAX.lump.seconds, 0);
    else if (!gather(w, k)) {
      tell(w, k, WaxBeat.Out, 0);
      end(w, k);
    }
  }
}

const joins = new Uint8Array(WAX.lump.most);

/** Lump k has burnt down: enough that burn beside it rise with it as one Clot. False when nothing came of it. */
function gather(w: World, k: number): boolean {
  const p = w.wax;
  const { link, least, most, rise, clots } = WAX.lump;
  let n = 1;
  let x = p.x[k]!;
  let z = p.z[k]!;
  joins[0] = k;
  for (let j = 0; j < p.cap && n < most; j++) {
    if (j === k || p.state[j] !== WaxState.Soft || !p.lump[j] || dist2(p.x[j]!, p.z[j]!, p.x[k]!, p.z[k]!) >= link * link) continue;
    joins[n++] = j;
    x += p.x[j]!;
    z += p.z[j]!;
  }
  x /= n;
  z /= n;
  if (n < least || clotsAlive(w) >= clots || !isOpen(w.nav, x, z, ENEMIES[EnemyType.Clot]!.radius)) return false;
  // It belongs to no pack: no gate waits for it, and it hunts at once.
  const i = spawnEnemy(w, EnemyType.Clot, x, z, Tier.Normal, 0, -1, true);
  if (i < 0) return false;
  enter(w.enemies, i, EnemyState.Spawn, rise);
  w.enemies.hp[i] = w.enemies.maxHp[i] = w.enemies.maxHp[i]! * n;
  for (let m = 0; m < n; m++) {
    takeBody(w, joins[m]!);
    end(w, joins[m]!);
  }
  w.events.push(Ev.Wax, WaxBeat.Merge, 1, x, z, 0, 0, link, n);
  return true;
}

function clotsAlive(w: World): number {
  const e = w.enemies;
  let n = 0;
  for (let i = 0; i < e.cap; i++) if (e.life[i] === Life.Alive && e.type[i] === EnemyType.Clot) n++;
  return n;
}
