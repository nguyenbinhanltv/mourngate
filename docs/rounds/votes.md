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

### Dark halls, the beam of the ultimate, litter (beside the rounds)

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
