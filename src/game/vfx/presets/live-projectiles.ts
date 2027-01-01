import { DynamicDrawUsage, Group, InstancedBufferAttribute, Mesh, MeshStandardNodeMaterial, type BufferGeometry } from 'three/webgpu';
import { attribute, cameraPosition, cross, Fn, mix, normalize, normalLocal, positionGeometry, uv, varying, vec2, vec3 } from 'three/tsl';
import { CAP } from '../../core/constants';
import { ProjectileKind } from '../../core/ids';
import { LOOKS } from '../../core/looks';
import { U } from '../../render/uniforms';
import type { World } from '../../sim/world';
import { E } from '../particles';
import { alignY, blended, cloneGeometry, DANGER, emit, FROST, GOLD, line, noise, Order, ramp, rgb, sq, ss, TAU, type F, type V2, type V3, type V4 } from '../shared';
import { icy } from './looks';

/** What a missile looks like. `len` and `wide` of the glow trail in metres, `orb` size of a round head, `body` size of the solid head. */
interface Shot { len: number; wide: number; orb: number; body: number; thin: number; heat: number; tone: 0 | 1 | 2 }
const SHOTS: Readonly<Record<number, Shot>> = {
  [ProjectileKind.WaxOrb]: { len: 1.5, wide: 0.42, orb: 0.62, body: 0, thin: 1, heat: 0.95, tone: 0 },
  [ProjectileKind.BoneSpear]: { len: 1.9, wide: 0.2, orb: 0.26, body: 1.9, thin: 0.045, heat: 0.62, tone: 0 },
  [ProjectileKind.FrostShard]: { len: 1.9, wide: 0.3, orb: 0.34, body: 0.8, thin: 0.14, heat: 0.9, tone: 2 },
  [ProjectileKind.HolyLance]: { len: 2.6, wide: 0.5, orb: 0.5, body: 0, thin: 1, heat: 1, tone: 1 },
  [ProjectileKind.Ember]: { len: 1, wide: 0.24, orb: 0.34, body: 0, thin: 1, heat: 0.85, tone: 1 },
  [ProjectileKind.BossOrb]: { len: 1.2, wide: 0.9, orb: 1.35, body: 0, thin: 1, heat: 0.95, tone: 0 },
  [ProjectileKind.FrostOrb]: { len: 1.7, wide: 1, orb: 2.1, body: 0.9, thin: 0.2, heat: 0.86, tone: 2 },
};
const HEIGHT = 1.1;
/** Whose solid body it is: the plain spike, the splinter of the bolt, the star. */
const Body = { Spike: 0, Splinter: 1, Star: 2 } as const;

const camera = cameraPosition as unknown as V3;
const tone = (h: F, k: F): V3 => mix(mix(ramp(h, DANGER), ramp(h, GOLD), k.clamp(0, 1)), ramp(h, FROST), k.sub(1).clamp(0, 1)) as unknown as V3;

/** Turned about its own axis Y. */
const turned = (p: V3, a: F): V3 => vec3(p.x.mul(a.cos()).add(p.z.mul(a.sin())), p.y, p.z.mul(a.cos()).sub(p.x.mul(a.sin()))) as unknown as V3;

class Layer {
  readonly mesh: Mesh;
  private readonly geometry: BufferGeometry;
  constructor(source: 'card' | 'spike' | 'splinter' | 'star', name: string, order: number, attributes: Readonly<Record<string, InstancedBufferAttribute>>, readonly material: Mesh['material']) {
    this.geometry = cloneGeometry(source);
    for (const [k, a] of Object.entries(attributes)) this.geometry.setAttribute(k, a);
    this.mesh = new Mesh(this.geometry, material);
    this.mesh.name = name;
    this.mesh.count = 0;
    this.mesh.renderOrder = order;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }
  show(n: number): void {
    this.mesh.count = n;
    this.mesh.visible = n > 0;
  }
  dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    (this.material as MeshStandardNodeMaterial).dispose();
  }
}

export interface LiveView {
  readonly object: Group;
  sync(w: World, dt: number): void;
  warm(on: boolean): void;
  dispose(): void;
}

/**
 * Missiles in flight: a glowing trail, a round head and, for spears and ice, a solid body. Three draws for all of them, and one more for each of the two kinds of ice.
 * The sim runs at 60 Hz, so positions are advanced by velocity between two steps.
 */
