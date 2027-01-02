# Grave lights

Every pack laid to rest in an undervault leaves a light that goes with the hero, five at most. One goes out whenever his life falls low. On the way to the great enemy stands a basin of still water: **there he sets them down and the great enemy is weaker for it, or he leads them past him and the last chest gives more.** Only in the undervaults: a vigil has its candles (`vigil-candles.md`), the Trial is a race. (m) = measured with the bot, `tests/lights-report.ts`.

## Why

An undervault had bells and contracts, each of them one place and over in a minute. Nothing ran through the whole descent, and a pack at the beginning had nothing to do with the fight at the end. Other games of the genre let something grow over a run and put a decision at its end. Where players are angry about such a thing, it is because one mistake throws the whole run away, or because blows are counted that could not be avoided. So here:

- No light is ever asked for. Without any, the undervault is the one it was before.
- What counts is low life, which the screen shows already with its red edge, and not every blow. A deep wound costs one light and not all of them, and so does a fall.
- Both ways give something. What lies on the water stays there, whatever comes.

## Rules

| | |
|---|---|
| Rising | when the last of a pack falls, where he lay. Packs of the level only: the dead of a bell, of a contract and of a great enemy leave none |
| How many | five at a time (`WISPS.most`). Who has lost one can gather another |
| Going out | one when his life falls below 35 % (`low`, the mark of the red edge), and not another before he was above 50 % (`well`) |
| Basin | one in every undervault, in the last hall before the gate, or in a hall before that where packs leave no room. The key of bells and coffins. It takes all he leads, once, until the great enemy has risen |
| On the water | 6 % less life for the great enemy for each (`weaker`), also when he has to be fought again after a fall. No more lights rise then |
| Led past him | the last chest throws once more for each (`gifts`) |
| Leaving early | pays nothing |

## Measured

Rare items per minute against a run without lights, 8 undervaults a cell. The bot takes what it gets and never turns back for more.

| Difficulty | Penitent, led home | Penitent, on the water | Rimebinder, led home | Rimebinder, on the water |
|---|---|---|---|---|
| 1 | +34 % | 0 % | +28 % | +3 % |
| 4 | +27 % | +19 % | +24 % | +22 % |
| 6 | +21 % | +28 % | +25 % | +23 % |
| 9 | +22 % | +20 % | +29 % | +12 % |

From the fourth difficulty on both are worth about the same. On the first, where the great enemy is soon down anyway, leading them home is better. With five on the water he falls in 87 s instead of 122 on the first, and in 186 s instead of 250 on the sixth.

His life falls low about never in a run on the first difficulty, once on the fourth and two or three times on the sixth (m). So the lights are a present at first and something to look after later.

## Where it is

`sim/wisps.ts` has the state (`World.wisps`) and all rules; the director calls it when a pack is gone, when the great enemy rises and when the last chest opens. `systems/levels/basin.ts` places the basin in the finished undervault, after bells and contract and without dice: the basin has moved no hall, door, pack or bell of any seed. (The wax works have since exchanged who stands in the packs of their halls, see `wax.md`.) It sweeps away loose litter where it stands, never anything that burns. Its model is in the late file (`vault.glb`), so every undervault asks for that now (`piecesOf` in `render/level-view.ts`). 900 undervaults were looked through: each has one, half of them within 14 m of the gate and three of four within 22 m.

The flames are in the batches of `render/loot-view.ts`, so they bring no new shader into the fight. They are violet because everything else that burns in the halls is warm: the first version was the colour of a candle, and in a fight nobody could tell it from the candles on the heads of the Votaries. The words are written from the numbers of the rules (`ui/wisp-words.ts`), the choice hangs over the basin from 4 m (`ui/basin-card.ts`), and the tracker counts.

The bot leads them home, or sets them down with `createBot(kit, heeds, takes, true)`. `verify.mjs lights` plays both ways in the browser.

## Open

Nobody but the bot has played a whole undervault with them.
