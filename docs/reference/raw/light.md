# light

All three looks in reference A share one lighting structure: a cold dim ambient, one neutral-to-warm shadow-casting light travelling with the hero, haze that lifts blacks towards the top of the frame, and a dark lower edge. Only the ground level changes between looks (median luminance: snow 82, boss field 48-54, cavern 28). The hero's highlights stay near 134-184 everywhere.

1. NOTHING IS WHITE except VFX. Snow is mid-grey (p50 82, p95 148). Only 0.1-0.5% of pixels exceed 200, and almost none reach 250.
2. SATURATION IS LOW in the world (mean HSV S 0.16 snow, 0.17-0.27 boss, 0.35 cavern). Saturated colour is reserved for danger, loot and fire (S 0.7-0.8).
3. HERO LIGHT: the pool falls to half at about 2.2 hero heights in the cavern and 2.5-3 on snow. Shadows on snow are blue-grey, never black (Y 94-105).
4. BLOOM IS TIGHT AND WEAK. Fitted to a bright portal, three r188 BloomNode wants strength about 0.10 and radius 0. Values of 0.3-0.6 are far too hazy.
5. RECIPE CHECK: I ported the project's installed three r188 ACES and AgX maths to numpy. A flat plane with hemisphere light, hero light, fog, vignette and bottom gradient reproduced the median frames to RMSE 4.7 (snow), 2.0 (boss) and 1.6 (cavern) out of 255. This is a numeric check only; nothing has been rendered in Three.js.

ACES at exposure 1.0 reaches the VFX colours with colour error of 5 or less for all but one yellow highlight (13). Plain AgX misses many by 10-63, so it needs a post saturation of about 1.35.

The crypt zone is a blend I designed: gameplay darkness from A's cavern plus torch colour from B. It is not a direct measurement of one shot.

## Targets

* **mask** HUD mask and luminance definition used for every histogram target: Y = 0.2126R+0.7152G+0.0722B on sRGB 0-255 values. At 1280x720 exclude x340-960,y575-720; x350-490,y495-535; x0-325,y550-695; x940-1280,y0-300; x445-835,y0-55. Keeps 71.1% of pixels px at 1280x720 (high; /private/tmp/claude-501/s/325056873338/scratchpad/ref/work-light/lib.py ; out/std.png)
  method: Rectangles drawn from the temporal standard-deviation image of snow frames. Floating damage numbers and item labels are not masked and slightly lift p99
  accept: Score our screenshots at 1280x720 with the same rectangles, or hide our HUD and use the full frame minus the same rectangles
