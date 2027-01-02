import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FACTS, HEROES, LOCAL, WORDS, type Facts } from '@/contracts/server';
import type { GameApi, Place } from '@/game/api';
import { ClassId } from '@/game/core/ids';
import { createWorld } from '@/game/sim/create';
import { spawnEnemy } from '@/game/sim/enemies';
import { damageHero } from '@/game/sim/combat';
import { blame } from '@/game/sim/ledger';
import { createProfile } from '@/game/systems/profile';
import { buildMourngate } from '@/game/systems/levels/mourngate';
import { SKILL_TREES } from '@/game/systems/skill-tree';
import { createStats } from '@/game/systems/stats';
import { computeStats } from '@/game/systems/stats-compute';
import { factLines } from '@/game/ui/panels/word';
import { factsOf, fits, plainWords, sendWord } from '@/game/word';
import { Limits } from '../server/limits';
import { createService } from '../server/service';
import { Reader, Store } from '../server/store';
import { readWord } from '../server/validate';

/** What a game shows of itself, with a name and a history that are nobody's business. */
function game(classId: number): Pick<GameApi, 'profile' | 'world' | 'run' | 'backend' | 'fps'> & { world: NonNullable<GameApi['world']> } {
  const profile = createProfile('Ann Who Plays');
  profile.classId = classId;
  profile.level = 23;
  const stats = createStats();
  computeStats(profile, stats);
  const world = createWorld(buildMourngate(), stats, 5);
  world.run.time = 7 * 60 + 59;
  return { profile, world, run: { kind: 'dungeon', tier: 3 }, backend: 'webgpu', fps: 58.6 };
}
const passes = (facts: Facts): unknown => readWord(Buffer.from(JSON.stringify({ about: 'good', words: 'A word for the ringer.', facts })));

beforeEach(() => {
  vi.stubGlobal('innerWidth', 1536.4);
  vi.stubGlobal('innerHeight', 864);
});
afterEach(() => vi.unstubAllGlobals());

describe('the facts', () => {
  it('are these and no others, and the server takes them', () => {
    const g = game(ClassId.Rimebinder);
    const facts = factsOf(g);
    expect(facts).toEqual({ build: LOCAL, run: 'dungeon', tier: 3, level: 23, hero: 'rimebinder', skills: '', minutes: 7, killer: '', renderer: 'webgpu', screen: '1536x864', fps: 59 });
    expect(passes(facts)).not.toBeNull();
    expect(JSON.stringify(facts)).not.toContain('Ann');
  });

  it('name what struck him down and what he has learned', () => {
    const g = game(ClassId.Penitent);
    const foe = spawnEnemy(g.world, 0, g.world.hero.x + 1, g.world.hero.z, 0, 0, -1, false);
    g.world.hero.hp = 1;
    damageHero(g.world, 1e6, foe, 0, 0, blame(g.world, foe, 0));
    const [one, many] = [SKILL_TREES[0]!.find((n) => n.maxRank === 1 && n.freeRank === 0 && n.kind !== 'hub')!, SKILL_TREES[0]!.find((n) => n.maxRank > 2)!];
    g.profile.skills[0] = { [one.id]: 1, [many.id]: 3 };
    const { killer, skills } = factsOf(g);
    expect(g.world.run.deaths).toBe(1);
    expect(killer).toMatch(/^[A-Z][\w' -]+: [A-Z][\w' -]+$/);
    expect(skills.split(', ').sort()).toEqual([one.name, `${many.name} 3`].sort());
  });

  it('are taken from every place a hero can be in', () => {
    const places: Record<Place, true> = { campaign: true, dungeon: true, bossrush: true, waves: true, yard: true };
    for (const kind of Object.keys(places) as Place[]) expect(passes({ ...factsOf(game(0)), run: kind }), kind).not.toBeNull();
  });

  it('fit in for a hero who has learned everything and plays for days', () => {
    for (const classId of [ClassId.Penitent, ClassId.Rimebinder]) {
      const g = game(classId);
      g.profile.skills[classId] = Object.fromEntries(SKILL_TREES[classId]!.map((n) => [n.id, n.maxRank]));
      g.world.run.time = 1e7;
      const facts = factsOf({ ...g, fps: 5000 });
      expect(facts.skills.length).toBeLessThanOrEqual(FACTS.skills);
      expect(passes(facts)).not.toBeNull();
    }
  });

  it('are all shown to the player before he sends them', () => {
    const facts: Facts = { build: '1a2b3c4', run: 'bossrush', tier: 2, level: 31, hero: 'penitent', skills: 'Requiem 2', minutes: 17, killer: 'Osmund: Falling bell', renderer: 'webgl2', screen: '1920x1080', fps: 44 };
    const shown = factLines(facts).map(([name, text]) => `${name}: ${text}`).join('\n');
    const said: Record<keyof Facts, string> = { build: '1a2b3c4', run: 'Trial of Bells', tier: 'Contrition', level: 'level 31', hero: 'Penitent', skills: 'Requiem 2', minutes: '17 minutes', killer: 'Osmund: Falling bell', renderer: 'WebGL 2', screen: '1920x1080', fps: '44 frames a second' };
    for (const [fact, text] of Object.entries(said)) expect(shown, fact).toContain(text);
    expect(Object.keys(said).sort()).toEqual(Object.keys(factsOf(game(0))).sort());
    expect(factLines({ ...facts, run: 'yard' })[0]![1]).toMatch(/^The Practice Yard, /);
    for (const hero of HEROES) expect(factLines({ ...facts, hero })[1]![1].toLowerCase()).toContain(hero);
  });
});

