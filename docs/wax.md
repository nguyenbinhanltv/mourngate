# Wax: what fire softens and frost sets

The first two parts of a larger plan, the Chandlers' Ward: a quarter where bodies of wax were poured for the drowned who were never found. So far the undervaults have the wax, the candles that walk and the Clot. Section 6 is the way on.

Marks: **(m)** measured with the bot, **(s)** seen in the running game, **(o)** open. The numbers of the rule are `WAX` in `sim/tuning.ts`, those of the bodies `ENEMIES`.

## 1. The rule

For the player in one sentence: **strike what still burns, but not with fire.** Nobody tells him. The candles are the lesson.

* **Soft wax** is dark, wet and moves a little. Whoever walks in it keeps 65 % of his pace, hero and foe. An evade is not slowed, nor is a great enemy. It does no damage and is never red. Of wax and chill only the stronger slow counts.
* **Set wax** is pale, dull and cracked. It is firm floor.
* **A lump** is what is left of a Taperling: a small soft pool, r 0.95 m, with a burning wick.

| Touched by | Soft pool | Set pool | Lump, soft, lit | Lump, set |
|---|---|---|---|---|
| Frost | sets for 12 s and holds the foes in it for 1.2 s (elites and mass 3 and more: 0.5 s), once per pool | nothing | sets for 6 s | shatters |
| Fire | nothing | soft again for 5 s | nothing | soft and lit |
| Any other blow | nothing | nothing | the wick goes out | shatters |
| Time | sets | gone after 12 s | see below | thaws, lit again |

* A wick is deaf for 0.35 s after each change, or the blow that fells a Taperling would put it out as well.
* A blow finds a pool by its rim, a lump only within 0.45 m of its wick. Walls do not count.
* A missile of frost sets lumps and no pools. Otherwise whoever shoots frost firms every floor without meaning to.
* The hold lasts as long as the table says, for an elite too.
* Where two pools meet, the soft one counts and is drawn on top, whichever came first.
* When a great enemy falls, his escort falls with him and all wax is gone. Nobody rises from it after the victory.

**The Clot.** A lump burns for 2.8 s. At its end it looks for others that burn within 2.2 m. Three to six of them rise as one Clot, in one second. Fewer, or three Clots alive already, or no room for it in their middle: only this wick goes out. A Clot has 42 life (level 1) for each lump in it. It belongs to no pack, so no gate waits for it. It leaves a pool and no lumps: there it ends.

**The way out.** Whoever stands in the middle of the largest pool and sets off within 0.25 s walks out of every blow that is announced on the ground (m). Two of them had to be changed for that, and only on soft wax:

* The circle of falling tallow follows its target for 0.69 s. In wax he cannot walk out of it in the 0.46 s that are left. So it stops following as soon as he stands in wax, and he has 0.55 s to set off.
* A Hauler does not choose his Wide Haul against somebody in wax: it would leave 0.17 s.

What is left: in wax that goes on for more than four metres on every side the Bone Slam of a Hauler leaves 0.17 s. Small blows are quick everywhere: the claws of a Husk leave 0.20 s on dry floor and 0.10 s in wax, a Scald 0.30 and 0.25 s. An evade is not slowed.

**Who pours:** a fallen Clot (r 1.6, 6 s), its blow (r 2.1, 6 s), and the falling tallow of a Votary (r 1.8, 5 s), this only inside the rooms of `level.wax`.

| | Life | Speed | r / height | Mass | Blow |
|---|---|---|---|---|---|
| Taperling | 20 | 5.5 | 0.30 / 1.05 | 0.7 | Scald: 0.42 s, 1.35 m, 110 degrees, 10 damage, every 0.9 s |
| Clot | 42 a lump | 2.7 | 0.72 / 2.2 | 3.6 | Slump: 0.95 s, circle r 2.5 at 1.6 m before it, 38 damage, every 2.4 s |

## 2. Where it lies

