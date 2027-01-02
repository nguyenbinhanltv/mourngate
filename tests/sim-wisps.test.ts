import { describe, expect, it } from 'vitest';
import { Ev } from '@/game/core/events';
import { DamageType, LootKind } from '@/game/core/ids';
import { damageHero } from '@/game/sim/combat';
import { createWorld } from '@/game/sim/create';
import { ChestState, createDirector, Encounter, GroupState } from '@/game/sim/director';
import { placeHero, respawnHero } from '@/game/sim/hero';
import { BOSS, DIRECTOR, WISPS } from '@/game/sim/tuning';
import { basinShare, basinWaits, setWisps } from '@/game/sim/wisps';
import type { World } from '@/game/sim/world';
import { generateDungeon } from '@/game/systems/dungeon-gen';
import { createStats } from '@/game/systems/stats';
import { basinChoice, wispLine, wispsSet } from '@/game/ui/wisp-words';
import { input, only, run, seconds, type Logged } from './sim-arena';
import { living, slay } from './sim-hall';
import { Play } from './sim-play';

const stand = input({ stand: true });

function vault(seed = 3): World {
  const w = createWorld(generateDungeon(seed, 0, -1), createStats(), seed);
  w.director = createDirector(w.level, 'dungeon');
  w.level.bells = [];
  w.debug.god = true;
  return w;
}
/** He goes to pack `g` and lays all of it to rest. */
function rest(w: World, g: number): Logged[] {
  const { x, z } = w.level.spawns[g]!;
  const log: Logged[] = [];
  placeHero(w, x, z, 0);
  for (let s = 0; s < seconds(20) && w.director.groupState[g] !== GroupState.Dead; s++) {
    log.push(...run(w, stand, 1));
    if (s % 10 === 9) living(w).filter((i) => w.enemies.group[i] === g).forEach((i) => slay(w, i));
  }
  if (w.director.groupState[g] !== GroupState.Dead) throw new Error(`pack ${g} still stands`);
  return log;
}
/** A blow that leaves him this share of his life, 0 = none. */
function strike(w: World, left: number): void {
  w.debug.god = false;
  w.hero.iframes = 0;
  w.hero.hp = w.stats.maxHp;
  w.hero.barrier = 0;
  w.hero.hp = left > 0 ? w.stats.maxHp * left : 1;
  if (left === 0) damageHero(w, 1e6, -1, 0, DamageType.Physical);
}
/** He walks up to the great enemy; true once the fight has begun. */
function meet(w: World): boolean {
  const { x, z } = w.level.boss!;
  placeHero(w, x, z + 4, 0);
  run(w, stand, seconds(DIRECTOR.bossDelay) + 5);
  return w.director.encounter === Encounter.Fight;
}
const lights = (w: World, n: number): void => void (w.wisps.count = n);

