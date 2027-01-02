/**
 * Versioned contract between asset sources (aaa-studio exports, Blender, ElevenLabs batches) and the game runtime.
 * The runtime reads only files that match these shapes. It never imports editor code. Validators are hand-written so
 * that scripts and tests share them without a dependency; they return a list of problems, empty = valid.
 */
export const CONTRACT_VERSION = 1;

export const REQUIRED_SOCKETS = ['Socket_RightHand', 'Socket_LeftHand', 'Socket_Chest', 'Socket_Head', 'Socket_Ground'] as const;
export type SocketName = (typeof REQUIRED_SOCKETS)[number];

export const ANIM_EVENT_TYPES = ['hit_start', 'hit_end', 'vfx_spawn', 'sfx_cue', 'footstep', 'cancel_window'] as const;
export type AnimEventType = (typeof ANIM_EVENT_TYPES)[number];

export interface AnimEvent {
  type: AnimEventType;
  /** Normalised clip time 0..1. */
  t: number;
  /** End for cancel_window. */
  end?: number;
  /** Cue id for sfx_cue, preset id for vfx_spawn, socket for either. */
  id?: string;
  socket?: SocketName;
}
export interface ClipEvents {
  /** Seconds. */
  duration: number;
  loop: boolean;
  /** Metres travelled per loop for locomotion clips, so feet do not slide. */
  stride?: number;
  events: AnimEvent[];
}
/** assets/characters/<id>/anim-events.json */
export interface AnimEventsFile {
  version: number;
  character: string;
  /** Metres, for culling, health bars and camera. */
  height: number;
  triangles?: number;
  clips: Record<string, ClipEvents>;
}

const KINDS = ['character', 'environment', 'texture', 'audio', 'icon', 'weapon', 'gear', 'font'] as const;
/** `upstream`: made by others and taken over, perhaps changed. */
const SOURCES = ['blender', 'aaa-studio', 'elevenlabs', 'procedural', 'upstream'] as const;
const LICENCES = ['project-made', 'third-party', 'user-private'] as const;
export interface AssetEntry {
  id: string;
  kind: (typeof KINDS)[number];
  /** Relative to public/assets. */
  path: string;
  bytes: number;
  sha256: string;
  source: (typeof SOURCES)[number];
  licence: (typeof LICENCES)[number];
}
/** assets/manifest.json, written by scripts/sync-from-studio.ts */
export interface AssetManifest {
  version: number;
  generatedAt: string;
  assets: AssetEntry[];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function validateAnimEvents(v: unknown): string[] {
  const out: string[] = [];
  if (!isObj(v)) return ['anim-events: not an object'];
  if (v.version !== CONTRACT_VERSION) out.push(`version: expected ${CONTRACT_VERSION}, got ${String(v.version)}`);
  if (typeof v.character !== 'string') out.push('character: missing');
  if (!isNum(v.height) || v.height <= 0) out.push('height: must be a positive number of metres');
  if (!isObj(v.clips)) return [...out, 'clips: missing'];
  for (const [name, clip] of Object.entries(v.clips)) {
    if (!isObj(clip)) {
      out.push(`clips.${name}: not an object`);
      continue;
    }
    if (!isNum(clip.duration) || clip.duration <= 0) out.push(`clips.${name}.duration: must be > 0`);
    if (typeof clip.loop !== 'boolean') out.push(`clips.${name}.loop: must be boolean`);
    if (!Array.isArray(clip.events)) {
      out.push(`clips.${name}.events: must be an array`);
      continue;
    }
    let start = -1;
    clip.events.forEach((e: unknown, i: number) => {
      const at = `clips.${name}.events[${i}]`;
      if (!isObj(e)) return void out.push(`${at}: not an object`);
      if (!(ANIM_EVENT_TYPES as readonly unknown[]).includes(e.type)) out.push(`${at}.type: unknown "${String(e.type)}"`);
      if (!isNum(e.t) || e.t < 0 || e.t > 1) out.push(`${at}.t: must be within 0..1`);
      if (e.type === 'hit_start' && isNum(e.t)) start = e.t;
      if (e.type === 'hit_end' && isNum(e.t) && e.t < start) out.push(`${at}: hit_end before hit_start`);
      if (e.type === 'cancel_window' && !(isNum(e.end) && isNum(e.t) && e.end >= e.t && e.end <= 1)) out.push(`${at}.end: must be within t..1`);
      if (e.socket !== undefined && !(REQUIRED_SOCKETS as readonly unknown[]).includes(e.socket)) out.push(`${at}.socket: unknown`);
    });
  }
  return out;
}

/** `nodeNames`: every node name in the GLB; `clipNames`: its animation names. */
export function validateCharacter(nodeNames: readonly string[], clipNames: readonly string[], events: AnimEventsFile): string[] {
  const out: string[] = [];
  for (const s of REQUIRED_SOCKETS) if (!nodeNames.includes(s)) out.push(`missing socket ${s}`);
  for (const c of Object.keys(events.clips)) if (!clipNames.includes(c)) out.push(`anim-events names clip "${c}" that the GLB lacks`);
  for (const c of clipNames) if (!(c in events.clips)) out.push(`clip "${c}" has no entry in anim-events`);
  return out;
}

export function validateAssetManifest(v: unknown): string[] {
  if (!isObj(v)) return ['manifest: not an object'];
  const out: string[] = [];
  if (v.version !== CONTRACT_VERSION) out.push(`version: expected ${CONTRACT_VERSION}`);
  if (!Array.isArray(v.assets)) return [...out, 'assets: must be an array'];
  const seen = new Set<string>();
  v.assets.forEach((a: unknown, i: number) => {
    if (!isObj(a)) return void out.push(`assets[${i}]: not an object`);
    if (typeof a.path !== 'string' || a.path.startsWith('/') || a.path.includes('..')) out.push(`assets[${i}].path: must be relative, inside public/assets`);
    if (typeof a.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(a.sha256)) out.push(`assets[${i}].sha256: malformed`);
    if (!isNum(a.bytes) || a.bytes <= 0) out.push(`assets[${i}].bytes: must be > 0`);
    for (const [field, words] of [['kind', KINDS], ['source', SOURCES], ['licence', LICENCES]] as const) if (!(words as readonly unknown[]).includes(a[field])) out.push(`assets[${i}].${field}: unknown "${String(a[field])}"`);
    if (a.source === 'upstream' && a.licence === 'project-made') out.push(`assets[${i}]: made by others, so the licence cannot be project-made`);
    if (a.licence === 'user-private') out.push(`assets[${i}]: user-private files must not enter the game build`);
    const key = `${String(a.kind)}:${String(a.id)}`;
    if (seen.has(key)) out.push(`assets[${i}]: duplicate ${key}`);
    seen.add(key);
  });
  return out;
}
