# Standing bells

One or two tall bells stand in every undervault (`generateDungeon`, so in the daily descent too; not in the campaign, the Trial or the vigil). Whoever rings one wakes the dead around it, and for 20 s the bell is lent to him: **something he does makes it toll**. The bell says what, and he sees which one it is before he touches it. (m) = measured with the bot on the finished code, `tests/bells-report.ts`; how, says section 8. Tiers are 0 to 5.

## 1. The rules
A **toll** is `spawnBurst(w, x, z, r, amount, DamageType.Holy, delay, knock, source)` of `sim/hazards.ts`: final damage without crit, status, reaction or life on hit, dropped when the pool nears its reserve. Its unit is **U** = `bodyHp(EnemyType.Husk, Tier.Normal) * w.tier.hp`, the life of one common husk here, so a rule is worth the same at every level, in any gear, on every tier. All numbers go into `BELL` in `sim/tuning.ts`.

| Rule | What tolls | Toll | Limits | Damage done in 20 s against no rule, Penitent / Rimebinder (m) |
|---|---|---|---|---|
| **Dead** | every kill, at the corpse | r 3.2, 0.4 of the victim's full life, from 0.3 U to 2.5 U, knock 2, after 0.16 s | A kill by a toll tolls once more at 0.6 of that (`Source.BellEcho`), a kill by that echo is silent. 3 a second (bucket of 3), 40 a ringing | 133 % / 157 % |
| **Vow** | every change of vow, around the hero | r 3.6, 0.75 U, knock 1, after 0.06 s | The swap needs 0.7 s instead of 6 s. Then the next core skill is free: `freeCoreT = max(freeCoreT, 2.5)`, back to 0 once that one is paid, unless the power `brokenVow` is worn | 131 % / 131 % |
| **Step** | the end of every evade, around the hero | r 3.8, 0.6 U, knock 4, after 0.05 s | The evade needs at most 1.1 s; charges stay as they are | 142 % / 139 %, and only 53 / 58 % of the life lost |
| **Far** | every direct blow, on the farthest foe | r 1.4, (0.15 + 0.035 per metre) U, knock 1, after 0.1 s | Farthest awake foe within 11 m and in sight, more than 2 m away; it may be the one he struck. One per 0.25 s | 141 % / 148 % |

What the player changes: **Dead** herd them, kill the weakest first. **Vow** swap, core, swap, core. **Step** evade into them, not away. **Far** keep one foe near and the rest at a distance.
* **Dead, all skills**: only the kill counts: any slot, burning, bleeding, thorns, reaction, power. `kill()` gets the `source` of `damageEnemy` as a new last parameter. A kill by `graveEcho` or `winterHeart` is a fresh first toll, inside the same limits; powers and life on kill take a kill by a toll like any other.
* **Vow**: Change of Vow chills, so the free Cinder Cleave sets off Thermal. The foes of the Rimebinder are chilled already, so Umbral Veil sets it off itself, and the free Hollow Star chills them again. Fervour (4 s) never runs out. Basic, tactical, guard and ultimate stay as they are.
* **Step**: Passing Blade cuts on the way, Frost Step bursts at the start, then comes the toll. An evade still breaks a wind-up, so it fits between two blows of either class.
* **Far**: whatever goes through `strikeEnemy` counts: every slot, each arrow, each tick of Requiem and Starless Winter, the pulse of the ward. Burning, bleeding, thorns, reactions, powers and tolls use `damageEnemy` and do not, so it cannot feed itself.
* Cooldown reduction changes neither 0.7 s nor 1.1 s. A swap or evade that is already cooling is cut to that when the rule begins; when it ends nothing is given back or taken.
* **Great enemy**: the rule ends when `director.encounter` leaves `Waiting` and the living pack is freed; he is never fought with a bell. **Death** ends it at once, the pack goes back into the ground (`freeEnemy`, no loot), the bell stays spent. **A second bell** takes over: the first ends, its second rank does not come, its living dead stay and count for the new one. A change of class keeps the rule. Shrine, tiers and afflictions are untouched.

