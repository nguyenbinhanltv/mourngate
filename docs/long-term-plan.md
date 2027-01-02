# Long-term plan

Written on 2027-01-02. The owner has chosen groups A, B and C, in this order, allows a small server, and wants no money from the game. D and E are not chosen. What is built is described in `expansion-roadmap.md`.

(M) measured in this repository, (S) from a source in section 9, (E) estimate. Sizes: **S** 1 to 2 rounds, **M** 3 to 5, **L** 6 to 12, **XL** more. A round is one tested and played commit. All sizes are (E).

## 1. Where the game stands

**Strong: the fight.** Thirty rounds of votes and tests went into how a blow looks, reads and feels. Combat is also what players of small action RPGs praise most: 1,011 reviewers in all 12 games of one study (S1).

**Thin: what there is to see.**

| | Today (M) |
|---|---|
| Common enemies | 4, and the two of wax |
| Great enemies | 2 |
| Regions | 3 moods, one hand-made road, one kind of undervault |
| People to talk to, story, tasks that last longer than a run | none |
| Campaign | 312 to 356 s for the bot |
| One undervault | 4.5 min at level 10, about 6 min at level 50, for the bot |
| From level 8 to the cap of 50 | 2 levels for each undervault, so about 21 of them, a little over 2 hours for the bot |

The bot meets every enemy and both great enemies within its first two runs, about 11 minutes. A person is slower, but the order is the same: two hours later nothing new walks in. In the same study, content that runs out or repeats is a fault in 9 of 10 flawed hits, more than any other (S1).

**Unknown: what people think.** Only the bot and the judges of pictures have played. No stranger has told us anything.

So the plan is: first let strangers in, then give them a world, then reasons to build, then reasons to stay. More polish of the fight comes last, in the looks that take turns with features.

## 2. Stages

| Stage | Goal | Done when | Size |
|---|---|---|---|
| **1. Strangers** | People play it, understand it and can tell us | 20 people outside the project have played; 10 have finished an undervault; their three most frequent complaints have an answer | 15 to 25 rounds |
| **2. A world** | New things for an hour, not for eleven minutes | 8 common and 4 great enemies, 2 new regions, a place with people; the bot meets its last new enemy after 45 min or later | 40 to 70 |
| **3. Builds** | Two players with the same vow play differently | A third vow; 10 skills to choose 6 from; 12 builds whose undervault times lie within 20 % of each other for the bot | 30 to 45 |
| **4. The long night** | A reason to come back next week | The map of bells, the descent without a floor and the first tide have been played for a week by people of stage 1 | 20 to 35 |
| **5. Others** | Play against friends, on every device | Ghosts and a checked list of times; a run can be won on a phone at 30 fps | 25 to 45 |
| **6. A game to own** | A desktop version, perhaps two heroes together | The owner decides after stage 4, from what players say | open |

The sizes are those of what "done" asks for, not of every feature in the tables below. Stages 2 to 4 are made of slices, each worth a release of its own: one region with its enemies, its great enemy, its items and its text.

## 3. Strangers (stage 1)

| | Feature | What it is, and why | Size |
|---|---|---|---|
| A1 | **Vietnamese** | The whole game in the owner's language, switched in the settings; the ground for every further language. The game uses only fonts of the system, and the carved capitals may lack the accents: one small font has to come along | M |
| A2 | **The first ten minutes** | Built but for the night (`first-ten-minutes.md`): a stranger wakes with one skill, and each of the others comes back where it is needed. Open: the night before it, in which the hero stands before the gate with all his strength, and falls. Poki advises the same: show the strong hero for ten seconds, and no lessons in text (S3) | M |
| A3 | **Tell the ringer** | A button in the pause and after a fall: a few words, with the facts of the run added for the player to see. Built with a small server of our own (`deployment.md`, section 8) | S |
| A4 | **Save in a file** | Built (`expansion-roadmap.md`). Save and load the hero as a file. He lives in one browser and is lost with its data; bugs and lost progress are a fault in 7 of 10 flawed hits (S1) | S |
| A5 | **Less blood** | Built (`expansion-roadmap.md`). A switch that turns blood into ash and wax. CrazyGames asks for PEGI 12 (S2) | S |
| A6 | **Builds for portals** | **Built on 2027-01-02, nothing uploaded**: `portals.md` has the rules, the texts and the steps of the owner. itch.io first, then CrazyGames (over 50 million players a month, S4), where "less blood" (A5) has to be on from the start and small texts larger. Their front page for phones takes 20 MB in all, and the game is not for phones. Their rules forbid links to a version that can be played elsewhere. Poki later if at all: it blocks requests to other servers, and its blog wants every game to work upright (S3) | M |
| A7 | **Help of one's own choice** | Built (`expansion-roadmap.md`). Speed of the game 70 to 100 %, damage taken, potions that drink themselves, aim that leans to the nearest foe. Each on its own, at any time, without losing rewards; not in the daily descent | S |
| A8 | **Practice yard** | A puppet that shows damage per second, by skill and by stat. Players can answer "is this ring better" themselves. Built, see `expansion-roadmap.md` | S |
| A9 | **A page to show** | Film of 40 seconds, ten pictures, a text for the press, made by script from the running game | S |
| A10 | **Counting without spying** | How many start, reach the first undervault, and leave where. Built: sums of each day on the small server, a switch in the settings, and `public/privacy.md` | M |

