# Votes

What was asked, under which rule, and how it ended. The upper half of each entry is written before the first judge starts.

## Vote 1, 2027-01-01

Three judges who built nothing and were told nothing but `judge.md`. Same seeds and the same frozen moment on both sides.

**Repairs** (a tie is enough, because each removes something a critic called broken):

| Switch | What was broken |
|---|---|
| `puddles` | white patches on wet floor without a lamp to explain them |
| `cold` | a net of blue points over every chilled enemy |
| `bars` | life bars of common enemies lie on the hero and on each other |
| `burning` | flames end in the straight edge of their card |
| `ribbon` | a painted arc arrives before the blade |
| `warnings` | the hero's own effects cover the danger on the ground |

**Matters of taste** (more than two thirds of all votes, "same" counts against them): `shafts`, `tongues`, `rims`, `scorch`, `flinch`, `gather`, `tolls`.

### First ballot: still pictures

29 pairs and one identical pair, which all three judges called the same, surely. New to old, then the same.

| Switch | Votes | Result |
|---|---|---|
| `tongues` | 9 to 0, 0 | **kept** |
| `puddles` | 7 to 0, 5 | **kept** |
| `shafts` | 0 to 11, 4 | dropped: "a solid pale tube with a hard edge", "a pale disc without a source" |
| `gather` | 3 to 2, 7 | asked again, see the third ballot |
| `rims` | 3 to 0, 12 | dropped: helps in the darkest scene (3 to 0), not visible in the three others |
| `bars` | 1 to 2, 9 | dropped: hardly anybody saw it, and a bar at the legs looked wrong |
| `cold` | 1 to 0, 8 | asked again, see below |

`cold` also had `frost-fight.3` with 0 to 3. That pair is void, and no side gets its votes: the two pictures show the hero in
different armour, because his pieces arrived from the network between them, and all three reasons are about his sword. The
scene also had no chilled enemy in it. `shoot.mjs` now waits for the pieces and refuses such a pair. The second ballot asks
with one pair for each of four scene types, each time the seed with the most clearly different pixels out of 1, 2, 5 and 6.

### Second ballot: films, and `cold` again

25 pairs and one identical pair, which all three judges called the same. Three other judges. One of them pointed out that the
headlines of the last commits were in view when they started: they knew that changes existed, not which, nor on which side.

| Switch | Votes | Result |
|---|---|---|
| `burning` | 9 to 0, 0 | **kept** |
| `ribbon` | 9 to 1, 2 | **kept** |
| `scorch` | 7 to 0, 2 | **kept** |
| `warnings` | 6 to 0, 6 | **kept** |
| `cold` | 8 to 3, 1 | dropped: calmer bodies in three scenes, but in the dark the strong blue edge is what shows the enemies (`frost-fight` 0 to 2) |
| `tolls` | 5 to 4, 0 | asked again, see the third ballot |
| `flinch` | 0 to 0, 12 | dropped: nobody saw it from this height |

What lost is in commit `ae6da67`, in case a stronger or narrower version is worth a try: `cold` with its edge kept in dark
places, `rims` stronger, `gather` only in halls.

**Defects the judges named on both sides**, which makes them the start of the next round: the white pool of the core skill
swallows the hero for its first tenth of a second, the shock arc of the swing ends in a hard straight edge, flat slabs of `voidColor`
and black pillar tops in the crypt, a flat orange block where a beam meets the floor.

### Third ballot: `gather`, `tolls` and `burning` once more

The comparison with the start brought up a fault of the capture tool. The automatic resolution was on, took the long steps of
the script for a slow machine, and made the pictures softer one after the other, nearly always the new one more than the old one.
Measured far from the fight, the new side had lost more than 6 % of its fine relief in 10 of 54 pairs. What won did so in spite
of it. `shafts`, `rims` and `cold` were equally sharp on both sides, and so were the pairs that `bars` lost. `gather` and `tolls` may
have lost because of it, and `burning` won on the most unequal pairs, so these three are asked again, with the same scenes at full
resolution, under the same rule, and this result counts.

`start.json` had the same fault, and the hero of another class in `frost-fight`. It was recorded again with the repaired tool and
all switches off, which is the same look as before. A control with all switches off and the scenes in another order
stays within the limits now; with the old tool it left them by 17.9 % in fine detail.

| Switch | Votes | Result |
|---|---|---|
| `burning` | 9 to 0, 0 | **kept**, as before |
| `tolls` | 7 to 2, 0 | **kept**: the pillars clear sooner, and none stands in front of the hero; one judge prefers two of the old ones |
| `gather` | 5 to 1, 6 | dropped: wins in the hall (3 to 0) and is not seen elsewhere, short of two thirds |

### Outcome

Seven kept: `tongues`, `puddles`, `burning`, `ribbon`, `scorch`, `warnings`, `tolls`. Six taken out: `shafts`, `gather`, `rims`, `bars`,
`cold`, `flinch`. Nine judges, 192 votes on changes.

## Round 2: the arc of the swing, and the white of the core skill

Films of four frames, three judges each, one pair twice the same in every ballot.

