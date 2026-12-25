"""Wax Votary: a bell of layered robes under a hearse of burning candles; the wax has run over hood, face and shoulders. Both hands cup a wax orb.

node scripts/slot.mjs blender 1 --max 240 -- /opt/homebrew/bin/blender -b --factory-startup --python-exit-code 1 --python tools/blender/characters/votary.py -- high bake rig
That rebuilds the asset; on a busy machine run the three stages as three jobs. `-- preview`, `-- poses attack1 walk yaw=-35` and `-- look` render reviews on the CPU.
"""
import json
import math
import pathlib
import sys
from types import SimpleNamespace

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import bmesh  # noqa: E402
import bpy  # noqa: E402
import numpy as np  # noqa: E402
from mathutils import Matrix, Quaternion, Vector  # noqa: E402
from mathutils.bvhtree import BVHTree  # noqa: E402
from mathutils.kdtree import KDTree  # noqa: E402

import mg  # noqa: E402
from mg import animate as A, bake as B, export as X, materials as MT, noise, preview as V, rig as R, scene as S, sculpt as K  # noqa: E402
from mg.util import co, get_attr, normals, set_attr, set_co, smooth_field, smoothstep as sm, unit  # noqa: E402

ID = 'votary'
WORK = mg.ROOT / 'artifacts/art/votary'
OUT = mg.ROOT / 'public/assets/characters/votary'
EMIT = 1.15                            # flames at rest; the game multiplies all emission by up to five during a windup
ORB_R = .115
ORB0 = np.array([0, -.44, 1.10])       # rest place of the orb
CROWN = np.array([.012, -.185, 1.725])  # the stub that has melted over the head


# --- skeleton --------------------------------------------------------------------------------------------------------
# the cassock: height, centre y, half width, half depth
PZ = np.array([.05, .30, .60, .90, 1.05, 1.20, 1.36])
PY = np.array([.075, .050, .025, .010, .000, -.030, -.090])
PX = np.array([.425, .345, .262, .190, .158, .152, .120])
PD = np.array([.420, .325, .238, .160, .128, .122, .100])
ROBE = dict(FL=34, FR=-34, SL=104, SR=-104, B=180)                       # chain -> degrees from the front, + = its left


def prof(z):
    return tuple(np.interp(z, PZ, a) for a in (PY, PX, PD))


def on_robe(z, deg, off=0.0):
    cy, rx, ry = prof(z)
    a = np.radians(np.asarray(deg, float))
    return np.stack([np.sin(a) * (rx + off), cy - np.cos(a) * (ry + off), np.broadcast_to(np.asarray(z, float), a.shape) + 0.0], -1)


def bones():
    t = R.humanoid(1.74, arm_angle=45, hunch=34, arm_len=1.08, shoulder=.1, hip=.05)
    for b in ('toe_L', 'toe_R'):
        t.pop(b)
    for k, d in ROBE.items():
        R.add_chain(t, 'robe' + k, 'hips', [on_robe(z, d) for z in (.93, .50, .06)])
    R.add_chain(t, 'rack', 'chest', [(0, .125, 1.16), (0, .215, 1.80)])
    for k, c in (('c1', RACK['apex'][0]), ('c2', RACK['l0'][0]), ('c3', RACK['r1'][0])):
        R.add_chain(t, k, 'rack_1', [np.array(c), np.array(c) + (0, 0, .12)])
    R.add_chain(t, 'flame', 'rack_1', [(0, .21, 1.62), (0, .21, 1.72)])
    R.add_chain(t, 'crown', 'head', [CROWN + (0, 0, .02), CROWN + (0, 0, .12)])
    R.add_chain(t, 'bell', 'rack_1', [BELL, BELL - (0, 0, .24)])
    R.add_chain(t, 'orb', 'chest', [ORB0, ORB0 + (0, 0, .1)])
    for s, m in (('L', 1), ('R', -1)):
        e, w = R.J(t, 'forearm_' + s), R.J(t, 'hand_' + s)
        a = e + (w - e) * .52
        R.add_chain(t, 'sleeve' + s, 'forearm_' + s, [a, a + (0, .01, -.27)])
    return t


# --- the hearse: an iron triangle for the candles of a night office, carried on the back ------------------------------
APEX, LOWL, LOWR = np.array([.012, .225, 1.985]), np.array([.325, .285, 1.50]), np.array([-.295, .265, 1.565])
BELL = LOWR + (-.02, .0, -.035)


def slope(a, f, bow):
    p = a + (APEX - a) * f
    return p + np.array([np.sign(a[0]) * bow * math.sin(math.pi * f), .012 * math.sin(math.pi * f), bow * .4 * math.sin(math.pi * f)])


# place, radius, height, lit, lean
RACK = dict(
    apex=(tuple(APEX + (0, 0, .012)), .031, .185, 1, (.006, .0)),
    l0=(tuple(LOWL + (-.012, 0, .015)), .034, .165, 1, (.020, .006)),
    l1=(tuple(slope(LOWL, .33, .03) + (0, 0, .015)), .029, .110, 1, (.012, .0)),
    l2=(tuple(slope(LOWL, .66, .03) + (0, 0, .015)), .031, .215, 1, (.004, .006)),
    r0=(tuple(LOWR + (.016, 0, .015)), .032, .090, 0, (-.022, .0)),
    r1=(tuple(slope(LOWR, .36, .018) + (0, 0, .015)), .032, .205, 1, (-.016, .004)),
    r2=(tuple(slope(LOWR, .72, .018) + (0, 0, .015)), .027, .075, 1, (.0, .0)),
)


# --- helpers ---------------------------------------------------------------------------------------------------------
def bvh(ob):
    ob.data.calc_loop_triangles()
    return BVHTree.FromPolygons([v.co for v in ob.data.vertices], [tuple(t.vertices) for t in ob.data.loop_triangles])


def flows(tree, starts, length, seed, wander=.35, step=.011, radius=(.010, .020)):
    """Wax running down a surface: [(points, radii)]. A flow that comes to a hem hangs from it as a drip."""
    r = S.rng(seed)
    out = []
    for i, p in enumerate(np.asarray(starts, float)):
        h = tree.find_nearest(Vector(p))
        if h[0] is None:
            continue
        L, w = r.uniform(*length), r.uniform(*radius)
        q, n, pts, run = np.array(h[0]), np.array(h[1]), [], 0.0
        drift = r.normal(0, 1, 3)
        hang = False
        while run < L:
            pts.append(q.copy())
            drift = drift * .86 + r.normal(0, .5, 3)
            g = np.array([0, 0, -1.0]) - n * -n[2]
            g = g / max(np.linalg.norm(g), .25) + (drift - n * (drift @ n)) * wander * .5
            c = q + unit(g) * step
            h = tree.find_nearest(Vector(c))
            m = np.array(h[1])
            if m[2] < -.55 or (np.linalg.norm(np.array(h[0]) - c) > step * .9 and run > .02):    # over the edge
                hang = True
                break
            q, n = np.array(h[0]), m
            run += step
        if len(pts) < 3:
            continue
        k = len(pts)
        rad = w * np.interp(np.linspace(0, 1, k), [0, .25, .8, 1], [1.35, 1, .8, 1.0])
        if hang:
            d = r.uniform(.03, .10) * (w / .015)
            m = max(3, int(d / step))
            e = np.array(pts[-1])
            pts += [e + (0, 0, -d * j / m) for j in range(1, m + 1)]
            rad = np.concatenate([rad, w * np.interp(np.linspace(0, 1, m), [0, .7, 1], [.95, .62, .82])])
        else:
            rad[-3:] *= (1.15, 1.35, 1.2)
        out.append((np.array(pts), rad, k if hang else None))
    return out


def spill(r, n, count, z, lo, hi):
    """Starting places in clusters: wax comes down where it has come down before. (heights, degrees)"""
    c = np.linspace(lo, hi, n, endpoint=False) + r.uniform(.1, .9, n) * (hi - lo) / n
    k = [r.integers(*count) for _ in c]
    a = np.concatenate([d + (np.arange(m) - (m - 1) / 2) * r.uniform(4.5, 7) + r.normal(0, 1, m) for d, m in zip(c, k)])
    return np.concatenate([z[0] + (z[1] - z[0]) * r.random() + r.normal(0, .012, m) for m in k]), a


def hanging(fl, name='hang'):
    """Tubes for the ends of flows that hang free: fuse them into the cloth before the wax is laid on."""
    ob = []
    for i, (p, r, k) in enumerate(fl):
        if k is not None:
            a = max(0, k - 3)
            ob.append(S.tube(f'{name}{i}', p[a:], np.maximum(r[a:] * .8, .0072), seg=8, sub=max(6, len(p) - a)))
    return ob


def around(a):
    """Angles as points of a circle: noise of them closes round a body."""
    return np.stack([np.cos(a), np.sin(a), a * 0], 1)


def runs(p, a, freq, seed, bend=.05):
    """Runs of wax side by side round a body: 0 between two of them .. 1 on the crest. They wander a little on the way down."""
    a = a + bend * noise.fbm(p, 7, 2, seed + 40)
    return np.clip(.5 + 1.25 * noise.fbm(around(a), freq, 2, seed), 0, 1)


def pour(ob, a, s, layers):
    """Sheets of wax that came down one over the other: (thickness, mask, age). a = angle, s = metres from the source, per vertex.

    layer = (end, vary, reach, freq, thick, age, seed): the sheet ends about `end` metres down, crests run `reach` further and the lip is swollen."""
    p = co(ob)
    H, M, AGE = np.zeros(len(p)), np.zeros(len(p)), np.zeros(len(p))
    for end, vary, reach, freq, thick, age, seed in layers:
        r = runs(p, a, freq, seed)
        t = end + vary * noise.fbm(around(a), 2.2, 3, seed + 3) + reach * r ** 2 - s                       # metres to the lip, > 0 = under wax
        crest = np.sqrt(np.clip(1 - (1 - r) ** 2, 0, 1))
        h = thick * (.18 + .82 * crest) + thick * .8 * np.exp(-((t - .014) / .013) ** 2) * (.3 + .7 * crest)
        H += h * np.sqrt(sm(-.002, .012, t))
        M = np.maximum(M, sm(-.003, .005, t))
        AGE = np.where(t > 0, age, AGE)
    return H, M, AGE


def soaked(ob, a, up, layer):
    """A hem that has stood in wax: (thickness, mask, age). up = metres above the hem; layer = (height, vary, reach, freq, thick, seed), crests climb `reach` further."""
    p = co(ob)
    height, vary, reach, freq, thick, seed = layer
    r = runs(p, a, freq, seed, .08)
    t = height + vary * noise.fbm(around(a), 2.6, 4, seed + 3) + reach * r ** 4 - up
    crest = np.sqrt(np.clip(1 - (1 - r) ** 2, 0, 1))
    h = thick * (.30 + .70 * crest) * np.sqrt(sm(-.004, .11, t)) + thick * .7 * np.exp(-((up - .012) / .022) ** 2)
    return h * (t > -.004), sm(-.006, .012, t), sm(.10, .0, t) * .9


def fold_lines(ob, reach=.05):
    """vt_fold: the crests of the big folds, where cloth is worn pale."""
    set_attr(ob, 'vt_fold', sm(.06, .50, K.curvature(ob, reach)) * np.clip(.75 + .9 * noise.fbm(co(ob), 6, 3, 77), .25, 1))


def lay_wax(ob, fl, cap=None, cap_h=.010, soft=2, gain=.55, sheet=None):
    """Raise flows and a poured sheet (cap = 0..1 per vertex, or `sheet` from pour / soaked) out of the surface; writes vt_wax (mask), vt_wh (thickness), vt_age."""
    p, n = co(ob), normals(ob)
    h, m = np.zeros(len(p)), np.zeros(len(p))
    wob = 1 + .28 * noise.fbm(p, 22, 2, 91)
    for q, r, _ in fl:
        lo, hi = q.min(0) - r.max() * 1.5, q.max(0) + r.max() * 1.5
        i = np.nonzero(((p > lo) & (p < hi)).all(1))[0]
        if not len(i):
            continue
        d = np.linalg.norm(p[i][:, None] - q[None], axis=2) / (r[None] * wob[i][:, None])
        j = d.argmin(1)
        t = d[np.arange(len(i)), j]
        h[i] = np.maximum(h[i], r[j] * gain * np.sqrt(np.clip(1 - t * t, 0, 1)))
        m[i] = np.maximum(m[i], sm(1.12, .92, t))
    if cap is not None:
        c = np.clip(cap, 0, 1)
        h = np.maximum(h * (1 + .3 * c), cap_h * np.minimum(1, c * 2.2) ** .5 * (c > .02) + h * .75 * c)
        m = np.maximum(m, sm(.05, .3, c))
    if sheet is not None:
        set_attr(ob, 'vt_age', np.where(h > sheet[0], .35, sheet[2]))
        h, m = np.maximum(h, sheet[0]) + .45 * np.minimum(h, sheet[0]), np.maximum(m, sheet[1])
    h = smooth_field(ob, h, soft, .6)
    set_co(ob, p + n * h[:, None])
    set_attr(ob, 'vt_soak', np.clip(smooth_field(ob, m, 9, .8) * 2.2, 0, 1))      # grease darkens the cloth round the wax
    set_attr(ob, 'vt_wax', np.clip(m, 0, 1))
    set_attr(ob, 'vt_wh', np.clip(h / (.013 if sheet is None else .020), 0, 1))
    return m


def glow_near(ob, at, reach=.05, k=.30):
    """Candle light inside the wax: strongest under the wick."""
    p = co(ob)
    g = np.zeros(len(p))
    for q in at:
        d = p - np.asarray(q)
        d[:, 2] *= np.where(d[:, 2] < 0, .62, 1.0)
        g = np.maximum(g, k * np.exp(-(np.linalg.norm(d, axis=1) / reach) ** 1.6))
    old = get_attr(ob, 'vt_glow') if 'vt_glow' in ob.data.attributes else 0
    set_attr(ob, 'vt_glow', np.maximum(old, g))