`openWaxWorks` (`systems/levels/wax-works.ts`) is the last step of `generateDungeon`. Every room with the look `chandlery` becomes a rectangle of `LevelDef.wax`. The packs whose middle lies in one are paid out again at equal cost (`BUDGET.cost`, a Taperling is 0.7) as 3 to 8 Taperlings. Undervaults bring 1.4 bodies for each one written (`DIRECTOR.crowd`), so the hero meets 4 to 11. Elites, champions and Votaries stay. The hall that the contract One Toll has chosen is left alone, because it counts bodies. It rolls no dice.

**It has to stay last.** It reads what bells and contracts have chosen, and whoever comes after it would choose from other packs than before.

* `generateDungeon(seed, tier, contract, false)` is the undervault of before, to the bit. `tests/levels.test.ts` holds a hash for each of the two.
* A level without `wax` has the pool switched off: every function returns at once. Eighteen runs hash the same before and after (m): campaign, Trial, vigil and undervaults without wax with both heroes and two seeds each, 150 s with every event and the dice, and the practice yard with both heroes.
* (m) 300 seeds: 216 have a chandlery, 286 packs were exchanged, 30 floors with a chandlery have no pack in it. 166 packs reach the cap of 8 and are worth two thirds of what they replace; all packs together three quarters. One body becomes 1.4.

## 3. In the code

| File | What |
|---|---|
| `sim/wax.ts` | the rule: `pour`, `inSoft`, `waxPace`, `waxHears`, `waxHearsArea`, `waxHearsDeath`, `tallowFalls`, `clearWax`, `stepWax` |
| `World.wax` | the pool, 96 rows, made in `createWorld`. A full one gives up the set pool with the least time left, then the soft one |
| `core/ids.ts` | `WaxState`, `WaxBeat` (what `Ev.Wax` tells in `a`), `WaxFlag`. `v` is the radius; of a merge `w` is the number of lumps |
| `render/wax-view.ts` | one draw for all pools and wicks, nothing while none lies. It keeps a pool for 0.4 s after the rules have dropped it, fading on from what was left of it. Firm pools are drawn first, soft ones over them, burning lumps last. It lets lumps flow together when a Clot rises |
| `vfx/system.ts`, `waxTurns` | the last sparks and the smoke of a wick, shards, frost that runs in from the rim, drops thrown out of a fresh pool and into a merge. Who is made of wax splashes wax, with or without "less blood"; a Clot without fire (`waxsplash`, variant 2) |
| `views.ts` | marks of wax on the floor are left out inside the rectangles: what slows must not look like what does not |
| `sim/bot.ts` | `BOT.cost.warm`: soft wax is a third as bad as a lasting danger. It does **not** learn to put out wicks. A number that holds only for a clever bot says nothing about people |
| `ui/debug.ts` | Waxen, Pour wax, Melt, Set, Wax |
| `scripts/verify.mjs`, check `wax` | a floor of wax from the first candle to a pool that frost has set |

**The hooks.** `strikeWedge` and the chains (`combat.ts`), areas (`hazards.ts`) and missiles (`projectiles.ts`) of the hero tell the wax what they touch; `kill` tells it who died and of what. An area with neither damage nor ailment is no blow and is not heard. Whoever adds a new way to strike has to call `waxHears` too.

**How it looks (s).** Gloss and movement say soft, cracks and stillness say firm, so it reads without colour. 20 pools in grey, drawn at random places and named before the key was opened: 20 right. But the one who named them had built them. Done again on 2027-01-02 by the builder of the bodies, 16 in grey and 16 in colour, some half under the panels of the HUD: all 32 right. He had not built the pools, but he had looked at them for a day. (o) Somebody who has never seen them should do it once.

Changed after a look at the game:

* The wick stands above the body and its depth is pulled 0.45 m forward. At first the fallen Taperling hid it, and nobody could have seen what still burns.
* Who is made of wax does not fall over but sinks into his own pool, the models as well as the stand-ins (motion `sink` in `character-loader.ts`).
* Soft wax is greyer than planned (`#93805c`). Beside the fire of a vat the first brown turned orange, and orange-red is for danger.
* Its gloss is painted as thin bent lines. Lamps are no lights for what lies on the floor (`render/lights.ts`).

