# studio

Read-only audit of aaa-studio at main a94eae8f. The tree was clean before and after, and I built, ran and wrote nothing there.

1. No path in the studio delivers the MOURNGATE contract today. The trial game connector was removed on 2026-12-23. What remains is a hash-checked release folder format (`tt-bundle/1`) plus loose files, so the game needs its own converter.

2. Characters are finished VRM 1.0 files, with lod0/1/2 GLBs in metres. The LOD tool deletes animations and nothing adds `Socket_RightHand`-style nodes. Clips must be merged and sockets added at import. The only animated characters on disk, HIYUKI and Ta Hoi Yen, are private.

3. Event data exists as seconds in the TypeScript `Clip` type or as GLB animation `extras.hits` frames. There is no `anim-events.json`. Footsteps exist only as optional `footLocks`.

4. VFX is the largest gap. Every effect is GLSL for WebGL2, and the studio's own research says WebGPURenderer rejects ShaderMaterial. Reuse the spec, timing and frame-seek idea, and write new TSL modules. No studio or vendor effect runs as it stands.

5. Audio maps best. The 15-slot registry already has cooldown, voice cap, pitch spread and gain. Categories and the spatial flag are missing, and WAVs must be rendered with the studio's script. The foley bank (53 clips, 48 kHz mono) is CC0.

6. Licence: the code is AGPL-3.0. Models, clips, sound and pictures are all rights reserved unless a file's record says otherwise. Without a further decision from the user, copy only the CC0 foley. The 10 project-made files need the user's recorded approval. HIYUKI, katana, saya, dummy, Ta Hoi Yen, voices and studio source must stay out.

Checked: all 59 files in assets.json match their recorded byte sizes and SHA-256. Not checked: whether any release is published, because I did not open the studio's private data folder. I also did not run any studio test, exporter or LOD job.

## Targets

* **CHAR-01** Character scale, up axis and pivot: 1 unit = 1 m, Y up, feet at y = 0, root at 0,0,0 with identity rotation and scale 1 m (high; aaa-studio/public/assets/hiyuki/HIYUKI.glb; aaa-studio/public/assets/dummy.glb)
  method: Game contract compared with GLB headers read by my own reader. HIYUKI.glb lower-body min y = 0.0 and top about 1.708. dummy.glb breaks the rule: its node carries translation y 0.96 and scale 0.975.
  accept: Validator computes the rest-pose bounding box: abs(min.y) <= 0.01 m, height within 3% of the height declared in the asset record, root TRS is identity. Fail the import otherwise.
* **CHAR-02** Forward axis: +Z axis (high for the baker and VRM rule, medium for HIYUKI (inferred from bounds); aaa-studio/projects/studio-demo/pipelines/ta-hoi-yen/bake.mjs:108-116)
  method: VRM 1.0 faces +Z in glTF space. The studio's baker moves the root along +Z (bake.mjs:113-114). HIYUKI bounds put hair and cape at -Z, face at +Z. The katana GLB differs: blade along -Z, edge +Y (docs/production/assets.md:22).
  accept: In the rest pose, cross(world up, characterRight) has dot >= 0.98 with +Z, where characterRight = normalize(rightUpperArm - leftUpperArm), giving (-1,0,0) for a +Z-facing character; the validator must therefore test cross(characterRight, up). A run clip with root motion must have a positive z delta.
* **CHAR-03** Required sockets: Socket_RightHand, Socket_LeftHand, Socket_Chest, Socket_Head, Socket_Ground node names (high; aaa-studio/projects/studio-demo/content/weapons/xuyen-vu.ts:173-182; aaa-studio/.agents/skills/aaa-combat-vfx/references/motion-vfx.md)
  method: git grep for Socket_ across the studio. It uses Socket_Hand_R, Socket_Hand_L, Socket_Weapon_Base and Socket_Weapon_Tip on the Xuyen-Vu weapon; other names appear only in skill text. HIYUKI uses bones katana_grip.R and katana_hip.L.
  accept: All 5 names occur exactly once after compression and LOD. Hand, chest and head sockets are descendants of the matching bones. Socket_Ground is a child of the root and stays at world y = 0 +/- 0.01 m in every sampled frame.
