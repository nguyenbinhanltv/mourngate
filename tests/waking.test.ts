import { describe, expect, it } from 'vitest';
import { FIXED_DT } from '@/game/core/constants';
import { Ev } from '@/game/core/events';
import type { RunKind } from '@/game/api';
import { ClassId, FallenState, Slot } from '@/game/core/ids';
import { createWorld } from '@/game/sim/create';
import { GroupState } from '@/game/sim/director';
import { changeClass, Denied, placeHero, resetHero, respawnHero } from '@/game/sim/hero';
import { damageHero } from '@/game/sim/combat';
import { isOpen, nearestOpen } from '@/game/sim/nav';
import { stepWorld } from '@/game/sim/step';
import { HERO, WAKE } from '@/game/sim/tuning';
import { giveAll } from '@/game/sim/waking';
import { createInput, type World } from '@/game/sim/world';
import { buildMourngate } from '@/game/systems/levels/mourngate';
import type { Profile } from '@/game/systems/items';
import { newcomer } from '@/game/systems/profile';
import { createStats } from '@/game/systems/stats';
import { FULL, WAKING } from '@/game/systems/strength';
import { arena, dummy } from './sim-arena';
import { Play } from './sim-play';

const CLASSES = [ClassId.Penitent, ClassId.Rimebinder];
/** What may be missing, in the order in which it comes back. */
const ORDER = [Slot.Core, Slot.Ultimate, Slot.Tactical, Slot.Guard, Slot.Swap];
const level = buildMourngate();

/** Steps the world and returns what it said of skills: [event, slot, reason]. */
function play(w: World, seconds: number, set: (w: World, input: ReturnType<typeof createInput>) => void = () => {}): [number, number, number][] {
  const said: [number, number, number][] = [];
  const input = createInput();
  for (let s = 0; s < seconds / FIXED_DT; s++) {
    input.pressed = 0;
    set(w, input);
    stepWorld(w, input, FIXED_DT);
    for (let i = 0; i < w.events.count; i++) {
      const e = w.events.items[i]!;
      if (e.type === Ev.SkillCast || e.type === Ev.SkillDenied || e.type === Ev.SkillBack) said.push([e.type, e.a, e.v]);
    }
    w.events.clear();
  }
  return said;
}
/** A hero who has just woken in the campaign stands in the middle of a pack, and no other one is there. */
function woken(at: string): World {
  const w = createWorld(level, createStats(), 1);
  w.hero.skills = WAKING;
  resetHero(w);
  w.debug.god = true;
  level.spawns.forEach(({ id }, i) => { if (id !== at) w.director.groupSize[i] = 0; });
  const g = level.spawns.find((s) => s.id === at)!;
  // The altar itself stands in the middle of its pack.
  const near = { x: g.x, z: g.z };
  nearestOpen(w.nav, g.x, g.z, HERO.radius, near);
  placeHero(w, near.x, near.z, 0);
  return w;
}

describe('a skill the hero lacks', () => {
  it('cannot be used, pressed or held, not even without cooldowns, and one press gets one answer', () => {
    for (const classId of CLASSES) for (const slot of ORDER) for (const free of [false, true]) {
      const w = arena({ classId });
      dummy(w, 1.5, 0);
      w.debug.noCooldown = free;
      w.hero.skills = FULL & ~(1 << slot);
      const pressed = play(w, 1, (_, input) => { input.aimX = 1.5; if (w.tick === 3) input.pressed = 1 << slot; });
      expect(pressed, `${classId} ${slot}`).toEqual([[Ev.SkillDenied, slot, Denied.Unlearned]]);
      expect(play(w, 1, (_, input) => { input.aimX = 1.5; input.held = 1 << slot; })).toEqual([]);
      w.hero.skills = FULL;
      expect(play(w, 1, (_, input) => { input.aimX = 1.5; if (w.tick === 130) input.pressed = 1 << slot; })).toContainEqual([Ev.SkillCast, slot, expect.any(Number)]);
    }
  });

  it('stays away through death, rising and a change of class', () => {
    const w = arena();
    w.hero.skills = WAKING | (1 << Slot.Core);
    changeClass(w, ClassId.Rimebinder, 1, 1);
    expect(w.hero.skills).toBe(WAKING | (1 << Slot.Core));
    damageHero(w, 1e6, -1, 0);
    play(w, 3);
    expect(w.hero.dead).toBe(1);
    expect(respawnHero(w)).toBe(true);
    resetHero(w);
    expect(w.hero.skills).toBe(WAKING | (1 << Slot.Core));
  });
});

