import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { RunKind } from '@/game/api';
import { FIXED_DT } from '@/game/core/constants';
import { Ev } from '@/game/core/events';
import { BellState, ClassId, ContractKind, ContractState, EnemyState, HazardShape, Life, Rarity, Slot } from '@/game/core/ids';
import { Rng } from '@/game/core/rng';
import { createBot, type BotKit } from '@/game/sim/bot';
import { ChestState, Encounter } from '@/game/sim/director';
import { hazardSpec, pointInHazard, spawnHazard } from '@/game/sim/hazards';
import { dropItem } from '@/game/sim/loot';
import { isOpen } from '@/game/sim/nav';
import { stepWorld } from '@/game/sim/step';
import { BOT, CONTRACT } from '@/game/sim/tuning';
import { createInput, type HeroInput, type World } from '@/game/sim/world';
import { generateItem } from '@/game/systems/item-gen';
import { EquipSlot } from '@/game/systems/items';
import { addItem, createProfile, equipItem } from '@/game/systems/profile';
import { spentPoints } from '@/game/systems/skill-tree';
import { arena, dummy } from './sim-arena';
import { Play, type PlayOptions } from './sim-play';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const bit = (slot: number): number => 1 << slot;
const count = (list: Uint8Array): number => list.reduce((n, v) => n + (v ? 1 : 0), 0);
const POOLS = ['enemies', 'projectiles', 'hazards', 'loot'] as const;
/** The pools are swept for bad numbers this often, in steps: one that got in stays in until its slot is used again. */
const SWEEP = 6;

/** Everything that must hold in every step of every run; collects the first few violations instead of stopping. */
class Inspector {
  readonly faults: string[] = [];
  readonly peak = { enemies: 0, projectiles: 0, hazards: 0, loot: 0, events: 0 };
  potions = 0;
  deaths = 0;
  bossSeconds = 0;
  private walled = 0;

  readonly watch = (w: World): void => {
    const h = w.hero;
    const e = w.enemies;
    for (const v of [h.x, h.z, h.yaw, h.hp, h.barrier, h.resource, h.vx, h.vz, w.run.gold, w.run.xp]) if (!Number.isFinite(v)) this.fault(w, `hero number ${v}`);
    // A Waller may raise his wall over the hero. The next step pushes him out of it.
    this.walled = isOpen(w.nav, h.x, h.z, h.radius - 0.03) ? 0 : this.walled + 1;
    if (this.walled > (w.director.walls.some((at) => at >= 0) ? 1 : 0)) this.fault(w, `hero in a wall at ${h.x}, ${h.z}`);
    if (h.resource < 0 || h.hp > w.stats.maxHp + 0.01) this.fault(w, `resource ${h.resource}, life ${h.hp}`);
    if (w.events.dropped > 0) this.fault(w, 'dropped an event');
    for (const pool of POOLS) this.peak[pool] = Math.max(this.peak[pool], w[pool].used);
    this.peak.events = Math.max(this.peak.events, w.events.count);
    if (w.director.encounter === Encounter.Fight && w.boss >= 0 && e.state[w.boss] !== EnemyState.Cutscene) this.bossSeconds += FIXED_DT;
    for (let k = 0; k < w.events.count; k++) {
      const { type } = w.events.items[k]!;
      if (type === Ev.Potion) this.potions++;
      else if (type === Ev.HeroDeath) this.deaths++;
    }
    if (w.tick % SWEEP === 0) this.sweep(w);
  };

