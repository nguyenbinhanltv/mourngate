import { KIT, type KitPiece } from '@/contracts/kit';
import { CellType, type LevelDef, type ZoneMood } from '@/contracts/level';
import { CELL } from '@/game/core/constants';
import { ContractKind } from '@/game/core/ids';
import { CAMERA, IsoCamera } from '@/game/render/camera';
import { findPath } from '@/game/sim/nav';
import { BREAKABLE_PIECE, STATION_PIECE } from '@/game/systems/levels/builder';
import { openNav } from './level-audit';

/**
 * What a level looks like, in numbers: pieces that run into each other, rhythm of the lights, share of the picture that
 * the foreground covers. Shared by the level tests and scripts/level-map.ts --review.
 */
const PIECES: Readonly<Record<string, KitPiece>> = KIT;

type Role = 'wall' | 'solid' | 'loose' | 'inlay' | 'hung';
interface Body {
  id: string;
  role: Role;
  x: number;
  z: number;
  yaw: number;
  /** Half extents; for a round body both are 0 and r is set. */
  hx: number;
  hz: number;
  r: number;
  y0: number;
  y1: number;
}

const WALL = /^(wall_|facade|buttress)/;
const LEGS = /^(arch_|gate_frame)/;
/** Wax that ran out lies as flat as a slab, and things stand in it. */
const INLAY = /^(floor_|rug_|arena_wedge|arena_center|wax_spill)/;
const HUNG = /^(torch_wall|banner_wall)/;
/** Pillars may grow out of the wall behind them, but their axis stays in front of it. */
const ENGAGED = /^pillar/;
/** Below or beyond the floor: rock faces and the rim of the arena. */
const BACKDROP = /^(cliff_|arena_rim)/;
/** Snow piles up against masonry and roots break through it. */
const LEANS = /^(snow_drift|roots)/;
/** Half width of the hole in a window or niche wall, metres. */
const HOLE = 0.75;
/** Loose things overlap at their ragged ends; only this share of the box counts. */
const CORE = 0.4;

const cellAt = (l: LevelDef, x: number, z: number): number => {
  const cx = Math.floor((x - l.originX) / CELL);
  const cz = Math.floor((z - l.originZ) / CELL);
  return cx < 0 || cz < 0 || cx >= l.w || cz >= l.h ? CellType.Void : l.cells[cz * l.w + cx]!;
};
const moodAt = (l: LevelDef, x: number, z: number): ZoneMood | undefined => {
  const cx = Math.floor((x - l.originX) / CELL);
  const cz = Math.floor((z - l.originZ) / CELL);
  return cx < 0 || cz < 0 || cx >= l.w || cz >= l.h ? undefined : l.zones[l.zone[cz * l.w + cx]!]?.mood;
};

function bodiesOf(level: LevelDef): Body[] {
  const out: Body[] = [];
  const add = (id: string, x: number, z: number, yaw: number, scale: number, y: number): void => {
    const kit = PIECES[id]!;
    const [w, d, h] = kit.size;
    const cell = cellAt(level, x, z);
    // Dark shapes in the drop overlap on purpose.
    if (BACKDROP.test(id) || (!WALL.test(id) && !LEGS.test(id) && (cell === CellType.Pit || cell === CellType.Void))) return;
    if (LEGS.test(id)) {
      for (const side of [-1.7, 1.7]) out.push({ id, role: 'wall', x: x + Math.cos(yaw) * side, z: z - Math.sin(yaw) * side, yaw, hx: 0.3, hz: 0.4, r: 0, y0: y, y1: y + h });
      return;
    }
    const role: Role = WALL.test(id) ? 'wall' : INLAY.test(id) ? 'inlay' : HUNG.test(id) ? 'hung' : kit.solid === 0 ? 'loose' : 'solid';
    const k = role === 'loose' ? CORE : 0.5;
    const body: Body = { id, role, x, z, yaw, hx: w * k * scale, hz: d * k * scale, r: 0, y0: y, y1: y + h * scale };
    if (kit.solid !== 0 && 'r' in kit.solid) Object.assign(body, { hx: 0, hz: 0, r: kit.solid.r * scale });
    else if (kit.solid !== 0) Object.assign(body, { hx: kit.solid.hx * scale, hz: kit.solid.hz * scale });
    out.push(body);
  };
  for (const p of level.props) add(p.piece, p.x, p.z, p.rotY ?? 0, p.scale ?? 1, p.y ?? 0);
  for (const b of level.breakables) add(BREAKABLE_PIECE[b.kind]!, b.x, b.z, b.rotY, 1, 0);
  for (const s of level.stations) add(STATION_PIECE[s.kind], s.x, s.z, s.rotY ?? 0, 1, 0);
  for (const b of level.bells ?? []) add('bell_standing', b.x, b.z, b.rotY, 1, 0);
  const { contract } = level;
  if (contract?.kind === ContractKind.Lid || contract?.kind === ContractKind.Grave) add(contract.kind === ContractKind.Lid ? 'sarcophagus' : 'sarcophagus_open', contract.x, contract.z, contract.rotY, 1, 0);
  return out;
}

