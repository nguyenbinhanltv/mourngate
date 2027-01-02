import type { EmberDef, LevelDef, WakingDef } from '@/contracts/level';
import { BreakableKind, EnemyType, Slot, Tier } from '../../core/ids';
import { ARENA_RIMS, DRESSING, LevelBuilder, candleNook, graveRow, kneelingRing, pillarBay, rubbleHeap } from './builder';

/**
 * The campaign level, three zones in one map (x right, z towards the camera):
 *
 *   treasury - ossuary - ALTAR == antechamber == SUNKEN CHOIR (boss)
 *                 |        |
 *           W chapel --- NAVE --- E chapel
 *                          |
 *                       stair --- vestry (safe)
 *                          |
 *                  DROWNED CLOISTER --- ringers' garth (elite)
 *                  hero, on the broken causeway
 */
const CLOISTER = 0;
const UNDERCROFT = 1;
const CHOIR = 2;

/** Yaw of a front that looks to the ... of the map. */
const SOUTH = 0;
const EAST = Math.PI / 2;
const WEST = -Math.PI / 2;
const NORTH = Math.PI;

const { Husk, Votary, Hauler, Oathbound } = EnemyType;
const { Urn, Crate, Barrel } = BreakableKind;

/** Centre and radius of the boss floor. */
const ARENA = { x: 43, z: -38, r: 13 } as const;
/** Outline of the ringers' garth, clockwise from the north-west. */
const GARTH = [19, 13, 29, 13, 34, 18, 34, 29, 29, 34, 21, 34, 16, 29, 16, 16] as const;

/**
 * What a hero who woke without his skills gets back, and from whom: the pack asks for the skill before he has read its name.
 * The husks climb out in a ring around him, those before the door stand close together, the oathbound keep away from him and
 * throw, the nave comes at him from the front and from afar at once, the first hauler takes long to fell. Measured with the
 * soft beginning (docs/first-ten-minutes.md): do not move the third one away from the throwers. Nobody gets past the altar.
 */
const EMBERS: readonly EmberDef[] = [
  { slot: Slot.Core, groups: ['well', 'graves', 'procession', 'threshold', 'eastwalk', 'garth', 'altar'] },
  { slot: Slot.Ultimate, groups: ['procession', 'altar'] },
  { slot: Slot.Tactical, groups: ['threshold', 'eastwalk', 'altar'] },
  { slot: Slot.Guard, groups: ['nave-south', 'altar'] },
  { slot: Slot.Swap, groups: ['nave-north', 'altar'] },
];

/**
 * With nothing but the basic skill eight husks cost a newcomer two thirds of his life, six cost a third. His own body lies
 * before the great door: the map leads him there without a word, and its strength reaches him with the pack that waits there.
 */
const WAKING: WakingDef = { group: 'causeway', bodies: 6, x: -12.6, z: 13.6, yaw: NORTH, bellX: -13, bellZ: 8.5 };

export function buildMourngate(): LevelDef {
  const b = new LevelBuilder(
    {
      id: 'mourngate',
      name: 'Mourngate',
      seed: 0x6d0a7e,
      zones: [
        { id: 'cloister', name: 'The Drowned Cloister', mood: 'snow' },
        { id: 'undercroft', name: 'The Undercroft', mood: 'crypt' },
        { id: 'choir', name: 'The Sunken Choir', mood: 'boss' },
      ],
    },
    -47, -56, 63, 51,
  );
  layFloors(b);
  raiseCloisterWalls(b);
  raiseUndercroftWalls(b);
  raiseChoirWalls(b);
  placeEncounters(b);
  dressCloister(b);
  dressGarth(b);
  dressStairAndVestry(b);
  dressNave(b);
  dressChapels(b);
  dressAltar(b);
  dressOssuary(b);
  dressAntechamber(b);
  dressArena(b);
  return { ...b.build(), embers: EMBERS, waking: WAKING };
}

// ---- structure --------------------------------------------------------------------------------------------------------

function layFloors(b: LevelBuilder): void {
  // Cloister yard with its collapsed south edge and the stub of the causeway.
  b.polygon([-27, 8, 12, 8, 12, 36, 9, 40, 3, 42, -2, 40, -8, 42, -14, 39.5, -19, 42, -23, 42, -23, 47, -29, 47, -29, 41.5, -32, 34, -32, 13], CLOISTER);
  b.rect(12, 20, 16, 24, CLOISTER);
  b.polygon(GARTH, CLOISTER);

  b.rect(-3, -8, 3, 8, UNDERCROFT);
  b.rect(3, -4, 15, 6, UNDERCROFT);
  b.rect(-7, -34, 7, -8, UNDERCROFT);
  b.rect(-21, -28, -7, -14, UNDERCROFT);
  b.rect(7, -28, 21, -14, UNDERCROFT);
  b.polygon([-6, -46, 6, -46, 10, -42, 10, -34, -10, -34, -10, -42], UNDERCROFT);
  b.rect(-14, -40, -10, -36, UNDERCROFT);
  b.rect(-28, -46, -14, -32, UNDERCROFT);
  b.rect(-20, -32, -16, -28, UNDERCROFT);
  b.polygon([-35, -46, -28, -46, -28, -34, -40, -34, -40, -41], UNDERCROFT);

  b.rect(10, -40, 16, -36, CHOIR);
  b.rect(16, -44, 28, -32, CHOIR);
  b.rect(28, -40, 31, -36, CHOIR);
  b.circle(ARENA.x, ARENA.z, ARENA.r, CHOIR);
  b.moat(ARENA.x, ARENA.z, ARENA.r + 7, CHOIR);
}

