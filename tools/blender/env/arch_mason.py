"""Masonry grammar on top of arch_geo.Mesh: coursed walls with openings, plinths, string courses, copings, ruins, piers.

A wall plane is a `Side`: u runs to the right as seen from outside, v up, n out of the wall, measured from the centre line
of the piece. Openings are pointed arches; blocks are cut to them and a moulding covers the cut.
"""
import math

import numpy as np

from arch_geo import A3, pick, regions, unit

UP = A3(0, 1, 0)


class Side:
    def __init__(s, O=(0, 0, 0), yaw=0):
        a = math.radians(yaw)
        s.O, s.N, s.U = np.asarray(O, float), A3(math.sin(a), 0, math.cos(a)), A3(math.cos(a), 0, -math.sin(a))

    def p(s, u, v, n=0.0):
        return s.O + s.U * u + UP * v + s.N * n


FRONT, BACK = Side(), Side(yaw=180)


class Arch:
    """Pointed opening: centre c, half width w, sill, springing and apex heights."""

    def __init__(s, c, w, sill, spring, apex):
        s.c, s.w, s.sill, s.spring, s.apex = c, w, sill, spring, apex
        h = apex - spring
        s.k = (h * h - w * w) / (2 * w)                                 # centre of the arcs, beyond the middle
        s.R = s.k + w

    def half(s, y):
        if y <= s.spring:
            return s.w
        if y >= s.apex:
            return 0.0
        return max(0.0, math.sqrt(max(0, s.R ** 2 - (y - s.spring) ** 2)) - s.k)

    def path(s, S, n=7, foot=None, legs=True):
        """Points and outward directions from the left foot over the apex to the right foot."""
        f = s.sill if foot is None else foot
        P, O = [], []
        if legs and f < s.spring - .01:
            P.append((-s.w, f)); O.append((-1, 0))
        t1 = math.atan2(s.apex - s.spring, s.k)
        for i in range(n + 1):
            t = t1 * i / n
            q = (s.k - s.R * math.cos(t), s.spring + s.R * math.sin(t))
            P.append(q); O.append((-math.cos(t), math.sin(t)))
        O[-1] = (0, 1)
        P += [(-x, y) for x, y in P[-2::-1]]
        O += [(-x, y) for x, y in O[-2::-1]]
        return np.array([S.p(s.c + x, y) for x, y in P]), np.array([S.U * a + UP * b for a, b in O])


def part(P, O, a, b):
    """Piece of a path between the shares a and b of its length."""
    cum = np.append(0, np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1)))
    q = np.unique(np.concatenate([[a * cum[-1]], cum[(cum > a * cum[-1] + .01) & (cum < b * cum[-1] - .01)], [b * cum[-1]]]))
    f = lambda A: np.stack([np.interp(q, cum, A[:, j]) for j in range(3)], 1)
    return f(P), unit(f(O))


def courses(r, y0, y1, h=.4, marks=(), vary=.14):
    """Course heights between y0 and y1 that also hit every mark."""
    out = [y0]
    for a, b in zip([y0, *marks], [*marks, y1]):
        n = max(1, int(round((b - a) / h)))
        w = r.uniform(1 - vary, 1 + vary, n)
        out += list(a + (b - a) * np.cumsum(w) / w.sum())
    return out


def lengths(r, a, b, last=(), long=1.0):
    """Joints of one course: broken bond, no slivers."""
    if b - a < .55 * long:
        return [a, b]
    cut = [a]
    while True:
        x = cut[-1] + r.choice([.42, .62, .85, 1.12], p=[.17, .33, .33, .17]) * r.uniform(.9, 1.1) * long
        if any(abs(x - q) < .09 for q in last):
            x += .13
        if b - x < .3 * long:
            break
        cut.append(x)
    return cut + [b]


def spans(a, b, y0, y1, ops, pad=.05):
    """Parts of a course that no opening takes: (left at y0, left at y1, right at y0, right at y1)."""
    out = [[a, a, b, b]]
    for o in ops:
        if y1 <= o.sill + .02 or y0 >= o.apex - .02:
            continue
        h0, h1 = o.half(max(y0, o.sill)), o.half(y1)
        h0, h1 = h0 + pad if h0 else 0, h1 + pad if h1 else 0
        nx = []
        for l0, l1, r0, r1 in out:
            if o.c - max(h0, h1) >= max(r0, r1) or o.c + max(h0, h1) <= min(l0, l1):
                nx.append([l0, l1, r0, r1])
                continue
            nx += [[l0, l1, o.c - h0, o.c - h1], [o.c + h0, o.c + h1, r0, r1]]
        out = [q for q in nx if max(q[2] - q[0], q[3] - q[1]) > .06]
    return out


