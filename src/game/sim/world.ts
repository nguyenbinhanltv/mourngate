import type { LevelDef } from '@/contracts/level';
import { CAP } from '../core/constants';
import { EventQueue } from '../core/events';
import { SLOT_COUNT } from '../core/ids';
import { Rng } from '../core/rng';
import type { HeroStats } from '../systems/stats';
import { FULL } from '../systems/strength';
import type { Help } from './help';
import { WAX } from './tuning';

/**
 * Sim state. Plain data: structure-of-arrays pools with fixed capacity. The sim writes it in fixed steps, views only
 * read it. `p*` fields hold the previous step for interpolation. Nothing here may be reallocated while a level runs.
 */
const f32 = (n: number): Float32Array => new Float32Array(n);
const u8 = (n: number): Uint8Array => new Uint8Array(n);
/** Elemental reactions per enemy (core/ids Reaction). */
export const REACTION_COUNT = 4;
/** 32-bit words of a "which enemies were hit" mask. */
export const HIT_WORDS = Math.ceil(CAP.enemies / 32);
/** `slot` of projectiles and hazards that belong to no skill: their damage is final, not a weapon coefficient. */
export const NO_SLOT = 255;

/** The largest rank a standing bell can wake. */
export const BELL_MARKS = 16;

/** Per-enemy timer slots: the longest attack table (the boss) and the affix bits. */
export const ATTACK_SLOTS = 8;
export const AFFIX_SLOTS = 8;

export function createEnemyPool(n: number = CAP.enemies) {
  return {
    cap: n,
    /** Slots with life !== Free. */
    used: 0,
    alive: 0,
    life: u8(n),
    type: u8(n),
    tier: u8(n),
    affix: new Uint16Array(n),
    status: new Uint16Array(n),
    /** Spawn group index in LevelDef.spawns, -1 = none, BELL_GROUP (sim/bells.ts) = woken by a standing bell. */
    group: new Int16Array(n),
    x: f32(n), z: f32(n), yaw: f32(n),
    px: f32(n), pz: f32(n), pyaw: f32(n),
    vx: f32(n), vz: f32(n),
    /** External push (knockback, pull), m/s, decays. */
    kx: f32(n), kz: f32(n),
    /** Visual height offset (launched, climbing out of the ground), metres. */
    y: f32(n),
    radius: f32(n),
    scale: f32(n),
    hp: f32(n), maxHp: f32(n),
    /** Absorb from the Warded affix or boss phases. */
    shield: f32(n),
    /** 0..1 of the stagger bar. */
    stagger: f32(n),
    /** EnemyState, seconds in it and its planned length. */
    state: u8(n), stateT: f32(n), stateDur: f32(n),
    /** Attack id inside the type's attack table while in Windup / Active / Recover. */
    attack: u8(n),
    attackCd: f32(n),
    /** Seconds the hero has been within reach of the ring of an elite. */
    pressed: f32(n),
    /** Anim id and progress: 0..1 for one-shot clips, seconds * rate for looping clips. */
    anim: u8(n), animT: f32(n),
    /** 1 right after a hit, falls to 0. */
    flash: f32(n),
    /** Seconds since death, drives the dissolve. */
    deathT: f32(n),
    /** Remaining seconds per status effect. */
    chill: f32(n), freeze: f32(n), burn: f32(n), burnDps: f32(n), bleed: f32(n), bleedDps: f32(n), vulnerable: f32(n), stun: f32(n),
    /** Aim point locked at wind-up. */
    aimX: f32(n), aimZ: f32(n),
    /** Free slots for AI code (per type meaning). */
    ai0: f32(n), ai1: f32(n), ai2: f32(n), ai3: f32(n),
    /** Stable random per spawn, 0..1: views use it for variation. */
    seed: f32(n),
    phase: u8(n),
    /** 0..100 chill build-up; the enemy freezes when it reaches STATUS.chillToFreeze. */
    frost: f32(n),
    /** Seconds to the next damage tick of burn and bleed. */
    burnT: f32(n), bleedT: f32(n),
    /** Seconds until a Reaction may happen again: index = enemy * REACTION_COUNT + reaction. */
    reactCd: f32(n * REACTION_COUNT),
    /** Seconds until each attack (index = enemy * ATTACK_SLOTS + attack) and each affix (enemy * AFFIX_SLOTS + affix bit index) is ready. */
    attackCds: f32(n * ATTACK_SLOTS), affixCds: f32(n * AFFIX_SLOTS),
    /** Smoothed speed over ground, m/s: picks idle, walk or run. */
    gait: f32(n),
    /** Hitstop: seconds a blow still holds this enemy, and 1 in a step that it held. Nobody else stops. */
    pause: f32(n), held: u8(n),
  };
}
export type EnemyPool = ReturnType<typeof createEnemyPool>;

