import { describe, expect, it } from 'vitest';
import type { LevelDef, SpawnMember } from '@/contracts/level';
import { ContractKind, EnemyType, Tier } from '@/game/core/ids';
import { createWorld } from '@/game/sim/create';
import { generateDungeon } from '@/game/systems/dungeon-gen';
import { createStats } from '@/game/systems/stats';

const SEEDS = 120;
/** What a body costs the generator. */
const COST: Record<number, number> = { [EnemyType.Husk]: 1, [EnemyType.Votary]: 2, [EnemyType.Hauler]: 5, [EnemyType.Oathbound]: 1.4, [EnemyType.Taperling]: 0.7 };
interface Pair { seed: number; before: LevelDef; after: LevelDef }
const pairs = (contract?: number): Pair[] => Array.from({ length: SEEDS }, (_, n) => ({ seed: n, before: generateDungeon(n, n % 5, contract, false), after: generateDungeon(n, n % 5, contract) }));
const inside = (l: LevelDef, x: number, z: number): boolean => (l.wax ?? []).some(([x0, z0, x1, z1]) => x >= x0 && x <= x1 && z >= z0 && z <= z1);
const stays = ({ type, tier = Tier.Normal }: SpawnMember): boolean => tier !== Tier.Normal || type === EnemyType.Votary;
const points = (ms: readonly SpawnMember[]): number => ms.reduce((sum, m) => sum + COST[m.type]! * m.count, 0);

describe('the wax works of the undervaults', () => {
  const all = pairs();

  it('change who stands in a chandlery, and nothing else of the floor', () => {
    for (const { seed, before, after } of all) {
      const { wax, spawns, ...rest } = after;
      const { spawns: old, ...same } = before;
      expect(before.wax, `seed ${seed}`).toBeUndefined();
      expect(rest, `seed ${seed}`).toEqual(same);
      expect(spawns.map(({ members: _, ...pack }) => pack), `seed ${seed}`).toEqual(old.map(({ members: _, ...pack }) => pack));
      spawns.forEach((pack, n) => {
        if (!wax || !inside(after, pack.x, pack.z)) expect(pack.members, `seed ${seed} ${pack.id}`).toEqual(old[n]!.members);
      });
    }
    // Most floors have one.
    expect(all.filter(({ after }) => after.wax).length).toBeGreaterThan(SEEDS / 2);
  });

  it('are where the great candles stand', () => {
    for (const { seed, after } of all) for (const [x0, z0, x1, z1] of after.wax ?? []) {
      expect(after.props.some((p) => p.piece === 'candle_great' && p.x > x0 && p.x < x1 && p.z > z0 && p.z < z1), `seed ${seed}`).toBe(true);
    }
  });

  it('pay out three to eight Taperlings for what stood there, and keep elites, champions and Votaries', () => {
    let exchanged = 0;
    for (const { seed, before, after } of all) after.spawns.forEach((pack, n) => {
      const old = before.spawns[n]!.members;
      const small = pack.members.filter((m) => m.type === EnemyType.Taperling);
      if (small.length === 0) return;
      exchanged++;
      const name = `seed ${seed} ${pack.id}`;
      expect(small, name).toHaveLength(1);
      expect(small[0]!.tier ?? Tier.Normal, name).toBe(Tier.Normal);
      expect(pack.members.filter((m) => m !== small[0]), name).toEqual(old.filter(stays));
      const [price, paid] = [points(old.filter((m) => !stays(m))), small[0]!.count];
      expect(price, name).toBeGreaterThan(0);
      expect(paid, name).toBe(Math.min(8, Math.max(3, Math.round(price / COST[EnemyType.Taperling]!))));
    });
    expect(exchanged).toBeGreaterThan(SEEDS / 2);
  });

  it('leave the hall alone in which a contract counts the dead', () => {
    let counted = 0;
    for (const { seed, before, after } of pairs(ContractKind.Toll)) {
      const bell = after.bells?.[after.contract?.bell ?? -1];
      expect(after.contract, `seed ${seed}`).toEqual(before.contract);
      const room = bell && after.wax?.find(([x0, z0, x1, z1]) => bell.x >= x0 && bell.x <= x1 && bell.z >= z0 && bell.z <= z1);
      if (!room) continue;
      counted++;
      const [x0, z0, x1, z1] = room;
      after.spawns.forEach((pack, n) => {
        if (pack.x >= x0 && pack.x <= x1 && pack.z >= z0 && pack.z <= z1) expect(pack.members, `seed ${seed} ${pack.id}`).toEqual(before.spawns[n]!.members);
      });
    }
    expect(counted).toBeGreaterThan(0);
  }, 60_000);               // 240 floors with a contract on them: 8 s alone, 18 s on a busy machine

  it('switch the wax of the world on, and only they do', () => {
    const on = all.find(({ after }) => after.wax)!;
    expect(createWorld(on.after, createStats(), 1).wax.on).toBe(true);
    expect(createWorld(on.before, createStats(), 1).wax.on).toBe(false);
  });
});
