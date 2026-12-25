"""Substances and shapes that the gear of both heroes shares (docs/gear-on-body.md, 6.1). Metres on the body, z up, front -y, his left +x.

The model sheet of every piece is its picture in the bag (tools/blender/env/props_items.py), so the substances come from the same table.
One pixel of the game is 9 mm of a hero in the normal framing and 14 mm in a boss fight: what must be seen is at least 0.03 m large.
"""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / 'env'))
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import numpy as np  # noqa: E402
from mathutils import Vector  # noqa: E402
from mathutils.kdtree import KDTree  # noqa: E402

import mg  # noqa: E402
from mg import materials as M, noise, scene as S, sculpt as K  # noqa: E402
from mg.util import co, get_attr, normals, set_attr, set_co, smoothstep, unit  # noqa: E402

from props_items import IconMats  # noqa: E402

TAU = 2 * np.pi


# --- substances ------------------------------------------------------------------------------------------------------
class Mats(IconMats):
    """m = Mats(.5): m.rust, m.steel, m.leather, m.frostwool ... as in the bag, their grain scaled to the body (helms .35, torsos .5).
    m.of('hem', 'frostwool', grime_amount=.6, grime_z=(.1, .5)) makes a variant."""

    def __init__(self, scale=.5):
        super().__init__()
        self.scale = scale

    def __getattr__(self, k):
        c = self.__dict__['c']
        if k not in c:
            if k in self.TABLE:
                self.of(k, k)
            else:                                                        # wood, embers and flames are made by the parent
                return super().__getattr__(k)
        return c[k]

    def of(self, name, kind, /, **over):                                 # / : `base` is also the name of a tone
        preset, o = self.TABLE[kind]
        o = {**self.N, **o, **over}
        o['detail'] = o.get('detail', 1) / self.scale
        self.c[name] = M.smart(name, preset, **o)
        return self.c[name]


# --- mail ------------------------------------------------------------------------------------------------------------
def _rows(t, r, h, step=.012):
    """Number of the row of rings, h high, for points at t along the axis of a shape of revolution and r from it.
    Measured along the cloth: by t alone the rows would lie far apart where the cloth runs across the axis, on a shoulder and at the neck."""
    e = np.arange(t.min() - step, t.max() + 2 * step, step)
    i = np.clip(np.digitize(t, e) - 1, 0, len(e) - 2)
    many = np.bincount(i, minlength=len(e) - 1)
    mid = (e[:-1] + e[1:]) / 2
    mean = np.interp(mid, mid[many > 0], (np.bincount(i, r, len(e) - 1) / np.maximum(many, 1))[many > 0])
    s = np.concatenate([[0], np.cumsum(np.hypot(np.diff(mid), np.diff(mean)))])
    return np.floor(np.interp(t, mid, s) / h).astype(int)


def _along(p, path):
    """(way along a limb, distance from it, angle around it, direction away from it) for every point."""
    q = S.spline(path, 40)
    d = np.gradient(q, axis=0)
    s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(q, axis=0), axis=1))])
    i = np.argmin(((p[:, None] - q[None]) ** 2).sum(2), 1)
    t = unit(d[i])
    v = p - q[i]
    a = unit(np.cross(t, (0, 1, 0)))
    b = np.cross(t, a)
    w = np.einsum('ij,ij->i', v, t)
    away = v - w[:, None] * t
    return s[i] + w, np.linalg.norm(away, axis=1), np.arctan2(np.einsum('ij,ij->i', v, b), np.einsum('ij,ij->i', v, a)), unit(away)


def _nearest(c, q):
    """(index, distance) of the nearest of the points c for every point q."""
    kd = KDTree(len(c))
    for i, v in enumerate(c):
        kd.insert(v, i)
    kd.balance()
    f = [kd.find(v)[1:] for v in q]
    return np.array([i for i, _ in f]), np.array([d for _, d in f])


def _apart(c, least, also=()):
    """Drop every point that lies closer than `least` to one that was kept before it."""
    grid, out = {}, []
    for v in [*also, *c]:
        k = tuple(np.floor(v / least).astype(int))
        near = (w for d in np.ndindex(3, 3, 3) for w in grid.get((k[0] + d[0] - 1, k[1] + d[1] - 1, k[2] + d[2] - 1), ()))
        if all(((v - w) ** 2).sum() >= least ** 2 for w in near):
            grid.setdefault(k, []).append(v)
            out.append(v)
    return np.array(out)


