# Blender export specification

This is what a file must look like so that it replaces the figure or piece the game draws now, without a change in code. Look and style are in `art-bible.md`. How files get in from aaa-studio is in `studio-contract.md`.

The tables between `<!-- table -->` marks are written by `pnpm exec tsx scripts/export-spec.ts` from the code that uses the files (`contracts/kit.ts`, `contracts/gear.ts`, `sim/tuning.ts`, `core/ids.ts`, the stand-ins in `character-loader.ts` and `kit-loader.ts`). Change the code first, then run the script. `--check` tells whether a table is behind.

## 1. How a file replaces a stand-in

| What | Path under `public/assets` | Without it |
|---|---|---|
| Character | `characters/<id>/<id>.glb` and `characters/<id>/anim-events.json` | a figure built in code |
| Weapon | `characters/weapon-<base>/weapon-<base>.glb` | a weapon built in code |
| Helm, chest | `gear/<hero>/<base>.glb`, named in `gear/<hero>/gear.json` | the hero's own body with the dye of the item |
| Kit | `env/arch.glb`, `env/props.glb`, `env/vault.glb` | each missing piece is built in code, the others come from the file |

Same path, same names, and the next page load shows it. When a character or a piece of gear breaks a rule of section 4, the game writes the reasons to the console and keeps what it drew before.

After every export:

```
node scripts/shrink-pictures.mjs                   # encodes the pictures of new models for their size on the screen, once
pnpm exec tsx scripts/asset-manifest.ts            # hashes, sizes, licence -> public/assets/manifest.json
pnpm exec tsx scripts/asset-manifest.ts --check    # everything below that a machine can check
pnpm exec tsx scripts/export-spec.ts               # refreshes section 8
```

## 2. Space

| | In Blender | In the file and in the game |
|---|---|---|
| Unit | 1 = 1 m, unit scale 1.0 | 1 = 1 m |
| Up | +Z | +Y |
| A figure looks to | -Y | +Z |
| Its left hand is on | +X | +X |

* Apply location, rotation and scale on every mesh and on the armature. The dye of the helmet and the glow of a blade read raw vertex heights, so a scaled node shows wrong colours even though its size looks right.
* Characters: root bone at the origin without rotation, soles at 0 (1 cm at most).
* Names are case-sensitive. A dot is removed by the loader (`hand.R` becomes `handR`): use `_L` and `_R`.

## 3. Export settings

`tools/blender/mg/export.py` holds these settings. Use `mg.export.character`, `mg.export.static` and `mg.export.events`; by hand, set the glTF 2.0 exporter like this:

| Setting | Value | Why |
|---|---|---|
| Format | glTF Binary (.glb) | one file, nothing outside it |
| Include | Selected Objects | no helpers, no high-poly source |
| +Y Up | on | see section 2 |
| Apply Modifiers | off for characters, on for static pieces | an applied armature freezes the pose |
| UVs, Normals | on | |
| Tangents, Shape Keys, Custom Properties, Cameras, Lights | off | not read, or a warning for every material |
| Vertex Colors | off for characters; for the kit only if painted on purpose | the kit multiplies them into the colour |
| Images | WebP, quality 90 | |
| Compression (Draco, meshopt, quantisation) | off | the game loads GLBs without a decoder |
| Skinning | deform bones only, 4 influences | the shader reads four |
| Animation mode | Actions, one action per clip | the clip gets the name of the action |
| Sampling | on, every frame, 30 fps | the crowd samples clips at 30 fps |
| Rest position armature | on | bounds and sockets are measured in the rest pose |

## 4. Characters

### 4.1 Sizes and budgets

Metres. "Height" is the highest point in the rest pose and goes into `anim-events.json` (3 % tolerance). "Sim height" places nameplates, damage numbers and hits; if a final figure differs from it by more than a tenth, change `ENEMIES[...].height` in `sim/tuning.ts` as well. Budgets are upper limits: more is a warning, the frame time decides.

<!-- table:characters -->
| File id | In the game | Height | Width | Sim height | Collider radius | Triangles | Joints | Materials | Texture |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `penitent` | hero, Penitent | 2.05 | shoulders 0.85 |  | 0.42 | 45,000 | 80 | 2 | 2048 |
| `rimebinder` | hero, Rimebinder | 2.05 | slim, under 0.7 |  | 0.42 | 45,000 | 80 | 2 | 2048 |
| `husk` | Starved Husk | 1.55 | arms reach the knees | 1.55 | 0.36 | 8,000 | 40 | 1 | 1024 |
| `votary` | Wax Votary | 2.3 | candle rack 0.6 | 1.7 | 0.4 | 10,000 | 40 | 1 | 1024 |
| `hauler` | Ossuary Hauler | 2.6 | back 1.5 | 2.6 | 0.85 | 16,000 | 40 | 1 | 1024 |
| `oathbound` | Oathbound Soldier | 1.9 | shield 0.6 x 1.3 | 1.9 | 0.36 | 14,000 | 40 | 1 | 1024 |
| `cantor` | Osmund, the Drowned Cantor | 7 | arm span 8.5 | 7 | 1.8 | 80,000 | 80 | 3 | 2048 |
| `wright` | Wystan, the Blind Coffinwright | 4.9 | maul to elbow 3.4 | 5 | 1.35 | 60,000 | 80 | 1 | 2048 |
| `puppet` | Practice Puppet | 1.73 | beam of its frame 1.2 | 1.6 | 0.34 | 3,000 | 12 | 1 | 512 |
| `taperling` | Taperling | 1.05 | skirt 0.3 | 1.05 | 0.3 | 6,000 | 30 | 1 | 1024 |
| `clot` | Clot | 2.2 | as wide as high | 2.2 | 0.72 | 12,000 | 30 | 1 | 1024 |
<!-- /table:characters -->

* `oathbound` is both the soldier and the elite: the game scales champions by 1.12 and elites by 1.28 and adds the rim light. Model the soldier.
* `puppet` hangs in the practice yard. It has seven bones (`root`, `hang`, `chest`, `hips`, `head`, `hand_L`, `hand_R`), the five sockets, which carry nothing, and three clips, and the whole file stays under 300 KB. Its `idle` and `stun` are longer than the stand-in's below, because a body on ropes swings slowly. The game draws the one in the middle 1.4 times as large.
* All meshes must be skinned to one armature. A mesh that is only parented to a bone is not drawn in a crowd: weight it to that bone instead.
* Each material is one more draw call per enemy type, not per enemy.

### 4.2 Skeleton

`root` at the origin, then `hips`, `spine`, `chest`, `neck`, `head`; on each side `clavicle`, `upperarm`, `forearm`, `hand`, `thigh`, `shin`, `foot`, `toe` with `_L` or `_R`. Cloth, chains and hair are chains named `cape_1`, `cape_2` and so on below the bone that carries them.

* Heroes need exactly `hips`, `spine` and `head`: legs keep running below the spine while the arms strike, and the helmet gets its dye above the pivot of `head`. That holds for today's shapes, where helm and chest are one mesh; a piece of its own (4.7) is dyed as a whole.
* Other bones may differ, as long as all clips of a character use the same ones.
* Rest pose: standing straight or in the natural hunch, arms 0 to 45 degrees below horizontal, never pointing forward.

### 4.3 Sockets

Empties (nodes without a mesh), each exactly once. Axes are given in the rest pose, in game space.

| Name | Child of | Where | Axes |
|---|---|---|---|
| `Socket_RightHand` | `hand_R` | middle of the closed fist, in the palm | +Y out of the thumb side of the fist, where the blade points; +X along the fingers, where the cutting edge points |
| `Socket_LeftHand` | `hand_L` | the same on the left | the same |
| `Socket_Chest` | `chest` | middle of the ribcage | parallel to the world |
| `Socket_Head` | `head` | top of the head without crest | parallel to the world |
| `Socket_Ground` | `root` | the origin | none: position 0, rotation 0 |

