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
from mathutils.bvhtree import BVHTree  # noqa: E402
from mathutils.kdtree import KDTree  # noqa: E402

import mg  # noqa: E402
from mg import materials as M, noise, scene as S, sculpt as K  # noqa: E402
from mg.util import co, get_attr, normals, set_attr, set_co, smoothstep, unit  # noqa: E402

from penitent_lib import dome, loft, paint, plates, rivets, sheet  # noqa: E402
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


def dyed(m, name, kind, **over):
    """A substance of the bag in other tones, `base` among them: Mats.of has that word for the substance itself."""
    preset, o = m.TABLE[kind]
    o = {**m.N, **o, **over}
    m.c[name] = M.smart(name, preset, **{**o, 'detail': o.get('detail', 1) / m.scale})
    return m.c[name]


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


def mail_cloth(ob, ring=.048, amp=.006, middle=(0, 0), limbs=(), wear=1.0, half=.36, wire=.112, lap=.3, other=None, broad=0.0, rows=0.0):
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
    rows: 0 to 1, how much duller every second row is. On a screen of 720 lines a ring is 3.5 pixels, in a boss fight 2.3: the rings are gone, what is
    left of them is grain, and grain is felt. Two rows together are still 6 and 4 pixels, and straight lines around the body are knitted iron.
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
    cells, dull = [], np.zeros(len(p))
    for k, (t, rad, ang, away) in enumerate(sets):
        on = np.nonzero(own == k)[0]
        if not len(on):
            continue
        out = away[on] > -.15
        row, col = _woven(t[on], rad[on], ang[on], out, ring)
        dull[on] = row % 2
        key, i = np.unique(np.column_stack([~out, row, col]), axis=0, return_inverse=True)     # the outer face first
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
    dull = rows * (np.bincount(i, dull, len(c)) / np.maximum(np.bincount(i, minlength=len(c)), 1) > .5)[i]      # whole rings
    set_attr(ob, 'mg_cav', np.maximum(get_attr(ob, 'mg_cav') * .4 + .75 * dull, 1.6 * (1 - smoothstep(.05, .60 - .35 * broad, w))))      # over 1: the noise in the dirt may not let light into a hole
    set_attr(ob, 'mg_edge', np.clip(smoothstep(.35 - .25 * broad, 1 - .35 * broad, w) * rub * (1 + .15 * y) * (1 - dull), 0, 1))
    return ob


# --- leather, cord, darkness -----------------------------------------------------------------------------------------
_BAND = np.array([(-.5, -.5), (.5, -.5), (.5, .5), (-.5, .5)])


def ring_path(c, rx, ry, n=36, dz=0.0, lean=0.0):
    """Closed path around c, first point in front, on towards his left. dz lifts the sides, lean lifts the back."""
    a = np.linspace(0, TAU, n, endpoint=False)
    return np.stack([c[0] + np.sin(a) * rx, c[1] - np.cos(a) * ry, c[2] + dz * np.sin(a) ** 2 - lean * np.cos(a)], 1)


def strap(name, pts, width, thick=.012, mat=None, up=(0, 0, 1), closed=False, amp=.002, seed=3):
    """Flat band along a path; `up` points out of its flat side. For a closed belt it may be z, then it stands on its edge like one."""
    pts = np.asarray(pts, float)
    ob = S.tube(name, pts, np.ones((len(pts), 2)), sub=max(24, len(pts) * 5), up=up, closed=closed, section=_BAND * (width, thick), mat=mat)
    if np.ptp(co(ob)[:, 2]) - np.ptp(pts[:, 2]) < width * .6 and closed:                     # the frame of the path took `up` for the other direction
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
        out.append(strap(name + '_end', q, width * .72, thick * .8, m.leather, up=(0, -1, 0)))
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



# --- plate -----------------------------------------------------------------------------------------------------------
def shoulder(name, dome_, tiers, mm, m, seed, tris, P, spikes=(), studs=6):
    """A pauldron of three tiers with bright rolled edges: two of them ride on the shoulder. The last one goes halfway
    with the arm: all the way opened a wedge in which one looked into the pauldron whenever the arm hangs, and not at all let the arm come through."""
    c, rad = dome_
    s = 'L' if mm > 0 else 'R'
    small = rad[0] < .16
    groups = ([], []), ([], [])
    arm = np.array([mm, 0, -1.0]) * np.sqrt(.5)
    for i, (p0, p1, k, down) in enumerate(tiers):
        G = dome(c + arm * down, rad, (p0, p1), (-82 + 3 * i, 82 - 3 * i), mm, k, .07)

        def F(U, W, G=G, o=c + arm * down, i=i):                         # a keel from the neck to the arm breaks the light on the dome
            q = G(U, W)
            return q + (q - o) * (.055 * np.exp(-((U - .5) / .055) ** 2) * (1 - .4 * i))[..., None]
        plate_, edge = groups[i == len(tiers) - 1]
        plate_.append(sheet('p', F, 64, 26, .0145))
        t = np.linspace(0, 1, 32)
        edge.append(S.tube('pt', F(t, np.full(32, .985)), .0098 if small else .0115, seg=8, sub=60))
        if not i:                                                        # the edge at the neck is the one seen from the other side
            edge.append(S.tube('pt', F(t, np.zeros(32)), .0085 if small else .0100, seg=8, sub=60))
    rp, rn = [], []
    for i, (_, p1, k, down) in enumerate(tiers[:2]):
        o = c + arm * down
        q = dome(o, rad, (0, p1 - (10 if small else 8)), (-66, 66), mm, k + .018, .05)(np.linspace(.04, .96, studs), np.ones(studs))
        rp, rn = rp + list(q), rn + list(unit(q - o))
    for (plate_, edge), part, bone, n in zip(groups, (name, name + '_arm'), (f'pauldron_{s}', [f'pauldron_{s}', f'upperarm_{s}']), tris):
        pl = K.fuse(plate_, .0056, part, mat=m.plate)
        plates(pl, .0056, seed, 8 if part == name else 3, .005, .0015, 8)
        mg.set_mat(pl, m.plate)
        tr = K.fuse(edge, .0050, 'trim', mat=m.trim)
        K.displace(tr, .0030, 8, 2, seed + 1, vector=True)
        P.add(part, [pl, tr] + ([rivets('r', rp, rn, .0095 if small else .0115, m.brass)] if part == name else []), n, bone=bone, power=0, texel=1.1)   # power 0: the same share of both bones everywhere, so that it stays a stiff plate
    nl = []
    for i, (a, b_, ln) in enumerate(spikes):
        q = dome(c, rad, (a, a), (b_, b_), mm)(np.zeros(1), np.zeros(1))[0]
        d = unit(unit(q - c) + (.22 * mm, 0, .15))
        nl.append(S.nail('n', q + d * ln, -d, ln + .030, .0265, .14, seed=95 + i, mat=m.spike))
    if nl:
        P.add('spikes', nl, 320, bone=f'pauldron_{s}')


