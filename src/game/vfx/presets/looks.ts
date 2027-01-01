import { float, mix, normalView, positionViewDirection, uv, vec2, vec3 } from 'three/tsl';
import { look as switched } from '../../render/uniforms';
import { facing, line, noise, ramp, rgb, sq, ss, span, TAU, win, type F, type GOLD, type Look, type SolidLook, type V2, type V3 } from '../shared';

type Stops = typeof GOLD;

/** Progress where the shells of the guard skills start to break. */
export const SHELL_END = 0.93;

/** Uv per metre of the crack channel: one slab-sized cell per 0.9 m. */
const CRACK_SCALE = 0.16;

/** Glowing crack network on the floor, 0..1. `m` in metres, `open` 0..1 how far the cracks have opened. */
export const cracks = (m: V2, seed: F, open: F | number): F => {
  const at = m.mul(CRACK_SCALE).add(vec2(seed.mul(7.3), seed.mul(3.1)));
  const wide = noise(at as V2).g;
  const fine = noise(at.mul(2.7).add(0.37) as V2).g;
  const o = typeof open === 'number' ? float(open) : open;
  return ss(o.mul(-0.55).add(0.98) as F, 1.02, wide).add(ss(o.mul(-0.4).add(1.02) as F, 1.05, fine).mul(0.45)).clamp(0, 1) as F;
};

/**
 * Ground that a blow of fire has just blackened: streaks run out from the middle, and the floor shows between them. `m` in
 * metres, `r` 0..1 and `a` the angle from the middle, `net` the glowing cracks, which keep a dark bed of their own.
 */
export const charred = (m: V2, r: F, a: F, seed: F, net: F): { paint: V3; cover: F } => {
  const turn = a.div(TAU) as F;
  // Whole numbers of the picture go round the circle, so that there is no seam.
  const wide = noise(vec2(turn.mul(3), r.mul(0.09).add(seed)) as V2).r;
  const fine = noise(vec2(turn.mul(9), r.mul(0.22).add(seed.mul(3.7))) as V2).b;
  const patch = noise(m.mul(0.31).add(seed.mul(5.3)) as V2).r;
  const grit = noise(m.mul(1.9).add(seed)).a.sub(0.5) as F;
  const ray = wide.mul(0.62).add(fine.mul(0.38)) as F;
  const streak = ss(0.43, 0.56, ray.add(patch.sub(0.5).mul(0.3)).add(grit.mul(0.14)) as F);
  const body = mix(float(0.74), streak.mul(0.68), ss(0.04, 0.46, r)).mul(patch.mul(0.5).add(0.72));
  const edge = ss(1, 0.7, r.sub(ray.sub(0.5).mul(0.9)).add(grit.mul(0.2)) as F);
  return { paint: mix(rgb(0x0a0706), rgb(0x2a201a), patch.add(grit.mul(0.6)).clamp(0, 1)) as V3, cover: body.mul(edge).max(net.mul(0.85)).clamp(0, 1) as F };
};

/** Cover of a frozen floor, 0..1: feathers of ice with the ground showing between them. `m` in metres. */
export const rime = (m: V2, seed: F): F => {
  const n = noise(m.mul(0.21).add(vec2(seed.mul(4.1), seed.mul(9.7))) as V2);
  const fine = noise(m.mul(0.83).add(seed) as V2);
  return ss(0.42, 1.02, n.r.mul(0.6).add(n.b.mul(0.42)).add(fine.b.sub(0.5).mul(0.5)) as F);
};

/**
 * Skin of a crystal of the geometry `spike`: dark clear depths, pale cracks and edges, rime at its foot. `p` in the crystal,
 * 0..1 up; `seed` tells one from the next. `heat` is light that the effect adds; `plain` is how it looked before.
 */