A weapon is attached to `Socket_RightHand` with no further offset, so the socket alone decides how it lies in the hand.

For the heroes the socket comes out of the same `Handle` that the fist is closed round (`tools/blender/characters/grip.py`): a place in the hand, a radius, and a tilt, which is how far the handle lies off straight across the palm. 34° for the Penitent, whose blade goes on in the line of the arm; 5° for the staff of the Rimebinder. Move the handle and never the socket alone, or it runs through the fingers again. The fingers belong fully to `fingers_*`, the thumb to `hand_*`. A wrist may bend by 34°; past that the weapon gives way by three quarters of the rest (`Arm.LIMIT`, `Arm.GIVE`).

### 4.4 Clips

One glTF animation per clip, named as below.

* **On the spot.** The sim moves the character. `root` and `hips` may sway but must end where they began.
* **Stride.** `walk` and `run` carry their length per loop in `anim-events.json`; the game turns metres into clip time, so feet stand still when the number is right.
* **Strike.** `hit_start` is the moment of contact. The game stretches the clip so that this moment falls on the damage frame, whatever the attack speed. Make the blow land where the table says; if yours lands elsewhere, write your own time into `anim-events.json` and it still fits.
* **Loops** end in the pose they start with. Clips that play once hold their last pose; `death` stays on the ground for 14 s.
* A clip may be left out if the last column names a replacement. Every clip in the file needs an entry in `anim-events.json` and the other way round; lengths may differ by one frame at 60 fps.

Lengths are for attack speed 1. Times are shares of the clip, seconds in brackets.

<!-- table:clips -->
### `penitent`

| Clip | Plays for | Length, s | Loop | hit_start | hit_end | cancel_window from | Stride, m | If left out |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `idle` | standing | 3.2 | yes |  |  |  |  | must exist |
| `walk` | slow way | 1.04 | yes |  |  |  | 1.45 | `run` |
| `run` | fast way | 0.61 | yes |  |  |  | 2.75 | `walk` |
| `attack1` | Penance | 0.5 |  | 0.26 (0.13 s) | 0.44 (0.22 s) | 0.68 (0.34 s) |  | must exist |
| `attack2` | Penance | 0.5 |  | 0.26 (0.13 s) | 0.44 (0.22 s) | 0.68 (0.34 s) |  | `attack1` |
| `attack3` | Penance | 0.7 |  | 0.33 (0.23 s) | 0.459 (0.32 s) | 0.713 (0.5 s) |  | `attack1` |
| `core` | Cinder Cleave | 0.68 |  | 0.338 (0.23 s) | 0.471 (0.32 s) | 0.735 (0.5 s) |  | `attack1` |
| `tactical` | Gallows Chains | 0.7 |  | 0.286 (0.2 s) | 0.571 (0.4 s) | 0.7 (0.49 s) |  | `core` |
| `guard` | Reliquary Ward, Change of Vow | 0.38 |  | 0.316 (0.12 s) | 0.553 (0.21 s) | 0.579 (0.22 s) |  | `attack1` |
| `ultimate` | Requiem | 1 |  | 0.61 (0.61 s) | 0.7 (0.7 s) | 1 (1 s) |  | `core` |
| `evade` | evade | 0.35 |  |  |  |  |  | `run` |
| `hit` | flinch | 0.3 |  |  |  |  |  | `idle` |
| `death` | dying, stays on the ground | 0.75 |  |  |  |  |  | `stun` |

### `rimebinder`

| Clip | Plays for | Length, s | Loop | hit_start | hit_end | cancel_window from | Stride, m | If left out |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `idle` | standing | 3.2 | yes |  |  |  |  | must exist |
| `walk` | slow way | 0.96 | yes |  |  |  | 1.35 | `run` |
| `run` | fast way | 0.58 | yes |  |  |  | 2.6 | `walk` |
| `attack1` | Rime Shards | 0.4 |  | 0.35 (0.14 s) | 0.575 (0.23 s) | 0.615 (0.25 s) |  | must exist |
| `attack2` | Rime Shards | 0.39 |  | 0.333 (0.13 s) | 0.564 (0.22 s) | 0.605 (0.24 s) |  | `attack1` |
| `attack3` | Rime Shards | 0.55 |  | 0.364 (0.2 s) | 0.527 (0.29 s) | 0.618 (0.34 s) |  | `attack1` |
| `core` | Hollow Star | 0.6 |  | 0.4 (0.24 s) | 0.55 (0.33 s) | 0.7 (0.42 s) |  | `attack1` |
| `tactical` | Winter's Grasp | 0.56 |  | 0.429 (0.24 s) | 0.607 (0.34 s) | 0.725 (0.41 s) |  | `core` |
| `guard` | Shroud of Frost, Umbral Veil | 0.38 |  | 0.316 (0.12 s) | 0.553 (0.21 s) | 0.579 (0.22 s) |  | `attack1` |
| `ultimate` | Starless Winter | 1.05 |  | 0.476 (0.5 s) | 0.667 (0.7 s) | 0.833 (0.88 s) |  | `core` |
| `evade` | evade | 0.35 |  |  |  |  |  | `run` |
| `hit` | flinch | 0.3 |  |  |  |  |  | `idle` |
| `death` | dying, stays on the ground | 0.75 |  |  |  |  |  | `stun` |

### `husk`

| Clip | Plays for | Length, s | Loop | hit_start | hit_end | cancel_window from | Stride, m | If left out |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `idle` | standing | 3.2 | yes |  |  |  |  | must exist |
| `walk` | slow way | 0.79 | yes |  |  |  | 1.1 | `run` |
| `run` | fast way | 0.47 | yes |  |  |  | 2.1 | `walk` |
| `attack1` | claw | 0.9 |  | 0.389 (0.35 s) | 0.5 (0.45 s) |  |  | must exist |
| `hit` | flinch | 0.3 |  |  |  |  |  | `idle` |
| `stun` | stunned, staggered | 1.4 | yes |  |  |  |  | `hit` |
| `death` | dying, stays on the ground | 0.75 |  |  |  |  |  | `stun` |
| `spawn` | entering | 0.9 |  |  |  |  |  | `idle` |
| `special1` | leap | 1.44 |  | 0.347 (0.5 s) | 0.583 (0.84 s) |  |  | `attack1` |
| `death2` | second way to die | 0.75 |  |  |  |  |  | `death` |

### `votary`

| Clip | Plays for | Length, s | Loop | hit_start | hit_end | cancel_window from | Stride, m | If left out |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `idle` | standing | 3.2 | yes |  |  |  |  | must exist |
| `walk` | slow way | 0.71 | yes |  |  |  | 1 | `run` |
| `run` | fast way | 0.36 | yes |  |  |  | 1.6 | `walk` |
| `attack1` | bolt | 1.38 |  | 0.435 (0.6 s) | 0.5 (0.69 s) |  |  | must exist |
| `hit` | flinch | 0.3 |  |  |  |  |  | `idle` |
| `stun` | stunned, staggered | 1.4 | yes |  |  |  |  | `hit` |
| `death` | dying, stays on the ground | 0.75 |  |  |  |  |  | `stun` |
| `spawn` | entering | 0.9 |  |  |  |  |  | `idle` |
| `special1` | mortar, ring | 1.83 |  | 0.628 (1.15 s) | 0.678 (1.24 s) |  |  | `attack1` |
| `death2` | second way to die | 0.75 |  |  |  |  |  | `death` |

### `hauler`

