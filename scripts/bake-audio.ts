/**
 * Offline sound design. Synthesises every cue of src/game/audio/cues.ts at 48 kHz, masters it to a common loudness,
 * encodes it with ffmpeg (Opus) and writes public/assets/audio/audio-manifest.json.
 *
 *   pnpm tsx scripts/bake-audio.ts                 everything except cues that came from ElevenLabs
 *   pnpm tsx scripts/bake-audio.ts --only impact.,hero.swing1   ids or id prefixes
 *   pnpm tsx scripts/bake-audio.ts --force         also replaces ElevenLabs files
 *   pnpm tsx scripts/bake-audio.ts --wav <dir>     keeps the 48 kHz WAV masters for analysis
 *   pnpm tsx scripts/bake-audio.ts --manifest      only rewrites mix data from cues.ts
 *
 * Same input, same bytes: each take is seeded by its cue id and variation.
 */
import { type ChildProcess, fork, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { type AudioCue, type AudioManifest, validateAudioManifest } from '../src/contracts/audio-manifest';
import { BAR, CUES, type CueDef, LOOP_GUARD, MUSIC_BARS } from '../src/game/audio/cues';
import { Rng } from '../src/game/core/rng';
import { SFX_PROMPTS, VOICE_LINES } from './audio-prompts';

export const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), '../public/assets/audio');
export const MANIFEST = join(OUT_DIR, 'audio-manifest.json');
export const SR = 48000;
const MAX_BYTES = 6_000_000;

export type Buf = Float32Array;
/** A constant or a function of seconds. */
type Curve = number | ((t: number) => number);

const { PI, abs, cos, exp, floor, max, min, sin, sqrt, tanh } = Math;
const TAU = PI * 2;
const len = (sec: number): number => max(1, Math.round(sec * SR));
const gainOf = (db: number): number => 10 ** (db / 20);
const hz = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

// ---------------------------------------------------------------------------------------------------------------------
// Toolkit
// ---------------------------------------------------------------------------------------------------------------------

/** 1 at the attack point, exponential fall with time constant tau. */
const pluck = (attack: number, tau: number) => (t: number): number => (t < attack ? t / attack : exp(-(t - attack) / tau));
/** Bell curve with its own width on each side of the apex. */
const swell = (apex: number, up: number, down: number) => (t: number): number => exp(-(((t - apex) / (t < apex ? up : down)) ** 2));
/** Straight lines through [seconds, value]. */
const line = (...p: readonly (readonly [number, number])[]) => (t: number): number => {
  if (t <= p[0]![0]) return p[0]![1];
  for (let i = 1; i < p.length; i++) {
    const [t1, v1] = p[i]!;
    if (t < t1) return mix(p[i - 1]![1], v1, (t - p[i - 1]![0]) / (t1 - p[i - 1]![0]));
  }
  return p[p.length - 1]![1];
};
/** Exponential glide from a to b. */
const drop = (a: number, b: number, tau: number) => (t: number): number => b + (a - b) * exp(-t / tau);

function shape(x: Buf, env: (t: number) => number): Buf {
  let a = env(0);
  for (let i = 0; i < x.length; i += 16) {
    const b = env((i + 16) / SR);
    for (let k = 0; k < 16 && i + k < x.length; k++) x[i + k]! *= a + ((b - a) * k) / 16;
    a = b;
  }
  return x;
}
function scale(x: Buf, g: number): Buf {
  for (let i = 0; i < x.length; i++) x[i]! *= g;
  return x;
}
function peakOf(x: Buf): number {
  let p = 0;
  for (let i = 0; i < x.length; i++) p = max(p, abs(x[i]!));
  return p;
}
/** Peak 1, so that layer gains mean the same thing everywhere. */
const unit = (x: Buf): Buf => scale(x, 1 / (peakOf(x) || 1));

type Colour = 'white' | 'pink' | 'brown';
function noise(r: Rng, sec: number, colour: Colour = 'white'): Buf {
  const out = new Float32Array(len(sec));
  let a = 0;
  let b = 0;
  let c = 0;
  let d = 0;
  for (let i = 0; i < out.length; i++) {
    const w = r.next() * 2 - 1;
    if (colour === 'white') out[i] = w;
    else if (colour === 'pink') {
      a = 0.99765 * a + w * 0.099046;
      b = 0.963 * b + w * 0.2965164;
      c = 0.57 * c + w * 1.0526913;
      out[i] = (a + b + c + w * 0.1848) * 0.25;
    } else {
      d = 0.996 * d + w * 0.09;
      out[i] = d;
    }
  }
  return out;
}

/** State variable filter, unity peak in band-pass, coefficients updated every 32 samples. */
function filt(x: Buf, kind: 'lp' | 'bp' | 'hp', freq: Curve, q = 0.71): Buf {
  const out = new Float32Array(x.length);
  const k = 1 / q;
  let s1 = 0;
  let s2 = 0;
  let a1 = 0;
  let a2 = 0;
  let a3 = 0;
  for (let i = 0; i < x.length; i++) {
    if (i === 0 || (typeof freq !== 'number' && (i & 31) === 0)) {
      const f = typeof freq === 'number' ? freq : freq(i / SR);
      const g = Math.tan((PI * min(max(f, 8), SR * 0.45)) / SR);
      a1 = 1 / (1 + g * (g + k));
      a2 = g * a1;
      a3 = g * a2;
    }
    const v3 = x[i]! - s2;
    const v1 = a1 * s1 + a2 * v3;
    const v2 = s2 + a2 * s1 + a3 * v3;
    s1 = 2 * v1 - s1;
    s2 = 2 * v2 - s2;
    out[i] = kind === 'lp' ? v2 : kind === 'bp' ? v1 * k : x[i]! - k * v1 - v2;
  }
  return out;
}

/** Soft clipping with a little asymmetry for even harmonics. */
function drive(x: Buf, amount: number, bias = 0.1): Buf {
  const norm = 1 / tanh(amount);
  const dc = tanh(bias * amount) * norm;
  for (let i = 0; i < x.length; i++) x[i] = tanh((x[i]! + bias) * amount) * norm - dc;
  return x;
}

/** Slow random movement in -1..1 around `rate` Hz. */
function wander(r: Rng, rate: number): (t: number) => number {
  const p = [r.next(), r.next(), r.next()].map((v) => v * TAU);
  return (t) => (sin(TAU * rate * t + p[0]!) + 0.6 * sin(TAU * rate * 1.73 * t + p[1]!) + 0.4 * sin(TAU * rate * 2.61 * t + p[2]!)) / 2;
}
/** The same, but it repeats exactly after `period` seconds. */
function wanderLoop(r: Rng, cycles: number, period: number): (t: number) => number {
  const k = [cycles, cycles * 2 + 1, cycles * 3 + 1];
  const p = k.map(() => r.next() * TAU);
  return (t) => (sin((TAU * k[0]! * t) / period + p[0]!) + 0.6 * sin((TAU * k[1]! * t) / period + p[1]!) + 0.4 * sin((TAU * k[2]! * t) / period + p[2]!)) / 2;
}

interface Mode {
  f: number;
  /** Seconds to -60 dB. */
  t60: number;
  g: number;
}
/** Sum of decaying partials: bells, plates, glass, wood. */
function modal(r: Rng, sec: number, modes: readonly Mode[], attack = 0.0004): Buf {
  const out = new Float32Array(len(sec));
  for (const m of modes) {
    if (m.f > SR * 0.45) continue;
    const w = (TAU * m.f) / SR;
    const rad = 10 ** (-3 / (m.t60 * SR));
    const c = 2 * rad * cos(w);
    const rr = rad * rad;
    const ph = r.next() * 0.6;
    let y1 = sin(ph - w) * m.g;
    let y2 = sin(ph - 2 * w) * m.g;
    const stop = min(out.length, len(m.t60 * 1.3));
    for (let i = 0; i < stop; i++) {
      const y = c * y1 - rr * y2;
      y2 = y1;
      y1 = y;
      out[i]! += y;
    }
  }
  return shape(out, (t) => 1 - exp(-t / attack));
}
/** Resonator bank driven by any signal: scraping metal, helmets, stone. */
function ring(x: Buf, modes: readonly Mode[]): Buf {
  const out = new Float32Array(x.length);
  for (const m of modes) {
    const w = (TAU * m.f) / SR;
    const rad = 10 ** (-3 / (m.t60 * SR));
    const c = 2 * rad * cos(w);
    const rr = rad * rad;
    const g = sqrt((1 - rr) / 2) * m.g;
    let x1 = 0;
    let x2 = 0;
    let y1 = 0;
    let y2 = 0;
    for (let i = 0; i < x.length; i++) {
      const y = g * (x[i]! - x2) + c * y1 - rr * y2;
      x2 = x1;
      x1 = x[i]!;
      y2 = y1;
      y1 = y;
      out[i]! += y;
    }
  }
  return out;
}

interface Debris {
  count: number;
  start?: number;
  /** Mean delay after the start, exponential: dense first, sparse later. */
  spread: number;
  f: readonly [number, number];
  /** Decay per grain, seconds. */
  t: readonly [number, number];
  /** 0 gritty noise .. 1 pure ring. */
  tone: number;
}
/** Cloud of small grains: grit, bone chips, ice, embers, coins. */
function debris(r: Rng, sec: number, o: Debris): Buf {
  const out = new Float32Array(len(sec));
  for (let k = 0; k < o.count; k++) {
    const t0 = (o.start ?? 0) - Math.log(1 - r.next() * 0.999) * o.spread;
    const f = o.f[0] * (o.f[1] / o.f[0]) ** r.next();
    const tau = r.range(o.t[0], o.t[1]);
    const g = (0.15 + 0.85 * r.next() ** 2.5) * exp((-(t0 - (o.start ?? 0)) / (o.spread * 4)));
    const i0 = floor(t0 * SR);
    const n = min(out.length - i0, len(tau * 6));
    const w = (TAU * f) / SR;
    const fall = exp(-1 / (tau * SR));
    let a = g;
    let hold = 1;
    for (let i = 0; i < n; i++) {
      if ((i & 3) === 0) hold = r.next() * 2 - 1;
      out[i0 + i]! += sin(w * i) * a * (o.tone + (1 - o.tone) * hold) * min(1, i / 12);
      a *= fall;
    }
  }
  return out;
}

/** Sine with falling pitch: the body of every heavy hit. */
function thump(sec: number, from: number, to: number, tauF: number, tauA: number, hard = 1.6): Buf {
  const out = new Float32Array(len(sec));
  const f = drop(from, to, tauF);
  let ph = 0;
  for (let i = 0; i < out.length; i++) {
    ph += (TAU * f(i / SR)) / SR;
    out[i] = sin(ph);
  }
  return drive(shape(out, pluck(0.0015, tauA)), hard, 0.05);
}
/** Very short broadband edge. */
const snap = (r: Rng, tau: number, low = 1200, high = 9000): Buf => unit(shape(filt(filt(noise(r, tau * 8 + 0.01), 'hp', low), 'lp', high), pluck(0.0003, tau)));

interface Whoosh {
  sec: number;
  apex: number;
  lo: number;
  hi: number;
  body?: number;
  edge?: number;
  up?: number;
  down?: number;
}
/** Air pushed aside: two resonances climb to the apex and fall again, over low body and a thin edge. */
function whoosh(r: Rng, o: Whoosh): Buf {
  const env = swell(o.apex, o.up ?? o.apex * 0.48, o.down ?? (o.sec - o.apex) * 0.38);
  const f = (t: number): number => o.lo * (o.hi / o.lo) ** env(t);
  const flutter = wander(r, 17);
  const a = shape(filt(noise(r, o.sec, 'pink'), 'bp', f, 2.2), env);
  const b = shape(filt(noise(r, o.sec), 'bp', (t) => f(t) * 2.4, 2.8), (t) => env(t) ** 1.6);
  const low = shape(filt(noise(r, o.sec, 'brown'), 'lp', o.lo * 0.9), env);
  const top = shape(filt(noise(r, o.sec), 'hp', 5200), (t) => env(t) ** 3.5);
  const out = new Float32Array(a.length);
  for (let i = 0; i < out.length; i++) out[i] = a[i]! * 2.4 + b[i]! * 0.8 + low[i]! * (o.body ?? 0.5) + top[i]! * (o.edge ?? 0.12);
  return unit(shape(out, (t) => 1 + 0.22 * flutter(t)));
}

// Partials of a cast church bell relative to the strike note, their level and relative decay.
const BELL = [[0.5, 0.5, 1.7], [1, 0.6, 1], [1.183, 0.7, 0.85], [1.506, 0.32, 0.6], [2, 1, 0.55], [2.514, 0.35, 0.36], [2.662, 0.3, 0.33], [3.011, 0.42, 0.29], [4.166, 0.3, 0.18], [5.433, 0.2, 0.12], [6.796, 0.13, 0.08], [8.215, 0.09, 0.055]] as const;
/** `crack` adds the rattle of a split bell. */
function bell(r: Rng, sec: number, f: number, o: { t60?: number; bright?: number; crack?: number; soft?: number } = {}): Buf {
  const t60 = o.t60 ?? sec;
  const bright = o.bright ?? 1;
  const modes: Mode[] = [];
  BELL.forEach(([ratio, g, d], i) => {
    const wobble = f * ratio * r.range(0.0006, 0.0022);
    const level = g * bright ** (i * 0.35) * 1.09 ** i;
    modes.push({ f: f * ratio + wobble, t60: t60 * d, g: level * 0.55 }, { f: f * ratio - wobble, t60: t60 * d * 0.93, g: level * 0.45 });
  });
  const out = modal(r, sec, modes, o.soft ?? 0.0008);
  const strike = shape(filt(noise(r, 0.12), 'bp', f * 6, 0.8), pluck(0.0005, 0.007));
  for (let i = 0; i < strike.length && i < out.length; i++) out[i]! += strike[i]! * 1.6 * bright * (o.soft ? 0 : 1);
  if (o.crack) {
    const grit = filt(noise(r, sec), 'bp', f * 7, 0.9);
    for (let i = 0; i < out.length; i++) out[i]! += grit[i]! * max(0, out[i]!) ** 1.5 * o.crack;
    drive(out, 1 + o.crack * 0.6, 0.18);
  }
  return unit(out);
}

const VOWELS = {
  a: { f: [620, 1060, 2300, 2700, 3300], g: [1, 0.5, 0.3, 0.26, 0.1] },
  e: { f: [410, 1650, 2400, 2850, 3300], g: [1, 0.28, 0.32, 0.22, 0.1] },
  i: { f: [270, 1800, 2600, 3100, 3500], g: [1, 0.12, 0.2, 0.12, 0.05] },
  o: { f: [420, 780, 2400, 2650, 3000], g: [1, 0.38, 0.1, 0.1, 0.03] },
  u: { f: [340, 620, 2350, 2650, 3000], g: [1, 0.2, 0.05, 0.05, 0.02] },
} as const;
type Vowel = keyof typeof VOWELS;
type VowelPath = readonly (readonly [number, Vowel])[];
/** Mouth: five moving resonances. `tract` below 1 = bigger creature. */
function mouth(x: Buf, path: VowelPath, tract = 1, sharp = 1): Buf {
  const out = new Float32Array(x.length);
  for (let k = 0; k < 5; k++) {
    const f = line(...path.map(([t, v]) => [t, VOWELS[v].f[k]! * tract] as const));
    const g = line(...path.map(([t, v]) => [t, VOWELS[v].g[k]!] as const));
    const y = shape(filt(x, 'bp', f, (4 + k * 3) * sharp), g);
    for (let i = 0; i < out.length; i++) out[i]! += y[i]!;
  }
  return out;
}

interface Throat {
  sec: number;
  f0: Curve;
  jitter?: number;
  /** 0..1: every second pulse weaker, the octave-down growl. */
  sub?: number;
  /** Air noise mixed into the open phase. */
  breath?: number;
  /** Random amplitude roughness. */
  rough?: number;
  vibrato?: number;
}
/** Air flow through the folds over one cycle: opens slowly, closes fast, stays shut for the rest. */
const FLOW = Float32Array.from({ length: 4097 }, (_, i) => {
  const p = i / 4096;
  return p < 0.4 ? 0.5 - 0.5 * cos((PI * p) / 0.4) : p < 0.62 ? cos((PI * (p - 0.4)) / 0.44) : 0;
});
/** Vocal folds: a train of flow pulses with human (or not so human) irregularity. */
function throat(r: Rng, o: Throat): Buf {
  const out = new Float32Array(len(o.sec));
  const drift = wander(r, 3.1);
  const vibPhase = r.next() * TAU;
  const vibRate = r.range(4.8, 5.7);
  const breath = o.breath ?? 0;
  let phase = r.next();
  let amp = 1;
  let odd = false;
  let last = 0;
  let speed = 1;
  let f = 0;
  for (let i = 0; i < out.length; i++) {
    if ((i & 15) === 0) {
      const t = i / SR;
      f = (typeof o.f0 === 'number' ? o.f0 : o.f0(t)) * (1 + 0.012 * drift(t) + (o.vibrato ?? 0) * sin(TAU * vibRate * t + vibPhase));
    }
    phase += (f * speed) / SR;
    if (phase >= 1) {
      phase -= 1;
      odd = !odd;
      speed = 1 + (r.next() * 2 - 1) * (o.jitter ?? 0.01);
      amp = (odd ? 1 - (o.sub ?? 0) : 1) * (1 - (o.rough ?? 0) * r.next());
    }
    const x = phase * 4096;
    const k = x | 0;
    const flow = FLOW[k]! + (FLOW[k + 1]! - FLOW[k]!) * (x - k);
    const v = (flow - last) * (SR / (f * 6)) * amp;
    last = flow;
    out[i] = breath > 0 ? v + breath * (r.next() * 2 - 1) * (0.35 + flow) : v;
  }
  return out;
}
interface Growl extends Throat {
  path: VowelPath;
  tract: number;
  env: (t: number) => number;
  hard?: number;
}
const growl = (r: Rng, o: Growl): Buf => unit(drive(unit(shape(mouth(throat(r, o), o.path, o.tract), o.env)), o.hard ?? 2, 0.15));
/** Unvoiced breath through the same mouth. */
const whisper = (r: Rng, sec: number, path: VowelPath, tract: number, env: (t: number) => number): Buf =>
  unit(shape(mouth(noise(r, sec, 'pink'), path, tract, 1.3), env));

/** Flames: turbulent low roar with crackles. */
function fire(r: Rng, sec: number, env: (t: number) => number, bright = 1): Buf {
  const gust = wander(r, 9);
  const roar = shape(filt(noise(r, sec, 'brown'), 'lp', (t) => 180 + 1500 * bright * env(t)), (t) => env(t) * (0.75 + 0.35 * gust(t)));
  const hiss = shape(filt(noise(r, sec, 'pink'), 'bp', (t) => 700 + 2400 * bright * env(t), 0.7), (t) => env(t) ** 1.4 * (0.6 + 0.5 * gust(t * 1.7)));
  const pops = shape(debris(r, sec, { count: floor(46 * sec), spread: sec * 0.6, f: [900, 5200], t: [0.0008, 0.005], tone: 0.2 }), (t) => 0.3 + 0.7 * env(t));
  const out = unit(roar);
  for (let i = 0; i < out.length; i++) out[i]! += hiss[i]! * 1.1 + pops[i]! * 0.4;
  return unit(out);
}
/** Glass and ice: grains with several high partials each. */
function shards(r: Rng, sec: number, o: { count: number; spread: number; f: readonly [number, number]; t60: readonly [number, number]; start?: number }): Buf {
  const out = new Float32Array(len(sec));
  for (let k = 0; k < o.count; k++) {
    const t0 = (o.start ?? 0) - Math.log(1 - r.next() * 0.999) * o.spread;
    if (t0 > sec - 0.02) continue;
    const f = o.f[0] * (o.f[1] / o.f[0]) ** r.next();
    const t60 = r.range(o.t60[0], o.t60[1]);
    const g = (0.2 + 0.8 * r.next() ** 2) * exp(-(t0 - (o.start ?? 0)) / (o.spread * 3));
    const s = modal(r, min(t60 * 1.3, sec - t0), [{ f, t60, g }, { f: f * 1.52, t60: t60 * 0.7, g: g * 0.6 }, { f: f * 2.31, t60: t60 * 0.45, g: g * 0.45 }, { f: f * 3.08, t60: t60 * 0.3, g: g * 0.3 }]);
    const i0 = floor(t0 * SR);
    for (let i = 0; i < s.length && i0 + i < out.length; i++) out[i0 + i]! += s[i]!;
  }
  return out;
}
/** A chain: links hit each other in clusters while it moves. */
function chain(r: Rng, sec: number, count: number, env: (t: number) => number, size = 1): Buf {
  const out = new Float32Array(len(sec));
  for (let k = 0; k < count; k++) {
    const t0 = r.next() * sec * 0.95;
    const g = env(t0) * r.range(0.3, 1);
    if (g < 0.02) continue;
    const f = r.range(1500, 2900) / size;
    const s = modal(r, 0.16, [1, 1.47, 2.09, 2.83, 3.67].map((m, i) => ({ f: f * m * r.range(0.97, 1.03), t60: (0.13 * size) / (1 + i * 0.5), g: g / (1 + i * 0.4) })));
    const i0 = floor(t0 * SR);
    for (let i = 0; i < s.length && i0 + i < out.length; i++) out[i0 + i]! += s[i]!;
  }
  return out;
}
const PLATE = [1, 1.59, 2.14, 2.65, 3.01, 3.65, 4.31, 5.12, 6.24, 7.71, 9.37];
/** Struck sheet of iron; t60 of the lowest mode. */
const plate = (r: Rng, sec: number, f: number, t60: number, bright = 1): Buf =>
  unit(modal(r, sec, PLATE.map((m, i) => ({ f: f * m * r.range(0.985, 1.015), t60: t60 / (1 + i * 0.22), g: bright ** i / (1 + i * 0.16) }))));
/** Air bubbles in water. */
function bubbles(r: Rng, sec: number, count: number, f: readonly [number, number], env: (t: number) => number): Buf {
  const out = new Float32Array(len(sec));
  for (let k = 0; k < count; k++) {
    const t0 = r.next() * sec * 0.92;
    const f0 = f[0] * (f[1] / f[0]) ** r.next();
    const tau = r.range(7, 16) / f0;
    const g = env(t0) * r.range(0.2, 1);
    const i0 = floor(t0 * SR);
    let ph = 0;
    for (let i = 0; i < tau * 5 * SR && i0 + i < out.length; i++) {
      const t = i / SR;
      ph += (TAU * f0 * (1 + 0.35 * min(1, t / (tau * 3)))) / SR;
      out[i0 + i]! += sin(ph) * g * min(1, i / 40) * exp(-t / tau);
    }
  }
  return out;
}
/** Gold: every coin bounces a few times. */
function coins(r: Rng, sec: number, count: number, spread: number): Buf {
  const out = new Float32Array(len(sec));
  for (let k = 0; k < count; k++) {
    const f = r.range(3000, 4300);
    let t = r.next() * spread;
    let gap = r.range(0.05, 0.1);
    let g = r.range(0.5, 1);
    for (let b = 0; b < 4 && t < sec - 0.03; b++) {
      const s = modal(r, 0.2, [1, 1.61, 2.38, 3.1].map((m, i) => ({ f: f * m, t60: 0.17 / (1 + i * 0.5), g: g / (1 + i * 0.35) })));
      const i0 = floor(t * SR);
      for (let i = 0; i < s.length && i0 + i < out.length; i++) out[i0 + i]! += s[i]!;
      t += gap;
      gap *= 0.62;
      g *= 0.5;
    }
  }
  return unit(out);
}
/** Slow stick-slip friction: stone on stone, iron in a track. */
function grind(r: Rng, sec: number, rate: Curve, modes: readonly Mode[], env: (t: number) => number): Buf {
  const src = new Float32Array(len(sec));
  let ph = 0;
  let amp = 1;
  for (let i = 0; i < src.length; i++) {
    ph += (typeof rate === 'number' ? rate : rate(i / SR)) / SR;
    if (ph >= 1) {
      ph -= r.range(0.7, 1.2);
      amp = r.range(0.3, 1);
    }
    src[i] = (r.next() * 2 - 1) * amp * exp(-max(0, ph) * 5);
  }
  return unit(shape(ring(src, modes), env));
}
/** Struck or plucked string (Karplus-Strong). */
function string(r: Rng, sec: number, f: number, damp = 0.5, tau = 1.6): Buf {
  const out = new Float32Array(len(sec));
  const period = SR / f - 0.5;
  const n = floor(period);
  const frac = period - n;
  const burst = filt(noise(r, (n + 2) / SR), 'lp', 5200 * damp + 900);
  const loss = 10 ** (-3 / (tau * 2.2 * f));
  let last = 0;
  for (let i = 0; i < out.length; i++) {
    if (i <= n) {
      out[i] = burst[i]!;
      continue;
    }
    const v = out[i - n]! * (1 - frac) + out[i - n - 1]! * frac;
    out[i] = (v * 0.5 + last * 0.5) * loss;
    last = v;
  }
  return unit(out);
}

