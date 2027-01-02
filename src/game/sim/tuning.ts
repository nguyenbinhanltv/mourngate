import { Affix, Anim, ClassId, DamageType, EnemyType, HazardKind, ProjectileKind, Slot, Tier } from '../core/ids';

/**
 * Every gameplay number that shapes feel. Times in seconds, distances in metres, angles in degrees.
 * Values marked "ref" come from docs/reference-manifest.json; change them there first.
 */
export const COMBAT = {
  /**
   * Hitstop per weight, seconds: it holds the struck enemy alone, the hero and the world never stop. ref: none measurable in
   * the reference, so only a hint on heavy hits; impact comes from 2-3 frame white flashes and slammed-in numbers.
   */
  hitstop: { light: 0, medium: 0.017, heavy: 0.033, boss: 0.05 },
  /** Shake level per weight, sent as Ev.Shake.v (curves in render/camera). epic: phase change, boss death, ultimate. A SkillStep can name its own. */
  trauma: { light: 0, medium: 1, heavy: 2, boss: 3, epic: 4 },
  /** ref: 2-3 frames near white. */
  flashDecay: 20,
  knockDecay: 9,
  /** ref: corpses stay and build up. */
  corpseTime: 14,
  dissolveTime: 1.1,
  comboReset: 0.9,
  inputBuffer: 0.18,
  /** Damage vs armour: reduction = armour / (armour + armourK * level). */
  armourK: 42,
  critFlagMin: 1,
  overpowerFromBarrier: 0.35,
} as const;

export const HERO = {
  radius: 0.42,
  /** ref: 6.8 m/s, full speed after 80 ms. */
  moveSpeed: 6.8,
  accel: 85,
  turnRate: 16,
  potionTime: 0.9,
  potionCooldown: 1.2,
  /** ref: 350 ms (50 in, 220 peak, 80 out), 3.6 m, peak 1.9 times the run speed. */
  evadeTime: 0.35,
  evadeDistance: 3.6,
  evadeIframes: 0.25,
  pickupRadius: 1.4,
  goldMagnet: 3.2,
  globeMagnet: 2.4,
  respawnTime: 2.6,
  /** Turn rate while an attack winds up: a target behind the hero is faced before the hit. */
  attackTurnRate: 34,
  /** Shares of the evade spent speeding up and slowing down (50 ms and 80 ms); between them it runs at full speed. */
  evadeIn: 0.143,
  evadeOut: 0.229,
  /** Resource after entering a level, as a share of the maximum. */
  startResource: 0.5,
  /** A held move order searches a new path at most this often, seconds. */
  repathEvery: 0.15,
  /** A walk that gains no ground for this long gives up, seconds. */
  stuckTime: 0.4,
  /** Closer than this to the goal counts as arrived. */
  arrive: 0.08,
  /** How fast the hero is eased out of a light body, m/s: slower than he runs, so a pack slows him but never holds him. */
  pushOut: 3,
  /** Air left between two bodies when a lunge stops. */
  contactGap: 0.08,
  /** Share of a skill's range at which a clicked enemy is attacked; the lunge covers the rest. */
  engage: { arc: 0.72, shot: 0.85 },
  /** A held attack looks this much farther than the skill range for the next victim, metres. */
  chainReach: 1.6,
  /** A basic skill that one press keeps on shoots at whoever stands at most this far beside the line of the aim, metres. */
  besideAim: 1.2,
  /** Items are picked up without a click this close. */
  walkPickup: 0.75,
  /** Flinch after a heavy blow, and the time before the next one can interrupt again. */
  staggerTime: 0.32,
  poise: 1.6,
  /** Push of a heavy blow, m/s. */
  knock: 7,
  chilledSlow: 0.3,
  dotTick: 0.5,
  killStreakTime: 4,
  /** Time to hit the ground when dying. */
  fallTime: 0.9,
  /** Protection after coming back. */
  respawnIframes: 2,
  /** Metres between two footsteps at a run, and the share of full speed below which the hero walks. */
  footstep: 1.75,
  walkBelow: 0.45,
  /** How close a clicked or activated station must be. */
  stationReach: 2.1,
} as const;

/**
 * Requiem's leap, seconds after the key press at attack speed 1. It lands with the hit frame of the skill. liftOff is a hair
 * under 7 steps, so that the seventh step takes off. ref: 117, 280 and 530 ms, about 1.6 m high.
 */
export const LEAP = { liftOff: 0.1166, top: 0.28, dive: 0.53, height: 1.6 } as const;

export type Weight = 'light' | 'medium' | 'heavy';
export interface SkillStep {
  anim: number;
  /** Anticipation, damage frames, recovery. Divided by attack speed. */
  windup: number;
  active: number;
  recover: number;
  /** Weapon damage coefficient. */
  coef: number;
  weight: Weight;
  /** Forward step during wind-up, metres. */
  lunge: number;
  knock: number;
  /** Shake level when it connects, where the weight would give the wrong one. ref: a core hit is level 1, an ultimate 4. */
  shake?: number;
}
export interface SkillDef {
  id: string;
  name: string;
  slot: number;
  dtype: number;
  /** arc: in front of the hero; ground: at the cursor; self: around the hero; shot: projectile. */
  shape: 'arc' | 'ground' | 'self' | 'shot' | 'none';
  range: number;
  radius: number;
  arcDeg: number;
  cost: number;
  gain: number;
  cooldown: number;
  charges: number;
  /** Fraction of recovery after which other skills may cancel it. Evade always cancels recovery, and wind-up unless false. */
  cancelAt: number;
  evadeCancelsWindup: boolean;
  /** Stagger filled on elites and bosses per hit, 0..1 of a normal elite's bar. */
  stagger: number;
  /** Turn towards the cursor while winding up. */
  steer: boolean;
  /** Fraction of move speed kept while casting. */
  moveWhile: number;
  steps: SkillStep[];
  /** Basic only: the blow that ends an elite, see NAIL. */
  nail?: SkillStep;
  /** Extra numbers per skill, documented where they are used. */
  p: Readonly<Record<string, number>>;
}

const step = (anim: number, windup: number, active: number, recover: number, coef: number, weight: Weight, lunge = 0, knock = 0): SkillStep => ({ anim, windup, active, recover, coef, weight, lunge, knock });

const penitent: SkillDef[] = [
  {
    id: 'penance', name: 'Penance', slot: Slot.Basic, dtype: DamageType.Physical, shape: 'arc', range: 2.7, radius: 0, arcDeg: 140,
    cost: 0, gain: 9, cooldown: 0, charges: 0, cancelAt: 0.5, evadeCancelsWindup: true, stagger: 0.03, steer: true, moveWhile: 0,
    steps: [
      step(Anim.Attack1, 0.13, 0.05, 0.32, 0.55, 'light', 0.5, 0.6),
      step(Anim.Attack2, 0.13, 0.05, 0.32, 0.6, 'light', 0.5, 0.8),
      step(Anim.Attack3, 0.23, 0.067, 0.4, 1.05, 'medium', 0.9, 2.4),
    ],
    nail: { ...step(Anim.Core, 0.26, 0.07, 0.27, 1.05, 'heavy', 1.1, 3), shake: 2 },
    p: { lastArc: 220, lastRange: 3.1, lastGain: 15 },
  },
  {
    id: 'cindercleave', name: 'Cinder Cleave', slot: Slot.Core, dtype: DamageType.Fire, shape: 'arc', range: 6.2, radius: 3.4, arcDeg: 110,
    cost: 25, gain: 0, cooldown: 0, charges: 0, cancelAt: 0.55, evadeCancelsWindup: true, stagger: 0.09, steer: true, moveWhile: 0,
    steps: [{ ...step(Anim.Core, 0.23, 0.05, 0.4, 1.9, 'heavy', 0.8, 3), shake: 1 }],
    /** The fire wave runs from the blade to `range` in waveTime. */
    p: { waveTime: 0.26, burnSeconds: 3, burnCoef: 0.18, waves: 1 },
  },
  {
    id: 'gallowschains', name: 'Gallows Chains', slot: Slot.Tactical, dtype: DamageType.Shadow, shape: 'ground', range: 9, radius: 3.8, arcDeg: 360,
    cost: 0, gain: 10, cooldown: 7.5, charges: 1, cancelAt: 0.3, evadeCancelsWindup: true, stagger: 0.18, steer: true, moveWhile: 0.25,
    steps: [step(Anim.Tactical, 0.2, 0.2, 0.3, 0.9, 'heavy', 0, 0)],
    /** Caught enemies travel `pull` of the way and stop `stop` metres short; with Drag they land `feet` metres before the hero. */
    p: { pull: 0.8, stop: 0.5, feet: 1.5, stun: 1.5, vulnerable: 3 },
  },
  {
    id: 'reliquaryward', name: 'Reliquary Ward', slot: Slot.Guard, dtype: DamageType.Holy, shape: 'self', range: 0, radius: 3.4, arcDeg: 360,
    cost: 0, gain: 0, cooldown: 16, charges: 1, cancelAt: 0.2, evadeCancelsWindup: true, stagger: 0.06, steer: false, moveWhile: 0.6,
    steps: [step(Anim.Guard, 0.12, 0.06, 0.2, 0.45, 'light', 0, 5)],
    p: { duration: 5, barrier: 0.35, reduction: 0.2 },
  },
  {
    id: 'requiem', name: 'Requiem', slot: Slot.Ultimate, dtype: DamageType.Holy, shape: 'ground', range: 6, radius: 8.5, arcDeg: 360,
    cost: 0, gain: 0, cooldown: 42, charges: 1, cancelAt: 1, evadeCancelsWindup: false, stagger: 0.35, steer: false, moveWhile: 0,
    /** ref: a leap slam, impact 610 ms and control back 1000 ms after the key. The way through the air is in LEAP. */
    steps: [{ ...step(Anim.Ultimate, 0.61, 0.09, 0.3, 3.2, 'heavy', 0, 6), shake: 4 }],
    /** Three tolls: r0 is the impact, the others follow pulse1 and pulse2 seconds later at the landing spot. */
    p: { pulses: 3, pulse1: 0.35, pulse2: 0.8, r0: 4.5, r1: 6.5, r2: 8.5, empower: 8, vulnerable: 4 },
  },
  {
    id: 'changeofvow', name: 'Change of Vow', slot: Slot.Swap, dtype: DamageType.Frost, shape: 'none', range: 0, radius: 2.6, arcDeg: 360,
    cost: 0, gain: 0, cooldown: 6, charges: 1, cancelAt: 0, evadeCancelsWindup: true, stagger: 0, steer: false, moveWhile: 1,
    steps: [step(Anim.Guard, 0.06, 0.04, 0.1, 0.5, 'light', 0, 2)],
    /** `chill` seconds: long enough for the next Cinder Cleave to meet it. */
    p: { empower: 4, chill: 3 },
  },
];

