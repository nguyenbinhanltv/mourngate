"""Floor pieces as height fields: small tiles, turned slabs, cobbles, border, medallion, tomb slab, grate.

Every function returns (Patch, maps). Patch.stones keeps the outlines for the geometry. Tiles, slabs and cobbles match at
their borders under every quarter turn and next to every variant, because the level lays them that way: joints meet there,
relief and stains run out before it. Stones differ in tone twice: a little here, more in the vertex colours (arch_paving.py).
"""
import math

import numpy as np

import arch_hf as hf
from arch_hf import F, Patch, centroid, cut_poly, rng, shrink, ss

STONE = '#75725f'
DARK = '#5b5b4f'
# Joints and dug-out beds hold trodden earth: clearly darker than the stones, never black.
SOIL = dict(joint='#3b3429', earth='#4d4334', dirt='#2b261c', dirt_amount=.85, rim_soil=.26, ao_mul=.4)


def keep(p, poly, kind='stone'):
    p.stones.append((kind, [(float(x), float(y)) for x, y in poly]))


def tone_of(r, spread=.12, odd=.14):
    """Tone and hue of one stone: every seventh is clearly darker or browner."""
    if r.random() < odd:
        return r.uniform(.66, .8), r.uniform(.2, .9)
    return 1 + r.uniform(-spread, spread), r.uniform(-.55, .5)


def laid(p, poly, r, gap=.0075, lift=.007, lean=.009, **kw):
    """One paving stone with its own height, tilt, tone and polish."""
    t, h = tone_of(r)
    o = dict(z=r.uniform(-lift, lift), tilt=r.uniform(-lean, lean, 2), tone=t, hue=h, rough=r.uniform(.74, .88), corners=.13, chips=.8)
    o.update(kw)
    q = shrink(poly, gap)
    p.stone(q, **o)
    keep(p, q)


def broken(p, poly, r, n=2, gap=.006, drop=.012, lose=0.0, tone=None, **kw):
    """A stone in pieces: cut along n lines, each piece sunk and tilted on its own; some are gone."""
    parts = [poly]
    for _ in range(n):
        i = int(np.argmax([centroid(q)[2] for q in parts]))
        q = parts.pop(i)
        cx, cy, a = centroid(q)
        s = math.sqrt(a)
        w = r.uniform(0, math.pi)
        A, B = cut_poly(q, (cx + r.uniform(-.2, .2) * s, cy + r.uniform(-.2, .2) * s), (math.cos(w), math.sin(w)))
        parts += [x for x in (A, B) if len(x) > 2 and centroid(x)[2] > 1e-4]
    t, h = tone or tone_of(r, .12)
    drop = min(drop, .011)
    for q in parts:
        if r.random() < lose:
            continue
        o = dict(z=-r.uniform(0, drop), tilt=r.uniform(-.014, .014, 2), tone=t * r.uniform(.9, 1.08), hue=h, rough=.86, corners=.25, chips=1.1, bevel=.007, edge=1.5)
        o.update(kw)
        q = shrink(q, gap)
        p.stone(q, **o)
        keep(p, q)


def hole(p, poly, r, depth=.008, stay=0.0):
    """A missing stone: 2 to 3 cm down lies trodden earth with grit in it; sometimes a corner of the stone is still there."""
    q = shrink(poly, -.008)
    win = p.window(min(x for x, _ in q), min(y for _, y in q), max(x for x, _ in q), max(y for _, y in q))
    d = hf.poly_in(p.X[:, win[1]], p.Y[win[0]], q) + p.noise(.07, 3, 92)[win] * F(.012)
    bed = F(-.016) - F(depth) * ss(.0, .09, d) + p.noise(.13, 4, 91)[win] * F(.004)
    p.H[win] = np.where(d > 0, np.minimum(p.H[win], bed), p.H[win])
    if stay:
        cx, cy, a = centroid(poly)
        w = r.uniform(0, 2 * math.pi)
        n = math.cos(w), math.sin(w)
        rest = cut_poly(poly, (cx + n[0] * math.sqrt(a) * (.5 - stay), cy + n[1] * math.sqrt(a) * (.5 - stay)), n)[0]
        if len(rest) > 2 and centroid(rest)[2] > .004:
            broken(p, rest, r, 1, drop=.008)
    keep(p, poly, 'hole')
    m = np.zeros(p.shape, F)
    m[win] = (d > .02) & (p.mask[win] < .5)
    k = max(.3, centroid(poly)[2] / .11)
    p.pebbles(m, int(r.integers(5, 10) * k), .012, .034, seed=int(r.integers(1e6)), tone=(.62, .95))