export function createProjectilePool(n: number = CAP.projectiles) {
  return {
    cap: n,
    used: 0,
    active: u8(n), kind: u8(n),
    /** 0 = hero's, 1 = enemy's. */
    team: u8(n),
    x: f32(n), z: f32(n), y: f32(n), px: f32(n), pz: f32(n), py: f32(n),
    vx: f32(n), vz: f32(n), vy: f32(n),
    yaw: f32(n), radius: f32(n), damage: f32(n), dtype: u8(n),
    life: f32(n), maxLife: f32(n), pierce: u8(n), slot: u8(n),
    /** Last enemy hit, so a piercing projectile hits each only once in a row. */
    last: new Int16Array(n),
    /** As HazardPool.by. */
    by: new Int32Array(n),
    homing: f32(n),
    /** One bit per enemy already hit: index = projectile * HIT_WORDS + (enemy >> 5). */
    hits: new Uint32Array(n * HIT_WORDS),
    /** Damage pulses around the projectile (hero's orb): seconds to the next one and their period, 0 = contact only. */
    tick: f32(n), tickEvery: f32(n),
    /** Resource the hero gets for the first hit. */
    gain: f32(n),
    /** Enemy that fired it or -1. */
    owner: new Int16Array(n),
    /** Push of a hit, m/s, and its weight, 0..3 like COMBAT.trauma. */
    knock: f32(n), weight: u8(n),
  };
}
export type ProjectilePool = ReturnType<typeof createProjectilePool>;

/** Ground areas: a wind-up (telegraph) followed by an active time. */
export function createHazardPool(n: number = CAP.hazards) {
  return {
    cap: n,
    used: 0,
    active: u8(n), kind: u8(n), shape: u8(n), team: u8(n),
    x: f32(n), z: f32(n), yaw: f32(n),
    /**
     * Circle: r. Ring: r outer, r2 inner. Cone: r length, r2 half angle (radians). Rect: starts at x/z, r length along
     * yaw, r2 half width.
     */
    r: f32(n), r2: f32(n),
    /** Seconds since spawn; fires when t passes windup, then stays for `dur`. */
    t: f32(n), windup: f32(n), dur: f32(n),
    fired: u8(n),
    damage: f32(n), dtype: u8(n), tick: f32(n), tickEvery: f32(n),
    /** Enemy that owns it or -1. */
    owner: new Int16Array(n), slot: u8(n),
    /** m/s, for moving hazards (rings grow with `grow`). */
    vx: f32(n), vz: f32(n), grow: f32(n),
    /** Rings only: half angle (radians) of the safe opening around yaw, 0 = closed ring. */
    gap: f32(n),
    /** One bit per enemy already hit by an area that hits each target once: index = hazard * HIT_WORDS + (enemy >> 5). */
    hits: new Uint32Array(n * HIT_WORDS),
    /** 1 when the hero was already hit by it. */
    hitHero: u8(n),
    /** Status bit given to everything it hits, its seconds and power (see applyStatus). */
    status: new Uint16Array(n), statusTime: f32(n), statusPower: f32(n),
    /** Push away from the centre, m/s. Negative pulls. */
    knock: f32(n),
    /** 1 = keeps its wind-up when the owner dies. */
    keep: u8(n),
    /** Shake and hitstop level of the first hit, 0..3 like COMBAT.trauma. */
    weight: u8(n),
    /** 1 + the area whose hit mask this one shares, itself included, or 0: overlapping patches of one evade strike an enemy once per tick. */
    lead: new Int16Array(n),
    /** Hero's: the Source of its damage. Enemy's: blame code (sim/ledger.ts). */
    by: new Int32Array(n),
    /** Strength of a toll that is not always alike (Ev.HazardFire): how many of the dead were let go, or hundredths of the most it can be worth. Everything else: 0. */
    toll: u8(n),
  };
}
export type HazardPool = ReturnType<typeof createHazardPool>;

