# combat

Frame-level combat measurements from reference A, taken at 60 fps from about 40 dense frame runs plus a per-frame HUD, camera and resource signal over most of the combat footage (about 0-340, 396-520 and 540-932 s).

Timing accuracy is +/-1 frame (17 ms), because every other frame is a B-frame that partly averages its neighbours. Metre values use my own estimate of 67 px/m at hero depth (medium-low confidence) and a ground foreshortening of 0.71. Prefer the % of screen figures, or the camera agent's px/m if it differs.

The feel in one paragraph:
- **Cadence:** calm, about 0.68 s between casts.
- **Dash:** 0.35 s long, covering about 20% of screen width.
- **Hitstop and shake:** no hitstop detected, and very little camera shake (3-4 px peak-to-peak even for a boss eruption).
- **Impact:** it comes from 2-3 frame white flashes, a 180 ms gold ring, and numbers that slam in at 1.8x and shrink. The numbers do not float upward.
- **Telegraphs:** boss 0.8-0.85 s after the last crack; elite death bomb 2.2 s.
- **Density:** about 6.5 live enemies on average, 14 at peak, and at least 55-70 kills/min.
- **Loot:** items land 0.42 s after launch; beam and flash start at 0.5 s, the label at 0.53 s.

Not measurable:
- Enemy melee windups: no clean unobstructed example was found.
- Potion use: the count read 4/4 in every frame I looked at.
- A 3-hit melee combo: this hero uses a thrown basic.

Those rows, and all of the recommended kit and enemy tuning, are design estimates anchored on the measured numbers and labelled as such.

## Targets

* **basic_cadence** Basic (generator) attack, release-to-release interval: 700 ms (medium (n=1 pair; agrees with the core cadence); t=654.25-655.8, work-combat/l654.jpg)
  method: One clean pair of consecutive throws in the dungeon. Projectile leaves the hand at 654.48 and again at 655.18.
  accept: Sim test at attack speed 1.0: mean interval between basic hits over 10 s of held input is 520-720 ms, never below 400 ms.
* **basic_phases** Basic attack anticipation, release, follow-through: 133 (first throw), 300 (chained throw) / ~17 / 370 hold ms (medium; work-combat/l654.jpg)
  method: Counted frames: press flash 654.35, release 654.48, pose held until 654.85, next windup 654.88, release 655.18.
  accept: First basic from idle: input to damage/projectile event is 117-150 ms (7-9 frames at 60 fps).
* **core_cadence** Core spender cast interval when mashed: 680 (660-700) ms (high (n=5 intervals); globe.py output; work-combat/m816.jpg)
  method: Steps in the resource globe fill level at 60 fps. Spends at 816.27/816.97/817.67/818.33 and 486.20/486.87/487.53.
  accept: Sim test: holding the core skill with enough resource gives 14-15 casts in 10 s.
* **core_phases** Core spender input to release, then recovery: 230 (200-260) / ~440 ms (medium; presses.json and globe.py)
  method: HUD press flash to globe drop: 812.57-812.83, 813.27-813.50, 815.37-815.60, 819.50-819.70. The remainder of the 680 ms cycle is recovery.
  accept: Event log: core press to resource spend and first damage is 200-260 ms.
* **resource_economy** Resource change per action, as a share of a full globe: core -7, defensive -19, basic hit +5, proc/other gain +14 % of max (medium; globe.py at 410-450, 480-495, 800-820 s)
  method: Step size of the warm-pixel fill fraction, normalised to the 0.88 maximum. Which action caused each gain is inferred from timing.
  accept: The globe level changes in visible discrete steps that settle within 6 frames of the event.
* **leap_slam_timeline** Big leap-slam: press to impact: 0 press, 117 lift-off blast, 150-280 rise, 350-515 hover, 530-580 dive (3-4 frames), 610 impact and numbers, recover to about 1000 ms from press (high; work-combat/r681.jpg, ev682.jpg)
  method: Frame count from the press flash at 682.02 to damage numbers at 682.63. Two other press-to-dive samples (482, 501 s) are 0.53-0.54 s; others run up to 0.8 s when aimed longer.
  accept: Ultimate: input to damage event is 580-640 ms, and the dive covers the full distance in no more than 5 frames.
