/**
 * One switch for every change of the look or the feel that came out of a round (docs/rounds/README.md): 1 = on, 0 = as it was
 * before. A switch makes a blind vote cheap, because both pictures show the same frozen moment, and it makes a large step
 * back possible. A new one stays 0 until its vote is won, so that whoever takes pictures meanwhile sees the game as it is;
 * in a release all are 1. Only the debug tools turn them: `?test=1&without=name,name` or `__looks` in the console. Shaders
 * read them through `look()` in render/uniforms.ts, so turning one compiles nothing.
 */
export const LOOKS = {
  /** Standing water is rough enough not to mirror the unseen lamp above the hero as a white patch. */
  puddles: 0,
  /** A shaft of light is a bundle of soft rays, brightest where it lands, and no flat slab that hangs over the floor. */
  shafts: 0,
  /** The fire that the hero's blows throw is made of small tongues that point where they fly, and no longer of round pale puffs. */
  tongues: 0,
  /** Head, shoulders and back of an enemy catch the colour of the air, so that he stands out from a dark floor while his body stays dark. */
  rims: 0,
  /** Cold is a tint of the whole body with a soft edge. Its edge came from the fine relief and covered him with a net of blue points. */
  cold: 0,
  /** The life bar of a common enemy never lies on the hero: it slides to the feet of its owner. Bars that would touch stand one above the other. */
  bars: 0,
  /** The floor shows through a burn mark, which was a black hole that swallowed the next enemies. */
  scorch: 0,
  /** Flames on a burning body are narrow, orange and torn at their edges, and leave his legs to be seen. They were a pale block. */
  burning: 0,
  /** A swing has one ribbon, and the steel draws it. The painted arcs of the basic attack and the core skill flew beside the sword. */
  ribbon: 0,
  /** A light blow turns and pushes the struck body for a tenth of a second, in the picture only. */
  flinch: 0,
  /** In dark places the light of the hero rises while enemies are close, and far lamps fall back. */
  gather: 0,
  /** In the ultimate the first toll is the loudest, and no pillar stands between the camera and the hero. */
  tolls: 0,
  /** Warnings lie above everything that the hero paints on the ground. */
  warnings: 0,
} satisfies Record<string, number>;
export type LookName = keyof typeof LOOKS;
