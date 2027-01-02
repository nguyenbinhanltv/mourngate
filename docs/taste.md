# Taste

What the owner has decided about MOURNGATE and what the rounds have taught. Everybody who changes the look or the feel reads this first, and so do critics and judges. The method is in `rounds/README.md`.

## The short version

1. The fight comes first. In every frame the player finds the hero, those who threaten him and the danger on the ground, in that order.
2. Fast and light: no hitstop anybody could notice, no slow motion, no waiting. Weight comes from flash, ring, number and body.
3. The floor is rich, the air is hazy, the edges are dark. The world is almost colourless, and colour means something: red-orange is danger, pale gold is the hero's power, a thin amber line is loot.
4. Everything is our own: names, models, icons, texts, sounds. No generated pictures.
5. Better, not more. A round improves what is there; a new feature needs the owner.

## Decided

These are settled. A critic who argues against them is overruled.

| Decision | Where it is written |
|---|---|
| Camera at 47.7 degrees, hero 110 px tall at 720 lines | `reference-manifest.json` |
| The camera hardly shakes: not at all for a basic hit, one pulse of 0.14 % of the screen height for the last blow of a combo or the core skill, 0.7 % at most, for the ultimate and for the phases and the death of a great enemy | `reference-manifest.json`, "shake-l1" to "shake-l4" |
| The measured looks of snow, crypt and choir: brightness, share of near-black, saturation, fine detail. `pnpm parity` passes before and after every round | `reference-manifest.json`, "grading" |
| Crypt and choir are dark places. At most 30 % of a frame may be near black | `art-bible.md`, 1.2 |
| Snow is mid-grey, never white and never glowing | `art-bible.md`, 1.1 |
| The impact of a blow is near white for two or three frames, then cools through gold to dusty rose | `art-bible.md`, 5 |
| Enemies are darker than the lit floor. Glow on a body means "about to act" or "elite" | `art-bible.md`, 3 |
| Warnings are never dimmed, covered or made prettier at the cost of being read | `art-bible.md`, 5 |
| Red light on the floor is a warning and nothing else. What is to be taken glows in another colour, and has the shape of a thing | `votes.md`, round 35 |
| Blue outlines show bodies behind things; a pale net of holes opens a pillar in front of the hero (open since round 14, which lowers the pillar instead: `rounds/queue.md`) | `expansion-roadmap.md` |

## How to fail

Both ways count against a picture.

* **Harsh:** crunchy texture, black that swallows shapes, sparkle, white areas without a shape in them, everything sharp at once.
* **Veiled:** grey fog over the fight, flat light, blurred surfaces, bodies and floor in one tone.

## Learned

What won and what lost, with the votes, is in the record of each system in `rounds/`. What holds for all of them:

* Taking away wins more often than adding. Seven of the first thirteen changes won, and six of them remove or weaken something: fire without a body, a mirror on the floor, a second arc, soot, pale cards of flame, pillars that stand too long.
* A player does not see what happens to one body for a tenth of a second, nor a life bar that moved. The two changes together had one vote out of 24.
* In a dark scene a strong edge on an enemy helps, even one that looks like noise in a bright scene.
* Light that gathers round the fight helps in a wide dark hall and is not seen anywhere else.
* A shaft of light that has an outline is a tube.
* What flies needs a shape of its own before it needs light. Ice with a form beat a brighter cloud 30 to 0 (round 18).
* The white arc behind the steel is the force of a swing. Cooler or shorter lost 0 to 24 (round 17).
