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
| Reactions | tested | Shatter, Thermal shock, Haemorrhage, Detonation: two ailments on one enemy do more than their sum. Rewards swapping between the two vows. |
| Second vow: Rimebinder | tested | Frost and shadow caster on the same character. X swaps in the middle of a fight and grants a short bonus. |
| Gear on the body | planned | Weapon and helm models already follow the item base in the loader; the models are in production. |

## Wave D: craft and feel

| Feature | State | Why, and what it is |
|---|---|---|
| Smith: salvage, reroll, upgrade | tested | Turns unwanted drops into a choice. |
| Loot filter | tested | Hides common and magic drops at higher tiers. |
| Blood in the direction of the hit | built | Reads better than a round splash and costs the same. |
| Weather per zone | played | Snow, ash, embers, drifting mist. |
| Gamepad and WASD next to click-to-move | WASD, click and a simulated gamepad played | The last device used decides which prompts are shown. |

## Own additions

| Feature | State | Why, and what it is |
|---|---|---|
| Reward chest after a won run | tested, played | Falls into the arena, glows while closed, and throws the loot out as the lid opens. A win needs a moment of its own. |
| Autoplayer | tested, start played | `src/game/sim/bot.ts`, "Bot" in the debug panel. Plays whole runs without a person; the balance numbers come from it, and it finds stuck enemies and soft locks. |

Being built now:

| Feature | State | Why, and what it is |
|---|---|---|
| Run history | planned, types in `api.ts` | Damage by source, best hit, what struck you down, and the distance to your record. Without it a player cannot tell which change of build helped. |
| Daily descent | planned, types in `api.ts` | One undervault per day with fixed afflictions, the same for everyone. No server needed: the date is the seed. |
| Accessibility | planned, settings in `api.ts` | Size of the damage numbers, a second colour set for warnings, less flashing. |
| Requiem as a leap | planned | The reference ultimate leaves the ground; ours was cast on the spot. |

After that, in order of value for the effort: gear on the body (Wave C), a relic of his own for Wystan, a second set of rooms for the undervaults.

## Decisions

* **No detectable hitstop.** The reference shows none (`docs/reference/raw/combat.md`), so weight comes from the flash, the ring and the numbers.
* **Names.** The affix that raises walls and the bonus states have names of our own in the interface; the code keeps the generic terms of the genre.
* **Sound** is synthesised offline until an ElevenLabs key is there. The manifest format is the same, so nothing in the game changes then.