describe('the flames of Mourngate', () => {
  it('name packs that exist, every missing skill once, and end at the altar that nobody gets past', () => {
    const ids = level.spawns.map((g) => g.id);
    expect(level.embers!.map((e) => e.slot)).toEqual(ORDER);
    for (const { groups } of level.embers!) {
      for (const id of groups) expect(ids).toContain(id);
      expect(groups.at(-1)).toBe('altar');
    }
    const altar = level.gates.find((g) => g.id === 'altar')!;
    expect(altar.needs).toEqual(['altar']);
    expect(ORDER.reduce((mask, slot) => mask | (1 << slot), WAKING)).toBe(FULL);
  });

  it('give the core skill first, whatever pack he meets first', () => {
    for (const id of level.embers![0]!.groups) {
      const w = woken(id);
      const said = play(w, WAKE.waits + WAKE.flight + 0.5);
      expect(said, id).toEqual([[Ev.SkillBack, Slot.Core, expect.closeTo(WAKE.flight)]]);
      expect(w.hero.skills, id).toBe(WAKING | (1 << Slot.Core));
    }
    // The causeway comes before all of them, and there he has what he woke with.
    const w = woken('causeway');
    expect(play(w, 10)).toEqual([]);
    expect(w.hero.skills).toBe(WAKING);
  });

  it('burns before his eyes for a moment before it flies, and keeps nobody waiting who stays far off', () => {
    const well = level.spawns.find((g) => g.id === 'well')!;
    /** Seconds from the waking of the pack until the skill sets out, for a hero who stands so far from it. */
    const delay = (far: number): number => {
      const w = woken('well');
      for (let s = 0; s < 60 && w.waking.due === 0; s++) play(w, FIXED_DT);
      expect(w.waking.due).toBe(1 << Slot.Core);
      const from = w.time;
      for (let s = 0; s < 300 && w.waking.slot < 0; s++) play(w, FIXED_DT, () => placeHero(w, well.x - far, well.z, 0));
      return w.time - from;
    };
    expect(delay(WAKE.near - 1)).toBeCloseTo(WAKE.seen, 1);
    expect(delay(WAKE.near + 1)).toBeCloseTo(WAKE.waits, 1);
  });

  it('bring a skill that he can use at once, and never two together', () => {
    const w = woken('altar');
    let last = -Infinity;
    for (const slot of ORDER) {
      w.hero.resource = 0;
      const was = w.hero.skills;
      for (let s = 0; s < 500 && w.hero.skills === was; s++) play(w, FIXED_DT);
      expect(w.hero.skills).toBe(was | (1 << slot));
      expect(w.time - last, `${slot}`).toBeGreaterThanOrEqual(WAKE.gap);
      last = w.time;
      const pressed = play(w, FIXED_DT * 2, (_, input) => { input.pressed = 1 << slot; });
      expect(pressed.some(([type]) => type === Ev.SkillDenied), `${slot} denied`).toBe(false);
      play(w, 2);
    }
    expect(w.hero.skills).toBe(FULL);
    expect(play(w, 8)).toEqual([]);
  });

  it('wait for a hero who fell on the way', () => {
    const w = woken('well');
    for (let s = 0; s < 60 && w.waking.slot < 0; s++) play(w, FIXED_DT);
    w.debug.god = false;
    damageHero(w, 1e6, -1, 0);
    play(w, 3);
    expect([w.hero.dead, w.hero.skills, w.waking.slot]).toEqual([1, WAKING, Slot.Core]);
    respawnHero(w);
    play(w, WAKE.flight);
    expect(w.hero.skills).toBe(WAKING | (1 << Slot.Core));
  });

  it('give everything at once when he asks for it, and nothing flies after that', () => {
    const w = woken('well');
    for (let s = 0; s < 60 && w.waking.slot < 0; s++) play(w, FIXED_DT);
    giveAll(w);
    expect(w.hero.skills).toBe(FULL);
    expect([w.waking.due, w.waking.slot]).toEqual([0, -1]);
    expect(play(w, 8)).toEqual([]);
  });
});

