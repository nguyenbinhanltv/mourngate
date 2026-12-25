// Plays the game in headless Chromium and checks it. Every check gets its own page with an empty save.
// node scripts/verify.mjs [--dev] [--only title,combat,...] [--out artifacts/verify] [--gl] [--size 1920x1080]
// Default server: `vite preview` of dist/ (run `pnpm build` first). --dev uses the source through a throwaway dev server.
// Refuses a dist/ older than src/ or public/: it would test yesterday's game.
// Writes screenshots and report.json to --out. Exits 1 when a check fails, the page logs an error or an asset file is refused.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServer, preview } from 'vite';
import { launch, watch } from './browser.mjs';

if (!process.env.IN_SLOT) {
  if (!process.argv.includes('--dev')) {
    const built = statSync('dist/index.html', { throwIfNoEntry: false })?.mtimeMs ?? 0;
    const newer = ['src', 'public'].flatMap((d) => readdirSync(d, { recursive: true }).map((f) => join(d, f))).find((f) => { const s = statSync(f); return s.isFile() && s.mtimeMs > built; });
    if (newer) { console.error(`dist/ is older than ${newer}: run pnpm build first, or use --dev`); process.exit(65); }
  }
  const r = spawnSync(process.execPath, ['scripts/slot.mjs', 'chromium', '1', '--max', '170', '--tied', '--', process.execPath, ...process.argv.slice(1)], { stdio: 'inherit', env: { ...process.env, IN_SLOT: '1' } });
  process.exit(r.status ?? 1);
}
const args = process.argv.slice(2);
const has = (k) => args.includes(`--${k}`);
const opt = (k, d) => (has(k) ? args[args.indexOf(`--${k}`) + 1] : d);
const out = opt('out', 'artifacts/verify');
const only = opt('only', '').split(',').filter(Boolean);
const [width, height] = opt('size', '1920x1080').split('x').map(Number);
mkdirSync(out, { recursive: true });

const server = has('dev')
  ? await createServer({ server: { port: 0, hmr: false, watch: null }, logLevel: 'error' }).then((s) => s.listen())
  : await preview({ preview: { port: 0 }, logLevel: 'error' });
const base = `http://localhost:${server.httpServer.address().port}/`;

const ensure = (ok, text) => { if (!ok) throw new Error(text); };
/** A page in the running game, past the title. */
async function open(page, query = '') {
  await page.goto(`${base}?test=1${has('gl') ? '&gl=1' : ''}${query}`, { waitUntil: 'load' });
  await page.waitForFunction('window.__game && window.__game.loading >= 1 && window.__game.panel === "title"', null, { timeout: 60000 });
}
async function enter(page, query) {
  await open(page, query);
  await page.getByRole('button', { name: /Enter Mourngate|Return to Mourngate/ }).click();
  await page.waitForFunction('window.__game.panel === null');
  await page.waitForTimeout(300);
}
const shot = (page, name) => page.screenshot({ path: `${out}/${name}.png` });
const hero = (page) => page.evaluate(() => { const h = __game.world.hero; return { x: h.x, z: h.z, hp: h.hp, res: h.resource, state: h.state, dead: h.dead }; });
/** Screen position of a point next to the hero. */
const near = (page, dx, dz) => page.evaluate(([dx, dz]) => { const o = {}; const h = __game.world.hero; __game.views.stage.cam.worldToScreen(h.x + dx, 0, h.z + dz, o); return [o.x, o.y]; }, [dx, dz]);
/** Places the hero in front of spawn group `id`, or at a point. */
const go = (page, x, z, yaw = Math.PI) => page.evaluate(async ([x, z, yaw]) => { const { placeHero } = window.__sim; placeHero(__game.world, x, z, yaw); __game.views.stage.cam.snap(x, z); }, [x, z, yaw]);

/** Walks to the nearest item with the movement keys, as a player does, until one is in the bag or 8 s have passed. */
async function walkToItem(page) {
  const down = new Set();
  const hold = async (want) => {
    for (const k of [...down]) if (!want.includes(k)) { await page.keyboard.up(k); down.delete(k); }
    for (const k of want) if (!down.has(k)) { await page.keyboard.down(k); down.add(k); }
  };
  for (const end = Date.now() + 8000; Date.now() < end;) {
    const way = await page.evaluate(() => {
      if (__game.profile.inventory.some(Boolean)) return null;
      const { loot: l, hero: h } = __game.world;
      let best = null;
      for (let i = 0; i < l.cap; i++) {
        if (!l.active[i] || l.kind[i] !== 2) continue; // LootKind.Item
        const way = [l.x[i] - h.x, l.z[i] - h.z];
        if (!best || Math.hypot(...way) < Math.hypot(...best)) best = way;
      }
      return best;
    });
    if (!way) break;
    await hold([way[0] > 0.3 ? 'KeyD' : way[0] < -0.3 ? 'KeyA' : '', way[1] > 0.3 ? 'KeyS' : way[1] < -0.3 ? 'KeyW' : ''].filter(Boolean));
    await page.waitForTimeout(40);
  }
  await hold([]);
}

