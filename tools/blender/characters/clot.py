"""Clot: what three or more Taperlings become. A heap of half-molten candles, as broad as it is high, that hauls itself along on two of them. Their wicks are dead.

node scripts/slot.mjs blender 1 --max 290 -- /opt/homebrew/bin/blender -b --factory-startup --python-exit-code 1 --python tools/blender/characters/clot.py -- high bake rig
That rebuilds the asset. `-- preview` renders the review sheet, `-- poses [clip ...]` strips at the scale of the game (both on the CPU).

It has no head, no face and no weapon. The bones `upperarm`, `forearm` and `hand` are the two bent candles in front; `lobe_*` and `head` are the ones that still stand.
Nothing on it gives light: fire is what it has lost.
"""
import math
import pathlib
import sys

sys.path[:0] = [str(d) for d in pathlib.Path(__file__).resolve().parents[:2]]
import bpy  # noqa: E402
import numpy as np  # noqa: E402

import mg  # noqa: E402
from mg import animate as A, bake as B, export as X, materials as MT, noise, preview as V, rig as R, scene as S, sculpt as K  # noqa: E402
from mg.util import co, get_attr, normals, set_attr, smooth_field, smoothstep as sm, unit  # noqa: E402

ID = 'clot'
WORK = mg.ROOT / 'artifacts/art/clot'
OUT = mg.ROOT / 'public/assets/characters/clot'
SIDES = (('_L', 1), ('_R', -1))
# the candles that still stand: path, radius at the foot and at the end, bone
STAND = dict(
    crown=([(.02, .14, .98), (.09, .17, 1.45), (.09, .09, 1.84), (.03, -.02, 2.14)], .168, .108, 'head'),
    twin=([(.10, .10, 1.05), (.28, .12, 1.52), (.35, .08, 1.90)], .118, .082, 'chest'),
    left=([(.16, .16, .98), (.46, .24, 1.34), (.66, .24, 1.60), (.80, .17, 1.80)], .152, .100, 'lobe_L'),
    right=([(-.18, .12, .92), (-.45, .14, 1.28), (-.62, .08, 1.56), (-.66, -.02, 1.86)], .165, .112, 'lobe_R'),
    back=([(.06, .26, .90), (.16, .54, 1.16), (.24, .76, 1.34), (.30, .93, 1.36)], .155, .104, 'lobe_back'),
    stub=([(-.16, -.10, .96), (-.34, -.34, 1.12), (-.41, -.52, 1.30)], .122, .092, 'chest'),              # never two side by side in front: with a fold below them they would be a face
    spare=([(.14, -.04, 1.10), (.21, -.20, 1.46), (.18, -.29, 1.80)], .110, .080, 'chest'),
    low=([(-.20, .26, .74), (-.50, .54, .88), (-.72, .70, .84)], .145, .102, 'spine'))
# and two that lie in the heap already, with nothing left to burn: path and radius
SUNK = (([(.50, -.44, .20), (.22, -.66, .50), (-.10, -.54, .88)], .160), ([(.74, .30, .34), (.52, .62, .54), (.08, .80, .58)], .150))
# the same for the two limbs: shoulder, elbow, wrist, tip
LIMB = ((.34, -.10, .98), (.70, -.40, 1.00), (.72, -.80, .17), (.72, -.94, .05))
ELBOW = (.8, .1, .6)


def bones():
    t = {}
    b = lambda name, parent, a, z: R.add_bone(t, name, parent, a, z)
    b('root', None, (0, 0, 0), (0, 0, .2))
    b('base', 'root', (0, .06, .02), (0, .06, .26))                       # the foot: it spreads and sinks, and never leans
    b('hips', 'base', (0, .06, .26), (0, .07, .56))
    b('spine', 'hips', (0, .07, .56), (0, .08, .90))
    b('chest', 'spine', (0, .08, .90), (.03, .08, 1.34))
    P = {k: np.array(v[0]) for k, v in STAND.items()}
    b('head', 'chest', P['crown'][1] - (0, 0, .11), P['crown'][-1])
    b('lobe_L', 'chest', P['left'][0] * .5 + P['left'][1] * .5, P['left'][-1])
    b('lobe_R', 'chest', P['right'][0] * .5 + P['right'][1] * .5, P['right'][-1])
    b('lobe_back', 'spine', P['back'][0] * .5 + P['back'][1] * .5, P['back'][-1])
    for s, m in SIDES:
        sh, el, wr, tip = (np.array(p) * (m, 1, 1) for p in LIMB)
        b('upperarm' + s, 'chest', sh, el)
        b('forearm' + s, 'upperarm' + s, el, wr)
        b('hand' + s, 'forearm' + s, wr, tip)
    return t


