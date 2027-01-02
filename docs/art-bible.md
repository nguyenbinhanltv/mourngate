# MOURNGATE: art bible

Original dark-gothic world. This file is a design, not a measurement; where a value comes from the reference it points to `reference-manifest.json`. Sizes are in metres, colours are sRGB. "On screen" means the final colour after light and grading; textures are chosen so that the zone recipe lands there.

**Motif.** A drowned abbey behind a gate of bells. Four materials tell every story: **bells, nails, wax and water**. If an object shows none of the four, ask why it is there.

**Three rules**

1. The floor is rich, the air is hazy, the edges are black.
2. The world is almost colourless. Colour means something: red-orange is danger, near-white gold is the hero's power, a thin amber vertical is loot.
3. Everything must read at 110 px hero height, from 47.7 degrees above. Design tops of heads, shoulders and backs first.

## 1. Zones

### 1.1 Snow courtyard (`snow`)

A 40 x 30 m court at dusk. Broken cloister on two sides, a collapsed edge falling into fog, a frozen well in the middle, the chapel door to the crypt.

| Role | Colour |
|---|---|
| Snow lit / middle / shade, on screen | `#adaba1` / `#69706e` / `#3d4646` |
| Hero shadow on snow, on screen | `#5c6c73` |
| Wet stone / dead wood / rust | `#2f3432` / `#3a2f28` / `#6a3a26` |
| Banner oxblood | `#5a1f1c` |
| Haze over the drop, on screen | `#2e3738` to `#465050` |

* Snow is mid-grey: median luma 82, never white, never glowing.
* Trampled paths, grass tufts through thin snow, brown earth where it is worn, footprints and drag marks.
* Torches only at the door, the stairs and the well.
* Air: light sideways snowfall (about 120 flakes per screen, 2-4 m/s, estimate) and 3-4 slow fog cards.

### 1.2 Cathedral crypt (`crypt`)

A nave 12 m wide with 6 m bays, side niches, an ossuary room, an altar room.

| Role | Colour |
|---|---|
| Shaft-lit stone lit / middle / shade, on screen | `#787a52` / `#444531` / `#13130b` |
| Torch-lit stone near / floor, on screen | `#80532d` / `#533721` |
| Rug / dull gold / wax | `#4a1d18` / `#8a6b3a` / `#d9cba6` |
| Flame core / edge | `#fce4a7` / `#965e2e` |
| Dark air, on screen | `#152222` to `#293735` |

* Cold pools against small orange clusters: one pale shaft per large room, warm fixtures about 5.3 m apart (4.5-7 m), 3-6 in view.
* A pool falls to 10 % at 2.5 m. Between pools it is nearly black, but at most 30 % of the frame may be below luma 16.
* Shadow casters: the hero light and the shaft. Torches do not cast shadows.
* 40-100 dust motes per screen, brighter inside the shaft.

### 1.3 Sunken arena (`boss`)

A round flooded choir, 26 m across, three bronze inlay rings at 4, 8 and 12 m radius, a broken rim and black water 0.35 m below. At boss zoom the whole ring is on screen.

| Role | Colour |
|---|---|
| Shadow / middle / bright, on screen, calm | `#1a1c18` / `#30322b` / `#686455` |
| Stone texture | nearly neutral dark grey, linear albedo 0.14 |
| Wet highlight / bronze / verdigris | `#57625b` / `#6e5a34` / `#3f6a5c` |
| Drowned cloth | `#2b3a3c` |
| Haze, on screen | `#393c33` |

* The green comes from the fog, not from the texture. Teal lives only in verdigris, water and cloth.
* Roughness 0.15-0.30 in puddles, 0.70-0.85 on dry stone.
* Phase 2: bell cracks and floor cracks throw `#ff5a38` on the ground; shadows turn from green to red-brown `#201a18`.
* Phase 3: ambient drops by a quarter and the fire carries the light. Median luma must stay at 42 or more, so this step is small.

## 2. Hero: the penitent knight

| | |
|---|---|
| Height | 1.95 body, 2.05 with crest; shoulders 0.85 wide |
| Head | flat-topped great helm, a riveted band over the eyes |
| Behind the head | broken wheel rim studded with nails, 0.55 wide |
| Shoulders | one oversized left pauldron, 0.45 |
| Cloth | torn bone-white tabard, calf-length split cloak |
| Weapon | greatsword 1.65, chain around the grip; small bells on the belt |
| Materials | blackened steel `#3a3c3e` (roughness 0.35-0.5), worn edges `#a8a395`, linen `#cfc5ae`, oxblood `#5a1f1c`, brass `#8a6b3a` |
| Accent | halo nails glow `#ffb46a` |
| Budget | 35-45k triangles, 2 materials |

