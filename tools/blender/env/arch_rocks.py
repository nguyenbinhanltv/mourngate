"""Cliffs, boulders and snow drifts of arch.glb (atlas `earth`)."""
import math

import numpy as np

from arch_geo import A3, regions, rot, unit
from arch_hf import rng, ss

UP = A3(0, 1, 0)


def noise3(P, seed, scale=1.0, oct=3, gain=.5):
    """Smooth value noise in space, -1..1."""
    r = rng(seed, 3)
    T = r.uniform(-1, 1, (32, 32, 32))
    out, amp, tot = 0, 1.0, 0.0
    for o in range(oct):
        q = np.asarray(P) * scale * 2 ** o + r.uniform(0, 32, 3)
        i = np.floor(q).astype(int)
        f = q - i
        f = f * f * (3 - 2 * f)
        v = 0
        for c in range(8):
            d = np.array([c & 1, c >> 1 & 1, c >> 2 & 1])
            w = np.prod(np.where(d, f, 1 - f), -1)
            j = (i + d) % 32
            v = v + T[j[..., 0], j[..., 1], j[..., 2]] * w
        out, tot = out + v * amp, tot + amp
        amp *= gain
    return out / tot


def smooth_normals(P, tri):
    g = np.cross(P[tri[:, 1]] - P[tri[:, 0]], P[tri[:, 2]] - P[tri[:, 0]])
    key = np.round(P * 2000).astype(np.int64)
    _, inv = np.unique(key, axis=0, return_inverse=True)
    inv = inv.ravel()
    N = np.zeros((inv.max() + 1, 3))
    for j in range(3):
        np.add.at(N, inv[tri[:, j]], g)
    return unit(N[inv])


def cube_sphere(n):
    """Six grids on a sphere: directions, face index, face coordinates, triangles."""
    D, F, UV, T = [], [], [], []
    t = np.tan(np.linspace(-math.pi / 4, math.pi / 4, n + 1))
    u, v = np.meshgrid(t, t)
    u, v = u.ravel(), v.ravel()
    o = np.ones_like(u)
    for k, d in enumerate(((o, v, -u), (-o, v, u), (u, o, -v), (u, -o, v), (u, v, o), (-u, v, -o))):
        base = len(D) * len(u)
        D.append(unit(np.stack(d, 1))); F.append(np.full(len(u), k)); UV.append(np.stack([u, v], 1))
        for j in range(n):
            for i in range(n):
                q = base + j * (n + 1) + i
                T += [(q, q + 1, q + n + 2), (q, q + n + 2, q + n + 1)]
    return np.concatenate(D), np.concatenate(F), np.concatenate(UV), np.array(T)


