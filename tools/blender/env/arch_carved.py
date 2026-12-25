"""Pillars, stairs, railings, buttress, facade and the rim of the arena."""
import math

import numpy as np

from arch_geo import A3, regions, rot, unit
from arch_mason import (BACK, FRONT, UP, Arch, Side, ashlar, bell, collar, colonette, coping, corbels, courses, ends, infill, lid, line, moulding, nails_on, part, pier, plinth, ruined, string, topping)
from arch_paving import value
from arch_rocks import noise3
from arch_walls import ORDER, arch_mould, sill

Z3 = A3(0, 0, 1)


# --- pillars ---------------------------------------------------------------------------------------------------------------
def lobes(core, shafts, n=4):
    """Outline of a bundle of round shafts: core radius, [(angle, distance, radius)]. Returns points and normals (x, z)."""
    C = [(0, 0, core)] + [(math.sin(a) * d, math.cos(a) * d, r) for a, d, r in shafts]
    th = np.linspace(0, 2 * math.pi, 1440, endpoint=False)
    d = np.stack([np.sin(th), np.cos(th)], 1)
    best, who = np.zeros(len(th)), np.zeros(len(th), int)
    for i, (x, y, r) in enumerate(C):
        b = d @ (x, y)
        q = b * b - (x * x + y * y - r * r)
        t = np.where(q > 0, b + np.sqrt(np.maximum(q, 0)), 0)
        on = t > best
        best, who = np.where(on, t, best), np.where(on, i, who)
    ed = np.nonzero(who != np.roll(who, 1))[0]
    P, N = [], []
    for k, a in enumerate(ed):
        b = ed[(k + 1) % len(ed)]
        b = b if b > a else b + len(th)
        m = max(2, n if who[a % len(th)] else 2)
        for f in range(m):
            i = int(a + (b - a) * (f + .0) / m) % len(th)
            p = d[i] * best[i]
            c = C[who[i]]
            nn = unit(p - np.array(c[:2]))
            if f == 0:                                                   # crease between two shafts
                j = (i - 2) % len(th)
                nn = unit(nn + unit(d[j] * best[j] - np.array(C[who[j]][:2])))
            P.append(p); N.append(nn)
    return np.array(P), np.array(N)


BUNDLE = lobes(.5, [(k * math.pi / 2, .5, .235) for k in range(4)] + [(k * math.pi / 2 + math.pi / 4, .5, .15) for k in range(4)], 4)


def ring(m, R, prof, reg='cope', stone=.8, grow=1.0, **kw):
    """Moulding around an outline. prof = (outwards, y)."""
    P, N = R
    q = np.vstack([P, P[:1]]) * grow
    n = np.vstack([N, N[:1]])
    m.sweep(np.stack([q[:, 0], np.zeros(len(q)), q[:, 1]], 1), np.stack([n[:, 0], np.zeros(len(q)), n[:, 1]], 1), UP, prof, regions()[reg], stone=stone, **kw)


def octagon(m, a, b, prof, reg='cope', tone=None):
    """Eight-sided step: long sides at distance a, corners cut so that the diagonal sides lie at b."""
    k = b * math.sqrt(2) - a
    q = [(k, a), (a, k), (a, -k), (k, -a), (-k, -a), (-a, -k), (-a, k), (-k, a)]
    pr = np.asarray(prof, float)
    R = regions()[reg]
    ln = np.append(0, np.cumsum(np.linalg.norm(np.diff(pr, axis=0), axis=1)))
    kv = min(1, (R.h - .008) / ln[-1])
    for i in range(8):
        p, s = np.array(q[i - 1]), np.array(q[i])
        n = unit(np.array([p[0] + s[0], p[1] + s[1]]))
        t = m.tone(.09) if tone is None else tone
        l = np.linalg.norm(s - p)
        o = m.r.uniform(.1, max(.11, R.w - l - .3))
        w = unit(s - p)
        g = math.tan(math.pi / 8)
        for j in range(len(pr) - 1):
            (d0, y0), (d1, y1) = pr[j], pr[j + 1]
            nn = unit(A3(n[0] * (y1 - y0), d0 - d1, n[1] * (y1 - y0)))
            c = [p + n * d0 - w * d0 * g, s + n * d0 + w * d0 * g, s + n * d1 + w * d1 * g, p + n * d1 - w * d1 * g]
            u = [-d0 * g, l + d0 * g, l + d1 * g, -d1 * g]
            dy = m.r.uniform(-.004, .004)
            m.add([(c[0][0], y0, c[0][1]), (c[1][0], y0, c[1][1]), (c[2][0], y1 + dy, c[2][1]), (c[3][0], y1 + dy, c[3][1])], nn, R.uv(np.array(u) + o, .004 + kv * np.array([ln[j], ln[j], ln[j + 1], ln[j + 1]])), [(0, 1, 2), (0, 2, 3)], t)
    return q


def pillar_foot(m, wax=True):
    octagon(m, 1.2, 1.12, [(0, 0), (0, .24), (-.03, .28), (-.2, .3)])
    octagon(m, 1.02, .95, [(0, .28), (0, .46), (-.03, .5), (-.3, .52)])
    ring(m, BUNDLE, [(.21, .5), (.23, .54), (.225, .6), (.17, .64), (.12, .655)], 'roll', loose=.004)
    ring(m, BUNDLE, [(.12, .655), (.085, .7), (.1, .75)], 'roll', stone=0, tone=.85)
    ring(m, BUNDLE, [(.1, .75), (.13, .78), (.125, .83), (.06, .87), (.0, .9)], 'roll', loose=.004)


def iron_band(m, y, h=.1):
    ring(m, BUNDLE, [(-.02, y - .01), (.025, y), (.03, y + h), (-.02, y + h + .01)], 'iron0', stone=0, tone=1.0)
    P, N = BUNDLE
    for k in range(8):
        a = k * math.pi / 4
        d = A3(math.sin(a), 0, math.cos(a))
        x = (.735 if k % 2 == 0 else .65) + .025
        m.nail(d * x + UP * (y + h / 2), d, .05, .045)


def shaft_courses(m, y0, y1, h=.58):
    ys = courses(m.r, y0, y1, h, vary=.12)
    m.shaft(BUNDLE[0], BUNDLE[1], ys, wob=.008, groove=.016)
    return ys


def pillar(m):
    r = m.r
    pillar_foot(m)
    shaft_courses(m, .9, 5.02)
    iron_band(m, 2.35, .12)
    ring(m, BUNDLE, [(-.02, 4.9), (.05, 4.93), (.06, 4.98), (.05, 5.03), (-.0, 5.06)], 'roll', stone=0)
    ring(m, BUNDLE, [(.0, 5.05), (.02, 5.2), (.09, 5.36), (.21, 5.5), (.22, 5.54)], 'dark', stone=0, sub=None)
    # stone leaves folded like dripping wax under the abacus
    for k in range(8):
        a = k * math.pi / 4 + math.pi / 8
        d = A3(math.sin(a), 0, math.cos(a))
        x = .62
        m.tube([d * (x + .0) + UP * 5.08, d * (x + .06) + UP * 5.26, d * (x + .2) + UP * 5.42, d * (x + .25) + UP * 5.36], [.05, .075, .06, .02], 5, regions()['dark'], tone=1.05)
    octagon(m, .98, .92, [(-.1, 5.5), (.02, 5.54), (.02, 5.66), (.1, 5.74), (.12, 5.8), (.12, 5.93), (.04, 6.0)])
    m.cap([(x, 5.99, z) for x, z in _oct(1.02, .96)], UP, regions()['dark'], .5)


def _oct(a, b):
    k = b * math.sqrt(2) - a
    return [(k, a), (a, k), (a, -k), (k, -a), (-k, -a), (-a, -k), (-a, k), (-k, a)]


