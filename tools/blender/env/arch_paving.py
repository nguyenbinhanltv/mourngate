"""Floor and arena pieces of arch.glb: real stones over the sculpted height fields of the atlas.

Plan view: x of the patch = +X, y of the patch = -Z, so a floor reads the right way round from the camera. The normal map
already holds the rounded arrises, so all paving vertices point straight up.
"""
import json
import math

import numpy as np

from arch_geo import A3, Mesh, WORK, regions, unit
from arch_hf import cut_poly, rng

UP = A3(0, 1, 0)
_MAPS = {}


def sculpt(name):
    """Outlines of the stones and the relief (metres, 256 samples per metre) of a floor region."""
    if name not in _MAPS:
        z = np.load(WORK / f'tex/{name}.npz')
        _MAPS[name] = json.loads((WORK / f'tex/{name}.json').read_text())['stones'], z['height']
    return _MAPS[name]


def plane(h, poly):
    """Best plane through the top of a stone: height = a + b x + c y."""
    P = np.array(poly)
    c = P.mean(0)
    pts = np.concatenate([c + (P - c) * f for f in (.25, .5, .75)] + [c[None]])
    i = np.clip((pts * 256).astype(int), 0, [h.shape[1] - 1, h.shape[0] - 1])
    v = np.array([np.median(h[max(0, y - 3):y + 4, max(0, x - 3):x + 4]) for x, y in i])
    a = np.column_stack([np.ones(len(pts)), pts - c])
    k = np.linalg.lstsq(a, v, rcond=None)[0]
    k[1:] = np.clip(k[1:], -.03, .03)
    return lambda q: np.clip(k[0] + (np.asarray(q) - c) @ k[1:], -.06, .05)


def inset(poly, ks):
    """Moves every edge of a convex counter-clockwise outline inwards by its own distance."""
    n = len(poly)
    L = []
    for i in range(n):
        (x0, y0), (x1, y1) = poly[i], poly[(i + 1) % n]
        l = math.hypot(x1 - x0, y1 - y0) or 1e-9
        a, b = -(y1 - y0) / l, (x1 - x0) / l
        L.append((a, b, a * x0 + b * y0 + ks[i]))
    out = []
    for i in range(n):
        a, b = L[i - 1], L[i]
        d = a[0] * b[1] - a[1] * b[0]
        out.append(((a[2] * b[1] - b[2] * a[1]) / d, (a[0] * b[2] - b[0] * a[2]) / d) if abs(d) > 1e-3 else poly[i])
    return np.array(out)


def inside(poly, w, h):
    """The part of an outline that lies on the piece."""
    for p, n in (((0, 0), (1, 0)), ((w, 0), (-1, 0)), ((0, 0), (0, 1)), ((0, h), (0, -1))):
        if len(poly) > 2:
            poly = cut_poly(poly, p, n)[0]
    q = [poly[i] for i in range(len(poly)) if math.dist(poly[i], poly[i - 1]) > 1e-4]
    return q if len(q) > 2 else []


