# MOURNGATE: reference breakdown

What the gameplay reference does, in numbers, and what we build from it. The machine-readable targets, tolerances and tests are in `reference-manifest.json`; change a number there first, then here. The look of our own world is in `art-bible.md`.

* **Reference A**: gameplay capture, 1280x720, 60 fps, 933 s. Every "A t" below is a time in seconds in this video.
* **Reference B**: commentary video with dungeon shots, 1920x1080. Secondary, only for torch-lit interiors.
* Pixel values refer to 1280x720. 1 vh = 7.2 px.
* Marks: **M** measured, **D** our design (the reference shows nothing usable or does not fit a solo game).

## 1. One scale

The hero is **2.05 m** from sole to crest (body 1.95 m). At default zoom, 1 m on the ground at his feet is **70.7 px** wide. The specialists used four different scales; all metre values here are converted to this one. Angles, percentages and pixels never depended on it.

## 2. Camera

| Parameter | Value | |
|---|---|---|
| Pitch / vertical FOV / roll | 47.7 deg / 35 deg / 0 | M |
| Yaw | constant | M |
| Distance to the look point | 15.9 m (camera 11.7 m above ground) | M |
| Look point | hero ground position + 0.42 m towards the camera, y = 0 | M |
| Hero on screen | feet at x 50 %, y 47 % (in the camp about 51 %); height 15.3 % (110 px) | M |
| Zoom, factor on distance only | camp 0.79, default 1.0, elite arena 1.2, boss 1.5 | M |
| Zoom time | out 0.5 s (low confidence), in 1.6-3 s, eased | M |
| Visible ground at zoom 1.0 | 9.1 m ahead, 5.7 m behind; 24.9 m wide at the top edge, 17.8 m in the middle, 13.8 m at the bottom | M |
| Look-ahead | none | M |

**Follow.** Two cases:

1. Running and evading: rigid. Camera XZ = render-interpolated hero XZ + constant. No smoothing at all. Jitter is fixed by interpolating the hero, never by damping the camera.
2. A leap or blink that lands within 5 frames: the hero leaves the centre (about 240 px at A 482.46 and 682.56) and the camera pans to him at constant speed in a fixed **0.25 s**, then stops dead. No overshoot.

While the hero is in the air, the camera follows his ground point.

**Shake** is almost purely vertical and small. `offset = A * exp(-t/tau) * sin(2 pi f t)`, as a fraction of screen height; horizontal is 0.1 of vertical. At distance d, 1 % of screen height is 0.0063 d metres (0.100 m at default, 0.150 m at the boss).

| Level | Use | Peak on screen | A | f (Hz) | tau (s) |
|---|---|---|---|---|---|
| 0 | basic hits | 0 | | | |
| 1 | combo finisher, core hit | 0.14 % (1 px) | 0.0021 | 10 | 0.06 |
| 2 | tactical, brute slam, elite blast | 0.25 % (1.8 px) | 0.0037 | 6 | 0.10 |
| 3 | boss slam | 0.35 % (2.5 px) | 0.0043 | 5.5 | 0.23 |
| 4 | phase change, boss death, ultimate | 0.70 % (5 px) | 0.0085 | 5.5 | 0.23 |

The table's A is larger than the peak because the wave has already decayed at its first crest. Shakes never add up.

## 3. Light and grading

One structure in every zone: a dim cold ambient, **one warm shadow-casting light that travels with the hero**, haze that lifts the blacks towards the top of the frame, and a dark lower edge. Only the ground level changes: median luma 82 on snow, 54 in the boss fight, 28 in the dungeon.

Rules that matter more than any single value:

1. Nothing is white except VFX cores. Snow is mid-grey.
2. The world is nearly colourless (saturation 0.16 to 0.40). Strong colour is reserved for danger, loot and fire.
3. Shadows on snow are blue-grey, never black.
4. Bloom is tight and weak. Big soft glows are additive sprites, not bloom.
5. When the boss burns the ground, the shadows shift from green to red-brown. That shift is part of the warning.

### Recipe per zone (ACES, exposure 1.0, 1 unit = 1 m)

