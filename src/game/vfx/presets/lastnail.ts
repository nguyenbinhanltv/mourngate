import { mix, vec2, vec3 } from 'three/tsl';
import { E, R } from '../particles';
import { decal, emit, emitRing, FROST, GOLD, light, line, noise, preset, ramp, ring, sq, ss, type F, type V2, type V3 } from '../shared';

const DURATION = 0.9;
/** NAIL: 0.26 s of wind-up. */
const HIT = 0.26 / DURATION;
/** Seconds the nail falls, and metres from its tip to its head. */
const FALL = 0.07 / DURATION;
const LONG = 3.1;
/** Metres above the ground its tip starts at, and how deep it goes. */
const HIGH = 5;
const DEEP = 0.35;
/** The card: metres wide and high, and half the width of the shaft and of the head as shares of half the card. */
const CARD = { w: 1.1, h: HIGH + LONG };
const SHAFT = 0.1;
const HEAD = 0.25;

/** A coffin nail of light falls on the one who ends, is driven in by the blow and goes out. `variant` = class: gold, or frost. */
export default preset({
  id: 'lastnail', duration: DURATION, impactAt: HIT, pool: 2,
  build(b) {
    b.card('nail', {
      width: () => vec3(CARD.w).x as F,
      height: () => vec3(CARD.h).x as F,
      look(c, x, y) {
        const drop = ss(HIT - FALL, HIT, c.p);
        // Metres above the tip, 0 at the tip and LONG at the head.
        const up = y.mul(CARD.h).sub(mix(HIGH, -DEEP, drop.mul(drop))) as F;
        const s = up.div(LONG) as F;
        const d = x.abs() as F;
        // Square iron, drawn out to a point over its lower half.
        const wide = ss(0, 0.55, s).mul(SHAFT).add(0.012);
        const inside = ss(0, 0.015, s).mul(ss(1, 0.985, s));
        // Brightest along the middle: round and glowing, not a sign cut out of paper.
        const shaft = ss(wide.add(0.05) as F, 0, d).mul(inside);
        const head = ss(HEAD + 0.05, HEAD * 0.3, d).mul(ss(0.945, 0.965, s)).mul(ss(1.005, 0.99, s));
        const halo = sq(ss(0.75, 0, d)).mul(ss(-0.05, 0.2, s)).mul(ss(1.15, 0.95, s)).mul(0.22);
        // While it falls it drags a streak behind it.
        const streak = line(x, 0, 0.1).mul(ss(0.95, 1.05, s)).mul(ss(2.4, 1, s)).mul(ss(HIT + 0.06, HIT, c.p)).mul(0.5);
        const grain = noise(vec2(x.mul(0.4).add(c.seed), y.mul(1.6)) as V2).r.mul(0.35).add(0.75);
        const here = ss(HIT - FALL, HIT - FALL + 0.008, c.p);
        // White at the blow, then it cools within a sixth of a second and goes out from the head down.
        const hot = mix(0.4, 0.95, ss(HIT + 0.18, HIT, c.p));
        const out = ss(0.74, 0.44, c.p.add(s.mul(0.16)).add(grain.sub(0.9).mul(0.5)) as F);
        const heat = shaft.add(head).clamp(0, 1).mul(grain).mul(hot).add(halo.mul(hot)).add(streak).mul(here).mul(out).clamp(0, 1) as F;
        return { glow: mix(ramp(heat, GOLD), ramp(heat, FROST), ss(0.4, 0.6, c.variant)) as unknown as V3 };
      },
    });
    b.cue(HIT, (i) => {
      const cold = i.variant === 1;
      const { x, z, radius } = i;
      ring(cold ? R.frostShock : R.shock, x, 0.05, z, radius * 0.95, 0.34);
      emitRing(E.dust, x, 0.12, z, radius * 0.35, 10, 1, 0.25, 1);
      emitRing(E.stone, x, 0.1, z, radius * 0.2, 9, 0.7, 1, 0.9);
      emit(cold ? E.frostSpark : E.spark, x, 1, z, 16, 0, 0.8, 0, 1);
      emit(cold ? E.frostMote : E.holyMote, x, 0.8, z, 10, 0, 1, 0, 1.2);
      light(x, 1.6, z, cold ? 0xbfe2f6 : 0xffe2b0, 30, 6.5, 0.26);
      decal('crack', x, z, i.yaw, radius * 0.75);
    });
  },
});
