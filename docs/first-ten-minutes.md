# The first ten minutes

A stranger had eight skills, a tree, a bag and a map in the first second, and nobody told him a key. Now he sees for half a minute what he can be, loses it to a bell, and wakes on the causeway with three things: he can strike, step aside and drink. Each other skill burns as a small pale flame over the pack that asks for it. The pack wakes, the skill flies to him, and one line says its key. After the first hall of the undercroft he has everything, and from then on the game is the one it was.

Only somebody without a saved game gets this. Whoever played before sees nothing of it.

## 1. How a skill is missing

`Profile.strength` is one byte, one bit per `SkillSlot` (`systems/strength.ts`). `FULL` is 255, `WAKING` is 193, and `UNSEEN` is 0: he has not seen the night yet (section 7), and wakes with 193 after it. It belongs to the save and not to a class, because both classes have the same slots.

| Who | Gets |
|---|---|
| no save and no backup, or a save that was just erased | `newcomer()`, 0 |
| a save or a file from before this, or nonsense in the field | `FULL` |
| save and backup both broken | `FULL`. He has lost enough |
| any road but the campaign: undervault, daily, vigil, trial, yard | `FULL`, for good (`Game.startRun`). Nobody runs against a clock or a friend with half a hero |
| `?test=1`, `?debug=1`, `?vfx=` | `FULL`. `&strength=0` begins with the night, `&strength=193` shows one who has just woken, `&strength=own` leaves the save alone |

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
* **He sees it before it flies.** Most packs wake while their flame is still outside the picture, so the skill sets out only after he has been within 8 m of it for half a second, and at the latest 1.5 s after the pack has woken (`WAKE` in `sim/tuning.ts`). It burns over the pack that brings it, which need not be the one over which it burned until then. In a played run each of the five was in the picture for 0.3 to 4.7 s before it flew; before this rule it was 0 to 0.15 s.
* It is ready and paid for when it arrives, 0.6 s after it has set out, and the next one waits 6 s. It waits for a hero who fell.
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
| core | 8 (7-9) | 10 (10-12) | 10 (8-17) | 13 (11-27) |
| level 2 | 13 (9-16) | 21 (18-25) | 20 (12-28) | 29 (21-43) |
| ultimate | 20 (14-31) | 22 (17-38) | 23 (16-48) | 31 (19-57) |
| tactical | 16 (13-29) | 29 (16-45) | 29 (16-43) | 48 (19-70) |
| undercroft | 61 (45-74) | 73 (57-82) | 96 (56-119) | 109 (56-140) |
| guard | 65 (48-77) | 76 (60-86) | 105 (73-132) | 119 (65-147) |
| change, so everything | 72 (55-86) | 84 (69-93) | 116 (81-148) | 135 (80-164) |
| campaign won | 323 (306-350) | 346 (309-368) | 557 (501-813) | 524 (439-735) |

48 runs each. All were won but one: a clumsy Penitent fell eight times before Osmund, who stood at 5 % once, and the clock of the report ended at 1,500 s. In 24 runs of the bot with each hero every skill was back before the altar woke. The night changes none of it: twelve runs each with it in the game gave the same times within their spread: everything back after 64, 82, 105 and 136 s, the campaign won after 336, 339, 557 and 568 s, and 0.2, 0, 1.7 and 1.2 falls on the way. It only puts 28.6 s in front of them, so a clumsy one holds everything again two and a half minutes after the button.

Is the new beginning harder than the old one? Falls of the clumsy one per run, in the yard, the undercroft and the hall of Osmund:

| | Penitent | Rimebinder |
|---|---|---|
| every skill, the old beginning | 0 / 0.81 / 0.38 | 0.25 / 0.33 / 0.71 |
| **as it is built** | 0.04 / 0.98 / 0.44 | 0.13 / 0.42 / 0.48 |
| softer blows only until the tactical skill is back | not run | 0.29 / 0.58 / 0.79 |

Each of these numbers may be off by 0.1 to 0.2, so the first two rows are as hard as each other. The third row was the plan. It brought him into the undercroft without the guard and under full blows, and the weaker hero fell 0.87 times on the way to Osmund instead of 0.58. So the blows stay soft until he has everything, which is also the simpler rule.

