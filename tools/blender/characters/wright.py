"""Wystan, the Blind Coffinwright: a long thin joiner bent double under his own coffin, which lies on his back like the shell of a beetle.

BL="node scripts/slot.mjs blender 1 --max 240 -- /opt/homebrew/bin/blender -b --factory-startup --python-exit-code 1 --python tools/blender/characters/wright.py --"
$BL high; $BL low; $BL maps; $BL rig            rebuild the asset, one job per stage; for a change of colours (mats) the last two
$BL peek | look | sil | poses attack1 yaw=-35   reviews on the CPU: high mesh, finished file, black figures with numbers, strips of clips

Stages, bakes and reviews are those of Osmund (cantor.py), told to work on another figure. Modelled at 1 : 2.5 like him; clips: wright_anim.py.
"""
import json
import math
import pathlib
import sys
import traceback

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import bpy  # noqa: E402
import numpy as np  # noqa: E402
from mathutils import Vector  # noqa: E402

import mg  # noqa: E402
import cantor as C0  # noqa: E402
from cantor import bvh, cast, joined, no_inside, pleats, poly_dist, push_out, strand_pair, tri  # noqa: E402
from mg import bake as B, materials as MT, noise, preview as V, rig as R, scene as S, sculpt as K  # noqa: E402
from mg.util import co, get_attr, normals, set_attr, set_co, smooth_field, smoothstep as sm, unit  # noqa: E402

ID = 'wright'
WORK = mg.ROOT / 'artifacts/art/wright'
OUT = mg.ROOT / 'public/assets/characters/wright'
UNIT = 2.5                                                     # metres per model unit
EMIT = 2.6                                                     # a flame; seams and cracks are far darker in the map (see glow())
EMISSIVE = 1024
SIDES = (('L', 1), ('R', -1))
C0.ID, C0.WORK, C0.OUT, C0.UNIT, C0.EMIT = ID, WORK, OUT, UNIT, EMIT


# --- the box: x to his left, s from the head end to the foot, h up from the underside --------------------------------
TILT, LONG, EAVE, RISE = 20.0, 1.44, .205, .062
H0 = np.array([0, -.40, 1.275])                                # middle of the underside at the head end
BX = np.array([1.0, 0, 0])
BS = np.array([0, math.cos(math.radians(TILT)), -math.sin(math.radians(TILT))])
BN = np.array([0, math.sin(math.radians(TILT)), math.cos(math.radians(TILT))])
KNEE = {1: .36, -1: .41}                                       # where the box is widest; no two sides of it are equal
WIDE = {1: (.186, .270, .146), -1: (.178, .258, .138)}
STRAPS = (.27, 1.02)


def half(s, m):
    return np.interp(s, [0, KNEE[m], LONG], WIDE[m])


def roof(x, s):
    """Height of the ridged lid above its eaves."""
    m = np.where(np.asarray(x) >= 0, 1, -1)
    w = np.where(m > 0, half(s, 1), half(s, -1))
    s = np.asarray(s, float)
    return RISE * np.clip(1 - np.abs(x) / w, -.1, 1) * np.clip(np.minimum(.30 + s / .20, (LONG - s) / .26 + .25), 0, 1)


def cw(x, s, h):
    """Box space to model space."""
    x, s, h = np.broadcast_arrays(np.asarray(x, float), np.asarray(s, float), np.asarray(h, float))
    return H0 + x[..., None] * BX + s[..., None] * BS + h[..., None] * BN


def in_box(p):
    """Model space to box space."""
    q = np.asarray(p, float) - H0
    return q @ BX, q @ BS, q @ BN


def on_lid(x, s, off=0.0):
    return cw(x, s, EAVE + .028 + roof(x, s) + off)


HINGE = {m: (cw(m * .264, KNEE[m], EAVE + .004), cw(m * .142, LONG, EAVE + .004)) for m in (1, -1)}
SHEAF = cw(.150, -.050, .150)                                  # where the long nails stick
REEL = np.array([.335, .17, .735])
# wrist, way to the knuckles, palm, size of the hands
WRIST = {'L': np.array([.445, -.690, .560]), 'R': np.array([-.560, -.395, .325])}
HAND = {'L': ((-.03, -.93, -.36), (.10, -.05, -1), .235), 'R': ((-.03, -.78, -.60), (1, .1, -.2), .215)}


def palm(s):
    """Way of the fingers, way the palm looks, thumb side, and the point that a closed fist holds."""
    d, n, k = HAND[s]
    d = unit(np.array(d, float))
    n = unit(np.array(n, float) - d * (np.array(n, float) @ d))
    return d, n, np.cross(n, d) * (1 if s == 'L' else -1), WRIST[s] + d * k * .36 + n * k * .14


GRIP, SHAFT = .36, 1.04                                        # the fist sits so far from the butt of the maul
FIST = palm('R')[3]
MAUL_AT = np.array([-.60, -1.140, .1215])                       # middle of its head in the rest pose
HEAD_AT, HEAD_UP, HEAD_K = np.array([0, -.690, 1.165]), 26, .98


# --- skeleton --------------------------------------------------------------------------------------------------------
SKIRT = dict(F=8, L=86, R=-86, B=176)                          # chain -> degrees from the front, + = his left
KZ = np.array([.36, .50, .66, .82, .95])                       # skirt: half widths by height
KX, KD = np.array([.285, .262, .228, .190, .160]), np.array([.285, .260, .222, .180, .140])
KY = np.array([.04, .06, .09, .13, .16])


def on_skirt(z, deg, off=0.0):
    cy, rx, ry = (np.interp(z, KZ, a) for a in (KY, KX, KD))
    a = np.radians(np.asarray(deg, float))
    return np.stack([np.sin(a) * (rx + off), cy - np.cos(a) * (ry + off), np.broadcast_to(np.asarray(z, float), a.shape) + 0.0], -1)


def bones():
    t = {}
    b = lambda n, p, a, z: R.add_bone(t, n, p, a, z)
    b('root', None, (0, 0, 0), (0, 0, .25))
    b('hips', 'root', (0, .22, .82), (0, .09, .91))
    b('spine', 'hips', (0, .09, .91), (0, -.10, 1.01))
    b('chest', 'spine', (0, -.10, 1.01), (0, -.41, 1.15))
    b('neck', 'chest', (0, -.41, 1.15), (0, -.57, 1.15))
    b('head', 'neck', (0, -.57, 1.15), (0, -.74, 1.22))
    b('coffin', 'chest', cw(0, .28, 0), cw(0, .02, 0))
    for s, m in SIDES:
        M = np.array([m, 1, 1])
        b('lid_' + s, 'coffin', *HINGE[m])
        sh = np.array([.285, -.375, 1.135]) * M
        el, wr = (.455, -.335, .765) if m > 0 else (-.480, -.200, .720), WRIST[s]
        tip = wr + palm(s)[0] * .15
        b('clavicle_' + s, 'chest', np.array([.05, -.35, 1.13]) * M, sh)
        b('upperarm_' + s, 'clavicle_' + s, sh, el)
        b('forearm_' + s, 'upperarm_' + s, el, wr)
        b('hand_' + s, 'forearm_' + s, wr, tip)
        k = wr + palm(s)[0] * HAND[s][2] * .46
        b('fingers_' + s, 'hand_' + s, k, k + palm(s)[0] * .10)
        hp, kn, an, ba = (np.array(q) * M for q in ((.105, .20, .80), (.215, -.10, .505), (.205, .13, .085), (.230, -.105, .030)))
        b('thigh_' + s, 'hips', hp, kn)
        b('shin_' + s, 'thigh_' + s, kn, an)
        b('foot_' + s, 'shin_' + s, an, ba)
        R.add_chain(t, 'rag' + s, 'upperarm_' + s, [sh * .5 + np.array(el) * .5 + q for q in ((0, .02, -.06), (0, .03, -.22), (0, .04, -.38))])
        q = cw(m * (half(1.0 if m < 0 else .72, m) + .02), 1.0 if m < 0 else .72, .16)
        R.add_chain(t, 'shroud' + s, 'coffin', [q, q + (.01 * m, 0, -.20), q + (.02 * m, .01, -.42)])
    b('maul', 'hand_R', FIST, FIST + unit(MAUL_AT - FIST) * .3)
    b('nail', 'coffin', SHEAF, SHEAF + sheaf_dir(LOOSE) * .4)
    b('reel', 'hips', REEL - (.07, 0, 0), REEL + (.07, 0, 0))
    for k, i in (('A', 1), ('B', 4), ('C', 7)):
        R.add_chain(t, 'sheaf' + k, 'coffin', [SHEAF, SHEAF + sheaf_dir(i) * .42])
    for k, d in SKIRT.items():
        R.add_chain(t, 'apron' + k, 'hips', [on_skirt(z, d) for z in (.80, .58, .37)])
    R.add_chain(t, 'plumb', 'hips', PLUMB)
    R.add_chain(t, 'cord', 'hips', CORD)
    R.add_chain(t, 'bell', 'coffin', BELL)
    return t


NAILS, LOOSE = 9, 5
PLUMB = [np.array(q) for q in ((-.205, .06, .80), (-.235, .02, .62), (-.245, .02, .42))]
CORD = [np.array(q) for q in ((.340, .02, .64), (.360, -.02, .44), (.350, -.03, .24))]
_b = cw(.02, LONG + .115, .235)
BELL = [_b, _b - (0, 0, .055), _b - (0, 0, .165)]


def sheaf_dir(i):
    """Nine nails in a fan: the first leans over his head, the last far out to his left."""
    lean = math.radians((-14, -4, 5, 14, 23, 33, 43, 53, 66)[i])
    fwd = (.10, .30, .16, .02, .34, .12, .28, .06, .20)[i]
    return unit(np.array([math.sin(lean), -fwd, math.cos(lean)]))


# --- materials -------------------------------------------------------------------------------------------------------
def color_of(b):
    return b.inputs['Base Color'].links[0].from_socket


def glow(m):
    """Candle light (wr_glow). The square keeps a seam at a twentieth of a flame, so that it only shows from phase to phase."""
    g, b = MT.G(m.node_tree), B._principled(m)
    a = g.attr('wr_glow')
    c = g.mix(g.step(a, .45, .9), '#ffa648', '#ffb860')
    c = g.mix(g.step(a, .9, 1.0), c, '#ffd796')
    k = g.mul(a, a)
    g.put(b.inputs['Emission Color'], g.mix(1.0, c, g.node('ShaderNodeCombineColor', [k, k, k]), 'MULTIPLY'))
    b.inputs['Emission Strength'].default_value = EMIT
    return m


