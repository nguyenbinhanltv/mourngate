import { DynamicDrawUsage, Group, InstancedBufferAttribute, Mesh, MeshStandardNodeMaterial } from 'three/webgpu';
import { attribute, cameraPosition, cross, float, Fn, instanceIndex, mix, normalize, normalLocal, positionGeometry, uv, varying, vec2, vec3 } from 'three/tsl';
import { CAP } from '../../core/constants';
import { Life, Status } from '../../core/ids';
import { look, U } from '../../render/uniforms';
import { ENEMIES } from '../../sim/tuning';
import { E } from '../particles';
import { alignY, blended, cloneGeometry, emit, FROST, GOLD, line, noise, Order, ramp, rgb, rnd, ss, TAU, UMBRA, type F, type V2, type V3, type V4 } from '../shared';
import type { LiveView } from './live-projectiles';
import { icy } from './looks';

const SPIKES = 15;
/** So many of them are tall, and the rest is a crust of small ones at the feet. */
const TALL = 7;
const SPRITES = 48;
const FROZEN = 28;
/** Sprite kinds: flames of a burning body, halo of a stunned one, skin of a warded one. */
const Kind = { Burn: 0, Stun: 1, Ward: 2 } as const;

/**
 * States of enemies as cheap sprites: one card per burning, stunned or warded body and a cluster of ice around a frozen one.
 * Two draws for the whole crowd.
 */
