import type { AudioManifest } from '@/contracts/audio-manifest';
import { LOOP_GUARD } from '@/game/audio/cues';
import { closeLoop } from '@/game/audio/music';

/**
 * Audio bench: looks at sound instead of playing it.
 *   ?show=impact.,enemy.  contact sheet of the shipped files (waveform, log spectrogram 30 Hz..16 kHz, numbers)
 *         &span=1.5       seconds per tile, default the longest file of the sheet;  &all=1 every variation
 *   ?seam=1               loops: 1.2 s around the loop point, played through the real loop region
 *   ?battle=horde|boss    a bot fights in the real sim, the mix is rendered offline;  &sec=24 &class=0|1 &sfx= &music= &ambience=0..1
 *   ?live=1               unlock, mute, missing files and dispose on a real AudioContext; browsers must run with --mute-audio
 * window.__ready turns true when done, window.__audio holds the numbers.
 */
const RATE = 48000;
const query = new URLSearchParams(location.search);
const BASE = `${import.meta.env.BASE_URL}assets/audio/`;
const g = window as unknown as Record<string, unknown>;

function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    for (let k = 0; k < half; k++) {
      const c = Math.cos((-2 * Math.PI * k) / size);
      const s = Math.sin((-2 * Math.PI * k) / size);
      for (let a = k; a < n; a += size) {
        const b = a + half;
        const xr = re[b]! * c - im[b]! * s;
        const xi = re[b]! * s + im[b]! * c;
        re[b] = re[a]! - xr;
        im[b] = im[a]! - xi;
        re[a]! += xr;
        im[a]! += xi;
      }
    }
  }
}
const SIZE = 2048;
const HANN = Float64Array.from({ length: SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE));
/** Power spectrum of the window that starts at sample `at`; 0 dB = full-scale sine. */
function spectrum(x: Float32Array, at: number): Float64Array {
  const re = new Float64Array(SIZE);
  const im = new Float64Array(SIZE);
  for (let i = 0; i < SIZE; i++) re[i] = (x[at + i] ?? 0) * HANN[i]!;
  fft(re, im);
  const out = new Float64Array(SIZE / 2);
  for (let i = 0; i < out.length; i++) out[i] = (re[i]! ** 2 + im[i]! ** 2) / (SIZE / 4) ** 2;
  return out;
}
const dB = (p: number): number => 10 * Math.log10(p + 1e-12);

export const BANDS = [[20, 120], [120, 400], [400, 1200], [1200, 4000], [4000, 12000]] as const;
export interface Numbers {
  sec: number;
  peakDb: number;
  rmsDb: number;
  /** ms from the first audible sample to the loudest 5 ms. */
  attackMs: number;
  /** ms from there until the level has fallen by 20 dB for good. */
  fallMs: number;
  centroid: number;
  /** dB per BANDS entry relative to the total. */
  bands: number[];
}
export function measure(x: Float32Array): Numbers {
  const hop = 240;
  const env = new Float64Array(Math.max(1, Math.floor(x.length / hop)));
  let peak = 0;
  let sum = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i]!;
    peak = Math.max(peak, Math.abs(v));
    sum += v * v;
    const k = Math.floor(i / hop);
    if (k < env.length) env[k]! += (v * v) / hop;
  }
  const top = env.reduce((a, b, i) => (b > env[a]! ? i : a), 0);
  const first = env.findIndex((v) => v > env[top]! * 1e-3);
  let last = env.length - 1;
  while (last > top && env[last]! < env[top]! * 0.01) last--;
  const power = new Float64Array(SIZE / 2);
  for (let at = 0; at < x.length; at += SIZE / 2) spectrum(x, at).forEach((v, i) => (power[i]! += v));
  let total = 0;
  let weighted = 0;
  const bands = BANDS.map(() => 0);
  power.forEach((p, i) => {
    const f = (i * RATE) / SIZE;
    total += p;
    weighted += p * f;
    BANDS.forEach(([lo, hi], k) => {
      if (f >= lo && f < hi) bands[k]! += p;
    });
  });
  return {
    sec: x.length / RATE, peakDb: 20 * Math.log10(peak + 1e-9), rmsDb: dB(sum / x.length), attackMs: ((top - first) * hop * 1000) / RATE, fallMs: ((last - top) * hop * 1000) / RATE,
    centroid: weighted / total, bands: bands.map((b) => dB(b / total)),
  };
}

