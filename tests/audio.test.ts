import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { type AudioManifest, validateAudioManifest } from '@/contracts/audio-manifest';
import { ATTACK, BAR, BREAK, CAST, CONTRACT_SOUNDS, CUES, cueIndex, DEATH, DROP, FALL_AFTER, HAZARD, LAND, LAST_RATE, LOOP_GUARD, MATERIAL, MAX_ATTACKS, MOODS, MUSIC_BARS, Q, REACTION, RISE_AFTER, SCENES, SUMMONS, SWING, TOLL_GAIN, TOLL_RATE, VOICE, VOICES, WINDUP } from '@/game/audio/cues';
import { createAudio, levelAt, panAt, VOICE_CAP, VoicePolicy } from '@/game/audio/engine';
import { MusicDirector, nextOnGrid, SCORE, Section, stemLevel } from '@/game/audio/music';
import { synthesize, synthRate } from '@/game/audio/synth';
import { FIXED_DT } from '@/game/core/constants';
import { Ev } from '@/game/core/events';
import { BellEnd, BellRule, ClassId, ContractBeat, ContractEnd, ContractKind, ContractState, DamageType, EnemyState, EnemyType, HazardKind, Slot, Tier, WaxBeat, WaxFlag, WaxState } from '@/game/core/ids';
import { BossMode, SCRIPTS, Web } from '@/game/sim/boss';
import { damageEnemy } from '@/game/sim/combat';
import { Source } from '@/game/sim/ledger';
import { stepWorld } from '@/game/sim/step';
import { pour } from '@/game/sim/wax';
import { createInput, type World } from '@/game/sim/world';
import { openYard } from '@/game/sim/yard';
import { BELL, ENEMIES, NIGHT, WRIGHT_AI } from '@/game/sim/tuning';
import { SFX_PROMPTS, VOICE_LINES } from '../scripts/audio-prompts';
import { decode, loudness, master, SR, wav } from '../scripts/bake-audio';
import { call, costOf, finish, hashOf, lineRequest, sfxRequest } from '../scripts/gen-elevenlabs';
import { arena, dummy } from './sim-arena';
import { nightWorld } from './sim-night';
import { circle, clearAdds, fight, hall, holdLife, slay } from './sim-hall';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const AUDIO = join(ROOT, 'public/assets/audio');
const manifest = JSON.parse(readFileSync(join(AUDIO, 'audio-manifest.json'), 'utf8')) as AudioManifest;
const id = (name: string): number => {
  const i = cueIndex(name);
  if (i < 0) throw new Error(`no cue ${name}`);
  return i;
};

describe('cue list', () => {
  it('names every sound the game can ask for', () => {
    expect(CUES.length).toBeGreaterThanOrEqual(70);
    expect(new Set(CUES.map((c) => c.id)).size).toBe(CUES.length);
    for (const i of [...SWING, ...MATERIAL, ...DROP, ...BREAK, ...REACTION, ...Object.values(Q), ...Object.values(MOODS).flatMap((m) => [m.step, m.bed, ...m.rare.map((r) => r.cue)])]) expect(CUES[i]).toBeDefined();
    // The puppet has no voice, and never falls.
    expect([VOICE[EnemyType.Puppet], DEATH[EnemyType.Puppet]]).toEqual([-1, -1]);
    for (const type of Object.keys(ENEMIES).map(Number)) {
      if (type === EnemyType.Puppet) continue;
      expect(CUES[DEATH[type]!]).toBeDefined();
      // The great enemies speak in lines at their phases, not in growls.
      if (!SCRIPTS[type]) expect(CUES[VOICE[type]!]).toBeDefined();
      else for (const scene of [SCENES[type]!.rise, SCENES[type]!.phase, [[DEATH[type]!, 0] as const], SCENES[type]!.fall]) for (const [cue] of scene) expect(CUES[cue]?.category, `${type}`).toBe('boss');
      for (const a of ENEMIES[type]!.attacks.keys()) {
        expect(CUES[WINDUP[type * MAX_ATTACKS + a]!], `${type} attack ${a} wind-up`).toBeDefined();
        expect(CUES[ATTACK[type * MAX_ATTACKS + a]!], `${type} attack ${a}`).toBeDefined();
      }
    }
  });
  it('bursts the lid of Wystan at a change of phase when his clip does', () => {
    const { clips } = JSON.parse(readFileSync(join(ROOT, 'public/assets/characters/wright/anim-events.json'), 'utf8')) as { clips: { roar: { events: { type: string; t: number; id: string }[] } } };
    const cues = clips.roar.events.filter((e) => e.type === 'sfx_cue');
    const { phase } = SCENES[EnemyType.Wright]!;
    expect(phase.map(([cue]) => CUES[cue]!.id)).toEqual(cues.map((e) => e.id));
    phase.forEach(([, after], n) => expect(Math.abs(after - cues[n]!.t * WRIGHT_AI.changeSeconds), cues[n]!.id).toBeLessThan(0.06));
  });
  it('lets a great enemy speak only in his own voice, and only what is recorded', () => {
    for (const [type, lines] of Object.entries(VOICES)) {
      for (const [name, cue] of Object.entries(lines)) if (cue >= 0) expect(CUES[cue]!.id).toBe(`voice.${ENEMIES[Number(type)]!.id}.${name}`);
    }
    const { bound, ...osmund } = VOICES[EnemyType.Boss]!;
    expect(bound).toBe(-1);
    expect(Math.min(...Object.values(osmund))).toBeGreaterThanOrEqual(0);
  });
  it('gives every skill of both classes a cast or an impact', () => {
    for (const cls of [ClassId.Penitent, ClassId.Rimebinder]) {
      for (const slot of [Slot.Basic, Slot.Core, Slot.Tactical, Slot.Guard, Slot.Ultimate, Slot.Swap]) {
        // The greatsword combo has its own table.
        if (cls === ClassId.Penitent && slot === Slot.Basic) continue;
        expect(Math.max(CAST[cls * 8 + slot]!, LAND[cls * 8 + slot]!), `class ${cls} slot ${slot}`).toBeGreaterThanOrEqual(0);
      }
    }
  });
  it('sounds every area that goes off without the blow of a weapon', () => {
    for (const kind of [HazardKind.MortarRed, HazardKind.RingRed, HazardKind.VolatileOrb, HazardKind.FrostBomb, HazardKind.LightningMark, HazardKind.BellToll]) {
      expect(CUES[HAZARD[kind]!], `hazard ${kind}`).toBeDefined();
    }
  });
  it('finds interface cues with and without their prefix', () => {
    expect(cueIndex('open')).toBe(id('ui.open'));
    expect(cueIndex('no such sound')).toBe(-1);
  });
  it('has a prompt or a line for everything except the score', () => {
    for (const c of CUES) expect(c.category === 'music' || !!SFX_PROMPTS[c.id] || !!VOICE_LINES[c.id], c.id).toBe(true);
    for (const k of [...Object.keys(SFX_PROMPTS), ...Object.keys(VOICE_LINES)]) id(k);
  });
});

