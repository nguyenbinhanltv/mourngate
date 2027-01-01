"""The second hero: the Rimebinder. A drowned chorister, slim and upright: wax death mask, crown of candle stubs burned out and frozen, a star of
wax that ran down over hood and shoulders, a long dark coat with a frost-stiff pale hem, bare forearms.

python3 tools/blender/characters/rimebinder.py             # everything: each stage is a short job of its own in the machine queue

BL="node scripts/slot.mjs blender 1 --max 240 -- /opt/homebrew/bin/blender -b --factory-startup --python-exit-code 1 --python"
$BL tools/blender/characters/rimebinder.py -- high         # one stage: model (`look` renders it)
$BL tools/blender/characters/rimebinder.py -- low          # low-poly, AO, atlas
$BL tools/blender/characters/rimebinder.py -- maps color   # 2048 px maps: color, orm, normal, emissive, together or one per job
$BL tools/blender/characters/rimebinder_weapons.py -- staff_rime   # one weapon (own atlas and GLB each); `sheet` renders the lineup
$BL tools/blender/characters/rimebinder.py -- rig anim     # skeleton, weights, sockets; clips, GLB, anim-events.json, check
$BL tools/blender/characters/rimebinder.py -- preview:run  # films with the staff in hand; without a name all clips

Skeleton helpers, bake stages, hand solver and films are those of the Penitent (penitent.py, penitent_lib.py, penitent_anim.py).
"""
import json
import os
import pathlib
import sys
import traceback

JOBS = [('rimebinder', 'high'), ('rimebinder', 'low'), ('rimebinder', 'maps', 'color', 'orm', 'normal', 'emissive'),
        *[('rimebinder_weapons', w) for w in ('staff_rime', 'orb_umbral', 'scythe_choir', 'sheet')], ('rimebinder', 'rig', 'anim'),
        ('rimebinder', 'preview:turn,idle,walk,run'), ('rimebinder', 'preview:attack1,attack2,attack3,core,tactical'), ('rimebinder', 'preview:guard,ultimate,evade,hit,stun,death,spawn')]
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

import mg  # noqa: E402
from mg import materials as M, noise, preview as V, rig as R, scene as S, sculpt as K  # noqa: E402
from mg.util import co, set_attr, smoothstep, unit  # noqa: E402

from mg import animate as A, export as X  # noqa: E402

import penitent as PN  # noqa: E402  the films and the weapon in the hand
import gear_lib  # noqa: E402
import grip as G  # noqa: E402
import rimebinder_anim as AN  # noqa: E402
from rimebinder_weapons import small_glow  # noqa: E402
from penitent_lib import MAPS, around, baked_mesh, bake_maps, limb, loft, paint, plates, ringline, rivets, split_bake  # noqa: E402

ID = 'rimebinder'
GRIP = G.Handle(.086, .038, AN.TILT, .0215)                              # a staff lies nearly straight across the palm: it stands upright beside him
HOOK = G.Handle(.074, .044, AN.TILT, .0215)                              # the open hand hooks its fingers over it, so it lies further back
WORK = mg.ROOT / 'artifacts/art/rimebinder'
OUT = mg.ROOT / 'public/assets/characters/rimebinder'
H = 1.80                                                                 # with the longer legs the skull ends at 1.85, the crown at 2.05
SIDES = (('_L', 1), ('_R', -1))
SHADE = dict(ao_mul=.70, ao_floor=.45)                                   # as the Penitent: he has to stay readable in the dark zones


# --- skeleton --------------------------------------------------------------------------------------------------------
def bones():
    t = R.humanoid(H, arm_angle=45, shoulder=.092, hip=.050, arm_len=1.05, leg_len=1.04)
    J = lambda b, f=0.0: R.J(t, b, f)
    for s, m in SIDES:
        sh, el, w, w1 = J('upperarm' + s), J('forearm' + s), J('hand' + s), J('hand' + s, 1)
        R.add_bone(t, 'pauldron' + s, 'clavicle' + s, sh, sh + (m * .1, 0, -.04))      # carries the wax on the shoulder
        R.add_bone(t, 'fingers' + s, 'hand' + s, w + (w1 - w) * .52, w1)
        df = unit(w - el)
        R.add_chain(t, 'sleeve' + s[1], 'forearm' + s, [el + df * .04, el + df * .07 + (0, 0, -.13), el + df * .08 + (0, 0, -.25)])
    # coat: an open skirt on eight chains; front edges, sides and the two halves of the train
    for n, m in (('coatL', 1), ('coatR', -1)):
        R.add_chain(t, n + 'f', 'hips', [(m * .085, -.125, 1.05), (m * .11, -.185, .76), (m * .135, -.215, .48), (m * .16, -.235, .20)])
        R.add_chain(t, n + 's', 'hips', [(m * .150, .010, 1.05), (m * .205, .030, .76), (m * .245, .055, .48), (m * .275, .075, .18)])
        R.add_chain(t, n + 'b', 'hips', [(m * .065, .120, 1.05), (m * .085, .205, .77), (m * .095, .300, .48), (m * .085, .405, .22), (m * .06, .50, .07)])
    R.add_chain(t, 'bells', 'hips', [(.150, -.085, 1.02), (.175, -.105, .92), (.18, -.115, .82)])
    return t


def soft(fn, *a):
    """With MG_DEBUG=1 one broken section does not stop the others."""
    if not os.environ.get('MG_DEBUG'):
        return fn(*a)
    try:
        return fn(*a)
    except Exception:
        traceback.print_exc()


# --- high poly -------------------------------------------------------------------------------------------------------
FROST = '#c3d5db'