const rimebinder: SkillDef[] = [
  {
    id: 'rimeshards', name: 'Rime Shards', slot: Slot.Basic, dtype: DamageType.Frost, shape: 'shot', range: 13, radius: 0.35, arcDeg: 9,
    cost: 0, gain: 8, cooldown: 0, charges: 0, cancelAt: 0.3, evadeCancelsWindup: true, stagger: 0.03, steer: true, moveWhile: 0,
    steps: [
      step(Anim.Attack1, 0.14, 0.04, 0.22, 0.77, 'light', 0, 0.8),
      step(Anim.Attack2, 0.13, 0.04, 0.22, 0.77, 'light', 0, 0.8),
      step(Anim.Attack3, 0.2, 0.05, 0.3, 0.72, 'medium', 0, 1.6),
    ],
    nail: { ...step(Anim.Core, 0.26, 0.07, 0.27, 1.05, 'heavy', 0, 3), shake: 2 },
    /** `arcDeg` lies between two shards of the third cast: all three meet a man-sized target at 4.5 m. */
    p: { speed: 21, shots: 1, lastShots: 3, chill: 1.2, projectile: ProjectileKind.FrostShard },
  },
  {
    id: 'hollowstar', name: 'Hollow Star', slot: Slot.Core, dtype: DamageType.Frost, shape: 'shot', range: 12, radius: 1, arcDeg: 0,
    cost: 52, gain: 0, cooldown: 0, charges: 0, cancelAt: 0.4, evadeCancelsWindup: true, stagger: 0.03, steer: true, moveWhile: 0,
    steps: [{ ...step(Anim.Core, 0.24, 0.06, 0.3, 0.6, 'medium', 0, 0.5), shake: 1 }],
    /**
     * Slow piercing orb that ticks and bursts `past` metres behind the cursor, at least `nearest` metres away. Most of it
     * lies in the burst: a wide body stays under the ticks much longer than a narrow one. The burst is a heavy blow
     * (`burstWeight`, 0..3 like COMBAT.trauma), so it shatters whom the cold has frozen.
     */
    p: { speed: 7.5, tick: 0.22, past: 1.2, nearest: 3, burstCoef: 1.4, burstRadius: 1.6, burstKnock: 2, burstWeight: 2, chill: 2, projectile: ProjectileKind.FrostOrb },
  },
  {
    id: 'wintersgrasp', name: "Winter's Grasp", slot: Slot.Tactical, dtype: DamageType.Frost, shape: 'ground', range: 10, radius: 3.8, arcDeg: 360,
    cost: 0, gain: 10, cooldown: 13, charges: 1, cancelAt: 0.3, evadeCancelsWindup: true, stagger: 0.16, steer: true, moveWhile: 0.25,
    steps: [{ ...step(Anim.Tactical, 0.24, 0.1, 0.22, 1, 'medium', 0, 0), shake: 2 }],
    p: { freeze: 2.2, field: 4, fieldTick: 0.5, fieldChill: 1, vulnerable: 6 },
  },
  {
    id: 'shroudoffrost', name: 'Shroud of Frost', slot: Slot.Guard, dtype: DamageType.Frost, shape: 'self', range: 0, radius: 4, arcDeg: 360,
    cost: 0, gain: 0, cooldown: 20, charges: 1, cancelAt: 0.2, evadeCancelsWindup: true, stagger: 0.05, steer: false, moveWhile: 0.6,
    steps: [step(Anim.Guard, 0.12, 0.06, 0.2, 0.5, 'light', 0, 4)],
    p: { duration: 5, barrier: 0.2, reduction: 0.1, chill: 3 },
  },
  {
    id: 'starlesswinter', name: 'Starless Winter', slot: Slot.Ultimate, dtype: DamageType.Shadow, shape: 'ground', range: 10, radius: 6, arcDeg: 360,
    cost: 0, gain: 0, cooldown: 45, charges: 1, cancelAt: 0.5, evadeCancelsWindup: false, stagger: 0.3, steer: true, moveWhile: 0,
    steps: [{ ...step(Anim.Ultimate, 0.5, 0.2, 0.35, 0.8, 'heavy', 0, 0), shake: 4 }],
    /** Storm that follows the cursor. */
    p: { duration: 6, tick: 0.4, follow: 3.2, chill: 1.5, empower: 6 },
  },
  {
    id: 'umbralveil', name: 'Umbral Veil', slot: Slot.Swap, dtype: DamageType.Fire, shape: 'none', range: 0, radius: 2.6, arcDeg: 360,
    cost: 0, gain: 0, cooldown: 6, charges: 1, cancelAt: 0, evadeCancelsWindup: true, stagger: 0, steer: false, moveWhile: 1,
    steps: [step(Anim.Guard, 0.06, 0.04, 0.1, 0.5, 'light', 0, 2)],
    p: { empower: 4 },
  },
];
/** SKILLS[classId][slot] for slots Basic..Swap. */
export const SKILLS: Readonly<Record<number, SkillDef[]>> = { [ClassId.Penitent]: penitent, [ClassId.Rimebinder]: rimebinder };

/**
 * The Last Nail: the basic attack ends an elite that is nearly dead, or open and badly hurt, in one blow. The hero cannot
 * be hit while he swings, and takes some life back. Great enemies have an end of their own.
 */
export const NAIL = {
  /** Combo step that Ev.SkillCast and Ev.SkillImpact carry for it. */
  step: 3,
  /** Share of life below which an elite is ready for it: always, and while his stagger bar is full. */
  below: 0.1,
  belowOpen: 0.25,
  /** Without a clicked victim: half angle around the aim, degrees. */
  cone: 50,
  /** Everybody else this close to him takes the blow as a plain hit, metres. */
  radius: 2,
  /** A victim who got away by more than this is only missed, metres. */
  slack: 1.2,
  /** Seconds the hero stays out of reach after the blow. */
  grace: 0.1,
  /** Share of maximum life that comes back, and resource over a basic hit. */
  heal: 0.06,
  gain: 2,
} as const;

/**
 * The Answer: a blow that goes through an evade may be answered. The next basic attack or core skill strikes everybody
 * with full force, and fills the stagger bar faster.
 */
export const ANSWER = {
  /** Seconds after the blow went through. An evade takes 0.4 of them, and the core skill 0.3 until it strikes. */
  seconds: 1.5,
  /** Times the stagger of the skill. */
  stagger: 2,
} as const;

/** What the player may have made easier (`World.help`). */
export const HELP = {
  /** Share of his life below which a potion drinks itself. */
  drinkBelow: 1 / 3,
  /** How far the aim leans, degrees: past the edge of a blow, or from the line of a shot. What breaks and stands within `breakable` metres of the cursor is what the player aims at. */
  lean: { arc: 35, shot: 30, breakable: 0.7 },
} as const;

/** The step of the skill that runs: a swing of the combo, or the Last Nail. */
export function runningStep(h: { classId: number; slot: number; combo: number; nail: number }): SkillStep | undefined {
  const def = SKILLS[h.classId]?.[h.slot];
  if (!def || h.slot !== Slot.Basic) return def?.steps[0];
  return h.nail >= 0 && def.nail ? def.nail : def.steps[Math.min(h.combo, def.steps.length - 1)];
}

export interface EnemyAttack {
  id: string;
  /** Shown when it struck the hero down. */
  name: string;
  anim: number;
  windup: number;
  active: number;
  recover: number;
  cooldown: number;
  /** Starts when the hero is within [minRange, range]. */
  minRange: number;
  range: number;
  damage: number;
  /** Telegraph on the ground, or -1 for a body wind-up only. */
  hazard: number;
  radius: number;
  arcDeg: number;
  /** Relative chance when several attacks are possible. */
  chance: number;
  /** Bosses: first phase (0-based) that may use it. */
  phase: number;
  /** Lowest Tier that knows it. */
  tier: number;
  weight: Weight | 'boss';
  p: Readonly<Record<string, number>>;
}
export interface EnemyDef {
  id: string;
  name: string;
  hp: number;
  speed: number;
  accel: number;
  turnRate: number;
  radius: number;
  height: number;
  /** Mass: divides knockback. */
  mass: number;
  /** Distance the unit tries to keep. */
  keepMin: number;
  keepMax: number;
  xp: number;
  /** Seconds of flinch on a medium+ hit, 0 = unshakable. */
  flinch: number;
  attacks: EnemyAttack[];
  /** Life and size as an elite, on top of TIER_SCALE: a big body needs less of both, a frail one more. */
  elite: { hp: number; scale: number };
}
const atk = (a: Partial<EnemyAttack> & Pick<EnemyAttack, 'id' | 'name' | 'anim' | 'windup' | 'recover' | 'range' | 'damage'>): EnemyAttack => ({
  active: 0.08, cooldown: 1, minRange: 0, hazard: -1, radius: 1, arcDeg: 90, chance: 1, phase: 0, tier: 0, weight: 'light', p: {}, ...a,
});
/**
 * What elites answer to a hero who will not leave their side: a ring around their own feet, then the ground bursts.
 * `patience` = seconds within `range` that provoke it. ref: telegraph-elite-ring.
 */