def _woven(t, r, a, out, ring):
    """(row, column) of the ring that each point of a tube of cloth belongs to: t along the axis, r from it, a around it; out: the points on the
    outer face, which alone say how far it is around. Column by way along the cloth, folds included; every second row is shifted by half a ring and
    lies in the gaps of the one above. As a smith does it, rows keep their count until the cloth is 15 % wider or narrower, or no two would fit."""
    row = _rows(t, r, ring * .866)
    row -= row.min()
    n, many = 144, row.max() + 1
    x = np.mod(a + np.pi, TAU) / TAU * n
    i = np.minimum(x.astype(int), n - 1)
    k = (row * n + i)[out]
    count, total = np.bincount(k, minlength=many * n).reshape(many, n), np.bincount(k, r[out], many * n).reshape(many, n)
    whole = count.sum(1)
    mean = np.interp(np.arange(many), np.nonzero(whole)[0], (total.sum(1) / np.maximum(whole, 1))[whole > 0])
    rad = np.where(count > 0, total / np.maximum(count, 1), mean[:, None])
    for _ in range(3):
        rad = (np.roll(rad, 1, 1) + 2 * rad + np.roll(rad, -1, 1)) / 4
    way = np.cumsum(np.hypot(rad * TAU / n, np.roll(rad, -1, 1) - rad), 1)
    way = np.column_stack([np.zeros(many), way])
    rings, now = np.zeros(many, int), 0
    for j, w in enumerate(way[:, -1]):
        if not now or abs(w / (now * ring) - 1) > .15:
            now = max(5, int(round(w / ring)))
        rings[j] = now
    u = (way[row, i] + (way[row, i + 1] - way[row, i]) * (x - i)) / way[row, -1] * rings[row] + row % 2 * .5
    return row, np.floor(np.mod(u, rings[row])).astype(int)


