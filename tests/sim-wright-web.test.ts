import { describe, expect, it, vi } from 'vitest';
import { FIXED_DT } from '@/game/core/constants';
import { Ev } from '@/game/core/events';
import { EnemyState, EnemyType, HazardKind, HazardShape, Life, Status, Tier } from '@/game/core/ids';
import { Rng } from '@/game/core/rng';
import { clearWeb, NAILS, startBoss, Web, type BossFight } from '@/game/sim/boss';
import { burnGround } from '@/game/sim/bosses/parts';
import { cordCount, insideWeb, WRIGHT } from '@/game/sim/bosses/wright';
import { applyStatus } from '@/game/sim/combat';
import { createWorld } from '@/game/sim/create';
import { createDirector } from '@/game/sim/director';
import { spawnEnemy } from '@/game/sim/enemies';
import { hazardSpec, pointInHazard, spawnHazard } from '@/game/sim/hazards';
import { placeHero } from '@/game/sim/hero';
import { isOpen, walkLine } from '@/game/sim/nav';
import { HAZARD, WRIGHT_AI } from '@/game/sim/tuning';
import type { World } from '@/game/sim/world';
import { generateDungeon } from '@/game/systems/dungeon-gen';
import { buildArena } from '@/game/systems/levels/arena';
import { createStats } from '@/game/systems/stats';
import { input, only, run, seconds } from './sim-arena';
import { circle, clearAdds, fight, heroDistance, holdLife, slay } from './sim-hall';
import { begin, CORD, DEF, duel, LIDFALL, marks, NAIL, nailDown, names, type Point, SEAL, SQUARE, stand, Wright } from './sim-wright-scene';

// Whole fights are simulated here: about a second each, but several times that on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