| Switch | What | Votes | Result |
|---|---|---|---|
| `crescent` | the ribbon of a swing closes to a point where the steel left it | 0 to 0, 18 | dropped: a tie would do for a repair, but what nobody sees is not worth its code |
| `hollow` | the blow of the core skill opens as a ring, without the white disc and the flash on the ground | 13 to 0, 2 | **kept** |

After the vote the ring of `hollow` grew from 1.45 to 1.65 m. Its edge is thinner than that of the disc, so it measured 3.2 m across
where `impact-ring-size` asks for 3.4 to 4; now it is 3.6. This size was looked at in films, not voted on.

Named on both sides: a large enemy in front of the hero hides him, and the sparks on the bodies he hits are still white for a frame.

## Round 4: areas without a shape in the crypt

Stills, three judges, 16 pairs and one twice the same. All are repairs, so a tie would do.

| Switch | What | Votes | Result |
|---|---|---|---|
| `depths` | the crypt stands on broken masonry in black water, where one flat colour began at an edge like a ruler | 11 to 0, 1 | **kept** |
| `copings` | the tops of walls and pillars are rubble that the sky touches, and no longer black boxes | 8 to 0, 10 | **kept** |
| `pools` | a moonbeam thins out before the floor and lights the stones it falls on; it ended in the air as a round block | 9 to 1, 8 | **kept** |
| `clods` | what falls from the sky is black with fire in its cracks; it was a flat orange block | one reviewer: 2 to 0, 1 | **kept** as an obvious fix |

The vote against `pools` praises a "rocky pit" that is not in that pair, and the same judge calls the pair before it, where nobody
fights, an "identical fight": the two lines were most likely swapped. They are counted as written; the other way round it is 12 to 0
and 9 to 0, with the same result.

First tries that were thrown away before the vote: a plain darker void (more black, still no shape), and rock in facets with heaps
over the last stones, which looked like torn cardboard.

Named on both sides: the flat orange block at the foot of a red trail, which then became `clods`.

## Round 6: the hero behind somebody large

Six stills and two films of four by three frames, three judges, one pair twice the same. A repair.

| Switch | What | Votes | Result |
|---|---|---|---|
| `seen` | behind a hauler or a great enemy the hero is drawn in front of him, in his own light, before a soft shade; he was a dim shape with skulls showing through | 19 to 0, 5 | **kept** |

A defect was seen 13 times in the old pictures and twice in the new ones. The five votes for "the same" are four on the films, where he walks past in half a
second, and one on a still with two haulers. The fights `crypt-fight` and `cantor` were photographed too and left out of the ballot: nobody covers him
there, and the pictures with and without the switch are the same to the pixel.

## Round 8: cold bodies, and the ice round them

### `cold` for the third time

Fourteen stills and a film of six frames, three judges, one pair twice the same. Judged as taste.

| Switch | What | Votes | Result |
|---|---|---|---|
| `cold` | a chilled body is a filled pale shape with rime on head and shoulders, without the bright edge on every fold | 0 to 28, 17 | dropped |

It did what the critique in `bodies.md` asked for: the share of pixels that stand out from their neighbours fell from 24 to 17 % in `chilled.1`. The judges
want the opposite. Dark bodies with crisp edges stand out from snow, from the red of a warning and in the dark; pale ones melt into the ground. The
finding "cold turns bodies into wire" is closed: what the critic counted as noise is what shows the enemies. Do not try it a fourth time.

All three named one defect on both sides, without being asked about it: the ice round a frozen enemy looks like plain, flat cones, "placeholder shapes".

### `ice`

Ten stills and a film of eight frames, three other judges, one pair twice the same. A repair of that defect, called so before the vote.

| Switch | What | Votes | Result |
|---|---|---|---|
| `ice` | crystals of every size with clear depths, cracks, bright edges and rime at the foot, the tall ones behind the body; the same skin on all ice of the second hero. It was six equal cones in one colour ramp | 17 to 2, 14 | **kept** |

The count was first run as taste, and there it fails: 17 of 33 votes is less than two thirds, because "the same" counts for the old picture. As a repair it
passes: 2 of 33 for the old one, and no scene type lost. Six of the 14 are on `hall-fight.3` and `frost-fight.6`, where one small crystal is in the picture.
Both votes against it are on `frost.3`: the streaks in the spikes are "busy noise". If the ice is touched again, begin there.

Named on both sides: damage numbers print over each other.

## Round 9: the warning on a cold body

Six stills, one reviewer, one pair twice the same. Taken as an obvious fix: the edge that warns of a blow is red everywhere else.

| Switch | What | Votes | Result |
|---|---|---|---|
| `omen` | on a chilled enemy who winds up the blue edge gives way to the red one; the two together were lilac. A frozen one strikes nobody and stays blue | one reviewer: 3 to 0, 3 | **kept** as an obvious fix |

All three votes are of low confidence and name the large brute, whose "red rim makes him read as the one about to strike". On small enemies the reviewer
hardly saw it. `tally` calls such a vote void, because it wants three judges: this is a reviewer's look and no more than that.

## Round 10: the whole build against the one before round 1

Sixteen stills of eight kinds of scene, three judges, one pair twice the same; the older side is `d0e7c27`. No switch hangs on this vote: it looks for a
sum of small steps that made the game worse.

| | Votes | Defect seen |
|---|---|---|
| ten rounds against none | 19 to 1, 28 the same | 31 times before, 13 after |