def loosen(poly, r, k=.006):
    """No mason cut two stones alike: every corner moves a little, so joints run open and close."""
    return [(x + r.uniform(-k, k), y + r.uniform(-k, k)) for x, y in poly]


# Small tiles: (row, column, rows, columns) of stones that cover more than one place, by variant.
JOINED = {0: [(1, 1, 1, 2), (3, 4, 2, 1), (4, 1, 1, 2)], 1: [(0, 3, 1, 2), (2, 1, 2, 1), (4, 3, 1, 2), (1, 4, 2, 1)],
          2: [(3, 1, 2, 2), (1, 3, 1, 2), (0, 0, 1, 2)], 3: [(0, 3, 2, 2), (3, 1, 2, 1), (5, 2, 1, 2)]}


def tiles(v):
    """6 x 6 small tiles, some of them longer stones. a plain, b worn way through the middle, c with a big slab and two smooth
    ones, d broken up."""
    p = Patch(2, 2, seed=100 + v * 13, fold=True)
    p.stones = []
    r = rng(100, v, 2)
    n, s = 6, 2 / 6
    j = np.zeros((n + 1, n + 1, 2))
    j[1:-1, 1:-1] = r.uniform(-.013, .013, (n - 1, n - 1, 2))
    at = lambda a, b: (b * s + j[a, b, 0], a * s + j[a, b, 1])
    box = lambda a, b, h=1, w=1: [at(a, b), at(a, b + w), at(a + h, b + w), at(a + h, b)]
    used = set()
    crack = {0: 1, 1: 2, 2: 0}.get(v)                                    # which of the joined stones has a crack
    for i, (a, b, h, w) in enumerate(JOINED[v]):
        used |= {(a + q, b + e) for q in range(h) for e in range(w)}
        if v == 3 and i == 0:
            broken(p, box(a, b, h, w), r, 3, lose=.12, drop=.02)
        else:
            laid(p, box(a, b, h, w), r, worn=.25 * r.random(), dish=.004, cracks=int(i == crack), tilt=r.uniform(-.016, .016, 2))
    lost = {0: {(5, 2): .45}, 3: {(3, 4): 0, (4, 4): .3, (2, 1): .6}}.get(v, {})
    split = {0: {(0, 4)}, 1: {(5, 0), (3, 3)}, 2: {(1, 5)}, 3: {(5, 4), (3, 3), (1, 0)}}[v]
    slick = {0: {(2, 3)}, 1: {(3, 2), (2, 2)}, 2: {(0, 2), (5, 4)}, 3: {(1, 1)}}[v]
    sunk = {0: (4, 0), 1: (1, 1), 2: (2, 4), 3: (4, 2)}[v]
    for a in range(n):
        for b in range(n):
            if (a, b) in used:
                continue
            poly = box(a, b)
            if (a, b) in lost:
                hole(p, poly, r, stay=lost[a, b])
                continue
            if (a, b) in split:
                broken(p, poly, r, 2 if v == 3 else 1, lose=.15 if v == 3 else 0)
                continue
            cx, cy = (b + .5) * s - 1, (a + .5) * s - 1
            way = math.exp(-((cx * .8 + cy * .6 - .1 * math.sin(cy * 3)) / .5) ** 2) if v == 1 else .35 * math.exp(-(cx * cx + cy * cy) / .5)
            sag = -.012 * math.exp(-((cx - .4) ** 2 + (cy - .4) ** 2) / .12) if v == 3 else 0
            kw = dict(worn=way * .9, dish=.004 * way, rough=r.uniform(.74, .88) - .16 * way)
            if (a, b) in slick:
                kw.update(rough=.42, worn=.6, tone=r.uniform(.74, .88), hue=-.3)
            if (a, b) == sunk:
                kw.update(tilt=r.choice([-1, 1], 2) * r.uniform(.02, .032, 2))
            z = r.uniform(-.007, .007) + sag - .003 * way
            laid(p, poly, r, z=z, **kw)
    return p, p.finish(STONE, stain=.45, tread=.12, **SOIL)