* **camera_catchup** Camera catch-up after a very fast hero move: 233-267 ms (high (n=5); slam.py at 432.8, 473.9, 482.4, 501.2, 682.55 s)
  method: Per-frame phase correlation of the scene. Camera moves at near constant 16-39 px/frame for 13-16 frames, then stops dead with no overshoot.
  accept: After a 5 m blink-speed move the camera reaches within 2% of its target in 220-300 ms, overshoot under 0.2% of screen height.
* **run_and_follow** Hero run speed on screen, and camera ease: ~470 ground px/s (about 37% of screen width per s, ~7 m/s); camera reaches full speed in ~100 ms and stops in 33-66 ms px/s at 1280x720 (high in px, medium-low in metres; shk2.py at 15.5, 89.3, 644.4, 675.0 s)
  method: Sub-pixel phase correlation of 20 scene blocks at 30 Hz, vertical divided by 0.71.
  accept: Holding move: the ground scrolls 35-40% of screen width per second horizontally, and is steady within 120 ms of input.
* **evade_duration** Evade total displacement time: 350 (333-367) ms (high (n=4); 15.80, 241.65, 420.45, 923.03 s; ev15/ev241/ev923.jpg, evh.jpg)
  method: Frames with camera motion after the HUD evade counter drops from 3 to 2. Four evades: ~50-65 ms ramp in, ~200-270 ms at peak, ~65-100 ms ease out.
  accept: Evade translation lasts 320-380 ms from first to last moved frame.
* **evade_distance** Evade distance: 232-268 ground px, mean 253 (19.8% of screen width, ~3.8 m); peak speed 1.9x run px at 1280 wide (high in px, medium-low in metres; shk2.py run on four evades)
  method: Sum of per-frame ground displacement for the same four evades, vertical divided by 0.71.
  accept: Horizontal evade moves the hero 18-22% of screen width, with peak speed 1.8-2.0x run speed.
* **evade_visual** Evade trail and charges: No afterimage and no dust plume seen; only cloth/wing streamers stretch. 3 charges, one returns in about 1.9-2.6 s, shown as a white clock hand sweeping the icon - (medium; evh.jpg, evrec.jpg)
  method: Visual check of three evades, plus HUD icon crops every 0.5 s.
  accept: Evade screenshot shows no ghost copies. The HUD count drops on the same frame as movement starts (+/-2 frames).
* **hitstop** Hitstop on hits and slams: 0 (upper bound 1 frame / 17 ms) ms (medium-high for hero and global; medium for individual enemies; hs.py, slam.py, hf89.jpg, hf655.jpg)
  method: Searched 39,000 combat frames for the hero region freezing while the rest of the scene moved. Low-motion runs matched idle moments, not hits. Hero motion stays continuous through the leap-slam impact.
  accept: Sim time scale never leaves 1.0 on a normal hit. If local hitstop is added, only the struck enemy's animation pauses, for at most 50 ms, while particles and camera continue.
* **hit_flash** Enemy hit feedback: White-gold spark at the contact point, 2-3 frames at full brightness, gone by 4-6 frames; body gets a warm gold tint for ~10 frames on a kill. No full-body white flash seen frames at 60 fps (medium (impact glow partly hides the body); 89.25-89.45 (hf89.jpg), 654.88-655.0 (hf655.jpg))
  method: 1.4-1.5x zoomed single-frame crops of two struck enemies.
  accept: On a hit the near-white area over the target peaks within 2 frames and is back to baseline by frame 6.
* **nova_ring** Small AoE proc ring lifetime and size: White disc 33-50 ms, then gold ring expanding and fading, gone by 180 ms; outer radius ~130 px (18% of screen height, ~2 m) ms / px (high for time, medium for radius; t131.jpg, d644.jpg, rd100.jpg)
  method: Frame count at 131.83-132.02 and ring width at 644.53-644.80.
  accept: Core AoE ring: near-white for no more than 3 frames, invisible by 200 ms.
