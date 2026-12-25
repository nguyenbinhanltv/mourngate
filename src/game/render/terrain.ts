import {
  Box3, BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial, MeshStandardNodeMaterial, MultiplyBlending,
  PlaneGeometry, Vector3, type Frustum, type Node,
} from 'three/webgpu';
import { attribute, cameraViewMatrix, float, mix, mrt, normalWorldGeometry, positionLocal, positionWorld, smoothstep, texture, uv, varying, vec2, vec3, vec4 } from 'three/tsl';
import type { KitPieceId } from '@/contracts/kit';
import { CellType, type LevelDef } from '@/contracts/level';
import { CELL } from '../core/constants';
import { clamp, clamp01, smoothstep as ramp } from '../core/math';
import { Rng } from '../core/rng';
import { carry, disc, lattice, latticeX, latticeZ, ledges, outline, reader, soften, widen, type Lattice, type Outline } from './brink';
import { groundUnder } from './ground-field';
import type { GroundLayer, GroundSet } from './kit-loader';
import { beside, cellAt, distanceField, fbm, flicker, inFront, INSTANCE, instancePosition, isDrift, skyBounce, snowTone, walkWays, type LevelFields } from './materials-env';
import { U } from './uniforms';

type F = Node<'float'>;
type V2 = Node<'vec2'>;
type V3 = Node<'vec3'>;
type V4 = Node<'vec4'>;

/** Grid step of the snow ground. */
const STEP = 0.36;
/** Rows of the grid that are culled together. */
const BAND = 16;
/** How far the ground goes on behind the outer walls before it sinks into the fog. */
const SKIRT = 9;
/** Nothing below this height is seen through the fog. */
const LOST = -4;
const PRINTS = 96;
const PRINT_LIFE = 45;
const STRIDE = 0.78;

export interface Terrain {
  readonly object: Group;
  /** Ground height, for things that lie on the snow. */
  heightAt(x: number, z: number): number;
  /** Height for a heap of this radius: its rim must not hang in the air anywhere. */
  seat(x: number, z: number, radius: number): number;
  /** Per frame: leaves prints behind the hero while it walks on snow. */
  update(x: number, z: number, time: number): void;
  /** Limits the ground to the rows in view: one draw, but no work for a yard that lies three rooms behind. */
  cull(view: Frustum): void;
  dispose(): void;
}

/** Snow zone ground. Returns null when the level has no snow. `rock`: what the snow at the edge of the yard lies on. */
export function createTerrain(level: LevelDef, fields: LevelFields, layers: GroundSet = {}, rock: Rock = () => []): Terrain | null {
  const snowZone = level.zones.map((z) => z.mood === 'snow');
  const isSnow = (c: number): boolean => snowZone[level.zone[c]!] === true;
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let c = 0; c < level.cells.length; c++) {
    if (level.cells[c] === CellType.Void || !isSnow(c)) continue;
    const x = level.originX + (c % level.w) * CELL, z = level.originZ + Math.floor(c / level.w) * CELL;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x + CELL); z0 = Math.min(z0, z); z1 = Math.max(z1, z + CELL);
  }
  if (x0 > x1) return null;
  x0 -= SKIRT; z0 -= SKIRT; x1 += SKIRT; z1 += SKIRT;

  const { geometry, heightAt, bands } = groundMesh(level, isSnow, rock, x0, z0, x1, z1);
  const material = groundMaterial(fields, layers);
  const mesh = new Mesh(geometry, material);
  mesh.name = 'snow-ground';
  mesh.receiveShadow = true;
  mesh.matrixAutoUpdate = false;
  // After walls and actors: most of the ground behind them is then rejected by depth.
  mesh.renderOrder = 1;

  const prints = createPrints(fields, oldPrints(level, isSnow));
  const object = new Group();
  object.name = 'terrain';
  object.add(mesh, prints.mesh);

  return {
    object,
    heightAt,
    seat(x, z, radius) {
      let y = heightAt(x, z);
      for (let k = 0; k < 8; k++) y = Math.min(y, heightAt(x + Math.sin((k * Math.PI) / 4) * radius, z + Math.cos((k * Math.PI) / 4) * radius));
      return y;
    },
    update(x, z, time) {
      const c = cellAt(level, x, z);
      if (c >= 0 && isSnow(c)) prints.walk(x, z, time);
      else prints.lift();
    },
    cull(view) {
      let from = -1, to = 0;
      for (const b of bands) {
        if (!view.intersectsBox(b.box)) continue;
        if (from < 0) from = b.start;
        to = b.end;
      }
      mesh.visible = from >= 0;
      if (from >= 0) geometry.setDrawRange(from, to - from);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      prints.dispose();
    },
  };
}

// ------------------------------------------------------------------------------------------------------------ shape

interface Shape {
  /** The ground as if nothing of it had fallen: within a few centimetres of y = 0 where somebody walks. */
  whole(x: number, z: number): number;
  /** Does it still stand here, or did it break off into the fog? */
  stands(x: number, z: number): boolean;
  /** Metres to the nearest floor. */
  away(x: number, z: number): number;
}

