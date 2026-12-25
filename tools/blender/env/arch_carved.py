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


SHAFTS = [(k * math.pi / 2, .5, .235) for k in range(4)] + [(k * math.pi / 2 + math.pi / 4, .5, .15) for k in range(4)]
BUNDLE = lobes(.5, SHAFTS, 4)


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


# --- broken pillars --------------------------------------------------------------------------------------------------------
SHAFT = .735                                                            # radius of BUNDLE over its big shafts
TORN = lobes(.5, SHAFTS, 7)                                             # the same bundle with more points, for the edge of a break
TORN = tuple(a[np.linalg.norm(np.roll(TORN[0], -1, 0) - TORN[0], axis=1) > .02] for a in TORN)      # without the slivers in the creases
PER_FLUTE = len(TORN[0]) // 8
FRESH = {'wax': A3(.8, .85, 1.1), 'fracture': A3(1.3, 1.28, 1.3)}        # sheets for stone that no weather has seen, and their tints


def compass(deg):
    """Direction in the plane of the ground, (x, z): 0 is the front, 90 is +X."""
    a = math.radians(deg)
    return np.array([math.sin(a), math.cos(a)])


def inside(q, ring_):
    """Which points lie in a closed outline."""
    a, b = ring_, np.roll(ring_, -1, 0)
    x, y = q[:, :1], q[:, 1:]
    up = (a[:, 1] > y) != (b[:, 1] > y)
    d = np.where(np.abs(b[:, 1] - a[:, 1]) < 1e-12, 1e-12, b[:, 1] - a[:, 1])
    return (up & (x < a[:, 0] + (y - a[:, 1]) / d * (b[:, 0] - a[:, 0]))).sum(1) % 2 == 1


def delaunay(q):
    """Triangles over points of the plane, by adding one point after the other."""
    n = len(q)
    c, r = q.mean(0), 40 * np.ptp(q, axis=0).max()
    p = np.vstack([q, c + r * np.array([[0, 2], [-2, -1], [2, -1]])])

    def circle(t):
        a, b, d = p[t[0]], p[t[1]] - p[t[0]], p[t[2]] - p[t[0]]
        k = 2 * (b[0] * d[1] - b[1] * d[0])
        u = np.array([d[1] * (b @ b) - b[1] * (d @ d), b[0] * (d @ d) - d[0] * (b @ b)]) / (k or 1e-18)
        return a + u, u @ u
    tri = {(n, n + 1, n + 2): circle((n, n + 1, n + 2))}
    for i in range(n):
        bad = [t for t, (o, rr) in tri.items() if (p[i] - o) @ (p[i] - o) < rr]
        edges = [e for t in bad for e in ((t[0], t[1]), (t[1], t[2]), (t[2], t[0]))]
        for t in bad:
            del tri[t]
        for e in edges:
            if (e[1], e[0]) not in edges:
                tri[(*e, i)] = circle((*e, i))
    return np.array([t for t in tri if max(t) < n])