**If people fall more often than this, lower `WAKE.blows` first.** Do not take the tactical skill from the walk in the east: before anything was built, the plan measured more falls without it.

## 5. How we will know

`STEPS.waking` in `contracts/server.ts`, each at most once per visit: `skipped` the night, `begun`, `fell` before he had everything, `finished`, `taken` with the button. Together with `fight` and `zone`:

* Many `begun` without `zone: undercroft`, or `fell` above a third of `begun`: the yard is too hard. `WAKE.blows`, then `WAKING.bodies`.
* `taken` above 15 of 100: the flames come too late, or they feel like a lock.

A difference of 10 in 100 needs about 400 visits on each side, and there is nothing to compare with unless the version before was counted too.

## 6. What holds it

`tests/waking.test.ts` has the rules and the bot, `tests/hud.test.ts` the line and the bare squares, `tests/systems-profile.test.ts` the table of section 1, `tests/game.test.ts` the roads and the button. `node scripts/verify.mjs --only waking` is a first visit on a slow line: the skill is on its way while the models of the votaries behind the pack are not there, the game waits for them, and then it comes.

* A skill that is to come back elsewhere: change `EMBERS`. A name that is no pack fails the test.
* Another level with a waking: `LevelDef.embers` and `LevelDef.waking`. Without them nothing comes back, so end every list with a pack that nobody gets past.
* A new slot: its bit in `FULL`, and a place in `EMBERS`.

## 7. The night before it

He presses the button, and for 24 s he is what he will be again: every skill, three times the damage, twice the life, in front of the sealed door, and the dead climb out at him without end. Nothing there can beat him. Then a bell rings behind the door. The first stroke fells all of them, the second takes his skills, the third fells him. Black, and he wakes on the causeway with three things, and his own body of ash lies before the door: on the very spot where he fell, if that was within 8 m of it. Now he knows what he had, and that it was no mistake of his.

### 7.1 A world of its own

`sim/night.ts`, numbers in `NIGHT` of `sim/tuning.ts`. It is a second `World` on the same level, with the director in the mode `night`. So nothing of it is left in the campaign: no experience, no gold, no pack that is dead already, no number that has been drawn. Two things stay, because they belong to the level: the small map knows the ground that he saw, so he wakes and knows where the door is, and the snow before the door keeps the steps of that night until they fade, after three quarters of a minute.

`Game.build` makes both while the loading screen is up. `Game.world` is the night, `Game.after` the campaign. When `isOver` says so, `wakeUp` puts the second in the place of the first and `Views.change` forgets what hung on the old one. Nothing is built, loaded or thrown away in that moment, and the picture is black.

`Profile.strength` is 0 until the first stroke: "the night has not been yet". Then the game saves 193. Who closes the page before the bell gets his night again; who has heard it does not. `createProfile()`, old saves and all other roads know nothing of it.

**No loading screen on any line.** Votary, oathbound and hauler are not there before the title, only the husk is. So the game tells the night before every step whose models have come (`Views.bodies`, one bit per kind), and the night asks it once for each pack: two husks climb out for each body that is missing. The sim stays one that runs in Node, and a test can hold any of them back. The models are fetched from the first picture of the title on, one after the other, 3.4 MB. With four seconds on the title all of them were there on a usual line. Measured with a line that is slow from the first byte on, and somebody who reads the title for two seconds: at 5 Mbit/s each of them is there before the night asks for it, at 3 Mbit/s husks come for the oathbound and for the first haulers, and at no speed was there a loading screen or somebody without a model. The sounds are on the same line, so it takes longer than the size of the models says. `verify --only waking` holds them back for the whole night.

### 7.2 The fall

`b` is the first stroke, at 24 s, or as soon as he has less than 40 % of his life. From then on no blow reaches him.

| Second | What happens | What he sees | What he hears |
|---|---|---|---|
| 12 | one stroke, far away | nothing | the lowest of the three, and quieter than the fight |
| `b` | a ring runs out from the door at 30 m/s and fells whom it reaches | ash-white ring, the camera steps back | the first stroke, and the music is gone |
| `b` + 1.3 | his skills are gone | five pale flames tear away from him to the bell, and with each a square of the bar goes out, from the right | lower and louder |
| `b` + 2.6 | he falls | the third ring, the grey of every death, the camera comes close | the lowest, and then his fall |
| `b` + 3.6 to 4.1 | | the picture goes black, with the HUD | |
| `b` + 4.6 | the worlds change | black, then day in 0.5 s | his waking |

