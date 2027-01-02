# Expansion roadmap

What MOURNGATE has beyond the measured reference, why, and how far each part is. The baseline and its targets are in `reference-manifest.json`.

State of an entry:

* **built**: code exists and is wired into the game.
* **tested**: rules have unit tests that pass.
* **played**: `pnpm verify` or a person has used it in the running game, with a screenshot looked at.
* **planned**: nothing exists yet.

An entry is shipped when it is *played* and the gates below hold. The gates run after every entry: type check, tests, build, `pnpm verify` without console errors, 60 fps with 40 enemies, no growth of GPU memory over 10 resets.

## Wave A: build depth

| Feature | State | Why, and what it is |
|---|---|---|
| Skill tree | tested, panel played | Each of the six skills has five ranks and three modifiers that change what the skill does, not only its number: a second wave, a fire trail, a wider chain, a decoy. Passives sit on the path between the hubs. Free refund, because trying out is the fun part. |
| Litany (stat board) | tested, panel played | Gives levels a purpose after the tree is full. The code still calls it paragon, the generic term of the prompt. |
| Legendary powers | tested | Ten powers that change play, for instance "swapping your vow makes the core skill free". Added because random numbers alone do not make a drop exciting. |

## Wave B: progression and endgame

| Feature | State | Why, and what it is |
|---|---|---|
| Procedural undervaults | tested, played | Rooms and corridors from a seed; the same seed gives the same place, so a fault can be repeated. Wystan waits at the end of every one. |
| Fog of war, minimap, large map | played | Needed as soon as a place is not known by heart. |
| Six tiers, twelve dungeon affixes | tested | Life, damage and reward scale; affixes add a rule to a whole run. |
| Vigils (waves) and boss rush | tested, start played | Short runs for one build test. Best wave and best time are kept. |
| Second great enemy: Wystan, the Blind Coffinwright | rules tested, bot played | He nails down your steps and pulls a cord between the nails, so you lay out the danger yourself, and a hero who runs round him winds it round him. Ends every undervault and takes rounds 2 and 4 of the boss rush. Plan and acceptance: `docs/great-enemy-2.md`. |
| Save in localStorage | tested, played | Level, gear, stash, tree, board, tiers, settings. Written every four seconds and when the page is hidden. |

## Wave C: combat depth

| Feature | State | Why, and what it is |
|---|---|---|
| Reactions | tested | Shatter, Thermal shock, Hemorrhage, Detonation: two ailments on one enemy do more than their sum. Rewards swapping between the two vows. |
| Second vow: Rimebinder | tested, played | Frost and shadow caster on the same character, with a body and three weapons of her own. X swaps in the middle of a fight and grants a short bonus. |
| Gear on the body | tested, played | Weapon, helm and chest are the ones that are worn (`gear-on-body.md`): six helms and five chests on both classes, so that every base looks like its icon; only the rags of the saint are the mourner's robe in a dye of their own, in the panel too. Cut into the body without a gap, in the game and in the character panel. A piece is fetched when it is first needed. Every second row of mail is duller, because two rows are what 720 lines can still show. |

## Wave D: craft and feel

| Feature | State | Why, and what it is |
|---|---|---|
| Smith: salvage, reroll, upgrade | tested | Turns unwanted drops into a choice. |
| Relics | tested, played | A broken legendary leaves its power with the smith for good, who sets it into a rare or legendary item for gold, ash and two sigils. Every legendary matters, also the tenth of its kind, and a build no longer waits for one lucky drop. |
| Loot filter | tested | Hides common and magic drops at higher tiers. |
| Blood in the direction of the hit | built | Reads better than a round splash and costs the same. |
| Weather per zone | played | Snow, ash, embers, drifting mist. |
| Gamepad and WASD next to click-to-move | WASD, click and a simulated gamepad played | The last device used decides which prompts are shown. |

## Own additions