function raiseCloisterWalls(b: LevelBuilder): void {
  // North: facade with the sealed great door, and beside it the way down.
  b.wall(-32, 13, -27, 8, 'tall');
  b.wall(-27, 8, -20, 8, 'tall');
  b.prop('buttress', -19.6, 8.2);
  b.prop('facade', -13, 7.2);
  b.prop('buttress', -6.4, 8.2);
  b.wall(-6, 8, 6, 8, 'tall', [{ x: 0, z: 8, kind: 'gate' }]);
  b.wall(6, 8, 12, 8, 'ruin');
  b.prop('wall_corner', -27, 8);
  b.prop('wall_corner', -32, 13);
  b.prop('wall_corner', 12, 8);

  b.wall(12, 8, 12, 26, 'tall', [{ x: 12, z: 22, kind: 'broken' }]);
  b.wall(12, 26, 12, 36, 'ruin');
  b.wall(-32, 34, -32, 13, 'tall');

  // South: everything fell into the fog.
  const edge = [12, 36, 9, 40, 3, 42, -2, 40, -8, 42, -14, 39.5, -19, 42, -23, 42, -23, 47, -29, 47, -29, 41.5, -32, 34];
  for (let i = 0; i + 3 < edge.length; i += 2) b.wall(edge[i]!, edge[i + 1]!, edge[i + 2]!, edge[i + 3]!, 'drop');

  // Two arcades of the cloister walk.
  b.prop('pillar_slim', -27, 11.6);
  for (const [z, kind] of [[14, 'arch'], [18, 'arch'], [22, 'broken'], [30, 'broken']] as const) b.doorway(-27, z, EAST, kind);
  b.prop('pillar_slim', -27, 32.4);
  b.prop('pillar_slim', 7, 11.6);
  for (const [z, kind] of [[14, 'arch'], [18, 'broken'], [28, 'arch'], [32, 'broken']] as const) b.doorway(7, z, WEST, kind);

  // Ringers' garth behind the east wall.
  b.wall(12, 20, 16, 20, 'ruin');
  b.wall(16, 24, 12, 24, 'low');
  b.outline(GARTH, [
    {}, {}, {}, { style: 'drop' }, { style: 'drop' }, { style: 'low' }, { style: 'ruin', doors: [{ x: 16, z: 22, kind: 'gap' }] }, { style: 'ruin' },
  ]);
}

function raiseUndercroftWalls(b: LevelBuilder): void {
  // The last steps cross a chasm: from the end of the stair the whole nave lies open.
  b.wall(-3, 8, -3, -4, 'tall');
  b.wall(-3, -4, -3, -8, 'ledge');
  b.wall(3, -8, 3, -4, 'ledge');
  b.wall(3, -4, 3, 8, 'tall', [{ x: 3, z: 1, kind: 'arch' }]);
  b.prop('wall_corner', -3, -4);
  b.prop('wall_corner', 3, -4);
  b.chasm(-15, -12, -3, 4, UNDERCROFT);

  b.wall(3, -4, 15, -4, 'tall');
  b.wall(15, -4, 15, 6, 'tall');
  b.wall(15, 6, 3, 6, 'low');
  b.prop('wall_corner', 15, -4);

  b.wall(7, -8, 3, -8, 'ledge');
  b.wall(-3, -8, -7, -8, 'ledge');
  b.wall(-7, -8, -7, -34, 'tall', [{ x: -7, z: -21, kind: 'arch' }]);
  b.wall(7, -34, 7, -8, 'tall', [{ x: 7, z: -21, kind: 'arch' }]);

  b.wall(-21, -28, -7, -28, 'tall', [{ x: -18, z: -28, kind: 'broken' }]);
  b.wall(-7, -14, -21, -14, 'ledge');
  b.wall(-21, -14, -21, -28, 'tall');
  b.wall(7, -28, 21, -28, 'tall');
  b.wall(21, -28, 21, -14, 'tall');
  b.wall(21, -14, 7, -14, 'ledge');
  for (const [x, z] of [[-21, -28], [-21, -14], [21, -28], [21, -14], [-7, -28], [7, -28]] as const) b.prop('wall_corner', x, z);

  b.wall(-6, -46, 6, -46, 'tall');
  b.wall(6, -46, 10, -42, 'tall');
  b.wall(10, -42, 10, -34, 'tall', [{ x: 10, z: -38, kind: 'gate' }]);
  b.wall(10, -34, 7, -34, 'low');
  b.wall(-7, -34, -10, -34, 'low');
  b.wall(-10, -34, -10, -42, 'tall', [{ x: -10, z: -38, kind: 'arch' }]);
  b.wall(-10, -42, -6, -46, 'tall');
  for (const [x, z] of [[-6, -46], [6, -46], [10, -42], [-10, -42]] as const) b.prop('wall_corner', x, z);

  b.wall(-14, -40, -10, -40, 'tall');
  b.wall(-10, -36, -14, -36, 'low');

  b.wall(-28, -46, -14, -46, 'tall');
  b.wall(-14, -46, -14, -32, 'tall', [{ x: -14, z: -38, kind: 'arch' }]);
  b.wall(-14, -32, -28, -32, 'ledge', [{ x: -18, z: -32, kind: 'gap' }]);
  b.wall(-28, -32, -28, -46, 'tall', [{ x: -28, z: -39, kind: 'broken' }]);
  // Low, and no arch at the inner end: this passage lies between the camera and the ossuary, and nothing lights its near side.
  b.wall(-20, -28, -20, -32, 'low');
  b.wall(-16, -32, -16, -28, 'low');
  for (const [x, z] of [[-28, -46], [-14, -46]] as const) b.prop('wall_corner', x, z);

  b.wall(-35, -46, -28, -46, 'tall');
  b.wall(-28, -34, -40, -34, 'ledge');
  b.wall(-40, -34, -40, -41, 'tall');
  b.wall(-40, -41, -35, -46, 'tall');
  for (const [x, z] of [[-40, -41], [-35, -46]] as const) b.prop('wall_corner', x, z);
}