def char_near(ob, at, reach=.16, base=.0):
    """vt_char: soot, thick round the wicks and thinner over the rest."""
    p = co(ob)
    d = np.min([np.linalg.norm((p - q) * (1, 1, .8), axis=1) for q in at], 0)
    n = noise.fbm(p * (1, 1, .45), 13, 4, 61)
    set_attr(ob, 'vt_char', np.clip((base + .75 * np.exp(-(d / reach) ** 2)) * sm(-.16, .22, n) * 1.15, 0, 1))


def tri(ob):
    """B.bake wants triangles from hand-made lows."""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    for f in bm.faces:
        f.smooth = True
    bm.to_mesh(ob.data)
    bm.free()
    return ob


def one_sided(high, tris, axis, keep=.045):
    """Low mesh of a hanging sheet without the inside that nobody sees; `axis(z)` is the middle line it hangs around."""
    lo = B.make_low(high, tris, keep_loose=True)
    p, n = co(lo), normals(lo)
    bm = bmesh.new()
    bm.from_mesh(lo.data)
    bm.verts.ensure_lookup_table()
    c = np.array([axis(z) for z in p[:, 2]])
    side = np.einsum('ij,ij->i', unit((p - c) * (1, 1, 0)), n)
    inner = side < -.25
    # the outer sheet lies `thick` away everywhere: a rim vertex is one whose normal points along the sheet
    edge = np.nonzero(np.abs(side) < .45)[0]
    ke = KDTree(max(1, len(edge)))
    for i in edge:
        ke.insert(p[i], int(i))
    ke.balance()
    dead = [f for f in bm.faces if all(inner[v.index] for v in f.verts) and min(ke.find(v.co)[2] or 0 for v in f.verts) > keep]
    n0 = len(bm.faces)
    bmesh.ops.delete(bm, geom=dead, context='FACES')
    bm.to_mesh(lo.data)
    mg.log(f'{high.name}: {n0} -> {len(bm.faces)} faces, inside removed')
    bm.free()
    return lo


# --- materials -------------------------------------------------------------------------------------------------------
def with_layers(m, wax=True, glow=False, soot=False, ridge=None):
    """Worn folds (vt_fold), wax (vt_wax, vt_wh, vt_age, vt_char) and candle light (vt_glow) on top of any smart material."""
    g = MT.G(m.node_tree)
    b = B._principled(m)
    P = g.attr('mg_pos', 1)
    z = g.node('ShaderNodeSeparateXYZ', [P], out=2)
    if wax:
        a, h = g.attr('vt_wax'), g.attr('vt_wh')
        n, f = g.noise(P, 11, 4, .6), g.noise(P, 34, 3, .6)
        c = g.mix(g.step(g.add(h, g.mul(g.sub(f, .5), .4)), .10, .62), '#4a3218', '#937e54')          # thin wax lets the cloth through, thick wax is pale
        c = g.mix(g.mul(g.step(g.add(h, g.mul(g.sub(n, .5), .8)), .50, .95), .85), c, '#c6b78f')
        c = g.mix(g.mul(g.step(g.noise(P, 5, 3), .5, .7), .4), c, '#7a5a34')
        c = g.mix(g.mul(g.attr('vt_age'), .55), c, '#6a4a26')                                          # old wax has gone the colour of tallow
        c = g.mix(g.mul(g.attr('mg_cav'), .75), c, '#33220f')
        c = g.mix(g.mul(g.step(g.attr('mg_edge'), .12, .6), .6), c, '#ddd0ac')
        c = g.mix(g.attr('vt_char'), c, '#17100a')
        c = g.mix(g.mul(g.step(g.add(z, g.mul(g.sub(n, .5), .5)), .30, .02), .45), c, '#57462f')      # trodden and dirty near the floor
        old = b.inputs['Base Color'].links[0].from_socket
        if ridge:
            old = g.mix(g.mul(g.attr('vt_fold'), g.sub(1.0, g.mul(g.step(z, .30, .02), .4))), old, ridge)
        old = g.mix(g.mul(g.attr('vt_soak'), .75), old, '#0f0b08')
        g.put(b.inputs['Base Color'], g.mix(a, old, c))
        g.put(b.inputs['Roughness'], g.lerp(a, b.inputs['Roughness'].links[0].from_socket, g.add(.36, g.mul(f, .16))))
        if b.inputs['Normal'].links:
            nb = b.inputs['Normal'].links[0].from_node
            g.put(nb.inputs['Strength'], g.mul(nb.inputs['Strength'].default_value, g.sub(1.0, g.mul(a, .85))))
    if soot:
        old = b.inputs['Base Color'].links[0].from_socket
        g.put(b.inputs['Base Color'], g.mix(g.attr('vt_soot'), old, '#120a06'))
    if glow:
        a = g.attr('vt_glow')
        c = g.mix(g.step(a, 0, .35), '#000000', '#7c3a12')
        c = g.mix(g.step(a, .3, .75), c, '#ff9a3e')
        g.put(b.inputs['Emission Color'], g.mix(g.step(a, .7, 1), c, '#ffd596'))
        b.inputs['Emission Strength'].default_value = EMIT
    return m


def mats():
    # Only wax, bone and the oxblood stole have a value of their own; three nearly equal blacks keep the robe one shape.
    robe = dict(base='#2b2622', dark='#181513', light='#473d35', tint='#38241e', tint_amount=.4, edge='#6a5c4c', edge_amount=.45, dirt='#0b0908', grime='#3d3227', grime_z=(.0, .42), grime_amount=.75)
    wax = dict(base='#a39168', dark='#6a5535', light='#c8b88f', tint='#7a5a34', edge='#e2d6b2', edge_amount=.55, dirt='#33230f', dirt_amount=.85, grime_amount=0, streaks=.35)
    return dict(
        robe=with_layers(MT.wool('robe', **robe), ridge='#54483c'),
        coat=with_layers(MT.wool('coat', **{**robe, 'base': '#28221e', 'light': '#443830', 'tint': '#3f221c', 'edge': '#96806a', 'edge_amount': .85, 'edge_lo': .25, 'edge_hi': .65}), ridge='#615142'),
        cowl=with_layers(MT.wool('cowl', **{**robe, 'base': '#332c26', 'dark': '#1c1815', 'light': '#4a4037', 'edge': '#7a6a59', 'grime_amount': 0}), glow=True, ridge='#5b4e41'),
        sleeve=with_layers(MT.wool('sleeve', **{**robe, 'base': '#2f2823', 'light': '#453b33', 'grime_amount': 0})),
        stole=with_layers(MT.linen('stole', base='#6c2e27', dark='#411b17', light='#8a4438', edge='#b98a68', edge_amount=.6, tint='#523a2e', tint_amount=.35, dirt='#1d0f0c', grime='#3a2a20', grime_z=(.2, .62), grime_amount=.5)),
        wax=with_layers(MT.wax('wax', **wax), wax=False, glow=True),
        face=with_layers(MT.wax('face', **{**wax, 'base': '#ad9b72', 'light': '#d0c198'}), wax=False, glow=True, soot=True),
        orb=with_layers(MT.wax('orb', **{**wax, 'base': '#8f7a50', 'dark': '#523d22', 'light': '#bba878'}), wax=False, glow=True),
        skin=with_layers(MT.dead_skin('skin', base='#7d735c', dark='#4a4034', light='#a0957a', edge='#c0b492', edge_amount=.55, tint='#59382c', dirt='#1c1410', grime_amount=0)),
        iron=MT.rusted_iron('iron', detail=2.2, grime_amount=0, base='#43302a', dark='#241f1f', light='#6a4030', edge='#8d8378', edge_amount=.75, metal=.35),
        bell=MT.bronze('bell', detail=3, grime_amount=0, patina_amount=.45, metal=.6),
        flame=with_layers(MT.smart('flame', None, base='#5a3a20', dark='#2a1a10', light='#8a5a30', rough=.8, dirt_amount=0, edge_amount=0, grime_amount=0, streaks=0, bump=0), wax=False, glow=True),
    )


# --- high poly -------------------------------------------------------------------------------------------------------
def ring(c, rx, ry, deg=None, dz=(0, 0, 0)):
    """Points round a centre; deg from the front (-Y), + = its left (+X). dz = lift at front, sides, back."""
    a = np.radians(np.linspace(0, 360, 20, endpoint=False) if deg is None else np.asarray(deg, float))
    k = np.cos(a)
    z = np.where(k > 0, dz[1] + (dz[0] - dz[1]) * k ** 2, dz[1] + (dz[2] - dz[1]) * k ** 2)
    return np.stack([c[0] + np.sin(a) * rx, c[1] - np.cos(a) * ry, c[2] + z], 1)


def cassock(M):
    zs = (1.36, 1.20, 1.05, .90, .60, .30, .035)
    c = S.cloth('cassock', [on_robe(z, np.linspace(0, 360, 28, endpoint=False), .0) for z in zs], closed=True, res=(220, 120), folds=9, fold_amp=.036, fold_top=.05, torn=.055, rips=6, thick=.02, seed=4)
    z = np.array([1.35, 1.2, 1.05, .9, .6, .3, .10])
    cy, rx, ry = prof(z)
    core = S.tube('core', np.stack([z * 0, cy, z], 1), np.stack([rx - .034, ry - .034], 1), seg=40, sub=40)
    K.boolean(core, [S.ball('hollow', (0, .068, .02), (.315, .310, .30))])     # hollow underneath: no big flat triangles that every swing of the hem pulls apart
    o = K.fuse([c, core], .0115, 'cassock', smooth_it=1)
    T = bvh(o)
    # the hem has stood in wax: one uneven border, a few long runs come down into it from the hands and the belt
    r = S.rng(7)
    long = [on_robe(z, d, .02) for d, z in ((-37, .52), (-9, .66), (4, .44), (31, .60), (78, .42), (150, .40), (-128, .46), (-80, .38))]
    front = [on_robe(z, d, .02) for z, d in zip(*spill(r, 1, (3, 4), (.86, .96), -16, 22))]
    fl = flows(T, long, (.40, .62), 11, radius=(.012, .019), wander=.22) + flows(T, front, (.22, .50), 12, radius=(.009, .015), wander=.2)
    o = K.fuse([o, *hanging(fl)], .0115, 'cassock', smooth_it=0)
    K.displace(o, .006, 8, 4, 5, 'ridged', stretch=(1, 1, .45))
    K.displace(o, .016, 3, 3, 6, vector=True, mask=lambda P, N: sm(1.1, .5, P[:, 2]))
    p = co(o)
    a = np.arctan2(p[:, 0], -(p[:, 1] - prof(p[:, 2])[0]))
    fold_lines(o)
    out = np.linalg.norm((p - np.stack([p[:, 0] * 0, prof(p[:, 2])[0], p[:, 2]], 1))[:, :2], axis=1) > .33
    h, m, age = soaked(o, a, p[:, 2] - .01, (.128, .09, .20, 4.6, .013, 3))
    lay_wax(o, fl, sheet=(h * out, m * out, age))
    K.displace(o, .004, 26, 2, 8, 'billow', mask=m * out)
    S.deform(o, lambda P, N: np.column_stack([P[:, :2], np.maximum(P[:, 2], .004)]))
    return mg.set_mat(o, M['robe'])


def coat(M):
    zs, off = (1.22, 1.08, .92, .66, .40, .20), (.022, .030, .034, .040, .050, .058)
    cv = []
    for i, (z, o) in enumerate(zip(zs, off)):
        g = (30, 34, 38, 44, 52, 60)[i]                                   # the front opens towards the hem
        d = np.linspace(g, 360 - g, 25)
        q = on_robe(z, d, o)
        q[:, 2] -= (.10 * i / 5) * np.exp(-((d - 180) / 60) ** 2) - .03 * i / 5 * np.sin(np.radians(d * 3))
        cv.append(q)
    c = S.cloth('coat', cv, res=(210, 110), folds=11, fold_amp=.040, fold_top=.12, torn=.24, rips=7, holes=5, thick=.021, seed=17)
    K.remesh(c, .0105)
    T = bvh(c)
    r = S.rng(23)
    st = [on_robe(z, d, .06) for z, d in zip(*spill(r, 4, (2, 4), (.98, 1.12), 62, 298))] + [on_robe(z, d, .06) for d, z in ((57, .60), (112, .74), (168, .66), (205, .80), (262, .62), (301, .70))]
    fl = flows(T, st, (.28, .60), 24, radius=(.009, .017), wander=.16)
    c = K.fuse([c, *hanging(fl, 'hc')], .0105, 'coat', smooth_it=0)
    K.displace(c, .006, 9, 4, 18, 'ridged', stretch=(1, 1, .4))
    K.displace(c, .016, 3.2, 3, 19, vector=True, mask=lambda P, N: sm(1.1, .6, P[:, 2]))
    fold_lines(c)
    # the torn hem of the coat is soaked as well, so that the two borders read as one
    p = co(c)
    a = np.arctan2(p[:, 0], -(p[:, 1] - prof(p[:, 2])[0]))
    k = ((a + math.pi) / (2 * math.pi) * 72).astype(int) % 72
    low = np.array([p[(k == i) & (p[:, 2] < .5), 2].min() if ((k == i) & (p[:, 2] < .5)).any() else .2 for i in range(72)])
    for _ in range(3):
        low = (np.roll(low, 1) + low * 2 + np.roll(low, -1)) / 4
    up = p[:, 2] - low[k]
    lay_wax(c, fl, sheet=soaked(c, a, up, (.078, .08, .20, 4.6, .012, 21)))
    return mg.set_mat(c, M['coat'])


