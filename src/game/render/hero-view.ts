import {
  AdditiveBlending, AnimationClip, AnimationMixer, Color, DynamicDrawUsage, InstancedBufferAttribute, LightingNode, Matrix4, Mesh, MeshBasicNodeMaterial, MeshStandardNodeMaterial,
  Quaternion, SphereGeometry, Vector3,
  type AnimationAction, type Bone, type DataTexture, type InstancedBufferGeometry, type MeshStandardMaterial, type Node, type NodeBuilder, type Object3D, type SkinnedMesh,
} from 'three/webgpu';
import { Fn, attribute, float, instanceIndex, int, mix, mrt, normalLocal, normalize, normalWorld, positionGeometry, positionLocal, reflectVector, smoothstep, texture, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import { Anim, ANIM_COUNT, ClassId, DamageType, HeroState } from '../core/ids';
import { angleDelta, clamp, clamp01, damp, lerp, lerpAngle } from '../core/math';
import { SKILLS } from '../sim/tuning';
import type { HeroSim, World } from '../sim/world';
import { DEFAULT_WEAPON, type ActorAssets, type CharacterAsset, type ClipInfo, type WeaponAsset } from './character-loader';
import { applyRows, bodyNoise, boneRows, boneTexture, copyNormalMap, flashCurve, fresnel, instancedFrom, limited, stridePhase, surfaceBrightness, surfaceOf, warpStrike, writeRows } from './crowd';
import { HERO_ORDER, Silhouette } from './silhouette';
import { NOISE, U } from './uniforms';
import { WeaponTrail, type TrailLook } from './weapon-trail';

type F = Node<'float'>;
type V3 = Node<'vec3'>;
type V4 = Node<'vec4'>;

/* ------------------------------------------------------------------------------------------------------ equipment */

/** How a base recolours its region of the body: cloth and metal keep their light and dark, the hue moves. */
interface GearLook {
  cloth: number;
  metal: number;
  /** 0 keeps the authored colours. */
  amount: number;
  glow: number;
  glowPower: number;
}
const look = (cloth: number, metal: number, amount: number, glow = 0, glowPower = 0): GearLook => ({ cloth, metal, amount, glow, glowPower });
const PLAIN = look(0xffffff, 0xffffff, 0);
export const GEAR_LOOKS: Readonly<Record<string, GearLook>> = {
  greathelm: PLAIN,
  hood_votive: look(0xb99a5e, 0xb08a4a, 0.6, 0xffb060, 0.25),
  crown_nails: look(0x7a3a2a, 0x9c7440, 0.7, 0xff9a4a, 0.7),
  mask_wax: look(0xe0d2ac, 0xcdbf9a, 0.8),
  sallet: look(0x59636b, 0xc6ced2, 0.75),
  coif: look(0x3d3a38, 0x6d7074, 0.7),
  plate_penitent: PLAIN,
  robe_mourner: look(0x2f2638, 0x4b4458, 0.8),
  hauberk: look(0x6b4a34, 0xa0592f, 0.75),
  cuirass_bell: look(0x2f4a42, 0xa07c3e, 0.8, 0x7fd0a8, 0.15),
  mantle_frost: look(0x9fc0d0, 0xa8c4d2, 0.75, 0x6fc4ff, 0.5),
  rags_saint: look(0xe6dcc4, 0xc0a368, 0.8, 0xffd890, 0.35),
};

interface GearUniforms {
  cloth: ReturnType<typeof uniform<'color', Color>>;
  metal: ReturnType<typeof uniform<'color', Color>>;
  amount: ReturnType<typeof uniform<'float', number>>;
  glow: ReturnType<typeof uniform<'color', Color>>;
}
const gearUniforms = (): GearUniforms => ({ cloth: uniform(new Color()), metal: uniform(new Color()), amount: uniform(0), glow: uniform(new Color(0)) });
/** How far each class takes the colours of a piece. The Rimebinder is wax and frost: only a breath of it, and no warm glow. */
const TAKES_DYE = [1, 0.2];
function applyGear(u: GearUniforms, base: string | null, classId: number): void {
  const l = GEAR_LOOKS[base ?? ''] ?? PLAIN;
  // Tints are scaled to a common brightness: gear changes the hue, not how well the hero reads against the floor.
  for (const [to, hex] of [[u.cloth, l.cloth], [u.metal, l.metal]] as const) {
    const c = to.value.setHex(hex);
    c.multiplyScalar(1 / Math.max(0.05, c.r * 0.3 + c.g * 0.5 + c.b * 0.2));
  }
  u.amount.value = l.amount * (TAKES_DYE[classId] ?? 1);
  u.glow.value.setHex(l.glow).multiplyScalar(classId === ClassId.Rimebinder ? 0 : l.glowPower);
}

/* ------------------------------------------------------------------------------------------------------- body halves */

/** The run cycle keeps going below the belt while the upper body casts. */
function splitTracks(c: CharacterAsset): (track: string) => boolean {
  const upper = new Set<string>();
  c.root.getObjectByName('spine')?.traverse((o) => upper.add(o.name));
  return (track) => upper.has(track.slice(0, track.lastIndexOf('.')));
}

/** One bone that clips move: what the mixer wrote, and the pose that a cross-fade starts from. */
interface Joint { bone: Object3D; p: Vector3; q: Quaternion; s: Vector3; fromP: Vector3; fromQ: Quaternion; fromS: Vector3 }

/** Plays one clip per Anim id on its half of the skeleton. A change fades from the pose that is on screen, whatever mix that was. */
class BodyHalf {
  private readonly actions: AnimationAction[];
  private readonly joints: Joint[] = [];
  private now: AnimationAction | null = null;
  private anim = -1;
  /** Runs 1..0; `held` is the eased share of the old pose in the picture. */
  private fade = 0;
  private held = 0;
  private rate = 1;

  constructor(root: Object3D, mixer: AnimationMixer, clips: readonly ClipInfo[], half: string, keep: (track: string) => boolean) {
    const made = new Map<ClipInfo, AnimationAction>();
    const moved = new Set<string>();
    this.actions = clips.map((c) => {
      let a = made.get(c);
      if (!a) {
        const tracks = c.clip.tracks.filter((t) => keep(t.name));
        for (const t of tracks) moved.add(t.name.slice(0, t.name.lastIndexOf('.')));
        a = mixer.clipAction(new AnimationClip(`${c.clip.name}/${half}`, c.clip.duration, tracks));
        a.play();
        a.enabled = false;
        made.set(c, a);
      }
      return a;
    });
    for (const name of moved) {
      const bone = root.getObjectByName(name);
      if (bone) this.joints.push({ bone, p: bone.position.clone(), q: bone.quaternion.clone(), s: bone.scale.clone(), fromP: new Vector3(), fromQ: new Quaternion(), fromS: new Vector3() });
    }
  }

  set(anim: number, restart: boolean, seconds: number): void {
    if (anim === this.anim && !restart) return;
    this.anim = anim;
    if (this.now) {
      this.now.enabled = false;
      for (const j of this.joints) {
        j.fromP.lerp(j.p, 1 - this.held);
        j.fromQ.slerp(j.q, 1 - this.held);
        j.fromS.lerp(j.s, 1 - this.held);
      }
      this.fade = 1;
      this.rate = 1 / seconds;
    }
    this.now = this.actions[anim]!;
    this.now.enabled = true;
  }

  apply(phase: number, dt: number): void {
    this.fade = Math.max(0, this.fade - dt * this.rate);
    this.held = this.fade * this.fade * (3 - 2 * this.fade);
    if (this.now) this.now.time = phase * this.now.getClip().duration;
  }

  /** Before the mixer runs: it writes a bone only when the value of the clip has changed, so it must find its own last value there. */
  restore(): void {
    for (const { bone, p, q, s } of this.joints) {
      bone.position.copy(p);
      bone.quaternion.copy(q);
      bone.scale.copy(s);
    }
  }

  /** After the mixer ran: keeps the pure pose of the clip and puts the cross-fade into the bones. */
  blend(): void {
    const k = this.held;
    for (const j of this.joints) {
      j.p.copy(j.bone.position);
      j.q.copy(j.bone.quaternion);
      j.s.copy(j.bone.scale);
      if (k === 0) continue;
      j.bone.position.lerp(j.fromP, k);
      j.bone.quaternion.slerp(j.fromQ, k);
      j.bone.scale.lerp(j.fromS, k);
    }
  }
}

/* ------------------------------------------------------------------------------------------------------ afterimages */

const GHOSTS = 4;
const GHOST_EVERY = 0.06;
const GHOST_LIFE = 0.24;
/** The reference shows stretching streamers, not copies: rims only, faint and torn into streaks. 0 switches the effect off. */
const GHOST_GAIN = 0.34;

/** Poses left behind by an evade: the hero's own geometry, one texture row of bone matrices per pose, one draw. */
class Afterimages {
  readonly mesh: Mesh;
  private readonly geometry: InstancedBufferGeometry;
  private readonly rows: Float32Array<ArrayBuffer>;
  private readonly tex: DataTexture;
  private readonly fade = new InstancedBufferAttribute(new Float32Array(GHOSTS), 1).setUsage(DynamicDrawUsage);
  private readonly material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending });
  private next = 0;
  private readonly m = new Matrix4();

  constructor(private readonly source: SkinnedMesh, tint: Color) {
    const n = source.skeleton.bones.length;
    this.rows = new Float32Array(n * 12 * GHOSTS);
    this.tex = boneTexture(this.rows, n, GHOSTS);
    this.geometry = instancedFrom(source.geometry);
    this.geometry.setAttribute('gFade', this.fade);
    this.geometry.instanceCount = 0;
    const alpha = attribute('gFade', 'float') as unknown as F;
    const m = this.material;
    m.name = 'afterimage';
    m.fog = false;
    m.positionNode = Fn(() => {
      const r = boneRows(this.tex, int(instanceIndex) as Node<'int'>);
      const rows = [r[0].toVar(), r[1].toVar(), r[2].toVar()] as unknown as [V4, V4, V4];
      const p = applyRows(rows, vec4(positionLocal, 1) as V4);
      const nrm = applyRows(rows, vec4(normalLocal, 0) as V4);
      normalLocal.assign(normalize(nrm));
      return p.mul(alpha.greaterThan(0).select(1, 0));
    })();
    const torn = smoothstep(alpha.oneMinus().mul(0.75).add(0.1), alpha.oneMinus().mul(0.75).add(0.3), bodyNoise(1.1).b.add(alpha.mul(0.25)));
    const c = vec3(tint.r, tint.g, tint.b).mul(fresnel(2.6).mul(0.9).add(0.03)).mul(torn).mul(alpha).mul(GHOST_GAIN).toVar();
    m.colorNode = vec4(c, 1);
    m.mrtNode = mrt({ normal: vec4(0), emissive: vec4(c.mul(0.6), 1) });
    this.mesh = new Mesh(this.geometry, m);
    this.mesh.name = 'afterimages';
    this.mesh.frustumCulled = false;
  }

  snapshot(): void {
    const { bones, boneInverses } = this.source.skeleton;
    const g = this.next;
    this.next = (g + 1) % GHOSTS;
    for (let i = 0; i < bones.length; i++) writeRows(this.m.multiplyMatrices(bones[i]!.matrixWorld, boneInverses[i]!).multiply(this.source.bindMatrix), this.rows, (g * bones.length + i) * 3);
    this.tex.needsUpdate = true;
    this.fade.array[g] = 1;
  }

  update(dt: number): void {
    let live = 0;
    const a = this.fade.array;
    for (let i = 0; i < GHOSTS; i++) if (a[i]! > 0) {
      a[i] = Math.max(0, a[i]! - dt / GHOST_LIFE);
      live = i + 1;
    }
    this.geometry.instanceCount = live;
    if (live) this.fade.needsUpdate = true;
  }

  clear(): void {
    this.fade.array.fill(0);
    this.geometry.instanceCount = 0;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
    this.tex.dispose();
  }
}

