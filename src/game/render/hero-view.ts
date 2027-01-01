import {
  AdditiveBlending, AnimationClip, AnimationMixer, Color, DynamicDrawUsage, InstancedBufferAttribute, LightingNode, Matrix4, Mesh, MeshBasicNodeMaterial, MeshStandardNodeMaterial,
  Quaternion, SkinnedMesh, SphereGeometry, Vector3,
  type AnimationAction, type Bone, type DataTexture, type InstancedBufferGeometry, type MeshStandardMaterial, type Node, type NodeBuilder, type Object3D,
} from 'three/webgpu';
import { Fn, attribute, cameraProjectionMatrix, float, instanceIndex, int, mix, mrt, normalLocal, normalize, normalWorld, positionGeometry, positionLocal, positionView, reflectVector, smoothstep, texture, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import { bodyRange, DEFAULT_SHAPE, GEAR_HEROES, GEAR_SLOTS, pieceTriangles, type GearFile, type GearSlotId } from '@/contracts/gear';
import { Anim, ANIM_COUNT, ClassId, DamageType, FallenState, HeroState, Life } from '../core/ids';
import { LOOKS } from '../core/looks';
import { angleDelta, clamp, clamp01, damp, dist2, lerp, lerpAngle } from '../core/math';
import { ENEMIES, runningStep, SKILLS } from '../sim/tuning';
import type { FallenSim, HeroSim, World } from '../sim/world';
import { covered, coveredByLimbs, forward, LIMBS, pullOf } from './ahead';
import { DEFAULT_WEAPON, disposeTree, type ActorAssets, type CharacterAsset, type ClipInfo, type WeaponAsset } from './character-loader';
import { applyRows, bakeEnd, bodyNoise, boneRows, boneTexture, copyNormalMap, flashCurve, fresnel, instancedFrom, limited, stridePhase, surfaceBrightness, surfaceOf, warpStrike, writeRows } from './crowd';
import { applyGear, gearUniforms, TAKES_DYE, type GearUniforms } from './gear';
import { HeroShell, type Worn } from './hero-shell';
import { fits, onlyMesh, pourPictures, pourVertices, type Drawn, type Pause } from './late';
import { HERO_ORDER, Silhouette } from './silhouette';
import { NOISE, U } from './uniforms';
import { Wardrobe, type GearSlot, type Look } from './wardrobe';
import { WeaponTrail, type TrailLook } from './weapon-trail';

type F = Node<'float'>;
type V3 = Node<'vec3'>;
type V4 = Node<'vec4'>;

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

/** Poses left behind by an evade: the shell of the hero, one texture row of bone matrices per pose, one draw. */
class Afterimages {
  readonly mesh: Mesh;
  private readonly geometry: InstancedBufferGeometry;
  private readonly rows: Float32Array<ArrayBuffer>;
  private readonly tex: DataTexture;
  private readonly fade = new InstancedBufferAttribute(new Float32Array(GHOSTS), 1).setUsage(DynamicDrawUsage);
  private readonly material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending });
  private next = 0;
  private readonly m = new Matrix4();

  constructor(shell: HeroShell, private readonly source: SkinnedMesh, tint: Color) {
    const n = source.skeleton.bones.length;
    this.rows = new Float32Array(n * 12 * GHOSTS);
    this.tex = boneTexture(this.rows, n, GHOSTS);
    this.geometry = instancedFrom(shell.geometry);
    // The same object: what he wears now is what he leaves behind.
    this.geometry.drawRange = shell.geometry.drawRange;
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

/* ---------------------------------------------------------------------------------------------------------- his dead */

/** The embers are gold: red and orange on the ground mean danger. */
const ASH = { dark: new Color(0x3a3633), light: new Color(0x8f8981), ember: new Color(0xffc070) } as const;
/** Beyond this nobody sees him, in metres. */
const REMAINS_SEEN = 26;

/** The body that he left where he fell (sim/fallen.ts): himself in the last pose of his death, all ash, with embers in the cracks. One draw. */
class Remains {
  private readonly mesh: Mesh;
  private readonly geometry: InstancedBufferGeometry;
  private readonly material = new HeroMaterial();

  constructor(shell: HeroShell, private readonly pose: DataTexture, parent: Object3D) {
    this.geometry = instancedFrom(shell.geometry);
    // The same object: he lies there in what he wears now.
    this.geometry.drawRange = shell.geometry.drawRange;
    this.geometry.instanceCount = 1;
    const m = this.material;
    m.name = 'remains';
    m.positionNode = Fn(() => {
      const r = boneRows(this.pose, int(0) as Node<'int'>);
      const rows = [r[0].toVar(), r[1].toVar(), r[2].toVar()] as unknown as [V4, V4, V4];
      const p = applyRows(rows, vec4(positionLocal, 1) as V4).toVar();
      normalLocal.assign(normalize(applyRows(rows, vec4(normalLocal, 0) as V4)));
      return p;
    })();
    const [grain, cloud] = [bodyNoise(0.35), bodyNoise(1.1)];
    const pale = smoothstep(float(0.35), float(0.7), grain.r.mul(0.5).add(cloud.g.mul(0.5)));
    m.colorNode = vec4(mix(vec3(ASH.dark.r, ASH.dark.g, ASH.dark.b), vec3(ASH.light.r, ASH.light.g, ASH.light.b), pale), 1);
    m.roughnessNode = float(1);
    m.metalnessNode = float(0);
    // Only here and there, or the lines drown the body they lie on.
    const crack = smoothstep(float(0.03), float(0), bodyNoise(1.3).r.sub(0.5).abs()).mul(smoothstep(float(0.5), float(0.62), cloud.b));
    const breath = U.time.mul(1.3).add(cloud.b.mul(9)).sin().mul(0.3).add(0.7);
    m.emissiveNode = vec3(ASH.ember.r, ASH.ember.g, ASH.ember.b).mul(crack.mul(breath).mul(1.1).add(fresnel(2.4).mul(0.09)));
    this.mesh = new Mesh(this.geometry, m);
    this.mesh.name = 'remains';
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.receiveShadow = true;
    parent.add(this.mesh);
  }

  sync(f: FallenSim, here: boolean, x: number, z: number): void {
    this.mesh.visible = here && f.state === FallenState.Lies && dist2(f.x, f.z, x, z) < REMAINS_SEEN ** 2;
    if (!this.mesh.visible) return;
    this.mesh.position.set(f.x, 0, f.z);
    this.mesh.rotation.y = f.yaw;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
    this.pose.dispose();
  }
}

/* ---------------------------------------------------------------------------------------------------------- figure */

/** Puts a view material on an asset mesh and gives the asset back unchanged: its own material keeps track of the textures. */
class MaterialSwap {
  private readonly own: Mesh['material'];
  constructor(readonly mesh: Mesh, private readonly material: MeshStandardNodeMaterial, casts: boolean) {
    this.own = mesh.material;
    mesh.material = material;
    mesh.castShadow = casts;
    mesh.receiveShadow = true;
    mesh.renderOrder = HERO_ORDER;
  }
  /** The mesh as its file describes it. */
  get described(): Drawn {
    return { geometry: this.mesh.geometry, material: this.own };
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
/** The least that a surface counts for in that limit, see surfaceBrightness. */
const IRON = 0.12;
/**
 * The same for a body and its clothes, by class. The mail of the Penitent has a mean of 0.03: with IRON the flash of his own
 * blow made one flat patch of its rings and holes, and pale ones on robe and cloak. It costs him some brightness in strong
 * light. Nothing of the kind shows on the Rimebinder, so he does not pay for it.
 */
const DARKEST: readonly number[] = [0.03, IRON];
/** Material of the hero and of what he carries. */
class HeroMaterial extends MeshStandardNodeMaterial {
  constructor(least = IRON) {
    super();
    this.outputNode = limited(KNEE, SHOULDER, surfaceBrightness(least));
  }

  override setupLightMap(): LightingNode {
    return new FrontLight();
  }

  /** Behind somebody large he is drawn in front of him (ahead.ts). Only the depth moves: light and fog still read where he is. */
  override setupModelViewProjection(): Node {
    const here = cameraProjectionMatrix.mul(vec4(positionView, 1));
    const ahead = cameraProjectionMatrix.mul(vec4(positionView.sub(positionView.normalize().mul(U.ahead.x)), 1));
    return vec4(here.xy, ahead.z.div(ahead.w).mul(here.w), here.w);
  }
}

/** 1/s: he is in front after about a fifth of a second. */
const AHEAD_SPEED = 14;

const CLASS_TINT: readonly Color[] = [new Color(1, 0.62, 0.3), new Color(0.36, 0.72, 1)];

/** One hero class: skinned mesh, its materials, what he wears and both body halves. */
class Figure {
  readonly clips: ClipInfo[];
  readonly lower: BodyHalf;
  readonly upper: BodyHalf;
  readonly ghosts: Afterimages;
  readonly remains: Remains;
  /** The shapes he shows now, by slot. */
  readonly worn: Record<GearSlotId, Look>;
  /** The items they stand for, whose colours are on him. Undefined before the first dressing. */
  private readonly dyed: Partial<Record<GearSlotId, string | null>> = {};
  private readonly shell: HeroShell;
  private readonly behind: Silhouette;
  /** The dyes of the body around the head and below it, and those of the pieces. */
  private readonly bodyDye = { helm: gearUniforms(), chest: gearUniforms() };
  private readonly pieceDye = { helm: gearUniforms(), chest: gearUniforms() };
  private readonly slots = {} as Record<GearSlotId, SkinnedMesh>;
  readonly flash = uniform(0);
  readonly sockets: Record<'right' | 'left' | 'chest' | 'head', Object3D>;
  private readonly mixer: AnimationMixer;
  private readonly swaps: MaterialSwap[] = [];
  private readonly hips: Bone | undefined;
  private readonly spine: Bone | undefined;

  constructor(readonly asset: CharacterAsset, private readonly gear: GearFile | null, slots: Readonly<Record<GearSlotId, GearSlot>>, parent: Object3D, fx: Object3D, private readonly classId: number) {
    const { root } = asset;
    const [body] = asset.meshes as [SkinnedMesh];
    this.clips = asset.clips;
    const end = bakeEnd(asset, body, asset.clips[Anim.Death]!);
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
    const bare = DEFAULT_SHAPE[GEAR_HEROES[classId]!];
    this.worn = { helm: { shape: bare.helm, piece: null, model: null }, chest: { shape: bare.chest, piece: null, model: null } };
    this.shell = new HeroShell(asset.meshes, slots, gear?.parts);
    this.behind = new Silhouette(this.shell, body, root, tint);
    this.ghosts = new Afterimages(this.shell, body, tint);
    fx.add(this.ghosts.mesh);
    this.remains = new Remains(this.shell, end, parent);
    // Pieces are painted for the strength of relief that the body of their class has.
    const relief = (body.material as MeshStandardMaterial).normalScale.clone();
    for (const mesh of asset.meshes) {
      this.swaps.push(new MaterialSwap(mesh, this.skin(mesh.material as MeshStandardMaterial, tint, this.bodyDye.chest, this.bodyDye.helm, neckY), false));
      mesh.frustumCulled = false;
    }
    for (const id of GEAR_SLOTS) {
      const { geometry, surface } = slots[id];
      surface.normalScale.copy(relief);
      const mesh = new SkinnedMesh(geometry, surface);
      mesh.name = surface.name;
      mesh.bind(body.skeleton, body.bindMatrix);
      mesh.frustumCulled = false;
      mesh.visible = false;
      this.swaps.push(new MaterialSwap(mesh, this.skin(surface, tint, this.pieceDye[id]), false));
      body.add(mesh);
      this.slots[id] = mesh;
    }
    parent.add(root);
  }

  /** `head` and `neckY`: the dye that takes over above the neck. */
  private skin(src: MeshStandardMaterial, tint: Color, dye: GearUniforms, head = dye, neckY = 0): MeshStandardNodeMaterial {
    const m = new HeroMaterial(DARKEST[this.classId]);
    m.name = `hero ${src.name}`;
    m.side = src.side;
    const s = surfaceOf(src);
    const onHead = head === dye ? float(0) : (smoothstep(float(neckY - 0.04), float(neckY + 0.02), positionGeometry.y) as F);
    const cloth = mix(dye.cloth.rgb, head.cloth.rgb, onHead);
    const metal = mix(dye.metal.rgb, head.metal.rgb, onHead);
    const amount = mix(dye.amount, head.amount, onHead);
    const glow = mix(dye.glow.rgb, head.glow.rgb, onHead);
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

  /**
   * Shows what he wears: `looks` by slot, null for one that is still on its way, `bases` the items they stand for. Once per
   * change. Only numbers and contents move here, see wardrobe.ts. The game calls it for every change of his values too, a
   * level or a ring: then the shell need not be written again.
   */
  dress(looks: Readonly<Record<GearSlotId, Look | null>>, bases: Readonly<Record<GearSlotId, string | null>>, wardrobe: Wardrobe): void {
    const { classId, gear, dyed } = this;
    let changed = false;
    for (const id of GEAR_SLOTS) {
      const slot = wardrobe.slots[id];
      let now = looks[id];
      if (now?.model) wardrobe.fill(id, now.model);
      // What he wore stays on until the new piece is here, unless the other hero has taken its place.
      else if (!now && this.worn[id].model !== null && slot.model !== this.worn[id].model) now = wardrobe.bare(classId, id);
      if (!now) continue;
      const was = this.worn[id];
      if (now.shape === was.shape && now.model === was.model && bases[id] === dyed[id]) continue;
      changed = true;
      dyed[id] = bases[id];
      this.worn[id] = now;
      const itself = now.shape === bases[id];
      // A piece that stands for another base than its own takes its colours whole: nothing else tells the two apart.
      applyGear(this.pieceDye[id], itself ? null : bases[id], classId, 1);
      applyGear(this.bodyDye[id], now.model ? null : bases[id], classId, TAKES_DYE[classId]!);
    }
    if (!changed) return;
    const { helm, chest } = this.worn;
    const drawn = (own: Look, other: Look): Worn | null => (own.model && own.piece ? { model: own.model, triangles: pieceTriangles(own.piece, other.shape) } : null);
    const worn = { helm: drawn(helm, chest), chest: drawn(chest, helm) };
    for (const id of GEAR_SLOTS) {
      const w = worn[id];
      this.slots[id].visible = w !== null;
      if (w) this.slots[id].geometry.setDrawRange(0, w.triangles * 3);
    }
    if (!gear) return;
    const { start, end } = bodyRange(gear, helm.shape, chest.shape);
    this.asset.meshes[0]!.geometry.setDrawRange(start * 3, (end - start) * 3);
    this.shell.write(start, end, worn);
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
    this.ghosts.dispose();
    this.remains.dispose();
    this.shell.dispose();
    for (const m of this.swaps) m.restore();
    for (const id of GEAR_SLOTS) this.slots[id].removeFromParent();
    if (this.gear) this.asset.meshes[0]!.geometry.setDrawRange(0, Infinity);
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
/** Glow of the blade while he may give the Answer; 1 = the heaviest skill. He strikes from it, so it has to be seen from above. */
const ANSWER_HEAT = 2.2;
/** Clip share by which the trail starts before the first and ends after the last damage frame. */
const TRAIL_LEAD = 0.07;
const TRAIL_TAIL = 0.05;
/** Metres from the hero to the end of the trail, however long his blade is. The bright edge runs just inside (weapon-sweep). */
const SWEEP = 2.04;

const FADE: Readonly<Record<number, number>> = { [Anim.Idle]: 0.16, [Anim.Walk]: 0.12, [Anim.Run]: 0.1, [Anim.Evade]: 0.05, [Anim.Hit]: 0.05, [Anim.Death]: 0.1 };
const FADE_SKILL = 0.06;
/**
 * After a change of class the old hero stays for this long, in milliseconds, until the clothes of the new one are read: a
 * few frames when they are downloaded already. Otherwise he would stand there in other clothes and change them.
 */
const HOLD = 800;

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
  private readonly wardrobe: Wardrobe;
  /** The helm and the chest that he should wear. */
  private readonly bases: Record<GearSlotId, string | null> = { helm: null, chest: null };
  /** Something about them has changed since the last frame. */
  private stale = true;
  private heldSince = 0;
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
    this.wardrobe = Wardrobe.of(assets, () => { this.stale = true; });
    this.figures = assets.heroes.map((a, i) => new Figure(a, assets.gear[i] ?? null, this.wardrobe.slots, parent, fx, i));
    for (const w of assets.weapons.values()) this.rack(w);
    this.shell = new BarrierShell(fx);
    this.trail = new WeaponTrail(fx);
    this.showClass(ClassId.Penitent);
    this.dress(this.classId);
  }

  /** Makes a weapon ready to be held. */
  private rack(w: WeaponAsset): void {
    w.root.visible = false;
    w.root.traverse((o) => {
      const mesh = o as Mesh;
      if (!mesh.isMesh) return;
      this.weaponSwaps.push(new MaterialSwap(mesh, this.weaponMaterial(mesh.material as MeshStandardMaterial, w), true));
      mesh.userData.shadowless = true;
    });
    this.figures[0]!.sockets.right.add(w.root);
  }

  /** Puts the model of a weapon in the place of its shell. */
  async receive(real: WeaponAsset, pause: Pause): Promise<void> {
    const { weapons } = this.assets;
    const shell = weapons.get(real.base)!;
    const [to, from] = [onlyMesh(shell.root), onlyMesh(real.root)];
    const swap = this.weaponSwaps.find((s) => s.mesh === to)!;
    if (from && fits(swap.described, from)) {
      await pourPictures(swap.described, from, pause);
      pourVertices(to!.geometry, from.geometry);
      Object.assign(shell, { bladeFrom: real.bladeFrom, bladeTo: real.bladeTo, shell: false });
    } else {
      this.weaponSwaps.splice(this.weaponSwaps.indexOf(swap), 1);
      swap.restore();
      shell.root.removeFromParent();
      disposeTree(shell.root);
      weapons.set(real.base, real);
      this.rack(real);
    }
    this.stale = true;
  }

  /** Metal that heats up along the blade while a strong skill winds up. */
  private weaponMaterial(src: MeshStandardMaterial, w: WeaponAsset): MeshStandardNodeMaterial {
    const m = new HeroMaterial();
    m.name = `weapon ${w.base}`;
    m.side = src.side;
    const s = surfaceOf(src);
    // Read again with every draw, because a shell does not know its blade yet.
    const from = uniform(0).onObjectUpdate(() => w.bladeFrom - 0.05);
    const to = uniform(1).onObjectUpdate(() => w.bladeTo);
    const along = smoothstep(from, to, positionGeometry.y);
    m.colorNode = s.base;
    m.roughnessNode = s.rough;
    m.metalnessNode = s.metal;
    m.emissiveNode = s.glow.add(this.bladeHeat.rgb.mul(along).mul(fresnel(1.4).mul(0.9).add(bodyNoise(0.4).b.mul(0.5))));
    copyNormalMap(src, m);
    return m;
  }

  /** The next frame shows it. Not at once, because the game says what the new class wears before it says that it is the new class. */
  setEquipment(weaponBase: string | null, helmBase: string | null, armorBase: string | null): void {
    this.weaponBase = weaponBase;
    this.bases.helm = helmBase;
    this.bases.chest = armorBase;
    this.stale = true;
  }

  /** The shapes on the screen, for tests and the pages of dev/. */
  get shown(): Readonly<Record<GearSlotId, string>> {
    const { helm, chest } = this.figures[this.classId]!.worn;
    return { helm: helm.shape, chest: chest.shape };
  }

  /** When the pieces he wears are read, or known to be missing. The frame after that shows them. */
  ready(): Promise<void> {
    return this.wardrobe.ready();
  }
  /** Fetches the files of all other pieces in the background. */
  prefetch(): void {
    this.wardrobe.prefetch(this.classId);
  }

  private dress(classId: number): void {
    const want = this.figures[classId] ? classId : 0;
    const looks = { helm: this.wardrobe.look(want, 'helm', this.bases.helm), chest: this.wardrobe.look(want, 'chest', this.bases.chest) };
    if (want !== this.classId) {
      if (!looks.helm || !looks.chest) {
        const now = performance.now();
        this.heldSince ||= now;
        if (now - this.heldSince < HOLD) return;
      }
      this.showClass(want);
    }
    this.heldSince = 0;
    this.stale = false;
    this.figures[want]!.dress(looks, this.bases, this.wardrobe);
    this.holdWeapon();
  }

  private holdWeapon(): void {
    const { weapons } = this.assets;
    const want = weapons.get(this.weaponBase ?? '');
    // While a weapon is on its way he keeps the one in his hand, unless that belongs to the other class.
    const hands = this.weapon?.root.parent === this.figures[this.classId]!.sockets.right ? this.weapon : null;
    const next = (want?.shell ? hands : want) ?? weapons.get(DEFAULT_WEAPON[this.classId] ?? '') ?? null;
    const hand = this.figures[this.classId]!.sockets.right;
    if (next === this.weapon && next?.root.parent === hand) return;
    if (this.weapon) this.weapon.root.visible = false;
    this.weapon = next;
    if (!next) return;
    hand.add(next.root);
    next.root.visible = true;
    this.trail.clear();
  }

  private showClass(classId: number): void {
    this.classId = this.figures[classId] ? classId : 0;
    this.figures.forEach((f, i) => {
      f.asset.root.visible = i === this.classId;
      f.ghosts.clear();
    });
  }

  sync(w: World, alpha: number, dt: number): void {
    const h = w.hero;
    if (this.stale || h.classId !== this.classId) this.dress(h.classId);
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
    this.figures.forEach((g, i) => g.remains.sync(w.fallen, i === w.fallen.classId, x, z));
    this.shell.update(h, w.stats.maxHp, x, at.y, z, dt);
    this.step(w, x, z, dt);
  }

  /** In front of whoever covers him, if that one is large. */
  private step(w: World, x: number, z: number, dt: number): void {
    const e = w.enemies;
    let most = 0;
    let pull = 0;
    for (let i = 0; i < e.cap; i++) {
      if (e.life[i] === Life.Free) continue;
      const near = e.z[i]! - z;
      const radius = e.radius[i]!;
      const side = e.x[i]! - x;
      const height = ENEMIES[e.type[i]!]!.height * (e.scale[i] || 1);
      const limbs = LOOKS.found * (LIMBS[e.type[i]!] ?? 0);
      const share = Math.max(covered(side, near, radius, height), limbs && coveredByLimbs(side, near, limbs, height));
      if (share <= 0) continue;
      most = Math.max(most, share);
      pull = Math.max(pull, pullOf(near, Math.max(radius, limbs)));
    }
    this.ahead = damp(this.ahead, forward(most), AHEAD_SPEED, dt);
    // The distance is kept while he goes back, or he would sink into the body.
    if (most > 0) this.pull = pull;
    const on = this.ahead < 0.01 ? 0 : this.ahead * LOOKS.seen;
    U.ahead.value.set(this.pull * on, on);
  }
  private ahead = 0;
  private pull = 0;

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

    const step = runningStep(h);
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
      const { weight } = runningStep(h)!;
      on = phase > clip.hitStart - TRAIL_LEAD && phase < clip.hitEnd + TRAIL_TAIL;
      strength = TRAIL_STRENGTH[weight] * (def.shape === 'arc' ? 1 : 0.6);
      const l = TRAIL_LOOK[def.dtype] ?? TRAIL_WARM;
      if (on) this.trail.setLook(l);
      if (weight !== 'light' && phase < clip.hitEnd) want = weight === 'heavy' ? 1 : 0.45;
      if (want > 0) this.bladeHeat.value.copy(l.edge);
    }
    // A blow went through his evade: the steel glows until he has answered it, or until it is too late.
    if (h.answerT > 0 && !h.dead) {
      want = ANSWER_HEAT;
      this.bladeHeat.value.copy((h.classId === ClassId.Rimebinder ? TRAIL_FROST : TRAIL_WARM).edge);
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
        f.ghosts.snapshot();
      }
    }
    f.ghosts.update(dt);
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
    this.wardrobe.dispose();
    this.shell.dispose();
    this.trail.dispose();
  }
}
