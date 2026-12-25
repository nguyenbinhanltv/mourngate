# Contract with aaa-studio

Version 1 (`CONTRACT_VERSION` in `src/contracts/asset-manifest.schema.ts`). How files come from aaa-studio, or from any other folder, into this game: what may come over, what is checked and what is converted. What a file must look like is in `blender-export-spec.md`.

```
pnpm exec tsx scripts/sync-from-studio.ts --from <dir> [--map sheet.json] [--only id] [--dry-run] [--force]
pnpm exec tsx scripts/asset-manifest.ts [--check]
```

## 1. Rules

1. The studio is a source of files, never of code. Nothing in `src`, `dev` or `scripts` imports from it; a test checks that.
2. The script only reads the source folder. It never starts the studio, never opens its private data store and never goes to the network.
3. One refusal means that nothing is written. Files are prepared in a temporary folder inside the project and then moved into place; if a move fails, the old files come back.
4. A file or cue that somebody made or changed here is never replaced without `--force`. "Changed" means: its hash is not the one the last import wrote.
5. A second run with the same input writes nothing.
6. No file without a licence record.

## 2. What may come over

The studio's code is **AGPL-3.0**. This game must not copy, port or import it, shader snippets and tools included. Formats, field names and numbers are facts and may be used. Models, clips, sound and pictures are all rights reserved unless the record of that file says otherwise.

| Studio files | May they come over? |
|---|---|
| Foley bank | yes, CC0; keep the source list |
| Files marked project-made, and sounds rendered from the studio's own recipes | yes, once the owner's approval is recorded for each import |
| Files of a published release, scope `redistributable` | yes; the two approvals of the release count |
| Files marked user-private: HIYUKI, katana, saya, dummy, Ta Hoi Yen, their motion and voices | never |
| Files without a record | no, until they have one |
| Kit parts under the AGPL grant | no |
| Vendor effects (MIT, Apache-2.0) | not through this script: they are code, and written for WebGL2 |

The script refuses:

* no licence record, `user-private`, `unrecorded`, or any other word than `project-made` and `third-party`;
* `project-made` without `approvedOn`, except from a published release;
* `third-party` without `terms`, or with terms that are not on this list, in any usual spelling. It is a list of good names, so a licence nobody has thought of is refused too, and so are GPL, NC, ND and SA terms, choices ("MIT or GPL") and names with extra conditions:
  * free to use: CC0-1.0, PDDL-1.0, Unlicense;
  * with a `credit` line in the record: CC-BY (1.0 to 4.0), MIT, BSD-2-Clause, BSD-3-Clause, Apache-2.0, OFL-1.0 and OFL-1.1;
* a VRM whose own metadata forbids redistribution, changes or commercial use, whatever the record says. The studio's default is to forbid redistribution, so the maker must finish the character again with the right terms;
* the four private studio models by content hash, under any name and with any record. `asset-manifest.ts` and the tests refuse them too.

Whoever writes the record answers for it: the script cannot know whether it is true.

## 3. Source folders

| Folder | Recognised by | Trust |
|---|---|---|
| Release `releases/<name>/<version>/` | `manifest.json` with schema `tt-bundle/1` | every listed file must have its size and SHA-256; nothing else may lie there; flat names only; `sdkRange` 1.x; two approvals. If `published.json` lies three folders above, it must list this version with the hash of the manifest |
| Finished character `<character>/` | `work/lod/<hash of the VRM>/report.json`, or that LOD folder itself | the report must have passed and belong to the VRM beside it; sizes as in the report |
| Plain export folder | anything else | if `assets.json` lies in it, sizes and hashes must match; otherwise the hashes are recorded now |

Names that leave the folder are refused: `..`, absolute paths, backslashes and links that point outside.

## 4. Import sheet

The sheet says which files become which asset, and under which licence. It is `import.json` in the source folder, or any file named with `--map`. Releases need `--map`, because nothing may be added to them.

```json
{
  "schema": "mourngate-import/1",
  "licence": { "licence": "project-made", "origin": "aaa-studio, character workshop", "approvedOn": "2026-12-25" },
  "assets": [
    {
      "id": "oathbound", "kind": "character", "file": "lod0.glb", "height": 1.9,
      "lods": ["lod1.glb", "lod2.glb"], "clipFile": "clips.glb", "events": "clips.json",
      "clips": { "cheer": null, "thrust": "attack1" },
      "cues": { "slash": { "type": "vfx_spawn", "id": "slash" } },
      "sockets": { "Socket_RightHand": { "bone": "hand.R", "offset": [0, 0.02, 0] } }
    },
    { "id": "greatsword", "kind": "weapon", "file": "sword.glb" },
    { "id": "sounds", "kind": "audio", "file": "slots.json",
      "licence": { "licence": "third-party", "origin": "foley bank", "terms": "CC0-1.0" } }
  ]
}
```

