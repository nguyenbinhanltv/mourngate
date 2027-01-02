import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { build } from 'vite';
import type * as Files from '@/game/core/asset-file';
import type * as Urls from '@/game/core/asset-url';
import type * as Loader from '@/game/render/character-loader';
import { unpackGlb } from '@/game/core/packed-glb';
import { assetNames, hashedName } from '../vite.config';

const TABLE = { 'characters/husk/husk.glb': 'characters/husk/husk.1a2b3c4d.glb', 'audio/audio-manifest.json': 'audio/audio-manifest.5e6f7a8b.json' };
type Core = typeof Urls & typeof Files;
/** The modules as a page sees them: with the table that a build wrote into index.html, or without one. */
async function load(table?: Record<string, string>, build?: string): Promise<Core> {
  vi.resetModules();
  if (table) vi.stubGlobal('document', { getElementById: (id: string) => (id === 'asset-table' ? { textContent: JSON.stringify(table), dataset: { mb: '45', build } } : null) });
  return { ...(await import('@/game/core/asset-url')), ...(await import('@/game/core/asset-file')) };
}
/** Answers with these, one after the other, and then with the last one again. */
function serve(...answers: (Response | Error)[]): { asked: [string, RequestInit | undefined][] } {
  const asked: [string, RequestInit | undefined][] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const a = answers[Math.min(asked.push([url, init]), answers.length) - 1]!;
    if (a instanceof Error) throw a;
    return a.clone();
  });
  return { asked };
}
const glb = (bytes = 64, says = bytes): Uint8Array<ArrayBuffer> => {
  const b = new Uint8Array(bytes);
  const head = new DataView(b.buffer);
  head.setUint32(0, 0x46546c67, true);
  head.setUint32(8, says, true);
  return b;
};
const page = (): Response => new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } });

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('addresses', () => {
  it('are plain without a table', async () => {
    const { assetUrl, LISTED } = await load();
    expect(LISTED).toBe(false);
    expect(assetUrl('characters/husk/husk.glb')).toBe('/assets/characters/husk/husk.glb');
    expect(assetUrl('/elsewhere/husk.glb')).toBe('/elsewhere/husk.glb');
  });

  it('come from the table of a build, and a file that is not in it has none', async () => {
    const { assetUrl, DOWNLOAD } = await load(TABLE);
    expect(assetUrl('characters/husk/husk.glb')).toBe('/assets/characters/husk/husk.1a2b3c4d.glb');
    expect(assetUrl('characters/weapon-mace_nail/weapon-mace_nail.glb')).toBeNull();
    expect(DOWNLOAD).toBe('up to 45 MB');
  });
});

