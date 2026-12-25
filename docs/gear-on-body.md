# Gear on the body

Plan for the queue entry "Gear on the body" of `expansion-roadmap.md`: the helm and the chest that drop are the ones the hero wears. For one Blender artist per hero and one render engineer. **M** = measured on the files of 2026-12-25 (`penitent.glb` 38,517 triangles, 53 joints; `rimebinder.glb` 31,837, 52 joints) or read in the source of three r188. **E** = estimate, not verified. Metres, axes of the Blender scripts: z up, front is −y, his left is +x.

* First milestone: four helm shapes and three chest shapes per class. Nine new files (5 helms, 4 chests); the other shapes are today's body or a part of it.
* Today's bodies stay the base, the default look and the stand-in. They are not baked again: only the order of their triangles changes, so that one draw range can leave out helm and chest.
* Each figure gets two permanent slot meshes (helm, chest) with fixed buffers and textures. A change of gear overwrites their content. After the loading screen no mesh, material, texture or pipeline is created.
* Dressed: at most 42,400 triangles with the weapon, +2 draw calls, +28 MB of video memory, 3.1 to 4.6 MB of files (E).

## 1. What a player sees
At 1080p a hero is 165 px tall in the normal framing, 138 with an elite, 110 in a boss fight (M: 108, 90 and 72 px per metre). One pixel is 9 to 14 mm: a detail under 0.03 m is noise, a difference in outline needs 0.06 m.

Rough stand-ins of all shapes on the real skeletons, seen through the game camera (idle and run, 8 directions), show where the work pays. Pixels of outline that differ in the boss framing, of about 4,800 (Penitent) and 4,000 (Rimebinder):

| Chest | px | Helm | px |
|---|---|---|---|
| Penitent: hauberk / robe / mantle against today | 2,210 / 2,420 / 2,420 | Penitent: coif / hood / nail crown / sallet against today | 75 / 54 / 114 / 72 |
| Penitent: hauberk against robe | 2,670 | Penitent: **coif against sallet** | **19** |
| Rimebinder: mantle / plate against today | 940 / 290 | Rimebinder: great helm / nail crown / bare hood against today | 89 / 165 / 183 |

A chest changes the whole figure; a helm is known by its top, its colour and its light. Two round steel helms cannot be told apart from above. The weakest new chest is the Rimebinder's plate: it lives from its big pauldron and bright steel, so do not make either smaller. As built, the same count gives 480 px of 4,290 for that plate and 1,710 for the mantle; great helm 97, nail crown 173, great helm against nail crown 141 (M, idle and run, 8 directions).

