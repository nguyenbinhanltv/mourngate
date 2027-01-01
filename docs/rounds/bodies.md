# Bodies and places

## Critique of 2027-01-01

Pictures: `artifacts/rounds/critic-bodies/still` and `film`, seeds 3, 4, 5, at 1280 x 720 and one device pixel per pixel. Positions are (x, y) in the single picture. One metre of ground is about 72 px wide. On a dense screen the fine points named below are smaller than here. The bot played; a person may press Change of Vow less often. No scene shows the hero waiting, so that pose was not judged.

- **Verdict: CONTINUE.** Single bodies and single props are good enough for a shipped game. The crowd is not: in a fight one cannot count the enemies, and the hero is often the second or third thing one finds.

- **What already works.** The hero is found at once when he walks: white cloth, red cloak, wheel behind the head. Running sideways, evading and striking read from his pose (`film/snow-walk.3`, `film/hall-fight.3`, `film/pack.3`, sword up at 320 ms, blow at 400 ms). Votary and hauler are known by their outline alone. `snow-walk.4` is a composed place: bell tree, well, graves, and quiet snow to the left. Pillars open when they stand before the hero.

### Defects

1. **Cold turns bodies into wire.** Every fight of the bot, 9 of 9 pictures. Chilled and frozen enemies are covered with bright blue and lilac points, one or two pixels wide, on every fold.
   - `hall-fight.4`: two soldiers at (1040, 240) are one blue tangle with two bars. Another is at (590, 360).
   - `crypt-fight.4`: husk at (535, 380), votaries at (335, 340) and (905, 340). `crypt-fight.3`: husks around (550, 295).
   - Share of pixels that stand out from their neighbours by more than 18 luma: chilled husks 10.0 % and 14.3 %, plain husks 1.1 to 1.9 %.
   - The kinds lose their colours, and the net competes with the real warning. `taste.md` allows glow on a body only for "about to act" and "elite".

2. **Life bars lie on the hero and on each other.** A bar lies on his body or touches it in 6 of 12 fight pictures: `snow-fight.3` (655, 248) across his head, `pack.4` (642, 330) with a 13 on top, `crypt-fight.4` (651, 254) and (667, 281), `crypt-fight.5` (603, 297) and (659, 306), also `crypt-fight.3` and `pack.3`.
   - `crypt-fight.3` has ten bars. Two of them join into one from x = 482 to 564 at y = 238.
   - All common bars are 42 px wide, for a husk and for a hauler, so they do not say whose they are.

3. **Clutter is spread evenly.** There is no quiet ground, and often no point the eye goes to.
   - `snow-walk.3`: more than ten things of similar size at similar distances in the lower two thirds. The same fallen pillar lies at (385, 465), (975, 320) and (1145, 420).
   - `hall-walk.5`: six dead bodies and about as many heaps of bones, most of them around the hero at (640, 310).
   - Measured in the level data: 99 % of the open floor is within 2.1 to 3.3 m of a prop, in the campaign and in halls 403 to 405. The art bible asks for 9 m of fighting space.
   - 10 of the 16 measured campaign screens hold 45 to 59 small pieces. The art bible says 25 to 40.
   - Dead bodies of the scenery have the size and tone of fallen husks: `crypt-fight.4` (400, 305) and (425, 465). In a fight they count as enemies for a moment.

4. **Husks stand in each other.** A husk is drawn 90 to 125 px wide. His place in the ring around the hero is 0.86 m, about 62 px.
   - `pack.4` (510, 320): husk and soldier share one outline. `snow-fight.3` (700, 340): three bodies, one shape. `crypt-fight.4` (690, 290): hero and at least two husks, one shape.

5. **The crypt has holes and black slabs.** Beyond the walls lies one flat colour with a ruler-straight edge.
   - `crypt-walk.3` from (1000, 312) to (1280, 610), 7.9 % of the picture. `crypt-walk.5` at the left and lower left, 7.6 %. `crypt-fight.5` at the right, 6.3 %.
   - It has luma 22 with a spread of 1.5. The wall tops beside it have 4 to 6, so the nothing is brighter than the wall.
   - Wall tops near the camera are black without any form: `crypt-walk.3` (525 to 1280, 580 to 720), `hall-fight.4` (815 to 1210, 565 to 720). `crypt-walk.5` has 31.1 % near black; the limit is 30 %.