## 2. The ringing
* Interact key: station in reach, else item, else **unrung bell** within `HERO.stationReach` (2.1 m), so nobody rings while picking up. Click: enemy, loot, station, bell; the hero walks up and rings (`LmbMode.Fetch`). What counts is the picture of the bell from its sill to above the axle (`bellAt` in `core/input.ts`, also used by the cursor): the bronze hangs so high that the ground behind it is 2 to 4 m from the foot. No channel, and it works while enemies are about.
* **0 s** the first rank is marked. **1.1 s** the rule begins and the rank climbs out, one body every 0.06 s; that takes 0.9 s (`AI.spawnSeconds`), so nobody strikes before 2.0 s. **21.1 s** the rule ends.
* **First rank** 5 husks, 2 oathbound soldiers. **Second** 3 husks, 1 votary, 1 soldier, 1 champion soldier (`rollAffixes`). Each has `floor(tier / 3)` more husks: 13 bodies on tiers 0 to 2, 15 on 3 to 5. The second is marked when two or fewer of the first live, or 8 s after it rose, and climbs 1.1 s later.
* **Where**: `BellDef.places` in turn, 3 m or more from the hero when marked; used again if they run out. If he stands within 1.5 m of a mark when it opens, the body takes the mark farthest from him. Nobody rises unmarked. At `DIRECTOR.maxAlive` (40) the rest waits its turn, and stays below when the rule ends. All have the group -2 and `ambush`: they hunt at once, count for no gate and wake nobody.
* **Pay**: if the last of the pack falls while the rule holds, `dropLoot` of a champion where it fell, once. A bell rings once a run and its pack is finite: nothing to farm. Afterwards it hangs still and dark, without a label.

## 3. Placement
`systems/levels/bells.ts`: `placeBells(level, plan, seed): BellDef[]`, called on the finished level at the end of `generateDungeon` (`const level = b.build(); level.bells = placeBells(level, plan, seed); return level;`). It changes nothing else and never sees `rng`; it picks with `new Rng(Math.imul(seed, 0x6b43a9b5) ^ 0x2f1b)`. So every seed keeps its halls, and the fingerprints in `tests/levels.test.ts` and `tests/systems-daily.test.ts` stay unchanged: they hash named fields, and `bells` is not one of them.
1. **Rooms**: all but the start, the great enemy's yard and the shrine room. **Off the way**: the length of a link is |dx| + |dz| between its two centres (the halls run so). Detour of a room = d(p, room) + d(room, q) - d(p, q), the smallest over the legs start, elite, guard, yard, which every run has to walk. More than 1 m = off the way.
2. **Spot**: points every 0.5 m, from 2 m inside the walls. Needed: 1.7 m to anything solid and to the edge of the floor (0.9 m to walk around the collider), 2.3 m from the lanes door - centre, 5 m from the centre of a group (4.25, as `freeDisc` in the level tests asks, where no room at all has a spot with 5: one seed in 200), 4.5 m from stations, 0.8 m from the rim of litter, at most 1 m on the camera side of the centre, 8 places for the pack, as many as its first rank has.
3. **Places**: k = 0..39, angle k * 2.399963, distance 3.2 + 2.6 * frac(k * 0.618034); kept if in the same room 0.6 m from its walls, 0.6 m from anything solid and 0.9 m from the others, with a straight way of 1 m to the bell; at most 16. Solid are also the legs of a doorway, a shut gate and every pot: behind a row of pots a body would be caught. **Best spot** = 0.4 * places + min(clearance, 3) - 0.3 * distance from the centre - 0.5 * metres on the camera side.
4. **First bell**: a random room *on* the way with a spot, the elite's only if there is no other. If none: allow 4 m on the camera side; then 8 m; then a room off the way. **Second**: a random room *off* the way with a spot 24 m or more from the first, else there is only one. **Rule**: `int(0, 3)`, then one of the other three. `rotY` = direction to the centre held within 0.6 rad, so that front and swing show.

