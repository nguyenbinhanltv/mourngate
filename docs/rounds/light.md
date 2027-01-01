# Light and surfaces

## Critique of 2027-01-01

**Verdict: CONTINUE.** Empty rooms look like a finished game. Fights in the dark do not yet. In the crypt, the halls and the choir the light falls on the corners, and many enemies are as bright as the floor they stand on.

**What already works.** Keep it. Snow is mid-grey, and bodies and blows read on it at once. The hero is found at once in almost every frame. Braziers and big candle clusters in the crypt light the stone around them (`crypt-walk.4`, `crypt-walk.3`), and the shaft in `b/hall-walk.7` lands on the floor as it should.

**How this was measured.** 39 pictures: nine scenes with seeds 3, 4, 5 and four scenes with seeds 6, 7, 8 (names with `b/`). They are in `artifacts/rounds/critic-light`. Brightness is luma from 0 to 255. Positions are pixels in 1280 x 720. Body and ground are medians of boxes placed by hand, so read single ratios as plus or minus 0.1. "Near the hero" is an ellipse of 250 x 175 px around (640, 320). Shares of playing time are estimates; nobody has counted. The first set (27 pictures) was finished before anybody changed the code of this round. The second set (`b/`) was taken while the switch `puddles` was being added, and I do not know whether it was on. So every number for a pale slab below comes from the first set. The white spots under the braziers are in both.

### Defects

**1. Living enemies sink into dark floors.** The art bible wants a body at 0.65 of its floor or less, and none between 0.85 and 1.15. I measured 28 bodies in eight dark fights (crypt and halls). Only 7 are at 0.65 or less. 7 are inside the forbidden band, and 8 are brighter than the floor.

| Picture | Who and where | Body | Ground | Ratio |
|---|---|---|---|---|
| `b/hall-fight.7` | votary (360, 220) | 22 | 23 | 0.95 |
| `b/hall-fight.7` | votary (357, 352) | 25 | 29 | 0.85 |
| `b/hall-fight.7` | soldier (815, 207) | 29 | 28 | 1.04 |
| `hall-fight.3` | votary in the shaft (297, 170) | 98 | 103 | 0.95 |
| `crypt-fight.3` | votary (782, 187) | 31 | 30 | 1.03 |
| `hall-fight.4` | two soldiers (870, 177), (950, 175) | 30 to 32 | 25 | 1.2 to 1.3 |

* `b/hall-fight.7` is the worst. About ten enemies stand around the hero, and I found several only by their candles and life bars. The two soldiers of `hall-fight.4` have no life bar yet and take longer than a second.
* Dead props do it better than the living. Nine corpses on the floor have ratios from 0.29 to 0.59, for example (842, 352) in `hall-walk.4` with 13 on 46. So the darkest and clearest body in the frame is often one that does not matter, like the one at (645, 477) beside the hero in `hall-fight.3`.
* Chilled enemies are easier to find, because they get a blue edge. But that edge breaks into single bright pixels and looks like wire: (1040, 240) in `hall-fight.4`, (430, 260) in `b/crypt-fight.8`.
* In the choir both bosses are found at once. Only the lower half of Osmund melts into the floor in `cantor.4`: robe (770, 455) 45 on 39.

**2. The brightest light is often not on the fight.** In 9 of 18 dark fights less than half of the brightest 1 % of pixels lies near the hero. Where the share is high, an explosion or a skill makes it, not the light of the place.

* `b/hall-fight.7`: floor in the fight 37, floor at the brazier (1085, 585) 81. The two braziers in the lower corners hold 46 % of the brightest pixels, the fight 38 %.
* `cantor.3` and `cantor.5`: 21 % and 22 % near the hero. The floor in the fight has a mean of 57 to 59, the ring around it 51. That is no pool of light.
* `crypt-fight.4`: 41 %. The brazier at (900, 480) competes with the hero, who is buried in the pack at (645, 300).
* All six fights in the snow are fine (54 to 97 %).

**3. Wet floor shows white spots and white slabs.** They look like lamps or holes, not like wet stone.

* Two white spots lie below the far braziers in all nine boss pictures, for example (350, 208) and (1105, 204) in `cantor.4`. Peak 225 to 241, floor beside them 56 to 62.
* Single slabs turn pale up to their joints while their neighbours stay dark: (998, 446) in `crypt-walk.5` with 200 on 86, (612, 450) in `wright.3` with 123 on 52, (600, 440) in `cantor.5` with 91 on 29, (890, 605) in `arena.5` with 85 on 37.
* Small candle clusters in the choir do the opposite: they light nothing. The floor at (350, 407) in `cantor.4` is 52, further away it is 61.

**4. Burn marks are black holes under the fight.** At least 5 of 24 fights have one. The pattern of the floor is gone in it, and nothing can be darker than it.

* `b/crypt-fight.7` (860, 630): 6, floor beside it 32. A husk at (750, 630) has 9 and is nearly invisible.
* `b/crypt-fight.8` (465, 580): 8 on 76. `b/hall-fight.8` (440, 295): 26 on 101, the largest dark shape in a snow picture. `wright.5` (515, 480): 16 on 41.