| | Snow courtyard | Crypt | Boss arena |
|---|---|---|---|
| Hemisphere (up-facing) | `#c3f1ff` 0.50 | `#a8c8c6` 0.32 | `#e7fff8` 0.65 |
| Hero light, shadow caster | `#ffd6b8` 20 cd, 4.6 m up, 1.1 m behind | `#ffe8d0` 15 cd, 4.4 m up, 0.9 m behind | `#ffe8cc` 10 cd, 3.4 m up, 0.4 m behind |
| Fixtures | `#ffb070` 14 cd, only at door, stairs, well | `#ffb070` 12-16 cd, 2.4 m up, range 9 m, 4-6 in view; one pale shaft `#d5d8a8` per large room | phase 2 cracks `#ff5a38` |
| Fog colour, rho, start | `#7b888b`, 0.032, -1.8 m | `#2c3634`, 0.043, -2.4 m | `#646555`, 0.064, -3.5 m |
| Fog at hero / top edge | 6 % / 22 % | 7 % / 20 % | 20 % / 45 % |
| Vignette v | 0.30 | 0.30 | 0.28 |
| Bottom gradient b, from y0 | 0.37 from 0.68 | 0.36 from 0.68 | 0.50 from 0.68 |
| Assumed albedo (linear) | snow 0.55 | stone 0.17 | dirt or wet stone 0.14 |

"Behind" means away from the camera. If textures are brighter than the assumed albedo, darken the textures, not the lights.

```
fog      = 1 - exp(-rho * max(0, viewZ - D - start))     D = current camera distance, so zooming does not change the haze
vignette = 1 - v * (0.75 nx^2 + 0.25 ny^2)               nx, ny in -1..1, display space, after tone mapping
bottom   = 1 - b * smoothstep(y0, 1, y)                  y from the top, 0..1, display space
bloom    = strength 0.10, radius 0, threshold 0, emissive MRT only
```

These lights were fitted by the lead with the final camera to the median frames of the video (error 4.7 snow, 2.2 boss, 1.7 cavern, out of 255). The crypt is a **designed blend**: darkness from the playable cavern in A, colour from the torch rooms in B. All of it is numeric; nothing was rendered in the engine by this pass. Judge the result by the histogram, not by the light values.

If AgX is kept instead of ACES, add a display saturation of 1.35 and use: snow hemisphere `#c3f0ff` 0.32, hero `#ffe7d1` 16.6 cd at 4.0 m, fog `#a0b3b6` rho 0.013 start -1.8; boss hemisphere `#e9feff` 0.27, hero `#fff5df` 7.1 cd at 3.3 m, fog `#54574b` rho 0.063 start -3.5. The crypt was not refitted for AgX.

### Histogram targets (luma 0-255, HUD masked)

| | mean | p5 | p25 | p50 | p75 | p95 | p99 | Saturation |
|---|---|---|---|---|---|---|---|---|
| Snow | 74-96 | 29-45 | 50-70 | 70-90 | 91-119 | 130-167 | 155-228 | 0.12-0.20 |
| Crypt | 26-42 | 3-14 | 14-26 | 22-34 | 34-52 | 58-105 | 80-170 | 0.33-0.46 |
| Boss, fight | 45-60 | 12-21 | 30-43 | 42-57 | 53-74 | 80-119 | 120-177 | 0.18-0.35 |
| Boss, calm | | | | 40-55 | | 60-90 | | 0.12-0.24 |

The hero's brightest 10 % must stay at luma 130-210 in every zone. Give him rim or emissive accents on shoulders and weapon if a zone falls short.

### Emissive values (scene-linear RGB, ACES, exposure 1)

| Effect | Value | On screen |
|---|---|---|
| Telegraph rim | 1.42, 0.20, 0.07 | `#fe9b5f` |
| Lava middle / hot | 0.16, 0.033, 0.021 / 0.61, 0.062, 0.024 | `#6d221a` / `#d94628` |
| Fire ring | 1.45, 0.24, 0.03 | `#fda449` |
| Torch flame | 2.6, 0.95, 0.16 | `#fce3a7` |
| Loot beam core / glow | 1.6, 0.34, 0.12 / 0.22, 0.094, 0.052 | `#fbb87e` / `#8a5439` |
| Nova core / rim | 5, 3.2, 1.6 / 1.9, 0.8, 0.42 | `#fcf8f1` / `#f5ddc4` |