def split_top(m, outline, y, f, rings=4):
    """Break across a shaft. f: height of the surface at (x, z). Points of neighbouring rings stand between each other, so no lines
    run to the middle, and every facet keeps its own light."""
    r = m.r
    n = len(outline)
    c = outline.mean(0)
    per = np.linspace(0, 1, n, endpoint=False)
    P, first = [np.column_stack([outline[:, 0], y, outline[:, 1]])], [0]
    counts = [n]
    for k in range(1, rings):
        g = 1 - k / rings
        w = max(5, int(round(n * g * .8)))
        at = (np.arange(w) + r.uniform(0, 1) + r.uniform(-.28, .28, w)) / w % 1
        at.sort()
        q = np.stack([np.interp(at, np.append(per, 1), np.append(outline[:, a], outline[0, a])) for a in (0, 1)], 1)
        q = c + (q - c) * (g + r.uniform(-.045, .045, w))[:, None]
        first.append(first[-1] + counts[-1]); counts.append(w)
        P.append(np.column_stack([q[:, 0], f(q), q[:, 1]]))
    first.append(first[-1] + counts[-1])
    P.append(np.array([[c[0], float(f(c[None])[0]), c[1]]]))
    P = np.concatenate(P)
    ang = np.arctan2(P[:, 0] - c[0], P[:, 2] - c[1])
    tri = []
    for k in range(rings - 1):                                          # zip two rings of different count by angle
        A, B = (np.arange(first[e], first[e] + counts[e]) for e in (k, k + 1))
        A, B = A[np.argsort(ang[A])], B[np.argsort(ang[B])]
        i = j = 0
        while i < len(A) or j < len(B):
            ai = ang[A[(i + 1) % len(A)]] + (2 * math.pi if i + 1 >= len(A) else 0) if i < len(A) else 99
            bj = ang[B[(j + 1) % len(B)]] + (2 * math.pi if j + 1 >= len(B) else 0) if j < len(B) else 99
            if ai <= bj:
                tri.append((A[i % len(A)], A[(i + 1) % len(A)], B[j % len(B)])); i += 1
            else:
                tri.append((A[i % len(A)], B[(j + 1) % len(B)], B[j % len(B)])); j += 1
    B = np.arange(first[rings - 1], first[rings - 1] + counts[-1])
    B = B[np.argsort(ang[B])]
    tri += [(B[i], B[(i + 1) % len(B)], first[rings]) for i in range(len(B))]
    tri = np.array(tri)
    g = np.cross(P[tri[:, 1]] - P[tri[:, 0]], P[tri[:, 2]] - P[tri[:, 0]])
    g = np.where(g[:, 1:2] < 0, -g, g)
    keep = np.linalg.norm(g, axis=1) > 1e-7
    tri, g = tri[keep], unit(g[keep])
    F = regions()['fracture']
    Q = P[tri].reshape(-1, 3)
    soft = np.zeros_like(P)
    for j in range(3):
        np.add.at(soft, tri[:, j], g)
    N = unit(np.repeat(g, 3, 0) * .6 + unit(soft + 1e-9)[tri].reshape(-1, 3) * .4)
    steep = 1 - np.clip(g[:, 1], 0, 1)
    tone = np.repeat((.92 - .24 * steep + r.uniform(-.07, .07, len(g))), 3)[:, None] * np.ones(3)
    U = Q[:, [0, 2]] - c + .6
    m.add(Q, N, F.uv(np.clip(U[:, 0] * .92 + Q[:, 1] * .02, .01, F.w - .01), np.clip(U[:, 1] * .92, .01, F.h - .01)), np.arange(len(Q)).reshape(-1, 3), tone)


def broken_pillar(top, lean, chunks):
    """Stump of a pillar: split along a slanting plane, bits of the drum around its foot."""
    def make(m):
        r = m.r
        pillar_foot(m)
        P, N = BUNDLE
        y1 = top - (1.05 if top > 2 else .55)                           # where the break begins
        if y1 > 1.2:
            shaft_courses(m, .9, y1)
        else:
            y1 = .9
        a = math.pi * (.78 if top > 2 else 1.3)                         # the splinter stands at the back, the break falls towards the front
        d = np.array([math.sin(a), math.cos(a)])
        # sheared off along a slanting plane; one tall splinter of the shaft is left at the edge
        side = np.array([d[1], -d[0]])
        room = top - y1 - .1

        def crown(q):
            q3 = np.column_stack([q[:, 0], q[:, 0] * 0, q[:, 1]])
            u, v = q @ d + .08 * noise3(q3, 71, 1.8, 2), q @ side + .08 * noise3(q3, 72, 2.0, 2)
            low = .04 + room * (.56 if top > 2 else .4) * np.clip(.44 + u * lean, 0, 1)
            shard = np.clip((u - .22) / .07, 0, 1) * np.clip((v + .4) / .08, 0, 1) * np.clip((.16 - v) / .1, 0, 1)
            step = .05 * np.floor((v * .9 + u * .35) / .3)               # beds of the stone
            return y1 + np.clip(low + step + shard * room * (.5 + .22 * np.clip(-v * 2, -1, 1)) + .016 * noise3(q3, 73, 5, 2), .04, room + .1)
        h = crown(P)
        h += top - h.max()
        q = np.vstack([P, P[:1]])
        n = np.vstack([N, N[:1]])
        hh = np.append(h, h[0])
        per = np.append(0, np.cumsum(np.linalg.norm(np.diff(q, axis=0), axis=1)))
        reg = regions()['drum0']
        k = len(q)
        V = np.concatenate([np.stack([q[:, 0], np.full(k, y1), q[:, 1]], 1) - np.stack([n[:, 0], np.zeros(k), n[:, 1]], 1) * .014, np.stack([q[:, 0], np.full(k, y1 + .02), q[:, 1]], 1), np.stack([q[:, 0], hh, q[:, 1]], 1)])
        f = min(1, 3.95 / per[-1])
        m.add(V, np.tile(np.stack([n[:, 0], np.zeros(k), n[:, 1]], 1), (3, 1)), reg.uv(np.tile(per * f, 3), np.concatenate([np.zeros(k), np.full(k, .02), np.minimum(.7, hh - y1)])), [t for g in (0, 1) for j in range(k - 1) for t in ((g * k + j, g * k + j + 1, (g + 1) * k + j + 1), (g * k + j, (g + 1) * k + j + 1, (g + 1) * k + j))], m.tone(.06))
        split_top(m, P, h, lambda q, c=h - crown(P): crown(q) + c.mean())
        if top > 2:
            iron_band(m, 1.42)
        for x, z, s, y in chunks:
            m.stone((x, y, z), np.array([.42, .3, .34]) * s, rot(r.uniform(-90, 90), r.uniform(-25, 25), r.uniform(-25, 25)), chip=.8)
    return make


def pillar_drum(m):
    """A fallen drum on its side, half a turn sunk, one end split."""
    r = m.r
    P, N = BUNDLE
    P = P * .675
    # built upright, then tipped over: axis along X
    with m.at(0, .5, 0, roll=0):
        old = m.M, m.t
        R = rot(9, 0, 90 + 3)
        m.M, m.t = old[0] @ R, old[1]
        h = .56
        m.shaft(P, N, [-h, .02, h * .72], wob=.012, groove=.02)
        q = P + r.uniform(-.02, .02, P.shape)
        top = h * .72 + np.clip(.12 + P[:, 0] * .2 + r.uniform(-.07, .07, len(P)), 0, .3)
        ring(m, (P, N), [(-.03, -h), (.045, -h + .01), (.075, -h + .07), (.07, -h + .13), (.03, -h + .17), (.045, -h + .2), (.02, -h + .235), (-.02, -h + .24)], 'roll', stone=0, hard=35, tone=1.05)      # the moulding that sat on the foot
        k = len(P)
        reg = regions()['drum1']
        per = np.append(0, np.cumsum(np.linalg.norm(np.roll(P, -1, 0) - P, axis=1)))
        V = np.concatenate([np.stack([P[:, 0], np.full(k, h * .72), P[:, 1]], 1), np.stack([P[:, 0], top, P[:, 1]], 1)])
        V = np.concatenate([V[:k], V[:1], V[k:], V[k:k + 1]])
        nn = np.stack([np.append(N[:, 0], N[0, 0]), np.zeros(k + 1), np.append(N[:, 1], N[0, 1])], 1)
        m.add(V, np.tile(nn, (2, 1)), reg.uv(np.tile(per * min(1, 3.9 / per[-1]), 2), np.concatenate([np.full(k + 1, .3), .3 + np.append(top, top[0]) - h * .72])), [t for j in range(k) for t in ((j, j + 1, k + 2 + j), (j, k + 2 + j, k + 1 + j))], 1.0)
        m.scree(P, top, rise=.05, rough=.05, rings=3, tone=1.0)
        m.cap([(x, -h, z) for x, z in P], -UP, regions()['fracture'], .95)
        m.M, m.t = old
    m.stone((-.52, .08, .5), (.26, .18, .22), rot(30, 14, 8), chip=.8)
    m.stone((.45, .07, -.52), (.3, .16, .2), rot(-50, 5, 12), chip=.8)


