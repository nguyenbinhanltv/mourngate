"""Helms and chests that the Penitent wears over his own body: hauberk, coif, crown_nails, hood_votive, robe_mourner. Stages, sheets and rules: gear_lib.py; plan: docs/gear-on-body.md.

BL="node scripts/slot.mjs blender 1 --max 290 -- /opt/homebrew/bin/blender -b --factory-startup --python-exit-code 1 --python"
$BL tools/blender/characters/penitent_gear.py -- hauberk                # model, bake, weights, GLB, gear.json
$BL tools/blender/characters/penitent_gear.py -- coif                   # after the hauberk: its cape is laid on the finished file
$BL tools/blender/characters/penitent_gear.py -- hauberk high look      # the high mesh on the standing hero
$BL tools/blender/characters/penitent_gear.py -- sheet coif hauberk --clip run:.28

Without cloak, cowl and plate he is only as wide as his cloth: what a piece loses in size it must win in folds, hems and a clear order of light and dark.
"""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import numpy as np  # noqa: E402
from mathutils import Vector  # noqa: E402
from mathutils.bvhtree import BVHTree  # noqa: E402

import mg  # noqa: E402
from mg import noise, scene as S, sculpt as K  # noqa: E402
from mg.util import co, get_attr, normals, set_attr, set_co, smoothstep, unit  # noqa: E402

import gear_lib  # noqa: E402
import gear_parts as GP  # noqa: E402
from gear_parts import cloak, dyed, fur, grid, notches, on_surface, ragged, sleeve, torn, tree_of, turn  # noqa: E402
from penitent_lib import loft, paint  # noqa: E402

TAU = 2 * np.pi
LEGS = ['thigh_L', 'thigh_R', 'cuisse_L', 'cuisse_R']


# --- hauberk ---------------------------------------------------------------------------------------------------------
# The mail hangs from the shoulders, is caught by the belt and falls open below it. Height, half width, depth in front, depth behind.
# At the belt at most 0.200 x 0.185 (his own belt lies on it), at the armpit 0.185: a wider one tears when he lifts the arm (2.3 of the plan).
# Right below the belt his thighs are wider than this: hauberk() pushes the cloth out of them.
SKIRT = np.array([(1.090, .190, .176, .170), (1.000, .196, .182, .177), (.930, .206, .190, .190), (.800, .234, .206, .216), (.700, .257, .222, .238), (.620, .274, .236, .256), (.520, .292, .250, .276)])
# In front and behind it is slit for riding; the other cuts are damage. Angle, height, half width as an angle
SLITS = ((-.10, .215, .150), (np.pi + .12, .185, .140), (1.02, .075, .10), (-1.38, .105, .11), (2.18, .060, .09), (-2.35, .050, .10))


def skirt(a, z, inwards=0.0, table=SKIRT):
    return GP.skirt(a, z, table, inwards)


def hauberk(P, b):
    m = GP.Mats(.5)
    GP.irons(m)
    m.of('lining', 'wool', base='#231c19', dark='#151110', light='#322825', edge='#4a3c35', edge_amount=.3)
    m.of('pad', 'linen', base='#c4b597', dark='#94866a', light='#ded1b4', edge='#ebdfc6', edge_amount=.6, dirt_amount=.8, grime='#6a563f', grime_amount=.5, grime_z=(.48, .62), detail=1.0, streaks=.3)
    m.of('ox', 'ox', base='#732c26', dark='#471b18', light='#8c3b33', edge='#a86b58', edge_amount=.35, grime='#33241c', grime_amount=.65, grime_z=(.32, .74), detail=.8, streaks=.45)
    m.of('strap', 'leather', base='#7a5236', dark='#4a3122', light='#9c6e48', edge='#c79c70', detail=1.2)

    a = np.linspace(0, TAU, 440, endpoint=False)
    hem = .618 + ragged(a, 11, .035, .020) + notches(a, SLITS)
    v = np.linspace(0, 1, 120)[:, None]
    fall = skirt(a[None] + 0 * v, 1.09 + (hem[None] - 1.09) * v)
    low = grid('skirt', b.clear(fall, LEGS, np.interp(fall[..., 2], [.86, .95], [.035, .028])), .016, m.mail)
    top = loft('torso', [(1.03, .186, .172, .166, 0, 0, 2.25), (1.135, .189, .176, .170, 0, 0, 2.25), (1.180, .206, .197, .184, 0, 0, 2.25, -.012), (1.235, .204, .203, .182, 0, 0, 2.25, -.008), (1.330, .189, .200, .172, 0, 0, 2.3),
                         (1.450, .184, .184, .168, 0, .004, 2.35), (1.530, .186, .156, .160, 0, .010, 2.3), (1.578, .160, .136, .146, 0, .012, 2.2), (1.606, .120, .112, .120, 0, .012, 2.1), (1.612, .05, .05, .05, 0, .012, 2)], 110, 84)
    # the belt gathers the cloth: folds rise from it and run out below the shoulder blades, no two alike; higher up it lies smooth over the shoulders
    def pulls(p, n):
        th, z = np.arctan2(p[:, 0], -p[:, 1]), p[:, 2]
        lean = th + .30 * noise.fbm(np.column_stack([np.cos(th), np.sin(th), z * 1.5]), 1.6, 2, 9) + (z - 1.2) * .9 * np.sin(2 * th + .4)
        reach = 1.36 + .13 * np.sin(5 * th + .7) + .05 * np.sin(9 * th)
        up = smoothstep(1.12, 1.20, z) * smoothstep(-.10, .14, reach - z)
        fan = np.abs(np.cos((8 * lean + 1.3 * np.sin(th * 3 + .8)) / 2)) ** .7 - .66
        return p + n * (fan * .034 * up)[:, None]
    S.deform(top, pulls)
    objs, limbs = [top, low], []
    for s, mm, cuts in (('L', 1, ((.5, .055, .30), (3.9, .035, .25))), ('R', -1, ((5.6, .070, .32), (2.4, .030, .25)))):
        objs.append(S.tube('core', GP.arm_path(b, s, .42), [.100, .122, .112, .100], seg=36, sub=60, mat=m.mail))      # closes the sleeve inside
        sl, path = sleeve(b, s, m.mail, 'sleeve', .12, 1.04, .016, seed=21 + mm, cuts=cuts)
        objs.append(sl)
        limbs.append((path, .045))
    c = K.fuse(objs, .0046, 'mail', 2, m.mail)
    K.displace(c, .010, 3.0, 2, 5, vector=True)
    crest = K.curvature(c, .045)                                         # before the rings: only folds
    paths = [q for q, _ in limbs]
    # rust sits where rain and sweat stay, under the arms and around the belt; shoulders and chest are rubbed by straps and plate, the skirt by his
    # legs. There and on the sleeves rust is kept back for the eye as well: they hang in the shade or stretch, and brown on black is a pelt.
    def rust(q):
        mixed = noise.fbm(q, 4.6, 2, 77) * 1.5 + .8 * noise.fbm(q, 60, 1, 78)
        return mixed + .10 - .36 * smoothstep(1.38, 1.60, q[:, 2]) - .18 * smoothstep(1.02, .84, q[:, 2]) - .85 * smoothstep(.16, .22, np.abs(q[:, 0])) * (q[:, 2] > 1.1)
    GP.mail_cloth(c, .048, .0060, limbs=limbs, other=(m.rusty, rust), broad=1, rows=.6)
    tear = torn(c, np.array((-.080, -.215, 1.345)), .036, 7, .012)       # the one hole of the picture

    GP.worn_mail(c, crest)
    paint(c, m.lining, GP.inside_of(paths))
    paint(c, m.lining, tear)
    P.add('mail', c, 6600)

    # What is left of his cloak hangs from the belt behind: the colour of his class, and the only thing on him that streams when he runs or evades. The
    # chain of his own tabard moves it. It lies on the mail as far as that reaches, and falls straight from there.
    behind, lie, tall = tree_of(c), [], np.array([1.10, 1.03, .92, .78, .64, .50, .34])
    for h in tall:
        hits = [q[1] for q in (behind.ray_cast(Vector((x, 1, h)), Vector((0, -1, 0)))[0] for x in np.linspace(-.125, .125, 9)) if q is not None]
        fall = lie[-1] + .006 if lie else 0
        lie.append(max(fall, np.percentile(hits, 85) + np.interp(h, [.9, 1.05], [.016, .004])) if len(hits) > 6 else fall)
    t = np.linspace(-1, 1, 110)
    end = .345 + ragged(t * 1.3, 61, .07, .045) + notches(t, ((.16, .27, .15), (-.60, .13, .22), (.86, .20, .30)))
    z = 1.10 + (end - 1.10) * np.linspace(0, 1, 170)[:, None]
    down = smoothstep(1.06, .60, z)
    x = t * np.interp(z, tall[::-1], [.112, .128, .126, .132, .122, .108, .096]) + .010 * np.sin(9 * z + 1) * down
    pleat = (np.abs(np.cos((7.5 * t + 1.5 * np.sin(4 * z) + .9 * np.sin(3 * t)) / 2)) ** .8 - .64) * .034 * (.25 + .75 * down)
    rag = grid('rag', np.stack([x, np.interp(z, tall[::-1], lie[::-1]) - .010 * t ** 2 + pleat, z], -1), .013, m.ox, closed=False)
    K.remesh(rag, .0050)
    K.displace(rag, .0028, 14, 3, 17, 'ridged', stretch=(1, 1, .3))
    K.displace(rag, .010, 4, 2, 18, vector=True)
    paint(rag, m.pad, lambda p, _n: p[:, 2] < np.interp(p[:, 0] / .115, t, end) + .034 + .030 * noise.fbm(p, 26, 2, 19))      # pale ends, as his cloak has
    P.add('rag', rag, 900)

    # padding of dirty linen under the mail: a pale torn line that parts the rust from the dark legs and from the steel of the arms
    hem2 = np.minimum(.532 + ragged(a, 31, .070, .040) + notches(a, [(x, d * .92, w * .8) for x, d, w in SLITS[:2]]), .80)
    pad = grid('pad', skirt(a[None] + 0 * v[:60], .82 + (hem2[None] - .82) * np.linspace(0, 1, 60)[:, None], .026), .013, m.pad)
    K.remesh(pad, .0050)
    K.displace(pad, .0035, 12, 2, 32, 'ridged', stretch=(1, 1, .35))
    P.add('pad', pad, 1000, texel=.9)
    for s, mm in (('L', 1), ('R', -1)):
        cuff, _ = sleeve(b, s, m.pad, 'cuff', .84, 1.17, .013, r=-.020, seed=41 + mm, rag=(.060, .030), nv=30)
        K.remesh(cuff, .0050)
        K.displace(cuff, .003, 14, 2, 43, 'ridged')
        P.add('cuff_' + s, cuff, 330, texel=.9)

    # rolled leather collar, wider than on the picture: under a helm nobody would see that one
    P.add('collar', GP.rim('collar', GP.ring_path((0, .012, 1.582), .150, .139, 40, dz=.012, lean=.018), m, .021, m.strap), 420, bone='chest', texel=1.1)
    # the ring buckle and the hanging end of the picture, on a strap above his own belt
    st = GP.belt('belt', (0, .002, 1.140), .197, .184, m, width=.058, thick=.016, buckle=False, hang=0)
    mg.set_mat(st[0], m.strap)
    y = -.206
    st.append(S.tube('ring', [(np.sin(t) * .047, y, 1.148 + np.cos(t) * .044) for t in np.linspace(0, TAU, 28, endpoint=False)], .0135, seg=10, sub=44, closed=True, mat=m.bronze))
    st.append(S.nail('tongue', (-.050, y - .010, 1.150), (1, 0, 0), .105, .014, seed=3, mat=m.bronze))
    st.append(GP.strap('end', [(.030, y + .004, 1.142), (.056, y - .020, 1.090), (.062, y - .030, .985), (.056, y - .034, .880)], .046, .012, m.strap, up=(0, -1, 0)))
    P.add('belt', st, 900, bone='hips', texel=1.1)


