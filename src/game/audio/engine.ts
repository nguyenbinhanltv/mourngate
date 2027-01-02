import { type AudioCategory, type AudioManifest, validateAudioManifest } from '@/contracts/audio-manifest';
import type { ZoneMood } from '@/contracts/level';
import type { GameSettings } from '../api';
import { json, readAsset } from '../core/asset-file';
import { Ev, type GameEvent, HitFlag } from '../core/events';
import { BellEnd, BuffId, ClassId, ContractBeat, ContractEnd, ContractKind, ContractState, DamageType, EnemyState, EnemyType, HazardKind, Life, LootKind, Rarity, Slot, Tier, WaxBeat, WaxFlag } from '../core/ids';
import { clamp, clamp01, lerp } from '../core/math';
import { Rng } from '../core/rng';
import { BELL, NAIL } from '../sim/tuning';
import { inSoft } from '../sim/wax';
import type { World } from '../sim/world';
import { isToll, tollRule, tollStrength } from '../render/bell-look';
import { staysInWeb } from '../render/web';
import {
  ALL_THERE, ATTACK, BREAK, CAST, CONTRACT_GAIN, CONTRACT_SOUNDS, type CueGroup, CUES, cueIndex, DEATH, DROP, ELEMENT, FALL_AFTER, HAZARD, LAND, LAST_GAIN, LAST_RATE, MATERIAL, MAX_ATTACKS, MOODS, OWN_NAIL, PICKUP, Q, REACTION, RISE_AFTER, type Scene, SCENES, SHOT, SHOT_HIT, STORM_SECONDS, STROKES, SUMMONS, SWING, TAIL, TAIL_DELAY, TOLL_GAIN,
  TOLL_RATE, VOICE, VOICES, WAX_SOUND, WINDUP,
} from './cues';
import { closeLoop, type LoopSource, Music } from './music';
import { synthesize, synthRate } from './synth';

export type MixSettings = Pick<GameSettings, 'master' | 'sfx' | 'music' | 'ambience' | 'muted'>;
/** Where the player listens from: the interpolated hero position. */
export interface Listener {
  readonly x: number;
  readonly z: number;
}
export interface AudioInfo {
  state: 'locked' | 'running' | 'paused' | 'closed';
  voices: number;
  peakVoices: number;
  started: number;
  /** Requests refused by cooldown, voice limits or priority. */
  dropped: number;
  stolen: number;
  loops: number;
  /** Decoded audio in memory, and cues that had to fall back to synth.ts. */
  decodedMb: number;
  synthesized: number;
  threat: number;
  section: number;
}
export interface AudioEngine {
  /** Call once per displayed frame, before events.clear(). A null world plays the title score. */
  onEvents(w: World | null, listener: Listener): void;
  /** Any cue id of cues.ts ('ui.' may be left out). With x and z it is placed in the world. */
  play(cue: string, x?: number, z?: number): void;
  setMix(settings: MixSettings): void;
  /**
   * Creates the audio context and leaves it silent. Takes up to 0.2 s, so a loading screen calls it. A machine that
   * has no sound to give plays without: every gesture tries again.
   */
  prepare(): void;
  /** Lets it be heard. Runs by itself on the first pointer or key press, before which no browser allows sound. */
  unlock(): void;
  /** Decodes the sounds of a class (and of the boss) ahead of time. onEvents does this too, a loading screen may await it. */
  warmup(classId: number, boss: boolean): Promise<void>;
  readonly info: AudioInfo;
  dispose(): void;
}
/** For tests and the offline renderer of dev/audio.ts. */
export interface AudioOptions {
  context?: () => BaseAudioContext;
  /** Folder of the sounds and their manifest, below assets/ or as a whole address. */
  base?: string;
  manifest?: AudioManifest;
}

const RATE = 48000;
const gainOf = (db: number): number => 10 ** (db / 20);
/** Sliders feel even when gain is the square of the position. */
const slider = (v: number): number => clamp01(v) ** 2;

export const VOICE_CAP = 48;
/** Strips above the cap, in which stolen voices fade out. */
const SPARE = 12;
/** A stolen voice is silent after this many seconds, and only then the new one starts: together they never exceed a limit. */
const HANDOVER = 0.006;
const StripState = { Free: 0, Playing: 1, Fading: 2 } as const;

/** Who may sound: cooldowns, per-cue limits, global cap with priority stealing. Pure bookkeeping, no Web Audio. */
export class VoicePolicy {
  readonly state = new Uint8Array(VOICE_CAP + SPARE);
  readonly cue = new Int16Array(VOICE_CAP + SPARE);
  private readonly start = new Float64Array(VOICE_CAP + SPARE);
  private readonly end = new Float64Array(VOICE_CAP + SPARE);
  private readonly score = new Float32Array(VOICE_CAP + SPARE);
  private readonly last = new Float64Array(CUES.length).fill(-1e9);
  private readonly active = new Uint8Array(CUES.length);
  playing = 0;
  peak = 0;
  started = 0;
  dropped = 0;
  stolen = 0;
  /** Strip that request() took away from another sound, or -1. The caller fades it out until `startAt`. */
  victim = -1;
  /** When the sound of the last granted request begins: at the asked time, or a moment later when it takes over a voice. */
  startAt = 0;

