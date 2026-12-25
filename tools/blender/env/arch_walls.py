"""Walls, arches and gates of arch.glb. Front = +Z, centre line on z = 0, pieces 2 or 4 m long.

The bay: a half-round of blockwork between a heavy plinth and a corbelled coping, a pair of blind lancets, a band of stone
nail heads at 3.5 m that runs on through every tall piece, one pilaster at the left end so that repeated bays get piers.
"""
import math

import numpy as np

from arch_geo import A3, regions, rot, unit
from arch_mason import (BACK, FRONT, UP, Arch, Side, ashlar, bell, collar, colonette, coping, corbels, courses, ends, infill, lid, line, moulding, nails_on, part, pier, plinth, ruined, spans, string, topping)

BAND = 3.5                                                              # foot of the nail-head string on every tall wall
TOP = 4.62                                                              # underside of the coping


def arch_mould(m, S, o, prof, reg='cope', stone=.42, a=0.0, b=1.0, n=7, foot=None, **kw):
    P, O = o.path(S, n, foot)
    if a > 0 or b < 1:
        P, O = part(P, O, a, b)
    kw.setdefault('tone', None)
    m.sweep(P, O, S.N, prof, regions()[reg], stone=stone, hard=30, **kw)
    return P, O


def sill(m, S, o, n0, n1, y, grow=.12):
    m.sweep(line(S, o.c - o.w - grow, o.c + o.w + grow), S.N, UP, [(n0, y - .17), (n1, y - .1), (n1, y - .03), (n0 - .12, y + .04)], regions()['cope'], stone=0, sub=.4, loose=.004, caps=(True, True), tone=m.tone(.08))


def back(m, a=-2, b=2, ops=(), top=TOP):
    plinth(m, BACK, a, b)
    ashlar(m, BACK, a, b, courses(m.r, .62, top, .44), .2, ops, long=1.15, gone=.03)


def pilaster(m, a, b, n=.285):
    """Flat pier at one end of a bay, up to the coping."""
    r = m.r
    ashlar(m, FRONT, a, b, courses(r, .62, TOP - .2, .36), n, proud=.01, long=1.6)
    x = b if b < 1.9 else a
    m.panel([(x, .6, n - .01), (x, .6, .15), (x, TOP, .15), (x, TOP, n - .01)], regions()['dark'], (1 if x == b else -1, 0, 0), tone=.8)
    moulding(m, FRONT, a - .0, b + .02, [(n - .02, TOP - .22), (n + .02, TOP - .16), (n + .015, TOP - .04), (n - .03, TOP + .02)], 'band', stone=0, caps=(True, True))


def tall_ends(m, a=-2, b=2):
    ends(m, a, b, 0, .5, .28)
    ends(m, a, b, .5, TOP, .19)


def wall_4(m):
    ops = [Arch(-.42, .5, 1.2, 2.25, 3.2), Arch(.98, .5, 1.2, 2.25, 3.2)]
    plinth(m, FRONT, -2, 2)
    ys = courses(m.r, .62, TOP, .4, marks=(1.2, 3.2))
    ashlar(m, FRONT, -1.6, 2, ys, .2, ops, gone=.02)
    for k, o in enumerate(ops):
        infill(m, FRONT, o, ys, .06, .74)
        arch_mould(m, FRONT, o, [(.2, .19), (.2, .25), (.13, .275), (.08, .235), (.03, .215), (0, .15), (0, .05)], stone=.4)
        sill(m, FRONT, o, .19, .275, 1.2)
        for s in (-1, 1):
            if (k, s) != (1, -1):                                       # one shaft is gone, only its foot is left
                colonette(m, o.c + s * .43, .15, 1.22, 2.26, .045, 6)
            else:
                colonette(m, o.c + s * .43, .15, 1.22, 1.5, .045, 6, cap=False)
    string(m, FRONT, -1.6, 2, BAND)
    pilaster(m, -2, -1.6)
    corbels(m, FRONT, -1.6, 2, TOP - .24)
    back(m)
    lid(m, -2, 2, TOP + .02)
    tall_ends(m)
    coping(m, -2, 2, TOP, h=.36, missing=.12)


