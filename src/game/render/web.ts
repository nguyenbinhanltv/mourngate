import type { BossFight } from '../sim/boss';

/** Less than between two nails: a hero who stands still gets the next one on the very same spot. */
const SAME = 0.4;

/**
 * True when the web of the Coffinwright keeps the nail that comes down at (x, z), `since` seconds after it landed (below 0 =
 * in the air). One that falls close to another only drives that one deeper.
 */
export function staysInWeb(f: BossFight, x: number, z: number, since: number): boolean {
  for (let n = 0; n < f.nails; n++) if (f.nailX[n] === x && f.nailZ[n] === z && Math.abs(f.nailT[n]! - since) < SAME) return true;
  return false;
}