  /** Reserves a strip for `sec` seconds from `at`, or returns -1. */
  request(cue: number, now: number, at: number, sec: number, score: number): number {
    const def = CUES[cue]!;
    this.victim = -1;
    // A blow may be booked ahead. Nothing slips in before it: the gap would close and two equal variants could meet.
    if (at - this.last[cue]! < def.cooldownMs / 1000) return this.refuse();
    let steal = -1;
    if (this.active[cue]! >= def.maxConcurrent) {
      for (let i = 0; i < this.state.length; i++) {
        if (this.state[i] === StripState.Playing && this.cue[i] === cue && (steal < 0 || this.start[i]! < this.start[steal]!)) steal = i;
      }
      // Younger than this it has not even been heard yet.
      if (at - this.start[steal]! < 0.06) return this.refuse();
    } else if (this.playing >= VOICE_CAP) {
      for (let i = 0; i < this.state.length; i++) {
        if (this.state[i] === StripState.Playing && (steal < 0 || this.score[i]! < this.score[steal]!)) steal = i;
      }
      if (this.score[steal]! >= score) return this.refuse();
    }
    const free = this.state.indexOf(StripState.Free);
    if (free < 0) return this.refuse();
    if (steal >= 0) {
      at = Math.max(at, now + HANDOVER);
      this.leave(steal);
      this.state[steal] = StripState.Fading;
      this.end[steal] = at;
      this.victim = steal;
      this.stolen++;
    }
    this.state[free] = StripState.Playing;
    this.cue[free] = cue;
    this.start[free] = at;
    this.end[free] = at + sec;
    this.score[free] = score;
    this.last[cue] = this.startAt = at;
    this.active[cue]!++;
    this.playing++;
    this.started++;
    this.peak = Math.max(this.peak, this.playing);
    return free;
  }
  private refuse(): number {
    this.dropped++;
    return -1;
  }
  private leave(i: number): void {
    this.playing--;
    this.active[this.cue[i]!]!--;
  }
  /** True once when strip i has finished by `now`. */
  finished(i: number, now: number): boolean {
    if (this.state[i] === StripState.Free || now < this.end[i]!) return false;
    if (this.state[i] === StripState.Playing) this.leave(i);
    this.state[i] = StripState.Free;
    return true;
  }
}

/** Isometric hearing: screen x is world x (fixed camera yaw), so pan follows it; depth and distance only cost some level. */
export const HEARING = { width: 10, maxPan: 0.75, near: 3, falloff: 12, far: 34 } as const;
export const panAt = (dx: number): number => clamp(dx / HEARING.width, -1, 1) * HEARING.maxPan;
export const levelAt = (dx: number, dz: number): number => {
  const d = Math.max(0, Math.sqrt(dx * dx + dz * dz) - HEARING.near) / HEARING.falloff;
  return 1 / (1 + d * d);
};

/** A sound has a synthesised one to stand in for it, so it is not asked for as often as a model. */
const TRIES = 2;
/** Fetches and decodes files on demand. A cue without a usable file gets a synthesised one. */
class Bank implements LoopSource {
  private readonly buffers: (AudioBuffer[] | null)[] = CUES.map(() => null);
  private readonly pending: (Promise<void> | null)[] = CUES.map(() => null);
  private readonly lastPick = new Int8Array(CUES.length).fill(-1);
  private readonly decoder = typeof OfflineAudioContext === 'undefined' ? null : new OfflineAudioContext(1, 1, RATE);
  private files: string[][] = CUES.map(() => []);
  private readonly ready: Promise<void>;
  private closed = false;
  bytes = 0;
  synthesized = 0;

  constructor(private readonly base: string, manifest: AudioManifest | undefined, private readonly onManifest: (m: AudioManifest) => void) {
    this.ready = this.open(manifest);
  }
  private async open(given: AudioManifest | undefined): Promise<void> {
    try {
      const m = given ?? ((await readAsset(`${this.base}audio-manifest.json`, json, TRIES)) as AudioManifest);
      const problems = validateAudioManifest(m);
      if (problems.length) throw new Error(problems[0]);
      this.files = CUES.map(() => []);
      for (const c of m.cues) {
        const i = cueIndex(c.id);
        if (i >= 0) this.files[i] = c.files;
      }
      this.onManifest(m);
    } catch (e) {
      console.warn(`audio: no manifest, using synthesised sounds (${String(e)})`);
    }
  }

  buffer(cue: number, variation = 0): AudioBuffer | null {
    return this.buffers[cue]?.[variation] ?? null;
  }
  has(cue: number): boolean {
    return this.buffers[cue] !== null;
  }
  /** Number of a random variation other than the one heard last. A refused sound was not heard: see heard(). */
  pick(cue: number, rng: Rng): number {
    const n = this.buffers[cue]!.length;
    const last = this.lastPick[cue]!;
    if (n < 2) return 0;
    const k = rng.int(0, n - (last < 0 ? 1 : 2));
    return last >= 0 && k >= last ? k + 1 : k;
  }
  heard(cue: number, variation: number): void {
    this.lastPick[cue] = variation;
  }
  request(cue: number): void {
    if (!this.buffers[cue] && !this.pending[cue]) void this.load(cue);
  }
  load(cue: number): Promise<void> {
    if (this.buffers[cue]) return Promise.resolve();
    return (this.pending[cue] ??= this.fetchAll(cue).then((list) => {
      this.pending[cue] = null;
      if (this.closed) return;
      this.buffers[cue] = list;
      this.bytes += list.reduce((a, b) => a + b.length * b.numberOfChannels * 4, 0);
    }));
  }
  private async fetchAll(cue: number): Promise<AudioBuffer[]> {
    await this.ready;
    const def = CUES[cue]!;
    const files = this.files[cue]!;
    if (files.length && this.decoder) {
      try {
        return await Promise.all(files.map(async (f) => {
          const file = await readAsset(this.base + f, (r) => r.arrayBuffer(), TRIES);
          if (!file) throw new Error(`${f} is missing`);
          const b = await this.decoder!.decodeAudioData(file);
          if (def.loop) closeLoop(b, def.durationSec!);
          return b;
        }));
      } catch (e) {
        console.warn(`audio: ${def.id} falls back to synthesis (${String(e)})`);
      }
    }
    this.synthesized++;
    const rate = synthRate(def, RATE);
    return Array.from({ length: Math.min(def.variations, 2) }, (_, v) => {
      const x = synthesize(def, v, rate);
      const b = new AudioBuffer({ length: x.length, numberOfChannels: 1, sampleRate: rate });
      b.getChannelData(0).set(x);
      return b;
    });
  }
  release(cue: number): void {
    const list = this.buffers[cue];
    if (!list) return;
    this.bytes -= list.reduce((a, b) => a + b.length * b.numberOfChannels * 4, 0);
    this.buffers[cue] = null;
  }
  close(): void {
    this.closed = true;
    this.buffers.fill(null);
    this.bytes = 0;
  }
}

