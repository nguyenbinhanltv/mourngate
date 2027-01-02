import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FACTS, HEROES, MAX_BODY, MAX_STEPS, STEPS, WORDS, WORDS_KEPT, type Facts } from '@/contracts/server';
import { ClassId, ENEMY_ASSET } from '@/game/core/ids';
import { SCRIPTS } from '@/game/sim/boss';
import { buildMourngate } from '@/game/systems/levels/mourngate';
import { LEVEL_CAP } from '@/game/systems/stats-compute';
import { TIER_COUNT } from '@/game/systems/tiers';
import { Limits, LIMITS } from '../server/limits';
import { countsPage, wordsPage } from '../server/read';
import { createService } from '../server/service';
import { DAY, dayOf, fileIn, HOUR, Reader, Store } from '../server/store';

const ROOT = join(import.meta.dirname, '..');
const FACT: Facts = { build: '1a2b3c4', run: 'dungeon', tier: 1, level: 12, hero: 'penitent', skills: 'Cinder Cleave 3', minutes: 7, killer: 'Merewen the Unshriven: Falling bell', renderer: 'webgpu', screen: '1920x1080', fps: 60 };
const WORD = { about: 'broken', words: 'The gate did not open for me.', facts: FACT };
const COUNT = { build: '1a2b3c4', steps: [['opened', ''], ['zone', 'cloister']] };

let folder: string;
let port: number;
let now: number;
let logged: string[];
let store: Store;
let server: ReturnType<typeof createService>;
/** A service with a clock that only the test moves. */
async function serve(mostMb?: number): Promise<void> {
  store = new Store(folder, () => now, mostMb);
  server = createService({ store, limits: new Limits(() => now), now: () => now, log: (line) => logged.push(line) });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as AddressInfo).port;
}
async function stop(): Promise<void> {
  await new Promise((r) => { server.close(r); server.closeAllConnections(); });
  store.close();
}
beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'mourngate-server-'));
  now = Date.UTC(2027, 0, 2, 12);
  logged = [];
  await serve();
});
afterEach(async () => {
  await stop();
  rmSync(folder, { recursive: true, force: true });
});

