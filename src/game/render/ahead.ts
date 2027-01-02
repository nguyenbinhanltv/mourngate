import { EnemyType } from '../core/ids';
import { CAMERA } from './camera';

/**
 * Somebody large between the camera and the hero covers him from head to foot. The hero is then drawn as if he stood in front:
 * only his depth moves, along the view ray, so he keeps his place on the screen, his light and the order of his own parts.
 */

/** From this radius on a body counts as large, metres: haulers and the great enemies. Behind the others his head stays free. */
const LARGE = 0.6;
/** The hero as far as it matters here: half his width, and his height. */
const HERO = { half: 0.35, tall: 1.85 } as const;
/** Bodies are narrower than the circle they stand on. */
const SOLID = 0.7;
/** What a body holds in front of itself, metres: a club, a censer, a lid. */
const REACH = 1;
/**
 * How far the great enemies reach from their middle, metres: the arms with their bells, the pipes on a bent back, the maul.
 * All of it hides the hero as well as the trunk does, also when the trunk stands beside or behind him.
 */
export const LIMBS: Readonly<Record<number, number>> = { [EnemyType.Boss]: 4.2, [EnemyType.Wright]: 3 };
/**
 * Draw order of the great enemies, before everything else that is solid: while they alone are in the depth buffer, what lies behind them
 * can be drawn on them (telegraphs.ts), and on nobody else.
 */
export const GREAT_ORDER = -2;

/** Shares of the hero that are covered: below the first he stays where he is, from the second on he is in front. */
const FROM = 0.5;
const TO = 0.75;

const PITCH = (CAMERA.pitchDeg * Math.PI) / 180;
const RISE = Math.tan(PITCH);
const SLANT = Math.cos(PITCH);

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

/**
 * Share of the hero, 0 to 1, behind a body of this radius and height that stands `side` metres beside him and `near` metres
 * closer to the camera. The view falls at a fixed angle: what stands further in front must be higher to cover him.
 */
export function covered(side: number, near: number, radius: number, height: number): number {
  if (radius < LARGE || near <= 0) return 0;
  const r = radius * SOLID;
  const up = clamp01((height - Math.max(0, near - r) * RISE) / HERO.tall);
  const across = clamp01((r + HERO.half - Math.abs(side)) / (2 * HERO.half));
  return up * across;
}

/** The same for limbs that reach `limbs` metres to every side: nobody knows here where they are at the moment, so he counts as covered wherever they can be. */
export function coveredByLimbs(side: number, near: number, limbs: number, height: number): number {
  const width = 2 * HERO.half;
  const up = clamp01((height - Math.max(0, near - limbs) * RISE) / HERO.tall);
  return up * clamp01((limbs - Math.abs(side)) / width) * clamp01((near + limbs) / width);
}

/** How far that share brings him forward, 0 to 1. */
export const forward = (share: number): number => {
  const t = clamp01((share - FROM) / (TO - FROM));
  return t * t * (3 - 2 * t);
};

/** Metres along the view ray that bring the hero in front of a body whose middle is `near` metres closer to the camera. */
export const pullOf = (near: number, radius: number): number => (near + radius + REACH) / SLANT;
