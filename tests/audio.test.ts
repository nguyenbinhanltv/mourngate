import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { type AudioManifest, validateAudioManifest } from '@/contracts/audio-manifest';
import { ATTACK, BAR, BREAK, CAST, CUES, cueIndex, DEATH, DROP, LAND, LOOP_GUARD, MATERIAL, MAX_ATTACKS, MOODS, MUSIC_BARS, Q, REACTION, SWING, VOICE, WINDUP } from '@/game/audio/cues';
import { createAudio, levelAt, panAt, VOICE_CAP, VoicePolicy } from '@/game/audio/engine';
import { MusicDirector, nextOnGrid, SCORE, Section, stemLevel } from '@/game/audio/music';
import { synthesize, synthRate } from '@/game/audio/synth';
import { Ev } from '@/game/core/events';
import { ClassId, EnemyType, Slot, Tier } from '@/game/core/ids';
import type { World } from '@/game/sim/world';
import { ENEMIES } from '@/game/sim/tuning';
import { SFX_PROMPTS, VOICE_LINES } from '../scripts/audio-prompts';
import { decode, loudness, master, SR, wav } from '../scripts/bake-audio';
import { call, costOf, finish, hashOf, lineRequest, sfxRequest } from '../scripts/gen-elevenlabs';
import { arena } from './sim-arena';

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
    for (const i of [...SWING, ...MATERIAL, ...DEATH, ...DROP, ...BREAK, ...REACTION, ...Object.values(Q), ...Object.values(MOODS).flatMap((m) => [m.step, m.bed, ...m.rare.map((r) => r.cue)])]) expect(CUES[i]).toBeDefined();
    for (const type of Object.keys(ENEMIES).map(Number)) {
      // The boss speaks in lines at its phases, not in growls.
      if (type !== EnemyType.Boss) expect(CUES[VOICE[type]!]).toBeDefined();
      for (const a of ENEMIES[type]!.attacks.keys()) {
        expect(CUES[WINDUP[type * MAX_ATTACKS + a]!], `${type} attack ${a} wind-up`).toBeDefined();
        expect(CUES[ATTACK[type * MAX_ATTACKS + a]!], `${type} attack ${a}`).toBeDefined();
      }
    }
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
});

describe('sounds that are still to come', () => {
  const CUE_TIMES = { voiceDeath: 3.4, victory: 8 } as const;
  /** Drives the real engine with an audio context that only writes down which cue starts when. */
  const setup = async (): Promise<{ audio: ReturnType<typeof createAudio>; heard: (cue: number) => number[]; play: (w: World, seconds: number) => Promise<void> }> => {
    const starts: { buffer: unknown; at: number }[] = [];
    const param = { value: 0, setValueAtTime() {}, setTargetAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {} };
    const node = (): object => {
      const n = {
        gain: param, pan: param, threshold: param, knee: param, ratio: param, attack: param, release: param, frequency: param, playbackRate: param, buffer: null as unknown,
        connect: (to: object) => to, disconnect() {}, stop() {}, start: (at: number) => void starts.push({ buffer: n.buffer, at }),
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
    return {
      audio,
      heard: (cue) => starts.filter((s) => bank.buffers[cue]?.includes(s.buffer)).map((s) => s.at),
      play: async (w, seconds) => {
        for (let i = 0; i < Math.round(seconds * 60); i++) {
          ctx.currentTime += 1 / 60;
          w.time += 1 / 60;
          audio.onEvents(w, { x: 0, z: 0 });
          w.events.clear();
          // Lines of the boss are loaded on demand, between two frames.
          await new Promise(setImmediate);
        }
      },
    };
  };
  const killBoss = (w: World): void => w.events.push(Ev.EnemyDeath, 0, EnemyType.Boss, 0, 0, 0, 0, 0, Tier.Boss);

  it('come at their time', async () => {
    const { audio, heard, play } = await setup();
    const w = arena();
    await play(w, 1);
    killBoss(w);
    await play(w, 9);
    for (const [name, after] of Object.entries(CUE_TIMES)) {
      const at = heard(Q[name as keyof typeof CUE_TIMES]);
      expect(at, name).toHaveLength(1);
      expect(at[0]! - 1, name).toBeCloseTo(after, 1);
    }
    audio.dispose();
  }, 30_000);

  it('are forgotten with the place they belong to, and wait while it stands still', async () => {
    const { audio, heard, play } = await setup();
    const w = arena();
    killBoss(w);
    await play(w, 2);
    await play(arena(), 10);
    expect(heard(Q.voiceDeath)).toEqual([]);
    expect(heard(Q.victory)).toEqual([]);

    const paused = arena();
    killBoss(paused);
    await play(paused, 2);
    const { time } = paused;
    for (let i = 0; i < 300; i++) {
      await play(paused, 1 / 60);
      paused.time = time;
    }
    expect(heard(Q.voiceDeath)).toEqual([]);
    await play(paused, 1.5);
    expect(heard(Q.voiceDeath)).toHaveLength(1);
    audio.dispose();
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