# --- coif ------------------------------------------------------------------------------------------------------------
HOOD = [(1.578, .100, .118, .108, 0, 0, 2.2), (1.615, .113, .132, .126, 0, 0, 2.2), (1.690, .119, .136, .145, 0, 0, 2.2), (1.755, .123, .138, .151, 0, 0, 2.15), (1.800, .124, .137, .148, 0, 0, 2.1), (1.822, .119, .131, .142, 0, 0, 2.1),
        (1.845, .120, .130, .143, 0, .002, 2.1), (1.875, .101, .108, .123, 0, .006, 2.05), (1.898, .064, .066, .080, 0, .012, 2), (1.908, .02, .02, .025, 0, .016, 2)]


def cape(b, m, skin, nu=260, nv=64, nt=18):
    """Mail that spreads from the hood over the shoulders. It lies on the finished hauberk: rays from the middle of the chest find the outermost cloth
    there. Its upper edge lies close around the hood, low under the chin and high behind, and goes along with the head."""
    tree = gear_lib.worn_tree('penitent', 'hauberk')
    c0 = np.array([0, .012, 1.42])
    a = np.linspace(0, TAU, nu, endpoint=False)
    side = np.sin(a) ** 2
    hem = np.radians(4 - 2.5 * np.cos(a) + 31 * side) + ragged(a, 51, .13, .07) + notches(a, ((.62, .16, .16), (-1.05, .17, .14), (2.5, .15, .15), (-2.75, .22, .13), (1.75, .10, .12)))
    e = np.radians(51) + (hem - np.radians(51)) * np.linspace(0, 1, nv)[:, None]
    d = np.stack([np.cos(e) * np.sin(a), -np.cos(e) * np.cos(a), np.sin(e)], -1)
    lie = np.zeros(e.shape)
    for i in np.ndindex(e.shape):
        hit = tree.ray_cast(Vector(c0 + d[i] * .7), Vector(-d[i]), .62)[0]
        lie[i] = np.linalg.norm(np.array(hit) - c0) if hit is not None else 0
    # beside the neck it does not sink in between hood and shoulder: from the camera that trench would be a black ring, and the head a pot standing in it
    fill = np.interp(np.degrees(e), [30, 45, 52], [0, .030, .045]) * np.maximum(side, .7 * (np.cos(a) < 0))
    lie = np.maximum(lie + .026, np.interp(np.degrees(e), [30, 45, 52], [.10, .215, .245]) + fill)
    for n, axis in ((4, 0), (7, 1)):                                     # a stretched skin over what pushes from below, not a print of it
        at = np.arange(lie.shape[axis])
        lie = np.max([np.take(lie, (at + k) % nu if axis else np.clip(at + k, 0, nv - 1), axis) for k in range(-n, n + 1)], 0)
    for _ in range(8):
        lie = np.maximum((lie + np.roll(lie, 3, 1) + np.roll(lie, -3, 1)) / 3, lie - .004)
        lie[1:-1] = (lie[:-2] + 2 * lie[1:-1] + lie[2:]) / 4
    way = np.linspace(0, 1, nv)[:, None]
    fold = (np.abs(np.cos((9 * a[None] + 1.4 * np.sin(2 * a[None] + 1) + .8 * way) / 2)) ** .8 - .64) * .026 * smoothstep(.1, 1, way) * (1 + .5 * np.sin(4 * a + 1))
    lie = lie - .010 * smoothstep(.72, 1, way)                           # the hem lies down again, or it stands off the shoulders like epaulettes
    low = c0 + d * (lie + fold)[..., None]
    out = np.stack([np.sin(a), -np.cos(a), 0 * a], 1)
    z = 1.690 - .062 * np.cos(a) + .022 * side                           # 1.63 under the chin, 1.71 at the cheeks, 1.75 behind
    top = np.array([on_surface(skin, (o[0] * .4, o[1] * .4, h), -o) + o * .010 for o, h in zip(out, z)])
    t = np.linspace(0, 1, nt, endpoint=False)[:, None, None]
    c1, c2 = top + out * .008 + (0, 0, -.034), low[0] + (low[0] - low[2]) * 1.5
    neck = (1 - t) ** 3 * top + 3 * (1 - t) ** 2 * t * c1 + 3 * (1 - t) * t ** 2 * c2 + t ** 3 * low[0]
    neck = neck + out * (np.sin(t * TAU * 1.5 + 1.2 * np.sin(2 * a[None, :, None] + 1)) * .006 * np.sin(t * np.pi))     # it bunches around the neck
    ob = grid('cape', np.concatenate([neck, low]), .013, m.mail)
    K.remesh(ob, .0044)
    K.smooth(ob, 1)
    return ob