function raiseChoirWalls(b: LevelBuilder): void {
  b.wall(10, -40, 16, -40, 'tall');
  b.wall(16, -36, 10, -36, 'low');
  b.wall(16, -44, 28, -44, 'tall');
  b.wall(28, -44, 28, -32, 'tall', [{ x: 28, z: -38, kind: 'gate' }]);
  b.wall(28, -32, 16, -32, 'low');
  b.wall(16, -32, 16, -44, 'tall', [{ x: 16, z: -38, kind: 'broken' }]);
  for (const [x, z] of [[16, -44], [28, -44], [28, -32], [16, -32]] as const) b.prop('wall_corner', x, z);
  b.wall(28.6, -40, 30.6, -40, 'rail');
  b.wall(30.6, -36, 28.6, -36, 'rail');
}

// ---- encounters -------------------------------------------------------------------------------------------------------

function placeEncounters(b: LevelBuilder): void {
  b.heroSpawn(-26, 44.5, NORTH - 0.5);
  b.station('waypoint', -26, 38.2);
  b.lane([-26, 45, -25, 38, -19, 33, -7, 28.5, 0, 17, 0, -38, 43, -38], 1.6);
  b.lane([-3, 22, 24, 22], 1.6);
  b.lane([0, 1, 9, 1], 1.5);
  b.lane([-14, -21, 14, -21], 1.5);
  b.lane([-18, -21, -18, -38, 0, -38], 1.5);
  b.lane([-18, -39, -33.2, -39], 1.5);

  // Zone 1: husks alone, then with votaries, then soldiers at the way down.
  b.spawn('causeway', -18.5, 33, 'ambient', [{ type: Husk, count: 4 }], { trigger: 10 });
  b.spawn('well', -6, 28.5, 'ambush', [{ type: Husk, count: 6 }], { trigger: 7.5 });
  b.spawn('graves', -21, 19, 'ambush', [{ type: Husk, count: 5 }], { trigger: 7.5 });
  b.spawn('procession', -11.5, 15.8, 'ambient', [{ type: Husk, count: 4 }, { type: Votary, count: 2 }], { trigger: 10 });
  b.spawn('eastwalk', 1.5, 32.5, 'ambient', [{ type: Husk, count: 3 }, { type: Votary, count: 1 }], { trigger: 9 });
  b.spawn('threshold', 1, 14, 'ambient', [{ type: Oathbound, count: 3 }, { type: Votary, count: 1 }], { trigger: 10.5, spread: 3 });
  b.spawn('garth', 25, 23.5, 'ambient', [{ type: Oathbound, count: 1, tier: Tier.Elite }, { type: Husk, count: 5 }], { trigger: 10 });
  b.gate({ id: 'crypt', x: 0, z: 8, rotY: SOUTH, needs: ['procession', 'threshold'] });
  b.station('chest', 25, 14.9, SOUTH);

  // Zone 2: mixed groups, the first hauler, champions, an elite before the altar.
  b.spawn('nave-south', 0, -14, 'ambient', [{ type: Husk, count: 5 }, { type: Votary, count: 2 }], { trigger: 10.5, room: 4.5 });
  b.spawn('kneeling', -14, -19.6, 'ambush', [{ type: Husk, count: 7 }], { trigger: 6.5 });
  b.spawn('tallow', 13.6, -19.6, 'ambient', [{ type: Votary, count: 3 }, { type: Oathbound, count: 2 }], { trigger: 9.5 });
  b.spawn('nave-north', 0, -26.5, 'ambient', [{ type: Hauler, count: 1 }, { type: Husk, count: 4 }], { trigger: 10, room: 4.5 });
  b.spawn('ossuary', -20.5, -39, 'ambient', [{ type: Husk, count: 3, tier: Tier.Champion }, { type: Oathbound, count: 3 }, { type: Votary, count: 1 }], { trigger: 9 });
  b.spawn('treasury', -33.2, -39.6, 'ambush', [{ type: Oathbound, count: 2, tier: Tier.Champion }, { type: Husk, count: 3 }], { trigger: 4.5, spread: 2.6, room: 4.7 });
  b.spawn('altar', 0, -37.4, 'ambient', [{ type: Oathbound, count: 1, tier: Tier.Elite }, { type: Hauler, count: 1 }, { type: Oathbound, count: 4 }, { type: Votary, count: 1 }], { trigger: 9.5 });
  b.gate({ id: 'altar', x: 10, z: -38, rotY: WEST, needs: ['altar'] });
  b.station('waypoint', 6.4, -1.6);
  b.station('smith', 12.6, -2.2, SOUTH);
  b.station('stash', 9.6, -3, SOUTH);
  b.station('chest', -38.6, -39, EAST);
  b.station('shrine', 18.6, -25.8, SOUTH);

  // Zone 3.
  b.spawn('antechamber', 22, -38.2, 'ambient', [{ type: Hauler, count: 1, tier: Tier.Elite }, { type: Oathbound, count: 2, tier: Tier.Champion }, { type: Husk, count: 4 }, { type: Votary, count: 1 }], { trigger: 9.5, room: 4.5 });
  b.gate({ id: 'choir', x: 28, z: -38, rotY: WEST, needs: ['antechamber'], sealsForBoss: true });
  b.boss(ARENA.x, ARENA.z, ARENA.r);
  b.clearing(ARENA.x, ARENA.z, 11.4);
  b.station('exit', ARENA.x, ARENA.z - 10, SOUTH);
}

// ---- zone 1 -----------------------------------------------------------------------------------------------------------

