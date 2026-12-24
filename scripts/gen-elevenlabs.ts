/**
 * Replaces procedural sounds with generated ones from ElevenLabs. Runs on a developer's machine only; the game ships files.
 *
 *   node --env-file=.env --import tsx scripts/gen-elevenlabs.ts [--dry-run] [--only <cue,prefix.>] [--voices] [--force] [--format mp3_44100_128]
 *
 *   --dry-run  prints every prompt and the estimated cost, calls nothing
 *   --only     cue ids or prefixes, e.g. --only impact.,boss.toll
 *   --voices   the spoken lines (boss and townsfolk) instead of the sound effects
 *   --force    asks again even when nothing has changed; costs money again
 *
 * Resumable: a cue is done when its request hash is in elevenlabs.json. Raw answers stay in artifacts/audio/elevenlabs, so an
 * interrupted run or a change of the mastering is not billed twice. Music stays procedural because its stems share a clock.
 * `bake-audio.ts --only <cue> --force` brings a procedural sound back.
 *
 * Endpoints as documented on 2026-12-25:
 *   POST /v1/sound-generation?output_format=      { text, duration_seconds 0.5-30, prompt_influence 0-1, loop, model_id } -> audio
 *   POST /v1/text-to-speech/{voice_id}?output_format=   { text, model_id, voice_settings, seed } -> audio
 *   GET  /v2/voices?search=&page_size=            { voices: [{ voice_id, name }] }
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CUES, type CueDef } from '../src/game/audio/cues';
import { PRICE, SFX_PROMPTS, VOICE_LINES, VOICES } from './audio-prompts';
import { bakeCues, type Baked, type Buf, decode, encode, fileName, master, matches, option, OUT_DIR, readManifest, seam, SR, writeManifest } from './bake-audio';

const API = 'https://api.elevenlabs.io';
const SFX_MODEL = 'eleven_text_to_sound_v2';
const TTS_MODEL = 'eleven_multilingual_v2';
const CACHE = join(dirname(fileURLToPath(import.meta.url)), '../artifacts/audio/elevenlabs');
const STATE = join(OUT_DIR, 'elevenlabs.json');
/** Extra seconds of a bed that are folded over its start. */
const OVERLAP = 1;
const LANES = 2;
const TRIES = 5;

export interface Request {
  path: string;
  body: Record<string, unknown>;
}
export const sfxRequest = (def: CueDef): Request => {
  const p = SFX_PROMPTS[def.id]!;
  return {
    path: '/v1/sound-generation',
    body: { text: p.text, duration_seconds: def.loop ? def.durationSec! + OVERLAP : Math.max(0.5, p.sec), prompt_influence: p.influence ?? 0.5, model_id: SFX_MODEL },
  };
};
export const lineRequest = (id: string, voiceId: string): Request => {
  const line = VOICE_LINES[id]!;
  return { path: `/v1/text-to-speech/${encodeURIComponent(voiceId)}`, body: { text: line.text, model_id: TTS_MODEL, voice_settings: { ...VOICES[line.voice].settings, use_speaker_boost: true } } };
};
export const hashOf = (r: Request, variation: number, format: string): string => createHash('sha256').update(JSON.stringify([r.path, r.body, variation, format])).digest('hex').slice(0, 20);

export const costOf = (def: CueDef): number =>
  VOICE_LINES[def.id] ? (VOICE_LINES[def.id]!.text.length / 1000) * PRICE.ttsPer1kChars : (((sfxRequest(def).body.duration_seconds as number) * def.variations) / 60) * PRICE.sfxPerMinute;

class ApiError extends Error {}
/** One call with retries for rate limits and server faults. The key travels in the header only and is never printed. */
export async function call(url: string, init: RequestInit, key: string, send: typeof fetch = fetch, pause = 1000): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    const res = await send(url, { ...init, headers: { 'xi-api-key': key, ...(init.body ? { 'content-type': 'application/json' } : {}) } });
    if (res.ok) return res;
    const text = (await res.text()).slice(0, 400);
    if (res.status === 401) throw new ApiError(`ElevenLabs refused the key (401). Check ELEVENLABS_API_KEY and its permissions. ${text}`);
    if ((res.status !== 429 && res.status < 500) || attempt === TRIES) throw new ApiError(`ElevenLabs answered ${res.status}: ${text}`);
    await new Promise((r) => setTimeout(r, pause * 2 ** (attempt - 1)));
  }
}

const voiceIds = new Map<string, Promise<string>>();
function voiceId(name: keyof typeof VOICES, key: string): Promise<string> {
  const v = VOICES[name];
  const given = process.env[v.env];
  if (given) return Promise.resolve(given);
  let id = voiceIds.get(name);
  if (!id) {
    id = call(`${API}/v2/voices?search=${encodeURIComponent(v.search)}&page_size=10`, {}, key).then(async (res) => {
      const first = ((await res.json()) as { voices: { voice_id: string; name: string }[] }).voices[0];
      if (!first) throw new ApiError(`No voice matches "${v.search}" for ${name}. Set ${v.env} to a voice id.`);
      console.log(`voice ${name}: ${first.name}`);
      return first.voice_id;
    });
    voiceIds.set(name, id);
  }
  return id;
}

