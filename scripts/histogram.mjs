// Luminance statistics of screenshots, compared with the measured reference looks.
// node scripts/histogram.mjs <file.png|jpg ...> [--look snow|crypt|boss] [--mask hud|none] [--grid] [--json]
// Luma = 0.2126 R + 0.7152 G + 0.0722 B of the encoded sRGB values, 0..255 (as in docs/reference-manifest.json, which also holds the targets).
// Several files are pooled per percentile the way the reference was measured: median over frames.
// --look prints ok / off per target and exits 1 when something is off. --mask hud ignores the HUD areas of a 16:9 frame.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

/** [low, high] accepted per statistic and look, and the HUD mask as fractions of the frame, from the reference manifest. */
const manifest = JSON.parse(readFileSync(new URL('../docs/reference-manifest.json', import.meta.url), 'utf8'));
const STATS = { 'luma-mean': 'mean', 'luma-p5': 'p5', 'luma-p25': 'p25', 'luma-p50': 'p50', 'luma-p75': 'p75', 'luma-p95': 'p95', 'luma-p99': 'p99', saturation: 'satMean', 'black-share': 'below16', detail: 'detail', 'mid-hue': 'midHue', hues: 'midHue' };
const PERCENT = new Set(['below16']);
export const LOOKS = Object.fromEntries(['snow', 'crypt', 'boss'].map((look) => [look, Object.fromEntries(manifest.grading[look].flatMap(({ id, acceptance: a }) => {
  const key = STATS[id.slice(look.length + 1)];
  // The boss hue is that of the shadows, not of the middle band.
  if (!key || (look === 'boss' && key === 'midHue')) return [];
  const k = PERCENT.has(key) ? 0.01 : 1;
  return [[key, [(a.min ?? 0) * k, (a.max ?? Infinity) * k]]];
}))]));
const HUD = manifest.meta.hudMask.rects.map(([x0, y0, x1, y1]) => [x0 / 1280, y0 / 720, x1 / 1280, y1 / 720]);

function decodePng(buf) {
  let at = 8;
  let w = 0, h = 0, depth = 0, type = 0, interlace = 0;
  const idat = [];
  while (at < buf.length) {
    const len = buf.readUInt32BE(at);
    const kind = buf.toString('latin1', at + 4, at + 8);
    const body = buf.subarray(at + 8, at + 8 + len);
    if (kind === 'IHDR') { w = body.readUInt32BE(0); h = body.readUInt32BE(4); depth = body[8]; type = body[9]; interlace = body[12]; }
    else if (kind === 'IDAT') idat.push(body);
    at += len + 12;
  }
  if (depth !== 8 || interlace || (type !== 2 && type !== 6)) return null;
  const ch = type === 6 ? 4 : 3;
  const raw = inflateSync(Buffer.concat(idat));
  const stride = w * ch;
  const px = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (stride + 1)];
    for (let i = 0; i < stride; i++) {
      const v = raw[y * (stride + 1) + 1 + i];
      const a = i >= ch ? px[y * stride + i - ch] : 0;
      const b = y ? px[(y - 1) * stride + i] : 0;
      const c = y && i >= ch ? px[(y - 1) * stride + i - ch] : 0;
      let p = 0;
      if (filter === 1) p = a;
      else if (filter === 2) p = b;
      else if (filter === 3) p = (a + b) >> 1;
      else if (filter === 4) {
        const [pa, pb, pc] = [Math.abs(b - c), Math.abs(a - c), Math.abs(a + b - 2 * c)];
        p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      px[y * stride + i] = v + p;
    }
  }
  return { w, h, ch, px };
}

function decodeFfmpeg(file) {
  const probe = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file], { encoding: 'utf8' });
  const [w, h] = probe.stdout.trim().split(',').map(Number);
  const r = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 28 });
  if (!w || !h || r.stdout.length !== w * h * 3) throw new Error(`cannot decode ${file}: ${r.stderr}`);
  return { w, h, ch: 3, px: r.stdout };
}

export function decode(file) {
  const buf = readFileSync(file);
  return (buf.readUInt32BE(0) === 0x89504e47 && decodePng(buf)) || decodeFfmpeg(file);
}