def pillar_slim(m):
    r = m.r
    B = lobes(.255, [(k * math.pi / 2, .26, .1) for k in range(4)], 4)
    octagon(m, .55, .52, [(0, 0), (0, .2), (-.03, .24), (-.14, .26)])
    octagon(m, .44, .41, [(0, .24), (0, .38), (-.02, .42), (-.14, .44)])
    ring(m, B, [(.11, .42), (.125, .46), (.11, .52), (.05, .55), (.045, .6), (.065, .63), (.05, .67), (0, .7)], 'roll', stone=0, loose=.003)
    m.shaft(B[0], B[1], courses(r, .7, 4.3, .62), wob=.006)
    for y in (2.3,):
        ring(m, B, [(-.01, y - .05), (.045, y - .02), (.06, y + .03), (.045, y + .08), (-.01, y + .11)], 'roll', stone=0)
    ring(m, B, [(-.01, 4.24), (.04, 4.27), (.04, 4.31), (0, 4.34), (.02, 4.46), (.09, 4.58), (.15, 4.64)], 'dark', stone=0)
    octagon(m, .46, .43, [(-.06, 4.6), (.02, 4.64), (.02, 4.72), (.08, 4.8), (.08, 4.93), (.02, 5.0)])
    m.cap([(x, 4.99, z) for x, z in _oct(.48, .45)], UP, regions()['dark'], .5)