/** Cuts the silence before the first sound, folds loops, then the same mastering as the procedural sounds. */
export function finish(raw: readonly Buf[], def: CueDef): Buf[] {
  if (def.loop) {
    if (raw[0]!.length < (def.durationSec! + 0.25) * SR) throw new Error(`${def.id}: got ${(raw[0]!.length / SR).toFixed(1)} s, a loop needs ${def.durationSec! + OVERLAP} s`);
    return master(raw.map((x) => seam(x, def.durationSec!)), true);
  }
  let peak = 0;
  for (const x of raw) for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]!));
  if (peak < 1e-3) throw new Error(`${def.id}: the answer is silent`);
  const first = Math.min(...raw.map((x) => x.findIndex((v) => Math.abs(v) > peak * 0.02)).filter((i) => i >= 0));
  return master(raw.map((x) => x.slice(Math.max(0, first - 96))), false);
}

type State = Record<string, string[]>;
const readState = (): State => (existsSync(STATE) ? (JSON.parse(readFileSync(STATE, 'utf8')) as State) : {});

async function generate(def: CueDef, key: string, format: string, state: State, force: boolean): Promise<'made' | 'kept'> {
  const line = VOICE_LINES[def.id];
  const request = line ? lineRequest(def.id, await voiceId(line.voice, key)) : sfxRequest(def);
  const count = line ? 1 : def.variations;
  const hashes = Array.from({ length: count }, (_, v) => hashOf(request, v, format));
  const files = hashes.map((_, v) => fileName(def.id, v));
  const current = readManifest().cues.find((c) => c.id === def.id);
  if (!force && current?.source === 'elevenlabs' && hashes.join() === state[def.id]?.join() && files.every((f) => existsSync(join(OUT_DIR, f)))) return 'kept';
  let durationSec = 0;
  for (const [v, hash] of hashes.entries()) {
    const raw = join(CACHE, `${hash}.${format.split('_')[0]}`);
    if (force || !existsSync(raw)) {
      const res = await call(`${API}${request.path}?output_format=${format}`, { method: 'POST', body: JSON.stringify(request.body) }, key);
      writeFileSync(raw, Buffer.from(await res.arrayBuffer()));
    }
    const out = finish(decode(raw, def.channels), def);
    encode(out, def, join(OUT_DIR, files[v]!));
    durationSec = Math.max(durationSec, Math.round((out[0]!.length / SR) * 1000) / 1000);
  }
  // Written per cue, so that Ctrl+C loses at most the cue in progress.
  writeManifest(new Map<string, Baked>([[def.id, { files, durationSec, source: 'elevenlabs' }]]));
  state[def.id] = hashes;
  writeFileSync(STATE, `${JSON.stringify(state, null, 1)}\n`);
  return 'made';
}

async function withoutKey(list: readonly CueDef[]): Promise<void> {
  console.log(`ELEVENLABS_API_KEY is not set, nothing was generated.
  1. Create a key with access to Sound Effects and Text to Speech at https://elevenlabs.io/app/settings/api-keys
  2. cp .env.example .env and put the key there (the file is git-ignored)
  3. node --env-file=.env --import tsx scripts/gen-elevenlabs.ts --dry-run
Falling back to the procedural sounds of scripts/bake-audio.ts.`);
  const have = new Map(readManifest().cues.map((c) => [c.id, c.files]));
  const missing = list.filter((d) => !have.get(d.id)?.length || have.get(d.id)!.some((f) => !existsSync(join(OUT_DIR, f))));
  if (missing.length) {
    const made = await bakeCues(new Set(missing.map((d) => d.id)));
    console.log(`${made.length} missing files baked.`);
  } else console.log('All files of this selection are already there.');
}

async function main(): Promise<void> {
  const only = option('only');
  const voices = process.argv.includes('--voices');
  const format = option('format') ?? 'mp3_44100_128';
  if (!/^(mp3|opus|wav)_\d+(_\d+)?$/.test(format)) throw new Error(`--format ${format}: use an mp3_, opus_ or wav_ output format`);
  const list = CUES.filter((d) => (voices ? VOICE_LINES[d.id] : SFX_PROMPTS[d.id]) && matches(d.id, only));
  if (!list.length) throw new Error(`No ${voices ? 'spoken line' : 'sound effect'} matches ${only}. Music is procedural.`);
  const total = list.reduce((a, d) => a + costOf(d), 0);
  if (process.argv.includes('--dry-run')) {
    for (const d of list) {
      const what = VOICE_LINES[d.id] ? `${VOICE_LINES[d.id]!.voice}, ${VOICE_LINES[d.id]!.text.length} characters` : `${d.variations} x ${sfxRequest(d).body.duration_seconds as number} s${d.loop ? ', loop' : ''}`;
      console.log(`${d.id}  (${what}, $${costOf(d).toFixed(4)})\n    ${VOICE_LINES[d.id]?.text ?? SFX_PROMPTS[d.id]!.text}`);
    }
    console.log(`\n${list.length} cues, about $${total.toFixed(2)} at the list prices of 2026-12-25. Nothing was called.`);
    return;
  }
  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) {
    await withoutKey(list);
    return;
  }
  mkdirSync(CACHE, { recursive: true });
  console.log(`${list.length} cues, at most $${total.toFixed(2)}`);
  const state = readState();
  const queue = [...list];
  const failed: string[] = [];
  const force = process.argv.includes('--force');
  await Promise.all(Array.from({ length: LANES }, async () => {
    for (let d = queue.shift(); d; d = queue.shift()) {
      try {
        console.log(`${d.id}: ${await generate(d, key, format, state, force)}`);
      } catch (e) {
        failed.push(d.id);
        console.error(`${d.id}: ${e instanceof Error ? e.message : String(e)}`);
        // A refused key or an empty account fails for every cue: stop instead of repeating it a hundred times.
        if (e instanceof ApiError && /\b40[123]\b/.test(e.message)) queue.length = 0;
      }
    }
  }));
  if (failed.length) throw new Error(`${failed.length} cues failed. Run the same command again to continue.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