// ---------------------------------------------------------------------------------------------------------------------
// Rooms
// ---------------------------------------------------------------------------------------------------------------------

function fft(re: Float64Array, im: Float64Array, inverse: boolean): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]!;
      re[i] = re[j]!;
      re[j] = tr;
      const ti = im[i]!;
      im[i] = im[j]!;
      im[j] = ti;
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const ang = ((inverse ? 1 : -1) * TAU) / size;
    const cw = new Float64Array(half);
    const sw = new Float64Array(half);
    for (let k = 0; k < half; k++) {
      cw[k] = cos(ang * k);
      sw[k] = sin(ang * k);
    }
    for (let i = 0; i < n; i += size) {
      for (let k = 0; k < half; k++) {
        const a = i + k;
        const b = a + half;
        const xr = re[b]! * cw[k]! - im[b]! * sw[k]!;
        const xi = re[b]! * sw[k]! + im[b]! * cw[k]!;
        re[b] = re[a]! - xr;
        im[b] = im[a]! - xi;
        re[a]! += xr;
        im[a]! += xi;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) {
    re[i]! /= n;
    im[i]! /= n;
  }
}

interface RoomDef {
  /** Seconds to -60 dB below 250 Hz, up to 1 kHz, up to 4 kHz, above. */
  t60: readonly [number, number, number, number];
  pre: number;
  early: number;
  /** Seconds covered by the first reflections. */
  size: number;
}
const ROOMS = {
  cathedral: { t60: [4.6, 3.6, 2.3, 1], pre: 0.032, early: 14, size: 0.12 },
  crypt: { t60: [2.3, 1.8, 1.2, 0.55], pre: 0.012, early: 16, size: 0.06 },
  cell: { t60: [0.5, 0.42, 0.3, 0.18], pre: 0.004, early: 10, size: 0.024 },
  court: { t60: [0.7, 0.9, 0.7, 0.3], pre: 0.03, early: 7, size: 0.16 },
} satisfies Record<string, RoomDef>;
type RoomName = keyof typeof ROOMS;
const roomCache = new Map<RoomName, [Buf, Buf]>();
/** Synthetic impulse response: early reflections, then band-split noise whose highs die first. Unit energy. */
function room(name: RoomName): [Buf, Buf] {
  const hit = roomCache.get(name);
  if (hit) return hit;
  const d: RoomDef = ROOMS[name];
  const r = new Rng(name.length * 7919 + 17);
  const sec = max(...d.t60) * 0.9;
  const make = (): Buf => {
    const out = new Float32Array(len(d.pre + sec));
    const bands: [number, number][] = [[40, 250], [250, 1000], [1000, 4000], [4000, 13000]];
    bands.forEach(([lo, hi], i) => {
      const tau = d.t60[i]! / 6.91;
      const tail = shape(filt(filt(noise(r, sec), 'hp', lo), 'lp', hi), (t) => exp(-t / tau) * min(1, 0.25 + t / d.size) * [1.5, 1, 0.55, 0.3][i]!);
      const at = len(d.pre);
      for (let k = 0; k < tail.length && at + k < out.length; k++) out[at + k]! += tail[k]!;
    });
    for (let k = 0; k < d.early; k++) {
      const t = d.pre * 0.4 + d.size * r.next() ** 1.4;
      const g = (r.next() < 0.5 ? -1 : 1) * (1.6 / (1 + (t / d.size) * 4));
      const i0 = len(t);
      for (let j = 0; j < 40; j++) out[i0 + j]! += g * exp(-j / 6);
    }
    let e = 0;
    for (const v of out) e += v * v;
    return scale(out, 1 / sqrt(e));
  };
  const ir: [Buf, Buf] = [make(), make()];
  roomCache.set(name, ir);
  return ir;
}
/** Mono in, stereo out (overlap-add; the two sides of the room sit in the real and imaginary part). */
function convolve(x: Buf, [hl, hr]: [Buf, Buf]): [Buf, Buf] {
  let size = 1024;
  while (size < hl.length * 2) size <<= 1;
  const block = size - hl.length + 1;
  const hre = new Float64Array(size);
  const him = new Float64Array(size);
  hre.set(hl);
  him.set(hr);
  fft(hre, him, false);
  const l = new Float32Array(x.length + hl.length);
  const rr = new Float32Array(x.length + hl.length);
  for (let at = 0; at < x.length; at += block) {
    const re = new Float64Array(size);
    const im = new Float64Array(size);
    re.set(x.subarray(at, min(x.length, at + block)));
    fft(re, im, false);
    for (let i = 0; i < size; i++) {
      const a = re[i]! * hre[i]! - im[i]! * him[i]!;
      im[i] = re[i]! * him[i]! + im[i]! * hre[i]!;
      re[i] = a;
    }
    fft(re, im, true);
    for (let i = 0; i < size && at + i < l.length; i++) {
      l[at + i]! += re[i]!;
      rr[at + i]! += im[i]!;
    }
  }
  return [l, rr];
}

