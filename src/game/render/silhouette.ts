import { CustomBlending, GreaterDepth, MeshBasicNodeMaterial, OneFactor, OneMinusSrcAlphaFactor, SkinnedMesh, type Color, type MeshStandardMaterial, type Node } from 'three/webgpu';
import { modelViewMatrix, mrt, normalize, positionLocal, vec3, vec4 } from 'three/tsl';
import { fresnel, surfaceOf } from './crowd';

/**
 * Draw order among the solid things: the level and the crowd are at 0, the ground at 1. The hidden hero comes after them,
 * when only others are in the depth buffer, and the hero himself last, so that he never shows through his own body.
 */
export const HERO_ORDER = 3;
const HIDDEN_ORDER = 2;

/**
 * Metres along the view ray that something must stand in front of the hero before it counts as hiding him: grass, rubble
 * and the arm of an enemy at his feet stay solid.
 */
const CLEAR = 0.9;
/** How much one layer of him hides of what stands in front. */
const COVER = 0.62;

/** Draws only what lies more than CLEAR behind the opaque scene. */
class HiddenMaterial extends MeshBasicNodeMaterial {
  override setupPositionView(): Node {
    const v = modelViewMatrix.mul(vec4(positionLocal, 1)).xyz;
    // Along the ray: every vertex keeps its place on the screen.
    return v.sub(normalize(v).mul(CLEAR));
  }
}

/**
 * The hero where a body or a wall covers him: his own cloth and iron, dim and half transparent, with a thin edge in the
 * colour of his class. It never blooms. One draw per skinned mesh of the hero, and hardly a pixel while he is in the open.
 */
export class Silhouette {
  private readonly copies: SkinnedMesh[] = [];

  /** Reads the colours of `meshes` from the materials they wear now: call it before those are replaced. */
  constructor(meshes: readonly SkinnedMesh[], tint: Color) {
    for (const mesh of meshes) {
      // Blended, but sorted with the solid things: not `transparent`.
      const m = new HiddenMaterial({ depthWrite: false, depthFunc: GreaterDepth, blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor });
      m.name = 'hero behind something';
      m.fog = false;
      m.premultipliedAlpha = true;
      const own = surfaceOf(mesh.material as MeshStandardMaterial).base.rgb;
      m.outputNode = vec4(own.mul(0.3).add(vec3(tint.r, tint.g, tint.b).mul(fresnel(3).mul(0.2))), COVER);
      m.mrtNode = mrt({ normal: vec4(0), emissive: vec4(0, 0, 0, COVER) });
      const copy = new SkinnedMesh(mesh.geometry, m);
      copy.name = `${mesh.name} behind something`;
      copy.bind(mesh.skeleton, mesh.bindMatrix);
      copy.frustumCulled = false;
      copy.renderOrder = HIDDEN_ORDER;
      mesh.add(copy);
      this.copies.push(copy);
    }
  }

  dispose(): void {
    for (const c of this.copies) {
      c.removeFromParent();
      (c.material as MeshBasicNodeMaterial).dispose();
    }
  }
}