def slabs(v):
    """0.7 m slabs turned by 45 degrees with small square insets at every other joint. The four in the middle differ from
    variant to variant, d is badly broken; those on the border are shared with the next tile."""
    p = Patch(2, 2, seed=300 + v * 17, fold=True)
    p.stones = []
    r = rng(300, v, 2)
    k = .5
    cut = .092                                                          # half diagonal cut away for the insets
    def slab(cx, cy):
        a, b = cx - k, cx + k
        # corners at (cx -+ .5, cy) and (cx, cy -+ .5); insets sit where both coordinates are whole
        pts = []
        for px, py, dx, dy in ((a, cy, 1, 0), (cx, cy - k, 0, 1), (b, cy, -1, 0), (cx, cy + k, 0, -1)):
            if abs(px - round(px)) < 1e-6 and abs(py - round(py)) < 1e-6:
                c = cut
                pts += [(px + dx * c - dy * c, py + dy * c + dx * c), (px + dx * c + dy * c, py + dy * c - dx * c)]
            else:
                pts.append((px, py))
        cxy = np.mean(pts, 0)
        return sorted(pts, key=lambda q: math.atan2(q[1] - cxy[1], q[0] - cxy[0]))
    inner = [(.5, 1), (1, .5), (1.5, 1), (1, 1.5)]
    rim = [(i * .5, m * .5) for i in range(5) for m in range(5) if (i + m) % 2 and (i * .5, m * .5) not in inner]
    tips = {0: (1, 6), 1: (3,), 2: (0, 5), 3: (2, 4, 7)}[v]                # border slabs whose tip broke off inside this tile
    torn = {1: 5, 2: 2, 3: 1}.get(v)                                     # and one with a crack
    for i, c in enumerate(rim):
        poly = slab(*c)
        n = np.array([1. - c[0] if c[0] in (0., 2.) else 0., 1. - c[1] if c[1] in (0., 2.) else 0.])      # inwards
        same = dict(z=0, tone=1.0, hue=0, rough=.8, worn=.1)
        if i in tips:
            u = np.array([-n[1], n[0]]) * r.uniform(-.45, .45)
            a, b = cut_poly(poly, np.array(c) + n * r.uniform(.22, .3), (n + u) / np.linalg.norm(n + u))
            q = shrink(b, .006)
            p.stone(q, corners=.1, chips=1.0, edge=1.3, **same)
            keep(p, q)
            laid(p, a, r, gap=.006, z=-r.uniform(.002, .012), tilt=r.uniform(-.025, .025, 2), corners=.3, chips=1.4, edge=1.4)
            continue
        q = shrink(poly, .008)
        p.stone(q, corners=.14, chips=.7, cracks=int(i == torn), dish=.003, **same)
        keep(p, q)
    for w, c in enumerate(inner):
        poly = loosen(slab(*c), r)
        lean = r.uniform(-.013, .013, 2)
        if v == 0 and w == 1:
            broken(p, poly, r, 1, drop=.006)
        elif v == 0 and w == 3:                                          # sank on one side
            laid(p, poly, r, z=-.004, tilt=(.028, -.018), worn=.3, dish=.004)
        elif v == 1 and w == 2:                                          # one slab was replaced by small tiles
            o, u, q = np.array(c), np.array([.25, .25]), np.array([-.25, .25])
            for a in (-1, 0):
                for b in (-1, 0):
                    quad = [o + u * a + q * b, o + u * (a + 1) + q * b, o + u * (a + 1) + q * (b + 1), o + u * a + q * (b + 1)]
                    if (a, b) == (0, -1):
                        hole(p, [tuple(x) for x in quad], r, stay=.4)
                    else:
                        laid(p, loosen([tuple(x) for x in quad], r, .008), r, tilt=r.uniform(-.02, .02, 2))
        elif v == 1 and w == 0:                                          # and one by two long stones
            for q in cut_poly(poly, (c[0] + .05, c[1] - .03), (math.sqrt(.5), math.sqrt(.5))):
                laid(p, q, r, gap=.007, tilt=r.uniform(-.018, .018, 2), worn=.3, corners=.2)
        elif v == 2 and w == 0:
            laid(p, poly, r, rough=.4, worn=.75, tone=.8, hue=-.4, dish=.008, tilt=lean)
        elif v == 2 and w == 3:
            laid(p, poly, r, cracks=1, corners=.4, tilt=lean)
        elif v == 2 and w == 2:
            q = cut_poly(poly, (c[0] - .06, c[1] - .02), (math.sqrt(.5), -math.sqrt(.5)))
            laid(p, q[0], r, gap=.008, z=.004, tilt=(-.02, .012), corners=.2)
            laid(p, q[1], r, gap=.008, z=-.007, tilt=(.02, .016), worn=.5, dish=.004)
        elif v == 3:
            if w == 0:
                a, b = cut_poly(poly, (c[0] - .04, c[1] + .05), (math.cos(.4), math.sin(.4)))
                hole(p, a, r)
                broken(p, b, r, 2, lose=.2, drop=.02)
            elif w == 1:
                broken(p, poly, r, 3, lose=.12, drop=.022)
            elif w == 2:
                broken(p, poly, r, 1, drop=.012)
            else:
                laid(p, poly, r, cracks=1, corners=.5, chips=1.4, tilt=lean)
        else:
            laid(p, poly, r, worn=.25 + .5 * r.random(), dish=.006, rough=r.uniform(.66, .84), tilt=lean)
    for i in range(3):
        for m in range(3):
            c = (float(i), float(m))
            e = cut - .001
            sq = [(c[0] - e, c[1] - e), (c[0] + e, c[1] - e), (c[0] + e, c[1] + e), (c[0] - e, c[1] + e)]
            same = c != (1., 1.)
            q = shrink(sq, .007)
            if not same and v == 3:
                hole(p, sq, r)
                continue
            p.stone(q, seed=9 if same else 70 + v, z=.001, tone=.74 if same else r.uniform(.62, .95), hue=.15, rough=.7, corners=0, chips=0 if same else 1)
            keep(p, q)
            if i % 2 == 0 and m % 2 == 0 or not same and v == 0:          # the nail is left in the corners of the tile, 2 m apart
                nail(p, *c, .034, seed=0)
    if v == 3:
        m = (p.mask < .5) & (hf.blur(p.mask, 14) < .35)
        p.pebbles(m.astype(F), 24, .012, .04, seed=4, tone=(.6, 1.0))
    return p, p.finish(STONE, stain=.45, tread=.12, **SOIL)