The votes come from the blow of the core skill (6 to 0), the crypt on foot (6 to 0) and the cold fight in the crypt (5 to 0): the white disc over the hero and the
black slabs are what the judges name on the old side. In the snow, in the halls and in a pack they see no difference. The one vote against is on Osmund,
"cool boss separates better from the red warning".

Named on both sides, and so the work of the next rounds: a black cloud without a shape over enemies and the edge of a warning (`hall-fight.8`); a white beam
with a pile of numbers over the fight (`hall-fight.5`); the dotted net on walls and pillars that hide the hero, which looks broken; the hero nearly
lost before Osmund (`cantor.8`).

### The water of round 4, corrected

`pnpm parity`, which had not been run since before round 4, missed four of the targets of the reference: the air beside the crypt and round the arena was too dark
(luma 9 and 31, wanted from 14 and 44), the far edge of the arena had too much fine contrast (0.69, at most 0.65), and the floor of the crypt varied too
much under the moon (0.226, at most 0.22). Three numbers changed: the water is brighter where the air is thick, the moon on the stones has 0.6 of its
strength, and its beam thins out less. All four are back inside.

Nine stills, three judges, one pair twice the same; a repair.

| Compared with | Votes | Result |
|---|---|---|
| the water before the correction | 0 to 0, 27 the same | **kept** |
| no water at all, the flat colour | 15 to 0, 12 | **kept** |

Named by all three on both sides: the hero cannot be found before Osmund, worst under his hammer (`cantor.2`, `cantor.5`, `cantor.8`).

## Round 11: the hero before the great enemies

`found` counts the limbs of Osmund (4.2 m from his middle) and of Wystan (3 m) as a body that hides the hero. Round 6 had counted only the trunk, so he stayed
a dim shape under a bell, beside the trunk and behind the pipes of a bent back. Written down as a repair in the queue of round 10, before any picture of it.
Fourteen stills in two folders, three judges, one pair twice the same; each moment was played twice, because the switch changes a value that takes time. The
dust in the air does not fall the same way the second time, so single bright points differ in every pair; where nothing covers the hero nothing else does.

| Folder | Moments | Votes | Defect seen |
|---|---|---|---|
| `v1` | Osmund and Wystan, seeds 1, 2, 4, 8 | 14 to 0, 10 the same | 9 times before, 0 after |
| `v2` | both, seeds 3, 5, 6 | 0 to 0, 18 the same | none |

**Kept.** Osmund alone in `v1`: 12 to 0. In `v2` he is free, or the trunk covers him and the old rule was enough.

Named on both sides: the damage number over Osmund is cut by the upper edge of the picture (`cantor.2`), and the thin edge of a red cone is faint.

## Round 12: fire on the ground

`charred` replaces the flat black disc under a falling stone, a heavy blow and a stroke of lightning by streaks that run out from the middle, with the floor
between them and a dark bed under every glowing crack; the stone and the orb throw four small puffs of soot instead of nine large ones. Written down as a
repair in the queue of round 10. Thirteen stills, each moment played twice, three judges, one pair twice the same.

| Scene | Votes |
|---|---|
| `blast` 1 to 6 and 8, the new scene: fire has just struck in a pack | 4 to 1, 16 the same |
| `hall-fight` 1, 3, 4, 8 | 3 to 0, 9 the same |
| `cantor` 2, 8 | 3 to 0, 3 the same |

**Kept**: 10 to 1, 28 the same; defect seen 7 times before, 0 after. The vote against, on lightning (`blast.3`): "spiky rays look smeared".
A first version with fewer, softer rays and a larger core was not shown to anybody: it still looked like smoke.

Named on both sides: in the crypt a pack beside a fresh burn is hard to pick out (`blast.4`).

## Round 13: damage numbers

`apart` gives a new number the first free place on a spiral by its head: off the other numbers, off the life bars, under the bar of the great enemy and inside
the picture. A small one without a free place is not shown. Numbers of bodies taller than 3.8 m start on the chest.

The bot fought for up to 90 seconds on each of eight seeds, and every frame with two or more numbers was counted. A number counts as covered when another one
lies on more than 15 % of it, also in the 0.13 s in which it slams in at nearly twice its size.

| Fight | Hero | Covered before | after | Cut by the upper edge before | after |
|---|---|---|---|---|---|
| dungeon | Penitent | 32.3 % | 3.7 % | 1.1 % | 0.5 % |
| dungeon | Rimebinder | 32.7 % | 7.3 % | 3.1 % | 0.8 % |
| vigil | Penitent | 30.2 % | 3.6 % | 2.3 % | 0.7 % |
| vigil | Rimebinder | 26.7 % | 4.5 % | 6.0 % | 1.0 % |
| great enemies | Penitent | 49.5 % | 17.0 % | 4.6 % | 1.0 % |
| great enemies | Rimebinder | 63.2 % | 9.7 % | 5.9 % | 2.1 % |

Against the great enemies two or more numbers were on the screen in 2895 frames before and 9465 after (Penitent), 2429 and 4996 (Rimebinder): most of them had
not been drawn.