## 4. A world (stage 2)

The four materials of the art bible give four regions. Each has its own rule in the fight, so that it is more than another floor.

| | Feature | What it is, and why | Size |
|---|---|---|---|
| B1 | **The Chandlers' Ward** (wax) | A quarter that melts. Fire opens walls of wax and leaves ground that slows; frost makes it hard to walk on again. **Begun**: the rule and the first two enemies, with their models and sounds, are in the undervaults, the quarter itself is not (`wax.md`) | L |
| B2 | **The Nailworks** (nails) | Foundries with hammers that fall in time. Who knows the beat lets them strike the enemy | L |
| B3 | **The Undertow** (water) | Halls where the tide comes and goes. At high water one fights on the biers and the pews | L |
| B4 | **The Field of Bells** (bells) | A snowfield where the fallen bells of the abbey lie. Loud skills wake what sleeps beneath | L |
| B5 | **Eight more families** | *Taperlings*: small, many, run together into a big one when they melt (built, `wax.md`). *Bell divers*: safe beneath their bell until it is knocked off. *Coopers*: shut a fallen foe in a barrel and roll it at you. *Ferriers*: pull you along with a wave. *Bellhounds*: hunt the loudest skill. *Ash moths*: eat the light round the hero. *Sextons*: carry the dead to one another. *The Hollow Choir*: sing your own last skill back | M each pair |
| B6 | **Four great enemies** | *The Chandler*, whose arena melts away. *The Nailsmith*, who forges the weapon he strikes with next before your eyes. *The Ferryman*, who fights on a sinking boat. *The Abbess Below*, seen only in the water until the last third | L each |
| B7 | **Twenty with a name** | Elites with a name, one rule of their own and one item only they leave | M |
| B8 | **The Ringers' Rest** | A place with people instead of an anvil at the road: smith, chandler, ferrywoman, a child who counts the bells. It fills up as the hero frees them | L |
| B9 | **A story in three acts** | Who drowned the abbey, and why does the hero hear the bells? In short lines while one walks, never a window that stops the game | M |
| B10 | **The Book of the Drowned** | Every enemy, place and item with a drawing and two sentences, filled by meeting them; what one has beaten is known better and shows its weaknesses | M |
| B11 | **Things on the way** | Twelve small events: a funeral that must not be disturbed, a candle to carry through the draught, a pilgrim behind a locked gate, a ferry that leaves in a minute | M |
| B12 | **Hidden rooms** | A wall that sounds hollow, a key somebody swallowed, a room that stands under water except at low tide | S |
| B13 | **Rooms that fight** | Bells to cut down, candle racks to tip over, sluices to open: for and against both sides | M |
| B14 | **Three kinds of undervault** | Today every one is halls and doors. Also a shaft that leads down in a ring, and one great room with many ways | M |

## 5. Builds (stage 3)