(m) 400 seeds: 52 % one, 48 % two; never none, also in 3,720 others; 8 places at least, 11 on average, all with a way to the start; `audit` finds nothing; no prop inside a bell; 7 ms a level. **Nav**: `createNav` drafts `bell_standing` after the stations. A bell blocks sight, so `findSpot` around it finds nothing: use the places. `tests/level-audit.ts` and `tests/level-review.ts` must learn `level.bells` as bodies.

## 4. Data and hooks
Types: section 9. `sim/bells.ts` holds everything; `stepBells(w, dt)` runs in `stepWorld` after `stepDirector`. One-line hooks that do nothing without a rule: `kill()`, `strikeEnemy()` (sets a flag only, its scratch buffers are in use; `stepBells` answers it), `swapStance()`, the end of `advanceEvade()`, `startCooldown()`, `release()` once a core skill is paid, `interact`, `pressLeft`, `fetch`. `targetBell` is cleared wherever `targetStation` is. `core/input.ts` picks `hoverBell` with `bellAt`, unrung bells only. The rule is mirrored as a buff (`grantBuff(w, BuffId.BellDead + rule, 20)`) for the tiles; the truth is `w.bells`. **Saves keep nothing**: no profile field, no version step. `run-rules.ts` and `game.ts` do not change. `BellSim` is plain numbers and typed arrays, so the hash of `tests/sim-run.test.ts` sees it.

## 5. Picture and sound
Each rule has a colour **and** a motion, the same on the bell, under the hero, in the toll and on the tile: **Dead** tallow white `0xfff4dc`, beads run outwards like ripples; **Vow** violet `0xb274ff`, two arcs swing against each other; **Step** verdigris `0x28ac7d`, a wake trails behind his way; **Far** pale ice `0x86ecff`, a needle points at `w.bells.far`. They differ by 24 or more (CIE76) from each other and by 16 or more from both warning sets, for normal sight and three kinds of colour blindness (m). None is red, and none is ever a filled area, which is what a warning is.
* **From 15 m**: the frame, bronze in it, and a soft upright glow in the rule's colour that breathes every 3.2 s with a swing of 4 degrees. Spent: no glow, no swing. It stands upright behind the whole frame, so it washes out neither post, and thins out in front of a hero who stands behind the bell. Three new kinds in the `station-glyphs` draw of `fixtures.ts`: Bell and BellFoot (the light and the sign on the ground, one each per bell; the sign goes over to the hero with the stroke) and BellMark (one, follows the hero); the rule goes into `gB.w`, the signs are drawn in `bell-glyph.ts` and led by `bells-view.ts`.
* **Ringing**: a swing of 35 degrees that dies down over the 20 s, `stage.lights.flash` in the colour, and for each `BellRise` a thin ring closing on its place until the body climbs (`gravespawn` as always). **While it holds**: thin lines on the ground around the hero, 1.3 m. **A toll**: a ring in the colour that reaches r in 0.28 s, and a shape of its own that tells the rule without the colour: Dead one ring in the other with beads, Vow two rings that cross, Step streaks that sweep outwards, Far a streak that falls out of the air and is seen over a crowd. Presets `belltoll` and `bellcall` (pool 10 each) are rings and particles only: no meshes of their own, so they do not count against `HEAVY_BUDGET` and compile nothing.
* **Last three seconds**: with each `BellFade` mark and tile beat once and grow thinner; with reduced flashes they only dim. On `BellOver` the mark runs out as one harmless ring.
* **Draws**: frame, its shadow, the bell: 3 while one is in view. Keep `bell_standing_bell` out of `castsShadow` by name. `roleOf` makes both an `occluder` (the bell hangs above 0.5 m and has no solid), so `Occluders.link` fades them together. Only the probes on the hero's own body count for them (`STAYS`): the ground around him would dissolve the bell from most sides at the moment he rings it. `FRESH` must say `bell_fallen` instead of `bell`, or the frame loses its snow. Place them after all stations, because `place()` draws tints from a stream.
* **Map**: icon `bell` in the rule's colour, dimmed when spent, "Standing Bell" in the legend. **Label** within 5.5 m or under the cursor, key cap in reach, unrung bells only; row ids below those of the stations.