/** Play area stays within a few centimetres of y = 0; drifts, skirts and drops lie where nobody walks. */
function createShape(level: LevelDef, isSnow: (c: number) => boolean): Shape {
  const cells = level.cells;
  const floor = distanceField(level, (c) => cells[c] === CellType.Floor && isSnow(c), 30);
  const wall = distanceField(level, (c) => cells[c] === CellType.Wall, 4);
  const low = distanceField(level, (c) => cells[c] === CellType.Low, 4);
  const pit = distanceField(level, (c) => cells[c] === CellType.Pit, 30);
  const read = (f: Float32Array, x: number, z: number): number => {
    const u = clamp((x - level.originX) / CELL - 0.5, 0, level.w - 1.001), v = clamp((z - level.originZ) / CELL - 0.5, 0, level.h - 1.001);
    const ix = Math.floor(u), iz = Math.floor(v), fx = u - ix, fz = v - iz, c = iz * level.w + ix;
    return (f[c]! * (1 - fx) + f[c + 1]! * fx) * (1 - fz) + (f[c + level.w]! * (1 - fx) + f[c + level.w + 1]! * fx) * fz;
  };
  /** Below 0 a pit is nearer than any wall: the ground breaks off there. Elsewhere it runs out into the fog as a hill. */
  const firm = (x: number, z: number): number => read(pit.d, x, z) - read(wall.d, x, z);
  const lumpsAt = (x: number, z: number): number => fbm(x / 7.3, z / 7.3, 5, 3, 17) - 0.5;
  return {
    away: (x, z) => read(floor.d, x, z),
    stands(x, z) {
      const out = read(floor.d, x, z) - 0.4;
      return out <= 0 || firm(x, z) >= 0 || out + lumpsAt(x, z) * 1.1 <= 0;
    },
    whole(x, z) {
      const broad = fbm(x / 23 + 0.31, z / 23 + 0.77, 4, 4, 5) - 0.5, lumps = lumpsAt(x, z);
      const dWall = read(wall.d, x, z), dLow = read(low.d, x, z), out = read(floor.d, x, z) - 0.4;
      // Fighting ground: gentle, slightly sunk, so feet never vanish.
      let h = broad * 0.07 + lumps * 0.05 - 0.03;
      // Drifts pile up against walls and round low remains.
      const drift = clamp01(1 - dWall / 1.5) ** 2 * (0.32 + lumps * 0.5) + clamp01(1 - dLow / 0.8) ** 2 * (0.16 + lumps * 0.3);
      h += Math.max(0, drift);
      if (out > 0) {
        // The outline of the snow wanders over the border of what broke off. With a step there, single points of the grid would stay up as fins.
        const hill = Math.max(ramp(-1.5, 0, firm(x, z)), ramp(3.5, SEEN, out));
        h += hill * (ramp(0.6, 5, out) * (0.55 + broad * 1.6 + lumps * 0.7) - ramp(SKIRT * 0.45, SKIRT, out) * 5);
      }
      return h;
    },
  };
}

/** Upper sides of the pieces that a level sets into its drops. */
type Cliff = Extract<KitPieceId, `cliff_${string}`>;
export type Rock = (id: Cliff) => readonly BufferGeometry[];
const isCliff = (piece: string): piece is Cliff => piece === 'cliff_a' || piece === 'cliff_b';

/** Snow that ends in the open: where it lies, and how high it lies there. */
interface Blanket { outline: Outline; top(x: number, z: number): number }

/** Ledges of rock below this height carry a blanket of their own instead of that of the yard. */
const LOWER = -0.6;
/** Ledges below this one are lost in the fog. */
const LOWEST = -1.7;
/** Snow over the highest point of a rock, metres. */
const BED = 0.1;
/** Rock round the foot of what stands in the drop, and the smallest radius of such a spur, metres. */
const RIM = 0.3;
const SPUR = 0.95;
/** Beyond this many metres from the floor the ground has no lip. The bare grid that ends there is seen as a dark slope in the mist. */
const SEEN = 5.5;

