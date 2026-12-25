import {
  Box3, BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial, MeshStandardNodeMaterial, MultiplyBlending,
  PlaneGeometry, Vector3, type Frustum, type Node,
} from 'three/webgpu';
import { attribute, cameraViewMatrix, float, mix, mrt, normalWorldGeometry, positionLocal, positionWorld, smoothstep, texture, uv, varying, vec2, vec3, vec4 } from 'three/tsl';
import { CellType, type LevelDef } from '@/contracts/level';
import { CELL } from '../core/constants';
import { clamp, clamp01, smoothstep as ramp } from '../core/math';
import { groundUnder } from './ground-field';
import type { GroundLayer, GroundSet } from './kit-loader';
import { cellAt, distanceField, fbm, flicker, skyBounce, snowTone, type LevelFields } from './materials-env';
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
const PRINTS = 96;
const PRINT_LIFE = 45;
const STRIDE = 0.78;

export interface Terrain {
  readonly object: Group;
  /** Ground height, for things that lie on the snow. */
  heightAt(x: number, z: number): number;
  /** Per frame: leaves prints behind the hero while it walks on snow. */
  update(x: number, z: number, time: number): void;
  /** Limits the ground to the rows in view: one draw, but no work for a yard that lies three rooms behind. */
  cull(view: Frustum): void;
  dispose(): void;
}

/** Snow zone ground. Returns null when the level has no snow. */
export function createTerrain(level: LevelDef, fields: LevelFields, layers: GroundSet = {}): Terrain | null {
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

  const heightAt = createHeight(level, isSnow);
  const { geometry, ground, bands } = groundMesh(level, isSnow, heightAt, x0, z0, x1, z1);
  const material = groundMaterial(fields, layers);
  const mesh = new Mesh(geometry, material);
  mesh.name = 'snow-ground';
  mesh.receiveShadow = true;
  mesh.matrixAutoUpdate = false;
  // After walls and actors: most of the ground behind them is then rejected by depth.
  mesh.renderOrder = 1;

  const prints = createPrints(fields);
  const object = new Group();
  object.name = 'terrain';
  object.add(mesh, prints.mesh);

  return {
    object,
    heightAt: (x, z) => ground(x, z),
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

/** Play area stays within a few centimetres of y = 0; drifts, skirts and drops lie where nobody walks. */
function createHeight(level: LevelDef, isSnow: (c: number) => boolean): (x: number, z: number) => number {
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
  // Silhouettes that the level sets over the drop get a spur of rock to stand on.
  const spurs = level.props.filter((p) => {
    const c = cellAt(level, p.x, p.z);
    return c >= 0 && isSnow(c) && cells[c] === CellType.Pit && !p.piece.startsWith('cliff') && (p.y ?? 0) > -3;
  });
  return (x, z) => {
    const broad = fbm(x / 23 + 0.31, z / 23 + 0.77, 4, 4, 5) - 0.5;
    const lumps = fbm(x / 7.3, z / 7.3, 5, 3, 17) - 0.5;
    const dFloor = read(floor.d, x, z), dWall = read(wall.d, x, z), dLow = read(low.d, x, z), dPit = read(pit.d, x, z);
    // Fighting ground: gentle, slightly sunk, so feet never vanish.
    let h = broad * 0.07 + lumps * 0.05 - 0.03;
    // Drifts pile up against walls and round low remains.
    const drift = clamp01(1 - dWall / 1.5) ** 2 * (0.32 + lumps * 0.5) + clamp01(1 - dLow / 0.8) ** 2 * (0.16 + lumps * 0.3);
    h += Math.max(0, drift);
    if (dFloor > 0.4) {
      const out = dFloor - 0.4;
      if (dPit < dWall && dPit < 12) {
        // Broken edge: a torn lip, then rock that falls away.
        const torn = out + lumps * 1.1;
        if (torn > 0) h -= Math.min(9, torn ** 1.45 * 2.3 + torn * 0.5);
      } else {
        h += ramp(0.6, 5, out) * (0.55 + broad * 1.6 + lumps * 0.7);
        h -= ramp(SKIRT * 0.45, SKIRT, out) * 5;
      }
    }
    for (const s of spurs) {
      const d = Math.hypot(x - s.x, z - s.z) - 0.55;
      if (d < 3) h = Math.max(h, (s.y ?? 0) + 0.06 - Math.max(0, d) * (2.6 + lumps * 2.4));
    }
    return h;
  };
}

interface Band { box: Box3; start: number; end: number }

/** The other zones have their own floors: there the snow sinks below them. */
function groundMesh(level: LevelDef, isSnow: (c: number) => boolean, heightAt: (x: number, z: number) => number, x0: number, z0: number, x1: number, z1: number): { geometry: BufferGeometry; ground: (x: number, z: number) => number; bands: Band[] } {
  const nx = Math.ceil((x1 - x0) / STEP) + 1, nz = Math.ceil((z1 - z0) / STEP) + 1;
  const h = new Float32Array(nx * nz), keep = new Uint8Array(nx * nz);
  const { d: toSnow } = distanceField(level, (c) => isSnow(c) && level.cells[c] !== CellType.Void, 14);
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const x = x0 + i * STEP, z = z0 + j * STEP, k = j * nx + i;
      const c = cellAt(level, x, z);
      const foreign = c >= 0 && !isSnow(c) && level.cells[c] !== CellType.Void;
      keep[k] = foreign ? 0 : 1;
      // Beside the neighbouring zones the hill runs down into the dark.
      const away = c >= 0 && !isSnow(c) ? Math.max(0, toSnow[c]! - 1.5) : 0;
      h[k] = heightAt(x, z) - (foreign ? 0.6 : 0) - away ** 1.5 * 0.9;
    }
  }
  const at = (i: number, j: number): number => h[clamp(j, 0, nz - 1) * nx + clamp(i, 0, nx - 1)]!;
  const position = new Float32Array(nx * nz * 3), normal = new Float32Array(nx * nz * 3);
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const k = (j * nx + i) * 3;
      position[k] = x0 + i * STEP;
      position[k + 1] = at(i, j);
      position[k + 2] = z0 + j * STEP;
      const gx = (at(i + 1, j) - at(i - 1, j)) / (2 * STEP), gz = (at(i, j + 1) - at(i, j - 1)) / (2 * STEP);
      const l = Math.hypot(gx, 1, gz);
      normal[k] = -gx / l;
      normal[k + 1] = 1 / l;
      normal[k + 2] = -gz / l;
    }
  }
  const index: number[] = [];
  const bands: Band[] = [];
  const corner = new Vector3();
  for (let j = 0; j + 1 < nz; j++) {
    if (j % BAND === 0) bands.push({ box: new Box3(), start: index.length, end: index.length });
    const band = bands[bands.length - 1]!;
    for (let i = 0; i + 1 < nx; i++) {
      const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
      // One row of overlap under the neighbouring floor closes the seam.
      if (keep[a]! + keep[b]! + keep[c]! + keep[d]! === 0) continue;
      if (Math.max(h[a]!, h[b]!, h[c]!, h[d]!) < -8.5) continue;
      index.push(a, c, b, b, c, d);
      for (const k of [a, b, c, d]) band.box.expandByPoint(corner.fromArray(position, k * 3));
    }
    band.end = index.length;
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(position, 3));
  geometry.setAttribute('normal', new BufferAttribute(normal, 3));
  geometry.setIndex(new BufferAttribute(new Uint32Array(index), 1));
  const ground = (x: number, z: number): number => {
    const u = clamp((x - x0) / STEP, 0, nx - 1.001), v = clamp((z - z0) / STEP, 0, nz - 1.001);
    const i = Math.floor(u), j = Math.floor(v), fx = u - i, fz = v - j;
    return (at(i, j) * (1 - fx) + at(i + 1, j) * fx) * (1 - fz) + (at(i, j + 1) * (1 - fx) + at(i + 1, j + 1) * fx) * fz;
  };
  return { geometry, ground, bands };
}