def mats():
    m = {}
    rime = dict(grime='#8fa5af', grime_amount=.80, grime_z=(.12, .50))
    m['coat'] = M.wool('coat', base='#2e373e', dark='#20272c', light='#3f4a52', tint='#33343f', tint_amount=.35, edge='#5d6d76', edge_amount=.35, dirt='#0f1316', dirt_amount=.8, pattern_scale=1.8, pattern_dark=.1, streaks=.22, bump=.22, **rime)
    m['coatfrost'] = M.wool('coatfrost', base='#8fa3ac', dark='#5f727b', light='#bccdd3', tint='#77909c', tint_amount=.3, edge='#dcebf0', edge_amount=.6, dirt='#2b353b', dirt_amount=.6, pattern_scale=1.8, pattern_dark=.08, streaks=.1, grime_amount=0, bump=.3)
    m['hood'] = M.wool('hood', base='#2a3239', dark='#1c2227', light='#39434a', edge='#5a6870', edge_amount=.35, dirt='#0d1012', pattern_scale=1.8, pattern_dark=.1, grime_amount=0, streaks=.2)
    m['robe'] = M.linen('robe', base='#5e6a70', dark='#434d53', light='#7d8a8f', tint='#565b66', tint_amount=.35, edge='#9aa7ab', edge_amount=.35, dirt='#1f2529', dirt_amount=.7, pattern_scale=2, pattern_dark=.12, grime='#a9bbc2', grime_amount=.7, grime_z=(.40, .62), streaks=.35)
    m['wrap'] = M.linen('wrap', base='#6d7678', dark='#4b5355', light='#8d9698', tint='#5a5652', tint_amount=.4, edge='#aab4b6', edge_amount=.4, dirt='#24282a', grime='#a9bbc2', grime_amount=.5, grime_z=(.0, .2), pattern_scale=2)
    m['wool'] = M.wool('hose', base='#23282d', dark='#15181b', light='#343b41', grime_amount=.2)
    m['wax'] = M.wax('wax', base='#cdd6d6', dark='#9fadb1', light='#e6eeee', tint='#a9bcc4', tint_amount=.35, edge='#f4fafa', edge_amount=.5, dirt='#4a565c', dirt_amount=.55, grime_amount=0, streaks=.12, rough=.38)
    m['mask'] = M.wax('mask', base='#bfc6c3', dark='#98a3a5', light='#d8dedb', tint='#8f9ea6', tint_amount=.3, edge='#eef3f2', edge_amount=.35, dirt='#353c40', dirt_amount=.85, grime_amount=0, streaks=.1, rough=.40)
    m['skin'] = M.dead_skin('skin', base='#b5b3aa', dark='#8b8f8f', light='#d2cfc5', tint='#8493a0', tint_amount=.4, edge='#e0ddd3', edge_amount=.35, dirt='#50545a', dirt_amount=.8, pattern_dark=.16, grime_amount=0, streaks=.05, rough=.55)
    m['bitten'] = M.dead_skin('bitten', base='#4b5660', dark='#2f3841', light='#6d7a84', tint='#3a3f52', edge='#94a4ae', edge_amount=.4, grime_amount=0, streaks=0)
    m['iron'] = M.rusted_iron('iron', detail=2, base='#43474a', dark='#26292c', light='#5d6164', tint='#4f443d', tint_amount=.35, edge='#a9b0b0', edge_amount=.8, metal=.7, rough=.6, patina='#4d4037', patina_amount=.3, grime_amount=0)
    m['bell'] = M.bronze('bell', detail=3, base='#6f6f62', dark='#45463f', light='#8f9080', tint='#4f5a55', edge='#cfd2c2', patina='#4f6f6c', patina_amount=.5, metal=.8, grime_amount=0)
    m['rope'] = M.linen('rope', base='#6b7173', dark='#464b4d', light='#8b9192', edge='#aab3b3', edge_amount=.4, detail=2, grime_amount=0)
    m['leather'] = M.leather('leather', base='#2f3032', dark='#1d1e20', light='#474a4d', edge='#7b8488', edge_amount=.55, grime=FROST, grime_amount=.5, grime_z=(-.03, .055))
    m['ice'] = M.smart('ice', None, base='#b4ced8', dark='#7e9dab', light='#e2f2f7', tint='#98bccb', rough=.16, rough_var=.1, edge='#f2fbff', edge_amount=.6, dirt_amount=.1, grime_amount=0, streaks=0, bump=.1, emit='#9fd0e2', emit_strength=.35)
    m['glow'] = M.ember('glow', color='#bfe6f4', strength=2.0, base='#a9ccd8', dark='#83a9b8')
    m['wick'] = M.smart('wick', None, base='#17191b', dark='#0c0d0e', light='#2a2d30', rough=.95, edge_amount=.2, grime_amount=0, streaks=0)
    m['void'] = M.smart('void', None, base='#070809', dark='#040505', light='#0b0c0e', rough=1.0, edge_amount=0, bump=0, dirt_amount=0, grime_amount=0, streaks=0, tint_amount=0)
    return m


def high():
    t = bones()
    J = lambda b, f=0.0: R.J(t, b, f)
    P = mg.Parts()
    m = mats()
    for part in (build_head, build_crown, build_star, build_coat, build_arms, build_legs, build_belt):
        soft(part, P, m, J)
        mg.log(part.__name__)
    for p in P:
        K.finish(p['high'])
    P.tag()
    R.build(t)
    mg.log('high triangles', sum(mg.util.tri_count(p['high']) for p in P), 'low budget', sum(p['tris'] for p in P))


def ring(c, d, ra, rb, major=(0, 0, -1), n=22, low=1.0):
    """Points around c across the direction d; `major` shows where rb lies, `low` stretches that side alone (a hanging sleeve)."""
    d = unit(d)
    b = np.asarray(major, float)
    b = unit(b - d * (b @ d))
    a = np.cross(b, d)
    w = np.linspace(0, 2 * np.pi, n, endpoint=False)
    k = np.cos(w)
    return np.asarray(c, float) + np.outer(np.sin(w) * ra, a) + np.outer(k * rb * np.where(k > 0, low, 1), b)