| Feature | State | Why, and what it is |
|---|---|---|
| Reward chest after a won run | tested, played | Falls into the arena, glows while closed, and throws the loot out as the lid opens. A win needs a moment of its own. |
| Autoplayer | tested, start played | `src/game/sim/bot.ts`, "Bot" in the debug panel. Plays whole runs without a person; the balance numbers come from it, and it finds stuck enemies and soft locks. |
| Run history | tested, played | Damage by source, best hit, what struck you down, the distance to your record, the last twenty runs. Without it a player cannot tell which change of build helped. |
| Daily descent | tested, played | One undervault per day with fixed afflictions, the same for everyone. No server needed: the date is the seed. |
| Reading aids | tested, played | Size of the damage numbers, a second colour set for warnings, less flashing, with a preview in the settings. |
| Requiem as a leap | tested, played | The reference ultimate leaves the ground; ours was cast on the spot. The first pillar falls behind him, so he is seen at the moment of his blow. |
| Grave Ring | tested, played | The answer of an elite to a hero who stays close: a thin ring at its feet, then the ground bursts. |
| Looks | tested, played | Bones, rubble and carpets come in two looks that take turns, and one pot of a group is already smashed. The same heap no longer lies six times on one screen. No level moved. |
| The hero behind things | played | Dim, in his own colours, where a body or a wall covers him. Drawn before himself, so he never shows through his own body. |
| Wystan, the Blind Coffinwright | tested, played | The second great enemy (`great-enemy-2.md`). He nails the floor where you stood and pulls the cords between the nails; walk round him and he binds himself. He ends every undervault and takes every other bell of the Trial. The first great enemy was the only one, whatever a player chose. |
| Ready for strangers | tested, played | A failed file is asked for three times, then the game says so and offers to try again; a lost graphics device saves and explains itself; a phone is told before 45 MB. Every asset is named after its contents and can be cached for good. What a player reads has words of our own. |
| Standing bells | tested, played | One or two in every undervault (`standing-bells.md`). Rung, a bell wakes a pack and lends one of four rules for twenty seconds: the fallen gather and one core skill looses them on the strongest, every vow tolls, every evade tolls, or a blow across the room tolls on the foe struck before. Each asks for something: who plays along gains two to six times what the others get. A peak in the middle of a run, and a reason to leave the shortest way. |
| Contracts of the ringers | tested, played by the bot | One optional task in every undervault (`contracts.md`), told by the tracker and paid out of the last chest. One Toll: lay eighteen dead while one bell rings. The Nailed Lid: open the coffin now, or wait until its nails have fallen and meet somebody worse for more. Three on One Rope: whoever falls is pulled up again unless all three lie together. An Open Grave: a slow Hauler stays down only where his grave is, so he has to be led there. Open: nobody but the bot has played them; on the highest tiers the full risk of the Lid fells a third of the heroes. |
| Snow that looks trodden, not cut | tested, seen | Three broken pillars that read as the whole one after it broke (`pillar_broken_a`, `_b`, `_c`, dealt out in turns). Lips of snow with a soft, broken outline (`render/brink.ts`), drifts that wear the ground's own surface, and deep snow, slush and wet stone in stages along the ways people walk. Open: one lip edge in ten is straight for more than 0.38 m; a few prints more would lead the eye better. |
| A start without a hitch | played | The picture stood still right after "Enter": the HUD painted its bar, globes and map in the first frame it was seen, and the first click built the audio graph. Both happen behind the loading screen now; the sound still waits for the first gesture. The longest frame of a new visitor's first seconds went from 217–417 ms to 33–50 ms |
| Half the first download | tested, played | A stranger waits for 17.7 MB before the title instead of 43. Models are packed at build time and unpacked by a worker, the pictures inside them are encoded for the size at which they are seen, and every enemy but the husks at the gate and the weapons nobody wears come after the title, in the order of the road, into places that stand ready for them: no new shader, so no hitch. Whoever is faster than his line waits behind the loading screen until the enemy is there. `verify.mjs title` fails above 18.5 MB. Open: the second hero (1.8 MB) still comes before the title, because a change of vow shows him at once. |
| The Last Nail | tested, played by the bot, filmed | The basic attack ends an elite below a tenth of his life, or below a quarter while he is staggered: one blow of 0.6 s in which the hero cannot be hit, and which gives 6 % life back. A nail over his name says when. In the roadmap it was called Last rites, but a legendary power has that name. With 35 % instead of a quarter the second hero won a duel in 7.7 s instead of 12.3: the bot decided the number. |
| Your own dead | tested, played in the browser, filmed | A body of ash stays where the hero fell. Where he rises again it gives a barrier of 30 % of his life for 8 s and the blessing of a shrine for 12 s. In the vigil and the trial it waits for the next run with one ash per wave, 20 at most, and gives no strength, so that times and waves stay comparable. It was planned to hold part of what he carried; the screen of a fall promises that nothing is lost, so it only gives. A headstone on the map shows where. |
| A second set of rooms | tested, seen | Three rooms more for the undervaults: a charnel house with walls of skulls, biers and a candle rack, a cistern with black water, a sluice and a bell wheel, and a chandlery with vats, moulds and candles as tall as a man. Thirteen pieces in a file of their own (`vault.glb`, 3.1 MB, `tools/blender/env/props_vault.py`), which comes after the title, so a stranger waits no longer. No hall, door or pack of any seed has moved; only the furniture is another. |
| A power from Wystan, and your headstone in the legend | tested, played by the bot, seen | The Last Measure: an evade leaves a nail where the hero stood, and his next core skill draws the cord between the two through everybody on it, and holds them. Only the Coffinwright leaves it. Over 24 undervaults the bot is 2 to 4 % faster with it, in the middle of the other powers, with either hero. The smith keeps its relic like any other. The legend of the large map has a row for the headstone while a body lies there. |
| A time for a friend | tested, played in the browser | A won daily descent can be copied as one line: day, difficulty, time, hero, slain, falls, afflictions, and a link that carries the time. Whoever opens it is told of it at the title, finds it at the crossroads, and learns at the end of his own descent by how much he has beaten it. No server: the time stands behind the `#` of the address. In the queue this was only the line; the time to beat is what makes a friend answer. |
| Sets | tested, played by the bot, seen | Six sets of a helm, an armour and a jewel, rare or better. Whole, each changes how one skill works: a heavy third blow, a second charge, a Last Nail that makes everything ready, a core skill that burns life, cooldowns that run three times as fast behind the guard, an evade that pays for itself. They are made of bases that were there, so old bags count at once, a save holds nothing new, and a set looks like one on the body. The smith can still put a relic into every piece. Half of all heroes have a first set after 2 to 4 dungeons, and one they picked beforehand after 6 to 10. |
| The Answer | tested, played by the bot, filmed | An evade straight through a blow was worth no more than one beside it, unless the hero wore The Drowned Choir. Now the next basic attack or core skill within 1.5 s strikes with full force, everything it sends out, and fills the stagger bar twice as fast. A star where the blow passed, a gold ring that runs down at his feet, the same bell small and then full. The set keeps its own gifts on top. No slow motion and no stop of the picture: `taste.md` rules both out. |
| Hands that hold | voted, measured | Both heroes close their fingers round whatever they carry, with the wrist in line with the forearm; the second hand slides up the handle when the arm does not reach. No change to the game's code: models and clips only |
| Ice that flies | voted, tested | The bolt of the Rimebinder is a splinter of ice and his Hollow Star a star of twelve blades. Two geometries made in code, nothing to download, one draw each and only while something of theirs is in the air |
| Nobody strikes unseen | tested, played by the bot | One attack in eight began outside the picture, mostly from below, where the camera shows 5 m. An enemy now has to stand in the picture to begin a blow: casters walk in first and keep to it when they back off. No marker at the edge of the picture is needed, because there is nothing left to mark. Great enemies are not bound by it. It holds on every shape of screen and at every zoom: down to 4 to 3 the camera shows as much to the sides as at 16 to 9, and past that the rule knows what is cut off. |
| Keys of one's own | tested, played in the browser | Every action of the keyboard can be put on another key, on the page Controls. Two actions never share a key: the other one takes the old key, and the page says so. Basic and core skill may have a key beside the mouse, for whoever has no second button. The action bar, the map, the names of places, the panels and the hints show the chosen key; on Chromium also what the player's own layout prints on it. `core/keys.ts` |
| Buttons of one's own | tested, played in the browser with a simulated gamepad | The same for the gamepad, on the same page: choose with A, and the next button is the answer. The names of loot have a button as well (RT). The sticks and Start stay, and so do the buttons inside a panel. While he plays with the gamepad every sign of a key shows the button. `core/keys.ts`, `usePadAnswer` in `ui/panels/ui.tsx` |
| One press instead of a key held down | tested, played in the browser | Two switches in the settings. With the first, one press of the basic skill starts it and the next one ends it, with mouse, key and gamepad. It strikes while somebody the player sees stands where the blow lands, and lets the hero walk otherwise. With the second, the names of loot stay until the next press. `stay` in `core/input.ts`, `waits` in `sim/hero.ts` |
| A hero in a file | tested, played in the browser | He lived in one browser and was lost with its data. In the settings he goes into a file and comes back out of one, in this browser or another. Before anything changes the page says which level is in the file and which it replaces, and offers to save the present hero first. A file of something else, a torn one and one over 2 MB are refused with one line. Nothing leaves the computer. `systems/save-file.ts`, `ui/panels/saved-game.tsx` |
| Less blood | tested, seen | A switch in the settings, on at first. Off, a burst of blood is a burst of ash with drops of wax, as large, as fast and as long, and the mark it leaves is a splash of tallow that still points where the blow went. It turns over in the middle of a fight. Red stays what means life or danger: the globe, the vials, the rings; so do the words for bleeding, which name a rule |
| Help of one's own choice | tested, played in the browser | A group in the settings: the speed of the game down to 70 %, damage taken down to 40 %, potions that drink themselves under a third of life, and an aim that leans. A blow or a shot that would meet nobody the player sees turns to the foe nearest to the cursor, up to 35 degrees past the edge of a blow or 30 from the line of a shot; whoever stands under the cursor or in the blow already wins, so does an urn, a crate or a barrel under the cursor, and the gamepad keeps the aim it has. Each on its own, at any time, and no reward, record or history is taken away. In the daily descent all four rest, and its page says so. The two switches for one press stand in the same group now |
| Tell the ringer | tested, played in the browser | A page in the pause, after a fall and after a run: a few words, one of three kinds, and the facts of the run, all shown and to be switched off. A small server keeps them for 180 days without a name or an address (`deployment.md`, section 8). When it does not get through, the words stay and can be copied. `word.ts`, `ui/panels/word.tsx`, `server/` |
| Counting without spying | tested, played in the browser | How far visits get, as sums of a day: opened, came back, fought, fell, zones, great enemies, undervaults, minutes, renderer, language, hands. Each step once per visit, no identifier. Off with Do Not Track, Global Privacy Control or one switch in the settings, and never on for developers and checks. `count.ts`, `public/privacy.md` |
| A copy for portals | tested, played in the browser in a frame of another site | `scripts/portal.mjs` makes the game for itch.io or CrazyGames from the same source and holds it against their rules; `scripts/portal-frame.mjs` plays it there. In a frame the arrows, Page Down and the wheel scrolled the page around the game, and a browser that stores nothing took the hero without a word: both are mended everywhere. The settings have a switch for the full screen. `portals.md` |
| Practice yard | tested, seen | A place of its own at the crossroads, always open, where "is this ring better?" has an answer. A puppet of wax and sackcloth, or seven of them, takes blows by the rules of an enemy of the chosen difficulty and never falls. A tally names damage per second over five seconds and since the first blow, the best hit and the shares of every skill, power and ailment, and compares the trial with the one before: "before 1,240, now 1,310, +5.6 %". Nothing in it flatters: every trial throws the same dice and starts with everything ready, cooldowns run at their real pace, potions come back only with a new trial, and a break of four seconds is taken out of the clock, the cooldowns and his life alike. A trial ends with his last stroke, not with the last wound that still bled, and two trials of unequal length are compared at the age of the shorter one, because the first seconds are the strongest. Luck alone moves the number by up to 9 % in ten seconds and by up to 5 % in thirty (standard deviation), so the tally speaks of luck until 0:30. What needs a dying foe shows nothing here. No experience, gold, item or record. `sim/yard.ts`, `ui/tally.ts` |

## Queue

Empty: everything that was planned here is built. What comes next is in `rounds/queue.md`, and what a player asks for comes before that. Open until somebody can give it: sounds that are recorded or generated instead of synthesised (an ElevenLabs key), and people who play the game and say what they saw.

## Decisions

* **No detectable hitstop.** The reference shows none (`docs/reference/raw/combat.md`), so weight comes from the flash, the ring and the numbers.
* **Names.** What a player reads has names of our own: Gravewalled, Exposed, full force, Quench, Grade, Rime Shell, Hard Frost, Holy Ground, and Sleet for the second hero. Ids in code and saves keep the generic terms of the genre. `tests/words.test.ts` reads every visible text and fails on the old words; a new name goes through its list first.
* **Sound** is synthesised offline until an ElevenLabs key is there. The manifest format is the same, so nothing in the game changes then.
