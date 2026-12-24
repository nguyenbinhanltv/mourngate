# world

I looked at still frames from every zone of A and the dungeon and gothic shots in B. I fitted a simple camera to three ground rings in A to turn pixels into hero heights, then measured palette, floor, light, enemy and VFX numbers.

Scale: 1 H = hero including crest, about 107 px tall on screen at 720p. I assume H = 2.05 m, so all metre values inherit that assumption. The ring fit gives a pitch of about 47 deg and vfov of about 30 deg (anything from 24 to 36 fits almost as well). At hero depth the screen is about 8.9 H (18 m) wide and 7.3 H (15 m) deep. If the camera topic publishes different numbers, use theirs.

What makes the scenes read as rich dark gothic:
1. **Floor carries the detail.** It uses 3 nested tile sizes (about 0.33 m, 0.75 m, and 0.45 m borders) plus medallions, tomb slabs and rugs. Tiles vary about +/-12-20% in luma.
2. **Few light pools, hard falloff.** A pool drops to about 10% of its linear peak at 2.5 m, with near-black between pools. Cold pools sit against small orange candle clusters.
3. **No roof.** Near-camera geometry goes almost black along the bottom and corners. Tall columns fade out in about 0.15 s when they cover the play area.
4. **Silhouettes oppose the floor.** Enemies are 0.3-0.6x floor luma on snow and in lit pools. The hero is about 2.2x the floor in the dark cavern.
5. **VFX peak near white, then cool through gold, orange and dusty rose.** Impact rings last about 0.2 s. Ground danger is always red-orange with 0.7-2 s of warning.

The notes hold the vocabulary catalogue and an original art bible: 3 zones, hero, 4 enemies, 1 elite, a 3-phase boss, and a modular kit in metres.

## Targets

* **ENV-01** Visible ground footprint and hero scale (used for every size below): hero with crest 107 px tall and 143 px per H horizontally at 1280x720; about 8.9 H wide x 7.3 H deep, i.e. about 18 x 15 m px / H / m (high for px and H, medium for metres (H is assumed); A t=57, 87, 93 (rings); t=45, 207, 252, 603, 681, 723, 765 (hero). work-envvfx/crops/hero2.jpg, rr.jpg)
  method: Hero crest-to-foot read on gridded crops at 7 times; pinhole camera fitted to 3 traced ground rings (best 47 deg pitch, 30 deg vfov, residual 0.6% of radius). Metres assume H = 2.05 m.
  accept: At 1280x720 our standing hero with crest is 100-115 px tall, and a 1 m floor ruler at the hero's feet spans 65-75 px horizontally.
* **ENV-02** Small floor tile size (crypt field tiles): 0.33-0.37 (about 0.17 H) m (medium (B camera is not calibrated); B t~242, 407. crops/g242.jpg, g407.jpg)
  method: Column pitch 47-50 px and 60 px in two 1080p B shots, scaled by upright skeleton/human height in the same frame (about 1.75 m)
  accept: Orthographic render of the small-tile floor module shows 6 x 6 tiles per 2 m; on screen a tile at hero depth is 22-26 px wide at 720p.
* **ENV-03** Floor size hierarchy: rotated slab, border strip, medallion, tomb slab, round rug, runner: slab 0.75; border 0.45 wide; medallion 3.3 inner / 3.9 outer dia; tomb slab 0.75-0.85 x 2.2; round rug 4.2 dia; runner about 1.9 wide m (medium; runner width low; B t~242, 262, 407, 409)
  method: Pixel spans in gridded crops, foreshortening corrected with sin 47 deg, scaled by figures in frame
  accept: Every crypt screenshot shows at least 3 of the 4 stone scales (small tile, rotated slab, border, medallion/tomb) at once, plus at least 1 rug or runner per room.
* **ENV-04** Tile-to-tile tone variation (local luma divided by its blurred average): std/mean 0.13 on small tiles, 0.20 on worn slabs, 0.24 on medallion; p3-p97 = 0.82-1.18 (small), 0.76-1.22 (slab) ratio (medium (includes grout, cracks and compression); B t~242)
  method: Luma divided by a 45 px Gaussian blur inside hand-picked floor rectangles of the 1080p frame
  accept: Same computation on a 1080p floor crop of ours gives std/mean 0.12-0.22.