/** Snow of the yard, out to the brow of the rocks at its edge; and snow on what stands below it in the drop. */
function layBlankets(level: LevelDef, isSnow: (c: number) => boolean, shape: Shape, rock: Rock, l: Lattice): { yard: Blanket; ledge: Blanket } {
  const n = l.nx * l.nz;
  const held = new Float32Array(n), stone = new Float32Array(n).fill(LOWER), heldLow = new Float32Array(n), low = new Float32Array(n).fill(-9);
  for (let k = 0; k < n; k++) held[k] = shape.stands(latticeX(l, k), latticeZ(l, k)) ? 1 : 0;
  for (const p of level.props) {
    const c = cellAt(level, p.x, p.z);
    if (c < 0 || !isSnow(c)) continue;
    if (isCliff(p.piece)) {
      for (const g of rock(p.piece)) {
        ledges(l, g, p, (k, y) => {
          if (y > LOWER) {
            held[k] = 1;
            stone[k] = Math.max(stone[k]!, y);
          } else if (y > LOWEST) {
            low[k] = Math.max(low[k]!, y + BED);
            heldLow[k] = 1;
          }
        }, (k, y) => {
          stone[k] = Math.max(stone[k]!, y);
        });
      }
    } else if (level.cells[c] === CellType.Pit && (p.y ?? 0) > -3) {
      // Silhouettes that the level sets over the drop get a spur of rock to stand on, a little wider than they are.
      disc(l, p.x, p.z, 4, (k) => {
        const x = latticeX(l, k), z = latticeZ(l, k);
        if (beside(p, x, z) > RIM && Math.hypot(x - p.x, z - p.z) > SPUR) return;
        heldLow[k] = 1;
        low[k] = (p.y ?? 0) + 0.06;
      });
    }
  }
  const yard = outline(l, held, INSETS, 61, (x, z) => shape.away(x, z) < SEEN && snowAt(level, isSnow, x, z));
  // The snow clears the highest stones, or their corners would look out of it.
  const over = widen(l, stone);
  for (let k = 0; k < n; k++) over[k] = over[k]! > LOWER ? Math.max(0, over[k]! + BED - shape.whole(latticeX(l, k), latticeZ(l, k))) : 0;
  const rise = reader(l, soften(l, over));
  // What lies under the snow of the yard shows nothing, and what little looks out from below it stays bare.
  for (let k = 0; k < n; k++) if (yard.inside(latticeX(l, k), latticeZ(l, k)) > -0.1) heldLow[k] = 0;
  return {
    yard: { outline: yard, top: (x, z) => shape.whole(x, z) + rise(x, z) },
    ledge: { outline: outline(l, heldLow, INSETS, 67, () => true), top: reader(l, carry(l, heldLow, low)) },
  };
}
/** Outside of the level the snow goes on. */
const snowAt = (level: LevelDef, isSnow: (c: number) => boolean, x: number, z: number): boolean => {
  const c = cellAt(level, x, z);
  return c < 0 || isSnow(c);
};

/** From here to the outline the lip carries the snow, and the grid of the ground drops out of sight behind the face of the rock. */
const SEAT = 0.36;
const sink = (inside: number): number => (inside >= SEAT ? 0 : -Math.min(9, 0.06 + (SEAT - inside) * 2 + (SEAT - inside) ** 2 * 8));

/** Points on the way from the outline to the middle of the snow, metres. The last lies over ground that has not begun to drop: `SEAT` and across one square of the grid. */
const INSETS = [0, 0.14, SEAT, SEAT + STEP * Math.SQRT2 + 0.05] as const;
/** How far the lip stands above the ground where it is thickest, `SEAT` from the outline. */
const CREST = 0.034;
/** The lip from the snow of the yard outwards and over the brow: which inset, metres outwards from there, height, share of `lip`. Nobody ever sees it from below. */
const PROFILE = [[3, 0, -0.015, 0], [2, 0, CREST, 0.14], [1, 0, 0.018, 0.24], [0, 0, -0.045, 0.4], [0, 0.075, -0.14, 0.64], [0, 0, -0.27, 1]] as const;
/** The row on the outline itself: up to here the snow looks up. */
const BROW = 3;

interface Lip { position: number[]; normal: number[]; lip: number[]; index: number[] }
/** Snow that hangs over the edge of what carries it. The rows of the profile are laid along the outline, thicker here and thinner there. */
function hangLip({ outline: { points, runs }, top }: Blanket): Lip {
  const rows = PROFILE.length, stride = INSETS.length * 2, n = points.length / stride;
  const position: number[] = [], lip: number[] = [];
  for (let p = 0; p < n; p++) {
    const at = p * stride, x = points[at]!, z = points[at + 1]!;
    const dx = points[at + 2]! - x, dz = points[at + 3]! - z, len = Math.hypot(dx, dz) || 1;
    const thick = 0.7 + fbm(x / 9, z / 9, 8, 2, 83) * 0.9;
    for (const [inset, out, y, share] of PROFILE) {
      const px = points[at + inset * 2]! - (dx / len) * out, pz = points[at + inset * 2 + 1]! - (dz / len) * out;
      position.push(px, top(px, pz) + (y < -0.05 ? y * thick : y), pz);
      lip.push(share);
    }
  }
  /** Where the outline looks away from the camera, its brow hides what hangs below it. */
  const hidden = (p: number): boolean => { const x = points[p * stride + 2]! - points[p * stride]!, z = points[p * stride + 3]! - points[p * stride + 1]!; return z > Math.abs(x) * 0.5; };
  const index: number[] = [];
  for (let r = 0; r < runs.length; r += 2) {
    const a = runs[r]! * rows, b = runs[r + 1]! * rows, seen = hidden(runs[r]!) && hidden(runs[r + 1]!) ? BROW : rows - 1;
    for (let k = 0; k < seen; k++) index.push(a + k + 1, b + k + 1, b + k, a + k + 1, b + k, a + k);
  }
  const normal = new Array<number>(position.length).fill(0);
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [index[t]! * 3, index[t + 1]! * 3, index[t + 2]! * 3] as [number, number, number];
    const ux = position[b]! - position[a]!, uy = position[b + 1]! - position[a + 1]!, uz = position[b + 2]! - position[a + 2]!;
    const vx = position[c]! - position[a]!, vy = position[c + 1]! - position[a + 1]!, vz = position[c + 2]! - position[a + 2]!;
    // Where the snow is narrow its innermost faces fold over. Nobody sees them, but they would pull the light of their corners down.
    const y = uz * vx - ux * vz, onTop = Math.max((a / 3) % rows, (b / 3) % rows, (c / 3) % rows) <= BROW, turn = onTop && y < 0 ? -1 : 1;
    for (const k of [a, b, c]) {
      normal[k] = normal[k]! + (uy * vz - uz * vy) * turn;
      normal[k + 1] = normal[k + 1]! + y * turn;
      normal[k + 2] = normal[k + 2]! + (ux * vy - uy * vx) * turn;
    }
  }
  // Where the lip lies down on the ground it has its light, so that no line shows.
  for (let k = 0; k < normal.length; k += 3 * rows) [normal[k], normal[k + 1], normal[k + 2]] = [0, 1, 0];
  return { position, normal, lip, index };
}