def boulder(m, c, size, seed, n=9, cuts=16, reg='rock', yaw=0.0, sink=None, tone=1.0, round_=.028, rough=.045, bedded=0.0, density=1.0, lean=0.0, tall=False, top=None):
    """Block split out of the rock: planes cut a ball, edges stay a little round, every side takes its own bit of rock face."""
    r = rng(seed, 9)
    D, F, UV, T = cube_sphere(n)
    N = r.normal(size=(cuts, 3))
    N[:, 1] *= .75
    N = unit(N)
    if tall:                                                            # near vertical faces and a ledge on top
        N[::3, 1] *= .1
        N = unit(N)
        N[0] = unit(A3(r.uniform(-.2, .2), 1, r.uniform(-.1, .35)))
    h = r.uniform(.62, 1.0, cuts)
    q = D @ N.T
    d = np.where(q > .05, h / np.maximum(q, .05), 9)
    rad = -round_ * np.log(np.exp(-np.minimum(d, 4) / round_).sum(1))   # soft minimum over the planes
    P = D * np.minimum(rad, 1.25)[:, None]
    lo, hi = P.min(0), P.max(0)
    P = (P - (lo + hi) / 2) / (hi - lo)                                 # unit box
    size = np.asarray(size, float)
    P = P * size
    if bedded:
        y = P[:, 1] + .12 * noise3(P, seed + 5, 1.2)
        P[:, [0, 2]] *= (1 + bedded * (np.mod(y / .42, 1) > .55) * .5 - bedded * .25)[:, None]
    nn = noise3(P, seed + 1, 1.6 / max(size.min(), .5), 4, .55)
    P = P + unit(P) * (nn * rough * size.min())[:, None]
    P = (P * unit(np.ptp(P, axis=0))[None] * 0 + P) * (size / np.ptp(P, axis=0))
    P = P @ rot(yaw, lean, 0).T
    g = regions()[reg]
    N_ = smooth_normals(P, T)
    P = P + np.asarray(c, float)
    uv = np.zeros((len(P), 2))
    ax = [(2, 1, -1), (2, 1, 1), (0, 2, 1), (0, 2, 1), (0, 1, 1), (0, 1, -1)]
    Q = (P - np.asarray(c, float)) @ rot(yaw, lean, 0)
    for k in range(6):
        on = F == k
        a, b, s = ax[k]
        w = np.stack([Q[on][:, a] * s, Q[on][:, b] * (1 if k != 2 else -1)], 1)
        lo, ex = w.min(0), np.ptp(w, axis=0)
        f = min(density, (g.w - .1) / ex[0], (g.h - .1) / ex[1])
        o = [r.uniform(.05, max(.051, l - .05 - e * f)) for l, e in ((g.w, ex[0]), (g.h, ex[1]))]
        q_ = regions()[top] if top and k == 2 else g                     # soil on the ledges
        uv[on] = q_.uv(*(o + (w - lo) * f).T)
    t = tone * m.tone(.07)
    # rime and light catch the top, the foot is damp
    shade = .82 + .2 * np.clip(N_[:, 1], 0, 1)
    m.add(P, N_, uv, T, np.asarray(t)[None] * shade[:, None])


def envelope(U, V, n, box, tilt, depth, seed, stretch=(1, 1)):
    """Same idea as facets() in arch_ground.py, on points: hollow tilted faces that meet in sharp ridges (range 0..depth)."""
    r = rng(seed, 5)
    size = math.sqrt(box[0] * box[1] / n / (stretch[0] * stretch[1]))
    best = np.full(U.shape, 99.0)
    for _ in range(n):
        x, y = r.uniform(-.1, 1.1) * box[0], r.uniform(-.1, 1.1) * box[1]
        g, h = r.uniform(-tilt, tilt, 2), r.uniform(0, depth)
        X, Y = (U - x) / stretch[0], (V - y) / stretch[1]
        best = np.minimum(best, X * g[0] + Y * g[1] + h + (X * X + Y * Y) * depth * 1.1 / size ** 2)
    return best


