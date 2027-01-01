"""The player hero: the Penitent. Blackened plate, flat-topped great helm, broken wheel-rim halo, bone-white cowl and tabard.

python3 tools/blender/characters/penitent.py               # everything: each stage is a short job of its own in the machine queue

BL="node scripts/slot.mjs blender 1 --max 240 -- /opt/homebrew/bin/blender -b --factory-startup --python-exit-code 1 --python"
$BL tools/blender/characters/penitent.py -- high           # one stage: model (`look` renders it)
$BL tools/blender/characters/penitent.py -- low            # low-poly, AO, atlas
$BL tools/blender/characters/penitent.py -- maps color     # 2048 px maps: color, orm, normal, emissive, together or one per job
$BL tools/blender/characters/penitent_weapons.py -- greatsword   # one weapon (own atlas and GLB each); `sheet` renders the lineup
$BL tools/blender/characters/penitent.py -- rig            # skeleton, weights, sockets
$BL tools/blender/characters/penitent.py -- anim           # clips, GLB, anim-events.json, check
$BL tools/blender/characters/penitent.py -- preview:run    # films with the greatsword in hand; without a name all clips
"""
import json
import os
import pathlib
import sys
import traceback

JOBS = [('penitent', 'high'), ('penitent', 'low'), ('penitent', 'maps', 'color', 'orm'), ('penitent', 'maps', 'normal', 'emissive'),
        *[('penitent_weapons', w) for w in ('greatsword', 'flail_censer', 'warhammer', 'falchion', 'sheet')], ('penitent', 'rig', 'anim'),
        ('penitent', 'preview:idle,walk,run,attack1,attack2,attack3,core,turn'), ('penitent', 'preview:tactical,guard,ultimate,evade,hit,stun,death,spawn'),
        ('penitent', 'preview:close-idle,close-guard,close-attack1,close-attack2,close-attack3')]
try:
    import bpy
except ImportError:                                                      # plain Python: put every stage into the machine queue, stop at the first failure
    import subprocess
    here = pathlib.Path(__file__).resolve().parent
    for f, *a in JOBS:
        print('>>', f, *a, flush=True)
        subprocess.run(['node', 'scripts/slot.mjs', 'blender', '1', '--max', '240', '--', '/opt/homebrew/bin/blender', '-b', '--factory-startup',
                        '--python-exit-code', '1', '--python', str(here / f'{f}.py'), '--', *a], cwd=here.parents[2], check=True)
    sys.exit()

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import numpy as np  # noqa: E402
from mathutils import Matrix  # noqa: E402

import mg  # noqa: E402
from mg import animate as A, export as X, materials as M, noise, preview as V, rig as R, scene as S, sculpt as K  # noqa: E402
from mg.util import co, get_attr, set_attr, unit  # noqa: E402

import gear_lib  # noqa: E402
import grip as G  # noqa: E402
import penitent_anim as AN  # noqa: E402
from penitent_lib import MAPS, around, bake_maps, baked_mesh, dome, drape, limb, loft, near_field, paint, plates, ringline, rivets, sheet, split_bake  # noqa: E402

ID = 'penitent'
GRIP = G.Handle(.090, .046, 34, .0225)                                   # where a handle crosses the palm, and how thick the fist expects it
WORK = mg.ROOT / 'artifacts/art/penitent'
OUT = mg.ROOT / 'public/assets/characters/penitent'
H = 1.93
SIDES = (('_L', 1), ('_R', -1))
SHADE = dict(ao_mul=.72, ao_floor=.45)                               # he has to stay readable in the dark zones
PLATE_R = np.array([-.252, .014, 1.500]), np.array([.142, .156, .166])       # middle and radii of the right shoulder shell
COWL = ['chest', 'neck', 'clavicle_L', 'clavicle_R', 'pauldron_L', 'pauldron_R']         # it rides on the shoulder plates, not on the arms


# --- skeleton --------------------------------------------------------------------------------------------------------
def bones():
    t = R.humanoid(H, arm_angle=45, shoulder=.108, hip=.054)
    J = lambda b, f=0.0: R.J(t, b, f)
    for s, m in SIDES:
        sh, w, w1 = J('upperarm' + s), J('hand' + s), J('hand' + s, 1)
        R.add_bone(t, 'pauldron' + s, 'clavicle' + s, sh, sh + (m * .1, 0, -.04))
        R.add_bone(t, 'fingers' + s, 'hand' + s, w + (w1 - w) * .52, w1)
    # cloak: two chains per half, so that the halves part and the outer edge trails later than the inner one
    for n, m, k in (('capeL', 1, 1.0), ('capeR', -1, .94)):
        R.add_chain(t, n + 'o', 'chest', [(m * .235, .125, 1.50), (m * .285, .165, 1.2), (m * .345, .19, .90), (m * .40, .215, .62), (m * .455, .26, .34 / k)])
        R.add_chain(t, n + 'i', 'chest', [(m * .085, .165, 1.50), (m * .10, .225, 1.2), (m * .125, .27, .90), (m * .155, .315, .62), (m * .185, .37, .34 / k)])
    R.add_chain(t, 'tabF', 'hips', [(0, -.165, 1.07), (0, -.20, .84), (0, -.225, .60), (0, -.24, .36)])
    R.add_chain(t, 'tabB', 'hips', [(0, .15, 1.07), (0, .195, .84), (0, .225, .62), (0, .25, .40)])
    R.add_chain(t, 'bells', 'hips', [(.165, -.125, 1.075), (.19, -.155, .97), (.2, -.165, .86)])
    f0, f1 = J('forearm_L', .72), J('forearm_L', .8)
    R.add_chain(t, 'fchain', 'forearm_L', [f0 + (0, 0, -.05), f1 + (0, 0, -.17), f1 + (0, .0, -.29), f1 + (0, 0, -.40)])
    return t


def soft(fn, *a):
    """With PENITENT_DEBUG=1 one broken section does not stop the others."""
    if not os.environ.get('PENITENT_DEBUG'):
        return fn(*a)
    try:
        return fn(*a)
    except Exception:
        traceback.print_exc()