/** The canvas of one sound. Loops wrap around: tails that leave the end come back at the start. */
class Take {
  readonly ch: Buf[];
  constructor(readonly sec: number, channels: 1 | 2 = 1, readonly wrap = false) {
    this.ch = Array.from({ length: channels }, () => new Float32Array(len(sec)));
  }
  /** pan -1..1 (stereo takes only). */
  add(x: Buf, gain = 1, at = 0, pan = 0): this {
    const a = ((pan + 1) * PI) / 4;
    const g = this.ch.length === 1 ? [gain] : [gain * cos(a) * Math.SQRT2, gain * sin(a) * Math.SQRT2];
    this.ch.forEach((c, k) => this.put(c, x, g[k]!, at));
    return this;
  }
  stereo([l, r]: [Buf, Buf], gain = 1, at = 0): this {
    if (this.ch.length === 1) {
      this.put(this.ch[0]!, l, gain * 0.7, at);
      this.put(this.ch[0]!, r, gain * 0.7, at);
    } else {
      this.put(this.ch[0]!, l, gain, at);
      this.put(this.ch[1]!, r, gain, at);
    }
    return this;
  }
  private put(c: Buf, x: Buf, g: number, at: number): void {
    let o = Math.round(at * SR);
    if (this.wrap) {
      o = ((o % c.length) + c.length) % c.length;
      for (let i = 0; i < x.length; i++) {
        c[o]! += x[i]! * g;
        if (++o === c.length) o = 0;
      }
    } else for (let i = max(0, -o); i < x.length && o + i < c.length; i++) c[o + i]! += x[i]! * g;
  }
  /** Sends the mid signal into a room. Lows stay dry: a booming tail would bury the next hit. */
  reverb(name: RoomName, gain: number): this {
    const src = this.ch.length === 1 ? this.ch[0]! : this.ch[0]!.map((v, i) => (v + this.ch[1]![i]!) * 0.5);
    return this.stereo(convolve(filt(src, 'hp', this.wrap ? 70 : 190), room(name)), gain);
  }
  /** Adds a finished take. */
  take(t: Take, gain = 1, at = 0): this {
    if (t.ch.length === 1) return this.add(t.ch[0]!, gain, at);
    return this.stereo([t.ch[0]!, t.ch[1]!], gain, at);
  }
  each(fn: (x: Buf) => Buf): this {
    this.ch.forEach((c) => c.set(fn(c)));
    return this;
  }
}
/** Noise whose end flows into its start: the extra tail is cross-faded over the head with equal power. */
export function seam(x: Buf, sec: number): Buf {
  const n = len(sec);
  const over = x.length - n;
  const out = x.slice(0, n);
  for (let i = 0; i < over; i++) out[i] = x[i]! * sin((PI / 2) * (i / over)) + x[n + i]! * cos((PI / 2) * (i / over));
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Instruments
// ---------------------------------------------------------------------------------------------------------------------

/** Two half-sections per note, left and right of its seat. */
function choir(r: Rng, sec: number, notes: readonly number[], path: VowelPath, env: (t: number) => number, o: { voices?: number; breath?: number; tract?: number; bright?: number } = {}): Take {
  const out = new Take(sec, 2);
  const per = max(1, Math.round((o.voices ?? 6) / 2));
  notes.forEach((note, k) => {
    for (const side of [-1, 1]) {
      const src = new Float32Array(len(sec));
      for (let v = 0; v < per; v++) {
        const detune = 2 ** (r.range(-11, 11) / 1200);
        const late = r.range(0, 0.07);
        const x = throat(r, { sec, f0: (t) => hz(note) * detune * (1 - 0.03 * exp(-max(0, t - late) / 0.06)), jitter: 0.006, breath: o.breath ?? 0.12, vibrato: 0.007, rough: 0.05 });
        for (let i = 0; i < x.length; i++) src[i]! += x[i]!;
      }
      const seat = notes.length > 1 ? (k / (notes.length - 1)) * 1.1 - 0.55 : 0;
      const y = mouth(filt(src, 'lp', 1700 * (o.bright ?? 1), 0.6), path, (o.tract ?? 1) * (1 + side * 0.03));
      out.add(shape(y, env), 1 / per, 0, max(-0.95, min(0.95, seat + side * 0.35)));
    }
  });
  const p = max(...out.ch.map(peakOf));
  return out.each((c) => scale(c, 1 / p));
}

/** Bowed section on one note: detuned saws under a low-pass. */
function strings(r: Rng, sec: number, note: number, env: (t: number) => number, cutoff: Curve, voices = 5): [Buf, Buf] {
  const side = (): Buf => {
    const out = new Float32Array(len(sec));
    for (let v = 0; v < voices; v++) {
      const f = hz(note) * 2 ** (r.range(-9, 9) / 1200);
      const vib = r.range(4.6, 5.8);
      const ph0 = r.next() * TAU;
      let ph = r.next();
      let inc = f / SR;
      for (let i = 0; i < out.length; i++) {
        if ((i & 31) === 0) inc = (f * (1 + 0.0035 * sin((TAU * vib * i) / SR + ph0))) / SR;
        ph += inc;
        if (ph >= 1) ph -= 1;
        // PolyBLEP keeps the saw free of audible aliasing.
        const e = ph < inc ? ph / inc - 1 : ph > 1 - inc ? (ph - 1) / inc + 1 : 0;
        const blep = ph < inc ? -e * e : ph > 1 - inc ? e * e : 0;
        out[i]! += 2 * ph - 1 - blep;
      }
    }
    const bow = filt(noise(r, sec), 'bp', 2600, 0.8);
    for (let i = 0; i < out.length; i++) out[i] = out[i]! / voices + bow[i]! * 0.05;
    return shape(filt(filt(out, 'lp', cutoff, 0.8), 'hp', 45), env);
  };
  return [side(), side()];
}

/** Pipe organ: ranks as [partial, level]; every pipe speaks with a short chiff. */
function organ(r: Rng, sec: number, note: number, env: (t: number) => number, ranks: readonly (readonly [number, number])[]): Buf {
  const out = new Float32Array(len(sec));
  const f = hz(note);
  const shake = wander(r, 2.3);
  for (const [k, g] of ranks) {
    if (f * k > 9000) continue;
    const w = (TAU * f * k * (1 + r.range(-0.0009, 0.0009))) / SR;
    const p = r.next() * TAU;
    const c = 2 * cos(w);
    let y1 = sin(p - w) * g;
    let y2 = sin(p - 2 * w) * g;
    for (let i = 0; i < out.length; i++) {
      const y = c * y1 - y2;
      y2 = y1;
      y1 = y;
      out[i]! += y;
    }
  }
  const chiff = shape(filt(noise(r, min(sec, 0.25)), 'bp', f * 5, 2), pluck(0.004, 0.03));
  for (let i = 0; i < chiff.length; i++) out[i]! += chiff[i]! * 0.5;
  return shape(out, (t) => env(t) * (1 + 0.03 * shake(t)));
}
const PRINCIPAL = [[1, 1], [2, 0.6], [3, 0.3], [4, 0.36], [6, 0.13], [8, 0.13]] as const;
const FULL = [[0.5, 0.7], [1, 1], [1.5, 0.22], [2, 0.75], [3, 0.4], [4, 0.5], [5, 0.16], [6, 0.24], [8, 0.26], [12, 0.1], [16, 0.07]] as const;

/** Large drum: pitch drop, membrane modes and the slap of the skin. */
function drum(r: Rng, f: number, sec: number, hit: number): Buf {
  const out = thump(sec, f * (1.5 + hit * 0.7), f, 0.03, sec * 0.22, 1.4);
  const skin = modal(r, sec, [1.59, 2.14, 2.3, 2.65, 2.92].map((m, i) => ({ f: f * m, t60: sec * (0.5 - i * 0.07), g: 0.32 / (1 + i * 0.5) })));
  const slap = shape(filt(noise(r, 0.14), 'bp', 900 + 900 * hit, 0.7), pluck(0.0006, 0.008 + 0.01 * hit));
  for (let i = 0; i < out.length; i++) out[i]! += skin[i]! * hit + (i < slap.length ? slap[i]! * 0.55 * hit : 0);
  return unit(out);
}

// ---------------------------------------------------------------------------------------------------------------------
// Recipes
// ---------------------------------------------------------------------------------------------------------------------

type Recipe = (r: Rng, variation: number) => Take;

const swing = (sec: number, apex: number, lo: number, hi: number, weight: number, links: number): Recipe => (r) => {
  const j = r.range(0.92, 1.08);
  const t = new Take(sec);
  t.add(whoosh(r, { sec, apex, lo: lo * j, hi: hi * j, body: 0.35 + weight, edge: 0.14 }));
  t.add(whoosh(r, { sec, apex: apex * 1.12, lo: lo * 0.45, hi: hi * 0.4, body: 1, edge: 0 }), 0.35 + weight * 0.6);
  t.add(chain(r, sec, links, swell(apex, apex, sec * 0.3), 0.8), 0.1);
  t.add(shape(plate(r, sec, 1650 * j, 0.5), swell(apex * 1.1, 0.05, 0.16)), 0.07);
  return t.reverb('cell', 0.12);
};

const step = (surface: 'snow' | 'stone' | 'wet'): Recipe => (r) => {
  const sec = surface === 'wet' ? 0.42 : 0.3;
  const t = new Take(sec);
  const toe = r.range(0.062, 0.085);
  if (surface === 'snow') {
    const press = (at: number, g: number): void => {
      t.add(debris(r, 0.16, { count: 90, spread: 0.028, f: [900, 4600], t: [0.0008, 0.003], tone: 0.15 }), g * 0.8, at);
      t.add(shape(filt(noise(r, 0.14, 'pink'), 'bp', drop(1500, 620, 0.04), 0.8), pluck(0.012, 0.03)), g * 2.4, at);
    };
    press(0, 1);
    press(toe, 0.75);
    t.add(thump(0.14, 105, 62, 0.02, 0.03), 0.5);
  } else {
    t.add(thump(0.1, 190, 82, 0.012, 0.018), 0.8);
    t.add(snap(r, 0.0035, 900, 6000), 0.55);
    t.add(modal(r, 0.12, [{ f: r.range(380, 460), t60: 0.05, g: 0.5 }, { f: r.range(980, 1200), t60: 0.035, g: 0.35 }]), 0.7);
    t.add(debris(r, 0.16, { count: 16, spread: 0.03, f: [1400, 5200], t: [0.0006, 0.003], tone: 0.1 }), 0.4, toe * 0.8);
    t.add(snap(r, 0.004, 700, 4200), 0.24, toe);
  }
  if (surface === 'wet') {
    t.add(shape(filt(noise(r, 0.3), 'bp', drop(3600, 1500, 0.09), 0.7), swell(0.03, 0.02, 0.09)), 0.75);
    t.add(bubbles(r, 0.36, 9, [600, 2100], pluck(0.02, 0.11)), 0.32);
  }
  // Belt bells and buckles: only sometimes, so that a long walk does not jingle like a sledge.
  if (r.chance(0.5)) t.add(modal(r, 0.2, [{ f: r.range(3100, 3900), t60: 0.16, g: 1 }, { f: r.range(5200, 6100), t60: 0.1, g: 0.5 }]), 0.05, r.range(0.02, 0.08));
  return t.reverb('cell', surface === 'snow' ? 0.04 : 0.16);
};

const flesh: Recipe = (r) => {
  const t = new Take(0.42);
  t.add(thump(0.3, 185 * r.range(0.9, 1.1), 62, 0.02, 0.042, 2.2), 0.8);
  t.add(unit(shape(filt(noise(r, 0.2, 'pink'), 'lp', drop(3400, 520, 0.03)), pluck(0.0008, 0.024))), 1.25);
  t.add(unit(debris(r, 0.3, { count: 26, spread: 0.035, f: [300, 1500], t: [0.004, 0.014], tone: 0.45 })), 0.95, 0.006);
  t.add(unit(debris(r, 0.2, { count: 9, spread: 0.018, f: [1700, 4400], t: [0.001, 0.004], tone: 0.25 })), 0.6);
  t.add(snap(r, 0.002), 0.6);
  return t.reverb('cell', 0.16);
};
const bone: Recipe = (r) => {
  const t = new Take(0.45);
  t.add(thump(0.2, 230, 98, 0.014, 0.024, 2), 0.55);
  t.add(snap(r, 0.0022, 1500, 11000), 0.75);
  for (let k = 0; k < 5; k++) {
    const f = r.range(620, 1250);
    const m = [1, 2.32, 3.9, 5.6].map((q, i) => ({ f: f * q * r.range(0.96, 1.04), t60: r.range(0.03, 0.075) / (1 + i * 0.3), g: 1 / (1 + i * 0.5) }));
    t.add(modal(r, 0.12, m), 0.55 * 0.72 ** k, k * r.range(0.008, 0.028));
  }
  t.add(unit(debris(r, 0.4, { count: 22, spread: 0.07, f: [1100, 5200], t: [0.0012, 0.006], tone: 0.7 })), 0.55, 0.02);
  return t.reverb('cell', 0.2);
};
const metal: Recipe = (r) => {
  const t = new Take(0.75);
  t.add(thump(0.24, 190, 84, 0.016, 0.03, 2), 0.6);
  t.add(snap(r, 0.0025, 2200, 14000), 0.8);
  t.add(plate(r, 0.7, r.range(330, 430), 0.46, 1), 0.75);
  t.add(plate(r, 0.5, r.range(870, 1050), 0.3, 1.02), 0.5);
  t.add(unit(chain(r, 0.3, 14, pluck(0.004, 0.09), 0.7)), 0.3);
  return t.each((c) => drive(unit(c), 1.5)).reverb('cell', 0.16);
};
const stone: Recipe = (r) => {
  const t = new Take(0.6);
  t.add(thump(0.26, 150, 66, 0.018, 0.038, 2), 0.75);
  t.add(unit(shape(filt(noise(r, 0.12), 'bp', r.range(1500, 2100), 0.6), pluck(0.0005, 0.013))), 1.2);
  t.add(unit(ring(shape(noise(r, 0.2), pluck(0.0004, 0.004)), [{ f: 520, t60: 0.05, g: 1 }, { f: 1130, t60: 0.04, g: 0.8 }, { f: 2240, t60: 0.03, g: 0.6 }])), 0.8);
  t.add(unit(debris(r, 0.55, { count: 60, spread: 0.1, f: [600, 5600], t: [0.0008, 0.007], tone: 0.3 })), 0.8, 0.008);
  return t.reverb('cell', 0.2);
};

/** Fire explosion of any size: whoomp, roar, rubble. */
const blast = (sec: number, size: number, bright: number, rubble: number): Recipe => (r) => {
  const t = new Take(sec);
  t.add(thump(sec * 0.8, 120 / size ** 0.4, 34 / size ** 0.25, 0.05 * size, 0.16 * size, 2.6));
  t.add(snap(r, 0.005, 500, 8000), 0.9);
  t.add(unit(shape(filt(noise(r, sec, 'pink'), 'bp', drop(1500, 260, 0.09 * size), 0.6), pluck(0.003, 0.09 * size))), 1.1);
  t.add(fire(r, sec, (x) => min(1, x / 0.018) * exp(-x / (0.2 * size)), bright), 1.35);
  t.add(unit(debris(r, sec, { count: rubble, spread: 0.16 * size, f: [420, 4600], t: [0.001, 0.009], tone: 0.3 })), 0.55, 0.05);
  return t.each((c) => drive(unit(c), 1.8)).reverb('crypt', 0.2);
};
/** Ice burst of any size. */
const iceBurst = (sec: number, size: number, count: number): Recipe => (r) => {
  const t = new Take(sec);
  t.add(thump(0.5 * size, 165, 54, 0.025, 0.055 * size, 2), 0.7);
  t.add(snap(r, 0.003, 2400, 15000), 0.9);
  for (let k = 0; k < 4; k++) t.add(snap(r, r.range(0.002, 0.006), 900, 9000), 0.55 * 0.8 ** k, r.next() * 0.05 * size);
  t.add(unit(shards(r, sec, { count, spread: 0.11 * size, f: [1700, 6800], t60: [0.05, 0.3] })), 0.95, 0.004);
  // Ice also has a body: a mid crunch under the glass.
  t.add(unit(debris(r, sec, { count: count * 2, spread: 0.06 * size, f: [380, 1500], t: [0.002, 0.008], tone: 0.4 })), 0.7);
  t.add(unit(debris(r, sec, { count: count * 3, spread: 0.13 * size, f: [1500, 8200], t: [0.0006, 0.004], tone: 0.35 })), 0.65);
  t.add(unit(shape(filt(noise(r, sec), 'bp', drop(6200, 2600, 0.3), 0.6), pluck(0.004, 0.11 * size))), 0.38);
  return t.reverb('crypt', 0.17);
};

/** A chord of singing glass and voices: the sound of our light. */
function holy(r: Rng, sec: number, notes: readonly number[], env: (t: number) => number, glass = 0.5): Take {
  const t = new Take(sec, 2);
  t.take(choir(r, sec, notes, [[0, 'o'], [sec * 0.4, 'a']], env, { voices: 4, bright: 1.3 }), 0.9);
  notes.forEach((n, i) => t.add(shape(modal(r, sec, [{ f: hz(n + 12), t60: sec * 0.9, g: 1 }, { f: hz(n + 24) * 1.002, t60: sec * 0.6, g: 0.5 }, { f: hz(n + 31), t60: sec * 0.35, g: 0.3 }], 0.012), (x) => env(x) ** 0.5), glass * 0.35, i * 0.012, i / 2 - 0.5));
  return t;
}
const mono = (t: Take): Buf => unit(t.ch[0]!.map((v, i) => (v + (t.ch[1]?.[i] ?? v)) * 0.5));
const reversed = (x: Buf): Buf => x.slice().reverse();

const inhale = (sec: number, colour: 'fire' | 'holy' | 'frost' | 'shadow'): Recipe => (r) => {
  const t = new Take(sec);
  const rise = (x: number): number => (x / sec) ** 2.2 * min(1, (sec - x) / 0.03);
  const f: Record<typeof colour, [number, number]> = { fire: [260, 2100], holy: [420, 2600], frost: [900, 5200], shadow: [900, 170] };
  t.add(unit(shape(filt(noise(r, sec, 'pink'), 'bp', (x) => f[colour][0] * (f[colour][1] / f[colour][0]) ** (x / sec), 1.4), rise)));
  t.add(thump(sec, 58, 74, sec * 0.5, 9, 1.4).map((v, i) => v * rise(i / SR)), 0.4);
  if (colour === 'fire') t.add(fire(r, sec, rise), 0.7);
  if (colour === 'holy') t.add(mono(holy(r, sec, [62, 69, 74], rise)), 0.8);
  if (colour === 'frost') t.add(reversed(unit(shards(r, sec, { count: 30, spread: sec * 0.3, f: [2200, 7500], t60: [0.05, 0.22] }))), 0.45);
  if (colour === 'shadow') t.add(whisper(r, sec, [[0, 'u'], [sec, 'o']], 0.8, rise), 0.9);
  return t.reverb('crypt', 0.14);
};

/** Creature line: breath and growl with a mouth that moves. */
interface Beast {
  sec: number;
  f0: Curve;
  tract: number;
  path: VowelPath;
  env: (t: number) => number;
  sub?: number;
  rough?: number;
  breath?: number;
  air?: number;
  hard?: number;
}
const beast = (r: Rng, o: Beast): Buf => {
  const k = r.range(0.92, 1.1);
  const f0 = (t: number): number => (typeof o.f0 === 'number' ? o.f0 : o.f0(t)) * k;
  const out = growl(r, { sec: o.sec, f0, tract: o.tract * r.range(0.96, 1.04), path: o.path, env: o.env, sub: o.sub ?? 0.5, rough: o.rough ?? 0.5, breath: o.breath ?? 0.5, jitter: 0.05, hard: o.hard ?? 2.4 });
  const air = whisper(r, o.sec, o.path, o.tract, o.env);
  for (let i = 0; i < out.length; i++) out[i]! += air[i]! * (o.air ?? 0.4);
  return unit(out);
};
/** The inside of an iron helmet: short comb and a boxy resonance. */
const helmet = (x: Buf): Buf => {
  const y = ring(x, [{ f: 410, t60: 0.05, g: 1 }, { f: 930, t60: 0.045, g: 0.9 }, { f: 1720, t60: 0.04, g: 0.7 }, { f: 2900, t60: 0.03, g: 0.4 }]);
  const out = new Float32Array(x.length);
  const d = 118;
  for (let i = 0; i < x.length; i++) out[i] = x[i]! * 0.5 + y[i]! * 2 + (i >= d ? out[i - d]! * 0.42 : 0);
  return unit(out);
};
/** The Cantor: several throats on a bad chord, heard through water. */
function drowned(r: Rng, sec: number, f0: (t: number) => number, path: VowelPath, env: (t: number) => number): Take {
  const t = new Take(sec, 2);
  [1, 1.5, 1.06, 2.02, 0.5].forEach((k, i) => {
    const v = growl(r, { sec, f0: (x) => f0(x) * k * r.range(0.997, 1.003), tract: 0.62 + i * 0.05, path, env, sub: 0.45, rough: 0.35, breath: 0.35, jitter: 0.025, vibrato: 0.01, hard: 2 });
    t.add(v, [1, 0.6, 0.5, 0.3, 0.7][i]!, i * 0.018, [0, -0.5, 0.5, 0.8, -0.8][i]!);
  });
  const gurgle = wander(r, 11);
  t.each((c) => shape(c, (x) => 1 + 0.35 * gurgle(x)));
  return t.add(bubbles(r, sec, floor(26 * sec), [170, 700], env), 0.12);
}
/** The Clot: three throats that were never one, and wax in all of them. Nothing above the throat gets out. */
function mouths(r: Rng, sec: number, f0: (t: number) => number, path: VowelPath, env: (t: number) => number): Buf {
  const t = new Take(sec);
  [1, 1.41, 0.76].forEach((k, i) => t.add(growl(r, { sec, f0: (x) => f0(x) * k * r.range(0.985, 1.015), tract: 0.56 + i * 0.09, path, env, sub: 0.5, rough: 0.6, breath: 0.6, jitter: 0.05, hard: 2.2 }), [1, 0.55, 0.7][i]!, i * 0.035));
  t.add(whisper(r, sec, path, 0.6, env), 0.5);
  const clog = wander(r, 13);
  return unit(shape(filt(t.ch[0]!, 'lp', 1150, 0.7), (x) => 0.72 + 0.28 * clog(x)));
}
/** The bronze bell in the Cantor's chest. */
const TOLL = 73.4;
/** Dry wood or cord under load: slow stick-slip in short resonances. */
const creak = (r: Rng, sec: number, rate: Curve, size: number, env: (t: number) => number): Buf =>
  grind(r, sec, rate, [{ f: 310 * size, t60: 0.07, g: 1 }, { f: 742 * size, t60: 0.05, g: 0.9 }, { f: 1490 * size, t60: 0.035, g: 0.6 }, { f: 2630 * size, t60: 0.02, g: 0.35 }], env);
/** One tooth of a wooden ratchet. */
function tooth(r: Rng): Take {
  const t = new Take(0.09);
  const f = r.range(820, 940);
  return t.add(modal(r, 0.08, [{ f, t60: 0.045, g: 1 }, { f: f * 2.3, t60: 0.03, g: 0.7 }, { f: f * 4.1, t60: 0.015, g: 0.4 }])).add(snap(r, 0.0015, 1200, 8000), 0.5);
}
/** The throat of an old man: high, thin and full of air where the Cantor is deep and many. */
const wheeze = (r: Rng, sec: number, f0: Curve, path: VowelPath, env: (t: number) => number): Buf =>
  beast(r, { sec, f0, path, env, tract: 1.12, sub: 0.2, rough: 0.55, breath: 0.95, air: 0.9, hard: 1.6 });
/** Air drawn sharply through the nose. */
const sniffle = (r: Rng, sec: number, env: (t: number) => number): Buf => unit(shape(filt(noise(r, sec, 'pink'), 'bp', line([0, 1500], [sec, 3100]), 1.6), env));

/**
 * Speech without words: the vowels of the written line set the mouth, consonants cut and hiss, the melody is a chant.
 * It keeps the length and rhythm of the real line until a recorded voice replaces it.
 */
function murmur(r: Rng, text: string, o: { f0: number; tract: number; syllable: number; breath: number; melody: readonly number[] }): Buf {
  const parts = text.toLowerCase().match(/[bcdfghjklmnpqrstvwxz]*[aeiouy]+|[.,?!]+/g) ?? [];
  const path: [number, Vowel][] = [];
  const env: [number, number][] = [[0, 0]];
  const pitch: [number, number][] = [];
  const hiss: { t: number; f: number; g: number; d: number }[] = [];
  let t = 0.08;
  let k = 0;
  for (const p of parts) {
    if (/^[.,?!]/.test(p)) {
      env.push([t, 0]);
      t += p === ',' ? 0.12 : 0.3;
      env.push([t, 0]);
      continue;
    }
    const d = o.syllable * r.range(0.8, 1.25);
    const v = (/[aeiou]/.exec(p)?.[0] ?? 'i') as Vowel;
    const c = p[0]!;
    if ('sfxzch'.includes(c)) hiss.push({ t, f: c === 'f' ? 2600 : 4600, g: 0.35, d: 0.08 });
    else if ('tkpdbgq'.includes(c)) hiss.push({ t, f: 'tdkgq'.includes(c) ? 2900 : 900, g: 0.45, d: 0.018 });
    const open = 'mnlrwv'.includes(c) ? 0.45 : 0.04;
    env.push([t, open], [t + d * 0.28, 1], [t + d * 0.75, 0.8], [t + d, 0.12]);
    path.push([t, v], [t + d * 0.7, v]);
    const note = o.f0 * 2 ** (o.melody[k++ % o.melody.length]! / 12);
    pitch.push([t, note * 0.985], [t + d * 0.4, note], [t + d * 0.9, note * 0.97]);
    t += d;
  }
  env.push([t + 0.1, 0]);
  const sec = t + 0.2;
  const e = line(...env);
  const out = beast(r, { sec, f0: line(...pitch), tract: o.tract, path, env: e, sub: 0.25, rough: 0.2, breath: o.breath, air: o.breath, hard: 1.5 });
  for (const h of hiss) {
    const x = shape(filt(noise(r, h.d * 2.5), 'bp', h.f, 0.9), swell(h.d * 0.8, h.d * 0.6, h.d * 0.7));
    const i0 = floor(h.t * SR);
    for (let i = 0; i < x.length && i0 + i < out.length; i++) out[i0 + i]! += x[i]! * h.g;
  }
  return unit(out);
}

const rate = (sec: number, up = 0.12, down = 0.4) => (t: number): number => min(1, t / (sec * up)) * min(1, max(0, (sec - t) / (sec * down)));

const RECIPES: Record<string, Recipe> = {
  // --- Hero -----------------------------------------------------------------------------------------------------------
  'hero.swing1': swing(0.42, 0.13, 330, 1500, 0.15, 5),
  'hero.swing2': swing(0.4, 0.125, 390, 1850, 0.1, 5),
  'hero.swing3': swing(0.62, 0.215, 210, 1150, 0.45, 9),
  'hero.evade': (r) => {
    const t = new Take(0.5);
    t.add(whoosh(r, { sec: 0.5, apex: 0.1, lo: 260, hi: 980, body: 0.7, edge: 0.05, down: 0.13 }));
    // Cloth: a few fast flaps of soft noise.
    for (let k = 0; k < 4; k++) t.add(unit(shape(filt(noise(r, 0.09, 'pink'), 'bp', r.range(500, 1100), 0.8), swell(0.02, 0.012, 0.022))), 0.42, 0.03 + k * 0.055);
    t.add(thump(0.12, 140, 70, 0.02, 0.025), 0.45, 0.012);
    t.add(chain(r, 0.4, 7, swell(0.12, 0.08, 0.14), 0.6), 0.09);
    return t.reverb('cell', 0.14);
  },
  'hero.potion': (r) => {
    const t = new Take(1.15);
    t.add(thump(0.06, 420, 900, 0.02, 0.012, 1.2), 0.7).add(snap(r, 0.002, 800, 5000), 0.3);
    t.add(modal(r, 0.4, [{ f: 2350, t60: 0.22, g: 0.5 }, { f: 4120, t60: 0.14, g: 0.3 }]), 0.35, 0.02);
    for (const at of [0.2, 0.42]) {
      t.add(bubbles(r, 0.16, 7, [260, 620], swell(0.06, 0.04, 0.05)), 0.7, at);
      t.add(thump(0.12, 130, 210, 0.05, 0.03, 1.2), 0.55, at + 0.02);
    }
    t.add(mono(holy(r, 0.7, [62, 69, 74], swell(0.18, 0.12, 0.25))), 0.42, 0.42);
    return t.reverb('cell', 0.2);
  },
  'hero.hurt': (r) => {
    const t = new Take(0.55);
    t.take(metal(r, 0), 0.9).add(thump(0.25, 140, 60, 0.02, 0.05, 2), 1).add(snap(r, 0.004, 700, 7000), 0.5);
    const grunt = beast(r, { sec: 0.36, f0: drop(165, 105, 0.12), tract: 0.94, path: [[0, 'a'], [0.3, 'o']], env: swell(0.06, 0.035, 0.12), sub: 0.12, rough: 0.25, breath: 0.45, air: 0.6, hard: 1.4 });
    return t.add(helmet(grunt), 0.7, 0.04).reverb('cell', 0.14);
  },
  'hero.block': (r) => {
    const t = new Take(0.7);
    t.take(metal(r, 0), 0.7).add(thump(0.3, 120, 66, 0.02, 0.06), 0.6);
    t.add(shape(modal(r, 0.7, [{ f: 587, t60: 0.6, g: 1 }, { f: 880, t60: 0.5, g: 0.7 }, { f: 1174, t60: 0.35, g: 0.4 }], 0.006), (x) => 1 + 0.3 * sin(TAU * 27 * x)), 0.4);
    return t.reverb('cell', 0.2);
  },
  'hero.heartbeat': () => new Take(0.62).add(thump(0.26, 104, 54, 0.03, 0.05, 3), 1, 0.01).add(thump(0.26, 88, 48, 0.03, 0.045, 3), 0.66, 0.24),
  'hero.death': (r) => {
    const t = new Take(4.6, 2);
    t.take(metal(r, 0), 0.6).add(thump(0.5, 110, 42, 0.03, 0.12, 2), 0.9, 0.05);
    t.add(helmet(whisper(r, 1.5, [[0, 'a'], [0.7, 'o'], [1.5, 'u']], 0.92, swell(0.25, 0.12, 0.5))), 0.6, 0.25);
    for (const [at, g] of [[0.62, 0.8], [0.78, 0.4], [0.95, 0.22]] as const) t.take(metal(r, 0), g, at).add(thump(0.35, 120, 50, 0.02, 0.07, 2), g, at);
    t.add(bell(r, 4, 146.8, { t60: 6, bright: 0.7, soft: 0.003 }), 0.75, 0.9);
    return t.reverb('cathedral', 0.45);
  },
  'hero.respawn': (r) => {
    const t = new Take(2.8, 2);
    t.add(reversed(bell(r, 1.1, 293.7, { t60: 2.2, bright: 0.8 })), 0.5);
    t.take(holy(r, 1.7, [50, 57, 62, 66], swell(0.5, 0.35, 0.6)), 0.7, 0.55);
    t.add(fire(r, 0.9, swell(0.12, 0.05, 0.3)), 0.4, 1.02).add(thump(0.6, 80, 45, 0.04, 0.16), 0.6, 1.02);
    return t.reverb('cathedral', 0.35);
  },
  'hero.levelup': (r) => {
    const t = new Take(4.2, 2);
    t.add(reversed(unit(shards(r, 0.5, { count: 26, spread: 0.12, f: [2300, 6400], t60: [0.06, 0.3] }))), 0.25);
    t.add(bell(r, 3.6, 293.7, { t60: 5, bright: 1.05 }), 1, 0.45).add(bell(r, 3.4, 146.8, { t60: 6, bright: 0.7 }), 0.6, 0.45);
    t.add(thump(1.2, 90, 36, 0.06, 0.3, 2), 0.8, 0.45);
    t.take(holy(r, 3.2, [50, 57, 62, 66, 69], swell(0.9, 0.55, 1)), 0.75, 0.4);
    t.add(bell(r, 2.4, 440, { t60: 3, bright: 0.9 }), 0.35, 0.95).add(bell(r, 2.2, 587.3, { t60: 3, bright: 0.9 }), 0.3, 1.32);
    return t.reverb('cathedral', 0.35);
  },
  'step.snow': step('snow'),
  'step.stone': step('stone'),
  'step.wet': step('wet'),
  // A boot in soft wax: no stone, no buckle. It sinks in dull, and comes out with a short suck.
  'step.wax': (r) => {
    const t = new Take(0.46);
    t.add(thump(0.12, 150, 68, 0.014, 0.022), 0.7).add(unit(shape(filt(noise(r, 0.16, 'pink'), 'lp', drop(1500, 420, 0.04)), swell(0.018, 0.012, 0.035))), 0.7);
    t.add(bubbles(r, 0.2, 3, [260, 760], pluck(0.01, 0.1)), 0.4, 0.03);
    const lift = r.range(0.19, 0.24);
    t.add(unit(shape(filt(noise(r, 0.16, 'pink'), 'bp', line([0, 320], [0.11, 1250]), 2.6), (x) => (x / 0.11) ** 1.6 * min(1, max(0, 0.125 - x) / 0.015))), 0.42, lift).add(bubbles(r, 0.06, 1, [700, 1000], () => 1), 0.3, lift + 0.11);
    return t.reverb('cell', 0.1);
  },

  // --- Penitent skills ------------------------------------------------------------------------------------------------
  'skill.cindercleave.cast': (r, v) => inhale(0.34, 'fire')(r, v).take(swing(0.4, 0.23, 200, 1000, 0.5, 4)(r, v), 0.7),
  'skill.cindercleave.impact': (r, v) => {
    const t = new Take(1.5).take(blast(1.5, 1, 1.15, 26)(r, v));
    // The wave runs away from the hero for 0.26 s: a second, brighter swell.
    t.add(fire(r, 0.9, swell(0.2, 0.09, 0.22), 1.6), 0.55, 0.02);
    return t.take(metal(r, v), 0.3);
  },
  'skill.cindercleave.aftermath': (r) => {
    const t = new Take(1.9);
    t.add(fire(r, 1.9, (x) => 0.5 * exp(-x / 0.55) * min(1, x / 0.08), 0.6), 0.6);
    t.add(unit(debris(r, 1.8, { count: 70, spread: 0.55, f: [1300, 6500], t: [0.0006, 0.004], tone: 0.2 })), 0.5);
    return t.reverb('crypt', 0.16);
  },
  'skill.gallowschains.cast': (r, v) => inhale(0.36, 'shadow')(r, v).add(unit(chain(r, 0.36, 26, (x) => (x / 0.36) ** 1.5, 1.3)), 0.7).take(swing(0.36, 0.2, 240, 900, 0.2, 0)(r, v), 0.5),
  'skill.gallowschains.impact': (r, v) => {
    const t = new Take(1.4);
    t.take(stone(r, v), 0.7).add(thump(0.8, 105, 38, 0.04, 0.15, 2.4));
    t.add(unit(chain(r, 0.5, 60, pluck(0.01, 0.13), 1.7)), 0.85);
    // Snap taut at the end of the pull (0.2 s).
    for (let k = 0; k < 3; k++) t.add(plate(r, 0.6, r.range(210, 330), 0.35), 0.4, 0.19 + k * 0.022);
    t.add(unit(chain(r, 0.5, 22, pluck(0.004, 0.09), 1.2)), 0.5, 0.2);
    t.add(whisper(r, 0.7, [[0, 'o'], [0.6, 'a']], 0.7, swell(0.2, 0.1, 0.2)), 0.35);
    return t.each((c) => drive(unit(c), 1.6)).reverb('crypt', 0.22);
  },
  'skill.gallowschains.aftermath': (r) => {
    const t = new Take(1.8);
    t.add(unit(chain(r, 1.5, 60, (x) => exp(-x / 0.5), 1.6)), 0.7);
    t.add(grind(r, 1.4, 42, [{ f: 380, t60: 0.06, g: 1 }, { f: 910, t60: 0.05, g: 0.6 }], (x) => exp(-x / 0.45) * min(1, x / 0.1)), 0.3);
    t.add(whisper(r, 1.5, [[0, 'a'], [0.7, 'o'], [1.4, 'u']], 0.75, swell(0.4, 0.25, 0.45)), 0.35);
    return t.reverb('crypt', 0.25);
  },
  'skill.reliquaryward.cast': inhale(0.3, 'holy'),
  'skill.reliquaryward.impact': (r) => {
    const t = new Take(1.9);
    t.add(thump(0.7, 118, 58, 0.04, 0.17, 1.6), 0.9).add(snap(r, 0.002, 2500, 12000), 0.3);
    t.add(bell(r, 1.8, 587.3, { t60: 2.2, bright: 0.85 }), 0.6).add(bell(r, 1.6, 880, { t60: 1.6, bright: 0.7 }), 0.32, 0.03);
    t.add(mono(holy(r, 1.6, [50, 57, 62, 69], swell(0.16, 0.08, 0.55), 0.8)), 0.6);
    t.add(unit(shape(filt(noise(r, 1), 'bp', drop(900, 4200, 0.12), 1.2), pluck(0.03, 0.14))), 0.3);
    return t.reverb('crypt', 0.25);
  },
  'skill.reliquaryward.aftermath': (r) => {
    const t = new Take(1.5);
    t.add(unit(shards(r, 1.4, { count: 42, spread: 0.28, f: [1500, 5200], t60: [0.08, 0.35] })), 0.7);
    t.add(mono(holy(r, 1.1, [57, 62, 69], (x) => exp(-x / 0.3) * min(1, x / 0.02), 0.9)), 0.5).add(thump(0.4, 140, 60, 0.05, 0.08), 0.4);
    return t.reverb('crypt', 0.25);
  },
  'skill.requiem.cast': (r) => {
    const t = new Take(0.86, 2);
    const rise = (x: number): number => (min(x, 0.6) / 0.6) ** 1.8 * min(1, max(0, 0.72 - x) / 0.06);
    t.take(choir(r, 0.86, [38, 45, 50, 53, 57], [[0, 'u'], [0.6, 'a']], rise, { voices: 6, bright: 1.5 }), 1);
    t.add(unit(shape(filt(noise(r, 0.86, 'pink'), 'bp', (x) => 240 * 12 ** (x / 0.7), 1.2), rise)), 0.5, 0, -0.4);
    t.add(unit(shape(filt(noise(r, 0.86, 'pink'), 'bp', (x) => 200 * 14 ** (x / 0.7), 1.2), rise)), 0.5, 0, 0.4);
    t.add(reversed(bell(r, 0.62, 293.7, { t60: 1.4 })), 0.4);
    t.add(shape(thump(0.86, 40, 66, 0.5, 9), rise), 0.7);
    return t.reverb('cathedral', 0.16);
  },
  'skill.requiem.impact': (r) => {
    const t = new Take(3.4, 2);
    t.add(thump(1.2, 140, 36, 0.045, 0.24, 3), 1).add(snap(r, 0.009, 500, 12000), 1.3);
    t.add(bell(r, 3, 146.8, { t60: 5, bright: 1.8, crack: 0.8 }), 0.95).add(bell(r, 2.6, 293.7, { t60: 3.4, bright: 1.7 }), 0.7, 0.004).add(plate(r, 1.2, 415, 0.6), 0.45);
    t.add(fire(r, 1.2, pluck(0.006, 0.25), 1.8), 0.7, 0, -0.35).add(fire(r, 1.2, pluck(0.006, 0.25), 1.8), 0.7, 0, 0.35);
    t.take(holy(r, 2.4, [50, 57, 62, 65, 69], swell(0.12, 0.05, 0.75), 0.6), 0.4);
    t.add(unit(debris(r, 1.8, { count: 60, spread: 0.3, f: [350, 3600], t: [0.002, 0.01], tone: 0.3 })), 0.25, 0.08);
    return t.each((c) => drive(scale(c, 0.7), 1.7)).reverb('cathedral', 0.35);
  },
  'skill.requiem.aftermath': (r) => {
    const t = new Take(4.2, 2);
    t.take(choir(r, 3.4, [50, 57, 62, 65], [[0, 'a'], [1.2, 'o'], [3, 'u']], (x) => min(1, x / 0.3) * exp(-x / 1.1), { voices: 6 }), 0.8);
    t.add(bell(r, 3.4, 146.8, { t60: 5, bright: 0.5, soft: 0.05 }), 0.4);
    t.add(unit(debris(r, 3, { count: 80, spread: 0.9, f: [1400, 6000], t: [0.0006, 0.004], tone: 0.2 })), 0.16);
    return t.reverb('cathedral', 0.5);
  },
  'skill.changeofvow.cast': (r) => {
    const t = new Take(1);
    t.add(whoosh(r, { sec: 0.4, apex: 0.09, lo: 420, hi: 2400, body: 0.3 }), 0.7);
    t.add(bell(r, 0.9, 740, { t60: 1.1, bright: 1.1 }), 0.5, 0.06).add(plate(r, 0.8, 1480, 0.6), 0.22, 0.06);
    t.add(mono(holy(r, 0.8, [62, 66, 69], swell(0.12, 0.05, 0.22))), 0.5, 0.03).add(thump(0.3, 150, 66, 0.03, 0.06), 0.55, 0.05);
    return t.reverb('crypt', 0.2);
  },

  // --- Rimebinder skills ----------------------------------------------------------------------------------------------
  'skill.rimeshards.cast': (r) => {
    const t = new Take(0.42);
    t.add(whoosh(r, { sec: 0.42, apex: 0.14, lo: 900, hi: 4200, body: 0.12, edge: 0.35 }));
    t.add(shape(modal(r, 0.4, [{ f: r.range(3300, 3700), t60: 0.3, g: 1 }, { f: 5250, t60: 0.2, g: 0.5 }], 0.05), swell(0.14, 0.06, 0.09)), 0.2);
    t.add(unit(debris(r, 0.3, { count: 16, spread: 0.05, start: 0.1, f: [3000, 8200], t: [0.0008, 0.004], tone: 0.6 })), 0.25);
    return t.reverb('cell', 0.15);
  },
  'skill.rimeshards.impact': (r) => {
    const t = new Take(0.5);
    t.add(thump(0.16, 230, 90, 0.014, 0.03, 1.8), 0.6).add(snap(r, 0.002, 2600, 15000), 0.8);
    t.add(unit(shards(r, 0.5, { count: 12, spread: 0.03, f: [2100, 6200], t60: [0.05, 0.2] })), 0.8);
    t.add(unit(debris(r, 0.4, { count: 24, spread: 0.045, f: [2400, 9000], t: [0.0006, 0.003], tone: 0.4 })), 0.4);
    return t.reverb('cell', 0.18);
  },
  'skill.hollowstar.cast': (r, v) => inhale(0.38, 'frost')(r, v).add(shape(thump(0.38, 88, 118, 0.2, 9), (x) => (x / 0.38) ** 2), 0.5),
  'skill.hollowstar.impact': iceBurst(1.5, 1.25, 46),
  'skill.hollowstar.aftermath': (r) => {
    const t = new Take(1.8);
    t.add(unit(shards(r, 1.7, { count: 34, spread: 0.42, f: [2300, 7400], t60: [0.05, 0.25] })), 0.6);
    t.add(unit(shape(filt(noise(r, 1.7), 'bp', drop(5600, 3000, 0.6), 0.7), pluck(0.05, 0.4))), 0.4);
    return t.reverb('crypt', 0.25);
  },
  'skill.wintersgrasp.cast': (r) => {
    const t = new Take(0.42);
    // Cracks that come faster and faster.
    for (let k = 0; k < 26; k++) t.add(snap(r, r.range(0.0008, 0.003), 1800, 13000), r.range(0.2, 0.7) * (0.3 + k / 26), 0.38 * (k / 26) ** 0.6);
    t.add(unit(shape(filt(noise(r, 0.42), 'bp', (x) => 2200 + 6000 * x, 1), (x) => (x / 0.4) ** 1.5 * min(1, max(0, 0.42 - x) / 0.04))), 0.4);
    return t.reverb('crypt', 0.16);
  },
  'skill.wintersgrasp.impact': (r, v) => {
    const t = new Take(1.6).take(iceBurst(1.6, 1.4, 26)(r, v)).take(stone(r, v), 0.5);
    for (let k = 0; k < 3; k++) t.add(snap(r, 0.006, 500, 7000), 0.7, 0.03 + k * 0.035);
    // The grip closes: compressed ice groans.
    return t.add(grind(r, 0.7, line([0, 180], [0.6, 60]), [{ f: 640, t60: 0.05, g: 1 }, { f: 1480, t60: 0.05, g: 0.8 }, { f: 3100, t60: 0.04, g: 0.5 }], swell(0.16, 0.08, 0.22)), 0.45, 0.08);
  },
  'skill.wintersgrasp.aftermath': (r) => {
    const t = new Take(1.9);
    for (let k = 0; k < 5; k++) t.add(grind(r, 0.4, line([0, r.range(90, 160)], [0.4, r.range(30, 60)]), [{ f: r.range(500, 900), t60: 0.06, g: 1 }, { f: r.range(1600, 2500), t60: 0.05, g: 0.8 }], swell(0.12, 0.08, 0.13)), 0.6 * 0.8 ** k, k * r.range(0.24, 0.32));
    t.add(unit(shards(r, 1.7, { count: 16, spread: 0.5, f: [2300, 6400], t60: [0.05, 0.2] })), 0.35);
    return t.reverb('crypt', 0.28);
  },
  'skill.shroudoffrost.cast': inhale(0.3, 'frost'),
  'skill.shroudoffrost.impact': (r) => {
    const t = new Take(1.7);
    t.add(unit(shape(filt(noise(r, 1.7), 'bp', drop(1200, 4600, 0.25), 0.8), pluck(0.05, 0.34))), 0.9);
    t.add(thump(0.6, 100, 52, 0.05, 0.13), 0.75);
    t.add(unit(shards(r, 1.6, { count: 38, spread: 0.3, f: [2000, 7600], t60: [0.08, 0.4] })), 0.5);
    t.add(modal(r, 1.6, [{ f: 1174, t60: 1.2, g: 1 }, { f: 1760, t60: 1, g: 0.6 }, { f: 2349, t60: 0.7, g: 0.4 }], 0.05), 0.16);
    return t.reverb('crypt', 0.28);
  },
  'skill.starlesswinter.cast': (r) => {
    const t = new Take(0.85, 2);
    const rise = (x: number): number => (x / 0.6) ** 1.8 * min(1, max(0, 0.85 - x) / 0.2);
    for (const p of [-0.6, 0.6]) t.add(unit(shape(filt(noise(r, 0.85, 'pink'), 'bp', (x) => 180 + 900 * x, 1.8), rise)), 0.8, 0, p);
    t.add(growl(r, { sec: 0.85, f0: 46, tract: 0.55, path: [[0, 'u'], [0.7, 'o']], env: rise, sub: 0.5, rough: 0.6, breath: 0.4 }), 0.6);
    return t.reverb('cathedral', 0.2);
  },
  'skill.starlesswinter.impact': (r) => {
    const sec = 6.8;
    const t = new Take(sec, 2);
    const env = line([0, 0], [0.12, 1], [5.7, 0.92], [sec, 0]);
    t.add(thump(1.4, 105, 33, 0.06, 0.35, 2.6), 1.1).add(snap(r, 0.005, 700, 9000), 0.5);
    for (const p of [-0.75, 0.75]) {
      const gust = wander(r, 0.9);
      t.add(unit(shape(filt(noise(r, sec, 'pink'), 'bp', (x) => 520 + 260 * gust(x), 2.4), (x) => env(x) * (0.75 + 0.35 * gust(x * 1.3)))), 0.75, 0, p);
      t.add(unit(shape(filt(noise(r, sec, 'pink'), 'bp', (x) => 1250 + 500 * gust(x + 7), 5), (x) => env(x) * (0.4 + 0.6 * max(0, gust(x + 2))))), 0.35, 0, -p);
      t.add(unit(shape(filt(noise(r, sec), 'hp', 4200), (x) => env(x) * (0.6 + 0.3 * gust(x * 2)))), 0.13, 0, p);
      t.add(unit(shape(debris(r, sec, { count: 420, spread: 20, f: [2300, 8200], t: [0.0006, 0.004], tone: 0.55 }), env)), 0.2, 0, p);
    }
    t.add(unit(shape(filt(noise(r, sec, 'brown'), 'lp', 120), env)), 0.6);
    for (let k = 0; k < 5; k++) t.add(whisper(r, 1.3, [[0, 'u'], [0.6, 'a'], [1.2, 'o']], r.range(0.65, 0.95), swell(0.5, 0.25, 0.35)), 0.22, 0.4 + k * 1.05, r.range(-0.9, 0.9));
    return t.reverb('crypt', 0.14);
  },
  'skill.starlesswinter.aftermath': (r) => {
    const t = new Take(2.8, 2);
    for (const p of [-0.6, 0.6]) t.add(unit(shape(filt(noise(r, 2.6, 'pink'), 'bp', drop(900, 240, 0.7), 1.8), pluck(0.05, 0.55))), 0.7, 0, p);
    t.add(thump(1, 85, 36, 0.06, 0.25, 2), 0.7);
    t.add(unit(shards(r, 2.4, { count: 44, spread: 0.6, f: [2600, 8000], t60: [0.06, 0.28] })), 0.3, 0.05);
    return t.reverb('cathedral', 0.35);
  },
  'skill.umbralveil.cast': (r) => {
    const t = new Take(1);
    t.add(whoosh(r, { sec: 0.6, apex: 0.12, lo: 130, hi: 620, body: 1, edge: 0.02 }), 0.9);
    t.add(whisper(r, 0.8, [[0, 'a'], [0.3, 'o'], [0.7, 'u']], 0.75, swell(0.12, 0.07, 0.22)), 0.7);
    t.add(thump(0.5, 96, 44, 0.04, 0.11, 2), 0.8, 0.05).add(reversed(unit(shape(filt(noise(r, 0.3), 'bp', 2400, 1), pluck(0.002, 0.08)))), 0.2, 0.02);
    return t.reverb('crypt', 0.25);
  },

  // --- Impacts --------------------------------------------------------------------------------------------------------
  'impact.flesh': flesh,
  'impact.bone': bone,
  'impact.metal': metal,
  'impact.stone': stone,
  'impact.wax': (r) => {
    const t = new Take(0.7);
    t.add(thump(0.2, 170, 70, 0.02, 0.04, 2), 0.7);
    t.add(unit(shape(filt(noise(r, 0.3, 'pink'), 'lp', drop(3200, 500, 0.05)), pluck(0.002, 0.035))), 0.8).add(bubbles(r, 0.4, 14, [380, 1500], pluck(0.01, 0.09)), 0.4);
    t.add(fire(r, 0.65, (x) => min(1, x / 0.02) * exp(-x / 0.13), 1.1), 0.7, 0.01);
    return t.reverb('cell', 0.16);
  },
  // A blow into cold tallow: a heap with no flame in it. Dull, wet, nothing rings.
  'impact.tallow': (r) => {
    const t = new Take(0.4);
    t.add(thump(0.28, 150 * r.range(0.92, 1.1), 54, 0.02, 0.05, 2.2), 0.9).add(unit(shape(filt(noise(r, 0.2, 'pink'), 'lp', drop(2100, 340, 0.04)), pluck(0.0015, 0.03))), 1.1);
    t.add(unit(debris(r, 0.3, { count: 14, spread: 0.05, f: [220, 900], t: [0.006, 0.02], tone: 0.3 })), 0.7, 0.01).add(bubbles(r, 0.25, 5, [240, 780], pluck(0.02, 0.08)), 0.3, 0.02);
    return t.reverb('cell', 0.13);
  },
  'impact.crit': (r) => {
    const t = new Take(0.8);
    t.add(thump(0.5, 210, 48, 0.026, 0.085, 2.8), 0.9).add(snap(r, 0.004, 1400, 16000), 1.1);
    t.add(plate(r, 0.7, r.range(1250, 1450), 0.6, 1), 0.7).add(shape(plate(r, 0.6, 2350, 0.5), swell(0.05, 0.03, 0.14)), 0.4);
    t.add(unit(shape(filt(noise(r, 0.3, 'pink'), 'bp', drop(1900, 500, 0.04), 0.7), pluck(0.001, 0.03))), 0.8);
    return t.each((c) => drive(unit(c), 1.6)).reverb('cell', 0.2);
  },
  'impact.heavy': (r) => {
    const t = new Take(0.8);
    t.add(thump(0.75, 125, 35, 0.035, 0.16, 3), 1.2).add(unit(shape(filt(noise(r, 0.3, 'brown'), 'lp', 700), pluck(0.001, 0.06))), 1).add(snap(r, 0.004, 400, 4000), 0.7);
    return t.reverb('crypt', 0.1);
  },
  'impact.holy': (r) => {
    const t = new Take(0.8);
    t.add(thump(0.25, 170, 84, 0.025, 0.04), 0.4).add(snap(r, 0.002, 2500, 12000), 0.4);
    t.add(modal(r, 0.8, [{ f: 1174.7, t60: 0.6, g: 1 }, { f: 1760 * r.range(0.998, 1.002), t60: 0.45, g: 0.7 }, { f: 2349, t60: 0.35, g: 0.5 }, { f: 3520, t60: 0.22, g: 0.35 }], 0.002), 0.34);
    t.add(unit(shape(filt(noise(r, 0.4), 'bp', 3400, 1), pluck(0.006, 0.06))), 0.3);
    return t.reverb('crypt', 0.18);
  },
  'impact.fire': blast(0.7, 0.45, 1.2, 8),
  'impact.frost': iceBurst(0.65, 0.5, 14),
  'impact.shadow': (r) => {
    const t = new Take(0.7);
    t.add(reversed(unit(shape(filt(noise(r, 0.07, 'pink'), 'lp', 1500), pluck(0.001, 0.03)))), 0.6);
    t.add(thump(0.45, 150, 40, 0.03, 0.09, 2.6), 1, 0.06);
    t.add(whisper(r, 0.5, [[0, 'o'], [0.4, 'u']], 0.65, swell(0.12, 0.05, 0.13)), 0.6, 0.04);
    return t.reverb('crypt', 0.2);
  },

  // --- Husk: small, starved, high rasp --------------------------------------------------------------------------------
  'enemy.husk.windup': (r) => new Take(0.55).add(beast(r, { sec: 0.42, f0: line([0, 130], [0.35, 235]), tract: 1.12, path: [[0, 'o'], [0.3, 'e']], env: (t) => (t / 0.36) ** 1.4 * min(1, max(0, 0.42 - t) / 0.06), air: 1.4, breath: 0.9, rough: 0.7 })).reverb('cell', 0.16),
  'enemy.husk.attack': (r) => {
    const t = new Take(0.45);
    t.add(whoosh(r, { sec: 0.3, apex: 0.07, lo: 700, hi: 2700, body: 0.15, edge: 0.3 }), 0.8);
    t.add(beast(r, { sec: 0.34, f0: drop(260, 150, 0.1), tract: 1.12, path: [[0, 'e'], [0.25, 'a']], env: swell(0.06, 0.03, 0.09), air: 0.7, rough: 0.7 }), 0.8);
    return t.add(shape(plate(r, 0.3, 1900, 0.2), swell(0.08, 0.03, 0.06)), 0.12).reverb('cell', 0.16);
  },
  'enemy.husk.voice': (r) => {
    const t = new Take(1.3);
    const purr = (x: number): number => swell(0.4, 0.22, 0.4)(x) * (0.55 + 0.45 * sin(TAU * r.range(17.9, 18.1) * x) ** 2);
    return t.add(beast(r, { sec: 1.3, f0: line([0, 88], [0.5, 120], [1.2, 74]), tract: 1.08, path: [[0, 'o'], [0.5, 'a'], [1.1, 'u']], env: purr, sub: 0.6, air: 0.8, rough: 0.6 })).reverb('cell', 0.2);
  },
  'enemy.husk.death': (r, v) => {
    const t = new Take(1.05);
    t.add(beast(r, { sec: 0.6, f0: drop(290, 95, 0.2), tract: 1.12, path: [[0, 'a'], [0.4, 'o']], env: pluck(0.02, 0.17), air: 0.9, rough: 0.8 }), 0.9);
    t.take(bone(r, v), 0.4, 0.02).add(thump(0.2, 115, 55, 0.02, 0.04), 0.6, 0.3).take(flesh(r, v), 0.32, 0.3);
    return t.add(unit(debris(r, 0.5, { count: 20, spread: 0.1, f: [800, 3600], t: [0.001, 0.006], tone: 0.5 })), 0.2, 0.32).reverb('cell', 0.18);
  },

  // --- Votary: whispers, wax and flame --------------------------------------------------------------------------------
  'enemy.votary.windup': (r) => {
    const t = new Take(0.85);
    const path: VowelPath = [[0, 'i'], [0.15, 'a'], [0.3, 'u'], [0.45, 'e'], [0.6, 'o']];
    t.add(whisper(r, 0.75, path, 0.98, (x) => (0.35 + 0.65 * sin(TAU * 3.3 * x) ** 2) * min(1, x / 0.1) * min(1, max(0, 0.75 - x) / 0.1)), 0.9);
    t.add(fire(r, 0.8, (x) => (x / 0.7) ** 2 * min(1, max(0, 0.8 - x) / 0.08), 0.9), 0.55).add(bubbles(r, 0.75, 14, [300, 900], (x) => 0.3 + x), 0.2);
    return t.reverb('crypt', 0.16);
  },
  'enemy.votary.attack': (r) => {
    const t = new Take(0.6);
    t.add(whoosh(r, { sec: 0.5, apex: 0.09, lo: 320, hi: 1300, body: 0.7, edge: 0.06, down: 0.16 }), 0.7);
    return t.add(fire(r, 0.6, swell(0.06, 0.03, 0.17), 1.2), 0.9).add(thump(0.18, 160, 80, 0.02, 0.03), 0.45).reverb('cell', 0.18);
  },
  'enemy.votary.voice': (r) => {
    const t = new Take(1.6);
    const env = (x: number): number => swell(0.7, 0.45, 0.5)(x) * (0.35 + 0.65 * sin(TAU * 2.6 * x + 0.4) ** 2);
    const path: VowelPath = [[0, 'u'], [0.3, 'a'], [0.55, 'i'], [0.85, 'o'], [1.1, 'e'], [1.4, 'u']];
    t.add(whisper(r, 1.6, path, 0.96, env), 0.8);
    return t.add(growl(r, { sec: 1.6, f0: line([0, 98], [0.7, 104], [1.5, 87]), tract: 0.96, path, env, sub: 0.1, rough: 0.15, breath: 0.5, hard: 1.2 }), 0.45).reverb('crypt', 0.25);
  },
  'enemy.votary.death': (r) => {
    const t = new Take(1.3);
    t.add(whisper(r, 1.1, [[0, 'a'], [0.4, 'e'], [1, 'u']], 0.95, pluck(0.03, 0.35)), 0.9);
    t.add(growl(r, { sec: 0.7, f0: drop(190, 92, 0.25), tract: 0.97, path: [[0, 'a'], [0.5, 'o']], env: pluck(0.03, 0.18), sub: 0.2, rough: 0.4, breath: 0.6 }), 0.5);
    t.add(thump(0.25, 105, 52, 0.02, 0.05), 0.7, 0.36).add(unit(shape(filt(noise(r, 0.3, 'pink'), 'lp', 900), swell(0.05, 0.03, 0.09))), 0.4, 0.33);
    t.add(modal(r, 0.4, [{ f: 1480, t60: 0.2, g: 1 }, { f: 2510, t60: 0.13, g: 0.6 }]), 0.14, 0.45);
    return t.add(unit(shape(filt(noise(r, 0.6), 'hp', 3200), pluck(0.02, 0.13))), 0.22, 0.5).reverb('crypt', 0.2);
  },

  // --- Hauler: two and a half metres of bone and iron -----------------------------------------------------------------
  'enemy.hauler.windup': (r) => {
    const t = new Take(1.05);
    t.add(beast(r, { sec: 0.95, f0: line([0, 48], [0.7, 82]), tract: 0.62, path: [[0, 'u'], [0.5, 'o'], [0.8, 'a']], env: (x) => (x / 0.8) ** 1.1 * min(1, max(0, 0.95 - x) / 0.12), sub: 0.55, rough: 0.6 }));
    t.add(grind(r, 0.9, 26, [{ f: 240, t60: 0.12, g: 1 }, { f: 570, t60: 0.1, g: 0.7 }, { f: 1340, t60: 0.06, g: 0.4 }], swell(0.45, 0.25, 0.25)), 0.3);
    return t.add(unit(chain(r, 0.9, 16, swell(0.5, 0.3, 0.3), 1.8)), 0.2).reverb('crypt', 0.16);
  },
  'enemy.hauler.attack': (r, v) => {
    const t = new Take(1.5);
    t.add(thump(1.2, 112, 31, 0.045, 0.24, 3), 1.25).take(stone(r, v), 0.9);
    t.add(bell(r, 1.2, 118, { t60: 1.3, bright: 0.6, crack: 1.4 }), 0.5);
    t.add(unit(debris(r, 1.3, { count: 70, spread: 0.2, f: [380, 3600], t: [0.002, 0.011], tone: 0.3 })), 0.5, 0.03);
    return t.each((c) => drive(unit(c), 1.9)).reverb('crypt', 0.2);
  },
  'enemy.hauler.sweep': (r) => {
    const t = new Take(0.95);
    t.add(whoosh(r, { sec: 0.8, apex: 0.2, lo: 110, hi: 520, body: 1.3, edge: 0.02 }));
    t.add(beast(r, { sec: 0.6, f0: drop(95, 58, 0.2), tract: 0.62, path: [[0, 'a'], [0.5, 'o']], env: swell(0.12, 0.07, 0.2) }), 0.6);
    return t.add(unit(chain(r, 0.7, 14, swell(0.24, 0.1, 0.2), 1.8)), 0.18).reverb('crypt', 0.15);
  },
  'enemy.hauler.voice': (r) => {
    const t = new Take(1.9);
    t.add(beast(r, { sec: 1.8, f0: line([0, 44], [0.6, 56], [1.7, 39]), tract: 0.6, path: [[0, 'u'], [0.6, 'o'], [1.6, 'u']], env: swell(0.6, 0.35, 0.55), sub: 0.6, air: 0.9, rough: 0.6 }));
    return t.add(unit(debris(r, 1.6, { count: 16, spread: 0.5, f: [700, 2100], t: [0.004, 0.012], tone: 0.8 })), 0.18, 0.1).reverb('crypt', 0.2);
  },
  'enemy.hauler.death': (r, v) => {
    const t = new Take(2.3);
    t.add(beast(r, { sec: 1.2, f0: drop(92, 40, 0.4), tract: 0.6, path: [[0, 'a'], [0.5, 'o'], [1.1, 'u']], env: pluck(0.04, 0.4), sub: 0.6 }), 0.9);
    t.add(thump(1, 90, 32, 0.05, 0.22, 2.6), 1.15, 0.52).take(stone(r, v), 0.5, 0.52);
    for (let k = 0; k < 9; k++) t.take(bone(r, v), 0.55 * r.range(0.4, 1), 0.54 + r.next() ** 1.5 * 0.8);
    return t.add(unit(debris(r, 1.5, { count: 90, spread: 0.28, f: [600, 3300], t: [0.002, 0.012], tone: 0.7 })), 0.4, 0.55).reverb('crypt', 0.2);
  },

  // --- Wax of the undervaults -------------------------------------------------------------------------------------------
  // No bell, no plank: dripping, and the dull pieces of something that was soft a moment ago.
  'wax.set': (r) => {
    const t = new Take(0.62);
    // It tightens from the rim inwards: small cracks that come faster and then stop.
    t.add(unit(filt(shape(reversed(debris(r, 0.34, { count: 60, spread: 0.11, f: [700, 3600], t: [0.001, 0.005], tone: 0.6 })), (x) => 0.3 + x * 2), 'lp', 5200)), 0.8);
    t.add(unit(shards(r, 0.3, { count: 7, spread: 0.05, f: [520, 1500], t60: [0.03, 0.09] })), 0.6, 0.3).add(thump(0.16, 170, 92, 0.014, 0.03, 1.8), 0.55, 0.3);
    return t.add(unit(shape(filt(noise(r, 0.4), 'hp', 3800), swell(0.3, 0.14, 0.05))), 0.16).reverb('cell', 0.16);
  },
  'wax.thaw': (r) => {
    const t = new Take(0.75);
    const warm = swell(0.3, 0.16, 0.24);
    t.add(unit(shape(filt(noise(r, 0.75, 'pink'), 'lp', line([0, 400], [0.35, 1500], [0.7, 500])), warm)), 0.6).add(bubbles(r, 0.7, 22, [220, 760], warm), 0.8);
    return t.add(fire(r, 0.6, swell(0.1, 0.06, 0.16), 1.1), 0.35).reverb('cell', 0.16);
  },
  'wax.shatter': (r) => {
    const t = new Take(0.66);
    t.add(thump(0.2, 165, 74, 0.014, 0.03, 2), 0.7).add(snap(r, 0.004, 500, 4200), 0.9);
    // Pieces of a candle, not of a jug: low, short, no ring.
    t.add(unit(shards(r, 0.5, { count: 20, spread: 0.07, f: [380, 1700], t60: [0.018, 0.06] })), 1, 0.004);
    return t.add(unit(debris(r, 0.5, { count: 34, spread: 0.11, f: [500, 2600], t: [0.002, 0.009], tone: 0.4 })), 0.5, 0.05).reverb('cell', 0.18);
  },
  // Somebody has put a light out between two fingers.
  'wax.out': (r) => {
    const t = new Take(0.5);
    t.add(snap(r, 0.0025, 900, 7000), 0.7).add(thump(0.12, 250, 110, 0.018, 0.022, 1.6), 0.6);
    t.add(unit(shape(filt(noise(r, 0.45), 'hp', drop(2300, 4600, 0.12)), pluck(0.006, 0.075))), 0.6, 0.012);
    return t.add(bubbles(r, 0.2, 2, [520, 900], () => 1), 0.25, r.range(0.16, 0.22)).reverb('crypt', 0.16);
  },
  // Three candles run together behind the hero's back. Nothing else in the game boils, so he knows it without looking.
  'wax.merge': (r) => {
    const t = new Take(1.55);
    const swellUp = (x: number): number => min(1, x / 0.9) ** 1.3 * min(1, max(0, 1.1 - x) / 0.12);
    t.add(unit(bubbles(r, 1.15, 74, [140, 620], swellUp)), 0.9).add(unit(bubbles(r, 1.1, 60, [520, 1700], swellUp)), 0.75);
    t.add(unit(shape(filt(noise(r, 1.15, 'pink'), 'bp', line([0, 170], [1, 620]), 1.5), swellUp)), 0.65);
    t.add(unit(shape(filt(noise(r, 1.15, 'brown'), 'lp', 140), swellUp)), 0.5);
    return t.add(thump(0.55, 96, 40, 0.05, 0.13, 2.6), 1.1, 0.98).add(unit(shape(filt(noise(r, 0.3, 'pink'), 'lp', drop(1800, 300, 0.06)), pluck(0.003, 0.05))), 0.8, 0.98).reverb('crypt', 0.2);
  },
  // The heap gets up. Many mouths, and every one of them is full.
  'wax.rise': (r) => {
    const t = new Take(1.45);
    t.add(mouths(r, 1.25, line([0, 40], [0.5, 66], [1.15, 48]), [[0, 'u'], [0.45, 'o'], [1.1, 'u']], swell(0.5, 0.26, 0.36)));
    t.add(unit(shape(filt(noise(r, 0.8, 'pink'), 'bp', line([0, 220], [0.5, 900]), 2.2), (x) => (x / 0.5) ** 1.4 * min(1, max(0, 0.58 - x) / 0.06))), 0.45);
    return t.add(bubbles(r, 1.2, 20, [150, 620], swell(0.45, 0.2, 0.4)), 0.3).reverb('crypt', 0.2);
  },

  // --- Taperling: an old candle on two cords. It has no voice, only a wick that spits ------------------------------------
  'enemy.taperling.windup': (r) => {
    const t = new Take(0.5);
    const up = (x: number): number => (x / 0.4) ** 1.7 * min(1, max(0, 0.44 - x) / 0.04);
    t.add(fire(r, 0.46, up, 1.3), 0.9).add(unit(shape(filt(noise(r, 0.46), 'bp', line([0, 900], [0.42, 3200]), 1.3), up)), 0.55);
    return t.add(unit(creak(r, 0.4, line([0, 26], [0.4, 60]), 1.5, up)), 0.22).reverb('cell', 0.15);
  },
  'enemy.taperling.attack': (r) => {
    const t = new Take(0.5);
    t.add(whoosh(r, { sec: 0.22, apex: 0.05, lo: 500, hi: 1900, body: 0.25, edge: 0.1 }), 0.55);
    t.add(unit(shape(filt(noise(r, 0.2, 'pink'), 'lp', drop(3000, 620, 0.03)), pluck(0.002, 0.022))), 0.7, 0.06).add(bubbles(r, 0.2, 5, [520, 1500], pluck(0.01, 0.06)), 0.3, 0.07);
    return t.add(unit(shape(filt(noise(r, 0.4), 'hp', 2900), pluck(0.012, 0.09))), 0.4, 0.07).reverb('cell', 0.15);
  },
  'enemy.taperling.voice': (r) => {
    const t = new Take(1);
    const spit = wander(r, 9);
    const env = (x: number): number => swell(0.4, 0.22, 0.3)(x) * (0.55 + 0.45 * spit(x));
    t.add(fire(r, 1, env, 0.9), 0.8).add(whisper(r, 0.95, [[0, 'u'], [0.5, 'o'], [0.9, 'u']], 1.1, swell(0.45, 0.2, 0.25)), 0.35);
    return t.add(bubbles(r, 0.2, 1, [640, 980], () => 1), 0.3, r.range(0.5, 0.75)).reverb('cell', 0.18);
  },
  'enemy.taperling.death': (r) => {
    const t = new Take(0.72);
    t.add(snap(r, 0.003, 700, 5200), 0.75).add(unit(shards(r, 0.2, { count: 5, spread: 0.025, f: [700, 1700], t60: [0.02, 0.05] })), 0.5);
    t.add(unit(shape(filt(noise(r, 0.35, 'pink'), 'lp', drop(2400, 400, 0.07)), swell(0.03, 0.02, 0.06))), 0.7, 0.03).add(thump(0.14, 180, 84, 0.018, 0.028), 0.5, 0.05);
    // What is left of it drips.
    for (const at of [0.3, 0.3 + r.range(0.12, 0.2)]) t.add(bubbles(r, 0.1, 1, [480, 900], () => 1), 0.32, at);
    return t.reverb('cell', 0.2);
  },

  // --- Clot: a heap of half-molten bodies --------------------------------------------------------------------------------
  'enemy.clot.windup': (r) => {
    const t = new Take(1.15);
    const heave = (x: number): number => (x / 0.85) ** 1.2 * min(1, max(0, 1 - x) / 0.1);
    t.add(mouths(r, 1.02, line([0, 44], [0.85, 92]), [[0, 'u'], [0.5, 'o'], [0.85, 'a']], heave));
    return t.add(unit(shape(filt(noise(r, 1, 'pink'), 'bp', line([0, 200], [0.9, 820]), 2), heave)), 0.5).add(bubbles(r, 0.95, 26, [160, 700], heave), 0.35).reverb('crypt', 0.16);
  },
  'enemy.clot.attack': (r) => {
    const t = new Take(1.35);
    t.add(thump(1, 104, 30, 0.05, 0.2, 3), 1.25).add(unit(shape(filt(noise(r, 0.6, 'pink'), 'lp', drop(4200, 420, 0.11)), pluck(0.002, 0.1))), 1.6);
    t.add(unit(debris(r, 1, { count: 60, spread: 0.17, f: [240, 1300], t: [0.005, 0.02], tone: 0.3 })), 0.65, 0.04).add(bubbles(r, 0.9, 30, [180, 900], pluck(0.05, 0.25)), 0.4, 0.08);
    return t.each((c) => drive(unit(c), 1.7)).reverb('crypt', 0.18);
  },
  'enemy.clot.voice': (r) => {
    const t = new Take(1.6);
    t.add(mouths(r, 1.5, line([0, 42], [0.6, 54], [1.4, 38]), [[0, 'u'], [0.7, 'o'], [1.4, 'u']], swell(0.55, 0.3, 0.42)));
    return t.add(bubbles(r, 1.4, 12, [170, 620], swell(0.6, 0.3, 0.4)), 0.35).reverb('crypt', 0.2);
  },
  'enemy.clot.death': (r) => {
    const t = new Take(1.8);
    t.add(mouths(r, 1, drop(96, 38, 0.35), [[0, 'a'], [0.4, 'o'], [0.9, 'u']], pluck(0.04, 0.32)), 0.85);
    // It falls in on itself and runs out over the floor.
    t.add(thump(0.7, 92, 34, 0.05, 0.15, 2.4), 1, 0.3).add(unit(shape(filt(noise(r, 1.3, 'pink'), 'lp', drop(2200, 340, 0.3)), swell(0.35, 0.1, 0.32))), 0.9);
    return t.add(bubbles(r, 1.5, 60, [140, 760], swell(0.5, 0.2, 0.42)), 0.55, 0.1).reverb('crypt', 0.2);
  },

  // --- Oathbound: hollow iron -----------------------------------------------------------------------------------------
  'enemy.oathbound.windup': (r) => {
    const t = new Take(0.8);
    t.add(helmet(beast(r, { sec: 0.7, f0: line([0, 86], [0.55, 128]), tract: 0.9, path: [[0, 'u'], [0.3, 'o'], [0.6, 'e']], env: (x) => (x / 0.6) ** 1.1 * min(1, max(0, 0.7 - x) / 0.08), sub: 0.35 })), 0.9);
    return t.add(unit(chain(r, 0.6, 18, swell(0.25, 0.15, 0.2), 0.8)), 0.24).reverb('crypt', 0.14);
  },
  'enemy.oathbound.attack': (r) => {
    const t = new Take(0.5);
    t.add(whoosh(r, { sec: 0.4, apex: 0.07, lo: 560, hi: 3100, body: 0.2, edge: 0.3, down: 0.08 }));
    t.add(shape(plate(r, 0.4, 1350, 0.3), swell(0.08, 0.03, 0.09)), 0.25).add(unit(chain(r, 0.3, 12, pluck(0.02, 0.08), 0.8)), 0.22);
    return t.add(helmet(beast(r, { sec: 0.3, f0: drop(170, 110, 0.1), tract: 0.9, path: [[0, 'a'], [0.2, 'o']], env: swell(0.05, 0.03, 0.07) })), 0.45).reverb('cell', 0.18);
  },
  'enemy.oathbound.voice': (r) => {
    const env = (x: number): number => swell(0.55, 0.35, 0.45)(x) * (0.5 + 0.5 * sin(TAU * 2.1 * x + 0.9) ** 2);
    const v = beast(r, { sec: 1.4, f0: line([0, 78], [0.5, 92], [1.3, 66]), tract: 0.88, path: [[0, 'o'], [0.4, 'u'], [0.8, 'a'], [1.2, 'o']], env, sub: 0.4 });
    return new Take(1.5).add(helmet(v)).reverb('crypt', 0.22);
  },
  'enemy.oathbound.death': (r, v) => {
    const t = new Take(1.45);
    t.add(helmet(beast(r, { sec: 0.6, f0: drop(180, 70, 0.25), tract: 0.9, path: [[0, 'a'], [0.5, 'u']], env: pluck(0.02, 0.18), sub: 0.4 })), 0.7);
    t.take(metal(r, v), 0.5, 0.02);
    for (const at of [0.24, 0.38, 0.47, 0.62, 0.8]) t.add(plate(r, 0.5, r.range(260, 720), r.range(0.15, 0.4)), r.range(0.25, 0.6), at + r.range(-0.03, 0.03));
    t.add(thump(0.3, 120, 54, 0.02, 0.06), 0.7, 0.28).take(bone(r, v), 0.5, 0.34);
    return t.add(unit(chain(r, 0.9, 40, pluck(0.05, 0.25), 0.8)), 0.35, 0.22).reverb('crypt', 0.17);
  },
  'enemy.emerge': (r, v) => {
    const t = new Take(1.25);
    t.take(stone(r, v), 0.7).add(thump(0.5, 95, 40, 0.04, 0.1, 2), 0.7);
    t.add(unit(debris(r, 1.1, { count: 120, spread: 0.24, f: [350, 3400], t: [0.001, 0.01], tone: 0.2 })), 0.8, 0.02);
    t.add(unit(shape(filt(noise(r, 1.1, 'brown'), 'lp', 520), swell(0.3, 0.15, 0.3))), 0.5);
    return t.add(beast(r, { sec: 0.7, f0: line([0, 80], [0.4, 150], [0.7, 110]), tract: 1.02, path: [[0, 'u'], [0.5, 'a']], env: swell(0.4, 0.2, 0.15) }), 0.4, 0.3).reverb('cell', 0.2);
  },
  'enemy.elite': (r) => {
    const t = new Take(2.3);
    // Bone horn: a rough fifth that sags.
    for (const [m, g] of [[1, 1], [1.5, 0.5], [2.01, 0.3]] as const) t.add(growl(r, { sec: 1.9, f0: (x) => 73.4 * m * (1 - 0.05 * max(0, x - 1.1)), tract: 0.75, path: [[0, 'u'], [0.4, 'o'], [1.6, 'u']], env: swell(0.4, 0.2, 0.7), sub: 0.15, rough: 0.2, breath: 0.2, vibrato: 0.004, hard: 2.2 }), g * 0.8);
    t.add(bell(r, 2, 220, { t60: 2, bright: 0.8, crack: 0.8 }), 0.4, 0.06).add(unit(chain(r, 0.9, 20, pluck(0.02, 0.3), 1.4)), 0.2);
    return t.add(thump(0.9, 85, 37, 0.05, 0.2, 2), 0.8).reverb('cathedral', 0.3);
  },

  // --- Danger on the ground -------------------------------------------------------------------------------------------
  'telegraph.warn': (r) => {
    const t = new Take(0.75);
    const rise = (x: number): number => (x / 0.6) ** 1.6 * min(1, max(0, 0.72 - x) / 0.1);
    t.add(unit(shape(filt(noise(r, 0.75), 'bp', (x) => 1300 + 2600 * (x / 0.7), 2.4), rise)), 0.8);
    // Minor second: reads as danger even when quiet.
    for (const f of [311.1, 329.6]) t.add(shape(modal(r, 0.75, [{ f, t60: 6, g: 1 }, { f: f * 2, t60: 5, g: 0.35 }], 0.02), (x) => rise(x) * (0.55 + 0.45 * sin(TAU * 7 * x) ** 2)), 0.3);
    return t.add(thump(0.3, 105, 62, 0.03, 0.07), 0.6).reverb('cell', 0.15);
  },
  'telegraph.boss': (r) => {
    const t = new Take(1.3);
    const rise = (x: number): number => (x / 0.95) ** 1.5 * min(1, max(0, 1.2 - x) / 0.22);
    for (let k = 0; k < 9; k++) t.add(snap(r, 0.005, 400, 5200), 0.25 + 0.05 * k, 0.95 * (k / 9) ** 0.8);
    t.add(unit(shape(filt(noise(r, 1.3, 'brown'), 'lp', (x) => 160 + 900 * x), rise)), 0.9).add(fire(r, 1.3, rise, 0.8), 0.5);
    for (const f of [110, 116.5, 220]) t.add(shape(modal(r, 1.3, [{ f, t60: 9, g: 1 }, { f: f * 2, t60: 8, g: 0.4 }, { f: f * 3, t60: 8, g: 0.2 }], 0.03), rise), 0.25);
    return t.add(thump(0.7, 80, 40, 0.05, 0.16, 2), 0.9).reverb('crypt', 0.2);
  },
  'hazard.explosion': blast(1.6, 1.25, 1, 48),
  'hazard.frost': iceBurst(1.5, 1.35, 40),
  'hazard.fire': (r) => {
    const t = new Take(2);
    return t.add(fire(r, 2, (x) => min(1, x / 0.05) * (0.35 * exp(-x / 0.8) + 0.65 * exp(-x / 0.12)), 1.1)).add(thump(0.5, 95, 44, 0.04, 0.1, 2), 0.7).reverb('crypt', 0.16);
  },
  'hazard.poison': (r) => {
    const t = new Take(1.8);
    t.add(bubbles(r, 1.7, 60, [140, 780], pluck(0.05, 0.6)), 0.7);
    t.add(unit(shape(filt(noise(r, 1.8), 'bp', drop(1900, 3400, 0.5), 0.9), pluck(0.12, 0.5))), 0.5);
    return t.add(unit(shape(filt(noise(r, 0.8, 'pink'), 'lp', 520), pluck(0.02, 0.14))), 0.8).reverb('crypt', 0.18);
  },
  'hazard.lightning': (r) => {
    const t = new Take(1.6);
    // Leader and two or three return strokes, then the air closes.
    let at = 0;
    for (let k = 0; k < 4; k++) {
      t.add(snap(r, 0.005 + 0.004 * k, 700, 16000), 1.6 * 0.85 ** k, at);
      t.add(unit(shape(filt(noise(r, 0.12), 'hp', 1500), pluck(0.0004, 0.024))), 1.1 * 0.85 ** k, at);
      at += r.range(0.018, 0.055);
    }
    const buzz = debris(r, 0.4, { count: 60, spread: 0.09, f: [1800, 9000], t: [0.0003, 0.002], tone: 0.1 });
    t.add(unit(buzz), 0.8).add(thump(0.9, 125, 40, 0.03, 0.12, 3), 0.8, 0.01);
    t.add(unit(shape(filt(noise(r, 1.5, 'brown'), 'lp', drop(900, 160, 0.25)), pluck(0.01, 0.32))), 0.6, 0.03);
    return t.each((c) => drive(unit(c), 1.8)).reverb('crypt', 0.2);
  },
  'hazard.wall': (r, v) => {
    const t = new Take(1.15);
    t.add(grind(r, 0.7, line([0, 70], [0.55, 32]), [{ f: 170, t60: 0.12, g: 1 }, { f: 420, t60: 0.1, g: 0.9 }, { f: 1050, t60: 0.07, g: 0.6 }], swell(0.25, 0.14, 0.18)), 0.9);
    t.take(stone(r, v), 0.9, 0.48).add(thump(0.5, 92, 40, 0.03, 0.12, 2.2), 1, 0.48);
    return t.add(unit(debris(r, 0.7, { count: 50, spread: 0.12, f: [500, 3600], t: [0.001, 0.008], tone: 0.3 })), 0.35, 0.45).reverb('crypt', 0.18);
  },
  'reaction.shatter': iceBurst(1.2, 0.9, 58),
  'reaction.thermal': (r) => {
    const t = new Take(1.3);
    t.add(snap(r, 0.003, 1500, 12000), 0.6).add(thump(0.4, 140, 55, 0.025, 0.08, 2), 0.8);
    t.add(unit(shape(filt(noise(r, 1.3), 'bp', drop(6200, 2400, 0.25), 0.55), pluck(0.012, 0.24))), 0.9).add(unit(shape(filt(noise(r, 1.2, 'pink'), 'lp', 700), pluck(0.02, 0.16))), 0.5);
    return t.reverb('crypt', 0.18);
  },
  'reaction.hemorrhage': (r, v) => {
    const t = new Take(1).take(flesh(r, v), 0.8);
    t.add(unit(shape(filt(noise(r, 0.6, 'pink'), 'bp', drop(1700, 420, 0.1), 0.7), pluck(0.004, 0.07))), 0.9).add(bubbles(r, 0.6, 30, [240, 1100], pluck(0.01, 0.13)), 0.5);
    return t.add(unit(debris(r, 0.8, { count: 34, spread: 0.15, f: [500, 2200], t: [0.002, 0.009], tone: 0.5 })), 0.35, 0.06).reverb('cell', 0.2);
  },
  'reaction.detonate': blast(1.2, 0.8, 1.4, 24),

  // --- The Drowned Cantor ---------------------------------------------------------------------------------------------
  'boss.intro': (r) => {
    const t = new Take(7, 2);
    t.add(unit(shape(filt(noise(r, 3.4, 'brown'), 'lp', line([0, 90], [2.4, 700], [3.4, 200])), swell(2, 1, 0.7))), 0.75);
    t.add(bubbles(r, 2.8, 120, [120, 620], swell(1.8, 0.9, 0.5)), 0.22, 0, -0.3).add(unit(chain(r, 3, 70, swell(1.7, 0.8, 0.8), 2.2)), 0.2, 0, 0.4);
    t.add(unit(shape(filt(noise(r, 1.6, 'pink'), 'bp', drop(2600, 700, 0.4), 0.6), swell(0.2, 0.1, 0.5))), 0.4, 2);
    // The sim lets it rise for 2 s and roar after that.
    t.add(bell(r, 4.6, TOLL * 2, { t60: 9, bright: 1.25, crack: 1.1 }), 1, 1.98).add(thump(2, 95, 29, 0.07, 0.5, 2.6), 1.1, 1.98);
    t.take(drowned(r, 2.8, line([0, 46], [0.7, 74], [2.6, 41]), [[0, 'u'], [0.7, 'a'], [2, 'o'], [2.7, 'u']], swell(0.7, 0.35, 0.85)), 0.85, 2.05);
    t.take(choir(r, 3.4, [38, 45, 50, 51], [[0, 'u'], [1.2, 'o'], [3, 'u']], swell(1.5, 0.8, 0.9), { voices: 6 }), 0.4, 2.8);
    return t.reverb('cathedral', 0.35);
  },
  'boss.windup': (r) => {
    const t = new Take(1.35);
    const rise = (x: number): number => (x / 0.95) ** 1.2 * min(1, max(0, 1.15 - x) / 0.18);
    t.add(mono(drowned(r, 1.2, line([0, 42], [0.9, 71]), [[0, 'u'], [0.9, 'o']], rise)), 0.9);
    t.add(grind(r, 1.1, 21, [{ f: 146, t60: 0.3, g: 1 }, { f: 347, t60: 0.25, g: 0.8 }, { f: 820, t60: 0.15, g: 0.5 }], rise), 0.4);
    return t.add(unit(chain(r, 1.1, 24, rise, 2.2)), 0.2).reverb('cathedral', 0.22);
  },
  'boss.sweep': (r) => {
    const t = new Take(1.6);
    t.add(whoosh(r, { sec: 1.1, apex: 0.22, lo: 75, hi: 460, body: 1.6, edge: 0.02, down: 0.28 })).add(whoosh(r, { sec: 0.9, apex: 0.26, lo: 300, hi: 1500, body: 0, edge: 0.05 }), 0.35);
    t.add(unit(chain(r, 1, 34, swell(0.3, 0.12, 0.3), 2.2)), 0.35).add(thump(0.8, 88, 34, 0.05, 0.2, 2.4), 0.9, 0.16);
    return t.reverb('cathedral', 0.2);
  },
  'boss.slam': (r, v) => {
    const t = new Take(3);
    t.add(thump(2, 120, 27, 0.06, 0.44, 3.4), 1.4).take(stone(r, v), 0.9).add(snap(r, 0.007, 350, 7000), 0.7);
    t.add(bell(r, 2.8, TOLL * 3, { t60: 4, bright: 1.2, crack: 1.8 }), 0.75).add(plate(r, 1.6, 412, 0.9), 0.3);
    t.add(unit(debris(r, 2.4, { count: 150, spread: 0.34, f: [240, 3300], t: [0.002, 0.014], tone: 0.3 })), 0.55, 0.05);
    t.add(unit(shape(filt(noise(r, 1.2, 'pink'), 'bp', drop(2200, 600, 0.2), 0.6), pluck(0.03, 0.2))), 0.4, 0.03);
    return t.each((c) => drive(unit(c), 2)).reverb('cathedral', 0.26);
  },
  'boss.toll': (r) => {
    const t = new Take(4.6);
    t.add(bell(r, 4.4, TOLL * 3, { t60: 9, bright: 1.3, crack: 1.1 })).add(bell(r, 4.4, TOLL * 2, { t60: 9, bright: 1.1, crack: 0.8 }), 0.8);
    t.add(plate(r, 2, TOLL * 7.3, 1.4), 0.12).add(thump(1.6, 105, 38, 0.06, 0.3, 2.6), 0.8).add(shape(filt(noise(r, 2.4, 'brown'), 'lp', 300), swell(0.25, 0.15, 0.7)), 0.4);
    return t.reverb('cathedral', 0.3);
  },
  'boss.chains': (r, v) => {
    const t = new Take(1.8);
    for (let k = 0; k < 3; k++) {
      const at = k * 0.055;
      t.add(whoosh(r, { sec: 0.4, apex: 0.08, lo: 300, hi: 1500, body: 0.5, edge: 0.05 }), 0.4, at).add(plate(r, 0.9, r.range(150, 260), 0.5), 0.5, at + 0.07).add(snap(r, 0.004, 900, 9000), 0.5, at + 0.07);
    }
    t.add(unit(chain(r, 1.4, 90, pluck(0.05, 0.32), 2.2)), 0.8).take(stone(r, v), 0.6, 0.08).add(thump(1, 98, 33, 0.05, 0.22, 2.6), 1.1, 0.07);
    return t.each((c) => drive(unit(c), 1.7)).reverb('cathedral', 0.2);
  },
  'boss.charge': (r, v) => {
    const t = new Take(2);
    for (let k = 0; k < 4; k++) {
      const at = k * 0.23;
      t.add(thump(0.5, 100, 34, 0.04, 0.12, 2.6), 0.75 + k * 0.1, at).take(stone(r, v), 0.4, at);
      t.add(unit(shape(filt(noise(r, 0.5), 'bp', drop(3000, 900, 0.12), 0.6), swell(0.05, 0.03, 0.12))), 0.4, at).add(bubbles(r, 0.4, 12, [260, 1300], pluck(0.03, 0.1)), 0.2, at);
    }
    t.add(mono(drowned(r, 1.6, line([0, 52], [0.8, 82], [1.5, 50]), [[0, 'o'], [0.7, 'a'], [1.4, 'o']], swell(0.75, 0.4, 0.4))), 0.8);
    return t.each((c) => drive(unit(c), 1.6)).reverb('cathedral', 0.2);
  },
  'boss.roar': (r) => {
    const t = new Take(3);
    t.add(mono(drowned(r, 2.5, line([0, 50], [0.5, 92], [1.3, 84], [2.4, 40]), [[0, 'o'], [0.4, 'a'], [1.4, 'e'], [2.2, 'u']], swell(0.55, 0.3, 0.9))));
    t.add(mono(choir(r, 2.4, [50, 51, 57, 58], [[0, 'o'], [0.5, 'a'], [2, 'u']], swell(0.6, 0.35, 0.75), { voices: 4, bright: 1.6 })), 0.45);
    return t.add(bell(r, 2.6, TOLL * 2, { t60: 3, bright: 0.7, crack: 1 }), 0.3).reverb('cathedral', 0.28);
  },
  'boss.cinder': (r, v) => new Take(1).take(blast(1, 0.65, 1.3, 14)(r, v)).add(unit(shape(filt(noise(r, 0.9), 'hp', 3400), pluck(0.03, 0.18))), 0.28, 0.05),
  'boss.phase': (r) => {
    const t = new Take(5, 2);
    // The bell splits: metal screams, then gives way.
    const scream = grind(r, 1.1, line([0, 130], [0.8, 420], [1.1, 90]), [{ f: 620, t60: 0.2, g: 1 }, { f: 1390, t60: 0.2, g: 0.9 }, { f: 2230, t60: 0.15, g: 0.8 }, { f: 3740, t60: 0.1, g: 0.5 }], swell(0.7, 0.35, 0.14));
    t.add(scream, 0.55, 0.14, -0.2).add(thump(2.2, 125, 27, 0.06, 0.5, 3.2), 1.4, 0.96).add(snap(r, 0.008, 400, 12000), 0.8, 0.96);
    t.add(bell(r, 3.8, TOLL * 2.84, { t60: 5, bright: 1.25, crack: 2 }), 0.9, 0.96).add(plate(r, 2.4, 208, 1.5), 0.4, 0.98, 0.5);
    t.add(fire(r, 2.6, (x) => min(1, x / 0.03) * exp(-x / 0.6), 1.5), 0.7, 0.98, -0.4).add(fire(r, 2.6, (x) => min(1, x / 0.03) * exp(-x / 0.6), 1.5), 0.7, 0.99, 0.4);
    t.take(choir(r, 2.6, [50, 51, 57, 58, 62], [[0, 'a'], [1.8, 'o']], swell(0.35, 0.18, 0.95), { voices: 6, bright: 1.8 }), 0.75, 1.04);
    t.take(drowned(r, 2.4, line([0, 60], [0.5, 98], [2.2, 44]), [[0, 'o'], [0.4, 'a'], [2, 'o']], swell(0.55, 0.25, 0.8)), 0.7, 1.12);
    return t.each((c) => drive(scale(c, 0.55), 1.8)).reverb('cathedral', 0.3);
  },
  'boss.stagger': (r, v) => {
    const t = new Take(3.1);
    t.add(grind(r, 0.9, line([0, 60], [0.8, 18]), [{ f: 190, t60: 0.3, g: 1 }, { f: 460, t60: 0.25, g: 0.9 }, { f: 1080, t60: 0.15, g: 0.6 }], swell(0.35, 0.2, 0.3)), 0.7);
    t.add(thump(1.5, 105, 29, 0.06, 0.34, 3), 1.2, 0.55).take(stone(r, v), 0.7, 0.55).add(bell(r, 2.5, TOLL * 1.88, { t60: 3.4, crack: 1.5 }), 0.7, 0.56).add(bell(r, 2.3, TOLL * 2.13, { t60: 2.6, crack: 0.8 }), 0.4, 0.62);
    return t.add(mono(drowned(r, 1.6, line([0, 84], [1.5, 42]), [[0, 'a'], [1.3, 'u']], pluck(0.06, 0.5))), 0.7, 0.1).reverb('cathedral', 0.28);
  },
  'boss.death': (r, v) => {
    const t = new Take(9, 2);
    t.take(drowned(r, 3.6, line([0, 96], [0.8, 78], [3.4, 33]), [[0, 'a'], [1.4, 'o'], [3.2, 'u']], (x) => min(1, x / 0.1) * exp(-x / 1.4)), 0.95);
    for (const [at, g] of [[0.7, 0.7], [1.35, 0.85], [2.2, 1.3]] as const) t.add(thump(2, 110, 27, 0.06, 0.45, 3), g, at).take(stone(r, v), g * 0.6, at);
    t.add(bell(r, 6, TOLL * 2, { t60: 11, bright: 1.25, crack: 2 }), 1, 2.2);
    for (let k = 0; k < 8; k++) t.add(plate(r, 2, r.range(140, 640), r.range(0.4, 1.4)), 0.35 * r.range(0.5, 1), 2.25 + r.next() ** 1.4 * 1.5, r.range(-0.8, 0.8));
    t.add(unit(debris(r, 3, { count: 220, spread: 0.6, f: [260, 3600], t: [0.002, 0.014], tone: 0.35 })), 0.5, 2.25);
    t.add(unit(shape(filt(noise(r, 3.4, 'pink'), 'bp', drop(2400, 300, 0.9), 0.6), swell(0.4, 0.2, 1))), 0.45, 2.4).add(bubbles(r, 5, 170, [110, 640], (x) => exp(-x / 2)), 0.25, 3);
    // Out of the noise a clean open fifth: the choir is free.
    t.take(choir(r, 5, [50, 57, 62, 69], [[0, 'o'], [2, 'a'], [4.6, 'u']], swell(2.4, 1.1, 1.2), { voices: 6 }), 0.55, 3.8);
    return t.reverb('cathedral', 0.35);
  },

  // --- The Blind Coffinwright: no bell and no water, everything dry ----------------------------------------------------
  'wright.windup': (r) => {
    const t = new Take(0.85);
    const rise = (x: number): number => (x / 0.5) ** 1.3 * min(1, max(0, 0.62 - x) / 0.1);
    t.add(whisper(r, 0.7, [[0, 'e'], [0.55, 'i']], 1.12, rise)).add(sniffle(r, 0.62, rise), 0.35);
    return t.add(creak(r, 0.75, line([0, 26], [0.6, 46]), 1, swell(0.4, 0.22, 0.14)), 0.5).reverb('crypt', 0.14);
  },
  'wright.nail': (r, v) => {
    const t = new Take(1.1);
    t.add(thump(0.8, 145, 40, 0.03, 0.12, 3), 1.15).take(stone(r, v), 0.8).add(snap(r, 0.004, 900, 9000), 0.7);
    t.add(plate(r, 0.9, r.range(500, 560), 0.55, 0.96), 0.6);
    return t.each((c) => drive(unit(c), 1.6)).reverb('crypt', 0.18);
  },
  'wright.deep': (r) => {
    // Iron on iron: higher than the first blow, short, and hardly any floor in it.
    const t = new Take(0.8);
    t.add(plate(r, 0.6, r.range(860, 930), 0.24, 0.98)).add(snap(r, 0.003, 1500, 11000), 0.6).add(thump(0.4, 190, 74, 0.02, 0.06, 2.2), 0.8);
    t.add(unit(debris(r, 0.6, { count: 26, spread: 0.08, f: [900, 5200], t: [0.0008, 0.006], tone: 0.3 })), 0.3, 0.02);
    return t.reverb('crypt', 0.16);
  },
  'wright.reel': (r) => {
    const t = new Take(1.12);
    const rise = (x: number): number => 0.25 + 0.75 * (x / 0.95) ** 1.4 * min(1, max(0, 1.04 - x) / 0.08);
    // The ratchet runs faster and faster, the cord climbs with it.
    for (let at = 0.02, gap = 0.125; at < 0.96; at += gap, gap *= 0.9) t.take(tooth(r), 0.35 + 0.6 * at, at);
    t.add(creak(r, 1.04, line([0, 24], [0.95, 120]), 1.25, rise), 0.8);
    const strain = shape(filt(filt(noise(r, 1.04), 'bp', (x) => 260 * 4.2 ** (x / 0.95), 11), 'bp', (x) => 260 * 4.2 ** (x / 0.95), 5), rise);
    return t.add(unit(strain), 0.55).reverb('crypt', 0.14);
  },
  'wright.pull': (r) => {
    const t = new Take(1.6);
    for (let k = 0; k < 5; k++) {
      const at = k * 0.011 + r.range(0, 0.004);
      t.add(snap(r, 0.0035, 1300, 12000), 0.6, at).add(string(r, 1.3, [73.4, 87.3, 110, 130.8, 146.8][k]! * r.range(0.99, 1.01), 0.8, 0.42), 0.5, at);
    }
    t.add(whoosh(r, { sec: 0.4, apex: 0.05, lo: 500, hi: 2600, body: 0.3, edge: 0.3 }), 0.5).add(thump(1, 130, 36, 0.045, 0.2, 2.8), 1.25);
    return t.each((c) => drive(unit(c), 1.8)).reverb('crypt', 0.2);
  },
  'wright.bound': (r, v) => {
    const t = new Take(2.1);
    t.add(snap(r, 0.004, 1100, 10000), 0.6).add(creak(r, 1.3, line([0, 110], [1.2, 22]), 0.9, pluck(0.03, 0.42)), 0.8);
    t.add(wheeze(r, 1.5, line([0, 236], [0.12, 262], [1.3, 148]), [[0, 'a'], [0.4, 'e'], [1.3, 'u']], (x) => min(1, x / 0.03) * exp(-x / 0.42)), 0.85, 0.05);
    return t.add(thump(1.2, 120, 34, 0.05, 0.24, 2.8), 1.1, 0.42).take(wood(r, 0.8, 0.8), 0.6, 0.42).take(stone(r, v), 0.45, 0.42).reverb('crypt', 0.2);
  },
  'wright.lid': (r) => {
    const t = new Take(2);
    t.add(thump(1.6, 118, 30, 0.05, 0.3, 3.2), 1).take(wood(r, 1.2, 0.8), 1.5).take(wood(r, 1.2, 1.3), 0.7, 0.012).add(snap(r, 0.007, 450, 6000), 0.9);
    // The hollow of the box.
    t.add(unit(modal(r, 1, [{ f: 84, t60: 0.75, g: 1 }, { f: 137, t60: 0.5, g: 0.8 }, { f: 221, t60: 0.36, g: 0.55 }, { f: 356, t60: 0.22, g: 0.35 }])), 0.7);
    t.add(unit(shape(filt(noise(r, 1.4, 'pink'), 'bp', drop(1500, 380, 0.18), 0.6), pluck(0.03, 0.24))), 0.6, 0.02);
    return t.each((c) => drive(unit(c), 1.9)).reverb('crypt', 0.26);
  },
  'wright.wax': (r) => {
    const t = new Take(1.7);
    t.add(unit(shape(filt(noise(r, 1.5), 'hp', drop(5200, 2600, 0.3)), (x) => min(1, x / 0.02) * (0.3 * exp(-x / 0.5) + 0.7 * exp(-x / 0.09)))), 0.7);
    t.add(fire(r, 1.6, (x) => min(1, x / 0.05) * exp(-x / 0.42), 1.2)).add(thump(0.6, 105, 48, 0.04, 0.12, 2.2), 0.8);
    for (let k = 0; k < 9; k++) t.add(unit(shape(filt(noise(r, 0.12, 'pink'), 'bp', r.range(500, 1100), 1.2), swell(0.025, 0.014, 0.03))), 0.4 * r.range(0.4, 1), r.next() ** 1.3 * 0.5);
    return t.reverb('crypt', 0.18);
  },
  'wright.run': (r) => {
    const t = new Take(1.15);
    t.add(plate(r, 0.35, r.range(1150, 1300), 0.12, 0.98), 0.35).add(creak(r, 0.25, line([0, 260], [0.22, 90]), 1.6, pluck(0.004, 0.09)), 0.45);
    for (let k = 0; k < 4; k++) t.take(wood(r, 0.5, 0.9), 0.7 + 0.1 * k, 0.04 + k * 0.2).add(thump(0.4, 118, 42, 0.035, 0.09, 2.6), 0.6, 0.04 + k * 0.2);
    t.add(whoosh(r, { sec: 0.95, apex: 0.5, lo: 170, hi: 760, body: 0.9, edge: 0.05 }), 0.7);
    return t.each((c) => drive(unit(c), 1.5)).reverb('crypt', 0.16);
  },

  // --- Loot -----------------------------------------------------------------------------------------------------------
  'loot.drop.common': (r) => {
    const t = new Take(0.4);
    t.add(thump(0.14, 185, 92, 0.014, 0.024), 0.9).add(modal(r, 0.2, [{ f: r.range(640, 760), t60: 0.07, g: 1 }, { f: 1630, t60: 0.05, g: 0.6 }]), 0.4);
    return t.add(unit(shape(filt(noise(r, 0.2, 'pink'), 'bp', 900, 0.8), pluck(0.003, 0.025))), 0.6).reverb('cell', 0.18);
  },
  'loot.drop.magic': (r, v) => chime(r, v, 1.3, [587.3, 880], 0.07, 0),
  'loot.drop.rare': (r, v) => chime(r, v, 1.9, [587.3, 698.5, 880, 1174.7], 0.075, 0.25),
  'loot.drop.legendary': (r) => {
    const t = new Take(3.6);
    t.add(thump(1.3, 110, 36, 0.05, 0.28, 2.4), 1).add(bell(r, 3.2, 293.7, { t60: 4.4, bright: 1 }), 0.8).add(bell(r, 3, 146.8, { t60: 5, bright: 0.7 }), 0.55);
    t.add(mono(holy(r, 3, [50, 57, 62, 66, 69], swell(0.55, 0.3, 0.95), 0.6)), 0.6, 0.05);
    // The beam: a held fifth with fine sparks above it.
    t.add(shape(modal(r, 3.2, [{ f: 587.3, t60: 7, g: 1 }, { f: 881, t60: 7, g: 0.7 }, { f: 1175.5, t60: 6, g: 0.35 }], 0.08), swell(0.4, 0.2, 1)), 0.16);
    t.add(unit(shards(r, 2.6, { count: 46, spread: 0.6, f: [2349, 7046], t60: [0.12, 0.5] })), 0.5, 0.1);
    return t.reverb('cathedral', 0.26);
  },
  'loot.drop.unique': (r) => {
    const t = new Take(4.6);
    t.add(reversed(bell(r, 0.7, 220, { t60: 1.6, bright: 0.9 })), 0.5);
    t.add(thump(1.8, 105, 30, 0.06, 0.4, 2.8), 1.1, 0.62).add(bell(r, 3.8, 110, { t60: 7, bright: 0.95 }), 0.8, 0.62).add(bell(r, 3.4, 233.1, { t60: 4, bright: 0.9 }), 0.5, 0.64);
    t.add(mono(holy(r, 3.6, [45, 52, 57, 58, 64, 69], swell(0.7, 0.35, 1.2), 0.7)), 0.7, 0.62);
    [880, 932.3, 1318.5, 1760].forEach((f, i) => t.add(modal(r, 2.4, [{ f, t60: 2.2, g: 1 }, { f: f * 2.004, t60: 1.2, g: 0.4 }], 0.004), 0.14, 0.95 + i * 0.16));
    t.add(unit(shards(r, 3, { count: 60, spread: 0.8, f: [1760, 7040], t60: [0.12, 0.6] })), 0.45, 0.7);
    return t.reverb('cathedral', 0.32);
  },
  'loot.pickup': (r) => {
    const t = new Take(0.45);
    t.add(unit(shape(filt(noise(r, 0.25, 'pink'), 'bp', drop(700, 1700, 0.06), 0.9), swell(0.06, 0.035, 0.06))), 0.8);
    t.add(modal(r, 0.3, [{ f: 1318, t60: 0.2, g: 1 }, { f: 2090, t60: 0.14, g: 0.6 }, { f: 3480, t60: 0.08, g: 0.4 }]), 0.3, 0.085);
    return t.add(thump(0.1, 170, 100, 0.02, 0.02), 0.6, 0.085).reverb('cell', 0.14);
  },
  'loot.gold.drop': (r) => new Take(0.7).add(coins(r, 0.65, 5, 0.12)).add(thump(0.1, 200, 110, 0.012, 0.016), 0.25).reverb('cell', 0.2),
  'loot.gold': (r) => new Take(0.42).add(coins(r, 0.4, 7, 0.09)).add(unit(shape(filt(noise(r, 0.12, 'pink'), 'bp', 1100, 0.9), pluck(0.004, 0.02))), 0.4).reverb('cell', 0.12),
  'loot.globe': (r) => {
    const t = new Take(0.95);
    t.add(bubbles(r, 0.3, 10, [280, 900], swell(0.08, 0.05, 0.08)), 0.5).add(thump(0.3, 88, 52, 0.03, 0.07, 1.4), 1, 0.05).add(thump(0.25, 76, 48, 0.03, 0.05, 1.4), 0.6, 0.24);
    return t.add(modal(r, 0.9, [{ f: 440, t60: 0.8, g: 1 }, { f: 659.3, t60: 0.7, g: 0.7 }, { f: 880, t60: 0.5, g: 0.5 }], 0.03), 0.3, 0.04).reverb('crypt', 0.16);
  },
  'loot.material': (r) => {
    const t = new Take(0.42);
    t.add(unit(debris(r, 0.35, { count: 40, spread: 0.06, f: [700, 4300], t: [0.0008, 0.005], tone: 0.4 })), 0.8);
    return t.add(unit(shape(filt(noise(r, 0.3, 'pink'), 'bp', 1500, 0.7), swell(0.07, 0.045, 0.07))), 0.5).reverb('cell', 0.12);
  },

  // --- World ----------------------------------------------------------------------------------------------------------
  'break.urn': (r) => {
    const t = new Take(0.95);
    t.add(thump(0.2, 180, 85, 0.015, 0.03), 0.7).add(snap(r, 0.003, 1200, 10000), 0.7);
    // Fired clay: inharmonic, short, mid-heavy.
    for (let k = 0; k < 14; k++) {
      const f = r.range(620, 2300);
      t.add(modal(r, 0.2, [{ f, t60: r.range(0.05, 0.13), g: 1 }, { f: f * 1.71, t60: 0.06, g: 0.7 }, { f: f * 2.93, t60: 0.04, g: 0.5 }]), 0.36 * r.range(0.3, 1), -Math.log(1 - r.next() * 0.99) * 0.075);
    }
    return t.add(unit(debris(r, 0.8, { count: 44, spread: 0.13, f: [1100, 6200], t: [0.0008, 0.006], tone: 0.5 })), 0.35).add(unit(shape(filt(noise(r, 0.7, 'pink'), 'bp', 1200, 0.5), swell(0.12, 0.08, 0.18))), 0.2).reverb('cell', 0.2);
  },
  'break.crate': (r) => wood(r, 0.95, 1),
  'break.barrel': (r) => wood(r, 1.1, 0.78).add(bell(r, 0.8, 392, { t60: 0.7, bright: 0.9, crack: 0.6 }), 0.28, 0.04).add(plate(r, 0.7, 520, 0.4), 0.22, 0.12),
  'gate.open': (r) => {
    const t = new Take(3.1);
    const teeth = [{ f: 128, t60: 0.2, g: 1 }, { f: 311, t60: 0.18, g: 0.9 }, { f: 742, t60: 0.12, g: 0.7 }, { f: 1660, t60: 0.08, g: 0.45 }];
    t.add(plate(r, 0.7, 180, 0.5), 0.6).add(thump(0.5, 100, 45, 0.03, 0.1, 2), 0.8);
    t.add(grind(r, 2.1, line([0, 11], [0.6, 24], [1.7, 27], [2.1, 14]), teeth, rate(2.1, 0.15, 0.1)), 0.7, 0.12).add(unit(chain(r, 2.1, 90, rate(2.1, 0.1, 0.1), 1.9)), 0.4, 0.12);
    return t.add(plate(r, 0.9, 146, 0.7), 0.8, 2.22).add(thump(0.8, 98, 36, 0.04, 0.17, 2.4), 1, 2.22).reverb('crypt', 0.24);
  },
  'gate.close': (r, v) => {
    const t = new Take(2.2);
    t.add(unit(chain(r, 0.5, 40, (x) => x / 0.4, 1.6)), 0.5).add(grind(r, 0.42, line([0, 40], [0.4, 95]), [{ f: 311, t60: 0.1, g: 1 }, { f: 760, t60: 0.08, g: 0.7 }, { f: 1710, t60: 0.06, g: 0.4 }], (x) => x / 0.4), 0.5);
    t.add(thump(1.4, 112, 31, 0.05, 0.3, 3), 1.2, 0.42).add(plate(r, 1.6, 132, 1.1), 0.9, 0.42).add(plate(r, 1.2, 287, 0.7), 0.5, 0.425).take(stone(r, v), 0.7, 0.42);
    return t.add(unit(chain(r, 0.8, 26, pluck(0.01, 0.2), 1.5)), 0.3, 0.45).each((c) => drive(unit(c), 1.7)).reverb('crypt', 0.25);
  },

  // --- Standing bells --------------------------------------------------------------------------------------------------
  // The whole weight of a bell in its frame: hum, strike note, and the timber that takes the swing.
  'bell.wake': (r) => {
    const t = new Take(2.6, 2);
    t.add(bell(r, 2.5, 146.8, { t60: 4.6, bright: 0.95 }), 1, 0, -0.1).add(bell(r, 2.5, 73.4, { t60: 5.5, bright: 0.6, soft: 0.003 }), 0.7, 0, 0.1);
    t.add(thump(0.7, 118, 44, 0.03, 0.12, 2.2), 0.75).add(creak(r, 0.9, line([0, 16], [0.9, 38]), 1.5, swell(0.35, 0.2, 0.3)), 0.16, 0.25, 0.3);
    return t.reverb('cathedral', 0.24);
  },
  // Two takes from two places of the same rim.
  'bell.toll': (r, v) => {
    const t = new Take(0.8);
    t.add(shape(bell(r, 0.75, 293.7, { t60: 1.5, bright: [1.1, 0.9][v % 2]! }), (x) => min(1, (0.75 - x) / 0.3))).add(thump(0.2, 210, 96, 0.012, 0.03), 0.5);
    return t.reverb('cell', 0.12);
  },
  'bell.last': (r) => {
    const t = new Take(0.3);
    return t.add(bell(r, 0.26, 392, { t60: 0.22, bright: 0.7 }), 0.9).add(thump(0.1, 240, 150, 0.01, 0.018), 0.5).add(unit(shape(filt(noise(r, 0.06, 'pink'), 'lp', 1400), pluck(0.001, 0.012))), 0.25);
  },
  // Still ringing, then a palm closes on the bronze: the tone chokes, the glove rubs once.
  'bell.end': (r) => {
    const t = new Take(1);
    t.add(shape(bell(r, 0.9, 220, { t60: 3, bright: 0.8, soft: 0.02 }), line([0, 0.35], [0.12, 1], [0.3, 0.9], [0.42, 0.12], [0.8, 0])), 1);
    t.add(thump(0.2, 150, 82, 0.015, 0.035), 0.7, 0.3).add(unit(shape(filt(noise(r, 0.3, 'pink'), 'bp', drop(1500, 500, 0.08), 0.9), swell(0.06, 0.03, 0.08))), 0.3, 0.29);
    return t.reverb('cell', 0.18);
  },

  // --- Interface: parchment, iron, wax ---------------------------------------------------------------------------------
  'ui.open': (r) => {
    const t = new Take(0.5);
    t.add(paper(r, 0.32, 0.09), 0.9).add(paper(r, 0.2, 0.04), 0.5, 0.16).add(thump(0.14, 150, 78, 0.02, 0.03), 0.7, 0.02);
    return t.add(modal(r, 0.3, [{ f: 587, t60: 0.22, g: 1 }, { f: 880, t60: 0.15, g: 0.5 }], 0.004), 0.12, 0.05).reverb('cell', 0.2);
  },
  'ui.close': (r) => new Take(0.4).add(paper(r, 0.22, 0.05), 0.7).add(thump(0.16, 132, 64, 0.02, 0.035), 0.95, 0.075).add(unit(shape(filt(noise(r, 0.1, 'pink'), 'lp', 900), pluck(0.002, 0.018))), 0.5, 0.075).reverb('cell', 0.18),
  'ui.click': (r) => new Take(0.14).add(modal(r, 0.12, [{ f: 1240 * r.range(0.96, 1.04), t60: 0.035, g: 1 }, { f: 2710, t60: 0.03, g: 1 }, { f: 4900, t60: 0.02, g: 0.8 }]), 0.8).add(snap(r, 0.0012, 1800, 9000), 0.5).add(thump(0.05, 260, 150, 0.008, 0.007), 0.25),
  'ui.hover': (r) => new Take(0.1).add(paper(r, 0.08, 0.02), 0.8).add(modal(r, 0.06, [{ f: 1900, t60: 0.02, g: 1 }]), 0.2),
  'ui.move': (r) => new Take(0.24).add(thump(0.1, 205, 115, 0.012, 0.018), 0.9).add(modal(r, 0.12, [{ f: r.range(560, 660), t60: 0.05, g: 1 }, { f: 1490, t60: 0.03, g: 0.5 }]), 0.5).add(paper(r, 0.12, 0.03), 0.35).reverb('cell', 0.12),
  'ui.equip': (r) => {
    const t = new Take(0.62);
    t.add(paper(r, 0.16, 0.05), 0.5).add(unit(chain(r, 0.2, 8, swell(0.06, 0.04, 0.06), 0.7)), 0.4);
    return t.add(plate(r, 0.4, r.range(520, 580), 0.2), 0.6, 0.13).add(snap(r, 0.002, 1500, 9000), 0.4, 0.13).add(thump(0.2, 155, 72, 0.02, 0.04), 0.9, 0.135).reverb('cell', 0.18);
  },
  'ui.unequip': (r) => new Take(0.45).add(snap(r, 0.002, 1500, 8000), 0.35).add(plate(r, 0.25, 690, 0.12), 0.4).add(paper(r, 0.26, 0.08), 0.7, 0.03).add(thump(0.12, 140, 85, 0.02, 0.025), 0.5, 0.05).reverb('cell', 0.15),
  'ui.error': (r) => new Take(0.55).add(bell(r, 0.5, 164.8, { t60: 0.42, bright: 0.5, soft: 0.002 }), 0.8).add(bell(r, 0.5, 174.6, { t60: 0.36, bright: 0.5, soft: 0.002 }), 0.6, 0.012).add(thump(0.2, 120, 70, 0.02, 0.04), 0.7).reverb('cell', 0.14),
  'ui.denied': (r) => new Take(0.26).add(thump(0.16, 128, 84, 0.02, 0.028), 1).add(modal(r, 0.14, [{ f: 318, t60: 0.07, g: 1 }, { f: 736, t60: 0.04, g: 0.4 }]), 0.5).reverb('cell', 0.1),
  'ui.ready': (r) => new Take(0.6).add(modal(r, 0.55, [{ f: 1174.7, t60: 0.5, g: 1 }, { f: 2362, t60: 0.28, g: 0.35 }, { f: 3560, t60: 0.14, g: 0.2 }], 0.003), 0.8).reverb('cell', 0.2),
  'ui.skill': (r) => new Take(1.3).add(thump(0.25, 135, 60, 0.02, 0.05), 0.9).add(unit(shape(filt(noise(r, 0.2, 'pink'), 'lp', 1300), swell(0.03, 0.02, 0.04))), 0.4).add(bell(r, 1.2, 440, { t60: 1.4, bright: 0.8 }), 0.6, 0.05).add(modal(r, 1, [{ f: 1318.5, t60: 0.8, g: 1 }], 0.01), 0.18, 0.12).reverb('crypt', 0.2),
  'ui.salvage': (r) => {
    const t = new Take(0.9);
    t.take(metal(r, 0), 0.8).add(thump(0.25, 140, 62, 0.02, 0.05), 0.7);
    return t.add(unit(debris(r, 0.7, { count: 50, spread: 0.13, f: [900, 5200], t: [0.0008, 0.005], tone: 0.35 })), 0.55, 0.04).add(fire(r, 0.7, swell(0.16, 0.07, 0.17), 1), 0.35).reverb('crypt', 0.12);
  },
  'ui.upgrade': (r) => {
    const t = new Take(1.95);
    [0, 0.26, 0.54].forEach((at, i) => t.add(plate(r, 1.2, 760 + i * 12, 0.35 + i * 0.4, 0.97), 0.45 + i * 0.12, at).add(snap(r, 0.002, 2200, 14000), 0.4, at).add(thump(0.2, 165, 78, 0.015, 0.035), 0.6, at));
    return t.add(bell(r, 1.3, 587.3, { t60: 1.6, bright: 0.95 }), 0.42, 0.56).add(unit(shards(r, 1.2, { count: 22, spread: 0.16, f: [2349, 7046], t60: [0.08, 0.35] })), 0.2, 0.56).reverb('crypt', 0.16);
  },
  'ui.reroll': (r) => {
    const t = new Take(1.25);
    for (let k = 0; k < 11; k++) t.add(modal(r, 0.08, [{ f: r.range(900, 1700), t60: 0.04, g: 1 }, { f: r.range(2400, 3900), t60: 0.025, g: 0.6 }]), r.range(0.3, 0.7), 0.55 * (k / 11) ** 0.8 + r.next() * 0.03);
    return t.add(unit(shards(r, 0.7, { count: 18, spread: 0.1, f: [1760, 5274], t60: [0.1, 0.4] })), 0.35, 0.52).add(thump(0.2, 120, 66, 0.02, 0.05), 0.5, 0.52).reverb('crypt', 0.18);
  },
  'ui.objective': (r) => {
    const t = new Take(2.8, 2);
    t.add(bell(r, 2.4, 293.7, { t60: 3, bright: 0.85 }), 0.7, 0, -0.15).add(bell(r, 2.2, 440, { t60: 2.6, bright: 0.85 }), 0.6, 0.24, 0.15).add(thump(0.6, 95, 46, 0.04, 0.13), 0.5);
    return t.take(holy(r, 2, [50, 57, 62], swell(0.45, 0.25, 0.6), 0.4), 0.35, 0.1).reverb('cathedral', 0.25);
  },
  'ui.zone': (r) => {
    const t = new Take(5, 2);
    t.take(choir(r, 4.2, [38, 45, 50, 53], [[0, 'u'], [1.6, 'o'], [4, 'u']], swell(1.4, 0.8, 1.2), { voices: 6 }), 0.9).add(thump(2, 62, 34, 0.1, 0.5, 1.6), 0.7, 0.35);
    return t.add(bell(r, 3.8, 146.8, { t60: 6, bright: 0.6, soft: 0.004 }), 0.6, 0.35, 0.25).reverb('cathedral', 0.45);
  },
  'ui.shrine': (r) => {
    const t = new Take(3.2, 2);
    t.add(reversed(unit(shards(r, 0.5, { count: 20, spread: 0.12, f: [1760, 5000], t60: [0.08, 0.3] }))), 0.25);
    t.take(holy(r, 2.6, [50, 57, 62, 66, 73], swell(0.55, 0.3, 0.85), 0.8), 0.85, 0.35);
    return t.add(bell(r, 2.4, 587.3, { t60: 2.6, bright: 0.8 }), 0.4, 0.42).add(thump(0.8, 90, 44, 0.05, 0.18), 0.6, 0.42).reverb('cathedral', 0.32);
  },

  // --- Places ---------------------------------------------------------------------------------------------------------
  'ambience.snow': (r) => {
    const sec = 28;
    const t = new Take(sec, 2, true);
    for (const side of [-1, 1]) {
      const g = wanderLoop(r, 3, sec);
      const h = wanderLoop(r, 5, sec);
      const slow = wanderLoop(r, 2, sec);
      const wind = (q: number, f: (t: number) => number, level: (t: number) => number, colour: Colour = 'pink'): Buf => seam(shape(filt(noise(r, sec + 1.5, colour), 'bp', f, q), level), sec);
      t.add(wind(0.8, (x) => 260 + 90 * g(x), (x) => 0.75 + 0.35 * slow(x)), 1, 0, side * 0.8);
      // Two whistles that come and go through the broken cloister.
      t.add(wind(9, (x) => 430 + 120 * g(x), (x) => max(0, 0.25 + 0.75 * h(x)) ** 1.5), 0.85, 0, side * 0.6);
      t.add(wind(14, (x) => 760 + 190 * h(x), (x) => max(0, 0.05 + 0.8 * g(x + 3)) ** 1.6), 0.6, 0, -side * 0.7);
      t.add(seam(shape(filt(noise(r, sec + 1.5), 'hp', 3800, 0.6), (x) => 0.55 + 0.4 * h(x)), sec), 0.045, 0, side * 0.9);
      t.add(seam(filt(noise(r, sec + 1.5, 'brown'), 'lp', 95), sec), 0.9, 0, side * 0.5);
    }
    return t;
  },
  'ambience.crypt': (r) => {
    const sec = 26;
    const t = new Take(sec, 2, true);
    for (const side of [-1, 1]) {
      const g = wanderLoop(r, 2, sec);
      const h = wanderLoop(r, 4, sec);
      t.add(seam(shape(filt(noise(r, sec + 1.5, 'brown'), 'bp', (x) => 88 + 18 * g(x), 1.4), (x) => 0.8 + 0.3 * h(x)), sec), 2, 0, side * 0.7);
      t.add(seam(shape(filt(noise(r, sec + 1.5, 'pink'), 'bp', (x) => 310 + 60 * h(x), 5), (x) => 0.5 + 0.4 * g(x)), sec), 0.45, 0, side * 0.6);
      t.add(seam(filt(filt(noise(r, sec + 1.5), 'bp', 1900, 0.5), 'lp', 5200), sec), 0.035, 0, side);
    }
    // Room resonances breathe on whole cycles so that they close at the seam.
    for (const [f, g, p] of [[55, 0.05, 0], [82.5, 0.03, -0.4], [110, 0.022, 0.4], [164.8, 0.011, 0.2]] as const) {
      const whole = Math.round(f * sec) / sec;
      const lfo = wanderLoop(r, 2, sec);
      t.add(shape(new Float32Array(len(sec)).map((_, i) => sin((TAU * whole * i) / SR)), (x) => 0.7 + 0.3 * lfo(x)), g * 2, 0, p);
    }
    const dry = new Take(sec, 1, true);
    for (let k = 0; k < 9; k++) dry.add(bubbles(r, 0.09, 1, [900, 2100], () => 1), r.range(0.02, 0.07), r.next() * sec);
    dry.add(shape(debris(r, 25, { count: 150, spread: 60, f: [1500, 5200], t: [0.0005, 0.002], tone: 0.1 }), () => 0.012));
    return t.stereo(convolve(dry.ch[0]!, room('cathedral')), 1.6);
  },
  'ambience.boss': (r) => {
    const sec = 27;
    const t = new Take(sec, 2, true);
    for (const side of [-1, 1]) {
      const g = wanderLoop(r, 4, sec);
      const h = wanderLoop(r, 7, sec);
      t.add(seam(filt(noise(r, sec + 1.5, 'brown'), 'lp', 74), sec), 1.7, 0, side * 0.5);
      // Water: slow laps with a wet upper band.
      t.add(seam(shape(filt(noise(r, sec + 1.5, 'pink'), 'bp', (x) => 420 + 170 * h(x), 1), (x) => 0.35 + 0.65 * max(0, h(x)) ** 1.4), sec), 0.6, 0, side * 0.9);
      t.add(seam(shape(filt(noise(r, sec + 1.5), 'bp', 2300, 0.7), (x) => max(0, h(x + 0.3)) ** 2.4), sec), 0.09, 0, side);
      t.add(seam(shape(filt(noise(r, sec + 1.5, 'pink'), 'bp', (x) => 175 + 25 * g(x), 8), (x) => 0.5 + 0.5 * g(x + 2)), sec), 0.7, 0, -side * 0.6);
    }
    const dry = new Take(sec, 1, true);
    for (let k = 0; k < 6; k++) dry.add(chain(r, 1.6, 14, swell(0.7, 0.4, 0.5), 2.6), 0.06, k * 4.5 + r.range(0, 2.5));
    for (let k = 0; k < 14; k++) dry.add(bubbles(r, 0.5, 6, [160, 620], swell(0.2, 0.12, 0.15)), 0.09, r.next() * sec);
    dry.add(bell(r, 8, TOLL, { t60: 14, bright: 0.25, soft: 0.6 }), 0.09, 6);
    return t.stereo(convolve(dry.ch[0]!, room('cathedral')), 1.4);
  },
  'ambience.bell': (r, v) => {
    const t = new Take(7);
    const b = filt(bell(r, 6, [196, 174.6][v % 2]!, { t60: 9, bright: 0.45, soft: 0.02 }), 'lp', 900);
    return t.add(b, 0.25).stereo(convolve(b, room('cathedral')), 0.9);
  },
  'ambience.gust': (r) => {
    const t = new Take(4.4);
    const env = swell(1.6, 0.75, 1.2);
    t.add(unit(shape(filt(noise(r, 4.4, 'pink'), 'bp', (x) => 240 + 420 * env(x), 2.2), env))).add(unit(shape(filt(noise(r, 4.4, 'pink'), 'bp', (x) => 520 + 520 * env(x), 9), (x) => env(x) ** 2)), 0.45);
    return t.add(unit(shape(filt(noise(r, 4.4), 'hp', 4200), (x) => env(x) ** 1.8)), 0.16);
  },
  'ambience.drip': (r) => {
    const f = r.range(900, 1700);
    const d = new Take(0.2).add(bubbles(r, 0.12, 1, [f, f * 1.02], () => 1), 1).add(snap(r, 0.001, 2500, 9000), 0.15);
    return new Take(2.6).take(d, 0.5).stereo(convolve(d.ch[0]!, room('cathedral')), 1.5);
  },
  'ambience.groan': (r) => {
    const src = grind(r, 2.6, line([0, 14], [1, 31], [2.6, 9]), [{ f: r.range(105, 130), t60: 0.5, g: 1 }, { f: r.range(240, 300), t60: 0.4, g: 0.7 }, { f: 610, t60: 0.2, g: 0.3 }], swell(1.1, 0.6, 0.7));
    return new Take(5.5).add(filt(src, 'lp', 700), 0.2).stereo(convolve(filt(src, 'lp', 900), room('cathedral')), 0.9);
  },
};

/** Loot notes: struck glass and small bell, one after another. */
function chime(r: Rng, v: number, sec: number, notes: readonly number[], gap: number, voices: number): Take {
  const t = new Take(sec);
  t.add(thump(0.2, 170, 84, 0.018, 0.034), 0.7).add(snap(r, 0.002, 1500, 8000), 0.2);
  const order = v % 2 ? [...notes].reverse() : notes;
  order.forEach((f, i) => {
    t.add(modal(r, sec - i * gap, [{ f, t60: sec * 0.85, g: 1 }, { f: f * 2.003, t60: sec * 0.5, g: 0.5 }, { f: f * 3.01, t60: sec * 0.28, g: 0.28 }, { f: f * 5.4, t60: 0.12, g: 0.2 }], 0.002), 0.34, 0.03 + i * gap);
    t.add(bell(r, sec - i * gap, f, { t60: sec * 0.8, bright: 0.8 }), 0.18, 0.03 + i * gap);
  });
  if (voices) t.add(mono(holy(r, sec, [62, 65, 69], swell(0.35, 0.2, 0.45))), voices);
  return t.reverb('crypt', 0.2);
}
/** Planks: low modes, splinters, no ring. */
function wood(r: Rng, sec: number, size: number): Take {
  const t = new Take(sec);
  t.add(thump(0.25, 165 * size, 72 * size, 0.018, 0.045, 2), 1).add(snap(r, 0.004, 700, 7000), 0.7);
  for (let k = 0; k < 9; k++) {
    const f = r.range(210, 620) * size;
    t.add(modal(r, 0.2, [{ f, t60: 0.09, g: 1 }, { f: f * 2.57, t60: 0.06, g: 0.7 }, { f: f * 4.9, t60: 0.035, g: 0.5 }]), 0.45 * r.range(0.4, 1), -Math.log(1 - r.next() * 0.98) * 0.09);
  }
  return t.add(unit(debris(r, sec, { count: 60, spread: 0.12, f: [650, 4200], t: [0.001, 0.007], tone: 0.4 })), 0.5).reverb('cell', 0.18);
}
/** Parchment: crackling friction. */
function paper(r: Rng, sec: number, apex: number): Buf {
  const env = swell(apex, apex * 0.6, (sec - apex) * 0.45);
  const x = shape(filt(noise(r, sec, 'pink'), 'bp', (t) => 1500 + 1700 * env(t), 0.8), env);
  const y = shape(debris(r, sec, { count: floor(300 * sec), spread: sec, f: [1200, 6000], t: [0.0004, 0.0018], tone: 0.1 }), env);
  for (let i = 0; i < x.length; i++) x[i]! += y[i]! * 0.25;
  return unit(x);
}

// ---------------------------------------------------------------------------------------------------------------------
// Score: D Phrygian over a D pedal, 80 bpm, eight bars. Every stem fits on every other.
// ---------------------------------------------------------------------------------------------------------------------

const SONG = BAR * MUSIC_BARS;
const BEAT = BAR / 4;
const S16 = BAR / 16;
/** Bars 1-8: Dm Dm Bb Bb Gm Eb Dm A. */
const CHORDS = [[50, 57, 62, 65], [50, 57, 62, 65], [50, 58, 62, 65], [50, 58, 62, 65], [50, 58, 62, 67], [51, 58, 63, 67], [50, 57, 62, 65], [49, 57, 61, 64]] as const;
const ROOTS = [38, 38, 34, 34, 31, 39, 38, 33] as const;
/** Slow chord blocks of two bars, legato. */
const pad = (up: number, down: number, hold: number) => (t: number): number => min(1, t / up) * min(1, max(0, hold + down - t) / down);

function choirBlocks(r: Rng, t: Take, vowel: readonly [Vowel, Vowel], gain: number, bright: number, shift = 0, voices = 4): void {
  for (let b = 0; b < 8; b += 2) {
    const a = CHORDS[b]!;
    const c = CHORDS[b + 1]!;
    if (a === c || a.every((n, i) => n === c[i])) t.take(choir(r, 7.4, a.map((n) => n + shift), [[0, vowel[0]], [3, vowel[1]], [7, vowel[0]]], pad(1.3, 1.5, 5.8), { voices, bright }), gain, b * BAR);
    else [a, c].forEach((n, k) => t.take(choir(r, 4.4, n.map((x) => x + shift), [[0, vowel[0]], [1.6, vowel[1]], [4, vowel[0]]], pad(0.8, 1.3, 3), { voices, bright }), gain, (b + k) * BAR));
  }
}
function drones(r: Rng, t: Take, notes: readonly number[], gain: number, cutoff: number): void {
  for (const n of notes) for (const at of [0, SONG / 2]) t.stereo(strings(r, SONG / 2 + 3, n, pad(3, 3, SONG / 2), (x) => cutoff * (1 + 0.35 * sin((TAU * x) / 7.5)), 4), gain, at);
}
const taiko = (r: Rng, t: Take, at: number, hit: number, f = 58, pan = 0): void => void t.add(drum(r, f * r.range(0.985, 1.015), 0.95, hit), hit, at + r.range(0, 0.006), pan);
const anvil = (r: Rng, t: Take, at: number, g: number): void => void t.add(plate(r, 0.7, 610, 0.4, 0.98), g, at, 0.45);
/** Short bows on sixteenths. */
function ostinato(r: Rng, t: Take, gain: number, figure: readonly number[], octave: number, accents: readonly number[]): void {
  for (let b = 0; b < 8; b++) {
    for (let s = 0; s < 16; s++) {
      const n = ROOTS[b]! + octave + figure[s % figure.length]!;
      const acc = accents.includes(s) ? 1 : 0.5;
      t.stereo(strings(r, 0.24, n, pluck(0.012, 0.07), (x) => 500 + 2600 * acc * exp(-x / 0.05), 3), gain * acc * r.range(0.88, 1.05), b * BAR + s * S16 + r.range(0, 0.008));
    }
  }
}
function pedal(r: Rng, t: Take, gain: number, ranks: readonly (readonly [number, number])[], chords: boolean): void {
  for (let b = 0; b < 8; b++) {
    const notes = chords ? [ROOTS[b]!, ...CHORDS[b]!] : [ROOTS[b]!, ROOTS[b]! + 12];
    notes.forEach((n, i) => t.add(organ(r, BAR + 0.5, n, pad(0.06, 0.45, BAR), ranks), (gain * (i === 0 ? 1.3 : 0.62)) / 2, b * BAR, i === 0 ? 0 : (i - 2.5) * 0.3));
  }
}

Object.assign(RECIPES, {
  'music.snow': (r: Rng) => {
    const t = new Take(SONG, 2, true);
    drones(r, t, [38, 45], 0.5, 240);
    // Cold harmonics high above.
    [[74, 0], [81, 6], [77, 12], [82, 15.5], [79, 18.5]].forEach(([n, at], i) => t.add(shape(modal(r, 6, [{ f: hz(n!), t60: 40, g: 1 }, { f: hz(n!) * 2.001, t60: 30, g: 0.3 }], 1.2), pad(1.8, 2.6, 3.2)), 0.05, at, i % 2 ? 0.6 : -0.6));
    choirBlocks(r, t, ['u', 'o'], 0.2, 0.8);
    for (const [n, at] of [[62, 1.5], [65, 4.5], [63, 7.5], [57, 10.5], [62, 13.5], [58, 16.5], [57, 19.5]] as const) t.add(string(r, 3.4, hz(n), 0.35, 1.7), 0.2, at, r.range(-0.5, 0.5));
    return t.reverb('cathedral', 0.5);
  },
  'music.crypt': (r: Rng) => {
    const t = new Take(SONG, 2, true);
    drones(r, t, [26, 38], 0.6, 190);
    choirBlocks(r, t, ['o', 'u'], 0.45, 0.7, -12, 4);
    // Two quiet hymn lines on a small organ with a worn bellows.
    for (const [n, at, d] of [[62, 3, 2.2], [63, 5.25, 0.8], [62, 6, 2.6], [58, 9, 2.6], [57, 15, 1.4], [58, 16.5, 1.4], [57, 18, 2.8]] as const) t.add(organ(r, d + 0.6, n, pad(0.15, 0.5, d), PRINCIPAL), 0.07, at, 0.35);
    t.add(bell(r, 9, 146.8, { t60: 11, bright: 0.45, soft: 0.01 }), 0.3, 0, -0.3).add(bell(r, 7, 116.5, { t60: 9, bright: 0.4, soft: 0.01 }), 0.2, 12, 0.3);
    return t.reverb('cathedral', 0.55);
  },
  'music.sanctum': (r: Rng) => {
    const t = new Take(SONG, 2, true);
    drones(r, t, [26, 33, 38], 0.5, 170);
    pedal(r, t, 0.3, [[1, 1], [2, 0.35], [3, 0.12]], false);
    choirBlocks(r, t, ['u', 'u'], 0.35, 0.6, -12, 6);
    t.add(bell(r, 10, TOLL, { t60: 14, bright: 0.5, crack: 0.4, soft: 0.02 }), 0.6, 0).add(bell(r, 8, TOLL * 1.06, { t60: 12, bright: 0.4, crack: 0.4, soft: 0.02 }), 0.35, 15);
    return t.reverb('cathedral', 0.55);
  },
  'music.combat.low': (r: Rng) => {
    const t = new Take(SONG, 2, true);
    const a = [[0, 1], [3, 0.5], [6, 0.72], [10, 0.6], [12, 0.8], [14, 0.4]] as const;
    const b = [[0, 0.95], [3, 0.5], [6, 0.7], [8, 0.5], [10, 0.65], [11, 0.4], [12, 0.85], [14, 0.6], [15, 0.55]] as const;
    for (let bar = 0; bar < 8; bar++) {
      for (const [s, h] of bar % 2 ? b : a) taiko(r, t, bar * BAR + s * S16, h, 56, r.range(-0.2, 0.2));
      for (let s = 0; s < 16; s++) t.add(drum(r, 132, 0.3, 0.4), (s % 4 === 2 ? 0.34 : 0.14) * r.range(0.8, 1.1), bar * BAR + s * S16 + r.range(0, 0.007), 0.5);
      for (const s of [4, 12]) t.add(unit(chain(r, 0.35, 26, pluck(0.006, 0.07), 1.2)), 0.2, bar * BAR + s * S16, -0.55);
      if (bar % 4 === 0) t.add(thump(2.6, 62, 32, 0.12, 0.7, 1.8), 0.8, bar * BAR);
    }
    return t.reverb('crypt', 0.16);
  },
  'music.combat.high': (r: Rng) => {
    const t = new Take(SONG, 2, true);
    ostinato(r, t, 0.62, [0, 0, 12, 0, 0, 13, 12, 0, 0, 0, 15, 0, 13, 12, 8, 7], 0, [0, 3, 6, 10, 12, 14]);
    ostinato(r, t, 0.3, [12, 12, 12, 13, 12, 12, 15, 12, 12, 13, 12, 12, 8, 8, 7, 7], 12, [0, 3, 6, 10, 12, 14]);
    for (let bar = 0; bar < 8; bar++) {
      for (const s of [4, 12]) anvil(r, t, bar * BAR + s * S16, 0.16);
      const stab = CHORDS[bar]!;
      t.take(choir(r, 1.5, stab, [[0, 'o'], [0.15, 'a'], [1.2, 'o']], pluck(0.05, 0.42), { voices: 4, bright: 1.5 }), 0.32, bar * BAR);
      if (bar % 2) t.take(choir(r, 0.8, stab, [[0, 'a'], [0.6, 'o']], pluck(0.04, 0.2), { voices: 4, bright: 1.6 }), 0.24, bar * BAR + 10 * S16);
    }
    for (let k = 0; k < 8; k++) taiko(r, t, 7 * BAR + (8 + k) * S16, 0.14 + k * 0.035, 104 - k * 3, 0.4 - k * 0.1);
    return t.reverb('crypt', 0.24);
  },
  'music.boss.1': (r: Rng) => {
    const t = new Take(SONG, 2, true);
    pedal(r, t, 0.42, PRINCIPAL, true);
    choirBlocks(r, t, ['o', 'a'], 0.32, 1, -12, 4);
    for (let bar = 0; bar < 8; bar++) {
      for (const [s, h] of [[0, 1], [6, 0.55], [8, 0.85], [14, 0.6]] as const) taiko(r, t, bar * BAR + s * S16, h, 50, 0);
      for (let e = 0; e < 8; e++) t.stereo(strings(r, 0.42, ROOTS[bar]!, pluck(0.015, 0.13), (x) => 320 + 1300 * exp(-x / 0.08), 4), e % 4 === 0 ? 0.55 : 0.36, bar * BAR + (e * BEAT) / 2);
      if (bar % 4 === 3) for (let k = 0; k < 6; k++) taiko(r, t, bar * BAR + (10 + k) * S16, 0.4 + k * 0.08, 66, -0.3 + k * 0.12);
    }
    t.add(bell(r, 9, TOLL * 2, { t60: 9, bright: 0.8, crack: 0.5 }), 0.42, 0).add(bell(r, 7, TOLL * 2, { t60: 8, bright: 0.7, crack: 0.5 }), 0.3, 12);
    return t.reverb('cathedral', 0.24);
  },
  'music.boss.2': (r: Rng) => {
    const t = new Take(SONG, 2, true);
    ostinato(r, t, 0.6, [0, 12, 0, 13, 12, 0, 15, 12, 0, 12, 0, 13, 12, 8, 7, 1], 0, [0, 3, 6, 8, 11, 14]);
    ostinato(r, t, 0.34, [12, 13, 12, 15, 13, 12, 8, 12], 12, [0, 3, 6, 8, 11, 14]);
    pedal(r, t, 0.26, PRINCIPAL, false);
    for (let bar = 0; bar < 8; bar++) {
      for (const [s, h] of [[0, 1], [3, 0.7], [6, 0.8], [8, 0.95], [11, 0.7], [14, 0.8]] as const) taiko(r, t, bar * BAR + s * S16, h, 54, 0);
      for (let s = 0; s < 16; s++) t.add(drum(r, 118, 0.26, 0.55), (s % 4 === 0 ? 0.12 : 0.24) * r.range(0.8, 1.1), bar * BAR + s * S16, s % 2 ? 0.55 : -0.55);
      for (const s of [4, 12]) anvil(r, t, bar * BAR + s * S16, 0.24);
      const c = CHORDS[bar]!;
      for (const [s, g] of [[0, 0.42], [6, 0.3], [11, 0.3]] as const) t.take(choir(r, 0.95, [...c, c[2]! + 12], [[0, 'a'], [0.8, 'o']], pluck(0.035, 0.24), { voices: 4, bright: 1.8 }), g, bar * BAR + s * S16);
      if (bar % 2 === 0) t.add(bell(r, 4, TOLL * 2.12, { t60: 4, bright: 1, crack: 1.4 }), 0.24, bar * BAR + 8 * S16, 0.3);
    }
    return t.reverb('cathedral', 0.17);
  },
  'music.boss.3': (r: Rng) => {
    const t = new Take(SONG, 2, true);
    pedal(r, t, 0.46, FULL, true);
    choirBlocks(r, t, ['a', 'a'], 0.42, 1.9, 0, 6);
    ostinato(r, t, 0.5, [0, 12, 13, 12, 0, 12, 15, 13], 0, [0, 3, 6, 8, 11, 14]);
    for (let bar = 0; bar < 8; bar++) {
      for (const [s, h] of [[0, 1], [3, 0.85], [6, 0.85], [8, 1], [10, 0.6], [12, 0.9], [14, 0.8]] as const) taiko(r, t, bar * BAR + s * S16, h, 48, 0);
      for (const s of [4, 12]) anvil(r, t, bar * BAR + s * S16, 0.3);
      // Tremolo: the held top note shakes in sixteenths.
      const top = CHORDS[bar]![3]! + 12;
      t.stereo(strings(r, BAR + 0.4, top, (x) => pad(0.1, 0.4, BAR)(x) * (0.55 + 0.45 * sin(TAU * (x / (S16 / 2))) ** 2), 2600, 4), 0.17, bar * BAR);
      if (bar % 4 === 0) t.add(thump(2.6, 66, 29, 0.12, 0.7, 2), 0.9, bar * BAR).add(bell(r, 6, TOLL * 2, { t60: 7, bright: 1, crack: 1 }), 0.4, bar * BAR);
    }
    for (let k = 0; k < 16; k++) taiko(r, t, 7 * BAR + k * S16, 0.35 + k * 0.035, 74, sin(k) * 0.4);
    return t.reverb('cathedral', 0.17);
  },
  'music.victory': (r: Rng) => {
    const t = new Take(9, 2);
    t.add(bell(r, 7, 146.8, { t60: 9, bright: 0.9 }), 0.9).add(thump(2, 72, 34, 0.1, 0.5, 1.8), 0.8);
    t.take(choir(r, 7, [38, 50, 57, 62, 66], [[0, 'o'], [1.4, 'a'], [6, 'o']], swell(1.8, 1, 2.2), { voices: 6, bright: 1.3 }), 0.8, 0.2);
    [[62, 1.5], [66, 2.25], [69, 3], [74, 3.75]].forEach(([n, at]) => t.add(bell(r, 4, hz(n!), { t60: 4, bright: 0.8 }), 0.26, at, 0.2));
    return t.reverb('cathedral', 0.4);
  },
  'music.defeat': (r: Rng) => {
    const t = new Take(7.5, 2);
    t.take(choir(r, 6, [38, 45, 50, 53], [[0, 'o'], [2, 'u'], [5.5, 'u']], swell(1, 0.6, 2), { voices: 6, bright: 0.8 }), 0.9);
    t.add(bell(r, 6, 110, { t60: 9, bright: 0.6 }), 0.7).add(bell(r, 5, 116.5, { t60: 7, bright: 0.5 }), 0.3, 1.5);
    return t.reverb('cathedral', 0.45);
  },
} satisfies Record<string, Recipe>);

const SPEAKERS = {
  cantor: { f0: 58, tract: 0.72, syllable: 0.19, breath: 0.6, melody: [0, 0, 1, 0, 3, 1, 0, -2] },
  smith: { f0: 92, tract: 0.88, syllable: 0.17, breath: 0.3, melody: [0, 2, 0, -2, 1, -3] },
  keeper: { f0: 118, tract: 0.95, syllable: 0.19, breath: 0.5, melody: [0, 1, 3, 0, -2, -1] },
  pilgrim: { f0: 128, tract: 1, syllable: 0.18, breath: 0.95, melody: [0, 0, 1, 0, -1, -3] },
} as const;
for (const [id, l] of Object.entries(VOICE_LINES)) {
  RECIPES[id] = (r) => {
    const x = murmur(r, l.text, SPEAKERS[l.voice]);
    const big = l.voice === 'cantor';
    const t = new Take(x.length / SR + (big ? 2.4 : 0.6)).add(x, 0.9);
    if (big) t.add(bell(r, x.length / SR, TOLL, { t60: 6, bright: 0.4, soft: 0.05 }), 0.2).add(bubbles(r, x.length / SR, 60, [150, 600], () => 1), 0.08);
    return t.reverb(big ? 'cathedral' : 'cell', big ? 0.4 : 0.15);
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Mastering
// ---------------------------------------------------------------------------------------------------------------------

/** Bass kept for the big moments: the reference falls about 2 dB per octave, and forty small hits add up. */
const LOWS: Readonly<Record<AudioCue['category'], number>> = { hero: -8, impact: -9, enemy: -7, boss: -4, loot: -8, ui: -8, voice: -3, ambience: -11, music: -6 };
/** Lift above 700 Hz for the beds: drones and choirs come out of the synthesis darker than a recorded hall, and small speakers play nothing else. */
const AIR = 6;
/** Loudest 100 ms of a one-shot, gated programme loudness of a loop (ITU-R BS.1770 weighting). cues.ts mixes from here. */
const TARGET = { oneShot: -14, loop: -20 } as const;
const CEILING = gainOf(-1.5);

/** K-weighted power per block of `win` samples, channels summed. */
function blocks(ch: readonly Buf[], win: number): Float64Array {
  const out = new Float64Array(floor(max(1, ch[0]!.length / win)));
  for (const x of ch) {
    let a1 = 0, a2 = 0, b1 = 0, b2 = 0, c1 = 0, c2 = 0, d1 = 0, d2 = 0;
    for (let i = 0; i < x.length; i++) {
      const v = x[i]!;
      const s = 1.53512485958697 * v - 2.69169618940638 * a1 + 1.19839281085285 * a2 + 1.69065929318241 * b1 - 0.73248077421585 * b2;
      a2 = a1; a1 = v; b2 = b1; b1 = s;
      const h = s - 2 * c1 + c2 + 1.99004745483398 * d1 - 0.99007225036621 * d2;
      c2 = c1; c1 = s; d2 = d1; d1 = h;
      const k = floor(i / win);
      if (k < out.length) out[k]! += (h * h) / win;
    }
  }
  return out;
}
const lufs = (power: number): number => -0.691 + 10 * Math.log10(power + 1e-12);
export function loudness(ch: readonly Buf[], loop: boolean): number {
  const p = blocks(ch, len(loop ? 0.4 : 0.02));
  if (!loop) {
    let best = 0;
    for (let i = 0; i < p.length; i++) {
      let s = 0;
      for (let k = 0; k < 5; k++) s += p[i + k] ?? 0;
      best = max(best, s / 5);
    }
    return lufs(best);
  }
  const loud = [...p].filter((v) => lufs(v) > -70);
  const gate = lufs(loud.reduce((a, b) => a + b, 0) / max(1, loud.length)) - 10;
  const kept = loud.filter((v) => lufs(v) > gate);
  return lufs(kept.reduce((a, b) => a + b, 0) / max(1, kept.length));
}

/** Low shelf (RBJ), dB below 150 Hz. */
function lowShelf(x: Buf, gain: number): Buf {
  const a = 10 ** (gain / 40);
  const w = (TAU * 150) / SR;
  const c = cos(w);
  const s = 2 * sqrt(a) * (sin(w) / Math.SQRT2);
  const n = a + 1 + (a - 1) * c + s;
  const b0 = (a * (a + 1 - (a - 1) * c + s)) / n;
  const b1 = (2 * a * (a - 1 - (a + 1) * c)) / n;
  const b2 = (a * (a + 1 - (a - 1) * c - s)) / n;
  const a1 = (-2 * (a - 1 + (a + 1) * c)) / n;
  const a2 = (a + 1 + (a - 1) * c - s) / n;
  const out = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i]!;
    const y = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = v; y2 = y1; y1 = y;
    out[i] = y;
  }
  return out;
}

/** Look-ahead peak limiter, channels linked. */
function limit(ch: readonly Buf[], ceiling: number): void {
  const n = ch[0]!.length;
  const need = new Float32Array(n).fill(1);
  for (const x of ch) for (let i = 0; i < n; i++) {
    const a = abs(x[i]!);
    if (a > ceiling) need[i] = min(need[i]!, ceiling / a);
  }
  const look = 96;
  const hold = new Float32Array(n);
  // Running minimum over the look-ahead window, then a linear smoother of the same length: never overshoots.
  const q = new Int32Array(n + 1);
  let head = 0;
  let tail = 0;
  for (let i = 0; i < n + look; i++) {
    if (i < n) {
      while (tail > head && need[q[tail - 1]!]! >= need[i]!) tail--;
      q[tail++] = i;
    }
    const o = i - look;
    if (o >= 0) {
      while (q[head]! < o) head++;
      hold[o] = need[q[head]!]!;
    }
  }
  const release = exp(-1 / (0.05 * SR));
  let env = 1;
  let sum = look;
  const recent = new Float32Array(look).fill(1);
  for (let i = 0; i < n; i++) {
    env = hold[i]! < env ? hold[i]! : hold[i]! + (env - hold[i]!) * release;
    sum += env - recent[i % look]!;
    recent[i % look] = env;
    const g = sum / look;
    for (const x of ch) x[i] = max(-ceiling, min(ceiling, x[i]! * g));
  }
}

/** Level, limit and trim. `lows` and `air` shape the ends of the spectrum in dB. Loops come back with LOOP_GUARD of their own period on both ends. */
export function master(ch: readonly Buf[], loop: boolean, lows = 0, air = 0): Buf[] {
  const n = ch[0]!.length;
  const pre = loop ? SR : 0;
  const equalise = (x: Buf): Buf => {
    const y = lowShelf(filt(x, 'hp', 24), lows);
    if (air) {
      const high = filt(y, 'hp', 700, 0.6);
      for (let i = 0; i < y.length; i++) y[i]! += high[i]! * (gainOf(air) - 1);
    }
    return y;
  };
  // Filters need a second of run-up on a loop, or its start would differ from its end.
  let out = ch.map((x) => equalise(loop ? Float32Array.from({ length: n + 2 * SR }, (_, i) => x[(((i - pre) % n) + n) % n]!) : x));
  const g = gainOf((loop ? TARGET.loop : TARGET.oneShot) - loudness(loop ? out.map((x) => x.subarray(pre, pre + n)) : out, loop));
  out.forEach((x) => scale(x, g));
  limit(out, CEILING);
  if (loop) return out.map((x) => x.slice(pre - len(LOOP_GUARD), pre + n + len(LOOP_GUARD)));
  const floorLevel = max(...out.map(peakOf)) * 0.0012;
  let end = n;
  while (end > 480 && out.every((x) => abs(x[end - 1]!) < floorLevel)) end--;
  end = min(n, end + 240);
  out = out.map((x) => x.slice(0, end));
  const fade = max(min(end, len(0.014)), floor(end * 0.14));
  for (const x of out) for (let i = 0; i < fade; i++) x[end - 1 - i]! *= sin(((PI / 2) * i) / fade) ** 2;
  return out;
}

export function wav(ch: readonly Buf[]): Buffer {
  const n = ch[0]!.length;
  const size = n * ch.length * 4;
  const b = Buffer.alloc(44 + size);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + size, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(3, 20);
  b.writeUInt16LE(ch.length, 22);
  b.writeUInt32LE(SR, 24);
  b.writeUInt32LE(SR * ch.length * 4, 28);
  b.writeUInt16LE(ch.length * 4, 32);
  b.writeUInt16LE(32, 34);
  b.write('data', 36);
  b.writeUInt32LE(size, 40);
  for (let i = 0, o = 44; i < n; i++) for (const x of ch) o = b.writeFloatLE(x[i]!, o);
  return b;
}
function ffmpeg(args: string[], input?: Buffer): Buffer {
  const p = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...args], { input, maxBuffer: 1 << 28 });
  if (p.error) throw new Error(`ffmpeg is needed on the PATH: ${p.error.message}`);
  if (p.status !== 0) throw new Error(`ffmpeg failed: ${p.stderr.toString().trim()}`);
  return p.stdout;
}
/** Opus at 48 kHz; mono effects stay transparent at 56 kbit/s, beds have no highs to protect. */
export function encode(ch: readonly Buf[], def: CueDef, file: string): void {
  // Wax has no highs to lose either.
  const rate = def.loop ? (def.category === 'music' ? 64 : 48) : def.channels === 2 ? 80 : def.category === 'voice' || def.group === 'wax' ? 40 : 56;
  ffmpeg(['-f', 'wav', '-i', 'pipe:0', '-c:a', 'libopus', '-b:a', `${rate}k`, '-vbr', 'on', '-compression_level', '10', '-map_metadata', '-1', '-fflags', '+bitexact', '-flags:a', '+bitexact', file], wav(ch));
}
/** Any audio file to 48 kHz channels. */
export function decode(file: string, channels: 1 | 2): Buf[] {
  const raw = ffmpeg(['-i', file, '-ac', String(channels), '-ar', String(SR), '-f', 'f32le', 'pipe:1']);
  const all = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length - (raw.length % 4)));
  return Array.from({ length: channels }, (_, k) => Float32Array.from({ length: floor(all.length / channels) }, (_v, i) => all[i * channels + k]!));
}

