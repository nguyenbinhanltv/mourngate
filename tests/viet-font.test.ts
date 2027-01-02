import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { build, parseAst, type PluginOption } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AssetManifest } from '@/contracts/asset-manifest.schema';
import config, { fontLicence } from '../vite.config';
import { VIET, vietWidth } from './viet-width';

const ROOT = join(import.meta.dirname, '..');
const FONTS = join(ROOT, 'public/assets/fonts');
const read = (file: string): string => readFileSync(join(ROOT, file), 'utf8');
const under = (dir: string, kind: RegExp): string[] => readdirSync(join(ROOT, dir), { recursive: true, encoding: 'utf8' }).filter((f) => kind.test(f)).map((f) => join(dir, f));
const licence = read('public/assets/fonts/OFL.txt').replaceAll('\r\n', '\n').trim();
const WEIGHTS = [400, 600, 700] as const;

describe('the font of the Vietnamese version', () => {
  const file = readFileSync(join(FONTS, 'viet.woff2'));

  it('is small, and the numbers of these tests were measured in it', () => {
    expect(file.toString('latin1', 0, 4)).toBe('wOF2');
    expect(file.length).toBeLessThanOrEqual(60_000);
    expect(createHash('sha256').update(file).digest('hex')).toBe(VIET.font);
  });

  it('has every letter of Vietnamese in one piece', () => {
    const tones = ['', '\u0300', '\u0301', '\u0303', '\u0309', '\u0323'];
    const small = [...'aăâeêioôơuưy'].flatMap((vowel) => tones.map((tone) => (vowel + tone).normalize('NFC'))).concat('đ');
    const letters = small.flatMap((c) => [c, c.toLocaleUpperCase('vi')]);
    expect([new Set(letters).size, letters.every((c) => c.length === 1)]).toEqual([146, true]);
    for (const w of WEIGHTS) expect(letters.filter((c) => !(VIET.width[w][c]! > 0))).toEqual([]);
  });

  it('has every sign of a keyboard, and every other one that a text of the game has today', () => {
    const signs = new Set(Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).concat([...'\u00a0–—‘’“”…·×−°']));
    const walk = (node: unknown): void => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (typeof node !== 'object' || node === null) return;
      const { type, value } = node as { type?: string; value?: unknown };
      const text = type === 'TemplateElement' ? (value as { cooked: string }).cooked : type === 'Literal' || type === 'JSXText' ? value : '';
      if (typeof text === 'string') for (const c of text) if (c > '~') signs.add(c);
      for (const child of Object.values(node)) walk(child);
    };
    for (const f of under('src', /\.tsx?$/)) walk(parseAst(read(f), { lang: f.endsWith('x') ? 'tsx' : 'ts' }));
    expect(signs.has('↑')).toBe(true);
    for (const w of WEIGHTS) expect([...signs].filter((c) => !(VIET.width[w][c]! > 0))).toEqual([]);
  });

  it('has figures of one width, so that a clock stands still', () => {
    for (const w of WEIGHTS) expect(new Set([...'0123456789'].map((c) => VIET.width[w][c])).size).toBe(1);
    expect(vietWidth('1.111', 1)).toBeCloseTo(vietWidth('7.094', 1), 6);
  });

  it('keeps every accent apart from the one below it and from the letter before it', () => {
    for (const w of WEIGHTS) {
      expect(VIET['between accents'][w]).toBeGreaterThanOrEqual(36);
      expect(VIET['beside accents'][w]).toBeGreaterThanOrEqual(36);
      // The tilde of Vĩnh and Tĩnh would stand in the arm of the capital where the dot of an i has room.
      for (const first of 'VTY') expect(vietWidth(`${first}ĩnh`, 1, w), `${first}ĩnh`).toBeGreaterThan(vietWidth(`${first}inh`, 1, w) + 0.03);
    }
  });

  it('stays within the heights that the plates and lines of the game were planned for', () => {
    for (const w of WEIGHTS) {
      expect(VIET.highest[w]).toBeLessThanOrEqual(1100);
      expect(VIET.lowest[w]).toBeLessThanOrEqual(250);
      // Only brackets go deeper, by a third of a pixel in the text of the panels.
      expect(VIET['deepest sign'][w]).toBeLessThanOrEqual(280);
    }
  });

  it.each([['the name over an enemy', 2.3, 3.1, 700], ['a line of the log', 1.8, 2.45, 400]] as const)('is not cut in %s, where the line hides what stands out', (_, size, line, weight) => {
    const [up, down] = VIET.line.map((v) => v / 1000) as [number, number];
    const base = (line / size + up - down) / 2;
    expect(base).toBeGreaterThanOrEqual(VIET.highest[weight] / 1000);
    expect(line / size - base).toBeGreaterThanOrEqual(VIET['deepest sign'][weight] / 1000);
  });
});