| Cue | When | dB | Sound |
|---|---|---|---|
| `bell.wake` | BellRung | -7 (shrine -8, level up -5) | one deep strike, 2.2 s, 2 channels, duck [-5, 1, 1.4], max 1 |
| `bell.toll` | HazardFire of a toll, instead of `impact.holy` | -10 (reactions -6 to -9) | short bronze, 0.7 s, 2 variations, cooldown 70, max 3, priority 60; rate Dead 1, Vow 1.12, Step 0.84, Far 1.33 at gain 0.7 |
| `bell.last` | BellFade | -15 | damped tap, 0.25 s, not in space; rate 1, 0.94, 0.88 |
| `bell.end` | BellOver, not when he fell | -11 | the bell is caught by hand, 0.9 s |

`BellPaid` plays `ui.objective`. The sounds have 288 kB left below the 6 MB of `tests/audio.test.ts`: these five files take 110 kB at most. Each cue needs a row in `cues.ts`, a recipe in `bake-audio.ts`, a line in `audio-prompts.ts` and a branch in `synth.ts`. **Words** (`ui/bell-words.ts`); banner at BellRung, kicker = name, title = line, `stale` 2: "Bell of the Dead" / "Each kill tolls and strikes all beside it." "Bell of Vows" / "Each Change of Vow tolls. Your next core skill is free.", for the Rimebinder "Each Umbral Veil tolls." and so on: the line names the skill he finds in his bar (`bellLine`). "Wayfarer's Bell" / "Evade freely. Each landing tolls." "Bell Across the Water" / "Each blow tolls on the farthest foe." Paid, side card: "The bell is answered" / "They lie still again". Silenced by the great enemy, line: "The bell will not ring for him." End screen (`run-detail.ts`): the name of the bell, and "Echo of the Dead" for the echo.

## 6. The model
`bell_standing`: 2.1 x 1.1 x 3.3 m, pivot base centre, headstock along x, front +Z, collider radius 0.8. **Silhouette**: two leaning timber posts and a heavy crossbeam, a gallows for one great bell. Iron straps, wax run down one post, nails in the sill. `bell_standing_bell`: 1 x 1 x 1.1 m, a **node of its own like `chest_lid`**, because it swings while the frame stands: one instance moved by `PieceBatch.move` costs a draw, a swing in the shader a material. Its pivot is the axis of the headstock, in the middle of x and z, the bell hangs below it; whole, bronze, clapper inside. Triangles 1,220 + 976. The frame is in the `organic` atlas and the bell in `craft`, because `craft` has no room for both; organic has 4 and craft 8 of 1024 units left. Both are closed on all sides, because they dissolve above 1.2 m.
Two `@piece` in `props_craft.py`; the bell joins `HANGS` in `props_lib.py`; `kitPivot` returns 'centre' for it as for `chest_lid`; the tables of `docs/blender-export-spec.md` come from `export-spec.ts`. Stand-ins for both in `RECIPES` of `kit-loader.ts` (a missing one would fall back to the shorter name): frame = `block` sills and headstock, `bar` posts and struts; bell = the `lathe` of `bell_fallen` at 0.6 scale, crown at y = 0, lip at -1.1. The game shows them until the nodes are in `props.glb`; only `pnpm assets:check` complains.