export function createAfflictions(): LiveView {
  const t = U.time as unknown as F;
  const attr = (n: number): InstancedBufferAttribute => new InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(DynamicDrawUsage) as InstancedBufferAttribute;
  /** Foot xyz + kind; width, height, strength, seed. */
  const aFoot = attr(SPRITES);
  const aForm = attr(SPRITES);
  /** Foot xyz + strength; radius, height, seed: one row per spike. */
  const iFoot = attr(FROZEN * SPIKES);
  const iForm = attr(FROZEN * SPIKES);

  const cards = cloneGeometry('card');
  cards.setAttribute('aFoot', aFoot);
  cards.setAttribute('aForm', aForm);
  const foot = attribute('aFoot', 'vec4') as unknown as V4;
  const form = attribute('aForm', 'vec4') as unknown as V4;
  const spriteMaterial = (() => {
    const kind = varying(foot.w) as unknown as F;
    const strength = varying(form.z) as unknown as F;
    const seed = varying(form.w) as unknown as F;
    const eye = cameraPosition as unknown as V3;
    const to = normalize(eye.sub(foot.xyz));
    const right = normalize(cross(vec3(0, 1, 0), to));
    // Halfway between upright and facing the camera: flames keep their height when seen from above.
    const up = normalize(cross(to, right).add(vec3(0, 1, 0)));
    // Pulled in front of the body, or the flesh would hide the flames.
    const p = foot.xyz.add(right.mul(positionGeometry.x.sub(0.5).mul(form.x))).add(up.mul(positionGeometry.y.mul(form.y))).add(to.mul(0.7)) as V3;
    const x = uv().x.sub(0.5).mul(2) as F;
    const y = uv().y as unknown as F;
    const n = noise(vec2(x.mul(0.22).add(seed.mul(5)), y.mul(0.42).sub(t.mul(0.85))) as V2);
    const m = noise(vec2(x.mul(0.5).add(seed.mul(3)), y.mul(0.9).sub(t.mul(1.5))) as V2);
    const isStun = ss(0.4, 0.6, kind).mul(ss(1.6, 1.4, kind)) as F;
    const isWard = ss(1.4, 1.6, kind) as F;
    const isBurn = ss(0.6, 0.4, kind) as F;
    const torn = look('burning');
    // Nothing of it reaches the sides or the foot of the card, which would cut it off straight.
    const inside = ss(0.9, 0.35, x.abs() as F).mul(ss(0.06, 0.42, y)) as F;
    const flame = mix(
      ss(0.1, 0.75, n.b.mul(0.6).add(m.r.mul(0.55)).sub(y.mul(0.85)).sub(x.abs().mul(0.55)).add(0.12) as F).mul(ss(0, 0.12, y)).mul(0.62),
      ss(0.2, 0.8, n.b.mul(0.55).add(m.r.mul(0.7)).sub(y.mul(0.7)).sub(x.abs().mul(0.75)).add(0.1) as F).mul(inside).mul(0.46),
      torn,
    ) as F;
    const top = vec2(x, y.sub(0.88).mul(5)).length() as F;
    const spin = x.atan(y.sub(0.88).mul(5)).div(TAU).add(t.mul(0.6)).mul(3).fract();
    const halo = line(top, 0.6, 0.06).mul(ss(0.15, 0.5, spin)).mul(0.62) as F;
    const oval = vec2(x, y.sub(0.5).mul(2)).length() as F;
    const skin = line(oval, 0.9, 0.028).mul(m.b.mul(1.1).sub(0.1).max(0)).add(ss(0.72, 0.95, n.b).mul(ss(0.6, 0.92, oval)).mul(ss(0.98, 0.92, oval)).mul(0.4)).mul(0.5) as F;
    const glow = ramp(flame.mul(isBurn).add(halo.mul(isStun)).mul(strength) as F, GOLD).add(ramp(skin.mul(isWard).mul(strength) as F, UMBRA)) as V3;
    return blended({ glow, body: rgb(0x2c2420), alpha: ss(0.25, 0.6, n.r.sub(y.mul(0.35)).sub(x.abs().mul(0.3)) as F).mul(ss(1, 0.6, y)).mul(ss(0, 0.2, y)).mul(mix(float(1), inside, torn)).mul(isBurn).mul(strength).mul(0.3) as F }, p);
  })();
  const sprites = new Mesh(cards, spriteMaterial);
  sprites.renderOrder = Order.light;

  const ice = cloneGeometry('spike');
  ice.setAttribute('iFoot', iFoot);
  ice.setAttribute('iForm', iForm);
  const iceMaterial = new MeshStandardNodeMaterial();
  {
    const f = attribute('iFoot', 'vec4') as unknown as V4;
    const g = attribute('iForm', 'vec4') as unknown as V4;
    const i = instanceIndex.toFloat() as unknown as F;
    const k = i.mod(SPIKES) as F;
    const on = look('ice');
    const own = k.add(g.z.mul(37)) as F;
    const a = mix(k.div(6).add(g.z).mul(TAU), k.mul(2.4).add(g.z.mul(TAU)).add(rnd(own, 3).mul(0.5)), on) as F;
    const small = ss(TALL - 0.6, TALL - 0.4, k) as F;
    // The tall ones stand behind the body and frame it: in front they would hide who it is.
    const eye = normalize((cameraPosition as unknown as V3).xz.sub(f.xz)) as unknown as V2;
    const behind = vec2(a.sin(), a.cos()).dot(eye).mul(-0.5).add(0.5) as F;
    const out = mix(float(0.34), mix(rnd(own, 4).mul(0.24).add(0.14), rnd(own, 4).mul(0.35).add(0.3), small), on) as F;
    const lean = vec3(a.sin().mul(out), 1, a.cos().mul(out)).normalize() as unknown as V3;
    const tall = g.y.mul(mix(
      rnd(own, 2).mul(0.45).add(0.42).mul(ss(5.6, 5.4, k)),
      mix(mix(float(0.34), float(0.9), behind).mul(rnd(own, 2).mul(0.4).add(0.72)), rnd(own, 2).mul(0.14).add(0.15), small),
      on,
    )).mul(f.w);
    const wide = g.x.mul(mix(ss(5.6, 5.4, k).mul(0.42), mix(rnd(own, 5).mul(0.14).add(0.3), rnd(own, 5).mul(0.1).add(0.22), small), on));
    const away = g.x.mul(mix(float(0.82), mix(rnd(own, 6).mul(0.16).add(0.72), rnd(own, 6).mul(0.22).add(0.86), small), on));
    iceMaterial.positionNode = Fn(() => {
      normalLocal.assign(normalize(alignY(normalLocal.mul(vec3(tall, wide, tall)) as V3, lean)));
      return alignY(positionGeometry.mul(vec3(wide, tall, wide)) as V3, lean).add(f.xyz).add(vec3(a.sin().mul(away), 0, a.cos().mul(away)));
    })();
    const p = varying(positionGeometry) as unknown as V3;
    const skin = icy(p, varying(own) as unknown as F, null, {
      color: mix(rgb(0x6f9cb8), rgb(0xd6ecf6), p.y.clamp(0, 1)) as unknown as V3, emissive: ramp(p.y.clamp(0, 1).mul(0.2).add(0.08) as F, FROST), roughness: 0.16,
    });
    iceMaterial.colorNode = skin.color;
    iceMaterial.emissiveNode = skin.emissive!;
    iceMaterial.roughnessNode = skin.roughness as F;
  }
  const clusters = new Mesh(ice, iceMaterial);
  const object = new Group();
  object.name = 'afflictions';
  for (const m of [sprites, clusters]) {
    m.frustumCulled = false;
    m.visible = false;
    m.count = 0;
    object.add(m);
  }
  sprites.name = 'affliction sprites';
  clusters.name = 'frozen';
  clusters.castShadow = true;

  const show = (m: Mesh, n: number): void => {
    m.count = n;
    m.visible = n > 0;
  };
  /** Smooth per-enemy strength of the ice, so clusters grow and crack away instead of popping. */
  const grown = new Float32Array(CAP.enemies);
  const born = new Uint32Array(CAP.enemies);
  let debt = 0;
  let cursor = 0;
  return {
    object,
    sync(w, dt) {
      const e = w.enemies;
      let n = 0;
      let c = 0;
      const put = (kind: number, x: number, y: number, z: number, wide: number, tall: number, strength: number, seed: number): void => {
        if (n >= SPRITES) return;
        aFoot.setXYZW(n, x, y, z, kind);
        aForm.setXYZW(n, wide, tall, strength, seed);
        n++;
      };
      debt = Math.min(4, debt + dt * 26);
      if (e.used > 0) {
        for (let i = 0; i < e.cap; i++) {
          if (e.life[i] !== Life.Alive) {
            grown[i] = 0;
            continue;
          }
          if (born[i] !== e.type[i]! + 1) {
            born[i] = e.type[i]! + 1;
            grown[i] = 0;
          }
          const s = e.status[i]!;
          const want = s & Status.Frozen ? 1 : 0;
          grown[i] = want ? Math.min(1, grown[i]! + dt * 9) : Math.max(0, grown[i]! - dt * 7);
          if (grown[i]! <= 0 && !(s & (Status.Burn | Status.Stun | Status.Warded))) continue;
          const def = ENEMIES[e.type[i]!]!;
          const size = e.scale[i]!;
          const r = e.radius[i]!;
          const tall = def.height * size;
          const x = e.x[i]!;
          const y = e.y[i]!;
          const z = e.z[i]!;
          if (grown[i]! > 0 && c < FROZEN) {
            for (let k = 0; k < SPIKES; k++) {
              iFoot.setXYZW(c * SPIKES + k, x, y, z, grown[i]!);
              iForm.setXYZW(c * SPIKES + k, r, tall, e.seed[i]!, 0);
            }
            c++;
          }
          if (s & Status.Burn) put(Kind.Burn, x, y, z, r * 3.6, tall * 1.05, 1, e.seed[i]!);
          if (s & Status.Stun) put(Kind.Stun, x, y + tall * 0.28, z, r * 1.7 + 0.25, tall, 1, e.seed[i]!);
          if (s & Status.Warded) put(Kind.Ward, x, y - 0.1, z, r * 4 + 0.4, tall * 1.25, 1, e.seed[i]!);
        }
      }
      // Embers from one burning body after the other: constant cost for any number of them.
      for (; debt >= 1; debt--) {
        if (n === 0) continue;
        cursor = (cursor + 1) % n;
        if (aFoot.getW(cursor) === Kind.Burn) emit(E.ember, aFoot.getX(cursor), aFoot.getY(cursor) + aForm.getY(cursor) * 0.4, aFoot.getZ(cursor), 1, 0, 1, 0, 0.9);
      }
      if (n > 0) aFoot.needsUpdate = aForm.needsUpdate = true;
      if (c > 0) iFoot.needsUpdate = iForm.needsUpdate = true;
      show(sprites, n);
      show(clusters, c * SPIKES);
    },
    warm(on) {
      show(sprites, on ? 1 : 0);
      show(clusters, on ? 1 : 0);
    },
    dispose() {
      object.removeFromParent();
      cards.dispose();
      ice.dispose();
      spriteMaterial.dispose();
      iceMaterial.dispose();
    },
  };
}
