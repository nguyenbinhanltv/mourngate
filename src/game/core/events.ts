import { CAP } from './constants';

/**
 * One-way channel sim -> views (VFX, audio, camera, UI). The sim pushes during fixed steps, the views read all
 * events of the frame, then the loop clears the queue. Records are preallocated: copy fields, never keep a reference.
 */
export const Ev = {
  None: 0,
  /** Hero skill starts (anticipation). a = SkillSlot, b = combo step or variant, x/z = hero, dx/dz = aim dir, v = windup s. */
  SkillCast: 1,
  /** Skill connects or erupts. a = SkillSlot, b = combo step / pulse index, x/z = centre, dx/dz = dir, v = radius m, w = hits. */
  SkillImpact: 2,
  /** Enemy took damage. a = enemy index, b = DamageType, x/z = enemy, dx/dz = push dir, v = amount, flags = HitFlag bits. */
  EnemyHit: 3,
  /** a = enemy index, b = EnemyType, x/z, dx/dz = push dir, v = overkill 0..1, flags = HitFlag, w = tier. */
  EnemyDeath: 4,
  EnemySpawn: 5,
  /** Enemy begins a telegraphed attack. a = enemy index, b = attack id, v = windup s. */
  EnemyAttack: 6,
  /** Enemy attack lands (also when it misses). a = enemy index, b = attack id, x/z = centre, v = radius. */
  EnemyImpact: 7,
  /** v = amount, a = attacker index or -1, flags = HitFlag. */
  HeroHit: 8,
  HeroDeath: 9,
  HeroRespawn: 10,
  /** Evade start. dx/dz = dir, v = duration s. */
  Evade: 11,
  Potion: 12,
  /** x/z = where, v = shake level 1..4 (COMBAT.trauma, see render/camera). */
  Shake: 13,
  /** v = hitstop ms that the sim just started. */
  Hitstop: 14,
  ProjectileSpawn: 15,
  /** a = ProjectileKind, x/z, dx/dz. */
  ProjectileHit: 16,
  /** a = hazard index, b = HazardKind. */
  HazardSpawn: 17,
  /**
   * Hazard wind-up finished: it goes off now. v = radius, w = DamageType, flags = Source of an area of the hero, else 0.
   * The toll of a standing bell has flags = Source.Bell + its BellRule. One of the Dead carries in w how many of them were let
   * go instead, 1 to BELL.dead.most, and one across the water what it is worth, in hundredths of the most.
   */
  HazardFire: 18,
  /** a = loot index, b = rarity, x/z = landing point, w = LootKind. */
  LootDrop: 19,
  /** a = loot index, b = rarity, w = LootKind, v = amount. */
  LootPickup: 20,
  /** a = breakable index, b = BreakableKind. */
  Break: 21,
  LevelUp: 22,
  /** a = SkillSlot, v = reason (1 no resource, 2 cooldown). */
  SkillDenied: 23,
  /** a = zone index. */
  ZoneEnter: 24,
  /** a = enemy index, b = phase. */
  BossPhase: 25,
  /** a = enemy index. Stagger bar filled. */
  BossStagger: 26,
  /** a = gate index, b = 1 open / 0 closed. */
  Gate: 27,
  Footstep: 28,
  /** Elemental reaction. a = enemy index, b = ReactionId, x/z, v = radius. */
  Reaction: 29,
  /** a = Toast id (ui/toasts.ts), b = round of a wave or a Trial, EnemyType of a slain boss, v, w free. */
  Toast: 30,
  /** a = objective id, v = progress, w = goal. */
  Objective: 31,
  /** Hero gained / lost a buff. a = BuffId, b = 1 / 0, v = duration. */
  Buff: 32,
  /** Wystan's own cord holds him. a = enemy index, x/z = where, v = seconds. */
  BossBound: 33,
  /** The hero struck a bell. a = bell, b = BellRule, x/z = bell, v = seconds until its rule holds. */
  BellRung: 34,
  /** One of its dead is on the way. a = bell, b = EnemyType, x/z = where, v = seconds until it climbs, w = tier. */
  BellRise: 35,
  /** The rule is about to end. a = bell, b = BellRule, x/z = hero, v = 3, 2, 1 seconds left. */
  BellFade: 36,
  /** The rule ended. a = bell, b = BellRule, x/z = hero, v = BellEnd. */
  BellOver: 37,
  /** The whole pack fell in time; the rule holds on. a = bell, b = BellRule, x/z = where the last one fell. */
  BellPaid: 38,
  /** The contract came to a new state. a = ContractKind, b = ContractState, x/z = where, v = Purse when Kept, ContractEnd when Lost, else 0. */
  Contract: 39,
  /**
   * Something in it moved. a = ContractBeat, b = ContractSim.count after it, x/z = where, v = Nail: packs to the next one,
   * Fall: seconds of the clock, Rise: bodies, Silent: dead so far.
   */
  ContractBeat: 40,
  /** The hero reached his own body. a = ClassId it fell with, b = wave of an earlier run or 0 for one that fell in this run, x/z = where, v = ash it held. */
  Fallen: 41,
  /** A blow went through his evade, or he answers it. a = SkillSlot of the answer or -1, b = 0 it may be given now / 1 it is given, x/z = hero, dx/dz = where he goes or strikes, v = seconds to give it. */
  Answer: 42,
  /** Three candles rise in a vigil. x/z = the middle between them. */
  CandlesLit: 43,
  /** He keeps one, or it goes out because nobody chose it. a = Light, b = its place, x/z = where. */
  CandleKept: 44,
  CandleOut: 45,
  /** A pack is laid to rest and its grave light goes with him, or one of them goes out. a = how many he leads now, x/z = where. */
  WispRises: 46,
  WispOut: 47,
  /** He sets them on the water. a = how many, x/z = the basin. */
  WispsSet: 48,
  /** One goes into the last chest. a = how many are left, x/z = the chest. */
  WispHome: 49,
  /** The bell of the night before the first door (sim/night.ts). a = 0 far away and long before, then stroke 1 to 3, x/z = where its ring starts, v = metres the eye follows it. */
  Toll: 60,
  /** A skill is on its way back to a hero who woke without it. a = SkillSlot, x/z = middle of the pack that brings it, v = seconds of its flight. */
  SkillBack: 61,
  /**
   * Wax on the floor changed (sim/wax.ts). a = WaxBeat, b = 1 for the lump of a Taperling, x/z = its middle, v = radius, w = lumps
   * that flow together when a = Merge, flags = WaxFlag bits.
   */
  Wax: 62,
} as const;
export type EvType = (typeof Ev)[keyof typeof Ev];