Twelve stills, each moment played twice, three judges, one pair twice the same: **kept**, 25 to 1 with 10 the same, by the rule of taste as well. Cantor,
ultimate, core and hall 21 to 0, pack 3 to 0, snow 1 to 1. Defect seen 24 times before, 4 after: a number keeps its place, and a life bar can walk under it.

## Round 14: walls that give way

`lowered` cuts a wall, pillar or tree that hides the hero from the top down to the stub, in the same 0.18 s in which it went through a net of dots. It stays
down for 0.9 s after it has hidden him for the last time.

Counted over one minute of the bot on each seed, with every piece near the view:

| Fight | Hero | Changes a minute before | after | Taken back within a second before | after | Frames with a piece in between before | after |
|---|---|---|---|---|---|---|---|
| dungeon, 3 seeds | Penitent | 269 | 131 | 70 % | 8 % | 27.5 % | 22.3 % |
| dungeon, 3 seeds | Rimebinder | 254 | 138 | 63 % | 8 % | 25.0 % | 21.1 % |
| vigil, 2 seeds | Penitent | 17 | 17 | 41 % | 3 % | 3.6 % | 3.7 % |
| great enemies, 2 seeds | Penitent | 0 | 0 | | | 0 % | 0 % |

Most stills do not show it, so the twelve pairs are not a fair sample of the game: of 32 moments (two walks and two fights, seeds 1 to
8) the twelve in which the first version differed most from the old picture were taken again with the final one. Three judges, one pair twice the same: **kept as
a repair**, which the queue said before the vote, 21 to 0 with 15 the same. By the rule of taste it misses two thirds. Crypt 9 to 0, hall 12 to 0. Defect seen 15
times before, 0 after; two judges also saw the net on both sides of one pair, which was the pair with the old picture twice.

## Round 16: how the heroes hold their weapons

Asked for by the owner. What people who use swords say, and people who animate them: the handle lies in the closed fingers and not in the palm's flesh, the wrist stays
in line with the forearm, a long blade lies aslant across the palm and a staff straight, and the second hand is placed on the handle by its palm and not by its wrist.

Measured over every frame of all fifteen clips, old models against new:

| | Penitent before | after | Rimebinder before | after |
|---|---|---|---|---|
| Right wrist, mean bend | 46° | 28° | 46° | 27° |
| Right wrist, largest bend | 76° | 47° | 136° | 91° |
| Frames with more than 45° | 67 % | 0.5 % | 55 % | 2 % |

The 91° are single frames of the second basic attack and of the evade. The second hand missed the handle by up to 17 cm before and by 1 cm at most now. In the ultimate of
the Rimebinder the left hand turns by up to 49° in one frame, before by 36°; in all other moves of both heroes no hand turns noticeably faster than before.

29 pairs: 15 of the new scene `hands`, which stands nearer than the game ever does, 12 at the distance of the game and two films. Three judges, one pair twice the same:
**kept as a repair**, which the queue said before the vote, 29 to 5 with 53 the same. Near 27 to 5; at the distance of the game 2 to 0 with 40 the same, so there it is hardly
seen. Defect seen 25 times before, 9 after. Two of the five against it are one fault of the new models: in the run of the Rimebinder a dark sleeve came through the plate of
the right shoulder.

Changed after the vote, and checked on pictures and in numbers but not voted on again: that plate follows the arm by 65 % instead of 42 %, within the same 30°; and his left
hand has its old way through the basic attacks back (70° in one frame at most in the first), where the voted version turned it over (142°).

## Round 17: the ribbon that should have cooled

`hit-flash` of `screen.mjs` wanted at most 7 frames near white after a contact and found 8. Hiding one part of the effects at a time showed where they come from: the spark
and the flash on the body are over after 4 or 5 frames, as they should be, and the rest is the ribbon behind the blade, whose edge stays white for most of its 0.16 s.

| Version | Frames near white | Vote |
|---|---|---|
| as it was | 8 | |
| mild: the edge turns gold from the second to the fourth frame behind the steel | 6 | 0 to 12, 18 the same |
| strong: from the first to the third | 5 | 0 to 12, 18 the same |
| late: only the fading end, from the fourth to the sixth | 8 | not voted on: it dims the arc and gains nothing |

Ten films of every strength, three judges, one pair twice the same. Every judge was against both, in `pack` 9 to 0. The reasons are one reason: the whiter arc is easier to follow and
gives the blow its force. **Dropped**, and the switch `cools` is out of the code.

What the votes say about the target: the arc and the spark are two things, and the reference measures them as two (`weapon-sweep`, 0.1 to 0.2 s, and `hit-flash`). The check now
hides the ribbon when it counts the spark, and keeps the sum as a detail with a limit of 9.
Tried against faults made on purpose: effects 2.5 times slower give 12 frames for the spark, a ribbon twice as slow gives 13 for the two together, and both fail.

Named by all three judges on both sides: the star of the Rimebinder (`hands.8`), white without a shape and with a flat card in it, and his bolt (`hands.6`), a tube. That is round 18.

## Round 18: what the Rimebinder throws

Eight stills of the new scene `flight`, in snow and crypt, and two films of nine frames near the hero; three judges, one pair twice the same. Repairs of what all judges of round 17 had named
on both sides.