interface Answer { status: number; text: string; headers: Record<string, unknown> }
type Headers = Record<string, string>;
/** What the browser of a player sends. A header that is '' is left out. */
const headersOf = (more: Headers): Headers =>
  Object.fromEntries(Object.entries({ 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}`, 'Sec-Fetch-Site': 'same-origin', ...more }).filter(([, v]) => v !== ''));
const ask = (method: string, path: string, body?: string | Uint8Array, more: Headers = {}): Promise<Answer> =>
  new Promise((done, fail) => {
    const req = request({ host: '127.0.0.1', port, method, path, headers: headersOf(more) }, (res) => {
      let text = '';
      res.on('data', (part: Buffer) => { text += part.toString(); });
      res.on('end', () => done({ status: res.statusCode!, text, headers: res.headers }));
    });
    req.on('error', fail);
    req.end(body);
  });
const post = (what: 'word' | 'count', body: unknown, more?: Headers): Promise<Answer> => ask('POST', `/api/${what}`, JSON.stringify(body), more);
/** From an address of its own each time, so that only what the test is about is limited. */
let visitor = 0;
const stranger = (): Headers => ({ 'CF-Connecting-IP': `10.${(visitor >> 16) & 255}.${(visitor >> 8) & 255}.${visitor++ & 255}` });
const fresh = async (what: 'word' | 'count', body: unknown): Promise<number> => (await post(what, body, stranger())).status;
const reader = <T>(read: (r: Reader) => T): T => { const r = new Reader(folder); const out = read(r); r.close(); return out; };
const words = (): string[] => reader((r) => [...r.words('')].map((w) => w.words));
const sums = (): Record<string, number> => reader((r) => Object.fromEntries(r.counts('').map((s) => [`${s.day} ${s.build} ${s.step} ${s.value}`.trim(), s.sum])));

describe('the door', () => {
  it('takes a message and a count, says that it is well, and answers to nothing else', async () => {
    const health = await ask('GET', '/api/healthz');
    expect([health.status, health.text]).toEqual([200, 'ok\n']);
    expect((await post('word', WORD)).status).toBe(204);
    expect((await post('count', COUNT)).status).toBe(204);
    for (const path of ['/', '/api', '/api/', '/api/words', '/api/counts', '/api/word/', '/api/word?all=1', '/api/../api/word', '/api/healthz?', '/__proto__', '/constructor', '/mourngate.db', '/api/%77ord', '//api/word']) {
      expect((await ask('GET', path)).status, path).toBe(404);
      expect((await ask('POST', path, JSON.stringify(WORD))).status, path).toBe(404);
    }
    for (const [method, path] of [['GET', '/api/word'], ['PUT', '/api/word'], ['DELETE', '/api/count'], ['OPTIONS', '/api/word'], ['POST', '/api/healthz']] as const) expect((await ask(method, path)).status, `${method} ${path}`).toBe(405);
    expect(words()).toHaveLength(1);
  });

  it('opens for a page of its own host alone', async () => {
    const own = `127.0.0.1:${port}`;
    const strange: Headers[] = [
      { Origin: '' }, { Origin: 'null' }, { Origin: 'https://example.org' }, { Origin: `http://${own}.example.org` }, { Origin: `http://127.0.0.1:${port + 1}` }, { Origin: `ftp://${own}` },
      { 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' }, { 'Sec-Fetch-Site': 'none' },
    ];
    for (const more of strange) {
      const { status, headers } = await post('word', WORD, more);
      expect(status, JSON.stringify(more)).toBe(403);
      expect(headers['access-control-allow-origin']).toBeUndefined();
    }
    // Browsers of some years ago do not send the second of the two.
    expect((await post('word', WORD, { 'Sec-Fetch-Site': '', Origin: `https://${own}` })).status).toBe(204);
  });

  it('reads plain JSON only', async () => {
    for (const type of ['', 'text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data', 'application/jsonp', 'application/json; charset=utf-16']) expect((await post('word', WORD, { 'Content-Type': type })).status, type).toBe(415);
    expect((await post('word', WORD, { 'Content-Encoding': 'gzip' })).status).toBe(415);
    expect((await post('word', WORD, { 'Content-Type': 'application/json;charset=UTF-8' })).status).toBe(204);
  });

  it('closes before a body that is too long, announced or not', async () => {
    const announced = await new Promise<number>((done, fail) => {
      const req = request({ host: '127.0.0.1', port, method: 'POST', path: '/api/word', headers: headersOf({ 'Content-Length': '2000000000' }) }, (res) => done(res.statusCode!));
      req.on('error', fail);
      req.flushHeaders();
    });
    expect(announced).toBe(413);
    const long = JSON.stringify({ ...WORD, words: 'x'.repeat(MAX_BODY) });
    expect((await ask('POST', '/api/word', long)).status).toBe(413);
    expect((await ask('POST', '/api/word', long, { 'Transfer-Encoding': 'chunked' })).status).toBe(413);
    // Spaces after the value are good JSON: the limit counts bytes, and the last one still passes.
    const text = JSON.stringify(WORD);
    expect((await ask('POST', '/api/word', text.padEnd(MAX_BODY))).status).toBe(204);
    expect((await ask('POST', '/api/word', text.padEnd(MAX_BODY + 1))).status).toBe(413);
  });

  it('cuts off whoever sends slowly or stops in the middle, and goes on', async () => {
    expect([server.headersTimeout, server.requestTimeout, server.maxConnections]).toEqual([5000, 10_000, 256]);
    server.requestTimeout = 300;
    const said = await new Promise<string>((done) => {
      let text = '';
      const line = connect(port, '127.0.0.1', () => line.write(`POST /api/word HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nOrigin: http://127.0.0.1:${port}\r\nContent-Type: application/json\r\nContent-Length: 300\r\n\r\n{"about":`));
      line.on('data', (part) => { text += part.toString(); });
      line.on('close', () => done(text));
    });
    expect(said).toMatch(/^HTTP\/1\.1 (408|400) /);
    await new Promise<void>((done) => {
      const line = connect(port, '127.0.0.1', () => { line.write(`POST /api/word HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nOrigin: http://127.0.0.1:${port}\r\nContent-Type: application/json\r\nContent-Length: 300\r\n\r\n{"ab`); setTimeout(() => line.destroy(), 50); });
      line.on('close', () => done());
    });
    expect((await post('word', WORD)).status).toBe(204);
    expect(words()).toHaveLength(1);
    expect(logged).toEqual([]);
  });
});