/** How deep two footprints overlap, metres; negative when they are apart. */
function depth(a: Body, b: Body): number {
  if (a.hx === 0 && b.hx === 0) return a.r + b.r - Math.hypot(a.x - b.x, a.z - b.z);
  if (a.hx === 0) return depth(b, a);
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const [ca, sa] = [Math.cos(a.yaw), Math.sin(a.yaw)];
  if (b.hx === 0) {
    const ox = Math.abs(dx * ca - dz * sa) - a.hx;
    const oz = Math.abs(dx * sa + dz * ca) - a.hz;
    return b.r - (ox > 0 || oz > 0 ? Math.hypot(Math.max(0, ox), Math.max(0, oz)) : Math.max(ox, oz));
  }
  let least = Infinity;
  for (const [yaw, self, other] of [[a.yaw, a, b], [b.yaw, b, a]] as const) {
    const turn = other.yaw - yaw;
    const [c, s] = [Math.abs(Math.cos(turn)), Math.abs(Math.sin(turn))];
    const [cy, sy] = [Math.cos(yaw), Math.sin(yaw)];
    least = Math.min(least, self.hx + other.hx * c + other.hz * s - Math.abs(dx * cy - dz * sy), self.hz + other.hx * s + other.hz * c - Math.abs(dx * sy + dz * cy));
  }
  return least;
}

const name = (b: Body): string => `${b.id} (${b.x.toFixed(1)}, ${b.z.toFixed(1)})`;

/** Pieces that stand in walls or in each other, ornaments that flicker on top of each other, lamps on holes. */
export function findConflicts(level: LevelDef): string[] {
  const out: string[] = [];
  const bodies = bodiesOf(level);
  // Pairs are looked up through a coarse grid: a dungeon has over a thousand pieces.
  const SIZE = 7;
  const grid = new Map<number, Body[]>();
  const key = (cx: number, cz: number): number => cz * 4096 + cx;
  const near = (b: Body): Body[] => {
    const [cx, cz] = [Math.floor(b.x / SIZE) + 512, Math.floor(b.z / SIZE) + 512];
    const found: Body[] = [];
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) found.push(...(grid.get(key(cx + i, cz + j)) ?? []));
    return found;
  };
  for (const b of bodies) {
    for (const o of near(b)) check(b, o, out);
    const k = key(Math.floor(b.x / SIZE) + 512, Math.floor(b.z / SIZE) + 512);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k)!.push(b);
  }
  for (const b of bodies) {
    if (b.role === 'hung') hangs(b, near(b), out);
    if (b.role === 'inlay' && !b.id.startsWith('arena')) {
      for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
        const [lx, lz] = [sx * (b.hx - 0.3), sz * Math.max(0, b.hz - 0.3)];
        const cell = cellAt(level, b.x + lx * Math.cos(b.yaw) + lz * Math.sin(b.yaw), b.z - lx * Math.sin(b.yaw) + lz * Math.cos(b.yaw));
        if (cell === CellType.Void || cell === CellType.Pit || cell === CellType.Wall) { out.push(`${name(b)} leaves the floor`); break; }
      }
    }
  }
  for (const l of level.lights) {
    if (l.kind === 'moonshaft' || l.kind === 'crystal') continue;
    if (!level.props.some((p) => /^(brazier|torch_wall|cand|lantern|chandelier|bell|bier|wax_vat|mould)/.test(p.piece) && (p.x - l.x) ** 2 + (p.z - l.z) ** 2 < 2.6)) out.push(`${l.kind} light (${l.x.toFixed(1)}, ${l.z.toFixed(1)}) without a flame`);
  }
  return out;
}