/** A gain that dips and recovers. Overlapping dips keep the deepest one. */
class Duck {
  readonly node: GainNode;
  private depth = 0;
  private until = 0;
  constructor(ctx: BaseAudioContext) {
    this.node = ctx.createGain();
  }
  dip(now: number, db: number, hold: number, release: number): void {
    const end = now + hold;
    if (now < this.until && (db > this.depth || (db === this.depth && end < this.until))) return;
    this.depth = db;
    this.until = end;
    const p = this.node.gain;
    p.cancelScheduledValues(now);
    p.setTargetAtTime(gainOf(db), now, 0.025);
    p.setTargetAtTime(1, end, release / 3);
  }
}

const CATEGORIES: readonly AudioCategory[] = ['hero', 'impact', 'enemy', 'boss', 'ui', 'loot', 'ambience', 'music', 'voice'];
/** Warnings have a bus after those of the categories. */
const WARN_BUS = CATEGORIES.length;
const BUS = CUES.map((c) => (c.warns ? WARN_BUS : CATEGORIES.indexOf(c.category)));
const LIMIT_DB = -7;
/** Measured against the reference mix: more air above 2.5 kHz, and the crowd two steps back so that single blows stand out. */
const AIR_DB = 5;
const CROWD_DB = -2.5;
/** How far hero, crowd and loot step back for a warning. */
const WARN_DIP = -5;

/** Buses -> ducks -> user volumes -> limiter -> master volume. */
class Mixer {
  readonly bus: GainNode[];
  readonly music: Duck;
  readonly ambience: Duck;
  readonly world: Duck;
  private readonly sfxVolume: GainNode;
  private readonly musicVolume: GainNode;
  private readonly ambienceVolume: GainNode;
  private readonly master: GainNode;

  constructor(private readonly ctx: BaseAudioContext) {
    this.bus = Array.from({ length: CATEGORIES.length + 1 }, () => ctx.createGain());
    this.music = new Duck(ctx);
    this.ambience = new Duck(ctx);
    this.world = new Duck(ctx);
    this.sfxVolume = ctx.createGain();
    this.musicVolume = ctx.createGain();
    this.ambienceVolume = ctx.createGain();
    this.master = ctx.createGain();
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = LIMIT_DB;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.16;
    // The Web Audio compressor always adds make-up gain, (1 / gain at full scale) ^ 0.6. Take it out again.
    const trim = ctx.createGain();
    trim.gain.value = gainOf(LIMIT_DB * 0.95 * 0.6);
    // What the compressor lets through in its first 2 ms is rounded off here.
    const ceiling = ctx.createWaveShaper();
    ceiling.curve = Float32Array.from({ length: 2049 }, (_, i) => {
      const x = i / 1024 - 1;
      const a = Math.abs(x);
      return Math.sign(x) * (a < 0.8 ? a : 0.8 + 0.18 * Math.tanh((a - 0.8) / 0.18));
    });
    for (const c of ['impact', 'enemy'] as const) this.bus[CATEGORIES.indexOf(c)]!.gain.value = gainOf(CROWD_DB);
    const to = (c: AudioCategory, node: AudioNode): void => void this.bus[CATEGORIES.indexOf(c)]!.connect(node);
    for (const c of ['hero', 'impact', 'enemy', 'loot'] as const) to(c, this.world.node);
    for (const c of ['boss', 'ui', 'voice'] as const) to(c, this.sfxVolume);
    this.bus[WARN_BUS]!.connect(this.sfxVolume);
    to('music', this.music.node);
    to('ambience', this.ambience.node);
    this.world.node.connect(this.sfxVolume);
    this.music.node.connect(this.musicVolume);
    this.ambience.node.connect(this.ambienceVolume);
    const air = ctx.createBiquadFilter();
    air.type = 'highshelf';
    air.frequency.value = 2500;
    air.gain.value = AIR_DB;
    for (const v of [this.sfxVolume, this.musicVolume, this.ambienceVolume]) v.connect(air);
    air.connect(limiter);
    limiter.connect(trim).connect(ceiling).connect(this.master).connect(ctx.destination);
  }
  set(s: MixSettings): void {
    const t = this.ctx.currentTime;
    this.sfxVolume.gain.setTargetAtTime(slider(s.sfx), t, 0.03);
    this.musicVolume.gain.setTargetAtTime(slider(s.music), t, 0.05);
    this.ambienceVolume.gain.setTargetAtTime(slider(s.ambience), t, 0.05);
    this.master.gain.setTargetAtTime(s.muted ? 0 : slider(s.master), t, 0.03);
  }
}

interface Strip {
  gain: GainNode;
  pan: StereoPannerNode;
  src: AudioBufferSourceNode | null;
  bus: number;
  /** When its ducking starts, or -1. Sounds may be scheduled ahead, and a dip booked early would block the ones before it. */
  duckAt: number;
  level: number;
  /** Linear gain of its sound. */
  volume: number;
}
const TIER_THREAT = [1, 2.5, 5, 0] as const;
/** Awake enemies farther away do not raise the music. */
const THREAT_RANGE = 24;
/** A sound that decodes later than this after its event is not worth playing any more. */
const LATE = 0.14;
/** Sounds of a world that are still to come, and the seconds after which a missed one is dropped. */
const LATER = 8;
const MISSED = 0.5;

class Engine implements AudioEngine {
  private readonly rng = new Rng(0x6d6f75);
  private readonly bank: Bank;
  private readonly policy = new VoicePolicy();
  private readonly volume = Float32Array.from(CUES, (c) => gainOf(c.volumeDb));
  private readonly offline: boolean;
  private readonly forcedMute: boolean;
  private ctx: BaseAudioContext | null = null;
  private mixer: Mixer | null = null;
  private music: Music | null = null;
  private strips: Strip[] = [];
  private mix: MixSettings = { master: 1, sfx: 1, music: 1, ambience: 1, muted: false };
  private closed = false;
  private lx = 0;
  private lz = 0;