def paving(m, name, w, h, ring=.011, bed=-.02, stones=True, top=None, turn=False, steps=2):
    """Lays all stones of a region: flat tops with their own tilt, two rounded steps down into the joint, a bed below."""
    out, H = sculpt(name)
    reg = regions()[name]
    put = (lambda q, y: np.column_stack([-(np.asarray(q)[:, 1] - h / 2), y, -(np.asarray(q)[:, 0] - w / 2)])) if turn else (lambda q, y: np.column_stack([np.asarray(q)[:, 0] - w / 2, y, h / 2 - np.asarray(q)[:, 1]]))
    lim = np.array([w, h])

    def one(poly, z, inner, mid):
        n = len(poly)
        P = np.clip(np.array(poly), 0, lim)
        zi = z(inner) if top is None else np.minimum(z(inner), top)
        rows = [(P, np.full(n, bed)), (mid, zi - .0045), (inner, zi)] if steps == 2 else [(P, np.full(n, bed)), (inner, zi)]
        T = np.concatenate([q for q, _ in rows])
        e = n * (len(rows) - 1)
        tri = [(e, e + i, e + i + 1) for i in range(1, n - 1)]
        for a in range(0, e, n):
            for i in range(n):
                j = (i + 1) % n
                tri += [(a + i, a + j, a + n + j), (a + i, a + n + j, a + n + i)]
        m.add(np.concatenate([put(q, y) for q, y in rows]), UP, reg.uv(T[:, 0], T[:, 1]), tri, 1.0, shade=False)

    for kind, s in out if stones else ():
        if kind == 'hole':
            continue
        if kind == 'ring':
            cx, cy, r0, r1, a0, a1 = s
            n = max(3, int(math.ceil((a1 - a0) * r1 / .32)))
            e = .007 / max(r1, .1)
            full = a1 - a0 > 6.2
            z = plane(H, [(cx + math.cos(a) * r, cy + math.sin(a) * r) for r in (max(r0, .02), r1) for a in np.linspace(a0, a1, 4)])
            for i in range(n):                                          # sectors: only the outer ones get side faces
                b0, b1 = a0 + (a1 - a0) * i / n, a0 + (a1 - a0) * (i + 1) / n
                c0, c1 = b0 + (e + ring / r1 if i == 0 and not full else 0), b1 - (e + ring / r1 if i == n - 1 and not full else 0)
                b0, b1 = b0 + (e if i == 0 and not full else 0), b1 - (e if i == n - 1 and not full else 0)
                pt = lambda r, a: (cx + math.cos(a) * r, cy + math.sin(a) * r)
                O = np.array([pt(r1, b0), pt(r1, b1), pt(r1 - ring, c1), pt(r1 - ring, c0)] + ([pt(r0 + ring, c0), pt(r0 + ring, c1), pt(r0, b1), pt(r0, b0)] if r0 > .01 else [(cx, cy)]))
                zz = z(O) if top is None else np.minimum(z(O), top)
                zz = np.where([1, 1, 0, 0] + ([0, 0, 1, 1] if r0 > .01 else [0]), bed, zz)
                tri = [(0, 1, 2), (0, 2, 3)] + ([(3, 2, 5), (3, 5, 4), (4, 5, 6), (4, 6, 7)] if r0 > .01 else [(3, 2, 4)])
                if r0 > .01 and not full:
                    tri += [(0, 3, 4), (0, 4, 7)] if i == 0 else []
                    tri += [(1, 6, 5), (1, 5, 2)] if i == n - 1 else []
                m.add(put(O, zz), UP, reg.uv(O[:, 0], O[:, 1]), tri, 1.0, shade=False)
            continue
        if len(s) < 3:
            continue
        s = inside([tuple(q) for q in s], w, h)
        if not s:
            continue
        r = min(ring, .2 * math.sqrt(abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(s, s[1:] + s[:1]))) / 2))
        z = plane(H, s)
        rim = lambda p, q: any(abs(p[a] - v) < 1e-6 and abs(q[a] - v) < 1e-6 for a, v in ((0, 0), (0, w), (1, 0), (1, h)))
        free = np.array([0.0 if rim(a, b) else 1.0 for a, b in zip(s, s[1:] + s[:1])])   # half stones run on in the next piece
        one(s, z, inset(s, free * r), inset(s, free * r * .35))
    return reg, put


def box_base(m, reg, x0, x1, z0, z1, y0=-.02, y1=-.15, flat=True, uv=None):
    """Bed of the paving and the sides of the slab it lies on."""
    w, h = x1 - x0, z1 - z0
    if flat:
        a = np.array([[x0, y0, z1], [x1, y0, z1], [x1, y0, z0], [x0, y0, z0]])
        m.add(a, UP, reg.uv([0, w, w, 0], [0, 0, h, h]), [(0, 1, 2), (0, 2, 3)], 1.0, shade=False)
    for (ax, az), (bx, bz), n in (((x0, z1), (x1, z1), (0, 0, 1)), ((x1, z1), (x1, z0), (1, 0, 0)), ((x1, z0), (x0, z0), (0, 0, -1)), ((x0, z0), (x0, z1), (-1, 0, 0))):
        l = math.hypot(bx - ax, bz - az)
        m.add([(ax, y1, az), (bx, y1, bz), (bx, y0, bz), (ax, y0, az)], n, reg.uv([0, min(l, reg.w), min(l, reg.w), 0], [.01, .01, .012, .012]), [(0, 1, 2), (0, 2, 3)], .5, shade=False)