// ---------------------------------------------------------------------------------------------------------------------
// Manifest and jobs
// ---------------------------------------------------------------------------------------------------------------------

export const fileName = (id: string, variation: number): string => `${id}_${variation + 1}.ogg`;

export function readManifest(): AudioManifest {
  if (!existsSync(MANIFEST)) return { version: 1, cues: [] };
  return JSON.parse(readFileSync(MANIFEST, 'utf8')) as AudioManifest;
}
export interface Baked {
  files: string[];
  durationSec: number;
  source: AudioCue['source'];
}
/** Mix data always comes from cues.ts; files, length and source from `baked`, or from the manifest on disk. */
export function writeManifest(baked: ReadonlyMap<string, Baked>): AudioManifest {
  const old = new Map(readManifest().cues.map((c) => [c.id, c]));
  const cues = CUES.map((d): AudioCue => {
    const b = baked.get(d.id) ?? old.get(d.id);
    const line = VOICE_LINES[d.id];
    return {
      id: d.id, files: b?.files ?? [], category: d.category, cooldownMs: d.cooldownMs, maxConcurrent: d.maxConcurrent, pitchJitter: d.pitchJitter, volumeDb: d.volumeDb, spatial: d.spatial,
      ...(d.loop ? { loop: true } : {}),
      ...(SFX_PROMPTS[d.id] ? { prompt: SFX_PROMPTS[d.id]!.text } : {}),
      ...(line ? { text: line.text, voice: line.voice } : {}),
      durationSec: d.loop ? d.durationSec! : (b?.durationSec ?? 0),
      source: b?.source ?? 'procedural',
    };
  });
  const manifest: AudioManifest = { version: 1, cues };
  const problems = validateAudioManifest(manifest);
  if (problems.length) throw new Error(problems.join('\n'));
  writeFileSync(MANIFEST, `{"version":1,"cues":[\n${cues.map((c) => JSON.stringify(c)).join(',\n')}\n]}\n`);
  return manifest;
}