def build_head(P, m, J):
    # death mask of a singing chorister: lids shut, mouth open
    e = [S.ball('c', (0, .006, 1.752), (.076, .092, .084)), S.ball('f', (0, -.046, 1.706), (.057, .050, .076)), S.ball('ch', (0, -.066, 1.634), (.030, .026, .022)), S.ball('br', (0, -.079, 1.745), (.053, .021, .012)),
         S.tube('n', [(0, -.090, 1.742), (0, -.108, 1.716), (0, -.116, 1.697)], [.007, .0095, .0125], seg=10), S.ball('na', (.010, -.100, 1.694), (.009, .011, .008)), S.ball('na', (-.010, -.100, 1.694), (.009, .011, .008)),
         S.tube('j', [(.052, -.012, 1.690), (.044, -.040, 1.656), (0, -.072, 1.630), (-.044, -.040, 1.656), (-.052, -.012, 1.690)], [.014, .013, .013, .013, .014])]
    for s in (-1, 1):
        e += [S.ball('cb', (s * .040, -.068, 1.703), (.023, .021, .013), (0, s * 18, 0)), S.ball('lid', (s * .029, -.079, 1.723), (.0185, .015, .0115)),
              S.tube('lash', [(s * .013, -.091, 1.718), (s * .028, -.0965, 1.7145), (s * .044, -.086, 1.719)], [.0026, .0034, .0024], seg=6)]
    lips = [S.tube('lip', [(np.cos(a) * .0185, -.094 + .012 * np.cos(a) ** 2 + .010 * (np.sin(a) < 0), 1.664 + np.sin(a) * .0225) for a in np.linspace(0, 2 * np.pi, 14, endpoint=False)], .0058, seg=8, sub=36, closed=True)]
    mk = K.fuse(e + lips, .0034, 'mask', mat=m['mask'])
    K.boolean(mk, [S.ball('mo', (0, -.100, 1.664), (.0150, .050, .0190))])
    for s in (-1, 1):                                                     # hollow cheeks
        S.deform(mk, lambda p, n, s=s: p + np.outer(np.exp(-(((p - (s * .040, -.070, 1.674)) / (.017, .03, .020)) ** 2).sum(1)), (-s * .007, .008, 0)))
    K.displace(mk, .0012, 30, 3, 3)
    mg.set_mat(mk, m['mask'])
    paint(mk, m['void'], lambda p, n: (((p[:, 0] / .0155) ** 2 + ((p[:, 2] - 1.664) / .0195) ** 2) < 1) & (p[:, 1] > -.0965) & (p[:, 1] < -.03))
    # wax that sealed the eyes and froze on the way down
    tears = [S.tube('tr', q, r, seg=8, sub=20) for q, r in (
        ([(.028, -.090, 1.727), (.031, -.0965, 1.712), (.034, -.0905, 1.690), (.036, -.0825, 1.667), (.035, -.075, 1.648)], [.010, .0065, .0050, .0045, .0065]),
        ([(-.026, -.090, 1.727), (-.027, -.0975, 1.712), (-.031, -.0925, 1.694), (-.034, -.0855, 1.680)], [.010, .0065, .0048, .0062]),
        ([(-.050, -.060, 1.760), (-.053, -.066, 1.735), (-.054, -.062, 1.700), (-.053, -.050, 1.668)], [.010, .007, .0052, .0075]),
        ([(.012, -.086, 1.768), (.010, -.0985, 1.748), (.006, -.101, 1.735)], [.012, .0085, .0065]))]
    tw = K.fuse(tears, .003, 'tears', mat=m['wax'])
    P.add('mask', [mk, tw], 1700, bone='head', texel=1.45)
    # hood: close to the skull, a dark frame for the mask
    rows = [(1.50, .130, .108, .125, 0, .0, 2.1), (1.55, .112, .100, .118, 0, .0, 2.1), (1.60, .103, .094, .112, 0, .0, 2.1), (1.67, .101, .098, .110, 0, .0, 2.1), (1.74, .104, .100, .114, 0, .0, 2.1),
            (1.80, .096, .094, .106, 0, 0, 2.1), (1.838, .064, .066, .072, 0, 0, 2.1), (1.852, .02, .02, .022, 0, 0, 2)]
    hd = loft('hood', rows, 90, 80, thick=.014)
    K.boolean(hd, [S.ball('face', (0, -.125, 1.700), (.066, .092, .086))])
    brim = S.tube('brim', [(np.cos(a) * .0675, -.083 + .028 * abs(np.cos(a)) ** 2.2 - .012 * max(0, np.sin(a)), 1.700 + np.sin(a) * .088) for a in np.linspace(0, 2 * np.pi, 22, endpoint=False)], .0105, seg=8, sub=66, closed=True)
    hd = K.fuse([hd, brim], .0052, 'hood', mat=m['hood'])
    K.displace(hd, .0055, 11, 3, 11, 'ridged', stretch=(1, 1, .5), mask=lambda p, n: smoothstep(1.80, 1.66, p[:, 2]))
    K.displace(hd, .008, 5, 2, 12, vector=True, mask=lambda p, n: smoothstep(1.72, 1.55, p[:, 2]))
    P.add('hood', hd, 1500, bone=['head', 'neck', 'chest'], power=5, smooth=2)


CROWN_C = np.array([0, .004, 1.806])
# angle from the front to his left, height, lean outwards, radius: high behind, broken in front, never even
STUBS = ((20, .062, 26, .0285), (66, .118, 24, .0270), (112, .088, 30, .0320), (150, .196, 15, .0290), (186, .236, 8, .0310), (222, .150, 20, .0275), (262, .176, 22, .0290), (303, .078, 28, .0325), (344, .104, 18, .0250))


def crown_at(deg, k=1.0, z=0.0):
    a = np.radians(deg)
    return CROWN_C + (np.sin(a) * .078 * k, -np.cos(a) * .084 * k, z)


def stub(name, base, height, lean, deg, r, m, seed):
    """Candle that burned down and froze: swollen foot, slumped shoulder, shallow crater, dead wick, runs on the outside."""
    q = S.rng(seed)
    h = height
    body = S.lathe('b', [(r * 1.65, -.034), (r * 1.42, -.004), (r * 1.10, h * .22 + .004), (r * .98, h * .55), (r * .92, h - .016), (r * .80, h - .004), (r * .58, h - .001), (r * .30, h - .007), (.001, h - .009)], 26, .0022, seed)
    S.deform(body, lambda p, n: p + np.column_stack([(p[:, 2] / max(h, .1)) ** 2 * q.uniform(-.006, .006) * np.ones(len(p)), 0 * p[:, 0], smoothstep(h * .5, h, p[:, 2]) * (p[:, 0] * np.cos(seed * 2.1) + p[:, 1] * np.sin(seed * 2.1)) * .38]))
    runs = []
    a = q.uniform(0, 6.28)
    for i in range(3):
        a += q.uniform(1.4, 2.8)
        ln = h * q.uniform(.45, 1.05)
        w = q.uniform(.0060, .0095)
        d = np.array([np.cos(a), np.sin(a), 0])
        runs.append(S.tube('d', [d * r * .60 + (0, 0, h - .004), d * r * .98 + (0, 0, h - .018), d * r * 1.05 + (0, 0, h - ln * .55), d * r * 1.18 + (0, 0, h - ln)], [w, w * .95, w * .8, w * 1.25], seg=8, sub=14))
    ob = K.fuse([body] + runs, .0036, name, mat=m['wax'])
    K.displace(ob, .0016, 34, 2, seed)
    wk = S.tube('w', [(0, 0, h - .012), (.001, .001, h + .008), (.007, .004, h + .021)], [.0052, .0046, .0034], seg=6, sub=8, mat=m['wick'])
    for o in (ob, wk):                                                   # lean away from the middle of the head
        S.place(o, (0, 0, 0), (lean, 0, 0))
        S.place(o, base, (0, 0, deg))
    return [ob, wk]