def mail_cloth(ob, ring=.048, amp=.006, middle=(0, 0), limbs=(), wear=1.0, half=.36, wire=.112, lap=.3, other=None, broad=0.0):
    """Turn dense closed cloth (voxel 0.0045 or finer) into mail, in place; its last step, after all folds. Give it steel or rust before.

    ring: from one ring to the next. 0.045 to 0.055 reads as mail in the normal framing (5 to 6 pixels) and in a boss fight (3 to 4); at 0.03 it is
    noise, at 0.065 one counts single rings. The picture in the bag would give 0.03 (hauberk) and 0.022 (coif). A hood bears 0.036, it is small.
    Rows run around the axis `middle` (x, y); limbs=[(path, start), ...] takes over what lies beyond `start` metres of a path (a sleeve).
    half, wire: radius of a ring and half the thickness of its wire, in rings; together a little under 0.5, so that a dark line stays between two
    rings. lap: how much the lower edge of a ring lies higher than the upper one.
    All of it was chosen in the light of the game. What the eye takes for mail there are pale closed rings in straight rows with nothing but darkness
    in them and between them. The spots of a leopard were: rings at random places, lit cloth between them, and also wires that cross as in real mail,
    because at five pixels a ring they melt into one pale net with dark holes.
    other: (material, f): the rings whose middles c give f(c) > 0 are of this material, whole rings, as when rust takes one and leaves the next.
    broad: 0 to 1, how far down its sides a wire stays polished. Seen small, a ring is as bright as the share of it that shines; its shape and the holes
    stay what they are. A hood that looks up to the lamp needs none, a whole tunic without it is darker than the floor it stands on.
    """
    p, n = co(ob), normals(ob)
    r = np.hypot(p[:, 0] - middle[0], p[:, 1] - middle[1])
    a = np.arctan2(p[:, 0] - middle[0], -(p[:, 1] - middle[1]))
    # the cloth of a shoulder looks up, but it is the outside of the shape as well
    sets, own = [(-p[:, 2], r, a, n[:, 0] * np.sin(a) - n[:, 1] * np.cos(a) + .4 * n[:, 2])], np.zeros(len(p), int)
    for k, (path, start) in enumerate(limbs):
        way, far, ang, away = _along(p, path)
        own[(way > start) & (far < .24)] = k + 1
        sets.append((way, far, ang, np.einsum('ij,ij->i', away, n)))
    q = p + n * ring * .25                                               # keeps the two faces of a sheet apart
    cells = []
    for k, (t, rad, ang, away) in enumerate(sets):
        on = np.nonzero(own == k)[0]
        if not len(on):
            continue
        out = away[on] > -.15
        key, i = np.unique(np.column_stack([~out, *_woven(t[on], rad[on], ang[on], out, ring)]), axis=0, return_inverse=True)     # the outer face first
        i = i.ravel()
        m = np.bincount(i)
        cells.append((np.column_stack([np.bincount(i, q[on, j]) for j in range(3)]) / m[:, None])[m > np.median(m) * .35])         # less than that is no ring, but the torn edge of a hem
    c = np.concatenate(cells)
    c = _apart(q[_nearest(q, c)[0]], ring * .72)
    # Rows do not fit where they meet, at the armholes, or where a shoulder closes. Bare spots there get new rings, and a ring with too much or too
    # little cloth moves to the middle of what it has; the others stay in their rows.
    for _ in range(2):
        d = _nearest(c, q)[1]
        bare = np.argsort(-d, kind='stable')[:int((d > ring * .72).sum())]
        c = _apart(q[bare], ring * .78, also=c)
        for _ in range(3):
            i, _d = _nearest(c, q)
            m = np.bincount(i, minlength=len(c))
            c, i, m = c[m > 0], np.cumsum(m > 0)[i] - 1, m[m > 0]
            to = np.column_stack([np.bincount(i, q[:, j]) for j in range(3)]) / m[:, None]
            c = np.where((np.abs(m / np.median(m) - 1) > .16)[:, None], q[_nearest(q, to)[0]], c)
    i, d = _nearest(c, q)
    y = (c[i] - q)[:, 2] / ring                                          # how far below the middle of its ring
    w = np.sqrt(np.clip(1 - ((d / ring - half) / wire) ** 2, 0, 1))
    set_co(ob, p + n * (np.where(w > .02, w + lap * y, -.9) * amp)[:, None])
    K.finish(ob)
    if other:
        mat, f = other
        mats = ob.data.materials
        if mat.name not in mats:
            mats.append(mat)
        polys = ob.data.polygons
        first = np.zeros(len(polys), int)
        polys.foreach_get('loop_start', first)
        corner = np.zeros(len(ob.data.loops), int)
        ob.data.loops.foreach_get('vertex_index', corner)
        slot = np.zeros(len(polys), int)
        polys.foreach_get('material_index', slot)
        slot[np.asarray(f(c) > 0)[i[corner[first]]]] = mats.find(mat.name)
        polys.foreach_set('material_index', slot)
    rub = np.clip(noise.fbm(p, 3.5, 3, 5) * 1.2 + .80, .60 + .25 * broad, 1) * wear    # polished where it rubs, dull elsewhere, but nowhere without wires: that would be suede
    set_attr(ob, 'mg_cav', np.maximum(get_attr(ob, 'mg_cav') * .4, 1.6 * (1 - smoothstep(.05, .60 - .35 * broad, w))))      # over 1: the noise in the dirt may not let light into a hole
    set_attr(ob, 'mg_edge', np.clip(smoothstep(.35 - .25 * broad, 1 - .35 * broad, w) * rub * (1 + .15 * y), 0, 1))
    return ob


# --- leather, cord, darkness -----------------------------------------------------------------------------------------
_BAND = np.array([(-.5, -.5), (.5, -.5), (.5, .5), (-.5, .5)])


def ring_path(c, rx, ry, n=36, dz=0.0, lean=0.0):
    """Closed path around c, first point in front, on towards his left. dz lifts the sides, lean lifts the back."""
    a = np.linspace(0, TAU, n, endpoint=False)
    return np.stack([c[0] + np.sin(a) * rx, c[1] - np.cos(a) * ry, c[2] + dz * np.sin(a) ** 2 - lean * np.cos(a)], 1)


