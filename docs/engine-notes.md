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

## Changing a model without a hitch

A helm or a chest is written into buffers and textures that exist since the loading screen (`render/wardrobe.ts`). Measured in the built game over all combinations of both heroes, an empty slot included, and 55 more changes, eleven of them with a change of class, on WebGPU and WebGL2: no new pipeline, program, texture or buffer, and the same memory (`node scripts/gear-measure.mjs`, `--gl`).

* A new `image` of the **same size** on the same `Texture` with `needsUpdate` is copied into the texture on the GPU, and its mips are made again. Another size, or `needsUpdate` on a material, makes everything anew.
* `addUpdateRange` and `needsUpdate` on a `BufferAttribute` send only that range; `geometry.drawRange` is read at every draw.
* **Whole numbers:** WGSL has no integers of 8 or 16 bits, so on WebGPU three copies u8 and u16 attributes that are not normalised into a new 32 bit array at the first upload, and that array into `attribute.array`. Whoever kept the old one writes into nothing. Make such attributes `Uint32Array` from the start, and write through `attribute.array` every time. An index stays u16.
* A mesh without triangles is skipped by `precompile()`, and its pipeline is built at the first real draw. An empty slot therefore holds one triangle without a size while the loading screen is up, and is invisible afterwards.
* Decode pictures with `createImageBitmap` (off the main thread) and close them when the next one takes their place: 12.6 MB for a chest.
* **MSAA and varyings:** at the edge of a thin triangle a varying is taken outside of it, and a colour comes out below 0. `pow` of that is NaN, and one such pixel turned into a black block of 16 px in the half-size passes, on WebGL2 only. Decode colours in the vertex stage and `saturate()` what arrives.

## A model that comes later

Every enemy but the husk, and spare weapons, arrive while the game runs (`render/late.ts`). A shell takes part in `precompile()`: one triangle and pictures of one pixel. Then the model is poured into it, a picture or 3 ms of baked poses per frame. Measured on both backends: no new pipeline, module or program, and no longer frame than without.

* The shell keeps its materials, geometries and textures for good; only contents change. Any new material or texture object gives another cache key, and that is a shader built on the main thread.
* **Everything that decides about a shader has to be true of the shell already:** which maps there are, one shared picture for occlusion, roughness and metal, factors, side, attribute types. `fits()` compares it, and `tests/late.test.ts` holds the shells against the real files. GLTFLoader turns the green channel over (`normalScale.y = -1`) for a mesh without tangents. A model that does not fit still arrives, with its own materials and one hitch.
* A picture of another size needs `texture.dispose()` first, then the new `source` and `needsUpdate`; the bind groups follow by themselves. The shell must not use a `DataTexture`: that mark stays on the object, and three would upload an `ImageBitmap` as an array of numbers.
* An enemy may be in the world before his model is. He is drawn as his shell, and nobody sees it: `Views.lacksFoe` holds the game when he is close beside the picture. It asks the camera and not `sim/sight.ts`, whose picture is smaller than the one of a wide window, or of a player who has stepped back. Scripts that stop the loop of the game and step it themselves go past this, so they await `views.actors.prefetch()` first.
* Replaced attributes are picked up when names, array types and sizes stay the same. Whole numbers therefore are `Uint32Array` on both sides, see above.

## Paint on the ground

`render/ground-field.ts` holds the height of the ground as one 512 x 512 texture of half floats. `level-view.ts` bakes it once per level from the terrain, the floor pieces and the low props. Every warning, mark, crack and ring reads it twice:

* `groundUnder(xz)` in the vertex stage lifts the vertex over drifts and steps. A texel holds the highest corner of its square, so no ridge between two texels sticks out of the paint.
* `groundHolds(xz)` in the fragment stage ends the paint where the ground ends.

The depth buffer was the alternative. It would have needed a copy of the multisampled depth in the middle of the scene pass, and paint would have climbed the walls and the bodies that stand in it.

Tools that lay a floor of their own outside of the level must call `setGround(null)` (an endless plane at 0) and give the old field back afterwards, or nothing can lie on that floor.

## Snow on the ground

The snow of the first zone is one mesh with one draw (`snow-ground` in `render/terrain.ts`): a grid of 0.36 m, and the lip where it ends over a drop.