def mantle(M):
    cv = [ring((0, -.135, 1.475), .078, .080, dz=(-.03, 0, .02)), ring((0, -.105, 1.440), .150, .118, dz=(-.03, .0, .01)), ring((0, -.075, 1.365), .238, .168, dz=(-.03, .005, .0)),
          ring((0, -.050, 1.265), .338, .228, dz=(-.02, .0, -.02)), ring((0, -.035, 1.135), .388, .262, dz=(.05, .0, -.12))]
    c = S.cloth('mantle', cv, closed=True, res=(200, 70), folds=9, fold_amp=.026, fold_top=.06, torn=.20, rips=5, thick=.021, seed=31)
    plug = S.tube('plug', [(0, -.135, 1.47), (0, -.105, 1.43), (0, -.075, 1.355), (0, -.05, 1.27), (0, -.035, 1.20)], [(.065, .067), (.13, .10), (.215, .147), (.28, .19), (.28, .19)], seg=36, sub=24)
    o = K.fuse([c, plug], .0095, 'mantle', smooth_it=1)
    T = bvh(o)
    r = S.rng(37)
    st = []
    for d in np.linspace(-170, 170, 15) + r.uniform(-9, 9, 15):              # single runs that get past the sheets
        q = ring((0, -.09, 1.405), .19, .145, [d])[0]
        st.append(q)
    fl = flows(T, st, (.16, .36), 38, radius=(.012, .021), wander=.22)
    o = K.fuse([o, *hanging(fl, 'hm')], .0095, 'mantle', smooth_it=0)
    K.displace(o, .005, 10, 4, 33, 'ridged', stretch=(1, 1, .5))
    K.displace(o, .011, 4, 3, 34, vector=True, mask=lambda P, N: sm(1.42, 1.25, P[:, 2]))
    p = co(o)
    a = np.arctan2(p[:, 0], -(p[:, 1] + .08))
    fold_lines(o, .04)
    down = np.interp(p[:, 2], [1.135, 1.265, 1.365, 1.44, 1.475], [.48, .33, .19, .08, 0]) - .03 * np.sin(a) + .03 * np.cos(a)      # the sheets come lower behind and on its left
    lay_wax(o, fl, soft=1, sheet=pour(o, a, down, [(.18, .10, .17, 3.0, .008, .9, 12), (.10, .07, .19, 3.9, .016, .15, 14)]))
    char_near(o, [*STUBS_TOP, np.array((0, .06, 1.46))], .15, .22)
    glow_near(o, [np.array(q) for q in STUBS_TOP], .045, .14)
    return mg.set_mat(o, M['cowl'])


STUBS = (((.185, .015, 1.40), .028, .085, 1), ((.245, -.045, 1.362), .024, .050, 0), ((-.205, .010, 1.395), .026, .055, 0))
STUBS_TOP = [np.array(c) + (0, 0, h) for c, r, h, lit in STUBS if lit]


def hood(M):
    c = np.array([0, -.200, 1.575])
    ob = [S.ball('h0', c, (.122, .142, .150)), S.ball('h1', c + (0, .05, .035), (.108, .105, .115)), S.tube('nape', [c + (0, .06, .02), (0, -.10, 1.47), (0, -.075, 1.42)], [.115, .112, .13], seg=24, sub=10),
          S.tube('tail', [c + (.0, .09, .10), c + (.02, .165, .075), c + (.03, .19, .01)], [.055, .036, .018], seg=14, sub=14)]
    rim = [(.008, -.360, 1.738), (.060, -.342, 1.703), (.112, -.330, 1.618), (.112, -.318, 1.530), (.078, -.296, 1.452), (.0, -.282, 1.420), (-.074, -.296, 1.446), (-.115, -.318, 1.524), (-.110, -.330, 1.612), (-.056, -.345, 1.694)]
    ob.append(S.tube('rim', rim, [.020, .023, .023, .020, .019, .021, .020, .021, .024, .022], seg=12, sub=60, closed=True))
    ob.append(S.tube('brow', [c + (0, -.06, .105), c + (0, -.13, .125), (.006, -.352, 1.728)], [(.095, .055), (.086, .045), (.048, .026)], seg=16, sub=14))
    o = K.fuse(ob, .0072, 'hood', smooth_it=3)
    K.boolean(o, [S.ball('cut', (0, -.375, 1.565), (.088, .150, .122))])
    K.remesh(o, .0072)
    T = bvh(o)
    r = S.rng(41)
    st = [CROWN + (math.cos(a) * .045, math.sin(a) * .05, -.02) for a in np.linspace(0, 6.28, 17, endpoint=False) + r.uniform(-.17, .17, 17)]
    fl = flows(T, st, (.13, .36), 43, radius=(.009, .019), wander=.22)
    o = K.fuse([o, *hanging(fl, 'hh')], .0072, 'hood', smooth_it=0)
    K.displace(o, .011, 8, 4, 42, 'ridged', stretch=(1, .6, 1))
    K.displace(o, .008, 5, 2, 44, vector=True)
    p = co(o)
    a = np.arctan2(p[:, 0], -(p[:, 1] - CROWN[1]))
    d = np.stack([np.cos(a), np.sin(a), a * 0], 1)
    far = np.linalg.norm((p - CROWN) * (1, 1, .75), axis=1)
    lay_wax(o, fl, sm(.012, -.010, far - .088 - .11 * noise.fbm(d, 2.6, 4, 17)) * (p[:, 2] > 1.60), .013)
    glow_near(o, [CROWN + (0, 0, .07)], .06, .18)
    return mg.set_mat(o, M['cowl'])


def face(M):
    """A singing mouth and one eye are the only openings left in the wax."""
    c = np.array([0, -.268, 1.574])
    sk = S.skull('sk', c, .248, pitch=2, jaw=False, seed=5)
    ob = [sk, S.tube('jaw', [c + (.060, -.01, -.05), c + (.054, -.052, -.130), c + (0, -.092, -.178), c + (-.052, -.052, -.133), c + (-.060, -.01, -.052)], [.017, .019, .022, .019, .017], seg=10, sub=24)]
    for m in (-1, 1):
        ob.append(S.tube('cheek', [c + (.056 * m, -.055, -.04), c + (.055 * m, -.052, -.10), c + (.048 * m, -.06, -.165)], [(.014, .022), (.011, .024), (.013, .02)], seg=8, sub=12))
    ob.append(S.ball('gorge', c + (0, .0, -.10), (.055, .045, .08)))
    o = K.fuse(ob, .0048, 'face')
    K.smooth(o, 2)
    r = S.rng(51)
    ob = [o]
    T = bvh(o)
    # rivers from under the brim: its left eye is gone, the rest hangs from the chin as a beard
    lanes = [(-.074, 1.70, 1.27, .016), (-.058, 1.535, 1.33, .013), (-.036, 1.44, 1.19, .017), (-.012, 1.425, 1.30, .012), (.010, 1.70, 1.60, .013), (.030, 1.70, 1.24, .020), (.050, 1.70, 1.16, .021), (.068, 1.70, 1.28, .016), (.083, 1.68, 1.38, .013)]
    for i, (x, top, end, w) in enumerate(lanes):
        q = []
        for z in np.arange(top, max(end, 1.412), -.023):
            xx = x * (1 + .10 * math.sin(z * 40 + i)) * float(np.interp(z, [1.41, 1.47], [.70, 1]))
            h = T.ray_cast(Vector((xx, -.7, z)), Vector((0, 1, 0)), .55)
            q.append((xx, min(h[0][1] if h[0] else (q[-1][1] if q else -.335), -.28) + w * .15, z))
        q = [q[0]] + [tuple(np.mean([q[j - 1], q[j], q[j + 1]], 0)) for j in range(1, len(q) - 1)] + [q[-1]]
        b = np.array(q[-1])
        k = b[2] - end
        if k > .03:
            q += [tuple(b + (r.normal(0, .004), .010 + .02 * k, -k * .4)), tuple(b + (r.normal(0, .006), .02 + .05 * k, -k * .8)), tuple(b + (r.normal(0, .006), .03 + .07 * k, -k))]
        n = len(q)
        ob.append(S.tube(f'lane{i}', q, w * np.interp(np.linspace(0, 1, n), [0, .3, .7, .9, 1], [1.2, .95, 1.1, .66, .5]), seg=10, sub=40))
    ob.append(S.ball('lid', c + (.034, -.084, -.004), (.032, .022, .032)))
    ob.append(S.tube('brow', [c + (-.078, -.062, .022), c + (-.040, -.096, .030), c + (.0, -.098, .018)], [.012, .016, .013], seg=8, sub=12))
    o = K.fuse(ob, .0048, 'face')
    mouth, eye = c + (-.002, -.098, -.118), c + (-.036, -.090, -.010)
    K.boolean(o, [S.ball('mouth', mouth, (.031, .058, .042)), S.ball('eye', eye, (.0215, .040, .0185), (0, 12, 0))])
    o = K.fuse([o, S.tube('string', [mouth + (.010, -.004, .046), mouth + (.013, -.008, .0), mouth + (.010, -.002, -.046)], [.0065, .0042, .0065], seg=6, sub=10)], .0048, 'face')
    K.displace(o, .0045, 13, 3, 52)
    K.displace(o, .006, 6, 2, 53, vector=True)
    p = co(o)
    dm, de = np.linalg.norm((p - mouth) / (.034, .062, .045), axis=1), np.linalg.norm((p - eye) / (.024, .044, .021), axis=1)
    deep = p[:, 1] > c[1] - .088
    set_attr(o, 'vt_soot', np.clip(sm(1.08, .80, np.minimum(dm, de)), 0, 1))
    set_attr(o, 'vt_glow', .40 * sm(1.05, .7, dm) * deep * sm(.03, -.03, p[:, 2] - mouth[2]))
    return mg.set_mat(o, M['face'])


def sleeve(t, s, m, M):
    J = lambda b, f=0.0: R.J(t, b + '_' + s, f)
    sh, el, wr = J('upperarm'), J('forearm'), J('hand')
    d = unit(wr - el)
    up = np.array([0, -1.0, 0])
    tube = S.tube('sl', [sh * .74 + el * .26 + (0, 0, -.012), sh * .45 + el * .55, el, el + (wr - el) * .5, el + (wr - el) * .84], [.036, .056, .074, .070, .090], seg=22, sub=26, up=up)
    # the bag hangs from the forearm: two walls that meet at the bottom
    a = [el + (wr - el) * f for f in (-.02, .25, .55, .84)]
    drop = (.05, .17, .275, .30)
    walls = []
    for w in (-1, 1):
        cv = []
        for g in (0, .4, .75, 1.0):
            cv.append([q + (0, w * (.066 * (1 - g) + .006 + .02 * math.sin(3 * g)), -.01 - (h if w > 0 else h * .97) * g) + np.array([-m * .015 * g, 0, 0]) for q, h in zip(a, drop)])
        walls.append(S.cloth('bag', cv, res=(60, 50), folds=2, fold_amp=.018, fold_top=.3, torn=.16, rips=2, thick=.021, seed=61 + (w > 0) + 3 * (m > 0)))
    o = K.fuse([tube, *walls], .0095, 'sleeve' + s, smooth_it=1)
    cuff = S.tube('hole', [el + (wr - el) * .55, wr + d * .06], [.046, .078], seg=16, sub=8, up=up)
    K.boolean(o, [cuff])
    K.remesh(o, .0095)
    T = bvh(o)
    r = S.rng(66 + m)
    fl = flows(T, [el + (wr - el) * f + (0, y, .07) for f, y in zip(r.uniform(-.1, .75, 6), r.uniform(-.05, .05, 6))], (.07, .22), 67 + m, radius=(.010, .017))
    o = K.fuse([o, *hanging(fl, 'hs')], .0095, 'sleeve' + s, smooth_it=0)
    K.displace(o, .017, 6.5, 2, 62 + m, 'ridged', stretch=(.55, 1.5, .55))
    K.displace(o, .006, 14, 3, 64 + m, 'ridged', stretch=(.6, 1, .6))
    K.displace(o, .012, 5, 2, 63 + m, vector=True)
    lay_wax(o, fl)
    return mg.set_mat(o, M['sleeve'])


def forearm(t, s, m, M):
    J = lambda b, f=0.0: R.J(t, b + '_' + s, f)
    el, wr, hd = J('forearm'), J('hand'), J('hand', 1)
    d = unit(wr - el)
    F = np.array([0, -1.0, 0])
    palm = np.array([-m * .707, 0, -.707])
    ob = [S.tube('rad', [el + d * .10 + F * .012, wr - d * .05 + F * .010, wr + F * .008], [.024, .018, .021], seg=10, sub=12),
          S.tube('uln', [el + d * .10 - F * .012, wr - d * .05 - F * .010, wr - F * .010], [.024, .016, .020], seg=10, sub=12),
          S.hand('hand', wr, hd - wr, palm, size=.215, curl=44, spread=11, side=m, thin=.95, seed=70 + m)]
    o = K.fuse(ob, .0052, 'arm' + s)
    K.displace(o, .003, 26, 3, 72 + m, 'ridged', stretch=(.6, 1.2, .6))
    p = co(o)
    f = (p - wr) @ unit(hd - wr)
    n = noise.fbm(p, 18, 3, 74 + m)
    lay_wax(o, [], sm(.055, .095, f + n * .05), .0045, soft=1)                 # fingers dipped in wax
    return mg.set_mat(o, M['skin'])


def foot(t, s, m, M):
    an, bl = R.J(t, 'foot_' + s), R.J(t, 'foot_' + s, 1)
    ob = [S.tube('shank', [an + (0, 0, .20), an + (0, .0, .05), an + (0, -.01, -.02)], [.036, .032, .036], seg=12, sub=12), S.ball('heel', an + (0, .03, -.045), (.030, .036, .032)),
          S.tube('sole', [an + (0, -.01, -.02), an * .4 + bl * .6 + (0, 0, .02), bl + (0, 0, .008), bl + (.004 * m, -.055, .0)], [(.03, .032), (.038, .026), (.043, .021), (.032, .014)], seg=12, sub=16)]
    o = K.fuse(ob, .007, 'foot' + s)
    K.displace(o, .005, 14, 3, 80 + m, 'ridged')
    set_attr(o, 'vt_wax', np.zeros(len(o.data.vertices)))
    S.deform(o, lambda P, N: np.column_stack([P[:, :2], np.maximum(P[:, 2], 0)]))
    return mg.set_mat(o, M['skin'])