  // Per level or place
  private world: World | null = null;
  private warmed = -1;
  private boss = -1;
  private bossFell = false;
  /** His own cord has held the Coffinwright before in this fight: he speaks about it once. */
  private wasBound = false;
  /** The player has clicked or pressed a key. */
  private touched = false;
  /** The ringers have called in this level, and whole seconds that were left on the clock of the rope. */
  private summoned = true;
  private ticks = 0;
  private threat = 0;
  private nextHeartbeat = 0;
  private nextVoice = 0;
  private readonly nextRare = new Float64Array(4);
  private rareMood: ZoneMood | null = null;
  private readonly laterCue = new Int16Array(LATER).fill(-1);
  private readonly laterAt = new Float64Array(LATER);
  private readonly laterX = new Float32Array(LATER);
  private readonly laterZ = new Float32Array(LATER);

  constructor(private readonly options: AudioOptions) {
    this.offline = !!options.context;
    this.forcedMute = typeof location !== 'undefined' && new URLSearchParams(location.search).get('mute') === '1';
    this.bank = new Bank(options.base ?? 'audio/', options.manifest, (m) => {
      for (const c of m.cues) {
        const i = cueIndex(c.id);
        if (i >= 0) this.volume[i] = gainOf(c.volumeDb);
      }
    });
    if (typeof window !== 'undefined' && !this.offline) {
      window.addEventListener('pointerdown', this.gesture, { capture: true, passive: true });
      window.addEventListener('keydown', this.gesture, { capture: true, passive: true });
      document.addEventListener('visibilitychange', this.refresh);
    }
  }

  private readonly gesture = (): void => {
    this.unlock();
    if (this.ctx?.state === 'running') this.forgetGestures();
  };
  private forgetGestures(): void {
    window.removeEventListener('pointerdown', this.gesture, { capture: true });
    window.removeEventListener('keydown', this.gesture, { capture: true });
  }
  private get silent(): boolean {
    return this.forcedMute || this.mix.muted;
  }
  /** Runs the context only when somebody can hear it. */
  private readonly refresh = (): void => {
    const ctx = this.ctx;
    if (!ctx || !this.touched || this.offline || this.closed) return;
    const on = !this.silent && document.visibilityState === 'visible';
    const real = ctx as AudioContext;
    if (on && real.state !== 'running') void real.resume();
    else if (!on && real.state === 'running') void real.suspend();
  };

  prepare(): void {
    if (this.closed || this.ctx) return;
    let ctx: BaseAudioContext;
    try {
      ctx = this.options.context ? this.options.context() : new AudioContext({ latencyHint: 'interactive', sampleRate: RATE });
    } catch (e) {
      console.warn('No sound:', e);
      return;
    }
    this.ctx = ctx;
    this.mixer = new Mixer(ctx);
    this.mixer.set(this.mix);
    this.music = new Music(ctx, this.mixer.bus[CATEGORIES.indexOf('music')]!, this.mixer.bus[CATEGORIES.indexOf('ambience')]!, this.bank);
    this.strips = Array.from({ length: VOICE_CAP + SPARE }, () => {
      const gain = ctx.createGain();
      const pan = ctx.createStereoPanner();
      gain.connect(pan);
      return { gain, pan, src: null, bus: -1, duckAt: -1, level: 1, volume: 0 };
    });
    // A browser that trusts the page would start at once.
    if (!this.offline && !this.touched) void (ctx as AudioContext).suspend();
  }

  unlock(): void {
    if (this.closed) return;
    this.touched = true;
    this.prepare();
    this.refresh();
  }

  setMix(s: MixSettings): void {
    this.mix = { master: s.master, sfx: s.sfx, music: s.music, ambience: s.ambience, muted: s.muted };
    this.mixer?.set(this.mix);
    this.refresh();
  }

  async warmup(classId: number, boss: boolean): Promise<void> {
    const mine: CueGroup = classId === ClassId.Rimebinder ? 'rimebinder' : 'penitent';
    const list: number[] = [];
    for (let i = 0; i < CUES.length; i++) {
      const g = CUES[i]!.group;
      if (g === 'core' || g === mine || (boss && g === 'boss')) list.push(i);
    }
    let next = 0;
    const lane = async (): Promise<void> => {
      while (next < list.length && !this.closed) await this.bank.load(list[next++]!);
    };
    await Promise.all([lane(), lane(), lane(), lane()]);
  }

  play(cue: string, x?: number, z?: number): void {
    const i = cueIndex(cue);
    if (i >= 0) this.emit(i, x ?? this.lx, z ?? this.lz);
  }

  private get running(): boolean {
    return this.ctx !== null && this.touched && !this.closed && !this.silent && (this.offline || this.ctx.state === 'running');
  }

  /**
   * A sound that belongs to what will happen in `seconds`, such as the last words of the boss. It keeps the time of its
   * world: it waits while the game is paused, and nobody hears it after leaving.
   */
  private later(w: World, cue: number, x: number, z: number, seconds: number): void {
    const i = this.laterCue.indexOf(-1);
    if (cue < 0 || i < 0 || !this.running) return;
    this.laterCue[i] = cue;
    this.laterAt[i] = w.time + seconds;
    this.laterX[i] = x;
    this.laterZ[i] = z;
    this.bank.request(cue);
  }
  private playDue(w: World): void {
    for (let i = 0; i < LATER; i++) {
      const cue = this.laterCue[i]!;
      if (cue < 0 || w.time < this.laterAt[i]!) continue;
      this.laterCue[i] = -1;
      if (w.time < this.laterAt[i]! + MISSED) this.emit(cue, this.laterX[i]!, this.laterZ[i]!);
    }
  }

  /** Every one-shot goes through here. `gain` and `rate` are linear, `delay` in seconds: a fraction of one, see later(). */
  private emit(cue: number, x: number, z: number, gain = 1, rate = 1, delay = 0): void {
    if (cue < 0 || !this.running) return;
    if (this.bank.has(cue)) {
      this.start(cue, x, z, gain, rate, delay);
      return;
    }
    const asked = this.ctx!.currentTime;
    void this.bank.load(cue).then(() => {
      if (!this.running || !this.bank.has(cue)) return;
      const waited = this.ctx!.currentTime - asked;
      if (waited < LATE + delay) this.start(cue, x, z, gain, rate, Math.max(0, delay - waited));
    });
  }