describe('shipped files', () => {
  it('match the manifest and cues.ts', () => {
    expect(validateAudioManifest(manifest)).toEqual([]);
    expect(manifest.cues.map((c) => c.id)).toEqual(CUES.map((c) => c.id));
    for (const [i, c] of manifest.cues.entries()) {
      expect(c.files.length, c.id).toBe(CUES[i]!.variations);
      expect(c.volumeDb, `${c.id}: run bake-audio.ts --manifest`).toBe(CUES[i]!.volumeDb);
      for (const f of c.files) expect(existsSync(join(AUDIO, f)), f).toBe(true);
    }
  });
  it('stay under 6 MB without leftovers', () => {
    const used = new Set(manifest.cues.flatMap((c) => c.files));
    const files = readdirSync(AUDIO).filter((f) => f.endsWith('.ogg'));
    expect(files.filter((f) => !used.has(f))).toEqual([]);
    expect(files.reduce((a, f) => a + statSync(join(AUDIO, f)).size, 0)).toBeLessThan(6_000_000);
  });
  it('keep frequent sounds varied and stems on one clock', () => {
    for (const name of ['impact.flesh', 'impact.bone', 'step.snow', 'step.stone', 'hero.swing1']) expect(CUES[id(name)]!.variations).toBeGreaterThanOrEqual(2);
    for (const c of CUES) if (c.loop && c.category === 'music') expect(c.durationSec).toBe(BAR * MUSIC_BARS);
  });
});

describe('voice policy', () => {
  const flesh = id('impact.flesh');
  const def = CUES[flesh]!;
  it('thins out twenty hits in 100 ms', () => {
    const p = new VoicePolicy();
    const starts: number[] = [];
    for (let k = 0; k < 20; k++) {
      const t = 1 + k * 0.005;
      if (p.request(flesh, t, t, 0.5, def.priority) >= 0) starts.push(t);
    }
    expect(starts.length).toBeGreaterThan(0);
    expect(p.playing).toBeLessThanOrEqual(def.maxConcurrent);
    for (let k = 1; k < starts.length; k++) expect(starts[k]! - starts[k - 1]!).toBeGreaterThanOrEqual(def.cooldownMs / 1000 - 1e-9);
  });
  it('waits until a stolen voice is silent, so that a cue never sounds more often than its limit', () => {
    const p = new VoicePolicy();
    const sounding: { from: number; to: number; strip: number }[] = [];
    let stolen = 0;
    for (let k = 0; k < 200; k++) {
      const t = 1 + k * 0.005;
      for (let i = 0; i < p.state.length; i++) p.finished(i, t);
      const strip = p.request(flesh, t, t, 0.5, def.priority);
      if (strip < 0) continue;
      if (p.victim >= 0) {
        stolen++;
        sounding.findLast((s) => s.strip === p.victim)!.to = p.startAt;
      }
      expect(p.startAt).toBeGreaterThanOrEqual(t);
      expect(p.startAt - t).toBeLessThan(0.01);
      sounding.push({ from: p.startAt, to: p.startAt + 0.5, strip });
    }
    expect(stolen).toBeGreaterThan(5);
    expect(Math.max(...sounding.map((s) => sounding.filter((o) => o.from <= s.from && o.to > s.from).length))).toBe(def.maxConcurrent);
  });
  it('never plays more than the cap and lets important sounds in', () => {
    const p = new VoicePolicy();
    let t = 0;
    for (let round = 0; round < 12; round++) for (let c = 0; c < CUES.length; c++) if (CUES[c]!.priority < 60) p.request(c, (t += 0.001), t, 100, CUES[c]!.priority);
    expect(p.playing).toBe(VOICE_CAP);
    expect(p.peak).toBe(VOICE_CAP);
    const slam = id('boss.slam');
    for (let i = 0; i < p.state.length; i++) if (p.finished(i, t + 0.07)) expect(p.state[i]).toBe(0);
    t += 0.07;
    const strip = p.request(slam, t, t, 1, 100);
    expect(strip).toBeGreaterThanOrEqual(0);
    expect(p.victim).toBeGreaterThanOrEqual(0);
    expect(p.playing).toBe(VOICE_CAP);
    expect(p.request(id('ui.hover'), t, t, 1, -100)).toBe(-1);
  });
  it('frees its strips', () => {
    const p = new VoicePolicy();
    const i = p.request(flesh, 0, 0, 0.5, 10);
    expect(p.finished(i, 0.49)).toBe(false);
    expect(p.finished(i, 0.5)).toBe(true);
    expect(p.finished(i, 0.5)).toBe(false);
    expect(p.playing).toBe(0);
  });
  it('hears the world from above', () => {
    expect(panAt(-20)).toBe(-panAt(20));
    expect(panAt(4)).toBeGreaterThan(0);
    expect(panAt(100)).toBeLessThan(1);
    expect(levelAt(2, 1)).toBe(1);
    expect(levelAt(9, 0)).toBeGreaterThan(0.7);
    expect(levelAt(30, 0)).toBeLessThan(0.25);
  });
});