* **ENV-05** Detail density, so that large empty areas do not appear: median block detail std / share of flat blocks: snow 7-8 / 0.11-0.13; cavern 3.6 / 0.31; crypt 4.6 / 0.21; open boss field 2.7 / 0.44 8-bit luma / fraction (high as a metric; reference includes video compression softening; work-envvfx/detail.py, 6-10 frames per A zone)
  method: At 1280x720: gray minus Gaussian sigma 6, std per 40x40 block in x 0-920, y 60-480 for A (y 130-700 for B). Flat = std below 2.
  accept: Run the same script on our HUD-off screenshots: snow median >= 6 and flat <= 0.18; crypt median >= 4 and flat <= 0.28; arena median >= 3 and flat <= 0.40.
* **ENV-06** Luma distribution, snow zone: P5 39-50, P50 79-93, P75 104-119, P95 158-164; share below 40 is 0.03-0.05; median saturation 0.13 8-bit luma (high; A t=45-135 and 189-267)
  method: Percentiles over 5-7 frames with HUD masked
  accept: HUD-off snow screenshot: P50 75-100, P95 145-180, under 7% of pixels below 40, median HSV saturation 0.10-0.18.
* **ENV-07** Luma distribution, crypt zone: P50 13-35, P95 105, P99 165-190; share below 16 is 0.45-0.56 in the dark shots and 0.11 in the open floor shot 8-bit luma (medium (trailer footage, possibly regraded); B t~241-242, 262-263, 407-409)
  method: Percentiles over B crypt frames
  accept: HUD-off crypt screenshot: P50 12-35, P95 90-120, P99 >= 150, 30-55% of pixels below 16.
* **ENV-08** Luma distribution, dark blue-green cavern (model for our sunken arena): P5 5, P25 20, P50 30, P75 43, P95 73, P99 128; 71% below 40; median saturation 0.36 8-bit luma (high; A t=603-897)
  method: Percentiles over 10 frames with HUD masked
  accept: HUD-off arena screenshot without big VFX: P50 24-38, P95 60-90, saturation median 0.28-0.42, dominant hue teal (G >= B > R in the median colour).
* **ENV-09** Near-black occluders in the frame: cavern: 11% of the lower half is below luma 12 on average (p90 25%), 5% of the upper half; crypt lower-left third up to 73-88%; snow 0% fraction of area (high for A, medium for B (dark floor also counts); A 20 cavern frames; B t~52, 262, 267, 409)
  method: Pixels below luma 12 by region, HUD excluded in A
  accept: While walking the crypt or arena, 5-25% of the lower half is occluder silhouette in the average frame, and none of it overlaps the central 40% x 40% of the screen.
* **ENV-10** Fade time for tall near-camera geometry that covers the play area: 0.13-0.17, opaque to fully invisible; the low stump of the rock stays s (high (one event); A t=701.7-702.4, seq/fade.jpg)
  method: 30 fps strip: column solid at frame 6, translucent frames 7-10, gone at frame 11
  accept: Sim test: an occluder crossing the hero capsule goes from opacity 1 to 0.05 or less in 0.12-0.20 s and geometry below 1.2 m keeps rendering.
* **ENV-11** Light-pool falloff in the crypt: 8-bit luma 146 at centre, 86 at 1.5 m, 51 at 2.5 m, 20 at 3.6 m, 12 at 5 m (linear: 100%, 31%, 10%, 1.2%, 0.4%) luma at distance (medium; B t~262)
  method: Median over ellipses around the pool centre, about 147 px/m
  accept: Sample our main crypt pool the same way: linear luma at 2.5 m is 6-15% of peak and at 4 m below 3%.
* **ENV-12** Spacing of warm lights and pillars: lamp to lamp about 5.3; pillar to pillar about 6.4; candle groups of 2-4 on almost every pillar base m (low to medium; B t~52, 262)
  method: Pixel distances in two frames, scaled by figures
  accept: Level data check: nearest-neighbour distance between warm fixtures is 4.5-7 m; 3-6 warm sources visible per crypt screen.