def strap(name, pts, width, thick=.012, mat=None, up=(0, 0, 1), closed=False, amp=.002, seed=3):
    """Flat band along a path; `up` points across it (a belt: z, a hanging end: x)."""
    pts = np.asarray(pts, float)
    ob = S.tube(name, pts, np.ones((len(pts), 2)), sub=max(24, len(pts) * 5), up=up, closed=closed, section=_BAND * (width, thick), mat=mat)
    if np.ptp(co(ob)[:, 2]) < width * .6 and closed:                     # the frame of the path took `up` for the other direction
        mg.util.remove(ob)
        ob = S.tube(name, pts, np.ones((len(pts), 2)), sub=max(24, len(pts) * 5), up=up, closed=closed, section=_BAND * (thick, width), mat=mat)
    K.remesh(ob, max(.004, thick / 3))
    return K.displace(ob, amp, 14, 3, seed) or ob


def belt(name, c, rx, ry, m, width=.055, thick=.014, buckle=True, hang=.17, side=.04, fit=None):
    """Belt with a square-shouldered buckle in front and its long end hanging down. rx, ry: half axes of what it closes around;
    fit(points) -> points lays it on uneven cloth (Body.clear). Returns a list of objects for one Parts.add(..., bone='hips')."""
    path = ring_path(c, rx + thick / 2, ry + thick / 2, 48)
    if fit is not None:
        path = np.asarray(fit(path))
    out = [strap(name, path, width, thick, m.leather, closed=True)]
    front = path[0]
    if hang:
        a = front + (side, -.006, 0)
        q = [a + (0, 0, width * .2), a + (.006, -.012, -hang * .45), a + (.002, -.010, -hang)]
        out.append(strap(name + '_end', q, width * .72, thick * .8, m.leather, up=(1, 0, 0)))
    if buckle:
        r, y = width * .72, front[1] - thick * .75
        out.append(S.tube(name + '_buckle', [(front[0] + x * r, y, front[2] + z * r) for x, z in ((1, .0), (.8, .8), (0, 1), (-.8, .8), (-1, 0), (-.8, -.8), (0, -1), (.8, -.8))], .0085, seg=8, sub=40, closed=True, mat=m.bronze))
        out.append(S.nail(name + '_pin', (front[0] - r, y - .008, front[2]), (1, 0, 0), r * 2.1, .012, seed=3, mat=m.bronze))
    return out


def cord(name, pts, m, r=.011, mat=None):
    """Laid cord. Thinner than 0.02 in all it is a line of one pixel."""
    return S.rope(name, pts, r, 3, pitch=8, mat=mat or m.leather)


def rim(name, pts, m, r=.011, mat=None):
    """Rolled edge of leather around an opening."""
    ob = S.tube(name, pts, r, seg=10, sub=max(40, len(pts) * 3), closed=True, mat=mat or m.leather)
    K.remesh(ob, .004)
    return K.displace(ob, .0015, 18, 2, 7) or ob


def dark(name, c, radii, m):
    """Face of black cloth: closes a helm from the inside, for the Penitent has no head (2.3)."""
    return S.ball(name, c, radii, seg=20, mat=m.void)


# --- nails -----------------------------------------------------------------------------------------------------------
_FORGED = np.array([(1, .8), (.8, 1), (-.8, 1), (-1, .8), (-1, -.8), (-.8, -1), (.8, -1), (1, -.8)])      # a square bar with broken edges