* **Where it ends.** `render/brink.ts` marks on a grid of 0.2 m what carries snow: the yard and the flat tops of the cliff pieces. It softens the marks, tears them with noise, drops islands and holes below 1.8 m2, and cuts the outline out of the rest. The points of the outline are then moved outwards by up to 7 cm; more than that, or inwards, uncovers corners of the rock. Last, `refine` sets a point into every long side and moves all of them by crumbs of 0.27 m, or the grid would leave corners with straight sides. On the screen, half of the runs that a ruler would call straight (to 1.5 cm) are shorter than 0.20 m and 9 of 10 shorter than 0.38 m; the longest in the zone is 0.89 m.
* **The lip** is a profile laid along that outline: from 0.9 m inside, over the brow, 0.27 m down. Behind it the grid drops steeply (`sink`), so it never looks out of the rock. The attribute `lip` tells the shader which is which: above 0 on the lip (its share of the way down, which gets blue and dark), below 0 the metres that the grid has fallen (bare rock, or white triangles hang in the drop). Clamp it in the shader: at the edge of a face it runs far past 1, and that was a white pixel. The lip lies up to 3.4 cm over the grid; `heightAt` knows that, or telegraphs would lie under it.
* The terrain therefore needs the geometry of `cliff_a` and `cliff_b` (4th argument of `createTerrain`). Before, the tops of these pieces were white plates that stuck out of the slope of the grid. That was the "cut paper". Now they get little snow of their own (`SWEPT` in level-view.ts), and the snow lies at least 10 cm over their highest corners. A cliff piece with a new shape needs no change here.
* **Far out** there is no lip: more than `SEEN` (5.5 m) from the floor the grid just drops into the fog. Its edge is still seen from the terraces, as a dark slope in the mist, so the ground there must not have a step. `whole` therefore goes from the hill to the drop over 1.5 m; when it jumped, 345 points of the grid stood up as black teeth. `tests/terrain.test.ts` looks for such fins.
* **What stands in the drop** (turret, fallen cornice, broken pillar) stands on a spur of rock as wide as its foot and `RIM` more. The foot comes from `solid` of the kit (`beside` in materials-env.ts).
* Triangles: the grid stops at 4 m below the yard, where the fog hides it. That pays for most of the lip.
* Faces of the lip that fold over in narrow places must not count for the normals. They pulled them down, which showed as dark hairlines.
* **Drifts** (`snow_drift_*`) wear the surface of the ground (`createDriftMaterial`), and are set as low as the lowest ground under their rim. What they add grows with their height above the ground: snow within 12 cm, light and shade within 34 cm, and some more on the large ones. Do not cut their rim with a mask: that was the saw. The snow of a drift ends within a few pixels, so the ground at its foot must be snow too: `wornPaths` keeps the worn way 0.2 to 0.85 m away from every drift.
* **Trodden ground** has one number, `depth` in `snowCover`: noise, plus the closeness of walls, minus the worn way (mask B). Snow turns grey first (`tread`), then wet (`slush`), then it is gone (`snowLeft`), last of all in the joints of the paving. The paving reaches further than the bare ground does, so that brown earth is no longer a rim but only a few spots. Off the ways the snow never gets thin (`untrodden`): dark crumbs there read as soot.
* Three measures of `scripts/parity/screen.mjs` hold the tones of snow and ways together: `snow-luma-p50` (89 on `--gl`, 88 on WebGPU, the limit is 90), `snow-hero-light` (1.7, at least 1.6; barer ways push it down) and `telegraph-colour` (brighter snow pushes it up). Measure all three after a change here, with `--all` and on both backends: with `--only` the first is one lower than in a complete run on `--gl`. `telegraph-colour` and `loot-landing-flash` also depend on which parts run in one call: `zones,depths,dangers` gives 147 where `zones,dangers` gives 157. Compare old and new with the same call.
* Slopes from screen derivatives (`slopeOf`, the thickness of a patch of snow) must be weighted with the snow. On wet stone they glitter as single orange pixels beside a fire.
* **Old footprints** are instances in the draw of the hero's prints. Their strength is stored as a negative time. They follow the same ways as the mask (`walkWays`), to the gates and stations only, and lie on floor only, never on a drift. Of the four who walked there, the outer two left the clear rows that lead on beside the paving.

## Under the crypt

`render/footing.ts` closes the hole around the built zones, two draws and 13,000 to 18,000 triangles, 40 to 50 ms while a level loads.

* **The masonry** is a grid of 0.4 m outside of the modules of the floor: a shoulder of 0.1 to 0.8 m nearly level with them, torn by noise, then the steep side down to the water. Nothing is laid where snow or the arena has an edge of its own. Its pattern runs along the slope (`uv`), or it smears.
* **The water** (`deep`) is found along the ray of sight, on a plane 6 m below the floor. The masonry, the water and the rim of the arena's own water all fade into it, so no edge shows where one ends. In the snow it is the plain `voidColor`. The thicker the air, the brighter the water: `crypt-fog` and `boss-fog` of the reference measure exactly these pixels.
* Both do their own fog. The fog of the scene fades everything below the floor into one colour, which was the flat slab.
* The alpha of the baked light (`bakeGlow`) is what the pool of a weak moonbeam lacks. Shaders lift the light there in its own colour, so the stones show in it.