def curtain(m, w, h, depth, seed, nu, nv, ledges):
    """One rock face: columns of uneven depth, ledges that step out towards the foot, open cracks. A closed shell whose
    texture follows the surface, so there is no seam between the masses."""
    r = m.r
    G = regions()['cliff']
    out = 1.0                                                           # metres over the lip, on the flat top
    us = np.linspace(0, 1, nu + 1)
    rows = np.concatenate([[-out], np.linspace(0, h + .5, nv)])
    U, V = np.meshgrid(us * w, rows)
    skew = noise3(np.stack([U, V, U * 0], -1), seed, .5, 3) * .45
    A_ = envelope(U + skew, V, int(w * 1.5), (w, h), .55, 1.15, seed + 1, (.75, 2.3))      # columns
    B_ = envelope(U, V + skew, int(w * h * .8), (w, h), .4, .34, seed + 2, (.9, 1.25))
    col = np.floor((U + skew) / 1.15)
    step = np.zeros_like(U)
    for k, (y, d) in enumerate(ledges):                                 # y: metres below the lip, d: how far it steps out
        yy = y + .55 * np.sin(col * 2.4 + k * 1.7) * .5 + noise3(np.stack([U * .7, U * 0, U * 0 + k], -1), seed + 7, .8, 2) * .35
        step += d * ss(-.12, .14, V - yy)
    z = step - A_ - B_ * .9 + .1 * noise3(np.stack([U, V, U * 0], -1), seed + 3, 1.6, 3)
    a0, a1 = (.13 + .07 * noise3(np.stack([rows * 0 + k * 5, rows, rows * 0], -1), seed + 11, .8, 3) for k in (0, 1))
    sides = ss(0, 1, us[None, :] / a0[:, None]) * ss(0, 1, (1 - us)[None, :] / a1[:, None])      # the flanks turn back, unevenly
    z = z - (1 - sides) * 1.0
    lo, hi = z[1:].min(), z[1:].max()
    z = (z - lo) / (hi - lo) * depth * .8 - depth / 2 + depth * .2
    top = .16 * noise3(np.stack([us * w, us * 0, us * 0], -1), seed + 9, .9, 3) - (1 - sides[0]) * .4
    Y = h - np.maximum(V, 0) + top[None, :] * ss(1.6, 0, V)
    Y = Y - np.where(V < 0, 0, 0)
    z[0] = -depth / 2
    X = (us - .5)[None, :] * w * (1 + .0 * V) + .16 * noise3(np.stack([U, V, U * 0], -1), seed + 4, .9, 2) * np.where((us > .01) & (us < .99), 1, 0)[None, :]
    P = np.stack([X, Y, z], -1)
    flat = P.reshape(-1, 3)
    c = nu + 1
    T = np.array([t for j in range(nv) for i in range(nu) for t in (((j + 1) * c + i, (j + 1) * c + i + 1, j * c + i + 1), ((j + 1) * c + i, j * c + i + 1, j * c + i))])
    g = np.cross(flat[T[:, 1]] - flat[T[:, 0]], flat[T[:, 2]] - flat[T[:, 0]])
    N = np.zeros_like(flat)
    for k in range(3):
        np.add.at(N, T[:, k], g)
    N = unit(N)
    # surface length as texture coordinate, cut where the 4 m sheet ends
    du = np.concatenate([np.zeros((nv + 1, 1)), np.cumsum(np.linalg.norm(np.diff(P, axis=1), axis=2), 1)], 1)
    dv = np.concatenate([np.zeros((1, c)), np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=2), 0)], 0)
    ku, kv = np.median(du[:, -1]) / w, np.median(dv[-1]) / rows[-1]
    a_, b_ = us * w * ku, (rows - rows[0]) * kv
    cut = lambda q: [0] + [i for i in range(1, len(q)) if int(q[i] / 3.9) != int(q[i - 1] / 3.9)] + [len(q) - 1]
    cu, cv = sorted(set(cut(a_))), sorted(set(cut(b_)))
    N2 = N.reshape(P.shape)
    crev = np.clip((B_ - B_.min()) * 1.6 + (A_ - A_.min()) * .45, 0, 1)
    tone = 1.22 * (.84 + .3 * np.clip(N2[..., 1], 0, 1) + .1 * noise3(np.stack([U, V, U * 0], -1), seed + 8, .8, 2)) * (1 - .3 * ss(h * .45, h, V)) * (1 - .34 * crev)
    o = r.uniform(0, 4, 2)
    for j0, j1 in zip(cv, cv[1:]):
        for i0, i1 in zip(cu, cu[1:]):
            q = P[j0:j1 + 1, i0:i1 + 1]
            nr, nc = q.shape[:2]
            aa, bb = a_[i0:i1 + 1] - a_[i0], b_[j0:j1 + 1] - b_[j0]
            fu, fv = min(1, 3.98 / max(aa[-1], .1)), min(1, 3.98 / max(bb[-1], .1))
            su, sv = r.uniform(0, 3.98 - aa[-1] * fu + 1e-6), r.uniform(0, 3.98 - bb[-1] * fv + 1e-6)
            AA, BB = np.meshgrid(su + .01 + aa * fu, 3.99 - sv - bb * fv)
            t = np.array([t for j in range(nr - 1) for i in range(nc - 1) for t in (((j + 1) * nc + i, (j + 1) * nc + i + 1, j * nc + i + 1), ((j + 1) * nc + i, j * nc + i + 1, j * nc + i))])
            m.add(q.reshape(-1, 3), N2[j0:j1 + 1, i0:i1 + 1].reshape(-1, 3), G.uv(AA.ravel(), BB.ravel()), t, tone[j0:j1 + 1, i0:i1 + 1].reshape(-1, 1) * np.ones(3))
    # flanks and back, never in the light
    b0 = -depth / 2
    for i, s in ((0, -1), (nu, 1)):
        e = P[1:, i]
        q = np.concatenate([e, np.stack([e[:, 0] * .97, e[:, 1], np.full(len(e), b0)], 1)])
        k = len(e)
        m.add(q, (s, 0, 0), G.uv(np.concatenate([np.full(k, 1.2), np.full(k, .2)]), np.tile(np.linspace(3.9, .1, k), 2)), np.array([t for j in range(k - 1) for t in ((j, j + 1, k + j + 1), (j, k + j + 1, k + j))]), .6)
    y1 = P[0, :, 1].min()
    m.add([(-w * .48, -.5, b0), (w * .48, -.5, b0), (w * .48, y1, b0), (-w * .48, y1, b0)], (0, 0, -1), G.uv([.1, 3.9, 3.9, .1], [.1, .1, 3.9, 3.9]), [(0, 1, 2), (0, 2, 3)], .5)


