import { mix, vec2, vec3 } from 'three/tsl';
import { E, R } from '../particles';
import { alignY, arcPoint, easeOut, emitRing, FROST, light, line, noise, preset, ramp, rgb, ring, rng, rnd, ss, TAU, UMBRA, type Ctx, type F, type V2, type V3 } from '../shared';
import { icy } from './looks';

const STORM_HIT = 0.08;
/** Seconds the funnel needs to fall apart after its hazard has ended. */
export const STORM_FADE = 0.5;
const SHARDS = 34;
const alive = (c: Ctx): F => ss(0, STORM_HIT, c.p).mul(0.35).add(ss(STORM_HIT, STORM_HIT + 0.02, c.p).mul(0.65)).mul(ss(1, 0.93, c.p)) as F;

/** A slow funnel of black snow with ice in it. It lasts as long as the hazard it follows. */
export default preset({
  id: 'starlesswinter', duration: 7, impactAt: STORM_HIT, pool: 1,
  light: { color: 0xd4ccff, intensity: 34, radius: 12 },
  build(b) {
    b.ground('eye', {
      look(g) {
        const turn = g.a.div(TAU).mul(2).sub(g.r.mul(0.8)).add(g.t.mul(0.32));
        const n = noise(vec2(turn, g.r.mul(0.7).add(g.seed)) as V2);
        const rag = n.r.sub(0.5).mul(0.26) as F;
        const area = ss(1.04, 0.72, g.r.add(rag) as F).mul(alive(g)) as F;
        const streak = ss(0.62, 0.9, n.b).mul(area).mul(g.r.mul(0.5).add(0.3)).mul(0.5);
        const edge = line(g.r, 0.98, 0.02).mul(ss(0.4, 0.62, n.b)).mul(0.44).mul(alive(g));
        return { glow: ramp(streak.add(edge) as F, FROST), paint: rgb(0x07080c), alpha: area.mul(n.r.mul(0.4).add(0.36)) as F };
      },
    });
    b.strip('funnel', {
      count: 5, order: 32,
      place(c, u, v) {
        const k = c.i.div(5);
        const open = easeOut(c.p, STORM_HIT * 0.4, STORM_HIT + 0.03, 2);
        const r = mix(0.36, 0.96, k).mul(c.radius).mul(open).mul(v.mul(0.24).add(0.9));
        const a = u.mul(TAU * 0.7).add(c.i.mul(2.4)).add(c.t.mul(mix(3.4, 2, k)));
        return arcPoint(a as F, r as F, v.mul(mix(3.2, 2, k)).add(0.05) as F, 0);
      },
      look(c, u, v) {
        const n = noise(vec2(u.mul(2).add(c.i.mul(0.37)), v.mul(0.8).add(u.mul(0.35)).add(c.seed)) as V2);
        const ends = ss(0, 0.25, u).mul(ss(1, 0.7, u)).mul(ss(0, 0.12, v)).mul(ss(1, 0.45, v));
        const veil = ss(0.35, 0.8, n.r).mul(ends).mul(alive(c));
        const snow = ss(0.7, 0.92, n.b).mul(ends).mul(alive(c));
        return { glow: ramp(snow.mul(0.42) as F, FROST), body: mix(rgb(0x181624), rgb(0xa8b8c8), snow.mul(0.6)) as unknown as V3, alpha: veil.mul(0.5).add(snow.mul(0.25)) as F };
      },
    });
    b.solid('ice', {
      geometry: 'spike', count: SHARDS,
      place(c, p, n) {
        const d = rnd(c.i, 1);
        const a = c.i.mul(2.4).add(c.t.mul(mix(4.4, 2.4, d))) as F;
        const r = d.sqrt().mul(0.8).add(0.18).mul(c.radius);
        const y = rnd(c.i, 2).add(c.t.mul(0.25)).fract().mul(2.8).add(0.1);
        const along = vec3(a.cos(), 0.18, a.sin().negate()).normalize() as unknown as V3;
        const tall = rnd(c.i, 3).mul(0.34).add(0.26).mul(alive(c)).mul(ss(3, 2.4, y as F));
        return { p: alignY(p.mul(vec3(0.15, 1, 0.15)).mul(tall) as V3, along).add(vec3(a.sin().mul(r), y, a.cos().mul(r))) as V3, n: alignY(n.mul(vec3(1, 0.15, 1)) as V3, along) };
      },
      look: (c, p) => icy(p, c.i, null, { color: rgb(0x9fc0d8), roughness: 0.2, emissive: ramp(p.y.clamp(0, 1).mul(0.2).add(0.14) as F, FROST) }),
    });
    b.card('glare', {
      order: 31, width: (c) => c.radius.mul(1.7) as F, height: () => vec2(3.4, 0).x as F,
      look(c, x, y) {
        const flicker = noise(vec2(c.t.mul(0.31), 0.3) as V2).b;
        const on = ss(0.7, 0.86, flicker).mul(alive(c)).mul(ss(1, 0, x.abs() as F)).mul(ss(1, 0.2, y)).mul(ss(0, 0.3, y));
        return { glow: ramp(on.mul(0.3) as F, UMBRA) };
      },
    });
    b.cue(STORM_HIT, (i) => {
      ring(R.frostShock, i.x, 0.05, i.z, i.radius, 0.5);
      emitRing(E.murk, i.x, 0.3, i.z, i.radius * 0.4, 14, 1, 0.3, 1.5);
      emitRing(E.mist, i.x, 0.3, i.z, i.radius * 0.6, 12, 1, 0.1, 1.5);
    });
    b.stream(0, STORM_HIT, 60, (i) => emitRing(E.frostMote, i.x, rng.range(0.1, 1.5), i.z, i.radius, 1, -1, 0.1, 1.2));
    b.stream(STORM_HIT, 0.93, 46, (i) => {
      const r = i.radius * Math.sqrt(rng.next());
      const a = rng.next() * TAU;
      const x = i.x + Math.sin(a) * r;
      const z = i.z + Math.cos(a) * r;
      const roll = rng.next();
      if (roll < 0.5) emitRing(E.frostSpark, x, rng.range(0.6, 2.4), z, 0.01, 1, 1, -0.5, 0.8);
      else if (roll < 0.8) emitRing(E.frostMote, x, rng.range(0.4, 2.2), z, 0.1, 1, 1, -0.2, 1);
      else emitRing(E.murk, x, 0.4, z, 0.1, 1, 0.6, 0.3, 1.1);
    });
    b.stream(STORM_HIT, 0.93, 1.7, (i) => light(i.x + rng.range(-2, 2), 2.2, i.z + rng.range(-2, 2), 0xd8d4ff, rng.range(18, 40), 10, 0.18));
  },
});
