// Walks through every panel of the real game with the keyboard alone, or with a gamepad alone.
// node scripts/parity/input.mjs [keys|pad]   (default keys)
// Focus must never leave the open panel, the arrows must reach every control, no press may reach the hero behind a panel,
// and a screen that the game opens by itself must not be answered by a press that was meant for the fight.
// The 3D picture is switched off, so this says nothing about it. Prints what is wrong and exits 1 when anything is.
import { spawnSync } from 'node:child_process';
import { createServer } from 'vite';
import { launch, watch } from '../browser.mjs';

if (!process.env.IN_SLOT) {
  const r = spawnSync(process.execPath, ['scripts/slot.mjs', 'chromium', '1', '--max', '170', '--tied', '--', process.execPath, ...process.argv.slice(1)], { stdio: 'inherit', env: { ...process.env, IN_SLOT: '1' } });
  process.exit(r.status ?? 1);
}
const mode = process.argv[2] ?? 'keys';
if (!['keys', 'pad'].includes(mode)) throw new Error(`keys or pad, not ${mode}`);

/** Standard mapping of the Gamepad API. */
const PAD = { a: 0, b: 1, x: 2, y: 3, start: 9, up: 12, down: 13, left: 14, right: 15 };
/** As long as STARTLE in ui.tsx, and a little more. */
const STARTLE = 1000;
const STATIONS = ['smith', 'stash', 'waypoint'];
/** What a choice inside a panel turns it into. */
const PAGES = { waypoint: ["The Day's Descent", 'Last runs', 'Roads'] };
/** Buttons that end the run or the save; they have a test of their own below. */
const FINAL = /Erase|Leave|Title|Return|Depart|Travel|Descend|Begin/i;

const problems = new Set();
const wrong = (text) => problems.add(text);
let checks = 0;