def cliff(w, h, depth, seed, nu, nv, ledges, blocks):
    """Rock face that hangs below an open edge, +Z is the free side. Fallen blocks lie on its ledges and at the foot."""
    def make(m):
        curtain(m, w, h, depth, seed, nu, nv, ledges)
        for i, (x, y, z, s, yaw) in enumerate(blocks):
            boulder(m, (x, y, z), (s * 1.25, s * .85, s), 300 + seed + i, n=5, cuts=11, reg='rock', yaw=yaw, round_=.03, tone=.9)
    return make


def rock_a(m):
    boulder(m, (-.2, .55, -.12), (1.95, 1.98, 1.65), 11, n=11, cuts=20, yaw=12, lean=5)
    boulder(m, (.72, .22, .32), (.98, 1.0, 1.05), 12, n=7, cuts=14, yaw=-30)
    boulder(m, (-.78, .08, .55), (.75, .55, .7), 13, n=6, cuts=12, yaw=50)
    boulder(m, (.5, .05, -.72), (.6, .4, .5), 14, n=4, cuts=10, yaw=80)
    boulder(m, (.18, .03, .8), (.36, .26, .32), 15, n=3, cuts=9, yaw=20)


def rock_b(m):
    boulder(m, (-.1, .3, -.04), (1.24, 1.17, 1.02), 21, n=9, cuts=18, yaw=-18, lean=-7)
    boulder(m, (.42, .08, .28), (.56, .5, .52), 22, n=6, cuts=12, yaw=35)
    boulder(m, (-.45, .03, .4), (.36, .3, .34), 23, n=4, cuts=10, yaw=60)