function dressCloister(b: LevelBuilder): void {
  // The frozen well is the landmark on the way from the causeway to the gate.
  b.inlay('floor_medallion', -12, 25);
  b.prop('well', -12, 25, 0.3);
  b.lantern(-10.4, 26.2);
  b.moonshaft(-9, 27, 'snow');
  for (const [x, z, yaw] of [[-14.4, 26.4, 0.6], [-13.4, 22.6, 2.4], [-9.7, 23.2, -1.2]] as const) b.prop('snow_drift_a', x, z, yaw);
  b.prop('bones_pile', -13.8, 24.2, 0.8);

  // Great door: sealed with wax, the procession that carried a coffin to it never got in.
  b.candles(-13, 9.2, 4, true);
  b.candles(-14.6, 9.3, 3);
  b.candles(-11.4, 9.3, 3);
  b.candelabra(-15.8, 9.6);
  b.candelabra(-10.2, 9.6);
  b.prop('banner_wall', -16.9, 8.5, SOUTH, { y: 1.6 });
  b.prop('banner_wall', -9.1, 8.5, SOUTH, { y: 1.6 });
  b.prop('sarcophagus_open', -13.6, 10.9, 0.35);
  for (const [piece, x, z, yaw] of [
    ['corpse_a', -11.9, 11.2, 0.4], ['corpse_b', -15.4, 12, -0.6], ['corpse_a', -14.2, 13.1, 1.2], ['corpse_b', -11.7, 13.2, 2.6], ['corpse_a', -13.1, 15.6, 1.7],
    ['corpse_b', -10.4, 17.2, 0.5], ['corpse_a', -12.6, 19.2, 1.4], ['corpse_b', -9.4, 20.4, -0.7], ['corpse_a', -8.4, 23.8, 1.1],
  ] as const) b.prop(piece, x, z, yaw);
  b.prop('banner_field', -16.6, 14.2, 0.5);
  b.prop('banner_field', -6.6, 20.8, -0.35);
  b.prop('banner_field', -16.3, 21.8, 0.15);
  // Kerbs of the processional way show through the snow; its column stumps line it from the well to the door.
  for (let z = 12; z <= 22; z += 2) for (const x of [-15.2, -10.8]) if (z !== 16 && x + z !== 7.2) b.inlay('floor_border', x, z, EAST);
  b.prop('pillar_broken_b', -17.8, 11, 0.2);
  b.prop('pillar_broken_a', -7.4, 11.6, 0.7);
  b.prop('pillar_broken_b', -15, 27.3, 0.4);
  b.prop('pillar_broken_a', -8, 22, 0.1);
  b.lantern(-17.2, 13);

  // The way down: the only strong warm light of the yard.
  b.torch(-3.1, 8, SOUTH);
  b.torch(3.1, 8, SOUTH);
  b.brazier(-3.6, 10.6);
  b.brazier(5.1, 9.8);
  b.prop('stair_side', -2.4, 5.9);
  b.prop('stair_side', 2.4, 5.9);
  b.prop('statue_ringer', -5.1, 12.6, 0.5);
  b.prop('statue_headless', 10.7, 9.5, -0.5);
  for (const [x, z] of [[-1.6, 9], [1.9, 9.2]] as const) b.candles(x, z, 2);

  // North-west graves, where the second ambush climbs out.
  graveRow(b, -26, 11.4, 4);
  for (const [x, z] of [[-23.2, 16], [-20.8, 15.6], [-18.6, 16.4], [-22.4, 19.4], [-19.8, 19.8], [-23.6, 22.2], [-20.6, 22.8]] as const) b.prop('grave_mound', x, z, b.rng.range(-0.2, 0.2));
  graveRow(b, -24.8, 24.6, 4);
  b.prop('fence_iron', -15.9, 24.2, 0.1);
  b.prop('fence_bent', -17.9, 24.4, -0.15);
  b.prop('tree_dead_a', -16.7, 25.8, 1.1);
  b.prop('tree_dead_b', -26, 25.6, 0.2);
  b.lantern(-25.7, 20);

  // South-east graves behind bent fences.
  graveRow(b, -4.8, 35.6, 2);
  graveRow(b, -3.2, 38, 5, 1.8);
  b.prop('fence_post', -5.8, 34.2);
  b.prop('fence_bent', -5.7, 35.4, EAST + 0.1);
  b.prop('tree_dead_a', 6.6, 37.4, 2.2);
  // A column that fell towards the edge, drum by drum.
  b.prop('pillar_broken_a', -12.4, 34.2, 0.3);
  for (const [x, z, yaw] of [[-10.6, 35.8, 0.6], [-8.8, 37.6, 1.1], [-6.6, 39.2, 0.2]] as const) b.prop('pillar_drum', x, z, yaw);
  b.prop('rubble_l', -13.2, 39.2, 0.6);
  b.prop('statue_headless', 5, 24.8, -0.9);
  b.prop('pillar_drum', 3, 25.7, 0.4);
  b.prop('tree_dead_a', 1.8, 27.2, 2.6);
  b.lantern(5.4, 35.4);

  // Causeway and its landing.
  for (const z of [42.2, 44.2, 46.2]) {
    b.prop('railing_timber', -28.8, z, EAST);
    if (z !== 44.2) b.prop('railing_timber', -23.2, z, EAST);
  }
  b.lantern(-28.2, 40.6);
  b.lantern(-23.4, 40.8);
  b.prop('banner_field', -21.4, 38.2, 0.4);
  rubbleHeap(b, -30.2, 35.2);
  b.prop('corpse_b', -24.2, 42.6, 0.7);
  b.prop('fence_post', -22.4, 41.2);
  b.prop('statue_headless', -30.2, 38.4, 0.8);
  b.prop('pillar_broken_b', -21, 40.2, 0.2);

  // Cloister walks: drifts against the walls, broken bays, a few benches and pots.
  b.prop('pillar_broken_b', -30.4, 27.6);
  b.prop('pillar_drum', -26.4, 27.6, 0.4);
  rubbleHeap(b, -28.6, 26.4);
  b.torch(-32, 20, EAST);
  b.moonshaft(-24, 28, 'snow', { intensity: 40 });
  b.prop('sarcophagus', -31, 15.6, EAST);
  b.prop('sarcophagus', -31, 22.8, EAST);
  rubbleHeap(b, 9.8, 35.6);
  b.prop('sarcophagus', 11, 16, WEST);
  b.torch(12, 14, WEST);
  b.moonshaft(4, 29, 'snow', { intensity: 40 });
  b.prop('snow_drift_c', 10.9, 27.2, EAST);
  b.prop('snow_drift_c', -31.1, 30.4, EAST);
  b.prop('snow_drift_c', -24.6, 9, 0);
  b.prop('snow_drift_c', 6.8, 9.1, 0);

  b.breakableCluster(-30.3, 18.6, 4, 1.2, [Urn, Urn, Crate]);
  b.breakableCluster(10.6, 11.9, 4, 1.4, [Barrel, Crate, Urn]);
  b.breakableCluster(10.4, 30.2, 4, 1.4, [Urn, Barrel]);
  b.breakableCluster(-8.2, 10.4, 4, 1.2, [Urn]);
  b.breakableCluster(-20.4, 38.6, 3, 1.3, [Crate, Barrel]);

  // Silhouettes along the bottom of the frame.
  b.prop('statue_ringer', -11, 43.4, NORTH, { y: -1.8 });
  b.prop('cornice_broken', -3.4, 42.8, 0.2, { y: -0.7 });
  b.prop('finial', 5.8, 42.9, 0.3, { y: -0.4, scale: 1.4 });
  b.prop('cornice_broken', -17, 43.6, -0.25, { y: -0.9 });
  b.prop('tree_dead_b', 11.6, 40.4, 1.4, { y: -1.2 });
  b.prop('finial', -31.8, 40, 0, { y: -0.6, scale: 1.4 });
  // Piers of the causeway that no longer carry anything.
  b.prop('pillar', -33.2, 43.6, 0.3, { y: -3.4 });
  b.prop('pillar_broken_a', -19.6, 45.8, 0.8, { y: -1.5 });

  b.scatter(-32, 8, 12, 42, { pieces: [['rock_a', 1], ['rock_b', 3], ['rubble_m', 3], ['stump', 2], ['pillar_drum', 1]], count: 20, hug: 2.4 });
  b.scatter(-32, 8, 12, 42, { pieces: [['snow_drift_a', 4], ['snow_drift_c', 4], ['snow_drift_b', 3]], count: 34, hug: 1, scale: [0.7, 1.1] });
  b.scatter(-32, 8, 12, 47, { pieces: DRESSING.snow.litter, count: 66, scale: [0.75, 1.1] });
  b.fillGaps(-32, 8, 16, 47, DRESSING.snow.litter, 2.8);
}