describe('a message', () => {
  it('is kept as it was written, with the day and its facts', async () => {
    const text = 'Con ma thứ hai đứng yên. 鐘が鳴る 🔔\n\n"She" said: \\ <b>no</b>\'; DROP TABLE words; --';
    expect(await fresh('word', { ...WORD, words: text })).toBe(204);
    expect(await fresh('word', { ...WORD, about: 'good', facts: null })).toBe(204);
    expect(reader((r) => [...r.words('')])).toEqual([
      { day: '2027-01-02', about: 'broken', words: text, facts: FACT },
      { day: '2027-01-02', about: 'good', words: WORD.words, facts: null },
    ]);
  });

  it('fits in whatever letters it is written in, with the longest facts there are', async () => {
    const facts = { ...FACT, skills: 'x'.repeat(FACTS.skills), killer: 'ệ'.repeat(FACTS.killer), tier: FACTS.tier, level: FACTS.level, minutes: FACTS.minutes, fps: FACTS.fps, screen: '99999x99999', run: 'bossrush', hero: 'rimebinder' };
    const body = { ...WORD, words: 'ệ'.repeat(WORDS.max), facts };
    expect(Buffer.byteLength(JSON.stringify(body))).toBeLessThan(MAX_BODY);
    expect(await fresh('word', body)).toBe(204);
  });

  it('is refused when a single thing about it is wrong', async () => {
    const wrong: Record<string, unknown> = {
      'no object': [WORD], 'nothing': null, 'a number': 7, 'a text': 'broken', 'empty': {},
      'no words': { about: 'broken', facts: null }, 'no facts': { about: 'broken', words: WORD.words }, 'one field more': { ...WORD, name: 'Ann' },
      'another kind': { ...WORD, about: 'boring' }, 'kind of another type': { ...WORD, about: ['broken'] },
      'too short': { ...WORD, words: 'too short' }, 'too short without spaces': { ...WORD, words: `short${' '.repeat(40)}` }, 'too long': { ...WORD, words: 'x'.repeat(WORDS.max + 1) },
      'words of another type': { ...WORD, words: { length: 20 } }, 'a list of words': { ...WORD, words: ['The gate did not open.'] },
      'a colour for the terminal': { ...WORD, words: 'The gate \u001b[31mdid not open' }, 'a bell': { ...WORD, words: 'The gate did not open\u0007' }, 'a zero': { ...WORD, words: 'The gate did\0not open' }, 'another control': { ...WORD, words: 'The gate did\u009bnot open' },
      'half a letter': { ...WORD, words: 'The gate did not open \ud83d' },
      'facts as a list': { ...WORD, facts: [] }, 'facts as a text': { ...WORD, facts: 'none' }, 'a fact more': { ...WORD, facts: { ...FACT, userAgent: 'x' } },
    };
    for (const key of Object.keys(FACT)) wrong[`no ${key}`] = { ...WORD, facts: { ...FACT, [key]: undefined } };
    const bad: Record<keyof Facts, unknown[]> = {
      build: ['', '1a2b3c', '1A2B3C4', '1a2b3c4d', 7], run: ['tower', '', 0], tier: [-1, 6, 1.5, '1', null], level: [0, 51, '12'], hero: ['Penitent', '', 0], skills: ['x'.repeat(FACTS.skills + 1), 'a\nb', []],
      minutes: [-1, 0.5, 6001, '7'], killer: ['x'.repeat(FACTS.killer + 1), 'a\u001bb', null], renderer: ['webgl', ''], screen: ['1920', '1920x', 'x1080', '1920x1080x2', '123456x1', 1920], fps: [-1, 1001, 59.9, '60'],
    };
    for (const [key, list] of Object.entries(bad)) for (const v of list) wrong[`${key} ${JSON.stringify(v)}`.slice(0, 60)] = { ...WORD, facts: { ...FACT, [key]: v } };
    for (const [why, body] of Object.entries(wrong)) expect(await fresh('word', body), why).toBe(400);
    expect(words()).toEqual([]);
  });

  it('is refused when it is no JSON at all, or brings keys that every object has', async () => {
    const text = JSON.stringify(WORD);
    const broken: (string | Uint8Array)[] = [
      '', ' ', '{', text.slice(0, -1), `${text}${text}`, `\ufeff{`, '['.repeat(8000), '{"a":'.repeat(1600), 'NaN', Buffer.concat([Buffer.from('{"about":"broken","words":"The gate did '), Buffer.from([0xff, 0xfe]), Buffer.from('not open","facts":null}')]),
      text.replace('{', '{"__proto__":{"about":"good"},'), text.replace('"about"', '"__proto__"'), text.replace('"about"', '"constructor"'), text.replace('"facts":{', '"facts":{"__proto__":{"x":1},'), text.replace('"fps"', '"toString"'),
      `{"__proto__":${text}}`, text.replace('{', '{"hasOwnProperty":1,'),
    ];
    for (const body of broken) expect((await ask('POST', '/api/word', body, stranger())).status, body.toString().slice(0, 50)).toBe(400);
    expect(words()).toEqual([]);
    expect(({} as { about?: string }).about).toBeUndefined();
    expect(logged).toEqual([]);
  });

  it('goes after 180 days, out of the bytes of the file as well', async () => {
    expect(WORDS_KEPT).toBe(180);
    const first = 'The very first message of all.';
    expect(await fresh('word', { ...WORD, words: first })).toBe(204);
    await fresh('count', COUNT);
    const bytes = (): string => readdirSync(folder).map((f) => readFileSync(join(folder, f), 'latin1')).join('');
    expect(bytes()).toContain(first);
    now += 179 * DAY;
    expect(await fresh('word', { ...WORD, words: 'The message of day 179.' })).toBe(204);
    expect(words()).toHaveLength(2);
    now += DAY;
    store.tidy();
    expect(words()).toEqual(['The message of day 179.']);
    expect(bytes()).not.toContain(first);
    // Also without the clock of the service, by whoever comes next. Sums stay.
    now += 179 * DAY;
    expect(await fresh('count', COUNT)).toBe(204);
    expect(words()).toEqual([]);
    expect(sums()['2027-01-02 1a2b3c4 opened']).toBe(1);
  });
});