* **ENV-13** Light carried by the hero: dark floor luma 65 at 0.6 m, 45 at 2.3 m, 33 at 4.6 m; snow 133, 122, 95 at the same distances 8-bit luma (medium (other lights contribute); work-envvfx/prof.py)
  method: Median over ellipses around the hero, averaged by median over 20 cavern and 6 snow frames
  accept: In an unlit arena test scene the floor at 0.6 m is 1.7-2.3x the 8-bit luma at 4.6 m.
* **ENV-14** Ambient particles: dark cavern: about 35 motes counted (up to about 100 per screen if spread evenly), 1-2 px wide at 720p, 20-50 px/s = 0.3-0.7 m/s. Snow gameplay in A: no clear falling flakes, only drifting fog. Snow exterior in B: about 125 flakes per screen. count / m/s (medium for cavern; low for B count; B flake speed could not be separated from camera motion; A t=642.3-643.0, crops/m12.jpg; B t~312)
  method: Max minus median projection of 40 frames with a still camera; blob count over dark background in B
  accept: HUD-off still: 40-100 visible motes in crypt/arena, each 1-3 px at 720p; frame-to-frame speed 0.3-0.7 m/s.
* **ENV-15** Enemy sizes against the hero (H = hero with crest): shambling corpse 0.63-0.74 H; brute 1.12 H tall and 0.55 H across the shoulders; small larva 0.54-0.77 H long; large horned larva 1.6 H long; spider span 0.8 H; ritual totem 1.6 H H (medium (poses are bent); A t=57, 87, 207)
  method: Foot and head pixels put through the fitted camera; range shown where 2 samples exist
  accept: Line-up render: swarm 0.70-0.80 H, soldier 0.90-0.98 H, brute 1.20-1.30 H, elite 1.05-1.15 H.
* **ENV-16** World-boss size: about 2.7 H tall (5.5 m), leg span 2.9 H (6 m), body length up to 4 H (8 m) H / m (medium for span, low for height; A t=411, 483)
  method: Same camera; the top of the boss overlaps the HUD
  accept: Our boss is 5.0-5.8 m tall and covers 25-40% of screen width at the default camera.
* **ENV-17** Silhouette contrast, body luma divided by nearby floor luma: on snow 0.29-0.56; in crypt pools 0.60-0.61; cloaked elite 0.11; hero 2.2 in the cavern and 0.80 on snow; boss flank 1.4 on dark ground ratio (medium; A t=57, 87, 207, 411, 765; B t~242, 262, 409)
  method: Mean colour of hand-picked body and floor rectangles
  accept: Average over each body: enemies <= 0.65x lit floor; hero >= 1.8x dark floor; no enemy within 0.85-1.15x of its floor.
* **VFX-01** Impact ring burst: white flash 2 frames, gold ring 2 frames, orange 3-4 frames, dusty rose fade; total 0.18-0.22 s; diameter 1.1 to 3.6 m, most of it in the first 0.13 s s / m (high for timing, medium for size; A t=656.43-656.62, seq/ring60.jpg)
  method: 60 fps strip, ring diameter at 143 px per H
  accept: Frame-stepped capture: peak at frame 0-2, alpha below 10% by 0.25 s, final diameter 3.2-3.9 m.
* **VFX-02** Circular explosion telegraph: 3.3 m diameter; about 2.0-2.1 s warning with rim and centre pulses that get stronger; blast 0.5-0.6 s; ember scorch fades over about 1 s m / s (high for timing (one event), medium for size; A t=67.2-70.6, seq/tele10.jpg)
  method: 10 fps strip and fitted camera
  accept: Sim test: damage lands 1.9-2.2 s after spawn; rim is fully drawn within 0.3 s; at least 3 pulses.
* **VFX-03** Boss ground-crack eruption and lasting fire patch: thin red cracks for about 0.7-0.8 s, eruption about 0.9-1.0 s, scorch about 0.6 s; fire patch 5.3 m wide lasting at least 8 s s / m (medium; A t=436-444, seq/bossfire.jpg, boss437.jpg)
  method: 10 fps and 5 fps strips; patch size by fitted camera
  accept: Sim test: line attacks warn for 0.7-0.9 s; patches are 5.0-5.6 m wide and leave at least 55% of the arena safe.
