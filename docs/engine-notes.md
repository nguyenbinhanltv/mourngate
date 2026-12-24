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