def bell(P, b, m, rows, front, back, cy, cracks, collar, shoulders, glow=1.15, seed=500):
    """Bronze bell for a breastplate, cracked from the lip upwards, with embers behind the crack: parts bell, embers, straps and the pauldrons.

    rows: (height, half width) from the neck to the lip; front, back: its depths as shares of that; cy: middle. cracks: (1 in front or -1 behind, [(x, height,
    half width of the gap), ...] from the lip upwards). glow: heat of the coals, 1 reaches yellow in spots. collar: (height, half width, depth) of the gorget. shoulders: as BIG, for his left side."""
    # Lighter than in the bag, with less metal, which shows the dark sky of a crypt: in the tones of the icon the highlight on him was 123 and, on the
    # Rimebinder, 109 of the 130 that part him from the floor. The green goes up with the brown, or old bronze turns into gold.
    m.of('bronze_', 'bronze', base='#9a8452', dark='#5f5135', light='#bfa971', edge='#f3e2ae', edge_amount=.95, metal=.32, rough=.42, detail=.5,
         patina='#6e9f8e', patina_amount=.76, patina_scale=5, streaks=.5, dirt='#2a2519', dirt_amount=.7)
    m.of('lip', 'bronze', base='#c9a259', dark='#8a6a39', light='#e2be78', edge='#fae6b0', edge_amount=.9, metal=.42, rough=.38, detail=.5, patina_amount=.10)
    steel = dict(metal=.36, rough=.42, detail=.6)
    m.of('plate', 'steel_dk', base='#929ca3', dark='#5d666d', light='#bcc4c8', edge='#f2eee0', edge_amount=.95, **steel)
    m.of('trim', 'steel', base='#a7a99f', dark='#74766f', light='#c9c8ba', edge='#f4eede', **steel)
    m.of('strap', 'leather', base='#7a5236', dark='#4a3122', light='#9c6e48', edge='#c79c70', detail=1.2)
    m.c['coals'] = M.coals('coals', **m.N)
    rows = np.asarray(rows, float)
    fine = S.spline(rows, 160)[::-1]
    lip, top = rows[-1, 0], rows[0, 0]
    half = lambda z: np.interp(z, fine[:, 0], fine[:, 1])

    def on(x, z, side, out=0.0):
        """Point of its surface at x, in front (1) or behind (-1)."""
        w = half(z)
        return np.stack([x, cy - side * w * (front if side > 0 else back) * np.sqrt(np.clip(1 - (x / w) ** 2, .02, 1)) - side * out, z + 0 * x], -1)
    # The cracks are left out of the sheet before it gets its thickness: for a boolean they are too thin and too crooked, it answered with nothing.
    nu, nv = 420, 190
    g, z = np.linspace(0, TAU, nu, endpoint=False), np.linspace(lip, top, nv)
    rim_ = np.stack([np.sin(g) * np.ones((nv, 1)), -np.cos(g) * np.where(np.cos(g) > 0, front, back) * np.ones((nv, 1))], -1) * half(z)[:, None, None]
    p = np.concatenate([rim_ + (0, cy), np.broadcast_to(z[:, None, None], (nv, nu, 1))], -1)
    gone = np.zeros((nv, nu), bool)
    for side, way in cracks:
        x, h, w = np.array(way, float).T
        rg = S.rng(seed + 2 + side)
        teeth = np.linspace(h[0], h[-1], 24)                             # straight from corner to corner with teeth in it: metal breaks, it does not wave
        mid = np.interp(z, h, x) + np.interp(z, teeth, rg.uniform(-.008, .008, 24))
        wide = np.where(z < h[-1], np.interp(z, h, w) * np.interp(z, teeth, rg.uniform(.75, 1.25, 24)), 0)
        gone |= (np.abs(p[..., 0] - mid[:, None]) < wide[:, None]) & (-np.cos(g) * side < 0)
    f = np.array([(j * nu + i, j * nu + (i + 1) % nu, (j + 1) * nu + (i + 1) % nu, (j + 1) * nu + i) for j in range(nv - 1) for i in range(nu) if not gone[j, i]])
    used, f = np.unique(f, return_inverse=True)
    ob = S.solidify(mg.util.new_obj('bell', p.reshape(-1, 3)[used], f.reshape(-1, 4).tolist()), .020, -1)
    K.remesh(ob, .0058)
    tall = top - lip
    for at, w in ((.062, .0085), (.125, .0060), (.64, .0060), (.70, .0060), (.90, .0065)):      # the rings of the picture
        S.deform(ob, lambda p, n, z=lip + at * tall, w=w: p + n * (np.exp(-((p[:, 2] - z) / w) ** 2) * .0085 * (np.einsum('ij,ij->i', p[:, :2] - (0, cy), n[:, :2]) > 0))[:, None])
    K.dent(ob, 12, (.035, .07), .09, seed)
    K.displace(ob, .0016, 14, 3, seed + 1)
    mg.set_mat(ob, m.bronze_)
    K.remesh(ob, .0058)
    K.finish(ob)
    paint(ob, m.void, lambda p, n: (np.einsum('ij,ij->i', p[:, :2] - (0, cy), n[:, :2]) < 0) & (p[:, 2] < top - .05))      # inside it is black
    a = np.linspace(0, TAU, 72, endpoint=False)
    w = half(lip + .004)
    edge = np.stack([np.sin(a) * w, cy - np.cos(a) * w * np.where(np.cos(a) > 0, front, back), 0 * a + lip + .004], 1)
    edge = S.tube('lip', edge, .0125, seg=10, sub=150, closed=True)
    K.boolean(edge, [S.box('gap', on(np.array([way[0][0]]), np.array([lip]), side)[0], (way[0][2] * 1.9, .16, .08)) for side, way in cracks])
    K.remesh(edge, .0052)
    mg.set_mat(edge, m.lip)
    P.add('bell', [ob, edge], 3500)
    coals = []
    for side, way in cracks:
        x, z, w = np.array(way, float).T

        def behind(U, W, x=x, z=z, w=w, side=side):
            h = z[0] + .012 + (z[-1] - z[0] + .01) * W
            return on(np.interp(h, z, x) + (2 * U - 1) * (np.interp(h, z, w) + .030), h, side, -.026)[..., :]
        s = sheet('coals', behind, 44, 130, .006, m.coals)
        p = co(s)
        lump = noise.fbm(p, 34, 3, seed + 4)
        # hot in the middle and in the gaps between the coals, dull along the broken edge, at the lip and where the crack closes
        up = (p[:, 2] - z[0]) / (z[-1] - z[0])
        off = np.abs(p[:, 0] - np.interp(p[:, 2], z, x)) / np.interp(p[:, 2], z, w)
        across = .78 * (1 - np.clip(off, 0, 1) ** 1.8) + .30 * np.exp(-(off / .20) ** 2)
        along = .74 + .42 * noise.fbm(np.column_stack([0 * up, 0 * up + side, p[:, 2]]), 11, 2, seed + 9)
        ends = (.45 + .55 * smoothstep(-.02, .22, up)) * (.35 + .65 * smoothstep(1.0, .62, up))
        set_attr(s, 'heat', np.clip(glow * across * along * ends * (1.18 - .95 * smoothstep(-.30, .45, lump)) + .10, 0, 1))
        set_co(s, p - np.outer(side * .010 * lump, (0, 1, 0)))
        coals.append(s)
    P.add('embers', coals, 320, texel=1.7)

    z, rx, ry = collar
    ring = loft('gorget', [(z - .058, rx * 1.10, ry * 1.08, ry * 1.08, 0, cy + .006, 2.1), (z - .030, rx * 1.02, ry * 1.02, ry * 1.02, 0, cy + .006, 2.1), (z, rx, ry, ry, 0, cy + .006, 2.1)], 90, 20, caps=False, thick=.013)
    plates(ring, .0052, seed + 6, 4, .003, .0013, 3)
    mg.set_mat(ring, m.plate)
    P.add('gorget', [ring, S.tube('rim', ring_path((0, cy + .006, z), rx, ry, 40), .0095, seg=9, sub=100, closed=True, mat=m.trim)], 620, bone='chest')
    bands = []
    for s in (-1, 1):                                                    # two straps over the crown of the bell, each held by a nail
        x = s * np.array([.52, .56, .60, .62]) * half(top - .22 * tall)
        h = top - tall * np.array([.02, .085, .17, .27])
        q = on(x, h, 1, .010)
        q = np.vstack([[x[0] * .96, cy - ry * .55, z - .018], q])
        bands.append(strap('strap', q, .042, .013, m.strap, up=(0, -1, .5)))
        bands.append(S.nail('nail', q[-1] + (0, -.018, .016), (0, 1, 0), .05, .020, seed=2 + s, mat=m.iron))
    P.add('straps', bands, 420, bone='chest', texel=1.1)
    (c, rad), tiers = shoulders
    shoulder('pauldron_L', (c, rad), tiers, 1, m, seed + 10, (760, 300), P, studs=4)
    shoulder('pauldron_R', (c * (-1, 1, 1), rad), tiers, -1, m, seed + 20, (760, 300), P, studs=4)