function dressGarth(b: LevelBuilder): void {
  b.prop('statue_ringer', 21.4, 15.4, 0.35, { scale: 1.15 });
  b.prop('statue_ringer', 28.8, 15.4, -0.35, { scale: 1.15 });
  b.inlay('floor_medallion', 25, 23.5);
  b.moonshaft(25, 22, 'snow', { intensity: 80 });
  b.brazier(22.6, 17.6);
  b.brazier(27.4, 17.6);
  b.prop('tree_dead_a', 31.6, 20.2, 0.4);
  b.prop('tree_dead_b', 18.6, 30.4, 1.9);
  b.prop('banner_field', 18.3, 18.4, 0.4);
  graveRow(b, 21.4, 30, 5, 1.8);
  for (const [x, z] of [[32.2, 23.4], [32.2, 25.6], [31.8, 27.8]] as const) b.prop('cross_ring', x, z, WEST + 0.2);
  b.lantern(30.6, 29.8);
  kneelingRing(b, 25, 23.5, 3.4, 7);
  b.breakableCluster(18.2, 26.8, 4, 1.3, [Urn, Barrel]);
  b.breakableCluster(31.6, 17.8, 3, 1, [Urn]);
  b.prop('cornice_broken', 24, 35.6, 0.1, { y: -0.4 });
  b.prop('finial', 32.8, 32.6, 0, { y: -0.5, scale: 1.3 });
  b.scatter(16, 13, 34, 34, { pieces: [['headstone_a', 3], ['headstone_b', 3], ['rock_b', 2], ['rubble_m', 1]], count: 8, hug: 2.4 });
  b.scatter(16, 13, 34, 34, { pieces: DRESSING.snow.litter, count: 18, scale: [0.75, 1.1] });
}

// ---- zone 2 -----------------------------------------------------------------------------------------------------------

