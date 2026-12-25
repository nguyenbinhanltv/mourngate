import { Color, DynamicDrawUsage, Group, InstancedBufferAttribute, Mesh, MeshStandardNodeMaterial, type BufferGeometry, type MeshBasicNodeMaterial } from 'three/webgpu';
import { atan, attribute, Fn, mix, normalize, normalLocal, positionGeometry, uniform, varying, vec2, vec3 } from 'three/tsl';
import { CAP } from '../core/constants';
import { Ev } from '../core/events';
import { HazardKind, HazardShape, Slot } from '../core/ids';
import type { GameSettings } from '../api';
import type { World } from '../sim/world';
import { cracks } from '../vfx/presets/looks';
import {
  alignY, AMBER, BILE, blended, cloneGeometry, DANGER, FROST, GOLD, lift, LIFT, line, litAt, LiveRamp, noise, Order, owned, ramp, rgb, span, ss, TAU, type F, type Look, type Stop, type V2, type V3,
  type V4,
} from '../vfx/shared';
import { groundHolds, groundUnder } from './ground-field';
import type { Stage } from './types';
import { U } from './uniforms';

/**
 * Draws World.hazards: one instanced draw per shape for warnings, one for ground that stays dangerous (fire, poison) or
 * belongs to the hero (frost, holy ground), one for walls of nails. Everything is a distance field in metres, so rims keep
 * their width at any size.
 */
export interface Telegraphs {
  /** Once per frame, before World.events is cleared: the flash of a hazard that ends when it fires comes from the queue. */
  update(w: World, dt: number): void;
  /** Setting: the red of the game, or a set that reads without telling red from green. */
  setColours(set: GameSettings['warnings']): void;
  dispose(): void;
}

/** Seconds the ground keeps the flash of an area that went off. */
const AFTER = 0.34;
const GHOSTS = 24;
const WARNINGS = CAP.hazards + GHOSTS;
/** Seconds of fade at the end of a lasting area. */
const FADE = 0.5;
const MARGIN = 0.35;
/** Metres the lane markers of a ring's safe opening reach outwards. */
const LANE = 3.2;
const NAILS_PER_WALL = 22;
const WALLS = 6;

const Tone = { Danger: 0, Amber: 1 } as const;
const Soil = { Fire: 0, Poison: 1, Frost: 2, Holy: 3, Ember: 4 } as const;

const AFFIX_BOMB = new Set<number>([HazardKind.VolatileOrb, HazardKind.FrostBomb, HazardKind.LightningMark]);
/** Areas that an effect preset draws completely: explosions of the hero, his fire wave and his storm. */
const drawnElsewhere = (w: World, i: number): boolean => {
  const h = w.hazards;
  const kind = h.kind[i];
  return kind === HazardKind.HeroPillar || (kind === HazardKind.FirePatch && h.team[i] === 0 && h.grow[i]! > 0) || (kind === HazardKind.HeroFrostField && h.slot[i] === Slot.Ultimate);
};
const soilOf = (kind: number, team: number): number =>
  kind === HazardKind.FirePatch ? (team === 0 ? Soil.Ember : Soil.Fire) : kind === HazardKind.PoisonPool ? Soil.Poison : kind === HazardKind.HeroFrostField ? Soil.Frost : kind === HazardKind.HeroSanctuary ? Soil.Holy : -1;

export interface WarningColours { danger: readonly Stop[]; amber: readonly Stop[]; fill: number; amberFill: number; seat: number }
/**
 * 'clear' sets blue against yellow, the one pair that every kind of colour vision keeps apart. A danger is a blue field in a
 * yellow line and an affix bomb the other way round; no skill of a hero uses both, or a blue as deep.
 */
