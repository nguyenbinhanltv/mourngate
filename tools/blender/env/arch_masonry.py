"""The mason's yard: wall blocks, arena slabs, mouldings, wood, iron, bronze, wax and rubble that the pieces are built from.

One region per stone or per run of moulding. The geometry (arch_geo.py) lays them out: every block of every wall picks
its own face here, so no wall needs its own texture and the density stays at 256 texels per metre.
"""
import math

import numpy as np

import arch_hf as hf
from arch_floors import BELL, STONE, keep, laid, nail, paint, ring_stone, tone_of, voronoi_cells
from arch_hf import F, Patch, centroid, fbm, gn, lin, rng, shrink, ss

G = .012                                                                # joint around every block face
ARENA = '#6b6c67'                                                       # neutral, about 0.14 linear
ALL = (slice(None), slice(None))


def block(w, h, k):
    """Face of one ashlar block, w x h without the joint around it."""
    p = Patch(w + 2 * G, h + 2 * G, seed=2000 + k * 7, bed=-.03)
    r = rng(2000, k)
    q = [(G, G), (G + w, G), (G + w, G + h), (G, G + h)]
    boss = k % 4 == 1                                                   # some faces were left rough and swell a little
    p.stone(shrink(q, .001), z=0, tilt=r.uniform(-.004, .004, 2), bevel=.014, relief=1.9 if boss else 1.35, dish=-.012 if boss else 0, soft=.01, chips=1.5, corners=.35, cracks=int(k % 6 == 2),
            tone=1 + r.uniform(-.05, .05), hue=r.uniform(-.3, .3), rough=.86, edge=1.4, hard=.45)
    return p, p.finish(STONE, stain=.4, streak=.28, stain_c='#28241b', joint='#15130e', edge_amount=.6)


SILT = dict(joint='#2c2d25', dirt='#23251e', dirt_amount=.85, rim_soil=.28, ao_mul=.4)      # what the water left in the joints of the choir


def slab(k):
    """1.3 x 0.95 m paving of the drowned choir: silted, hollowed by feet and water. One in seven is cracked or split
    (which one lies where is decided in arch_paving.py)."""
    w, h = 1.3 - 2 * G, .95 - 2 * G
    p = Patch(1.3, .95, seed=2300 + k * 11, bed=-.024)
    r = rng(2300, k)
    q = [(G, G), (G + w, G), (G + w, G + h), (G, G + h)]
    slick = k in (2, 6, 9)
    o = dict(z=0, bevel=.016, relief=1.3, tone=r.uniform(.94, 1.06), hue=r.uniform(-.3, .15), soft=.008)
    if k in (4, 11):                                                    # split, one part a little lower
        parts = [q]
        for i in range(1 if k == 4 else 2):
            a = parts.pop(int(np.argmax([centroid(x)[2] for x in parts])))
            c = centroid(a)
            t = r.uniform(0, math.pi)
            parts += [x for x in hf.cut_poly(a, (c[0] + r.uniform(-.16, .16), c[1] + r.uniform(-.1, .1)), (math.cos(t), math.sin(t))) if len(x) > 2]
        for x in parts:
            p.stone(shrink(x, .003), **{**o, 'z': -r.uniform(0, .009), 'tilt': r.uniform(-.014, .014, 2), 'corners': .2, 'chips': 1.1, 'edge': 1.7, 'bevel': .008, 'rough': .8, 'tone': o['tone'] * r.uniform(.9, 1.06)})
    else:
        p.stone(q, tilt=(0, 0), chips=.8, corners=.3, cracks=int(k == 7), worn=.65 if slick else .15, rough=.42 if slick else r.uniform(.7, .82), dish=.01 if slick else .006, **o)
    # hollows where water stood: broad, off centre, never two alike
    x, y, a = r.uniform(.3, 1.0), r.uniform(.25, .7), r.uniform(0, math.pi)
    X, Y = p.X - F(x), p.Y - F(y)
    d = np.sqrt((X * F(math.cos(a)) + Y * F(math.sin(a))) ** 2 + ((Y * F(math.cos(a)) - X * F(math.sin(a))) * F(1.7)) ** 2) / F(r.uniform(.3, .5)) + p.noise(.3, 3, 43) * F(.45)
    hollow = ss(1.05, .15, d) * p.mask
    p.H -= hollow * F(.007)
    p.tone *= 1 - hollow * F(.1)
    if k == 5:
        nail(p, .93, .3, .045, seed=3, h=.016)
    return p, p.finish(ARENA, stain=.5, stain_c='#23271f', warm='#77694f', cool='#5c6862', edge='#8f9188', edge_amount=.4, macro=.18, wet=.6, **SILT)