// ---------------------------------------------------------------------------------------------------------- surface

const rgb = (hex: number): V3 => {
  const c = new Color(hex);
  return vec3(c.r, c.g, c.b) as V3;
};

interface Cover { broad: V4; mid: V4; fine: V4; mask: V4; steep: F; depth: F; crumbs: F; cover: F }
/** How deep the snow lies: worn paths and thin patches let earth, then cobbles, show through. cover: 0 bare .. 1 snow. */
function snowCover(fields: LevelFields, g: V2, up: F): Cover {
  const broad = fields.noiseAt(g.mul(0.043) as V2), mid = fields.noiseAt(g.mul(0.19) as V2), fine = fields.noiseAt(g.mul(0.83) as V2);
  const mask = fields.maskAt(g);
  const steep = smoothstep(float(0.86), float(0.55), up) as F;
  const depth = broad.r.mul(0.6).add(mid.r.mul(0.55)).add(mask.g.mul(0.75)).sub(mask.b.mul(0.42)).sub(steep.mul(1.3)).add(0.25) as F;
  const crumbs = fine.r.sub(0.5).mul(0.34).add(fine.b.sub(0.5).mul(0.18)) as F;
  return { broad, mid, fine, mask, steep, depth, crumbs, cover: smoothstep(float(0.16), float(0.4), depth.add(crumbs)) as F };
}

