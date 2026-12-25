"""Seamless ground of 4 x 4 m: trampled snow, drifted snow, frozen earth, wet dark flags; and the rock faces of the cliffs.

python3.13 arch_ground.py [id ...]     sculpts and writes public/assets/env/ground/<id>_{color,normal,orh}.webp + ground.json
python3.13 arch_ground.py --publish    writes the pictures again from the cached sculpts
Sculpted as height fields at 512 samples per metre like all stone of the kit. Everything wraps: a stone or footprint that
runs over a border is laid again on the other side.
"""
import json
import math
import sys
import time

import numpy as np

import arch_hf as hf
from arch_floors import paint, tone_of, voronoi_cells
from arch_hf import F, Patch, centroid, fbm, gn, lin, rng, shrink, ss
from arch_tex import ROOT, TEX, maps

OUT = ROOT / 'public/assets/env/ground'
W = 4.0
ALL = (slice(None), slice(None))


def around(pts, pad=.05):
    """Shifts under which an outline still touches the square."""
    P = np.asarray(pts, float)
    lo, hi = P.min(0) - pad, P.max(0) + pad
    return [(dx, dy) for dx in (-W, 0, W) for dy in (-W, 0, W) if lo[0] + dx < W and hi[0] + dx > 0 and lo[1] + dy < W and hi[1] + dy > 0]


def lay(p, poly, seed, **kw):
    for dx, dy in around(poly):
        p.stone([(x + dx, y + dy) for x, y in poly], seed=seed, **kw)


def local(p, x, y, R):
    """Windows around a point and its wrapped copies: (window, dx, dy)."""
    for ox, oy in around([(x, y)], R):
        w = p.window(x + ox - R, y + oy - R, x + ox + R, y + oy + R, .01)
        yield w, p.X[:, w[1]] - F(x + ox), p.Y[w[0]] - F(y + oy)


def cells(r, n, size, relax=2):
    """Wrapped Voronoi cells with their centres."""
    q = r.uniform(0, W, (n, 2))
    for _ in range(relax):
        t = np.concatenate([q + (dx, dy) for dx, dy in ((0, 0), (W, 0), (-W, 0), (0, W), (0, -W), (W, W), (-W, W), (W, -W), (-W, -W))])
        c = voronoi_cells(t, size)[:n]
        q = np.array([np.mod(centroid(k)[:2], W) if len(k) > 2 else v for k, v in zip(c, q)])
    t = np.concatenate([q + (dx, dy) for dx, dy in ((0, 0), (W, 0), (-W, 0), (0, W), (0, -W), (W, W), (-W, W), (W, -W), (-W, -W))])
    return voronoi_cells(t, size)[:n]


def boot(p, x, y, yaw, side, deep, r, drag=0.0):
    """One footprint: sole, heel, the snow pushed up around it."""
    c, s = math.cos(yaw), math.sin(yaw)
    for w, X, Y in local(p, x, y, .3):
        a, b = X * F(c) + Y * F(s), (Y * F(c) - X * F(s)) * F(side)
        en = p.edge[w]
        q = np.clip((a - F(.005)) / F(.15 + drag * .5), -1, 1)
        d = F(.054) * np.sqrt(1 - q * q) * (1 - F(.34) * np.exp(-((a + F(.04)) / F(.045)) ** 2)) - np.abs(b - F(.012) * q) - F(.03) * (np.abs(a - F(.005)) > F(.15 + drag * .5)) + en * F(.014)
        pit = ss(-.012, .02, d)
        rim = np.exp(-((d + F(.028)) / F(.02)) ** 2) * F(.3 * deep) * np.clip(F(.6) + en * F(1.1), 0, 2)
        p.H[w] += rim * (1 - pit) - pit * F(deep) * (F(.85) + F(.2) * np.clip(a / F(.12), -1, 1))
        p.pressed[w] = np.maximum(p.pressed[w], pit)