def oak(name, **over):
    """Tarred boards: the grain follows every board (wr_pos), pitch in the joints (wr_pitch), chalk and wax in the cuts (wr_wax)."""
    m = MT.wood(name, **{**dict(base='#231d16', dark='#15110e', light='#332a21', tint='#2a1e14', tint_amount=.45, edge='#665746', edge_amount=.70, dirt='#0a0706', pattern=None, streaks=0, grime_amount=0, rough=.72, macro=3.2, bump=.35), **over})
    g, b = MT.G(m.node_tree), B._principled(m)
    P = g.attr('wr_pos', 1)
    grain = g.noise(g.scale(P, (1, 1, .045)), 46, 5, .7, .5)
    long_ = g.noise(g.scale(P, (1, 1, .09)), 13, 4, .6, .8)
    c = color_of(b)
    c = g.mix(g.mul(g.step(grain, .56, .34), .62), c, '#15100c')
    c = g.mix(g.mul(g.step(long_, .54, .72), .42), c, '#3e3429')                 # the tar has worn off in long strips
    c = g.mix(g.mul(g.attr('wr_tone'), .55), c, '#120e0b')
    p = g.attr('wr_pitch')
    c = g.mix(p, c, '#0f0c0a')
    w = g.attr('wr_wax')
    c = g.mix(g.mul(w, g.step(g.noise(P, 40, 3), .30, .55)), c, '#a4946f')
    g.put(b.inputs['Base Color'], c)
    g.put(b.inputs['Roughness'], g.lerp(p, b.inputs['Roughness'].links[0].from_socket, .38))
    nb = b.inputs['Normal'].links[0].from_node
    g.put(nb.inputs['Height'], g.add(nb.inputs['Height'].links[0].from_socket, g.mul(grain, 1.3)))
    return m


def sooted(m):
    """Black where he cannot see and where smoke went: cn_soot, the attribute that C0.blacken() also reads."""
    g, b = MT.G(m.node_tree), B._principled(m)
    g.put(b.inputs['Base Color'], g.mix(g.attr('cn_soot'), color_of(b), '#0b0806'))
    return m


def mats():
    # Three steps: box and iron dark, man in the middle, wax pale. Only the mask may be brighter than the floor.
    flesh = dict(base='#706a5f', dark='#4a453b', light='#8c8474', tint='#644940', tint_amount=.45, edge='#9c927e', edge_amount=.5, dirt='#0e0b09', rough=.6, macro=4.5, detail=1.3, pattern_dark=.30, streaks=.35, streak_scale=9,
                 grime='#1b1611', grime_amount=.75, grime_z=(.0, .55))
    sack = dict(base='#836e52', dark='#574934', light='#9d8968', tint='#5a4a3a', tint_amount=.45, edge='#a89778', edge_amount=.35, dirt='#0f0b08', macro=2.2, streaks=.55, streak_scale=8, grime='#18130e', grime_z=(.30, .75), grime_amount=.7, detail=1.4)
    wax = dict(base='#c9ba92', dark='#93815b', light='#dccfaa', tint='#80633b', tint_amount=.3, edge='#efe5c8', edge_amount=.5, dirt='#3a2916', dirt_amount=.8, grime_amount=0, streaks=.35, detail=1.4)
    iron = dict(base='#252728', dark='#161719', light='#363634', tint='#40281c', tint_amount=.45, edge='#726f67', edge_amount=.95, metal=.55, rough=.62, patina='#4b2d1d', patina_amount=.28, patina_scale=9, grime_amount=0, detail=1.5)
    return dict(
        flesh=MT.dead_skin('flesh', **flesh),
        face=sooted(MT.dead_skin('face', **{**flesh, 'base': '#857b68', 'light': '#a39980', 'grime_amount': 0})),
        mask=glow(sooted(MT.wax('mask', **{**wax, 'base': '#efe3c4', 'dark': '#b9a67c', 'light': '#f8f0dc', 'edge': '#fbf5e6', 'dirt_amount': .6, 'streaks': .2}))),
        seal=glow(sooted(MT.wax('seal', **{**wax, 'base': '#7f7253', 'dark': '#5b4e33', 'light': '#968a68', 'edge': '#a59a7c'}))),
        candle=glow(MT.wax('candle', **{**wax, 'base': '#bda673', 'dark': '#8b6e3f'})),
        lid=glow(oak('lid')),
        box=glow(oak('box', base='#2b231c', light='#40352a', edge='#7b6a56')),
        iron=sooted(MT.rusted_iron('iron', **iron)),
        nails=MT.rusted_iron('nails', **{**iron, 'base': '#303336', 'light': '#474744', 'edge': '#99958a', 'tint': '#5c3826', 'detail': 2.2}),
        verd=MT.bronze('verd', base='#5d5232', dark='#35301f', light='#7a6a40', edge='#b9a878', edge_amount=.8, metal=.5, patina='#3f6a5c', patina_amount=.85, patina_scale=6, grime_amount=0, streaks=.6, detail=1.6),
        sack=MT.linen('sack', **sack),
        shroud=MT.linen('shroud', **{**sack, 'base': '#5b5343', 'dark': '#3a3329', 'light': '#6e6653', 'grime_amount': 0, 'edge': '#766e5b'}),
        rope=MT.linen('rope', base='#433726', dark='#261f16', light='#5e4f36', tint='#231d15', edge='#7c6e51', edge_amount=.6, dirt='#0c0906', grime_amount=0, detail=2.2, streaks=.2),
        cord=MT.linen('cord', base='#8d7d5a', dark='#5d5039', light='#a99a75', tint='#4e3d28', edge='#c4b68e', edge_amount=.5, dirt='#1a130c', grime_amount=0, detail=2.2, streaks=.2),
        haft=MT.wood('haft', base='#352b22', dark='#1e1812', light='#4b4034', edge='#6f6250', edge_amount=.6, grime_amount=0, detail=1.5),
        flame=glow(MT.smart('flame', None, base='#5a3a20', dark='#2a1a10', light='#8a5a30', rough=.8, dirt_amount=0, edge_amount=0, grime_amount=0, streaks=0, bump=0)),
    )


# --- high poly: the box ----------------------------------------------------------------------------------------------
SQ = [(1, .35), (.55, 1), (-.55, 1), (-1, .35), (-1, -.35), (-.55, -1), (.55, -1), (1, -.35)]


def finish_board(o, seed, deep=1.0):
    """Hand-sawn wood: warped, split along the grain, with broken arrises. Boards run along z."""
    p = co(o)
    set_attr(o, 'wr_pos', p + S.rng(seed).uniform(-9, 9, 3))
    K.chip(o, 26, (.010, .034), .45, seed)
    K.displace(o, .0042 * deep, 24, 3, seed + 1, 'ridged', stretch=(1, 1, .05))
    K.displace(o, .0036 * deep, 7, 2, seed + 2, stretch=(1, 1, .25))
    return o


def place_box(o):
    """Sheet that lies in (x, -s) and looks to -y, with -y = height above the eaves -> the box on his back."""
    p = co(o)
    set_co(o, cw(p[:, 0], -p[:, 2], -p[:, 1]))
    o.data.flip_normals()
    return o


CRACKS = {1: ([(.0, .47), (.050, .52), (.088, .60), (.150, .62), (.215, .72)], [(.088, .60), (.070, .71), (.105, .80)], [(.0, 1.10), (.045, 1.13), (.100, 1.10), (.150, 1.17)]),
          -1: ([(.0, .19), (.060, .235), (.110, .20), (.195, .27)], [(.0, .83), (.060, .88), (.100, .99), (.092, 1.10), (.140, 1.20)], [(.100, .99), (.165, 1.0)])}


def crack_lines(m):
    out = []
    for i, line in enumerate(CRACKS[m]):
        r = S.rng(300 + i + 10 * m)
        q = S.spline(np.array(line), 22)
        q[1:-1] += r.uniform(-.0075, .0075, (20, 2))
        out.append(q)
    return out


def ridge(s):
    """The joint between the two halves wanders."""
    return .006 * np.sin(np.asarray(s) * 9 + 1) + .004 * np.sin(np.asarray(s) * 23)


def lid(m, M):
    """One half of the lid: two boards, sloping from the ridge to the eaves, with a hip at either end."""
    r = S.rng(20 + m)
    z = np.linspace(0, LONG, 26)
    gap = .0045 + .0045 * r.random(26)
    over = .014
    rim = [(half(s, m) + over + r.uniform(-.004, .004), s) for s in (*np.linspace(-.006, KNEE[m], 7), *np.linspace(KNEE[m], LONG + .010, 16)[1:])]
    out = [(m * x, -s) for x, s in rim] + [(m * (g + m * ridge(s)), -s) for g, s in zip(gap[::-1], z[::-1])]
    o = S.plate('lid', out, .030, .0054, bevel=.004, seed=30 + m, wobble=.004)
    p = co(o)
    x, s = p[:, 0] * m, -p[:, 2]
    w = half(s, m)
    top = p[:, 1] < 0
    j = np.abs(x - .53 * w - .004 * np.sin(s * 8 + m))
    step = .0045 * sm(-.002, .002, x - .53 * w) * (1 if m > 0 else -1)
    p[:, 1] += np.where(top, 1, -1) * .0125 * sm(.0075, .0015, j) - step
    set_co(o, p)
    finish_board(o, 40 + m)
    set_attr(o, 'wr_tone', np.clip(.5 + (.5 if m > 0 else -.45) * np.sign(x - .53 * w), 0, 1))
    p, n = co(o), normals(o)
    q = np.column_stack([p[:, 0] * m, -p[:, 2]])
    dc = np.min([poly_dist(q, c)[0] for c in crack_lines(m)], 0)
    dr = np.abs(q[:, 0] - m * ridge(q[:, 1]))
    # the joiner's measure along the ridge of his left board: a cut for every inch, a long one for every fifth
    cut = np.zeros(len(p))
    if m > 0:
        for i, a in enumerate(np.arange(.10, 1.36, .042)):
            L = .074 if i % 5 == 0 else .040
            cut = np.maximum(cut, sm(.0058, .0028, np.abs(q[:, 1] - a - .003 * math.sin(i * 2.1))) * sm(.018, .024, q[:, 0]) * sm(.022 + L, .016 + L, q[:, 0]))
    face = sm(.0, -.5, n[:, 1])
    p -= n * ((.0115 * sm(.0085, .001, dc) + .0050 * cut) * face)[:, None]
    set_co(o, p)
    set_attr(o, 'wr_wax', cut * face * (noise.fbm(p, 12, 2, 5) > -.18))
    set_attr(o, 'wr_pitch', np.clip(sm(.016, .006, np.abs(q[:, 0] - .53 * half(q[:, 1], m))) + sm(.030, .012, dr) * .8 + sm(.020, .008, dc) * .7, 0, 1))
    set_attr(o, 'wr_glow', np.clip(np.maximum.reduce([.46 * sm(.0115, .003, dr), .34 * sm(.0060, .0015, dc) * face, .15 * sm(.030, .004, dc) * face, .15 * sm(.036, .006, dr) * face]), 0, 1))
    # its inner side catches the light when the lid stands open: a pool of it over every candle, burnt black in the middle
    w = half(q[:, 1], m)
    inner = sm(.2, .7, n[:, 1]) * sm(-.012, -.030, q[:, 0] - w) * sm(.012, .035, q[:, 1]) * sm(LONG - .012, LONG - .035, q[:, 1])
    d = np.min([np.hypot(q[:, 0] * m - c[0], q[:, 1] - c[1]) for c in candle_plan()], 0)
    lit = (.15 + .34 * np.exp(-(d / .070) ** 1.6)) * np.interp(q[:, 0] / w, [0, 1], [.80, 1.15]) * (1 - .45 * sm(.026, .010, d)) * (1 - .5 * sm(.10, .45, noise.fbm(np.column_stack([q, q[:, 0] * 0]), 9, 3, 60 + m)))
    set_attr(o, 'wr_glow', np.maximum(get_attr(o, 'wr_glow'), inner * lit))
    p = co(o)
    p[:, 1] -= EAVE + .015 + roof(p[:, 0], -p[:, 2])
    set_co(o, p)
    return mg.set_mat(place_box(o), M['lid'])