const HEAT = [[0, 0, 4], [40, 11, 84], [101, 21, 110], [159, 42, 99], [212, 72, 66], [245, 125, 21], [250, 193, 39], [252, 255, 164]] as const;
function heat(v: number, out: Uint8ClampedArray, o: number): void {
  const p = Math.max(0, Math.min(0.9999, v)) * (HEAT.length - 1);
  const a = HEAT[Math.floor(p)]!;
  const b = HEAT[Math.floor(p) + 1]!;
  for (let k = 0; k < 3; k++) out[o + k] = a[k]! + (b[k]! - a[k]!) * (p % 1);
  out[o + 3] = 255;
}
/** Waveform above a log-frequency spectrogram, `span` seconds wide, 72 dB deep. */
export function drawSound(c: CanvasRenderingContext2D, x: Float32Array, span: number, px: number, py: number, w: number, h: number): void {
  const wave = Math.round(h * 0.28);
  c.fillStyle = '#0b0a0c';
  c.fillRect(px, py, w, h);
  c.fillStyle = '#d9a441';
  for (let i = 0; i < w; i++) {
    const a = Math.floor((i / w) * span * RATE);
    const b = Math.floor(((i + 1) / w) * span * RATE);
    let lo = 0;
    let hi = 0;
    for (let k = a; k < b && k < x.length; k++) {
      lo = Math.min(lo, x[k]!);
      hi = Math.max(hi, x[k]!);
    }
    c.fillRect(px + i, py + (wave / 2) * (1 - hi), 1, Math.max(0.6, (wave / 2) * (hi - lo)));
  }
  const sh = h - wave;
  const img = c.createImageData(w, sh);
  for (let i = 0; i < w; i++) {
    const at = Math.floor((i / w) * span * RATE) - SIZE / 2;
    if (at > x.length) continue;
    const s = spectrum(x, at);
    for (let j = 0; j < sh; j++) {
      const f0 = 30 * (16000 / 30) ** (1 - (j + 1) / sh);
      const f1 = 30 * (16000 / 30) ** (1 - j / sh);
      const a = (f0 * SIZE) / RATE;
      const b = Math.max(a + 1, (f1 * SIZE) / RATE);
      let p = 0;
      for (let k = Math.floor(a); k < b; k++) p = Math.max(p, s[k] ?? 0);
      heat((dB(p) + 84) / 72, img.data, (j * w + i) * 4);
    }
  }
  c.putImageData(img, px, py + wave);
  c.fillStyle = 'rgba(255,255,255,.35)';
  for (const f of [100, 1000, 10000]) c.fillRect(px, py + wave + sh * (1 - Math.log(f / 30) / Math.log(16000 / 30)), 5, 1);
}

async function load(file: string, ctx: BaseAudioContext): Promise<AudioBuffer> {
  const res = await fetch(BASE + file);
  return ctx.decodeAudioData(await res.arrayBuffer());
}
const mid = (b: AudioBuffer): Float32Array => {
  const l = b.getChannelData(0);
  if (b.numberOfChannels === 1) return l;
  const r = b.getChannelData(1);
  return l.map((v, i) => (v + r[i]!) * 0.5);
};
function canvas(w: number, h: number): CanvasRenderingContext2D {
  document.body.style.cssText = 'margin:0;background:#141216';
  const el = document.body.appendChild(document.createElement('canvas'));
  el.width = w;
  el.height = h;
  el.style.display = 'block';
  const c = el.getContext('2d')!;
  c.fillStyle = '#141216';
  c.fillRect(0, 0, w, h);
  c.font = '11px ui-monospace, Menlo, monospace';
  c.textBaseline = 'top';
  return c;
}

