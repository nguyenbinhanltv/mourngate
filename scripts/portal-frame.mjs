// Plays a build for a portal where it will stand: in a frame, in a folder of a server that is not that of the page around it.
// node scripts/portal-frame.mjs itch|crazygames [--only webgpu,gl,...] [--size 1280x720] [--out artifacts/portal]
// Run `node scripts/portal.mjs <portal>` first. Writes pictures to --out, and exits 1 when something does not hold.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, sep } from 'node:path';
import { gzipSync } from 'node:zlib';
import { launch, watch } from './browser.mjs';

const [portal, ...args] = process.argv.slice(2);
const opt = (k, d) => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1] : d);
const dir = `dist-${portal}`;
if (!portal || !existsSync(join(dir, 'index.html'))) { console.error(`there is no ${dir}: run node scripts/portal.mjs itch|crazygames first`); process.exit(64); }
if (!process.env.IN_SLOT) {
  const r = spawnSync(process.execPath, ['scripts/slot.mjs', 'chromium', '1', '--max', '200', '--tied', '--', process.execPath, ...process.argv.slice(1)], { stdio: 'inherit', env: { ...process.env, IN_SLOT: '1' } });
  process.exit(r.status ?? 1);
}

const out = opt('out', 'artifacts/portal');
const [width, height] = opt('size', '1280x720').split('x').map(Number);
mkdirSync(out, { recursive: true });

// ------------------------------------------------------------------------------------------------------------- servers

/** One server under two names. For the browser localhost and 127.0.0.1 are two sites that share nothing, as the page of a portal and the server with its games are. */
const PORT = 4314;
const PAGE = `http://localhost:${PORT}/`;
const FOLDER = '/html/1234567-890/';
const GAME = `http://127.0.0.1:${PORT}${FOLDER}`;

/** What itch.io writes around a game: read from six of its pages on 2027-01-02. It has no sandbox. */
const OPEN = 'frameborder="0" allow="autoplay; fullscreen *; geolocation; microphone; camera; midi; monetization; xr-spatial-tracking; gamepad; gyroscope; accelerometer; xr; cross-origin-isolated; web-share" allowtransparency="true" allowfullscreen="true" webkitallowfullscreen="true" mozallowfullscreen="true" msallowfullscreen="true" scrolling="no"';
/** A frame that gives as little as the game can live with: no gamepad, no full screen, no clipboard. */
const NARROW = 'sandbox="allow-scripts allow-same-origin allow-popups" allow="gamepad \'none\'; fullscreen \'none\'; clipboard-write \'none\'" scrolling="no"';
const around = (query, frame) => `<!doctype html><title>A portal</title><body style="margin:0;height:3000px;background:#333;color:#ddd"><p id="bar" style="margin:0;height:40px">Another page</p><iframe id="game_drop" width="${width}" height="${height}" style="border:0;display:block" src="${GAME}index.html${query}" ${frame}></iframe><p>More of the page</p></body>`;

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp', '.ogg': 'audio/ogg', '.txt': 'text/plain; charset=utf-8', '.glb': 'model/gltf-binary' };
/** Listed once, so that large and small letters count as on the servers of the portals. */
const files = new Map(readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name)).map((f) => [f.slice(dir.length + 1).split(sep).join('/'), f]));
const isZipped = (bytes) => bytes[0] === 0x1f && bytes[1] === 0x8b;
/** Bytes on the way, by address. itch.io compresses models too, and says so when a file came compressed; of the other we assume neither. */
const sent = new Map();
const KIND = portal === 'itch' ? /\.(?:html|js|css|json|glb)$/ : /\.(?:html|js|css|json)$/;
let frame = { query: '', attributes: '' };
const server = createServer((ask, answer) => {
  const url = new URL(ask.url, `http://${ask.headers.host}`);
  if (url.hostname === 'localhost') return answer.writeHead(200, { 'content-type': 'text/html' }).end(around(frame.query, frame.attributes));
  const name = url.pathname.startsWith(FOLDER) ? decodeURIComponent(url.pathname.slice(FOLDER.length)) : '';
  const path = files.get(name);
  if (!path) return answer.writeHead(404, { 'content-type': 'text/html' }).end('<!doctype html><title>Nothing here</title>');
  let bytes = readFileSync(path);
  const head = { 'content-type': TYPES[extname(name)] ?? 'application/octet-stream', 'cache-control': 'max-age=3600' };
  if (KIND.test(name)) {
    if (!isZipped(bytes)) bytes = gzipSync(bytes, { level: 9 });
    head['content-encoding'] = 'gzip';
  }
  sent.set(url.href, bytes.length);
  return answer.writeHead(200, head).end(bytes);
});
await new Promise((ready, fail) => server.once('error', fail).listen(PORT, '127.0.0.1', ready));

