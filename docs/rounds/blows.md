# Blows and effects

## Critique of 2027-01-01

- **Verdict: CONTINUE.** Single frames look expensive. In motion the sword and its light are two different things, struck bodies hardly move, and the ultimate hides the hero.

- **What already works.** The pale flash on every struck body is clear and lasts two or three frames. The white of the core skill is over after two or three frames (above luma 230: 1.2 to 1.5 % of the frame at 0 ms, 0.4 to 0.6 % at 34 ms). In the first toll of the ultimate in the crypt the hero stands dark against the white. Enemy meteors and the rims of warnings read well on snow and in the crypt.

**How it was looked at.** Four runs, all below `artifacts/rounds/critic-blows/`: `sheets/` (9 frames, 50 ms apart), `frames/` (12 x 17 ms), `long/` (36 x 17 ms), `full/` (56 x 17 ms). `crops/` has enlargements. Positions are x,y in one tile of 640 x 360. Causes were read in the code. None was proved by switching something off, so they are guesses, some of them strong. The blows of the Rimebinder are not judged: in the four films of `frost-fight` he only ran and dodged. Wystan was not filmed. All pictures were taken before the switches `tongues` and `rims` came into the code.

- **Defects**

  1. **A ribbon flies without the sword.** `long/pack.4` and `long/pack.1`, second swing. Contact is at 425 ms. From 289 to 340 ms a pale bar hangs still in the air at 380-410,127-137. From 357 to 408 ms it sweeps from three o'clock to six o'clock, while the steel points straight up. At 408 ms the bright head is at 327,210 and the tip of the sword at 355,97: about 230 px apart at 720 lines. The head has passed the struck votary at least 50 ms before the votary is hit. The true ribbon starts at 425 ms and is thinner and dimmer than the false one. Third swing, `full/core.4`: the bar hangs from 476 to 578 ms. Against the boss, `sheets/cantor.4`: it hangs from 200 to 300 ms.
  2. **The core skill has two arcs, and neither lies on the blade.** `frames/core.3`, 0 to 68 ms. One thin arc comes from behind, 305,75 to 365,180. In `core.4` it crosses a hauler who is not hit. One fan stands at 370-435,140-220 and ends in a hard straight white edge. The sword points to five o'clock. With disc, ring, stars, slivers and flames there are seven shapes for one blow.
  3. **Bodies do not answer the two light swings.** `long/pack.4`, 408 to 595 ms. The votary at 437,140 flashes at 425 and 442 ms. It moves by 6 px at 720 lines at most, is back within 2 px at 493 ms, and keeps its pose. With effects off nobody could tell that it was hit.
  4. **Burning bodies wear a pale block.** `full/core.3`, 204 to 612 ms, at 371-391,150-170, and `full/core.4`, 204 ms, at 357-386,180-200. The flame is cream-white, about 40 to 60 px wide at 720 lines, with a flat cut at the bottom and often straight sides. It hides the legs and hips of the target. On the boss the same flame shows as a brown rectangle beside his body (`long/cantor.1`, 0 to 408 ms, at 345-370,135-170).
  5. **The second and third toll are louder than the blow.** Share of the frame above luma 230 in `full/ultimate.3`, `full/ultimate.4`, `full/snow-fight.3` and `full/snow-fight.4`:

     | Toll | Peak | Frames at 3 % or more |
     |---|---|---|
     | First, the blow | 3.6 to 4.8 % | 2 to 3 |
     | Second | 4.4 to 6.0 % | 6 to 7 (about 100 to 115 ms) |
     | Third | 3.5 to 6.2 % | 2 to 5 |

     The first row leaves out `snow-fight.4`, which starts after its first toll.
  6. **A pillar stands in front of the hero.** `full/ultimate.3`, 799 to 901 ms: 72 to 39 % of the hero's box (305-340,122-182) is above luma 215, for seven frames, about 115 ms. `full/snow-fight.4`, 697 to 816 ms: 52 to 27 %, for eight frames. This happened in two of four ultimates. In `full/snow-fight.3` the first toll hides him too, from 17 to 68 ms, under white, blood and eight damage numbers. The numbers then stay on his head and shoulders until about 350 ms.
  7. **The ultimate covers warnings.** `full/ultimate.3`: the red fill under the hero is gone from 0 to 85 ms (saturation of the floor at 340-365,200-220: 0.06 at 0 ms, 0.22 at 68 ms, 0.41 at 102 ms). It goes again with the second toll. Two white rings lie over the near half of the rim. That blow lands at about 300 ms, so the player loses a good quarter of the time that is left. During the core skill warnings stay readable, apart from a piece of the rim at four o'clock for about 50 ms (`frames/core.4`).
  8. **The core skill leaves a black hole.** `full/core.4`, box 400-460,250-300: the snow falls from luma 92 to 34 at 408 ms and 28 at 544 ms. Then 76 % of its pixels are below 30. Enemies are dark by rule, so they have nothing to stand out against.