* **snow-hist** Snowfield luminance histogram, per-frame median [10th..90th percentile of frames]: mean 85 [74..96]; std 34; p1 25 [19..31]; p5 37 [29..45]; p25 62 [50..70]; p50 82 [70..90]; p75 103 [91..119]; p95 148 [130..167]; p99 184 [155..228] sRGB luma 0-255 (high; A t=10-340; fA/*.png, stats.py)
  method: 100 frames, one every 3 s, t=10-280 and 316-340, HUD masked
  accept: Zone (a) courtyard screenshot: mean 74-96, p5 29-45, p25 50-70, p50 70-90, p75 91-119, p95 130-167, p99 155-228. Pixels Y<16 at most 1%, Y>200 at most 2%, Y>128 between 5% and 19%
* **boss-hist** Boss field luminance histogram during the fight: mean 55 [51..60]; std 26; p1 8 [7..10]; p5 17 [16..21]; p25 38 [35..43]; p50 54 [50..57]; p75 68 [63..74]; p95 96 [84..119]; p99 149 [128..177] sRGB luma 0-255 (high; A t=412-508)
  method: 33 frames every 3 s, t=412-508, HUD masked
  accept: Zone (c) arena in combat: mean 45-60, p5 12-21, p25 30-43, p50 42-57, p75 53-74, p95 80-119, p99 120-177, Y<16 at most 10%. The lower bounds are my widening for the darker green-black brief; the measured range is in value
* **boss-calm-hist** Same field with little or no VFX: mean 48 [45..55]; p1 8; p5 16 [14..22]; p25 37 [35..44]; p50 48 [45..55]; p75 59 [53..66]; p95 77 [63..86]; p99 109 [76..139] sRGB luma 0-255 (medium; A t=403,406,409,541-556)
  method: 9 frames, t=403-409 and 541-556, HUD masked
  accept: Arena before the fight: p50 40-55 and p95 60-90. If p95 exceeds 90 with no VFX, the base lighting is too bright
* **cavern-hist** Dark cavern dungeon luminance histogram: mean 31 [25..41]; std 23; p1 3 [2..9]; p5 6 [2..13]; p25 18 [8..23]; p50 28 [20..34]; p75 40 [33..51]; p95 69 [54..96]; p99 114 [81..170] sRGB luma 0-255 (high; A t=601-925. Median fractions: Y<16 20%, Y<32 61%, Y>200 0.14%)
  method: 107 frames every 3 s, t=601-925, menus removed, HUD masked
  accept: This is the readable gameplay floor for a dungeon: p50 must not fall below 20, and at least 35% of pixels must be Y>=32
* **crypt-ref-B** Torch-lit interiors in reference B (trailer footage, no HUD): mean 23 [18..28]; p5 3; p25 7 [5..12]; p50 16 [11..22]; p75 33 [23..39]; p95 63 [44..88]; p99 107 [68..164]; HSV S 0.39 [0.33..0.45] sRGB luma 0-255 (medium; fB, fB2; out/bt.jpg)
  method: 13 frames: t=52,52.5,262,267,327,400,401,404,405,407,408,409,411, logo masked
  accept: Mood reference only. It is about 40% darker at the median than A's playable dungeon, so do not copy its darkness
* **crypt-hist-target** Histogram target for our torch-lit crypt (designed: darkness from A cavern, colour from B): mean 26-42; p5 3-14; p25 14-26; p50 22-34; p75 34-52; p95 58-105; p99 80-170; mean HSV S 0.33-0.46 sRGB luma 0-255 (medium; cryptsim.py forward simulation)
  method: Blend of cavern-hist and crypt-ref-B, checked by a numeric simulation of the recipe (p5 4, p25 18, p50 30, p75 42, p95 60, p99 75, S 0.43 with no hero or VFX)
  accept: Zone (b) screenshot inside all ranges, with 10-30% of pixels Y<16
* **saturation** Mean HSV saturation of the world, all pixels: snow 0.16 [0.13..0.18]; boss fight 0.27 [0.18..0.33]; boss calm 0.17 [0.12..0.21]; cavern 0.35 [0.28..0.41]; camp with loot beams 0.37 HSV S 0-1 (high; stats.py)
  method: Mean of per-pixel S, HUD masked
  accept: (a) 0.12-0.20; (c) 0.12-0.24 calm and 0.18-0.35 in combat; (b) 0.33-0.46
* **hues** Average colour of shadows (below p25), mids (p25-p75) and highlights (above p95): snow #2b3031 / #4b5354 / #b1ab9f (hue 189/188/41). Boss calm #1a1c18 / #30322b / #686455 (96/78/47). Boss fight #201a18 / #3c342d / #9e7e69 (15/28/23). Cavern #060c0b / #141e1d / #666860 (170/173/77). B torch rooms #060504 / #16110c / #6d5c43 (23/31/37) sRGB hex, hue degrees (high; stats.py)
  method: Mean RGB per luminance band per frame, averaged
  accept: Snow shadows and mids hue 175-200, highlights 25-55. Arena calm shadows 75-130. Crypt mids 20-45 with S 0.35-0.55
* **warm-cool-split** Warm centre against cool edges on snow (R minus B): centre +5 [-2..+18], edge -16 [-21..-9] sRGB units (high; A t=10-340. Same split in the median frame: centre #7b7873, edge #3a474a)
  method: Median RGB of ground around the hero against left and right edge strips, per frame
  accept: Zone (a): centre R-B at least 12 units above edge R-B
* **corner-falloff** Brightness of edges and corners relative to ground around the hero (sRGB luma ratio): snow: top-left 0.60, side 0.59-0.60, bottom-right 0.33. Boss calm: 0.84 / 0.64 / 0.17. Cavern: 0.52 / 0.38-0.41 / 0.19 ratio (high; out/med_*.png and per-frame script)
  method: Per-frame medians. Centre box x440-840,y225-445 minus hero; TL 0-192x0-108; sides y280-440; BR x1088-1280,y640-720. This is hero pool, vignette and fog together, not a pure vignette
  accept: (a) TL 0.48-0.80, sides 0.44-0.80, BR 0.23-0.42. (c) TL 0.70-1.0, sides 0.55-0.80, BR 0.13-0.29. (b) TL 0.3-0.9, sides 0.25-0.75, BR 0.08-0.33
* **vignette** Post vignette and darkening behind the action bar, separated from lighting by model fit: vignette strength 0.28-0.30 at the corner; bottom gradient 0.24-0.42 at the lower edge, starting at y = 0.64-0.67 of height (snow, cavern) or 0.79-0.83 (boss) fraction of display value removed (medium; fit.py, out/f1-f3.txt)
  method: Fitted to median frames with multiplier 1 - v*(0.75*nx^2+0.25*ny^2) and 1 - b*smoothstep(y0,1,y). Partly interchangeable with light falloff, so the split is an estimate
  accept: Use v=0.30, b=0.33-0.42. Check against corner-falloff, not alone
* **hero-height** Hero height on screen, the unit HH used here: about 92 px at 720p, 12.8% of screen height; feet near y=345 px (medium; out/hero.jpg; A t=166,175,703,721,745,763)
  method: Read from 2x crops of calm frames, range about 85-95 px
  accept: Use the camera agent's value if it differs; ratios given in HH still hold
* **light-pool** Light pool around the hero on the ground: cavern Y: 50 at 0.8 HH, 42 at 1.8, 33 at 2.8, 25 at 4.2, 19 at 6.8. Snow Y: 125, 118, 102, 88, 69 at the same distances. Half-level radius (linear, above base) 2.2 HH cavern, about 2.2-3 HH snow hero heights and sRGB luma (high; pool.py)
  method: Horizontal profile of the temporal-median frame, hero columns excluded
  accept: Time-averaged ground at 0.8 HH divided by ground at 6.8 HH: 2.2-3.2 in the crypt, 1.6-2.1 on snow, 1.4-1.8 in the arena; no visible hard edge
* **hero-light-shadow** The hero light casts real shadows pointing away from the hero; the hero's own shadow falls mostly towards the camera, length about 1 HH: Shadow on snow #5c6c73 (Y 94-105) beside lit snow #8c8b86-#bfbbb3 (Y 139-187). Lit to shadow ratio 2-4:1 scene-linear, up to 8:1 in one sample. Light tint about #ffe8c8, shadow tint about #cbf0ff sRGB hex, ratio (medium; out/sh2.jpg; A t=55,127,148,172)
  method: Patch medians at t=148,127,55, inverted through three.js AgX. Direction judged by eye in 6 frames and it varies
  accept: On snow the shadow core stays Y 85-110 and bluer than lit snow by at least 10 units of R-B; never black
* **hero-contrast** Hero body against ground ring at 1.0-1.8 HH: hero p90 Y 184 snow, 134 boss fight, 161 boss calm, 176 cavern. Linear hero p90 to ground median 2.5:1 snow, 4.7:1 fight, 8.7:1 calm, 12.6:1 cavern. Hero p10 is 48-64 in all looks. Median body on snow is 0.81x the ground (dark figure, bright edges) sRGB luma and linear ratio (medium; 100/33/9/107 frames)
  method: Fixed ellipse 48x84 px at (640,300) against an elliptical ring, all frames. VFX over the hero are included
  accept: Hero p90 Y 130-210 in every zone. Linear hero p90 to ground at least 2 on snow, 4 in the arena, 6 in the crypt
* **fog-colour** Haze colour over empty depth and at the top of the frame: snow #2e3738 to #465050 (Y 53-78); boss field #393c33 (Y 59); cavern #152222 (Y 31) to #293735 in lit mist (Y 52) sRGB hex on screen (high; out/k.jpg)
  method: Mean of clean patches: t=178,43,10,406,763,907,691,898
  accept: Void or chasm pixels land within 12 units of these colours; never pure black in the upper half
* **fog-contrast-drop** Loss of contrast from hero row to top of frame: Fine detail contrast (high-pass RMS / mean): snow 0.110 to 0.053, boss calm 0.102 to 0.054, cavern 0.184 to 0.114, so the top keeps 48-62%. Darkest pixels rise: snow 41 to 59, boss 24 to 52, cavern 11 to 20 from lower to top rows ratio, sRGB luma (medium; high-pass script)
  method: 6 px Gaussian high-pass on the left 440 px, 80 px rows, median over frames. Smaller texture scale at distance contributes too
  accept: Top 80 px row: detail contrast 0.45-0.65 of the hero row. Darkest 1-12% at top: Y 50-65 snow, 38-55 arena, 14-26 dungeon
* **telegraph-circle** Red ground danger circle on snow: ground #46565c, fill #7c5758 to #865859 (hue 0, S 0.30-0.35, only about 15% brighter than ground), moving inner band #a4605f, rim core #fe9b5f Y 172, rim peak #ffae69, red fringe #98584e sRGB hex (high; out/tel.jpg; fT2/t0069.00.png)
  method: Radial colour profile at t=69.0 and 69.2, unobstructed right side of the ellipse
  accept: Fill raises R by 45-75 and changes G and B by less than 12; ground texture still visible; rim Y 150-190, width about 6-12% of radius
* **telegraph-opacity** Opacity of the red fill over ground: 0.36-0.40 normal blend with about #dc4a40 (0.30 if the fill is #ff4030) alpha (medium; t=69.0)
  method: Least-squares blend of one ground and fill colour pair. The fill colour itself is assumed, so alpha is derived
  accept: Start at #dc4a40 alpha 0.38, pulse to 0.55 on the inner band, then match telegraph-circle colours. In dark zones add the bright rim, since fill alone is weak
* **boss-lava** Boss ground fire: lava pool, crescent and fire ring: pool: dark #321515, mid #6d221a, top 10% #d94628, top 1% #f26b3f. Crescent: mid #e75636, top 10% #ff9346. Fire ring: mid #db692f, top 10% #febd3f, top 1% #ffd549. Ground beside: #2a2824 to #393a34 sRGB hex (high; out/vfx.jpg)
  method: Percentile bands inside each shape at t=445, 459.5, 508.5
  accept: Lethal fire: mid S at least 0.70 and hue 5-25; hottest 10% Y 95-200; at least 2x the luma of ground beside it
* **vfx-palette** Other emissive effects: nova flash #f7f1dc core, up to #fffcea (Y 251), rim #f8d5b2; hero gold ring #a18a7b mid, sparks #ffeedc; holy bolt #a7bbc9 mid, core #e4f9fe; red orbs #e23c32 to #ff634e; poison #968346 to #fff658; meteor #ea9744 to #f7d865 sRGB hex (medium; fA frames at the listed times)
  method: Percentile bands inside colour-selected regions, one frame each: t=142,490,715,100,445,640,319
  accept: Player effects S under 0.30, enemy danger S over 0.65; only flashes and cores above Y 235
* **loot-beam-colour** Orange loot beam colour: core near base #fdcb8c to #e69c6e (Y 174-213); at mid height #a6735d to #f2b799; glow 8 px out #8a5439 to #49392d; ground glow #8e5231 to #743e1d fading over about 40 px sRGB hex (high; beam.py, b2.py; out/beams.png)
  method: Perpendicular profiles on 5 beams at t=363,379,382,545,548
  accept: Core Y 170-215 in the lowest third, hue 18-35; fades to background by the tip with no hard top
* **loot-beam-size** Loot beam size: visible height 1.4-3.3 HH, typical 2.5 HH (18-41% of screen height, typical 33%). Core width at half maximum 4-7 px (0.6-1.0% of height), 7-14 px at the base. Glow width at 10% is 20-40 px in the lower half and 10-20 px above HH and px at 720p (high; t=363,379,382,545,548)
  method: Manual end points on 5 beams, widths from profiles. Beams lean outward from perspective
  accept: Beam 2.2-3.2 HH tall, core 0.6-1.0% of screen height, glow 3-5%
* **loot-spawn-flash** Flash at the base when loot lands: core #fff3c6, half brightness by about 30 px (0.33 HH), gone by about 90 px (1 HH) px at 720p (medium; t=363.0)
  method: Radial profile, one frame
  accept: Core Y above 230, radius 0.3-0.4 HH
* **enemy-bars** Enemy health bars: 42 x 5-6 px including a 1 px near-black border; fill #7a2929 (range #6d2318 to #a53020), Y 55-65, S 0.65-0.8; empty part near black. Boss bar fill #670a16 Y 31, empty #090a1c px at 720p, sRGB hex (high; out/bars.png)
  method: Pixel dump at t=55 and 5 zoomed bars
  accept: Bars are flat, unlit and unbloomed; fill Y 50-80; border makes them readable on both Y 120 snow and Y 28 dungeon
* **bloom-halo** Glow outside bright cores: luma falls to 50% at 4-12 px, 10% at 10-32 px (typical 24 px), 5% at about 30 px, 2% at about 46 px. That is 0.6-1.7%, 3.3%, 4.2% and 6.4% of screen height px at 720p (medium; bloom.py; out/bl2.png)
  method: Display-linear profile outward from a portal rim (5 angles, t=391) and a ring (4 angles, t=772). Includes the sprite's own soft edge, so true bloom is no larger
  accept: Around a white core on dark ground: +8 px Y 95-135, +24 px Y 55-80, +48 px Y 35-55, +100 px within 6 of background
* **bloom-params** three r188 BloomNode settings that reproduce the halo: strength 0.10 (range 0.08-0.15), radius 0, core emissive about 4 linear. RMSE 4.2/255 at a 1080p buffer with ACES. Strength 0.4 at radius 0.25 gives RMSE 70 BloomNode arguments (medium; sim2.py)
  method: Numpy port of BloomNode mips, kernels and factors, grid search against the portal profile
  accept: Snow without VFX looks identical with bloom on or off (difference at most 2/255)
* **torch-core** Torch and fire colour in interiors: flame core #fce4a7 to #fde7a2 (Y 230-250), edge #965e2e; wall next to torch #80532d (hue 27, S 0.65); floor #2e231a to #533721; A camp brazier core #fedd99, ground 0.5-1 HH away #5a3e2a to #4b372a sRGB hex (high; B t=52,262,327,401,405; A t=391)
  method: Radial medians around 6 fires in B and 1 in A
  accept: Crypt flame Y 225-250; lit stone within 1 m of a torch Y 75-130, hue 22-32, S 0.45-0.70
* **cool-shaft** Pale light shaft contrasting with torches in the cathedral crypt: bright floor #787a52 (Y 119), mid floor #2f3628, lit air #495135, dark floor #0e110c sRGB hex (medium; B t=408)
  method: Patch means, one frame
  accept: One pale shaft per large crypt room; floor in the shaft Y 90-130 and at least 2x the torch-lit floor
* **recipe-check-snow** Zone (a) recipe numeric check: simulated p5 31, p25 65, p50 83, p75 101, p95 128, p99 147, S 0.14 sRGB luma 0-255 (medium; cryptsim.py, crypt2.py)
  method: Flat-plane numpy simulation with r188 ACES. No hero, props or VFX, which is why p95 and p99 are low
  accept: First in-engine empty courtyard: p50 75-90, p95 120-145 before VFX
* **recipe-check-arena** Zone (c) recipe numeric check: simulated mean 47, p5 19, p25 39, p50 50, p75 58, p95 67, S 0.18. Darker variant (fog #3f4639, hemisphere 0.40): p50 37, p95 54 sRGB luma 0-255 (medium; crypt2.py)
  method: Same simulation
  accept: Empty arena p50 42-55; use the darker variant only for corners, not the whole arena

## Notes

SCOPE AND CAVEATS
- Suggested B times are not all torch-lit gameplay: 75-77 is a recording booth, 79-81 a character shot, 83-85 title cards, 217 a painting, 252 a character render, 222 an outdoor fire fight with an overlay. I used 52, 262, 267, 327, 400-405 and 407-411 instead. B is edited trailer footage and may carry an added vignette.
- Both videos are compressed 8-bit BT.709. Values below about Y 6 are unreliable.
- Recipe intensities assume 1 unit = 1 m, hero 1.8 m, camera pitch 52 deg, vertical FOV 35 deg, distance 13.8 m. Those camera values are my assumption. With another camera, keep colours and ratios and rescale fog distances.
- Linear albedo assumed: snow 0.55, crypt stone 0.17, arena dirt 0.14. If textures are brighter, lower the textures, not the lights.

TONE MAPPING
- Use ACESFilmicToneMapping, exposure 1.0, no saturation boost.
- Alternative: AgX, exposure 1.0, then display saturation x1.35. Its fitted lights are different (listed below). AgX rolls highlights off more softly but misses yellow-orange fire by 24-33 units even with the boost.
- Neutral linear to sRGB, ACES: 0.02=21, 0.05=50, 0.10=86, 0.18=127, 0.30=165, 1.0=226.

ZONE (a) SNOW COURTYARD, DUSK (ACES)
- HemisphereLight sky #c2f1ff, total ambient 0.46. If you add a dusk DirectionalLight for shape (#a9c4dc, about 0.12, low angle), take that amount off the hemisphere. The directional split is my suggestion, not measured.
- Hero light #ffd5b6, 13 cd, decay 2, 3.7 m up, about 0.9 m behind the hero (away from camera), range about 20 m.
- Fog linear (0.207, 0.264, 0.278) = #7d8c90, factor 1-exp(-0.034*max(0, viewZ-10.8)): about 10% at the hero, 21% at the top edge.
- Chasms and low ground: extra height mist landing at #2e3738 to #465050 on screen.
- Vignette 0.30, bottom gradient 0.33 from y 0.64.
- AgX set: hemisphere #beeeff 0.26; hero #ffe6d0 11.7 cd at 3.2 m; fog #85989c, 0.025 from 10.1 m; bottom gradient 0.32.

ZONE (b) TORCH-LIT CRYPT (ACES, designed blend)
- Hemisphere #a8c8c6 0.30-0.34. Hero light #ffe8d0 10 cd at 3.6 m, 0.9 m behind.
- Torches: PointLight #ffb070, 11-14 cd, decay 2, range 9 m, about 2.4 m up, 4-6 in view. #ff9a48 pushed frame saturation to 0.66-0.72, far above the 0.39 reference. Flicker about +/-12% is an estimate; I did not measure it.
- One pale shaft per large room: SpotLight about #d5d8a8, plus a faint additive cone landing near #495135.
- Fog #2c3634, 0.05 from 11.5 m. Vignette 0.30, bottom gradient 0.40 from y 0.66.

ZONE (c) DARK GREEN-BLACK BOSS ARENA (ACES)
- Hemisphere #dffff0 0.42-0.45. Hero light #fff0d4 8.4 cd at 2.6 m, 0.4 m behind.
- Fog is the main actor: #4a4e42 to #525449, 0.20-0.22 from 11 m, about 45% at the hero and 76% at the top edge in the fit. It carries the green; keep ground texture nearly neutral.
- Vignette 0.28, bottom gradient 0.42 from y 0.79.
- Boss fire should throw red-orange light on the ground (#ff5a38). In the fight, shadow hue moves from green (96) to red-brown (15), and that shift signals danger.
- AgX set: hemisphere #e2fcff 0.20; hero #fff3e3 5.5 cd at 2.5 m; fog #42453d, 0.214 from 11 m; bottom gradient 0.24 from 0.83.
- Pure cavern look, if wanted (ACES): hemisphere #a4fff2 0.32, hero #fbfffd 11.1 cd at 3.7 m, fog #526162 0.042 from 12.4 m, albedo 0.15.

HERO LIGHT IMPLEMENTATION
- A shadow-casting SpotLight from above and behind is cheaper than a point-light cube shadow and gives the same pool; use a wide soft penumbra.
- Shadow direction varied between frames, probably from skill lights, so treat 'behind' as the default rather than exact.
- In the cavern a wet-ground glint sits about 0.9 HH below the feet on screen. Low-roughness patches in the crypt floor reproduce it.
- Add rim or emissive on hero shoulders and weapon so hero p90 reaches Y 130-210 in every zone. Bright flashes also cast real shadows (t=46), so give big novas a brief light.

FOG IN THREE
- densityFogFactor is squared-exponential from the camera, so it does not match these numbers. Write a small TSL factor: oneMinus(exp(-rho * max(0, viewZ - start))). Fog is applied before tone mapping, so its colour is scene-linear.

BLOOM
- The project notes say bloom reads only the emissive MRT. Keep that: threshold 0, strength 0.10, radius 0. If bloom reads the full colour buffer, use threshold about 1.0.
- BloomNode kernels are fixed in texels, so the halo shrinks as a share of the screen at higher resolution. Tune at the shipping resolution, or adjust setResolutionScale.
- For large soft glows (portal, loot base, torches) use additive halo sprites, not stronger bloom.

EMISSIVE VALUES (scene-linear RGB, ACES exposure 1, computed on-screen result)
- Lava mid (0.16, 0.033, 0.021) = #6d221a; hot (0.61, 0.062, 0.024) = #d94628; brightest (0.94, 0.10, 0.042) = #f26b3f.
- Fire ring or crescent (1.45, 0.24, 0.03) = #fda449; golden (1.6, 0.36, 0.01) = #fcbb48.
- Telegraph rim (1.42, 0.20, 0.07) = #fe9b5f. Beam core (1.6, 0.34, 0.12) = #fbb87e; beam glow about (0.22, 0.094, 0.052) = #8a5439.
- Torch flame (2.6, 0.95, 0.16) = #fce3a7. Red orb (1.06, 0.061, 0.049) = #fa5844. Nova core (5, 3.2, 1.6) = #fcf8f1; nova rim (1.9, 0.8, 0.42) = #f5ddc4. Holy core (2.2, 3.2, 3.8) = #f4f8f9.

READABILITY RULES SEEN IN THE FOOTAGE
- On snow, enemies read as dark shapes on a Y 100-140 pool. In the dungeon they read through bars, red eyes or orbs, and pale rims. I did not measure enemy contrast separately.
- Danger is saturated red-orange, player power is near-white gold, loot is thin orange verticals. Keep those three families apart.

NOT MEASURED: torch flicker, exposure changes over time, enemy silhouette contrast, a pure vignette isolated from lighting, and any in-engine render of these recipes.

WORK FILES: scripts, frames and crops are in /private/tmp/claude-501/s/325056873338/scratchpad/ref/work-light/ (about 424 MB). Useful to reuse: lib.py (mask, luma, HSV), stats.py (histogram report), tm.py (r188 AgX/ACES port), fit.py (light and fog fit), sim2.py (bloom fit), cryptsim.py and crypt2.py (recipe checks; crypt2.py stops with an error at its last preview-image line, after the numbers print).