def drum(k):
    """4 x 0.72 m of curved shaft: joints only above and below, weathered streaks."""
    p = Patch(4, .72, seed=2500 + k * 13, bed=-.03)
    r = rng(2500, k)
    p.stone([(-.1, .008), (4.1, .008), (4.1, .712), (-.1, .712)], bevel=.012, relief=1.5, chips=1.6, corners=0, tone=1, rough=.85, edge=1.3, hard=.45)
    for i in range(3):                                                  # a few vertical joints and cracks
        x = .5 + i * 1.33 + r.uniform(-.2, .2)
        d = np.abs(p.X - F(x) + p.noise(.2, 3, 51 + i) * F(.02 if i % 2 else .1))
        p.H -= F(.014) * (1 - ss(.002, .008, d)) * ss(.0, .25, np.abs(p.Y - F(.72 if k else 0)) + p.noise(.3, 2, 57) * F(.2))
    return p, p.finish(STONE, stain=.45, streak=.4, joint='#15130e')


def run(w, h, k, chips=1.2, base='#605f54', relief=1.5, **kw):
    """Plain worn stone for swept mouldings: long run, broken arrises on both long sides."""
    p = Patch(w, h, seed=2600 + k * 17, bed=-.02)
    p.stone([(-.2, .003), (w + .2, .003), (w + .2, h - .003), (-.2, h - .003)], bevel=.008, relief=relief, chips=chips, corners=0, tone=1, rough=.85, edge=1.6, hard=.5)
    p.mask[:] = 1
    o = dict(stain=.45, streak=.2, joint='#26231b')
    o.update(kw)
    return p, p.finish(base, **o)


def nailhead():
    """4 x 0.17 m: a row of nail heads cut in stone, the kit's own ornament. Some are knocked off."""
    p = Patch(4, .17, seed=2700, bed=-.02)
    p.stone([(-.1, .002), (4.1, .002), (4.1, .168), (-.1, .168)], bevel=.008, relief=1, chips=1.5, corners=0, tone=.95, rough=.85, edge=1.2)
    p.mask[:] = 1
    s = 4 / 26
    u = np.mod(p.X, F(s)) - F(s / 2)
    n = (p.X / F(s)).astype(int)
    r = rng(2700)
    size = np.where(r.random(26) < .14, .25, r.uniform(.85, 1.05, 26)).astype(F)[np.broadcast_to(n, p.shape)]
    q = F(.062) - np.maximum(np.abs(u), np.abs(p.Y - F(.085))) + p.noise(.05, 4, 61) * F(.006)
    p.H += np.clip(q, 0, None) * F(.62) * np.minimum(size, 1.05) * (F(1) + p.noise(.1, 3, 62) * F(.25))
    p.H -= F(.012) * ss(-.012, .0, q) * (1 - ss(0, .006, q))
    return p, p.finish('#605f54', stain=.4, joint='#1d1b15', edge_amount=.75)