function check(a: Body, b: Body, out: string[]): void {
  if (a.y0 >= b.y1 - 0.02 || b.y0 >= a.y1 - 0.02) return;
  const roles = [a.role, b.role];
  if (roles.includes('hung')) return;
  if (a.role === 'inlay' && b.role === 'inlay') {
    if (Math.abs(a.y0 - b.y0) < 0.008 && !(a.id.startsWith('arena') && b.id.startsWith('arena')) && depth(a, b) > 0.03) out.push(`${name(a)} and ${name(b)} lie in one plane`);
    return;
  }
  if (roles.includes('inlay') || (a.role === 'wall' && b.role === 'wall')) return;
  const d = depth(a, b);
  if (roles.includes('wall')) {
    const thing = a.role === 'wall' ? b : a;
    // The builder sets a finial as a post where two low walls meet.
    if (LEANS.test(thing.id) || (thing.id === 'finial' && thing.y0 === 0)) return;
    const limit = ENGAGED.test(thing.id) ? thing.r + 0.05 : thing.role === 'loose' ? 0.3 : 0.12;
    if (d > limit) out.push(`${name(thing)} stands ${d.toFixed(2)} m in ${name(a.role === 'wall' ? a : b)}`);
  } else if (a.role === 'solid' && b.role === 'solid') {
    if (d > 0.1) out.push(`${name(a)} stands ${d.toFixed(2)} m in ${name(b)}`);
  } else if (roles.includes('solid')) {
    const [loose, solid] = a.role === 'loose' ? [a, b] : [b, a];
    if (depth({ ...loose, hx: 0, hz: 0, r: 0.02 }, solid) > 0.08) out.push(`${name(loose)} is hidden in ${name(solid)}`);
  }
}

/** Torches and banners need masonry behind them, not the hole of a window. */
function hangs(b: Body, around: readonly Body[], out: string[]): void {
  let held = false;
  for (const w of around) {
    if (w === b) continue;
    const dx = b.x - w.x;
    const dz = b.z - w.z;
    const lx = dx * Math.cos(w.yaw) - dz * Math.sin(w.yaw);
    const lz = dx * Math.sin(w.yaw) + dz * Math.cos(w.yaw);
    if (w.role === 'hung') {
      if (Math.hypot(dx, dz) < b.hx + w.hx) out.push(`${name(b)} hangs over ${name(w)}`);
      continue;
    }
    if (w.role === 'solid' && w.y1 > b.y0 && depth(b, w) > 0.05) out.push(`${name(b)} hangs in ${name(w)}`);
    if (w.role !== 'wall' || w.y1 < b.y0 + 0.6 || Math.abs(lx) > w.hx + 0.02 || Math.abs(lz) > w.hz + 0.45) continue;
    held = true;
    if (/^wall_(window|niche)/.test(w.id) && Math.abs(lx) < HOLE + b.hx) out.push(`${name(b)} hangs in the hole of ${name(w)}`);
  }
  if (!held) out.push(`${name(b)} hangs on nothing`);
}

// ---- lights ---------------------------------------------------------------------------------------------------------

const isWarm = (kind: string): boolean => kind !== 'moonshaft' && kind !== 'crystal';

/** Median distance from a warm fixture to its nearest neighbour in the same room, in the zones of one mood. */
export function fixtureSpacing(level: LevelDef, mood: ZoneMood): number {
  const warm = level.lights.filter((l) => isWarm(l.kind) && moodAt(level, l.x, l.z) === mood);
  const gaps: number[] = [];
  for (const a of warm) {
    let best = Infinity;
    for (const b of warm) {
      const d = Math.hypot(a.x - b.x, a.z - b.z);
      if (a === b || d >= best || walled(level, a.x, a.z, b.x, b.z)) continue;
      best = d;
    }
    if (best < Infinity) gaps.push(best);
  }
  gaps.sort((p, q) => p - q);
  return gaps[gaps.length >> 1] ?? 0;
}

function walled(level: LevelDef, ax: number, az: number, bx: number, bz: number): boolean {
  const steps = Math.ceil(Math.hypot(bx - ax, bz - az) / (CELL / 2));
  for (let i = 1; i < steps; i++) if (cellAt(level, ax + ((bx - ax) * i) / steps, az + ((bz - az) * i) / steps) === CellType.Wall) return true;
  return false;
}

/** Largest share of the long walls (4 m pieces) whose direction falls into one 10 degree range. */
export function wallAlignment(level: LevelDef): number {
  const angles = level.props.filter((p) => /^wall_.*4$/.test(p.piece)).map((p) => ((((p.rotY ?? 0) * 180) / Math.PI) % 180 + 180) % 180);
  let best = 0;
  for (const from of angles) best = Math.max(best, angles.filter((a) => (a - from + 180) % 180 <= 10).length);
  return angles.length === 0 ? 0 : best / angles.length;
}

// ---- picture --------------------------------------------------------------------------------------------------------

