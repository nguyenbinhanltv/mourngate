import { describe, expect, it } from 'vitest';
import { FIXED_DT } from '@/game/core/constants';
import { Ev } from '@/game/core/events';
import { BuffId, ClassId, DamageType, EnemyState, EnemyType, HazardKind, HazardShape, ProjectileKind, Slot, Status, Tier, WaxBeat, WaxFlag, WaxState } from '@/game/core/ids';
import { SkillMod } from '@/game/systems/skill-tree';
import { grantBuff, setBlow, strikeCircle, strikeWedge } from '@/game/sim/combat';
import { paceOf } from '@/game/sim/enemies';
import { hazardSpec, spawnHazard } from '@/game/sim/hazards';
import { projectileSpec, spawnProjectile } from '@/game/sim/projectiles';
import { ENEMIES, HERO, STATUS, WAX } from '@/game/sim/tuning';
import { clearWax, inSoft, pour, tallowFalls } from '@/game/sim/wax';
import type { World } from '@/game/sim/world';
import { arena, dummy, hold, input, only, press, run, seconds, type ArenaOptions } from './sim-arena';

/** The floor of the arena keeps wax everywhere. */
const ROOM: ArenaOptions['wax'] = [[-20, -20, 20, 20]];
const waxed = (o: ArenaOptions = {}): World => arena({ wax: ROOM, ...o });
const still = (): ReturnType<typeof input> => input({ aimX: 0, aimZ: 5 });
const { Soft, Set, Off } = WaxState;
const pool = (w: World, x = 0, z = 0, r = 2, left = 5): number => pour(w, x, z, r, left);
/** The lump of a Taperling whose wick already hears. */
function lump(w: World, x = 0, z = 0, state: number = Soft): number {
  const k = pour(w, x, z, WAX.lump.r, state === Soft ? 100 : 200, 1, state);
  w.wax.age[k] = 1;
  return k;
}
const blow = (w: World, dtype: number, x = 0, z = 0, r = 1): number => strikeCircle(w, x, z, r, setBlow(Slot.Basic, 1, dtype, 0, 0));

describe('where the level has no wax', () => {
  it('nothing is poured, and nobody is slowed', () => {
    const w = arena();
    expect(w.wax.on).toBe(false);
    expect(pool(w)).toBe(-1);
    tallowFalls(w, 0, 0);
    dummy(w, 0, 2, { type: EnemyType.Taperling, hp: 1 });
    blow(w, DamageType.Physical, 0, 2);
    expect([w.wax.used, w.events.items.slice(0, w.events.count).filter((e) => e.type === Ev.Wax).length]).toEqual([0, 0]);
  });
});

