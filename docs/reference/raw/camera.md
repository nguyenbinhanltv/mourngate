# camera

The reference camera is a fixed-yaw perspective camera, rigidly locked to the hero. Pitch is 47.7 deg down (+-0.7) and vertical FOV is 35 deg (+-1.5). It sits 14.7 m from its ground look point if the hero is 1.9 m tall including the helmet crest. Three independent methods agree on pitch and FOV: convergence of vertical loot beams, engraved floor circles, and a world-static ground ring fitted over 41 frames. The ring is a world object, not a hero aura.

- Framing: hero feet sit at x 50.0%, y 47% of the screen, and the hero is 110 px of 720 (15.3%) tall.
- Follow: there is no look-ahead and no measurable lag. The hero's foot ring stays within 2 px in all 8 run directions, and camera speed goes from 0 to full in at most 33 ms.
- Zoom, as a multiple of default distance: town about 0.79, default 1.0, mounted 1.2, world boss 1.5. Zoom-out on engage took about 0.5 s, with a video hitch inside it. Zoom-in after the kill took about 1.6-3 s, eased.
- Shake is small and almost purely vertical. Boss slams reach 0.4-0.95% of screen height at 4-6 Hz for about 0.5-0.7 s. Ordinary combat stays at or below about 0.2%.
- World geometry has no preferred 45 deg diagonal, and camera yaw does not appear to rotate.

Recommended set: pitchDeg 47.7, fovDeg 35, distance 14.7 m, look point 0.39 m from the feet toward the camera, heroFeetScreenY 0.47, zoom 0.79 / 1.0 / 1.2 / 1.5, rigid XZ follow, look-ahead 0 m.

## Targets

* **cam_pitch** Camera pitch below horizontal, constant at all zoom levels: 47.7 deg (+-0.7) (high; ring t=49-130.5 s; circles t=705 and t=753; 74 run segments. Files: work-camera/hp705.png, work-camera/hp753.png, work-camera/ridge.png)
  method: Three solves. (a) Global fit of the world-static orange ring over 41 frames with free pitch, FOV and per-frame scale: 47.7-47.9 deg. (b) Concentricity maximisation on 3 engraved floor-circle sets: 47.25 deg free, 48.0 deg when constrained by the beam vanishing point. (c) Weak cross-check from run-speed isotropy, away/sideways ratio 1.036+-0.021, which implies about 50+-2 deg.
  accept: A flat ground circle of 4 m radius centred on the hero's feet renders with bounding-box height/width = 0.74+-0.02 at default zoom.
* **cam_fov** Vertical field of view (Three.js PerspectiveCamera.fov) at 16:9: 35 deg (+-1.5) (high; beams t=369, 375, 381, 387 (7-10 beams each); work-camera/f/loot.png)
  method: Vertical loot beams converge at screen point (642, 1407+-15 px) in a 1280x720 frame, so f/tan(pitch) = 1047 px. With the pitch above, f = about 1142 px. The ring fit alone gave 34.8-36.3 deg, the floor circles alone 33.25 deg, and constrained 34.4 deg.
  accept: At 1280x720, a vertical pole crossing (240,360) leans about 21 deg (top outward) and extended pole axes meet at x=640+-10, y=1407+-60. Camera roll is 0.
* **cam_distance_default** Distance from the camera to its ground look point at default zoom, assuming a 1.9 m hero including helmet crest: 14.7 m (camera height 10.9 m) (medium (geometry high, metric scale depends on the 1.9 m assumption); averaged idle frames t=555 and t=918; work-camera/f/h3.png)
  method: Solved from idle hero crest y=228 px and feet y=338 px with the camera model above. It scales linearly with the assumed hero height.
  accept: A 1.9 m capsule at the hero position is 110+-5 px tall (15.3+-0.7%) at 720p. A 0.95 m diameter foot ring is 72.5+-3 px wide.
