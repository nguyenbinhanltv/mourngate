# MOURNGATE: architecture

Original dark-gothic isometric action RPG. Vite, strict TypeScript, Three.js r188 `WebGPURenderer` (automatic WebGL2 fallback), React only for panels.

## Rules

1. `sim/` and `systems/` never import three, DOM or React. They run in Node under vitest. Randomness only through `core/rng.ts`.
2. Views (`render/`, `vfx/`, `audio/`, `ui/`) read `World` and the event queue; they never write sim state. Commands go through `GameApi` (`game.ts`).
3. No allocation in per-step or per-frame code: no closures, array literals, object literals, spreads, `Vector3` creation or string building in hot paths. Use pools and module-level scratch objects.
4. Everything on the GPU is created at load or warm-up, pooled, and disposed by its owner. `renderer.info.memory` must return to the same numbers after every floor reset.
5. Yaw 0 faces +Z; forward = (sin yaw, cos yaw); ground y = 0; metres; seconds.
6. All names, art, icons, text and sound are original. Nothing from an existing franchise.

## Frame

`core/loop.ts`: clamp dt to 0.1 s, run 0..6 fixed steps of 1/60 s, compute `alpha`, then views once: actors, level, camera, VFX, audio, HUD. Then `events.clear()`.
Hitstop holds only the enemy that was struck: `EnemyPool.pause` counts the seconds left, `EnemyPool.held` is 1 in a step in which it stood still. The hero, the other enemies, missiles and areas go on, so `world.hitstop` is always 0. `Ev.Hitstop` reports the length once per blow.

## Module contracts

Signatures are fixed; add helpers freely inside your own files.

