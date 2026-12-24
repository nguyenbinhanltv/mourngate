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
Hitstop freezes combat inside the sim (`world.hitstop`), while VFX and camera keep running on real time.

## Module contracts

Signatures are fixed; add helpers freely inside your own files.

| File | Exports |
|---|---|
| `sim/world.ts` | pools, `HeroSim`, `HeroInput`, `World` (given) |
| `sim/create.ts` | `createWorld(level: LevelDef, stats: HeroStats, seed: number): World` |
| `sim/step.ts` | `stepWorld(w: World, input: HeroInput, dt: number): void` calls hero, enemies, director, projectiles, hazards, loot, breakables |
| `sim/tuning.ts` | `SKILLS`, `HERO`, `ENEMIES`, `COMBAT` tables (given) |
| `sim/hero.ts` | `stepHero(w, input, dt)`, `requestSkill(w, slot)` |
| `sim/combat.ts` | `damageEnemy(w, i, amount, dtype, flags, dx, dz, knock)`, `damageHero(w, amount, attacker, flags)`, `applyStatus(w, i, status, seconds, power)`, `rollHit(w, coef, slot)` returning into scratch |
| `sim/projectiles.ts` | `spawnProjectile(w, spec)`, `stepProjectiles(w, dt)` |
| `sim/hazards.ts` | `spawnHazard(w, spec)`, `stepHazards(w, dt)`, `pointInHazard(w, i, x, z, pad)` |
| `sim/nav.ts` | `Nav`, `createNav(level)`, `updateFlow(nav, x, z)`, `sampleFlow(nav, x, z, out)`, `moveCircle(nav, x, z, dx, dz, r, out)`, `lineOfSight(nav, ax, az, bx, bz)`, `findPath(nav, ax, az, bx, bz, out: Float32Array): number`, `setGate(nav, gateIndex, open)`, `queryEnemies(w, x, z, r, out: Int16Array): number` (spatial hash) |
| `sim/enemies.ts` | `spawnEnemy(w, type, x, z, tier, affix, group, ambush): number`, `stepEnemies(w, dt)` |
| `sim/boss.ts` | `stepBoss(w, i, dt)`, phases |
| `sim/director.ts` | `DirectorState`, `createDirector(level)`, `stepDirector(w, dt)` |
| `sim/loot.ts` | `dropLoot(w, x, z, tier, luck)`, `stepLoot(w, dt)`, `pickup(w, i)`; the item goes to `w.lootItems` until `GameApi` moves it to the inventory |
| `systems/stats.ts` | `HeroStats`, `createStats()` (given) |
| `systems/stats-compute.ts` | `computeStats(p: Profile, out: HeroStats): void`, `xpForLevel(l)`, `itemPower(it)` |
| `systems/item-gen.ts` | `BASES`, `AFFIXES`, `POWERS`, `generateItem(rng, ilvl, rarity, slot?, uid)`, `rollRarity(rng, luck)` |
| `systems/profile.ts` | `createProfile()`, inventory operations (pure functions on Profile returning success) |
| `systems/save.ts` | `loadProfile()`, `saveProfile(p)` with version migration, never throws |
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
| `audio/engine.ts` | `createAudio(): AudioEngine` `onEvents(w, listener)`, `play(cue, x?, z?)`, `setMix(settings)`, `unlock()`, `dispose()` |
| `ui/hud.ts` | imperative HUD: `createHud(root, api): Hud` `sync(w, cam, dt)` |
| `ui/panels/*.tsx` | React drawers, `useGame()` |
| `game.ts` | `Game` wires everything and implements `GameApi` |