## 4. Combat feel

The rhythm is calm; the density is high. About 0.7 s between casts, 6.5 live enemies in view on average, 14 at peak, 60-100 kills per minute.

Impact does **not** come from hitstop, camera shake or floating text. It comes from brightness and from numbers:

* A near-white spark at the contact point: strong for 2-3 frames, gone after about 5, then warm gold, then smoke for 0.5 s. The body itself does not turn white.
* A ring that is gone after 0.19 s.
* A damage number that slams in at 1.84x, shrinks in 100 ms, undershoots to 0.91x at 150 ms and then **stays still** until it fades. Small numbers do the same in about 60 % of the time.
* Bodies that drop in 0.3 s and stay on the ground.

Hitstop: none of 50 ms or longer, for hero, camera and world. Stops of up to 33 ms would not be visible in this capture (it contains generated in-between frames), so zero is the best reading, not a proof. Our config allows a short pause of the struck enemy only (0 / 17 / 33 / 50 ms). Set it to 0 for a strict match.

### Hero tuning table

Times in ms at attack speed 1.0.

| Skill | Windup | Active | Recovery | Knockback (m) | Shake | Notes | |
|---|---|---|---|---|---|---|---|
| Basic 1 | 130 | 50 | 320 | 0.6 | 0 | cancel from 50 % of recovery | M windup, D rest |
| Basic 2 | 130 | 50 | 320 | 0.8 | 0 | | D |
| Basic 3 | 230 | 67 | 400 | 2.4 | 1 | loop of three is 1.7 s | D |
| Core | 230 | 50 | 400 | 3.0 | 1 | cycle 680 ms; ring 3.7 m across; cost 25 % | M timing, D cost |
| Tactical | 200 | 200 | 300 | pull 0.8 | 2 | stun 1.5 s, cooldown 8 s | M cooldown |
| Guard | 0-120 | sphere visible within 117 ms | 200 | 0.5-5 | 0 | never stops movement; cooldown 12 s | D |
| Ultimate | 610: 117 crouch, 165 rise, 250 hover, 80 dive | 60 | 390 | 6.0 | 4 | dive in 5 frames or less; cooldown 42 s | M timing, D rest |
| Evade | 0 | 350: 50 in, 220 peak, 80 out | 0 | | 0 | 3.6 m, peak 1.9x run speed, invulnerable 250 ms | M, invulnerability D |
| Potion | 0 | instant | 0 | | 0 | 4 charges, 35 % | D |

Knockback was never measured; these values keep the current `tuning.ts`.

| Movement | Value | |
|---|---|---|
| Run speed | 6.8 m/s (480 px/s; 2.7 s per screen width) | M |
| Time to full speed, and to stop | 67-100 ms | M |
| Evade charges | 2, one back every 3.5 s (geared reference hero: 3, about 2.2 s each) | D |
| Input buffer | 180 ms | D |

### Enemy tuning table

| Enemy | Windup | Active | Recovery | Other | |
|---|---|---|---|---|---|
| Husk | 350 | 100 | 450 | dies in 1-2 hits | D |
| Wax votary | 600 | shot | 700 | bolt 11 m/s, one per 2.2 s | bolt M |
| Oathbound soldier | 350 stab, 650 throw | 100 | 450-550 | spear 15 m/s | throw speed M |
| Ossuary hauler | 900 | 150 | 900 | slam circle, shake 2 | D |
| Elite, foot ring | 750 | 100 | 600 | thin red ring | M, one event |
| Elite, death bomb | 2150 fuse | 550 blast | | 3.2 m circle, at least 3 pulses that speed up | M, one event |
| Boss | 830 after the final shape is complete | 550-700 bright | 350 decay | branch cracks every 420 ms before that; 1.2-2.05 s from the first crack to damage | M, four events |

