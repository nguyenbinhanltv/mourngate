"""Helms and chests that the Rimebinder wears over his own body: mantle_frost, plate_penitent, greathelm, crown_nails. Stages, sheets and rules: gear_lib.py; plan: docs/gear-on-body.md.

BL="node scripts/slot.mjs blender 1 --max 290 -- /opt/homebrew/bin/blender -b --factory-startup --python-exit-code 1 --python"
$BL tools/blender/characters/rimebinder_gear.py -- mantle_frost            # model, bake, weights, GLB, gear.json
$BL tools/blender/characters/rimebinder_gear.py -- mantle_frost high look  # the high mesh on the standing hero
$BL tools/blender/characters/rimebinder_gear.py -- sheet mantle_frost --clip run:.28

He is slim, dark and carries the brightest thing on the screen on his head. Whatever he puts on stays darker than the candles.
"""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import numpy as np  # noqa: E402
from mathutils import Vector  # noqa: E402
from mathutils.bvhtree import BVHTree  # noqa: E402
from mathutils.kdtree import KDTree  # noqa: E402

import mg  # noqa: E402
from mg import materials as M, noise, scene as S, sculpt as K  # noqa: E402
from mg.util import co, get_attr, set_attr, smoothstep, unit  # noqa: E402

import gear_lib  # noqa: E402
import gear_parts as GP  # noqa: E402
from penitent_lib import dome, loft, paint, plates, rivets, sheet  # noqa: E402

TAU = 2 * np.pi


def dyed(m, name, kind, **over):
    """A substance of the bag in other tones, `base` among them: Mats.of has that word for the substance itself."""
    preset, o = m.TABLE[kind]
    o = {**m.N, **o, **over}
    m.c[name] = M.smart(name, preset, **{**o, 'detail': o.get('detail', 1) / m.scale})
    return m.c[name]


# --- mantle_frost ----------------------------------------------------------------------------------------------------
# The cloak from the fur down to the hem: height, half width, depth behind him, squareness of the cross-section (2 = ellipse), and how far it reaches
# forward on each side (degrees from the back). Behind his arms it hangs flat and wide, not round: in idle, walk and run his elbows go back to
# y +0.21 between z 1.10 and 1.35 for every |x| up to 0.44 (measured), and a round cloak that stays behind them has a waist like a skirt.
CLOAK = np.array([(1.515, .190, .150, 2.0, 100), (1.455, .265, .215, 2.2, 88), (1.380, .312, .246, 2.8, 62), (1.260, .356, .266, 3.2, 49), (1.100, .384, .276, 3.2, 52),
                  (.940, .400, .298, 3.0, 64), (.760, .408, .346, 2.6, 82), (.560, .418, .410, 2.4, 94), (.340, .430, .486, 2.2, 97), (.135, .444, .550, 2.1, 95)])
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


def cloak(b, m, nu=330, nv=180):
    """Heavy frozen cloth that hangs from the fur in wide panels, bent once and stiff since."""
    rows = []
    for z, rx, ry, k, reach in S.spline(CLOAK, nv):                      # every row evenly divided, or the square corners would take all the points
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
    for i, (s0, s1, deep, w, start, lap) in enumerate(FOLDS):
        at = s0 + (s1 - s0) * V + .030 * line(V.ravel(), 1.7, 40 + i).reshape(V.shape) * smoothstep(.1, .5, V)
        away = (s[None] - at) * lap * arc / (w * (1 + .8 * V))           # in half widths of the valley, so it is as wide on the shoulders as at the hem
        far = deep * smoothstep(start - .02, start + .34, V) * (.45 + .55 * V)
        x += far * (.30 * np.exp(-((away - 1.9) / np.where(away < 1.9, .75, 2.6)) ** 2) - np.exp(-np.abs(away) ** np.where(away < 0, 1.25, 1.7)))      # one lip that runs out into the panel: with a crest on both sides the panels turn into roots
        for k, long, wide in SLITS:
            if k == i:                                                   # cut out, not drawn up: a hem pulled up into a point takes the folds beside it along
                gone |= np.abs(s[None] - at) * arc < wide * np.clip((V - 1 + long) / long, 0, 1) ** .8
    x += .016 * smoothstep(0, .35, V) * noise.fbm(np.stack([(s[None] + .10 * V) * 4.2, V * .8, 0 * V], -1).reshape(-1, 3), 1.0, 2, 27).reshape(V.shape)
    edge = smoothstep(1, .95, np.abs(s))[None]                           # the free edge is a rolled seam, not the middle of a fold
    x = x * edge + (1 - edge) * .008
    P = P + d * x[..., None]
    P[..., 2] -= .055 * np.exp(-(s[None] / .42) ** 2) * V ** 4           # the train of his own coat stays under it
    # outside of his own coat, by a push that is wider than the bump it comes from, so that the folds stay folds
    push = np.linalg.norm(b.clear(P, ['bodice', 'coat', 'robe'], .020 + .034 * smoothstep(.45, 1, V)) - P, axis=-1)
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
    low = lambda p, n: smoothstep(1.42, 1.05, p[:, 2])
    K.displace(ob, .014, 2.4, 2, 26, vector=True, mask=low)              # takes the drawn look off the folds
    K.displace(ob, .0105, 4.6, 2, 28, 'ridged', stretch=(1, 1, 1.4), mask=low)   # sharp breaks where the stiff cloth was bent
    inside = np.array([np.mean(inner[list(f.vertices)]) > .5 for f in ob.data.polygons])
    # rime grew up from the hem in tongues, thick enough to have an edge of its own
    crust = lambda p: p[:, 2] + .22 * noise.fbm(p, 3.0, 3, 28) + .16 * noise.fbm(p * (1, 1, .16), 13, 3, 29)
    p, n = co(ob), mg.util.normals(ob)
    thick = smoothstep(.300, .270, crust(p)) * ~inner
    mg.util.set_co(ob, p + n * (thick * (.0045 + .0070 * np.clip(noise.fbm(p, 17, 3, 36, kind='ridged'), 0, 1)))[:, None])
    paint(ob, m.lining, lambda p, n: inside)
    paint(ob, m.rime, lambda p, n: (crust(p) < .285) & (~inside | (crust(p) < .16)))
    K.finish(ob)
    # Frost flowers on the open cloth, the marbling of the icon in patches of a hand's breadth. They share the attribute of the worn edges.
    p = co(ob)
    bloom = smoothstep(.02, .36, noise.fbm(p * (1, 1, .60), 4.6, 5, 35)) * smoothstep(1.50, 1.15, p[:, 2])
    set_attr(ob, 'mg_edge', np.clip(.55 * get_attr(ob, 'mg_edge') + .46 * bloom, 0, 1))
    c = P[-1, [int(round((k + 1) / 2 * (nu - 1))) for k, _ in DRIPS]]     # the hem as it came out of all this, for the icicles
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