SQ = [(1, .8), (.8, 1), (-.8, 1), (-1, .8), (-1, -.8), (-.8, -1), (.8, -1), (1, -.8)]


def rack(M):
    """Iron of the hearse. The right arm of the triangle is bent and has lost a candle; the left one runs past the top."""
    bar = lambda n, p, r=.0175, k=None: S.tube(n, p, k or [r] * len(p), sub=max(12, len(p) * 7), section=SQ)
    over = APEX + unit(APEX - LOWL) * .085
    ob = [bar('post', [(0, .110, .985), (0, .145, 1.25), (.004, .195, 1.60), (.008, .222, 1.90), APEX + (0, 0, .03)], .021),
          bar('left', [LOWL + (.022, .0, -.028), *[slope(LOWL, f, .03) for f in (.05, .35, .7)], APEX, over]), bar('right', [LOWR + (-.02, 0, -.03), *[slope(LOWR, f, .018) for f in (.05, .4, .75)], APEX + (-.006, .012, .004)]),
          bar('low', [LOWL + (.03, 0, .0), (.16, .245, 1.492), (0, .200, 1.505), (-.15, .23, 1.530), LOWR + (-.028, 0, .002)]),
          bar('mid', [slope(LOWL, .47, .03) + (.02, .004, 0), (.02, .222, 1.735), slope(LOWR, .52, .018) + (-.03, .006, .012)], .0145)]
    for q in ((.075, .236, 1.50), (-.075, .222, 1.515), slope(LOWR, .54, .018), slope(LOWL, .5, .03)):      # empty prickets
        ob.append(S.tube('prick', [np.array(q), np.array(q) + (.004, 0, .045), np.array(q) + (.008, 0, .085)], [.011, .008, .0022], seg=6, sub=8))
    # the yoke that carries it: two hooks over the shoulders
    o = K.fuse(ob, .0062, 'rack', smooth_it=0, mat=M['iron'])
    K.chip(o, 60, (.010, .024), .4, 82)
    K.displace(o, .0045, 24, 3, 83, 'ridged')
    K.displace(o, .009, 5, 2, 84, vector=True)
    return o


def yoke(M):
    ob = []
    for m, w in ((1, 1.0), (-1, .92)):
        ob.append(S.tube('hook', [(0.02 * m, .135, 1.335), (.075 * m, .105, 1.440), (.118 * m * w, -.02, 1.482), (.128 * m * w, -.135, 1.452), (.122 * m * w, -.222, 1.365), (.112 * m * w, -.258, 1.275), (.104 * m * w, -.285, 1.215)],
                         [.017, .017, .018, .017, .0155, .012, .004], sub=40, section=[(x * 1.25, y * .75) for x, y in SQ]))
    o = K.fuse(ob, .0062, 'yoke', smooth_it=0, mat=M['iron'])
    K.chip(o, 24, (.010, .02), .4, 85)
    K.displace(o, .003, 24, 3, 86, 'ridged')
    return o


def rack_wax(M):
    """Years of drippings: collars at every candle, icicles under the bars and a frozen fall down the post."""
    r = S.rng(90)
    ob = []
    for k, (c, w, h, lit, lean) in RACK.items():
        c = np.array(c)
        ob += [S.ball('col', c + (0, 0, -.004), (w * 1.75, w * 1.6, .026)), S.ball('col2', c + (r.normal(0, .01), .006, -.03), (w * 1.35, w * 1.35, .034))]
    drip = []
    for f in np.linspace(.0, 1, 17):                                       # along the low bar
        x = LOWL[0] + (LOWR[0] - LOWL[0]) * f
        y, z = np.interp(f, [0, .27, .52, .76, 1], [.285, .245, .200, .23, .265]), np.interp(f, [0, .27, .52, .76, 1], [1.50, 1.492, 1.505, 1.53, 1.565])
        drip.append((x, y, z, r.uniform(.05, .16) + .16 * math.exp(-((f - .33) / .14) ** 2) + .10 * math.exp(-((f - .70) / .10) ** 2), r.uniform(.011, .018)))
        ob.append(S.ball('run', (x, y - .002, z + .010), (.026, .024, .022)))
    for a, b in ((LOWL, .03), (LOWR, .018)):
        for f in (.14, .27, .40, .57, .74, .86):
            q = slope(a, f, b)
            if a is LOWR and f in (.57,):
                continue
            ob.append(S.ball('run', q + (0, 0, .008), (.026, .025, .026)))
            drip.append((*q, r.uniform(.05, .13), r.uniform(.010, .015)))
    for x, y, z, L, w in drip:
        n = r.normal(0, .004, 4)
        ob.append(S.tube('ice', [(x, y, z + .01), (x + n[0], y + n[1], z - L * .4), (x + n[2], y + n[3], z - L * .8), (x + n[2], y + n[3], z - L)], [w * 1.35, w * .95, w * .62, w * .42], seg=8, sub=14))
    for i, (x0, x1, L) in enumerate(((-.034, -.075, .42), (.0, .012, .52), (.036, .085, .46), (.018, .045, .30))):       # down the post on to the back
        ob.append(S.tube('fall', [(x0 * .6, .205, 1.52), (x0, .195, 1.42), ((x0 + x1) / 2, .172, 1.33), (x1, .165, 1.50 - L)], [.030, .028, .025, .015], seg=12, sub=22))
    o = K.fuse(ob, .0068, 'rackwax', smooth_it=2)
    K.displace(o, .005, 20, 3, 92, 'billow')
    K.displace(o, .007, 6, 2, 93, vector=True)
    glow_near(o, [np.array(c) + (0, 0, h) for c, w, h, lit, _ in RACK.values() if lit], .05, .12)
    return mg.set_mat(o, M['wax'])


def taper_candle(key, M):
    c, w, h, lit, lean = key
    c = np.array(c)
    r = S.rng(int(abs(c[0]) * 1e4) + 3)
    top = c + (*lean, h)
    ob = [S.tube('b', [c - (0, 0, .02), c + (*np.array(lean) * .3, h * .5), top], [w * 1.12, w, w * 1.02], seg=18, sub=14)]
    for a in r.uniform(0, 6.28, 6):
        q = top + (math.cos(a) * w * .92, math.sin(a) * w * .92, -.004)
        L = h * r.uniform(.35, .95)
        ob.append(S.tube('d', [q, q - (0, 0, L * .5), q - (0, 0, L)], [w * .30, w * .20, w * .30], seg=8, sub=10))
    o = K.fuse(ob, .0052, 'candle')
    K.boolean(o, [S.ball('well', top + (w * .25, -w * .2, .010), (w * .85, w * .8, .018))])
    K.remesh(o, .0052)
    K.displace(o, .003, 30, 2, int(w * 1e4), 'billow')
    set_attr(o, 'vt_glow', np.zeros(len(o.data.vertices)))
    if lit:
        glow_near(o, [top + (0, 0, .004)], .040, .36)
    return mg.set_mat(o, M['wax'])


def wick(key):
    c, w, h, lit, lean = key
    return np.array(c) + (*lean, h)


def fire(at, h, w, seed, M):
    """High and low flame. The low one is a five-sided drop."""
    r = S.rng(seed)
    lean = np.array([*r.normal(0, .010, 2), 0])
    path = [at + (0, 0, -.010), at + lean * .3 + (0, 0, h * .28), at + lean * .8 + (0, 0, h * .66), at + lean * 1.5 + (0, 0, h)]
    hi = S.tube('fl', path, [w * .55, w, w * .55, w * .06], seg=12, sub=18, mat=M['flame'])
    lo = S.tube('fl_lo', path, [w * .62, w * 1.10, w * .66, w * .05], seg=5, sub=5, section=[(math.cos(a), math.sin(a)) for a in np.linspace(0, 2 * np.pi, 5, endpoint=False)])
    f = (co(hi)[:, 2] - at[2]) / h
    set_attr(hi, 'vt_glow', np.interp(f, [-.1, .06, .22, .7, 1], [.25, .55, 1.0, .92, .66]))
    return hi, tri(lo)


def fires(P, name, keys, bone, M):
    hs, ls = zip(*[fire(p, h, w, i + 7, M) for i, (p, h, w) in enumerate(keys)])
    P.add(name, list(hs), 0, low=mg.util.join(list(ls), name + '_low'), bone=bone, texel=.9)


def orb(M):
    o = S.ball('orb', ORB0, (ORB_R, ORB_R * .97, ORB_R * .98), seg=40)
    for i, a in enumerate(np.linspace(0, 6.28, 7, endpoint=False)):
        q = ORB0 + np.array([math.cos(a) * .85, math.sin(a) * .85, -.35]) * ORB_R
        o = mg.util.join([o, S.tube('d', [q + (0, 0, .05), q, q + (-math.cos(a) * .02, -math.sin(a) * .02, -.05 - .015 * (i % 3))], [.02, .016, .010], seg=8, sub=8)], 'orb')
    K.remesh(o, .006)
    K.smooth(o, 2)
    p, n = co(o), normals(o)
    q = p + np.stack([noise.fbm(p, 14, 2, 5 + i) for i in range(3)], 1) * .050
    f1, f2, _ = noise.cells(q * (1, 1, .72), 9.5, 9)
    crack = sm(.13, .02, (f2 - f1) * (1 + .8 * noise.fbm(p, 20, 2, 6))) * sm(-.16, .10, noise.fbm(p, 8, 2, 3))
    set_co(o, p - n * (crack * .010)[:, None])
    K.displace(o, .009, 11, 3, 10)
    halo = smooth_field(o, crack, 10, .8)
    set_attr(o, 'vt_glow', np.clip(np.maximum(crack * .52, halo * .24), 0, 1))
    return mg.set_mat(o, M['orb'])


def stole(M):
    """Two bands of an old vestment."""
    out = []
    for m, end, sd in ((1, .30, 0), (-1, .44, 1)):
        path = [(.070 * m, -.232, 1.425), (.092 * m, -.262, 1.30), (.098 * m, -.200, 1.12)] + [tuple(on_robe(z, m * d, .030)) for z, d in ((.95, 28), (.75, 23), (.55, 20), (end + .08, 18), (end, 18))]
        path = S.spline(path, 26)
        w = np.interp(np.linspace(0, 1, 26), [0, .5, 1], [.045, .055, .068])
        N = unit(np.stack([path[:, 0] * 1.0, path[:, 1] - prof(path[:, 2])[0], path[:, 2] * 0], 1))
        side = unit(np.cross(np.gradient(path, axis=0), N))
        cv = [path + side * w[:, None] * k + N * (.004 * (1 - k * k)) for k in (-1, 0, 1)]
        rows = [[cv[j][i] for j in range(3)] for i in range(26)]
        out.append(S.cloth('stole', rows, res=(22, 110), folds=1, fold_amp=.010, fold_top=.4, torn=.05, rips=1, thick=.019, seed=101 + sd))
    o = K.fuse(out, .0085, 'stole', smooth_it=1)
    K.displace(o, .004, 14, 3, 103, 'ridged', stretch=(1, 1, .5))
    lay_wax(o, [])
    return mg.set_mat(o, M['stole'])


def bell(M):
    """High and low bell; decimation crumples a thin shell, so the low one is turned on the lathe too."""
    c = BELL - np.array([0, 0, .100])
    at = c + (0, 0, -.025)
    o = S.lathe('bell', [(.012, .060), (.030, .052), (.040, .020), (.046, -.020), (.060, -.062), (.066, -.076), (.054, -.078), (.030, -.050)], seg=36, wobble=.012, seed=2, loc=at, mat=M['bell'])
    K.remesh(o, .0045)
    K.dent(o, 5, (.015, .028), .04, 4)
    q = ([c + (.006, 0, -.07), c + (.01, 0, -.125)], [.007, .016]), ([BELL + (0, 0, .03), c + (0, 0, .03)], [.010, .010])
    hi = [o, S.tube('clap', *q[0], seg=8, sub=6, mat=M['iron']), S.chain('links', q[1][0], link=.040, wire=.0085, seed=3, mat=M['iron'])]
    lo = [S.lathe('bell_lo', [(.010, .062), (.036, .050), (.046, -.012), (.069, -.074), (.034, -.056)], seg=9, smooth_profile=False, loc=at),
          S.tube('clap_lo', q[0][0], [.009, .018], seg=4, sub=2), S.tube('links_lo', q[1][0], [.016, .016], seg=4, sub=2)]
    return hi, tri(mg.util.join(lo, 'bell_low'))


def high():
    t = bones()
    M = mats()
    P = mg.Parts()
    body = ['hips', 'spine', 'chest'] + ['robe' + k for k in ROBE]
    P.add('cassock', cassock(M), 1260, bone=body, smooth=3, texel=.85)
    c = coat(M)
    P.add('coat', c, 0, low=one_sided(c, 1180, lambda z: (0, prof(z)[0], z)), bone=body, smooth=3, texel=.8)
    P.add('mantle', mantle(M), 1040, bone=['chest', 'clavicle_L', 'clavicle_R', 'upperarm_L', 'upperarm_R', 'neck'], texel=1.1)
    P.add('hood', hood(M), 700, bone=['head', 'neck', 'chest'], power=5, texel=1.15)
    P.add('face', face(M), 740, bone=['head', 'neck'], power=7, texel=1.35)
    for s, m in (('L', 1), ('R', -1)):
        P.add('sleeve' + s, sleeve(t, s, m, M), 330, bone=['clavicle_' + s, 'upperarm_' + s, 'forearm_' + s, 'sleeve' + s], power=5, smooth=3)
        P.add('arm' + s, forearm(t, s, m, M), 390, bone=['forearm_' + s, 'hand_' + s], power=7, texel=1.1)
        P.add('foot' + s, foot(t, s, m, M), 70, bone='foot_' + s, texel=.6)
    P.add('rack', rack(M), 420, bone='rack_1')
    P.add('yoke', yoke(M), 130, bone='chest')
    P.add('rackwax', rack_wax(M), 700, bone='rack_1', texel=1.05)
    P.add('candles', [taper_candle(RACK[k], M) for k in ('l1', 'l2', 'r0', 'r2')], 4 * 44, bone='rack_1', texel=1.1)
    for b, k in (('c1', 'apex'), ('c2', 'l0'), ('c3', 'r1')):
        P.add('candle_' + b, taper_candle(RACK[k], M), 48, bone=b + '_1', texel=1.1)
    P.add('stubs', [taper_candle((c, r, h, lit, (.004, .004)), M) for c, r, h, lit in STUBS], 3 * 36, bone='chest')
    P.add('crown', taper_candle((tuple(CROWN + (0, 0, -.02)), .034, .085, 1, (.006, .010)), M), 50, bone='head', texel=1.1)
    f = [(wick(RACK[k]), h, w) for k, h, w in (('apex', .115, .0225), ('l0', .105, .0215), ('l1', .090, .019), ('l2', .110, .021), ('r1', .105, .021), ('r2', .080, .018))]
    fires(P, 'flames', f, 'flame_1', M)
    fires(P, 'crownfire', [(CROWN + (.006, .010, .065), .110, .0225)], 'crown_1', M)
    P.add('orb', orb(M), 200, bone='orb_1', texel=1.1)
    P.add('stole', stole(M), 300, bone=body, smooth=2)
    hi, lo = bell(M)
    P.add('bell', hi, 0, low=lo, bone='bell_1', texel=1.0)
    for p in P:
        K.finish(p['high'])
    P.tag()
    R.build(t)
    mg.log('high triangles', sum(mg.util.tri_count(p['high']) for p in P), 'low budget', sum(p['tris'] or mg.util.tri_count(p['low']) for p in P), 'bones', len(t))


