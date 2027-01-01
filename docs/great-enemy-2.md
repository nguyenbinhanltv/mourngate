# The second great enemy: Wystan, the Blind Coffinwright

Plan for one rules engineer, one picture and sound engineer and one Blender artist. Metres, seconds, degrees. Fight numbers are start values: where a check below measures them, the check decides.

**Story.** Wystan cut every coffin in Mourngate to measure, and when the drowned rose none of them fitted their boxes any more. So he sealed his eyes with wax, nailed them shut and went below, where he takes the halls apart every night and nails them together anew around whatever he hears walking.

(That is why the undervaults never keep one shape, and why he waits at the end of each.) Osmund owns bells and water, Wystan nails and wax. Osmund asks: read this blow and be out of it now. Wystan asks: **where were your last steps?** Every nail falls where you stood and stays; the next blow runs along the cords between the nails. The cord comes off the reel on his own hip, so nails set all round him wind it round his own legs. Beside your old nails you are safe and slow; round him you are at risk, and he ends up bound.

## 1. Choice

| Design | New play | Readable | Belongs | Cost | Risk | Reason |
| --- | --- | --- | --- | --- | --- | --- |
| 1 Wystan (nail web) | 9 | 8 | 9 | 7 | 7 | The player draws the danger himself, out of shapes the game already has. |
| 2 Ismay (hanging wheel) | 8 | 7 | 9 | 4 | 4 | The best picture, but it needs a new body state, a new ground and time in which she cannot be hit. |
| 3 Thole (nail walls) | 6 | 7 | 8 | 6 | 5 | Osmund can already be baited into a wall, and real walls take away the Rimebinder's sight. |

10 is best everywhere, also for cost and risk. Base: design 1.

* From 2: the way out is checked in code before a mark is set; the old random draws stay, so seeds keep their halls; the order of the Trial is a table of types.
* From 3: the halls rebuilt every night, the wax mask as palest spot, the split into `sim/bosses/`, the unchanged trace of Osmund as proof, one table of words per enemy.
* Dropped: real walls, thrown nail fans, coffin trap, sawn boards, slowing wax, swinging wheel, nails that outlive their chain, his walk towards the last nail (it bound him for free).

## 2. What the code says today

* Half of the undervaults already end with Osmund: `rng.chance(0.5)` in `populate`, `systems/dungeon-gen.ts`. The other half end with a guard group.
* `sim/boss.ts` is general in its scenes, phases, stagger, chains and death, and Osmund's in `DEF`, `Move`, `PATTERNS`, `begin`, `placeWarnings`, `windUp`, `act`, `reachable`, `chainReady`.
* A wind-up is never shortened by phase or rage: only walking pace and rests change. That stays so. Hazards count the hero one by one. Five bands that fire together would hit five times, so his bands carry no damage and the script strikes once.
* The crowd keeps one strike time per type and clip: every attack needs its own clip.
* Blame codes: type 5 takes 40 to 47, affixes begin at 48. He fits; a seventh enemy type would not.
* `HAZARD` in `audio/cues.ts` has 16 places, three other tables a literal 5. All enemy bodies load at start.

## 3. The fight

`EnemyType.Wright = 5`, id `wright`, name `Wystan, the Blind Coffinwright`, life 7,400 (as Osmund), speed 3.5, accel 10, turnRate 3, radius 1.35, height 5, mass 1000, keepMax 3.4, xp 900, flinch 0. Stagger bar: the shared `BOSS` record (6 s open, 1.3 x damage).

A blow of 10 costs the Penitent 2.1 % and the Rimebinder 3.0 % of the life bar (mean of six typical heroes, levels 8 to 50, first tier, armour counted). "Share" below is Penitent / Rimebinder.

### 3.1 Moves

