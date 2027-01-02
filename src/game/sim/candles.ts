import { Ev } from '../core/events';
import { DamageType, Light, LIGHT_COUNT } from '../core/ids';
import { clamp01, dist2 } from '../core/math';
import { findSpot } from './director';
import { spawnBurst } from './hazards';
import { Source } from './ledger';
import { dropGlobe } from './loot';
import { CANDLES, NAV } from './tuning';
import { CANDLE_PLACES, type CandleSim, type World } from './world';

/**
 * The candles of a vigil (docs/vigil-candles.md). After every second wave three of the town's dead each hold out a light.
 * Whoever stands by one keeps it until he falls: it gives him something and asks for something. Nobody has to take any.
 * The rules ask `keeps` where something is worked out; nothing here changes the hero's stats, which the game layer writes anew.
 */

export const createCandles = (): CandleSim => ({
  kept: 0, taken: 0, order: new Int8Array(LIGHT_COUNT).fill(-1),
  offer: new Int8Array(CANDLE_PLACES).fill(-1), x: new Float32Array(CANDLE_PLACES), z: new Float32Array(CANDLE_PLACES),
  t: 0, by: -1, held: 0, slain: 0,
});

/** True while he keeps this Light. */
export const keeps = (w: World, light: number): boolean => (w.candles.kept & (1 << light)) !== 0;

/** True while candles stand that he can still choose from. */
export const candlesStand = (w: World): boolean => w.candles.offer[0]! >= 0;

/** Three lights he does not keep yet rise around him. False when fewer are left: then none do. */
export function offerCandles(w: World): boolean {
  const c = w.candles;
  if (LIGHT_COUNT - c.taken < CANDLE_PLACES) return false;
  // Near the middle of the ring, so that all three are in the picture and none stands among the dressing.
  const { x, z } = w.hero;
  const pull = Math.min(1, CANDLES.pull / Math.max(Math.hypot(x, z), 1e-6));
  let drawn = 0;
  for (let k = 0; k < CANDLE_PLACES; k++) {
    let light = w.rng.int(0, LIGHT_COUNT - 1);
    while ((c.kept | drawn) & (1 << light)) light = (light + 1) % LIGHT_COUNT;
    drawn |= 1 << light;
    const [dx, dz] = CANDLES.places[k]!;
    spot.x = x * pull + dx;
    spot.z = z * pull + dz;
    findSpot(w, spot.x, spot.z, 0, CANDLES.room, NAV.radii[1], spot);
    c.offer[k] = light;
    c.x[k] = spot.x;
    c.z[k] = spot.z;
  }
  c.t = c.held = 0;
  c.by = -1;
  w.events.push(Ev.CandlesLit, 0, 0, x * pull, z * pull);
  return true;
}
const spot = { x: 0, z: 0 };

/** Counts while he stands by one. True in the step in which he has chosen. */
export function stepCandles(w: World, dt: number): boolean {
  const c = w.candles;
  const h = w.hero;
  if (!candlesStand(w) || h.dead) return false;
  c.t += dt;
  // Nobody takes one because it rose at his feet.
  if (c.t < CANDLES.rise) return false;
  let by = -1;
  for (let k = 0; k < CANDLE_PLACES; k++) if (dist2(h.x, h.z, c.x[k]!, c.z[k]!) < CANDLES.reach * CANDLES.reach) by = k;
  if (by !== c.by) c.held = 0;
  c.by = by;
  if (by < 0) return false;
  c.held = clamp01(c.held + dt / CANDLES.dwell);
  if (c.held < 1) return false;
  const light = c.offer[by]!;
  c.kept |= 1 << light;
  c.order[c.taken++] = light;
  w.events.push(Ev.CandleKept, light, by, c.x[by]!, c.z[by]!);
  c.offer.fill(-1);
  c.by = -1;
  c.held = 0;
  return true;
}

/** The dead come again: what he has not chosen goes out. */
export function snuffCandles(w: World): void {
  const c = w.candles;
  if (!candlesStand(w)) return;
  for (let k = 0; k < CANDLE_PLACES; k++) w.events.push(Ev.CandleOut, c.offer[k]!, k, c.x[k]!, c.z[k]!);
  c.offer.fill(-1);
  c.by = -1;
  c.held = 0;
}

/** Somebody has fallen: the Midwife counts, and with the Gravedigger he bursts. */
export function candlesHearDeath(w: World, i: number): void {
  const c = w.candles;
  if (c.kept === 0) return;
  const e = w.enemies;
  const x = e.x[i]!;
  const z = e.z[i]!;
  if (keeps(w, Light.Midwife) && ++c.slain >= CANDLES.midwife.every) {
    c.slain = 0;
    dropGlobe(w, x, z);
  }
  const { gravedigger } = CANDLES;
  if (keeps(w, Light.Gravedigger)) spawnBurst(w, x, z, gravedigger.radius, e.maxHp[i]! * gravedigger.life, DamageType.Physical, gravedigger.delay, gravedigger.knock, Source.Candle);
}

/** Share of a cooldown that is left to wait. */
export function candleCooldown(w: World, evade: boolean): number {
  if (evade) return keeps(w, Light.Lamplighter) ? CANDLES.lamplighter.evade : 1;
  return keeps(w, Light.Sexton) ? CANDLES.sexton.cooldown : 1;
}

/** Only for reports and tests: he keeps this one from now on, as if he had stood by it. */
export function keepLight(w: World, light: number): void {
  const c = w.candles;
  if (keeps(w, light)) return;
  c.kept |= 1 << light;
  c.order[c.taken++] = light;
}