export const icy = (p: V3, seed: F, heat: V3 | null, plain: { color: V3; emissive: V3; roughness: number }): SolidLook => {
  const on = switched('ice');
  const y = p.y.clamp(0, 1) as F;
  const across = (normalView.dot(positionViewDirection) as F).saturate().oneMinus() as F;
  const n = noise(vec2(p.x.add(p.z.mul(0.7)).mul(0.34).add(seed.mul(3.17)), p.y.mul(0.3).add(seed.mul(1.73))) as V2);
  const edge = ss(0.11, 0.02, uv().x.min(uv().y) as F);
  const crack = ss(0.055, 0.01, n.r.sub(0.5).abs() as F).mul(ss(0.38, 0.6, n.b)) as F;
  const foot = ss(0.55, 0.08, y.add(n.b.sub(0.5).mul(0.8)) as F);
  const white = edge.mul(n.g.mul(0.5).add(0.28)).max(crack.mul(0.6)).max(foot.mul(0.85)) as F;
  const clear = mix(rgb(0x2f6079), rgb(0xa6d0e4), across.mul(0.5).add(y.mul(0.55)).clamp(0, 1));
  const glow = vec3(0.3, 0.66, 1).mul(y.mul(y).mul(0.1).add(edge.mul(0.07)).add(0.018)) as V3;
  return {
    color: mix(plain.color, mix(clear, rgb(0xe2eff6), white), on) as V3,
    emissive: mix(plain.emissive, heat ? glow.add(heat) : glow, on) as V3,
    roughness: mix(float(plain.roughness), mix(float(0.12), float(0.7), foot.max(crack)), on) as F,
  };
};

/**
 * Blade smear: cream-hot outer rim, translucent streaked body, smoky tail. `u` runs along the swing, `v` from hilt to tip;
 * `head` 0..1 is where the blade is now and `tail` how much of the swing stays visible behind it.
 */
export const smear = (u: F, v: F, head: F, tail: number, fade: F, seed: F, stops: Stops, smoke: number): Look => {
  const age = head.sub(u) as F;
  const behind = ss(0, 0.02, age);
  const trail = span(age, 0, tail).oneMinus().mul(behind) as F;
  const streak = noise(vec2(u.mul(0.42).add(seed.mul(7)), v.mul(1.25).add(seed)) as V2).b;
  const sheet = ss(0, 0.75, v).mul(ss(1, 0.94, v)) as F;
  const torn = ss(0.12, 0.72, streak.add(v.mul(0.4)).sub(age.mul(0.6)) as F).mul(sheet) as F;
  const rim = line(v, 0.88, 0.045).mul(trail.pow(2.3)) as F;
  const edge = line(age, 0.01, 0.035).mul(win(v, 0.35, 0.92, 0.25)) as F;
  const heat = rim.mul(0.9).add(edge.mul(0.55)).add(torn.mul(trail.pow(1.8)).mul(0.36)).mul(fade) as F;
  return { glow: ramp(heat.clamp(0, 1) as F, stops), body: rgb(smoke), alpha: torn.mul(trail.sqrt()).mul(fade).mul(0.78) as F };
};

/** Fire that climbs: `x` along the wall (any scale), `y` 0..1 up, `heat` 0..1 strength. */
export const flame = (x: F, y: F, t: F, seed: F, heat: F, stops: Stops, smoke: number): Look => {
  const slow = noise(vec2(x.mul(0.5).add(seed.mul(5)), y.mul(0.4).sub(t.mul(0.9))) as V2).r;
  const lick = noise(vec2(x.mul(1.4).add(slow.mul(0.18)).add(seed.mul(9)), y.mul(0.75).sub(t.mul(1.7))) as V2).b;
  const shape = lick.mul(0.75).add(slow.mul(0.5)).sub(y.mul(1.05)).add(heat.mul(0.5)).sub(0.32) as F;
  const fire = ss(-0.02, 0.92, shape).mul(ss(0, 0.06, y)) as F;
  const soot = ss(-0.16, 0.2, shape).mul(ss(1, 0.55, y)).mul(ss(0, 0.1, y)) as F;
  return { glow: ramp(fire.mul(heat).clamp(0, 1) as F, stops), body: rgb(smoke), alpha: soot.mul(heat).mul(0.6) as F };
};

