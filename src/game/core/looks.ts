/**
 * One switch for every change of the look or the feel that came out of a round (docs/rounds/README.md): 1 = on, 0 = as it was
 * before. A switch makes a blind vote cheap, because both pictures show the same frozen moment, and it makes a large step
 * back possible. A new one stays 0 until its vote is won, so that whoever takes pictures meanwhile sees the game as it is;
 * in a release all are 1. Only the debug tools turn them: `?test=1&without=name,name` or `__looks` in the console. Shaders
 * read them through `look()` in render/uniforms.ts, so turning one compiles nothing.
 */
export const LOOKS = {
  /** Standing water is rough enough not to mirror the unseen lamp above the hero as a white patch. */
  puddles: 1,
  /** The fire that the hero's blows throw is made of small tongues that point where they fly, and no longer of round pale puffs. */
  tongues: 1,
  /** The floor shows through a burn mark, which was a black hole that swallowed the next enemies. */
  scorch: 1,
  /** Flames on a burning body are narrow, orange and torn at their edges, and leave his legs to be seen. They were a pale block. */
  burning: 1,
  /** A swing has one ribbon, and the steel draws it. The painted arcs of the basic attack and the core skill flew beside the sword. */
  ribbon: 1,
  /** In the ultimate the first toll is the loudest, and no pillar stands between the camera and the hero. */
  tolls: 1,
  /** Warnings lie above everything that the hero paints on the ground. */
  warnings: 1,
  /** The blow of the core skill opens as a ring round the hero. It began as a white disc that swallowed him for a tenth of a second. */
  hollow: 1,
  /** The crypt stands on rock in black water. Beyond its last stone was one flat colour with an edge like a ruler. */
  depths: 1,
  /** The tops of walls and pillars are rubble that the sky touches. The dirt of the wall's foot lay on them and made them black boxes. */
  copings: 1,
  /** A beam of the moon thins out before the floor, and lights the stones it falls on. It ended in the air as a round block. */
  pools: 1,
  /** What falls from the sky is black with fire in its cracks. It glowed all over and was a flat orange block at the foot of its trail. */
  clods: 1,
  /** Behind somebody large the hero is drawn in front, before a soft shade. He was a dim shape with the skulls of a hauler showing through. */
  seen: 1,
  /** Ice has clear depths, pale cracks, bright edges and rime at its foot, and grows round a body in crystals of every size. It was six plain cones. */
  ice: 1,
  /** On a chilled enemy who is about to strike the cold edge gives way to the red one. Both together were lilac, which warns of nothing. */
  omen: 1,
  /** The arms, bells and pipes of a great enemy count as somebody large too, and the hero is drawn in front of them. Only the trunk counted. */
  found: 1,
  /** A blow of fire chars the ground in streaks with the floor between them, and throws little soot. It was a flat black disc under a black cloud. */
  charred: 1,
  /** A damage number looks for a free place by the head it belongs to, and stays inside the picture. One in three lay on another. */
  apart: 1,
  /** What hides the hero is lowered to a stub and stays down while he is near. It went through a net of dots, and came and went four times a second. */
  lowered: 1,
  /** The bolt of the second hero is a splinter of ice with a point at both ends. It was a blue rod, sawn off at the back. */
  bolt: 1,
  /** His star is a star: blades of ice round a dark heart. It was a white cloud with a flat card in it, since its light asked for a size it never has. */
  star: 1,
  /** Paving that many feet have smoothed is still stone. Seven of its 449 stones, and twelve of the arena, were mirrors, and showed the unseen lamp above the hero as a white slab. */
  worn: 1,
  /** The first pillar of the ultimate is a thin shaft with the fight to be seen behind it. It was a broad white beam. */
  beam: 1,
  /** A heavy blow cracks the stone in crooked lines that thin out, with chipped edges and dust where it struck. It was a web of flat black strokes. */
  cracked: 1,
  /** Where a great enemy stands before a warning, its line shows through him. He covered a third of his own cone. */
  through: 1,
  /** The feet have worn the snow on a long carpet as on the ground beside it, and its red cloth shows. It lay there as a white band with torn edges. */
  carpet: 1,
  /** Blood soaks into the stone: thin at its ragged rim, where the joints show through, dark where it stands. Wax has set in folds. Both were flat patches of one colour. */
  soaked: 1,
  /** A globe of life is a ball of dark glass in a brass band, and sparks rise from it; the vial is glass too. Both were flat red, and the globe wore a red ring like a warning. */
  vessel: 1,
  /** Where the ultimate lands, a ring with a sharp edge runs out from the hero. A white band a metre wide lay over the enemies and their warnings. */
  landing: 1,
  /** A tomb slab in a yard lies under the snow of the ground beside it, thin enough to show that it is carved, and small stones are grey. It was a clean white rectangle, and they were crumpled paper. */
  slab: 1,
} satisfies Record<string, number>;
export type LookName = keyof typeof LOOKS;
