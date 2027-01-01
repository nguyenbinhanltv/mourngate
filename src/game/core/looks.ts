/**
 * One switch for every change of the look or the feel that came out of a round (docs/rounds.md): 1 = on, 0 = as it was
 * before. A switch makes a blind vote cheap, because both pictures show the same frozen moment, and it makes a large step
 * back possible. Players always have all of them on. Only the debug tools turn them: `?test=1&without=name,name` or
 * `__looks` in the console. Shaders read them through `look()` in render/uniforms.ts, so turning one compiles nothing.
 */
export const LOOKS = {} satisfies Record<string, number>;
export type LookName = keyof typeof LOOKS;