describe('Taking the Measure and Drawing the Cord', () => {
  it('nails down where the hero stood, every 0.9 s, and draws the cord after the third', () => {
    const w = fight(0, 1, Wright);
    const f = w.director.boss;
    const h = w.hazards;
    const inp = input();
    const thrown: { t: number; x: number; z: number }[] = [];
    const landed: number[] = [];
    let begun = -1;
    let red = -1;
    let pulled = -1;
    let shakes = 0;
    let stood: Point | null = null;
    for (let s = 1; s < seconds(8) && pulled < 0; s++) {
      circle(w, inp, 8);
      const log = run(w, inp, 1);
      const t = s * FIXED_DT;
      if (begun < 0 && only(log, Ev.EnemyAttack, w.boss).length > 0) {
        begun = t;
        stood = [w.enemies.x[w.boss]!, w.enemies.z[w.boss]!];
      }
      for (const v of only(log, Ev.HazardSpawn)) if (v.b === HazardKind.CoffinNail) {
        thrown.push({ t: t - begun, x: v.x, z: v.z });
        // Where he is now, not where he will be.
        expect([v.x, v.z]).toEqual([w.hero.x, w.hero.z]);
        expect([h.r[v.a], h.weight[v.a]]).toEqual([Math.fround(1.7), 1]);
        expect(f.nailT[f.nails - 1]).toBeCloseTo(-0.95, 5);
      }
      for (const v of only(log, Ev.HazardFire)) if (v.b === HazardKind.CoffinNail) {
        landed.push(t - begun);
        const n = landed.length - 1;
        expect([v.x, v.z]).toEqual([f.nailX[n], f.nailZ[n]]);
        expect(Math.abs(f.nailT[n]!)).toBeLessThan(FIXED_DT * 1.5);
      }
      if (red < 0 && f.web === Web.Red) red = t - begun;
      if (only(log, Ev.EnemyImpact, w.boss).some((v) => v.b === CORD)) pulled = t - begun;
      shakes += only(log, Ev.Shake).length;
      // Not a step from the first nail to the pull.
      if (stood) expect(Math.hypot(w.enemies.x[w.boss]! - stood[0], w.enemies.z[w.boss]! - stood[1])).toBeLessThan(0.02);
    }
    expect(thrown.map((v) => v.t)).toHaveLength(3);
    [0.35, 1.25, 2.15].forEach((t, n) => expect(Math.abs(thrown[n]!.t - t)).toBeLessThan(0.06));
    thrown.forEach((v, n) => expect(landed[n]! - v.t).toBeCloseTo(0.95, 1));
    expect(Math.abs(red - 3.55)).toBeLessThan(0.1);
    expect(Math.abs(pulled - 4.7)).toBeLessThan(0.1);
    expect(pulled - red).toBeCloseTo(1.15, 1);
    expect(Math.max(...landed)).toBeLessThan(red);
    // The pull shakes the screen, a throw does not.
    expect(shakes).toBe(1);
  });

  it.each([[0, 3], [1, 4], [2, 5]])('drives the old nail deeper when the hero has stayed there, and drops the lid when he has no web (phase %i)', (phase, nails) => {
    const w = fight(phase, 1, Wright);
    clearAdds(w);
    placeHero(w, 0, 4, Math.PI);
    const log = run(w, stand, seconds(nails + 4.5));
    expect(names(log, w).slice(0, nails + 1)).toEqual([...Array<string>(nails).fill('nail'), 'lidfall']);
    expect(only(log, Ev.HazardFire).filter((v) => v.b === HazardKind.CoffinNail)).toHaveLength(nails);
    // The lid ends the chain, also where a seal was to follow: the web is gone, and he has all of his recovery to lie there.
    const lid = log.find((v) => v.type === Ev.EnemyImpact && v.b === LIDFALL)!;
    expect(only(log, Ev.EnemyAttack, w.boss).filter((v) => v.step > lid.step && v.step < lid.step + seconds(DEF.attacks[LIDFALL]!.recover))).toEqual([]);
  });

  it('keeps the nails inside the arena, and one nail for places less than 1.5 m apart', () => {
    const w = duel(0);
    const f = w.director.boss;
    const { x, z, arenaRadius } = w.level.boss!;
    const throwAt = (px: number, pz: number): void => {
      placeHero(w, px, pz, 0);
      WRIGHT.release(w, w.boss, NAIL, { x: 0, z: 0 });
    };
    clearWeb(f);
    throwAt(x + arenaRadius + 0.4, z);
    expect([f.nails, f.nailX[0]]).toEqual([1, Math.fround(x + arenaRadius - 0.6)]);
    throwAt(x + arenaRadius - 2, z);
    expect(f.nails).toBe(1);
    throwAt(x + arenaRadius - 2.2, z);
    expect(f.nails).toBe(2);
    expect(marks(w, HazardKind.CoffinNail)).toHaveLength(3);
  });

  it('never has more nails to throw than a web can hold', () => {
    // Maul and lid may turn into a nail when the hero keeps away.
    for (const chain of WRIGHT_AI.patterns.flat()) expect(chain.filter((id) => ['nail', 'maul', 'lidfall'].includes(id)).length).toBeLessThanOrEqual(NAILS);
  });

  it('ties nail to nail in the order they fell, and the last one to the first from three on', () => {
    for (const [nails, cords] of [[0, 0], [1, 0], [2, 1], [3, 3], [4, 4], [5, 5]] as const) expect(cordCount({ nails } as BossFight)).toBe(cords);
    const w = duel(0);
    begin(w, CORD, { at: [8, 8], hero: [0, 0], nails: SQUARE });
    const f = w.director.boss;
    expect([f.web, f.taut, f.bound, marks(w, HazardKind.Cord).length]).toEqual([Web.Slack, 0, 0, 0]);
    run(w, stand, seconds(0.86));
    expect([f.web, f.taut]).toEqual([Web.Red, 0b1111]);
    const h = w.hazards;
    const bands = marks(w, HazardKind.Cord);
    expect(bands).toHaveLength(4);
    bands.forEach((a, n) => {
      const [fx, fz] = SQUARE[n]!;
      const [tx, tz] = SQUARE[(n + 1) % 4]!;
      expect([h.x[a], h.z[a], h.damage[a], h.shape[a]]).toEqual([fx, fz, 0, HazardShape.Rect]);
      expect(h.x[a]! + Math.sin(h.yaw[a]!) * h.r[a]!).toBeCloseTo(tx, 4);
      expect(h.z[a]! + Math.cos(h.yaw[a]!) * h.r[a]!).toBeCloseTo(tz, 4);
      expect(h.r2[a]).toBeCloseTo(0.8, 5);
    });
  });

  it('strikes once where cords cross, only on red ground, and spares nobody who is common', () => {
    const w = duel(0);
    const e = w.enemies;
    // The hero stands where two bands meet.
    begin(w, CORD, { at: [8, 8], hero: [3, 3], nails: SQUARE });
    const husk = spawnEnemy(w, EnemyType.Husk, 0, -3, Tier.Normal, 0, -1, false);
    const champion = spawnEnemy(w, EnemyType.Husk, -3, 0, Tier.Champion, 0, -1, false);
    const apart = spawnEnemy(w, EnemyType.Husk, 0, 0, Tier.Normal, 0, -1, false);
    e.stun[husk] = e.stun[champion] = e.stun[apart] = 9;
    for (const i of [husk, champion, apart]) e.state[i] = EnemyState.Stun;
    const log = run(w, stand, seconds(2.1));
    const hits = only(log, Ev.HeroHit, w.boss);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.v).toBeCloseTo(DEF.attacks[CORD]!.damage * w.tier.damage * (1 - w.stats.damageReduction), 4);
    expect([husk, champion, apart].map((i) => e.life[i])).toEqual([Life.Dying, Life.Alive, Life.Alive]);

    for (const [z, struck] of [[3 + 0.8 + HAZARD.heroPad - 0.02, 1], [3 + 0.8 + HAZARD.heroPad + 0.02, 0]] as const) {
      begin(w, CORD, { at: [8, 8], hero: [0, z], nails: SQUARE });
      expect(only(run(w, stand, seconds(2.1)), Ev.HeroHit, w.boss), `${z}`).toHaveLength(struck);
    }
  });

  it('binds himself when the loop runs round him or a cord touches him: held, a share of the bar, and the rest of the chain is lost', () => {
    const w = duel(1);
    const e = w.enemies;
    const f = w.director.boss;
    const LINE: readonly Point[] = [[-3, 0], [3, 0]];
    for (const [what, at, nails, bound] of [
      ['inside a square', [0, 0], SQUARE, 1], ['outside of it', [6.5, 0], SQUARE, 0],
      ['0.6 m from a cord', [0, 0.6], LINE, 1], ['0.8 m from a cord', [0, 0.8], LINE, 0], ['past its end', [4, 0], LINE, 0],
    ] as const) {
      const b = begin(w, CORD, { at, hero: [0, 10], nails });
      run(w, stand, seconds(1));
      expect([f.web, f.bound], what).toEqual([Web.Red, bound]);
      const log = run(w, stand, seconds(1.05));
      expect(only(log, Ev.BossBound, b).map((v) => v.v), what).toEqual(bound ? [WRIGHT_AI.bind.seconds] : []);
      expect([f.web, f.taut, f.bound], what).toEqual([Web.None, 0, 0]);
      expect(e.state[b], what).toBe(bound ? EnemyState.Stun : EnemyState.Active);
      expect(e.stagger[b], what).toBeCloseTo(bound ? 0.12 : 0, 5);
      if (!bound) continue;
      // Held for as long as announced, and no seal after it.
      expect(names(run(w, stand, seconds(WRIGHT_AI.bind.seconds) - 5), w), what).toEqual([]);
      expect([e.state[b], f.nails], what).toEqual([EnemyState.Stun, 0]);
      run(w, stand, 6);
      expect([e.state[b], f.chain], what).toEqual([EnemyState.Chase, -1]);
    }
  });

  it('is held by a loop that runs round him twice, and not by one that he stands beside', () => {
    const star = Array.from({ length: 5 }, (_, n): Point => [Math.sin(n * 0.8 * Math.PI) * 5, Math.cos(n * 0.8 * Math.PI) * 5]);
    const w = duel(0);
    const f = w.director.boss;
    for (const nails of [star, SQUARE, [...SQUARE].reverse()]) {
      nailDown(w, nails);
      expect(insideWeb(f, 0, 0)).toBe(true);
      expect(insideWeb(f, 0.5, -0.7)).toBe(true);
      for (const [x, z] of [[6, 0], [-6, 0.1], [0, 6], [0.2, -6], [5, 5]] as const) expect(insideWeb(f, x, z)).toBe(false);
    }
  });

  it('is bound in every pull by a hero who runs round him at sword\'s length', () => {
    for (const seed of [1, 2, 3]) {
      const w = fight(0, seed, Wright);
      const inp = input();
      const log = run(w, inp, seconds(60), () => {
        holdLife(w, 0);
        circle(w, inp, 2.5);
      });
      const pulls = only(log, Ev.EnemyImpact, w.boss).filter((v) => v.b === CORD);
      expect(pulls.length).toBeGreaterThanOrEqual(3);
      expect(only(log, Ev.BossBound, w.boss).map((v) => v.step)).toEqual(pulls.map((v) => v.step));
    }
  });

  it('loses the web when a blow fells him in the middle of it: no red band stays, and the nails sink', () => {
    const w = duel(0);
    const e = w.enemies;
    const f = w.director.boss;
    const b = begin(w, CORD, { at: [8, 8], hero: [0, 3], nails: SQUARE });
    run(w, stand, seconds(1.5));
    expect(marks(w, HazardKind.Cord)).toHaveLength(4);
    e.stagger[b] = 0.99;
    applyStatus(w, b, Status.Stun, 2, 0);
    const log = run(w, stand, 2);
    expect(e.state[b]).toBe(EnemyState.Stun);
    expect([f.web, f.taut, f.bound, marks(w, HazardKind.Cord).length, f.nails]).toEqual([Web.None, 0, 0, 0, 4]);
    expect(f.nailEnd).toBeCloseTo(WRIGHT_AI.nail.sink, 1);
    log.push(...run(w, stand, seconds(1)));
    expect([f.nails, f.nailEnd, only(log, Ev.HeroHit).length]).toEqual([0, -1, 0]);
  });

  it('lets a nail that is still in the air come down before all of them sink', () => {
    const w = fight(0, 1, Wright);
    const f = w.director.boss;
    clearAdds(w);
    placeHero(w, 0, 6, Math.PI);
    while (f.nails === 0) run(w, stand, 1);
    const air = -f.nailT[0]!;
    w.enemies.stagger[w.boss] = 0.99;
    applyStatus(w, w.boss, Status.Stun, 3, 0);
    run(w, stand, 2);
    expect(f.nailEnd).toBeCloseTo(air + WRIGHT_AI.nail.sink, 1);
    const log = run(w, stand, seconds(air));
    expect([only(log, Ev.HazardFire).length, f.nails]).toEqual([1, 1]);
    run(w, stand, seconds(WRIGHT_AI.nail.sink));
    expect([f.nails, f.nailEnd]).toEqual([0, -1]);
  });

  it.each([
    ['his death', EnemyState.Dying, (w: World) => slay(w, w.boss)],
    ['a change of phase', EnemyState.Cutscene, (w: World) => holdLife(w, 1)],
  ] as const)('takes the web away at %s, and nobody is hit by it any more', (_, state, end) => {
    const w = duel(0);
    const f = w.director.boss;
    const bands = (): number => [...w.hazards.active.keys()].filter((a) => w.hazards.active[a] && w.hazards.kind[a] === HazardKind.Cord).length;
    const b = begin(w, CORD, { at: [8, 8], hero: [0, 3], nails: SQUARE });
    run(w, stand, seconds(1.5));
    expect(bands()).toBe(4);
    end(w);
    const log = run(w, stand, 2);
    expect(w.enemies.state[b]).toBe(state);
    expect([f.web, f.taut, bands(), f.nails]).toEqual([Web.None, 0, 0, 4]);
    log.push(...run(w, stand, seconds(1)));
    expect([f.nails, f.nailEnd, only(log, Ev.HeroHit).length]).toEqual([0, -1, 0]);
  });
});