/* ---------------------------------------------------------------------------------------------------------- figure */

/** Puts a view material on an asset mesh and gives the asset back unchanged: its own material keeps track of the textures. */
class MaterialSwap {
  private readonly own: Mesh['material'];
  constructor(private readonly mesh: Mesh, private readonly material: MeshStandardNodeMaterial) {
    this.own = mesh.material;
    mesh.material = material;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.renderOrder = HERO_ORDER;
  }
  restore(): void {
    this.mesh.material = this.own;
    this.material.dispose();
  }
}

/** Towards the soft light in front of the hero: above the left shoulder of the camera. */
const FRONT = new Vector3(-0.36, 0.7, 0.62).normalize();
/**
 * Light that only the hero gets. The lamp above him (HeroLight) brightens the floor as much as his head, and leaves the
 * side that we look at in the dark; this one lifts him off the floor. Part of the material, so no other one pays for it.
 */
class FrontLight extends LightingNode {
  override setup({ context }: NodeBuilder): null {
    const { irradiance, radiance } = context as unknown as Record<'irradiance' | 'radiance', V3>;
    const facing = (dir: Node<'vec3'>): F => dir.dot(vec3(FRONT.x, FRONT.y, FRONT.z)).add(0.4).div(1.4).max(0) as F;
    irradiance.addAssign(U.heroFront.rgb.mul(facing(normalWorld)));
    // Plate has no diffuse part: it mirrors the same source.
    radiance.addAssign(U.heroFront.rgb.mul(facing(reflectVector).pow(2).mul(0.4)));
    return null;
  }
}
/** The hero may be the brightest body in the picture, but a moon shaft or a brazier must not bleach the pattern off his cloth. */
const KNEE = 1;
const SHOULDER = 0.7;
/** Material of the hero and of what he carries. */
class HeroMaterial extends MeshStandardNodeMaterial {
  override outputNode: Node = limited(KNEE, SHOULDER, surfaceBrightness());

