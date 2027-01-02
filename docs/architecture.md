# MOURNGATE: architecture

Original dark-gothic isometric action RPG. Vite, strict TypeScript, Three.js r188 `WebGPURenderer` (automatic WebGL2 fallback), React only for panels.

## Rules

1. `sim/` and `systems/` never import three, DOM or React. They run in Node under vitest. Randomness only through `core/rng.ts`.
2. Views (`render/`, `vfx/`, `audio/`, `ui/`) read `World` and the event queue; they never write sim state. Commands go through `GameApi` (`game.ts`).
3. No allocation in per-step or per-frame code: no closures, array literals, object literals, spreads, `Vector3` creation or string building in hot paths. Use pools and module-level scratch objects.
4. Everything on the GPU is created at load or warm-up, pooled, and disposed by its owner. `renderer.info.memory` must return to the same numbers after every floor reset.
5. Yaw 0 faces +Z; forward = (sin yaw, cos yaw); ground y = 0; metres; seconds.
6. All names, art, icons, text and sound are original. Nothing from an existing franchise. One thing was made by others, the font below.

## Frame

`core/loop.ts`: clamp dt to 0.1 s, run 0..6 fixed steps of 1/60 s, compute `alpha`, then views once: actors, level, camera, VFX, audio, HUD. Then `events.clear()`.
Hitstop holds only the enemy that was struck: `EnemyPool.pause` counts the seconds left, `EnemyPool.held` is 1 in a step in which it stood still. The hero, the other enemies, missiles and areas go on, so `world.hitstop` is always 0. `Ev.Hitstop` reports the length once per blow.

## The font of the Vietnamese version

`public/assets/fonts/viet.woff2` is one file of 25 KB, weights 400 to 700, cut out of Vollkorn by `scripts/fonts/viet.py`. Nothing loads it yet. English keeps the fonts of the system, so no page, no style sheet and no preload may name it: the Vietnamese words bring it with them.

```ts
const face = new FontFace('Mourngate Viet', `url(${assetUrl('fonts/viet.woff2')})`, { weight: '400 700' });
document.fonts.add(await face.load());
```

* Wait for it before anything is painted: a canvas takes the next font without a word.
* It has the letters of Vietnamese and the signs of our texts, and no others. `tests/viet-font.test.ts` finds a new sign; the list is in the script.
* Figures stand on the line and are equally wide without a switch. There are no italics. Set `font-synthesis-style: none` for Vietnamese, or the browser slants the letters where a rule asks for italics, and a slanted ễ is hard to read.
* The grave of ầ, ề and ồ stands left of the circumflex. In Vollkorn it is on the right, and at 11 to 15 px nobody could tell it from the acute.
* Words such as Vĩnh, Tĩnh, Vặn and Về have more room behind the capital than in Vollkorn, where the accent runs into its arm. The script measures every such pair and stops when two come closer than 0.036 of the letter size.
* At 11.2 px on an ordinary screen ế and ể look nearly the same, as do ớ and ở. Words can be read, but no smaller text should be set, and none where the tone alone decides.
* Letters reach 1.06 of their size above the line and 0.25 below it, brackets 0.28. The font tells the browser the same, so text stands in a row where PT Serif would.
* `vietWidth` in `tests/viet-width.ts` says how wide a text becomes.

## Module contracts

Signatures are fixed; add helpers freely inside your own files.

