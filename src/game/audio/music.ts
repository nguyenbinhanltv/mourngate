import type { ZoneMood } from '@/contracts/level';
import { clamp01 } from '../core/math';
import { BAR, CUES, cueIndex, LOOP_GUARD, MOODS } from './cues';

/** Loop buffers by cue index. The engine's bank implements it. */
export interface LoopSource {
  buffer(cue: number): AudioBuffer | null;
  /** Starts decoding; harmless when it is already loaded. */
  request(cue: number): void;
  release(cue: number): void;
}

/**
 * Makes the join of a loop exact. Lossy codecs decode the two ends of a period slightly differently, which ticks in dark
 * beds; the end is blended into the guard before loopStart, whose next sample is loopStart itself.
 */
export function closeLoop(b: AudioBuffer, period: number): void {
  const start = Math.round(LOOP_GUARD * b.sampleRate);
  const end = start + Math.round(period * b.sampleRate);
  const n = Math.floor(start * 0.75);
  for (let c = 0; c < b.numberOfChannels; c++) {
    const x = b.getChannelData(c);
    for (let i = 1; i <= n; i++) x[end - n + i - 1] = x[end - n + i - 1]! * (1 - i / n) + (x[start - n + i - 1]! * i) / n;
  }
}

export const Section = { Silence: 0, Calm: 1, Skirmish: 2, Battle: 3, Boss1: 4, Boss2: 5, Boss3: 6 } as const;
export type SectionT = (typeof Section)[keyof typeof Section];

export const SCORE = {
  /** Threat (awake enemies weighted by tier) that starts and keeps the two combat layers. */
  skirmish: { on: 2, off: 1 },
  battle: { on: 8, off: 5 },
  /** Seconds the threat must stay low before a layer leaves. */
  calmDown: 5,
  /** Rests before the calm music returns: after the boss, after the hero's death. */
  restBoss: 12,
  restDeath: 5,
  /** Rising layers enter on the half bar and are at full level on the beat; falling ones leave over a whole bar. */
  riseGrid: BAR / 2,
  riseFade: 0.35,
  fallFade: BAR,
  bedFade: 2.5,
  /** Loops nobody can hear are dropped from memory after this long. */
  keepSeconds: 30,
} as const;

/** Decides what should sound. No Web Audio in here, so tests can drive it. */
export class MusicDirector {
  section: SectionT = Section.Calm;
  private lowSince = -1;
  private restUntil = 0;
  private wasBoss = false;

  /** bossPhase -1 = no boss. Returns true when the section changed. */
  update(now: number, threat: number, bossPhase: number, heroDead: boolean): boolean {
    const before = this.section;
    if (heroDead) this.restUntil = Math.max(this.restUntil, now + SCORE.restDeath);
    else if (this.wasBoss && bossPhase < 0) this.restUntil = now + SCORE.restBoss;
    this.wasBoss = bossPhase >= 0 && !heroDead;
    if (now < this.restUntil) this.section = Section.Silence;
    else if (bossPhase >= 0) this.section = (Section.Boss1 + Math.min(2, bossPhase)) as SectionT;
    else this.section = this.field(now, threat);
    return this.section !== before;
  }

  private field(now: number, threat: number): SectionT {
    const at = this.section > Section.Battle || this.section === Section.Silence ? Section.Calm : this.section;
    const up = threat >= SCORE.battle.on ? Section.Battle : threat >= SCORE.skirmish.on ? Section.Skirmish : Section.Calm;
    if (up > at) {
      this.lowSince = -1;
      return up;
    }
    const stay = at === Section.Battle ? SCORE.battle.off : SCORE.skirmish.off;
    if (at === Section.Calm || threat >= stay) {
      this.lowSince = -1;
      return at;
    }
    if (this.lowSince < 0) this.lowSince = now;
    if (now - this.lowSince < SCORE.calmDown) return at;
    this.lowSince = -1;
    return (at - 1) as SectionT;
  }
}
/** First grid line at or after `now`, counted from `epoch`. */
export const nextOnGrid = (now: number, epoch: number, grid: number): number => epoch + Math.ceil((now - epoch) / grid - 1e-6) * grid;

const stem = (id: string): number => cueIndex(`music.${id}`);
const CALM: Readonly<Record<ZoneMood, number>> = { snow: stem('snow'), crypt: stem('crypt'), boss: stem('sanctum') };
const COMBAT = [stem('combat.low'), stem('combat.high')] as const;
const BOSS = [stem('boss.1'), stem('boss.2'), stem('boss.3')] as const;

/** Level of a stem in a section. The calm bed stays under the fight so that the key never drops out. */
export function stemLevel(cue: number, section: SectionT, mood: ZoneMood): number {
  if (section === Section.Silence) return 0;
  if (section >= Section.Boss1) return cue === BOSS[section - Section.Boss1] ? 1 : 0;
  if (cue === CALM[mood]) return section === Section.Calm ? 1 : section === Section.Skirmish ? 0.75 : 0.5;
  if (cue === COMBAT[0]) return section >= Section.Skirmish ? 1 : 0;
  if (cue === COMBAT[1]) return section === Section.Battle ? 1 : 0;
  return 0;
}
/** Stems that can be needed without warning in this place. */
const reachable = (cue: number, mood: ZoneMood): boolean => cue === CALM[mood] || (mood === 'boss' ? (BOSS as readonly number[]).includes(cue) : (COMBAT as readonly number[]).includes(cue));