const CHECKS = {
  async title(page, note) {
    await open(page);
    await page.waitForTimeout(600);
    await shot(page, '00-title');
    note('backend', await page.evaluate('__game.backend'));
  },
  async idle(page, note) {
    await enter(page);
    await page.waitForTimeout(6500);
    await shot(page, '01-idle-arena');
    const info = await page.evaluate('__game.views.stage.info()');
    note('info', info);
  },
  async walk(page, note) {
    await enter(page);
    const a = await hero(page);
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(700);
    await page.keyboard.up('KeyW');
    const b = await hero(page);
    note('wasd metres', +Math.hypot(b.x - a.x, b.z - a.z).toFixed(2));
    ensure(Math.hypot(b.x - a.x, b.z - a.z) > 2, 'WASD does not move the hero');
    await page.keyboard.press('Space');
    await page.waitForTimeout(350);
    const c = await hero(page);
    note('evade metres', +Math.hypot(c.x - b.x, c.z - b.z).toFixed(2));
    ensure(Math.hypot(c.x - b.x, c.z - b.z) > 1.5, 'Space does not evade');
    await page.evaluate(() => __game.setSettings({ wasd: false }));
    const [mx, my] = await near(page, 0, -3);
    await page.mouse.move(mx, my);
    await page.mouse.down();
    await page.waitForTimeout(500);
    await page.mouse.up();
    const d = await hero(page);
    note('click metres', +Math.hypot(d.x - c.x, d.z - c.z).toFixed(2));
    ensure(Math.hypot(d.x - c.x, d.z - c.z) > 0.8, 'click-to-move does not move the hero');
  },
  async combat(page, note) {
    await enter(page);
    await page.evaluate(() => { __game.world.debug.god = true; __cmd.spawnPack(); __cmd.spawnPack(); });
    await page.waitForTimeout(900);
    const [mx, my] = await near(page, 1.6, 1.2);
    await page.mouse.move(mx, my);
    await page.mouse.down();
    await page.waitForTimeout(900);
    await shot(page, '02a-basic');
    await page.mouse.up();
    await page.evaluate(() => __cmd.healFull());
    await page.mouse.click(mx, my, { button: 'right' });
    await page.waitForTimeout(330);
    await shot(page, '02-combat-vfx-peak');
    for (const [key, wait] of [['KeyQ', 420], ['KeyE', 300], ['KeyR', 700]]) {
      await page.evaluate(() => { __cmd.healFull(); if (__game.world.enemies.alive < 8) __cmd.spawnPack(); });
      await page.keyboard.press(key);
      await page.waitForTimeout(wait);
      await shot(page, `02-${key}`);
      await page.waitForTimeout(700);
    }
    const run = await page.evaluate(() => ({ ...__game.world.run }));
    note('run', run);
    ensure(run.kills > 3, 'fighting kills nothing');
    ensure(run.damage > 0, 'no damage dealt');
  },
  async boss(page, note) {
    await enter(page);
    await page.evaluate(() => { __game.world.debug.god = true; __cmd.spawnBoss(); });
    await page.waitForFunction('__game.world.boss >= 0', null, { timeout: 15000 });
    await page.waitForTimeout(1200);
    await shot(page, '03a-boss-intro');
    const tele = 'Array.from(__game.world.hazards.active).some((a, i) => a && __game.world.hazards.team[i] === 1)';
    await page.waitForFunction(tele, null, { timeout: 25000 });
    await page.waitForTimeout(450);
    await shot(page, '03-telegraph-boss');
    await page.waitForTimeout(2500);
    await shot(page, '03b-boss-fight');
    note('boss', await page.evaluate(() => { const w = __game.world; const i = w.boss; return { hp: w.enemies.hp[i], phase: w.enemies.phase[i], x: w.enemies.x[i], z: w.enemies.z[i] }; }));
  },
  async loot(page, note) {
    await enter(page);
    // An open square, after the name of the zone has faded.
    await page.evaluate(() => { const w = __game.world; const s = w.level.stations.find((t) => t.kind === 'waypoint'); w.debug.god = true; __sim.placeHero(w, s.x + 1, s.z + 1.5, 0); });
    await page.waitForTimeout(5200);
    await page.evaluate(() => { __cmd.killAll(); __cmd.dropLegendary(); });
    await page.waitForTimeout(1500);
    await shot(page, '04a-loot');
    const onGround = await page.evaluate(() => __game.world.lootItems.size);
    note('on ground', onGround);
    ensure(onGround >= 4, 'the drops did not land out of reach');
    await walkToItem(page);
    const bag = await page.evaluate(() => __game.profile.inventory.filter(Boolean).length);
    note('in bag', bag);
    ensure(bag > 0, 'walking over items does not pick them up');
    await page.evaluate(() => { __cmd.dropLegendary(); });
    await page.waitForTimeout(900);
    await page.keyboard.press('KeyC');
    await page.waitForTimeout(700);
    await shot(page, '04-loot-and-ui');
    const dps = await page.evaluate(() => { const g = __game; const i = g.profile.inventory.findIndex((it) => it && (g.profile.classId === 0)); const before = JSON.stringify([g.stats.damageMin, g.stats.maxHp, g.stats.armor, g.stats.resist, g.stats.critChance]); let ok = false; for (let k = 0; k < 33 && !ok; k++) ok = !!g.profile.inventory[k] && g.equip(k); return { i, ok, before, after: JSON.stringify([g.stats.damageMin, g.stats.maxHp, g.stats.armor, g.stats.resist, g.stats.critChance]) }; });
    note('equip', dps);
    ensure(dps.ok && dps.before !== dps.after, 'equipping an item does not change the stats');
  },
  async panels(page, note) {
    await enter(page);
    for (const [key, id] of [['KeyC', 'character'], ['KeyK', 'skills'], ['KeyP', 'paragon'], ['KeyH', 'help'], ['Escape', 'pause']]) {
      await page.keyboard.press(key);
      await page.waitForTimeout(450);
      ensure((await page.evaluate('__game.panel')) === id, `${key} does not open ${id}`);
      await shot(page, `05-${id}`);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(150);
      ensure((await page.evaluate('__game.panel')) === null, `Esc does not close ${id}`);
    }
    for (const id of ['smith', 'stash', 'waypoint', 'settings']) {
      await page.evaluate((id) => __game.openPanel(id), id);
      await page.waitForTimeout(400);
      await shot(page, `05-${id}`);
      await page.keyboard.press('Escape');
    }
    note('panels', 9);
  },
  async death(page, note) {
    await enter(page);
    await page.evaluate(() => { const w = __game.world; for (let i = 0; i < 3; i++) __cmd.spawnPack(); w.hero.hp = 1; });
    await page.waitForFunction('__game.world.hero.dead', null, { timeout: 20000 });
    await page.waitForFunction('__game.panel === "death"', null, { timeout: 10000 });
    // The buttons take no answer in their first moments (STARTLE in ui.tsx).
    await page.waitForTimeout(1100);
    await shot(page, '06-death');
    await page.getByRole('button', { name: 'Rise again' }).click();
    await page.waitForTimeout(500);
    const h = await hero(page);
    ensure(!h.dead && h.hp > 0, 'the hero does not stand up again');
    note('respawned', h);
  },
  async save(page, note) {
    await enter(page);
    await page.evaluate(() => { __cmd.levelUp(); __cmd.dropLegendary(); });
    await page.waitForTimeout(1500);
    await page.evaluate(() => { __game.allocateSkill('basic'); __game.save(); });
    const before = await page.evaluate(() => ({ level: __game.profile.level, skills: __game.profile.skills }));
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction('window.__game && window.__game.loading >= 1', null, { timeout: 60000 });
    const after = await page.evaluate(() => ({ level: __game.profile.level, skills: __game.profile.skills }));
    note('level', after.level);
    ensure(before.level > 1 && JSON.stringify(before) === JSON.stringify(after), `save does not survive a reload: ${JSON.stringify([before, after])}`);
  },
  async runs(page, note) {
    await enter(page);
    for (const kind of ['dungeon', 'bossrush', 'waves']) {
      const ms = await page.evaluate(async (kind) => { const t = performance.now(); await __game.startRun({ kind, tier: 0, seed: 4 }); return performance.now() - t; }, kind);
      note(`${kind} load ms`, Math.round(ms));
      await page.waitForTimeout(kind === 'waves' ? 7000 : 3000);
      await shot(page, `07-${kind}`);
    }
  },
  /** 40 enemies, 20 missiles, 12 effects, 60 decals: the budget of the brief. */
  async perf(page, note) {
    await enter(page);
    const r = await page.evaluate(async () => {
      const g = __game;
      const { sim } = window.__sim;
      const w = g.world;
      w.debug.god = true;
      const info = [];
      const times = [];
      const sims = [];
      let n = 0;
      let last = 0;
      const { PRESETS } = window.__sim;
      await new Promise((done) => {
        // The time stamp of the frame itself: a late callback on a busy machine is not a dropped frame.
        const tick = (now) => {
          if (n > 60) { times.push(now - last); sims.push(g.simMs); }
          last = now;
          while (w.enemies.alive < 40) { const before = w.enemies.alive; __cmd.spawnPack(); if (w.enemies.alive === before) break; }
          sim.missiles(w, 20);
          if (n % 6 === 0) for (let k = 0; k < 2; k++) g.views.vfx.play(PRESETS[(n / 6 + k * 7) % PRESETS.length].id, { x: w.hero.x + Math.sin(n) * 4, z: w.hero.z + Math.cos(n) * 4, radius: 2.4 });
          if (n < 60) g.views.decals.add('blood', w.hero.x + Math.sin(n * 2.4) * 6, w.hero.z + Math.cos(n * 2.4) * 6, n, 1.2, 60);
          if (n % 60 === 0) info.push({ ...g.views.stage.info(), enemies: w.enemies.alive, fx: g.views.vfx.active });
          if (++n < 420) requestAnimationFrame(tick); else done();
        };
        requestAnimationFrame(tick);
      });
      times.sort((a, b) => a - b);
      sims.sort((a, b) => a - b);
      const q = (l, p) => +l[Math.floor(l.length * p)].toFixed(2);
      return { median: q(times, 0.5), p95: q(times, 0.95), p99: q(times, 0.99), max: q(times, 0.999), simP50: q(sims, 0.5), simP95: q(sims, 0.95), info: info.at(-1), resolution: g.views.stage.resolution };
    });
    note('frame ms', r);
    await shot(page, '08-perf');
    writeFileSync(`${out}/perf.json`, JSON.stringify(r, null, 1));
    ensure(r.median < 16.9, `median frame ${r.median} ms`);
    ensure(r.p95 < 18, `every twentieth frame takes ${r.p95} ms or more`);
  },
  async leak(page, note) {
    await enter(page);
    const r = await page.evaluate(() => __cmd.stress());
    note('stress', r);
    writeFileSync(`${out}/leak.json`, JSON.stringify(r, null, 1));
    ensure(Math.abs(r.deltaGeometries) <= 1 && Math.abs(r.deltaTextures) <= 1, `GPU memory grows: ${JSON.stringify(r)}`);
  },
};