# --- high poly -------------------------------------------------------------------------------------------------------
def mats():
    m = {}
    m['steel'] = M.blackened_steel('steel', base='#54575a', dark='#34373a', light='#74777a', metal=.78, rough=.52, edge='#b9b3a2', edge_amount=.9, edge_lo=.3, edge_hi=.8, grime_z=(.0, .5), streaks=.2, dirt_amount=.6)
    m['dark'] = M.blackened_steel('steel_dark', base='#404346', dark='#282a2d', light='#585b5d', metal=.76, rough=.55, edge='#a19c8d', edge_amount=.8, edge_lo=.3, edge_hi=.8, grime_z=(.0, .5), dirt_amount=.6)
    m['pale'] = M.blackened_steel('steel_pale', base='#8d8a80', dark='#5d5c58', light='#aca798', metal=.8, rough=.46, edge='#cfc9b7', edge_amount=.85, patina_amount=.1, tint_amount=.25)
    # arms and legs stand in the shadow of the body and against the floor: a stop lighter than the rest, with a broad worn edge
    m['limb'] = M.blackened_steel('steel_limb', base='#7b7e80', dark='#55585b', light='#9c9e9b', metal=.68, rough=.50, edge='#d2ccba', edge_amount=1.0, edge_lo=.13, edge_hi=.50, grime_z=(.0, .34), grime_amount=.3, patina_amount=.12, streaks=.2, dirt_amount=.6)
    m['arm'] = M.blackened_steel('steel_arm', base='#a0a3a2', dark='#707473', light='#bcbdb7', metal=.68, rough=.50, edge='#d2ccba', edge_amount=1.0, edge_lo=.13, edge_hi=.50, grime_amount=0, patina_amount=.12, streaks=.2, dirt_amount=.6)             # below the big shoulders it lies in their shadow
    m['boot'] = M.blackened_steel('steel_boot', base='#55575a', dark='#3a3c3f', light='#74767a', metal=.68, rough=.55, edge='#c6c0ae', edge_amount=1.0, edge_lo=.18, edge_hi=.6, grime_z=(-.05, .12), grime_amount=.4, dirt_amount=.6)
    m['mail'] = M.blackened_steel('mail', base='#3b3e41', dark='#1f2123', light='#5d6063', metal=.7, rough=.6, edge_amount=.35, pattern='weave', pattern_dark=.7, bump=.6, patina_amount=.3)
    m['linen'] = M.linen('tabard', base='#ddd1b8', dark='#b1a489', light='#efe6d4', tint='#a98b62', tint_amount=.3, edge='#f3ecdc', edge_amount=.35, dirt='#6d5a44', dirt_amount=.42,
                         grime='#665139', grime_amount=.7, grime_z=(.26, .62), streaks=.25, pattern_scale=2.2, pattern_dark=.1)
    m['cowl'] = M.linen('cowl', base='#cfc3aa', dark='#a19378', light='#e6dcc6', tint='#96794f', tint_amount=.35, edge='#f3ebda', edge_amount=.45, dirt='#34281d', dirt_amount=1.0, grime='#5f4c37', grime_amount=.6, grime_z=(1.02, 1.42), streaks=.3, pattern_scale=2.2, pattern_dark=.12)
    m['hem'] = M.linen('hem', base='#b7aa90', dark='#83765e', light='#d6cab2', tint='#6e4a38', tint_amount=.45, edge='#e4dac5', edge_amount=.4, dirt='#4b3a2b', dirt_amount=.6, grime='#5d4a37', grime_amount=.45, grime_z=(.2, .5), streaks=.4, pattern_scale=2.2, pattern_dark=.1)
    m['ox'] = M.wool('oxblood', base='#6b2823', dark='#451a17', light='#863a32', tint='#432722', edge='#9a6251', edge_amount=.25, pattern_scale=1.8, pattern_dark=.1, grime='#33231c', grime_z=(.25, .75), grime_amount=.6)
    m['dye'] = M.linen('dye', base='#5a2a23', dark='#3f1c18', light='#74392e', tint='#6d4a38', tint_amount=.5, edge='#a3705a', edge_amount=.4, dirt='#2a1712', grime='#3a2a20', grime_z=(.28, .78), grime_amount=.6)
    m['leather'] = M.leather('leather', base='#4a3325', light='#6a4c36')
    m['brass'] = M.brass('brass', detail=3, patina_amount=.3)
    m['iron'] = M.rusted_iron('iron', detail=2)
    m['rim'] = M.rusted_iron('rim', detail=2, base='#6f5b4b', light='#937256', edge='#c4b79c', edge_amount=.8, metal=.6)
    m['wax'] = M.wax('wax', grime_amount=0)
    m['wool'] = M.wool('gambeson', base='#4a433a', dark='#2f2a25', light='#635a4c')
    m['ember'] = M.ember('ember', color='#ff8f3c', strength=2.6)
    m['void'] = M.smart('void', None, base='#050505', dark='#030303', light='#080808', rough=1.0, edge_amount=0, bump=0, dirt_amount=0, grime_amount=0, streaks=0, tint_amount=0)
    return m


HALO_C, HALO_R = np.array([0, .205, 1.750]), .246
HALO_TILT = np.radians(7)


def halo_point(deg, r):
    a = np.radians(deg)
    return HALO_C + np.array([np.cos(a) * r, np.sin(a) * r * np.sin(HALO_TILT), np.sin(a) * r * np.cos(HALO_TILT)])


def high():
    t = bones()
    J = lambda b, f=0.0: R.J(t, b, f)
    P = mg.Parts()
    m = mats()
    for part in (build_head, build_torso, build_cloth, build_shoulders, build_arms, build_legs, build_trinkets):
        soft(part, P, m, J)
        mg.log(part.__name__)
    for p in P:
        K.finish(p['high'])
        if 'mg_fold' in p['high'].data.attributes:                       # dirt collects in the folds of the cowl
            set_attr(p['high'], 'mg_cav', np.clip(get_attr(p['high'], 'mg_cav') + get_attr(p['high'], 'mg_fold') * .95, 0, 1))
    P.tag()
    R.build(t)
    mg.log('high triangles', sum(mg.util.tri_count(p['high']) for p in P), 'low budget', sum(p['tris'] for p in P))


def build_head(P, m, J):
    # great helm: boxy, flared at the jaw, dead flat on top
    rows = [(1.612, .116, .150, .118, 0, 0, 2.3, -.032), (1.63, .121, .155, .124, 0, 0, 2.4, -.028), (1.72, .127, .158, .142, 0, 0, 2.5, -.012), (1.81, .130, .152, .150, 0, 0, 2.6, 0),
            (1.885, .127, .143, .148, 0, 0, 2.7, 0), (1.908, .123, .138, .143, 0, 0, 2.7, 0), (1.912, .10, .112, .118, 0, 0, 2.6, 0), (1.912, .02, .02, .02, 0, 0, 2, 0)]
    shell = loft('helm', rows, 88, 70)
    S.deform(shell, lambda p, n: p + np.column_stack([0 * p[:, 0], -.017 * np.exp(-(p[:, 0] / .034) ** 2) * (p[:, 1] < 0) * mg.util.smoothstep(1.91, 1.88, p[:, 2]), 0 * p[:, 0]]))
    a = np.linspace(0, 2 * np.pi, 40, endpoint=False)
    edge = lambda z, k, w, h: S.tube('e', np.stack([np.cos(a) * 0 + np.sign(np.cos(a)) * np.abs(np.cos(a)) ** .77 * .127 * k, np.where(np.sin(a) < 0, .141, .146) * np.sign(np.sin(a)) * np.abs(np.sin(a)) ** .77 * k, np.full(40, z)], 1), [(w, h)] * 40, seg=8, sub=88, closed=True, up=(0, 0, 1))
    crown = edge(1.908, .985, .010, .009)
    straps = [S.tube('s1', [(0, -.128, 1.914), (0, 0, 1.919), (0, .13, 1.914)], [(.017, .006)] * 3, seg=8, sub=14, up=(0, 0, 1)), S.tube('s2', [(-.112, .004, 1.914), (0, .004, 1.919), (.112, .004, 1.914)], [(.017, .006)] * 3, seg=8, sub=14, up=(0, 0, 1))]
    nasal = S.tube('n', [(0, -.163, 1.80), (0, -.170, 1.72), (0, -.171, 1.64), (0, -.166, 1.585)], [(.017, .010), (.015, .010), (.019, .010), (.013, .009)], seg=8, sub=24, up=(1, 0, 0))
    helm = K.fuse([shell, crown] + straps + [nasal], .0046, 'helm', mat=m['steel'])
    # sight slits below the band and breaths, cut into the plate
    cuts = []
    for s in (-1, 1):
        cuts.append(S.box('c', (s * .062, -.145, 1.757 - .002 * s), (.088, .062, .0165), (0, s * 5, s * 17)))
    K.boolean(helm, cuts)
    K.remesh(helm, .0042)
    K.dent(helm, 7, (.03, .06), .10, 5, lambda p, n: (p[:, 2] < 1.88).astype(float))
    K.dent(helm, 1, (.055, .06), .22, 11, lambda p, n: ((p[:, 0] < -.09) & (p[:, 2] > 1.8)).astype(float))
    K.displace(helm, .0035, 4, 2, 3, vector=True)
    K.displace(helm, .0012, 30, 3, 4)
    mg.set_mat(helm, m['steel'])
    paint(helm, m['void'], lambda p, n: (np.abs(p[:, 2] - 1.757) < .012) & (np.abs(p[:, 0]) > .014) & (np.abs(p[:, 0]) < .112) & (p[:, 1] < 0) & (n[:, 1] > -.35))
    paint(helm, m['pale'], lambda p, n: ((p[:, 2] > 1.9145) & (n[:, 2] > .3)) | ((p[:, 2] > 1.898) & ((np.abs(p[:, 0]) / .127) ** 2.6 + (np.abs(p[:, 1]) / .143) ** 2.6 > .86)))
    holes = [S.ball('h', p, .0072, seg=8, mat=m['void']) for p in _breaths()]
    # the blindfold: a riveted iron band over the brow, paler than the rest
    band = loft('band', [(1.772, .129, .160, .150, 0, 0, 2.55), (1.774, .1385, .1705, .1585, 0, 0, 2.55), (1.822, .1385, .167, .160, 0, 0, 2.6), (1.824, .129, .157, .152, 0, 0, 2.6)], 88, 26)
    S.deform(band, lambda p, n: p + np.column_stack([0 * p[:, 0], -.017 * np.exp(-(p[:, 0] / .034) ** 2) * (p[:, 1] < 0), .004 * np.sin(p[:, 0] * 30)]))
    plates(band, .0042, 21, 6, .003, .001, 8)
    mg.set_mat(band, m['pale'])
    w = np.radians(np.arange(0, 360, 20) + 10)
    sg = lambda v: np.sign(v) * np.abs(v) ** .77
    pts = np.stack([sg(np.cos(w)) * .1395, np.where(np.sin(w) < 0, .170, .160) * sg(np.sin(w)) - .012 * np.exp(-(np.cos(w) * .14 / .034) ** 2) * (np.sin(w) < 0), np.full(len(w), 1.798)], 1)
    rv = rivets('rv', pts, unit(pts * (1, 1, 0)), .0095, m['brass'])
    P.add('helm', [helm, band, rv] + holes, 2500, bone='head', texel=1.5, voxel=None)

    # halo: the broken rim of a cart wheel, nailed to the back of the helm by its hub
    arcs = [np.arange(74, 249, 7.0), np.arange(-38, 33, 7.0)]
    rim = []
    sq = np.array([(1, .55), (.8, 1), (-.8, 1), (-1, .55), (-1, -.55), (-.8, -1), (.8, -1), (1, -.55)])
    r = S.rng(9)
    for k, ar in enumerate(arcs):
        q = [halo_point(x, HALO_R + r.normal(0, .003)) for x in ar]
        rad = np.array([(.024, .0215)] * len(ar))
        rad[0] *= (.75, .45)
        rad[-1] *= (.6, .4)
        rim.append(S.tube('rim', q, rad, seg=8, sub=len(ar) * 6, section=sq, up=(0, 1, 0)))
    for x, e in ((74, (.018, .0, .032)), (32, (.006, -.012, .035))):                     # splintered ends
        p0 = halo_point(x, HALO_R)
        rim.append(S.tube('sp', [p0 - np.array(e) * .3, p0 + np.array(e) * .7, p0 + np.array(e) * 1.5], [.011, .007, .002], seg=6))
    spokes = []
    for x, e in ((92, 1), (137, 1), (182, 1), (226, 1), (5, 1), (52, .52)):
        a0, a1 = halo_point(x, .02), halo_point(x + r.normal(0, 2), HALO_R * e)
        spokes.append(S.tube('spk', [a0 + (0, -.02, 0), a0 * .5 + a1 * .5 + r.normal(0, .004, 3), a1], [.011, .0095, .0095 if e == 1 else .003], seg=8, sub=14))
    hz = HALO_C[2]
    hub = [S.tube('hub', [(0, .13, hz), (0, .178, hz), (0, .236, hz)], [.047, .042, .030], seg=16, sub=14), S.ball('hub2', (0, .24, hz), (.022, .014, .022))]
    ring = K.fuse(rim + spokes + hub, .0046, 'halo', mat=m['rim'])
    K.displace(ring, .003, 5, 2, 14, vector=True)
    K.chip(ring, 60, (.008, .02), .45, 15)
    K.displace(ring, .0014, 40, 3, 16)
    P.add('halo', ring, 1900, bone='head', texel=1.15)
    nails, hot = [], []
    for i, x in enumerate((78, 98, 117, 136, 156, 175, 194, 214, 236, 26, 6, -14, -32)):
        ln = r.uniform(.066, .084) * (.7 if i in (4, 11) else 1)
        q, e = halo_point(x, HALO_R - .030), halo_point(x + r.normal(0, 4), HALO_R + ln)
        d = unit(e - q)
        L = np.linalg.norm(e - q)
        nails.append(S.nail('nl', q, d, L, .019, .10, seed=30 + i, mat=m['iron']))
        if i not in (4, 11):
            hot.append(S.tube('hot', [q + d * (L * .50), q + d * L * .72, q + d * (L * 1.0)], [.0100, .0085, .0028], seg=7, sub=8, mat=m['ember']))
    P.add('nails', nails, 1150, bone='head')
    P.add('embers', hot, 620, bone='head', texel=.8)