* **CHAR-04** LOD triangle tiers: LOD0 <= 100000; LOD1 25000-45000; LOD2 10000-20000 triangles (high as studio limits; not tested for horde scenes; aaa-studio/pipelines/avatar/lod.mjs:25)
  method: Read from the LOD tool's LIMITS constant
  accept: Sum of index counts / 3 per file falls in the tier. report.json has passed = true and source equal to the SHA-256 of the VRM. Horde enemies need a lower game-specific budget, to be set by profiling.
* **CHAR-05** LOD switch distances used by the studio: 0 / 6 / 15 m from camera (high as a studio value; low as a fit for an isometric camera; aaa-studio/pipelines/avatar/lod.mjs:27)
  method: Read from the DISTANCES constant. These suit a close third-person camera.
  accept: Do not copy the distances. Pick LOD by projected height: at 1280x720 the selected level's silhouette overlap with LOD0 is >= 0.98 for LOD1 and >= 0.96 for LOD2 (the studio's outline limits).
* **CHAR-06** Clip presence and names: idle, run, dash, atk1, atk2, atk3, hit, death (game names, lower case) clip names (high for what exists; the required game list is a proposal; aaa-studio/projects/studio-demo/content/characters/ta-hoi-yen-motion.ts:12-43)
  method: Ta Hoi Yen takes are idle, run, dash, atk1-3, combo. HIYUKI.glb clips are cheer, idle, ue_katana_iai, walk, wave_goodbye_01. No hit or death clip appears in either set. The LOD tool deletes animations (lod.mjs:128).
  accept: Every name listed in anim-events.json exists in the GLB with a duration difference <= 1/60 s, and every combat clip in the GLB has an entry. Loop clips: first and last pose differ <= 1 mm at hands and feet after removing travel.
* **ANIM-01** anim-events.json base form: per clip: fps, frames, loop, travel, events[] with type, frame and derived normalized time t frames plus 0-1 (high that the sources hold these fields; aaa-studio/packages/project-api/scene.ts:15-42; aaa-studio/projects/studio-demo/pipelines/ta-hoi-yen/bake.mjs:140-144)
  method: Proposal that merges two studio forms: Clip in seconds, and baked GLB animation extras {fps, frames, loop, travel, hits, minTipY}
  accept: Schema check: 0 <= frame <= frames, abs(t - frame/frames) <= 0.001, events sorted, type in the 6 allowed values, each hit_start paired with a later hit_end, cancel_window start < end <= frames.
* **ANIM-02** Event delivery: Each event fires exactly once per pass, on the interval (previous, current] count (high; aaa-studio/.agents/skills/aaa-combat-vfx/references/motion-vfx.md)
  method: Rule from the studio's motion-vfx reference, summarised
  accept: Sim test at 30, 60 and 120 fps plus one 250 ms stall gives the same event list, no repeats during hit-stop, loop splits handled, and one impact cue per confirmed hit.
* **ANIM-03** Hit window width in the studio's sword takes: hit frame +/- 5 at 60 fps, about 167 ms frames (high as studio data; starting value for the game; aaa-studio/projects/studio-demo/content/characters/ta-hoi-yen-motion.ts:12-43)
  method: Read from the take definition. Hits are atk1 f17, atk2 f13, atk3 f24 (local frames).
  accept: Imported light attack: hit_end - hit_start = 10 frames +/- 1 at 60 fps, and the peak weapon-tip speed frame lies inside the window.
* **ANIM-04** Cancel window start: hit frame + 10 at 60 fps, about 167 ms after contact frames (high for the start; the end is a proposal; aaa-studio/projects/studio-demo/content/characters/ta-hoi-yen-motion.ts:12-43; aaa-studio/packages/project-api/scene.ts:27)
  method: Same take definition. The studio stores only the start; the game needs an end, proposed as the clip end.
  accept: Sim test: input one tick before the start does not branch unless buffered; at the start and one tick after, it does.
* **ANIM-05** Hit-stop on primary melee hits: 50 / 55 / 80 for attacks 1 / 2 / 3; the skill suggests trying 50-80 ms (high as studio values; compare with the reference video measurements before fixing them; aaa-studio/docs/production/animation.md)
  method: Read from docs/production/animation.md and the motion-vfx reference
  accept: The animation clock is frozen for the chosen time +/- 1 tick on a confirmed hit and for 0 ms on a miss. Exactly one system owns the freeze.
