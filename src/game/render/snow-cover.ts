/** How deep the snow lies and what the feet left of it: one answer for the ground (terrain.ts) and for the carpets on it (materials-env.ts). */
import { Color, type Node } from 'three/webgpu';
import { float, mix, smoothstep, texture, vec2, vec3 } from 'three/tsl';
import type { GroundLayer } from './kit-loader';
import type { LevelFields } from './materials-env';

type F = Node<'float'>;
type V2 = Node<'vec2'>;
type V3 = Node<'vec3'>;
type V4 = Node<'vec4'>;

/** Seen from above, but skewed towards the camera: what falls away there would be smeared otherwise. */
export const spreadOut = (p: V3): V2 => vec2(p.x, p.z.sub(p.y.mul(0.8))) as V2;

export interface Cover { broad: V4; mid: V4; fine: V4; mask: V4; steep: F; depth: F; tread: F; slush: F }
/**
 * How deep the snow lies: worn ways and thin patches go from deep snow over grey slush to what is below it. `rise`: metres of
 * snow heaped on the ground.
 */
export function snowCover(fields: LevelFields, p: V3, up: F, rise: F): Cover {
  const g = spreadOut(p);
  const broad = fields.noiseAt(g.mul(0.043) as V2), mid = fields.noiseAt(g.mul(0.19) as V2);
  // Turned, or its grains would stand in rows along the screen.
  const fine = fields.noiseAt(vec2(g.x.mul(0.66).add(g.y.mul(0.5)), g.y.mul(0.66).sub(g.x.mul(0.5))) as V2);
  // Nobody walks along a ruler: the edges of the ways wander.
  const mask = fields.maskAt(p.xz.add(mid.rb.sub(0.5).mul(1.1)) as V2);
  const steep = smoothstep(float(0.86), float(0.55), up) as F;
  const crumbs = fine.r.sub(0.5).mul(0.34).add(fine.b.sub(0.5).mul(0.26));
  const lies = broad.r.mul(0.6).add(mid.r.mul(0.55)).add(0.33).sub(mask.b.mul(0.42)).add(crumbs);
  // Off the ways nothing has worn the snow down to the earth, however thin it lies: dark crumbs there look like soot.
  const untrodden = mask.b.mul(-2).add(0.62).add(crumbs.mul(0.5));
  const depth = lies.max(untrodden).add(mask.g.mul(0.75)).add(rise.max(0).mul(5)).sub(steep.mul(1.3)) as F;
  return { broad, mid, fine, mask, steep, depth, tread: smoothstep(float(0.95), float(0.42), depth) as F, slush: smoothstep(float(0.62), float(0.22), depth) as F };
}
/** 0 bare .. 1 snow. `high`: 0 in the joints of the paving, 1 on its stones; what lies in the joints stays longest. */
export const snowLeft = (depth: F, high: F): F => smoothstep(float(0.03), float(0.3), depth.sub(high.sub(0.5).mul(0.4))) as F;

const GREY = new Color(0x969a92);
/** Trodden snow is grey, slush lets the wet ground through. */
export const trodden = (clean: V3, tread: F, slush: F): V3 => mix(clean, vec3(GREY.r, GREY.g, GREY.b), tread.mul(0.5)).mul(mix(vec3(1), vec3(0.74, 0.78, 0.8), slush)) as V3;

/** Linear 0.55: the lights are fitted to that (docs/reference/raw/light.md). */
const SNOW_COLOR = new Color(0xc4c6c1);
export const OLD_SNOW = new Color(0xafb7b7);

/** Clean snow, greyer where it is thin; the ground and the caps on props share it. */
export const snowTone = (broad: F, mid: F): V3 => mix(vec3(OLD_SNOW.r, OLD_SNOW.g, OLD_SNOW.b), vec3(SNOW_COLOR.r, SNOW_COLOR.g, SNOW_COLOR.b), broad.mul(0.5).add(mid.mul(0.6)).clamp(0, 1)) as V3;

/** Painted textures bring the detail; the noise keeps the large-scale tone, so repeats do not show. `mean`: that of the texture. */
export const painted = (l: GroundLayer | undefined, g: V2, tint: V3, mean: number): V3 => (l ? (texture(l.color, g.div(l.metres)).rgb.mul(tint.dot(vec3(0.33)).div(mean)) as V3) : tint);
export const bumps = (l: GroundLayer | undefined, g: V2, own: V2): V2 => (l?.normal ? (texture(l.normal, g.div(l.metres)).xy.sub(0.5).mul(vec2(-2, 2)) as V2) : own);

/** Snow that lies flat: its colour where feet have been and where not, and the slopes of its crust. On the ground and on what is let into it. */
export function snowSkin(fields: LevelFields, layer: GroundLayer | undefined, g: V2, { broad, mid, mask, tread, slush }: Cover): { color: V3; slope: V2 } {
  const s1 = fields.reliefAt(g.mul(0.11) as V2).xy, s2 = fields.reliefAt(g.mul(0.47).add(0.37) as V2).xy;
  return {
    // A tenth darker than the picture's own mean: more of a yard lies under snow than bare, and the whole must stay mid-grey.
    color: trodden(painted(layer, g, snowTone(broad.r as F, mid.r as F), 0.53), tread, slush).mul(mask.g.mul(0.3).oneMinus()) as V3,
    slope: s1.mul(0.75).add(bumps(layer, g, s2.mul(tread.mul(0.7).add(0.45)) as V2)) as V2,
  };
}
