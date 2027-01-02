// Plays the game in headless Chromium and checks it. Every check gets its own page with an empty save.
// node scripts/verify.mjs [--dev | --url https://...] [--only title,combat,...] [--out artifacts/verify] [--gl] [--size 1920x1080]
// Default server: `vite preview` of dist/ (run `pnpm build` first). --dev uses the source through a throwaway dev server.
// Refuses a dist/ that differs from what src/ and public/ would give now: it would test yesterday's game.
// --url plays the build that a container or the live site already serves there. Every check is a first visit, so over a
// slow line give it more time by checking less: --only.
// A long run goes through the queue in several jobs, so that others get their turn; the report is one.
// Writes screenshots and report.json to --out. Exits 1 when a check fails, the page logs an error or an asset file is refused.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { gzipSync } from 'node:zlib';
import { build, createServer, preview } from 'vite';
import { launch, until, watch } from './browser.mjs';

const args = process.argv.slice(2);
const has = (k) => args.includes(`--${k}`);
const opt = (k, d) => (has(k) ? args[args.indexOf(`--${k}`) + 1] : d);
const out = opt('out', 'artifacts/verify');
const only = opt('only', '').split(',').filter(Boolean);
const [width, height] = opt('size', '1920x1080').split('x').map(Number);
mkdirSync(out, { recursive: true });

/** Set with --url: nothing is served from here. */
const site = has('url') ? URL.parse(opt('url')) : null;
if (has('url') && !site?.protocol.startsWith('http')) { console.error('--url needs a whole address, such as http://localhost:8080'); process.exit(64); }
if (site && has('dev')) { console.error('--url and --dev exclude each other'); process.exit(64); }

/** Seconds: the queue ends a job after MAX, a job begins no further check after BUDGET, and the title has to stand after LOAD. */
const [MAX, BUDGET, LOAD] = site ? [290, 60, 180] : [170, 95, 60];
/** Megabytes that a first visit may load before the title stands. */
const FIRST_VISIT = 18.5;