def groove(p, pts, width, deep):
    """Something heavy was dragged here."""
    d = None
    for dx in (-W, 0, W):
        for dy in (-W, 0, W):
            e = hf.seg_dist(p.X, p.Y, [(x + dx, y + dy) for x, y in pts])
            d = e if d is None else np.minimum(d, e)
    d = d + p.edge * F(.02)
    t = ss(width, width * .55, d)
    p.H += np.exp(-((d - F(width * 1.15)) / F(width * .3)) ** 2) * F(deep * .5) - t * F(deep)
    p.pressed[:] = np.maximum(p.pressed, t * F(.8))


def facets(p, n, size, tilt, depth, seed, stretch=(1, 1), warp=.0):
    """Split rock: the lower envelope of tilted hollow faces. Every face keeps its own number (-1..1) for the colour.
    The hollow is as shallow as it can be while a face still ends inside its window."""
    r = rng(p.seed, seed)
    q = r.uniform(0, W, (n, 2))
    H = np.full(p.shape, 99.0, F)
    who = np.zeros(p.shape, np.int32)
    wx, wy = p.noise(.5, 4, seed + 50) * F(warp), p.noise(.5, 4, seed + 51) * F(warp)
    bow = (6 * tilt * size + depth) / (9 * size) / size
    Rx, Ry = 3 * size * stretch[0] + warp, 3 * size * stretch[1] + warp
    for i, (x, y) in enumerate(q):
        g, h = r.uniform(-tilt, tilt, 2) * r.uniform(.4, 1), r.uniform(0, depth)
        for ox, oy in around([(x - Rx, y - Ry), (x + Rx, y + Ry)], 0):
            w = p.window(x + ox - Rx, y + oy - Ry, x + ox + Rx, y + oy + Ry, .01)
            X, Y = (p.X[:, w[1]] - F(x + ox) + wx[w]) / F(stretch[0]), (p.Y[w[0]] - F(y + oy) + wy[w]) / F(stretch[1])
            v = X * F(g[0]) + Y * F(g[1]) + F(h) + (X * X + Y * Y) * F(bow)
            on = v < H[w]
            H[w] = np.where(on, v, H[w])
            who[w] = np.where(on, i, who[w])
    return H, r.uniform(-1, 1, n).astype(F)[who]


def crackle(p, n, seed, deep, wide=.004, where=None):
    """Open cracks along the borders of large cells, wandering and of uneven width."""
    r = rng(p.seed, seed)
    wx = p.noise(.45, 4, seed + 60, .6) * F(.07) + p.noise(.05, 3, seed + 61) * F(.006)
    wy = p.noise(.45, 4, seed + 62, .6) * F(.07) + p.noise(.05, 3, seed + 63) * F(.006)
    X, Y = p.X + wx, p.Y + wy
    d = np.full(p.shape, -1.0, F)
    for q in cells(r, n, 1.4, 1):
        if len(q) < 3:
            continue
        for dx, dy in around(q, .2):
            s = [(x + dx, y + dy) for x, y in q]
            w = p.window(min(x for x, _ in s), min(y for _, y in s), max(x for x, _ in s), max(y for _, y in s), .2)
            d[w] = np.maximum(d[w], hf.poly_in(X[w], Y[w], s))
    open_ = F(wide) * np.clip(F(.9) + p.noise(.25, 3, seed + 64) * F(1.5), .15, 2)
    c = 1 - ss(.35, 1.6, np.abs(d) / open_)
    if where is not None:
        c = c * where
    p.H -= c * F(deep)
    return c


def crumbs(p, n, r0, r1, seed, where=None, tone=(.95, 1.05), **kw):
    """Loose lumps lying on the surface."""
    r = rng(p.seed, seed)
    for i in range(n):
        x, y = r.uniform(0, W, 2)
        if where is not None and where[int(y / W * p.shape[0]) % p.shape[0], int(x / W * p.shape[1]) % p.shape[1]] < .5:
            continue
        R = r.uniform(r0, r1) * (1 + (r.random() < .1))
        a = np.arange(6) * math.pi / 3 + r.uniform(-.35, .35, 6)
        pts = [(x + math.cos(t) * R * r.uniform(.75, 1.05), y + math.sin(t) * R * r.uniform(.75, 1.05)) for t in a]
        z = float(p.H[int(y / W * p.shape[0]) % p.shape[0], int(x / W * p.shape[1]) % p.shape[1]])
        o = dict(z=z + R * r.uniform(.35, .7), tilt=r.uniform(-.25, .25, 2), bevel=R * .6, chips=0, corners=0, relief=.6, tone=r.uniform(*tone), soft=R * .2, edge=1.2)
        o.update(kw)
        lay(p, pts, 7000 + i + seed * 97, **o)