describe('the words', () => {
  it('lose what the server would refuse, and nothing else', () => {
    expect(plainWords('  One\r\ntwo\rthree\tfour\u0000\u001b[31m\u0085 \ud83d five 🔔 ệ\n ')).toBe('One\ntwo\nthree four[31m  five 🔔 ệ');
    for (const text of ['\ud83d'.repeat(20) + 'ten letters', 'a\u009b'.repeat(WORDS.min)]) expect(readWord(Buffer.from(JSON.stringify({ about: 'good', words: plainWords(text), facts: null })))).not.toBeNull();
    expect([fits('x'.repeat(WORDS.min - 1)), fits('x'.repeat(WORDS.min)), fits('x'.repeat(WORDS.max)), fits('x'.repeat(WORDS.max + 1))]).toEqual([false, true, true, false]);
  });

  it('are sent only when the server says exactly that it has them', async () => {
    const word = { about: 'good', words: 'A word for the ringer.', facts: null } as const;
    const answer = async (a: Response | Error): Promise<string> => {
      vi.stubGlobal('fetch', async () => { if (a instanceof Error) throw a; return a; });
      return sendWord(word);
    };
    expect(await answer(new Response(null, { status: 204 }))).toBe('sent');
    expect(await answer(new Response(null, { status: 429 }))).toBe('late');
    for (const status of [200, 400, 403, 404, 413, 503]) expect(await answer(new Response('<!doctype html>', { status })), String(status)).toBe('lost');
    expect(await answer(new TypeError('offline'))).toBe('lost');
  });

  it('reach the real server as the page sends them', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'mourngate-word-'));
    const store = new Store(folder, Date.now);
    const server = createService({ store, limits: new Limits(Date.now), now: Date.now, log: () => {} });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const real = fetch;
    // What a browser adds by itself.
    vi.stubGlobal('fetch', (path: string, init: RequestInit) => real(origin + path, { ...init, headers: { ...(init.headers as Record<string, string>), Origin: origin } }));
    const facts = factsOf(game(0));
    expect(await sendWord({ about: 'unfair', words: plainWords('Con ma đứng yên.\r\nTwice.'), facts })).toBe('sent');
    const reader = new Reader(folder);
    expect([...reader.words('')]).toMatchObject([{ about: 'unfair', words: 'Con ma đứng yên.\nTwice.', facts }]);
    reader.close();
    await new Promise((r) => { server.close(r); server.closeAllConnections(); });
    store.close();
    rmSync(folder, { recursive: true });
  });
});