let base = '';
const ensure = (ok, text) => { if (!ok) throw new Error(text); };
/** A page in the running game, past the title. */
async function open(page, query = '') {
  await page.goto(`${base}?test=1${has('gl') ? '&gl=1' : ''}${query}`, { waitUntil: 'load' });
  await until(page, 'window.__game && window.__game.loading >= 1 && window.__game.panel === "title"', LOAD * 1000);
}
async function enter(page, query) {
  await open(page, query);
  await page.getByRole('button', { name: /Enter Mourngate|Return to Mourngate/ }).click();
  await until(page, 'window.__game.panel === null');
  await page.waitForTimeout(300);
}
/** Seconds as the game's clock shows them. */
const clockOf = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s) % 60).padStart(2, '0')}`;
const shot = (page, name) => page.screenshot({ path: `${out}/${name}.png` });
const hero = (page) => page.evaluate(() => { const h = __game.world.hero; return { x: h.x, z: h.z, hp: h.hp, res: h.resource, state: h.state, dead: h.dead }; });
/** Screen position of a point next to the hero. */
const near = (page, dx, dz) => page.evaluate(([dx, dz]) => { const o = {}; const h = __game.world.hero; __game.views.stage.cam.worldToScreen(h.x + dx, 0, h.z + dz, o); return [o.x, o.y]; }, [dx, dz]);
/** Points the mouse at the thick of the pack: the enemy near the hero with the most others around it. */
async function aim(page) {
  // Those who are left of a pack may stand far off: they get 4 s to come.
  const at = await until(page, () => {
    const { hero: h, enemies: e } = __game.world;
    const near = [];
    for (let i = 0; i < e.cap; i++) if (e.life[i] === 1 && Math.hypot(e.x[i] - h.x, e.z[i] - h.z) < 7) near.push(i); // Life.Alive
    const crowd = (i) => near.filter((k) => Math.hypot(e.x[i] - e.x[k], e.z[i] - e.z[k]) < 2).length - 0.3 * Math.hypot(e.x[i] - h.x, e.z[i] - h.z);
    const best = near.sort((a, b) => crowd(b) - crowd(a))[0];
    if (best === undefined) return null;
    const o = {};
    __game.views.stage.cam.worldToScreen(e.x[best], 0.6, e.z[best], o);
    return [o.x, o.y];
  }, 4000).catch(() => null);
  ensure(at, 'no enemy near the hero');
  await page.mouse.move(...at);
  return at;
}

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

/** Megabytes, as the server of the live site sends them, of all files that the page asked for before the title stood. */
async function firstVisit(page) {
  const files = await page.evaluate(() => [location.href, ...performance.getEntriesByType('resource').filter((r) => r.startTime < performance.getEntriesByName('first frame')[0].startTime).map((r) => r.name)]);
  const sizes = await Promise.all([...new Set(files)].filter((url) => url.startsWith(new URL(base).origin)).map(async (url) => {
    const body = Buffer.from(await (await fetch(url)).arrayBuffer());
    return /^$|html|js|css|glb/.test(extname(new URL(url).pathname)) ? gzipSync(body, { level: 9 }).length : body.length;
  }));
  return { files: sizes.length, megabytes: +(sizes.reduce((a, b) => a + b, 0) / 1e6).toFixed(2) };
}

const CHECKS = {
  async title(page, note) {
    await open(page);
    await page.waitForTimeout(600);
    await shot(page, '00-title');
    note('backend', await page.evaluate('__game.backend'));
    // The font of the Vietnamese version and its words are for those who read them.
    const viet = await page.evaluate(() => performance.getEntriesByType('resource').map((r) => r.name).filter((name) => /viet|\/vi-|\.woff2/.test(name)));
    ensure(!viet.length, `an English player loads ${viet.join(', ')}`);
    if (has('dev')) return;
    const first = await firstVisit(page);
    note('first visit', first);
    ensure(first.files > 40 && first.megabytes <= FIRST_VISIT, `a first visit loads ${first.megabytes} MB in ${first.files} files before the title, more than ${FIRST_VISIT} MB`);
  },
  async idle(page, note) {
    await enter(page);
    await page.waitForTimeout(6500);
    await shot(page, '01-idle-arena');
    const info = await page.evaluate('__game.views.stage.info()');
    note('info', info);
  },
  /** A line so slow that he comes to an enemy before its model does: the game waits for it behind the loading screen, and then goes on. */
  async slow(page, note) {
    let send;
    const sent = new Promise((done) => { send = done; });
    await page.route(/\/votary\.[^/]*glb$/, async (route) => { await sent; await route.continue(); });
    await enter(page);
    const far = await page.evaluate(() => { const w = __game.world; w.debug.god = true; return [__game.loading, __game.views.actors.lacks(1)]; }); // EnemyType.Votary
    ensure(far[0] === 1 && far[1], `he cannot go in before the model is there: ${far}`);
    await page.evaluate(() => { const w = __game.world; const g = w.level.spawns.find((s) => s.members.some((m) => m.type === 1)); __sim.placeHero(w, g.x - 4, g.z, 0); });
    await until(page, '__game.loading < 1', 5000);
    await page.waitForTimeout(500);
    const ticks = await page.evaluate('__game.world.tick');
    await page.waitForTimeout(500);
    await shot(page, '01-slow-waits');
    ensure((await page.evaluate('__game.world.tick')) === ticks, 'the fight goes on behind the loading screen');
    send();
    await until(page, '__game.loading >= 1 && !__game.views.actors.lacks(1)', 15000);
    await page.waitForTimeout(400);
    await shot(page, '01-slow-met');
    const seen = await page.evaluate(() => { const w = __game.world; const votaries = [...w.enemies.life].filter((v, i) => v && w.enemies.type[i] === 1).length; return { votaries, moved: w.tick }; });
    note('met', seen.votaries);
    ensure(seen.votaries > 0 && seen.moved > ticks, 'the game does not go on');
  },
  /** Somebody who has never been here sees the night first: everything climbs out, the bell fells them, takes his skills and fells him, and he wakes in the yard without a page, a loading screen or a long frame between the two. */
  async night(page, note) {
    await enter(page, '&strength=own');
    // The longest frame of every second of the night, and what has been on the screen that does not belong there.
    await page.evaluate(() => {
      const seen = (window.__seen = { longest: 0, change: 0, at: 0, panels: [], waits: 0, bodies: new Set(), dark: '', dawn: [] });
      let last = performance.now();
      let world = __game.world;
      let since = 9;
      const tick = (now) => {
        const ms = now - last;
        last = now;
        since = world === __game.world ? since + ms / 1000 : 0;
        if (since < 1) seen.change = Math.max(seen.change, ms);
        const { views } = __game;
        // The last picture of the night with its HUD, and how the first second of the morning comes out of it.
        if (world.director.night) seen.dark = `${views.veil} ${+views.hud.el.style.opacity}`;
        else if (since < 1) seen.dawn.push(views.veil);
        if (ms > seen.longest) [seen.longest, seen.at] = [ms, __game.world.time];
        world = __game.world;
        if (__game.panel !== null) seen.panels.push(__game.panel);
        if (__game.loading < 1) seen.waits++;
        const e = world.enemies;
        if (world.director.night) for (let i = 0; i < e.cap; i++) if (e.life[i]) seen.bodies.add(e.type[i]);
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    const begins = await page.evaluate(() => { const { profile, world } = __game; return [profile.strength, world.hero.skills, world.director.night !== null]; });
    ensure(`${begins}` === '0,255,true', `a first visit does not begin with the night: ${begins}`);
    await shot(page, '01-night-begins');
    // He strikes as somebody does who tries the keys: at the thick of them, with everything that he has.
    const keys = ['KeyR', 'KeyE', 'KeyQ', 'Digit1'];
    const strike = async (i) => {
      const at = await page.evaluate(() => {
        const { hero: h, enemies: e } = __game.world;
        let best = -1;
        for (let i = 0; i < e.cap; i++) if (e.life[i] === 1 && (best < 0 || Math.hypot(e.x[i] - h.x, e.z[i] - h.z) < Math.hypot(e.x[best] - h.x, e.z[best] - h.z))) best = i;
        if (best < 0) return null;
        const o = {};
        __game.views.stage.cam.worldToScreen(e.x[best], 0.6, e.z[best], o);
        return [o.x, o.y];
      });
      if (at) await page.mouse.click(...at, { button: i % 2 ? 'right' : 'left' });
      if (i % 5 === 0) await page.keyboard.press(keys[(i / 5) % keys.length]);
      await page.waitForTimeout(140);
    };
    const t = () => page.evaluate('__game.world.time');
    let taken = false;
    for (let i = 0; (await page.evaluate('__game.world.director.night.bell')) < 0; i++) {
      await strike(i);
      if (!taken && (await t()) > 10) { taken = true; await shot(page, '01-night-fight'); }
      ensure((await t()) < 30, 'no bell rings');
    }
    const felled = await page.evaluate(() => { const { enemies, run } = __game.world; return [enemies.alive, run.kills]; });
    const toll = (s) => until(page, `!__game.world.director.night || __game.world.director.night.bell >= ${s}`, 8000);
    await toll(0.3);
    await shot(page, '01-night-toll');
    await toll(1.9);
    await page.keyboard.press('KeyR');
    await page.waitForTimeout(100);
    const words = await page.evaluate(() => [document.querySelector('.hud-proc').textContent, document.querySelector('.hud-skip').hidden]);
    ensure(`${words}` === 'The bell has taken it,true', `a skill that the bell took says "${words}"`);
    await shot(page, '01-night-taken');
    await toll(3.2);
    // Asked before the picture is taken: on a slow machine that takes longer than what is left of the night.
    const fallen = await page.evaluate(() => { const { hero: h, director: d } = __game.world; return [h.dead, h.skills, d.night?.stroke, __game.panel]; });
    await shot(page, '01-night-falls');
    ensure(`${fallen}` === '1,193,3,', `the bell does not fell him: ${fallen}`);
    await until(page, '!__game.world.director.night', 8000);
    await page.waitForTimeout(1000);
    await shot(page, '01-night-wakes');
    const wakes = await page.evaluate(() => { const { profile: p, world: w } = __game; return { strength: p.strength, skills: w.hero.skills, mode: w.director.mode, gold: p.gold, xp: p.xp, kills: w.run.kills, dead: w.hero.dead, saved: JSON.stringify(localStorage).includes('193') }; });
    const seen = await page.evaluate(() => ({ ...__seen, longest: Math.round(__seen.longest), at: +__seen.at.toFixed(1), change: Math.round(__seen.change), bodies: [...__seen.bodies].sort() }));
    note('felled by him and by the bell', [felled[1], felled[0]]);
    note('frames ms', { longest: seen.longest, at: seen.at, change: seen.change });
    note('bodies', seen.bodies);
    ensure(JSON.stringify(wakes) === JSON.stringify({ strength: 193, skills: 193, mode: 'campaign', gold: 0, xp: 0, kills: 0, dead: 0, saved: true }), `he does not wake as somebody new: ${JSON.stringify(wakes)}`);
    ensure(seen.panels.length === 0 && seen.waits === 0, `a page or a loading screen in the night: ${seen.panels[0]} ${seen.waits}`);
    ensure(seen.dark === '1 0', `the worlds change in the light, veil and HUD ${seen.dark}`);
    ensure(seen.dawn.every((v, i) => i === 0 || v <= seen.dawn[i - 1]) && seen.dawn.at(-1) === 0, `the morning flickers: ${seen.dawn.map((v) => v.toFixed(2))}`);
    ensure(!(await page.evaluate(() => document.querySelector('.hud-log').textContent)).includes('fallen'), 'the log of the morning speaks of a fall');
    ensure(seen.change < 100, `the change from the night to the day takes a frame of ${seen.change} ms`);
    ensure(felled[1] > 20 && felled[0] > 0, `he felled ${felled[1]} and the bell ${felled[0]}`);
    await enter(page, '&strength=own');
    ensure((await page.evaluate('__game.world.director.night')) === null, 'the night comes again after he has seen it');
  },
  /** Somebody who has never been here wakes with few skills, and the first pack brings one back. The line is slow: in the night only husks come, and nobody waits for the others, also when he skips it. Later the game waits for the votaries behind the first pack while the skill is on its way, and then it comes. */
  async waking(page, note) {
    let send;
    const sent = new Promise((done) => { send = done; });
    await page.route(/\/(votary|oathbound|hauler)\.[^/]*glb$/, async (route) => { await sent; await route.continue(); });
    await enter(page, '&strength=own');
    /** What the line says, '' = there is none; and for the key of a skill on the bar how many pixels of it are painted over the iron. */
    const line = () => page.evaluate(() => { const el = document.querySelector('.hud-lead'); return el.classList.contains('is-on') ? el.textContent : ''; });
    const cap = (i) => page.evaluate((i) => {
      const { base, iron, d } = __game.views.hud.bar;
      const at = [(base.canvas.width / 2) + ((i - 2.5) * 5.83 - 1) * d, base.canvas.height - 3.2 * d, 2 * d, 2.2 * d].map(Math.round);
      const [a, b] = [base, iron].map((c) => c.getImageData(...at).data);
      return a.reduce((n, v, k) => n + (Math.abs(v - b[k]) > 24 ? 1 : 0), 0);
    }, i);
    const strength = () => page.evaluate('__game.profile.strength');
    await until(page, '__game.world.time > 5', 8000);
    await shot(page, '01-waking-night');
    const night = await page.evaluate(() => { const { enemies: e, director: d } = __game.world; return [__game.loading, d.night.bodies, [...e.life].every((v, i) => !v || e.type[i] === 0), e.alive]; }); // EnemyType.Husk
    ensure(night[0] === 1 && night[1] === 1 && night[2] && night[3] > 5, `on a slow line the night is not only husks: ${night}`);
    await page.keyboard.press('Escape');
    await until(page, '!__game.world.director.night', 3000);
    ensure((await strength()) === 193 && (await page.evaluate('__game.panel')) === null, `after the night he has ${await strength()} and not 193`);
    // Whoever skipped the bell sees his squares go out now.
    await page.waitForTimeout(900);
    const caps = [await cap(0), await cap(4), await cap(5)];
    ensure(caps[0] === 0 && caps[2] === 0 && caps[1] > 100, `the keys of missing skills are painted: ${caps}`);
    await page.waitForTimeout(1700);
    await shot(page, '01-waking');
    ensure((await line()).endsWith('Walk'), `nobody tells him how to walk: "${await line()}"`);
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(400);
    await page.keyboard.up('KeyW');
    await page.keyboard.press('KeyQ');
    await page.waitForTimeout(100);
    ensure((await page.evaluate("document.querySelector('.hud-proc').textContent")) === 'It has not come back yet', 'a missing skill does not say why');
    ensure((await line()) === '', 'the line stays after he has walked');
    await page.evaluate(() => { const w = __game.world; w.debug.god = true; const g = w.level.spawns.find((s) => s.id === 'well'); __sim.placeHero(w, g.x - 5, g.z + 1, 0); });
    await until(page, '__game.loading < 1', 5000);
    ensure((await page.evaluate('__game.world.hero.skills')) === 193, 'a skill came behind the loading screen');
    send();
    await until(page, '__game.loading >= 1 && __game.world.waking.slot === 1', 15000);
    await page.waitForTimeout(200);
    await shot(page, '01-waking-flight');
    await until(page, '(__game.world.hero.skills & 2) !== 0', 3000);
    await page.waitForTimeout(500);
    await shot(page, '01-waking-back');
    note('line', await line());
    ensure((await line()).endsWith('Cinder Cleave') && (await cap(5)) > 100, `the core skill is back without its key or its line: "${await line()}"`);
    await page.mouse.click(...(await aim(page)), { button: 'right' });
    await page.waitForTimeout(300);
    // He has not struck with the basic skill yet, so that comes next.
    ensure((await line()).endsWith('Strike'), `after the skill is used the line says "${await line()}"`);
    await page.keyboard.press('Escape');
    await until(page, '__game.panel === "pause"', 3000);
    await page.waitForTimeout(400);
    await shot(page, '01-waking-pause');
    await page.getByRole('button', { name: 'Take all skills at once' }).click();
    await until(page, '__game.panel === null');
    await page.waitForTimeout(400);
    await shot(page, '01-waking-all');
    ensure((await strength()) === 255 && (await cap(0)) > 100, 'not every skill is back');
    await enter(page, '&strength=own');
    ensure((await strength()) === 255, 'the save does not know that he has his skills');
  },
  async walk(page, note) {
    await enter(page);
    // A frame counts for 0.1 s at most, so one long frame looks like a hero who does not walk.
    await page.evaluate(() => { let last = performance.now(); window.__longest = 0; const tick = (now) => { window.__longest = Math.max(window.__longest, now - last); last = now; requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
    const a = await hero(page);
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(700);
    await page.keyboard.up('KeyW');
    const b = await hero(page);
    note('longest frame ms', await page.evaluate('Math.round(window.__longest)'));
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
    const damage = () => page.evaluate('__game.world.run.damage');
    await page.evaluate(() => { __game.world.debug.god = true; __cmd.spawnPack(); __cmd.spawnPack(); });
    await page.waitForTimeout(900);
    await aim(page);
    await page.mouse.down();
    await page.waitForTimeout(900);
    await shot(page, '02a-basic');
    await page.mouse.up();
    // Every skill meets somebody: what hits the empty air proves nothing and shows nothing.
    for (const [key, wait, name] of [['mouse', 330, '02-combat-vfx-peak'], ['KeyQ', 420], ['KeyE', 300], ['KeyR', 700]]) {
      await page.evaluate(() => {
        __cmd.healFull();
        const { hero: h, enemies: e } = __game.world;
        // Those who sleep in the next halls do not count: they never come.
        let near = 0;
        for (let i = 0; i < e.cap; i++) if (e.life[i] === 1 && Math.hypot(e.x[i] - h.x, e.z[i] - h.z) < 7) near++;
        if (near < 4) __cmd.spawnPack();
      });
      await page.waitForTimeout(300);
      const at = await aim(page);
      const before = await damage();
      if (key === 'mouse') await page.mouse.click(...at, { button: 'right' });
      else await page.keyboard.press(key);
      await page.waitForTimeout(wait);
      await shot(page, name ?? `02-${key}`);
      await page.waitForTimeout(700);
      const dealt = Math.round((await damage()) - before);
      note(`${key} damage`, dealt);
      ensure(key === 'KeyE' || dealt > 0, `the skill on ${key} hits nobody`);
    }
    const run = await page.evaluate(() => ({ ...__game.world.run }));
    note('run', { ...run, bySource: undefined });
    ensure(run.kills > 3, 'fighting kills nothing');
  },
  async boss(page, note) {
    await enter(page);
    await page.evaluate(() => { __game.world.debug.god = true; __cmd.spawnBoss(); });
    await until(page, '__game.world.boss >= 0', 15000);
    await page.waitForTimeout(1200);
    await shot(page, '03a-boss-intro');
    const tele = 'Array.from(__game.world.hazards.active).some((a, i) => a && __game.world.hazards.team[i] === 1)';
    await until(page, tele, 25000);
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
    const dps = await page.evaluate(() => { const g = __game; const i = g.profile.inventory.findIndex((it) => it && (g.profile.classId === 0)); const before = JSON.stringify(g.stats); let ok = false; for (let k = 0; k < 33 && !ok; k++) ok = !!g.profile.inventory[k] && g.equip(k); return { i, ok, before, after: JSON.stringify(g.stats) }; });
    note('equip', dps.ok);
    ensure(dps.ok && dps.before !== dps.after, 'equipping an item does not change the stats');
  },
  /** Three pieces of one set: the cards tell of it, the last one wakes it, and another helm would break it. */
  async sets(page, note) {
    await enter(page);
    await page.evaluate(() => {
      const { profile } = __game;
      const affixes = [['critChance', 0.03], ['maxHp', 88], ['cooldownReduction', 0.04], ['resist', 31]].map(([stat, value]) => ({ stat, value, roll: 0.6 }));
      const item = (uid, slot, base, rarity, power) => ({ uid, slot, rarity, base, name: 'Grief Vigil', ilvl: 24, implicit: 60, affixes, power, upgraded: uid % 3 });
      // Nothing in common with the worn helm, and five lines of its own: the longest card there is.
      const longest = { ...item(908, 1, 'crown_nails', 4, 6), affixes: ['lifeOnKill', 'barrierPower', 'magicFind', 'resourceGain', 'goldFind'].map((stat) => ({ stat, value: 0.1, roll: 0.6 })) };
      profile.level = 24;
      profile.inventory.fill(null);
      [item(901, 1, 'coif', 3, 4), item(902, 2, 'hauberk', 2, -1), item(903, 4, 'amulet_key', 2, -1), item(904, 1, 'crown_nails', 4, 4), item(905, 1, 'hood_votive', 3, 6), longest].forEach((it, i) => { profile.inventory[i] = it; });
      __game.changed();
      __game.equip(0);
      __game.equip(1);
      __game.openPanel('character');
    });
    await page.waitForTimeout(600);
    const text = (selector) => page.evaluate((s) => [...document.querySelectorAll(s)].map((e) => e.textContent).join(' | '), selector);
    const point = async (index) => {
      await page.mouse.move(40, 360);
      await page.waitForTimeout(200);
      await page.locator('.bag .cell').nth(index).hover();
      await page.waitForTimeout(500);
      // The card of what lies in the bag comes before the card of what is worn, or after it: both must be whole on the screen.
      const cut = await page.evaluate(() => [...document.querySelectorAll('.card')].filter((c) => { const r = c.getBoundingClientRect(); return r.top < -1 || r.bottom > innerHeight + 1; }).length);
      ensure(cut === 0, `the card of cell ${index} leaves the screen`);
    };
    ensure((await text('.doll-set')).includes("Gaoler's Key is missing"), 'the character sheet does not name the missing piece');
    await point(2);
    ensure((await text('.card .set')).includes('2 of 3 worn'), 'the card does not count the pieces');
    await shot(page, '04b-set-missing');
    const before = await page.evaluate(() => __game.world.hero.chargesMax[2]);
    await page.evaluate(() => __game.equip(2));
    await page.waitForTimeout(400);
    const after = await page.evaluate(() => ({ set: __game.stats.set, tactical: __game.world.hero.chargesMax[2] }));
    note('charges', { before, ...after });
    await point(4);
    ensure((await text('.card .lost')).includes("The Gaoler's Keep"), 'the card does not say that the set would be lost');
    await shot(page, '04c-set-whole');
    await point(3);
    await shot(page, '04d-set-unique');
    await point(5);
    await shot(page, '04e-set-longest');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    const plays = await page.evaluate(() => __game.world.hero.chargesMax[2]);
    ensure(after.set === 1 && before === 1 && plays === 2, `the set does not change the skill: ${JSON.stringify({ before, ...after, plays })}`);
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
  async keys(page, note) {
    await enter(page);
    const choose = async (name, key) => { await page.click(`.pick button[aria-label^="${name}:"]`); await page.keyboard.press(key); };
    const said = () => page.textContent('.controls-foot p');
    const own = () => page.evaluate(() => ({ ...__game.profile.settings.keys }));
    await page.keyboard.press('KeyH');
    await page.waitForTimeout(450);
    await shot(page, '19a-keys');
    await page.click('.pick button[aria-label^="Evade:"]');
    await shot(page, '19b-keys-waiting');
    await page.keyboard.press('Escape');
    ensure((await page.evaluate('__game.panel')) === 'help' && Object.keys(await own()).length === 0, 'Esc does not only leave the choice');
    await choose('Evade', 'F5');
    ensure(/taken/.test(await said()), 'F5 was not refused');
    await page.keyboard.press('KeyQ');
    const first = await said();
    await choose('Defensive skill', 'Digit1');
    await choose('Core skill', 'ShiftLeft');
    await choose('Walk up', 'ArrowUp');
    await choose('Map', 'Numpad5');
    await choose('Talk, open, take', 'KeyT');
    const map = await own();
    ensure(map.evade === 'KeyQ' && map.tactical === 'Space' && map.guard === 'Digit1' && map.core === 'Shift' && map.stand === '' && map.up === 'ArrowUp', `chosen: ${JSON.stringify(map)}`);
    await shot(page, '19c-keys-chosen');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    // The old key does nothing, the new one does it. Slots: 2 tactical, 3 guard, 5 evade are read off their cooldowns.
    const cooling = () => page.evaluate(() => { const h = __game.world.hero; return [...h.cooldown].map((c, i) => (c > 0 || h.charges[i] < h.chargesMax[i] ? i : -1)).filter((i) => i >= 0); });
    const before = await cooling();
    await page.keyboard.press('KeyE');
    await page.waitForTimeout(250);
    const old = await cooling();
    await page.keyboard.press('Digit1');
    await page.waitForTimeout(500);
    const guard = await cooling();
    await page.keyboard.press('KeyQ');
    await page.waitForTimeout(600);
    const evade = await cooling();
    ensure(before.length === 0 && old.length === 0 && guard.length === 1 && evade.length === 2, `cooling down: ${JSON.stringify({ before, old, guard, evade })}`);
    const z = await page.evaluate('__game.world.hero.z');
    await page.keyboard.down('ArrowUp');
    await page.waitForTimeout(500);
    await page.keyboard.up('ArrowUp');
    const walked = z - (await page.evaluate('__game.world.hero.z'));
    ensure(walked > 1, `the new key walks ${walked} m`);
    await shot(page, '19d-keys-hud');
    await page.evaluate(() => __game.save());
    await page.reload();
    await until(page, 'window.__game && window.__game.loading >= 1', LOAD * 1000);
    const flat = (o) => JSON.stringify(Object.entries(o).sort());
    const kept = await own();
    ensure(flat(kept) === flat(map), `after a reload: ${JSON.stringify(kept)}`);
    await page.evaluate(() => __game.openPanel('help'));
    await page.waitForTimeout(400);
    await page.click('.controls-foot .btn');
    ensure(Object.keys(await own()).length === 0, 'the keys do not go back');
    note('said', first);
    note('walked', +walked.toFixed(2));
  },
  async mouse(page, note) {
    // Playwright knows three buttons; the two under the thumb go to the browser as the system would send them.
    const wire = await page.context().newCDPSession(page);
    const BITS = { left: 1, right: 2, middle: 4, back: 8, forward: 16 };
    let at = [0, 0];
    const move = (x, y) => { at = [x, y]; return page.mouse.move(x, y); };
    const send = (type, button, buttons) => wire.send('Input.dispatchMouseEvent', { type, x: at[0], y: at[1], button, buttons, clickCount: 1 });
    const down = (button) => send('mousePressed', button, BITS[button]);
    const up = (button) => send('mouseReleased', button, 0);
    const push = async (button, ms = 90) => { await down(button); await page.waitForTimeout(ms); await up(button); await page.waitForTimeout(ms); };
    const own = () => page.evaluate(() => ({ ...__game.profile.settings.mouse }));
    const said = () => page.textContent('.controls-foot p');
    const flat = (o) => JSON.stringify(Object.entries(o).sort());
    const open = () => page.evaluate(() => __game.panel);
    /** Opens the choice with the mouse, as a player does, and answers with the button. */
    const pick = async (name) => {
      const box = await page.locator(`.pick button[aria-label^="${name}:"]`).boundingBox();
      await move(box.x + box.width / 2, box.y + box.height / 2);
      await push('left', 40);
      ensure(await page.locator('.pick button.open').count() === 1, `${name} does not wait for an answer`);
    };
    await enter(page);
    // Gone if the page is left and comes back.
    await page.evaluate(() => { window.__here = true; });
    const here = async (when) => ensure(await page.evaluate(() => window.__here === true && !!window.__game), `the page was left: ${when}`);
    await page.keyboard.press('KeyH');
    await page.waitForTimeout(450);
    await pick('Evade');
    await shot(page, '19e-mouse-waiting');
    await page.keyboard.press('Escape');
    ensure((await open()) === 'help' && Object.keys(await own()).length === 0, 'Esc does not only leave the choice');
    await pick('Evade');
    await push('back');
    await here('by the answer of the thumb');
    const first = await said();
    await pick('Basic skill with the mouse');
    await push('right');
    const second = await said();
    await pick('Ultimate');
    await push('middle');
    await pick('Map');
    await push('forward');
    // A click beside it leaves the choice of a key. It is no answer.
    await pick('Drink a potion');
    await move(at[0] - 150, at[1]);
    await push('left');
    ensure(await page.locator('.pick button.open').count() === 0, 'a click beside it does not leave the choice');
    const map = await own();
    ensure(flat(map) === flat({ evade: 'back', basic: 'right', core: 'left', ultimate: 'middle', map: 'forward' }), `chosen: ${JSON.stringify(map)}`);
    ensure((await open()) === 'help' && (await page.evaluate(() => Object.keys(__game.profile.settings.keys).length)) === 0, 'an answer closes the page or changes a key');
    await shot(page, '19f-mouse-chosen');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);

    // Each button does what it was given and nothing else. Slots: 0 basic, 1 core, 4 ultimate, 6 evade, which is a state (3) and no slot.
    await page.evaluate(() => { const h = __game.world.hero; __game.world.debug.god = true; h.resource = 100; });
    await move(width * 0.62, height * 0.42);
    const does = {};
    for (const [button, slot] of [['right', 0], ['left', 1], ['middle', 4], ['back', 6]]) {
      await until(page, '__game.world.hero.slot < 0', 4000);
      await page.evaluate(() => { const h = __game.world.hero; h.resource = 100; h.cooldown.fill(0); window.__seen = new Set(); window.__look = setInterval(() => { const slot = h.state === 3 ? 6 : h.slot; if (slot >= 0) __seen.add(slot); }, 8); });
      await push(button, 200);
      does[button] = await page.evaluate(() => { clearInterval(__look); return [...__seen]; });
      ensure(does[button].length === 1 && does[button][0] === slot, `the ${button} button does ${JSON.stringify(does[button])} and not ${slot}`);
    }
    await here('by the thumb in the fight');
    await shot(page, '19g-mouse-hud');
    await push('forward', 200);
    ensure(await page.evaluate(() => !document.querySelector('.hud-bigmap').hidden), 'the other thumb button opens no map');
    await here('by the other thumb button');
    await push('forward', 200);
    ensure(!(await page.evaluate(() => !document.querySelector('.hud-bigmap').hidden)), 'the second press does not close the map');

    // Without W A S D he walks with the button of the basic skill, and it cannot be taken away.
    await until(page, '__game.world.hero.slot < 0', 4000);
    await page.evaluate(() => __game.setSettings({ wasd: false }));
    const spot = () => page.evaluate(() => [__game.world.hero.x, __game.world.hero.z]);
    const from = await spot();
    await down('right');
    await page.waitForTimeout(700);
    await up('right');
    const to = await spot();
    const walked = Math.hypot(to[0] - from[0], to[1] - from[1]);
    ensure(walked > 1, `the button of the basic skill walks ${walked} m`);
    await page.evaluate(() => __game.openPanel('help'));
    await page.waitForTimeout(450);
    await pick('Change stance');
    await push('right');
    ensure(/walks with/.test(await said()) && flat(await own()) === flat(map), `the walk was given away: ${await said()}`);
    await shot(page, '19h-mouse-refused');
    await page.keyboard.press('Escape');

    await page.evaluate(() => __game.save());
    await page.reload();
    await until(page, 'window.__game && window.__game.loading >= 1', LOAD * 1000);
    ensure(flat(await own()) === flat(map), `after a reload: ${JSON.stringify(await own())}`);
    await page.evaluate(() => __game.openPanel('help'));
    await page.waitForTimeout(400);
    await pick('Ultimate with the mouse');
    await page.keyboard.press('Backspace');
    await pick('Evade with the mouse');
    await page.keyboard.press('KeyV');
    const { ultimate, ...rest } = map;
    ensure(flat(await own()) === flat(rest) && (await page.evaluate(() => __game.profile.settings.keys.evade)) === 'KeyV', `Backspace or a key where the mouse was asked: ${JSON.stringify(await own())}`);
    await page.getByRole('button', { name: 'Reset keys' }).click();
    ensure((await page.evaluate(() => Object.keys(__game.profile.settings.keys).length)) === 0, 'the keys do not go back');
    ensure(Object.keys(await own()).length === 0, 'the buttons do not go back');
    note('said', [first, second]);
    note('does', does);
    note('walked', +walked.toFixed(2));
  },
  async pad(page, note) {
    const NAMES = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'Back', 'Start', 'L3', 'R3', 'Up', 'Down', 'Left', 'Right'];
    /** A gamepad that the check presses. */
    const plug = () => page.evaluate(() => {
      window.__pad = { connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
      navigator.getGamepads = () => [window.__pad];
    });
    const set = (name, pressed) => page.evaluate(([i, pressed]) => { __pad.buttons[i].pressed = pressed; }, [NAMES.indexOf(name), pressed]);
    const push = async (name, ms = 120) => { await set(name, true); await page.waitForTimeout(ms); await set(name, false); await page.waitForTimeout(ms); };
    const said = () => page.textContent('.controls-foot p');
    const own = () => page.evaluate(() => ({ ...__game.profile.settings.pad }));
    const panel = () => page.evaluate('__game.panel');
    const names = () => page.evaluate('__game.views.hud.labels.showAll');
    const cap = () => page.textContent('.hud-cap');
    const choose = async (action, name) => { await page.focus(`.pick button[aria-label^="${action} on the gamepad:"]`); await push('A'); await push(name); };
    await enter(page);
    await plug();
    ensure((await cap()) === 'M', `before the first press the map has the key ${await cap()}`);
    await push('L3');
    ensure((await cap()) === 'Back', `with the gamepad in the hands the map has the button ${await cap()}`);
    await page.evaluate(() => { __cmd.dropLegendary(); });
    await set('RT', true);
    await page.waitForTimeout(400);
    ensure(await names(), 'RT does not show the names of loot');
    await shot(page, '21a-pad-hud');
    await set('RT', false);
    await page.waitForTimeout(150);
    ensure(!(await names()), 'the names stay on without RT');
    await push('Right', 250);
    ensure((await panel()) === 'character', 'the D-pad does not open the character');
    await shot(page, '21b-pad-character');
    await push('B');
    ensure((await panel()) === null, 'B does not close the panel');

    await page.evaluate(() => __game.openPanel('help'));
    await page.waitForTimeout(450);
    await shot(page, '21c-pad-controls');
    await page.focus('.pick button[aria-label^="Evade on the gamepad:"]');
    await push('A');
    await shot(page, '21d-pad-waiting');
    await push('Start');
    ensure((await panel()) === 'help' && Object.keys(await own()).length === 0, 'Start does not only leave the choice');
    await choose('Evade', 'R3');
    const first = await said();
    // B closes a panel everywhere else. Here it is an answer, and the defensive skill takes the button that is free now.
    await choose('Core skill', 'B');
    ensure((await panel()) === 'help', 'the answer B closes the page');
    const second = await said();
    await choose('Show loot names', 'L3');
    await page.focus('.pick button[aria-label^="Map on the gamepad:"]');
    await push('A');
    await page.keyboard.press('KeyZ');
    ensure(/That is a key/.test(await said()), `a key is answered with "${await said()}"`);
    await page.keyboard.press('Backspace');
    const map = await own();
    const flat = (o) => JSON.stringify(Object.entries(o).sort());
    ensure(flat(map) === flat({ evade: 'R3', core: 'B', guard: 'X', labels: 'L3', map: '' }), `chosen: ${JSON.stringify(map)}`);
    ensure((await page.evaluate(() => Object.keys(__game.profile.settings.keys).length)) === 0, 'the keys have changed too');
    await shot(page, '21e-pad-chosen');
    await push('B');
    await page.waitForTimeout(300);
    ensure((await panel()) === null, 'B does not close the page any more');

    const cooling = () => page.evaluate(() => { const h = __game.world.hero; return [...h.cooldown].map((c, i) => (c > 0 || h.charges[i] < h.chargesMax[i] ? i : -1)).filter((i) => i >= 0); });
    const before = await cooling();
    await push('RB', 250);
    const old = await cooling();
    await push('X', 300);
    const guard = await cooling();
    await page.waitForTimeout(400);
    await push('R3', 300);
    const evade = await cooling();
    ensure(before.length === 0 && old.length === 0 && guard.length === 1 && evade.length === 2, `cooling down: ${JSON.stringify({ before, old, guard, evade })}`);
    await set('L3', true);
    await page.waitForTimeout(200);
    ensure(await names(), 'the new button does not show the names of loot');
    await shot(page, '21f-pad-own-hud');
    await set('L3', false);
    await page.waitForTimeout(150);
    await page.mouse.move(500, 300);
    await page.waitForTimeout(150);
    ensure((await cap()) === 'M', `with the mouse in the hand the map has the key ${await cap()}`);

    await page.evaluate(() => __game.save());
    await page.reload();
    await until(page, 'window.__game && window.__game.loading >= 1', LOAD * 1000);
    ensure(flat(await own()) === flat(map), `after a reload: ${JSON.stringify(await own())}`);
    await page.evaluate(() => __game.openPanel('help'));
    await page.waitForTimeout(400);
    await page.getByRole('button', { name: 'Reset gamepad' }).click();
    ensure(Object.keys(await own()).length === 0, 'the buttons do not go back');
    note('said', [first, second]);
  },
  async print(page, note) {
    const IDS = { playstation: 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)', nintendo: '057e-2009-Pro Controller' };
    /** Another gamepad, whose lowest button is pressed once behind a panel, or in the game the left stick. */
    const plug = (id) => page.evaluate((id) => {
      window.__pad = { id, mapping: 'standard', connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
      navigator.getGamepads = () => [window.__pad];
    }, id);
    const push = async (i, ms = 120) => { for (const pressed of [true, false]) { await page.evaluate(([i, pressed]) => { __pad.buttons[i].pressed = pressed; }, [i, pressed]); await page.waitForTimeout(ms); } };
    const cap = () => page.textContent('.hud-cap');
    const caps = () => page.evaluate(() => [...document.querySelectorAll('.controls tr')].filter((r) => /^(Choose|Close|Pause|Evade|Basic skill|Equip or move)$/.test(r.cells[0].textContent)).map((r) => r.cells[2].textContent).join(' '));
    const show = async (print) => { await page.evaluate((padPrint) => __game.setSettings({ padPrint }), print); await page.waitForTimeout(120); };
    await enter(page);
    const read = {};
    for (const [print, id] of Object.entries(IDS)) {
      await plug(id);
      await push(10);
      await page.waitForTimeout(450);
      read[print] = [await cap()];
      // A bell-ringer's word is enough to see the button that takes and talks.
      await shot(page, `24a-${print}-hud`);
      await page.evaluate(() => __game.openPanel('help'));
      await page.waitForTimeout(450);
      read[print].push(await caps());
      await shot(page, `24b-${print}-controls`);
      // The place counts and not the letter: button 1 closes on every gamepad.
      await push(1);
      ensure((await page.evaluate('__game.panel')) === null, `${print}: the right one of the four does not close the page`);
    }
    ensure(read.playstation.join() === 'Share,R1 Cross Options Cross Circle Square', `PlayStation: ${read.playstation}`);
    ensure(read.nintendo.join() === 'Minus,R B Plus B A Y', `Nintendo: ${read.nintendo}`);
    await page.evaluate(() => __game.openPanel('settings'));
    await page.waitForTimeout(400);
    await shot(page, '24c-print-settings');
    await page.getByRole('radio', { name: 'A B X Y' }).click();
    await page.waitForTimeout(150);
    // The click was the mouse: the gamepad has to be in the hands again.
    await push(10);
    await page.waitForTimeout(450);
    ensure((await cap()) === 'Back', `told that it is an Xbox gamepad, the map has ${await cap()}`);
    await show('playstation');
    await page.evaluate(() => __game.setSettings({ pad: { map: 'Y', interact: 'B', help: 'A', basic: 'X', core: '' } }));
    await page.evaluate(() => __game.openPanel(null));
    await page.waitForTimeout(300);
    ensure((await page.evaluate(() => !!document.querySelector('.hud-cap svg path'))), 'the sign of the map is not drawn');
    await shot(page, '24d-print-signs');
    await page.evaluate(() => { __game.setSettings({ pad: {} }); __game.save(); });
    await page.reload();
    await until(page, 'window.__game && window.__game.loading >= 1', LOAD * 1000);
    ensure((await page.evaluate('__game.print')) === 'playstation', 'the choice is lost after a reload');
    note('read', read);
  },
  async stays(page, note) {
    await enter(page);
    const said = () => page.textContent('.hud-proc');
    const hits = () => page.evaluate('__game.world.run.damage');
    const names = () => page.evaluate('__game.views.hud.labels.showAll');
    const click = async () => { await page.mouse.down(); await page.waitForTimeout(60); await page.mouse.up(); };
    await page.evaluate(() => { __game.openPanel('settings'); __game.world.debug.god = true; });
    await page.waitForTimeout(400);
    for (const name of [/^Attack with one press/, /^Loot names with one press/]) await page.getByRole('switch', { name }).click();
    await shot(page, '20a-stays-settings');
    await page.evaluate(() => __game.openPanel('help'));
    await page.waitForTimeout(400);
    await shot(page, '20b-stays-controls');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);

    // One click, and the hands are off the button from here on. With nobody there he walks as ever.
    await page.mouse.move(640, 250);
    await click();
    await page.waitForTimeout(700);
    ensure(/stays on/.test(await said()), `the click says "${await said()}"`);
    const from = await hero(page);
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(700);
    await page.keyboard.up('KeyW');
    const walked = from.z - (await hero(page)).z;
    ensure(walked > 2, `he walks ${walked.toFixed(2)} m with the basic skill on and nobody there`);
    await page.evaluate(() => { __cmd.spawnPack(); __cmd.spawnPack(); });
    await page.waitForTimeout(900);
    const before = await hits();
    for (let i = 0; i < 4; i++) { await aim(page); await page.waitForTimeout(500); }
    const dealt = (await hits()) - before;
    ensure(dealt > 0, 'one click does not keep the basic skill on');
    await shot(page, '20c-stays-fight');

    await page.evaluate(() => __cmd.spawnPack());
    await page.waitForTimeout(600);
    await aim(page);
    await click();
    ensure(/off/.test(await said()), `the second click says "${await said()}"`);
    await page.waitForTimeout(700);
    const ended = await hits();
    await page.waitForTimeout(1200);
    ensure((await hits()) === ended, 'the second click does not end the basic skill');

    // Where the button also walks, one click on an enemy is the whole fight against him.
    await page.evaluate(() => { __game.setSettings({ wasd: false }); __cmd.spawnPack(); const w = __game.world; w.enemies.hp.fill(400); w.enemies.maxHp.fill(400); });
    await page.waitForTimeout(600);
    // Husks leap: a click may find nobody where one stood a moment ago. Then he clicks again, as people do.
    const pursues = () => page.evaluate(() => { const { targetEnemy: i } = __game.world.hero; return i >= 0 && __game.world.enemies.life[i] === 1; });
    for (let i = 0; i < 5 && !(await pursues()); i++) { await aim(page); await click(); }
    ensure(await pursues(), 'five clicks on enemies meet nobody');
    await page.mouse.move(640, 60);
    await page.waitForTimeout(600);
    const first = await hits();
    await page.waitForTimeout(1500);
    const chased = (await hits()) - first;
    ensure(chased > 0, 'one click on an enemy is one blow');
    await page.evaluate(() => __game.setSettings({ wasd: true }));

    await page.keyboard.press('AltLeft');
    await page.waitForTimeout(200);
    const shown = await names();
    await shot(page, '20d-stays-names');
    await page.keyboard.press('AltLeft');
    ensure(shown && !(await names()), 'Alt does not show the names and hide them again');
    await page.evaluate(() => __game.save());
    await page.reload();
    await until(page, 'window.__game && window.__game.loading >= 1', LOAD * 1000);
    ensure(await page.evaluate('__game.profile.settings.attackStays && __game.profile.settings.namesStay'), 'the settings are lost after a reload');
    note('walked', +walked.toFixed(2));
    note('damage', Math.round(dealt));
    note('chased', Math.round(chased));
  },
  async death(page, note) {
    await enter(page);
    await page.evaluate(() => { const w = __game.world; for (let i = 0; i < 3; i++) __cmd.spawnPack(); w.hero.hp = 1; });
    await until(page, '__game.world.hero.dead', 20000);
    await until(page, '__game.panel === "death"', 10000);
    // The buttons take no answer in their first moments (STARTLE in ui.tsx).
    await page.waitForTimeout(1100);
    await shot(page, '06-death');
    await page.getByRole('button', { name: 'Rise again' }).click();
    await page.waitForTimeout(500);
    const h = await hero(page);
    ensure(!h.dead && h.hp > 0, 'the hero does not stand up again');
    note('respawned', h);
  },
  /** "Tell the ringer": what is typed reaches the page and not the fight, and the words outlive a bad line. */
  async word(page, note) {
    const sent = [];
    /** Any other answer than 204 is none of the small server: some networks answer everything with a page of their own. */
    let status = 200;
    await page.route('**/api/word', (route) => { sent.push(route.request().postDataJSON()); return route.fulfill({ status }); });
    await enter(page);
    const sheet = page.getByRole('dialog', { name: 'Tell the ringer' });
    const box = page.getByRole('textbox', { name: 'Your words' });
    const tell = () => page.getByRole('button', { name: 'Tell the ringer' }).click();
    const panel = () => page.evaluate('__game.panel');
    const words = 'I, C, K, P and M: every one of them opens a panel. 1 2 3 4';
    await page.keyboard.press('Escape');
    await tell();
    ensure(await box.evaluate((e) => e === document.activeElement), 'he has to look for the place to write');
    await page.keyboard.type(words);
    await sheet.getByRole('radio', { name: 'unfair' }).click();
    // The focus is on a button now, and a click lands beside the page: these letters are still not meant for the game.
    await page.keyboard.press('KeyM');
    await page.mouse.click(8, 8);
    await page.keyboard.press('KeyC');
    ensure((await panel()) === 'pause' && (await box.inputValue()) === words, 'a letter has reached the game, or not the page');
    await page.keyboard.press('Escape');
    ensure((await sheet.count()) === 0 && (await panel()) === 'pause', 'Esc does not close this page alone');
    await tell();
    ensure((await box.inputValue()) === words, 'the words are gone after the page was closed');
    await shot(page, '24-word');
    const send = (name) => sheet.getByRole('button', { name, exact: true }).click();
    await send('Send');
    await sheet.getByText('It did not get through.').waitFor();
    ensure((await box.inputValue()) === words && (await sheet.getByRole('button', { name: 'Copy' }).count()) === 1, 'words that did not get through cannot be copied');
    await shot(page, '24b-word-lost');
    status = 204;
    await sheet.getByRole('switch', { name: 'Send these facts along' }).click();
    await send('Send again');
    await sheet.getByText('The ringer has heard you.').waitFor();
    await shot(page, '24c-word-sent');
    ensure(sent.length === 2 && sent[0].facts?.hero === 'penitent' && sent[1].facts === null && sent[1].about === 'unfair' && sent[1].words === words, `sent: ${JSON.stringify(sent)}`);

    // With a gamepad B closes the page, and then the menu behind it.
    await page.evaluate(() => {
      window.__pad = { connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
      navigator.getGamepads = () => [window.__pad];
    });
    const b = async () => { for (const on of [true, false]) { await page.evaluate((on) => { __pad.buttons[1].pressed = on; }, on); await page.waitForTimeout(120); } };
    await page.waitForTimeout(120);
    await b();
    ensure((await sheet.count()) === 0 && (await panel()) === 'pause', 'B does not close this page alone');
    await b();
    ensure((await panel()) === null, 'B does not go back to the fight');
    note('facts', sent[0].facts);
  },
  /** The hero's own dead: strength where he rose again, ash where the run was over. */
  async fallen(page, note) {
    await enter(page);
    /** Falls where he stands, by one blow, from the pack around him. */
    const fall = () => page.evaluate(() => { const w = __game.world; w.hero.iframes = 0; __cmd.spawnPack(); w.hero.hp = 1; });
    await page.evaluate(() => { const w = __game.world; const g = w.level.spawns[0]; __sim.placeHero(w, g.x, g.z, 0); });
    await fall();
    await until(page, '__game.panel === "death"', 20000);
    await page.waitForTimeout(1100);
    await shot(page, '06-fallen-words');
    await page.getByRole('button', { name: 'Rise again' }).click();
    await page.evaluate(() => { const w = __game.world; const f = w.fallen; __game.frozen = true; w.debug.god = true; __sim.placeHero(w, f.x - 3, f.z - 1, 1.2); });
    await page.waitForTimeout(900);
    const lies = await page.evaluate(() => __game.world.fallen.state);
    ensure(lies === 2, `his body does not lie there: ${lies}`);
    await shot(page, '06-fallen-lies');
    await page.evaluate(() => { const w = __game.world; __sim.placeHero(w, w.fallen.x - 1, w.fallen.z, 1.5); });
    await page.waitForTimeout(700);
    await shot(page, '06-fallen-taken');
    const own = await page.evaluate(() => { const { hero: h, fallen: f, stats } = __game.world; return { state: f.state, barrier: h.barrier / stats.maxHp, blessed: h.buffs[8] }; }); // BuffId.Shrine
    note('strength', own);
    ensure(own.state === 0 && own.barrier > 0.2 && own.blessed > 8, 'his own dead gives him nothing');

    const vigil = { kind: 'waves', tier: 0, seed: 4 };
    await page.evaluate(async (run) => { __game.frozen = false; await __game.startRun(run); __game.world.director.wave = 6; __sim.placeHero(__game.world, 3, 2, 0); }, vigil);
    await page.waitForTimeout(300);
    await fall();
    await until(page, '__game.summary', 30000);
    await page.waitForTimeout(1200);
    await shot(page, '06-fallen-end');
    const waits = await page.evaluate(() => __game.summary.waits);
    ensure(waits >= 6, `the end of the run promises ${waits} ash`);
    await page.evaluate(async (run) => { await __game.startRun(run); }, vigil);
    await page.waitForTimeout(1500);
    await shot(page, '06-fallen-waits');
    const ash = await page.evaluate(() => { const w = __game.world; w.debug.god = true; const was = __game.profile.ash; __sim.placeHero(w, w.fallen.x, w.fallen.z, 0); return was; });
    await until(page, `__game.profile.ash === ${ash + waits}`, 3000);
    ensure(await page.evaluate(() => !__game.profile.fallen.waves), 'it would pay again');
    note('ash', waits);
    await page.evaluate(() => { __game.profile.fallen.waves = { x: 3, z: 2, yaw: 0, classId: 0, wave: 7, ash: 7 }; __game.openPanel('waypoint'); });
    await page.waitForTimeout(500);
    await page.getByRole('radio', { name: /Vigil/ }).first().click();
    await page.waitForTimeout(400);
    await shot(page, '06-fallen-roads');
  },
  /** Three candles of a vigil: they rise after the second wave, he walks to one with the keys and keeps it, and goes past the next three. */
  async vigil(page, note) {
    await enter(page);
    await page.evaluate(async () => { await __game.startRun({ kind: 'waves', tier: 0, seed: 4 }); __game.world.debug.god = true; });
    const state = () => page.evaluate(() => { const { hero: h, candles: c, director: d } = __game.world; return { x: h.x, z: h.z, offer: [...c.offer], cx: [...c.x], cz: [...c.z], by: c.by, kept: c.kept, taken: c.taken, wave: d.wave, breather: d.breather }; });
    /** Everybody of this wave and of those before `wave` lies down at once. */
    const clear = async (wave) => {
      for (let k = 0; k < 120; k++) {
        const s = await state();
        if (s.wave === wave && s.breather > 0) return;
        await page.evaluate((wave) => { const { director: d } = __game.world; if (d.wave > 0 && d.wave <= wave && d.breather <= 0) { d.waveLeft.fill(0); __cmd.killAll(); } else if (d.wave < wave) d.breather = Math.min(d.breather, 0.1); }, wave);
        await page.waitForTimeout(100);
      }
      throw new Error(`wave ${wave} does not end`);
    };
    await clear(2);
    await page.waitForTimeout(1500);
    await shot(page, '06-vigil-candles');
    const said = await page.evaluate(() => [...document.querySelectorAll('.hud-card-speech')].map((e) => e.textContent).join());
    ensure(/Three candles rise/.test(said), `he is told "${said}"`);
    const before = await state();
    ensure(new Set(before.offer).size === 3 && Math.min(...before.offer) >= 0, `the candles are ${before.offer}`);
    ensure(before.breather > 8, `only ${before.breather} s to choose`);
    // To the one on the right, as a player goes.
    const held = new Set();
    const hold = async (key, on) => { if (held.has(key) === on) return; if (on) held.add(key); else held.delete(key); await page.keyboard[on ? 'down' : 'up'](key); };
    for (let k = 0; k < 80; k++) {
      const s = await state();
      const [dx, dz] = [s.cx[2] - s.x, s.cz[2] - s.z];
      const go = s.by !== 2;
      await hold('KeyD', go && dx > 0.3); await hold('KeyA', go && dx < -0.3); await hold('KeyS', go && dz > 0.3); await hold('KeyW', go && dz < -0.3);
      if (!go) break;
      await page.waitForTimeout(40);
    }
    await page.waitForTimeout(300);
    await shot(page, '06-vigil-stands');
    await until(page, '__game.world.candles.taken === 1', 3000);
    const after = await state();
    ensure(after.kept === 1 << before.offer[2], `he keeps ${after.kept} and not light ${before.offer[2]}`);
    ensure(after.breather <= 2.6, `the next wave is ${after.breather} s away`);
    await page.waitForTimeout(700);
    await shot(page, '06-vigil-kept');
    const names = () => page.evaluate(() => [...document.querySelectorAll('.hud-kept:not([hidden]) > span')].map((e) => e.textContent));
    const first = await names();
    ensure(first.length === 1 && first[0].startsWith('The '), `the tracker names ${first}`);
    await until(page, '__game.world.director.wave === 3', 4000);
    await clear(4);
    await page.waitForTimeout(900);
    const second = await state();
    ensure(Math.min(...second.offer) >= 0 && !second.offer.includes(before.offer[2]), `the second time the candles are ${second.offer}`);
    await page.evaluate(() => { __game.world.director.breather = 0.4; });
    await until(page, '__game.world.director.wave === 5 && __game.world.candles.offer[0] < 0', 4000);
    ensure((await state()).taken === 1, 'he keeps what he has not chosen');
    note('candles', { offered: before.offer, kept: first });
  },
  /**
   * Grave lights of an undervault: packs fall and a light follows each time, one goes out with a deep wound, he sets the others
   * on the water with the key of stations; in a second run he leads them past the great enemy into the last chest.
   */
  async lights(page, note) {
    await enter(page);
    const begin = () => page.evaluate(async () => { await __game.startRun({ kind: 'dungeon', tier: 0, seed: 4 }); __game.world.debug.god = true; });
    const state = () => page.evaluate(() => ({ ...__game.world.wisps, packs: __game.world.level.spawns.length }));
    const told = (kind) => page.evaluate((kind) => [...document.querySelectorAll(kind)].filter((e) => !e.hidden).map((e) => e.textContent).join(), kind);
    const rest = async (g) => {
      await page.evaluate((g) => { const w = __game.world; const s = w.level.spawns[g]; __sim.placeHero(w, s.x, s.z + 1, 0); }, g);
      for (let k = 0; k < 100; k++) {
        if (await page.evaluate((g) => __game.world.director.groupState[g] === 3, g)) return;
        await page.waitForTimeout(100);
        await page.evaluate(() => { __cmd.killAll(); });
      }
      throw new Error(`pack ${g} does not fall`);
    };
    await begin();
    await rest(0);
    await until(page, '__game.world.wisps.count === 1', 3000);
    await page.waitForTimeout(900);
    await shot(page, '06-lights-first');
    const first = await told('.hud-card-side');
    ensure(/A grave light goes with you/.test(first), `he is told "${first}"`);
    for (const g of [1, 2, 3]) await rest(g);
    await until(page, '__game.world.wisps.count === 4', 3000);
    await page.waitForTimeout(300);
    ensure((await told('.hud-kept')) === 'Grave lights 4 of 5', `the tracker says "${await told('.hud-kept')}"`);
    await page.evaluate(() => { const { hero, stats } = __game.world; hero.hp = stats.maxHp * 0.3; });
    await until(page, '__game.world.wisps.count === 3', 2000);
    await page.waitForTimeout(250);
    await shot(page, '06-lights-out');
    await page.evaluate(() => { const { hero, stats } = __game.world; hero.hp = stats.maxHp; });
    // To the basin with the keys and down with the key of stations, as a player does it.
    const basin = await page.evaluate(() => {
      const w = __game.world;
      const b = w.level.stations.find((s) => s.kind === 'basin');
      __sim.placeHero(w, b.x + Math.sin(b.rotY) * 3.4, b.z + Math.cos(b.rotY) * 3.4, b.rotY + Math.PI);
      return { x: b.x, z: b.z };
    });
    await until(page, `!document.querySelector('.hud-card-big')`, 12000);
    await page.waitForTimeout(300);
    await shot(page, '06-lights-choice');
    const held = new Set();
    const hold = async (key, on) => { if (held.has(key) === on) return; if (on) held.add(key); else held.delete(key); await page.keyboard[on ? 'down' : 'up'](key); };
    for (let k = 0; k < 80; k++) {
      const [dx, dz] = await page.evaluate(({ x, z }) => [x - __game.world.hero.x, z - __game.world.hero.z], basin);
      const go = Math.hypot(dx, dz) > 1.9;
      await hold('KeyD', go && dx > 0.3); await hold('KeyA', go && dx < -0.3); await hold('KeyS', go && dz > 0.3); await hold('KeyW', go && dz < -0.3);
      if (!go) break;
      await page.waitForTimeout(40);
    }
    await page.keyboard.press('KeyG');
    await until(page, '__game.world.wisps.set === 3', 3000);
    await page.waitForTimeout(1300);
    await shot(page, '06-lights-water');
    ensure((await told('.hud-kept')) === 'Three lights on the water', `the tracker says "${await told('.hud-kept')}"`);
    ensure(/Wystan has 18% less life/.test(await told('.hud-card-speech')), `he is told "${await told('.hud-card-speech')}"`);

    await begin();
    for (const g of [0, 1]) await rest(g);
    await until(page, '__game.world.wisps.count >= 2', 3000);
    const { count } = await state();
    await page.evaluate(() => { const w = __game.world; w.director.groupState.fill(3); const b = w.level.boss; __sim.placeHero(w, b.x, b.z + 4, Math.PI); });
    await until(page, '__game.world.boss >= 0', 15000);
    await page.waitForTimeout(4500);
    for (let k = 0; k < 40 && !(await page.evaluate(() => __game.world.director.chest.state)); k++) { await page.evaluate(() => { __cmd.killAll(); }); await page.waitForTimeout(300); }
    await page.evaluate(() => { const w = __game.world; const { chest } = w.director; __sim.placeHero(w, chest.x, chest.z + 1.3, Math.PI); });
    await page.waitForTimeout(550);
    await shot(page, '06-lights-home');
    await until(page, `__game.world.wisps.home === ${count} && __game.world.wisps.count === 0`, 8000);
    await page.waitForTimeout(700);
    ensure((await told('.hud-kept')) === `${['', '', 'Two', 'Three', 'Four', 'Five'][count]} lights led home`, `the tracker says "${await told('.hud-kept')}"`);
    note('lights', await state());
  },
  async save(page, note) {
    await enter(page);
    await page.evaluate(() => { __cmd.levelUp(); __cmd.dropLegendary(); });
    await page.waitForTimeout(1500);
    await page.evaluate(() => { __game.allocateSkill('basic'); __game.save(); });
    const before = await page.evaluate(() => ({ level: __game.profile.level, skills: __game.profile.skills }));
    await page.reload({ waitUntil: 'load' });
    await until(page, 'window.__game && window.__game.loading >= 1', LOAD * 1000);
    const after = await page.evaluate(() => ({ level: __game.profile.level, skills: __game.profile.skills }));
    note('level', after.level);
    ensure(before.level > 1 && JSON.stringify(before) === JSON.stringify(after), `save does not survive a reload: ${JSON.stringify([before, after])}`);
  },
  /** A hero goes into a file and comes back out of it, with the keyboard alone; other files and a second thought change nothing. */
  async file(page, note) {
    await enter(page);
    await page.evaluate(() => { __game.profile.level = 12; __game.setSettings({ shake: 0.4 }); __game.openPanel('settings'); });
    await page.waitForTimeout(400);
    const press = async (name) => { await page.getByRole('button', { name }).focus(); await page.keyboard.press('Enter'); };
    const stored = async (name) => { const [file] = await Promise.all([page.waitForEvent('download'), press(name)]); return [file.suggestedFilename(), readFileSync(await file.path(), 'utf8')]; };
    const load = async (name, buffer) => {
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), press('Load a file')]);
      await chooser.setFiles({ name, mimeType: 'application/json', buffer: Buffer.from(buffer) });
      await page.waitForTimeout(300);
    };
    const said = () => page.locator('.saved [role="status"]').textContent();
    const [name, text] = await stored('Save to a file');
    note('file', `${name}, ${text.length} bytes`);
    ensure(/^mourngate-penitent-level-12-\d{4}-\d\d-\d\d\.json$/.test(name), `the file is called ${name}`);
    await shot(page, '06-file-saved');

    await page.evaluate(() => { Object.assign(__game.profile, { level: 20, gold: 777 }); __game.changed(); });
    const own = () => page.evaluate(() => [__game.profile.level, __game.profile.gold, __game.profile.settings.shake, __game.panel]);
    const before = JSON.stringify(await own());
    for (const [what, content, answer] of [['notes.json', '{"version":3}', /not a saved game/], ['torn.json', text.slice(0, 300), /cannot be read/], ['huge.json', ' '.repeat(2 ** 21 + 1), /too large/]]) {
      await load(what, content);
      ensure(answer.test(await said()) && !(await page.getByRole('alertdialog').count()), `${what}: "${await said()}"`);
    }
    await shot(page, '06-file-refused');
    await load(name, text);
    const asked = await page.getByRole('alertdialog').textContent();
    ensure(/level 12 .*level 20/.test(asked), `the question does not name both levels: ${asked}`);
    const [mine, kept] = await stored('Save mine first');
    ensure(/level-20/.test(mine) && JSON.parse(kept).save.gold === 777, `the present hero went into ${mine}`);
    await shot(page, '06-file-question');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    ensure(JSON.stringify(await own()) === before, `a second thought leaves ${JSON.stringify(await own())} of ${before}`);

    await load(name, text);
    await page.evaluate(() => __game.setSettings({ shake: 0.7 }));
    await press('Load the file');
    await until(page, 'window.__game.loading >= 1 && window.__game.panel === "title"', LOAD * 1000);
    await shot(page, '06-file-title');
    await page.reload({ waitUntil: 'load' });
    await until(page, 'window.__game && window.__game.loading >= 1', LOAD * 1000);
    const after = await own();
    note('after', after);
    ensure(after[0] === 12 && after[1] !== 777 && after[2] === 0.7, `after loading: ${JSON.stringify(after)}`);
  },
  async runs(page, note) {
    await enter(page);
    // First of all an undervault with no other piece of the late file than its basin: nothing has asked for that file yet.
    await page.evaluate(() => __game.startRun({ kind: 'dungeon', tier: 4, seed: 1369987 }));
    await page.waitForTimeout(1500);
    await shot(page, '07-basin-only');
    for (const kind of ['dungeon', 'bossrush', 'waves']) {
      const ms = await page.evaluate(async (kind) => { const t = performance.now(); await __game.startRun({ kind, tier: 0, seed: 4 }); return performance.now() - t; }, kind);
      note(`${kind} load ms`, Math.round(ms));
      await page.waitForTimeout(kind === 'waves' ? 7000 : 3000);
      await shot(page, `07-${kind}`);
    }
  },
  /** A floor with wax works: candles come, their stumps burn on, and what burns to the end rises as a Clot, both in their own bodies and with their own sounds. Then frost sets a pool. */
  async wax(page, note) {
    await enter(page);
    await page.evaluate(() => __game.startRun({ kind: 'dungeon', tier: 0, seed: 303 }));
    const floor = await page.evaluate(() => {
      const w = __game.world;
      w.debug.god = true;
      const [x0, z0, x1, z1] = w.level.wax?.[0] ?? [0, 0, 0, 0];
      __sim.placeHero(w, (x0 + x1) / 2, (z0 + z1) / 2, 0);
      return { rooms: w.level.wax?.length ?? 0, candles: w.level.spawns.flatMap((s) => s.members).reduce((n, m) => n + (m.type === 7 ? m.count : 0), 0) }; // EnemyType.Taperling
    });
    note('floor', floor);
    ensure(floor.rooms > 0 && floor.candles >= 3, 'this floor has no wax works');
    /** Lumps that burn, pools that are set, Clots that live. */
    const now = () => page.evaluate(() => {
      const { wax: p, enemies: e } = __game.world;
      const count = (a, ok) => a.reduce((n, _, i) => n + (ok(i) ? 1 : 0), 0);
      return { lumps: count(p.state, (i) => p.state[i] === 1 && p.lump[i]), set: count(p.state, (i) => p.state[i] === 2), clots: count(e.life, (i) => e.life[i] === 1 && e.type[i] === 8) };
    });
    await page.waitForTimeout(2600);
    // EnemyType.Taperling and .Clot. A Clot is on no list of the floor, so its model has to be there before the first one rises.
    // `shell` falls when the real geometry has been poured into the crowd. The asset itself keeps the one triangle of its shell.
    const bodies = await page.evaluate(() => [7, 8].map((t) => { const a = __game.views.assets.enemies[t]; return { id: a.id, own: !a.shell && !a.standIn }; }));
    note('bodies', bodies);
    ensure(bodies.every((b) => b.own), 'somebody made of wax has no model');
    await shot(page, '25-candles');
    await page.evaluate(() => __cmd.killAll());
    await page.waitForTimeout(900);
    const fallen = await now();
    note('after the kill', fallen);
    await shot(page, '25a-lumps');
    ensure(fallen.lumps >= 3, 'the dead candles leave nothing that burns');
    await until(page, '(() => { const e = __game.world.enemies; return e.life.some((l, i) => l === 1 && e.type[i] === 8); })()', 8000);
    await page.waitForTimeout(1400);
    await shot(page, '25b-clot');
    const sound = await page.evaluate(() => { const { state, synthesized, started } = __game.views.audio.info; return { state, synthesized, started }; });
    note('sound', sound);
    ensure(sound.state === 'running' && sound.synthesized === 0, 'a sound of the wax does not come from its file');
    await page.evaluate(() => __cmd.pourWax());
    await page.waitForTimeout(500);
    await page.evaluate(() => __cmd.touchWax(true));
    await page.waitForTimeout(450);
    const firm = await now();
    note('after the frost', firm);
    await shot(page, '25c-set');
    ensure(firm.set >= 1, 'frost does not set the wax');
  },
  /** A vigil fought and lost: the page after it tells what really happened, and the last runs remember it. */
  async end(page, note) {
    await enter(page);
    await page.evaluate(async () => { await __game.startRun({ kind: 'waves', tier: 0, seed: 4 }); __game.world.debug.god = true; });
    // Packs need the ways to the hero, which the first steps work out.
    await page.waitForTimeout(500);
    for (let k = 0; k < 3; k++) {
      await page.evaluate(() => { __cmd.healFull(); __cmd.spawnPack(); });
      await page.waitForTimeout(500);
      const at = await aim(page);
      await page.mouse.click(...at, { button: 'right' });
      await page.waitForTimeout(500);
      await page.mouse.down();
      await page.waitForTimeout(700);
      await page.mouse.up();
    }
    await page.evaluate(() => { const w = __game.world; w.debug.god = false; for (let i = 0; i < 3; i++) __cmd.spawnPack(); w.hero.hp = 1; });
    await until(page, '__game.summary', 30000);
    await page.waitForTimeout(1200);
    const { summary: s, run } = await page.evaluate(() => ({ summary: __game.summary, run: { ...__game.world.run } }));
    const { damage, bestHit, killer } = s.detail;
    note('damage', damage.map((d) => `${d.source} ${Math.round(d.amount)}`));
    note('best hit', bestHit);
    note('killer', killer);
    ensure(damage.length > 1 && damage.every((d, i) => d.name && d.amount > 0 && (!i || d.amount <= damage[i - 1].amount)), 'the damage has no sources, or they are not in order');
    ensure(damage.reduce((a, d) => a + d.amount, 0) <= run.damage * 1.01, 'the sources add up to more than was dealt');
    ensure(bestHit.amount > 0 && bestHit.name, 'the best hit has no name');
    ensure(killer?.name && killer.attack, 'nobody struck the hero down');
    for (const [w, h] of [[1280, 720], [2560, 1440], [width, height]]) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(250);
      await shot(page, `09-end-${h}`);
      const page1 = await page.evaluate(() => ({
        text: document.querySelector('.summary').innerText,
        bars: document.querySelectorAll('.deeds li').length,
        out: [...document.querySelectorAll('.summary *')].filter((e) => !e.closest('svg') && e.offsetWidth).filter((e) => { const r = e.getBoundingClientRect(); return r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight; }).length,
      }));
      ensure(page1.bars === damage.length && page1.text.includes(killer.name) && page1.text.includes(bestHit.name), 'the page leaves something out');
      ensure(page1.out === 0, `${page1.out} parts of the end screen lie outside of ${w}x${h}`);
    }
    // The way on, without a mouse.
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await until(page, '!__game.summary && __game.loading >= 1 && __game.run.kind === "waves"', 30000);
    await page.evaluate(async () => { __game.leaveRun(); });
    await until(page, '__game.loading >= 1 && __game.run.kind === "campaign"', 30000);
    await page.evaluate(() => __game.openPanel('waypoint'));
    await page.getByRole('tab', { name: 'Last runs' }).click();
    await page.waitForTimeout(300);
    await shot(page, '09-history');
    const rows = await page.locator('.history tbody tr').allInnerTexts();
    note('history', rows);
    ensure(rows.length === 1 && rows[0].includes('Today') && rows[0].includes('The Long Vigil'), 'the run is not in the history');
  },
  /** The practice yard as a player walks it: in by the crossroads, a trial, a second one beside it, seven puppets, and home with nothing. */
  async yard(page, note) {
    await enter(page);
    const owned = () => page.evaluate(() => { const p = __game.profile; return JSON.stringify([p.level, p.xp, p.gold, p.ash, p.sigils, p.inventory, p.history, p.bests, p.fallen]); });
    const tally = () => page.evaluate(() => document.querySelector('.hud-tally').innerText.replace(/\s+/g, ' '));
    const before = await owned();
    await page.evaluate(() => __game.openPanel('waypoint'));
    await page.getByRole('radio', { name: /The Practice Yard/ }).click();
    await page.getByRole('button', { name: 'Set out' }).click();
    await until(page, 'window.__game.run?.kind === "yard" && window.__game.loading >= 1 && window.__game.panel === null', 30000);
    await page.evaluate(() => __sim.placeHero(__game.world, 0.2, 1.7, Math.PI));
    const trial = async () => {
      await page.waitForTimeout(600);
      await page.mouse.move(...await page.evaluate(() => { const o = {}; __game.views.stage.cam.worldToScreen(0, 1.2, 0, o); return [o.x, o.y]; }));
      await page.mouse.down();
      await page.waitForTimeout(6500);
      await page.mouse.up();
      return tally();
    };
    const first = await trial();
    await shot(page, '21-yard');
    ensure(/damage per second Since the first blow [1-9]/.test(first) && /Penance \d+ %/.test(first), `the tally says: ${first}`);
    await page.keyboard.press('KeyG');
    const second = await trial();
    note('tally', second);
    ensure(/before \S+, now \S+, [+−]\d+\.\d %/.test(second), `two trials are not compared: ${second}`);
    await page.locator('.hud-tally').getByRole('button', { name: 'Hang seven puppets' }).click();
    await until(page, 'window.__game.world.enemies.alive === 7');
    await page.mouse.move(width / 2, height / 2);
    await page.waitForTimeout(600);
    await shot(page, '22-yard-seven');
    // On the way home the crossroads have one button more than at home.
    await page.evaluate(() => __game.openPanel('waypoint'));
    await page.waitForTimeout(500);
    await shot(page, '22-yard-roads');
    const gap = await page.evaluate(() => document.querySelector('.roads-in + .actions .btn').getBoundingClientRect().top - document.querySelector('.roads-list > .btn').getBoundingClientRect().bottom);
    ensure(gap >= 0, `the way home reaches ${-gap} px under the button below it`);
    await page.evaluate(() => __game.openPanel(null));
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Return to Mourngate' }).click();
    await until(page, 'window.__game.run?.kind === "campaign" && window.__game.loading >= 1', 30000);
    ensure(await page.evaluate(() => document.querySelector('.hud-tally').hidden), 'the tally stays on the screen at home');
    ensure(await owned() === before, 'the yard has changed what he owns');
  },
  /** The descent of the day keeps its promises: afflictions, best time and one reward. */
  async daily(page, note) {
    await enter(page);
    const ask = () => page.evaluate(() => ({ ...__game.daily(__game.profile.tier), ash: __game.profile.ash, sigils: __game.profile.sigils }));
    const promise = await ask();
    note('today', promise);
    ensure(promise.best === 0 && promise.reward, 'a new save has already cleared the day');
    await page.evaluate(() => __game.openPanel('waypoint'));
    await page.getByRole('radio', { name: /Day's Descent/ }).click();
    await page.waitForTimeout(400);
    await shot(page, '10-daily-open');
    const named = await page.locator('.afflictions b').allInnerTexts();
    await page.getByRole('button', { name: 'Set out' }).click();
    await until(page, '__game.loading >= 1 && __game.run.daily', 30000);
    const got = await page.evaluate('__game.world.tier.affixes');
    note('afflictions', named);
    ensure(got === promise.afflictions && named.length === got.toString(2).replaceAll('0', '').length, 'the afflictions are not the promised ones');
    // The boss falls, and the hero leaves by the gate.
    await page.evaluate(() => { __game.world.debug.god = true; __cmd.spawnBoss(); });
    // Nothing hurts him before he has risen.
    await until(page, '__cmd.killAll(), __game.world.director.victory', 25000);
    await page.evaluate(() => { const w = __game.world; w.hero.atStation = w.level.stations.findIndex((s) => s.kind === 'exit'); });
    await until(page, '__game.summary', 15000);
    await page.waitForTimeout(1200);
    await shot(page, '10-daily-end');
    const end = await page.evaluate('__game.summary');
    const after = await ask();
    note('after', after);
    ensure(end.victory && end.daily === promise.day && end.record, 'the first win of the day is no record');
    const told = await page.locator('.summary .unlocked').innerText();
    ensure(told.includes('First win today') && told.includes(String(promise.reward.ash)), 'the end screen does not tell of the reward of the day');
    ensure(after.reward === null && Math.abs(after.best - end.time) < 0.01, 'the day does not remember its best time');
    // One line for a friend: copied, and with a link that carries the time to beat.
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.getByRole('button', { name: 'Copy for a friend' }).click();
    await page.getByRole('button', { name: 'Copied' }).waitFor();
    const line = await page.evaluate(() => navigator.clipboard.readText());
    const link = line.split(' ').at(-1);
    note('line', line);
    ensure(line.includes(clockOf(end.time)) && named.every((n) => line.includes(n)), 'the copied line does not tell the time and the afflictions');
    ensure(link.endsWith(`#mark=${promise.day}.${end.tier}.${Math.floor(end.time)}`), 'the link does not carry the time to beat');
    await shot(page, '10-daily-copied');
    ensure(after.ash >= promise.ash + promise.reward.ash && after.sigils >= promise.sigils + promise.reward.sigils, 'the reward of the day was not paid');
    await page.evaluate(() => { __game.leaveRun(); });
    await until(page, '__game.loading >= 1 && __game.run.kind === "campaign"', 30000);
    await page.evaluate(() => __game.openPanel('waypoint'));
    await page.getByRole('radio', { name: /Day's Descent/ }).click();
    await page.waitForTimeout(300);
    await shot(page, '10-daily-done');
    ensure((await page.locator('.road .record').first().innerText()).includes('Reward of the day taken'), 'the waypoint still offers the reward');
    // The crossroads still know the descent. Where the clipboard is closed, the line itself stands there, selected.
    await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new DOMException('closed', 'NotAllowedError')); });
    await page.getByRole('button', { name: 'Copy for a friend' }).click();
    await page.getByLabel('Copy this line').waitFor();
    await shot(page, '10-daily-by-hand');
    const picked = await page.evaluate(() => { const e = document.activeElement; return e.value?.slice(e.selectionStart, e.selectionEnd); });
    ensure(picked?.endsWith(new URL(link).hash), 'without a clipboard the line is not there to be copied by hand');
    // The friend opens the link in a game of his own.
    const other = await page.context().browser().newContext({ viewport: { width, height } });
    try {
      const friend = await other.newPage();
      await open(friend);
      await friend.evaluate((hash) => { location.hash = hash; }, new URL(link).hash);
      await friend.locator('.title .mark').waitFor();
      await shot(friend, '10-daily-friend');
      const news = await friend.locator('.title .mark').innerText();
      note('news', news);
      ensure(news.includes(clockOf(end.time)), 'the title does not tell the time of the friend');
    } finally { await other.close(); }
  },
  /** Size of the numbers, warning colours and flashes: set by hand, seen in the fight, kept over a reload. */
  async sight(page, note) {
    await enter(page);
    await page.evaluate(() => __game.openPanel('settings'));
    await page.getByRole('slider', { name: /Size of the numbers/ }).fill('160');
    await page.getByRole('slider', { name: /Flashes/ }).fill('15');
    await page.getByRole('radio', { name: 'Yellow and blue' }).click();
    await page.waitForTimeout(1300);
    await shot(page, '11-settings');
    const want = { numberScale: 1.6, flashes: 0.15, warnings: 'clear' };
    const settings = () => page.evaluate(() => { const { numberScale, flashes, warnings } = __game.profile.settings; return { numberScale, flashes, warnings }; });
    note('settings', await settings());
    ensure(JSON.stringify(await settings()) === JSON.stringify(want), 'the controls do not change the settings');
    await page.keyboard.press('Escape');
    await page.evaluate(() => { __game.world.debug.god = true; __cmd.healFull(); __cmd.spawnPack(); __cmd.spawnElite(); });
    await page.waitForTimeout(900);
    const at = await aim(page);
    await page.mouse.click(...at, { button: 'right' });
    await page.waitForTimeout(260);
    await shot(page, '11-clear-fight');
    ensure((await page.evaluate(() => getComputedStyle(document.querySelector('.hud')).getPropertyValue('--flash'))) === '0.15', 'the interface still flashes');
    await page.evaluate(() => { __cmd.spawnBoss(); });
    await until(page, '__game.world.boss >= 0', 15000);
    await until(page, 'Array.from(__game.world.hazards.active).some((a, i) => a && __game.world.hazards.team[i] === 1)', 25000);
    await page.evaluate(() => { __game.world.debug.god = false; __game.world.hero.hp = __game.world.stats.maxHp * 0.25; __game.world.debug.god = true; });
    await page.waitForTimeout(450);
    await shot(page, '11-clear-boss');
    await page.evaluate(() => __game.save());
    await page.reload({ waitUntil: 'load' });
    await until(page, 'window.__game && window.__game.loading >= 1', LOAD * 1000);
    ensure(JSON.stringify(await settings()) === JSON.stringify(want), 'the settings do not survive a reload');
    // Somebody whose system asks for less motion starts calm.
    const calm = await page.context().browser().newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
    try {
      const first = await calm.newPage();
      await open(first);
      const start = await first.evaluate(() => { const { flashes, shake } = __game.profile.settings; return { flashes, shake }; });
      note('calm start', start);
      ensure(start.flashes < 0.5 && start.shake === 0, 'prefers-reduced-motion does not make a new profile calm');
    } finally { await calm.close(); }
  },
  /** The window in other shapes in the middle of a fight, and the wheel all the way in: whoever begins a blow stands in the picture. */
  async shapes(page, note) {
    await enter(page);
    await page.evaluate(() => { __game.world.debug.god = true; __cmd.spawnPack(); __cmd.spawnPack(); });
    const fight = (seconds) => page.evaluate(async (seconds) => {
      const { world: w, views } = __game;
      const { cam } = views.stage;
      const e = w.enemies;
      const o = {};
      const seen = { begun: 0, unseen: 0 };
      const winds = (i) => e.life[i] === 1 && e.state[i] === 3; // Life.Alive, EnemyState.Windup
      // A blow that was on its way when the window changed began in another picture.
      const was = Array.from({ length: e.cap }, (_, i) => winds(i));
      const end = performance.now() + seconds * 1000;
      while (performance.now() < end) {
        await new Promise(requestAnimationFrame);
        if (e.alive < 12) __cmd.spawnPack();
        for (let i = 0; i < e.cap; i++) {
          if (winds(i) && !was[i] && e.tier[i] < 2) {
            cam.worldToScreen(e.x[i], 1, e.z[i], o);
            seen.begun++;
            if (o.x < 0 || o.x > innerWidth || o.y < 0 || o.y > innerHeight) seen.unseen++;
          }
          was[i] = winds(i);
        }
      }
      return { ...seen, view: [w.view.narrow, w.view.near].map((v) => +v.toFixed(3)) };
    }, seconds);
    for (const [name, w, h, want] of [['16 to 10', 1280, 800, 1], ['4 to 3', 960, 720, 1], ['square', 800, 800, 0.75], ['tall', 540, 960, 0.422]]) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(300);
      const r = await fight(3);
      note(name, r);
      await shot(page, `20-${name.replaceAll(' ', '-')}`);
      ensure(Math.abs(r.view[0] - want) < 0.002 && r.view[1] === 1, `${name}: the rules take the picture for ${r.view[0]} of its width, not ${want}`);
      ensure(r.begun > 0, `${name}: nobody strikes`);
      ensure(r.unseen === 0, `${name}: ${r.unseen} of ${r.begun} blows began outside the picture`);
    }
    await page.setViewportSize({ width, height });
    await page.mouse.move(width / 2, height / 2);
    for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -100);
    await page.waitForTimeout(900);
    const close = await fight(3);
    note('zoomed in', close);
    await shot(page, '20-zoomed-in');
    ensure(Math.abs(close.view[1] - 0.75) < 0.01, `the rules do not know that the player has zoomed in: ${close.view[1]}`);
    ensure(close.begun > 0 && close.unseen === 0, `zoomed in: ${close.unseen} of ${close.begun} blows began outside the picture`);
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