# --- material --------------------------------------------------------------------------------------------------------
def tallow():
    """Old tallow, brown and wet below. The ends of the candles (ct_end) and the last runs (ct_pale) are the light parts; their wells are burnt (ct_soot)."""
    m = MT.wax('tallow', base='#927f58', dark='#5f4e34', light='#b7a074', tint='#6a5840', edge='#c9b385', edge_amount=.55, dirt='#1d130b', dirt_amount=.9, grime='#2b1f13', grime_amount=.7, grime_z=(.0, .60),
               streaks=.5, streak_scale=8, macro=3.2, rough=.46, rough_var=.2, bump=.12)
    g = MT.G(m.node_tree)
    b = B._principled(m)
    c = b.inputs['Base Color'].links[0].from_socket
    n = g.noise(g.attr('mg_pos', 1), 9, 4, .6)
    c = g.mix(g.attr('ct_pale'), c, g.mix(g.mul(g.attr('mg_cav'), .85), '#bfab7e', '#5d4a31'))
    end = g.mix(g.step(n, .38, .66), '#d6c698', '#a99771')
    c = g.mix(g.attr('ct_end'), c, g.mix(g.mul(g.attr('mg_cav'), .5), end, '#6b5738'))
    g.put(b.inputs['Base Color'], g.mix(g.attr('ct_soot'), c, '#0c0806'))
    g.put(b.inputs['Roughness'], g.lerp(g.attr('ct_end'), b.inputs['Roughness'].links[0].from_socket, .55))
    return m


# --- high poly -------------------------------------------------------------------------------------------------------
def fall(r, p, n, length, w, spread=.16):
    """One run from the point p of the heap to somewhere below: it hugs the slope and widens where it ends."""
    d = unit(np.array([n[0], n[1], 0]) + 1e-6)
    z = max(p[2] - length, .03)
    L = p[2] - z
    q = [p - d * w * .4 + (0, 0, w * .4), p + d * (w * .35 + spread * .30 * L), p + d * (spread * .70 * L + w * .4), p + d * (spread * L + w * .5)]
    for i, f in enumerate((0, .33, .72, 1)):
        q[i] = np.array([*(q[i][:2] + r.normal(0, .012, 2)), p[2] - L * f + (w * .4 if i == 0 else 0)])
    return S.tube('run', q, [w * 1.35, w, w * .85, w * (1.25 if z > .05 else 1.9)], seg=10, sub=16)