| | Feature | What it is, and why | Size |
|---|---|---|---|
| C1 | **A third vow: the Tallowbound** | Shapes figures of wax that fight for him and burns them down for strength. The first hero who does not strike himself, so he is new where a third swordsman would not be. Others on the list: *the Bellwarden*, shield and the right moment; *the Nailwright*, traps and distance | XL |
| C2 | **Ten skills, six on the bar** | Four more for each vow. Today everybody with the same vow has the same six | L |
| C3 | **Duets** | Each pair of a skill before the change of vow and one after it has an effect. The change in the middle of a fight is there already, and little more than a short bonus: give it depth | M |
| C4 | **Seals of wax** | Pressed into an item, two seals change a skill together: "burns" and "twice" is another thing than "burns" and "from the dead". Found one by one, kept for good | L |
| C5 | **Forty powers** | 11 today. Each has to change what the player does, not only how much. 2 to 3 for every new enemy and region | M |
| C6 | **Heirlooms** | Uniques with a story, a look on the body and a fault: a blade that strikes twice and never heals | M |
| C7 | **A smith without luck** | The player picks the line to change; every item bears a fixed number of changes, and the last one always succeeds. Players of Last Epoch like the budget and hated the dice in it (S5) | M |
| C8 | **Gloves, boots, left hand** | Three more places, seen on the body. Much work on models: `gear-check` has to pass for every pair | L |
| C9 | **Outfits** | Three sets of gear, skills and Litany to change between at the smith; dyes, and the look of one item on another | M |
| C10 | **A build in one line** | A link with skills, Litany and powers, like the line of the daily descent. Opens as "his build beside yours" | S |
| C11 | **What would change** | On every item: damage, life and time to kill with it and without it, reckoned by the simulation and not by a sum of stats | M |
| C12 | **A bot that judges builds** | Each night 200 builds through 20 undervaults; whatever lies 20 % outside is listed. Keeps forty powers in balance without forty people | M |

## 6. The long night (stage 4)

| | Feature | What it is, and why | Size |
|---|---|---|---|
| D1 | **The Map of Bells** | A net of undervaults, each with its rule and its reward in sight. To win one rings its bell and opens its neighbours; a rung bell makes those round it harder and richer. The player chooses where his evening goes | L |
| D2 | **The Long Night** | A run of an hour at most that begins with nothing. After every hall one of three vows for this night only. What stays afterwards is a new vow to be offered, and no strength: more ways to play, not a bigger number (S6) | L |
| D3 | **The descent without a floor** | One undervault below the other, each a little harder, until he falls. His depth is his mark | S |
| D4 | **Tides** | Every eight weeks a rule for the whole world: everything burns longer, the dead stay, bells answer each other. The date is the seed, so no server, and nothing is lost when the tide goes out. What was good stays | M each |
| D5 | **The same hero for all** | Once a week a finished hero, a fixed place and one attempt. Only skill counts | S |
| D6 | **The one you were** | At the bottom stands the hero as he was when he last fell, with his gear and skills, led by the bot. His grave pays what it owes | M |
| D7 | **Second tolls** | Every great enemy again with one new phase, for those who have beaten him without a fall | M each |
| D8 | **Nails in the door** | Eighty deeds, each a nail in the gate of the Rest. Ten of them give a dye or a look | S |
| D9 | **One breath** | A hero with one life, in a list of his own. A mode without trade in Path of Exile, of the same spirit, was chosen by about a tenth of its players (S7): few, so keep it small | S |
| D10 | **Errands** | Three a day from the people of the Rest: a foe, a place, a way to fight. They keep for a week, so nobody is punished for a day off | S |
| D11 | **A tide that is real** | The water in some halls follows the hour. At the low tide of the week a door stands open | S |
| D12 | **A crow** | Fetches gold and ash, and sits on the headstone when he falls | S |

## 7. Others, and every device (stages 5 and 6)

The simulation runs in Node without a picture, and takes neither chance nor time from outside (M: no `Math.random`, no clock in `sim` and `systems`). The same inputs give the same run. That makes four things cheap that are dear elsewhere.