| Switch | What | New to old | |
|---|---|---|---|
| `bolt` | a faceted crystal with a point at both ends and two splinters in its wake, in the ice of round 8. It was a blue rod, sawn off at the back | 15 to 0 | **kept** |
| `star` | twelve blades of three lengths round a dark heart, turning, in soft cold air. It was a white cloud with a flat grey card in it | 15 to 0 | **kept** |

The defect was seen in every old picture and in no new one. Tried first for the star: the shell of bright lines that its light was meant to have. Round the blades it looked like lightning, so the
air is soft and has no line. One judge calls the star "a bit rigid and decal-like", without counting it as a defect. Pictures of the first hero are the same to the pixel.

## Round 20: the whole build against the one before round 11

Twenty stills of ten kinds of scene, at places and in fights that no round had looked at (seeds 11 and 12), three judges, one pair twice the same; the older side is
`535588e`. No switch hangs on this vote.

| | Votes | Defect seen |
|---|---|---|
| ten rounds against none | 15 to 0, 45 the same | 11 times before, 2 after |

Each judge has 5 to 0. The votes come from the cold fight in the crypt (6 to 0), Osmund (5 to 0), the fight in the crypt (3 to 0) and one in the snow: the net of dots over walls
and pillars, and numbers at the edge of the picture, are what they name on the old side. On foot, in the halls, in a pack and before Wystan they see no difference.

Named on the new side, and corrected in this round: a rail with spikes in the air (`frost-fight.11`). Round 14 lowers the frame of a gate, and the raised grille stayed where it was. It is cut
with its frame now.

Named on both sides, and so the work of the next rounds: one slab of the floor that is white (`crypt-walk.12`), and Osmund, who hides most of the hero (`cantor.11`).

## Round 21: the white slab in the floor

No vote, but the one reviewer whom the rules ask for an obvious fault: a judge of round 20 had named it, and its cause was measured. Stills of old and new as in a vote, blind, with one pair twice the same; another judge for each version. `tally` calls the second void, as it should with a single judge. It had passed the first, because it also counted judges who never voted; that is repaired.

| Switch | Pairs | New, old, the same | Defect seen | Result |
|---|---|---|---|---|
| `worn`, first version: least roughness 0.5, set after the damp | 7, none of the arena | 2, 0, 5 | 1 before, 0 after | changed: it put the empty arena one step over the range of the reference |
| `worn`, in the game: least roughness 0.55 for dry stone, which gives back some of its colour | 8, six of them of the arena | 3, 0, 5 | 3 before, 0 after | **kept**, as a repair |

Of the old side: "a flat pale square on the floor that looks broken" (`crypt-walk.12`, sure), "glaring flat tile below the hero pulls the eye" (`arena.6`, sure), "a bright flat tile near the bottom that distracts" (`arena.5`). Both identical pairs were called the same.

## Round 23: the free left hand of the Rimebinder

No vote, but one reviewer for an obvious fault, as in round 21, and another for each version: strips of seven frames, 1/30 s apart, with the camera on the left forearm; eleven moves and
one pair twice the same. The cause was measured before. The palm was written as +90 when it looks up and as -90 when it looks down, so the way between them led past 0: the thumb down and
outward, where no arm turns. There the twist of the forearm jumped by a whole turn.

| Most in one frame of 1/30 s | Before | Now |
|---|---|---|
| forearm | 177° (`hit`), 175° (`tactical`), 174° (`death`), 172° (`guard`) | 72° (`attack3`) |
| hand | 164° (`hit`), 137° (`attack1`), 135° (`attack2`) | 97° (`attack3`: the blow itself, both fists on the staff) |
| free hand against its forearm | past 180° | 36° |

| Version | New, old, the same | Defect seen | Result |
|---|---|---|---|
| first: the natural way round, at most 45° in a frame | 6, 4, 1 | 0 before, 0 after | changed: in `attack3` and `death` the palm turned over and back again, and `evade` did it all in three frames |
| in the game: at most 36°, and a place for the free hand in those poses | 6, 2, 3 | 2 before, 0 after | **kept**, as a repair |

Of the old side, both sure: "forearm and hand flip at frames 5-6; sleeve end crumples" (`guard`) and "hand flips palm-up between frames 1-2, then rolls back" (`death`). For the old side,
neither sure: `evade`, in both versions, because the hand still swings from behind him to the front in the last third, and `tactical`, where the fist opens while it turns. The identical pairs were
called the same.

Found on the way, in the tool and not in the game: every scene with the second hero (`frost-fight`, `frost`, `flight`, `chilled`, `hands`, `hidden` and others) showed him in the helm and the
plate of the first and with a greatsword in his hand, because it changed his class and not his clothes. In the game one does not go without the other. `be` in `scenes.mjs` does both now. The earlier votes
on ice, bolts and stars stand, since both sides of a pair had the same wrong clothes; but no judge of those scenes has seen him in his robe with the staff, and that holds for his half of `hands`
in round 16, too. How he holds the staff was measured there, and looked at in Blender only.

## Round 25: broken stone

`cracked` draws what a heavy blow leaves on the floor: the bell and the chains of Osmund, the lid of Wystan, the nails, the Last Nail and the ultimate. It was a
spider's web of straight black strokes with the same width from the middle to the tip. Now a few crooked lines fork and thin out to hairs, one edge is
chipped and pale, the plate on the other side lies in the shade, and the middle is crushed and dusty. Ten stills, three judges, one pair twice the same.