  private sweep(w: World): void {
    const { enemies: e, projectiles: p, hazards: z, loot: l } = w;
    let alive = 0;
    for (let i = 0; i < e.cap; i++) {
      if (e.life[i] === Life.Free) continue;
      if (!Number.isFinite(e.x[i]! + e.z[i]! + e.yaw[i]! + e.hp[i]! + e.vx[i]! + e.vz[i]! + e.kx[i]! + e.y[i]! + e.animT[i]!)) this.fault(w, `enemy ${i} of type ${e.type[i]} has a bad number`);
      if (e.life[i] !== Life.Alive) continue;
      alive++;
      if (!isOpen(w.nav, e.x[i]!, e.z[i]!, 0.2)) this.fault(w, `enemy ${i} of type ${e.type[i]} in a wall at ${e.x[i]}, ${e.z[i]}, state ${e.state[i]}`);
    }
    for (let i = 0; i < p.cap; i++) if (p.active[i] && !Number.isFinite(p.x[i]! + p.z[i]! + p.vx[i]! + p.vz[i]! + p.damage[i]!)) this.fault(w, `projectile ${i} has a bad number`);
    for (let i = 0; i < z.cap; i++) if (z.active[i] && !Number.isFinite(z.x[i]! + z.z[i]! + z.r[i]! + z.yaw[i]! + z.damage[i]!)) this.fault(w, `hazard ${i} has a bad number`);
    // Looked at once, after the landing: coins on their way to the hero fly over props, and a Waller may raise his wall over a drop, in the air or on the ground.
    const fresh = (i: number): boolean => l.t[i]! >= l.arc[i]! && l.t[i]! < l.arc[i]! + SWEEP * FIXED_DT;
    const walls = w.director.walls.some((at) => at >= 0);
    for (let i = 0; i < l.cap && !walls; i++) if (l.active[i] && fresh(i) && !l.magnet[i] && !isOpen(w.nav, l.x[i]!, l.z[i]!, 0.05)) this.fault(w, `drop ${i} of kind ${l.kind[i]} in a wall at ${l.x[i]}, ${l.z[i]}`);
    if (alive !== e.alive || e.used !== count(e.life)) this.fault(w, 'enemy counters are wrong');
    if (p.used !== count(p.active) || z.used !== count(z.active) || l.used !== count(l.active)) this.fault(w, 'pool counters are wrong');
  }

  private fault(w: World, text: string): void {
    if (this.faults.length < 5) this.faults.push(`${w.time.toFixed(2)} s: ${text}`);
  }
}

/** FNV-1a over every number of the state. Static data and what is drawn from it are left out. */
function hashOf(w: World): string {
  const bytes = new DataView(new ArrayBuffer(8));
  const seen = new Set<object>([w.level]);
  let hash = 0x811c9dc5;
  const eat = (v: number): void => {
    bytes.setFloat64(0, v);
    for (let k = 0; k < 8; k++) hash = Math.imul(hash ^ bytes.getUint8(k), 0x01000193);
  };
  const walk = (v: unknown): void => {
    if (typeof v === 'number') eat(v);
    else if (typeof v === 'boolean') eat(v ? 1 : 0);
    else if (typeof v === 'string') for (let k = 0; k < v.length; k++) eat(v.charCodeAt(k));
    else if (ArrayBuffer.isView(v)) for (const n of v as Float32Array) eat(n);
    else if (v && typeof v === 'object' && !seen.has(v)) {
      seen.add(v);
      for (const part of v instanceof Map ? [...v].flat() : Object.values(v)) walk(part);
    }
  };
  walk(w);
  return (hash >>> 0).toString(16);
}

function inspect(kind: RunKind, classId: number, seed: number, done: (w: World) => boolean, limit: number, more: PlayOptions = {}) {
  const run = new Play({ kind, classId, seed, ...more });
  const seen = new Inspector();
  return { run, seen, w: run.w, won: run.until(done, limit, seen.watch) };
}
type Inspected = ReturnType<typeof inspect>;

/** No faults, and no pool was ever full: a full one silently refuses the next request. */
function expectClean({ seen, w }: Inspected): void {
  expect(seen.faults).toEqual([]);
  for (const pool of POOLS) expect(seen.peak[pool], pool).toBeLessThan(w[pool].cap);
  expect(seen.peak.events).toBeLessThan(w.events.items.length / 2);
}

describe.each([['Penitent', ClassId.Penitent], ['Rimebinder', ClassId.Rimebinder]])('the campaign, played by a %s', (_name, classId) => {
  let r: Inspected;
  beforeAll(() => {
    r = inspect('campaign', classId, 1, (w) => w.director.victory > 0, 600);
  });

  it('goes from the spawn to a dead boss in four to ten minutes', () => {
    expect(r.won).toBe(true);
    expect(r.w.time).toBeGreaterThan(240);
    expect(r.w.boss).toBe(-1);
    expect(r.w.run.kills).toBeGreaterThan(150);
    // One fight of many. Over 24 seeds the Penitent needs 98 s (standard deviation 10, from 74 to 114) and the Rimebinder
    // 104 s (16, from 77 to 145); before round 19 it was 94 and 107 s, and the fastest took 63 s.
    expect(r.seen.bossSeconds).toBeGreaterThan(60);
    expect(r.seen.bossSeconds).toBeLessThan(150);
  });

  it('keeps every number, body and counter in order all the way', () => expectClean(r));

  it('is dangerous, but not deadly to somebody who dodges', () => {
    expect(r.seen.deaths).toBeLessThanOrEqual(1);
    expect(r.w.hero.hp).toBeGreaterThan(0);
  });

  it('leaves a hero who has grown', () => {
    const p = r.run.profile;
    expect(p.level).toBeGreaterThanOrEqual(5);
    expect(spentPoints(p.skills[classId]!, classId)).toBeGreaterThanOrEqual(5);
    expect(p.equipped[classId]!.filter(Boolean).length).toBeGreaterThanOrEqual(4);
    expect(p.gold).toBeGreaterThan(0);
    expect(p.tierUnlocked).toBe(1);
  });
});