def fur(b, m, voxel=.0046, seed=31):
    """Ring of matted, frozen fur on the shoulders."""
    r = S.rng(seed)
    a = np.linspace(0, TAU, 48, endpoint=False)                          # 0 in front, on towards his left
    front = np.exp(-((a + np.pi) % TAU - np.pi) ** 2 / .62 ** 2)
    side = np.sin(a) ** 2
    mid = np.stack([np.sin(a) * .204, .012 - np.cos(a) * .174, 1.508 + .020 * side - .030 * front], 1)      # on top of the shoulders, dips to the clasp
    thick = .076 - .016 * front + .006 * noise.fbm(np.column_stack([np.sin(a) * 2, np.cos(a) * 2, 0 * a]), 1.0, 2, 32)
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
                    pts[1:] = b.clear(pts[1:], ['sleeve_L', 'sleeve_R', 'bodice'], .014)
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
    mg.util.set_co(ob, p + mg.util.normals(ob) * ((hair - .4) * .0034)[:, None])
    K.finish(ob)
    # Light tips, dark roots, and clumps of different age: at five pixels a lock this gradient is what the eye calls fur. Towards the neck it stays dark,
    # so that the crown stands in front of a shadow.
    way, own, t = at[:, 3], tone[at[:, 4].astype(int)], at[:, 8]
    neck = smoothstep(75, 135, t)
    set_attr(ob, 'mg_edge', np.clip(smoothstep(.25, 1.0, way + own) * (.50 + .50 * hair) * (1 - .65 * neck) + .25 * get_attr(ob, 'mg_edge'), 0, 1))
    set_attr(ob, 'mg_cav', np.clip(.50 * smoothstep(.50, .05, way + own) + .25 * (1 - hair) + .38 * neck + .5 * get_attr(ob, 'mg_cav'), 0, 1))
    return ob


def brooch(at, f, r, m):
    """The clasp of the bag with its nail through the ring. gear_parts.clasp stands the nail off, which from behind is a white block beside his head."""
    side = np.array([1.0, 0, 0])
    up = np.cross(side, f) * np.sign(np.cross(side, f)[2])
    d = unit(-side - .42 * up)
    ring = S.lathe('clasp', [(r, 0), (r * .95, r * .32), (r * .63, r * .48), (r * .53, r * .32), (.001, r * .10)], 28, rot=(90 - np.degrees(np.arcsin(f[2])), 0, 0), loc=at, mat=m.silver)
    return [ring, S.nail('pin', at + f * r * .52 - d * r * 1.55, d, r * 3.0, r * .36, seed=4, mat=m.silver)]