| Switch | Votes | Defect seen | Result |
|---|---|---|---|
| `cracked` | 30 to 0 | 30 times before, 0 after | **kept** |

One judge finds the pale tips of the largest cracks a bit embossed. No picture of the vote shows the end of a mark: until then the cracks closed within a second, which
a film showed; now they only fade.

A still lies about what takes time. The faint cone of round 11 was a picture from the first 0.08 s of a warning. Whoever calls something faint should see it in a film first.

## Round 27: the left forearm of the Penitent

One reviewer for an obvious fault, as in rounds 21 and 23: strips of seven frames, 1/30 s apart, with the camera on the left forearm, `spawn` from three sides and in two parts,
`attack3` at the start from three sides and at the end from one, and one pair twice the same.

| Most of the forearm in one frame of 1/30 s | Before | Now |
|---|---|---|
| `spawn` | 110° | 44° |
| `attack3`, first frame | 105° | 55° |
| `attack3`, all of it | 105° | 65° (the blow itself) |

| Move | New, old, the same | Defect seen | Result |
|---|---|---|---|
| `spawn` | 5, 0, 0 | 3 before, 0 after | **kept**, as a repair |
| `attack3` | 0, 0, 4 | 0, 0 | kept: the number is better, and the eye sees no difference |

Of the old side: "forearm vanishes into the tabard, leaving a hand" (sure) and "forearm jumps between third and fourth frames". The identical pair was called the same, not sure. `ballot.mjs tally`
calls a vote with one judge void, and it is none.

Cause in `spawn`: the left hand held on to the hilt (35 % at .70 of the clip) while the sword swung down and across, so the arm had to wrap round the front of the body and
snapped back when the hold grew weak. Now it has let go by then.

Tried and dropped: the limit of round 23 for a free hand (`spawn` 124°, because the hand is not free there), and a twist that goes on from the frame before, with a price on
more than 100° (`spawn` 111° all the same, `attack3` and `ultimate` worse).

A measure that was wrong at first: counted from the rest pose, the ultimate seemed to twist the hand by 140° at the landing. Counted from a handshake, as an arm does, it is 114°
at most, for one frame, on the way to the hanging arm. Nothing was changed there.

## Round 28: a warning behind a great enemy

Twenty-six moments of Osmund and Wystan were photographed, and every one with more than 300 changed pixels went into the vote: twelve, six of each. In the others the change
touched nothing. Three judges, one pair twice the same, which nobody took for different.

| Switch | Votes | Defect seen | Result |
|---|---|---|---|
| `through` | 34 to 0, 2 the same | once before, once after, the same pale patches on his body | **kept** |

All three said unasked that the thin even line looks a bit like an overlay, or a wire, on his body, and that this is worth it. So a second version took the line of the
floor, which is ragged and burns in parts:

| Second version | Votes | Result |
|---|---|---|
| the line of the floor against the even one, six moments, three judges | 0 to 0, 18 the same | dropped: nobody sees it, and the even line is simpler |

Looked at besides: the blue and yellow set of colours, and WebGL 2. Both show the same.

## Dark halls, the beam of the ultimate, litter (beside the rounds)

Sixteen stills, three judges, one pair twice the same (nobody was fooled); the older side is `ae2832e`. Each change has a switch of its own.

| Switch | Votes | Defect seen | Result |
|---|---|---|---|
| `rims`: head, shoulders and back of an enemy catch the colour of the air | 11 to 0, 1 the same | 0 before, 0 after | won, and dropped all the same: see below |
| `beam`: the first pillar of the ultimate is a thin shaft, with the fight to be seen behind it | 9 to 0, 3 the same | 0, 0 | **kept** |
| `gather`: the light of the hero rises in a fight and far lamps fall back | 5 to 0, 7 the same | 0, 0 | dropped: needs more than 8 of 12 |
| `clearing`: no bones, corpses and rubble within 4.5 m of the middle of a pack | 0 to 0, 12 the same | 1, 1 | dropped |

`gather` lost no vote and was not seen in seven: a second try would have to be stronger, and must keep enemies darker than the lit floor. `clearing` was first
counted as a repair, for which a tie is enough; the queue calls it a look, so the rule of taste holds. It also took a screen of the way through the first zone
below the thirty pieces that `tests/levels.test.ts` asks for. Litter on the floor is not what makes a fight hard to read.

`rims` won as it was, and then `pnpm parity` missed `world-silhouette-enemy`: a hauler had 0.74 of the light of the lit floor, 0.65 is the most, 0.57 is what he
has without it. Enemies darker than the lit floor is a settled decision, and no vote lifts it. Osmund's black coat had turned grey, too; no picture of him was in the
vote. A second version left the great enemies alone and followed the baked light of the lamps, wide where none reaches and thin before a lit floor (0.64):

| Second version | Votes | Result |
|---|---|---|
| `rims` by the light of the place, seven stills, three judges | 5 to 1, 15 the same | dropped: needs more than 14 of 21 |