def _breaths():
    out = []
    for i, (x, z) in enumerate([(-.045, 1.715), (-.062, 1.70), (-.045, 1.69), (-.078, 1.685), (-.060, 1.672), (-.043, 1.664), (-.076, 1.655), (.05, 1.705), (.066, 1.69), (.05, 1.68), (.066, 1.665)]):
        y = -.158 * (1 - (abs(x) / .127) ** 2.5) ** (1 / 2.5)
        out.append((x, y - .0005 - .010 * np.exp(-(x / .034) ** 2), z))
    return out


def build_torso(P, m, J):
    chest = loft('cuirass', [(1.02, .165, .130, .125, 0, 0, 2.2), (1.10, .158, .130, .120, 0, .0, 2.2), (1.22, .176, .158, .130, 0, 0, 2.3), (1.34, .202, .186, .148, 0, 0, 2.3), (1.45, .212, .182, .155, 0, 0, 2.3), (1.54, .195, .150, .145, 0, .005, 2.2),
                             (1.59, .135, .115, .120, 0, .005, 2.1), (1.615, .09, .09, .095, 0, .003, 2)], 80, 60)
    S.deform(chest, lambda p, n: p + np.column_stack([0 * p[:, 0], -.02 * np.exp(-(p[:, 0] / .05) ** 2) * (p[:, 1] < 0) * mg.util.smoothstep(1.1, 1.3, p[:, 2]) * mg.util.smoothstep(1.56, 1.45, p[:, 2]), 0 * p[:, 0]]))
    lames = [loft('l', [(z - .028, .176 + k, .150 + k, .135 + k, 0, 0, 2.3), (z, .172 + k, .145 + k, .131 + k, 0, 0, 2.3), (z + .024, .162 + k, .134 + k, .122 + k, 0, 0, 2.3)], 72, 14) for z, k in ((1.175, 0), (1.135, .003), (1.04, .012), (.995, .022))]
    body = K.fuse([chest] + lames, .0065, 'cuirass', mat=m['steel'])
    plates(body, .0065, 40, 8)
    mg.set_mat(body, m['steel'])
    P.add('cuirass', body, 1150, bone=['hips', 'spine', 'chest'], power=5, texel=.8)
    # gambeson skirt under the tassets
    sk = S.cloth('skirt', [ringline((0, .005, 1.05), .168, .135), ringline((0, .005, .92), .205, .165), ringline((0, .01, .66), .245, .205)], closed=True, res=(130, 40), folds=10, fold_amp=.02, torn=.16, rips=6, thick=.018, seed=41, mat=m['wool'])
    K.remesh(sk, .0095)
    K.displace(sk, .005, 9, 3, 42, 'ridged')
    P.add('skirt', sk, 850, bone=['hips', 'thigh_L', 'thigh_R'], power=3, smooth=3, texel=.7)
    # tassets: three lames over each hip, uneven left and right
    for s, mm in SIDES:
        ob = []
        nl = 4 if mm > 0 else 3
        for i in range(nl):
            z1, z0 = 1.075 - i * .066, .985 - i * .068
            r0, r1 = .182 + i * .012, .198 + i * .015
            u0, u1 = (-48 + i * 2, 52 - i * 3)

            def F(U, W, z0=z0, z1=z1, r0=r0, r1=r1, u0=u0, u1=u1, mm=mm, i=i):
                g = np.radians(u0 + (u1 - u0) * U)
                rr = r0 + (r1 - r0) * W
                z = z1 + (z0 - z1) * W - .022 * W * np.cos((U - .5) * np.pi) ** .5
                return np.stack([mm * np.cos(g) * rr, np.sin(g) * rr * .92, z], -1)
            ob.append(sheet('t', F, 50, 14, .0135))
            e = F(np.linspace(0, 1, 24), np.ones(24) * .97)
            ob.append(S.tube('te', e, .0085, seg=7, sub=40))
        tz = K.fuse(ob, .006, 'tasset' + s, mat=m['steel'])
        plates(tz, .006, 45 + mm, 5, .006, chips=8)
        mg.set_mat(tz, m['steel'])
        P.add('tasset' + s, tz, 520, bone=['hips', 'thigh' + s], power=2, smooth=3)