def fresh(seed):
    p = Patch(W, W, seed=seed)
    p.edge = (p.noise(.12, 4, 201) * F(.7) + p.noise(.035, 3, 202) * F(.5)).astype(F)
    p.pressed = np.zeros(p.shape, F)
    p.mask[:] = 1
    p.tone[:] = 1
    p.rough[:] = .82
    return p


SNOWY = dict(dirt='#566063', dirt_amount=.55, edge='#d0d1cc', edge_amount=.35, warm='#b2a996', cool='#98a4a8', stain=.12, stain_c='#6d7577', rim_soil=0, macro=.05, ao_mul=.45, joint='#566063', tide=.5)


def wave(x0, amp, phase, along=0):
    """A path that runs through the square and meets itself."""
    t = np.linspace(-1, W + 1, 25)
    v = x0 + amp * np.sin(t * 2 * math.pi / W + phase) + amp * .4 * np.sin(t * 4 * math.pi / W + phase * 2.3)
    return [(a, b) if along else (b, a) for a, b in zip(t, v)]


def snow_trampled():
    """Snow walked down to a lumpy crust: soft overlapping prints, broken plates, grit where it is thin."""
    p = fresh(6100)
    r = rng(6100)
    big, mid, fine = p.noise(1.3, 4, 1), p.noise(.3, 4, 2), p.noise(.05, 4, 3)
    p.H = (big * F(.05) + mid * F(.022) + fine * F(.003)).astype(F)
    f, tone = facets(p, 260, .22, .1, .035, 11, warp=.07)         # trodden plates
    trod = ss(-.35, .3, p.noise(1.0, 3, 12) + F(.1))
    p.H += (hf.blur(f, 3, True) - f.mean()) * trod * F(.85)
    way = np.array(wave(1.5, .25, .7, 1)), np.array(wave(2.7, .3, 2.2))
    fade = p.noise(.9, 3, 13)                                           # blown over in places
    for k, P in enumerate(way):
        cum = np.append(0, np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1)))
        t, i = 0.0, 0
        while t < cum[-1]:
            t += r.uniform(.3, .62)
            i += 1
            c = np.array([np.interp(t, cum, P[:, j]) for j in (0, 1)])
            d = np.array([np.interp(t + .1, cum, P[:, j]) for j in (0, 1)]) - c
            a = math.atan2(d[1], d[0]) + (math.pi if k % 2 else 0)
            side = 1 if i % 2 else -1
            c = c + np.array([-math.sin(a), math.cos(a)]) * side * .12 + r.normal(0, .09, 2)
            if (c > 0).all() and (c < W).all():
                f = float(fade[int(c[1] * 512) % 2048, int(c[0] * 512) % 2048])
                if f > -.12:
                    boot(p, c[0], c[1], a + r.normal(0, .3), side, r.uniform(.009, .02) * min(1.3, .8 + f * 2), r, r.uniform(0, .05))
    p.H = hf.blur(p.H, 3, True) + fine * F(.003)
    crumbs(p, 260, .008, .026, 1, where=(p.pressed < .3).astype(F))
    thin = ss(.25, .6, -big * F(.8) - mid * F(.5) + p.pressed * F(.18)) * ss(.0, .3, p.noise(.09, 4, 5) + F(.12))
    paint(p, ALL, np.clip(thin * F(.75), 0, 1), '#5b4f42', .9)
    p.tone[:] = 1 - p.pressed * F(.09) + big * F(.06) + tone * trod * F(.025)
    p.rough -= p.pressed * F(.12)
    p.mot = p.noise(.12, 4, 6)
    return p.finish('#b3b5b0', **SNOWY), .42