export const HitFlag = { Crit: 1, Vulnerable: 2, Overpower: 4, Dot: 8, Kill: 16, Blocked: 32, Stagger: 64, Heavy: 128 } as const;

export interface GameEvent {
  type: EvType;
  a: number;
  b: number;
  x: number;
  z: number;
  dx: number;
  dz: number;
  v: number;
  w: number;
  flags: number;
}

export class EventQueue {
  readonly items: GameEvent[] = [];
  count = 0;
  dropped = 0;

  constructor(capacity: number = CAP.events) {
    for (let i = 0; i < capacity; i++) this.items.push({ type: 0, a: 0, b: 0, x: 0, z: 0, dx: 0, dz: 0, v: 0, w: 0, flags: 0 });
  }

  push(type: EvType, a = 0, b = 0, x = 0, z = 0, dx = 0, dz = 0, v = 0, w = 0, flags = 0): void {
    if (this.count >= this.items.length) {
      this.dropped++;
      return;
    }
    const e = this.items[this.count++]!;
    e.type = type;
    e.a = a;
    e.b = b;
    e.x = x;
    e.z = z;
    e.dx = dx;
    e.dz = dz;
    e.v = v;
    e.w = w;
    e.flags = flags;
  }

  clear(): void {
    this.count = 0;
  }
}