| Field | For | Meaning |
|---|---|---|
| `id` | all | character folder, weapon base, or any name for a set of sounds |
| `kind` | all | `character`, `weapon`, `environment`, `texture`, `icon`, `audio` |
| `file` | all | main file, relative to the folder. For audio: the slot rows as JSON |
| `licence` | all | own record instead of the one above: `licence`, `origin`, `terms`, `credit`, `approvedOn` |
| `target` | environment, texture, icon | path under `public/assets` |
| `height` | character | metres from the ground to the top of the rest pose. The file must agree within 3 % |
| `lods` | character | LOD 1 and 2 with the same skeleton |
| `clipFile` | character | GLB with the clips, same bone names. The studio's LOD tool deletes clips, so LOD files need it |
| `clips` | character | studio name to ours, or `null` to leave the clip out |
| `events` | character | clip data (section 6), or a finished `anim-events.json`. Without it the `extras` of the clips are read |
| `cues` | character | studio cue kind to one of our events. Kinds without a line are left out and reported |
| `sockets` | character | another bone, or a shift in metres |
| `slots` | audio | studio slot to one of our cues, or `null` |

## 5. Characters

| Checked | Rule | Otherwise |
|---|---|---|
| Container | GLB 2, right length, nothing outside the file, no extension the loader lacks | refused |
| Scale | rest pose within 3 % of `height` | refused, with a hint when it looks like centimetres |
| Feet | lowest point within 1 cm of 0 | refused |
| Forward | up x (right arm - left arm) points to +Z, at least 0.98 | refused |
| Clips | every name is known, no name twice, `idle` exists | refused |
| Sockets | all five exist, each once | added when missing |
| Budget | triangles, joints, materials, texture size | warning |

Converted on the way: meshopt compression is unpacked (the game loads GLBs without a decoder), clips are merged and renamed, travel is taken out of `root` and `hips` because the sim moves the character, sockets are added, and the bones that the views look up are renamed to `hips`, `spine` and `head`. Materials stay as they are: textures and factors are read; MToon, spring bones, expressions and morphs are ignored.

### Sockets from the humanoid

| Socket | VRM bone | Other names found | Place and axes |
|---|---|---|---|
| `Socket_RightHand` | `rightHand` | `hand_R`, `hand.R`, `RightHand`, Mixamo | 5 % of the height beyond the wrist, 1 % towards the palm; +Y forward (blade), +X along the fingers (edge) |
| `Socket_LeftHand` | `leftHand` | the same | the same |
| `Socket_Chest` | `upperChest`, else `chest`, `spine` | `chest`, `Spine2` | a third of the way to the head |
| `Socket_Head` | `head` | `head` | at `height` |
| `Socket_Ground` | top of the skeleton | | the origin; beside the skeleton when the hips are its top |

Axes are taken from the rest pose, because bone axes differ between tools. Existing sockets are never moved.

### Clip names

Upper and lower case and a prefix up to `|` do not matter.

| Ours | From |
|---|---|
| `idle` | `idle`, `stand` |
| `walk` | `walk` |
| `run` | `run`, `sprint` |
| `evade` | `evade`, `dash`, `dodge`, `roll` |
| `attack1`, `attack2`, `attack3` | the same, `atk1`, `atk2`, `atk3`; `attack` is `attack1` |
| `core` | `core`, `heavy`, `skill` |
| `tactical` | `tactical`, `cast` |
| `guard` | `guard`, `block`, `parry` |
| `ultimate` | `ultimate`, `ult` |
| `hit` | `hit`, `hurt` |
| `stun` | `stun`, `stagger` |
| `death`, `death2` | the same; `die` is `death` |
| `spawn` | `spawn`, `rise` |
| `roar`, `special1`, `special2`, `special3` | the same |
| left out | `combo`, `cheer`, `wave`, `victory`, `tpose`, `t-pose` |

## 6. Clip data to anim-events.json

The studio keeps clip data in TypeScript. Export it as JSON: a list of clips, or an object with `clips`. Times are seconds when `dur` is given, frames when `frames` and `fps` are given. Baked GLBs carry the frame form as `extras` of each animation.