describe('score', () => {
  it('climbs with the threat and calms down slowly', () => {
    const d = new MusicDirector();
    d.update(0, 0, -1, false);
    expect(d.section).toBe(Section.Calm);
    d.update(1, 3, -1, false);
    expect(d.section).toBe(Section.Skirmish);
    d.update(2, 12, -1, false);
    expect(d.section).toBe(Section.Battle);
    d.update(3, 0, -1, false);
    d.update(3 + SCORE.calmDown - 0.1, 0, -1, false);
    expect(d.section).toBe(Section.Battle);
    d.update(3 + SCORE.calmDown, 0, -1, false);
    expect(d.section).toBe(Section.Skirmish);
  });
  it('follows the boss, rests after it and after a death', () => {
    const d = new MusicDirector();
    for (const [phase, section] of [[0, Section.Boss1], [1, Section.Boss2], [2, Section.Boss3]] as const) {
      d.update(phase, 20, phase, false);
      expect(d.section).toBe(section);
    }
    d.update(4, 0, -1, false);
    expect(d.section).toBe(Section.Silence);
    d.update(4 + SCORE.restBoss, 0, -1, false);
    expect(d.section).toBe(Section.Calm);
    d.update(30, 9, 0, true);
    expect(d.section).toBe(Section.Silence);
  });
  it('changes on the beat grid', () => {
    expect(nextOnGrid(10, 1, BAR)).toBe(10);
    expect(nextOnGrid(10.01, 1, BAR)).toBeCloseTo(13);
    expect(nextOnGrid(1, 1, BAR)).toBe(1);
  });
  it('always has something to play except in silence', () => {
    const stems = CUES.map((c, i) => (c.category === 'music' && c.loop ? i : -1)).filter((i) => i >= 0);
    for (const mood of ['snow', 'crypt', 'boss'] as const) {
      for (const s of Object.values(Section)) {
        const sum = stems.reduce((a, c) => a + stemLevel(c, s, mood), 0);
        if (s === Section.Silence) expect(sum).toBe(0);
        else expect(sum).toBeGreaterThan(0);
      }
    }
  });
});

describe('runtime synthesis', () => {
  it('covers every cue with a finite sound', () => {
    for (const c of CUES) {
      const rate = synthRate(c, 12000);
      const x = synthesize(c, 0, rate);
      let peak = 0;
      for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]!));
      expect(peak, c.id).toBeGreaterThan(0.05);
      expect(peak, c.id).toBeLessThanOrEqual(1);
      if (c.loop) {
        const guard = Math.round(LOOP_GUARD * rate);
        expect(x.length).toBe(Math.round(c.durationSec! * rate) + 2 * guard);
        expect(Math.abs(x[guard]! - x[guard + Math.round(c.durationSec! * rate)]!), c.id).toBeLessThan(1e-3);
      }
    }
    // A second on a free machine; the default limit is too tight when other jobs share it.
  }, 30_000);
});

describe('engine without a sound card', () => {
  it('can be made, driven and thrown away before any gesture', () => {
    const audio = createAudio({ manifest });
    audio.setMix({ master: 1, sfx: 1, music: 1, ambience: 1, muted: false });
    audio.play('ui.open');
    audio.onEvents(null, { x: 0, z: 0 });
    expect(audio.info).toMatchObject({ state: 'locked', voices: 0, started: 0 });
    audio.dispose();
    audio.dispose();
    expect(audio.info.state).toBe('closed');
  });

  it('plays without sound where no context can be made, and tries again', () => {
    let tries = 0;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.stubGlobal('AudioContext', class { constructor() { tries++; throw new Error('no device'); } });
    const audio = createAudio({ manifest });
    audio.prepare();
    audio.unlock();
    audio.play('ui.open');
    audio.onEvents(null, { x: 0, z: 0 });
    expect([tries, warn.mock.calls.length, audio.info.state]).toEqual([2, 2, 'locked']);
    audio.dispose();
    warn.mockRestore();
    vi.unstubAllGlobals();
  });

  it('is ready but silent until the first gesture', () => {
    let made = 0;
    let state = 'running';
    const node = (): object => new Proxy({}, { get: (_, k) => (k === 'connect' ? (to: object) => to : k === 'disconnect' ? () => undefined : { value: 0, setValueAtTime() {}, setTargetAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {} }), set: () => true });
    vi.stubGlobal('document', { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} });
    vi.stubGlobal('AudioContext', class {
      currentTime = 0;
      destination = {};
      createGain = node;
      createStereoPanner = node;
      createDynamicsCompressor = node;
      createWaveShaper = node;
      createBiquadFilter = node;
      constructor() { made++; }
      get state(): string { return state; }
      suspend(): Promise<void> { state = 'suspended'; return Promise.resolve(); }
      resume(): Promise<void> { state = 'running'; return Promise.resolve(); }
      close(): Promise<void> { return Promise.resolve(); }
    });
    const audio = createAudio({ manifest });
    audio.prepare();
    audio.prepare();
    // The settings are read while the title is up: that must not start it either.
    audio.setMix({ master: 1, sfx: 1, music: 1, ambience: 1, muted: false });
    audio.play('ui.open');
    expect([made, state, audio.info.state, audio.info.started]).toEqual([1, 'suspended', 'locked', 0]);
    audio.unlock();
    expect([made, state, audio.info.state]).toEqual([1, 'running', 'running']);
    audio.dispose();
    vi.unstubAllGlobals();
  });
});