export const WARNING_COLOURS: Readonly<Record<GameSettings['warnings'], WarningColours>> = {
  ember: { danger: DANGER, amber: AMBER, fill: 0xcc5c58, amberFill: 0xb8680f, seat: 0x1c0705 },
  clear: {
    danger: [[0, 0x020616, 0], [0.2, 0x0f33a8, 0.55], [0.48, 0xf0b800, 1.7], [0.76, 0xffd83c, 3.6], [1, 0xfff6c0, 8]],
    amber: [[0, 0x020616, 0], [0.2, 0x0f33a8, 0.5], [0.48, 0x3c78ff, 1.5], [0.76, 0x9cc0ff, 3.2], [1, 0xf4f8ff, 7]],
    fill: 0x2450dc, amberFill: 0xd0a000, seat: 0x040a26,
  },
};
const danger = new LiveRamp(DANGER);
const amber = new LiveRamp(AMBER);
const paints = { fill: uniform(new Color()), amberFill: uniform(new Color()), seat: uniform(new Color()) };
function wear(set: WarningColours): void {
  danger.use(set.danger);
  amber.use(set.amber);
  paints.fill.value.setHex(set.fill).multiplyScalar(0.95);
  paints.amberFill.value.setHex(set.amberFill).multiplyScalar(0.9);
  paints.seat.value.setHex(set.seat);
}
wear(WARNING_COLOURS.ember);

const time = U.time as unknown as F;
const NAMES = ['aSpot', 'aSize', 'aState', 'aBox'] as const;
/** x, z, yaw, tone | r, r2, gap, seed | wind-up 0..1, seconds since the blast or -1, strength, thin 0/1 | box centre and half size. */
const spot = attribute('aSpot', 'vec4') as unknown as V4;
const size = attribute('aSize', 'vec4') as unknown as V4;
const state = attribute('aState', 'vec4') as unknown as V4;
const box = attribute('aBox', 'vec4') as unknown as V4;

class Batch {
  readonly mesh: Mesh;
  private readonly geometry: BufferGeometry;
  private readonly rows: InstancedBufferAttribute[];
  n = 0;
  constructor(name: string, private readonly cap: number, order: number, private readonly material: MeshBasicNodeMaterial) {
    this.geometry = cloneGeometry('ground');
    this.rows = NAMES.map((k) => {
      const a = new InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(DynamicDrawUsage) as InstancedBufferAttribute;
      this.geometry.setAttribute(k, a);
      return a;
    });
    this.mesh = new Mesh(this.geometry, material);
    this.mesh.name = name;
    this.mesh.renderOrder = order;
    this.mesh.frustumCulled = false;
    this.show(0);
  }
  add(x: number, z: number, yaw: number, code: number, r: number, r2: number, gap: number, seed: number, wind: number, blast: number, strength: number, thin: number, shape: number): void {
    if (this.n >= this.cap) return;
    const k = this.n++;
    const [a, b, c, d] = this.rows as [InstancedBufferAttribute, InstancedBufferAttribute, InstancedBufferAttribute, InstancedBufferAttribute];
    a.setXYZW(k, x, z, yaw, code);
    b.setXYZW(k, r, r2, gap, seed);
    c.setXYZW(k, wind, blast, strength, thin);
    if (shape === HazardShape.Rect) d.setXYZW(k, 0, r / 2, r2 + MARGIN, r / 2 + MARGIN);
    else if (shape === HazardShape.Cone) {
      const low = Math.min(0, Math.cos(r2)) * r - MARGIN;
      d.setXYZW(k, 0, (r + MARGIN + low) / 2, Math.sin(Math.min(r2, Math.PI / 2)) * r + MARGIN, (r + MARGIN - low) / 2);
    } else {
      const out = r + (gap > 0 ? LANE : MARGIN);
      d.setXYZW(k, 0, 0, out, out);
    }
  }
  private show(n: number): void {
    this.mesh.count = n;
    this.mesh.visible = n > 0;
  }
  flush(): void {
    if (this.n > 0) for (const a of this.rows) a.needsUpdate = true;
    this.show(this.n);
    this.n = 0;
  }
  dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}

/** Local metres of the pixel (x right, y forward), and the world position of the vertex on the ground. */
const plot = (): { m: V2; pos: V3; lies: V2 } => {
  const flat = vec2(positionGeometry.x.mul(box.z).add(box.x), positionGeometry.z.mul(box.w).add(box.y));
  const s = spot.z.sin();
  const c = spot.z.cos();
  const at = vec2(spot.x.add(flat.x.mul(c)).add(flat.y.mul(s)), spot.y.sub(flat.x.mul(s)).add(flat.y.mul(c))) as unknown as V2;
  const pos = vec3(at.x, groundUnder(at).add(0.02), at.y) as unknown as V3;
  return { m: varying(flat) as unknown as V2, pos: lift(pos, LIFT), lies: varying(at) as unknown as V2 };
};
const flat4 = (v: V4): V4 => varying(v) as unknown as V4;

