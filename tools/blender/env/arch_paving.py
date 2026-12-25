"""Floor and arena pieces of arch.glb: real stones over the sculpted height fields of the atlas.

Plan view: x of the patch = +X, y of the patch = -Z, so a floor reads the right way round from the camera. The normal map
already holds the rounded arrises; the vertex normals only lean with the stone. How light or dark a stone is lies in its
vertex colours, because the floor shader of the game flattens what is painted into the texture.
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
    k[1:] = np.clip(k[1:], -.045, .045)
    f = lambda q: np.clip(k[0] + (np.asarray(q) - c) @ k[1:], -.06, .05)
    f.lean = k[1:]
    return f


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


def value(r, spread):
    """How light one stone of a floor is, with a hint of warm or cold. One in seven is clearly darker."""
    k = 1 + r.uniform(-spread, spread)
    if r.random() < .14:
        k *= 1 - spread * r.uniform(.6, 1.1)
    w = r.uniform(-.3, .3) * spread
    return k * A3(1 + w, 1, 1 - 1.2 * w)


def paving(m, name, w, h, ring=.011, bed=-.02, stones=True, top=None, turn=False, steps=2, spread=.13, settle=None):
    """Lays all stones of a region: flat tops with their own tilt, two rounded steps down into the joint, a bed below.
    A stone that runs on in the next piece keeps the common value and level along that border and changes from there.
    settle(): how far a stone went up or down, and its extra tilt."""
    out, H = sculpt(name)
    reg = regions()[name]
    put = (lambda q, y: np.column_stack([-(np.asarray(q)[:, 1] - h / 2), y, -(np.asarray(q)[:, 0] - w / 2)])) if turn else (lambda q, y: np.column_stack([np.asarray(q)[:, 0] - w / 2, y, h / 2 - np.asarray(q)[:, 1]]))
    lim = np.array([w, h])

    def lay(q, y, tri, z, t):
        """Corners q at height y; t: value of the stone."""
        q = np.asarray(q)
        own = (np.minimum(q, lim - q).min(1) > .003).astype(float)[:, None]
        a, b = z.lean * 1.8
        N = np.array([b, 1, a] if turn else [-a, 1, b])
        m.add(put(q, y), UP + (N - UP) * own, reg.uv(q[:, 0], q[:, 1]), tri, 1 + (t - 1) * own, shade=False)

    def one(poly, z, inner, mid, t):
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
        lay(T, np.concatenate([y for _, y in rows]), tri, z, t)

    for kind, s in out if stones else ():
        if kind == 'hole':
            continue
        if kind == 'ring':
            cx, cy, r0, r1, a0, a1 = s
            n = max(3, int(math.ceil((a1 - a0) * r1 / .32)))
            e = .007 / max(r1, .1)
            full = a1 - a0 > 6.2
            t = value(m.r, spread * .7)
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
                lay(O, zz, tri, z, t)
            continue
        if len(s) < 3:
            continue
        s = inside([tuple(q) for q in s], w, h)
        if not s:
            continue
        if settle:
            dy, tx, ty = settle()
            f, c = plane(H, s), np.mean(s, 0)
            z = lambda q: f(q) + dy + (np.asarray(q) - c) @ (tx, ty)
            z.lean = f.lean + (tx, ty)
        r = min(ring, .2 * math.sqrt(abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(s, s[1:] + s[:1]))) / 2))
        z = z if settle else plane(H, s)
        rim = lambda p, q: any(abs(p[a] - v) < 1e-6 and abs(q[a] - v) < 1e-6 for a, v in ((0, 0), (0, w), (1, 0), (1, h)))
        free = np.array([0.0 if rim(a, b) else 1.0 for a, b in zip(s, s[1:] + s[:1])])   # half stones run on in the next piece
        t = value(m.r, spread)
        one(s, z, inset(s, free * r), inset(s, free * r * .35), t if free.all() else 1 + (t - 1) * .5)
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


def centre(poly):
    return tuple(np.mean(np.asarray(poly), 0))


# --- pieces ------------------------------------------------------------------------------------------------------------
def square(name, w=2, h=2, **kw):
    def make(m):
        kw.setdefault('spread', .19 if 'slab' in name else .12)
        reg, put = paving(m, name, w, h, **kw)
        box_base(m, reg, -w / 2, w / 2, -h / 2, h / 2)
        gone = [centre(s) for kind, s in sculpt(name)[0] if kind == 'hole'] if name[-1] in 'bd' and 'tile' in name or name == 'floor_slab_d' else []
        spots = {'floor_cobble_b': [(1.25, .75, .1)]}.get(name) or [(x, y, .07) for x, y in gone]
        if spots:
            shards(m, reg, put, spots, 9 if name[-1] in 'd' else 5)
    return make


def border(m):
    # Laid over the seam between two floors or on trodden snow. Every stone settled on its own; what sank, or is gone, lies under the
    # ground there, so the kerb breaks off and comes up again.
    r = m.r

    def settle():
        if r.random() < .3:
            return -.03, *r.choice([-1, 1], 2) * (r.uniform(.03, .07), r.uniform(.05, .12))
        return r.uniform(-.006, .016), r.uniform(-.015, .015), r.uniform(-.05, .05)
    paving(m, 'floor_border', 2, .5, bed=-.13, settle=settle)              # no bed of its own: snow or floor shows between the stones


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


def block(m, box, poly, reg, y=0.0, lean=(0, 0), tone=1.0, gap=.006, depth=-.07, flip=False, soft=.02):
    """Paving stone of the choir, whole or a piece of one. box: (r0, r1, a0, a1) of the whole stone; poly: outline in metres
    from the middle of the box, along the arc and outwards."""
    r0, r1, a0, a1 = box
    rm, am = (r0 + r1) / 2, (a0 + a1) / 2
    L, W = (a1 - a0) * rm, r1 - r0
    n = len(poly)
    area = abs(sum(p[0] * q[1] - q[0] * p[1] for p, q in zip(poly, poly[1:] + poly[:1]))) / 2
    soft = min(soft, .12 * math.sqrt(area))
    seg = [max(1, int(round(math.dist(p, q) / .5))) if abs(p[1] - q[1]) < .4 * math.dist(p, q) else 1 for p, q in zip(poly, poly[1:] + poly[:1])]
    P, C = [], []
    for g, d, on, c in ((gap, depth, 0, .5), (gap + soft * .3, -.013, 1, .86), (gap + soft, 0, 1, 1.0)):
        q = inset(poly, [g] * n)
        q = np.concatenate([q[i] + (q[(i + 1) % n] - q[i]) * (np.arange(seg[i]) / seg[i])[:, None] for i in range(n)])
        P.append(np.column_stack([q, (y + q[:, 1] * lean[0] + q[:, 0] * lean[1]) * on + d])); C.append(np.full(len(q), c))
    k = len(P[0])
    mid = P[2].mean(0)
    Q = np.concatenate(P + [mid[None]])
    a, r = am + Q[:, 0] / rm, rm + Q[:, 1]
    tri = [(3 * k, 2 * k + i, 2 * k + (i + 1) % k) for i in range(k)]
    for e in (0, k):
        for i in range(k):
            j = (i + 1) % k
            tri += [(e + i, e + j, e + k + j), (e + i, e + k + j, e + k + i)]
    out, along = polar(1.0, a, 0), np.stack([np.cos(a), a * 0, -np.sin(a)], -1)
    N = UP - out * lean[0] * 2 - along * lean[1] * 2
    u, v = np.clip(Q[:, 0] / L + .5, .004, .996), np.clip(Q[:, 1] / W + .5, .004, .996)
    m.add(polar(r, a, Q[:, 2]), N, reg.frac(1 - u if flip else u, 1 - v if flip else v), tri, np.append(np.concatenate(C), 1.0)[:, None] * np.asarray(tone) * np.ones(3), shade=False)


def slab(m, r0, r1, a0, a1, reg, y=0.0, lean=(0, 0), tone=1.0, flip=False, corners=.0, parts=1, sink=.012, **kw):
    """One stone of a row. corners: chance of each corner to be knocked off; parts: into how many pieces it broke."""
    r = m.r
    L, W = (a1 - a0) * (r0 + r1) / 2, r1 - r0
    box = (r0, r1, a0, a1)
    q = [(-L / 2, -W / 2), (L / 2, -W / 2), (L / 2, W / 2), (-L / 2, W / 2)]
    whole, bits = [q], []
    while len(whole) < parts:
        p = whole.pop(int(np.argmax([hull(x) for x in whole])))
        c, t = np.mean(p, 0), r.uniform(-.7, .7) + (0 if np.ptp(np.array(p)[:, 0]) > np.ptp(np.array(p)[:, 1]) else math.pi / 2)
        whole += [x for x in cut_poly(p, (c[0] + r.uniform(-.12, .12), c[1] + r.uniform(-.08, .08)), (math.cos(t), math.sin(t))) if len(x) > 2]
    for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
        if r.random() < corners:
            R, t = r.uniform(.1, .24), math.atan2(sy, sx) + r.uniform(-.45, .45)
            nn = (math.cos(t), math.sin(t))
            o = (sx * L / 2 - nn[0] * R, sy * W / 2 - nn[1] * R)
            i = next((i for i, p in enumerate(whole) if any(math.dist(v, (sx * L / 2, sy * W / 2)) < 1e-6 for v in p)), None)
            if i is not None:
                off, rest = cut_poly(whole[i], o, nn)
                if len(rest) > 2 and hull(rest) > .06 and len(off) > 2:
                    whole[i] = rest
                    bits.append(off)
    for i, p in enumerate(whole):
        own = (y, lean) if len(whole) == 1 else (y - r.uniform(0, sink), (lean[0] + r.uniform(-.02, .02), lean[1] + r.uniform(-.02, .02)))
        block(m, box, p, reg, own[0], own[1], np.asarray(tone) * (1 if i == 0 else r.uniform(.9, 1.06)), flip=flip, **kw)
    for p in bits:                                                       # the corner has sunk, or only its bed is left
        if r.random() < .72 and hull(p) > .004:
            block(m, box, p, reg, y - r.uniform(.01, .024), r.uniform(-.09, .09, 2), np.asarray(tone) * r.uniform(.86, 1.12), gap=.008, soft=.03, flip=flip)


def hull(p):
    return abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(p, list(p[1:]) + [p[0]]))) / 2


def trodden(r):
    """Value of the choir floor by distance from the middle: a pale ring worn by feet, wet and dark towards the edge."""
    return (.912 + .07 * math.exp(-((r - 6.4) / 2.4) ** 2) - .09 * min(1, max(0, (r - 9.5) / 3))) * A3(.985, 1, 1)


def wedge(v):
    """30 degrees of the choir floor. The radial joints are staggered alike in a and b, so every wedge meets every other."""
    def make(m):
        R = regions()
        r = m.r
        slick, plain = [2, 6, 9], [0, 1, 3, 8, 10] * 4 + [5]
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
                        slab(m, c - .15, c + .15, a0, a1, R['rubble'], y=-.02, tone=.8, gap=.002)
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
            rim = r0 > 12
            a0, a1 = -HALF + sh, HALF + sh
            L = (a1 - a0) * (r0 + r1) / 2
            k = max(1, int(round(L / 1.28)))
            w = r.uniform(.72, 1.3, k)
            cut = a0 + (a1 - a0) * np.append(0, np.cumsum(w) / w.sum())
            for i in range(k):
                b0, b1 = cut[i], cut[i + 1]
                size = (b1 - b0) * r1
                x = r.random()
                own = lambda: R[f'slab{int(r.choice(plain))}']
                val = lambda: value(r, .14) * trodden((r0 + r1) / 2)
                kw = dict(flip=r.random() < .5, corners=.2 if rim else .08)
                if rim:                                                  # the last row has settled towards the water
                    q0 = r1 - (r.uniform(.08, .2) if r.random() < .3 else 0)
                    slab(m, r0, q0, b0, b1, own(), r.uniform(-.03, -.004), (r.uniform(-.06, -.004), r.uniform(-.02, .02)), val(), parts=1 + int(r.random() < .4), sink=.03, **kw)
                    continue
                if x < .07:                                              # broken across, the parts lie at different levels
                    slab(m, r0, r1, b0, b1, own(), -.002, r.uniform(-.006, .006, 2), val(), parts=int(r.integers(2, 4)), sink=.02, **kw)
                elif x < .1:                                             # one long crack
                    slab(m, r0, r1, b0, b1, R['slab7'], r.uniform(-.009, .003), r.uniform(-.008, .008, 2), val(), **kw)
                elif x < .24:                                            # smooth, holds water
                    slab(m, r0, r1, b0, b1, R[f'slab{int(r.choice(slick))}'], r.uniform(-.014, -.004), (0, 0), val() * .84, **kw)
                elif x < .32:                                            # sunk on one side
                    slab(m, r0, r1, b0, b1, own(), -.018, r.choice([-1, 1], 2) * r.uniform(.012, .026, 2), val() * .94, **kw)
                elif x < .5 and size > 1.0:                              # smaller stones in place of one
                    h = (r0 + r1) / 2 + r.uniform(-.14, .14)
                    g = b0 + (b1 - b0) * r.uniform(.36, .64)
                    for q0, q1, e0, e1 in ((r0, h, b0, b1), (h, r1, b0, g), (h, r1, g, b1)) if r.random() < .6 else ((r0, h, b0, b1), (h, r1, b0, b1)):
                        slab(m, q0, q1, e0, e1, own(), r.uniform(-.014, .003), r.uniform(-.014, .014, 2), val(), **kw)
                else:
                    slab(m, r0, r1, b0, b1, own(), r.uniform(-.009, .003), r.uniform(-.009, .009, 2), val(), **kw)
        # silt under the joints, dark but not black; every ring takes its own bit of stone
        a = np.linspace(-HALF, HALF, 7)
        for j, (q0, q1) in enumerate(zip((0, 4, 8, 11), (4, 8, 11, 12.97))):
            P = np.concatenate([polar(q0, a, -.045), polar(q1, a, -.045)])
            u = np.linspace(.1, 2.1, 7)
            m.add(P, UP, R['dark'].uv(np.tile(u, 2), np.repeat([.1, 1.0], 7)), [t for e in range(6) for t in ((e, 7 + e, 8 + e), (e, 8 + e, e + 1))], np.array([.62, .6, .5]) * (1 - .06 * j), shade=False)
        reg = R['cope']
        a = np.linspace(-HALF, HALF, 9)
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