/** One endless loop with a gain ramp that it can report at any time. */
class Track {
  private src: AudioBufferSourceNode | null = null;
  private readonly gain: GainNode;
  private from = 0;
  private to = 0;
  private t0 = 0;
  private t1 = 0;
  private quietSince = 0;
  private readonly level: number;
  private readonly period: number;

  constructor(private readonly ctx: BaseAudioContext, out: AudioNode, readonly cue: number) {
    const def = CUES[cue]!;
    this.level = 10 ** (def.volumeDb / 20);
    this.period = def.durationSec!;
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    this.gain.connect(out);
  }
  get playing(): boolean {
    return this.src !== null;
  }
  get target(): number {
    return this.to;
  }
  private valueAt(t: number): number {
    return this.from + (this.to - this.from) * clamp01((t - this.t0) / Math.max(1e-3, this.t1 - this.t0));
  }
  /** Ramps to `level` (0..1) between start and start + seconds. */
  fade(level: number, now: number, start: number, seconds: number): void {
    const to = level * this.level;
    if (to === this.to) return;
    const v = this.valueAt(now);
    const p = this.gain.gain;
    p.cancelScheduledValues(now);
    p.setValueAtTime(v, now);
    p.setValueAtTime(v, start);
    p.linearRampToValueAtTime(to, start + seconds);
    this.from = v;
    this.to = to;
    this.t0 = start;
    this.t1 = start + seconds;
  }
  /** Starts a wanted loop as soon as it is decoded and stops a silent one. `epoch` keeps all stems on one clock. */
  service(now: number, epoch: number, source: LoopSource, keep: boolean): void {
    if (this.to > 0 || this.src) this.quietSince = now;
    if (this.to > 0 && !this.src) {
      const buffer = source.buffer(this.cue);
      if (!buffer) {
        source.request(this.cue);
        return;
      }
      const at = Math.max(now + 0.02, Math.min(this.t0, now + 60));
      const src = this.ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      src.loopStart = LOOP_GUARD;
      src.loopEnd = LOOP_GUARD + this.period;
      src.connect(this.gain);
      src.start(at, LOOP_GUARD + ((((at - epoch) % this.period) + this.period) % this.period));
      this.src = src;
      // Decoded too late for its own ramp: a short fade instead of a jump into the middle.
      if (now > this.t0) {
        this.from = 0;
        this.t0 = at;
        this.t1 = at + 0.6;
        const p = this.gain.gain;
        p.cancelScheduledValues(now);
        p.setValueAtTime(0, now);
        p.setValueAtTime(0, at);
        p.linearRampToValueAtTime(this.to, this.t1);
      }
    } else if (this.to === 0 && this.src && now > this.t1 + 0.05) this.stop();
    else if (!keep && !this.src && now - this.quietSince > SCORE.keepSeconds) source.release(this.cue);
  }
  stop(): void {
    this.src?.stop();
    this.src?.disconnect();
    this.src = null;
  }
  dispose(): void {
    this.stop();
    this.gain.disconnect();
  }
}

/** Plays the score and the zone beds. Stems share one epoch and enter on the beat. */
export class Music {
  readonly director = new MusicDirector();
  private readonly stems: Track[];
  private readonly beds: Track[];
  private readonly bedMoods: readonly ZoneMood[] = ['snow', 'crypt', 'boss'];
  private epoch = -1;
  private mood: ZoneMood | null = null;

  constructor(ctx: BaseAudioContext, musicOut: AudioNode, bedOut: AudioNode, private readonly source: LoopSource) {
    this.stems = [...Object.values(CALM), ...COMBAT, ...BOSS].map((c) => new Track(ctx, musicOut, c));
    this.beds = this.bedMoods.map((m) => new Track(ctx, bedOut, MOODS[m].bed));
  }

  /** Per frame. inWorld false = title screen: calm score without a bed. */
  update(now: number, mood: ZoneMood, inWorld: boolean, threat: number, bossPhase: number, heroDead: boolean): void {
    const first = this.epoch < 0;
    if (first) this.epoch = now + 0.1;
    const changed = this.director.update(now, threat, bossPhase, heroDead);
    if (changed || first || mood !== this.mood) {
      this.mood = mood;
      for (let i = 0; i < this.stems.length; i++) {
        const s = this.stems[i]!;
        if (reachable(s.cue, mood)) this.source.request(s.cue);
        const level = stemLevel(s.cue, this.director.section, mood);
        const rising = level > 0 && s.target === 0;
        const beat = nextOnGrid(now + SCORE.riseFade + 0.05, this.epoch, rising ? SCORE.riseGrid : BAR);
        if (rising) s.fade(level, now, beat - SCORE.riseFade, SCORE.riseFade);
        else s.fade(level, now, this.director.section === Section.Silence ? now : beat, SCORE.fallFade);
      }
    }
    for (let i = 0; i < this.beds.length; i++) this.beds[i]!.fade(inWorld && this.bedMoods[i] === mood ? 1 : 0, now, now, SCORE.bedFade);
    for (let i = 0; i < this.stems.length; i++) this.stems[i]!.service(now, this.epoch, this.source, reachable(this.stems[i]!.cue, mood));
    for (let i = 0; i < this.beds.length; i++) this.beds[i]!.service(now, this.epoch, this.source, this.bedMoods[i] === mood);
  }

  get playing(): number {
    let n = 0;
    for (const t of this.stems) if (t.playing) n++;
    for (const t of this.beds) if (t.playing) n++;
    return n;
  }
  dispose(): void {
    for (const t of this.stems) t.dispose();
    for (const t of this.beds) t.dispose();
  }
}