* **text_size** Combat number size, settled digit height: Small class 14 px = 1.9%; large class 22-23 px = 3.1% (ratio 1.6). Both classes occur in white and yellow, so size does not simply mean crit % of screen height (high; 132.05 and 645.05 s; dh.py, z132.png)
  method: Bright-mask row extent on 10 numbers at native resolution.
  accept: At 720p, settled digits measure 13-15 px (normal) and 21-24 px (big hit).
* **text_colour** Combat number colours as displayed: Normal white 241,232,223 to 254,249,247; crit yellow 231,226,112; overpower cyan ~150,216,202 (true core probably a little more saturated) sRGB (high for white and yellow, medium for cyan; 644.55, 131.80, 817.02 s; cols.png)
  method: Mean of the most saturated or brightest glyph pixels, preferring frames where glyphs are largest because chroma subsampling washes out small text.
  accept: Sampled glyph cores are within +/-15 per channel. Yellow and cyan stay distinguishable at 1.9% height.
* **text_pop** Combat number scale curve (width relative to settled): Large: 0 ms 1.84, 33 ms 1.74, 50 ms 1.57, 67 ms 1.41, 83 ms 1.22, 100 ms 1.07, 117 ms 0.99, 133-167 ms 0.91, 200 ms 1.06, 230 ms 1.0. Small: starts 1.82, reaches 0.9 at 83-100 ms, 1.0 by ~130 ms x scale (high; 644.53-645.4 and 654.89-655.5 s; curve.py, tx644.jpg, w655.jpg)
  method: Per-frame glyph bounding-box width of one large crit and one small white number.
  accept: The number is at full opacity and at least 1.7x on its first frame, dips below 0.95x between 80 and 170 ms, and is 1.0 +/-0.02 from 240 ms.
* **text_life** Combat number lifetime: Small: 433 hold + ~265 fade = ~700. Large: 667 hold + ~260 fade = ~930. Fade is close to alpha=(1-t)^1.25 ms (high (3 numbers tracked); same runs as text_pop, plus 28.1M at 131.75-132.65)
  method: Glyph contrast against background per frame.
  accept: Small numbers are gone 650-750 ms after spawn, large ones 880-980 ms.
* **text_motion** Combat number rise and spread: Rise 0-4 px (at most 0.5% of screen height), i.e. static. Anchored in the world, so it slides with the camera. Appears at or just above the target's head; packs overlap heavily, roughly 15-20 visible at once in the biggest bursts px at 720p (high for rise, low for spread and count; curve.py; t131.jpg, rd682.jpg)
  method: Glyph centre tracked for 40 frames; spread and count judged by eye.
  accept: With a still camera the centre of a settled number moves less than 5 px over its life.
* **text_format** Number format: Below 10k full digits with comma (9,277); 10k-99.9k one decimal (32.6k); 100k-999k integer k (130k); 1,000k-9,999k comma k (6,215k); 10M and up one decimal M (28.1M) - (high; z132.png, tx644.jpg)
  method: Read from frames.
  accept: Unit test of the formatter: 9277 -> 9,277; 32600 -> 32.6k; 130000 -> 130k; 6215000 -> 6,215k; 28100000 -> 28.1M.
* **boss_telegraph** Boss ground-crack telegraph, last crack to eruption: 0.80-0.85 (total warning from first crack 0.85-2.1, depending on how many branches spread; one branch step every ~0.42) s (high (n=4); lava.py; ck423.jpg, bo437.jpg)
  method: Area of lava-coloured pixels every 50 ms in four eruptions. Eruptions at 425.53, 439.68, 443.43, 447.52.
  accept: Boss zone: final shape is visible at least 0.80 s before damage. Thin cracks cover 3-5% of the zone before, 20-30% at eruption.