Of the 24 pairs of class and base, 4 are today's look, 9 get a model, 1 is a cut of today's (the Rimebinder's coif), and 10 stay a colour on a shared shape until the second milestone.

**Class signs no piece may remove.** Penitent: the broken wheel behind the head, chained forearms, bells. Rimebinder: bare pale forearms, belt and, in this milestone, his long frozen coat.

| Base | Penitent | Rimebinder |
|---|---|---|
| greathelm | today's (start) | **new** |
| hood_votive | **new** | today's: hood, wax mask, crown of candles (start) |
| crown_nails | **new** | **new** |
| coif | **new** | his own hood without the candles, steel dye: no file |
| sallet | greathelm in bright steel | greathelm in bright steel |
| mask_wax | greathelm in wax, as today | today's, wax dye |
| plate_penitent | today's (start) | **new** |
| hauberk | **new** | plate in rust |
| robe_mourner | **new** | today's (start) |
| mantle_frost | plate and cloak in frost blue, as today | **new** |
| cuirass_bell | plate in bronze | plate in bronze |
| rags_saint | robe in bone linen | today's, bone dye |

**Second milestone:** hauberk for the Rimebinder and mantle_frost for the Penitent first, because chests change most; then sallet for both, cuirass_bell, and mask_wax with 0.35 m ribbons. It needs a higher limit for the download, see 3.3.

### The new shapes
The picture in the bag is the model sheet: same materials (`IconMats.TABLE` in `tools/blender/env/props_items.py`), same ornaments, same counts. Scale from icon to body: helms × 0.35 (Rimebinder × 0.32), torsos × 0.5 across and × 0.69 in height.

| Piece | Silhouette | Triangles |
|---|---|---|
| **Penitent** coif | Close round hood of steel mail 0.25 wide, top at z 1.91, leather cord wound twice around the brow with a bronze stud, spreading into a mail cape that reaches 0.33 from the axis at z 1.46. The opening for the face is straight under the cord and narrow at the chin: a round one looked like a gaping mouth from the camera. The cape (last 1,250 triangles) is drawn only over the hauberk; it would come through the cowl or the rolled hood. As built (M). | 3,410 |
| hood_votive | Oxblood cloth hood 0.27 wide; four burning candles 0.05 to 0.10 tall in a crust of wax on the crown, flames at z 2.06. The crust is one broad cake with four runs, 0.034 to 0.088 long: seven of much the same length all around it were a starfish from above. The limp peak rises to z 1.95 and falls back and to his left, **through the gap that is broken out of the wheel**, down behind the rim to x 0.21, y +0.29, z 1.73. As first planned, to y +0.15 at z 1.85, it would lie in front of the wheel, and from behind nobody would see it. The opening for the face is a pointed arch that runs open into the collar, its hem darker than the hood: a rolled rim closed under the chin, as on the picture, is a pair of red lips from the camera. No upright cone: `art-bible.md` forbids a cone helmet. As built (M). | 3,310 |
| crown_nails | Two iron rings 0.30 across at z 1.79 and 1.84 around a head wrapped in dark cloth, plain above z 1.85, because windings that close on the top of the head are a scribble inside the rings; 13 nails, 0.026 thick at the foot (0.022 was a line of two pixels), straight above the upper ring, leaning 0.06 outwards, 0.20 tall in front and 0.09 behind, tips at z 2.08; blood-red wax at the brow. The nails are brighter and the cloth darker than in the bag: from above the nails in front stand before the head. As built (M). | 3,350 |
| hauberk | Mail tunic of pale worn iron eaten by rust, clearly lighter than the brown of the bag (6.2, brightness), without cloak or cowl: 0.47 across the shoulders, sleeves opening to 0.25 at the elbow, hem 0.54 wide at z 0.62, plated legs below. Under hem and sleeves a torn edge of pale linen: without it rust, dark legs and floor ran together. Strap with a bronze ring at z 1.14, above his own belt. From the belt down the back hangs what is left of his cloak, an oxblood strip 0.25 wide with torn pale ends down to z 0.37: the colour of his class, and all that streams when he runs or evades. As built (M). | 10,690 |
| robe_mourner | Grey robe, lighter than in the bag, where it has the tone of the floor, and nearly without violet in the picture itself, because the cold fill light of the game adds it: rolled hood 0.49 across on the shoulders with its bag behind down to z 1.35, a tone lighter than the wool it lies on (at 0.44 the helm hid it from above), in few long folds that run along the wreath and sag on the bag (folds across it were a row of lumps from behind); sleeves opening from 0.21 to 0.34, measured at right angles to the arm, above ending on the first third of the forearm, below nearly at the wrist; four skirt panels down to z 0.41 to 0.46, rope belt with a small bell. The pale stole comes out from under the hood in front and behind and hangs down to z 0.51 in front and about 0.65 behind: a ring of it around the neck sank into the hood. The red nail sits on its lower end, because the helm hides the chest. The forearms are wound in linen: the steel ones go with this cut, and the right hand hung in the air. As built (M). | 10,350 |
| **Rimebinder** greathelm | Black flat-topped bucket 0.24 wide (0.28 at the band) from z 1.61 to 1.88, brass cross 0.044 wide over the lid, two brass bands: his only flat top. The edge of the lid is worn to bare steel: black against the dark floor nobody saw that it is flat. With the sock of 2.2. As built (M). | 3,000 |
| crown_nails | The same rings and nails, 0.27 across, on his own dark hood; tips at z 2.03 and 0.40 apart. As built (M). | 2,500 |
| plate_penitent | Steel cuirass 0.41 wide over his coat; left pauldron 0.42 across, middle at (0.236, 0, 1.45), top at z 1.64, with five nails that stand out by 0.07 to 0.13; right one 0.27; the third tier of both goes halfway with the arm. Three lames from the belt to z 0.86, their edge arched over each thigh; lames over both upper arms, on the left down over the wide cuff, so his sleeves do not show between the plates; right cuff and both forearms stay bare. Linen strip 0.20 wide with the red nail down to z 0.55, torn into two tails from z 0.89, one for each leg. As built (M). | 9,420 |
| mantle_frost | Ring of pale fur on the shoulders, 0.6 across and 0.71 with the loose tips, locks hanging to z 1.26; frost-blue cloak from it to z 0.10, 0.93 wide at the hem with the rime, **behind the arms**: at the hem the front 165° stay open, at the elbows 245°; his own coat shows there. Three slits, a crust of rime on the hem with icicles to z 0.02. Silver clasp and chain on the fur, eight icicles in front, five behind. As built (M). | 8,300 |

## 2. How the bodies are split
### 2.1 Order of the triangles
Every part of a body is one unbroken run in the index of today's files (M: 36 runs for 36 parts, 26 for 26). The runs are put into this order; vertices, pictures, weights and clips keep their bytes.

| Penitent | Triangles | From | Rimebinder | Triangles | From |
|---|---|---|---|---|---|
| helm | 2,500 | 0 | stubs, circlet, needles, cap | 5,480 | 0 |
| halo, nails, embers, legs, belt, bells, swag, gauntlets, chains, sleeves | 15,598 | cut `helm` 2,500 | mask, hood | 3,198 | cut `crown` 5,480 |
| arm plates | 2,300 | cut `arms` 18,098 | arms, manacle, legs, belt, bells | 8,220 | cut `head` 8,678 |
| cuirass, skirt, tassets, cloaks, tabards, cowl, pauldrons, their nails and wax | 18,119 | cut `chest` 20,398 | sleeves, then robe, coat, icicles, bodice | 2,100 + 8,199 | cuts `sleeves` 16,898, `coat` 18,998 |
| | | | votives, star, cape | 4,640 | cut `collar` 27,197 |

A helm moves the start of the draw range, a chest moves its end: one draw for any combination.
* Penitent: all three helms start at `helm`; hauberk ends at `chest` (arm plates stay); robe_mourner ends at `arms` (plates do not fit into wide sleeves).
* Rimebinder: greathelm starts at `head`, crown_nails and coif at `crown`; plate_penitent and mantle_frost end at `collar`.

### 2.2 Seams
Largest movement of the rims over all 15 clips, 25 poses each (M). The game also mixes clips: Guard and Tactical play above the belt over running legs, and `Figure.pose` turns the hips up to 1.2 rad against the spine; that is the worst case of the waist.

| Seam | Penitent | Rimebinder | Rule |
|---|---|---|---|
| Neck: rim of a rigid helm against the chest | up 0.138, down 0.070 (ultimate), sideways 0.18, turn 74° (attack1) | up 0.111, down 0.083 (stun), sideways 0.16, turn 70° (core) | Below z 1.70 (Rimebinder 1.64) a helm, without its tail, stays inside today's: x ±0.135, y −0.175 to +0.155 (±0.12, ±0.14). Then it fits every collar as today's does. Every Penitent chest and the Rimebinder's greathelm bring a **sock**: a closed black tube, radius 0.085 (0.075), z 1.48 to 1.72 (1.46 to 1.66), weights of `neck`, `head`, `chest`. A rising helm shows cloth, never its inside. |
| Shoulder: arm above level | 68° (spawn) | 46° (core) | No armholes: sleeve and torso are one closed surface. The Penitent's base sleeves stay inside (radius 0.114 at the shoulder, 0.077 above the elbow, 0.104 with plates); new cloth lies 0.015 outside of that. |
| Waist: chest against hips | up 0.17; sideways 0.25, turn 58°; **mixed: 0.35, 112°** | up 0.15; sideways 0.17, turn 45°; **mixed: 0.32, 101°** | A torso is one mesh from the neck to below the hips, never two that meet. The belt stays (rigid on `hips`, z 0.96 to 1.15, half width 0.22): there a Penitent torso is at most 0.200 × 0.185. **That holds for the belt only.** Right below it his thighs are wider than that: they reach x 0.194 to 0.202 between z 0.90 and 1.00, the cuisses 0.212 at z 0.85 (M). Cloth that hangs there lies 0.028 outside of them, 0.035 below z 0.86 (`Body.clear` with `thigh_*` and `cuisse_*`), and may be drawn in behind the bells by 0.015 at most. |
| Hips: thigh forward | 136° (ultimate) | 127° (evade) | Hems down to z 0.62 hang on `hips` and `thigh_*`, anything longer on the chains. |

### 2.3 Weights, cloth, chains
* **Weights are borrowed, not painted.** Every vertex of a piece takes them from the 6 nearest vertices of named parts of the base (weight 1 / (d + 0.02)), much as `ride()` does for the cowl today; then they are smoothed 4 times over the new cloth, and the best 4 are kept. Without the smoothing the cloth jumps where one source part ends and the next begins: edges of the hauberk stretch 3.3 times (99th percentile, worst pose), smoothed 1.8; today's worst cloth 2.6 (M). **Those numbers are of a torso without sleeves.** With the closed armpit of 2.2 two things more are needed (M, trial tunic): a neighbour counts by 1 / distance (`gear_lib.blur`; `mg.util.smooth_field` counts all alike, and the change falls on the shortest edges of the reduced mesh), and `spread=4` in the `KIT`, which goes on smoothing only where weights change by more than 4 times their whole per metre. Torso 0.225 wide at the armpit: 3.9, with `spread` 2.9; torso at most 0.185: 2.9 and 2.6. The mantle needs no `spread`: 2.7. **Mail over the hips** borrows from the thighs and cuisses as well, and in front, from z 1.06 down, almost only from the cuisse it lies on (share 6): half of the hips in it, and the knee that comes up pushes through. With the old waist and weights the black thighs were seen through the mail in 2,110 of 2,624 views, standing still too; now in 175, none of them in idle, walk, hit, stun, death or the three attacks, the worst 106 px in spawn (M, patches from 15 px; `gear-check` does not count them, 6.3). Over the front of the armhole, z 1.38 to 1.57, it borrows from the arm plates (share 2), or their steel comes through when an arm crosses the chest; lower down that pulls a wing out of his side in every step of a run (seen). Rigid are only helms (`head`), pauldrons (`pauldron_L/R`) and belts (`hips`).
* **Penitent, robe:** a closed skirt that borrows from the cloaks tears open in run and ultimate (seen). Four panels hold in all clips and mixed poses (M, stretch 2.3, smoothed 1.5): front from `tabardF` (chain `tabF`), back from `tabardB` (`tabB`), sides from `skirt`, `tasset_*`, `cuisse_*`, overlapping by 0.06 at the hem. Greaves seen through the slits are wanted, thighs are not: the front swings away from the leg that comes forward, and with that overlap thighs and cuisses stood in the slit in 587 of 2,624 views, 331 px at worst. So the sides reach around the leg to its inside, under the front panel, and there borrow almost only from the cuisse, as the mail does: 9 views, 52 px; stretch 1.64 (M). The torso ends inside the belt, where panels and torso both hang on `hips`. In a long stride his bells show through the left side as specks of 2 to 4 px (seen at yaw 225); wool that goes along with the bells lets the thigh through instead (659 views, M).
* **Rimebinder, mantle:** above z 1.05 from `bodice`, below from `coat`; 0.02 outside the coat, 0.06 at the hem. A cloak closed in front up to 0.34 m, as first planned, has his right arm through the cloth in 83 % of the poses and his left in 56 %; open over 170° it is 25 and 10 %, like his cape today (21 and 9 %), and it looks the same from behind (M). Idle, walking and running, his elbows go back to y +0.21 between z 1.10 and 1.35, out to x 0.44 (M): there the cloak hangs flat and wide behind them instead of round, and opens further. Chain, clasp and icicles must end in the fur: hanging free they frame small pieces of his coat, and the mean of `gear-check` for layers coming through rose from 8.9 to 13.9 (limit 10.1). Its collar borrows from `cape` and `star`.
* **Penitent, mail cape of the coif:** it takes its weights from the finished hauberk it lies on (`'gear:hauberk'` as a source of `borrow`), from z 1.48 up more and more from what that one has them from (`cuirass`, `sleeve_*`), only the neck from `cowl` and the upper edge from `helm`; from the cowl alone, as first planned, the shoulders of the hauberk came through it, and with sources of its own the same happens as soon as the shares of the two differ. It is laid on the finished hauberk with rays, 0.026 above it and 0.016 at the hem, so **build the hauberk before the coif**, and the coif again whenever the shape or the weights of the hauberk change. The hollow for the face ends at y −0.092: behind it stands the sock, which does not turn with the head (M).
* Chains without cloth (the cloak bones under a hauberk) keep running and move nothing. No bone, clip, socket or `anim-events.json` changes; `Socket_Head` stays, tips up to 0.16 above it are fine.
* **Under a helm:** the Penitent has no head (M), so his hood, coif and nail crown bring a face of black cloth inside. The Rimebinder keeps hood and wax mask, except under the bucket.
* **Rimebinder, plate:** what lies in front takes its weights from the robe alone, from the thighs by half beside that, from coat and robe elsewhere (`front`, `knees` in `rimebinder_gear.py`). With coat and robe everywhere the flaps of the coat pushed the lames through the linen, and the linen was stretched to five times its width between the legs.
* **Wheel** (M): its hub starts at y +0.08, z 1.70 to 1.80, sunk into today's helm; the rim lies at y +0.18 and more. Every Penitent helm has solid material at the hub up to y +0.13 and ends at +0.17 between z 1.60 and 1.90 (today's: 0.172); the nail crown clears the rim by 0.02.
* Cloth is a closed double sheet at least 0.012 thick; the material is one-sided, as today.