interface Job {
  cue: number;
  variation: number;
  wavDir?: string;
}
interface JobStats {
  id: string;
  file: string;
  sec: number;
  peakDb: number;
  loudness: number;
  bytes: number;
  ms: number;
}
function seedOf(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}
function bake(job: Job): JobStats {
  const t0 = performance.now();
  const def = CUES[job.cue]!;
  const take = RECIPES[def.id]!(new Rng(seedOf(`${def.id}#${job.variation}`)), job.variation);
  if (take.ch.length !== def.channels) throw new Error(`${def.id}: recipe has ${take.ch.length} channels, cues.ts says ${def.channels}`);
  if (def.loop && take.sec !== def.durationSec) throw new Error(`${def.id}: loop of ${take.sec} s, cues.ts says ${def.durationSec}`);
  const out = master(take.ch, !!def.loop, LOWS[def.category], def.loop ? AIR : 0);
  const peak = max(...out.map(peakOf));
  if (!(peak > 0.05 && peak <= 1)) throw new Error(`${def.id}: peak ${peak}`);
  const file = fileName(def.id, job.variation);
  encode(out, def, join(OUT_DIR, file));
  if (job.wavDir) writeFileSync(join(job.wavDir, file.replace('.ogg', '.wav')), wav(out));
  return {
    id: def.id, file, sec: out[0]!.length / SR, peakDb: 20 * Math.log10(peak), loudness: loudness(out, !!def.loop), bytes: statSync(join(OUT_DIR, file)).size, ms: performance.now() - t0,
  };
}