def build_crown(P, m, J):
    ob = []
    for i, (deg, h, lean, r) in enumerate(STUBS):
        ob += stub(f'stub{i}', crown_at(deg), h, lean, deg, r, m, 20 + i)
    P.add('stubs', ob, 3000, bone='head', texel=1.35)
    # iron circlet over the wax, nails driven up through it as prickets: the dark line between crown and star
    a = np.linspace(0, 360, 40, endpoint=False)
    band = S.tube('band', [shell(np.radians(x), .205 + .012 * np.sin(np.radians(x) * 2 + 1), .0165 + .0015 * np.sin(np.radians(x) * 5)) for x in a], [(.0065, .0150)] * 40, seg=8, sub=120, closed=True, up=(0, 0, 1))
    nl = []
    r = S.rng(4)
    for i, x in enumerate((43, 90, 131, 168, 204, 242, 283, 324, 2)):
        q = shell(np.radians(x), .255, .024)
        d = unit(shell(np.radians(x + r.normal(0, 4)), .10, .075 + r.uniform(-.01, .02)) + (0, 0, .045) - q)
        nl.append(S.nail('n', q, d, r.uniform(.105, .150), .0150, .18, seed=40 + i, mat=m['iron']))
    P.add('circlet', [K.finish(mg.set_mat(K.displace(band, .0016, 40, 2, 5), m['iron']))] + nl, 1000, bone='head')
    # needles of ice between the stubs: the cold accent
    ic = []
    for i, x in enumerate((-6, 43, 88, 131, 168, 204, 242, 283, 322)):
        q = crown_at(x, .86, .0)
        d = unit(crown_at(x, 1.62 + r.uniform(-.1, .1), .13) - q)
        L = r.uniform(.050, .105)
        ic.append(S.tube('i', [q, q + d * L * .5, q + d * L], [.0110, .0085, .0014], seg=5, sub=6, mat=m['glow']))
    P.add('needles', ic, 330, bone='head', texel=.8)


# Wax froze in two places: a cap under the crown with short drips (angle from the front to his left, where they end, half width in degrees) ...
CAP = ((38, .335, 9), (72, .40, 10), (108, .345, 9), (140, .42, 10), (170, .36, 8), (205, .44, 11), (238, .35, 9), (272, .405, 10), (312, .37, 9), (337, .30, 7))
# ... and a star on the shoulders: rays with a broad root at the neck that run out over the rim of the cape
RAYS = ((22, 1.00, 15), (58, .90, 15), (93, .97, 20), (133, .98, 17), (180, 1.46, 22), (224, 1.04, 17), (267, 1.02, 21), (304, .92, 15), (340, 1.16, 16))
SHELL = [(0, 1.852, .030, .032, .032, 0), (.10, 1.838, .080, .084, .088, 0), (.18, 1.800, .1060, .106, .116, 0), (.30, 1.725, .1150, .110, .125, 0), (.40, 1.650, .1140, .108, .125, 0), (.48, 1.590, .1340, .122, .140, .002),
         (.58, 1.545, .180, .148, .168, .012), (.72, 1.490, .226, .174, .200, .030), (.88, 1.415, .258, .192, .222, .062), (1.0, 1.345, .272, .200, .230, .090), (1.45, 1.09, .27, .19, .215, .10)]


def shell(theta, v, out=0.0):
    """Point on hood and shoulder cape: theta from the front to his left, v from the top of the head (0) to the rim of the cape (1)."""
    q = np.array(SHELL)
    z, rx, rf, rb, dz = (np.interp(v, q[:, 0], q[:, i]) for i in range(1, 6))
    c, s = np.cos(theta), np.sin(theta)
    return np.stack([s * (rx + out), -c * (np.where(c > 0, rf, rb) + out) + .004, z + dz * s ** 2 + out * .6], -1)


def wrapsheet(name, hem, v0=0.0, out=0.0, nv=90, thick=.017):
    """Closed sheet on the shell from v0 (a number, or one per angle) down to hem(theta)."""
    n = len(hem)
    th = np.linspace(0, 2 * np.pi, n, endpoint=False)
    v0 = np.broadcast_to(v0, hem.shape)
    V_ = v0[None] + np.linspace(0, 1, nv)[:, None] * (hem - v0)[None]
    q = shell(np.broadcast_to(th, V_.shape), V_, out)
    f = [(j * n + i, j * n + (i + 1) % n, (j + 1) * n + (i + 1) % n, (j + 1) * n + i) for j in range(nv - 1) for i in range(n)]
    return S.solidify(mg.util.new_obj(name, q.reshape(-1, 3), f), thick, 0)


def over_arm(ob, J, rad):
    """In the rest pose the arms stand out at 45 degrees: cape and wax lie on the sleeves instead of being cut by them."""
    p = co(ob)
    nr = mg.util.normals(ob)
    for s, mm in SIDES:
        a, b, c = J('clavicle' + s, .55), J('upperarm' + s), J('upperarm' + s, .62)
        best, foot, ax = np.full(len(p), 9.0), np.zeros_like(p), np.zeros_like(p)
        for q0, q1 in ((a, b), (b, c)):
            d = q1 - q0
            t = np.clip((p - q0) @ d / (d @ d), 0, 1)
            f = q0 + t[:, None] * d
            e = np.linalg.norm(p - f, axis=1)
            k = e < best
            best[k], foot[k], ax[k] = e[k], f[k], unit(d)
        up = np.array([0, 0, 1.0]) - ax * ax[:, 2:3]
        d = unit(p - foot + unit(up) * .045)
        r = rad + np.where(np.sum(nr * d, 1) > 0, .013, -.003)
        k = np.clip((r - best) / .02, 0, 1) * (p[:, 0] * mm > .06)
        p = p + (foot + d * r[:, None] - p) * k[:, None]
    mg.util.set_co(ob, p)
    return K.smooth(ob, 3)