def heap(t, M):
    r = S.rng(12)
    parts = [S.lathe('foot', [(.86, .0), (.90, .035), (.84, .09), (.76, .20), (.70, .42), (.64, .66), (.52, .92), (.34, 1.10), (.05, 1.18)], seg=56, wobble=.05, seed=3, loc=(0, .08, 0)),
             S.ball('belly', (-.05, -.04, .70), (.66, .60, .44), (0, 6, 0)), S.ball('hump', (.06, .16, 1.10), (.47, .44, .34), (-10, 0, 0)), S.ball('fold', (.20, -.24, .96), (.36, .30, .26), (14, 0, -12))]
    for i in range(9):                                                   # where the edge has crept out over the floor
        a = (i + r.uniform(-.35, .35)) / 9 * 6.283
        L = r.uniform(.66, .80)
        parts.append(S.ball('toe', (math.cos(a) * L, .08 + math.sin(a) * L, .020), (r.uniform(.18, .26), r.uniform(.17, .28), r.uniform(.05, .10)), (0, 0, math.degrees(a))))
    for path, w in SUNK:
        parts.append(S.tube('sunk', path, [w, w * 1.04, w * .92], seg=18, sub=20))
    for path, r0, r1, _ in STAND.values():
        q = np.array(path)
        parts.append(S.tube('candle', q, np.linspace(r0, r1, len(q)), seg=20, sub=26))
        d = unit(q[-1] - q[-2])
        side = unit(np.cross(d, (0, 0, 1)) + 1e-6)
        k = np.cross(side, d)
        e = S.lathe('brim', [(.02, -.05), (1.0, -.045), (1.10, 0), (1.02, .022), (.02, .02)], seg=24, wobble=.16, seed=len(parts))
        S.deform(e, lambda v, n, p=q[-1], d=d, side=side, k=k: p + np.outer(v[:, 0] * r1, side) + np.outer(v[:, 1] * r1, k) + np.outer(v[:, 2] * (1 + v[:, 0] * .5), d))
        parts.append(e)
        for i in range(11):                                               # runs that hang straight down from the candle, whichever way it leans
            f, a = 1 - r.uniform(0, .8) ** 1.6, r.uniform(0, 6.283)
            i0 = min(int(f * (len(q) - 1)), len(q) - 2)
            c = q[i0] + (q[i0 + 1] - q[i0]) * (f * (len(q) - 1) - i0)
            w = r0 + (r1 - r0) * f
            o = side * math.cos(a) + k * math.sin(a)
            if o[2] > .55:
                continue
            p = c + o * w * .94
            parts.append(fall(r, p, o, r.uniform(.12, .50), r.uniform(.019, .034), .03))
    o = K.fuse(parts, .0175, 'heap')
    p, n = co(o), normals(o)
    pick = [i for i in r.permutation(len(p)) if .46 < p[i, 2] < 1.30 and np.hypot(p[i, 0], p[i, 1] - .08) < .82 and abs(n[i, 2]) < .8]
    curtain, at = [], []
    for i in pick:                                                        # the curtain of runs, never two in one place
        if len(at) >= 34:
            break
        if at and np.min(np.linalg.norm(np.array(at) - p[i], axis=1)) < .17:
            continue
        at.append(p[i])
        curtain.append(fall(r, p[i], n[i], r.uniform(.22, .75), r.uniform(.026, .046), .28))
    o = K.fuse([o, *curtain], .0160, 'heap')
    wells = []
    for path, _, r1, _ in STAND.values():
        q = np.array(path)
        d = unit(q[-1] - q[-2])
        wells.append(S.ball('well', q[-1] + d * (r1 * 2.3 - .018), r1 * 2.3))
    K.boolean(o, wells)
    K.remesh(o, .0160)
    K.displace(o, .020, 3.5, 3, 6, vector=True)
    K.displace(o, .012, 7, 3, 9, 'billow', stretch=(1, 1, .45))
    S.deform(o, lambda p, n: np.column_stack([p[:, 0], p[:, 1], np.maximum(p[:, 2], 0)]))
    paint(o)
    return mg.set_mat(o, M)