function dressStairAndVestry(b: LevelBuilder): void {
  for (let z = 5; z > -34; z -= 2) if (z !== -19) b.inlay(z === 5 || z === -17 || z === -21 ? 'rug_end' : 'rug_runner', 0, z, z === -21 || z === 5 ? NORTH : SOUTH);
  b.torch(-3, 4.4, EAST);
  b.torch(-3, -1.4, EAST);
  b.torch(3, 6, WEST);
  // Columns of a vault that fell away stand in the dark beside the stair.
  for (const [piece, x, z, y] of [['pillar', -6.6, -1.6, -4.4], ['pillar_broken_a', -10.4, 1.2, -2.4], ['pillar', -11.4, -5.4, -5], ['pillar_broken_a', 9.6, -6.2, -2.8]] as const) b.prop(piece, x, z, 0.4, { y });
  for (const [x, z] of [[-2.1, 1.4], [2.1, -2.4], [-2.1, -6.6]] as const) b.candles(x, z, 2);
  b.scatter(-3, -8, 3, 7, { pieces: DRESSING.crypt.litter, count: 9, hug: 1.2 });

  // The vestry: the one warm, tidy room.
  b.inlay('rug_round', 9.4, 1.4);
  b.torch(15, 1.6, WEST);
  b.torch(11.8, -4, SOUTH);
  b.candelabra(9.2, 4.9);
  b.candelabra(7.8, -3.1, false);
  b.prop('weapon_rack', 14.4, -0.6, WEST);
  b.prop('table', 11.6, 4.7, NORTH);
  b.prop('book_stand', 13.8, 3.4, WEST - 0.4);
  b.prop('sarcophagus', 5.6, 4.9, SOUTH);
  b.candles(11.2, -3, 2);
  b.torch(5.6, -4, SOUTH);
  b.prop('banner_wall', 14, -3.6, SOUTH, { y: 1.5 });
  b.breakableCluster(14, 4.4, 2, 0.8, [Barrel, Crate]);
  b.scatter(3, -4, 15, 6, { pieces: [['shard_wood_a', 2], ['shard_wood_b', 2], ['candles_a', 3], ['rubble_s', 1]], count: 9, hug: 1.4 });
}

function dressNave(b: LevelBuilder): void {
  // The braziers of this zone are the beacons of the second objective: nave, both chapels, altar.
  b.brazier(3.4, -9.7);
  // Six metre bays; the doors of the chapels take the fourth.
  for (const [z, broken, lit] of [[-10.4, 0, 0], [-16.6, 1, -1], [-25.4, 0, 1], [-31, 2, 0]] as const) {
    pillarBay(b, -5.75, z, -1, broken === 2, lit < 0);
    pillarBay(b, 5.75, z, 1, broken === 1, lit > 0);
  }
  // Pews shoved against the walls as a barricade that did not hold.
  for (const [x, z, yaw] of [[-5.7, -13.4, 1.5], [5.7, -13, -1.62], [-5.7, -28.2, 1.66], [5.7, -28, -1.5]] as const) b.prop('pew', x, z, yaw);
  b.prop('pew_broken', -5.5, -8.8, 0.1);
  b.prop('pew_broken', -5.6, -18.5, 0.2);

  b.torch(-7, -13.2, EAST);
  b.torch(7, -13.2, WEST);
  b.torch(-7, -28.2, EAST);
  b.torch(7, -28.2, WEST);
  b.moonshaft(0, -20, 'crypt');
  b.inlay('floor_medallion', 0, -19.5);
  for (let z = -9.5; z > -33; z -= 2) for (const x of [-4.2, 4.2]) b.inlay('floor_border', x, z, EAST);
  for (const [x, z] of [[-2.6, -11], [2.6, -15], [-2.7, -24.2], [2.5, -29.4], [-2.4, -31]] as const) b.inlay('floor_tomb', x, z);
  for (const [x, z, piece, yaw] of [[-3.1, -13.6, 'corpse_a', 0.8], [3.2, -16.8, 'corpse_b', 2.2], [2.3, -22.6, 'corpse_a', -0.6], [-2.8, -27.4, 'corpse_b', 1.4], [3.4, -31.2, 'corpse_a', 0.2]] as const) b.prop(piece, x, z, yaw);
  b.prop('chandelier_fallen', 4.1, -32.9, 0.4);
  b.light('candles', 4.1, 0.9, -32.9, { intensity: 12, radius: 6 });
  b.breakableCluster(-4.6, -33, 4, 1.1, [Urn, Urn, Crate]);
  b.breakableCluster(5.6, -14.4, 3, 0.8, [Urn]);
  b.prop('finial', -5, -6.7, 0, { y: -0.4 });
  b.prop('cornice_broken', 5.4, -6.4, 0.1, { y: -0.7 });
  b.scatter(-7, -34, 7, -8, { pieces: DRESSING.crypt.litter, count: 40 });
}

function dressChapels(b: LevelBuilder): void {
  // West: a choir of the dead kneels around the bell that fell on it.
  b.prop('bell_fallen', -13.4, -25.4, 0.5);
  b.brazier(-9.2, -23.8);
  b.light('candles', -13.4, 1.4, -23.8, { intensity: 24, radius: 5 });
  kneelingRing(b, -13.4, -25, 2.7, 11);
  b.inlay('rug_round', -13.6, -21.6);
  kneelingRing(b, -13.6, -21.6, 1.6, 5);
  b.moonshaft(-14, -22.5, 'crypt');
  b.torch(-21, -21, EAST);
  b.torch(-7, -16.4, WEST);
  b.candelabra(-9, -26.4, false);
  b.candelabra(-19.9, -26.6);
  b.candles(-13.4, -15.1, 4, true);
  b.prop('statue_ringer', -19.7, -16.2, EAST);
  b.prop('sarcophagus', -8.4, -17.2, WEST);
  b.prop('pew_broken', -10.4, -14.9, 0.1);
  b.prop('pew', -17.5, -14.9, NORTH);
  b.prop('cage_hanging', -20, -25);
  b.inlay('floor_grate', -16.6, -18);
  b.breakableCluster(-8.4, -15.2, 3, 0.9, [Urn]);
  b.breakableCluster(-20, -24, 3, 1.4, [Urn, Barrel]);
  b.prop('cornice_broken', -14, -12.6, 0, { y: -0.7 });
  b.scatter(-21, -28, -7, -14, { pieces: [['pillar_drum', 1], ['rubble_m', 3], ['book_stand', 1], ['pew_broken', 1]], count: 4, hug: 1.6 });
  b.scatter(-21, -28, -7, -14, { pieces: DRESSING.crypt.litter, count: 18 });

  // East: the tallow altar of the votaries.
  b.prop('altar', 13.6, -26.6);
  b.brazier(9.2, -23.8);
  b.candles(13.6, -25.5, 4, true);
  b.candles(12.2, -25.6, 2);
  b.candles(15, -25.4, 3);
  b.candelabra(11.4, -26.6, false);
  b.candelabra(15.9, -26.6, false);
  b.prop('statue_headless', 9.4, -26, 0.5);
  b.inlay('rug_round', 13.6, -23);
  b.moonshaft(13.6, -21, 'crypt', { intensity: 45 });
  b.torch(21, -18, WEST);
  b.torch(21, -23.6, WEST);
  b.torch(7, -16.4, EAST);
  b.candles(13.7, -15.1, 4, true);
  b.prop('banner_wall', 11.2, -27.6, SOUTH, { y: 1.5 });
  b.prop('banner_wall', 16, -27.6, SOUTH, { y: 1.5 });
  b.prop('sarcophagus', 19.8, -21.6, WEST);
  b.prop('book_stand', 19.6, -19.2, WEST);
  b.prop('pew', 10.8, -14.9, NORTH + 0.06);
  b.prop('pew', 16.6, -14.8, NORTH);
  b.prop('table', 19.6, -15.4, NORTH + 0.2);
  b.breakableCluster(19.6, -17.2, 3, 0.9, [Crate, Barrel]);
  b.breakableCluster(8.6, -16, 3, 0.9, [Urn]);
  b.prop('finial', 18, -12.7, 0, { y: -0.3 });
  b.scatter(7, -28, 21, -14, { pieces: [['pillar_drum', 1], ['rubble_m', 2], ['pew_broken', 2]], count: 3, hug: 1.6 });
  b.scatter(7, -28, 21, -14, { pieces: [['candles_a', 5], ['candles_b', 4], ...DRESSING.crypt.litter], count: 26 });
}