describe('a pool', () => {
  it('is soft, sets when its time is over, and is gone at last', () => {
    const w = waxed();
    const k = pool(w, 3, 0, 2, 5);
    expect([w.wax.state[k], inSoft(w, 3, 1.9), inSoft(w, 3, 2.1)]).toEqual([Soft, true, false]);
    run(w, still(), seconds(5) - 1);
    expect(w.wax.state[k]).toBe(Soft);
    const log = run(w, still(), 2);
    expect([w.wax.state[k], inSoft(w, 3, 0)]).toEqual([Set, false]);
    expect(only(log, Ev.Wax)).toMatchObject([{ a: WaxBeat.Set, b: 0, x: 3, z: 0, v: 2, flags: 0 }]);
    run(w, still(), seconds(WAX.stays) - 2);
    expect(w.wax.state[k]).toBe(Set);
    run(w, still(), 2);
    expect([w.wax.state[k], w.wax.used]).toEqual([Off, 0]);
  });

  it('slows the hero to 65 %, on foot only, and set wax does not', () => {
    const far = (make: (w: World) => void, inp: Parameters<typeof input>[0], s = 0.5): number => {
      const w = waxed();
      make(w);
      run(w, input(inp), seconds(s));
      return w.hero.x;
    };
    const dry = far(() => {}, { moveX: 1 });
    expect(far((w) => pool(w, 0, 0, 12), { moveX: 1 }) / dry).toBeCloseTo(WAX.slow, 1);
    expect(far((w) => pour(w, 0, 0, 12, 9, 0, Set), { moveX: 1 })).toBeCloseTo(dry, 5);
    const leap = { moveX: 1, aimX: 5, aimZ: 0, pressed: 1 << Slot.Evade };
    expect(far((w) => pool(w, 0, 0, 12), leap, HERO.evadeTime * 0.8)).toBeCloseTo(far(() => {}, leap, HERO.evadeTime * 0.8), 1);
  });

  it('counts the stronger of two slows, and never both', () => {
    const pace = (soft: boolean, chilled: boolean): number => {
      const w = waxed();
      if (soft) pool(w, 0, 0, 12);
      if (chilled) grantBuff(w, BuffId.Chilled, 9);
      run(w, input({ moveX: 1 }), seconds(1));
      return Math.hypot(w.hero.vx, w.hero.vz) / (HERO.moveSpeed * w.stats.moveSpeed);
    };
    expect(pace(false, true)).toBeCloseTo(1 - HERO.chilledSlow, 2);
    expect(pace(true, false)).toBeCloseTo(WAX.slow, 2);
    expect(pace(true, true)).toBeCloseTo(Math.min(WAX.slow, 1 - HERO.chilledSlow), 2);
  });

  it('slows them alike, but no great enemy', () => {
    const w = waxed();
    pool(w, 0, 5, 3);
    const of = (x: number, z: number, type: number, tier: number, chilled = false): number => {
      const i = dummy(w, x, z, { type, tier });
      w.enemies.seed[i] = 0.5;
      w.enemies.chill[i] = chilled ? 5 : 0;
      return paceOf(w, i, ENEMIES[type]!) / ENEMIES[type]!.speed;
    };
    expect(of(0, 5, EnemyType.Husk, Tier.Normal)).toBeCloseTo(WAX.slow, 5);
    expect(of(1, 5, EnemyType.Husk, Tier.Normal, true)).toBeCloseTo(Math.min(WAX.slow, 1 - STATUS.chillSlow), 5);
    expect(of(9, 5, EnemyType.Husk, Tier.Normal)).toBeCloseTo(1, 5);
    expect(of(-1, 5, EnemyType.Boss, Tier.Boss)).toBeCloseTo(1, 5);
  });

  it('sets under frost and holds who stands in it, once; fire makes it soft again', () => {
    const w = waxed();
    const k = pool(w, 0, 5, 3);
    const [husk, hauler, elite, outside, climbing] = [dummy(w, 0, 4), dummy(w, 1, 5, { type: EnemyType.Hauler }), dummy(w, -1, 5, { tier: Tier.Elite }), dummy(w, 0, 9), dummy(w, 0, 6)];
    w.enemies.state[climbing] = EnemyState.Spawn;
    blow(w, DamageType.Frost, 0, 1.5, 0.6);
    expect([w.wax.state[k], w.wax.t[k]]).toEqual([Set, WAX.stays]);
    expect([husk, hauler, elite, outside, climbing].map((i) => +w.enemies.stun[i]!.toFixed(3))).toEqual([WAX.hold, WAX.holdBig, WAX.holdBig, 0, 0]);
    expect(w.enemies.status[husk]! & Status.Stun).toBeTruthy();
    blow(w, DamageType.Fire, 0, 1.5, 0.6);
    expect([w.wax.state[k], w.wax.t[k]]).toEqual([Soft, WAX.remelt]);
    w.enemies.stun.fill(0);
    blow(w, DamageType.Frost, 0, 1.5, 0.6);
    expect([w.wax.state[k], w.enemies.stun[husk]]).toEqual([Set, 0]);
  });

  it('does not hear any other blow, nor one that only comes near', () => {
    const w = waxed();
    const k = pool(w, 0, 5, 2);
    for (const dtype of Object.values(DamageType)) if (dtype !== DamageType.Frost) blow(w, dtype, 0, 5);
    blow(w, DamageType.Frost, 0, 1.9, 1);
    // A cleave to the other side.
    strikeWedge(w, 0, 2, Math.PI, 6, 0.6, setBlow(Slot.Core, 1, DamageType.Frost, 0, 0));
    expect([w.wax.state[k], w.wax.t[k]]).toEqual([Soft, 5]);
    strikeWedge(w, 0, 2, 0, 6, 0.6, setBlow(Slot.Core, 1, DamageType.Frost, 0, 0));
    expect(w.wax.state[k]).toBe(Set);
  });

  it('hears the fields of the hero, also one that does no damage, and none of theirs', () => {
    const w = waxed();
    const field = (team: number, dtype: number, patch: object): void => void spawnHazard(w, Object.assign(hazardSpec(HazardKind.HeroFrostField, HazardShape.Circle, team, 0, 5, 1), { dtype, dur: 0.5, tickEvery: 0.1 }, patch));
    const k = pool(w, 0, 5, 2);
    field(1, DamageType.Frost, { damage: 1 });
    field(0, DamageType.Frost, {});
    run(w, still(), 12);
    expect(w.wax.state[k]).toBe(Soft);
    field(0, DamageType.Frost, { status: Status.Chill, statusTime: 1, statusPower: 1 });
    run(w, still(), 12);
    expect(w.wax.state[k]).toBe(Set);
    run(w, still(), seconds(0.6));
    field(0, DamageType.Fire, { damage: 1 });
    run(w, still(), 12);
    expect(w.wax.state[k]).toBe(Soft);
  });

  it('is left alone by a missile of frost, which still finds a lump', () => {
    const w = waxed();
    const [k, l] = [pool(w, 0, 5, 2, 99), lump(w, 0, 9)];
    const s = projectileSpec(ProjectileKind.FrostShard, 0, 0, 1, 0, 1, 20, 0.25, 1);
    s.slot = Slot.Basic;
    s.dtype = DamageType.Frost;
    spawnProjectile(w, s);
    run(w, still(), seconds(0.6));
    expect([w.wax.state[k], w.wax.state[l]]).toEqual([Soft, Set]);
  });

  it('gives up the firm pool with the least time left when the floor is full, and a soft one only when none is firm', () => {
    const w = waxed();
    for (let k = 0; k < WAX.cap; k++) pour(w, k % 9, 5, 1, 50 + k, 0, k === 7 || k === 30 ? Set : Soft);
    w.wax.t[30] = 3;
    w.wax.t[7] = 4;
    w.wax.t[50] = 1;
    expect([pour(w, 1, 1, 1, 99), pour(w, 1, 1, 1, 99), pour(w, 1, 1, 1, 99), w.wax.used]).toEqual([30, 7, 50, WAX.cap]);
  });

  it('leaves nothing behind when the floor is cleared', () => {
    const w = waxed();
    pool(w);
    lump(w, 4, 4);
    clearWax(w);
    expect([w.wax.used, inSoft(w, 0, 0)]).toEqual([0, false]);
  });
});