def wall_2(m):
    plinth(m, FRONT, -1, 1)
    ashlar(m, FRONT, -1, 1, courses(m.r, .62, TOP, .4, marks=(BAND,)), .2, gone=.05)
    string(m, FRONT, -1, 1, BAND)
    corbels(m, FRONT, -1, 1, TOP - .24)
    # a ringer's peg and what is left of its rope of chain
    m.tube([(.25, 2.5, .18), (.25, 2.53, .285)], .035, 5, regions()['iron0'])
    m.chain((.25, 2.5, .26), (.252, 1.6, .262), sag=0, link=.13, wire=.016)
    back(m, -1, 1)
    lid(m, -1, 1, TOP + .02)
    tall_ends(m, -1, 1)
    coping(m, -1, 1, TOP, h=.36)


def pier_piece(w, d, top, spike=True):
    """Corner and end piers: the same bands as the walls, a little higher."""
    def make(m):
        r = m.r
        b = .075
        pier(m, 0, 0, w, d, [0, r.uniform(.24, .3), .5], proud=.004)
        collar(m, 0, 0, w - 2 * b, d - 2 * b, [(b, .48), (b + .0, .53), (-.01, .66)])
        ys = courses(r, .62, top - .5, .38, marks=(BAND,))
        pier(m, 0, 0, w - 2 * b, d - 2 * b, ys, proud=.01)
        collar(m, 0, 0, w - 2 * b, d - 2 * b, [(-.02, BAND - .05), (.045, BAND)], 'roll', tone=.85)
        collar(m, 0, 0, w - 2 * b, d - 2 * b, [(.045, BAND), (.045, BAND + .165)], 'nailhead')
        collar(m, 0, 0, w - 2 * b, d - 2 * b, [(.045, BAND + .165), (.065, BAND + .19), (.065, BAND + .23), (-.02, BAND + .3)], 'roll')
        y = top - .5
        collar(m, 0, 0, w - 2 * b, d - 2 * b, [(-.02, y - .02), (b * .5, y + .06), (b, y + .1), (b, y + .24), (.0, y + .33)])
        if spike:
            topping(m, 0, 0, w - 2 * b, d - 2 * b, y + .33, .17)
        else:                                                           # broken cap
            topping(m, 0, 0, w - 2 * b, d - 2 * b, y + .33, .06, 'rubble', .8)
            for _ in range(2):
                m.stone((r.uniform(-.12, .12), y + .38, r.uniform(-.16, .16)), (r.uniform(.2, .34), .15, r.uniform(.2, .34)), rot(r.uniform(-40, 40), r.uniform(-8, 8), r.uniform(-8, 8)), chip=.6)
    return make


# --- broken walls ------------------------------------------------------------------------------------------------------
def wall_low_4(m):
    r = m.r
    ys = [0, .37, .67, .9]
    rows = [[(-2, 2)], [(-2, .55), (.98, 2)], [(-2, -1.08), (-.55, .1), (1.35, 2)]]
    ruined(m, ys, rows, .28, loose=.75, scale=1.15)
    for u, y, s in ((.76, .5, 1), (-.8, .84, -1)):
        m.stone((u, y - .06, r.uniform(-.08, .08)), (.36, .24, .4), rot(r.uniform(-30, 30), 8, 9 * s), chip=.7)
    m.nail((-1.62, .98, .1), UP, .05, .05)


def wall_low_2(m):
    ys = [0, .38, .7]
    ruined(m, ys, [[(-1, 1)], [(-1, .12), (.6, 1)]], .28, loose=.8, scale=1.1, rise=.03)
    m.stone((.35, .5, -.04), (.4, .24, .42), rot(18, 6, -7), chip=.7)