**5. Shafts in the upper part of the picture end in the air.** They look like a green cloud with a round end.

* `crypt-fight.3`, `.4`, `.5` and `crypt-walk.3`, `.5`: a blob at the top edge, for example (620, 60) in `crypt-fight.4` with 67 on 26. No slab shows in it, and the floor right below it is 30, no brighter than the rest.
* `hall-walk.3`: the beam (435, 100) has 105, its pool (420, 220) only 86. The right half of the beam stops at (520, 190) with a round edge over unlit floor.
* Pools near the hero have 71 to 85. The manifest asks for 90 to 130 (`crypt-shaft`).

**Seen once or twice, no fix proposed.** In snowy halls a carpet lies as a noisy strip with straight edges, (0 to 715, 327 to 430) in `b/hall-walk.6` and (0 to 330, 195 to 275) in `b/hall-fight.6`.

### Fixes, by impact on the player

**1. Make every living enemy stand out from a dark floor.**
* Share: all fights in crypt and halls, about a third of playing time.
* Change: keep the bodies dark and give them a thin, smooth, cool edge from behind and above. It must stay far below the glow that means "about to act". Limit the light on bodies in dark zones, as is done for Wystan. Thin the shaft in front of every enemy, not only in front of the hero and the boss. Make dead props flatter and closer to the floor, about 0.75 of it.
* It worked when: in `hall-fight` and `crypt-fight`, seeds 3 to 8, nine of ten living bodies are at 0.65 or less, none is between 0.85 and 1.15, and no prop is darker than the enemies near it. A judge points at every enemy of `b/hall-fight.7` within a second.
* Place: `crowd.ts`, the edge term `U.ambient * edge * 0.14`, `LOOKS`, and `limited(KNEE, SHOULDER)`. `fixtures.ts`, `veil` in `shafts()`, which knows only `U.hero` and one `U.foe` (read in the code). Guess: the blue edge looks like wire because it follows the normal map pixel by pixel.

**2. Move the light to the fight.**
* Share: the same fights and both bosses, about 40 % of playing time.
* Change: when enemies are close, raise the hero's light over about half a second so that the floor under the fight becomes the brightest floor in the picture. Lower lamps further than about 8 m at the same time. The mean of the frame stays where it is.
* It worked when: the floor in the fight is at least 1.4 times the ring around it (now 1.1 in the choir), and more than half of the brightest 1 % lies near the hero in at least 15 of the 18 dark fights. `pnpm parity` passes.
* Place: `heroI`, `heroY` and `lamps` in `MOODS` (`stage.ts`), `PooledLights.update` and `HeroLight.update` (`lights.ts`). They know the zone but not whether there is a fight (read in the code). Do it together with fix 1, or the bodies become brighter with the floor.

**3. Take the white out of the wet floor.**
* Share: every boss fight, and many frames in crypt and halls.
* Change: limit what the floor mirrors, so that a wet slab is a soft streak in the colour of its flame. Let wetness run over the joints. Give the candle clusters of the choir a small warm pool.
* It worked when: no floor pixel outside of effects is above 150 in `cantor`, `wright` and `arena`, no slab is above 1.5 times its neighbours, and the floor at a candle cluster is at least 1.3 times the floor 1.5 m away.
* Place: `materials-env.ts`, `puddle`, `rough` (down to 0.16) and `smooth`; `wet: 0.7` in `MOODS.boss`. Bodies have a limit on reflected light and the floor has none (read in the code). That this makes the spots white is a guess.

**4. Let the floor show through burn marks.**
* Share: about one fight in five here, always where the player looks.
* Change: a dark, broken rim and a thin middle, never below half of the floor around it.
* It worked when: the darkest quarter of a mark is at 0.5 of the floor beside it or more, and the joints of the slabs can be seen through it. Shoot `crypt-fight` with seeds 7 and 8, `hall-fight` with 8, and `wright` with 5.
* Place: `decals.ts`, `scorch` with colour `0x0c0a09` and alpha 0.88. Guess: overlapping marks add up to black. The record of blows and effects owns this file, so agree on it there.

**5. Let every shaft land.**
* Share: most rooms in crypt and halls while walking, in the upper third of the picture.
* Change: tie the beam to its pool. The pool is always brighter than the beam, has the shape of an ellipse, and shows the slabs. Where haze swallows the pool, the beam fades as well.
* It worked when: the pool is at 90 to 130 and at least 1.2 times the beam in `hall-walk.3`, and no blob without a floor is left in `crypt-walk.3`, `crypt-walk.5` and `crypt-fight.4`.
* Place: `shafts()` in `fixtures.ts`. The beam ignores the intensity of its light: `ShaftSpec` carries only place, radius and colour, while levels set 15 to 110 (read in the code). Guess: haze and fog hide the far pool but not the beam, which is added on top.
