import type { LevelDef } from '@/contracts/level';
import { YARD } from '../../sim/tuning';
import { inward, polar } from './arena';
import { LevelBuilder, regularOutline, rubbleHeap, type Side } from './builder';

/** Free floor radius; the outer two metres hold the dressing. */
const RADIUS = 12;
const SIDES = 14;

/**
 * The practice yard: a round court behind the ringers' house, where the puppet hangs in the middle (sim/yard.ts puts it
 * there). Nobody else comes, nothing breaks and nothing is found. The way back stands at the wall, and the reliquary beside it,
 * because the ring that he wants to try may lie in there.
 */
export function buildYard(): LevelDef {
  const b = new LevelBuilder({ id: 'yard', name: 'The House of the Ringers', seed: 0x9a2d, zones: [{ id: 'yard', name: 'The Practice Yard', mood: 'snow' }] }, -20, -22, 20, 20);
  const outline = regularOutline(0, 0, RADIUS, SIDES);
  b.polygon(outline, 0);
  // Near enough that the whole puppet is in the picture, also on a narrow screen.
  b.heroSpawn(0, 4.5, Math.PI);
  b.clearing(YARD.x, YARD.z, 8.5);
  b.bareFloor(YARD.x, YARD.z, YARD.ring + 1);
  b.station('waypoint', ...polar(-42, 9.6));
  b.station('stash', ...polar(38, 10.2), inward(38));

  const sides: Side[] = Array.from({ length: SIDES }, (_, i) => ({ style: i >= 4 && i <= 10 ? 'drop' : i % 3 === 0 ? 'ruin' : 'tall' }));
  b.outline(outline, sides);
  b.inlay('floor_medallion', YARD.x, YARD.z);
  for (const deg of [-14, 14]) b.brazier(...polar(deg, 10.4));
  for (const deg of [-96, 96, 148, 212]) b.lantern(...polar(deg, 10.6));
  b.moonshaft(YARD.x, YARD.z, 'snow', { intensity: 110, radius: 12 });
  b.prop('weapon_rack', ...polar(62, 10.6), inward(62));
  b.prop('weapon_rack', ...polar(-66, 10.6), inward(-66));
  b.prop('bell_fallen', ...polar(-118, 10.4), 0.5);
  b.prop('wax_vat', ...polar(116, 10.3), inward(116));
  rubbleHeap(b, ...polar(-80, 10.5));
  b.scatter(-RADIUS, -RADIUS, RADIUS, RADIUS, { pieces: [['snow_drift_a', 3], ['snow_drift_c', 4]], count: 10, hug: 1, scale: [0.7, 1.1] });
  b.scatter(-RADIUS, -RADIUS, RADIUS, RADIUS, { pieces: [['rubble_s', 6], ['shard_wood_a', 4], ['roots', 3], ['snow_drift_b', 2]], count: 26 });
  return b.build();
}