const median = (v) => { const s = [...v].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** Three running box blurs per axis: close to a Gaussian of standard deviation `sigma`. */
function blur(src, w, h, sigma) {
  const r = Math.round(Math.sqrt(4 * sigma * sigma + 1) / 2 - 0.5);
  let a = src;
  for (let pass = 0; pass < 6; pass++) {
    const [n, lines, step, stride] = pass % 2 ? [h, w, w, 1] : [w, h, 1, w];
    const b = new Float32Array(a.length);
    for (let l = 0; l < lines; l++) {
      const at = (i) => a[l * stride + Math.min(n - 1, Math.max(0, i)) * step];
      let sum = 0;
      for (let i = -r; i <= r; i++) sum += at(i);
      for (let i = 0; i < n; i++) { b[l * stride + i * step] = sum / (2 * r + 1); sum += at(i + r + 1) - at(i - r); }
    }
    a = b;
  }
  return a;
}

/** Fine detail: median over 40 px blocks of the high-pass deviation, and the share of flat blocks (< 2). Sizes at 720 lines. */
function detail(luma, w, h) {
  const k = h / 720;
  const soft = blur(luma, w, h, 6 * k);
  const size = Math.max(1, Math.round(40 * k));
  const devs = [];
  for (let y = Math.round(60 * k); y + size <= 480 * k; y += size) {
    for (let x = 0; x + size <= 920 * k; x += size) {
      let sum = 0, sq = 0;
      for (let j = y; j < y + size; j++) for (let i = x; i < x + size; i++) { const d = luma[j * w + i] - soft[j * w + i]; sum += d; sq += d * d; }
      const n = size * size;
      devs.push(Math.sqrt(Math.max(0, sq / n - (sum / n) ** 2)));
    }
  }
  return { detail: median(devs), flat: devs.filter((d) => d < 2).length / devs.length };
}

function hue([r, g, b]) {
  const hi = Math.max(r, g, b), d = hi - Math.min(r, g, b);
  if (!d) return 0;
  return (60 * (hi === r ? (g - b) / d : hi === g ? 2 + (b - r) / d : 4 + (r - g) / d) + 360) % 360;
}

/** Sharpness of the whole picture: mean step of luma from a pixel to its right and lower neighbour. */
function edges(luma, w, h) {
  let sum = 0;
  for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) { const i = y * w + x; sum += Math.hypot(luma[i + 1] - luma[i], luma[i + w] - luma[i]); }
  return sum / ((w - 1) * (h - 1));
}

/** Statistics of one image. `grid` is mean luma in 9 rows x 8 columns, NaN where the HUD covers the cell. */
export function measure({ w, h, ch, px }, mask = 'none') {
  const hist = new Uint32Array(256);
  const satHist = new Uint32Array(101);
  const grid = { sum: new Float64Array(72), n: new Uint32Array(72) };
  const zone = { corner: [0, 0], centre: [0, 0] };
  const rgb = [0, 0, 0];
  const luma = new Float32Array(w * h);
  const byLuma = new Float64Array(256 * 3);
  let n = 0, sum = 0, below16 = 0, below40 = 0, satSum = 0;
  for (let y = 0; y < h; y++) {
    const fy = (y + 0.5) / h;
    for (let x = 0; x < w; x++) {
      const fx = (x + 0.5) / w;
      const i = (y * w + x) * ch;
      const [r, g, b] = [px[i], px[i + 1], px[i + 2]];
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      luma[y * w + x] = l;
      if (mask === 'hud' && HUD.some((r) => fx >= r[0] && fx < r[2] && fy >= r[1] && fy < r[3])) continue;
      const hi = Math.max(r, g, b);
      const s = hi ? (hi - Math.min(r, g, b)) / hi : 0;
      const bin = Math.floor(l);
      hist[bin]++;
      byLuma[bin * 3] += r; byLuma[bin * 3 + 1] += g; byLuma[bin * 3 + 2] += b;
      sum += l;
      satHist[Math.round(s * 100)]++;
      satSum += s;
      n++;
      rgb[0] += r; rgb[1] += g; rgb[2] += b;
      if (l < 16) below16++;
      if (l < 40) below40++;
      const c = Math.floor(fy * 9) * 8 + Math.floor(fx * 8);
      grid.sum[c] += l;
      grid.n[c]++;
      const z = Math.abs(fx - 0.5) > 0.4 && Math.abs(fy - 0.5) > 0.3 ? zone.corner : Math.abs(fx - 0.5) < 0.125 && Math.abs(fy - 0.465) < 0.14 ? zone.centre : null;
      if (z) { z[0] += l; z[1]++; }
    }
  }
  const pick = (table, share) => { let acc = 0; for (let v = 0; v < table.length; v++) { acc += table[v]; if (acc >= share * n) return v; } return table.length - 1; };
  const out = {};
  for (const p of [1, 5, 25, 50, 75, 95, 99]) out[`p${p}`] = pick(hist, p / 100);
  const mean = (z) => z[0] / Math.max(1, z[1]);
  const mid = [0, 0, 0];
  for (let v = out.p25; v <= out.p75; v++) for (let c = 0; c < 3; c++) mid[c] += byLuma[v * 3 + c];
  return {
    ...out, ...detail(luma, w, h), edges: edges(luma, w, h), mean: sum / n, midHue: hue(mid),
    below16: below16 / n, below40: below40 / n,
    satMean: satSum / n, satMedian: pick(satHist, 0.5) / 100,
    corner: mean(zone.corner) / Math.max(1, mean(zone.centre)),
    r: rgb[0] / n, g: rgb[1] / n, b: rgb[2] / n,
    grid: Array.from(grid.sum, (v, i) => (grid.n[i] > (w * h) / 72 / 3 ? v / grid.n[i] : NaN)),
  };
}

