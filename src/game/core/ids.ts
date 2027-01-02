/** Numeric ids shared by sim, views, UI and data. Order is part of save games and texture rows: only append. */

/** Action-bar slots. `Swap` is the weapon / class stance swap. */
export const Slot = { Basic: 0, Core: 1, Tactical: 2, Guard: 3, Ultimate: 4, Swap: 5, Evade: 6, Potion: 7 } as const;
export type SkillSlot = (typeof Slot)[keyof typeof Slot];
export const SLOT_COUNT = 8;

export const ClassId = { Penitent: 0, Rimebinder: 1 } as const;
export type ClassIdT = (typeof ClassId)[keyof typeof ClassId];

export const DamageType = { Physical: 0, Holy: 1, Fire: 2, Frost: 3, Shadow: 4, Bleed: 5, Poison: 6 } as const;
export type DamageTypeT = (typeof DamageType)[keyof typeof DamageType];

/**
 * `Boss` is Osmund, the first great enemy; whether a body is one at all says its Tier. `Puppet` hangs in the practice yard. A
 * `Taperling` is a candle that walks, a `Clot` what becomes of several (sim/wax.ts).
 */
export const EnemyType = { Husk: 0, Votary: 1, Hauler: 2, Oathbound: 3, Boss: 4, Wright: 5, Puppet: 6, Taperling: 7, Clot: 8 } as const;
export type EnemyTypeT = (typeof EnemyType)[keyof typeof EnemyType];
export const ENEMY_TYPE_COUNT = 9;
/** Folder under public/assets/characters for each enemy type. */
export const ENEMY_ASSET = ['husk', 'votary', 'hauler', 'oathbound', 'cantor', 'wright', 'puppet', 'taperling', 'clot'] as const;

export const Tier = { Normal: 0, Champion: 1, Elite: 2, Boss: 3 } as const;

export const Life = { Free: 0, Alive: 1, Dying: 2 } as const;

/** Elite affix bits. */
export const Affix = {
  Frozen: 1 << 0,
  Explosive: 1 << 1,
  Vampiric: 1 << 2,
  Waller: 1 << 3,
  Hasted: 1 << 4,
  Shielded: 1 << 5,
  Plagued: 1 << 6,
  Stormcaller: 1 << 7,
} as const;
export const AFFIX_NAMES: Readonly<Record<number, string>> = {
  [Affix.Frozen]: 'Frostbound',
  [Affix.Explosive]: 'Volatile',
  [Affix.Vampiric]: 'Bloodfed',
  [Affix.Waller]: 'Gravewalled',
  [Affix.Hasted]: 'Frenzied',
  [Affix.Shielded]: 'Warded',
  [Affix.Plagued]: 'Blighted',
  [Affix.Stormcaller]: 'Stormcalled',
};

/** Status bits mirrored in EnemyPool.status for the views. */
export const Status = {
  Chill: 1 << 0,
  Frozen: 1 << 1,
  Burn: 1 << 2,
  Bleed: 1 << 3,
  Vulnerable: 1 << 4,
  Stun: 1 << 5,
  Staggered: 1 << 6,
  Pulled: 1 << 7,
  Warded: 1 << 8,
} as const;

/**
 * Clip ids. Every character GLB names its clips with the lower-case key (idle, walk, run, attack1 ...). A character
 * may omit clips; the view falls back as listed in CLIP_FALLBACK.
 */
export const Anim = {
  Idle: 0,
  Walk: 1,
  Run: 2,
  Attack1: 3,
  Attack2: 4,
  Attack3: 5,
  Core: 6,
  Tactical: 7,
  Guard: 8,
  Ultimate: 9,
  Evade: 10,
  Hit: 11,
  Stun: 12,
  Death: 13,
  Spawn: 14,
  Special1: 15,
  Special2: 16,
  Special3: 17,
  Roar: 18,
  Death2: 19,
} as const;
export type AnimId = (typeof Anim)[keyof typeof Anim];
export const ANIM_COUNT = 20;
export const ANIM_NAMES = [
  'idle', 'walk', 'run', 'attack1', 'attack2', 'attack3', 'core', 'tactical', 'guard', 'ultimate',
  'evade', 'hit', 'stun', 'death', 'spawn', 'special1', 'special2', 'special3', 'roar', 'death2',
] as const;
export const CLIP_FALLBACK: Readonly<Record<number, AnimId>> = {
  1: 2, 2: 1, 4: 3, 5: 3, 6: 3, 7: 6, 8: 3, 9: 6, 10: 2, 11: 0, 12: 11, 13: 12, 14: 0, 15: 3, 16: 15, 17: 15, 18: 0, 19: 13,
};
/** Clips whose phase loops; every other clip plays once from 0 to 1. */
export const LOOPING: ReadonlySet<number> = new Set([0, 1, 2, 12]);