def build_cloth(P, m, J):
    # cloak: two torn halves with a gap over the spine
    for s, mm, hem, sd in (('L', 1, .30, 61), ('R', -1, .37, 67)):
        C = [[(.0, .168, 1.55), (.12, .172, 1.56), (.255, .095, 1.575)], [(.004, .212, 1.32), (.15, .218, 1.32), (.315, .105, 1.33)], [(.03, .25, 1.0), (.19, .258, 1.0), (.375, .13, 1.01)],
             [(.065, .295, .66), (.25, .31, .65), (.455, .165, .67)], [(.105, .355, hem), (.30, .372, hem - .01), (.525, .215, hem + .03)]]
        C = [[(mm * x, y, z) for x, y, z in c] for c in C]
        ck = S.cloth('cloak' + s, C, res=(110, 120), folds=3, fold_amp=.046, fold_top=.12, torn=.17 if mm > 0 else .26, rips=4 if mm > 0 else 6, holes=3 if mm > 0 else 6, thick=.02, seed=sd, mat=m['ox'])
        K.remesh(ck, .0098)
        K.smooth(ck, 3)
        K.displace(ck, .007, 6, 3, sd + 1, stretch=(1, 1, .3))
        K.displace(ck, .022, 2.2, 2, sd + 2, vector=True)
        p = co(ck)
        ends = lambda q, x0=float(p[:, 0].min()), n=90, w=float(np.ptp(p[:, 0])): np.clip(((q[:, 0] - x0) / w * n).astype(int), 0, n - 1)
        low_ = np.full(90, 9.0)
        np.minimum.at(low_, ends(p), p[:, 2])
        low_ = np.minimum(low_, np.minimum(np.roll(low_, 1), np.roll(low_, -1)) + .05)
        paint(ck, m['hem'], lambda c, n, sd=sd: (c[:, 2] - low_[ends(c)] < .085 + .05 * noise.fbm(c, 9, 2, sd)) & (noise.fbm(c, 24, 3, sd + 7) > -.42))
        P.add('cloak' + s, ck, 2050, bone=['chest', f'cape{s}o', f'cape{s}i'], power=3, smooth=3, texel=.8)

    # tabard: bone-white front and back panels, belted
    def arc(z, w, yc, ye, n=9):
        x = np.linspace(-1, 1, n)
        return np.stack([x * w, yc + (ye - yc) * np.abs(x) ** 2.2, np.full(n, z)], 1)
    front = S.cloth('tabF', [arc(1.47, .165, -.205, -.15), arc(1.30, .165, -.222, -.155), arc(1.10, .150, -.175, -.118), arc(.86, .185, -.215, -.15), arc(.60, .212, -.238, -.172), arc(.33, .235, -.262, -.19)],
                    res=(90, 130), folds=4, fold_amp=.021, fold_top=.12, torn=.12, rips=4, holes=2, thick=.018, seed=72, mat=m['linen'])
    K.remesh(front, .0056)                                           # fine enough for the dyed emblem
    K.displace(front, .0045, 9, 3, 73, 'ridged', stretch=(1, 1, .4))
    K.displace(front, .010, 3, 2, 74, vector=True)
    worn = lambda p, sd, k=.35: noise.fbm(p, 26, 3, sd) > -k
    bell = lambda z: np.interp(z, [0, .04, .12, .35, .62, .82, .95, 1.0], [.50, .48, .40, .30, .27, .22, .10, .0])

    def emblem(p, n):
        z, x = (p[:, 2] - .66) / .22, (p[:, 0] - .004) / .22
        bl = (np.abs(x) < bell(np.clip(z, 0, 1))) & (z > 0) & (z < 1)
        gap = (np.abs(z - .16) < .025) & (np.abs(x) < .5)
        nail = (np.abs(x) < np.interp(z, [-.62, 1.32], [.008, .05])) & (z > -.62) & (z < 1.32) | (np.abs(z - 1.33) < .035) & (np.abs(x) < .13)
        slit = (np.abs(x) < .075) & (z > .0) & (z < .9) & ~(np.abs(x) < .034)
        band = (np.abs(p[:, 2] - .475 - .02 * p[:, 0]) < .011) & (np.abs(x) > .16)
        return ((bl & ~gap & ~slit) | nail | band) & (n[:, 1] < .15) & worn(p, 75)
    paint(front, m['dye'], emblem)
    P.add('tabardF', front, 2100, bone=['chest', 'spine', 'hips', 'tabF'], power=4, smooth=2, texel=1.25)
    back = S.cloth('tabB', [arc(1.12, .13, .150, .105), arc(.86, .165, .205, .16), arc(.62, .185, .235, .19), arc(.36, .195, .262, .22)], res=(80, 90), folds=3, fold_amp=.02, torn=.2, rips=4, holes=2, thick=.018, seed=78, mat=m['linen'])
    K.remesh(back, .0088)
    K.displace(back, .0045, 9, 3, 79, 'ridged', stretch=(1, 1, .4))
    P.add('tabardB', back, 900, bone=['hips', 'tabB'], power=4, smooth=2, texel=.9)

    build_cowl(P, m)


# folds of the cowl: (angle at the collar, angle at the hem, depth, half width at the hem in metres, starts at this share of the way)
FOLDS = [(20, 34, .024, .040, .22), (-14, -8, .038, .046, .05), (-52, -40, .032, .040, .16), (-98, -104, .024, .032, .32), (-134, -144, .034, .048, .10), (-176, -168, .042, .040, .04), (152, 160, .036, .042, .08), (120, 112, .024, .036, .22)]
TAIL = 176                                                               # degrees, a little to his right


def build_cowl(P, m):
    """Pale linen thrown over both shoulders, its back drawn down into a torn point: from above the bar of the T, from behind its stem."""
    turn = lambda a: (a + np.pi) % (2 * np.pi) - np.pi
    rings = [ringline((0, .0, 1.648), .098, .108), ringline((0, .0, 1.652), .145, .152, dz=.0), ringline((0, .0, 1.605), .225, .192, dz=.045), ringline((0, .0, 1.50), .292, .222, dz=.115), ringline((0, -.002, 1.40), .328, .245, dz=.18),
             ringline((0, -.004, 1.285), .352, .262, dz=.265), ringline((0, -.004, 1.13), .362, .285, dz=.40), ringline((0, -.004, .95), .372, .315, dz=.58)]

    def hem(u):
        """Share of the way at which each column ends: short over the right shoulder, long in front, a point behind."""
        a = turn(u * 2 * np.pi)                                          # 0 in front, + to his left
        h = np.interp(np.degrees(a), [-180, -150, -122, -100, -84, -66, -40, 0, 40, 80, 120, 150, 180], [.76, .735, .69, .60, .56, .625, .70, .735, .715, .69, .70, .735, .76])
        b = np.degrees(turn(a - np.radians(TAIL)))
        h = np.maximum(h, np.interp(np.abs(b + 3 * np.sin(b * .21)), [0, 3, 9, 18, 30, 42], [1.0, .965, .905, .83, .765, .70]))
        ring = np.stack([np.cos(a), np.sin(a), 0 * a], 1) * .5
        h = h - .075 * noise.fbm(ring, 7, 3, 83, kind='billow') - .055 * noise.fbm(ring, 26, 2, 84, kind='billow')
        for x, w, d in ((-92, 5.5, .22), (-70, 3.5, .13), (-118, 3.0, .12), (-31, 2.6, .12), (7, 2.2, .10), (33, 3.0, .12), (-154, 3.2, .16), (150, 3.0, .15), (-176, 1.6, .10), (170, 1.4, .08), (108, 3, .1)):   # rips: angle, half width, depth
            h = h - d * np.clip(1 - np.abs(np.degrees(turn(a - np.radians(x)))) / w, 0, 1) ** .75
        return h

    def relief(p, u, V):
        a = turn(u * 2 * np.pi)[None, :]
        r = np.hypot(p[..., 0], p[..., 1])
        w = V / .75
        out = np.zeros(V.shape)
        for a0, a1, d, hw, at in FOLDS:
            c = np.radians(a0 + (a1 - a0) * w + 3.5 * np.sin(w * 5 + a0))
            x = np.abs(turn(a - c)) * r / (hw * (.45 + .55 * w))         # 0 in the bottom, 1 on the lip
            deep = mg.util.smoothstep(at, at + .35, w)
            out += deep * d * (-np.clip(1 - x, 0, 1) ** 1.05 + .42 * np.exp(-((x - 1.35) / .45) ** 2))
        return out + .0035 * np.sin(w * 17 + 3 * np.sin(a * 2)) * mg.util.smoothstep(.1, .5, w)

    cloaks = [p['high'] for p in P if p['name'].startswith('cloak')]
    ob, pts, h = drape('cowl', rings, hem, relief, lambda g: over_cloak(g, cloaks), (300, 110), .0125, m['cowl'])
    roll = [S.tube('roll', ringline((0, -.002, 1.648 + dz), rr, rr * 1.12, 20) + np.column_stack([np.zeros(20), np.zeros(20), .012 * np.sin(np.arange(20) * 1.9 + k)]), [(w, w * .8)] * 20, seg=10, sub=70, closed=True) for k, (dz, rr, w) in enumerate(((.004, .135, .020), (-.020, .158, .021)))]
    cw = K.fuse([ob] + roll, .0058, 'cowl', mat=m['cowl'])
    fold = mg.util.smoothstep(.002, .021, -near_field(cw, pts, h))
    fold = np.maximum(fold, over_plate(cw))
    K.displace(cw, .003, 13, 3, 84, 'ridged')
    K.displace(cw, .009, 3.4, 2, 85, vector=True)
    set_attr(cw, 'mg_fold', fold)
    P.add('cowl', cw, 2950, bone=COWL, power=3, smooth=4, texel=1.2)