def nail(p, x, y, R, seed=0, metal='#4a3a2e', h=.012):
    """Hand-made nail head driven into the stone: four hammered facets, rusty."""
    win = p.window(x - R, y - R, x + R, y + R, .012)
    X, Y = p.X[:, win[1]] - F(x), p.Y[win[0]] - F(y)
    a = .35 + seed * .7
    u, w = X * F(math.cos(a)) + Y * F(math.sin(a)), Y * F(math.cos(a)) - X * F(math.sin(a))
    q = np.maximum(np.abs(u), np.abs(w)) * F(.8) + (np.abs(u) + np.abs(w)) * F(.2)
    top = F(.004 + h) - q * F(h / R) + hf.gn(q.shape, (5, 5), seed + 3) * F(.0012)
    base = np.median(p.H[win])
    on = (q < R)
    p.H[win] = np.where(on, base + top, p.H[win] - F(.004) * ss(R * 1.5, R, q))
    paint(p, win, on, metal, .62, .75)


def paint(p, win, on, colour, rough, metal=0.0, tone=1.0):
    """Turns the covered samples into another substance."""
    if p.paint_c is None:
        p.paint_c = np.zeros((*p.shape, 3), F)
    on = on.astype(F) if on.dtype == bool else on
    c = hf.lin(colour) * F(tone)
    p.paint_c[win] = np.where(on[..., None] > .01, c, p.paint_c[win])
    p.paint[win] = np.maximum(p.paint[win], on)
    p.metal[win] = p.metal[win] + on * (F(metal) - p.metal[win])
    p.rough[win] = p.rough[win] + on * (F(rough) - p.rough[win])


def voronoi_cells(pts, reach=.5, box=(-.5, -.5, 2.5, 2.5)):
    pts = np.asarray(pts, float)
    out = []
    for i, c in enumerate(pts):
        poly = [(c[0] - reach, c[1] - reach), (c[0] + reach, c[1] - reach), (c[0] + reach, c[1] + reach), (c[0] - reach, c[1] + reach)]
        d = np.hypot(*(pts - c).T)
        for k in np.argsort(d)[1:26]:
            if d[k] > 2 * reach or len(poly) < 3:
                break
            m, n = (c + pts[k]) / 2, (c - pts[k]) / d[k]
            poly = cut_poly(poly, m, n)[0]
        out.append(poly)
    return out


