# MOURNGATE: deployment

Goal: the game runs at **https://mourngate.alandev.io.vn**, served from the k3s cluster, namespace `indie-game-libraries`, kept in step by Argo CD.

State: **live since 2026-12-25, 17:13.** The last step, the cache rule at Cloudflare, is done since 2026-12-26. The plan was read by three independent reviewers before anything was built, and the owner took the decisions of section 7.

Measured on the live site that day, from one machine without the cache rule (one file arrives at about 1 MB/s, many at once at 4 to 5 MB/s):

| | |
|---|---|
| Workflow, from push to the branch `deploy` | under 4 minutes; 881 tests pass, 13 skipped |
| From `kubectl apply` to a valid certificate | 92 s |
| `check-http.sh` | 407 of 407 files, 49.8 MB as sent, 61 s |
| New visitor, to the title | 7 to 12 s (eight visits), 43 MB; the sounds follow within 2 s of play |
| Memory of the pod, idle | 4 MB of 128 |
| `verify.mjs --url`, WebGPU | 14 of 15. `walk` failed once: 0.47 m in 0.7 s instead of 4 to 5 m, right after the start. That is what one long frame would do, but no frame times were recorded; `walk` notes the longest frame from now on. Not seen again in ten repeats, eight of them live |
| `verify.mjs --url`, WebGL 2 | title, combat and perf pass, 60 fps at 0.85 of 1080p |

Later releases. The owner decided that every finished piece of work goes to `main` through a pull request with green checks, and every merge is a release:

| Release | From merge to page | `check-http.sh` | `verify.mjs --url`, WebGPU |
|---|---|---|---|
| 2: standing bells, a start without a hitch (2026-12-25, 23:16) | 7 minutes | 412 of 412 files, 50.1 MB as sent, 22 s | title, combat, loot, panels, runs: 5 of 5 |
| 3: gear on the body, bells that ask, contracts, a trodden first zone (2026-12-26, 07:14) | 8 minutes | 453 of 453 files, 55.1 MB as sent, 23.5 s | title, combat, boss, loot, panels, runs: 6 of 6 |
| 4: a start of 20 MB instead of 43 (2026-12-26, 11:55) | 9 minutes | 453 of 453 files, 37.5 MB as sent | not noted |
| 5: effects that won a blind vote, the tools for it (2027-01-01, 21:49) | 9 minutes | 453 of 453 files, 37.5 MB as sent | title, combat, boss, loot, panels, runs, perf: 7 of 7 |
| 6: rounds 1 to 10, five things to play and five looks (2027-01-02, 01:13) | 5 minutes | 453 of 453 files, 37.6 MB as sent | title, walk, combat, boss, sets, fallen, runs, daily: 8 of 8 |
| 7: three rooms, An Open Grave, The Last Measure, a shape for every helm and chest (2027-01-02, 04:50) | 6 minutes | 516 of 516 files, 43.0 MB as sent | title, combat, boss, loot, panels, runs, daily, perf: 8 of 8; WebGL 2 title, combat: 2 of 2 |
| 8: rounds 11 to 20, blows from inside the picture and heroes who hold their weapons (2027-01-02, 05:27) | 7 minutes | 516 of 516 files, 43.0 MB as sent | title, walk, combat, boss, loot, panels, runs, daily: 8 of 8; WebGL 2 title, combat: 2 of 2 |
| 9: rounds 21 to 30, keys and buttons of one's own and what the player sees is what counts (2027-01-02, 08:23) | the branch `deploy` after 5 minutes, the page not noted | 516 of 516 files | title, walk, combat, keys, pad, stays: 6 of 6 |
| 10: the lining of the Rimebinder's mantle (2027-01-02, 09:04) | 7 minutes | 516 of 516 files, 43.0 MB as sent | title, walk, combat, loot, panels, runs, perf: 7 of 7 |