export const ELITE_RING = { windup: 0.75, range: 3, damage: 30, radius: 1.9, cooldown: 8, chance: 4, weight: 'medium', p: { patience: 2, knock: 7 } } as const;
/** The ring plays the clip of another attack of the same body, at its own pace: the blow still falls on the strike of that clip. */
const withRing = (gesture: string, attacks: EnemyAttack[]): EnemyAttack[] => {
  const { anim, windup, active, recover } = attacks.find((a) => a.id === gesture)!;
  const pace = ELITE_RING.windup / windup;
  return [...attacks, atk({ ...ELITE_RING, id: 'ring', name: 'Grave Ring', anim, active: active * pace, recover: recover * pace, hazard: HazardKind.RingRed, tier: Tier.Elite })];
};

export const ENEMIES: Readonly<Record<number, EnemyDef>> = {
  [EnemyType.Husk]: {
    id: 'husk', name: 'Starved Husk', hp: 38, speed: 5.2, accel: 32, turnRate: 9, radius: 0.36, height: 1.55, mass: 1, keepMin: 0, keepMax: 1.2, xp: 8, flinch: 0.28, elite: { hp: 1, scale: 1 },
    attacks: [
      atk({ id: 'claw', name: 'Raking Claws', anim: Anim.Attack1, windup: 0.35, active: 0.1, recover: 0.45, range: 1.5, damage: 15, arcDeg: 100, radius: 1.7, cooldown: 0.7 }),
      atk({ id: 'leap', name: 'Starved Leap', anim: Anim.Special1, windup: 0.5, active: 0.34, recover: 0.6, minRange: 3, range: 6, damage: 25, radius: 1.3, cooldown: 5.5, chance: 0.45, p: { leap: 4.6 } }),
    ],
  },
  [EnemyType.Votary]: {
    id: 'votary', name: 'Wax Votary', hp: 60, speed: 3.5, accel: 17, turnRate: 7, radius: 0.4, height: 1.7, mass: 1.3, keepMin: 6, keepMax: 9.5, xp: 16, flinch: 0.24, elite: { hp: 1, scale: 1 },
    attacks: withRing('mortar', [
      atk({ id: 'bolt', name: 'Wax Bolt', anim: Anim.Attack1, windup: 0.6, recover: 0.7, range: 11, damage: 18, cooldown: 2.2, chance: 1.4, p: { projectile: ProjectileKind.WaxOrb, speed: 11, count: 1 } }),
      atk({ id: 'mortar', name: 'Falling Tallow', anim: Anim.Special1, windup: 1.15, recover: 0.6, range: 12, damage: 34, hazard: HazardKind.MortarRed, radius: 2.3, cooldown: 5, weight: 'medium' }),
    ]),
  },
  [EnemyType.Hauler]: {
    id: 'hauler', name: 'Ossuary Hauler', hp: 215, speed: 3, accel: 11, turnRate: 4, radius: 0.85, height: 2.6, mass: 4, keepMin: 0, keepMax: 2.2, xp: 45, flinch: 0, elite: { hp: 0.47, scale: 0.9 },
    attacks: withRing('slam', [
      atk({ id: 'slam', name: 'Bone Slam', anim: Anim.Attack1, windup: 0.9, active: 0.15, recover: 0.9, range: 3.4, damage: 48, hazard: HazardKind.SlamRed, radius: 2.9, cooldown: 2.2, weight: 'heavy', p: { ahead: 2 } }),
      atk({ id: 'sweep', name: 'Wide Haul', anim: Anim.Attack2, windup: 0.7, recover: 0.7, range: 2.8, damage: 36, hazard: HazardKind.ConeRed, radius: 3.8, arcDeg: 130, cooldown: 3, weight: 'medium' }),
      atk({ id: 'charge', name: 'Dead Weight', anim: Anim.Special1, windup: 0.9, active: 0.6, recover: 1.1, minRange: 5, range: 10, damage: 44, hazard: HazardKind.LineRed, radius: 1.1, cooldown: 8, weight: 'heavy', p: { length: 9 } }),
    ]),
  },
  [EnemyType.Oathbound]: {
    id: 'oathbound', name: 'Oathbound Soldier', hp: 50, speed: 4.4, accel: 24, turnRate: 9, radius: 0.36, height: 1.9, mass: 1, keepMin: 4, keepMax: 8, xp: 11, flinch: 0.26, elite: { hp: 1.38, scale: 1 },
    attacks: withRing('spear', [
      atk({ id: 'spear', name: 'Bone Javelin', anim: Anim.Attack1, windup: 0.65, recover: 0.55, range: 10, damage: 24, cooldown: 2.2, p: { projectile: ProjectileKind.BoneSpear, speed: 12.5, count: 1 } }),
      atk({ id: 'stab', name: 'Short Thrust', anim: Anim.Attack2, windup: 0.35, recover: 0.45, range: 1.9, damage: 17, radius: 2.1, arcDeg: 50, cooldown: 1 }),
    ]),
  },
  [EnemyType.Boss]: {
    id: 'cantor', name: 'Osmund, the Drowned Cantor', hp: 7400, speed: 3.5, accel: 10, turnRate: 3, radius: 1.8, height: 7, mass: 1000, keepMin: 0, keepMax: 4, xp: 900, flinch: 0, elite: { hp: 1, scale: 1 },
    attacks: [
      atk({ id: 'sweep', name: 'Sweeping Clapper', anim: Anim.Attack1, windup: 0.85, active: 0.12, recover: 0.75, range: 5.8, damage: 40, hazard: HazardKind.ConeRed, radius: 7, arcDeg: 150, cooldown: 1.6, chance: 1.4, weight: 'heavy' }),
      atk({ id: 'bellslam', name: 'Falling Bell', anim: Anim.Attack2, windup: 1.15, active: 0.1, recover: 1, range: 7.2, damage: 60, hazard: HazardKind.SlamRed, radius: 4.4, cooldown: 4, weight: 'boss', p: { ahead: 4 } }),
      atk({ id: 'chainline', name: 'Drowned Chains', anim: Anim.Attack3, windup: 0.95, active: 0.1, recover: 0.8, minRange: 3, range: 14, damage: 46, hazard: HazardKind.LineRed, radius: 1.2, cooldown: 5, weight: 'heavy', p: { length: 15, lines: 3, fanDeg: 26 } }),
      atk({ id: 'toll', name: 'Toll of the Deep', anim: Anim.Special1, windup: 1.3, active: 1.6, recover: 0.9, range: 11, damage: 42, hazard: HazardKind.BellToll, radius: 14, cooldown: 11, phase: 1, weight: 'boss', p: { rings: 3, gap: 0.75, width: 1.3, speed: 9 } }),
      atk({ id: 'mourners', name: 'Call of the Mourners', anim: Anim.Roar, windup: 1.1, active: 0.2, recover: 0.9, range: 30, damage: 0, cooldown: 24, phase: 1, weight: 'medium', p: { husks: 6, votaries: 1 } }),
      atk({ id: 'cinderrain', name: 'Cinder Rain', anim: Anim.Special2, windup: 0.9, active: 2.4, recover: 0.8, range: 30, damage: 38, hazard: HazardKind.MortarRed, radius: 2.2, cooldown: 13, phase: 2, weight: 'heavy', p: { drops: 14, spread: 9, fuse: 1.05 } }),
      atk({ id: 'charge', name: 'Last Procession', anim: Anim.Special3, windup: 1, active: 0.8, recover: 1.2, minRange: 3.4, range: 20, damage: 56, hazard: HazardKind.LineRed, radius: 2.1, cooldown: 9, phase: 1, weight: 'boss', p: { length: 14 } }),
    ],
  },
  [EnemyType.Wright]: {
    id: 'wright', name: 'Wystan, the Blind Coffinwright', hp: 9400, speed: 3.5, accel: 10, turnRate: 3, radius: 1.35, height: 5, mass: 1000, keepMin: 0, keepMax: 3.4, xp: 900, flinch: 0, elite: { hp: 1, scale: 1 },
    attacks: [
      atk({ id: 'nail', name: 'Taking the Measure', anim: Anim.Attack2, windup: 0.35, active: 0.05, recover: 1.1, range: 30, damage: 30, hazard: HazardKind.CoffinNail, radius: 1.7 }),
      atk({ id: 'cord', name: 'Drawing the Cord', anim: Anim.Special1, windup: 2, active: 0.1, recover: 1, range: 30, damage: 44, hazard: HazardKind.Cord, radius: 0.8, weight: 'heavy' }),
      atk({ id: 'maul', name: 'The Long Maul', anim: Anim.Attack1, windup: 0.95, active: 0.12, recover: 0.73, range: 4.6, damage: 38, hazard: HazardKind.ConeRed, radius: 5, arcDeg: 120, weight: 'heavy' }),
      atk({ id: 'lidfall', name: 'The Lid Falls', anim: Anim.Attack3, windup: 1.15, active: 0.1, recover: 1.8, range: 6, damage: 55, hazard: HazardKind.LineRed, radius: 1.6, weight: 'boss', p: { length: 7 } }),
      atk({ id: 'seal', name: 'Hot Seal', anim: Anim.Special2, windup: 1.1, active: 0.1, recover: 0.8, range: 30, damage: 26, hazard: HazardKind.CoffinNail, radius: 2.2, phase: 1, weight: 'medium' }),
      // Active is only what the clip needs: the legs last as long as his way along the nails.
      atk({ id: 'walkcord', name: 'Walking the Cord', anim: Anim.Special3, windup: 1.1, active: 0.1, recover: 0.6, range: 30, damage: 50, hazard: HazardKind.Cord, radius: 1.6, phase: 2, weight: 'boss' }),
    ],
  },
  // Flesh and frame of an Oathbound Soldier, as far as a blow can tell. What makes it a puppet is in sim/yard.ts: it cannot die, and has no mind.
  [EnemyType.Puppet]: {
    id: 'puppet', name: 'Practice Puppet', hp: 50, speed: 0, accel: 0, turnRate: 0, radius: 0.34, height: 1.6, mass: Infinity, keepMin: 0, keepMax: 0, xp: 0, flinch: 0, elite: { hp: 1.38, scale: 1.4 },
    attacks: [],
  },
  [EnemyType.Taperling]: {
    id: 'taperling', name: 'Taperling', hp: 20, speed: 5.5, accel: 30, turnRate: 9, radius: 0.3, height: 1.05, mass: 0.7, keepMin: 0, keepMax: 1.1, xp: 5, flinch: 0.28, elite: { hp: 1, scale: 1 },
    attacks: [atk({ id: 'scald', name: 'Scald', anim: Anim.Attack1, windup: 0.42, active: 0.1, recover: 0.5, range: 1.35, damage: 10, arcDeg: 110, radius: 1.5, cooldown: 0.9 })],
  },
  // Life per lump it rose from (WAX.lump).
  [EnemyType.Clot]: {
    id: 'clot', name: 'Clot', hp: 42, speed: 2.7, accel: 11, turnRate: 4, radius: 0.72, height: 2.2, mass: 3.6, keepMin: 0, keepMax: 1.9, xp: 10, flinch: 0, elite: { hp: 1, scale: 1 },
    attacks: [atk({ id: 'slump', name: 'Slump', anim: Anim.Attack2, windup: 0.95, active: 0.15, recover: 0.9, range: 2.9, damage: 38, hazard: HazardKind.SlamRed, radius: 2.5, cooldown: 2.4, weight: 'heavy', p: { ahead: 1.6 } })],
  },
};