def bronze():
    """4 x 0.3 m inlay: two raised fillets, a wave between them, nail heads; verdigris in every hollow."""
    p = Patch(4, .3, seed=2720, bed=-.02)
    Y, X = p.Y - F(.15), p.X
    en, en2 = p.noise(.12, 4, 63), p.noise(.5, 4, 64)
    d = F(.142) - np.abs(Y) + en * F(.002)
    H = F(.004) * ss(0, .008, d) - F(.02) * (d < 0)
    H += F(.007) * (1 - ss(.012, .02, np.abs(np.abs(Y) - F(.118))))
    wave = np.abs(Y - F(.05) * np.sin(X * F(2 * math.pi * 2)))
    H += F(.006) * (1 - ss(.008, .016, wave)) * ss(-.7, -.1, en2)
    u = np.mod(X + F(.0), F(.25)) - F(.125)
    b = np.sqrt(u * u + (np.abs(Y) - F(.075)) ** 2)
    H += F(.007) * np.sqrt(np.clip(1 - (b / F(.018)) ** 2, 0, 1))
    H += en * F(.0014) - F(.003) * ss(.35, .6, p.noise(.05, 3, 65))
    p.H = H.astype(F)
    p.mask[:] = d > -.004
    p.tone[:] = 1
    paint(p, ALL, d > -.004, '#75603a', .45, .85)
    c = p.paint_c
    hollow = np.clip((hf.blur(H, 8, True) - H) / F(.003), 0, 1)
    v = ss(.1, .5, en2 * F(.8) + p.noise(.08, 4, 66) * F(.5) + hollow * F(.6))
    c += v[..., None] * (lin('#3f6152') * (1 + en[..., None] * F(.5)) - c)
    dark = ss(.0, .6, -en2 + en * F(.4))
    c *= (1 - dark * F(.55))[..., None]
    p.metal[:] = np.where(d > -.004, .88 * (1 - v * F(.85)), 0)
    p.rough[:] = F(.42) + v * F(.4) + en * F(.06)
    rub = np.clip((H - hf.blur(H, 6, True)) / F(.002), 0, 1) * (1 - v)
    c += (rub * F(.6))[..., None] * (lin('#a98c55') - c)
    return p, p.finish('#3a352a', dirt='#0f110c', dirt_amount=.9)


def tread(k, riser=False):
    """2 m of stair: tread 0.32 deep with a hollow worn into it, or riser 0.17 high."""
    h = .17 if riser else .32
    p = Patch(2, h, seed=2740 + k * 5 + riser * 100, bed=-.02)
    r = rng(2740, k, riser)
    w = .0 if riser else .75
    p.stone([(-.1, .003), (2.1, .003), (2.1, h - .003), (-.1, h - .003)], bevel=.02 if not riser else .01, relief=1.2, chips=2.2, corners=0, rough=.8, worn=.25 if not riser else 0, edge=1.6, hard=.5)
    if not riser:
        way = np.exp(-((p.X - 1) / F(.55)) ** 2)
        p.rough -= way * F(.18)
        p.H += (hf.blur(p.H, 5) - p.H) * way * F(.8)
        p.tone *= 1 + way * F(.12)
    p.mask[:] = 1
    return p, p.finish('#6f6d5d', stain=.5, streak=.35 if riser else 0, joint='#1d1b15')


def plank(k):
    """2 x 0.26 m oak: grain, knots, end splits, bleached ridges."""
    p = Patch(2, .26, seed=2800 + k * 9, bed=-.03)
    X, Y = p.X, p.Y
    r = rng(2800, k)
    en = p.noise(.3, 3, 71)
    d = np.minimum(Y - F(.006), F(.254) - Y) + p.noise(.5, 3, 72) * F(.004) + p.noise(.06, 3, 73) * F(.0015)
    v = Y + en * F(.018)
    for _ in range(2):
        cx, cy, R = r.uniform(.2, 1.8), r.uniform(.07, .19), r.uniform(.016, .03)
        q = ((X - F(cx)) / F(3)) ** 2 + (Y - F(cy)) ** 2
        v = v + (Y - F(cy)) * np.exp(-q / F((R * 1.3) ** 2)) * F(1.6)
    line = lambda n, s, a: a * np.interp(np.mod(v * n, 256).ravel(), np.arange(257), np.append(rng(s, k).uniform(-1, 1, 256), 0)).reshape(p.shape).astype(F)
    v = np.maximum(v, 0)
    long = p.noise(.05, 3, 74, aniso=(1, 14))
    grain = line(110, 1, .6) + line(260, 2, .4) + long * F(.8)
    H = grain * F(.0021) + en * F(.004) - np.clip(F(.012) - d, 0, .012) * F(.9) - F(.03) * (d < 0)
    split = ss(.5, .62, p.noise(.045, 2, 75, aniso=(1, 22))) * ss(.35, .0, np.minimum(X, 2 - X) - F(.15))
    H -= split * F(.012)
    p.H = H.astype(F)
    p.mask[:] = d > 0
    p.mot = (grain * F(.9)).astype(F)
    p.rough[:] = .86
    p.tone[:] = 1 + en * F(.2) + grain * F(.18)
    return p, p.finish('#4a3b30', edge='#857361', edge_amount=.8, warm='#6a4a30', cool='#5a5852', stain=.5, stain_c='#17120e', dirt='#0b0807', joint='#0b0807', macro=.2)