describe('a file of a build', () => {
  /** How a request ends, with every pause skipped. */
  const outcome = async (ask: Promise<unknown>): Promise<unknown> => {
    const end = ask.catch((e: unknown) => e);
    await vi.runAllTimersAsync();
    return end;
  };
  beforeEach(() => void vi.useFakeTimers());

  it('is asked for again after a failure, past what the browser keeps, with a growing pause', async () => {
    const { readAsset, glbBytes } = await load(TABLE);
    const { asked } = serve(new TypeError('offline'), new Response(null, { status: 503 }), new Response(glb()));
    const start = Date.now();
    const file = await outcome(readAsset('characters/husk/husk.glb', glbBytes));
    expect((file as ArrayBuffer).byteLength).toBe(64);
    expect(asked.map(([url, init]) => [url, init?.cache])).toEqual([undefined, 'reload', 'reload'].map((cache) => ['/assets/characters/husk/husk.1a2b3c4d.glb', cache]));
    expect(Date.now() - start).toBe(2500);
  });

  it('is given up after three times', async () => {
    const { readAsset, glbBytes, LostFile } = await load(TABLE);
    const { asked } = serve(new TypeError('offline'));
    expect(await outcome(readAsset('characters/husk/husk.glb', glbBytes))).toBeInstanceOf(LostFile);
    expect(asked).toHaveLength(3);
  });

  it('is not asked for again after a 404', async () => {
    const { readAsset, glbBytes, LostFile } = await load(TABLE);
    const { asked } = serve(new Response(null, { status: 404 }));
    expect(await outcome(readAsset('characters/husk/husk.glb', glbBytes))).toBeInstanceOf(LostFile);
    expect(asked).toHaveLength(1);
  });

  it('does not pass when it was cut off, or when somebody else answered', async () => {
    const { readAsset, glbBytes, json, LostFile } = await load(TABLE);
    const { asked } = serve(new Response(glb(64, 4000)), page(), new Response(glb()));
    expect(await outcome(readAsset('characters/husk/husk.glb', glbBytes))).toBeInstanceOf(ArrayBuffer);
    expect(asked).toHaveLength(3);
    serve(page());
    expect(await outcome(readAsset('audio/audio-manifest.json', json, 2))).toBeInstanceOf(LostFile);
  });

  it('is opened when it lies there compressed, as for a portal that counts bytes, and a torn one is asked for again', async () => {
    const { readAsset, glbBytes } = await load(TABLE);
    const zipped = Uint8Array.from(gzipSync(glb(4000)));
    vi.useRealTimers();
    const { asked } = serve(new Response(zipped.slice(0, 30)), new Response(zipped));
    const file = await readAsset('characters/husk/husk.glb', glbBytes);
    expect([file?.byteLength, asked.length]).toEqual([4000, 2]);
  });

  it('that does not exist is not asked for, and the stand-in is there at once', async () => {
    await load(TABLE);
    const { asked } = serve(new Response(glb()));
    const { loadWeapon, loadCharacter } = await import('@/game/render/character-loader') as typeof Loader;
    expect((await loadWeapon('mace_nail')).bladeTo).toBeGreaterThan(0.3);
    expect((await loadCharacter('votary')).standIn).toBe(true);
    expect(asked).toEqual([]);
  });

  it('that is lost does not become a stand-in', async () => {
    const { LostFile } = await load({ ...TABLE, 'characters/husk/anim-events.json': 'characters/husk/anim-events.99999999.json' });
    serve(new TypeError('offline'));
    const { loadCharacter } = await import('@/game/render/character-loader') as typeof Loader;
    expect(await outcome(loadCharacter('husk'))).toBeInstanceOf(LostFile);
  });
});

describe('the release', () => {
  it('is the one that the build wrote into the page, and none where nobody did', async () => {
    expect((await load(TABLE, '1a2b3c4')).BUILD).toBe('1a2b3c4');
    for (const odd of [undefined, '', 'main', '1a2b3c4d']) expect((await load(TABLE, odd)).BUILD).toBe('local');
    vi.unstubAllGlobals();
    expect((await load()).BUILD).toBe('local');
  });
});

describe('without a table', () => {
  it('a file that does not come is one that nobody has made yet', async () => {
    const { readAsset, glbBytes, json } = await load();
    for (const answer of [new Response(null, { status: 404 }), page(), new TypeError('offline')]) {
      const { asked } = serve(answer);
      expect(await readAsset('characters/husk/husk.glb', glbBytes)).toBeNull();
      expect(await readAsset('env/ground/ground.json', json)).toBeNull();
      expect(asked).toHaveLength(2);
    }
  });
});

