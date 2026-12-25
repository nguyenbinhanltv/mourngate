import { describe, expect, it, vi } from 'vitest';
import { FIXED_DT } from '@/game/core/constants';
import { Ev } from '@/game/core/events';
import { Affix, BuffId, HazardKind } from '@/game/core/ids';
import { Rng } from '@/game/core/rng';
import { Web } from '@/game/sim/boss';
import { debuffHero } from '@/game/sim/combat';
import { HERO, WRIGHT_AI } from '@/game/sim/tuning';
import { createInput, type World } from '@/game/sim/world';
import { input, only, run, seconds } from './sim-arena';
import { circle, clearAdds, dodge, expectWayOut, fight, holdLife } from './sim-hall';
import { begin, CORD, DEF, duel, LIDFALL, MAUL, NAIL, names, type Point, SEAL, stand, WALKCORD, Wright } from './sim-wright-scene';

// Whole fights are simulated here: about a second each, but several times that on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

describe('a fight with Wystan is fair', () => {
  it('warns of every blow at least 0.85 s ahead, and nails, cords, seals and lanes never move', () => {
    for (const phase of [0, 1, 2]) {
      const w = fight(phase, 4 + phase, Wright);
      const h = w.hazards;
      const b = w.boss;
      const home = w.level.boss!;
      const look = new Float64Array(h.cap);
      const since = new Float64Array(h.cap);
      const born = new Float64Array(h.cap);
      const seen = new Set<string>();
      const inp = createInput();
      const lookOf = (a: number): number => (h.active[a] ? h.x[a]! + h.z[a]! * 7 + h.yaw[a]! * 53 + h.r[a]! * 311 + h.r2[a]! * 977 + h.kind[a]! * 10_000 : NaN);
      for (let s = 0; s < seconds(40); s++) {
        clearAdds(w);
        holdLife(w, phase);
        if (s % 1200 < 600) dodge(w, inp);
        else circle(w, inp, 6.5);
        const log = run(w, inp, 1);
        for (const v of only(log, Ev.HazardSpawn)) born[v.a] = w.time;
        for (const { a, b: kind, x, z } of only(log, Ev.HazardFire)) {
          if (h.owner[a] !== b || kind === HazardKind.FirePatch) continue;
          seen.add(DEF.attacks.find((k) => k.hazard === kind)!.id);
          expect(w.time - since[a]!, `kind ${kind}`).toBeGreaterThan(WRIGHT_AI.fairWarning - FIXED_DT * 1.5);
          if (kind === HazardKind.CoffinNail || kind === HazardKind.Cord) expect(since[a], `kind ${kind}`).toBe(born[a]);
          else expect(Math.hypot(x - w.enemies.x[b]!, z - w.enemies.z[b]!), `kind ${kind}`).toBeLessThan(0.05);
        }
        for (let a = 0; a < h.cap; a++) {
          const now = lookOf(a);
          if (now !== look[a]) since[a] = w.time;
          look[a] = now;
        }
        // Pools come without a warning of their own, but only where a seal has just landed.
        for (const v of only(log, Ev.HazardSpawn)) if (v.b === HazardKind.FirePatch) {
          expect(only(log, Ev.EnemyImpact, b).map((k) => k.b)).toEqual([SEAL]);
          expect(h.r[v.a]).toBe(Math.fround(DEF.attacks[SEAL]!.radius));
        }
        expect(Math.hypot(w.enemies.x[b]! - home.x, w.enemies.z[b]! - home.z)).toBeLessThanOrEqual(home.arenaRadius);
      }
      expect([...seen].sort()).toEqual(['cord', 'lidfall', 'maul', 'nail']);
    }
  });

  const chill = (w: World, i: number): number => {
    debuffHero(w, BuffId.Chilled, 9, 0);
    return i;
  };
  const HEROES = [['on foot', (_w: World, i: number) => i], ['chilled', chill]] as const;

  it.each(HEROES)('leaves a way out of the maul and of the lid %s', (gait, prepare) => {
    const w = duel(0);
    const nearest = DEF.radius + HERO.radius + 0.05;
    for (const k of [MAUL, LIDFALL]) for (const d of [nearest, 2.5, 3.5, DEF.attacks[k]!.range - 0.1]) {
      expectWayOut(w, () => prepare(w, begin(w, k, { at: [0, -4], hero: [0, d - 4] })), 'walk', `${DEF.attacks[k]!.id} at ${d.toFixed(1)} m ${gait}`);
    }
  });

  it.each(HEROES)('leaves a way out of cords, seals and lanes %s, wherever he stands in them', (gait, prepare) => {
    const rng = new Rng(21);
    const webs = Array.from({ length: 12 }, () => {
      const nails: Point[] = [[rng.range(-6, 6), rng.range(-6, 6)]];
      while (nails.length < 5) {
        const [a, d, [x, z]] = [rng.range(0, 7), rng.range(1.5, 6.2), nails.at(-1)!];
        const next: Point = [x + Math.sin(a) * d, z + Math.cos(a) * d];
        if (Math.hypot(...next) < 11 && nails.every((p) => Math.hypot(p[0] - next[0], p[1] - next[1]) > 1.5)) nails.push(next);
      }
      return nails;
    });
    const cords = duel(0);
    const wax = duel(1);
    const legs = duel(2);
    webs.forEach((nails, n) => {
      const [p, q] = [nails[n % 5]!, nails[(n + 1) % 5]!];
      const t = rng.range(0.3, 0.7);
      const between: Point = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
      const at: Point = Math.hypot(...between) > 5 ? [0, 0] : [between[0] > 0 ? -9 : 9, 0];
      expectWayOut(cords, () => prepare(cords, begin(cords, CORD, { at, hero: between, nails })), 'walk', `cord ${n} ${gait}`, { shown: 2 - WRIGHT_AI.cord.red });
      expectWayOut(wax, () => prepare(wax, begin(wax, SEAL, { at, hero: [p[0] + 0.5, p[1]], nails })), 'walk', `seal ${n} ${gait}`);
      const [first, second] = [nails[n % 4]!, nails[(n % 4) + 1]!];
      const lane: Point = [first[0] + (second[0] - first[0]) * t, first[1] + (second[1] - first[1]) * t];
      expectWayOut(legs, () => prepare(legs, begin(legs, WALKCORD, { at, hero: lane, nails })), 'walk', `lanes ${n} ${gait}`, { lasts: 5 });
    });
  });

  it.each([0, 1, 2])('phase %i can be survived for a minute by walking and evading alone, husks included', (phase) => {
    for (const seed of [1, 2, 3]) {
      const w = fight(phase, seed, Wright);
      w.debug.god = false;
      w.hero.hp = w.stats.maxHp;
      const inp = createInput();
      const log = run(w, inp, seconds(60), () => {
        holdLife(w, phase);
        dodge(w, inp);
      });
      expect(only(log, Ev.HeroDeath)).toHaveLength(0);
      expect(only(log, Ev.EnemyAttack, w.boss).length).toBeGreaterThan(20);
      expect(only(log, Ev.HeroHit, w.boss).length).toBeLessThanOrEqual(3);
    }
  });

  it.each([0, 1, 2])('kills a hero who stands still within 40 s in phase %i', (phase) => {
    const w = fight(phase, 1, Wright);
    clearAdds(w);
    w.debug.god = false;
    w.hero.hp = w.stats.maxHp;
    expect(only(run(w, stand, seconds(40), () => holdLife(w, phase)), Ev.HeroDeath)).toHaveLength(1);
  });

  it('brings every attack of a phase within 70 s in most fights against a hero who runs to and fro around him', () => {
    const FIGHTS = 12;
    for (const phase of [0, 1, 2]) {
      const seen = new Map<string, number>();
      for (let seed = 1; seed <= FIGHTS; seed++) {
        const w = fight(phase, seed, Wright);
        const inp = input();
        const log = run(w, inp, seconds(70), () => {
          holdLife(w, phase);
          circle(w, inp, 5);
          // A hero who never turns back binds him with every web, and loses him the seal that would have followed.
          if (w.time % 4 >= 2) return;
          inp.moveX *= -1;
          inp.moveZ *= -1;
        });
        for (const id of new Set(names(log, w))) seen.set(id, (seen.get(id) ?? 0) + 1);
      }
      // Chance picks the chains, so a fight may go without one of them.
      for (const { id } of DEF.attacks.filter((a) => a.phase <= phase)) expect(seen.get(id) ?? 0, `${id} in phase ${phase}`).toBeGreaterThan(FIGHTS / 2);
      expect(seen.size).toBe(DEF.attacks.filter((a) => a.phase <= phase).length);
    }
  });

  it('builds a web even for a hero who only runs away', () => {
    const w = duel(0);
    // As far as the maul reaches, and no nearer.
    const b = w.boss;
    const inp = input();
    const f = w.director.boss;
    Object.assign(f, { chain: 1, step: 0, lastChain: 0, rest: 0, walk: 0 });
    const log = run(w, inp, seconds(8), () => circle(w, inp, 9));
    const first = only(log, Ev.EnemyAttack, b)[0]!;
    expect(first.b).toBe(NAIL);
    expect(first.step * FIXED_DT).toBeGreaterThan(WRIGHT_AI.approach);
    expect(only(log, Ev.EnemyAttack, b).every((v) => v.b === NAIL)).toBe(true);
  });

  it('casts no storm from the start of the reel to the pull, nor while he runs', () => {
    let cast = 0;
    for (const seed of [1, 2]) {
      const w = fight(2, seed, Wright);
      w.enemies.affix[w.boss] = Affix.Stormcaller;
      const inp = input();
      for (let s = 0; s < seconds(70); s++) {
        clearAdds(w);
        holdLife(w, 2);
        circle(w, inp, 6.5);
        const { web } = w.director.boss;
        const storms = only(run(w, inp, 1), Ev.HazardSpawn).filter((v) => v.b === HazardKind.LightningMark);
        cast += storms.length;
        if (web !== Web.None) expect(storms).toEqual([]);
      }
    }
    expect(cast).toBeGreaterThan(20);
  });
});