def wall_ruin_4(m):
    """The stump of a window bay: jamb, sill and the spring of its arch still stand."""
    r = m.r
    o = Arch(.55, .72, 1.05, 1.9, 3.35)
    ys = [0, .45, .75, 1.05, 1.42, 1.8, 2.16, 2.5, 2.84, 3.08]
    base = [[(-2, 2)], [(-2, 2)], [(-2, 2)]]
    up = [(-2, 1.9), (-1.9, 1.72), (-1.62, 0), (-1.42, 0), (-1.2, 0), (-.98, 0)]
    rows = base
    for i, (a, b) in enumerate(up):
        y0, y1 = ys[3 + i], ys[4 + i]
        row = [(a, a, o.c - o.half(y0) - .05, o.c - o.half(y1) - .05)]
        if b > 1.3:
            row.append((o.c + o.half(y0) + .05, o.c + o.half(y1) + .05, b, b))
        rows.append(row)
    ruined(m, ys, rows, .2, loose=.55)
    plinth(m, FRONT, -2, 2)
    plinth(m, BACK, -2, 2)
    P = [(.2, .2), (.2, .27), (.12, .29), (.06, .23), (0, .16), (0, -.16), (.06, -.23), (.12, -.29), (.2, -.27), (.2, -.2)]
    arch_mould(m, FRONT, o, P, a=0, b=.46, stone=.36, caps=(True, True), n=8)
    arch_mould(m, FRONT, o, P, a=.80, b=1, stone=.36, caps=(True, True), n=8)
    sill(m, FRONT, o, .18, .29, 1.05)
    sill(m, BACK, Arch(-.55, .72, 1.05, 1.9, 3.35), .18, .29, 1.05)
    colonette(m, .55, 0, 1.08, 1.74, .06, 7, cap=False)                 # stump of the mullion
    m.stone((1.02, 1.17, .02), (.34, .2, .3), rot(24, 0, 6), chip=.8, skip='y')
    m.stone((-1.75, 1.88, .0), (.3, .2, .34), rot(-12, 4, 5), chip=.8, skip='y')


def wall_ruin_b_4(m):
    ys = [0, .45, .82, 1.2, 1.58, 1.94, 2.24]
    rows = [[(-2, 2)], [(-2, 2)], [(-1.7, 2)], [(-.72, .02), (.5, 2)], [(.72, 2)], [(1.12, 2)]]
    ruined(m, ys, rows, .2, loose=.7)
    plinth(m, FRONT, -2, 2)
    plinth(m, BACK, -2, 2)
    string_y = 1.58
    m.stone((-1.3, 1.02, .05), (.42, .26, .36), rot(20, 5, -11), chip=.8)
    m.stone((.26, 1.3, .0), (.4, .22, .38), rot(-14, -4, 14), chip=.8)
    # a band of nail heads breaks off with the wall
    m.sweep(line(FRONT, .74, 2), FRONT.N, UP, [(.19, string_y - .05), (.25, string_y), (.25, string_y + .165), (.27, string_y + .19), (.18, string_y + .27)], regions()['roll'], stone=0, caps=(True, False), sub=.4, loose=.004)
    nails_on(m, line(FRONT, .8, 2), np.array([UP, UP]), .25, string_y + .083, every=.15, R=.05, h=.035, skip=.14, tone=1.05)