async function sheet(manifest: AudioManifest, show: string): Promise<void> {
  const ctx = new OfflineAudioContext(1, 1, RATE);
  const wanted = show.split(',');
  const files = manifest.cues.filter((c) => wanted.some((p) => c.id.startsWith(p))).flatMap((c) => (query.get('all') === '1' ? c.files : c.files.slice(0, 1)));
  const sounds = await Promise.all(files.map(async (f) => ({ f, b: await load(f, ctx) })));
  const span = Number(query.get('span') ?? Math.max(...sounds.map((s) => s.b.duration)));
  const cols = Math.max(1, Math.min(6, Math.ceil(Math.sqrt(sounds.length * 1.4))));
  const rows = Math.ceil(sounds.length / cols);
  const w = Math.floor(innerWidth / cols);
  const h = Math.floor(innerHeight / rows);
  const c = canvas(innerWidth, innerHeight);
  const out: Record<string, Numbers> = {};
  sounds.forEach(({ f, b }, i) => {
    const x = mid(b);
    const m = measure(x);
    out[f] = m;
    const px = (i % cols) * w;
    const py = Math.floor(i / cols) * h;
    drawSound(c, x, span, px + 3, py + 30, w - 6, h - 36);
    c.fillStyle = '#efe6d2';
    c.fillText(`${f.replace('.ogg', '')}  ${m.sec.toFixed(2)}s pk ${m.peakDb.toFixed(1)}`, px + 4, py + 4);
    c.fillStyle = '#a89a80';
    c.fillText(`at ${m.attackMs.toFixed(0)} fall ${m.fallMs.toFixed(0)}ms c ${m.centroid.toFixed(0)} | ${m.bands.map((v) => v.toFixed(0)).join(' ')}`, px + 4, py + 17);
  });
  g.__audio = out;
}

/** Plays every loop twice through its loop region and compares the level step at the seam with the rest of the loop. */
async function seams(manifest: AudioManifest): Promise<void> {
  const loops = manifest.cues.filter((q) => q.loop && q.files.length);
  const c = canvas(innerWidth, innerHeight);
  const cols = 4;
  const w = Math.floor(innerWidth / cols);
  const h = Math.floor(innerHeight / Math.ceil(loops.length / cols));
  const out: Record<string, unknown> = {};
  for (const [i, q] of loops.entries()) {
    const period = q.durationSec!;
    const ctx = new OfflineAudioContext(2, Math.ceil((period + 1.5) * RATE), RATE);
    const src = ctx.createBufferSource();
    src.buffer = await load(q.files[0]!, ctx);
    closeLoop(src.buffer, period);
    src.loop = true;
    src.loopStart = LOOP_GUARD;
    src.loopEnd = LOOP_GUARD + period;
    src.connect(ctx.destination);
    src.start(0, LOOP_GUARD);
    const x = mid(await ctx.startRendering());
    const n = Math.round(period * RATE);
    // A click is a jump in the second difference that the rest of the loop never shows.
    let worst = 0;
    let seam = 0;
    for (let k = 2; k < n + RATE; k++) {
      const d = Math.abs(x[k]! - 2 * x[k - 1]! + x[k - 2]!);
      if (Math.abs(k - n) < 64) seam = Math.max(seam, d);
      else worst = Math.max(worst, d);
    }
    const level = (from: number): number => dB(x.subarray(from, from + RATE * 0.25).reduce((a, v) => a + v * v, 0) / (RATE * 0.25));
    const rms = dB(x.reduce((a, v) => a + v * v, 0) / x.length);
    out[q.id] = { fileSec: src.buffer.duration, period, seamVsWorst: +(seam / worst).toFixed(3), beforeDb: +level(n - RATE * 0.25).toFixed(1), afterDb: +level(n).toFixed(1), rmsDb: +rms.toFixed(1) };
    const px = (i % cols) * w;
    const py = Math.floor(i / cols) * h;
    drawSound(c, x.subarray(n - RATE * 0.6, n + RATE * 0.6), 1.2, px + 3, py + 18, w - 6, h - 24);
    c.fillStyle = '#efe6d2';
    c.fillText(`${q.id}  seam/worst ${(seam / worst).toFixed(2)}`, px + 4, py + 3);
  }
  g.__audio = out;
}

/**
 * Lets a bot fight in the real sim and renders the mix offline: one engine frame per displayed frame, exactly like the
 * game, but without a sound card. Reports level, balance, voices and the main-thread cost of onEvents.
 */