def over_cloak(g, cloaks):
    """The point of the cowl lies on the cloak: the grid behind him comes out to the highest folds below it."""
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree
    trees = []
    for o in cloaks:
        o.data.calc_loop_triangles()
        trees.append(BVHTree.FromPolygons([v.co for v in o.data.vertices], [t.vertices for t in o.data.loop_triangles]))
    y = np.full(g.shape[:2], -1.0)
    for j, i in zip(*np.nonzero((g[..., 1] > .05) & (g[..., 2] < 1.56))):
        for t in trees:
            q = t.ray_cast(Vector((g[j, i, 0], 1.0, g[j, i, 2])), Vector((0, -1, 0)))[0]
            y[j, i] = max(y[j, i], q.y if q else -1)
    for _ in range(5):                                                   # cloth bridges the valleys below it
        y = np.maximum(y, np.max([np.roll(y, k, 1) for k in (-1, 1)], 0) - .004)
    hit = y > 0
    lift = np.where(hit, np.maximum(y + .020 - g[..., 1], 0), 0)
    for _ in range(6):
        lift = (lift + np.roll(lift, 1, 1) + np.roll(lift, -1, 1) + np.vstack([lift[:1], lift[:-1]]) + np.vstack([lift[1:], lift[-1:]])) / 5
    g = g.copy()
    g[..., 1] += lift
    return g


def over_plate(ob):
    """The cowl lies on the right shoulder plate with soft folds: what was inside the shell comes out to its surface."""
    p = co(ob)
    nr = np.empty(len(p) * 3)
    ob.data.vertices.foreach_get('normal', nr)
    c, r = PLATE_R
    d = p - c
    out = np.sum(nr.reshape(-1, 3) * d, 1) > 0
    a = np.arctan2(d[:, 1], -d[:, 0] + .10)
    a = a + .30 * np.sin(d[:, 2] * 17 + 1.1 * a)                          # nothing hangs like the ribs of a shell
    lip, low = np.abs(np.sin(a * 4.1 + 1.15 * np.sin(a * 1.7 + 1))), mg.util.smoothstep(.185, .09, d[:, 2])          # 0 in the valley, 1 on the lip; flat near the collar
    fold = ((.021 + .013 * np.sin(a * 2.6 + 2)) * lip ** .8 - .006) * low
    f = np.linalg.norm(d / (r + (np.where(out, .027, .014) + fold)[:, None]), axis=1)
    on = mg.util.smoothstep(-.10, -.175, p[:, 0])
    mg.util.set_co(ob, p + d * ((1 / np.minimum(f, 1) - 1) * on)[:, None])
    K.smooth(ob, 1)
    return mg.util.smoothstep(.62, .12, lip) * low * on                   # where dirt collects


def build_shoulders(P, m, J):
    # left: one oversized pauldron, four lames, a standing neck guard, nails and votive wax
    c, rad = np.array([.258, .012, 1.492]), (.232, .218, .205)
    ob, trim = [], []
    for i, (p0, p1, k, pinch) in enumerate(((-46, 34, 1.0, .02), (26, 62, .965, .03), (55, 88, .925, .035), (80, 112, .88, .05))):
        F = dome(c, rad, (p0, p1), (-80 + i * 2, 80 - i * 2), 1, k, pinch)
        ob.append(sheet('p', F, 70, 24, .0145))
        e = F(np.linspace(0, 1, 30), np.full(30, .985))
        trim.append(S.tube('pt', e, .012, seg=8, sub=56))
    e = dome(c, rad, (-46, 34), (-80, 80))(np.linspace(0, 1, 30), np.zeros(30))
    trim.append(S.tube('pt', e, .0095, seg=8, sub=56))

    def neck(U, W):
        b = np.radians(-62 + 124 * U)
        h = (.058 * np.cos((U - .56) * 2.5) ** 1.0 + .010) * W
        a = np.radians(-24)
        return np.stack([c[0] + rad[0] * np.cos(b) * np.sin(a) * .9 + .008 + .045 * W ** 1.6, c[1] + rad[1] * .93 * np.sin(b), c[2] + rad[2] * np.cos(b) ** .8 * np.cos(a) + h], -1)
    ob.append(sheet('ng', neck, 60, 16, .0135))
    trim.append(S.tube('ngt', neck(np.linspace(0, 1, 30), np.ones(30)), .0095, seg=8, sub=50))
    pl = K.fuse(ob, .0056, 'pauldron_L', mat=m['steel'])
    plates(pl, .0056, 91, 12, .005, .0015, 14)
    mg.set_mat(pl, m['steel'])
    tr = K.fuse(trim, .0052, 'trim', mat=m['pale'])
    K.displace(tr, .003, 8, 2, 92, vector=True)
    K.chip(tr, 40, (.008, .018), .5, 93)
    rp, rn = [], []
    for i, p1 in enumerate((34, 62, 88)):
        F = dome(c, rad, (0, p1 - 7), (-70, 70), 1, (1.0, .965, .925)[i] + .01)
        q = F(np.linspace(.06, .94, 6), np.ones(6))
        rp += list(q)
        rn += list(unit(q - c))
    P.add('pauldron_L', [pl, tr, rivets('r', rp, rn, .0105, m['brass'])], 2700, bone='pauldron_L', texel=1.25)
    nl = []
    for i, (a, b, ln) in enumerate(((2, -48, .085), (10, -22, .115), (16, 6, .13), (12, 33, .105), (4, 56, .075))):
        q = dome(c, rad, (a, a), (b, b))(np.zeros(1), np.zeros(1))[0]
        d = unit(unit(q - c) + (.25, 0, .15))
        nl.append(S.nail('n', q + d * ln * .78, -d, ln, .0175, .2, seed=95 + i, mat=m['iron']))
    P.add('pauldron_nails', nl, 380, bone='pauldron_L')
    # wax poured over the ridge
    surf = lambda a, b, h=0.0: (lambda q: q + unit(q - c) * h)(dome(c, rad, (a, a), (b, b))(np.zeros(1), np.zeros(1))[0])
    wx = [S.ball('w', surf(a, b, -.002), (.034 * k, .036 * k, .017 * k), (0, a, 0), seg=16) for a, b, k in ((-6, -10, 1.25), (2, 12, 1.4), (-10, 22, 1.0), (8, -2, 1.1), (-14, 4, 1.1))]
    r = S.rng(5)
    for a, b, ln in ((6, -16, 30), (12, 2, 44), (10, 15, 26), (8, 27, 38), (-2, -24, 20)):
        q = [surf(a + ln * f, b + r.normal(0, 1.5) * f, .004) for f in (0, .35, .7, 1)]
        wx.append(S.tube('wd', q, [.013, .0085, .0085, .0115], seg=8, sub=16))
    stub = surf(-8, 6)
    wx += [S.tube('st', [stub, stub + (-.004, .002, .035), stub + (-.006, .004, .062)], [.024, .021, .019], seg=12), S.tube('st2', [surf(0, 20), surf(0, 20) + (.004, .006, .036)], [.019, .016], seg=12)]
    wx = K.fuse(wx, .0045, 'wax', mat=m['wax'])
    K.displace(wx, .002, 18, 2, 97)
    P.add('wax', wx, 700, bone='pauldron_L', texel=1.1)

    # right: small, close to the body, half under the cowl
    c2, r2 = PLATE_R
    ob, trim = [], []
    for i, (p0, p1, k) in enumerate(((-38, 44, 1.0), (36, 74, .955), (66, 104, .90))):
        F = dome(c2, r2, (p0, p1), (-76, 76), -1, k, .05)
        ob.append(sheet('p', F, 54, 18, .0135))
        trim.append(S.tube('pt', F(np.linspace(0, 1, 26), np.full(26, .985)), .0100, seg=8, sub=44))
    pr = K.fuse(ob, .0055, 'pauldron_R', mat=m['steel'])
    plates(pr, .0055, 101, 7, .004, .0015, 8)
    mg.set_mat(pr, m['steel'])
    tr = K.fuse(trim, .005, 'trim', mat=m['pale'])
    K.displace(tr, .003, 8, 2, 102, vector=True)
    P.add('pauldron_R', [pr, tr], 1250, bone='pauldron_R')


