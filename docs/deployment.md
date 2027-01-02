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
| 11 and 12: the mantle of the Rimebinder lies under the cloak, new pictures of the heroes in the character panel (2027-01-02, 09:50) | 8 minutes | 516 of 516 files, 43.0 MB as sent | 7 of 7, then 5 of 5 |
| 13: a hero in a file, help of one's own choice, less blood, the practice yard, copies for portals, and the small server for the first time (2027-01-02, 12:54) | 8 minutes | 518 of 518 files, 43.2 MB as sent | title, combat, yard, file, panels, runs, daily: 7 of 7. Of the server: its volume is bound, strangers get 403, nonsense 400, 200 kB 413; a message sent from outside is read with the owner's command; a visit in a usual browser is counted |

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

Beside the site runs a small server for messages and counts, out of the same package: section 8.

## 2. What is special about this game: its size

A first visit loads about 300 files, **51 MB, 39 MB as sent**; 35 of the 39 MB are models. Cloudflare neither caches nor compresses `.glb` by default ([cache](https://developers.cloudflare.com/cache/concepts/default-cache-behavior/), [compression](https://developers.cloudflare.com/speed/optimization/content/compression/)), so every model would come from the cluster for every new player. A 0.4 MB model of another game arrived at 0.2 to 0.45 MB/s (two samples, only a hint). At that speed a first visit takes one and a half to more than three minutes.

Helms and chests come on top, after the title: one file at a time once the first picture is drawn, so they delay nobody. The nine pieces weigh 5.0 MB (4.1 as sent), their 30 pictures for the character panel 0.7, of which only those of worn outfits are fetched; `assets:check` fails above 6 MB for both. Only what the hero wears is waited for, 1.3 MB at most, and nothing for a new save.

Done before the first release:

1. **Names with a hash.** `cantor.glb` becomes `cantor.1a2b3c4d.glb`, computed from the bytes in `dist`. The build puts one table (plain path to hashed name, about 5 KB) into `index.html`, as data: the page is asked for on every visit, so it always has the names of its own release, and a changed sound changes no script. JSON files are never rewritten: every name, also one read from `ground.json` or `audio-manifest.json`, goes through one function `assetUrl(path)`. Without a table (dev server, tests, scripts) it returns the plain path. A path that is not in the table is not requested.
2. **Compressed once, at build time**, for `.js`, `.css`, `.json`, `.glb`; nginx sends the `.gz` files.
3. **The assets of the release before stay in the image**, in a layer of their own. A tab that was open during a release still finds its files.
4. **A cache rule at Cloudflare** for this host and `/assets/`: eligible for cache, edge time "use the origin's header, otherwise bypass", browser time "respect origin"; and Smart Tiered Cache, which applies to the whole zone.

Since release 4 the numbers above are history. A first visit loads 64 files and **17.7 MB as sent** before the title: meshes and clips are packed by the build, the pictures inside the models are smaller, and every enemy but the husk (2.5 MB of common ones, then the great ones) and six weapons follow after the title, before the helms and chests. The largest parts left are the props (6.9 MB), the walls (3.1), the two heroes (3.7) and the ground (1.7). `verify.mjs title` fails above 18.5 MB, also with `--url`, and `verify.mjs slow` holds back a model and looks that the game waits for it.

## 3. Files added or changed

| File | What it is |
|---|---|
| `Dockerfile`, `.dockerignore` | Stage 1: node 24, `pnpm install --frozen-lockfile`, `pnpm build`, gzip, and a list of the hashed names of this release (`/srv/own-assets.txt`, not served). Stage 2 takes from the release before what is on its list and not in the new build, so nothing is handed on twice; the build argument `PREVIOUS` names that image and is empty the first time. Stage 3: `nginx-unprivileged`, uid 101, port 8080, the site in `/srv/www`. 108 MB to pull, plus what changed since the release before. |
| `deploy/nginx.conf` | The whole configuration, because `worker_shutdown_timeout` has no place in a part of it. `/healthz`. Names that match `.<8 hex digits>.ext`, and Vite's own, are `public, max-age=31536000, immutable`; `manifest.json`, `licenses.md` and `privacy.md` are `no-cache`, the page is `no-cache, no-transform`. Every 404 is `no-store`, or Cloudflare keeps it for three minutes. Types for `glb`, `ogg`, `webp`, `woff2`, and `text/plain; charset=utf-8` for `licenses.md` and `privacy.md`, which the settings link to, and for the licence of the font. Only GET and HEAD, no body above 1 KB. |
| `k8s/{deployment,service,ingress,kustomization}.yaml` | One replica, the new pod before the old one stops. `terminationGracePeriodSeconds: 120`: 5 s until the ingress has dropped the pod, then nginx has 110 s to end the running downloads (one of 99 s survived a stop). While both pods get requests, the ingress asks the other one for a file that the first does not have (`proxy-next-upstream` with `http_404`). Read-only root, no capabilities, no service account token; requests 10m CPU and 32 Mi, limit 128 Mi (20 downloads of the largest model at once peaked at 56 MB) |
| `k8s/server.yaml`, `server/Dockerfile` | The small server: section 8 |
| `deploy/argocd-application.yaml` | Application `mourngate`, branch `deploy`, automated with prune and self-heal |
| `.github/workflows/release.yml` | Actions pinned by commit. The release job runs only for `refs/heads/main`. `PREVIOUS` is the last image on the branch `deploy` that is not of the same commit; if GHCR no longer has it, the release goes on without it and says so. Two images are built, the site and the small server (tag `<commit>-server`); the release before is looked up by the image of the site. The images that were tried are the ones that are pushed, not a second build; `tests/release.test.ts` runs the two `sed` commands. A commit that is released twice leaves the branch as it is. The tests run one file at a time, so that none runs out of time because of its neighbours; the 200-dungeon test counts processor time and has a limit of two minutes. `sim-perf.test.ts` measures time itself, so it runs in a step of its own that cannot stop a release. `slot.test.ts` is left out: it checks the job queue of a developer's desktop. `cantor-trace.test.ts` skips itself on Linux: it compares the exact bits of doubles recorded on a Mac, and Math gives other last bits there. |
| `scripts/check-http.sh` | Health, page, headers, two missing files, and every file of the table in `index.html` by its hashed name, with its size, compression and cache header; four at a time, 180 s per file. The sizes come from `dist/` if the server has that same build, otherwise from the server's `manifest.json`; the last lines say which. Where there is the small server it has to say that it is well; where `/api` answers 404 there is none, and that is no fault. |
| `scripts/check-server.sh <image>` | The small server alone: a message and a count go in, strangers are turned away, and both outlive the container |
| `scripts/verify.mjs --url <address>` | The browser checks against a container or the live site |
| `licenses.md` in the build, `LICENSE`, `NOTICE` | Vite writes the texts for three, react, react-dom and scheduler (`build.license`), and `vite.config.ts` adds that of the font. `LICENSE`: Apache 2.0 for the source code. `NOTICE`: all rights reserved for models, pictures, sounds and texts; the font of the Vietnamese version is under the SIL Open Font License. |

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

## 8. The small server

The owner allowed it on 2027-01-02. It takes two things from a page of the game, a message of a player (`POST /api/word`) and counts (`POST /api/count`), and says at `GET /api/healthz` whether it is well. Nothing else answers, and nothing it keeps can be read from outside. The game does not need it: without it a message cannot be sent, which the page says, and nobody is counted.

| | |
|---|---|
| Code | `server/`: Node 24 with `node:http` and `node:sqlite`, nothing installed, TypeScript as it is. `src/contracts/server.ts` is the list of everything that may be sent, and the page reads the same list |
| Image | `ghcr.io/nguyenbinhanltv/mourngate:<commit>-server`. The same package as the site, because a new package would be private at first |
| In the cluster | `k8s/server.yaml`: one pod, a volume of 1 Gi (`longhorn`), an Ingress of its own for `/api` on the same host, and a network policy that lets the pod open no connection at all |

**Reading what came**

```bash
kubectl --context alandev -n indie-game-libraries exec deploy/mourngate-server -- node server/read.ts words --since 7d
```

```bash
kubectl --context alandev -n indie-game-libraries exec deploy/mourngate-server -- node server/read.ts counts --since 30d --by build
```

Without `--since` they show everything, however much it is: the command holds only a few messages at a time, because it shares the 128 MB of the pod with the service. `--by day` and `--by build` give each day or release a column. The days are those of UTC.

**What is kept**

* Of a message: the day, one of three kinds, the words, and the facts the player saw and left switched on. Deleted after 180 days, overwritten in the file.
* Of the counts: one sum for each day, release, step and value. No row belongs to a visit, so nobody can tell which steps were made by the same person.
* No address, no name, no browser, no cookie, no identifier, and no time but the day. The log has a line when the service starts and stops, and at most one a minute when it could not answer.
* The servers in front see an address, or they could not answer, and their logs of the site itself hold it; `public/privacy.md` says so. The log of the ingress is switched off for `/api`, so that the time of a message cannot be looked up there; only when somebody runs into its request limit may its error log name him. Cloudflare has logs of its own.

**What it refuses**

| | Limit |
|---|---|
| Size | 8 KB, by the announced length and again while reading |
| Time | 5 s for the head, 10 s for the whole request |
| Fields | Every field once, none that is not on the list, no control characters in a text |
| One address | 6 messages and 120 bundles of counts an hour, 10 requests a second at the ingress. The server knows an address only as a hash, in memory, for that hour, and the salt is thrown away every day |
| Everybody together | 40 messages and 6,000 bundles an hour |
| Disk | The database stops at 256 MB, messages at three quarters of that, and a day at 2,000 different sums |

**What only looks like protection.** The server takes a POST only when `Origin` names its own host and `Sec-Fetch-Site`, where the browser sends it, says `same-origin`. That keeps other sites from using the browsers of their visitors. It does not stop a program that writes the same two lines itself: anybody can send made-up messages and counts within the limits above. A flood from many addresses can also use up the 40 messages of an hour, and then nobody else gets through. One address alone can fill the 2,000 sums of a day with releases that never were, and what has no sum yet is then not counted until midnight UTC. So counts are a hint and no proof, and nothing in the game may ever depend on them. The address comes from the line that Cloudflare writes; whoever reaches the ingress without Cloudflare can write his own there, and is held by the limits for everybody.

**A release** stops the old pod before the new one starts, because only one may write. The old one gives running requests 2 s and ends by itself. For some seconds `/api` answers 503 and the game goes on. There is no copy of the volume: when it is lost, messages and sums are lost. Going back to a release without the server (section 6) leaves the volume where it is, because Argo CD may not prune it. Deleting the whole application, as at the end of section 6, deletes the volume with it, so read the messages before.

**Trying it here**

```bash
docker build -f server/Dockerfile -t mourngate-server-local . && bash scripts/check-server.sh mourngate-server-local
```

`PORT=8081 DATA=artifacts/server node server/main.ts` beside `pnpm dev` or `pnpm preview` takes the messages of the page there; counts are never sent from localhost.