/** Wax on the floor (sim/wax.ts, docs/wax.md). Radii in metres, times in seconds. */
export const WAX = {
  /** Pools at once. A full floor gives up the oldest firm one. */
  cap: 96,
  /** Pace of whoever walks in soft wax. Of this and a chill only the stronger counts. */
  slow: 0.65,
  /** Frost on soft wax holds who stands in it: others, and an elite or a body of `bigMass`. */
  hold: 1.2,
  holdBig: 0.5,
  bigMass: 3,
  /** Set wax is gone after this, and soft again for `remelt` when fire touches it. */
  stays: 12,
  remelt: 5,
  /**
   * What is left of a Taperling. It burns for `seconds`; then `least` to `most` of them within `link` metres rise as one Clot, in
   * `rise` seconds, and no more than `clots` of those live at once. Set by frost it thaws after `thaw`. A blow finds the wick
   * within `wick` of the middle, but not in the first `deaf` seconds after a change: the blow that fells it would put it out too.
   */
  lump: { r: 0.95, seconds: 2.8, link: 2.2, least: 3, most: 6, thaw: 6, deaf: 0.35, wick: 0.45, rise: 1, clots: 3 },
  /** Poured by the falling tallow of a Votary, the blow of a Clot and its death. */
  votary: { r: 1.8, seconds: 5 },
  slump: { r: 2.1, seconds: 6 },
  clotDeath: { r: 1.6, seconds: 6 },
} as const;

export const BOSS = {
  /** Phase starts at or below this fraction of life. */
  phases: [1, 0.66, 0.33],
  phaseSpeed: [1, 1.12, 1.28],
  staggerSeconds: 6,
  staggerVulnerable: 1.3,
  staggerPerBar: 9.5,
  introSeconds: 3.2,
} as const;

export const TIER_SCALE = [
  /* Normal */ { hp: 1, damage: 1, scale: 1, xp: 1 },
  /* Champion */ { hp: 2.6, damage: 1.25, scale: 1.07, xp: 2.5 },
  /* Elite */ { hp: 7.8, damage: 1.5, scale: 1.12, xp: 7 },
  /* Boss */ { hp: 1, damage: 1, scale: 1, xp: 1 },
] as const;

export const AFFIX = {
  [Affix.Frozen]: { every: 6, windup: 1.4, radius: 2.4, count: 3, freeze: 1.4, damage: 20 },
  [Affix.Explosive]: { every: 5, windup: 2.2, radius: 2.6, count: 2, damage: 34, onDeath: 1 },
  [Affix.Vampiric]: { heal: 0.6 },
  [Affix.Waller]: { every: 9, windup: 0.55, duration: 4, width: 4.4 },
  [Affix.Hasted]: { speed: 1.35, attack: 1.3 },
  [Affix.Shielded]: { every: 10, shield: 0.25, duration: 5 },
  [Affix.Plagued]: { every: 5, windup: 0.8, radius: 2.4, duration: 6, dps: 14 },
  [Affix.Stormcaller]: { every: 4, windup: 0.85, radius: 1.6, count: 4, damage: 24 },
} as const;

export const STATUS = {
  chillSlow: 0.22,
  chillToFreeze: 100,
  freezeSeconds: 2,
  burnTick: 0.5,
  bleedTick: 0.5,
  vulnerableBonus: 0.2,
  /** Build-up lost per second once the chill itself has run out. */
  frostDecay: 45,
  /** Seconds of freeze and stun kept per Tier; what a boss shrugs off fills its stagger bar instead, per second. */
  control: [1, 0.8, 0.5, 0],
  /** Chill build-up kept per Tier. */
  frostTaken: [1, 0.75, 0.45, 0.2],
  controlToStagger: 0.35,
  /** Knockback kept per Tier, on top of the mass. */
  knockTaken: [1, 0.75, 0.4, 0],
  /** An elite whose stagger bar is full stands open for this long. The boss uses BOSS.staggerSeconds. */
  staggerSeconds: 2.6,
} as const;

/** Chill build-up per hit of the frost skills; an enemy freezes at STATUS.chillToFreeze. */
export const FROST = { basic: 15, star: 14, starBurst: 34, field: 7, shroud: 38, storm: 6, blackIce: 24, step: 30, decoy: 45 } as const;

/** Elemental reactions. `share` = extra damage as a share of the hit that set it off. */
export const REACTION = {
  /** Per target and reaction, seconds. */
  cooldown: 1,
  shatter: { share: 0.4, radius: 2.3 },
  thermal: { share: 0.5, radius: 2 },
  /** Pays the rest of the bleeding at once, times `rest`. */
  hemorrhage: { rest: 1.5, radius: 1.2 },
  detonate: { share: 1, radius: 2.6 },
  /** Seconds between the hit and the explosion: reads as cause and effect, and keeps chains from resolving in one step. */
  delay: 0.07,
  knock: 2.5,
} as const;

/** Damage and speed from hero buffs (BuffId), additive fractions. */
export const BUFF = { requiemDamage: 0.3, fervourDamage: 0.25, shrineDamage: 0.25, wardBarrierSeconds: 5 } as const;

export const HAZARD = {
  /** The hero is hit when this much of the body is inside: the edge of a telegraph is forgiving. */
  heroPad: 0.18,
  /** Pool slots kept free for enemy telegraphs: extra explosions of the hero are dropped first. */
  reserve: 28,
  /** How long burning, chill and poison stay on the hero after leaving the ground that causes them. */
  linger: 1.2,
  /** Share of a poison pool's damage per second that goes on during that time. */
  lingerShare: 0.4,
} as const;

export const LOOT = {
  /** ref: 0.42 s flight, items of one source leave 60-120 ms apart. */
  arc: 0.42,
  stagger: 0.09,
  /**
   * Where drops land: usually on a ring between ringFrom and ringUntil around the source (ref: 2.7 m on average). When it is
   * full or walled off, the search goes on in steps of ringStep between ringMin and ringTo. `spacing`: between neighbours.
   */
  ringFrom: 2,
  ringUntil: 3.4,
  ringMin: 0.7,
  ringStep: 0.55,
  ringTo: 4.2,
  spacing: 0.6,
  /** Room around a drop and on the line to it: what the hero needs (HERO.radius). With less, one in 35 lay behind a coffin where nobody could take it. */
  clearance: 0.42,
  /** Items land at least this far from the hero: at his feet they would be in the bag before he has seen them. */
  heroGap: 1.3,
  magnetSpeed: 16,
  /** Distance at which a drop flying to the hero is taken. */
  catchRadius: 0.45,
  /** Time an item lies on the ground before walking over it picks it up. */
  settle: 0.35,
  /** Globes, potions and items hidden by the loot filter vanish when nobody has taken them for this long. */
  fadeAfter: 180,
  /**
   * Per Tier: chance and number of items, lowest rarity of the first one, chance of a globe and of a potion, chance and
   * number of gold piles and their size, chance of materials, extra luck.
   */
  tier: [
    { item: 0.07, items: 1, floor: 0, globe: 0.11, potion: 0.015, gold: 0.4, piles: 1, goldMin: 4, goldMax: 11, material: 0.04, luck: 0 },
    { item: 0.45, items: 1, floor: 0, globe: 0.35, potion: 0.08, gold: 0.9, piles: 1, goldMin: 14, goldMax: 30, material: 0.25, luck: 0.3 },
    { item: 1, items: 2, floor: 1, globe: 0.8, potion: 0.5, gold: 1, piles: 2, goldMin: 18, goldMax: 35, material: 0.8, luck: 0.8 },
    { item: 1, items: 6, floor: 3, globe: 1, potion: 1, gold: 1, piles: 5, goldMin: 36, goldMax: 64, material: 1, luck: 2 },
  ],
  materialMin: 1,
  materialMax: 3,
  /** Chance that boss materials are sigils (rarity Legendary) instead of ash. */
  sigil: 0.6,
  /** A great enemy leaves the power that only he carries. */
  heirloom: 0.35,
  globeHeal: 0.15,
  potionRefill: 1,
  breakable: { gold: 0.32, goldMin: 2, goldMax: 7, globe: 0.07, reach: 0.35 },
} as const;

/**
 * Daily descent: ash and sigils for the first clear of a day, per difficulty tier. Three sigils take one item through its
 * last two upgrades. `remembered` = days the save keeps, so that setting the clock back does not pay twice.
 */
export const DAILY = { ash: [20, 30, 45, 60, 80, 100], sigils: [3, 3, 4, 4, 5, 6], remembered: 8 } as const;

/**
 * Skill ranks 1..5 (HeroStats.skillRank): hit coefficient x (1 + damage * (rank - 1)), guard barrier x (1 + barrier * (rank - 1)).
 * `evade` (recharge) is already inside HeroStats.evadeCooldown.
 */
export const RANK = { max: 5, damage: 0.12, barrier: 0.08, evade: 0.05 } as const;

/**
 * Legendary powers, one entry per LegendaryPower bit (systems/items-powers.ts). The tooltip text is built from these
 * numbers. `coef` = share of weapon damage, life shares are fractions of the named life pool.
 */