describe('the build', () => {
  let root = '';
  const put = (file: string, text: string): void => {
    mkdirSync(join(root, file, '..'), { recursive: true });
    writeFileSync(join(root, file), text);
  };
  const make = async (zipped = false): Promise<{ files: string[]; table: Record<string, string>; read: (f: string) => string }> => {
    await build({ root, configFile: false, logLevel: 'silent', plugins: [assetNames(zipped)] });
    const dist = join(root, 'dist');
    const read = (f: string): string => readFileSync(join(dist, f), 'utf8');
    const files = readdirSync(dist, { recursive: true, encoding: 'utf8' }).filter((f) => statSync(join(dist, f)).isFile()).sort();
    return { files, read, table: JSON.parse(/id="asset-table" data-mb="5">([^<]+)</.exec(read('index.html'))![1]!) as Record<string, string> };
  };
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'asset-names-'));
    put('index.html', '<!doctype html><html><head></head><body><script type="module" src="/main.js"></script></body></html>');
    put('main.js', 'console.log(1);');
    put('public/robots.txt', 'all');
    put('public/assets/manifest.json', '{"assets":[{"path":"env/arch.glb","bytes":1}]}');
    put('public/assets/audio/step.stone_1.ogg', 'step');
    put('public/assets/audio/audio-manifest.json', '{"files":["step.stone_1.ogg"]}');
    cpSync('public/assets/characters/weapon-falchion/weapon-falchion.glb', join(root, 'public/assets/env/arch.glb'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('names every file after its contents and writes the names into the page', async () => {
    const { files, table, read } = await make();
    expect(Object.keys(table)).toEqual(['audio/audio-manifest.json', 'audio/step.stone_1.ogg', 'env/arch.glb']);
    expect(table['audio/step.stone_1.ogg']).toMatch(/^audio\/step\.stone_1\.[0-9a-f]{8}\.ogg$/);
    const script = files.find((f) => f.endsWith('.js'))!;
    expect(files).toEqual([script, ...Object.values(table).map((f) => `assets/${f}`), 'assets/manifest.json', 'index.html', 'robots.txt'].sort());
    for (const [plain, hashed] of Object.entries(table)) if (!plain.endsWith('.glb')) expect(read(`assets/${hashed}`)).toBe(readFileSync(join(root, 'public/assets', plain), 'utf8'));
  });

  it('packs the models, and the name is that of the packed file', async () => {
    const { table } = await make();
    const [sent, own] = [join(root, 'dist/assets', table['env/arch.glb']!), join(root, 'public/assets/env/arch.glb')].map((f) => Uint8Array.from(readFileSync(f)).buffer) as [ArrayBuffer, ArrayBuffer];
    expect(table['env/arch.glb']).toBe(hashedName('env/arch.glb', new Uint8Array(sent)));
    expect(sent.byteLength).toBeLessThan(own.byteLength * 0.9);
    // What a server sends is compared with the list.
    const { assets } = JSON.parse(readFileSync(join(root, 'dist/assets/manifest.json'), 'utf8')) as { assets: { path: string; bytes: number }[] };
    expect(assets.find((x) => x.path === 'env/arch.glb')!.bytes).toBe(sent.byteLength);
    expect(unpackGlb(sent).byteLength).toBeGreaterThan(sent.byteLength);
    expect(unpackGlb(own)).toBe(own);
  });

  it('writes the release into the page and into nothing else', async () => {
    const before = await make();
    const own = before.read('index.html');
    expect(own).not.toContain('data-build');
    vi.stubEnv('COMMIT', '1a2b3c4d5e6f7a8b9c0d1a2b3c4d5e6f7a8b9c0d');
    await build({ root, configFile: false, logLevel: 'silent', plugins: [assetNames()] }).finally(vi.unstubAllEnvs);
    const page = readFileSync(join(root, 'dist/index.html'), 'utf8');
    expect(page).toContain('data-mb="5" data-build="1a2b3c4">');
    // scripts/check-http.sh knows the page of an image again by the same build without a release.
    const [, pattern = ''] = /replace\(\/(.+?)\/, ''\)/.exec(readFileSync(join(import.meta.dirname, '../scripts/check-http.sh'), 'utf8')) ?? [];
    expect(page.replace(new RegExp(pattern), '')).toBe(own);
    expect(readdirSync(join(root, 'dist'), { recursive: true, encoding: 'utf8' }).filter((f) => statSync(join(root, 'dist', f)).isFile()).sort()).toEqual(before.files);
  });

  it('compresses the packed models once more where a portal counts the bytes of every file', async () => {
    const plain = (await make()).table['env/arch.glb']!;
    const bytes = readFileSync(join(root, 'dist/assets', plain));
    const name = (await make(true)).table['env/arch.glb']!;
    const sent = readFileSync(join(root, 'dist/assets', name));
    expect(gunzipSync(sent).equals(bytes)).toBe(true);
    expect([sent.length < bytes.length * 0.9, name]).toEqual([true, hashedName('env/arch.glb', sent)]);
  });

  it('gives one new name when one sound changes, and leaves the scripts alone', async () => {
    const before = await make();
    put('public/assets/audio/step.stone_1.ogg', 'another step');
    const after = await make();
    expect(Object.keys(after.table).filter((f) => after.table[f] !== before.table[f])).toEqual(['audio/step.stone_1.ogg']);
    expect(after.files.filter((f) => !before.files.includes(f))).toEqual([`assets/${after.table['audio/step.stone_1.ogg']}`]);
  });
});