interface Field {
  /** Signed distance to the edge in metres, negative inside. */
  d: F;
  /** 0..1 in the direction the fill grows. */
  along: F;
  /** Runs along the rim, for its broken segments. */
  around: F;
}
const fields: Readonly<Record<number, (m: V2, s: V4) => Field>> = {
  [HazardShape.Circle]: (m, s) => ({ d: m.length().sub(s.x) as F, along: m.length().div(s.x) as F, around: atan(m.x, m.y).div(TAU).mul(3) as F }),
  [HazardShape.Ring]: (m, s) => {
    const len = m.length() as F;
    const a = atan(m.x, m.y).abs() as F;
    const opening = len.mul(s.z.sub(a).clamp(-Math.PI / 2, Math.PI / 2).sin()) as F;
    const band = len.sub(s.x).max(s.y.sub(len)) as F;
    return { d: band.max(mix(-99, opening, ss(0, 0.01, s.z))) as F, along: len.sub(s.y).div(s.x.sub(s.y).max(0.01)) as F, around: a.div(TAU).mul(5) as F };
  },
  [HazardShape.Cone]: (m, s) => {
    const len = m.length() as F;
    const a = atan(m.x, m.y).abs() as F;
    return { d: len.sub(s.x).max(len.mul(a.sub(s.y).clamp(-Math.PI / 2, Math.PI / 2).sin())) as F, along: len.div(s.x) as F, around: len.mul(0.13).add(a.mul(0.5)) as F };
  },
  [HazardShape.Rect]: (m, s) => ({ d: m.x.abs().sub(s.y).max(m.y.negate()).max(m.y.sub(s.x)) as F, along: m.y.div(s.x) as F, around: m.y.mul(0.13).add(m.x.mul(0.05)) as F }),
};