6. **Smaller, seen in few frames, no fix ranked.**
   - Running away from the camera looks like standing. In `film/snow-walk.4` the cloak stays a closed triangle, 74 to 82 px wide and 60 to 70 px high, for 640 ms.
   - Headstones seen from the side are black planks: `hall-walk.5` (1008, 428) and (1235, 355), `hall-fight.5` (1042, 410).
   - The boulder in `snow-walk.3` (655, 410) is wider above than below and seems to stand on a pebble.
   - The snowed tomb slab in `hall-walk.5` (800, 335) is a blank rectangle.

### Fixes, by impact on the player

1. **Make cold a tint, not a net.** Closed in round 8: voted on three times and lost, see `votes.md`.
   - Touches: nearly every fight. Change of Vow chills for 3 s and is ready every 6 s; the second hero chills with his basic attack.
   - Change: take the cold rim from the smooth normal of the mesh, not from the normal map, and cut its strength to about a third. Let the tint of the skin carry the state and keep half of the body's own colour. Show "frozen" with ice or mist at the feet.
   - It worked when: chilled husks have less than 3 % standing-out pixels in `crypt-fight.3` and `.4`, and somebody who sees the picture for two seconds counts the enemies right.
   - Place: `render/crowd.ts`, `crowdMaterial`, the emissive line with `frozen` and `chill`, and `fresnel`. That this line draws the net is read from the code, not proved by switching it off. That the normal map breaks it into points is a guess.

2. **Keep life bars off the hero and apart.**
   - Touches: every fight with hurt enemies, 9 of 12 fight pictures.
   - Change: a bar that would meet the hero's box on the screen goes to the feet of its enemy. Bars that touch are pushed apart. Width follows the kind: husk about 29 px, hauler about 50.
   - It worked when: no bar meets the hero's box and no two bars are closer than 3 px in `crypt-fight`, `snow-fight.3` and `pack`.
   - Place: `ui/nameplates.ts`, `Nameplates.draw` and `drawCommon`. Cause, by geometry: bars hang at head height, and the head of an enemy just below the hero is drawn over the hero's body.

3. **Gather the clutter and leave quiet ground.**
   - Touches: all playing time outside the boss arenas.
   - Change: keep a disc of 4.5 m radius around each group of enemies free of litter and dead bodies. Put what is taken away into heaps at walls, pillars and one landmark per screen. Do not fill the gaps in the middle of a room. Keep two copies of a large piece 8 m apart. Turn headstones to within 30 degrees of the camera.
   - It worked when: the largest free circle on each screen has a radius of at least 4.5 m, no screen has more than 40 small pieces, and `pnpm parity` still passes. Fine detail may fall, so check it first.
   - Place: `systems/levels/builder.ts`, `scatter`, `fillGaps` and `ELBOW`; calls in `levels/mourngate.ts` and in `fillRoom` of `dungeon-gen.ts`. Proved by reading: `fillGaps` puts a piece wherever nothing lies within 2.6 m, and `ELBOW` exists "so that they never clot".

4. **Give each body its own place.**
   - Touches: every fight with four or more melee enemies.
   - Change: six striking places instead of eight, and about 0.45 m of free space instead of 0.16 for those who wait. The limit of four blows at a time stays, so the fight should not get harder or easier; check this with the bot.
   - It worked when: in `pack.3` and `pack.4` no husk is covered by another for more than a quarter of his width.
   - Place: `sim/tuning.ts`, `AI.innerSlots`, `AI.personalSpace`; `moveBody` in `sim/enemies.ts`. The numbers are read from the code; that these two values are enough is a guess.
   - **Done in round 9, in part:** 0.45 m of free space, and bodies that touch push harder. Six places instead of eight changed nothing that could be measured, so there are still eight. Half hidden bodies went from 23 to 19 % only. What is left is probably the camera, which sees one behind the other; not measured.

5. **Close the holes of the crypt.**
   - Touches: the side aisles and outer rooms of crypt and halls; 3 of the 6 campaign crypt pictures.
   - Change: let the ground outside fall away into darkness: below the floor a plane of rough rock or water that fades to luma 8 or less within 2 m of the edge. Give wall tops near the camera a faint edge of light, luma 12 to 18, so that they read as stone.
   - It worked when: no flat area brighter than luma 12 is larger than 1 % of a crypt picture, and near black stays below 30 %.
   - Place: `render/stage.ts`, `scene.background = U.voidColor` (proved: one colour, nothing else is drawn there). Wall tops: `render/materials-env.ts`, the block "Tall pieces nearer to the camera than the hero" (a guess).