CORNER = [(.186, .0), (.270, .36), (.146, 1.44), (-.138, 1.44), (-.258, .41), (-.178, .0)]


def plank(a, b, up, w, t, seed, voxel=.0062):
    """Board from a to b (box space), as wide as w along `up`."""
    a, b, up = (np.asarray(v, float) for v in (a, b, up))
    L = np.linalg.norm(b - a)
    o = S.box('plank', (0, 0, 0), (w, t, L))
    K.remesh(o, voxel)
    K.smooth(o, 1)
    finish_board(o, seed, .8)
    d = unit(b - a)
    out = np.cross(d, up)
    p = co(o)
    q = (a + b) / 2 + np.outer(p[:, 0] + w / 2, up) + np.outer(p[:, 1], out) + np.outer(p[:, 2], d)
    set_co(o, cw(*q.T))
    if np.linalg.det(np.stack([up, out, d], 1)) < 0:
        o.data.flip_normals()
    return o


def box(M, fires):
    r = S.rng(50)
    ob = []
    for i in range(6):
        a, b = np.array([*CORNER[i], 0.0]), np.array([*CORNER[(i + 1) % 6], 0.0])
        d = unit(b - a)
        for k, (h, w) in enumerate(((.004, .096), (.104, .100))):
            j = r.uniform(-.0035, .0035, 2)
            n = np.cross(d, (0, 0, 1.0))
            ob.append(plank(a - d * .008 + n * j[0] + (0, 0, h), b + d * .008 + n * j[1] + (0, 0, h), (0, 0, 1.0), w, .021, 60 + i * 3 + k))
    out = [(x * .97, -s) for x, s in ((*CORNER[0],), (*CORNER[1],), (*CORNER[2],), (*CORNER[3],), (*CORNER[4],), (*CORNER[5],))]
    f = S.plate('floor', out, .020, .0074, bevel=.002, seed=90, wobble=.003)
    p = co(f)
    g = np.min([np.abs(p[:, 0] - x - .003 * np.sin(p[:, 2] * 7 + x * 40)) for x in (-.155, -.052, .048, .150)], 0)
    p[:, 1] += np.sign(p[:, 1]) * -.007 * sm(.007, .002, g)
    set_co(f, p)
    finish_board(f, 91, .8)
    p = co(f)
    p[:, 1] -= .008
    set_co(f, p)
    ob.append(place_box(f))
    o = mg.util.join(ob, 'box')
    p = co(o)
    x, s, h = in_box(p)
    w = np.where(x > 0, half(s, 1), half(s, -1))
    inside = (np.abs(x) < w - .002) & (s > .002) & (s < LONG - .002) & (h > .010)
    d = np.min([np.linalg.norm(p - f, axis=1) for f in fires], 0)
    # inside, the flames light the boards; a line of light under the lid leaks out all round
    set_attr(o, 'wr_glow', np.where(inside, .15 + .46 * np.exp(-(d / .085) ** 1.4), 0))
    set_attr(o, 'wr_pitch', np.clip(np.where(inside, 0, sm(.012, .004, np.abs(h - .102))) + .6 * sm(.06, .0, h) * ~inside, 0, 1))
    return mg.set_mat(o, M['box'])


def drop_lines(m, r, n, lo, hi):
    """Starts of wax runs along the edge of one side, in clusters: (s, length)."""
    c = np.sort(r.uniform(.02, LONG - .03, n))
    out = []
    for a in c:
        for _ in range(int(r.integers(1, 4))):
            out.append((float(np.clip(a + r.normal(0, .022), .0, LONG)), r.uniform(lo, hi) * (1.5 if r.random() < .2 else 1)))
    return out


def seal(m, M):
    """Wax round the edge of one half of the lid: poured in the joint, never the same width twice."""
    r = S.rng(100 + m)
    ob = []
    s = np.linspace(-.004, LONG + .008, 46)
    x = half(s, m) + .010 + r.uniform(-.004, .004, 46)
    rad = .0125 * r.uniform(.72, 1.35, 46) * np.interp(np.sin(s * 11 + m), [-1, 1], [.8, 1.2])
    ob.append(S.tube('run', cw(m * x, s, EAVE + .006 + r.uniform(-.004, .004, 46)), rad, seg=10, sub=180))
    for e, z in ((-.010, 0), (LONG + .014, 1)):                               # across the head and the foot
        k = np.linspace(0.004, 1, 9)
        w = half(np.clip(e, 0, LONG), m)
        ob.append(S.tube('end', cw(m * w * k, np.full(9, e), EAVE + .010 + .55 * roof(m * w * k, np.full(9, abs(e)))), .013 * r.uniform(.8, 1.3, 9), seg=10, sub=40))
    for a, L in drop_lines(m, r, 9, .02, .05):                               # short tongues that hang from it
        q = cw(m * (half(a, m) + .013), a, EAVE)
        w = r.uniform(.0075, .0125)
        ob.append(S.tube('t', [q + (0, 0, .010), q - (0, 0, L * .5), q - (0, 0, L)], [w * 1.4, w, w * .9], seg=8, sub=10))
    for a in r.uniform(.05, LONG - .05, 8):                                    # spilled on the boards
        b = half(a, m) * r.uniform(.72, .96)
        ob.append(S.ball('spill', on_lid(m * b, a, -.004), (.026 * r.uniform(.7, 1.3), .034 * r.uniform(.7, 1.4), .009), (-TILT, 0, 0), seg=14))
    o = K.fuse(ob, .0060, 'seal', smooth_it=1)
    K.displace(o, .0045, 22, 3, 104 + m, 'billow')
    K.displace(o, .0060, 6, 2, 106 + m, vector=True)
    p = co(o)
    set_attr(o, 'cn_soot', np.clip(sm(.10, .55, noise.fbm(p, 7, 3, 108)) * .62, 0, 1))
    _, _, h = in_box(p)
    set_attr(o, 'wr_glow', .24 * sm(EAVE + .004, EAVE - .012, h) + .10)
    return mg.set_mat(o, M['seal'])


def runs(M):
    """Older wax down the walls of the box, and icicles under it."""
    r = S.rng(120)
    ob = []
    for m in (1, -1):
        for a, L in drop_lines(m, r, 11, .05, .15):
            q = cw(m * (half(a, m) + .014), a, EAVE - .012)
            w = r.uniform(.0085, .0145)
            n = max(4, int(L / .03))
            pts = [q + (m * .002 * math.sin(i * 1.7), 0, -L * i / n) for i in range(n + 1)]
            ob.append(S.tube('r', pts, w * np.interp(np.linspace(0, 1, n + 1), [0, .3, .85, 1], [1.5, 1, .85, 1.25]), seg=8, sub=18))
        s = np.linspace(0, LONG, 30)
        ob.append(S.tube('lip', cw(m * (half(s, m) + .010), s, EAVE - .010), .0085 * r.uniform(.7, 1.3, 30), seg=8, sub=120))
    for x in np.linspace(-.11, .11, 5):                                        # the foot of the box
        L = r.uniform(.05, .13)
        q = cw(x, LONG + .016, EAVE - .02)
        ob.append(S.tube('f', [q, q - (0, 0, L * .5), q - (0, 0, L)], [.016, .011, .012], seg=8, sub=12))
    o = K.fuse(ob, .0062, 'runs', smooth_it=1)
    K.displace(o, .0040, 24, 3, 122, 'billow')
    p = co(o)
    set_attr(o, 'cn_soot', np.clip(sm(.05, .5, noise.fbm(p, 6, 3, 123)) * .7, 0, 1))
    _, _, h = in_box(p)
    set_attr(o, 'wr_glow', .20 * sm(EAVE - .030, EAVE - .008, h))
    return mg.set_mat(o, M['seal'])


def strap(x, s, off=.004, wide=.024, thick=.0068, dz=None):
    pts = on_lid(np.asarray(x, float), np.asarray(s, float), off + (0 if dz is None else np.asarray(dz, float)))
    return S.tube('strap', pts, [(wide, thick)] * len(pts), sub=max(12, len(pts) * 7), section=SQ, up=BN)


def lid_iron(m, M):
    """Straps on one half of the lid; the last hand's breadth over the ridge is torn on his right side."""
    ob = []
    for i, s in enumerate(STRAPS):
        w = half(s, m)
        x = np.array([w + .026, w + .024, w + .006, w * .7, w * .35, .034 if (i == 0) == (m > 0) else .055])
        ob.append(strap(m * x, np.full(6, s) + np.array([0, 0, 0, .002, .004, .006]) * m, dz=[-.075, -.030, 0, 0, 0, 0]))
        ob.append(S.ball('eye', on_lid(m * (.040 if i == 0 else .062), s, .008), (.030, .030, .010), (-TILT, 0, 0), seg=16))
    if m > 0:                                                              # the hasp that should hold both halves
        ob.append(S.tube('hasp', [on_lid(.05, .27, .012), on_lid(.0, .272, .018), on_lid(-.040, .276, .014)], [(.021, .008), (.024, .009), (.017, .007)], sub=18, section=SQ, up=BN))
    o = K.fuse(ob, .0056, 'straps', smooth_it=0)
    K.chip(o, 24, (.010, .022), .4, 130 + m)
    K.displace(o, .0030, 22, 3, 132 + m, 'ridged')
    return mg.set_mat(o, M['iron'])


def nail_heads(at, M, r, mat='nails'):
    """Forged heads: [(point, normal, size)] -> high and low."""
    out = []
    for i, (p, n, k) in enumerate(at):
        n = unit(np.asarray(n, float))
        e = unit(np.cross(n, [.2, .3, .9]))
        c = [(p - n * .008, k * .9), (p + n * k * .25, k), (p + n * k * .62, k * .42)]
        w = r.uniform(0, 90)
        mk = lambda sub, sec: S.tube('h', [q for q, _ in c], [z for _, z in c], sub=sub, section=sec, up=e, twist=0)
        a = np.radians(w)
        rot = lambda sec: [(x * math.cos(a) - y * math.sin(a), x * math.sin(a) + y * math.cos(a)) for x, y in sec]
        hi = mk(9, rot(SQ))
        mg.set_mat(hi, M[mat])
        out.append((hi, tri(mk(3, rot([(1, 1), (-1, 1), (-1, -1), (1, -1)])))))
    return joined(out, 'heads')


