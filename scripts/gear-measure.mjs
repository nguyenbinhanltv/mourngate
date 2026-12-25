// Changes helm, chest and class in the built game and counts what that costs: the rows "Triangles, draws", "No compile",
// "Frame time" (longest frame of a change) and "Memory" of docs/gear-on-body.md, section 7.
// node scripts/gear-measure.mjs [--gl] [--dist dist] [--seconds 60] [--out artifacts/gear-measure.json]
// Run `pnpm build` first. --dist: another build, to compare with. --seconds: how long he runs while the heap is watched, 0 = not.
// Exits 1 when a limit is broken. The clothes are put on the way the game does it, through Views.wear and Game.selectClass.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { preview } from 'vite';
import { launch, until, watch } from './browser.mjs';

const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1] : d);
const gl = args.includes('--gl');
const out = opt('out', `artifacts/gear-measure${gl ? '-gl' : ''}.json`);
if (!process.env.IN_SLOT) {
  const r = spawnSync(process.execPath, ['scripts/slot.mjs', 'chromium', '1', '--max', '230', '--tied', '--', process.execPath, ...process.argv.slice(1)], { stdio: 'inherit', env: { ...process.env, IN_SLOT: '1' } });
  process.exit(r.status ?? 1);
}

/** Counts what the page asks the graphics card for. Runs before the page does. */
function count() {
  const n = window.__gpu = { pipelines: 0, textures: 0, buffers: 0, programs: 0 };
  const wrap = (proto, name, key) => {
    const own = proto?.[name];
    if (own) proto[name] = function (...a) { n[key]++; return own.apply(this, a); };
  };
  wrap(window.GPUDevice?.prototype, 'createRenderPipeline', 'pipelines');
  wrap(window.GPUDevice?.prototype, 'createRenderPipelineAsync', 'pipelines');
  wrap(window.GPUDevice?.prototype, 'createTexture', 'textures');
  wrap(window.GPUDevice?.prototype, 'createBuffer', 'buffers');
  wrap(window.WebGL2RenderingContext?.prototype, 'linkProgram', 'programs');
  wrap(window.WebGL2RenderingContext?.prototype, 'createTexture', 'textures');
  wrap(window.WebGL2RenderingContext?.prototype, 'createBuffer', 'buffers');
}
/** Tools in the page. */
function tools() {
  const g = window.__game;
  const { views } = g;
  const frames = (k) => new Promise((done) => { const tick = () => (k-- > 0 ? requestAnimationFrame(tick) : done()); tick(); });
  const own = views.frame.bind(views);
  /** Milliseconds of our own work in every frame since the last reset, and the time from frame to frame. */
  const log = { work: [], gaps: [] };
  let last = 0;
  views.frame = (...a) => {
    const t = performance.now();
    own(...a);
    log.work.push(performance.now() - t);
    if (last) log.gaps.push(t - last);
    last = t;
  };
  const info = () => {
    const { drawCalls, triangles, geometries, textures, programs, memoryMb } = views.stage.info();
    return { drawCalls, triangles, geometries, textures, programs, memoryMb, gpu: { ...window.__gpu } };
  };
  const wear = (weapon, helm, chest) => views.wear([weapon, helm, chest].map((base) => base && { base }));
  /** Changes and waits until he wears it. Milliseconds until then. */
  const change = async (weapon, helm, chest) => {
    const t = performance.now();
    wear(weapon, helm, chest);
    await frames(1);
    await views.actors.ready?.();
    await frames(2);
    return performance.now() - t;
  };
  window.__tools = { frames, log, info, wear, change, reset: () => { log.work.length = log.gaps.length = 0; } };
}