/** Drives the real engine with an audio context that only writes down which cue starts when. */
interface Knob { value: number; lowest: number }
interface Note { buffer: unknown; at: number; rate: number; path: Knob[] }
const recorder = async (): Promise<{ audio: ReturnType<typeof createAudio>; notes: (cue: number) => Note[]; heard: (cue: number) => number[]; forget: () => void; play: (w: World, seconds: number, step?: () => void) => Promise<void> }> => {
  const starts: Note[] = [];
  /** Jumps where the real one glides: what counts is how loud a path is, and how far it was ever turned down. */
  const param = (value = 0): Knob & object => {
    const set = (v: number): void => { p.value = v; p.lowest = Math.min(p.lowest, v); };
    const p = { value, lowest: 1, setValueAtTime: set, setTargetAtTime: set, linearRampToValueAtTime() {}, cancelScheduledValues() {} };
    return p;
  };
  interface Node { gain: Knob; next: Node | null }
  const node = (): object => {
    const n = {
      gain: param(1), pan: param(), threshold: param(), knee: param(), ratio: param(), attack: param(), release: param(), frequency: param(), playbackRate: { value: 1 }, buffer: null as unknown, next: null as Node | null,
      connect(to: Node) { n.next = to; return to; }, disconnect() {}, stop() {},
      start(at: number) {
        const path: Knob[] = [];
        for (let to = n.next; to?.gain; to = to.next) path.push(to.gain);
        starts.push({ buffer: n.buffer, at, rate: n.playbackRate.value, path });
      },
    };
    return n;
  };
  const ctx = { currentTime: 0, destination: {}, createGain: node, createStereoPanner: node, createDynamicsCompressor: node, createWaveShaper: node, createBiquadFilter: node, createBufferSource: node };
  vi.stubGlobal('AudioBuffer', class {
    readonly data: Float32Array;
    readonly duration: number;
    constructor(readonly o: { length: number; numberOfChannels: number; sampleRate: number }) { this.data = new Float32Array(o.length); this.duration = o.length / o.sampleRate; }
    get length(): number { return this.o.length; }
    get numberOfChannels(): number { return this.o.numberOfChannels; }
    getChannelData(): Float32Array { return this.data; }
  });
  const audio = createAudio({ manifest: { ...manifest, cues: [] }, context: () => ctx as unknown as BaseAudioContext });
  audio.setMix({ master: 1, sfx: 1, music: 1, ambience: 1, muted: false });
  audio.unlock();
  await audio.warmup(ClassId.Penitent, true);
  const { bank } = audio as unknown as { bank: { buffers: (unknown[] | null)[] } };
  const notes = (cue: number): Note[] => starts.filter((s) => bank.buffers[cue]?.includes(s.buffer));
  return {
    audio,
    notes,
    heard: (cue) => notes(cue).map((s) => s.at),
    forget: () => void (starts.length = 0),
    play: async (w, seconds, step) => {
      for (let i = 0; i < Math.round(seconds * 60); i++) {
        ctx.currentTime += 1 / 60;
        if (step) step();
        else w.time += 1 / 60;
        audio.onEvents(w, { x: 0, z: 0 });
        w.events.clear();
        // Lines of the boss are loaded on demand, between two frames.
        await new Promise(setImmediate);
      }
    },
  };
};

describe('light hits', () => {
  it('keep their gap, their variety and their pitch in a dense fight', async () => {
    const { audio, notes, play } = await recorder();
    const w = arena();
    const foes = Array.from({ length: 20 }, (_, k) => dummy(w, Math.sin(k) * 2, Math.cos(k) * 2));
    const flesh = id('impact.flesh');
    // A cleave through three bodies in every other frame: its blows are staggered and overlap with those of the next one.
    for (let frame = 0; frame < 240; frame++) {
      if (frame % 2 === 0) for (let k = 0; k < 3; k++) w.events.push(Ev.EnemyHit, foes[(frame + k) % 20]!, DamageType.Physical, 0, 0, 0, 1, 20, 0, 0);
      await play(w, 1 / 60);
    }
    const heard = notes(flesh).sort((a, b) => a.at - b.at);
    expect(heard.length).toBeGreaterThan(20);
    for (let k = 1; k < heard.length; k++) {
      expect(heard[k]!.at - heard[k - 1]!.at, `hit ${k}`).toBeGreaterThanOrEqual(0.024 - 1e-9);
      expect(heard[k]!.buffer === heard[k - 1]!.buffer, `hit ${k} repeats the one before`).toBe(false);
    }
    const pitch = Math.max(...heard.map((n) => Math.abs(n.rate - 1)));
    expect(pitch).toBeLessThanOrEqual(0.065);
    expect(pitch).toBeGreaterThan(0.05);
    audio.dispose();
  }, 30_000);
});

describe('warnings', () => {
  it('are louder than any common blow, and the crowd steps back for them', async () => {
    const { audio, notes, play } = await recorder();
    const w = arena();
    const loudness = (n: Note): number => n.path.reduce((g, k) => g * k.value, 1);
    const last = (cue: number): Note => notes(cue).at(-1)!;
    const crowd = ['impact.flesh', 'impact.heavy', 'enemy.husk.attack', 'enemy.hauler.attack', 'enemy.oathbound.attack'].map(id);
    for (const cue of crowd) {
      audio.play(CUES[cue]!.id, 0, 0);
      await play(w, 0.1);
    }
    const blows = crowd.map(last);
    const loudest = Math.max(...blows.map(loudness));
    for (const cue of [Q.warn, Q.warnBoss]) {
      const { path } = blows[0]!;
      for (const k of path) k.lowest = 1;
      audio.play(CUES[cue]!.id, 0, 0);
      await play(w, 0.5);
      const warning = last(cue);
      expect(loudness(warning), CUES[cue]!.id).toBeGreaterThanOrEqual(loudest);
      expect(Math.min(...path.filter((k) => !warning.path.includes(k)).map((k) => k.lowest)), 'the crowd').toBeLessThan(0.7);
      expect(warning.path.slice(1).every((k) => k.lowest >= 1), 'the warning itself').toBe(true);
    }
    audio.dispose();
  }, 30_000);
});