  override setupLightMap(): LightingNode {
    return new FrontLight();
  }
}

const CLASS_TINT: readonly Color[] = [new Color(1, 0.62, 0.3), new Color(0.36, 0.72, 1)];

/** One hero class: skinned mesh, its materials and both body halves. */
class Figure {
  readonly clips: ClipInfo[];
  readonly lower: BodyHalf;
  readonly upper: BodyHalf;
  readonly ghosts: Afterimages[];
  private readonly behind: Silhouette;
  readonly helm = gearUniforms();
  readonly armor = gearUniforms();
  readonly flash = uniform(0);
  readonly sockets: Record<'right' | 'left' | 'chest' | 'head', Object3D>;
  private readonly mixer: AnimationMixer;
  private readonly swaps: MaterialSwap[] = [];
  private readonly hips: Bone | undefined;
  private readonly spine: Bone | undefined;

  constructor(readonly asset: CharacterAsset, parent: Object3D, fx: Object3D, classId: number) {
    const { root } = asset;
    this.clips = asset.clips;
    this.mixer = new AnimationMixer(root);
    const isUpper = splitTracks(asset);
    this.lower = new BodyHalf(root, this.mixer, asset.clips, 'lower', (t) => !isUpper(t));
    this.upper = new BodyHalf(root, this.mixer, asset.clips, 'upper', isUpper);
    const at = (n: string): Object3D => root.getObjectByName(n) ?? root;
    this.sockets = { right: at('Socket_RightHand'), left: at('Socket_LeftHand'), chest: at('Socket_Chest'), head: at('Socket_Head') };
    this.hips = root.getObjectByName('hips') as Bone | undefined;
    this.spine = root.getObjectByName('spine') as Bone | undefined;
    const neckY = root.getObjectByName('head')?.getWorldPosition(new Vector3()).y ?? asset.height * 0.84;
    const tint = CLASS_TINT[classId] ?? CLASS_TINT[0]!;
    this.behind = new Silhouette(asset.meshes, tint);
    for (const mesh of asset.meshes) {
      this.swaps.push(new MaterialSwap(mesh, this.skin(mesh.material as MeshStandardMaterial, neckY, tint)));
      mesh.frustumCulled = false;
    }
    this.ghosts = asset.meshes.map((m) => new Afterimages(m, tint));
    for (const g of this.ghosts) fx.add(g.mesh);
    parent.add(root);
  }