def mantle_frost(P, b):
    m = GP.Mats(.5)
    # The wool of the icon, one step lighter: under the light of the crypt it has to part from his coat (#2e373e). Large quiet patches instead of
    # the marbling of the icon, which at this size is noise.
    cloth = dict(base='#45606f', dark='#314652', light='#60808f', edge='#a3bac3', edge_amount=.46, tint='#394f5c', tint_amount=.35, var=.75, dirt='#121b21', dirt_amount=.75,
                 detail=.5, macro=3.2, pattern_scale=1.6, pattern_dark=.10, streaks=.26, streak_scale=9, bump=.10)
    dyed(m, 'cloak', 'frostwool', **{**cloth, 'grime': '#829ca7', 'grime_amount': .62, 'grime_z': (.12, .60)})
    dyed(m, 'lining', 'frostwool', **{**cloth, 'base': '#2c3d47', 'dark': '#202e36', 'light': '#3b515d', 'edge_amount': .2})
    dyed(m, 'rime', 'frostwool', base='#9db3bd', dark='#728a96', light='#c3d5dc', edge='#dfecf1', edge_amount=.55, tint='#86a0ad', tint_amount=.3, dirt='#33454f', dirt_amount=.55, detail=.5, macro=5, pattern_dark=.06, streaks=.12, bump=.12)
    # Greyer than in the bag: the fires of the crypt turn the cream of the icon into the brown of a lion.
    dyed(m, 'fur', 'fur', base='#93928d', dark='#64635f', light='#b0afa9', tint='#84827c', edge='#dedcd5', edge_amount=.85, edge_lo=.18, edge_hi=.95, dirt='#2a2a2a', dirt_amount=.85, detail=.5, macro=7, tint_amount=.3, streaks=0, bump=.12)
    dyed(m, 'silver', 'silver', base='#9da7ad', dark='#5e686e', light='#c6ced1', edge='#f1f5f4', metal=.55)
    cl, hem = cloak(b, m)
    P.add('cloak', cl, 4300, cage=.015)                                   # the measured one, 0.008, lies inside the rime in places
    fr = fur(b, m)
    P.add('fur', fr, 3000, texel=1.15)
    # Eight icicles in front as in the bag, four on each side of the clasp, and one group behind, where the player sees him. They hang from the ends of the
    # locks: under the fur, as in the bag, the camera never sees them. Behind they follow the cloth, which gets wider on the way down; groups at the
    # sides, tried first, float, because the fur is shorter on the shoulders.
    front = [(-.225, .130), (-.190, .225), (-.150, .100), (-.112, .150), (.118, .095), (.156, .170), (.194, .250), (.230, .120)]
    at = [(x, -.250 * np.sqrt(max(.05, 1 - (x / .32) ** 2)) - .012, 1.395) for x, _ in front]
    ice = [GP.icicles('ice', at, [n for _, n in front], m, .023)]
    six = np.column_stack([np.cos(np.arange(6) * np.pi / 3 + .3), np.sin(np.arange(6) * np.pi / 3 + .3)])
    c, f = co(cl), co(fr)
    f = f[f[:, 1] > 0]
    for a, L in ((-22, .12), (-14, .21), (-1, .31), (6, .13), (19, .24)):
        o = np.array([np.sin(np.radians(a)), np.cos(np.radians(a))])
        way = lambda q, z, dz: (q[:, :2] @ o)[(np.abs(q[:, 0] * o[1] - q[:, 1] * o[0]) < .022) & (np.abs(q[:, 2] - z) < dz)].max(initial=.20)
        z = f[np.abs(f[:, 0] * o[1] - f[:, 1] * o[0]) < .022][:, 2].min() + .040
        top, end = max(way(c, z, .02), way(f, z, .02) - .020) + .008, way(c, z - L, .02) + .018
        k = min(.027, L * .075 + .0065)
        ice.append(S.tube('ice', [(*(o * (top - .035)), z + .060), (*(o * top), z), (*(o * max(top, (top + end) / 2)), z - L * .5), (*(o * max(top, end)), z - L)], [k, k, k * .66, .0015], sub=8, section=six, mat=m.ice))
    P.add('ice', ice, 230, texel=1.2)
    P.add('drips', GP.icicles('drips', hem + (0, 0, .004), [min(n, z - .02) for (_, n), z in zip(DRIPS, hem[:, 2])], m, .015), 140)
    # Clasp and chain lie on the fur, move with it and end in it. Hanging free below it, as in the bag, they let small pieces of his coat show between
    # the links, and from the camera above they are in its shadow. Links of 0.045: those of the bag, taken over at its scale, are a grey line.
    c = np.array([0, -.292, 1.448])
    on = lambda a, r, z: (np.sin(np.radians(a)) * r, -np.cos(np.radians(a)) * r, z)
    P.add('clasp', [*brooch(c, unit(np.array([0, -1, .8])), .060, m), *(S.chain('chain', [c + (s * .040, .004, -.010), on(s * 20, .292, 1.402), on(s * 36, .292, 1.402), on(s * 50, .282, 1.440), on(s * 60, .240, 1.480)], .045, .0088, seed=4 + s, mat=m.silver) for s in (-1, 1))], 760, texel=1.2)