describe('a count', () => {
  it('only raises sums of a day, a release, a step and a value', async () => {
    for (let i = 0; i < 5; i++) await fresh('count', COUNT);
    await fresh('count', { build: '9999999', steps: [['opened', ''], ['language', 'vi'], ['minutes', '5 to 14']] });
    now += DAY;
    await fresh('count', { ...COUNT, steps: [['opened', '']] });
    expect(sums()).toEqual({
      '2027-01-02 1a2b3c4 opened': 5, '2027-01-02 1a2b3c4 zone cloister': 5,
      '2027-01-02 9999999 language vi': 1, '2027-01-02 9999999 minutes 5 to 14': 1, '2027-01-02 9999999 opened': 1,
      '2027-01-03 1a2b3c4 opened': 1,
    });
    // There is no row for a visit, and no column that could tell one from another.
    const db = new DatabaseSync(fileIn(folder), { readOnly: true });
    const columns = db.prepare("SELECT m.name || '.' || c.name AS n FROM sqlite_master m, pragma_table_info(m.name) c WHERE m.type = 'table' ORDER BY 1").all().map((r) => r.n);
    db.close();
    expect(columns).toEqual(['counts.build', 'counts.day', 'counts.step', 'counts.sum', 'counts.value', 'words.about', 'words.day', 'words.facts', 'words.id', 'words.words']);
  });

  it('knows the steps and values of the list and no others', async () => {
    for (const [step, values] of Object.entries(STEPS)) for (const value of values ?? ['en', 'vi']) expect(await fresh('count', { ...COUNT, steps: [[step, value]] }), `${step} ${value}`).toBe(204);
    const before = sums();
    const wrong: Record<string, unknown> = {
      'no steps': { build: COUNT.build }, 'an empty list': { ...COUNT, steps: [] }, 'an object': { ...COUNT, steps: { opened: '' } }, 'a field more': { ...COUNT, visitor: 7 },
      'a step twice': { ...COUNT, steps: [['opened', ''], ['opened', '']] }, 'too many': { ...COUNT, steps: Array.from({ length: MAX_STEPS + 1 }, (_, i) => ['language', `a${String.fromCharCode(97 + (i % 26))}`]) },
      'another step': { ...COUNT, steps: [['name', 'Ann']] }, 'a key of every object': { ...COUNT, steps: [['constructor', '']] }, '__proto__': { ...COUNT, steps: [['__proto__', '']] },
      'another value': { ...COUNT, steps: [['zone', 'attic']] }, 'a value too much': { ...COUNT, steps: [['opened', 'yes']] }, 'no value': { ...COUNT, steps: [['opened']] }, 'three': { ...COUNT, steps: [['opened', '', '']] },
      'a long language': { ...COUNT, steps: [['language', 'vie']] }, 'a loud language': { ...COUNT, steps: [['language', 'VI']] }, 'a number': { ...COUNT, steps: [['fight', 1]] }, 'a list': { ...COUNT, steps: [[['opened'], '']] },
      'a page without a release': { ...COUNT, build: 'local' }, 'a long release': { ...COUNT, build: '1a2b3c4d' }, 'no release': { steps: COUNT.steps },
    };
    for (const [why, body] of Object.entries(wrong)) expect(await fresh('count', body), why).toBe(400);
    expect(sums()).toEqual(before);
    // A page of a later release knows more steps than this server. What both know is counted, and nothing else is kept.
    const later = { build: '7654321', steps: [['name', 'Ann'], ['fight', ''], ['zone', 'attic'], ['__proto__', '']] };
    expect(await fresh('count', later)).toBe(204);
    expect(Object.keys(sums()).filter((k) => !(k in before)).map((k) => k.slice(k.indexOf(' ') + 1))).toEqual(['7654321 fight']);
  });

  it('cannot be used to fill the disk with releases that never were', async () => {
    const languages = Array.from({ length: 26 }, (_, i) => ['language', `a${String.fromCharCode(97 + i)}`]);
    let status = 204;
    let n = 0;
    while (status === 204 && n < 200) status = await fresh('count', { build: String(1_000_000 + n++), steps: languages });
    expect(status).toBe(503);
    expect(Object.keys(sums()).length).toBeLessThanOrEqual(2000);
    // What has its sum already goes on, and so does the next day.
    expect(await fresh('count', { build: '1000000', steps: languages })).toBe(204);
    now += DAY;
    expect(await fresh('count', COUNT)).toBe(204);
  });
});