def cobbles(v):
    """Round-shouldered setts of 12-18 cm; a trodden way in a, pulled-out stones and mud in b."""
    p = Patch(2, 2, seed=500 + v * 19, bed=-.03, bed_rough=.006, fold=True)
    p.stones = []
    r = rng(500, v)
    half = [0, .175, .345, .505, .67, .835]
    side = half + [1.0] + [2 - x for x in reversed(half[1:])]
    rim = [(x, 0.) for x in side] + [(x, 2.) for x in side] + [(2., 2.), (2., 0.)] + [(0., y) for y in side[1:]] + [(2., y) for y in side[1:]]
    q = []
    while len(q) < 96:
        c = r.uniform(.13, 1.87, 2)
        if all(np.hypot(*(c - x)) > .115 for x in q):
            q.append(c)
        elif r.random() < .002:
            q.append(c)
    q = np.array(q)
    R = np.array(rim)
    for _ in range(4):                                                   # relax towards even spacing
        cells = voronoi_cells(np.concatenate([q, R]))
        q = np.array([centroid(c)[:2] if len(c) > 2 else x for c, x in zip(cells[:len(q)], q)])
        q = np.clip(q * .9 + r.uniform(.14, 1.86, q.shape) * .0 + q * .1, .125, 1.875)
    cells = voronoi_cells(np.concatenate([q, R]))
    for i, c in enumerate(cells):
        if len(c) < 3:
            continue
        cx, cy, a = centroid(c)
        s = shrink(c, .004)
        rimmed = i >= len(q)
        gone = not rimmed and v == 1 and (math.hypot(cx - 1.25, cy - .75) < .24 or r.random() < .03)
        if gone:
            keep(p, s, 'hole')
            continue
        way = math.exp(-((cx - 1 + .2 * math.sin(cy * 3)) / .45) ** 2) if v == 0 else .2
        t, h = (1.0, 0.0) if rimmed else tone_of(r, .2, .18)
        p.stone(s, seed=i if not rimmed else 40, z=-.006 if rimmed else r.uniform(-.012, .006) - .004 * way, tilt=(0, 0) if rimmed else r.uniform(-.05, .05, 2), bevel=.03, dish=-.016 * (1 - .5 * way), tone=t, hue=h,
                rough=.8 - .2 * way * (not rimmed), worn=.5 * way if not rimmed else .1, chips=.3, corners=0, relief=1.2, edge=1.5, soft=.014)
        keep(p, s)
    if v == 1:
        m = (hf.blur(p.mask, 10) < .3).astype(F)
        p.pebbles(m, 40, .01, .03, seed=2)
    return p, p.finish('#6b6a5d', **{**SOIL, 'joint': '#342d23', 'earth': '#453b2e'})


def border():
    """2 x 0.5 m: a kerb of long slabs between two narrow bands, an incised line, a nail where stones meet. Both ends are
    exact, between them no edge runs straight for long."""
    p = Patch(2, .5, seed=700)
    p.stones = []
    r = rng(700, 1)
    for y0, y1, cuts in ((0, .085, (0, .43, .55, 1.18, 1.31, 2)), (.415, .5, (0, .8, 1.42, 1.9, 2)), (.085, .415, (0, .66, 1.3, 2))):
        for a, b in zip(cuts, cuts[1:]):
            wide = y1 - y0 > .2
            if not wide and (a, b) in ((.55, 1.18), (.8, 1.42)):          # these stones of the bands are gone
                hole(p, [(a, y0), (b, y0), (b, y1), (a, y1)], r, stay=.25)
                continue
            turn = r.uniform(-.016, .016) * (0 < a and b < 2)
            q = [(a, y0 - turn), (b, y0 + turn), (b, y1 + turn), (a, y1 - turn)]
            t, h = tone_of(r, .12, .1)
            if wide and a == .66:
                broken(p, q, r, 2, tone=(t, h), drop=.016)
                continue
            laid(p, q, r, gap=.006, lift=.006, lean=.012, tone=t * (1 if wide else .86), hue=h, corners=.35, chips=1.6)
    X, Y = p.X, p.Y
    for y in (.135, .365):                                               # incised lines, worn away in places
        d = np.abs(Y - F(y) + p.noise(.4, 2, 61) * F(.006))
        k = ss(-.15, .3, p.noise(.35, 3, 62))
        p.H -= F(.0045) * k * (1 - ss(.003, .009, d)) * (p.mask > .5)
    wave = np.abs(Y - F(.25) - F(.045) * np.sin(X * F(2 * math.pi * 3)))  # what is left of a wave between them
    p.H -= F(.0045) * ss(.0, .4, p.noise(.3, 3, 63)) * (1 - ss(.004, .012, wave)) * (p.mask > .5)
    for x in (.66, 1.3):
        nail(p, x, .25, .036, seed=int(x * 10))
    return p, p.finish('#66655a', **SOIL)