# --- plate_penitent --------------------------------------------------------------------------------------------------
# Shoulders: middle and radii of the dome, then its tiers from the neck outwards: from and to (degrees, 0 up, 90 outside) and size. The last tier hangs
# on the upper arm, the others on the bone of the pauldron, which follows 42 % of a swing: inside the shell his left arm goes from 76 (death) to 168
# degrees, his right one from 75 to 160 (measured, all clips), and in one stiff piece it would come through in the first and out below in the second.
# Every tier sits a little further down the arm than the one above it (last number), or the three of them are a ball.
BIG = (np.array([.236, .004, 1.446]), (.212, .206, .190)), ((-37, 44, 1.0, 0), (26, 68, .965, .032), (46, 98, .925, .062))
SMALL = (np.array([-.226, .006, 1.470]), (.136, .134, .128)), ((-40, 48, 1.0, 0), (32, 78, .955, .022), (56, 112, .90, .044))
# Nails in the big one, along the ridge from front to back: place, how far they stand out
SPIKES = ((0, -54, .075), (9, -27, .105), (14, 2, .125), (10, 31, .100), (1, 57, .070))
# Three lames below the rope: upper and lower edge (height, half width, depth in front, depth behind). They open in front, under the linen, so that a
# leg that comes up spreads them instead of tearing them. A fourth one, as on the icon, hid the front of his coat, and from above his left cuff lay
# on it like a hole in the steel.
LAMES = (((1.046, .160, .150, .148), (.976, .200, .184, .184)), ((.990, .181, .167, .166), (.920, .226, .203, .206)),
         ((.934, .206, .185, .188), (.862, .256, .224, .232)))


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


def around_arm(b, s, along, gap, n=48):
    """Rings around the upper arm, `gap` outside of his sleeve: the way from shoulder to elbow in metres -> (len(along), n, 3)."""
    a, e = b.J(f'upperarm_{s}'), b.J(f'forearm_{s}')
    d = unit(e - a)
    u = unit(np.cross((0, 1, 0), d))
    v = np.cross(d, u)
    tree, g = b.tree(f'sleeve_{s}'), np.linspace(0, TAU, n, endpoint=False)
    t = np.linspace(-.10, .34, 45)
    r = np.zeros((len(t), n))
    for i, k in enumerate(t):
        for j, w in enumerate(g):
            out = np.cos(w) * u + np.sin(w) * v
            hit = tree.ray_cast(Vector(a + d * k + out * .26), Vector(-out), .26)[0]
            r[i, j] = np.nan if hit is None else np.linalg.norm(np.array(hit) - a - d * k)
    # The sleeve grows out of his coat, so under the shoulder no ray meets it. A plate has no use for its folds either: the widest point near by counts.
    r = np.where((r > .035) & (r < .115), r, .062)
    r = np.max([np.roll(r, j, 1) for j in (-2, -1, 0, 1, 2)], 0)
    for _ in range(6):
        r = (np.roll(r, 1, 1) + 2 * r + np.roll(r, -1, 1)) / 4
        r[1:-1] = (r[:-2] + 2 * r[1:-1] + r[2:]) / 4
    R_ = np.stack([np.interp(along, t, r[:, j]) for j in range(n)], 1) + np.asarray(gap)[:, None]
    return a + d * np.asarray(along)[:, None, None] + R_[..., None] * (np.cos(g)[:, None] * u + np.sin(g)[:, None] * v)


def arm_lames(b, s, m):
    """Rings of plate from the neck to above the elbow, over his sleeve: whatever the pauldron does, there is steel under it. The cuff with its
    rime and the bare forearm stay out. The big side goes on down his wide cuff: in the guard that lies in front of the steel, a dark spot
    with plate all around it that looked like a hole. The cuff on the other side keeps its rime."""
    n, lames, edges = 48, [], []
    for i, (t0, t1) in enumerate(((-.085, .060), (.045, .125), (.105, .185), (.165, .245), (.225, .305))):
        w = np.linspace(0, 1, 9)
        q = around_arm(b, s, t0 + (t1 - t0) * w, (.012 + .003 * w, .015 + .006 * w)[i] if i < 2 else .019 + .010 * w ** 1.5, n)   # flat under the pauldron, or they come through it
        f = [(j * n + k, j * n + (k + 1) % n, (j + 1) * n + (k + 1) % n, (j + 1) * n + k) for j in range(8) for k in range(n)]
        # Closed by lids, not a pipe: the wall inside would take a third of the picture, and nobody sees it past his sleeve.
        lids = [tuple(range(n - 1, -1, -1)), tuple(8 * n + k for k in range(n))]
        lames.append(mg.util.new_obj('lame', q.reshape(-1, 3), f + lids, m.lame))
        if i:
            edges.append(S.tube('edge', q[-1], .0080, seg=8, sub=90, closed=True))
    if s == 'L':                                                         # the cuff hangs down like a bag: no ring around the arm follows it, his own sleeve does
        lames.append(S.deform(b.copy(['sleeve_L']), lambda p, q: p + q * .021))
    pl = K.fuse(lames, .0056, f'arm_{s}', mat=m.lame)
    plates(pl, .0056, 60 + (s == 'R'), 5, .003, .0013, 5)
    mg.set_mat(pl, m.lame)
    if s == 'L':
        a = b.J('upperarm_L')
        d = unit(b.J('forearm_L') - a)
        step = lambda p: ((p - a) @ d - .305) / .050                     # the lames go on down the cuff, as steps in it with a bright edge
        S.deform(pl, lambda p, q: p + q * (.009 * np.where(step(p) > 0, step(p) % 1, 0) ** 1.5)[:, None])
        paint(pl, m.trim, lambda p, q: (step(p) > 0) & (step(p) % 1 > .78))
    tr = K.fuse(edges, .0046, 'edges', mat=m.trim)
    K.displace(tr, .0022, 8, 2, 63, vector=True)
    return [pl, tr]


