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

**The Clot.** A lump burns for 2.8 s. At its end it looks for others that burn within 2.2 m. Three to six of them rise as one Clot, in one second. Fewer, or three Clots alive already, or a wall in the way: only this wick goes out. A Clot has 42 life (level 1) for each lump in it. It belongs to no pack, so no gate waits for it. It leaves a pool and no lumps: there it ends.

**Who pours:** a fallen Clot (r 1.6, 6 s), its blow (r 2.1, 6 s), and the falling tallow of a Votary (r 1.8, 5 s), this only inside the rooms of `level.wax`.

| | Life | Speed | r / height | Mass | Blow |
|---|---|---|---|---|---|
| Taperling | 20 | 5.5 | 0.30 / 1.05 | 0.7 | Scald: 0.42 s, 1.35 m, 110 degrees, 10 damage, every 0.9 s |
| Clot | 42 a lump | 2.7 | 0.72 / 2.2 | 3.6 | Slump: 0.95 s, circle r 2.5 at 1.6 m before it, 38 damage, every 2.4 s |

## 2. Where it lies

`openWaxWorks` (`systems/levels/wax-works.ts`) is the last step of `generateDungeon`. Every room with the look `chandlery` becomes a rectangle of `LevelDef.wax`. The packs whose middle lies in one are paid out again at equal cost (`BUDGET.cost`, a Taperling is 0.7) as 3 to 8 Taperlings. Elites, champions and Votaries stay. The hall that the contract One Toll has chosen is left alone, because it counts bodies. It rolls no dice.

**It has to stay last.** It reads what bells and contracts have chosen, and whoever comes after it would choose from other packs than before.

* `generateDungeon(seed, tier, contract, false)` is the undervault of before, to the bit. `tests/levels.test.ts` holds a hash for each of the two.
* A level without `wax` has the pool switched off: every function returns at once. Eight runs of the bot, in the campaign and in undervaults without wax, hash the same before and after (m). The Trial and the vigil have no wax either, but nobody has compared them that way.
* (m) 300 seeds: 216 have a chandlery, 286 packs were exchanged, 30 floors with a chandlery have no pack in it. 166 packs reach the cap of 8, so they are a little cheaper than what they replace. One body becomes 1.4.

## 3. In the code

| File | What |
|---|---|
| `sim/wax.ts` | the rule: `pour`, `inSoft`, `waxPace`, `waxHears`, `waxHearsArea`, `waxHearsDeath`, `tallowFalls`, `clearWax`, `stepWax` |
| `World.wax` | the pool, 96 rows, made in `createWorld`. A full one gives up the set pool with the least time left, then the soft one |
| `core/ids.ts` | `WaxState`, `WaxBeat` (what `Ev.Wax` tells in `a`), `WaxFlag`. `v` is the radius; of a merge `w` is the number of lumps |
| `render/wax-view.ts` | one draw for all pools and wicks, nothing while none lies. It keeps a pool for 0.4 s after the rules have dropped it, and lets lumps flow together when a Clot rises |
| `vfx/system.ts`, `waxTurns` | smoke of a wick, shards, frost over a pool. Who is made of wax splashes wax, with or without "less blood" |
| `views.ts` | marks of wax on the floor are left out inside the rectangles: what slows must not look like what does not |
| `sim/bot.ts` | `BOT.cost.warm`: soft wax is a third as bad as a lasting danger. It does **not** learn to put out wicks. A number that holds only for a clever bot says nothing about people |
| `ui/debug.ts` | Waxen, Pour wax, Melt, Set, Wax |
| `scripts/verify.mjs`, check `wax` | a floor of wax from the first candle to a pool that frost has set |

**The hooks.** `strikeWedge` and the chains (`combat.ts`), areas (`hazards.ts`) and missiles (`projectiles.ts`) of the hero tell the wax what they touch; `kill` tells it who died and of what. An area with neither damage nor ailment is no blow and is not heard. Whoever adds a new way to strike has to call `waxHears` too.