def lay(m, S, sp, y0, y1, n, last=(), proud=.008, gone=0.0, joint=.03, tone=1.0, long=1.0, regs=None):
    """One stretch of a course. Returns its inner joints."""
    r = m.r
    l0, l1, r0, r1 = sp
    cut = lengths(r, max(l0, l1) if abs(l0 - l1) > .02 else l0, min(r0, r1) if abs(r0 - r1) > .02 else r0, last, long)
    if cut[-1] - cut[0] < .05:
        cut = [min(l0, l1), max(r0, r1)]
    for i in range(len(cut) - 1):
        a0, a1 = (l0, l1) if i == 0 else (cut[i],) * 2
        b0, b1 = (r0, r1) if i == len(cut) - 2 else (cut[i + 1],) * 2
        q = [S.p(a0, y0, n), S.p(b0, y0, n), S.p(b1, y1, n), S.p(a1, y1, n)]
        w = (b0 + b1 - a0 - a1) / 2
        if gone and w > .35 and r.random() < gone:                      # a stone fell out: the core shows
            d = r.uniform(.07, .11)
            m.panel([p - S.N * d for p in q], regions()['rubble'], S.N, tone=.62)
            for i0, i1, nn in ((0, 1, UP), (1, 2, -S.U), (2, 3, -UP), (3, 0, S.U)):
                m.panel([q[i0], q[i1], q[i1] - S.N * d, q[i0] - S.N * d], regions()['fracture'], nn, tone=.6)
            continue
        out = r.uniform(-proud, proud) + (.02 if r.random() < .09 else 0)
        m.face(q, S.N, (regs or pick)(r, w), out=out, joint=joint, tone=m.tone() * tone)
    return cut[1:-1]


def ashlar(m, S, a, b, ys, n, ops=(), **kw):
    """Coursed blockwork between u = a and b on the plane n, with openings left free."""
    last = ()
    for y0, y1 in zip(ys, ys[1:]):
        nx = []
        for sp in spans(a, b, y0, y1, ops):
            nx += lay(m, S, sp, y0, y1, n, last, **kw)
        last = nx


def infill(m, S, o, ys, n, tone=.8, joint=.02, **kw):
    """Blockwork inside an opening: the back of a blind arch or niche."""
    ys = [y for y in ys if o.sill < y < o.apex - .08]
    ys = [o.sill] + ys + [o.apex - .02]
    last = ()
    for y0, y1 in zip(ys, ys[1:]):
        h0, h1 = o.half(y0) + .03, o.half(y1) + .03
        last = lay(m, S, (o.c - h0, o.c - h1, o.c + h0, o.c + h1), y0, y1, n, last, tone=tone, joint=joint, proud=.004, **kw)


def line(S, a, b):
    return np.array([S.p(a, 0), S.p(b, 0)])


def moulding(m, S, a, b, prof, reg='roll', stone=.95, **kw):
    """Straight moulding; prof = (n, y) from below to above."""
    kw.setdefault('ends', 'flush')
    m.sweep(line(S, a, b), S.N, UP, prof, regions()[reg], stone=stone, **kw)


def plinth(m, S, a, b, n0=.2, n1=.285, h=.45, top=.62):
    ashlar(m, S, a, b, [0, h], n1, long=1.25, proud=.006)
    moulding(m, S, a, b, [(n1 - .03, h - .01), (n1 + .012, h + .02), (n1 + .012, h + .07), (n0 - .02, top)], 'cope', loose=.004, sub=.5)


def string(m, S, a, b, y, n=.2, out=.06, caps=(False, False)):
    """Band with nail heads between two rolls. 0.31 high."""
    P = line(S, a, b)
    R = regions()
    m.sweep(P, S.N, UP, [(n - .02, y - .05), (n + out, y)], R['roll'], stone=0, tone=.85, caps=caps)
    m.sweep(P, S.N, UP, [(n + out, y), (n + out, y + .165)], R['nailhead'], stone=0, tone=m.tone(.05), v=(.0, .17))
    m.sweep(P, S.N, UP, [(n + out, y + .165), (n + out + .025, y + .185), (n + out + .025, y + .225), (n - .02, y + .3)], R['roll'], stone=1.05, ends='flush', loose=.004, sub=.5, caps=caps)


