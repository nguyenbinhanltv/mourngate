"""Low-poly masonry for arch.glb, built straight in game space: metres, Y up, +Z front. Plain numpy.

Two ways to make a stone:
* `face`  a block seen from one side: flat normals, the atlas region brings the rounded arris, chips and joint with it.
* `stone` a loose block seen from all sides: real chamfers with rounded normals, knocked-off corners as facets.
Runs of moulding are `sweep`s cut into stones, round work is `lathe` and `shaft`, broken tops are `scree`.
Vertex colour carries the tone of single stones and, later, occlusion.
"""
import json
import math
import pathlib

import numpy as np

from arch_hf import rng

ROOT = pathlib.Path(__file__).resolve().parents[3]
WORK = ROOT / 'artifacts/art/arch'
G = .012
A3 = lambda *v: np.array(v, float)


def unit(v):
    v = np.asarray(v, float)
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def rot(yaw=0, pitch=0, roll=0):
    """Degrees; yaw about Y, then pitch about X, then roll about Z."""
    a, b, c = (math.radians(q) for q in (yaw, pitch, roll))
    Y = np.array([[math.cos(a), 0, math.sin(a)], [0, 1, 0], [-math.sin(a), 0, math.cos(a)]])
    X = np.array([[1, 0, 0], [0, math.cos(b), -math.sin(b)], [0, math.sin(b), math.cos(b)]])
    Z = np.array([[math.cos(c), -math.sin(c), 0], [math.sin(c), math.cos(c), 0], [0, 0, 1]])
    return Y @ X @ Z


class Region:
    def __init__(s, atlas, px, size, ppm):
        s.atlas = atlas
        s.x, s.y, s.w, s.h = (q / ppm for q in px)
        s.size = size / ppm

    def uv(s, a, b):
        """Metres from the lower left corner of the region -> glTF uv (origin top left)."""
        a, b = np.asarray(a, float), np.asarray(b, float)
        return np.stack([(s.x + a) / s.size, 1 - (s.y + b) / s.size], -1)

    def frac(s, u, v):
        return s.uv(np.asarray(u) * s.w, np.asarray(v) * s.h)


REG = {}


def regions():
    if not REG:
        for a, d in json.loads((WORK / 'regions.json').read_text()).items():
            for n, px in d['regions'].items():
                REG[n] = Region(a, px, d['size'], d['ppm'])
    return REG


BLOCKS = dict(A=(1.15, 3), B=(.85, 7), C=(.62, 6), D=(.42, 5))


def pick(r, w):
    """Region of a wall block about w metres long."""
    k = min(BLOCKS, key=lambda q: abs(math.log(BLOCKS[q][0] / max(w, .05))))
    return regions()[f'block{k}{int(r.integers(BLOCKS[k][1]))}']