He can walk and strike until the third stroke. There is no slow motion, no speech, no page "You have fallen" and no sound of defeat. Is he far from the door, the ring begins 14 m from him, so he always sees it come.

**The flames are the same ones** that he will see over the packs ten seconds later. They show in which direction his skills went, and that they are things that can come back.

### 7.3 What he is told

The same line over the bar: Walk at 2 s, Strike at 4, the name of the ultimate at 5, Evade at 12, the name of the core skill at 16. Only what he has not done by himself, each for three seconds at least, and nothing as soon as the bell rings. What he has walked, struck, evaded and drunk in the night he is not asked for in the morning.

**The way out**: from the first second on a small `Esc` `Skip` stands at the lower right (`ui/skip.ts`), on a gamepad with its own button. It can be clicked, but no blow is taken for a click: while he strikes, and where an enemy stands behind the sign, the press goes through to the fight. 0.6 s to black, then the same waking, and the squares of the bar go out in the first light instead: so he knows that there was something in them. No other key opens anything, because nothing behind them belongs to him yet, and the chest in the east has no name and no hand over it. It is counted as `skipped`.

### 7.4 Measured

12 nights each, the middle and the worst:

| | Felled | Alive, mean and most | Least life | The bell |
|---|---|---|---|---|
| Bot, Penitent / Rimebinder | 57 / 60 | 8, 25 | 93 % / 96 % | 24 s |
| Clumsy, Penitent / Rimebinder | 57 / 53 | 8, 28 | 85 % / 85 % | 24 s |
| Nobody at the keys | 0 | 22, 28 | 40 % | 23 s / 15 s |

What the running game showed to be wrong in the plan:

| Planned | Built | Why |
|---|---|---|
| last pack at 20.5 s | at 22.2 s, 12 husks | a good player had felled everybody, and the first stroke rang over an empty yard. It needs somebody to fell |
| who strays far gets his packs at the door | near him, from the side of the door | the bot with the staff was 46 m away and met nobody for ten seconds |
| blows 35 %, early at 30 % of his life | 30 % and 40 % | the edges of the picture turn red below that, and he would have thought that he was dying |
| over at `b` + 4.2 | 4.6 | the black has to stay for half a second, or it looks like a fault of the page |
| strokes at 0.7 to 1 times a standing bell | 2.2 to 3 times | rendered offline and measured over 0.4 s, the first one lay 10 dB below the fight before it. Now they have -21, -20 and -18 LUFS: 3 dB over the bodies that fall with the first, 12 dB over what is left at the others |
| bright white ring, motes out of him | ash-white ring, flames to the bell | the bright one was a flood of light without an edge that made everybody in it a silhouette, and the motes were lost in the snow |
| the ring at a quarter of its light | at a fifteenth (`STROKE` in `vfx/system.ts`) | at a quarter it was still a white slab; now one sees through it whom it has felled |

### 7.5 What holds it, and where to change it

`tests/night.test.ts` has the rules, `tests/game.test.ts` the two worlds, the skip and the save, `tests/hud.test.ts` the line and the squares, `tests/audio.test.ts` the strokes, `tests/stage.test.ts` the dark, `tests/vfx.test.ts` the flames. `pnpm exec tsx tests/first-report.ts --night` plays it. `node scripts/verify.mjs --only night` is a first visit from the button to the waking, and fails when the change of worlds takes a frame of 100 ms, is not in the dark, or flickers afterwards.

* `?test=1&strength=0` begins with it, also when there is a save. `?test=1&strength=own` leaves the save alone.
* Another level with a night: `LevelDef.waking` says where he stands and where it rings.
* Too long for most, which is `skipped` above 25 of 100: shorten `NIGHT.packs`, `NIGHT.hint` and `NIGHT.bell` together, and `NIGHT_LINES` in `ui/lead.ts`.