describe('a flood', () => {
  it('from one address is stopped, for that hour and that address', async () => {
    const me = { 'CF-Connecting-IP': '203.0.113.7' };
    for (let i = 0; i < LIMITS.word.address; i++) expect((await post('word', WORD, me)).status).toBe(204);
    const { status, text } = await post('word', WORD, me);
    expect([status, text]).toEqual([429, 'too often\n']);
    expect((await post('word', WORD, { 'CF-Connecting-IP': '203.0.113.8' })).status).toBe(204);
    // Counting has a measure of its own.
    expect((await post('count', COUNT, me)).status).toBe(204);
    now += HOUR;
    expect((await post('word', WORD, me)).status).toBe(204);
  });

  it('from one network of version 6 counts as one address, and the two ways to write an address of version 4 too', async () => {
    const from = async (address: string): Promise<number> => (await post('word', WORD, { 'CF-Connecting-IP': address })).status;
    for (let i = 0; i < LIMITS.word.address; i++) expect(await from(`2001:db8:0:7::${i + 1}`)).toBe(204);
    expect(await from('2001:0DB8::7:a:b:c:d')).toBe(429);
    expect(await from('2001:db8:0:8::1')).toBe(204);
    for (let i = 0; i < LIMITS.word.address; i++) expect(await from('198.51.100.9')).toBe(204);
    expect(await from('::ffff:198.51.100.9')).toBe(429);
    expect(await from('::ffff:198.51.100.10')).toBe(204);
  });

  it('of nonsense uses up what an address may ask, and nothing of what is left for the others', async () => {
    const me = { 'CF-Connecting-IP': '203.0.113.7' };
    for (let i = 0; i < LIMITS.word.address; i++) expect((await post('word', {}, me)).status).toBe(400);
    expect((await post('word', WORD, me)).status).toBe(429);
    for (let i = 0; i < LIMITS.word.all * 2; i++) await fresh('word', {});
    expect(await fresh('word', WORD)).toBe(204);
  });

  it('from everywhere is stopped for everybody, until the hour is over', async () => {
    for (let i = 0; i < LIMITS.word.all; i++) expect(await fresh('word', WORD)).toBe(204);
    expect((await post('word', WORD, stranger())).text).toBe('too many\n');
    expect(await fresh('count', COUNT)).toBe(204);
    now += HOUR;
    expect(await fresh('word', WORD)).toBe(204);
    expect(words()).toHaveLength(LIMITS.word.all + 1);
  });

  it('that lasts for weeks does not fill the disk, and counting goes on', async () => {
    await stop();
    await serve(0.5);
    const long = { ...WORD, words: 'ệ'.repeat(WORDS.max) };
    let kept = 0;
    let status = 204;
    for (; status === 204 && kept < 500; kept++) {
      if (kept % LIMITS.word.all === 0) now += HOUR;
      status = await fresh('word', long);
    }
    expect(status).toBe(503);
    expect(kept).toBeGreaterThan(20);
    expect(logged.at(-1)).toBe('could not answer: Full');
    expect((await ask('GET', '/api/healthz')).status).toBe(200);
    // For weeks: sixty releases with a sum for every letter do not fit into what messages would have left over by chance.
    const letters = Array.from({ length: 26 }, (_, i) => ['language', `a${String.fromCharCode(97 + i)}`]);
    for (let i = 0; i < 60; i++) expect(await fresh('count', { build: String(1_000_000 + i), steps: letters }), `release ${i}`).toBe(204);
    // One line in a minute, however many come.
    const lines = logged.length;
    for (let i = 0; i < 20; i++) await fresh('word', long);
    expect(logged).toHaveLength(lines);
    // Time makes room again.
    now += WORDS_KEPT * DAY;
    expect(await fresh('word', long)).toBe(204);
  });
});

