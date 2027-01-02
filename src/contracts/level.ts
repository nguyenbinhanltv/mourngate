/**
 * LevelDef: the only description of a place. Hand-made levels and the procedural generator both produce it; the sim
 * reads cells, spawns, gates and breakables; the level view reads cells, zones, props and lights.
 * Units are metres, y up, ground at y = 0. yaw 0 faces +Z, forward = (sin yaw, cos yaw).
 */
export const CellType = { Void: 0, Floor: 1, Wall: 2, Low: 3, Pit: 4 } as const;

export type ZoneMood = 'snow' | 'crypt' | 'boss';

export interface ZoneDef {
  id: string;
  /** Shown when the hero enters. */
  name: string;
  mood: ZoneMood;
}

export interface PropPlacement {
  /** Kit piece id = node name in public/assets/env/kit.glb, see docs/art-bible.md. */
  piece: string;
  x: number;
  y?: number;
  z: number;
  rotY?: number;
  scale?: number;
  /** Hide by dithering when the piece stands between camera and hero. Default: pieces taller than 1.2 m. */
  occluder?: boolean;
}

export type LightKind = 'brazier' | 'torch' | 'candles' | 'moonshaft' | 'crystal' | 'fire';
export interface LightDef {
  kind: LightKind;
  x: number;
  y: number;
  z: number;
  /** Defaults per kind live in render/lights.ts. */
  color?: number;
  intensity?: number;
  radius?: number;
}

export interface SpawnMember {
  /** EnemyType */
  type: number;
  count: number;
  /** Tier, default Normal. */
  tier?: number;
}
export interface SpawnGroup {
  id: string;
  x: number;
  z: number;
  /** Members appear inside this radius. */
  spread: number;
  /** Group wakes when the hero comes this close. */
  trigger: number;
  members: SpawnMember[];
  /** 'ambient' stands around, 'ambush' climbs out of the ground when triggered. */
  mode: 'ambient' | 'ambush';
}

export interface GateDef {
  id: string;
  x: number;
  z: number;
  rotY: number;
  width: number;
  /** Opens when all these spawn groups are dead. Empty = open from the start. */
  needs: string[];
  /** Closes behind the hero when the boss fight starts. */
  sealsForBoss?: boolean;
}

/** `basin`: where the grave lights of an undervault can be set on the water (docs/grave-lights.md). */
export type StationKind = 'smith' | 'stash' | 'waypoint' | 'exit' | 'shrine' | 'chest' | 'basin';
export interface StationDef {
  kind: StationKind;
  x: number;
  z: number;
  rotY?: number;
}

/** Where a hero who woke without his skills gets one back. `slot` = SkillSlot; the first of `groups` that wakes brings it, and a small flame stands where the first of them waits. */
export interface EmberDef {
  slot: number;
  groups: readonly string[];
}

/**
 * For as long as he lacks something the pack `group` has no more than `bodies`. At x, z he stands in the night before
 * (sim/night.ts), with his face to the door behind which the bell rings, and there his own body of ash lies when he wakes.
 */
export interface WakingDef {
  group: string;
  bodies: number;
  x: number;
  z: number;
  yaw: number;
  bellX: number;
  bellZ: number;
}

/** A bell the hero may ring once: it wakes a pack and lends him one rule for a while (docs/standing-bells.md). `rule` = BellRule. */
export interface BellDef {
  x: number;
  z: number;
  rotY: number;
  rule: number;
  /** Where its dead climb out: x, z pairs, 8 to 16 of them, free ground of the same room 3.2 to 5.8 m away. */
  places: readonly number[];
}

/** The one optional task of an undervault (docs/contracts.md). Place: Toll = the bell whose hall holds enough dead, Lid = the coffin, Rope = the middle of the three, Grave = the open grave. */
export interface ContractDef {
  /** ContractKind. */
  kind: number;
  x: number;
  z: number;
  rotY: number;
  /** 0 <= seed < 1, already Math.fround: EnemyPool.seed of the one in the coffin, so eliteName(seed) is his name before he is seen. */
  seed: number;
  /** Three different Affix bits: the first ones for the one in the coffin, one each on the rope. */
  gifts: readonly number[];
  /** Lid: packs per nail, else 0. */
  every: number;
  /** Toll: index in LevelDef.bells, else -1. */
  bell: number;
  /** Grave: where the one who is to lie in it stands asleep. */
  from?: { x: number; z: number };
}

export interface LevelDef {
  id: string;
  name: string;
  seed: number;
  /** Grid size in cells of CELL metres. Cell (cx, cz) covers originX + cx*CELL .. +CELL. */
  w: number;
  h: number;
  originX: number;
  originZ: number;
  /** CellType per cell, row-major, z first: index = cz * w + cx. */
  cells: Uint8Array;
  /** Zone index per cell (into zones). */
  zone: Uint8Array;
  zones: ZoneDef[];
  props: PropPlacement[];
  lights: LightDef[];
  breakables: { kind: number; x: number; z: number; rotY: number }[];
  spawns: SpawnGroup[];
  gates: GateDef[];
  stations: StationDef[];
  /** Standing bells. Left out: none. */
  bells?: readonly BellDef[];
  /** Still water below the floor of these rectangles (x0, z0, x1, z1); it shows where the floor is gone. The third mood has its own everywhere. Left out: none. */
  pools?: readonly (readonly [number, number, number, number])[];
  /** In the order in which the skills are to come. Left out: none come back here. */
  embers?: readonly EmberDef[];
  /** A softer beginning for him. Left out: none. */
  waking?: WakingDef;
  /** Rooms (x0, z0, x1, z1) where wax stays on the floor (docs/wax.md). Left out: nowhere, and who works with it does without. */
  wax?: readonly (readonly [number, number, number, number])[];
  /** What the ringers ask for here. Left out: nothing. */
  contract?: ContractDef;
  heroSpawn: { x: number; z: number; yaw: number };
  /** `type`: EnemyType of the great enemy. Left out: the round decides in the Trial, everywhere else it is Osmund. */
  boss: { x: number; z: number; arenaRadius: number; type?: number } | null;
}