def lid_nails(m, M):
    r = S.rng(140 + m)
    at = []
    for s in np.r_[np.linspace(.045, LONG - .05, 9)]:
        s = s + r.normal(0, .012)
        x = half(s, m) - .030 + r.normal(0, .004)
        at.append((on_lid(m * x, s, -.001), BN + BX * m * .25, r.uniform(.0125, .0165)))
    for s in STRAPS:
        for f in (.92, .45):
            at.append((on_lid(m * half(s, m) * f, s, .008), BN + BX * m * .25, .012))
    return nail_heads(at, M, r)


def box_iron(M):
    """Bands down the walls, the bracket that carries the nails, the hook of the dead-bell."""
    ob = []
    for m in (1, -1):
        for s in STRAPS:
            w = half(s, m) + .014
            pts = cw(np.array([w + .002, w, w, w - .03]) * m, np.full(4, s), np.array([EAVE - .02, .13, .015, -.008]))
            ob.append(S.tube('band', pts, [(.024, .007)] * 4, sub=30, section=SQ, up=BX * m))
    q = SHEAF
    for dz, r in ((-.055, .062), (.045, .078)):                                # two hoops hold the sheaf
        a = np.linspace(0, 2 * np.pi, 16, endpoint=False)
        ob.append(S.tube('hoop', q + np.stack([np.cos(a) * r + .010, np.sin(a) * r * .62 - .012, np.full(16, dz) + .010 * np.cos(a)], 1), [(.0105, .0125)] * 16, seg=8, sub=44, closed=True))
    for x in (-.05, .06):
        ob.append(S.tube('stay', [q + (x, .03, .055), q + (x, .035, -.02), cw(q[0] + x, .03, .05), cw(q[0] + x, .07, -.006)], [(.014, .008)] * 4, sub=24, section=SQ, up=(0, -1, 0)))
    # the hook at the foot
    ob.append(S.tube('hook', [cw(.02, LONG - .02, .045), cw(.02, LONG + .035, .10), cw(.020, LONG + .045, .20), cw(.020, LONG + .075, .262), cw(.020, LONG + .118, .262), cw(.02, LONG + .130, .235)], [.015, .015, .013, .012, .011, .007], seg=8, sub=44))
    o = K.fuse(ob, .0060, 'ironwork', smooth_it=0)
    K.chip(o, 40, (.010, .024), .4, 150)
    K.displace(o, .0032, 20, 3, 151, 'ridged')
    K.displace(o, .005, 5, 2, 152, vector=True)
    return mg.set_mat(o, M['iron'])


def fittings(M):
    """What the undertaker sold him: bronze corner plates and two drop handles, green by now."""
    ob = []
    for m in (1, -1):
        k = KNEE[m]
        for h in (.055, .150):
            s = np.array([k - .10, k - .05, k, k + .05, k + .10])
            ob.append(S.tube('corner', cw(m * (half(s, m) + .013), s, np.full(5, h)), [(.017, .006), (.023, .007), (.026, .008), (.023, .007), (.015, .006)], sub=30, section=SQ, up=BX * m))
        for s in (.70, 1.16):
            w = half(s, m) + .016
            for d in (-.055, .055):
                ob.append(S.ball('boss', cw(m * (w + .004), s + d, .118), (.018, .024, .024), seg=14))
            q = cw(m * (w + .020), s, .118)
            ob.append(S.tube('bail', [q + BS * -.055, q + BS * -.058 + (m * .018, 0, -.030), q + BS * -.034 + (m * .026, 0, -.062), q + BS * .034 + (m * .026, 0, -.062), q + BS * .058 + (m * .018, 0, -.030), q + BS * .055], [.0085, .009, .011, .011, .009, .0085], seg=8, sub=40))
    o = K.fuse(ob, .0058, 'fittings', smooth_it=1)
    K.dent(o, 14, (.02, .04), .12, 160)
    K.displace(o, .0026, 24, 3, 161)
    return mg.set_mat(o, M['verd'])


def bell(M):
    """The dead-bell of the box: should somebody in it wake."""
    p = BELL[0]
    prof = np.array([(.006, .022), (.024, .017), (.031, -.006), (.036, -.040), (.047, -.072), (.052, -.082), (.042, -.084), (.022, -.05)])
    top = p - (0, 0, .062)
    hi = [S.lathe('bell', prof, seg=32, wobble=.002, seed=3, loc=top, mat=M['verd']), S.chain('bc', [p + (0, 0, .016), p - (0, 0, .052)], .034, .0068, seed=4, mat=M['iron']), S.ball('cl', top - (0, 0, .092), .014, mat=M['iron'])]
    lo = [S.lathe('bell_lo', [(.005, .024), (.031, .010), (.036, -.036), (.054, -.083), (.020, -.055)], seg=14, smooth_profile=False, loc=top), S.tube('bc_lo', [p + (0, 0, .016), p - (0, 0, .046)], .012, sub=2, section=[(1, 0), (-.5, .87), (-.5, -.87)])]
    return mg.util.join(hi, 'bell'), tri(mg.util.join(lo, 'bell_low'))


def candle_plan():
    """(x, s, radius, height, flame): as many as the box holds, none higher than the closed lid allows."""
    r = S.rng(170)
    out = []
    for _ in range(900):
        s = r.uniform(.07, LONG - .07)
        m = 1 if r.random() < .5 else -1
        w = r.uniform(.022, .036)
        x = m * r.uniform(0, half(s, m) - .030 - w)
        if any(math.hypot(x - a[0], s - a[1]) < (w + a[2]) * 1.35 + .012 for a in out):
            continue
        room = EAVE + float(roof(x, s)) - .020 - .018
        f = r.uniform(.050, .066)
        out.append((x, s, w, float(np.clip(room - f - r.uniform(0, .055), .045, .16)), f))
        if len(out) == 22:
            break
    return out


def wick(c):
    return cw(c[0], c[1], .018 + c[3])


def candles(M, plan):
    r = S.rng(171)
    hi, lo, fh, fl = [], [], [], []
    ring = lambda n: [(math.cos(a), math.sin(a)) for a in np.linspace(0, 2 * np.pi, n, endpoint=False)]
    tips = [wick(c) for c in plan]
    bed = []
    for i, (x, s, w, h, f) in enumerate(plan):
        b, t = cw(x, s, .012), wick(plan[i])
        ob = [S.tube('c', [b, b * .5 + t * .5, t], [w * 1.18, w, w * .98], seg=16, sub=12)]
        for a in r.uniform(0, 6.28, 4):
            q = t + (math.cos(a) * w * .95, math.sin(a) * w * .95, 0)
            L = h * r.uniform(.3, .9)
            ob.append(S.tube('d', [q, q - BN * L * .5, q - BN * L], [w * .30, w * .22, w * .32], seg=7, sub=8))
        o = K.fuse(ob, .0056, 'candle', smooth_it=1)
        K.boolean(o, [S.ball('well', t + BN * .008, (w * .74, w * .74, .017))])
        hi.append(o)
        lo.append(S.tube('c_lo', [b, t - BN * .004, t + BN * .003, t - BN * .008], [w * 1.22, w * 1.06, w * .82, w * .30], sub=4, section=ring(6)))
        lean = np.array([*r.normal(0, .006, 2), 0])
        path = [t - BN * .006, t + BN * f * .30 + lean * .3, t + BN * f * .66 + lean, t + BN * f + lean * 1.7]
        k = f * .215
        fh.append(S.tube('fl', path, [k * .6, k, k * .55, k * .06], seg=12, sub=16, mat=M['flame']))
        fl.append(S.tube('fl_lo', path, [k * .66, k * 1.14, k * .68, k * .05], sub=4, section=ring(5)))
        z = (co(fh[-1]) - t) @ BN / f
        set_attr(fh[-1], 'wr_glow', np.interp(z, [-.1, .06, .22, .75, 1], [.62, .80, 1.0, .97, .84]))
        bed.append(S.ball('b', cw(x + r.normal(0, .01), s + r.normal(0, .01), .032), (w * 1.9, w * 2.3, .022), (-TILT, 0, 0), seg=14))
    p0 = K.fuse(bed, .0080, 'bed', smooth_it=2)
    K.displace(p0, .006, 14, 3, 172, 'billow')
    body = mg.util.join(hi, 'candles')
    for o, base in ((body, .12), (p0, .14)):
        p = co(o)
        d = np.min([np.linalg.norm((p - t) * (1, 1, .8), axis=1) for t in tips], 0)
        set_attr(o, 'wr_glow', np.clip(base + .60 * np.exp(-(d / .034) ** 1.4), 0, .80))
        mg.set_mat(o, M['candle'])
    return (p0, 800), (body, tri(mg.util.join(lo, 'candles_low'))), (mg.util.join(fh, 'flames'), tri(mg.util.join(fl, 'flames_low')))


# --- high poly: the man ----------------------------------------------------------------------------------------------
AXIS, OVER = np.array([0, -math.cos(math.radians(27)), math.sin(math.radians(27))]), np.array([0, math.sin(math.radians(27)), math.cos(math.radians(27))])
RIBS = np.array([0, -.205, 1.050])


def trunk(t, M):
    """Starved: a cage of ribs, a hollow belly, and a neck like a plucked bird's."""
    ob = [S.ball('cage', RIBS, (.178, .245, .118), (-27, 0, 0), seg=36), S.ball('upper', (0, -.335, 1.120), (.205, .115, .090), (-27, 0, 0)),
          S.tube('belly', [(0, .22, .835), (0, .10, .900), (0, -.02, .955), (0, -.14, 1.02)], [(.128, .100), (.098, .070), (.100, .072), (.13, .09)], seg=22, sub=18),
          S.ball('pelvis', (0, .215, .825), (.142, .110, .095), (-20, 0, 0)),
          S.tube('neck', [(0, -.33, 1.145), (0, -.45, 1.150), (0, -.55, 1.150), (0, -.63, 1.170)], [(.098, .078), (.062, .062), (.052, .054), (.056, .060)], seg=18, sub=16)]
    r = S.rng(200)
    for i, z in enumerate(np.linspace(.20, -.37, 13)):                         # the spine stands out like a rope with knots
        q = np.array([0, z, np.interp(z, [-.37, -.2, .1, .2], [1.185, 1.170, .972, .905]) + .006])
        ob.append(S.ball('v', q, (.019, .017, .019 + .003 * (i % 2)), (-27, 0, 0), seg=10))
    for s, m in SIDES:
        for i, a in enumerate(np.linspace(.170, -.165, 7)):                    # ribs: from the spine down round the side to the breastbone
            w = np.radians(np.linspace(18, 158, 9))
            k = math.sqrt(max(.05, 1 - (a / .262) ** 2))
            slope = -.060 * np.linspace(0, 1, 9) ** 1.4
            q = RIBS + np.outer(a + slope, AXIS) + np.outer(np.sin(w) * .186 * k * m, BX) + np.outer(np.cos(w) * .125 * k, OVER)
            ob.append(S.tube('rib', q, np.array([.008, .0105, .012, .0125, .0125, .012, .0115, .010, .008]) * r.uniform(.9, 1.12), seg=8, sub=30))
        J = lambda b, f=0.0: R.J(t, b + '_' + s, f)
        sh = J('upperarm')
        ob += [S.ball('delt', sh + (.008 * m, .0, -.004), (.074, .072, .070)), S.tube('collar', [(.030 * m, -.425, 1.128), (.13 * m, -.440, 1.150), sh + (0, -.040, .018)], [.016, .015, .020], seg=10, sub=16),
               S.tube('trap', [(.05 * m, -.42, 1.185), (.15 * m, -.385, 1.185), sh + (-.01 * m, .02, .035)], [.036, .034, .030], seg=12, sub=14),
               S.ball('blade', (.13 * m, -.27, 1.165), (.070, .095, .022), (-27, 14 * m, 0)), S.tube('pec', [sh + (-.02 * m, -.03, -.03), (.16 * m, -.36, 1.045), (.05 * m, -.33, 1.010)], [.036, .032, .018], seg=12, sub=14),
               S.tube('hipbone', [(.045 * m, .29, .875), (.110 * m, .22, .895), (.132 * m, .125, .850)], [.022, .026, .017], seg=10, sub=12),
               S.tube('tendon', [(.040 * m, -.40, 1.115), (.034 * m, -.52, 1.110), (.048 * m, -.62, 1.140)], [.013, .010, .012], seg=8, sub=12)]
    o = K.fuse(ob, .0080, 'trunk', smooth_it=2)
    K.displace(o, .0065, 13, 3, 201, 'ridged', stretch=(1, .6, .8), mask=lambda P, N: sm(-.3, .5, noise.fbm(P, 3, 2, 202)))
    K.displace(o, .0085, 4, 2, 203, vector=True)
    return mg.set_mat(o, M['flesh'])