describe('trouble with the disk', () => {
  it('full to the last byte: nothing is half written, and it goes on when there is room', async () => {
    await stop();
    await serve(0.1);
    const languages = (n: number): unknown => ({ build: '1a2b3c4', steps: Array.from({ length: 26 }, (_, i) => ['language', String.fromCharCode(97 + n, 97 + i)]) });
    let status = 204;
    let day = 0;
    for (; status === 204 && day < 400; day++) {
      now += DAY;
      status = await fresh('count', languages(day % 26));
    }
    expect(status).toBe(503);
    expect(logged.at(-1)).toMatch(/^could not answer: ERR_SQLITE_ERROR 13$/);
    // The bundle that did not fit left nothing behind.
    expect(Object.keys(sums()).length % 26).toBe(0);
    expect((await ask('GET', '/api/healthz')).status).toBe(200);
  });

  it('locked by somebody else: says so after a second, and goes on afterwards', async () => {
    const other = new DatabaseSync(fileIn(folder));
    other.exec('BEGIN IMMEDIATE');
    const t0 = performance.now();
    expect(await fresh('word', WORD)).toBe(503);
    expect(await fresh('count', COUNT)).toBe(503);
    expect(performance.now() - t0).toBeLessThan(6000);
    expect((await ask('GET', '/api/healthz')).status).toBe(200);
    other.exec('ROLLBACK');
    other.close();
    expect(await fresh('word', WORD)).toBe(204);
    expect(await fresh('count', COUNT)).toBe(204);
  });
});