  private start(cue: number, x: number, z: number, gain: number, rate: number, delay: number): void {
    const ctx = this.ctx!;
    const def = CUES[cue]!;
    const now = ctx.currentTime;
    const dx = x - this.lx;
    const dz = z - this.lz;
    let level = 1;
    if (def.spatial) {
      if (dx * dx + dz * dz > HEARING.far * HEARING.far && def.category !== 'boss') return;
      level = levelAt(dx, dz);
      // The boss fills the room from wherever it stands.
      if (def.category === 'boss') level = Math.sqrt(level);
    }
    const variation = this.bank.pick(cue, this.rng);
    const buffer = this.bank.buffer(cue, variation)!;
    const speed = rate * (1 + (this.rng.next() * 2 - 1) * def.pitchJitter);
    const i = this.policy.request(cue, now, now + delay, buffer.duration / speed, def.priority - (1 - level) * 20);
    if (i < 0) return;
    const at = this.policy.startAt;
    if (this.policy.victim >= 0) this.fade(this.policy.victim, at);
    this.bank.heard(cue, variation);
    const s = this.strips[i]!;
    if (s.bus !== BUS[cue]) {
      s.pan.disconnect();
      s.pan.connect(this.mixer!.bus[BUS[cue]!]!);
      s.bus = BUS[cue]!;
    }
    s.gain.gain.cancelScheduledValues(0);
    s.volume = this.volume[cue]! * gainOf(def.warns ?? 0) * gain * level;
    s.gain.gain.setValueAtTime(s.volume, now);
    s.pan.pan.setValueAtTime(def.spatial ? panAt(dx) : 0, now);
    // A source node plays once by design; it is the only object made per sound.
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = speed;
    src.connect(s.gain);
    src.start(at);
    s.src = src;
    s.level = level;
    s.duckAt = def.duck ? at : -1;
    this.duck(i, now);
  }
  private duck(i: number, now: number): void {
    const s = this.strips[i]!;
    if (s.duckAt < 0 || now < s.duckAt) return;
    s.duckAt = -1;
    const def = CUES[this.policy.cue[i]!]!;
    const [db, hold, release] = def.duck!;
    this.mixer!.music.dip(now, db * s.level, hold, release);
    this.mixer!.ambience.dip(now, db * s.level * 0.7, hold, release);
    if (def.category === 'voice') this.mixer!.world.dip(now, -4, hold, release);
    else if (def.warns) this.mixer!.world.dip(now, WARN_DIP * s.level, hold, release);
  }
  /** Lets strip i be silent at `end`. */
  private fade(i: number, end: number): void {
    const s = this.strips[i]!;
    s.duckAt = -1;
    s.gain.gain.setValueAtTime(s.volume, end - HANDOVER);
    s.gain.gain.linearRampToValueAtTime(0, end);
    s.src?.stop(end);
  }
  private reap(now: number): void {
    for (let i = 0; i < this.strips.length; i++) {
      this.duck(i, now);
      if (!this.policy.finished(i, now)) continue;
      const s = this.strips[i]!;
      s.src?.disconnect();
      s.src = null;
    }
  }

  onEvents(w: World | null, listener: Listener): void {
    this.lx = listener.x;
    this.lz = listener.z;
    if (w !== this.world) this.enter(w);
    const mood = w ? (w.level.zones[w.zone]?.mood ?? 'crypt') : 'crypt';
    // Decoding needs no gesture: by the first click the files are there.
    if (w && !this.silent) this.warm(w, mood === 'boss');
    if (!this.running) return;
    const now = this.ctx!.currentTime;
    this.reap(now);
    if (!w) {
      this.music!.update(now, mood, false, 0, -1, false);
      return;
    }
    this.hits = this.heavies = 0;
    const q = w.events;
    for (let i = 0; i < q.count; i++) this.react(w, q.items[i]!, mood);
    this.playDue(w);
    this.watchContract(w);
    this.watchBoss(w);
    this.watchHero(w, now);
    this.watchDead(w);
    this.watchEnemies(w, now);
    this.rareSounds(mood, now);
    this.music!.update(now, mood, true, this.threat, w.boss >= 0 ? w.enemies.phase[w.boss]! : -1, w.hero.dead > 0 || (w.director.night?.stroke ?? 0) > 0);
  }

  private warm(w: World, boss: boolean): void {
    const { classId } = w.hero;
    const key = classId * 2 + (boss ? 1 : 0);
    if (key === this.warmed) return;
    this.warmed = key;
    void this.warmup(classId, boss);
    if (w.level.wax) for (let i = 0; i < CUES.length; i++) if (CUES[i]!.group === 'wax') this.bank.request(i);
    if (w.level.contract) for (const cue of CONTRACT_SOUNDS[w.level.contract.kind]!) this.bank.request(cue);
  }

  private enter(w: World | null): void {
    this.world = w;
    this.warmed = -1;
    this.boss = w ? w.boss : -1;
    this.bossFell = false;
    this.threat = 0;
    this.rareMood = null;
    this.laterCue.fill(-1);
    this.summoned = !w || w.time > SUMMONS.at;
    this.ticks = 0;
  }

  /** Blows of this frame, so that a cleave through eight bodies rattles instead of flanging. */
  private hits = 0;
  private heavies = 0;

