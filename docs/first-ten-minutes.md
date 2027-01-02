# The first ten minutes

A stranger had eight skills, a tree, a bag and a map in the first second, and nobody told him a key. Now he wakes on the causeway with three things: he can strike, step aside and drink. Each other skill burns as a small pale flame over the pack that asks for it. The pack wakes, the skill flies to him, and one line says its key. After the first hall of the undercroft he has everything, and from then on the game is the one it was.

Only somebody without a saved game gets this. Whoever played before sees nothing of it.

What is **not** built is the night before it: a hero in full strength before the sealed door who falls to three strokes of a bell. It was planned as the third step, the beginning is whole without it, and the last section says where it joins on.

## 1. How a skill is missing

`Profile.strength` is one byte, one bit per `SkillSlot` (`systems/strength.ts`). `FULL` is 255, `WAKING` is 193. It belongs to the save and not to a class, because both classes have the same slots.

| Who | Gets |
|---|---|
| no save and no backup, or a save that was just erased | `newcomer()`, 193 |
| a save or a file from before this, or nonsense in the field | `FULL` |
| save and backup both broken | `FULL`. He has lost enough |
| any road but the campaign: undervault, daily, vigil, trial, yard | `FULL`, for good (`Game.startRun`). Nobody runs against a clock or a friend with half a hero |
| `?test=1`, `?debug=1`, `?vfx=` | `FULL`. `&strength=193` shows one who has just woken, `&strength=own` leaves the save alone |

`createProfile()` is still a whole hero. Tests, reports and the bot build on it, so only the two places for a stranger call `newcomer()`.

In the fight the mask is `HeroSim.skills`. One line in `denial` (`sim/hero.ts`) refuses a missing skill, and the bot asks the same bit. With a full mask nothing else of this runs: 24 whole runs, campaign, undervault and vigil with both classes, are the same step for step as before.

## 2. How it comes back

`sim/waking.ts`, with the packs in `EMBERS` of `systems/levels/mourngate.ts`:

| | Skill | Flame over | Why there |
|---|---|---|---|
| 1 | core | the well | husks climb out in a ring, and it takes half of them |
| 2 | ultimate | the procession before the great door | they stand close together |
| 3 | tactical | the threshold, or the walk in the east | the oathbound keep away and throw |
| 4 | guard | the first pack of the nave | husks in front and bolts behind them, at once |
| 5 | change | the second | the first haulers take long to fell |

* **Nothing lies on the ground.** A thing can be missed, and nobody reads in a fight. He only has to meet the pack.
* **The order holds on any way.** Whatever pack he meets first brings the core skill. The altar stands at the end of every list, because nobody gets past it.
* It is ready and paid for when it arrives, 0.6 s after the pack has woken, and the next one waits 6 s. It waits for a hero who fell.
* The first three lie before the first gate. With the basic skill alone the yard is not to be won: when this was planned the Rimebinder fell in all of eight runs, even in the hands of the bot.

**Softer, and he is not told** (`wake`, `LevelDef.waking`): the causeway has 6 husks instead of 8, and every blow takes a quarter less until he has everything. His own body of ash lies before the great door, so the map leads him there without a word, and its blessing reaches him with the pack that waits there.

## 3. What he sees

* **The bar** (`ui/hud.ts`): bare iron without a picture or a key. A dimmed picture would read as a skill that rests. Pressed, it says "It has not come back yet".
* **The flame** (`watchSkills` in `vfx/system.ts`): pale gold, because it is his own power; red-orange is danger and an upright line is loot. Motes alone were lost in the snow, so it has a sprite of its own (`E.ownFlame`), and the nearest one breathes light.
* **The line** (`ui/lead.ts`): a key and what it does, over the bar. It speaks only of what he has not done yet and goes when he has done it, at the latest after 12 s. It stops nothing. The keys are painted by what paints the bar, so a changed key, the arrows and the gamepad are right; an action without a key gets no line. Names of loot keep above it.

| Line | When |
|---|---|
| Walk, Strike, Evade | he stands for 2 s; fights for 1.5 s without a blow; was hit |
| the name of a skill | it has come back. Once more when another pack wakes and he still has not used it |
| Drink | below 40 % of his life |
| Character, Skill tree | the first item, the first level, as soon as nobody has been awake for 1.5 s |

* **Panels**: the tree dims what is missing and its tip says so. The mark for a free point is quiet until his first level. The list of roads says that another road gives everything back.
* **The way out**: the pause has "Take all skills at once". Whoever knows such games should not have to wait.