| Clip | Plays for | Length, s | Loop | hit_start | hit_end | cancel_window from | Stride, m | If left out |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `idle` | standing | 3.2 | yes |  |  |  |  | must exist |
| `walk` | slow way | 1.07 | yes |  |  |  | 1.5 | `run` |
| `run` | fast way | 0.53 | yes |  |  |  | 2.4 | `walk` |
| `attack1` | slam, ring | 1.95 |  | 0.462 (0.9 s) | 0.538 (1.05 s) |  |  | must exist |
| `attack2` | sweep | 1.48 |  | 0.473 (0.7 s) | 0.534 (0.79 s) |  |  | `attack1` |
| `stun` | stunned, staggered | 1.4 | yes |  |  |  |  | `hit` |
| `death` | dying, stays on the ground | 0.75 |  |  |  |  |  | `stun` |
| `spawn` | entering | 0.9 |  |  |  |  |  | `idle` |
| `special1` | charge | 2.6 |  | 0.346 (0.9 s) | 0.577 (1.5 s) |  |  | `attack1` |
| `death2` | second way to die | 0.75 |  |  |  |  |  | `death` |

### `oathbound`

| Clip | Plays for | Length, s | Loop | hit_start | hit_end | cancel_window from | Stride, m | If left out |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `idle` | standing | 3.2 | yes |  |  |  |  | must exist |
| `walk` | slow way | 0.96 | yes |  |  |  | 1.35 | `run` |
| `run` | fast way | 0.51 | yes |  |  |  | 2.3 | `walk` |
| `attack1` | spear, ring | 1.28 |  | 0.508 (0.65 s) | 0.578 (0.74 s) |  |  | must exist |
| `attack2` | stab | 0.88 |  | 0.398 (0.35 s) | 0.5 (0.44 s) |  |  | `attack1` |
| `hit` | flinch | 0.3 |  |  |  |  |  | `idle` |
| `stun` | stunned, staggered | 1.4 | yes |  |  |  |  | `hit` |
| `death` | dying, stays on the ground | 0.75 |  |  |  |  |  | `stun` |
| `spawn` | entering | 0.9 |  |  |  |  |  | `idle` |
| `death2` | second way to die | 0.75 |  |  |  |  |  | `death` |

### `cantor`

| Clip | Plays for | Length, s | Loop | hit_start | hit_end | cancel_window from | Stride, m | If left out |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `idle` | standing | 3.2 | yes |  |  |  |  | must exist |
| `walk` | slow way | 1.86 | yes |  |  |  | 2.6 | `run` |
| `run` | fast way | 0.76 | yes |  |  |  | 3.4 | `walk` |
| `attack1` | sweep | 1.72 |  | 0.494 (0.85 s) | 0.564 (0.97 s) |  |  | must exist |
| `attack2` | bellslam | 2.25 |  | 0.511 (1.15 s) | 0.556 (1.25 s) |  |  | `attack1` |
| `attack3` | chainline | 1.85 |  | 0.514 (0.95 s) | 0.568 (1.05 s) |  |  | `attack1` |
| `stun` | stunned, staggered | 1.4 | yes |  |  |  |  | `hit` |
| `death` | dying, stays on the ground | 0.75 |  |  |  |  |  | `stun` |
| `spawn` | entering | 0.9 |  |  |  |  |  | `idle` |
| `special1` | toll | 3.8 |  | 0.342 (1.3 s) | 0.763 (2.9 s) |  |  | `attack1` |
| `special2` | cinderrain | 4.1 |  | 0.22 (0.9 s) | 0.805 (3.3 s) |  |  | `special1` |
| `special3` | charge | 3 |  | 0.333 (1 s) | 0.6 (1.8 s) |  |  | `special1` |
| `roar` | mourners, phase change | 2.2 |  | 0.5 (1.1 s) | 0.591 (1.3 s) |  |  | `idle` |

### `wright`

| Clip | Plays for | Length, s | Loop | hit_start | hit_end | cancel_window from | Stride, m | If left out |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `idle` | standing | 3.2 | yes |  |  |  |  | must exist |
| `walk` | slow way | 2.14 | yes |  |  |  | 3 | `run` |
| `run` | fast way | 1.33 | yes |  |  |  | 6 | `walk` |
| `attack1` | maul | 1.8 |  | 0.528 (0.95 s) | 0.594 (1.07 s) |  |  | must exist |
| `attack2` | nail | 1.5 |  | 0.233 (0.35 s) | 0.293 (0.44 s) |  |  | `attack1` |
| `attack3` | lidfall | 3.05 |  | 0.377 (1.15 s) | 0.41 (1.25 s) |  |  | `attack1` |
| `stun` | stunned, staggered | 1.4 | yes |  |  |  |  | `hit` |
| `death` | dying, stays on the ground | 0.75 |  |  |  |  |  | `stun` |
| `spawn` | entering | 0.9 |  |  |  |  |  | `idle` |
| `special1` | cord | 3.1 |  | 0.645 (2 s) | 0.677 (2.1 s) |  |  | `attack1` |
| `special2` | seal | 2 |  | 0.55 (1.1 s) | 0.6 (1.2 s) |  |  | `special1` |
| `special3` | walkcord | 1.8 |  | 0.611 (1.1 s) | 0.667 (1.2 s) |  |  | `special1` |
| `roar` | phase change | 1.6 |  |  |  |  |  | `idle` |

### `puppet`

| Clip | Plays for | Length, s | Loop | hit_start | hit_end | cancel_window from | Stride, m | If left out |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `idle` | standing | 3.2 | yes |  |  |  |  | must exist |
| `hit` | flinch | 0.6 |  |  |  |  |  | `idle` |
| `stun` | stunned, staggered | 1.4 | yes |  |  |  |  | `hit` |

### `taperling`

| Clip | Plays for | Length, s | Loop | hit_start | hit_end | cancel_window from | Stride, m | If left out |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `idle` | standing | 3.2 | yes |  |  |  |  | must exist |
| `walk` | slow way | 0.5 | yes |  |  |  | 0.7 | `run` |
| `run` | fast way | 0.33 | yes |  |  |  | 1.5 | `walk` |
| `attack1` | scald | 1.02 |  | 0.412 (0.42 s) | 0.51 (0.52 s) |  |  | must exist |
| `hit` | flinch | 0.3 |  |  |  |  |  | `idle` |
| `stun` | stunned, staggered | 1.4 | yes |  |  |  |  | `hit` |
| `death` | dying, stays on the ground | 0.75 |  |  |  |  |  | `stun` |
| `spawn` | entering | 0.9 |  |  |  |  |  | `idle` |
| `death2` | second way to die | 0.75 |  |  |  |  |  | `death` |

### `clot`

| Clip | Plays for | Length, s | Loop | hit_start | hit_end | cancel_window from | Stride, m | If left out |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `idle` | standing | 3.2 | yes |  |  |  |  | must exist |
| `walk` | slow way | 0.86 | yes |  |  |  | 1.2 | `run` |
| `run` | fast way | 0.38 | yes |  |  |  | 1.7 | `walk` |
| `attack2` | slump | 2 |  | 0.475 (0.95 s) | 0.55 (1.1 s) |  |  | `attack1` |
| `stun` | stunned, staggered | 1.4 | yes |  |  |  |  | `hit` |
| `death` | dying, stays on the ground | 0.75 |  |  |  |  |  | `stun` |
| `spawn` | entering | 0.9 |  |  |  |  |  | `idle` |
| `death2` | second way to die | 0.75 |  |  |  |  |  | `death` |
<!-- /table:clips -->

#### The leap: `ultimate` of the `penitent`

Requiem is a leap slam. The clip is 1 s long and shows the body only: **on the spot, soles at 0 when the feet are down.** The game lifts the whole figure by the height below and carries it up to 6 m over the ground between lift-off and impact, so `hips` and `root` must not travel, neither up nor forward. The later tolls ring by themselves after the clip has ended: no bell pose after the impact.

