# Queue of the rounds

One round is one commit. After every tenth round the branch goes to `main` through a pull request, and live. Features and looks take turns: a feature is kept when its rules are tested and it has been played, a look when it wins its vote (`votes.md`). Where things stand is here and nowhere else.

**Branch:** `feat/rounds-01-10`. **Rounds on it:** 8 of 10.

## Next

| | Round | Kind | Why now |
|---|---|---|---|
| 9 | Enemies keep off each other, and clutter keeps off the middle of a room | feel | the critics' open findings in `bodies.md` |
| 10 | Whole build against the start: drift, speed, size, balance of the bot | check | small steps add up |

## Done

| Round | What | How it was decided |
|---|---|---|
| 1 | The Last Nail: one blow ends an elite who is nearly dead, or open and badly hurt | 19 tests of its own. Duel of the bot against one elite: Penitent 8.3 s to 7.6, Rimebinder 12.3 to 9.8, both inside the limits of `systems-balance.test.ts`. Filmed with both heroes: the nail first fell where he had stood and then stood there like a white sign, both repaired |
| 2 | The blow of the core skill opens as a ring round the hero, and no longer as a white disc on top of him | 13 to 0, 2 the same (`votes.md`). Tried first: a soft tip for the arc of the swing, which none of three judges could see, so it is out |
| 3 | Your own dead: a body of ash lies where the hero fell, and going back to it pays | 12 tests of its own, `verify.mjs fallen` plays a fall, the way back and a lost vigil. Filmed: its first embers were red-orange, which means danger here, so they are gold; the effect of a new level at the moment of taking was taken out, because nobody gains one |
| 4 | No flat slabs in the crypt: it stands on masonry in black water, the tops of its walls are rubble, a moonbeam lights the floor it meets, and what falls from the sky is a burning stone | 11 to 0, 8 to 0, 9 to 1, and one reviewer for the stone (`votes.md`). Flat area of the three frames that the critics named: 7 to 9 % before, 1 to 2 % after. 7 tests for the masonry; played on WebGPU and WebGL 2, longest frame 16.8 ms |
| 5 | A time for a friend: a won daily descent as one line to copy, with a link that carries the time to beat | 26 tests, of them 20 for addresses that are no mark. `verify.mjs daily` copies the line, reads the clipboard, closes it and copies by hand, and opens the link as the friend. Found on the way: the copy button had no name for a screen reader, and the crossroads were too low for four afflictions and a friend's time (measured over 120 days, now none too long) |
| 6 | Behind somebody large the hero is drawn in front of him, in full light, before a soft shade | 19 to 0, 5 the same (`votes.md`). Tried first: the dim shape behind him made brighter, which showed helm, arms and cloak in the wrong order. Fights in which nobody covers him are the same to the pixel. 5 tests for the rule; WebGL 2 looks the same |
| 7 | Sets: a helm, an armour and a jewel of one story, rare or better, change one skill. Six of them, for both heroes | 18 tests of their own; `verify.mjs sets` puts one on, reads the cards with the mouse and checks that none leaves the screen. The bot played 432 dungeons and 320 vigils with and without: 5 to 16 % more damage in a fight that never stops, averaged over both heroes at levels 30 and 50, and dungeons between 7 % slower (within the noise) and 9 % faster. After the first count The Tallow Mass costs more life, The King's Nails also ready the ultimate, The Ringer's Toll strikes harder. Speed is not settled: `verify.mjs perf` failed at 33.4 ms while the desktop was busy, and so did the commit before, twice each in turn. Measure again before the pull request |
| 8 | The ice round a frozen enemy, and all ice of the second hero, looks like ice. The second version of the cold bodies, which was the plan of this round, lost 0 to 28 and is out | `ice` 17 to 2 with 14 the same, counted as a repair; see `votes.md`. Two new scenes in `shoot.mjs`: `chilled` and `frost`. Speed is still open: `verify.mjs perf` stays at 33.4 ms with a busy desktop, like the commits before |

## Ideas, not ordered

Damage numbers print over each other (three judges, on both sides). On a chilled enemy the red edge of a coming blow mixes with the blue to lilac, so the warning is lost: let the blue give way while he winds up. The bot stands still behind some props in a dungeon (4 of 336 runs, Penitent seed 8, Rimebinder seeds 10 and 12 at level 30, tier 1): a player walks out of there, its way finding does not. Look at it in round 9. The headstone of one's own dead in the legend of the large map. A second set of rooms (ossuary, cistern, chandlery). Light that gathers in halls only. Rims, stronger. What a player asks for comes before all of this.