## 4. Measured (m)

`pnpm exec tsx tests/wax-report.ts` plays every seed twice, without the wax and with it. 40 seeds (101 x n) each, hero of level 9 on tier 0 and 24 on tier 3, limit 700 s. Without wax → with it:

| | Time | Lives lost | Falls, all runs | Won | Clots a run | In soft wax |
|---|---|---|---|---|---|---|
| Tier 0, Penitent | 276 → 276 s | 2.20 → 2.16 | 0 → 0 | 40 of 40 | 0.60 | 2.8 s |
| Tier 0, Rimebinder | 265 → 262 s | 2.17 → 2.11 | 0 → 0 | 40 of 40 | 0.03 | 0.1 s |
| Tier 3, Penitent | 495 → 486 s | 9.49 → 9.20 | 32 → 31 | 40 of 40 | 0.63 | 4.8 s |
| Tier 3, Rimebinder | 469 → 462 s | 6.08 → 5.92 | 14 → 10 | 40 of 40 | 0.05 | 0.3 s |

On 120 other seeds (`--from 41`) the falls of the Penitent on tier 3 were 85 → 90, his time 479 → 479 s and his lives 9.03 → 9.00. So the exchange costs nothing that this many runs can show. It gives a room another look and another question.

A Clot is a rare sight here, and the Rimebinder hardly ever meets one: her frost sets the lumps, and her next blow breaks them.

**The run that was not won.** The sketch of this rule lost one run of 24 (seed 202, tier 3, Penitent). It was no trap. In the sketch the tallow of every Votary stayed, in every room: 41 pools, 38 s of wading, and the run of 637 s took 756 and passed the limit of 700. He won it 56 s later. Most of the time is Wystan, who alone takes this hero 289 to 397 s by the dice. Now tallow stays only in the rooms of wax, and this seed plays the same with and without.

**Cost:** `stepWax` takes 0.0006 ms with a full pool. Nothing is allocated. 40 pools are one draw more, and the first one compiles nothing.

**Forty enemies, against the game before the wax (m).** Both versions open in one browser, 1920 x 1080, taking turns of 60 frames, ten each:

| | Draws | CPU, median | Frame, median |
|---|---|---|---|
| WebGPU, 40 of the old four, before → now | 124 → 125 | 0.70 → 0.80 ms | 2.1 → 2.4 ms |
| the same, pages opened in the other order | 123 → 123 | 2.80 → 2.80 ms | 13.6 → 13.6 ms |
| WebGL 2, the same 40 | 192 → 192 | 0.40 → 0.40 ms | 1.7 → 1.7 ms |
| now with 34 Taperlings, 3 Clots, 3 others and 20 pools: WebGPU, WebGL 2 | 122, 190 | 0.60, 0.40 ms | 1.8, 1.6 ms |

The graphics chip changes its clock, so a frame takes 2 ms in one run and 14 in the next; only numbers of one row can be compared. What the wax costs a fight without wax is between nothing and 0.3 ms. A hall of wax is cheaper than one of the old four, which have more triangles. A floor with wax holds 39 MB more on the graphics chip (1,010 → 1,049).

## 5. Bodies and sounds

**Bodies.** `tools/blender/characters/taperling.py` and `clot.py` (looks in `art-bible.md`, section 3). 4,604 and 8,552 triangles, 0.53 and 0.93 MB. A run waits for both where its floor has wax, before the first step on it, because a Clot is on no list of spawns (`castOf` in `views.ts`); no other run waits for them. Like all late models they also come by themselves in the background, one after the other, once the game stands (`LateModels.prefetch`). So every visitor who stays loads them, but nobody waits for them in front of the title.