class Mesh:
    """Triangle soup with shared vertices inside each patch. One atlas (= material) per piece."""

    def __init__(s, name, atlas='yard', seed=None):
        s.name, s.atlas = name, atlas
        s.P, s.N, s.T, s.C, s.I, s.X = [], [], [], [], [], []
        s.n = 0
        s.r = rng(sum(ord(c) * 31 ** i for i, c in enumerate(name)) % 2 ** 31 if seed is None else seed)
        s.M, s.t = np.eye(3), np.zeros(3)
        s.empties = {}
        s.under = 0.0

    # local frames: everything added goes through M, t
    def at(s, x=0, y=0, z=0, yaw=0, pitch=0, roll=0):
        return _Frame(s, rot(yaw, pitch, roll), A3(x, y, z))

    def add(s, P, N, uv, tri, c=1.0, shade=True):
        P = np.asarray(P, float).reshape(-1, 3)
        n = len(P)
        N = np.broadcast_to(np.asarray(N, float), (n, 3))
        s.P.append(P @ s.M.T + s.t)
        s.N.append(unit(N @ s.M.T))
        s.T.append(np.asarray(uv, float).reshape(-1, 2))
        c = np.asarray(c, float)
        s.C.append(np.broadcast_to(c[:, None] if c.ndim == 1 and len(c) == n and n != 3 else c, (n, 3)) if c.ndim else np.full((n, 3), float(c)))
        s.X.append(np.full(n, bool(shade)))
        s.I.append(np.asarray(tri, int).reshape(-1, 3) + s.n)
        s.n += n
        return s.n - n

    def done(s):
        P, N, T, C, I, X = (np.concatenate(a) for a in (s.P, s.N, s.T, s.C, s.I, s.X))
        g = np.cross(P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]])
        keep = np.linalg.norm(g, axis=1) > 1e-9
        I, g = I[keep], g[keep]
        flip = (g * N[I].sum(1)).sum(1) < 0
        I[flip] = I[flip][:, [0, 2, 1]]
        used = np.unique(I)
        m = np.full(len(P), -1)
        m[used] = np.arange(len(used))
        return dict(P=P[used], N=N[used], T=T[used], C=C[used], X=X[used], I=m[I], atlas=s.atlas, name=s.name, empties=s.empties, under=s.under)

    # --- stones -----------------------------------------------------------------------------------------------------------
    def tone(s, spread=.13):
        """Per stone colour factor: every sixth stone is darker, a hint of warm or cold."""
        k = 1 + s.r.uniform(-spread, spread)
        if s.r.random() < .16:
            k *= s.r.uniform(.66, .85)
        w = s.r.uniform(-.045, .045)
        return k * A3(1 + w, 1, 1 - 1.3 * w)

    def face(s, corners, N, reg, out=0.0, joint=.03, inset=.02, tone=None, span=(0, 1), flip=None, open=(), lean=.006):
        """Block face. corners: lower left, lower right, upper right, upper left as seen from outside (joint centre lines).

        out: how far it stands proud; span: part of the region used along u; open: sides without a joint ('l', 'r', 'b', 't').
        """
        Q = np.asarray(corners, float)
        N = unit(N)
        tone = s.tone() if tone is None else tone
        fu, fv = (s.r.random() < .5, s.r.random() < .5) if flip is None else flip
        eu, ev = (np.linalg.norm(Q[1] - Q[0]) + np.linalg.norm(Q[2] - Q[3])) / 2, (np.linalg.norm(Q[3] - Q[0]) + np.linalg.norm(Q[2] - Q[1])) / 2
        a, b = min(.4, inset / max(eu, 1e-3)), min(.4, inset / max(ev, 1e-3))
        l, r_, bo, to = (0 if 'l' in open else a), (1 if 'r' in open else 1 - a), (0 if 'b' in open else b), (1 if 't' in open else 1 - b)
        st = [(0, 0), (1, 0), (1, 1), (0, 1), (l, bo), (r_, bo), (r_, to), (l, to)]
        tilt = s.r.uniform(-lean, lean, 2) if not open else (0, 0)
        P, T = [], []
        for i, (u, v) in enumerate(st):
            p = (Q[0] * (1 - u) + Q[1] * u) * (1 - v) + (Q[3] * (1 - u) + Q[2] * u) * v
            P.append(p + N * (-joint if i < 4 else out + tilt[0] * (u - .5) + tilt[1] * (v - .5)))
            uu, vv = (1 - u if fu else u), (1 - v if fv else v)
            T.append((span[0] + (span[1] - span[0]) * uu, vv))
        T = np.array(T)
        tri = [(4, 5, 6), (4, 6, 7)]
        for i, k in enumerate('brtl'):
            j = (i + 1) % 4
            if k not in open:
                tri += [(i, j, 4 + j), (i, 4 + j, 4 + i)]
        c = np.repeat(np.asarray(tone, float)[None], 8, 0) if np.ndim(tone) else np.full((8, 3), tone)
        s.add(P, N, reg.frac(T[:, 0], T[:, 1]), tri, c, shade=True)

    def stone(s, c, size, R=None, tone=None, bevel=.022, jitter=.012, chip=.35, skip='', taper=1.0, regs=None, big=.12):
        """Loose block: centre, size (x, y, z), rotation. skip: hidden sides out of 'xXyYzZ' (small = negative side)."""
        r = s.r
        R = np.eye(3) if R is None else R
        tone = s.tone() if tone is None else tone
        h = np.asarray(size, float) / 2
        sg = np.array([[(i & 1) * 2 - 1, (i >> 1 & 1) * 2 - 1, (i >> 2 & 1) * 2 - 1] for i in range(8)], float)
        K = sg * h + r.uniform(-jitter, jitter, (8, 3)) * (h > jitter * 3)
        K[sg[:, 1] > 0] *= (taper, 1, taper)
        cut = np.full(8, min(bevel, h.min() * .5))
        chips = r.random(8) < chip
        cut[chips] = np.minimum(r.uniform(.045, big, chips.sum()), h.min() * .9)
        V = np.empty((8, 3, 3))                                         # corner, face axis
        for a in range(3):
            o = [q for q in range(3) if q != a]
            V[:, a] = K
            for q in o:
                k = cut * (r.uniform(.6, 1.3, 8) if chips.any() else 1)
                V[:, a, q] -= sg[:, q] * np.where(chips, k, cut)
        names = [('x', 'X'), ('y', 'Y'), ('z', 'Z')]
        plane = [(2, 1), (0, 2), (0, 1)]
        cr = np.asarray(c, float)
        put = lambda P: np.asarray(P) @ R.T + cr
        E = np.eye(3)
        for a in range(3):
            for side in (0, 1):
                sgn = side * 2 - 1
                if names[a][side] in skip:
                    continue
                idx = [i for i in range(8) if (sg[i, a] > 0) == bool(side)]
                p, q = plane[a]
                idx = [next(i for i in idx if sg[i, p] == x and sg[i, q] == y) for x, y in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
                reg = (regs or {}).get(names[a][side]) or pick(r, 2 * h[p])
                m = .02
                k = min(1, (reg.w - 2 * m) / max(2 * h[p], 1e-3), (reg.h - 2 * m) / max(2 * h[q], 1e-3))
                fx, fy = r.choice([-1, 1]), r.choice([-1, 1])
                uv = lambda P: reg.uv(np.clip(reg.w / 2 + P[:, p] * k * fx, .004, reg.w - .004), np.clip(reg.h / 2 + P[:, q] * k * fy, .004, reg.h - .004))
                f = V[idx, a]
                n = E[a] * sgn
                P, N, T, tri = [f], [np.repeat(n[None], 4, 0)], [uv(f)], [(0, 1, 2), (0, 2, 3)]
                nv = 4
                for e in range(4):                                       # arris strips belong to the side with the lower axis, x < y < z
                    i, j = idx[e], idx[(e + 1) % 4]
                    b = q if e % 2 == 0 else p
                    sb = sg[i, b]
                    if b < a and names[b][int(sb > 0)] not in skip:
                        continue
                    g = V[[i, j], b]
                    P.append(g); N.append(np.repeat((E[b] * sb)[None], 2, 0)); T.append(uv(g))
                    tri += [(e, nv + 1, (e + 1) % 4), (e, nv, nv + 1)]
                    nv += 2
                s.add(put(np.concatenate(P)), np.concatenate(N) @ R.T, np.concatenate(T), tri, tone)
        fr = regions()['fracture']
        for i in range(8):
            if all(names[a][int(sg[i, a] > 0)] in skip for a in range(3)):
                continue
            f = V[i]
            if chips[i]:
                n = unit(np.cross(f[1] - f[0], f[2] - f[0]))
                n = n if n @ sg[i] > 0 else -n
                o = r.uniform(.25, .8, 2)
                t = unit(np.cross(n, (.3, 1, .2)))
                w = np.cross(n, t)
                d = f - f.mean(0)
                s.add(put(f), n @ R.T, fr.uv(o[0] + d @ t, o[1] + d @ w), [(0, 1, 2)], np.asarray(tone) * 1.12)
            else:
                reg = fr
                s.add(put(f), np.diag(sg[i]) @ R.T, fr.uv(np.full(3, .5) + f[:, 0] * .2, np.full(3, .5) + f[:, 1] * .2), [(0, 1, 2)], tone)

    def panel(s, corners, reg, N=None, tone=None, scale=1.0, sub=(1, 1), offset=None, bump=0.0, turn=False):
        """Plain surface patch, planar mapping at true scale."""
        Q = np.asarray(corners, float)
        N = unit(np.cross(Q[1] - Q[0], Q[3] - Q[0])) if N is None else unit(N)
        nu, nv = sub
        u, v = np.meshgrid(np.linspace(0, 1, nu + 1), np.linspace(0, 1, nv + 1))
        u, v = u.ravel()[:, None], v.ravel()[:, None]
        P = (Q[0] * (1 - u) + Q[1] * u) * (1 - v) + (Q[3] * (1 - u) + Q[2] * u) * v
        inner = ((u > 0) & (u < 1) & (v > 0) & (v < 1))
        if bump:
            P = P + N * s.r.uniform(-bump, bump, (len(P), 1)) * inner
        w, h = np.linalg.norm(Q[1] - Q[0]), np.linalg.norm(Q[3] - Q[0])
        a, b = u[:, 0] * w, v[:, 0] * h
        if turn:
            a, b, w, h = b, a, h, w
        k = min(scale, (reg.w - .01) / w, (reg.h - .01) / h)
        o = offset if offset is not None else (s.r.uniform(0, max(reg.w - w * k - .01, 0)) + .005, s.r.uniform(0, max(reg.h - h * k - .01, 0)) + .005)
        tri = []
        for j in range(nv):
            for i in range(nu):
                q = j * (nu + 1) + i
                tri += [(q, q + 1, q + nu + 2), (q, q + nu + 2, q + nu + 1)]
        s.add(P, N, reg.uv(o[0] + a * k, o[1] + b * k), tri, s.tone(.06) if tone is None else tone)

    # --- runs ------------------------------------------------------------------------------------------------------------------
    def sweep(s, path, out, up, profile, reg, stone=.9, closed=False, caps=(False, False), tone=None, groove=.012, jitter=.004, hard=38, v=None, loose=0.0, scale=1.0, sub=None, shift=None, missing=0.0, ends=None):
        """Moulding along a path. out, up: axes of the profile at every path point (or one pair); profile: (out, up) pairs from below to above.

        stone: length of the single stones (0 = one piece); groove: depth of the joint between them; missing: chance that a stone fell out.
        """
        path = np.asarray(path, float)
        n = len(path)
        out, up = np.broadcast_to(np.asarray(out, float), (n, 3)), np.broadcast_to(np.asarray(up, float), (n, 3))
        seg = np.linalg.norm(np.diff(path, axis=0), axis=1)
        cum = np.append(0, np.cumsum(seg))
        L = cum[-1]
        pr = np.asarray(profile, float)
        k = len(pr)
        # profile vertices: split where it is sharp
        ed = np.diff(np.vstack([pr, pr[:1]]) if closed else pr, axis=0)
        en = unit(np.stack([ed[:, 1], -ed[:, 0]], 1))
        rows = []                                                       # (profile index, normal)
        m = len(ed)
        links = []
        first = len(rows)
        for e in range(m):
            for w, i in ((0, e), (1, (e + 1) % k if closed else e + 1)):
                o = e - 1 if w == 0 else e + 1
                o = o % m if closed else o
                nn = en[e]
                if 0 <= o < m and en[o] @ en[e] > math.cos(math.radians(hard)):
                    nn = unit(en[e] + en[o])
                rows.append((i, nn, e + w))
            links.append((len(rows) - 2, len(rows) - 1))
        pi = np.array([q[0] for q in rows])
        pn = np.array([q[1] for q in rows])
        plen = np.append(0, np.cumsum(np.linalg.norm(ed, axis=1)))
        pv = plen[[q[2] for q in rows]]
        fit = v if v else (0.0, min(plen[-1] * scale, reg.h))
        pv = fit[0] + pv / plen[-1] * (fit[1] - fit[0])
        mid = pr.mean(0)
        # stones
        cuts = [0.0]
        if stone:
            while cuts[-1] < L - stone * .55:
                cuts.append(min(L, cuts[-1] + stone * s.r.uniform(.78, 1.25)))
            if L - cuts[-1] > 1e-6:
                cuts[-1] = L
        else:
            cuts.append(L)
        ti = lambda q, a: np.stack([np.interp(q, cum, a[:, j]) for j in range(3)], 1)
        for a, b in zip(cuts, cuts[1:]):
            if missing and s.r.random() < missing:
                continue
            g = min(.016, (b - a) * .2)
            q = [a, a + g] + [x for x in cum if a + g + .01 < x < b - .01] + [b]     # the joint is cut into the first end only
            if not stone:
                q = [x for x in q if x != a + g]
            if sub:
                q = sorted(set(q) | set(np.linspace(a, b, max(2, int((b - a) / sub) + 1))[1:-1]))
            q = np.array(q)
            pp, oo, uu = ti(q, path), unit(ti(q, out)), unit(ti(q, up))
            t = s.tone(.1) if tone is None else np.asarray(tone) * s.r.uniform(.94, 1.06)
            lift = s.r.uniform(-jitter, jitter, 2) if stone else np.zeros(2)
            u0 = s.r.uniform(0, max(reg.w - (b - a) * scale, 0)) if shift is None else shift
            P, N, T, C = [], [], [], []
            for i in range(len(q)):
                p2 = pr + lift
                jo = i == 0 and stone
                atend = i == 0 and a == 0
                if jo and not (atend and ends == 'flush'):
                    p2 = p2 + unit(mid - p2) * groove
                wob = s.r.uniform(-loose, loose, (k, 2)) if loose and not jo else 0
                w = pp[i] + (p2 + wob)[:, :1] * oo[i] + (p2 + wob)[:, 1:] * uu[i]
                P.append(w[pi]); N.append(pn[:, :1] * oo[i] + pn[:, 1:] * uu[i])
                T.append(reg.uv(np.full(len(pi), min(reg.w, u0 + (q[i] - a) * scale)), pv))
                C.append(np.repeat((np.asarray(t) * (.5 if jo and not atend else 1) * np.ones(3))[None], len(pi), 0))
            z = len(pi)
            tri = []
            for i in range(len(q) - 1):
                for x, y in links:
                    A, B, D, E_ = i * z + x, i * z + y, (i + 1) * z + y, (i + 1) * z + x
                    tri += [(A, B, D), (A, D, E_)]
            s.add(np.concatenate(P), np.concatenate(N), np.concatenate(T), tri, np.concatenate(C))
            for end, on in ((0, caps[0] and a == 0), (len(q) - 1, caps[1] and b == L)):
                if on:
                    w = P[end][[l[0] for l in links] + ([links[-1][1]] if not closed else [])]
                    f = unit(pp[1] - pp[0]) * -1 if end == 0 else unit(pp[-1] - pp[-2])
                    s.cap(w, f, reg, t)

    def cap(s, ring, N, reg, tone=1.0):
        """Flat lid on a star-shaped ring."""
        ring = np.asarray(ring, float)
        c = ring.mean(0)
        N = unit(N)
        t = unit(np.cross(N, (0, 1, .01) if abs(N[1]) < .9 else (1, 0, 0)))
        w = np.cross(N, t)
        P = np.vstack([c, ring])
        d = P - c
        a, b = d @ t, d @ w
        k = min(1, (reg.w - .02) / max(np.ptp(a), 1e-3), (reg.h - .02) / max(np.ptp(b), 1e-3))
        n = len(ring)
        s.add(P, N, reg.uv(.01 + (a - a.min()) * k, .01 + (b - b.min()) * k), [(0, 1 + i, 1 + (i + 1) % n) for i in range(n)], tone)

    def tube(s, pts, radius, seg=6, reg=None, tone=1.0, caps=(True, True), up=(0, 1, 0), square=False, flat=1.0, turn=0.0):
        """Bar, shaft, rope or wire. radius: number or one per point."""
        pts = np.asarray(pts, float)
        n = len(pts)
        R = np.broadcast_to(np.asarray(radius, float), (n,))
        reg = reg or regions()['iron0']
        d = unit(np.gradient(pts, axis=0) if n > 2 else np.repeat((pts[1] - pts[0])[None], 2, 0))
        u = np.asarray(up, float)
        if abs(unit(u) @ d[0]) > .95:
            u = A3(1, 0, 0) if abs(d[0][0]) < .9 else A3(0, 0, 1)
        x = unit(np.cross(u, d))
        y = np.cross(d, x)
        a = np.linspace(0, 2 * math.pi, seg, endpoint=False) + turn + (math.pi / seg if square else 0)
        cum = np.append(0, np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1)))
        per = 2 * math.pi * R.max()
        kv = min(1, reg.h / per)
        L = max(cum[-1], 1e-6)
        ku = min(1, reg.w / L)
        u0 = s.r.uniform(0, reg.w - L * ku)
        P, N, T, tri = [], [], [], []
        if square:                                                      # flat sides: every side has its own vertices
            for j in range(seg):
                b0, b1 = a[j], a[(j + 1) % seg]
                m = (b0 + b1 + (2 * math.pi if j == seg - 1 else 0)) / 2
                base = len(P)
                for i in range(n):
                    for e, b in ((0, b0), (1, b1)):
                        P.append(pts[i] + (x[i] * math.cos(b) + y[i] * math.sin(b) * flat) * R[i])
                        N.append(unit((x[i] * math.cos(b) + y[i] * math.sin(b)) * .35 + (x[i] * math.cos(m) + y[i] * math.sin(m)) * .65))
                        T.append((u0 + cum[i] * ku, (j + e) / seg * per * kv))
                tri += [t for i in range(n - 1) for t in ((base + 2 * i, base + 2 * i + 1, base + 2 * i + 3), (base + 2 * i, base + 2 * i + 3, base + 2 * i + 2))]
        else:
            for i in range(n):
                for j in range(seg + 1):
                    b = a[j % seg]
                    q = x[i] * math.cos(b) + y[i] * math.sin(b) * flat
                    P.append(pts[i] + q * R[i]); N.append(q); T.append((u0 + cum[i] * ku, j / seg * per * kv))
            z = seg + 1
            tri = [t for i in range(n - 1) for j in range(seg) for t in ((i * z + j, i * z + j + 1, (i + 1) * z + j + 1), (i * z + j, (i + 1) * z + j + 1, (i + 1) * z + j))]
        T = np.array(T)
        s.add(P, N, reg.uv(T[:, 0], T[:, 1]), tri, tone)
        for i, on, sg in ((0, caps[0], -1), (n - 1, caps[1], 1)):
            if on and R[i] > .004:
                s.cap([pts[i] + (x[i] * math.cos(b) + y[i] * math.sin(b) * flat) * R[i] for b in a], d[i] * sg, regions()['plate'] if reg.atlas == 'yard' else reg, tone)

    def lathe(s, x, z, prof, seg=12, reg=None, tone=1.0, hard=35, wob=0.0, turn=0.0, arc=(0, 360), squash=1.0):
        """Turned work: prof = (radius, y) from bottom to top."""
        reg = reg or regions()['drum0']
        prof = np.asarray(prof, float)
        full = arc[1] - arc[0] >= 359.9
        ang = np.radians(np.linspace(arc[0], arc[1], seg + 1)) + turn
        ed = np.diff(prof, axis=0)
        en = unit(np.stack([ed[:, 1], -ed[:, 0]], 1))
        rows, links = [], []
        plen = np.append(0, np.cumsum(np.linalg.norm(ed, axis=1)))
        for e in range(len(ed)):
            for w in (0, 1):
                o = e + (-1 if w == 0 else 1)
                nn = en[e]
                if 0 <= o < len(ed) and en[o] @ en[e] > math.cos(math.radians(hard)):
                    nn = unit(en[e] + en[o])
                rows.append((prof[e + w], nn, plen[e + w]))
            links.append((len(rows) - 2, len(rows) - 1))
        rad = prof[:, 0].max()
        ku = min(1, reg.w / (rad * (ang[-1] - ang[0])))
        kv = min(1, (reg.h - .02) / plen[-1]) if plen[-1] > reg.h else 1
        u0 = s.r.uniform(0, max(0, reg.w - rad * (ang[-1] - ang[0]) * ku))
        v0 = s.r.uniform(0, max(0, reg.h - plen[-1] * kv))
        ph = s.r.uniform(0, 6.28, 2)
        P, N, T, tri = [], [], [], []
        z_ = len(rows)
        for a in ang:
            k = 1 + wob * (math.sin(3 * a + ph[0]) + .5 * math.sin(7 * a + ph[1])) if full else 1
            for p, nn, l in rows:
                P.append((x + math.sin(a) * p[0] * k, p[1], z + math.cos(a) * p[0] * k * squash))
                N.append((math.sin(a) * nn[0], nn[1], math.cos(a) * nn[0]))
                T.append((u0 + rad * (a - ang[0]) * ku, v0 + l * kv))
        for i in range(seg):
            for p, q in links:
                tri += [(i * z_ + p, i * z_ + q, (i + 1) * z_ + q), (i * z_ + p, (i + 1) * z_ + q, (i + 1) * z_ + p)]
        T = np.array(T)
        s.add(P, N, reg.uv(T[:, 0], T[:, 1]), tri, tone)

    def shaft(s, ring, normals, ys, x=0, z=0, reg=None, tone=None, scale=None, twist=0.0, groove=.014, wob=.006, joints=True):
        """Bundled shaft from an outline (n, 2) of (x, z) with normals, course heights ys. scale: factor per course boundary."""
        ring, normals = np.asarray(ring, float), np.asarray(normals, float)
        n = len(ring)
        d = np.linalg.norm(np.roll(ring, -1, 0) - ring, axis=1)
        per = np.append(0, np.cumsum(d))
        for c in range(len(ys) - 1):
            y0, y1 = ys[c], ys[c + 1]
            rg = reg or regions()[f'drum{int(s.r.integers(2))}']
            t = s.tone(.09) if tone is None else tone
            ku = min(1, rg.w / per[-1])
            off = s.r.uniform(0, max(0, rg.w - per[-1] * ku))
            fl = s.r.random() < .5
            sh = s.r.uniform(-wob, wob, 2)
            sc = (scale[c], scale[c + 1]) if scale is not None else (1, 1)
            g = min(.018, (y1 - y0) * .2)
            P, N, T, C = [], [], [], []
            lv = [(y0, 0, 1), (y0 + g, 1, 0), (y1, 1, 0)] if joints else [(y0, 1, 0), (y1, 1, 0)]
            for y, out, jo in lv:
                f = (y - y0) / (y1 - y0)
                k = sc[0] + (sc[1] - sc[0]) * f
                q = np.vstack([ring, ring[:1]]) * k - np.vstack([normals, normals[:1]]) * (groove if jo else 0) + sh * (1 if not jo else 0)
                P.append(np.stack([x + q[:, 0], np.full(n + 1, y), z + q[:, 1]], 1))
                N.append(np.stack([np.append(normals[:, 0], normals[0, 0]), np.zeros(n + 1), np.append(normals[:, 1], normals[0, 1])], 1))
                vv = min(1, f * min(1, (y1 - y0) / rg.h) if not joints else f)
                T.append(rg.uv(off + (per if not fl else per[-1] - per) * ku, np.full(n + 1, vv * rg.h)))
                C.append(np.repeat((np.asarray(t) * (.5 if jo else 1) * np.ones(3))[None], n + 1, 0))
            m = n + 1
            tri = [q for i in range(len(lv) - 1) for j in range(n) for q in ((i * m + j, i * m + j + 1, (i + 1) * m + j + 1), (i * m + j, (i + 1) * m + j + 1, (i + 1) * m + j))]
            s.add(np.concatenate(P), np.concatenate(N), np.concatenate(T), tri, np.concatenate(C))

    def scree(s, outline, y, reg=None, rise=.05, rough=.03, rings=3, tone=None, slope=(0, 0), seed_h=None):
        """Broken top over a horizontal outline (n, 2) of (x, z), star-shaped: a crumbled surface, higher inside. y: number or one per point."""
        reg = reg or regions()['fracture']
        o = np.asarray(outline, float)
        n = len(o)
        c = o.mean(0)
        yy = np.broadcast_to(np.asarray(y, float), (n,))
        P = [np.array([[c[0], yy.mean() + rise, c[1]]])]
        for k in range(1, rings + 1):
            f = k / rings
            q = c + (o - c) * f
            h = yy * f + yy.mean() * (1 - f) + rise * (1 - f ** 2) + (s.r.uniform(-rough, rough, n) if k < rings else 0)
            P.append(np.stack([q[:, 0], h, q[:, 1]], 1))
        P = np.concatenate(P)
        tri = [(0, 1 + i, 1 + (i + 1) % n) for i in range(n)]
        for k in range(1, rings):
            a, b = 1 + (k - 1) * n, 1 + k * n
            for i in range(n):
                j = (i + 1) % n
                tri += [(a + i, b + i, b + j), (a + i, b + j, a + j)]
        tri = np.array(tri)
        g = np.cross(P[tri[:, 1]] - P[tri[:, 0]], P[tri[:, 2]] - P[tri[:, 0]])
        g = np.where(g[:, 1:2] < 0, -g, g)
        N = np.zeros_like(P)
        for j in range(3):
            np.add.at(N, tri[:, j], g)
        d = P[:, [0, 2]] - c
        ext = np.ptp(d, axis=0)
        k = min(1, (reg.w - .02) / ext[0], (reg.h - .02) / ext[1])
        o2 = [s.r.uniform(0, max(0, (reg.w if i == 0 else reg.h) - .02 - ext[i] * k)) for i in (0, 1)]
        s.add(P, N, reg.uv(.01 + o2[0] + (d[:, 0] - d[:, 0].min()) * k, .01 + o2[1] + (d[:, 1] - d[:, 1].min()) * k), tri, s.tone(.06) if tone is None else tone)

    def nail(s, p, d, R=.03, h=None, tone=1.0, reg=None):
        """Forged nail head: a low four-sided pyramid on a plate edge."""
        d = unit(d)
        h = h or R * .55
        t = unit(np.cross(d, (0, 1, 0) if abs(d[1]) < .9 else (1, 0, 0)))
        a = s.r.uniform(-.2, .2)
        t = t * math.cos(a) + np.cross(d, t) * math.sin(a)
        w = np.cross(d, t)
        q = [np.asarray(p) + (t * x + w * y) * R for x, y in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
        top = np.asarray(p) + d * h
        reg = reg or regions()['plate']
        o = s.r.uniform(.05, .3, 2)
        for i in range(4):
            j = (i + 1) % 4
            n = unit(np.cross(q[j] - q[i], top - q[i]))
            n = n if n @ d > 0 else -n
            s.add([q[i], q[j], top], n, reg.uv([o[0], o[0] + 2 * R, o[0] + R], [o[1], o[1], o[1] + R]), [(0, 1, 2)], tone, shade=False)

    def chain(s, a, b, sag=.12, link=.11, wire=.013, tone=.9, seg=6, sides=3):
        """Hanging chain between two points; links are flat rings, every second one turned."""
        a, b = np.asarray(a, float), np.asarray(b, float)
        t = np.linspace(0, 1, 60)[:, None]
        c = a + (b - a) * t
        c[:, 1] -= sag * 4 * (t * (1 - t))[:, 0]
        cum = np.append(0, np.cumsum(np.linalg.norm(np.diff(c, axis=0), axis=1)))
        n = max(2, int(round(cum[-1] / (link * .74))))
        q = (np.arange(n) + .5) / n * cum[-1]
        P = np.stack([np.interp(q, cum, c[:, j]) for j in range(3)], 1)
        D = unit(np.stack([np.interp(q + .01, cum, c[:, j]) - np.interp(q - .01, cum, c[:, j]) for j in range(3)], 1))
        ang = np.linspace(0, 2 * math.pi, seg, endpoint=False) + math.pi / seg
        reg = regions()['iron1']
        for i in range(n):
            x = unit(np.cross(D[i], (0, 1, .01)))
            y = np.cross(D[i], x)
            w = x if i % 2 else y
            v = y if i % 2 else x
            Pc, N, T = [], [], []
            for k in range(seg + 1):
                e = ang[k % seg]
                o = P[i] + D[i] * math.cos(e) * link / 2 + w * math.sin(e) * link * .3
                rad = unit(D[i] * math.cos(e) + w * math.sin(e))
                for h in range(sides):
                    f = h * 2 * math.pi / sides + math.pi / 4
                    nn = rad * math.cos(f) + v * math.sin(f)
                    Pc.append(o + nn * wire); N.append(nn); T.append((k * .04, h * .02))
            T = np.array(T)
            tri = [z for k in range(seg) for h in range(sides) for z in ((k * sides + h, k * sides + (h + 1) % sides, (k + 1) * sides + (h + 1) % sides), (k * sides + h, (k + 1) * sides + (h + 1) % sides, (k + 1) * sides + h))]
            s.add(Pc, N, reg.uv(.1 + T[:, 0], T[:, 1]), tri, tone, shade=False)


class _Frame:
    def __init__(s, m, R, t):
        s.m, s.R, s.v = m, R, t

    def __enter__(s):
        s.old = s.m.M, s.m.t
        s.m.t = s.m.t + s.m.M @ s.v
        s.m.M = s.m.M @ s.R
        return s.m

    def __exit__(s, *_):
        s.m.M, s.m.t = s.old