## 4. Measured

`pnpm exec tsx tests/first-report.ts` plays it with the bot and with a clumsy one: everything a quarter of a second late, one evade in four, skills in six of ten seconds. **That is a model and no person.** Seconds after the waking, the middle and the tenth to ninetieth percentile:

| | Bot, Penitent | Bot, Rimebinder | Clumsy, Penitent | Clumsy, Rimebinder |
|---|---|---|---|---|
| core | 7 (6-8) | 10 (9-11) | 10 (8-16) | 13 (11-27) |
| level 2 | 13 (9-16) | 20 (18-25) | 20 (12-28) | 28 (21-46) |
| ultimate | 19 (14-30) | 21 (16-38) | 22 (15-47) | 30 (18-56) |
| tactical | 16 (13-28) | 27 (16-42) | 28 (15-42) | 47 (19-73) |
| undercroft | 61 (45-72) | 69 (48-78) | 95 (56-116) | 96 (62-143) |
| guard | 64 (47-74) | 74 (52-80) | 104 (71-127) | 103 (65-161) |
| change, so everything | 72 (55-83) | 80 (62-88) | 113 (80-137) | 119 (80-169) |
| campaign won | 326 (305-354) | 331 (311-357) | 539 (489-704) | 548 (452-732) |

48 runs each, every one of them won. In 24 runs of the bot with each hero every skill was back before the altar woke.

Is the new beginning harder than the old one? Falls of the clumsy one per run, in the yard, the undercroft and the hall of Osmund:

| | Penitent | Rimebinder |
|---|---|---|
| every skill, the old beginning | 0 / 0.81 / 0.38 | 0.25 / 0.33 / 0.71 |
| **as it is built** | 0.04 / 0.98 / 0.44 | 0.13 / 0.42 / 0.48 |
| softer blows only until the tactical skill is back | not run | 0.29 / 0.58 / 0.79 |

Each of these numbers may be off by 0.1 to 0.2, so the first two rows are as hard as each other. The third row was the plan. It brought him into the undercroft without the guard and under full blows, and the weaker hero fell 0.87 times on the way to Osmund instead of 0.58. So the blows stay soft until he has everything, which is also the simpler rule.

**If people fall more often than this, lower `WAKE.blows` first.** Do not take the tactical skill from the walk in the east: before anything was built, the plan measured more falls without it.

## 5. How we will know

`STEPS.waking` in `contracts/server.ts`, each at most once per visit: `begun`, `fell` before he had everything, `finished`, `taken` with the button. Together with `fight` and `zone`:

* Many `begun` without `zone: undercroft`, or `fell` above a third of `begun`: the yard is too hard. `WAKE.blows`, then `WAKING.bodies`.
* `taken` above 15 of 100: the flames come too late, or they feel like a lock.

A difference of 10 in 100 needs about 400 visits on each side, and there is nothing to compare with unless the version before was counted too.

## 6. What holds it

`tests/waking.test.ts` has the rules and the bot, `tests/hud.test.ts` the line and the bare squares, `tests/systems-profile.test.ts` the table of section 1, `tests/game.test.ts` the roads and the button. `node scripts/verify.mjs --only waking` is a first visit on a slow line: the skill is on its way while the models of the votaries behind the pack are not there, the game waits for them, and then it comes.

* A skill that is to come back elsewhere: change `EMBERS`. A name that is no pack fails the test.
* Another level with a waking: `LevelDef.embers` and `LevelDef.waking`. Without them nothing comes back, so end every list with a pack that nobody gets past.
* A new slot: its bit in `FULL`, and a place in `EMBERS`.

## 7. The night, if it is to come

* `newcomer()` gives 0 then, "the night has not been yet", and the game saves 193 at the first stroke of the bell. `readStrength` reads a 0 of a fresh save as 193 today, so it has to let the 0 through.
* `wake` is called by `RunRules` for the campaign. A world for the night must not go through it, or his body of ash lies there before he has fallen.
* `Lead` starts in `enter`, for a hero whose mask is not full. In the night he has everything, so the line needs another reason to be on. What he has done there has to count after it, and `enter` forgets it today.
* `Walk`, `Strike` and `Evade` would be said in the night. They should stay here as well, for whoever skips it.
* Event number 60 is kept for the stroke, and `STEPS.waking` takes `skipped` as a fifth value. The server and `privacy.md` follow the list.