| Slot, id, shown name | Wind-up / active / recover | Shape | Damage, share |
| --- | --- | --- | --- |
| 0 `nail`, Taking the Measure | 0.35 / 0.05 / 1.1 | circle r 1.7 under the hero, own fuse 0.95 | 30, 6 / 9 % |
| 1 `cord`, Drawing the Cord | 2.0 / 0.1 / 1.0 | bands 0.8 to each side, red for the last 1.15 | 44, 9 / 13 %, once per pull |
| 2 `maul`, The Long Maul | 0.95 / 0.12 / 0.73 | cone r 5, 120 degrees | 38, 8 / 11 % |
| 3 `lidfall`, The Lid Falls | 1.15 / 0.1 / 1.8 | rectangle 7 ahead, 1.6 to each side | 55, 12 / 17 % |
| 4 `seal`, Hot Seal | 1.1 / 0.1 / 0.8 | circle r 2.2 at every nail | 26, 5 / 8 %, once; then 14 per s, 3 / 4 % |
| 5 `walkcord`, Walking the Cord | 1.1 / legs / knees 2.2 | lanes 1.6 to each side, him to nail 1 to nail 2 and so on | 50, 11 / 15 % per leg, two hits at most |

**Taking the Measure.** *Warning:* he tilts his head, pulls a nail from the sheaf and throws it up; a red circle appears under the hero and never moves. *Rules:* a nail every 0.9 s. It stands where it landed until the chain ends: not solid, harmless, dark. If it lands within 1.5 m of another nail of this web it only drives that one deeper and adds none. Nails stay 0.6 m inside the arena edge. He stands still from the first nail to the pull. Weight 1: it does not stagger the hero. *Answer:* small web: step out and back beside the old nail. Wide web: run round him and place nails on all sides.

**Drawing the Cord.** *Warning:* for 0.85 s he turns the maul like a windlass and thin pale cords rise between the nails, harmless: this is the time to plan. Then every band is red at once and does not move for 1.15 s. *Rules:* nail to nail in the order they fell; from 3 nails on also from the last to the first. With fewer than 2 nails he drops the lid instead. Common husks in a band die. *Answer:* look at the nails, not at him, and stand in the largest gap. The inside of a wide loop is safe for the hero.

**Bound** (a result, no attack slot). At the pull he is caught when a taut cord passes within 0.7 m of his middle or when he stands inside the closed loop. Held 1.6 s (`EnemyState.Stun`, no extra damage), stagger +0.12, the rest of the chain is lost, so no Hot Seal. While the bands are red and will catch him, a tight cord already shows round his body. *Answer:* strike.

**The Long Maul.** *Warning:* the long arm swings back over the coffin; red cone, final for 0.85 s. *Answer:* step round to his side or back. His reply to a hero who hugs him.

**The Lid Falls.** *Warning:* he rears up to 5.8 m, the coffin tips over his head; red rectangle, final for 0.85 s. *Answer:* one step sideways. He lies under it for 1.8 s: the plain opening of the fight. It always ends its chain, so the recovery is never cut short.

**Hot Seal** (from phase 2). *Warning:* wax runs along the cord to the nails; a red circle at each. *Rules:* one hit even where circles overlap. Leaves `FirePatch` r 2.2 for 5.5 s, tick 0.5, but none whose middle is within 2.2 m of another: a tight web costs one corner, a wide one at most 20 % of the floor. *Answer:* leave the nails; you know where they are.

**Walking the Cord** (phase 3). *Warning:* he lays the maul on the first cord and crouches; all lanes at once, final, each fused for the moment he sets out on it. *Rules:* 12 m/s, 0.25 s turn at each nail, only his body hurts, one hit per leg. He tears the nails out, then falls to his knees (`Stun`, 2.2 s): the longest opening. *Answer:* step behind a leg he has already run and wait at the last nail. **Too far:** `maul` starts within 4.6 m, `lidfall` within 6 m. After 1.8 s of walking up in vain (`approach`) he throws one nail instead. So a hero who runs away for ever still builds a web.

### 3.2 Phases

| Phase | Life | Chains, the first one opens the phase, none twice in a row | Rest |
| --- | --- | --- | --- |
| 1 The Measure | 100 to 66 % | nail x3, cord / maul, maul, lidfall / maul, nail x3, cord / lidfall | 1.7 |
| 2 The Seal | 66 to 33 % | nail x4, cord, seal / maul, lidfall / nail x4, cord / maul, maul, nail x3, cord, seal | 1.4 |
| 3 The Last Box | 33 to 0 % | nail x5, walkcord / nail x5, cord, seal / maul, nail x4, cord / maul, maul, lidfall | 1.1 |