def build_star(P, m, J):
    N = 300
    th = np.linspace(0, 2 * np.pi, N, endpoint=False)
    circ = np.stack([np.cos(th), np.sin(th), 0 * th], 1)
    # shoulder cape of the hood: dark, torn, with a rim of rime
    cp = wrapsheet('cape', 1.0 - .16 * noise.fbm(circ, 5, 3, 31, kind='billow') + .03 * np.sin(th * 9 + 1), .42, -.012, 60, .015)
    K.remesh(cp, .0072)
    a = lambda p: np.arctan2(p[:, 0], -p[:, 1])
    K.displace(cp, .0085, 7, 2, 32, 'ridged', stretch=(1, 1, .3), mask=lambda p, n: smoothstep(1.56, 1.42, p[:, 2]))
    K.displace(cp, .010, 3.4, 2, 33, vector=True)
    over_arm(cp, J, .080)
    mg.set_mat(cp, m['hood'])
    rim = lambda p, n: p[:, 2] - np.interp(np.abs(np.sin(a(p))), [0, 1], [1.345, 1.435]) + .085 * noise.fbm(p, 8, 4, 34) < -.012
    paint(cp, m['coatfrost'], rim)
    P.add('cape', cp, 1700, bone=['neck', 'chest', 'pauldron_L', 'pauldron_R'], power=5, smooth=3, texel=.95)
    far = lambda d: np.abs((th - np.radians(d) + np.pi) % (2 * np.pi) - np.pi)
    r = S.rng(6)
    # cap: the hood stays free below it, a dark band that parts the crown from the star
    hem = .245 + .035 * noise.fbm(circ, 3.4, 3, 9) - .035 * np.exp(-far(0) ** 2 / .45 ** 2)
    for d, ln, w in CAP:
        hem = np.maximum(hem, .25 + (ln - .25) * np.clip(1 - far(d) / np.radians(w), 0, 1) ** .8)
    # open in the middle: seen from above, the dark hood inside the ring of candles makes the crown (a closed dome of wax reads as a bald head)
    eye = np.clip(.125 + .055 * noise.fbm(circ, 3.2, 3, 13), .085, .165)
    ob = [wrapsheet('cap', hem, eye, .004), S.tube('lip', shell(th[::10], eye[::10] + .008, .007), .0085, seg=8, sub=80, closed=True)]
    for d, ln, w in CAP:
        v = np.linspace(.22, ln + .006, 6)
        k = w / 10
        ob.append(S.tube('s', shell(np.radians(d) + np.radians(r.normal(0, 1.2, 6)) * np.linspace(0, 1, 6), v, .006), np.array([.0125, .0125, .0115, .0100, .0100, .0140]) * k, seg=8, sub=20))
    for x, v1, w in ((-23, .285, .0095), (9, .245, .0085), (31, .30, .0100)):      # short runs over the brow
        ob.append(S.tube('s3', shell(np.full(5, np.radians(x)), np.linspace(.12, v1, 5), .006), [w, w, w * .85, w * .8, w * 1.25], seg=8, sub=16))
    cap = K.fuse(ob, .0056, 'cap', mat=m['wax'])
    K.displace(cap, .0040, 9, 3, 7)
    K.displace(cap, .0018, 26, 3, 8)
    P.add('cap', cap, 1150, bone='head', smooth=1, texel=1.25)
    # star: poured while he knelt, one ray per run
    top = .515 + .03 * noise.fbm(circ, 2.5, 3, 11) + .035 * np.exp(-far(0) ** 2 / .5 ** 2)
    hem = .625 + .05 * noise.fbm(circ, 3.0, 3, 12)
    for d, ln, w in RAYS:
        hem = np.maximum(hem, .60 + (ln - .60) * np.clip(1 - far(d) / np.radians(w) * (1 + .12 * np.sin(far(d) * 14 + d)), 0, 1) ** .95)
    ob = [wrapsheet('star', hem, top, .006, 80, .019), S.tube('roll', shell(th[::12], np.interp(th[::12], th, top) + .012, .010), .0125, seg=8, sub=90, closed=True)]
    t9 = np.linspace(0, 1, 9)
    for i, (d, ln, w) in enumerate(RAYS):                                # a rounded spine, a bead at the end, runs beside it
        a0 = np.radians(d)
        wob = np.radians(r.normal(0, 1.4, 9)) * t9
        ob.append(S.tube('s', shell(a0 + wob, np.linspace(.56, ln + .03, 9), .008), np.interp(t9, [0, .4, .82, 1], [.021, .0195, .0120, .0165]), seg=9, sub=40))
        for e, k in ((-1, .52), (1, .66)) if ln > .95 else ((1 if i % 2 else -1, .55),):
            b = a0 + np.radians(w * .50 * e) * np.linspace(.8, 1.0, 7)
            ob.append(S.tube('s2', shell(b, np.linspace(.56, .60 + (ln - .60) * k, 7), .006), [.015, .014, .0125, .011, .0098, .0100, .0135], seg=8, sub=26))
    st = K.fuse(ob, .0058, 'star', mat=m['wax'])
    over_arm(st, J, .097)
    K.displace(st, .0045, 9, 3, 7)
    K.displace(st, .0018, 26, 3, 8)
    # two votive stubs that froze to the left shoulder
    sm = []
    for i, (d, v, h, rr) in enumerate(((80, .62, .070, .0250), (112, .74, .045, .0225))):
        sm += stub(f'sh{i}', shell(np.radians(d), v) + (0, 0, .040), h, 6 + 6 * i, d, rr, m, 50 + i)
    P.add('star', st, 2500, bone=['neck', 'spine', 'chest', 'pauldron_L', 'pauldron_R'], power=5, smooth=2, texel=1.25)
    P.add('votives', sm, 440, bone='pauldron_L')


