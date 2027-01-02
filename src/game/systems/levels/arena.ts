import type { LevelDef, ZoneMood } from '@/contracts/level';
import { BreakableKind } from '../../core/ids';
import { ARENA_RIMS, DRESSING, LevelBuilder, candleNook, graveRow, pillarBay, regularOutline, rubbleHeap, type Side } from './builder';

/** Free floor radius; the outer two metres hold the dressing. */
const RADIUS = 14;
const SIDES = 16;
/** Where waves and bosses come in, on the ring between the fight and the dressing. */
const ENTRY_RADIUS = 10;

const ARENA_NAMES: Readonly<Record<ZoneMood, string>> = { snow: 'The Frozen Ring', crypt: 'The Mourners\' Rotunda', boss: 'The Black Font' };

export interface ArenaOptions {
  /** Boss rush: sets LevelDef.boss at the centre. Wave survival leaves it null. */
  boss?: boolean;
  seed?: number;
}

/**
 * One round room for wave survival and boss rush. `spawns` holds four anchors without members (entry-n, -e, -s, -w):
 * the mode decides what comes out of them.
 */
export function buildArena(mood: ZoneMood, { boss = false, seed = 7 }: ArenaOptions = {}): LevelDef {
  const b = new LevelBuilder({ id: `arena-${mood}`, name: ARENA_NAMES[mood], seed, zones: [{ id: 'arena', name: ARENA_NAMES[mood], mood }] }, -24, -26, 24, 24);
  if (mood === 'boss') b.circle(0, 0, RADIUS, 0);
  else b.polygon(regularOutline(0, 0, RADIUS, SIDES), 0);

  b.heroSpawn(0, 6, Math.PI);
  b.clearing(0, 0, 11.2);
  if (boss) b.boss(0, 0, RADIUS - 1);
  ENTRIES.forEach(([id, x, z]) => b.spawn(id, x * ENTRY_RADIUS, z * ENTRY_RADIUS, 'ambush', [], { trigger: 0, spread: 2.5, room: 1.5 }));
  b.station('exit', 0, -11.6);

  DRESS[mood](b);
  b.scatter(-RADIUS, -RADIUS, RADIUS, RADIUS, { pieces: DRESSING[mood].standing, count: 10, hug: 2 });
  b.scatter(-RADIUS, -RADIUS, RADIUS, RADIUS, { pieces: DRESSING[mood].litter, count: 52 });
  return b.build();
}

const ENTRIES = [['entry-n', 0, -1], ['entry-e', 1, 0], ['entry-s', 0, 1], ['entry-w', -1, 0]] as const;

/** Point on a circle; 0 degrees is north, clockwise on the map. */
export const polar = (deg: number, r: number): [x: number, z: number] => [Math.sin((deg * Math.PI) / 180) * r, -Math.cos((deg * Math.PI) / 180) * r];
/** Yaw that looks from that point to the centre. */
export const inward = (deg: number): number => (-deg * Math.PI) / 180;

function potClusters(b: LevelBuilder, degrees: readonly number[]): void {
  for (const deg of degrees) b.breakableCluster(...polar(deg, 12), 3, 1.1, [BreakableKind.Urn, BreakableKind.Barrel, BreakableKind.Crate]);
}