/** Column of light: white core, coloured sheath, ember lightning crawling in it once the core has gone. `core` and `ghost` 0..1. */
export const pillar = (x: F, y: F, t: F, seed: F, core: F, ghost: F, stops: Stops): Look => {
  const wob = noise(vec2(seed.mul(3.7), y.mul(0.5).sub(t.mul(1.1))) as V2).r.sub(0.5).mul(0.22) as F;
  const d = x.add(wob).abs() as F;
  const ends = ss(1, 0.55, y);
  const heart = line(d, 0, 0.16).mul(core) as F;
  const sheath = sq(ss(0.85, 0, d)).mul(core).mul(0.42) as F;
  const vein = noise(vec2(x.mul(0.22).add(seed.mul(5)), y.mul(0.85).sub(t.mul(0.5))) as V2).b;
  const crawl = ss(0.72, 0.9, vein).mul(ss(0.75, 0.1, d)).mul(ghost).mul(0.55) as F;
  return { glow: ramp(heart.add(sheath).add(crawl).mul(ends).clamp(0, 1) as F, stops) };
};

/** Heat of a boiling ball inside a card: `x` -1..1, `y` 0..1. */
export const ball = (x: F, y: F, t: F, seed: F): F => {
  const d = vec2(x, y.sub(0.5).mul(2)).length() as F;
  const boil = noise(vec2(x.mul(0.3).add(seed.mul(3)), y.mul(0.3).sub(t.mul(0.35))) as V2).b;
  return ss(0.95, 0.1, d.add(boil.sub(0.5).mul(0.35)) as F).mul(ss(1, 0.8, d)) as F;
};

/** Point of a dome around the hero: `u` around, `v` from the ground to the top. */
export const domePoint = (u: F, v: F, radius: F | number, height: F | number): V3 => {
  const a = u.mul(Math.PI * 2);
  const e = v.mul(Math.PI * 0.5);
  const flat = e.cos().mul(radius);
  return vec3(a.sin().mul(flat), e.sin().mul(height), a.cos().mul(flat)) as unknown as V3;
};

/**
 * Reliquary shell: broken arcs and leaded plates in rows that turn against each other. `turn` in rows' own cells, `gaps`
 * 0..1 how many plates are missing.
 */
export const plates = (u: F, v: F, p: V3, turn: F, seed: F, gaps: F): { line: F; face: F; rim: F } => {
  const row = v.mul(3).floor();
  const way = row.mod(2).mul(2).sub(1);
  const cell = u.mul(12).add(turn.mul(way)).add(row.mul(0.5));
  const id = cell.floor().mod(12).add(row.mul(17)).add(seed.mul(91).floor());
  const hash = id.mul(12.9898).sin().mul(43758.5453).fract() as F;
  const there = ss(gaps, gaps.add(0.08) as F, hash);
  const x = cell.fract().sub(0.5).abs().mul(2) as F;
  const y = v.mul(3).fract().sub(0.5).abs().mul(2) as F;
  const border = x.max(y) as F;
  const frame = win(border, 0.8, 0.86, 0.05).mul(there) as F;
  // The mark on every plate is a nail: a stroke with a head.
  const mark = ss(0.14, 0.05, x).mul(ss(0.55, 0.45, y)).add(ss(0.34, 0.24, x).mul(line(v.mul(3).fract() as F, 0.74, 0.05))).mul(there) as F;
  const n = vec3(p.x, p.y, p.z);
  const rim = facing(p, n as V3).oneMinus().pow(2) as F;
  return { line: frame.add(mark.mul(0.8)).clamp(0, 1) as F, face: ss(0.86, 0.7, border).mul(there) as F, rim };
};