def corbels(m, S, a, b, y, n=.2, out=.07, h=.24, step=.5, lose=.12):
    """Row of small corbels below a coping."""
    k = max(1, int(round((b - a) / step)))
    for i in range(k):
        if m.r.random() < lose:
            continue
        u = a + (b - a) * (i + .5) / k + m.r.uniform(-.015, .015)
        w, hh = m.r.uniform(.15, .19), h * m.r.uniform(.92, 1.04)
        P = np.array([S.p(u - w / 2, 0), S.p(u + w / 2, 0)])
        broken = m.r.random() < .15
        pr = [(n - .02, y), (n + out * .35, y + hh * .12), (n + out, y + hh * .5), (n + out, y + hh)] if not broken else [(n - .02, y + hh * .35), (n + out * .3, y + hh * .55), (n + out * .45, y + hh)]
        m.sweep(P, S.N, UP, pr, regions()['dark'], stone=0, caps=(True, True), tone=m.tone(.12))


def coping(m, a, b, y=4.66, n=.3, h=.34, stone=.85, missing=.0, roof=.62, S=FRONT):
    """Sloped cap stones over the whole wall, front to back. y: underside; the ridge is y + h."""
    r = m.r
    cut = [a]
    while cut[-1] < b - stone * .6:
        cut.append(min(b, cut[-1] + stone * r.uniform(.75, 1.25)))
    if b - cut[-1] > 1e-6:
        cut[-1] = b
    for i, (p, q) in enumerate(zip(cut, cut[1:])):
        if missing and 0 < i < len(cut) - 2 and r.random() < missing:   # gone: rubble of the core, with a stone or two still on it
            for _ in range(int(r.integers(1, 3))):
                from arch_geo import rot
                w = r.uniform(.2, .34)
                m.stone(S.p(r.uniform(p + .16, q - .16), y + .07, r.uniform(-.08, .08)), (w, r.uniform(.12, .2), r.uniform(.24, .4)), rot(r.uniform(-30, 30), r.uniform(-9, 9), r.uniform(-9, 9)), chip=.7)
            continue
        dy, dn = r.uniform(-.035, .0), r.uniform(-.02, .02)
        wild = .3 if 0 < i < len(cut) - 2 else 0                         # some have slipped or tipped; those at the ends meet the next piece
        tip = r.uniform(.035, .07) * r.choice([-1, 1]) if r.random() < wild else 0
        dn += r.uniform(.03, .05) * r.choice([-1, 1]) if r.random() < wild else 0
        t = h * roof
        g0, g1 = (.0 if i == 0 else .009), (.0 if q == b else .009)     # open joints; the ends meet the next piece
        pr = [(-n + .07 + dn, y - .02), (-n + dn, y + .04), (-n + dn, y + h - t), (-.05, y + h + dy), (.05, y + h + dy), (n + dn, y + h - t), (n + dn, y + .04), (n - .07 + dn, y - .02)][::-1]
        path = np.array(line(S, p + g0, q - g1), float)
        path[:, 1] += tip * (np.arange(len(path)) / max(1, len(path) - 1) - .5) - abs(tip) * .3
        m.sweep(path, S.N, UP, pr, regions()['cope'], stone=0, sub=.4, loose=.007, caps=(True, True), hard=50, tone=m.tone(.12), scale=.6)


def lid(m, a, b, y, n=.2, reg='rubble', tone=.7):
    """Rubble core under a coping, closes the wall."""
    m.panel([(a, y, n), (b, y, n), (b, y, -n), (a, y, -n)], regions()[reg], UP, tone=tone)


def ends(m, a, b, y0, y1, n=.2, tone=.6):
    """Closes both short sides, normally hidden by the next piece."""
    k = max(1, int(round((y1 - y0) / 1.1)))
    for u, s in ((a, -1), (b, 1)):
        for i in range(k):
            p, q = y0 + (y1 - y0) * i / k, y0 + (y1 - y0) * (i + 1) / k
            m.panel([(u, p, -n * s * -1), (u, p, -n * s), (u, q, -n * s), (u, q, n * s)], regions()['rubble'], (s, 0, 0), tone=tone)


def colonette(m, x, z, y0, y1, r=.05, seg=7, reg='dark', tone=1.0, cap=True):
    """Slim shaft with base ring and bell capital."""
    d = y1 - y0
    pr = [(r * 1.9, y0), (r * 1.9, y0 + r * .8), (r * 1.1, y0 + r * 1.9), (r, y0 + r * 2.4)]
    pr += [(r, y1 - r * 5), (r * 1.35, y1 - r * 4.4), (r, y1 - r * 3.9), (r * 1.15, y1 - r * 2.5), (r * 2.1, y1 - r * .8), (r * 2.1, y1)] if cap and d > r * 9 else [(r, y1)]
    m.lathe(x, z, pr, seg, regions()[reg], tone=tone * np.ones(3), hard=50)