def build_coat(P, m, J):
    # bodice: narrow, buttoned with nail heads off the middle
    bd = loft('bodice', [(.955, .160, .140, .142, 0, .004, 2.1), (1.02, .143, .124, .124, 0, .004, 2.1), (1.09, .126, .108, .108, 0, .004, 2.1), (1.16, .128, .110, .108, 0, .004, 2.1), (1.27, .148, .126, .120, 0, .004, 2.15), (1.38, .168, .134, .130, 0, .004, 2.2), (1.46, .182, .126, .130, 0, .006, 2.2),
                         (1.515, .172, .108, .118, 0, .008, 2.1), (1.555, .120, .092, .100, 0, .006, 2)], 84, 70)
    lap = S.tube('lap', [(-.020, -.140, 1.45), (-.034, -.140, 1.36), (-.042, -.130, 1.26), (-.040, -.114, 1.14), (-.034, -.122, 1.04), (-.03, -.142, .955)], [(.024, .009)] * 6, seg=8, sub=60, up=(1, 0, 0))
    bd = K.fuse([bd, lap], .0066, 'bodice', mat=m['coat'])
    K.displace(bd, .0055, 9, 3, 60, 'ridged', stretch=(1, 1, .5))
    K.displace(bd, .007, 4, 2, 61, vector=True)
    q = np.array([(-.030 - .012 * np.sin(k * 1.2), np.interp(z, [1.04, 1.14, 1.26, 1.36, 1.44], [-.134, -.126, -.142, -.151, -.150]), z) for k, z in enumerate(np.linspace(1.17, 1.43, 6))])
    P.add('bodice', [bd, rivets('bt', q, np.tile((0, -1, 0), (6, 1)), .0115, m['iron'])], 1700, bone=['hips', 'spine', 'chest', 'clavicle_L', 'clavicle_R'], power=5, texel=.9)

    # skirts of the coat: open in front, drawn out behind to the point of the drop
    def line(z, gap, rx, rf, rb, tail=0.0, dz=0.0, dx=0.0, n=33):
        a = np.linspace(np.radians(gap), 2 * np.pi - np.radians(gap), n)
        c, s = np.cos(a), np.sin(a)
        back = np.clip(-c, 0, 1)
        return np.stack([s * rx * (1 - .30 * back ** 6 * (tail > .1)) + dx, np.where(c > 0, -c * rf, back * rb + tail * back ** 3.2), z - dz * back ** 2.2 + .035 * np.clip(c, 0, 1) * (dz > .02)], 1)
    C = [line(1.085, -7, .130, .116, .112), line(1.00, 2, .158, .146, .142), line(.84, 13, .186, .176, .182, .01), line(.62, 21, .216, .202, .226, .045), line(.40, 27, .243, .222, .262, .105, .02, .006), line(.17, 31, .268, .238, .285, .20, .10, .014)]
    ck = S.cloth('coat', C, res=(210, 110), folds=9, fold_amp=.030, fold_top=.10, torn=.15, rips=7, holes=2, jag=1.3, thick=.018, seed=64, mat=m['coat'])
    K.remesh(ck, .0098)
    K.smooth(ck, 2)
    K.displace(ck, .0065, 7, 3, 65, stretch=(1, 1, .3))
    K.displace(ck, .013, 2.6, 2, 66, vector=True)
    up = lambda p, n: p[:, 2] + .20 * noise.fbm(p, 5, 4, 67) + .10 * noise.fbm(p * (1, 1, .12), 24, 2, 69) - .05 * np.clip(n[:, 2], 0, 1) < .30
    inside = lambda p, n: (n[:, 0] * p[:, 0] + n[:, 1] * (p[:, 1] - .03)) < -.06 * np.hypot(p[:, 0], p[:, 1])
    paint(ck, m['hood'], lambda p, n: inside(p, n) & (p[:, 2] > .10))
    paint(ck, m['coatfrost'], lambda p, n: up(p, n) & (~inside(p, n) | up(p + (0, 0, .16), n)))
    P.add('coat', ck, 4600, bone=['hips', *[f'coat{s}{k}' for s in 'LR' for k in 'fsb']], power=3, smooth=3, texel=.9)
    # icicles along the hem and under the folds
    p, n = co(ck), None
    r = S.rng(68)
    low_ = {}
    for i, (x, y, z) in enumerate(p):
        k = int((np.arctan2(x, -y) + np.pi) / (2 * np.pi) * 64)
        if z < low_.get(k, (9, 0))[0]:
            low_[k] = (z, i)
    ic = []
    for k, (z, i) in sorted(low_.items()):
        if z < .42 and abs(k - 32) > 11 and noise.fbm(np.array([[k * .11, 0, 0]]), 1.3, 1, 68)[0] > -.06 and r.random() < .8:
            L, w = r.uniform(.022, .080), r.uniform(.0075, .0125)
            q0 = p[i] + (0, 0, .012)
            L = min(L, max(.02, q0[2] - .015))
            ic.append(S.tube('ic', [q0, q0 - (0, 0, L * .5), q0 - (r.normal(0, .003), r.normal(0, .003), L)], [w, w * .75, .0014], seg=5, sub=6, mat=m['ice']))
    P.add('icicles', ic, 650, bone=[f'coat{s}{k}' for s in 'LR' for k in 'fsb'], power=3, smooth=0, texel=.7)
    # choir robe below it, a step lighter
    rb = S.cloth('robe', [ringline((0, .003, 1.03), .128, .110), ringline((0, .0, .90), .158, .140), ringline((0, .0, .72), .185, .168), ringline((0, .005, .47), .208, .190)], closed=True, res=(130, 50), folds=12, fold_amp=.017, torn=.12, rips=5, thick=.016, seed=70, mat=m['robe'])
    K.remesh(rb, .0088)
    K.displace(rb, .004, 9, 3, 71, 'ridged', stretch=(1, 1, .4))
    P.add('robe', rb, 1250, bone=['hips', 'thigh_L', 'thigh_R'], power=3, smooth=3, texel=.8)


def fist(wr, df, mm):
    """What both hands are modelled with: the right one is laid round the handle when the skin is bound (grip.py), the left one stays open and casts."""
    return dict(wrist=wr - df * .012, direction=df, palm=(-mm * .7, 0, -.7), size=.232, curl=80 if mm < 0 else 26, spread=5 if mm < 0 else 13, side=mm, thin=.86, seed=5 + mm)


def build_arms(P, m, J):
    for s, mm in SIDES:
        sh, el, wr, h1 = J('upperarm' + s), J('forearm' + s), J('hand' + s), J('hand' + s, 1)
        du, df = unit(el - sh), unit(wr - el)
        cl = J('clavicle' + s, .55)
        dn = np.array([0, 0, -1.0])
        k = 1.0 if mm > 0 else .72                                       # the right sleeve is torn off shorter
        C = [ring(cl, sh - cl, .070, .072), ring(sh - du * .01, du * .6 + unit(sh - cl) * .4, .068, .072), ring(sh * .6 + el * .4, du, .055, .057), ring(el - du * .045, du, .053, .056), ring(el + df * .030, df, .060, .066, low=1.15), ring(el + df * .070 * k + dn * .02 * k, df, .070, .070, low=1.9 * k),
             ring(el + df * .105 * k + dn * .035 * k, df + dn * .15, .076, .070, low=2.7 * k)]
        sl = S.cloth('sleeve', C, closed=True, res=(90, 80), folds=5, fold_amp=.010, fold_top=.2, torn=.10, rips=4, holes=0, thick=.014, seed=80 + mm, mat=m['coat'])
        K.remesh(sl, .0072)
        K.displace(sl, .0045, 13, 3, 82 + mm, 'ridged')
        K.displace(sl, .006, 5, 2, 84 + mm, vector=True)
        mg.set_mat(sl, m['hood'])
        cuff = lambda p, n, el=el, df=df, k=k: (p - el) @ df + .10 * np.clip(el[2] - p[:, 2], 0, .3) + .075 * noise.fbm(p, 9, 4, 86) > .078 * k
        paint(sl, m['coatfrost'], cuff)
        P.add('sleeve' + s, sl, 1050, bone=['clavicle' + s, 'upperarm' + s, 'forearm' + s, 'sleeve' + s[1], 'chest'], power=5, smooth=2)
        # bare forearm: thin, sinews, cold hands; the finger tips are frostbitten
        out = unit(np.array([mm * .7, 0, .7]))
        fa = limb('fa', el, wr, [(-.12, .034, .036, .036), (.05, .040, .042, .042), (.28, .0425, .043, .044), (.60, .034, .034, .036), (.88, .0265, .0235, .0245), (1.06, .0275, .023, .024)], out, 30, 40)
        palm = unit(np.array([-mm * .7, 0, -.7]))
        g = S.hand('hand', **fist(wr, df, mm))
        hd = K.fuse([fa, g, S.ball('u', wr + out * .012 - df * .012, (.012, .012, .012), seg=10)], .0040, 'arm' + s, mat=m['skin'])
        K.displace(hd, .0016, 26, 3, 90 + mm, 'ridged', stretch=(.5, 1, .5))
        mg.set_mat(hd, m['skin'])
        paint(hd, m['bitten'], lambda p, n, wr=wr, df=df: (p - wr) @ df + .022 * noise.fbm(p, 30, 2, 91) > (.178 if mm > 0 else .30))
        P.add('arm' + s, hd, 1350, bone=['forearm' + s, 'hand' + s, 'fingers' + s], power=6, smooth=1, texel=1.3)
    # left wrist: the manacle he was drowned in, with what is left of the chain
    el, wr = J('forearm_L'), J('hand_L')
    df = unit(wr - el)
    c = el + df * .225
    mc = [S.tube('mc', c + around(df, .036), [(.013, .006)] * 16, seg=8, sub=40, closed=True, up=df), S.ball('lug', c + np.array([0, .040, -.012]), (.012, .012, .012), seg=10)]
    ch = S.chain('ch', [c + (0, .046, -.016), c + (0, .052, -.07), c + (.0, .050, -.125)], .032, .0062, mat=m['iron'], seed=3)
    P.add('manacle', [K.finish(mg.set_mat(mg.util.join(mc, 'mc'), m['iron'])), ch], 520, bone='forearm_L')