No clean enemy melee windup exists in the video. Those rows are estimates; tune them in play.

### Reading danger

* A telegraph starts thin and dim (1-5 % of the zone lit). At the damage moment it jumps: half of the final area within 2-4 frames, all of it (22-39 %) after 0.2 s. That jump is the timing cue.
* Fill `#dc4a40` at 38 % over the ground, inner band pulses to 55 %, rim core `#fe9b5f`, rim width 9 % of the radius. On dark floors only the rim is readable.
* Boss patches are 7.7 m wide and last 10 s plus a 0.5 s fade. Keep at least 55 % of the arena safe, at most 3 patches.

### Damage numbers

| | Small | Large |
|---|---|---|
| Digit height | 1.9 vh (14 px) | 3.1 vh (22 px) |
| Hold + fade | 420 + 250 ms | 667 + 260 ms |

Scale keys (ms, factor), large: 0 1.84, 33 1.74, 50 1.57, 67 1.41, 83 1.22, 100 1.07, 117 0.99, 150 0.91, 200 1.06, 230 1.0. Small: 0 1.9, 33 1.45, 67 0.89, 100 0.90, 117 0.95, 133 0.98, 150 1.0. Fade: `(1-t)^1.25`. White `#f1e8df`, critical `#e7e270`, heavy-hit cyan `#96d8ca`. Size means "important", colour means "kind"; the two are independent. Format: 9,277 / 32.6k / 130k / 6,215k / 28.1M.

### Boss structure

Three phases, changing at 66 % and 33 % life (D). Stagger window 6-8 s (D). Solo kill time 90-150 s (D). The reference fight had several players, so its length does not transfer.

## 5. Loot

1. Item flies 0.42 s and settles 0.10 s, about 2.7 m from the source. Items from one source start 60-120 ms apart.
2. At 0.50 s: flash and beam. The beam is at full height within 1 frame, widest at +67 ms, thin and steady from 350-400 ms.
3. The label starts 33 ms after the beam and is solid at 67 ms.

Beam: 4.4 m tall (33 % of screen height), core 0.6-1.0 % of screen height, glow 3-5 %, soft top. Core `#fdcb8c`, middle `#cf9170`, glow `#8a5439`. Keep it yellower than danger, and always a thin vertical.

Labels: serif 2.05 vh on a 2.4 vh plate, stacked at 2.7 vh, never overlapping. Common `#e9e1de`, magic `#88aebe`, rare `#dfda80`, legendary `#d08a4a`, unique `#7fccb8`.

## 6. HUD

Everything is sized in vh and anchored to the centre line, so it scales with height only. x values are measured from the centre line, y values from the top.

| Element | Geometry (vh) |
|---|---|
| Health globe | centre -32.5 / 91.8, glass 12.3, iron ring 14.6 |
| Resource globe | centre +32.3 / 91.9, glass 12.2 |
| Skill slots | 6 x (5.14 x 5.0), pitch 5.83, centre y 93.1 |
| Key caps | 1.95 x 2.1, centre y 97.9 |
| XP strip | -15.8 to +17.4, height 0.7, centre y 88.7 |
| Level diamond | 3.9, centre -17.7 / 88.1 |
| Buff row | 3.6 squares, pitch 4.03, left edge -17.4, centre y 83.2 |
| Round buttons, 4.3 | potion -26.9 / 84.6, menu -25.8 / 96.4, evade +26.7 / 84.6, portal +25.4 / 96.4 |
| Ornaments | 8.6 x 7.2 each, top 88.5, from -25.7 and from +17.4 |
| Boss bar | fill 45.8 x 1.3 at y 3.75; name centre y 2.1; stagger line y 5.8, height 0.42; lower rail 52.6 wide |
| Target bar | 30.6 x 1.95 at y 3.3 |
| World bars | common 5.8 x 0.8, elite 18.8 x 1.8 |
| Minimap | 26.5 x 19.4, right 2.4, top 4.4 |
| Tier row / tracker | y 26.1, height 3.3 / y 31, right 4.6, at most 32 wide |
| Toast | left 9.5 % of width, top 48, width 45 |
| Zone reveal | centre y 55.5, cap height 1.4, 3.75 s in total |
| Top message / big banner | y 11.4, width 49.4 / y 5-21, width 74.6 |
| Pickup tray | cells 3.9, pitch 4.17, left -39, centre y 71.4 |
| Log | left 1.2 % of width, bottom 6, font 1.8 / 2.14, at most 6 lines |
| Character panel | right 0.7, width 63.5, full height; inventory 11 x 3 cells of 4.8 x 7.2 |
| Tooltip | width 36.5, line pitch 2.3 |