So an edge that is seen makes a pack too bright, and one that keeps to the rule is not seen. The vote against names fallen bodies that glow pale: whoever tries a
third time must leave out the dead, and should look at the light of the floor instead of the edge of the body. A vote on a change to all enemies needs a still of each great enemy.

## Round 30: the whole build against the one before round 21

Twenty stills of ten kinds of scene and four films of eight pictures, 50 ms apart, at places and in fights that no round had looked at (seeds 15, 16 and, for the films, 17), three judges,
one pair twice the same; the older side is `7d285e7`. No switch hangs on this vote.

| | Votes | Defect seen |
|---|---|---|
| ten rounds against none | 16 to 0, 56 the same | 11 times before, 0 after |

The judges have 4, 8 and 4 to 0. The votes come from Wystan in his yard (5 to 0), the fights in the snow, in the crypt and in the undervaults (3 to 0 each), the empty arena and Osmund (1 to 0
each). What they name on the old side is the black web of a heavy blow (round 25), by all three and mostly sure, and single pale slabs in the floor (round 21). On foot, in the halls and with the
second hero they see no difference, and nobody names a fault on the new side or on both.

## Round 31: a carpet in the snow

Somebody who had built nothing of it looked through twenty-four pictures and eight pages of the game and ranked what is weakest (the list stands in `queue.md`). First came a
pale band of torn paper across the halls. It was the long carpet: the ground beside it is worn by the feet, and the carpet on the same way lay under fresh snow. All of 60
descents that were tried have one. Twelve moments with such a carpet in the picture, seven walks and five fights; three judges, one pair twice the same, which nobody took for different.

| Switch | Votes | Defect seen | Result |
|---|---|---|---|
| `carpet` | 36 to 0 | 12 times before ("a missing texture"), none after | **kept** |

One judge added that dark bodies and blood are a little harder to see on dark red cloth than on white. That is so on every carpet of the crypt too.

## Round 33: what is spilled sits in the floor

Fourth of the critique: blood like a cut-out hand in one flat red, and wax like spilled paint. Eighteen moments were taken; six in which fewer than 800 pixels changed went out
before the vote. Twelve were left: five fights in the crypt, three each in the halls and in the snow, one of the second hero. Three judges, one pair twice the same.

| Switch | Votes | Defect seen | Result |
|---|---|---|---|
| `soaked` | 30 to 0, 6 the same | 22 times before ("stickers", "spilled paint"), none after | **kept** |

Not voted on: two earlier versions, seen by nobody but the builder. In the first the blood was so dark that it read as dirt; in the second the wax had lost its thick rim and looked like sand.
The shapes were drawn as a picture of their own before any browser ran, and that is where the drops with frayed ends were found.

## Round 35: the globe of life is something to take

Fifth of the critique: the globe was a flat red dot in a red ring, "like a marker of a debugger", and a red ring on the floor is what this game warns with. The new scene `life`
lays three globes and a vial among a pack. Twelve moments: seven of that scene (six of them nobody had looked at before the vote) and five fights in which a globe lay about by itself.
Three judges, one pair twice the same.

| Switch | Votes | Defect seen | Result |
|---|---|---|---|
| `vessel` | 34 to 0, 2 the same | none before, none after | **kept** |

All three said unasked that the old discs read as danger and the new flasks as loot. Both votes for "the same" fell on one fight in the crypt, where the globe lies at the edge.
Not voted on: a first version with a pale glow before the glass. Near the camera it was pretty; from where one plays it was one candle among many. The glow now lies round the glass and
leaves it its red, and the ball is a quarter larger.

## Round 37: a great enemy who steps back, and the light of the ultimate

Second of the critique: Osmund and Wystan swallow the hero. `calm` made their bodies dark and grey within two metres round him, kept their folds, and left the red edge of a coming blow as it was. Fifteen
moments, seven with Osmund, six with Wystan and two in which the hero is hidden; nine of them nobody had looked at before. Three judges, one pair twice the same.

| Switch | Votes | Defect seen | Result |
|---|---|---|---|
| `calm` | 10 to 2, 33 the same | none before, none after | dropped |

What they saw, they mostly liked ("lifts the hero out of the boss"), but one judge alone gave eight of the ten votes, and both votes against came from the pale skull of Wystan, which faded to a smudge.
Above all nobody missed the hero in the old pictures. Rounds 6 and 11 had settled that; what the critique meant shows only when one looks for it. Several pairs hardly differ, because the hero stands
clear of the body there; they should have been sorted out before the vote, as in round 33. That would not have turned it.

Third of the critique: great blows bleach the middle of the picture. In the ultimate it was one ring, filled and a metre wide, where he lands. The core skill had the same until round 2. `landing` is the
ring that round 2 gave the core skill. Ten stills at the blow, eight of them nobody had looked at before, and two films of six pictures over 0.2 s. The same judges' brief, one pair twice the same.

| Switch | Votes | Defect seen | Result |
|---|---|---|---|
| `landing`, stills | 30 to 0 | 3 times before ("a blown-out white patch"), none after | |
| `landing`, films | 0 to 0, 6 the same | none | |
| together | 30 to 0, 6 the same | | **kept** |

In motion nobody can tell them apart: the difference lasts for about six frames. It is kept because in those frames the red of a warning could not be read, and a warning goes before everything else.

