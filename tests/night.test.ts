import { describe, expect, it } from 'vitest';
import { FIXED_DT } from '@/game/core/constants';
import { Ev } from '@/game/core/events';
import { EnemyType, Life } from '@/game/core/ids';
import { createBot } from '@/game/sim/bot';
import { placeHero } from '@/game/sim/hero';
import { createNight, isOver, leaveNight, wakeFrom } from '@/game/sim/night';
import { stepWorld } from '@/game/sim/step';
import { NIGHT } from '@/game/sim/tuning';
import { createInput, type World } from '@/game/sim/world';
import { newcomer } from '@/game/systems/profile';
import { FULL, WAKING } from '@/game/systems/strength';
import { clumsy } from './clumsy';
import { idle, nightWorld, playNight, recordNight } from './sim-night';
import { Play } from './sim-play';

const SEEDS = Array.from({ length: 12 }, (_, i) => i + 1);
const FEW = SEEDS.slice(0, 5);
const CLASSES = [0, 1];
const night = (w: World) => w.director.night!;
/** Everything of a world that a second one has to have as well. */
const state = ({ hero: h, enemies: e, run, rng }: World): string =>
  JSON.stringify([h.x, h.z, h.yaw, h.hp, h.resource, h.skills, h.dead, [...h.cooldown], [...e.life], [...e.type], [...e.x], [...e.z], [...e.hp], run, rng]);

