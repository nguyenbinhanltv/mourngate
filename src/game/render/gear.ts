import { Color } from 'three/webgpu';
import { uniform } from 'three/tsl';
import { ClassId } from '../core/ids';

/**
 * The colours of gear. A helm or a chest has a shape (GEAR_SHAPES in the contract, drawn by wardrobe.ts) and, where it wears
 * the shape of another base or the body itself, a dye that tells it apart.
 */

/** How a base recolours its region of the body: cloth and metal keep their light and dark, the hue moves. */
interface GearLook {
  cloth: number;
  metal: number;
  /** 0 keeps the authored colours. */
  amount: number;
  glow: number;
  glowPower: number;
}
const look = (cloth: number, metal: number, amount: number, glow = 0, glowPower = 0): GearLook => ({ cloth, metal, amount, glow, glowPower });
const PLAIN = look(0xffffff, 0xffffff, 0);
export const GEAR_LOOKS: Readonly<Record<string, GearLook>> = {
  greathelm: PLAIN,
  hood_votive: look(0xb99a5e, 0xb08a4a, 0.6, 0xffb060, 0.25),
  crown_nails: look(0x7a3a2a, 0x9c7440, 0.7, 0xff9a4a, 0.7),
  mask_wax: look(0xe0d2ac, 0xcdbf9a, 0.8),
  sallet: look(0x59636b, 0xc6ced2, 0.75),
  coif: look(0x3d3a38, 0x6d7074, 0.7),
  plate_penitent: PLAIN,
  robe_mourner: look(0x2f2638, 0x4b4458, 0.8),
  hauberk: look(0x6b4a34, 0xa0592f, 0.3),
  cuirass_bell: look(0x2f4a42, 0xa07c3e, 0.8, 0x7fd0a8, 0.15),
  mantle_frost: look(0x9fc0d0, 0xa8c4d2, 0.75, 0x6fc4ff, 0.5),
  rags_saint: look(0xe6dcc4, 0xc0a368, 0.8, 0xffd890, 0.35),
};

export interface GearUniforms {
  cloth: ReturnType<typeof uniform<'color', Color>>;
  metal: ReturnType<typeof uniform<'color', Color>>;
  amount: ReturnType<typeof uniform<'float', number>>;
  glow: ReturnType<typeof uniform<'color', Color>>;
}
export const gearUniforms = (): GearUniforms => ({ cloth: uniform(new Color()), metal: uniform(new Color()), amount: uniform(0), glow: uniform(new Color(0)) });
/** How far each class takes the colours of a piece on its own body. The Rimebinder is wax and frost: only a breath of it. */
export const TAKES_DYE: readonly number[] = [1, 0.2];

/** Dyes a region like the base, `share` of the full strength. Null leaves it as it was painted. */
export function applyGear(u: GearUniforms, base: string | null, classId: number, share: number): void {
  const l = GEAR_LOOKS[base ?? ''] ?? PLAIN;
  // Tints are scaled to a common brightness: gear changes the hue, not how well the hero reads against the floor.
  for (const [to, hex] of [[u.cloth, l.cloth], [u.metal, l.metal]] as const) {
    const c = to.value.setHex(hex);
    c.multiplyScalar(1 / Math.max(0.05, c.r * 0.3 + c.g * 0.5 + c.b * 0.2));
  }
  u.amount.value = l.amount * share;
  // Warm light does not go with frost.
  u.glow.value.setHex(l.glow).multiplyScalar(classId === ClassId.Rimebinder ? 0 : l.glowPower);
}