def head(M):
    """Sunken face, mouth shut for ever; the wax and the nails come on top (mask)."""
    o = C0.face_shape(.004, 210, .0052, teeth=False, nose=1.15, rot=.35)
    S.place(o, HEAD_AT, (-HEAD_UP, 0, 0), HEAD_K)
    return mg.set_mat(o, M['face'])


def in_face(ob):
    return S.place(ob, HEAD_AT, (-HEAD_UP, 0, 0), HEAD_K)


EYES = [np.array([.0345, -.1165, -.006]), np.array([-.0335, -.1155, -.010])]


def mask(M):
    """A ladle of coffin wax over his skull: it covers both eyes, runs down cheeks and jaw and hangs from the chin."""
    r = S.rng(220)
    ob = [S.ball('cap', (0, .014, .046), (.094, .112, .090)), S.ball('brow', (.002, -.052, .014), (.084, .062, .046)), S.ball('pour', (.003, -.076, -.012), (.071, .038, .034), (0, 5, 0)),
          S.ball('nape', (.004, .082, .010), (.070, .050, .062))]
    for q in EYES:
        ob.append(S.ball('pool', q + (0, .012, 0), (.030, .020, .027), seg=16))
    # x, y at the top, y at the end, z at the top, z at the end, radius
    lanes = [(-.078, -.030, -.012, -.02, -.205, .0150), (-.058, -.066, -.050, -.02, -.128, .0130), (-.034, -.100, -.078, -.03, -.086, .0115), (.036, -.100, -.078, -.03, -.150, .0135), (.060, -.064, -.052, -.02, -.235, .0155), (.080, -.026, -.018, -.02, -.150, .0140),
             (.074, .040, .040, .02, -.110, .015), (-.076, .044, .046, .02, -.165, .014), (.030, .115, .118, .04, -.10, .016), (-.026, .117, .122, .04, -.17, .015), (.004, .118, .126, .03, -.06, .014)]
    for i, (x, y0, y1, z0, z1, w) in enumerate(lanes):
        k = np.linspace(0, 1, 7)
        q = np.stack([x * np.interp(k, [0, .35, 1], [1, 1.03, .86]) + r.normal(0, .0022, 7), y0 + (y1 - y0) * k, z0 + (z1 - z0) * k], 1)
        ob.append(S.tube('lane', q, w * np.interp(k, [0, .4, .8, 1], [1.25, 1.0, .72, .62]), seg=10, sub=26))
    for x, z1 in ((-.020, -.215), (.014, -.250), (.034, -.198)):              # a beard of wax under the chin
        ob.append(S.tube('beard', [(x, -.070, -.150), (x * 1.05, -.074, -.175), (x * 1.1, -.070, z1)], [.013, .010, .006], seg=8, sub=14))
    o = K.fuse(ob, .0052, 'mask', smooth_it=2)
    K.displace(o, .0050, 16, 3, 221, 'billow')
    K.displace(o, .0060, 6, 2, 222, vector=True)
    p = co(o)
    tear = np.zeros(len(p))                                                   # rust has wept from the nails
    for e, L, w in ((EYES[0], .135, .0085), (EYES[1], .085, .0075)):
        x = p[:, 0] - e[0] - .003 * np.sin(p[:, 2] * 70)
        tear = np.maximum(tear, .78 * sm(w, w * .35, np.abs(x)) * sm(e[2] - L, e[2] - L * .5, p[:, 2]) * sm(e[2] + .012, e[2] - .004, p[:, 2]) * (p[:, 1] < -.04))
        tear = np.maximum(tear, .85 * sm(.034, .021, np.linalg.norm(p - e, axis=1)))
    set_attr(o, 'cn_soot', np.clip(np.maximum(tear, .35 * sm(.25, .7, noise.fbm(p, 9, 3, 224))), 0, 1))
    return in_face(mg.set_mat(o, M['mask']))


def eye_nails(M):
    ob = []
    for i, e in enumerate(EYES):
        d = unit(np.array([(.10, -.18)[i], -1, (.16, .02)[i]]))
        ob.append((e + d * .006, d, .0205))
    hi, lo = nail_heads(ob, M, S.rng(230))
    return in_face(hi), in_face(lo)


def limb(t, s, m, M):
    """Too long, and nothing on it but sinew: two bones, cords that wind round them, great knots of joints."""
    J = lambda b, f=0.0: R.J(t, b + '_' + s, f)
    sh, el, wr = J('upperarm'), J('forearm'), J('hand')
    d1, d2 = unit(el - sh), unit(wr - el)
    F = unit(np.cross(d1, d2))
    F1, F2 = unit(np.cross(d1, F)), unit(np.cross(d2, F))
    L1, L2 = np.linalg.norm(el - sh), np.linalg.norm(wr - el)
    k = 1.0 if m > 0 else 1.16                                      # the arm that swings the maul
    ob = [S.tube('hum', [sh, sh + d1 * L1 * .3, sh + d1 * L1 * .65, el], np.array([.058, .050, .037, .036]) * k, seg=16, sub=20),
          S.tube('bic', [sh + d1 * .03 + F1 * .014, sh + d1 * L1 * .42 + F1 * .030, el - d1 * .04 + F1 * .010], np.array([.032, .036, .016]) * k, seg=12, sub=14),
          S.tube('tri', [sh + d1 * .03 - F1 * .016, sh + d1 * L1 * .40 - F1 * .032, el - d1 * .02 - F1 * .016], np.array([.032, .034, .018]) * k, seg=12, sub=14),
          S.ball('elb', el, np.array([.041, .043, .040]) * k), S.ball('ole', el - F2 * .026 * k - d2 * .012, .023 * k), S.ball('wrist', wr, np.array([.032, .030, .030]) * k)]
    e2 = np.cross(d2, F2)
    for i, (r0, w0) in enumerate(((.020, .024), (.018, .021), (.024, .016), (.022, .015))):
        a = np.linspace(0, 1, 8)
        ph = i * 1.6 + a * 1.7 * m
        r = r0 * k * np.interp(a, [0, .25, .7, 1], [1, 1.25, .8, .55])
        q = el + np.outer(a, wr - el) + np.outer(np.cos(ph) * r, F2) + np.outer(np.sin(ph) * r, e2)
        ob.append(S.tube('cord', q, w0 * k * np.interp(a, [0, .25, .7, 1], [1, 1.22, .74, .66]), seg=10, sub=26))
    o = K.fuse(ob, .0068, 'arm' + s, smooth_it=1)
    K.displace(o, .0050, 17, 3, 240 + m, 'ridged', stretch=(1, 1, .5))
    K.displace(o, .0090, 5, 2, 244 + m, vector=True)
    return mg.set_mat(o, M['flesh'])


def fist(m, M):
    s = 'L' if m > 0 else 'R'
    d, n, k = HAND[s]
    if m > 0:                                                                 # the left hand feels its way: open, long-fingered
        o = S.hand('handL', WRIST[s], d, n, size=k, curl=17, spread=13, side=1, thin=.95, seed=250)
    else:
        o = S.hand('handR', WRIST[s], d, n, size=k, curl=88, spread=3, side=-1, thin=1.0, seed=251)
    o = K.fuse(o, .0052, 'hand' + s)
    K.displace(o, .0030, 26, 3, 252 + m, 'ridged')
    K.displace(o, .0050, 8, 2, 254 + m, vector=True)
    return mg.set_mat(o, M['flesh'])


def leg(t, s, m, M):
    J = lambda b, f=0.0: R.J(t, b + '_' + s, f)
    hp, kn, an, ba = J('thigh'), J('shin'), J('foot'), J('foot', 1)
    d1, d2 = unit(kn - hp), unit(an - kn)
    F = np.array([0, -1.0, 0])
    ob = [S.tube('thigh', [hp, hp * .6 + kn * .4 + (.01 * m, 0, 0), kn], [.066, .062, .044], seg=16, sub=14), S.tube('quad', [hp + F * .03, (hp + kn) / 2 + F * .034 + (0, 0, .012), kn + F * .012], [.034, .040, .022], seg=12, sub=14),
          S.ball('knee', kn + F * .008, (.047, .050, .050)), S.tube('shin', [kn, (kn + an) / 2 + F * .006, an], [.036, .029, .027], seg=14, sub=14),
          S.tube('calf', [kn - F * .012 + d2 * .04, kn + d2 * .15 - F * .040, kn + d2 * .32 - F * .016], [.020, .033, .013], seg=12, sub=14), S.ball('ankle', an, (.035, .036, .030)),
          S.tube('foot', [an + (0, .052, -.040), an + (0, -.02, -.022), ba * .55 + an * .45 + (0, 0, -.004), ba + (0, 0, .008)], [(.030, .032), (.036, .036), (.043, .026), (.050, .018)], seg=14, sub=14)]
    for i, x in enumerate((-.036, -.016, .003, .020, .036)):
        k = 1.35 if i == 0 else 1 - .05 * i
        ob.append(S.tube('toe', [ba + (x * m, .012, .010), ba + (x * 1.15 * m, -.030, .016), ba + (x * 1.25 * m, -.064 + .007 * i, .002)], np.array([.0125, .0125, .0085]) * k, seg=8, sub=9))
    o = K.fuse(ob, .0072, 'leg' + s, smooth_it=1)
    K.displace(o, .0052, 15, 3, 260 + m, 'ridged', stretch=(1, 1, .5))
    K.displace(o, .0080, 5, 2, 262 + m, vector=True)
    S.deform(o, lambda P, N: np.column_stack([P[:, :2], np.maximum(P[:, 2], .0)]))
    return mg.set_mat(o, M['flesh'])