* **ANIM-06** Dash invulnerability: 340 of a 700 ms dash (42 frames at 60 fps), 2.35 m travel ms and m (high as studio data; for a slower ARPG it is only a starting point; aaa-studio/docs/production/animation.md; aaa-studio/projects/studio-demo/content/characters/ta-hoi-yen-motion.ts:12-43)
  method: Read from the fighter documentation and take definition
  accept: Sim test: damage applied at t < i-frame end is ignored, at t >= end it lands; dash distance matches the configured value within 1%.
* **ANIM-07** Foot sliding on planted feet: <= 2 mm (high as a studio limit; aaa-studio/.agents/skills/aaa-combat-animation/references/delivery.md)
  method: Limit from the studio's animation delivery reference
  accept: Sample the sole point during each planted span at 60 Hz with travel added: horizontal drift <= 2 mm for hero clips. A looser limit such as 10 mm for horde enemies is my estimate, not a studio number.
* **VFX-01** Effect module interface: create(), update(dt, progress), trigger(opts), dispose() functions (high; aaa-studio/packages/vfx/seek.d.mts:4-20; aaa-studio/packages/vfx/frame-sample.mjs:41-107)
  method: Compared with the studio contract create(T,{impact,frames,fps,seed}) returning {root, frames, fps, markers, seek(frame,{outcome,cancelAt}), dispose()}. The studio contract has no update, trigger or uProgress.
  accept: Type test for all four functions. For equal seed and progress, transforms and uniforms are identical whether reached by stepping or by a jump. trigger() on a live instance restarts it without allocating. After dispose() root.parent is null and geometry/material counts return to the baseline.
* **VFX-02** WebGPU compatibility: 0 ShaderMaterial, RawShaderMaterial or onBeforeCompile uses in game source count (high; aaa-studio/docs/research/webgpu.md:15-19)
  method: The studio trial records that WebGPURenderer rejects ShaderMaterial and ignores onBeforeCompile silently. It counts 175 ShaderMaterial lines in 31 files in its own library and 801 in 98 vendor files. I found no three/webgpu or three/tsl use in the studio.
  accept: Lint: grep -rE "ShaderMaterial|onBeforeCompile" over game src returns nothing. The browser console shows no 'is not compatible' message with every effect played once.
* **VFX-03** Three-phase structure: anticipation -> impact -> aftermath, boundaries 0 < tImpact < tAftermath < 1 normalized progress (high for the studio beats; the merge is a proposal; aaa-studio/packages/vfx/spec.mjs:19-122)
  method: The studio uses 5 beats: anticipation, motion, impact, secondary, dissipation. Mapping: anticipation + motion -> anticipation; impact -> impact; secondary + dissipation -> aftermath.
  accept: The brightest frame of the effect-only render falls within 1 frame of tImpact at 60 fps. At progress 1 the effect draws no visible pixel. On a miss, no impact layer is drawn.
* **VFX-04** Pipelines compiled during combat: 0 new pipelines (high; aaa-studio/docs/research/webgpu.md; aaa-studio/docs/production/vfx.md)
  method: The studio's rule is no shader program linked mid-fight. Its WebGPU trial found compileAsync builds for the canvas target, so the first frame in another render target rebuilt 20 pipelines.
  accept: Warm-up draws every effect once at its brightest frame into the real render target. Then a 60 s combat run shows no created render pipeline (wrap device.createRenderPipeline and the Async form and count calls).
* **VFX-05** Frame budget with effects: 16.67 at 60 fps, 8.33 at 120 fps, whole scene ms (high for budgets; medium for the documented cost; aaa-studio/.agents/skills/aaa-combat-vfx/references/verification.md:84; aaa-studio/docs/production/huyet-hoa.md)
  method: From the skill's verification reference. Huyet Hoa, the studio's nearest effect pack, is documented at GPU p95 0.60-1.36 ms and 6-7 draws at 1080p on an RTX 3060 Ti; I did not re-measure it.
  accept: On a named device at 1280x720, record median, p95, p99 and worst frame for VFX off, core and full in the same scene. p95 with full VFX <= 16.67 ms.
