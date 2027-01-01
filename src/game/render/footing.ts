import { BufferAttribute, BufferGeometry, Group, Mesh, MeshBasicNodeMaterial, MeshStandardNodeMaterial, type Node } from 'three/webgpu';
import { cameraPosition, cameraViewMatrix, float, mix, mrt, output, normalWorld, normalWorldGeometry, positionLocal, positionWorld, smoothstep, uv, vec2, vec3, vec4 } from 'three/tsl';
import { CellType, type LevelDef } from '@/contracts/level';
import { CELL } from '../core/constants';
import { cellAt, fbm, type LevelFields } from './materials-env';
import { look, U } from './uniforms';
import { stillFog } from './weather';

type F = Node<'float'>;
type V2 = Node<'vec2'>;
type V3 = Node<'vec3'>;

/** The water that the crypt stands in, metres below its floor. Nobody gets there. */
const DEEP = -6;
/** Points of the masonry lie this far apart, metres, and wander by so much. Five to a module of the floor. */
const STEP = 0.4;
const WANDER = 0.13;
/** The masonry reaches this far out from under the floor, metres. */
const REACH = 3.2;

/** The modules of the floor: squares of 2 m, `at` is above 0 where one lies. */
export interface FloorPlan { i0: number; j0: number; ni: number; nj: number; at(i: number, j: number): number }

/**
 * What the eye meets beyond the last stone of the crypt: black water far below, with haze that drifts over it. Found along the
 * ray of sight, so that everything that fades into it, at whatever height, fades into the same place. In the snow it is the
 * plain colour of the air.
 */
export function deep(fields: LevelFields, p: V3): V3 {
  const ray = p.sub(cameraPosition);
  const g = cameraPosition.xz.add(ray.xz.mul(float(DEEP).sub(cameraPosition.y).div(ray.y.min(-0.05)))) as V2;
  const wide = fields.noiseAt(g.mul(0.05).add(vec2(U.time.mul(0.0035), U.time.mul(0.002))) as V2).r;
  const fine = fields.noiseAt(g.mul(vec2(0.13, 0.19)).sub(vec2(U.time.mul(0.005), U.time.mul(-0.003))) as V2).r;
  const haze = smoothstep(float(0.34), float(0.72), wide.mul(0.58).add(fine.mul(0.42)));
  // The thicker the air, the less is seen of the water: in the crypt it is dark, round the arena hardly darker than the air.
  const air = smoothstep(float(0.026), float(0.055), U.voidColor.g);
  return mix(U.voidColor, U.voidColor.mul(haze.mul(0.75).add(mix(float(0.57), float(0.82), air))), U.snow.oneMinus().mul(look('depths'))) as V3;
}

/** Height of the masonry `d` metres outside of the floor: a broken shoulder nearly level with it, which takes the ruler out of its edge, then the steep side. */
function fall(d: number, x: number, z: number): number {
  const shoulder = 0.1 + 1.3 * Math.max(0, fbm(x / 17, z / 17, 9, 3, 23) - 0.24);
  const past = Math.max(0, d - shoulder);
  const rough = fbm(x / 7, z / 7, 9, 2, 47) - 0.5;
  return -0.05 - Math.min(d, shoulder) * 0.16 - past * 2.5 + rough * (0.12 + Math.min(1, past) * 1.3);
}