const PICTURE = { width: 1280, height: 720, cols: 96, rows: 54 };
/** Nearer to the camera than this many metres south of the hero, a standing piece is foreground. */
const FRONT = 2;
/** Lower pieces are part of the ground, not silhouettes. */
const STANDS = 0.8;
/** What stays of a piece that fades because it hides the hero: OCCLUDER_KEEP in render/materials-env.ts. */
const KEEP = 1.2;
/** Share of their box that bare branches and thin things really cover. */
const solidity = (id: string): number => (id.startsWith('tree_') || id.startsWith('fence_') ? 0.2 : id.startsWith('banner_field') || id.startsWith('railing') ? 0.4 : 0.85);

export interface Picture {
  /** Share of the whole picture covered by things that stand between the hero and the camera, 0..1. Walls do not count. */
  foreground: number;
  /** The same inside the middle 40 % x 40 %, where the fight is, walls included. */
  centre: number;
  /** Share covered by walls on the camera side of the hero, sides of a corridor included. */
  walls: number;
  warm: number;
  cold: number;
}

const cam = new IsoCamera();
cam.setSize(PICTURE.width, PICTURE.height);
const PITCH = (CAMERA.pitchDeg * Math.PI) / 180;
const at = { x: 0, y: 0, visible: false };

/** What the game camera sees with the hero at hx, hz. `framing` as in CAMERA.framing. */
export function lookFrom(level: LevelDef, hx: number, hz: number, framing = 1): Picture {
  cam.setFraming(framing);
  cam.snap(hx, hz);
  const { cols, rows, width, height } = PICTURE;
  const cover = new Float32Array(cols * rows);
  const masonry = new Float32Array(cols * rows);
  const eye = cam.camera.position;
  for (const p of level.props) {
    const kit = PIECES[p.piece]!;
    if (Math.abs(p.x - hx) > 22 || p.z < hz + FRONT - 1 || p.z > hz + 18 || INLAY.test(p.piece) || HUNG.test(p.piece) || p.piece.startsWith('cliff')) continue;
    const scale = p.scale ?? 1;
    const y0 = p.y ?? 0;
    let y1 = y0 + kit.size[2] * scale;
    if (y1 < STANDS) continue;
    const fades = p.occluder ?? (kit.occluder || (kit.solid !== 0 && y1 > 1.6 && p.piece !== 'facade'));
    const [w, d] = kit.solid !== 0 && 'r' in kit.solid ? [kit.solid.r * 1.7, kit.solid.r * 1.7] : [kit.size[0], kit.size[1]];
    const [hw, hd, cos, sin] = [(w * scale) / 2, (d * scale) / 2, Math.cos(p.rotY ?? 0), Math.sin(p.rotY ?? 0)];
    if (fades && y1 > KEEP && hidesHero(p.x, p.z, cos, sin, hw, hd, y1, hx, hz, eye)) y1 = KEEP;
    const pts: number[] = [];
    let front = false;
    let behind = false;
    for (let k = 0; k < 8; k++) {
      const [lx, lz] = [k & 1 ? hw : -hw, k & 2 ? hd : -hd];
      const z = p.z - lx * sin + lz * cos;
      const y = k & 4 ? y1 : Math.max(0, y0);
      front ||= z > hz + FRONT;
      // What reaches behind the camera lies below the bottom edge of the picture anyway.
      behind ||= (eye.y - y) * Math.sin(PITCH) + (eye.z - z) * Math.cos(PITCH) < 1;
      cam.worldToScreen(p.x + lx * cos + lz * sin, y, z, at);
      pts.push((at.x / width) * cols, (at.y / height) * rows);
    }
    if (front && !behind) fill(WALL.test(p.piece) || LEGS.test(p.piece) ? masonry : cover, hullOf(pts), solidity(p.piece));
  }
  let sum = 0;
  let walls = 0;
  let centre = 0;
  let inner = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const v = cover[r * cols + c]!;
      const m = masonry[r * cols + c]!;
      sum += v;
      walls += m;
      if (Math.abs((c + 0.5) / cols - 0.5) > 0.2 || Math.abs((r + 0.5) / rows - 0.5) > 0.2) continue;
      inner++;
      centre += Math.max(v, m);
    }
  }
  let warm = 0;
  let cold = 0;
  for (const l of level.lights) {
    cam.worldToScreen(l.x, l.kind === 'moonshaft' ? 0 : l.y, l.z, at);
    if (!at.visible || at.x < 0 || at.y < 0 || at.x > width || at.y > height) continue;
    if (isWarm(l.kind)) warm++;
    else cold++;
  }
  return { foreground: sum / cover.length, centre: centre / inner, walls: walls / cover.length, warm, cold };
}