def ruined(m, ys, rows, n=.2, loose=.6, core='rubble', faces=(FRONT, BACK), rise=.05, shut=True, scale=1.0):
    """Broken wall. rows: for every course the parts that still stand, as (left, right) or four-value spans.

    Front and back share the outline; what is exposed on top is crumbled core with single stones lying on it.
    """
    r = m.r
    R = regions()
    four = lambda q: tuple(q) if len(q) == 4 else (q[0], q[0], q[1], q[1])
    rows = [[four(q) for q in row] for row in rows]
    last = {0: (), 1: ()}
    for i, (y0, y1) in enumerate(zip(ys, ys[1:])):
        for k, S in enumerate(faces):
            nx = []
            for l0, l1, r0, r1 in rows[i]:
                sp = (l0, l1, r0, r1) if k == 0 else (-r0, -r1, -l0, -l1)
                nx += lay(m, S, sp, y0, y1, n, last[k], gone=.03, long=scale)
            last[k] = nx
        for l0, l1, r0, r1 in rows[i]:
            for u0, u1, s in ((l0, l1, -1), (r0, r1, 1)):
                if shut and abs(u0) < 1.98:
                    q = [(u0, y0, n * s), (u0, y0, -n * s), (u1, y1, -n * s), (u1, y1, n * s)]
                    m.face(q, (s, 0, 0), R['fracture' if r.random() < .6 else 'rubble'], joint=.02, out=r.uniform(-.02, .03), tone=.85 * m.tone())
        above = [(q[0], q[2]) for q in rows[i + 1]] if i + 1 < len(rows) else []
        for l0, l1, r0, r1 in rows[i]:                                  # what lies open on this course
            free = [(l1, r1)]
            for a, b in above:
                free = [x for p, q in free for x in ((p, min(q, a)), (max(p, b), q)) if x[1] - x[0] > .04]
            for a, b in free:
                k = max(2, int((b - a) / .16))
                x = np.linspace(a, b, k + 1)
                z = np.array([n, n * .45, -n * .35, -n])
                X, Z = np.meshgrid(x, z)
                h = y1 + r.uniform(-.012, .04, X.shape) + rise * (np.abs(Z) < n * .9)
                h[0], h[-1] = y1 - .01, y1 - .01
                P = np.stack([X.ravel(), h.ravel(), Z.ravel()], 1)
                N = np.tile(UP, (len(P), 1)) + r.uniform(-.3, .3, (len(P), 3)) * (.6, 0, .6)
                c = k + 1
                g = R[core]
                o = r.uniform(0, max(.001, g.w - (b - a) - .01)) if b - a < g.w - .01 else 0
                f = min(1, (g.w - .01) / (b - a))
                m.add(P, N, g.uv(.005 + o + (P[:, 0] - a) * f, .1 + r.uniform(0, .5) + (n - P[:, 2])), [t for j in range(3) for e in range(k) for t in ((j * c + e, j * c + e + 1, (j + 1) * c + e + 1), (j * c + e, (j + 1) * c + e + 1, (j + 1) * c + e))], .9 * m.tone(.08))
                p = a + .02
                while p < b - .12:                                      # stones that are still bedded there
                    w = r.uniform(.2, .55)
                    w = min(w, b - p)
                    if r.random() < loose and w > .12:
                        hh = r.uniform(.1, .26)
                        dp = n * r.uniform(1.1, 2.02)
                        zc = r.uniform(-1, 1) * max(0, n * 1.03 - dp / 2)
                        from arch_geo import rot
                        m.stone((p + w / 2, y1 + hh / 2 - .02, zc), (w * .96, hh, dp), rot(r.uniform(-7, 7), r.uniform(-4, 4), r.uniform(-5, 5)), chip=.5, big=.1, jitter=.016, skip='y')
                    p += w + r.uniform(.0, .12)