<!-- table:leap -->
| Moment | ms | t | Lifted by, m | Body |
| --- | --- | --- | --- | --- |
| key press | 0 | 0 | 0 | first pose, close to `idle`: sinks into a crouch |
| lift-off | 117 | 0.117 | 0 | feet leave the ground, legs long, blade drawn back |
| top of the rise | 280 | 0.28 | 1.6 | knees drawn up, blade over the head |
| dive | 530 | 0.53 | 1.6 | holds the pose above until here, then the blade leads the way down |
| impact, `hit_start` | 610 | 0.61 | 0 | both feet and the blade on the ground, deepest crouch |
| `hit_end` | 700 | 0.7 | 0 | crouch held |
| control back, end | 1000 | 1 | 0 | standing, ready for `idle` and `run` |
<!-- /table:leap -->

### 4.5 anim-events.json

```json
{
  "version": 1, "character": "husk", "height": 1.55, "triangles": 7800,
  "clips": {
    "run": { "duration": 0.6, "loop": true, "stride": 2.1, "events": [{ "type": "footstep", "t": 0.02, "socket": "Socket_Ground" }] },
    "attack1": { "duration": 0.9, "loop": false, "events": [
      { "type": "sfx_cue", "t": 0.33, "id": "enemy.husk.attack", "socket": "Socket_RightHand" },
      { "type": "hit_start", "t": 0.389 }, { "type": "hit_end", "t": 0.5 },
      { "type": "cancel_window", "t": 0.72, "end": 1 }
    ] }
  }
}
```

Event types: `hit_start`, `hit_end`, `vfx_spawn` (id = effect), `sfx_cue` (id = cue in `game/audio/cues.ts`), `footstep`, `cancel_window` (with `end`). `t` runs from 0 to 1. The sim owns damage and cancelling (`sim/tuning.ts`); the file only tells the view when its picture shows them.

### 4.6 Materials

Metallic-roughness (Principled BSDF) with up to four textures, named after the character:

| Texture | Channels | Colour space |
|---|---|---|
| `<id>_color` | base colour, no light painted in | sRGB |
| `<id>_orm` | R ambient occlusion, G roughness, B metalness | Non-Color |
| `<id>_normal` | tangent space, OpenGL (+Y) | Non-Color |
| `<id>_emissive` | only what may glow | sRGB |

* Alpha is not read: cut torn cloth into the mesh. Backface Culling belongs on; leave it off only for thin cloth.
* Emission of enemies is raised about three times during the windup. Paint it only where the art bible allows a glow.
* The hero's armour is recoloured by gear: metalness above 0.5 takes the metal dye, the rest takes the cloth dye.
* Texel density near 512 px per metre on heroes and the boss, 350 on enemies; the hero is about 110 px tall on a 720p screen.

### 4.7 Gear pieces

A helm or a chest that a hero wears instead of the one on his body. The game has one slot for each, with room that is made behind the loading screen; a change of gear writes the arrays and pictures of the file into it (`game/render/wardrobe.ts`). So a piece either fits exactly or it is not drawn. `docs/gear-on-body.md` tells how one is built and judged, `tools/blender/mg/export.py` writes both files.

<!-- table:gear -->
| Slot | Triangles, budget | Triangles, room | Vertices, room | Colour, ORM, normal, px | Emissive, px |
| --- | --- | --- | --- | --- | --- |
| helm | 3,600 | 4,000 | 4,096 | 512 | 256 |
| chest | 11,000 | 12,000 | 12,288 | 1024 | 256 |

| Hero | Slot | Shape | Item | Drawn from | Also worn, in its own dye, by |
| --- | --- | --- | --- | --- | --- |
| `penitent` | helm | `greathelm` | Banded Greathelm | his body as it is |  |
| `penitent` | helm | `hood_votive` | Votive Hood | `gear/penitent/hood_votive.glb` |  |
| `penitent` | helm | `crown_nails` | Crown of Nails | `gear/penitent/crown_nails.glb` |  |
| `penitent` | helm | `mask_wax` | Wax Death-Mask | `gear/penitent/mask_wax.glb` |  |
| `penitent` | helm | `sallet` | Weeper's Sallet | `gear/penitent/sallet.glb` |  |
| `penitent` | helm | `coif` | Mail Coif | `gear/penitent/coif.glb` |  |
| `penitent` | chest | `plate_penitent` | Penitent Plate | his body as it is |  |
| `penitent` | chest | `robe_mourner` | Mourner's Robe | `gear/penitent/robe_mourner.glb` | `rags_saint` |
| `penitent` | chest | `hauberk` | Rusted Hauberk | `gear/penitent/hauberk.glb` |  |
| `penitent` | chest | `cuirass_bell` | Bell Cuirass | `gear/penitent/cuirass_bell.glb` |  |
| `penitent` | chest | `mantle_frost` | Frost Mantle | `gear/penitent/mantle_frost.glb` |  |
| `rimebinder` | helm | `greathelm` | Banded Greathelm | `gear/rimebinder/greathelm.glb` |  |
| `rimebinder` | helm | `hood_votive` | Votive Hood | his body as it is |  |
| `rimebinder` | helm | `crown_nails` | Crown of Nails | `gear/rimebinder/crown_nails.glb` |  |
| `rimebinder` | helm | `mask_wax` | Wax Death-Mask | `gear/rimebinder/mask_wax.glb` |  |
| `rimebinder` | helm | `sallet` | Weeper's Sallet | `gear/rimebinder/sallet.glb` |  |
| `rimebinder` | helm | `coif` | Mail Coif | `gear/rimebinder/coif.glb` |  |
| `rimebinder` | chest | `plate_penitent` | Penitent Plate | `gear/rimebinder/plate_penitent.glb` |  |
| `rimebinder` | chest | `robe_mourner` | Mourner's Robe | his body as it is | `rags_saint` |
| `rimebinder` | chest | `hauberk` | Rusted Hauberk | `gear/rimebinder/hauberk.glb` |  |
| `rimebinder` | chest | `cuirass_bell` | Bell Cuirass | `gear/rimebinder/cuirass_bell.glb` |  |
| `rimebinder` | chest | `mantle_frost` | Frost Mantle | `gear/rimebinder/mantle_frost.glb` |  |
<!-- /table:gear -->

**`gear/<hero>/gear.json`** tells how the body is cut and which pieces there are:

```json
{ "version": 1, "hero": "penitent", "triangles": 38517, "parts": [["helm", 2500], ["halo", 1900], "..."],
  "cuts": { "helm": 2500, "arms": 18098, "chest": 20398 },
  "pieces": { "coif": { "slot": "helm", "cut": "helm", "triangles": 3410, "tail": { "triangles": 1250, "with": ["hauberk"] } } } }
```

* `parts` are the runs of the body in the order of its index, `cuts` the first triangle behind each cut. A helm moves the beginning of what is drawn of the body, a chest its end. No vertex may be used on both sides of a cut.
* `triangles` of a piece counts all of them. `0` means that there is no file and the cut alone makes the look, as with the Rimebinder's coif: his own hood without the lights on it.
* `tail`: the last triangles of a piece, drawn only over the named bases of the other slot.

**`gear/<hero>/<base>.glb`**