def build_legs(P, m, J):
    for s, mm in SIDES:
        hp, kn, an, ba, to = J('thigh' + s), J('shin' + s), J('foot' + s), J('toe' + s), J('toe' + s, 1)
        th = limb('th', hp, kn, [(-.05, .074, .076, .080), (.2, .076, .080, .082), (.6, .062, .068, .066), (1.0, .050, .054, .052), (1.12, .046, .050, .050)], seg=34, mat=m['wool'])
        K.remesh(th, .0095)
        P.add('thigh' + s, th, 300, bone=['hips', 'thigh' + s, 'shin' + s], power=5, texel=.6)
        # shins in grave wrappings
        d = unit(an - kn)
        sn = [limb('sn', kn, an, [(-.04, .050, .054, .052), (.12, .051, .054, .056), (.34, .051, .050, .062), (.70, .039, .040, .046), (1.0, .036, .040, .040)], seg=34, n=40)]
        L = np.linalg.norm(an - kn)
        w = np.linspace(0, 2 * np.pi * 6.5, 130)
        a = unit(np.cross(d, (0, 1, .1)))
        b = np.cross(d, a)
        t = np.linspace(.08, .90, 130)
        rr = np.interp(t, [0, .12, .34, .7, 1], [.051, .053, .056, .043, .038]) + .003
        sn.append(S.tube('wr', kn + np.outer(t * L, d) + (np.cos(w)[:, None] * a + np.sin(w)[:, None] * b) * rr[:, None], [(.0135, .0048)] * 130, seg=6, sub=300, up=d))
        sn = K.fuse(sn, .0055, 'shin' + s, mat=m['wrap'])
        K.displace(sn, .0025, 16, 3, 130 + mm, 'ridged')
        P.add('shin' + s, sn, 520, bone=['thigh' + s, 'shin' + s, 'foot' + s], power=7, smooth=1, texel=.8)
        ob = [S.tube('ft', [an + (0, .050, -.040), an + (0, .016, -.018), an * .5 + ba * .5 + (0, 0, .018), ba + (0, .0, .018), to + (0, .012, .010), to + (mm * -.004, -.022, .004)],
                     [(.040, .040), (.046, .050), (.049, .046), (.053, .037), (.046, .030), (.024, .018)], seg=24, sub=46, up=(0, 0, 1)),
              S.tube('sh', [an + (0, .0, -.02), an + (0, -.004, .03), an + (0, -.004, .085)], [(.046, .050), (.049, .054), (.052, .057)], seg=22, sub=16)]
        bt = K.fuse(ob, .0058, 'boot' + s, mat=m['leather'])
        plates(bt, .0058, 142 + mm, 3, .003)
        S.deform(bt, lambda p, n: np.column_stack([p[:, :2], np.maximum(p[:, 2], 0)]))
        P.add('boot' + s, bt, 480, bone=['shin' + s, 'foot' + s, 'toe' + s], power=8, smooth=1, texel=.8)


def build_belt(P, m, J):
    # a bell rope is his belt: two turns, a knot, two frayed ends
    ob = []
    for k, (z, tilt, g) in enumerate(((1.092, .012, .0), (1.066, -.020, .004))):
        q = ringline((0, .004, z), .137 + g, .121 + g, 26)
        q[:, 2] += tilt * q[:, 0] / .13
        q = np.vstack([q, q[:1]])
        ob.append(S.rope('r', q, .0125, 3, pitch=9, seg=6))
    kn = np.array([-.052, -.128, 1.078])
    ob += [S.ball('k', kn, (.022, .017, .024), seg=12), S.rope('e', [kn, kn + (-.010, -.020, -.10), kn + (-.004, -.034, -.24), kn + (-.012, -.046, -.36)], .0115, 3, pitch=9, seg=6), S.rope('e', [kn, kn + (.022, -.020, -.09), kn + (.030, -.032, -.21), kn + (.024, -.040, -.27)], .0115, 3, pitch=9, seg=6),
           S.ball('fr', kn + (-.012, -.046, -.37), (.017, .017, .026), seg=10), S.ball('fr', kn + (.024, -.040, -.28), (.016, .016, .024), seg=10)]
    P.add('belt', K.fuse(ob, .0050, 'belt', mat=m['rope']), 1500, bone=['hips', 'coatRf'], power=6, smooth=1, texel=1.1)
    # three small hand bells and a ring of coffin nails on the left hip
    ob = []
    for i, (x, y, z, k) in enumerate(((.150, -.120, .985, 1.0), (.178, -.080, .945, 1.15), (.140, -.150, .915, .85))):
        top = np.array([x, y, z])
        ob.append(S.lathe('bell', [(.004, 0), (.018, -.003), (.024, -.018), (.028, -.044), (.041, -.066), (.045, -.074)], 22, .002, i, thick=.007, mat=m['bell']))
        S.place(ob[-1], top, (8 * np.sin(i * 2.1), 10 * np.cos(i * 1.7), 0), k)
        ob.append(S.tube('hd', [top, top + (0, 0, .030 * k), top + (.002, 0, .058 * k)], [.0085 * k, .0065 * k, .0095 * k], seg=8, sub=10, mat=m['leather']))
        ob.append(S.tube('th', [top + (0, 0, .05 * k), (x * .93, y * .93, 1.06)], .0050, seg=6, sub=8, mat=m['rope']))
        ob.append(S.ball('cl', top + (0, 0, -.074 * k), .011 * k, seg=8, mat=m['iron']))
    P.add('bells', ob, 900, bone=['bells'], power=4, smooth=0, texel=1.1)