* **VFX-04** Vertical light pillar strike: rises in about 3 frames, bright for about 8 frames (0.13 s), then 0.25 s or more of ember lightning; about 0.4 m wide and more than 3 H tall s / m (high for timing, medium for width; A t=138.2-138.5, seq/pill60.jpg)
  method: 60 fps strip
  accept: Frame-stepped capture: bright core lasts 0.10-0.17 s, trails gone by 0.6 s.
* **VFX-05** Hero ground aura: 1.13 m diameter, 3-4 thin broken arcs slowly turning, soft pink-orange m (high; A t=603, 681, 765, seq/aura.jpg)
  method: Pixel width at the feet, fitted camera
  accept: Ring is 1.05-1.25 m wide, never brighter than the hero torso, visible in all zones.
* **VFX-06** Item drop beam and portal: beam about 4.6 m tall, thin core, bright flare at the base on landing; portal about 4.0 x 2.9 m ellipse m (medium; A t=363-370, 390-396)
  method: Fitted camera
  accept: Beam is 4-5 m tall and readable with 10 on screen; portal is 1.8-2.1 H tall.
* **VFX-07** Weapon sweep and blood burst: spin arc turns once in about 0.2 s with 200-250 deg visible, outer radius about 1.8 m; blood cloud peaks in 1-2 frames at 15 fps and is gone in 0.2-0.27 s, leaving dark splats and thrown parts s / m (medium; B t~407-408, seq/slash.jpg; A t=101.9-102.2, seq/blood.jpg)
  method: 30 fps and 15 fps strips
  accept: Sweep trail lifetime 0.10-0.20 s, radius 1.6-2.0 m; blood cloud alpha below 10% by 0.30 s, decal stays at least 10 s.

## Notes

All evidence paths are under /private/tmp/claude-501/s/325056873338/scratchpad/ref/work-envvfx/ . Scripts to reuse for scoring our game: detail.py, pal.py, prof.py, cam.py, meas.py.

# PART 1. WHAT THE REFERENCE DOES

**Floors**
- Crypt: three stone scales at once. Small square tiles make the field, larger slabs are rotated 45 deg, and flat border strips run between them. Small square insets mark the joints. Medallions, octagon frames and carved tomb slabs act as landmarks.
- Joints are thin dark lines. Some tiles are clearly darker or browner than their neighbours. Estimate: 1 in 6-8 slabs is cracked or chipped (by eye, not counted).
- Wetness is patchy: a few slabs flash bright near the light, the rest stay matt.
- Cavern: ice-like dark floor with pale crack lines. A strong broken highlight sits on the floor near the hero.
- Snow: soft drifts, trampled lumpy areas, grass tufts through the snow, brown dirt where it is thin, tracks left by walkers. The cliff edge drops into flat fog.
- Rugs: worn dark red with dull gold borders, with visible folds.

**Walls and occluders**
- No roof is ever shown. Far walls run out of the top of the frame. Side walls fall into black.
- Objects between camera and hero (cliff, statue back, spiked finial, small roof, beam) are lit almost not at all. They frame the bottom and corners.
- Tall columns over the play area fade fully; their base stays.

**Dressing seen**
- Clustered pillars with candle groups on the base, robed statue on a lobed plinth, wide stairs with timber sides, caged floor lanterns, wall torch, iron cage, tables and tall chairs, book stand, spears, tarp-covered cart, stakes, rope and chain railings, tilted banners (concept art), bone and root mounds.
- Density: about 14-16 distinct props in the B t~52 room; 9-12 thin black corpses on screen in A t=57 and 87 (counted by eye).
- Breakables: broken crates and carts are visible, but I did not isolate a clean break event. Break timing below is a design value.
- Corpse lifetime was not measured.

**Air**
- Fog is thickest at the top of the frame and in drops. In A, mean luma goes 37 at the top, 49 at the hero row, 25 at the bottom (cavern).
- One visible shaft per crypt room, soft-edged, ending in the main pool. Fog drift speed was not measured.

**Enemy silhouettes seen**
- Thin hunched corpses; upright skeletons with short blades; pack-carrying hunched humanoids; heavy round-backed brute; swollen red larvae; long-legged spiders; cloaked swordsman, nearly black.
- Glow is rare: red core in a totem, red or blue on elites, green on boss-field props.