describe('who it was', () => {
  it('reaches neither the disk nor the log nor the answer', async () => {
    const telling: Headers = {
      'CF-Connecting-IP': '203.0.113.77', 'X-Real-IP': '203.0.113.78', 'X-Forwarded-For': '203.0.113.79', 'User-Agent': 'Telltale/1.0', Cookie: 'who=ann-from-home', Referer: 'https://example.org/where-i-was', 'Accept-Language': 'tlh',
    };
    expect((await post('word', WORD, telling)).status).toBe(204);
    expect((await post('count', COUNT, telling)).status).toBe(204);
    for (let i = 0; i < 8; i++) await post('word', WORD, telling);
    const refused = await post('word', { no: 1 }, telling);
    const lost = new DatabaseSync(fileIn(folder));
    lost.exec('BEGIN IMMEDIATE');
    expect((await post('count', COUNT, telling)).status).toBe(503);
    lost.close();
    expect(logged).toHaveLength(1);
    expect(refused.headers['set-cookie']).toBeUndefined();
    const everything = [...readdirSync(folder).map((f) => readFileSync(join(folder, f), 'latin1')), logged.join('\n'), JSON.stringify(refused)].join('\n');
    expect(everything).toContain(WORD.words);
    for (const trace of ['203.0.113', 'Telltale', 'ann-from-home', 'where-i-was', 'tlh', '127.0.0.1']) expect(everything, trace).not.toContain(trace);
  });
});

describe('what the owner reads', () => {
  it('shows every message with its facts, and cannot be turned against his terminal', () => {
    const page = [...wordsPage([{ day: '2027-01-02', about: 'broken', words: 'One line\nand another', facts: FACT }, { day: '2027-01-03', about: 'good', words: 'a\u001b[2Jb\u202ec', facts: null }])].join('');
    for (const part of ['2027-01-02  broken', '    One line\n    and another', 'dungeon, tier 1, penitent, level 12, 7 min, struck down by Merewen the Unshriven: Falling bell', '1a2b3c4, webgpu, 1920x1080, 60 fps', 'skills: Cinder Cleave 3', 'a�[2Jb�c', 'no facts', '2 messages']) expect(page).toContain(part);
  });
  it('adds sums up in the order of the list, and splits them where he asks', () => {
    const sum = (day: string, build: string, step: string, value: string, n: number) => ({ day, build, step, value, sum: n });
    const list = [sum('2027-01-02', 'aaaaaaa', 'zone', 'choir', 2), sum('2027-01-02', 'aaaaaaa', 'opened', '', 5), sum('2027-01-03', 'bbbbbbb', 'opened', '', 7)];
    const table = (by: 'day' | 'build' | null): string[][] => countsPage(list, by).split('\n').map((l) => l.trim().split(/ {2,}/));
    expect(table(null)).toEqual([['sum'], ['opened', '12'], ['zone: choir', '2']]);
    expect(table('build')).toEqual([['aaaaaaa', 'bbbbbbb'], ['opened', '5', '7'], ['zone: choir', '2', '0']]);
    expect(table('day')[0]).toEqual(['2027-01-02', '2027-01-03']);
    expect(countsPage([], null)).toBe('nothing was counted');
  });
});

