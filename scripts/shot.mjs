// Screenshot any page of the project through its own throwaway vite server.
// node scripts/shot.mjs <path?query> <out.png> [--wait ms] [--size 1280x720] [--eval "js"] [--ready "js expr"] [--clip x,y,w,h] [--times ms,ms,...]
// --ready polls until the expression is truthy (max 20 s). --times takes several shots: out-<ms>.png.
// Prints console problems and the value of --eval. Exits 1 on page errors. Runs in the shared "chromium" queue (one job at a time, 90 s limit).
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createServer } from 'vite';
import { launch, watch } from './browser.mjs';

if (!process.env.IN_SLOT) {
  const r = spawnSync(process.execPath, ['scripts/slot.mjs', 'chromium', '1', '--max', '90', '--tied', '--', process.execPath, ...process.argv.slice(1)], { stdio: 'inherit', env: { ...process.env, IN_SLOT: '1' } });
  process.exit(r.status ?? 1);
}
const [path, out, ...rest] = process.argv.slice(2);
const opt = (k, d) => { const i = rest.indexOf(`--${k}`); return i < 0 ? d : rest[i + 1]; };
const [width, height] = opt('size', '1280x720').split('x').map(Number);
// A cache of its own, filled from the page of the game alone, as shoot.mjs does. Without `entries` vite reads every page below this folder, working
// copies under artifacts too, and then cut three.js into pieces in which the clustered lights found no function to write into: everything was black.
const server = await createServer({ server: { port: 0, hmr: false, watch: null }, logLevel: 'error', cacheDir: 'node_modules/.vite/shot', optimizeDeps: { entries: ['index.html'] } });
await server.listen();
const { port } = server.httpServer.address();
const browser = await launch();
let bad = 0;
try {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  page.setDefaultTimeout(20000);
  const problems = watch(page);
  await page.goto(`http://localhost:${port}/${path.replace(/^\//, '')}`, { waitUntil: 'load' });
  const ready = opt('ready');
  if (ready) await page.waitForFunction(ready, null, { timeout: 20000 }).catch(() => problems.push({ kind: 'pageerror', text: `--ready never became true: ${ready}` }));
  await page.waitForTimeout(Number(opt('wait', '1500')));
  mkdirSync(dirname(out), { recursive: true });
  const clip = opt('clip') ? (([x, y, w, h]) => ({ x, y, width: w, height: h }))(opt('clip').split(',').map(Number)) : undefined;
  const times = opt('times');
  if (times) {
    const t0 = Date.now();
    for (const t of times.split(',').map(Number)) { await page.waitForTimeout(Math.max(0, t - (Date.now() - t0))); await page.screenshot({ path: out.replace(/\.png$/, `-${t}.png`), clip }); }
  } else await page.screenshot({ path: out, clip });
  if (opt('eval')) console.log('eval:', JSON.stringify(await page.evaluate(opt('eval')), null, 1));
  for (const p of problems.slice(0, 12)) console.log(`[${p.kind}] ${p.text}`);
  bad = problems.some((p) => p.kind === 'pageerror') ? 1 : 0;
} finally {
  await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 3000))]);
  await Promise.race([server.close(), new Promise((r) => setTimeout(r, 2000))]);
}
process.exit(bad);
