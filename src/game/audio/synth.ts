import { TAU } from '../core/constants';
import { clamp01 } from '../core/math';
import { Rng } from '../core/rng';
import { type CueDef, LOOP_GUARD } from './cues';

/**
 * Stand-in for a cue whose file is missing or cannot be decoded. One small patch per family, rendered once into a buffer
 * and then played like a file, so cooldowns, voices and mixing stay the same. scripts/bake-audio.ts makes the real ones.
 */
export interface Patch {
  sec: number;
  /** Noise layer: band centre from..to in Hz, level. */
  noise?: readonly [from: number, to: number, level: number];
  /** Sine partials gliding by `glide` over the sound: base Hz, level, ratios. */
  tone?: readonly [hz: number, level: number, ratios: readonly number[]];
  glide?: number;
  /** Share of the time before the peak: 0 = struck, 0.4 = whoosh or voice. */
  rise?: number;
  /** Tremolo Hz, for voices and warnings. */
  shake?: number;
}

const BELL = [0.5, 1, 1.18, 1.5, 2, 2.66, 3.01];
const PLATE = [1, 1.59, 2.14, 3.01, 4.31];
/** First match wins, so special ids stand before their family. */
const PATCHES: readonly (readonly [RegExp, Patch])[] = [
  [/^wright\.(nail|deep)/, { sec: 0.6, tone: [540, 0.7, PLATE], noise: [2400, 300, 0.8] }],
  [/^wright\.reel/, { sec: 1, noise: [260, 1100, 0.7], tone: [98, 0.5, [1, 2, 3]], glide: 2.2, rise: 0.92, shake: 14 }],
  [/^wright\.(pull|lid|bound|run)/, { sec: 1.2, noise: [1400, 220, 1], tone: [84, 1, [1, 1.63, 2.6]], glide: 0.6 }],
  [/^wright\.wax/, { sec: 1.2, noise: [3800, 900, 1], rise: 0.06 }],
  [/^bell\.last/, { sec: 0.2, tone: [392, 1, BELL], noise: [2200, 700, 0.3] }],
  [/^bell\.(toll|end)/, { sec: 0.7, tone: [294, 1, BELL], noise: [900, 300, 0.2] }],
  [/^hero\.(swing|evade)|attack$|sweep$|rimeshards\.cast/, { sec: 0.4, noise: [500, 1500, 1], rise: 0.32 }],
  [/\.cast$|windup$|^telegraph/, { sec: 0.6, noise: [400, 2200, 0.8], tone: [110, 0.4, [1, 1.06, 2]], rise: 0.8, shake: 7 }],
  [/heartbeat|denied/, { sec: 0.35, tone: [90, 1, [1]], glide: 0.5 }],
  [/levelup|objective|toll|boss\.(intro|phase|stagger)|zone|shrine|legendary|unique|victory|defeat|respawn|hero\.death|ambience\.bell|^bell\.wake/, { sec: 2.8, tone: [147, 1, BELL], noise: [300, 200, 0.15] }],
  [/^loot\.drop|ready|skill$|reliquaryward|holy|requiem|changeofvow|globe|potion/, { sec: 1.1, tone: [587, 1, [1, 1.5, 2, 3]] }],
  [/gold/, { sec: 0.25, tone: [3300, 1, [1, 1.61, 2.38]] }],
  [/voice|roar|groan|^enemy\.elite/, { sec: 1.2, tone: [86, 0.8, [1, 2, 3, 4, 5, 6]], noise: [600, 420, 0.5], rise: 0.35, shake: 5, glide: 0.75 }],
  [/death$/, { sec: 0.9, tone: [120, 0.7, [1, 2, 3, 4]], noise: [900, 250, 0.8], glide: 0.5 }],
  [/frost|rime|hollowstar|winter|shatter|umbral/, { sec: 0.9, noise: [5200, 2400, 0.8], tone: [2300, 0.35, [1, 1.52, 2.31]] }],
  [/metal|block|crit|equip|upgrade|salvage|gate|chains|click/, { sec: 0.5, tone: [420, 0.8, PLATE], noise: [2600, 900, 0.5] }],
  [/slam|heavy|charge|explosion|lightning|cinder|detonate|fire/, { sec: 1.2, noise: [1200, 160, 1], tone: [90, 0.9, [1]], glide: 0.4 }],
  [/^step/, { sec: 0.16, noise: [1800, 900, 1], tone: [120, 0.4, [1]] }],
  [/^ui|pickup|material|^ambience\.drip/, { sec: 0.18, noise: [1500, 900, 0.5], tone: [620, 0.5, [1, 2.3]] }],
];
const DEFAULT: Patch = { sec: 0.4, noise: [1600, 400, 1], tone: [120, 0.8, [1]], glide: 0.5 };