describe('the wax of the undervaults', () => {
  const waxed = (): World => arena({ wax: [[-20, -20, 20, 20]] });
  const loudness = (n: Note): number => n.path.reduce((g, k) => g * k.value, 1);

  it('is loaded only where it lies', async () => {
    const mine = CUES.flatMap((c, i) => (c.group === 'wax' ? [i] : []));
    for (const [w, there] of [[arena(), 0], [waxed(), mine.length]] as const) {
      const { audio, play } = await recorder();
      const { bank } = audio as unknown as { bank: { buffers: (unknown[] | null)[] } };
      await play(w, 0.5);
      expect(mine.filter((i) => bank.buffers[i]).length).toBe(there);
      audio.dispose();
    }
    // Everything else that can be heard in a fight is there from the start.
    for (const t of [MATERIAL, DEATH, VOICE]) for (const [type, cue] of t.entries()) if (cue >= 0 && CUES[cue]!.group === 'wax') expect([EnemyType.Taperling, EnemyType.Clot]).toContain(type);
  }, 30_000);

  it('tells of a heap that rises out of sight, louder than what fights at his feet, and then the heap breathes', async () => {
    const { audio, notes, heard, play } = await recorder();
    const w = waxed();
    // A strip is given away again, so each is measured while it sounds.
    let near = 0;
    for (const cue of ['impact.flesh', 'impact.tallow', 'enemy.taperling.attack', 'enemy.clot.windup']) {
      audio.play(cue, 0, 0);
      await play(w, 0.1);
      near = Math.max(near, loudness(notes(id(cue)).at(-1)!));
    }
    // Twelve metres are past the edge of the picture on every side.
    w.events.push(Ev.Wax, WaxBeat.Merge, 1, 12, 0, 0, 0, 1, 3, 0);
    await play(w, 0.1);
    expect(notes(id('wax.merge'))).toHaveLength(1);
    expect(loudness(notes(id('wax.merge'))[0]!)).toBeGreaterThan(near);
    await play(w, 1.2);
    expect(heard(id('wax.rise'))[0]! - heard(id('wax.merge'))[0]!).toBeCloseTo(RISE_AFTER, 1);
    audio.dispose();
  }, 30_000);

  it('sounds when the hero changes it, and is silent when it changes by itself', async () => {
    const { audio, heard, play } = await recorder();
    const w = waxed();
    const beats = [[WaxBeat.Off, 'wax.shatter'], [WaxBeat.Soft, 'wax.thaw'], [WaxBeat.Set, 'wax.set'], [WaxBeat.Out, 'wax.out']] as const;
    for (const flags of [0, WaxFlag.Poured, WaxFlag.ByHero]) {
      for (const [beat, name] of beats) {
        w.events.push(Ev.Wax, beat, 1, 1, 0, 0, 0, 1, 0, flags);
        await play(w, 0.3);
        expect(heard(id(name)).length, `${name} ${flags}`).toBe(flags === WaxFlag.ByHero ? 1 : 0);
      }
    }
    audio.dispose();
  }, 30_000);

  it('changes the step of the hero where it is soft, and there only', async () => {
    const { audio, heard, play } = await recorder();
    const w = waxed();
    pour(w, 0, 0, 2, 60);
    pour(w, 8, 0, 2, 60, 0, WaxState.Set);
    for (const x of [0, 8, 4]) {
      w.events.push(Ev.Footstep, 0, 0, x, 0, 0, 0, 0, 0, 0);
      await play(w, 0.3);
    }
    expect([heard(Q.stepWax).length, heard(MOODS.crypt.step).length + heard(MOODS.snow.step).length + heard(MOODS.boss.step).length]).toEqual([1, 2]);
    audio.dispose();
  }, 30_000);
});

describe('the puppet of the practice yard', () => {
  it('is no elite and no threat to the ear: nothing warns of it, and the music stays calm', async () => {
    const { audio, heard, play } = await recorder();
    const w = arena({ ai: true });
    openYard(w);
    const i = w.enemies.type.indexOf(EnemyType.Puppet);
    expect(w.enemies.tier[i]).toBe(Tier.Elite);
    for (let k = 0; k < 6; k++) {
      damageEnemy(w, i, 50, DamageType.Physical, 0, 1, 0, 0, 0);
      await play(w, 0.5, () => stepWorld(w, createInput(), 1 / 60));
    }
    expect(w.enemies.state[i]).not.toBe(EnemyState.Idle);
    expect([heard(Q.elite), audio.info.threat, audio.info.section]).toEqual([[], 0, Section.Calm]);
    expect(heard(id('impact.flesh')).length).toBeGreaterThan(0);
    audio.dispose();
  }, 30_000);
});

describe('a standing bell', () => {
  it('has its own note for every rule, taps out the last seconds and is caught at the end', async () => {
    const { audio, notes, forget, play } = await recorder();
    const w = arena();
    const say = async (type: number, b: number, v: number, flags = 0, last: number = DamageType.Holy): Promise<void> => {
      w.events.push(type as typeof Ev.BellRung, 0, b, w.hero.x, w.hero.z, 0, 0, v, last, flags);
      await play(w, 1);
    };
    await say(Ev.BellRung, BellRule.Far, 1.1);
    expect(notes(Q.bellWake)).toHaveLength(1);
    // With all of the dead, and across the water as weak as they come.
    for (let rule = 0; rule < TOLL_RATE.length; rule++) await say(Ev.HazardFire, HazardKind.HeroPillar, 3, Source.Bell + rule, BELL.dead.most);
    const tolls = notes(Q.bellToll);
    expect(tolls).toHaveLength(TOLL_RATE.length);
    tolls.forEach((n, rule) => expect(Math.abs(n.rate / TOLL_RATE[rule]![rule === BellRule.Far ? 0 : 1] - 1), `rule ${rule}`).toBeLessThan(0.013));
    expect(notes(HAZARD[HazardKind.HeroPillar]!), 'the common blast').toHaveLength(0);
    for (const left of [3, 2, 1]) await say(Ev.BellFade, 0, left);
    const taps = notes(Q.bellLast).map((n) => n.rate);
    expect(taps).toEqual([...taps].sort((a, b) => b - a));
    expect(new Set(taps).size).toBe(3);
    const loud = notes(Q.bellLast).map((n) => n.path[0]!.value);
    expect(loud).toEqual([...loud].sort((a, b) => a - b));
    await say(Ev.BellOver, 0, BellEnd.HeroFell);
    expect(notes(Q.bellEnd)).toHaveLength(0);
    await say(Ev.BellOver, 0, BellEnd.RanOut);
    expect(notes(Q.bellEnd)).toHaveLength(1);
    forget();
    await say(Ev.BellPaid, 0, 0);
    expect(notes(Q.objective)).toHaveLength(1);
    audio.dispose();
  }, 30_000);

  it('grows deeper and louder with each of the dead that is let go, and with every metre between two blows', async () => {
    const { audio, notes, forget, play } = await recorder();
    const w = arena();
    const { x, z } = w.hero;
    const toll = async (rule: number, aside: number, strength: number): Promise<{ rate: number; loud: number }> => {
      forget();
      w.events.push(Ev.HazardFire, 0, HazardKind.HeroPillar, x + aside, z, 0, 0, 3, strength, Source.Bell + rule);
      // Shorter than the sound, or another one may take over its strip.
      await play(w, 0.3);
      const heard = notes(Q.bellToll);
      expect(heard).toHaveLength(1);
      // Its own gain: what lies behind it is turned down now and then by other sounds.
      return { rate: heard[0]!.rate, loud: heard[0]!.path[0]!.value };
    };
    const dead = [];
    for (let n = 1; n <= BELL.dead.most; n++) dead.push(await toll(BellRule.Dead, 0, n));
    for (let k = 1; k < dead.length; k++) {
      expect(dead[k]!.rate, `${k + 1} dead`).toBeLessThan(dead[k - 1]!.rate);
      expect(dead[k]!.loud, `${k + 1} dead`).toBeGreaterThan(dead[k - 1]!.loud);
    }
    expect(dead.at(-1)!.loud / dead[0]!.loud).toBeCloseTo(TOLL_GAIN[BellRule.Dead][1] / TOLL_GAIN[BellRule.Dead][0], 1);
    const close = await toll(BellRule.Far, 2, BELL.far.least * 100), across = await toll(BellRule.Far, 10, 100);
    expect(across.loud, 'the farther apart the louder, wherever he stands').toBeGreaterThan(close.loud);
    expect(across.rate).toBeLessThan(close.rate);
    audio.dispose();
  }, 30_000);

  it('says with one high note that all of the dead are gathered', async () => {
    const { audio, notes, forget, play } = await recorder();
    const w = arena();
    const heard = async (dead: number): Promise<number> => {
      forget();
      w.bells.gathered = dead;
      await play(w, 0.3);
      return notes(Q.bellToll).length;
    };
    const { most } = BELL.dead;
    expect(await heard(most - 1)).toBe(0);
    expect(await heard(most)).toBe(1);
    expect(notes(Q.bellToll)[0]!.rate, 'higher than every toll').toBeGreaterThan(Math.max(...TOLL_RATE.flat()) * 1.05);
    expect(await heard(most), 'however long he holds them back').toBe(0);
    audio.dispose();
  }, 30_000);
});