def limb(s, m, M):
    """One of the two it walks on: a candle gone soft in the middle, and its end has spread on the floor."""
    sh, el, wr, tip = (np.array(p) * (m, 1, 1) for p in LIMB)
    k = 1.0 if m > 0 else 1.10
    r = S.rng(30 + m)
    inner = sh + (sh - el) * .45
    parts = [S.tube('limb', [inner, sh, (sh + el) / 2 + (0, 0, .07), el, el * .5 + wr * .5 + (.05 * m, .01, .02), wr], [.15 * k, .165 * k, .155 * k, .145 * k, .135 * k, .175 * k], seg=20, sub=36),
             S.ball('paw', wr + (0, -.04, -.09), (.26 * k, .27 * k, .11)), S.ball('knob', el + (.01 * m, -.01, .02), (.165 * k, .155 * k, .14 * k))]
    for i in range(7):                                                    # and runs down its shin into the floor
        a = i / 7 * 6.283 + r.uniform(-.3, .3)
        o = np.array([math.cos(a), math.sin(a), 0])
        p = el + (wr - el) * r.uniform(.05, .45) + o * .13 * k
        parts.append(fall(r, p, o, r.uniform(.35, .9), r.uniform(.026, .042), .20))
    for f, L in ((.35, .30), (.62, .44), (.85, .26), (1.0, .36)):
        for y in (-1, 1):
            p = sh + (el - sh) * f + (0, y * .13, .0)
            parts.append(fall(r, p, np.array((0, y, 0)), L * r.uniform(.7, 1.15), r.uniform(.026, .038), .03))
    for j in range(5):
        a = math.radians(-100 + j * 50 + r.uniform(-12, 12))
        parts.append(S.ball('claw', (wr[0] + math.sin(a) * .20, wr[1] - .05 - math.cos(a) * .21, .025), (r.uniform(.07, .10), r.uniform(.09, .13), .045), (0, 0, -math.degrees(a))))
    o = K.fuse(parts, .0150, 'limb' + s)
    K.displace(o, .018, 3.8, 3, 60 + m, vector=True)
    K.displace(o, .010, 7, 3, 64 + m, 'billow', stretch=(1, 1, .5))
    S.deform(o, lambda p, n: np.column_stack([p[:, 0], p[:, 1], np.maximum(p[:, 2], 0)]))
    paint(o)
    return mg.set_mat(o, M)


def paint(o):
    p, nz = co(o), normals(o)[:, 2]
    n = noise.fbm(p * (1, 1, .4), 6, 4, 31)
    end, soot = np.zeros(len(p)), np.zeros(len(p))
    for path, _, r1, _ in STAND.values():
        q = np.array(path)
        tip, d = q[-1], unit(q[-1] - q[-2])
        v = p - tip
        h = v @ d
        out = np.linalg.norm(v - np.outer(h, d), axis=1)
        end = np.maximum(end, sm(-.34, -.06, h + n * .10) * sm(r1 * 1.9, r1 * 1.4, out) * sm(-.55, -.42, h))
        soot = np.maximum(soot, sm(r1 * .44, r1 * .14, out + n * .03) * sm(-.10, -.06, h))
    set_attr(o, 'ct_end', np.clip(end * .92, 0, 1))
    set_attr(o, 'ct_soot', np.clip(soot * 1.1, 0, .97))
    line = noise.fbm(p * (1, 1, .12), 7.5, 3, 77)
    set_attr(o, 'ct_pale', np.clip(sm(.16, .34, line) * sm(.30, .75, p[:, 2]) * sm(.9, .3, np.abs(nz)) * .62, 0, 1))


def wicks(M):
    out = []
    for i, (path, _, r1, bone) in enumerate(STAND.values()):
        q = np.array(path)
        d = unit(q[-1] - q[-2])
        a = q[-1] - d * .08
        w = S.tube('wick', [a, a + d * .15, a + d * .23 + (.045 * (-1) ** i, .012, .02)], [.027, .025, .019], seg=8, sub=10)
        set_attr(w, 'ct_soot', np.ones(len(w.data.vertices)))
        out.append((bone, mg.set_mat(w, M)))
    return out


def high():
    t = bones()
    M = tallow()
    P = mg.Parts()
    P.add('heap', heap(t, M), 6300, bone='base')                          # weights: dress()
    for s, m in SIDES:
        P.add('limb' + s, limb(s, m, M), 950, bone=['upperarm' + s, 'forearm' + s, 'hand' + s], power=6, smooth=4)
    for i, (bone, w) in enumerate(wicks(M)):
        P.add(f'wick_{i}', w, 44, bone=bone, texel=.8)
    for p in P:
        K.finish(p['high'])
    P.tag()
    R.build(t)
    mg.log('high triangles', sum(mg.util.tri_count(p['high']) for p in P), 'bones', len(t))


def bake():
    B.bake(mg.Parts.load(), ID, WORK, size=1024, ao_samples=32, ao_dist=.8, ao_mul=.45, topdown=.25)