# --- openings ----------------------------------------------------------------------------------------------------------------
def niche(m):
    """A shrine in the wall: gabled frame, a cracked bell on a chain, tallow run over the sill."""
    r = m.r
    R = regions()
    o = Arch(0, .62, .95, 2.35, 3.25)
    plinth(m, FRONT, -2, 2)
    ys = courses(r, .62, TOP, .4, marks=(3.25,))
    ashlar(m, FRONT, -2, 2, ys, .2, [Arch(0, .8, .5, 2.2, 3.3)], gone=.02)
    # the frame stands 0.25 m proud
    f = .34
    for s in (-1, 1):
        S = Side((0, 0, 0), 0)
        a, b = sorted((s * .62, s * .95))
        ashlar(m, S, a, b, courses(r, .0, 2.35, .37), f, proud=.008, long=9)
        m.panel([(s * .95, 0, f - .02), (s * .95, 0, .18), (s * .95, 2.5, .18), (s * .95, 2.5, f - .02)], R['dark'], (s, 0, 0), tone=.8)
        colonette(m, s * .76, f + .005, .5, 2.38, .06, 7)
        m.sweep(np.array([(s * 1.0, 2.36, 0), (s * .0, 3.62, 0)]), unit(A3(s * .78, .62, 0)), A3(0, 0, 1), [(-.02, .16), (.1, .18), (.13, f + .03), (.03, f + .03), (-.03, f), (-.16, f - .02)], R['cope'], stone=.5, tone=None, caps=(True, True))
        for i in range(3):                                              # crockets: bent nails
            t = .22 + i * .27
            p = A3(s * (1.0 - t), 2.36 + t * 1.26, f - .05) + A3(s * .1, .08, 0)
            m.tube([p, p + A3(s * .05, .07, 0), p + A3(s * .1, .06, 0)], [.028, .024, .008], 5, R['dark'], tone=1.0)
    P, O = o.path(FRONT, 7)
    for i in range(len(P) - 1):                                         # wall between arch and gable
        p, q = P[i], P[i + 1]
        if p[1] < 2.34 and q[1] < 2.36:
            continue
        up = lambda v: 2.36 + (1 - abs(v[0]) / 1.0) * 1.26 - .02
        a, b = A3(p[0], up(p), 0), A3(q[0], up(q), 0)
        c = [A3(v[0], v[1], f) for v in (p, q, b, a)]
        m.add(c, (0, 0, 1), R['dark'].uv([1 + v[0] for v in c], [min(1.13, v[1] - 2.3) for v in c]), [(0, 1, 2), (0, 2, 3)], .95)
    arch_mould(m, FRONT, o, [(.12, f - .01), (.12, f + .035), (.05, f + .03), (0, f - .06), (0, -.24)], stone=.45)
    infill(m, FRONT, o, courses(r, .95, 3.25, .4), -.24, .62)
    # sill, wax and bell
    m.sweep(line(FRONT, -.98, .98), FRONT.N, UP, [(.2, .78), (f + .02, .84), (f + .03, .95), (f - .02, .98), (-.24, 1.0)], R['cope'], stone=0, caps=(True, True), sub=.4, loose=.004)
    wx = R['wax']
    for i, (x, z, h, w) in enumerate(((-.42, .1, .34, .05), (-.27, .24, .2, .045), (-.14, .08, .13, .055), (.2, .22, .26, .045), (.4, .1, .42, .05), (.52, .27, .11, .04))):
        m.lathe(x, z, [(w * 2.3, 1.0), (w * 1.5, 1.02), (w * 1.12, 1.05), (w, 1.0 + h), (w * .3, 1.0 + h - .012), (0, 1.0 + h - .012)], 7, wx, tone=np.ones(3) * r.uniform(.85, 1), wob=.08, hard=60)
        if h > .15:
            m.empties[f'flame_{len(m.empties) + 1}'] = (x, 1.0 + h + .01, z)
    z = f + .02                                                         # wax ran over the edge and froze
    for x, w, l in ((-.47, .022, .1), (-.42, .03, .24), (-.37, .024, .36), (-.31, .028, .17), (-.25, .02, .09), (.17, .02, .08), (.22, .028, .2), (.28, .024, .31), (.34, .026, .13), (.45, .022, .19), (.5, .018, .07)):
        q = [(x - w * 1.5, .985, z), (x, .99, z + .018), (x + w * 1.5, .985, z), (x - w * .8, .94 - l * .3, z + .01), (x, .94 - l * .3, z + .034), (x + w * .8, .94 - l * .3, z + .01), (x - w * .7, .94 - l * .85, z + .006), (x, .94 - l * .88, z + .034), (x + w * .7, .94 - l * .85, z + .006), (x, .94 - l, z + .012)]
        nn = [(-.8, .3, .6), (0, .6, .8), (.8, .3, .6), (-.8, 0, .6), (0, 0, 1), (.8, 0, .6), (-.8, -.2, .6), (0, -.1, 1), (.8, -.2, .6), (0, -.8, .6)]
        m.add(q, unit(np.array(nn, float)), wx.uv([.2 + v[0] - x for v in q], [v[1] - .55 for v in q]), [(0, 1, 4), (0, 4, 3), (1, 2, 5), (1, 5, 4), (3, 4, 7), (3, 7, 6), (4, 5, 8), (4, 8, 7), (6, 7, 9), (7, 8, 9)], .95)
    bell(m, (.02, 2.02, .1), .2, .36, 12)
    m.chain((.02, 3.1, .1), (.02, 2.42, .1), sag=0, link=.12, wire=.014)
    string(m, FRONT, -2, -1.0, BAND)
    string(m, FRONT, 1.0, 2, BAND)
    corbels(m, FRONT, -2, 2, TOP - .24)
    # the back bulges with the niche
    back(m)
    ashlar(m, BACK, -.9, .9, courses(r, 0, 3.5, .5), .435, long=1.2)
    for s in (-1, 1):
        m.panel([(s * .9, 0, -.18), (s * .9, 0, -.42), (s * .9, 3.5, -.42), (s * .9, 3.5, -.18)], R['dark'], (s, 0, 0), tone=.75)
    m.sweep(line(BACK, -.94, .94), BACK.N, UP, [(.44, 3.46), (.45, 3.52), (.18, 3.8)], R['cope'], stone=.7, caps=(True, True))
    lid(m, -2, 2, TOP + .02)
    tall_ends(m)
    coping(m, -2, 2, TOP, h=.36, missing=.1)