async function battle(scene: string, sec: number): Promise<void> {
  const [{ createAudio }, { buildArena }, { createWorld }, { createStats }, { resetHero }, { spawnEnemy }, { startBoss }, { stepWorld }, { createInput }, { Slot, EnemyType, Life, Tier }, { FIXED_DT }] = await Promise.all([
    import('@/game/audio/engine'), import('@/game/systems/levels/arena'), import('@/game/sim/create'), import('@/game/systems/stats'), import('@/game/sim/hero'), import('@/game/sim/enemies'),
    import('@/game/sim/boss'), import('@/game/sim/step'), import('@/game/sim/world'), import('@/game/core/ids'), import('@/game/core/constants'),
  ]);
  const boss = scene === 'boss';
  const w = createWorld(buildArena(boss ? 'boss' : 'crypt', { seed: 5 }), createStats(), 11);
  w.hero.classId = Number(query.get('class') ?? 0);
  w.debug.god = true;
  resetHero(w);
  const h = w.hero;
  const ctx = new OfflineAudioContext(2, Math.ceil(sec * RATE), RATE);
  const engine = createAudio({ context: () => ctx });
  engine.setMix({ master: 1, sfx: Number(query.get('sfx') ?? 0.9), music: Number(query.get('music') ?? 0.7), ambience: Number(query.get('ambience') ?? 0.8), muted: false });
  engine.unlock();
  await engine.warmup(h.classId, true);
  const input = createInput();
  const cycle = [Slot.Tactical, Slot.Core, Slot.Guard, Slot.Core, Slot.Ultimate, Slot.Core, Slot.Swap, Slot.Evade];
  const frames: { t: number; ms: number; voices: number; section: number }[] = [];
  const listener = { x: 0, z: 0 };
  let turn = 0;
  const step = (n: number): void => {
    if (!boss && n % 90 === 60 && w.enemies.alive < 32) {
      for (let k = 0; k < 9; k++) {
        const a = (k / 9) * Math.PI * 2 + n;
        spawnEnemy(w, [EnemyType.Husk, EnemyType.Votary, EnemyType.Oathbound, EnemyType.Hauler][(k * 7 + n / 90) % 4 | 0]!, h.x + Math.sin(a) * 7, h.z + Math.cos(a) * 7, k === 0 && n % 360 === 60 ? Tier.Elite : Tier.Normal, 0, -1, true);
      }
    }
    if (boss && n === 60) startBoss(w, 0, -6, 13, 0);
    let near = -1;
    let best = 1e9;
    for (let i = 0; i < w.enemies.cap; i++) {
      if (w.enemies.life[i] !== Life.Alive) continue;
      const d = Math.hypot(w.enemies.x[i]! - h.x, w.enemies.z[i]! - h.z);
      if (d < best) [best, near] = [d, i];
    }
    input.pressed = input.held = 0;
    input.moveX = input.moveZ = 0;
    if (near >= 0) {
      const dx = w.enemies.x[near]! - h.x;
      const dz = w.enemies.z[near]! - h.z;
      input.aimX = w.enemies.x[near]!;
      input.aimZ = w.enemies.z[near]!;
      input.hoverEnemy = near;
      if (best > 3) [input.moveX, input.moveZ] = [dx / best, dz / best];
      input.held = best < 4 ? 1 << Slot.Basic : 0;
      if (n % 48 === 20) input.pressed = 1 << cycle[turn++ % cycle.length]!;
      if (boss && n % 1000 === 700) w.enemies.hp[near]! *= 0.55;
    } else if (n > 90) input.moveZ = Math.sin(n / 90);
    if (n % 2 === 0) h.resource = w.stats.maxResource;
    stepWorld(w, input, FIXED_DT);
  };
  const every = 1 / 60;
  let ticks = 0;
  const frame = (t: number): void => {
    while (ticks * FIXED_DT <= t) step(ticks++);
    listener.x = h.x;
    listener.z = h.z;
    const before = performance.now();
    engine.onEvents(w, listener);
    const ms = performance.now() - before;
    w.events.clear();
    const i = engine.info;
    frames.push({ t, ms, voices: i.voices, section: i.section });
  };
  for (let k = 0; k < sec / every - 1; k++) {
    void ctx.suspend(k * every).then(async () => {
      frame(k * every);
      // Loops decode in real time while the offline clock stands still.
      for (let wait = 0; k % 30 === 1 && wait < 200 && engine.info.loops < 1; wait++) {
        await new Promise((r) => setTimeout(r, 20));
        frame(k * every);
      }
      void ctx.resume();
    });
  }
  const out = await ctx.startRendering();
  const x = mid(out);
  const m = measure(x);
  const cost = frames.map((f) => f.ms).sort((a, b) => a - b);
  const info = engine.info;
  engine.dispose();
  const max = Math.max(...frames.map((f) => f.voices));
  const report = {
    peakDb: +m.peakDb.toFixed(1), rmsDb: +m.rmsDb.toFixed(1), bands: m.bands.map((b) => +(b + m.rmsDb).toFixed(1)), ...info, maxVoices: max,
    meanVoices: +(frames.reduce((a, f) => a + f.voices, 0) / frames.length).toFixed(1),
    msMedian: +cost[cost.length >> 1]!.toFixed(3), ms95: +cost[Math.floor(cost.length * 0.95)]!.toFixed(3), msMax: +cost.at(-1)!.toFixed(2), kills: w.run.kills,
    sections: frames.filter((f, i) => i === 0 || f.section !== frames[i - 1]!.section).map((f) => `${f.t.toFixed(1)}s:${f.section}`).join(' '),
  };
  g.__audio = report;
  // The finished mix, so that ffmpeg can measure it: node side reads it as base64 16-bit PCM.
  g.__pcm = (): string => {
    const l = out.getChannelData(0);
    const r = out.getChannelData(1);
    const pcm = new Int16Array(l.length * 2);
    for (let i = 0; i < l.length; i++) {
      pcm[i * 2] = Math.max(-1, Math.min(1, l[i]!)) * 32767;
      pcm[i * 2 + 1] = Math.max(-1, Math.min(1, r[i]!)) * 32767;
    }
    const bytes = new Uint8Array(pcm.buffer);
    let s = '';
    for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return btoa(s);
  };
  const c = canvas(innerWidth, innerHeight);
  drawSound(c, x, sec, 4, 40, innerWidth - 8, innerHeight - 170);
  c.fillStyle = '#efe6d2';
  c.fillText(`${scene}  ${JSON.stringify(report)}`.slice(0, 260), 4, 6);
  const base = innerHeight - 10;
  for (const f of frames) {
    const px = 4 + (f.t / sec) * (innerWidth - 8);
    c.fillStyle = '#6fa8dc';
    c.fillRect(px, base - f.voices * 2, 1, f.voices * 2);
    c.fillStyle = '#c0392b';
    c.fillRect(px, base - 110 - f.section * 2, 1, 2);
  }
  c.fillStyle = '#a89a80';
  c.fillText('blue: voices (cap 48 = 96 px), red: music section', 4, innerHeight - 128);
}