The first try of release 3 stopped before the image: a test that needs 29 s on GitHub's machine had a limit of 30 s, passed on the pull request and failed on `main`. The page kept the old version meanwhile. A test that takes long there gets at least three times its measured time.

## 1. What is there already

| Part | State |
|---|---|
| Cluster | k3s 1.37, one amd64 node, about a third of its memory in use |
| Argo CD | project `default`; follows public GitHub repositories without a key |
| Namespace | `indie-game-libraries` holds five games, no quota, no network policy |
| Ingress, certificates | ingress-nginx, class `nginx`; cert-manager, issuer `letsencrypt-prod`, DNS challenge through Cloudflare |
| Name | `mourngate.alandev.io.vn` goes through Cloudflare and reaches the cluster |
| Repository | `nguyenbinhanltv/mourngate`, public |

Three of the five games are delivered the same way, and MOURNGATE follows them:

```
push to main -> Actions: types, tests, assets, build -> image, tried the way the cluster runs it
             -> ghcr.io/nguyenbinhanltv/mourngate:<commit> -> branch deploy -> Argo CD -> pod (nginx) -> Ingress -> Cloudflare
```

## 2. What is special about this game: its size

A first visit loads about 300 files, **51 MB, 39 MB as sent**; 35 of the 39 MB are models. Cloudflare neither caches nor compresses `.glb` by default ([cache](https://developers.cloudflare.com/cache/concepts/default-cache-behavior/), [compression](https://developers.cloudflare.com/speed/optimization/content/compression/)), so every model would come from the cluster for every new player. A 0.4 MB model of another game arrived at 0.2 to 0.45 MB/s (two samples, only a hint). At that speed a first visit takes one and a half to more than three minutes.

Helms and chests come on top, after the title: one file at a time once the first picture is drawn, so they delay nobody. The nine pieces weigh 5.0 MB (4.1 as sent), their 30 pictures for the character panel 0.7, of which only those of worn outfits are fetched; `assets:check` fails above 6 MB for both. Only what the hero wears is waited for, 1.3 MB at most, and nothing for a new save.

Done before the first release:

1. **Names with a hash.** `cantor.glb` becomes `cantor.1a2b3c4d.glb`, computed from the bytes in `dist`. The build puts one table (plain path to hashed name, about 5 KB) into `index.html`, as data: the page is asked for on every visit, so it always has the names of its own release, and a changed sound changes no script. JSON files are never rewritten: every name, also one read from `ground.json` or `audio-manifest.json`, goes through one function `assetUrl(path)`. Without a table (dev server, tests, scripts) it returns the plain path. A path that is not in the table is not requested.
2. **Compressed once, at build time**, for `.js`, `.css`, `.json`, `.glb`; nginx sends the `.gz` files.
3. **The assets of the release before stay in the image**, in a layer of their own. A tab that was open during a release still finds its files.
4. **A cache rule at Cloudflare** for this host and `/assets/`: eligible for cache, edge time "use the origin's header, otherwise bypass", browser time "respect origin"; and Smart Tiered Cache, which applies to the whole zone.

Since release 4 the numbers above are history. A first visit loads 70 files and **20.1 MB as sent** before the title: meshes and clips are packed by the build, the pictures inside the models are smaller, and the great enemies and six weapons (7 MB) follow after the title, before the helms and chests. The largest parts left are the props (6.9 MB), the walls (3.1), the two heroes (3.7) and the ground (1.7). `verify.mjs title` fails above 22 MB, also with `--url`.

## 3. Files added or changed

| File | What it is |
|---|---|
| `Dockerfile`, `.dockerignore` | Stage 1: node 24, `pnpm install --frozen-lockfile`, `pnpm build`, gzip, and a list of the hashed names of this release (`/srv/own-assets.txt`, not served). Stage 2 takes from the release before what is on its list and not in the new build, so nothing is handed on twice; the build argument `PREVIOUS` names that image and is empty the first time. Stage 3: `nginx-unprivileged`, uid 101, port 8080, the site in `/srv/www`. 108 MB to pull, plus what changed since the release before. |
| `deploy/nginx.conf` | The whole configuration, because `worker_shutdown_timeout` has no place in a part of it. `/healthz`. Names that match `.<8 hex digits>.ext`, and Vite's own, are `public, max-age=31536000, immutable`; `manifest.json` and `licenses.md` are `no-cache`, the page is `no-cache, no-transform`. Every 404 is `no-store`, or Cloudflare keeps it for three minutes. Types for `glb`, `ogg`, `webp`, and `text/plain; charset=utf-8` for `licenses.md`, which the settings link to. Only GET and HEAD, no body above 1 KB. |
| `k8s/{deployment,service,ingress,kustomization}.yaml` | One replica, the new pod before the old one stops. `terminationGracePeriodSeconds: 120`: 5 s until the ingress has dropped the pod, then nginx has 110 s to end the running downloads (one of 99 s survived a stop). While both pods get requests, the ingress asks the other one for a file that the first does not have (`proxy-next-upstream` with `http_404`). Read-only root, no capabilities, no service account token; requests 10m CPU and 32 Mi, limit 128 Mi (20 downloads of the largest model at once peaked at 56 MB) |
| `deploy/argocd-application.yaml` | Application `mourngate`, branch `deploy`, automated with prune and self-heal |
| `.github/workflows/release.yml` | Actions pinned by commit. The release job runs only for `refs/heads/main`. `PREVIOUS` is the last image on the branch `deploy` that is not of the same commit; if GHCR no longer has it, the release goes on without it and says so. The image that was tried is the one that is pushed, not a second build. A commit that is released twice leaves the branch as it is. The tests run one file at a time, so that none runs out of time because of its neighbours; the 200-dungeon test counts processor time and has a limit of two minutes. `sim-perf.test.ts` measures time itself, so it runs in a step of its own that cannot stop a release. `slot.test.ts` is left out: it checks the job queue of a developer's desktop. `cantor-trace.test.ts` skips itself on Linux: it compares the exact bits of doubles recorded on a Mac, and Math gives other last bits there. |
| `scripts/check-http.sh` | Health, page, headers, two missing files, and every file of the table in `index.html` by its hashed name, with its size, compression and cache header; four at a time, 180 s per file. The sizes come from `dist/` if the server has that same build, otherwise from the server's `manifest.json`; the last lines say which. |
| `scripts/verify.mjs --url <address>` | The browser checks against a container or the live site |
| `licenses.md` in the build, `LICENSE`, `NOTICE` | Vite writes the texts for three, react, react-dom and scheduler (`build.license`). `LICENSE`: Apache 2.0 for the source code. `NOTICE`: all rights reserved for models, pictures, sounds and texts. |

Security policy: `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' blob:; frame-ancestors 'self' https://alandev.io.vn; base-uri 'none'`. Today's build needs no more. Compressed meshes will need `'wasm-unsafe-eval'` in the same release.

## 4. Before strangers play it

All of this is built (2026-12-25), apart from the last point; "today" means before that.

* **Words that belong to the reference game** and are visible to players. Must change: Waller, Vulnerable, Overpower, Temper and Tempering, Item Power, Ice Armour, Permafrost, Sanctuary. Ordinary words, the owner decides: Hoarfrost, Glyph. A test reads all visible texts and fails on them.
* **A failed download must not look like a broken game.** Today one failed request replaces a hero or the whole building kit by block figures, without a message or a second try. A model is asked for three times; then the loading screen says so and offers to try again.
* **A lost graphics device** (sleep, driver reset, too little memory) stops the picture without a word. Save, say so, offer to reload.
* **Phones** download everything and then show a game that cannot be played by touch. Say what is needed before the download, with a button to load it anyway. The message for browsers without WebGPU and WebGL 2 exists.
* **Debug tools:** F3 opens them for everybody. They load only with `?debug=1`, `?test=1` or `?vfx=<id>`; these stay, because the checks need them, and they touch only the visitor's own save.
* Saves live in the browser under this address, so the name is final from the first release on.
* MOURNGATE has not been checked against existing games and trademarks.

## 5. Steps

| # | Step | Who | Done when |
|---|---|---|---|
| 0 | Decide section 7 | **you** | done on 2026-12-25 |
| 1 | Clean the history once, before the first push. Every commit gets the GitHub noreply address of the account as author and committer. The old folder name, which names the reference game (`docs/reference-breakdown.md`), and the name of a private repository, which older versions of this file have, go from every commit. Rewrites every commit, so only while no background group runs, and with a copy of the old history kept on this machine. | Claude | the log has only the noreply address, and a search through all commits finds neither name (**done**) |
| 2 | Sections 2 to 4 | Claude, on this machine only | tests pass; the image runs read-only; the browser checks pass against the container, on WebGPU and WebGL 2, with no stand-in in use (**done**) |
| 3 | Tests on Linux, once more after the last merge and with the files left out that `release.yml` leaves out: `docker run --init`, Debian image with `procps`, a fresh clone inside the container (a folder shared by macOS would hide a wrong `A.glb`) | Claude | same result as here (**done**) |
| 4 | Create `nguyenbinhanltv/mourngate` on GitHub, public and empty | Claude | the page of the repository opens without a login (**done**) |
| | Push `main` | **you** | Actions is green, the branch `deploy` exists (**done; again for every release**) |
| 5 | Make the package public on GHCR if it is not (cannot be undone) | **you** | the image can be pulled without a login (**it was public from the start**) |
| 6 | `kubectl --context alandev apply -f deploy/argocd-application.yaml`, once | Claude | `Synced`, `Healthy`, certificate ready (**done**) |
| 7 | Cache rule and Smart Tiered Cache. In the rule, browser time "respect origin": `manifest.json` lies below `/assets/` too, and Cloudflare must not write a time of its own over its `no-cache` | **you** | a second request for a model says `cf-cache-status: HIT` (**done on 2026-12-26**) |
| 8 | Check the live site | Claude | `check-http.sh` and `verify.mjs --url` pass; the time of a first visit is written down (**done, see the top**) |

The improvement loop goes on committing locally. Pushing `main` is blocked for Claude by the settings; pushing `deploy` or starting the workflow by hand is not, so Claude does neither without a yes.

## 6. Going back

From the second release on:

```bash
git fetch origin deploy && git worktree add ../mourngate-deploy -B deploy origin/deploy && cd ../mourngate-deploy && git revert --no-edit HEAD && git push origin deploy
```

Argo CD puts the old image back within about three minutes. Repair `main` before the next push, or the bad version returns. After the very first release there is nothing to go back to; then take the game off the net:

```bash
kubectl --context alandev -n argocd patch application mourngate --type merge -p '{"metadata":{"finalizers":["resources-finalizer.argocd.argoproj.io"]}}'
```

```bash
kubectl --context alandev -n argocd delete application mourngate
```

Without the finalizer the game would go on running, unmanaged. `argocd app delete` is no replacement: it talks to the server it was last logged in to, which may be another one.

## 7. Decided on 2026-12-25

* **Repository:** public, like the other five games, and the image too. Everybody sees the code, the history and `docs/reference/`, which measures another company's game. This cannot be taken back, so step 1 comes before the first push.
* **Account:** everything goes up as `nguyenbinhanltv`.
* **Who:** Claude creates the repository and registers the application with Argo CD; the owner pushes `main`.
* **Terms for our own work:** Apache 2.0 for the source code. All rights reserved for models, pictures, sounds and texts, because Apache 2.0 for the whole repository would give them away as well.

**Good to know: Cloudflare's terms.** The free plan [reserves the right to limit](https://www.cloudflare.com/service-specific-terms-application-services/) sites that serve mostly large files, and a limit would touch the other sites of the account too. Fine for a small audience; with many players, move `/assets/` to object storage.