* **AUD-01** Manifest fields per sound: id, files[], category, cooldownMs, maxConcurrent, pitchJitter, volumeDb, spatial (plus optional duckDb, duckReleaseMs, loop) schema (high; aaa-studio/projects/studio-demo/content/audio/registry.ts:46-90; aaa-studio/projects/studio-demo/runtime/audio/combatAudioEngine.ts:399-429)
  method: Mapped from SlotRow. pitchSpread is applied as rate x (1 + random(-1..1) x spread), so it equals a +/- fraction. gain is linear.
  accept: Schema check: maxConcurrent 1-8, cooldownMs >= 0, 0 <= pitchJitter <= 0.12, -40 <= volumeDb <= 6, category in the fixed list. For each slot abs(volumeDb - 20*log10(gain)) <= 0.05 dB.
* **AUD-02** Audio file format from the studio: WAV PCM16, 2 channels, 48000 Hz (rendered slots); foley bank mono 48000 Hz, 53 clips Hz / channels (high; aaa-studio/projects/studio-demo/pipelines/audio/render-sfx.mjs:40-50,152-155; aaa-studio/projects/studio-demo/content/audio/foley-index.json)
  method: Read the WAV header writer and the foley file header. I did not run the renderer.
  accept: The decoder reports 48000 Hz. Peak < 0 dBFS, not silent, no NaN. Spatial sounds are mono in the shipped file, because a stereo source weakens PannerNode placement.
* **AUD-03** Repetition control in dense combat: light hit: 3 variants, 4 voices, 24 ms cooldown, +/-6.5% pitch; heavy hit: 4 variants, 3 voices, 35 ms, +/-4.5% count / ms / fraction (high as studio values; not tuned for a horde; aaa-studio/projects/studio-demo/content/audio/registry.ts)
  method: Read from the registry rows hit_light and hit_heavy
  accept: Sim test with 20 hits in 100 ms: never more than maxConcurrent voices per sound, starts >= cooldownMs apart, never the same variant twice in a row.
* **REL-01** Release manifest integrity: SHA-256 of manifest.json bytes equals published.json hash; each file matches bytes and sha256; no extra files hash (high; aaa-studio/apps/api/release.ts:121-153,182-194)
  method: Read from checkRelease and updateIndex
  accept: The sync aborts with nothing written if any hash, size, schema (tt-bundle/1), flat path pattern ^[a-z0-9_-]+\.[a-z0-9]+$ or file count differs. Unit tests cover one flipped byte, one extra file and one '../' path.
* **LIC-01** Allow-list for copied studio files: Allowed now: CC0 foley only. With the user's recorded approval: the 10 project-made files. Never: the other public files and any studio source. rule (high on what the files say; this is not legal advice; aaa-studio/README.md:41-50; aaa-studio/projects/studio-demo/catalog/sources.json; aaa-studio/LICENSES/user-models.md:10)
  method: Read the README licence section, LICENSES files and the rights map in sources.json
  accept: CI: every file under the game's public/assets has a lock entry with origin, licence and sha256. No sha256 equals the studio hash of HIYUKI.glb, katana.glb, saya.glb or dummy.glb. No studio source file is imported or copied.
* **SYNC-01** Sync script is read-only on the studio and repeatable: 0 writes outside the game's public/assets and its lock file files (medium (design proposal); aaa-studio/docs/architecture/local.md)
  method: Proposed rule. It follows docs/architecture/local.md, where a game reads committed release folders and never the studio database.
  accept: git -C <studio> status --short is unchanged before and after. A second run reports 0 changes and writes 0 files. --check exits 1 on any drift.

## Notes

All paths are relative to `aaa-studio` unless they start with `public/assets/characters`, `public/assets/audio`, `anim-events.json` or `scripts/`, which belong to the game. Values are read from source, or from GLB/WAV headers with my own reader. I re-hashed all 59 files in `projects/studio-demo/catalog/assets.json`: 0 mismatches, 0 missing.

## 0. Current state that shapes the plan
- The studio runs three 0.180.0, WebGL2 only. The game uses WebGPURenderer. GLB, WAV, PNG and JSON cross over; materials and shaders do not.
- No game connector exists. The trial one was removed and is in Git up to `dc4c2087` (`docs/overview/current-state.md:37`).
- Release folders are the intended hand-off (`docs/architecture/local.md`).
- **Unknown:** whether any release is published. It would be in `AAA_HOME` (macOS default `~/AAAStudio/local`). I did not open that folder because it is private and outside the audited repo.

## 1. What the studio can export today