| File | Exports |
|---|---|
| `core/asset-url.ts` | `assetUrl(path)`: address of a file below `assets/`, null when the build has no such file. `LISTED`, `DOWNLOAD`. The build writes the table of names into `index.html` |
| `core/asset-file.ts` | `readAsset(path, read, tries?)` asks again after a failure and throws `LostFile` when a file of the build stays away. `glbBytes`, `json`, `picture` read an answer, and give null when it is not the file |
| `core/notice.ts` | `showNotice(text, press)`: one message with one button in front of everything, without React, so it works before the game is there and after it has stopped |
| `sim/world.ts` | pools, `HeroSim`, `HeroInput`, `World` (given) |
| `sim/create.ts` | `createWorld(level: LevelDef, stats: HeroStats, seed: number): World` |
| `sim/step.ts` | `stepWorld(w: World, input: HeroInput, dt: number): void` calls hero, enemies, director, projectiles, hazards, loot, breakables |
| `sim/tuning.ts` | `SKILLS`, `HERO`, `ENEMIES`, `COMBAT` tables (given) |
| `sim/hero.ts` | `stepHero(w, input, dt)`, `requestSkill(w, slot)`, `leapHeight(seconds)`: height of the hero over the ground during Requiem, pure; `h.x` and `h.z` stay the anchor on the ground |
| `sim/combat.ts` | `damageEnemy(w, i, amount, dtype, flags, dx, dz, knock, source)`, `damageHero(w, amount, attacker, flags, dtype, by)`, `debuffHero(w, id, seconds, dps, by)`, `applyStatus(w, i, status, seconds, power)`, `rollHit(w, coef, slot)` returning into scratch, `typedWeapon(w, dtype)` the weapon damage that burns, bleeds and other effects without a roll of their own start from |
| `sim/ledger.ts` | who did it, as numbers: `skillSource(classId, slot)`, `powerSource(bit)`, `Source.*` for damage to enemies, `blame(w, enemy, cause)` for blows on the hero. Damage without a source counts for nobody |
| `sim/projectiles.ts` | `spawnProjectile(w, spec)`, `stepProjectiles(w, dt)` |
| `sim/hazards.ts` | `spawnHazard(w, spec)`, `stepHazards(w, dt)`, `pointInHazard(w, i, x, z, pad)`, `inStorm(w, x, z, pad)`. Areas with the same `HazardPool.lead` are one trail: a victim takes one tick, however many of them it stands in |
| `sim/nav.ts` | `Nav`, `createNav(level)`, `updateFlow(nav, x, z)`, `sampleFlow(nav, x, z, out)`, `moveCircle(nav, x, z, dx, dz, r, out)`, `lineOfSight(nav, ax, az, bx, bz)`, `findPath(nav, ax, az, bx, bz, out: Float32Array): number`, `setGate(nav, gateIndex, open)`, `queryEnemies(w, x, z, r, out: Int16Array): number` (spatial hash), `nearestOpen(nav, x, z, r, out, reach?, sameSide?)`, `addWall` / `removeWall` / `wallStands` for the walls elites raise. Such a wall gives way before it pushes a body through a gate or a level wall |
| `sim/enemies.ts` | `spawnEnemy(w, type, x, z, tier, affix, group, ambush): number`, `stepEnemies(w, dt)`, `bodyScale(type, tier)`, `bodyHp(type, tier)`: size and life of a tier, `EnemyDef.elite` included |
| `sim/boss.ts` | `stepBoss(w, i, dt)`, phases |
| `sim/director.ts` | `DirectorState`, `createDirector(level, mode?)`, `stepDirector(w, dt)`: packs, gates, the boss and his reward, waves, boss rush |
| `sim/loot.ts` | `dropLoot(w, x, z, tier, luck)`, `stepLoot(w, dt)`, `pickup(w, i)`; the item goes to `w.lootItems` until `GameApi` moves it to the inventory. `dropItem(w, x, z, item)` and `layDown(w, item)` (the player's own drop, not picked up again until he has walked away) return the drop index or -1 when the ground is full. `World.bagRoom` counts the free slots of the bag: `pickup` lowers it, `RunRules` sets it |
| `sim/bot.ts` | `createBot(kit?: BotKit): Bot`: plays a run like a careful player, through `HeroInput` alone; `bot(w, input)` before every `stepWorld`. `BotKit` lets it wear items, learn skills and salvage. Its habits (reaction time, spacing, patience) are the table `BOT` in `sim/tuning.ts`. In the game only the debug tools use it (autopilot); it is also the measure of balance in `tests/play-report.ts`, `tests/sim-run.test.ts` and `scripts/parity/rules.mjs` |
| `systems/stats.ts` | `HeroStats`, `createStats()` (given) |
| `systems/stats-compute.ts` | `computeStats(p: Profile, out: HeroStats): void`, `xpForLevel(l)`, `itemPower(it)` |
| `systems/item-gen.ts` | `BASES`, `AFFIXES`, `POWERS`, `generateItem(rng, ilvl, rarity, slot?, uid)`, `rollRarity(rng, luck)` |
| `systems/items-powers.ts` | `LegendaryPower`, `powersFor(slot, classId)`: the powers an item may roll; `PowerDef.notFor` names a class that cannot use one |
| `systems/tiers.ts` | `TIERS`, `applyDifficulty(out, tier, heroLevel, affixes)`, `unlockNextTier(p, tier)`. Life and damage are set so that a hero of the level and gear a tier is meant for needs 90 to 160 s for the boss |
| `systems/profile.ts` | `createProfile()`, inventory operations (pure functions on Profile returning success) |
| `systems/save.ts` | `loadProfile()`, `saveProfile(p)` with version migration, never throws |
| `systems/daily.ts` | `dailySeed`, `afflictionsOf`, `dailyBest`, `dailyReward`, `clearDaily`: day and tier alone decide a daily descent |
| `run-detail.ts` | `runDetail(w): RunDetail` turns the ledger into names for the end screen |
| `systems/levels/*.ts` | `buildMourngate(): LevelDef` hand-made three-zone level |
| `systems/dungeon-gen.ts` | `generateDungeon(seed, tier): LevelDef` |
| `render/stage.ts` | `createStage(canvas, opts): Promise<Stage>` renderer, scene, camera, pipeline, light pool, quality |
| `render/camera.ts` | `IsoCamera` follow, look-ahead, zoom, trauma shake, free orbit, `screenToGround(nx, ny, out)`, `worldToScreen(x, y, z, out)` |
| `render/lights.ts` | `LightPool` fixed number of point lights; `flash(x, y, z, color, intensity, radius, life)`, `setStatic(lights: LightDef[])` |
| `render/level-view.ts` | `createLevelView(stage, level, kit): LevelView` instanced kit, floor, fog cards, occluder fade, gates, breakables |
| `render/actors.ts` | `createActors(stage, assets): Actors` with `sync(w, alpha, dt)`; crowd (one draw per type), hero, sockets, weapon trails, afterimages |
| `render/crowd.ts` | baked-animation instancing (see engine-notes) |
| `render/decals.ts` | fixed ring buffer `DecalRing.add(kind, x, z, yaw, size, life)` |
| `render/telegraphs.ts` | draws `HazardPool` wind-ups and active areas |
| `render/loot-view.ts` | drops, beams, globes |
| `render/weather.ts` | snow, ash, embers, rain around the camera |
| `vfx/system.ts` | `createVfx(stage): Vfx` `play(id, params)`, `onEvents(w)`, `update(dt, w)`, `warmup()`, `dispose()` |
| `vfx/presets/<id>.ts` | default `VfxPreset` (contracts/vfx-preset.ts) |
| `audio/engine.ts` | `createAudio(): AudioEngine` `onEvents(w, listener)`, `play(cue, x?, z?)`, `setMix(settings)`, `unlock()`, `dispose()`. A cue with `warns` (dB) plays on a bus of its own, and hero, crowd and loot step back for it |
| `ui/look.ts` | `Look`: colours of danger, strength of flashes and size of numbers for the interface, from the settings; `startCalm` for a new profile |
| `ui/hud.ts` | imperative HUD: `createHud(root, api): Hud` `sync(w, cam, dt)` |
| `ui/panels/*.tsx` | React drawers, `useGame()` |
| `game.ts` | `Game` wires everything and implements `GameApi` |