describe('a contract', () => {
  it('calls once from afar, and has its own sound for each turn', async () => {
    const { audio, notes, forget, play } = await recorder();
    const w = arena({ contract: { kind: ContractKind.Rope, x: 0, z: 0, rotY: 0, seed: 0.4, gifts: [0, 0, 0], every: 1, bell: -1 } });
    await play(w, SUMMONS.at - 0.5);
    expect(notes(Q.bellToll)).toHaveLength(0);
    await play(w, 2);
    expect(notes(Q.bellToll).map((n) => +n.rate.toFixed(1))).toEqual([SUMMONS.rate]);
    // Somebody comes back to a level that has called already.
    await play(arena(), 0.1);
    await play(w, 1);
    expect(notes(Q.bellToll)).toHaveLength(1);

    const { Nail, Fall, Rise, Silent } = ContractBeat;
    const { Lid, Toll } = ContractKind;
    const { Running, Kept, Lost } = ContractState;
    const heard = async (type: number, a: number, b: number, v = 0): Promise<string[]> => {
      forget();
      w.events.push(type as typeof Ev.Contract, a, b, 0, 0, 0, 0, v);
      await play(w, 1);
      return Object.entries(Q).filter(([, cue]) => notes(cue).length > 0).map(([name]) => name);
    };
    const { ContractBeat: Beat, Contract } = Ev;
    expect(await heard(Beat, Nail, 1)).toEqual(['nail']);
    expect(await heard(Beat, Fall, 1)).toEqual(['reel']);
    expect(await heard(Beat, Rise, 1)).toEqual(['pull']);
    expect(await heard(Beat, Silent, 0)).toEqual([]);
    expect(await heard(Contract, Lid, Running)).toEqual(['lid']);
    expect(await heard(Contract, Lid, Lost, ContractEnd.HeroFell), 'he has his own last sound').toEqual(['lid']);
    expect(await heard(Contract, Lid, Lost, ContractEnd.GreatEnemy)).toEqual(['bellEnd']);
    expect(await heard(Contract, Toll, Running), 'the bell itself').toEqual([]);
    expect(await heard(Contract, Toll, Kept)).toEqual(['objective']);
    audio.dispose();
  }, 30_000);

  it('taps out the last three seconds before the rope pulls, and stops when it is over', async () => {
    const { audio, notes, forget, play } = await recorder();
    const w = arena({ contract: { kind: ContractKind.Rope, x: 0, z: 0, rotY: 0, seed: 0.4, gifts: [0, 0, 0], every: 1, bell: -1 } });
    const c = w.contract;
    const pull = (from: number, to: number): Promise<void> => {
      c.clock = from;
      return play(w, from - to, () => {
        c.clock = Math.max(0, c.clock - 1 / 60);
        w.time += 1 / 60;
      });
    };
    await pull(6, 0);
    const taps = notes(Q.bellLast);
    expect(taps.map((n) => +n.rate.toFixed(2))).toEqual([...LAST_RATE].reverse());
    taps.slice(1).forEach((n, k) => expect(n.at - taps[k]!.at).toBeCloseTo(1, 1));
    forget();
    await pull(6, 2.5);
    c.clock = 0;
    await play(w, 1);
    expect(notes(Q.bellLast), 'they lie before the clock has run out').toHaveLength(1);
    audio.dispose();
  }, 30_000);

  it('borrows its sounds from the Coffinwright before anybody has seen his yard', () => {
    for (const kind of Object.values(ContractKind)) for (const cue of CONTRACT_SOUNDS[kind]!) expect(CUES[cue]!.group, CUES[cue]!.id).toBe('boss');
    expect(CONTRACT_SOUNDS).toHaveLength(Object.keys(ContractKind).length);
  });
});

