"""Taperling: an old candle that walks. Two legs of stiff wick, runs of wax like a torn skirt, a back burnt hollow, and one small light on a bent tip.

node scripts/slot.mjs blender 1 --max 290 -- /opt/homebrew/bin/blender -b --factory-startup --python-exit-code 1 --python tools/blender/characters/taperling.py -- high bake rig
That rebuilds the asset. `-- preview` renders the review sheet, `-- poses [clip ...]` strips at the scale of the game (both on the CPU).

It is thin and old and has neither face nor arms: nothing on it may look like a child. When it dies it melts down to a stub, and the game sets the burning
wick of its lump on top of that (src/game/render/wax-view.ts): the stub may not be higher than STUB.
"""
import math
import pathlib
import sys

sys.path[:0] = [str(d) for d in pathlib.Path(__file__).resolve().parents[:2]]
import bpy  # noqa: E402
import numpy as np  # noqa: E402

import mg  # noqa: E402
from mg import animate as A, bake as B, export as X, materials as MT, noise, preview as V, rig as R, scene as S, sculpt as K  # noqa: E402
from mg.util import co, set_attr, smoothstep as sm  # noqa: E402

ID = 'taperling'
WORK = mg.ROOT / 'artifacts/art/taperling'
OUT = mg.ROOT / 'public/assets/characters/taperling'
SIDES = (('_L', 1), ('_R', -1))
EMIT = 2.2                             # the flame at rest; the game multiplies all light of a body by up to five during its windup
LINE = [(.000, .012, .330), (.006, .010, .46), (-.006, .012, .60), (.004, .006, .74), (.000, -.004, .85), (.012, -.016, .935)]      # middle of the candle, from the foot to the tip
TIP = np.array(LINE[-1])
STUB = .19                             # height of what is left


def bones():
    t = {}
    b = lambda name, parent, a, z: R.add_bone(t, name, parent, a, z)
    b('root', None, (0, 0, 0), (0, 0, .12))
    b('hips', 'root', (0, .010, .40), (0, .010, .54))
    b('spine', 'hips', (0, .010, .54), (0, .008, .69))
    b('chest', 'spine', (0, .008, .69), (0, -.002, .83))
    b('head', 'chest', (0, -.002, .83), TIP)
    R.add_chain(t, 'flame', 'head', [TIP, TIP + (0, 0, .115)])
    for (s, m), (a, z) in zip(SIDES, (((.088, .020, .745), (.118, .030, .43)), ((.090, -.010, .655), (.122, -.016, .40)))):       # two long runs that broke loose: they swing
        M = (m, 1, 1)
        R.add_chain(t, 'run' + s, 'chest' if m > 0 else 'spine', [np.array(a) * M, np.array(z) * M])
        t['hand' + s] = t.pop('run' + s + '_1')
        hip, knee, ankle, ball = (np.array(p) * M for p in ((.050, .010, .395), (.104, -.040, .218), (.080, .018, .038), (.088, -.058, .012)))
        b('thigh' + s, 'hips', hip, knee)
        b('shin' + s, 'thigh' + s, knee, ankle)
        b('foot' + s, 'shin' + s, ankle, ball)
    return t


# --- materials -------------------------------------------------------------------------------------------------------
def lit(m):
    """Pale new runs (tp_pale), soot (tp_soot) and the light of the flame in the wax (tp_glow) on top of a wax."""
    g = MT.G(m.node_tree)
    b = B._principled(m)
    c = b.inputs['Base Color'].links[0].from_socket
    c = g.mix(g.attr('tp_pale'), c, g.mix(g.mul(g.attr('mg_cav'), .8), '#bca77c', '#6e5636'))
    g.put(b.inputs['Base Color'], g.mix(g.attr('tp_soot'), c, '#0f0a07'))
    a = g.attr('tp_glow')
    e = g.mix(g.step(a, 0, .4), '#000000', '#6b4a22')
    e = g.mix(g.step(a, .3, .75), e, '#ecca90')
    g.put(b.inputs['Emission Color'], g.mix(g.step(a, .7, 1), e, '#fce4a7'))
    b.inputs['Emission Strength'].default_value = EMIT
    return m