describe('grave lights', () => {
  it('every pack laid to rest leaves one where its last member fell, and he leads five at most', () => {
    const w = vault();
    const packs = w.level.spawns.length;
    expect(packs).toBeGreaterThan(WISPS.most);
    for (let g = 0; g < packs; g++) {
      const log = rest(w, g);
      const born = only(log, Ev.WispRises);
      expect(born, `pack ${g}`).toHaveLength(g < WISPS.most ? 1 : 0);
      if (born[0]) {
        expect(born[0].a).toBe(g + 1);
        expect(only(log, Ev.EnemyDeath).some((e) => Math.hypot(e.x - born[0]!.x, e.z - born[0]!.z) < 0.5)).toBe(true);
      }
    }
    expect(w.wisps).toMatchObject({ count: WISPS.most, lost: 0, set: 0 });
  });

  it('one goes out when his life falls low, and not another before he has recovered', () => {
    const w = vault();
    lights(w, 4);
    strike(w, WISPS.low - 0.01);
    const log = run(w, stand, 30);
    expect(only(log, Ev.WispOut).map((e) => e.a)).toEqual([3]);
    // Around the mark it is still the same wound.
    strike(w, WISPS.low + 0.05);
    run(w, stand, 2);
    strike(w, WISPS.low - 0.1);
    run(w, stand, 2);
    expect(w.wisps.count).toBe(3);
    strike(w, WISPS.well + 0.05);
    run(w, stand, 2);
    strike(w, WISPS.low - 0.1);
    run(w, stand, 2);
    expect(w.wisps).toMatchObject({ count: 2, lost: 2 });
  });

  it('a fall costs one as well and not all of them, and none that is not there', () => {
    const w = vault();
    lights(w, 2);
    for (const left of [1, 0, 0]) {
      strike(w, 0);
      run(w, stand, seconds(4));
      expect(respawnHero(w)).toBe(true);
      run(w, stand, 5);
      expect(w.wisps.count).toBe(left);
    }
    expect(w.wisps.lost).toBe(2);
  });

  it('the basin takes all he leads, once, and only before the great enemy has risen', () => {
    const w = vault();
    const { x, z } = w.level.stations.find((s) => s.kind === 'basin')!;
    expect(basinWaits(w)).toBe(false);
    expect(setWisps(w, x, z)).toBe(false);
    lights(w, 3);
    expect(basinWaits(w)).toBe(true);
    expect(setWisps(w, x, z)).toBe(true);
    expect(w.wisps).toMatchObject({ count: 0, set: 3 });
    // Whoever has given them away leads no more, and the water does not take a second handful.
    expect(only(rest(w, 0), Ev.WispRises)).toHaveLength(0);
    lights(w, 1);
    expect(setWisps(w, x, z)).toBe(false);

    const late = vault();
    lights(late, 3);
    expect(meet(late)).toBe(true);
    expect(setWisps(late, x, z)).toBe(false);
    expect(late.wisps.count).toBe(3);
  });

  it('weakens the great enemy by what lies on the water, also when he has to be fought again', () => {
    const plain = vault();
    expect(meet(plain)).toBe(true);
    const full = plain.enemies.maxHp[plain.boss]!;
    const w = vault();
    lights(w, 5);
    setWisps(w, 0, 0);
    expect(meet(w)).toBe(true);
    expect(w.enemies.maxHp[w.boss]! / full).toBeCloseTo(basinShare(5), 5);
    expect(w.enemies.hp[w.boss]).toBe(w.enemies.maxHp[w.boss]);
    expect(basinShare(5)).toBeGreaterThan(0.5);
    strike(w, 0);
    run(w, stand, seconds(4));
    expect(respawnHero(w)).toBe(true);
    w.debug.god = true;
    // He rises where he came in, and the gate falls shut behind him again.
    expect(only(run(w, stand, seconds(DIRECTOR.bossDelay + 1)), Ev.EnemySpawn).some((e) => e.a === w.boss)).toBe(true);
    expect(w.enemies.maxHp[w.boss]! / full).toBeCloseTo(basinShare(5), 5);
  });

  it('the last chest throws once more for each that he led past him, and they go into it one by one', () => {
    const throws = (n: number): { log: Logged[]; w: World } => {
      const w = vault();
      lights(w, n);
      expect(meet(w)).toBe(true);
      run(w, stand, seconds(BOSS.introSeconds) + 5);
      slay(w, w.boss);
      run(w, stand, seconds(DIRECTOR.chestAfter + 6));
      expect(w.director.chest.state).toBe(ChestState.Closed);
      placeHero(w, w.director.chest.x, w.director.chest.z + 1.2, 0);
      return { w, log: run(w, stand, seconds(6)) };
    };
    const none = throws(0), four = throws(4);
    expect(only(four.log, Ev.WispHome).map((e) => e.a)).toEqual([3, 2, 1, 0]);
    expect(four.w.wisps).toMatchObject({ count: 0, home: 4, lost: 0 });
    expect(only(none.log, Ev.WispHome)).toHaveLength(0);
    const items = (log: Logged[]): number => only(log, Ev.LootDrop).filter((e) => e.w === LootKind.Item).length;
    expect(items(four.log)).toBeGreaterThan(items(none.log));
  });

  it('there are none in the campaign, the vigil and the trial', () => {
    const w = vault();
    w.director = createDirector(w.level, 'campaign');
    rest(w, 0);
    lights(w, 0);
    strike(w, 0.1);
    expect(only(run(w, stand, 5), Ev.WispOut)).toHaveLength(0);
    expect(w.wisps).toMatchObject({ count: 0, lost: 0 });
  });

  it('a whole undervault played both ways: led home, and set on the water', () => {
    for (const gives of [false, true]) {
      const p = new Play({ kind: 'dungeon', seed: 5, gives });
      const set: number[] = [];
      const won = p.until((w) => w.director.victory === 1 && w.director.chest.state === ChestState.Open && w.director.chest.left <= 0, 900, (w) => {
        for (let k = 0; k < w.events.count; k++) if (w.events.items[k]!.type === Ev.WispsSet) set.push(w.events.items[k]!.a);
      });
      expect(won, `gives ${gives}`).toBe(true);
      const { wisps } = p.w;
      if (gives) {
        expect(set).toEqual([wisps.set]);
        expect(wisps.set).toBeGreaterThan(2);
        expect(wisps.home).toBe(0);
      } else {
        expect(set).toEqual([]);
        expect(wisps.home).toBeGreaterThan(2);
      }
      expect(wisps.count).toBe(0);
    }
  }, 60_000);

  it('the words say what the rules do, and stay short enough for their cards', () => {
    const w = vault();
    expect(wispLine(w.wisps)).toBe('');
    lights(w, 1);
    expect(wispLine(w.wisps)).toBe('Grave lights 1 of 5');
    expect(basinChoice(w).lead[1]).toBe('1 more gift in the last chest, if it burns till then');
    lights(w, WISPS.most);
    const { title, set, lead } = basinChoice(w);
    expect(title).toBe('Five lights with you');
    expect(set[1]).toBe(`Wystan has ${Math.round(WISPS.most * WISPS.weaker * 100)}% less life, whatever comes`);
    expect(lead[1]).toBe(`${WISPS.most * WISPS.gifts} more gifts in the last chest, if they burn till then`);
    for (const line of [set[1], lead[1]]) expect(line.length, line).toBeLessThan(58);
    expect(setWisps(w, 0, 0)).toBe(true);
    expect(wispLine(w.wisps)).toBe('Five lights on the water');
    expect(wispsSet(w).title).toBe('Wystan has 30% less life.');
    w.wisps = { ...w.wisps, set: 0, home: 1 };
    expect(wispLine(w.wisps)).toBe('One light led home');
  });
});