export const LEGENDARY = {
  cinderWake: { seconds: 3, radius: 1.1, tick: 0.5, coef: 0.3 },
  tollingBlow: { every: 5, radius: 3, coef: 0.8 },
  bloodCandle: { heal: 0.02 },
  shackledSaint: { targets: 3, radius: 7, coef: 0.6 },
  hollowCrown: { crit: 0.01, max: 15, radius: 8 },
  graveEcho: { life: 0.15, radius: 2.8 },
  lastRites: { below: 0.35, barrier: 0.4, cooldown: 30 },
  brokenVow: { seconds: 3 },
  /** Never more than `cap` average weapon hits. */
  winterHeart: { life: 0.25, radius: 2.6, cap: 6 },
  /** Bonus builds while moving, reaches `max` after `ramp` seconds and drains `decay` times as fast when standing. */
  pilgrimStride: { max: 0.2, ramp: 4, decay: 2 },
  /** `half` = half width of what the cord cuts, `reach` = its greatest length, `delay` = from the blow of the core skill to the pull. */
  lastMeasure: { seconds: 4, coef: 1.6, half: 0.8, reach: 14, hold: 0.6, delay: 0.1, knock: 2 },
} as const;

/** What a whole set does (systems/item-sets.ts builds its text from these numbers). */
export const SETS = {
  /** Last blow of the basic combo: a heavy one. */
  toll: { bonus: 0.75, stagger: 3 },
  /** More charges of the tactical skill. */
  keep: { charges: 1 },
  /** Times NAIL.below and NAIL.belowOpen. */
  nails: { below: 2 },
  /** Shares of maximum life: what the whole price of a core skill is worth, and what may not be burned. */
  tallow: { life: 0.08, least: 0.15 },
  /** Cooldowns of all other skills while the guard skill holds. */
  washings: { pace: 3 },
  /** Seconds the core skill is free after a blow went through an evade. */
  drowned: { free: 3 },
} as const;

/** Skill modifiers, one entry per SkillMod bit (systems/skill-tree.ts builds its text from these numbers). */
export const MODS = {
  thirdHitWave: { coef: 0.7, length: 7, halfWidth: 1.1, speed: 18 },
  /** Total coefficient over `seconds`. The third blow of the combo always overpowers whom the first two opened. */
  bleedEdge: { coef: 0.75, seconds: 4 },
  /** After a kill, for `seconds`. */
  swiftRite: { speed: 0.15, seconds: 3 },
  twinWave: { coef: 0.5, delay: 0.18 },
  emberground: { seconds: 3, tick: 0.5, coef: 0.12 },
  critDetonate: { coef: 0.5, radius: 2 },
  widerNoose: { radius: 0.35 },
  /** `pull` replaces the skill's own share of the way to the centre. */
  drag: { stun: 0.6, vulnerable: 1, pull: 1 },
  echo: { delay: 1, coef: 0.6 },
  thornedWard: { coef: 0.6 },
  /** `move` while the ward holds. */
  cleansing: { heal: 0.12, move: 0.15 },
  bulwark: { barrier: 0.5 },
  fourthPulse: { delay: 1.3, radius: 10, coef: 1.4 },
  sanctuary: { seconds: 6, radius: 5, heal: 0.03, tick: 0.5 },
  /** Every kill also takes `cut` seconds off the cooldown, at most `cutMax` per cast. */
  finalVerse: { below: 0.3, bonus: 0.8, cut: 1, cutMax: 12 },
  emberTrail: { seconds: 2.5, radius: 1, tick: 0.5, coef: 0.2 },
  extraCharge: { charges: 1 },
  phaseStrike: { coef: 1.1, radius: 1.2 },
  /** Narrow enough that all three shards of a throw find a man-sized target at 6 m. `share`: damage of each shard, because a wide body like the boss takes them all. */
  splitShards: { shots: 2, spreadDeg: 6.5, share: 0.64 },
  deepChill: { power: 0.6, seconds: 1 },
  pierce: { targets: 2 },
  twinStar: { coef: 0.4, spreadDeg: 18 },
  hungryStar: { radius: 3, pull: 2.4 },
  shatterBurst: { bonus: 0.35 },
  widerGrasp: { radius: 0.35 },
  /** `critDamage` is added to critical hits on frozen enemies. */
  brittle: { bonus: 0.2, critDamage: 0.25 },
  secondFrost: { delay: 2.4, freeze: 1.2, coef: 0.6 },
  /** Missiles crawl at `slow` speed inside the shroud and fly back at `speed` when they reach the hero. */
  mirrorShroud: { coef: 1.2, slow: 0.4, speed: 20 },
  iceArmor: { reduction: 0.15 },
  frostNova: { coef: 1, radius: 4.5, freeze: 1.2 },
  longWinter: { seconds: 2 },
  blackIce: { vulnerable: 2 },
  /** Heals per enemy struck by a tick, and the radius gained per kill inside the storm. */
  devour: { heal: 0.004, grow: 0.25, growMax: 2, killHeal: 0.02 },
  frostStep: { radius: 2.6, chill: 3, coef: 0.4 },
  decoy: { seconds: 2.5, radius: 10 },
} as const;

/** Dungeon affixes the sim acts on, keyed like DUNGEON_AFFIXES in systems/tiers.ts (bits in World.tier.affixes). Damage is before World.tier.damage. */
export const DUNGEON = {
  coldFloors: { every: 7, windup: 1.3, radius: 2.4, damage: 16, chill: 2.5 },
  volatileDead: { chance: 0.3, windup: 1.6, radius: 2.3, damage: 22 },
  huntingStorm: { every: 6, windup: 0.95, radius: 1.9, damage: 26, lead: 0.35 },
  /** Chance that a slain normal enemy climbs out again once as a Husk with this share of life. */
  thinVeil: { chance: 0.12, delay: 1.4, life: 0.5 },
  famine: { healing: 0.6 },
  heavyTithe: { cost: 1.2 },
  swiftDead: { speed: 1.18, attack: 1.12 },
  /** Damage taken by others near a living elite. */
  ironRanks: { radius: 7, taken: 0.75 },
  bloodPrice: { share: 0.25, seconds: 3 },
  longShadow: { speed: 1.3, count: 1 },
  /** The last two are folded into World.tier by applyDifficulty: nothing to do in the sim. */
  swollenRanks: { hp: 1.3 },
  whettedBlades: { damage: 1.25 },
} as const;

/** Monster strength at the hero's level (systems/tiers.ts folds it into World.tier; do not apply it again per enemy). */
export const LEVEL_SCALE = { hpGrowth: 1.0765, hpLinear: 0.108, damageGrowth: 1.066, xpGrowth: 1.055, goldGrowth: 1.045 } as const;

/** Path finding (sim/nav.ts). */
export const NAV = {
  /** Body radius per flow field: hero-sized units, haulers, the boss. A unit uses the first class that fits it. */
  radii: [0.42, 1.1, 1.8],
  /** Flow fields reach this many metres of walking distance around the hero. */
  flowRange: 40,
  /** A flow field is rebuilt at most this often, in steps, and only one field per step. */
  flowEvery: 6,
  /** A field nobody sampled for this many steps is not rebuilt. */
  flowIdle: 120,
  /** Cells of the field a unit looks ahead for a straight line. */
  lookAhead: 7,
  /** Largest clearance kept in the distance field, metres. */
  clearCap: 3,
  /** Extra cost (a straight cell costs 10) for cells closer than `wallMargin` to the body limit. */
  wallCost: 6,
  wallMargin: 0.3,
  /** Solid pieces at least this tall block sight and shots. */
  sightHeight: 1.3,
  gateThickness: 0.5,
  /** Temporary walls (Waller affix) that may stand at once. */
  walls: 24,
  hashCell: 2,
} as const;

/**
 * What the player sees of the ground, in metres from the hero: the picture of the game at 16 to 9, 0.5 m inside its edge and above the
 * bar of the skills, for a chest 1 m over the floor (`render/camera.ts`; `tests/sim-sight.test.ts` holds the two together). The camera
 * looks down at a slant, so there is less room below the hero than above him, and less to the sides the farther down. Nobody begins
 * a blow from outside. Great enemies themselves are not bound by it. Screens down to 4 to 3 show all of this; what a narrower one, or
 * a player who has zoomed in, sees of it is World.view.
 */
export const SIGHT = {
  up: 6.8,
  down: 4.9,
  /** Half the width at the height of the hero, and how much of it is lost per metre down. */
  side: 8.1,
  lean: 0.377,
  /** Metres of ground that a chest 1 m over the floor hides at the upper edge. */
  behind: 1.7,
  /** The picture is wider while an elite or a great enemy is near (`CAMERA.framing`). An elite counts on it for himself, in a great fight everybody does. */
  elite: 1.2,
  great: 1.5,
  /** Casters leave themselves this much room between the edge and the place they back off to. */
  room: 1.5,
};

/** The practice yard (sim/yard.ts). */
export const YARD = {
  /** The dice of every trial. */
  seed: 0x7a11,
  /** Seconds that the quick number looks back. */
  window: 5,
  /** Seconds without damage after which the tally rests. Burning and bleeding are damage too. */
  rest: 4,
  /** What he has begun strikes on without him for this long at most, seconds: the longest storm, and the way to it. */
  outlasts: 10,
  /** A trial shorter than this is not compared with another one, seconds. */
  least: 5,
  /** Until then luck decides more than a ring, seconds. With other dice the same build is off by up to 9 % after 10 s, 5 % after 30 s and 3 % after 60 s (standard deviation). */
  sure: 30,
  /** A trial is compared second by second with the one before for this long, seconds. Afterwards luck and the order of the skills have evened out. */
  course: 180,
  /** A single blow counts as if it had taken this long, seconds. */
  shortest: 1,
  /** Where the puppet hangs, and how many small ones hang how far around it, metres. */
  x: 0, z: 0, around: 6, ring: 2.3,
  /** Seconds of a swing after a blow, and the share of it after which the next blow starts another. */
  swing: 0.6, again: 0.35,
} as const;