* **hero_height_pct** Idle hero height on screen, feet to helmet crest, default zoom: 15.3 % of screen height (110 px of 720) (high; t=555, 918, 739, 32.4; work-camera/f/h3.png)
  method: Read from 24-frame averages with a 10 px ruler. Field and dungeon show the same foot-ring width, 72-73 px. A running pose is shorter because the body leans.
  accept: Idle hero bounding box is 14.5-16.2% of screen height at default zoom.
* **hero_feet_screen** Hero feet anchor on screen, idle and running: x 50.0, y 47.0 % of width / height (640, 338 px) (high; t=555, 918 idle; 8 run directions; work-camera/f/run_a.png and run_b.png)
  method: Centre of the hero's foot ring in averaged idle frames and in per-direction medians. X was 640-642 px in every readable case.
  accept: Projected hero feet are at x=50+-0.3% and y=47+-0.7% at default zoom, and stay within 46-48% at every zoom step.
* **lookahead** Look-ahead while running: 0 m (high; 16 segments, e.g. 645.9-647.0, 759.8-760.4, 868.2-869.0, 910.6-912.1, 913.8-915.0, 904.9-906.1 s)
  method: Compared foot-ring position across 8 run directions at about 6.3 m/s. The ring bottom stayed at 364+-1 px and the centre at x=640-642.
  accept: In a sim test running each of 8 directions for 1 s, the hero's projected feet move no more than 2 px at 720p from the idle position.
* **follow_damping** Horizontal follow damping: rigid (no damping); any smoothing would need an equivalent rate above about 300/s 1/s (high; starts and stops t=913.8, 914.9-915.2, 396.6, 526.5; dashes t=482.4, 714.9)
  method: Camera pan speed per frame from phase correlation in 7 background regions. It goes 0 to full speed within 1-2 video frames at run start and stop, and dashes near 30 m/s start and stop just as abruptly. Zero steady-state offset at 6.3 m/s rules out ordinary exponential lag.
  accept: Camera XZ equals interpolated hero XZ plus a constant offset. Hero screen offset during a 30 m/s dash is no more than 3 px.
* **jump_follow** Vertical follow during leaps: camera follows the ground anchor, not the airborne hero n/a (medium (one event); t=409.8-410.05; work-camera/f/leap.png)
  method: Visual: during a leap the hero rises on screen by very roughly 80 px while the background stays still.
  accept: During a leap skill the camera Y does not change by more than 0.05 m on flat ground.
* **zoom_boss** World-boss zoom-out relative to default distance: 1.50 x (range 1.45-1.51), 22 m (high; t=409.2, 411.6, 514.4 registrations; t=510-514 dolly; rings at t=443, 488, 494; work-camera/f/za.png, zb.png, h4.png)
  method: Three ways. (a) Ground-plane image registration of static props: 1.196 x 1.2545 = 1.50. (b) Dolly integrated from region flows after the kill: exp(0.41) = 1.51. (c) Foot-ring width 71.7 px against 49.5 px = 1.45.
  accept: During the boss fight a 1.9 m hero is 71+-4 px tall (9.9+-0.6%), and a 4 m radius ground circle is 413+-20 px wide at 720p.
* **zoom_boss_timing** Boss zoom transition times: out about 0.5; in about 1.6 for the main move, up to 3 in total s (zoom-out low, zoom-in medium; t=409.6-410.2 and 510-513.4)
  method: Dolly rate per 0.1 s. Zoom-out ran 409.65-410.15 s but contains a video hitch of about 0.13 s followed by a jump, so its curve is not measurable. Zoom-in was a slow start from 510.2, main move 511.6-513.1, then an eased tail.
  accept: On engage, distance reaches 95% of 1.5x within 0.4-0.7 s. After boss death it returns to 1.0x over 1.6-3 s with no overshoot.
* **zoom_town** Town/camp zoom relative to default distance: 0.79 x (about 11.6 m) (medium; 6 town segments t=1.1-2.8, 390.0, 397.6, 398.4, 399.1; 74 default segments; idle t=394.5)
  method: Run speed in camera-height units is 0.0124 per frame in town against 0.0099 in field and dungeon. This assumes the same world run speed. Idle hero height of about 150 px against 110 px is consistent.
  accept: Idle hero in the camp is 19-21% of screen height.