**VFX vocabulary** (hex: core / middle / edge, sampled)

| Effect | Shape and layers | Colours |
|---|---|---|
| Impact ring | flash disc, ring, sparks, smoke | #fff9d2 / #f2dbb5 / #c59776 to #8a6956 |
| Large boundary ring | thin line hugging the ground, radius about 4.6 m, steady | #e1b893 / #9e7b67 |
| Pale holy ring | 2-3 broken concentric arcs with flares, 7.5 m wide, ground inside lit | near white, warm |
| Light pillar | white core, orange base, crawling lightning after | white to orange |
| Thrown spear or shield | bright head, short smoky trail | white to dusty orange |
| Orbiting orbs | 5 seen, about 0.44 m each | #fff8bb / #fbeab2 |
| Lightning | thin forked line, 2-4 frames (by eye) | blue-white, violet edge |
| Meteor | burning head, long tail | orange core, red tail |
| Circle telegraph | hot rim, pale red fill, centre pulse | #bc7b70 / #8e5351 / #682d2d over snow |
| Fire patch | dark crust with glowing cracks, embers rising | #df553e / #722424 / #4f1517 |
| Boss fire ring | thick flame wall, 5.5 m wide | #fec349 / #da6732 / #8e311f |
| Sweeping beam | about 0.5 m wide (by eye), dissolves at the end | yellow-green |
| Poison arch and cloud | curved ribbons, low mist | #c4b67f / #9f8d5e |
| Tether | dark red ribbon from totem to hero | crimson |
| Blood burst | crimson cloud, dark strands, chunks | crimson to near black |
| Foot aura | broken arcs | #ffe6cf / #b59886 |
| Item beam | base flare, thin core, soft sheath | #fde39c / #8e4a31 / #532f24 |
| Portal | thick glowing rim, dull centre, mist | #faf9e5 / #e8e6cc / #a19f88 |
| Healing pickup | small red orb, thin ring, soft halo | red |

# PART 2. ORIGINAL ART BIBLE (design proposal, not measurements)

**Originality guard**
- Hero must not use a tall cone helmet (tied to another penitent-themed game), angel wings, or the reference hero's white-gold spiked armour.
- No larva enemies, no horned red demon, no pentagram or logo-like marks.
- Motif of our world: bells, nails, wax and drowned choirs.

## Zone 1: snow-ruined courtyard
- Layout: 40 x 30 m court, broken cloister on two sides, collapsed edge into fog, frozen well in the middle, chapel door to the crypt.
- Palette: snow lit #adaba1, snow mid #69706e, snow shade #3d4646, wet stone #2f3432, dead wood #3a2f28, rust #6a3a26, banner oxblood #5a1f1c.
- Light: soft cold key from upper left #b9c9cc, long shadows, fill #3d4f55. Torches #ffa04d at the door, stairs and well only.
- Air: 120 flakes per screen, 2-4 m/s sideways (estimate), 3-4 slow fog cards.

## Zone 2: torch-lit cathedral crypt
- Layout: nave 12 m wide with 6 m bays, side niches, ossuary room, altar room.
- Palette: stone lit #939761, stone mid #444531, stone shade #13130b, warm-lit stone #673c27, rug #4a1d18, dull gold #8a6b3a, wax #d9cba6.
- Light: one cold green-grey shaft per room #c9d2a0; warm fixtures #ff9a45 every 4.5-7 m; candles with small 1.2 m pools. Shadow casters: the shaft light and the hero light only.
- Air: 40-100 dust motes, brighter inside the shaft.

## Zone 3: sunken boss arena
- Layout: round flooded choir, 26 m across, 3 bronze inlay rings at 4, 8 and 12 m radius, broken edge into black water 0.35 m below.
- Palette: stone #1a2624, dark #0d1916, wet highlight #57625b, bronze #6e5a34, verdigris #3f6a5c, drowned cloth #2b3a3c.
- Light: teal overhead #7fb0a6, low intensity. Phase 2 adds red-orange from cracks #ff5a2a. Phase 3 drops the overhead by half.
- Floor: roughness 0.15-0.30 in puddles, 0.7-0.85 on dry stone.