def clapper(P, m, at, r=.040, drop=.13):
    """The iron tongue of the bell. Under the middle of the lip, as in the bag, it would swing between his legs: he carries it at his right hip."""
    at = np.asarray(at, float)
    low = at - (0, 0, drop)
    out = [S.chain('chain', [at, at - (0, -.004, drop * .6), low + (0, 0, r * 1.5)], .036, .0078, seed=8, mat=m.iron),
           S.lathe('tongue', [(.001, r * 1.9), (r * .32, r * 1.8), (r * .36, r * 1.1), (r * .95, r * .15), (r * .98, -r * .35), (r * .5, -r * .95), (.001, -r)], 20, .0015, 3, loc=tuple(low), mat=m.iron)]
    P.add('clapper', out, 330)


# --- mask of wax -----------------------------------------------------------------------------------------------------
def wax_mask(P, m, at, size, lean, skin, throat, ribbon, seed=4):
    """The mask of the picture: a pale weeping face, nailed on at the brow, with two ribbons. Adds the parts mask, band, nails and ribbons to P.

    The face is made in the measures of props_items.mask_wax and then laid on the head: at = (y, z) of its middle, size = scale (x, y, z), lean = degrees that
    it looks up, towards the camera. skin: BVHTree of the head, for the band around it. throat: (z, y), what hangs below z stays behind y: there the collars of
    the chests stand. ribbon: the way of the left one, from the nail."""
    m.of('wax_', 'wax', base='#d3c6a0', dark='#a08e68', light='#efe6c8', edge='#fbf5df', edge_amount=.5, dirt='#4b3724', dirt_amount=.8, detail=.6)
    m.of('silk', 'ox', base='#8a2f28', dark='#551c19', light='#a8443a', edge='#cf8069', edge_amount=.6, detail=.6, streaks=.2)
    k, c, s_ = np.asarray(size, float), np.cos(np.radians(lean)), np.sin(np.radians(lean))

    def lay(p):
        q = np.array(p, float)
        q[..., 2] = np.where(q[..., 2] > .2, .2 + (q[..., 2] - .2) * .85, q[..., 2])        # a lower brow than in the bag: seen from above it was a bald head
        q = q * k
        return np.stack([q[..., 0], q[..., 1] * c + q[..., 2] * s_ + at[0], q[..., 2] * c - q[..., 1] * s_ + at[1]], -1)
    b = K.fuse([S.ball('f', (0, .02, .06), (.345, .25, .50), seg=48), S.ball('ch', (0, -.10, -.34), (.17, .15, .16)), S.ball('c1', (.17, -.10, -.08), (.13, .12, .13)), S.ball('c2', (-.17, -.10, -.08), (.13, .12, .13)),
                S.tube('br', [(-.27, -.10, .17), (-.14, -.215, .20), (0, -.225, .17), (.14, -.215, .20), (.27, -.10, .17)], [.04, .056, .048, .056, .04], sub=40), S.tube('no', [(0, -.21, .16), (0, -.275, .02), (0, -.315, -.065)], [.036, .046, .058]),
                S.tube('l1', [(-.10, -.20, -.205), (0, -.248, -.195), (.10, -.20, -.205)], [.014, .032, .014], sub=24), S.tube('l2', [(-.09, -.19, -.25), (0, -.24, -.258), (.09, -.19, -.25)], [.014, .034, .014], sub=24)], .0095, 'mask', 1)
    # the hollows of the eyes and the mouth are larger than in the bag: there they are 10 pixels, here 2
    K.boolean(b, [S.ball('e', (s * .135, -.260, .080), (.092, .095, .062), (0, s * 8, 0)) for s in (-1, 1)] + [S.ball('m', (0, -.27, -.228), (.090, .060, .018)), S.ball('bk', (0, .30, 0), (.6, .22, .8))])
    drips = [(-.24, -.13, -.10), (-.18, -.17, -.26), (.27, -.10, -.02), (.21, -.15, -.20), (.10, -.19, -.38), (-.06, -.20, -.40), (.30, -.04, .25), (-.30, -.05, .14)]
    b = K.fuse([b, S.wax_drips('d', drips, (.14, .27), (.026, .040), 6), S.tube('cry', [(-.14, -.225, .06), (-.155, -.235, -.05), (-.15, -.23, -.17)], [.014, .020, .030]), S.tube('cry', [(.15, -.22, .05), (.165, -.23, -.03)], [.014, .028])], .0085, 'mask', 1, m.wax_)
    K.displace(b, .006, 6, 3, seed)
    S.deform(b, lambda p, n: lay(p))
    low = co(b)[:, 2] < throat[0]
    if low.any():
        back = max(0, throat[1] - co(b)[low, 1].min())
        S.deform(b, lambda p, n: p + np.outer(back * smoothstep(throat[0] + .05, throat[0], p[:, 2]), (0, 1, 0)))
    K.finish(b)
    eye = lambda p: np.minimum(*[np.hypot((p[:, 0] - s * .135 * k[0]) / (.092 * k[0]), (p[:, 2] - lay((0, -.22, .076))[2]) / (.058 * k[2])) for s in (-1, 1)])
    mouth = lambda p: np.hypot(p[:, 0] / (.085 * k[0]), (p[:, 2] - lay((0, -.24, -.228))[2]) / (.026 * k[2]))
    paint(b, m.void, lambda p, n: (np.minimum(eye(p), mouth(p)) < 1) & (p[:, 1] < at[0]))
    P.add('mask', b, 1700, bone='head', texel=1.5)
    pin = lay((.285, -.155, .33))
    a = np.linspace(0, TAU, 48, endpoint=False)
    ring = np.stack([np.sin(a) * .4, -np.cos(a) * .4, pin[2] - .012 - .022 * (1 - np.cos(a)) / 2], 1)
    ring = np.array([on_surface(skin, q, (-q[0], -q[1], 0)) for q in ring])
    ring += np.column_stack([np.sin(a), -np.cos(a), 0 * a]) * (.006 - .034 * smoothstep(.45, .75, np.cos(a)))[:, None]      # in front it goes under the mask
    P.add('band', strap('band', ring, .036, .011, m.silk, closed=True), 200, bone='head')
    P.add('nails', [S.nail('nail', lay((s * .285, -.155, .33)), (-s * .45, 1, -.1), .05, .026, seed=seed + s, mat=m.iron) for s in (-1, 1)], 160, bone='head')
    out = []
    for s in (-1, 1):
        way = S.spline((pin + np.asarray(ribbon, float)) * (s, 1, 1) + np.array([(0, 0, .006 * s * j) for j in range(len(ribbon))]), 60)
        along = unit(np.gradient(way, axis=0))

        def fly(U, W, way=way, along=along, s=s):
            """Upright at the nail, flat at its end, so that the camera above sees its whole width; cut in a swallow's tail."""
            j = np.clip(W * (1 - .16 * (1 - np.abs(2 * U - 1))), 0, 1) * (len(way) - 1)
            p, t = (np.stack([np.interp(j, np.arange(len(way)), q[:, a]) for a in range(3)], -1) for q in (way, along))
            turn_ = smoothstep(0, .45, W)[..., None]
            wide = np.array([0, 0, 1.0]) * (1 - turn_) + np.array([-.2 * s, 1.0, .25]) * turn_
            wide = unit(wide - (wide * t).sum(-1, keepdims=True) * t)
            nrm = np.cross(wide, t)
            half = .020 + .012 * smoothstep(0, .5, W)
            return p + wide * ((2 * U - 1) * half)[..., None] + nrm * (.010 * np.sin(W * 11 + s) * smoothstep(.1, .5, W) + .004 * np.cos((2 * U - 1) * 2.2))[..., None]
        ob = sheet('ribbon', fly, 16, 90, .009, m.silk)
        K.remesh(ob, .0032)
        K.displace(ob, .0022, 16, 3, seed + 7 + s, 'ridged')
        K.finish(ob)
        out.append(ob)
    P.add('ribbons', out, 560, bone='head', texel=1.0)