describe('the bell of the night', () => {
  it('is heard once from afar, comes down in three strokes, and nobody speaks of a defeat', async () => {
    const { audio, notes, heard, forget, play } = await recorder();
    const w = nightWorld(ClassId.Penitent, 1);
    const input = createInput();
    const step = (): void => stepWorld(w, input, FIXED_DT);
    const night = w.director.night!;
    night.pack = NIGHT.packs.length;
    night.t = NIGHT.hint - 0.1;
    await play(w, 3, step);
    const far = notes(Q.bellWake);
    expect(far).toHaveLength(1);
    const hint = { rate: far[0]!.rate, loud: far[0]!.path[0]!.value };
    forget();
    night.t = NIGHT.bell - 0.1;
    await play(w, NIGHT.over, step);
    const strokes = notes(Q.bellWake);
    expect(strokes.map((s) => +(s.at - strokes[0]!.at).toFixed(1))).toEqual([0, NIGHT.apart, NIGHT.apart * 2].map((t) => +t.toFixed(1)));
    const loud = strokes.map((s) => s.path[0]!.value);
    expect(loud).toEqual([...loud].sort((a, b) => a - b));
    expect(loud[0]).toBeGreaterThan(hint.loud * 1.5);
    const rates = strokes.map((s) => s.rate);
    expect(rates).toEqual([...rates].sort((a, b) => b - a));
    expect(rates[2], 'from afar it was the last of them').toBe(hint.rate);
    // He falls after the third, and that is all.
    expect(heard(Q.heroDeath)).toHaveLength(1);
    expect(heard(Q.heroDeath)[0]! - strokes[2]!.at).toBeCloseTo(FALL_AFTER, 1);
    w.hero.hp = 0;
    await play(w, 3);
    expect(heard(Q.defeat)).toEqual([]);
    audio.dispose();
  }, 30_000);

  it('rings into silence: the music stops with the first stroke', async () => {
    const { audio, play } = await recorder();
    const { music } = audio as unknown as { music: { update: (...args: unknown[]) => void } };
    const calm = vi.spyOn(music, 'update');
    const w = nightWorld(ClassId.Penitent, 1);
    await play(w, 0.1);
    expect(calm.mock.lastCall!.at(-1)).toBe(false);
    w.director.night!.stroke = 1;
    await play(w, 0.1);
    expect(calm.mock.lastCall!.at(-1)).toBe(true);
    audio.dispose();
  }, 30_000);
});

describe('sounds that are still to come', () => {
  const CUE_TIMES = { voiceDeath: 3.4, victory: 8 } as const;
  const killBoss = (w: World): void => w.events.push(Ev.EnemyDeath, 0, EnemyType.Boss, 0, 0, 0, 0, 0, Tier.Boss);

  it('come at their time', async () => {
    const { audio, heard, play } = await recorder();
    const w = arena();
    await play(w, 1);
    killBoss(w);
    await play(w, 9);
    for (const [name, after] of Object.entries(CUE_TIMES)) {
      const at = heard(name === 'victory' ? Q.victory : VOICES[EnemyType.Boss]!.death);
      expect(at, name).toHaveLength(1);
      expect(at[0]! - 1, name).toBeCloseTo(after, 1);
    }
    audio.dispose();
  }, 30_000);

  it('are forgotten with the place they belong to, and wait while it stands still', async () => {
    const { audio, heard, play } = await recorder();
    const w = arena();
    killBoss(w);
    await play(w, 2);
    await play(arena(), 10);
    expect(heard(VOICES[EnemyType.Boss]!.death)).toEqual([]);
    expect(heard(Q.victory)).toEqual([]);

    const paused = arena();
    killBoss(paused);
    await play(paused, 2);
    const { time } = paused;
    for (let i = 0; i < 300; i++) {
      await play(paused, 1 / 60);
      paused.time = time;
    }
    expect(heard(VOICES[EnemyType.Boss]!.death)).toEqual([]);
    await play(paused, 1.5);
    expect(heard(VOICES[EnemyType.Boss]!.death)).toHaveLength(1);
    audio.dispose();
  }, 30_000);
});

describe('the fight of the Coffinwright', () => {
  // One engine for all of them: it takes most of a second to fill its bank.
  let ears: Awaited<ReturnType<typeof recorder>>;
  beforeAll(async () => {
    ears = await recorder();
  }, 30_000);
  // What the test before has started fades out in an empty room.
  beforeEach(async () => {
    await ears.play(arena(), 3);
    ears.forget();
  });
  afterAll(() => ears.audio.dispose());
  const times = (cue: string): number => ears.heard(id(cue)).length;
  const among = (of: RegExp): string[] => CUES.filter((c) => of.test(c.id) && times(c.id) > 0).map((c) => c.id);
  /** Steps the real fight and lets the engine listen, until `done`. */
  const listen = async (w: World, move: boolean, done: () => boolean): Promise<void> => {
    const inp = createInput();
    for (let k = 0; k < 60 * 25 && !done(); k++) {
      await ears.play(w, 1 / 60, () => {
        if (move) circle(w, inp, 6);
        stepWorld(w, inp, FIXED_DT);
      });
    }
    expect(done(), 'the scene of this test').toBe(true);
  };

  it('reels before the pull and pulls once, however many cords there are', async () => {
    const w = fight(0, 1, EnemyType.Wright);
    const f = w.director.boss;
    let red = false;
    await listen(w, true, () => (red ||= f.web === Web.Red) && f.web === Web.None);
    expect([times('wright.nail'), times('wright.deep'), times('wright.reel'), times('wright.pull')]).toEqual([3, 0, 1, 1]);
    // The windlass is silent again before the cords snap: that silence says "now".
    expect(ears.heard(id('wright.pull'))[0]! - ears.heard(id('wright.reel'))[0]!).toBeGreaterThan(manifest.cues[id('wright.reel')]!.durationSec!);
  }, 30_000);

  it('tells a new nail from blows on one that stands, also on the very same spot', async () => {
    const w = fight(0, 1, EnemyType.Wright);
    let after = 0;
    await listen(w, false, () => w.director.boss.nails === 1 && w.enemies.attack[w.boss] !== 0 && ++after > 60);
    expect([times('wright.nail'), times('wright.deep')]).toEqual([1, 2]);
  }, 30_000);

  it('gives every leg of his way along the cords its steps', async () => {
    const w = fight(2, 1, EnemyType.Wright);
    const f = w.director.boss;
    let legs = 0;
    await listen(w, true, () => {
      clearAdds(w);
      holdLife(w, 2);
      if (f.web === Web.Walked) legs = f.nails;
      return legs > 0 && f.web === Web.None;
    });
    expect(legs).toBeGreaterThanOrEqual(3);
    expect(times('wright.run')).toBe(legs);
  }, 30_000);

  it('has no bell, no water and no words of Osmund in it, from his rise to his fall', async () => {
    const w = hall(1, EnemyType.Wright);
    w.debug.god = true;
    let phase = 0;
    await listen(w, true, () => {
      if (w.boss < 0 || w.director.boss.mode !== BossMode.Fight) return phase > 1 && w.boss < 0;
      if (w.enemies.phase[w.boss] === phase && phase++ === 0) holdLife(w, 1);
      else if (phase === 2) slay(w, w.boss);
      return false;
    });
    expect(among(/^(boss\.(intro|phase|death|toll|slam|charge|windup)|voice\..*)$/)).toEqual([]);
    expect(times('boss.roar'), 'he roars when he has risen and when the lid flies open').toBe(2);
  }, 30_000);

  it('closes the lid on him when the picture does', async () => {
    const w = arena();
    await ears.play(w, 1 / 60);
    w.events.push(Ev.EnemyDeath, 0, EnemyType.Wright, 0, 0, 0, 0, 0, Tier.Boss);
    await ears.play(w, 9);
    const start = ears.heard(id('wright.bound'))[0]!;
    const lids = ears.heard(id('wright.lid')).map((at) => at - start);
    expect(lids).toHaveLength(WRIGHT_AI.deathShakes.length);
    for (const [k, after] of WRIGHT_AI.deathShakes.entries()) expect(lids[k]).toBeCloseTo(after, 1);
    expect(ears.heard(Q.victory)).toHaveLength(1);
  }, 30_000);
});