def shards(m, reg, put, spots, n, r0=.03, r1=.07, bed=-.03):
    """Loose bits of the broken stones, textured from the slab they came from."""
    r = m.r
    for _ in range(n):
        x, y, s = spots[int(r.integers(len(spots)))]
        q = np.array([[x + r.normal() * s, y + r.normal() * s]])
        q = np.clip(q, .12, [reg.w - .12, reg.h - .12])
        R = r.uniform(r0, r1)
        k = int(r.integers(4, 6))
        a = np.sort(r.uniform(0, 2 * math.pi, k)) if r.random() < .5 else np.arange(k) * 2 * math.pi / k + r.uniform(-.3, .3, k)
        o = np.stack([np.cos(a), np.sin(a)], 1) * R * r.uniform(.6, 1, (k, 1))
        lean = r.uniform(-.35, .35, 2)
        t = R * r.uniform(.35, .7)
        low, mid, hi = np.full(k, bed), bed + t + o @ lean, bed + t * 1.12 + (o * .8) @ lean
        T = q + np.concatenate([o * 1.02, o, o * .8])
        P = put(np.concatenate([q + o * 1.02, q + o, q + o * .8]), np.concatenate([low, mid, hi]))
        side = put(q + o, np.zeros(k)) - put(q, np.zeros(1))
        N = np.concatenate([unit(side), unit(unit(side) + UP * .8), np.repeat(UP[None], k, 0)])
        U = q + (T - q) + r.uniform(-.05, .05, 2)
        tri = [(2 * k, 2 * k + i, 2 * k + i + 1) for i in range(1, k - 1)]
        for b in (0, k):
            for i in range(k):
                j = (i + 1) % k
                tri += [(b + i, b + j, b + k + j), (b + i, b + k + j, b + k + i)]
        m.add(P, N, reg.uv(np.clip(U[:, 0], .01, reg.w - .01), np.clip(U[:, 1], .01, reg.h - .01)), tri, float(r.uniform(.8, 1)), shade=False)


# --- pieces ------------------------------------------------------------------------------------------------------------
def square(name, w=2, h=2, **kw):
    def make(m):
        reg, put = paving(m, name, w, h, **kw)
        box_base(m, reg, -w / 2, w / 2, -h / 2, h / 2)
        spots = {'floor_tile_d': [(1.5, 1.2, .12), (1.5, 1.5, .1), (.5, .84, .07)], 'floor_slab_d': [(.62, 1.05, .1), (.3, 1.1, .07), (1.0, .6, .08)], 'floor_cobble_b': [(1.25, .75, .1)], 'floor_tile_c': [(1.5, 1.84, .06)]}.get(name)
        if spots:
            shards(m, reg, put, spots, 9 if name[-1] in 'd' else 5)
    return make


def border(m):
    # laid over the seam between two floors, so its joints stay above them
    reg, _ = paving(m, 'floor_border', 2, .5, bed=-.004)
    box_base(m, reg, -1, 1, -.25, .25, y0=-.004)


def border_corner(m):
    reg, _ = paving(m, 'floor_border_corner', .5, .5, stones=False)
    _, H = sculpt('floor_border_corner')
    y = lambda a, b: float(np.median(H[int(b * 256) - 2:int(b * 256) + 3, int(a * 256) - 2:int(a * 256) + 3]))
    rings = [(.243, -.004), (.232, .002), (.135, .002), (.122, .006), (.03, y(.25, .25))]
    P, T, tri = [], [], []
    for e, z in rings:
        for sx, sz in ((-1, 1), (1, 1), (1, -1), (-1, -1)):
            P.append((sx * e, z, sz * e)); T.append((.25 + sx * e, .25 - sz * e))
    for k in range(len(rings) - 1):
        for i in range(4):
            j = (i + 1) % 4
            tri += [(4 * k + i, 4 * k + j, 4 * k + 4 + j), (4 * k + i, 4 * k + 4 + j, 4 * k + 4 + i)]
    k = 4 * len(rings) - 4
    tri += [(k, k + 1, k + 2), (k, k + 2, k + 3)]
    T = np.array(T)
    m.add(P, UP, reg.uv(T[:, 0], T[:, 1]), tri, 1.0, shade=False)
    box_base(m, reg, -.25, .25, -.25, .25, y0=-.004)