interface Band { box: Box3; faces: number[]; start: number; end: number }

interface Ground { geometry: BufferGeometry; heightAt: (x: number, z: number) => number; bands: Band[] }
/** The other zones have their own floors: there the snow sinks below them. */
function groundMesh(level: LevelDef, isSnow: (c: number) => boolean, rock: Rock, x0: number, z0: number, x1: number, z1: number): Ground {
  const nx = Math.ceil((x1 - x0) / STEP) + 1, nz = Math.ceil((z1 - z0) / STEP) + 1;
  const { yard, ledge } = layBlankets(level, isSnow, createShape(level, isSnow), rock, lattice(x0, z0, x1, z1));
  const { d: toSnow } = distanceField(level, (c) => isSnow(c) && level.cells[c] !== CellType.Void, 14);
  // `whole`: the snow as if it went on over the edge. The light of what still stands comes from it.
  const h = new Float32Array(nx * nz), whole = new Float32Array(nx * nz), fallen = new Float32Array(nx * nz), keep = new Uint8Array(nx * nz);
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const x = x0 + i * STEP, z = z0 + j * STEP, k = j * nx + i;
      const c = cellAt(level, x, z);
      const foreign = c >= 0 && !isSnow(c) && level.cells[c] !== CellType.Void;
      keep[k] = foreign ? 0 : 1;
      // Beside the neighbouring zones the hill runs down into the dark.
      const away = c >= 0 && !isSnow(c) ? Math.max(0, toSnow[c]! - 1.5) : 0;
      whole[k] = yard.top(x, z) - (foreign ? 0.6 : 0) - away ** 1.5 * 0.9;
      const above = sink(yard.outline.inside(x, z)), below = sink(ledge.outline.inside(x, z)), low = ledge.top(x, z) + below;
      h[k] = Math.max(whole[k]! + above, low);
      fallen[k] = h[k] === low ? below : above;
    }
  }
  const at = (f: Float32Array, i: number, j: number): number => f[clamp(j, 0, nz - 1) * nx + clamp(i, 0, nx - 1)]!;
  const position: number[] = [], normal: number[] = [], lip: number[] = [];
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const x = x0 + i * STEP, z = z0 + j * STEP, f = yard.outline.inside(x, z) > SEAT / 2 ? whole : h;
      position.push(x, at(h, i, j), z);
      const gx = (at(f, i + 1, j) - at(f, i - 1, j)) / (2 * STEP), gz = (at(f, i, j + 1) - at(f, i, j - 1)) / (2 * STEP);
      const l = Math.hypot(gx, 1, gz);
      normal.push(-gx / l, 1 / l, -gz / l);
      lip.push(fallen[j * nx + i]!);
    }
  }
  const bands: Band[] = [];
  const corner = new Vector3();
  const face = (...ids: number[]): void => {
    const row = Math.floor((position[ids[0]! * 3 + 2]! - z0) / (STEP * BAND));
    while (bands.length <= row) bands.push({ box: new Box3(), faces: [], start: 0, end: 0 });
    const band = bands[row]!;
    band.faces.push(...ids);
    for (const k of ids) band.box.expandByPoint(corner.fromArray(position, k * 3));
  };
  for (let j = 0; j + 1 < nz; j++) {
    for (let i = 0; i + 1 < nx; i++) {
      const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
      // One row of overlap under the neighbouring floor closes the seam.
      if (keep[a]! + keep[b]! + keep[c]! + keep[d]! === 0) continue;
      if (Math.max(h[a]!, h[b]!, h[c]!, h[d]!) < LOST) continue;
      face(a, c, b, b, c, d);
    }
  }
  for (const blanket of [yard, ledge]) {
    const edge = hangLip(blanket), base = position.length / 3;
    for (const [to, from] of [[position, edge.position], [normal, edge.normal], [lip, edge.lip]] as const) for (const v of from) to.push(v);
    for (let t = 0; t < edge.index.length; t += 3) face(base + edge.index[t]!, base + edge.index[t + 1]!, base + edge.index[t + 2]!);
  }
  const index: number[] = [];
  for (const b of bands) {
    b.start = index.length;
    for (const k of b.faces) index.push(k);
    b.end = index.length;
    b.faces.length = 0;
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(normal), 3));
  geometry.setAttribute('lip', new BufferAttribute(new Float32Array(lip), 1));
  geometry.setIndex(new BufferAttribute(new Uint32Array(index), 1));
  const heightAt = (x: number, z: number): number => {
    const u = clamp((x - x0) / STEP, 0, nx - 1.001), v = clamp((z - z0) / STEP, 0, nz - 1.001);
    const i = Math.floor(u), j = Math.floor(v), fx = u - i, fz = v - j;
    // What stands on the brow stands on the snow, though the grid has dropped away there.
    const inside = yard.outline.inside(x, z), f = inside > -SEAT / 2 ? whole : h;
    const lip = CREST * clamp01(inside / SEAT) * clamp01((INSETS[3] - inside) / (INSETS[3] - SEAT));
    return lip + (at(f, i, j) * (1 - fx) + at(f, i + 1, j) * fx) * (1 - fz) + (at(f, i, j + 1) * (1 - fx) + at(f, i + 1, j + 1) * fx) * fz;
  };
  return { geometry, heightAt, bands };
}