export const patchFor = (id: string): Patch => PATCHES.find(([re]) => re.test(id))?.[1] ?? DEFAULT;

/** Band-pass noise with a moving centre (state variable filter). */
function addNoise(out: Float32Array, rate: number, rng: Rng, [from, to, level]: NonNullable<Patch['noise']>): void {
  let low = 0;
  let band = 0;
  for (let i = 0; i < out.length; i++) {
    const f = from * (to / from) ** (i / out.length);
    const k = Math.min(0.9, 2 * Math.sin((Math.PI * f) / rate));
    low += k * band;
    band += k * (rng.next() * 2 - 1 - low - 0.8 * band);
    out[i]! += band * level;
  }
}

function oneShot(def: CueDef, rate: number, rng: Rng): Float32Array {
  const p = patchFor(def.id);
  const out = new Float32Array(Math.ceil(p.sec * rate));
  if (p.noise) addNoise(out, rate, rng, p.noise);
  if (p.tone) {
    const [hz, level, ratios] = p.tone;
    for (let r = 0; r < ratios.length; r++) {
      let phase = rng.next() * TAU;
      const g = level / (1 + r * 0.6);
      const damp = (r * 3) / out.length;
      for (let i = 0; i < out.length; i++) {
        phase += (TAU * hz * ratios[r]! * (p.glide ?? 1) ** (i / out.length)) / rate;
        out[i]! += Math.sin(phase) * g * Math.exp(-i * damp);
      }
    }
  }
  const peak = (p.rise ?? 0) * out.length + 0.002 * rate;
  let top = 1e-6;
  for (let i = 0; i < out.length; i++) {
    const env = i < peak ? (i / peak) ** 1.5 : Math.exp((-4.5 * (i - peak)) / (out.length - peak)) * clamp01((out.length - i) / (0.02 * rate));
    out[i]! *= env * (p.shake ? 0.7 + 0.3 * Math.sin((TAU * p.shake * i) / rate) : 1);
    top = Math.max(top, Math.abs(out[i]!));
  }
  for (let i = 0; i < out.length; i++) out[i]! *= 0.7 / top;
  return out;
}

/** Drone on whole cycles: closes without a seam and has the same length and guard as the real loop. */
function bed(def: CueDef, rate: number, rng: Rng): Float32Array {
  const period = Math.round(def.durationSec! * rate);
  const guard = Math.round(LOOP_GUARD * rate);
  const out = new Float32Array(period + guard * 2);
  const partials = def.category === 'music' ? [73.4, 110, 146.8, 220] : [55, 82, 123];
  for (const hz of partials) {
    const w = (TAU * Math.round(hz * def.durationSec!)) / period;
    const slow = (TAU * rng.int(1, 4)) / period;
    const at = rng.next() * TAU;
    for (let i = 0; i < out.length; i++) out[i]! += Math.sin(w * (i - guard) + at) * (0.6 + 0.4 * Math.sin(slow * (i - guard) + at)) * 0.05;
  }
  return out;
}

/** Sample rate of the drones: they hold nothing above 1 kHz. */
export const BED_RATE = 8000;
export const synthRate = (def: CueDef, rate: number): number => (def.loop ? BED_RATE : rate);
export function synthesize(def: CueDef, variation: number, rate: number): Float32Array {
  let seed = variation + 1;
  for (let i = 0; i < def.id.length; i++) seed = Math.imul(seed ^ def.id.charCodeAt(i), 16777619);
  const rng = new Rng(seed >>> 0);
  return def.loop ? bed(def, rate, rng) : oneShot(def, rate, rng);
}