* **zoom_mounted** Mounted zoom relative to default distance: 1.2 x (about 17.6 m) (medium (one pair); t=409.2 against 514.4)
  method: Ground-plane registration of static props between a mounted frame and a default-zoom frame, NCC 0.48.
  accept: If mounts exist, distance is 1.2x default. Otherwise use 1.2x as the elite/large-arena step.
* **shake_light** Shake on ordinary player hits: 0.1-0.2 % of screen height peak (0.7-1.4 px at 720p) (medium; t=48-130; examples 91.1, 93.6, 217.65)
  method: Cumulative background translation in windows with little net pan. Peak vertical residual in snow combat was 0.56 px median, 1.23 px at p90 and 1.41 px max.
  accept: The 90th percentile of vertical camera residual during horde combat is no more than 1.4 px at 720p. No shake on basic hits is acceptable.
* **shake_heavy** Shake on a heavy hit or elite impact: 0.25-0.4 % of screen height peak (1.7-2.7 px), one pulse of about 0.13-0.25 s (low-medium; t=296.95, 920.9, 135.5)
  method: Isolated single pulses read from the 30 Hz displacement series: -1.7 px over about 0.13 s, and 2.2 px vertical with 1.6 px horizontal over about 0.2 s. The upper value is an extrapolation toward boss events.
  accept: Peak vertical offset is 1.7-2.9 px at 720p and falls below 0.5 px within 0.3 s.
* **shake_boss** Shake on boss slams: 0.4-0.95 % of screen height peak (2.8-6.7 px), 4-6 Hz, about 0.5-0.7 s (medium for amplitude and axis, low for decay; t=503.8 (6.7 px), 439.7 (3.6 px), 443.8 (2.8 px), 453.1 (2.6 px))
  method: Same displacement series, with 5-7 regions agreeing on the shift. The boss-section spectrum peaks at 3.8-4.7 Hz, and the clearest waveforms have a period of about 0.2 s. Each half cycle is about 0.65 of the previous one (rough), which gives tau of about 0.23 s. Horizontal is about 0.2-0.3 of vertical.
  accept: On a boss slam, logged vertical camera offset peaks at 3-7 px at 720p, shows 2-3 visible cycles at 4-6 Hz, stays under 1% of screen height, and is below 0.7 px after 0.7 s.
* **world_yaw** Direction of straight walls on screen: no fixed grid; measured ground azimuths 8-12 (bridge), and 17, 23, 28, 47, 63, 74, 118-129, 177 (dungeon floor and walls) deg from screen-right, 90 = away from camera (medium; t=2, 3, 705, 753; work-camera/f/walls.png)
  method: Hand-picked line endpoints unprojected with the solved camera. Repeat reads of the same bridge differ by about 3.5 deg.
  accept: Camera yaw is constant for the whole session. Level geometry uses varied orientations, with fewer than half the long walls in any one 10 deg bin.
* **run_speed** Hero run speed, on-foot, default zoom: 6.3 m/s (0.58 camera heights per second) (medium (metric scale from the hero-height assumption); segments listed by work-camera/runseg.py)
  method: Median pan speed over 74 steady segments, 0.0097 camera heights per 60 fps frame, scaled with the 1.9 m hero.
  accept: Running sideways, the ground at the hero's feet scrolls 480+-30 px/s at 720p, about 2.7 s per screen width.

## Notes

RECOMMENDED PARAMETERS
- PerspectiveCamera fov 35 (vertical), pitchDeg 47.7, yaw constant, roll 0.
- distance 14.7 m from the look point; camera height 10.9 m. Horizontal setback is 9.9 m from the look point, 10.3 m from the hero.
- Look point: hero ground position + 0.39 m toward the camera on the ground (y = 0). That puts the feet at 47% instead of 50%.
- Zoom multipliers on distance only, FOV and pitch unchanged: town 0.79 (11.6 m), default 1.0 (14.7 m), mounted 1.2 (17.6 m), boss 1.5 (22 m). Suggested clamp 0.75-1.55. User wheel zoom was never seen, so that clamp is my proposal.
- Follow: XZ rigid to the render-interpolated hero position. Do not add exponential smoothing: at 6.3 m/s even 40/s gives about 0.16 m (12 px) of lag, which the reference does not show. Fix jitter by interpolating the hero, not by damping the camera.
- Y: follow ground height, ignore jump arcs. A 10-15/s smoothing on Y only is my suggestion, not measured.
- Look-ahead 0 m.