# --- sallet ----------------------------------------------------------------------------------------------------------
def sallet(P, m, at, rx, ry, tail, neck, low=-.145, seed=6):
    """Helm of bright steel with a high comb, a dark visor and a tail that flares over the nape: an almond with a line along it, where the great helm is a
    round lid with a cross and the coif a ball. Adds the parts skull, visor, neck and bronze to P.

    at: (y, z) of the middle at the height of the eyes. rx, ry: half axes of the skull there. tail: how far it stands out (beside him, behind) and how deep
    its edge lies below the eyes (beside him, behind). neck: rows for loft of the dark cloth inside. low: lower end of the visor, from the eyes."""
    cy, z0 = at
    m.of('skull', 'steel', base='#a3a7a5', dark='#6f7576', light='#c9ccc6', edge='#f6f0e2', edge_amount=.9, metal=.60, rough=.40, detail=.5, patina='#6a4a34', patina_amount=.14, scratches=.3)
    m.of('comb', 'steel', base='#c3c4bb', dark='#8d8f89', light='#dcdbd0', edge='#fbf5e6', metal=.60, rough=.38, detail=.4)
    m.of('visor', 'steel_dk', base='#3e444a', dark='#24282c', light='#596168', edge='#b4b3a8', edge_amount=.85, metal=.60, rough=.44, detail=.5)
    m.of('cowl', 'wool', base='#231c1a', dark='#141010', light='#332a27', edge='#4b3e38', edge_amount=.4, detail=.5)
    skull = loft('skull', [(z0 + z, rx * a, ry * f, ry * b, 0, cy, 2.15) for z, a, f, b in ((-.055, 1.0, 1.0, 1.0), (.000, 1.01, 1.01, 1.01), (.045, .97, .97, .97), (.085, .82, .84, .85), (.113, .56, .60, .62), (.128, .20, .24, .24), (.130, .03, .03, .03))], 96, 70)
    ridge = lambda g, w=.30: np.exp(-((np.abs(g) - np.pi) / w) ** 2)    # along the middle of the nape

    def flare(U, W):
        g = np.radians(70) + np.radians(220) * U
        t = np.radians(70) + np.radians(220) * .5 - g                    # 0 behind him
        back = smoothstep(-.1, 1, np.cos(t))
        ext, deep = (tail[i] + (tail[i + 1] - tail[i]) * back for i in (0, 2))
        end = smoothstep(0, .10, np.minimum(U, 1 - U))                   # it grows out of the skull behind the visor
        r = .003 + (ext * W ** 1.7 + .010 * np.exp(-(t / .10) ** 2) * W) * (.25 + .75 * end)
        return np.stack([np.sin(g) * (rx + r), cy - np.cos(g) * (ry + r), z0 - .012 - (deep - .012) * W * (.55 + .45 * end)], -1)
    fl = sheet('tail', flare, 110, 26, .012)
    t = np.linspace(0, 1, 70)
    edge = S.tube('edge', flare(t, np.ones(70) * .985), .0078, seg=8, sub=130)
    body = K.fuse([skull, fl], .0046, 'skull', 1, m.skull)
    plates(body, .0044, seed, 7, .0025, .0012, 4)
    comb = [(0, cy - ry * 1.00, z0 + .035), (0, cy - ry * .88, z0 + .085), (0, cy - ry * .45, z0 + .140), (0, cy + ry * .05, z0 + .158), (0, cy + ry * .55, z0 + .138), (0, cy + ry * .96, z0 + .070), (0, cy + ry * 1.04, z0 + .010)]
    cr = S.tube('comb', comb, [(.010, .012), (.0125, .022), (.0135, .031), (.0135, .034), (.0130, .030), (.011, .020), (.008, .010)], sub=80, up=(1, 0, 0), section=np.array([(1, 0), (.62, .62), (0, 1), (-.62, .62), (-1, 0), (-.62, -.62), (0, -1), (.62, -.62)]))
    bright = K.fuse([cr, edge], .0042, 'comb', 1, m.comb)
    K.displace(bright, .0015, 18, 3, seed + 3)
    K.finish(body)
    dark_ = lambda p, n: (n[:, 2] < -.2) & (p[:, 2] < z0 - .02)           # the underside of the tail
    paint(body, m.cowl, dark_)
    P.add('skull', [body, bright], 1470, bone='head')

    rows = np.array([(low, .46, .96), (low * .62, .84, 1.07), (low * .25, 1.05, 1.24), (.006, 1.09, 1.14), (.034, 1.08, 1.05)])      # height, half axes as a share of the skull's

    def front(U, W):
        g = np.radians(-100 + 200 * U)
        q = S.spline(rows, 60)
        z = low + (.034 - low) * W
        a, f = (np.interp(z, q[:, 0], q[:, i]) for i in (1, 2))
        beak = .012 * np.exp(-(g / .16) ** 2) * smoothstep(.02, -.03, z) * smoothstep(-.10, -.06, z)
        side = np.clip(np.abs(np.sin(g)), 0, 1)
        return np.stack([np.sin(g) * (rx * a), cy - np.cos(g) * (ry * f + beak), z0 + z + .030 * side ** 3 * smoothstep(-.03, low, z)], -1)
    v = sheet('visor', front, 120, 60, .0125, m.visor)
    K.remesh(v, .0042)
    K.boolean(v, [S.box('eye', (s * rx * .50, cy - ry * 1.05, z0 - .012), (rx * .82, .14, .020), (0, -s * 5, s * 20)) for s in (-1, 1)]
              + [S.box('breath', (s * x * rx, cy - ry * 1.0, z0 - .078 + .010 * i), (.0105, .16, .050 - .008 * i), (0, s * 6, 0)) for s in (-1, 1) for i, x in enumerate((.20, .42))])
    K.remesh(v, .0042)
    K.smooth(v, 1)
    K.dent(v, 5, (.02, .045), .08, seed + 5)
    K.finish(v)
    brow = S.tube('brow', front(t, np.ones(70) * .97), .0062, seg=8, sub=110, mat=m.comb)
    P.add('visor', [v, brow], 830, bone='head')
    c = loft('neck', neck, 60, 40, mat=m.cowl)
    K.remesh(c, .0050)
    K.displace(c, .0045, 9, 2, seed + 7, 'ridged', stretch=(.5, .5, 1.5))
    K.finish(c)
    paint(c, m.void, lambda p, n: (p[:, 2] > z0 - .12) & (p[:, 1] < cy))
    P.add('neck', c, 330, bone='head', texel=.7)
    a = np.radians(np.array([-52, -27, 0, 27, 52, 128, 155, 180, 205, 232]))
    o = np.column_stack([np.sin(a), -np.cos(a), 0 * a])
    stud = [rivets('rivet', o * (rx * 1.015, ry * 1.02, 0) + (0, cy, z0 + .046), o, .0105, m.bronze)]
    stud += [S.lathe('pivot', [(.027, 0), (.025, .011), (.010, .020), (.001, .021)], 18, loc=(s * rx * 1.10, cy - .004, z0 + .012), rot=(0, s * 90, 0), mat=m.bronze) for s in (-1, 1)]
    P.add('bronze', stud, 550, bone='head', texel=1.1)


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


# Folds are placed by hand: wide quiet panels (0.12 to 0.20 m, 9 to 20 pixels) between a few deep valleys. Evenly spaced ones look like a pleated
# skirt or a pillar. Place under the fur and at the hem (-1 his right edge .. 1 his left), depth and half width in metres, where on the way it begins,
# and to which side the cloth laps over the valley: stiff cloth is pressed into pleats, only soft cloth hangs in even waves.
# Four are deep and make the large shapes, the others are creases in the panels between them: eight equal ones look like fingers.
FOLDS = ((-.83, -.81, .022, .017, .30, 1), (-.55, -.61, .058, .023, .14, 1), (-.35, -.42, .020, .014, .46, -1), (-.13, -.23, .072, .025, .04, 1), (.07, .02, .022, .015, .40, 1),
         (.27, .29, .074, .026, .00, -1), (.50, .47, .020, .014, .52, 1), (.62, .69, .056, .023, .16, -1), (.85, .88, .020, .017, .32, -1))
# Slits up from the hem, in the bottom of a valley: number of the fold, share of the length, half width at the hem in metres. As in the bag, one of them
# is long and stands open: dark coat behind it, ten pixels wide.
SLITS = ((1, .20, .030), (3, .36, .056), (7, .26, .038))
# Icicles on the hem: place, length
DRIPS = ((-.88, .06), (-.74, .09), (-.47, .07), (-.33, .10), (-.05, .07), (.10, .10), (.20, .06), (.42, .09), (.57, .07), (.80, .10), (.92, .06))