```css
:root{--ink:#0b0d0e;--iron:#101615;--iron-hi:#38484f;--row:#1e2221;--red:#8e1010;--red-deep:#390602;--cream:#dee5e3;--body:#aeb0aa;--gold:#b2a98a;--ok:#6dce6a;--legend:#d48845}
.globe{bottom:1.95vh;width:12.3vh;height:12.3vh} .globe.hp{left:calc(50% - 38.65vh)} .globe.res{left:calc(50% + 26.15vh)}
.slots{left:50%;transform:translateX(-50%);bottom:4.45vh;gap:.69vh} .slot{width:5.14vh;height:5vh}
.keycap{bottom:1vh;width:1.95vh;height:2.1vh} .xp{left:calc(50% - 15.8vh);width:33.2vh;height:.7vh;bottom:11vh}
.level{left:calc(50% - 19.65vh);width:3.9vh;height:3.9vh;bottom:10vh} .buffs{left:calc(50% - 17.4vh);bottom:15vh;gap:.42vh}
.boss{top:3.75vh;width:45.8vh;height:1.3vh} .minimap{right:2.4vh;top:4.4vh;width:26.5vh;height:19.4vh}
```

**Behaviour**

* Press: icon dims to 0.80x for 5 frames. Cooldown: flat brown plate, dark wedge clockwise from 12 o'clock, whole seconds rounded up. Ready: about 1.5x flash at 200 ms, over by 700 ms.
* Charges: count bottom right; with one left, the icon stays lit and a white hand turns over it.
* Life lost: the red level drops within 1-2 frames, a band of another colour keeps the lost part. Ours holds 0.6 s and drains in 0.4 s (D; the meaning of the band in the reference is unknown). Resource spent: instant, no band.
* Enemy bars drop in 1 frame; a darker tail collapses in 50-100 ms.
* In the camp the skill icons turn grey and dark; the bar stays.
* Messages build up in steps of 0.5 s: rail, medallion, kicker, title, body. That gives weight without large type.
* The middle half of the screen holds no persistent HUD.

**Type**: body in a sturdy transitional serif, titles in inscriptional capitals, zone names and kickers in a spaced rough-cut display face, the log in plain sans. Body cap height 1.4 vh, kicker 1.15 with 0.12 em spacing, toast title 1.67, banner title 2.5. Font size = cap height / 0.70.

**Colour logic**: red for life, active tab, primary button and danger tier; blue for XP and level; orange for legendary; green for buffs, upgrades and met conditions; everything else near-black iron and cream.

## 7. World

* **Floor carries the detail.** Three nested stone sizes (0.35 m tiles, 0.75 m slabs turned by 45 deg, 0.45 m borders) plus medallions, tomb slabs and rugs. Tile tone varies by 12-20 %.
* **Few pools, hard falloff.** In the crypt a pool has 31 % of its peak at 1.5 m, 10 % at 2.5 m, 1 % at 3.6 m. Warm fixtures stand about 5.3 m apart, with candle groups at pillar bases.
* **No roof.** Foreground geometry goes almost black along the bottom and the corners (11 % of the lower half). Tall columns over the play area fade in 0.15 s; everything below 1.2 m stays.
* **Silhouettes oppose the floor.** Enemies at 0.3-0.6x of the lit floor, hero at about 2.2x of a dark floor.
* **Air.** Fog is thickest at the top of the frame and in drops. 40-100 dust motes per dungeon screen.
* **No grid.** Walls follow many directions; there is no 45 deg diagonal look.
* Boss: the reference creature is 7.9 m tall with an 8.8 m leg span. Ours is 7.0 m, for one player.