* One mesh with one material, skinned to the skeleton of the hero: every joint by the same name and with the same rest pose (inverse bind matrices within 0.0001). No clips, no sockets, no bones of its own.
* Attributes: position, normal, one uv, joints, weights. The exporter packs uv as normalised u16, joints as u8 and weights as normalised u8 that add up to 1; plain floats work as well.
* Pictures inside the file and square, in exactly the sizes above. The emissive map only if something glows. The red of the ORM map is the occlusion.
* All pieces of a hero share one material in the game. What is not a picture must therefore be as on his body: normal scale 0.7 (Penitent) or 0.8 (Rimebinder), emissive strength 2.6, every factor 1, one-sided, no alpha.
* Below z 1.70 (Rimebinder 1.64) a helm without its tail stays within x ±0.135, y -0.175 to +0.155 (±0.12, ±0.14) of Blender's space. Then it fits every collar.
* All pieces and their pictures for the character panel together weigh at most 6,000,000 bytes.

A piece is worn in the colours of its own pictures. Where another base borrows its shape, that base's dye is laid over it: metalness above 0.5 takes the metal dye, the rest the cloth dye, as in 4.6.

## 5. Weapons

Static GLB. The origin is the middle of the right hand, the blade points along +Y, the cutting edge along +X, the flat sides along ±Z. In Blender that is blade up (+Z), edge to +X.

Two empties mark the ribbon of a swing: `Socket_Weapon_Base` where the blade begins and `Socket_Weapon_Tip` at its end, both on the Y axis. Without them the game takes the highest vertex and a third of it.

The sizes are those of the stand-ins and fit the hands and the swing trails. The art bible gives the greatsword 1.65 m from pommel to tip and the rime staff 1.5 m; keep the grip at the origin and let them grow along Y.

<!-- table:weapons -->
Budget for each: 3,000 triangles, 1 material, textures up to 1024 px.

| Base | Item | Class | Size x, y, z | Reaches along y | Socket_Weapon_Base / _Tip at y |
| --- | --- | --- | --- | --- | --- |
| `greatsword` | Grave Greatsword | Penitent | 0.36 x 1.7 x 0.12 | -0.25 to 1.44 | 0.3 / 1.32 |
| `flail_censer` | Censer Flail | Penitent | 0.28 x 1.27 x 0.28 | -0.15 to 1.12 | 0.55 / 1.1 |
| `warhammer` | Knell Maul | Penitent | 0.42 x 1.55 x 0.24 | -0.2 to 1.34 | 0.75 / 1.2 |
| `falchion` | Gallows Falchion | Penitent | 0.26 x 1.07 x 0.05 | -0.12 to 0.95 | 0.18 / 0.98 |
| `staff_rime` | Rime Staff | Rimebinder | 0.25 x 2.22 x 0.17 | -0.83 to 1.39 | 0.7 / 1.25 |
| `orb_umbral` | Umbral Orb | Rimebinder | 0.32 x 0.4 x 0.38 | -0.02 to 0.38 | 0.05 / 0.4 |
| `scythe_choir` | Choir Scythe | Rimebinder | 0.65 x 1.86 x 0.1 | -0.65 to 1.21 | 0.8 / 1.25 |
| `mace_nail` | Nail Mace | both | 0.33 x 0.93 x 0.27 | -0.14 to 0.8 | 0.4 / 0.85 |
<!-- /table:weapons -->

## 6. Kit

Two GLBs. Every id below is one node at the top of the scene with that exact name. Where the node stands in the file does not matter; its rotation and scale do, so apply them.

* **Pivot.** `base centre`: middle of the footprint, on the ground. `top surface`: middle of the tile at walking height, the thickness goes down. The wedge has its tip at the pivot, runs along +Z to radius 13 and has its surface at y = 0; the first 2 m may be left open, `arena_center` lies there.
* **+Z is the front**: the side of a wall that has the niche, of a banner that has the picture, of a torch that points into the room.
* Sizes are outer sizes. Up to 5 cm or 12 % off is fine (whichever is more), but ends that meet a neighbour must be exact: tiles and walls sit on a 2 m grid.
* Rock, drifts, trees and mounds should go 0.1 to 0.5 m below the ground, because the floor is not flat. That part does not count as height.
* **Collision** comes from the table, not from the mesh. What sticks out of the solid footprint can be walked through. A body comes as close as 0.42 m to it, so keep what lies about below 1 m within that.
* **Fades**: such a piece is cut down to 1.2 m, from the top, when it hides the hero. Close the mesh on all sides: the cut shows its inside, at every height on its way down, and the game paints that as dark rubble. A wide stub is hollow at the cut and looks like fur, so `pillar_broken_a` has a lid inside at 1.26 m, just below it.
* **Fire.** An empty named `flame_1`, `flame_2`, ... below the node marks the root of each flame. Do not model the flame itself: the game adds fire, glow and light.
* `chest_lid` turns around its pivot; `gate_grille` slides up; `bell_standing_bell` hangs below its pivot, the axis it swings around. All three are nodes of their own.
* **Looks that take turns.** A second look of a piece is a node of its own with the same size and solid. The level deals out `bones_pile`, `rubble_s` and `rug_runner` (`LOOKS` in `levels/builder.ts`), which also turns every second round about. `pillar_broken_b` and `pillar_broken_c` are dealt out by the picture alone (`dealLooks` in `kit-loader.ts`): the level knows only the first, and keeps its place and turn.
* **Snow goes by the normal**, not by the shape: what points up by more than about 0.5 turns white. A break that is to stay bare needs normals below that, even where a small facet lies flat; a joint seen from above needs them too, or it becomes a white line.

Materials: two to four per file, shared by all pieces (stone, wood, metal, cloth), with colour, ORM and normal textures up to 2048 px, density near 256 px per metre. The names of the materials are free. Snow, moss, damp, grime and the tint of each copy are added by the game: paint neutral, dry surfaces and no large stains. Vertex colour multiplies the base colour and is a good place for the tone of single stones.

"Triangles" is the budget of one piece. "Flames" is how many the stand-in has.

### 6.1 `env/arch.glb`