  private react(w: World, e: GameEvent, mood: ZoneMood): void {
    const cls = w.hero.classId * 8;
    const { x, z } = e;
    switch (e.type) {
      case Ev.SkillCast:
        if (e.a === Slot.Basic && (e.b === NAIL.step || w.hero.classId === ClassId.Penitent)) this.emit(SWING[Math.min(2, e.b)]!, x, z);
        else this.emit(CAST[cls + e.a] ?? -1, x, z);
        break;
      case Ev.SkillImpact:
        this.land(w, e, cls);
        break;
      case Ev.EnemyHit:
        this.hit(w, e);
        break;
      case Ev.EnemyDeath:
        this.emit(DEATH[e.b] ?? -1, x, z);
        if (e.w === Tier.Elite) this.emit(Q.heavy, x, z);
        if (e.w === Tier.Boss) {
          this.bossFell = true;
          this.scene(w, SCENES[e.b]!.fall, x, z);
          this.later(w, VOICES[e.b]!.death, x, z, 3.4);
          this.later(w, Q.victory, x, z, 8);
        }
        break;
      case Ev.EnemySpawn:
        // A Clot has told of itself already: it comes out of wax, not out of the ground.
        if (w.enemies.state[e.a] === EnemyState.Spawn && e.b !== EnemyType.Clot) this.emit(Q.emerge, x, z);
        if (w.enemies.tier[e.a] === Tier.Elite && e.b !== EnemyType.Puppet && levelAt(x - this.lx, z - this.lz) > 0.35) this.emit(Q.elite, x, z);
        break;
      case Ev.EnemyAttack:
        this.emit(WINDUP[w.enemies.type[e.a]! * MAX_ATTACKS + e.b] ?? -1, x, z);
        break;
      case Ev.EnemyImpact:
        this.emit(ATTACK[w.enemies.type[e.a]! * MAX_ATTACKS + e.b] ?? -1, x, z);
        break;
      case Ev.HeroHit:
        if (e.flags & HitFlag.Dot) break;
        this.emit(e.flags & HitFlag.Blocked ? Q.block : Q.hurt, x, z, 0.6 + 0.4 * clamp01((e.v / w.stats.maxHp) * 6));
        break;
      case Ev.HeroDeath:
        if (w.director.night) {
          // No defeat: nobody has beaten him.
          this.later(w, Q.heroDeath, x, z, FALL_AFTER);
          break;
        }
        this.emit(Q.heroDeath, x, z);
        this.later(w, Q.defeat, x, z, 1.4);
        if (w.boss >= 0) this.later(w, VOICES[w.enemies.type[w.boss]!]!.triumph, x, z, 2.2);
        break;
      case Ev.HeroRespawn:
        this.emit(Q.respawn, x, z);
        break;
      case Ev.SkillBack:
        // What he heard when he rose, lighter and quicker. It is there when the skill is.
        this.emit(Q.respawn, x, z, 0.6, 1.2);
        break;
      case Ev.Evade:
        this.emit(Q.evade, x, z);
        break;
      case Ev.Answer:
        // The same bell twice: small and high when the blow goes by, full when it is paid back.
        if (e.b) this.emit(LAND[w.hero.classId * 8 + Slot.Evade] ?? -1, x, z, 1.1, 0.94);
        else this.emit(LAND[w.hero.classId * 8 + Slot.Evade] ?? -1, x, z, 0.5, 1.5);
        break;
      case Ev.Potion:
        this.emit(Q.potion, x, z);
        break;
      case Ev.ProjectileSpawn:
        this.emit(SHOT[e.a] ?? -1, x, z);
        break;
      case Ev.ProjectileHit:
        this.emit(SHOT_HIT[e.a] ?? -1, x, z);
        break;
      case Ev.HazardSpawn: {
        // Only danger warns; the hero's own areas have cast sounds.
        const h = w.hazards;
        if (h.team[e.a] === 1 && h.windup[e.a]! > 0.2) this.emit(this.fromBoss(w, e.a) ? Q.warnBoss : Q.warn, x, z);
        break;
      }
      case Ev.HazardFire:
        if (isToll(e)) this.toll(e);
        else if (w.hazards.team[e.a] === 0 && (e.b === HazardKind.CoffinNail || e.b === HazardKind.Cord)) {
          const [gain, rate] = e.b === HazardKind.Cord ? OWN_NAIL.pull : OWN_NAIL.drive;
          this.emit(Q.ownNail, x, z, gain, rate);
        } else this.emit(this.blast(w, e), x, z);
        break;
      case Ev.Toll: {
        // The bell of the night: each stroke louder and lower than the one before, over nothing but its own tail.
        const [gain, rate] = STROKES[e.a]!;
        this.emit(Q.bellWake, x, z, gain, rate);
        if (e.a === 1) this.emit(Q.bellToll, x, z, 1, rate);
        break;
      }
      case Ev.BellRung:
        this.emit(Q.bellWake, x, z);
        break;
      case Ev.BellFade:
        this.emit(Q.bellLast, x, z, LAST_GAIN[Math.round(e.v) - 1] ?? 1, LAST_RATE[Math.round(e.v) - 1] ?? 1);
        break;
      case Ev.BellOver:
        // The hero has his own last sound.
        if (e.v !== BellEnd.HeroFell) this.emit(Q.bellEnd, x, z);
        break;
      case Ev.BellPaid:
        this.emit(Q.objective, x, z);
        break;
      case Ev.CandlesLit:
        this.emit(Q.shrine, x, z, 0.6, 1.25);
        break;
      case Ev.CandleKept:
      case Ev.WispsSet:
        this.emit(Q.shrine, x, z);
        break;
      // Each one higher than the last, both when they gather and when they are home.
      case Ev.WispRises:
        this.emit(Q.shrine, x, z, 0.4, 1.3 + 0.08 * e.a);
        break;
      case Ev.WispHome:
        this.emit(Q.shrine, x, z, 0.35, 1.7 - 0.08 * e.a);
        break;
      case Ev.WispOut:
        this.emit(Q.shrine, x, z, 0.5, 0.6);
        break;
      case Ev.Contract:
        this.contract(e);
        break;
      case Ev.ContractBeat:
        // The nail falls far away, but he has to hear what he did.
        if (e.a === ContractBeat.Nail) this.emit(Q.nail, this.lx, this.lz, CONTRACT_GAIN);
        else if (e.a === ContractBeat.Fall) this.emit(Q.reel, x, z, CONTRACT_GAIN);
        else if (e.a === ContractBeat.Rise) this.emit(Q.pull, x, z, CONTRACT_GAIN);
        break;
      case Ev.LootDrop:
        this.drop(w, e);
        break;
      case Ev.LootPickup:
        this.emit(PICKUP[e.w] ?? -1, x, z);
        break;
      case Ev.Break:
        this.emit(BREAK[e.b] ?? -1, x, z);
        break;
      case Ev.LevelUp:
        this.emit(Q.levelUp, x, z);
        break;
      case Ev.SkillDenied:
        this.emit(Q.denied, x, z);
        break;
      case Ev.ZoneEnter:
        // The boss has an entrance of its own.
        if (mood !== 'boss') this.emit(Q.zone, x, z);
        break;
      case Ev.BossPhase:
        // v = 1: the same phase again, but enraged.
        if (e.v > 0) this.emit(Q.bossRoar, x, z);
        else {
          const type = w.enemies.type[e.a]!;
          this.scene(w, SCENES[type]!.phase, x, z);
          this.later(w, e.b === 1 ? VOICES[type]!.phase2 : VOICES[type]!.phase3, x, z, 2.4);
        }
        break;
      case Ev.BossStagger:
        this.emit(Q.bossStagger, x, z);
        break;
      case Ev.BossBound:
        this.emit(Q.bound, x, z);
        if (!this.wasBound) this.later(w, VOICES[w.enemies.type[e.a]!]!.bound, x, z, 0.5);
        this.wasBound = true;
        break;
      case Ev.Wax:
        if (e.flags & WaxFlag.ByHero || e.a === WaxBeat.Merge) this.emit(WAX_SOUND[e.a] ?? -1, x, z);
        if (e.a === WaxBeat.Merge) this.later(w, Q.waxRise, x, z, RISE_AFTER);
        break;
      case Ev.Gate:
        this.emit(e.b ? Q.gateOpen : Q.gateClose, x, z);
        break;
      case Ev.Footstep:
        this.emit(inSoft(w, x, z) ? Q.stepWax : MOODS[mood].step, x, z);
        break;
      case Ev.Reaction:
        this.emit(REACTION[e.b] ?? -1, x, z);
        break;
      case Ev.Objective:
        if (e.w > 0 && e.v >= e.w) this.emit(Q.objective, x, z);
        break;
      case Ev.Buff:
        if (e.a === BuffId.Aegis && !e.b && w.hero.classId === ClassId.Penitent) this.emit(Q.wardEnds, x, z);
        else if (e.a === BuffId.Shrine && e.b) this.emit(Q.shrine, x, z);
        break;
    }
  }
  private fromBoss(w: World, hazard: number): boolean {
    const owner = w.hazards.owner[hazard]!;
    return owner >= 0 && w.enemies.tier[owner] === Tier.Boss;
  }
  /** A standing bell strikes with one of the hero's areas. */
  private toll(e: GameEvent): void {
    const rule = tollRule(e);
    const strength = tollStrength(e);
    const [low, high] = TOLL_GAIN[rule]!;
    const [first, last] = TOLL_RATE[rule]!;
    this.emit(Q.bellToll, e.x, e.z, lerp(low, high, strength), first * (last / first) ** strength);
  }
  /** What is heard when an area goes off. */
  private blast(w: World, e: GameEvent): number {
    const h = w.hazards;
    if (e.b === HazardKind.MortarRed && this.fromBoss(w, e.a)) return Q.bossCinder;
    // The seals at the nails and the bands along the cords only warn, their blow is heard as one. A lane is a leg of his way.
    if (e.b === HazardKind.CoffinNail && h.damage[e.a] === 0) return -1;
    if (e.b === HazardKind.CoffinNail && !staysInWeb(w.director.boss, e.x, e.z, 0)) return Q.nailDeeper;
    if (e.b === HazardKind.Cord) return h.dur[e.a]! > 0 ? Q.run : -1;
    return HAZARD[e.b] ?? -1;
  }
  private scene(w: World, sounds: Scene, x: number, z: number): void {
    for (const [cue, after] of sounds) {
      if (after > 0) this.later(w, cue, x, z, after);
      else this.emit(cue, x, z);
    }
  }