def nail_crown(f, m, gap=(.025, .012), n=13, foot=.026, lean=.060, tall=(.200, .090), back=None, wax=.36, seed=4):
    """Crown of nails around a head: two iron rings and `n` coffin nails driven up through them from below. f: Frame of the head (Body.frame()).
    Returns (iron, nails, wax), lists of objects and one object, all of them rigid on `head`; m: Mats(.35).

    gap: how far the rings stand off the head, beside it and in front. The rings lie 0.110 and 0.060 below the top of the head, the tips 0.18 above it.
    foot: thickness of a nail where it leaves the rings; it runs out into a point, so half of that is what one sees. lean: how far the tips stand outside
    of their feet. tall: above the rings, in front and behind. back: y that no nail may pass, for a hero who carries something behind his head.
    wax: angle of the red wax on the brow (0 in front, + to his left), None for a clean crown."""
    r = S.rng(seed)
    c, top, rx, ry = f.mid, f.top, f.half + gap[0] - .007, f.depth + gap[1] - .007
    ring = lambda a, out=0.0, z=0.0: np.stack([c[0] + np.sin(a) * (rx + out), c[1] - np.cos(a) * (ry + out), top + z + 0 * a], -1)
    t = np.linspace(0, TAU, 72, endpoint=False)
    iron = []
    for i, (z, h) in enumerate(((-.110, .036), (-.060, .026))):
        # beaten by hand: neither round nor level, and the two do not lie quite over one another
        q = ring(t, .0022 * np.sin(3 * t + 1.7 * i) + .0012 * np.sin(7 * t + i), z + .0030 * np.sin(2 * t + 2.1 * i))
        ob = S.tube('ring', q, np.ones((72, 2)), sub=144, up=(0, 0, 1), closed=True, section=_BAND * (.014, h), mat=m.steel_dk)
        K.remesh(ob, .0034)
        K.displace(ob, .0022, 16, 3, 11 + i)
        K.dent(ob, 9, (.010, .022), .12, 12 + i)
        iron.append(ob)
    # Brighter than in the bag: seen from above the nails in front stand before the head, and dark iron on dark cloth is nothing.
    pale = m.of('nail', 'steel', base='#8d9292', dark='#5f6466', light='#b5b7b1', edge='#f4eee0', edge_lo=.15, patina_amount=.10, metal=.55)
    red = m.of('nail_rust', 'rust', base='#8c5b40', dark='#5a3828', light='#b07a55', edge='#dcc3a4', edge_lo=.15, patina_amount=.2, metal=.35)
    nails = []
    for i in range(n):
        a = i / n * TAU
        out = np.array([np.sin(a), -np.cos(a), 0])
        front = .5 + .5 * np.cos(a)
        h = tall[1] + (tall[0] - tall[1]) * front ** 1.4 + (.022 if i % 2 == 0 else -.016) + r.normal(0, .004)
        p = ring(np.array([a]), .007 + foot * .42)[0]
        off = lean * (1 + r.normal(0, .12))
        if back is not None and out[1] > .05:
            off = min(off, (back - p[1]) / out[1])
        side = np.cross(out, (0, 0, 1)) * r.normal(0, .005)
        tip = p + out * off + side + (0, 0, h - .042)
        w = foot / 2
        knee = p + (0, 0, -.052)                                         # bent once, at the upper ring, and straight from there: a nail that curves all the way is a thorn
        ob = S.tube('nail', [p + (0, 0, -.150), p + (0, 0, -.100), knee, *(knee + (tip - knee) * k for k in (.12, .5, .8)), tip], [w * .92, w, w, w * .94, w * .62, w * .34, .0022], sub=34, section=_FORGED, twist=16 * (-1) ** i, mat=pale if i % 3 else red)
        K.remesh(ob, .0030)
        K.displace(ob, .0014, 26, 2, 20 + i)
        nails.append(ob)
        # the heads are what one sees of the crown from below, and the weight of it: they hang under the lower ring like a row of studs
        head = S.tube('head', [p + (0, 0, -.172), p + (0, 0, -.160), p + (0, 0, -.142)], [.014, .0215, .0135], sub=6, section=_FORGED, twist=20 * i, mat=m.iron)
        K.remesh(head, .0036)
        K.displace(head, .0020, 30, 2, 40 + i)
        iron.append(head)
    # wire, in front of one nail and behind the next, between the rings
    w = np.linspace(0, TAU, 13 * 8, endpoint=False)
    iron.append(S.tube('wire', ring(w, .012 + .017 * np.cos(n * w), -.086 + .004 * np.sin(5 * w)), .0052, seg=6, sub=13 * 16, closed=True, mat=m.rust))
    if wax is None:
        return iron, nails, None
    # Wax the colour of blood, poured over the brow. Runs thinner than 0.02 would be lines of one pixel.
    on = lambda a, out, z: ring(np.array([a]), out, z)[0]
    q = [S.ball('w', on(wax + x, .014, z), k, (0, 0, np.degrees(wax + x)), 18) for x, z, k in ((-.26, -.052, (.036, .017, .016)), (.02, -.046, (.034, .019, .019)), (.28, -.058, (.032, .016, .016)), (.0, -.090, (.052, .013, .034)))]
    for x, z, L, k in ((-.38, -.060, .062, .0085), (-.14, -.070, .118, .0105), (.10, -.070, .082, .0090), (.32, -.066, .100, .0100)):
        q.append(S.tube('run', [on(wax + x, .012, z + .012), on(wax + x, .018, z - L * .30), on(wax + x, .015, z - L * .78), on(wax + x, .013, z - L)], [k * 1.3, k * .85, k * .85, k * 1.25], seg=10, sub=18))
    q = K.fuse(q, .0034, 'wax', 1, m.blood)
    K.displace(q, .0016, 22, 2, 9)
    return iron, nails, q



