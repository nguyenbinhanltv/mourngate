// Photographs fixed moments of the game, each with a switch of src/game/core/looks.ts off and on.
// node scripts/rounds/shoot.mjs --out artifacts/rounds/r01 [--look name,name | --without name,name] [--scenes snow-walk,hall] [--seeds 1,2] [--film 8x60] [--list]
//   --look      two pictures of every moment: <scene>.<seed>.old.jpg with these switches off, .new.jpg with them on. Left out: one picture, .new.jpg
//   --without   switches that stay off in both
//   --seeds     the places and fights of a scene: each seed is another one (default 1,2)
//   --film NxM  N pictures with M ms between them instead of one, as one sheet; for everything that moves
//   --replay    plays each moment twice from its start, for a switch that changes what happens and not only how it looks
//   --size      1280x720 by default
//   --gl        on WebGL 2 instead of WebGPU
// The clock and the random numbers are the script's own, so a moment is the same in every run and on every machine.
// Writes numbers.json next to the pictures: brightness, contrast, fine detail, edges and near-black share of each.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'vite';
import { launch, watch } from '../browser.mjs';
import { measure } from '../histogram.mjs';
import { SCENES, stageScenes } from './scenes.mjs';

const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1] : d);
const list = (k, d = '') => opt(k, d).split(',').filter(Boolean);
if (args.includes('--list')) { for (const [k, v] of Object.entries(SCENES)) console.log(`${k.padEnd(14)} ${v}`); process.exit(0); }
const out = opt('out');
const scenes = list('scenes', Object.keys(SCENES).join());
const unknown = scenes.filter((s) => !SCENES[s]);
if (!out || unknown.length) { console.error(out ? `no scene "${unknown.join('", "')}"; --list names them` : '--out is missing'); process.exit(64); }
if (!process.env.IN_SLOT) {
  const r = spawnSync(process.execPath, ['scripts/slot.mjs', 'chromium', '1', '--max', '290', '--tied', '--', process.execPath, ...process.argv.slice(1)], { stdio: 'inherit', env: { ...process.env, IN_SLOT: '1' } });
  process.exit(r.status ?? 1);
}
const [width, height] = opt('size', '1280x720').split('x').map(Number);
const seeds = list('seeds', '1,2').map(Number);
const looks = list('look');
const film = opt('film')?.split('x').map(Number);
mkdirSync(out, { recursive: true });

const server = await createServer({ server: { port: 0, hmr: false, watch: null }, logLevel: 'error', cacheDir: 'node_modules/.vite/rounds', optimizeDeps: { entries: ['index.html'] } });
await server.listen();
const browser = await launch();
const numbers = {};
let bad = 0;
try {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  const problems = watch(page);
  await page.goto(`http://localhost:${server.httpServer.address().port}/?test=1${args.includes('--gl') ? '&gl=1' : ''}&without=${opt('without', '')}`, { waitUntil: 'load' });
  await page.waitForFunction('window.__game && window.__game.loading >= 1 && window.__game.panel === "title"', null, { timeout: 90000 });
  await page.evaluate(() => __game.openPanel(null));
  await page.evaluate(() => __game.views.actors.prefetch());
  await page.evaluate(stageScenes);
  for (const scene of scenes) for (const seed of seeds) {
    const shots = await page.evaluate((o) => S.take(o), { scene, seed, looks, film, replay: args.includes('--replay') });
    for (const [state, { w, h, px, jpg }] of Object.entries(shots)) {
      const name = `${scene}.${seed}.${state}`;
      writeFileSync(join(out, `${name}.jpg`), Buffer.from(jpg, 'base64'));
      const s = measure({ w, h, ch: 4, px: Buffer.from(px, 'base64') }, film ? 'none' : 'hud');
      numbers[name] = { mean: s.mean, median: s.p50, contrast: s.p95 - s.p5, detail: s.detail, edges: s.edges, black: s.below16, white: s.p99, saturation: s.satMean };
      console.log(name.padEnd(28), Object.entries(numbers[name]).map(([k, v]) => `${k} ${v.toFixed(k === 'black' || k === 'saturation' ? 3 : 1)}`).join('  '));
    }
  }
  if (await page.evaluate(() => __game.views.stage.lost)) throw new Error('the GPU device was lost: the pictures after that are empty');
  for (const p of problems) console.log(`[${p.kind}] ${p.text}`);
  bad = problems.some((p) => p.kind === 'pageerror' || p.kind === 'error') ? 1 : 0;
  writeFileSync(join(out, 'numbers.json'), `${JSON.stringify(numbers, null, 1)}\n`);
} finally {
  await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 3000))]);
  await Promise.race([server.close(), new Promise((r) => setTimeout(r, 2000))]);
}
process.exit(bad);