describe('a lump', () => {
  const after = (state: number, dtype: number): [number, number, number] => {
    const w = waxed();
    const k = lump(w, 0, 3, state);
    w.events.clear();
    blow(w, dtype, 0, 3, 0.2);
    const e = only(run(w, still(), 1), Ev.Wax)[0];
    return [w.wax.state[k]!, e?.a ?? -1, e?.flags ?? -1];
  };
  const byHero = WaxFlag.ByHero;
  it('goes out under any blow but fire and frost', () => {
    for (const dtype of [DamageType.Physical, DamageType.Holy, DamageType.Shadow, DamageType.Bleed, DamageType.Poison]) expect(after(Soft, dtype)).toEqual([Off, WaxBeat.Out, byHero]);
    expect(after(Soft, DamageType.Fire)).toEqual([Soft, -1, -1]);
    expect(after(Soft, DamageType.Frost)).toEqual([Set, WaxBeat.Set, byHero]);
  });
  it('breaks once it is set, but fire lights it again', () => {
    for (const dtype of Object.values(DamageType)) {
      if (dtype !== DamageType.Fire) expect(after(Set, dtype)).toEqual([Off, WaxBeat.Off, byHero]);
    }
    expect(after(Set, DamageType.Fire)).toEqual([Soft, WaxBeat.Soft, byHero]);
  });
  it('thaws after 6 s and burns again', () => {
    const w = waxed();
    const k = pour(w, 0, 3, WAX.lump.r, WAX.lump.thaw, 1, Set);
    run(w, still(), seconds(WAX.lump.thaw) + 1);
    expect([w.wax.state[k], w.wax.lump[k], +w.wax.t[k]!.toFixed(1)]).toEqual([Soft, 1, WAX.lump.seconds]);
  });
  it('is found by its wick and not by its rim, and not in the first moments after a change', () => {
    const w = waxed();
    const k = lump(w, 0, 3);
    blow(w, DamageType.Physical, 0, 3 - WAX.lump.wick - 0.55, 0.5);
    expect(w.wax.state[k]).toBe(Soft);
    w.wax.age[k] = WAX.lump.deaf - 2 * FIXED_DT;
    blow(w, DamageType.Physical, 0, 3);
    expect(w.wax.state[k]).toBe(Soft);
    run(w, still(), 3);
    blow(w, DamageType.Frost, 0, 3);
    // One swing may strike twice.
    blow(w, DamageType.Frost, 0, 3);
    expect(w.wax.state[k]).toBe(Set);
  });
});