export function createProjectileView(): LiveView {
  const n = CAP.projectiles;
  const attr = (): InstancedBufferAttribute => new InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(DynamicDrawUsage) as InstancedBufferAttribute;
  /** xyz + seed; unit direction xyz + heat; len, wide, orb, tone; body, thin, whose body, fade-in. */
  const [aAt, aDir, aSize, aBody] = [attr(), attr(), attr(), attr()];
  const all = { aAt, aDir, aSize, aBody };
  const at = attribute('aAt', 'vec4') as unknown as V4;
  const dir = attribute('aDir', 'vec4') as unknown as V4;
  const size = attribute('aSize', 'vec4') as unknown as V4;
  const own = attribute('aBody', 'vec4') as unknown as V4;
  const t = U.time as unknown as F;
  const flat = (v: F): F => varying(v) as unknown as F;
  /** 1 for the missiles with this body, 0 for the others: every layer runs over all of them. */
  const has = (body: number): F => ss(0.6, 0.4, own.z.sub(body).abs() as F);

  const trail = new Layer('card', 'shot trails', Order.light, all, (() => {
    const back = uv().y as unknown as F;
    const x = uv().x.sub(0.5).mul(2) as F;
    const p = at.xyz.sub(dir.xyz.mul(positionGeometry.y.mul(size.x).mul(own.w))) as V3;
    const side = normalize(cross(dir.xyz, camera.sub(p)));
    const heat = flat(dir.w);
    const seed = flat(at.w);
    const n1 = noise(vec2(x.mul(0.22).add(seed.mul(7)), back.mul(0.6).add(t.mul(2.2))) as V2).b;
    const taper = back.oneMinus();
    const d = x.abs().add(back.mul(0.45)).add(n1.sub(0.5).mul(back).mul(1.1)) as F;
    const h = line(d, 0, 0.2).mul(0.85).add(ss(0.95, 0, d).mul(0.4)).mul(taper.pow(1.4)).mul(heat) as F;
    return blended({ glow: tone(h.clamp(0, 1) as F, flat(size.w)), body: rgb(0x2a2422), alpha: ss(1, 0.3, d).mul(taper).mul(0.3) as F }, p.add(side.mul(positionGeometry.x.sub(0.5).mul(size.y))) as V3);
  })());

  const head = new Layer('card', 'shot heads', Order.light + 1, all, (() => {
    const c = at.xyz as V3;
    const to = normalize(camera.sub(c));
    const right = normalize(cross(vec3(0, 1, 0), to));
    const up = cross(to, right);
    const q = uv().sub(0.5).mul(2) as V2;
    const p = c.add(right.mul(positionGeometry.x.sub(0.5).mul(size.z))).add(up.mul(positionGeometry.y.sub(0.5).mul(size.z))) as V3;
    const seed = flat(at.w);
    const heat = flat(dir.w);
    const boil = noise(q.mul(0.24).add(vec2(seed.mul(3), t.mul(-0.5))) as V2);
    const r = q.length() as F;
    const d = r.add(boil.b.sub(0.5).mul(0.4)) as F;
    // Hollow heads (the star) keep a dark heart; the others are hottest inside.
    const hollow = ss(1.8, 2.05, flat(size.z)) as F;
    // Cold air round the blades of the star, and a dark heart behind them. No line in it: an outline makes lightning of it.
    const ice = flat(has(Body.Star));
    const cold = sq(ss(1, 0.25, d)).mul(0.38).add(ss(0.75, 0.3, d).mul(0.18)) as F;
    const full = ss(0.8, 0.1, d).add(sq(ss(1, 0.2, r)).mul(0.3)) as F;
    const shell = line(d, 0.46, 0.028).mul(ss(0.25, 0.8, boil.r).mul(0.62).add(0.12)).add(line(r, 0.32, 0.03).mul(ss(0.45, 0.8, boil.b)).mul(0.45)).add(sq(ss(1, 0.4, r)).mul(0.16)) as F;
    const h = mix(mix(full, shell, hollow), cold, ice).mul(heat).clamp(0, 1) as F;
    return blended({ glow: tone(h, flat(size.w)), body: rgb(0x0e1018), alpha: mix(ss(0.6, 0.2, d).mul(0.5), ss(0.5, 0.36, r).mul(0.82), hollow.max(ice)) as F }, p);
  })());

  const solid = new Layer('spike', 'shot bodies', 0, all, (() => {
    const m = new MeshStandardNodeMaterial({ roughness: 0.4 });
    const shape = vec3(own.y, 1, own.y).mul(own.x).mul(has(Body.Spike));
    const p = positionGeometry.sub(vec3(0, 0.5, 0));
    m.positionNode = Fn(() => {
      normalLocal.assign(normalize(alignY(normalLocal.mul(vec3(1, own.y, 1)) as V3, dir.xyz as V3)));
      return alignY(p.mul(shape) as V3, dir.xyz as V3).add(at.xyz);
    })();
    const frost = flat(size.w).sub(1).clamp(0, 1);
    const tip = varying(positionGeometry.y) as unknown as F;
    // Dark at the tail, bright at the tip: the shard has to stand out from snow as well as from stone.
    m.colorNode = mix(rgb(0x8d8468), mix(rgb(0x24485f), rgb(0xa9cfe6), tip.clamp(0, 1)), frost);
    m.emissiveNode = mix(ramp(ss(0.4, 1, tip).mul(0.45) as F, DANGER), ramp(tip.clamp(0, 1).mul(0.42).add(0.08) as F, FROST), frost);
    return m;
  })());

  const plain = { color: rgb(0xa9cfe6), emissive: rgb(0x000000), roughness: 0.2 };
  const splinter = new Layer('splinter', 'shot splinters', 0, all, (() => {
    const m = new MeshStandardNodeMaterial();
    const spin = at.w.mul(TAU).add(t.mul(9)) as F;
    m.positionNode = Fn(() => {
      normalLocal.assign(normalize(alignY(turned(normalLocal.mul(vec3(1, own.y, 1)) as V3, spin), dir.xyz as V3)));
      return alignY(turned(positionGeometry.mul(vec3(own.y, 1, own.y).mul(own.x).mul(has(Body.Splinter))) as V3, spin), dir.xyz as V3).add(at.xyz);
    })();
    const p = varying(positionGeometry.add(vec3(0, 0.5, 0))) as unknown as V3;
    const skin = icy(p, flat(at.w), ramp(p.y.clamp(0, 1).pow(3).mul(0.5) as F, FROST), plain);
    return Object.assign(m, { colorNode: skin.color, emissiveNode: skin.emissive, roughnessNode: skin.roughness });
  })());

  const star = new Layer('star', 'shot stars', 0, all, (() => {
    const m = new MeshStandardNodeMaterial();
    const spin = at.w.mul(TAU).add(t.mul(3.2)) as F;
    const lean = normalize(vec3(0.35, 1, -0.2)) as unknown as V3;
    m.positionNode = Fn(() => {
      normalLocal.assign(normalize(alignY(turned(normalLocal as unknown as V3, spin), lean)));
      return alignY(turned(positionGeometry.mul(own.x.mul(has(Body.Star))) as V3, spin), lean).add(at.xyz);
    })();
    const g = varying(positionGeometry) as unknown as V3;
    const up = g.length().clamp(0, 1) as F;
    const skin = icy(vec3(g.x, up, g.z) as unknown as V3, flat(at.w), ramp(up.pow(2).mul(0.45) as F, FROST), plain);
    return Object.assign(m, { colorNode: skin.color, emissiveNode: skin.emissive, roughnessNode: skin.roughness });
  })());

  const layers = [trail, head, solid, splinter, star];
  const object = new Group();
  object.name = 'projectiles';
  for (const l of layers) object.add(l.mesh);
  /** How many missiles the layer of each `Body` has to run over. */
  const last = [0, 0, 0];
  let tick = -1;
  let ahead = 0;
  let debt = 0;
  return {
    object,
    sync(w, dt) {
      const p = w.projectiles;
      ahead = w.tick === tick ? Math.min(1 / 60, ahead + dt) : 0;
      tick = w.tick;
      debt = Math.min(3, debt + dt * 45);
      const puff = debt >= 1;
      if (puff) debt--;
      let k = 0;
      last.fill(0);
      if (p.used > 0) {
        for (let i = 0; i < p.cap; i++) {
          if (!p.active[i]) continue;
          const s = SHOTS[p.kind[i]!]!;
          const v = Math.hypot(p.vx[i]!, p.vz[i]!) || 1;
          const dx = p.vx[i]! / v;
          const dz = p.vz[i]! / v;
          // vy is the fall of lobbed shots; the head follows the real path.
          const dy = p.vy[i]! / v;
          const x = p.x[i]! + p.vx[i]! * ahead;
          const y = (p.y[i]! || HEIGHT) + p.vy[i]! * ahead;
          const z = p.z[i]! + p.vz[i]! * ahead;
          const grow = p.kind[i] === ProjectileKind.FrostOrb ? p.radius[i]! / 1.5 : 1;
          const age = p.maxLife[i]! - p.life[i]!;
          aAt.setXYZW(k, x, y, z, (i * 0.618) % 1);
          aDir.setXYZW(k, dx, dy, dz, s.heat);
          aSize.setXYZW(k, s.len, s.wide * grow, s.orb * grow, s.tone);
          const body = p.kind[i] === ProjectileKind.FrostShard && LOOKS.bolt ? Body.Splinter : p.kind[i] === ProjectileKind.FrostOrb && LOOKS.star ? Body.Star : Body.Spike;
          aBody.setXYZW(k, s.body * grow, s.thin, body, Math.min(1, age * v / s.len));
          if (s.body > 0) last[body] = k + 1;
          k++;
          if (!puff) continue;
          if (s.tone === 0) emit(E.dangerEmber, x, y, z, 1, -dx, 0.3, -dz, s.orb > 1 ? 1.3 : 0.7);
          else if (s.tone === 1) emit(E.holyMote, x, y, z, 1, -dx, 0.3, -dz, 0.8);
          else {
            emit(E.frostMote, x, y, z, 1, -dx, 0.2, -dz, s.orb > 1 ? 1.4 : 0.8);
            if (s.orb > 1) emit(E.mist, x, 0.4, z, 1, -dx, 0.1, -dz, 0.9);
          }
        }
      }
      if (k > 0) for (const a of [aAt, aDir, aSize, aBody]) a.needsUpdate = true;
      trail.show(k);
      head.show(k);
      solid.show(last[Body.Spike]!);
      splinter.show(last[Body.Splinter]!);
      star.show(last[Body.Star]!);
    },
    warm(on) {
      for (const l of layers) l.show(on ? 1 : 0);
    },
    dispose() {
      for (const l of layers) l.dispose();
      object.removeFromParent();
    },
  };
}