  private skin(src: MeshStandardMaterial, neckY: number, tint: Color): MeshStandardNodeMaterial {
    const m = new HeroMaterial();
    m.name = `hero ${src.name}`;
    m.side = src.side;
    const s = surfaceOf(src);
    const onHead = smoothstep(float(neckY - 0.04), float(neckY + 0.02), positionGeometry.y) as F;
    const cloth = mix(this.armor.cloth.rgb, this.helm.cloth.rgb, onHead);
    const metal = mix(this.armor.metal.rgb, this.helm.metal.rgb, onHead);
    const amount = mix(this.armor.amount, this.helm.amount, onHead);
    const glow = mix(this.armor.glow.rgb, this.helm.glow.rgb, onHead);
    const base = s.base.rgb;
    const dyed = mix(cloth, metal, s.metal).mul(base.dot(vec3(0.3, 0.5, 0.2)));
    const wear = bodyNoise(0.9);
    const colour = mix(base, mix(dyed, base, wear.b.mul(0.35)), amount);
    m.colorNode = vec4(mix(colour, vec3(1, 0.86, 0.78), this.flash.mul(0.32)), 1);
    m.roughnessNode = s.rough;
    m.metalnessNode = s.metal;
    const edge = fresnel(3.2);
    m.emissiveNode = s.glow
      .add(glow.mul(edge.mul(s.metal.mul(0.8).add(0.2)).add(smoothstep(float(0.62), float(0.75), wear.r).mul(0.12))))
      .add(vec3(tint.r, tint.g, tint.b).mul(edge).mul(0.07))
      .add(vec3(1, 0.5, 0.38).mul(this.flash.mul(edge.mul(1.1).add(0.1))));
    copyNormalMap(src, m);
    return m;
  }

