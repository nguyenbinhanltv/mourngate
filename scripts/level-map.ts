// Renders a LevelDef for review: a top-down map, or a grey-box frame through the game camera.
// pnpm exec tsx scripts/level-map.ts <mourngate | arena:MOOD | dungeon:SEED:TIER> <out.svg|out.png>
//   [--view x,z]           grey-box frame with the hero at x, z instead of the map   [--framing 1.5] camera distance factor
//   [--crop x0,z0,x1,z1]   part of the map   [--px 12] pixels per metre
//   [--stats]              prints counts and dressing density per 18 x 15 m screen
//   [--review]             prints what the tests measure: mistakes, light rhythm, what stands before the camera
// PNG output goes through headless Chromium in the shared "chromium" queue.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { KIT, type KitPiece } from '@/contracts/kit';
import { CellType, type LevelDef, type PropPlacement, type ZoneMood } from '@/contracts/level';
import { CELL } from '@/game/core/constants';
import { CAMERA } from '@/game/render/camera';
import { generateDungeon } from '@/game/systems/dungeon-gen';
import { buildArena } from '@/game/systems/levels/arena';
import { BREAKABLE_PIECE, STATION_PIECE } from '@/game/systems/levels/builder';
import { buildMourngate } from '@/game/systems/levels/mourngate';
import { audit } from '../tests/level-audit';
import { emptyFloor, findConflicts, fixtureSpacing, looksAlong, wallAlignment } from '../tests/level-review';

const PIECES: Readonly<Record<string, KitPiece>> = KIT;
const ENEMY = ['husk', 'votary', 'hauler', 'oathbound', 'boss'];
const TIERS = ['', 'champion ', 'ELITE ', 'BOSS '];
const FLOOR_COLOR: Record<ZoneMood, string> = { snow: '#7d8683', crypt: '#4d4a38', boss: '#2c4542' };

function load(name: string): LevelDef {
  const [kind, a, b] = name.split(':');
  if (kind === 'mourngate') return buildMourngate();
  if (kind === 'arena') return buildArena((a ?? 'boss') as ZoneMood);
  if (kind === 'dungeon') return generateDungeon(Number(a ?? 1), Number(b ?? 0));
  throw new Error(`unknown level "${name}"`);
}

type Family = 'under' | 'floor' | 'wall' | 'big' | 'small' | 'light';
const LIGHT_PIECES = /^(brazier|torch_wall|candelabra|candles_|lantern)/;
function family(id: string): Family {
  if (id.startsWith('cliff_')) return 'under';
  if (/^(floor_|arena_[wc]|rug_)/.test(id)) return 'floor';
  if (/^(wall_|arch_|gate_|arena_rim|facade|buttress|railing|corn)/.test(id)) return 'wall';
  if (LIGHT_PIECES.test(id)) return 'light';
  const [w, d, h] = PIECES[id]!.size;
  return h >= 0.7 && Math.max(w, d) >= 0.6 ? 'big' : 'small';
}
const FILL: Record<Family, string> = { under: '#1c2126', floor: '#8a6b3a55', wall: '#11141a', big: '#a3472e', small: '#d9cba6', light: '#ff9a45' };

const f1 = (v: number): string => v.toFixed(2);