## 3. Files and budgets
### 3.1 Files
| File | Content |
|---|---|
| `public/assets/characters/<class>/<class>.glb` | as today, index in the order of 2.1 |
| `public/assets/gear/<class>/gear.json` | cuts of the base and list of the pieces, written by the exporter |
| `public/assets/gear/<class>/<base>.glb` | one skinned mesh `gear-<class>-<base>`, one material, the skeleton of the class with every joint, no clips, no sockets |
| `public/assets/ui/heroes/gear/<class>-<chest>[-<helm>].webp` | layers of the paper doll, section 5 |

```json
{ "version": 1, "hero": "penitent", "triangles": 38517, "parts": [["helm", 2500], ["halo", 1900], "..."], "cuts": { "helm": 2500, "arms": 18098, "chest": 20398 },
  "pieces": { "coif": { "slot": "helm", "cut": "helm", "triangles": 3000, "tail": { "triangles": 1000, "with": ["hauberk"] } },
              "hauberk": { "slot": "chest", "cut": "chest", "triangles": 7000 } } }
```
`parts` lists the runs of the base in their order: the GLB itself has no part names, and `gear-check` and `checkGear` need them. `"triangles": 0` means no file, only the cut (the Rimebinder's coif). Pieces are not shared between the classes: collar, head and scale differ. Shared is the code that models them.

### 3.2 Budgets
| | Helm | Chest |
|---|---|---|
| Triangles, limit | 3,600 | 11,000 |
| Colour, ORM, normal (WebP) | 512 each, quality 90, about 430 px per metre at 0.65 m² | 1024 each, quality 80, about 400 px per metre at 3 m² (cloth today: 310 to 410, M) |
| Emissive, only if something glows | 256 | 256 |
| Room in the game (`GEAR_ROOM`, contracts/gear.ts), a wall and no budget | 4,000 triangles, 4,096 vertices | 12,000, 12,288 |
| Both | glTF metal/rough, normal scale of the class (0.7 / 0.8), emissive strength 2.6 | in the file joints u8, weights normalised u8, uv normalised u16, index u16 |

* **Triangles** with the heaviest weapon (2,970 / 2,849): coif with hauberk 35,000 (M); hood with robe 32,200 (M); nail crown with today's plate **42,300** (M), the highest. Rimebinder: bucket with plate 33,900, candle hood with mantle 38,500, candle hood with plate 39,500 (M). Pieces at their limits give 42,600 and 41,000. All below 45,000.
* **Draw calls.** Today a hero costs 4: view, hidden copy, two shadow maps. The hidden copy becomes a shell (4.2) that also throws both shadows and carries the afterimages, so a slot adds 1 in the view and nothing elsewhere: default +0, **both pieces +2**. +2 is the normal case from the first dropped chest on.
* **Video memory**, RGBA8 with mips: helm 3 × 1.4 + 0.35 = 4.5 MB, chest 3 × 5.6 + 0.35 = 17.1 MB, slot buffers 1.1 MB, two shells 6.0 MB (joints cost 16 bytes on the GPU, see 4.1): **27.7 MB more than before (M)**, always, limit 60. Both classes share the slots, because only the class on screen is dressed. "Change of Vow" in a fight changes `hero.stance`, not the figure (M).

### 3.3 Download
Pictures (M): a weapon at 1024 carries 236 to 609 KB, the most where there are many small forms as in mail; the heroes' own maps reduced to 1024 weigh 690 KB at quality 90 and 410 KB at 80. Geometry costs 47 KB per 1,000 triangles as Blender writes it (52 bytes per vertex), 34 KB packed (36). Unpacked and at quality 90 the nine files would make 4.1 to 6.3 MB, too much with the doll layers (0.8).
As built (M): coif 0.42 MB, hauberk 0.93 MB, of it 0.29 and 0.57 for pictures: mail costs more than the 0.25 to 0.43 of a chest below. The hauberk is therefore written at quality 72 (`quality` in the `KIT`): 0.12 MB less, and the error of the pictures hardly grows (colour 4.1 to 4.9 of 255, normals 10.7 to 11.4; measured on its first, darker picture). The robe is plain cloth: 0.72 MB at quality 80 with 10,350 triangles, 0.40 of it pictures. hood_votive 0.28, crown_nails 0.36. Rimebinder: greathelm 0.29, crown_nails 0.33, plate_penitent 0.83 (0.50 pictures; its nails, rivets and lames cost what plain cloth saves), mantle_frost 0.80. All nine weigh 4.97 MB, with the doll layers (0.73) 5.70 of the 6.0 allowed.
So the exporter packs from the first piece on (plain glTF, written by `mg/export.py`; the loader copies into its own buffers, so the format is free): geometry 1.6 MB, helm pictures 0.5 to 1.2, chest pictures 1.0 to 1.7, together **3.1 to 4.6 MB (E)**, with the doll layers at most 5.4. `assets:check` fails above 6,000,000 bytes for both together. The second milestone needs another limit.

### 3.4 Loading
| When | What | On screen |
|---|---|---|
| Loading screen (`Views.warm`) | both `gear.json`; pieces worn by the class in play, awaited | dressed from the first frame |
| After the first picture of every level, one file at a time | bytes of the pieces not fetched yet, first of this class (at most 2.7 MB), then of the other one, not decoded. The second half is there because a change of class is one key in the character panel, and he would stand there in the wrong clothes | |
| Piece put on | decoded off the main thread, then one write into the slot; bitmaps closed when it is replaced | the piece worn before, for 1 to 2 frames when the file is there (M) |
| Class changed | the pieces of the new class; the one before stays on the screen until they are read, but no longer than 0.8 s (`HOLD` in `hero-view.ts`) | 1 to 2 frames later the new hero, dressed (M); after 0.8 s today's look, and the piece when it comes |
| `gear.json` or piece missing, rejected or **lost on the way** | one console line with the reasons; in a build `readAsset` throws `LostFile` for a file that stays away, which during loading would put a full-screen notice in place of the game: gear catches it. A piece that was only **lost** is asked for again with every level, and he puts it on by himself when it comes; one that came and is unusable is not. A request that **hangs** is not sent again before the page is loaded anew, because a slow one looks the same. Behind the loading screen nobody waits longer than 12 s for a piece, and only one level waits for the same one | today's body with today's dye |

### 3.5 Contracts
* New `src/contracts/gear.ts`: types of `gear.json` and `validateGear(v, triangles)`: known hero and bases, cuts rising and inside the base, every `cut` exists and is the start of a part, the parts add up to `triangles`, a tail not larger than its piece and only with bases of the other slot, no piece for the look of the body itself, no helm cut behind a chest cut. `DEFAULT_SHAPE`, `GEAR_SHAPES` (the table of section 1), `shapeOf`, `GEAR_ROOM`, `bodyRange` and `pieceTriangles` stand here too, so that the game, the paper doll, `gear-check` and the page of the artists take the same shapes and triangles. `asset-manifest.schema.ts`: `kind` gets `'gear'`.
* `scripts/asset-manifest.ts`: `LAYOUT` lines for both file kinds (id `gear-<class>-<base>`, source `blender`), `GEAR_BUDGET`, `checkGearFile(file, body)` and `checkGear(hero, piece, glb, body)`.
  * Problems: not exactly one skinned mesh and one material; joint names or inverse bind matrices differ from the base by more than 1e-4; wrong attributes or picture sizes; clips or sockets inside; weights not normalised; triangles differ from `gear.json`; a vertex of the base used on both sides of a cut; a helm without its tail outside the box of 2.2; more than the room of 3.2; anything about the material that is not a picture and differs from the body (normal scale, emissive strength, factors, two sides), because all pieces of a class share one material; a file that `gear.json` does not name.
  * Warnings: over budget; piece named but missing, or a shape of section 1 without a piece ("the game draws today's look"); a piece for a base that borrows another shape.
* `docs/blender-export-spec.md`: new section 4.7 "Gear pieces" with the rules of 2.2, 2.3 and 3.2; table `gear` and one `state` row per piece written by `scripts/export-spec.ts`. In 4.2 the sentence about the helmet dye above the pivot of `head` gets "for today's shapes".

## 4. Code
### 4.1 Why no pipeline is compiled (read in r188, then measured, section 7)
* `Textures.updateTexture` with a new `image` of the **same size** on the same `Texture` copies into the existing GPU texture and makes its mips; not even the bind group is made again. The WebGL 2 path (`texStorage2D`, `texSubImage2D`) has the same rule.
* `needsUpdate` with `addUpdateRange` on a `BufferAttribute` is a `queue.writeBuffer`; `geometry.drawRange` is read at every draw. `RenderObjects.get` rebuilds only if `material.version`, lights, `receiveShadow` or the attribute layout change: we change none.
* **Trap (WebGPU):** at the first upload three widens whole-number u8 and u16 vertex attributes to 32 bits and puts a **new array** into the attribute (`WebGPUAttributeUtils.createAttribute`). Whoever kept the old one writes into nothing, and a change of gear shows garbage. So `skinIndex` of slots and shells is a `Uint32Array` from the start, and every write goes through `attribute.array`. The index stays u16.
* `precompile()` reveals hidden objects, so empty slots are compiled behind the loading screen. An empty slot holds one degenerate triangle, not zero, and is invisible: no draw.
* Forbidden on slot, body and shell after that: `material.needsUpdate`, new materials or geometries, replaced attributes, `dispose()`.

### 4.2 Changes by file (all in `src/game/render/`)
| File | Change |
|---|---|
| new `gear.ts` | `GEAR_LOOKS`, `GearUniforms`, `applyGear`, `TAKES_DYE` move here. The shapes are in the contract (3.5). |
| new `gear-loader.ts` | `loadGearFile(hero, body)` for `gear.json`; `fetchGearPiece` (bytes) and `readGearPiece` (decode, joints renumbered by name to the base, checks of 3.5, arrays and pictures). A picture is an `ImageBitmap` or, where `GLTFLoader` makes none (Safari before 17, Firefox before 98), an `HTMLImageElement`, which has no `close()`. Of its own, because the wardrobe, the shell and `character-loader.ts` all need it. |
| new `wardrobe.ts` | `GearSlot`: fixed `BufferGeometry` (helm 4,096 vertices and 4,000 triangles, chest 12,288 and 12,000), four permanent `Texture`s (first image a blank canvas of the final size: an `OffscreenCanvas`, or one of the page in Firefox before 105, because without pixels the light of the candles stayed on the next helm there (seen); colour and emissive sRGB, `flipY` false, repeat, trilinear), `write(model)`; a slot that nobody wears keeps its content and is not drawn. A piece without glow writes a black 256 image. `Wardrobe`: both slots, `look(classId, slot, base)` (null while the piece is on its way), `fill()`, `ready()`, `prefetch(classId)`, `dispose()`. |
| new `hero-shell.ts` | `HeroShell`: one geometry with position, normal, joints, weights and `uv`, one block each for base, helm and chest (43,928 vertices for the Penitent, index u16). `write(start, end, helm, chest)` copies the blocks that changed and rebuilds the index: the parts of the base in the order of their **first vertex**, each clipped to what is drawn. That is the order the triangles had before 2.1. The hidden copy is blended without depth, so the order decides what covers what: in the order of the cut file pauldron and helm vanished under the linen. `surfaces` says from which vertex on which material counts. Takes all meshes of an asset, so stand-ins need no second path. |
| `silhouette.ts` | Draws the shell. Its colour comes from the three base colour pictures themselves: all are read, and a flat 0 or 1 per vertex picks one, because a picture must not be read inside a branch. One colour per vertex was built first and gave up the seams of plate and tabard. `castShadow = true`. |
| `hero-view.ts`, `Figure` | `slots: Record<'helm' \| 'chest', SkinnedMesh>`, children of the body mesh, bound to its skeleton and `bindMatrix`, `HERO_ORDER`, not culled. `skin(src, tint, region)`: `'body'` mixes two dyes at the neck as today, `'helm'` and `'chest'` take their own: four `GearUniforms`. One `flash` for all three materials. One `Afterimages` on the shell; its draw range follows. `MaterialSwap`: body and slots `castShadow = false`, `receiveShadow = true`; weapons as today. |
| `crowd.ts`, `hero-view.ts` | `surfaceBrightness(least)`: the least that a surface counts for when strong light on it is limited. 0.12 for Wystan and the Rimebinder, **0.03 for the Penitent**: his mail has a mean of 0.03, and with 0.12 the flash of his own blow pressed rings and holes into one flat orange patch. |
| `hero-view.ts`, `HeroView` | `setEquipment` stores the three bases, sets `stale` and holds the weapon. `sync`, after the class check: `if (this.stale) this.dress(f)`. `ready(): Promise<void>`. |
| `character-loader.ts` | `ActorAssets.gear`: both `gear.json`, read with the heroes. `gearDir`: another folder, for `dev/gear.html`. |
| `actors.ts`, `views.ts` | `ready()`, `prefetch()` and `shown` (the shapes on the screen) passed through; `warm()`: sync, `await actors.ready()`, sync, precompile. `prefetch()` comes after the first picture that `frame()` draws, so that what he does not wear is no part of the loading. `wear()` stays. |

`dress(f)` runs once per change, never per frame, and writes nothing when shape, piece and base of both slots are what he wears already (every `changed(stats)` ends here). For each slot: take shape and piece; if the piece is still loading, keep what is shown and set `stale` again when it arrives; else write the slot, set dyes, `visible`, tail and draw ranges; then write the shell. Dye: today's shape gets today's dye with `TAKES_DYE`; a piece worn as itself gets none; a piece worn for another base gets the full amount of `GEAR_LOOKS`. A look that is only a cut (the Rimebinder's coif) counts as today's shape: with the full amount his hood looks the same (seen), because it is black. The part of the body beside a worn piece, such as the arm plates under a hauberk, keeps its painted colours.

### 4.3 What must keep working
* **Hit flash, rim, front light:** same `skin()` and shared uniforms on all three materials. Glow of a base: uniforms per region; candles of a piece glow by their own emissive map.
* **Dissolve and rarity glow:** the hero has neither today (M: `wear()` passes only the base, only `crowd.ts` dissolves). Not added; a later one is one shared uniform in `skin()`.
* **Hidden copy, shadows, afterimages:** all from the shell, so the outline is always that of the worn pieces. **Leap, death, spawn, stun:** slots and shell hang below `root` and share the skeleton; three updates it once per frame.
* **Class change:** `showClass` sets `stale`. `wear()` may come before `hero.classId`, therefore dressing waits for `sync`. Panels pause the world, so a change falls into a standing picture.
* **Save files:** unchanged, everything follows from `item.base`.

## 5. Paper doll and portraits
The picture of the hero is used in two places (M): character panel and class choice. The HUD has no portrait.
* **Class choice** keeps `heroes/<class>.webp`. Decided by the lead: a new hero starts in the look shown there. The Penitent's first items become greathelm and plate_penitent instead of coif and hauberk (`STARTER` in `systems/profile.ts`; done. The bot at level 1, campaign, 24 seeds, before and now (M): 347 and 346 s, 24 of 24 won both times, 5.97 and 5.40 lives lost, 3.3 and 2.0 potions, 5 deaths and 1: a little easier, because plate and greathelm carry more armour and life). The red cloak, the wheel and the plate are what the class is known by, all measures of the hero's brightness were made with them, and the Rimebinder starts in his own look too. Saves keep their items.
* **Character panel** stacks two pictures of 600 × 1170: `ui/heroes/gear/<class>-<chest>.webp`, the hero in the worn chest without a helm, and on it `<class>-<chest>-<helm>.webp`. Both have the size and frame of `heroes/<class>.webp` and nothing is cropped, so they take the same CSS and there are no offsets to read; the empty part of a helm layer costs next to nothing. Names are bases that have a shape (`shapeOf`), today's look is one of them: 3 chests and 4 helms per class, every pair is there. What both heroes wear is loaded with the title, after its own pictures (`warmOutfit`), any other outfit when it is put on.
* **A helm layer is what the helm changes in the picture of that chest**, not the helm alone: also the shoulders in its shadow, as opaque patches. So it fits only its own chest, and a CSS filter or a dye on it would colour these patches too. The chest by itself has a hole at the neck: show both or, until both are there, today's picture.
* Why not the helm with the body as holdout, as first planned (M, both without the losses of WebP, pixels that a helm changes): it has no shadow, and 6 to 21 % of them are off by more than 8 of 255, because the helm also keeps the rim light off the pauldron and two half transparent edges meet along the collar. With a transparent shadow in the layer 0.1 to 1.8 %, and the files are larger. As built at most 0.06 %, none by more than 16.
* `effigies.py -- gear <class> [<chest> ...]`: loads base, `gear.json` and pieces, applies the cuts, 5 s for one chest and 13 s for a class (M). Pose, weapon, turn, light and camera come from the same function as the default picture; the same models give the same bytes. **Run it again after every change of a body, a piece or the weapon he starts with.**
* As built (M): 30 pictures, 733 kB at quality 84 (six chests 46 to 100 kB, 24 helms 8 to 22 kB); at the 88 of the big pictures it would be about 850. Today's helm on today's chest against `heroes/<class>.webp`: mean 3.6 and 3.0 of 255, 99 % of the pixels within 12 and 11. That is the loss of WebP: one picture of the dressed hero at the same quality gives 3.5 and 2.9, the two layers without WebP 0.01.
* **`Effigy({ classId, helm?, chest? })`** in `item-art.tsx`, done: maps bases by `shapeOf`, as the game does, also for an empty slot. The panel gives it what is worn and nothing else, so a tip that compares, or an item that is dragged, leaves the figure alone. Default gear shows today's picture and loads no layer. A shared shape shows its own colour; the slot beside it shows the item. Decoration for a screen reader, as before.
* **Never one layer alone.** `Figure` keeps the old pictures until all new ones are decoded, and ends on the outfit it was given last. A layer that is missing (`assetUrl` gives null: no request) or fails leaves today's picture; the next opening, or the next change, asks again.
* **Never long in the old clothes, never as the other hero.** A layer may also hang without failing. After 0.8 s (`PATIENCE`, as long as the game holds the old hero) today's picture stands in, and the layers replace it if they still come. After a change of class it does so at once (both default pictures are decoded since the title), unless the new outfit is there already. Without these two rules the Rimebinder stood there under the name of the Penitent, for good when a layer hung and for 232 ms at 1 MB/s with 120 ms latency. With them (M, built game, WebGPU and `gl=1`, both layers or only the helm never answered, every frame looked at): the old clothes for 0.82 s, the other hero in no frame, and layers that come 2.5 s late are put on.
* **Dressed when the panel opens.** Decoded pictures are held until the page is left, and those of the worn outfits are fetched while the title stands; a new save needs none. With each held back for 0.6 s and the panel opened 1.5 s after the title, an old save in coif and hauberk stood there in the default look for 0.7 s before, and now for no frame (M). Only an outfit that is put on for the first time has to load, 53 to 123 kB.
* **Two `<img>`, not one canvas.** Both take the rule of `.effigy`, so place and size are those of today at every size of the panel (M: 293.5 × 572.4 px at 1080p, 195.7 × 381.6 at 720p, WebGPU and `gl=1`). Each is made smaller by itself, which can show at the edges of the patches: against the two joined before in full size (M, 7 outfits, 720p and 1080p) mean 0.02 to 0.08 of 255, at most 0.28 % of the pixels off by more than 8. The same on a canvas: 1.5 to 6.5 and 3 to 27 %, because browsers shrink a canvas more coarsely than a picture.
* Checked in the built game on WebGPU and `gl=1` with a screen recording of about 60 pictures per second, while the helm came 0.4 s after the chest: opening for the first time and again, change of helm, of chest and of class. Head and chest go from one whole outfit to the next, without a picture in between; a helm hidden for one frame on purpose is found by the same check. Mouse, dragging, keyboard and gamepad change the figure alike.

## 6. Blender
### 6.1 Scripts (in `tools/blender/`)
The sources are not in git: copy `artifacts/art/{penitent,rimebinder}/rig.blend` (1.5 and 1.3 MB) from the main folder into the worktree first. The Rimebinder has no `high.blend` any more, so his cuirass and mantle are fitted against the low mesh.

| File | Content |
|---|---|
| new `characters/gear_lib.py` | `worn_tree(who, base)` and `worn_weights` (surface and weights of a finished piece, for one that lies on it), `lay_out` (key `even` of a piece: other charts when one of them has folded over and smears the pattern; for a piece with `glow` a wider gap between the charts), key `lift` (6.2), `open_body(who)` (armature and low mesh from `rig.blend`; `clear` pushes cloth out to a gap, `frame()` gives the `Frame`: middle, half width, depth and top of a head), `borrow(lo, body, parts)`, `sock(who)`, `export_piece`, `write_gear(who)`, `cut_base`; command line `-- <base> [high look low maps out] [--draft]`, `-- sheet <base> [<base>] [--clip run:.28]` and `gear_lib.py -- cut <class>`. `look` shows the high mesh on the hero before anything is baked; `--draft` leaves `public/` alone |
| new `characters/gear_parts.py` | For both classes. There: `Mats` (the substances of the icons, grain scaled to the body), `mail_cloth`, `strap`, `belt`, `cord`, `rim`, `dark`, `fur_collar`, `icicles`, `clasp`, `arm_path`, `nail_crown(frame)`, `candle_crust(tree, ...)` (candles, crust and runs of wax on any surface). To come: `bucket(frame)`; and cut out of `penitent.py` with middle and radii as arguments: cuirass and lames (`build_torso`), both pauldrons with trim, rivets and nails (`build_shoulders`), linen strip (tabard in `build_cloth`). `penitent.py` calls them with its old numbers; its `high` stage must log the same triangle count as before. |
| new `characters/penitent_gear.py`, `rimebinder_gear.py` | One function per piece, `KIT` table as in `penitent_weapons.py`. From `rimebinder.py`: `shell`, `wrapsheet`, `over_arm` for the fur, `stub` for candles. From `env/props_items.py`: `mail`, `wax_blob`, `candle_lit`, `ham`, `oring`, `limb_cloth`, `IconMats`. |
| `mg/export.py` | `cut_order(glb, body, order)` rewrites only the index of a finished GLB and returns parts and cuts; called at the end of `anim()` in both hero scripts. `pack(glb)` rewrites weights and uv of a piece as in 3.2. |

### 6.2 Bakes
Every job through `node scripts/slot.mjs blender 1 --max 240`. Stages as today: `high`, `low` (`split_bake`), `maps`, bind and export. Helm maps are baked at 1024 and halved. AO is baked with the sock and the base parts that stay, without the cloth that is cut away: `vertex_ao` counts everything visible, so these parts only have to stand in the scene, unhidden, while `split_bake` runs. Left out are the wheel, its nails and embers, his bells and the swag (`no_ao` in `HEROES`): they turn with the head or swing on the hips, and their shadow stayed on the back and under the belt as a black stain. The same holds inside a piece: the skirt panels under the front of the robe were black where it opens, so `lift=dict(side_L=.8, ...)` in the `KIT` sets the least light they get.
**Glow:** the emissive map has a quarter of the pixels of the bake. With the usual gap a flame lies one of its pixels from the next chart, and its light ran along the seams of the hood as golden dots; pieces with `glow` therefore keep 12 pixels at 1024, three at 256 (`lay_out(gap=12)`).
File times of today's jobs (M): hero `low` 115 s with waiting, its four 2048 maps 14 s, clips and GLB 5 s; a whole weapon of 3,000 triangles at 1024 takes 6 to 14 s. Whole trial pieces, all stages (M): helm 17 to 37 s, mantle 28 s, tunic 47 to 71 s, a sheet 24 to 40 s.

**Mail** (M, in real pixels at 108 and 72 px per metre): the rings of the icons, taken over at their scale, would be 0.03 m (hauberk) and 0.022 (coif), 2 to 3 pixels: noise. On the body they are **0.048 on the hauberk, 0.036 on the hood, 0.044 on its cape**; at 0.065 one counts single rings, and with 0.042 on the small hood it was a thimble. What the eye takes for mail at that size are **pale closed rings in straight rows, every second row shifted by half a ring, with nothing but darkness in them and between them**. Three other ways were tried in the light of the game, and each looked like the coat of a leopard: rings at random places, lit brown cloth between the rings, and also wires that cross as in real mail, because at five pixels a ring they melt into one pale net with dark holes. A neutral preview in Blender shows none of this: judge it in `dev/gear.html`, running, at yaw 140 and 200. Two irons, grey and rusted, ring by ring (`mail_cloth(other=...)`), keep the hauberk from turning into suede in the boss framing; on sleeves and skirt the grey one prevails, because they stretch or hang in the shade. Rows are counted along the cloth, folds included, not by height, or the rings stretch on shoulders and neck; where rows meet, at the armholes, single rings give way. The spots of a leopard also come back when grey and rusted iron are lightened towards the same tan: keep the one grey and the other orange.

**Brightness** (M). The two hero checks of section 7 are where a chest fails: the first hauberk and robe had highlights of 113 and 123 (at least 130) and a contrast to the floor of 1.64 and 1.70 (at least 1.8), and he sank into the floor of the crypt. The tones of the bag are therefore not the tones of the body. As built, with any helm: hauberk 132 to 134 and 1.87 to 1.94, robe 137 to 138 and 1.86 to 1.91, today's plate 136 to 140 and 1.88 to 1.95 (`parity/screen.mjs --only zones,worldLook`, WebGPU).
* A mail ring is 3.4 pixels in that picture, so not its brightest line counts but how much of the wire shines. `mail_cloth(broad=1)` polishes the wire further down its sides and leaves shape and holes as they are. The mail also takes less metal (0.15): metal shows the dark sky of a crypt.
* Mean of the colour map: hauberk 73/62/53 (was 58/49/40), robe 74/71/71 (was 60/56/58). Start the next chest there.
* On snow it is the other way round: there he is darker than the floor, and a lighter chest has less contrast. The check does not count snow; look at it.

**The same script writes the same bytes** (M, all nine pieces built twice): Blender's sphere has another order of faces in every process, so `gear_lib.settle` sorts them before anything is reduced.

### 6.3 Checking a piece
1. `-- sheet <base>`: the piece beside its icon, at 35° and 215°.
2. `pnpm exec tsx scripts/gear-check.ts <class> <helm>+<chest>`: plain Node, no GPU, no queue. Poses the real GLBs with three's mixer and draws them with a small software rasteriser through the game camera, 8 directions: 15 clips × 8 poses, then the mixed ones of 2.2 (Guard and Tactical × 4 over running legs × 8, hips turned by −1.2, 0 and 1.2; running with hips turned): 328 poses, 2,624 views, 17 to 20 s per combination, up to 40 s on a busy machine (M), about 10 minutes for all 24. It writes a contact sheet (rows clips, columns directions) in three pictures, one with the worst views twice as large and marked, and the addresses of those poses in `dev/gear.html`. `all` instead of a combination makes a table, `today` measures the body by itself, `--from <dir>` takes files that are not finished. Exit code 1: a limit of section 7 is broken; 2: wrong call or broken file; 3: nothing broken, but a piece has no file yet. It counts:
   * **holes**: the nearest surface is a back face, and the first front face lies more than 0.04 m behind it and belongs to another part, or there is none. Today: Penitent mean 0.2 px, worst 10; Rimebinder 0.0 and 0 (M). The bodies after the cuts with stand-ins on them show no new hole.
   * **layers coming through**: patches of 2 to 60 px of a covered part, at least 95 % surrounded by cloth above it. Which parts are covered stands in the table `LAYERS` of `gear-check`, one per class: it is a matter of the body, not of the piece. A new chest lies above all of them, a helm only counts as cloth where its tail drapes over the chest: between the nails of a crown one may see the shoulders. Today: mean 10.0 px and worst 140; 9.6 and 108 (M). This includes honest gaps such as the skirt between the tabards. A patch above 60 px is not counted at all, nor one that touches the belt or the bells, so a large fault is only found by looking at the sheet: that is how the thighs in the hips of the first hauberk stayed "ok".
   * **inside**: what a new chest must cover completely, seen inside it at any size: patches from 15 px of `thigh_*` and `cuisse_*` that the new chest, belt, bells and swag enclose; for the Rimebinder all cloth of his own that the cut leaves (table `HIDDEN` in the script). Limit: a tenth of the views and 110 px. Today (M): hauberk 194 of 2,624 views, worst 79 px (the 175 and 106 of 2.3 came from another grid); mantle 65 and 79. The first hauberk, with its thighs in the hips, has 2,078 and 435, the first mantle 658 and 329: both fail now.
   * Where a hero stands inside a pixel decides whether a patch has 60 px or 61: one view of today's Penitent has 77 or 151 px, 0.4 px apart (M), so a worst value from one grid is luck, also the 132 and 87 that stood here before. The views are spread over eight places inside a pixel, and the worst ones are counted as the mean over all eight. What is left is ± 0.5 px of the mean and ± 5 px of the worst (M, four grids); the check allows that much above today's numbers.
   * **stretch** of the edges of the new cloth, 99th percentile of the worst pose.
3. In the light of the game: `dev/gear.html?class=&helm=&armor=&grid=1`, eight directions cut out of 1080p pictures with the icons beside them; its other parameters stand at the top of `dev/gear.ts`. The wardrobe of the game dresses him there, so this is what a player sees; `from=` takes files that are not finished.
4. In the game: `dev/actors.html?scene=gear&class=&helm=&armor=&yaw=` (`helm`, `armor` new for this scene), normal and boss framing (`framing=boss`), behind a wall (`wall=1`).

## 7. Acceptance
| Check | How | Pass |
|---|---|---|
| No hole | `gear-check`, all 12 combinations per class | mean ≤ 0.5 px, worst ≤ 15 px |
| Nothing shows through, nothing tears | the same, and a look at the sheet | not above today's numbers by more than the noise of the count (6.3); stretch ≤ 2.6, mantle ≤ 3.0; no skin, sock or old cloth seen through new cloth |
| Blind test | someone who did not work on it gets the icons and 24 game pictures per class at 1080p (12 combinations, from behind and at 45°, half normal and half boss framing, running) and names helm and chest; then icon beside a game picture enlarged four times | chest 23 of 24, helm 21 of 24; same colours, ornaments, count of nails and candles |
| Default unchanged | hashes of vertices, pictures and clips in both GLBs; then pictures of both default sets, fixed `dt`: idle, run, attack1, evade, death, behind a wall | hashes identical, only the index differs; pictures: mean difference ≤ 1 of 255 in the box of the hero, ≤ 0.5 % of its pixels off by more than 8, for the Penitent ≤ 5 % (decided by the lead, because of the 0.03 of 4.2); behind the wall mean ≤ 3 |
| Triangles, draws | `scripts/gear-measure.mjs` (built version, WebGPU; `--gl`) | < 45,000 with weapon; default +0, dressed +2 |
| No compile | the same script: count `createRenderPipeline` and `createRenderPipelineAsync` of the device, and `info().programs`, over all changes of gear and class; WebGPU and `gl=1` | 0 new |
| Frame time | `__measure()`, fight with 40 enemies, 1080p, M4 | GPU ≤ +0.3 ms, CPU ≤ +0.05 ms; longest frame of a change (`gear-measure`) ≤ 16.7 ms; a change of class on WebGL 2 may once take up to 25 (decided by the lead) |
| Memory | `gear-measure`: `info().memoryMb` against today, then after 50 changes of gear and 10 of class; heap over 60 s of running | ≤ +30 MB; then the same ± 0.1 MB, same count of textures and geometries; no new per-frame allocation |
| Download | `pnpm assets:check` | `gear/` and doll layers ≤ 6,000,000 bytes |
| Stand-ins | delete one piece, then `gear.json` | today's look, one console line, no error |
| Suite | typecheck, tests, build, `verify`; `parity/screen.mjs` with the start gear and each chest | green. In other clothes than those of the start the two hero checks need a contrast of 1.55 and a highlight of 130, and mantle_frost stays as it is (decided by the lead) |

`tests/actors.test.ts` "draws every hero a second time" changes: the copy has the shell's geometry and throws the shadow. `tests/gear.test.ts`: the contract, `gear-check` and the checks of the files; new `tests/wardrobe.test.ts`: every base has a shape per class; ranges for every combination; writing 50 pieces replaces no geometry, texture or attribute; a piece that arrives late, after `dispose`, or never (`LostFile`), and one that is lost first and comes later; one hanging file delays one level only; pictures closed exactly once, also in a random order of changes, and pictures without `close()`; order and surfaces of the shell; `wear()` before `classId`; a broken `gear.json`. `tests/panels.test.ts`: every pair has its pictures in one frame; both layers or none, whatever comes first, late or never; never the other hero, and no old clothes after 0.8 s.

**Engine** (M, built version, M4, before = the commit this branch starts from). Rows with * were measured again on 2026-12-26 with all nine pieces and the final code; the others are of 2026-12-25, with the three pieces of step 2, and were not repeated:

| | Before | Now |
|---|---|---|
| Default set, whole picture at the start | 108 draws, 714,872 and 687,910 triangles | the same; one piece +1 draw, two +2. From run to run it is 106 to 108 draws and up to 10,000 triangles more or less, whatever he wears: what else is in the picture * |
| Default set in the open, box of the hero, five pictures averaged, against main | mean 0.46, main against itself | Rimebinder 0.47, at most 0.02 % of the pixels off by more than 8. Penitent mean 0.48 to 0.93 (limit 1); pixels off by more than 8: attack1 0.08, evade 0.06, idle **0.52**, death **1.27**, run **4.13 %** (limit 0.5). All of that is the 0.03 of `surfaceBrightness`, which makes the red cloak deeper near a lamp: with 0.12 it is 0.02 to 0.03 %. Accepted by the lead |
| The same behind a wall, four directions | 0.48 | Rimebinder 0.48; Penitent 0.95 to 2.2 on WebGPU and `gl=1` (limit 3), again only the 0.03: with 0.12 it is 0.48. The 2.9 and 1.8 that stood here were measured against bodies that were already cut; against main it was 10 to 17 and 9 to 11 |
| New pipelines, programs, textures, buffers over all combinations, 50 more changes and 10 of class | 0 | 0 on WebGPU and `gl=1` * |
| Video memory | 1,042.8 MB | 1,070.5 MB (+27.7), 1,040.1 on `gl=1`; the same to 0.01 MB after all changes * |
| Fight with 40 enemies, GPU | 6.36, 6.36 ms | default 6.36 and 6.22, coif with hauberk 6.31 and 6.34; CPU of the figures 0.1 ms in all six, which is also the step of the clock: + 0.05 ms cannot be seen with it |
| Longest frame of a change, our work | 3 ms, class 6 ms | second longest of `gear-measure`: WebGPU 4 to 5, class 5 to 6 ms; `gl=1` 6 to 7 ms, **class 16 to 23 ms** when both pieces change with it, the longest of 50 changes 17 to 27: above 16.7, and the script says so. While others kept the machine busy it was up to twice as much, on the build before as on this one. In a fight with 42 to 48 enemies on `gl=1` (2026-12-25): class 6 to 9 ms at the median, **20 to 29 ms** at worst, one frame of 60 lost. Not spread over two frames: he would stand there for one of them in half of the new clothes, and it happens in an open panel * |
| Heap over 60 s of running | 34.5 to 35.6 MB | 35.1 to 35.9 MB * |

**Hero checks, measured on 2026-12-26** with the final pieces and code (M, `parity/screen.mjs --only zones,worldLook`, WebGPU). The limits of the script were set for the Penitent in his plate. The five outfits of his below meet them, and so does the Rimebinder's plate. For the other three the script still says FAIL, for the contrast, and the lead has accepted them.

| Worn | Highlight on the hero, darkest zone (130 to 210) | Contrast to the floor, darker zone (at least 1.8, other outfits 1.55) |
|---|---|---|
| Penitent, start gear | 140 | 1.94 |
| crown_nails, plate_penitent | 140 | 1.90 |
| greathelm / coif, hauberk | 134 / 133 | 1.93 / 1.94 |
| greathelm / hood_votive, robe_mourner | 138 / 138 | 1.90 / 1.87 |
| Rimebinder in his own look; main gives 152 and 1.56 | 153 | 1.55 (1.548 and 1.551 in two runs) |
| hood_votive / crown_nails, mantle_frost | 132 / 131 | **1.42 / 1.34**, accepted as it is |
| greathelm, plate_penitent | 145 | 1.89 |

These are single runs; a second one the same night differed by about 1 and 0.01. The moment of his idle clip moves the highlight by up to 6 and the contrast by up to 0.1 (six moments each, M, on earlier maps), so the coif with the hauberk, the mantle and the Rimebinder's own look lie on their limits and not clearly on one side. The first hauberk and robe had 110 to 123 and about 1.6; what made them lighter stands in 6.2.

To repeat it, put the clothes into `game.profile.equipped` in `--eval`, not only into `views.wear`: every new level dresses him from the profile. After the part `loading` he has his clothes on again.

## 8. Work split
| Agent | Owns |
|---|---|
| **E** render engineer | `src/contracts/{gear,asset-manifest.schema}.ts`, the files of 4.2, `scripts/{asset-manifest,export-spec,gear-check}.ts`, `scripts/gear-measure.mjs`, `dev/{actors,gear}.ts`, `tests/{gear,wardrobe,actors}.test.ts`, `STARTER` in `systems/profile.ts`, spec 4.7, a note in `engine-notes.md`, the sizes in `deployment.md` |
| **P** artist Penitent | `gear_lib.py`, `gear_parts.py`, `mg/export.py`, `penitent.py`, `penitent_gear.py`, `public/assets/gear/penitent/`, both hero GLBs (index only) |
| **R** artist Rimebinder | `rimebinder_gear.py`, `rimebinder.py`, `effigies.py`, `public/assets/gear/rimebinder/`, `ui/heroes/gear/` |
| **U** interface | `item-art.tsx`, `character.tsx`, `character.css`, `tests/panels.test.ts` |
| **C** checker, built none of it | section 7. The manifest file and the row in `expansion-roadmap.md` are written only by whoever merges. |

0. **Not before the hashed file names are merged** (branch `loop`: `character-loader.ts`, `views.ts`, `stage.ts`, `item-art.tsx`, `character.tsx`, new `core/asset-file.ts`, `core/asset-url.ts`). **E** and **U** start on top of it; the Blender part of step 1 touches none of it and can start now.
1. **P** cuts both heroes (the one line in `rimebinder.py` too, before **R** opens it) and writes both `gear.json`; **E** contracts, shell, ranges, `gear-check`. Proof without new art: the Rimebinder in his bare hood, and the default within the difference of section 7. No engine work goes on before this passes. The first three pieces of step 2 may be modelled meanwhile: they are needed in any design of the engine.
2. **P** hauberk, then coif: the greatest change of outline, and what drops most in the first levels. **R** mantle_frost. **E** slots, wardrobe and loader on the first of these files.
3. **C** blind test with these three. A chest that is not named every time changes its shape before the next piece is built.
4. **P** `nail_crown`, hood_votive, robe_mourner. **R** nail crown with it, greathelm, plate_penitent. Then **R** doll layers (done), **U** panel (done), **E** manifest and spec, **C** everything.

## Not verified
* The engine was measured on one machine only (M4, Chromium without a window). A slow graphics card may need longer for the 12.6 MB of a chest.
* Outline numbers come from rough stand-ins: the hood with an upright peak (more outline than the limp one will have), the robe as a closed skirt.
* That Blender's exporter keeps the order of the parts is true for the two files on disk; `cut_order` checks it at every export.
* The measures with stand-ins (arms through the mantle, stretch, holes) judge the shape and the weights, not the finished cloth.