def _spread(a, n, axis):
    """Highest value within n places along an axis, then soft: a push that begins before the thing that pushes."""
    b = np.max([np.roll(a, k, axis) for k in range(-n, n + 1)], 0)
    for _ in range(3):
        b = np.mean([np.roll(b, k, axis) for k in range(-n, n + 1)], 0)
    return b


def _whole(ob, on, least=.03):
    """A yes or no per vertex without its islands: a patch with less than this share of all vertices takes the answer around it."""
    i, j = mg.util.edges(ob).T
    same = on[i] == on[j]
    i, j, label = i[same], j[same], np.arange(len(on))
    while True:
        low = label.copy()
        np.minimum.at(low, i, label[j])
        np.minimum.at(low, j, label[i])
        low = low[low]
        if (low == label).all():
            return np.where(np.bincount(label, minlength=len(on))[label] < least * len(on), ~on, on)
        label = low


def cloak(b, m, table, over, gap=(.020, .034), train=.055, fur=1.42, rime=.285, folds=FOLDS, slits=SLITS, drips=DRIPS, nu=330, nv=180):
    """Heavy frozen cloth that hangs from a collar of fur in wide panels, bent once and stiff since: (object, the places on its hem for icicles).

    table: rows from the fur down to the hem: height, half width, depth behind him, squareness of the cross-section (2 = ellipse), and how far it reaches
    forward on each side, in degrees from the back. over: parts of his that it lies outside of, by gap[0] above and gap[0] + gap[1] at the hem.
    train: how much longer it is behind. fur: height below which the cloth is bent and frosted, rime: below which the crust grew. m: cloak, lining and rime."""
    rows = []
    for z, rx, ry, k, reach in S.spline(table, nv):                      # every row evenly divided, or the square corners would take all the points
        a = np.radians(np.linspace(-reach, reach, 721))
        e = 2 / k
        q = np.column_stack([rx * np.sign(np.sin(a)) * np.abs(np.sin(a)) ** e, ry * np.sign(np.cos(a)) * np.abs(np.cos(a)) ** e])
        w = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(q, axis=0), axis=1))])
        t = np.linspace(0, w[-1], nu)
        rows.append(np.column_stack([np.interp(t, w, q[:, 0]), np.interp(t, w, q[:, 1]), np.full(nu, z), np.full(nu, w[-1] / 2)]))
    G = np.stack(rows)
    s, v = np.linspace(-1, 1, nu), np.linspace(0, 1, nv)
    line = lambda x, f, seed: noise.fbm(np.column_stack([x * f, 0 * x + seed * .37, 0 * x]), 1.0, 2, seed)
    # the hem: broad tongues, torn between them
    hem = 1 - .060 * noise.fbm(np.column_stack([s * 2.0, 0 * s, 0 * s]), 2.2, 2, 21, kind='billow') - .022 * noise.fbm(np.column_stack([s * 2.0, 0 * s, 0 * s]), 11, 2, 22, kind='billow')
    V = v[:, None] * hem[None]                                           # share of the way, one per point
    j = V * (nv - 1)
    i0 = np.clip(np.floor(j).astype(int), 0, nv - 2)
    f = (j - i0)[..., None]
    P4 = G[i0, np.arange(nu)[None]] * (1 - f) + G[i0 + 1, np.arange(nu)[None]] * f
    P, arc = P4[..., :3], P4[..., 3]
    d = np.stack([np.gradient(P[..., 1], axis=1), -np.gradient(P[..., 0], axis=1), 0 * arc], -1)
    d = unit(d) * -1.0                                                   # outwards, level
    x, gone = np.zeros_like(V), np.zeros(V.shape, bool)
    for i, (s0, s1, deep, w, start, lap) in enumerate(folds):
        at = s0 + (s1 - s0) * V + .030 * line(V.ravel(), 1.7, 40 + i).reshape(V.shape) * smoothstep(.1, .5, V)
        away = (s[None] - at) * lap * arc / (w * (1 + .8 * V))           # in half widths of the valley, so it is as wide on the shoulders as at the hem
        far = deep * smoothstep(start - .02, start + .34, V) * (.45 + .55 * V)
        x += far * (.30 * np.exp(-((away - 1.9) / np.where(away < 1.9, .75, 2.6)) ** 2) - np.exp(-np.abs(away) ** np.where(away < 0, 1.25, 1.7)))      # one lip that runs out into the panel: with a crest on both sides the panels turn into roots
        for k, long, wide in slits:
            if k == i:                                                   # cut out, not drawn up: a hem pulled up into a point takes the folds beside it along
                gone |= np.abs(s[None] - at) * arc < wide * np.clip((V - 1 + long) / long, 0, 1) ** .8
    x += .016 * smoothstep(0, .35, V) * noise.fbm(np.stack([(s[None] + .10 * V) * 4.2, V * .8, 0 * V], -1).reshape(-1, 3), 1.0, 2, 27).reshape(V.shape)
    edge = smoothstep(1, .95, np.abs(s))[None]                           # the free edge is a rolled seam, not the middle of a fold
    x = x * edge + (1 - edge) * .008
    P = P + d * x[..., None]
    P[..., 2] -= train * np.exp(-(s[None] / .42) ** 2) * V ** 4           # the train of his own coat stays under it
    # outside of his own coat, by a push that is wider than the bump it comes from, so that the folds stay folds
    push = np.linalg.norm(b.clear(P, over, gap[0] + gap[1] * smoothstep(.45, 1, V)) - P, axis=-1)
    P = P + d * (_spread(_spread(push, 5, 0), 6, 1))[..., None]
    f = np.array([(j * nu + i, j * nu + i + 1, (j + 1) * nu + i + 1, (j + 1) * nu + i) for j in range(nv - 1) for i in range(nu - 1) if not gone[j, i]])
    used, f = np.unique(f, return_inverse=True)
    sheet, out = P.reshape(-1, 3)[used], d.reshape(-1, 3)[used]
    ob = S.solidify(mg.util.new_obj('cloak', sheet, f.reshape(-1, 4).tolist(), m.cloak), .026, 0)      # at 0.018 the two faces of the reduced mesh cross in the folds, and the lining shows as black spots
    # Which face a vertex belongs to is asked of the double sheet, whose first half is one face and whose second is the other. Normals do not tell it:
    # the wall of a fold and the underside of the rime look inwards too.
    p = co(ob)
    n = len(sheet)
    assert len(p) == 2 * n
    first = ((p[:n] - sheet) * out).sum() > 0                            # the first half is the outer face
    kd = KDTree(2 * n)
    for i, c in enumerate(p):
        kd.insert(c, i)
    kd.balance()
    K.remesh(ob, .0070)
    inner = np.array([(kd.find(c)[1] < n) != first for c in co(ob)], float)
    inner = _whole(ob, mg.util.smooth_field(ob, inner, 36) > .5)         # on the sharpest lips and beside the slits the two faces cross
    K.smooth(ob, 4)                                                      # the steps of the voxels: ripples in the normal map that only cost bytes
    low = lambda p, n: smoothstep(fur, fur - .37, p[:, 2])
    K.displace(ob, .014, 2.4, 2, 26, vector=True, mask=low)              # takes the drawn look off the folds
    K.displace(ob, .0105, 4.6, 2, 28, 'ridged', stretch=(1, 1, 1.4), mask=low)   # sharp breaks where the stiff cloth was bent
    inside = np.array([np.mean(inner[list(f.vertices)]) > .5 for f in ob.data.polygons])
    # rime grew up from the hem in tongues, thick enough to have an edge of its own
    crust = lambda p: p[:, 2] + .22 * noise.fbm(p, 3.0, 3, 28) + .16 * noise.fbm(p * (1, 1, .16), 13, 3, 29)
    p, n = co(ob), normals(ob)
    thick = smoothstep(rime + .015, rime - .015, crust(p)) * ~inner
    set_co(ob, p + n * (thick * (.0045 + .0070 * np.clip(noise.fbm(p, 17, 3, 36, kind='ridged'), 0, 1)))[:, None])
    paint(ob, m.lining, lambda p, n: inside)
    paint(ob, m.rime, lambda p, n: (crust(p) < rime) & (~inside | (crust(p) < rime - .125)))
    K.finish(ob)
    # Frost flowers on the open cloth, the marbling of the icon in patches of a hand's breadth. They share the attribute of the worn edges.
    p = co(ob)
    bloom = smoothstep(.02, .36, noise.fbm(p * (1, 1, .60), 4.6, 5, 35)) * smoothstep(fur + .08, fur - .27, p[:, 2])
    set_attr(ob, 'mg_edge', np.clip(.55 * get_attr(ob, 'mg_edge') + .46 * bloom, 0, 1))
    c = P[-1, [int(round((k + 1) / 2 * (nu - 1))) for k, _ in drips]]     # the hem as it came out of all this, for the icicles
    ends = []
    for e in c:
        near = p[np.hypot(p[:, 0] - e[0], p[:, 1] - e[1]) < .035]
        if len(near):                                                    # the middle of the thickness: rooted on the outer face they stand on the cloth when it flies
            low = near[:, 2].min()
            e = np.array([*near[near[:, 2] < low + .025][:, :2].mean(0), low])
        ends.append(e)
    return ob, np.array(ends)