// ---------------------------------------------------------------------------------------------------------- surface

const rgb = (hex: number): V3 => {
  const c = new Color(hex);
  return vec3(c.r, c.g, c.b) as V3;
};

/** Seen from above, but skewed towards the camera: what falls away there would be smeared otherwise. */
const spreadOut = (p: V3): V2 => vec2(p.x, p.z.sub(p.y.mul(0.8))) as V2;

interface Cover { broad: V4; mid: V4; fine: V4; mask: V4; steep: F; depth: F; tread: F; slush: F }
/**
 * How deep the snow lies: worn ways and thin patches go from deep snow over grey slush to what is below it. `rise`: metres of
 * snow heaped on the ground.
 */
function snowCover(fields: LevelFields, p: V3, up: F, rise: F): Cover {
  const g = spreadOut(p);
  const broad = fields.noiseAt(g.mul(0.043) as V2), mid = fields.noiseAt(g.mul(0.19) as V2);
  // Turned, or its grains would stand in rows along the screen.
  const fine = fields.noiseAt(vec2(g.x.mul(0.66).add(g.y.mul(0.5)), g.y.mul(0.66).sub(g.x.mul(0.5))) as V2);
  // Nobody walks along a ruler: the edges of the ways wander.
  const mask = fields.maskAt(p.xz.add(mid.rb.sub(0.5).mul(1.1)) as V2);
  const steep = smoothstep(float(0.86), float(0.55), up) as F;
  const crumbs = fine.r.sub(0.5).mul(0.34).add(fine.b.sub(0.5).mul(0.26));
  const lies = broad.r.mul(0.6).add(mid.r.mul(0.55)).add(0.33).sub(mask.b.mul(0.42)).add(crumbs);
  // Off the ways nothing has worn the snow down to the earth, however thin it lies: dark crumbs there look like soot.
  const untrodden = mask.b.mul(-2).add(0.62).add(crumbs.mul(0.5));
  const depth = lies.max(untrodden).add(mask.g.mul(0.75)).add(rise.max(0).mul(5)).sub(steep.mul(1.3)) as F;
  return { broad, mid, fine, mask, steep, depth, tread: smoothstep(float(0.95), float(0.42), depth) as F, slush: smoothstep(float(0.62), float(0.22), depth) as F };
}
/** 0 bare .. 1 snow. `high`: 0 in the joints of the paving, 1 on its stones; what lies in the joints stays longest. */
const snowLeft = (depth: F, high: F): F => smoothstep(float(0.03), float(0.3), depth.sub(high.sub(0.5).mul(0.4))) as F;

/** Metres of snow at the edge of a patch: its rim catches the light and throws some shade. */
const THICK = 0.02;
/** How a value changes on the ground per metre, taken from the pixels beside it. */
function slopeOf(value: F, p: V3): V2 {
  const a = p.xz.dFdx() as V2, b = p.xz.dFdy() as V2, u = value.dFdx() as F, v = value.dFdy() as F;
  const area = a.x.mul(b.y).sub(a.y.mul(b.x));
  return vec2(u.mul(b.y).sub(v.mul(a.y)), v.mul(a.x).sub(u.mul(b.x))).div(area.abs().max(1e-7).mul(area.sign())) as V2;
}