# --- candles ---------------------------------------------------------------------------------------------------------
def flow(tree, p, length, lift=0.0, step=.006):
    """Way that wax takes from p down over a surface (BVHTree): always along the steepest line, and straight down where the surface ends or turns under."""
    p, out = np.asarray(p, float), []
    down = np.array([0, 0, -1.0])
    for _ in range(max(3, int(length / step))):
        at, n, _i, d = tree.find_nearest(Vector(p))
        n = np.array(n)
        if d < .03 and n[2] > -.25:
            p = np.array(at)
            out.append(p + n * lift)
            t = down - n * (n @ down)
            p = p + (unit(t) if np.linalg.norm(t) > .05 else unit(out[-1] - out[0] + (1e-6, -1e-6, 0))) * step
        else:
            out.append(p + (n * lift if d < .03 else 0))
            p = p + down * step
    return np.array(out)


def candle_crust(tree, candles, pools, runs, m, seed=6):
    """Burning candles in a crust of their own wax on a surface (BVHTree): (wax, flames), two lists of objects.

    candles: (point above the surface, radius, height, (lean x, lean y)); the point is dropped onto the surface. pools: (point, radius); runs: (point,
    length, radius), each flows down over the surface by itself. Thinner than 0.018 in all a run is a line of one pixel.
    The upper part of a candle glows from within; that and the flames are the only light of the piece, so ask for `glow` in the KIT."""
    r = S.rng(seed)
    def drop(p):
        at, n, _i, _d = tree.ray_cast(Vector(p), Vector((0, 0, -1)))
        assert at is not None, f'nothing under {p}'
        return np.array(at), np.array(n)
    crust = []
    for p, R in pools:
        at, n = drop(p)
        tilt = (0, np.degrees(np.arccos(np.clip(n[2], -1, 1))), np.degrees(np.arctan2(n[1], n[0])))
        crust.append(S.ball('pool', at + n * .002, (R, R * r.uniform(.8, 1), min(.013, R * .32)), tilt, 20))
    for p, L, w in runs:
        q = flow(tree, drop(p)[0], L, w * .35)
        k = np.linspace(0, 1, len(q))
        crust.append(S.tube('run', q, w * np.interp(k, [0, .25, .8, 1], [1.5, .95, .85, 1.25]), seg=10, sub=len(q) * 2))
    wax, flames = [], []
    for i, (p, R, h, lean) in enumerate(candles):
        at, _n = drop(p)
        axis = unit(np.array([*lean, 1.0]))
        c = S.lathe('c', [(R * 1.8, -.012), (R * 1.35, .004), (R * 1.08, h * .22), (R, h * .6), (R * 1.04, h - .010), (R * .98, h - .002), (R * .70, h), (R * .40, h - .007), (.001, h - .009)], 24, .0018, seed + i)
        a = r.uniform(0, TAU)
        own = [c]
        for _ in range(3):                                               # it ran over on every side
            a += r.uniform(1.5, 2.6)
            d, L, w = np.array([np.cos(a), np.sin(a), 0]), h * r.uniform(.5, .95), R * r.uniform(.30, .42)
            own.append(S.tube('d', [d * R * .75 + (0, 0, h - .003), d * R * 1.02 + (0, 0, h - .014), d * R * 1.08 + (0, 0, h - L * .6), d * R * 1.16 + (0, 0, h - L)], [w, w, w * .85, w * 1.3], seg=8, sub=14))
        c = K.fuse(own, .0032, 'candle', 1, m.wax)
        S.deform(c, lambda q, _n, h=h: q + np.outer(np.maximum(q[:, 2], 0), (*lean, 0)) + at)
        c.data.materials.append(m.glow_wax)
        for f in c.data.polygons:
            f.material_index = int(f.center[2] > at[2] + h * .52)
        wax.append(c)
        top = at + np.array([*lean, 1.0]) * h
        flames.append(S.tube('flame', [top + (0, 0, -.004), top + (0, 0, .010), top + (.001, 0, .024), top + (.003, .001, .040), top + (.002, 0, .058)], [.006, .0125, .0125, .0070, .0012], seg=10, sub=14, mat=m.flame))
    ob = K.fuse(crust, .0038, 'crust', 1, m.wax)
    K.displace(ob, .0022, 26, 2, seed)
    return [ob, *wax], flames