def fist(wr, df, mm):
    """What both gauntlets are modelled with: closed in the air, laid round the handle when the skin is bound (grip.py)."""
    return dict(wrist=wr - df * .012, direction=df, palm=(-mm * .7, 0, -.7), size=.25, curl=80 if mm < 0 else 74, spread=5, side=mm, thin=1.12, seed=5 + mm)


def build_arms(P, m, J):
    for s, mm in SIDES:
        sh, el, wr, h1 = J('upperarm' + s), J('forearm' + s), J('hand' + s), J('hand' + s, 1)
        du, df = unit(el - sh), unit(wr - el)
        out = unit(np.array([mm * .7, 0, .7]))
        sl = S.tube('sleeve', [J('clavicle' + s, .45), sh, sh * .55 + el * .45, el - du * .02, el + df * .05], [(.075, .08), (.078, .084), (.064, .07), (.055, .058), (.05, .052)], seg=26, sub=36, mat=m['mail'])
        K.remesh(sl, .0085)
        K.displace(sl, .005, 13, 3, 110 + mm, 'ridged')
        P.add('sleeve' + s, sl, 520, bone=['clavicle' + s, 'upperarm' + s, 'forearm' + s, 'chest'], power=5, texel=.7)
        # rerebrace, couter with a fan, vambrace with a flared cuff
        rb = [limb('rb', sh, el, [(.42, .062, .068, .066), (.45, .068, .075, .072), (.66, .066, .072, .068), (.86, .062, .066, .064), (.90, .055, .060, .058)], out, 40, 24, k=1.14)]
        cu = [S.ball('c', el + out * .010, (.072, .076, .072)), S.ball('cf', el + out * .046, (.096, .096, .096), seg=28)]
        S.deform(cu[1], lambda p, n, c0=el + out * .046: c0 + (p - c0) - np.outer((p - c0) @ out, out) * .74)
        va = [limb('va', el, wr, [(.16, .050, .054, .052), (.20, .058, .062, .058), (.42, .058, .064, .058), (.78, .046, .050, .048), (.90, .043, .046, .045)], out, 40, 30, k=1.14)]
        va.append(S.tube('vr', el + df * .062 + around(df, .070), [(.009, .011)] * 16, seg=8, sub=44, closed=True))
        cuff = limb('cuff', el, wr, [(.62, .053, .057, .053), (.64, .060, .064, .060), (.80, .050, .053, .051), (.97, .040, .042, .040), (1.0, .036, .038, .036)], out, 40, 24, k=1.2)
        arm = K.fuse(rb + cu + va + [cuff], .0056, 'plate' + s, mat=m['arm'])
        plates(arm, .0056, 114 + mm, 8, .003, chips=10)
        mg.set_mat(arm, m['arm'])
        paint(arm, m['pale'], lambda p, n, a=el, d=df, L=np.linalg.norm(wr - el): (lambda t: ((t > .60) & (t < .665)) | ((t > .195) & (t < .26)))((p - a) @ d / L))
        P.add('plate' + s, arm, 1150, bone=['upperarm' + s, 'forearm' + s], power=9, smooth=1)
        # gauntlet: the fist closes around a grip along the front axis
        palm = unit(np.array([-mm * .7, 0, -.7]))
        g = S.hand('hand', **fist(wr, df, mm))
        bk = S.ball('bk', wr + df * .062 - palm * .014, (.056, .052, .032), seg=20)
        kn = [S.ball('k', wr + df * .108 - palm * .012 + np.array([0, y, 0]), .019, seg=10) for y in (-.040, -.013, .013, .040)]
        hd = K.fuse([g, bk] + kn, .0046, 'gauntlet' + s, mat=m['dark'])
        K.displace(hd, .0022, 34, 2, 120 + mm, 'ridged')
        mg.set_mat(hd, m['limb'])
        P.add('gauntlet' + s, hd, 1050, bone=['forearm' + s, 'hand' + s, 'fingers' + s], power=6, smooth=1, texel=1.15)
    # left forearm: the chain he calls the others with, and its loose end
    el, wr = J('forearm_L'), J('hand_L')
    df = unit(wr - el)
    a = unit(np.cross(df, (0, 1, .1)))
    b = np.cross(df, a)
    w = np.linspace(0, 2 * np.pi * 3.4, 70)
    path = el + df * (.07 + .115 * np.linspace(0, 1, 70))[:, None] + (np.cos(w)[:, None] * a + np.sin(w)[:, None] * b) * np.linspace(.083, .072, 70)[:, None]
    P.add('wrapchain', S.chain('wc', path, .034, .0068, mat=m['iron'], seed=3), 760, bone='forearm_L', voxel=.0085)
    f0, f1 = J('forearm_L', .72), J('forearm_L', .8)
    P.add('loosechain', S.chain('lc', [f0 + (0, 0, -.045), f1 + (0, 0, -.17), f1 + (0, 0, -.29), f1 + (0, 0, -.40)], .042, .0075, mat=m['iron'], seed=4), 560, bone=['forearm_L', 'fchain'], power=8, smooth=0)