### Characters
| Output | Format and facts | Source |
|---|---|---|
| Finished character | VRM 1.0, humanoid bone names, metres, faces +Z, no `Socket_*` nodes | workshop, `apps/studio/characters` |
| LOD set | `lod0/1/2.glb` + `report.json` {version, source sha256, levels, rows, passed}, needs a meshopt decoder. **Animations are deleted** (`:128`), non-VRM1 is rejected (`:252`) | `pipelines/avatar/lod.mjs:1-30` |
| Animated GLB | 60 fps LINEAR, root motion +Z, sword under the right hand, materials turned to KHR_materials_unlit, per-animation `extras` {fps, frames, loop, travel, hits, minTipY}. The character is private, but this is the best precedent for event data | `projects/studio-demo/pipelines/ta-hoi-yen/bake.mjs:108-144` |
| Weapon GLB | 1.32 m, +Y from `Socket_Weapon_Base` (y 0) to `Socket_Weapon_Tip` (y 1), `Socket_Hand_R` y -0.075, `Socket_Hand_L` y -0.235 | `projects/studio-demo/content/weapons/xuyen-vu.ts:173-182`, `export-xuyen-vu.mjs` |
| HIYUKI.glb | 9.8 MB, 82,766 tris, 138 joints, 5 clips, 26 morphs, WebP. Hands are bones `katana_grip.R` / `katana_hip.L`; GLTFLoader strips the dots. Private | `public/assets/hiyuki/HIYUKI.glb` |
| HIYUKI combat motion | Not glTF: gzip with a u32 header offset, JSON directory and float32 samples at 60 Hz | `projects/studio-demo/content/characters/hiyuki-combat/motion.ts:5-42` |

Attachment is a contract, not a node name: `AttachPoint = {bone, raw} | {node}` (`packages/project-api/characters.ts:73-81`, `apps/studio/characters/attach.ts`).

### Animation events
- `Clip` (`packages/project-api/scene.ts:15-42`) uses **seconds**: `hits`, `swings [from,to][]`, one `cancel` value, `stops [at,long][]`, `cues [at,kind][]`, `phases`, `fps` (default 30), `footLocks [0 L | 1 R, from, to][]`.
- `projects/studio-demo/catalog/contents.json` lists 127 clips with **frame** hits and phases (125 HIYUKI, 2 for the boss). It is readable JSON but has no swings, cancel or footsteps.
- The skill tool `.agents/skills/aaa-combat-animation/scripts/beats.mjs:18-35` checks a normalized form {duration, cancel, power, hitboxWindow[{start, end, hitstopMs, heavy, final}]}. No character in the tree ships such a file.
- Placed effects {effect, item, clip, frame, anchor, bone, offset, scale} (`apps/api/placing.ts:12-55`) are closest to `vfx_spawn`, but live in the private working document.

### VFX
- **Spec** (`packages/vfx/spec.mjs:4-122`): a JSON plan with beats, layers (owner, space, anchor, clock, birth/peak/end, end rule, outcomes, reduced tier), markers and budget. `check(spec)` returns {layers, errors}. Sample: `.agents/skills/aaa-combat-vfx/assets/spec.sample.json`.
- **Module** (`packages/vfx/seek.d.mts:4-20`): `create(T, opt)` returns {root, frames, fps, markers, seek(frame, {outcome, cancelAt}), dispose()}. It is a pure function of the frame.
- **It has `create` and `dispose`; it has no `update`, `trigger` or `uProgress`.** `uProgress` is only a held uniform in the old blade tuning (`projects/studio-demo/studio/effects/catalog.ts:51-61`).
- `packages/vfx/library`: factories with `seek(seconds, ...)` + `dispose()`; signatures differ by file. There is no separate effect-host package. The studio player interface is `EffectSource` (`packages/project-api/effects.ts:28-56`).
- Closest API to the game's: `projects/studio-demo/studio/effects/huyet-hoa/index.js:17-145` with play, update(dt), seek, stop, place(origin, direction, target, scale), dispose. Still GLSL.
- Vendor: 100 MIT effects (`createVFX(options)` with update, reset, dispose, phase), 66 MIT materials, 120 Apache-2.0 presets. All WebGL2.