def snow_drift():
    """Wind-laid snow: long ripples with a sharp lee side, a crust that breaks in shells."""
    p = fresh(6200)
    big, mid, fine = p.noise(1.6, 4, 1), p.noise(.35, 4, 2), p.noise(.05, 4, 3)
    ph = p.X * F(2 * math.pi / W * 9) + p.Y * F(2 * math.pi / W * 3) + big * F(5.0) + mid * F(1.4)
    t = np.mod(ph / F(2 * math.pi), 1).astype(F)
    saw = np.where(t < .74, t / F(.74), (1 - t) / F(.26))
    saw = saw * saw * (3 - 2 * saw)
    amount = ss(-.55, .5, p.noise(1.1, 3, 4))
    ph2 = p.X * F(2 * math.pi / W * 34) + p.Y * F(2 * math.pi / W * 15) + big * F(9) + mid * F(5)
    p.H = (big * F(.05) + saw * F(.026) * amount + np.sin(ph2) * F(.0022) * (1 - amount * F(.5)) + mid * F(.008) + fine * F(.0022)).astype(F)
    shell = big * F(.5) + mid * F(.9) - saw * F(.35)
    p.H += ss(.2, .27, shell) * F(.008) * ss(-.1, .3, p.noise(.5, 3, 7))
    crumbs(p, 150, .006, .02, 1)
    p.mot = p.noise(.15, 4, 6) * F(.8)
    p.tone[:] = 1 + saw * F(.05) * amount
    return p.finish('#b9bbb7', **{**SNOWY, 'dirt_amount': .4}), .42


def snow_soft():
    """Fallen snow without a pattern, for heaps: soft lumps, a few sunken places."""
    p = fresh(6250)
    big, mid, fine = p.noise(1.2, 3, 1), p.noise(.3, 4, 2), p.noise(.05, 4, 3)
    dents = p.noise(.16, 3, 4)
    p.H = (big * F(.03) + mid * F(.017) + np.minimum(dents, 0) * F(.012) + fine * F(.003)).astype(F)
    crumbs(p, 120, .008, .028, 1)
    p.mot = p.noise(.15, 4, 6) * F(.8)
    p.tone[:] = 1 + big * F(.05) + np.minimum(dents, 0) * F(.05)
    return p.finish('#b7b9b5', **{**SNOWY, 'dirt_amount': .45}), .42