/** Runs before the game: a gamepad that the script presses. */
function stubPad() {
  const pad = { connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
  window.__pad = pad;
  window.__padOn = false;
  navigator.getGamepads = () => (window.__padOn ? [pad] : []);
}

/** Runs in the page: a hero with something in every panel, and a record of what reaches him. */
async function setup(mode) {
  const g = window.__game;
  g.views.stage.render = () => {};
  const p = g.profile;
  Object.assign(p, { level: 34, gold: 90000, ash: 400, sigils: 9, paragonPoints: 14, tierUnlocked: 3 });
  const [{ generateItem }, { Rng }] = await Promise.all(['systems/item-gen', 'core/rng'].map((m) => import(`/src/game/${m}.ts`)));
  const rng = new Rng(4);
  const item = (i, ref, classId) => generateItem(rng, 30, i % 5, i % 5, ref + Math.floor(rng.next() * 1e6), classId);
  const heard = { leaks: [], edges: 0 };
  const poll = g.input.poll.bind(g.input);
  g.input.poll = (out) => {
    poll(out);
    if (g.panel !== null && (out.pressed || out.held || out.moveX || out.moveZ || out.interact)) heard.leaks.push(`${g.panel}: pressed ${out.pressed} held ${out.held}`);
    if (out.pressed) heard.edges++;
  };
  window.__padOn = mode === 'pad';
  window.T = {
    heard,
    home: g.world.level.id,
    stock() {
      for (let i = 0; i < 20; i++) p.inventory[i] = item(i, 5000, i % 2);
      for (let i = 0; i < 12; i++) p.stash[i] = item(i, 9000, 0);
      p.history = Array.from({ length: 20 }, (_, i) => ({ day: '2026-12-24', kind: 'waves', tier: 0, classId: 0, victory: false, time: 60 + i, kills: i, wave: 1 + i, bestHit: 100, daily: false }));
      g.changed();
    },
    state() {
      const a = document.activeElement;
      const scopes = [...document.querySelectorAll('.mg [data-scope]')];
      return { panel: g.panel, summary: !!g.summary, inside: !!scopes.at(-1)?.contains(a), what: a ? `${a.tagName}.${a.className} ${(a.ariaLabel ?? a.textContent ?? '').slice(0, 30)}` : 'null', scopes: scopes.length };
    },
    /** What the hero would show if a key had reached him. */
    hero: () => { const h = g.world.hero; return [h.x, h.z, ...h.cooldown].join(); },
    toStation(kind) {
      const w = g.world;
      const s = w.level.stations.find((t) => t.kind === kind);
      if (!s) throw new Error(`no ${kind} in ${w.level.id}`);
      window.__sim.placeHero(w, s.x + 0.7, s.z + 0.7, 0);
    },
    /** Follows the four arrows from every control: which ones does nobody reach from the first one? */
    async reach() {
      const { moveFocus } = await import('/src/game/ui/panels/ui.tsx');
      const root = [...document.querySelectorAll('.mg [data-scope]')].at(-1);
      const all = [...root.querySelectorAll('button,input,select,a[href],[tabindex]')].filter((el) => !el.disabled && el.checkVisibility() && el.getBoundingClientRect().width > 0);
      const scroll = (el) => [el, el.parentElement, el.parentElement?.parentElement].map((n) => n?.scrollTop).join();
      const start = document.activeElement;
      const seen = new Set([start]);
      const queue = [start];
      while (queue.length) {
        const el = queue.pop();
        for (const dir of ['up', 'down', 'left', 'right']) {
          el.focus({ preventScroll: true });
          // An arrow may scroll a long list first and move on with the next press.
          for (let before = ''; document.activeElement === el && before !== scroll(el);) {
            before = scroll(el);
            moveFocus(root, dir);
          }
          const to = document.activeElement;
          if (!root.contains(to)) return { total: all.length, missed: [`lost going ${dir} from ${el.className}`] };
          if (seen.has(to)) continue;
          seen.add(to);
          queue.push(to);
        }
      }
      start.focus();
      return { total: all.length, missed: all.filter((el) => !seen.has(el)).map((el) => `${el.tagName}.${el.className} ${(el.ariaLabel ?? el.textContent ?? '').slice(0, 30)}`) };
    },
    async kill() {
      const { damageHero } = await import('/src/game/sim/combat.ts');
      const h = g.world.hero;
      h.barrier = 0;
      for (let i = 0; i < 40 && !h.dead; i++) { h.iframes = 0; damageHero(g.world, 1e6, -1, 0); }
    },
    finish() {
      const detail = { damage: [{ source: 'cindercleave', name: 'Cinder Cleave', amount: 9000 }], dealt: 9000, bestHit: { source: 'cindercleave', name: 'Cinder Cleave', amount: 410 }, taken: 900, eliteKills: 3, potions: 2, deaths: 1, killer: null };
      g.summary = { kind: 'waves', tier: 0, daily: null, victory: false, time: 754, kills: 312, gold: 8421, items: 19, wave: 14, unlockedTier: -1, detail, before: { time: 0, wave: 16 }, record: false };
      g.changed();
    },
  };
  T.stock();
}

/** One way to play. `move`, `act` and so on do the same on both. */
function hands(page) {
  const frames = (n = 2) => page.evaluate((n) => new Promise((r) => { const f = () => (n-- > 0 ? requestAnimationFrame(f) : r()); f(); }), n);
  const down = (name) => page.evaluate((i) => { __pad.buttons[i].pressed = true; }, PAD[name]);
  const up = (name) => page.evaluate((i) => { __pad.buttons[i].pressed = false; }, PAD[name]);
  const pad = async (name) => { await down(name); await frames(); await up(name); await frames(); };
  const key = async (k) => { await page.keyboard.press(k); await frames(1); };
  const PAD_WAY = ['down', 'right', 'down', 'left', 'up', 'right', 'down'];
  const KEY_WAY = ['Tab', 'ArrowDown', 'ArrowRight', 'Tab', 'ArrowUp', 'ArrowLeft', 'Shift+Tab'];
  const use = mode === 'pad'
    ? { move: (i) => pad(PAD_WAY[i % 7]), act: () => pad('a'), other: () => pad('x'), lock: () => pad('y'), close: () => pad('b') }
    : { move: (i) => key(KEY_WAY[i % 7]), act: () => key('Enter'), other: () => key('KeyE'), lock: () => key('KeyL'), close: () => key('Escape') };
  /** What opens each panel. The rest has no key of its own on this device and is opened by the script. */
  const open = mode === 'pad'
    ? { character: () => pad('right'), skills: () => pad('left'), pause: () => pad('start'), smith: () => pad('down'), stash: () => pad('down'), waypoint: () => pad('down') }
    : { character: () => key('KeyC'), skills: () => key('KeyK'), paragon: () => key('KeyP'), help: () => key('KeyH'), pause: () => key('Escape'), smith: () => key('KeyG'), stash: () => key('KeyG'), waypoint: () => key('KeyG') };
  return { frames, down, up, pad, key, use, open };
}

async function walk(page) {
  const { frames, use, key, open } = hands(page);
  const state = () => page.evaluate(() => T.state());
  const openPanel = async (id) => { await page.evaluate((id) => __game.openPanel(id), id); await frames(4); };
  const look = async (where) => {
    checks++;
    const s = await state();
    if ((s.panel !== null || s.summary) && !s.inside) wrong(`${where}: focus lost to ${s.what}`);
    return s;
  };
  const shut = async (where) => {
    let s = await state();
    for (let i = 0; i < 4 && s.panel !== null; i++) { await use.close(); s = await state(); }
    if (s.panel !== null) wrong(`${where}: ${s.panel} does not close`);
    const before = await page.evaluate(() => T.heard.edges);
    await frames(6);
    if ((await page.evaluate(() => T.heard.edges)) !== before) wrong(`${where}: the closing press reached the hero`);
  };
  /** Back to the first level after a trip through the Crossroads. */
  const goHome = async () => {
    const loaded = () => page.waitForFunction('__game.loading >= 1', null, { timeout: 40000 });
    await loaded();
    await page.evaluate(() => __game.leaveRun());
    await frames(4);
    await loaded();
    await openPanel(null);
  };

  await look('title');
  await use.move(1);
  await look('title');
  await use.close();
  if ((await state()).panel !== 'title') wrong('title: Esc leaves it');
  await page.evaluate(() => document.querySelector('[data-autofocus]').focus());
  await use.act();
  await frames(4);
  if ((await state()).panel !== null) wrong(`title: cannot enter (${(await state()).what})`);

  for (const id of ['character', 'skills', 'paragon', 'help', 'pause', 'settings', ...STATIONS]) {
    const go = async () => {
      if (await page.evaluate(() => __game.loading < 1 || __game.world.level.id !== T.home)) await goHome();
      if (STATIONS.includes(id)) { await page.evaluate((id) => T.toStation(id), id); await frames(); }
      if (open[id]) await open[id]();
      else await openPanel(id);
      await frames(4);
      return state();
    };
    let s = await go();
    if (s.panel !== id) {
      wrong(`${id}: does not open (${s.panel})`);
      await openPanel(null);
      continue;
    }
    await look(`${id} open`);
    const { total, missed } = await page.evaluate(() => T.reach());
    if (missed.length) wrong(`${id}: arrows never reach ${missed.length} of ${total}: ${missed.slice(0, 4).join(' | ')}`);
    for (let i = 0; i < 26; i++) { await use.move(i); await look(`${id} move ${i}`); }
    for (const name of PAGES[id] ?? []) {
      const found = await page.evaluate((name) => { const el = [...document.querySelectorAll('.mg [data-scope] button')].find((b) => b.textContent.includes(name)); el?.focus(); return !!el; }, name);
      if (!found) { wrong(`${id}: no way to ${name}`); continue; }
      await use.act();
      await frames();
      await look(`${id}, ${name}`);
      const r = await page.evaluate(() => T.reach());
      if (r.missed.length) wrong(`${id}, ${name}: arrows never reach ${r.missed.slice(0, 4).join(' | ')}`);
    }
    const before = await page.evaluate(() => T.hero());
    if (mode === 'keys') for (const k of ['KeyQ', 'KeyW', 'KeyR', 'KeyX', 'KeyF', 'KeyD', 'Space', 'KeyG', 'KeyM']) { await key(k); await look(`${id} ${k}`); }
    if ((await state()).panel === id && (await page.evaluate(() => T.hero())) !== before) wrong(`${id}: a key moved the hero`);
    // Use whatever has the focus; a panel that this closes or changes is opened again.
    for (let i = 0; i < 24; i++) {
      s = await state();
      if (s.panel !== id) {
        if (s.panel !== null) await shut(`${id} -> ${s.panel}`);
        s = await go();
        if (s.panel !== id) break;
      }
      for (let k = 0; k <= i % 3; k++) await use.move(i * 3 + k);
      const target = (await state()).what;
      if (FINAL.test(target)) continue;
      await (i % 5 === 3 ? use.other() : i % 7 === 5 ? use.lock() : use.act());
      await frames();
      await look(`${id} use "${target}"`);
    }
    if ((await state()).panel) await shut(id);
    console.log(`${id}: arrows reach ${total - missed.length} of ${total} controls`);
    // On the page of controls that went over the keys and the buttons: the ones below press the game's own.
    const moved = await page.evaluate(() => { const { keys, mouse, pad } = __game.profile.settings; __game.setSettings({ keys: {}, mouse: {}, pad: {} }); return [keys, mouse, pad].reduce((n, map) => n + Object.keys(map).length, 0); });
    if (moved) console.log(`${id}: ${moved} keys or buttons moved, and put back`);
    await page.evaluate(() => T.stock());
  }

  await openPanel('settings');
  await page.evaluate(() => [...document.querySelectorAll('.form-in .btn')].at(-1).focus());
  await use.act();
  await frames(3);
  if ((await look('erase dialog')).scopes !== 2) wrong('erase dialog: does not open');
  for (let i = 0; i < 6; i++) { await use.move(i); await look(`erase dialog ${i}`); }
  await use.close();
  await frames();
  const after = await look('after the erase dialog');
  if (after.panel !== 'settings' || after.scopes !== 1) wrong('erase dialog: Esc does not go back to the settings');
  if (!/Erase/.test(after.what)) wrong(`erase dialog: focus goes back to ${after.what}`);
  await shut('settings');
}

/** Death and the summary open in the middle of a fight, when the hands are busy. */
async function sudden(page) {
  const { frames, down, up, key, use } = hands(page);
  const screens = {
    death: {
      open: async () => { await page.evaluate(() => T.kill()); await page.waitForFunction('__game.panel === "death"', null, { timeout: 15000 }); },
      away: () => page.evaluate(() => __game.respawn()),
      isUp: () => page.evaluate(() => __game.panel === 'death'),
    },
    summary: {
      open: () => page.evaluate(() => T.finish()),
      away: () => page.evaluate(() => { __game.summary = null; __game.changed(); }),
      isUp: () => page.evaluate(() => !!__game.summary),
    },
  };
  const press = mode === 'pad' ? () => use.act() : () => key('Space');
  const hold = mode === 'pad' ? () => down('a') : () => page.keyboard.down('Space');
  const release = mode === 'pad' ? () => up('a') : () => page.keyboard.up('Space');
  for (const [id, s] of Object.entries(screens)) {
    await s.open();
    await frames(3);
    await press();
    await frames(3);
    if (!(await s.isUp())) wrong(`${id}: a press in its first moment answers it`);
    else await s.away();
    await frames(3);

    await hold();
    await s.open();
    // The browser repeats a key that stays down; the driver does so only when asked.
    for (let t = 0; t < STARTLE; t += 50) { if (mode === 'keys') await hold(); await page.waitForTimeout(50); }
    await release();
    await frames(3);
    if (!(await s.isUp())) { wrong(`${id}: a button held since the fight answers it`); continue; }
    for (let i = 0; i < 6; i++) {
      checks++;
      const t = await page.evaluate(() => T.state());
      if (!t.inside) wrong(`${id}: focus lost to ${t.what}`);
      await use.move(i);
    }
    await use.close();
    await frames();
    if (!(await s.isUp())) { wrong(`${id}: Esc leaves it`); continue; }
    await page.evaluate(() => document.querySelector('.mg [data-autofocus]').focus());
    await press();
    await frames(4);
    if (await s.isUp()) wrong(`${id}: its main button does nothing`);
    await page.waitForFunction('__game.loading >= 1', null, { timeout: 40000 });
    await page.evaluate(() => { if (__game.panel !== null) __game.openPanel(null); });
    await frames(4);
  }
}

/** Where settings and controls lead back to, and which keys work on them. */
async function sheets(page) {
  const { frames, key } = hands(page);
  const at = () => page.evaluate(() => __game.panel);
  const hudShown = () => page.evaluate(() => getComputedStyle(document.querySelector('.hud')).visibility !== 'hidden');
  for (const origin of ['title', 'pause']) {
    for (const [sheet, keys] of [['help', ['KeyH']], ['settings', ['Escape']], ['help', ['Escape']]]) {
      await page.evaluate((id) => __game.openPanel(id), origin);
      await page.evaluate((id) => __game.openPanel(id), sheet);
      await frames(3);
      if (origin === 'title') {
        if (await hudShown()) wrong(`${sheet} over the title: the HUD is visible`);
        for (const k of ['KeyC', 'KeyK', 'KeyP']) await key(k);
        if ((await at()) !== sheet) wrong(`${sheet} over the title: a panel key leads to ${await at()}`);
      }
      for (const k of keys) await key(k);
      await frames();
      if ((await at()) !== origin) wrong(`${sheet} from ${origin}: ${keys} leads to ${await at()}`);
    }
  }
  await page.evaluate(() => __game.openPanel(null));
  await frames(3);
}

/** Things only a mouse and a screen reader notice. */
async function pointerAndSpeech(page) {
  const { frames, key } = hands(page);
  const { mouse } = page;
  const place = () => page.evaluate(() => document.querySelector('.port .world').style.transform);
  await page.evaluate(() => __game.openPanel('skills'));
  await frames(4);
  // A drag that begins just below the top bar and ends on it: the tree is let go, although it never hears of it.
  const edge = await page.evaluate(() => {
    for (let y = 1; y < innerHeight; y++) if (document.elementFromPoint(innerWidth * 0.5, y)?.closest('.port') && !document.elementFromPoint(innerWidth * 0.5, y).closest('button')) return y;
    return -1;
  });
  if (edge < 2) wrong('skills: no bar above the tree to test the drag with');
  await mouse.move(640, edge + 2);
  await mouse.down();
  await mouse.move(640, edge - 2);
  await mouse.up();
  const before = await place();
  await mouse.move(640, edge + 60);
  await mouse.move(700, edge + 160);
  if ((await place()) !== before) wrong('skills: the tree follows the mouse with no button held');
  await page.evaluate(() => __game.openPanel(null));

  for (const [panel, cell] of [['skills', '.port button'], ['paragon', '[data-cell]'], ['character', '.cell:not(.empty)']]) {
    await page.evaluate((id) => __game.openPanel(id), panel);
    await frames(4);
    // Tooltips follow the focus only after a key, not after the mouse.
    await key('Tab');
    const spoken = await page.evaluate(async (css) => {
      const wait = () => new Promise((r) => setTimeout(r, 160));
      for (const el of document.querySelectorAll(css)) {
        el.focus();
        await wait();
        const text = document.getElementById(document.activeElement.getAttribute('aria-describedby') ?? '')?.textContent;
        if (text) return text;
        if (document.querySelector('[role="tooltip"]')) return '';
      }
      return null;
    }, cell);
    if (!spoken) wrong(`${panel}: ${spoken === null ? 'no control shows a tooltip' : 'the tooltip belongs to no control'}`);
    await page.evaluate(() => __game.openPanel(null));
  }
  await frames(40);
  const meters = await page.evaluate(() => {
    const { hero, stats } = __game.world;
    return [...document.querySelectorAll('.hud [role="meter"]')].map((m) => ({ name: m.ariaLabel, now: Number(m.ariaValueNow), want: m.ariaLabel === 'Life' ? Math.ceil(hero.hp) : Math.ceil(hero.resource), max: Number(m.ariaValueMax), full: Math.round(m.ariaLabel === 'Life' ? stats.maxHp : stats.maxResource) }));
  });
  if (meters.length !== 2 || meters.some((m) => !m.name || Math.abs(m.now - m.want) > Math.max(2, m.max * 0.02) || m.max !== m.full)) wrong(`life and resource are not spoken: ${JSON.stringify(meters)}`);
  if (await page.evaluate(() => { const c = document.getElementById('stage'); return c.getAttribute('role') !== 'img' || !c.ariaLabel; })) wrong('the picture has no name');
  await key('Escape');
  await page.evaluate(() => __game.openPanel(null));
}

/** The tools of developers are a file of their own; without it the game must still start and say nothing. */
async function withoutTools(browser, url) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await page.route(/debug-install/, (r) => r.abort());
  await page.goto(`${url}?debug=1`, { waitUntil: 'load' });
  await page.getByRole('button', { name: 'Enter Mourngate' }).waitFor({ timeout: 60000 });
  await page.waitForTimeout(500);
  if (await page.getByRole('alert').count()) wrong('without the debug tools the game says that it cannot run');
  await page.close();
}

