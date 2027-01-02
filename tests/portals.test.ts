import { inflateRawSync, crc32 } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as Portal from '@/game/core/portal';
// @ts-expect-error a script without types
import { faults, PORTALS } from '../scripts/portal-rules.mjs';
// @ts-expect-error a script without types
import { zip } from '../scripts/zip.mjs';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('the files of a build', () => {
  const PAGE = `<html><head><link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E" /><script type="module" src="./assets/index-AAAAAAAA.js"></script>
    <link rel="stylesheet" href="./assets/index-BBBBBBBB.css"><script type="application/json" id="asset-table" data-mb="5">{"env/arch.glb":"env/arch.1a2b3c4d.glb"}</script></head><body><a href="">Try again</a></body></html>`;
  const good = (): Record<string, string> => ({
    'index.html': PAGE,
    'licenses.txt': 'MIT, see https://github.com/mrdoob/three.js',
    'assets/index-AAAAAAAA.js': 'import("./late-CCCCCCCC.js"); new Worker(new URL(`work-DDDDDDDD.js`,import.meta.url)); const a="./licenses.txt", b="http://www.w3.org/2000/svg", c="/", d=[`assets/late-CCCCCCCC.js`];',
    'assets/late-CCCCCCCC.js': '1',
    'assets/work-DDDDDDDD.js': '1',
    'assets/index-BBBBBBBB.css': '.a{background:url("data:image/svg+xml,%3Csvg fill=\'url(%23i)\'/%3E")}.b{background:url(./wood-EEEEEEEE.webp)}',
    'assets/wood-EEEEEEEE.webp': 'w',
    'assets/env/arch.1a2b3c4d.glb': 'g',
  });
  const judge = (portal: string, change: Record<string, string | Buffer | null> = {}): string[] =>
    faults(portal, new Map(Object.entries({ ...good(), ...change }).filter(([, v]) => v !== null).map(([k, v]) => [k, typeof v === 'string' ? Buffer.from(v) : v]))) as string[];

  it('pass when every address leads to one of them', () => {
    for (const portal of Object.keys(PORTALS as object)) expect(judge(portal), portal).toEqual([]);
  });

  it.each<[string, Record<string, string | null>, RegExp]>([
    ['an address at the root of the server in the page', { 'index.html': PAGE.replace('./assets/index-AAAAAAAA.js', '/assets/index-AAAAAAAA.js') }, /index\.html asks for \/assets\/index-AAAAAAAA\.js, which begins at the root/],
    ['one in the program', { 'assets/late-CCCCCCCC.js': 'const a={href:`/licenses.md`}' }, /late-CCCCCCCC\.js asks for \/licenses\.md, which begins at the root/],
    ['a question to a server of ours', { 'assets/late-CCCCCCCC.js': 'fetch("/api/word",{method:"POST"})' }, /late-CCCCCCCC\.js asks for \/api\/word, which begins at the root/],
    ['one that carries something', { 'assets/late-CCCCCCCC.js': 'fetch(`/api/word?kind=${k}`);new Image().src="/seen?"+k' }, /asks for \/api\/word\?kind=, which begins at the root[^]*asks for \/seen\?, which/],
    ['a font of another server', { 'assets/index-BBBBBBBB.css': '@font-face{src:url(https://fonts.test/a.woff2)}' }, /loads https:\/\/fonts\.test\/a\.woff2 from another server/],
    ['a picture that is not there', { 'assets/wood-EEEEEEEE.webp': null }, /there is no assets\/wood-EEEEEEEE\.webp/],
    ['a name with another capital letter', { 'assets/env/arch.1a2b3c4d.glb': null, 'assets/env/Arch.1a2b3c4d.glb': 'g' }, /there is no assets\/env\/arch\.1a2b3c4d\.glb/],
    ['two names that one computer takes for one', { 'assets/env/Arch.1a2b3c4d.glb': 'g' }, /are one file where large and small letters count the same/],
    ['a part of the program that is missing', { 'assets/late-CCCCCCCC.js': null }, /there is no assets\/late-CCCCCCCC\.js/],
    ['a worker that is missing', { 'assets/work-DDDDDDDD.js': null }, /there is no assets\/work-DDDDDDDD\.js/],
    ['what the Finder leaves behind', { 'assets/.DS_Store': 'x' }, /\.DS_Store is no name/],
    ['a name with a blank', { 'assets/a b.ogg': 'x' }, /a b\.ogg is no name/],
    ['a page without the names of the assets', { 'index.html': PAGE.replace('asset-table', 'table') }, /no table of the asset names/],
    ['no page', { 'index.html': null }, /no index\.html/],
    ['our own address', { 'assets/late-CCCCCCCC.js': 'open("https://mourngate.alandev.io.vn/")' }, /has the address of our own site/],
    ['too many of them', Object.fromEntries(Array.from({ length: 1500 }, (_, i) => [`assets/${i}.ogg`, 'x'])), /1508 files, and \w+ takes 1[05]00/],
  ])('do not pass with %s', (_, change, says) => {
    for (const portal of Object.keys(PORTALS as object)) expect(judge(portal, change).join('\n'), portal).toMatch(says);
  });

  it('may weigh more on one portal than on the other, and name our source code there', () => {
    const heavy = { 'assets/heavy.ogg': Buffer.alloc(51e6) };
    expect(judge('itch', heavy)).toEqual([]);
    expect(judge('crazygames', heavy)).toEqual([expect.stringMatching(/51\.0 MB in all/), expect.stringMatching(/heavy\.ogg has 51\.0 MB/)]);
    const code = { 'assets/late-CCCCCCCC.js': 'open("https://github.com/nguyenbinhanltv/mourngate")' };
    expect(judge('itch', code)).toEqual([]);
    expect(judge('crazygames', code)).toEqual([expect.stringMatching(/our source code/)]);
  });
});

