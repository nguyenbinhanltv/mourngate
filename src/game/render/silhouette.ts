import { CustomBlending, DoubleSide, GreaterDepth, Mesh, MeshBasicNodeMaterial, OneFactor, OneMinusSrcAlphaFactor, PlaneGeometry, SkinnedMesh, type Color, type Material, type Node, type Object3D } from 'three/webgpu';
import { float, mix, modelViewMatrix, mrt, normalize, positionGeometry, positionLocal, smoothstep, uint, uv, varying, vec2, vec3, vec4, vertexIndex } from 'three/tsl';
import { fresnel, surfaceOf } from './crowd';
import type { HeroShell } from './hero-shell';
import { U } from './uniforms';

/**
 * Draw order among the solid things: the level and the crowd are at 0, the ground at 1. The hidden hero comes after them,
 * when only others are in the depth buffer, and the hero himself last, so that he never shows through his own body.
 */
export const HERO_ORDER = 3;
const HIDDEN_ORDER = 2;
const SHADE_ORDER = 1.5;

/**
 * Metres along the view ray that something must stand in front of the hero before it counts as hiding him: grass, rubble
 * and the arm of an enemy at his feet stay solid.
 */
const CLEAR = 0.9;
/** How much one layer of him hides of what stands in front. */
const COVER = 0.62;
/** The shade behind him when he is drawn in front of somebody large (ahead.ts): half its width and height in metres, the height of its middle, and how dark it is there. */
const SHADE = { wide: 1.05, high: 1.25, at: 0.95, dark: 0.66 } as const;

/** Draws only what lies more than CLEAR behind the opaque scene. */
class HiddenMaterial extends MeshBasicNodeMaterial {
  override setupPositionView(): Node {
    const v = modelViewMatrix.mul(vec4(positionLocal, 1)).xyz;
    // Along the ray: every vertex keeps its place on the screen.
    return v.sub(normalize(v).mul(CLEAR));
  }
}

/** A soft dark spot that turns to the camera and lies on whatever stands in front of the hero, and on nothing else. */
class ShadeMaterial extends MeshBasicNodeMaterial {
  override setupPositionView(): Node {
    const middle = modelViewMatrix.mul(vec4(0, SHADE.at, 0, 1)).xyz;
    return middle.add(vec3(positionGeometry.x.mul(SHADE.wide), positionGeometry.y.mul(SHADE.high), 0)).sub(normalize(middle).mul(CLEAR));
  }
}
/** Only where something stands in front. Blended, but sorted with the solid things: not `transparent`. */
export const BLENDED = { depthWrite: false, depthFunc: GreaterDepth, blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor } as const;

/**
 * The hero where a body or a wall covers him: his own cloth and iron, dim and half transparent, with a thin edge in the
 * colour of his class. It never blooms, and hardly a pixel of it is drawn while he is in the open. The same mesh throws
 * his shadow for the body and for all he wears.
 */
export class Silhouette {
  private readonly copy: SkinnedMesh;
  private readonly shade: Mesh;

  /** `body` is the first mesh of the hero, whose skeleton moves the shell, `root` stands where he stands. */
  constructor(shell: HeroShell, body: SkinnedMesh, root: Object3D, tint: Color) {
    const m = new HiddenMaterial(BLENDED);
    m.name = 'hero behind something';
    m.fog = false;
    m.premultipliedAlpha = true;
    // The shadow as the body itself would throw it: three takes the back of a mesh, or both sides of one that has two.
    if ((body.material as Material).side === DoubleSide) m.shadowSide = DoubleSide;
    // Each triangle lies in one block of the shell, so `on` is 0 or 1 all over it. All pictures are read everywhere: a
    // choice between them may not stand in a branch, and only what a wall covers is drawn at all.
    const own = shell.surfaces.reduce<Node<'vec3'> | null>((below, { from, surface }) => {
      const colour = surfaceOf(surface).base.rgb as Node<'vec3'>;
      if (!below) return colour;
      const on = varying(vertexIndex.greaterThanEqual(uint(from)).select(float(1), float(0)));
      return mix(below, colour, on) as Node<'vec3'>;
    }, null)!;
    m.outputNode = vec4(own.mul(0.3).add(vec3(tint.r, tint.g, tint.b).mul(fresnel(3).mul(0.2))), COVER);
    m.mrtNode = mrt({ normal: vec4(0), emissive: vec4(0, 0, 0, COVER) });
    this.copy = new SkinnedMesh(shell.geometry, m);
    this.copy.name = `${body.name} behind something`;
    this.copy.bind(body.skeleton, body.bindMatrix);
    this.copy.frustumCulled = false;
    this.copy.castShadow = true;
    this.copy.renderOrder = HIDDEN_ORDER;
    body.add(this.copy);
    const s = new ShadeMaterial(BLENDED);
    s.name = 'shade behind the hidden hero';
    s.fog = false;
    s.premultipliedAlpha = true;
    const dark = smoothstep(float(1), float(0.35), uv().sub(vec2(0.5)).mul(2).length()).mul(SHADE.dark).mul(U.ahead.y);
    s.outputNode = vec4(0, 0, 0, dark);
    s.mrtNode = mrt({ normal: vec4(0), emissive: vec4(0, 0, 0, dark) });
    this.shade = new Mesh(new PlaneGeometry(2, 2), s);
    this.shade.name = s.name;
    this.shade.frustumCulled = false;
    this.shade.renderOrder = SHADE_ORDER;
    root.add(this.shade);
  }

  dispose(): void {
    for (const mesh of [this.copy, this.shade]) {
      mesh.removeFromParent();
      (mesh.material as Material).dispose();
    }
    this.shade.geometry.dispose();
  }
}
