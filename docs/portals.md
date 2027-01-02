# MOURNGATE on portals

A copy of the game can stand on the page of somebody else, where people already look for games. This page says what the portals ask for, how a copy is made and checked, and what the owner does by hand. itch.io comes first, then CrazyGames.

State: **both copies are built and checked on one machine. Nothing is uploaded, and no account is made.**

## 1. Make and check a copy

```bash
node scripts/portal.mjs itch          # dist-itch/ and dist-itch.zip
node scripts/portal-frame.mjs itch    # plays it in a frame, pictures in artifacts/portal
node scripts/portal.mjs crazygames
node scripts/portal-frame.mjs crazygames
```

`portal.mjs` builds from the same source as the site. It writes no zip when one of the rules below is broken (`scripts/portal-rules.mjs`): number and size of the files, every address relative and leading to a file with exactly that name, no address of our own site.

`portal-frame.mjs` puts the copy into a folder of a server, and a page of another site with a frame around it. It plays there four times: with WebGPU, with WebGL 2, with a storage that is blocked, and in a narrow frame (sandbox, no gamepad, no full screen, no WebGPU). It fails on an error in the console, on a request outside the folder, when a key or the wheel moves the page around the game, also under a message, when a held key outlives the focus, when a click does not bring the keys back, and when the save is gone after a reload. One line of Chromium is let through: in a sandbox it reports that the title asked for the focus before the first click.

What differs from the site (`src/game/core/portal.ts`):

| | Site | itch.io | CrazyGames |
|---|---|---|---|
| Addresses | from the root | relative | relative |
| The line for a friend | ends with a link | no link: the address of a frame leads nowhere | no link |
| Licences | `licenses.md` | `licenses.txt`, which every server shows | the same |
| Tell the ringer, counting of visits, the link to the privacy page | yes | none: our small server answers our own page only | none |
| Blood at the first start | on | on | off |
| Switch for the full screen in the settings | yes | yes | no: they have a button of their own and forbid a second one |
| Models | plain | plain, their servers compress them | compressed in the file, because every byte counts |

Everywhere, also on our own site: the title says so when the browser saves nothing, keys and wheel stay in the frame, and a browser that refuses gamepads is no error.

| Measured on 2027-01-02 | itch.io | CrazyGames |
|---|---|---|
| Files | 571 | 571 |
| Everything | 59.4 MB | 46.2 MB |
| Zip | 44.3 MB | 44.3 MB |
| Sent before the title | 17.7 MB | 17.7 MB |

## 2. itch.io