describe('the longest Vietnamese names', () => {
  /** Letter-spacing falls to a quarter of the English one. */
  const TRACK = 0.25;
  // Place, room, size, weight, letter-spacing in em, text. Room, size and letter-spacing in u, which is a hundredth of the height of the picture. Titles are set in 600.
  it.each([
    ['a plate on the ground', 40.1, 2.05, 400, 0, 'Mũ Trùm Khấn Nguyện Mang Tim Băng'],
    ['the title of the map', 104, 3.3, 600, 0, 'PHÒNG THÁNH TÍCH PHỦ SƯƠNG GIÁ'],
    ['the name of a zone', 74, 2.4, 600, 0.14, 'PHÒNG THÁNH TÍCH PHỦ SƯƠNG GIÁ'],
    ['the name of an elite', 26, 1.95, 400, 0, 'Brannoch Kẻ Chưa Xưng Tội'],
    ['the bar of a great enemy', 49, 1.66, 600, 0.13 / 1.66, 'OSMUND, CA TRƯỞNG CHẾT ĐUỐI'],
    ['the card of a great enemy', 47.6, 3.3, 600, 0.1, 'CA TRƯỞNG CHẾT ĐUỐI'],
    ['a small card', 29, 2.4, 600, 0.04, 'CHUÔNG BÊN KIA NƯỚC'],
    ['a large card', 74.6, 3.6, 600, 0.05, 'NGƯỜI ĐÓNG QUAN TÀI ĐÃ YÊN NGHỈ'],
    ['a goal in the tracker', 29, 2.2, 700, 0, 'Ru Yên Kẻ Không Yên'],
  ] as const)('fit %s', (_, room, size, weight, track, text) => {
    expect(vietWidth(text, size, weight, track * TRACK)).toBeLessThanOrEqual(room);
  });

  it('are measured with the pairs that a browser moves together', () => {
    const apart = [...'Tầng'].reduce((sum, c) => sum + VIET.width[400][c]!, 0) / 1000;
    expect(vietWidth('Tầng', 1)).toBeLessThan(apart);
    expect(vietWidth('TÔ', 1, 600, 0.1)).toBeCloseTo(vietWidth('TÔ', 1, 600) + 0.2, 6);
    expect(() => vietWidth('鐘', 1)).toThrow('the font has no 鐘');
  });
});

describe('a font of somebody else', () => {
  const list = JSON.parse(read('public/assets/manifest.json')) as AssetManifest;
  let root = '';
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'font-licence-'));
    mkdirSync(join(root, 'public/assets'), { recursive: true });
    cpSync(FONTS, join(root, 'public/assets/fonts'), { recursive: true });
    writeFileSync(join(root, 'index.html'), '<!doctype html><script type="module" src="/main.js"></script>');
    writeFileSync(join(root, 'main.js'), 'console.log(1);');
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('is listed as such, with its licence beside it', () => {
    const fonts = list.assets.filter((a) => a.kind === 'font').map((a) => [a.path, a.source, a.licence]);
    expect(fonts).toEqual([['fonts/OFL.txt', 'upstream', 'third-party'], ['fonts/viet.woff2', 'upstream', 'third-party']]);
    // The file as the authors wrote it. Who changes it has to change this line too, and should not.
    expect(createHash('sha256').update(readFileSync(join(FONTS, 'OFL.txt'))).digest('hex')).toBe('53f9c99fa3d47f7d632a42ee7bab4a834a60a744f6026d676c3a223cef2b2ef3');
    expect(licence).toMatch(/^Copyright 2017 The Vollkorn Project Authors .*\n[^]*SIL OPEN FONT LICENSE Version 1\.1/);
    expect(read('NOTICE')).toMatch(/Vollkorn[^]*SIL Open Font License, Version 1\.1/);
  });

  it.each(['licenses.md', 'licenses.txt'])('has its whole licence in the %s of a build, after those of the libraries', async (fileName) => {
    await build({ root, configFile: false, logLevel: 'silent', plugins: [fontLicence()], build: { license: { fileName } } });
    const text = readFileSync(join(root, 'dist', fileName), 'utf8');
    expect(text).toMatch(/^# Licenses\n[^]*\n## Vollkorn - 5\.000 \(OFL-1\.1\)\n/);
    expect(text).toContain(licence);
  });

  it.each([['production', 'licenses.md'], ['itch', 'licenses.txt'], ['crazygames', 'licenses.txt']])('has it in the real build for %s', (mode, fileName) => {
    const { plugins, build: options } = config({ mode, command: 'build' });
    const names = (all: PluginOption): string[] => (Array.isArray(all) ? all.flatMap(names) : all && 'name' in all ? [all.name] : []);
    expect(names(plugins)).toContain(fontLicence().name);
    expect(options?.license).toEqual({ fileName });
  });

  it('stops a build that writes no licences', async () => {
    await expect(build({ root, configFile: false, logLevel: 'silent', plugins: [fontLicence()] })).rejects.toThrow('no list of licences');
  });

  it('is named by no page and no style sheet, so that only those who need it ask for it', () => {
    for (const f of ['index.html', ...under('src', /\.css$/)]) expect(read(f), f).not.toMatch(/woff2|viet\./);
  });
});

describe('the server', () => {
  it('has a type for every kind of file below assets/, and scripts/check-http.sh asks for the same one', () => {
    const block = /\btypes \{([^}]*)\}/.exec(read('deploy/nginx.conf'))![1]!;
    const types = Object.fromEntries([...block.matchAll(/(?:"([^"]+)"|(\S+)) ([a-z0-9 ]+);/g)].flatMap(([, quoted, plain, kinds]) => kinds!.split(' ').map((kind) => [kind, quoted ?? plain])));
    const asked = Object.fromEntries([.../const TYPES = \{(.*)\};/.exec(read('scripts/check-http.sh'))![1]!.matchAll(/(\w+): '([^']+)'/g)].map(([, kind, type]) => [kind, type]));
    const kinds = new Set(under('public/assets', /(?:^|\/)[^./][^/]*\.\w+$/).map((f) => extname(f).slice(1)));
    expect(kinds).toContain('woff2');
    for (const kind of kinds) expect([kind, types[kind]]).toEqual([kind, asked[kind]]);
    for (const kind of kinds) expect(types[kind], kind).toBeDefined();
  });
});