* **boss_eruption** Boss eruption active and decay time: Bright 0.55-0.7, then decays over 0.3-0.5 (total 0.8-0.97) s (high; lava.py)
  method: Same pixel-area curves.
  accept: Lava area is above 80% of peak within 150 ms of eruption and below 5% within 1.0 s.
* **boss_pool** Persistent lava pool lifetime: at least 10, then a ~0.5 fade s (medium; bo411/bo437/bo476.jpg)
  method: Pool visible at the same place for more than 10 s at 411-421 and 437.5-446.75. Fade seen at 479.25-479.75. Exact start not captured.
  accept: Hazard pool stays 10-12 s and fades in 0.4-0.6 s.
* **elite_telegraph** Elite telegraphs: Death bomb under the corpse: ~2.2 fuse with pulses that speed up near the end, blast bright ~0.55. Thin red ring at the feet: ~0.75 from appearance to eruption s (medium (n=1 each); c65.jpg, c68.jpg, el923.jpg)
  method: Zone first visible 67.10-67.2, blast 69.33. Ring first visible 923.43, eruption 924.17-924.20 by red-pixel area.
  accept: Death bomb fuse 2.0-2.4 s; elite ring 0.70-0.85 s; both readable on snow and on dark floor.
* **decal_life** Scorch or blood splat on the ground: ~7 (6-8) s (medium-low; c70.jpg)
  method: Splat from the 69.35 blast followed on sheets sampled every 0.4 s; gone by about 76-77 s.
  accept: Scorch decals last 6-8 s with a fade.
* **death** Death behaviour: Health bar disappears on the hit frame; body falls in ~300 ms; most stay within ~1 m; an occasional body or chunk is thrown ~330 px in 167 ms (~5 m). Corpses stay at least 11.5 s; no dissolve seen - (medium; hf89.jpg, r88.jpg, cp131.jpg)
  method: Frame crops at 89.25-89.55 and 89.10-89.27; the corpse group top-right was followed from 131 to 142.5 s.
  accept: Ragdoll settles within 400 ms, corpses persist at least 10 s, and 8-20 corpses are on screen after a pack fight.
* **enemy_density** Live enemies on screen in combat: mean 6.5, range 1-14 count (medium-low (+/-2 per frame; smoke and corpses hide some); cnt1.jpg, cnt2.jpg)
  method: Counted by eye in 12 full frames (20, 54, 66, 83, 99, 114, 131.2, 143, 160, 674.6, 814.5, 816 s).
  accept: Average live enemies in view over a 2-minute horde run is 6-9, with peaks of 12-16.
* **kill_rate** Enemies killed per minute: at least 55-70 sustained, ~100 in bursts kills/min (medium; qt.jpg)
  method: On-screen objective counters. One enemy family: 7 to 66 between 8 and 72 s (55/min), 33 to 66 between 52 and 72 s (99/min). A drop counter ran 4 to 175 between 10 and 158 s (69/min). Other kills are not counted, so this is a lower bound.
  accept: Bot run in the horde zone: 60-100 kills/min.
* **projectile_speed** Projectile speeds: Hero throw 810-1030 ground px/s (12-15 m/s); enemy red bolt ~775 px/s (~11.6 m/s); enemy purple bolt ~1100 px/s (~16 m/s); falling fire proc ~2300 px/s, on screen only ~100 ms px/s at 1280x720 (medium-low; l654.jpg, r681.jpg, ew920.jpg, rd682.jpg)
  method: Head position between frames read from tiled crops.
  accept: An enemy bolt crosses half the screen width in 0.7-0.9 s. A hero projectile crosses it in 0.6-0.8 s.
* **shake** Camera shake: Boss eruption: vertical only, 3.3-4.4 px peak-to-peak (0.46-0.61% of height), ~5-6 Hz, ~0.6 s. Hero hits: +/-1 px (0.14%), one pulse, gone in ~100 ms. Leap-slam: no sustained shake px at 720p (high; shk2.py at 439.5, 443.2, 131.55, 682.7 s)
  method: Median sub-pixel shift of 20 scene blocks every 33 ms while the hero stood still.
  accept: Camera offset log: heavy event peak-to-peak at most 0.7% of screen height, horizontal under 0.1%, back to rest within 0.7 s.