function dressAltar(b: LevelBuilder): void {
  b.prop('dais', 0, -43.3, SOUTH, { block: true });
  b.prop('altar', 0, -43.8, SOUTH, { y: 0.45 });
  b.candles(-1.9, -41.2, 3);
  b.candles(2, -41.2, 3);
  b.prop('organ_pipes', -4.6, -44.6, 0.3);
  b.prop('organ_pipes', 4.6, -44.6, -0.3);
  b.moonshaft(0, -41.6, 'crypt', { intensity: 90 });
  b.candelabra(-3.4, -42);
  b.candelabra(3.4, -42);
  b.prop('statue_ringer', -8.1, -41.6, 0.7);
  b.prop('statue_ringer', 8.1, -41.6, -0.7);
  // Stumps of the chancel piers frame the view from the nave; torches point to the gate in the east.
  b.prop('pillar_broken_b', -7.6, -33.6, 0.3);
  b.prop('pillar_broken_b', 7.6, -33.6, 1.1);
  b.torch(10, -35.3, WEST);
  b.torch(10, -40.8, WEST);
  b.torch(-10, -41, EAST);
  b.brazier(-8.5, -35.5);
  for (const z of [-34.6, -40.2]) for (const x of [-2, 0, 2]) b.inlay('floor_border', x, z);
  for (const x of [-4, 4]) b.inlay('floor_tomb', x, -37.4);
  b.prop('corpse_a', -2.8, -39.8, 1.2);
  b.prop('corpse_b', 2.6, -39.9, 2);
  b.breakableCluster(5.9, -42.4, 3, 1.1, [Urn]);
  b.scatter(-10, -46, 10, -34, { pieces: [['rubble_m', 2], ['pew_broken', 1]], count: 3, hug: 1.5 });
  b.scatter(-10, -46, 10, -34, { pieces: DRESSING.crypt.litter, count: 26 });
}

function dressOssuary(b: LevelBuilder): void {
  b.torch(-12, -40, SOUTH);
  for (const x of [-26.2, -23, -19.6]) b.prop(x === -23 ? 'sarcophagus_open' : 'sarcophagus', x, -44.7, SOUTH + b.rng.range(-0.05, 0.05));
  b.prop('sarcophagus', -26.6, -34.2, EAST);
  b.prop('statue_headless', -15.5, -42.3, WEST);
  b.prop('cage_hanging', -26.8, -42);
  b.prop('cage_hanging', -15.2, -33.4);
  b.moonshaft(-21, -39.5, 'crypt');
  b.torch(-24.6, -46, SOUTH);
  b.torch(-18, -46, SOUTH);
  candleNook(b, -26.8, -35.9);
  b.candelabra(-21.8, -33.1);
  b.candelabra(-15.3, -35.2);
  b.inlay('floor_medallion', -21, -39);
  // The carpet of the altar runs on through the passage.
  b.inlay('rug_end', -17.1, -38, EAST);
  for (const x of [-15.1, -13.1]) b.inlay('rug_runner', x, -38, EAST);
  b.inlay('rug_end', -11.1, -38, WEST);
  for (const [x, z] of [[-25, -37.4], [-24.4, -42.6], [-17, -42], [-16.4, -35.2], [-22, -43.2], [-20, -33.4]] as const) b.prop('bones_pile', x, z, b.rng.range(-3, 3), { scale: b.rng.range(1, 1.5) });
  // Pots bar the way to the treasury until they are smashed.
  for (const [kind, z] of [[Urn, -40.1], [Crate, -39.35], [Barrel, -38.6], [Urn, -37.9]] as const) b.breakable(kind, -28, z, true);
  b.breakableCluster(-16.4, -44.6, 3, 1.1, [Urn]);
  b.breakableCluster(-24.6, -33.3, 3, 1.2, [Urn]);
  b.prop('cornice_broken', -24, -30.4, 0.15, { y: -0.7 });
  b.scatter(-28, -46, -14, -32, { pieces: [['bones_pile', 6], ['rubble_s', 3], ['corpse_a', 1], ['shard_urn_a', 2], ['shard_urn_b', 2], ['candles_a', 1]], count: 34 });
  b.scatter(-28, -46, -14, -32, { pieces: [['rubble_m', 3], ['pillar_drum', 1], ['headstone_b', 2]], count: 4, hug: 1.6 });
  b.scatter(-20, -32, -16, -28, { pieces: DRESSING.crypt.litter, count: 5, hug: 1.2 });
  b.scatter(-14, -40, -10, -36, { pieces: DRESSING.crypt.litter, count: 4, hug: 1.2 });

  b.candelabra(-38.7, -41, false);
  b.candelabra(-39.1, -35, false);
  b.torch(-37.5, -43.5, Math.PI / 4);
  b.torch(-40, -36.6, EAST);
  b.torch(-28, -36.2, WEST);
  b.inlay('rug_round', -33.6, -39.4);
  b.prop('weapon_rack', -32.6, -45.2, SOUTH);
  b.prop('table', -36.8, -35, NORTH);
  b.breakableCluster(-29.3, -35.2, 5, 1.4, [Urn, Crate, Barrel]);
  b.breakableCluster(-29.4, -44.7, 3, 1, [Urn, Barrel]);
  b.scatter(-40, -46, -28, -34, { pieces: DRESSING.crypt.litter, count: 18 });
}

