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
from gear_parts import brooch, cloak, dyed, fur, grid, notches, ragged, shoulder, sleeve, torn, tree_of  # noqa: E402
from penitent_lib import loft, paint, plates, rivets, sheet  # noqa: E402

TAU = 2 * np.pi


# --- mantle_frost ----------------------------------------------------------------------------------------------------
# The cloak from the fur down to the hem: height, half width, depth behind him, squareness of the cross-section (2 = ellipse), and how far it reaches
# forward on each side (degrees from the back). Behind his arms it hangs flat and wide, not round: in idle, walk and run his elbows go back to
# y +0.21 between z 1.10 and 1.35 for every |x| up to 0.44 (measured), and a round cloak that stays behind them has a waist like a skirt.
CLOAK = np.array([(1.515, .190, .150, 2.0, 100), (1.455, .265, .215, 2.2, 88), (1.380, .312, .246, 2.8, 62), (1.260, .356, .266, 3.2, 49), (1.100, .384, .276, 3.2, 52),
                  (.940, .400, .298, 3.0, 64), (.760, .408, .346, 2.6, 82), (.560, .418, .410, 2.4, 94), (.340, .430, .486, 2.2, 97), (.135, .444, .550, 2.1, 95)])
def mantle_frost(P, b):
    m = GP.Mats(.5)
    GP.frost_mats(m)
    cl, hem = cloak(b, m, CLOAK, ['bodice', 'coat', 'robe'])
    P.add('cloak', cl, 4300, cage=.015)                                   # the measured one, 0.008, lies inside the rime in places
    fr = fur(b, m)
    P.add('fur', fr, 3000, texel=1.15)
    GP.frost_trim(P, cl, hem, fr, m)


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


# --- hauberk ---------------------------------------------------------------------------------------------------------
# The same rusted mail as on the picture, over a linen shirt, and his coat is gone but for its back: two frozen tails that hang from the rope. So his
# front is short and light, with both wrapped legs in it, and from behind he still has the drop of ice that he is known by.
# Height, half width, depth in front, depth behind. At the rope at most 0.140 x 0.124, for that lies on it; its two ends hang in front down to z 0.70,
# y -0.16 to -0.19, and the mail stays behind them.
TUNIC = np.array([(1.055, .139, .122, .122), (.985, .158, .134, .134), (.900, .182, .143, .156), (.800, .206, .149, .178), (.700, .226, .156, .198), (.620, .242, .164, .214), (.540, .256, .174, .230), (.440, .270, .186, .246)])
RENTS = ((.16, .150, .17), (np.pi - .10, .150, .15), (1.25, .070, .10), (-1.20, .100, .11), (2.25, .060, .10), (-2.20, .070, .10))
# His coat behind: height, half width, way back. It follows the chains of his own, capeless and narrower than the mail, or one would take him for himself.
TAILS = np.array([(1.085, .088, .136), (1.000, .098, .158), (.900, .110, .190), (.770, .124, .238), (.620, .140, .292), (.480, .152, .340), (.330, .150, .400), (.200, .136, .445), (.110, .118, .470)])


