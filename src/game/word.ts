import { FACTS, HEROES, WORD_PATH, WORDS, type Facts, type Word } from '@/contracts/server';
import type { GameApi } from './api';
import { BUILD } from './core/asset-url';
import { OWN_SERVER } from './core/portal';
import { runDetail } from './run-detail';
import { nodeRank, SKILL_TREES } from './systems/skill-tree';

/** "Tell the ringer": what a player writes, the facts that may go along, and the way to the small server. */

/** Names of what the hero has learned beyond what everybody has, with the rank where there are several. */
function learned(game: Pick<GameApi, 'profile'>): string {
  const { classId, skills } = game.profile;
  const ranks = skills[classId]!;
  return SKILL_TREES[classId]!.filter((n) => nodeRank(ranks, n) > n.freeRank).map((n) => (n.maxRank > 1 ? `${n.name} ${nodeRank(ranks, n)}` : n.name)).join(', ');
}

/** The facts of this moment. Nothing else about the player or his device is ever read for a message. */
export function factsOf(game: Pick<GameApi, 'profile' | 'world' | 'run' | 'backend' | 'fps'>): Facts {
  const { profile, world, run } = game;
  const killer = world && runDetail(world).killer;
  return {
    build: BUILD,
    run: run?.kind ?? 'campaign',
    tier: run?.tier ?? profile.tier,
    level: profile.level,
    hero: HEROES[profile.classId]!,
    skills: learned(game),
    minutes: Math.min(FACTS.minutes, Math.floor((world?.run.time ?? 0) / 60)),
    killer: killer ? `${killer.name}: ${killer.attack}`.slice(0, FACTS.killer) : '',
    renderer: game.backend === 'webgpu' ? 'webgpu' : 'webgl2',
    screen: `${Math.round(innerWidth)}x${Math.round(innerHeight)}`,
    fps: Math.min(FACTS.fps, Math.round(game.fps)),
  };
}

/** What the player typed or pasted, as the server takes it: no control characters but the end of a line. */
export const plainWords = (text: string): string => text.replace(/\r\n?/g, '\n').replace(/\t/g, ' ').replace(/[^\P{Cc}\n]|\p{Cs}/gu, '').trim();
export const fits = (words: string): boolean => words.length >= WORDS.min && words.length <= WORDS.max;

/** Milliseconds until a message that got no answer counts as lost. */
const PATIENCE = 12_000;
/** `late`: too many voices in this hour. `lost`: it did not get through, whatever the reason. */
export type Fate = 'sent' | 'late' | 'lost';
export async function sendWord(word: Word): Promise<Fate> {
  if (!OWN_SERVER) return 'lost';
  try {
    const { status } = await fetch(WORD_PATH, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(word), credentials: 'omit', signal: AbortSignal.timeout(PATIENCE),
    });
    // Exactly this: a page that stands in for the server, as in a hotel, says 200.
    return status === 204 ? 'sent' : status === 429 ? 'late' : 'lost';
  } catch {
    return 'lost';
  }
}