def pier(m, x, z, w, d, ys, base=None, sides=(0, 90, 180, 270), tone=1.0, **kw):
    """Square pier of single blocks; the joints change sides from course to course."""
    for yaw in sides:
        across, deep = (w, d) if yaw % 180 == 0 else (d, w)
        S = Side((x, 0, z), yaw)
        last = ()
        for i, (y0, y1) in enumerate(zip(ys, ys[1:])):
            half = across / 2
            one = (i + yaw // 90) % 2 == 0
            if across > .62 and not one:
                c = m.r.uniform(-.14, .14)
                for a, b in ((-half, c), (c, half)):
                    lay(m, S, (a, a, b, b), y0, y1, deep / 2, long=9, tone=tone, **kw)
            else:
                lay(m, S, (-half, -half, half, half), y0, y1, deep / 2, long=9, tone=tone, **kw)


def collar(m, x, z, w, d, prof, reg='cope', tone=None, mitre=True, sides=(0, 90, 180, 270), **kw):
    """Moulding round a square pier, mitred. prof: (outwards from the pier face, y)."""
    pr = np.asarray(prof, float)
    t = m.tone(.08) if tone is None else tone
    for yaw in sides:
        across, deep = (w, d) if yaw % 180 == 0 else (d, w)
        S = Side((x, 0, z), yaw)
        R = regions()[reg]
        ln = np.append(0, np.cumsum(np.linalg.norm(np.diff(pr, axis=0), axis=1)))
        k = min(1, (R.h - .006) / ln[-1])
        o = m.r.uniform(0, max(.001, R.w - across - 2 * pr[:, 0].max() - .02))
        for i in range(len(pr) - 1):
            (a0, y0), (a1, y1) = pr[i], pr[i + 1]
            e = pr[i + 1] - pr[i]
            nn = unit(S.N * e[1] - UP * e[0])
            q = [(-across / 2 - a0, y0, a0), (across / 2 + a0, y0, a0), (across / 2 + a1, y1, a1), (-across / 2 - a1, y1, a1)]
            P = [S.p(u, y, deep / 2 + n + m.r.uniform(-.003, .003)) for u, y, n in q]
            m.add(P, nn, R.uv([o + pr[:, 0].max() + across / 2 + u for u, _, _ in q], .003 + np.array([ln[i], ln[i], ln[i + 1], ln[i + 1]]) * k), [(0, 1, 2), (0, 2, 3)], t)


def topping(m, x, z, w, d, y, h, reg='cope', tone=None):
    """Low pyramid on a pier."""
    q = [(-w / 2, d / 2), (w / 2, d / 2), (w / 2, -d / 2), (-w / 2, -d / 2)]
    c = A3(x + m.r.uniform(-.02, .02), y + h, z + m.r.uniform(-.02, .02))
    R = regions()[reg]
    for i in range(4):
        a, b = q[i], q[(i + 1) % 4]
        A, B = A3(x + a[0], y, z + a[1]), A3(x + b[0], y, z + b[1])
        n = unit(np.cross(B - A, c - A))
        l = np.linalg.norm(B - A)
        o = m.r.uniform(0, R.w - l - .01)
        m.add([A, B, c], n if n[1] > 0 else -n, R.uv([o, o + l, o + l / 2], [.01, .01, min(R.h - .01, .01 + math.hypot(h, l / 2))]), [(0, 1, 2)], m.tone(.1) if tone is None else tone)


def nails_on(m, P, O, n, off, every=.3, R=.03, h=None, S=FRONT, reg=None, tone=1.0, skip=.1):
    """Row of nail heads along a path, off metres from it, on the plane n."""
    cum = np.append(0, np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1)))
    k = int(cum[-1] / every)
    for i in range(k):
        if m.r.random() < skip:
            continue
        q = (i + .5) / k * cum[-1]
        p = np.array([np.interp(q, cum, P[:, j]) for j in range(3)])
        o = unit(np.array([np.interp(q, cum, O[:, j]) for j in range(3)]))
        m.nail(p + o * off + S.N * n, S.N, R, h, tone=tone, reg=reg)


def bell(m, p, r=.16, h=None, seg=12, tone=1.0, reg='bronze', crown=True):
    """Small cast bell, mouth centre at p."""
    h = h or r * 1.9
    x, y, z = p
    pr = [(r * .9, y + h * .02), (r, y), (r, y + h * .05), (r * .8, y + h * .2), (r * .66, y + h * .45), (r * .6, y + h * .72), (r * .42, y + h * .9), (r * .12, y + h)]
    m.lathe(x, z, pr, seg, regions()[reg], tone=np.ones(3) * tone, hard=70)
    if crown:
        m.tube([(x - r * .16, y + h * .98, z), (x - r * .14, y + h * 1.14, z), (x + r * .14, y + h * 1.14, z), (x + r * .16, y + h * .98, z)], r * .06, 5, regions()['iron0'], tone=tone)