describe('other runs', () => {
  it('clears a generated dungeon, and the same seed and input give the same world to the last bit', () => {
    const play = (seed: number): Inspected => inspect('dungeon', ClassId.Penitent, seed, (w) => w.director.victory > 0, 400);
    const first = play(3);
    expect(first.won).toBe(true);
    // A bell has rung on the way, so its pack and its rule are part of what is compared.
    expect(first.w.bells.state).toContain(BellState.Spent);
    expectClean(first);
    expect(hashOf(play(3).w)).toBe(hashOf(first.w));
  });

  it.each([['One Toll', ContractKind.Toll, 3], ['The Nailed Lid', ContractKind.Lid, 1], ['Three on One Rope', ContractKind.Rope, 4], ['An Open Grave', ContractKind.Grave, 2]])('keeps %s, all numbers in order, the same way twice', (_name, contract, seed) => {
    // Until the last chest is empty: the pay of the ringers comes out of it.
    const play = (): Inspected => inspect('dungeon', ClassId.Penitent, seed, (w) => w.director.chest.state === ChestState.Open && w.director.chest.left === 0, 500, { contract });
    const first = play();
    const { w } = first;
    expect([first.won, w.level.contract?.kind, w.contract.state, w.contract.owedSigils, w.contract.owedAsh]).toEqual([true, contract, ContractState.Kept, 0, 0]);
    expectClean(first);
    expect(hashOf(play().w)).toBe(hashOf(w));
  });

  it('never needs the contract: a hero who passes by the coffin gets to the great enemy and home', () => {
    const { won, w } = inspect('dungeon', ClassId.Penitent, 1, (world) => world.director.victory > 0, 500, { contract: ContractKind.Lid, takes: false });
    expect([won, w.contract.state, w.contract.count, w.contract.owedSigils, w.contract.owedAsh]).toEqual([true, ContractState.Lost, CONTRACT.lid.nails, 0, 0]);
  });

  it('gives another world for another seed', () => {
    const early = (seed: number): string => hashOf(inspect('campaign', ClassId.Rimebinder, seed, () => false, 20).w);
    const one = early(1);
    expect(early(1)).toBe(one);
    expect(early(2)).not.toBe(one);
  });

  // The pace of the reference: 60 to 100 kills a minute with six to nine enemies around the hero.
  it('has a horde that keeps coming without burying the hero', () => {
    let kills = 0;
    let steps = 0;
    let alive = 0;
    let peak = 0;
    for (const classId of [ClassId.Penitent, ClassId.Rimebinder]) {
      const run = new Play({ kind: 'waves', classId, seed: 1 });
      const seen = new Inspector();
      const { w } = run;
      run.until(() => w.time >= 60, 61, seen.watch);
      const before = w.run.kills;
      run.until(() => w.time >= 180 || w.director.over > 0, 121, (world) => {
        seen.watch(world);
        steps++;
        alive += w.enemies.alive;
        peak = Math.max(peak, w.enemies.alive);
      });
      expect(w.director.over).toBe(0);
      expect(w.director.wave).toBeGreaterThanOrEqual(5);
      kills += w.run.kills - before;
      expectClean({ run, seen, w, won: true });
    }
    expect(kills / 4).toBeGreaterThan(55);
    expect(kills / 4).toBeLessThan(110);
    expect(alive / steps).toBeGreaterThan(5);
    expect(alive / steps).toBeLessThan(10);
    expect(peak).toBeLessThan(18);
  });
});