* First chain, from its start: nails thrown at 0.35, 1.25, 2.15; the last lands at 3.1; red at 3.55; pull at 4.7. With 4 nails the pull is at 5.6, with 5 at 6.5.
* Change of phase as with Osmund: 2.4 s untouchable, field cleared, hero pushed back. 4 husks climb out at each change. No votaries: aimed shots would hide the web.
* Rage after 32 s in phase 3, by the existing rule: rests x 0.55, walking pace x 1.15. Safe play for ever has a price.

### 3.3 Fairness, as rules in code

1. Nothing that hurts is final for less than 0.85 s. Nails, cords, seals and lanes are final from their first red frame.
2. `fairWeb` runs before the bands turn red. It looks for a free point at most 2.8 m from the hero (16 directions, strides 0.8, 1.3, 1.8, 2.3, 2.8): inside the arena, open and reachable by `walkLine`, outside every band by `HAZARD.heroPad` + 0.05, outside every other enemy hazard and his body. While there is none, the band nearest to the hero stays slack. 2.8 m is 0.41 s at a run and 0.59 s chilled, of 1.15 s.
3. One pull, one seal: one hit. Never cords and burning ground at once: the fire (0.3 s to catch, 5.5 s to burn) is out 5.8 s after the seal, and the next bands or lanes need at least 6.0 s, also in his rage.
4. No affix is cast from the start of the reel to the pull (`quiet`). He never gets Frozen (no way out of a cord when held), Plagued or a wall.

**Checked with a throwaway simulation** (arena 11 m, 4,000 webs per row; without pools, husks and pillars). A hero who only steps out of circles binds him in 0 % of pulls if he steps to and fro, 27 % if he picks the side at random; a panicking one in 0 to 3 %; a fleeing one in 0 %. Running round him binds in 98 to 100 %, within about 4 m with 3 nails, 6 m with 4, 7 m with 5: in phase 1 the Rimebinder has to come close for it, later not. Way out: at most 1.8 m in 99 % of webs, 3.2 m in the worst, which is why rule 2 exists. All bands together cover 11 to 17 % of the floor.

## 4. Place

**Undervaults: he ends every one.** Same final rotunda (half width 12, arena 11, sealed gate). In `populate` keep the draw and, where it said "guards", also the draws of that group, and throw both away, so an old seed keeps its halls:

```ts
if (role === 'final') {
  const guarded = !rng.chance(0.5);                      // older seeds put a guard group here
  if (guarded) rollGroup(rng, points, share, tier, true, false);  // same draws, thrown away
  b.station('exit', ...); b.boss(x, z, room.hw - 1, EnemyType.Wright); b.clearing(x, z, room.hw - 3);
  return;
}
```

`share` and `points` move above this block. Loose dressing may differ. The path for levels without a boss (`guarded` in `director.ts`) stays for hand-made levels and its test.

**The joiner's yard** replaces `dressFinal`, existing pieces only: medallion as today; the 4 braziers move from 9.6 m to 11.1 m, off the fighting floor; on the far side, between the pillars at 10.9 m, three `sarcophagus_open`, one `sarcophagus`, one `table`, one `weapon_rack`; `candles_a` / `candles_b` beside them. Nothing tall on the camera side. All through `b.tryProp`. Inside 9 m the floor is empty.

**Trial of Bells.** The Black Font unchanged (arena 13). `BOSS_RUSH.affixes` and `affixFrom` become one table; `hp`, `damage`, `breather`, gifts stay:

```ts
order: [{ type: EnemyType.Boss, affix: 0 }, { type: EnemyType.Wright, affix: 0 }, { type: EnemyType.Boss, affix: Affix.Frozen },
        { type: EnemyType.Wright, affix: Affix.Stormcaller }, { type: EnemyType.Boss, affix: Affix.Plagued }],
```