def disc(name, bronze, extra=None):
    """Round floor piece of 4 m: ragged rim instead of the square of the picture."""
    def make(m):
        reg, put = paving(m, name, 4, 4)
        n = 48
        a = np.linspace(0, 2 * math.pi, n, endpoint=False)
        q = 2 + np.stack([np.cos(a), np.sin(a)], 1) * 1.955
        P = np.concatenate([put(np.array([[2., 2.]]), np.array([-.02])), put(q, np.full(n, -.02)), put(2 + (q - 2) * 1.01, np.full(n, -.15 if name != 'arena_center' else -.2))])
        T = np.concatenate([[[2., 2.]], q, q])
        tri = [(0, 1 + i, 1 + (i + 1) % n) for i in range(n)]
        for i in range(n):
            j = (i + 1) % n
            tri += [(1 + i, 1 + n + i, 1 + n + j), (1 + i, 1 + n + j, 1 + j)]
        m.add(P, UP, reg.uv(T[:, 0], T[:, 1]), tri, 1.0, shade=False)
        for r0, r1, y0, y1 in bronze:                                    # raised metal
            k = 48
            for i in range(k):
                b = [2 * math.pi * (i + e) / k for e in (0, 1)]
                O = np.array([(2 + math.cos(g) * r, 2 + math.sin(g) * r) for r in ((r0, r0 + (r1 - r0) * .3, r1 - (r1 - r0) * .3, r1) if r1 - r0 > .05 else (r0, r1)) for g in b])
                z = np.array([y0, y0, y1, y1, y1, y1, y0, y0] if len(O) == 8 else [y1] * 4)
                m.add(put(O, z), UP, reg.uv(O[:, 0], O[:, 1]), [t for e in range(0, len(O) - 2, 2) for t in ((e, e + 1, e + 3), (e, e + 3, e + 2))], 1.0, shade=False)
        if extra:
            extra(m, reg, put)
    return make


def bell_relief(m, reg, put):
    """The bell in the medallion stands a little proud of its sunk field."""
    k, c = .74, 2.0
    L = [(1.0, .02), (.97, .1), (.9, .2), (.78, .27), (.6, .31), (.4, .36), (.22, .44), (.09, .56), (0, .6)]
    rows = [[(c - w * k * .62, c - .33 + y * k * .92), (c - w * k * .3, c - .33 + y * k * .92), (c + w * k * .3, c - .33 + y * k * .92), (c + w * k * .62, c - .33 + y * k * .92)] for y, w in L]
    O = np.array(rows).reshape(-1, 2)
    m.add(put(O, np.tile([-.008, .012, .012, -.008], len(L))), UP, reg.uv(O[:, 0], O[:, 1]), [t for i in range(len(L) - 1) for j in range(3) for t in ((4 * i + j, 4 * i + j + 1, 4 * i + j + 5), (4 * i + j, 4 * i + j + 5, 4 * i + j + 4))], 1.0, shade=False)


def clapper(m, reg, put):
    n = 24
    rs = [(.5, .003), (.44, .009), (.3, .012), (.15, .03), (0, .035)]
    P, T, tri = [], [], []
    for r, z in rs:
        for i in range(n):
            a = 2 * math.pi * i / n
            P.append((2 + math.cos(a) * r, 2 + math.sin(a) * r, z))
    P = np.array(P)
    for k in range(len(rs) - 1):
        for i in range(n):
            j = (i + 1) % n
            tri += [(k * n + i, k * n + j, (k + 1) * n + j), (k * n + i, (k + 1) * n + j, (k + 1) * n + i)]
    m.add(put(P[:, :2], P[:, 2]), UP, reg.uv(P[:, 0], P[:, 1]), tri, 1.0, shade=False)