function warningLook(shape: number, m: V2): Look {
  const at = flat4(spot);
  const s = flat4(size);
  const st = flat4(state);
  const { d: exact, along, around } = fields[shape]!(m, s);
  const wind = st.x as F;
  const blast = st.y as F;
  const strength = st.z as F;
  const thin = st.w as F;
  const seed = s.w as F;

  const rough = noise(m.mul(0.23).add(seed) as V2);
  const d = exact.add(rough.a.sub(0.5).mul(0.07)) as F;
  // 9 % of the radius (telegraph-rim-width), but never thinner than two pixels at 720p.
  const span9 = shape === HazardShape.Rect ? s.y.mul(0.13) : shape === HazardShape.Ring ? s.x.sub(s.y).mul(0.12) : s.x.mul(0.05);
  const w = mix(span9.clamp(0.06, 0.16), 0.07, thin) as F;
  const inside = ss(0.03, -0.03, d) as F;
  const pieces = noise(vec2(around.add(time.mul(0.035)), seed) as V2);
  // The line itself is thin and dull; parts of it burn, and those wander round the area.
  const rim = line(d, w.mul(-0.1) as F, w.mul(0.5) as F).mul(ss(0.3, 0.68, pieces.b).mul(0.72).add(0.36)) as F;
  const bleed = d.max(0).div(-0.13).exp().mul(ss(MARGIN, 0.12, d)).mul(inside.oneMinus()) as F;
  const halo = ss(w.mul(-6) as F, 0, d).mul(inside) as F;

  const late = span(wind, 0.8, 1) as F;
  const beat = late.mul(Math.PI * 5).sin().abs().mul(ss(0, 0.05, late)) as F;
  const warns = ss(-0.02, -0.2, blast) as F;
  // A ring on its way is dimmer than its announcement: it crosses the whole picture.
  const travels = thin.mul(ss(0.98, 1, wind)) as F;
  const reached = ss(wind.add(0.05) as F, wind.sub(0.1) as F, along) as F;
  const front = line(along, wind, 0.03).mul(ss(1, 0.9, wind)) as F;
  const wash = noise(vec2(m.x.mul(0.19).add(time.mul(0.03)), m.y.mul(0.19).sub(time.mul(0.045))).add(seed) as V2);
  const mottled = wash.r.mul(0.6).add(wash.b.mul(0.2)).add(0.56) as F;

  // After the blast only the rim cools down. What happens inside belongs to the effect of the attack: the area is half the
  // screen in a boss fight, and two layers of fire in it are a red blot.
  const cool = blast.max(0).div(-0.09).exp().mul(warns.oneMinus()) as F;

  const ripples = along.mul(3).sub(time.mul(3.5)).mul(TAU).sin().mul(0.5).add(0.5).mul(travels).mul(inside) as F;
  const lane = shape === HazardShape.Ring
    ? line(m.length().mul(s.z.sub(atan(m.x, m.y).abs()).clamp(-1.5, 1.5).sin()) as F, 0, 0.035).mul(ss(s.x, s.x.add(0.15) as F, m.length() as F)).mul(ss(s.x.add(LANE) as F, s.x as F, m.length() as F)).mul(ss(0, 0.01, s.z)).mul(0.5) as F
    : null;

  let heat = rim.mul(late.mul(0.1).add(beat.mul(0.16)).add(wind.mul(0.1)).add(0.665).sub(travels.mul(0.22)))
    .add(halo.mul(wind.mul(0.03).add(0.02)))
    .add(bleed.mul(beat.mul(0.12).add(0.15)))
    .add(front.mul(inside).mul(0.1))
    .add(inside.mul(beat).mul(ss(1.05, 0, along).mul(0.32).add(0.03)))
    .add(ripples.mul(0.1))
    .mul(warns)
    .add(rim.mul(cool).mul(0.7)) as F;
  if (lane) heat = heat.add(lane.mul(warns)) as F;
  heat = heat.mul(strength).clamp(0, 1) as F;

  // The same paint stands out twice as much on dark stone as on snow.
  const fill = inside.mul(mix(0.5, 1, U.snow)).mul(mix(0.12, 0.39, reached).add(beat.mul(0.12)).sub(thin.mul(0.24)).max(0)).mul(mottled).mul(warns) as F;
  // Dark seat under the rim: it carries the shape on snow, where a light rim alone would drown.
  const seat = ss(w.mul(3.2) as F, 0, d.add(w.mul(0.5)).abs() as F).mul(warns.mul(0.42).add(cool.mul(0.4))) as F;
  const cover = fill.oneMinus().mul(seat.oneMinus()).oneMinus() as F;
  const bomb = at.w.clamp(0, 1) as F;
  const field = mix(paints.fill.rgb, paints.amberFill.rgb, bomb) as unknown as V3;
  const paint = field.mul(fill).add(paints.seat.rgb.mul(seat).mul(fill.oneMinus())).div(cover.max(1e-3)) as V3;
  return { glow: mix(danger.at(heat), amber.at(heat), bomb) as unknown as V3, paint, alpha: cover.mul(strength) as F };
}