The line in `waypoint.tsx` becomes true and stays as it is. **Campaign:** unchanged, Osmund. **Rewards:** the same boss loot, chest and tier unlock; his own legendary power is The Last Measure (`systems/items-powers.ts`). An undervault gets about two minutes longer in half of the seeds. Daily times before and after cannot be compared: switch at a day boundary and say so in the release note.

## 5. Body

**Silhouette from 47.7 degrees:** a tall thin man bent double under his own coffin, strapped to his back like a beetle's shell. One long tapered hexagon, wide at the shoulders, narrow at the feet, pointing where he faces. Osmund is broad, upright, on two crutches; Wystan is long and low. The outline is broken on purpose: a fan of long nails over the left shoulder, a maul in the over-long right arm, a reel of cord low at the left hip. Nothing round behind the head: that ring is the hero's.

| Part | Size | Material, albedo | Value (lit floor = 1) |
| --- | --- | --- | --- |
| Whole | 4.9 high stooped, 5.8 reared (clip only), 3.4 wide with maul, collider 1.35 | one material, one 2048 set, emissive map 1024 | mean 0.45 to 0.65 |
| Coffin | 3.6 long, 1.3 at the shoulder, 0.7 at the foot, 0.6 deep; lid in two boards | tarred oak `#2f2620`, pitch `#1b1714` | 0.35, joints 0.2 |
| Seams of the coffin | 0.05 to 0.08 wide, all round the hexagon | wax `#d9cba6`, sooty | 1.2 to 1.4, thin lines only |
| Mask | 0.45 | wax over both eyes, one nail head in each | 1.3, the palest spot: it shows where he faces |
| Man | shoulders 1.5, ribs and hands readable | flesh `#4b4740`, sackcloth `#4a3f30`, rope | 0.5 to 0.6 |
| Maul, nails, reel | maul 2.6 with head 0.7; 9 nails of 1.1; reel 0.6 | iron `#23262a`, worn edges; fittings verdigris `#3f6a5c` | 0.3, edges 0.8 |

Nothing large between 0.85 and 1.15: that is the floor's own value. **Glow:** candle colour `#ffb860` only, in the emissive map, through the crowd's existing path (0.35 + 0.65 x phase, more in a wind-up). Phase 1: barely, between the boards. Phase 2: light leaks through the cracked lid. Phase 3: all seams. Staggered: the lid springs open and the box is full of burning candles, the picture of "strike now". No red on him: danger colours belong to the ground.

**Budget:** 50,000 to 55,000 triangles, limit 60,000 (coffin 14k, man 14k, maul and nails 9k, candles inside 5k, cloth and rope 9k, reel and fittings 4k). About 52 bones, limit 80: body 22, coffin and lid 3, maul 1, reel 1, sheaf 3, apron 8, rags 8, rope ends and drips 6.

**Sockets:** `Socket_RightHand` (maul head), `Socket_LeftHand` (throwing hand), `Socket_Chest` (middle of the lid), `Socket_Head` (mask), `Socket_Ground`. Faces +Z, soles at y = 0, no root motion.

| Clip | Length, s | Strike | What it shows |
| --- | --- | --- | --- |
| `idle` | 3.2, loop | | head turning, listening |
| `walk` | 1.0, loop, stride 3.0 | | short steps, box swaying |
| `run` | 0.5, loop, stride 6.0 | | low, maul ahead along the cord |
| `attack1` | 1.80 | 0.95 s, t 0.528 | maul |
| `attack2` | 1.50 | 0.35 s, t 0.233 | pulls a nail with the left hand, throws it up |
| `attack3` | 3.05 | 1.15 s, t 0.377 | rears, lid falls, lies under it, gets up |
| `special1` | 3.10 | 2.0 s, t 0.645 | winds the cord round the maul head, one hard pull |
| `special2` | 2.00 | 1.1 s, t 0.55 | tips the box, wax runs out |
| `special3` | 1.80 | 1.1 s, t 0.611 | crouches, maul on the cord; `run` takes over at the strike |
| `roar` | 2.4 | t 0.4 | tears at the lid, boards crack |
| `spawn` | 1.98 | | a coffin stands up out of the floor, he unfolds from under it |
| `stun` | 1.4, loop | | on his knees, lid open; also bound and after the cord walk |
| `death` | 4.0 | lid shuts at 3.1 s | takes the box off, lies down in it, closes the lid |