function groundMaterial(fields: LevelFields, layers: GroundSet): MeshStandardNodeMaterial {
  const m = new MeshStandardNodeMaterial();
  m.name = 'snow-ground';
  const p = positionWorld;
  const g = p.xz as V2;
  const { broad, mid, fine, mask, steep, depth, crumbs, cover } = snowCover(fields, g, normalWorldGeometry.y as F);
  const cobbleUv = g.mul(0.36) as V2;
  const stones = fields.noiseAt(cobbleUv);
  const packed = smoothstep(float(0.85), float(0.3), depth.add(crumbs.mul(0.6))) as F;
  // Cobbles only on the worn ways of the yard; elsewhere the thin patches are frozen earth.
  const paved = smoothstep(float(0.35), float(0.6), mask.b.add(mid.r.sub(0.5).mul(0.5))).mul(steep.oneMinus()) as F;

  // Painted textures bring the detail; the noise keeps the large-scale tone, so repeats do not show.
  const painted = (l: GroundLayer | undefined, tone: V3, mean: number): V3 => (l ? (texture(l.color, g.div(l.metres)).rgb.mul(tone.dot(vec3(0.33)).div(mean)) as V3) : tone);
  const bumps = (l: GroundLayer | undefined, own: V2): V2 => (l?.normal ? (texture(l.normal, g.div(l.metres)).xy.sub(0.5).mul(vec2(-2, 2)) as V2) : own);
  const snowCol = painted(layers.snow, snowTone(broad.r as F, mid.r as F), 0.42);
  const dirty = mix(snowCol, rgb(0x969a92), packed.mul(0.75));
  const earth = painted(layers.earth, mix(rgb(0x443a30), rgb(0x67594a), mid.b.mul(0.6).add(fine.r.mul(0.4))) as V3, 0.055);
  const cobble = layers.cobble
    ? painted(layers.cobble, mix(rgb(0x565b57), rgb(0x6c6f67), mid.r) as V3, 0.13)
    : mix(rgb(0x585d5a), rgb(0x878a80), stones.a).mul(smoothstep(float(0.02), float(0.3), stones.g).mul(0.75).add(0.25)).mul(fine.b.mul(0.4).add(0.8)) as V3;
  const rock = mix(rgb(0x3a4243), rgb(0x646c6b), mid.r.mul(0.7).add(fine.r.mul(0.4)));
  const bare = mix(mix(earth, cobble, paved), rock, steep) as V3;
  // Snow stays longest in the joints between the stones.
  const joints = layers.cobble ? (float(0) as F) : (smoothstep(float(0.2), float(0.04), stones.g).mul(paved).mul(0.55) as F);
  const snowAmount = cover.max(joints) as F;
  const albedo = mix(bare, dirty, snowAmount) as V3;
  const wall = mask.g.mul(0.3).oneMinus();
  m.colorNode = vec4(albedo.mul(wall), 1);

  const wet = smoothstep(float(0.5), float(0.8), mid.r.add(U.wetness.mul(0.5))).mul(snowAmount.oneMinus());
  m.roughnessNode = mix(mix(float(0.82), float(0.34), wet), float(0.78), snowAmount);
  m.metalnessNode = float(0);
  m.aoNode = mask.g.mul(0.35).oneMinus();
  // Bright ground needs less of the baked pools than dark stone.
  m.lightMapNode = fields.glowAt(g).rgb.mul(flicker).mul(0.34).add(skyBounce(mask.r as F));

  // World-space slopes: large crust, small crust, cobbles; then turned into a view normal.
  const s1 = fields.reliefAt(g.mul(0.11) as V2).xy, s2 = fields.reliefAt(g.mul(0.47).add(0.37) as V2).xy, s3 = fields.reliefAt(cobbleUv).zw;
  const crust = s1.mul(0.75).add(bumps(layers.snow, s2.mul(packed.mul(0.7).add(0.45)) as V2));
  const rough = mix(bumps(layers.earth, s2.mul(0.6) as V2), bumps(layers.cobble, s3.mul(1.3).add(s2.mul(0.6)) as V2), paved);
  const slope = mix(rough, crust, snowAmount) as V2;
  const n = normalWorldGeometry.add(vec3(slope.x.negate(), 0, slope.y.negate())).normalize();
  m.normalNode = cameraViewMatrix.mul(vec4(n, 0)).xyz.normalize();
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

/** Ring buffer of boot prints that darken the snow under them. One draw call; one 16 byte write per step. */
function createPrints(fields: LevelFields): Prints {
  const plane = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const geometry = new InstancedBufferGeometry();
  geometry.index = plane.index;
  geometry.setAttribute('position', plane.getAttribute('position'));
  geometry.setAttribute('uv', plane.getAttribute('uv'));
  geometry.instanceCount = PRINTS;
  const data = new Float32Array(PRINTS * 4);
  for (let i = 0; i < PRINTS; i++) data[i * 4 + 3] = -1e4;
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
  const age = varying(U.time.sub(print.w)) as F;
  const q = uv().sub(0.5).mul(2);
  // Sole and heel, with a pressed-up rim.
  const sole = vec2(q.x.mul(1.7), q.y.sub(0.28).mul(1.75)).length(), heel = vec2(q.x.mul(2.1), q.y.add(0.52).mul(2.6)).length();
  const d = sole.min(heel) as F;
  const hole = smoothstep(float(1), float(0.62), d), rim = smoothstep(float(1.32), float(1.05), d).mul(smoothstep(float(0.85), float(1.05), d));
  const { cover } = snowCover(fields, positionWorld.xz as V2, float(1) as F);
  const fade = smoothstep(float(PRINT_LIFE), float(PRINT_LIFE * 0.4), age).mul(smoothstep(float(0), float(0.06), age)).mul(cover);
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