const names = Object.keys(CHECKS).filter((n) => !only.length || only.includes(n));
const unknown = only.filter((n) => !(n in CHECKS));
if (unknown.length) { console.error(`no such check: ${unknown.join(', ')}. There are ${Object.keys(CHECKS).join(', ')}`); process.exit(64); }
const reportFile = join(out, 'report.json');
const read = () => { try { return JSON.parse(readFileSync(reportFile, 'utf8')); } catch { return []; } };

/** First file of dist/ that a build of now would change. Compares contents: artists install files with old times. */
async function stale() {
  const same = (file, bytes) => { const s = statSync(file, { throwIfNoEntry: false }); return s?.size === bytes.length && readFileSync(file).equals(bytes); };
  const { output } = await build({ logLevel: 'silent', build: { write: false } });
  const code = output.find((o) => !same(join('dist', o.fileName), Buffer.from(o.type === 'chunk' ? o.code : o.source)));
  if (code) return code.fileName;
  // The page knows under which names the files of public/assets lie in dist/assets.
  const names = JSON.parse(/id="asset-table"[^>]*>([^<]*)</.exec(output.find((o) => o.fileName === 'index.html').source)[1]);
  return readdirSync('public', { recursive: true }).find((f) => {
    if (!statSync(join('public', f)).isFile()) return false;
    // The build packs the models and writes their new sizes into the list. The packed ones carry the hash of what they are now.
    if (f === join('assets', 'manifest.json')) return false;
    const name = names[relative('assets', f)];
    if (f.endsWith('.glb')) return !statSync(join('dist/assets', name), { throwIfNoEntry: false }) || !name.includes(createHash('sha256').update(readFileSync(join('dist/assets', name))).digest('hex').slice(0, 8));
    return !same(join('dist', name ? join('assets', name) : f), readFileSync(join('public', f)));
  });
}