function mapSvg(level: LevelDef, px: number, crop: readonly number[] | null): { svg: string; width: number; height: number } {
  const [x0, z0, x1, z1] = crop ?? [level.originX, level.originZ, level.originX + level.w * CELL, level.originZ + level.h * CELL];
  const width = Math.round((x1! - x0!) * px);
  const height = Math.round((z1! - z0!) * px);
  const out: string[] = [];
  const X = (x: number): string => f1((x - x0!) * px);
  const Z = (z: number): string => f1((z - z0!) * px);
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="Helvetica" font-size="${px}">`);
  out.push('<defs><radialGradient id="warm"><stop offset="0" stop-color="#ffb060" stop-opacity=".75"/><stop offset="1" stop-color="#ff8a30" stop-opacity="0"/></radialGradient>');
  out.push('<radialGradient id="cold"><stop offset="0" stop-color="#b8f0ff" stop-opacity=".7"/><stop offset="1" stop-color="#6fb0d0" stop-opacity="0"/></radialGradient></defs>');
  out.push(`<rect width="${width}" height="${height}" fill="#050608"/>`);
  const drawPiece = (id: string, x: number, z: number, rotY: number, scale: number, fill: string): void => {
    const piece = PIECES[id];
    if (!piece) return;
    const [w, d] = [piece.size[0] * scale * px, piece.size[1] * scale * px];
    out.push(`<g transform="translate(${X(x)} ${Z(z)}) rotate(${f1((-rotY * 180) / Math.PI)})" fill="${fill}" stroke="#000" stroke-width=".5">`);
    if (id.startsWith('arena_wedge')) out.push(`<path d="M0 0L${f1(-w / 2)} ${f1(d)}H${f1(w / 2)}Z"/>`);
    else if (piece.solid !== 0 && 'r' in piece.solid) out.push(`<circle r="${f1(piece.solid.r * scale * px)}"/>`);
    else out.push(`<rect x="${f1(-w / 2)}" y="${f1(-d / 2)}" width="${f1(w)}" height="${f1(d)}"/>`);
    out.push('</g>');
  };
  const drawFamily = (kind: Family): void => {
    for (const p of level.props) if (family(p.piece) === kind) drawPiece(p.piece, p.x, p.z, p.rotY ?? 0, p.scale ?? 1, FILL[kind]);
  };
  drawFamily('under');
  for (let cz = 0; cz < level.h; cz++) {
    let from = 0;
    for (let cx = 1; cx <= level.w; cx++) {
      const a = cz * level.w + from;
      const b = cz * level.w + cx;
      if (cx < level.w && level.cells[a] === level.cells[b] && level.zone[a] === level.zone[b]) continue;
      const cell = level.cells[a]!;
      const mood = level.zones[level.zone[a]!]?.mood ?? 'crypt';
      const fill = cell === CellType.Floor ? FLOOR_COLOR[mood] : cell === CellType.Wall ? '#20242b' : cell === CellType.Low ? '#6b2f55' : cell === CellType.Pit ? '#0a1a22' : '';
      if (fill) out.push(`<rect x="${X(level.originX + from * CELL)}" y="${Z(level.originZ + cz * CELL)}" width="${f1((cx - from) * CELL * px + 0.3)}" height="${f1(CELL * px + 0.3)}" fill="${fill}"/>`);
      from = cx;
    }
  }
  for (const kind of ['floor', 'small', 'big', 'wall', 'light'] as const) drawFamily(kind);
  for (const b of level.breakables) drawPiece(BREAKABLE_PIECE[b.kind]!, b.x, b.z, b.rotY, 1, '#e8c04a');
  for (const l of level.lights) {
    const cold = l.kind === 'moonshaft' || l.kind === 'crystal';
    const r = (l.radius ?? { brazier: 9, torch: 7, candles: 4, fire: 8, moonshaft: 9, crystal: 7 }[l.kind]) * 0.6;
    out.push(`<circle cx="${X(l.x)}" cy="${Z(l.z)}" r="${f1(r * px)}" fill="url(#${cold ? 'cold' : 'warm'})"/>`);
  }
  for (const s of level.stations) {
    drawPiece(STATION_PIECE[s.kind], s.x, s.z, s.rotY ?? 0, 1, '#4ad0ff');
    out.push(`<text x="${X(s.x)}" y="${Z(s.z)}" fill="#bff0ff" text-anchor="middle">${s.kind}</text>`);
  }
  for (const g of level.gates) {
    out.push(`<g transform="translate(${X(g.x)} ${Z(g.z)}) rotate(${f1((-g.rotY * 180) / Math.PI)})"><rect x="${f1((-g.width / 2) * px)}" y="${f1(-0.25 * px)}" width="${f1(g.width * px)}" height="${f1(0.5 * px)}" fill="#ff3df0"/></g>`);
    out.push(`<text x="${X(g.x)}" y="${Z(g.z + 1.6)}" fill="#ff9df8" text-anchor="middle">${g.id} [${g.needs.join(' ')}]</text>`);
  }
  for (const s of level.spawns) {
    const elite = s.members.some((m) => (m.tier ?? 0) >= 2);
    out.push(`<circle cx="${X(s.x)}" cy="${Z(s.z)}" r="${f1(s.spread * px)}" fill="none" stroke="${elite ? '#ff2a2a' : '#ff8080'}" stroke-width="${elite ? 3 : 1.4}" ${s.mode === 'ambush' ? 'stroke-dasharray="6 5"' : ''}/>`);
    out.push(`<circle cx="${X(s.x)}" cy="${Z(s.z)}" r="${f1(4.5 * px)}" fill="none" stroke="#ffffff30"/>`);
    out.push(`<text x="${X(s.x)}" y="${Z(s.z)}" fill="#fff" text-anchor="middle">${s.id}</text>`);
    out.push(`<text x="${X(s.x)}" y="${Z(s.z + 1.1)}" fill="#ffc0c0" font-size="${px * 0.8}" text-anchor="middle">${s.members.map((m) => `${m.count} ${TIERS[m.tier ?? 0]}${ENEMY[m.type]}`).join(', ')}</text>`);
  }
  out.push(`<circle cx="${X(level.heroSpawn.x)}" cy="${Z(level.heroSpawn.z)}" r="${f1(0.6 * px)}" fill="#fff"/><text x="${X(level.heroSpawn.x)}" y="${Z(level.heroSpawn.z + 1.8)}" fill="#fff" text-anchor="middle">HERO</text>`);
  if (level.boss) out.push(`<circle cx="${X(level.boss.x)}" cy="${Z(level.boss.z)}" r="${f1(level.boss.arenaRadius * px)}" fill="none" stroke="#ff2a2a" stroke-dasharray="3 6"/>`);
  out.push('</svg>');
  return { svg: out.join('\n'), width, height };
}

// ---- grey-box view --------------------------------------------------------------------------------------------------

function viewSvg(level: LevelDef, hx: number, hz: number, framing: number): { svg: string; width: number; height: number } {
  const [width, height] = [1280, 720];
  const pitch = (CAMERA.pitchDeg * Math.PI) / 180;
  const distance = CAMERA.distance * framing;
  const focal = height / 2 / Math.tan((CAMERA.fovDeg * Math.PI) / 360);
  const cy = Math.sin(pitch) * distance;
  const cz = hz + CAMERA.lookBack + Math.cos(pitch) * distance;
  const project = (x: number, y: number, z: number): [number, number, number] => {
    const dx = x - hx, dy = y - cy, dz = z - cz;
    const depth = -dy * Math.sin(pitch) - dz * Math.cos(pitch);
    const up = dy * Math.cos(pitch) - dz * Math.sin(pitch);
    return [width / 2 + (dx / depth) * focal, height / 2 - (up / depth) * focal, depth];
  };
  const out: string[] = [`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="${width}" height="${height}" fill="#030405"/>`];

  // Floor in 1 m tiles, lit by the level lights with the falloff measured in the reference (10 % at 2.5 m).
  const lit = (x: number, z: number): [number, number, number] => {
    let warm = 0, cold = 0;
    for (const l of level.lights) {
      const d2 = (l.x - x) ** 2 + (l.z - z) ** 2;
      if (d2 > 144) continue;
      if (l.kind === 'moonshaft' || l.kind === 'crystal') cold += 0.9 / (1 + d2 / 8);
      else warm += (l.kind === 'candles' ? 0.5 : l.kind === 'torch' ? 0.8 : 1.1) / (1 + d2 / (l.kind === 'candles' ? 1.5 : 4));
    }
    const hero = 0.35 / (1 + ((x - hx) ** 2 + (z - hz) ** 2) / 12);
    return [0.1 + warm + cold * 0.7 + hero, 0.12 + warm * 0.6 + cold * 0.95 + hero, 0.14 + warm * 0.3 + cold + hero];
  };
  const shade = (rgb: readonly number[], k: readonly [number, number, number], m: number): string =>
    `rgb(${rgb.map((v, i) => Math.min(255, Math.round(v * Math.min(1.6, k[i]!) * m))).join(',')})`;
  const base: Record<ZoneMood, number[]> = { snow: [205, 212, 214], crypt: [150, 142, 118], boss: [104, 128, 124] };
  const quads: { depth: number; svg: string }[] = [];
  const floor: string[] = [];
  const face = (pts: readonly [number, number, number][], fill: string, stroke = '#00000055'): string =>
    `<polygon points="${pts.map((p) => `${f1(p[0])},${f1(p[1])}`).join(' ')}" fill="${fill}" stroke="${stroke}" stroke-width=".6"/>`;
  for (let z = Math.floor(hz - 26); z < hz + 12; z++) {
    for (let x = Math.floor(hx - 24); x < hx + 24; x++) {
      const cx = Math.floor((x + 0.25 - level.originX) / CELL), row = Math.floor((z + 0.25 - level.originZ) / CELL);
      if (cx < 0 || row < 0 || cx >= level.w || row >= level.h) continue;
      const c = row * level.w + cx;
      const cell = level.cells[c]!;
      if (cell === CellType.Void || cell === CellType.Pit) continue;
      const mood = level.zones[level.zone[c]!]!.mood;
      const tone = 0.42 + (((x * 7 + z * 13) % 5) + 5) % 5 * 0.025;
      floor.push(face([project(x, 0, z), project(x + 1, 0, z), project(x + 1, 0, z + 1), project(x, 0, z + 1)], shade(base[mood], lit(x + 0.5, z + 0.5), tone)));
    }
  }
  const boxes: { p: PropPlacement; tint: number[] }[] = level.props.map((p) => ({ p, tint: { under: [60, 66, 72], floor: [150, 120, 70], wall: [120, 122, 126], big: [128, 112, 100], small: [170, 158, 130], light: [255, 180, 90] }[family(p.piece)] }));
  for (const b of level.breakables) boxes.push({ p: { piece: BREAKABLE_PIECE[b.kind]!, x: b.x, z: b.z, rotY: b.rotY }, tint: [210, 170, 60] });
  for (const s of level.stations) boxes.push({ p: { piece: STATION_PIECE[s.kind], x: s.x, z: s.z, rotY: s.rotY ?? 0 }, tint: [90, 190, 230] });
  for (const g of level.gates) boxes.push({ p: { piece: 'gate_grille', x: g.x, z: g.z, rotY: g.rotY }, tint: [200, 60, 190] });
  boxes.push({ p: { piece: 'statue_headless', x: hx, z: hz, scale: 0.36 }, tint: [255, 255, 255] });
  for (const { p, tint } of boxes) {
    if (Math.abs(p.x - hx) > 30 || p.z - hz > 14 || hz - p.z > 34) continue;
    const kit = PIECES[p.piece]!;
    const s = p.scale ?? 1;
    const y = p.y ?? 0;
    const [w, d, h] = [kit.size[0] * s, kit.size[1] * s, kit.size[2] * s];
    const cos = Math.cos(p.rotY ?? 0), sin = Math.sin(p.rotY ?? 0);
    const flat = family(p.piece) === 'floor';
    const wedge = p.piece.startsWith('arena_wedge');
    const corner = (lx: number, ly: number, lz: number): [number, number, number] => project(p.x + lx * cos + lz * sin, y + ly, p.z - lx * sin + lz * cos);
    const [zMin, zMax] = wedge ? [0, d] : [-d / 2, d / 2];
    const top = flat ? 0 : h;
    // Beside or behind the camera.
    if (!flat && project(p.x, y + h, p.z + Math.hypot(w, d) / 2)[2] < 1) continue;
    const light = lit(p.x, p.z);
    const svg: string[] = [];
    if (!flat) {
      const sides: [number, number, number, number, number, number][] = [
        [-w / 2, zMax, w / 2, zMax, sin, cos], [w / 2, zMin, -w / 2, zMin, -sin, -cos], [w / 2, zMax, w / 2, zMin, cos, -sin], [-w / 2, zMin, -w / 2, zMax, -cos, sin],
      ];
      for (const [ax, az, bx, bz, nx, nz] of sides) {
        if (nx * (hx - p.x) * 0.4 + nz * (cz - p.z) <= 0) continue;
        svg.push(face([corner(ax, 0, az), corner(bx, 0, bz), corner(bx, h, bz), corner(ax, h, az)], shade(tint, light, 0.3 + 0.16 * Math.max(0, nz))));
      }
    }
    svg.push(face([corner(wedge ? 0 : -w / 2, top, zMin), corner(wedge ? 0 : w / 2, top, zMin), corner(w / 2, top, zMax), corner(-w / 2, top, zMax)], shade(tint, light, flat ? 0.4 : 0.55)));
    // Pieces between camera and hero fade in the game: draw them as ghosts.
    const [sx, sy] = project(p.x, y + h / 2, p.z);
    const hides = kit.occluder && p.occluder !== false && p.z > hz + 0.3 && h > 1.2 && Math.abs(sx - width / 2) < 230 && Math.abs(sy - height / 2) < 260;
    quads.push({ depth: family(p.piece) === 'under' ? 1e7 : flat ? 1e6 : project(p.x, 0, p.z + Math.min(d, w) / 2)[2], svg: `<g opacity="${hides ? 0.18 : 1}">${svg.join('')}</g>` });
  }
  quads.sort((a, b) => b.depth - a.depth);
  for (const q of quads) if (q.depth === 1e7) out.push(q.svg);
  out.push(...floor);
  for (const q of quads) if (q.depth < 1e7) out.push(q.svg);
  for (const l of level.lights) {
    if (l.kind === 'moonshaft') continue;
    const [sx, sy, depth] = project(l.x, l.y, l.z);
    if (depth > 1) out.push(`<circle cx="${f1(sx)}" cy="${f1(sy)}" r="${l.kind === 'candles' ? 4 : 8}" fill="${l.kind === 'crystal' ? '#9ff' : '#ffd27a'}"/>`);
  }
  out.push('</svg>');
  return { svg: out.join('\n'), width, height };
}

// ---- numbers --------------------------------------------------------------------------------------------------------

function printStats(level: LevelDef): void {
  const floor = level.cells.reduce((n, c) => n + (c === CellType.Floor ? 1 : 0), 0) * CELL * CELL;
  const closed = level.cells.reduce((n, c) => n + (c === CellType.Low ? 1 : 0), 0) * CELL * CELL;
  const enemies = level.spawns.reduce((n, s) => n + s.members.reduce((m, e) => m + e.count, 0), 0);
  console.log(`${level.name}: grid ${level.w * CELL} x ${level.h * CELL} m, floor ${floor.toFixed(0)} m2, low ${closed.toFixed(0)} m2`);
  console.log(`props ${level.props.length}, lights ${level.lights.length}, breakables ${level.breakables.length}, groups ${level.spawns.length} (${enemies} enemies), gates ${level.gates.length}, stations ${level.stations.length}`);
  console.log('per 18 x 15 m screen (art bible: 12-18 big, 25-40 small, 3-6 warm lights, 1 cold):');
  const spots: [string, number, number][] = [['hero', level.heroSpawn.x, level.heroSpawn.z], ...level.spawns.map((s): [string, number, number] => [s.id, s.x, s.z])];
  for (const [id, x, z] of spots) {
    const near = (p: { x: number; z: number }): boolean => Math.abs(p.x - x) <= 9 && Math.abs(p.z - z) <= 7.5;
    const count = (kind: Family): number => level.props.filter((p) => near(p) && family(p.piece) === kind).length;
    const flames = count('light');
    const warm = level.lights.filter((l) => near(l) && l.kind !== 'moonshaft' && l.kind !== 'crystal').length;
    const cold = level.lights.filter((l) => near(l)).length - warm;
    const pots = level.breakables.filter(near).length;
    console.log(`  ${id.padEnd(16)} big ${String(count('big')).padStart(3)}  small ${String(count('small') + flames + pots).padStart(3)}  walls ${String(count('wall')).padStart(3)}  warm ${warm}  cold ${cold}`);
  }
}

function printReview(level: LevelDef): void {
  const percent = (v: number): string => `${(v * 100).toFixed(1)} %`;
  const looks = looksAlong(level);
  const share = looks.map((l) => l.foreground).sort((a, b) => a - b);
  console.log(`warm fixtures apart: ${level.zones.map((z) => `${z.mood} ${fixtureSpacing(level, z.mood).toFixed(1)} m`).join(', ')}; walls in one direction ${percent(wallAlignment(level))}; bare floor ${emptyFloor(level, 3).length} m2`);
  console.log(`foreground on the way: mean ${percent(share.reduce((a, b) => a + b, 0) / share.length)}, 9 of 10 below ${percent(share[Math.floor(share.length * 0.9)]!)}`);
  for (const problem of [...audit(level), ...findConflicts(level)]) console.log(`  ! ${problem}`);
}

// ---- main -----------------------------------------------------------------------------------------------------------

const [name = 'mourngate', out = 'artifacts/level.svg', ...rest] = process.argv.slice(2);
const opt = (key: string): string | undefined => (rest.includes(`--${key}`) ? rest[rest.indexOf(`--${key}`) + 1] : undefined);
const toPng = out.endsWith('.png');
if (toPng && !process.env.IN_SLOT) {
  const self = fileURLToPath(import.meta.url);
  const r = spawnSync(process.execPath, [resolve(dirname(self), 'slot.mjs'), 'chromium', '2', '--max', '60', '--', process.execPath, ...process.execArgv, self, ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, IN_SLOT: '1' } });
  process.exit(r.status ?? 1);
}
const level = load(name);
if (rest.includes('--stats')) printStats(level);
const at = opt('view')?.split(',').map(Number);
if (rest.includes('--review')) printReview(level);
const image = at ? viewSvg(level, at[0]!, at[1]!, Number(opt('framing') ?? 1)) : mapSvg(level, Number(opt('px') ?? 12), opt('crop')?.split(',').map(Number) ?? null);
mkdirSync(dirname(resolve(out)), { recursive: true });
if (toPng) {
  interface Page { setContent(html: string): Promise<void>; screenshot(o: { path: string }): Promise<unknown> }
  interface Browser { newPage(o: { viewport: { width: number; height: number } }): Promise<Page>; close(): Promise<void> }
  const { launch } = (await import(new URL('./browser.mjs', import.meta.url).href)) as { launch(): Promise<Browser> };
  const browser = await launch();
  const page = await browser.newPage({ viewport: { width: image.width, height: image.height } });
  await page.setContent(`<body style="margin:0;background:#050608">${image.svg}</body>`);
  await page.screenshot({ path: out });
  await browser.close();
} else writeFileSync(out, image.svg);
console.log(`${out} (${image.width} x ${image.height})`);
