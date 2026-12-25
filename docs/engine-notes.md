# Engine notes (Three.js r188, measured on this machine)

Measured in a spike before the build, headless Chromium, 1920x1080, Apple M4: 40 skinned instances, 10 point lights, 2048 shadow map, MSAA 4x, MRT, half-resolution GTAO and bloom: 3.4 ms per frame on WebGPU, 14 ms on the WebGL2 fallback.

* `PostProcessing` is now `RenderPipeline`; `pass(scene, camera, { samples: 4 })`; `renderer.render()` after `await renderer.init()`. `PCFSoftShadowMap` is gone: use `PCFShadowMap`. `renderAsync` and `trackTimestamp` are gone (`GPUTimer`).
* Import classes from `three/webgpu` and nodes from `three/tsl`. Never from `three` in the same bundle: that loads the core twice.
* MRT: `scenePass.setMRT(mrt({ output, normal: normalView, emissive }))`; bloom reads only the `emissive` texture, so bright snow does not glow. `ao(depth, normal, camera)` with `resolutionScale = 0.5`.
* **Crowd skinning that works** (one draw call per enemy type, correct normals and shadows, both backends): a plain `Mesh` with `InstancedBufferGeometry`, bone matrices as 3 RGBA32F texels per bone, one row per baked frame. Set everything in `material.positionNode`, because the shadow pass reuses `positionNode` but not `setupPosition` overrides:

```ts
material.positionNode = Fn(() => {
  const idx = attribute('skinIndex', 'uvec4'), w = attribute('skinWeight', 'vec4');
  const rowOf = (k: number) => ['x', 'y', 'z', 'w'].map(c => textureLoad(tex, ivec2(int(idx[c]).mul(3).add(k), row)).mul(w[c])).reduce((a, b) => a.add(b)).toVar();
  const r0 = rowOf(0), r1 = rowOf(1), r2 = rowOf(2);
  const xf = v => vec3(r0.dot(v), r1.dot(v), r2.dot(v)).toVar();
  const p = xf(vec4(positionLocal, 1)), n = xf(vec4(normalLocal, 0));
  normalLocal.assign(normalize(rotateY(n)));   // must be assigned here, not via normalNode
  return rotateY(p).add(instancePosition);
})();
```

* TSL trap: two accumulators updated side by side with `addAssign` in one JS loop: the second one was silently dropped from the shader. Sum plain expressions with `.add()` instead. When something renders black, dump the shader: `(await renderer.debug.getShaderAsync(scene, camera, mesh)).vertexShader`.
* Headless Chromium runs real WebGPU with `--enable-unsafe-webgpu --use-angle=metal --ignore-gpu-blocklist`. The cached build is `~/Library/Caches/ms-playwright/chromium-1259`.
* Scripts that drive a browser need a hard time limit: a page that throws at start never paints and hangs the screenshot.

## Transparent effects and the render targets (measured 2026-12-25)

The scene pass writes three targets: `output`, `normal` (read by ambient occlusion) and `emissive` (read by bloom). In r188 only `output` blends by default (`MRTNode.getBlendMode`), so a transparent quad overwrites the other two and shows as a dark rectangle.

- `stage.ts` blends `normal` and `emissive` like the material (`setBlendMode` with `MaterialBlending`) and writes both with the surface's own alpha. Any target added later needs the same. Blend modes on a material's own `mrtNode` are ignored, only the pass counts.
- Materials that glow or must not touch ambient occlusion set `mrtNode = mrt({ normal: vec4(0), emissive: vec4(glow, alpha) })`. One material that both covers and glows: `premultipliedAlpha = true`, `outputNode = vec4(rgb * a + glow, a)`, same `mrtNode`.
- Additive materials need that `mrtNode` too (without it they add their normal to the occlusion input) and `fog = false`.

Largest pixel change (of 255) caused by an effect that should be invisible, same on WebGPU and WebGL2 (within 1):

| | before | now, no `mrtNode` | now, with `mrtNode` |
|---|---|---|---|
| alpha-blended, alpha 0 | 216 | 0 | 0 |
| additive, black | 216 | 5 to 6 | 1 (fog) |

Check: `node scripts/shot.mjs "dev/blend-check.html?gl=0" artifacts/blend/x.png --ready "window.__ready&&window.__check" --eval "window.__check()"`; the "rule" rows must stay at max 1.

Update: `stage.ts` now treats additive materials by itself (no normal, and fog swallows their light instead of adding its colour), and the check holds film grain and fog still. All four rows read 0 on WebGPU and WebGL2, with and without `mrtNode`, and must stay there. A material still needs its own `mrtNode` to bloom.

