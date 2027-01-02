import { mix, normalize, select, vec2, vec3 } from 'three/tsl';
import { LOOKS } from '../../core/looks';
import { look } from '../../render/uniforms';
import { LEAP } from '../../sim/tuning';
import { E, R, type RingSpec } from '../particles';
import { camLocal, decal, easeOut, emit, emitRing, GOLD, light, line, noise, preset, ramp, rgb, ribbon, ring, rotZ, span, sq, ss, TAU, type Ctx, type F, type FxInstance, type V2, type V3 } from '../shared';
import { cracks, pillar } from './looks';

const DURATION = 2.6;
/** 0.61 s of wind-up, then the tolls of the sim: seconds after impact, and radius over the largest. */
const HIT = 0.61 / DURATION;
/** Before he leaves the ground nobody knows where he will land; the last part of the way is the dive. */
const LIFT = LEAP.liftOff / DURATION;
const DIVE = LEAP.dive / DURATION;
const TOLLS = [[0, 4.5 / 8.5], [0.35, 6.5 / 8.5], [0.8, 1]] as const;
const at = (n: number): number => HIT + TOLLS[n]![0] / DURATION;
const PILLARS = 9;
/** Metres from the hero to the pillar of the first toll. */
const BEHIND = 1.3;
/** Its width in metres, and its light beside that of the other pillars: whoever stands behind it is seen through it. */
const SHAFT = { width: 1.2, glow: 0.22 } as const;
/** Seconds that the pillars of the later tolls stay bright beyond the first one. With less the last of them is now and then too short for the reference (light-pillar). */
const LINGER = 0.03;

/** Fast flash and slow afterglow since toll `n`. */
const since = (p: F, n: number, seconds: number): F => ss(at(n) - 0.004, at(n), p).mul(span(p, at(n), at(n) + seconds / DURATION).oneMinus()) as F;
const tollNow = (p: F, seconds: number): F => since(p, 0, seconds).add(since(p, 1, seconds)).add(since(p, 2, seconds)).clamp(0, 1) as F;
/** Which toll strikes pillar `i`: one in the middle, then rings of four. */
const strike = (i: F): F => select(i.lessThan(0.5), at(0), select(i.lessThan(4.5), at(1), at(2))) as unknown as F;
const foot = (c: Ctx): V3 => {
  const outer = ss(4, 5, c.i);
  // Counted from the side of the camera: a pillar that stands before the hero would hide him.
  const clear = camLocal.x.atan(camLocal.z).add(c.seed.sub(0.5).mul(0.2)).add(mix(TAU / 8, TAU / 11, outer));
  const a = c.i.mul(TAU / 4).add(mix(outer.mul(TAU / 8).add(c.seed.mul(TAU)), clear, look('tolls')));
  const r = mix(0.42, 0.72, outer).mul(c.radius);
  // The first one falls where he lands. It stands behind him as the camera sees it, so he is dark against it and not lost in it.
  const away = normalize(vec3(camLocal.x, 0, camLocal.z)).mul(-BEHIND);
  return select(c.i.lessThan(0.5), away, vec3(a.sin().mul(r), 0, a.cos().mul(r))) as unknown as V3;
};
const swing = (c: Ctx): F => {
  const s = c.t.sub(0.61);
  return s.mul(TAU / 0.8).cos().mul(0.5).mul(ss(HIT - 0.12, HIT, c.p)).mul(span(c.p, 0.5, 0.95).oneMinus().mul(0.8).add(0.2)) as F;
};
/** Metres to the crest of the ring where his blade comes down. */
const BLOW = 2.9;
/** The white disc of the reference, two frames long: its bloom lay over the hero in the middle of it, and over every warning round him. */
const LANDING: RingSpec = { ...R.gold, gain: 0.5 };
/** The same blow as a ring that is hollow from its first frame, like that of the core skill. */
const OPENING: RingSpec = { ...R.goldOpen, gain: 0.6 };
const HANG = 3.3;
const SIZE = 2.7;