## Hero: the penitent knight
- 1.95 m body, 2.05-2.10 m with crest. Shoulders 0.85 m wide.
- Read from above: flat-topped great helm with a riveted band over the eyes; broken wheel-rim halo studded with nails, 0.55 m wide, behind the head; one oversized left pauldron (0.45 m); torn bone-white tabard and a calf-length split cloak.
- Weapon: 1.65 m greatsword with a chain wrapped around the grip. Small bells on the belt.
- Materials: blackened steel #3a3c3e (roughness 0.35-0.5), worn edges #a8a395, linen #cfc5ae, oxblood #5a1f1c, brass #8a6b3a, ember accent #ffb46a on the halo nails.
- Budget: 35-45k triangles, 2 materials.

## Enemies

| Role | Size | Silhouette | Weapon | Colours and glow |
|---|---|---|---|---|
| Husk (swarm) | 1.55 m, hunched | long arms, rope bindings, head low | rusty sickle 0.5 m | #4b4740, #2f2624; ribs glow #ff7a3a only in wind-up |
| Grave soldier | 1.90 m | upright bones in rotten mail, coffin-lid shield 0.6 x 1.3 m | spear 2.2 m | #5a5648, #3a2a22; no glow |
| Wax votary (ranged) | 1.70 m, 2.3 m with rack | robe cone, candle rack on the back | throws burning wax orb 0.35 m | #2b2622, wax #d9cba6; candle glow #ffb860 |
| Ossuary hauler (brute) | 2.60 m, 1.5 m wide | round back loaded with skulls, tiny head | iron bell clapper 1.8 m, 3.3 m slam circle | #3c3d36, bone #8d8468; no glow |
| Elite: oathbound soldier | 2.25 m (soldier x1.18) | ring of nails around the helm, torn black cape, bigger shield | spear with chained bell | #15161a, trim #7a2320; crimson rim light, 1.4 m ground ring |

- Budgets: husk 6-8k triangles, soldier 10k, votary 10k, hauler 16k, elite 14k. Two lower detail levels each.

## Boss: the drowned cantor
- 5.5 m tall, 6-7 m arm span. A swollen drowned choir master whose chest is a cracked bronze bell. Organ pipes rise from the back; two long crutch arms and two small folded hands.
- Materials: wet grey flesh #4c524a, bronze #6e5a34, verdigris #3f6a5c, chain #23262a. Bell crack glows #ff5a2a from phase 2.
- **Phase 1 (100-66% health):** bell slam with 3.3 m circles and 2.0 s warning; arm rake cone, 0.8 s warning.
- **Phase 2 (66-33%):** bell splits and the light turns red. Crack lines 8 x 1.4 m with 0.75 s warning; fire patches 5.3 m wide for 8 s, at most 3; husks climb out of the water.
- **Phase 3 (33-0%):** kneels in the centre. Flame ring closes from 11 m to 5.5 m; three expanding sound rings with a safe gap; slams chained in threes.
- Budget: 60-80k triangles, 3 materials.

## Modular kit for Blender
Rules: 1 unit = 1 m, 2 m grid, 6 m bays, pivot at floor level on the grid corner (props: base centre). Sizes are width x depth x height in metres. Triangle numbers are LOD0 proposals.

**Floor**
- Small tile 2 x 2 x 0.15: 6 x 6 tiles, joint 12-18 mm wide and 15 mm deep, height jitter +/-8 mm, tilt up to 0.6 deg, bevel 8 mm. 4 variants. 1.5-3k.
- Rotated slab 2 x 2 x 0.15: 0.707 m slabs at 45 deg. 4 variants, 1 heavily broken.
- Border strip 2 x 0.5, corner and T pieces.
- Medallion 4.0 m wide (inner ring 3.4 m). Tomb slab 0.85 x 2.2 with a 40 mm recess. Grate 1 x 1.
- Cobble 2 x 2 with 0.12-0.18 m stones. Arena wedge: 30 deg, 13 m radius, 12 pieces make the circle.
- Snow overlay 2 x 2, 0.03-0.25 thick, 4 variants. Runner rug 1.9 x 2 sections plus torn end. Round rug 4.2.