/** Ground that stays: `aSpot.w` = Soil, `aState` = seconds since it went off, seconds left, strength, 1 for cones. */
function soilLook(m: V2, world: V3): Look {
  const kind = varying(spot.w) as unknown as F;
  const s = flat4(size);
  const st = flat4(state);
  const seed = s.w as F;
  const len = m.length() as F;
  const a = atan(m.x, m.y).abs() as F;
  const rough = noise(m.mul(0.17).add(seed) as V2);
  const wedge = len.mul(a.sub(s.y).clamp(-Math.PI / 2, Math.PI / 2).sin()) as F;
  const edge = len.sub(s.x).max(mix(-99, wedge, st.w)) as F;
  // Soft, ragged border that never lies outside the area that hurts.
  const d = edge.add(rough.r.mul(0.55)) as F;
  const area = ss(0.1, -0.35, d) as F;
  const r = len.div(s.x) as F;
  const born = st.x as F;
  const grow = ss(0, 0.35, born) as F;
  const live = grow.mul(st.z) as F;

  const drift = noise(vec2(m.x.mul(0.11).add(time.mul(0.021)), m.y.mul(0.11).sub(time.mul(0.034))).add(seed) as V2);
  const breathe = drift.r.mul(0.8).add(0.45) as F;
  const net = cracks(m.mul(1.25) as V2, seed, drift.r.mul(0.6).add(0.4) as F) as F;
  const is = (k: number): F => ss(0.6, 0.4, kind.sub(k).abs() as F);

  const fresh = born.div(-0.8).exp() as F;
  const flames = ss(0.62, 0.9, noise(vec2(m.x.mul(0.3), m.y.mul(0.3).add(time.mul(0.28))).add(seed) as V2).b).mul(ss(0.35, 0.75, drift.r)) as F;
  const lava = net.mul(breathe).mul(0.62).add(fresh.mul(0.3)).add(flames.mul(0.3)) as F;
  const lavaRim = line(d, -0.12, 0.13).mul(rough.b.mul(0.6).add(0.3)).mul(0.62) as F;
  const fire = danger.at(lava.add(lavaRim).mul(area).mul(live).clamp(0, 1) as F);
  const ember = ramp(lava.mul(0.8).add(fresh.mul(0.15)).mul(area).mul(live).clamp(0, 1) as F, GOLD);

  const bubbles = ss(0.8, 0.95, noise(vec2(m.x.mul(0.55), m.y.mul(0.55)).add(time.mul(0.03)) as V2).b).mul(ss(0.4, 0.7, drift.r)) as F;
  const slick = ss(0.36, 0.8, drift.b.add(rough.r.sub(0.5).mul(0.5)) as F) as F;
  // The bile itself is dull; what warns is the same rim that every danger has.
  const poison = ramp(slick.mul(0.36).add(bubbles.mul(0.3)).mul(area).mul(live) as F, BILE).add(danger.at(line(edge, -0.07, 0.055).mul(rough.b.mul(0.4).add(0.5)).mul(live).mul(0.62) as F)) as V3;

  const veins = cracks(m.mul(0.8) as V2, seed.add(0.4) as F, 0.62) as F;
  const glint = ss(0.86, 0.97, noise(m.mul(0.9).add(seed) as V2).b).mul(ss(0.45, 0.8, drift.b)) as F;
  const frost = ramp(veins.mul(0.3).add(glint.mul(0.55)).add(line(d, -0.1, 0.16).mul(0.24)).add(fresh.mul(0.16)).mul(area).mul(live) as F, FROST);

  const arcs = ss(0.42, 0.56, noise(vec2(atan(m.x, m.y).div(TAU).mul(2).add(time.mul(0.012)), seed) as V2).b) as F;
  const holyRings = line(edge, -0.08, 0.035).add(line(edge, -0.24, 0.02).mul(0.6)).add(line(r, 0.5, 0.012).mul(0.5)).mul(arcs) as F;
  const holy = ramp(holyRings.mul(0.55).add(ss(1, 0.1, r).mul(drift.r).mul(0.22)).mul(ss(0.02, -0.02, edge)).mul(live) as F, GOLD);

  const glow = fire.mul(is(Soil.Fire)).add(poison.mul(is(Soil.Poison))).add(frost.mul(is(Soil.Frost))).add(holy.mul(is(Soil.Holy))).add(ember.mul(is(Soil.Ember))) as V3;
  const crust = is(Soil.Fire).add(is(Soil.Ember)) as F;
  const body = rgb(0x1a100d).mul(crust).add(mix(rgb(0x4a4420), rgb(0x968346), slick).mul(is(Soil.Poison))).add(mix(rgb(0x8fa6b4), rgb(0xd2e2ea), rough.b).mul(is(Soil.Frost))).add(rgb(0x6a5a40).mul(is(Soil.Holy))) as V3;
  const cover = crust.mul(0.86).add(is(Soil.Poison).mul(drift.r.mul(0.3).add(0.42))).add(is(Soil.Frost).mul(rough.r.mul(0.35).add(0.3))).add(is(Soil.Holy).mul(0.08)) as F;
  return { glow, body, alpha: cover.mul(area).mul(live) as F, light: litAt(world) };
}