def corner():
    """0.5 m corner stone with a square boss like the head of a great nail."""
    p = Patch(.5, .5, seed=720)
    p.stones = []
    r = rng(720)
    laid(p, [(0, 0), (.5, 0), (.5, .5), (0, .5)], r, gap=.007, lift=0, lean=.004, tone=.85, hue=.1, corners=.5, chips=1.5)
    u = np.maximum(np.abs(p.X - F(.25)), np.abs(p.Y - F(.25)))
    en = p.noise(.12, 4, 64)
    p.H -= F(.007) * (1 - ss(.005, .012, np.abs(u - F(.175) + en * F(.004))))
    q = F(.13) - u + en * F(.006)
    boss = np.minimum(np.maximum(q, 0) * F(.55), F(.036)) - F(.01) * (q > 0)
    p.H = np.where(q > 0, p.H + boss + F(.004), p.H)
    return p, p.finish('#66655a', **SOIL)


BELL = [(-.02, 1.0), (-.1, .97), (-.2, .9), (-.27, .78), (-.31, .6), (-.36, .4), (-.44, .22), (-.56, .09), (-.6, .0), (.6, .0), (.56, .09), (.44, .22), (.36, .4), (.31, .6), (.27, .78), (.2, .9), (.1, .97), (.02, 1.0)]


def ring_stone(p, r, cx, cy, r0, r1, a0, a1, gap=.007, **kw):
    """Paving stone between two radii and two angles."""
    A = np.linspace(a0, a1, max(2, int(math.ceil((a1 - a0) / .3)) + 1))
    out = [(cx + math.cos(a) * r1, cy + math.sin(a) * r1) for a in A]
    inn = [(cx + math.cos(a) * r0, cy + math.sin(a) * r0) for a in A[::-1]] if r0 > .01 else [(cx, cy)]
    poly = out + inn
    def dist(X, Y):
        dx, dy = X - F(cx), Y - F(cy)
        R = np.sqrt(dx * dx + dy * dy)
        d = F(r1) - R
        if r0 > .01:
            d = np.minimum(d, R - F(r0))
        if a1 - a0 < 6.2:
            for a, sg in ((a0, 1), (a1, -1)):
                d = np.minimum(d, (dy * F(math.cos(a)) - dx * F(math.sin(a))) * sg)
        return d - F(gap)
    t, h = tone_of(r)
    o = dict(z=r.uniform(-.005, .005), tilt=r.uniform(-.004, .004, 2), tone=t, hue=h, rough=r.uniform(.7, .86), corners=.12, chips=.8)
    o.update(kw)
    p.stone(poly, dist=dist, **o)
    p.stones.append(('ring', [cx, cy, r0 + gap, r1 - gap, a0, a1]))