/** Behaviour of every enemy but the boss (sim/enemies.ts). */
export const AI = {
  /** Climbing out of the ground, and how deep it starts. */
  spawnSeconds: 0.9,
  spawnDepth: 1.7,
  /** Longest pause between noticing the hero and moving, so a pack does not start as one. */
  noticeSeconds: 0.35,
  /** Seconds between two decisions of one unit, +- a quarter. */
  think: 0.2,
  /** Share of the wind-up that still follows the hero. */
  trackShare: 0.6,
  /** Attack tokens: at most `strikes` melee swarmers land a blow, and `casts` casters let go, within `strikeWindow` seconds. */
  strikes: 4,
  casts: 3,
  strikeWindow: 0.5,
  /** Casters farther away than this hold fire, also in the corners of the picture. What the player sees is SIGHT. */
  castRange: 9,
  /** Attack chances that add up to less than 1 are taken with this share per decision: a leap is an event, not a habit. */
  rareShare: 0.4,
  /** Pause between any two attacks of one unit. */
  attackGap: 0.25,
  /** Spread of cooldowns and speed between units, +- share. */
  cooldownSpread: 0.15,
  speedSpread: 0.08,
  /** Attack speed lost per share of movement slow. */
  chillAttack: 0.1,
  /** Places around the hero: 8 to strike from, 12 to wait at. `gap` is the free space between the bodies. */
  innerSlots: 8,
  outerSlots: 12,
  slotGap: 0.32,
  outerRing: 2.9,
  /** Those who wait pace up and down: the whole ring turns to and fro, radians, each place a little on its own. */
  sway: 0.5,
  swayRate: 0.35,
  swayOwn: 0.16,
  /** Bodies wider than this take the neighbouring places too. */
  wideBody: 0.7,
  /** Chasers head for a place, not for the hero, inside this distance. */
  slotRange: 7,
  /** Largest part of the circle walked around the hero per approach, radians, and the detour radius for it. */
  arcStep: 0.9,
  arcRoom: 0.9,
  /** Seconds of hero movement chasers aim ahead. */
  lead: 0.3,
  /** Free space kept between bodies, push per metre of overlap (1/s) and its limit, m/s. A husk is drawn 1.25 m wide on a body of 0.72 m: with less than this they stand in each other. */
  personalSpace: 0.45,
  /** Bodies that touch push so many times harder: in a throng the soft push of the outer ones would press the inner ones together. */
  touchPush: 3,
  pushRate: 9,
  pushMax: 3.2,
  /** From this mass up a unit is not moved by the hero: the hero is. */
  heavyMass: 4,
  /** Slow walk around the hero as a share of speed, seconds per direction. */
  strafeSpeed: 0.45,
  strafeMin: 1.1,
  strafeMax: 2.4,
  /** Ranged units back off for at most this long, then stand and fight for a while. */
  retreatMax: 1.5,
  standSeconds: 2.2,
  retreatLook: 2.2,
  /** Closer than this share of their distance they mostly back off before they think of attacking. */
  panicShare: 0.6,
  panicChance: 0.7,
  /** Ranged units come up to this much closer than they must, each to its own distance, and strafe away from others this near. */
  keepSpread: 2,
  elbowRoom: 3.5,
  /** Drift towards the hero while winding up a melee blow, m/s. */
  lungeSpeed: 1.5,
  leapHeight: 1.5,
  /** A charge that meets a wall leaves the unit stunned for this long. */
  crashStun: 1.4,
  /**
   * Bodies thrown faster than `corpseHopFrom` (m/s) leave the ground: upward share of the speed and its limit. Friction (1/s) on
   * the ground, where ref: a body lies still 0.2-0.45 s after death, and in the air.
   */
  corpseHopFrom: 3,
  corpseHop: 0.7,
  corpseHopMax: 4.4,
  corpseDrag: 9,
  corpseAirDrag: 1.7,
  gravity: 16,
  /** Seconds until the body lies, per EnemyType. ref: ~300 ms. The puppet never does. */
  fallSeconds: [0.38, 0.5, 0.9, 0.42, 3.4, 4, 0, 0.35, 0.7],
  /** A corpse younger than this is never recycled for a new enemy, seconds. */
  corpseMin: 1,
  /** Flight of enemy missiles: seconds, radius, and the share of the hero's movement they are aimed ahead of. */
  shotLife: 1.6,
  shotRadius: 0.22,
  shotLead: 0.5,
  shotFanDeg: 11,
} as const;

/** Elite affixes and dungeon affixes, beyond the numbers per affix in AFFIX and DUNGEON (sim/affixes.ts). */
export const AFFIX_RULES = {
  /** Affixes per Tier, and the World.tier.index from which elites get one more. */
  count: [0, 1, 2, 0],
  extraFrom: 2,
  /** Casts only with the hero this close. */
  range: 13,
  /** First cast after this share of the period, so a fight does not open with a carpet of telegraphs. */
  firstMin: 0.35,
  firstMax: 0.8,
  /** Ground areas after the first one land this far from the hero, metres. */
  scatterMin: 2.8,
  scatterMax: 5,
  /** Seconds between the marks of a Stormcaller. */
  stormGap: 0.18,
  /** A raised wall stands this far behind the hero, and its half depth. */
  wallBehind: 2.4,
  wallDepth: 0.35,
  poisonTick: 0.5,
} as const;

/** What sim/boss.ts needs to know of a great enemy. The rest of his numbers belongs to his script alone. */
export interface BossAi {
  /** Every warning stays unchanged for at least this long before it goes off, in every phase. ref: 0.80-0.85 s. */
  readonly fairWarning: number;
  /** Attack chains per phase, by attack id. The first one of a phase opens it. */
  readonly patterns: readonly (readonly (readonly string[])[])[];
  /** Seconds of plain walking after a chain, per phase: the time to strike back. */
  readonly rest: readonly number[];
  /** Share of the recovery kept between two attacks of a chain. */
  readonly chainRecover: number;
  /** Longest walk towards a hero who is out of reach before a longer attack replaces the planned one. */
  readonly approach: number;
  /** It attacks only when it faces the hero within this angle, radians. */
  readonly facing: number;
  /** Intro: share of it spent rising out of the ground, and the depth. */
  readonly riseShare: number;
  readonly riseDepth: number;
  /** Phase change: seconds, push on the hero and its reach, husks and votaries that come with it per phase. */
  readonly changeSeconds: number;
  readonly changePush: number;
  readonly changeReach: number;
  readonly husks: readonly number[];
  readonly votaries: readonly number[];
  /** Helpers climb out this far from the hero. */
  readonly escortFrom: number;
  readonly escortTo: number;
  /** Seconds in the last phase until it goes berserk, the roar, and what that does to rest and pace. */
  readonly enrageAfter: number;
  readonly enrageRoar: number;
  readonly enrageRest: number;
  readonly enragePace: number;
  /** Shakes of the fall, seconds after death. */
  readonly deathShakes: readonly number[];
}
/** The pace that all great enemies have in common. */
const GREAT_ENEMY = {
  fairWarning: 0.85,
  rest: [1.7, 1.4, 1.1],
  chainRecover: 0.45,
  approach: 1.8,
  facing: 0.3,
  riseShare: 0.62,
  changeSeconds: 2.4,
  changePush: 24,
  changeReach: 9,
  escortFrom: 4.5,
  escortTo: 8,
  enrageAfter: 32,
  enrageRoar: 1.2,
  enrageRest: 0.55,
  enragePace: 1.15,
} as const;

/** The fight against Osmund (sim/bosses/cantor.ts). Attack numbers are in ENEMIES[EnemyType.Boss], phase limits in BOSS. */
export const BOSS_AI = {
  ...GREAT_ENEMY,
  patterns: [
    [['bellslam'], ['sweep', 'sweep'], ['chainline'], ['sweep', 'bellslam'], ['chainline', 'bellslam']],
    [['toll'], ['charge', 'sweep'], ['mourners'], ['chainline', 'chainline'], ['sweep', 'bellslam'], ['toll', 'bellslam']],
    [['cinderrain'], ['toll', 'chainline'], ['charge', 'charge'], ['sweep', 'sweep', 'bellslam'], ['mourners'], ['cinderrain', 'chainline']],
  ],
  riseDepth: 7.3,
  husks: [0, 4, 4],
  votaries: [0, 0, 1],
  deathShakes: [0, 1.1, 2.5],
  /** Mourners are called only while at most this many others live. */
  escortMax: 2,
  /** Bell tolls start this far from the body: right under the bell is safe. Opening of the ring and its turn from ring to ring, degrees. */
  tollFrom: 4,
  tollGapDeg: 26,
  tollTurnDeg: 26,
  /** Free ground between any two cinders that burn at the same time, metres: the lanes. */
  rainLane: 1.7,
  /** Every n-th cinder falls on the hero himself. */
  rainAimed: 3,
  /** Cracks a bell slam leaves from the second phase on. */
  crack: { radius: 3.85, windup: 0.3, seconds: 10, tick: 0.5, dps: 16, max: 3 },
  /** Extra chain lines in the last phase. */
  extraLines: 2,
  /** A charge that meets the wall: stunned, and that much of the stagger bar filled. */
  crashStun: 2,
  crashStagger: 0.12,
} as const;

/** The fight against Wystan (sim/bosses/wright.ts). Attack numbers, also the half widths of bands and lanes, are in ENEMIES[EnemyType.Wright]. */
export const WRIGHT_AI = {
  ...GREAT_ENEMY,
  patterns: [
    [['nail', 'nail', 'nail', 'cord'], ['maul', 'maul', 'lidfall'], ['maul', 'nail', 'nail', 'nail', 'cord'], ['lidfall']],
    [['nail', 'nail', 'nail', 'nail', 'cord', 'seal'], ['maul', 'lidfall'], ['nail', 'nail', 'nail', 'nail', 'cord'], ['maul', 'maul', 'nail', 'nail', 'nail', 'cord', 'seal']],
    [['nail', 'nail', 'nail', 'nail', 'nail', 'walkcord'], ['nail', 'nail', 'nail', 'nail', 'nail', 'cord', 'seal'], ['maul', 'nail', 'nail', 'nail', 'nail', 'cord'], ['maul', 'maul', 'lidfall']],
  ],
  riseDepth: 5.9,
  husks: [0, 4, 4],
  votaries: [0, 0, 0],
  deathShakes: [1.2, 3.1],
  /** A nail this close to another of its web only drives that one deeper. Nails stay `inset` inside the arena. Seconds in the air, and seconds they need to sink. */
  nail: { near: 1.5, inset: 0.6, fuse: 0.95, sink: 0.5 },
  /** Seconds a band is red, and the ways out of it that count as fair: straight ones of these lengths, that much farther from every danger than its reach. */
  cord: { red: 1.15, directions: 16, strides: [0.8, 1.3, 1.8, 2.3, 2.8], spare: 0.05 },
  /** A taut cord this close to his middle holds him: seconds, and share of the stagger bar. */
  bind: { reach: 0.7, seconds: 1.6, stagger: 0.12 },
  /** Wax burns at the nails after the seal, but never at two that are closer than `apart`. */
  seal: { windup: 0.3, seconds: 5.5, tick: 0.5, dps: 14, apart: 2.2 },
  /** His way along the cords: m/s, seconds of turning at a nail, hits at most, seconds on his knees. */
  leg: { speed: 12, turn: 0.25, hits: 2, knees: 2.2 },
} as const;