  private land(w: World, e: GameEvent, cls: number): void {
    // The Last Nail is the one basic attack with a sound of its own: the ring of an evade that strikes, lower and fuller.
    if (e.a === Slot.Basic && e.b === NAIL.step) return this.emit(LAND[cls + Slot.Evade] ?? -1, e.x, e.z, 1.2, 0.8);
    const cue = LAND[cls + e.a] ?? -1;
    const tail = TAIL[cls + e.a] ?? -1;
    if (e.a !== Slot.Ultimate) {
      this.emit(cue, e.x, e.z);
      this.emit(tail, e.x, e.z, 1, 1, TAIL_DELAY);
    } else if (w.hero.classId === ClassId.Rimebinder) {
      this.emit(cue, e.x, e.z);
      this.later(w, tail, e.x, e.z, STORM_SECONDS);
    } else {
      // Three strokes of the bell, each larger and lower.
      this.emit(cue, e.x, e.z, 0.7 + 0.15 * Math.min(2, e.b), 1.12 - 0.08 * Math.min(3, e.b));
      if (e.b === 2) this.emit(tail, e.x, e.z, 1, 1, 0.4);
    }
  }

  private hit(w: World, e: GameEvent): void {
    if (e.flags & HitFlag.Dot || this.hits >= 3) return;
    const n = this.hits++;
    const delay = n * 0.036;
    const gain = n === 0 ? 1 : 0.7;
    const element = ELEMENT[e.b] ?? -1;
    const cue = e.flags & HitFlag.Blocked ? Q.stone : (MATERIAL[w.enemies.type[e.a]!] ?? -1);
    this.emit(cue, e.x, e.z, e.b === DamageType.Physical ? gain : gain * 0.6, 1, delay);
    this.emit(element, e.x, e.z, gain, 1, delay);
    if (e.flags & HitFlag.Crit) this.emit(Q.crit, e.x, e.z);
    if (e.flags & (HitFlag.Heavy | HitFlag.Overpower) && this.heavies++ === 0) this.emit(Q.heavy, e.x, e.z);
  }