// -------------------------------------------------------------------------------------------------------------- checks

const NO_STORAGE = () => Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('The request is insecure.', 'SecurityError'); } });
const NO_WEBGPU = () => { if (navigator.gpu) navigator.gpu.requestAdapter = () => Promise.resolve(null); };
const RUNS = {
  webgpu: { backend: 'webgpu', attributes: OPEN },
  gl: { backend: 'webgl2', attributes: OPEN, query: '&gl=1' },
  'no-storage': { backend: 'webgpu', attributes: OPEN, before: NO_STORAGE, forgets: true },
  narrow: { backend: 'webgl2', attributes: NARROW, before: NO_WEBGPU, narrow: true },
};

/** `miss` takes what does not hold, and the play goes on: one look should show everything that is wrong. */
async function play(name, run, page, note, miss) {
  const ensure = (ok, text) => { if (!ok) miss(text); };
  const shot = (what) => page.screenshot({ path: join(out, `${portal}-${name}-${what}.png`) });
  const framed = () => page.frames().find((f) => f.url().startsWith(GAME));
  await page.goto(PAGE);
  let game = framed() ?? await page.waitForEvent('framenavigated', (f) => f.url().startsWith(GAME));
  const until = async (what, seconds = 30) => {
    for (const end = Date.now() + seconds * 1000; !(await game.evaluate(what)); await page.waitForTimeout(50)) if (Date.now() > end) throw new Error(`not within ${seconds} s: ${what}`);
  };
  const scrolled = async (after) => { await page.waitForTimeout(120); const y = await page.evaluate('scrollY'); ensure(y === 0, `${after} moved the page around the game by ${y} px`); await page.evaluate('scrollTo(0, 0)'); };
  await until('window.__game?.loading >= 1 && __game.panel === "title" && performance.getEntriesByName("first frame").length > 0', 60);
  const first = await game.evaluate(() => [location.href, ...performance.getEntriesByType('resource').filter((r) => r.startTime < performance.getEntriesByName('first frame')[0].startTime).map((r) => r.name)]);
  note('first load MB', +(first.reduce((n, url) => n + (sent.get(url) ?? 0), 0) / 1e6).toFixed(2));
  const backend = await game.evaluate('__game.backend');
  ensure(backend === run.backend, `runs on ${backend}, not on ${run.backend}`);
  ensure((await game.evaluate(() => { try { return !navigator.getGamepads(); } catch { return true; } })) === !!run.narrow, 'the frame does not treat gamepads as it should');
  const title = await game.evaluate(() => document.querySelector('.title')?.textContent ?? '');
  ensure(/saves nothing/.test(title) === !!run.forgets, run.forgets ? 'the title does not say that the hero is lost' : 'the title says that the hero is lost, and he is not');
  await page.waitForTimeout(600);
  await shot('title');

  // The keys that a page scrolls with, at the title, in the settings and in the game.
  const KEYS = ['ArrowDown', 'ArrowUp', 'ArrowRight', 'Space', 'PageDown', 'End'];
  await game.getByRole('button', { name: 'Settings' }).click();
  await until('__game.panel === "settings"');
  await page.waitForTimeout(400);
  await shot('settings');
  const filling = game.getByRole('switch', { name: 'Full screen' });
  const full = await filling.count();
  ensure(full === (portal === 'itch' && !run.narrow ? 1 : 0), full ? 'a switch for the full screen where there should be none' : 'no switch for the full screen');
  if (full) for (const on of [true, false]) {
    await filling.click();
    await until(`(document.fullscreenElement !== null) === ${on}`, 5).catch(() => miss(`the switch does not turn the full screen ${on ? 'on' : 'off'}`));
    await page.waitForTimeout(500);
    if (on) await shot('full');
  }
  const licences = await game.evaluate(async () => { const a = document.querySelector('.form a'); const r = await fetch(a.href); return [a.href, r.status, (await r.text()).includes('MIT')]; });
  ensure(licences[1] === 200 && licences[2], `the licences are not at ${licences[0]}`);
  for (const key of KEYS) { await page.keyboard.press(key); await scrolled(`${key} in the settings`); }
  await page.mouse.move(width / 2, height / 2);
  await page.mouse.wheel(0, 400);
  await scrolled('the wheel over the settings');
  await page.keyboard.press('Escape');
  await until('__game.panel === "title"');
  // A switch may have moved under the keys.
  await game.getByRole('button', { name: /Mourngate$/ }).click();
  await until('__game.panel === null && __game.loading >= 1');
  await game.evaluate(() => { __game.world.debug.god = true; });
  for (const key of KEYS) { await page.keyboard.press(key); await scrolled(`${key} in the game`); }
  await page.mouse.wheel(0, 400);
  await scrolled('the wheel over the game');

  const at = () => game.evaluate(() => { const { x, z } = __game.world.hero; return [x, z]; });
  const way = async (work) => { const [x, z] = await at(); await work(); const [u, v] = await at(); return Math.hypot(u - x, v - z); };
  await page.waitForTimeout(600);
  const walked = await way(async () => { await page.keyboard.down('KeyD'); await page.waitForTimeout(700); });
  note('walked m', +walked.toFixed(1));
  ensure(walked > 1.5, 'the keys do not walk');
  // A click beside the game takes the keys away: whoever held one must not walk on for ever.
  await page.mouse.click(300, 20);
  await page.waitForTimeout(300);
  ensure(await page.evaluate('document.activeElement === document.body'), 'the focus did not leave the game');
  const ran = await way(() => page.waitForTimeout(500));
  ensure(ran < 0.1, `he walks on alone for ${ran.toFixed(1)} m`);
  await page.keyboard.up('KeyD');
  await page.mouse.click(width / 2 + 120, height / 2);
  await page.waitForTimeout(500);
  const again = await way(async () => { await page.keyboard.down('KeyA'); await page.waitForTimeout(700); await page.keyboard.up('KeyA'); });
  ensure(again > 1.5, 'a click into the game does not give the keys back');
  const menu = await game.evaluate(() => new Promise((done) => { addEventListener('contextmenu', (e) => setTimeout(() => done(e.defaultPrevented)), { once: true }); document.getElementById('stage').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); }));
  ensure(menu, 'the right button opens the menu of the browser');
  for (const key of ['KeyQ', 'KeyE', 'KeyR']) { await page.keyboard.press(key); await page.waitForTimeout(350); }
  await shot('fight');

  // The same player comes back later.
  await game.evaluate(() => { __game.setSettings({ shake: 0.4 }); __game.save(); });
  // A message in front of everything keeps the keys for itself. Space is its button.
  await game.evaluate('__game.onLost()');
  for (const key of KEYS.filter((k) => k !== 'Space')) { await page.keyboard.press(key); await scrolled(`${key} under a message`); }
  await shot('message');
  await page.reload();
  game = framed();
  await until('window.__game?.loading >= 1 && __game.panel === "title"', 60);
  ensure((await game.evaluate('__game.profile.settings.shake')) === (run.forgets ? 1 : 0.4), run.forgets ? 'the save is there although nothing was stored' : 'the save is gone after a reload');
}