def mats():
    wax = dict(base='#a5926a', dark='#7c6a48', light='#d3c49c', tint='#5f462a', edge='#93805a', edge_amount=.30, dirt='#1d140c', dirt_amount=.95, grime='#3a2b1c', streaks=.45, detail=1.8)
    return dict(
        wax=lit(MT.wax('tallow', **wax, grime_amount=.97, grime_z=(.66, .99))),
        leg=MT.smart('cord', 'linen', base='#2e241b', dark='#17110d', light='#4d3d2b', tint='#3a281a', edge='#7d6a4a', edge_amount=.5, dirt='#0b0806', grime='#120d09', grime_z=(0, .3), grime_amount=.6, rough=.78, detail=2.5),
        flame=lit(MT.smart('flame', None, base='#5a3a20', dark='#2a1a10', light='#8a5a30', rough=.8, dirt_amount=0, edge_amount=0, grime_amount=0, streaks=0, bump=0)))


# --- high poly -------------------------------------------------------------------------------------------------------
def middle(z):
    L = np.array(LINE)
    return np.array([np.interp(z, L[:, 2], L[:, 0]), np.interp(z, L[:, 2], L[:, 1])])


def around(a, r, z):
    return np.array([*(middle(z) + np.array([math.cos(a), math.sin(a)]) * r), z])


def runs(seed, n, z, length, radius, out, flare):
    """Wax that has run down and hangs: from the height z +- a little, `out` from the middle there and `out + flare` at its end."""
    r = S.rng(seed)
    obs, ends = [], []
    for i in range(n):
        a = (i + r.uniform(-.3, .3)) / n * 2 * np.pi
        z0, L, w = z + r.uniform(-.02, .025), r.uniform(*length), r.uniform(*radius)
        b = a + r.normal(0, .10)
        q = [around(a, out - w * .4, z0), around(a * .6 + b * .4, out + flare * .30, z0 - L * .35), around(b, out + flare * .75, z0 - L * .75), around(b, out + flare, z0 - L)]
        obs.append(S.tube('run', q, [w * 1.3, w, w * .80, w * 1.05], seg=10, sub=14))
        ends.append(q[-1])
    return obs, ends


def candle(M):
    body = S.tube('body', LINE, [.096, .092, .083, .075, .066, .050], seg=24, sub=40)
    skirt, _ = runs(4, 10, .500, (.08, .21), (.016, .025), .088, .038)
    belt, _ = runs(9, 8, .665, (.07, .17), (.012, .019), .080, .010)
    brim, _ = runs(15, 7, .865, (.05, .15), (.010, .015), .064, .012)
    rolls = [S.ball('roll', (*middle(z), z), (w, w * .94, h), (x, y, 0)) for z, w, h, x, y in ((.515, .110, .034, 6, -4), (.672, .094, .024, -5, 7), (.872, .077, .017, 4, 9))]
    # its back is burnt hollow, and the tip has a well with the wick in it
    o = K.fuse([body, *skirt, *belt, *brim, *rolls], .0056, 'candle')
    gutter = S.tube('gutter', [(-.046, .070, .98), (-.060, .078, .86), (-.048, .092, .74), (-.030, .104, .62)], [.036, .034, .028, .012], seg=12, sub=14)
    K.boolean(o, [gutter, S.ball('well', TIP + (.004, 0, .014), (.032, .030, .030))])
    K.remesh(o, .0056)
    K.displace(o, .005, 9, 3, 5, 'billow', stretch=(1, 1, .5))
    K.displace(o, .007, 5, 2, 8, vector=True)
    p = co(o)
    back = np.linalg.norm((p - (-.050, .085, .80)) * (1, 1, .36), axis=1)
    top = np.linalg.norm((p - TIP) * (1, 1, .9), axis=1)
    n = noise.fbm(p * (1, 1, .35), 15, 4, 31)
    # little soot in the well: what is left on the floor is seen from above, and a black well makes a pot of it
    set_attr(o, 'tp_soot', np.clip(sm(.085, .030, back) * .95 + sm(.022, .008, top) * .45 * sm(-.3, .2, n), 0, .96))
    # the runs that came last are still pale, and so is the tip, as far down as it looks out of the floor in the end: that is all that is light on it
    fresh = np.zeros(len(p))
    for a, z0, z1, w in ((-1.9, .88, .58, .020), (-1.1, .87, .70, .016), (.2, .88, .64, .017), (2.7, .87, .74, .015), (-2.6, .68, .36, .022), (-.75, .68, .42, .018), (.7, .67, .30, .018)):
        d = (np.arctan2(p[:, 1] - np.interp(p[:, 2], *np.array(LINE)[:, [2, 1]].T), p[:, 0] - np.interp(p[:, 2], *np.array(LINE)[:, [2, 0]].T)) - a + np.pi + n * .5) % (2 * np.pi) - np.pi
        fresh = np.maximum(fresh, sm(w / .08, w / .16, np.abs(d)) * sm(z1 - .03, z1 + .05, p[:, 2]) * sm(z0 + .03, z0 - .01, p[:, 2]))
    set_attr(o, 'tp_pale', np.clip(np.maximum(fresh * .75 * sm(-.45, .1, n) * sm(.42, .80, p[:, 2]), sm(.185, .090, top) * .95), 0, .95))
    g = np.linalg.norm((p - TIP - (0, 0, .012)) * np.where((p - TIP)[:, 2:] < 0, (1, 1, .55), (1, 1, 1)), axis=1)
    set_attr(o, 'tp_glow', .50 * np.exp(-(g / .050) ** 1.5))
    return mg.set_mat(o, M['wax'])


