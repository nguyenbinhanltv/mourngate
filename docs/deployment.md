# MOURNGATE: deployment plan

Goal: the game runs at **https://mourngate.alandev.io.vn**, served from the k3s cluster, namespace `indie-game-libraries`, kept in step by Argo CD.

State: a plan, read by three independent reviewers on 2026-12-25 (cluster, web delivery, publishing) and corrected after their findings. Nothing has been applied.

## 1. What is there already

| Part | State |
|---|---|
| Cluster | k3s 1.37, one amd64 node, about a third of its memory in use |
| Argo CD | project `default`; follows public GitHub repositories, and one private one with a deploy key |
| Namespace | `indie-game-libraries` holds five games, no quota, no network policy |
| Ingress, certificates | ingress-nginx, class `nginx`; cert-manager, issuer `letsencrypt-prod`, DNS challenge through Cloudflare |
| Name | `mourngate.alandev.io.vn` goes through Cloudflare and reaches the cluster: 404, because no Ingress knows the name yet |
| Repository | none on GitHub; the project has no remote |

Three of the five games are delivered the same way, and MOURNGATE follows them:

```
push to main -> Actions: types, tests, assets, build -> image, tried the way the cluster runs it
             -> ghcr.io/nguyenbinhanltv/mourngate:<commit> -> branch deploy -> Argo CD -> pod (nginx) -> Ingress -> Cloudflare
```

## 2. What is special about this game: its size