  /** The chime belongs to the landing, not to the launch. */
  private drop(w: World, e: GameEvent): void {
    const l = w.loot;
    if (l.hidden[e.a]) return;
    const delay = Math.max(0, l.arc[e.a]! - l.t[e.a]!);
    if (e.w === LootKind.Item) this.emit(DROP[e.b] ?? DROP[Rarity.Common]!, e.x, e.z, 1, 1, delay);
    else if (e.w === LootKind.Gold) this.emit(Q.goldDrop, e.x, e.z, 1, 1, delay);
  }

  private contract({ a: kind, b: state, x, z, v }: GameEvent): void {
    // Over a hero who fell only the lid is heard: he has his own last sound.
    const lid = kind === ContractKind.Lid && (state === ContractState.Running || (state === ContractState.Lost && v === ContractEnd.HeroFell));
    if (lid) this.emit(Q.lid, x, z, CONTRACT_GAIN);
    else if (state === ContractState.Kept) {
      this.emit(Q.objective, x, z);
      if (kind === ContractKind.Grave) this.emit(Q.lid, x, z, CONTRACT_GAIN);
    } else if (state === ContractState.Lost) this.emit(Q.bellEnd, x, z);
  }

  /** The call of the ringers, and the last three seconds before the rope pulls. */
  private watchContract(w: World): void {
    if (!w.level.contract) return;
    if (!this.summoned && w.time >= SUMMONS.at) {
      this.summoned = true;
      this.emit(Q.bellToll, this.lx, this.lz, SUMMONS.gain, SUMMONS.rate);
    }
    const left = Math.ceil(w.contract.clock);
    if (left > 0 && left <= LAST_GAIN.length && left < this.ticks) this.emit(Q.bellLast, this.lx, this.lz, LAST_GAIN[left - 1], LAST_RATE[left - 1]);
    this.ticks = left;
  }

  private watchBoss(w: World): void {
    if (w.boss === this.boss) return;
    if (w.boss >= 0) {
      const x = w.enemies.x[w.boss]!;
      const z = w.enemies.z[w.boss]!;
      const type = w.enemies.type[w.boss]!;
      this.scene(w, SCENES[type]!.rise, x, z);
      this.later(w, VOICES[type]!.intro, x, z, 4.2);
      this.bossFell = this.wasBound = false;
    }
    this.boss = w.boss;
  }

  private watchHero(w: World, now: number): void {
    const life = w.hero.hp / Math.max(1, w.stats.maxHp);
    if (w.hero.dead || life >= 0.3 || now < this.nextHeartbeat) return;
    this.emit(Q.heartbeat, this.lx, this.lz, 1 - life);
    this.nextHeartbeat = now + 0.6 + life * 1.6;
  }

  /** Bell of the Dead: how many he had gathered a frame ago. */
  private gathered = 0;
  /** The last one he has room for is there: one high note tells him, while his eyes are in the fight. */
  private watchDead(w: World): void {
    const { gathered } = w.bells;
    if (gathered === BELL.dead.most && this.gathered < gathered) this.emit(Q.bellToll, w.hero.x, w.hero.z, ALL_THERE.gain, ALL_THERE.rate);
    this.gathered = gathered;
  }

  private watchEnemies(w: World, now: number): void {
    const p = w.enemies;
    let threat = 0;
    let speaker = -1;
    let seen = 0;
    for (let i = 0; i < p.cap; i++) {
      const s = p.state[i]!;
      if (p.life[i] !== Life.Alive || s < EnemyState.Chase || s >= EnemyState.Dying || p.type[i] === EnemyType.Puppet) continue;
      const dx = p.x[i]! - this.lx;
      const dz = p.z[i]! - this.lz;
      if (dx * dx + dz * dz > THREAT_RANGE * THREAT_RANGE) continue;
      threat += TIER_THREAT[p.tier[i]!] ?? 1;
      // Reservoir sampling: one fair pick without a list.
      if (this.rng.next() * ++seen < 1) speaker = i;
    }
    // A pack that wakes speaks at once, afterwards now and then.
    if (this.threat === 0 && threat > 0) this.nextVoice = Math.min(this.nextVoice, now + 0.15);
    this.threat = threat;
    if (speaker < 0 || now < this.nextVoice || this.bossFell) return;
    this.emit(VOICE[p.type[speaker]!] ?? -1, p.x[speaker]!, p.z[speaker]!);
    this.nextVoice = now + this.rng.range(1.6, 4.2) / (1 + threat * 0.06);
  }

  private rareSounds(mood: ZoneMood, now: number): void {
    const list = MOODS[mood].rare;
    if (mood !== this.rareMood) {
      this.rareMood = mood;
      for (let i = 0; i < list.length; i++) this.nextRare[i] = now + this.rng.range(0.3, 1) * list[i]!.every;
    }
    for (let i = 0; i < list.length; i++) {
      if (now < this.nextRare[i]!) continue;
      this.nextRare[i] = now + this.rng.range(0.6, 1.5) * list[i]!.every;
      this.emit(list[i]!.cue, this.lx + this.rng.range(-9, 9), this.lz - this.rng.range(2, 9), this.rng.range(0.6, 1));
    }
  }

  get info(): AudioInfo {
    return {
      state: this.closed ? 'closed' : !this.ctx || !this.touched ? 'locked' : this.running ? 'running' : 'paused',
      voices: this.policy.playing, peakVoices: this.policy.peak, started: this.policy.started, dropped: this.policy.dropped, stolen: this.policy.stolen,
      loops: this.music?.playing ?? 0, decodedMb: this.bank.bytes / 1e6, synthesized: this.bank.synthesized, threat: this.threat, section: this.music?.director.section ?? 0,
    };
  }

  dispose(): void {
    if (this.closed) return;
    this.closed = true;
    if (typeof window !== 'undefined' && !this.offline) {
      this.forgetGestures();
      document.removeEventListener('visibilitychange', this.refresh);
    }
    this.music?.dispose();
    for (const s of this.strips) {
      s.src?.stop();
      s.src?.disconnect();
      s.gain.disconnect();
      s.pan.disconnect();
    }
    this.strips = [];
    this.bank.close();
    if (this.ctx && !this.offline) void (this.ctx as AudioContext).close();
    this.world = null;
  }
}

export function createAudio(options: AudioOptions = {}): AudioEngine {
  return new Engine(options);
}