def hauberk(P, b):
    m = GP.Mats(.5)
    GP.irons(m, grime_z=(.50, .66))
    dyed(m, 'lining', 'wool', base='#1d2124', dark='#111315', light='#2b3034', edge='#3d4448', edge_amount=.3)
    dyed(m, 'pad', 'linen', base='#aab1ae', dark='#7b8381', light='#cdd3cf', edge='#e3e8e5', edge_amount=.6, dirt='#30363a', dirt_amount=.8, tint='#7f8f97', tint_amount=.35, grime='#c6d5da', grime_amount=.5, grime_z=(.40, .58), detail=1.0, streaks=.3)
    frozen = dict(base='#34414a', dark='#232c33', light='#485964', tint='#2f3945', edge='#748791', edge_amount=.40, dirt='#0f1316', dirt_amount=.8, detail=.6, streaks=.25, bump=.15)
    dyed(m, 'tails', 'frostwool', **frozen, grime='#9db2bb', grime_amount=.75, grime_z=(.16, .62))
    dyed(m, 'rime', 'frostwool', base='#a9bec7', dark='#7d949f', light='#cddde3', edge='#eaf4f7', edge_amount=.55, tint='#8fa8b4', tint_amount=.3, dirt='#33454f', dirt_amount=.55, detail=.5, macro=5, pattern_dark=.06, streaks=.12, bump=.12)
    dyed(m, 'strap', 'leather', base='#7a5236', dark='#4a3122', light='#9c6e48', edge='#c79c70', detail=1.2)

    legs = ['thigh_L', 'thigh_R']
    a = np.linspace(0, TAU, 400, endpoint=False)
    hem = .535 + ragged(a, 311, .035, .020) + notches(a, RENTS)
    v = np.linspace(0, 1, 120)[:, None]
    skirt = lambda z, inwards=0.0: GP.skirt(a[None] + 0 * z, z, TUNIC, inwards, top=.99, deep=.72, bells=.95)
    low = grid('skirt', b.clear(skirt(1.06 + (hem[None] - 1.06) * v), legs, .024), .015, m.mail)
    top = loft('torso', [(1.00, .137, .119, .120, 0, 0, 2.2), (1.095, .138, .120, .121, 0, 0, 2.2), (1.130, .150, .134, .131, 0, 0, 2.2, -.008), (1.180, .156, .148, .137, 0, 0, 2.25, -.006), (1.270, .156, .152, .140, 0, 0, 2.3),
                         (1.380, .154, .144, .138, 0, .004, 2.3), (1.455, .160, .128, .138, 0, .008, 2.3), (1.505, .146, .124, .134, 0, .010, 2.2), (1.535, .122, .112, .122, 0, .010, 2.1), (1.542, .05, .05, .05, 0, .010, 2)], 110, 84)

    def pulls(p, n):                                                     # the rope gathers the cloth, folds rise from it
        th, z = np.arctan2(p[:, 0], -p[:, 1]), p[:, 2]
        lean = th + .30 * noise.fbm(np.column_stack([np.cos(th), np.sin(th), z * 1.5]), 1.6, 2, 309) + (z - 1.1) * .9 * np.sin(2 * th + 2.4)
        up_ = smoothstep(1.08, 1.15, z) * smoothstep(-.10, .13, 1.30 + .11 * np.sin(5 * th + 1.9) + .04 * np.sin(9 * th) - z)
        return p + n * ((np.abs(np.cos((7 * lean + 1.3 * np.sin(th * 3 + .8)) / 2)) ** .7 - .66) * .028 * up_)[:, None]
    S.deform(top, pulls)
    objs, limbs = [top, low], []
    for s, mm, cuts in (('L', 1, ((.6, .050, .30), (3.7, .035, .25))), ('R', -1, ((5.4, .070, .34), (2.2, .030, .25)))):
        objs.append(S.tube('core', GP.arm_path(b, s, .42), [.076, .092, .084, .074], seg=36, sub=60, mat=m.mail))
        sl, path = sleeve(b, s, m.mail, 'sleeve', .10, 1.00, .014, seed=321 + mm, cuts=cuts, k=.76)
        objs.append(sl)
        limbs.append((path, .040))
    c = K.fuse(objs, .0044, 'mail', 2, m.mail)
    K.displace(c, .008, 3.0, 2, 305, vector=True)
    crest = K.curvature(c, .045)
    paths = [q for q, _ in limbs]

    def rust(q):                                                         # as on the Penitent: under the arms and around the belt, not on shoulders and sleeves. Less of it: he is the cold one
        mixed = noise.fbm(q, 4.6, 2, 377) * 1.5 + .8 * noise.fbm(q, 60, 1, 378)
        return mixed - .10 - .36 * smoothstep(1.31, 1.52, q[:, 2]) - .18 * smoothstep(.97, .80, q[:, 2]) - .85 * smoothstep(.13, .18, np.abs(q[:, 0])) * (q[:, 2] > 1.05)
    GP.mail_cloth(c, .048, .0056, limbs=limbs, other=(m.rusty, rust), broad=1, rows=.6)
    tear = torn(c, np.array((-.066, -.160, 1.275)), .032, 307, .010)     # the one hole of the picture
    GP.worn_mail(c, crest, .06)
    paint(c, m.lining, GP.inside_of(paths, 1.02, .28, .145))
    paint(c, m.lining, tear)
    P.add('mail', c, 6200)

    # The back of his coat, in two tails, each on its own chain.
    t = np.linspace(-1, 1, 120)
    slit = ((.04, .46, .11), (-.55, .10, .16), (.62, .13, .15))
    end = .115 + ragged(t * 1.3, 361, .07, .04) + notches(t, slit) + .05 * np.abs(t) ** 4
    z = 1.085 + (end - 1.085) * np.linspace(0, 1, 190)[:, None]
    q = TAILS[::-1]
    down = smoothstep(1.02, .70, z)
    pleat = (np.abs(np.cos((6.5 * t + 1.3 * np.sin(4 * z) + .9 * np.sin(3 * t)) / 2)) ** .8 - .64) * .034 * (.25 + .75 * down)
    x = t * np.interp(z, q[:, 0], q[:, 1]) + .010 * np.sin(7 * z + 1) * down
    tails = grid('tails', np.stack([x, np.interp(z, q[:, 0], q[:, 2]) - .030 * np.abs(t) ** 2.5 + pleat, z], -1), .014, m.tails, closed=False)
    K.remesh(tails, .0052)
    K.displace(tails, .0030, 12, 3, 317, 'ridged', stretch=(1, 1, .3))
    K.displace(tails, .010, 4, 2, 318, vector=True)
    crust = lambda p: p[:, 2] + .20 * noise.fbm(p, 4.0, 3, 328) + .12 * noise.fbm(p * (1, 1, .16), 15, 3, 329)
    paint(tails, m.rime, lambda p, _n: crust(p) < np.interp(p[:, 0] / .14, t, end) + .15)
    P.add('tails', tails, 1300)

    # The shirt under the mail, pale and stiff with frost: without it rust, dark legs and floor run together.
    hem2 = np.minimum(.455 + ragged(a, 331, .065, .035) + notches(a, [(w, d * .9, k * .8) for w, d, k in RENTS[:2]]), .74)
    z2 = .76 + (hem2[None] - .76) * np.linspace(0, 1, 60)[:, None]
    pad = grid('pad', b.clear(skirt(z2, .022), legs, .008), .012, m.pad)
    K.remesh(pad, .0048)
    K.displace(pad, .0035, 12, 2, 332, 'ridged', stretch=(1, 1, .35))
    P.add('pad', pad, 950, texel=.9)
    for s, mm in (('L', 1), ('R', -1)):
        cuff, _ = sleeve(b, s, m.pad, 'cuff', .80, 1.12, .012, r=-.014, seed=341 + mm, rag=(.055, .030), nv=30, k=.76)
        K.remesh(cuff, .0048)
        K.displace(cuff, .003, 14, 2, 343, 'ridged')
        P.add('cuff_' + s, cuff, 320, texel=.9)

    P.add('collar', GP.rim('collar', GP.ring_path((0, .010, 1.512), .136, .128, 40, dz=.010, lean=.014), m, .019, m.strap), 300, bone='chest', texel=1.1)
    # The shirt is wound around his neck. Without it the black hood goes straight down into the mail, and the crown floats on a black post.
    w = np.linspace(0, TAU, 60, endpoint=False)
    turns = [S.tube('wrap', np.stack([np.sin(w) * .137, .008 - np.cos(w) * .134, z + lean * np.cos(w + at)], 1), .021 + .004 * np.sin(3 * w + at), seg=12, sub=90, closed=True) for z, lean, at in ((1.540, .006, .5), (1.563, -.007, 1.4))]
    wrap = K.fuse(turns, .0044, 'wrap', 1, m.pad)
    K.displace(wrap, .0045, 12, 2, 351, 'ridged', stretch=(.4, .4, 1.6))
    P.add('wrap', wrap, 420, bone='chest')
    # belt of the picture with its ring buckle and its hanging end, above his own rope
    st = GP.belt('belt', (0, .001, 1.135), .150, .138, m, width=.050, thick=.015, buckle=False, hang=0)
    mg.set_mat(st[0], m.strap)
    y = -.158
    st.append(S.tube('ring', [(.030 + np.sin(w) * .042, y, 1.140 + np.cos(w) * .040) for w in np.linspace(0, TAU, 28, endpoint=False)], .0125, seg=10, sub=44, closed=True, mat=m.bronze))
    st.append(S.nail('tongue', (-.014, y - .010, 1.142), (1, 0, 0), .094, .013, seed=3, mat=m.bronze))
    st.append(GP.strap('end', [(.056, y + .004, 1.136), (.080, y - .012, 1.085), (.086, y - .020, .985), (.080, y - .026, .880)], .042, .012, m.strap, up=(0, -1, 0)))
    P.add('belt', st, 850, bone='hips', texel=1.1)