`hit` and `death2` are not needed. Lengths come from the rules table: if a number there changes, `scripts/export-spec.ts` shows the new one. **Pictures.** Three new presets: `naildrive` (0 = driven in, 1 = driven deeper, 2 = torn out), `cordpull` (0 = a cord snaps taut along a line, 1 = it closes round his body), `coffinlid` (0 = lid hits the floor, 1 = change of phase, 2 = the lid closes at his end). Reused: `slamcrack` (maul), `waxsplash` (seal), `FirePatch`, `gravespawn`, `impactring`, `critburst`. Red marks are drawn by shape, so both colour sets work without new code.

**Words.** Kicker of the intro: "He has your measure". Fall: "The lid is closed" / "The Coffinwright rests".

| When | Seen | Said |
| --- | --- | --- |
| Intro | | Stand still. I measure by the sound of your feet. |
| Phase 2 | The lid splits. Candlelight leaks through. | Too long for the box. I will take off the ends. |
| Phase 3 | Hot wax runs down every seam. | Then the last one is mine. Lie down beside me. |
| Rage | He stops measuring. | No more measuring. Any length will do. |
| First time bound / his death / hero falls | | That is my own cord. / It fits. / A good fit. |

**Names.** From memory no known game has a great enemy called Wystan or uses "coffinwright". Wystan is an old English given name; a knight Wistan stands in a novel. Nobody has searched the web: do it before the voice lines are recorded.

## 6. Step 0: make the code general (rules engineer, alone, one commit)

Start from a clean commit and tell the others first: nobody else may hold these files open. Osmund must not change. Before the split, write `tests/fixtures/cantor-trace.json`: for phases 0 to 2 and seeds 1 to 3, every 30 steps of 60 s with the `dodge` player of `sim-ai.test.ts`, his x, z, yaw, state, attack, life and the count of active hazards. After it, the trace is identical.

| File | Change |
| --- | --- |
| `core/ids.ts` | append `EnemyType.Wright: 5`, `ENEMY_TYPE_COUNT = 6`, `'wright'` in `ENEMY_ASSET`, `HazardKind.CoffinNail: 15`, `HazardKind.Cord: 16`. `EnemyType.Boss` stays Osmund's name |
| `core/events.ts` | append `Ev.BossBound`: a = enemy, x, z, v = seconds |
| `contracts/level.ts`, `systems/levels/builder.ts` | `LevelDef.boss` gains `type?: number`; `boss(x, z, arenaRadius, type?)` leaves it out when not given |
| `sim/boss.ts` | keeps the stage: `BossMode`, `BossFight`, `startBoss(w, x, z, arena, affix, type = EnemyType.Boss)`, scenes, phases, stun, walking, chain choice, recovery, death. Calls `SCRIPTS[e.type[i]]`. Events send the real type |
| `sim/bosses/parts.ts` | new, moved over: `warning`, `chargeLength`, `heroDistance`, `escort`; new `holdSelf(w, i, seconds, stagger)` out of the end of `rush` |
| `sim/bosses/cantor.ts` | new: Osmund's moves as they are, `export const CANTOR: BossScript` |
| `sim/bosses/wright.ts` | new, a stub until step 1: `export const WRIGHT: BossScript` |
| `sim/tuning.ts` | `interface BossAi` (the shared fields of `BOSS_AI`, which keeps name and values); `WRIGHT_AI`; the `ENEMIES` row of section 3; `AI.fallSeconds` + 4.0; `BOSS_RUSH.order`, still five times Osmund with the affixes of today |
| `sim/director.ts` | round type and affix from `BOSS_RUSH.order[d.wave - 1]`, else `boss.type ?? EnemyType.Boss`; radius of that type in `place`; `toast(w, Notice.BossSlain, type)`; `rushAffix` goes |
| `sim/enemies.ts` | `LOCO` row; `tier === Tier.Boss` instead of `type === EnemyType.Boss` for `stepBoss` and `stepBossDeath` |
| `sim/affixes.ts`, `run-rules.ts` | drop the comparison with `EnemyType.Boss`; without it in `run-rules.ts` his death would unlock nothing |
| `audio/cues.ts` | the literal 5 becomes `ENEMY_TYPE_COUNT` in `MATERIAL`, `DEATH`, `VOICE` and `attackTable`, `HAZARD = table(24, ...)`, his rows point at existing `boss.*` cues |
| `scripts/asset-manifest.ts`, `scripts/export-spec.ts` | `wright: { triangles: 60_000, joints: 80, materials: 1, texture: 2048 }`; `ART` row `{ height: 4.9, wide: 'maul to elbow 3.4' }`; `roar` for every enemy of boss size |