  /** `twist` turns the legs towards the direction of travel while the chest keeps facing the target. */
  pose(twist: number): void {
    this.lower.restore();
    this.upper.restore();
    this.mixer.update(0);
    this.lower.blend();
    this.upper.blend();
    if (Math.abs(twist) > 0.01 && this.hips && this.spine) {
      this.hips.rotateY(twist);
      this.spine.rotateY(-twist);
    }
    this.asset.root.updateMatrixWorld(true);
  }

  dispose(): void {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.asset.root);
    this.asset.root.removeFromParent();
    this.behind.dispose();
    for (const m of this.swaps) m.restore();
    for (const g of this.ghosts) g.dispose();
  }
}

/* ----------------------------------------------------------------------------------------------------- barrier shell */

const SHELL_HOLY = new Color(1, 0.8, 0.48);
const SHELL_FROST = new Color(0.42, 0.78, 1);

class BarrierShell {
  private readonly geometry = new SphereGeometry(1, 40, 24);
  private readonly material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending });
  private readonly power = uniform(0);
  private readonly kick = uniform(0);
  private readonly tint = uniform(new Color());
  private readonly mesh: Mesh;
  private last = 0;

  constructor(parent: Object3D) {
    const m = this.material;
    m.name = 'barrier shell';
    m.fog = false;
    const p = positionGeometry;
    const drift = U.time.mul(0.045);
    const cells = texture(NOISE, vec2(uv().x.mul(3), uv().y.mul(1.6).sub(drift))) as unknown as V4;
    const web = smoothstep(float(0.075), float(0), cells.r.sub(0.5).abs()).add(smoothstep(float(0.05), float(0), cells.g.sub(0.52).abs()).mul(0.6));
    const rim = fresnel(3);
    const sweep = smoothstep(float(0.09), float(0), p.y.sub(U.time.mul(0.45).fract().mul(2.6).sub(1.3)).abs());
    const foot = smoothstep(float(-0.98), float(-0.7), p.y);
    const c = this.tint.rgb.mul(rim.mul(0.26).add(web.mul(rim.mul(0.24).add(0.02))).add(sweep.mul(0.05)).add(this.kick.mul(rim.mul(1.1).add(web.mul(0.25)).add(0.16)))).mul(this.power).mul(foot).toVar() as V3;
    m.colorNode = vec4(c, 1);
    m.mrtNode = mrt({ normal: vec4(0), emissive: vec4(c.mul(0.55), 1) });
    this.mesh = new Mesh(this.geometry, m);
    this.mesh.name = 'barrier shell';
    parent.add(this.mesh);
  }

  update(h: HeroSim, maxHp: number, x: number, y: number, z: number, dt: number): void {
    const share = h.dead ? 0 : clamp01(h.barrier / Math.max(1, maxHp * 0.3));
    if (h.barrier !== this.last) this.kick.value = Math.max(this.kick.value, h.barrier > this.last ? 1 : 0.6);
    this.last = h.barrier;
    this.kick.value = damp(this.kick.value, 0, 9, dt);
    this.power.value = damp(this.power.value, share > 0 ? 0.45 + 0.55 * share : 0, share > 0 ? 18 : 7, dt);
    this.tint.value.copy(h.classId === ClassId.Rimebinder ? SHELL_FROST : SHELL_HOLY);
    // Shrunk to a point instead of hidden, so its pipeline is compiled with the rest of the scene.
    const on = this.power.value > 0.01 ? 1 : 0;
    this.mesh.position.set(x, y + 0.98, z);
    this.mesh.scale.set(0.86 * on, 1.22 * on, 0.86 * on);
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}