## Other rules of the picture

* The trail of a swing ends at a fixed distance from the hero (`SWEEP` in hero-view.ts), not at a share of the blade. Every new sword model moved the edge otherwise: 2.08 m instead of 1.8 +/- 0.2 after one re-export.
* The hero behind something: `render/silhouette.ts` draws his shell (`HeroShell`, body and gear in one mesh) a second time with `depthFunc: GreaterDepth`, moved 0.9 m towards the camera along the view ray. Only what stands further in front of him than that hides him, so his own arms and cloak never do. It throws his shadows too, in the place of his meshes. Two things about the copy are easy to lose:
  * It is blended without depth, so the order of the triangles decides what covers what. The files are sorted for gear, helm first; the shell puts the parts back into the order of their first vertex.
  * Its colour is read from the pictures of body, helm and chest, and a 0 or 1 per vertex picks one of the three. A picture must not be read inside a branch, so all are read. One colour per vertex looked like a cheaper way and was not good enough; decoded in the fragment stage it also gave black blocks on WebGL 2, where MSAA takes varyings beyond the edge of a triangle.
* The hero behind somebody **large** (`render/ahead.ts`): his own materials move their depth along the view ray, and nothing else, until he is in front of the body. Place on the screen, light, fog and the order of his parts stay as they are. The copy above cannot do that: made brighter, it showed his parts in the order of its triangles. `setupModelViewProjection` in `HeroMaterial` is the place; moving `positionView` instead would move him away from his lamps. A dark soft spot between him and the body keeps the two apart. The crowd is moved on the GPU, so nobody knows on the CPU where an arm is: a great enemy counts as far as his limbs can reach (`LIMBS`), and the hero is in front of him anywhere in that circle. Where nothing covers him he looks the same as without it.
* Colours that change with a setting are uniforms (`LiveRamp` in `vfx/shared.ts`), and the strength of white flashes is `U.flashes`. Neither builds a pipeline. Warnings must stay out of `U.flashes`: pass `warns` to `blended`.
* Depth-aware upsampling of the occlusion: where none of the half-size samples has the depth of the pixel, the result must be "free". Sum and weight start at the same tiny value; with a sum from 0 every such pixel at the edge of a body turned black, which shows as pepper in front of bright air.
* Haze takes contrast, not brightness: `stage.ts` mixes a copy of the scene at a fifth of its size into what lies more than 8 % further away than the hero. Enemies in the far row must stay readable, so the share ends at 83 %. Two things decide whether it looks like air:
  * Distance is that of the **foot** of a point, not of the point. The top of a wall 6 m behind the hero is as near to the camera as he is, and stayed sharp above soft ground. `rise` in a mood says how much a metre of height counts: 0.74 (the sine of the pitch) is exactly the foot, the crypt has 1.5 because its walls reach the upper edge, the arena has 0 so that the head of a boss stays sharp.
  * The small copy is averaged as `c / (1 + luma)` and read with four taps. Averaged plainly, one flame turns 25 pixels white after the tone curve, and far candles looked like a handful of squares.
* The light in the air of a moon shaft is drawn in front of whoever stands in it. No limit in his material can take that veil away, so the shaft thins out in front of the hero (`fixtures.ts`).
* `limited()` in `crowd.ts` caps strong light on bodies. Enemies cap their brightness; the hero caps the light alone (`surfaceBrightness`), so that the pattern of his cloth keeps its contrast. Its argument is the least a surface counts for. Everything darker than that is pressed to one brightness: mail with a mean of 0.03 became a flat patch at 0.12 whenever he struck with his back to the camera. A smaller value keeps the pattern and costs brightness in strong light, so only the Penitent has 0.03.
* The fog lies between the camera and a body as well. In the arena that is 36 % of its colour 5 m behind the hero, and it was half of what one saw of Wystan: neither the colour of his lid nor a cap on his light could make him dark. A type with a row in `LOOKS` (`crowd.ts`) takes `atmosphere()` itself, after the cap, and keeps only a share of it: half at the feet, 15 % from 3.4 m up.
* `U.foe` is the middle of the great enemy. The moon shaft thins out in front of him as it does in front of the hero.
* How bright a great enemy is: the same pixels with and without his draw, mean encoded luminance with / without, eight directions, in the middle of the arena and 7 m aside, hero 5.2 m in front of him, idle. Wystan stays at or below 0.65 of the floor in every phase. His glow follows `phase` 0, 1, 2, so the last phase is measured with 2.