```ts
/** What acting leaves for the stage to draw: the attack clip, the gait, or nothing because the script has ended the attack. */
export const Act = { Clip: 0, Gait: 1, Done: 2 } as const;
export interface BossScript {
  readonly ai: BossAi;
  aimed(k: number): boolean;                                    // has to face the hero before k starts
  ready?(w: World, i: number, k: number): boolean;              // may a chain start with k
  reach(w: World, i: number, k: number, d: number): number;     // k, a substitute, or -1: keep walking
  begin(w: World, i: number, k: number): void;                  // spawns the warnings
  track(w: World, i: number, k: number, turning: boolean): void;  // every step of the wind-up
  release(w: World, i: number, k: number, blow: Vec2): number;  // the strike; returns the active time, moves `blow` off his feet
  act(w: World, i: number, k: number, dt: number): number;      // Act
  tick?(w: World, i: number, dt: number): void;                 // every step of the fight, whatever he does
  drop?(w: World, i: number): void;                             // end of chain, stun, change of phase, death
  quiet?(w: World, i: number): boolean;                         // affixes wait
}
export const SCRIPTS: Readonly<Record<number, BossScript>> = { [EnemyType.Boss]: CANTOR, [EnemyType.Wright]: WRIGHT };
```

`BossFight` gains `nails`, `nailX`, `nailZ`, `nailT` (`Float32Array(5)`, seconds since landing, below 0 while falling), `nailEnd` (seconds until they sink, -1 = standing), `taut` (bit per cord), `web` (0 none, 1 slack, 2 red), `bound` (0 or 1, set when the bands turn red). Views read these fields, never write them. `sim/bosses/*` closes the import circle that `boss.ts` and `enemies.ts` already have: at load time use only constants of `tuning.ts` and `ids.ts`.

`WRIGHT_AI` beyond `BossAi` (patterns 3.2, `riseDepth` 5.9, `husks` [0, 4, 4], `votaries` [0, 0, 0], `deathShakes` [1.2, 3.1], the rest as Osmund): `nail { near 1.5, inset 0.6, fuse 0.95 }`, `cord { half 0.8, red 1.15, way 2.8 }`, `bind { reach 0.7, seconds 1.6, stagger 0.12 }`, `seal { windup 0.3, seconds 5.5, tick 0.5, dps 14, apart 2.2 }`, `leg { half 1.6, speed 12, turn 0.25, hits 2, knees 2.2 }`.

## 7. Step 1: three workers in parallel

Nobody edits a file of another row. Files of step 0 that are in no row are closed; a change there goes through the rules engineer.

| Worker | Owns |
| --- | --- |
| Rules | `sim/boss.ts`, `sim/bosses/*`, `sim/tuning.ts`, `sim/director.ts`, `systems/dungeon-gen.ts`, `systems/levels/*`, `core/*`, `contracts/level.ts`; `tests/sim-wright.test.ts` (new), `sim-ai.test.ts`, `levels.test.ts`, `systems-balance*.ts`, `play-report.ts`; `docs/architecture.md`, `docs/expansion-roadmap.md` |
| Picture and sound | `render/telegraphs.ts`, `render/crowd.ts`, `render/character-loader.ts`, `vfx/system.ts`, `vfx/presets/{naildrive,cordpull,coffinlid,index}.ts`, `audio/*`, `ui/boss-words.ts` (new), `ui/toasts.ts`, `ui/minimap.ts`, `scripts/audio-prompts.ts`, `scripts/bake-audio.ts`, `public/assets/audio/*`, `dev/vfx.ts`; `vfx.test.ts`, `audio.test.ts`, `actors.test.ts`, `hud.test.ts` |
| Blender | `tools/blender/characters/wright.py`, `wright_anim.py`, `public/assets/characters/wright/*`, his entry in `public/assets/manifest.json` (`pnpm assets:manifest`), the tables of `docs/blender-export-spec.md` (`scripts/export-spec.ts`) |