def loose(t, s, M):
    a, z = R.J(t, 'hand' + s), R.J(t, 'hand' + s, 1)
    d = z - a
    w = .0165 if s == '_L' else .0145
    o = K.fuse([S.tube('loose', [a - d * .10 - (.030 * np.sign(a[0]), 0, 0), a, a + d * .5 + (.006, .004, 0), z], [w * 1.3, w, w * .72, w * .95], seg=10, sub=22), S.ball('bead', z - (0, 0, .010), (w * 1.1, w * 1.1, w * 1.7))], .0048, 'loose' + s)
    p = co(o)
    set_attr(o, 'tp_pale', .34 * sm(a[2] - .01, a[2] - .12, p[:, 2]))
    return mg.set_mat(o, M['wax'])


def leg(t, s, m, M):
    """Cords of old wick, twisted and stiff with tallow. The foot is the drop it stands on."""
    hip, knee, ankle, ball = R.J(t, 'thigh' + s), R.J(t, 'shin' + s), R.J(t, 'foot' + s), R.J(t, 'foot' + s, 1)
    k = 1.0 if m > 0 else .90
    path = [hip + (0, 0, .04), hip * .5 + knee * .5 + (.004 * m, -.006, 0), knee, knee * .45 + ankle * .55 + (0, .008, 0), ankle]
    parts = [S.tube('core', path, [.030 * k, .0235 * k, .0245 * k, .0175 * k, .0165 * k], seg=12, sub=30)]
    for j in range(3):
        q = S.spline(np.array(path), 22)
        w = j * 2.094 + np.linspace(0, 8.5, len(q))
        parts.append(S.tube('strand', q + np.stack([np.cos(w), np.sin(w), 0 * w], 1) * (.0185 * k), [.0095] * len(q), seg=6, sub=44))
    parts += [S.ball('knee', knee + (0, -.004, 0), (.031 * k, .030 * k, .028 * k)), S.tube('foot', [ankle + (0, .018, -.014), ankle + (0, -.006, -.016), ball + (0, .006, .004)], [(.026, .020), (.033, .021), (.027, .012)], seg=12, sub=12),
              S.tube('drip', [knee + (.012 * m, -.022, -.01), knee + (.012 * m, -.030, -.055), knee + (.012 * m, -.028, -.085)], [.011, .0075, .0105], seg=8, sub=8)]
    o = K.fuse(parts, .0046, 'leg' + s)
    S.deform(o, lambda p, n: np.column_stack([p[:, 0], p[:, 1], np.maximum(p[:, 2], 0)]))
    return mg.set_mat(o, M['leg'])


def wick(M):
    o = S.tube('wick', [TIP - (0, 0, .022), TIP + (.001, 0, .006), TIP + (.006, -.003, .024)], [.0075, .0068, .0055], seg=8, sub=8)
    set_attr(o, 'tp_soot', np.ones(len(o.data.vertices)))
    return mg.set_mat(o, M['wax'])