if (!process.env.IN_SLOT) {
  const old = has('dev') || site ? undefined : await stale();
  if (old) { console.error(`dist/ is not built from these files (${old} differs): run pnpm build first, or use --dev`); process.exit(65); }
  rmSync(reportFile, { force: true });
  for (let left = names; left.length;) {
    const r = spawnSync(process.execPath, ['scripts/slot.mjs', 'chromium', '1', '--max', String(MAX), '--tied', '--', process.execPath, ...process.argv.slice(1)], { stdio: 'inherit', env: { ...process.env, IN_SLOT: '1' } });
    const done = read();
    const rest = names.filter((n) => !done.some((c) => c.name === n));
    if (rest.length === left.length) {
      // The job came back without a single result: the check it was busy with hangs, or the browser does not start.
      done.push({ name: rest[0], ok: false, error: `no result: the job ended with ${r.status ?? r.signal}`, seconds: 0, facts: {}, problems: [] });
      console.log(`FAIL ${rest[0]} ${done.at(-1).error}`);
      writeFileSync(reportFile, JSON.stringify(done, null, 1));
      rest.shift();
    }
    left = rest;
  }
  const report = read();
  console.log(`${report.filter((r) => r.ok).length} of ${report.length} checks pass`);
  process.exit(report.every((r) => r.ok) ? 0 : 1);
}