def iron(w, h, k):
    """Hammered black iron with rust in the hollows."""
    p = Patch(w, h, seed=2850 + k * 3)
    en, e2 = p.noise(.06, 4, 81), p.noise(.25, 4, 82)
    dents = -np.clip(fbm(p.shape, .035, 2, p.seed + 5), -.4, .5) * F(.004)
    p.H = (dents + en * F(.0012) + e2 * F(.001)).astype(F)
    edge = np.minimum(p.Y, F(h) - p.Y)
    p.H -= np.clip(F(.008) - edge, 0, None) * F(.7)
    p.mask[:] = 1
    paint(p, ALL, np.ones(p.shape, bool), '#3b3a38', .52, .85)
    rust = ss(.05, .4, e2 + en * F(.6))
    c = p.paint_c = np.array(p.paint_c)
    c += rust[..., None] * (lin('#55301f') * (1 + en[..., None] * F(.6)) - c)
    p.metal[:] = F(.85) - rust * F(.65)
    p.rough[:] = F(.5) + rust * F(.33) + en * F(.07)
    hi = np.clip((p.H - hf.blur(p.H, 5, True)) / F(.0016), 0, 1) * (1 - rust)
    c += (hi * F(.55))[..., None] * (lin('#8f8a80') - c)
    return p, p.finish('#2a2622', dirt='#0d0a08')


def rubble():
    """1.14 m square of wall core: undressed stones bedded in crumbled mortar."""
    p = Patch(1.14, 1.14, seed=2900, bed=-.035, bed_rough=.012)
    r = rng(2900)
    q = r.uniform(-.1, 1.24, (64, 2))
    for c in voronoi_cells(q, .35):
        if len(c) < 3:
            continue
        a = centroid(c)[2]
        if a < .0012:
            continue
        t, h = tone_of(r, .24, .2)
        p.stone(shrink(c, .003 + .009 * r.random()), z=r.uniform(-.006, .03), tilt=r.uniform(-.22, .22, 2), bevel=.02, relief=1.7, chips=2, corners=.6, tone=t, hue=h, rough=.9, edge=1.8, hard=.6, soft=.006)
    p.pebbles((p.mask < .5).astype(F), 60, .008, .022, seed=2)
    return p, p.finish('#6c695a', joint='#2b271f', earth='#4a4334', stain=.4)


def fracture():
    """1.14 m square of freshly broken stone: conchoidal steps, sharp ridges."""
    p = Patch(1.14, 1.14, seed=2920, bed=-.05)
    a = p.noise(.5, 3, 91)
    b = fbm(p.shape, .22, 4, 7, .55, 'ridged')
    H = a * F(.03) + b * F(.02)
    lay = a * F(3.2) + p.noise(.16, 4, 92) * F(.8)
    H += (np.floor(lay) + ss(.0, .16, lay - np.floor(lay))) * F(.009)
    H += p.noise(.06, 4, 93, .6) * F(.004)
    p.H = H.astype(F)
    p.mask[:] = 1
    p.mot = p.noise(.1, 4, 94)
    p.rough[:] = .92
    return p, p.finish('#77746a', stain=.35, edge='#a29d8a', edge_amount=.65, dirt='#221e17')


def dark():
    """2.28 x 1.14 m of fine-grained dark stone for tracery, shafts and carved work."""
    p = Patch(2.28, 1.14, seed=2940)
    p.stone([(-.2, -.2), (2.5, -.2), (2.5, 1.4), (-.2, 1.4)], relief=1.2, chips=0, corners=0, rough=.82)
    p.mask[:] = 1
    return p, p.finish('#5a594f', stain=.5, streak=.3, edge_amount=.35)


def wax():
    """0.4 m of tallow: runs, soot at the top."""
    p = Patch(.4, .4, seed=2960)
    v = p.noise(.05, 3, 95, aniso=(8, 1))
    p.H = (v * F(.005) + p.noise(.1, 3, 96) * F(.004)).astype(F)
    p.mask[:] = 1
    paint(p, ALL, np.ones(p.shape, bool), '#cbbb92', .42, 0)
    p.paint_c = p.paint_c * (1 + v[..., None] * F(.25)) * (F(.75) + F(.35) * p.Y[..., None])
    return p, p.finish('#cbbb92', dirt='#4a3520', dirt_amount=.8)