def flame(M):
    """High and low drop, closed: it is seen from above and from every side."""
    a, h, w = TIP + (.003, -.001, .006), .115, .031
    path = [a + (0, 0, -.006), a + (0, 0, h * .22), a + (.001, 0, h * .55), a + (.002, 0, h)]
    hi = S.tube('fl', path, [w * .55, w, w * .62, w * .05], seg=14, sub=20)
    lo = S.tube('fl_lo', path, [w * .60, w * 1.08, w * .68, w * .05], seg=7, sub=7, section=[(math.cos(x), math.sin(x)) for x in np.linspace(0, 2 * np.pi, 7, endpoint=False)])
    f = (co(hi)[:, 2] - a[2]) / h
    set_attr(hi, 'tp_glow', np.interp(f, [-.1, .03, .22, .7, 1], [.35, .62, 1.0, .94, .72]))
    mg.set_mat(hi, M['flame'])
    bpy.context.view_layer.objects.active = lo
    from votary import tri
    return hi, tri(lo)


def high():
    t = bones()
    M = mats()
    P = mg.Parts()
    P.add('candle', candle(M), 3050, bone=['hips', 'spine', 'chest', 'head'], power=5, smooth=3, texel=1.15)
    for s, m in SIDES:
        P.add('loose' + s, loose(t, s, M), 90, bone='hand' + s, texel=.9)
        P.add('leg' + s, leg(t, s, m, M), 620, bone=['thigh' + s, 'shin' + s, 'foot' + s], power=7, smooth=1)
    P.add('wick', wick(M), 40, bone='head', texel=.8)
    hi, lo = flame(M)
    P.add('flame', hi, 0, low=lo, bone='flame_1', texel=1.1)
    for p in P:
        K.finish(p['high'])
    P.tag()
    R.build(t)
    mg.log('high triangles', sum(mg.util.tri_count(p['high']) for p in P), 'bones', len(t))


def bake():
    B.bake(mg.Parts.load(), ID, WORK, size=1024, ao_samples=40, ao_dist=.35, ao_mul=.5, topdown=.22)


# --- clips -----------------------------------------------------------------------------------------------------------
STANCE = dict(hips_pos=(0, 0, -.040), hips=(5, 0, 2), spine=(4, 0, 3), chest=(0, 0, -5), head=(12, 0, 12))
SPRINGS = {'flame': dict(stiffness=120, damping=10, gravity=0, inertia=.25, wind=(0, 0, 7), flutter=.05, floor=-9), 'run': dict(stiffness=60, damping=6, gravity=.5, inertia=.6, floor=-9)}
ev = lambda kind, t, **k: dict(type=kind, t=t, **k)