describe('what the hero carries', () => {
  /** What becomes of a soft pool, a firm one and a wick around him when he uses the skill. Each alone, or the cold of one would be the next one's. */
  function uses(classId: number, slot: number, o: ArenaOptions = {}, s = 1.2): [number, number, number] {
    const aim = { aimX: 0, aimZ: 1.5, stand: true };
    return [Soft, Set, -1].map((state) => {
      const w = waxed({ classId, ...o });
      w.debug.noCooldown = true;
      const k = state < 0 ? lump(w, 0, 1.4) : pour(w, 0, 1.4, 1.2, 99, 0, state);
      // On open floor the left button walks, unless he is told to stand.
      run(w, slot === Slot.Basic ? hold(aim) : press(slot, aim), seconds(s));
      return w.wax.state[k]!;
    }) as [number, number, number];
  }
  it('puts wicks out with the blade of a Penitent, and melts with his fire', () => {
    expect(uses(ClassId.Penitent, Slot.Basic)).toEqual([Soft, Set, Off]);
    expect(uses(ClassId.Penitent, Slot.Core)).toEqual([Soft, Soft, Soft]);
    expect(uses(ClassId.Penitent, Slot.Tactical)).toEqual([Soft, Set, Off]);
    expect(uses(ClassId.Penitent, Slot.Guard)).toEqual([Soft, Set, Off]);
  });
  it('sets with the change of his vow, and melts with hers', () => {
    expect(uses(ClassId.Penitent, Slot.Swap)).toEqual([Set, Set, Set]);
    expect(uses(ClassId.Rimebinder, Slot.Swap)).toEqual([Soft, Soft, Soft]);
  });
  it('sets with the cold of a Rimebinder, but a shard only the wick', () => {
    // One volley: the next would find the lump set and break it.
    expect(uses(ClassId.Rimebinder, Slot.Basic, {}, 0.5)).toEqual([Soft, Set, Set]);
    expect(uses(ClassId.Rimebinder, Slot.Guard)).toEqual([Set, Set, Set]);
    expect(uses(ClassId.Rimebinder, Slot.Tactical).slice(0, 2)).toEqual([Set, Set]);
  });
  it('melts where the fire of his evade has passed', () => {
    const w = waxed({ mods: { [Slot.Evade]: SkillMod.emberTrail } });
    const k = pour(w, 2.5, 0, 1, 99, 0, Set);
    run(w, press(Slot.Evade, { aimX: 5, aimZ: 0, moveX: 1 }), seconds(0.8));
    expect(w.wax.state[k]).toBe(Soft);
  });
});