Found on the way, by the comparison with the reference: the pillars of the last toll were bright for 0.1 s, which is the least that `light-pillar` allows, and for 0.083 s in two of twelve measurements, once with
the old landing and once with the new one. They had come there when the tolls became quieter (`016ac1c`). They stay bright 0.03 s longer now: 0.117 s in four measurements of four, where the reference
has 0.13. Not voted on, since it is one frame.

## Round 39: what lies in the snow is stone

The last of the critique of round 31. A tomb slab, a medallion or a grate that is let into a yard was a clean white shape with a ruler's edge: 74 of 80 undervaults have one. They had the snow of a prop, one colour
wherever it lies, while the ground beside them has worn snow with a crust. `slab` gives them the snow of that ground, from the same lines of code (`snowSkin`), thinner, because the stone is smooth, and longest
in what is cut into it. Small broken stones keep less than half of theirs; under a full cap they looked like crumpled paper. Fourteen places that nobody had looked at before.

| Scene | Votes | Defect seen |
|---|---|---|
| `inlay`, walking by such a slab | 22 to 0, 2 the same | |
| `hall-walk` | 6 to 0 | |
| `snow-walk`, `hall-fight`, where only the small stones differ | 0 to 0, 12 the same | |
| together | 28 to 0, 14 the same | 21 times before ("blank pale slabs look pasted on"), none after: **kept** |

Two versions went before, seen by nobody else. The first took over where the snow lies, but not its texture and light: the medallion came out whiter than before. The second took over everything, and slab and medallion were gone.

## Round 40: the whole build against the one before round 31

Eighteen stills of nine kinds of scene and four films of eight pictures, 50 ms apart, at places and in fights that no round had looked at (seeds 81 to 85), three judges, one pair twice the same; the older side is `145bd62`.
Left out before the vote: three pairs that differ in fewer than 800 pixels (both walks in the crypt, one core skill) and one fight that had taken another course. No switch hangs on this vote.

| | Votes | Defect seen |
|---|---|---|
| ten rounds against none | 36 to 0, 30 the same | 30 times before, 0 after |

The judges have 11, 11 and 14 to 0. Everybody prefers the new side with Osmund, with the Cantor, with Wystan and in the fights in the snow (6 to 0 each); the halls have 9 to 0 and 9 the same, the fights in the crypt 3 to 0 and 6
the same. What they name on the old side are pale flat discs in the floor (round 39) and red rings around the globes of life, which read like a warning (round 35). On foot in the snow, with a pack and in the film of the
ultimate they see no difference.

Sorting the pictures showed a fault of round 39 first: in the yard of the campaign the large medallion under the snow was olive green between grey stone. What is carved there is grey like the stone around it now.

`drift.mjs` was over its limit in one value: `hall-walk` had 15.9 % more fine detail than the first build, limit 15. It looked at two halls, and what lies about in an undervault is dealt out anew whenever its rules change.
Over eight halls it is 12.7 %: 10.5 % came before round 31, about 2 % since, from the carpet, the floor of the chasm and loose things. It measures eight halls of that scene now, and the first build (`659c0d6`) was photographed
again for its new start values. **The limits are the same.**

### Beside it: how the heroes carry their weapons when they run

The owner asked for it: round 16 had mended fingers and wrist, not the arm. The sword trails low behind the hip and the staff stands upright in front of the chest, both in an arm that does not move. Two other ways for each,
filmed from standing into the run (`stride`) at places that nobody had looked at, three judges each time, one pair twice the same. The second and third vote show all eight directions, the first showed five and the stop.

| | Votes | Defect seen |
|---|---|---|
| sword up over the shoulder (five directions and the stop) | 12 to 3, 3 the same | 2 times before, 0 after |
| the same, its flat turned to the camera, all eight directions | 11 to 9, 4 the same | 3 times before, 2 after (both heroes) |
| sword over the shoulder, nearly level | 9 to 8, 7 the same | none |
| staff level at his side | 0 to 8, 10 the same | |
| staff slanted beside him | 1 to 3, 20 the same | |

All of them **dropped**. What the judges say is the same in every vote: running to the left and towards the viewer the trailing sword is gone behind body and cloak, in the other directions it is
calm and easy to read, while over the shoulder it is always there but looks stiff, and it flies up when he sets off. A blade that climbs at 34 degrees points at the camera when he runs away; that is why the first vote, which
left those directions out, was wrong. Then the owner chose: the old way with an arm that swings, and no joint that turns further than a real one.

| | Votes | Defect seen |
|---|---|---|
| sword low behind him, the arm swings, all eight directions | 3 to 1, 20 the same | none |

By the rule for a matter of taste that is no win: at the size of the game it is hardly seen. It **stays because the owner asked for it**; agreed before the vote was that it needs more votes than the old way and no defect.

The first version carried the hand from point to point, and its forearm was turned by 93 degrees, which no arm can do. In the version that stays the arm hangs from the shoulder, and the hand goes along an arc around it. What a
joint does is measured now, in every frame (`tools/blender/characters/joints.py`): forearm 50 to 62 degrees, wrist 31 to 38 down and 15 to 27 sideways, elbow 16 to 44. The same tool says that the blows, the parry and the rising of
both heroes go further than a real arm; that is round 41.