**Rules.** In `wright.ts`, all without allocation:

* `throwNail`: hazard `CoffinNail`, circle, weight 1, `windup` = fuse, at the hero's place clamped to the arena; remembers the nail unless one is within `near`.
* `cordCount(f)`: 0 below 2 nails, 1 for 2, else the number of nails. `inCord(f, x, z, pad)`: distance to the taut segments. `insideWeb(f, x, z)`: crossing test over the nails, for him only.
* `fairWeb(w, i)`: rule 2, sets `taut`. `showCords(w, i)`: hazard `Cord`, Rect, damage 0, one per taut bit, `windup` 1.15.
* `pull(w, i)` in `release`: at most one `damageHero(w, blowDamage(...), i, HitFlag.Heavy, DamageType.Physical, blameFor(w, i))`; `damageEnemy` for `Tier.Normal` in a band; when bound `holdSelf` and `Ev.BossBound`.
* `pour`: warnings of kind `CoffinNail` with damage 0 and r 2.2, one test for the hero, then patches made like `leaveCrack` but blamed on the attack.
* `walkCord`: points clamped to arena minus radius; lanes of kind `Cord`; moves like `rush` with `breakAlong`; returns `Act.Gait`, at the end `holdSelf(knees, 0)`.
* `reach`: `cord` and `walkcord` below 2 nails become `lidfall`; `maul` and `lidfall` out of range after `approach` become `nail`.
* The bot needs no change: `blowAt` counts damage-0 marks as blows. Do not teach it to bind him.

**Picture and sound.**

* `telegraphs.ts`: `NailWalls.peg(x, z, t, end)` for `f.nails` (1.5 m tall, falls from 9 m in the last 0.35 s, no heat once it stands; the drawer has room for 132, he needs 5). `Soil.Cord`: a Rect 0.12 m wide, pale wax, matte, no glow, drawn while `web` is 1 or 2; a slack cord sags in a bow. No new draw call.
* `crowd.ts`, `vfx/system.ts`, `audio/engine.ts`: `Tier.Boss` where any great enemy is meant; heights and spawn radius from `ENEMIES[type]`; his own death and change of phase instead of `bosstoll`.
* `vfx/system.ts`: `CoffinNail` fires `naildrive`, or `waxsplash` when its damage is 0; `Cord` fires `cordpull`; `LineRed` of a Wright fires `coffinlid`, not `chainline`. While `bound` and `web` = 2: `cordpull` 1 on his body.
* `character-loader.ts`: `FIGURES.wright` on the first day (boxes: hexagon, maul, nail fan), so that the others see him.
* `boss-words.ts`: `BOSS_WORDS: Readonly<Record<number, BossWords>>` with kicker, phases, bound, fallen; `toasts.ts` reads it by type; the legend of the minimap says "Great Enemy".
* Cues: `wright.nail`, `wright.deep`, `wright.reel` (1 s, rising), `wright.pull`, `wright.bound`, `wright.lid`, `wright.wax`, `wright.run`; voice `voice.wright.{intro,phase2,phase3,death,triumph,bound}`, dry and high where Osmund is deep; `VOICES` by type in `cues.ts`. Shared: boss music, stagger, roar.

**Blender.** Stages `high low maps rig peek look poses` as in `cantor.py`, `UNIT` 2.5, always through `node scripts/slot.mjs blender 1`; one heavy job at a time on this machine, shared with every browser. He has two normal arms: the crutch solver of `cantor_anim.py` is not needed, the cloth chains and `A.Clip` are. Order: high mesh and silhouette sheet, review, then low, maps, rig. Origin entry: own work.