Read on 2027-01-02: [HTML5 games](https://itch.io/docs/creators/html5), [first steps](https://itch.io/docs/creators/getting-started), [getting indexed](https://itch.io/docs/creators/getting-indexed), [quality guidelines](https://itch.io/docs/creators/quality-guidelines), [design](https://itch.io/docs/creators/design).

| They ask for | We have |
|---|---|
| One zip with `index.html` at its root | yes |
| At most 1,000 files, 500 MB in all, 200 MB for one file | 571, 59.4 MB, 9.5 MB for the largest (`props.glb`) |
| Names in UTF-8, at most 240 characters, large and small letters count | checked |
| Relative addresses only | checked |
| Nothing that needs SharedArrayBuffer | not used; leave that switch off |

Their frame has no sandbox and allows gamepad, sound and full screen (read from six pages of games on the same day). Saves live in the browser under the address of their server. A browser that blocks the storage of frames, or a private window, keeps none, and then the title says so. Others may throw it away after some days: nobody can see that beforehand.

### The steps of the owner

The forms of both portals open only for an account, so nobody has seen them for this page. The names of their switches come from the pages above and may read a little differently.

1. **The name first.** One search found no other game called Mourngate. That is no check of trademarks; do one before the page is public.
2. Make the account at itch.io and turn on the second factor. Nobody else should know the password, and nobody else needs it.
3. Run the first two commands of section 1. Both have to end without `FAIL`.
4. Dashboard, **Create new project**.
5. Title `Mourngate`. Project address: `mourngate`. Short description: section 4.
6. Classification **Games**, kind of project **HTML**, release status **In development**.
7. Pricing: **No payments**. The game earns no money (decided on 2027-01-02).
8. Uploads: `dist-itch.zip`, then tick **This file will be played in the browser**.
9. Embed options: **Embed in page**, viewport **1280 x 720**. Leave "automatically start on page load" off, so that nobody loads 18 MB unasked and the first click gives the game its sound.
10. Frame options: **Fullscreen button** on. **Mobile friendly** off: the game needs a mouse and keys, or a gamepad. **Enable scrollbars** off. **SharedArrayBuffer support** off.
11. Description, controls and tags: section 4. Genre **Role Playing**.
12. The question about generative AI: answer it truthfully. Code, texts and the scripts that build models, pictures and sounds were written together with an AI, and the history of the repository says so in every commit. No picture, model or sound comes out of a generator for pictures, models or sounds.
13. Cover and pictures: section 5.
14. Save. The page is private at first. Open it, start the game, walk, open the settings, try the full screen, reload, and see that the hero is still there. Once in Chrome, once in Firefox, once in Safari: the scripts check only Chromium. The engine of Safari has played the itch.io copy once in such a frame, on WebGL 2, with its keys and its save; some of its versions cannot read our sounds (Ogg), and then the game makes simpler ones itself. Nobody has tried Firefox.
15. Visibility **Public**. The first project of an account waits for a review before it is found in the search, a few working days.

A new version: build and check again, upload the new zip, tick the browser switch on it, delete the old one. Saves stay as long as the project stays the same.

## 3. CrazyGames

Read on 2027-01-02: [requirements](https://docs.crazygames.com/requirements/intro/), [technical](https://docs.crazygames.com/requirements/technical/), [gameplay](https://docs.crazygames.com/requirements/gameplay/), [quality](https://docs.crazygames.com/requirements/quality/), [advertisements](https://docs.crazygames.com/requirements/ads/), [covers](https://docs.crazygames.com/requirements/game-covers/), [SDK](https://docs.crazygames.com/sdk/intro/), [basic launch](https://docs.crazygames.com/resources/basic-launch-metrics/).

A game begins with a **basic launch**: at least 7 days, until 500 people have played it, 21 days at most. It needs no SDK and shows no advertisements. Their numbers decide whether a **full launch** follows.

| A basic launch asks for | We have |
|---|---|
| At most 50 MB before the start. Without their SDK everything counts, not only what is loaded first | 46.2 MB. Little room: less than 4 MB for everything that comes |
| 20 MB for the front page of phones | no, and the game is not for phones |
| At most 1,500 files, relative addresses | 571, checked |
| Chrome and Edge | Chromium is checked |
| Text in English | yes |
| PEGI 12 | No blood from the start in this copy (`MILD` in `core/portal.ts`). The player can switch it on in the settings. Whether they accept that, their review says |
| No link to a version that is played elsewhere | none, checked. Our page at GitHub names the site, so a link there is forbidden too |
| No full-screen button of our own | none |
| No login of our own, no advertisements of others | none |
| Text of at least 11 px, measured in a frame of 800 x 450 | **not yet.** All sizes follow the height of the window: at 800 x 450 everything but the titles has 7 to 10 px, at 907 x 510 8 to 11, and only from 1216 x 684 on nearly everything has 11 or more. It needs a layout of its own for small frames, not one larger number |

The last line is asked of a basic launch already, so **this copy is not ready to be sent in.**

Their frames: 907x510, 1077x606, 1216x684 and 821x462 on a page, 800x450 for the smallest; 1280x720, 1366x768, 1536x864 and 1920x1080 over the whole screen.

**What a full launch would need**, and nothing of it is built:

* Their SDK (`https://sdk.crazygames.com/crazygames-sdk-v3.js`), started before the game. It is a script from another server, so the rule "nothing from outside the folder" of our check would need an exception.
* `gameplayStart` when a fight begins, `gameplayStop` for panels, the title and death; the setting `muteAudio` of their page obeyed.
* Saves in their data module, so that a hero follows his player to another computer. It works like the storage of a browser, with 1 MB for everything. `createSaveStore` in `systems/save.ts` takes any store of that kind.
* A new player stands in the game after one click at most. Today that is so: **Enter Mourngate**.
* Advertisements only through their SDK. Their pages do not say whether a game may have none. **Ask them before the SDK is built in:** the owner decided that the game shows no advertisements.

### The steps of the owner

1. The name, as above.
2. Wait for what the table calls "not yet": texts for small frames.
3. Make the account at developer.crazygames.com. Read the contract; the FAQ says that it is not exclusive.
4. Build and check with the last two commands of section 1.
5. Submit `dist-crazygames.zip` as an HTML5 game. No SDK, no progress saved on their side ("Progress Save": in the browser), landscape, desktop only.
6. Texts from section 4, covers and film from section 5.
7. Play it in their preview: start, sound, keys, full screen with their button, reload.

## 4. Texts to paste

**Short line**

> A dark-gothic action RPG in your browser. The bells are not for the dead.

**Long description**

> The bells of Mourngate ring by themselves, and what lies under the town answers them.
>
> Go down with the Penitent, who walks into the crowd with a greatsword, chains and holy ground, or with the Rimebinder, who freezes the dead where they stand and breaks them from afar. Every heavy blow of an enemy is announced on the ground before it lands. Read it, step out of it, and strike back with full force.
>
> - Two heroes with six skills each, a skill tree and a board of verses
> - A road to follow, halls that are never the same twice, a trial of the great enemies, and a vigil that ends when you do
> - A daily descent: the same halls for everyone until midnight
> - Weapons, helms and armour that show on the body, sets that change a skill, and powers that can be taken from one item and set into another
> - Six difficulties
> - Settings for shake, flashes, warning colours and the size of the numbers; every key and button can be changed
>
> Nothing to install, no account, nothing to buy. The first load is about 18 MB. A current browser with WebGPU or WebGL 2, a mouse and keys or a gamepad. Your hero is saved in your browser.

**Controls**

> Move: W A S D. Aim: mouse. Basic and core skill: left and right button. Skills: Q, E, R. Change stance: X. Evade: Space. Potion: F. Talk, open, take: G. Names of loot: hold Alt. Character C, skills K, litany P, map M, all controls H, pause Esc. A gamepad works too.

On itch.io, in the description, one line more, because a player who blocks storage should read it before he plays:

> If your browser blocks storage in frames, your hero is not kept. The title tells you so.

**Tags for itch.io** (ten at most, the suggested spelling where there is one): `action-rpg`, `hack-and-slash`, `isometric`, `gothic`, `dark-fantasy`, `loot`, `dungeon-crawler`, `3d`, `singleplayer`, `gamepad`

**CrazyGames:** category Action or Adventure; tags `RPG`, `3D`, `Fighting`, `Dungeon`, `Dark`. Look at their list while you fill in the form: it was not read.

## 5. Pictures and film that are wanted

None of them is made yet. Everything has to come from the running game: no generated pictures.

| For | Size | |
|---|---|---|
| itch.io, cover | 630x500 (315x250 at least, the same shape) | the only picture in lists and in the search; without it the page is not listed |
| itch.io, pictures | any, 1920x1080 is right | 3 to 5: a fight, a great enemy, the character panel, the title |
| itch.io, film | a link to a video page | not asked for |
| CrazyGames, covers | 1920x1080, 800x1200 and 800x800, all three | the title is the only text; no frame, no logo |
| CrazyGames, film | 1920x1080, and upright in the shape 2:3; 15 to 20 s, 50 MB at most | no sound, no black bars, no cursor, no text that advertises |