* **What melts changes its size.** A pose can say `swell_<bone>`: how much a bone and all it carries grows across and along. The heap spreads when it comes down and draws itself together before it rises. The bake of the crowd takes scales as they are.
* **The last pose of a death stays.** The Taperling runs down through the floor until 0.19 m of it look out, and there `wax-view.ts` draws the wick. Whoever changes one of the two has to change the other (`STUB`, `LOOK.flame.foot`). That holds for one killed while frozen as well: everybody else falls apart then, and the wick would hang in the air. The Clot sinks to a low mound in the pool that it pours.
* **The heap is weighted by height**, not by the nearest bone. Every part of a heap is equally far from every bone in it, and a curtain of runs tore when an arm rose. Its two limbs are parts of their own.

What changed after looking at it in the game, six rounds beside all the others, in colour and in grey: the first Clot was a dark crab with gun barrels for candles. Now the ends of its candles are nearly flat and the palest thing on it, they stand more upright, and the tallow is lighter and less red. The next one had a face by accident. The stub of the Taperling took three. Pressed flat it was a black cog; sunk into the floor it was a black pot with a hole, and only the film of a whole fight showed it, because twenty of them lie about afterwards. Now the top of the candle is pale as far down as it looks out in the end, its well has hardly any soot, and the last pose flattens it. The pale tip also helps the one that still walks.

**Whole fights, read picture by picture** (the hall of seed 303, both heroes, level 1, a picture every half second):

* Played by the bot there is **no Clot**. All 21 Taperlings run into the first blow and fall within half a second, and the next blow puts out every wick. That is the 0.03 to 0.60 Clots a run of section 4, seen from near.
* So the Clots were filmed with the candles felled by hand and the hero standing still until three had risen. Each is a heap of candles at once, and its circle is easy to read. Three side by side run into one mass: one sees that it is many, but not how many.
* Beside fire the tallow of a Clot turns the colour of flesh. It stays far from the red of danger, so it was left.

**Sounds.** Sixteen, out of `scripts/bake-audio.ts` like all others, 42 files with 0.18 MB, in a group of their own (`wax` in `audio/cues.ts`) that is fetched only where wax lies.

| | When | Level |
|---|---|---|
| `wax.merge`, 0.72 s later `wax.rise` | a heap rises. Boiling, which nothing else in the game does, then a thud, then clogged throats | On the bus of the warnings, past the crowd, which steps back for it. At 12 m, two beyond the edge of the picture, it is louder than any blow beside the hero (`tests/audio.test.ts`) |
| `wax.out` | the hero has put out a wick: a snap and a hiss | over the blows, because it is what he should learn |
| `wax.shatter`, `wax.set`, `wax.thaw` | he breaks, freezes, melts wax | below the blow that did it |
| `step.wax` | he walks in soft wax: dull, and a short suck when the boot comes out | like other steps. It says "slow" before he has seen why |
| `enemy.taperling.*` | a wick that spits; no voice | the quietest enemy, because up to 21 of them come at once |
| `enemy.clot.*`, `impact.tallow` | three throats full of wax, a wet slam; a blow into it is dull | like the Hauler |

What the floor does by itself stays silent, but for the merge: pools that set and wicks that burn out alone ask nothing of him.

(o) The levels are measured and the spectra looked at. **No person has listened to these sounds yet**, and that has to happen before the mix is called right.

## 6. The way on

Each slice can be released alone. Names and numbers below come from a sketch that the bot has played, unless something else is said. Nobody has seen them.

**Slice 2. Coopers in the undervaults.** "A man shuts the ones I killed into barrels and rolls them at me."