const report = [];
const browser = await launch({ vsync: !has('uncapped') });
try {
  for (const [name, check] of Object.entries(CHECKS)) {
    if (only.length && !only.includes(name)) continue;
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    page.setDefaultTimeout(30000);
    const problems = watch(page);
    const facts = {};
    const t0 = Date.now();
    let error = null;
    try {
      await check(page, (k, v) => { facts[k] = v; });
    } catch (e) {
      error = e.message.split('\n').slice(0, 3).join(' ');
      await shot(page, `fail-${name}`).catch(() => {});
    }
    const bad = problems.filter((p) => p.kind !== 'warning' || p.text.includes('using the stand-in'));
    report.push({ name, ok: !error && bad.length === 0, error, seconds: (Date.now() - t0) / 1000, facts, problems: problems.slice(0, 8) });
    const r = report.at(-1);
    console.log(`${r.ok ? 'PASS' : 'FAIL'} ${name} ${r.seconds.toFixed(1)}s ${error ?? ''} ${JSON.stringify(facts)}`);
    for (const p of problems.slice(0, 6)) console.log(`   [${p.kind}] ${p.text.slice(0, 400)}`);
    await context.close();
  }
} finally {
  writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 1));
  await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 3000))]);
  await Promise.race([server.close(), new Promise((r) => setTimeout(r, 2000))]);
}
process.exit(report.every((r) => r.ok) ? 0 : 1);