const DRESS: Readonly<Record<ZoneMood, (b: LevelBuilder) => void>> = {
  snow(b) {
    // Half a ruined cloister to the north, a drop into fog on the camera side.
    const sides: Side[] = Array.from({ length: SIDES }, (_, i) => ({ style: i >= 5 && i <= 11 ? 'drop' : i % 3 === 0 ? 'tall' : 'ruin' }));
    b.outline(regularOutline(0, 0, RADIUS, SIDES), sides);
    b.inlay('floor_medallion', 0, 0);
    for (const deg of [-40, 40]) b.brazier(...polar(deg, 12));
    for (const deg of [-100, 100, 150, 210]) b.lantern(...polar(deg, 12.4));
    b.moonshaft(0, 0, 'snow', { intensity: 110, radius: 14 });
    b.prop('tree_dead_a', ...polar(-66, 12.3), 0.4);
    b.prop('tree_dead_b', ...polar(118, 12.2), 1.2);
    b.prop('statue_ringer', ...polar(-20, 12.4), inward(-20));
    b.prop('statue_headless', ...polar(20, 12.4), inward(20));
    b.prop('banner_field', ...polar(76, 12.4), 0.3);
    b.prop('banner_field', ...polar(-84, 12.4), -0.3);
    graveRow(b, -10.4, 7.2, 1);
    graveRow(b, 9, 8, 1);
    rubbleHeap(b, ...polar(60, 12.2));
    potClusters(b, [-52, 88, 135, 226]);
    b.scatter(-RADIUS, -RADIUS, RADIUS, RADIUS, { pieces: [['snow_drift_a', 3], ['snow_drift_c', 4]], count: 14, hug: 1, scale: [0.7, 1.1] });
    for (const deg of [160, 196]) b.prop('cornice_broken', ...polar(deg, 16), inward(deg), { y: -0.8 });
  },
  crypt(b) {
    b.outline(regularOutline(0, 0, RADIUS, SIDES));
    b.inlay('floor_medallion', 0, 0);
    for (const deg of [-67.5, -45, 45, 67.5]) {
      const [x, z] = polar(deg, 12.6);
      pillarBay(b, x, z, deg < 0 ? -1 : 1, false, Math.abs(deg) > 50);
    }
    // One flame every five to seven metres of wall, two at the exit.
    for (const x of [-2.2, 2.2]) b.torch(x, -RADIUS, 0);
    for (const deg of [-34, 34]) b.candles(...polar(deg, 12.4), 4, true);
    for (const deg of [-90, 90]) b.brazier(...polar(deg, 12.4));
    for (const deg of [128, 154, 180, 206, 232]) candleNook(b, ...polar(deg, 12.4));
    b.moonshaft(0, 0, 'crypt', { intensity: 110, radius: 14 });
    b.prop('statue_ringer', ...polar(-22.5, 12.6), inward(-22.5));
    b.prop('statue_ringer', ...polar(22.5, 12.6), inward(22.5));
    b.prop('sarcophagus', ...polar(110, 12.3), inward(110));
    b.prop('sarcophagus_open', ...polar(-110, 12), inward(-110));
    for (const [deg, r] of [[30, 6], [150, 6.4], [210, 6], [330, 6.4]] as const) b.inlay('floor_tomb', ...polar(deg, r), inward(deg));
    potClusters(b, [-56, 56, 146, 214]);
    for (const deg of [160, 196]) b.prop('finial', ...polar(deg, 15.6), 0, { y: -0.4 });
  },
  boss(b) {
    b.moat(0, 0, RADIUS + 7, 0);
    for (let i = 0; i < 12; i++) {
      const deg = i * 30;
      // The kit wedge has a 13 m radius; the last metre is under the rim.
      b.prop(i % 2 ? 'arena_wedge_b' : 'arena_wedge_a', 0, 0, (deg * Math.PI) / 180, { y: 0.015, scale: RADIUS / 13 });
      b.prop(ARENA_RIMS[i % 3]!, ...polar(deg, RADIUS + 0.7), inward(deg) + Math.PI, { scale: RADIUS / 13 });
    }
    b.inlay('arena_center', 0, 0);
    for (const deg of [-50, 50, 130, 230]) b.brazier(...polar(deg, 12.8));
    for (const deg of [-20, 20, 90, 270]) b.light('crystal', polar(deg, 15)[0], 1.4, polar(deg, 15)[1]);
    b.moonshaft(0, 0, 'boss', { intensity: 110, radius: 15 });
    for (const deg of [-30, -12, 12, 30]) b.prop('organ_pipes', ...polar(deg, 17.6), inward(deg), { y: -0.6, scale: 1.2 });
    for (const deg of [-75, -52, 52, 75]) b.prop('statue_ringer', ...polar(deg, 17), inward(deg), { y: -0.9, scale: 1.2 });
    for (const deg of [150, 180, 212]) b.prop('cornice_broken', ...polar(deg, 17), inward(deg), { y: -1.6 });
    potClusters(b, [70, 110, 250, 290]);
  },
};
