/**
 * Environment kit contract. Every id is one mesh node in public/assets/env/arch.glb, props.glb or vault.glb (Blender kit), pivot at
 * the base centre on the ground, +Z = front. Sizes are width (x), depth (z), height (y) in metres. Level code places
 * pieces by id; the level view instances them; the sim takes colliders from `solid`.
 */
export type KitFile = 'arch' | 'props' | 'vault';
/** These come after the title: only the undervaults have pieces of them, and every one of those has (the basin). */
export const LATE_KIT: readonly KitFile[] = ['vault'];
export type Solid = 0 | { r: number } | { hx: number; hz: number };
export interface KitPiece {
  file: KitFile;
  size: readonly [number, number, number];
  /** 0 = walk through / over. */
  solid: Solid;
  /** Fades when it hides the hero. */
  occluder: boolean;
}
const P = (file: KitFile, w: number, d: number, h: number, solid: Solid = 0, occluder = h > 1.6 && solid !== 0): KitPiece => ({ file, size: [w, d, h], solid, occluder });
const box = (w: number, d: number): Solid => ({ hx: w / 2, hz: d / 2 });

export const KIT = {
  // floors: top surface at y = 0, thickness goes down
  floor_tile_a: P('arch', 2, 2, 0.15), floor_tile_b: P('arch', 2, 2, 0.15), floor_tile_c: P('arch', 2, 2, 0.15), floor_tile_d: P('arch', 2, 2, 0.15),
  floor_slab_a: P('arch', 2, 2, 0.15), floor_slab_b: P('arch', 2, 2, 0.15), floor_slab_c: P('arch', 2, 2, 0.15), floor_slab_d: P('arch', 2, 2, 0.15),
  floor_cobble_a: P('arch', 2, 2, 0.15), floor_cobble_b: P('arch', 2, 2, 0.15),
  floor_border: P('arch', 2, 0.5, 0.15), floor_border_corner: P('arch', 0.5, 0.5, 0.15),
  floor_medallion: P('arch', 4, 4, 0.15), floor_tomb: P('arch', 0.85, 2.2, 0.15), floor_grate: P('arch', 1, 1, 0.15),
  /** 30 degree wedge, apex at the pivot, radius 13; twelve make the arena. */
  arena_wedge_a: P('arch', 6.8, 13, 0.35), arena_wedge_b: P('arch', 6.8, 13, 0.35), arena_center: P('arch', 4, 4, 0.2),
  /** Low broken curb behind a wedge. Its footing reaches under the water. */
  arena_rim: P('arch', 6.8, 1.6, 0.9), arena_rim_b: P('arch', 6.8, 1.6, 0.9), arena_rim_c: P('arch', 6.8, 1.6, 0.9),
  // walls: wall face on z = 0 centre line
  wall_4: P('arch', 4, 0.6, 5, box(4, 0.6)), wall_2: P('arch', 2, 0.6, 5, box(2, 0.6)),
  wall_corner: P('arch', 0.9, 0.9, 5.2, box(0.9, 0.9)), wall_end: P('arch', 0.7, 0.8, 5, box(0.7, 0.8)),
  wall_low_4: P('arch', 4, 0.6, 1.1, box(4, 0.6)), wall_low_2: P('arch', 2, 0.6, 0.9, box(2, 0.6)),
  wall_ruin_4: P('arch', 4, 0.6, 3.2, box(4, 0.6)), wall_ruin_b_4: P('arch', 4, 0.6, 2.4, box(4, 0.6)),
  wall_niche_4: P('arch', 4, 0.9, 5, box(4, 0.9)), wall_window_4: P('arch', 4, 0.6, 5, box(4, 0.6)),
  /** Arches: only the two legs are solid (level code adds two boxes 0.6 wide at x = +-1.7). */
  arch_4: P('arch', 4, 0.8, 5, 0, true), arch_broken_4: P('arch', 4, 0.8, 4.4, 0, true),
  gate_frame: P('arch', 4, 0.8, 5, 0, true), gate_grille: P('arch', 2.8, 0.25, 4), gate_leaf: P('arch', 1.35, 0.12, 3.4),
  pillar: P('arch', 2.4, 2.4, 6, { r: 1.05 }), pillar_slim: P('arch', 1.1, 1.1, 5, { r: 0.5 }),
  pillar_broken_a: P('arch', 2.4, 2.4, 2.6, { r: 1.05 }), pillar_broken_b: P('arch', 2.4, 2.4, 1.5, { r: 1.05 }), pillar_broken_c: P('arch', 2.4, 2.4, 1.5, { r: 1.05 }),
  pillar_drum: P('arch', 1.3, 1.3, 1.1, { r: 0.65 }),
  stair_2: P('arch', 2, 3, 1.5, box(2, 3), false), stair_4: P('arch', 4, 3, 1.5, box(4, 3), false), stair_side: P('arch', 0.35, 3, 1.9, box(0.35, 3), false),
  railing_stone: P('arch', 2, 0.25, 1, box(2, 0.25)), railing_timber: P('arch', 2, 0.12, 1.1, box(2, 0.2)),
  cornice_broken: P('arch', 4, 1, 1.4, box(4, 1)), finial: P('arch', 0.5, 0.5, 1.6, { r: 0.25 }),
  buttress: P('arch', 1.2, 2.2, 5.5, box(1.2, 2.2)), facade: P('arch', 12, 2.4, 11, box(12, 2.4), false),
  cliff_a: P('arch', 6, 3, 7), cliff_b: P('arch', 4, 3, 6), rock_a: P('arch', 2.4, 2, 1.6, { r: 1 }), rock_b: P('arch', 1.4, 1.2, 0.9, { r: 0.6 }),
  snow_drift_a: P('arch', 3, 2, 0.4), snow_drift_b: P('arch', 2, 1.4, 0.3), snow_drift_c: P('arch', 4, 1.4, 0.6),
  // props
  statue_ringer: P('props', 2.2, 2.2, 3.65, { r: 1 }), statue_headless: P('props', 2.2, 2.2, 3.2, { r: 1 }),
  sarcophagus: P('props', 2.3, 1, 1.17, box(2.3, 1)), sarcophagus_open: P('props', 2.9, 1.7, 1.1, box(2.4, 1.1)),
  altar: P('props', 2.6, 1.2, 1.1, box(2.6, 1.2)), dais: P('props', 5, 3.4, 0.45), pew: P('props', 2.2, 0.6, 1, box(2.2, 0.6)), pew_broken: P('props', 2.2, 1, 0.8, box(2, 0.7)),
  brazier: P('props', 0.7, 0.7, 1.25, { r: 0.4 }), lantern_floor: P('props', 0.45, 0.45, 1.1, { r: 0.25 }), torch_wall: P('props', 0.15, 0.35, 0.7),
  candelabra: P('props', 0.6, 0.6, 1.6, { r: 0.25 }), candles_a: P('props', 0.5, 0.4, 0.25), candles_b: P('props', 0.8, 0.5, 0.35),
  chandelier_fallen: P('props', 1.8, 1.8, 0.8, { r: 0.8 }), cage_hanging: P('props', 0.8, 0.8, 1.9, { r: 0.4 }),
  banner_wall: P('props', 0.9, 0.08, 3.2), banner_field: P('props', 1, 0.6, 5.5, { r: 0.15 }, false),
  rug_runner: P('props', 1.9, 2, 0.02), rug_runner_b: P('props', 1.9, 2, 0.02), rug_end: P('props', 1.9, 2, 0.02), rug_round: P('props', 4.2, 4.2, 0.02),
  urn: P('props', 0.45, 0.45, 0.65, { r: 0.28 }), urn_b: P('props', 0.45, 0.45, 0.5), crate: P('props', 0.7, 0.7, 0.7, box(0.7, 0.7)), barrel: P('props', 0.6, 0.6, 0.9, { r: 0.32 }),
  shard_urn_a: P('props', 0.2, 0.15, 0.05), shard_urn_b: P('props', 0.15, 0.12, 0.05), shard_wood_a: P('props', 0.6, 0.12, 0.04), shard_wood_b: P('props', 0.35, 0.1, 0.04),
  rubble_s: P('props', 0.8, 0.6, 0.3), rubble_s_b: P('props', 0.8, 0.6, 0.3), rubble_m: P('props', 1.6, 1.2, 0.55, { r: 0.65 }), rubble_l: P('props', 3, 2.2, 0.9, { r: 1.2 }),
  headstone_a: P('props', 0.7, 0.18, 1, box(0.7, 0.25)), headstone_b: P('props', 0.6, 0.2, 0.8, box(0.6, 0.25)), cross_ring: P('props', 0.8, 0.2, 1.5, box(0.5, 0.25)), grave_mound: P('props', 1, 2.1, 0.3),
  fence_iron: P('props', 2, 0.08, 1.45, box(2, 0.2)), fence_bent: P('props', 2, 0.3, 1.3, box(2, 0.3)), fence_post: P('props', 0.3, 0.3, 2, { r: 0.2 }),
  tree_dead_a: P('props', 4, 4, 5.5, { r: 0.35 }), tree_dead_b: P('props', 3, 3, 4.2, { r: 0.3 }), stump: P('props', 0.9, 0.9, 0.6, { r: 0.4 }),
  corpse_a: P('props', 1.8, 0.8, 0.3), corpse_b: P('props', 1.6, 0.9, 0.35), bones_pile: P('props', 1.2, 1, 0.3), bones_pile_b: P('props', 1.2, 1, 0.3), roots: P('props', 2.4, 1.6, 0.4),
  bell_fallen: P('props', 1.8, 1.9, 1.7, { r: 0.9 }), well: P('props', 1.9, 1.9, 2.8, { r: 0.95 }), organ_pipes: P('props', 3, 0.9, 4.5, box(3, 0.9)),
  weapon_rack: P('props', 1.6, 0.5, 1.5, box(1.6, 0.5)), book_stand: P('props', 0.6, 0.5, 1.2, { r: 0.3 }), table: P('props', 1.8, 0.9, 0.85, box(1.8, 0.9)),
  // stations
  chest: P('props', 1.1, 0.7, 0.75, box(1.1, 0.7)), chest_lid: P('props', 1.1, 0.7, 0.3), anvil: P('props', 1.6, 1, 1.05, box(1.3, 0.7)), stash_reliquary: P('props', 1.4, 0.8, 1.7, box(1.4, 0.8)),
  waypoint: P('props', 3, 3, 0.2), shrine: P('props', 1.2, 1.2, 2.3, { r: 0.55 }), portal_frame: P('props', 2.6, 0.8, 3.6, 0, false),
  /**
   * Frame of a standing bell, its headstock along x; and the bell in it, which levels never place: the level view hangs
   * it at BELL_HANG and swings it around its own x.
   */
  bell_standing: P('props', 2.1, 1.1, 3.3, { r: 0.8 }), bell_standing_bell: P('props', 1, 1, 1.1),
  // The second set of halls. Charnel house: bones laid up like masonry.
  bone_wall: P('vault', 3, 0.7, 2.6, box(3, 0.7)), bone_pillar: P('vault', 1.3, 1.3, 4.2, { r: 0.6 }),
  bier_skulls: P('vault', 2.3, 1.1, 1.5, box(2.3, 1.1)), skull_heap: P('vault', 1.4, 1, 0.45),
  // Cistern: what held and moved the water.
  cistern_pillar: P('vault', 1.4, 1.4, 4.6, { r: 0.65 }), bell_wheel: P('vault', 2.6, 1.2, 2.9, box(2.5, 1.1)),
  sluice: P('vault', 1.8, 0.7, 2.2, box(1.8, 0.7)), water_basin: P('vault', 1.7, 1.7, 1, { r: 0.8 }),
  // Chandlery: where the candles of the abbey were drawn.
  wax_vat: P('vault', 1.7, 1.7, 1.5, { r: 0.8 }), candle_rack: P('vault', 2.2, 0.8, 2, box(2.2, 0.7)),
  candle_great: P('vault', 1.3, 1.3, 2.5, { r: 0.55 }), mould_table: P('vault', 2, 0.95, 1.2, box(2, 0.9)), wax_spill: P('vault', 2.2, 1.8, 0.05),
} as const satisfies Record<string, KitPiece>;
export type KitPieceId = keyof typeof KIT;

/** Height of the axis the bell swings around, metres above the foot of the frame. */
export const BELL_HANG = 2.75;