# --- cuirass_bell ----------------------------------------------------------------------------------------------------
BELL = ((1.548, .110), (1.538, .146), (1.505, .190), (1.440, .206), (1.320, .208), (1.200, .222), (1.100, .244), (1.010, .272), (.960, .288))
CRACKS = ((1, ((.078, .950, .034), (.040, 1.06, .026), (.084, 1.17, .020), (.032, 1.28, .014), (.060, 1.37, .004))), (-1, ((-.090, .950, .032), (-.046, 1.05, .024), (-.092, 1.16, .018), (-.05, 1.27, .005))))


def cuirass_bell(P, b):
    """Over his own coat, whose skirts hang out below the lip. Its embers are nearly out: warm light does not go with frost (render/gear.ts).

    Under it he has a jack of dark leather. The bell stands still and his own sleeves do not: they came out between it and the pauldrons."""
    m = GP.Mats(.5)
    m.of('jack', 'leather', base='#8c6852', dark='#5a4335', light='#ab8870', edge='#d2b096', edge_amount=.7, detail=1.2, streaks=.3)
    m.of('cuff', 'linen', base='#b9b2a0', dark='#8b8678', light='#d6d1c2', edge='#e8e4d8', edge_amount=.5, detail=1.0)
    for s, k in (('L', 1), ('R', -1)):
        own = b.copy([f'sleeve_{s}'])
        end = co(own)[:, 2].min()
        S.deform(own, lambda p, n: p + n * .019)
        over = S.tube('yoke', [(k * .060, .004, 1.490), b.J(f'clavicle_{s}', .85), b.J(f'upperarm_{s}', .02), b.J(f'upperarm_{s}', .35)], [.078, .084, .080, .072], seg=24, sub=20)
        arm = K.fuse([own, over], .0056, 'sleeve', 1, m.jack)
        a, d = b.J(f'upperarm_{s}'), unit(b.J(f'forearm_{s}') - b.J(f'upperarm_{s}'))
        S.deform(arm, lambda p, n: p + n * (.006 * np.abs(np.sin(((p - a) @ d) * np.pi / .046)) ** .6)[:, None])      # quilted in rolls across the arm
        K.displace(arm, .003, 7, 3, 520)
        K.finish(arm)
        paint(arm, m.cuff, lambda p, n: p[:, 2] < end + .030 + .012 * noise.fbm(p, 20, 2, 521))
        P.add(f'sleeve_{s}', arm, 1300)
    GP.bell(P, b, m, BELL, .93, .85, .002, CRACKS, (1.560, .146, .136), ((np.array([.200, .008, 1.452]), (.154, .152, .140)), ((-40, 46, 1.0, 0), (32, 74, .955, .022), (54, 108, .90, .042))), glow=.95)
    GP.clapper(P, m, (-.262, .020, .985), .036, .12)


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