def on_front(objs, x, z):
    """The most forward y of these objects at the points (x, z), np.inf where there is nothing."""
    trees = []
    for o in objs:
        trees.append(BVHTree.FromPolygons([v.co for v in o.data.vertices], [tuple(f.vertices) for f in o.data.polygons]))
    out = np.full(len(x), np.inf)
    for i, (a, c) in enumerate(zip(x, z)):
        for t in trees:
            hit = t.ray_cast(Vector((a, -1.0, c)), Vector((0, 1, 0)))[0]
            if hit is not None:
                out[i] = min(out[i], hit.y)
    return out


def strip(objs, m, wide=.100, top=1.425, end=.535, nu=70, nv=210):
    """Linen that hangs from the breastplate over everything below it: straight down from where something pushed it out last, as cloth does."""
    x, z = np.linspace(-wide, wide, nu), np.linspace(top, end, nv)
    X, Z = np.meshgrid(x, z)
    y = on_front(objs, X.ravel(), Z.ravel()).reshape(nv, nu)
    lean = np.linspace(0, .06, nv)[:, None]                              # on the way down it comes back by 7 % at most
    y = np.minimum.accumulate(np.where(np.isfinite(y), y, 9.0) + lean, 0) - lean
    soft = lambda a, n, ax: np.mean([np.take(a, np.clip(np.arange(a.shape[ax]) + k, 0, a.shape[ax] - 1), ax) for k in range(-n, n + 1)], 0)
    y = soft(soft(np.minimum(soft(soft(y, 8, 0), 9, 1), y - .010), 5, 0), 5, 1) - .012 - .012 * smoothstep(.90, .70, Z)
    v = (top - Z) / (top - end)
    # Three soft pleats that start under the nail, and tears from below: narrower ones than 0.02 nobody sees. The long one makes two tails of it, so
    # that each goes with its own leg; in one piece the linen was stretched to five times its width between them.
    s = X / wide
    y = y - .011 * smoothstep(.10, .6, v) * (np.cos((s - .14 + .10 * np.sin(v * 5)) * 7.4) + .35 * np.sin(s * 13 + v * 3))
    drift = .010 * np.sin(v * 4.2 + .6) * smoothstep(.25, 1, v)          # nothing hangs quite straight
    grow = 1 + .12 * smoothstep(.45, 1, v)
    gone = np.zeros((nv, nu), bool)
    line = lambda k: noise.fbm(np.column_stack([x * 26, 0 * x + k, 0 * x]), 1.0, 3, 71, kind='billow')
    gone |= v > (1 - .15 * line(.3) - .03 * line(7.7))[None]
    for at, long, w in ((.08, .40, .019), (-.46, .15, .010), (.60, .19, .011)):
        gone |= np.abs(X - at * wide - .010 * np.sin(v * 9 + at * 9)) < w * np.clip((v - 1 + long) / long, 0, 1) ** .9
    q = np.stack([X * grow + drift, y, Z], -1).reshape(-1, 3)
    f = [(j * nu + i, j * nu + i + 1, (j + 1) * nu + i + 1, (j + 1) * nu + i) for j in range(nv - 1) for i in range(nu - 1) if not gone[j, i]]
    used, f = np.unique(f, return_inverse=True)
    ob = S.solidify(mg.util.new_obj('strip', q[used], f.reshape(-1, 4).tolist(), m.cloth), .0165, 0)
    K.remesh(ob, .0056)
    K.smooth(ob, 1)
    K.displace(ob, .0040, 9, 3, 73, 'ridged', stretch=(1, 1, .4))
    K.displace(ob, .0065, 3, 2, 74, vector=True)
    front = lambda a, c: np.interp(c, z[::-1], y[::-1, int(np.argmin(np.abs(x - a)))])
    return ob, front