describe('the softer beginning', () => {
  const start = (profile: Partial<Profile> = {}, kind: RunKind = 'campaign', classId: number = ClassId.Penitent): Play =>
    new Play({ kind, classId, profile: { ...newcomer(), ...profile } });
  const causeway = level.spawns.findIndex((g) => g.id === 'causeway');
  const bodies = (p: Play): number => p.w.director.groupSize[causeway]!;

  it('has fewer dead on the causeway, and everybody strikes softer until he has everything', () => {
    const p = start();
    expect([bodies(p), p.w.director.enemyDamage]).toEqual([6, WAKE.blows]);
    p.until((w) => w.director.groupState[causeway] === GroupState.Awake, 30);
    expect(p.w.director.groupAlive[causeway]).toBe(6);
    expect(p.until((w) => w.hero.skills === FULL, 300, (w) => { if (w.hero.skills !== FULL) expect(w.director.enemyDamage).toBe(WAKE.blows); })).toBe(true);
    expect(p.w.director.enemyDamage).toBe(1);
    const half = start({ strength: FULL & ~(1 << Slot.Swap) });
    expect([bodies(half), half.w.director.enemyDamage]).toEqual([6, WAKE.blows]);
    const taken = start();
    giveAll(taken.w);
    expect(taken.w.director.enemyDamage).toBe(1);
  });

  it('is not there for a whole hero, nor on another road', () => {
    const whole = start({ strength: FULL });
    expect([bodies(whole), whole.w.director.enemyDamage, whole.w.fallen.state]).toEqual([8, 1, FallenState.None]);
    // Another road never finds him without his skills (Game.startRun), and the rules would not take them from him either.
    const other = start({}, 'dungeon');
    expect([other.w.hero.skills, other.w.director.enemyDamage, other.w.fallen.state]).toEqual([FULL, 1, FallenState.None]);
  });

  it('lays his own body before the great door, once, where he can walk to it', () => {
    for (const classId of CLASSES) {
      const { w } = start({}, 'campaign', classId);
      const { x, z } = level.waking!;
      expect(w.fallen).toMatchObject({ state: FallenState.Lies, x, z, classId, wave: 0, ash: 0 });
      expect(isOpen(w.nav, x, z, HERO.radius)).toBe(true);
      w.debug.god = true;
      placeHero(w, x, z, 0);
      const said: number[] = [];
      for (let i = 0; i < 5; i++) { stepWorld(w, createInput(), FIXED_DT); for (let k = 0; k < w.events.count; k++) if (w.events.items[k]!.type === Ev.Fallen) said.push(w.events.items[k]!.a); w.events.clear(); }
      expect(said).toEqual([classId]);
      expect(w.hero.barrier).toBeGreaterThan(0);
    }
    for (const lived of [{ xp: 4 }, { level: 2 }, { strength: WAKING | (1 << Slot.Core), xp: 30 }]) expect(start(lived).w.fallen.state, JSON.stringify(lived)).toBe(FallenState.None);
  });
});

describe('the bot, woken with three skills', () => {
  /** One campaign until `done`: when each skill came, and every refusal. */
  const run = (classId: number, seed: number, done: (p: Play) => boolean): { p: Play; came: [slot: number, at: number][]; refused: number; altar: number } => {
    const p = new Play({ classId, seed, profile: newcomer() });
    const altar = level.spawns.findIndex((g) => g.id === 'altar');
    const out = { p, came: [] as [number, number][], refused: 0, altar: Infinity };
    let mask = p.w.hero.skills;
    expect(mask).toBe(WAKING);
    p.until(() => done(p), 900, (w) => {
      for (let i = 0; i < w.events.count; i++) if (w.events.items[i]!.type === Ev.SkillDenied && w.events.items[i]!.v === Denied.Unlearned) out.refused++;
      if (w.hero.skills !== mask) out.came.push([31 - Math.clz32(w.hero.skills & ~mask), w.time]);
      mask = w.hero.skills;
      if (w.director.groupState[altar]! >= GroupState.Awake) out.altar = Math.min(out.altar, w.time);
    });
    return out;
  };

  it('gets every skill once, the core first, not two at a time, and all of them soon after the altar wakes', () => {
    for (const classId of CLASSES) for (let seed = 1; seed <= 6; seed++) {
      const { p, came, refused, altar } = run(classId, seed, ({ w }) => w.hero.skills === FULL || w.boss >= 0);
      const what = `class ${classId}, seed ${seed}: ${JSON.stringify(came)}`;
      expect(came.map(([slot]) => slot).sort(), what).toEqual([...ORDER].sort());
      expect(came[0]![0], what).toBe(Slot.Core);
      for (let i = 1; i < came.length; i++) expect(came[i]![1] - came[i - 1]![1], what).toBeGreaterThanOrEqual(WAKE.gap);
      expect(came.at(-1)![1], what).toBeLessThan(altar + 25);
      expect(refused, what).toBe(0);
      expect(p.profile.strength, what).toBe(FULL);
    }
  });

  it('wins the campaign', () => {
    for (const classId of CLASSES) expect(run(classId, 2, (p) => p.gone).p.gone, `${classId}`).toBe(true);
  });
});