def tomb(m):
    reg, put = paving(m, 'floor_tomb', 2.2, .85, turn=True)
    # lies along Z, head to the back; the figure is real relief
    U = [.3, .34, .7, 1.15, 1.38, 1.46, 1.5, 1.56, 1.66, 1.78, 1.86, 1.89]
    V = [.02, .17, .15, .12, .17, .16, .1, .085, .1, .075, .03, .004]
    O, z = [], []
    for u, v in zip(U, V):
        for f, y in ((-1, -.026), (-.62, -.01), (0, -.004), (.62, -.01), (1, -.026)):
            O.append((u, .425 + v * f)); z.append(y)
    O = np.array(O)
    m.add(put(O, np.array(z)), UP, reg.uv(O[:, 0], O[:, 1]), [t for i in range(len(U) - 1) for j in range(4) for t in ((5 * i + j, 5 * i + j + 1, 5 * i + j + 6), (5 * i + j, 5 * i + j + 6, 5 * i + j + 5))], 1.0, shade=False)
    P = np.array([[-.425, -.034, 1.1], [.425, -.034, 1.1], [.425, -.034, -1.1], [-.425, -.034, -1.1]])
    m.add(P, UP, reg.uv([0, 0, 2.2, 2.2], [.85, 0, 0, .85]), [(0, 1, 2), (0, 2, 3)], 1.0, shade=False)
    box_base(m, reg, -.425, .425, -1.1, 1.1, flat=False)


def grate(m):
    reg = regions()['floor_grate']
    k = .4
    q = [(-.5, .5), (.5, .5), (.5, -.5), (-.5, -.5)]
    P = [(x, .004, z) for x, z in q] + [(x * .8, .004, z * .8) for x, z in q] + [(x * .8, -.13, z * .8) for x, z in q]
    T = np.array([(x + .5, .5 - z) for x, _, z in P])
    tri = []
    for a in (0, 4):
        for i in range(4):
            j = (i + 1) % 4
            tri += [(a + i, a + j, a + 4 + j), (a + i, a + 4 + j, a + 4 + i)]
    m.add(P, UP, reg.uv(T[:, 0], T[:, 1]), tri, np.array([1.] * 8 + [.25] * 4), shade=False)
    m.add([(x * .8, -.13, z * .8) for x, z in q], UP, reg.uv([.2, .8, .8, .2], [.2, .2, .8, .8]), [(0, 1, 2), (0, 2, 3)], .8, shade=False)
    box_base(m, reg, -.5, .5, -.5, .5, y0=.004, flat=False)
    r = m.r

    class strip:                                                        # the iron of the frame, along one side
        atlas, w, h = 'floor', .9, .07
        uv = staticmethod(lambda a, b: reg.uv(.05 + np.asarray(a), .015 + np.asarray(b)))
    for i in range(6):
        x = -.33 + i * .132
        bent = i == 3
        z = np.linspace(-.41, .41, 5 if bent else 3)
        pts = [(x + r.uniform(-.004, .004) + (.05 * math.exp(-(t / .16) ** 2) if bent else 0), -.012 - (.045 * math.exp(-(t / .16) ** 2) if bent else 0), t) for t in z]
        m.tube(pts, .021, 4, strip, tone=1.0, square=True, caps=(False, False))
    for z in (-.14, .14):
        m.tube([(-.41, -.022, z), (.41, -.022, z)], .016, 4, strip, tone=.9, square=True, caps=(False, False))


# --- arena ----------------------------------------------------------------------------------------------------------------
HALF = math.pi / 12
# radii of the rows; None marks the bronze inlay between two rows
ROWS = [(1.9, 2.85), (2.85, 3.85), 'B', (4.15, 5.05), (5.05, 6.0), (6.0, 6.95), (6.95, 7.85), 'B', (8.15, 9.05), (9.05, 10.0), (10.0, 10.95), (10.95, 11.85), 'B', (12.15, 13.0)]
SHIFT = [.12, -.1, 0, .07, -.06, .055, -.05, 0, .04, -.035, .035, -.03, 0, .008]