**How it looks (s).** Gloss and movement say soft, cracks and stillness say firm, so it reads without colour. 20 pools in grey, drawn at random places and named before the key was opened: 20 right. But the one who named them had built them. (o) Somebody else should do it again.

Changed after a look at the game:

* The wick stands above the body and its depth is pulled 0.45 m forward. At first the fallen Taperling hid it, and nobody could have seen what still burns.
* Who is made of wax does not fall over but sinks into his own pool (motion `sink` in `character-loader.ts`). The models should do the same, for the same reason.
* Soft wax is greyer than planned (`#93805c`). Beside the fire of a vat the first brown turned orange, and orange-red is for danger.
* Its gloss is painted as thin bent lines. Lamps are no lights for what lies on the floor (`render/lights.ts`).

## 4. Measured (m)

`pnpm exec tsx tests/wax-report.ts` plays every seed twice, without the wax and with it. 40 seeds (101 x n) each, hero of level 9 on tier 0 and 24 on tier 3, limit 700 s. Without wax → with it:

| | Time | Lives lost | Falls, all runs | Won | Clots a run | In soft wax |
|---|---|---|---|---|---|---|
| Tier 0, Penitent | 276 → 277 s | 2.20 → 2.15 | 0 → 0 | 40 of 40 | 0.60 | 2.7 s |
| Tier 0, Rimebinder | 265 → 262 s | 2.17 → 2.09 | 0 → 0 | 40 of 40 | 0.03 | 0.1 s |
| Tier 3, Penitent | 495 → 499 s | 9.49 → 9.69 | 32 → 42 | 40 of 40 | 0.60 | 5.6 s |
| Tier 3, Rimebinder | 469 → 464 s | 6.08 → 5.85 | 14 → 11 | 40 of 40 | 0.05 | 0.3 s |

On 120 other seeds the falls of the Penitent on tier 3 were 85 → 93, his time 479 → 478 s and his lives 9.03 → 8.94. So the exchange costs nothing that this many runs can show. It gives a room another look and another question.

A Clot is a rare sight here, and the Rimebinder hardly ever meets one: her frost sets the lumps, and her next blow breaks them.

**The run that was not won.** The sketch of this rule lost one run of 24 (seed 202, tier 3, Penitent). It was no trap. In the sketch the tallow of every Votary stayed, in every room: 41 pools, 38 s of wading, and the run of 637 s took 756 and passed the limit of 700. He won it 56 s later. Most of the time is Wystan, who alone takes this hero 289 to 397 s by the dice. Now tallow stays only in the rooms of wax, and this seed plays the same with and without.

**Cost:** `stepWax` takes 0.0006 ms with a full pool. Nothing is allocated. 40 pools are one draw more, and the first one compiles nothing.

## 5. Still to make for these two

* **Models**: `taperling.glb` (5,000 triangles, at most 6,000, about 0.9 MB) and `clot.glb` (9,000, at most 12,000, 1.1 MB). Until then both are figures out of code. When a file is there: take its name out of `UNMADE` in `scripts/asset-manifest.ts`, write its row in `export-spec.ts` and `CHARACTER_BUDGET`, and `tests/late.test.ts` checks the rest.
  The Taperling is a candle with legs: thin, old and sooty, a bent pale tip, one small light. **Nothing of a child.** The Clot is as broad as high, with three to six dead wicks at odd angles. `Attack1` of the one strikes with the tip, `Attack2` of the other slams.
* **Sounds**: all are borrowed (`WAX_SOUND`, `ATTACKS`, `DEATH` and `VOICE` in `audio/cues.ts`). First a voice for the merge. It happens behind the player, so he has to hear it.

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
* Rule for every blow: the way out through soft wax leaves 0.22 s. Only the Wide Haul of the Hauler breaks it (0.16). Let him not choose it while the hero stands in wax.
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