<!-- table:kit-arch -->
| Node | Width x depth x height | Pivot | Solid | Fades | Flames | Triangles |
| --- | --- | --- | --- | --- | --- | --- |
| `floor_tile_a` | 2 x 2 x 0.15 | top surface |  |  |  | 3,000 |
| `floor_tile_b` | 2 x 2 x 0.15 | top surface |  |  |  | 3,000 |
| `floor_tile_c` | 2 x 2 x 0.15 | top surface |  |  |  | 3,000 |
| `floor_tile_d` | 2 x 2 x 0.15 | top surface |  |  |  | 3,000 |
| `floor_slab_a` | 2 x 2 x 0.15 | top surface |  |  |  | 3,000 |
| `floor_slab_b` | 2 x 2 x 0.15 | top surface |  |  |  | 3,000 |
| `floor_slab_c` | 2 x 2 x 0.15 | top surface |  |  |  | 3,000 |
| `floor_slab_d` | 2 x 2 x 0.15 | top surface |  |  |  | 3,000 |
| `floor_cobble_a` | 2 x 2 x 0.15 | top surface |  |  |  | 3,000 |
| `floor_cobble_b` | 2 x 2 x 0.15 | top surface |  |  |  | 3,000 |
| `floor_border` | 2 x 0.5 x 0.15 | top surface |  |  |  | 800 |
| `floor_border_corner` | 0.5 x 0.5 x 0.15 | top surface |  |  |  | 300 |
| `floor_medallion` | 4 x 4 x 0.15 | top surface |  |  |  | 6,000 |
| `floor_tomb` | 0.85 x 2.2 x 0.15 | top surface |  |  |  | 1,400 |
| `floor_grate` | 1 x 1 x 0.15 | top surface |  |  |  | 800 |
| `arena_wedge_a` | 6.8 x 13 x 0.35 | tip of the wedge, front +Z |  |  |  | 15,000 |
| `arena_wedge_b` | 6.8 x 13 x 0.35 | tip of the wedge, front +Z |  |  |  | 15,000 |
| `arena_center` | 4 x 4 x 0.2 | top surface |  |  |  | 6,000 |
| `arena_rim` | 6.8 x 1.6 x 0.9 | base centre |  |  |  | 15,000 |
| `arena_rim_b` | 6.8 x 1.6 x 0.9 | base centre |  |  |  | 15,000 |
| `arena_rim_c` | 6.8 x 1.6 x 0.9 | base centre |  |  |  | 15,000 |
| `wall_4` | 4 x 0.6 x 5 | base centre | 4 x 0.6 | yes |  | 8,000 |
| `wall_2` | 2 x 0.6 x 5 | base centre | 2 x 0.6 | yes |  | 8,000 |
| `wall_corner` | 0.9 x 0.9 x 5.2 | base centre | 0.9 x 0.9 | yes |  | 8,000 |
| `wall_end` | 0.7 x 0.8 x 5 | base centre | 0.7 x 0.8 | yes |  | 8,000 |
| `wall_low_4` | 4 x 0.6 x 1.1 | base centre | 4 x 0.6 |  |  | 8,000 |
| `wall_low_2` | 2 x 0.6 x 0.9 | base centre | 2 x 0.6 |  |  | 4,000 |
| `wall_ruin_4` | 4 x 0.6 x 3.2 | base centre | 4 x 0.6 | yes |  | 8,000 |
| `wall_ruin_b_4` | 4 x 0.6 x 2.4 | base centre | 4 x 0.6 | yes |  | 8,000 |
| `wall_niche_4` | 4 x 0.9 x 5 | base centre | 4 x 0.9 | yes | 5 | 8,000 |
| `wall_window_4` | 4 x 0.6 x 5 | base centre | 4 x 0.6 | yes |  | 8,000 |
| `arch_4` | 4 x 0.8 x 5 | base centre |  | yes |  | 8,000 |
| `arch_broken_4` | 4 x 0.8 x 4.4 | base centre |  | yes |  | 8,000 |
| `gate_frame` | 4 x 0.8 x 5 | base centre |  | yes |  | 8,000 |
| `gate_grille` | 2.8 x 0.25 x 4 | base centre |  |  |  | 8,000 |
| `gate_leaf` | 1.35 x 0.12 x 3.4 | base centre |  |  |  | 8,000 |
| `pillar` | 2.4 x 2.4 x 6 | base centre | radius 1.05 | yes |  | 8,000 |
| `pillar_slim` | 1.1 x 1.1 x 5 | base centre | radius 0.5 | yes |  | 8,000 |
| `pillar_broken_a` | 2.4 x 2.4 x 2.6 | base centre | radius 1.05 | yes |  | 4,000 |
| `pillar_broken_b` | 2.4 x 2.4 x 1.5 | base centre | radius 1.05 |  |  | 4,000 |
| `pillar_broken_c` | 2.4 x 2.4 x 1.5 | base centre | radius 1.05 |  |  | 4,000 |
| `pillar_drum` | 1.3 x 1.3 x 1.1 | base centre | radius 0.65 |  |  | 2,500 |
| `stair_2` | 2 x 3 x 1.5 | base centre | 2 x 3 |  |  | 8,000 |
| `stair_4` | 4 x 3 x 1.5 | base centre | 4 x 3 |  |  | 8,000 |
| `stair_side` | 0.35 x 3 x 1.9 | base centre | 0.35 x 3 |  |  | 8,000 |
| `railing_stone` | 2 x 0.25 x 1 | base centre | 2 x 0.25 |  |  | 4,000 |
| `railing_timber` | 2 x 0.12 x 1.1 | base centre | 2 x 0.2 |  |  | 4,000 |
| `cornice_broken` | 4 x 1 x 1.4 | base centre | 4 x 1 |  |  | 8,000 |
| `finial` | 0.5 x 0.5 x 1.6 | base centre | radius 0.25 |  |  | 4,000 |
| `buttress` | 1.2 x 2.2 x 5.5 | base centre | 1.2 x 2.2 | yes |  | 8,000 |
| `facade` | 12 x 2.4 x 11 | base centre | 12 x 2.4 |  |  | 15,000 |
| `cliff_a` | 6 x 3 x 7 | base centre |  |  |  | 15,000 |
| `cliff_b` | 4 x 3 x 6 | base centre |  |  |  | 8,000 |
| `rock_a` | 2.4 x 2 x 1.6 | base centre | radius 1 |  |  | 4,000 |
| `rock_b` | 1.4 x 1.2 x 0.9 | base centre | radius 0.6 |  |  | 4,000 |
| `snow_drift_a` | 3 x 2 x 0.4 | base centre |  |  |  | 8,000 |
| `snow_drift_b` | 2 x 1.4 x 0.3 | base centre |  |  |  | 4,000 |
| `snow_drift_c` | 4 x 1.4 x 0.6 | base centre |  |  |  | 8,000 |
<!-- /table:kit-arch -->

### 6.2 `env/props.glb`