export function pool(stats) {
  const out = {};
  for (const k of Object.keys(stats[0])) out[k] = k === 'grid' ? stats[0].grid.map((_, i) => median(stats.map((s) => s.grid[i]))) : median(stats.map((s) => s[k]));
  return out;
}

export function judge(stat, look) {
  return Object.entries(LOOKS[look]).map(([key, [lo, hi]]) => ({ key, value: stat[key], lo, hi, ok: stat[key] >= lo && stat[key] <= hi }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = (k) => { const i = args.indexOf(`--${k}`); return i < 0 ? undefined : args.splice(i, 2)[1]; };
  const flag = (k) => { const i = args.indexOf(`--${k}`); if (i >= 0) args.splice(i, 1); return i >= 0; };
  const [look, mask, grid, json] = [opt('look'), opt('mask') ?? 'none', flag('grid'), flag('json')];
  if (!args.length || (look && !LOOKS[look])) { console.error('usage: node scripts/histogram.mjs <images...> [--look snow|crypt|boss] [--mask hud|none] [--grid] [--json]'); process.exit(64); }
  const s = pool(args.map((f) => measure(decode(f), mask)));
  if (json) console.log(JSON.stringify(s));
  else {
    const n = (v, d = 0) => v.toFixed(d);
    console.log(`luma mean ${n(s.mean)} p1 ${n(s.p1)} p5 ${n(s.p5)} p25 ${n(s.p25)} p50 ${n(s.p50)} p75 ${n(s.p75)} p95 ${n(s.p95)} p99 ${n(s.p99)} | <16 ${n(s.below16, 2)} <40 ${n(s.below40, 2)} | sat mean ${n(s.satMean, 2)} median ${n(s.satMedian, 2)} | corner/centre ${n(s.corner, 2)} | detail ${n(s.detail, 1)} flat ${n(s.flat, 2)} mid hue ${n(s.midHue)} | mean rgb ${n(s.r)} ${n(s.g)} ${n(s.b)}`);
    if (grid) for (let r = 0; r < 9; r++) console.log('  ' + s.grid.slice(r * 8, r * 8 + 8).map((v) => (Number.isNaN(v) ? ' --' : n(v).padStart(3))).join(' '));
  }
  if (look) {
    const rows = judge(s, look);
    if (!json) console.log(rows.map((r) => `${r.ok ? 'ok ' : 'OFF'} ${r.key} ${r.value.toFixed(r.hi <= 1 ? 2 : 0)} [${r.lo}..${r.hi === Infinity ? '' : r.hi}]`).join(' | '));
    // Not process.exit(): it can deadlock with V8's compiler threads right after this much allocation.
    process.exitCode = rows.every((r) => r.ok) ? 0 : 1;
  }
}