## 7. The bot
New `Goal.Bell`. It rings with 70 % of its life or more, while no bell is called or holds, when there is a way and no living group has its centre within 14 m of the bell: a bell within 22 m before the next group, all others before the chests and the yard. It has arrived at 1.9 m (the collider stops it before the 1.2 m of stations). **Vow**: it swaps whenever the swap is ready and no free core skill waits. **Step**: it evades towards the foe when nothing is about to land and he is within 6 m. **Dead** and **Far** need nothing. `giveUp` marks a bell it cannot reach. The bot hangs now and then, with bells and without (m: 1 of 192 runs each, Penitent: without bells at level 10, seed 21, and with bells at level 50, seed 12, where the bell was long spent). Both times it walks to and fro between two drops beside an opened chest. `tests/bells-report.ts` names such a run and leaves it and its twin out of the means.

## 8. Balance and checks
A cell = one class at level 1 / tier 0, 10 / 1, 25 / 4 or 50 / 5 with `typicalHero`: eight in all. RULES writes `tests/bells-report.ts` (command line, like `play-report.ts`) with both comparisons; `Play` in `tests/sim-play.ts` gets an option that strips `level.bells`. If a number fails, change the amount of a toll in `BELL`, not the rule. With 32 seeds the standard error of one cell is 3 to 6 points at levels 1 and 10 and up to 24 at level 50, so take more seeds before you change anything.

(m) In a run 1.5 bells are rung, 91 % of the packs lie before the rule ends, 11 s after it began, and in 4 % of the ringings the hero falls.

| Measure | How | Pass |
|---|---|---|
| Time of a run | same seeds with and without bells, 24 per cell | mean at most +15 % in a cell (m: +4 to +9 %) |
| Deaths | same runs | at most +0.75 a run in a cell, +0.25 over all (m: -0.30 to +0.42, all together +0.08) |
| Experience; items and gold a minute | same runs | -5 to +15 % (m: +3 to +7 %); -5 to +25 % (m: +4 to +17 %) |
| No dud | rule bench: rung at once in an emptied room, pack kept at 9, 32 seeds, damage in 20 s against no rule | every rule +10 % or more in every cell, +20 % on average (m: worst cell +13 %, Dead for the Penitent at level 1, a thin margin: 10, 13 and 16 % in three benches while the placement changed, 16 % on 96 seeds; next +17 %, Vow for the Rimebinder at level 10) |
| None too good | same bench | strongest mean gain at most twice the weakest (m: Dead 45, Far 44, Step 41, Vow 31 %, so 1.5) |
| No endless chain | 40 husks with 1 life on one spot, Dead, `graveEcho` worn | 3 tolls a second after the first 3, 40 in all, no echo of an echo, under 512 events a step (m: at most 132 in the bench) |
| Fair | 200 ringings, hero circling the bell | every body marked 1.1 s ahead; none marked within 3 m of him or risen within 1.5 m; no blow before 2.0 s |
| Once, and the end | ring, die, return, ring; two bells at once; every `BellEnd` | no second pack or pay; one rule at a time; buff and short times gone in the same step; three `BellFade` before RanOut |
| Placement, old worlds | seeds 1 to 400; `levels`, `systems-daily` | section 3 holds, `audit` and `findConflicts` clean, under 30 ms a level; hashes unchanged, no bells elsewhere; one click from any place of the pack rings the bell |
| Determinism, memory | `sim-run`, `sim-perf` with a rule holding | same hash twice; under 0.6 ms a step; heap flat (m: 0.13 ms with 40 enemies and a rule holding all the time, 0.6 MB in 20,000 steps) |
| Picture | shots at 15 m, snow and crypt, each rule, last 3 s, both colour sets, WebGPU and `--gl` | the rule can be named without reading; at most +3 draws, +0.3 ms a frame; `programs` the same before and after a ringing; `heavy` at most 12 |