FACE = (1.735, .066, .068, .100)                                         # height of the middle, half width, how far up and down


def face(x, z):
    """Opening for the face: below 1 inside. Straight under the cord and narrow at the chin; seen from above, a round one is a gaping mouth."""
    zc, w, up, down = FACE
    k = np.where(z > zc, 3.4, 2.1)
    return (np.abs(x / w) ** k + np.abs((z - zc) / np.where(z > zc, up, down)) ** k) ** (1 / k)


def worn(ob, ring, amp, m, lining, light, limbs=(), deep=None):
    """Rings, then light and dark by the folds: bright where the mail rubs, dirt in the valleys. deep: how much of the dirt a place takes."""
    crest = K.curvature(ob, .030)
    GP.mail_cloth(ob, ring, amp, limbs=limbs, broad=1, rows=.55)                 # it lies on the hauberk, and beside that one it must not be a dark bib
    p, n = co(ob), normals(ob)
    ridge, valley = np.clip(crest * 2.4, 0, 1), np.clip(-crest * 3.0, 0, 1) * (1 if deep is None else deep(p))
    set_attr(ob, 'mg_edge', np.clip(get_attr(ob, 'mg_edge') * (.55 + .45 * ridge + light(p, n)) * (1 - .6 * valley), 0, 1))
    set_attr(ob, 'mg_cav', np.clip(get_attr(ob, 'mg_cav') * 1.2 + valley, 0, 2))
    if lining:
        paint(ob, m.lining, lining)
    return ob


def coif(P, b):
    m = GP.Mats(.35)
    m.of('mail', 'steel', base='#5b6063', dark='#383c40', light='#7d8283', edge='#dcd8cc', edge_amount=.95, edge_lo=.0, edge_hi=1.0, edge_metal=.50, metal=.45, rough=.45, dirt='#141415', dirt_amount=.95, detail=.35, macro=5, patina='#5d3b28', patina_amount=.26, patina_scale=5, streaks=.15, scratches=0)
    m.of('lining', 'wool', base='#1a1615', dark='#100d0d', light='#272120', edge='#3a312d', edge_amount=.2)
    m.of('strap', 'leather', base='#80573a', dark='#4e3423', light='#a4744c', edge='#cfa478', detail=.5)
    m.of('seam', 'leather', base='#4e3627', dark='#2f1f16', light='#6b4a34', edge='#94704f', detail=.5)      # quieter than the cord: that one is the accent
    hood = loft('hood', HOOD, 96, 90, mat=m.mail)

    def hang(p, n):
        th = np.arctan2(p[:, 0], -p[:, 1])
        k = smoothstep(1.80, 1.66, p[:, 2]) * smoothstep(.55, 1.25, np.abs(th))      # drawn together by the cord, then free; the face stays clean
        return p + n * ((np.abs(np.cos((11 * th + 1.1 * np.sin(2 * th + .5)) / 2)) ** .8 - .64) * .012 * k)[:, None]
    S.deform(hood, hang)
    K.remesh(hood, .0042)
    K.displace(hood, .004, 5, 2, 61, vector=True)
    skin = tree_of(hood)
    t = np.linspace(0, TAU, 40, endpoint=False)
    way = np.stack([np.sin(t), np.cos(t)], 1) * .02
    way = way / face(way[:, 0], FACE[0] + way[:, 1])[:, None] * 1.06     # out to the edge of the opening
    rim = np.array([on_surface(skin, (x, -.5, FACE[0] + z), (0, 1, 0)) for x, z in way]) + (0, -.001, 0)
    turns = np.linspace(0, 2 * TAU, 90, endpoint=False)                  # wound twice around the brow
    q = [on_surface(skin, (np.sin(w) * .4, -np.cos(w) * .4, z), (-np.sin(w), np.cos(w), 0)) + np.array([np.sin(w), -np.cos(w), 0]) * .007
         for w, z in zip(turns, 1.816 + .008 * np.cos(turns) + .0105 * np.sin(turns / 2 + .4))]
    def hollow(p, n):                                                    # not deeper: behind it stands the neck of the hauberk (y -0.077), which does not turn with the head
        return p + np.array([0, 1, 0]) * (np.minimum(.046, np.maximum(0, -.092 - p[:, 1])) * smoothstep(1.06, .88, face(p[:, 0], p[:, 2])) * (p[:, 1] < -.05))[:, None]
    S.deform(hood, hollow)
    K.remesh(hood, .0040)
    pocket = lambda p, n: (face(p[:, 0], p[:, 2]) < .99) & (p[:, 1] < -.03)
    worn(hood, .036, .0042, m, None, lambda p, n: .25 + .30 * smoothstep(1.78, 1.90, p[:, 2]))
    paint(hood, m.void, pocket)
    P.add('hood', hood, 1400, bone='head')
    P.add('trim', [GP.rim('rim', rim, m, .0085, m.seam), GP.cord('cord', q, m, .0088, m.strap),
                   S.nail('stud', on_surface(skin, (0, -.5, 1.823), (0, 1, 0)) + (0, -.020, 0), (0, 1, 0), .035, .020, seed=4, mat=m.bronze)], 760, bone='head', texel=1.2)
    P.add('cape', worn(cape(b, m, skin), .044, .0044, m, lambda p, n: ((p - np.array([0, .012, 1.42])) * n).sum(1) < 0, lambda p, n: .30 * smoothstep(1.50, 1.66, p[:, 2]),
                        deep=lambda p: .35 + .65 * smoothstep(1.64, 1.56, p[:, 2])), 1250)


# --- hood_votive -----------------------------------------------------------------------------------------------------
COWL = [(1.580, .106, .126, .112, 0, 0, 2.2), (1.615, .122, .150, .134, 0, 0, 2.2), (1.690, .125, .150, .144, 0, 0, 2.2), (1.760, .131, .142, .151, 0, 0, 2.2), (1.820, .129, .136, .148, 0, 0, 2.15), (1.865, .114, .120, .136, 0, .002, 2.1),
        (1.896, .080, .084, .104, 0, .010, 2), (1.912, .03, .03, .04, 0, .018, 2)]
# The peak of the hood is limp. It falls back and to his left, through the gap that is broken out of the wheel (from x 0.08, z 1.98 to x 0.20, z 1.88), and
# hangs down behind it. In front of the wheel nobody behind him would see it, and straight up it would be the cone that the art bible forbids.
PEAK = np.array([(-.012, .000, 1.812), (.018, .070, 1.862), (.066, .136, 1.892), (.122, .196, 1.886), (.160, .238, 1.836), (.174, .250, 1.778), (.168, .244, 1.727)])
ARCH = (1.716, .076, .124)                                              # opening for the face: height where the arch springs, half width, rise


def mouth(x, z):
    """Below 1 inside the opening: a pointed arch on straight sides, open into the collar. Closed under the chin a rolled rim is a pair of lips."""
    zc, w, up = ARCH
    return np.abs(x) / w + (np.maximum(z - zc, 0) / up) ** 1.7