describe('the bot', () => {
  const play = (w: World, steps: number, kit: BotKit | null = null, each?: (inp: HeroInput) => void): void => {
    const bot = createBot(kit);
    const inp = createInput();
    for (let k = 0; k < steps; k++) {
      bot(w, inp);
      each?.(inp);
      stepWorld(w, inp, FIXED_DT);
      w.events.clear();
    }
  };

  it('walks out of a warning in time, and evades when it notices too late', () => {
    const w = arena({ ai: true });
    dummy(w, 0, 2);
    w.enemies.stun[0] = 99;
    const s = hazardSpec(0, HazardShape.Circle, 1, 0, 0, 2.2);
    s.windup = 1;
    s.damage = 10;
    const i = spawnHazard(w, s);
    play(w, 55);
    expect(pointInHazard(w, i, w.hero.x, w.hero.z, 0)).toBe(false);

    const late = arena({ ai: true });
    const t = hazardSpec(0, HazardShape.Circle, 1, 0, 0, 3.4);
    t.windup = BOT.reaction + 0.1;
    t.damage = 10;
    spawnHazard(late, t);
    let evades = 0;
    play(late, 40, null, (inp) => { if (inp.pressed & bit(Slot.Evade)) evades++; });
    expect(evades).toBe(1);
    expect(late.hero.hp).toBe(late.stats.maxHp);
  });

  it('drinks once when it is badly hurt and not at all when it is healthy', () => {
    const w = arena({ stats: { potionMax: 3 } });
    dummy(w, 0, 6);
    play(w, 60);
    expect(w.hero.charges[Slot.Potion]).toBe(3);
    w.hero.hp = w.stats.maxHp * 0.3;
    play(w, 60);
    expect(w.hero.charges[Slot.Potion]).toBe(2);
  });

  it('breaks its way out of a room that is closed off by pots, even if the doorway faces away from its goal', () => {
    const w = arena({
      walls: [[3, -6, 4, 6], [3, -6, 14, -5], [3, 5, 14, 6], [13, -6, 14, -1.4], [13, 1.4, 14, 6]],
      breakables: [-0.9, 0, 0.9].map((z) => ({ kind: 0, x: 13.5, z, rotY: 0 })),
    });
    // Where the bot goes when nothing else is left to do.
    w.level.boss = { x: -10, z: 0, arenaRadius: 4 };
    w.hero.x = w.hero.px = 6;
    expect(w.breakables.alive[1]).toBe(1);
    expect(isOpen(w.nav, 13.5, 0.45, w.hero.radius)).toBe(false);
    play(w, 60 * 20);
    expect(w.hero.x).toBeLessThan(3);
  });

  it('fetches a drop although the way there leads out of its sight', () => {
    const w = arena({ walls: [[3, -18, 4, 18]], stations: [{ kind: 'chest', x: -15, z: 0 }] });
    expect(dropItem(w, 9, 0, generateItem(new Rng(1), 5, Rarity.Rare, EquipSlot.Helm, 0, 0))).toBeGreaterThanOrEqual(0);
    play(w, 60 * 14);
    expect(w.loot.used).toBe(0);
  });

  it('puts on what is better, leaves what is worse, and does not ask again', () => {
    const p = createProfile();
    const asked: number[] = [];
    const kit: BotKit = { profile: p, equip: (i) => (asked.push(i), equipItem(p, i)), allocateSkill: () => false, salvageAll: () => 0 };
    p.level = 20;
    addItem(p, generateItem(new Rng(1), 20, Rarity.Legendary, EquipSlot.Armor, 0, p.classId));
    const w = arena();
    play(w, 130, kit);
    expect(asked).toEqual([0]);
    addItem(p, generateItem(new Rng(1), 1, Rarity.Common, EquipSlot.Armor, 0, p.classId));
    play(w, 130, kit);
    expect(asked).toEqual([0]);
  });

  it('presses keys for one step only and never leaves a target from an earlier world behind', () => {
    const bot = createBot();
    const inp = createInput();
    const a = arena({ ai: true });
    dummy(a, 0, 3);
    let run = 0;
    for (let k = 0; k < 240; k++) {
      bot(a, inp);
      run = inp.pressed ? run + 1 : 0;
      expect(run).toBeLessThanOrEqual(1);
      stepWorld(a, inp, FIXED_DT);
      a.events.clear();
    }
    expect(inp.hoverEnemy).toBe(0);
    bot(arena(), inp);
    expect(inp.hoverEnemy).toBe(-1);
    expect(inp.held).toBe(0);
  });
});