/* ------------------------------------------------------------------------------------------------------------- hero */

const trail = (core: number, edge: number, smoke: number): TrailLook => ({ core: new Color(core), edge: new Color(edge), smoke: new Color(smoke) });
const TRAIL_WARM = trail(0xfff0cc, 0xe8b070, 0x3a322c);
const TRAIL_FIRE = trail(0xffe2a8, 0xff9a40, 0x2c211b);
const TRAIL_FROST = trail(0xe6f8ff, 0x6fbcf0, 0x26323c);
const TRAIL_SHADOW = trail(0xe8dcff, 0x9470e0, 0x241d30);
const TRAIL_LOOK: Readonly<Record<number, TrailLook>> = { [DamageType.Fire]: TRAIL_FIRE, [DamageType.Frost]: TRAIL_FROST, [DamageType.Shadow]: TRAIL_SHADOW };
const TRAIL_STRENGTH = { light: 0.72, medium: 0.9, heavy: 1.1 } as const;
/** Clip share by which the trail starts before the first and ends after the last damage frame. */
const TRAIL_LEAD = 0.07;
const TRAIL_TAIL = 0.05;
/** Metres from the hero to the end of the trail, however long his blade is. The bright edge runs just inside (weapon-sweep). */
const SWEEP = 2.04;

const FADE: Readonly<Record<number, number>> = { [Anim.Idle]: 0.16, [Anim.Walk]: 0.12, [Anim.Run]: 0.1, [Anim.Evade]: 0.05, [Anim.Hit]: 0.05, [Anim.Death]: 0.1 };
const FADE_SKILL = 0.06;

export class HeroView {
  /** Interpolated transform of this frame. */
  readonly at = { x: 0, y: 0, z: 0, yaw: 0 };
  private readonly figures: Figure[];
  private readonly shell: BarrierShell;
  private readonly trail: WeaponTrail;
  private readonly bladeHeat = uniform(new Color(0));
  private readonly weaponSwaps: MaterialSwap[] = [];
  private weapon: WeaponAsset | null = null;
  private weaponBase: string | null = null;
  private classId = -1;
  private world: World | null = null;
  private tick = 0;
  private lastAnim = -1;
  private lastAnimT = 0;
  private animStep = 0;
  private stride = 0;
  private loop = 0;
  private twist = 0;
  private ghostT = 0;
  private evading = false;
  private heat = 0;
  private readonly base = new Vector3();
  private readonly tip = new Vector3();

  constructor(parent: Object3D, fx: Object3D, private readonly assets: ActorAssets) {
    this.figures = assets.heroes.map((a, i) => new Figure(a, parent, fx, i));
    for (const w of assets.weapons.values()) {
      w.root.visible = false;
      w.root.traverse((o) => {
        const mesh = o as Mesh;
        if (!mesh.isMesh) return;
        this.weaponSwaps.push(new MaterialSwap(mesh, this.weaponMaterial(mesh.material as MeshStandardMaterial, w)));
        mesh.userData.shadowless = true;
      });
      this.figures[0]!.sockets.right.add(w.root);
    }
    this.shell = new BarrierShell(fx);
    this.trail = new WeaponTrail(fx);
    this.showClass(ClassId.Penitent);
    this.setEquipment(null, null, null);
  }