describe('mastering', () => {
  it('brings sounds to one loudness and closes loops', () => {
    const tone = Float32Array.from({ length: SR * 2 }, (_, i) => Math.sin((2 * Math.PI * 440 * i) / SR) * 0.03);
    const loop = master([tone], true);
    expect(loop[0]!.length).toBe(SR * 2 + 2 * LOOP_GUARD * SR);
    expect(loudness(loop, true)).toBeCloseTo(-20, 0);
    const shot = master([tone.slice(0, SR / 2)], false);
    expect(loudness(shot, false)).toBeCloseTo(-14, 0);
    expect(Math.max(...shot[0]!)).toBeLessThanOrEqual(0.85);
  });
});

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

describe('ElevenLabs command line', () => {
  const click = CUES[id('ui.click')]!;
  it('builds the documented requests', () => {
    const bed = CUES[id('ambience.snow')]!;
    for (const d of CUES.filter((c) => SFX_PROMPTS[c.id])) {
      const { path, body } = sfxRequest(d);
      expect(path).toBe('/v1/sound-generation');
      expect(body.duration_seconds).toBeGreaterThanOrEqual(0.5);
      expect(body.duration_seconds).toBeLessThanOrEqual(30);
      expect(costOf(d)).toBeGreaterThan(0);
    }
    expect(sfxRequest(bed).body.duration_seconds).toBeGreaterThan(bed.durationSec!);
    expect(lineRequest('voice.cantor.intro', 'a/b').path).toBe('/v1/text-to-speech/a%2Fb');
    expect(hashOf(sfxRequest(click), 0, 'mp3_44100_128')).not.toBe(hashOf(sfxRequest(click), 1, 'mp3_44100_128'));
  });
  it('retries when it is told to wait and gives up on a refused key', async () => {
    const answers = [new Response('slow down', { status: 429 }), new Response('ok')];
    const send = vi.fn(() => Promise.resolve(answers.shift()!));
    expect(await (await call('https://example.test', {}, 'k', send, 0)).text()).toBe('ok');
    expect(send).toHaveBeenCalledTimes(2);
    const refuse = vi.fn(() => Promise.resolve(new Response('no', { status: 401 })));
    const error = await call('https://example.test', {}, 'secret-value', refuse, 0).catch((e: Error) => e);
    expect(refuse).toHaveBeenCalledTimes(1);
    expect(String(error)).not.toContain('secret-value');
  });
  it('trims, folds and rejects answers', () => {
    const late = new Float32Array(SR).map((_, i) => (i > SR / 2 ? Math.sin(i / 9) * Math.exp(-(i - SR / 2) / 3000) : 0));
    const [out] = finish([late], click);
    expect(out!.findIndex((v) => Math.abs(v) > 0.05)).toBeLessThan(SR * 0.01);
    expect(() => finish([new Float32Array(SR)], click)).toThrow(/silent/);
    expect(() => finish([new Float32Array(SR)], CUES[id('ambience.snow')]!)).toThrow(/loop needs/);
  });
  it.runIf(hasFfmpeg)('ships files that decode to the length in the manifest', () => {
    for (const name of ['ui.click', 'boss.toll', 'music.crypt']) {
      const c = manifest.cues.find((q) => q.id === name)!;
      const [x] = decode(join(AUDIO, c.files[0]!), 1);
      const want = c.loop ? c.durationSec! + 2 * LOOP_GUARD : c.durationSec!;
      expect(Math.abs(x!.length / SR - want), name).toBeLessThan(0.03);
    }
    expect(wav([new Float32Array(4)]).length).toBe(44 + 16);
  });
});

describe('the key stays on the developer machine', () => {
  const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
  it('client code and build config never mention the service', () => {
    const files = [...walk(join(ROOT, 'src')), ...readdirSync(ROOT).filter((f) => /^(vite|vitest|postcss)\.config|^index\.html$|^package\.json$/.test(f)).map((f) => join(ROOT, f))].filter((f) => /\.(tsx?|m?js|css|html|json)$/.test(f));
    expect(files.length).toBeGreaterThan(20);
    const banned = /elevenlabs\.io|xi-api-key|ELEVENLABS_|VITE_ELEVEN/i;
    expect(files.filter((f) => banned.test(readFileSync(f, 'utf8')))).toEqual([]);
  });
  it('the example file holds no value and .env is ignored', () => {
    const lines = readFileSync(join(ROOT, '.env.example'), 'utf8').split('\n').filter((l) => l && !l.startsWith('#'));
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines) expect(l).toMatch(/^ELEVENLABS_[A-Z_]+=$/);
    expect(readFileSync(join(ROOT, '.gitignore'), 'utf8')).toMatch(/^\.env$/m);
  });
});