### Audio
- Registry rows (`projects/studio-demo/content/audio/registry.ts:46-90`): recipe, loud (dB RMS, loudest 100 ms), foley, reverb 0-3, bus sfx/loop/detail, gain (linear), pitchSpread, gainSpread, variants, maxVoices, cooldownMs, duckDb, duckReleaseSec.
- `projects/studio-demo/pipelines/audio/render-sfx.mjs [outDir] [filter]` writes `<key>_<n>.wav` and `_stats.json`, and fails on silent, clipped or non-finite sound (`:152-155`). Files are dry; reverb is added at play time.
- Foley: `foley-bank.wav` (2,061,352 B) + `foley-index.json` {name: [offset, length, apex] in samples}. Wind, blade, edge, ice, boot, foot, punch, tap, rock, cloth, draw, jump, buckle.
- **Ducking is narrow:** it lowers only reverb tails and secondary voices, at most -4 dB, 85 ms hold (`projects/studio-demo/runtime/audio/combatAudioEngine.ts:418-426`). It never ducks music.
- There is no category enum, no PannerNode and no LUFS manifest.

### Catalogue and releases
- `assets.json`: {project, scope: "private", assets: [{id, category, source, bytes, sha256}]}.
- `sources.json`: {public[], optional[], urls, rights{path: {origin, license, record | pipeline}}}.
- `budgets.json`: maxBytes, maxTriangles, joints, clips, maxTexture, allowed extensions.
- Release: `<AAA_HOME>/projects/<p>/published.json` {projectId, releases[{name, version, hash}]} and `releases/<name>/<version>/manifest.json`, schema `tt-bundle/1` (`apps/api/release.ts:121-153, 182-194`). Publishing needs two approvals, and every file must be `redistributable` (`:93-95`).
- Doc mismatch: `docs/operations/data.md` says eleven files are pipeline-made; `sources.json` lists 10.

## 2. Mapping to the game contract

### 2a. `<id>.glb`
| Contract | Studio source | Gap | Conversion |
|---|---|---|---|
| metres, feet at 0 | VRM ok; `dummy.glb` has node y 0.96, scale 0.975 | static models | bake node transforms into vertices |
| forward +Z | VRM ok; HIYUKI katana blade is -Z | weapons | rotate -90 deg about X maps -Z to... verify per weapon against `Socket_Weapon_Base`/`Tip`; do not hard-code |
| `Socket_RightHand` | VRM `rightHand`; `Socket_Hand_R`; `katana_grip.R` | name | add an empty under the bone with a per-character grip offset |
| `Socket_LeftHand` | VRM `leftHand`; `Socket_Hand_L` | name | same |
| `Socket_Chest` | VRM `upperChest`, else `chest` | missing | add an empty |
| `Socket_Head` | VRM `head` | missing | add an empty |
| `Socket_Ground` | skill text only (`Socket_Ground_Center`) | missing | add an empty under the root at y 0, not under hips |
| clips in the GLB | LOD files have none | **large** | merge VRMA or baked tracks after the LOD step, mapped by humanoid bone |
| LODs | lod0/1/2 | names | `<id>.glb`, `<id>.lod1.glb`, `<id>.lod2.glb`, same skeleton |
| materials | VRM MToon | WebGPU | replace with node materials; keep only textures and factors. Whether three-vrm's WebGPU MToon suits the game was not tested |
| compression | meshopt, quantization, WebP | loader | set MeshoptDecoder |

Weapons keep `Socket_Weapon_Base` and `Socket_Weapon_Tip`; the trail samples both.

### 2b. `anim-events.json`
| Event | From | Rule |
|---|---|---|
| `hit_start` / `hit_end` | `swings[i]` | round(seconds x fps). If only `hits` exists: hit -/+ 5 frames at 60 fps, tagged `derived: true` |
| hit-stop | `stops` | `hitstopMs` on `hit_start` |
| `cancel_window` | `cancel` | start = cancel; end = clip end (the studio has no end) |
| `vfx_spawn` | `cues`, placed effects | {effect, socket, offset, scale}; anchor hilt/tip -> weapon sockets, pos -> `Socket_Ground`, bone -> nearest socket |
| `sfx_cue` | FighterData move sounds, HIYUKI cue frame / 30 | {sound}; resample 30 to 60 fps |
| `footstep` | `footLocks` start | {foot: L or R}. **Usually absent:** derive from sole height and speed, then review by eye |

Clip data is TypeScript, so a script cannot read it as JSON. Use GLB `extras`, or a small JSON export made on the studio side with the user's approval.