## 9. Files and interfaces
**RULES**: `contracts/level.ts`, `core/ids.ts`, `core/events.ts`, `core/input.ts`, `sim/*`, `systems/*`, the `sim-*`, `levels`, `systems-*` and `input` tests, `level-audit.ts`, `level-review.ts`, `play-report.ts`, `bells-report.ts`. **PICTURE**: `render/*` but `kit-loader.ts`, `vfx/*`, `audio/*`, `ui/*`, `run-detail.ts` (a test wants an icon for each of its names), `scripts/bake-audio.ts`, `scripts/audio-prompts.ts`, `public/assets/audio`, their tests. **MODEL**: `contracts/kit.ts`, `render/kit-loader.ts` (recipes), `tools/blender/env/*`, `scripts/asset-manifest.ts`, `scripts/export-spec.ts`, `docs/blender-export-spec.md`, `props.glb` and its manifest.
First of all RULES pastes blocks 1 to 4 with a bare `sim/bells.ts` (`createBells`, `stepBells`), and MODEL block 5 with both stand-ins. From then on nobody waits: PICTURE sets `w.bells` by hand and pushes the events itself.

```ts
// 1. contracts/level.ts
/** A bell the hero may ring once: it wakes a pack and lends him one rule for a while (docs/standing-bells.md). `rule` = BellRule. */
export interface BellDef {
  x: number; z: number; rotY: number; rule: number;
  /** Where its dead climb out: x, z pairs, 8 to 16 of them, free ground of the same room 3.2 to 5.8 m away. */
  places: readonly number[];
}
bells?: readonly BellDef[]; // in LevelDef after `stations`; left out: none
// 2. core/ids.ts, sim/ledger.ts
export const BellRule = { Dead: 0, Vow: 1, Step: 2, Far: 3 } as const;
/** Called: struck, its dead are on their way. Held: its rule holds. Spent: silent for the rest of the run. */
export const BellState = { Unrung: 0, Called: 1, Held: 2, Spent: 3 } as const;
/** Why a rule ended. */
export const BellEnd = { RanOut: 0, HeroFell: 1, OtherBell: 2, Silenced: 3 } as const;
// BuffId gains (BellDead + rule): BellDead: 9, BellVow: 10, BellStep: 11, BellFar: 12
// Source gains (Bell + rule; SOURCE_COUNT stays 40): Bell: 33, BellEcho: 37
// 3. core/events.ts
/** The hero struck a bell. a = bell, b = BellRule, x/z = bell, v = seconds until its rule holds. */
BellRung: 34,
/** One of its dead is on the way. a = bell, b = EnemyType, x/z = where, v = seconds until it climbs, w = tier. */
BellRise: 35,
/** The rule is about to end. a = bell, b = BellRule, x/z = hero, v = 3, 2, 1 seconds left. */
BellFade: 36,
/** The rule ended. a = bell, b = BellRule, x/z = hero, v = BellEnd. */
BellOver: 37,
/** The whole pack fell in time; the rule holds on. a = bell, b = BellRule, x/z = where the last one fell. */
BellPaid: 38,
// HazardFire gains flags = w.hazards.by of an area of the hero (else 0): a toll has Source.Bell <= flags <= Source.BellEcho, its rule is flags - Source.Bell, the echo's is Dead.
// 4. sim/world.ts; World gains `bells: BellSim` (createBells(level) in sim/create.ts), HeroSim `targetBell: number`, HeroInput `hoverBell: number`, both -1 = none
export interface BellSim {
  /** BellState per LevelDef.bells. */
  readonly state: Uint8Array;
  /** The bell that is Called or Held, -1 = none; BellRule while it holds, else -1; seconds it still holds. */
  at: number; rule: number; left: number;
  /** Bell Across the Water: enemy index the next toll would fall on, -1 = none. */
  far: number;
  // What follows belongs to sim/bells.ts alone.
}
// 5. contracts/kit.ts
/** Frame of a standing bell, its headstock along x; and the bell in it, which levels never place: the level view hangs it at BELL_HANG and swings it around its own x. */
bell_standing: P('props', 2.1, 1.1, 3.3, { r: 0.8 }), bell_standing_bell: P('props', 1, 1, 1.1),
/** Height of the axis the bell swings around, metres above the foot of the frame. */
export const BELL_HANG = 2.75;
```