# --- weights ---------------------------------------------------------------------------------------------------------
LEVELS = dict(base=.12, hips=.44, spine=.78, chest=1.10)                  # a heap bends by its height: to its bones every part of it is equally far


def dress(arm, lo, W):
    """The heap follows its bones by height, and each standing candle, with all that hangs from it, its own."""
    t = R.table(arm)
    names = [b for b in t if t[b].get('deform', True)]
    idx = np.nonzero(get_attr(lo, 'mg_part') == 0)[0]
    p = co(lo)[idx]
    H = np.zeros((len(p), len(names)))
    z = list(LEVELS.values())
    for i, b in enumerate(LEVELS):
        H[:, names.index(b)] = np.interp(p[:, 2], z, np.eye(4)[i])
    for path, r0, _, bone in STAND.values():
        if bone not in ('head', 'lobe_L', 'lobe_R', 'lobe_back'):
            continue
        q = S.spline(np.array(path), 40)
        d = p[:, None] - q[None]
        d[..., 2] *= np.where(d[..., 2] < 0, .30, 1)                         # a run hangs far below the candle it belongs to
        d = np.linalg.norm(d, axis=2)
        w = sm(.26, .52, d.argmin(1) / 39) * sm(r0 * 1.9, r0 * 1.25, d.min(1))
        H *= (1 - w)[:, None]
        H[:, names.index(bone)] += w
    W[idx] = H
    S_ = smooth_field(lo, W, 2, .6)
    W[idx] = S_[idx]
    cut = np.sort(W, 1)[:, -4][:, None]
    W[(W < cut) | (W < .02)] = 0
    W /= W.sum(1, keepdims=True)
    for g, w in zip(lo.vertex_groups, W.T):
        g.remove([int(i) for i in idx])
        for i in idx[w[idx] > 0]:
            g.add([int(i)], float(w[i]), 'REPLACE')


# --- clips -----------------------------------------------------------------------------------------------------------
REST = {}                                                                # where the two limbs stand: (side, forward, up) of the wrist, set by rig()
ev = lambda kind, t, **k: dict(type=kind, t=t, **k)


def put(s, side=0.0, fwd=0.0, up=0.0):
    x, y, z = REST[s]
    return {'reach' + s: (x + side * (1 if s == '_L' else -1), y + fwd, z + up), 'reach_w' + s: 1}


def both(**k):
    return {**put('_L', **k), **put('_R', **k)}