* From above he is a pale T: white cloth, one heavy shoulder, a broken ring. No other figure has a ring behind the head.
* Brightest 10 % at luma 130-210 in every zone. Worn edges, linen and halo nails do this, not a body glow.
* Foot ring: 1.03 m, 3-4 thin broken arcs turning slowly, `#ffe6cf` to `#b59886`, never brighter than the torso.
* Evade: tabard, cloak and chain stretch into streamers. No ghost copies, no dust plume.
* **Not allowed**: cone helmet, wings, white-gold spiked armour.

**Second class: the rimebinder** (proposal; the code has the class, no art brief existed). Slim, 1.85 m plus a 0.2 m crown of candle stubs burned out and frozen; long dark coat `#23292e` with a frost-stiff hem, bare pale forearms, a hand bell on a 1.5 m staff. Accent cold `#cfe6ee`. Silhouette from above: a narrow dark drop with a pale star of wax.

## 3. Enemies

Heights are tied to the hero (2.05): husk 0.76, votary 0.83, soldier 0.93, elite 1.10, hauler 1.27.

| | Size | Silhouette from above | Weapon | Colours and glow | Triangles |
|---|---|---|---|---|---|
| **Husk**, swarm | 1.55, hunched | long arms, rope bindings, head low | rusty sickle 0.5 | `#4b4740`, `#2f2624`; ribs glow `#ff7a3a` only in the windup | 6-8k |
| **Oathbound soldier** | 1.90 | upright bones in rotten mail, coffin-lid shield 0.6 x 1.3 | spear 2.2 | `#5a5648`, `#3a2a22`; no glow | 10k |
| **Wax votary**, ranged | 1.70, 2.3 with rack | robe cone, rack of candles on the back | throws a burning wax orb 0.35 | `#2b2622`, wax `#d9cba6`; candles `#ffb860` | 10k |
| **Ossuary hauler**, brute | 2.60, 1.5 wide | round back loaded with skulls, tiny head | iron bell clapper 1.8 | `#3c3d36`, bone `#8d8468`; no glow | 16k |
| **Elite oathbound** | 2.25 | ring of nails around the helm, torn black cape, larger shield | spear with a chained bell | `#15161a`, trim `#7a2320`; crimson rim light, 1.4 ground ring | 14k |
| **Taperling**, pack | 1.05, skirt 0.3 wide | a candle on two cords of wick, runs of wax hanging like a torn coat, a back burnt hollow, the tip bent forward | its own tip, dipped like a ladle | wax `#bca77c` at the tip, `#a5926a` under it, sooty `#3a2b1c` below; flame `#fce4a7`, 0.03 wide, and a hand of warm wax under it | 4.6k |
| **Clot**, brute | 2.3, 2.2 wide and deep | a heap as broad as high with eight dead candles at odd angles, walking on two bent ones | falls on you, arms first | tallow `#927f58` to `#5f4e34`, the ends of the candles `#d6c698`, wicks black; no glow at all | 8.6k |

**The two of wax** are one thing in two states, and the light tells them apart: what is small and burns runs, what is large and dark has gone out. The Taperling is an old thing, thin, sooty and bent, and has no face, no hands and nothing of a child. The Clot has no face either. At the size of the game two candle ends side by side over a fold are two eyes over a mouth, so none of them stand in pairs in front. Neither falls over when it dies: both run down into their own pool, the small one until only its stub with the wick looks out.

**Practice puppet**, in the yard only, not an enemy to fear: a sack of straw with a head of wax, hung by a stave in a bell ringer's frame, 1.73 to the top of the beam. Sackcloth `#6a5942`, wax `#d9cba6`, wood `#463830`; no glow and no crimson rim. It swings when it is struck and hangs limp when it is staggered.

* Enemies are darker than the lit floor: body luma at most 0.65 of the floor around them. None between 0.85 and 1.15.
* Glow is rare and always means "about to act" or "elite".
* Two lower detail levels each. At 47.7 degrees legs matter little: spend triangles on heads, shoulders and backs.
* Death: down in 0.3 s, mostly within 1 m; now and then a body flies 4-5 m. Bodies stay 14 s.

## 4. Boss: the drowned cantor

A swollen, drowned choir master. His chest is a cracked bronze bell, organ pipes grow from his back, two long crutch arms carry him and two small hands stay folded.

| | |
|---|---|
| Size | 7.0 to the pipe tops, 5.5 at the shoulders, arm span 8.5 |
| On screen at 1.5x zoom | about 40 % of the height, about 31 % of the width |
| Materials | wet grey flesh `#4c524a`, bronze `#6e5a34`, verdigris `#3f6a5c`, chain `#23262a` |
| Glow | bell crack `#ff5a2a` from phase 2 |
| Budget | 60-80k triangles, 3 materials |