def earth_frozen():
    """Trodden mud that froze hard: ruts, clods, bedded stones, skins of grey ice, dead grass, rime on the ridges."""
    p = fresh(6300)
    r = rng(6300)
    big, mid, fine = p.noise(1.2, 4, 1), p.noise(.3, 5, 2, .6), p.noise(.06, 4, 3, .6)
    rid = fbm(p.shape, .22, 4, 6305, .55, 'ridged')
    p.H = (big * F(.05) + mid * F(.022) + rid * F(.016) + fine * F(.0055)).astype(F)
    f, clod = facets(p, 420, .17, .16, .03, 11, warp=.08)
    p.H += (hf.blur(f, 2, True) - f.mean()) * F(.45)
    groove(p, wave(.8, .16, .4, 1), .085, .013)
    groove(p, wave(1.95, .15, .55, 1), .085, .011)
    for i in range(22):
        x, y = r.uniform(0, W, 2)
        boot(p, x, y, r.uniform(0, 6.28), 1 if r.random() < .5 else -1, r.uniform(.012, .024), r)
    crackle(p, 40, 21, .016, .0045, ss(-.2, .25, p.noise(.7, 3, 8)))          # frost cracks between plates of mud
    p.mot = p.noise(.1, 5, 6, .6) * F(1.6)
    for i in range(120):                                                # stones bedded in the mud
        x, y = r.uniform(0, W, 2)
        R = r.choice([.025, .045, .08], p=[.6, .3, .1]) * r.uniform(.7, 1.3)
        a = np.arange(7) * 2 * math.pi / 7 + r.uniform(-.3, .3, 7)
        z = float(p.H[int(y / W * p.shape[0]) % p.shape[0], int(x / W * p.shape[1]) % p.shape[1]])
        t, h = tone_of(r, .2, .2)
        lay(p, [(x + math.cos(q) * R * r.uniform(.8, 1.1), y + math.sin(q) * R * r.uniform(.8, 1.1)) for q in a], 8000 + i, z=z + R * r.uniform(.05, .35), tilt=r.uniform(-.2, .2, 2), bevel=R * .5, chips=.4, corners=0, tone=1.45 * t, hue=h, rough=.75, soft=R * .15)
    crumbs(p, 330, .007, .022, 2, tone=(.7, 1.3))
    # ice in the low places
    low = hf.blur(p.H, 40, True)
    level = np.quantile(low, .07)
    ice = ss(level + .012, level - .002, p.H * F(.55) + low * F(.45))
    flat = F(level) + p.noise(.5, 3, 9) * F(.002) - F(.004) * (1 - ss(.0, .018, np.abs(p.noise(.6, 4, 10))))
    p.H = p.H * (1 - ice) + np.maximum(flat, p.H - F(.03)) * ice
    p.tone[:] = 1 + clod * F(.13)
    paint(p, ALL, ice * F(.5), '#4c5453', .22)
    # dead grass, combed by the wind
    grass = p.noise(.9, 3, 11)
    for i in range(420):
        x, y = r.uniform(0, W, 2)
        if grass[int(y * 512) % 2048, int(x * 512) % 2048] < .05:
            continue
        a, l = r.normal(.6, .5), r.uniform(.05, .14)
        bend = r.uniform(-.5, .5)
        for w, X, Y in local(p, x, y, .17):
            u, v = X * F(math.cos(a)) + Y * F(math.sin(a)), Y * F(math.cos(a)) - X * F(math.sin(a))
            v = v - u * u * F(bend / l)
            on = (u > 0) & (u < l)
            b = np.where(on, F(.0022) * (1 - u / F(l)) + F(.0008) - np.abs(v), F(-1))
            k = b > 0
            p.H[w] = np.where(k, p.H[w] + F(.006), p.H[w])
            paint(p, w, k, '#8b7c5c', .85, tone=float(r.uniform(.7, 1.15)))
    rime = ss(.12, .5, (p.H - low) / F(.03) + p.noise(.2, 4, 12) * F(.5)) * (1 - ice) * F(.33)
    m = p.finish('#4b3f33', dirt='#120e0a', dirt_amount=.85, edge='#7d6f5d', edge_amount=.45, warm='#6a4a30', cool='#4c4a44', stain=.35, stain_c='#1c1712', rim_soil=0, macro=.22, ao_mul=.6, wet=.25, tide=.5)
    k = hf.down(rime, 2)[..., None]
    c = m['color']
    m['color'] = c + (np.array([.62, .65, .65], F) - c) * k
    return m, .055


def stone_wet_dark():
    """Irregular flags of a drowned yard: broad stones, silt in the joints, water standing in the hollows."""
    p = Patch(W, W, seed=6400, bed=-.022, bed_rough=.006)
    p.edge = (p.noise(.12, 4, 201) * F(.7) + p.noise(.035, 3, 202) * F(.5)).astype(F)
    r = rng(6400)
    sag = p.noise(1.5, 3, 1)
    for i, c in enumerate(cells(r, 58, .9, 3)):
        if len(c) < 3 or centroid(c)[2] < .004:
            continue
        cx, cy, a = centroid(c)
        t, h = tone_of(r, .2, .16)
        slick = r.random() < .22
        parts = [c]
        if r.random() < .2:
            w = r.uniform(0, math.pi)
            parts = [x for x in hf.cut_poly(c, (cx, cy), (math.cos(w), math.sin(w))) if len(x) > 2]
        for j, q in enumerate(parts):
            lay(p, shrink(q, .006 + .006 * r.random()), 9000 + i * 5 + j, z=r.uniform(-.008, .006) - .006 * j, tilt=r.uniform(-.014, .014, 2), bevel=.016, relief=1.25, dish=.008 if slick else .002, chips=.9, corners=.16, cracks=int(len(parts) == 1 and r.random() < .13),
                tone=t * (.82 if slick else 1), hue=h, rough=.38 if slick else r.uniform(.62, .78), worn=.6 if slick else .15, soft=.012, edge=1.4)
    p.H += sag * F(.012)
    p.pebbles((p.mask < .5).astype(F), 90, .008, .02, seed=3)
    pool = ss(.05, .32, -sag * F(.8) - p.noise(.4, 3, 5) * F(.35) - (p.H - hf.blur(p.H, 30, True)) * F(18))
    m = p.finish('#626762', dirt='#1c1d17', dirt_amount=.85, edge='#8b928c', edge_amount=.4, warm='#77694f', cool='#566660', stain=.5, stain_c='#23271f', joint='#2d2b22', earth='#3b372b', macro=.2, wet=.7, rim_soil=.28, ao_mul=.42)
    k = hf.down(pool.astype(F), 2)
    m['rough'] = np.clip(m['rough'] * (1 - k * F(.72)), .1, 1)
    m['color'] = m['color'] * (1 - k * F(.22))[..., None]
    n = m['normal'] * (1 - k * F(.65))[..., None] + np.array([0, 0, 1], F) * (k * F(.65))[..., None]
    m['normal'] = n / np.linalg.norm(n, axis=-1, keepdims=True)
    return m, .13