def drift(w, d, h, seed, crest=(.3, .1), tail=.25):
    """Heap with a wind-cut crest: long slope to the back, a steeper lee at the front, tongues that run out."""
    def make(m):
        r = rng(seed, 4)
        nx, nz = int(w * 9), max(12, int(d * 11))
        a = np.linspace(-1, 1, nx + 1)
        b = np.linspace(-1, 1, nz + 1)
        A_, B_ = np.meshgrid(a, b)
        # map the square to an ellipse with a ragged edge
        X, Z = A_ * np.sqrt(1 - B_ ** 2 / 2), B_ * np.sqrt(1 - A_ ** 2 / 2)
        rad = np.sqrt(X ** 2 + Z ** 2)
        th = np.arctan2(Z, X)
        S = np.stack([X * w / 2, np.zeros_like(X), Z * d / 2], -1)
        edge = 1 + (.05 * np.sin(3 * th + r.uniform(0, 6)) + .04 * np.sin(5 * th + r.uniform(0, 6)) - .015) * ss(.4, 1, rad)
        X, Z = X * edge, Z * edge
        cz = crest[1] + .16 * np.sin(X * 2.2 + r.uniform(0, 6)) + crest[0] * X
        t = Z - cz
        prof = np.where(t < 0, np.exp(-(t / .62) ** 2), np.exp(-(t / .4) ** 2))
        along = .55 + .45 * np.cos(np.clip(X - r.uniform(-.25, .25), -1, 1) * 2.1)
        H = prof * along * (1 - ss(.62, 1.02, rad)) + .16 * (1 - ss(.7, 1.0, rad))
        S = np.stack([X * w / 2, np.zeros_like(X), Z * d / 2], -1).reshape(-1, 3)
        n = noise3(S, seed + 3, 1.7, 3).reshape(X.shape)
        rip = np.sin((S[:, 2] * 1.0 + S[:, 0] * .35).reshape(X.shape) * 2 * math.pi / .6 + n * 4) * .014
        H = H * (1 + .4 * n) + .07 * noise3(S, seed + 6, 4.0, 2).reshape(X.shape) * (1 - ss(.75, 1, rad)) + rip * h / .5 * (1 - ss(.7, 1, rad)) * (H > .1)
        H = H / H.max() * h
        H = np.where(rad > .97, -.12, H - .05 * ss(.8, .97, rad))
        P = np.stack([X * w / 2, H, Z * d / 2], -1).reshape(-1, 3)
        c = nx + 1
        T = np.array([t for j in range(nz) for i in range(nx) for t in ((j * c + i, (j + 1) * c + i, (j + 1) * c + i + 1), (j * c + i, (j + 1) * c + i + 1, j * c + i + 1))])
        g = regions()['snow_soft']
        N = smooth_normals(P, T)
        N = np.where(N[:, 1:2] < 0, -N, N)
        o = r.uniform(.05, max(.06, 4 - w - .1)), r.uniform(.05, 4 - d - .1)
        shade = .8 + .14 * np.clip(P[:, 1] / h, 0, 1) ** .5 + .05 * n.ravel()
        m.add(P, N, g.uv(np.clip(o[0] + P[:, 0] + w / 2, .02, 3.98), np.clip(o[1] + d / 2 - P[:, 2], .02, 3.98)), T, shade[:, None] * np.ones(3))
    return make


PIECES = {
    'cliff_a': ('earth', cliff(6, 7, 3, 41, 30, 34, ((1.1, .55), (3.0, .7), (5.0, .55)), ((-1.6, 3.35, .55, .8, 20), (1.2, 1.5, .95, 1.0, 70), (-.3, .25, 1.05, .8, 130), (2.2, .2, 1.0, .7, 200), (.9, 5.4, .1, .6, 45)))),
    'cliff_b': ('earth', cliff(4, 6, 3, 42, 21, 30, ((.9, .5), (2.7, .75), (4.4, .5)), ((.8, 2.9, .5, .8, 20), (-.9, .9, .9, .9, 80), (.7, .15, 1.0, .7, 150)))), 'rock_a': ('earth', rock_a), 'rock_b': ('earth', rock_b),
    'snow_drift_a': ('earth', drift(3, 2, .4, 31, (.25, .05))), 'snow_drift_b': ('earth', drift(2, 1.4, .3, 32, (-.3, .1))), 'snow_drift_c': ('earth', drift(4, 1.4, .6, 33, (.12, -.15))),
}
