# MOURNGATE

A dark-gothic isometric action RPG that runs in the browser. Vite, strict TypeScript, Three.js `WebGPURenderer` (WebGL 2 where WebGPU is missing), React for the panels.

```bash
pnpm install
pnpm dev          # http://localhost:5188
pnpm build && pnpm preview
```

`?debug=1` opens the debug tools (spawners, slow motion, free camera, hitboxes, nav grid, GPU memory, leak test), and F3 then hides and shows them. They load only with `?debug=1`, `?test=1` (for the browser checks) or `?vfx=<id>` (one effect in a loop); without one of these F3 does nothing. `?debug=1&foe=wright` or `&foe=cantor` starts in front of that great enemy. `?gl=1` forces WebGL 2.

## Controls

| | Mouse and keyboard | Gamepad |
|---|---|---|
| Move | WASD, or hold the left button (switch in the settings) | left stick |
| Basic, core skill | left, right button | A, X |
| Tactical, defensive, ultimate | Q, E, R | LB, B, Y |
| Change stance, evade, potion | X, Space, F | LT, RB, D-pad up |
| Talk, open, pick up | G or click | D-pad down |
| Character, skills, Litany, map | C, K, P, M | D-pad right, left, -, Back |

## Where things are

| Folder | |
|---|---|
| `src/contracts` | formats of assets, levels and effects; the only thing the art pipeline and the game share |
| `src/game/sim` | the whole fight as plain arrays, 60 steps per second, no three.js and no DOM; runs in Node |
| `src/game/systems` | items, skill trees, the Litany board, crafting, tiers, saves, level builders |
| `src/game/render`, `vfx`, `audio`, `ui` | read the simulation and its events, never write to it |
| `src/game/game.ts` | wires all of it together and implements the commands of the panels |
| `tools/blender` | scripts that build every model; `docs/blender-export-spec.md` lists sizes, sockets and budgets |

`docs/architecture.md` has the rules, `docs/reference-manifest.json` the measured targets, `docs/expansion-roadmap.md` what has been added beyond them.

## Files of a build

`pnpm build` names every file of `public/assets` after its contents (`cantor.glb` becomes `cantor.1a2b3c4d.glb`), so a server may let browsers keep all of `dist/assets` for good, except `manifest.json`. The table of names is in `index.html`, which must be asked for on every visit. In the code an address below `assets/` comes from `assetUrl()` in `src/game/core/asset-url.ts` and from nowhere else. `dist/licenses.md` has the licences of the libraries.

## Checks

```bash
pnpm typecheck
pnpm test
pnpm build && pnpm verify    # plays the game in headless Chromium, writes screenshots to artifacts/verify
pnpm verify --url http://localhost:8080    # the same against a container or the live site
```

## Sound

`pnpm audio` synthesises every sound offline. `pnpm audio:elevenlabs` replaces them with generated ones; it needs `ELEVENLABS_API_KEY` in `.env` and runs on a developer's machine only. The game never calls the service.
