import { Quaternion, Vector3 } from 'three/webgpu';
import type { BellDef } from '@/contracts/level';
import { BELL_HANG } from '@/contracts/kit';
import { BellRule, BellState } from '../core/ids';
import { clamp01, damp, dist2, lerpAngle, yawOf } from '../core/math';
import { crossesOver } from '../sim/bells';
import { BELL } from '../sim/tuning';
import type { World } from '../sim/world';
import { LAST_SECONDS, NO_PLACES } from './bell-glyph';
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

/** Light and sign of every bell, the one sign that the hero carries while a rule holds, and the thread from him to a foe. */
export const bellGlyphs = (bells: readonly BellDef[]): GlyphSpec[] => [
  ...bells.flatMap((b): GlyphSpec[] => [
    { kind: GlyphKind.Bell, x: b.x, y: BELL_LIGHT_AT, z: b.z, yaw: 0, rule: b.rule },
    { kind: GlyphKind.BellFoot, x: b.x, y: 0.03, z: b.z, yaw: 0, rule: b.rule },
  ]),
  { kind: GlyphKind.BellMark, x: 0, y: -60, z: 0, yaw: 0, rule: BellRule.Dead },
  { kind: GlyphKind.BellThread, x: 0, y: -60, z: 0, yaw: 0 },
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
  /** Light and worth of the thread, and its far end: it swings over to another foe instead of jumping. */
  private spun = 0;
  private worth = 0;
  private endX = 0;
  private endZ = 0;
  private fresh = true;

  /** `body[k]` is the instance of bell k, `glyph` the place of the first of bellGlyphs() in the fixtures. */
  constructor(private readonly bells: readonly BellDef[], private readonly bodies: BellBodies, private readonly body: readonly number[], private readonly fixtures: Fixtures, private readonly glyph: number) {
    this.was = new Uint8Array(bells.length);
    this.struckAt = new Float64Array(bells.length).fill(-Infinity);
    this.overAt = new Float64Array(bells.length).fill(-Infinity);
    this.lit = new Float32Array(bells.length).fill(1);
    this.mark = glyph + bells.length * 2;
    fixtures.setGlyph(this.mark, 0);
    fixtures.setGlyph(this.mark + 1, 0);
  }

  update(w: World, dt: number): void {
    const { x, z } = U.hero.value;
    for (let k = 0; k < this.bells.length; k++) {
      this.follow(w, k, dt);
      const b = this.bells[k]!;
      if ((b.x - x) ** 2 + (b.z - z) ** 2 < SEEN * SEEN) this.swing(w, k);
    }
    this.lead(w, dt, x, z);
    this.spin(w, dt, x, z);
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
      this.fixtures.signGlyph(this.glyph + k * 2 + 1, b.rule, b.rule === BellRule.Dead ? NO_PLACES : b.rule === BellRule.Far ? Math.sin(w.time * 0.9) * 0.7 : w.time * 0.8, 1);
    } else if (since < Infinity) {
      const caught = this.was[k] === BellState.Spent ? Math.exp((this.overAt[k]! - w.time) / CAUGHT) : 1;
      angle = STRUCK.angle * Math.exp(-since / STRUCK.decay) * caught * Math.sin((since * Math.PI * 2) / STRUCK.period);
    }
    _yaw.setFromAxisAngle(UP, b.rotY).multiply(_swing.setFromAxisAngle(ACROSS, angle));
    this.bodies.move(this.body[k]!, b.x, BELL_HANG, b.z, _yaw, 1);
  }

  /** The sign around the hero: it points where the rule wants him to look, and counts the dead he has gathered. */
  private lead(w: World, dt: number, x: number, z: number): void {
    const { rule, left, gathered } = w.bells;
    const holds = rule >= 0;
    if (!holds && this.shown === 0) return;
    this.shown = holds ? Math.min(1, this.shown + dt * 4) : Math.max(0, this.shown - dt * 6);
    this.fixtures.setGlyph(this.mark, this.shown * (holds ? this.beat(left) : 0.4));
    if (!holds) return;
    this.turn(w, rule, dt, x, z);
    this.fixtures.placeGlyph(this.mark, x, 0.03, z);
    this.fixtures.signGlyph(this.mark, rule, rule === BellRule.Dead ? gathered : this.aim, clamp01(left / BELL.seconds));
  }

  /** One beat a second at the end. With less flashing the light stands still, and the pieces of the circle count alone. */
  private beat(left: number): number {
    return left < LAST_SECONDS ? 1 + (left % 1) ** 2 * 0.35 * U.flashes.value : 1;
  }

  private turn(w: World, rule: number, dt: number, x: number, z: number): void {
    const { vx, vz } = w.hero;
    if (rule === BellRule.Far) {
      // To whom he should strike. Without one it goes round and looks for him.
      const to = nearestAcross(w, x, z);
      if (to >= 0) this.aim = lerpAngle(this.aim, yawOf(w.enemies.x[to]! - x, w.enemies.z[to]! - z), 1 - Math.exp(-14 * dt));
      else this.aim += dt * 1.1;
    } else if (rule === BellRule.Step && vx * vx + vz * vz > 0.25) this.aim = lerpAngle(this.aim, yawOf(vx, vz), 1 - Math.exp(-10 * dt));
  }

  /** Bell Across the Water: the thread to the marked foe, whom he struck last and the next toll falls on. */
  private spin(w: World, dt: number, x: number, z: number): void {
    const { far, farWorth } = w.bells;
    if (far < 0 && this.spun === 0) return;
    if (far >= 0) {
      // From the feet of a new foe it has to come a long way, so it is quick; behind one who walks it stays a hand's breadth.
      const pull = this.spun === 0 ? 1 : 1 - Math.exp(-20 * dt);
      this.endX += (w.enemies.x[far]! - this.endX) * pull;
      this.endZ += (w.enemies.z[far]! - this.endZ) * pull;
      this.worth += (farWorth - this.worth) * pull;
    }
    this.spun = far >= 0 ? Math.min(1, this.spun + dt * 8) : Math.max(0, this.spun - dt * 6);
    const at = this.mark + 1, dx = this.endX - x, dz = this.endZ - z;
    this.fixtures.setGlyph(at, this.spun);
    this.fixtures.placeGlyph(at, x, 0.03, z);
    this.fixtures.threadGlyph(at, yawOf(dx, dz), Math.hypot(dx, dz), this.worth);
  }
}

/** Whom to strike next so that Bell Across the Water tolls: the closest of all who stand far enough from the marked foe, or -1. */
function nearestAcross(w: World, x: number, z: number): number {
  const e = w.enemies;
  let near = -1;
  let best = Infinity;
  for (let i = 0; i < e.cap; i++) {
    const d = dist2(x, z, e.x[i]!, e.z[i]!);
    if (d >= best || !crossesOver(w, i)) continue;
    best = d;
    near = i;
  }
  return near;
}