def hood_votive(P, b):
    m = GP.Mats(.35)
    m.of('hood', 'ox', base='#692721', dark='#3d1714', light='#7c322a', edge='#9a5343', edge_amount=.45, var=.7, dirt='#1c0a09', dirt_amount=.9, detail=.5, pattern_scale=1.4, streaks=.3)
    m.of('hem', 'ox', base='#3a1815', dark='#230e0d', light='#4d211c', edge='#75402f', edge_amount=.5, dirt='#120706', dirt_amount=.9, detail=.5)
    shell = loft('hood', COWL, 96, 90, mat=m.hood)
    K.remesh(shell, .0045)
    skin = tree_of(shell)
    zc, w, up = ARCH
    u, leg = np.linspace(-1, 1, 41) * 1.10, np.linspace(1.592, zc, 8)[:-1]
    way = np.concatenate([[(-1.10 * w, z) for z in leg], np.stack([u * w, zc + up * (1.10 - np.abs(u)) ** (1 / 1.7)], 1), [(1.10 * w, z) for z in leg[::-1]]])
    rim = np.array([on_surface(skin, (x, -.5, z), (0, 1, 0)) for x, z in way])
    brow = smoothstep(zc, zc + up, way[:, 1])
    rim[:, 1] -= .003 + .020 * brow                                      # it stands out over the brow, and what is below it lies in its shadow
    band = np.column_stack([.0115 + .0015 * np.sin(np.arange(len(way)) * .9) + .003 * brow, .0135 + .0065 * brow])
    # deep under the brow; lower down the neck of the chest stands behind it (y -0.077), which does not turn with the head
    S.deform(shell, lambda p, n: p + np.array([0, 1, 0]) * (np.maximum(0, np.interp(p[:, 2], [1.745, 1.82], [-.092, -.045]) - p[:, 1]) * smoothstep(1.10, .90, mouth(p[:, 0], p[:, 2])) * (p[:, 1] < -.05))[:, None])
    peak = S.tube('peak', PEAK, [(.098, .098), (.088, .082), (.072, .058), (.058, .044), (.050, .036), (.040, .026), (.014, .010)], seg=36, sub=70, up=(0, 0, 1))
    ob = K.fuse([shell, S.tube('brim', rim, band, seg=16, sub=110, up=(0, -1, 0)), peak], .0046, 'hood', 3, m.hood)
    K.smooth(ob, 10, .5, keep_volume=False, mask=lambda p, n: smoothstep(.03, .10, p[:, 1]) * smoothstep(1.80, 1.86, p[:, 2]) * smoothstep(.20, .12, p[:, 1]))      # the peak grows out of the hood, it is not set upon it
    open_ = lambda p: smoothstep(1.05, 1.30, mouth(p[:, 0], p[:, 2])) + (p[:, 1] > -.05)      # no folds in the face

    def folds(p, n):
        s, far, ang, _ = GP._along(p, PEAK)
        tail = smoothstep(.05, .13, s) * smoothstep(.115, .09, far)
        th = np.arctan2(p[:, 0], -p[:, 1])
        body = smoothstep(1.86, 1.72, p[:, 2]) * smoothstep(.75, 1.25, np.abs(th)) * (1 - tail)
        sag = .012 * smoothstep(1.60, 1.70, p[:, 2]) * np.cos((p[:, 2] - 1.70 + .05 * np.cos(th)) * 62) * smoothstep(2.0, 2.7, np.abs(th))      # cloth that slid down behind lies in rolls
        pleat = (np.abs(np.cos((9 * th + 1.6 * np.sin(2 * th + .8) + 6 * (p[:, 2] - 1.7)) / 2)) ** .8 - .64) * .021
        # an empty bag of cloth: long creases that wander, and short ones across it where it was bent over the wheel
        wander = 1.5 * noise.fbm(np.column_stack([s * 7, np.cos(ang) * .8, np.sin(ang) * .8]), 1.0, 2, 83)
        twist = (np.abs(np.cos((3 * ang + 9 * s + 3 * wander) / 2)) ** .7 - .66) * .022
        kink = np.abs(np.cos(s * 78 + 1.6 * np.sin(ang + .6) + 2 * wander)) ** .8 * -.011 * np.exp(-((s - .235) / .055) ** 2)
        return p + n * ((pleat + sag * .5) * body + (twist + kink) * tail)[:, None]
    S.deform(ob, folds)
    K.remesh(ob, .0042)
    K.displace(ob, .0030, 11, 3, 81, 'ridged', stretch=(1, 1, .5), mask=lambda p, n: np.clip(open_(p), 0, 1))
    K.displace(ob, .0050, 5, 2, 82, vector=True)
    lit = tree_of(ob)
    K.finish(ob)
    # A dark hem: as light as the hood it would frame the hole in red, and that again is a mouth.
    paint(ob, m.hem, lambda p, n: (mouth(p[:, 0], p[:, 2]) < 1.34) & (p[:, 1] < -.05))
    paint(ob, m.void, lambda p, n: (mouth(p[:, 0], p[:, 2]) < .97) & (p[:, 1] < -.03))
    P.add('hood', ob, 1980, bone='head')
    # The four candles of the bag, further apart: from the camera of the game they must stay four points of light. The tallest over the brow.
    candles = [((.002, -.066, 2), .0190, .098, (0, -.08)), ((-.066, -.046, 2), .0175, .062, (-.16, -.05)), ((.070, -.040, 2), .0180, .048, (.15, -.04)), ((-.020, .034, 2), .0175, .078, (-.06, .08))]
    # One broad cake of wax and four runs, two over the brow as in the bag, no two alike: seven of one length around it were a starfish from the camera.
    pools = [((.002, -.034, 2), .072), ((-.054, -.040, 2), .048), ((.058, -.036, 2), .048), ((-.014, .028, 2), .050)]
    runs = [((-.024, -.100, 2), .088, .0110), ((.028, -.100, 2), .036, .0095), ((.092, -.044, 2), .070, .0100), ((-.052, .056, 2), .034, .0095)]
    wax, flames = GP.candle_crust(lit, candles, pools, runs, m)
    P.add('wax', wax, 1130, bone='head', texel=1.15)
    P.add('flames', flames, 200, bone='head', texel=1.2)


# --- crown_nails ------------------------------------------------------------------------------------------------------
def windings(p, wide=.056, lap=.0080):
    """Strips of cloth wound around a head, as metres outwards: every turn lies over the one below it and ends in a lip. One layer runs around the brow,
    a second one crosses it at the sides."""
    th, x = np.arctan2(p[:, 0], -p[:, 1]), np.hypot(p[:, 0], p[:, 1] - .01)
    way = np.where(p[:, 2] > 1.76, .15 * np.arctan2(x, p[:, 2] - 1.76), .2356 + 1.76 - p[:, 2])      # from the top of the head down over the cloth
    step = lambda s: (lambda f: smoothstep(0, .10, f) * (1 - .75 * f))(np.mod(s, 1))
    one = step((way + .020 * np.sin(th + .7) + .009 * np.sin(2 * th + 2)) / wide)
    two = step((way * .74 + .085 * np.abs(th) + .02) / wide) * smoothstep(.55, 1.0, np.abs(th)) * smoothstep(2.9, 2.4, np.abs(th))
    # Inside the crown the cloth is plain: turns that close on the top of the head are a scribble in a ring from the camera.
    return np.maximum(one, two * 1.25) * lap * smoothstep(1.866, 1.836, p[:, 2])


def crown_nails(P, b):
    m, f = GP.Mats(.35), b.frame()
    m.of('wrap', 'wool', base='#352e2b', dark='#241f1d', light='#463e39', edge='#5b5147', edge_amount=.8, edge_lo=.15, edge_hi=.6, tint='#2b201b', dirt='#0c0a09', dirt_amount=.95, detail=.5, pattern_scale=1.4, streaks=.2)
    head = loft('head', HOOD, 96, 90, mat=m.wrap)
    K.remesh(head, .0042)
    S.deform(head, lambda p, n: p + n * (windings(p) - .003)[:, None])
    K.displace(head, .0025, 9, 2, 71, vector=True)
    # The cloth parts over the eyes, right under the crown: one dark slit, or it would be a bandaged ball.
    slit = lambda p: np.abs((p[:, 0] - .004) / .078) ** 2.6 + np.abs((p[:, 2] - 1.722 - .06 * p[:, 0]) / .021) ** 2.6
    S.deform(head, lambda p, n: p + np.array([0, 1, 0]) * (np.minimum(.040, np.maximum(0, -.092 - p[:, 1])) * smoothstep(1.25, .7, slit(p)) * (p[:, 1] < -.05))[:, None])
    K.finish(head)
    paint(head, m.void, lambda p, n: (slit(p) < 1.0) & (p[:, 1] < -.03))
    P.add('head', head, 760, bone='head')
    iron, nails, wax = GP.nail_crown(f, m, back=.184)                    # the rim of the wheel stands 0.02 behind that
    P.add('iron', iron, 1240, bone='head', texel=1.1)
    P.add('nails', nails, 930, bone='head', texel=1.2)
    P.add('wax', wax, 420, bone='head', texel=1.1)