def polar(r, a, y):
    return np.stack([np.sin(a) * r, np.broadcast_to(y, np.shape(a)), np.cos(a) * r], -1)


def slab(m, r0, r1, a0, a1, reg, y=0.0, lean=(0, 0), tone=1.0, gap=.006, depth=-.12, flip=False):
    """Curved paving stone: top in strips along the arc, two steps down into the joint."""
    n = max(1, int(round((a1 - a0) * r1 / .5)))
    am, rm = (a0 + a1) / 2, (r0 + r1) / 2
    lev = lambda a, r: y + lean[0] * (r - rm) + lean[1] * (a - am) * rm
    P, T = [], []
    rings = [(gap, depth, 0), (gap + .006, -.012, 1), (gap + .02, 0, 1)]
    for g, d, on in rings:
        for r, side in ((r0 + g, 0), (r1 - g, 1)):
            a = np.linspace(a0 + g / r, a1 - g / r, n + 1)
            yy = np.array([lev(q, r) + d if on else d for q in a])
            P.append(polar(r, a, yy))
            u, v = (a - a0) / (a1 - a0), np.full(n + 1, (r - r0) / (r1 - r0))
            T.append(np.stack([1 - u if flip else u, 1 - v if not flip else v], 1))
    P, T = np.concatenate(P), np.concatenate(T)
    k = n + 1
    I = lambda ring, side, i: (ring * 2 + side) * k + i
    tri = []
    for i in range(n):
        tri += [(I(2, 0, i), I(2, 1, i), I(2, 1, i + 1)), (I(2, 0, i), I(2, 1, i + 1), I(2, 0, i + 1))]
        for g in (0, 1):
            for s in (0, 1):
                tri += [(I(g, s, i), I(g, s, i + 1), I(g + 1, s, i + 1)), (I(g, s, i), I(g + 1, s, i + 1), I(g + 1, s, i))]
    for g in (0, 1):
        for e in (0, n):
            tri += [(I(g, 0, e), I(g, 1, e), I(g + 1, 1, e)), (I(g, 0, e), I(g + 1, 1, e), I(g + 1, 0, e))]
    N = np.repeat(unit(A3(0, 1, 0) - polar(1, np.array(am), 0) * lean[0])[None], len(P), 0)
    c = np.where(np.arange(len(P)) < 2 * k, .35, 1.0)[:, None] * np.asarray(tone) * np.ones(3)
    m.add(P, N, reg.frac(T[:, 0], T[:, 1]), tri, c, shade=False)