export function createLootPool(n: number = CAP.loot) {
  return {
    cap: n,
    used: 0,
    active: u8(n), kind: u8(n), rarity: u8(n),
    /** Landing point, and where it was dropped from. */
    x: f32(n), z: f32(n), fromX: f32(n), fromZ: f32(n),
    /** Seconds since the drop; lands at `arc`. */
    t: f32(n), arc: f32(n),
    amount: f32(n),
    /** Item uid in World.lootItems, or 0. */
    item: new Uint32Array(n),
    /** 1 while flying to the hero. */
    magnet: u8(n),
    /** 1 when the loot filter hides it. */
    hidden: u8(n),
    /** 1 = put down by the player: walking over it does not take it until the hero has been away from it. */
    laid: u8(n),
  };
}
export type LootPool = ReturnType<typeof createLootPool>;

export function createBreakablePool(n: number = CAP.breakables) {
  return { cap: n, count: 0, alive: u8(n), kind: u8(n), x: f32(n), z: f32(n), yaw: f32(n), brokenT: f32(n) };
}
export type BreakablePool = ReturnType<typeof createBreakablePool>;

export interface HeroSim {
  classId: number;
  /** One bit per SkillSlot he may use (systems/strength.ts). The game sets it for a new world, sim/waking.ts fills it up. */
  skills: number;
  x: number; z: number; yaw: number;
  px: number; pz: number; pyaw: number;
  /** Height of the body over its ground anchor (x, z), above 0 only during a leap, and the same one step ago. */
  y: number; py: number;
  vx: number; vz: number;
  kx: number; kz: number;
  radius: number;
  hp: number; barrier: number; resource: number;
  /** HeroState, seconds in it, planned length. */
  state: number; stateT: number; stateDur: number;
  /** Skill being executed or -1, combo step (0..2) and whether its hit frame already happened. */
  slot: number; combo: number; comboT: number; fired: number;
  /** Enemy the running Last Nail is meant for, or -1. */
  nail: number;
  /** Whom the blow that winds up leans to (World.help), -1 = nobody. */
  leans: number;
  anim: number; animT: number;
  /** Locked attack direction and target point. */
  aimX: number; aimZ: number;
  cooldown: Float32Array; cooldownMax: Float32Array;
  /** Charges per slot (evade, potion and charged skills). */
  charges: Uint8Array; chargesMax: Uint8Array;
  iframes: number;
  flash: number;
  /** Remaining seconds per BuffId. */
  buffs: Float32Array;
  buffsMax: Float32Array;
  /** Buffered input: slot + 1, and how long it stays valid. */
  bufferSlot: number; bufferT: number;
  /** Path for click-to-move: xz pairs. */
  path: Float32Array; pathLen: number; pathAt: number;
  moveX: number; moveZ: number; moving: number;
  /** Enemy / loot / station / standing bell picked by a click, -1 none. */
  targetEnemy: number; targetLoot: number; targetStation: number; targetBell: number;
  /** 1 while he walks to the nailed coffin to open it. */
  targetLid: number;
  killStreak: number; killStreakT: number;
  dead: number;
  /** 0 or 1: weapon stance after a swap. */
  stance: number;
  /** Locked direction of the running attack or evade. */
  dirX: number; dirZ: number;
  /** Seconds until the barrier fades. */
  barrierT: number;
  /** Seconds of potion healing left. */
  potionT: number;
  /** Seconds of immunity against being staggered again. */
  poise: number;
  /** Damage per second of Burning and Poisoned, and seconds to the next tick. */
  burnDps: number; poisonDps: number; dotT: number;
  /** Who set the hero on fire and who poisoned him: blame codes. */
  burnBy: number; poisonBy: number;
  /** What the held left button does (LmbMode in hero.ts) and seconds until the path may be searched again. */
  lmb: number; repathT: number;
  /** Seconds without progress on the path. */
  stuckT: number;
  /** Legendary power and modifier state: connected swings, 0..1 stride, free core seconds, last-rites cooldown, seconds cut from the ultimate, enemies nearby. */
  bellCount: number; stride: number; freeCoreT: number; lastRitesCd: number; verseCut: number; crowd: number;
  /** The nail of an evade (The Last Measure), and seconds the next core skill may still draw the cord to it. */
  nailX: number; nailZ: number; cordT: number;
  /** 1 once a blow has gone through the evade that runs. */
  slipped: number;
  /** The Answer (ANSWER in tuning.ts): seconds left to give it, and World.tick at which the last one was let go, -1 = never. */
  answerT: number; answerCast: number;
  /** Enemies already struck by the current evade. */
  evadeHits: Uint32Array;
  /** Ice image left by an evade: enemies prefer it as a target while decoyT > 0. */
  decoyX: number; decoyZ: number; decoyT: number;
  /** Station reached by a click or the interact key. The game layer opens it and sets this back to -1. */
  atStation: number;
  /** Metres run since the last footstep, and which foot is next. */
  footDist: number; foot: number;
  /** Point clicked on the ground, and 1 until the walk there has begun: a click during a swing or an evade waits for its end. */
  walkX: number; walkZ: number; walkDue: number;
  /** 1 + the first fire patch of the running evade (HazardPool.lead), or 0. */
  trailLead: number;
  /** Where the running leap took off. It comes down at (aimX, aimZ). */
  leapX: number; leapZ: number;
  /** Tolls of Requiem that rang (0 = none is due any more), seconds since the first one, and the place they ring at. */
  tolls: number; tollT: number; tollX: number; tollZ: number;
}

