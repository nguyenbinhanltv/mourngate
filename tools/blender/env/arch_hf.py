"""Stone cutting in height fields: every slab, block, moulding and plank of the architecture kit is sculpted here.

A `Patch` is a piece of surface at 512 samples per metre. Stones are cut into it one by one (own outline, tilt, height,
chips, cracks, tone), then `finish()` reads normal, occlusion, cavities and worn edges out of the relief and colours it.
Rows run upwards (row 0 = lowest v), units are metres, colours are linear while we work. Only numpy, so it runs in
Blender's Python and in its bare interpreter alike.
"""
import math
import pathlib

import numpy as np

F = np.float32
WORK = 512                                   # samples per metre while sculpting
OUT = 256                                    # texels per metre in the atlas


def rng(*k):
    return np.random.default_rng([int(x) & 0xffffffff for x in k])


def ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def lin(c):
    if isinstance(c, str):
        h = c.lstrip('#')
        c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
        return np.array([x / 12.92 if x <= .04045 else ((x + .055) / 1.055) ** 2.4 for x in c], F)
    return np.asarray(c, F)


def to_srgb(a):
    a = np.clip(a, 0, 1)
    return np.where(a <= .0031308, a * 12.92, 1.055 * np.power(np.maximum(a, 1e-6), 1 / 2.4) - .055)


# --- noise -----------------------------------------------------------------------------------------------------------
def _axis(n, cells):
    t = (np.arange(n, dtype=np.float64) + .5) * cells / n
    i = np.floor(t).astype(int)
    f = (t - i).astype(F)
    return i % cells, (i + 1) % cells, f, f * f * f * (f * (f * 6 - 15) + 10)


def gn(shape, cells, seed):
    """Tileable gradient noise, about -1..1. cells = (rows, columns)."""
    cy, cx = max(1, int(cells[0])), max(1, int(cells[1]))
    a = rng(seed, 7, cy, cx).uniform(0, 2 * math.pi, (cy, cx))
    gx, gy = np.cos(a).astype(F), np.sin(a).astype(F)
    y0, y1, fy, uy = _axis(shape[0], cy)
    x0, x1, fx, ux = _axis(shape[1], cx)
    fy, uy = fy[:, None], uy[:, None]
    a = gx[y0][:, x0] * fx + gy[y0][:, x0] * fy
    b = gx[y0][:, x1] * (fx - 1) + gy[y0][:, x1] * fy
    top = a + (b - a) * ux
    a = gx[y1][:, x0] * fx + gy[y1][:, x0] * (fy - 1)
    b = gx[y1][:, x1] * (fx - 1) + gy[y1][:, x1] * (fy - 1)
    bot = a + (b - a) * ux
    return (top + (bot - top) * uy) * F(1.5)


def fbm(shape, feat, oct=4, seed=0, gain=.5, kind='fbm', ppm=WORK, aniso=(1, 1)):
    """feat = size of the largest feature in metres; aniso stretches it (rows, columns). ridged and billow give 0..1."""
    s, amp, tot = 0, 1.0, 0.0
    for o in range(oct):
        c = [max(1, round(shape[i] / ppm / (feat * aniso[i]) * 2 ** o)) for i in (0, 1)]
        if max(c[0] / shape[0], c[1] / shape[1]) > .5:
            break
        n = gn(shape, c, seed * 131 + o * 17)
        if kind == 'ridged':
            n = (1 - np.minimum(np.abs(n) * 1.6, 1)) ** 2
        elif kind == 'billow':
            n = np.minimum(np.abs(n) * 1.6, 1)
        s = s + n * F(amp)
        tot += amp
        amp *= gain
    return s / F(tot)


def _box(a, r, axis, wrap):
    n = 2 * r + 1
    pad = [(0, 0), (0, 0)]
    pad[axis] = (r + 1, r)
    c = np.cumsum(np.pad(a, pad, mode='wrap' if wrap else 'edge'), axis=axis, dtype=np.float64)
    hi = np.take(c, np.arange(n, c.shape[axis]), axis=axis)
    lo = np.take(c, np.arange(0, c.shape[axis] - n), axis=axis)
    return ((hi - lo) / n).astype(F)