/** The real AudioContext path (only in a muted browser): unlock, mute, resume, missing files, dispose and create again. */
async function live(): Promise<void> {
  const { createAudio } = await import('@/game/audio/engine');
  const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
  const mix = { master: 1, sfx: 1, music: 1, ambience: 1, muted: false };
  const log: string[] = [];
  for (let round = 0; round < 3; round++) {
    // The last round has no files at all: everything must come from synth.ts.
    const engine = createAudio(round === 2 ? { base: '/nothing-here/' } : {});
    engine.setMix(mix);
    engine.onEvents(null, { x: 0, z: 0 });
    log.push(`round ${round} ${engine.info.state}`);
    engine.unlock();
    await engine.warmup(round % 2, false);
    for (let k = 0; k < 40; k++) {
      engine.play('impact.flesh', k % 9, 0);
      engine.play('ui.open');
      engine.onEvents(null, { x: 0, z: 0 });
      await wait(25);
    }
    const a = engine.info;
    log.push(`${a.state} started ${a.started} loops ${a.loops} synth ${a.synthesized} ${a.decodedMb.toFixed(0)} MB`);
    engine.setMix({ ...mix, muted: true });
    await wait(80);
    engine.play('ui.open');
    log.push(`muted: ${engine.info.state}, still ${engine.info.started === a.started ? 'silent' : 'PLAYING'}`);
    engine.setMix(mix);
    await wait(120);
    log.push(engine.info.state);
    engine.dispose();
    engine.dispose();
    engine.play('ui.open');
    log.push(`${engine.info.state} ${engine.info.decodedMb} MB`);
  }
  g.__audio = log;
}

const manifest = (await (await fetch(`${BASE}audio-manifest.json`)).json()) as AudioManifest;
const scene = query.get('battle');
if (query.get('live') === '1') await live();
else if (scene) await battle(scene, Number(query.get('sec') ?? 24));
else if (query.get('seam') === '1') await seams(manifest);
else await sheet(manifest, query.get('show') ?? 'impact.');
g.__ready = true;