/** One frame of player intent. The input layer fills it, the sim only reads. */
export interface HeroInput {
  /** WASD / stick, camera-relative already resolved to world XZ, length <= 1. */
  moveX: number; moveZ: number;
  /** Cursor on the ground plane. */
  aimX: number; aimZ: number;
  /** Bit per SkillSlot. */
  held: number; pressed: number;
  /** One press keeps the basic skill on: it counts as held, but it waits until somebody is in reach. */
  stays: boolean;
  /** LMB on ground means walk there (click-to-move) unless `stand` (Shift). */
  clickMove: boolean; stand: boolean;
  hoverEnemy: number; hoverLoot: number; hoverStation: number;
  /** Unrung standing bell under the cursor, or -1. */
  hoverBell: number;
  /** The closed coffin of a contract is under the cursor. */
  hoverLid: boolean;
  interact: boolean;
}

/** The standing bells of the level, owned by sim/bells.ts. */
export interface BellSim {
  /** BellState per LevelDef.bells. */
  readonly state: Uint8Array;
  /** The bell that is Called or Held, -1 = none; BellRule while it holds, else -1; seconds it still holds. */
  at: number; rule: number; left: number;
  /** Bell Across the Water: index of the marked enemy, whom he struck last and the next toll falls on, -1 = none. */
  far: number;
  /** Bell Across the Water: what that toll would be worth if he struck somebody where he aims now, 0 = nothing to 1 = the most the rule gives. */
  farWorth: number;
  /** Bell of the Dead: how many of the fallen he has gathered and not yet let go, 0 to BELL.dead.most. */
  gathered: number;
  // What follows belongs to sim/bells.ts alone.
  /** Seconds since the stroke; ranks marked so far; living bodies of the pack; next one of BellDef.places. */
  t: number; rank: number; pack: number; place: number;
  /** Marks of the latest rank, and how many of them have opened. Per mark: where, seconds until it opens, EnemyType and tier. */
  marks: number; opened: number;
  readonly markX: Float32Array; readonly markZ: Float32Array; readonly markT: Float32Array;
  readonly markType: Uint8Array; readonly markTier: Uint8Array;
  /**
   * Bell of the Dead: Blow.cast of the last core skill that struck somebody, how many of the dead fly with it, the strongest it
   * has struck so far, and seconds until they fall on him.
   */
  carrier: number; carried: number; prey: number; looseT: number;
  /** Bell Across the Water: seconds until it may toll again. Of the direct blows of this step: whom they struck or -1, and how many metres from the marked one. */
  farT: number; struck: number; apart: number;
  /** Blow.cast of the blow that struck him, and of the last one that struck the marked foe. */
  struckBy: number; markedBy: number;
  /** 1 once a blow of this step has struck the marked one as well, and seconds for which others count as struck by that same blow. */
  again: number; againT: number;
  /** Bell of Vows: 1 while a free core skill is its gift and not yet used. */
  gift: number;
  /** Seconds of warning still to be given before the end, and 1 once the pack is paid for. */
  fades: number; paid: number;
  /** Where the last of the pack fell. */
  fellX: number; fellZ: number;
  /** World.time until which the interact key rings no bell and opens no lid, because he has just picked something up; and the latest to which pressing it can move that. */
  deafUntil: number; deafMost: number;
}

/** EnemyPool.group of the bodies of a contract: they count for no gate and wake nobody. */
export const CONTRACT_GROUP = -3;