// ---- zone 3 -----------------------------------------------------------------------------------------------------------

function dressAntechamber(b: LevelBuilder): void {
  b.light('crystal', 13, 2.6, -39.2);
  b.scatter(10, -40, 16, -36, { pieces: DRESSING.boss.litter, count: 7, hug: 1.3 });
  b.prop('statue_ringer', 18, -42.4, 0.5);
  b.prop('statue_ringer', 26, -42.4, -0.5);
  b.prop('banner_wall', 22, -43.6, SOUTH, { y: 1.5 });
  b.moonshaft(21, -38, 'boss', { radius: 10 });
  // The gate to the choir is the only warm thing here.
  b.torch(28, -35.6, WEST);
  b.torch(28, -40.4, WEST);
  b.brazier(26.6, -33.6);
  b.candelabra(20.2, -43.2);
  b.prop('sarcophagus_open', 18.4, -33.1, NORTH - 0.05);
  b.inlay('floor_medallion', 22, -38);
  for (const [x, z] of [[17, -35.2], [27, -35.2], [17, -41], [27, -41]] as const) b.prop('pillar_slim', x, z);
  b.breakableCluster(24.4, -43, 3, 0.9, [Urn, Barrel]);
  b.breakableCluster(24, -33.1, 3, 1, [Urn]);
  b.prop('finial', 19, -30.8, 0, { y: -0.4 });
  b.prop('cornice_broken', 25, -30.6, -0.1, { y: -0.7 });
  b.scatter(16, -44, 28, -32, { pieces: DRESSING.boss.litter, count: 26 });
}

function dressArena(b: LevelBuilder): void {
  const { x, z, r } = ARENA;
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6;
    b.inlay(i % 2 ? 'arena_wedge_b' : 'arena_wedge_a', x, z, a);
    // The west segment is the way in.
    if (i !== 9) b.prop(ARENA_RIMS[i % 3]!, x + Math.sin(a) * (r + 0.7), z + Math.cos(a) * (r + 0.7), a);
  }
  b.inlay('arena_center', x, z);

  // The drowned choir stands in the water around the floor; the organ closes the north.
  for (const deg of [150, 165, 195, 210]) {
    const a = (deg * Math.PI) / 180;
    b.prop('organ_pipes', x + Math.sin(a) * 17, z + Math.cos(a) * 17, a + Math.PI, { y: -0.6, scale: 1.25 });
  }
  b.prop('facade', x, z - 18.6, SOUTH, { y: -2 });
  for (const deg of [100, 122, 238, 297, 318]) {
    const a = (deg * Math.PI) / 180;
    b.prop(deg % 4 ? 'statue_ringer' : 'statue_headless', x + Math.sin(a) * 16.2, z + Math.cos(a) * 16.2, a + Math.PI, { y: -0.9, scale: 1.2 });
  }
  for (const deg of [-52, -31, -8, 17, 38, 60]) {
    const a = (deg * Math.PI) / 180;
    b.prop(deg % 2 ? 'cornice_broken' : 'statue_headless', x + Math.sin(a) * 16.4, z + Math.cos(a) * 16.4, a, { y: -1.6 });
  }
  b.moonshaft(x, z, 'boss', { intensity: 110, radius: 15 });
  for (const deg of [135, 180, 225]) {
    const a = (deg * Math.PI) / 180;
    b.light('crystal', x + Math.sin(a) * 14.4, 1.4, z + Math.cos(a) * 14.4);
  }
  for (const deg of [50, 130, 310, 230]) {
    const a = (deg * Math.PI) / 180;
    b.brazier(x + Math.sin(a) * 12.2, z + Math.cos(a) * 12.2);
    b.candles(x + Math.sin(a + 0.09) * 12.2, z + Math.cos(a + 0.09) * 12.2, 3);
  }
  // Litter stays on the outer ring: the telegraphs need a clean floor.
  for (let i = 0; i < 44; i++) {
    const a = b.rng.range(-Math.PI, Math.PI);
    const d = b.rng.range(9.4, 12.6);
    b.tryProp(b.rng.pick(['bones_pile', 'rubble_s', 'corpse_a', 'corpse_b', 'roots', 'candles_b', 'rubble_s'] as const), x + Math.sin(a) * d, z + Math.cos(a) * d, b.rng.range(-3, 3));
  }
  b.scatter(28, -39, 31, -35, { pieces: DRESSING.boss.litter, count: 3, hug: 1.2 });
}
