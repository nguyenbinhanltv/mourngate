/**
 * What a page may send to the small server of the game (server/), and how much of it. The page and the server read the
 * same lists, so one cannot send what the other refuses. tests/server.test.ts holds them against the tables of the game.
 * Nothing is imported here: Node runs this file as it is, and the image of the server has no other file of src/.
 */
export const WORD_PATH = '/api/word';
export const COUNT_PATH = '/api/count';
/** Bytes of one request. The longest message with all its facts fits in, whatever letters it is written in. */
export const MAX_BODY = 8192;

const RUNS = ['campaign', 'dungeon', 'bossrush', 'waves', 'yard'] as const;
const RENDERERS = ['webgpu', 'webgl2'] as const;

// ---------------------------------------------------------------------------------------------------------------- words

export const ABOUT = ['broken', 'unfair', 'good'] as const;
export type About = (typeof ABOUT)[number];
/** Letters as `length` of a string counts them. */
export const WORDS = { min: 10, max: 2000 } as const;
/** A message is deleted after so many days. */
export const WORDS_KEPT = 180;

export const HEROES = ['penitent', 'rimebinder'] as const;
/** The facts that go along with a message, all of them shown to the player before. There is nothing else about him. */
export interface Facts {
  /** The release he plays: the first letters of its commit, or LOCAL. */
  build: string;
  run: (typeof RUNS)[number];
  tier: number;
  level: number;
  hero: (typeof HEROES)[number];
  /** Names and ranks of what he has learned. */
  skills: string;
  /** How long this run has lasted. */
  minutes: number;
  /** What struck him down last in this run, '' = nothing. */
  killer: string;
  renderer: (typeof RENDERERS)[number];
  /** Size of the page in its own pixels: 1920x1080. */
  screen: string;
  fps: number;
}
/** Bounds of the facts. Letters for the texts, the highest value for the numbers. */
export const FACTS = { tier: 5, level: 50, skills: 1200, minutes: 6000, killer: 80, fps: 1000 } as const;

export interface Word {
  about: About;
  words: string;
  /** Null when the player keeps them to himself. */
  facts: Facts | null;
}

// ---------------------------------------------------------------------------------------------------------------- counts

/** Build of a page that no release made. Its counts are refused. */
export const LOCAL = 'local';
const GREAT = ['cantor', 'wright'] as const;
/** Every step that is counted, and the values it may have; '' where the step says it all. */
export const STEPS = {
  opened: [''],
  /** He has been here before, once. */
  second: [''],
  fight: [''],
  fall: [''],
  /** Somebody new: he left the night before his campaign, plays without his skills, fell before he had them all, has won them back, took them all at once. */
  waking: ['skipped', 'begun', 'fell', 'finished', 'taken'],
  /** Zones of the campaign. */
  zone: ['cloister', 'undercroft', 'choir'],
  /** Great enemies. */
  met: GREAT,
  beaten: GREAT,
  undervault: ['begun', 'finished'],
  /** Minutes of play when the page goes. */
  minutes: ['under 1', '1 to 4', '5 to 14', '15 to 44', '45 or more'],
  renderer: RENDERERS,
  /** Two letters, as the browser names the first language: not a list but a pattern. */
  language: null,
  hands: ['mouse', 'gamepad', 'touch'],
} as const satisfies Record<string, readonly string[] | null>;
export type Step = keyof typeof STEPS;
export type Told = readonly [step: Step, value: string];
/** Steps in one request. */
export const MAX_STEPS = 32;

export interface Count {
  build: string;
  steps: readonly Told[];
}

export const isBuild = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{7}$/.test(v);
export const isRun = (v: unknown): boolean => RUNS.some((r) => r === v);
export const isRenderer = (v: unknown): boolean => RENDERERS.some((r) => r === v);
/** True for a step of the list with a value that it may have. */
export function isTold(step: unknown, value: unknown): boolean {
  if (typeof step !== 'string' || typeof value !== 'string' || !Object.hasOwn(STEPS, step)) return false;
  const values: readonly string[] | null = STEPS[step as Step];
  return values ? values.includes(value) : /^[a-z]{2}$/.test(value);
}