def plate_penitent(P, b):
    m = GP.Mats(.5)
    steel = dict(base='#a9b0b4', dark='#6e757a', light='#d2d7d7', edge='#f8f3e6', metal=.62, rough=.40, detail=.6)
    dyed(m, 'plate', 'steel', **steel)
    dyed(m, 'lame', 'steel_dk', base='#7d858b', dark='#4b5257', light='#a3a9ac', edge='#e2ded2', metal=.60, rough=.44, detail=.6)
    dyed(m, 'trim', 'steel', base='#a7a99f', dark='#74766f', light='#c9c8ba', edge='#f4eede', metal=.60, rough=.42, detail=.6)
    dyed(m, 'spike', 'iron', base='#4a3d35', dark='#2a2320', light='#6b5a4c', edge='#ab9a82', metal=.5)
    dyed(m, 'cloth', 'linen', base='#c9bda2', dark='#94886f', light='#e4dac2', edge='#efe7d4', edge_amount=.45, dirt='#4b3b2c', dirt_amount=.8, tint_amount=.25, grime='#6b5842', grime_amount=.65, grime_z=(.50, .80))
    dyed(m, 'mark', 'ox', base='#8e2c22', dark='#5c1a15', light='#b23f30', edge='#d37a5c', tint_amount=.1)
    dyed(m, 'padding', 'leather', base='#2a221f', dark='#171311', light='#3a302b', edge='#4a3e36')

    body = loft('cuirass', [(1.136, .167, .157, .150, 0, 0, 2.2), (1.155, .161, .151, .144, 0, 0, 2.2), (1.185, .160, .151, .142, 0, 0, 2.2), (1.25, .176, .168, .150, 0, 0, 2.3), (1.34, .200, .190, .166, 0, 0, 2.4), (1.42, .206, .190, .172, 0, .002, 2.4),
                             (1.49, .200, .168, .166, 0, .004, 2.3), (1.535, .168, .138, .148, 0, .004, 2.2), (1.562, .142, .128, .138, 0, .004, 2.1), (1.582, .126, .112, .122, 0, .004, 2.1)], 96, 80)
    S.deform(body, lambda p, n: p + np.outer(np.exp(-(p[:, 0] / .045) ** 2) * smoothstep(1.13, 1.24, p[:, 2]) * smoothstep(1.52, 1.42, p[:, 2]) * np.where(p[:, 1] < 0, -.020, .010), (0, 1, 0)))
    over = [S.tube('strap', [(s * .060, .004, 1.490), b.J(f'clavicle_{k}', .85), b.J(f'upperarm_{k}', .02)], [.082, .087, .080], seg=24, sub=20) for k, s in (('L', 1), ('R', -1))]
    # The collar stands as close to his hood as the wax does today (0.012 to 0.02): the helms are measured for that.
    gorget = loft('gorget', [(1.500, .158, .144, .150, 0, .004, 2.1), (1.540, .146, .134, .142, 0, .004, 2.1), (1.580, .143, .130, .140, 0, .004, 2.1), (1.606, .150, .138, .147, 0, .004, 2.1)], 96, 24, caps=False, thick=.014)
    body = K.fuse([body, gorget] + over, .0062, 'cuirass', mat=m.plate)
    plates(body, .0062, 40, 12, .004, .0016, 10)
    mg.set_mat(body, m.plate)
    # Padding fills the collar above his bodice (its top lies at z 1.562): with the bucket on there is no hood any more to hide that.
    paint(body, m.padding, lambda p, n: (np.abs(p[:, 2] - 1.578) < .014) & (np.hypot(p[:, 0], p[:, 1] - .004) < .130) & (n[:, 2] > .35))
    a = np.linspace(0, TAU, 40, endpoint=False)
    rim = S.tube('rim', np.column_stack([np.sin(a) * .146, .004 - np.cos(a) * np.where(np.cos(a) > 0, .134, .143), 0 * a + 1.607]), .0095, seg=9, sub=110, closed=True)
    foot = S.tube('foot', np.column_stack([np.sin(a) * .166, -np.cos(a) * np.where(np.cos(a) > 0, .156, .149), 0 * a + 1.139]), .0085, seg=9, sub=110, closed=True)
    trim = K.fuse([rim, foot], .0050, 'trim', mat=m.trim)
    K.displace(trim, .0025, 8, 2, 41, vector=True)
    body = P.add('cuirass', [body, trim], 2100)

    lames, edges = [], []
    arch = lambda g: .020 * np.exp(-((np.abs((g + np.pi) % TAU - np.pi) - .75) / .42) ** 2)     # over each thigh the edges rise, his coat opens there
    for i, (hi, lo_) in enumerate(LAMES):
        def F(U, W, hi=np.array(hi), lo_=np.array(lo_), i=i):
            g = np.radians(8 - i) + (TAU - 2 * np.radians(8 - i)) * U
            z, rx, rf, rb = (hi[k] + (lo_[k] - hi[k]) * W for k in range(4))
            c, s = np.cos(g), np.sin(g)
            return np.stack([s * rx, -c * np.where(c > 0, rf, rb), z - .006 * W * np.sin(3 * g + i) + arch(g) * (i + W)], -1)
        lames.append(sheet('lame', F, 150, 14, .0140))
        t = np.linspace(0, 1, 60)
        edges.append(S.tube('edge', F(t, np.ones(60) * .97), .0088, seg=8, sub=170))
    fauld = K.fuse(lames, .0056, 'fauld', mat=m.lame)
    plates(fauld, .0056, 50, 9, .004, .0015, 10)
    mg.set_mat(fauld, m.lame)
    edges = K.fuse(edges, .0048, 'edges', mat=m.trim)
    K.displace(edges, .0025, 8, 2, 52, vector=True)
    # The brown belt of the icon carries the lames. It lies below his rope, which is his own and stays.
    t = np.linspace(np.radians(12), TAU - np.radians(12), 40)
    waist = np.column_stack([np.sin(t) * .171, -np.cos(t) * np.where(np.cos(t) > 0, .163, .159), 0 * t + 1.030])
    belt = GP.strap('belt', waist, .046, .013, m.leather)
    c = np.array([.118, -.136, 1.030])
    buckle = S.tube('buckle', [c + (x * .030 * .78, x * .030 * .62, z * .032) for x, z in ((1, 0), (.8, .8), (0, 1), (-.8, .8), (-1, 0), (-.8, -.8), (0, -1), (.8, -.8))], .0085, seg=8, sub=40, closed=True, mat=m.bronze)
    fauld = P.add('fauld', [fauld, edges, belt, buckle], 1900)

    shoulder('pauldron_L', *BIG, 1, m, 91, (1500, 420), P, SPIKES)
    shoulder('pauldron_R', *SMALL, -1, m, 101, (760, 300), P, studs=4)

    for s, k in (('L', 1), ('R', -1)):
        P.add(f'arm_{s}', arm_lames(b, s, m), 640 if s == 'L' else 430)

    under = [body, fauld, b.copy(['coat', 'robe', 'belt'])]
    cl, front = strip(under, m)
    mg.util.remove(under[-1])
    P.add('strip', cl, 900, texel=1.15)
    # The nail of the icon, painted on wood. A little wider than there: its shaft would be two pixels.
    at = lambda x, z, d=0.0: (x, front(x, z) - .012 - d, z)
    nail = [S.tube('shaft', [at(.004, z) for z in (1.335, 1.27, 1.20, 1.12, 1.04)], [(.010, .021), (.010, .021), (.010, .018), (.009, .013), (.006, .004)], sub=30, up=(1, 0, 0), section=np.array([(1, .8), (.8, 1), (-.8, 1), (-1, .8), (-1, -.8), (-.8, -1), (.8, -1), (1, -.8)])),
            S.tube('head', [at(x, 1.350 + .004 * np.sign(x), .003) for x in (-.056, -.02, .02, .064)], [(.012, .020)] * 4, sub=16, up=(0, 0, 1), section=np.array([(1, .8), (.8, 1), (-.8, 1), (-1, .8), (-1, -.8), (-.8, -1), (.8, -1), (1, -.8)]))]
    nail = K.fuse(nail, .0034, 'mark', 0, m.mark)
    K.displace(nail, .0016, 22, 2, 75)
    P.add('mark', nail, 150, texel=1.3)