/** Coffin nails that shoot up in two staggered rows. */
class NailWalls {
  readonly mesh: Mesh;
  private readonly geometry = cloneGeometry('nail');
  private readonly material = new MeshStandardNodeMaterial({ roughness: 0.45, metalness: 0.7 });
  /** Foot x, z, height above the floor, seed | lean x, lean z, heat, size. */
  private readonly foot = new InstancedBufferAttribute(new Float32Array(NAILS_PER_WALL * WALLS * 4), 4).setUsage(DynamicDrawUsage) as InstancedBufferAttribute;
  private readonly form = new InstancedBufferAttribute(new Float32Array(NAILS_PER_WALL * WALLS * 4), 4).setUsage(DynamicDrawUsage) as InstancedBufferAttribute;
  n = 0;

  constructor() {
    this.geometry.setAttribute('aFoot', this.foot);
    this.geometry.setAttribute('aForm', this.form);
    const foot = attribute('aFoot', 'vec4') as unknown as V4;
    const form = attribute('aForm', 'vec4') as unknown as V4;
    const dir = normalize(vec3(form.x, 1, form.y)) as unknown as V3;
    this.material.positionNode = Fn(() => {
      normalLocal.assign(normalize(alignY(normalLocal as unknown as V3, dir)));
      return alignY(positionGeometry.mul(vec3(1.05, 1, 1.05)).mul(form.w) as V3, dir).add(vec3(foot.x, foot.z.add(groundUnder(foot.xy as V2)), foot.y));
    })();
    this.material.maskNode = groundHolds(varying(foot.xy) as unknown as V2).greaterThan(0.5);
    const y = varying(positionGeometry.y) as unknown as F;
    this.material.colorNode = rgb(0x5c564e);
    this.material.emissiveNode = ramp(ss(0.55, 0, y).mul(varying(form.z) as unknown as F) as F, DANGER);
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.name = 'nail walls';
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.show(0);
  }
  add(x: number, z: number, yaw: number, length: number, half: number, age: number, left: number): void {
    const s = Math.sin(yaw);
    const c = Math.cos(yaw);
    const count = Math.min(NAILS_PER_WALL, Math.max(4, Math.round(length / 0.22)));
    for (let k = 0; k < count && this.n < NAILS_PER_WALL * WALLS; k++) {
      const seed = Math.abs(Math.sin(k * 12.9898 + x * 3.1) * 43758.5453) % 1;
      const along = ((k + 0.5) / count) * length;
      const side = (k % 2 ? 1 : -1) * half * (0.35 + seed * 0.4);
      const up = Math.min(1, Math.max(0, (age - seed * 0.05) / 0.09));
      const down = Math.min(1, Math.max(0, 1 - left / 0.3));
      const rise = up * (1 + 0.25 * Math.sin(up * Math.PI)) - down * down;
      const tall = 1.55 + seed * 0.75;
      this.foot.setXYZW(this.n, x + s * along + c * side, z + c * along - s * side, (rise - 1) * tall - 0.1, seed);
      this.form.setXYZW(this.n, c * (k % 2 ? 0.16 : -0.16) + (seed - 0.5) * 0.12, -s * (k % 2 ? 0.16 : -0.16) + (seed - 0.5) * 0.12, 0.28 + 0.6 * Math.exp(-age * 5), tall);
      this.n++;
    }
  }
  private show(n: number): void {
    this.mesh.count = n;
    this.mesh.visible = n > 0;
  }
  flush(): void {
    if (this.n > 0) this.foot.needsUpdate = this.form.needsUpdate = true;
    this.show(this.n);
    this.n = 0;
  }
  dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}

interface Ghost { age: number; shape: number; x: number; z: number; yaw: number; r: number; r2: number; gap: number; tone: number; thin: number }
/** The toll of the bell, and the ring at the feet of an elite: thin lines round a hint of a field. */
const isThin = (kind: number, shape: number): number => (shape === HazardShape.Ring || kind === HazardKind.RingRed ? 1 : 0);