async function runJobs(jobs: Job[], workers: number): Promise<JobStats[]> {
  const done: JobStats[] = [];
  const queue = [...jobs];
  await Promise.all(Array.from({ length: min(workers, jobs.length) }, () => new Promise<void>((resolve, reject) => {
    const child: ChildProcess = fork(fileURLToPath(import.meta.url), ['--worker'], { execArgv: process.execArgv });
    const next = (): void => {
      const job = queue.shift();
      if (job) child.send(job);
      else {
        child.disconnect();
        resolve();
      }
    };
    child.on('message', (m: JobStats | { error: string }) => {
      if ('error' in m) {
        child.kill();
        reject(new Error(m.error));
        return;
      }
      done.push(m);
      next();
    });
    child.on('error', reject);
    child.on('exit', (code) => (code ? reject(new Error(`bake worker exited with ${code}`)) : undefined));
    next();
  })));
  return done;
}

/** Bakes the given cues and updates the manifest. Used by gen-elevenlabs.ts as the way out without a key. */
export async function bakeCues(ids: ReadonlySet<string>, opts: { wavDir?: string; workers?: number } = {}): Promise<JobStats[]> {
  mkdirSync(OUT_DIR, { recursive: true });
  if (opts.wavDir) mkdirSync(opts.wavDir, { recursive: true });
  const cost = (d: CueDef): number => (d.loop ? 100 : 0) + (d.category === 'music' ? 100 : 0) + (d.channels === 2 ? 20 : 0) + (d.category === 'boss' ? 5 : 0);
  const jobs = CUES.map((d, cue) => ({ d, cue })).filter(({ d }) => ids.has(d.id)).sort((a, b) => cost(b.d) - cost(a.d))
    .flatMap(({ d, cue }) => Array.from({ length: d.variations }, (_, variation): Job => ({ cue, variation, wavDir: opts.wavDir })));
  const stats = await runJobs(jobs, opts.workers ?? max(2, min(8, availableParallelism() - 2)));
  const baked = new Map<string, Baked>();
  for (const d of CUES) {
    const own = stats.filter((s) => s.id === d.id);
    if (own.length) baked.set(d.id, { files: own.map((s) => s.file).sort(), durationSec: Math.round(max(...own.map((s) => s.sec)) * 1000) / 1000, source: 'procedural' });
  }
  writeManifest(baked);
  return stats;
}