* `EnemyType` 9, `HazardKind.Cask` 17, a file of its own, `sim/cooper.ts`. Life 120, speed 3.7, r 0.5, height 1.9, mass 1.8, cost 2.4. Broad, an apron of staves, a hoop over one shoulder.
* He keeps 4.5 to 8 m away. He looks within 9 m for a corpse at least 0.8 s old; not an elite, a champion, mass 3 and more, a figure of a contract. Decide whether a Taperling counts: its body lies in its lump.
* Lid: 1.1 s, hammer blows at 0.1, 0.45 and 0.8 s, no red shape. Aim: 0.9 s, lane 11 x 1.6 m, follows for 0.35 s. Cask: 9 m/s, 40 damage to the hero, 60 to other foes, who lie for 0.8 s. At a wall it leaves a pool, r 1.7, 7 s. Pause 7 s. Two at most aim at once. After 4 s without a corpse he comes with a mallet: 0.6 s, 1.9 m, 90 degrees, 26.
* A stagger, a stun or his death between lid and roll bursts the cask, and he stands stunned for 1.5 s.
* He needs a pool of his own. `EnemyPool.ai0` to `ai3` are all in use. A corpse is known by row and seed, because rows are given away. At the first blow mark it so that Thin Veil does not raise it (`ai3 = 0`).
* Exchange: one Cooper from 3.5 points, above 9 a second with even odds, the rest Taperlings, 2 to 8. Its dice: `new Rng(Math.imul(seed, 0x2f6e2b1) ^ 0x3ca7)`.
* First of all the sound of the hammer: without it he is unfair.
* Done when somebody who has not read this can say what the man does after meeting him three times.

**Slice 3. The ward, up to its last hall.** A road of its own behind the fall of Osmund, `RunKind 'ward'`, open once the campaign has a time.

* The first thing in it is a **wall of wax** with hands and faces, lit from behind: `GateDef.wax`. One blow of fire within 0.6 m opens it, or any twelve others, so nobody is locked out. It leaves soft wax. Four places ask whether a gate is shut (`nav.ts`, `level-view.ts`, `director.ts`, `needsMet`); all four have to know it. The bot has to learn it too.
* Zones: the Lamp Gate (court), Tallow Row (street in snow, two yards, a sealed shop), the halls (tally room with waypoint and smith, rendering hall, cooperage, house of names), the forehall of the dipping floor. 2,900 m2, chapter one has 3,740. 13 packs; the first teaches lumps alone, the third the lid, with two dead Husks that lie there from the start.
* A fourth mood, `works`: warm fog, cool key light. In the shaders it counts as crypt.
* Strength: damage x 1.25, life x 1.2. A hero of level 8 then loses 3.9 lives as the Penitent, 2.0 as the Rimebinder (chapter one: 4.2 and 3.7). Too easy for her, and no factor mends that.
* Rule for every blow: the way out through soft wax leaves 0.22 s. The blows of today are in section 1.
* Two round solids on open floor must not leave a gap of 0.66 to 0.86 m. The bot was caught in one for good.

**Slice 4. Merewen, the Last Chandler.** "She melts the arena. And the candle that stands nearest to you falls, so you choose which piece of floor you lose."

* Life 9,600, r 1.5, 3.8 m high, a frame of tapers 5.2 m wide across her shoulders: from above a T. Arena r 13 with four great candles at 12.2 m.
* Turning Yoke: ring 2.6 to 6.4 m, 0.95 s, answered by stepping in. Long Ladle: cone 130 degrees, 4.8 m, **1.0 s**, leaves three pools. Poured Lane: 1 to 3 lanes of 12 x 2.2 m. Another Dozen: she kneels for 3 s and five Taperlings come. From phase 2 a candle falls, always the one nearest to the hero; then its rim burns for good, 70 degrees from r 8.2 to the wall. Phase 3: fourteen drops in 5 s.
* Frost on a pool she stands in holds her 1.2 s and fills the stagger bar by 10 %, every 18 s at most.
* No Coopers with her. In the sketch she was gentler than Osmund for the bot; she has to be judged by people.

**Slice 5. After people have played.** Strength for the Rimebinder, the dials of Merewen, one heirloom: The Last Coat, whose evade leaves soft wax. Nothing of it before somebody other than the builders has finished the ward.

**If people complain**

| They say | Turn |
|---|---|
| "slow" before they say "wax" | `WAX.slow` 0.65 → 0.75 |
| they do not see the danger for all that lies there | wax darker, pools shorter; never the warnings |
| nobody puts out a wick | a larger flame, a louder merge; no text |