# Fur in clumps, from the neck outwards: place around the roll (degrees, 0 outside, 90 on top), clumps, locks in each, length, half width, how far
# they stand off. On top the locks lie flat and are only a grain in the roll; the ragged edge below is what makes the outline. Single flat blades in
# rows look like the leaves of an artichoke, and so does a clump whose locks all end in one point: they part again at the tips.
ROWS = ((135, 15, 4, .080, .0115, .00), (102, 17, 5, .090, .0120, .02), (70, 19, 5, .105, .0125, .04), (38, 21, 6, .125, .0125, .12), (8, 23, 6, .150, .0125, .14), (-24, 22, 5, .165, .0120, .02))


def fur(b, m, mid=(.204, .174, .012, 1.508), roll=.076, lies=('sleeve_L', 'sleeve_R', 'bodice'), dip=.030, nape=0.0, rise=.020, size=1.0, voxel=.0046, seed=31):
    """Ring of matted, frozen fur on the shoulders. mid: half axes of its middle line, how far back that lies, and its height, beside him higher by `rise`, in
    front lower by `dip`, for the clasp, behind him by `nape`; roll: its thickness; lies: what the locks lie on, for b.clear; size: of the locks."""
    rx, ry, back, high = mid
    r = S.rng(seed)
    a = np.linspace(0, TAU, 48, endpoint=False)                          # 0 in front, on towards his left
    front = np.exp(-((a + np.pi) % TAU - np.pi) ** 2 / .62 ** 2)
    side = np.sin(a) ** 2
    mid = np.stack([np.sin(a) * rx, back - np.cos(a) * ry, high + rise * side - dip * front - nape * smoothstep(.2, .9, -np.cos(a))], 1)      # on top of the shoulders, dips to the clasp
    thick = roll - .016 * front + .006 * noise.fbm(np.column_stack([np.sin(a) * 2, np.cos(a) * 2, 0 * a]), 1.0, 2, 32)
    out = np.stack([np.sin(a), -np.cos(a), 0 * a], 1)
    q = np.column_stack([mid, thick, out])
    q = np.stack([np.interp(np.linspace(0, 48, 481)[:-1], np.arange(49), np.append(c, c[0])) for c in q.T], 1)
    ring = lambda u: q[int(np.floor(u * 480)) % 480]
    up = np.array([0, 0, 1.0])
    objs = [S.tube('roll', mid, thick * .90, seg=18, sub=96, closed=True)]
    line, tone = [], []

    def ground(u, t):
        """Point on the roll with its outward direction and the way down along it."""
        c = ring(u)
        o = unit(c[4:7])
        n = o * np.cos(t) + up * np.sin(t)
        return c[:3] + n * c[3] * .92, n, o * np.sin(t) - up * np.cos(t), np.cross(up, o)

    for k, (t, n, locks, L, w, lift) in enumerate(ROWS):
        L, w = L * size, w * size
        for i in range(n):
            u = (i + .5 * (k % 2) + r.uniform(-.33, .33)) / n
            t0 = np.radians(t + r.normal(0, 9))
            p, nrm, down, along = ground(u, t0)
            lean = .60 * noise.fbm(np.array([[np.sin(u * TAU) * 1.4, np.cos(u * TAU) * 1.4, k * .30]]), 1.0, 2, 33)[0] + r.normal(0, .22)   # neighbours lie the same way: matted
            tip = p + unit(down + nrm * lift + along * lean) * L * r.uniform(.72, 1.30)      # where the clump sticks together
            tip[2] -= .015
            own = r.uniform(-.16, .16)
            u1 = (u + .5) % 1 - .5
            if k > 3 and abs(u1) < .060:                                 # the clasp lies on the fur, not under it
                tip = p + (tip - p) * .75
            for l in range(locks):
                g = (l - (locks - 1) / 2) / locks                        # -.5 .. .5 across the clump
                p0, n0, d0, _ = ground(u + (g * .066 + r.normal(0, .004)) / 1.25, t0 + r.uniform(-.10, .16))
                end = p0 + (tip + along * g * .062 - p0) * r.uniform(.55, 1.12) + r.normal(0, .007, 3)
                pts = np.array([p0 - d0 * .020 - n0 * .004, p0 + (end - p0) * .38 + n0 * .010, p0 + (end - p0) * .74 + n0 * .006 - along * g * .010, end])
                if k > 2:                                                # lies on the sleeves instead of being cut by them
                    pts[1:] = b.clear(pts[1:], lies, .014)
                wd = w * r.uniform(.8, 1.25)
                objs.append(S.tube('lock', pts, [(wd * .9, wd * .62), (wd, wd * .72), (wd * .66, wd * .55), (.0024, .0022)], seg=8, sub=10, up=n0))
                e = S.spline(pts, 10)
                line.append(np.column_stack([e, np.linspace(0, 1, 10), np.full(10, len(tone)), np.tile(unit(np.cross(end - p0, n0)), (10, 1)), np.full(10, t)]))
                tone.append(own + r.uniform(-.20, .20))
    ob = K.fuse(objs, voxel, 'fur', 1, m.fur)
    line, tone = np.concatenate(line), np.array(tone)
    kd = KDTree(len(line))
    for i, e in enumerate(line):
        kd.insert(e[:3], i)
    kd.balance()
    p = co(ob)
    at = line[[kd.find(v)[1] for v in p]]
    across = np.einsum('ij,ij->i', p - at[:, :3], at[:, 5:8])
    hair = noise.fbm(np.column_stack([across * 80 + at[:, 4] * 7.3, at[:, 3] * 1.3, at[:, 4]]), 1.0, 2, 34, kind='ridged')      # strands of about 1 cm along each lock
    set_co(ob, p + normals(ob) * ((hair - .4) * .0034)[:, None])
    K.finish(ob)
    # Light tips, dark roots, and clumps of different age: at five pixels a lock this gradient is what the eye calls fur. Towards the neck it stays dark,
    # so that the crown stands in front of a shadow.
    way, own, t = at[:, 3], tone[at[:, 4].astype(int)], at[:, 8]
    neck = smoothstep(75, 135, t)
    set_attr(ob, 'mg_edge', np.clip(smoothstep(.25, 1.0, way + own) * (.50 + .50 * hair) * (1 - .65 * neck) + .25 * get_attr(ob, 'mg_edge'), 0, 1))
    set_attr(ob, 'mg_cav', np.clip(.50 * smoothstep(.50, .05, way + own) + .25 * (1 - hair) + .38 * neck + .5 * get_attr(ob, 'mg_cav'), 0, 1))
    return ob


def brooch(at, f, r, m):
    """The clasp of the bag with its nail through the ring. clasp() stands the nail off, which from behind is a white block beside his head."""
    side = np.array([1.0, 0, 0])
    up = np.cross(side, f) * np.sign(np.cross(side, f)[2])
    d = unit(-side - .42 * up)
    ring = S.lathe('clasp', [(r, 0), (r * .95, r * .32), (r * .63, r * .48), (r * .53, r * .32), (.001, r * .10)], 28, rot=(90 - np.degrees(np.arcsin(f[2])), 0, 0), loc=at, mat=m.silver)
    return [ring, S.nail('pin', at + f * r * .52 - d * r * 1.55, d, r * 3.0, r * .36, seed=4, mat=m.silver)]