**Order of joining:** rules with the stand-in, then balance; only then he enters `BOSS_RUSH.order` and `dungeon-gen.ts`. Pictures and body follow, each can land alone.

## 8. Acceptance

| Check | How | Pass |
| --- | --- | --- |
| Osmund unchanged | trace of section 6, existing Osmund tests | identical, green |
| Fight time | `tests/play-report.ts`, bot, classes 0 and 1, levels 10, 25, 50, 8 seeds each | mean per class and level 90 to 150 s, every run 75 to 180, classes within 25 % |
| Winnable | same runs, and rounds 2 and 4 of the Trial | bot wins without a death in at least 7 of 8 per class |
| Warnings | loop of `sim-ai.test.ts` over his hazards, 40 s per phase | final for at least 0.85 s, nails, cords, seals, lanes never move |
| Way out, geometry | 1,000 random webs per nail count, both arenas, hero anywhere, patches on | free point within 2.8 m by `walkLine` in every case; bands left slack in under 1 % |
| Way out, play | `expectWayOut` on foot and chilled for `cord`, `maul`, `lidfall`, `seal`, `walkcord` | always out |
| No unavoidable hit | `dodge` player, 60 s, each phase, 3 seeds, husks on | alive, at most 3 hits by him; standing still kills within 40 s |
| One hit | overlapping cords and seals over the hero | one `HeroHit` per pull and seal, at most 2 per walk |
| Binding | circling player at 2.5 m with 3 nails; same bot runs as above | bound in every pull; the bot in at most half of its pulls |
| All moves seen | careful bot, 12 fights | every attack in more than half of them |
| Undervaults | `levels.test.ts`, 200 seeds | every one has `boss.type` Wright; halls, doors and spawns of the other rooms equal to before; no conflicts; below 60 ms |
| Frame | `pnpm verify`, Trial round 2, phase 3, 5 nails, 4 husks, 1080p | median below 16.9 ms, p95 below 18 ms, at most 10 draw calls more with a standing web and 30 more in the 0.7 s of a pull, triangles below 1.8 million |
| Memory | `renderer.info.memory`, 10 resets | no growth; video memory at most 1.02 GiB (expected +0.07: three 2048 maps and one of 1024) |
| Silhouette | black figures at 110 px hero height, 47.7 degrees, 8 directions, from `look` | long to short axis at least 1.5 in 6 of 8; overlap with Osmund and Hauler at equal size at most 0.6; facing named rightly in 8 of 8 by somebody who has not seen him |
| Picture | web of 5, pools, husks at boss zoom, `ember` and `clear` | nothing but warnings red (blue and yellow); cords and nails visible on dark floor; body mean at most 0.65 of the floor |

**If a number misses.** Too long or too short: his life, nothing else (the test of the Trial then divides by `ENEMIES[type].hp`). The bind comes for free: `bind.reach` 0.7 to 0.5. Nobody binds: `bind.stagger` 0.12 to 0.18. The Rimebinder falls behind: rest of phase 1, not his life. Memory over: load the great enemies with their levels, as its own piece of work. Never shorten a warning.

**Built and checked on 2026-12-25** by an agent who had not built him: 48 of 48 fights won by both classes in 86 to 120 s, every blow on ground marked for at least 0.87 s, Osmund's trace unchanged, no growth of memory. Three rows above were changed with the result in hand:

* *All moves seen.* A hero who always circles close binds him in every pull, and a bound Wystan loses the seal that would follow. That is the reward for the binding, so the row asks the bot and not the circling player.
* *Draw calls.* Every cord is an effect of its own while it is pulled. The peak of 119 is below Osmund's 153 and the frame time does not move.
* *Memory.* 1.01 GiB; the first version of the row did not say which unit it meant.

**Not verified:** whether players find the binding by themselves, and how he sounds. The guaranteed first chain, the cord on his body and the line "That is my own cord" are there to teach it; watch three people play before the voice is recorded.