def build_legs(P, m, J):
    for s, mm in SIDES:
        hp, kn, an, ba, to = J('thigh' + s), J('shin' + s), J('foot' + s), J('toe' + s), J('toe' + s, 1)
        th = limb('th', hp, kn, [(-.05, .088, .085, .092), (.2, .092, .095, .096), (.6, .078, .084, .080), (1.0, .058, .062, .062)], seg=40, mat=m['wool'])
        K.remesh(th, .0095)
        K.displace(th, .005, 11, 3, 130 + mm, 'ridged')
        P.add('thigh' + s, th, 360, bone=['hips', 'thigh' + s, 'shin' + s], power=5, texel=.6)
        cs = [limb('cu', hp, kn, [(.30, .086, .094, .05), (.33, .096, .106, .06), (.62, .087, .098, .06), (.90, .074, .080, .055), (.94, .062, .07, .05)], seg=44, n=30, k=1.08)]
        kc = [S.ball('k', kn + (0, -.036, .0), (.078, .074, .086)), S.ball('kf', kn + (mm * .066, -.004, .0), (.026, .078, .088)),
              limb('kr', hp, kn, [(1.10, .052, .066, .05), (1.13, .064, .080, .06), (1.17, .062, .076, .058)], seg=40, n=12, k=1.18), limb('kr', hp, kn, [(.84, .060, .070, .05), (.87, .076, .086, .06), (.91, .072, .080, .058)], seg=40, n=12, k=1.18)]
        cs = K.fuse(cs, .0062, 'cuisse', mat=m['limb'])
        plates(cs, .0062, 134 + mm, 5)
        mg.set_mat(cs, m['limb'])
        P.add('cuisse' + s, cs, 420, bone='thigh' + s, texel=.8)
        gr = [limb('gr', kn, an, [(.10, .058, .062, .062), (.13, .068, .072, .074), (.36, .068, .070, .084), (.70, .052, .056, .060), (.785, .049, .055, .057), (.81, .063, .071, .070), (.87, .061, .068, .067), (.895, .051, .058, .058), (1.0, .050, .056, .056)], seg=44, n=44, k=1.17)]
        S.deform(gr[0], lambda p, n, x0=kn[0]: p + np.column_stack([0 * p[:, 0], -.012 * np.exp(-((p[:, 0] - x0) / .018) ** 2) * (n[:, 1] < 0), 0 * p[:, 0]]))
        gr = K.fuse(gr + kc, .0058, 'greave', mat=m['limb'])
        plates(gr, .0058, 138 + mm, 7, chips=8)
        mg.set_mat(gr, m['limb'])
        t0 = lambda p: (kn[2] - p[:, 2]) / (kn[2] - an[2])
        paint(gr, m['pale'], lambda p, n, x0=kn[0]: (np.abs(t0(p) - .135) < .022) | ((t0(p) > .795) & (t0(p) < .885)) | (np.abs(t0(p) + .125) < .032) | (np.abs(p[:, 0] - x0) < .009) & (n[:, 1] < -.2) & (t0(p) > .2))
        P.add('greave' + s, gr, 850, bone='shin' + s, texel=.9)
        ob = [S.tube('ft', [an + (0, .062, -.038), an + (0, .02, -.02), an * .5 + ba * .5 + (0, 0, .024), ba + (0, .0, .022), to + (0, .0, .012), to + (mm * -.004, -.062, .004)],
                     [(.050, .050), (.062, .066), (.066, .056), (.070, .044), (.056, .034), (.022, .020)], seg=26, sub=50, up=(0, 0, 1))]
        bt = K.fuse(ob, .0062, 'boot', mat=m['boot'])
        lam = lambda y: np.abs(((y * 24) % 1) - .5) * 2
        S.deform(bt, lambda p, n: np.column_stack([p[:, :2] + n[:, :2] * (.004 * lam(p[:, 1]) * (p[:, 1] < .02))[:, None], np.maximum(p[:, 2] + n[:, 2] * .005 * lam(p[:, 1]) * (p[:, 1] < .02), 0)]))
        plates(bt, .0062, 142 + mm, 3, .002)
        S.deform(bt, lambda p, n: np.column_stack([p[:, :2], np.maximum(p[:, 2], 0)]))
        mg.set_mat(bt, m['boot'])
        P.add('boot' + s, bt, 480, bone=['foot' + s, 'toe' + s], power=8, smooth=1, texel=.8)


def build_trinkets(P, m, J):
    # belt over the tabard, a second one slung low to the left, brass buckle
    bl = [loft('b1', [(1.078, .186, .186, .160, 0, 0, 2.3), (1.082, .193, .194, .167, 0, 0, 2.3), (1.128, .192, .194, .166, 0, 0, 2.3), (1.132, .185, .186, .159, 0, 0, 2.3)], 72, 18)]
    low = ringline((0, .0, 1.045), .212, .195, 24)
    low[:, 2] -= .055 * (low[:, 0] / .21) + .01
    bl.append(S.tube('b2', low, [(.008, .021)] * 24, seg=10, sub=90, closed=True, up=(0, 0, 1)))
    bl = K.fuse(bl, .0056, 'belt', mat=m['leather'])
    K.displace(bl, .004, 5, 2, 150, vector=True)
    K.displace(bl, .0015, 24, 3, 151)
    a = np.linspace(0, 2 * np.pi, 16, endpoint=False)
    sq = lambda v: np.sign(v) * np.abs(v) ** .5
    bk = [S.tube('bk', np.stack([sq(np.cos(a)) * .040, np.full(16, -.206), 1.105 + sq(np.sin(a)) * .036], 1), .0085, seg=8, sub=40, closed=True), S.tube('bp', [(-.042, -.208, 1.105), (.0, -.212, 1.106), (.036, -.21, 1.105)], .0065, seg=8)]
    bk = K.fuse(bk, .0045, 'buckle', mat=m['brass'])
    w = np.radians(np.arange(0, 360, 24) + 12)
    pts = np.stack([np.cos(w) * .192, np.where(np.sin(w) < 0, .196, .168) * np.sin(w), np.full(len(w), 1.105)], 1)
    pts = pts[~((np.abs(pts[:, 0]) < .06) & (pts[:, 1] < 0))]
    P.add('belt', [bl, bk, rivets('br', pts, unit(pts * (1, 1, 0)), .0085, m['brass'])], 1150, bone='hips', texel=1.1)
    # penance bells on the left hip, each a little different
    ob = []
    for i, (x, y, z, k) in enumerate(((.155, -.165, .985, 1.0), (.215, -.12, .955, 1.15), (.182, -.185, .90, .82), (.24, -.07, .90, .9), (.125, -.215, .93, .75))):
        k *= 1.12
        top = np.array([x, y, z])
        ob.append(S.lathe('bell', [(.004, 0), (.020, -.003), (.027, -.02), (.031, -.048), (.046, -.070), (.050, -.079)], 22, .002, i, thick=.007, mat=m['brass']))
        S.place(ob[-1], top, (8 * np.sin(i * 2.1), 10 * np.cos(i * 1.7), 0), k)
        ob.append(S.ball('cl', top + (0, 0, -.078 * k), .012 * k, seg=8, mat=m['iron']))
        ob.append(S.tube('th', [top + (0, 0, -.004), top * .5 + np.array([x * .93, y * .93, 1.03]) * .5, (x * .93, y * .93, 1.05)], .0062, seg=6, sub=8, mat=m['leather']))
    P.add('bells', ob, 1150, bone=['bells'], power=4, smooth=0, texel=1.2)
    # chain swag and a ring of coffin nails on the right hip
    sw = [S.chain('sw', [(-.06, -.205, 1.07), (-.13, -.19, .97), (-.205, -.11, .945), (-.225, .0, 1.0), (-.205, .07, 1.07)], .040, .0072, mat=m['iron'], seed=8)]
    for i in range(4):
        p0 = np.array([-.17 - .012 * i, -.165 + .028 * i, .955])
        sw.append(S.nail('kn', p0, (-.12 + .05 * i, -.12, -1), .15 - .012 * i, .014, .15, seed=160 + i, mat=m['iron']))
    P.add('swag', sw, 950, bone='hips')


def low():
    split_bake(mg.Parts.load(), ID, WORK, 2048)


def look():
    objs = [p['high'] for p in mg.Parts.load()]
    for o in objs:
        set_attr(o, 'mg_pos', co(o))
        set_attr(o, 'mg_ao', np.ones(len(o.data.vertices)))
    V.sheet(objs, WORK / 'look.png')


# --- rig and clips ---------------------------------------------------------------------------------------------------
def rig():
    lo = baked_mesh(ID, WORK)
    for n in lo.data.materials[0].node_tree.nodes:                      # calmer folds: from the game camera the white cloth is one big shape
        if n.type == 'NORMAL_MAP':
            n.inputs['Strength'].default_value = .7
    arm = bpy.data.objects['Rig']
    t = R.table(arm)
    tuck(lo)
    J = lambda b, f=0.0: R.J(t, b, f)
    k, held = {}, {}
    for s, mm in SIDES:
        wr, el = J('hand' + s), J('forearm' + s)
        h = S.hand_lines(**fist(wr, unit(wr - el), mm))
        held[s] = G.close(lo, 'gauntlet' + s, h, GRIP)
        k[s] = GRIP.socket(h)
    R.bind(lo, arm, rules={'cowl': COWL})
    for s in held:
        G.weigh(lo, *held[s], s)
    ride(lo)
    R.sockets(arm, right=k['_R'], left=k['_L'], head=(0, 0, 1.92))


def tuck(lo):
    """Room for the layers when he moves: the padded skirt goes back from the tabard."""
    names = [m['name'] for m in json.loads(lo['mg_parts'])]
    part, p, up = get_attr(lo, 'mg_part'), co(lo), mg.util.smoothstep
    s = part == names.index('skirt')
    p[s, 1] += .030 * up(.02, -.14, p[s, 1])
    mg.util.set_co(lo, p)