def blur(a, sigma, wrap=False):
    """Three box blurs; sigma in samples."""
    r = max(1, int(round(sigma)))
    r = min(r, min(a.shape) // 2 - 1)
    for _ in range(3 if sigma >= 2 else 2):
        a = _box(_box(a, r, 0, wrap), r, 1, wrap)
    return a


def warp(a, dy, dx):
    """Shift samples by (dy, dx) in samples, tileable, bilinear."""
    h, w = a.shape
    y, x = np.mgrid[0:h, 0:w].astype(F)
    y, x = y + dy, x + dx
    y0, x0 = np.floor(y).astype(int), np.floor(x).astype(int)
    fy, fx = y - y0, x - x0
    y1, x1, y0, x0 = (y0 + 1) % h, (x0 + 1) % w, y0 % h, x0 % w
    return ((a[y0, x0] * (1 - fx) + a[y0, x1] * fx) * (1 - fy) + (a[y1, x0] * (1 - fx) + a[y1, x1] * fx) * fy).astype(F)


# --- shapes ----------------------------------------------------------------------------------------------------------
def poly_in(X, Y, poly, soft=0.0):
    """Distance to the border of a convex counter-clockwise polygon, positive inside. soft (metres) rounds the corners and ridges."""
    d = None
    n = len(poly)
    for i in range(n):
        (x0, y0), (x1, y1) = poly[i], poly[(i + 1) % n]
        l = math.hypot(x1 - x0, y1 - y0) or 1e-9
        e = (X - x0) * F(-(y1 - y0) / l) + (Y - y0) * F((x1 - x0) / l)
        if soft:
            e = np.exp(np.minimum(-e / F(soft), 30))
            d = e if d is None else d + e
        else:
            d = e if d is None else np.minimum(d, e)
    return -F(soft) * np.log(d) if soft else d


def seg_dist(X, Y, pts, closed=False):
    """Distance to a polyline."""
    d = None
    n = len(pts)
    for i in range(n if closed else n - 1):
        (x0, y0), (x1, y1) = pts[i], pts[(i + 1) % n]
        vx, vy = x1 - x0, y1 - y0
        t = np.clip(((X - x0) * vx + (Y - y0) * vy) / (vx * vx + vy * vy + 1e-12), 0, 1)
        e = (X - x0 - t * vx) ** 2 + (Y - y0 - t * vy) ** 2
        d = e if d is None else np.minimum(d, e)
    return np.sqrt(d)


def shape_in(X, Y, pts):
    """Distance to any simple outline, positive inside."""
    d = seg_dist(X, Y, pts, True)
    inside = np.zeros(d.shape, bool)
    n = len(pts)
    for i in range(n):
        (x0, y0), (x1, y1) = pts[i], pts[(i + 1) % n]
        if y0 == y1:
            continue
        inside ^= ((Y >= min(y0, y1)) & (Y < max(y0, y1)) & (X < (x1 - x0) * (Y - y0) / (y1 - y0) + x0))
    return np.where(inside, d, -d)


def cut_poly(poly, p, n):
    """Splits a convex polygon along the line through p with normal n. Returns (n side, other side)."""
    a, b = [], []
    k = len(poly)
    s = [(q[0] - p[0]) * n[0] + (q[1] - p[1]) * n[1] for q in poly]
    for i in range(k):
        j = (i + 1) % k
        (a if s[i] >= 0 else b).append(poly[i])
        if (s[i] >= 0) != (s[j] >= 0):
            t = s[i] / (s[i] - s[j])
            q = (poly[i][0] + (poly[j][0] - poly[i][0]) * t, poly[i][1] + (poly[j][1] - poly[i][1]) * t)
            a.append(q)
            b.append(q)
    return a, b


def shrink(poly, k):
    """Moves the edges of a convex counter-clockwise polygon inwards by k."""
    n = len(poly)
    L = []
    for i in range(n):
        (x0, y0), (x1, y1) = poly[i], poly[(i + 1) % n]
        l = math.hypot(x1 - x0, y1 - y0) or 1e-9
        nx, ny = -(y1 - y0) / l, (x1 - x0) / l
        L.append((nx, ny, nx * x0 + ny * y0 + k))
    out = []
    for i in range(n):
        a, b = L[i - 1], L[i]
        det = a[0] * b[1] - a[1] * b[0]
        out.append(((a[2] * b[1] - b[2] * a[1]) / det, (a[0] * b[2] - b[0] * a[2]) / det) if abs(det) > 1e-4 else poly[i])
    return out


def centroid(poly):
    a = sum(p[0] * q[1] - q[0] * p[1] for p, q in zip(poly, poly[1:] + poly[:1])) / 2 or 1e-9
    cx = sum((p[0] + q[0]) * (p[0] * q[1] - q[0] * p[1]) for p, q in zip(poly, poly[1:] + poly[:1])) / 6 / a
    cy = sum((p[1] + q[1]) * (p[0] * q[1] - q[0] * p[1]) for p, q in zip(poly, poly[1:] + poly[:1])) / 6 / a
    return cx, cy, abs(a)


# --- one bank of 2 x 2 m stone skins that all stones are cut from --------------------------------------------------------
_BANK = {}


def bank(n=1024):
    """Relief (metres), mottle (-1..1), flaked areas (0..1), pits (0..1), ragged edge noise (-1..1); several of each."""
    if _BANK:
        return _BANK
    f = pathlib.Path(__file__).resolve().parents[3] / 'artifacts/art/arch/tex/bank.npz'
    if f.exists() and f.stat().st_mtime > pathlib.Path(__file__).stat().st_mtime:
        z = np.load(f)
        _BANK.update({q: list(z[q]) for q in z.files}, n=n)
        return _BANK
    sh = (n, n)
    rel, mot, flake, pit, edge = [], [], [], [], []
    u = (np.arange(n, dtype=F) + F(.5)) / n
    for k in range(4):
        s = 1000 + k * 57
        big = fbm(sh, .7, 4, s)
        # bedding: broad worn hollows. Only here and there does the skin still end in a sharp lip, which runs out again:
        # a lip along the whole contour would draw a coastline on every stone
        lay = big * F(1.1) + fbm(sh, .16, 5, s + 1, .6) * F(.3)
        lip = ss(.2, .5, fbm(sh, .5, 3, s + 18))
        f1, f2 = (ss(a - .3, a + .34, lay) * (1 - lip) + ss(a - .01, a + .05, lay) * lip for a in (.1, .46))
        # chisel strokes, only where the mason's hand still shows
        a = gn(sh, (170, 11), s + 2) + gn(sh, (97, 23), s + 15) * F(.6)
        chis = warp(a, fbm(sh, .5, 2, s + 3) * F(14), 0 * u) * ss(-.1, .4, fbm(sh, .45, 3, s + 16))
        if k % 2:
            chis = np.ascontiguousarray(chis.T)
        grain = gn(sh, (230, 230), s + 5) * F(.6) + gn(sh, (430, 430), s + 6) * F(.4)
        spots = ss(.02, .38, fbm(sh, .34, 3, s + 8))
        pits = np.maximum(ss(.62, .85, gn(sh, (120, 120), s + 7)), ss(.68, .88, gn(sh, (61, 61), s + 17)) * F(.9)) * spots
        lumps = fbm(sh, .1, 4, s + 9, .55)
        r = big * F(.0062) + lumps * F(.0019) - f1 * F(.0034) - f2 * F(.0036) + chis * F(.0005) * (1 - f1) + grain * F(.00035) - pits * F(.0026)
        r += (f1 * fbm(sh, .05, 3, s + 10)) * F(.0014)
        rel.append(r.astype(F))
        mot.append((fbm(sh, .45, 5, s + 11, .6) * F(.8) + fbm(sh, .06, 4, s + 12, .6) * F(.45) + grain * F(.22)).astype(F))
        flake.append((f1 * F(.6) + f2 * F(.4)).astype(F))
        pit.append(pits.astype(F))
        edge.append((fbm(sh, .16, 3, s + 13) * F(.6) + fbm(sh, .045, 4, s + 14, .6) * F(.55)).astype(F))
    _BANK.update(rel=rel, mot=mot, flake=flake, pit=pit, edge=edge)
    f.parent.mkdir(parents=True, exist_ok=True)
    np.savez(f, **{q: np.stack(v) for q, v in _BANK.items()})
    _BANK['n'] = n
    return _BANK


class Patch:
    """w x h metres of surface. bed: height of the joints below the stones."""

    def __init__(s, w, h, seed=0, bed=-.017, ppm=WORK, bed_rough=.004, fold=False):
        s.w, s.h, s.ppm, s.seed = w, h, ppm, seed
        s.shape = (int(round(h * ppm / 2)) * 2, int(round(w * ppm / 2)) * 2)
        s.bed = -bed
        s.X = ((np.arange(s.shape[1], dtype=F) + F(.5)) / F(ppm))[None, :]
        s.Y = ((np.arange(s.shape[0], dtype=F) + F(.5)) / F(ppm))[:, None]
        s.fold = fold                                                    # True: borders match under every quarter turn, whatever variant lies next to it
        s.H = (F(bed) + s.noise(.07, 4, 3) * F(bed_rough)).astype(F)
        z = lambda v=0: np.full(s.shape, v, F)
        s.mask, s.tone, s.hue, s.rough, s.mot, s.flake, s.pit, s.wear, s.id = z(), z(1), z(), z(.95), z(), z(), z(), z(), z(-1)
        s.metal, s.paint, s.paint_c = z(), z(), None
        s.k = 0

    def _inner(s, reach, rows=slice(None), cols=slice(None)):
        """0 at the border of the patch, 1 from `reach` metres inwards. Every mark ends before the border: a stone that two
        tiles share then has its own marks on either half, not the same ones mirrored."""
        x, y = s.X[:, cols], s.Y[rows]
        return ss(.004, reach, np.minimum(np.minimum(x, s.w - x), np.minimum(y, s.h - y)))

    def noise(s, feat, oct, seed, gain=.5, **kw):
        a = fbm(s.shape, feat, oct, s.seed + seed, gain, ppm=s.ppm, **kw)
        if s.fold:
            a = a * s._inner(min(.3, max(.05, feat * .4)))
        return a.astype(F)

    def window(s, x0, y0, x1, y1, pad=.02):
        a = max(0, int(math.floor((y0 - pad) * s.ppm))), min(s.shape[0], int(math.ceil((y1 + pad) * s.ppm)))
        b = max(0, int(math.floor((x0 - pad) * s.ppm))), min(s.shape[1], int(math.ceil((x1 + pad) * s.ppm)))
        return slice(*a), slice(*b)

    def skin(s, win, seed, start=None):
        """A random cut-out of the bank: relief, mottle, flakes, pits, edge noise for this window."""
        B = bank()
        r = rng(seed, 5)
        n = B['n']
        h, w = win[0].stop - win[0].start, win[1].stop - win[1].start
        k = int(r.integers(4))
        turn = bool(r.integers(2))
        dy, dx = (win[0].start - start[0], win[1].start - start[1]) if start else (0, 0)
        iy, ix = (np.arange(dy, dy + h) * (1 if r.integers(2) else -1) + int(r.integers(n))) % n, (np.arange(dx, dx + w) * (1 if r.integers(2) else -1) + int(r.integers(n))) % n
        def get(a):
            return a[ix][:, iy].T if turn else a[iy][:, ix]
        out = [get(B[q][k]) for q in ('rel', 'mot', 'flake', 'pit')] + [get(B['edge'][(k + 1) % 4])]
        if s.fold:
            w = s._inner(.11, *win)
            if w.min() < 1:
                out = [a * w for a in out]
        return out

    def stone(s, poly, seed=None, z=0.0, tilt=(0, 0), bevel=.011, relief=1.0, chips=1.0, corners=.25, cracks=0, tone=1.0, hue=0.0, rough=.82, worn=0.0, dish=0.0, dist=None, soft=0.0, edge=1.0, hard=.35,
              crack_w=.004, pocks=1.0):
        """One stone. poly: convex, counter-clockwise, metres (or `dist`, a function (X, Y) -> inner distance, with poly as its outline for chips).

        chips: density of broken bits along the rim; corners: chance per corner to be knocked off; worn 0..1: polished by feet.
        """
        s.k += 1
        seed = s.seed * 1009 + s.k * 31 if seed is None else seed
        r = rng(seed, 11)
        P = np.array(poly, float)
        lo, hi = P.min(0), P.max(0)
        win = s.window(lo[0], lo[1], hi[0], hi[1])
        if win[0].stop <= win[0].start or win[1].stop <= win[1].start:
            return None
        X, Y = s.X[:, win[1]], s.Y[win[0]]
        rel, mot, flake, pit, en = s.skin(win, seed, (int(math.floor((lo[1] - .02) * s.ppm)), int(math.floor((lo[0] - .02) * s.ppm))))
        d = (dist(X, Y) if dist else poly_in(X, Y, poly, soft)).astype(F)
        size = math.sqrt(max(1e-6, centroid([tuple(p) for p in poly])[2]))
        d = d + en * F(.0042 * edge)
        c = P.mean(0)
        low = F(z - max(.011, .7 * s.bed))                               # broken edges end above the bed, or they read as holes
        top = F(z) + (X - F(c[0])) * F(tilt[0]) + (Y - F(c[1])) * F(tilt[1]) + rel * F(relief) * F(1 - .75 * worn)
        if dish:
            top = top - F(dish) * ss(0, size * .45, d)
        # rounded arris, rounder where feet or weather worked on it
        b = F(bevel * (1 + worn * .6))
        q = np.clip(d / b, 0, 1)
        top = top - b * (1 - np.sqrt(np.clip(1 - (1 - q) ** 2, 0, 1))) * F(1.15)
        seg = np.roll(P, -1, 0) - P
        L = np.linalg.norm(seg, axis=1)
        cum = np.cumsum(L)
        # chips: shallow scoops with a sharp lip, more of them near corners
        for _ in range(r.poisson(chips * cum[-1] / .42)):
            t = r.uniform(0, cum[-1])
            i = int(np.searchsorted(cum, t))
            u = (t - (cum[i] - L[i])) / L[i]
            if r.random() < .4:
                u = r.choice([r.uniform(0, .12), r.uniform(.88, 1)])
            p = P[i] + seg[i] * u
            if s.fold and min(p[0], p[1], s.w - p[0], s.h - p[1]) < .1:
                continue
            R = r.uniform(.012, .05) * (1 + (r.random() < .15) * 1.0) * min(1, size / .3)
            nx, ny = -seg[i][1] / L[i], seg[i][0] / L[i]
            p = p - np.array([nx, ny]) * R * r.uniform(.1, .5)
            ax = r.uniform(.55, 1)
            dx, dy = X - F(p[0]), Y - F(p[1])
            a, e = dx * F(nx) + dy * F(ny), dx * F(ny) - dy * F(nx)
            q = 1 - np.sqrt((a / F(R)) ** 2 + (e * F(ax) / F(R)) ** 2) + en * F(.28)
            top = np.where(q > 0, np.minimum(top, np.maximum(F(z - .0015) - F(R * hard) * np.sqrt(np.maximum(q, 0)), low) + rel * F(.8)), top)
        # knocked-off corners: a sloping facet
        for i in range(len(P)):
            if r.random() > corners or (s.fold and min(P[i][0], P[i][1], s.w - P[i][0], s.h - P[i][1]) < .14):
                continue
            into = P.mean(0) - P[i]
            into = into / (np.linalg.norm(into) + 1e-9)
            turn = r.uniform(-.45, .45)
            nx, ny = into[0] * math.cos(turn) - into[1] * math.sin(turn), into[0] * math.sin(turn) + into[1] * math.cos(turn)
            R = r.uniform(.03, .1) * min(1, size / .33)
            f = (X - F(P[i][0])) * F(nx) + (Y - F(P[i][1])) * F(ny) - F(R) + en * F(.012)
            top = np.where(f < 0, np.minimum(top, np.maximum(F(z - .002) + f * F(r.uniform(.35, .9)), low + en * F(.003)) + rel * F(1.2)), top)
            flake = np.maximum(flake, ss(.0, -.012, f) * F(.7))
        # hairline and open cracks right through the stone, one side a touch lower
        for _ in range(cracks):
            a = r.uniform(0, math.pi)
            nx, ny = math.cos(a), math.sin(a)
            o = c + (r.uniform(-.22, .22, 2)) * (hi - lo)
            t = (X - F(o[0])) * F(nx) + (Y - F(o[1])) * F(ny)
            path = t + en * F(.03) + (s.wander((X - F(o[0])) * F(-ny) + (Y - F(o[1])) * F(nx), seed + _)) * F(.05)
            w = F(crack_w) * (1 + .6 * mot)
            on = 1.0                                                     # it opens at one end, and stops before the border of the patch
            if s.fold:
                on = s._inner(.1, *win) * ss(-.42, -.1, ((X - F(o[0])) * F(-ny) + (Y - F(o[1])) * F(nx)) / F(max(size, .1)))
            top = top - F(r.uniform(.001, .005)) * (path < 0) * on
            top = top - (F(.014) * (1 - ss(w * F(.4), w * F(1.3), np.abs(path))) + F(.003) * (1 - ss(0, .012, np.abs(path)))) * on
        fall = np.where(d < 0, d * F(3) - b, 0)
        top = top + fall
        H = s.H[win]
        on = top > H
        s.H[win] = np.where(on, top, H)
        on = on & (d > -b)
        for arr, v in ((s.mask, 1), (s.tone, tone), (s.hue, hue), (s.rough, rough), (s.mot, mot), (s.flake, flake * (1 - worn)), (s.pit, pit * pocks * (1 - worn)), (s.wear, worn), (s.id, s.k)):
            w_ = arr[win]
            w_[on] = v[on] if isinstance(v, np.ndarray) else v
        return win, on

    def wander(s, t, seed):
        """Smooth 1D noise of a field of positions in metres."""
        r = rng(seed, 77)
        g = r.uniform(-1, 1, 64)
        u = np.clip((t + 2) * 7, 0, 62.9)
        i = np.floor(u).astype(int)
        f = u - i
        f = f * f * (3 - 2 * f)
        return (g[i] * (1 - f) + g[i + 1] * f).astype(F)

    def pebbles(s, where, n, r0=.012, r1=.035, seed=0, z=None, tone=(.6, 1.1)):
        """Grit and bits of broken stone lying in open joints and holes. where: mask in 0..1 over the patch."""
        r = rng(s.seed, seed, 21)
        ys, xs = np.nonzero(where > .5)
        if not len(ys):
            return
        for _ in range(n):
            i = int(r.integers(len(ys)))
            x, y = (xs[i] + .5) / s.ppm, (ys[i] + .5) / s.ppm
            R = r.uniform(r0, r1)
            a = np.sort(r.uniform(0, 2 * math.pi, int(r.integers(4, 7))))
            if np.max(np.diff(np.append(a, a[0] + 2 * math.pi))) > math.pi * .95:
                continue
            pts = [(x + math.cos(t) * R * r.uniform(.7, 1), y + math.sin(t) * R * r.uniform(.7, 1)) for t in a]
            base = float(s.H[ys[i], xs[i]]) if z is None else z
            s.stone(pts, z=base + R * r.uniform(.45, .8), tilt=r.uniform(-.35, .35, 2), bevel=R * .4, chips=0, corners=0, tone=r.uniform(*tone), relief=.7)

    # --- reading the relief ---------------------------------------------------------------------------------------------
    def finish(s, base='#75725f', wrap=True, strength=1.0, dirt='#17140e', dirt_amount=1.0, edge='#a5a18a', edge_amount=.55, warm='#8a7350', cool='#63695f', stain=.35, stain_c='#2a251b', ao_mul=.6, streak=0.0,
               joint='#1a1712', earth='#3a3226', rim_soil=.45, sat=1.0, macro=.14, wet=0.0, tide=.12, tread=.0):
        """Relief and stone data -> dict of maps at OUT texels per metre: color (sRGB), normal, ao, rough, metal, height."""
        H, ppm = s.H, s.ppm
        px = ppm / 512
        b1, b2, b3 = blur(H, 3 * px, wrap), blur(H, 9 * px, wrap), blur(H, 28 * px, wrap)
        cav = np.clip((b1 - H) / F(.0022), 0, 1) * F(.6) + np.clip((b2 - H) / F(.006), 0, 1) * F(.6)
        rim = np.clip((H - b1) / F(.0016), 0, 1) * F(.5) + np.clip((H - b2) / F(.0045), 0, 1) * F(.7)
        ao = s.occlusion(wrap)
        sh = s.shape
        n_big, n_mid, n_fine = s.noise(.8, 4, 31, .55), s.noise(.17, 4, 32, .6), gn(sh, (sh[0] // 5, sh[1] // 5), s.seed + 33)
        c = np.empty((*sh, 3), F)
        c[:] = lin(base)
        m = s.mask
        k = s.tone * (1 + F(macro) * n_big + F(.13) * s.mot + F(.045) * n_fine)
        c *= k[..., None]
        hue = np.clip(s.hue + n_mid * F(.3) + n_big * F(.35), -1, 1)[..., None]
        lum = c.mean(-1, keepdims=True)
        w, l = lin(warm), lin(cool)
        c += np.maximum(hue, 0) * F(.55) * (lum * (w / w.mean()) - c) + np.maximum(-hue, 0) * F(.6) * (lum * (l / l.mean()) - c)
        if sat != 1:
            c = lum + (c - lum) * F(sat)
        c *= (1 + s.wear * F(tread))[..., None]                          # feet keep the way clean
        # fresh breaks are paler, pits hold dirt
        c *= (1 + s.flake * F(.16) - s.pit * F(.32))[..., None]
        # rim light of worn arrises, broken up by noise
        e = np.clip(rim * (F(.75) + n_mid * F(.9)), 0, 1) * F(edge_amount) * m
        c += e[..., None] * (lin(edge) * np.clip(s.tone, .7, 1.2)[..., None] - c)
        # soaked and sooty patches with a darker tide line
        t = n_big + n_mid * F(.35) + s.mot * F(.1)
        st = ss(.08, .5, t) * F(stain)
        line = np.exp(-((t - F(.14)) / F(.035)) ** 2) * F(stain * tide)
        c += np.clip(st + line, 0, .8)[..., None] * (lin(stain_c) * F(1.2) - c) * F(.75)
        if streak:
            stv = fbm(sh, .06, 4, s.seed + 35, .6, ppm=ppm, aniso=(14, 1))
            c *= (1 - F(streak) * ss(.05, .5, stv))[..., None]
        d = np.clip(cav * F(1.05) + (1 - ao) * F(.35), 0, 1) * F(dirt_amount) * np.clip(F(.8) + n_mid * F(.5), .3, 1)
        c += np.clip(d, 0, .93)[..., None] * (lin(dirt) - c)
        bed = 1 - blur(m, 1.2 * px, wrap)
        near = blur(m, 7 * px, wrap)
        c *= (1 - F(rim_soil) * ss(.99, .55, near) * np.clip(F(.75) + n_mid * F(.8), 0, 1.3) * m)[..., None]
        wide = ss(.35, .05, blur(m, 11 * px, wrap))[..., None]            # dug-out bed shows earth, a narrow joint is only dark
        jc = lin(joint) * (1 - wide) + lin(earth) * wide * (1 + F(1.4) * np.clip((H - b2) / F(.004), -.5, 1))[..., None]
        jc = jc * (1 + n_mid[..., None] * F(.5) + n_fine[..., None] * F(.35))
        c += np.clip(bed, 0, 1)[..., None] * (jc - c)
        ro = s.rough + n_mid * F(.05) + s.mot * F(.05) - e * F(.1) + d * F(.12) + bed * F(.1)
        ro = ro - st * F(.12) - s.wear * F(.1)
        if wet:
            low = ss(.002, -.012, H - b3) * F(wet)
            ro, c = ro * (1 - low * F(.6)), c * (1 - low * F(.35))[..., None]
        me = s.metal
        if s.paint_c is not None:
            c = c + s.paint[..., None] * (s.paint_c * (1 - d * F(.6))[..., None] - c)
        c *= (F(ao_mul) * ao + 1 - F(ao_mul))[..., None]
        gx = (np.roll(H, -1, 1) - np.roll(H, 1, 1)) * F(ppm / 2 * strength)
        gy = (np.roll(H, -1, 0) - np.roll(H, 1, 0)) * F(ppm / 2 * strength)
        if not wrap:
            gx[:, [0, -1]] = 0
            gy[[0, -1], :] = 0
        lim = F(2.2)
        g = np.sqrt(gx * gx + gy * gy)
        f = np.where(g > lim, lim / np.maximum(g, 1e-6), 1)
        nn = np.stack([-gx * f, -gy * f, np.ones_like(gx)], -1)
        nn /= np.sqrt((nn * nn).sum(-1, keepdims=True))
        half = int(round(ppm / OUT))
        n2 = down(nn, half)
        n2 /= np.sqrt((n2 * n2).sum(-1, keepdims=True))
        return dict(color=to_srgb(down(np.clip(c, 0, 1), half)), normal=n2, ao=down(ao, half), rough=np.clip(down(ro, half), .08, 1), metal=np.clip(down(me, half), 0, 1), height=down(H, half))

    def occlusion(s, wrap=True):
        """Horizon occlusion of the relief in 8 directions, 2 mm to 12 cm."""
        h = down(s.H, 2)                                                 # half resolution is enough
        p = s.ppm / 2
        occ = np.zeros(h.shape, F)
        for dy, dx in ((0, 1), (1, 1), (1, 0), (1, -1), (0, -1), (-1, -1), (-1, 0), (-1, 1)):
            up = np.zeros(h.shape, F)
            for st in (1, 2, 4, 8, 15, 28):
                l = st * math.hypot(dx, dy) / p
                o = np.roll(h, (-dy * st, -dx * st), (0, 1))
                if not wrap:
                    if dy: o[(slice(-st, None) if dy > 0 else slice(0, st)), :] = h[(slice(-st, None) if dy > 0 else slice(0, st)), :]
                    if dx: o[:, (slice(-st, None) if dx > 0 else slice(0, st))] = h[:, (slice(-st, None) if dx > 0 else slice(0, st))]
                up = np.maximum(up, (o - h) / F(l))
            t = up * up
            occ += t / (1 + t) * F(.55) + np.sqrt(t / (1 + t)) * F(.45)
        ao = np.clip(1 - occ / 8 * F(1.25), 0, 1)
        ao = np.repeat(np.repeat(ao, 2, 0), 2, 1)[:s.shape[0], :s.shape[1]]
        return blur(ao, 1.5, wrap)


def down(a, k):
    if k <= 1:
        return a
    h, w = a.shape[0] // k * k, a.shape[1] // k * k
    a = a[:h, :w]
    return a.reshape(h // k, k, w // k, k, *a.shape[2:]).mean((1, 3)).astype(F)


# --- images ----------------------------------------------------------------------------------------------------------
def save(path, a, quality=90):
    """a: (h, w, 3) or (h, w) in 0..1, row 0 at the bottom. Extension picks png or webp."""
    import OpenImageIO as oiio
    a = np.asarray(a)
    if a.ndim == 2:
        a = np.repeat(a[..., None], 3, -1)
    b = np.ascontiguousarray((np.clip(a[::-1], 0, 1) * 255 + .5).astype(np.uint8))
    path = str(path)
    sp = oiio.ImageSpec(b.shape[1], b.shape[0], 3, 'uint8')
    if path.endswith('.webp'):
        sp['compression'] = f'webp:{quality}'
    out = oiio.ImageOutput.create(path)
    if not out or not out.open(path, sp) or not out.write_image(b):
        raise RuntimeError(f'{path}: {oiio.geterror() if not out else out.geterror()}')
    out.close()


def load(path):
    import OpenImageIO as oiio
    a = oiio.ImageBuf(str(path)).get_pixels('float')
    return a[::-1, :, :3].astype(F)


def orm(m):
    return np.stack([m['ao'], m['rough'], m['metal']], -1)


def look(m, light=(-.5, .55, .62), k=1.7, amb=.25):
    """Quick lit view of a map set, for judging a sculpt without Blender."""
    l = np.array(light, F)
    l /= np.linalg.norm(l)
    n = m['normal']
    dif = np.clip((n * l).sum(-1), 0, 1)
    v = np.array([0, -.67, .74], F)
    hv = l + v
    hv /= np.linalg.norm(hv)
    r = m['rough']
    p = 2 / np.maximum(r, .1) ** 4 - 2
    sp = np.power(np.clip((n * hv).sum(-1), 0, 1), np.clip(p, 1, 2000)) * (p + 2) / 8 * .04
    c = np.where(m['color'] <= .04045, m['color'] / 12.92, ((m['color'] + .055) / 1.055) ** 2.4)
    out = c * (dif * k + amb * m['ao'] * k)[..., None] + (sp * dif * k)[..., None]
    return to_srgb(out)
