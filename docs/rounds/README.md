# Rounds

How MOURNGATE gets better without getting worse. The method is that of [fatih/grok-5-gamedev](https://github.com/fatih/grok-5-gamedev) (text and prompt templates CC BY 4.0, Fatih Arslan), fitted to this project: short rounds, one switch per change, a critic who did not build it, a blind vote, and a comparison with the start.

## One round

1. **Critique.** Somebody who built nothing takes pictures and ranks at most five faults.
2. **Build.** Each change gets a switch of its own in `src/game/core/looks.ts`. A mild and a strong version are cheaper than one good guess.
3. **Shoot.** `node scripts/rounds/shoot.mjs --out artifacts/rounds/<name> --look <switch>` photographs the same frozen moment without and with the change; `--film 8x50 --replay` does so for what moves. A switch that is read when an effect starts needs `--replay` for a still too. `zoom.sh` enlarges the middle of a film. A new model has no switch: shoot without `--look` once with the old file and once with the new one, and name the pictures `.old.jpg` and `.new.jpg`. When it stays, `pnpm assets:manifest` brings the asset list up to date; the release stops on an old one.
4. **Vote.** `node scripts/rounds/ballot.mjs make` shuffles the pairs, `tally` counts; every judge gets the same brief, `judge.md`, and the result goes into `votes.md`. An obvious fix needs one reviewer instead.
5. **Keep or drop.** The rule stands before the vote. What lost is taken out of the code and stays in the record with its votes, so that nobody tries it again.
6. **Compare with the start.** `node scripts/rounds/drift.mjs` fails when brightness, contrast, fine detail or edges have moved too far from the first build, also in many small steps. `node scripts/parity/screen.mjs` compares with the reference; run it after every round that changes the picture, and compare a miss with the commit before.

## The rule of a vote

* At least three judges, each with the pairs in an order of their own, sides swapped between them, and one pair of identical pictures.
* **Keep** with more than two thirds of all votes, a majority of the judges, and no scene type in which the old picture has more votes. "Same" counts for the old picture.
* **For repairs and speed**, a tie is enough: the old picture stays below a third of the votes and no scene type loses.
* A judge who nearly always picks one side does not count. If half of them were sure about the identical pair, the vote is void.
* Judges read `docs/taste.md`, see whole frames, and learn neither what was changed nor which side is new.

## Who owns what

| System | Code | Record |
|---|---|---|
| Light and surfaces | `render/stage.ts`, `render/lights.ts`, `render/materials-env.ts`, `render/terrain.ts` | `light.md` |
| Blows and effects | `vfx/`, `render/telegraphs.ts`, `render/weapon-trail.ts`, `render/decals.ts` | `blows.md` |
| Bodies and places | `render/crowd.ts`, `render/hero-view.ts`, `render/level-view.ts`, `systems/levels/` | `bodies.md` |

One heavy job at a time: pictures go through `scripts/slot.mjs`, because this runs on somebody's desktop.