def window(m):
    """Pointed window, 1.4 x 3.2: two lights, a nailed ring above, half of its bars torn out."""
    R = regions()
    o = Arch(0, .7, 1.12, 3.0, 4.32)
    b = Arch(0, .7, 1.12, 3.0, 4.32)
    ys = courses(m.r, .62, TOP, .4, marks=(1.12,))
    for S, k in ((FRONT, o), (BACK, b)):
        plinth(m, S, -2, 2)
        ashlar(m, S, -2, 2, ys if S is FRONT else courses(m.r, .62, TOP, .44, marks=(1.12,)), .2, [k], gone=.02)
        sill(m, S, k, .19, .29, 1.12)
        string(m, S, -2, -.92, BAND) if S is FRONT else None
        string(m, S, .92, 2, BAND) if S is FRONT else None
        corbels(m, S, -2, -.8, TOP - .24)
        corbels(m, S, .8, 2, TOP - .24)
    arch_mould(m, FRONT, o, [(.22, .19), (.22, .27), (.14, .29), (.1, .23), (.05, .21), (0, .12), (0, -.12), (.05, -.21), (.1, -.23), (.14, -.29), (.22, -.27), (.22, -.19)], stone=.42)
    m.panel([(-.7, 1.13, .18), (.7, 1.13, .18), (.7, 1.13, -.18), (-.7, 1.13, -.18)], R['dark'], UP, tone=.7)
    # tracery
    D = R['dark']
    t = 1.0
    colonette(m, 0, 0, 1.12, 2.86, .05, 7)
    for s in (-1, 1):
        a = Arch(s * .345, .33, 1.12, 2.72, 3.22)
        P, O = a.path(FRONT, 5, foot=2.7)
        m.sweep(P, O, A3(0, 0, 1), [(.05, -.055), (.05, .055), (0, .07), (-.045, 0), (0, -.07)], D, stone=0, closed=True, tone=t)
    g = np.linspace(0, 2 * math.pi, 15)
    # ring with a gap, nails pointing inwards
    c = A3(0, 3.6, 0)
    P = np.array([c + A3(math.sin(q) * .27, math.cos(q) * .27, 0) for q in g[:13]])
    O = np.array([A3(math.sin(q), math.cos(q), 0) for q in g[:13]])
    m.sweep(P, O, A3(0, 0, 1), [(.045, -.05), (.045, .05), (-.03, .05), (-.03, -.05)], D, stone=0, closed=True, tone=t, caps=(True, True))
    for q in np.linspace(.4, 5.0, 6):
        d = A3(math.sin(q), math.cos(q), 0)
        m.tube([c + d * .25, c + d * .1], [.03, .006], 4, R['iron0'], caps=(False, False))
    for x, y0, y1 in ((-.47, 1.12, 2.9), (-.23, 1.12, 2.95), (.23, 1.12, 1.75), (.47, 1.12, 2.35)):
        bend = x > 0
        m.tube([(x, y0, 0), (x, (y0 + y1) / 2, 0), (x + (.05 if bend else 0), y1, .1 if bend else 0)], .018, 4, R['iron0'], square=True)
    for y, a, e in ((1.65, -.7, .25), (2.3, -.7, 0)):
        m.tube([(a, y, 0), (e, y + .01, 0)], .017, 4, R['iron1'], square=True)
    lid(m, -2, 2, TOP + .02)
    tall_ends(m)
    coping(m, -2, 2, TOP, h=.36)