describe('the night before he wakes', () => {
  it('gives him every skill and three times his strength', () => {
    const w = nightWorld(0, 1);
    const { stats } = new Play().w;
    expect(w.hero.skills).toBe(FULL);
    expect(w.hero.hp).toBe(w.stats.maxHp);
    expect(w.hero.resource).toBe(w.stats.maxResource);
    expect(w.enemies.alive).toBe(0);
    expect(w.stats.damageMax).toBeCloseTo(stats.damageMax * NIGHT.power);
    expect(w.stats.maxHp).toBeCloseTo(stats.maxHp * NIGHT.life);
  });

  it('fells nobody before the bell does, even if he never touches a key', () => {
    for (const classId of CLASSES) for (const seed of SEEDS) {
      const w = nightWorld(classId, seed);
      let first = 0;
      let least = 1;
      playNight(w, idle, (_, events) => {
        for (const e of events) if (e.type === Ev.Toll && e.a === 1) first = w.time;
        if (night(w).stroke < 3) least = Math.min(least, w.hero.hp / w.stats.maxHp);
      });
      expect(first).toBeGreaterThan(10);
      expect(first).toBeLessThanOrEqual(NIGHT.bell + 0.05);
      // At 0.35 the edges of the picture turn red: nobody may think that he is losing.
      expect(least).toBeGreaterThan(0.35);
      expect(w.hero.dead).toBe(1);
    }
  });

  it('never brings a player who fights near his end', () => {
    for (const classId of CLASSES) for (const seed of FEW) for (const hands of [createBot(), clumsy(seed)(createBot())]) {
      const r = recordNight(nightWorld(classId, seed), hands);
      expect(r.strokes[0]).toBeCloseTo(NIGHT.bell, 1);
      expect(r.least).toBeGreaterThan(0.7);
      expect(r.kills).toBeGreaterThan(35);
    }
  });

  it('rings three times: all of them fall, his skills go, he falls', () => {
    for (const classId of CLASSES) {
      const w = nightWorld(classId, 3);
      const seen: string[] = [];
      let bell = -1;
      playNight(w, createBot(), (_, events) => {
        for (const e of events) {
          if (e.type === Ev.Toll && e.a > 0) {
            seen.push(`${e.a}:${w.hero.skills}:${w.hero.dead}`);
            if (bell < 0) bell = w.time;
          }
        }
        if (bell > 0 && w.time > bell + 0.9) expect(w.enemies.alive).toBe(0);
      });
      expect(seen).toEqual([`1:${FULL}:0`, `2:${WAKING}:0`, `3:${WAKING}:1`]);
      expect(w.hero.dead).toBe(1);
      expect(w.time - bell).toBeCloseTo(NIGHT.over, 1);
    }
  });

  it('fells each of them when the ring passes, and nobody before', () => {
    const w = nightWorld(0, 3);
    const late: number[] = [];
    playNight(w, idle, (_, events) => {
      const { from, bell } = night(w);
      for (const e of events) if (e.type === Ev.EnemyDeath) late.push(bell * NIGHT.front - Math.hypot(e.x - from.x, e.z - from.z));
    });
    expect(late.length).toBeGreaterThan(10);
    expect(Math.min(...late)).toBeGreaterThan(-0.01);
    // Not later than one step, and those who climb out just then a little after.
    expect(Math.max(...late)).toBeLessThan(NIGHT.front * 0.3);
  });

  it('rings once from far away before that, so that he knows the sound', () => {
    const heard: [number, number][] = [];
    const w = nightWorld(0, 5);
    playNight(w, createBot(), (_, events) => events.forEach((e) => { if (e.type === Ev.Toll) heard.push([e.a, Math.round(w.time * 10) / 10]); }));
    expect(heard[0]).toEqual([0, NIGHT.hint]);
    expect(heard.map(([stroke]) => stroke)).toEqual([0, 1, 2, 3]);
  });

  it('leaves nothing behind: no experience, no gold, nothing to pick up, no word', () => {
    const silent = new Set<number>([Ev.ZoneEnter, Ev.Toast, Ev.LootDrop, Ev.LootPickup, Ev.Objective, Ev.SkillBack]);
    for (const classId of CLASSES) for (const seed of FEW) {
      const w = nightWorld(classId, seed);
      playNight(w, createBot(), (_, events) => { for (const e of events) expect(silent.has(e.type), `event ${e.type}`).toBe(false); });
      expect(w.run.xp).toBe(0);
      expect(w.run.gold).toBe(0);
      expect([...w.loot.active].some((v) => v !== 0)).toBe(false);
    }
  });

  it('changes nothing in the campaign that waits behind it', () => {
    const morning = (after: boolean): string => {
      const p = new Play({ classId: 1, seed: 6, profile: { ...newcomer(), strength: WAKING } });
      if (after) playNight(createNight(p.level, p.w.stats, 1, 9), createBot());
      for (let s = 0; s < 1200; s++) p.step();
      return state(p.w);
    };
    expect(morning(true)).toBe(morning(false));
  });

  it('lays his own dead where he fell, unless that was far from the door', () => {
    for (const [away, found] of [[NIGHT.hold - 1, true], [NIGHT.hold + 1, false]] as const) {
      const { w: day } = new Play({ classId: 0, seed: 2, profile: { ...newcomer(), strength: WAKING } });
      const { x: wasX, z: wasZ } = day.fallen;
      const w = nightWorld(0, 2);
      const at = { x: night(w).x, z: night(w).z + away };
      placeHero(w, at.x, at.z, 0);
      w.hero.dead = 1;
      wakeFrom(w, day);
      expect([day.fallen.x, day.fallen.z]).toEqual(found ? [at.x, at.z] : [wasX, wasZ]);
    }
  });

  it('goes the same way again with the same seed and the same hands', () => {
    const [a, b] = [nightWorld(1, 8), nightWorld(1, 8)];
    playNight(a, clumsy(8)(createBot()));
    playNight(b, clumsy(8)(createBot()));
    expect(state(a)).toBe(state(b));
  });

  it('takes husks for those whose model has not come yet, and asks again for the next pack', () => {
    const types = (bodies: (w: World) => number): Set<number> => {
      const w = nightWorld(0, 2);
      const met = new Set<number>();
      night(w).bodies = bodies(w);
      playNight(w, createBot(), () => {
        night(w).bodies = bodies(w);
        w.enemies.life.forEach((v, i) => { if (v !== Life.Free) met.add(w.enemies.type[i]!); });
      });
      return met;
    };
    expect([...types(() => 0)]).toEqual([EnemyType.Husk]);
    expect(types(() => -1)).toEqual(new Set([EnemyType.Husk, EnemyType.Oathbound, EnemyType.Hauler, EnemyType.Votary]));
    // They come after ten seconds: the oathbound of the eighth second is missed, the others are there.
    expect(types((w) => (w.time < 10 ? 0 : -1))).toEqual(new Set([EnemyType.Husk, EnemyType.Hauler, EnemyType.Votary]));
  });

  it('never has more of them than the frame can carry', () => {
    for (const classId of CLASSES) for (const seed of FEW) expect(recordNight(nightWorld(classId, seed), idle).most).toBeLessThanOrEqual(NIGHT.most);
  });

  it('can be left after a second: the dark comes at once, and no bell rings', () => {
    const w = nightWorld(0, 4);
    const input = createInput();
    const step = (seconds: number): void => { for (let s = 0; s < seconds / FIXED_DT; s++) stepWorld(w, input, FIXED_DT); };
    step(NIGHT.asks / 2);
    leaveNight(w);
    expect(night(w).left).toBe(-1);
    step(8);
    w.events.clear();
    leaveNight(w);
    const { hp } = w.hero;
    step(NIGHT.leave + 0.05);
    expect(isOver(night(w))).toBe(true);
    expect(w.hero.hp).toBeGreaterThanOrEqual(hp);
    expect(w.hero.dead).toBe(0);
    expect(night(w).stroke).toBe(0);
    expect(w.events.items.slice(0, w.events.count).some((e) => e.type === Ev.Toll)).toBe(false);
  });
});