| File | Exports |
|---|---|
| `core/asset-url.ts` | `assetUrl(path)`: address of a file below `assets/`, null when the build has no such file. `LISTED`, `DOWNLOAD`, `BUILD` (the release, or `local`). The build writes the table of names into `index.html` |
| `core/asset-file.ts` | `readAsset(path, read, tries?)` asks again after a failure and throws `LostFile` when a file of the build stays away. `glbBytes`, `json`, `picture` read an answer, and give null when it is not the file |
| `core/model-file.ts`, `core/unpack.worker.ts`, `core/packed-glb.ts` | `readModel(path)`: a model as plain GLB. `pnpm build` packs every model (`scripts/pack-glb.ts`), and one worker unpacks them; if it fails, the page does. `public/` and the dev server have the plain files |
| `core/keys.ts` | `actionOf(map, key)`, `keyFor(map, action)`, `bind(map, action, key)`: which key does what. The save keeps only what differs from the game's own keys. `keyName(key)`: what is printed on it. Whoever shows a key asks here, or `look.cap(action)` in the HUD; no key stands in a text. `bindMouse`, `mouseFor` and `actionOfMouse` are the same for the mouse (`walkable`: without W A S D the basic skill keeps a button, because the hero walks with it), `bindButton`, `buttonFor` and `actionOfButton` for the gamepad, and both answer with a button while `onPad` of the game is set |
| `core/pad-print.ts` | `printOn(button, print)`: what is printed on a button of an Xbox, PlayStation or Nintendo gamepad; `printOf(pad)` knows which one it is by what the browser tells. Code and save always speak of the places, under their Xbox names; only what the player reads goes through here (`api.print`, `look.cap`, `PadKey`) |
| `core/input.ts` | `InputLayer`: keys, mouse and gamepad as one `HeroInput` per frame. While somebody plays, the thumb buttons of the mouse do not turn the pages of the browser (`onSide`). What one press keeps on lives here (`stay`), and the simulation is only told `stays`: it decides when such a skill strikes and when it rests (`waits` in `sim/hero.ts`) |
| `core/next-frame.ts` | `nextFrame()`, `patiently(p, ms)` |
| `core/notice.ts` | `showNotice(text, press)`: one message with one button in front of everything, without React, so it works before the game is there and after it has stopped |
| `core/portal.ts` | what differs in a copy of the game for a portal (`vite build --mode itch` or `crazygames`, see `portals.md`): `page()`, `LICENCES`, `OWN_FULL_SCREEN`. Nobody else asks for the mode |
| `core/frame.ts` | `holdPage()`: in a frame, keys and wheel do not scroll the page around the game. It hears the keys after `core/input.ts`, which leaves alone what was used before it. `holdKey(e)` is for a message that lets no key through to the window |
| `core/pads.ts` | `gamepads()`: the only place that asks the browser for gamepads, because in some frames the question is an error |
| `sim/world.ts` | pools, `HeroSim`, `HeroInput`, `World` (given) |
| `sim/create.ts` | `createWorld(level: LevelDef, stats: HeroStats, seed: number): World` |
| `sim/step.ts` | `stepWorld(w: World, input: HeroInput, dt: number): void` calls hero, enemies, director, projectiles, hazards, loot, breakables |
| `sim/tuning.ts` | `SKILLS`, `HERO`, `ENEMIES`, `COMBAT` tables (given) |
| `sim/hero.ts` | `stepHero(w, input, dt)`, `requestSkill(w, slot)`, `leapHeight(seconds)`: height of the hero over the ground during Requiem, pure; `h.x` and `h.z` stay the anchor on the ground |
| `sim/help.ts` | `World.help`, what the player has made easier: the share of a blow that reaches him (`damageHero`, before the barrier), potions that drink themselves (`readInput`), and `leanTo(w, def, x, z, step)`, whom a blow that would meet nobody turns to (`aim` in `sim/hero.ts`). It counts all that the cast sends out: shards, a star with its burst and its twin, the wave of the last blow. `aimsAtBreakable`: what breaks under the cursor keeps the aim. Neutral in a new world; the rules do not know the settings |
| `sim/combat.ts` | `damageEnemy(w, i, amount, dtype, flags, dx, dz, knock, source)`, `damageHero(w, amount, attacker, flags, dtype, by)`, `debuffHero(w, id, seconds, dps, by)`, `applyStatus(w, i, status, seconds, power)`, `rollHit(w, coef, slot)` returning into scratch, `typedWeapon(w, dtype)` the weapon damage that burns, bleeds and other effects without a roll of their own start from |
| `sim/ledger.ts` | who did it, as numbers: `skillSource(classId, slot)`, `powerSource(bit)`, `Source.*` for damage to enemies, `blame(w, enemy, cause)` for blows on the hero. Damage without a source counts for nobody |
| `sim/projectiles.ts` | `spawnProjectile(w, spec)`, `stepProjectiles(w, dt)` |
| `sim/hazards.ts` | `spawnHazard(w, spec)`, `stepHazards(w, dt)`, `pointInHazard(w, i, x, z, pad)`, `inStorm(w, x, z, pad)`. Areas with the same `HazardPool.lead` are one trail: a victim takes one tick, however many of them it stands in |
| `sim/nav.ts` | `Nav`, `createNav(level)`, `updateFlow(nav, x, z)`, `sampleFlow(nav, x, z, out)`, `moveCircle(nav, x, z, dx, dz, r, out)`, `lineOfSight(nav, ax, az, bx, bz)`, `findPath(nav, ax, az, bx, bz, out: Float32Array): number`, `setGate(nav, gateIndex, open)`, `queryEnemies(w, x, z, r, out: Int16Array): number` (spatial hash), `nearestOpen(nav, x, z, r, out, reach?, sameSide?)`, `addWall` / `removeWall` / `wallStands` for the walls elites raise. Such a wall gives way before it pushes a body through a gate or a level wall |
| `sim/enemies.ts` | `spawnEnemy(w, type, x, z, tier, affix, group, ambush): number`, `stepEnemies(w, dt)`, `bodyScale(type, tier)`, `bodyHp(type, tier)`: size and life of a tier, `EnemyDef.elite` included |
| `sim/boss.ts` | the stage of the great enemies: `startBoss(w, x, z, arena, affix, type?)`, `stepBoss(w, i, dt)`, `stepBossDeath`, phases, chains, rests, rage. `BossScript` is what a great enemy has to bring, `SCRIPTS[type]` who has one; whether a body fights here is said by `Tier.Boss`, not by its type. `endChain(w, i)` lets a script make the running attack the last of its chain. Views read `BossFight`, they never write it |
| `sim/bosses/*` | `cantor.ts` (Osmund) and `wright.ts` (Wystan): the moves of one great enemy each; `parts.ts`: what they share. `wright.ts` also exports `cordCount(f)`, the cords of the web, for the views (see below). These modules, `boss.ts` and `enemies.ts` import each other in a circle: while loading they may use constants of `tuning.ts` and `ids.ts` only |
| `sim/director.ts` | `DirectorState`, `createDirector(level, mode?)`, `stepDirector(w, dt)`: packs, gates, the boss and his reward, waves, boss rush. Who waits in which round of the Trial is `BOSS_RUSH.order`; a level that names a great enemy (`LevelDef.boss.type`) keeps him in every round |
| `sim/loot.ts` | `dropLoot(w, x, z, tier, luck)`, `stepLoot(w, dt)`, `pickup(w, i)`; the item goes to `w.lootItems` until `GameApi` moves it to the inventory. `dropItem(w, x, z, item)` and `layDown(w, item)` (the player's own drop, not picked up again until he has walked away) return the drop index or -1 when the ground is full. `World.bagRoom` counts the free slots of the bag: `pickup` lowers it, `RunRules` sets it |
| `sim/bells.ts` | the standing bells (`docs/standing-bells.md`): `ringBell(w, i)`, `ringNearest(w)`, `stepBells(w, dt)`, `canRing(w, i)`; the `bellHears*` hooks that `combat.ts` and `hero.ts` call where the hero does what makes a bell toll. `World.bells` is the truth, the buffs `BellDead + rule` only show it. Its numbers are `BELL` in `sim/tuning.ts`, measured by `tests/bells-report.ts` |
| `sim/contracts.ts` | the contracts of the ringers (`docs/contracts.md`): `stepContract(w, dt)` right after the bells, `openLid(w)`, and what `kill` asks (`firstFall`, `xpShare`, `contractHearsDeath`). `World.contract` is the truth, but reads as open where `LevelDef.contract` is left out: ask for that first. Views ask `purseNow`, `packsToNail` and `contractMark`. Its bodies have the group `CONTRACT_GROUP`: they count for no gate and wake nobody. Its numbers are `CONTRACT` in `sim/tuning.ts`, measured by `tests/contracts-report.ts` |
| `sim/candles.ts` | the candles of a vigil (`docs/vigil-candles.md`): `offerCandles(w)`, `stepCandles(w, dt)` and `snuffCandles(w)`, called by the director between the waves, and `keeps(w, light)`, which the rules ask where something is worked out. `World.candles` is the truth. Its numbers are `CANDLES` in `sim/tuning.ts`, measured by `tests/candles-report.ts` |
| `sim/wisps.ts` | the grave lights of an undervault (`docs/grave-lights.md`): `raiseWisp(w)` when a pack is gone, `stepWisps(w)`, `setWisps(w, x, z)` at the basin, `basinShare(lights)` for the life of the great enemy, `leadHome(w)` and `wispHome(w, x, z)` at the last chest, all but `setWisps` called by the director. `World.wisps` is the truth. Its numbers are `WISPS` in `sim/tuning.ts`, measured by `tests/lights-report.ts` |
| `sim/waking.ts` | a new hero lacks most of his skills, and packs bring them back (`docs/first-ten-minutes.md`): `wake(w, strength, first)` from `RunRules` before a campaign, `stepWaking(w, dt)` after the director and only while `HeroSim.skills` is not full, `giveAll(w)`. `World.waking` says where the flames stand and what is on its way; the packs are `LevelDef.embers`, the softer beginning `LevelDef.waking`, the numbers `WAKE` in `sim/tuning.ts`, measured by `tests/first-report.ts` |
| `sim/night.ts` | the half minute before a new hero wakes (`docs/first-ten-minutes.md`, section 7): `createNight(level, stats, classId, seed)` makes a second world on the same level, `arm` gives it another hero, `stepNight` stands in the place of `stepDirector` while `DirectorState.night` is there (mode `night`). In it `kill` pays nothing. `NightState.bodies` is the one thing that the game writes: whose models are there, so that nobody climbs out without one. Views ask `isDecided`, `darkness`, `mayLeave`. `Game.world` is the night and `Game.after` the campaign until `isOver`; then `wakeFrom` and `Views.change`. Numbers in `NIGHT` of `sim/tuning.ts` |
| `sim/wax.ts` | wax on the floor (`docs/wax.md`): `pour(w, x, z, r, seconds, lump?, state?)`, `inSoft(w, x, z)`, `waxPace` for whoever walks, `stepWax(w, dt)`, and the `waxHears*` hooks that `combat.ts`, `hazards.ts` and `projectiles.ts` call for every blow of the hero. Whoever adds a new way to strike calls them too. `World.wax.on` is false where the level has no `wax`: then nothing here does anything. Its numbers are `WAX` in `sim/tuning.ts` |
| `sim/yard.ts` | the practice yard: `openYard(w, seed?)` turns a world into one, `stepYard(w)` counts after everything else of a step, and `World.yard` is the tally. `sinceFirst`, `lately`, `trialSeconds`, `beforeThen`, `nowThen`, `outgrew` and `counts` read it. The puppet is an enemy of its own (`EnemyType.Puppet`): every blow goes through `damageEnemy` like any other, only its life stays. Numbers are `YARD` in `sim/tuning.ts` |
| `sim/bot.ts` | `createBot(kit?: BotKit, heeds?, takes?, gives?): Bot`: plays a run like a careful player, through `HeroInput` alone; `bot(w, input)` before every `stepWorld`. `BotKit` lets it wear items, learn skills and salvage. Its habits (reaction time, spacing, patience) are the table `BOT` in `sim/tuning.ts`. In the game only the debug tools use it (autopilot); it is also the measure of balance in `tests/play-report.ts` (one round of the Trial: `--kind bossrush --first 2 --last 2`), `tests/sim-wright-bot.test.ts`, `tests/sim-run.test.ts` and `scripts/parity/rules.mjs` |
| `systems/stats.ts` | `HeroStats`, `createStats()` (given) |
| `systems/stats-compute.ts` | `computeStats(p: Profile, out: HeroStats): void`, `xpForLevel(l)`, `itemPower(it)` |
| `systems/item-gen.ts` | `BASES`, `AFFIXES`, `POWERS`, `generateItem(rng, ilvl, rarity, slot?, uid)`, `rollRarity(rng, luck)` |
| `systems/item-sets.ts` | `SETS`, `SetId`, `setOf(item)`, `wholeSet(gear)`: three bases that tell one story, rare or better. Known by the base, so a save holds nothing about them. `computeStats` writes `HeroStats.set`, and the sim asks `wears(w, SetId.…)`. Numbers in `SETS` of `sim/tuning.ts` |
| `systems/items-powers.ts` | `LegendaryPower`, `powersFor(slot, classId)`: the powers an item may roll; `PowerDef.notFor` names a class that cannot use one |
| `systems/tiers.ts` | `TIERS`, `applyDifficulty(out, tier, heroLevel, affixes)`, `unlockNextTier(p, tier)`. Life and damage are set so that a hero of the level and gear a tier is meant for needs 90 to 160 s for the boss |
| `systems/strength.ts` | `FULL`, `WAKING`, `UNSEEN`, `readStrength(v, played)`: which skills a hero has, one bit per `SkillSlot`, in the save as `Profile.strength`; `UNSEEN` = the night comes first |
| `systems/profile.ts` | `createProfile()`, a whole hero; `newcomer()`, a stranger who wakes with few skills; inventory operations (pure functions on Profile returning success) |
| `systems/save.ts` | `loadProfile()`, `saveProfile(p)` with version migration, never throws. `keepsSaves()`: false where the browser stores nothing, and then the title says so |
| `systems/save-file.ts` | `saveFileText(p)`, `saveFileName(p, day)`, `readSaveFile(file)`: the saved game as a file and back through `parseSave`. A mark stands around the profile, and a file without it is refused, unless it is the bare text of a save: bag, reliquary, gear and the count of items found. Gives the profile, or why not. `Game.loadSave(profile)` puts it in the place of the present one and leads to the title, as `resetSave` does; the settings stay |
| `systems/daily.ts` | `dailySeed`, `afflictionsOf`, `dailyBest`, `dailyReward`, `clearDaily`: day and tier alone decide a daily descent |
| `systems/mark.ts` | `readMark`, `markHash`: the time of a friend in the part of the address behind the `#`. Anybody can write one, so it is only shown and never reaches the save |
| `run-detail.ts` | `runDetail(w): RunDetail` turns the ledger into names for the end screen |
| `word.ts`, `ui/panels/word.tsx` | "Tell the ringer": `factsOf(game)` is everything a message may say about a run, `factLines` shows it to the player, `sendWord` sends it. `WordPage` stands in front of the page it was opened from, which keeps its state; what was typed outlives a closed page |
| `count.ts` | `Count`: each step of the list in `contracts/server.ts` at most once per visit. `main.tsx` makes it, `Game.count` is null where nobody is counted (`isVisit`). It reads the world after every frame, like a view. Whoever adds a step adds it to the list, to `public/privacy.md` and to the line in `ui/panels/counted.tsx` |
| `systems/levels/*.ts` | `buildMourngate(): LevelDef` hand-made three-zone level |
| `systems/levels/bells.ts` | `placeBells(level, plan, seed)`: one or two standing bells in a finished undervault, with dice of its own, so that no seed changes its halls |
| `systems/levels/contracts.ts` | `placeContract(level, plan, seed, tier, force?)`: the one contract of a finished undervault, after the bells and like them with dice of its own |
| `systems/levels/basin.ts` | `placeBasin(level, plan)`: the basin for the grave lights, after bells and contract, before the wax works, and without dice; it takes the place of loose litter only |
| `systems/levels/wax-works.ts` | `openWaxWorks(level, plan, cost)`: the rooms with vats keep wax (`LevelDef.wax`), and their packs are paid out again as Taperlings. No dice. It is the last step of `generateDungeon` and has to stay that: it reads what bells and contracts have chosen |
| `systems/levels/yard.ts` | `buildYard()`: a small court without anything to fight, break or find. It is a `Place` but no `RunKind`, so saves, records and history know nothing of it |
| `systems/dungeon-gen.ts` | `generateDungeon(seed, tier, contract?, wax = true): LevelDef`; `contract` forces a `ContractKind` for tests and pictures, -1 = none; `wax` false leaves out the wax works, for comparisons. Every undervault ends in Wystan's yard, a sealed rotunda with a bare floor of 9 m. A seed names the same halls for good (the daily descent lives on it): whoever takes something out keeps its draws from `rng`. `recast` furnishes up to three rooms anew, with dice of its own: a bone hall for an ossuary, a cistern for a flooded hall, wax works for a nave or chapel |
| `render/stage.ts` | `createStage(canvas, opts): Promise<Stage>` renderer, scene, camera, pipeline, light pool, quality |
| `render/camera.ts` | `IsoCamera` follow, zoom, the picture on narrow screens and what is seen of it (`World.view`, read by `sim/sight.ts`), trauma shake, free orbit, `screenToGround(nx, ny, out)`, `worldToScreen(x, y, z, out)` |
| `render/lights.ts` | `LightPool` fixed number of point lights; `flash(x, y, z, color, intensity, radius, life)`, `setStatic(lights: LightDef[])` |
| `render/level-view.ts` | `createLevelView(stage, level, kit): LevelView` instanced kit, floor, fog cards, occluder fade, gates, breakables, water in the moat and in `LevelDef.pools`, the coffin of a contract; its ring is drawn by `contract-glyph.ts`. The kit loads `vault.glb` (`LATE_KIT`) only for a level that stands pieces of it, or once the first frame is drawn |
| `render/terrain.ts` | `createTerrain(level, fields, layers, rock): Terrain` snow ground of the yards with its lips, drifts and footprints; `heightAt`, `seat` (see engine-notes) |
| `render/snow-cover.ts` | `snowCover(fields, p, up, rise): Cover`, `snowLeft`, `trodden`: how deep the snow lies and what the feet have left of it, one rule for the ground, the carpets on it and the slabs in it. `snowSkin` is its colour and its crust, for the ground and for the surface `yard`, which floor pieces get where they lie in a yard (`level-view.ts`) |
| `render/brink.ts` | outline of snow that ends over a drop, cut from what carries it |
| `render/actors.ts` | `createActors(stage, assets): Actors` with `sync(w, alpha, dt)`; crowd (one draw per type), hero, sockets, weapon trails, afterimages |
| `render/late.ts` | every enemy but the husk, and the weapons nobody wears, come after the title, in the order in which a hero meets them (`LATE_FOES`). Until then a shell with the same shaders stands in their place; `LateModels` fetches them one by one (`Actors.prefetch`), or at once when somebody needs one (`Actors.ready(types)`). `Views.lacksFoe` sees one without a model coming into the picture and makes the game wait behind the loading screen; a run that begins among enemies waits for them before it starts (`castOf` in `views.ts`, see engine-notes). The night never waits: `Views.bodies` tells it who is there |
| `render/hero-view.ts` | the heroes: poses, class change, weapon, afterimages. `setEquipment` only notes the three bases; the next `sync` dresses him, so it may come before the class is known. `ready()` waits for the pieces he wears |
| `render/ahead.ts` | `covered`, `coveredByLimbs`, `forward`, `pullOf`: who hides the hero from the camera, and how far his depth moves to bring him in front |
| `contracts/server.ts` | what a page may send to the small server, and the limits of it: `Word` with its `Facts`, `Count` with its `STEPS`. It imports nothing, because the server reads the same file |
| `server/*.ts` | the small server itself, outside `src/` and no part of the game: `service.ts` (the door), `validate.ts`, `limits.ts`, `store.ts`, `read.ts` for the owner. Node runs the files as they are, so only what can be stripped: no enums, no parameter properties, `.ts` in every import. See `docs/deployment.md`, section 8 |
| `contracts/gear.ts` | `gear.json`, which base has which shape (`GEAR_SHAPES`), how large a piece may be (`GEAR_ROOM`), `bodyRange` and `pieceTriangles`: what is drawn of the body and of a piece |
| `render/wardrobe.ts`, `render/gear-loader.ts` | `Wardrobe`: one `GearSlot` each for helm and chest, made once and overwritten at every change (see engine-notes); `look(classId, slot, base)` is null while a piece is on its way. `prefetch` fetches the files of all pieces after the loading screen of every level, also those that were lost before |
| `render/hero-shell.ts` | `HeroShell`: body, helm and chest in one mesh, for his outline behind walls, his shadows and his afterimages |
| `render/gear.ts` | the dyes of helms and chests |
| `render/crowd.ts` | baked-animation instancing (see engine-notes) |
| `render/decals.ts` | fixed ring buffer `DecalRing.add(kind, x, z, yaw, size, life)`; cracks are kept as a distance in the fifth row of its atlas, blood and wax as a depth in the sixth: a thin film lets the floor through, a pool does not |
| `render/wax-view.ts` | `createWaxView(stage): WaxView`: all pools of `World.wax` and their wicks in one draw, and nothing while none lies. It remembers what it drew, so that a pool fades which the rules have dropped at once. Soft wax is drawn over firm wax, because it is what counts where both lie. `keeps(x, z)`: marks of wax are left out there, because what slows must not look like what does not |
| `render/telegraphs.ts` | draws `HazardPool` wind-ups and active areas, wind-ups once more on a great enemy who hides them (he is drawn first, `GREAT_ORDER` in `ahead.ts`), the web of Wystan, and what hurts nobody: the nails before a nailed coffin and the rope of a contract |
| `render/loot-view.ts` | drops, beams, globes, the candles of a vigil with their rings. One material for all models: a metalness below 0 says glass with blood in it (globe and vial). Nothing here glows red, because red on the floor warns (`tests/loot-view.test.ts`) |
| `render/weather.ts` | snow, ash, embers, rain around the camera |
| `render/bells-view.ts` | swings the standing bells and leads the sign of the rule that holds under the hero; the signs are drawn by `bell-glyph.ts`, their four lights are `BELL_LIGHT` in `bell-look.ts` for every view |
| `vfx/system.ts` | `createVfx(stage): Vfx` `play(id, params)`, `onEvents(w)`, `update(dt, w)`, `warmup()`, `dispose()`. `setBlood(on)`: the host through which every preset reaches particles and ground gives ash and wax for blood. Whatever is as red as blood is a `wet` spec in `vfx/particles.ts` and carries what flies in its place, with the same numbers; the mark `blood` becomes `tallow` |
| `vfx/presets/<id>.ts` | default `VfxPreset` (contracts/vfx-preset.ts) |
| `audio/engine.ts` | `createAudio(): AudioEngine` `onEvents(w, listener)`, `play(cue, x?, z?)`, `setMix(settings)`, `unlock()`, `dispose()`. A cue with `warns` (dB) plays on a bus of its own, and hero, crowd and loot step back for it. A cue's `group` says when it is fetched: `core` at the start, the group of a class or of the great enemies when they are there, `wax` in a level with wax |
| `ui/look.ts` | `Look`: colours of danger, strength of flashes and size of numbers for the interface, from the settings; `startCalm` for a new profile |
| `ui/full-screen.ts` | `canFillScreen()`, `fillScreen(on)`, `useFilledScreen()` for the switch in the settings. Esc goes on closing panels where the browser allows it, and holding it ends the full screen |
| `ui/hud.ts` | imperative HUD: `createHud(root, api): Hud` `sync(w, cam, dt)` |
| `ui/lead.ts` | `Lead`: one line over the bar, a key and what it does, for a hero who woke without his skills, and in the night before. It goes when he has done it. `LootLabels.lead` keeps names above it |
| `ui/skip.ts` | `SkipSign`: lower right, how to leave the night. A press goes through it to the fight while he strikes or where an enemy stands behind it |
| `ui/tally.ts` | `TallyPanel`: what `sim/yard.ts` counts, four times a second, in the place of the next goal. `companyWords`, `versus` and `advice` are its texts |
| `ui/panels/*.tsx` | React drawers, `useGame()` |
| `help.ts` | `giveHelp(w, settings, daily, onPad)` fills `World.help` before the steps of each frame, `paceOf` is the speed of the game (`Game.timeScale`). Both are neutral in a daily descent, and the gamepad keeps its own aim |
| `game.ts` | `Game` wires everything and implements `GameApi` |

### The web of Wystan

He lays it with nails and draws it with a cord, and the views draw what `BossFight` (`sim/boss.ts`) says at each moment.

| Moment | Fields |
|---|---|
| nail thrown, 0.35 s into each `nail` | `nails` grows by one, `nailX`/`nailZ` say where, `nailT` runs from -0.95 to 0 in the air and goes on counting. A nail closer than 1.5 m to another has a warning and a blow but no entry: it drives the old one deeper |
| reel, 0.85 s from the start of `cord` | `web` = `Web.Slack`: all `cordCount(f)` cords hang, no danger |
| red, 1.15 s | `web` = `Web.Red`: cord n is taut and red when bit n of `taut` is set, the others stay slack. `bound` = 1 when the pull will hold him. Nothing of this changes until the pull |
| pull | `web`, `taut` and `bound` are 0 again. `Ev.BossBound` when he is held; he goes into `Stun` without an `Active` |
| `walkcord`, wind-up and way | `web` = `Web.Walked`: only cords 0 to nails - 2, no way back. `stopX`/`stopZ` are where he turns, `torn` nails are out of the floor, and a cord goes with its second nail |
| end of the chain, a stun, a change of phase, his death | cords go at once; `nailEnd` counts from 0.5 s (and the rest of the last flight) down to 0, then `nails` is 0. It is -1 while they stand, and goes on over his corpse |

The red bands and the lanes of his way are hazards of kind `Cord`, and the seals of kind `CoffinNail`, all with damage 0: they only warn. The blow is dealt once for all of them, by the pull, the seal or his body. `fairWeb` leaves the cord closest to the hero slack while he has no straight way out of 2.8 m or less; `tests/sim-wright-web.test.ts` proves it over thousands of webs.