- **Fixes, ranked by impact on the player**

  1. **One ribbon per swing, and it belongs to the steel.**
     - On screen: every basic swing and every core skill, two or three times a second, in every fight of the knight.
     - Change: keep the ribbon that follows the real blade and make it the bright one. Take the painted arc out of the basic attack and the core skill. If it must stay, start it at contact and at the angle of the blade. Nothing may glow during the wind-up except the blade.
     - It worked when: in `--film 36x17 --scenes pack --seeds 1,4` no ribbon is visible before the sword moves, and its bright head is never more than 20 px (720 lines) from the steel.
     - Likely place: `vfx/presets/penance.ts` (`smear`, which runs on its own clock and starts 60 ms before the hit) and `vfx/presets/cindercleave.ts` (`blade`). In `vfx/presets/looks.ts`, `smear()` lights its `edge` line also while `head` is still 0. That would explain the hanging bar: it is there for 136 ms, and the wind-up is 130 ms. The true one is `render/weapon-trail.ts`.

  2. **Let the body take the light blows.**
     - On screen: two of three basic swings, on every enemy.
     - Change: a short twist and lean away from the blow, in the picture only. Full in one or two frames, gone in about 120 ms. No hitstop, no interruption, no change in the simulation. Haulers and the boss get a small one.
     - It worked when: in `long/pack.4` a struck votary or husk changes its outline by at least 8 px at 720 lines between 408 and 459 ms, and a judge can point at the struck bodies in a film without sparks, flash and numbers.
     - Likely place: `render/crowd.ts` (`animate`, `emit`), started by the hit. Today `sim/combat.ts` calls `flinch` only from weight "medium" on, and the first two steps of Penance are "light" with a push of 0.6 and 0.8.

  3. **Flames on a burning body, not a block in front of it.**
     - On screen: three seconds after every core hit, so most of a fight, on several bodies.
     - Change: let the flame fade out before it reaches the sides and the bottom of its card. Make it narrower, lower and more orange at the edge, and leave the legs visible. Near white belongs to the moment of the blow.
     - It worked when: in `full/core.3` and `full/core.4`, 200 to 600 ms, no straight edge is left, the legs of the target can be seen, and no flame on a body is above luma 200. In `long/cantor.1` no rectangle stands beside the boss.
     - Likely place: `vfx/presets/live-afflictions.ts`, `Kind.Burn`. Flame and soot do not reach zero at `x` = 1, and the card is 3.6 radii wide.

  4. **The ultimate: first toll loudest, hero and warnings always visible.**
     - On screen: once in 42 seconds at most, but for more than a second, and when most enemies are near.
     - Change: the second and third toll get less white than the first and are bright for three frames at most. No pillar may stand between the camera and the hero. Warnings are drawn above the hero's rings and ground light.
     - It worked when: tolls two and three stay below 3 % above luma 230 after the third frame. The hero's box is never more than 25 % white after the second frame of a toll, with seeds 1 to 6. The red fill of a warning keeps a saturation above 0.35 in every frame.
     - Likely place: `vfx/presets/requiem.ts` (`toll` adds `R.goldFlash` for the later tolls, `foot` turns the pillars by a random angle, `strike` drops four at once). Draw order: warnings are at 11 in `render/telegraphs.ts`, hero ground effects at 20 to 24 (`Order` in `vfx/shared.ts`).

  5. **Keep a floor under the scorch.**
     - On screen: after every core skill, for at least half a second, in the place where the next enemies stand.
     - Change: keep the dark layer under the fire while it burns, then let it go back to a brown stain in which the stones can be seen.
     - It worked when: the box 400-460,250-300 in `full/core.4` never falls below luma 45, and less than 30 % of its pixels are below 30.
     - Likely place: `vfx/presets/cindercleave.ts` (`scar` with alpha 0.72, and three `scorch` decals on top) and `render/decals.ts` (`scorch` with alpha 0.88).