const server = await createServer({ server: { port: 0, hmr: false, watch: null }, logLevel: 'error' });
await server.listen();
const browser = await launch();
try {
  const url = `http://localhost:${server.httpServer.address().port}/`;
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const messages = watch(page);
  await page.addInitScript(stubPad);
  await page.goto(`${url}?test=1`, { waitUntil: 'load' });
  await page.waitForFunction('window.__game && window.__game.loading >= 1 && window.__game.panel === "title"', null, { timeout: 60000 });
  await page.evaluate(setup, mode);
  await walk(page);
  await sudden(page);
  if (mode === 'keys') {
    await sheets(page);
    await pointerAndSpeech(page);
  }
  const leaks = await page.evaluate(() => T.heard.leaks);
  if (leaks.length) wrong(`the hero heard ${leaks.length} presses behind panels: ${leaks.slice(0, 3).join('; ')}`);
  // A warning about somebody's model says nothing about the input; an error does.
  for (const m of messages) if (m.kind !== 'warning') wrong(`${m.kind}: ${m.text.slice(0, 300)}`);
  await page.close();
  if (mode === 'keys') await withoutTools(browser, url);
} catch (e) {
  wrong(String(e.stack ?? e).slice(0, 600));
} finally {
  await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 3000))]);
  await Promise.race([server.close(), new Promise((r) => setTimeout(r, 2000))]);
}
console.log(`${mode}: focus looked up ${checks} times, ${problems.size} problems`);
for (const p of [...problems].slice(0, 30)) console.log(` - ${p}`);
process.exit(problems.size ? 1 : 0);