def clips():
    out = []

    def clip(name, sec, keys, **k):
        k.setdefault('base', STANCE)
        k.setdefault('springs', SPRINGS)
        out.append(A.Clip(name, sec, keys, **k))

    # it sags like a candle in a warm room, notices, and draws itself up again
    clip('idle', 3.2, [
        (0, {}),
        (.30, dict(hips_pos=(.012, 0, -.055), hips=(6, 5, 4), spine=(8, 0, 6), chest=(6, 3, -2), head=(24, 6, 18))),
        (.52, dict(hips_pos=(.016, 0, -.070), hips=(7, 7, 5), spine=(12, 0, 7), chest=(11, 4, 0), head=(36, 8, 22))),
        (.60, dict(hips_pos=(-.006, 0, -.022), hips=(0, -10, 0), spine=(-3, -6, -1), chest=(-6, -8, -3), head=(-4, -12, 4)), 'out'),
        (.78, dict(hips_pos=(-.010, 0, -.034), hips=(3, -14, 0), spine=(1, -8, 0), chest=(-2, -10, -4), head=(6, -16, 8)))],
        loop=True, overlap=.10, noise=.9)

    # a wader's step: the knee high, the foot set down with the point first, the tip nodding ahead of it
    clip('walk', .70, [
        (0, dict(hips_pos=(0, .01, -.055), hips=(9, -8, -2), spine=(8, 4, 0), chest=(4, 5, -3), head=(20, 0, 9))),
        (.14, dict(hips_pos=(.014, .01, -.066), hips=(11, -4, -5), spine=(10, 2, 3), chest=(8, 2, 0), head=(28, 0, 12))),
        (.34, dict(hips_pos=(.018, 0, -.028), hips=(6, 3, 2), spine=(5, -2, 2), chest=(0, -3, -4), head=(10, 0, 10))),
        (.50, dict(hips_pos=(0, .01, -.055), hips=(9, 8, 4), spine=(8, -4, 2), chest=(4, -5, -5), head=(20, 0, 13))),
        (.64, dict(hips_pos=(-.014, .01, -.066), hips=(11, 4, 7), spine=(10, -2, 0), chest=(8, -2, -7), head=(28, 0, 10))),
        (.84, dict(hips_pos=(-.018, 0, -.028), hips=(6, -3, 0), spine=(5, 2, 1), chest=(0, 3, -4), head=(10, 0, 12)))],
        loop=True, gait=dict(stride=.7, lift=.12, duty=.56, width=.9, heel=40, toe=-16), overlap=.05)

    # thrown forward like a lance, the light streams behind
    clip('run', .40, [
        (0, dict(hips_pos=(0, .03, -.075), hips=(30, -12, 0), spine=(12, 6, 0), chest=(6, 8, -2), head=(-6, 0, 6))),
        (.14, dict(hips_pos=(.008, .03, -.100), hips=(34, -6, -3), spine=(15, 3, 2), chest=(10, 4, 0), head=(0, 0, 8))),
        (.36, dict(hips_pos=(.008, .03, -.040), hips=(27, 6, 2), spine=(9, -3, 1), chest=(2, -4, -3), head=(-12, 0, 6))),
        (.50, dict(hips_pos=(0, .03, -.075), hips=(30, 12, 3), spine=(12, -6, 1), chest=(6, -8, -4), head=(-6, 0, 8))),
        (.64, dict(hips_pos=(-.008, .03, -.100), hips=(34, 6, 5), spine=(15, -3, 0), chest=(10, -4, -6), head=(0, 0, 6))),
        (.86, dict(hips_pos=(-.008, .03, -.040), hips=(27, -6, 1), spine=(9, 3, 0), chest=(2, 4, -3), head=(-12, 0, 8)))],
        loop=True, gait=dict(stride=1.5, lift=.17, duty=.30, width=.8, heel=55, toe=6), overlap=.03)

    # the scald: bent back until the wax gathers in the tip, then all of it is thrown forward
    T = 1.02
    clip('attack1', T, [
        (0, {}),
        (.10, dict(hips_pos=(0, .02, -.095), hips=(12, 6, 0), spine=(10, 4, 0), chest=(10, 4, 0), head=(20, 0, 4))),
        (.24, dict(hips_pos=(0, -.06, -.060), hips=(-17, 10, 0), spine=(-17, 6, 0), chest=(-18, 6, 0), head=(-20, 0, 2), foot_R=(-.01, -.10, 0, -14, 10)), 'out'),
        (.36, dict(hips_pos=(0, -.085, -.085), hips=(-22, 12, 0), spine=(-22, 7, 0), chest=(-24, 8, 0), head=(-32, 0, 2), foot_R=(-.01, -.10, 0, -18, 10))),
        (.385, dict(hips_pos=(0, -.03, -.090), hips=(-8, 6, 0), spine=(-16, 4, 0), chest=(-26, 4, 0), head=(-40, 0, 2), foot_L=(.01, .10, .05, 0, 0), foot_R=(-.01, -.10, 0, -26, 10)), 'in'),
        (.415, dict(hips_pos=(0, .15, -.130), hips=(36, -4, 0), spine=(26, 0, 0), chest=(20, 0, 0), head=(8, 0, 0), foot_L=(.01, .26, 0, 0, 0), foot_R=(-.01, -.10, 0, -40, 10)), 'linear'),
        (.455, dict(hips_pos=(0, .18, -.155), hips=(44, -8, 0), spine=(32, 0, 0), chest=(34, 0, 0), head=(46, 0, 0), foot_L=(.01, .26, 0, 0, 0), foot_R=(-.01, -.10, 0, -44, 10)), 'out'),
        (.56, dict(hips_pos=(0, .17, -.150), hips=(40, -6, 0), spine=(30, 0, 2), chest=(32, 0, 2), head=(52, 0, 6), foot_L=(.01, .26, 0, 0, 0), foot_R=(-.01, -.10, 0, -38, 10))),
        (.78, dict(hips_pos=(0, .07, -.090), hips=(16, 2, 2), spine=(14, 0, 3), chest=(12, 0, 0), head=(34, 0, 12), foot_L=(.01, .18, 0, 0, 0), foot_R=(-.01, -.03, .03, -12, 6))),
        (.92, dict(hips_pos=(0, .01, -.050), hips=(5, 1, 2), foot_L=(0, .05, .02, 0, 0)))],
        overlap=.012, events=[ev('sfx_cue', .02, id='enemy.taperling.windup', socket='Socket_Head'), ev('hit_start', .412), ev('sfx_cue', .412, id='enemy.taperling.attack', socket='Socket_Head'), ev('hit_end', .51), ev('cancel_window', .74, end=1)])

    clip('hit', .30, [
        (0, dict(hips_pos=(0, -.05, -.070), hips=(-14, 14, 4), spine=(-16, 8, 5), chest=(-20, 8, 4), head=(-34, 10, 14))),
        (.24, dict(hips_pos=(0, -.07, -.085), hips=(-18, 18, 6), spine=(-20, 10, 7), chest=(-22, 10, 5), head=(-24, 12, 16)), 'out'),
        (.62, dict(hips_pos=(0, -.02, -.070), hips=(12, -6, 0), spine=(10, -3, 2), chest=(10, 0, -4), head=(34, 0, 12))),
        (1, {})], overlap=.01)

    # knocked soft: the upper half hangs over and swings round
    bow = lambda x, z: dict(hips_pos=(z * .0010, x * .0006, -.105), hips=(6 + x * .16, 0, z * .22), spine=(20 + x * .3, 0, z * .5), chest=(30 + x * .3, 0, z * .6), head=(52 + x * .2, 0, z * .5))
    clip('stun', 1.4, [(0, bow(16, 0)), (.25, bow(0, 24)), (.5, bow(-14, 0)), (.75, bow(0, -24))], loop=True, overlap=.10)

    # it runs down through the floor of its own pool, and only the top looks out: a stub for the wick that the game draws. 0.35 s there, so the clip has nothing to say at its end
    low = lambda **k: {**dict(hips_pos=(0, -.005, -.742), head=(3, 0, 6), leg_ik=0, swell_hips=(.12, 0), swell_head=(.80, -.42), swell_flame_1=(-1, -1)), **k}
    clip('death', .75, [
        (0, dict(hips_pos=(0, -.03, -.06), hips=(-8, 10, 2), spine=(-10, 6, 3), chest=(-12, 6, 0), head=(-22, 0, 10))),
        (.30, dict(hips_pos=(0, -.02, -.20), hips=(4, 20, 4), spine=(14, 10, 10), chest=(18, 8, 8), head=(40, 6, 18), leg_ik=.9, swell_hips=(.14, -.10), swell_flame_1=(-.1, -.1))),
        (.68, low(hips_pos=(0, -.005, -.690), hips=(0, 26, 2), swell_flame_1=(-.5, -.5)), 'in'),
        (.90, low(hips=(0, 30, 0)), 'out')], base={})
    clip('death2', .75, [
        (0, dict(hips_pos=(0, .02, -.06), hips=(10, -10, -2), spine=(8, -6, -3), chest=(8, -6, 0), head=(20, 0, -10))),
        (.30, dict(hips_pos=(0, .01, -.19), hips=(-10, -24, -4), spine=(-16, -10, -10), chest=(-18, -8, -8), head=(-30, -6, -14), leg_ik=.9, swell_hips=(.14, -.10), swell_flame_1=(-.1, -.1))),
        (.68, low(hips_pos=(0, .005, -.700), hips=(0, -44, 0), head=(-10, 0, -12), swell_flame_1=(-.5, -.5)), 'in'),
        (.90, low(hips_pos=(0, .005, -.752), hips=(0, -50, 0), head=(-12, 0, -14), swell_head=(.95, -.46)), 'out')], base={})

    # out of a puddle: it is drawn up like a candle out of the vat, and catches at the top
    clip('spawn', .90, [
        (0, low(hips_pos=(0, 0, -.96), hips=(0, -60, 0))),
        (.34, low(hips_pos=(0, 0, -.50), hips=(3, -34, 4), spine=(6, 0, -6), chest=(6, 0, 8), head=(14, 0, 10), swell_hips=(.18, -.10), swell_head=(.2, 0))),
        (.60, dict(hips_pos=(0, 0, -.045), hips=(0, -6, -2), spine=(-4, 0, 5), chest=(-6, 0, -6), head=(-8, 0, 6), swell_hips=(-.10, .12), swell_flame_1=(-1, -1)), 'out'),
        (.70, dict(hips_pos=(0, 0, -.060), hips=(6, 0, 2), swell_hips=(.03, -.04), swell_flame_1=(-.6, -.7))),
        (.80, dict(swell_flame_1=(.5, .6)), 'out'), (.92, dict(swell_flame_1=(-.1, -.05)))], overlap=.02)
    return out