SHAKE CURVES (offset along the camera up axis, as a fraction of screen height; at 14.7 m, 1% = 0.093 m, at 22 m, 1% = 0.139 m)
- Form: A * exp(-t/tau) * sin(2*pi*f*t), plus horizontal at 0.25 of that.
- light: A 0.0015, f 10 Hz, tau 0.06 s
- heavy: A 0.0035, f 6 Hz, tau 0.10 s
- boss: A 0.009, f 5 Hz, tau 0.23 s
- Boss values are fitted loosely to the listed events. Light and heavy f and tau are labelled estimates that match the observed pulse widths. A is the envelope, so the first peak is lower: about 0.8 of A for boss and 0.65-0.7 of A for light and heavy. Raise A if the logged peak misses the target range.
- Do not stack: combat with constant hits still stays near 0.2%.

MODEL CHECK
With only the parameters above, the model predicts values it was not fitted to:
- boss hero height 71 px (measured about 72-75)
- boss foot ring 48.7 px (measured 48-51)
- boss feet y 345 px (measured about 342-345)
- town hero 143 px (measured about 150)

COMPOSITION NUMBERS AT DEFAULT ZOOM, 16:9
- Visible ground runs from 8.4 m beyond the hero (top edge) to 5.3 m in front (bottom edge). Enemies approaching from below get much less warning, and the HUD covers part of that strip.
- Visible width is 23.1 m at the top edge, 16.5 m at screen centre, 12.8 m at the bottom edge.
- A 4 m radius ground circle on the hero spans 621 x 458 px, 188 px above the feet and 270 px below, so the near half is 1.44x the far half. This is a quick perspective check.
- An upright 1.9 m figure stays 102-110 px tall anywhere on screen, because foreshortening cancels distance. Hero height at the top against the bottom of the screen is therefore a poor FOV cue, so I did not use it.
- Scale is 76 px per metre horizontally at the hero.

PANELS
Opening the inventory or ability panel does not move or zoom the camera. The hero stays at x = 50% and the panel covers the right third (t=394-396).

CAVEATS
- Metric scale rests on 1.9 m including the helmet crest. If 1.9 m is the top of the skull, with the crest above it, distance becomes roughly 18 m. The angles, FOV, percentages and zoom ratios do not change.
- The video is 60 fps but motion comes in equal pairs of frames, so real sampling is about 30 Hz. Shake above 15 Hz cannot be seen, and true peaks may be slightly higher than reported.
- Shake was measured from background motion with heavy effects on screen; some boss windows had only 4-5 of 7 regions agreeing. The four events cited are the clearest ones. I did not verify which game action caused each shake, so the light/heavy/boss labels come from the scene context.
- Ground in the snowfield is uneven: the ring's apparent scale varied by 3.8% between frames. The fit allowed for this. Pitch from the ring alone cannot be separated from a tilt of the ring's own plane, but the beams and the dungeon floor circles do not share that weakness.
- Unresolved: when idle in town the hero's feet appear lower, at about y = 375-383 px (52-53%), but about 340 px while running in town. I did not find the cause (possibly local ground height). Keep 47% everywhere.
- Zoom-out timing is weak because the video hitches during it. Mounted and town ratios rest on few samples.
- Dolly readings while running over slopes, such as leaving town at t=3-7 s, are contaminated by terrain and were not used.
- Reference B was not measured.

FILES
All scripts and images are in /private/tmp/claude-501/s/325056873338/scratchpad/ref/work-camera/. Reusable for scoring our own screenshots: ringfit.py (project/unproject and ring fit), reg.py (ground-plane registration for zoom ratio), flow.py with cam.py (per-frame pan and dolly from video), shake2.py (shake finder).