# --- rock for cliffs and boulders (atlas only) ------------------------------------------------------------------------------------
ROCKY = dict(dirt='#141517', dirt_amount=1.0, edge='#92958c', edge_amount=.32, warm='#6d6250', cool='#545e5e', stain=.35, stain_c='#25271f', rim_soil=0, macro=.2, tide=.5)


def rock():
    """Coarse split stone: long slanting breaks, splinters where they meet, gritty all over. No net of lines: the planes come from
    the mesh, and cracks that close into cells make stone look like polished marble."""
    p = fresh(6500)
    a, ta = facets(p, 20, .8, .3, .05, 1, stretch=(.55, 1.6), warp=.2)
    b, tb = facets(p, 420, .17, .55, .045, 2, stretch=(.6, 1.7), warp=.06)
    c, tc = facets(p, 3000, .065, .6, .014, 3, stretch=(.7, 1.5), warp=.02)
    broken = ss(-.25, .4, p.noise(.7, 4, 4))
    p.H = (np.minimum(a, a.mean() - (b - b.mean()) * F(1.1) + F(.03)) * (1 - broken * F(.3)) - (b - b.mean()) * broken * F(.55) - (c - c.mean()) * F(.5) * broken).astype(F)
    grit = p.noise(.035, 4, 6, .7)
    p.H += p.noise(.3, 5, 5, .6) * F(.01) + grit * F(.0042)
    k = crackle(p, 7, 7, .03, .004, where=ss(.12, .4, p.noise(.6, 3, 8)))     # a few open cracks, none of them runs through
    p.tone[:] = 1 + ta * F(.06) + tb * F(.12) * broken + tc * F(.07) + grit * F(.1) - k * F(.35)
    p.hue = p.hue + p.noise(.8, 3, 10) * F(.3)
    p.mot = p.noise(.15, 5, 9, .6)
    m = p.finish('#5d605b', **{**ROCKY, 'edge_amount': .2, 'stain': .5, 'macro': .26, 'tide': 0})
    m['rough'] = np.clip(m['rough'] * F(1.12), .72, 1)                   # dry: nothing on it shines
    return m, None