# --- sallet ----------------------------------------------------------------------------------------------------------
def sallet(P, b):
    """The wheel behind his head ends the tail at y 0.17 and z 1.70, so it goes out to the sides instead."""
    GP.sallet(P, GP.Mats(.35), (.000, 1.775), .129, .143, (.052, .012, .050, .066), [(1.578, .100, .118, .108, 0, 0, 2.2), (1.615, .111, .128, .122, 0, 0, 2.2), (1.690, .114, .130, .130, 0, 0, 2.2), (1.750, .112, .126, .130, 0, 0, 2.15), (1.790, .100, .112, .115, 0, 0, 2.1), (1.800, .03, .03, .03, 0, 0, 2)])


# --- mask_wax --------------------------------------------------------------------------------------------------------
def mask_wax(P, b):
    """Over a head wound in dark cloth, like that under his crown. The wheel stands close behind him: so his ribbons fly out to the sides, over the shoulders."""
    m = GP.Mats(.35)
    m.of('wrap', 'wool', base='#352e2b', dark='#241f1d', light='#463e39', edge='#5b5147', edge_amount=.8, edge_lo=.15, edge_hi=.6, tint='#2b201b', dirt='#0c0a09', dirt_amount=.95, detail=.5, pattern_scale=1.4, streaks=.2)
    head = loft('head', HOOD, 96, 90, mat=m.wrap)
    K.remesh(head, .0042)
    S.deform(head, lambda p, n: p + n * (windings(p) - .003)[:, None])
    S.deform(head, lambda p, n: p + np.array([0, 1, 0]) * np.maximum(0, -.088 - p[:, 1])[:, None])      # flat in front: there is the mask
    K.displace(head, .0025, 9, 2, 71, vector=True)
    K.finish(head)
    P.add('head', head, 700, bone='head')
    GP.wax_mask(P, m, (-.055, 1.762), (.365, .335, .305), 18, tree_of(head), (1.70, -.172), [(.012, .006, -.004), (.055, .030, .010), (.120, .070, .008), (.195, .100, -.022), (.270, .125, -.040), (.325, .135, -.065)])


# --- robe_mourner ----------------------------------------------------------------------------------------------------
# As SKIRT: height, half width, depth in front, depth behind. No wider than the mail down to z 0.80, for his bells hang there; below them it flares.
GOWN = np.array([(1.100, .194, .180, .172), (1.000, .200, .186, .180), (.930, .210, .194, .194), (.800, .240, .212, .226), (.700, .272, .238, .260), (.620, .297, .262, .287), (.520, .322, .286, .312), (.400, .348, .308, .336)])
# Middle, half width (angles), how far it lies outside of the others, hem, borrowed from. A closed skirt tears in the run (2.3 of the plan): front and
# back hang on the chains of his tabard, the sides on the thighs. The front swings away from the leg that comes forward: so the sides reach around that leg
# to its inside, under the front, and in the slit one sees wool. Overlapping by 0.06 only, his thighs stood there in 587 of 2,624 views.
# In a long stride the bells still show through the left side as a speck or two. Wool that goes along with them lets the thigh through instead (659 views).
PANELS = dict(front=(0, .95, .013, .425), back=(np.pi, .98, .013, .400), side_L=(1.36, 1.22, 0, .450), side_R=(-1.36, 1.22, 0, .445))


def panel(b, m, name):
    mid, half, out, low = PANELS[name]
    seed = 200 + 10 * list(PANELS).index(name)
    t = np.linspace(-1, 1, 150)
    # torn at the corners first: they drag on the ground when he kneels
    hem = low + ragged(t * 1.4 + mid, seed, .050, .028) + .035 * np.abs(t) ** 5 + notches(t, ((.42, .11, .10), (-.55, .16, .09), (-.05, .06, .08)) if name in ('front', 'back') else ((.25, .13, .09), (-.4, .06, .07)))
    v = np.linspace(0, 1, 130)[:, None]
    z = 1.10 + (hem[None] - 1.10) * v
    lay = skirt(mid + half * t[None] + 0 * v, z, -out * smoothstep(1.08, .96, z), GOWN)
    ob = grid(name, b.clear(lay, LEGS, np.interp(z, [.86, .95], [.035, .028]) + out * .6), .013, m.wool, closed=False)
    K.remesh(ob, .0052)
    K.displace(ob, .0035, 9, 3, seed + 1, 'ridged', stretch=(1, 1, .3), mask=lambda p, n: smoothstep(1.0, .85, p[:, 2]))
    K.displace(ob, .010, 3.4, 2, seed + 2, vector=True, mask=lambda p, n: smoothstep(1.05, .85, p[:, 2]))
    return paint(ob, m.lining, lambda p, n: np.einsum('ij,ij->i', p[:, :2] - (0, .01), n[:, :2]) < -.25 * np.linalg.norm(p[:, :2], axis=1))


def trumpet(b, s, m, seed):
    """Sleeve of a mourner: 0.19 wide above the elbow, 0.36 at its mouth. Above it ends on the first third of the forearm, so that the chain around it
    stays his; below it hangs on to the wrist. That long corner is the outline of the robe."""
    q = S.spline(GP.arm_path(b, s, 1.95), 260)
    d = unit(np.gradient(q, axis=0))
    way = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(q, axis=0), axis=1))])
    t0, t1, t2 = (np.linalg.norm(q - j, axis=1).argmin() for j in (b.J(f'upperarm_{s}', 0), b.J(f'upperarm_{s}', 1), b.J(f'forearm_{s}', .95)))
    share = np.interp(way, [way[0], way[t0], way[t1], way[t2]], [-.4, 0, 1, 1.95])      # 0 shoulder, 1 elbow, 2 wrist
    mm = 1 if s == 'L' else -1
    a = np.linspace(0, TAU, 170, endpoint=False)                         # 0 is the side that hangs, on towards the front
    c, sn = np.cos(a)[None], np.sin(a)[None]
    end = 1.38 + .56 * (.5 + .5 * np.cos(a)) ** 1.3 - ragged(a, seed, .13, .07) - notches(a, ((.35, .22, .16), (2.5, .12, .16), (-1.2, .16, .14)))
    f = .02 + (end[None] - .02) * np.linspace(0, 1, 120)[:, None]
    w = np.interp(f, share, way)
    C, D = (np.stack([np.interp(w, way, x[:, i]) for i in range(3)], -1) for x in (q, d))
    D = unit(D)
    # With the elbow bent, as in every pose of the game, the back of the forearm is its underside. So the sleeve hangs from down to behind.
    lean = np.interp(f, [.5, 1.3], [0, 1])[..., None]
    down = np.array([-mm * .62, 0, -.78]) * (1 - lean) + np.array([-mm * .42, .62, -.56]) * lean
    below = unit(down - D * (D * down).sum(-1, keepdims=True))
    front = np.cross(D, below) * mm
    front *= np.sign(front[..., 1:2] + 1e-9) * -1
    rad = np.interp(f, [0, .30, .60, .95, 1.30, 1.86], [.124, .110, .098, .108, .138, .166])
    hang = np.interp(f, [.5, 1.0, 1.4, 1.86], [0, .014, .034, .040]) * np.clip(c, 0, 1) ** 1.3
    long_ = (np.abs(np.cos((6 * a[None] + 1.1 + .8 * f + 1.2 * np.sin(2 * a[None] + seed)) / 2)) ** .8 - .64) * .050 * smoothstep(.55, 1.75, f)
    rolls = (np.abs(np.cos((f * 7.0 + .6 * np.sin(a[None] + 1) + .3 * np.sin(2 * a[None])) * np.pi / 2)) ** .8 - .64) * .007 * np.interp(f, [.4, .7, 1.0, 1.25], [0, 1, 1, 0])      # only in the bend; crossed by the long folds, rolls are a quilt
    out = c[..., None] * below + sn[..., None] * front
    return grid('trumpet', C + out * (rad + hang + long_ + rolls)[..., None], .013, m.wool), q[max(0, t0 - 10):]