/** The body that the hero left where he fell, owned by sim/fallen.ts. */
export interface FallenSim {
  /** FallenState. */
  state: number;
  x: number;
  z: number;
  yaw: number;
  classId: number;
  /** Wave or round of an earlier run on which he fell, 0 = he fell in this run. */
  wave: number;
  /** What it holds for him. */
  ash: number;
}

/** So many candles rise at a time. */
export const CANDLE_PLACES = 3;

/** The candles of a vigil, owned by sim/candles.ts. */
export interface CandleSim {
  /** A bit per Light that he keeps until the vigil is over, and the same in the order in which he took them, `taken` long. */
  kept: number; taken: number; readonly order: Int8Array;
  /** Light per place, -1 = no candle stands there; where it stands. */
  readonly offer: Int8Array; readonly x: Float32Array; readonly z: Float32Array;
  /** Seconds since they rose; the place he stands by or -1, and how much of the time it takes is over, 0..1. */
  t: number; by: number; held: number;
  /** Midwife: slain since her last globe. */
  slain: number;
}

/** The grave lights of an undervault, owned by sim/wisps.ts. */
export interface WispSim {
  /** So many go with him, lie on the water of the basin, went into the last chest, and went out on the way. */
  count: number; set: number; home: number; lost: number;
  /** 1 from the moment his life fell low until he has recovered: it costs him one light, not one per blow. */
  low: number;
  /** Where the last member of a pack fell. */
  x: number; z: number;
}

/** Wax on the floor, owned by sim/wax.ts. */
export function createWaxPool(on: boolean, n: number = WAX.cap) {
  return {
    /** False where the level has none (LevelDef.wax): nothing is poured, and everything about it returns at once. */
    on,
    cap: n,
    used: 0,
    /** WaxState. */
    state: u8(n),
    /** 1 = the lump of a Taperling: soft, its wick burns. */
    lump: u8(n),
    /** 1 once frost has held somebody in it. */
    held: u8(n),
    x: f32(n), z: f32(n), r: f32(n),
    /** Seconds left in this state, and seconds since it last changed. */
    t: f32(n), age: f32(n),
    /** 0..1, another one for every pool that is poured: views tell them apart by it. */
    seed: f32(n),
  };
}
export type WaxPool = ReturnType<typeof createWaxPool>;

/** The contract of the level, owned by sim/contracts.ts. Without LevelDef.contract all zero, `who` -1: that reads as Open, so ask for level.contract first. */
export interface ContractSim {
  /** ContractState, and per kind: Toll = dead in this toll, Lid = nails gone, Rope and Grave = rises. */
  state: number; count: number;
  /** Rope: seconds until it pulls and the length of the clock, 0 = it lies slack. Grave: until he gets up. */
  clock: number; clockMax: number;
  /** 1 while its bodies hunt, and how many there are: 0, 1 (Lid, Grave) or 3 (Rope). */
  awake: number; bodies: number;
  /** Per body, 3 long: enemy index or -1 (also once somebody else has the row of his corpse); not 0 = lies; where it stands or fell. */
  readonly who: Int16Array; readonly down: Uint8Array; readonly x: Float32Array; readonly z: Float32Array;
  // What follows belongs to sim/contracts.ts alone.
  /** A bit per body that has paid; the body that fell last; packs laid to rest at the last look. */
  paid: number; last: number; buried: number;
  /** What the last chest still owes for it; `owedBursts`: so often more it throws what an elite leaves. */
  owedSigils: number; owedAsh: number; owedBursts: number;
  /** EnemyPool.seed per body. */
  readonly seeds: Float32Array;
}

export interface RunStats {
  time: number; kills: number; eliteKills: number; gold: number; deaths: number; xp: number;
  /** Life taken from enemies, all of it and per Source of sim/ledger.ts; the largest single hit and its source. */
  damage: number; readonly bySource: Float64Array; maxHit: number; maxHitBy: number;
  /** Life the hero lost, potions drunk, and the blame code of what struck him down last (0 = nothing did). */
  taken: number; potions: number; killer: number;
}