* **cooldown_hud** HUD skill slot feedback: Press: icon dims to 0.80x for 5 frames (83 ms). Cooldown begins about 5 frames after press. Ready: icon brightens to ~1.55x at ~200 ms and is normal by ~470 ms. Effective cooldowns: area skill 7.95 s, defensive 6.6-9.6 s, tactical 1.6-4.1 s, leap has 2 charges - (high; presses.py, a4.py, hud413.jpg)
  method: Mean slot brightness per frame over all combat time.
  accept: Slot luminance drops 15-25% within 1 frame of input for 4-6 frames; a ready flash of at least 1.4x ends within 500 ms.
* **defensive_visual** Defensive buff response: Pale sphere flash around hero ~100 ms after press, lasts ~120 ms, status icon pops above the head and stays for about 1 s ms (medium; 921.10-922.3 s, ew920.jpg)
  method: Frame tiles every 3 frames.
  accept: Buff visual starts within 117 ms of input and does not stop movement.
* **loot_timing** Loot drop sequence: Flight ~0.42 s, settle ~0.10 s, then flash and beam at ~0.50 s after launch. Beam full height within 1 frame, widest at +67 ms, thin steady state by +350-400 ms. Label starts +33 ms after the beam, opaque by +67 ms. Items from one source launch 60-120 ms apart and land ~190 ground px (~2.8 m) away - (high for timing, medium for distance; 362.47-363.4 s, 924.33-924.98 s; arc362.jpg, arc363.jpg, loot924.jpg)
  method: Single-frame tiles of a cache opening, cross-checked with a boss drop (orb 924.42, label full 924.50).
  accept: Launch to beam is 470-550 ms, label readable no more than 100 ms after the beam, and beam width at 400 ms is at most 40% of its peak.
* **boss_structure** Boss fight structure: Health bar marks at 20/40/60/80%. Shielded purple phases sampled at 416, 432, 448, 460 and 484-488 s. Stagger bar fills over ~64 s, then a stagger window of ~14 s. Health went from 56% to 0 in ~92 s - (medium (several other players were in this fight, so duration does not transfer to solo); bossbar.py, bbar.jpg)
  method: Red width of the boss bar every 2 s and bar crops every 4 s.
  accept: Boss has 4 visible thresholds and at least one stagger window. Solo kill time should be set by design.
* **tuning_table** RECOMMENDED kit and enemy tuning (design estimates anchored on the measurements above): See the table in notes - (medium for hero timing and boss telegraphs, low for enemy melee, knockback and potion; derived)
  method: Design recommendation, not a measurement.
  accept: A data-driven unit test reads the config and asserts every value in the notes table within +/-10%.

## Notes

**Files and method**
- All working files are in /private/tmp/claude-501/s/325056873338/scratchpad/ref/work-combat/ . Reusable helpers there: h.py (frame grabs and sheets), curve.py (number scale/alpha), shk2.py (camera shake), globe.py (resource steps), lava.py (telegraph area).
- Crops with odd sizes silently corrupt raw ffmpeg output, so h.py asserts even sizes.
- The hero is a high-level, heavily buffed character. Some skills trigger automatically (falling fire, lightning, ring bursts), so on-screen activity is much higher than the button rate.
- The boss fight at 407-506 s has several other players in it. Rings, pillars and numbers there are not all from our hero.