ORDER = [(.32, .25), (.31, .32), (.23, .335), (.16, .29), (.11, .235), (.05, .215), (0, .14), (0, -.14), (.05, -.215), (.11, -.235), (.16, -.29), (.23, -.335), (.31, -.32), (.32, -.25)]


def legs(m, o, h=.5, sides=(-1, 1)):
    """Stepped feet of an arch."""
    for s in sides:
        x = s * (o.w + .295)
        pier(m, x, 0, .6, .8, [0, h * .55, h], proud=.004)
        collar(m, x, 0, .48, .66, [(.055, h - .02), (.06, h + .03), (-.02, h + .13)])


def shafts(m, o, spring, sides=(-1, 1), top=True):
    for s in sides:
        for z in (-1, 1):
            colonette(m, s * (o.w + .1), z * .255, .5, spring if top is True else top, .058, 7, cap=top is True)


def imposts(m, o, y, sides=(-1, 1)):
    """Capital band at the springing."""
    for s in sides:
        collar(m, s * (o.w + .16), 0, .3, .5, [(-.03, y - .1), (.05, y), (.075, y + .03), (.075, y + .09), (-.01, y + .12)], 'roll')


def arch_4(m):
    o = Arch(0, 1.4, 0, 2.35, 4.2)
    ys = courses(m.r, .5, TOP, .4)
    for S in (FRONT, BACK):
        ashlar(m, S, -2, 2, ys, .26, [o], gone=.02)
        corbels(m, S, -2, 2, TOP - .22, n=.26, out=.08)
    P, O = arch_mould(m, FRONT, o, ORDER, stone=.42, n=9, foot=.5)
    a, d = o.path(FRONT, 10, legs=False)
    nails_on(m, a, d, .3, .25, every=.27, R=.034, h=.03)
    nails_on(m, a, d, .3, .25, every=.27, R=.034, h=.03, S=BACK)
    legs(m, o)
    shafts(m, o, 2.33)
    imposts(m, o, 2.33)
    for s in (1, -1):                                                   # keystone: a bell cut in stone
        m.lathe(0, s * .22, [(.17, 4.06), (.19, 4.08), (.16, 4.14), (.115, 4.26), (.1, 4.4), (.06, 4.5), (0, 4.52)], 8, regions()['dark'], tone=np.ones(3) * 1.1, hard=60)
    lid(m, -2, 2, TOP + .02, .25)
    ends(m, -2, 2, .5, TOP, .25)
    coping(m, -2, 2, TOP, n=.34, h=.38, missing=.1)