def bake():
    B.bake(mg.Parts.load(), ID, WORK, size=1024, ao_samples=40, ao_mul=.55, topdown=.2)


# --- weights ---------------------------------------------------------------------------------------------------------
def dress(arm, lo):
    """Own weights for everything that hangs from the belt (same rule for all layers, so that none cuts through another) and for the mantle."""
    names = [m['name'] for m in json.loads(lo['mg_parts'])]
    part, p = get_attr(lo, 'mg_part'), co(lo)
    vg = lo.vertex_groups

    def put(idx, W):
        for g in vg:
            g.remove([int(i) for i in idx])
        keys = list(W)
        M = np.stack([W[k] for k in keys], 1)
        cut = np.sort(M, 1)[:, -4][:, None] if M.shape[1] > 4 else 0
        M = np.where((M < cut) | (M < .02), 0, M)
        M /= M.sum(1, keepdims=True)
        for c, k in enumerate(keys):
            for i, w in zip(idx, M[:, c]):
                if w > 0:
                    vg[k].add([int(i)], float(w), 'REPLACE')
    idx = np.nonzero(np.isin(part, [names.index(n) for n in ('cassock', 'coat', 'stole')]))[0]
    q = p[idx]
    z = q[:, 2]
    a = np.degrees(np.arctan2(q[:, 0], -(q[:, 1] - prof(z)[0]))) % 360
    order = sorted(ROBE, key=lambda k: ROBE[k] % 360)
    ang = np.array([ROBE[k] % 360 for k in order])
    side = {k: np.zeros(len(q)) for k in order}
    for i, k in enumerate(order):
        j = (i + 1) % len(order)
        lo_, hi_ = ang[i], ang[j] + (360 if j == 0 else 0)
        for w in (0, 360):
            f = (a + w - lo_) / (hi_ - lo_)
            on = (f >= 0) & (f < 1)
            s = sm(0, 1, f[on])
            side[k][on] += 1 - s
            side[order[j]][on] += s
    down = sm(.99, .70, z)                                                 # share of the chains
    second = sm(.66, .34, z)
    chest, hips = sm(1.13, 1.30, z), sm(1.12, .97, z)
    spine = 1 - chest - hips
    W = {'hips': hips * (1 - down), 'spine': np.maximum(spine, 0) * (1 - down), 'chest': chest * (1 - down)}
    inside = (part[idx] == names.index('cassock')) * sm(.86, .45, np.hypot(q[:, 0], q[:, 1] - prof(z)[0]) / prof(z)[1]) * (z < .42) * sm(.10, .27, z)      # the hollow under the hem
    W['hips'] = W['hips'] + inside * .55
    for k in order:
        W[f'robe{k}_1'], W[f'robe{k}_2'] = side[k] * down * (1 - second) * (1 - inside * .55), side[k] * down * second * (1 - inside * .55)
    put(idx, W)
    idx = np.nonzero(part == names.index('mantle'))[0]
    q = p[idx]
    out = np.abs(q[:, 0])
    arm_w = .72 * sm(.12, .37, out) * sm(1.48, 1.33, q[:, 2])
    cl = .60 * sm(.08, .20, out) * (1 - arm_w)
    nk = .7 * sm(1.43, 1.485, q[:, 2]) * sm(.13, .07, out)
    L = q[:, 0] > 0
    W = {'chest': np.maximum(1 - arm_w - cl - nk, 0), 'neck': nk}
    for s, on in (('L', L), ('R', ~L)):
        W['upperarm_' + s], W['clavicle_' + s] = arm_w * on, cl * on
    put(idx, W)


# --- animation -------------------------------------------------------------------------------------------------------
EXTRA = dict(orb=(0, .44, 1.10, 0), orb_s=1.0, cup_L=1.0, cup_R=1.0, dir_L=(.80, -.10, -.55), dir_R=(-.80, -.10, -.55), fing_L=(-.35, .9, .35), fing_R=(.35, .9, .35), fire=1.0)
FREE_LOC = ('c1_1', 'c2_1', 'c3_1', 'rack_1', 'orb_1')


class Act(A.Clip):
    """Clip with the channels of EXTRA: orb = (side, forward, up, 0 carried by the chest .. 1 fixed in space); cup = hand holds the orb;
    dir = where on the orb the palm lies; fing = where the fingers point; orb_s, fire = size of the orb and of the flames. post(R, clip, frames) runs last."""

    def __init__(self, *a, post=None, **k):
        super().__init__(*a, **k)
        full = [(t, {**EXTRA, **p}, e) for t, p, e in self.keys]
        self.x = SimpleNamespace(keys=full, loop=self.loop)
        self.keys = [(t, {b: v for b, v in p.items() if b not in EXTRA}, e) for t, p, e in full]
        self.post = post

    def track(self, name):
        return A._Track(self.x, name, EXTRA[name])


def palm_rest(Rg, s):
    """Palm point, finger direction and palm normal in the rest pose."""
    m = 1 if s == 'L' else -1
    a, b = Rg.head['hand_' + s], Rg.tail['hand_' + s]
    d = (b - a).normalized()
    n = Vector((-m * .707, 0, -.707))
    n = (n - d * n.dot(d)).normalized()
    return a + d * .082 + n * .022, d, n


def hold(Rg, clip, frames):
    """Hands on the orb, orb in the hands."""
    tr = {k: clip.track(k) for k in EXTRA}
    N = len(frames) - 1
    for f, P in enumerate(frames):
        t = f / N
        g = lambda k: tr[k](t)
        o = g('orb')
        v = Vector((o[0], -o[1], o[2]))
        C = P['chest'] @ Rg.rest['chest'].inverted()
        c = (C @ v).lerp(v, min(max(o[3], 0), 1))
        size = max(float(g('orb_s')[0]), .02)
        r = ORB_R * (.35 + .65 * size) if size < 1 else ORB_R * size
        err, tot = Vector((0, 0, 0)), 0.0
        turn = C.to_3x3() if o[3] < .5 else Matrix.Identity(3)
        for s in 'LR':
            w = min(max(float(g('cup_' + s)[0]), 0), 1)
            if w < .01:
                continue
            k = g('dir_' + s)
            out = (turn @ Vector((k[0], -k[1], k[2]))).normalized()
            h = g('fing_' + s)
            fi = turn @ Vector((h[0], -h[1], h[2]))
            p = -out
            fi = (fi - p * fi.dot(p)).normalized()
            p0, d0, n0 = palm_rest(Rg, s)
            Q = Matrix((fi, p, fi.cross(p))).transposed() @ Matrix((d0, n0, d0.cross(n0)))
            goal = (Q @ Rg.rest['hand_' + s].to_3x3()).to_4x4()
            want = c + out * (r - .004)
            goal.translation = want - Q @ (p0 - Rg.head['hand_' + s])
            A._hand_ik(Rg, P, '_' + s, goal.translation, goal, w)
            got = P['hand_' + s] @ (Rg.rest['hand_' + s].inverted() @ p0)
            err += (got - want) * w
            tot += w
        if tot:
            c = c + err / tot * min(1, tot)
        M = (turn @ Rg.rest['orb_1'].to_3x3()).to_4x4() @ Matrix.Scale(size, 4)
        M.translation = c
        P['orb_1'] = M


def burning(clip, t):
    """All flames share one bone, so a flame of half a size would float between the wicks: they burn or they are out."""
    return 1.0 if float(clip.track('fire')(t)[0]) > .5 else .01


def calm(Rg, frames, keep=(.45, .40), most=(16, 18)):
    """The five chains of the robe move as one skirt: the sway and the spread that they share stay, what a single chain does on its own is cut down.

    Without this neighbours swing apart and pull the cloth between them out of its length. keep, most = share and degrees left per bone of a chain."""
    ks = list(ROBE)
    an = np.radians([ROBE[k] for k in ks])
    tang = np.stack([np.cos(an), np.sin(an), an * 0], 1)                   # a chain that swings outwards turns about this axis
    F = np.zeros((15, 4))                                                  # rotation vector = sway + spread * tangent
    F[:, :3] = np.tile(np.eye(3), (5, 1))
    F[:, 3] = tang.ravel()
    fit = np.linalg.pinv(F)
    for P in frames:
        H = (P['hips'] @ Rg.rest['hips'].inverted()).to_quaternion()
        for i, (kp, mx) in enumerate(zip(keep, most)):
            names = [f'robe{k}_{i + 1}' for k in ks]
            e = []
            for b in names:
                q = H.inverted() @ P[b].to_quaternion() @ Rg.rest[b].to_quaternion().inverted()
                q = -q if q.w < 0 else q
                e.append(np.array(q.to_exponential_map()))
            e = np.array(e)
            fix = (F @ (fit @ e.ravel())).reshape(5, 3)
            r = (e - fix) * kp
            m = np.linalg.norm(r, axis=1, keepdims=True)
            lim = math.radians(mx)
            r = r / np.maximum(m, 1e-9) * lim * np.tanh(m / lim)
            for b, v in zip(names, fix + r):
                q = H @ Quaternion(Vector(v)) @ Rg.rest[b].to_quaternion()
                M = q.to_matrix().to_4x4()
                M.translation = Rg.carry(P, b).translation
                P[b] = M


def lift_hem(sk, Rg, clip, frames, dead=False):
    """Where the hem would sink into the floor the lower half of the chain gets shorter: the cloth bunches up. Works on the vertices, not on the bones."""
    zone = {k: np.nonzero(np.isin(sk.part, [sk.names.index(n) for n in ('cassock', 'coat', 'stole')]) & (sk.w[f'robe{k}_2'] > .4))[0] for k in ROBE}
    n = len(frames)
    for _ in range(3):
        q = [sk.verts(P) for P in frames]
        for k, idx in zone.items():
            b = f'robe{k}_2'
            low = np.array([min(0.0, v[idx, 2].min() - .002) for v in q])
            if low.min() > -.004:
                continue
            pad = np.r_[low[-3:-1], low, low[1:3]] if clip.loop else np.r_[low[:1], low[:1], low, low[-1:], low[-1:]]
            low = np.array([np.min(pad[i + 1:i + 4]) * .5 + pad[i:i + 5].mean() * .5 for i in range(n)])
            if clip.loop:
                low[-1] = low[0]
            for f, P in enumerate(frames):
                h = max(P[b].translation.z, .08)
                P[b] = P[b] @ Matrix.Diagonal((1, max(1 + low[f] / h, .55), 1, 1))


_soft = A._springs


def springs(Rg, clip, frames):
    """Replaces A._springs: hands first, then the cloth, then what is rigid or comes loose."""
    if not isinstance(clip, Act):
        return _soft(Rg, clip, frames)
    hold(Rg, clip, frames)
    orbs = [P['orb_1'] for P in frames]
    _soft(Rg, clip, frames)
    N = len(frames) - 1
    for f, P in enumerate(frames):
        P['orb_1'] = orbs[f]
        for b in ('c1_1', 'c2_1', 'c3_1', 'flame_1', 'crown_1'):
            P[b] = Rg.carry(P, b)
        k = burning(clip, f / N)
        for b in ('flame_1', 'crown_1'):
            P[b] = P[b] @ Matrix.Scale(k, 4)
    calm(Rg, frames)
    if clip.post:
        clip.post(Rg, clip, frames)


A._springs = springs


def write(arm, clip, frames):
    """A.write that also keeps the places and sizes of bones that come loose."""
    Rg = A.Rig(arm)
    A.write(arm, clip, frames)
    act = bpy.data.actions[clip.name]
    bag = act.layers[0].strips[0].channelbag(act.slots[0])
    n = len(frames)
    t = np.arange(n, dtype=np.float32)
    for b in Rg.order:
        p = Rg.t[b]['parent']
        if not p:
            continue
        L = [(Rg.rest[b].inverted() @ Rg.rest[p] @ P[p].inverted() @ P[b]).decompose() for P in frames]
        loc, sc = np.array([x[0] for x in L]), np.array([x[2] for x in L])
        ch = []
        if b != 'hips' and np.abs(loc).max() > 2e-4:
            ch += [('location', i, loc[:, i]) for i in range(3)]
        if np.abs(sc - 1).max() > 1e-3:
            ch += [('scale', i, sc[:, i]) for i in range(3)]
        for path, i, val in ch:
            fc = bag.fcurves.new(f'pose.bones["{b}"].{path}', index=i)
            fc.keyframe_points.add(n)
            fc.keyframe_points.foreach_set('co', np.column_stack([t, val]).astype(np.float32).ravel())
            fc.keyframe_points.foreach_set('interpolation', np.full(n, 1, np.int32))
            fc.update()