const started = Date.now();
const server = site ? null : has('dev')
  ? await createServer({ server: { port: 0, hmr: false, watch: null }, logLevel: 'error' }).then((s) => s.listen())
  : await preview({ preview: { port: 0 }, logLevel: 'error' });
base = site ? site.origin + site.pathname : `http://localhost:${server.httpServer.address().port}/`;
const report = read();
const browser = await launch({ vsync: !has('uncapped') });
try {
  for (const name of names) {
    if (report.some((r) => r.name === name)) continue;
    if (Date.now() - started > BUDGET * 1000) break;
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    page.setDefaultTimeout(30000);
    const problems = watch(page);
    const facts = {};
    const t0 = Date.now();
    let error = null;
    try {
      await CHECKS[name](page, (k, v) => { facts[k] = v; });
    } catch (e) {
      error = e.message.split('\n').slice(0, 3).join(' ');
      await shot(page, `fail-${name}`).catch(() => {});
    }
    const bad = problems.filter((p) => p.kind !== 'warning' || p.text.includes('using the stand-in'));
    report.push({ name, ok: !error && bad.length === 0, error, seconds: (Date.now() - t0) / 1000, facts, problems: problems.slice(0, 8) });
    const r = report.at(-1);
    console.log(`${r.ok ? 'PASS' : 'FAIL'} ${name} ${r.seconds.toFixed(1)}s ${error ?? ''} ${JSON.stringify(facts)}`);
    for (const p of problems.slice(0, 6)) console.log(`   [${p.kind}] ${p.text.slice(0, 400)}`);
    // After every check: a job that is killed keeps what it has.
    writeFileSync(reportFile, JSON.stringify(report, null, 1));
    await context.close();
  }
} finally {
  await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 3000))]);
  await Promise.race([server?.close(), new Promise((r) => setTimeout(r, 2000))]);
}
process.exit(0);