def low():
    split_bake(mg.Parts.load(), ID, WORK, 2048)


def look():
    objs = [p['high'] for p in mg.Parts.load()]
    for o in objs:
        set_attr(o, 'mg_pos', co(o))
        set_attr(o, 'mg_ao', np.ones(len(o.data.vertices)))
    V.sheet(objs, WORK / 'look.png')
    closeup(objs, WORK / 'look_head.png')


def closeup(objs, out, mid=(0, 0, 1.62), size=.95, views=((20, V.PITCH), (150, V.PITCH), (0, 5), (60, 5))):
    """Head and shoulders, large: two views from the game camera, two at eye level."""
    snap = V._snap([o for x in objs for o in ([x] if x.type == 'MESH' else x.children_recursive) if o.type == 'MESH'])
    im = []
    for i, (yaw, pitch) in enumerate(views):
        sc = V._scene(f'c{i}', 620, 620, 24)
        V._rig_lights(sc)
        V._ground(sc)
        V._put(sc, snap, 0, yaw)
        V._camera(sc, mid, pitch, 30, ortho=size)
        im.append(V._render(sc))
    V._save(np.concatenate(im, 1), out)


# --- rig and clips ---------------------------------------------------------------------------------------------------
def rig():
    small_glow(ID, WORK, 512)
    lo = baked_mesh(ID, WORK)
    for n in lo.data.materials[0].node_tree.nodes:
        if n.type == 'NORMAL_MAP':
            n.inputs['Strength'].default_value = .8
    arm = bpy.data.objects['Rig']
    t = R.table(arm)
    J = lambda b, f=0.0: R.J(t, b, f)
    k, held = {}, {}
    for s, mm in SIDES:
        wr, el = J('hand' + s), J('forearm' + s)
        h = S.hand_lines(**fist(wr, unit(wr - el), mm))
        held[s] = G.close(lo, 'arm' + s, h, GRIP, share=1.0 if mm < 0 else .35)
        k[s] = (GRIP if mm < 0 else HOOK).socket(h)
    R.bind(lo, arm)
    for s in held:
        G.weigh(lo, *held[s], s)
    R.sockets(arm, right=k['_R'], left=k['_L'], head=(0, 0, 1.86))


def anim():
    arm, lo = bpy.data.objects['Rig'], bpy.data.objects[ID]
    for a in list(bpy.data.actions):
        bpy.data.actions.remove(a)
    cl = AN.write_all(arm, AN.clips())
    AN.sunk(arm, lo, cl)
    OUT.mkdir(parents=True, exist_ok=True)
    p = X.character(arm, lo, OUT / f'{ID}.glb', cl)
    gear_lib.cut_base(ID, p, lo)                                           # order of the triangles and gear.json: docs/gear-on-body.md
    n, h = mg.util.tri_count(lo), float(co(lo)[:, 2].max())
    X.events(cl, OUT / 'anim-events.json', ID, h, n)
    X.check(p, cl, height=2.05, max_tris=40000, events_path=OUT / 'anim-events.json')
    mg.log('bones', len(arm.data.bones), 'size', [round(float(v), 3) for v in np.ptp(co(lo), axis=0)], 'bytes', p.stat().st_size)


def preview(which=None):
    PN.WORK, PN.OUT = WORK, OUT
    arm = bpy.data.objects['Rig']
    PN.hold(arm, 'staff_rime')
    for k in which or ['turn', *PN.FILM]:
        if k == 'turn':
            V.sheet([arm], WORK / 'turn.png', clips=['idle'], phases=[0, .5])
        elif k.startswith('close-'):                                     # close-idle: four frames, large
            PN.film(arm, k[6:], 4, 500, ((35, V.PITCH, 2.6), (-40, 20, 2.5)))
        elif k.startswith('strikes'):
            strikes(arm)
        else:
            PN.film(arm, k)


def strikes(arm, cell=400):
    """The frame of the blow of every cast, from the game camera and from the side: one clear line to the target?"""
    ms = [o for o in arm.children_recursive if o.type == 'MESH']
    names = ['attack1', 'attack2', 'attack3', 'core', 'tactical', 'guard', 'ultimate']
    snaps = []
    for n in names:
        w, a, r, _ = AN.AN.TIMING[n]
        A.play(arm, n, round((w + a * .5) * 30))
        bpy.context.view_layer.update()
        snaps.append(V._snap(ms))
    rows = []
    for yaw, pitch, view in ((50, V.PITCH, 3.0), (90, 4, 3.0), (-130, V.PITCH, 3.0)):
        sc = V._scene(f's{yaw}', cell * len(names), cell, 10)
        V._rig_lights(sc)
        V._ground(sc)
        for i, s in enumerate(snaps):
            V._put(sc, s, (i - (len(names) - 1) / 2) * view, yaw)
        V._camera(sc, (0, 0, .95), pitch, 30, ortho=view)
        rows.append(V._render(sc))
    V._save(np.concatenate(rows, 0), WORK / 'strikes.png')


if __name__ == '__main__':
    args = mg.util.args()
    assert args, 'name a stage after --, or run this file with python3 for all of them'
    bpy.context.preferences.filepaths.save_version = 0
    load = lambda f: bpy.ops.wm.open_mainfile(filepath=str(WORK / f'{f}.blend'))
    save = lambda f: bpy.ops.wm.save_as_mainfile(filepath=str(WORK / f'{f}.blend'))
    WORK.mkdir(parents=True, exist_ok=True)
    if args[0] == 'maps':                                                # maps color orm: one job per map on a busy machine
        load('low')
        bake_maps(ID, WORK, 2048, args[1:] or MAPS, **SHADE)
    else:
        for a in args:
            mg.log('stage', a)
            if a == 'high':
                S.reset()
                high()
                save('high')
            elif a == 'low':
                load('high')
                low()
                save('low')
            else:
                k, _, only = a.partition(':')                            # preview:walk,run shows only those clips
                load({'look': 'high', 'rig': 'low', 'anim': 'rig', 'preview': 'anim'}[k])
                dict(look=look, rig=rig, anim=anim, preview=lambda: preview(only.split(',') if only else None))[k]()
                if k in ('rig', 'anim'):
                    save(k)