# --- high poly: what he works with -----------------------------------------------------------------------------------
def maul_frame():
    """Columns: the way its head looks, across, along the haft; in the rest pose."""
    d = unit(MAUL_AT - FIST)
    side = unit(np.cross([0, 0, 1.0], d))
    x = unit(side * .92 + np.cross(d, side) * .39)
    return np.stack([x, np.cross(d, x), d], 1)


def maul(M):
    """Along z from the butt (-GRIP) to the middle of the head (SHAFT - GRIP), the head lies along x."""
    top = SHAFT - GRIP
    z = np.linspace(-GRIP, top + .085, 9)
    bow = .010 * np.sin(np.linspace(0, 3.1, 9))
    haft = S.tube('haft', np.stack([bow, bow * .4, z], 1), [(.0200, .0215), (.0185, .020), (.0175, .019), (.0175, .019), (.018, .019), (.019, .020), (.0205, .022), (.023, .025), (.022, .024)], seg=12, sub=60)
    K.remesh(haft, .0058)
    set_attr(haft, 'wr_pos', co(haft))
    K.displace(haft, .0028, 22, 3, 270, 'ridged', stretch=(1, 1, .06))
    mg.set_mat(haft, M['haft'])
    n = 14
    sec = [(math.cos(a) * (1 + .06 * math.cos(4 * a)), math.sin(a) * (1 + .06 * math.cos(4 * a))) for a in np.linspace(0, 2 * np.pi, n * 2, endpoint=False)]
    ir = [S.tube('block', [(-.150, 0, top), (-.142, 0, top), (-.120, 0, top), (-.075, 0, top), (0, 0, top), (.075, 0, top), (.118, 0, top + .002), (.140, 0, top + .003), (.147, 0, top + .003)],
                 [.066, .076, .078, .062, .066, .060, .072, .071, .060], sub=44, section=sec, up=(0, 0, 1), caps=True)]
    for x, w in ((-.088, .070), (.086, .067)):
        a = np.linspace(0, 2 * np.pi, 20, endpoint=False)
        ir.append(S.tube('hoop', np.stack([np.full(20, x), np.cos(a) * w, top + np.sin(a) * w], 1), .0085, seg=8, sub=40, closed=True))
    for zz, w in ((top - .085, .031), (top - .13, .028), (-GRIP + .02, .029)):
        a = np.linspace(0, 2 * np.pi, 16, endpoint=False)
        ir.append(S.tube('ring', np.stack([np.cos(a) * w, np.sin(a) * w, np.full(16, zz)], 1), [(.010, .011)] * 16, seg=8, sub=32, closed=True))
    for y in (-1, 1):                                                         # long cheeks down the haft
        ir.append(S.tube('cheek', [(0, y * .062, top), (0, y * .034, top - .07), (0, y * .026, top - .20)], [(.022, .007), (.018, .007), (.010, .005)], sub=24, section=SQ, up=(0, y, 0)))
    i = K.fuse(ir, .0062, 'block', smooth_it=0)
    K.dent(i, 22, (.018, .045), .16, 272)
    K.chip(i, 60, (.012, .034), .42, 273)
    K.displace(i, .0045, 14, 3, 274, 'ridged')
    mg.set_mat(i, M['iron'])
    a = np.linspace(0, 1, 60)                                                 # waxed cord round the grip
    cord = S.tube('wrap', np.stack([np.cos(a * 11 * 6.283) * .0225, np.sin(a * 11 * 6.283) * .0235, -.10 + .20 * a], 1), .0075, seg=6, sub=300, mat=M['cord'])
    lo = [S.tube('haft_lo', np.stack([bow, bow * .4, z], 1), [(.021, .022)] * 9, sub=5, section=[(math.cos(b), math.sin(b)) for b in np.linspace(0, 2 * np.pi, 7, endpoint=False)]),
          S.tube('wrap_lo', [(0, 0, -.105), (0, 0, 0), (0, 0, .105)], .0305, sub=3, section=[(math.cos(b), math.sin(b)) for b in np.linspace(0, 2 * np.pi, 8, endpoint=False)])]
    F = maul_frame()
    hf = mg.util.join([haft, cord], 'haft')
    for o in (hf, i, *lo):
        set_co(o, co(o) @ F.T + FIST)
    return hf, tri(mg.util.join(lo, 'haft_low')), i