// ------------------------------------------------------------------------------------------------------ fair webs

describe('the way out of a web', () => {
  const dungeon = [1, 2, 3, 4, 5, 6, 7, 8].map((seed) => generateDungeon(seed, 0)).find((l) => l.boss)!;
  const WEBS = 1000;

  /** Metres from his middle to the straight way between two points. */
  const clearOf = (w: World, ax: number, az: number, bx: number, bz: number): number => {
    const [ox, oz, dx, dz] = [w.enemies.x[w.boss]! - ax, w.enemies.z[w.boss]! - az, bx - ax, bz - az];
    const t = Math.min(1, Math.max(0, (ox * dx + oz * dz) / Math.max(1e-9, dx * dx + dz * dz)));
    return Math.hypot(ox - dx * t, oz - dz * t);
  };
  /** Somewhere the hero is safe, at most as far as the rule promises and not through his body: read off the marks on the ground, on a finer net than the rule uses. */
  const free = (w: World): boolean => {
    const h = w.hero;
    const [x0, z0] = [h.x, h.z];
    const far = Math.max(...WRIGHT_AI.cord.strides);
    for (let r = 0; r <= far + 1e-9; r += 0.2) {
      for (let k = 0; k < (r === 0 ? 1 : 64); k++) {
        const x = x0 + Math.sin((k * Math.PI) / 32) * r;
        const z = z0 + Math.cos((k * Math.PI) / 32) * r;
        let safe = clearOf(w, x0, z0, x, z) >= DEF.radius + h.radius - 0.05;
        for (let a = 0; safe && a < w.hazards.cap; a++) if (w.hazards.active[a] && pointInHazard(w, a, x, z, HAZARD.heroPad)) safe = false;
        if (safe && walkLine(w.nav, x0, z0, x, z, h.radius - 0.02)) return true;
      }
    }
    return false;
  };

  it.each([['the Trial', buildArena('boss', { boss: true }), 'bossrush'], ['an undervault', dungeon, 'dungeon']] as const)('is at most 2.8 m long in %s, wherever nails and hero are', (_, level, mode) => {
    const w = createWorld(level, createStats(), 1);
    w.director = createDirector(level, mode);
    const { x: homeX, z: homeZ, arenaRadius } = level.boss!;
    const b = (w.boss = startBoss(w, homeX, homeZ, arenaRadius, 0, Wright));
    const e = w.enemies;
    const f = w.director.boss;
    const h = w.hero;
    const rng = new Rng(9);
    const inArena = (r: number): Point => {
      const [a, d] = [rng.range(0, 7), Math.sqrt(rng.next()) * r];
      return [homeX + Math.sin(a) * d, homeZ + Math.cos(a) * d];
    };
    const apart = (points: readonly Point[], [x, z]: Point, d: number): boolean => points.every(([px, pz]) => Math.hypot(px - x, pz - z) >= d);
    const most = arenaRadius - WRIGHT_AI.nail.inset;
    for (const burning of [false, true]) for (const count of [2, 3, 4, 5]) {
      let cords = 0;
      let slack = 0;
      for (let n = 0; n < WEBS; n++) {
        const nails: Point[] = [];
        while (nails.length < count) {
          // One half lies all over the arena, the other as the hero can run between two nails.
          let next = inArena(most);
          const last = nails.at(-1);
          if (n % 2 && last) {
            const [a, d] = [rng.range(0, 7), rng.range(WRIGHT_AI.nail.near, 6.2)];
            next = [last[0] + Math.sin(a) * d, last[1] + Math.cos(a) * d];
          }
          if (Math.hypot(next[0] - homeX, next[1] - homeZ) <= most && apart(nails, next, WRIGHT_AI.nail.near)) nails.push(next);
        }
        w.hazards.active.fill(0);
        w.hazards.used = 0;
        nailDown(w, nails);
        [e.x[b], e.z[b]] = inArena(arenaRadius - DEF.radius);
        do [h.x, h.z] = inArena(arenaRadius); while (!isOpen(w.nav, h.x, h.z, h.radius) || heroDistance(w, b) < DEF.radius + h.radius);
        // More fire than he can have left: the wax of an older web.
        const pools: Point[] = [];
        for (let k = 0; burning && k < 4; k++) {
          const at = inArena(most);
          if (!apart(pools, at, WRIGHT_AI.seal.apart)) continue;
          pools.push(at);
          burnGround(w, b, at[0], at[1], DEF.attacks[SEAL]!.radius, WRIGHT_AI.seal, 0);
        }
        f.web = Web.Slack;
        e.stateT[b] = DEF.attacks[CORD]!.windup - WRIGHT_AI.cord.red;
        const without = burning && !free(w);
        WRIGHT.track(w, b, CORD, false);
        expect(f.web).toBe(Web.Red);
        const red = marks(w, HazardKind.Cord).length;
        cords += cordCount(f);
        slack += cordCount(f) - red;
        // Where the fire alone has closed every way he adds nothing to it.
        if (without) expect(red).toBe(0);
        else expect(free(w), `web ${n} of ${count} nails`).toBe(true);
      }
      expect(slack / cords, `${count} nails`).toBeLessThan(0.01);
    }
  });

  it('is made by the cord closest to the hero staying slack, and a loop with a gap does not hold him', () => {
    const w = duel(0);
    const f = w.director.boss;
    // Fire all round the hero, and one cord over the only free place.
    begin(w, CORD, { at: [0, -6], hero: [0, 0], nails: [[-6, -9], [6, -9], [6, 0.4], [-6, 0.4]] });
    for (let k = 0; k < 8; k++) {
      const s = hazardSpec(HazardKind.FirePatch, HazardShape.Circle, 1, Math.sin((k * Math.PI) / 4) * 3.2, Math.cos((k * Math.PI) / 4) * 3.2, 2.4);
      s.dur = 9;
      spawnHazard(w, s);
    }
    run(w, stand, seconds(1));
    expect([f.web, f.taut.toString(2), f.bound]).toEqual([Web.Red, '1011', 0]);
    expect(marks(w, HazardKind.Cord)).toHaveLength(3);
    const log = run(w, stand, seconds(1.1));
    expect(only(log, Ev.BossBound)).toEqual([]);
    expect(only(log, Ev.HeroHit, w.boss)).toEqual([]);
  });

  it('does not lead through his body', () => {
    const w = duel(0);
    // Fire on one side of the cord. The other side is free, but he may stand there.
    for (const [x, taut] of [[8, 1], [1.8, 0]] as const) {
      begin(w, CORD, { at: [x, 0], hero: [0, 0], nails: [[0, -4], [0, 4]] });
      for (const z of [-2.5, 0, 2.5]) {
        const s = hazardSpec(HazardKind.FirePatch, HazardShape.Circle, 1, -2.6, z, 2.4);
        s.dur = 9;
        spawnHazard(w, s);
      }
      run(w, stand, seconds(1));
      expect([w.director.boss.web, w.director.boss.taut], `he stands ${x} m away`).toEqual([Web.Red, taut]);
    }
  });
});