STANCE = dict(hips_pos=(0, -.02, -.015), hips=(3, 0, 0), spine=(3, 0, 1), chest=(2, -4, 0), neck=(-7, 0, 0), head=(-22, 5, 4),
              upperarm_L=(34, 0, -20), forearm_L=(62, 0, 0), hand_L=(0, 0, 0), upperarm_R=(30, 0, -20), forearm_R=(66, 0, 0), hand_R=(0, 0, 0),
              foot_L=(.02, .06, 0, 0, 8), foot_R=(-.02, -.07, 0, 0, 12), orb=(0, .43, 1.05, 0))
CLOTH = {'*': dict(stiffness=70, damping=9, gravity=.3, inertia=.6, floor=.03),
         'robe': dict(stiffness=58, damping=7.5, gravity=.18, inertia=.75, floor=.058),
         'robeF': dict(stiffness=70, damping=9, gravity=.15, inertia=.5, floor=.058, collide=.10),
         'rack': dict(stiffness=420, damping=20, gravity=0, inertia=.16, floor=-9),
         'bell': dict(stiffness=60, damping=2.6, gravity=.9, inertia=.9, floor=-9),
         'sleeve': dict(stiffness=75, damping=7.5, gravity=.82, inertia=.6, floor=.03)}


def cloth(**k):
    """CLOTH with changes: cloth(robe=dict(gravity=.5))."""
    return {n: {**v, **k.get(n, {})} for n, v in CLOTH.items()}


# hands that leave the orb: where they go when a key does not say
APART = {**STANCE, 'reach_L': (.45, .45, 1.3), 'reach_R': (-.45, .45, 1.3), 'reach_w_L': 0, 'reach_w_R': 0}


def mix(a, b, f):
    """Pose between a and b; bones that one of them does not name stand as in the stance."""
    out = {}
    for k in {**a, **b}:
        d = APART.get(k, EXTRA.get(k, 1.0 if k == 'leg_ik' else (0, 0, 0)))
        x, y = np.atleast_1d(np.asarray(a.get(k, d), float)), np.atleast_1d(np.asarray(b.get(k, d), float))
        n = max(len(x), len(y))
        v = np.pad(x, (0, n - len(x))) * (1 - f) + np.pad(y, (0, n - len(y))) * f
        out[k] = float(v[0]) if n == 1 else tuple(v)
    return out


def ev(kind, t, **k):
    return dict(type=kind, t=t, **k)


def attack_events(windup, active, recover, *more, cancel=.74):
    T = windup + active + recover
    return [ev('hit_start', windup / T), ev('hit_end', (windup + active) / T), ev('cancel_window', cancel, end=1.0), *more]


HEAD, GROUND, RIGHT = 'Socket_Head', 'Socket_Ground', 'Socket_RightHand'


def clips():
    out = []

    def clip(name, sec, keys, **k):
        k.setdefault('base', STANCE)
        k.setdefault('springs', CLOTH)
        out.append(Act(name, sec, keys, **k))

    # prayer: a slow figure of eight, the orb is lifted like a host, the head follows it
    clip('idle', 3.2, [
        (0, {}),
        (.25, dict(hips_pos=(.05, -.01, -.04), hips=(3, 3, 4), spine=(4, 3, 2), chest=(5, 4, 3), head=(-8, 0, 10), orb=(.02, .42, 1.03, 0))),
        (.50, dict(hips_pos=(.0, .01, -.02), hips=(1, 0, 0), spine=(-3, 0, 0), chest=(-5, 0, 0), neck=(-6, 0, 0), head=(-32, -2, 0), orb=(0, .42, 1.14, 0))),
        (.62, dict(hips_pos=(-.02, .01, -.02), hips=(1, -1, -1), spine=(-3, -1, 0), chest=(-6, -2, -1), neck=(-6, 0, 0), head=(-34, -4, -3), orb=(-.01, .42, 1.15, 0))),
        (.80, dict(hips_pos=(-.05, -.02, -.05), hips=(4, -4, -4), spine=(5, -3, -2), chest=(6, -6, -3), head=(-12, 10, -7), orb=(-.01, .43, 1.03, 0)))],
        loop=True, overlap=.10, breathe=(2.0, 2), noise=.8, events=[ev('sfx_cue', .3, id='enemy.votary.voice', socket=HEAD)])

    # walk: the legs do not show. It slides, the hem and the hearse come after it.
    W = {**STANCE, 'foot_L': (0, 0, 0, 0, 6), 'foot_R': (0, 0, 0, 0, 6), 'hips_pos': (0, .0, -.05), 'hips': (7, 0, 0), 'chest': (4, 0, 0), 'head': (-25, 0, 0), 'orb': (0, .42, 1.05, 0)}
    clip('walk', .733, [
        (0, dict(hips_pos=(-.02, 0, -.055), hips=(8, -8, -3), spine=(3, 3, 1), chest=(4, 8, 4), head=(-25, -2, -2))),
        (.25, dict(hips_pos=(.028, 0, -.045), hips=(7, 0, 4), chest=(3, 0, -4), head=(-23, 0, 4), orb=(.01, .42, 1.07, 0))),
        (.5, dict(hips_pos=(.02, 0, -.055), hips=(8, 8, 3), spine=(3, -3, -1), chest=(4, -8, -4), head=(-25, 2, 2))),
        (.75, dict(hips_pos=(-.028, 0, -.045), hips=(7, 0, -4), chest=(3, 0, 4), head=(-23, 0, -4), orb=(-.01, .42, 1.07, 0)))],
        loop=True, base=W, gait=dict(stride=1.0, lift=.05, duty=.62, width=1.0, heel=28, toe=10), overlap=.07, noise=.4)

    # run: bent over the flame to keep it alive, everything streams behind
    Q = {**W, 'hips_pos': (0, -.02, -.10), 'hips': (17, 0, 0), 'spine': (5, 0, 0), 'chest': (5, 0, 0), 'neck': (-8, 0, 0), 'head': (-36, 0, 0), 'orb': (0, .36, 1.07, 0)}
    clip('run', .467, [
        (0, dict(hips_pos=(-.015, -.02, -.10), hips=(17, -13, -3), chest=(5, 15, 5), head=(-36, -4, -2), orb=(-.03, .37, 1.07, 0))),
        (.2, dict(hips_pos=(.02, -.02, -.145), hips=(21, -4, 5), chest=(8, 5, -5), head=(-41, 0, 5))),
        (.42, dict(hips_pos=(.015, -.02, -.055), hips=(14, 9, 3), chest=(2, -9, -3), head=(-32, 2, 2))),
        (.5, dict(hips_pos=(.015, -.02, -.10), hips=(17, 13, 3), chest=(5, -15, -5), head=(-36, 4, 2), orb=(.03, .37, 1.07, 0))),
        (.7, dict(hips_pos=(-.02, -.02, -.145), hips=(21, 4, -5), chest=(8, -5, 5), head=(-41, 0, -5))),
        (.92, dict(hips_pos=(-.015, -.02, -.055), hips=(14, -9, -3), chest=(2, 9, 3), head=(-32, -2, -2)))],
        loop=True, base=Q, gait=dict(stride=1.6, lift=.12, duty=.42, width=.95, heel=55, toe=10), overlap=.05, springs=cloth(robe=dict(gravity=.12, stiffness=46)))

    # bolt: the orb goes back over the right shoulder, the left arm points out the victim, then the whole bell swings after the throw
    T = .6 + .08 + .7
    aim = dict(cup_L=0, dir_R=(-.10, -.62, -.72), fing_R=(-.1, -.3, 1), reach_L=(.16, .98, 1.40), reach_w_L=1)
    wind = dict(hips_pos=(-.03, -.12, -.06), hips=(-6, -26, -3), spine=(-9, -14, -6), chest=(-11, -24, -12), neck=(-4, 16, 0), head=(-14, 46, 6), orb=(-.46, -.28, 1.80, 1), orb_s=1.18,
                upperarm_R=(120, 0, 0, -30), forearm_R=(70, 0, 0), upperarm_L=(88, 0, 0, 6), forearm_L=(6, 0, 0), hand_L=(-24, 0, 0), foot_L=(.03, .22, .0, 12, 0), foot_R=(-.05, -.20, 0, 0, 34), **aim)
    coil = {**wind, 'hips_pos': (-.04, -.18, -.10), 'hips': (-8, -33, -3), 'chest': (-14, -31, -14), 'head': (-12, 56, 6), 'orb': (-.49, -.40, 1.74, 1), 'orb_s': 1.25, 'reach_L': (.14, .95, 1.48)}
    # the throw goes across the body, 35 degrees off the facing: from the front the arm is one long diagonal over an upright chest
    hitp = dict(hips_pos=(.03, .16, -.08), hips=(3, 20, 3), spine=(-2, 10, 4), chest=(-6, 22, 6), neck=(-4, -10, 0), head=(-20, -30, -4), orb=(.36, .82, 1.56, 1), orb_s=1.15,
                upperarm_R=(96, 0, 0, 36), forearm_R=(8, 0, 0), upperarm_L=(-24, 0, 4), forearm_L=(74, 0, 0), foot_L=(.03, .36, 0, 0, 0), foot_R=(-.05, -.24, 0, -26, 24), cup_L=0, dir_R=(-.50, -.80, -.30), fing_R=(.1, .35, .9), reach_L=(.30, .06, .98), reach_w_L=.8)
    over = {**hitp, 'hips_pos': (.06, .19, -.12), 'hips': (4, 28, 5), 'spine': (0, 14, 6), 'chest': (-3, 28, 9), 'head': (-18, -44, -8), 'orb': (.84, .48, 1.40, 1), 'orb_s': .02, 'dir_R': (-.1, -.2, 1), 'fing_R': (.9, .3, -.25), 'reach_L': (.34, -.02, .98)}
    beg = dict(hips_pos=(.0, .02, -.07), hips=(5, 4, 2), spine=(3, 2, 0), chest=(2, 4, 0), head=(-10, -4, 6), orb=(0, .40, .98, 0), orb_s=.45, foot_L=(.02, .16, 0, 0, 6), foot_R=(-.02, -.12, 0, 0, 14))
    clip('attack1', T, [(0, dict(reach_L=(.2, .6, 1.2), reach_w_L=0)), (.09, dict(hips_pos=(.02, .02, -.08), hips=(8, 8, 2), chest=(8, 10, 4), head=(4, 0, 0), orb=(.04, .36, 1.04, 0), reach_L=(.2, .7, 1.2), reach_w_L=0), 'inout'),
                        (.24, wind, 'out'), (.37, coil, 'inout'), (.40, {**mix(coil, hitp, .42), 'orb': (-.52, .34, 1.78, 1)}, 'in'), (.4348, hitp, 'linear'), (.455, {**mix(hitp, over, .35), 'orb_s': .02}, 'linear'), (.50, over, 'out'),
                        (.62, {**over, 'hips_pos': (.06, .18, -.12), 'chest': (-2, 26, 8), 'orb': (.60, .56, 1.08, 1)}, 'inout'), (.80, {**beg, 'reach_L': (.3, .4, 1.0), 'reach_w_L': 0}, 'inout'), (1, dict(reach_L=(.2, .6, 1.2), reach_w_L=0), 'inout')],
         overlap=.02, springs=cloth(sleeve=dict(stiffness=48, gravity=.45, inertia=1.5)), events=attack_events(.6, .08, .7, ev('sfx_cue', .02, id='enemy.votary.windup', socket=HEAD), ev('footstep', .24, socket=GROUND), ev('sfx_cue', .425, id='enemy.votary.attack', socket=RIGHT),
                                           ev('vfx_spawn', .6 / T, id='hitspark', socket=RIGHT), ev('footstep', .44, socket=GROUND)))

    # mortar: sinks around the orb, then rises for half a second until both arms carry it above the candles, trembles there, and lets it go
    T = 1.15 + .08 + .6
    low = dict(hips_pos=(0, -.04, -.16), hips=(9, 0, 0), spine=(8, 0, 0), chest=(9, 0, 0), neck=(4, 0, 0), head=(2, 0, 0), orb=(0, .46, .84, 1), orb_s=.92, dir_L=(.75, .1, -.6), dir_R=(-.75, .1, -.6))
    hand_up = dict(dir_L=(.88, .22, -.42), dir_R=(-.88, .22, -.42), fing_L=(.62, .10, .78), fing_R=(-.62, .10, .78))        # claws: the fingers end outside of the orb
    high_ = dict(hips_pos=(0, .0, .015), hips=(-3, 0, 0), spine=(-7, 0, 0), chest=(-9, 0, 0), neck=(-6, 0, 0), head=(-22, 0, 0), orb=(0, .02, 2.16, 1), orb_s=1.3, upperarm_L=(160, 0, 0), upperarm_R=(160, 0, 0),
                 clavicle_L=(0, 0, 22), clavicle_R=(0, 0, 22), foot_L=(.03, .06, 0, -14, 10), foot_R=(-.03, -.05, 0, -14, 14), **hand_up)
    top = {**high_, 'hips_pos': (0, .0, .035), 'chest': (-11, 0, 0), 'head': (-26, 0, 0), 'orb': (0, -.03, 2.24, 1), 'orb_s': 1.4}
    dip = {**high_, 'hips_pos': (0, -.02, -.12), 'spine': (-4, 0, 0), 'chest': (-5, 0, 0), 'orb': (0, .02, 2.04, 1), 'orb_s': 1.5, 'foot_L': (.03, .06, 0, 0, 10), 'foot_R': (-.03, -.05, 0, 0, 14)}
    toss = {**high_, 'hips_pos': (0, .05, .05), 'hips': (-5, 0, 0), 'chest': (-14, 0, 0), 'head': (-32, 0, 0), 'orb': (0, .14, 2.26, 1), 'orb_s': 1.45, 'foot_L': (.03, .06, 0, -24, 10), 'foot_R': (-.03, -.05, 0, -24, 14)}
    wide = {**toss, 'cup_L': 0, 'cup_R': 0, 'orb_s': .02, 'orb': (0, .30, 2.2, 1), 'reach_L': (.50, .16, 1.93), 'reach_R': (-.50, .16, 1.93), 'reach_w_L': 1, 'reach_w_R': 1, 'hand_L': (-34, 0, 0), 'hand_R': (-34, 0, 0), 'chest': (-26, 0, 0), 'head': (-38, 0, 0), 'hips_pos': (0, .02, .02)}
    sag = dict(hips_pos=(0, -.02, -.12), hips=(8, 0, 0), spine=(7, 0, 2), chest=(8, 0, 0), head=(2, 0, 6), orb=(0, .42, .96, 0), orb_s=.4)
    clip('special1', T, [(0, {}), (.10, low, 'out'), (.17, {**low, 'hips_pos': (0, -.05, -.185), 'orb': (0, .45, .80, 1)}, 'inout'), (.36, high_, 'inout'), (.46, top, 'out'), (.56, {**top, 'orb_s': 1.5, 'chest': (-12, 0, 1), 'orb': (0, -.04, 2.25, 1)}, 'inout'),
                         (.603, dip, 'inout'), (.6284, toss, 'in'), (.645, {**mix(toss, wide, .4), 'orb_s': .02, 'cup_L': .3, 'cup_R': .3}, 'linear'), (.69, wide, 'out'), (.78, {**wide, 'reach_L': (.55, .14, 1.90), 'reach_R': (-.55, .14, 1.90), 'hips_pos': (0, 0, -.02)}, 'inout'), (.90, sag, 'inout'), (1, {}, 'inout')],
         base=APART, overlap=.02, noise=.9, events=attack_events(1.15, .08, .6, ev('sfx_cue', .02, id='enemy.votary.windup', socket=HEAD), ev('sfx_cue', .62, id='enemy.votary.attack', socket=HEAD), ev('vfx_spawn', 1.15 / T, id='hitspark', socket=RIGHT), cancel=.8))

    rec = dict(hips_pos=(-.02, -.14, -.07), hips=(-12, -10, 4), spine=(-12, -6, 4), chest=(-20, -16, 10), neck=(-6, 0, 0), head=(8, -16, -14), orb=(-.06, .40, 1.18, 0), foot_L=(.02, .06, .03, 12, 8), foot_R=(-.03, -.20, 0, 0, 18))
    clip('hit', .3, [(0, mix(STANCE, rec, .35)), (.24, rec, 'out3'), (.5, {**mix(rec, STANCE, .25), 'chest': (-8, -14, 6)}), (1, {}, 'inout')], overlap=.015, springs=cloth(rack=dict(inertia=.4), robe=dict(inertia=1.1)))

    # stunned: the orb is nearly dropped, the head rolls, the weight of the hearse walks the body round
    Z = {**STANCE, 'hips_pos': (0, -.02, -.12), 'hips': (8, 0, 0), 'spine': (8, 0, 0), 'chest': (7, 0, 0), 'neck': (4, 0, 0), 'head': (6, 0, 0), 'orb': (0, .40, .90, 0), 'orb_s': .8}
    clip('stun', 1.4, [(0, dict(hips_pos=(.07, -.02, -.08), hips=(7, 6, 7), chest=(8, 8, 10), head=(4, 14, 24), orb=(.05, .39, .90, 0))), (.25, dict(hips_pos=(.0, .05, -.10), hips=(14, 0, 0), chest=(12, 0, 0), head=(12, 0, 4))),
                       (.5, dict(hips_pos=(-.07, -.02, -.08), hips=(7, -6, -7), chest=(8, -8, -10), head=(2, -14, -26), orb=(-.05, .39, .90, 0))), (.75, dict(hips_pos=(0, -.08, -.06), hips=(1, 0, 0), chest=(2, 0, 0), head=(-14, 0, -6)))],
         loop=True, base=Z, overlap=.12, noise=.6)

    clip('death', .75, [(0, mix(STANCE, rec, .5)), (.08, {**rec, 'fire': .7}, 'out'),
                        (.20, dict(hips_pos=(.0, -.05, -.24), hips=(-4, -6, 2), spine=(-6, 0, 0), chest=(-14, -6, 4), head=(-22, 0, -8), orb=(.04, .40, 1.10, 1), orb_s=.8, cup_L=0, cup_R=0, upperarm_L=(66, 0, 30), upperarm_R=(60, 0, 34), forearm_L=(50, 0, 0), forearm_R=(50, 0, 0), fire=.35, leg_ik=.3, thigh_L=(60, 0, 8), shin_L=(110, 0, 0), thigh_R=(56, 0, 10), shin_R=(110, 0, 0)), 'in'),
                        (.36, dict(hips_pos=(.02, -.03, -.62), hips=(12, 4, 4), spine=(10, 4, 4), chest=(16, 6, 6), head=(6, 4, 6), orb=(.10, .52, .60, 1), orb_s=.5, cup_L=0, cup_R=0, upperarm_L=(70, 0, 40), upperarm_R=(66, 0, 40), forearm_L=(34, 0, 0), forearm_R=(30, 0, 0), fire=.01, leg_ik=0, thigh_L=(84, 0, 10), shin_L=(138, 0, 0), thigh_R=(78, 0, 14), shin_R=(138, 0, 0)), 'linear'),
                        (.52, DEAD, 'in'), (.62, {**DEAD, 'hips': (26, 14, 10), 'chest': (17, 26, 12), 'head': (-6, 84, 0)}, 'out'), (.74, DEAD, 'in'), (1, DEAD)],
         base=APART, overlap=.02, post=collapse, events=[ev('sfx_cue', 0.02, id='enemy.votary.death', socket=HEAD), ev('footstep', .45, socket=GROUND)])

    clip('death2', .75, [(0, mix(STANCE, rec, .5)), (.10, {**rec, 'hips_pos': (-.02, -.20, -.10), 'hips': (-18, -14, 4), 'fire': .7}, 'out'),
                         (.34, dict(hips_pos=(-.02, -.28, -.50), hips=(-46, -16, 6), spine=(-10, 0, 0), chest=(-12, -8, 4), head=(20, 0, -8), orb=(.10, .60, 1.05, 1), orb_s=.7, cup_L=0, cup_R=0, upperarm_L=(80, 0, 30), upperarm_R=(74, 0, 34), forearm_L=(30, 0, 0), forearm_R=(30, 0, 0), fire=.01, leg_ik=0,
                                    thigh_L=(46, 0, 0), shin_L=(40, 0, 0), thigh_R=(30, 0, 0), shin_R=(50, 0, 0)), 'in'),
                         (.52, BACK, 'in'), (.62, {**BACK, 'hips': (-70, -22, 6), 'chest': (-12, -10, 6), 'head': (30, 20, 10)}, 'out'), (.74, BACK, 'in'), (1, BACK)],
         base=APART, overlap=.02, post=topple, events=[ev('sfx_cue', 0.02, id='enemy.votary.death', socket=HEAD), ev('footstep', .5, socket=GROUND)])

    # it comes up through the floor like a candle that is pushed out of its socket; the wicks catch at the end
    crossed = dict(hips=(10, 0, 0), spine=(12, 0, 0), chest=(14, 0, 0), neck=(8, 0, 0), head=(20, 0, 0), orb=(0, .30, 1.02, 0), orb_s=.05, fire=.01, foot_L=(.0, .0, -2.6, 0, 0), foot_R=(0, 0, -2.6, 0, 0))
    at = lambda z, **k: {**crossed, 'hips_pos': (0, -.02, z), 'foot_L': (0, 0, z, 0, 0), 'foot_R': (0, 0, z, 0, 0), **k}
    clip('spawn', .9, [(0, at(-2.45)), (.62, at(-.12, hips=(12, 6, 3), orb_s=.3), 'out'), (.725, at(0, fire=.2, hips_pos=(0, -.03, -.05), foot_L=(.02, .06, 0, 0, 8), foot_R=(-.02, -.07, 0, 0, 12), hips=(8, 2, 0), chest=(10, -2, 0), head=(12, 0, 0), orb_s=.6), 'inout'),
                       (.80, dict(hips_pos=(0, 0, -.01), hips=(-2, 0, 0), spine=(-4, 0, 0), chest=(-8, 0, 0), head=(-20, 0, 0), orb=(0, .40, 1.17, 0), orb_s=1.15), 'out'), (1, {}, 'inout')],
         overlap=.02, noise=.8, springs={k: {**v, 'floor': -9, 'inertia': v['inertia'] * .15, 'collide': 0} for k, v in CLOTH.items()}, events=[ev('sfx_cue', .02, id='enemy.emerge', socket=GROUND), ev('vfx_spawn', .08, id='gravespawn', socket=GROUND), ev('sfx_cue', .74, id='enemy.votary.voice', socket=HEAD)])
    return out