# --- fur and frost ---------------------------------------------------------------------------------------------------
def fur_collar(name, path, r, m, tufts=110, length=(.055, .10), fall=.9, seed=5, voxel=.0055, middle=None):
    """Collar of matted fur: a roll along a closed path with pointed tufts outwards and down. Tufts under 0.03 wide are noise, so they are few and thick."""
    rg = S.rng(seed)
    q = S.spline(np.asarray(path, float), 200, True)
    mid = np.mean(q, 0) if middle is None else np.asarray(middle, float)
    out = [S.tube('c', path, r, seg=12, sub=60, closed=True)]
    for i in range(tufts):
        c = q[int((i + rg.uniform(0, 1)) / tufts * 200) % 200]
        away = unit((c - mid) * (1, 1, 0))
        t = rg.uniform(-.25, 1)                                          # around the roll: from the top over the outside to below
        d = unit(away * np.cos(t * 1.3) + np.array([0, 0, -1]) * (np.sin(t * 1.3) + fall * .6) + rg.normal(0, .22, 3))
        p = c + (away * np.cos(t * 1.2) - np.array([0, 0, 1]) * np.sin(t * 1.2)) * r * .55
        L = rg.uniform(*length)
        out.append(S.tube('f', [p, p + d * L * .5 + (0, 0, .008), p + d * L - (0, 0, .012)], [r * .52, r * .40, .003], seg=7, sub=6))
    ob = K.fuse(out, voxel, name, 0, m.fur)
    return ob


def icicles(name, points, lengths, m, r=.017):
    """Icicles hanging from points; six-sided, so that they catch the light in one plane."""
    a = np.arange(6) * np.pi / 3 + .3
    six = np.column_stack([np.cos(a), np.sin(a)])
    out = [S.tube(name, [p + (0, 0, .015), p + (0, -.004, -L * .5), p + (.004, -.004, -L)], [k, k * .66, .0015], sub=8, section=six, twist=20, mat=m.ice)
           for p, L in zip(np.asarray(points, float), lengths) for k in [min(r, L * .16 + .006)]]
    return mg.util.join(out, name)


def clasp(name, at, m, r=.045, facing=(0, -1, 0), chains=()):
    """Round clasp of frosted silver with a nail for a tongue; chains: paths that begin at it."""
    f, at = unit(np.asarray(facing, float)), np.asarray(at, float)
    side = unit(np.cross((0, 0, 1), f))
    yaw = np.degrees(np.arctan2(f[0], -f[1]))
    out = [S.lathe(name, [(r, 0), (r * .95, r * .32), (r * .63, r * .48), (r * .53, r * .32), (.001, r * .37)], 28, loc=at, rot=(90, 0, yaw), mat=m.silver)]
    out.append(S.nail(name + '_n', at + f * r * .62 + side * r * 1.1 + (0, 0, r * .75), unit(-side - np.array([0, 0, .7])), r * 3.1, r * .40, seed=4, mat=m.silver))
    out += [S.chain(f'{name}_c{i}', q, .030, .0062, seed=4 + i, mat=m.silver) for i, q in enumerate(chains)]
    return out


# --- sleeves ---------------------------------------------------------------------------------------------------------
def arm_path(b, s, to=1.0, start=.45):
    """Path of an arm for tubes and for mail_cloth: from inside the shoulder to the share `to` of the upper arm (1 to 2: on into the forearm). s: 'L', 'R'."""
    q = [b.J(f'clavicle_{s}', start), b.J(f'upperarm_{s}', .08), b.J(f'upperarm_{s}', min(to, 1) * .55), b.J(f'upperarm_{s}', min(to, 1))]
    if to > 1:
        q += [b.J(f'forearm_{s}', (to - 1) * .5), b.J(f'forearm_{s}', to - 1)]
    return np.array(q)
