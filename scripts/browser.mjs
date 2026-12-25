// Shared headless Chromium launcher: real WebGPU, muted, no vsync cap unless asked.
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

export function chromiumPath() {
  const cache = join(homedir(), 'Library/Caches/ms-playwright');
  for (const d of (existsSync(cache) ? readdirSync(cache) : []).filter((n) => /^chromium-\d+$/.test(n)).sort().reverse()) {
    const base = join(cache, d, 'chrome-mac-arm64');
    const app = existsSync(base) ? readdirSync(base).find((f) => f.endsWith('.app')) : null;
    if (app) return join(base, app, 'Contents/MacOS', app.replace('.app', ''));
  }
  return undefined;
}

/** vsync false lifts the 60 Hz cap so frame cost can be measured. */
export async function launch({ vsync = true } = {}) {
  const args = ['--mourngate-check', '--mute-audio', '--enable-unsafe-webgpu', '--enable-gpu', '--use-angle=metal', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'];
  if (!vsync) args.push('--disable-frame-rate-limit', '--disable-gpu-vsync');
  const executablePath = chromiumPath();
  return chromium.launch({ headless: true, timeout: 20000, args, ...(executablePath ? { executablePath } : { channel: 'chrome' }) });
}

/** Collects console errors, warnings and page errors. Favicon noise and requests cut off by leaving the page are ignored. */
export function watch(page) {
  const problems = [];
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/favicon/.test(m.location()?.url ?? '')) problems.push({ kind: m.type(), text: m.text().slice(0, 1200) }); });
  page.on('pageerror', (e) => problems.push({ kind: 'pageerror', text: `${e.message}\n${(e.stack ?? '').split('\n').slice(1, 4).join('\n')}` }));
  page.on('requestfailed', (r) => r.failure()?.errorText !== 'net::ERR_ABORTED' && problems.push({ kind: 'requestfailed', text: `${r.url()} ${r.failure()?.errorText}` }));
  return problems;
}

/**
 * Waits until `what`, a function or an expression, gives something true in the page, and returns it. Playwright's own
 * waitForFunction polls with eval, which the security policy of the live site forbids.
 */
export async function until(page, what, timeout = 30000) {
  for (const end = Date.now() + timeout; ;) {
    const found = await page.evaluate(what);
    if (found) return found;
    if (Date.now() > end) throw new Error(`not within ${timeout / 1000} s: ${String(what).slice(0, 120)}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}
