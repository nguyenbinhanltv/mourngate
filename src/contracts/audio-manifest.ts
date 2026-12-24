/** public/assets/audio/audio-manifest.json. Files are made offline (ElevenLabs batch or the DSP baker), never at runtime. */
export type AudioCategory = 'hero' | 'impact' | 'enemy' | 'boss' | 'ui' | 'loot' | 'ambience' | 'music' | 'voice';

export interface AudioCue {
  id: string;
  /** Variations; one is picked at random without immediate repeats. Relative to public/assets/audio. */
  files: string[];
  category: AudioCategory;
  cooldownMs: number;
  maxConcurrent: number;
  /** +- fraction of playback rate, e.g. 0.06. */
  pitchJitter: number;
  volumeDb: number;
  spatial: boolean;
  loop?: boolean;
  /** Text prompt used by scripts/gen-elevenlabs.ts. */
  prompt?: string;
  /** Spoken line and voice for category "voice". */
  text?: string;
  voice?: string;
  durationSec?: number;
  source: 'elevenlabs' | 'procedural';
}
export interface AudioManifest {
  version: number;
  cues: AudioCue[];
}

export function validateAudioManifest(v: unknown): string[] {
  const m = v as Partial<AudioManifest> | null;
  if (!m || !Array.isArray(m.cues)) return ['audio-manifest: cues missing'];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const c of m.cues) {
    const at = `cue ${c.id}`;
    if (!c.id || seen.has(c.id)) out.push(`${at}: missing or duplicate id`);
    seen.add(c.id);
    if (!Array.isArray(c.files)) out.push(`${at}: files must be an array`);
    if (!(c.cooldownMs >= 0)) out.push(`${at}: cooldownMs`);
    if (!(c.maxConcurrent >= 1)) out.push(`${at}: maxConcurrent`);
    if (!(c.pitchJitter >= 0 && c.pitchJitter <= 0.5)) out.push(`${at}: pitchJitter must be 0..0.5`);
    if (!(c.volumeDb <= 6 && c.volumeDb >= -60)) out.push(`${at}: volumeDb must be -60..6`);
    if (typeof c.spatial !== 'boolean') out.push(`${at}: spatial`);
  }
  return out;
}