const server = await preview({ root: resolve(opt('dist', 'dist'), '..'), preview: { port: 0 }, logLevel: 'error' });
const browser = await launch();
const report = { backend: gl ? 'webgl2' : 'webgpu' };
const broken = [];
const limit = (ok, text) => { if (!ok) broken.push(text); };
try {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  page.setDefaultTimeout(60000);
  const problems = watch(page);
  await page.addInitScript(count);
  await page.goto(`http://localhost:${server.httpServer.address().port}/?test=1${gl ? '&gl=1' : ''}`, { waitUntil: 'load' });
  await until(page, 'window.__game && window.__game.loading >= 1 && window.__game.panel === "title"', 60000);
  await page.getByRole('button', { name: /Enter Mourngate|Return to Mourngate/ }).click();
  await until(page, 'window.__game.panel === null');
  await page.evaluate(tools);
  await page.evaluate(() => { __game.world.debug.god = true; });
  // The files of all pieces are fetched after the loading screen.
  await page.waitForTimeout(4000);

  /** In a picture that stands still: only then can two counts be compared. */
  report.outfits = await page.evaluate(async () => {
    const { change, frames, info } = window.__tools;
    const { views } = __game;
    const out = [];
    for (const [classId, weapon, list] of [
      [0, 'greatsword', [['greathelm', 'plate_penitent'], ['coif', 'plate_penitent'], ['greathelm', 'hauberk'], ['coif', 'hauberk'], ['crown_nails', 'plate_penitent'], ['hood_votive', 'robe_mourner']]],
      [1, 'staff_rime', [['hood_votive', 'robe_mourner'], ['coif', 'robe_mourner'], ['hood_votive', 'mantle_frost'], ['greathelm', 'plate_penitent'], ['crown_nails', 'mantle_frost']]],
    ]) {
      __game.selectClass(classId);
      for (const [helm, chest] of list) {
        await change(weapon, helm, chest);
        await frames(20);
        let least = info();
        // Whatever else is drawn for a moment, a spark or a rat, only adds to it.
        for (let k = 0; k < 40; k++) { await frames(1); const i = info(); if (i.drawCalls < least.drawCalls || (i.drawCalls === least.drawCalls && i.triangles < least.triangles)) least = i; }
        const { drawCalls, triangles } = least;
        out.push({ classId, helm, chest, shown: views.actors.shown, drawCalls, triangles });
      }
    }
    return out;
  });

  /** Every combination on both classes, then back and forth. */
  report.changes = await page.evaluate(async () => {
    const { change, frames, info, log, reset } = window.__tools;
    const { views } = __game;
    const HELMS = ['greathelm', 'hood_votive', 'crown_nails', 'mask_wax', 'sallet', 'coif'];
    const CHESTS = ['plate_penitent', 'robe_mourner', 'hauberk', 'cuirass_bell', 'mantle_frost', 'rags_saint'];
    /** One thing after the other, as in the character panel: a helm, a chest, and every fifth time the other class. */
    let helm = 0, chest = 0;
    const round = async (n) => {
      const waits = [], slow = { item: [], vow: [] };
      for (let k = 0; k < n; k++) {
        const vow = k % 5 === 4;
        if (vow) __game.selectClass(__game.profile.classId ? 0 : 1);
        if (vow || k % 2) chest = (chest + 1) % 6;
        if (vow || !(k % 2)) helm = (helm + 5) % 6;
        const from = log.work.length;
        waits.push(await change(null, HELMS[helm], CHESTS[chest]));
        slow[vow ? 'vow' : 'item'].push({ ms: +Math.max(...log.work.slice(from)).toFixed(1), classId: __game.profile.classId, ...views.actors.shown });
      }
      for (const list of Object.values(slow)) list.sort((a, b) => b.ms - a.ms).splice(3);
      return { waits, slow };
    };
    const max = (a) => +Math.max(...a).toFixed(1);
    const share = (a, q) => +[...a].sort((x, y) => x - y)[Math.floor((a.length - 1) * q)].toFixed(1);
    const sum = () => ({ frames: log.work.length, workMax: max(log.work), work95: share(log.work, 0.95), workMedian: share(log.work, 0.5), gapMax: max(log.gaps), gap95: share(log.gaps, 0.95), late: log.gaps.filter((g) => g > 25).length });
    // He stands still in the crypt: what a frame costs without any change.
    reset();
    await frames(300);
    const still = sum();
    const before = info();
    reset();
    for (const classId of [0, 1]) {
      __game.selectClass(classId);
      for (const helm of [null, ...HELMS]) for (const chest of [null, ...CHESTS]) await change(null, helm, chest);
    }
    const all = info();
    const every = sum();
    await round(5);
    const first = info();
    reset();
    const { waits, slow } = await round(50);
    await frames(10);
    const last = info();
    return { still, before, all, every, first, last, fifty: sum(), slow, wait: { max: max(waits), median: share(waits, 0.5) } };
  });

  const seconds = Number(opt('seconds', '60'));
  if (seconds > 0) {
    const cdp = await page.context().newCDPSession(page);
    const heap = async () => { await cdp.send('HeapProfiler.collectGarbage'); return (await cdp.send('Runtime.getHeapUsage')).usedSize / 1e6; };
    await page.evaluate(() => { __game.selectClass(0); window.__tools.wear('greatsword', 'coif', 'hauberk'); });
    await page.waitForTimeout(500);
    const from = await heap();
    // Round in circles, a quarter at a time.
    for (let t = 0, k = 0; t < seconds; t += 1, k++) {
      const key = ['KeyW', 'KeyD', 'KeyS', 'KeyA'][k % 4];
      await page.keyboard.down(key);
      await page.waitForTimeout(1000);
      await page.keyboard.up(key);
    }
    report.heap = { seconds, from: +from.toFixed(2), to: +(await heap()).toFixed(2) };
  }
  report.problems = problems.map((p) => `[${p.kind}] ${p.text.slice(0, 300)}`);

  const { before, all, first, last } = report.changes;
  for (const k of ['pipelines', 'programs', 'textures', 'buffers']) limit(last.gpu[k] === before.gpu[k], `${last.gpu[k] - before.gpu[k]} new ${k}`);
  for (const k of ['geometries', 'textures', 'programs']) limit(last[k] === before[k], `${k}: ${before[k]} before, ${last[k]} after`);
  limit(Math.abs(last.memoryMb - first.memoryMb) <= 0.1 && Math.abs(all.memoryMb - before.memoryMb) <= 0.1, `memory: ${before.memoryMb.toFixed(1)}, ${all.memoryMb.toFixed(1)}, ${last.memoryMb.toFixed(1)} MB`);
  // Not the longest one: once in a while the browser tidies up its memory, or somebody else needs the machine.
  const { item, vow } = report.changes.slow;
  limit(item[1].ms <= 16.7, `a helm or a chest takes ${item.map((c) => c.ms).join(', ')} ms`);
  // Both pieces in one frame, and all panels with them (6 ms). On WebGL 2 pictures take longer, 16 to 24 ms: some runs with --gl
  // break this limit, and that is known (docs/gear-on-body.md, section 7). It is not raised, so that nobody takes it for met.
  limit(vow[1].ms <= 16.7, `a change of class takes ${vow.map((c) => c.ms).join(', ')} ms`);
  limit(report.problems.length === 0, 'the page complains');
} finally {
  await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 3000))]);
  await Promise.race([server.close(), new Promise((r) => setTimeout(r, 2000))]);
}
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify({ ...report, broken }, null, 1));
for (const o of report.outfits) console.log(`${o.classId} ${o.helm} + ${o.chest}: ${o.drawCalls} draws, ${o.triangles} triangles, shows ${o.shown ? `${o.shown.helm} + ${o.shown.chest}` : 'today\'s body'}`);
console.log(JSON.stringify(report.changes, null, 1), JSON.stringify(report.heap ?? null));
for (const p of report.problems.slice(0, 10)) console.log(p);
for (const b of broken) console.log(`BROKEN ${b}`);
process.exit(broken.length ? 1 : 0);