  /** Metal that heats up along the blade while a strong skill winds up. */
  private weaponMaterial(src: MeshStandardMaterial, w: WeaponAsset): MeshStandardNodeMaterial {
    const m = new HeroMaterial();
    m.name = `weapon ${w.base}`;
    m.side = src.side;
    const s = surfaceOf(src);
    const along = smoothstep(float(w.bladeFrom - 0.05), float(w.bladeTo), positionGeometry.y);
    m.colorNode = s.base;
    m.roughnessNode = s.rough;
    m.metalnessNode = s.metal;
    m.emissiveNode = s.glow.add(this.bladeHeat.rgb.mul(along).mul(fresnel(1.4).mul(0.9).add(bodyNoise(0.4).b.mul(0.5))));
    copyNormalMap(src, m);
    return m;
  }

  setEquipment(weaponBase: string | null, helmBase: string | null, armorBase: string | null): void {
    this.weaponBase = weaponBase;
    this.figures.forEach((f, classId) => {
      applyGear(f.helm, helmBase, classId);
      applyGear(f.armor, armorBase, classId);
    });
    this.holdWeapon();
  }

  private holdWeapon(): void {
    const next = this.assets.weapons.get(this.weaponBase ?? '') ?? this.assets.weapons.get(DEFAULT_WEAPON[this.classId] ?? '') ?? null;
    if (this.weapon) this.weapon.root.visible = false;
    this.weapon = next;
    if (!next) return;
    this.figures[this.classId]!.sockets.right.add(next.root);
    next.root.visible = true;
    this.trail.clear();
  }

  private showClass(classId: number): void {
    this.classId = this.figures[classId] ? classId : 0;
    this.figures.forEach((f, i) => {
      f.asset.root.visible = i === this.classId;
      for (const g of f.ghosts) g.clear();
    });
    this.holdWeapon();
  }

  sync(w: World, alpha: number, dt: number): void {
    const h = w.hero;
    if (h.classId !== this.classId) this.showClass(h.classId);
    const f = this.figures[this.classId]!;
    const { at } = this;
    const fresh = w !== this.world;
    const x = lerp(h.px, h.x, alpha);
    const z = lerp(h.pz, h.z, alpha);
    const dx = fresh ? 0 : x - at.x;
    const dz = fresh ? 0 : z - at.z;
    at.x = x;
    at.z = z;
    // Above the ground in a leap. (x, z) stays the place under him, which camera and foot ring follow.
    at.y = lerp(h.py, h.y, alpha);
    at.yaw = lerpAngle(h.pyaw, h.yaw, alpha);
    if (fresh) {
      this.world = w;
      this.tick = w.tick;
      this.lastAnim = -1;
      this.trail.clear();
    }
    const { root } = f.asset;
    root.position.set(x, at.y, z);
    root.rotation.y = at.yaw;

    const phase = this.animate(w, h, f, dx, dz, alpha, dt);
    f.pose(this.twist);
    f.flash.value = flashCurve(h.flash) * U.flashes.value;
    this.swing(h, f, phase, dt);
    this.ghost(h, f, dt);
    this.shell.update(h, w.stats.maxHp, x, at.y, z, dt);
  }

  /** Chooses clips for both halves and returns the clip phase of the upper one. */
  private animate(w: World, h: HeroSim, f: Figure, dx: number, dz: number, alpha: number, dt: number): number {
    const steps = w.tick - this.tick;
    this.tick = w.tick;
    const anim = h.anim < ANIM_COUNT ? h.anim : Anim.Idle;
    const clip = f.clips[anim]!;
    const restart = anim !== this.lastAnim || (!clip.loop && h.animT < this.lastAnimT - 0.2);
    if (restart) this.animStep = 0;
    else if (steps > 0) this.animStep = Math.max(0, (h.animT - this.lastAnimT) / steps);
    this.lastAnim = anim;
    this.lastAnimT = h.animT;
    const t = Math.max(0, h.animT - this.animStep * (1 - alpha));

    // The legs run whenever the body travels under its own power, also below a cast.
    const speed = Math.hypot(h.vx, h.vz);
    const def = h.slot >= 0 ? SKILLS[h.classId]?.[h.slot] : undefined;
    const running = anim === Anim.Walk || anim === Anim.Run;
    const runBelow = h.state === HeroState.Attack && speed > 1 && (def?.moveWhile ?? 0) > 0;
    const legs = running ? anim : runBelow ? Anim.Run : anim;
    let turn = 0;
    if (running || runBelow) {
      const c = f.clips[legs]!;
      this.stride += stridePhase(dx, dz, h.yaw, c.stride || 2.4);
      this.stride -= Math.floor(this.stride);
      if (speed > 0.5) turn = angleDelta(this.at.yaw, Math.atan2(h.vx, h.vz));
      if (Math.abs(turn) > 1.9) turn -= Math.sign(turn) * Math.PI;
    } else this.stride = 0;
    this.twist = damp(this.twist, clamp(turn, -1.2, 1.2), 14, dt);
    this.loop = (this.loop + dt / clip.duration) % 1;

    const step = def?.steps[Math.min(h.combo, def.steps.length - 1)];
    const strike = step ? step.windup / (step.windup + step.active + step.recover) : 0;
    const phase = running ? this.stride : clip.loop ? this.loop : warpStrike(t, strike, clip.hitStart);
    const seconds = FADE[anim] ?? FADE_SKILL;
    f.upper.set(anim, restart, seconds);
    f.lower.set(legs, restart && legs === anim, seconds);
    f.upper.apply(phase, dt);
    f.lower.apply(legs === anim ? phase : this.stride, dt);
    return phase;
  }