**Recommended hero kit** (ms at attack speed 1.0; hitstop = struck enemy's animation only)

| Skill | Windup | Active | Recovery | Hitstop | Knockback m | Shake | Notes |
|---|---|---|---|---|---|---|---|
| Basic 1 | 130 | 50 | 320 | 0 | 0 | L0 | chain or cancel from 180 ms after the hit |
| Basic 2 | 130 | 50 | 320 | 0 | 0.2 | L0 | |
| Basic 3 | 230 | 67 | 400 | 33 | 0.8 | L1 | loop 1.70 s for 3 hits |
| Core AoE | 230 | 50 | 400 | 0-33 | 0.5 | L1 | 680 ms cycle, ring radius 2-2.5 m, ring gone by 180 ms |
| Tactical CC eruption | 120 | 200 crack spread, then 550 bright | 300 | 50 | 1.0 up/out | L2 | stun 1.5 s, CD 8 s, scorch 7 s |
| Defensive buff | 0 | sphere at 100, 120 long | 0 | - | small push 0.5 | L0 | usable while moving, 4 s, CD 7-10 s |
| Ultimate nova | 117 crouch + 165 rise + 235 hover/aim | 60 dive, impact at ~610 | 390 | 50 | 2.5 | L2-L3 | 2-frame flash, dust 0.5 s, CD 40 s |
| Evade | 0 | 350 (50 in, 220 peak, 80 out) | 0 | - | - | L0 | 3.8 m, i-frames 0-250 ms, 3 charges, 2.5 s each |
| Potion | 0 | instant | 0 | - | - | L0 | 4 charges, 35% heal; pure estimate, never seen used |

**Recommended enemies** (all windups except telegraphs are estimates)

| Type | Windup | Active | Recovery | Hitstop taken | Knockback taken m | Shake caused | Notes |
|---|---|---|---|---|---|---|---|
| Swarmer | 350 | 100 | 450 | 0 | 0.5, on death 1-1.5 | L0 | dies in 1-2 hits, falls in 300 ms |
| Ranged caster | 600 | shot | 700 | 0 | 0.5 | L0 | bolt 11-12 m/s, one shot per 2.2 s |
| Elite | 750 ring | 100 | 600 | 33 | 0.2 | L1 | on-death bomb 2.2 s fuse, pulses speed up |
| Brute | 900 | 150 | 900 | 33 | 0 | L2 | slam radius 2.5 m, pushes hero 2.5 m |
| Boss | 850 after the shape is complete | 550 | 350 decay, 1200 opening | 0 | 0 | L3 | branch cracks every 420 ms; pools 10-12 s; phases at 80/60/40/20%; stagger window (reference ~14 s with a group, suggest 6-8 s solo) |

**Shake levels** (vertical, damped sine, 5.5 Hz)
- L0: none.
- L1: 0.14% of screen height amplitude, 100 ms.
- L2: 0.2%, 300 ms.
- L3: 0.3%, 600 ms.
- The reference uses L1 on multi-hit moments and L3 only on boss eruptions.

**Where the recommendations differ from the reference**
- Hitstop: the reference shows none. The 33-50 ms values are an optional addition; set them to 0 for a strict match.
- The basic loop (567 ms average) is faster than the measured 700 ms, because ours is short melee hits rather than a throw.
- The core skill cost only 7% of the globe in the reference, on a buffed build. A 20-25% cost with +8% per basic hit suits a new kit better.
- Three evade charges returning in ~2 s is also gear-boosted. For early game, 2 charges at 3-4 s is a sensible start.

**Art direction**
- Impact is carried by brightness: 2-3 frames near white, then warm gold, then smoke for ~0.5 s.
- Damage numbers do not drift upward. They appear big, shrink in ~100 ms, undershoot to 0.91x and stay still.
- Number size and colour are independent signals: large = important hit, yellow = crit, cyan = overpower.
- Boss lava starts as thin dim cracks and turns to thick bright lava at the damage moment. That area jump (3-5% to 20-30%) is what makes the timing readable.
- Corpses and debris stay and build up; do not clear them quickly.

**Gaps and cautions**
- No clean enemy melee windup was found. One enemy slash (677.45-677.52) had a ~4-frame red streak, but its windup was hidden.
- Hitstop on individual small enemies cannot be fully excluded, because impact glow covers them for 2-5 frames.
- Metre values depend on the 67 px/m estimate (hero ~95 px tall, assumed 2.0 m, camera pitch ~45 degrees from ring ellipses). Rescale if the camera agent reports a different value.
- Single-sample items: basic cadence, elite ring, elite bomb, small-number scale curve. Treat as +/-10%.