def clips():
    out = []
    stance = {**both(), 'chest': (3, 0, 0)}

    def clip(name, sec, keys, **k):
        k.setdefault('base', stance)
        out.append(A.Clip(name, sec, keys, feet='fk', elbow=ELBOW, **k))

    # it runs down, slowly, and gathers itself before it has run out
    clip('idle', 3.2, [
        (0, {}),
        (.34, dict(hips=(2, 0, 3), spine=(4, 4, 3), chest=(7, 4, 4), head=(12, 0, 9), lobe_L=(-4, 0, -12), lobe_R=(6, 0, -9), lobe_back=(-8, 0, 0), swell_base=(.07, -.08), **put('_L', side=.04, fwd=.03))),
        (.52, dict(hips=(3, 0, 4), spine=(6, 6, 4), chest=(10, 6, 5), head=(18, 0, 12), lobe_L=(-5, 0, -17), lobe_R=(8, 0, -13), lobe_back=(-12, 0, 0), swell_base=(.09, -.11), **put('_L', side=.05, fwd=.04))),
        (.64, dict(hips=(-3, 0, -2), spine=(-5, -4, -2), chest=(-6, -6, -3), head=(-9, 0, -6), lobe_L=(4, 0, 8), lobe_R=(-4, 0, 8), lobe_back=(7, 0, 0), swell_base=(-.04, .06)), 'out'),
        (.80, dict(hips=(1, 0, -1), chest=(4, -3, 0), head=(4, 0, -3)))],
        loop=True, overlap=.12, lag=dict(lobe_L=.10, lobe_R=.14, lobe_back=.18), noise=.5)

    # hauls itself on: one limb is thrown ahead, bites, and the heap is dragged up over it
    S_, duty = 1.7, .42
    def paws(x):
        pose = {}
        for s, o in (('_L', 0.0), ('_R', .5)):
            q = (x + o) % 1.0
            if q < duty:
                pose.update(put(s, fwd=.11 - q * S_, up=-.02, side=.02))
            else:
                f = (q - duty) / (1 - duty)
                e = f * f * (3 - 2 * f)
                pose.update(put(s, fwd=.11 - duty * S_ * (1 - e), up=.30 * math.sin(math.pi * f) ** .8, side=.02 + .16 * math.sin(math.pi * f)))
        return pose
    half = [dict(hips=(4, 7, -3), spine=(7, 8, -4), chest=(8, 12, -6), head=(3, -6, 6), lobe_L=(0, 0, 9), lobe_R=(0, 0, 4), lobe_back=(4, 0, 0), swell_base=(-.05, .06)),
            dict(hips=(9, 3, -2), spine=(13, 3, -3), chest=(15, 4, -3), head=(20, -2, 4), lobe_L=(4, 0, -8), lobe_R=(4, 0, -7), lobe_back=(-8, 0, 0), swell_base=(.10, -.11)),
            dict(hips=(6, -2, 1), spine=(8, -3, 1), chest=(8, -4, 2), head=(14, 2, 0), lobe_L=(0, 0, -4), lobe_R=(0, 0, -3), lobe_back=(-4, 0, 0), swell_base=(.04, -.04))]
    other = [A.mirror_pose(p) for p in half]
    keys = []
    for i in range(12):
        x = i / 12
        k = x * 2 % 1 * 3
        a = half if x < .5 else other
        b = a if k < 2 else (other if x < .5 else half)
        keys.append((x, {**A.blend(a[int(k)], b[(int(k) + 1) % 3], k % 1), **paws(x)}))
    clip('walk', .66, keys, loop=True, stride=S_, overlap=.03, lag=dict(lobe_L=.05, lobe_R=.05, lobe_back=.07), base={}, events=[ev('footstep', .0, socket='Socket_Ground'), ev('footstep', .5, socket='Socket_Ground')])

    # the slump: everything is drawn up on end, hangs there, and comes down in front
    T = 2.0
    up = dict(lobe_L=(8, 0, 16), lobe_R=(8, 0, 22), lobe_back=(16, 0, 0))
    clip('attack2', T, [
        (0, {}),
        (.10, dict(hips=(5, 0, 0), spine=(8, 0, 0), chest=(12, 0, 0), head=(14, 0, 0), lobe_L=(0, 0, -14), lobe_R=(0, 0, -14), lobe_back=(-10, 0, 0), swell_base=(.16, -.20), **both(side=.10, fwd=-.02))),
        (.24, dict(hips=(-7, 0, 2), spine=(-11, 0, 2), chest=(-10, 0, 2), head=(-8, 0, 0), **up, swell_base=(-.08, .12), **both(side=.10, fwd=.06, up=.62)), 'out'),
        (.38, dict(hips=(-12, 0, 2), spine=(-17, 0, 3), chest=(-17, 0, 3), head=(-16, 0, 0), **up, swell_base=(-.13, .20), **both(side=.16, fwd=.02, up=1.30))),
        (.445, dict(hips=(-13, 0, 2), spine=(-19, 0, 3), chest=(-20, 0, 3), head=(-20, 0, 0), **up, swell_base=(-.14, .22), **both(side=.18, fwd=-.02, up=1.42))),
        (.478, dict(hips=(24, 0, 0), spine=(30, 0, 0), chest=(24, 0, 0), head=(6, 0, 0), lobe_L=(-10, 0, 10), lobe_R=(-10, 0, 10), lobe_back=(-16, 0, 0), swell_base=(.02, -.02), **both(side=.10, fwd=.62, up=.10)), 'in'),
        (.510, dict(hips=(30, 0, 0), spine=(36, 0, 0), chest=(28, 0, 0), head=(30, 0, 0), lobe_L=(-22, 0, -24), lobe_R=(-22, 0, -20), lobe_back=(-28, 0, 0), swell_base=(.26, -.26), swell_chest=(.12, -.14), **both(side=.24, fwd=.66, up=-.02)), 'out'),
        (.570, dict(hips=(27, 0, 0), spine=(33, 0, 0), chest=(25, 0, 0), head=(20, 0, 0), lobe_L=(-12, 0, -10), lobe_R=(-12, 0, -8), lobe_back=(-16, 0, 0), swell_base=(.17, -.17), swell_chest=(.06, -.08), **both(side=.20, fwd=.62, up=-.02))),
        (.690, dict(hips=(26, 0, 2), spine=(32, 0, 3), chest=(26, 0, 3), head=(26, 0, 4), lobe_L=(-14, 0, -16), lobe_R=(-14, 0, -12), lobe_back=(-18, 0, 0), swell_base=(.19, -.20), swell_chest=(.06, -.08), **both(side=.20, fwd=.60, up=-.02))),
        (.840, dict(hips=(10, 0, -1), spine=(14, 0, -2), chest=(10, 0, -2), head=(6, 0, 0), lobe_L=(0, 0, -2), lobe_R=(0, 0, 0), swell_base=(.05, -.05), **both(side=.10, fwd=.30, up=.06))),
        (.94, dict(hips=(-2, 0, 0), spine=(-3, 0, 0), chest=(-2, 0, 0), swell_base=(-.03, .04), **both(fwd=.05, up=.02)))],
        overlap=.02, lag=dict(lobe_L=.03, lobe_R=.045, lobe_back=.05), events=[
            ev('sfx_cue', .02, id='enemy.clot.windup', socket='Socket_Chest'), ev('hit_start', .475), ev('sfx_cue', .475, id='enemy.clot.attack', socket='Socket_Ground'), ev('hit_end', .55), ev('cancel_window', .80, end=1)])

    # dazed: it goes round in itself like a vat that is stirred
    turn = lambda x, z: dict(hips=(5 + x * .5, 0, z * .5), spine=(7 + x * .6, 0, z * .6), chest=(9 + x * .7, 0, z * .7), head=(14 + x, 0, z), lobe_L=(-z * .4, 0, -14 + x * .5), lobe_R=(z * .4, 0, -14 - x * .5), lobe_back=(-10 + x * .5, 0, z * .5), swell_base=(.11, -.13))
    clip('stun', 1.4, [(0, turn(9, 0)), (.25, turn(0, 11)), (.5, turn(-9, 0)), (.75, turn(0, -11))], loop=True, overlap=.10, lag=dict(lobe_L=.06, lobe_R=.09, lobe_back=.12))

    # it gives way from the middle and runs out over the floor: what is left lies flat in its own pool
    flat = dict(hips_pos=(0, 0, -.85), hips=(0, 12, 0), spine=(4, 0, 6), chest=(6, 0, 8), head=(24, 0, 30), lobe_L=(0, 0, -34), lobe_R=(0, 0, -22), lobe_back=(-30, 0, 0), swell_base=(.30, -.56), **both(side=.24, fwd=.10, up=-.30))
    clip('death', .9, [
        (0, dict(hips=(-5, 0, 2), spine=(-8, 0, 3), chest=(-8, 0, 3), head=(-12, 0, 0), lobe_L=(0, 0, 12), lobe_R=(0, 0, 12), swell_base=(-.05, .07))),
        (.22, dict(hips=(3, 4, 0), spine=(8, 0, 4), chest=(14, 0, 6), head=(22, 0, 14), lobe_L=(0, 0, -16), lobe_R=(0, 0, -12), lobe_back=(-16, 0, 0), swell_base=(.10, -.16), **both(side=.08))),
        (.62, {**flat, 'swell_base': (.26, -.46), 'hips_pos': (0, 0, -.50)}, 'in'), (.84, flat, 'out')])

    # the lumps have run together: the heap pushes up, and one after the other its candles break through
    sunk = dict(head=(50, 0, 30), lobe_L=(0, 0, -60), lobe_R=(0, 0, -50), lobe_back=(-60, 0, 0), swell_head=(-.5, -.85), swell_lobe_L=(-.5, -.9), swell_lobe_R=(-.5, -.9), swell_lobe_back=(-.5, -.9))
    clip('spawn', 1.0, [
        (0, {**flat, **sunk, 'swell_base': (.18, -.97), 'hips_pos': (0, 0, 0)}),
        (.16, {**flat, **sunk, 'swell_base': (.16, -.80), 'hips': (0, -20, 0), 'hips_pos': (0, 0, 0)}),
        (.30, {**sunk, 'hips': (0, -26, 4), 'swell_base': (.10, -.66), 'spine': (10, 0, -6), 'chest': (12, 0, -8), **both(side=.14)}, 'out'),
        (.38, {**sunk, 'hips': (2, -22, 3), 'swell_base': (.15, -.70), 'spine': (12, 0, -4), 'chest': (16, 0, -6), **both(side=.16)}),
        (.60, dict(hips=(-6, -8, -3), spine=(-10, 0, -4), chest=(-10, 0, -4), head=(6, 0, 12), swell_base=(-.12, .14), lobe_L=(0, 0, -10), lobe_R=(0, 0, -36), lobe_back=(-30, 0, 0), swell_head=(0, -.12), swell_lobe_L=(.04, -.10), swell_lobe_R=(-.2, -.6), swell_lobe_back=(-.3, -.7), **both(side=.10, up=.34)), 'out'),
        (.72, dict(hips=(7, 0, 0), spine=(11, 0, 0), chest=(14, 0, 0), head=(20, 0, 0), swell_base=(.13, -.15), lobe_L=(0, 0, -18), lobe_R=(0, 0, 4), lobe_back=(4, 0, 0), swell_lobe_R=(.04, .03), swell_lobe_back=(.02, .02), **both(side=.10, fwd=.05))),
        (.86, dict(hips=(-3, 0, 0), chest=(-3, 0, 0), head=(-6, 0, 0), swell_base=(-.04, .05), lobe_L=(0, 0, 6), lobe_R=(0, 0, 6)))],
        overlap=.02, events=[ev('sfx_cue', .0, id='wax.merge', socket='Socket_Ground')])
    return out