/** Masonry under the edge of the built floor, where nothing else meets it. */
export function footingMesh(level: LevelDef, plan: FloorPlan): BufferGeometry | null {
  const per = 2 / STEP, pad = Math.ceil(REACH / STEP);
  const nx = plan.ni * per + 1 + pad * 2, nz = plan.nj * per + 1 + pad * 2;
  const x0 = plan.i0 * 2 - pad * STEP, z0 = plan.j0 * 2 - pad * STEP;
  const arena = level.boss && level.props.some((p) => p.piece.startsWith('arena_wedge')) ? level.boss : null;
  const snow = level.zones.map((z) => z.mood === 'snow');
  /** Ground of another kind, which has an edge of its own. */
  const other = (x: number, z: number): boolean => {
    if (arena && Math.hypot(x - arena.x, z - arena.z) < arena.arenaRadius + 0.8) return true;
    const c = cellAt(level, x, z);
    return c >= 0 && snow[level.zone[c]!] === true && level.cells[c] !== CellType.Void && level.cells[c] !== CellType.Pit;
  };
  /** The way from the nearest floor to here. */
  const out = [0, 0];
  /** Metres to the floor, negative well inside of it. */
  const away = (x: number, z: number): number => {
    const i = Math.floor(x / 2) - plan.i0, j = Math.floor(z / 2) - plan.j0;
    let best = Infinity, inside = true;
    for (let b = -2; b <= 2; b++) {
      for (let a = -2; a <= 2; a++) {
        const dx = x - (plan.i0 + i + a) * 2 - 1, dz = z - (plan.j0 + j + b) * 2 - 1;
        const gx = Math.max(0, Math.abs(dx) - 1), gz = Math.max(0, Math.abs(dz) - 1), gap = Math.hypot(gx, gz);
        if (plan.at(i + a, j + b) > 0) {
          if (gap >= best) continue;
          best = gap;
          out[0] = gap > 0 ? (gx * Math.sign(dx)) / gap : 0;
          out[1] = gap > 0 ? (gz * Math.sign(dz)) / gap : 0;
        } else if (gap < STEP * 1.01) inside = false;
      }
    }
    return best === 0 && inside ? -1 : best;
  };
  const gap = new Float32Array(nx * nz);
  for (let k = 0; k < gap.length; k++) gap[k] = away(x0 + (k % nx) * STEP, z0 + Math.floor(k / nx) * STEP);
  const point = new Int32Array(nx * nz).fill(-1);
  const position: number[] = [], uvs: number[] = [], index: number[] = [];
  const add = (k: number): number => {
    if (point[k]! >= 0) return point[k]!;
    const gx = x0 + (k % nx) * STEP, gz = z0 + Math.floor(k / nx) * STEP, d = gap[k]!;
    const x = gx + (fbm(gx / 3.1, gz / 3.1, 9, 1, 5) - 0.5) * 2 * WANDER, z = gz + (fbm(gx / 3.1, gz / 3.1, 9, 1, 6) - 0.5) * 2 * WANDER;
    const y = d > 0 ? Math.min(-0.03, fall(d, x, z)) : -0.1;
    position.push(x, y, z);
    // Down the steep side the pattern goes on as if it were laid out flat.
    away(gx, gz);
    uvs.push(x - out[0]! * y * 0.6, z - out[1]! * y * 0.6);
    return (point[k] = position.length / 3 - 1);
  };
  for (let j = 0; j < nz - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const k = j * nx + i, four = [k, k + 1, k + nx, k + nx + 1];
      if (four.some((c) => gap[c]! < 0 || gap[c]! > REACH) || four.every((c) => gap[c]! === 0)) continue;
      if (four.some((c) => other(x0 + (c % nx) * STEP, z0 + Math.floor(c / nx) * STEP))) continue;
      const [a, b, c, d] = four.map(add) as [number, number, number, number];
      if ((i + j) % 2) index.push(a, c, b, b, c, d);
      else index.push(a, c, d, a, d, b);
    }
  }
  if (index.length === 0) return null;
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** The masonry that the crypt stands on and the water around it. Two draws. */
export function createFooting(level: LevelDef, plan: FloorPlan, fields: LevelFields): { object: Group; update(): void; dispose(): void } | null {
  const rock = footingMesh(level, plan);
  if (!rock) return null;
  const object = new Group();
  object.name = 'footing';

  const stone = new MeshStandardNodeMaterial();
  stone.name = 'footing';
  // The fog of the scene would fade it into one flat colour.
  stone.fog = false;
  stone.positionNode = mix(vec3(0, -90, 0), positionLocal, look('depths'));
  const p = positionWorld;
  const face = uv() as V2;
  // The same rubble and mortar as where a wall is cut open.
  const grain = fields.noiseAt(face.mul(0.45) as V2), patch = fields.noiseAt(p.xz.mul(0.09) as V2);
  const joint = smoothstep(float(0.02), float(0.17), grain.g);
  const damp = smoothstep(float(-0.5), float(-3), p.y);
  const relief = fields.reliefAt(face.mul(0.6) as V2);
  stone.normalNode = cameraViewMatrix.mul(vec4(normalWorldGeometry.sub(vec3(relief.x, relief.x.add(relief.y).mul(0.5), relief.y).mul(0.9)), 0)).xyz.normalize();
  stone.colorNode = vec4(vec3(0.15, 0.139, 0.118).mul(joint.mul(0.88).add(0.12)).mul(grain.b.mul(0.9).add(0.25)).mul(patch.r.mul(0.8).add(0.5)).mul(damp.mul(-0.4).add(1)), 1);
  stone.roughnessNode = mix(float(0.95), float(0.55), damp);
  stone.metalnessNode = float(0);
  // No lamp of the level hangs out here: what comes through the broken vault gives the stones their upper side.
  stone.lightMapNode = fields.glowAt(p.xz as V2).rgb.mul(p.y.mul(0.9).exp()).add(U.ambient.rgb.mul(vec3(1.12, 1, 0.84)).mul(smoothstep(float(0.1), float(0.95), normalWorld.y).mul(1.25).add(0.35)));
  const view = cameraViewMatrix.mul(vec4(p, 1)).z.negate() as F;
  const sunk = smoothstep(float(-1), float(DEEP + 0.8), p.y);
  stone.outputNode = vec4(mix(mix(output.rgb, deep(fields, p as V3), sunk), U.fogColor, stillFog(float(0) as F, view).depth.mul(sunk.oneMinus())), 1);
  stone.mrtNode = mrt({ emissive: vec4(0, 0, 0, 1) });
  const body = new Mesh(rock, stone);
  body.name = 'footing';
  body.receiveShadow = true;
  body.matrixAutoUpdate = false;
  body.renderOrder = 1;

  const x0 = level.originX - 60, x1 = level.originX + level.w * CELL + 60, z0 = level.originZ - 60, z1 = level.originZ + level.h * CELL + 60;
  const sheet = new BufferGeometry();
  sheet.setAttribute('position', new BufferAttribute(new Float32Array([x0, DEEP, z0, x0, DEEP, z1, x1, DEEP, z1, x1, DEEP, z0]), 3));
  sheet.setIndex([0, 1, 2, 0, 2, 3]);
  const black = new MeshBasicNodeMaterial();
  black.name = 'deep';
  black.fog = false;
  black.positionNode = mix(vec3(0, -90, 0), positionLocal, look('depths'));
  black.colorNode = vec4(deep(fields, positionWorld as V3), 1);
  black.mrtNode = mrt({ emissive: vec4(0, 0, 0, 1) });
  const water = new Mesh(sheet, black);
  water.name = 'deep';
  water.frustumCulled = false;
  water.matrixAutoUpdate = false;
  // Last of what is solid: it then costs only what is seen of it.
  water.renderOrder = 2;
  object.add(body, water);
  return {
    object,
    // Out in the snow the air has one colour, and nothing has to be drawn for it.
    update: () => { water.visible = U.snow.value < 1; },
    dispose() {
      rock.dispose();
      sheet.dispose();
      stone.dispose();
      black.dispose();
    },
  };
}