function toll(n: number): (i: FxInstance) => void {
  return (i) => {
    const r = i.radius * TOLLS[n]![1];
    ring(R.shock, i.x, 0.05, i.z, r * 1.05, 0.5);
    // The blow has a white ring of its own; with a flash on top the first toll is a white disc that swallows him.
    if (n > 0 && !LOOKS.tolls) ring(R.goldFlash, i.x, 0.04, i.z, r * 0.55, 0.2);
    emitRing(E.dust, i.x, 0.1, i.z, r * 0.6, 12, 1, 0.12, 1.4);
    emitRing(E.spark, i.x, 0.3, i.z, r * 0.7, 14, 1, 0.5, 1.1);
    emit(E.holyMote, i.x, 0.3, i.z, 10, 0, 1, 0, 1.4);
    light(i.x, 2.6, i.z, 0xffecc8, 55 + n * 22, 12, 0.34);
  };
}

/** A bell of light swings above the place where the hero comes down; each of its three tolls drops pillars and drives a ring further out. */
export default preset({
  id: 'requiem', duration: DURATION, impactAt: HIT, pool: 1,
  build(b) {
    b.ground('sigil', {
      reach: 1.06,
      look(g) {
        const m = g.q.mul(g.radius) as V2;
        const charge = ss(LIFT, HIT * 0.8, g.p).mul(ss(HIT + 0.03, HIT, g.p));
        const draw = easeOut(g.p, LIFT, HIT, 2);
        const arc = ss(draw, draw.sub(0.05) as F, g.a.div(TAU).add(0.5) as F);
        const thin = line(g.r, 0.5, 0.006).add(line(g.r, 0.53, 0.003)).add(line(g.r, 0.2, 0.005)).mul(arc).mul(charge).mul(0.62);
        const gather = line(g.r, draw.oneMinus().mul(0.95) as F, 0.05).mul(charge).mul(0.24);
        const lit = ss(0.62, 0, g.r).mul(tollNow(g.p, 0.4)).mul(0.36);
        const heat = tollNow(g.p, 0.9).mul(ss(1, 0.2, g.r));
        const split = cracks(m, g.seed, heat as F).mul(heat.pow(1.6)).mul(0.5);
        const scorch = ss(0.95, 0.3, g.r.add(noise(m.mul(0.1) as V2).r.sub(0.5).mul(0.4)) as F).mul(ss(HIT, HIT + 0.03, g.p)).mul(ss(1, 0.75, g.p)).mul(0.42) as F;
        return { glow: ramp(thin.add(gather).add(lit).add(split).clamp(0, 1) as F, GOLD), paint: rgb(0x0b0a09), alpha: scorch };
      },
    });
    b.ground('rings', {
      reach: 1.12, order: 24,
      look(g) {
        const rag = noise(vec2(g.a.div(TAU).mul(4), g.seed) as V2).b;
        let heat = ss(0, 1, g.p).mul(0) as F;
        for (let n = 0; n < TOLLS.length; n++) {
          const f = easeOut(g.p, at(n), at(n) + 0.17, 2).mul(TOLLS[n]![1]);
          const fade = since(g.p, n, 0.62).mul(n > 0 ? mix(1, 0.62, look('tolls')) : 1);
          const crest = line(g.r, f as F, 0.016).mul(0.95).add(line(g.r, f.mul(0.94) as F, 0.05).mul(rag).mul(0.5));
          heat = heat.add(crest.mul(fade).mul(rag.mul(0.5).add(0.65))) as F;
        }
        return { glow: ramp(heat.clamp(0, 1) as F, GOLD) };
      },
    });
    b.card('pillars', {
      count: PILLARS, at: foot,
      width: (c) => mix(1.15, mix(2.2, SHAFT.width, look('beam')), ss(0.6, 0.4, c.i)) as unknown as F,
      height: (c) => easeOut(c.p, strike(c.i).sub(0.012) as F, strike(c.i).add(0.008) as F, 2).mul(9.5) as F,
      look(c, x, y) {
        const s = strike(c.i);
        const k = c.p.sub(s).mul(DURATION);
        // The first is over soonest: he stands right before it.
        const later = ss(0.4, 0.6, c.i).mul(LINGER);
        const core = ss(-0.02, 0.01, k as F).mul(ss(mix(0.19, later.add(0.12), look('tolls')) as F, mix(0.07, later.add(0.03), look('tolls')) as F, k as F)) as F;
        const ghost = ss(0.06, 0.14, k as F).mul(ss(0.56, 0.2, k as F)) as F;
        const lit = pillar(x, y, c.t, c.seed.add(c.i.mul(0.217)) as F, core, ghost, GOLD);
        // Seen from above a pillar ends in the front half of a circle, not in a straight cut.
        const rim = x.mul(x).oneMinus().max(0).sqrt().oneMinus().mul(0.12);
        const dim = mix(1, SHAFT.glow, ss(0.6, 0.4, c.i).mul(look('beam')));
        return { ...lit, glow: lit.glow!.mul(dim).mul(ss(rim, rim.add(0.035) as F, y)) as V3 };
      },
    });
    b.ghost('bell', {
      geometry: 'bell',
      place(c, p, n) {
        const a = swing(c);
        const hung = p.sub(vec3(0, 0.95, 0)) as V3;
        return { p: rotZ(hung, a).mul(SIZE).add(vec3(0, HANG + SIZE * 0.95, 0)) as V3, n: rotZ(n, a) };
      },
      look(c, p, f) {
        const here = ss(LIFT, HIT * 0.8, c.p).mul(ss(0.95, 0.6, c.p));
        const bands = line(p.y, 0.12, 0.02).add(line(p.y, 0.62, 0.014)).mul(0.35);
        const rim = f.oneMinus().pow(1.8);
        const ringing = tollNow(c.p, 0.3);
        const veil = noise(vec2(p.x.add(p.z).mul(0.4), p.y.mul(0.5).sub(c.t.mul(0.12))) as V2).r;
        const heat = rim.mul(0.5).add(bands).add(sq(f).mul(0.1)).mul(veil.mul(0.6).add(0.5)).mul(ringing.mul(1).add(0.75)).mul(here);
        return { glow: ramp(heat.clamp(0, 1) as F, GOLD), body: rgb(0x6e5a34), alpha: here.mul(0.24) as F };
      },
    });
    b.strip('dive', {
      place(c, u, v) {
        // The last stretch of his path: he comes from behind and above.
        const back = c.len.mul(-(HIT - DIVE) / (HIT - LIFT)) as F;
        return ribbon(vec3(0, LEAP.height + 1.2, back) as V3, vec3(0, 0.3, 0) as V3, u, v, u.mul(0.5).add(0.12) as F);
      },
      look(c, u, v) {
        const head = span(c.p, DIVE, HIT);
        const drawn = ss(head.add(0.02) as F, head.sub(0.06) as F, u).mul(ss(head.sub(1.1) as F, head.sub(0.1) as F, u));
        const heat = line(v, 0.5, 0.16).add(line(v, 0.5, 0.34).mul(0.3)).mul(drawn).mul(ss(DIVE, DIVE + 0.006, c.p)).mul(ss(HIT + 0.05, HIT, c.p)).mul(0.8);
        return { glow: ramp(heat.clamp(0, 1) as F, GOLD) };
      },
    });
    b.stream(LIFT, HIT, 42, (i) => emitRing(E.holyMote, i.x, 0.1, i.z, i.radius * 0.5, 1, -0.7, 0.7, 1));
    TOLLS.forEach((_, n) => b.cue(at(n), toll(n)));
    b.stream(HIT, 0.8, 24, (i) => emitRing(E.holyMote, i.x, 0.1, i.z, i.radius * 0.55, 1, 0.1, 1, 1.1));
    b.cue(HIT, (i) => {
      ring(LOOKS.landing ? OPENING : LANDING, i.x, 0.05, i.z, BLOW, 0.26);
      emitRing(E.stone, i.x, 0.1, i.z, 0.8, 16, 0.8, 1, 1.2);
      decal('crack', i.x, i.z, i.yaw, BLOW * 1.25);
    });
    b.cue(at(2), (i) => decal('scorch', i.x, i.z, i.yaw, i.radius * 0.6));
  },
});