interface Lie {
  /** Metres of snow heaped on the ground here: a drift. */
  rise: F;
  /** 0..1: round the brow of a lip and below it. */
  lip: F;
  /** Metres that the ground has dropped here behind the face of a rock, where no snow lies. */
  fallen: F;
  /** Light and shade painted on a heap. */
  tone: V3 | null;
}

/** The snow of the yards and what lies under it. Drifts share it, so they run out into the ground without a border. */
function snowSurface(m: MeshStandardNodeMaterial, fields: LevelFields, layers: GroundSet, { rise, lip, fallen, tone }: Lie): void {
  const p = positionWorld as V3;
  const g = spreadOut(p);
  // At its rim a heap has the light of the ground, and its steep side gets its own only towards the crest: sooner, and its foot is a line.
  const heap = tone ? smoothstep(float(0), float(0.12), rise) as F : null;
  const lean = smoothstep(float(0), float(0.34), rise).mul(0.62).add(smoothstep(float(0.2), float(0.5), rise).mul(0.2)) as F;
  // It keeps its snow however steep it is, and so does a lip.
  const up = (heap ? float(1) : mix(normalWorldGeometry.y.mul(smoothstep(float(0.45), float(0.2), fallen)), float(1), smoothstep(float(0), float(0.1), lip))) as F;
  const { broad, mid, fine, mask, steep, depth, tread, slush } = snowCover(fields, p, up, rise);
  const cobbleUv = g.mul(0.36) as V2;
  const stones = fields.noiseAt(cobbleUv);

  // Painted textures bring the detail; the noise keeps the large-scale tone, so repeats do not show.
  const painted = (l: GroundLayer | undefined, tint: V3, mean: number): V3 => (l ? (texture(l.color, g.div(l.metres)).rgb.mul(tint.dot(vec3(0.33)).div(mean)) as V3) : tint);
  const bumps = (l: GroundLayer | undefined, own: V2): V2 => (l?.normal ? (texture(l.normal, g.div(l.metres)).xy.sub(0.5).mul(vec2(-2, 2)) as V2) : own);
  const cobble = layers.cobble
    ? painted(layers.cobble, mix(rgb(0x5a5f5b), rgb(0x71746c), mid.r) as V3, 0.13)
    : mix(rgb(0x585d5a), rgb(0x878a80), stones.a).mul(smoothstep(float(0.02), float(0.3), stones.g).mul(0.75).add(0.25)).mul(fine.b.mul(0.4).add(0.8)) as V3;
  // Paving under every way of the yard; elsewhere the thin patches are frozen earth, which is grey with frost and hardly brown.
  const paved = smoothstep(float(0), float(0.2), mask.b.add(mid.r.sub(0.35).mul(0.6))).mul(steep.oneMinus()) as F;
  const mud = painted(layers.earth, mix(rgb(0x443a30), rgb(0x67594a), mid.b.mul(0.6).add(fine.r.mul(0.4))) as V3, 0.055);
  // The joints keep their snow longest, but not every joint does.
  const joint = (layers.cobble ? smoothstep(float(0.11), float(0.035), cobble.g) : smoothstep(float(0.2), float(0.04), stones.g)).mul(smoothstep(float(0.4), float(0.62), fine.r));
  const snow = snowLeft(depth, joint.mul(paved).oneMinus() as F);
  const earth = mix(mud.dot(vec3(0.3, 0.55, 0.15)).mul(vec3(1.02, 1, 0.94)), mud, 0.35).mul(1.15);
  // Split like the cliffs beside it.
  const split = smoothstep(float(0.02), float(0.16), fields.noiseAt(g.mul(0.13) as V2).g).mul(smoothstep(float(0), float(0.2), stones.g).mul(0.4).add(0.6));
  const rock = mix(rgb(0x2a3132), rgb(0x565e5c), mid.r.mul(0.6).add(fine.r.mul(0.5))).mul(split.mul(0.7).add(0.3));
  const bare = mix(mix(earth, cobble, paved), rock, steep) as V3;
  // A tenth darker than the picture's own mean: more of a yard lies under snow than bare, and the whole must stay mid-grey.
  const clean = painted(layers.snow, snowTone(broad.r as F, mid.r as F), 0.53);
  // Trodden snow is grey, slush lets the wet ground through.
  const trodden = mix(clean, rgb(0x969a92), tread.mul(0.5)).mul(mix(vec3(1), vec3(0.74, 0.78, 0.8), slush)) as V3;
  const wall = mask.g.mul(0.3).oneMinus();
  const under = mix(vec3(1), vec3(0.34, 0.44, 0.53), lip.mul(lip)) as V3;
  const heaped = tone && heap ? mix(vec3(1), tone, lean) : vec3(1);
  m.colorNode = vec4(mix(bare, trodden, snow).mul(wall).mul(under).mul(heaped), 1);

  const wet = smoothstep(float(0.5), float(0.8), mid.r.add(U.wetness.mul(0.5))).mul(steep.oneMinus());
  m.roughnessNode = mix(mix(float(0.84), float(0.46), wet), mix(float(0.8), float(0.6), slush), snow);
  m.metalnessNode = float(0);
  const open = lip.mul(0.6).oneMinus() as F;
  m.aoNode = mask.g.mul(0.35).oneMinus().mul(open);
  // Bright ground needs less of the baked pools than dark stone.
  m.lightMapNode = fields.glowAt(p.xz as V2).rgb.mul(flicker).mul(0.34).add(skyBounce(mask.r as F)).mul(open);

  // World-space slopes: large crust, small crust, cobbles; then turned into a view normal.
  const s1 = fields.reliefAt(g.mul(0.11) as V2).xy, s2 = fields.reliefAt(g.mul(0.47).add(0.37) as V2).xy, s3 = fields.reliefAt(cobbleUv).zw;
  const crust = s1.mul(0.75).add(bumps(layers.snow, s2.mul(tread.mul(0.7).add(0.45)) as V2));
  const rough = mix(bumps(layers.earth, s2.mul(0.6) as V2), bumps(layers.cobble, s3.mul(1.3).add(s2.mul(0.6)) as V2), paved);
  // The way lies lower than the snow beside it. Only its light says so: the ground under the feet stays flat.
  const reach = 0.3, way = (x: number, z: number): F => fields.maskAt(p.xz.add(mid.rb.sub(0.5).mul(1.1)).add(vec2(x, z)) as V2).b as F;
  const trench = vec2(way(reach, 0), way(0, reach)).sub(mask.b).mul(-0.4 / reach) as V2;
  const slope = mix(rough, crust, snow).add(trench).add(slopeOf(snow, p).mul(snow).mul(THICK).clamp(-0.35, 0.35)) as V2;
  const body = heap ? mix(vec3(0, 1, 0), normalWorldGeometry, lean) : normalWorldGeometry;
  const n = body.add(vec3(slope.x.negate(), 0, slope.y.negate())).normalize();
  m.normalNode = cameraViewMatrix.mul(vec4(n, 0)).xyz.normalize();
}