def wedge(v):
    """30 degrees of the choir floor. The radial joints are staggered alike in a and b, so every wedge meets every other."""
    def make(m):
        R = regions()
        r = m.r
        slick, split, plain = [2, 6, 9], [4, 11], [0, 1, 3, 5, 7, 8, 10]
        nr = 0
        for row, sh in zip(ROWS, SHIFT):
            if row == 'B':
                nr += 1
                c = (4, 8, 12)[nr - 1]
                seg = 3 * nr + 1
                lost = {(0, 2): 1, (1, 3): 4}.get((v, nr))
                for i in range(seg):
                    a0, a1 = -HALF + 2 * HALF * i / seg, -HALF + 2 * HALF * (i + 1) / seg
                    bz = R['bronze']
                    if lost == i:                                        # torn out: the bed shows
                        slab(m, c - .15, c + .15, a0, a1, R['rubble'], y=-.03, tone=.6, gap=.002, depth=-.1)
                        continue
                    n = max(1, int(round((a1 - a0) * c / .5)))
                    a = np.linspace(a0, a1, n + 1)
                    L = (a - a[0]) * c
                    o = (r.integers(0, 6) * .5) % max(.5, 4 - L[-1] - .01)
                    lift = .006 + r.uniform(-.002, .003)
                    for (ra, ya, va), (rb, yb, vb) in (((c - .146, -.02, .0), (c - .142, lift, .008)), ((c - .142, lift, .008), (c + .142, lift, .292)), ((c + .142, lift, .292), (c + .146, -.02, .3))):
                        P = np.concatenate([polar(ra, a, ya), polar(rb, a, yb)])
                        m.add(P, UP, bz.uv(np.tile(o + L, 2), np.repeat([.3 - va, .3 - vb], n + 1)), [t for j in range(n) for t in ((j, j + 1, n + 2 + j), (j, n + 2 + j, n + 1 + j))], 1.0, shade=False)
                continue
            r0, r1 = row
            a0, a1 = -HALF + sh, HALF + sh
            L = (a1 - a0) * (r0 + r1) / 2
            k = max(1, int(round(L / 1.28)))
            w = r.uniform(.8, 1.2, k)
            cut = a0 + (a1 - a0) * np.append(0, np.cumsum(w) / w.sum())
            for i in range(k):
                x = r.random()
                rim = r0 > 12
                kind = split if x < (.22 if rim else .1) else slick if x < .3 else plain
                reg = R[f'slab{kind[int(r.integers(len(kind)))]}']
                t = m.tone(.13)
                if kind is slick:
                    t = t * .8
                sunk = r.random() < (.2 if rim else .06)
                y = -.03 - .03 * r.random() if sunk else r.uniform(-.009, .003)
                lean = r.uniform(-.006, .006, 2) if not rim else (r.uniform(-.05, .004), r.uniform(-.012, .012))
                if (cut[i + 1] - cut[i]) * r1 > 1.0 and r.random() < .14 and not rim:      # two half stones instead of one
                    h = (r0 + r1) / 2 + r.uniform(-.1, .1)
                    for q0, q1 in ((r0, h), (h, r1)):
                        slab(m, q0, q1, cut[i], cut[i + 1], R[f'slab{int(r.choice(plain))}'], r.uniform(-.008, .003), r.uniform(-.006, .006, 2), m.tone(.13), flip=r.random() < .5)
                    continue
                slab(m, r0, r1, cut[i], cut[i + 1], reg, y, lean, t, flip=r.random() < .5)
        # dark water below the joints, and the broken outer edge
        a = np.linspace(-HALF, HALF, 9)
        P = np.concatenate([polar(0.0, a, -.1), polar(12.96, a, -.1)])
        m.add(P, UP, R['dark'].uv(np.full(18, .3), np.full(18, .3)), [t for j in range(8) for t in ((j, 9 + j, 10 + j), (j, 10 + j, j + 1))], .12, shade=False)
        reg = R['cope']
        for j in range(8):
            A, B = a[j], a[j + 1]
            jut = r.uniform(-.05, .0, 2)
            P = np.concatenate([polar(12.93 + jut[0], np.array([A, B]), -.35), polar(12.99, np.array([A, B]), -.06)])
            m.add(P, unit(polar(1, np.array((A + B) / 2), .1)), reg.uv([.4 * j, .4 * j + .85, .4 * j + .85, .4 * j][:2] * 2, [.05, .05, .4, .4]), [(0, 1, 3), (0, 3, 2)], .7 * m.tone(), shade=False)
    return make


PIECES = {
    **{f'floor_{k}_{c}': ('floor', square(f'floor_{k}_{c}', steps=1 if k == 'cobble' else 2)) for k, n in (('tile', 'abcd'), ('slab', 'abcd'), ('cobble', 'ab')) for c in n},
    'floor_border': ('floor', border), 'floor_border_corner': ('floor', border_corner),
    'floor_medallion': ('floor', disc('floor_medallion', [(.604, .636, 0, .006), (1.104, 1.136, 0, .006), (1.384, 1.416, 0, .006)], bell_relief)),
    'floor_tomb': ('floor', tomb), 'floor_grate': ('floor', grate),
    'arena_wedge_a': ('yard', wedge(0)), 'arena_wedge_b': ('yard', wedge(1)),
    'arena_center': ('yard', disc('arena_center', [(1.02, 1.2, -.002, .014)], clapper)),
}
