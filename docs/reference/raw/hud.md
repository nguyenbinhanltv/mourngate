# hud

I measured the full HUD of reference A at native 1280x720, using 3x crops with pixel rulers, a median and deviation image over 173 keyframes, and 15-60 fps strips for behaviour.

**Layout**
- Everything is anchored in vh from the screen centre line. The bottom bar is symmetric about x=640 to within 1 px.
- Two 12.3vh glass globes sit at +/-32.4vh from centre, with their centres 8.1vh above the bottom edge.
- Six 5.1vh skill slots run at a 5.83vh pitch between them, each with its own key cap underneath.
- An XP strip 0.7vh tall sits on top of the slot rail, with a level diamond on its left end. The buff row sits above that.
- Horned and hooded stone statues of 8.6 x 7.2vh fill the gap between each globe and the slot rail.

**Behaviour**
- **Cooldown:** the slot turns into a flat brown plate. A near-black wedge with a dimmed icon opens clockwise from 12 o'clock, with a whole-second number in the centre. When ready, a cream 'cracked glass' flash plays for about 0.7 s.
- **Charges:** the count sits bottom-right. While at least one charge is left, the icon stays lit and a white clock hand rotates over it.
- **Health loss:** the red level drops within 1-2 frames. An olive band fills the lost part up to the old level and stays until health refills, in steps of roughly 10% once per second. What the olive band means is my inference.
- **Resource loss:** instant, with a flat bright liquid line and no trailing band.
- **Enemy bars:** a dark red tail that collapses in 0.1 s or less.