**Walls and openings**
- Wall 4 x 0.6 x 5 and 2 x 0.6 x 5; corner; end cap. 2-4k.
- Low broken wall 4 x 0.6 x 1.1 (use on the camera side). Niche wall 4 x 0.9 x 5. Window wall with 1.4 x 3.2 pointed opening.
- Arch 4 x 0.8 x 5, opening 2.8 wide and 4.2 high; broken arch variant.
- Gate: iron grille 2.8 x 0.25 x 4.0; timber leaf 1.35 x 0.12 x 3.4 (pair).

**Structure**
- Clustered pillar: base 2.4 wide x 0.9 high, shaft 1.5 wide, total 6.0. Split at 1.2 m so the upper part can fade. 5k.
- Broken pillar 2.4 x 2.4 x 1.5-2.6. Fallen drum 1.3 wide x 1.1.
- Stair 2 x 3 x 1.5 (10 steps of 0.15 x 0.30) and 4 m wide version; side wall 0.35 x 3 x 1.9.
- Stone railing 2 x 0.25 x 1.0; timber and chain railing 2 x 0.12 x 1.1.

**Props**
- Statue: hooded bell-ringer 1.1 x 1.1 x 2.8 on plinth 2.2 wide x 0.85; headless variant. 8k.
- Sarcophagus 2.3 x 1.0 x 0.95, separate lid 2.35 x 1.05 x 0.22.
- Altar 2.6 x 1.2 x 1.1 on dais 5.0 x 3.4 x 0.45 (3 steps).
- Brazier 0.7 wide x 1.25; caged floor lantern 0.45 x 1.1; wall torch 0.15 x 0.35 x 0.7.
- Candelabra 0.6 x 0.6 x 1.6 with 7 candles; candle cluster 0.5 x 0.4 x 0.25 with 5-9 candles.
- Chandelier 1.8 wide x 0.6, 12 candles. Hang it near far walls with its base at 3.6 m, or use the fallen variant; over the play area it would block the view.
- Hanging cage 0.8 wide x 1.9.
- Banner: wall 0.9 x 0.05 x 3.2; field 1.0 x 3.5 on a 5.5 pole tilted 8-15 deg.
- Urn 0.45 wide x 0.65 (7 shards). Crate 0.7 x 0.7 x 0.7 (6 planks). Barrel 0.6 wide x 0.9. Breakables: shards fly 0.5 s and rest 6 s (design value).
- Rubble: small 0.8 x 0.6 x 0.3, medium 1.6 x 1.2 x 0.55, large 3.0 x 2.2 x 0.9.
- Headstone 0.7 x 0.18 x 1.0; ring cross 0.8 x 0.2 x 1.5; grave mound 1.0 x 2.1 x 0.3.
- Iron fence 2 x 0.08 x 1.45; post 0.3 x 0.3 x 2.0; bent variant.
- Dead tree 4 x 4 x 5.5 (upper branches fade); stump 0.9 x 0.9 x 0.6.
- Foreground silhouettes: finial 0.5 x 0.5 x 1.6, statue back 1.6 x 1.2 x 2.2, broken cornice 4 x 1 x 1.4. Dark material, no detail needed.

**Placement per 18 x 15 m screen**
- 12-18 medium or large props, 25-40 small ones, 3-6 warm lights, 1 cold shaft, 1-3 foreground silhouettes, 1 floor landmark.
- Keep a clear fighting space at least 9 m wide. Push props to walls and pillar bases.

## Engineering notes
- At 47 deg pitch a 5 m wall hides about 4.7 m of floor behind it. Use low or broken walls on the camera side.
- Floor richness comes cheapest from instanced modules with per-instance tint of +/-12-18% and a shared wetness mask.
- Use projected decals for telegraphs, rings, blood and scorch so they follow uneven ground.
- Reserve red-orange ground light for danger. Item beams use the same hue in the reference; ours should be paler gold or blue to avoid confusion.
- VFX cores should be near white before bloom, with colour only at the edges.

# LIMITS
- H = 2.05 m is an assumption; ratios in H are safer than metres.
- B mixes several trailers and graded clips with moving cameras. Its sizes rely on figure height in the frame.
- Most timings come from one clean example each.
- Not measured: fog speed, flake speed, corpse lifetime, breakable timing, exact share of cracked tiles.