def arch_broken_4(m):
    """The crown has come down: one side still reaches over, the other is a stump."""
    r = m.r
    o = Arch(0, 1.4, 0, 2.35, 4.2)
    ys = [.5, .88, 1.26, 1.62, 1.98, 2.35, 2.7, 3.04, 3.4, 3.72, 3.98]
    rows = []
    lend = [None] * 6 + [None, None, -.62, -.92]
    rend = [2, 2, 2, 2, 2, 1.98, 0, 0, 0, 0]
    for i, (a, b) in enumerate(zip(ys, ys[1:])):
        h0, h1 = o.half(a) + .05, o.half(b) + .05
        row = [(-2, -2, min(-h0, 9), -h1)]
        if i == 9:
            row = [(-1.98, -1.98, -.95, -.98)]
        if rend[i]:
            row.append((h0, h1, rend[i], rend[i]))
        rows.append(row)
    ruined(m, ys, rows, .26, loose=.7)
    arch_mould(m, FRONT, o, ORDER, stone=.42, n=9, foot=.5, a=0, b=.45, caps=(False, True))
    arch_mould(m, FRONT, o, ORDER, stone=.42, n=9, foot=.5, a=.73, b=1, caps=(True, False))
    legs(m, o)
    shafts(m, o, 2.33, (-1,))
    shafts(m, o, 2.33, (1,), top=1.35)
    imposts(m, o, 2.33)
    a, d = part(*o.path(FRONT, 10, legs=False), 0, .4)
    for S in (FRONT, BACK):
        nails_on(m, a if S is FRONT else a, d, .3, .25, every=.27, R=.034, h=.03, S=S)
    m.stone((-1.45, 4.14, .02), (.62, .3, .5), rot(6, 3, -4), chip=.8, skip='y')
    m.stone((-1.05, 4.08, -.05), (.3, .2, .34), rot(-24, 4, 12), chip=.8)
    # voussoirs that came down lie against the stump
    m.stone((1.62, .62, .1), (.4, .3, .42), rot(16, 0, -20), chip=.6)
    m.stone((1.5, .14, -.18), (.42, .26, .3), rot(24, 5, 8), chip=.8)


def gate_frame(m):
    """Portcullis gate: squat arch behind iron-bound piers, two lifting chains, a stone bell between them."""
    r = m.r
    R = regions()
    o = Arch(0, 1.4, 0, 3.3, 4.12)
    ys = courses(r, .5, TOP, .42)
    for S in (FRONT, BACK):
        ashlar(m, S, -2, 2, ys, .25, [o], proud=.012)
        corbels(m, S, -2, 2, TOP - .22, n=.25, out=.09, step=.4)
    arch_mould(m, FRONT, o, [(.26, .24), (.25, .33), (.13, .35), (.05, .29), (0, .2), (0, .09), (.09, .07), (.09, -.07), (0, -.09), (0, -.2), (.05, -.29), (.13, -.35), (.25, -.33), (.26, -.24)], stone=.46, n=6, foot=.5, reg='cope')
    legs(m, o, .5)
    for s in (-1, 1):
        x = s * 1.71
        for y in (1.15, 2.2, 3.2):                                      # iron straps with nails
            collar(m, x, 0, .5, .52, [(.0, y - .055), (.022, y - .05), (.024, y + .05), (.0, y + .055)], 'iron0', tone=1.0, sides=(0, 180))
            for S in (FRONT, BACK):
                for u in (-.17, 0, .17):
                    if r.random() < .9:
                        m.nail(S.p((x if S is FRONT else -x) + u, y, .28), S.N, .045, .04)
        m.tube([(x, 3.86, .22), (x, 3.86, .395)], .05, 6, R['iron0'])
        m.chain((x, 3.86, .335), (x + s * .02, 1.5, .335), sag=0, link=.2, wire=.024)
        m.nail((x + s * .02, 1.42, .27), A3(0, 0, 1), .07, .11)
    for s in (1, -1):
        m.lathe(0, s * .175, [(.21, 3.98), (.235, 4.0), (.2, 4.08), (.15, 4.22), (.13, 4.38), (.08, 4.5), (0, 4.53)], 10, R['dark'], tone=np.ones(3) * 1.15, hard=60)
    lid(m, -2, 2, TOP + .02, .26)
    ends(m, -2, 2, .5, TOP, .26)
    coping(m, -2, 2, TOP, n=.36, h=.38, stone=1.0)