# --- deaths: the robe piles up, the hearse breaks off, candles roll away ----------------------------------------------
DEAD = dict(hips_pos=(.03, -.10, -.64), hips=(32, 14, 10), spine=(22, 14, 6), chest=(23, 24, 10), neck=(-10, 42, 0), head=(-12, 92, 0), orb=(.52, .92, .05, 1), orb_s=.45, cup_L=0, cup_R=0, fire=.01,
            reach_L=(.56, .50, .07), reach_R=(-.36, .70, .07), reach_w_L=1, reach_w_R=1, leg_ik=0, thigh_L=(86, 0, 10), shin_L=(140, 0, 0), thigh_R=(80, 0, 14), shin_R=(140, 0, 0))
BACK = dict(hips_pos=(-.02, -.02, -.73), hips=(-78, -20, 6), spine=(-15, 0, 3), chest=(-19, -8, 6), neck=(-6, 0, 0), head=(16, 22, 12), orb=(.42, .66, .05, 1), orb_s=.45, cup_L=0, cup_R=0, fire=.01,
            reach_L=(.60, -.16, .07), reach_R=(-.52, -.66, .07), reach_w_L=1, reach_w_R=1, leg_ik=0, thigh_L=(9, 0, 14), shin_L=(18, 0, 0), thigh_R=(28, 0, 8), shin_R=(40, 0, 0))


def basis(d, up):
    """Rotation whose Y axis is d and whose Z axis is near `up`."""
    y = Vector(d).normalized()
    z = Vector(up) - y * Vector(up).dot(y)
    z = z.normalized() if z.length > 1e-4 else y.orthogonal().normalized()
    return Matrix((y.cross(z), y, z)).transposed()


def fly(Rg, frames, b, t0, t1, end, rot, height, spin=0.0, bounce=.25):
    """Take bone b off its parent at t0 and throw it to `end` (armature space) with the rotation `rot` (from the rest pose)."""
    N = len(frames) - 1
    A0 = frames[int(round(t0 * N))][b].copy()
    q0, q1 = A0.to_quaternion(), (rot @ Rg.rest[b].to_3x3()).to_quaternion()
    p0, p1 = A0.translation.copy(), Vector(end)
    for f, P in enumerate(frames):
        t = f / N
        if t <= t0:
            continue
        s = min((t - t0) / (t1 - t0), 1)
        c = p0.lerp(p1, s)
        c.z = p0.z + (p1.z - p0.z) * s * s + height * 4 * s * (1 - s)
        if t > t1 and bounce:
            u = (t - t1) / max(1 - t1, 1e-6) * 1.35
            c.z += bounce * height * max(0, 4 * u * (1 - u)) if u < 1 else 0
        q = q0.slerp(q1, s ** 1.2)
        if spin and s < 1:
            q = Quaternion((q1 @ Vector((1, 0, 0))), math.radians(spin) * (1 - s)) @ q if s > .02 else q
        M = q.to_matrix().to_4x4()
        M.translation = c
        P[b] = M


def recarry(Rg, frames, clip):
    """What sits on the hearse follows it again; the flames keep their size."""
    for f, P in enumerate(frames):
        for b in ('c1_1', 'c2_1', 'c3_1', 'bell_1'):
            P[b] = Rg.carry(P, b)
        P['flame_1'] = Rg.carry(P, 'flame_1') @ Matrix.Scale(burning(clip, f / (len(frames) - 1)), 4)


def lay_hand(Rg, frames, s, t0, t1, fingers, palm):
    """An open hand that has come to rest flat on the ground; the sleeve lies down beside it."""
    b = 'hand_' + s
    _, d0, n0 = palm_rest(Rg, s)
    d, n = Vector(fingers).normalized(), Vector(palm).normalized()
    n = (n - d * n.dot(d)).normalized()
    Q = Matrix((d, n, d.cross(n))).transposed() @ Matrix((d0, n0, d0.cross(n0)))
    q1 = (Q @ Rg.rest[b].to_3x3()).to_quaternion()
    for f, P in enumerate(frames):
        w = float(sm(t0, t1, f / (len(frames) - 1)))
        M = P[b].to_quaternion().slerp(q1, w).to_matrix().to_4x4()
        M.translation = Rg.carry(P, b).translation
        P[b] = M


def heap(Rg, frames, t0, t1, shape, puff=.10):
    """The skirt falls into a pile: shape {chain: (radius of the knee, height, radius of the hem)}. A gust of air lifts it once."""
    N = len(frames) - 1
    for f, P in enumerate(frames):
        t = f / N
        w = float(sm(t0, t1, t))
        if w <= 0:
            continue
        air = puff * math.sin(math.pi * min(max((t - t0) / (t1 + .16 - t0), 0), 1))
        for k, (r1, h1, r2) in shape.items():
            a, b = f'robe{k}_1', f'robe{k}_2'
            d = math.radians(ROBE[k])
            out = Vector((math.sin(d), -math.cos(d), 0))
            o = Rg.carry(P, a).translation
            hub = Vector((P['hips'].translation.x, P['hips'].translation.y, 0))
            p1 = hub + out * r1 + Vector((0, 0, h1 + air))
            p2 = hub + out * r2 + Vector((0, 0, .012 + air * .55))
            for bone, x, y in ((a, o, p1), (b, p1, p2)):
                dirn = y - x
                # keep the outside of the cloth outside: the rest normal turns with the bone
                R0 = basis(Rg.dir[bone], (math.sin(d), -math.cos(d), 0))
                R1 = basis(dirn, out * .35 + Vector((0, 0, 1)))
                rot = R1 @ R0.transposed()
                s = min(dirn.length / (Rg.tail[bone] - Rg.head[bone]).length, 1.15) if bone == b else 1.0
                M = (rot @ Rg.rest[bone].to_3x3()).to_4x4()
                q = P[bone].to_quaternion().slerp(M.to_quaternion(), w)
                S_ = 1 + (s - 1) * w
                G = q.to_matrix().to_4x4() @ Matrix.Diagonal((1, S_, 1, 1))
                G.translation = P[bone].translation.lerp(x, w)
                P[bone] = G