## 8. Current code against the targets

Read on 2026-12-25 while the code was still changing; check again before acting.

| Where | Now | Target |
|---|---|---|
| `render/camera.ts` pitch, FOV, distance, look point, boss zoom | 47.7, 35, 15.9, 0.42, 1.5 | same |
| `render/camera.ts` leap | rigid only | linear 0.25 s pan when the hero covers 5 m or more within 5 frames |
| `render/camera.ts` shake | 3 levels, A 0.0015 / 0.0035 / 0.009, side 0.25 | 4 levels, see section 2, side 0.10 |
| `sim/tuning.ts` shake of the core skill | level 2 (weight heavy) | level 1; the ultimate and phase changes use level 4 |
| `render/stage.ts` bloom | 0.30-0.32, radius 0.5 | 0.10, radius 0 |
| `render/stage.ts` zone recipes | first-pass values | section 3 (refitted with the final camera) |
| `sim/tuning.ts` `moveSpeed` | 5.6 | 6.8; raise enemy speeds in the same ratio or horde pressure drops |
| `sim/tuning.ts` `evadeDistance` | 4.2 | 3.6 |
| `sim/tuning.ts` boss height | 5 | 7.0 |

## 9. Performance gates

* 60 FPS with 40 enemies + 20 projectiles + 12 VFX + 60 decals, HUD on, 1080p, quality high; 95th percentile frame time at most 16.67 ms.
* `renderer.info.memory` shows zero growth over 10 floor resets (compare reset 10 with reset 2).
* No render pipeline is created during combat after warm-up.
* Fixed pools, no GLSL materials, voice limits hold at 20 hits in 100 ms.

## 10. Originality

We match **feel and layout**: camera, light levels, timing, density, sizes and positions. All names, characters, art, icons, ornaments, fonts, text, music and sound are original.

* **Never copy**: names, logos, wording, item or skill texts, icon drawings, statue subjects, the display typeface with its crossed O and arched M, the armour and wings of the reference hero, larva or horned-demon enemies, or any audio.
* **Never ship** frames, crops or traced shapes from the videos. They stay in the scratch folder.
* **HUD ornaments** keep mass, position and low contrast, but show our own subjects (a kneeling bell-ringer and a chained gate-hound). Rails use chain links and coffin nails, not thorns. The ready flash is a bell-ring ripple, not cracked glass.
* **Boss bar** keeps the mark style, but has two marks at our real phase limits instead of four.
* **Check before release**: the elite trait "Waller" is a known trait name in another game of this genre; rename it (proposal: "Entombing"). "Vulnerable" and "Overpower" are also closely tied to that genre; prefer own words such as "Exposed" and "Crushing". The folder name `the old working title` must not appear in the build, page title or metadata.
* **Studio assets**: only the CC0 foley may be copied today. Project-made studio files need a recorded approval from the owner. Private characters, voices and studio source stay out.

## 11. What we do not know

| Item | State |
|---|---|
| Enemy melee windups | not measurable; estimates |
| Potion use, evade invulnerability, cancel windows, knockback | not visible; design values |
| Boss zoom-out curve | video hitch; 0.5 s is a rough value |
| Shake level 2 | few isolated events |
| Low-life warning | never appears; free design |
| Elite ring, elite bomb, decal life, basic cadence | one event each, +/- 10 % |
| Hitstop of 33 ms or less, and any timing finer than about 33 ms | hidden by generated in-between frames in the capture |
| Torch flicker, fog drift, flake speed, mote totals, breakable timing | not measured or rough |
| HUD opacities, log fade-out, panel open animation | estimated or not timed |
| Light recipes in the engine | numeric fit only, not yet rendered |
| Metres | depend on the chosen 2.05 m hero |

## 12. Resolved conflicts

The full list with reasons is in `reference-manifest.json` under `meta.resolvedConflicts`. The ones that change code: camera follow (both rigid and a leap pan), boss shake (two levels instead of one), boss size (the first estimate ignored the 1.5x zoom), run-up time (80 ms) and the light recipes (refitted).