def icicles(name, points, lengths, m, r=.017):
    """Icicles hanging from points; six-sided, so that they catch the light in one plane."""
    a = np.arange(6) * np.pi / 3 + .3
    six = np.column_stack([np.cos(a), np.sin(a)])
    out = [S.tube(name, [p + (0, 0, .015), p + (0, -.004, -L * .5), p + (.004, -.004, -L)], [k, k * .66, .0015], sub=8, section=six, twist=20, mat=m.ice)
           for p, L in zip(np.asarray(points, float), lengths) for k in [min(r, L * .16 + .006)]]
    return mg.util.join(out, name)


def pale(tone, k):
    """'#rrggbb', k times as light."""
    return '#' + ''.join(f'{min(255, round(int(tone[i:i + 2], 16) * k)):02x}' for i in (1, 3, 5))


def frost_mats(m, grime_z=(.12, .60), up=1.0, fur=1.0):
    """cloak, lining, rime, fur and silver of a mantle of frost in m. grime_z: where the rime grows up from the hem. up, fur: cloth and fur lighter by this."""
    # The wool of the icon, one step lighter: under the light of the crypt it has to part from his coat (#2e373e). Large quiet patches instead of
    # the marbling of the icon, which at this size is noise.
    cloth = dict(base=pale('#45606f', up), dark=pale('#314652', up), light=pale('#60808f', up), edge='#a3bac3', edge_amount=.46, tint='#394f5c', tint_amount=.35, var=.75, dirt='#121b21', dirt_amount=.75,
                 detail=.5, macro=3.2, pattern_scale=1.6, pattern_dark=.10, streaks=.26, streak_scale=9, bump=.10)
    dyed(m, 'cloak', 'frostwool', **{**cloth, 'grime': '#829ca7', 'grime_amount': .62, 'grime_z': grime_z})
    dyed(m, 'lining', 'frostwool', **{**cloth, 'base': '#2c3d47', 'dark': '#202e36', 'light': '#3b515d', 'edge_amount': .2})
    dyed(m, 'rime', 'frostwool', base='#9db3bd', dark='#728a96', light='#c3d5dc', edge='#dfecf1', edge_amount=.55, tint='#86a0ad', tint_amount=.3, dirt='#33454f', dirt_amount=.55, detail=.5, macro=5, pattern_dark=.06, streaks=.12, bump=.12)
    # Greyer than in the bag: the fires of the crypt turn the cream of the icon into the brown of a lion.
    dyed(m, 'fur', 'fur', base=pale('#93928d', fur), dark=pale('#64635f', fur), light=pale('#b0afa9', fur), tint='#84827c', edge='#dedcd5', edge_amount=.85, edge_lo=.18, edge_hi=.95, dirt='#2a2a2a', dirt_amount=.85, detail=.5, macro=7, tint_amount=.3, streaks=0, bump=.12)
    dyed(m, 'silver', 'silver', base='#9da7ad', dark='#5e686e', light='#c6ced1', edge='#f1f5f4', metal=.55)


def frost_trim(P, cl, hem, fr, m, k=1.0, up=0.0, drips=DRIPS):
    """Ice, clasp and chain of a mantle, from its cloak, the ends of its hem and its fur: parts ice, drips and clasp. k, up: how much wider and how much
    higher than the Rimebinder his shoulders are."""
    # Eight icicles in front as in the bag, four on each side of the clasp, and one group behind, where the player sees him. They hang from the ends of the
    # locks: under the fur, as in the bag, the camera never sees them. Behind they follow the cloth, which gets wider on the way down; groups at the
    # sides, tried first, float, because the fur is shorter on the shoulders.
    front = [(-.225, .130), (-.190, .225), (-.150, .100), (-.112, .150), (.118, .095), (.156, .170), (.194, .250), (.230, .120)]
    at = [(x * k, (-.250 * np.sqrt(max(.05, 1 - (x / .32) ** 2)) - .012) * k, 1.395 + up) for x, _ in front]
    ice = [icicles('ice', at, [n for _, n in front], m, .023)]
    six = np.column_stack([np.cos(np.arange(6) * np.pi / 3 + .3), np.sin(np.arange(6) * np.pi / 3 + .3)])
    c, f = co(cl), co(fr)
    f = f[f[:, 1] > 0]
    for a, L in ((-22, .12), (-14, .21), (-1, .31), (6, .13), (19, .24)):
        o = np.array([np.sin(np.radians(a)), np.cos(np.radians(a))])
        way = lambda q, z, dz: (q[:, :2] @ o)[(np.abs(q[:, 0] * o[1] - q[:, 1] * o[0]) < .022) & (np.abs(q[:, 2] - z) < dz)].max(initial=.20)
        z = f[np.abs(f[:, 0] * o[1] - f[:, 1] * o[0]) < .022][:, 2].min() + .040
        top, end = max(way(c, z, .02), way(f, z, .02) - .020) + .008, way(c, z - L, .02) + .018
        w = min(.027, L * .075 + .0065)
        ice.append(S.tube('ice', [(*(o * (top - .035)), z + .060), (*(o * top), z), (*(o * max(top, (top + end) / 2)), z - L * .5), (*(o * max(top, end)), z - L)], [w, w, w * .66, .0015], sub=8, section=six, mat=m.ice))
    P.add('ice', ice, 230, texel=1.2)
    P.add('drips', icicles('drips', hem + (0, 0, .004), [min(n, z - .02) for (_, n), z in zip(drips, hem[:, 2])], m, .015), 140)
    # Clasp and chain lie on the fur, move with it and end in it. Hanging free below it, as in the bag, they let small pieces of his coat show between
    # the links, and from the camera above they are in its shadow. Links of 0.045: those of the bag, taken over at its scale, are a grey line.
    c = np.array([0, -.292 * k, 1.448 + up])
    on = lambda a, r, z: (np.sin(np.radians(a)) * r * k, -np.cos(np.radians(a)) * r * k, z + up)
    P.add('clasp', [*brooch(c, unit(np.array([0, -1, .8])), .060, m), *(S.chain('chain', [c + (s * .040, .004, -.010), on(s * 20, .292, 1.402), on(s * 36, .292, 1.402), on(s * 50, .282, 1.440), on(s * 60, .240, 1.480)], .045, .0088, seed=4 + s, mat=m.silver) for s in (-1, 1))], 760, texel=1.2)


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

# --- cloth ------------------------------------------------------------------------------------------------------------
turn = lambda a: (a + np.pi) % TAU - np.pi                               # an angle as -pi .. pi; 0 in front, + to his left


def grid(name, P, thick, mat=None, closed=True):
    """Rows of points (rows, columns, 3) as a closed double sheet; the given points are its outside."""
    nv, nu = P.shape[:2]
    f = [(j * nu + i, j * nu + (i + 1) % nu, (j + 1) * nu + (i + 1) % nu, (j + 1) * nu + i) for j in range(nv - 1) for i in range(nu if closed else nu - 1)]
    return S.solidify(S._fix(mg.util.new_obj(name, P.reshape(-1, 3), f, mat)), thick, -1)


def ragged(a, seed, coarse, fine):
    """Torn edge: one length per angle, 0 .. coarse + fine."""
    ring = np.stack([np.cos(a), np.sin(a), 0 * a], 1) * .5
    return coarse * noise.fbm(ring, 5, 2, seed, kind='billow') + fine * noise.fbm(ring, 20, 2, seed + 1, kind='billow')


def notches(a, cuts):
    """Slits up from a hem: (angle, height, half width as an angle)."""
    h = np.zeros(len(a))
    for at, deep, w in cuts:
        h = np.maximum(h, deep * np.clip(1 - np.abs(turn(a - at)) / w, 0, 1) ** .6)
    return h