export interface World {
  level: LevelDef;
  rng: Rng;
  events: EventQueue;
  /** Sim seconds and step count. */
  time: number; tick: number;
  /** A stop of the whole world, seconds: always 0, because hits hold only the enemy they strike (EnemyPool.pause). timeScale for slow motion. */
  hitstop: number; timeScale: number;
  /** What the screen of the player shows of SIGHT: `narrow` is the share of its width, `near` of all of it, for who has zoomed in. Set by the game, 1 = everything. */
  view: { narrow: number; near: number };
  /** What the player has made easier for himself. Set by the game; a daily descent is played without. */
  help: Help;
  hero: HeroSim;
  /** Recomputed by systems/stats.ts whenever gear, level, skills or paragon change. */
  stats: HeroStats;
  enemies: EnemyPool;
  projectiles: ProjectilePool;
  hazards: HazardPool;
  loot: LootPool;
  breakables: BreakablePool;
  /** Items lying on the ground, by uid. */
  lootItems: Map<number, import('../systems/items').Item>;
  /** Nav data, owned by sim/nav.ts. */
  nav: import('./nav').Nav;
  /** Encounter state, owned by sim/director.ts. */
  director: import('./director').DirectorState;
  bells: BellSim;
  contract: ContractSim;
  fallen: FallenSim;
  candles: CandleSim;
  wisps: WispSim;
  /** What a new hero still waits for, owned by sim/waking.ts. */
  waking: import('./waking').WakingState;
  wax: WaxPool;
  /** The practice yard, owned by sim/yard.ts. */
  yard: import('./yard').YardSim;
  zone: number;
  /** Enemy index of the active boss, or -1. */
  boss: number;
  /** Difficulty multipliers from the active tier and dungeon affixes. */
  tier: { index: number; hp: number; damage: number; xp: number; loot: number; affixes: number };
  run: RunStats;
  /** Debug switches. */
  debug: { god: boolean; noCooldown: boolean; freezeAi: boolean };
  /** Where the hero comes back after death. Starts at LevelDef.heroSpawn; the director may move it. */
  respawn: { x: number; z: number; yaw: number };
  /** Lowest rarity that is not hidden on the ground, and whether the inventory has room. Set by the game layer. */
  lootFilter: number; bagFull: boolean;
  /** Next uid for items that drop. */
  nextItemUid: number;
  /** Free slots of the bag. The game layer sets it with bagFull, every item picked up in between counts it down. */
  bagRoom: number;
}

export function createHeroSim(): HeroSim {
  return {
    classId: 0, skills: FULL,
    x: 0, z: 0, yaw: 0, px: 0, pz: 0, pyaw: 0, y: 0, py: 0, vx: 0, vz: 0, kx: 0, kz: 0,
    radius: 0.42, hp: 1, barrier: 0, resource: 0,
    state: 0, stateT: 0, stateDur: 0, slot: -1, combo: 0, comboT: 0, fired: 0, nail: -1, leans: -1, anim: 0, animT: 0, aimX: 0, aimZ: 1,
    cooldown: f32(SLOT_COUNT), cooldownMax: f32(SLOT_COUNT), charges: u8(SLOT_COUNT), chargesMax: u8(SLOT_COUNT),
    iframes: 0, flash: 0, buffs: f32(16), buffsMax: f32(16), bufferSlot: 0, bufferT: 0,
    path: f32(256), pathLen: 0, pathAt: 0, moveX: 0, moveZ: 0, moving: 0,
    targetEnemy: -1, targetLoot: -1, targetStation: -1, targetBell: -1, targetLid: 0, killStreak: 0, killStreakT: 0, dead: 0, stance: 0,
    dirX: 0, dirZ: 1, barrierT: 0, potionT: 0, poise: 0, burnDps: 0, poisonDps: 0, dotT: 0, burnBy: 0, poisonBy: 0, lmb: 0, repathT: 0, stuckT: 0,
    bellCount: 0, stride: 0, freeCoreT: 0, lastRitesCd: 0, verseCut: 0, crowd: 0, nailX: 0, nailZ: 0, cordT: 0, slipped: 0, answerT: 0, answerCast: -1,
    evadeHits: new Uint32Array(HIT_WORDS), decoyX: 0, decoyZ: 0, decoyT: 0, atStation: -1, footDist: 0, foot: 0,
    walkX: 0, walkZ: 0, walkDue: 0, trailLead: 0, leapX: 0, leapZ: 0, tolls: 0, tollT: 0, tollX: 0, tollZ: 0,
  };
}

export function createInput(): HeroInput {
  return {
    moveX: 0, moveZ: 0, aimX: 0, aimZ: 1, held: 0, pressed: 0, stays: false, clickMove: false, stand: false,
    hoverEnemy: -1, hoverLoot: -1, hoverStation: -1, hoverBell: -1, hoverLid: false, interact: false,
  };
}
