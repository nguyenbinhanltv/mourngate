import { mix, normalize, select, vec2, vec3 } from 'three/tsl';
import { E, R } from '../particles';
import { alignY, easeIn, easeOut, emit, emitRing, light, line, noise, preset, punch, ramp, rgb, ring, rng, rnd, rotY, span, ss, TAU, UMBRA, type Ctx, type F, type V2, type V3 } from '../shared';

const CHAINS = 8;
const LINKS = 13;
const HIT = 0.14;
const SNAP = 0.2;
const TAUT = 0.32;
const LET_GO = 0.68;

const angleOf = (n: F, seed: F): F => n.add(rnd(n, 1).mul(0.5)).div(CHAINS).add(seed).mul(TAU) as F;

/** Point `s` 0..1 along chain `n`: it shoots up from the rim, bows over and snaps taut into the middle. */
const chainPoint = (c: Ctx, n: F, s: F): V3 => {
  const a = angleOf(n, c.seed);
  const dir = vec2(a.sin(), a.cos());
  const pull = easeIn(c.p, SNAP, TAUT, 2);
  const high = rnd(n, 2).mul(0.9).add(2);
  const rim = c.radius.mul(rnd(n, 4).mul(0.12).add(0.88));
  const free = vec3(dir.x.mul(rim.mul(s.mul(s).mul(-0.42).add(1))), s.mul(Math.PI * 0.62).sin().mul(high), dir.y.mul(rim.mul(s.mul(s).mul(-0.42).add(1))));
  const slack = s.mul(s.oneMinus()).mul(1.1).mul(span(c.p, SNAP, TAUT + 0.05).oneMinus());
  const taut = vec3(dir.x.mul(rim).mul(s.mul(0.96).oneMinus()), s.mul(0.95).add(slack), dir.y.mul(rim).mul(s.mul(0.96).oneMinus()));
  const shake = c.t.mul(70).add(n.mul(2.1)).sin().mul(0.05).mul(s.mul(Math.PI).sin()).mul(span(c.p, TAUT, LET_GO).oneMinus()).mul(pull);
  const sink = easeIn(c.p, LET_GO, 0.95, 2).mul(1.6);
  return mix(free, taut, pull).add(vec3(0, shake.sub(sink), 0)) as unknown as V3;
};

