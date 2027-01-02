import { describe, expect, it } from 'vitest';
import { Ev } from '@/game/core/events';
import { EnemyState, EnemyType, Light, LIGHT_COUNT, LootKind, Slot, Tier } from '@/game/core/ids';
import { candlesStand, keepLight, keeps } from '@/game/sim/candles';
import { giveBarrier, giveLife, nailReady, rollHit, weaponDamage } from '@/game/sim/combat';
import { createWorld } from '@/game/sim/create';
import { createDirector } from '@/game/sim/director';
import { blowDamage, paceOf } from '@/game/sim/enemies';
import { placeHero } from '@/game/sim/hero';
import { dropGold } from '@/game/sim/loot';
import { CANDLES, ENEMIES, WAVES } from '@/game/sim/tuning';
import { CANDLE_PLACES, type World } from '@/game/sim/world';
import { buildArena } from '@/game/systems/levels/arena';
import { createStats } from '@/game/systems/stats';
import { CANDLE_WORDS } from '@/game/ui/candle-words';
import { arena, dummy, input, only, press, run, seconds } from './sim-arena';
import { living, slay } from './sim-hall';

function vigil(seed = 9): World {
  const w = createWorld(buildArena(seed % 2 ? 'snow' : 'crypt', { seed }), createStats(), seed);
  w.director = createDirector(w.level, 'waves');
  w.debug.god = true;
  return w;
}
/** Nobody gets old here, until the wave `wave` is over. */
function until(w: World, wave: number): void {
  const d = w.director;
  for (let s = 0; s < seconds(120) && !(d.wave === wave && d.breather > 0); s++) {
    run(w, input({ stand: true }), 1);
    if (s % 20 === 0) living(w).filter((i) => w.enemies.state[i] !== EnemyState.Spawn).forEach((i) => slay(w, i));
  }
  if (d.wave !== wave) throw new Error(`wave ${d.wave} and not ${wave}`);
}
const put = (w: World, type: number, x: number, z: number, tier: number = Tier.Normal): number => dummy(w, x, z, { type, tier, hp: 1000 });
const stand = input({ stand: true });
const count = (w: World, kind: number): number => w.loot.kind.reduce((n, k, i) => n + (w.loot.active[i] && k === kind ? 1 : 0), 0);

describe('candles of a vigil', () => {
  it('three different lights rise after every second wave, in reach and not at his feet', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const w = vigil(seed);
      until(w, 1);
      expect(candlesStand(w)).toBe(false);
      expect(w.director.breather).toBeLessThanOrEqual(WAVES.breather);
      placeHero(w, Math.sin(seed) * 11, Math.cos(seed) * 11, 0);
      until(w, 2);
      const c = w.candles;
      expect(new Set(c.offer).size).toBe(CANDLE_PLACES);
      expect(w.director.breather).toBeCloseTo(CANDLES.seconds, 1);
      for (let k = 0; k < CANDLE_PLACES; k++) {
        expect(Math.hypot(c.x[k]!, c.z[k]!), `candle ${k} of seed ${seed}`).toBeLessThan(12);
        for (let j = 0; j < k; j++) expect(Math.hypot(c.x[k]! - c.x[j]!, c.z[k]! - c.z[j]!)).toBeGreaterThan(3);
      }
    }
  });

  it('who walks past takes none, who stands by one keeps it, and the next wave comes soon', () => {
    const w = vigil();
    until(w, 2);
    run(w, stand, seconds(CANDLES.rise) + 1);
    const { x, z, offer } = w.candles;
    const wanted = offer[1]!;
    placeHero(w, x[1]!, z[1]!, 0);
    run(w, stand, seconds(CANDLES.dwell * 0.6));
    expect(w.candles.held).toBeGreaterThan(0.4);
    placeHero(w, x[1]! + 2, z[1]!, 0);
    run(w, stand, 2);
    expect([w.candles.held, w.candles.by, w.candles.kept]).toEqual([0, -1, 0]);
    placeHero(w, x[1]!, z[1]!, 0);
    const log = run(w, stand, seconds(CANDLES.dwell) + 2);
    expect(only(log, Ev.CandleKept)).toHaveLength(1);
    expect(only(log, Ev.CandleKept)[0]).toMatchObject({ a: wanted, b: 1 });
    expect(keeps(w, wanted)).toBe(true);
    expect([...w.candles.order.subarray(0, 2)]).toEqual([wanted, -1]);
    expect(candlesStand(w)).toBe(false);
    expect(w.director.breather).toBeLessThanOrEqual(CANDLES.rest);
    expect(only(run(w, stand, seconds(CANDLES.rest) + 2), Ev.CandleOut)).toHaveLength(0);
    expect(w.director.wave).toBe(3);
  });

  it('whoever wants none waits, and they go out', () => {
    const w = vigil();
    until(w, 2);
    const log = run(w, stand, seconds(CANDLES.seconds) + 2);
    expect(only(log, Ev.CandleOut)).toHaveLength(CANDLE_PLACES);
    expect([w.candles.kept, w.director.wave]).toEqual([0, 3]);
  });

  it('a light he keeps is not held out again, and with fewer than three left the rests are short', () => {
    const w = vigil();
    for (let light = 0; light < LIGHT_COUNT - CANDLE_PLACES; light++) keepLight(w, light);
    until(w, 2);
    expect([...w.candles.offer].sort()).toEqual([6, 7, 8]);
    keepLight(w, 6);
    run(w, stand, seconds(CANDLES.seconds) + 2);
    until(w, 4);
    expect(candlesStand(w)).toBe(false);
    expect(w.director.breather).toBeLessThanOrEqual(WAVES.breather);
  });
});