* Measuring the WebGL2 fallback: `GPUTimer` reports 3 to 4 times too much there (31 ms for frames that take 8.5 ms). Render 30 frames back to back, then `readPixels`, and divide. On WebGPU timer and clock agree.
* Shadow layers: a shadow camera whose mask is only layer 0 silently takes the mask of the view camera. The key light sets an unused extra layer to prevent that; low props (`layers.set(HERO_SHADOW_LAYER)`) then cost one shadow draw instead of two.
* The camera keeps the wide boss framing as long as the fight lasts, wherever the hero is put. Take pictures of other zones before the arena, or in a page of their own.

## Shared data in shaders

* A uniform array that several shaders read must be in the group of the frame: `uniformArray(DATA, 'vec4').setGroup(renderGroup)`. Three does not refresh the own uniforms of a mesh whose material has no nodes (`needsRefresh` of its render object says no), so an array in the default group keeps the values of the first frame there, and lamps stand still or stay dark on some meshes only.
* Point lights: WebGPU sorts them into clusters with a compute pass. WebGL2 has no compute shader, so there `lights.ts` runs one loop over the pool of fixtures and flashes and skips every light out of reach. Light that does not go through the pool does not exist on WebGL2, so compare both backends after each change to the lamps.
* `userData.shadowless` keeps a mesh out of the shadow map of the hero light only. It still casts the shadow of the key light.

## Paint on the ground

`render/ground-field.ts` holds the height of the ground as one 512 x 512 texture of half floats. `level-view.ts` bakes it once per level from the terrain, the floor pieces and the low props. Every warning, mark, crack and ring reads it twice:

* `groundUnder(xz)` in the vertex stage lifts the vertex over drifts and steps. A texel holds the highest corner of its square, so no ridge between two texels sticks out of the paint.
* `groundHolds(xz)` in the fragment stage ends the paint where the ground ends.

The depth buffer was the alternative. It would have needed a copy of the multisampled depth in the middle of the scene pass, and paint would have climbed the walls and the bodies that stand in it.

Tools that lay a floor of their own outside of the level must call `setGround(null)` (an endless plane at 0) and give the old field back afterwards, or nothing can lie on that floor.

## Other rules of the picture

* The trail of a swing ends at a fixed distance from the hero (`SWEEP` in hero-view.ts), not at a share of the blade. Every new sword model moved the edge otherwise: 2.08 m instead of 1.8 +/- 0.2 after one re-export.
* The hero behind something: `render/silhouette.ts` draws his meshes a second time with `depthFunc: GreaterDepth`, moved 0.9 m towards the camera along the view ray. Only what stands further in front of him than that hides him, so his own arms and cloak never do. The colours come from the materials that the loader made, so it has to be built before they are replaced.
* Colours that change with a setting are uniforms (`LiveRamp` in `vfx/shared.ts`), and the strength of white flashes is `U.flashes`. Neither builds a pipeline. Warnings must stay out of `U.flashes`: pass `warns` to `blended`.
* Depth-aware upsampling of the occlusion: where none of the half-size samples has the depth of the pixel, the result must be "free". Sum and weight start at the same tiny value; with a sum from 0 every such pixel at the edge of a body turned black, which shows as pepper in front of bright air.
* Haze takes contrast, not brightness: `stage.ts` mixes a copy of the scene at a fifth of its size into what lies more than 8 % further away than the hero. Enemies in the far row must stay readable, so the share ends at 83 %. Two things decide whether it looks like air:
  * Distance is that of the **foot** of a point, not of the point. The top of a wall 6 m behind the hero is as near to the camera as he is, and stayed sharp above soft ground. `rise` in a mood says how much a metre of height counts: 0.74 (the sine of the pitch) is exactly the foot, the crypt has 1.5 because its walls reach the upper edge, the arena has 0 so that the head of a boss stays sharp.
  * The small copy is averaged as `c / (1 + luma)` and read with four taps. Averaged plainly, one flame turns 25 pixels white after the tone curve, and far candles looked like a handful of squares.
* The light in the air of a moon shaft is drawn in front of whoever stands in it. No limit in his material can take that veil away, so the shaft thins out in front of the hero (`fixtures.ts`).
* `limited()` in `crowd.ts` caps strong light on bodies. Enemies cap their brightness; the hero caps the light alone (`surfaceBrightness`), so that the pattern of his cloth keeps its contrast.
* The fog lies between the camera and a body as well. In the arena that is 36 % of its colour 5 m behind the hero, and it was half of what one saw of Wystan: neither the colour of his lid nor a cap on his light could make him dark. A type with a row in `LOOKS` (`crowd.ts`) takes `atmosphere()` itself, after the cap, and keeps only a share of it: half at the feet, 15 % from 3.4 m up.
* `U.foe` is the middle of the great enemy. The moon shaft thins out in front of him as it does in front of the hero.
* How bright a great enemy is: the same pixels with and without his draw, mean encoded luminance with / without, eight directions, in the middle of the arena and 7 m aside, hero 5.2 m in front of him, idle. Wystan stays at or below 0.65 of the floor in every phase. His glow follows `phase` 0, 1, 2, so the last phase is measured with 2.