<!-- table:kit-props -->
| Node | Width x depth x height | Pivot | Solid | Fades | Flames | Triangles |
| --- | --- | --- | --- | --- | --- | --- |
| `statue_ringer` | 2.2 x 2.2 x 3.65 | base centre | radius 1 | yes |  | 8,000 |
| `statue_headless` | 2.2 x 2.2 x 3.2 | base centre | radius 1 | yes |  | 8,000 |
| `sarcophagus` | 2.3 x 1 x 1.17 | base centre | 2.3 x 1 |  |  | 4,000 |
| `sarcophagus_open` | 2.9 x 1.7 x 1.1 | base centre | 2.4 x 1.1 |  |  | 8,000 |
| `altar` | 2.6 x 1.2 x 1.1 | base centre | 2.6 x 1.2 |  | 10 | 4,000 |
| `dais` | 5 x 3.4 x 0.45 | base centre |  |  |  | 8,000 |
| `pew` | 2.2 x 0.6 x 1 | base centre | 2.2 x 0.6 |  |  | 4,000 |
| `pew_broken` | 2.2 x 1 x 0.8 | base centre | 2 x 0.7 |  |  | 4,000 |
| `brazier` | 0.7 x 0.7 x 1.25 | base centre | radius 0.4 |  | 1 | 2,500 |
| `lantern_floor` | 0.45 x 0.45 x 1.1 | base centre | radius 0.25 |  | 1 | 2,500 |
| `torch_wall` | 0.15 x 0.35 x 0.7 | base centre |  |  | 1 | 2,500 |
| `candelabra` | 0.6 x 0.6 x 1.6 | base centre | radius 0.25 |  | 7 | 4,000 |
| `candles_a` | 0.5 x 0.4 x 0.25 | base centre |  |  | 6 | 800 |
| `candles_b` | 0.8 x 0.5 x 0.35 | base centre |  |  | 9 | 2,500 |
| `chandelier_fallen` | 1.8 x 1.8 x 0.8 | base centre | radius 0.8 |  | 3 | 4,000 |
| `cage_hanging` | 0.8 x 0.8 x 1.9 | base centre | radius 0.4 | yes |  | 4,000 |
| `banner_wall` | 0.9 x 0.08 x 3.2 | base centre |  |  |  | 8,000 |
| `banner_field` | 1 x 0.6 x 5.5 | base centre | radius 0.15 |  |  | 8,000 |
| `rug_runner` | 1.9 x 2 x 0.02 | base centre |  |  |  | 2,900 |
| `rug_runner_b` | 1.9 x 2 x 0.02 | base centre |  |  |  | 2,900 |
| `rug_end` | 1.9 x 2 x 0.02 | base centre |  |  |  | 2,900 |
| `rug_round` | 4.2 x 4.2 x 0.02 | base centre |  |  |  | 6,000 |
| `urn` | 0.45 x 0.45 x 0.65 | base centre | radius 0.28 |  |  | 2,500 |
| `urn_b` | 0.45 x 0.45 x 0.5 | base centre |  |  |  | 800 |
| `crate` | 0.7 x 0.7 x 0.7 | base centre | 0.7 x 0.7 |  |  | 2,500 |
| `barrel` | 0.6 x 0.6 x 0.9 | base centre | radius 0.32 |  |  | 2,500 |
| `shard_urn_a` | 0.2 x 0.15 x 0.05 | base centre |  |  |  | 300 |
| `shard_urn_b` | 0.15 x 0.12 x 0.05 | base centre |  |  |  | 300 |
| `shard_wood_a` | 0.6 x 0.12 x 0.04 | base centre |  |  |  | 300 |
| `shard_wood_b` | 0.35 x 0.1 x 0.04 | base centre |  |  |  | 300 |
| `rubble_s` | 0.8 x 0.6 x 0.3 | base centre |  |  |  | 2,500 |
| `rubble_s_b` | 0.8 x 0.6 x 0.3 | base centre |  |  |  | 2,500 |
| `rubble_m` | 1.6 x 1.2 x 0.55 | base centre | radius 0.65 |  |  | 4,000 |
| `rubble_l` | 3 x 2.2 x 0.9 | base centre | radius 1.2 |  |  | 8,000 |
| `headstone_a` | 0.7 x 0.18 x 1 | base centre | 0.7 x 0.25 |  |  | 2,500 |
| `headstone_b` | 0.6 x 0.2 x 0.8 | base centre | 0.6 x 0.25 |  |  | 2,500 |
| `cross_ring` | 0.8 x 0.2 x 1.5 | base centre | 0.5 x 0.25 |  |  | 4,000 |
| `grave_mound` | 1 x 2.1 x 0.3 | base centre |  |  |  | 4,000 |
| `fence_iron` | 2 x 0.08 x 1.45 | base centre | 2 x 0.2 |  |  | 4,000 |
| `fence_bent` | 2 x 0.3 x 1.3 | base centre | 2 x 0.3 |  |  | 4,000 |
| `fence_post` | 0.3 x 0.3 x 2 | base centre | radius 0.2 | yes |  | 4,000 |
| `tree_dead_a` | 4 x 4 x 5.5 | base centre | radius 0.35 | yes |  | 8,000 |
| `tree_dead_b` | 3 x 3 x 4.2 | base centre | radius 0.3 | yes |  | 8,000 |
| `stump` | 0.9 x 0.9 x 0.6 | base centre | radius 0.4 |  |  | 2,500 |
| `corpse_a` | 1.8 x 0.8 x 0.3 | base centre |  |  |  | 4,000 |
| `corpse_b` | 1.6 x 0.9 x 0.35 | base centre |  |  |  | 4,000 |
| `bones_pile` | 1.2 x 1 x 0.3 | base centre |  |  |  | 2,500 |
| `bones_pile_b` | 1.2 x 1 x 0.3 | base centre |  |  |  | 2,500 |
| `roots` | 2.4 x 1.6 x 0.4 | base centre |  |  |  | 4,000 |
| `bell_fallen` | 1.8 x 1.9 x 1.7 | base centre | radius 0.9 | yes |  | 4,000 |
| `well` | 1.9 x 1.9 x 2.8 | base centre | radius 0.95 | yes |  | 8,000 |
| `organ_pipes` | 3 x 0.9 x 4.5 | base centre | 3 x 0.9 | yes |  | 8,000 |
| `weapon_rack` | 1.6 x 0.5 x 1.5 | base centre | 1.6 x 0.5 |  |  | 4,000 |
| `book_stand` | 0.6 x 0.5 x 1.2 | base centre | radius 0.3 |  |  | 2,500 |
| `table` | 1.8 x 0.9 x 0.85 | base centre | 1.8 x 0.9 |  | 1 | 4,000 |
| `chest` | 1.1 x 0.7 x 0.75 | base centre | 1.1 x 0.7 |  |  | 2,500 |
| `chest_lid` | 1.1 x 0.7 x 0.3 | middle, turns there |  |  |  | 2,500 |
| `anvil` | 1.6 x 1 x 1.05 | base centre | 1.3 x 0.7 |  |  | 4,000 |
| `stash_reliquary` | 1.4 x 0.8 x 1.7 | base centre | 1.4 x 0.8 | yes |  | 4,000 |
| `waypoint` | 3 x 3 x 0.2 | base centre |  |  |  | 6,000 |
| `shrine` | 1.2 x 1.2 x 2.3 | base centre | radius 0.55 | yes |  | 4,000 |
| `portal_frame` | 2.6 x 0.8 x 3.6 | base centre |  |  |  | 8,000 |
| `bell_standing` | 2.1 x 1.1 x 3.3 | base centre | radius 0.8 | yes |  | 8,000 |
| `bell_standing_bell` | 1 x 1 x 1.1 | middle, turns there |  |  |  | 2,500 |
<!-- /table:kit-props -->

### 6.3 `env/vault.glb`

The second set of halls: charnel house, cistern, chandlery. It has an atlas of its own, 1536 px, and comes after the title.

<!-- table:kit-vault -->
| Node | Width x depth x height | Pivot | Solid | Fades | Flames | Triangles |
| --- | --- | --- | --- | --- | --- | --- |
| `bone_wall` | 3 x 0.7 x 2.6 | base centre | 3 x 0.7 | yes |  | 8,000 |
| `bone_pillar` | 1.3 x 1.3 x 4.2 | base centre | radius 0.6 | yes |  | 8,000 |
| `bier_skulls` | 2.3 x 1.1 x 1.5 | base centre | 2.3 x 1.1 |  | 3 | 4,000 |
| `skull_heap` | 1.4 x 1 x 0.45 | base centre |  |  |  | 4,000 |
| `cistern_pillar` | 1.4 x 1.4 x 4.6 | base centre | radius 0.65 | yes |  | 8,000 |
| `bell_wheel` | 2.6 x 1.2 x 2.9 | base centre | 2.5 x 1.1 | yes |  | 8,000 |
| `sluice` | 1.8 x 0.7 x 2.2 | base centre | 1.8 x 0.7 | yes |  | 4,000 |
| `water_basin` | 1.7 x 1.7 x 1 | base centre | radius 0.8 |  |  | 4,000 |
| `wax_vat` | 1.7 x 1.7 x 1.5 | base centre | radius 0.8 |  | 1 | 4,000 |
| `candle_rack` | 2.2 x 0.8 x 2 | base centre | 2.2 x 0.7 | yes |  | 4,000 |
| `candle_great` | 1.3 x 1.3 x 2.5 | base centre | radius 0.55 | yes | 5 | 4,000 |
| `mould_table` | 2 x 0.95 x 1.2 | base centre | 2 x 0.9 |  | 1 | 4,000 |
| `wax_spill` | 2.2 x 1.8 x 0.05 | base centre |  |  |  | 3,000 |
<!-- /table:kit-vault -->

## 7. Before you hand a file over

1. Open the GLB in an empty Blender scene: does it stand on the ground, face -Y and carry the right names?
2. `asset-manifest.ts --check` shows no line for it. `warn` lines are advice, `FAIL` lines are not.
3. Look at it in the game from the game camera, on snow and in the crypt, standing and at the moment of the strike.
4. The rest is taste, and the art bible has it.

## 8. What is in the folder now

Written by the script. "Stand-in" means that the code still draws it.