def robe_mourner(P, b):
    m = GP.Mats(.5)
    # Lighter than in the bag: grey-violet wool of its tone is the colour of the floor. Nearly grey here: the cold fill light of the game brings the violet.
    wool = dict(edge_amount=.75, edge_lo=.05, edge_hi=.8, var=.8, dirt='#17141a', dirt_amount=.8, grime='#4a3d33', grime_amount=.55, grime_z=(.40, .72), detail=.6, streaks=.25)
    m.of('wool', 'wool', **wool, base='#827f85', dark='#59575b', light='#9f9b9f', edge='#cfcbce', tint='#756b68')
    m.of('hood', 'wool', **wool, base='#8c8a8f', dark='#605e63', light='#aaa7aa', edge='#dad6d8', tint='#766d6a')
    m.of('lining', 'wool', base='#29242e', dark='#19161c', light='#37313c', edge='#4d4553', edge_amount=.3)
    m.of('stole', 'linen', base='#c2b594', dark='#8d8065', light='#ddd0b1', edge='#ece1c8', edge_amount=.6, dirt_amount=.8, grime='#6a563f', grime_amount=.45, grime_z=(.48, .70), detail=.9, streaks=.3)
    m.of('red', 'ox', base='#8c2c22', dark='#571a15', light='#a63b2d', edge='#c06a52', edge_amount=.4)

    top = loft('torso', [(1.000, .186, .172, .166, 0, 0, 2.25), (1.110, .188, .175, .168, 0, 0, 2.25), (1.180, .200, .192, .180, 0, 0, 2.25, -.010), (1.250, .200, .200, .182, 0, 0, 2.25, -.006), (1.330, .190, .200, .176, 0, 0, 2.3),
                         (1.450, .184, .186, .172, 0, .004, 2.35), (1.530, .186, .160, .164, 0, .010, 2.3), (1.578, .160, .138, .148, 0, .012, 2.2), (1.606, .120, .112, .120, 0, .012, 2.1), (1.612, .05, .05, .05, 0, .012, 2)], 120, 90, mat=m.wool)

    def gathers(p, n):                                                   # the rope draws the wool together: folds run up from it and die on the chest
        th, z = np.arctan2(p[:, 0], -p[:, 1]), p[:, 2]
        lean = th + .30 * noise.fbm(np.column_stack([np.cos(th), np.sin(th), z * 1.5]), 1.6, 2, 109) + (z - 1.2) * .7 * np.sin(2 * th + 1.4)
        up = smoothstep(1.12, 1.20, z) * smoothstep(-.10, .16, 1.42 + .10 * np.sin(5 * th + 2.7) - z)
        return p + n * ((np.abs(np.cos((9 * lean + 1.1 * np.sin(th * 3 + .8)) / 2)) ** .7 - .66) * .034 * up)[:, None]
    S.deform(top, gathers)
    objs, paths = [top], []
    for s, seed in (('L', 141), ('R', 151)):
        objs.append(S.tube('core', GP.arm_path(b, s, .62), [.100, .116, .098, .088], seg=36, sub=60))       # closes the sleeve inside
        sl, path = trumpet(b, s, m, seed)
        objs.append(sl)
        paths.append(path)
    robe = K.fuse(objs, .0050, 'robe', 2, m.wool)
    K.displace(robe, .009, 3.2, 2, 105, vector=True)
    K.displace(robe, .0030, 9, 3, 106, 'ridged', stretch=(1, 1, .4))

    def inside(p, n):
        k = np.zeros(len(p), bool)
        for q in paths:
            i, e = GP._nearest(q, p)
            k |= (np.einsum('ij,ij->i', p - q[i], n) < -.15 * e) & (i > 60) & (e < .26)
        return k & (np.hypot(p[:, 0] / .205, p[:, 1] / .200) > 1.10)     # the flank of the chest looks at the arm too
    paint(robe, m.lining, inside)

    # The hood, rolled down: a thick wreath of wool on the shoulders, low in front, and the bag of it behind. It is what makes him another man from above,
    # where the cowl of today is a pale star. The helm stands in it. A tone lighter than the robe: it lies on wool, and nothing else would part the two.
    t = np.linspace(0, TAU, 28, endpoint=False)
    ring = np.stack([.174 * np.sin(t), .010 - .160 * np.cos(t), 1.598 - .040 * (.5 + .5 * np.cos(t)) ** 2 + .016 * (.5 - .5 * np.cos(t))], 1)
    thick = .058 + .008 * (.5 - .5 * np.cos(t)) + .004 * np.sin(3 * t + 1)
    roll = K.fuse([S.tube('wreath', ring, thick, seg=24, sub=140, closed=True), S.ball('bag', (.012, .182, 1.525), (.124, .066, .110), (12, 0, 6)), S.ball('tip', (.034, .212, 1.425), (.056, .038, .074), (8, 0, 14))], .0050, 'roll', 4, m.hood)

    def twist(p, n):
        """Few long folds: rolled up, they run along the wreath and wind once around it; on the bag they sag from shoulder to shoulder. Folds across the
        wreath were a row of lumps from behind, and short ones on top of them a cloud."""
        th = np.arctan2(p[:, 0], .010 - p[:, 1])
        c = np.stack([np.interp(th % TAU, np.append(t, TAU), np.append(ring[:, i], ring[0, i])) for i in range(3)], 1)
        up, out = p[:, 2] - c[:, 2], np.hypot(p[:, 0], p[:, 1] - .01) - np.hypot(c[:, 0], c[:, 1] - .01)
        side = np.arctan2(out, up)                                       # 0 on the crest of the wreath, + on the way down outside
        way = np.where(np.abs(side) < np.pi / 2, .058 * side, np.sign(side) * (.058 * np.pi / 2 - up))      # metres down from the crest
        warp = .9 * noise.fbm(np.column_stack([np.cos(th), np.sin(th), 0 * th]) * .5, 1.6, 2, 109)
        sag = .070 * smoothstep(1.7, 3.0, np.abs(th))
        fold = np.abs(np.cos((TAU * (way - sag) / .088 + th + warp) / 2)) ** .75 - .65
        return p + n * (fold * .024)[:, None]
    S.deform(roll, twist)
    K.remesh(roll, .0050)
    K.displace(roll, .0018, 9, 3, 108, 'ridged')
    K.displace(roll, .007, 2.6, 2, 107, vector=True)

    # The stole comes out from under the hood in front and behind and hangs down over the rope: the one pale line of the robe, from every side.
    on, zs, x = tree_of(robe), np.linspace(.40, 1.56, 40), np.linspace(-1, 1, 26)

    def hanging(name, to, high, low, broad, seed, cuts):
        """Strip down the front (to = -1) or the back (1). It hangs over hollows, it does not lie in them."""
        y = []
        for h in zs:
            hit = on.ray_cast(Vector((0, to, h)), Vector((0, -to, 0)))[0]
            gown = skirt(np.array([0.0 if to < 0 else np.pi]), np.array([h]), -.013, GOWN)[0, 1] * to
            y.append(max(hit[1] * to if hit is not None and h > 1.02 else 0, gown if h < 1.12 else 0, (.224 if to < 0 else .208) if .94 < h < 1.18 else 0) + .020)
        y = np.array(y)
        for _ in range(3):
            y[1:-1] = np.maximum(y[1:-1], (y[:-2] + y[2:]) / 2)
        end = low + ragged(x + seed, seed, .05, .03) + notches(x, cuts)
        z = high + (end[None] - high) * np.linspace(0, 1, 120)[:, None]
        pleat = .005 * np.sin(7 * x[None] + 2 * np.sin(5 * z)) * smoothstep(high, high - .2, z)
        p = np.stack([x * np.interp(z, [low, high], broad) + .006 * np.sin(7 * z), (np.interp(z, zs, y) + pleat) * to, z], -1)
        return grid(name, p[:, ::-to], .013, m.stole, closed=False)
    stole = mg.util.join([hanging('stole', -1, 1.56, .49, (.068, .058), 171, ((.3, .09, .25), (-.55, .05, .25))), hanging('b', 1, 1.56, .62, (.062, .052), 181, ((-.25, .12, .25), (.6, .05, .25)))], 'stole')
    K.remesh(stole, .0048)
    K.displace(stole, .0022, 16, 2, 172, 'ridged', stretch=(1, 1, .3))
    # the red nail of the picture, where his bell is today: seen from above, the chest is under the helm
    paint(stole, m.red, lambda p, n: (n[:, 1] < -.2) & (((p[:, 2] > .600) & (p[:, 2] < .850) & (np.abs(p[:, 0] - .006 * np.sin(7 * p[:, 2])) < np.interp(p[:, 2], [.600, .84], [.004, .016]))) | ((np.abs(p[:, 2] - .853) < .015) & (np.abs(p[:, 0]) < .043))))
    P.add('robe', robe, 3900)
    P.add('roll', roll, 850)
    P.add('stole', stole, 900, texel=1.1)
    # His steel forearms are gone with this cut, and without them the right hand hangs in the air: linen wound around the arm, as under his chain
    for s, mm in (('L', 1), ('R', -1)):
        q = np.array([b.J(f'forearm_{s}', k) for k in np.linspace(.02, .98, 24)])
        k = np.linspace(0, 1, 24)
        arm = S.tube('arm', q, np.interp(k, [0, .3, 1], [.056, .055, .042]) + .003 * np.abs(np.cos(k * 19)) ** .6, seg=18, sub=80, mat=m.stole)
        P.add('arm_' + s, arm, 150, bone='forearm_' + s, texel=.8)
    for name in PANELS:
        P.add(name, panel(b, m, name), 900 if name in ('front', 'back') else 780)

    # a rope instead of a strap, above his own belt, knotted on his right, with a small bell on its end
    wind = GP.ring_path((0, .002, 1.158), .205, .190, 30, dz=.006)
    knot = np.array((-.112, -.176, 1.150))
    rope = [S.rope('rope', np.concatenate([wind, wind[:1]]), .0165, 3, pitch=4, mat=m.rope), S.ball('knot', knot, (.030, .024, .026), mat=m.rope)]
    P.add('rope', K.fuse(rope, .0045, 'rope', 0, m.rope), 520, bone='hips')
    ends = [S.rope('end', [knot + (0, -.006, 0), knot + (-.012, -.040, -.07), knot + (-.010, -.060, -.18), knot + (-.004, -.066, -.33)], .0135, 3, pitch=4, mat=m.rope)]
    tip = knot + (-.004, -.066, -.33)
    ends.append(S.lathe('bell', [(.010, .000), (.020, -.004), (.026, -.022), (.030, -.045), (.042, -.062), (.038, -.066), (.001, -.060)], 20, .001, 5, loc=tuple(tip), mat=m.bronze))
    P.add('end', ends, 300)


