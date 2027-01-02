import type { LevelDef, SpawnGroup, SpawnMember } from '@/contracts/level';
import { EnemyType, Tier } from '../../core/ids';
import { clamp } from '../../core/math';
import type { Plan } from '../dungeon-gen';
import { within } from './bells';

/** Taperlings written down for one pack; undervaults bring 1.4 times as many (DIRECTOR.crowd). Fewer are no swarm, and of more nobody finds the one that is about to strike. */
const SWARM = { least: 3, most: 8 } as const;

/**
 * The wax works of an undervault (docs/wax.md): wax stays on the floor of a chandlery, and who stands there is exchanged for
 * those who belong there. Each pack is paid out again at its price, `cost` by EnemyType, as far as eight small ones go. Elites,
 * champions and Votaries stay.
 * Halls, doors, packs and their places are those of the seed. So is the pack in whose hall a contract counts the dead: One Toll
 * has chosen that hall by the number of bodies.
 */
export function openWaxWorks(level: LevelDef, plan: Plan, cost: Readonly<Record<number, number>>): void {
  const works = plan.rooms.filter((r) => r.look === 'chandlery');
  if (works.length === 0) return;
  level.wax = works.map(({ x, z, hw, hd }) => [x - hw, z - hd, x + hw, z + hd] as const);
  const bell = level.bells?.[level.contract?.bell ?? -1];
  for (const room of works) {
    if (bell && within(room, bell.x, bell.z, 0)) continue;
    for (const pack of level.spawns) if (within(room, pack.x, pack.z, 0)) exchange(pack, cost);
  }
}

function exchange(pack: SpawnGroup, cost: Readonly<Record<number, number>>): void {
  const stays = ({ type, tier = Tier.Normal }: SpawnMember): boolean => tier !== Tier.Normal || type === EnemyType.Votary;
  const points = pack.members.filter((m) => !stays(m)).reduce((sum, m) => sum + cost[m.type]! * m.count, 0);
  if (points === 0) return;
  const count = clamp(Math.round(points / cost[EnemyType.Taperling]!), SWARM.least, SWARM.most);
  pack.members = [...pack.members.filter(stays), { type: EnemyType.Taperling, count }];
}