**Style**
- Body text is a plain transitional serif with a cap height of 1.4vh. Titles are inscriptional capitals. Zone names and tooltip titles use a rune-like all-caps display face.
- The palette is near-black iron (#0b0d0e to #1e2221), blood red for active states, cream text (#dee5e3) and gold numbers.

**Not measured**
- There is no low-health warning state to copy, because health never fell below about 56% in gameplay.
- I did not find a chat fade-out time.

## Targets

* **hud-anchor** HUD scaling and anchoring rule: All HUD sizes in vh. Bottom bar centred on x=50%. Globe centres at 406 and 872.3 px, midpoint 639.2; slot row midpoint 640.5 px at 1280x720 (high; f/med_all.png, c/medbar.png)
  method: Edge profiles on the median image of 173 keyframes
  accept: In a 1280x720 screenshot the midpoint of the two globe centres is 640 +/-3 px. At 1920x1080 every element scales by 1.5 +/-2%
* **globe-health-geom** Health globe (left) glass size and position: centre x 31.7%W (-32.5vh from centre line), y 91.8%H (8.1vh above bottom); glass diameter 12.3vh (88-89 px); iron ring outer diameter about 14.6vh (105 px) vh (high for glass, medium for iron outer edge; c/bar.png, c/medbar.png)
  method: Row profile y=665 and column profile x=407 on the median image; the iron outer edge is soft, so +/-3 px
  accept: Fitted glass circle diameter 85-92 px and centre within 4 px of (406,661) at 1280x720
* **globe-resource-geom** Resource globe (right): centre x 68.1%W (+32.3vh), y 91.9%H; glass diameter 12.2vh (88 px); same iron ring but no red inner ring vh (high; c/barR.png)
  method: Row y=665 and column x=872 profiles
  accept: Fitted glass circle diameter 85-92 px and centre within 4 px of (872,662)
* **globe-health-look** Health globe colour and shading: lit upper right #951a24 to #a6212a, middle #7f141a to #460508, bottom and lower left #120001. White glint about 4 px at 62%x/22%y of the glass. Broken red ring (barrier-style) diameter 13.6vh, 0.4vh thick, #80171a, just outside the glass RGB hex (high; c/bar.png)
  method: Pixel percentiles, t=660 and median image
  accept: Mean of the globe top third is within 20 per channel of #7a141c, the bottom third is darker than #300008, and one glint pixel cluster is above 200 luminance
* **globe-resource-look** Resource globe colour: brushed bronze/sand: bright #b28c68, body #86603a to #502f14, rim #452a12; fine grain texture drifts slowly. The hue is the reference class's resource; pick our own per class RGB hex (high; c/barR.png, s/res413.png)
  method: Pixel percentiles, t=660
  accept: Fill shows visible grain (local std 8 or more in 8-bit luminance) and moves between frames 0.5 s apart
* **globe-liquid-line** Liquid level line in globes: Flat horizontal cut, no wave visible at this resolution. Bright line 2 px (0.28vh) at the surface: health #a24b45, resource pale gold. The empty part shows dark glass #0b1014 and keeps the glint vh / hex (high; s/res843.png, s/hp444.png)
  method: Column samples at t=445, strips at t=413 and t=842
  accept: At 50% fill there is a horizontal edge within 1.5 px of straight, with a surface line at least 30 luminance brighter than the fill below it
* **globe-health-loss** Health loss and trailing band: Red level drops 620 to 656 px (about 40% of the glass) within 1-2 frames. The lost part fills at once with olive (#464209, darker #1b1500 at its top) and a cream top line #524c3e at the old level. The olive top stays put for 4-6 s while red refills in steps of 8-10 px (about 10%) once per second (658, 648, 640, 632, 623) s / px (high for the visuals, low for what the olive band means; s/hp444.png, s/hp504.png)
  method: 60 fps column tracking 444.35-444.85, 5 fps tracking 504.8-510.8 and 471-475
  accept: On a 40% hit the red level reaches its new value within 50 ms, and a band of a different hue stays between new and old level for at least 1 s
* **globe-resource-spend** Resource spend animation: Steps of 17 px (about 19%) then 7 px completed within 2-3 frames each; no trailing band, no number shown on the globe ms (high; s/res413.png)
  method: 60 fps column tracking 413.5-414.0
  accept: Resource level settles within 60 ms of a cast, with no ghost segment
* **slots-geom** Skill slots: 6 slots, icon frame 37 x 36 px = 5.14 x 5.0vh, pitch 42.0 px = 5.83vh, gap 5 px. Centres at -14.6, -8.75, -2.9, +2.9, +8.75, +14.6vh from centre; centre y 93.1%H (bottom edge 4.45vh above screen bottom) vh (high; c/medbar.png, geo.py output)
  method: Vertical edge peaks at x=517,559,601,643,685,727 on the median image
  accept: Detected left edges of the 6 slot frames have mean spacing 42 +/-0.7 px, and slot height is 35-38 px
* **slots-look** Slot frames and iron tray: Icon frame 1.5-2 px bevelled metal tinted by skill family: teal #628281 to #709191, cream #867664 to #a09480, gold #7d603a to #9a8a57. Tray is dark iron #0c1516 to #1a2425 with a highlight line #38484f along the top (y 642) and a small stepped tab over each slot. Icons are flat stained-glass style: pale figure on a 2-3 colour ray background RGB hex (high; c/bar.png, c/barR.png)
  method: Median image rows and columns, 3x crops
  accept: Tray pixels between slots have luminance below 45, and frame pixels are at least 60 brighter than the tray
* **keycaps** Key caps under slots and beside round buttons: 14 x 15 px (1.95 x 2.1vh), radius about 0.28vh, face #87857f lighter at the edge, glyph near-black #1f1b15 bold serif, cap height about 1.25vh. Centre y 97.9%H directly under each slot. Wide caps (3 letters) 28 x 16 px = 3.9 x 2.2vh. Mouse buttons use a small mouse icon with the pressed side in yellow vh (high; c/bar.png, c/barR.png)
  method: 3x crops, column profile
  accept: Key cap centres align with slot centres within 1.5 px, and glyph contrast ratio is at least 4.5
* **cooldown** Cooldown display: Radial plus number, not a plain dim. At cast: a flat brown plate #3f2d23 covers the icon and the frame dims. A near-black wedge (#151615, icon at about 25% brightness) grows clockwise from 12 o'clock as time passes. Whole seconds in the centre, rounded up, cap height 1.4vh (font-size about 2.0vh), cream #c8b89a turning yellower near the end behaviour (high (number colour shift: medium); s/cdW.png, s/cdE.png, s/cdWs.png)
  method: 5, 10 and 30 fps strips at t=37.5, 64.3, 70.9, 846.6
  accept: At 50% of the cooldown the right half of the slot is darker than the left half, the centre number equals ceil(remaining), and mean slot luminance is 0.3-0.45 of the ready state
* **cooldown-ready** Ready flash: Icon returns to full colour at 0 ms. From about 100 ms a cracked-glass web (about 10 shards, dark cracks, cream #ecd3a0 fill) appears, peaks 170-400 ms, fades out by about 700 ms ms (high; s/cdWe.png, s/cdW.png)
  method: 30 fps strip 70.9-71.9 and 5 fps strip to 72.2
  accept: A slot luminance spike of 1.3x or more over the ready level occurs 100-400 ms after the cooldown ends and is gone by 800 ms
* **charges** Charge skills: White count bottom-right inside the icon, cap height 1.25vh, #acc5cd to #e5e2e0 with dark edge. With 1 or more charges while recharging: icon stays lit and a white tapered hand (about 14 px long) rotates clockwise from 12. With 0 charges: full cooldown display plus '0' behaviour (high; s/cdR.png, s/dash.png)
  method: 10 fps strip t=235.9-241.9, dash button t=413.4
  accept: With one of two charges used, the icon keeps at least 85% of its ready luminance and shows a rotating bright line
* **slots-disabled** Skills not usable (safe area): All icons fully desaturated and darkened, about 0.55 of normal brightness; key caps, charge count and XP bar unchanged behaviour (high; s/inact.png)
  method: Slot time series t=386-400, strip
  accept: In town, slot saturation is below 0.08 and luminance is 0.45-0.65 of the combat state
* **xp-bar** XP strip: x -15.8 to +17.4vh, fill height 0.7vh (5 px), centre y 88.7%H, sits directly on the slot tray. Fill #15466a to #1c5a88, bright 3 px leading cap #386d97 to #7db4d8, empty #010a0a, top edge line #263a43. Right end has a small thorn finial vh (high; c/buffs.png)
  method: Column profile, 3x crop t=100
  accept: Blue strip 4-7 px tall at y 635-642, with a leading cap at least 40 luminance brighter than the fill
* **level-diamond** Level number diamond: 28 x 28 px (3.9vh) rotated square, centre -17.7vh, y 88.1%H, fill #1e334a to #274b6c with bevel, number #99bed6 cap height 0.9vh, sans-like lining digits vh (high; c/buffs.png)
  method: 3x crop
  accept: Diamond bounding box 26-30 px, overlapping the left end of the XP strip
* **buff-row** Buff and effect icons: 26 px squares (3.6vh), pitch 29 px (4.03vh), left edge -17.4vh, centre y 83.2%H, growing right. 1.5 px frame: green #307d21 for buffs, purple #5e0b67 to #8a1a9a for special effects. Black tile with cream glyph, small triangle mark at bottom centre, white stack count bottom-right. Remaining time shown as an orange-brown wipe over the tile vh (high (wipe direction: medium); c/buffs.png)
  method: 3x crops t=45,100,720
  accept: With 5 buffs, frame left edges are spaced 29 +/-1 px and the row stays above the XP strip with a 20-28 px gap
* **round-buttons** Four round buttons on the globes: diameter 31 px (4.3vh). Potion (-26.9vh, 84.6%H) with 'n/n' text under it, mount (-25.8vh, 96.4%H), dash (+26.7vh, 84.6%H) with charge count, portal (+25.4vh, 96.4%H). Dark disc #1a2425, thin spiked iron rim, cream icon #c9c4a8; grey icon when unavailable. Key cap on the inner side of each vh (high; c/bar.png, c/barR.png)
  method: 3x crops t=100,660
  accept: Each disc overlaps the globe ring by 10-30% of its own diameter, and its centre is within 4 px of target
* **statues** Ornament between globes and slots: Two dark stone figures, each about 62 x 52 px (8.6 x 7.2vh), y 88.5-95.8%H, x -25.7 to -17.1vh and +17.4 to +25.5vh. Value range #0c1214 to #3a4648, no saturated colour vh (high for size, edges are soft (+/-4 px); c/medbar.png)
  method: 3x crops
  accept: Ornament mean luminance 20-50, saturation below 0.2, no part taller than the XP strip line
* **bar-gained-text** Short proc text over the XP strip: Centred on x=50%, y 88.2%H, cap height 1.4vh, #c5cbce, no plate, drawn over the XP strip vh (high; c/rec.png, c/sub.png)
  method: 3x crop t=603,420
  accept: Text centre within 4 px of 640 and between y 628 and 642
* **boss-bar** Boss bar: Fill 330 x 9 px = 45.8 x 1.3vh, x 37.2-63.0%W, y 27-36 px (3.75-5.0%H). Backplate about 328 px wide, y 6-24 px, near-black with soft faded sides. Ornament rail on top 350 px wide at y 0-6; lower rail with spiked ends 379 px wide (52.6vh) at y 40-48; skull boss 16 x 19 px at centre, y 40-59 vh (high; c/boss.png)
  method: Row and column profiles t=420,480; 3x crop
  accept: Fill width 325-335 px centred on 640 +/-2, fill height 8-10 px, whole block ends above y=62
* **boss-bar-look** Boss bar colours and text: Fill #d20615 top to #8b090f bottom, empty #000004. Normal state has a purple glow line along the frame (#292739). Name: inscriptional capitals, cap height 1.15vh, letter spacing about 0.08em, #b7b3b1, centre y 15 px. Four triangles at 20/40/60/80%: red pointing down until passed, then grey #4b4b48 pointing up RGB hex (high; c/boss.png, s/bossmid.png)
  method: Pixel samples
  accept: Threshold marks lie at 542, 608, 674, 740 px +/-2 and change colour when the fill passes them
* **boss-stagger** Boss stagger strip: 3 px (0.42vh) line at y 42-45 px, grows from the centre outward to both sides, cream #5e594f to #8b867a. When full it turns cyan #588f90 to #93b3bf and the skull lights up. A second state (boss resistant) turns the red fill crimson #a71a42 and the empty part cloudy purple #211641 to #564979 vh / hex (high; s/bossmid.png, c/boss.png)
  method: 2 fps strip 442-463, frames 460 and 480
  accept: Stagger strip is symmetric about x=640 within 3 px, with a hue change at 100%
* **boss-timing** Boss bar appear, drain and exit: Appears within one sample (0.17 s) without a slide. Drained from 68% to 0% in about 94 s, visibly continuous. On death it disappears within about 0.5 s with a curved warp and fade s (medium for exit, high for drain; s/bossin.png, s/bossout.png, boss.npy)
  method: 30 fps fill tracking 408-510, 6 and 4 fps strips
  accept: Boss bar fully visible within 200 ms of engagement and gone within 600 ms of death
* **elite-bar** Top-centre target bar (normal and elite): Box 220 x 14 px = 30.6 x 1.95vh, x 530-750, y 24-38 (3.3-5.3%H); fill 213 x 7 px. Black box, 1 px grey line #343534, fill #a3041a to #5a0010 with slow brighter patches. Name above: serif, cap height 1.2vh, centre y 14.5 px; white #d6dcdb normal, yellow #cadb83 rare, grey-gold for named. Affix row below at y 46 px: 14 px round icons plus text #cad6db vh (high; c/elite.png)
  method: Profiles t=627, crops t=21,87
  accept: Box width 216-224 px centred on 640, fill height 6-8 px, name directly above with 5-8 px gap
* **enemy-bar-loss** Damage trail on enemy bars: Bright red edge drops in 1 frame; a darker red tail of 2-14 px (1-7% of the bar) collapses in 50-100 ms ms (high; lag.py output, s/el20.png, s/el147.png)
  method: 60 fps tracking 20.98-21.3 and 150.4-150.58
  accept: After a hit the fill reaches its new value in 1 frame, and any trail is gone within 120 ms
* **world-bars** Bars above enemies in the world: Common: 42 x 6 px (5.8 x 0.8vh), black edge, fill #7d2614 to #c8301c. Elite leader: 135 x 13 px (18.8 x 1.8vh) in an iron frame, name and subtitle above (cap 1.25vh), 18 px affix discs below at 20 px pitch vh (high; c/elite.png, c/world.png, c/ban.png)
  method: Profile t=87, crop t=150.6
  accept: Common bar width 40-44 px and at least 3x narrower than an elite bar
* **minimap** Minimap: 191 x 140 px = 26.5 x 19.4vh (14.9%W x 19.4%H), right margin 2.4vh, top 4.4vh. Rectangle, thin uneven dark-brown edge, no heavy frame. Dungeon: ground #1b1913, walked area #3a342e, about 85-90% opaque. Overworld: parchment #6b6353 to #cbbfae. Player arrow is a white chevron, about 14 px, at map centre vh (high (opacity: low, estimate); c/tr.png, c/tr2.png)
  method: Profiles y=100 and x=1150 at t=660, crops
  accept: Map rectangle 188-194 x 137-143 px, with its right edge at 1263 +/-3
* **zone-line** Zone name and clock line above minimap: cap height 9-10 px (font-size about 1.95vh), y 9-18 px. Zone name #dee5e3 right-aligned at x=1206, map key cap 11 px, then clock #b2b3ae right-aligned at x=1274 vh (high; c/pTop.png)
  method: Text bounding boxes t=673
  accept: Single line fully above the minimap, cap height 8-11 px
* **tier-row** Difficulty row under minimap: 24 px tall (3.3vh) at y 188-212, hairlines above and below fading out to the left, text #a7a7a3 cap 1.3vh right-aligned at x=1241, 26 x 24 px red emblem (#c10c15) at centre x=1261 vh (high; c/pMid.png)
  method: Crop and bounding box t=673
  accept: Row centre y 200 +/-3 px, emblem is the only saturated red in the top-right area
* **objective-tracker** Objective tracker: Right-aligned at x=1247 (4.6vh from the right edge), icons in a column centred at x=1261. Title bold serif #fbffff font-size about 2.2vh at y 231; objectives #aeb0aa font-size about 2.0vh; first row y 253, row pitch 21 px (2.9vh); wrapped lines 16.7 px (2.3vh). Remaining number in green #6dce6a. Divider 1 px, 194 px wide, at y 290. No background plate vh (high; c/pMid.png, c/evt.png)
  method: Bounding boxes and crops t=673,775
  accept: All tracker text shares one right edge within 1 px, block width at most 32vh, title contrast higher than objective
* **event-timer** Timed event bar in tracker: 168 x 17 px (23.3 x 2.4vh), x 1080-1248, y centre 46.3%H; fill #730006 with orange leading edge and glow, m:ss centred in white cap 1.25vh, hourglass icon left; completed bonus gets a green tick vh (high; c/evt.png)
  method: Crop t=846.5
  accept: Bar 165-171 px wide with centred m:ss that updates every second
* **toast** Completion toast (left): Whole toast x 122-447 px (9.5-34.9%W), 325 px = 45vh wide. Medallion diameter 56 px (7.8vh) centred at 11.7%W, 54.1%H (17 px lower in the quest variant). Red band y 367-410 (6vh) #5c1b1c to #7a1a1c fading out to the right; thorny iron rail on top; black panel #171b1c at about 80% down to y 498; red swallowtail ribbon 38 x 42 px under the medallion vh (high (panel opacity: low); c/toast.png, c/qc.png)
  method: Crops t=75 and t=363
  accept: Toast left edge at 9-10%W, medallion centre at 53-57%H, never overlapping the centre 20% of the screen
* **toast-type** Toast text: Kicker: display caps, cap 1.15vh, letter spacing about 0.12em, #eec1bb. Title: inscriptional caps, cap 1.67vh (font-size about 2.35vh), spacing about 0.04em, #ffdcd8. Reward lines: serif cap 1.4vh, XP #8c8884, gold #bec0a8, line pitch 20 px vh (high; c/toast.png)
  method: Bounding boxes t=75
  accept: Title cap height 11-13 px and at least 1.4x the kicker cap height
* **toast-timing** Toast build-up and life: 0.0 s medallion, 0.5 s panel and ribbon, 1.0 s red band and rail, 1.5 s kicker, 2.0 s title and progress bar, 2.5 s rewards, hold to about 5.0 s, fade about 0.5 s; total 5.5-6.0 s s (medium; s/toast68.png)
  method: 2 fps strip from 68 s, so +/-0.25 s
  accept: Total life 5.5-6.0 s, title readable by 2.0 s, elements appear in this order
* **zone-reveal** Zone name reveal: Centred, y 55.5%H, cap height 1.4vh (10 px), letter spacing about 0.14em, #c0c0be on a dark plate about 24 px tall (alpha about 0.5) that fades at both ends, hairline above and below. Small and quiet, below the hero. Fade in 0.25 s, hold 2.6 s, fade out 0.9 s, total 3.75 s vh / s (high (plate alpha: low); c/zr.png, s/zonef.png)
  method: 8 fps strip 24.6-29.1, 4x crops
  accept: Text centre y 395-404 px, cap height 9-11 px, visible 3.5-4.0 s in total
* **top-banner** Top-centre event message: Iron rail 356 px (49vh) at y 82, dark plate below to y 128 fading at the sides, serif text #9f9e9f, up to 2 lines at 16.7 px pitch, centre y 14.9%H, visible 2.5-3.0 s vh / s (medium; c/ban.png, s/ban121.png)
  method: Crop t=123, 2 fps strip
  accept: Plate top at 11-12%H, width 48-51vh, hidden within 3.2 s
* **big-banner** Event-complete banner (top centre): Thorny rail 537 px (74.6vh) at y 15.8%H; kicker cap 12 px at y 7.8%H; title caps 18 px (2.5vh), 266 px wide at y 11.7%H, #e8e6e2; medallion 39 px (5.4vh) hanging on the rail at y 18.2%H; dim red line sigil behind. Rail 0 s, medallion and kicker 1.0 s, title 1.5 s, gone at about 5.5 s vh / s (high for layout, medium for timing; c/evc.png, s/evc852.png)
  method: 2x crop t=857.5, 2 fps strip from 852 s
  accept: Banner occupies y 5-21%H, title is the largest HUD text on screen, total life 5-6 s
* **center-popup** Lower-centre activation popup: Barbed rail 343 px (47.6vh) at y 62.8%H, 25 px red medallion above it at y 59%H with thin red sigil arms; kicker cap 1.25vh, title cap 1.55vh, body serif #808283 cap 1.4vh, key prompt row; panel #0d0f11 to y about 81%H; steps every 0.5 s, total about 5.5 s vh / s (high for layout, medium for timing; c/pop.png, s/pop599.png)
  method: Crop t=603, 2 fps strip from 599 s
  accept: Popup stays between 57 and 82%H and does not cover the buff row
* **levelup-text** Level-up text: Centred, y 15.7%H, caps cap height 1.8vh, white #e8ecec, thin teal line circle about 100 px wide behind with an arrow emblem, sub-line on a small plate below; visible about 3.5 s vh / s (medium; c/par.png, s/ban121.png)
  method: Crop t=510.5, 2 fps strip 125-129
  accept: Shown in the top fifth of the screen, does not cover the hero
* **subtitle** Speech line: Speaker name in caps cap 1.25vh #dde1e3 at y 74%H; line in serif cap 1.4vh #cdcfd0 at y 77.1%H on a black plate 25 px (3.5vh) tall, alpha about 0.7, soft ends; 27 px underline mark at y 79.7%H vh (high (alpha: low); c/sub.png)
  method: Crop t=270
  accept: Plate centred on 640 +/-3 px and ending above the buff row (y below 580)
* **chat** Chat and combat log: Plain sans-serif (Helvetica-like), font-size about 1.8vh (13 px), line pitch 15.4 px (2.14vh), left 15 px (1.2%W), last line ends 43 px (6vh) above the bottom, width up to about 290 px (22.7%W), at most 6 lines, no plate. Combat #9f3619, system #cbd07e, speech #a1927b vh (high; fade-out time not measured; c/chat.png, s/chat120.png)
  method: Crops t=45,150,420, 1 fps strip 120-168 s
  accept: Block stays left of 23%W and between 81 and 95%H, 6 lines at most
* **loot-labels** Ground loot labels: Serif font-size about 2.05vh (cap 10-11 px), plate 17-18 px tall (2.4vh) black alpha about 0.55 with 2-3 px padding, stacked labels at 19.5 px pitch (2.7vh). Text by rarity: legendary #c87a2b to #d08a4a, common #e9e1de, rare #dfda80, quest/set teal #7fccb8, blue #88aebe. Hover: plate becomes solid orange #ce7b4a and text goes pale vh / hex (high (alpha: low); c/loot.png, c/loot2.png)
  method: Crops and percentiles t=381,533
  accept: No two label plates overlap, pitch 19-21 px, hovered label plate luminance at least 3x the normal one
* **pickup-tray** Recent pickup tray: Cells 28 px (3.9vh), pitch 30 px (4.17vh), first left edge at 28%W (-39vh), centre y 71.4%H, up to 4 seen. 1 px grey border, rare cells gold-filled, count bottom-right cap 1.4vh. A new cell starts about 1.4x larger and lower, then settles. Each cell disappears about 5.7 s after its last update vh / s (high for layout and life, medium for the entry move; c/tray.png, s/tray121.png)
  method: 3 fps strip from 121 s, crops t=122,383
  accept: Picking up the same item increases the count in place and resets a 5.5-6 s timer
* **char-panel** Character and inventory panel: Docked right, x 818-1275 px = 457 px (63.5vh, 35.7%W), full height. Header y 7-34 px; close button 20 px at (1268,50); left stat column 135 px (18.75vh); figure and slots x 975-1260; inventory block y 446-645; gold footer y 650-675. The world is not dimmed and the camera does not shift (hero stays at 49-51%W). Panel covers minimap and resource globe vh (high; c/p1.png, c/p2.png, c/p3.png)
  method: 3x crops t=861, frames 363,374,387
  accept: Panel width 35-36.5%W at 16:9, hero screen position changes less than 2%W on open
* **inv-grid** Inventory grid and equipment slots: 11 x 3 grid, cell 34.5 x 52 px (4.8 x 7.2vh), pitch 36.7 x 54 px (5.1 x 7.5vh). Equipment slots 36 x 54 px (5.0 x 7.5vh) at 63 px vertical pitch in two side columns, weapon slots 43 x 66 px at the bottom. Cell background: legendary #541f09 with orange line border #7f533a, higher tier dark #423029 with pale border #aa9a99; selected: 2 px cream-white brackets; star mark top centre vh (high; c/p2.png, c/p3.png)
  method: Crop edges and samples t=861
  accept: 33 cells in 3 rows, cell aspect 0.64-0.69, column pitch 36-37.5 px
* **panel-look** Panel colours and text: Back #0b0d0e, stat rows #1e2221, frame iron #101615 to #1a1d1d, footer #242628, active tab red #6a1f1e to #990e0c, red strip #380303 to #4e1210. Panel title caps cap 1.4vh #f2d0c9. Stat label serif #bec0c1 font-size about 2.1vh, value gold #b2a98a, row pitch 29 px (4vh) RGB hex (high; c/p1.png, c/p2.png)
  method: Samples t=861
  accept: Panel background mean luminance 10-25 and red used only on active tab, close button and primary buttons
* **tooltip** Item tooltip: Outer width 263 px (36.5vh), inner about 247 px. 2 px gold-orange border with fan corners inside a dark iron frame. Background gradient #4b1b0b at top to #151311 lower. Title: display caps cap 1.55vh, spacing about 0.1em, line pitch 18.7 px, in rarity colour #d48845; subtitle #936844; body serif #a39a96 at 16.7 px line pitch (2.3vh); flavour text italic #727070; item picture top-right about 40 x 80 px. Comparison: equipped item in a second tooltip to the left with a pale stone header strip vh (high; c/tip.png, c/itA.png, c/itemtip.png)
  method: 3x crops t=357,571, 2x crop t=861.6
  accept: Tooltip width 35.5-37.5vh, body line pitch 16-17.5 px, upgrade numbers green and downgrade numbers red in the comparison
* **reward-dialog** Choice dialog: Centred, about 344 px wide (47.8vh; right side covered, assumed symmetric), top y 28.5%H. Pale stone header strip 30 px (#808080 to #adadad) with black display caps cap 1.7vh; option rows 62 px tall at 68 px pitch, row #1c1a18, selected row #390602 with 2 px cream border; item text caps cap 1.4vh; dark skull ornament on the top edge vh (medium; c/rew.png)
  method: 3x crop t=357
  accept: Header is the only light surface in the dialog, selected row shows both a red fill and a cream border
* **skill-tree** Skill tree screen: Full screen. Hub diamonds about 70 px (9.7vh), active skills 40 px squares (5.6vh), passives 31-34 px discs, upgrades 26-30 px diamonds. Unlocked trunk 20-24 px wide glowing red #c8141a between dark stone edges, side links about 6 px; locked links dark grey. Tabs top centre 66 x 28 px at y 30; points card 165 x 92 px at (21,65); search field 262 x 28 px top right; assignment drawer 325 px wide at y 640-680 vh (medium (sizes +/-3 px); c/tree.png, c/treeb.png)
  method: 1x frame t=291 and 3x crops
  accept: Hub:skill:upgrade size ratio near 1 : 0.57 : 0.4, and unlocked path is the only large red element
* **skill-assign** Skill assignment popup and skill tooltip: Popup about 310 x 375 px (43 x 52vh) above the skill bar, 6 category rows at 48 px pitch, category diamond 40 px left, icons 36 px at 42 px pitch. Equipped: cream frame and green tick; unavailable: grey. Skill tooltip 267 px (37vh) wide, 38 px icon straddling the top edge, centred title, tag pills, numbers in pale yellow #b2b39a vh (medium; c/asg.png, c/stip.png)
  method: 3x crops t=297,303, overview for outer size
  accept: Popup bottom sits on or above the slot tray, icon size equals slot size within 2 px
* **type-scale** Text size system: Body cap height 1.4vh (font-size about 2.05vh, line pitch 2.3vh); small counts cap 1.25vh; kicker cap 1.15vh spaced 0.12em; toast title cap 1.67vh; popup title cap 1.55vh; big banner title cap 2.5vh. Font-size assumes a cap-height ratio of about 0.70 vh (high for cap heights, medium for font-size; txt.py output)
  method: Bounding boxes on about 55 text samples; blur makes each +/-1 px
  accept: Body text cap height in our game is 9.5-11 px at 1280x720 and no HUD text is below 8 px cap height
* **low-health** Low-health warning: Not observed. The 5th percentile of the globe level is 57%, and lower readings come from menus and loading screens n/a (high that it is absent; an.py output)
  method: 15 fps globe level over 933 s
  accept: Design our own; no reference value to match

## Notes

All files are under /private/tmp/claude-501/s/325056873338/scratchpad/ref/work-hud/ (f/ = frames, c/ = crops with pixel rulers, s/ = time strips). Convert with vh = px/7.2 and %W = px/12.8.

COLOUR CAVEAT
Text colours are the brightest 2-3% of pixels in compressed video, so they read slightly dull. In CSS go about 10% brighter. Opacity values are estimates by eye, because I had no clean before/after pair.

CSS STARTER (vh; x measured from the 50% line)
:root{--ink:#0b0d0e;--iron:#101615;--iron-hi:#38484f;--row:#1e2221;--red:#8e1010;--red-deep:#390602;--cream:#dee5e3;--body:#aeb0aa;--gold:#b2a98a;--ok:#6dce6a;--legend:#d48845}
.globe{position:absolute;bottom:1.95vh;width:12.3vh;height:12.3vh;border-radius:50%}
.globe.hp{left:calc(50% - 38.65vh)} .globe.res{left:calc(50% + 26.15vh)}
.globe-ring{inset:-1.15vh}
.slots{position:absolute;left:50%;transform:translateX(-50%);bottom:4.45vh;display:flex;gap:.69vh} .slot{width:5.14vh;height:5vh}
.keycap{position:absolute;bottom:1vh;width:1.95vh;height:2.1vh;border-radius:.28vh}
.xp{left:calc(50% - 15.8vh);width:33.2vh;height:.7vh;bottom:11vh}
.level{left:calc(50% - 19.65vh);width:3.9vh;height:3.9vh;bottom:10vh}
.buffs{left:calc(50% - 17.4vh);bottom:15vh;gap:.42vh} .buff{width:3.6vh;height:3.6vh}
.round{width:4.3vh;height:4.3vh}, centres: potion -26.9vh/84.6vh, mount -25.8vh/96.4vh, dash +26.7vh/84.6vh, portal +25.4vh/96.4vh (second value from the top)
.boss{top:0;left:50%;width:45.8vh} fill top 3.75vh height 1.3vh; name centre 2.1vh; stagger top 5.8vh height .42vh; lower rail 52.6vh wide
.target{top:3.3vh;width:30.6vh;height:1.95vh} name centre 2vh; affixes 6.4vh
.minimap{right:2.4vh;top:4.4vh;width:26.5vh;height:19.4vh}
.tier{top:26.1vh;height:3.3vh} .tracker{top:31vh;right:4.6vh;max-width:32vh;text-align:right}
.toast{left:9.5vw;top:48vh;width:45vh} .zone{top:55.5vh} .banner{top:11.4vh;width:49.4vh} .bigbanner{top:5vh;width:74.6vh}
.subtitle{top:73vh} .chat{left:1.2vw;bottom:6vh;width:40vh;font:1.8vh/2.14vh sans-serif} .tray{left:calc(50% - 39vh);top:69.4vh} cell 3.9vh, gap .28vh
.panel{right:.7vh;width:63.5vh;height:100vh} .tooltip{width:36.5vh}

TYPE
There are four voices.
1) Body: a sturdy transitional serif, regular weight, mixed case, old-style feel, close to PT Serif. Bold only for the tracker title.
2) Titles: inscriptional Roman capitals, slightly condensed, used for toast title, boss name and panel title.
3) Display: a rune-like all-caps face with wide spacing, used for zone names, kickers and item names. Its crossed-circle O and arched M are a signature of the reference, so our face must not have them. Choose a different rough-cut uncial or lapidary face.
4) Plain sans for the chat log only.
All text has a soft dark shadow of about 1 px. Stat and level digits use old-style wide figures with a slashed zero; ours can be plain lining figures.

ORNAMENT, DESCRIBED FOR AN ORIGINAL REPLACEMENT
- **Left figure in the reference:** a crouching, winged, horned beast in blue-black stone, facing the globe. **Right figure:** a seated, hooded, winged mourner with an empty hood, facing inward.
- **What to keep:** the mass (8.6 x 7.2vh each), the low contrast, the cool grey-blue stone, an uneven top silhouette, and the way each figure bridges the globe ring to the slot tray.
- **What to change:** the subjects. For MOURNGATE, try a kneeling bell-ringer and a chained gate-hound, or two broken gate posts with hanging chains and candle stubs.
- **Globe frame:** a thin dark iron ring with small studs at 12, 3, 6 and 9 o'clock and a slight bevel. It is not a heavy frame; visible iron is only about 1.1vh wide.
- **Rails on toasts and banners:** thorny wrought iron, about 1-2vh tall, ending in barbed points, with a tangled thorn cluster on one side only for the toast. For ours, use chain links, coffin nails or wilted briar.
- **Red line sigils:** thin, 30-40% opacity, placed behind medallions, never filled.
- **Panel frames:** about 1.5vh of dark cast iron with faint interlace, almost black. Contrast comes from thin highlights, not from colour.

COLOUR LOGIC WORTH KEEPING
- Saturated red is reserved for health, active tab, primary button, danger tier and completion bands.
- Blue means XP and level only.
- Orange means legendary only.
- Green means buff, met condition or upgrade.
- Everything else is near-black iron and cream.

BEHAVIOUR NOTES
- **Persistent HUD load** is low: the bottom bar with its globes spans 572 px (44.7%W), and the top right has no plate behind text. The middle 50% of the screen stays clear during combat except for damage numbers, labels and short messages.
- **Message build-up** is staged in steps of about 0.5 s (rail, medallion, kicker, title, body). The staging gives the messages weight without large type.
- **Status shown on the health globe:** purple glowing cracks over the glass appeared at t=845-848 while a debuff was likely active. This is a good pattern for curses or chill; the exact cause is not confirmed.
- **Olive health band:** my best reading is lost health that is being recovered. It could also be pending damage over time. For our game I suggest a loss band that holds 0.6 s and then drains over 0.4 s, plus a separate tint for healing over time. That is a design choice, not a measurement.
- **Town state:** skills go grey, but the bar stays on screen.
- **Notices at top right** (recipe learned, 209 x 81 px at y 119-200) cover the lower half of the minimap for a while. I would place ours under the minimap instead.
- **Small event cluster left of the minimap** (t=20-330): two 33 px discs at x 977 and 1034, y 64, with counts below, and a 52 x 7 px red threat strip at y 110 with a 24 px eye disc.

NOT MEASURED OR WEAK
- Low-health warning: never seen.
- Chat fade-out time: lines were always being replaced.
- Exact panel opacities.
- Panel open/close animation: a cross-fade of roughly 0.2-0.4 s is visible around t=861.6 but was not timed.
- Dash recharge time: only a rough 1.6-2.4 s from the rotating hand.
- Right edge of the reward dialog: hidden behind its tooltip.
- Reference B was not used for this topic.