/** Encounters (sim/director.ts). ref: 6-14 living enemies in a normal fight, 25-40 in an event. */
export const DIRECTOR = {
  /** Living enemies at once; whoever does not fit climbs out when there is room. */
  maxAlive: 40,
  /** Bodies per normal member of a spawn group: hand-made ones by their mode, and those of generated dungeons. ref: 6-9 enemies around the hero, 12-16 at peaks. */
  crowd: { ambient: 2, ambush: 2.6, dungeon: 1.4 },
  /** Sleeping groups appear this far beyond their trigger distance, out of sight, and go when the hero is far away again. */
  placeAhead: 14,
  forgetAt: 46,
  /** A group wakes only when the walk to it is not much longer than its trigger distance, so nothing wakes behind a wall. */
  walkShare: 1.6,
  /** Seconds between two members of an ambush. */
  ambushGap: 0.07,
  toastGap: 12,
  /** Braziers of the crypt that light the way: how many count, and from how close the hero lights one. */
  beacons: 4,
  beaconReach: 2.4,
  /** The boss rises when the hero is this far inside the arena, metres, after a short silence. */
  arenaInset: 2.5,
  bossDelay: 0.6,
  /** After the boss has fallen: the gates open, then the chest appears. It opens for a hero this close and throws its loot in `chestBursts`. */
  sealsOpenAfter: 2.5,
  chestAfter: 4,
  chestReach: 1.7,
  chestBursts: 5,
  chestGap: 0.35,
  /** Metres from the corpse of the boss, which would hide the chest, to the nearest and farthest place for it; from the hero, from a station; and its free radius. */
  chestFrom: 5,
  chestTo: 12,
  chestFromHero: 2.5,
  chestFromStation: 2.5,
  chestRoom: 1,
  /** Reward for a finished objective, in husks' worth of experience. */
  objectiveXp: 12,
} as const;

/**
 * Standing bells (sim/bells.ts, docs/standing-bells.md). `amount` of a toll counts in lives of a common husk of the
 * running tier, so a rule is worth the same at every level and in any gear. Change amounts to balance, not the rules.
 */
export const BELL = {
  /** Seconds a rule holds, and seconds from the stroke until it begins and the first rank climbs out. */
  seconds: 20,
  delay: 1.1,
  /** So long after something was picked up with the interact key, or an item by walking over it, that key rings no bell. Pressed before that, it waits as long again, but never more than `tapping` seconds in all: an impatient hand would wait for ever. */
  afterLoot: 0.5,
  tapping: 2,
  /** An item that comes down within this many metres holds that key back as well: he is tapping for it already. */
  fallsNear: 4,
  /** Between two bodies of one rank. */
  bodyGap: 0.06,
  /** The second rank is marked when this few of the pack live, or this long after the first one climbed. */
  thinned: 2,
  secondAfter: 8,
  ranks: [
    [
      { type: EnemyType.Husk, tier: Tier.Normal }, { type: EnemyType.Husk, tier: Tier.Normal }, { type: EnemyType.Husk, tier: Tier.Normal },
      { type: EnemyType.Husk, tier: Tier.Normal }, { type: EnemyType.Oathbound, tier: Tier.Normal }, { type: EnemyType.Oathbound, tier: Tier.Normal },
      { type: EnemyType.Husk, tier: Tier.Normal },
    ],
    [
      { type: EnemyType.Husk, tier: Tier.Normal }, { type: EnemyType.Husk, tier: Tier.Normal }, { type: EnemyType.Husk, tier: Tier.Normal },
      { type: EnemyType.Votary, tier: Tier.Normal }, { type: EnemyType.Oathbound, tier: Tier.Normal }, { type: EnemyType.Oathbound, tier: Tier.Champion },
    ],
  ],
  /** One more husk in each rank for every so many tiers. */
  tiersPerHusk: 3,
  /** No place closer to the hero than this is marked, and nobody climbs out closer than that. */
  markFrom: 3,
  riseFrom: 1.5,
  /**
   * Whoever falls is gathered, up to `most`; the next core skill looses all of them in one toll on the strongest it strikes.
   * `most` of them are worth `amount`, fewer that times (their share ** growth): five a third of it, four next to nothing.
   * It has to be so steep, because he who never waits has three to five at hand with every cast. `wait`: seconds after its
   * first blow in which a cast still looks for somebody stronger, as long as the wave of Cinder Cleave runs.
   */
  dead: { radius: 2.6, amount: 4, growth: 6, most: 6, wait: 0.26, knock: 2, delay: 0.12 },
  /** `cooldown`: the longest one of the swap here, of the evade below. */
  vow: { radius: 3.6, amount: 0.75, knock: 1, delay: 0.06, cooldown: 0.7, freeCore: 2.5 },
  step: { radius: 3.8, amount: 0.6, knock: 4, delay: 0.05, cooldown: 1.1 },
  /**
   * The foe he struck last is marked, and a direct blow on another one tolls on him: worth nothing when the two stand closer
   * than `from` metres, the share `least` of `amount` there and all of it from `full` metres on, at most once every `every`
   * seconds. What a blow strikes up to `sameBlow` seconds after the marked one still belongs to that blow, and tolls nothing.
   */
  far: { radius: 3.2, amount: 2.5, least: 0.4, from: 5, full: 8.5, sameBlow: 0.3, knock: 1, delay: 0.1, every: 0.4 },
} as const;

/**
 * How a new hero wakes (sim/waking.ts): seconds in which a skill flies to him, seconds between one that has come and the
 * next, and the share of every blow that he takes until he has them all. Should people fall much more often than the bot,
 * lower `blows` before anything else.
 */
export const WAKE = { flight: 0.6, gap: 6, blows: 0.75, near: 8, seen: 0.5, waits: 1.5 } as const;

/** The night before he wakes (sim/night.ts). */
export const NIGHT = {
  /** What it adds to the hero: damage, life, resource per second. */
  power: 3, life: 2, flow: 3,
  /**
   * Share of a blow of the dead, and the share of his life at which the bell comes early. It lies above the one at which the
   * edges of the picture turn red (views.ts), so nobody sees himself dying before it rings.
   */
  blows: 0.3, early: 0.4,
  /** Second, EnemyType and bodies of each pack; how many husks come for a body whose model is not there yet. The last one has just climbed out when the bell rings: it has to have somebody to fell. */
  packs: [
    [0.6, EnemyType.Husk, 10], [4, EnemyType.Husk, 8], [7.5, EnemyType.Oathbound, 3], [8, EnemyType.Husk, 8], [12, EnemyType.Hauler, 2], [12.5, EnemyType.Husk, 8],
    [16, EnemyType.Votary, 3], [16.5, EnemyType.Husk, 8], [19.5, EnemyType.Hauler, 1], [20, EnemyType.Husk, 8], [22.2, EnemyType.Husk, 12],
  ],
  instead: 2,
  /** Most of them alive at once, and seconds between two that climb out. */
  most: 28, gap: 0.06,
  /** Metres from him to where a pack climbs out, and the radius of a pack. Is he farther than `hold` from where he began, it comes from there, within so many radians, and draws him back to the door. */
  from: 6, to: 10, clump: 2.6, hold: 8, wide: 1.6,
  /** Seconds: one stroke far away, and the first of the three. */
  hint: 12, bell: 24,
  /** Seconds between the three, and after the first one until the picture goes dark, until it is black, and until the night is over. */
  apart: 1.3, dark: 3.6, black: 4.1, over: 4.6,
  /** Metres a second at which each runs out, how far the eye follows it, and how far from him it begins at the most. */
  front: 30, reach: 24, away: 14,
  /** Seconds to black for who wants no more of it, and how soon he may say so. */
  leave: 0.6, asks: 1,
} as const;

/** The hero's own dead (sim/fallen.ts). `barrier`: share of his life, `blessing`: seconds of BuffId.Shrine. `ash`: most that a body of an earlier run holds, one per wave. */
export const FALLEN = { reach: 1.3, barrier: 0.3, barrierSeconds: 8, blessing: 12, ash: 20 } as const;

/**
 * Contracts of the ringers (sim/contracts.ts, docs/contracts.md), measured by tests/contracts-report.ts. Six numbers = by tier
 * 0 to 5, four = by nails gone, three = by Purse.
 */