# --- greathelm -------------------------------------------------------------------------------------------------------
def greathelm(P, b):
    """Black bucket with brass bands. Below z 1.64 every helm of his must fit x 0.12, y 0.14 (2.2), so the lower band is what limits it."""
    m = GP.Mats(.35)
    dyed(m, 'black', 'steel_dk', base='#42484d', dark='#25292d', light='#5f676c', edge='#b9b6a9', edge_amount=.9, metal=.60, rough=.44, detail=.7)
    dyed(m, 'rim', 'steel', base='#6c7377', dark='#474d51', light='#868d90', edge='#a9a79d', edge_amount=.5, metal=.60, rough=.42)
    dyed(m, 'band', 'brass', base='#b08a48', dark='#6d522b', light='#d3ab60', edge='#f7dfa4', metal=.60, rough=.40, detail=.7)
    dyed(m, 'stud', 'steel', base='#a5a79f', light='#c9c8bc', dark='#74766f')
    drop = lambda p: -.030 * np.clip(-p[:, 1] / .13, 0, 1) ** 1.5 * smoothstep(1.72, 1.62, p[:, 2])
    cy = .004
    rows = [(1.640, .1085, .124, .116, 0, cy, 2.3), (1.70, .1130, .128, .120, 0, cy, 2.3), (1.76, .1170, .131, .124, 0, cy, 2.3), (1.82, .1195, .132, .127, 0, cy, 2.35), (1.872, .1210, .132, .129, 0, cy, 2.4)]
    rad = lambda z, out=0.0: [np.interp(z, [r[0] for r in rows[:5]], [r[k] for r in rows[:5]]) + out for k in (1, 2, 3)]

    def ring(z, wide, h, mat, sag=0.0, out=.004):
        a = np.linspace(0, TAU, 96, endpoint=False)
        rx, rf, rb = rad(z, out)
        e = 2 / 2.3
        c, s = np.cos(a), np.sin(a)
        p = np.column_stack([np.sign(s) * np.abs(s) ** e * rx, cy - np.sign(c) * np.abs(c) ** e * np.where(c > 0, rf, rb), 0 * a + z])
        p[:, 2] += sag * np.clip(-p[:, 1] / .13, 0, 1) ** 1.5
        return S.tube('band', p, np.ones((96, 2)), sub=190, up=(0, 0, 1), closed=True, section=np.array([(-.5, -.5), (.5, -.5), (.5, .5), (-.5, .5)]) * (wide, h), mat=mat)
    body = loft('bucket', rows, 110, 90)                                 # closed by its caps: a flat lid with a sharp edge is the sign of it
    S.deform(body, lambda p, n: p + np.outer(drop(p), (0, 0, 1)))
    K.boolean(body, [S.box('slit', (s * .058, -.125, 1.753), (.086, .060, .024), (0, 0, s * 14)) for s in (-1, 1)])
    K.remesh(body, .0046)
    K.smooth(body, 1)
    K.dent(body, 14, (.020, .045), .10, 4)
    K.displace(body, .0016, 16, 3, 2)
    K.finish(body)
    paint(body, m.void, lambda p, n: (n[:, 2] < -.6) & (p[:, 2] < 1.66) | (np.abs(p[:, 2] - 1.753) < .0110) & (p[:, 1] < -.05) & (np.abs(p[:, 0]) < .102) & (np.abs(p[:, 0]) > .014) & (n[:, 1] > -.75))
    # The edge of the lid is worn bright. Black against a dark floor nobody saw that the top is flat, and that is what one knows this helm by.
    rim = lambda p: np.hypot(p[:, 0] / .121, (p[:, 1] - cy) / .131)
    paint(body, m.rim, lambda p, n: (p[:, 2] > 1.860) & (rim(p) > .945) & (n[:, 2] > -.2))
    P.add('bucket', body, 860, bone='head', texel=1.0)
    bands = [ring(1.796, .015, .044, m.band), ring(1.650, .010, .034, m.band, -.030, .001)]
    flat = np.array([(-.5, -.5), (.5, -.5), (.5, .5), (-.5, .5)])
    rx, rf, rb = rad(1.80)
    side = [(0, cy - rf * k - .004, z) for z, k in ((1.612, .985), (1.70, 1.005), (1.78, 1.01), (1.85, .995))]
    lid = 1.876
    bands.append(S.tube('cross', side + [(0, cy - rf * .90, lid - .003), (0, cy - .06, lid), (0, cy + .05, lid), (0, cy + rb * .90, lid - .003), (0, cy + rb * 1.02, 1.852), (0, cy + rb * 1.03, 1.800)], np.ones((10, 2)), sub=110, up=(1, 0, 0), section=flat * (.013, .044), mat=m.band))
    bands.append(S.tube('cross', [(-rx * 1.04, cy, 1.800), (-rx * 1.03, cy, 1.852), (-rx * .92, cy, lid - .003), (-.05, cy, lid), (.05, cy, lid), (rx * .92, cy, lid - .003), (rx * 1.03, cy, 1.852), (rx * 1.04, cy, 1.800)], np.ones((8, 2)), sub=90, up=(0, 1, 0), section=flat * (.013, .044), mat=m.band))
    for i, o in enumerate(bands):
        K.remesh(o, .0040)
        K.displace(o, .0012, 24, 3, 10 + i)
    P.add('brass', bands, 1500, bone='head', texel=1.15)
    a = (np.arange(12) + .5) / 12 * TAU
    rx, rf, rb = rad(1.796, .013)
    pts = np.column_stack([np.sin(a) * rx, cy - np.cos(a) * np.where(np.cos(a) > 0, rf, rb), 0 * a + 1.796])
    nrm = np.column_stack([np.sin(a), -np.cos(a), 0 * a])
    P.add('studs', rivets('s', np.vstack([pts, [(0, cy, lid + .006)]]), np.vstack([nrm, [(0, 0, 1)]]), .0085, m.stud), 420, bone='head', texel=.8)