| | Feature | What it is, and why | Size |
|---|---|---|---|
| E1 | **Runs that can be seen again** | Only the inputs are kept, a few kilobytes. Watch a run, change the camera, cut a film | M |
| E2 | **The ghost of a friend** | The line of the daily descent also carries his way: he runs beside you as a shade | M |
| E3 | **A list of times that cannot be forged** | The server plays the inputs again and believes only what it sees. Before that the sine and its like need tables of our own, because browsers round them differently | L, server |
| E4 | **The hero on two devices** | A key that is scanned or typed, no account and no address | M, server |
| E5 | **Touch** | A stick on the left, skills on the right, aim that helps, a HUD of its own, 30 fps. WebGPU is in iOS 26 and in Chrome for Android 12 and later (S8); about 68 % of Poki's players have it (S3) | XL |
| E6 | **On the home screen** | Installed like an app, and playable without a line after the first visit | S |
| E7 | **Camera** | Stop, turn, light, frame, save. Every picture that is shared carries the name | S |
| E8 | **Real sound** | Recorded or generated voices, bells and blows instead of synthesised ones, and a theme for each region. Waits for a key that the owner sets | M |
| E9 | **Two heroes together** | By link and straight from browser to browser, only inputs on the line. Hard, and everything has to know of two heroes: try it with an afternoon's trial before promising it | XL |
| E10 | **A desktop version** | In a shell with its own browser, with achievements and saves of the shop. Others have done it with games from the browser (S9). The owner needs an account there, and the festival of October 2026 had 7,319 demos (S10): only with people who already wait for it | L |
| E11 | **Rooms by players** | An editor from the pieces that exist; a room is a link | L |
| E12 | **More languages** | After A1 mostly a question of who reads them over | S each |

## 8. Order, limits and what to leave out

**The first ten rounds (proposal):** A3, A4, A5, A7 (one each), A1 (three), A2 (three). Then itch.io, and ask twenty people.

**Limits that hold for all of it**

* Everything is our own, and no generated pictures. New names go through `tests/words.test.ts`.
* 60 fps with 40 enemies, no growth of GPU memory, at most 18.5 MB before the title. New regions load after the title, as `vault.glb` does.
* `taste.md` stands: the fight comes first, no slow motion, red-orange is danger only.
* A feature that needs a server is a decision of its own: cost, care, and data of people.
* Saves from today still load after every stage.

**Left out on purpose**

* Fights between players: balance for two games at once.
* Things to buy that make stronger, chests to buy, rewards that are lost for a day away.
* Trade between players: it makes finding things worthless and needs a guard.
* An enemy that climbs in rank because he killed the hero: such a system has been patented in the United States since 2021, reportedly until about 2035 (S11). D6 knows no ranks; still, read the claims before building it.

**Decided by the owner on 2027-01-02**

1. Groups A, B and C are all built, A first.
2. A small server is allowed (A3, A10, later E3 and E4). It keeps no address and no name of anybody.
3. The game earns no money: no shop, no prices, no advertisements.

**Open:** one search found no game called Mourngate. That is no check of trademarks, and before any shop or portal there has to be one.

## 9. Sources

Read on 2027-01-02. What is marked * was read only as the summary of a search.

* S1 [4,490 reviews of 12 small action RPGs](https://www.steampageanalyzer.com/blog/indie-action-rpg-mistakes-steam-reviews). Sorted by a language model, by a firm that sells a checklist; the flawed hits are 10 other games, counted by hand. A hint, no proof.
* S2 CrazyGames, [technical](https://docs.crazygames.com/requirements/technical/) and [gameplay](https://docs.crazygames.com/requirements/gameplay/) requirements
* S3 Poki, [requirements](https://developers.poki.com/guide/requirements-quality) and [games for the browser in 2026](https://poki.com/blog/building-web-browser-games-2026)
* S4 CrazyGames, [getting to the first frame](https://docs.crazygames.com/resources/getting-to-the-first-frame/)
* S5 * Last Epoch, [changes to crafting](https://forum.lastepoch.com/t/crafting-changes-coming-to-eternal-legends-update-0-8-4/45597/1)
* S6 [Progress as variety, not power](https://saschb2b.github.io/game-mechanics/concepts/meta-as-variety-not-power), a private page
* S7 * Path of Exile, [forum](https://th.pathofexile.com/forum/view-thread/2392390); who wrote it and when was not checked
* S8 * [WebGPU in the major browsers](https://web.dev/blog/webgpu-supported-major-browsers)
* S9 * [three.js games on Steam](https://www.summerengine.com/make-great-games/threejs-game-on-steam)
* S10 * [Results of the October festival](https://gamedevreports.substack.com/p/gamediscoverco-results-of-the-october)
* S11 * [Patent of a system of rising enemies](https://www.nme.com/news/warner-bros-successfully-patented-shadow-of-mordor-nemesis-system-2874386)