An earlier draft said 5.5 m. The reference creature is 7.9 m at our scale once its wider camera is included, so a 5.5 m boss looks small at 1.5x zoom.

| Phase | Life | What changes |
|---|---|---|
| 1 | 100-66 % | bell slam (circle radius 4.4, warning at least 0.83 s after the shape is complete), arm rake cone |
| 2 | 66-33 % | the bell splits, light turns red; crack lines 11-15 long and 2.4 wide; fire patches 7.7 wide for 10 s, at most 3; husks climb out of the water |
| 3 | 33-0 % | he kneels in the centre; a flame ring closes from 11 to 5.5 radius; three expanding sound rings with a safe gap; slams in chains of three |

Every attack is announced twice: by the body (arms, bell swing) and by the ground.

## 5. VFX language

Every effect has three beats: anticipation, impact, aftermath. The impact is **near white for 2-3 frames**, then cools through gold, orange and dusty rose. Colour lives at the edges, never in the core.

| Family | Shape | Colour | Saturation |
|---|---|---|---|
| Hero power | rings, pillars, arcs | core `#fff9d2`, ring `#f2dbb5`, edge `#c59776` to `#8a6956` | below 0.30 |
| Danger | flat on the ground | fill `#dc4a40` 38 %, band `#a4605f`, rim `#fe9b5f`; burning ground `#6d221a` to `#d94628` | above 0.65 |
| Loot | thin vertical line | core `#fdcb8c`, glow `#8a5439` | thin, still |
| Frost (rimebinder) | shards, slow orbs | core `#e4f9fe`, body `#a7bbc9` | below 0.30 |
| Blight | low mist, curved ribbons | `#c4b67f` to `#968346` | 0.35-0.50 |

| Effect | Timing | Size |
|---|---|---|
| Contact spark | 2-3 frames bright, gone by 6 | 0.4-0.6 |
| Area ring | 0.19 s; most growth in 0.13 s | 1.1 to 3.7 across |
| Light pillar | up in 3 frames, bright 0.13 s, trails 0.25-0.6 s | 0.4 wide, over 6 tall |
| Weapon trail | gone 0.10-0.20 s after the swing | radius 1.8, 200-250 degrees for a spin |
| Blood burst | peak in 2 frames, gone in 0.24 s | splats stay 7 s |
| Elite bomb | 2.15 s fuse with at least 3 faster pulses, 0.55 s blast | 3.2 across |
| Boss cracks | thin for 0.83 s, bright 0.55-0.7 s, fade 0.35 s | see boss |
| Fire patch | 10 s, fade 0.5 s | 7.7 across |
| Loot beam | peak at 67 ms, thin from 375 ms | 4.4 tall |
| Portal | | 2.9 x 3.9 |

* Put a dark layer (smoke, scorch) beneath the bright one, so that effects read on snow and in the crypt. Give it a shape: streaks with the floor between them (`charred` in `vfx/presets/looks.ts`). A full dark disc reads as a hole that swallows whoever stands on it.
* Bloom is weak (0.10). Large soft glows are additive sprites.
* Big flashes light the scene briefly through the flash-light pool.
* Fixed pools, no allocation in combat, TSL materials only.
* Decals are projected: telegraphs, rings, blood and scorch follow uneven ground.

## 6. Modular kit

1 unit = 1 m, 2 m grid, 6 m bays, pivot at floor level. Width x depth x height. Names and exact boxes are fixed in `src/contracts/kit.ts`; that file wins if the two differ.

**Floor** (top at y = 0)

| Piece | Size | Notes |
|---|---|---|
| Small tile, 4 variants | 2 x 2 x 0.15 | 6 x 6 tiles, joint 12-18 mm wide and 15 mm deep, height jitter 8 mm, tilt up to 0.6 deg; 1.5-3k triangles |
| Turned slab, 4 variants | 2 x 2 x 0.15 | 0.7 m slabs at 45 deg, one variant badly broken |
| Border strip, corner | 2 x 0.5, 0.5 x 0.5 | |
| Medallion | 4 x 4 | inner ring 3.4 |
| Tomb slab / grate | 0.85 x 2.2 / 1 x 1 | recess 40 mm |
| Cobble, 2 variants | 2 x 2 | stones 0.12-0.18 |
| Arena wedge | 30 deg, radius 13 | twelve make the ring |
| Snow drift, 3 variants | 2-4 x 1.4-2 x 0.3-0.6 | |
| Runner / round rug | 1.9 x 2 / 4.2 | folds, torn end |

**Walls and structure**

