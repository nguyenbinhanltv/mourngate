# MOURNGATE

A dark-gothic isometric action RPG that runs in the browser. Play it at **https://mourngate.alandev.io.vn**. Vite, strict TypeScript, Three.js `WebGPURenderer` (WebGL 2 where WebGPU is missing), React for the panels.

```bash
pnpm install
pnpm dev          # http://localhost:5188
pnpm build && pnpm preview
```

`?debug=1` opens the debug tools (spawners, slow motion, free camera, hitboxes, nav grid, GPU memory, leak test), and F3 then hides and shows them. They load only with `?debug=1`, `?test=1` (for the browser checks) or `?vfx=<id>` (one effect in a loop); without one of these F3 does nothing. `?debug=1&foe=wright` or `&foe=cantor` starts in front of that great enemy. With these tools the hero has all his skills; `&strength=193` shows one who has just woken without them, `&strength=own` the one of the save. `?gl=1` forces WebGL 2.

## Controls

| | Mouse and keyboard | Gamepad |
|---|---|---|
| Move | WASD, or hold the left button (switch in the settings) | left stick |
| Basic, core skill | left, right button | A, X |
| Tactical, defensive, ultimate | Q, E, R | LB, B, Y |
| Change stance, evade, potion | X, Space, F | LT, RB, D-pad up |
| Talk, open, pick up | G or click | D-pad down |
| Names of loot | hold Alt | hold RT |
| Character, skills, Litany, map | C, K, P, M | D-pad right, left, -, Back |

Every key can be changed on the page Controls in the game (H). So can the five buttons of the mouse (left, right, the wheel and the two under the thumb), and every button of the gamepad, except Start.

The table has the names of an Xbox gamepad. In the game the buttons have the names and signs of the gamepad that is plugged in (Xbox, PlayStation or Nintendo), as the browser tells it; Settings can set it by hand. What counts is the place of a button: the lowest of the four strikes on every gamepad.

## Where things are

| Folder | |
|---|---|
| `src/contracts` | formats of assets, levels and effects; the only thing the art pipeline and the game share |
| `src/game/sim` | the whole fight as plain arrays, 60 steps per second, no three.js and no DOM; runs in Node |
| `src/game/systems` | items, skill trees, the Litany board, crafting, tiers, saves, level builders |
| `src/game/render`, `vfx`, `audio`, `ui` | read the simulation and its events, never write to it |
| `src/game/game.ts` | wires all of it together and implements the commands of the panels |
| `server` | the small server that takes messages and counts of players; [`docs/deployment.md`](docs/deployment.md), section 8 |
| `tools/blender` | scripts that build every model; `docs/blender-export-spec.md` lists sizes, sockets and budgets |

`docs/architecture.md` has the rules, `docs/reference-manifest.json` the measured targets, `docs/expansion-roadmap.md` what has been added beyond them.

## Files of a build

`pnpm build` names every file of `public/assets` after its contents (`cantor.glb` becomes `cantor.1a2b3c4d.glb`), so a server may let browsers keep all of `dist/assets` for good, except `manifest.json`. The table of names is in `index.html`, which must be asked for on every visit. It also packs the models (`scripts/pack-glb.ts`), which makes meshes and clips smaller for an eighth of a millimetre of accuracy; the files in `public/assets` stay plain GLB. In the code an address below `assets/` comes from `assetUrl()` in `src/game/core/asset-url.ts` and from nowhere else. `dist/licenses.md` has the licences of the libraries and of the font.

## Checks

```bash
pnpm typecheck
pnpm test
pnpm build && pnpm verify    # plays the game in headless Chromium, writes screenshots to artifacts/verify
pnpm verify --url http://localhost:8080    # the same against a container or the live site
```

## Portals

`node scripts/portal.mjs itch` or `crazygames` makes a copy for the page of a portal and its zip, and `node scripts/portal-frame.mjs <portal>` plays it in a frame as it stands there. [`docs/portals.md`](docs/portals.md) has their rules and the steps of the owner.

## Release

A push to `main` runs [`release.yml`](.github/workflows/release.yml): types, tests, assets and build; then the image, tried the way the cluster runs it, published as `ghcr.io/nguyenbinhanltv/mourngate:<commit>`, and beside it the small server for messages and counts as `<commit>-server`; then the branch `deploy` gets the manifest rendered from `k8s/`, and Argo CD puts it into the cluster. The image also carries the assets of the release before, for tabs that are still open.

To try the image here, without publishing anything:

```bash
docker build -t mourngate-local .
docker run --rm -d --name mourngate -p 8080:8080 --read-only --tmpfs /tmp --user 101:101 --cap-drop ALL --security-opt no-new-privileges --memory 128m mourngate-local
bash scripts/check-http.sh http://localhost:8080    # headers, and every file with its size
pnpm verify --url http://localhost:8080
docker stop mourngate
```

Going back to an earlier release, and how the cluster is set up: [`docs/deployment.md`](docs/deployment.md), section 6.

## Sound

`pnpm audio` synthesises every sound offline. `pnpm audio:elevenlabs` replaces them with generated ones; it needs `ELEVENLABS_API_KEY` in `.env` and runs on a developer's machine only. The game never calls the service.

## Licence

The source code is under the [Apache License 2.0](LICENSE). The models, pictures, sounds and texts of the game are not: all rights reserved. The font of the Vietnamese version is a part of Vollkorn, under the SIL Open Font License. [`NOTICE`](NOTICE) has the terms of all three.