describe('what the lights give and ask', () => {
  /** The same thing without and with a light. */
  const both = (light: number, of: (w: World) => number, set: Parameters<typeof arena>[0] = {}): [number, number] => {
    const at = (lit: boolean): number => { const w = arena(set); if (lit) keepLight(w, light); return of(w); };
    return [at(false), at(true)];
  };
  const ratio = ([a, b]: [number, number]): number => b / a;
  const waves = (light: number, of: (w: World) => number): [number, number] => {
    const at = (lit: boolean): number => { const w = vigil(); if (lit) keepLight(w, light); run(w, stand, seconds(WAVES.firstDelay) + 1); return of(w); };
    return [at(false), at(true)];
  };

  it('Ferrywoman: he walks faster, and so do they', () => {
    const walked = (w: World): number => { const z = w.hero.z; run(w, input({ moveZ: 1, clickMove: false }), 60); return w.hero.z - z; };
    expect(ratio(both(Light.Ferrywoman, walked))).toBeCloseTo(CANDLES.ferrywoman.pace, 1);
    expect(ratio(both(Light.Ferrywoman, (w) => paceOf(w, put(w, EnemyType.Husk, 0, 5), ENEMIES[EnemyType.Husk]!)))).toBeCloseTo(CANDLES.ferrywoman.theirs);
  });

  it('Smith: he strikes harder, and so do they', () => {
    expect(ratio(both(Light.Smith, weaponDamage))).toBeCloseTo(CANDLES.smith.strike);
    expect(ratio(waves(Light.Smith, (w) => blowDamage(w, put(w, EnemyType.Husk, 0, 5), 10)))).toBeCloseTo(CANDLES.smith.theirs);
  });

  it('Midwife: a globe for every tenth of the slain, and no vials between the waves', () => {
    const fell = (w: World): number => {
      // What falls by luck is another matter.
      w.rng.chance = () => false;
      for (let k = 0; k < CANDLES.midwife.every * 2; k++) { const i = put(w, EnemyType.Husk, 6, 6); slay(w, i); }
      return count(w, LootKind.HealthGlobe);
    };
    const [without, withHer] = both(Light.Midwife, fell);
    expect(withHer - without).toBe(2);
    const w = vigil();
    keepLight(w, Light.Midwife);
    let before = 0;
    for (let s = 0; s < seconds(60) && !(w.director.wave === 1 && w.director.breather > 0); s++) {
      before = count(w, LootKind.Potion);
      run(w, stand, 1);
      if (s % 20 === 0) living(w).filter((i) => w.enemies.state[i] !== EnemyState.Spawn).forEach((i) => slay(w, i));
    }
    expect(count(w, LootKind.Potion)).toBe(before);
  });

  it('Hangman: the Last Nail falls at twice the life, and every wave has an elite more', () => {
    const ready = (w: World): number => {
      const i = put(w, EnemyType.Oathbound, 0, 3, Tier.Elite);
      w.enemies.hp[i] = w.enemies.maxHp[i]! * 0.15;
      return Number(nailReady(w, i));
    };
    expect(both(Light.Hangman, ready)).toEqual([0, 1]);
    expect(waves(Light.Hangman, (w) => w.director.eliteLeft)).toEqual([0, CANDLES.hangman.elites]);
  });

  it('Gravedigger: who falls wounds his neighbour, and a quarter more of them come', () => {
    const hurt = (w: World): number => {
      const a = put(w, EnemyType.Husk, 6, 6);
      const b = put(w, EnemyType.Hauler, 7.2, 6);
      const hp = w.enemies.hp[b]!;
      slay(w, a);
      run(w, stand, seconds(1));
      return hp - w.enemies.hp[b]!;
    };
    const [without, withHim] = both(Light.Gravedigger, hurt);
    expect(without).toBe(0);
    expect(withHim).toBeGreaterThan(0);
    const [few, more] = waves(Light.Gravedigger, (w) => w.director.waveTotal);
    expect(more).toBeGreaterThan(few);
  });

  it('Glassblower: more critical strikes, and barriers hold half', () => {
    const crits = (w: World): number => { let n = 0; for (let k = 0; k < 4000; k++) n += rollHit(w, 1, Slot.Basic).flags & 1; return n / 4000; };
    const [a, b] = both(Light.Glassblower, crits);
    expect(b - a).toBeCloseTo(CANDLES.glassblower.crit, 1);
    expect(ratio(both(Light.Glassblower, (w) => { giveBarrier(w, 20, 5); return w.hero.barrier; }))).toBeCloseTo(CANDLES.glassblower.barrier);
  });

  it('Sexton: skills come back sooner, the evade does not, and healing gives less', () => {
    const wait = (slot: number) => (w: World): number => { w.hero.resource = 100; run(w, press(slot), 40); return w.hero.cooldownMax[slot]!; };
    expect(ratio(both(Light.Sexton, wait(Slot.Guard)))).toBeCloseTo(CANDLES.sexton.cooldown);
    expect(ratio(both(Light.Sexton, wait(Slot.Evade)))).toBeCloseTo(1);
    expect(ratio(both(Light.Sexton, (w) => { w.hero.hp = 1; giveLife(w, 20); return w.hero.hp - 1; }))).toBeCloseTo(CANDLES.sexton.healing);
  });

  it('Lamplighter: the evade comes back in half the time', () => {
    const wait = (w: World): number => { run(w, press(Slot.Evade), 2); return w.hero.cooldownMax[Slot.Evade]!; };
    expect(ratio(both(Light.Lamplighter, wait))).toBeCloseTo(CANDLES.lamplighter.evade);
  });

  it('Almoner: twice the gold, and the dead last longer', () => {
    const gold = (w: World): number => { dropGold(w, 5, 5, 100); return w.loot.amount[w.loot.kind.findIndex((k, i) => w.loot.active[i] === 1 && k === LootKind.Gold)]!; };
    expect(ratio(both(Light.Almoner, gold))).toBeCloseTo(CANDLES.almoner.gold, 1);
    expect(ratio(waves(Light.Almoner, (w) => w.director.enemyHp))).toBeCloseTo(CANDLES.almoner.theirs);
  });
});

describe('the words on the cards', () => {
  it('every light has a name of its own, a gift and a price that fit on one line', () => {
    expect(CANDLE_WORDS).toHaveLength(LIGHT_COUNT);
    expect(new Set(CANDLE_WORDS.map((c) => c.name)).size).toBe(LIGHT_COUNT);
    for (const c of CANDLE_WORDS) for (const line of [c.gives, c.asks]) expect(line.length, line).toBeLessThan(36);
  });

  it('the numbers are those of the rules', () => {
    const said = (light: number): string => `${CANDLE_WORDS[light]!.gives} / ${CANDLE_WORDS[light]!.asks}`;
    expect(said(Light.Ferrywoman)).toBe('You walk 15% faster / The dead walk 12% faster');
    expect(said(Light.Sexton)).toBe('Skills return 20% sooner / Healing gives 25% less');
    expect(said(Light.Glassblower)).toBe('15% more critical strikes / Barriers hold 50% less');
    expect(CANDLES.hangman.elites).toBe(1);
  });
});