def collapse(Rg, clip, frames):
    heap(Rg, frames, .10, .46, dict(FL=(.47, .10, .66), FR=(.44, .12, .60), SL=(.46, .11, .64), SR=(.45, .13, .62), B=(.45, .15, .70)))
    # the hearse goes over backwards and to its right and comes to lie flat, bell side down
    rot = Matrix.Rotation(math.radians(24), 3, 'Z') @ Matrix.Rotation(math.radians(-97), 3, 'X') @ Matrix.Rotation(math.radians(8), 3, 'Y')
    fly(Rg, frames, 'rack_1', .22, .60, (-.06, .08, .27), rot, .10, bounce=.35)
    recarry(Rg, frames, clip)
    lie = lambda yaw, roll=0: Matrix.Rotation(math.radians(yaw), 3, 'Z') @ Matrix.Rotation(math.radians(90), 3, 'X') @ Matrix.Rotation(math.radians(roll), 3, 'Z')
    fly(Rg, frames, 'c1_1', .34, .66, (.52, .72, .032), lie(-50), .16, 300)
    fly(Rg, frames, 'c2_1', .30, .60, (.78, .10, .034), lie(70), .18, 420)
    fly(Rg, frames, 'c3_1', .32, .70, (-.80, -.34, .032), lie(160), .14, 360)
    lay_hand(Rg, frames, 'L', .36, .56, (.8, -.6, -.06), (.1, .1, 1))
    lay_hand(Rg, frames, 'R', .36, .56, (-.35, -.9, -.06), (0, 0, -1))


def topple(Rg, clip, frames):
    heap(Rg, frames, .16, .54, dict(FL=(.42, .30, .74), FR=(.40, .28, .70), SL=(.40, .16, .60), SR=(.40, .16, .56), B=(.20, .06, .34)), puff=.16)
    rot = Matrix.Rotation(math.radians(-62), 3, 'Z') @ Matrix.Rotation(math.radians(-99), 3, 'X')
    fly(Rg, frames, 'rack_1', .20, .52, (.20, .02, .30), rot, .06, bounce=.3)
    recarry(Rg, frames, clip)
    lie = lambda yaw, roll=0: Matrix.Rotation(math.radians(yaw), 3, 'Z') @ Matrix.Rotation(math.radians(90), 3, 'X') @ Matrix.Rotation(math.radians(roll), 3, 'Z')
    fly(Rg, frames, 'c1_1', .30, .62, (-.50, 1.02, .032), lie(30), .16, 300)
    fly(Rg, frames, 'c2_1', .28, .58, (.95, -.40, .034), lie(-70), .18, 420)
    fly(Rg, frames, 'c3_1', .26, .66, (-.84, .20, .032), lie(110), .14, 360)
    lay_hand(Rg, frames, 'L', .36, .56, (.9, -.4, -.06), (0, 0, 1))
    lay_hand(Rg, frames, 'R', .36, .56, (-.7, .7, -.06), (0, 0, 1))


# --- write, check, export --------------------------------------------------------------------------------------------
class Skin:
    """The bound mesh in numpy: positions per frame without a depsgraph."""

    def __init__(self, arm, lo):
        self.p = np.column_stack([co(lo), np.ones(len(lo.data.vertices))])
        self.part = get_attr(lo, 'mg_part')
        self.names = [m['name'] for m in json.loads(lo['mg_parts'])]
        g = [v.name for v in lo.vertex_groups]
        self.w = {n: np.zeros(len(self.p)) for n in g}
        for v in lo.data.vertices:
            for e in v.groups:
                self.w[g[e.group]][v.index] = e.weight
        self.rest = {b.name: np.linalg.inv(np.array(b.matrix_local)) for b in arm.data.bones}

    def verts(self, P):
        out = np.zeros((len(self.p), 3))
        for n, w in self.w.items():
            i = np.nonzero(w)[0]
            if len(i):
                M = np.array(P[n]) @ self.rest[n]
                out[i] += (self.p[i] @ M[:3].T) * w[i, None]
        return out


def write_checked(arm, lo, cl):
    sk = Skin(arm, lo)
    Rg = A.Rig(arm)
    for c in cl:
        fr = A.solve(Rg, c)
        if c.name != 'spawn':
            lift_hem(sk, Rg, c, fr)
        q = [sk.verts(P) for P in fr]
        z = np.array([v[:, 2].min() for v in q])
        if c.name in ('death', 'death2'):
            v, k = q[-1], int(z.argmin())
            mg.log(f'{c.name}: lowest point {z.min():.3f} ({sk.names[sk.part[int(q[k][:, 2].argmin())]]} at {k / (len(fr) - 1):.2f})')
            low = {n: round(float(v[sk.part == i, 2].min()), 2) for i, n in enumerate(sk.names)}
            mg.log(c.name, 'rests: top', round(float(v[:, 2].max()), 2), 'reach', round(float(np.linalg.norm(v[:, :2], axis=1).max()), 2), 'lowest per part', low)
        elif c.name != 'spawn':
            k = int(z.argmin())
            mg.log(f'{c.name}: lowest point {z.min():.3f} ({sk.names[sk.part[int(q[k][:, 2].argmin())]]} at {k / (len(fr) - 1):.2f}) .. {z.max():.3f}')
        if c.gait:
            foot_report(sk, c, q)
        stretch_report(sk, c, q, mg.util.edges(lo))
        write(arm, c, fr)
    A.rest(arm)
    return cl


def stretch_report(sk, c, q, e, parts=('cassock', 'coat', 'stole', 'mantle')):
    """The edge of the clothes that is pulled furthest out of its rest length."""
    e = e[np.isin(sk.part[e[:, 0]], [sk.names.index(n) for n in parts])]
    L0 = np.linalg.norm(sk.p[e[:, 0], :3] - sk.p[e[:, 1], :3], axis=1)
    d = np.stack([np.linalg.norm(v[e[:, 0]] - v[e[:, 1]], axis=1) - L0 for v in q])
    under = (sk.p[:, 2] < .42) & (np.hypot(sk.p[:, 0], sk.p[:, 1] - prof(sk.p[:, 2])[0]) < .8 * prof(sk.p[:, 2])[1])
    seen = d[:, ~(under[e[:, 0]] | under[e[:, 1]])].max()
    f, i = np.unravel_index(d.argmax(), d.shape)
    who = max(sk.w, key=lambda b: sk.w[b][e[i, 0]])
    mg.log(f"{c.name}: worst stretch {d[f, i]:.2f} m of {L0[i]:.2f} ({sk.names[sk.part[e[i, 0]]]}, {who}, at {f / (len(q) - 1):.2f}), without the hollow under the hem {seen:.2f}; 99.5% {np.percentile(d.max(0), 99.5):.2f} m")


def foot_report(sk, c, q):
    """Planted feet of a gait: speed of the sole against the ground that passes under it."""
    v, out = c.stride / c.duration, []
    for s in 'LR':
        i = np.nonzero((sk.part == sk.names.index('foot' + s)) & (sk.p[:, 2] < .03))[0]
        a = np.array([x[i] for x in q])
        on = (a[1:, :, 2] < .02) & (a[:-1, :, 2] < .02)
        slip = np.linalg.norm((np.diff(a, axis=0) * 30 - (0, v, 0))[..., :2], axis=2)
        out.append(f"{s}: down {int(on.any(1).sum())}/{len(q) - 1} frames, slip mean {slip[on].mean() if on.any() else 9:.2f}")
    mg.log(f'{c.name}: ground {v:.2f} m/s;', '; '.join(out))


def rig():
    arm, lo = bpy.data.objects['Rig'], bpy.data.objects[ID]
    B._principled(lo.data.materials[0]).inputs['Emission Strength'].default_value = EMIT
    R.bind(lo, arm)
    dress(arm, lo)
    t = R.table(arm)
    side = {}
    for s, m in (('L', 1), ('R', -1)):
        d, n = unit(R.J(t, 'hand_' + s, 1) - R.J(t, 'hand_' + s)), np.array([-m * .707, 0, -.707])
        side[s] = dict(loc=R.J(t, 'hand_' + s) + d * .085 + n * .035, along=(0, -1, 0), edge=d)
    R.sockets(arm, right=side['R'], left=side['L'], head=CROWN - (0, 0, .02))
    cl = write_checked(arm, lo, clips())
    OUT.mkdir(parents=True, exist_ok=True)
    X.character(arm, lo, OUT / f'{ID}.glb', cl)
    n = mg.util.tri_count(lo)
    X.events(cl, OUT / 'anim-events.json', ID, float(co(lo)[:, 2].max()), n)
    X.check(OUT / f'{ID}.glb', cl, height=2.3, max_tris=9000, events_path=OUT / 'anim-events.json')
    mg.log('bones', len(arm.data.bones), 'file', round((OUT / f'{ID}.glb').stat().st_size / 1e6, 2), 'MB')


# --- previews --------------------------------------------------------------------------------------------------------
def on_cpu(rays=10):
    """Eevee takes the GPU that the desktop needs: the same preview scenes, rendered by Cycles on half of the CPU."""
    make = V._scene

    def scene(name, w, h, samples=24, transparent=False):
        half = B.cycles().render.threads
        sc = make(name, w, h, samples, transparent)
        sc.render.engine, sc.render.threads_mode, sc.render.threads = 'CYCLES', 'FIXED', half
        c = sc.cycles
        c.device, c.samples, c.use_adaptive_sampling, c.max_bounces = 'CPU', rays, False, 1
        c.use_denoising, c.denoiser, c.denoising_use_gpu = True, 'OPENIMAGEDENOISE', False
        return sc
    V._scene = scene


def preview():
    on_cpu()
    V.sheet(OUT / f'{ID}.glb', WORK / 'sheet.png', clips=['idle'])


PHASES = dict(attack1=[.06, .14, .24, .37, .40, .435, .47, .55, .72, .86], special1=[.10, .17, .27, .36, .50, .603, .63, .66, .78, .90], hit=[.1, .24, .5, .75, .9], death=[.08, .16, .24, .32, .40, .48, .56, .66, .8, 1],
              death2=[.08, .16, .24, .32, .40, .48, .56, .66, .8, 1], spawn=[.05, .12, .2, .3, .42, .56, .66, .74, .82, .92], run=[i / 10 for i in range(10)], walk=[i / 10 for i in range(10)], stun=[i / 5 for i in range(5)], idle=[0, .25, .4, .62, .80])


def poses(cell=(320, 400), view=3.3, cols=5):
    """Strips at the scale and pitch of the game, five phases to a row; arguments: clip names and yaw=..."""
    args = mg.util.args()
    want = [a for a in args if a in PHASES] or list(PHASES)
    yaw = float(next((a[4:] for a in args if a.startswith('yaw=')), 35))
    on_cpu(6)
    ms, arm, _ = V._load(OUT / f'{ID}.glb')
    cells = [(c, f) for c in want for f in PHASES[c]]
    p = math.radians(V.PITCH)
    w, h = cell
    rows = []
    for r in range(0, len(cells), cols):
        row = cells[r:r + cols]
        sc = V._scene(f'row{r}', w * cols, h)
        V._rig_lights(sc)
        V._ground(sc)
        for i, (c, f) in enumerate(row):
            V._pose(arm, c, f)
            x = (i - (cols - 1) / 2) * view * w / h
            V._put(sc, V._snap(ms), x, yaw)
            V._label(sc, f'{c} {f:g}', Vector((x - view * .38, 0, .95)) + Vector((0, math.sin(p), math.cos(p))) * view * .42 + Vector((0, -math.cos(p), math.sin(p))) * 5, view * .05, V.PITCH)
        V._camera(sc, (0, 0, .95), ortho=view)
        rows.append(V._render(sc))
    V._save(np.concatenate(rows, 0), WORK / f'strip_{"_".join(want[:4])}{"" if yaw == 35 else f"_{yaw:g}"}.png')


def look():
    """Game camera from four sides, and the head from close by. `-- look clip 0.4` shows another pose."""
    a = mg.util.args()
    name, f = (a[a.index('look') + 1], float(a[a.index('look') + 2])) if len(a) > a.index('look') + 2 else ('idle', 0)
    on_cpu(12)
    ms, arm, _ = V._load(OUT / f'{ID}.glb')
    V._pose(arm, name, f)
    s = V._snap(ms)
    rows = []
    for tag, h, views, step, at, pitch, view in (('far', 760, (25, -60, 180, 115), 1.12, 1.02, V.PITCH, 2.4), ('near', 620, (15, -50, 65, 160), .92, 1.52, 24, 1.32)):
        sc = V._scene(tag, 1600, h)
        V._rig_lights(sc)
        V._ground(sc)
        for i, y in enumerate(views):
            V._put(sc, s, (i - 1.5) * step * (1 if tag == 'far' else .92), y)
        V._camera(sc, (0, 0, at), pitch=pitch, ortho=view)
        rows.append(V._render(sc))
    V._save(np.concatenate(rows, 0), WORK / f'look{"" if name == "idle" and not f else "_" + name}.png')


if __name__ == '__main__':
    REVIEW = dict(preview=preview, poses=poses, look=look)
    asked = [REVIEW[a] for a in mg.util.args() if a in REVIEW]
    for fn in asked:                                                   # they read the finished GLB
        fn()
    if not asked:
        mg.run(dict(high=high, bake=bake, rig=rig), WORK)