export const matches = (id: string, only: string | undefined): boolean => !only || only.split(',').some((p) => id === p || id.startsWith(p));
export function option(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? undefined : process.argv[i + 1];
}

async function main(): Promise<void> {
  if (process.argv.includes('--manifest')) {
    writeManifest(new Map());
    console.log('audio-manifest.json: mix data rewritten from cues.ts');
    return;
  }
  const t0 = performance.now();
  const generated = new Set(process.argv.includes('--force') ? [] : readManifest().cues.filter((c) => c.source === 'elevenlabs' && c.files.length).map((c) => c.id));
  const only = option('only');
  const ids = new Set(CUES.map((c) => c.id).filter((id) => matches(id, only) && !generated.has(id)));
  const missing = [...ids].filter((id) => !RECIPES[id]);
  if (missing.length) throw new Error(`no recipe for ${missing.join(', ')}`);
  const wavDir = option('wav');
  const jobs = option('jobs');
  const stats = await bakeCues(ids, { ...(wavDir ? { wavDir } : {}), ...(jobs ? { workers: Number(jobs) } : {}) });
  if (wavDir) writeFileSync(join(wavDir, 'stats.json'), JSON.stringify(stats, null, 1));
  const used = new Set(readManifest().cues.flatMap((c) => c.files));
  let bytes = 0;
  for (const f of readdirSync(OUT_DIR)) {
    if (!f.endsWith('.ogg')) continue;
    if (used.has(f)) bytes += statSync(join(OUT_DIR, f)).size;
    else rmSync(join(OUT_DIR, f));
  }
  const slow = [...stats].sort((a, b) => b.ms - a.ms).slice(0, 5).map((s) => `${s.file} ${(s.ms / 1000).toFixed(1)}s`);
  console.log(`${stats.length} files in ${((performance.now() - t0) / 1000).toFixed(1)} s, ${used.size} in total, ${(bytes / 1e6).toFixed(2)} MB${generated.size ? `, ${generated.size} ElevenLabs cues kept` : ''}`);
  console.log(`slowest: ${slow.join(', ')}`);
  if (bytes > MAX_BYTES) throw new Error(`audio is over budget: ${bytes} > ${MAX_BYTES} bytes`);
}

if (process.argv.includes('--worker') && process.send) {
  process.on('message', (job: Job) => {
    try {
      process.send!(bake(job));
    } catch (e) {
      process.send!({ error: e instanceof Error ? (e.stack ?? e.message) : String(e) });
    }
  });
} else if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
