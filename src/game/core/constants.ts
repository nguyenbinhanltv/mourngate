/** Engine-wide constants. Gameplay numbers live in sim/tuning.ts. */
export const FIXED_DT = 1 / 60;
export const MAX_ACCUMULATOR = 0.1;

/** Pool capacities. Pools never grow: a full pool drops the newest request. */
export const CAP = {
  enemies: 96,
  projectiles: 128,
  hazards: 96,
  loot: 128,
  breakables: 192,
  events: 1024,
  decals: 192,
} as const;

/** Nav cell in metres. LevelDef.cells uses the same grid. */
export const CELL = 0.5;
export const TAU = Math.PI * 2;
