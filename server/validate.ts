import { ABOUT, FACTS, HEROES, isBuild, isRenderer, isRun, isTold, LOCAL, MAX_STEPS, WORDS, type Count, type Word } from '../src/contracts/server.ts';

/** Turns the bytes of a stranger into a message or a count, or into nothing. Every field is there once, and no other. */

type Check = (v: unknown) => boolean;
const oneOf = (list: readonly string[]): Check => (v) => list.some((x) => x === v);
const whole = (min: number, max: number): Check => (v) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
/** No control characters but the end of a line: the owner reads this in a terminal, which would obey them. And no half of a letter. */
const text = (min: number, max: number, lines = false): Check => (v) =>
  typeof v === 'string' && v.length <= max && v.trim().length >= min && !(lines ? /[^\P{Cc}\n]|\p{Cs}/u : /[\p{Cc}\p{Cs}]/u).test(v);

function shaped(v: unknown, fields: Readonly<Record<string, Check>>): boolean {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const keys = Object.keys(v);
  // hasOwn, because JSON may bring a field named __proto__ or constructor.
  return keys.length === Object.keys(fields).length && keys.every((k) => Object.hasOwn(fields, k) && fields[k]!((v as Record<string, unknown>)[k]));
}

const FACT_FIELDS: Readonly<Record<string, Check>> = {
  build: (v) => v === LOCAL || isBuild(v),
  run: isRun,
  tier: whole(0, FACTS.tier),
  level: whole(1, FACTS.level),
  hero: oneOf(HEROES),
  skills: text(0, FACTS.skills),
  minutes: whole(0, FACTS.minutes),
  killer: text(0, FACTS.killer),
  renderer: isRenderer,
  screen: (v) => typeof v === 'string' && /^\d{1,5}x\d{1,5}$/.test(v),
  fps: whole(0, FACTS.fps),
};
const WORD_FIELDS: Readonly<Record<string, Check>> = {
  about: oneOf(ABOUT),
  words: text(WORDS.min, WORDS.max, true),
  facts: (v) => v === null || shaped(v, FACT_FIELDS),
};
const COUNT_FIELDS: Readonly<Record<string, Check>> = {
  build: isBuild,
  steps: (v) =>
    Array.isArray(v) && v.length > 0 && v.length <= MAX_STEPS && v.every((told) => Array.isArray(told) && told.length === 2 && told.every((x) => typeof x === 'string')) &&
    new Set(v.map((told: readonly string[]) => told.join(' '))).size === v.length,
};

function parse(body: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body));
  } catch {
    return null;
  }
}
const read = (body: Uint8Array, fields: Readonly<Record<string, Check>>): unknown => {
  const v = parse(body);
  return shaped(v, fields) ? v : null;
};
export const readWord = (body: Uint8Array): Word | null => read(body, WORD_FIELDS) as Word | null;
/** A page of a later release may tell a step that is not on this list yet. It is left out, and what else came with it counts. */
export function readCount(body: Uint8Array): Count | null {
  const count = read(body, COUNT_FIELDS) as Count | null;
  const steps = count?.steps.filter(([step, value]) => isTold(step, value)) ?? [];
  return count && steps.length > 0 ? { build: count.build, steps } : null;
}