export const CONTRACT = {
  /** Dead between the stroke of a bell and its end. `beside`: so many bodies its hall must hold for the task to be offered. */
  toll: { goal: 18, beside: [10, 10, 10, 8, 8, 8] },
  /**
   * `life`: share of what an elite has, `perNail` of it more for each nail. `xp`: share of his experience a nail adds, for the
   * time the wait takes. `size`: share a nail adds to his size, not to his radius. `out`: metres in front of the coffin where
   * he climbs out.
   */
  lid: { nails: 3, life: [1, 1, 1, 0.8, 0.8, 0.7], perNail: 0.25, xp: 1, gifts: [1, 2, 2, 3], size: 0.04, out: 2 },
  /**
   * `clock`: seconds from the first who falls until the rope pulls. `life` and `blow`: share of what a champion has and
   * deals; two soldiers at once fell whoever fights hand to hand. `rise`: share of his life each comes back with. `side` of
   * the triangle they stand in. They are put there when the hero is closer than `place` and wake at `trigger`.
   */
  rope: { clock: [4, 4, 4, 5, 5, 6], life: [1, 1, 1, 0.7, 0.7, 0.7], blow: [1, 1, 1, 0.7, 0.7, 0.7], rise: 0.5, side: 2.1, place: 24, trigger: 6 },
  /**
   * `reach`: metres from the middle of the grave within which he has to fall. Anywhere else he gets up again after `clock`
   * seconds with `rise` of his life, `rises` times; the next fall beside it is the end. `life` and `blow`: share of what a
   * champion has and deals, `pace` of his speed. He is put there when the hero is closer than `place` and wakes at `trigger`.
   */
  grave: { reach: 4, rises: 2, clock: 3, life: [0.8, 0.8, 0.8, 0.7, 0.7, 0.6], blow: [0.8, 0.8, 0.8, 0.6, 0.6, 0.5], pace: 0.85, rise: 0.6, place: 24, trigger: 6 },
  /** Ash and sigils by Purse, out of the last chest; `perTier` more ash for each tier, `rich` sigils from tier `richFrom` on. */
  purse: { ash: [4, 8, 12], perTier: [1, 2, 2], sigils: [0, 1, 1], rich: [0, 1, 2], richFrom: 3 },
} as const;

/**
 * The grave lights of an undervault (sim/wisps.ts). `most` go with him at a time. One goes out when his life falls below `low`,
 * where the edge of the screen turns red, and the next one not before he was above `well` again. On the water of the basin each
 * takes `weaker` of the life of the great enemy; led past him, each is worth `gifts` more throws of the last chest. Measured with
 * the bot (docs/grave-lights.md): from the fourth difficulty on both bring about the same per minute, before that the chest brings more.
 */
export const WISPS = { most: 5, low: 0.35, well: 0.5, weaker: 0.06, gifts: 1 } as const;

/** Wave survival. A wave is a purse of points; every enemy type has a price. */
export const WAVES = {
  /** Points of the first wave, more per wave, and growth on top. */
  purse: 22,
  purseStep: 8,
  purseGrowth: 1.05,
  /** Per EnemyType Husk, Votary, Hauler, Oathbound: price, relative weight, and the wave from which it comes. */
  price: [1, 2.2, 6, 1.6],
  weight: [16, 3, 1.2, 4],
  from: [1, 2, 4, 3],
  championFrom: 3,
  championChance: 0.08,
  /** Every n-th wave brings elites: one, and one more for every `elitesPer` waves. */
  eliteEvery: 3,
  elitesPer: 6,
  elitesMax: 4,
  /** Enemies come in bursts from one direction, small and close together: that keeps their number on the screen even. */
  burstGap: 0.8,
  burstMin: 3,
  burstMax: 5,
  /** Living enemies allowed: at the first wave, and more per wave, up to DIRECTOR.maxAlive. */
  alive: 8,
  aliveStep: 1,
  /** They climb out this far from the hero. */
  ringMin: 5.5,
  ringMax: 9,
  spread: 2,
  /** Life and damage per wave, compounded. */
  hp: 1.08,
  damage: 1.055,
  /** The next wave starts after a rest, or when this few are left for this long. */
  breather: 3,
  firstDelay: 2.5,
  stragglers: 3,
  stragglerSeconds: 5,
  /** Experience per cleared wave, in husks per wave number. */
  xp: 6,
  /** Left near the hero when a wave is cleared. */
  globes: 2,
  potions: 1,
  /** Life and damage in the first wave: a horde is thicker than a pack on the road, so each of them is weaker. */
  firstHp: 0.58,
  firstDamage: 0.65,
} as const;

/**
 * The candles of a vigil (sim/candles.ts). Each Light gives something and asks for something, both until he falls. Measured
 * with the bot (docs/vigil-candles.md): one alone moves the wave he reaches by about two at most.
 */
export const CANDLES = {
  /** Three rise after every so many waves. They burn for `seconds`; after the choice the next wave is `rest` away. */
  every: 2,
  seconds: 12,
  rest: 2.5,
  /** Seconds until they can be taken, and how long he has to stand by one, this close, metres. */
  rise: 0.6,
  dwell: 0.7,
  reach: 1.15,
  /** Places around him, metres; he is taken to stand at most `pull` from the middle of the ring. `room`: how far one may move for an obstacle. */
  places: [[-4.6, -0.5], [0, -2.7], [4.6, -0.5]],
  pull: 5,
  room: 1.5,
  /** His pace and theirs. */
  ferrywoman: { pace: 1.15, theirs: 1.12 },
  /** His blows and theirs. */
  smith: { strike: 1.2, theirs: 1.1 },
  /** A globe for every so many slain; no vials between the waves. */
  midwife: { every: 10 },
  /** The Last Nail falls at so many times the life; more elites in every wave. */
  hangman: { below: 2, elites: 1 },
  /** The slain burst with this share of their life; more of them come. */
  gravedigger: { life: 0.15, radius: 2.2, delay: 0.3, knock: 1.5, more: 1.25 },
  /** Critical strikes; what his barriers hold. */
  glassblower: { crit: 0.15, barrier: 0.5 },
  /** Share of a cooldown that is left; share of healing that is left. */
  sexton: { cooldown: 0.8, healing: 0.75 },
  /** Share of the cooldown of the evade; champions are so many times as likely. */
  lamplighter: { evade: 0.5, champions: 3 },
  /** Gold, magic find on top; life of the dead. */
  almoner: { gold: 2, find: 0.5, theirs: 1.15 },
} as const;

/** Boss rush, the Trial of Bells: Osmund and Wystan in turn, harder every time. */
export const BOSS_RUSH = {
  rounds: 5,
  firstDelay: 2.5,
  hp: 1.32,
  damage: 1.12,
  breather: 6,
  /** Who waits in each round, and the affix he brings. */
  order: [
    { type: EnemyType.Boss, affix: 0 }, { type: EnemyType.Wright, affix: 0 }, { type: EnemyType.Boss, affix: Affix.Frozen },
    { type: EnemyType.Wright, affix: Affix.Stormcaller }, { type: EnemyType.Boss, affix: Affix.Plagued },
  ],
  /** Left near the hero before every round but the first. */
  globes: 4,
  potions: 2,
} as const;

/** The player bot (sim/bot.ts): quick and careful, but it sees a warning only after a human reaction time. */
export const BOT = {
  /** Steps between two decisions. */
  thinkEvery: 4,
  reaction: 0.22,
  /** Free space kept to the edge of a warning, metres. */
  margin: 0.4,
  /** Fights awake enemies this close; walks around corners to those it cannot see. */
  sight: 14,
  /** Share of a skill's range it closes in to before striking. */
  engage: 0.66,
  /** Elbow room to other bodies, metres, per class. */
  room: [0.5, 3.2],
  /** The ranged class steps back from enemies closer than this, for `kite` seconds, at most every `kiteEvery`. */
  kiteFrom: 2.4,
  kite: 0.4,
  kiteEvery: 1.4,
  /** Time one blow costs: a warning that leaves less than this plus the way out ends the attack. */
  swing: 0.5,
  /** Evades when a blow lands within this many seconds, or when `pinned` enemies stand closer than `pinnedIn` metres. */
  evadeLate: 0.14,
  pinned: 5,
  pinnedIn: 1.7,
  /** Shares of life at which it drinks, raises its guard and looks for health globes. */
  drinkAt: 0.45,
  /** Life above which it lets life pay for a core skill (The Tallow Mass). */
  burnsAbove: 0.6,
  guardAt: 0.6,
  globeAt: 0.7,
  /** Enemies worth a control skill or an ultimate, and how close together they must stand. An elite or the boss is always worth it. */
  tacticalCrowd: 3,
  ultimateCrowd: 6,
  crowdRadius: 4.5,
  /** Way points tried for every step: directions, and distances in metres. */
  directions: 16,
  strides: [0.9, 1.9, 3.3, 5.4],
  /** Costs of a step: per metre walked, per metre out of reach, per square metre of lost elbow room, near the rim of an arena, in the way of a blow or a missile, and in soft wax: a third of fire. */
  cost: { walk: 0.15, reach: 1.1, crowd: 0.9, rim: 0.6, blow: 60, soon: 10, late: 20, crossing: 40, missile: 6, warm: 20 },
  rim: 3.5,
  /** Drops farther away than this are left alone; a goal that is not reached within `patience` seconds is given up. */
  lootSight: 16,
  patience: 8,
  planEvery: 0.5,
  /** From this close it can strike a pot. */
  potReach: 1.2,
  /** Goes to a shrine with this many potions left. */
  shrineAt: 1,
  /**
   * Rings a standing bell with this share of life, when no living pack has its middle closer than `clear` metres: one within
   * `near` before the next pack, the others after all of them. `reach`: from here it rings. `into`: evades into enemies this
   * close when every landing tolls. Bell of the Dead: it keeps its core skill back until `enough` of them are gathered or fewer
   * than `last` seconds are left, but never for `spare` or less: those are worth next to nothing, and whoever falls to the cast
   * is gathered anew. Bell Across the Water: it evades when more than `dash` metres are missing. For either it walks up to
   * `pull` metres, and strikes with its core skill from the share `wave` of that one's reach.
   */
  bell: { life: 0.7, clear: 14, near: 22, reach: 1.9, into: 6, enough: 6, spare: 3, last: 3, pull: 4, dash: 1, wave: 0.9 },
  /**
   * Goes to a contract with this share of life: to the coffin when so many `nails` are gone, by tier, to the rope when no pack
   * lives within `alone` metres of it. For One Toll it runs through a pack to the bell above the share `run` of life: with
   * less it does not live to hear the end. Leaves a roped one below the share `spare` of his life while another has over
   * `strike`.
   */
  contract: { life: 0.7, run: 0.75, nails: [3, 3, 3, 1, 1, 1], alone: 40, spare: 0.4, strike: 0.5, inside: 0.5, beyond: 1.9, leads: 25 },
  /** Weight of toughness against attack when it compares items. */
  toughness: 0.7,
} as const;
