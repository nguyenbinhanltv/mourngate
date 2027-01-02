# The candles of a vigil

After every second wave of a vigil three candles rise near the hero. Each belongs to one of the town's dead. **Whoever stands by one keeps it until he falls: it gives him something and asks for something.** He may leave all three. Only in the vigil: undervaults have bells and contracts, the Trial is a race. (m) = measured with the bot, `tests/candles-report.ts`.

## Why

A vigil was the same fight, a little stronger each time, and the only question was when it ends. Other games of the genre give their wave modes a choice between the waves, a gift tied to a price, and that choice is what their players praise. Here it had to fit three things that were there already: nobody has to do it (`contracts.md`), no window opens in the middle of a run, and the answer is given by walking, which is the same on keys, mouse and gamepad.

## Rules

| | |
|---|---|
| When | after waves 2, 4, 6 ... (`CANDLES.every`), together with the globes and vials that lie there anyway |
| Which | three of the nine, drawn with the dice of the world, never one he keeps. With fewer than three left none rise, so he keeps seven at most |
| Where | left, right and above him in the picture, 2.7 to 4.6 m away, pulled towards the middle of the ring so that all three are in the picture, moved by up to 1.5 m when something stands there |
| How | inside the ring of a candle (1.15 m) for 0.7 s. Who runs through takes none. Nothing counts in the first 0.6 s, while they rise |
| How long | 12 s, as the bar in the tracker shows. The next wave comes 2.5 s after the choice, or when the time is over; then they go out |

| Light | Gives | Asks |
|---|---|---|
| Ferrywoman | he walks 15 % faster | the dead walk 12 % faster |
| Smith | his blows deal 20 % more | theirs deal 10 % more, from the next wave on |
| Midwife | a globe for every 10 slain | no vials between the waves |
| Hangman | the Last Nail falls at twice the life | one elite more in every wave |
| Gravedigger | the slain burst: 15 % of their life to everybody within 2.2 m | 25 % more of them |
| Glassblower | 15 points of critical chance | barriers hold half |
| Sexton | skills return 20 % sooner, the evade does not | healing gives 25 % less |
| Lamplighter | the evade returns in half the time | champions three times as likely |
| Almoner | twice the gold, 50 points of magic find | the dead have 15 % more life, from the next wave on |

The words on the cards are written from the same numbers (`ui/candle-words.ts`).

## Measured

Waves the bot held more or less than without any candle, one light kept from the beginning. Level 20 on the first difficulty and level 45 on the fourth, 10 to 16 vigils a cell; the standard error of a difference is 0.4 to 1.3 waves.

| | Penitent 20 | Rimebinder 20 | Penitent 45 | Rimebinder 45 |
|---|---|---|---|---|
| without, waves held | 10.5 to 10.7 | 14.5 | 8.8 | 12.3 |
| Ferrywoman | +0.9 | -0.3 | +1.0 | +1.1 |
| Smith | -0.1 | -0.4 | -0.3 | +1.0 |
| Midwife | -0.5 | +0.7 | +0.1 | +1.2 |
| Hangman | -0.2 | -0.6 | -1.0 | -0.5 |
| Gravedigger | +0.1 | +0.6 | +0.5 | +2.1 |
| Glassblower | +0.4 | +0.5 | +0.8 | +0.6 |
| Sexton | -0.5 | -1.3 | +0.9 | -0.1 |
| Lamplighter | +1.1 | -0.8 | +1.6 | -1.1 |
| Almoner | -1.2 | -0.2 | +0.2 | +1.3 |
| one after every second wave, without taste | +0.8 | +1.3 | +0.3 | -0.4 |

So none is simply the best, several are good for one hero and bad for the other, and who picks blindly holds about as long as who takes none. The best wave of an old save stays a fair mark. First numbers were changed once: the Smith asked for 15 % and cost up to 1.6 waves, and the Gravedigger burst with 20 % and gave 2.2.

## Where it is

`sim/candles.ts` has the state (`World.candles`), the rising, standing and going out, and `keeps(w, light)`. The rules ask that function where something is worked out: `combat.ts` (blows, critical strikes, healing, barriers, the nail, what a death sets off), `hero.ts` (pace, cooldowns), `enemies.ts` (pace), `loot.ts` (gold), `director.ts` (who comes, how strong, vials). The hero's stats are not touched: the game layer writes those anew whenever he changes his gear. Events: `CandlesLit`, `CandleKept`, `CandleOut`.

Models, flames and rings are batches of `render/loot-view.ts`, so they bring no new shader into the fight. The cards (`ui/candle-cards.ts`) hang on the overlay over each flame, keep inside the picture, off map and tracker, above the card at the side and the words over the bar, and below whatever message stands at the top; while candles stand, "Vigil held" comes as a card at the side and not as the wide banner, which lay over the one in the middle. Two that the edge pushes together go one under the other. The names of those he keeps stand in the tracker, and the end of the run counts them. The ring and the card fill while he stands there. All of it is wax gold: red on the floor warns.

The bot takes one of the three, another place every time. `createBot(kit, heeds, false)` walks past them.

## Open

Nobody but the bot has played a whole vigil with them. The tracker names the candles he keeps, but what each asks for is only on the cards.