# --- sallet ----------------------------------------------------------------------------------------------------------
def sallet(P, b):
    """Nothing stands behind his head, so the tail sweeps back over the nape, as on the picture: from behind and from the side no other helm of his is long."""
    GP.sallet(P, GP.Mats(.35), (.004, 1.745), .114, .128, (.030, .110, .060, .092), [(1.600, .098, .116, .108, 0, .004, 2.2), (1.660, .102, .118, .116, 0, .004, 2.2), (1.720, .100, .114, .116, 0, .004, 2.15), (1.760, .090, .100, .104, 0, .004, 2.1), (1.770, .03, .03, .03, 0, .004, 2)], low=-.128)


# --- mask_wax --------------------------------------------------------------------------------------------------------
def mask_wax(P, b):
    """Over his own mask and his own hood, without the candles; the ribbons fall back over the shoulders. Its wax is warm where his is grey."""
    GP.wax_mask(P, GP.Mats(.35), (-.055, 1.735), (.345, .310, .266), 16, b.tree(['hood', 'cap', 'mask']), (1.64, -.137), [(.012, .008, -.004), (.055, .050, .008), (.100, .120, -.010), (.130, .195, -.055), (.155, .265, -.085), (.180, .325, -.135)])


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


# A knee that comes up takes the mail on it along, whole (penitent_gear.lap).
lap = lambda p: 6 * smoothstep(1.02, .93, p[:, 2]) * smoothstep(.03, .09, np.abs(p[:, 0])) * smoothstep(.02, -.05, p[:, 1])
breast = lambda p: smoothstep(1.02, 1.28, p[:, 2])
KIT = dict(
    hauberk=dict(fn=hauberk, slot='chest', cut='sleeves', spread=4, quality=72, even=.025, sock=True,
                 borrow=dict(mail=['bodice', 'robe', 'sleeve_L', 'sleeve_R', 'thigh_L', 'thigh_R', (['thigh_L', 'thigh_R'], lap)], pad=['robe', 'thigh_L', 'thigh_R'],
                             tails=[('belt', lambda p: 5 * smoothstep(.98, 1.06, p[:, 2])), 'coat'], cuff_L=['sleeve_L'], cuff_R=['sleeve_R'])),
    mantle_frost=dict(fn=mantle_frost, slot='chest', cut='collar', sheet=dict(parts=['cloak', 'drips'], wide=.05),
                      borrow=dict(cloak=[('bodice', up), ('coat', lambda p: 1 - up(p))], fur=['cape', 'star'], ice=['cape', 'star'], clasp=['cape', 'star'], drips=['coat'])),
    cuirass_bell=dict(fn=cuirass_bell, slot='chest', cut='collar', glow=True,
                      borrow=dict(bell=[('bodice', breast), ('belt', lambda p: 1 - breast(p))], embers=[('bodice', breast), ('belt', lambda p: 1 - breast(p))], clapper=['belt'], sleeve_L=['sleeve_L'], sleeve_R=['sleeve_R'])),
    plate_penitent=dict(fn=plate_penitent, slot='chest', cut='collar',
                        borrow=dict(cuirass=['bodice'], fauld=[('robe', front), (['coat', 'robe'], lambda p: 1 - knees(p) - front(p)), (['thigh_L', 'thigh_R'], knees)],
                                    arm_L=['sleeve_L'], arm_R=['sleeve_R'],
                                    strip=[('bodice', up), ('robe', lambda p: 1 - up(p))], mark=['bodice'])),
    greathelm=dict(fn=greathelm, slot='helm', cut='head', sock=True),
    crown_nails=dict(fn=crown_nails, slot='helm', cut='crown'),
    sallet=dict(fn=sallet, slot='helm', cut='head', sock=True),
    mask_wax=dict(fn=mask_wax, slot='helm', cut='crown'),
)

if __name__ == '__main__':
    gear_lib.main('rimebinder', KIT)