def rig():
    arm, lo = bpy.data.objects['Rig'], bpy.data.objects[ID]
    B._principled(lo.data.materials[0]).inputs['Emission Strength'].default_value = EMIT
    R.bind(lo, arm)
    R.sockets(arm, head=TIP)
    cl = A.write_all(arm, clips())
    mg.log('ground', A.ground_report(arm, lo, cl))
    X.character(arm, lo, OUT / f'{ID}.glb', cl)
    n = mg.util.tri_count(lo)
    X.events(cl, OUT / 'anim-events.json', ID, float(co(lo)[:, 2].max()), n)
    X.check(OUT / f'{ID}.glb', cl, height=1.05, max_tris=5600, events_path=OUT / 'anim-events.json')
    mg.log('bytes', (OUT / f'{ID}.glb').stat().st_size)


# --- previews --------------------------------------------------------------------------------------------------------
PHASES = dict(idle=[0, .3, .52, .6, .78], walk=[i / 5 for i in range(5)], run=[i / 5 for i in range(5)], attack1=[.1, .36, .39, .42, .6], hit=[0, .24, .5, .62, .9], stun=[i / 5 for i in range(5)], death=[0, .3, .5, .7, 1], death2=[0, .3, .5, .7, 1], spawn=[.1, .34, .6, .8, 1])