def rig():
    arm, lo = bpy.data.objects['Rig'], bpy.data.objects[ID]
    dress(arm, lo, R.bind(lo, arm))
    R.sockets(arm, chest=(0, -.50, 1.0), head=STAND['crown'][0][-1])
    for s, m in SIDES:
        w = R.J(R.table(arm), 'hand' + s)
        REST[s] = (w[0], -w[1], w[2])
    cl = A.write_all(arm, clips())
    mg.log('ground', A.ground_report(arm, lo, cl, warn=.12))
    X.character(arm, lo, OUT / f'{ID}.glb', cl)
    n = mg.util.tri_count(lo)
    X.events(cl, OUT / 'anim-events.json', ID, float(co(lo)[:, 2].max()), n)
    X.check(OUT / f'{ID}.glb', cl, height=2.2, max_tris=10_000, events_path=OUT / 'anim-events.json')
    mg.log('bytes', (OUT / f'{ID}.glb').stat().st_size)


# --- previews --------------------------------------------------------------------------------------------------------
PHASES = dict(idle=[0, .25, .5, .64, .8], walk=[i / 5 for i in range(5)], attack2=[.1, .40, .478, .52, .8], stun=[i / 5 for i in range(5)], death=[0, .25, .5, .7, 1], spawn=[.05, .3, .5, .64, .8])


def preview():
    from votary import on_cpu
    on_cpu()
    V.sheet(OUT / f'{ID}.glb', WORK / 'sheet.png', clips=['idle'])


def poses():
    from taperling import strips
    strips(ID, OUT / f'{ID}.glb', PHASES, (320, 320), 4.0, .9)


if __name__ == '__main__':
    asked = [fn for name, fn in dict(preview=preview, poses=poses).items() if name in mg.util.args()]
    for fn in asked:                                                   # they read the finished GLB
        fn()
    if not asked:
        mg.run(dict(high=high, bake=bake, rig=rig), WORK)