| Studio | Ours | Note |
|---|---|---|
| `dur`, or `frames` / `fps` | `duration` | must agree with the GLB within 1/60 s |
| `swings` [from, to] | `hit_start`, `hit_end` | |
| `hits` without `swings` | `hit_start`, `hit_end` | derived: 5 frames at 60 fps before and after each blow |
| `cancel` | `cancel_window`, end 1 | the studio stores only the start |
| no `cancel`, but `hits` | `cancel_window` | derived: 10 frames at 60 fps after the last blow |
| `travel` | `stride` for loops | metres; otherwise measured while taking the travel out |
| `cues` [time, kind] | `vfx_spawn` or `sfx_cue` | only kinds named in the sheet |
| `footLocks` [foot, from, to] | `footstep` at `from` | which foot is not kept |
| `loop` | `loop` | our clip table decides; a difference is reported |
| `stops` (hit-stop) | nothing | `sim/tuning.ts` owns it |

Times become shares of the clip from 0 to 1 with four decimals. The sim does not read them: damage and cancelling come from `sim/tuning.ts`, and the view lines `hit_start` up with the damage frame.

## 7. Sounds

Input is the slot registry as JSON (`key`, `gain`, `pitchSpread`, `variants`, `maxVoices`, `cooldownMs`, `loop`) and the rendered files `<key>_<n>.wav` beside it, 16-bit PCM.

| Studio | Cue |
|---|---|
| `gain` (linear) | `volumeDb` = 20 log10(gain) |
| `pitchSpread` | `pitchJitter`, both a plus-minus share |
| `maxVoices`, `cooldownMs`, `loop` | `maxConcurrent`, `cooldownMs`, `loop` |
| `variants` | `files`: `audio/studio/<cue>-<n>.wav` |
| bus, `duckDb`, `gainSpread`, reverb, recipe | nothing: the game has its own mixer |
| nothing | `category` and `spatial` come from `game/audio/cues.ts`; sounds placed in the world are mixed down to one channel |

| Slot | Cue |
|---|---|
| `sfx_hit_light` | `impact.flesh` |
| `sfx_hit_heavy` | `impact.heavy` |
| `sfx_hit_crit_spark` | `impact.crit` |
| `sfx_stagger_break` | `boss.stagger` |
| `sfx_parry_clang` | `hero.block` |
| `sfx_dodge_whoosh` | `hero.evade` |
| `sfx_player_hurt` | `hero.hurt` |
| `sfx_quick_swap_burst` | `skill.changeofvow.cast` |
| `sfx_boss_telegraph_dodge` | `telegraph.warn` |
| `sfx_boss_telegraph_parry` | `telegraph.boss` |
| `sfx_env_tile_shift` | `impact.stone` |
| `sfx_ui_click_confirm` | `ui.click` |
| `sfx_ui_skill_ready` | `ui.ready` |
| `sfx_perfect_dodge_slowmo`, `sfx_env_grapple_hook` | left out |

* Every cue already has a sound from `bake-audio.ts`, so an import of sounds needs `--force`. It replaces only the cues of the sheet. The baked files stay in the folder; `asset-manifest.ts` names them, and `bake-audio.ts` removes them on its next run.
* Our own sounds are levelled to one loudness and mixed between about -5 and -18 dB; the studio's are not. Listen before you keep an imported level. `bake-audio.ts --manifest` puts all mix values back to those in `cues.ts`, so write a level that shall stay there.
* `bake-audio.ts` without `--only` bakes every cue again and takes imported ones back. Run the import after it.

## 8. Records

| File in `public/assets` | Written by | Holds |
|---|---|---|
| `manifest.json` | `asset-manifest.ts`, and at the end of every import | id, kind, path, bytes, SHA-256, source and licence of every file |
| `studio-lock.json` | the import | per file: source folder or release, original name, hash before and after conversion, licence, origin, terms, credit, approval day, studio commit; per cue: its hash |

The lock ships with the game, so it holds no absolute path. Commit both files together with the assets.

`asset-manifest.ts --check` writes nothing and exits with 1 when a file differs from the manifest, is unknown, or is missing; when a character fails `validateCharacter`, the audio manifest or a kit file fails its check; or when a private studio model is found. Weapons that are missing are only a warning, because the game draws a stand-in.

## 9. Not supported

* VRM 0.x (faces -Z, other terms) and VRMA clips. Bake the clips into a GLB with the bones of the character.
* Draco and KTX2: the game has no decoder for them.
* The foley bank as one file: cut it into WAVs named as slots first.
* Studio TypeScript, its database and its working documents.
* LOD 1 and 2 are checked and copied, but the game does not load them yet.

## 10. Changing this contract

Additions that old files survive keep the version. A change that makes an old file wrong raises `CONTRACT_VERSION`; then the validators, this page, `blender-export-spec.md` and `tests/contracts.test.ts` change together, and every asset is imported again.