def strips(ident, out, phases, cell, view, aim):
    """Five phases to a row at the pitch of the game."""
    from votary import on_cpu
    from mathutils import Vector
    args = mg.util.args()
    want = [a for a in args if a in phases] or list(phases)
    yaw = float(next((a[4:] for a in args if a.startswith('yaw=')), 35))
    on_cpu(6)
    ms, arm, _ = V._load(out)
    p, (w, h), rows = math.radians(V.PITCH), cell, []
    for c in want:
        sc = V._scene(f'row_{c}', w * 5, h)
        V._rig_lights(sc)
        V._ground(sc)
        for i, f in enumerate(phases[c]):
            V._pose(arm, c, f)
            x = (i - 2) * view * w / h
            V._put(sc, V._snap(ms), x, yaw)
            V._label(sc, f'{c} {f:g}', Vector((x - view * .38, 0, aim)) + Vector((0, math.sin(p), math.cos(p))) * view * .42 + Vector((0, -math.cos(p), math.sin(p))) * 5, view * .05, V.PITCH)
        V._camera(sc, (0, 0, aim), ortho=view)
        rows.append(V._render(sc))
    V._save(np.concatenate(rows, 0), WORK.parent / ident / f'strip_{"_".join(want[:4])}{"" if yaw == 35 else f"_{yaw:g}"}.png')


def preview():
    from votary import on_cpu
    on_cpu()
    V.sheet(OUT / f'{ID}.glb', WORK / 'sheet.png', clips=['idle'])


def poses():
    strips(ID, OUT / f'{ID}.glb', PHASES, (300, 300), 1.7, .45)


if __name__ == '__main__':
    asked = [fn for name, fn in dict(preview=preview, poses=poses).items() if name in mg.util.args()]
    for fn in asked:                                                   # they read the finished GLB
        fn()
    if not asked:
        mg.run(dict(high=high, bake=bake, rig=rig), WORK)