<!-- table:state -->
| File | Width x depth x height | Triangles | Joints | Clips, cuts |
| --- | --- | --- | --- | --- |
| `penitent` | 1.46 x 0.73 x 2.07 | 38,517 | 53 | attack1 0.5 s strike 0.26, attack2 0.5 s strike 0.26, attack3 0.7 s strike 0.33, core 0.67 s strike 0.34, death 0.9 s, evade 0.33 s, guard 0.37 s strike 0.32, hit 0.3 s, idle 3.2 s, run 0.53 s, spawn 0.9 s, stun 1.4 s, tactical 0.7 s strike 0.29, ultimate 1 s strike 0.61, walk 1.07 s |
| `rimebinder` | 1.31 x 0.7 x 2.06 | 31,837 | 52 | attack1 0.4 s strike 0.35, attack2 0.4 s strike 0.33, attack3 0.53 s strike 0.36, core 0.6 s strike 0.4, death 0.73 s, evade 0.33 s, guard 0.37 s strike 0.32, hit 0.3 s, idle 3.2 s, run 0.6 s, spawn 0.9 s, stun 1.4 s, tactical 0.57 s strike 0.43, ultimate 1.07 s strike 0.48, walk 0.97 s |
| `husk` | 1.83 x 1.15 x 1.57 | 6,489 | 38 | attack1 0.9 s strike 0.39, death 0.73 s, death2 0.73 s, hit 0.3 s, idle 3.2 s, run 0.47 s, spawn 0.9 s, special1 1.43 s strike 0.35, stun 1.4 s, walk 0.8 s |
| `votary` | 1.34 x 1.09 x 2.3 | 8,928 | 40 | attack1 1.37 s strike 0.43, death 0.73 s, death2 0.73 s, hit 0.3 s, idle 3.2 s, run 0.47 s, spawn 0.9 s, special1 1.83 s strike 0.63, stun 1.4 s, walk 0.73 s |
| `hauler` | 2.92 x 2.65 x 2.73 | 12,995 | 37 | attack1 1.93 s strike 0.46, attack2 1.47 s strike 0.47, death 0.9 s, death2 0.9 s, hit 0.33 s, idle 3.2 s, run 0.8 s, spawn 0.9 s, special1 2.6 s strike 0.35, stun 1.4 s, walk 1.07 s |
| `oathbound` | 1.59 x 2.26 x 1.93 | 9,310 | 38 | attack1 1.27 s strike 0.51, attack2 0.87 s strike 0.4, death 0.73 s, death2 0.73 s, hit 0.3 s, idle 3.2 s, run 0.53 s, spawn 0.9 s, stun 1.4 s, walk 0.97 s |
| `cantor` | 8.53 x 5.29 x 7.1 | 47,634 | 65 | attack1 1.73 s strike 0.49, attack2 2.27 s strike 0.51, attack3 1.87 s strike 0.51, death 3.6 s, hit 0.37 s, idle 3.2 s, roar 2.2 s strike 0.5, run 0.97 s, spawn 3.2 s, special1 3.8 s strike 0.34, special2 4.1 s strike 0.22, special3 3 s strike 0.33, stun 1.4 s, walk 1.2 s |
| `wright` | 3.47 x 6.03 x 4.6 | 49,905 | 53 | attack1 1.8 s strike 0.53, attack2 1.5 s strike 0.23, attack3 3.07 s strike 0.38, death 4 s, idle 3.2 s, roar 2.4 s, run 0.5 s, spawn 1.97 s, special1 3.1 s strike 0.65, special2 2 s strike 0.55, special3 1.8 s strike 0.61, stun 1.4 s, walk 1 s |
| `puppet` | 1.19 x 0.68 x 1.73 | 2,425 | 7 | hit 0.6 s, idle 4 s, stun 2 s |
| `taperling` | 0.29 x 0.29 x 1.06 | 4,604 | 14 | attack1 1.03 s strike 0.41, death 0.73 s, death2 0.73 s, hit 0.3 s, idle 3.2 s, run 0.4 s, spawn 0.9 s, stun 1.4 s, walk 0.7 s |
| `clot` | 2.06 x 2.29 x 2.32 | 8,552 | 15 | attack2 2 s strike 0.48, death 0.9 s, idle 3.2 s, spawn 1 s, stun 1.4 s, walk 0.67 s |
| `weapon-greatsword` | 0.42 x 0.08 x 1.72 | 2,970 |  |  |
| `weapon-flail_censer` | 0.34 x 0.35 x 1.22 | 2,700 |  |  |
| `weapon-warhammer` | 0.46 x 0.29 x 1.52 | 2,586 |  |  |
| `weapon-falchion` | 0.25 x 0.04 x 1.26 | 2,316 |  |  |
| `weapon-staff_rime` | 0.31 x 0.23 x 2.02 | 2,849 |  |  |
| `weapon-orb_umbral` | 0.3 x 0.3 x 0.45 | 2,630 |  |  |
| `weapon-scythe_choir` | 0.83 x 0.09 x 1.86 | 2,807 |  |  |
| `weapon-mace_nail` | 0.54 x 0.48 x 1.34 | 2,914 |  |  |
| `gear/penitent/hood_votive` | 0.35 x 0.46 x 0.5 | 3,308 | 53 | his body is cut at `helm` |
| `gear/penitent/crown_nails` | 0.44 x 0.41 x 0.5 | 3,350 | 53 | his body is cut at `helm` |
| `gear/penitent/mask_wax` | 0.86 x 0.34 x 0.34 | 3,310 | 53 | his body is cut at `helm` |
| `gear/penitent/sallet` | 0.37 x 0.37 x 0.37 | 3,180 | 53 | his body is cut at `helm` |
| `gear/penitent/coif` | 0.64 x 0.43 x 0.47 | 3,410 | 53 | his body is cut at `helm`; the last 1,250 only over `hauberk` |
| `gear/penitent/robe_mourner` | 1.31 x 0.71 x 1.32 | 10,345 | 53 | his body is cut at `arms` |
| `gear/penitent/hauberk` | 1.08 x 0.54 x 1.37 | 10,696 | 53 | his body is cut at `chest` |
| `gear/penitent/cuirass_bell` | 0.95 x 0.58 x 1.17 | 9,829 | 53 | his body is cut at `chest` |
| `gear/penitent/mantle_frost` | 1.15 x 0.86 x 1.53 | 10,581 | 53 | his body is cut at `chest` |
| `gear/rimebinder/greathelm` | 0.28 x 0.3 x 0.43 | 3,000 | 52 | his body is cut at `head` |
| `gear/rimebinder/crown_nails` | 0.4 x 0.4 x 0.38 | 2,500 | 52 | his body is cut at `crown` |
| `gear/rimebinder/mask_wax` | 0.58 x 0.44 x 0.29 | 2,620 | 52 | his body is cut at `crown` |
| `gear/rimebinder/sallet` | 0.35 x 0.43 x 0.46 | 3,400 | 52 | his body is cut at `head` |
| `gear/rimebinder/coif` | only a cut |  |  | his body is cut at `crown` |
| `gear/rimebinder/plate_penitent` | 1.01 x 0.56 x 1.22 | 9,420 | 52 | his body is cut at `collar` |
| `gear/rimebinder/hauberk` | 0.9 x 0.66 x 1.54 | 10,874 | 52 | his body is cut at `sleeves` |
| `gear/rimebinder/cuirass_bell` | 1.05 x 0.53 x 0.79 | 9,907 | 52 | his body is cut at `collar` |
| `gear/rimebinder/mantle_frost` | 0.98 x 0.95 x 1.61 | 8,349 | 52 | his body is cut at `collar` |
| `env/arch` | 58 of 58 pieces | 105,004 |  |  |
| `env/props` | 64 of 64 pieces | 160,738 |  |  |
| `env/vault` | 13 of 13 pieces | 50,459 |  |  |
<!-- /table:state -->