A first visit loads about 300 files, **51 MB, 39 MB as sent**; 35 of the 39 MB are models. Cloudflare neither caches nor compresses `.glb` by default ([cache](https://developers.cloudflare.com/cache/concepts/default-cache-behavior/), [compression](https://developers.cloudflare.com/speed/optimization/content/compression/)), so every model would come from the cluster for every new player. A 0.4 MB model of another game arrived at 0.2 to 0.45 MB/s (two samples, only a hint). At that speed a first visit takes one and a half to more than three minutes.

Done before the first release:

1. **Names with a hash.** `cantor.glb` becomes `cantor.1a2b3c4d.glb`, computed from the bytes in `dist`. The build puts one table (plain path to hashed name, about 5 KB) into `index.html`, as data: the page is asked for on every visit, so it always has the names of its own release, and a changed sound changes no script. JSON files are never rewritten: every name, also one read from `ground.json` or `audio-manifest.json`, goes through one function `assetUrl(path)`. Without a table (dev server, tests, scripts) it returns the plain path. A path that is not in the table is not requested.
2. **Compressed once, at build time**, for `.js`, `.css`, `.json`, `.glb`; nginx sends the `.gz` files.
3. **The assets of the release before stay in the image**, in a layer of their own. A tab that was open during a release still finds its files.
4. **A cache rule at Cloudflare** for this host and `/assets/`: eligible for cache, edge time "use the origin's header, otherwise bypass"; and Smart Tiered Cache, which applies to the whole zone.

After the first release, by size: smaller pictures inside the models (22.6 MB, the largest part); the second hero, the great enemy and the weapons not worn loaded later (about 10 MB); meshes and clips compressed (12 MB as sent). Under 20 MB is only possible with the first.

## 3. Files to add or change

| File | What it is |
|---|---|
| `Dockerfile`, `.dockerignore` | Stage 1: node 24, `pnpm install --frozen-lockfile`, `pnpm build`, gzip. Stage 2: `nginx-unprivileged`, uid 101, port 8080, plus the previous release's assets (build argument, empty the first time). About 105 MB. |
| `deploy/nginx.conf` | `/healthz`. Names that match `.<8 hex digits>.ext`, and Vite's own, are `public, max-age=31536000, immutable`; everything else is `no-cache`; a 404 below `/assets/` is `no-store`, or Cloudflare keeps it for three minutes. The page is `no-cache, no-transform`. Types for `glb`, `ogg`, `webp`, and `text/plain; charset=utf-8` for `licenses.md`, which the settings link to. |
| `k8s/{deployment,service,ingress,kustomization}.yaml` | One replica, the new pod before the old one stops, `terminationGracePeriodSeconds: 120` so that a large model is not cut off; read-only root, no capabilities, no service account token; requests 10m CPU and 32 Mi, limit 128 Mi (a trial with 20 downloads at once peaked at 69 MB) |
| `deploy/argocd-application.yaml` | Application `mourngate`, branch `deploy`, automated with prune and self-heal |
| `.github/workflows/release.yml` | Actions pinned by commit. The release job runs only for `refs/heads/main`. `sim-perf.test.ts` measures time, so it runs in a step of its own that cannot stop a release; the 200-dungeon test gets a longer limit. |
| `scripts/check-http.sh` | Health, page, headers, and every file of the manifest by its hashed name, with its size, compression and cache header. 180 s per file, not 20. |
| `scripts/verify.mjs --url <address>` | The browser checks against a container or the live site; today they only know the local server |
| `licenses.md` in the build, `LICENSE` | Vite writes the texts for three, react, react-dom and scheduler (`build.license`); today the build ships without them. Our own terms: section 7. |

Security policy: `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' blob:; frame-ancestors 'self' https://alandev.io.vn; base-uri 'none'`. Today's build needs no more. Compressed meshes will need `'wasm-unsafe-eval'` in the same release.

## 4. Before strangers play it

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
| 0 | Decide section 7 | **you** | |
| 1 | Clean the history once, before the first push: all commits carry a company address as author, and one document names the reference game through the old folder name. Rewrites every commit, so only while no background group runs. | Claude, after your yes | only the GitHub noreply address is left in the log |
| 2 | Sections 2 to 4 | Claude, on this machine only | tests pass; the image runs read-only; the browser checks pass against the container, on WebGPU and WebGL 2, with no stand-in in use |
| 3 | Tests once on Linux: `docker run --init`, Debian image with `procps`, a fresh clone inside the container (a folder shared by macOS would hide a wrong `A.glb`) | Claude | same result as here |
| 4 | Create `nguyenbinhanltv/mourngate` on GitHub, push `main` | **you** | Actions is green, the branch `deploy` exists |
| 5 | Make the package public on GHCR if it is not (cannot be undone) | **you** | the image can be pulled without a login |
| 6 | `kubectl --context alandev apply -f deploy/argocd-application.yaml`, once; with a private repository also its deploy key | Claude after your yes, or you | `Synced`, `Healthy`, certificate ready |
| 7 | Cache rule and Smart Tiered Cache | **you** | a second request for a model says `cf-cache-status: HIT` |
| 8 | Check the live site | Claude | `check-http.sh` and `verify.mjs --url` pass; the time of a first visit is written down |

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

Without the finalizer the game would go on running, unmanaged. Do not use `argocd app delete` as it is: the command line on this machine is logged in to another Argo CD server.

## 7. To decide

**Repository.**

| | What it takes | What it means |
|---|---|---|
| A. Public, like the other five games | nothing | everybody sees the code, the history and `docs/reference/`, which measures another company's game. Cannot be taken back. |
| **B. Private, with a public image** (recommended) | one read-only deploy key in Argo CD, as another repository has | the image holds only what the site serves anyway; no pull secret. Can become public later. Actions minutes are limited and its machines have 2 processors, not 4. |
| C. Both private | also a pull secret with a token that has to be renewed | no gain over B |

**Terms for our own work.** All rights reserved (proposed), or a licence for the code that leaves out models, sound and texts. Four of the other games are under MIT; copying that here would give the assets away as well.

**Cloudflare's terms.** The free plan [reserves the right to limit](https://www.cloudflare.com/service-specific-terms-application-services/) sites that serve mostly large files, and a limit would touch the other sites of the account too. Fine for a small audience; with many players, move `/assets/` to object storage.