/** What Chromium says about the frame itself, in words that no game can change; and about a title that takes the focus before the first click, which a narrow frame refuses. */
const NOISE = /^Unrecognized feature: |^Allow attribute will take precedence|focus-without-user-activation|WebGPU is not available, running under WebGL2/;
let bad = 0;
const only = opt('only', '').split(',').filter(Boolean);
const browser = await launch();
try {
  for (const [name, run] of Object.entries(RUNS)) {
    if (only.length && !only.includes(name)) continue;
    const context = await browser.newContext({ viewport: { width, height: height + 80 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const problems = [];
    const facts = {};
    const seen = watch(page);
    // Whatever the game asks for has to lie in its own folder.
    page.on('request', (r) => { if (r.url() !== PAGE && !/^(?:data|blob):/.test(r.url()) && !(r.url().startsWith(GAME) && files.has(decodeURIComponent(new URL(r.url()).pathname.slice(FOLDER.length))))) problems.push({ kind: 'outside', text: r.url() }); });
    if (run.before) await page.addInitScript(run.before);
    frame = { query: `?test=1${run.query ?? ''}`, attributes: run.attributes };
    const miss = (text) => problems.push({ kind: 'miss', text });
    const from = Date.now();
    try {
      await play(name, run, page, (k, v) => { facts[k] = v; }, miss);
    } catch (e) {
      miss(e.message.split('\n')[0]);
      await page.screenshot({ path: join(out, `${portal}-${name}-fail.png`) }).catch(() => {});
    }
    problems.push(...seen.filter((p) => !NOISE.test(p.text)));
    const ok = problems.length === 0;
    if (!ok) bad++;
    console.log(`${ok ? 'PASS' : 'FAIL'} ${portal} ${name} ${((Date.now() - from) / 1000).toFixed(1)}s ${JSON.stringify(facts)}`);
    for (const p of problems.slice(0, 20)) console.log(`   [${p.kind}] ${p.text.slice(0, 400)}`);
    await context.close();
  }
} finally {
  await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 3000))]);
  server.close();
}
process.exit(bad ? 1 : 0);