function groundMaterial(fields: LevelFields, layers: GroundSet): MeshStandardNodeMaterial {
  const m = new MeshStandardNodeMaterial();
  m.name = 'snow-ground';
  // Above 0 on a lip, below 0 where the ground drops away under it. Clamped: at the edge of a face it can run far past 1, which was a white pixel.
  const edge = attribute('lip', 'float') as F;
  snowSurface(m, fields, layers, { rise: float(0) as F, lip: edge.clamp(0, 1) as F, fallen: edge.min(0).negate() as F, tone: null });
  return m;
}

/** Heaps of snow. Where their height above the ground they were set on is gone, they look like that ground. */
export function createDriftMaterial(fields: LevelFields, layers: GroundSet): MeshStandardNodeMaterial {
  const m = new MeshStandardNodeMaterial();
  m.name = 'snow-drift';
  m.positionNode = instancePosition;
  const rise = positionWorld.y.sub(varying(INSTANCE.a.y)).sub(0.01) as F;
  snowSurface(m, fields, layers, { rise, lip: float(0) as F, fallen: float(0) as F, tone: attribute('color', 'vec3').mul(1.08) as V3 });
  return m;
}

// ------------------------------------------------------------------------------------------------------- footprints

interface Prints {
  mesh: Mesh;
  walk(x: number, z: number, time: number): void;
  /** Off the snow: the next print starts a new trail. */
  lift(): void;
  dispose(): void;
}

/** Those who came before: how far they kept to the side of the way, which of their steps the wind has left (the higher, the fewer) and how deep they are. The outer two lead on beside the bare paving. */
const WALKERS = [[-1.25, 0.12, 1], [-0.45, 0.4, 0.75], [0.5, 0.4, 0.75], [1.3, 0.2, 1]] as const;
const TRAIL_PACE = 0.68;

/** Old prints along the ways to the gates and stations of the snow, four numbers each like those of the hero, but with their strength below 0 instead of the time. */
function oldPrints(level: LevelDef, isSnow: (c: number) => boolean): number[] {
  const out: number[] = [];
  const rng = new Rng(level.seed ^ 0x77);
  const onSnow = ({ x, z }: { x: number; z: number }): boolean => { const c = cellAt(level, x, z); return c >= 0 && isSnow(c) && level.cells[c] === CellType.Floor; };
  const drifts = level.props.filter(isDrift);
  const trodden = new Set<number>();
  let steps = 0, last = 0, own: number[] = [];
  walkWays(level, [...level.gates.map(inFront), ...level.stations].filter(onSnow), TRAIL_PACE, (x, z, dx, dz, walked) => {
    // Several ways share their beginning: a later one starts where it leaves those before it.
    if (walked < last) {
      for (const spot of own) trodden.add(spot);
      own = [];
    }
    last = walked;
    const spot = Math.round(x) * 4096 + Math.round(z);
    if (!onSnow({ x, z }) || trodden.has(spot)) return;
    own.push(spot);
    steps++;
    WALKERS.forEach(([aside, wind, deep], k) => {
      const blown = fbm(x / 21 + k * 0.3, z / 21, 6, 2, 29 + k), lost = rng.next();
      const off = aside + (steps % 2 ? 0.14 : -0.14) + rng.range(-0.06, 0.06), along = rng.range(-0.1, 0.1) + k * 0.17;
      const at = { x: x - dz * off + dx * along, z: z + dx * off + dz * along };
      if (blown < wind || lost < 0.05 || !onSnow(at) || drifts.some((d) => beside(d, at.x, at.z) < 0.1)) return;
      const back = k % 2 ? Math.PI : 0;
      out.push(at.x, at.z, Math.atan2(dx, dz) + back + rng.range(-0.16, 0.16), -rng.range(0.75, 1) * deep);
    });
  });
  return out;
}