describe('the zip', () => {
  const FILES: [string, Buffer][] = [['index.html', Buffer.from('a'.repeat(5000))], ['assets/a.ogg', Buffer.from([1, 2, 3])], ['assets/empty.txt', Buffer.alloc(0)]];

  it('gives every file back, by the list at its end', () => {
    const z = zip(FILES) as Buffer;
    const end = z.length - 22;
    expect([z.toString('latin1', end, end + 4), z.readUInt16LE(end + 10)]).toEqual(['PK\x05\x06', 3]);
    let at = z.readUInt32LE(end + 16);
    const out = FILES.map(() => {
      const [method, sum, packed, size, name, head] = [z.readUInt16LE(at + 10), z.readUInt32LE(at + 16), z.readUInt32LE(at + 20), z.readUInt32LE(at + 24), z.readUInt16LE(at + 28), z.readUInt32LE(at + 42)];
      const path = z.toString('utf8', at + 46, at + 46 + name);
      expect([z.toString('latin1', head, head + 4), z.toString('utf8', head + 30, head + 30 + name)]).toEqual(['PK\x03\x04', path]);
      const body = z.subarray(head + 30 + name, head + 30 + name + packed);
      const bytes = method === 8 ? inflateRawSync(body) : body;
      expect([bytes.length, crc32(bytes)]).toEqual([size, sum]);
      at += 46 + name;
      return [path, Buffer.from(bytes)];
    });
    expect(out).toEqual(FILES);
    expect(z.length).toBeLessThan(600);
  });

  it('is the same for the same files', () => {
    expect((zip(FILES) as Buffer).equals(zip(FILES) as Buffer)).toBe(true);
  });
});

describe('a copy of the game on a portal', () => {
  const load = async (mode: string, base = './'): Promise<typeof Portal> => {
    vi.stubEnv('MODE', mode);
    vi.stubEnv('BASE_URL', base);
    vi.stubGlobal('location', { origin: 'https://game.test', pathname: '/here/' });
    return import('@/game/core/portal');
  };

  it('has no address of its own, and licences that every server shows', async () => {
    for (const mode of ['itch', 'crazygames']) {
      const { page, LICENCES } = await load(mode);
      expect([page(), LICENCES]).toEqual([null, './licenses.txt']);
      vi.resetModules();
    }
    const { page, LICENCES } = await load('production', '/');
    expect([page(), LICENCES]).toEqual(['https://game.test/here/', '/licenses.md']);
  });
});