export function createTelegraphs(stage: Stage): Telegraphs {
  const group = new Group();
  group.name = 'telegraphs';
  const [{ warnings, soil }, free] = owned(() => {
    const { m, pos, lies } = plot();
    return {
      warnings: [HazardShape.Circle, HazardShape.Ring, HazardShape.Cone, HazardShape.Rect].map((shape) => new Batch(`warning ${shape}`, WARNINGS, Order.telegraph + 1, blended(warningLook(shape, m), pos, null, lies, true))),
      soil: new Batch('burning ground', CAP.hazards, Order.telegraph, blended(soilLook(m, pos), pos, null, lies, true)),
    };
  });
  const nails = new NailWalls();
  group.add(soil.mesh, ...warnings.map((b) => b.mesh), nails.mesh);
  stage.layers.fx.add(group);

  const ghosts: Ghost[] = Array.from({ length: GHOSTS }, () => ({ age: AFTER, shape: 0, x: 0, z: 0, yaw: 0, r: 1, r2: 0, gap: 0, tone: 0, thin: 0 }));
  let next = 0;
  const seedOf = (x: number, z: number): number => Math.abs(Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 1;

  /** Remembers the shape of every area that went off this frame: the sim frees most of them at once. */
  const catchBlasts = (w: World): void => {
    const h = w.hazards;
    for (let k = 0; k < w.events.count; k++) {
      const e = w.events.items[k]!;
      if (e.type !== Ev.HazardFire || h.team[e.a] !== 1 || e.b === HazardKind.WardWall) continue;
      const g = ghosts[next]!;
      next = (next + 1) % GHOSTS;
      g.age = 0;
      g.shape = h.shape[e.a]!;
      g.x = e.x;
      g.z = e.z;
      g.yaw = h.yaw[e.a]!;
      g.r = e.v;
      g.r2 = h.r2[e.a]!;
      g.gap = h.gap[e.a]!;
      g.tone = AFFIX_BOMB.has(e.b) ? Tone.Amber : Tone.Danger;
      g.thin = isThin(e.b, g.shape);
    }
  };

  return {
    setColours(set) {
      wear(WARNING_COLOURS[set]);
    },
    update(w, dt) {
      const h = w.hazards;
      catchBlasts(w);
      for (let i = 0; h.used > 0 && i < h.cap; i++) {
        if (!h.active[i] || drawnElsewhere(w, i)) continue;
        const kind = h.kind[i]!;
        const shape = h.shape[i]!;
        const team = h.team[i]!;
        const seed = seedOf(h.x[i]!, h.z[i]!);
        const t = h.t[i]!;
        const windup = h.windup[i]!;
        if (!h.fired[i]) {
          if (team === 1) {
            const tone = AFFIX_BOMB.has(kind) ? Tone.Amber : Tone.Danger;
            warnings[shape]!.add(h.x[i]!, h.z[i]!, h.yaw[i]!, tone, h.r[i]!, h.r2[i]!, h.gap[i]!, seed, windup > 0 ? Math.min(1, t / windup) : 1, -1, Math.min(1, t / 0.08), isThin(kind, shape), shape);
          }
          continue;
        }
        const age = t - windup;
        const left = windup + h.dur[i]! - t;
        if (kind === HazardKind.WardWall) {
          nails.add(h.x[i]!, h.z[i]!, h.yaw[i]!, h.r[i]!, h.r2[i]!, age, left);
          continue;
        }
        const what = soilOf(kind, team);
        const fade = Math.min(1, Math.max(0, left / FADE));
        if (what >= 0) soil.add(h.x[i]!, h.z[i]!, h.yaw[i]!, what, h.r[i]!, h.r2[i]!, 0, seed, age, left, fade, shape === HazardShape.Cone ? 1 : 0, shape);
        else if (team === 1) warnings[shape]!.add(h.x[i]!, h.z[i]!, h.yaw[i]!, Tone.Danger, h.r[i]!, h.r2[i]!, h.gap[i]!, seed, 1, -1, Math.min(1, left / 0.15), 1, shape);
      }
      for (const g of ghosts) {
        if (g.age >= AFTER) continue;
        warnings[g.shape]!.add(g.x, g.z, g.yaw, g.tone, g.r, g.r2, g.gap, seedOf(g.x, g.z), 1, g.age, Math.min(1, ((AFTER - g.age) / AFTER) * 2.5), g.thin, g.shape);
        g.age += dt;
      }
      for (const b of warnings) b.flush();
      soil.flush();
      nails.flush();
    },
    dispose() {
      for (const b of warnings) b.dispose();
      soil.dispose();
      nails.dispose();
      free();
      group.removeFromParent();
    },
  };
}