def center():
    """4 m disc in the middle of the arena: the mouth of a sunken bell, its clapper, cracked right across."""
    p = Patch(4, 4, seed=2980)
    p.stones = []
    r = rng(2980)
    c = 2.0
    for i in range(6):
        ring_stone(p, r, c, c, .5, 1.02, i * math.pi / 3 + .1, (i + 1) * math.pi / 3 + .1, tone=.8 + r.uniform(-.08, .08), hue=-.1, rough=.6, worn=.3, cracks=int(i == 2))
    a, i = .3, 0
    while a < .3 + 2 * math.pi - .2:
        b = min(a + r.uniform(.44, .62), .3 + 2 * math.pi)
        if .3 + 2 * math.pi - b < .3:
            b = .3 + 2 * math.pi
        ring_stone(p, r, c, c, 1.2, 1.95, a, b, tone=r.uniform(.88, 1.12), hue=r.uniform(-.4, .2), rough=r.choice([.45, .72, .78, .8]), corners=.3, chips=1.0, cracks=int(i == 6), z=r.uniform(-.008, .006), worn=.2)
        a, i = b, i + 1
    X, Y = p.X - F(c), p.Y - F(c)
    R, A = np.sqrt(X * X + Y * Y), np.arctan2(Y, X)
    en, e2 = p.noise(.1, 4, 97), p.noise(.6, 4, 98)
    on = p.mask > .5
    # radial chains cut into the outer slabs
    seg = math.pi / 6
    q = np.mod(A, F(seg)) - F(seg / 2)
    u = q * R
    lk = np.mod(R - F(1.24), F(.11)) - F(.055)
    link = np.abs(np.sqrt((lk / F(1.5)) ** 2 + u ** 2) - F(.024))
    p.H -= np.where(on & (R > 1.24) & (R < 1.9), F(.008) * (1 - ss(.004, .011, link + en * F(.002))) * ss(-.5, .1, p.noise(.4, 3, 99)), 0)
    # bronze: the rim of the bell and the clapper
    lip = np.minimum(R - F(1.02), F(1.2) - R) + en * F(.002)
    h = F(.004) + F(.012) * np.sqrt(np.clip(lip / F(.05), 0, 1))
    beads = np.sqrt((np.mod(A * F(1.11), F(1.11 * math.pi / 18)) - F(1.11 * math.pi / 36)) ** 2 + (R - F(1.11)) ** 2)
    h += F(.008) * np.sqrt(np.clip(1 - (beads / F(.026)) ** 2, 0, 1))
    m1 = lip > 0
    k = F(.5) - R + en * F(.002)
    h2 = F(.003) + F(.03) * np.sqrt(np.clip(1 - (R / F(.3)) ** 2, 0, 1)) + F(.006) * (1 - ss(.012, .022, np.abs(R - F(.42)))) + F(.006) * (1 - ss(.01, .018, np.abs(R - F(.34))))
    m2 = k > 0
    cr = X * F(.8) + Y * F(.6) + en * F(.05) + e2 * F(.12)
    p.H = np.where(m1, h, np.where(m2, h2, p.H)).astype(F) + en * F(.001)
    m = m1 | m2
    paint(p, ALL, m, '#75603a', .42, .85)
    v = ss(.0, .45, e2 * F(.8) + en * F(.6) + F(.12)) * m
    pc = p.paint_c = np.array(p.paint_c)
    pc += v[..., None] * (lin('#3f6152') * (1 + en[..., None] * F(.5)) - pc)
    pc *= (1 - ss(.1, .7, -e2)[..., None] * F(.5))
    p.metal = np.where(m, F(.88) - v * F(.75), p.metal)
    p.rough = np.where(m, F(.4) + v * F(.4), p.rough)
    p.mask[m] = 1
    gap = 1 - ss(.004, .014, np.abs(cr))
    p.H -= F(.02) * gap * (R < 1.95) + F(.004) * (cr < 0) * m
    p.mask[(gap > .6)] = 0
    p.paint *= 1 - gap
    p.metal *= 1 - gap
    p.mask[R > 1.96] = 0
    p.paint[R > 1.96] = 0
    return p, p.finish(ARENA, stain=.5, stain_c='#23271f', warm='#77694f', cool='#5c6862', edge='#8f9188', edge_amount=.4, macro=.18, wet=.5, **SILT)