def sheaf(M):
    """[(chain or bone, high, low)]: nine nails as long as an arm."""
    out = {}
    r = S.rng(280)
    for i in range(NAILS):
        d = sheaf_dir(i)
        L = r.uniform(.41, .455)
        b = SHEAF + np.array([(-.034, -.012, .012, -.022, .034, .0, .030, .008, .052)[i], (.012, -.028, .006, .022, -.022, -.006, -.030, .016, .0)[i], -.080 + .012 * (i % 3)])
        top = b + d * L
        hi = S.nail(f'n{i}', top, -d, L, .0285, .10, 281 + i, M['nails'])
        lo = [S.tube('s', [top, b], [.0122, .0040], sub=3, section=[(1, 1), (-1, 1), (-1, -1), (1, -1)], up=(0, -1, 0)), S.tube('h', [top - d * .004, top + d * .010, top + d * .018], [.019, .029, .016], sub=3, section=[(1, 1), (-1, 1), (-1, -1), (1, -1)], up=(0, -1, 0))]
        out.setdefault('nail' if i == LOOSE else 'sheaf' + 'ABC'[i // 3], []).append((hi, tri(mg.util.join(lo, f'n{i}_lo'))))
    return {k: joined(v, k) for k, v in out.items()}


def reel(M):
    """The measuring line: a hundred fathoms of waxed cord on an iron-bound spool, with a crank."""
    r = .118
    prof = np.array([(.012, -.074), (.016, -.066), (r * .96, -.064), (r, -.058), (r * .97, -.052), (.090, -.050), (.094, -.02), (.097, .012), (.090, .048), (r * .97, .052), (r, .058), (r * .95, .064), (.016, .066), (.012, .074)])
    sp = S.lathe('spool', prof, seg=48, smooth_profile=False)
    K.remesh(sp, .0060)
    p = co(sp)
    rr = np.hypot(p[:, 0], p[:, 1])
    wound = sm(.050, .046, np.abs(p[:, 2])) * sm(.06, .08, rr)
    a = np.arctan2(p[:, 1], p[:, 0])
    w = np.sin((p[:, 2] / .0150 + a / 6.283) * 6.283)
    n = p * (1, 1, 0) / np.maximum(rr, 1e-6)[:, None]
    set_co(sp, p + n * (wound * (w * .0042 + .007 * noise.fbm(p, 9, 2, 290)))[:, None])
    hole = np.minimum.reduce([np.linalg.norm(p[:, :2] - np.array([math.cos(b), math.sin(b)]) * .072, axis=1) for b in np.arange(4) * 1.571 + .3])
    p = co(sp)
    flange = np.abs(p[:, 2]) > .048
    p[:, 2] -= np.sign(p[:, 2]) * .012 * sm(.026, .018, hole) * flange
    set_co(sp, p)
    K.displace(sp, .0030, 20, 3, 291)
    mg.set_mat(sp, M['verd'])
    c = sp.data
    c.materials.append(M['cord'])
    f = np.empty(len(c.polygons) * 3, np.float32)
    c.polygons.foreach_get('center', f)
    f = f.reshape(-1, 3)
    c.polygons.foreach_set('material_index', ((np.abs(f[:, 2]) < .049) & (np.hypot(f[:, 0], f[:, 1]) < .108)).astype(np.int32))
    cr = K.fuse([S.tube('crank', [(0, 0, .060), (0, 0, .092), (.034, .0, .098), (.074, .0, .098), (.078, 0, .125), (.078, 0, .165)], [.012, .012, .010, .011, .011, .015], seg=8, sub=40), S.tube('axle', [(0, 0, -.12), (0, 0, .07)], .0125, seg=8)], .0056, 'crank')
    K.displace(cr, .0028, 20, 3, 292)
    mg.set_mat(cr, M['iron'])
    ring = lambda k: [(math.cos(b), math.sin(b)) for b in np.linspace(0, 2 * np.pi, k, endpoint=False)]
    lo = [S.tube('sp', [(0, 0, z) for z in (-.066, -.050, -.049, 0, .049, .050, .066)], [r, r, .094, .100, .094, r, r], sub=None, section=ring(14)) if False else
          S.lathe('sp', [(.002, -.066), (r, -.064), (r, -.051), (.096, -.049), (.101, .0), (.096, .049), (r, .051), (r, .064), (.002, .066)], seg=24, smooth_profile=False),
          S.tube('cr_lo', [(0, 0, .060), (0, 0, .098), (.076, 0, .098), (.078, 0, .165)], [.013, .013, .012, .016], sub=8, section=ring(4)), S.tube('ax_lo', [(0, 0, -.12), (0, 0, -.06)], .013, sub=2, section=ring(4))]
    hi, lo = mg.util.join([sp, cr], 'reel'), mg.util.join(lo, 'reel_low')
    for o in (hi, lo):
        S.place(o, REEL, (0, 90, 0))
    return hi, tri(lo)


# --- high poly: cloth and rope ---------------------------------------------------------------------------------------
def skirt(M):
    """Sackcloth, tied round the hips, longest in front where a joiner wears his apron."""
    cv = []
    for i, z in enumerate((.955, .86, .70, .54, .40)):
        d = np.linspace(0, 360, 36, endpoint=False)
        q = on_skirt(z, d)
        front = np.exp(-(((d + 180) % 360 - 180) / 38) ** 2)
        q[:, 2] += -.045 * np.cos(np.radians(d)) * (1 if i == 0 else .4 if i == 1 else 0) - front * (0, 0, .03, .07, .13)[i]
        q[:, 1] -= front * (0, .02, .03, .035, .03)[i]
        cv.append(q)
    c = S.cloth('skirt', cv, closed=True, res=(260, 100), folds=5, fold_amp=.012, fold_top=.15, torn=.30, rips=11, holes=6, thick=0, seed=310)
    ang = lambda P: np.arctan2(P[:, 0], P[:, 1] - .10) / (2 * np.pi) + .5
    pleats(c, ang, lambda P: np.column_stack([P[:, 0], P[:, 1] - .10, P[:, 2] * 0]), 15, lambda P: .055 * sm(.95, .55, P[:, 2]) + .010, 313)
    S.solidify(c, .015)
    K.remesh(c, .0074)
    K.displace(c, .0035, 11, 3, 311, stretch=(1, 1, .4))
    K.displace(c, .0120, 4, 3, 312, vector=True)
    return mg.set_mat(c, M['sack'])


def cowl(M):
    """What is left of a hood: a thick roll of sacking round the neck, torn open on his right."""
    cv = []
    for r, dz in ((.070, .030), (.108, .040), (.150, .012), (.185, -.055), (.200, -.13)):
        a = np.linspace(0, 2 * np.pi, 40, endpoint=False)
        cv.append(np.array([0, -.435, 1.150]) + np.outer(np.sin(a) * r * 1.18, BX) + np.outer(np.cos(a) * r * .92, -OVER) * .9 + np.outer(np.full(40, dz * 1.25) + .02 * np.cos(a), AXIS))
    c = S.cloth('cowl', cv, closed=True, res=(230, 60), folds=9, fold_amp=.016, fold_top=.5, torn=.30, rips=7, holes=2, thick=.014, seed=320)
    K.remesh(c, .0068)
    K.displace(c, .0050, 14, 3, 321, 'ridged')
    K.displace(c, .0110, 5, 2, 322, vector=True)
    return mg.set_mat(c, M['sack'])


def sleeve(t, s, m, M):
    """Sacking over the upper arm; it hangs from it in two torn flaps."""
    sh, el = R.J(t, 'upperarm_' + s), R.J(t, 'forearm_' + s)
    f = np.linspace(-.10, .72 if m > 0 else .60, 8)
    d = unit(el - sh)
    up = unit(np.array([.5 * m, 0, 1.0]) - d * (np.array([.5 * m, 0, 1.0]) @ d))
    rad = np.interp(f, [-.1, .1, .5, .8], [.088, .084, .066, .058]) * (1 if m > 0 else 1.12)
    walls = []
    for w in (-1, 1):
        g = np.cross(d, up)
        g = g if g[1] * w > 0 else -g
        drop = np.interp(np.linspace(0, 1, 8), [0, .35, .7, 1], [.08, .20, .30, .24]) * (1 if m > 0 else .75) * (1 if w > 0 else .8)
        cv = [np.array([sh + (el - sh) * k + (up * r, up * r * .72 + g * r * .72, g * r * 1.04, g * r * 1.05 - (0, 0, dr * .5), g * r * .9 - (0, 0, dr))[j] for k, r, dr in zip(f, rad, drop)]) for j in range(5)]
        walls.append(S.cloth('rag', cv, res=(84, 64), folds=4, fold_amp=.014, fold_top=.12, torn=.36, rips=5, holes=2, thick=.013, seed=330 + w + 4 * m))
    o = K.fuse(walls, .0066, 'sleeve' + s, smooth_it=1)
    K.displace(o, .0050, 13, 3, 334 + m, 'ridged', stretch=(1, 1, .5))
    K.displace(o, .0100, 5, 2, 336 + m, vector=True)
    return mg.set_mat(o, M['sack'])


def shroud(t, s, m, M):
    """Grave linen that was caught under the lid."""
    a = [R.J(t, f'shroud{s}_1'), R.J(t, f'shroud{s}_2'), R.J(t, f'shroud{s}_2', 1)]
    w = np.array([.105, .085, .06]) * (1 if m < 0 else .72)
    top = a[0] + BN * .055 - BX * m * .030
    rows = [(top, w[0]), (a[0] + (.006 * m, 0, .030), w[0]), (a[1], w[1]), (a[2], w[2])]
    cv = [np.array([q + BS * k * ww + (0, 0, abs(k) * .010) for k in np.linspace(-1, 1, 9)]) for q, ww in rows]
    c = S.cloth('shroud' + s, cv, res=(52, 96), folds=3, fold_amp=.017, fold_top=.25, torn=.34, rips=3, holes=2, thick=.012, seed=340 + m)
    K.remesh(c, .0060)
    K.displace(c, .0085, 6, 2, 342 + m, vector=True)
    K.displace(c, .0030, 16, 3, 344 + m, 'ridged')
    return mg.set_mat(c, M['shroud'])


def rope_pair(name, pts, radius, mat, sub=9, seg=5, strands=3, pitch=9.0):
    pts = np.asarray(pts, float)
    hi = S.rope(name, pts, radius, strands, pitch=pitch, seg=6, mat=mat)
    lo = S.tube(name + '_lo', pts, radius * 1.06, sub=sub, section=[(math.cos(a), math.sin(a)) for a in np.linspace(0, 2 * np.pi, seg, endpoint=False)])
    return hi, tri(lo)


def harness(t, M, body):
    """Ropes that carry the box: over each shoulder, under the arm and back, and one across the ribs."""
    out = []
    for s, m in SIDES:
        sh = R.J(t, 'upperarm_' + s)
        k = .205 * m
        lift = lambda q, off=.016: cast(body, np.array(q) + unit(np.array(q) - (0, -.25, 1.06)) * .25, (0, -.25, 1.06), off)
        pts = [cw(k, .10, .06), cw(k, -.01, .035), lift((.215 * m, -.47, 1.17)), lift((.190 * m, -.46, 1.05)), lift((.205 * m, -.32, .93)), lift((.225 * m, -.12, .96)), cw(.23 * m, .46, -.006), cw(.262 * m, .47, .06)]
        out.append(rope_pair('strap' + s, pts, .0165, M['rope'], sub=17))
        kn = cw(.262 * m, .47, .06)
        out.append((S.ball('knot', kn, (.030, .036, .030), mat=M['rope']), tri(S.ball('knot_lo', kn, (.030, .036, .030), seg=6))))
    q = [cast(body, np.array((0, -.10, 1.0)) + 0.5 * np.array([math.sin(a), .45 * math.cos(a), -math.cos(a) * .9]), (0, -.10, 1.0), .013) for a in np.linspace(-2.0, 2.0, 15)]
    out.append(rope_pair('girth', q, .0135, M['rope'], sub=15))
    return joined(out, 'harness')


def belt(M):
    a = np.linspace(0, 2 * np.pi, 22, endpoint=False)
    q = np.stack([np.sin(a) * .176, .165 - np.cos(a) * .160, .905 - .040 * np.cos(a) + .008 * np.sin(3 * a)], 1)
    q = np.vstack([q, q[:1]])
    out = [rope_pair('belt', q, .0165, M['rope'], sub=20), rope_pair('belt2', q + (0, .004, -.030), .0145, M['rope'], sub=20)]
    for p in ((-.175, .07, .885), (.10, .02, .872)):
        out.append((S.ball('knot', p, (.034, .030, .034), mat=M['rope']), tri(S.ball('knot_lo', p, (.034, .030, .034), seg=6))))
    # the arm that holds the reel off his hip
    arm = [(.165, .17, .880), (.215, .17, .855), (.225, .17, .760), (.250, .17, .735)]
    hi = S.tube('hanger', arm, [.014, .014, .015, .014], seg=8, sub=24, mat=M['iron'])
    out.append((hi, tri(S.tube('hanger_lo', arm, .015, sub=5, section=[(1, 1), (-1, 1), (-1, -1), (1, -1)]))))
    return joined(out, 'belt')


def plumb(M):
    """Joiner's plumb-line with its lead."""
    a = PLUMB
    p = a[2]
    prof = np.array([(.004, .055), (.012, .048), (.030, .020), (.034, .0), (.024, -.034), (.003, -.075)])
    hi = [S.rope('pl', [a[0], a[1], p + (0, 0, .04)], .0085, 3, pitch=14, seg=6, mat=M['cord']), S.lathe('lead', prof, seg=24, loc=p, mat=M['iron'])]
    lo = [S.tube('pl_lo', [a[0], a[1], p + (0, 0, .04)], .0092, sub=5, section=[(1, 0), (-.5, .87), (-.5, -.87)]), S.lathe('lead_lo', [(.003, .056), (.032, .012), (.026, -.032), (.002, -.076)], seg=6, smooth_profile=False, loc=p)]
    return mg.util.join(hi, 'plumb'), tri(mg.util.join(lo, 'plumb_low'))


def cord_end(M):
    a = CORD
    pts = [REEL + (0, -.095, -.01), a[0], a[1], a[2], a[2] + (-.03, .01, -.05)]
    out = [rope_pair('cord', pts, .0105, M['cord'], sub=11, seg=4, pitch=13), rope_pair('cord2', [REEL + (.03, -.09, .02), a[0] + (.03, -.01, 0), a[1] + (.045, .0, .05), a[1] + (.02, .02, -.02), a[0] + (-.02, .03, .02)], .0105, M['cord'], sub=9, seg=4, pitch=13)]
    k = a[2] + (0, 0, .03)
    out.append((S.ball('k', k, .020, mat=M['cord']), tri(S.ball('k_lo', k, .020, seg=5))))
    return joined(out, 'cord')


def high():
    t = bones()
    M = mats()
    P = mg.Parts()
    bad = []

    def make(fn, *a):
        """One broken part must not hide the next one: a turn in the queue is expensive."""
        try:
            return fn(*a)
        except Exception:
            bad.append(fn.__name__)
            traceback.print_exc()

    def put(name, got, tris=0, **k):
        if got is None:
            return
        hi, lo = got if isinstance(got, tuple) else (got, None)
        P.add(name, hi, tris, low=lo, **k)

    plan = candle_plan()
    put('box', make(box, M, [wick(c) + BN * c[4] * .4 for c in plan]), 4800, bone='coffin', texel=.95, cage=.016)
    for s, m in SIDES:
        put('lid' + s, make(lid, m, M), 2200, bone='lid_' + s, texel=1.45, cage=.014)
        put('seal' + s, make(seal, m, M), 1400, bone='lid_' + s, texel=1.0)
        put('straps' + s, make(lid_iron, m, M), 420, bone='lid_' + s, texel=1.1)
        put('heads' + s, make(lid_nails, m, M), bone='lid_' + s, texel=.9)
    put('runs', make(runs, M), 2000, bone='coffin', texel=.8)
    put('ironwork', make(box_iron, M), 1500, bone='coffin', texel=.8)
    put('fittings', make(fittings, M), 1250, bone='coffin', texel=.9)
    put('bell', make(bell, M), bone=['bell'], texel=1.0)
    got = make(candles, M, plan)
    if got:
        put('bed', got[0][0], got[0][1], bone='coffin', texel=.7)
        put('candles', got[1], bone='coffin', texel=.8)
        put('flames', got[2], bone='coffin', texel=.6)
    tr = trunk(t, M)
    body = bvh(tr)
    put('trunk', tr, 3400, bone=['hips', 'spine', 'chest', 'neck', 'clavicle_L', 'clavicle_R', 'upperarm_L', 'upperarm_R'], power=5, smooth=3)
    put('head', make(head, M), 1300, bone='head', texel=1.4)
    put('mask', make(mask, M), 2000, bone='head', texel=1.7)
    put('eyes', make(eye_nails, M), bone='head', texel=2.0)
    for s, m in SIDES:
        put('arm' + s, make(limb, t, s, m, M), 1400, bone=['clavicle_' + s, 'upperarm_' + s, 'forearm_' + s, 'hand_' + s], power=6, smooth=3)
        put('hand' + s, make(fist, m, M), 1300, bone=['hand_' + s, 'fingers_' + s], power=8, smooth=2, texel=1.1)
        put('leg' + s, make(leg, t, s, m, M), 1500, bone=['hips', 'thigh_' + s, 'shin_' + s, 'foot_' + s], power=6, smooth=3, texel=.85)
        put('sleeve' + s, make(sleeve, t, s, m, M), 1500, bone=['upperarm_' + s, 'rag' + s], power=4, smooth=3, texel=.85)
        put('shroud' + s, make(shroud, t, s, m, M), 520, bone=['coffin', 'shroud' + s], power=4, smooth=2, texel=.9)
    got = make(maul, M)
    if got:
        put('haft', got[:2], bone='maul', texel=.9)
        put('maul', got[2], 1900, bone='maul', texel=1.2)
    for k, v in (make(sheaf, M) or {}).items():
        put(k, v, bone=k if k == 'nail' else k + '_1', texel=.9)
    put('reel', make(reel, M), bone='reel', texel=1.0)
    c = make(skirt, M)
    if c:
        put('skirt', (c, no_inside(B.make_low(c, 5000, keep_loose=True), lambda p: np.column_stack([-p[:, 0], .11 - p[:, 1], p[:, 0] * 0]), .03)), bone=['hips', 'apronF', 'apronL', 'apronR', 'apronB'], power=4, smooth=3, texel=.8)
    put('cowl', make(cowl, M), 1800, bone=['chest', 'neck'], power=3, smooth=3, texel=.9)
    put('harness', make(harness, t, M, body), bone=['chest', 'spine', 'clavicle_L', 'clavicle_R'], power=5, texel=.8)
    put('belt', make(belt, M), bone='hips', texel=.8)
    put('plumb', make(plumb, M), bone=['plumb'], texel=.8)
    put('cord', make(cord_end, M), bone=['reel', 'cord'], power=5, texel=.8)
    for p in P:
        K.finish(p['high'])
        mg.log(f"{p['name']}: high {mg.util.tri_count(p['high'])} low {p['tris'] or mg.util.tri_count(p['low'])}")
    P.tag()
    mg.log('high triangles', sum(mg.util.tri_count(p['high']) for p in P), 'low budget', sum(p['tris'] or mg.util.tri_count(p['low']) for p in P), 'bones', len(t))
    if bad:
        mg.log('BROKEN PARTS', bad)
        raise SystemExit('a figure with missing parts must not be exported')


# --- bake ------------------------------------------------------------------------------------------------------------
OPEN = ('lidL', 'lidR', 'sealL', 'sealR', 'strapsL', 'strapsR', 'headsL', 'headsR')


def low():
    """C0.low, but the shadows are baked with the lid off: otherwise the inside of the box would be black when it springs open."""
    ao = B.vertex_ao
    ids = [i for i, p in enumerate(mg.Parts.load()) if p['name'] in OPEN]

    def lidless(ob, *a, **k):
        on = np.isin(get_attr(ob, 'mg_part'), ids)
        p = co(ob).copy()
        set_co(ob, p + on[:, None] * BN * 1.1)
        out = ao(ob, 14, *a[1:], **k)
        set_co(ob, p)
        return out
    B.vertex_ao = lidless
    C0.low()
    B.vertex_ao = ao


def recolour():
    """mats() as it is written now on the high mesh of the blend file: new colours need `maps` and `rig` only, and no vertex moves."""
    HI = bpy.data.objects[ID + '_high'].data
    old = [m.name.split('.')[0] for m in HI.materials]
    for m in HI.materials:
        m.name = 'old'
    M = mats()
    for i, n in enumerate(old):
        HI.materials[i] = M[n]
    mg.log('recoloured', sorted(old))


def maps():
    """C0.maps with the colours of today and a smaller emissive map."""
    recolour()
    gltf = B.gltf_material

    def small(mat, imgs, emit):
        im = imgs['emissive']
        im.scale(EMISSIVE, EMISSIVE)
        im.save()
        return gltf(mat, imgs, emit)
    B.gltf_material = small
    C0.maps()
    B.gltf_material = gltf


def rig():
    import wright_anim
    wright_anim.rig(sys.modules[__name__])


# --- reviews ---------------------------------------------------------------------------------------------------------
def peek():
    """The high mesh with its materials, before anything is baked. `peek open` without the lid."""
    C0.on_cpu(8)
    P = [p for p in mg.Parts.load() if 'open' not in mg.util.args() or p['name'] not in OPEN]
    for p in P:
        set_attr(p['high'], 'mg_pos', co(p['high']))
        set_attr(p['high'], 'mg_ao', np.full(len(p['high'].data.vertices), .85))
    C0.views([(p['high'].data, p['high'].matrix_world.copy()) for p in P], WORK / 'peek.png', .72, mid=1.25)


def look():
    C0.on_cpu(12)
    ms, arm, _ = V._load(OUT / f'{ID}.glb')
    V._pose(arm, 'idle', 0)
    C0.views(V._snap(ms), WORK / 'look.png', UNIT * .72, mid=1.25)


def black(snap, yaws, cell, view, samples=1):
    """Black figures on white from the camera of the game, one row: (len(yaws), cell, cell) of 0..1."""
    m = bpy.data.materials.get('black') or bpy.data.materials.new('black')
    m.use_nodes = True
    m.node_tree.nodes.clear()
    e, o = m.node_tree.nodes.new('ShaderNodeEmission'), m.node_tree.nodes.new('ShaderNodeOutputMaterial')
    e.inputs[0].default_value = (0, 0, 0, 1)
    m.node_tree.links.new(e.outputs[0], o.inputs[0])
    for me, _ in snap:
        me.materials.clear()
        me.materials.append(m)
        me.polygons.foreach_set('material_index', np.zeros(len(me.polygons), np.int32))
    out = []
    p = math.radians(V.PITCH)
    for y in yaws:
        sc = V._scene('black', cell, cell)
        sc.view_settings.view_transform, sc.view_settings.look, sc.view_settings.exposure = 'Standard', 'None', 0
        V._world(sc, '#ffffff', 1.0)
        V._put(sc, snap, 0, y)
        pts = np.concatenate([V._verts((me, M)) for me, M in snap])
        a = math.radians(y)
        q = np.stack([pts[:, 0] * math.cos(a) - pts[:, 1] * math.sin(a), pts[:, 0] * math.sin(a) + pts[:, 1] * math.cos(a), pts[:, 2]], 1)
        u, v = q[:, 0], q[:, 2] * math.cos(p) + q[:, 1] * math.sin(p)
        cu, cv = (u.min() + u.max()) / 2, (v.min() + v.max()) / 2
        V._camera(sc, (cu, cv * math.sin(p), cv * math.cos(p)), ortho=view, dist=30)
        out.append(1 - V._render(sc)[..., 0])
        bpy.data.scenes.remove(sc)
    return np.array(out)


def axes_of(a):
    """Long to short axis of a black figure: by its moments, and of the tightest upright-or-turned box round it."""
    y, x = np.nonzero(a > .5)
    q = np.stack([x, y], 1) - (x.mean(), y.mean())
    w = np.linalg.eigvalsh(np.cov(q.T))
    best = 0
    for d in np.radians(np.arange(0, 90, 3)):
        e = np.ptp(q @ np.array([[math.cos(d), -math.sin(d)], [math.sin(d), math.cos(d)]]), axis=0)
        if not best or e.prod() < best[0]:
            best = (e.prod(), e.max() / e.min())
    return math.sqrt(w[1] / w[0]), best[1]


def same_size(a, n=96):
    """Cut out, centred on its middle and scaled to equal area."""
    y, x = np.nonzero(a > .5)
    k = math.sqrt(len(x) / (n * n * .22))
    g = np.zeros((n, n), bool)
    j, i = np.meshgrid(np.arange(n), np.arange(n))
    sx, sy = np.round((j - n / 2) * k + x.mean()).astype(int), np.round((i - n / 2) * k + y.mean()).astype(int)
    ok = (sx >= 0) & (sy >= 0) & (sx < a.shape[1]) & (sy < a.shape[0])
    g[ok] = a[sy[ok], sx[ok]] > .5
    return g


def sil():
    """Black figures beside Osmund, a Hauler and the hero: 110 px for 2.05 m, eight directions; `sil high` before the rig exists."""
    C0.on_cpu(1)
    yaws, cell = list(range(0, 360, 45)), 760
    view = cell / 110 * 2.05 * (math.cos(math.radians(V.PITCH)) + .12)       # the hero stands 110 px high in the picture
    rows = {}
    args = mg.util.args()
    if 'high' in args:
        bpy.ops.wm.open_mainfile(filepath=str(WORK / 'high.blend'))
        snap = []
        for p in mg.Parts.load():
            o = p['low'] or p['high']
            m = o.data.copy()
            m.transform(__import__('mathutils').Matrix.Scale(UNIT, 4))
            snap.append((m, o.matrix_world.copy()))
        rows[ID] = black(snap, yaws, cell, view)
    else:
        ms, arm, _ = V._load(OUT / f'{ID}.glb')
        V._pose(arm, 'idle', 0)
        rows[ID] = black(V._snap(ms), yaws, cell, view)
    for n in ('cantor', 'hauler', 'penitent'):
        ms, arm, _ = V._load(OUT.parent / n / f'{n}.glb')
        V._pose(arm, 'idle', 0)
        rows[n] = black(V._snap(ms), yaws, cell, view)
    # facing the camera, then turning to his left
    me = [axes_of(a) for a in rows[ID]]
    mg.log('silhouette long : short by moments', [round(a, 2) for a, _ in me], 'by box', [round(float(b), 2) for _, b in me])
    for n in ('cantor', 'hauler'):
        i = [float((same_size(a) & same_size(b)).sum() / (same_size(a) | same_size(b)).sum()) for a, b in zip(rows[ID], rows[n])]
        mg.log(f'silhouette overlap with {n}', [round(x, 2) for x in i], 'worst', round(max(i), 2), 'mean', round(float(np.mean(i)), 2), '| his axis', [round(axes_of(a)[0], 2) for a in rows[n]])
    a = 1 - np.concatenate([np.concatenate(list(r), 1) for r in rows.values()], 0) * .93
    V._save(np.dstack([a, a, a, np.ones_like(a)])[::3, ::3], WORK / 'sil.png')


def poses():
    import wright_anim
    wright_anim.poses(sys.modules[__name__])


if __name__ == '__main__':
    want = mg.util.args()
    WORK.mkdir(parents=True, exist_ok=True)
    REVIEW = dict(peek=peek, look=look, sil=sil, poses=poses)
    if want and want[0] in REVIEW:                                            # reviews change nothing
        if want[0] == 'peek':
            bpy.ops.wm.open_mainfile(filepath=str(WORK / 'high.blend'))
        REVIEW[want[0]]()
    else:
        mg.run(dict(high=high, low=low, maps=maps, rig=rig), WORK)
        if 'peek' in want:                                                    # one turn in the queue: `-- high peek`
            peek()