describe('the process itself', () => {
  /** As the pod runs it: Node alone, without any tool of this repository. */
  const start = async (): Promise<{ child: ChildProcess; said: () => string }> => {
    const child = spawn(process.execPath, ['server/main.ts'], { cwd: ROOT, env: { PATH: process.env.PATH, PORT: '0', DATA: folder }, stdio: ['ignore', 'pipe', 'pipe'] });
    let text = '';
    for (const pipe of [child.stdout, child.stderr]) pipe.on('data', (part: Buffer) => { text += part.toString(); });
    for (let i = 0; i < 200 && !/listening on \d+\n/.test(text); i++) await new Promise((r) => setTimeout(r, 50));
    port = Number(/listening on (\d+)/.exec(text)?.[1]);
    expect(port, text).toBeGreaterThan(0);
    return { child, said: () => text };
  };
  const gone = (child: ChildProcess): Promise<number | null> => new Promise((r) => child.exitCode === null && child.signalCode === null ? child.on('exit', r) : r(child.exitCode));
  const read = (...args: string[]): string => spawnSync(process.execPath, ['server/read.ts', ...args], { cwd: ROOT, env: { PATH: process.env.PATH, DATA: folder }, encoding: 'utf8' }).stdout;

  it('killed in the middle of writing, keeps everything it has said yes to', async () => {
    const first = await start();
    let yes = 0;
    let sent = 0;
    const many = Array.from({ length: 8 }, async () => {
      for (;;) {
        sent++;
        const status = await fresh('count', { build: '1a2b3c4', steps: [['opened', ''], ['fight', '']] }).catch(() => 0);
        if (status !== 204) return;
        yes++;
      }
    });
    await expect.poll(() => yes, { timeout: 10_000 }).toBeGreaterThan(150);
    first.child.kill('SIGKILL');
    await gone(first.child);
    await Promise.all(many);

    const second = await start();
    const kept = sums()[`${dayOf(Date.now())} 1a2b3c4 opened`]!;
    expect(kept).toBeGreaterThanOrEqual(yes);
    expect(kept).toBeLessThanOrEqual(sent);
    // Both steps of a bundle or none.
    expect(sums()[`${dayOf(Date.now())} 1a2b3c4 fight`]).toBe(kept);
    const db = new DatabaseSync(fileIn(folder), { readOnly: true });
    expect(db.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' });
    db.close();

    expect((await post('word', WORD, { 'CF-Connecting-IP': '203.0.113.77', 'User-Agent': 'Telltale/1.0' })).status).toBe(204);
    expect(read('words', '--since', '1d')).toContain(WORD.words);
    expect(read('counts')).toMatch(new RegExp(`^opened +${kept}$`, 'm'));
    second.child.kill('SIGTERM');
    expect(await gone(second.child)).toBe(0);
    // One line when it begins, one when it ends, nothing about anybody.
    expect(second.said().split('\n').map((l) => l.replace(/^\S+ /, '')).filter(Boolean)).toEqual([`listening on ${port}`, 'stopped']);
  });

  it('lets go of whoever still sends slowly when it has to end', async () => {
    const { child, said } = await start();
    const line = connect(port, '127.0.0.1', () => line.write(`POST /api/word HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nOrigin: http://127.0.0.1:${port}\r\nContent-Type: application/json\r\nContent-Length: 300\r\n\r\n{"ab`));
    line.on('error', () => {});
    const drip = setInterval(() => line.write(' '), 200);
    await new Promise((r) => setTimeout(r, 300));
    const t0 = performance.now();
    child.kill('SIGTERM');
    const code = await Promise.race([gone(child), new Promise((r) => setTimeout(r, 8000, 'still there'))]);
    clearInterval(drip);
    line.destroy();
    child.kill('SIGKILL');
    expect(code, said()).toBe(0);
    expect(performance.now() - t0).toBeLessThan(8000);
  }, 20_000);

  it('shows the owner a flood without more memory than the pod has left', () => {
    const db = new DatabaseSync(fileIn(folder));
    db.prepare("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 4000) INSERT INTO words (day, about, words, facts) SELECT '2027-01-02', 'broken', ?, ? FROM n")
      .run('ệ'.repeat(WORDS.max), JSON.stringify({ ...FACT, skills: 'x'.repeat(FACTS.skills) }));
    db.close();
    const { status, stdout } = spawnSync(process.execPath, ['--max-old-space-size=24', 'server/read.ts', 'words'], { cwd: ROOT, env: { PATH: process.env.PATH, DATA: folder }, encoding: 'utf8', maxBuffer: 1 << 26 });
    expect(status).toBe(0);
    expect(stdout.slice(-14)).toBe('4000 messages\n');
  }, 20_000);

  it('tells the owner how to ask', () => {
    expect(spawnSync(process.execPath, ['server/read.ts'], { cwd: ROOT, encoding: 'utf8' }).status).toBe(64);
    expect(spawnSync(process.execPath, ['server/read.ts', 'words', '--since', 'always'], { cwd: ROOT, encoding: 'utf8' }).stderr).toContain('usage');
  });
});

describe('the lists', () => {
  it('are those of the game', () => {
    expect(HEROES).toEqual(Object.entries(ClassId).sort(([, a], [, b]) => a - b).map(([name]) => name.toLowerCase()));
    expect([FACTS.tier, FACTS.level]).toEqual([TIER_COUNT - 1, LEVEL_CAP]);
    expect(STEPS.zone).toEqual(buildMourngate().zones.map((z) => z.id));
    expect(STEPS.met).toEqual(ENEMY_ASSET.filter((_, type) => SCRIPTS[type]));
  });
});