def gate_grille(m):
    r = m.r
    R = regions()
    xs = np.linspace(-1.24, 1.24, 8)
    for i, x in enumerate(xs):
        reg = R[f'iron{i % 2}']
        w = r.uniform(-.008, .008)
        m.tube([(x + w, .26, 0), (x - w, 2.1, r.uniform(-.008, .008)), (x, 4.0, 0)], .046, 4, reg, square=True, tone=r.uniform(.85, 1.05))
        m.tube([(x + w, .3, 0), (x + w, .235, 0), (x + w, .0, 0)], [.05, .07, .004], 4, reg, square=True, caps=(False, False))
    for j, y in enumerate((.52, 1.2, 1.9, 2.6, 3.3, 3.93)):
        m.tube([(-1.4, y + r.uniform(-.01, .01), .055), (1.4, y + r.uniform(-.01, .01), .055)], .05, 4, R[f'iron{j % 2}'], square=True, tone=.95)
        m.tube([(-1.4, y, -.055), (1.4, y, -.055)], .04, 4, R[f'iron{(j + 1) % 2}'], square=True, tone=.85)
        for x in xs:
            if r.random() > .07:
                m.nail((x, y, .088), A3(0, 0, 1), .042, .036)
                m.nail((x, y, -.083), A3(0, 0, -1), .036, .036)
    # clapper bolted to the middle: this gate rang when it fell
    m.tube([(0, 2.6, .09), (0, 2.12, .065)], .018, 5, R['iron0'])
    m.lathe(0, .055, [(0, 1.93), (.055, 1.96), (.075, 2.02), (.05, 2.1), (.02, 2.16)], 8, R['bronze'], tone=np.ones(3))


def gate_leaf(m):
    r = m.r
    R = regions()
    w = 1.35 / 5
    for i in range(5):
        x = -1.35 / 2 + (i + .5) * w
        top = 3.4 - (r.uniform(.0, .05) if i != 3 else .16)
        m.stone((x, top / 2, 0), (w - .008, top, .075), tone=m.tone(.1), bevel=.01, jitter=.004, chip=.12, big=.06, regs=_plank(R, i))
    for k, y in enumerate((.42, 1.7, 2.95)):
        for s in (1, -1):
            m.panel([(-.66 * s, y - .06, .046 * s), (.66 * s, y - .06, .046 * s), (.66 * s, y + .06, .046 * s), (-.66 * s, y + .06, .046 * s)], R['iron0'], (0, 0, s), tone=1.0)
            m.panel([(-.66 * s, y + .06, .046 * s), (.66 * s, y + .06, .046 * s), (.66 * s, y + .06, .03 * s), (-.66 * s, y + .06, .03 * s)], R['iron0'], UP, tone=1.0)
            for x in np.linspace(-.55, .55, 6):
                if r.random() < .92:
                    m.nail((x, y, .046 * s), (0, 0, s), .026, .02)
    g = np.linspace(0, 2 * math.pi, 11)
    m.tube([(.42 + math.sin(a) * .1, 1.32 - math.cos(a) * .1, .062) for a in g], .014, 5, R['iron1'], caps=(False, False))
    m.nail((.42, 1.43, .045), (0, 0, 1), .045, .03)


def _plank(R, i):
    """A plank region turned upright for the tall sides of a board."""
    class V:
        reg = R[f'plank{i % 4}']
        w, h = reg.h, reg.w
        uv = staticmethod(lambda a, b, reg=reg: reg.uv(np.asarray(b), np.asarray(a)))
    v = V()
    return {k: v for k in 'xXzZ'} | {k: R[f'plank{i % 4}'] for k in 'yY'}


PIECES = {
    'wall_4': ('yard', wall_4), 'wall_2': ('yard', wall_2), 'wall_corner': ('yard', pier_piece(.9, .9, 5.2)), 'wall_end': ('yard', pier_piece(.7, .8, 5.0, False)),
    'wall_low_4': ('yard', wall_low_4), 'wall_low_2': ('yard', wall_low_2), 'wall_ruin_4': ('yard', wall_ruin_4), 'wall_ruin_b_4': ('yard', wall_ruin_b_4),
    'wall_niche_4': ('yard', niche), 'wall_window_4': ('yard', window),
    'arch_4': ('yard', arch_4), 'arch_broken_4': ('yard', arch_broken_4), 'gate_frame': ('yard', gate_frame), 'gate_grille': ('yard', gate_grille), 'gate_leaf': ('yard', gate_leaf),
}