```json
{"schema":"mourngate-anim-events/1","fps":60,"clips":{"atk1":{"frames":30,"loop":false,"travel":0,"events":[
{"type":"hit_start","frame":12,"t":0.4,"hitstopMs":50},{"type":"hit_end","frame":22,"t":0.733},
{"type":"cancel_window","frame":27,"endFrame":30,"t":0.9}]}}}
```

### 2c. VFX
- `create({seed, quality})` builds pooled meshes; `trigger({outcome, origin, dir, target, scale})` latches a cast; `update(dt, progress)` applies `frame = progress x frames`; `dispose()` frees all.
- Keep one pure internal `pose(frame, outcome)`, so scrubbing and tests work.
- Clip-bound layers follow `progress`; free residue follows `dt`, so hit-stop freezes the blade layer but not the dust.
- **Every material must be written new in TSL.** Budget this as authoring, not porting.
- `vfx_meshes.glb` (7 meshes, UV0 = flow, COLOR_0 = edge coverage) and the 4x4 flipbooks (R energy, G opacity, B erosion) fit TSL as data. Do not quantize the meshes.

### 2d. `audio-manifest.json`
`maxVoices` -> `maxConcurrent`; `pitchSpread` -> `pitchJitter`; `cooldownMs` unchanged; `volumeDb = 20 log10(gain)`.

| Slot | category (proposed) | cooldownMs | maxConcurrent | pitchJitter | volumeDb | spatial |
|---|---|---|---|---|---|---|
| hit_light | impact | 24 | 4 | 0.065 | -1.51 | yes |
| hit_heavy | impact | 35 | 3 | 0.045 | 0 | yes |
| hit_crit_spark | impact | 30 | 3 | 0.07 | -2.85 | yes |
| stagger_break | impact | 120 | 2 | 0.02 | +0.67 | yes |
| parry_clang | impact | 55 | 2 | 0.035 | +0.42 | yes |
| dodge_whoosh | movement | 35 | 3 | 0.06 | -1.41 | yes |
| player_hurt | player | 65 | 2 | 0.05 | -0.72 | no |
| boss_telegraph_dodge | telegraph | 90 | 2 | 0.02 | -0.92 | yes |
| ui_click_confirm | ui | 35 | 3 | 0.03 | -6.38 | no |
| ui_skill_ready | ui | 180 | 2 | 0.015 | -4.15 | no |

- Categories and the spatial flag are my proposal.
- Slots are normalised to different `loud` values, so volumeDb is only valid with the rendered files.
- Missing for an ARPG: loot drop by rarity, gold, potion, level up, enemy death, cavern and wind ambience, music.

## 3. Licence facts (what the files say, not legal advice)
- Code is AGPL-3.0 (`README.md:41-50`). Characters, models, pictures, clips, sound and voices are all rights reserved unless a file's own record says otherwise.

| Files | Status | Recommendation |
|---|---|---|
| `foley-bank.wav`, `foley-index.json` | CC0 samples (`LICENSES/foley.md:3`) | may copy; keep the source list |
| `sanctuary.glb`, `crowns.json`, `relief.png`, `weather.png`, 5 VFX webp, `vfx_meshes.glb` | project-made, no open licence | only with the user's recorded approval |
| WAVs from render-sfx | project output; status not recorded | same approval |
| `katana.glb`, `saya.glb`, `dummy.glb` | user-private, "not offered under the licence of the Studio's code" (`LICENSES/user-models.md:10`) | do not copy |
| `HIYUKI.glb`, her motion, voices, soundtracks | private; must not be in a public web build | do not copy |
| Ta Hoi Yen VRM and baked GLB | private | do not copy |
| Kit parts, donor body, sample walk VRMA | AGPL grant (`LICENSES/charakuru.md`) | do not copy unless the game accepts AGPL |
| `packages/**`, `apps/**`, `pipelines/**`, skill scripts and shader snippets | AGPL-3.0 | do not import or port line by line; running a tool to make a file is a separate matter |
| `vendor/00gamedevs*` | MIT, reference only | would need its notice kept; GLSL, so little value |
| `vendor/eteru` | Apache-2.0 + NOTICE; its sounds and music are excluded | same |