# --- mantle_frost ----------------------------------------------------------------------------------------------------
# The mantle of the Rimebinder on a broader man, who has no coat to wear under it: this cut takes his cloak, plate and cowl away. So there is a tunic of
# dark quilted wool, and below his belt the oxblood by which one knows his class. Columns as in rimebinder_gear.CLOAK. The wheel of candles stands in the fur: its
# lower rim lies at z 1.516, y 0.17 to 0.24.
CLOAK = np.array([(1.575, .215, .185, 2.0, 100), (1.510, .300, .250, 2.2, 88), (1.430, .356, .285, 2.8, 64), (1.310, .404, .306, 3.2, 50), (1.150, .432, .318, 3.2, 50),
                  (.980, .448, .334, 3.0, 60), (.790, .456, .362, 2.6, 74), (.600, .466, .396, 2.4, 84), (.430, .478, .426, 2.2, 88), (.310, .488, .444, 2.1, 88)])
# His tunic below the belt: as the mail around the hips, or his thighs come through it; lower down narrower, it lies under a cloak
WOOL = np.array([*SKIRT[:4], (.700, .250, .216, .226), (.620, .264, .226, .238), (.520, .282, .240, .252), (.440, .296, .250, .264)])

# The folds of the Rimebinder's, but the long slit is in the middle: the chains of his cloak move its two halves, and where they meet the cloth is crushed.
PARTED = (*GP.FOLDS[:3], (-.03, -.01, .072, .025, .04, 1), (.13, .15, .022, .015, .40, 1), *GP.FOLDS[5:])


def mantle_frost(P, b):
    m = GP.Mats(.5)
    GP.frost_mats(m, (.30, .74), 1.12, 1.25)                                   # as light as on the Rimebinder the highlight on him is 128, of 130
    # Lighter inside than on the Rimebinder: the edge light of the Penitent is orange (CLASS_TINT in hero-view.ts) and makes brown patches of a dark blue.
    dyed(m, 'lining', 'frostwool', base='#4a5f6b', dark='#384a55', light='#5e7682', edge='#a3bac3', edge_amount=.2, tint='#3f535f', tint_amount=.3, dirt='#1c272e', dirt_amount=.6, detail=.5, macro=3.2, pattern_scale=1.6, pattern_dark=.10, streaks=.26, streak_scale=9, bump=.10)
    dyed(m, 'wool', 'wool', base='#5b5e67', dark='#3d4047', light='#747782', edge='#8d919a', edge_amount=.6, tint='#45424a', dirt='#131417', dirt_amount=.85, detail=.6, streaks=.2)
    m.of('ox', 'ox', base='#732c26', dark='#471b18', light='#8c3b33', edge='#a86b58', edge_amount=.35, grime='#8fa0a8', grime_amount=.55, grime_z=(.42, .62), detail=.8, streaks=.35)
    m.of('inner', 'wool', base='#231c19', dark='#151110', light='#322825', edge='#4a3c35', edge_amount=.3)
    a = np.linspace(0, TAU, 400, endpoint=False)
    hem = .505 + ragged(a, 411, .045, .025) + notches(a, ((-.10, .32, .16), (np.pi, .15, .14), (1.2, .08, .10), (-1.3, .10, .11)))
    v = np.linspace(0, 1, 110)[:, None]
    fall = skirt(a[None] + 0 * v, 1.09 + (hem[None] - 1.09) * v, 0, WOOL)
    low = grid('skirt', b.clear(fall, LEGS, np.interp(fall[..., 2], [.86, .95], [.035, .028])), .015)
    top = loft('torso', [(1.03, .184, .170, .164, 0, 0, 2.25), (1.135, .187, .174, .168, 0, 0, 2.25), (1.185, .198, .188, .178, 0, 0, 2.25), (1.330, .187, .192, .170, 0, 0, 2.3),
                         (1.440, .184, .180, .166, 0, .004, 2.35), (1.515, .176, .146, .152, 0, .010, 2.3), (1.555, .145, .118, .128, 0, .012, 2.2), (1.572, .05, .05, .05, 0, .012, 2)], 110, 80)
    objs, paths = [top, low], []
    for s, mm in (('L', 1), ('R', -1)):
        objs.append(S.tube('core', GP.arm_path(b, s, .42), [.076, .092, .090, .082], seg=36, sub=60))
        sl, path = sleeve(b, s, None, 'sleeve', .12, .80, .015, seed=421 + mm, k=.82)      # ends above the elbow: the steel there comes through every narrower sleeve
        objs.append(sl)
        paths.append(path)
    c = K.fuse(objs, .0048, 'tunic', 2, m.wool)
    K.displace(c, .0035, 9, 3, 405, 'ridged', stretch=(1, 1, .4))
    K.displace(c, .009, 3.0, 2, 406, vector=True)
    K.finish(c)
    paint(c, m.ox, lambda p, n: (p[:, 2] < 1.06) & (np.abs(p[:, 0]) < .34))
    paint(c, m.inner, GP.inside_of(paths, 1.06, .33, .16))
    skin = tree_of(c)
    P.add('tunic', c, 3200)
    cl, ends = cloak(b, m, CLOAK, skin, (.020, .030), train=.035, fur=1.49, rime=.47, folds=PARTED, slits=GP.SLITS[:2])
    P.add('cloak', cl, 3650, cage=.015)
    fr = fur(b, m, (.230, .205, .014, 1.560), .076, skin, dip=.045, nape=.030, rise=.060, size=1.10)      # over the shoulders, which are as high as his neck
    P.add('fur', fr, 2450, texel=1.15)
    GP.frost_trim(P, cl, ends, fr, m, 1.12, .050)