def medallion():
    """4 m rose of the drowned bell: bell in the middle, twelve nails pointing at it, a wave band, a ring of slabs."""
    p = Patch(4, 4, seed=800)
    p.stones = []
    r = rng(800)
    c = 2.0
    ring_stone(p, r, c, c, 0, .62, 0, 2 * math.pi, z=.004, tilt=(0, 0), tone=.8, hue=.05, rough=.7, chips=.6, worn=.15)
    for i in range(6):
        ring_stone(p, r, c, c, .62, 1.12, i * math.pi / 3 + .26, (i + 1) * math.pi / 3 + .26, tone=1.12 + r.uniform(-.1, .1), hue=.2, worn=.2, cracks=int(i == 4))
    for i in range(12):
        ring_stone(p, r, c, c, 1.12, 1.4, i * math.pi / 6, (i + 1) * math.pi / 6, tone=.68 + r.uniform(-.08, .08), hue=-.15, rough=.66)
    w = [.0, .36, .78, 1.13, 1.56, 1.93, 2.37, 2.73, 3.1, 3.55, 3.93, 4.33, 4.73, 5.12, 5.5, 5.9]
    for i, a in enumerate(w):
        b = w[(i + 1) % len(w)] + (2 * math.pi if i == len(w) - 1 else 0)
        ring_stone(p, r, c, c, 1.4, 1.95, a, b, corners=.25, cracks=int(i in (3, 11)), chips=1.0, tone=tone_of(r)[0] * .98, z=r.uniform(-.008, .006))
    X, Y = p.X - F(c), p.Y - F(c)
    R, A = np.sqrt(X * X + Y * Y), np.arctan2(Y, X)
    on = p.mask > .5
    worn = ss(-.55, .05, p.noise(.5, 4, 65))
    en = p.noise(.1, 4, 66)
    # bell in relief on a sunk field
    k = .74
    d = hf.shape_in(p.X, p.Y, [(c + x * k * .62, c - .33 + y * k * .92) for x, y in BELL]) + en * F(.004)
    sink = ss(.0, .02, F(.54) - R)
    p.H = np.where(on & (R < .54), p.H - F(.016) * sink, p.H)
    p.H = np.where((d > 0) & (R < .56), p.H + F(.024) * np.sqrt(np.clip(d / F(.16), 0, 1)) * F(.75) + F(.006) * ss(0, .012, d), p.H)
    for y in (.09, .2, .52):                                             # bands on the bell
        b = np.abs(p.Y - F(c - .33 + y * k * .92))
        p.H = np.where((d > .01), p.H - F(.006) * (1 - ss(.004, .011, b)), p.H)
    clap = np.sqrt((p.X - F(c)) ** 2 + (p.Y - F(c - .375)) ** 2)
    p.H = np.where((clap < .055) & (d < .004), p.H + F(.02) * np.sqrt(np.maximum(0, 1 - (clap / .055) ** 2)), p.H)
    crack = p.X - F(c + .04) - F(.05) * np.sin(p.Y * F(19)) + en * F(.03)
    p.H = np.where((d > 0) & (p.Y < c + .12), p.H - F(.012) * (1 - ss(.003, .009, np.abs(crack))), p.H)
    # twelve nails
    seg = math.pi / 6
    a = np.mod(A + F(seg / 2) - F(.13), F(seg)) - F(seg / 2)
    t, u = R, a * R
    wide = np.interp(t, [.66, .72, .98, .985, 1.05, 1.08], [0, .007, .02, .045, .04, 0]).astype(F)
    dn = wide - np.abs(u) + en * F(.002)
    p.H = np.where((t > .66) & (t < 1.08) & on & (dn > -.004), p.H - F(.009) * ss(-.004, .004, dn) * (F(.35) + F(.65) * worn), p.H)
    # waves: three nested scallops per stone
    wv = np.mod(A * F(24 / (2 * math.pi)) + ((R > 1.26) * F(.5)), 1) - F(.5)
    base = np.where(R > 1.26, F(1.27), F(1.15))
    cr = np.sqrt((wv * F(2 * math.pi * 1.26 / 24)) ** 2 + (R - base) ** 2)
    for q in (.045, .085, .125):
        p.H = np.where((R > 1.135) & (R < 1.385) & on, p.H - F(.006) * worn * (1 - ss(.004, .011, np.abs(cr - F(q)))), p.H)
    # bronze fillets
    for q in (.62, 1.12, 1.4):
        dr = F(.016) - np.abs(R - F(q)) + en * F(.0015)
        gone = p.noise(.5, 3, 67) > .42
        m = (dr > 0) & ~gone
        p.H = np.where(m, F(.001) + F(.004) * ss(0, .008, dr), p.H)
        paint(p, (slice(None), slice(None)), m, '#6e5a34', .5, .85)
        g = m & (p.noise(.09, 4, 68) > .08)
        paint(p, (slice(None), slice(None)), g, '#48604f', .8, .15)
    p.mask[R > 1.96] = 0
    return p, p.finish(STONE, macro=.16, **SOIL)