/** The picture every `step` metres on the way from the hero spawn to the boss or the exit. */
export function looksAlong(level: LevelDef, step = 2): Picture[] {
  const goal = level.boss ?? level.stations.find((s) => s.kind === 'exit') ?? level.heroSpawn;
  const way = new Float32Array(512);
  const n = findPath(openNav(level), level.heroSpawn.x, level.heroSpawn.z, goal.x, goal.z, way);
  const out: Picture[] = [];
  let { x, z } = level.heroSpawn;
  let next = 0;
  for (let i = 0; i < n; i++) {
    const [dx, dz] = [way[i * 2]! - x, way[i * 2 + 1]! - z];
    const length = Math.hypot(dx, dz);
    for (; next < length; next += step) out.push(lookFrom(level, x + (dx * next) / length, z + (dz * next) / length));
    next -= length;
    x += dx;
    z += dz;
  }
  return out;
}

/** Does the line from the hero's chest to the camera pass through the box? Same idea as the occluders of the level view. */
function hidesHero(x: number, z: number, cos: number, sin: number, hw: number, hd: number, top: number, hx: number, hz: number, eye: { x: number; y: number; z: number }): boolean {
  for (const [ox, y] of [[0, 0.3], [0, 1.1], [0, 1.95], [1.3, 0.2], [-1.3, 0.2]] as const) {
    for (let t = 0; t < 1; t += 0.02) {
      if (y + (eye.y - y) * t > top) break;
      const dx = hx + ox + (eye.x - hx - ox) * t - x;
      const dz = hz + (eye.z - hz) * t - z;
      if (Math.abs(dx * cos - dz * sin) <= hw && Math.abs(dx * sin + dz * cos) <= hd) return true;
    }
  }
  return false;
}

function hullOf(pts: readonly number[]): [number, number][] {
  const list: [number, number][] = [];
  for (let i = 0; i < pts.length; i += 2) list.push([pts[i]!, pts[i + 1]!]);
  list.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (from: readonly [number, number][]): [number, number][] => {
    const chain: [number, number][] = [];
    for (const p of from) {
      while (chain.length > 1) {
        const [a, b] = [chain[chain.length - 2]!, chain[chain.length - 1]!];
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) break;
        chain.pop();
      }
      chain.push(p);
    }
    chain.pop();
    return chain;
  };
  return [...half(list), ...half([...list].reverse())];
}

function fill(cover: Float32Array, hull: readonly [number, number][], share: number): void {
  const { cols, rows } = PICTURE;
  const r0 = Math.max(0, Math.floor(Math.min(...hull.map((p) => p[1]))));
  const r1 = Math.min(rows - 1, Math.ceil(Math.max(...hull.map((p) => p[1]))));
  for (let r = r0; r <= r1; r++) {
    let left = Infinity;
    let right = -Infinity;
    for (let i = 0; i < hull.length; i++) {
      const [a, b] = [hull[i]!, hull[(i + 1) % hull.length]!];
      const y = r + 0.5;
      if (a[1] > y === b[1] > y) continue;
      const x = a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]);
      left = Math.min(left, x);
      right = Math.max(right, x);
    }
    for (let c = Math.max(0, Math.round(left)); c < Math.min(cols, Math.round(right)); c++) cover[r * cols + c] = Math.max(cover[r * cols + c]!, share);
  }
}

/** Free floor farther than `reach` metres from every prop and inlay: places where a screen would look unfinished. */
export function emptyFloor(level: LevelDef, reach: number): { x: number; z: number; d: number }[] {
  const things = level.props.filter((p) => !/^(wall_|arch_|gate_|cliff_|facade|buttress|floor_border|arena_wedge)/.test(p.piece));
  const out: { x: number; z: number; d: number }[] = [];
  for (let z = level.originZ + 0.75; z < level.originZ + level.h * CELL; z += 1) {
    for (let x = level.originX + 0.75; x < level.originX + level.w * CELL; x += 1) {
      if (cellAt(level, x, z) !== CellType.Floor) continue;
      let best = Infinity;
      for (const p of things) best = Math.min(best, Math.hypot(p.x - x, p.z - z));
      for (const b of level.breakables) best = Math.min(best, Math.hypot(b.x - x, b.z - z));
      for (const s of level.stations) best = Math.min(best, Math.hypot(s.x - x, s.z - z));
      if (best > reach) out.push({ x, z, d: best });
    }
  }
  return out;
}