def rough_break(m, rim, f, down, facet=.075, stretch=1.5, bare=.38, lumps=5.6, deep=.09):
    """Face of a break inside a closed rim of (x, y, z): facets of three fingers' breadth, longer along the fall line than across it.

    f: height at (x, z); down: compass direction of the fall line. bare: how far up the normal of a facet above the low ledge may
    point. The snow of the game goes by that, and it is to lie on the ledge only. lumps, deep: how many swells, how deep between them.
    """
    r = m.r
    d = compass(down)
    axes = np.stack([d * stretch, [d[1], -d[0]]], 1)                    # in this frame the facets are even, although the face is steep
    o = rim[:, [0, 2]] @ axes
    lo, hi = o.min(0), o.max(0)
    g = np.stack(np.meshgrid(np.arange(lo[0], hi[0], facet), np.arange(lo[1], hi[1], facet * .87)), -1)
    g[1::2, :, 0] += facet / 2
    g = g.reshape(-1, 2) + r.uniform(-.27, .27, (g.size // 2, 2)) * facet
    g = g[inside(g, o) & (np.linalg.norm(g[:, None] - o[None], axis=2).min(1) > facet * .62)]
    for _ in range(9):                                                  # a side of the rim that no triangle uses is cut in half
        o = rim[:, [0, 2]] @ axes
        tri = delaunay(np.vstack([o, g]))
        tri = tri[inside(np.vstack([o, g])[tri].mean(1), o)]
        used = {tuple(sorted(e)) for t in tri for e in ((t[0], t[1]), (t[1], t[2]), (t[2], t[0]))}
        lost = [i for i in range(len(rim)) if tuple(sorted((i, (i + 1) % len(rim)))) not in used]
        if not lost:
            break
        rim = np.insert(rim, [i + 1 for i in lost], [(rim[i] + rim[(i + 1) % len(rim)]) / 2 for i in lost], axis=0)
    else:
        raise ValueError(f'{m.name}: the break does not keep to its rim')
    flat = g @ np.linalg.inv(axes)
    P = np.vstack([rim, np.column_stack([flat[:, 0], f(flat), flat[:, 1]])])
    above = np.clip((P[:, 1] - P[:, 1].min()) / np.ptp(P[:, 1]) * 8 - 1.2, 0, 1)      # 0 on the low ledge, 1 from the tear on
    # Creases between rounded swells, and grit on them. Facets of one size without either look like cut crystal.
    swell = .5 - np.abs(noise3(P * (1, 0, 1), 21, lumps, 2))
    grit = .03 * noise3(P * (1, 0, 1), 22, 9, 2) + r.uniform(-.012, .012, len(P))
    # Never above the rim, where one would see the back of a facet; and little of it on the ledge, because snow levels what it covers.
    P[len(rim):, 1] += (np.minimum(deep * (swell - .5) + grit, 0) * (.2 + .8 * above))[len(rim):]
    n = np.cross(P[tri[:, 1]] - P[tri[:, 0]], P[tri[:, 2]] - P[tri[:, 0]])
    n = unit(np.where(n[:, 1:2] < 0, -n, n))
    soft = np.zeros_like(P)
    for j in range(3):
        np.add.at(soft, tri[:, j], n)
    N = unit(n[:, None] * .65 + unit(soft)[tri] * .35)
    N = N @ m.M.T                                                       # up is up in the game, also where the piece lies on its side
    up = np.minimum(N[..., 1], 1 + (bare - 1) * above[tri])
    fall = unit((m.M @ A3(d[0], 0, d[1]))[[0, 2]])
    flat_way = unit(N[..., [0, 2]] + fall * .4) * np.sqrt(1 - up ** 2)[..., None]
    N = np.where((up < N[..., 1])[..., None], np.stack([flat_way[..., 0], up, flat_way[..., 1]], -1), N)
    face = n @ m.M.T
    against = (N.sum(1) * face).sum(1) < .15                            # the exporter would turn these round, and one would see through them
    way = unit(face[:, [0, 2]]) * math.sqrt(1 - bare ** 2)
    N = np.where(against[:, None, None], np.column_stack([way[:, 0], np.full(len(way), bare), way[:, 1]])[:, None], N) @ m.M
    # The pale sheet has no grain and the rough one is no paler than the frosted outside: swells take the first, creases the
    # second, and the pale one darkens towards the seam until both are equal.
    Q = P[tri]
    uv = np.stack([Q @ A3(d[1], 0, -d[0]), Q @ unit(A3(d[0], -1, d[1]))], -1)
    high = swell[tri] - np.quantile(swell, .4)
    tint = .95 + .22 * noise3(Q.reshape(-1, 3), 5, 6, 3).reshape(high.shape)
    pale = high.mean(1) > 0
    count = np.bincount(tri.ravel(), minlength=len(P))
    for _ in range(2):                                                  # the majority round about decides: single triangles look like scraps of paper
        pale = (np.bincount(tri.ravel(), np.repeat(pale, 3), len(P)) / np.maximum(count, 1))[tri].mean(1) > .5
    for sheet, on, shade in (('wax', pale, tint * np.interp(high, [0, .22], [.62, 1])), ('fracture', ~pale, tint)):
        R = regions()[sheet]
        fold = lambda q, size: .01 + (size - .02) * np.abs((q / (size - .02)) % 2 - 1)      # true scale: the sheet turns back at its edges
        m.add(Q[on].reshape(-1, 3), N[on].reshape(-1, 3), R.uv(fold(uv[on][..., 0], R.w), fold(uv[on][..., 1], R.h)).reshape(-1, 2), np.arange(on.sum() * 3).reshape(-1, 3), shade[on].reshape(-1, 1) * FRESH[sheet])


def low_foot(m, steps, deg):
    """The octagon of the whole pillar with low steps, so that the shaft above it counts. Returns where the shaft begins.

    It has settled towards the compass direction deg: there the snow of the yard runs over its rim, which is a clean line all round otherwise.
    """
    with m.at(0, -.04, 0, yaw=deg, pitch=4.5), m.at(yaw=-deg):
        for (a, b), y in zip(((1.2, 1.12), (1.0, .93))[:steps], (0, .15)):
            octagon(m, a, b, [(0, y - .16), (0, y + .115), (-.03, y + .15), (.55 - a, y + .16)])
        y = .15 * steps
        ring(m, BUNDLE, [(.085, y), (.03, y + .07), (-.015, y + .16)], 'roll', stone=0)     # it leans with the foot, so its top reaches into the upright shaft
    return y + .03


def torn_shaft(m, f, y0=.45, h=.56):
    """Shaft in drums that ends in a break. f: height of the break at (x, z). Returns the rim of the break."""
    r = m.r
    q, n = TORN
    # The arris is chipped all along, and the round tips have spalled: a clean outline makes petals of them.
    far = np.linalg.norm(q, axis=1)
    lip = r.uniform(.015, .04, len(q)) + np.clip(far - .5, 0, .25) * np.clip(.15 + .4 * noise3(np.column_stack([q[:, 0], q[:, 0] * 0, q[:, 1]]), int(r.integers(99)), 2.6, 2), 0, .3)
    top = f(q * (1 - lip / far)[:, None])
    wall = top - lip * 1.25
    ys = courses(r, y0, max(top.max(), y0 + h) + .1, h, vary=.12)
    # where the break crosses a joint the outline gets a corner, or the drums above and below would leave a gap
    A = np.column_stack([q, n, top, wall, lip])
    for y in ys:
        B = np.roll(A, -1, 0)
        out = []
        for a, b in zip(A, B):
            out.append(a)
            if (a[5] - y) * (b[5] - y) < 0:
                out.append(a + (b - a) * (y - a[5]) / (b[5] - a[5]))
        A = np.array(out)
    q, n, top, wall, lip = A[:, :2], unit(A[:, 2:4]), A[:, 4], A[:, 5], A[:, 6]
    k = len(q)
    e = np.arange(k + 1) % k
    per = np.append(0, np.cumsum(np.linalg.norm(np.roll(q, -1, 0) - q, axis=1)))
    n3 = np.column_stack([n[:, 0], n[:, 0] * 0, n[:, 1]])
    at = lambda y, back=0.0: np.column_stack([q[:, 0], y, q[:, 1]]) - n3 * np.reshape(back, (-1, 1))
    strip = np.array([((j, j + 1, k + j + 2), (j, k + j + 2, k + j + 1)) for j in range(k)])
    for a, b in zip(ys, ys[1:]):
        stands = (wall[e[:-1]] > a - 1e-6) & (wall[e[1:]] > a - 1e-6)       # elsewhere the break lies lower than this drum
        t = np.asarray(m.tone(.09))
        g = regions()[f'drum{int(r.integers(2))}']
        off, ku = r.uniform(0, .05), min(1, (g.w - .06) / per[-1])
        z = [np.full(k, a), np.clip(wall, a, a + .018), np.clip(wall, a, b)]
        uv = [g.uv(off + per * ku, (y[e] - a) / (b - a) * g.h) for y in z]
        joint = n3 + UP * .35                                           # too steep for the snow of the game, which would draw it white
        for lo, hi, nn, shade in (((z[0], 0, 0), (z[0], .016, 0), joint, .45), ((z[0], .016, 0), (z[1], 0, 1), n3, .6), ((z[1], 0, 1), (z[2], 0, 2), n3, 1.0)):
            m.add(np.vstack([at(*lo[:2])[e], at(*hi[:2])[e]]), np.tile(unit(nn)[e], (2, 1)), np.vstack([uv[lo[2]], uv[hi[2]]]), strip[stands], t * shade)
    F = regions()['fracture']
    rim = at(top, lip)
    m.add(np.vstack([at(wall)[e], rim[e]]), np.tile(unit(n3 + UP * .5)[e], (2, 1)), F.uv(np.tile((per * .4) % 1.0 + .02, 2), np.repeat([.3, .36], k + 1)), strip, 1.25)
    return rim


def slanting(lo, hi, down, knee=-.3, back=.5, seed=73):
    """One slanting break: a ledge on the low side, a steep tear from `knee` on (-1..1 across the shaft), then on to the crest.
    back: how far the crest falls off along itself, so that it ends in one point."""
    d = -compass(down)
    P = BUNDLE[0]
    a = np.arctan2(P[:, 0], P[:, 1])
    o = np.argsort(a)

    def f(q):
        # Measured on an even circle: cut straight through the bundle, a break as steep as this one leaves every shaft its own peak.
        q = q * SHAFT / np.interp(np.arctan2(q[:, 0], q[:, 1]), a[o], np.linalg.norm(P, axis=1)[o], period=2 * math.pi)[:, None]
        q3 = np.column_stack([q[:, 0], q[:, 0] * 0, q[:, 1]])
        u = q @ d / SHAFT + .16 * noise3(q3, seed + 1, 1.7, 2)
        v = q @ np.array([d[1], -d[0]]) / SHAFT
        rise = np.interp(u, [-1, knee, knee + .6, .95], [0, .08, .68, 1])
        return lo + (hi - lo) * rise * (1 - back * np.clip(.5 + .55 * v, 0, 1)) + .034 * (hi - lo) * noise3(q3, seed, 3.2, 3)
    return f


def split_off(r, flutes):
    """Outline of a few flutes on the +X side with a torn back, its middle at 0; normals of the flutes; how many points these have."""
    P, N = TORN
    k = np.arange(PER_FLUTE * flutes + 1) + PER_FLUTE * ((9 - flutes) // 2 - 3)
    arc, n = P[k], N[k]
    a, b = arc[-1], arc[0]
    s = np.linspace(0, 1, 8)[1:-1, None]
    o = np.vstack([arc, a + (b - a) * s + A3(-1, 0)[None] * (r.uniform(-.03, .05, (6, 1)) + .08 * np.sin(s * math.pi))])
    return o - o.mean(0), n, len(arc)


def level(q, y):
    """Points (x, z) of an outline at a height, one for all or one for each."""
    return np.column_stack([q[:, 0], np.broadcast_to(y, (len(q),)), q[:, 1]])


def between(k):
    """Triangles between two rows of k points."""
    return np.array([t for j in range(k - 1) for t in ((j, j + 1, k + j + 1), (j, k + j + 1, k + j))])


def fallen_piece(m, length, flutes):
    """What split off the shaft: a few of its flutes on the +X side, torn behind and at the upper end. Middle at 0, axis along Y."""
    o, n, c = split_off(m.r, flutes)
    arc = o[:c]
    f = lambda q: length / 2 - .35 * (q[:, 0] + .1) + .3 * q[:, 1] + .03 * noise3(level(q, 0.0), 9, 5, 2)
    top = f(o)
    per = np.append(0, np.cumsum(np.linalg.norm(np.diff(arc, axis=0), axis=1)))
    m.add(np.vstack([level(arc, -length / 2), level(arc, top[:c])]), np.tile(level(n, 0.0), (2, 1)), regions()['drum1'].uv(np.tile(per, 2) + .4, np.concatenate([np.zeros(c), top[:c] + length / 2])), between(c), m.tone(.06))
    back = np.vstack([o[c - 1:], o[:1]])
    F = regions()['fracture']
    m.add(np.vstack([level(back, -length / 2), level(back, f(back))]), (-1, 0, 0), F.uv(np.tile(np.linspace(.05, 1, len(back)), 2), np.repeat([.05, .7], len(back))), between(len(back)), 1.2)
    rough_break(m, level(o, top), f, 90, stretch=1.0, bare=1.0)
    m.cap(level(o, -length / 2), -UP, F, 1.0)


def fallen_shaft(m, length, flutes, h=.62, slant=.42, rag=.12):
    """A length of shaft that split off: flutes on the +X side, drums with their joints, torn behind and at both ends. Middle at 0, axis along Y."""
    r = m.r
    o, n, c = split_off(r, flutes)
    arc, out = o[:c], level(n, 0.0)
    # Both tears run back from the flutes, so that they are seen when the piece lies on its back.
    head = lambda q: length / 2 - slant * q[:, 0] + .3 * q[:, 1] + rag * noise3(level(q, 0.0), 9, 2.6, 3)
    foot = lambda q: -length / 2 + slant * q[:, 0] + .22 * q[:, 1] + rag * noise3(level(q, 0.0), 12, 2.6, 3)
    top, low = head(o), foot(o)
    per = np.append(0, np.cumsum(np.linalg.norm(np.diff(arc, axis=0), axis=1)))
    ys = courses(r, low[:c].min() - .01, top[:c].max() + .01, h, vary=.1)
    for a, b in zip(ys, ys[1:]):
        t, g, off = np.asarray(m.tone(.09)), regions()[f'drum{int(r.integers(2))}'], r.uniform(0, .5)
        rows = [np.minimum(np.maximum(low[:c], y), top[:c]) for y in (a, a + .018, b)]
        uv = [g.uv(off + per, (y - a) / (b - a) * g.h) for y in rows]
        # The normals of a joint look past the sky at any slant, or the snow of the game would draw it as a white line.
        for (lo, i, p), (hi, j, q), nn, shade in (((rows[0], 0, 0), (rows[0], .02, 0), UP * .8 - out * .5, .4), ((rows[0], .02, 0), (rows[1], 0, 1), out * .3 - UP, .5), ((rows[1], 0, 1), (rows[2], 0, 2), out, 1.0)):
            m.add(np.vstack([level(arc, lo) - out * i, level(arc, hi) - out * j]), np.tile(nn, (2, 1)), np.vstack([uv[p], uv[q]]), between(c), t * shade)
    back = np.vstack([o[c - 1:], o[:1]])
    k = len(back)
    rows = [foot(back) * (1 - v) + head(back) * v for v in np.linspace(0, 1, 4)]
    for lo, hi in zip(rows, rows[1:]):
        m.add(np.vstack([level(back, lo), level(back, hi)]), (-1, 0, 0), regions()['fracture'].uv(np.tile(np.linspace(.05, 1, k), 2), np.repeat([.05, .7], k)), between(k), 1.1)
    rough_break(m, level(o, top), head, -90, stretch=1.0)
    with m.at(pitch=180):                                               # rough_break only knows faces that look up
        rough_break(m, level(o * (1, -1), -low)[::-1], lambda q: -foot(q * (1, -1)), 90, stretch=1.0, bare=1.0)


def lid(m, f, y=1.26):
    """Floor inside a tall stub, just below the height from which the game dissolves it before the hero. Without it one sees into a hollow shaft."""
    q = TORN[0] * .99
    k = len(q)
    P = np.vstack([level(q, np.minimum(y, f(q) - .06)), (0, y, 0)])
    m.add(P, (0, .3, .95), regions()['fracture'].uv(P[:, 0] * .7 + .55, P[:, 2] * .7 + .55), [(j, (j + 1) % k, k) for j in range(k)], .7)      # leans, or snow would lie in there


def pillar_broken_a(m):
    y = low_foot(m, 2, -25)
    f = slanting(1.2, 2.95, -105, knee=-.45)
    rough_break(m, torn_shaft(m, f, y), f, -105)
    with m.at(-.76, .3, .62, yaw=-41 + 90, pitch=8, roll=104):
        fallen_piece(m, .5, 4)
    lid(m, f)


def pillar_broken_b(m):
    y = low_foot(m, 1, -40)
    f = slanting(.74, 1.72, 78, knee=-.35, seed=80)
    rough_break(m, torn_shaft(m, f, y), f, 78, lumps=6.5, deep=.13)
    with m.at(.44, .27, .64, yaw=20 + 90, pitch=-14, roll=101):
        fallen_piece(m, .42, 4)


def pillar_broken_c(m):
    """Toppled: a stub with its high side at the back, and a length of the shaft that leans against it."""
    y = low_foot(m, 1, -15)
    f = slanting(.68, 1.5, -35, knee=-.2, back=-.1, seed=84)
    rough_break(m, torn_shaft(m, f, y), f, -35)
    with m.at(.71, .72, -.01, yaw=-82, roll=54):
        fallen_shaft(m, 1.52, 3)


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
    'pillar_broken_a': ('yard', pillar_broken_a), 'pillar_broken_b': ('yard', pillar_broken_b), 'pillar_broken_c': ('yard', pillar_broken_c),
    'pillar_drum': ('yard', pillar_drum),
    'stair_2': ('yard', stairs(2)), 'stair_4': ('yard', stairs(4)), 'stair_side': ('yard', stair_side),
    'railing_stone': ('yard', railing_stone), 'railing_timber': ('yard', railing_timber),
    'cornice_broken': ('yard', cornice_broken), 'finial': ('yard', finial), 'buttress': ('yard', buttress), 'facade': ('yard', facade), 
    'arena_rim': ('yard', arena_rim('a')), 'arena_rim_b': ('yard', arena_rim('b')), 'arena_rim_c': ('yard', arena_rim('c')),
}