/** Ring buffer of boot prints that darken the snow under them, and the old ones behind it. One draw call; one 16 byte write per step. */
function createPrints(fields: LevelFields, old: readonly number[]): Prints {
  const plane = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const geometry = new InstancedBufferGeometry();
  geometry.index = plane.index;
  geometry.setAttribute('position', plane.getAttribute('position'));
  geometry.setAttribute('uv', plane.getAttribute('uv'));
  geometry.instanceCount = PRINTS + old.length / 4;
  const data = new Float32Array(PRINTS * 4 + old.length);
  data.set(old, PRINTS * 4);
  const attr = new InstancedBufferAttribute(data, 4).setUsage(DynamicDrawUsage);
  geometry.setAttribute('print', attr);

  const m = new MeshBasicNodeMaterial();
  m.name = 'footprints';
  m.transparent = true;
  m.depthWrite = false;
  m.blending = MultiplyBlending;
  m.premultipliedAlpha = true;
  m.fog = false;
  m.polygonOffset = true;
  m.polygonOffsetFactor = -2;
  const print = attribute('print', 'vec4') as V4;
  const c = print.z.cos(), s = print.z.sin();
  const local = positionLocal.xz.mul(vec2(0.26, 0.46));
  m.positionNode = vec3(local.x.mul(c).add(local.y.mul(s)).add(print.x), groundUnder(print.xy as V2).add(0.035), local.y.mul(c).sub(local.x.mul(s)).add(print.y));
  // 0: not left yet. The clock of the hero is above 0 by his first step.
  const age = varying(U.time.sub(print.w)) as F, strength = varying(print.w.lessThan(0).select(print.w.negate(), print.w.greaterThan(0).select(float(1), float(0)))) as F;
  const q = uv().sub(0.5).mul(2);
  // Sole and heel, with a pressed-up rim.
  const sole = vec2(q.x.mul(1.75), q.y.sub(0.24).mul(1.5)).length(), heel = vec2(q.x.mul(2.3), q.y.add(0.46).mul(2.3)).length();
  const d = sole.min(heel) as F;
  const hole = smoothstep(float(1), float(0.62), d), rim = smoothstep(float(1.32), float(1.05), d).mul(smoothstep(float(0.85), float(1.05), d));
  const { depth } = snowCover(fields, positionWorld as V3, float(1) as F, float(0) as F);
  const cover = snowLeft(depth, float(0.5) as F);
  const lasts = varying(print.w).lessThan(0).select(float(1), smoothstep(float(PRINT_LIFE), float(PRINT_LIFE * 0.4), age).mul(smoothstep(float(0), float(0.06), age)));
  const fade = lasts.mul(strength).mul(cover);
  m.colorNode = vec4(mix(vec3(1), vec3(0.42, 0.48, 0.52), hole.mul(fade)).add(rim.mul(fade).mul(0.13)), 1);
  // Multiplied targets keep their value where the factor is one.
  m.mrtNode = mrt({ normal: vec4(1), emissive: vec4(1) });

  const mesh = new Mesh(geometry, m);
  mesh.name = 'footprints';
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.renderOrder = 1;

  let at = 0, side = 1, lastX = 0, lastZ = 0, down = false;
  const range = { start: 0, count: 4 };
  return {
    mesh,
    walk(x, z, time) {
      const dx = x - lastX, dz = z - lastZ;
      const d2 = dx * dx + dz * dz;
      if (!down || d2 > 9) {
        lastX = x;
        lastZ = z;
        down = true;
        return;
      }
      if (d2 < STRIDE * STRIDE) return;
      const len = Math.sqrt(d2);
      const yaw = Math.atan2(dx, dz);
      const k = at * 4;
      data[k] = x + (dz / len) * 0.15 * side;
      data[k + 1] = z - (dx / len) * 0.15 * side;
      data[k + 2] = yaw + Math.PI;
      data[k + 3] = time;
      range.start = k;
      attr.updateRanges.push(range);
      attr.needsUpdate = true;
      at = (at + 1) % PRINTS;
      side = -side;
      lastX = x;
      lastZ = z;
    },
    lift() {
      down = false;
    },
    dispose() {
      geometry.dispose();
      plane.dispose();
      m.dispose();
    },
  };
}
