/// <reference types="vitest/config" />
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin, type ResolvedConfig } from 'vite';
import { configDefaults } from 'vitest/config';
import { packGlb } from './scripts/pack-glb';

/** For the scripts and checks, which look it up under this name and compare what a server sends with it. The game does not ask for it. */
const PLAIN = 'manifest.json';
/** Sent compressed. Sounds and pictures are compressed already. */
const SHRINKS = /\.(glb|json)$/;

/** cantor.glb becomes cantor.1a2b3c4d.glb, from the contents alone: the same bytes keep their name in every release. */
export function hashedName(path: string, bytes: Uint8Array): string {
  const ext = extname(path);
  return `${path.slice(0, path.length - ext.length)}.${createHash('sha256').update(bytes).digest('hex').slice(0, 8)}${ext}`;
}

/**
 * Packs the models that dist/assets has from public/, renames all files there, and writes the new names into index.html as
 * <script type="application/json" id="asset-table" data-mb="45">{"characters/cantor/cantor.glb":"characters/cantor/cantor.1a2b3c4d.glb", ...}.
 * It is data and not code, so `script-src 'self'` lets it pass. src/game/core/asset-url.ts reads it.
 * The release stands beside it as data-build, where the build is told its commit: the Dockerfile does that.
 * `zipped`: the models lie there compressed once more, for a portal that counts the bytes of every file (`glbBytes` opens them).
 */
export function assetNames(zipped = false): Plugin {
  let config: ResolvedConfig;
  let table: Record<string, string> = {};
  /** What the packed models are on the way. */
  const packed = new Map<string, { bytes: number; sha256: string }>();
  return {
    name: 'mourngate:asset-names',
    apply: 'build',
    configResolved(c) { config = c; },
    transformIndexHtml() {
      const own = join(config.publicDir, 'assets');
      // Vite has made its copy by now. The names come from the bytes of that copy: somebody may be installing a model.
      const from = config.build.write ? join(resolve(config.root, config.build.outDir), 'assets') : own;
      const files = readdirSync(own, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && !f.name.startsWith('.'))
        .map((f) => join(f.parentPath, f.name).slice(own.length + 1).split(sep).join('/')).filter((f) => f !== PLAIN).sort();
      table = {};
      let sent = 0;
      for (const f of files) {
        let bytes: Uint8Array<ArrayBuffer> = Uint8Array.from(readFileSync(join(from, f)));
        if (f.endsWith('.glb')) {
          bytes = new Uint8Array(packGlb(bytes.buffer));
          if (zipped) bytes = new Uint8Array(gzipSync(bytes, { level: 9 }));
          packed.set(f, { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
          if (config.build.write) writeFileSync(join(from, f), bytes);
        }
        table[f] = hashedName(f, bytes);
        sent += SHRINKS.test(f) ? gzipSync(bytes).length : bytes.length;
      }
      const build = process.env.COMMIT?.slice(0, 7);
      return [{ tag: 'script', attrs: { type: 'application/json', id: 'asset-table', 'data-mb': String(Math.ceil(sent / 5e6) * 5), ...(build && { 'data-build': build }) }, children: JSON.stringify(table), injectTo: 'head' }];
    },
    writeBundle({ dir }) {
      for (const [plain, hashed] of Object.entries(table)) renameSync(join(dir!, 'assets', plain), join(dir!, 'assets', hashed));
      const list = join(dir!, 'assets', PLAIN);
      if (!existsSync(list)) return;
      const all = JSON.parse(readFileSync(list, 'utf8')) as { assets: { path: string }[] };
      for (const a of all.assets) Object.assign(a, packed.get(a.path));
      writeFileSync(list, `${JSON.stringify(all, null, 2)}\n`);
    },
  };
}

/**
 * The font of the Vietnamese version is made out of somebody else's, so its licence stands among those of the libraries.
 * `post`: Vite writes its own list in the same step. Not in writeBundle, or scripts/verify.mjs would take every dist/ for an old one.
 */
export function fontLicence(): Plugin {
  let config: ResolvedConfig;
  return {
    name: 'mourngate:font-licence',
    apply: 'build',
    configResolved(c) { config = c; },
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        const { license } = config.build;
        const list = typeof license === 'object' ? bundle[license.fileName] : undefined;
        if (list?.type !== 'asset') this.error('there is no list of licences to write that of the font into');
        const text = readFileSync(join(config.publicDir, 'assets/fonts/OFL.txt'), 'utf8').replaceAll('\r\n', '\n').trim();
        list.source = `${list.source}\n## Vollkorn - 5.000 (OFL-1.1)\n\nThe font of the Vietnamese version is a part of it, changed for this game.\n\n${text}\n`;
      },
    },
  };
}

/** Builds for the page of a portal, by `--mode`; src/game/core/portal.ts says what differs in the game. */
const PORTALS = ['itch', 'crazygames'];

export default defineConfig(({ mode }) => ({
  plugins: [react(), assetNames(mode === 'crazygames'), fontLicence()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  // `node server/main.ts` beside it takes messages and counts (docs/deployment.md, section 8). As an object, because the short form
  // would tell the server another host than the browser did, and it compares the two. Without the server they fail as they do on a bad line.
  server: { port: 5188, proxy: { '/api': { target: 'http://localhost:8081' } } },
  // Without this Vite also reads the pages of working copies under artifacts, and packs their React beside ours: two of them, and no hook works.
  optimizeDeps: { entries: ['index.html', 'dev/*.html'] },
  // Several checks may run at the same time on one desktop. The limit is there to end a test that hangs, not to judge a busy machine.
  // Working copies under artifacts carry tests of their own.
  // The machines of GitHub are three times slower than a desk, and not always equally slow.
  test: { maxWorkers: 3, testTimeout: process.env.CI ? 60_000 : 20_000, exclude: [...configDefaults.exclude, 'artifacts/**'] },
  build: {
    target: 'es2023',
    chunkSizeWarningLimit: 1600,
    // The licences of three and React ask that their texts go along with every copy.
    license: { fileName: PORTALS.includes(mode) ? 'licenses.txt' : 'licenses.md' },
    rollupOptions: { output: { manualChunks: (id) => (id.includes('/three/') ? 'three' : id.includes('/react') ? 'react' : undefined) } },
  },
}));