  /** Blade ribbon in the strike frames, blade glow while the strike is prepared. */
  private swing(h: HeroSim, f: Figure, phase: number, dt: number): void {
    const blade = this.weapon;
    const def = h.state === HeroState.Attack && h.slot >= 0 ? SKILLS[h.classId]?.[h.slot] : undefined;
    const clip = f.clips[this.lastAnim]!;
    let on = false;
    let strength = 0;
    let want = 0;
    if (def && clip.hitStart >= 0) {
      const { weight } = def.steps[Math.min(h.combo, def.steps.length - 1)]!;
      on = phase > clip.hitStart - TRAIL_LEAD && phase < clip.hitEnd + TRAIL_TAIL;
      strength = TRAIL_STRENGTH[weight] * (def.shape === 'arc' ? 1 : 0.6);
      const l = TRAIL_LOOK[def.dtype] ?? TRAIL_WARM;
      if (on) this.trail.setLook(l);
      if (weight !== 'light' && phase < clip.hitEnd) want = weight === 'heavy' ? 1 : 0.45;
      if (want > 0) this.bladeHeat.value.copy(l.edge);
    }
    this.heat = damp(this.heat, want, want > this.heat ? 16 : 7, dt);
    const c = this.bladeHeat.value;
    const peak = Math.max(c.r, c.g, c.b);
    if (peak > 0) c.multiplyScalar((this.heat * 1.5) / peak);
    if (!blade) return;
    this.base.set(0, blade.bladeFrom, 0).applyMatrix4(blade.root.matrixWorld);
    this.tip.set(0, blade.bladeTo, 0).applyMatrix4(blade.root.matrixWorld);
    const inner = Math.hypot(this.base.x - this.at.x, this.base.z - this.at.z);
    const outer = Math.hypot(this.tip.x - this.at.x, this.tip.z - this.at.z);
    if (outer > SWEEP && inner < SWEEP) this.tip.lerpVectors(this.base, this.tip, (SWEEP - inner) / (outer - inner));
    this.trail.update(this.base, this.tip, on, strength, dt);
  }

  private ghost(h: HeroSim, f: Figure, dt: number): void {
    const evading = h.state === HeroState.Evade && !h.dead;
    if (evading && !this.evading) this.ghostT = GHOST_EVERY * 0.5;
    this.evading = evading;
    if (evading) {
      this.ghostT -= dt;
      if (this.ghostT <= 0) {
        this.ghostT = GHOST_EVERY;
        for (const g of f.ghosts) g.snapshot();
      }
    }
    for (const g of f.ghosts) g.update(dt);
  }

  socket(name: 'right' | 'left' | 'chest' | 'head', out: { x: number; y: number; z: number }): void {
    const e = this.figures[this.classId]!.sockets[name].matrixWorld.elements;
    out.x = e[12]!;
    out.y = e[13]!;
    out.z = e[14]!;
  }

  dispose(): void {
    for (const w of this.assets.weapons.values()) w.root.removeFromParent();
    for (const m of this.weaponSwaps) m.restore();
    for (const f of this.figures) f.dispose();
    this.shell.dispose();
    this.trail.dispose();
  }
}