# --- crown_nails -----------------------------------------------------------------------------------------------------
def crown_nails(P, b):
    """The crown of both heroes on his own hood."""
    iron, nails, wax = GP.nail_crown(b.frame(), GP.Mats(.35))
    P.add('iron', iron, 1240, bone='head', texel=1.1)
    P.add('nails', nails, 930, bone='head', texel=1.2)
    P.add('wax', wax, 330, bone='head', texel=1.1)


up = lambda p: smoothstep(1.00, 1.10, p[:, 2])


def aside(p):
    """Degrees from the middle of his front."""
    return np.degrees(np.arctan2(np.abs(p[:, 0]), -p[:, 1]))


# Steel under the linen takes its weights from the same cloth as the linen does. The flaps of his coat swing apart there and pushed it through.
front = lambda p: smoothstep(1.02, .95, p[:, 2]) * smoothstep(36, 24, aside(p))


def knees(p):
    """What lies in front of a thigh goes along with it by half, or the knee comes through."""
    g = aside(p)
    return .5 * smoothstep(1.02, .84, p[:, 2]) * smoothstep(22, 44, g) * smoothstep(120, 85, g)


KIT = dict(
    mantle_frost=dict(fn=mantle_frost, slot='chest', cut='collar', borrow=dict(cloak=[('bodice', up), ('coat', lambda p: 1 - up(p))], fur=['cape', 'star'], ice=['cape', 'star'], clasp=['cape', 'star'], drips=['coat'])),
    plate_penitent=dict(fn=plate_penitent, slot='chest', cut='collar',
                        borrow=dict(cuirass=['bodice'], fauld=[('robe', front), (['coat', 'robe'], lambda p: 1 - knees(p) - front(p)), (['thigh_L', 'thigh_R'], knees)],
                                    arm_L=['sleeve_L'], arm_R=['sleeve_R'],
                                    strip=[('bodice', up), ('robe', lambda p: 1 - up(p))], mark=['bodice'])),
    greathelm=dict(fn=greathelm, slot='helm', cut='head', sock=True),
    crown_nails=dict(fn=crown_nails, slot='helm', cut='crown'),
)

if __name__ == '__main__':
    gear_lib.main('rimebinder', KIT)