def skirt(a, z, table, inwards=0.0, top=1.02, deep=1.0, bells=.86):
    """Points of a skirt for a grid of angles and heights: heavy folds that begin under the belt (`top`); round crests, narrow valleys.
    table: rows of height, half width, depth in front, depth behind, from the belt down. bells: the angle at which his bells hang."""
    q = S.spline(table, 80)[::-1]
    rx, rf, rb = (np.interp(z, q[:, 0], q[:, i]) for i in (1, 2, 3))
    c, s = np.cos(a), np.sin(a)                                          # c > 0 is his front
    e = 2 / 2.25
    way = np.clip((top - z) / .42, 0, 1.2)
    warp = .42 * np.sin(2 * a + 1.1) + .28 * np.sin(3 * a + 4.0) + .30 * way * np.sin(a * 1.0 + 2.2)
    pipe = lambda t: np.abs(np.cos(t / 2)) ** .8
    each = 1 + .60 * np.sin(4 * a + .6) * np.sin(1.0 * a + 2.0)          # no two folds are equally deep
    fold = (pipe(9 * a + 3.0 * warp) - .64) * .060 * each * smoothstep(0, 1, way) + (pipe(19 * a - 3.0 * warp + 1.0) - .64) * .014 * smoothstep(.0, .5, way)
    P = np.stack([rx * np.sign(s) * np.abs(s) ** e, -np.where(c > 0, rf, rb) * np.sign(c) * np.abs(c) ** e, z], -1)
    n = unit(np.stack([s / rx, -c / np.where(c > 0, rf, rb), 0 * z + .15], -1) * (1, 1, 1))
    # his bells hang in front of the left hip: the mail is drawn in behind them, or they would be buried in it
    in_ = .015 * np.exp(-(turn(a - bells) / .34) ** 2) * smoothstep(top - .30, top - .16, z) * smoothstep(top + .06, top - .04, z)
    return P + n * (fold * deep - inwards - in_)[..., None]


def sleeve(b, s, m, name, start, end, thick, r=0.0, seed=1, cuts=(), rag=(.02, .012), nu=150, nv=84, k=1.0):
    """Wide sleeve from the share `start` of the way shoulder - elbow to `end`; it droops on the side that is below. k: its size, 1 over the
    steel of the Penitent."""
    q = S.spline(arm_path(b, s, 1.2), 200)
    d = unit(np.gradient(q, axis=0))
    way = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(q, axis=0), axis=1))])
    t0, t1 = (np.linalg.norm(q - b.J(f'upperarm_{s}', f), axis=1).argmin() for f in (0, 1))
    mm = 1 if s == 'L' else -1
    a = np.linspace(0, TAU, nu, endpoint=False)                          # 0 below, on towards the front
    at = lambda f: way[t0] + (way[t1] - way[t0]) * f
    v = np.linspace(0, 1, nv)[:, None]
    lift = ragged(a, seed, *rag) + notches(a, cuts)
    w = at(start) + (at(end) - lift[None] - at(start)) * v               # metres along the path
    f = (w - way[t0]) / (way[t1] - way[t0])
    C, D = (np.stack([np.interp(w, way, x[:, i]) for i in range(3)], -1) for x in (q, d))
    D = unit(D)
    below = unit(np.array([-mm * .62, 0, -.78]) - D * (D @ np.array([-mm * .62, 0, -.78]))[..., None])
    front = np.cross(D, below) * mm
    front *= np.sign(front[..., 1:2]) * -1
    c, sn = np.cos(a)[None], np.sin(a)[None]
    rad = np.interp(f, [-.4, 0, .15, .40, .70, 1.0, 1.15], [.112, .131, .128, .118, .117, .126, .132])
    droop = np.interp(f, [0, .3, .7, 1.0, 1.15], [0, .008, .026, .048, .054]) * np.clip(c, 0, 1) ** 1.4
    # it bunches above the elbow: slanting rolls, deepest on the inside of the bend
    roll = np.abs(np.cos((f * 9.0 + .55 * np.sin(a[None] + 1.0) + .3 * np.sin(2 * a[None])) * np.pi / 2)) ** .8 - .64
    rolls = roll * .012 * np.interp(f, [.10, .35, .75, 1.0], [0, 1, 1, .2]) * (.7 + .3 * sn)
    open_ = (np.abs(np.cos((5 * a[None] + 1.2 + 1.8 * f + 1.1 * np.sin(2 * a[None] + seed)) / 2)) ** .8 - .64) * .042 * smoothstep(.15, 1.0, f)
    out = c[..., None] * below + sn[..., None] * front
    P = C + out * ((rad + droop + rolls + open_) * k + r)[..., None]
    return grid(name, P, thick, m), q[max(0, t0 - 10):]


def irons(m, grime_z=(.58, .75), **over):
    """The two irons of a rusted hauberk, m.mail and m.rusty. Pale worn wires over dark gaps: at five pixels a ring the eye takes that for mail, and an
    even brown for suede. So one iron is still grey and polished and one eaten by rust, in patches of a hand's breadth with single rings of the other
    between them."""
    iron = dict(bump=.12, edge_amount=.95, edge_lo=.0, edge_hi=1.0, edge_metal=.15, metal=.15, dirt='#0d0908', dirt_amount=1.0, detail=.5, macro=5, patina_scale=5, patina_rough=.75, grime='#1d1512', grime_amount=.30, grime_z=grime_z, streaks=.2)
    m.of('mail', 'rust', **{**iron, **over}, base='#ad9b87', dark='#786b5f', light='#ccbaa3', edge='#f4e9d8', patina='#ab6a42', patina_amount=.20)
    m.of('rusty', 'rust', **{**iron, **over}, base='#b0744f', dark='#794b35', light='#d69366', edge='#f0c49a', patina='#ad613a', patina_amount=.16)


def worn_mail(ob, crest, drop=0.0):
    """Light and dark of a mail tunic after mail_cloth: bright where it rubs or stands out, deep rust and dirt in the folds. crest: K.curvature of the cloth
    before the rings; drop: how much lower than the Penitent's its shoulders and skirt lie."""
    p, n = co(ob), normals(ob)
    ridge, valley, z = np.clip(crest * 2.4, 0, 1), np.clip(-crest * 3.2, 0, 1), p[:, 2] + drop
    top = smoothstep(1.36, 1.60, z) * smoothstep(.0, .7, n[:, 2])
    edge, cav = get_attr(ob, 'mg_edge'), get_attr(ob, 'mg_cav')
    set_attr(ob, 'mg_edge', np.clip(edge * (.80 + .35 * ridge + .45 * top + .30 * smoothstep(1.02, .84, z)) * (1 - .3 * valley), 0, 1))
    set_attr(ob, 'mg_cav', np.clip(cav * 1.2 + .3 * valley, 0, 2))
    return ob


def inside_of(paths, waist=1.06, wide=.33, far=.20):
    """mask(points, normals) of what looks inwards: the skirt below the waist, and the sleeves around their paths beyond the shoulder. far: no part of a
    sleeve lies further from its path; what does is the flank, and that looks at the arm too."""
    def f(p, n):
        r = p[:, :2] - (0, .01)
        k = (np.einsum('ij,ij->i', r, n[:, :2]) < -.15 * np.linalg.norm(r, axis=1)) & (p[:, 2] < waist) & (np.abs(p[:, 0]) < wide)
        for q in paths:
            i, e = _nearest(q, p)
            k |= (np.einsum('ij,ij->i', p - q[i], n) < -.2 * e) & (i > 45) & (e < far)
        return k
    return f


def torn(ob, at, r, seed, deep):
    """Hole in the mail; returns where the dark padding is seen through it."""
    p, n = co(ob), normals(ob)
    d = np.linalg.norm((p - at) * (1, .6, .8), axis=1) + .016 * noise.fbm(p, 34, 2, seed)
    k = smoothstep(r, r * .72, d)
    set_co(ob, p - n * (k * deep)[:, None])
    return lambda q, _n: np.linalg.norm((q - at) * (1, .6, .8), axis=1) + .016 * noise.fbm(q, 34, 2, seed) < r * .84


def on_surface(tree, start, towards):
    """First point of a shape that a ray from `start` meets."""
    hit = tree.ray_cast(Vector(start), Vector(unit(np.asarray(towards, float))))[0]
    assert hit is not None, f'nothing at {start}'
    return np.array(hit)


def tree_of(ob):
    return BVHTree.FromPolygons([v.co.copy() for v in ob.data.vertices], [tuple(f.vertices) for f in ob.data.polygons])