export const ProjectileKind = { WaxOrb: 0, BoneSpear: 1, FrostShard: 2, HolyLance: 3, Ember: 4, BossOrb: 5, FrostOrb: 6 } as const;
export type ProjectileKindT = (typeof ProjectileKind)[keyof typeof ProjectileKind];

export const HazardShape = { Circle: 0, Ring: 1, Cone: 2, Rect: 3 } as const;
/** What a hazard looks like and does. Red kinds hurt the hero, the rest belong to the hero. */
export const HazardKind = {
  SlamRed: 0,
  MortarRed: 1,
  ConeRed: 2,
  LineRed: 3,
  RingRed: 4,
  VolatileOrb: 5,
  FrostBomb: 6,
  FirePatch: 7,
  PoisonPool: 8,
  LightningMark: 9,
  WardWall: 10,
  BellToll: 11,
  HeroSanctuary: 12,
  HeroFrostField: 13,
  HeroPillar: 14,
  CoffinNail: 15,
  Cord: 16,
} as const;
export type HazardKindT = (typeof HazardKind)[keyof typeof HazardKind];

export const LootKind = { Gold: 0, HealthGlobe: 1, Item: 2, Material: 3, Potion: 4 } as const;
export const Rarity = { Common: 0, Magic: 1, Rare: 2, Legendary: 3, Unique: 4 } as const;
export type RarityT = (typeof Rarity)[keyof typeof Rarity];
export const RARITY_NAMES = ['Common', 'Magic', 'Rare', 'Legendary', 'Unique'] as const;

export const BreakableKind = { Urn: 0, Crate: 1, Barrel: 2 } as const;

export const BuffId = {
  Aegis: 0, Requiem: 1, Fervour: 2, Haste: 3, Fortified: 4, Chilled: 5, Burning: 6, Poisoned: 7, Shrine: 8,
  /** The rule a standing bell lends: BellDead + BellRule. */
  BellDead: 9, BellVow: 10, BellStep: 11, BellFar: 12,
} as const;

/** What makes a standing bell toll while it is lent to the hero (docs/standing-bells.md). */
export const BellRule = { Dead: 0, Vow: 1, Step: 2, Far: 3 } as const;
/** Called: struck, its dead are on their way. Held: its rule holds. Spent: silent for the rest of the run. */
export const BellState = { Unrung: 0, Called: 1, Held: 2, Spent: 3 } as const;
/** Why a rule ended. */
export const BellEnd = { RanOut: 0, HeroFell: 1, OtherBell: 2, Silenced: 3 } as const;

/** Whose candle he keeps through a vigil (docs/vigil-candles.md). Each gives something and asks for something. */
export const Light = { Ferrywoman: 0, Smith: 1, Midwife: 2, Hangman: 3, Gravedigger: 4, Glassblower: 5, Sexton: 6, Lamplighter: 7, Almoner: 8 } as const;
export const LIGHT_COUNT = 9;

/** The body that the hero left where he fell. Falling: he still lies there himself. */
export const FallenState = { None: 0, Falling: 1, Lies: 2 } as const;

/** The one optional task of an undervault (docs/contracts.md). */
export const ContractKind = { Toll: 0, Lid: 1, Rope: 2, Grave: 3 } as const;
/** Running: a bell is called or holds, the one in the coffin is out, the three on the rope or the one for the grave are awake. */
export const ContractState = { Open: 0, Running: 1, Kept: 2, Lost: 3 } as const;
/** Why a contract was lost. */
export const ContractEnd = { NoBell: 0, HeroFell: 1, GreatEnemy: 2, Astray: 3 } as const;
/** A nail fell out; the first one on the rope fell, or the one for the grave beside it; the rope pulled them up, or he got up by himself; a bell fell silent too early and another still hangs. */
export const ContractBeat = { Nail: 0, Fall: 1, Rise: 2, Silent: 3 } as const;
/** What a kept contract pays. */
export const Purse = { Thin: 0, Full: 1, Heavy: 2 } as const;

/** A pool of wax on the floor (sim/wax.ts). */
export const WaxState = { Off: 0, Soft: 1, Set: 2 } as const;
/** Ev.Wax.a. The first three are the new WaxState; Off = struck to pieces. Out = a wick went out and the lump is gone, Merge = a Clot rises. */
export const WaxBeat = { ...WaxState, Out: 3, Merge: 4 } as const;
/** Ev.Wax.flags: the hero did it; it has just been poured. */
export const WaxFlag = { ByHero: 1, Poured: 2 } as const;

/** Elemental combo reactions (Wave C). */
export const Reaction = { Shatter: 0, Thermal: 1, Hemorrhage: 2, Detonate: 3 } as const;

export const HeroState = { Idle: 0, Move: 1, Attack: 2, Evade: 3, Stagger: 4, Dead: 5 } as const;
export const EnemyState = {
  Spawn: 0, Idle: 1, Chase: 2, Windup: 3, Active: 4, Recover: 5, Hit: 6, Stun: 7, Flee: 8, Strafe: 9, Dying: 10, Cutscene: 11,
} as const;