def ride(lo):
    """Whose movement the cowl follows. Over the right shoulder: the plate below it, so the plate never comes through when the arm swings
    forward. Behind: the cloak it lies on, so the point streams with the cloak in a run."""
    from mathutils.kdtree import KDTree
    names = [m['name'] for m in json.loads(lo['mg_parts'])]
    part, p, up = get_attr(lo, 'mg_part').astype(int).ravel(), co(lo), mg.util.smoothstep
    cowl = part == names.index('cowl')
    has = lambda i: {q.group: q.weight for q in lo.data.vertices[int(i)].groups}
    cloak = np.nonzero(np.isin(part, [i for i, n in enumerate(names) if n.startswith('cloak')]))[0]
    kd = KDTree(len(cloak))
    for i in cloak:
        kd.insert(p[i], int(i))
    kd.balance()
    plate, tail = up(-.10, -.20, p[:, 0]) * up(1.28, 1.42, p[:, 2]) * cowl, up(1.50, 1.34, p[:, 2]) * up(.06, .15, p[:, 1]) * cowl
    for i in np.nonzero(np.maximum(plate, tail) > .01)[0]:
        i, new = int(i), {}
        for g, k in ((has(i), (1 - plate[i]) * (1 - tail[i])), ({lo.vertex_groups['pauldron_R'].index: 1.0}, plate[i] * (1 - tail[i]))):
            for a, b in g.items():
                new[a] = new.get(a, 0) + b * float(k)
        if tail[i] > .01:
            near = [(q, 1 / (d + .02)) for _, q, d in kd.find_n(p[i] * (1, 0, 1) + (0, p[i][1] - .02, 0), 10)]
            for q, k in near:
                for a, b in has(q).items():
                    new[a] = new.get(a, 0) + b * k / sum(k for _, k in near) * float(tail[i])
        best = sorted(new.items(), key=lambda q: -q[1])[:4]
        for a in has(i):
            lo.vertex_groups[a].remove([i])
        for a, b in best:
            lo.vertex_groups[a].add([i], b / sum(b for _, b in best), 'REPLACE')


def anim():
    arm, lo = bpy.data.objects['Rig'], bpy.data.objects[ID]
    for a in list(bpy.data.actions):
        bpy.data.actions.remove(a)
    cl = AN.write_all(arm, AN.clips())
    AN.sunk(arm, lo, cl)
    p = X.character(arm, lo, OUT / f'{ID}.glb', cl)
    gear_lib.cut_base(ID, p, lo)                                           # order of the triangles and gear.json: docs/gear-on-body.md
    n = mg.util.tri_count(lo)
    h = float(co(lo)[:, 2].max())
    X.events(cl, OUT / 'anim-events.json', ID, h, n)
    X.check(p, cl, height=2.05, max_tris=39000, events_path=OUT / 'anim-events.json')
    mg.log('bones', len(arm.data.bones), 'size', [round(float(v), 3) for v in np.ptp(co(lo), axis=0)], 'bytes', p.stat().st_size)


def hold(arm, wid='greatsword'):
    """Put a weapon file into the right hand, as the game does."""
    old = set(bpy.data.objects)
    f = OUT.parent / f'weapon-{wid}' / f'weapon-{wid}.glb'
    if f.exists():
        bpy.ops.import_scene.gltf(filepath=str(f))
        new = [o for o in bpy.data.objects if o not in old]
        ob = next(o for o in new if o.type == 'MESH')
        M = ob.matrix_world.copy()
        for o in new:
            if o is not ob:
                bpy.data.objects.remove(o, do_unlink=True)
    else:
        ob = S.box('w', (0, 0, .75), (.11, .02, 1.14))
        ob = mg.util.join([ob, S.box('g', (0, 0, .16), (.34, .04, .04)), S.box('h', (0, 0, -.08), (.03, .03, .5))], 'weapon')
        ob.data.materials.append(bpy.data.materials.new('w'))
        M = Matrix.Identity(4)
    A.rest(arm)
    S0 = Matrix(json.loads(arm['mg_sockets'])['Socket_RightHand']['matrix'])
    ob.parent, ob.parent_type, ob.parent_bone = arm, 'BONE', 'hand_R'
    b = arm.data.bones['hand_R']
    ob.matrix_parent_inverse.identity()
    ob.matrix_basis = (b.matrix_local @ Matrix.Translation((0, b.length, 0))).inverted() @ S0 @ M
    return ob


FILM = dict(idle=8, walk=8, run=8, stun=8, attack1=None, attack2=None, attack3=None, core=None, tactical=None, guard=None, ultimate=[0, 1, 2, 3, 4, 6, 8, 12, 16, 17, 18, 19, 21, 24, 27, 30], evade=None, hit=None, death=None, spawn=None)


GAME, BACK, SIDE = (35, V.PITCH, 3.3), (-55, V.PITCH, 3.3), (90, 6, 3.1)


def film(arm, name, cols=8, cell=250, views=None):
    """One clip big enough to judge the poses: a row per camera (yaw of the figure, pitch, metres per cell), up to `cols` frames per row."""
    views = views or ((GAME, BACK, SIDE) if name in ('walk', 'run', 'attack1', 'attack2', 'attack3') else (GAME, SIDE))
    ms = [o for o in arm.children_recursive if o.type == 'MESH']
    n = int(bpy.data.actions[name].frame_range[1])
    fr = FILM[name] if cols > 4 else 4
    if isinstance(fr, int):
        fr = [round(i * n / fr) for i in range(fr)]
    fr = fr or (list(range(n + 1)) if n < 2 * cols else [round(i * n / (2 * cols - 1)) for i in range(2 * cols)])
    snaps = []
    for f in fr:
        A.play(arm, name, f)
        bpy.context.view_layer.update()
        snaps.append(V._snap(ms))
    rows = []
    for yaw, pitch, view in views:
        for k in range(0, len(fr), cols):
            part = snaps[k:k + cols]
            sc = V._scene(f'f{len(rows)}', cell * cols, cell, 10)
            V._rig_lights(sc)
            V._ground(sc)
            p = np.radians(pitch)
            up, fw = np.array([0, np.sin(p), np.cos(p)]), np.array([0, -np.cos(p), np.sin(p)])
            mid = np.array([0, 0, .92])
            for i, s in enumerate(part):
                x = (i - (cols - 1) / 2) * view
                V._put(sc, s, x, yaw)
                V._label(sc, f'{name} {fr[k + i]}/{n}' if i == 0 else f'{fr[k + i]}', tuple(np.array([x - view * .47, 0, 0]) + mid + up * view * .42 + fw * 4), view * .07, pitch)
            V._camera(sc, tuple(mid), pitch, 30, ortho=view)
            rows.append(V._render(sc))
    V._save(np.concatenate(rows, 0), WORK / f'{"film" if cols > 4 else "close"}_{name}.png')


def preview(which=None):
    arm = bpy.data.objects['Rig']
    hold(arm)
    for k in which or ['turn', *FILM]:
        if k == 'turn':
            V.sheet([arm], WORK / 'turn.png', clips=['idle'], phases=[0, .5])
        elif k.startswith('close-'):                                     # close-idle: four frames, large, to judge hands, cowl and cloth
            film(arm, k[6:], 4, 500, ((35, V.PITCH, 2.5), (-40, 20, 2.3)))
        else:
            film(arm, k)


if __name__ == '__main__':
    args = mg.util.args()
    assert args, 'name a stage after --, or run this file with python3 for all of them'
    bpy.context.preferences.filepaths.save_version = 0
    load = lambda f: bpy.ops.wm.open_mainfile(filepath=str(WORK / f'{f}.blend'))
    if args[0] == 'maps' and len(args) > 1:                              # maps color orm: one job per map on a busy machine
        load('low')
        bake_maps(ID, WORK, 2048, args[1:], **SHADE)
    else:
        WORK.mkdir(parents=True, exist_ok=True)
        for a in args:
            mg.log('stage', a)
            if a == 'high':
                S.reset()
                high()
                bpy.ops.wm.save_as_mainfile(filepath=str(WORK / 'high.blend'))
            elif a == 'low':
                load('high')
                low()
                bpy.ops.wm.save_as_mainfile(filepath=str(WORK / 'low.blend'))
            elif a == 'maps':
                load('low')
                bake_maps(ID, WORK, 2048, MAPS, **SHADE)
            else:
                k, _, only = a.partition(':')                            # preview:walk,run shows only those clips
                load({'look': 'high', 'rig': 'low', 'anim': 'rig', 'preview': 'anim'}[k])
                dict(look=look, rig=rig, anim=anim, preview=lambda: preview(only.split(',') if only else None))[k]()
                if k in ('rig', 'anim'):
                    bpy.ops.wm.save_as_mainfile(filepath=str(WORK / f'{k}.blend'))