**Decision for the user:** the studio and game seem to have the same owner, who could relicense named files. That is an assumption. The kit parts belong to another author. Style also matters: these are anime assets, so they fit the dark-gothic brief poorly even where allowed.

## 4. Studio practice worth adopting (own words)
**Timing.** Hit at 40-57% of the short sword takes; window +/- 5 frames; cancel 10 frames after contact; hit-stop 50-80 ms; locomotion blends 100-150 ms, attack and dodge blends 30-80 ms. One example lets contact marks fade in about 45 ms and chips in 110 ms after release; these are test inputs, not rules.

**Motion.**
- Plan both fighters together and measure when the direction becomes readable, not when movement starts.
- Judge attacks as silent clips, cut just before contact, at real camera size.
- A heavy finisher needs a visible change of momentum.
- Test cancels one tick before, at and after the gate.
- Keep quaternions in one hemisphere, at most 4 bone influences, and clear trails on teleports.

**Effects.**
- Give each layer one owner (cast, hit, target, world) and one clock.
- Miss keeps the swing but shows no contact effect. Block gets a smaller mark. Cancel stops emission.
- Put a dark layer beneath the bright one so effects read on snow and in caves. Keep big shapes off the camera-to-hero line.
- Reveal arcs by weapon travel, not linear time; stop the trail when the swing ends.
- Fixed pools, seeded closed-form particles, no allocation in combat.

**Review checklist.** Same camera, seed and clock; clean pass and effect pass; hit, miss, block, early and late cancel; 30/60/120 fps; light snow and dark cave; bloom off; reduced tier; overlapping casts; median, p95, p99 and worst frame on a named device.

**Budgets.** Whole frame 16.67 ms at 60 fps. Character textures 2K-4K at LOD0, <= 2048 at LOD1, <= 1024 at LOD2, 5-10 material slots. These suit one hero at close range; horde enemies need far less.

## 5. `scripts/sync-from-studio.ts`
**Reads, in order**
1. `$AAA_HOME/projects/<p>/published.json`, then each `manifest.json` and its files. This is the preferred route.
2. Fallback with a hand-written allow-list: `projects/studio-demo/project.json`, `projects/studio-demo/catalog/{assets,sources,budgets}.json`, the listed `public/assets/{env,vfx}/*`, `projects/studio-demo/content/audio/foley-{bank.wav,index.json}`, and a WAV folder already rendered by the user together with its `_stats.json`.
3. LOD folder `<character>/work/lod/<sha256>/` with `report.json`.

It must not read the SQLite store, `workspace.json`, studio TypeScript or `vendor/`. It must not start the studio.

**Validates**
1. Studio path given by the user; record HEAD and refuse a dirty tree unless `--allow-dirty`.
2. Release: SHA-256 of raw manifest bytes, schema, `sdkRange`, flat path pattern, bytes + sha256 per file, no extras, scope `redistributable`.
3. Fallback: file is in `assets.json` with the same hash, and its rights are `project-made` with a recorded user approval, or CC0. Unknown rights fail.
4. GLB: magic, version 2, declared length, no external URIs, allowed extensions, triangles, joints, texture size, 5 sockets, height, pivot, forward, clip list.
5. Events and audio: ANIM-01 and AUD-01 checks. Foley: every offset + length within the bank, apex within the clip.
6. Write to a temporary folder, then rename; update `studio-lock.json` {studioCommit, source, sha256In, sha256Out, licence, approvedOn}. Modes: `--check`, `--dry-run`.

The input hash and output hash differ after conversion, so store both.

## 6. Suggested order
1. Author MOURNGATE characters and TSL effects new; take only format, timing and test ideas from the studio.
2. Build the validator before the converter.
3. Start with CC0 foley, the one input usable today.
4. Ask the user about the 10 project-made files and rendered WAVs.

## 7. Limits of this audit
- Read-only: no studio test, build, `lod.mjs`, `render-sfx.mjs` or `project-catalog.mjs` run. Their behaviour is read from source.
- Huyet Hoa timings and the WebGPU trial numbers are the studio's own.
- The weapon axis conversion is unverified. For CHAR-02 use `cross(characterRight, up)`; for a +Z-facing character `characterRight` is -X, which gives -Z x -1 depending on operand order, so confirm the sign once on a known +Z model before enabling the check.
- The font and icon licence files in `LICENSES/` were listed, not opened.
- Reference videos A and B were not needed and not opened.