# --- cuirass_bell ----------------------------------------------------------------------------------------------------
# Height, half width. It is wide enough at z 1.05 to hide his own belt and the chain on it; the lip ends where his thighs begin to move.
BELL = ((1.594, .100), (1.584, .136), (1.548, .172), (1.470, .188), (1.330, .198), (1.200, .218), (1.100, .255), (1.020, .276), (.950, .296), (.915, .308))
# From the lip upwards: place, height, half width of the gap. The one in front is that of the picture, the one behind is what the player sees.
CRACKS = ((1, ((.085, .905, .038), (.045, 1.03, .028), (.095, 1.16, .022), (.035, 1.28, .016), (.072, 1.38, .004))), (-1, ((-.110, .905, .036), (-.060, 1.02, .026), (-.112, 1.14, .020), (-.062, 1.26, .005))))


def cuirass_bell(P, b):
    m = GP.Mats(.5)
    m.of('ox', 'ox', base='#732c26', dark='#471b18', light='#8c3b33', edge='#a86b58', edge_amount=.35, grime='#33241c', grime_amount=.65, grime_z=(.42, .74), detail=.8, streaks=.45)
    m.of('pad', 'linen', base='#c4b597', dark='#94866a', light='#ded1b4', edge='#ebdfc6', edge_amount=.6, dirt_amount=.8, detail=1.0, streaks=.3)
    m.of('inner', 'wool', base='#231c19', dark='#151110', light='#322825', edge='#4a3c35', edge_amount=.3)
    GP.bell(P, b, m, BELL, .94, .88, .004, CRACKS, (1.590, .152, .142), ((np.array([.262, .010, 1.542]), (.172, .168, .160)), ((-38, 44, 1.0, 0), (30, 70, .96, .026), (54, 104, .92, .052))))
    GP.clapper(P, m, (-.232, -.095, .945))
    # what hangs out below the lip: the colour of his class, torn into strips
    a = np.linspace(0, TAU, 400, endpoint=False)
    hem = .575 + ragged(a, 511, .060, .035) + notches(a, ((-.12, .24, .15), (np.pi + .1, .20, .13), (1.05, .12, .10), (-1.4, .14, .11), (2.2, .10, .09), (-2.3, .09, .10)))
    v = np.linspace(0, 1, 110)[:, None]
    fall = skirt(a[None] + 0 * v, 1.07 + (hem[None] - 1.07) * v)
    ob = grid('skirt', b.clear(fall, LEGS, np.interp(fall[..., 2], [.86, .95], [.035, .028])), .014, m.ox)
    K.remesh(ob, .0050)
    K.displace(ob, .0035, 9, 3, 512, 'ridged', stretch=(1, 1, .35))
    K.displace(ob, .009, 3.4, 2, 513, vector=True)
    K.finish(ob)
    paint(ob, m.inner, GP.inside_of((), 2))
    paint(ob, m.pad, lambda p, n: p[:, 2] < np.interp(np.arctan2(p[:, 0], -p[:, 1]) % TAU, a, hem) + .030 + .030 * noise.fbm(p, 24, 2, 514))
    P.add('skirt', ob, 2300)


BODY = ['cuirass', 'skirt', 'tasset_L', 'tasset_R']
around = lambda p: np.hypot(p[:, 0] / .124, (p[:, 1] - .005) / .141)     # 1 on the hood; the leather collar of the hauberk ends at 1.3
collar = lambda p: smoothstep(1.32, 1.16, around(p)) * smoothstep(1.57, 1.63, p[:, 2])
nape = lambda p: .8 * smoothstep(1.22, 1.05, around(p)) * smoothstep(1.58, 1.64, p[:, 2])
# Below the belt the front of the mail goes with the thigh it lies on, whole: half of the hips in it, and a knee that comes up pushes through it.
lap = lambda p: 6 * smoothstep(1.06, .97, p[:, 2]) * smoothstep(.03, .10, np.abs(p[:, 0])) * smoothstep(.02, -.06, p[:, 1])
# When he draws an arm across his chest, the steel on it comes through the mail over the front of the armhole. So the mail there goes along with the
# steel. Only there: lower down it would pull a wing out of his side whenever the arm swings back, in every step of a run.
reach = lambda p: 2 * smoothstep(.10, .16, np.abs(p[:, 0])) * smoothstep(.02, -.05, p[:, 1]) * smoothstep(1.38, 1.44, p[:, 2]) * smoothstep(1.57, 1.50, p[:, 2])
# The cape lies on the hauberk and must move with it, so it takes its weights from there; on the slope to the neck, where it hangs free, from what the
# hauberk has them from. Its neck follows the cowl, and its upper edge the helm.
free = lambda p: (1 - collar(p)) * (1 - nape(p))
lies = lambda p: smoothstep(1.56, 1.48, p[:, 2])
# The stole goes with the wool it lies on, and below the chest with the skirt in front and behind.
OVER = ['cuirass', 'sleeve_L', 'sleeve_R']
hangs = lambda p: smoothstep(1.30, 1.12, p[:, 2])
high = lambda p: smoothstep(1.28, 1.44, p[:, 2])                        # where the mantle lies on his back
breast = lambda p: smoothstep(1.06, 1.34, p[:, 2])                      # the bell bends by this little between chest and hips
CAPE = [(f'cape{c}_{{}}', 4) for c in ('Ro', 'Lo')]    # with the inner two the halves are pushed through each other in every strike
KIT = dict(
    hood_votive=dict(fn=hood_votive, slot='helm', cut='helm', glow=True),
    crown_nails=dict(fn=crown_nails, slot='helm', cut='helm'),
    sallet=dict(fn=sallet, slot='helm', cut='helm'),
    mask_wax=dict(fn=mask_wax, slot='helm', cut='helm'),
    coif=dict(fn=coif, slot='helm', cut='helm', tail=('cape', ['hauberk']), spread=4, even=.025,
              borrow=dict(cape=[('helm', nape), ('cowl', lambda p: collar(p) * (1 - nape(p))), ('gear:hauberk', lambda p: free(p) * lies(p)), (['cuirass', 'sleeve_L', 'sleeve_R'], lambda p: free(p) * (1 - lies(p)))])),
    # quality: mail fills its pictures with edges, at 80 they weigh 0.64 MB; at 72 it is 0.12 less, and nobody sees it
    hauberk=dict(fn=hauberk, slot='chest', cut='chest', spread=4, quality=72, even=.025,
                 borrow=dict(mail=[*BODY, 'sleeve_L', 'sleeve_R', *LEGS, (['cuisse_L', 'cuisse_R'], lap), (['plate_L', 'plate_R'], reach)], pad=BODY[1:], rag=['tabardB', ('belt', lambda p: 5 * smoothstep(1.0, 1.08, p[:, 2]))], cuff_L=['sleeve_L'], cuff_R=['sleeve_R'])),
    mantle_frost=dict(fn=mantle_frost, slot='chest', cut='chest', spread=4, hang=dict(parts=['cloak', 'drips'], chains=CAPE, top=(1.30, 1.46)),
                      borrow=dict(tunic=[*BODY, 'sleeve_L', 'sleeve_R', *LEGS, (['cuisse_L', 'cuisse_R'], lap)], cloak=[('cuirass', high), (['cloakL', 'cloakR'], lambda p: 1 - high(p))], fur=['cowl'], ice=['cowl'], clasp=['cowl'], drips=['cloakL', 'cloakR'])),
    cuirass_bell=dict(fn=cuirass_bell, slot='chest', cut='chest', spread=4, glow=True,
                      borrow=dict(bell=[('cuirass', breast), ('belt', lambda p: 1 - breast(p))], embers=[('cuirass', breast), ('belt', lambda p: 1 - breast(p))], clapper=['belt'], skirt=[*BODY[1:], *LEGS, (['cuisse_L', 'cuisse_R'], lap)])),
    robe_mourner=dict(fn=robe_mourner, slot='chest', cut='arms', spread=4, lift=dict(side_L=.8, side_R=.8),
                      borrow=dict(robe=OVER, roll=['cowl'], stole=[('tabardF', lambda p: hangs(p) * (p[:, 1] < 0)), ('tabardB', lambda p: hangs(p) * (p[:, 1] > 0)), (OVER, lambda p: 1 - hangs(p))], front=['tabardF'], back=['tabardB'], end=['tabardF'],
                                  side_L=['skirt', 'tasset_L', ('cuisse_L', lambda p: 1 + lap(p))], side_R=['skirt', 'tasset_R', ('cuisse_R', lambda p: 1 + lap(p))])),
)

if __name__ == '__main__':
    gear_lib.main('penitent', KIT)