# --- stairs -------------------------------------------------------------------------------------------------------------------
def stairs(w):
    def make(m):
        r = m.r
        R = regions()
        ys, z = np.arange(11) * .15, lambda i: 1.5 - .3 * i
        for i in range(10):
            cut = [-w / 2]
            while cut[-1] < w / 2 - 1.3:
                cut.append(cut[-1] + r.uniform(.6, 1.2))
            cut.append(w / 2)
            for a, b in zip(cut, cut[1:]):
                dy, dz = r.uniform(-.008, .003), r.uniform(-.012, .008)
                t = m.tone(.1)
                y0, y1, zf = ys[i] - .02, ys[i + 1] + dy, z(i) + dz
                k = max(2, int((b - a) / .22))
                x = np.linspace(a + .004, b - .004, k + 1)
                way = lambda x: math.exp(-(((x + 1) % 2 - 1) / .5) ** 2) if w > 3 else math.exp(-(x / .55) ** 2)
                dip = np.array([way(q) for q in x]) * .022
                nib = np.where(r.random(k + 1) < .13, r.uniform(.02, .05, k + 1), r.uniform(0, .007, k + 1))
                nib[[0, -1]] = np.maximum(nib[[0, -1]], .008)
                rg, tg = R[f'riser{i % 2}'], R[f'tread{(i + i // 3) % 2}']
                u = np.mod(x + 1, 2) if w > 3 else x + 1
                u = (x - x[0]) + min(u[0], 2 - (x[-1] - x[0]) - .005) if w > 3 else u
                u = np.clip(2 - u if (i * 7 // 3 + (a > 0)) % 2 else u, .004, 1.996)   # mirrored rows: chips do not line up
                n = k + 1
                rows = [(y0 * np.ones(n), zf * np.ones(n), rg, .003, (0, 0, 1)), (y1 - .022 - dip * .6 - nib * .8, zf - nib * .15, rg, .165, (0, 0, 1))]
                P = np.concatenate([np.stack([x, q[0], q[1]], 1) for q in rows])
                m.add(P, (0, 0, 1), rg.uv(np.tile(u, 2), np.repeat([.003, .165], n)), [q for j in range(k) for q in ((j, j + 1, n + j + 1), (j, n + j + 1, n + j))], t)
                T = [(y1 - .022 - dip * .6 - nib * .8, zf - nib * .15, .003), (y1 - dip * .8 - nib * .15, zf - .022 - nib, .03), (y1 - dip, np.full(n, zf - .15), .15), (np.full(n, y1 - .004), np.full(n, zf - .325), .317)]
                P = np.concatenate([np.stack([x, q[0], q[1]], 1) for q in T])
                N = np.concatenate([np.tile(unit(A3(0, 1, .8)), (n, 1)), np.tile(UP, (3 * n, 1))])
                m.add(P, N, tg.uv(np.tile(u, 4), np.repeat([q[2] for q in T], n)), [q for g in range(3) for j in range(k) for q in ((g * n + j, g * n + j + 1, (g + 1) * n + j + 1), (g * n + j, (g + 1) * n + j + 1, (g + 1) * n + j))], np.asarray(t) * 1.05)
        for s in (-1, 1):                                               # cheeks
            S = Side((s * (w / 2 - .004), 0, 0), 90 * s)
            for c in range(5):
                zz = [z(2 * c), z(2 * c + 2)]
                top = ys[2 * c + 1]
                u = [-zz[0], -zz[1]] if s > 0 else [zz[1], zz[0]]
                n = max(1, int(round(top / .42)))
                for e in range(n):
                    m.face([S.p(u[0], top * e / n), S.p(u[1], top * e / n), S.p(u[1], top * (e + 1) / n), S.p(u[0], top * (e + 1) / n)], S.N, _pick(m, .6), joint=.015)
                u2 = [-(zz[0] - .3), -zz[1]] if s > 0 else [zz[1], zz[0] - .3]
                m.face([S.p(u2[0], top), S.p(u2[1], top), S.p(u2[1], top + .15), S.p(u2[0], top + .15)], S.N, _pick(m, .4), joint=.012)
        ashlar(m, Side((0, 0, -1.5), 180), -w / 2, w / 2, courses(r, 0, 1.49, .38), 0, joint=.02)
    return make


def _pick(m, w):
    from arch_geo import pick
    return pick(m.r, w)


def stair_side(m):
    """Raking parapet with a newel at each end; the lower one wears a nail."""
    r = m.r
    lo, hi = (1.18, .62), (-1.2, 1.5)                                   # z, height of the wall below the coping
    f = lambda z: lo[1] + (hi[1] - lo[1]) * (lo[0] - z) / (lo[0] - hi[0])
    k = 5
    zz = np.linspace(lo[0], hi[0], k + 1)
    for s in (-1, 1):
        S = Side((0, 0, 0), 90 * s)
        for a, b in zip(zz, zz[1:]):
            c = m.r.uniform(.4, .6)
            u0, u1, h0, h1 = (-a, -b, f(a), f(b)) if s > 0 else (b, a, f(b), f(a))
            m.face([S.p(u0, 0, .12), S.p(u1, 0, .12), S.p(u1, h1 * c, .12), S.p(u0, h0 * c, .12)], S.N, _pick(m, .5), joint=.02)
            m.face([S.p(u0, h0 * c, .12), S.p(u1, h1 * c, .12), S.p(u1, h1, .12), S.p(u0, h0, .12)], S.N, _pick(m, .5), joint=.02)
    P = np.array([(0, f(lo[0]), lo[0]), (0, f(hi[0]), hi[0])])
    d = unit(P[1] - P[0])
    up = np.cross(d, A3(1, 0, 0))
    up = up if up[1] > 0 else -up
    m.sweep(P, A3(1, 0, 0), up, [(-.1, -.03), (-.17, .02), (-.165, .1), (-.08, .16), (.08, .16), (.165, .1), (.17, .02), (.1, -.03)][::-1], regions()['cope'], stone=.62, loose=.006, sub=.3, hard=50)
    for z, h, spike in ((1.32, .92, True), (-1.33, 1.72, False)):
        pier(m, 0, z, .3, .33, [0, h * .5, h - .1] if h < 1 else courses(r, 0, h - .1, .42), proud=.005)
        collar(m, 0, z, .29, .32, [(-.02, h - .12), (.03, h - .08), (.03, h), (-.06, h + .08)])
        topping(m, 0, z, .17, .2, h + .08, .06 if spike else .1)
        if spike:
            m.tube([(0, h + .1, z), (.006, h + .24, z), (.0, h + .36, z)], [.035, .03, .004], 6, regions()['iron0'])
            m.nail((0, h + .12, z), UP, .07, .05)


# --- railings ------------------------------------------------------------------------------------------------------------------
def railing_stone(m):
    r = m.r
    R = regions()
    for S in (FRONT, BACK):
        moulding(m, S, -1, 1, [(.115, 0), (.115, .1), (.07, .15), (.0, .17)], 'cope', stone=.9)
    m.sweep(line(FRONT, -1, 1), FRONT.N, UP, [(-.07, .8), (-.12, .85), (-.12, .93), (-.06, .995), (.06, 1.0), (.12, .94), (.12, .85), (.07, .8)][::-1], R['cope'], stone=.8, sub=.3, loose=.006, caps=(True, True), hard=50, ends='flush')
    m.panel([(-1, .8, .07), (1, .8, .07), (1, .8, -.07), (-1, .8, -.07)], R['dark'], -UP, tone=.7)
    for i in range(6):                                                  # slim bells stacked on their mouths
        x = -.835 + i * .334
        t = np.ones(3) * r.uniform(.85, 1.08)
        pr = [(.085, .13), (.085, .2), (.05, .24), (.075, .32), (.068, .42), (.045, .55), (.03, .62), (.05, .66), (.03, .7), (.075, .77), (.075, .82)]
        if i == 3:
            pr = pr[:5] + [(.03, .5), (0, .47)]
        m.lathe(x, 0, pr, 7, R['dark'], tone=t, hard=45, wob=.01)


def railing_timber(m):
    r = m.r
    R = regions()
    for i, (x, h) in enumerate(((-.93, 1.1), (.0, 1.04), (.93, 1.08))):
        m.stone((x, h / 2, 0), (.115, h, .115), rot(r.uniform(-6, 6), 0, r.uniform(-2.2, 2.2)), tone=m.tone(.1), bevel=.012, jitter=.006, chip=.2, big=.05, regs=_boards(R, i))
        m.nail((x, h + .0, 0), UP, .045, .03)
    for y, a, b in ((.9, 0, 0), (.42, 1.2, -.8)):
        with m.at(0, y, .0, 0, 0, a * .6):
            m.stone((0, 0, .01), (2.0, .1, .05), tone=m.tone(.1), bevel=.01, jitter=.005, chip=.25, big=.05, regs=_boards(R, 1, False))
    # iron chain where the middle rail has gone soft, spikes through the posts
    for x in (-.93, 0, .93):
        for y in (.9, .43):
            m.nail((x + .02, y, .062), Z3, .028, .02)
    m.chain((-.9, .72, .05), (-.02, .7, .05), sag=.1, link=.1, wire=.012)


def _boards(R, i, upright=True):
    from arch_walls import _plank
    return _plank(R, i) if upright else {k: R[f'plank{i % 4}'] for k in 'xXyYzZ'}


# --- fallen and free-standing work ------------------------------------------------------------------------------------------------
CORNICE = [(-.42, 0), (.16, 0), (.18, .12), (.24, .2), (.24, .28), (.36, .42), (.43, .47), (.43, .62), (.38, .68), (.1, .76), (-.42, .74)]


def lump(m, a, b, k=1.0, regs='cope'):
    """Length of cornice lying in the local frame, broken at both ends."""
    r = m.r
    pr = np.array(CORNICE) * k
    n = 5
    path = np.stack([np.linspace(a, b, n), np.zeros(n), np.zeros(n)], 1)
    # three strips of the profile, each with its own stone face: weathering, moulded front, the bed that nobody sees
    R = regions()
    for q, g, sc in ((pr[7:11], R['slab%d' % r.integers(2)], .95), (pr[1:8], R['cope'], .62), (np.vstack([pr[10:], pr[:2]]), R['dark'], .7)):
        m.sweep(path, Z3, UP, q[::-1], g, stone=.62, loose=.014, hard=25, tone=m.tone(.08) * 1.45, scale=sc, caps=(False, False))
    # nail heads on the fascia
    nails_on(m, np.array([(a + .06, .545 * k, 0), (b - .06, .545 * k, 0)]), np.array([UP, UP]), .43 * k, 0, every=.17, R=.05 * k, h=.035, skip=.25, tone=1.0)
    c = pr.mean(0)
    for x, s in ((a, -1), (b, 1)):                                      # broken ends
        q = np.stack([np.full(len(pr), x), pr[:, 1], pr[:, 0]], 1)
        mid = A3(x + s * r.uniform(.05, .14), c[1] + r.uniform(-.08, .08), c[0] + r.uniform(-.08, .08))
        half = (q + mid) / 2 + r.uniform(-.045, .045, q.shape) + A3(s * .03, 0, 0)
        V = np.vstack([mid[None], half, q])
        k2 = len(q)
        F = regions()['fracture']
        tri = [(0, 1 + i, 1 + (i + 1) % k2) for i in range(k2)] + [t for i in range(k2) for t in ((1 + i, 1 + k2 + i, 1 + k2 + (i + 1) % k2), (1 + i, 1 + k2 + (i + 1) % k2, 1 + (i + 1) % k2))]
        N = np.tile(A3(s, 0, 0), (len(V), 1)) + r.uniform(-.35, .35, V.shape)
        m.add(V, N, F.uv(.02 + (V[:, 2] + .5) * .95, .02 + np.clip(V[:, 1], 0, .8) * 1.1), tri, 1.05)


def cornice_broken(m):
    r = m.r
    with m.at(-.72, .02, -.02, yaw=4, pitch=0, roll=3.5):
        lump(m, -1.25, 1.2, 1.0)
    with m.at(1.24, .1, .0, yaw=-9, pitch=-9, roll=-13):
        lump(m, -.62, .6, .86)
    with m.at(-.95, .74, -.08, yaw=-7, pitch=8, roll=-4):               # one lies on top of the other
        lump(m, -.62, .5, .72)
    for x, y, z, s in ((.52, .13, .32, .9), (.45, .1, -.28, .7), (.2, .8, -.05, .6), (1.8, .09, .3, .5), (-1.82, .09, .33, .55)):
        m.stone((x, y, z), np.array([.36, .26, .3]) * s, rot(r.uniform(-90, 90), r.uniform(-20, 20), r.uniform(-20, 20)), chip=.8)


def finial(m):
    """A bell upside down on a post, a nail driven through it."""
    R = regions()
    D = R['dark']
    pier(m, 0, 0, .44, .44, [0, .2], proud=.004)
    collar(m, 0, 0, .44, .44, [(.02, .18), (.03, .22), (-.06, .3)])
    m.lathe(0, 0, [(.15, .28), (.13, .36), (.115, .5), (.15, .56), (.16, .6), (.12, .64)], 8, D, tone=np.ones(3), hard=40)
    m.lathe(0, 0, [(.08, .62), (.13, .72), (.16, .86), (.21, 1.0), (.235, 1.04), (.2, 1.07), (.1, 1.05)], 10, D, tone=np.ones(3) * 1.05, hard=50, wob=.03)
    for k in range(4):
        a = k * math.pi / 2 + .5
        d = A3(math.sin(a), 0, math.cos(a))
        m.tube([d * .14 + UP * .74, d * .2 + UP * .84, d * .23 + UP * .8], [.03, .028, .008], 5, D)
    m.tube([(0, 1.0, 0), (.01, 1.3, .0), (.0, 1.6, 0)], [.055, .04, .005], 6, R['iron0'], square=False)
    m.nail((0, 1.05, 0), UP, .1, .07)


def buttress(m):
    """Three stages with steep weatherings; +Z is the free side."""
    r = m.r
    stage = [(0, 2.1, 1.1, .48), (2.35, 3.75, .48, 1.0), (4.0, 4.9, -.12, 1.0)]
    zf = [1.02, .42, -.22]
    ys_all = [courses(r, .5, 2.05, .4), courses(r, 2.4, 3.7, .4), courses(r, 4.0, 4.75, .38)]
    w = [.54, .49, .43]
    for i in range(3):
        F = Side((0, 0, 0), 0)
        a, z = w[i], zf[i]
        ashlar(m, F, -a - .022, a + .022, ys_all[i], z, long=1.2)
        for s in (-1, 1):
            S = Side((0, 0, 0), 90 * s)
            u = (-z, 1.08) if s > 0 else (-1.08, z)
            ashlar(m, S, u[0], u[1], ys_all[i], a, long=1.1)
    # weatherings: steep slabs with a drip edge
    for i, (y0, y1, z0, z1) in enumerate(((2.02, 2.75, 1.1, .4), (3.67, 4.4, .5, -.24))):
        a = w[i] + .05
        n = 3                                                           # overlapping rows of slabs, the lowest has a drip edge
        pitch = math.degrees(math.atan2(y1 - y0 - .1, z0 - z1))
        L = math.hypot(y1 - y0 - .1, z0 - z1) / n
        m.panel([(-a + .02, y0 + .02, z0 - .03), (a - .02, y0 + .02, z0 - .03), (a - .02, y1 - .05, z1), (-a + .02, y1 - .05, z1)], regions()['dark'], unit(A3(0, z0 - z1, y1 - y0)), tone=.4)
        for k in range(n):
            t = (k + .5) / n
            c = A3(0, y0 + .05 + (y1 - y0 - .1) * t, z0 + (z1 - z0) * t)
            cut = [-a, *([0 + r.uniform(-.12, .12)] if k % 2 else [-a * .33 + r.uniform(-.08, .08), a * .4 + r.uniform(-.08, .08)]), a]
            for p, q in zip(cut, cut[1:]):
                sl = regions()[f'slab{int(r.choice([0, 1, 3, 7, 8]))}']
                m.stone(c + A3((p + q) / 2, 0, 0), (q - p - .012, .11, L + .07), rot(r.uniform(-1.5, 1.5), pitch - 5 + r.uniform(-1.5, 1.5), r.uniform(-2, 2)), chip=.5, big=.15, regs={'y': sl, 'Y': sl})
        for s in (-1, 1):
            m.add([(s * a, y0 - .04, z1 - .05), (s * a, y0 - .04, z0), (s * a, y0 + .1, z0), (s * a, y1, z1), (s * a, y1, z1 - .05)], (s, 0, 0), regions()['dark'].uv([.1, .8, .8, .15, .1], [.1, .1, .24, .84, .84]), [(0, 1, 2), (0, 2, 3), (0, 3, 4)], .9)
    # foot
    pr = [(0, 0), (0, .4), (-.0, .44), (-.09, .56)]
    ashlar(m, Side((0, 0, 0), 0), -.6, .6, [0, .24, .46], 1.1)
    for s in (-1, 1):
        S = Side((0, 0, 0), 90 * s)
        ashlar(m, S, *((-1.1, 1.08) if s > 0 else (-1.08, 1.1)), [0, .24, .46], .6)
    collar(m, 0, .01, 1.1, 2.06, [(.05, .45), (.05, .5), (-.02, .62)], sides=(0, 90, 270))
    # gablet and spike
    y = 4.72
    a, z = .47, -.2
    for s in (-1, 1):
        m.sweep(np.array([(s * a, y, 0), (0, y + .52, 0)]), unit(A3(s * .52, .47, 0)), Z3, [(-.03, -1.08), (.05, -1.08), (.07, z + .05), (.0, z + .06), (-.1, z + .02)], regions()['cope'], stone=0, sub=.3, loose=.005, caps=(True, True), scale=.35)
    m.add([(-a, y, z), (a, y, z), (0, y + .5, z)], Z3, regions()['dark'].uv([.2, 1.14, .67], [.1, .1, .6]), [(0, 1, 2)], .95)
    m.lathe(0, z + .1, [(.1, 5.05), (.1, 5.18), (.14, 5.22), (.06, 5.3), (.0, 5.5)], 6, regions()['dark'], tone=np.ones(3), hard=30)
    m.panel([(.5, 0, -1.08), (-.5, 0, -1.08), (-.45, 4.9, -1.08), (.45, 4.9, -1.08)], regions()['dark'], -Z3, tone=.6)


# --- facade --------------------------------------------------------------------------------------------------------------------------
def tower(m, x, top, w=1.35, d=2.0, spire=True):
    """Stair turret that frames the front: three stages, blind lancet, broken or whole spire."""
    r = m.r
    z = .06
    pier(m, x, z, w + .25, d + .25, [0, .42, .8], proud=.006, sides=(0, 90, 270))
    collar(m, x, z, w + .05, d + .05, [(.1, .78), (.1, .85), (-.02, 1.06)], sides=(0, 90, 270))
    S = Side((x, 0, z), 0)
    o = Arch(0, .3, 4.1, 5.5, 6.2)
    y2 = top - 1.0
    ys = courses(r, 1.0, y2, .44, marks=(4.1,))
    ashlar(m, S, -w / 2, w / 2, ys, d / 2, [o] if top > 7 else [], long=1.2)
    for yaw in (90, 270):
        ashlar(m, Side((x, 0, z), yaw), -d / 2, d / 2, ys, w / 2, long=1.3)
    if top > 7:
        infill(m, S, o, ys, d / 2 - .14, .5)
        arch_mould(m, S, o, [(.12, d / 2 - .01), (.12, d / 2 + .05), (.03, d / 2 + .02), (0, d / 2 - .14)], stone=.4, n=4)
        sill(m, S, o, d / 2 - .02, d / 2 + .09, 4.1)
    for y in (3.3, 6.75):
        if y < y2 - .4:
            collar(m, x, z, w, d, [(-.02, y - .05), (.06, y)], 'roll', tone=.85, sides=(0, 90, 270))
            collar(m, x, z, w, d, [(.06, y), (.06, y + .165)], 'nailhead', sides=(0, 90, 270))
            collar(m, x, z, w, d, [(.06, y + .165), (.085, y + .19), (.085, y + .23), (-.02, y + .3)], 'roll', sides=(0, 90, 270))
    if spire:
        collar(m, x, z, w, d, [(-.02, y2 - .05), (.1, y2 + .06), (.1, y2 + .2), (-.02, y2 + .3)])
        for s in (-1, 1):
            for q in (-1, 1):
                m.lathe(x + s * w * .42, z + q * d * .42, [(.1, y2 + .22), (.1, y2 + .5), (.13, y2 + .54), (.0, y2 + .95)], 5, regions()['dark'], tone=np.ones(3), hard=30)
        lid_ = y2 + .24
        m.panel([(x - w / 2, lid_, z + d / 2), (x + w / 2, lid_, z + d / 2), (x + w / 2, lid_, z - d / 2), (x - w / 2, lid_, z - d / 2)], regions()['slab3'], UP, tone=.8)
        n = 8
        q = [(math.sin((i + .5) * math.pi / 4), math.cos((i + .5) * math.pi / 4)) for i in range(n)]
        D = regions()['dark']
        fs = [0, .22, .46, .7, .93]
        for i in range(n):
            a, b = q[i - 1], q[i]
            for f0, f1 in zip(fs, fs[1:]):                               # courses of stone scales, each a little out of line
                v = lambda c, f, k=1.0: A3(x + c[0] * w * .54 * (1 - f) * k, lid_ + 2.2 * f, z + c[1] * w * .62 * (1 - f) * k)
                P = [v(a, f0, 1.05), v(b, f0, 1.05), v(b, f1), v(a, f1)]
                nn = np.cross(P[1] - P[0], P[3] - P[0])
                nn = nn if nn @ A3(a[0] + b[0], .3, a[1] + b[1]) > 0 else -nn
                m.add(P, nn, D.uv(.3 * i % 1.6 + np.array([0, .5 * (1 - f0), .5 * (1 - f1), 0]), np.array([f0, f0, f1, f1]) * .9 + .02), [(0, 1, 2), (0, 2, 3)], m.tone(.12))
                if f0:
                    under = [v(a, f0), v(b, f0), P[1], P[0]]
                    m.add(under, (0, -1, 0), D.uv([.1, .5, .5, .1], [.1, .1, .14, .14]), [(0, 1, 2), (0, 2, 3)], .3)
            m.tube([v(b, 0, 1.06), v(b, .5, 1.03), v(b, .93, 1.0)], [.045, .035, .02], 4, D, caps=(False, False))
        m.lathe(x, z, [(.05, lid_ + 2.0), (.05, lid_ + 2.12), (.11, lid_ + 2.17), (.04, lid_ + 2.24), (0, lid_ + 2.45)], 6, D, tone=np.ones(3), hard=30)
    else:
        c = [(-w / 2, d / 2), (-w * .1, d / 2), (w / 2, d / 2), (w / 2, 0), (w / 2, -d / 2), (0, -d / 2), (-w / 2, -d / 2), (-w / 2, .1)]
        m.scree(np.array(c) + (x, z), y2 + r.uniform(-.0, .3, 8), reg=regions()['rubble'], rise=.3, rough=.14, rings=3)
        for i in range(5):
            m.stone((x + r.uniform(-.5, .5), y2 + .3 + r.uniform(0, .15), z + r.uniform(-.5, .5)), (r.uniform(.35, .6), r.uniform(.25, .36), r.uniform(.3, .5)), rot(r.uniform(-30, 30), r.uniform(-10, 10), r.uniform(-10, 10)), chip=.7)


def facade(m):
    """West front of the drowned abbey: sealed portal under a gable, a wheel window of nails, a bell in the bellcote."""
    r = m.r
    R = regions()
    D = R['dark']
    SP = 2.75                                                           # spring of the portal arches
    door, wheel = Arch(0, 1.55, 0, SP, 4.35), (6.85, 1.35)
    F = FRONT
    zf = .2
    gable = lambda u: 10.1 - abs(u) * .62
    ys = courses(r, .62, 9.3, .44, marks=(4.35,))
    plinth(m, F, -4.7, -2.4, zf, zf + .1)
    plinth(m, F, 2.4, 4.7, zf, zf + .1)
    side = [Arch(-3.45, .52, 1.9, 3.6, 4.6), Arch(3.45, .52, 1.9, 3.6, 4.6)]

    class Wheel:                                                         # round opening for `spans`
        c, sill, apex = 0, wheel[0] - wheel[1] - .1, wheel[0] + wheel[1] + .1
        half = staticmethod(lambda y: math.sqrt(max(0, (wheel[1] + .1) ** 2 - (y - wheel[0]) ** 2)))
    last = ()
    ragged = r.uniform(-.3, .12, 60)
    for i, (y0, y1) in enumerate(zip(ys, ys[1:])):
        lim = min(4.7, max(0, (10.1 - y1) / .62 + (ragged[i] if y1 > 7.2 else 0)))
        lim = 4.7 if y1 < 7.1 else lim
        lo = -lim if y1 < 8.0 else -lim + (1.1 if y1 < 8.6 else .6)      # the left shoulder of the gable has fallen
        if lim < .3:
            break
        from arch_mason import lay, spans
        nx = []
        for sp in spans(lo, lim, y0, y1, [door, Wheel, *side], pad=.06):
            nx += lay(m, F, sp, y0, y1, zf, last, long=1.25, gone=.02)
            for u in (sp[1],) if abs(sp[1] - lo) < .02 and y1 > 7 else ():
                m.panel([(u, y0, -.3), (u, y0, zf), (u, y1, zf), (u, y1, -.3)], R['fracture'], (-1, 0, 0), tone=.9)
            if abs(sp[3] - lim) < .02 and y1 > 7:
                m.panel([(lim, y0, zf), (lim, y0, -.3), (lim, y1, -.3), (lim, y1, zf)], R['fracture'], (1, 0, 0), tone=.9)
        last = nx
        if y1 > 6.9 and i + 1 < len(ys) - 1:                             # stepped tops, seen from above
            y2 = ys[i + 2] if i + 2 < len(ys) else y1
            l2 = min(4.7, max(0, (10.1 - y2) / .62 + ragged[i + 1]))
            lo2 = -l2 if y2 < 8.0 else -l2 + (1.1 if y2 < 8.6 else .6)
            for a, b in ((lo, lo2), (l2, lim)):
                if b - a > .05:
                    m.panel([(a, y1, zf), (b, y1, zf), (b, y1, -.3), (a, y1, -.3)], R['rubble'], UP, tone=.85)
                    if r.random() < .75 and b - a > .2:
                        m.stone(((a + b) / 2, y1 + .12, -.03), (min(.6, b - a), r.uniform(.2, .32), .42), rot(r.uniform(-9, 9), r.uniform(-4, 4), r.uniform(-6, 6)), chip=.7, skip='y')
    # back, plain and dark
    for a, b, h in ((-4.7, -2.4, 6.9), (-2.4, 2.4, 8.0), (2.4, 4.7, 6.9)):
        m.panel([(b, 0, -.3), (a, 0, -.3), (a, h, -.3), (b, h, -.3)], D, -Z3, tone=.6)
    # portal: porch with three stepped orders and closed, nailed leaves
    for k, (g, z0, z1) in enumerate(((.62, .5, .98), (.32, .22, .56), (.02, -.02, .28))):
        o = Arch(0, 1.55 + g, 0, SP, 4.35 + g * .95)
        pr = [(.32, z1 - .02), (.32, z1), (.24, z1 + .06), (.16, z1 + .05), (.12, z1 - .02), (.06, z1 - .03), (0, z1 - .1), (0, z0 - .06)]
        P, O = arch_mould(m, F, o, pr if k == 0 else pr[2:], stone=.8, n=6, foot=.62)
        if k == 0:
            nails_on(m, *o.path(F, 12, legs=False), z1 + .055, .2, every=.32, R=.05, h=.045)
        for s in (-1, 1):
            colonette(m, s * (o.w + .02), z1 + .0, .62, SP, .085, 6)
            m.lathe(s * (o.w + .02), z1 + .0, [(.17, 0), (.17, .4), (.14, .5), (.15, .56), (.1, .64)], 6, D, tone=np.ones(3), hard=40)
    for s in (-1, 1):
        a, b = sorted((s * 1.95, s * 2.5))
        ashlar(m, F, a, b, courses(r, 0, 3.1, .42), .92, long=2)
        S = Side((s * 2.5, 0, 0), 90 * s)
        ashlar(m, S, *((-.92, -.2) if s > 0 else (.2, .92)), courses(r, 0, 3.1, .42), 0, long=2)
        m.sweep(np.array([(s * 2.72, 3.05, 0), (0, 5.95, 0)]), unit(A3(s * .78, .72, 0)), Z3, [(-.05, .15), (.12, .2), (.16, 1.08), (.05, 1.12), (-.05, 1.06), (-.24, 1.02)], R['cope'], stone=.7, caps=(True, True), scale=.45)
        for i in range(6):
            t = .12 + i * .15
            p = A3(s * 2.72 * (1 - t), 3.05 + 2.9 * t, 1.0) + A3(s * .12, .12, 0)
            if (i, s) != (3, 1):
                m.tube([p, p + A3(s * .1, .12, .02), p + A3(s * .19, .1, .02)], [.055, .05, .012], 5, D)
    m.lathe(0, .98, [(.12, 5.86), (.1, 6.0), (.17, 6.06), (.07, 6.14), (.0, 6.5)], 6, D, tone=np.ones(3), hard=30)
    P, O = Arch(0, 2.17, 0, SP, 4.94).path(F, 9, legs=False)            # spandrel between arch and gable
    for i in range(len(P) - 1):
        q = [P[i], P[i + 1]]
        up = lambda v: 3.05 + (1 - abs(v[0]) / 2.72) * 2.9
        c = [A3(v[0], h, .96) for v, h in ((q[0], q[0][1] - .1), (q[1], q[1][1] - .1), (q[1], up(q[1])), (q[0], up(q[0])))]
        m.add(c, Z3, D.uv([(v[0] + 2.2) * .5 for v in c], [min(1.13, (v[1] - 2.8) * .36) for v in c]), [(0, 1, 2), (0, 2, 3)], .9)
    for i in range(10):                                                 # boards
        x = -1.5 + (i + .5) * .3
        h = door.spring + math.sqrt(max(0, door.R ** 2 - (abs(x) + door.k) ** 2)) if abs(x) < 1.55 else 3
        m.panel([(x - .145, 0, -.04), (x + .145, 0, -.04), (x + .145, h + .1, -.04), (x - .145, h + .1, -.04)], R[f'plank{i % 4}'], Z3, tone=m.tone(.12) * 1.05, turn=True)
    m.panel([(-1.55, 0, -.07), (1.55, 0, -.07), (1.55, 4.7, -.07), (-1.55, 4.7, -.07)], D, Z3, tone=.06)
    for y in (.6, 1.75, 2.9):
        m.panel([(-1.5, y - .08, -.015), (1.5, y - .08, -.015), (1.5, y + .08, -.015), (-1.5, y + .08, -.015)], R['iron0'], Z3)
        for x in np.linspace(-1.36, 1.36, 10):
            m.nail((x, y, -.015), Z3, .05, .045)
    for s in (-1, 1):                                                   # the seal: chains nailed across the leaves
        m.chain((s * 1.35, 3.3, .08), (-s * 1.3, 1.1, .08 + .03 * s), sag=.12, link=.32, wire=.034, seg=5)
    bell(m, (0, 1.92, .02), .3, .5, 10)
    # wheel window
    y, q = wheel
    g = np.linspace(0, 2 * math.pi, 29)
    P = np.array([(math.sin(a) * q, y + math.cos(a) * q, 0) for a in g])
    O = np.array([(math.sin(a), math.cos(a), 0) for a in g])
    m.sweep(P, O, Z3, [(.3, zf - .01), (.3, zf + .08), (.2, zf + .12), (.12, zf + .02), (.05, zf + .0), (0, zf - .12), (0, -.25)], R['cope'], stone=.55)
    nails_on(m, P, O, zf + .1, .25, every=.55, R=.05, h=.045)
    for k in range(12):                                                 # spokes: great nails, some are missing
        if k in (4, 9, 10):
            continue
        a = k * math.pi / 6
        d = A3(math.sin(a), math.cos(a), 0)
        c = A3(0, y, -.02)
        m.tube([c + d * (q + .02), c + d * (q - .12), c + d * .34], [.085, .06, .022], 5, D, caps=(False, True))
    P = np.array([(math.sin(a) * .34, y + math.cos(a) * .34, -.02) for a in g[::2]])
    m.sweep(P, O[::2], Z3, [(.06, -.06), (.06, .06), (-.06, .06), (-.06, -.06)], D, stone=0, closed=True)
    m.panel([(-1.4, y - 1.4, -.28), (1.4, y - 1.4, -.28), (1.4, y + 1.4, -.28), (-1.4, y + 1.4, -.28)], D, Z3, tone=.05)
    # side lancets
    for o in side:
        infill(m, F, o, ys, .0, .45)
        arch_mould(m, F, o, [(.18, zf - .01), (.18, zf + .07), (.08, zf + .06), (.03, zf - .04), (0, zf - .1), (0, 0)], stone=.45, n=6)
        sill(m, F, o, zf - .02, zf + .12, 1.9)
    string(m, F, -4.7, -1.7, 5.05, zf)
    string(m, F, 1.7, 4.7, 5.05, zf)
    # bellcote: two posts and a bell that still hangs
    for s in (-1, 1):
        pier(m, s * .52, -.05, .3, .42, [8.9, 9.25, 9.6, 9.95, 10.2], proud=.01)
    m.sweep(np.array([(-.72, 10.2, -.05), (0, 10.72, -.05), (.72, 10.2, -.05)]), np.array([unit(A3(-.6, .8, 0)), UP, unit(A3(.6, .8, 0))]), Z3, [(-.04, .27), (.1, .29), (.1, -.29), (-.04, -.27)], R['cope'], stone=.55, caps=(True, True))
    m.lathe(0, -.05, [(.09, 10.68), (.07, 10.78), (.12, 10.82), (.05, 10.87), (0, 11.0)], 6, D, tone=np.ones(3), hard=30)
    m.tube([(-.5, 10.05, -.05), (.5, 10.05, -.05)], .045, 6, R['iron0'])
    bell(m, (0, 9.4, -.05), .32, .55, 10)
    m.panel([(-.7, 9.0, .18), (.7, 9.0, .18), (.7, 9.0, -.3), (-.7, 9.0, -.3)], R['rubble'], UP)
    tower(m, -5.3, 7.6, spire=False)
    tower(m, 5.3, 9.25)


# --- arena rim -------------------------------------------------------------------------------------------------------------------------
# What is left of the railing round the choir, by variant. Angles in degrees along the ring (1 degree = 0.24 m), heights in metres.
# curb: (from, to, height, lean outwards); post: (at, height, lean, ring); bell: (at, height) of the slim stone bells that carried the
# rail, below 0.55 they are broken; pin: (at, height) of iron dowels without a stone; rail: (from, to) still in place;
# fallen: (at, metres outwards, yaw) lengths of rail and bells on the ground; chain: (from, height, to, height, outwards, sag)
RIM = {
    'a': dict(curb=[(-14.0, -11.5, .17, -5), (-11.3, -7.9, .24, 0), (-7.7, -4.6, .22, 1), (-4.4, -1.9, .2, 3), (-.5, 2.1, .13, 15), (3.6, 6.9, .2, -2), (7.1, 9.0, .25, 1), (9.2, 12.2, .22, 0), (12.5, 13.9, .11, 9)],
              post=[(-9.9, .76, 3, False), (10.6, .56, -5, True)], bell=[(-7.9, .62), (-6.3, .62), (-4.8, .62), (-3.2, .27), (4.6, .4), (6.1, .2), (8.1, .33)],
              pin=[(-2.5, .3), (5.4, .24), (7.4, .34), (12.9, .3), (-12.7, .26)], rail=[(-9.0, -4.0)], fallen=[('rail', 1.6, -.3, 24), ('bell', 3.0, -.42, -50)], chain=[(10.6, .42, 5.2, .0, -.32, -.02), (-12.7, .3, -9.9, .52, 0, .14)]),
    'b': dict(curb=[(-13.9, -10.8, .22, 1), (-10.6, -8.2, .15, 10), (-5.7, -2.7, .21, -2), (-2.5, .9, .25, 0), (1.1, 4.3, .22, 0), (4.5, 7.2, .2, 2), (9.0, 11.4, .12, 13), (11.6, 14.0, .23, -1)],
              post=[(-.9, .78, -4, True), (12.9, .45, 6, False)], bell=[(-12.9, .5), (-11.6, .24), (-4.3, .36), (2.4, .56), (3.6, .22), (5.7, .44)],
              pin=[(-9.4, .2), (-3.3, .32), (6.6, .3), (10.2, .26)], rail=[], fallen=[('rail', -7.0, -.18, 76), ('rail', 7.7, .16, -20), ('bell', -8.0, -.45, 15)], chain=[(-.9, .62, -5.0, .24, 0, .1), (-.9, .5, 3.4, .0, -.4, -.02)]),
    'c': dict(curb=[(-14.0, -12.2, .12, 8), (-12.0, -9.0, .23, 0), (-3.6, -1.3, .14, 18), (2.6, 4.8, .19, 4), (5.0, 8.2, .24, 0), (8.4, 11.3, .23, 0), (11.5, 13.9, .2, -3)],
              post=[(6.4, .78, 2, False)], bell=[(-10.9, .3), (-9.8, .45), (8.0, .62), (9.4, .62), (10.8, .62), (12.6, .25), (4.0, .3)],
              pin=[(-11.6, .32), (13.3, .28), (3.2, .22)], rail=[(7.2, 11.6)], fallen=[('rail', -5.6, .1, 38), ('bell', -.2, -.4, 80), ('bell', -7.4, -.2, -20)], chain=[(6.4, .55, .6, -.12, .25, .1)]),
}
BELL_STEM = [(.135, 0), (.135, .1), (.09, .15), (.125, .24), (.112, .32), (.08, .39), (.058, .43), (.088, .465), (.06, .5), (.12, .53), (.12, .57)]


def stem(m, h, tone, whole=.55):
    """Slim stone bell standing on its mouth, at the origin of the local frame; broken off slantwise at height h."""
    r = m.r
    R = regions()
    pr = np.array(BELL_STEM)
    if h < whole:
        w = np.interp(h, pr[:, 1], pr[:, 0])
        pr = np.vstack([pr[pr[:, 1] < h - .012], [(w, h)]])
    n = 8
    m.lathe(0, 0, pr, n, R['dark'], tone=tone, hard=45, wob=.012)
    if h >= whole:
        return
    a = np.arange(n) * 2 * math.pi / n                                   # a slanting break with its own ragged lip
    d = r.uniform(0, 6.28)
    lip = h + .012 + w * .55 * np.clip(np.cos(a - d) + r.uniform(-.35, .35, n), -.3, 1.1)
    o = np.stack([np.sin(a), np.cos(a)], 1) * w * .985
    k = np.arange(n + 1) % n
    P = np.concatenate([np.column_stack([o[k, 0], np.full(n + 1, h - .012), o[k, 1]]), np.column_stack([o[k, 0] * .95, lip[k], o[k, 1] * .95])])
    m.add(P, np.tile(np.column_stack([np.sin(a[k]), a[k] * 0, np.cos(a[k])]), (2, 1)), R['fracture'].uv(np.tile(np.arange(n + 1) * .1, 2) + .1, np.repeat([.2, .32], n + 1)), [t for i in range(n) for t in ((i, i + 1, n + 2 + i), (i, n + 2 + i, n + 1 + i))], tone)
    m.scree(o * .95, lip, rise=.0, rough=.012, rings=2, tone=tone * 1.12)


def dowel(m, h, R=.021):
    """Iron pin that held a stone: bent, with the lead still round its foot."""
    r = m.r
    I = regions()['iron1']
    a, b = r.uniform(0, 6.28), r.uniform(.25, .8) * h
    q = [(0, -.03, 0), (0, h * .4, 0), (math.sin(a) * b * .3, h * .75, math.cos(a) * b * .3), (math.sin(a) * b, h, math.cos(a) * b)]
    m.tube(q, R, 5, I, tone=1.35)
    m.lathe(0, 0, [(.075, -.01), (.068, .012), (.03, .026)], 6, regions()['plate'], tone=1.5 * np.ones(3), hard=60)


def hoop(m, R=.13, wire=.024, n=12):
    """Iron ring, flat on XY of the local frame."""
    g = np.linspace(0, 2 * math.pi, n + 1)
    m.tube([(math.sin(q) * R, math.cos(q) * R, 0) for q in g], wire, 5, regions()['iron1'], tone=1.3, caps=(False, False))


def handrail(m, path, out, tone=None, caps=(True, True)):
    """Length of the rail, worn round on top. path: underside."""
    m.sweep(path, out, UP, [(-.12, 0), (-.125, .035), (-.175, .06), (-.175, .115), (-.12, .165), (.1, .17), (.175, .12), (.175, .06), (.125, .035), (.12, 0)][::-1], regions()['cope'], stone=.7, loose=.012, caps=caps, hard=24, tone=tone, scale=.6)


def arena_rim(v='a'):
    """30 degrees of the edge of the choir: footing stones, a low curb, what still stands of the railing, iron without its stones.
    +Z looks outwards to the water; the middle of the arena lies 13.7 m behind."""
    W = RIM[v]

    def make(m):
        r = m.r
        R0 = 13.7
        R = regions()
        c = A3(0, 0, -R0)
        D = math.radians
        P = lambda rad, a, y=0.0: c + A3(math.sin(D(a)) * rad, y, math.cos(D(a)) * rad)
        n = lambda a: A3(math.sin(D(a)), 0, math.cos(D(a)))
        # bed under paving and curb; it meets the next piece at both ends
        t = np.linspace(-15, 15, 9)
        m.sweep(np.array([P(12.95, q) for q in t]), np.array([n(q) for q in t]), UP, [(0, -.4), (0, -.03), (.3, -.03), (.42, -.09), (.46, -.4)], R['cope'], stone=.9, loose=.004, caps=(True, True), hard=30, tone=None, scale=.42)
        # footing: long flat stones, some have slid towards the water
        q = -14.1
        while q < 13.2:
            w = min(r.uniform(2.0, 5.2), 14.1 - q)
            if 14.1 - q - w < 1.6:
                w = 14.1 - q
            am = q + w / 2
            slid = r.random() < .4
            deep = r.uniform(.64, .88)
            m.stone(P(13.7 + (deep - .8) / 2 - .02 + slid * .05, am, -.17 - slid * .05 + r.uniform(-.025, .02)), (D(w) * 13.6 - .035, .42, deep), rot(am + r.uniform(-2, 2) * (1 + slid), r.uniform(3, 9) if slid else r.uniform(-1, 1.5), r.uniform(-2.5, 2.5)), chip=.75, big=.24, jitter=.04, bevel=.014, regs=_slabs(R, r), tone=value(r, .17) * .94)
            q += w
        top = lambda a: next((h for a0, a1, h, _ in W['curb'] if a0 <= a <= a1), .06)
        lean = lambda a: next((k for a0, a1, _, k in W['curb'] if a0 <= a <= a1), 0)
        for a0, a1, h, k in W['curb']:                                   # curb: low, worn blocks, no two of one height
            am = (a0 + a1) / 2
            m.stone(P(13.66 + max(0, k) * .008, am, h / 2 - .03 - max(0, k) * .003), (D(a1 - a0) * 13.66, h + .08, r.uniform(.4, .5)), rot(am + r.uniform(-1.6, 1.6), k, r.uniform(-1.5, 1.5)), chip=.6, big=.15, jitter=.02, bevel=.035, regs=_slabs(R, r), tone=value(r, .14) * 1.06)
        for a, h, k, ring in W['post']:                                  # square posts, the caps are gone
            with m.at(*P(13.66, a, top(a) - .03), yaw=a + r.uniform(-3, 3), pitch=k, roll=r.uniform(-2, 2)):
                y = h - top(a)
                m.stone((0, .06, 0), (.4, .14, .4), chip=.3, big=.08, tone=value(r, .1))
                m.stone((0, .1 + (y - .1) / 2, 0), (.3, y - .1, .3), chip=.2, big=.07, tone=(t0 := value(r, .1)))
                q_ = np.array([(-.142, .142), (0, .15), (.142, .142), (.15, 0), (.142, -.142), (0, -.15), (-.142, -.142), (-.15, 0)])
                s = r.uniform(0, 6.28)
                m.scree(q_, y + np.clip(.04 + (q_ @ (math.sin(s), math.cos(s))) * .45 + r.uniform(-.02, .02, 8), -.03, .12), rise=.015, rough=.02, rings=2, tone=t0 * 1.1)
                lo = y + np.clip(.04 + (q_ @ (math.sin(s), math.cos(s))) * .45, -.03, .12)
                for i in range(8):                                       # faces of the broken end
                    j = (i + 1) % 8
                    A, B = q_[i], q_[j]
                    nn = unit(A3(A[0] + B[0], 0, A[1] + B[1]))
                    m.add([(A[0], y - .03, A[1]), (B[0], y - .03, B[1]), (B[0], lo[j] + .01, B[1]), (A[0], lo[i] + .01, A[1])], nn, R['fracture'].uv([.1, .25, .25, .1], [.1, .1, .3, .3]), [(0, 1, 2), (0, 2, 3)], t0)
                if ring:                                                 # chain ring on a staple, on the side of the arena
                    m.tube([(-.05, y * .72, -.14), (-.05, y * .74, -.2), (.05, y * .74, -.2), (.05, y * .72, -.14)], .018, 4, R['iron1'], tone=1.3)
                    with m.at(0, y * .74 - .12, -.2, pitch=9):
                        hoop(m)
        for a, h in W['bell']:
            whole = h >= .55
            with m.at(*P(13.66, a, top(a) - .005), yaw=r.uniform(0, 360), pitch=lean(a) + (0 if whole else r.uniform(-5, 5)), roll=0 if whole else r.uniform(-5, 5)):
                stem(m, .57 if whole else h, m.tone(.1) * .98)
                if not whole and r.random() < .6:
                    with m.at(0, h - .02, 0):
                        dowel(m, r.uniform(.14, .24), .017)
        for a, h in W['pin']:
            with m.at(*P(13.66 + r.uniform(-.05, .05), a, top(a) - .01), pitch=lean(a)):
                dowel(m, h)
        for a0, a1 in W['rail']:
            g = np.linspace(a0, a1, 4)
            y = top((a0 + a1) / 2) + .535
            handrail(m, np.array([P(13.66, q, y + .01 * math.sin(i * 2)) for i, q in enumerate(g)]), np.array([n(q) for q in g]), tone=value(r, .08))
            for q, s in ((a0, -1), (a1, 1)):                             # the broken ends
                m.stone(P(13.66, q + s * .15, y + .085), (.1, .13, .24), rot(q + r.uniform(-8, 8), r.uniform(-6, 6), r.uniform(-14, 14)), chip=.9, big=.07, regs={k: R['fracture'] for k in 'xXyYzZ'})
        for kind, a, off, yaw in W['fallen']:
            if kind == 'rail':
                with m.at(*P(13.62 + off, a, .015), yaw=a + yaw, pitch=0, roll=r.uniform(-4, 4)):
                    l = r.uniform(.4, .58)
                    with m.at(0, .085, 0, pitch=r.uniform(68, 80)):
                        handrail(m, np.array([(-l, -.09, 0), (0, -.085, 0), (l, -.09, 0)]), np.array([(0, 0, 1.0)] * 3), tone=value(r, .1))
                        for s in (-1, 1):
                            m.stone((s * l, 0, 0), (.09, .13, .24), rot(r.uniform(-8, 8), r.uniform(-9, 9), r.uniform(-14, 14)), chip=.9, big=.07, regs={k: R['fracture'] for k in 'xXyYzZ'})
            else:
                with m.at(*P(13.62 + off, a, .11), yaw=a + yaw, pitch=0, roll=88 + r.uniform(-4, 4)):
                    with m.at(0, -.28, 0):
                        stem(m, .46, m.tone(.1))
                        m.cap([(math.sin(q) * .133, .0, math.cos(q) * .133) for q in np.arange(8) * math.pi / 4], -UP, R['dark'], .8)
        for a, y, b, z, off, sag in W['chain']:
            m.chain(P(13.62 + off * .5, a, y), P(13.62 + off, b, max(z, -.2) + .03), sag=sag, link=.17, wire=.023, tone=1.25)
        for _ in range(7):                                               # crumbs
            a, off, s = r.uniform(-13, 13), r.choice([-.36, -.3, .3]) + r.uniform(-.06, .08), r.uniform(.3, .75)
            m.stone(P(13.62 + off, a, .03 * s), np.array([.34, .22, .26]) * s, rot(r.uniform(-90, 90), r.uniform(-22, 22), r.uniform(-22, 22)), chip=.8, big=.08)
    return make


def _slabs(R, r):
    return {k: R[f'slab{int(r.choice([0, 1, 3, 7, 8]))}'] if k in 'yY' else R['cope'] for k in 'xXyYzZ'}


PIECES = {
    'pillar': ('yard', pillar), 'pillar_slim': ('yard', pillar_slim),
    'pillar_broken_a': ('yard', broken_pillar(2.6, .8, [(.98, .72, .66, .7), (-.8, .62, .88, .9), (-1.0, .4, -.5, .7)])),
    'pillar_broken_b': ('yard', broken_pillar(1.5, .9, [(.86, .66, .7, 1.0), (.95, .4, -.7, .8), (-.9, .62, .5, .7), (-.35, .4, 1.05, .6)])),
    'pillar_drum': ('yard', pillar_drum),
    'stair_2': ('yard', stairs(2)), 'stair_4': ('yard', stairs(4)), 'stair_side': ('yard', stair_side),
    'railing_stone': ('yard', railing_stone), 'railing_timber': ('yard', railing_timber),
    'cornice_broken': ('yard', cornice_broken), 'finial': ('yard', finial), 'buttress': ('yard', buttress), 'facade': ('yard', facade), 
    'arena_rim': ('yard', arena_rim('a')), 'arena_rim_b': ('yard', arena_rim('b')), 'arena_rim_c': ('yard', arena_rim('c')),
}