def tomb():
    """2.2 x 0.85 m grave slab (lying along x): a hooded ringer cut in low relief, rubbed flat by feet."""
    p = Patch(2.2, .85, seed=850)
    p.stones = []
    r = rng(850)
    for q in ([(0, 0), (2.2, 0), (2.1, .1), (.1, .1)], [(.1, .75), (2.1, .75), (2.2, .85), (0, .85)], [(0, 0), (.1, .1), (.1, .75), (0, .85)], [(2.2, 0), (2.2, .85), (2.1, .75), (2.1, .1)]):
        laid(p, q, r, gap=.004, lift=.002, lean=.002, tone=r.uniform(.85, 1.1), chips=1.4)
    laid(p, [(.1, .1), (2.1, .1), (2.1, .75), (.1, .75)], r, gap=.005, z=-.026, tilt=(0, 0), tone=.8, hue=.1, rough=.66, worn=.3, corners=0, cracks=0)
    en = p.noise(.1, 4, 71)
    rub = ss(-.6, .1, p.noise(.6, 3, 72))
    # figure: u along the slab (feet at .3, head at 1.75), v across
    U, V = p.X, p.Y - F(.425)
    half = np.interp(U, [.28, .32, .7, 1.15, 1.38, 1.46, 1.5, 1.56, 1.66, 1.78, 1.86, 1.9], [.0, .17, .15, .12, .17, .16, .1, .085, .1, .075, .03, 0]).astype(F)
    d = half - np.abs(V) + en * F(.004)
    d = np.where((U > .28) & (U < 1.9), d, F(-.1))
    p.H += np.where(d > 0, F(.016) * np.sqrt(np.clip(d / F(.07), 0, 1)) * (F(.45) + F(.55) * rub), 0)
    for q in (-.07, -.025, .03, .075):                                   # folds of the robe
        f = np.abs(V - F(q) * (F(1.25) - U * F(.35)) + en * F(.008))
        p.H -= np.where((d > .01) & (U < 1.15), F(.007) * rub * (1 - ss(.004, .013, f)), 0)
    face = np.sqrt(((U - F(1.67)) / F(.085)) ** 2 + (V / F(.055)) ** 2)
    p.H -= np.where(face < 1, F(.014) * (1 - face ** 2), 0)
    arm = hf.seg_dist(p.X, p.Y, [(1.38, .29), (1.16, .34), (1.1, .425), (1.16, .51), (1.38, .56)])
    p.H += np.where(d > 0, F(.007) * rub * (1 - ss(.014, .026, arm)), 0)
    rope = np.abs(V + F(.006) * np.sin(U * F(140)))
    p.H += np.where((U > .5) & (U < 1.18) & (rope < .014), F(.008) * rub, 0)
    crack = (p.X - F(.9)) * F(.9) + (p.Y - F(.4)) * F(.45) + en * F(.05)
    band = (p.Y > .1) & (p.Y < .75)
    p.H -= np.where(band, F(.016) * (1 - ss(.0025, .008, np.abs(crack))) + F(.003) * (crack < 0), 0)
    return p, p.finish('#6d6c60', stain=.45, **{**SOIL, 'joint': '#2c271e'})


def grate():
    """1 x 1 m drain: iron frame in a stone kerb, black water below. The bars are real geometry."""
    p = Patch(1, 1, seed=880)
    p.stones = []
    r = rng(880)
    p.H[:] = -.05
    full = (slice(None), slice(None))
    X, Y = p.X - F(.5), p.Y - F(.5)
    u = np.maximum(np.abs(X), np.abs(Y))
    en = p.noise(.08, 4, 73)
    f = np.minimum(F(.495) - u, u - F(.4)) + en * F(.003)
    top = F(.004) + en * F(.0018) - F(.006) * (1 - ss(0, .012, f))
    p.H = np.where(f > 0, top, p.H)
    p.mask[f > 0] = 1
    paint(p, full, f > 0, '#4b4139', .6, .7)
    rust = (f > 0) & (p.noise(.12, 4, 74) > .05)
    paint(p, full, rust, '#5b3a28', .85, .2)
    for sx in (-1, 0, 1):
        for sy in (-1, 0, 1):
            if sx or sy:
                nail(p, .5 + sx * .447, .5 + sy * .447, .022, seed=sx + 2 * sy + 5, h=.01)
    dark = f <= 0
    paint(p, full, dark, '#0b0d0b', .35, 0)
    return p, p.finish('#3a352e')