/** A dark circle opens, chains burst from its rim, bow over a nail in the middle and snap everyone inwards. */
export default preset({
  id: 'gallowschains', duration: 1.45, impactAt: HIT, pool: 2,
  light: { color: 0xd8ccff, intensity: 34, radius: 9 },
  build(b) {
    b.ground('pit', {
      look(g) {
        const open = easeOut(g.p, 0, HIT, 3);
        const close = ss(0.98, LET_GO, g.p);
        const m = g.q.mul(g.radius) as V2;
        const swirl = noise(vec2(g.a.div(TAU).mul(2).add(g.r.mul(0.7)).add(g.t.mul(0.25)), g.r.mul(0.8).sub(g.t.mul(0.3))) as V2).r;
        const ragged = noise(m.mul(0.2).add(g.seed) as V2).r.sub(0.5).mul(0.16) as F;
        const reach = g.r.add(ragged) as F;
        const disc = ss(open, open.sub(0.16) as F, reach).mul(close) as F;
        const gaps = ss(0.35, 0.6, noise(vec2(g.a.div(TAU).mul(2).sub(g.t.mul(0.12)), g.seed) as V2).b);
        const edge = line(g.r, open.mul(0.96) as F, 0.022).mul(gaps).mul(0.62) as F;
        const wisps = ss(0.62, 0.85, swirl).mul(disc).mul(0.22) as F;
        const centre = punch(g.p, TAUT, 0.02, 0.7, 2).mul(ss(0.5, 0, g.r)).mul(0.6) as F;
        const burst = punch(g.p, HIT + 0.005, 0.015, 0.3, 3).mul(line(g.r, 0.92, 0.05)).mul(gaps.mul(0.6).add(0.4)) as F;
        return { glow: ramp(edge.mul(close).add(wisps).add(centre).add(burst).clamp(0, 1) as F, UMBRA), paint: rgb(0x08070d), alpha: disc.mul(swirl.mul(0.25).add(0.7)) as F };
      },
    });
    b.solid('chains', {
      rooted: true,
      geometry: 'link', count: CHAINS * LINKS, shadow: true,
      place(c, p, n) {
        const chain = c.i.div(LINKS).floor() as F;
        const k = c.i.sub(chain.mul(LINKS)) as F;
        const s = k.add(0.5).div(LINKS) as F;
        const at = chainPoint(c, chain, s);
        const dir = normalize(chainPoint(c, chain, s.add(0.03) as F).sub(chainPoint(c, chain, s.sub(0.03) as F))) as unknown as V3;
        const grown = easeOut(c.p, HIT - 0.01, SNAP - 0.01, 2).mul(1.1);
        const size = ss(0, 0.06, grown.sub(s) as F).mul(0.5).mul(ss(1, 0.92, c.p));
        const turn = select(k.mod(2).lessThan(0.5), 0, Math.PI / 2) as unknown as F;
        return { p: alignY(rotY(p.mul(size) as V3, turn), dir).add(at) as V3, n: alignY(rotY(n, turn), dir) };
      },
      look(c, p) {
        const chain = c.i.div(LINKS).floor();
        const s = c.i.sub(chain.mul(LINKS)).add(0.5).div(LINKS);
        const hot = punch(c.p, HIT + 0.03, 0.02, 0.36, 1.5).mul(ss(0.35, 1, s as F)).add(punch(c.p, TAUT, 0.03, 0.6, 2).mul(0.7)) as F;
        return { color: rgb(0x34373c), roughness: 0.42, metalness: 0.75, emissive: ramp(hot.mul(0.6).add(ss(0.1, 0.5, p.y.abs() as F).mul(0.06)) as F, UMBRA) };
      },
    });
    b.solid('nail', {
      rooted: true,
      geometry: 'nail', shadow: true,
      place(c, p, n) {
        const drop = easeIn(c.p, HIT, SNAP, 2);
        const sink = easeIn(c.p, LET_GO, 0.95, 2);
        const size = ss(HIT - 0.01, HIT + 0.01, c.p).mul(1.75);
        return { p: p.mul(vec3(1.5, 1, 1.5)).mul(size).add(vec3(0, drop.oneMinus().mul(3.4).sub(sink.mul(1.9)).sub(0.28), 0)) as V3, n };
      },
      look: (c) => ({ color: rgb(0x3a3c40), roughness: 0.38, metalness: 0.8, emissive: ramp(punch(c.p, SNAP, 0.04, 0.6, 1.5).mul(0.5) as F, UMBRA) }),
    });
    b.stream(0, HIT, 60, (i) => emitRing(E.murk, i.x, 0.1, i.z, i.radius * rng.range(0.4, 0.95), 1, -0.5, 0.2, 0.9));
    b.cue(HIT, (i) => {
      emitRing(E.stone, i.x, 0.1, i.z, i.radius * 0.9, 16, -0.3, 1, 0.9);
      emitRing(E.dust, i.x, 0.1, i.z, i.radius * 0.92, 10, 0.3, 0.6, 1);
      emitRing(E.soul, i.x, 0.2, i.z, i.radius * 0.85, 10, -0.2, 1, 1.1);
    });
    b.cue(SNAP, (i) => emit(E.stone, i.x, 0.05, i.z, 8, 0, 1, 0, 0.8));
    b.cue(TAUT, (i) => {
      ring(R.umbra, i.x, 0.05, i.z, i.radius * 0.5, 0.24);
      emit(E.star, i.x, 0.9, i.z, 1, 0, 1, 0, 1.1);
      emitRing(E.spark, i.x, 0.9, i.z, 0.2, 10, 1, 0.4, 0.9);
      emitRing(E.dust, i.x, 0.1, i.z, i.radius * 0.35, 8, 1, 0.2, 1);
      light(i.x, 1.2, i.z, 0xe0d8ff, 34, 7, 0.22);
    });
    b.stream(HIT, LET_GO, 26, (i) => emitRing(E.soul, i.x, 0.2, i.z, i.radius * rng.range(0.2, 0.9), 1, -0.4, 1, 1));
  },
});