| Piece | Size |
|---|---|
| Wall 4 and 2 | 4 or 2 x 0.6 x 5 |
| Low broken wall, for the camera side | 4 x 0.6 x 1.1 |
| Niche wall / window wall | 4 x 0.9 x 5 / 4 x 0.6 x 5 with a 1.4 x 3.2 pointed opening |
| Arch | 4 x 0.8 x 5, opening 2.8 x 4.2 |
| Gate grille / leaf | 2.8 x 0.25 x 4.0 / 1.35 x 0.12 x 3.4 |
| Clustered pillar | base 2.4 x 0.9 high, shaft 1.5, total 6.0; split at 1.2 so that the upper part can fade |
| Broken pillar / drum | 2.4 x 2.4 x 1.5-2.6 / 1.3 x 1.1 |
| Stair | 2 or 4 x 3 x 1.5, ten steps |
| Stone / timber railing | 2 x 0.25 x 1.0 / 2 x 0.12 x 1.1 |

**Props**

| Piece | Size |
|---|---|
| Statue, hooded bell-ringer, on plinth | 2.2 x 2.2 x 3.65 |
| Sarcophagus / altar / dais | 2.3 x 1.0 x 1.17 / 2.6 x 1.2 x 1.1 / 5.0 x 3.4 x 0.45 |
| Brazier / caged floor lantern / wall torch | 0.7 x 1.25 / 0.45 x 1.1 / 0.15 x 0.35 x 0.7 |
| Candelabra / candle cluster | 0.6 x 1.6, 7 candles / 0.5 x 0.4 x 0.25, 5-9 candles |
| Fallen chandelier / hanging cage | 1.8 x 0.8 / 0.8 x 1.9 |
| Banner, wall / field | 0.9 x 3.2 / 1.0 on a 5.5 pole, tilted 8-15 deg |
| Urn / crate / barrel | 0.45 x 0.65 / 0.7 cube / 0.6 x 0.9 |
| Rubble s / m / l | 0.8 x 0.6 x 0.3 / 1.6 x 1.2 x 0.55 / 3.0 x 2.2 x 0.9 |
| Headstone / ring cross / grave mound | 0.7 x 0.18 x 1.0 / 0.8 x 0.2 x 1.5 / 1.0 x 2.1 x 0.3 |
| Iron fence / post | 2 x 0.08 x 1.45 / 0.3 x 2.0 |
| Dead tree / stump | 4 x 4 x 5.5 / 0.9 x 0.6 |
| Fallen bell / frozen well / organ pipes | 1.8 x 1.7 / 1.9 x 2.8 / 3.0 x 0.9 x 4.5 |
| Foreground silhouettes | finial 0.5 x 1.6, statue back 1.6 x 1.2 x 2.2, broken cornice 4 x 1 x 1.4; dark, no detail |

**Placement per screen (about 18 x 15 m)**

* 12-18 medium or large props, 25-40 small ones, 3-6 warm lights, 1 cold shaft, 1-3 foreground silhouettes, 1 floor landmark.
* Fighting space at least 9 m across; props go to walls and pillar bases.
* A 5 m wall hides about 4.6 m of floor behind it. Use low or broken walls on the camera side.
* Vary wall directions. Fewer than half of the long walls may share one 10 degree range.
* Tint instances by 12-18 % and share one wetness mask: the cheapest way to a rich floor.
* About 1 in 7 slabs is cracked or chipped (estimate).

## 7. HUD ornament and icons

* Palette: ink `#0b0d0e`, iron `#101615`, iron highlight `#38484f`, cream `#dee5e3`, gold `#b2a98a`, red `#8e1010`, legendary `#d48845`.
* **Left ornament**: a kneeling bell-ringer, head bowed, hands on the rope. **Right ornament**: a chained gate-hound lying in front of a broken post. Cool grey-blue stone, `#0c1214` to `#3a4648`, uneven top outline, each bridging globe and tray.
* Globe frame: a thin iron ring, visible iron about 1.1 vh, coffin-nail studs at 12, 3, 6 and 9 o'clock.
* Rails on banners and toasts: chain links ending in coffin nails, 1-2 vh high, a knot of wax on one side.
* Skill icons: pale figure on a background of 2-3 flat colours, like leaded glass, with our own subjects (bell, nail, chain, candle, hand, wave).
* Ready flash: a ripple ring, as from a struck bell.
* Display face: rough lapidary capitals. No crossed O, no arched M.

## 8. Asset contract

* Metres, Y up, facing +Z, soles at y = 0, root without rotation or scale.
* Sockets: `Socket_RightHand`, `Socket_LeftHand`, `Socket_Chest`, `Socket_Head`, `Socket_Ground`.
* Clip names as in `ANIM_NAMES` (`src/game/core/ids.ts`); every clip has an entry in `anim-events.json`.
* Every file has origin, licence and hash in `public/assets/manifest.json`. No file marked `user-private` ships.