def cliff():
    """Bedded rock: ledges of uneven height, columns split between them, long cracks."""
    p = fresh(6600)
    r = rng(6600)
    a, ta = facets(p, 40, .62, .3, .1, 1, stretch=(.62, 1.5), warp=.1)
    b, tb = facets(p, 330, .22, .45, .045, 2, stretch=(.75, 1.35), warp=.05)
    c, tc = facets(p, 2400, .08, .5, .012, 3, warp=.02)
    y = np.append(0, np.cumsum(r.uniform(.25, .8, 8)))
    y = y / y[-1] * W
    Y = np.mod(p.Y + p.noise(1.3, 4, 10) * F(.2) + ta * F(.13) + tb * F(.02), W)      # beds are offset from column to column
    i = np.clip(np.searchsorted(y, Y.ravel(), 'right') - 1, 0, 7).reshape(p.shape)
    lo, hi = y[i].astype(F), y[i + 1].astype(F)
    t = (Y - lo) / (hi - lo)
    out = r.uniform(-.045, .045, 8).astype(F)[i]
    ledge = out + F(.05) * (1 - t) * 0 + F(.055) * t - F(.05) * np.exp(-((1 - t) * (hi - lo) / F(.03)) ** 2) - F(.045) * np.exp(-(t * (hi - lo) / F(.022)) ** 2)
    broken = ss(-.1, .4, p.noise(.6, 4, 4))
    ledge = ledge * ss(-.5, .1, p.noise(.9, 3, 13) + ta * F(.3))
    p.H = (a * F(.85) + ledge - (b - b.mean()) * (F(.45) + broken * F(.5)) - (c - c.mean()) * F(.5) * broken).astype(F)
    p.H += p.noise(.3, 5, 5, .6) * F(.008) + p.noise(.04, 3, 6) * F(.0016)
    k = crackle(p, 12, 7, .035, .004, where=ss(-.2, .2, p.noise(.8, 3, 8)))
    p.tone[:] = 1 + ta * F(.12) + tb * F(.1) + tc * F(.05) - k * F(.3) + r.uniform(-.08, .08, 8).astype(F)[i]
    p.mot = p.noise(.15, 5, 9, .6)
    return p.finish('#5f625c', **{**ROCKY, 'streak': .3}), None


SETS = dict(snow_trampled=snow_trampled, snow_drift=snow_drift, earth_frozen=earth_frozen, stone_wet_dark=stone_wet_dark)
ROCKS = dict(rock=rock, cliff=cliff, snow_soft=snow_soft)                # only for the atlas


def level(m, mean):
    """Brings the mean albedo (linear) to the value the ground shader divides by."""
    c = m['color']
    l = np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4)
    m['color'] = hf.to_srgb(np.clip(l * F(mean / l.mean()), 0, 1))


def publish(n, m):
    """The three pictures of a set. High quality: compression errors at the border would show as a line in every repeat."""
    OUT.mkdir(parents=True, exist_ok=True)
    h = m['height']
    lo, hi = np.quantile(h, .001), np.quantile(h, .999)
    hf.save(OUT / f'{n}_color.webp', m['color'], 95)
    hf.save(OUT / f'{n}_normal.webp', m['normal'] * .5 + .5, 95)
    hf.save(OUT / f'{n}_orh.webp', np.stack([m['ao'], m['rough'], np.clip((h - lo) / (hi - lo), 0, 1)], -1), 94)
    (TEX / f'{n}.json').write_text(json.dumps(dict(range=float(hi - lo))))


def main(a):
    if '--publish' in a:                                                # pictures again from the cached sculpts
        for n in (x for x in SETS if (TEX / f'{x}.npz').exists()):
            m = maps(n)
            m['normal'] = m['normal'] * 2 - 1
            publish(n, m)
        return
    names = [x for x in a if not x.startswith('-')] or [*SETS, *ROCKS]
    for n in names:
        t = time.time()
        m, mean = {**SETS, **ROCKS}[n]()
        if mean:
            level(m, mean)
        TEX.mkdir(parents=True, exist_ok=True)
        np.savez_compressed(TEX / f'{n}.npz', **{k: (np.clip(v * .5 + .5, 0, 1) * 65535).astype(np.uint16) if k == 'normal' else (np.clip(v, 0, 1) * 65535).astype(np.uint16) if k != 'height' else v.astype(np.float32) for k, v in m.items()})
        hf.save(TEX / f'{n}.look.png', hf.look(m))
        if n in SETS:
            publish(n, m)
        print(f'{n}: {time.time() - t:.1f} s, height {np.ptp(m["height"]) * 100:.1f} cm', flush=True)
    if all((TEX / f'{n}.json').exists() for n in SETS):
        put = lambda n: dict(color=f'{n}_color.webp', normal=f'{n}_normal.webp', orh=f'{n}_orh.webp', metres=W, relief=round(json.loads((TEX / f'{n}.json').read_text())['range'], 4))
        (OUT / 'ground.json').write_text(json.dumps(dict(snow=put('snow_trampled'), drift=put('snow_drift'), earth=put('earth_frozen'), cobble=put('stone_wet_dark')), indent=1))


if __name__ == '__main__':
    main(sys.argv[1:])