describe('who pours it', () => {
  it('a Votary, where the level keeps wax and nowhere else', () => {
    const w = arena({ wax: [[2, 2, 8, 8]] });
    tallowFalls(w, 1, 5);
    expect(w.wax.used).toBe(0);
    tallowFalls(w, 5, 5);
    expect([w.wax.used, w.wax.r[0], w.wax.t[0]]).toEqual([1, Math.fround(WAX.votary.r), WAX.votary.seconds]);
  });
  it('a Votary whose tallow lands on the hero', () => {
    const w = waxed({ ai: true });
    const i = dummy(w, 0, 7, { type: EnemyType.Votary });
    const mortar = ENEMIES[EnemyType.Votary]!.attacks.findIndex((a) => a.id === 'mortar');
    w.debug.god = true;
    let poured = 0;
    for (let s = 0; s < seconds(20) && !poured; s++) {
      const log = run(w, still(), 1);
      const fell = only(log, Ev.EnemyImpact, i).find((e) => e.b === mortar);
      if (fell) poured = only(log, Ev.Wax).filter((e) => e.a === WaxBeat.Soft && e.x === fell.x && e.z === fell.z && e.flags === WaxFlag.Poured).length;
    }
    expect(poured).toBe(1);
  });
  it('asks no dice of the run', () => {
    const w = waxed();
    const before = w.rng.next.call(Object.assign(Object.create(Object.getPrototypeOf(w.rng) as object), w.rng));
    pool(w);
    lump(w, 4, 4);
    expect(w.rng.next()).toBe(before);
  });
});


describe('the way out of a blow, on foot and through wax', () => {
  const blowOf = (type: number, id: string): number => ENEMIES[type]!.attacks.findIndex((a) => a.id === id);
  /** Somebody who stands `d` metres before the hero strikes with blow `k`. True when the hero was struck who set off `wait` seconds after the warning. */
  function struck(type: number, k: number, d: number, r: number, wait: number, yaw: number): boolean {
    const w = waxed({ ai: true });
    pour(w, 0, 0, r, 999);
    const e = w.enemies;
    const i = dummy(w, 0, d, { type });
    const rests = e.attackCds.length / e.cap;
    let hit = false;
    for (let s = 0, warned = -1; s < seconds(12); s++) {
      // Only the blow in question: the others rest.
      for (let a = 0; a < rests; a++) if (a !== k) e.attackCds[i * rests + a] = 9;
      w.hero.hp = w.stats.maxHp;
      const log = run(w, input(warned >= 0 && s - warned >= seconds(wait) ? { moveX: Math.sin(yaw), moveZ: Math.cos(yaw) } : {}), 1);
      if (warned < 0 && only(log, Ev.EnemyAttack, i).some((a) => a.b === k)) warned = s;
      hit ||= only(log, Ev.HeroHit).length > 0;
      if (warned >= 0 && s - warned > seconds(ENEMIES[type]!.attacks[k]!.windup + 0.4)) return hit;
    }
    throw new Error('he never struck');
  }
  const open = (...a: [type: number, k: number, d: number, r: number, wait: number]): boolean => Array.from({ length: 16 }, (_, n) => (n * Math.PI) / 8).some((yaw) => !struck(...a, yaw));

  it.each([['scald', EnemyType.Taperling, 1.1], ['slump', EnemyType.Clot, 1.4], ['slam', EnemyType.Hauler, 2.2]] as const)('is there for a %s, from the middle of the largest pool and with a fifth of a second to see it', (id, type, d) => {
    expect(open(type, blowOf(type, id), d, WAX.slump.r, 0.2)).toBe(true);
  });

  it('is there for falling tallow however far the wax goes: it does not follow who stands in it', () => {
    const mortar = blowOf(EnemyType.Votary, 'mortar');
    expect(open(EnemyType.Votary, mortar, 7, 9, 0.3)).toBe(true);
    // On dry floor he may wait longer than it follows him.
    expect(open(EnemyType.Votary, mortar, 7, 0.01, 0.7)).toBe(true);
  });

  it('would not be there for the wide haul of a Hauler, so he does not choose it', () => {
    const sweeps = (r: number): number => {
      const w = waxed({ ai: true });
      if (r) pour(w, 0, 0, r, 999);
      const i = dummy(w, 0, 2, { type: EnemyType.Hauler });
      w.debug.god = true;
      return only(run(w, still(), seconds(30)), Ev.EnemyAttack, i).filter((a) => a.b === blowOf(EnemyType.Hauler, 'sweep')).length;
    };
    expect(sweeps(0)).toBeGreaterThan(2);
    expect(sweeps(4)).toBe(0);
  });
});
