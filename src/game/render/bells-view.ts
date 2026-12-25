import { Quaternion, Vector3 } from 'three/webgpu';
import type { BellDef } from '@/contracts/level';
import { BELL_HANG } from '@/contracts/kit';
import { BellRule, BellState } from '../core/ids';
import { clamp01, damp, lerpAngle, yawOf } from '../core/math';
import { BELL } from '../sim/tuning';
import type { World } from '../sim/world';
import { LAST_SECONDS } from './bell-glyph';
import { GlyphKind, type Fixtures, type GlyphSpec } from './fixtures';
import { U } from './uniforms';

/** Swing of a bell that waits, and of one that was just struck: radians, seconds for a full swing, seconds until a third is left. */
const REST = { angle: 0.07, period: 3.2 } as const;
const STRUCK = { angle: 0.61, period: 2.1, decay: 8 } as const;
/** A bell whose rule is over is caught by hand: seconds until a third of its swing is left. */
const CAUGHT = 0.3;
/** Bells further from the hero than this stand still: nobody sees them. */
const SEEN = 26;
const BELL_LIGHT_AT = 2.1;

const UP = new Vector3(0, 1, 0), ACROSS = new Vector3(1, 0, 0);
const _yaw = new Quaternion(), _swing = new Quaternion();

/** The hanging bells, one instance each. */
export interface BellBodies {
  move(i: number, x: number, y: number, z: number, q: Quaternion, scale: number): void;
}

/** Light and sign of every bell, and the one sign that the hero carries while a rule holds. */
export const bellGlyphs = (bells: readonly BellDef[]): GlyphSpec[] => [
  ...bells.flatMap((b): GlyphSpec[] => [
    { kind: GlyphKind.Bell, x: b.x, y: BELL_LIGHT_AT, z: b.z, yaw: 0, rule: b.rule },
    { kind: GlyphKind.BellFoot, x: b.x, y: 0.03, z: b.z, yaw: 0, rule: b.rule },
  ]),
  { kind: GlyphKind.BellMark, x: 0, y: -60, z: 0, yaw: 0, rule: BellRule.Dead },
];

/** Swings the bells in their frames, puts out the light of a spent one, and leads the sign of the rule that holds under the hero. */
export class BellsView {
  private readonly was: Uint8Array;
  /** World time of the stroke and of the end of the rule; a bell that was struck before this view was made has none. */
  private readonly struckAt: Float64Array;
  private readonly overAt: Float64Array;
  /** 0..1: light of each bell. */
  private readonly lit: Float32Array;
  private readonly mark: number;
  private shown = 0;
  private aim = 0;
  private fresh = true;

  /** `body[k]` is the instance of bell k, `glyph` the place of the first of bellGlyphs() in the fixtures. */
  constructor(private readonly bells: readonly BellDef[], private readonly bodies: BellBodies, private readonly body: readonly number[], private readonly fixtures: Fixtures, private readonly glyph: number) {
    this.was = new Uint8Array(bells.length);
    this.struckAt = new Float64Array(bells.length).fill(-Infinity);
    this.overAt = new Float64Array(bells.length).fill(-Infinity);
    this.lit = new Float32Array(bells.length).fill(1);
    this.mark = glyph + bells.length * 2;
    fixtures.setGlyph(this.mark, 0);
  }

  update(w: World, dt: number): void {
    const { x, z } = U.hero.value;
    for (let k = 0; k < this.bells.length; k++) {
      this.follow(w, k, dt);
      const b = this.bells[k]!;
      if ((b.x - x) ** 2 + (b.z - z) ** 2 < SEEN * SEEN) this.swing(w, k);
    }
    this.lead(w, dt, x, z);
    this.fresh = false;
  }

  /** What became of a bell since the last frame. One that was spent before this view was made hangs still and dark. */
  private follow(w: World, k: number, dt: number): void {
    const now = w.bells.state[k]!;
    if (now !== this.was[k]) {
      const b = this.bells[k]!;
      if (this.was[k] === BellState.Unrung && !this.fresh) {
        this.struckAt[k] = w.time;
        this.fixtures.puff(b.x, 1.6, b.z, 0.5, 8, 0, 0);
      }
      if (now === BellState.Spent) this.overAt[k] = this.fresh ? -Infinity : w.time;
      this.was[k] = now;
    }
    const goal = now === BellState.Spent ? 0 : 1;
    const v = this.fresh ? goal : damp(this.lit[k]!, goal, 5, dt);
    this.lit[k] = v < 0.004 ? 0 : v;
    this.fixtures.setGlyph(this.glyph + k * 2, this.lit[k]!);
    // The sign leaves the bell with the stroke; the hero has it now.
    this.fixtures.setGlyph(this.glyph + k * 2 + 1, now === BellState.Unrung ? this.lit[k]! : 0);
  }

  private swing(w: World, k: number): void {
    const b = this.bells[k]!;
    const since = w.time - this.struckAt[k]!;
    let angle = 0;
    if (this.was[k] === BellState.Unrung) {
      angle = REST.angle * Math.sin((w.time * Math.PI * 2) / REST.period);
      this.fixtures.signGlyph(this.glyph + k * 2 + 1, b.rule, b.rule === BellRule.Far ? Math.sin(w.time * 0.9) * 0.7 : w.time * 0.8, 1);
    } else if (since < Infinity) {
      const caught = this.was[k] === BellState.Spent ? Math.exp((this.overAt[k]! - w.time) / CAUGHT) : 1;
      angle = STRUCK.angle * Math.exp(-since / STRUCK.decay) * caught * Math.sin((since * Math.PI * 2) / STRUCK.period);
    }
    _yaw.setFromAxisAngle(UP, b.rotY).multiply(_swing.setFromAxisAngle(ACROSS, angle));
    this.bodies.move(this.body[k]!, b.x, BELL_HANG, b.z, _yaw, 1);
  }

  /** The sign around the hero: it points where the rule wants him to look, and beats in the last seconds. */
  private lead(w: World, dt: number, x: number, z: number): void {
    const { rule, left, far } = w.bells;
    const holds = rule >= 0;
    if (!holds && this.shown === 0) return;
    this.shown = holds ? Math.min(1, this.shown + dt * 4) : Math.max(0, this.shown - dt * 6);
    this.fixtures.setGlyph(this.mark, this.shown * (holds ? this.beat(left) : 0.4));
    if (!holds) return;
    this.turn(w, rule, far, dt, x, z);
    this.fixtures.placeGlyph(this.mark, x, 0.03, z);
    this.fixtures.signGlyph(this.mark, rule, this.aim, clamp01(left / BELL.seconds));
  }

  /** Full light, then one beat a second. With less flashing it only grows dim. */
  private beat(left: number): number {
    if (left >= LAST_SECONDS) return 1;
    const dim = 0.55 + (0.3 * left) / LAST_SECONDS;
    return dim + (left % 1) ** 2 * 0.8 * U.flashes.value;
  }

  private turn(w: World, rule: number, far: number, dt: number, x: number, z: number): void {
    const { vx, vz } = w.hero;
    if (rule === BellRule.Far) {
      if (far < 0) this.aim += dt * 1.1;
      else this.aim = lerpAngle(this.aim, yawOf(w.enemies.x[far]! - x, w.enemies.z[far]! - z), 1 - Math.exp(-14 * dt));
    } else if (rule === BellRule.Step && vx * vx + vz * vz > 0.25) this.aim = lerpAngle(this.aim, yawOf(vx, vz), 1 - Math.exp(-10 * dt));
  }
}
